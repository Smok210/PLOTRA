import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { chargeCredits, chargeOnSaveEnabled } from '../lib/credits.js';
import {
  computeChecksum,
  evaluationFull,
  evaluationSummary,
  getEvaluation,
  getUser,
  initialZone,
  insertEvaluation,
  nextScenarioName,
  projectReferencePoint,
  stripMeshData,
  touchProject,
  userSettings,
  variantBaseObjects,
  type EvaluationRow,
} from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { parseGeneratorTargets, sanitizeGeneratorTargets, upsertZoneTargets } from '../lib/generatorTargets.js';
import { buildingIdsOf, copyPlanEdits, prunePlanEdits } from '../lib/planEditsLifecycle.js';
import { nowIso, objectId } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import type { LonLat } from '../lib/geo.js';
import { plotChanged } from '../lib/site/siteMap.js';
import { objectIdSchema, parse, sanitizedName } from '../lib/validate.js';
import { cachedStatistics, computeStatisticsCached } from '../lib/statistics.js';

const P = PERMISSIONS;

const plotraObjectList = z
  .array(z.object({ id: z.string().min(1, 'id should not be empty'), type: z.string() }).passthrough())
  .max(1000, 'plotraObjects must contain no more than 1000 elements');

const saveSchema = z.object({
  plotraObjects: plotraObjectList,
  globalInputs: z.object({ blockPlanConfig: z.record(z.string(), z.unknown()), parkingConfig: z.record(z.string(), z.unknown()) }).passthrough(),
  duplicate: z.boolean().optional(),
  expectedChecksum: z.string().optional(),
  statistics: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
  name: sanitizedName.optional(),
});

/**
 * Statistics: arrays are stored as sent; the client object form is converted via @plotra/engine.computeStatistics.
 * Performance 09.12.2026: die Umrechnung wartet die Speicherung nicht mehr ab (mit Tiefgarage dauerte sie Minuten im Hauptthread). Liegt
 * das Ergebnis für genau diese Objektliste schon vor (lib/statistics.ts), wird es sofort gespeichert; sonst zunächst die bisherigen
 * Kennzahlen (`pending`), und die Rechnung im Rechenpool trägt das Ergebnis nach (refreshStatistics), solange die Variante noch genau
 * diese Objekte hat.
 */
function resolveStatistics(objects: unknown[], statistics: unknown, previous: unknown[]): { list: unknown[]; raw: unknown; pending: boolean } {
  if (Array.isArray(statistics)) return { list: statistics, raw: null, pending: false };
  const hit = cachedStatistics(objects);
  if (hit) return { list: hit, raw: statistics ?? null, pending: false };
  return { list: previous, raw: statistics ?? null, pending: true };
}

/** Kennzahlen im Hintergrund rechnen und eintragen, wenn die Variante noch dieselbe Prüfsumme hat (kein neuerer Stand überschrieben) */
function refreshStatistics(ctx: Ctx, evaluationId: string, projectId: string, checksum: string, objects: unknown[], updatedBy: string) {
  void computeStatisticsCached(objects).then((list) => {
    if (!list) return;
    try {
      const r = ctx.db.prepare('UPDATE evaluations SET statistics = ? WHERE id = ? AND checksum = ?').run(toJson(list), evaluationId, checksum);
      // gleiche Prüfsumme: die geöffnete Variante lädt nicht neu, Übersichten anderer Varianten holen die Kennzahlen
      if (r.changes) ctx.rt.toProject(projectId, 'evaluationUpdated', { projectId, evaluationId, checksum, updatedBy, statisticsOnly: true });
    } catch (err) {
      console.warn('[api] statistics update failed', err instanceof Error ? err.message : err);
    }
  });
}

export function evaluationRouter(ctx: Ctx): Router {
  const r = Router();
  r.use(['/evaluation', '/favourite'], requireAuth(ctx));

  const loadEval = (id: string): EvaluationRow => {
    const ev = getEvaluation(ctx, id);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    return ev;
  };

  r.get('/evaluation/list/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const rows = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at').all(req.params.projectId) as EvaluationRow[];
    res.json(rows.map((e) => evaluationSummary(ctx, e, user.id)));
  });

  r.delete('/evaluation/list/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId, P.UPDATE_PROJECT);
    const { evaluationIds } = parse(z.object({ evaluationIds: z.array(objectIdSchema).min(1) }), req.body ?? {});
    const del = ctx.db.prepare('DELETE FROM evaluations WHERE id = ? AND project_id = ?');
    let deleted = 0;
    ctx.db.transaction(() => {
      for (const id of evaluationIds) deleted += del.run(id, req.params.projectId).changes;
    })();
    touchProject(ctx, req.params.projectId);
    ctx.rt.toProject(req.params.projectId, 'projectUpdated', { projectId: req.params.projectId, deletedEvaluationIds: evaluationIds });
    res.json({ success: true, deletedCount: deleted });
  });

  /** Übersicht aller Varianten eines Projekts mit Objekten (Vorschaubilder, Vergleich) – ein Request statt einer je Variante. */
  r.get('/evaluation/overview/:projectId', (req, res) => {
    const { user } = authOf(req);
    requireProject(ctx, user.id, req.params.projectId);
    const rows = ctx.db.prepare('SELECT * FROM evaluations WHERE project_id = ? ORDER BY created_at').all(req.params.projectId) as EvaluationRow[];
    res.json(rows.map((e) => evaluationFull(ctx, e, user.id)));
  });

  r.post('/evaluation/new', (req, res) => {
    const { user } = authOf(req);
    const { projectId, fromEvaluationId } = parse(z.object({ projectId: objectIdSchema, fromEvaluationId: objectIdSchema.optional() }), req.body);
    const access = requireProject(ctx, user.id, projectId, P.CREATE_EVALUATION);
    // weitere Variante: Grundstück und generative Zonen (samt Einstellungen) der Ausgangsvariante übernehmen
    if (fromEvaluationId) {
      const src = loadEval(fromEvaluationId);
      if (src.project_id !== projectId) throw new HttpError(404, 'Scenario not found');
      const ev = insertEvaluation(ctx, {
        projectId,
        creatorId: user.id,
        name: nextScenarioName(ctx, projectId),
        plotraObjects: variantBaseObjects(fromJson(src.plotra_objects, [])),
        referencePoint: fromJson(src.reference_point, projectReferencePoint(ctx, access.project)),
        config: fromJson(src.config, userSettings(getUser(ctx, user.id)!).projectDefaults),
        seed: src.seed,
        // Einstellungen der generativen Zonen (gleiche Zonen-ids) – Generator-Ziele mitnehmen
        generatorTargets: parseGeneratorTargets(src.generator_targets),
      });
      ctx.rt.toProject(projectId, 'evaluationCreated', { projectId, evaluationId: ev.id, sourceEvaluationId: src.id });
      res.json(evaluationFull(ctx, ev, user.id));
      return;
    }
    // The very first scenario of a project always starts with the site zone (picked parcels / property) – the client
    // may create it before the asynchronous context finalisation does (redirect race), so do it here as well.
    const isFirst = (ctx.db.prepare('SELECT COUNT(*) AS n FROM evaluations WHERE project_id = ?').get(projectId) as { n: number }).n === 0;
    const property = fromJson(access.project.property, null);
    const ref = projectReferencePoint(ctx, access.project);
    const ev = insertEvaluation(ctx, {
      projectId,
      creatorId: user.id,
      name: nextScenarioName(ctx, projectId),
      plotraObjects: isFirst && property ? [initialZone(property, ref)] : [],
      referencePoint: projectReferencePoint(ctx, access.project),
      config: userSettings(getUser(ctx, user.id)!).projectDefaults,
    });
    ctx.rt.toProject(projectId, 'evaluationCreated', { projectId, evaluationId: ev.id });
    res.json(evaluationFull(ctx, ev, user.id));
  });

  r.post('/evaluation/duplicate/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const src = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, src.project_id, P.CREATE_EVALUATION);
    const copy = insertEvaluation(ctx, {
      projectId: src.project_id,
      creatorId: user.id,
      name: `${src.name} (copy)`.slice(0, 100),
      plotraObjects: fromJson(src.plotra_objects, []),
      referencePoint: fromJson(src.reference_point, [0, 0]),
      config: fromJson(src.config, {}),
      statistics: fromJson(src.statistics, []),
      seed: src.seed,
      imgUrl: src.img_url,
      generatorTargets: parseGeneratorTargets(src.generator_targets),
    });
    // Grundriss-Bearbeitungen gehören zur Variante: mitkopieren
    copyPlanEdits(ctx.db, src.project_id, src.id, copy.id);
    ctx.rt.toProject(src.project_id, 'evaluationCreated', { projectId: src.project_id, evaluationId: copy.id });
    res.json(evaluationFull(ctx, copy, user.id));
  });

  /** Rename: PATCH /evaluation {evaluationId, updates:{name}} (free of charge). */
  r.patch('/evaluation', (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ evaluationId: objectIdSchema, updates: z.object({ name: sanitizedName }) }), req.body);
    const ev = loadEval(body.evaluationId);
    requireProject(ctx, user.id, ev.project_id, P.CREATE_EVALUATION);
    const name = body.updates.name.trim();
    ctx.db.prepare('UPDATE evaluations SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), ev.id);
    const updated = loadEval(ev.id);
    ctx.rt.toProject(ev.project_id, 'evaluationUpdated', { projectId: ev.project_id, evaluationId: ev.id, name, checksum: updated.checksum, updatedBy: user.id });
    res.json(evaluationSummary(ctx, updated, user.id));
  });

  r.get('/evaluation/download-excel/:evaluationId', (req) => {
    const { user } = authOf(req);
    const ev = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, ev.project_id);
    if (user.plan_type === 'FREE') throw new HttpError(461, 'Export is a Pro feature. Upgrade your plan to export your project.');
    throw new HttpError(501, 'Excel export is not available yet.');
  });

  r.post('/evaluation/download-pdf', (req) => {
    const { user } = authOf(req);
    const { evaluationId } = parse(z.object({ evaluationId: objectIdSchema, screenshot: z.string().optional() }), req.body);
    const ev = loadEval(evaluationId);
    requireProject(ctx, user.id, ev.project_id);
    if (user.plan_type === 'FREE') throw new HttpError(461, 'Export is a Pro feature. Upgrade your plan to export your project.');
    throw new HttpError(501, 'PDF export is not available yet.');
  });

  /**
   * Generator-Ziele einer Zone speichern (Arbeitsmodi Stufe 3): `{ zoneId, inputs, preset? }` setzt, `{ zoneId, inputs: null }`
   * entfernt; `{ zones: {…} }` übernimmt mehrere Zonen auf einmal (Migration aus dem Browser – vorhandene Server-Ziele gewinnen).
   * Ändert weder Objekte noch Prüfsumme (kein Konflikt mit dem automatischen Speichern), wohl aber „zuletzt geändert“ der Variante,
   * damit die Kennwerte der Projektübersicht neu gerechnet werden. Kostenlos.
   */
  r.put('/evaluation/:evaluationId/generator-targets', (req, res) => {
    const { user } = authOf(req);
    const ev = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, ev.project_id, P.CREATE_EVALUATION);
    const inputsSchema = z.record(z.string(), z.unknown());
    const body = parse(
      z.union([
        z.object({ zoneId: z.string().min(1).max(64), inputs: inputsSchema.nullable(), preset: z.string().max(40).optional() }),
        z.object({ zones: z.record(z.string().min(1).max(64), z.object({ inputs: inputsSchema, preset: z.string().max(40).optional() })) }),
        // Hauptnutzung der Variante (Dok. 121); null = Wohnen wie bisher
        z.object({ use: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/i).nullable() }),
      ]),
      req.body,
    );
    const now = nowIso();
    let next = parseGeneratorTargets(ev.generator_targets);
    try {
      if ('use' in body) {
        next = { zones: next?.zones ?? {} };
        if (body.use) next.use = body.use;
      } else if ('zoneId' in body) next = upsertZoneTargets(next, body.zoneId, body.inputs ? { inputs: body.inputs, ...(body.preset ? { preset: body.preset } : {}) } : null, now);
      else
        for (const [zoneId, z] of Object.entries(body.zones)) {
          if (next?.zones[zoneId]) continue;
          next = upsertZoneTargets(next, zoneId, { inputs: z.inputs, ...(z.preset ? { preset: z.preset } : {}) }, now);
        }
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const clean = sanitizeGeneratorTargets(next) ?? { zones: {} };
    ctx.db
      .prepare('UPDATE evaluations SET generator_targets = ?, updated_at = ? WHERE id = ?')
      .run(Object.keys(clean.zones).length || clean.use ? toJson(clean) : null, now, ev.id);
    res.json({ generatorTargets: clean });
  });

  r.get('/evaluation/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const ev = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, ev.project_id);
    res.json(evaluationFull(ctx, ev, user.id));
  });

  /** Save (autosave) – optimistic concurrency via expectedChecksum, 1 credit per save (flag charge-on-save). */
  r.patch('/evaluation/:evaluationId', async (req, res) => {
    const { user } = authOf(req);
    const ev = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, ev.project_id, P.CREATE_EVALUATION);
    const body = parse(saveSchema, req.body);
    const objects = stripMeshData(body.plotraObjects);
    const config = { blockPlanConfig: body.globalInputs.blockPlanConfig, parkingConfig: body.globalInputs.parkingConfig };
    const checksum = computeChecksum(objects, config);
    // nichts geändert (gleiche Prüfsumme): weder Kennzahlen rechnen noch speichern (die Prüfung im Schreibvorgang unten bleibt maßgeblich)
    if (!body.duplicate && ev.checksum && checksum === ev.checksum && (body.expectedChecksum === undefined || body.expectedChecksum === ev.checksum)) {
      // Kennzahlen ohne Objektänderung (bearbeitete Stellplätze im UG-Grundriss, Nutzer 10.12.2026): nur die mitgeschickten nachtragen,
      // damit Übersicht und Vergleich der anderen Varianten sie zeigen – ohne Credits, ohne neuen Stand
      if (body.statistics && !Array.isArray(body.statistics)) {
        const raw = toJson(body.statistics);
        if (raw !== ev.statistics_raw) ctx.db.prepare('UPDATE evaluations SET statistics_raw = ? WHERE id = ? AND checksum = ?').run(raw, ev.id, ev.checksum);
      }
      res.json(evaluationSummary(ctx, ev, user.id));
      return;
    }
    const stats = resolveStatistics(objects, body.statistics, fromJson(ev.statistics, []));

    if (body.duplicate) {
      const copy = ctx.db.transaction(() => {
        if (chargeOnSaveEnabled(ctx)) chargeCredits(ctx, user.id, ctx.cfg.saveCost, 'evaluation-duplicate', ev.id);
        return insertEvaluation(ctx, {
          projectId: ev.project_id,
          creatorId: user.id,
          name: (body.name ?? `${ev.name} (copy)`).slice(0, 100),
          plotraObjects: objects,
          referencePoint: fromJson(ev.reference_point, [0, 0]),
          config,
          statistics: stats.list,
          statisticsRaw: stats.raw ?? undefined,
          seed: ev.seed,
          imgUrl: ev.img_url,
          generatorTargets: parseGeneratorTargets(ev.generator_targets),
        });
      })();
      if (stats.pending) refreshStatistics(ctx, copy.id, ev.project_id, copy.checksum, objects, user.id);
      copyPlanEdits(ctx.db, ev.project_id, ev.id, copy.id);
      prunePlanEdits(ctx.db, ev.project_id, copy.id, buildingIdsOf(objects));
      ctx.rt.toProject(ev.project_id, 'evaluationCreated', { projectId: ev.project_id, evaluationId: copy.id, sourceEvaluationId: ev.id });
      res.json(evaluationSummary(ctx, copy, user.id));
      return;
    }

    const written = ctx.db.transaction(() => {
      // re-read inside the transaction: the check-and-write is atomic
      const current = loadEval(ev.id);
      if (body.expectedChecksum !== undefined && body.expectedChecksum !== current.checksum) {
        throw new HttpError(409, 'The scenario has been changed by another save. Please reload the scenario.', {
          checksum: current.checksum,
        });
      }
      // nichts geändert (gleiche Prüfsumme über Objekte und Einstellungen): kein Credit, kein neuer Stand (Nutzer 30.11.2026 –
      // automatische Speicherungen ohne Änderung kosteten je einen Credit)
      if (current.checksum && checksum === current.checksum) return null;
      if (chargeOnSaveEnabled(ctx)) chargeCredits(ctx, user.id, ctx.cfg.saveCost, 'evaluation-save', ev.id);
      ctx.db
        .prepare(
          `UPDATE evaluations SET plotra_objects = ?, config = ?, statistics = ?, statistics_raw = ?, checksum = ?,
             version = version + 1, invalid = 0, updated_at = ? WHERE id = ?`,
        )
        .run(toJson(objects), toJson(config), toJson(stats.list), stats.raw === null ? null : toJson(stats.raw), checksum, nowIso(), ev.id);
      touchProject(ctx, ev.project_id);
      return loadEval(ev.id);
    })();
    if (!written) {
      res.json(evaluationSummary(ctx, loadEval(ev.id), user.id));
      return;
    }
    const saved = written;
    if (stats.pending) refreshStatistics(ctx, ev.id, ev.project_id, saved.checksum, objects, user.id);
    ctx.rt.toProject(ev.project_id, 'evaluationUpdated', {
      projectId: ev.project_id,
      evaluationId: ev.id,
      checksum: saved.checksum,
      updatedBy: user.id,
    });
    // Standort-Tool: Grundstücksgrenze geändert → offene Standort-Pläne laden neu (der Abruf rechnet für das neue Grundstück)
    try {
      if (plotChanged(fromJson<unknown[]>(ev.plotra_objects, []), objects as unknown[], fromJson<LonLat>(ev.reference_point, [0, 0]))) {
        ctx.rt.toProject(ev.project_id, 'siteMapUpdated', { projectId: ev.project_id, evaluationId: ev.id, reason: 'plot' });
        // Steckbrief: seine Luftlinien beziehen sich auf dasselbe Grundstück – der nächste Abruf bezieht sie neu
        ctx.rt.toProject(ev.project_id, 'siteAnalysisUpdated', ev.project_id);
      }
    } catch (e) {
      console.warn('[api] site plot check failed', (e as Error).message);
    }
    res.json(evaluationSummary(ctx, saved, user.id));
  });

  r.delete('/evaluation/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const ev = loadEval(req.params.evaluationId);
    requireProject(ctx, user.id, ev.project_id, P.UPDATE_PROJECT);
    ctx.db.prepare('DELETE FROM evaluations WHERE id = ?').run(ev.id);
    prunePlanEdits(ctx.db, ev.project_id, ev.id, new Set());
    touchProject(ctx, ev.project_id);
    ctx.rt.toProject(ev.project_id, 'projectUpdated', { projectId: ev.project_id, deletedEvaluationIds: [ev.id] });
    res.json({ success: true });
  });

  /* ---------------- favourites ---------------- */

  r.post('/favourite', (req, res) => {
    const { user } = authOf(req);
    const { evaluationId } = parse(z.object({ evaluationId: objectIdSchema }), req.body);
    const ev = loadEval(evaluationId);
    requireProject(ctx, user.id, ev.project_id, P.CREATE_FAVOURITE);
    const existing = ctx.db.prepare('SELECT * FROM favourites WHERE user_id = ? AND evaluation_id = ?').get(user.id, ev.id) as
      | { id: string; created_at: string }
      | undefined;
    const id = existing?.id ?? objectId();
    const createdAt = existing?.created_at ?? nowIso();
    if (!existing) {
      ctx.db.prepare('INSERT INTO favourites (id, user_id, evaluation_id, created_at) VALUES (?, ?, ?, ?)').run(id, user.id, ev.id, createdAt);
    }
    res.json({ _id: id, favouriteId: id, evaluationId: ev.id, userId: user.id, createdAt });
  });

  r.delete('/favourite/:favouriteId', (req, res) => {
    const { user } = authOf(req);
    const info = ctx.db.prepare('DELETE FROM favourites WHERE id = ? AND user_id = ?').run(req.params.favouriteId, user.id);
    if (info.changes === 0) throw new HttpError(404, 'Favourite not found');
    res.json({ success: true });
  });

  return r;
}
