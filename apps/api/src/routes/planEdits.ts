/**
 * Bearbeitungen eines Grundrisses am Projekt (Dok. 52, Etappe E0). Schlüssel: Projekt, Variante (Szenario), Gebäude, Abschnitt.
 *
 *   GET    /api/projects/:projectId/plan-edits?scenarioId=…                              → { edits: PlanEdit[] }
 *   GET    /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → { edit, base } | 404
 *   PUT    /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → { edit }
 *   DELETE /api/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex       → 204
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
import { isObjectId, nowIso } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import { parsePlanEditBody, parsePlanEditKey, planEditFromRow, type PlanEdit, type PlanEditRow } from '../lib/planEdits.js';
import { recordPlanFeedback } from '../lib/learning.js';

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
  const loadMeta = (k: Key) => ctx.db.prepare(`SELECT ${META} FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(k)) as Omit<PlanEditRow, 'base'> | undefined;

  const conflict = (message: string, edit: PlanEdit | null, reason: string) => new HttpError(409, message, { error: message, reason, edit });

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

  r.put('/projects/:projectId/plan-edits/:scenarioId/:buildingId/:blockIndex', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, WRITE);
    const key = target(req.params);
    const input = parsePlanEditBody(req.body);
    const now = nowIso();
    let prevOps = '[]';
    const saved = ctx.db.transaction((): Omit<PlanEditRow, 'base'> => {
      const existing = loadMeta(key);
      prevOps = existing?.ops ?? '[]';
      if (!existing) {
        // die Bearbeitung, auf die sich der Aufrufer bezieht, gibt es nicht (mehr): nicht stillschweigend neu anlegen
        if (input.ifRevision !== undefined && input.ifRevision !== 0) {
          throw conflict('The edit was reset in the meantime.', null, 'REVISION');
        }
        if (!input.base) throw new HttpError(400, 'base: the floor plan variant is required when saving for the first time');
        ctx.db
          .prepare(
            `INSERT INTO floorplan_edits (project_id, scenario_id, building_id, block_index, variant_key, generator_version, base, base_hash, ops,
               revision, created_at, updated_at, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          )
          .run(...keyArgs(key), input.variantKey, input.generatorVersion, input.base.json, input.base.hash, input.opsJson, now, now, user.id);
      } else {
        const current = planEditFromRow(existing);
        if (input.ifRevision !== undefined && input.ifRevision !== existing.revision) {
          throw conflict('The edit was changed by someone else in the meantime.', current, 'REVISION');
        }
        if (input.variantKey !== existing.variant_key) {
          throw conflict('The edit belongs to a different floor plan variant.', current, 'VARIANT');
        }
        if (input.base && input.base.hash !== existing.base_hash) {
          throw conflict('The floor plan has changed since the edit was started.', current, 'BASE');
        }
        // Ausgangsfassung und ihr Generatorstand bleiben unverändert; nur die Operationen werden ersetzt
        ctx.db
          .prepare(`UPDATE floorplan_edits SET ops = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE ${WHERE}`)
          .run(input.opsJson, now, user.id, ...keyArgs(key));
      }
      return loadMeta(key)!;
    })();
    // Lernen aus Korrekturen (Dok. 52 §3, L-a): neue bzw. geänderte Operationen als Signale protokollieren (nie blockierend)
    recordPlanFeedback(ctx, user, key, prevOps, saved.ops, (req.body as { learningContext?: unknown } | undefined)?.learningContext);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ edit: planEditFromRow(saved) });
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
