/**
 * Bearbeitungen eines Grundrisses am Projekt (Dok. 52, Etappe E0). Schlüssel: Projekt, Variante (Szenario), Gebäude, Abschnitt.
 *
 *   GET    /api/projects/:projectId/plan-edits?scenarioId=…                              → { edits: PlanEdit[] }
 *   GET    /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → { edit, base } | 404
 *   PUT    /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → { edit }
 *   DELETE /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → 204
 *   POST   /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex/check → PlanCheckResult (Dok. 52 E3)
 *
 * Der Server rechnet die bearbeitete Variante selbst (Dok. 57 E4, lib/planReplay.ts): gespeicherte Ausgangsfassung + Operationen.
 * Die Nachrechnung läuft in einem Rechenprozess mit harter Zeitgrenze (O3); zwischen Lesen und Transaktion kann eine andere Anfrage
 * schreiben – die Transaktion prüft Fassung, Variante und Ausgangsfassung deshalb erneut (409).
 *  - Speichern (PUT): nachrechnen; greifen neue Operationen nicht (mehr übersprungene als in der vorigen Fassung), 422 mit ihren
 *    Nummern. Ausgangsfassungen ohne Bauteilmodell (ältere Ergebnisse) lassen sich nicht nachrechnen – sie werden wie bisher
 *    gespeichert und als „nicht nachgerechnet“ markiert (floorplan_edits.server_result). Gespeicherte Bearbeitungen laden unverändert.
 *  - Prüfung (check, Leserecht genügt): auf dem Server-Ergebnis (Operationen aus dem Rumpf bzw. die gespeicherten); eine mitgeschickte
 *    Variante ({ variant: { units, model } }) dient nur dem Vergleich, Abweichungen werden protokolliert und gemeldet. Ohne gespeicherte
 *    Bearbeitung bzw. ohne Bauteilmodell wie bisher auf der mitgeschickten Variante. Befunde der Hausregeln und des Landesrechts,
 *    neu berechnete Kennzahlen; eigene Regeln laufen nur hier, nie im Browser (Dok. 52 §4.4 Nr. 3). Ohne Credits, nichts wird gespeichert.
 *  - Lernen: Signale aus dem Raumvergleich der Server-Ergebnisse (vorige ↔ neue Fassung, lib/learning.ts).
 *
 * Lesen mit Leserecht am Projekt, Schreiben und Löschen mit dem Recht, Varianten zu speichern (ab Contributor). Alle Routen
 * verlangen eine Anmeldung – über einen Freigabe-Link (nur /shared/…, ohne Anmeldung) ist hier nichts erreichbar.
 * Die Ausgangsfassung wird beim ersten Speichern eingefroren und nie stillschweigend ersetzt. Ohne Credits.
 */
import { Router } from 'express';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { getEvaluation } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { isObjectId } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import { parsePlanEditBody, parsePlanEditKey, planEditFromRow, type PlanEdit, type PlanEditRow, type PlanOp } from '../lib/planEdits.js';
import { LEGAL_STATES, loadFloorplan } from '../lib/floorplans.js';
import { checkEditedPlan, parseCheckBody, type CheckModel, type CheckUnit, type CheckVariant, type PlanCheckModule, type PlanFinding } from '../lib/planCheck.js';
import { chargeReplay, replayStored } from '../lib/planReplay.js';
import { parseOps, savePlanEditCore } from '../lib/planEditSave.js';
import { checkFacades, compareVariants, type PlanReplay } from '@plotra/planedit';

/** Prüfung: Umfang je Anfrage (ein Abschnitt hat typisch < 100 Räume) und Anfragen je Nutzer und Minute */
const CHECK_LIMITS = { parts: 12, rooms: 600, points: 30_000 };
const CHECK_PER_MINUTE = 120;

/** Recht zum Schreiben und Zurücksetzen: dasselbe wie beim Speichern einer Variante (PATCH /evaluation/:id) */
const WRITE = PERMISSIONS.CREATE_EVALUATION;

/** Spalten ohne die (große) Ausgangsfassung */
const META = 'project_id, scenario_id, building_id, block_index, variant_key, generator_version, base_hash, ops, revision, created_at, updated_at, updated_by';

export function planEditRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/projects/:projectId/plan-edits', requireAuth(ctx));

  /** Variante muss zum Projekt gehören (sonst 404, auch bei fremder oder gelöschter Variante) */
  const requireScenario = (projectId: string, scenarioId: unknown): string => {
    const ev = isObjectId(scenarioId) ? getEvaluation(ctx, scenarioId) : undefined;
    if (!ev || ev.project_id !== projectId) throw new HttpError(404, 'Scenario not found');
    return ev.id;
  };

  const target = (params: Record<string, string>) => {
    const scenarioId = requireScenario(params.projectId, params.scenarioId);
    return { projectId: params.projectId, scenarioId, ...parsePlanEditKey(params.buildingId, params.blockIndex) };
  };

  type Key = ReturnType<typeof target>;
  const WHERE = 'project_id = ? AND scenario_id = ? AND building_id = ? AND block_index = ?';
  const keyArgs = (k: Key) => [k.projectId, k.scenarioId, k.buildingId, k.blockIndex] as const;


  r.get('/projects/:projectId/plan-edits', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const q = req.query.scenarioId;
    let rows: Omit<PlanEditRow, 'base'>[];
    if (q === undefined) {
      rows = ctx.db.prepare(`SELECT ${META} FROM floorplan_edits WHERE project_id = ? ORDER BY scenario_id, building_id, block_index`).all(req.params.projectId) as Omit<PlanEditRow, 'base'>[];
    } else {
      const scenarioId = requireScenario(req.params.projectId, q);
      rows = ctx.db
        .prepare(`SELECT ${META} FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? ORDER BY building_id, block_index`)
        .all(req.params.projectId, scenarioId) as Omit<PlanEditRow, 'base'>[];
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ edits: rows.map(planEditFromRow) });
  });

  r.get('/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const key = target(req.params);
    const row = ctx.db.prepare(`SELECT * FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(key)) as PlanEditRow | undefined;
    if (!row) throw new HttpError(404, 'No edit stored for this floor plan');
    let base: unknown;
    try {
      base = JSON.parse(row.base);
    } catch {
      throw new HttpError(500, 'The stored floor plan is damaged');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ edit: planEditFromRow(row), base });
  });

  r.put('/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex', async (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, WRITE);
    const key = target(req.params);
    const input = parsePlanEditBody(req.body);
    const out = await savePlanEditCore(ctx, user, key, input, (req.body as { learningContext?: unknown } | undefined)?.learningContext);
    res.setHeader('Cache-Control', 'no-store');
    res.json(out);
  });

  // Prüfung läuft synchron im Server: Umfang je Anfrage und Häufigkeit je Nutzer begrenzen (Review 17.11.)
  const checkCalls = new Map<string, number[]>();
  r.post('/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex/check', async (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const now = Date.now();
    const recent = (checkCalls.get(user.id) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= CHECK_PER_MINUTE) throw new HttpError(429, 'Too many floor plan checks, please wait a moment');
    recent.push(now);
    checkCalls.set(user.id, recent);
    const key = target(req.params);
    const input = parseCheckBody(req.body, LEGAL_STATES);
    const row = ctx.db.prepare(`SELECT base, base_hash, ops FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(key)) as { base: string; base_hash: string; ops: string } | undefined;
    let base: CheckVariant | null = null;
    if (row) {
      try {
        const b = JSON.parse(row.base) as CheckVariant;
        // Ausgangsfassung ohne Bauteilmodell (ältere Ergebnisse): ohne Vergleich prüfen
        if (Array.isArray(b?.units) && Array.isArray(b.model) && b.model.length) base = b;
      } catch {
        throw new HttpError(500, 'The stored floor plan is damaged');
      }
    }
    // maßgeblich: Nachrechnung auf dem Server (Operationen aus dem Rumpf, sonst die gespeicherten); ohne Bearbeitung bzw. Modell die
    // mitgeschickte Variante
    let variant: { units: CheckUnit[]; model: CheckModel[] } | null = null;
    let replay: PlanReplay | null = null;
    let checkedOps: PlanOp[] = [];
    if (row && base) {
      const ops = input.ops ?? { ops: parseOps(row.ops), json: row.ops };
      checkedOps = ops.ops;
      replay = await replayStored(row.base_hash, row.base, ops.ops, ops.json);
      // Kopie: das Ergebnis liegt im Zwischenspeicher, die Prüfung (Generator-Regeln) darf es nicht verändern
      if (replay?.parts) variant = structuredClone({ units: replay.variant.units as unknown as CheckUnit[], model: replay.variant.model as CheckModel[] });
    }
    const source = variant ? 'server' : 'client';
    if (!variant) {
      if (!input.variant) throw new HttpError(400, 'variant: the edited floor plan variant is required (no stored edit to recalculate)');
      variant = input.variant;
    }
    const rooms = variant.units.reduce((n, u) => n + (Array.isArray(u.rooms) ? u.rooms.length : 0), 0);
    const points = variant.units.reduce((n, u) => n + (Array.isArray(u.polygon) ? u.polygon.length : 0) + (Array.isArray(u.rooms) ? u.rooms.reduce((m, r) => m + (Array.isArray(r.polygon) ? r.polygon.length : 0), 0) : 0), 0);
    if (variant.model.length > CHECK_LIMITS.parts || rooms > CHECK_LIMITS.rooms || points > CHECK_LIMITS.points) {
      throw new HttpError(413, `The floor plan is too large to check (at most ${CHECK_LIMITS.rooms} rooms, ${CHECK_LIMITS.points} polygon points)`);
    }
    // Vergleich mit der Variante des Browsers: Abweichungen protokollieren (maßgeblich bleibt das Server-Ergebnis)
    const cmp = replay?.parts && input.variant ? compareVariants(replay.variant, input.variant) : null;
    if (cmp && !cmp.same) {
      console.warn(`[plan-edits] Browser-Variante weicht vom Server-Ergebnis ab (${key.projectId}/${key.scenarioId}/${key.buildingId}/${key.blockIndex}, ${cmp.count}): ${cmp.diffs.slice(0, 5).join('; ')}`);
    }
    const mod = await loadFloorplan();
    if (!mod?.checkPlanDTO || !mod.narrowStrips || !mod.initData || !mod.stateLaw) throw new HttpError(503, 'The floor plan check is not available');
    const checked = checkEditedPlan(mod as PlanCheckModule, variant, base, input.state, row?.base_hash, input.clearanceMode);
    // Fassaden (Laubengang, Rettungsfenster; planedit planFacade.ts – dieselbe Prüfung wie im Editor): nur aus der Nachrechnung,
    // die Befunde entstehen per Definition durch die Bearbeitung
    if (replay?.parts) checked.findings.push(...facadeFindings(replay, checkedOps, input.state));
    // Büro-, Hotel- und Wohnheimgeschosse (Abschnitt 4000–9999, web groundBlock.ts isOfficeBlock): keine Wohnungsregeln (Bad, Küche,
    // Abstellraum, Wohnungstür, barrierefreie Wohnung) – Büro-Punkthaus 16.12.2026 meldete „Wohnung 1 hat kein Bad“
    if (key.blockIndex >= 4000 && key.blockIndex < 10000) checked.findings = checked.findings.filter((f) => !DWELLING_RULES.has(f.code ?? f.rule ?? ''));
    const result = {
      ...checked,
      recalculated: {
        source,
        ...(replay?.parts ? { skipped: replay.skipped, ms: replay.ms } : {}),
        ...(cmp ? { mismatches: cmp.count, ...(cmp.count ? { diffs: cmp.diffs.slice(0, 5) } : {}) } : {}),
      },
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  r.delete('/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, WRITE);
    const key = target(req.params);
    ctx.db.prepare(`DELETE FROM floorplan_edits WHERE ${WHERE}`).run(...keyArgs(key));
    res.status(204).end();
  });

  return r;
}

/** Regeln, die nur für Wohnungen gelten (Landesbauordnung zur Wohnung) */
const DWELLING_RULES: ReadonlySet<string> = new Set(['LBO-BAD', 'LBO-BAD-WC', 'LBO-WC', 'LBO-KUECHE', 'LBO-FENSTERLOSE-KUECHE', 'LBO-ABSTELL', 'LBO-WOHNUNGSTUER', 'LBO-BARRIEREFREI']);

/** Fassadenbefunde des Editors als Prüfbefunde (Wohnung aus dem Raum des Bauteils) */
function facadeFindings(replay: PlanReplay, ops: readonly PlanOp[], state: string): PlanFinding[] {
  const parts = replay.parts ?? [];
  const unitOf = (id: string): number | undefined => {
    for (const p of parts) {
      const roomId = p.rooms.some((r) => r.id === id) ? id : p.windows.find((w) => w.id === id)?.roomId;
      const u = roomId ? p.rooms.find((r) => r.id === roomId)?.unitId : null;
      const n = u ? Number(/(\d+)$/.exec(u)?.[1]) : NaN;
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };
  return checkFacades({ parts: replay.parts, baseParts: replay.baseParts }, ops, { state }).map((i) => {
    const unit = unitOf(i.id);
    const rescue = i.code === 'RAUM-RETTUNGSFENSTER';
    return {
      code: i.code, rule: i.code, category: rescue ? ('law' as const) : ('design' as const), severity: rescue ? ('error' as const) : ('warning' as const),
      message_de: i.message_de, ids: [i.id], ...(unit !== undefined ? { unit } : {}), fromEdit: true,
    };
  });
}
