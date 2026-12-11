import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { computeStatisticsCached } from '../lib/statistics.js';
import { authOf, requireAuth, type UserRow } from '../lib/auth.js';
import { chargeCredits } from '../lib/credits.js';
import { getEvaluation, userSettings, type EvaluationRow } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, uuid } from '../lib/ids.js';
import { hasPerm, requireProject, type ProjectAccess } from '../lib/permissions.js';
import { objectIdSchema, parse, sanitizedName } from '../lib/validate.js';
import { agentLLM, claudeApprove, claudeDeny, claudeMessage, clearTranscript, hasClaudeApproval } from '../lib/agent/agent.js';
import { listIterations, restoreIteration } from '../lib/agent/iterations.js';
import { canWrite } from '../lib/agent/tools.js';
import { llmErrorMessage } from '../lib/agent/llm.js';
import { locate } from '../lib/agent/locate.js';
import { createLimiter } from '../lib/rateLimit.js';

type Mode = 'read-only' | 'ask-for-approval' | 'accept-edits';
type Part =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; status: 'started' | 'finished' | 'failed'; input?: unknown; output?: unknown }
  | {
      type: 'approval';
      id: string;
      approvalId: string;
      name: string;
      status: 'pending' | 'approved' | 'denied';
      input: unknown;
      description: string;
    }
  | { type: 'question' | 'brief' | 'variant' | 'iteration' | 'suggestions'; id: string; [k: string]: unknown };

interface MessageRow {
  id: string;
  project_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  parts: string;
  context: string | null;
  feedback: string | null;
  created_at: string;
}

interface Statistic {
  name: string;
  displayName?: string;
  value: number;
  unit?: string;
  decimalPlaces?: number;
}

// selection: the web app sends `{ id, type }` objects; plain ids are accepted too
const selectionItem = z.union([z.string().max(100), z.object({ id: z.string().max(100), type: z.string().max(40).optional() }).passthrough()]);
// plan: Plan-Blatt der App (Dok. 113) – offener Abschnitt und dort gewählte Bauteile mit Kurznamen
const planContextSchema = z.object({
  buildingId: z.string().min(1).max(100),
  blockIndex: z.number().int().min(0).max(999),
  variantKey: z.string().max(200).optional(),
  selection: z.array(z.object({ kind: z.string().max(20), id: z.string().max(80), label: z.string().max(80).optional() })).max(60).optional(),
});
const contextSchema = z.object({ evaluationId: objectIdSchema.optional(), selection: z.array(selectionItem).max(200).optional(), plan: planContextSchema.nullable().optional() }).optional();
const planOf = (p: z.infer<typeof planContextSchema> | null | undefined) =>
  p ? { ...p, selection: p.selection?.map((x) => ({ kind: x.kind, id: x.id, ...(x.label ? { label: x.label.replace(/[\n"]/g, ' ').trim() } : {}) })) } : null;
const selectionIds = (sel: z.infer<typeof selectionItem>[] | undefined): string[] =>
  (sel ?? []).map((x) => {
    if (typeof x === 'string') return x;
    const name = typeof x.name === 'string' ? x.name.replace(/["\n]/g, ' ').trim().slice(0, 80) : '';
    return `${x.type ? `${x.type} ` : ''}${x.id}${name ? ` "${name}"` : ''}`;
  });
const modeSchema = z.enum(['read-only', 'ask-for-approval', 'accept-edits']);

/* ---------------- SSE helpers ---------------- */

function openSse(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  // Herzschlag (SSE-Kommentar) alle 15 s: hält Proxys offen und lässt den Browser einen abgebrochenen Server erkennen –
  // ohne Daten über längere Zeit beendet er den Stream mit einer Meldung (lib/api/http.ts, streamSSE)
  const beat = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, SSE_HEARTBEAT_MS);
  beat.unref?.();
  res.on('close', () => clearInterval(beat));
  return (event: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}
export const SSE_HEARTBEAT_MS = 15_000;

function chunks(text: string): string[] {
  return text.match(/[^\s]+\s*|\s+/g) ?? [text];
}

/* ---------------- rule-based assistant ---------------- */

const STAT_KEYWORDS: [RegExp, string[]][] = [
  [/\b(gfa|bgf|gross floor|brutto-?grundfl|bruttogeschoss|geschossfl)/i, ['GFA']],
  [/\b(nia|net internal|nutzfl|net floor|nettofl)/i, ['NIA']],
  [/\b(gia|gross internal)/i, ['GIA']],
  [/\b(far|gfz|floor area ratio|geschossflächenzahl|dichte|density)\b/i, ['FLOOR_AREA_RATIO']],
  [/(site coverage|grz|grundflächenzahl|coverage)/i, ['SITE_COVERAGE_RATIO']],
  [/(apartment|apts|\bunits?\b|wohnung|wohneinheit|dwelling)/i, ['NUMBER_OF_APTS', 'AVERAGE_UNIT_SIZE']],
  [/(footprint|grundfläche|überbaute)/i, ['FOOTPRINT_AREA']],
  [/(volume|volumen|\bbri\b|kubatur)/i, ['VOLUME']],
  [/(parking|stellpl|garage)/i, ['PARKING']],
  [/(facade|fassade)/i, ['FACADE_AREA']],
  [/(staircase|treppenh)/i, ['STAIRCASES']],
];
const STATS_GENERAL = /(statistic|kennzahl|kpi|figures|numbers|zahlen|how (much|many|big|large)|wie (viel|viele|groß)|summary|übersicht|overview)/i;
const RENAME = /(rename|umbenennen|benenne|nenne .* um|call (it|this|the scenario)|name (it|this|the scenario))/i;

function isGerman(s: string) {
  return /[äöüß]|\b(wie|was|ist|die|der|das|bitte|szenario|und|viele?|nenne|benenne)\b/i.test(s);
}

function extractName(s: string): string | null {
  const quoted = /["'„“”‚‘’»«]([^"'„“”‚‘’»«]{1,100})["'„“”‚‘’»«]/.exec(s);
  if (quoted?.[1]) return quoted[1].trim();
  const to = /\b(?:to|in|zu|as|als)\s+(.{1,100}?)\s*[.!?]*\s*(?:um)?\s*[.!?]*$/i.exec(s);
  return to?.[1]?.trim() || null;
}

function formatStat(s: Statistic): string {
  const dp = s.decimalPlaces ?? 2;
  const v = dp < 0 ? Math.round(s.value / 10 ** -dp) * 10 ** -dp : Number(s.value.toFixed(Math.min(dp, 6)));
  const unit = s.unit === 'M2' ? ' m²' : s.unit === 'M3' ? ' m³' : s.unit && s.unit !== 'NONE' && s.unit !== 'RATIO' ? ` ${s.unit}` : '';
  return `${s.displayName ?? s.name}: ${v.toLocaleString('en-US')}${unit}`;
}

async function statisticsOf(ev: EvaluationRow): Promise<Statistic[]> {
  const stored = fromJson<Statistic[]>(ev.statistics, []);
  if (stored.length > 0) return stored;
  const objects = fromJson<unknown[]>(ev.plotra_objects, []);
  if (objects.length === 0) return [];
  // im Rechenpool und je Objektliste gemerkt (lib/statistics.ts)
  return ((await computeStatisticsCached(objects)) ?? []) as Statistic[];
}

interface RunInput {
  ctx: Ctx;
  user: UserRow;
  access: ProjectAccess;
  evaluation: EvaluationRow | null;
  content: string;
  mode: Mode;
  messageId: string;
  send: (e: Record<string, unknown>) => void;
}

function renameScenario(ctx: Ctx, ev: EvaluationRow, name: string, userId: string) {
  ctx.db.prepare('UPDATE evaluations SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), ev.id);
  ctx.rt.toProject(ev.project_id, 'evaluationUpdated', { projectId: ev.project_id, evaluationId: ev.id, name, checksum: ev.checksum, updatedBy: userId, source: 'agent' });
}

async function runAssistant(i: RunInput): Promise<Part[]> {
  const { ctx, content, send } = i;
  const de = isGerman(content);
  const parts: Part[] = [];
  const say = (text: string) => {
    for (const c of chunks(text)) send({ type: 'delta', text: c });
    parts.push({ type: 'text', text });
  };
  const tool = (name: string, status: 'started' | 'finished' | 'failed', id: string, extra: Record<string, unknown> = {}) => {
    const part = { type: 'tool' as const, id, name, status, ...extra };
    const idx = parts.findIndex((p) => p.type === 'tool' && p.id === id);
    if (idx >= 0) parts[idx] = part;
    else parts.push(part);
    send({ type: 'tool', tool: part });
  };

  /* rename */
  if (RENAME.test(content)) {
    const name = extractName(content);
    const ev = i.evaluation;
    if (!ev) {
      say(de ? 'Ich habe kein Szenario gefunden, das ich umbenennen könnte.' : 'I could not find a scenario to rename.');
      return parts;
    }
    const valid = name ? sanitizedName.safeParse(name) : null;
    if (!name || !valid?.success) {
      say(
        de
          ? 'Wie soll das Szenario heißen? Schreibe z. B.: Benenne das Szenario in „Variante A“ um.'
          : 'What should the scenario be called? For example: Rename the scenario to "Option A".',
      );
      return parts;
    }
    if (i.mode === 'read-only') {
      say(de ? 'Im Modus „Nur lesen“ kann ich keine Änderungen vornehmen.' : 'I cannot make changes in read-only mode.');
      return parts;
    }
    if (!hasPerm(i.access, PERMISSIONS.CREATE_EVALUATION)) {
      say(de ? 'Du hast keine Berechtigung, Szenarien in diesem Projekt zu bearbeiten.' : "You don't have permission to edit scenarios in this project.");
      return parts;
    }
    const input = { evaluationId: ev.id, name };
    if (i.mode === 'ask-for-approval') {
      const approvalId = uuid();
      const description = de ? `Szenario „${ev.name}“ in „${name}“ umbenennen` : `Rename scenario "${ev.name}" to "${name}"`;
      const part: Part = { type: 'approval', id: approvalId, approvalId, name: 'rename_scenario', status: 'pending', input, description };
      parts.push(part);
      send({ type: 'tool', tool: part });
      ctx.db
        .prepare('INSERT INTO chat_approvals (id, project_id, user_id, message_id, tool, input, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(approvalId, ev.project_id, i.user.id, i.messageId, 'rename_scenario', toJson(input), 'pending', nowIso());
      say(de ? `Soll ich das Szenario in „${name}“ umbenennen? Bitte bestätige die Änderung.` : `Shall I rename the scenario to "${name}"? Please approve the change.`);
      return parts;
    }
    const id = uuid();
    tool('rename_scenario', 'started', id, { input });
    renameScenario(ctx, ev, name, i.user.id);
    tool('rename_scenario', 'finished', id, { input });
    say(de ? `Erledigt – das Szenario heißt jetzt „${name}“.` : `Done – the scenario is now called "${name}".`);
    return parts;
  }

  /* statistics */
  const wanted = STAT_KEYWORDS.filter(([re]) => re.test(content)).flatMap(([, n]) => n);
  if (wanted.length > 0 || STATS_GENERAL.test(content)) {
    const ev = i.evaluation;
    if (!ev) {
      say(de ? 'Dieses Projekt hat noch kein Szenario.' : 'This project has no scenario yet.');
      return parts;
    }
    const id = uuid();
    tool('read_statistics', 'started', id, { input: { evaluationId: ev.id } });
    const stats = await statisticsOf(ev);
    tool('read_statistics', 'finished', id, { input: { evaluationId: ev.id } });
    if (stats.length === 0) {
      say(
        de
          ? `Für „${ev.name}“ liegen noch keine Kennzahlen vor. Generiere oder zeichne zuerst Gebäude.`
          : `There are no statistics for "${ev.name}" yet. Generate or draw some buildings first.`,
      );
      return parts;
    }
    let selected = wanted.length
      ? stats.filter((s) => wanted.some((w) => (w === 'PARKING' ? s.name.includes('PARKING') : s.name === w)))
      : [];
    const intro = de ? `Kennzahlen für „${ev.name}“:` : `Statistics for "${ev.name}":`;
    if (selected.length === 0) {
      if (wanted.length) {
        say(
          de
            ? `Diese Kennzahl ist für „${ev.name}“ nicht verfügbar. Hier die Übersicht:\n`
            : `That figure is not available for "${ev.name}". Here is an overview:\n`,
        );
      }
      selected = stats.slice(0, 8);
    }
    say(`${intro}\n${selected.map((s) => `- ${formatStat(s)}`).join('\n')}`);
    return parts;
  }

  /* fallback */
  say(
    de
      ? 'Ich bin ein einfacher lokaler Assistent. Ich kann Kennzahlen deines Szenarios nennen (z. B. „Wie groß ist die BGF?“) und Szenarien umbenennen (z. B. „Benenne das Szenario in „Variante A“ um“).'
      : 'I am a simple local assistant. I can answer questions about your scenario statistics (e.g. "What is the GFA?") and rename scenarios (e.g. "Rename the scenario to "Option A"").',
  );
  return parts;
}

/* ---------------- router ---------------- */

export function chatRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/chat', requireAuth(ctx));

  /**
   * Ort aus der Projektbeschreibung (Dok. 88 §14): Einstieg per Chat vor der Grundstückswahl. Kein Projekt nötig, keine Credits;
   * je Nutzer höchstens 40 Anfragen pro Stunde.
   */
  const locatePerHour = createLimiter(40, 60 * 60 * 1000);
  r.post('/chat/locate', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ text: z.string().trim().min(1).max(2000) }), req.body);
    const limit = locatePerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Too many requests. Please try again later.', { retryAfter: limit.retryAfterSec });
    }
    // Testumgebung (ctx.llm gesetzt): nur Muster, nie die echte API
    res.json(await locate(body.text, { apiKey: ctx.llm ? null : ctx.cfg.anthropicApiKey, model: ctx.cfg.locateModel }));
  });

  const messageJson = (m: MessageRow) => ({
    _id: m.id,
    role: m.role,
    parts: fromJson<Part[]>(m.parts, []),
    context: fromJson(m.context, null),
    feedback: fromJson(m.feedback, null),
    createdAt: m.created_at,
  });

  const insertMessage = (projectId: string, userId: string, role: 'user' | 'assistant', parts: Part[], context?: unknown) => {
    const id = objectId();
    ctx.db
      .prepare('INSERT INTO chat_messages (id, project_id, user_id, role, parts, context, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, userId, role, toJson(parts), context === undefined ? null : toJson(context), nowIso());
    return id;
  };

  const pickEvaluation = (projectId: string, evaluationId?: string): EvaluationRow | null => {
    if (evaluationId) {
      const ev = getEvaluation(ctx, evaluationId);
      if (ev && ev.project_id === projectId) return ev;
    }
    return (ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1').get(projectId) as EvaluationRow | undefined) ?? null;
  };

  /** Frage-Karte im gespeicherten Chat als beantwortet markieren (für die Anzeige nach dem Neuladen) */
  const markQuestionAnswered = (projectId: string, userId: string, questionId: string, answers: unknown) => {
    const rows = ctx.db
      .prepare("SELECT id, parts FROM chat_messages WHERE project_id = ? AND user_id = ? AND role = 'assistant' AND instr(parts, ?) > 0 ORDER BY created_at DESC LIMIT 3")
      .all(projectId, userId, questionId) as { id: string; parts: string }[];
    for (const r of rows) {
      const parts = fromJson<Part[]>(r.parts, []);
      let hit = false;
      const next = parts.map((p) => (p.type === 'question' && p.id === questionId ? ((hit = true), { ...p, status: 'answered', answers }) : p));
      if (hit) {
        ctx.db.prepare('UPDATE chat_messages SET parts = ? WHERE id = ?').run(toJson(next), r.id);
        return;
      }
    }
  };

  /** Verlauf der Iterationen (Dok. 88): alle vom Agenten gespeicherten Stände des Projekts */
  r.get('/chat/project/:projectId/iterations', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    res.json({ iterations: listIterations(ctx, req.params.projectId) });
  });

  /** Stand vor oder nach einer Iteration wiederherstellen */
  r.post('/chat/project/:projectId/iterations/:iterationId/restore', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    if (!canWrite(access)) throw new HttpError(403, 'You may not edit this project.');
    const body = parse(z.object({ which: z.enum(['before', 'after']) }), req.body);
    try {
      const out = await restoreIteration({ ctx, user, access, evaluationId: null, lang: 'en' }, req.params.iterationId, body.which);
      // Karte im gespeicherten Chat markieren (Anzeige nach dem Neuladen)
      const rows = ctx.db
        .prepare('SELECT id, parts FROM chat_messages WHERE project_id = ? AND user_id = ? AND instr(parts, ?) > 0')
        .all(access.project.id, user.id, req.params.iterationId) as { id: string; parts: string }[];
      for (const r of rows) {
        const parts = fromJson<Part[]>(r.parts, []).map((p) => (p.type === 'iteration' && p.iterationId === req.params.iterationId ? { ...p, restored: body.which } : p));
        ctx.db.prepare('UPDATE chat_messages SET parts = ? WHERE id = ?').run(toJson(parts), r.id);
      }
      res.json({ success: true, ...out });
    } catch (err) {
      if (err instanceof Error && err.message === 'not-found') throw new HttpError(404, 'Iteration not found');
      if (err instanceof Error && err.message === 'scenario-gone') throw new HttpError(404, 'Scenario not found');
      throw err;
    }
  });

  r.get('/chat/project/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const rows = ctx.db
      .prepare('SELECT * FROM chat_messages WHERE project_id = ? AND user_id = ? ORDER BY created_at, rowid')
      .all(req.params.projectId, user.id) as MessageRow[];
    res.json({ projectId: req.params.projectId, messages: rows.map(messageJson) });
  });

  r.delete('/chat/project/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    ctx.db.prepare('DELETE FROM chat_messages WHERE project_id = ? AND user_id = ?').run(req.params.projectId, user.id);
    ctx.db.prepare('DELETE FROM chat_approvals WHERE project_id = ? AND user_id = ?').run(req.params.projectId, user.id);
    clearTranscript(ctx, req.params.projectId, user.id);
    res.json({ success: true });
  });

  r.post('/chat/project/:projectId/messages', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const body = parse(
      z.object({
        content: z.string().trim().min(1, 'content should not be empty').max(4000),
        context: contextSchema,
        mode: modeSchema.optional(),
        // Rückfragen (ask_user): Antworten auf die Karten, Frage-id → Option(en) oder eigener Text
        answers: z.record(z.string().max(40), z.union([z.string().max(500), z.array(z.string().max(500)).max(5)])).optional(),
        questionId: z.string().max(80).optional(),
        // erste Nachricht aus der Grundstücksauswahl (Dok. 88)
        intake: z.boolean().optional(),
        // Sprache der Oberfläche (Browser), sonst die gespeicherte Einstellung
        lang: z.string().regex(/^[a-z]{2}$/).optional(),
      }),
      req.body,
    );
    if (body.answers && body.questionId) markQuestionAnswered(access.project.id, user.id, body.questionId, body.answers);
    // 1 credit per message – charged before streaming (461 as JSON), also when the stream ends with an error
    chargeCredits(ctx, user.id, ctx.cfg.chatCost, 'chat-message', access.project.id);
    const mode = (body.mode ?? userSettings(user).aiChatMode) as Mode;
    insertMessage(access.project.id, user.id, 'user', [{ type: 'text', text: body.content }], body.context);
    const messageId = objectId();
    const send = openSse(res);
    const llm = agentLLM(ctx);
    if (llm) {
      const evaluation = pickEvaluation(access.project.id, body.context?.evaluationId);
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      try {
        const parts = await claudeMessage(
          {
            ctx,
            llm,
            user,
            access,
            evaluationId: evaluation?.id ?? null,
            selection: selectionIds(body.context?.selection),
            plan: planOf(body.context?.plan),
            mode,
            lang: body.lang ?? (userSettings(user) as { uiLanguage?: string }).uiLanguage ?? 'en',
            messageId,
            send,
            signal: abort.signal,
            intake: body.intake,
          },
          body.content,
          body.answers,
        );
        const createdAt = nowIso();
        ctx.db
          .prepare('INSERT INTO chat_messages (id, project_id, user_id, role, parts, context, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(messageId, access.project.id, user.id, 'assistant', toJson(parts), toJson(body.context ?? null), createdAt);
        send({ type: 'done', message: { _id: messageId, role: 'assistant', parts, createdAt } });
      } catch (err) {
        if (!abort.signal.aborted) console.warn('[api] Claude agent failed', err instanceof Error ? err.message : err);
        send({ type: 'error', message: llmErrorMessage(err) });
      }
      res.end();
      return;
    }
    try {
      const parts = await runAssistant({
        ctx,
        user,
        access,
        evaluation: pickEvaluation(access.project.id, body.context?.evaluationId),
        content: body.content,
        mode,
        messageId,
        send,
      });
      const createdAt = nowIso();
      ctx.db
        .prepare('INSERT INTO chat_messages (id, project_id, user_id, role, parts, context, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(messageId, access.project.id, user.id, 'assistant', toJson(parts), toJson(body.context ?? null), createdAt);
      send({ type: 'done', message: { _id: messageId, role: 'assistant', parts, createdAt } });
    } catch (err) {
      console.warn('[api] assistant failed', err);
      send({ type: 'error', message: 'The assistant could not answer. Please try again.' });
    }
    res.end();
  });

  const loadApproval = (projectId: string, userId: string, approvalId: string) => {
    const a = ctx.db.prepare('SELECT * FROM chat_approvals WHERE id = ? AND project_id = ? AND user_id = ?').get(approvalId, projectId, userId) as
      | { id: string; message_id: string; tool: string; input: string; status: string }
      | undefined;
    if (!a) throw new HttpError(404, 'Approval not found');
    if (a.status !== 'pending') throw new HttpError(409, `Approval has already been ${a.status}`);
    return a;
  };

  const updateApprovalPart = (messageId: string, approvalId: string, status: 'approved' | 'denied', extra: Part[] = []) => {
    const m = ctx.db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId) as MessageRow | undefined;
    if (!m) return null;
    const parts = fromJson<Part[]>(m.parts, []).map((p) => (p.type === 'approval' && p.approvalId === approvalId ? { ...p, status } : p));
    parts.push(...extra);
    ctx.db.prepare('UPDATE chat_messages SET parts = ? WHERE id = ?').run(toJson(parts), messageId);
    return { ...m, parts: toJson(parts) };
  };

  r.post('/chat/project/:projectId/approve', async (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const body = parse(z.object({ approvalId: z.string().uuid(), mode: z.enum(['ask-for-approval', 'accept-edits']), context: contextSchema, lang: z.string().regex(/^[a-z]{2}$/).optional() }), req.body);
    const approval = loadApproval(access.project.id, user.id, body.approvalId);
    const llm = agentLLM(ctx);
    if (llm && hasClaudeApproval(ctx, access.project.id, user.id, approval.id)) {
      const send = openSse(res);
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      if (body.mode === 'accept-edits') {
        const settings = { ...userSettings(user), aiChatMode: 'accept-edits' };
        ctx.db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(toJson(settings), user.id);
      }
      const msg = ctx.db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(approval.message_id) as MessageRow | undefined;
      const approvalPart = fromJson<Part[]>(msg?.parts, []).find((p) => p.type === 'approval' && p.approvalId === approval.id);
      if (approvalPart) send({ type: 'tool', tool: { ...approvalPart, status: 'approved' } });
      try {
        const out = await claudeApprove(
          {
            ctx,
            llm,
            user,
            access,
            evaluationId: body.context?.evaluationId ?? null,
            selection: selectionIds(body.context?.selection),
            plan: planOf(body.context?.plan),
            mode: body.mode,
            lang: body.lang ?? (userSettings(user) as { uiLanguage?: string }).uiLanguage ?? 'en',
            messageId: approval.message_id,
            send,
            signal: abort.signal,
          },
          approval.id,
        );
        const updated = updateApprovalPart(approval.message_id, approval.id, 'approved', (out?.parts ?? []) as Part[]);
        send({ type: 'done', message: updated ? messageJson(updated) : { _id: approval.message_id, role: 'assistant', parts: out?.parts ?? [] } });
      } catch (err) {
        if (!abort.signal.aborted) console.warn('[api] Claude agent failed', err instanceof Error ? err.message : err);
        updateApprovalPart(approval.message_id, approval.id, 'approved');
        send({ type: 'error', message: llmErrorMessage(err) });
      }
      res.end();
      return;
    }
    const input = fromJson<{ evaluationId: string; name: string }>(approval.input, { evaluationId: '', name: '' });
    ctx.db.prepare("UPDATE chat_approvals SET status = 'approved' WHERE id = ?").run(approval.id);
    const send = openSse(res);
    try {
      const msg = ctx.db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(approval.message_id) as MessageRow | undefined;
      const approvalPart = fromJson<Part[]>(msg?.parts, []).find((p) => p.type === 'approval' && p.approvalId === approval.id);
      if (approvalPart) send({ type: 'tool', tool: { ...approvalPart, status: 'approved' } });
      const extra: Part[] = [];
      const toolId = uuid();
      const ev = getEvaluation(ctx, input.evaluationId);
      if (approval.tool === 'rename_scenario' && ev && ev.project_id === access.project.id && hasPerm(access, PERMISSIONS.CREATE_EVALUATION)) {
        send({ type: 'tool', tool: { type: 'tool', id: toolId, name: approval.tool, status: 'started', input } });
        renameScenario(ctx, ev, input.name, user.id);
        const finished: Part = { type: 'tool', id: toolId, name: approval.tool, status: 'finished', input };
        send({ type: 'tool', tool: finished });
        extra.push(finished);
        const text = isGerman(input.name) ? `Erledigt – das Szenario heißt jetzt „${input.name}“.` : `Done – the scenario is now called "${input.name}".`;
        for (const c of chunks(text)) send({ type: 'delta', text: c });
        extra.push({ type: 'text', text });
      } else {
        const failed: Part = { type: 'tool', id: toolId, name: approval.tool, status: 'failed', input };
        send({ type: 'tool', tool: failed });
        extra.push(failed);
      }
      if (body.mode === 'accept-edits') {
        const settings = { ...userSettings(user), aiChatMode: 'accept-edits' };
        ctx.db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(toJson(settings), user.id);
      }
      const updated = updateApprovalPart(approval.message_id, approval.id, 'approved', extra);
      send({ type: 'done', message: updated ? messageJson(updated) : { _id: approval.message_id, role: 'assistant', parts: extra } });
    } catch (err) {
      console.warn('[api] approval failed', err);
      send({ type: 'error', message: 'The assistant could not answer. Please try again.' });
    }
    res.end();
  });

  r.post('/chat/project/:projectId/deny', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const body = parse(z.object({ approvalId: z.string().uuid() }), req.body);
    const approval = loadApproval(access.project.id, user.id, body.approvalId);
    ctx.db.prepare("UPDATE chat_approvals SET status = 'denied' WHERE id = ?").run(approval.id);
    claudeDeny(ctx, access.project.id, user.id, approval.id);
    const updated = updateApprovalPart(approval.message_id, approval.id, 'denied');
    res.json({ success: true, approvalId: approval.id, status: 'denied', message: updated ? messageJson(updated) : null });
  });

  r.patch('/chat/project/:projectId/feedback', (req, res) => {
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, req.params.projectId);
    const body = parse(
      z.object({
        messageId: objectIdSchema,
        rating: z.enum(['up', 'down']).optional(),
        reasons: z
          .array(z.enum(['wrong-numbers', 'ignored-project', 'too-generic', 'too-long', 'did-not-do-what-asked', 'other']))
          .refine((a) => new Set(a).size === a.length, 'reasons must be unique')
          .optional(),
        comment: z.string().max(2000).optional(),
      }),
      req.body,
    );
    const info = ctx.db
      .prepare("UPDATE chat_messages SET feedback = ? WHERE id = ? AND project_id = ? AND user_id = ? AND role = 'assistant'")
      .run(toJson({ rating: body.rating, reasons: body.reasons ?? [], comment: body.comment ?? '' }), body.messageId, access.project.id, user.id);
    if (info.changes === 0) throw new HttpError(404, 'Message not found');
    res.json({ success: true });
  });

  return r;
}
