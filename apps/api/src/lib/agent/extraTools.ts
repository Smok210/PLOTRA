/**
 * Werkzeuge der Chat-gesteuerten Generierung (Dok. 88):
 * - run_script: Agent-Skript in der Sandbox gegen eine Kopie des Szenarios, Messbericht, einmal speichern
 * - read_api_types: API-Doku je Modul bei Bedarf
 * - ask_user: Rückfragen als Auswahlkarten (die Schleife pausiert bis zur Antwort)
 * - set_brief: Projektbrief mit Entscheidungen und Herkunft (Nutzer / Grundstück / Vorschlag / Annahme)
 * - create_variant: neue Variante (Szenario) anlegen und für den Rest der Antwort öffnen
 */
import { z } from 'zod';
import { fromJson } from '../../db.js';
import { insertEvaluation, projectReferencePoint, variantBaseObjects } from '../domain.js';
import { sanitizedName } from '../validate.js';
import { API_MODULES, apiTypes, type ApiModule } from './script/apiTypes.js';
import { commitScript, expectSchema, runScript, type ScriptOutcome } from './script/run.js';
import { currentEvaluation, de, TOOLS, ToolError, type ToolCtx, type ToolSpec } from './tools.js';

type Obj = Record<string, any>;

/** Werkzeuge, die ein Skript aufrufen darf (nach Name) */
const baseTool = (name: string) => TOOLS.find((x) => x.name === name);

/* ---------------- run_script ---------------- */

const scriptInput = z
  .object({
    title: z.string().trim().min(1).max(120),
    code: z.string().min(1).max(20_000),
    dryRun: z.boolean().optional(),
    expect: expectSchema.optional(),
  })
  .strict();

const fmtNum = (n: number | null | undefined, lang: string, d = 0) => (n === null || n === undefined ? '–' : n.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: d }));

/** kurze Zusammenfassung für Freigabekarte und Verlauf */
export function outcomeSummary(o: ScriptOutcome, t: ToolCtx): string {
  const r = o.report;
  const l = t.lang;
  const D = de(t);
  const bits: string[] = [];
  if (r.added.length) bits.push(D ? `${r.added.length} neu` : `${r.added.length} new`);
  if (r.modified.length) bits.push(D ? `${r.modified.length} geändert` : `${r.modified.length} changed`);
  if (r.removed.length) bits.push(D ? `${r.removed.length} entfernt` : `${r.removed.length} removed`);
  const objs = bits.length ? bits.join(', ') : D ? 'keine Änderung' : 'no change';
  const far = r.before.far !== r.after.far ? `${D ? 'GFZ' : 'FAR'} ${fmtNum(r.before.far, l, 2)} → ${fmtNum(r.after.far, l, 2)}` : '';
  const gfa = r.before.gfa !== r.after.gfa ? `${D ? 'BGF' : 'GFA'} ${fmtNum(r.after.gfa, l)} m²` : '';
  const sb = r.setbacks ? (D ? `${r.setbacks.violations} Abstandsflächen-Verstöße` : `${r.setbacks.violations} setback violations`) : '';
  return [objs, far, gfa, sb].filter(Boolean).join(' · ');
}

const MAX_SCRIPT_RUNS_PER_TURN = 6;

export const runScriptTool: ToolSpec<typeof scriptInput> = {
  name: 'run_script',
  kind: 'write',
  description:
    'Run a short JavaScript program against the open scenario – for anything that needs several changes at once, loops, positions computed from the site or from other buildings, queries ("all buildings above 6 floors"), or trying alternatives. The script calls scene.* (read), geom.* (geometry), build.custom/update/remove/toTower/facade and zone.generate (the same checked operations as the single tools) and log(). It runs on a copy: if any call fails and is not caught, NOTHING is saved and you get the error with its line; otherwise the result is saved once. After the run you get a report: operations, key figures before/after (GFA, FAR, site coverage, units, buildings, max height), Abstandsflächen violations and your `expect` targets. Read the API with read_api_types first (module "overview", then "build"/"zone"/"scene"/"geom" as needed). Prefer the single tools for one simple change. dryRun = measure without saving (e.g. to compare options before you decide).',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'What the script does, for the user, in the user\'s language, ≤ 120 characters (e.g. "Vier verdrehte Punkthäuser entlang der Bahn").' },
      code: { type: 'string', description: 'JavaScript (ES2020). No imports, no async. Coordinates in metres east/north of the site centre. `return` a value to get it back.' },
      dryRun: { type: 'boolean', description: 'Only measure, do not save.' },
      expect: {
        type: 'object',
        description: 'Targets checked after the run (reported, not enforced): far/gfa/units/siteCoverage/buildings as {min,max}, maxHeight (m), setbackViolations (max count).',
        properties: {
          far: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          gfa: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          units: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          siteCoverage: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          buildings: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, additionalProperties: false },
          maxHeight: { type: 'number' },
          setbackViolations: { type: 'integer' },
        },
        additionalProperties: false,
      },
    },
    required: ['title', 'code'],
    additionalProperties: false,
  },
  schema: scriptInput,
  readOnlyCall: (i) => i.dryRun === true,
  describe: (i, t) => (de(t) ? `Skript: ${i.title}` : `Script: ${i.title}`) + (i.dryRun ? (de(t) ? ' (Probelauf)' : ' (dry run)') : ''),
  async preview(i, t) {
    const o = await runScript({ ...i, dryRun: true }, t, baseTool);
    return { ok: o.ok, summary: o.ok ? outcomeSummary(o, t) : (de(t) ? `Probelauf fehlgeschlagen: ${o.error}` : `Dry run failed: ${o.error}`), plan: o.plan, report: o.report };
  },
  async run(i, t) {
    const n = (t.scriptRuns = (t.scriptRuns ?? 0) + 1);
    if (n > MAX_SCRIPT_RUNS_PER_TURN) throw new ToolError(`More than ${MAX_SCRIPT_RUNS_PER_TURN} script runs in one answer. Report what you have to the user and ask before continuing.`);
    const o = await runScript(i, t, baseTool);
    const r = o.report;
    const compact = {
      operations: r.operations.length > 40 ? [...r.operations.slice(0, 40), `… ${r.operations.length - 40} more`] : r.operations,
      before: r.before,
      after: r.after,
      added: r.added.length,
      modified: r.modified.length,
      removed: r.removed.length,
      setbacks: r.setbacks,
      expectations: r.expectations,
    };
    if (!o.ok) {
      const done = r.operations.length ? ` Operations that ran before the error (all discarded): ${r.operations.slice(-8).join('; ')}.` : '';
      const logs = o.logs.length ? ` Log: ${o.logs.join(' | ').slice(0, 1500)}` : '';
      throw new ToolError(`Script failed: ${o.error}.${done} Nothing was saved.${logs}`);
    }
    const saved = !i.dryRun && r.changed;
    if (saved) await commitScript(t, o);
    const missed = r.expectations.filter((e) => !e.ok);
    return {
      ok: true,
      saved,
      dryRun: !!i.dryRun,
      ...(o.value !== undefined && o.value !== null ? { result: o.value } : {}),
      ...(o.logs.length ? { log: o.logs } : {}),
      report: compact,
      ...(missed.length ? { targetsMissed: missed.map((e) => `${e.name}: expected ${e.expected}, got ${e.actual ?? '–'}`) } : {}),
      ms: o.ms,
    };
  },
};

/* ---------------- read_api_types ---------------- */

const apiInput = z.object({ module: z.enum(API_MODULES) }).strict();
export const readApiTypesTool: ToolSpec<typeof apiInput> = {
  name: 'read_api_types',
  kind: 'read',
  description: `TypeScript declarations of the script API for run_script, one module at a time: ${API_MODULES.join(', ')}. Start with "overview"; read "build" before creating or changing buildings, "zone" before generating, "scene"/"geom" for reading and geometry, "examples" for patterns.`,
  input_schema: { type: 'object', properties: { module: { type: 'string', enum: [...API_MODULES] } }, required: ['module'], additionalProperties: false },
  schema: apiInput,
  async run(i) {
    return apiTypes(i.module as ApiModule, baseTool);
  },
};

/* ---------------- ask_user ---------------- */

const askInput = z
  .object({
    intro: z.string().max(400).optional(),
    questions: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            header: z.string().max(30).optional(),
            question: z.string().min(1).max(300),
            options: z.array(z.object({ label: z.string().min(1).max(80), description: z.string().max(240).optional() }).strict()).min(2).max(5),
            multiSelect: z.boolean().optional(),
            recommended: z.number().int().min(0).max(4).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(6),
  })
  .strict();
export const askUserTool: ToolSpec<typeof askInput> = {
  name: 'ask_user',
  kind: 'ask',
  description:
    'Ask the user one to six multiple-choice questions as cards (each 2–5 options with a one-line explanation; the user can always type another answer). Your turn ends and you get the answers as the tool result. Use it for decisions that really change the design and cannot be read from the request, the site or the brief: density (GFZ or number of units), parking, typology/building form, height or high point, ground-floor use, unit mix, number of variants. Never ask what the user already said. Put your recommended option first and mark it with `recommended`. Questions and options in the user\'s language.',
  input_schema: {
    type: 'object',
    properties: {
      intro: { type: 'string', description: 'One sentence before the questions (optional).' },
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Short key, e.g. "density".' },
            header: { type: 'string', description: 'Very short label (≤ 30 characters), e.g. "Dichte".' },
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label'], additionalProperties: false } },
            multiSelect: { type: 'boolean' },
            recommended: { type: 'integer', description: 'Index of the recommended option.' },
          },
          required: ['id', 'question', 'options'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  },
  schema: askInput,
  async run() {
    throw new ToolError('ask_user is answered by the user.');
  },
};

/* ---------------- set_brief ---------------- */

const briefInput = z
  .object({
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(600),
    decisions: z
      .array(
        z
          .object({
            topic: z.string().min(1).max(60),
            value: z.string().min(1).max(200),
            source: z.enum(['user', 'site', 'proposed', 'assumed']),
            note: z.string().max(240).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    variants: z.array(z.object({ name: z.string().min(1).max(60), idea: z.string().min(1).max(240) }).strict()).max(4).optional(),
    openPoints: z.array(z.string().min(1).max(200)).max(8).optional(),
  })
  .strict();
export const setBriefTool: ToolSpec<typeof briefInput> = {
  name: 'set_brief',
  kind: 'read',
  description:
    'Publish the project brief as a card in the chat (and update it later when decisions change): title, a two-sentence summary, every decision with its source – user (said by the user or answered in a question), site (read from the site, zone or location data), proposed (your proposal the user accepted or did not object to), assumed (a default you chose, to be confirmed) – an optional note (e.g. the legal basis), the planned variants and open points. Call it after the questions are answered and before you build; call it again after the user changes a decision.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      summary: { type: 'string' },
      decisions: {
        type: 'array',
        items: {
          type: 'object',
          properties: { topic: { type: 'string', description: 'e.g. "Dichte", "Stellplätze", "Bauform".' }, value: { type: 'string' }, source: { type: 'string', enum: ['user', 'site', 'proposed', 'assumed'] }, note: { type: 'string' } },
          required: ['topic', 'value', 'source'],
          additionalProperties: false,
        },
      },
      variants: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, idea: { type: 'string' } }, required: ['name', 'idea'], additionalProperties: false } },
      openPoints: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'summary', 'decisions'],
    additionalProperties: false,
  },
  schema: briefInput,
  async run(i) {
    return { ok: true, shown: true, decisions: i.decisions.length };
  },
};

/* ---------------- create_variant ---------------- */

const variantInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    basis: z.enum(['site', 'copy']).optional(),
  })
  .strict();
export const createVariantTool: ToolSpec<typeof variantInput> = {
  name: 'create_variant',
  kind: 'write',
  noApproval: true,
  description:
    'Create a new variant (scenario) of the project and open it: basis "site" (default) = only the site and zones of the open scenario, no buildings; "copy" = a copy of the open scenario. All following tools of this answer work on the new variant. Use it when the user wants alternatives to compare (e.g. "Variante A – Blockrand", "Variante B – Punkthäuser"); build each variant right after creating it. The user can compare variants side by side in the app.',
  input_schema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Name of the variant, ≤ 80 characters, e.g. "Variante B – Punkthäuser".' }, basis: { type: 'string', enum: ['site', 'copy'] } },
    required: ['name'],
    additionalProperties: false,
  },
  schema: variantInput,
  describe: (i, t) => (de(t) ? `Neue Variante „${i.name}“ anlegen` : `Create the variant "${i.name}"`),
  async run(i, t) {
    const src = currentEvaluation(t);
    const name = sanitizedName.safeParse(i.name);
    if (!name.success) throw new ToolError('Invalid name: at most 100 characters, no special characters such as < > { }.');
    const count = (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM evaluations WHERE project_id = ?').get(t.access.project.id) as { n: number }).n;
    if (count >= 30) throw new ToolError('The project already has 30 variants – ask the user to delete some first.');
    const objects = fromJson<unknown[]>(src.plotra_objects, []);
    const ev = insertEvaluation(t.ctx, {
      projectId: t.access.project.id,
      creatorId: t.user.id,
      name: name.data,
      plotraObjects: i.basis === 'copy' ? structuredClone(objects) : variantBaseObjects(objects),
      referencePoint: fromJson(src.reference_point, projectReferencePoint(t.ctx, t.access.project)),
      config: fromJson(src.config, {}),
      ...(i.basis === 'copy' ? { statistics: fromJson<unknown[]>(src.statistics, []) } : {}),
      seed: src.seed,
    });
    t.ctx.rt.toProject(t.access.project.id, 'evaluationCreated', { projectId: t.access.project.id, evaluationId: ev.id, sourceEvaluationId: src.id });
    t.switchTo?.(ev.id, ev.name);
    return { ok: true, evaluationId: ev.id, name: ev.name, basis: i.basis ?? 'site', open: true, note: 'The new variant is open now; the following tools work on it.' };
  },
};

export const EXTRA_TOOLS: ToolSpec[] = [runScriptTool, readApiTypesTool, askUserTool, setBriefTool, createVariantTool] as unknown as ToolSpec[];
export type { Obj };
