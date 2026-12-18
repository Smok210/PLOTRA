/**
 * Grundrisse (Pro): Auftrag je Gebäude anlegen, Stand abfragen, abbrechen.
 *
 *   POST   /api/compute/floor-plans          → 202 Auftrag (Blöcke aus dem Cache sind sofort fertig)
 *   GET    /api/compute/floor-plans/:jobId   → Stand und Ergebnisse (nur eigene Aufträge)
 *   DELETE /api/compute/floor-plans/:jobId   → abbrechen
 *   GET    /api/compute/floor-plans/saved?projectId&scenarioId → zuletzt berechnete Grundrisse der Variante (Leserecht)
 *   PUT    /api/compute/floor-plans/saved    → fertigen Auftrag bzw. gewählte Varianten ablegen (Recht, Varianten zu speichern)
 *   GET    /api/floor-plan-library           → Musterverzeichnis der Grundrissbibliothek (nur Lesen, angemeldet)
 *
 * Socket-Ereignisse an den Nutzer: floorPlanProgress (≤ 2/s), floorPlanReady (Auftrag beendet).
 */
import { saveModulePattern, validateModulePattern } from '../lib/modulePatterns.js';
import { Router } from 'express';
import { z } from 'zod';

/** Feldraster: Feldmaß und Fensterbreiten in mm (Dok. 94 §7 Schritt 1) */
const gridSpecSchema = z.object({ fieldMm: z.number().min(1875).max(6000), widthsMm: z.array(z.number().min(760).max(3010)).min(1).max(3) }).strict();
import type { Ctx } from '../context.js';
import { fromJson, PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { getCredits, outOfCreditsMessage } from '../lib/credits.js';
import { HttpError } from '../lib/errors.js';
import { applyEnvironment, getSiteEnvironment, noiseMapState, type SiteEnvironment } from '../lib/environment/index.js';
import { noiseTeilung, type NoiseTeilungEngine, type NoiseTeilungResult } from '../lib/environment/teilung.js';
import { resolveWind, windForSite } from '../lib/environment/wind.js';
import { getEvaluation, projectReferencePoint } from '../lib/domain.js';
import { loadEngine } from '../engine.js';
import { floorplanLoadError, LEGAL_STATES, loadFloorplan, type FloorplanJob, type FloorplanModule } from '../lib/floorplans.js';
import { effectiveLearned } from '../lib/learning.js';
import { accessVariantView, deleteAccessVariant, getAccessVariant, listAccessVariants, setAccessVariantStatus } from '../lib/accessVariants.js';
import { activeUnitPatterns, officeKeyOf, statsFor, reworkFor, deleteUnitPattern, getGeneralPattern, getUnitPattern, listGeneralPatterns, listUnitPatterns, optedOut, planPatternView, proposeUnitPattern, saveGeneralPattern, savePlanPattern, setGeneralOptOut, setUnitPatternStatus, toleranceOf } from '../lib/unitPatterns.js';
import { audit, isAdmin } from '../lib/admin.js';
import { officeOf } from '../lib/learning.js';
import { requireProject, type ProjectRow } from '../lib/permissions.js';
import { FLOORPLAN_PLANS } from '../lib/catalog.js';
import { createLimiter } from '../lib/rateLimit.js';
import { objectIdSchema, parse } from '../lib/validate.js';


/** Höchstdauer der Umweltdaten-Abfrage vor der Grundrissberechnung (ms) */
const ENVIRONMENT_BUDGET_MS = 45_000;

type EnvironmentSource = (ctx: Ctx, project: ProjectRow, building: Record<string, unknown>) => Promise<SiteEnvironment | null>;

let environmentOverride: EnvironmentSource | undefined;

/** Nur für Tests: Umweltdaten der Grundrissberechnung aus eingespielten Werten statt aus den Anbietern (nie Live-Dienste in Tests) */
export function setFloorplanEnvironmentOverride(fn: EnvironmentSource | undefined): void {
  environmentOverride = fn;
}

export function floorplanRouter(ctx: Ctx): Router {
  const r = Router();
  const perHour = createLimiter(ctx.cfg.floorplanJobsPerHour, 60 * 60 * 1000);
  r.use('/compute/floor-plans', requireAuth(ctx));

  const service = () => {
    if (!ctx.floorplans) throw new HttpError(503, 'Floor plan service is not running.');
    return ctx.floorplans;
  };

  /**
   * Sicht eines Auftrags; ist er fertig und hat ein Block erst mit einer Ersatzteilung (Teilung.alt) geplant, dazu das Gebäude mit dieser
   * Teilung (`building`, engine adoptTeilungAlternatives: Befund, Teilung.noise und Mixangaben passen zum Grundriss; gesperrte Gebäude
   * und Blöcke mit übernommenem Grundriss bleiben unverändert). Einmal je Auftrag berechnet.
   */
  const viewOf = async (job: FloorplanJob) => {
    const v = service().view(job);
    if (job.status !== 'done' || !job.adoptBase) return v;
    if (job.adopted === undefined) {
      // (Staffelgeschosse, Dok. 118: ihre Ersatzstufe ist die freie Suche um die Kerne – nichts ins Gebäude zu übernehmen)
      const picks = job.blocks.filter((b) => b.teilungAlt && b.blockIndex < 3000).map((b) => ({ blockIndex: b.blockIndex, depth: b.teilungAlt! }));
      const engine = picks.length ? await loadEngine() : null;
      const fn = engine?.['adoptTeilungAlternatives'] as ((b: unknown, p: unknown) => { building: Record<string, unknown>; changed: number[] }) | undefined;
      let r: { building: Record<string, unknown>; changed: number[] } | null = null;
      try {
        r = fn ? fn(job.adoptBase, picks) : null;
      } catch {
        r = null; // Übernahme ist ein Zusatz: ohne sie bleibt die Antwort wie bisher (Gebäude der App unverändert)
      }
      job.adopted = r && r.changed.length ? { building: r.building, blocks: r.changed } : null;
    }
    return job.adopted ? { ...v, building: job.adopted.building, teilungAdopted: job.adopted.blocks } : v;
  };

  r.post('/compute/floor-plans', async (req, res) => {
    const body = parse(
      z.object({
        projectId: objectIdSchema,
        building: z.record(z.string(), z.unknown()),
        // Abschnitt bzw. Staffelgeschoss eines Abschnitts (Dok. 118: 3000 + Abschnitt)
        blockIndex: z.number().int().min(0).max(3200).optional(),
        /** Landesrecht-Profil; die App sendet das Profil des Standorts (Land ohne eigenes Profil: 'MBO'). Ohne Angabe wie bisher 'SN' */
        state: z.enum(LEGAL_STATES).default('SN'),
        mix: z.record(z.string(), z.number().min(0).max(1000)).optional(),
        effort: z.enum(['fast', 'normal']).default('normal'),
        /**
         * Hauptwindrichtung (Herkunft, Grad ab Nord) für die Freisitzlage, Regel UMW-W1 – nur die Übersteuerung des Nutzers: eine
         * Zahl, oder null = bewusst ohne Windregel. Ohne Angabe bestimmt der Server die Richtung aus den Windrosen der
         * DWD-Stationen am Bezugspunkt des Projekts, ohne Station in der Nähe gilt die Annahme 240° (environment/wind.ts;
         * Antwort: settings.windFromDeg, settings.windSource)
         */
        windFromDeg: z.number().min(0).max(360).nullable().optional(),
        /**
         * Lärmstufe der Straßenseite im geschlossenen Blockrand (Regeln UMW-L*); ohne Angabe laut wie bisher. Nur Rückfall, wenn die
         * Lärmkarte nicht abrufbar ist: hat sie geantwortet, bestimmt sie den Lärm jeder Fassade – auch „nichts kartiert“ (unter der
         * Kartierungsschwelle) – und diese Angabe entfällt (Antwort: settings.noiseSource = 'map')
         */
        streetNoise: z.enum(['quiet', 'moderate', 'loud', 'very_loud']).optional(),
        /** Balkone und Loggien auf die Wohnfläche (§ 4 Nr. 4 WoFlV): 0,25 = ein Viertel (Regel, ohne Angabe), 0,5 = die Hälfte */
        freisitzShare: z.union([z.literal(0.25), z.literal(0.5)]).optional(),
        /** Fassadenraster aus der Fassadengestaltung des Gebäudes (Dok. 94 §7 Schritt 1): Feldmaß und Fensterbreiten in mm */
        // je Seite ein eigenes Raster oder null (kein Raster); fieldMm 0 mit leeren Breiten = nur die Seiten (Nutzer 13.12.2026)
        facadeGrid: z
          .object({
            fieldMm: z.number().min(0).max(6000),
            widthsMm: z.array(z.number().min(760).max(3010)).max(3),
            sides: z.object(Object.fromEntries((['N', 'E', 'S', 'W'] as const).map((k) => [k, gridSpecSchema.nullable().optional()])) as Record<'N' | 'E' | 'S' | 'W', z.ZodOptional<z.ZodNullable<typeof gridSpecSchema>>>).strict().optional()
          })
          .strict()
          .refine((g) => (g.fieldMm === 0 ? g.widthsMm.length === 0 && !!g.sides : g.fieldMm >= 1875 && g.widthsMm.length >= 1), { message: 'facadeGrid: Feldmaß 1875–6000 mm mit Breiten, oder 0 mit Seiten' })
          .optional(),
        /** Baukörper der übrigen Gebäude des Szenarios (Projekt-Koordinaten, Traufhöhe) für die Besonnung (UMW-B5) */
        scenarioPrisms: z
          .array(z.object({ polygon: z.array(z.object({ x: z.number().finite(), y: z.number().finite() })).min(3).max(400), height: z.number().min(0).max(1000), base: z.number().min(0).max(1000).optional() }))
          .max(500)
          .optional(),
        /** Projekteinstellungen der Engine (Wandstärken, Kerne) für die Teilung nach Lärm (Regel UMW-L12), wie bei regenerate-building */
        userProjectDefaults: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
    );
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, body.projectId, PERMISSIONS.CREATE_EVALUATION);
    if (!FLOORPLAN_PLANS.has(user.plan_type)) {
      throw new HttpError(461, 'Floor plans are available from the Studio plan.', { reason: 'PLAN_REQUIRED', feature: 'floor-plans' });
    }
    const svc = service();
    if (svc.openJobsOf(user.id) >= ctx.cfg.floorplanJobsPerUser) {
      res.setHeader('Retry-After', '30');
      throw new HttpError(429, 'A floor plan calculation is already running. Please wait until it has finished.', { retryAfter: 30 });
    }
    if (svc.queueLength() >= ctx.cfg.floorplanQueueMax) {
      res.setHeader('Retry-After', '60');
      throw new HttpError(429, 'The floor plan service is busy. Please try again in a minute.', { retryAfter: 60 });
    }
    // Credits vorab prüfen (gebucht wird erst nach erfolgreicher Berechnung)
    const credits = getCredits(ctx, user.id);
    const available = user.plan_type === 'FREE' ? credits.free : credits.license;
    if (available < ctx.cfg.floorplanCost) {
      throw new HttpError(461, outOfCreditsMessage(user.plan_type), { reason: 'OUT_OF_CREDITS', required: ctx.cfg.floorplanCost, available });
    }
    const limit = perHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for floor plan calculations reached.', { retryAfter: limit.retryAfterSec });
    }
    if (!(await loadFloorplan())) {
      throw new HttpError(503, `The floor plan generator (@plotra/floorplan) is not available. Build packages/floorplan first.${floorplanLoadError() ? ` Cause: ${floorplanLoadError()}` : ''}`);
    }
    // Umweltdaten aus öffentlichen Karten (Dok. 49); ohne Ergebnis in der Zeitgrenze gelten die bisherigen Annahmen
    const env = await Promise.race([
      (environmentOverride ? environmentOverride(ctx, access.project, body.building) : getSiteEnvironment(ctx, access.project, body.building, undefined, body.scenarioPrisms ?? [])).catch((): SiteEnvironment | null => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ENVIRONMENT_BUDGET_MS).unref()),
    ]);
    // Regel UMW-L12: passt die Teilung nicht zu den jetzt bekannten Lärmwerten, rechnet die Engine den Baukörper mit ihnen neu (gleiche
    // Abschnitte und Varianten); die Grundrisse entstehen aus dieser Teilung, und die App übernimmt das Gebäude aus der Antwort
    let building = body.building;
    let noise: NoiseTeilungResult | null = null;
    const engine = await loadEngine();
    if (engine) {
      // Auftrag für einen Block: ohne Laubengang-Alternative (andere Abschnitte gäben der Blocknummer eine andere Bedeutung; spart die
      // zweite volle Neuberechnung vor dem Anlegen des Auftrags)
      noise = await noiseTeilung(engine as NoiseTeilungEngine, body.building, env, body.userProjectDefaults, { alternative: body.blockIndex === undefined });
      if (noise) building = noise.building;
    }
    // Straße immer nach der Lärmkarte (Nutzer 17.11.2026): hat sie alle Außenfassaden beantwortet ('map'), gilt allein die Karte – auch
    // „nichts kartiert“ (unter der Kartierungsschwelle, Klasse ruhig an der Fassade); die Annahme „Straße laut“ und die Angabe von Hand
    // entfallen. Nur teilweise beantwortet ('partial'): die Angabe von Hand bleibt für die Straßenseiten ohne Kartenwert (der Generator
    // nimmt sie nur dort, host/adapter.ts). Nicht abrufbar: Rückfall auf die Annahme bzw. die Angabe von Hand. Korrekturen je Fassade
    // (Karte „Umwelt“) bleiben in jedem Fall.
    const mapState = noiseMapState(noise ? noise.env : env);
    // Hauptwindrichtung: Übersteuerung des Nutzers vor dem Wert der Stationsdaten am Bezugspunkt vor der Annahme (Rechnung aus der
    // mitgelieferten Tabelle, keine Abfrage nach außen)
    const wind = resolveWind(body.windFromDeg, windForSite(projectReferencePoint(ctx, access.project)));
    const streetNoise = mapState === 'map' ? undefined : body.streetNoise;
    // Lernen aus Korrekturen (Dok. 52 §3): wirksame Präferenzen des Nutzers (global + Büro, Büro gewinnt; aus bei learning = 'off')
    const learned = effectiveLearned(ctx, user);
    const job = await svc.create({
      userId: user.id,
      projectId: body.projectId,
      // Umweltwerte nach den Blöcken des Gebäudes, aus dem die Grundrisse entstehen (gewählte Laubengang-Fassung: umgelegt)
      building: applyEnvironment(building, noise ? noise.env : env),
      userBuilding: building,
      ...(noise ? { noise: { blocks: noise.blocks, ...(noise.alternative ? { alternative: noise.alternative } : {}) } } : {}),
      ...(body.blockIndex !== undefined ? { blockIndex: body.blockIndex } : {}),
      adoptBase: building,
      project: { state: body.state, ...(body.mix ? { mix: body.mix } : {}), effort: body.effort, ...(wind.windFromDeg !== null ? { windFromDeg: wind.windFromDeg } : {}), ...(streetNoise ? { streetNoise } : {}), ...(body.facadeGrid ? { facadeGrid: body.facadeGrid } : {}), ...(body.freisitzShare === 0.5 ? { freisitzShare: 0.5 } : {}) },
      windSource: wind.windSource,
      ...(wind.wind ? { wind: wind.wind } : {}),
      noiseSource: mapState === 'map' ? 'map' : mapState === 'partial' ? 'partial' : streetNoise ? 'manual' : 'default',
      learned,
      // eigene Wohnungsmuster des Büros (Nutzer 29.11.2026): freigegebene gehen in die Bibliothek dieser Berechnung, mit gelerntem
      // Gewicht je Muster (Dok. 131 Stufe 5)
      customPatterns: await activeUnitPatterns(ctx, user, learned?.settings.patternScale),
      ...((noise ? noise.env : env)?.noise ? { noiseMap: (noise ? noise.env : env)!.noise! } : {}),
    });
    if (!job.blocks.length) throw new HttpError(400, 'The building has no detailed blocks.');
    // Gebäude mit der Teilung nach Lärm nur in dieser Antwort (die Abfragen des Stands bleiben klein)
    // (und die nicht gewählte Laubengang-Fassung an der Lärmseite, die die App zum Übernehmen anbietet)
    // (fertig aus dem Cache mit Ersatzteilung: das Gebäude mit der übernommenen Teilung, siehe viewOf)
    const view = await viewOf(job);
    res.status(202).json({ ...(noise ? { building: noise.building } : {}), ...view, ...(noise?.alternativeBuilding ? { alternativeBuilding: noise.alternativeBuilding } : {}) });
  });

  // Grundrissbibliothek: unsere Grundmuster mit Beschreibung, Anwendungsbereich und Beispielgrundriss (ohne Grammatik)
  r.get('/floor-plan-library', requireAuth(ctx), async (_req, res) => {
    const fp = await loadFloorplan();
    if (!fp?.patternCatalog) {
      throw new HttpError(503, `The floor plan generator (@plotra/floorplan) is not available. Build packages/floorplan first.${floorplanLoadError() ? ` Cause: ${floorplanLoadError()}` : ''}`);
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.json(fp.patternCatalog());
  });

  // Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026): Liste, Freigabe/Ausschalten, Löschen – angemeldet, je Büro.
  // Dok. 131 Stufe 2: dazu die allgemeinen Muster (für alle freigegeben), die das Büro für sich ausschalten kann
  r.get('/unit-patterns', requireAuth(ctx), (req, res) => {
    const user = authOf(req).user;
    const off = optedOut(ctx, user);
    const own = listUnitPatterns(ctx, user);
    const general = listGeneralPatterns(ctx, 'active');
    // Nutzung im eigenen Büro (Dok. 131 Stufe 5): Abschnitte mit dem Muster im besten Grundriss, Urteile der Bearbeitungen
    const stats = statsFor(ctx, [...own, ...general], officeKeyOf(user));
    const rework = reworkFor(ctx, [...own, ...general], officeKeyOf(user));
    res.json({
      patterns: own.map((p) => planPatternView(p, { stats: stats.get(p.id), rework: rework.get(p.id) })),
      general: general.map((p) => planPatternView(p, { optedOut: off.has(p.id), stats: stats.get(p.id), rework: rework.get(p.id) })),
    });
  });
  // Muster aus Plan (Dok. 131): `request` = Skizze + Feld (Stufe 2) oder `plan` = Wohnung einer Grundriss-Fassung aus dem Editor
  // (Stufe 3, Umwandlung auf dem Server). `dryRun`: nur prüfen (Prüfansicht), nichts speichern.
  r.post('/unit-patterns/from-plan', requireAuth(ctx), async (req, res) => {
    const body = parse(
      z.object({
        request: z.unknown().optional(),
        plan: z.object({ after: z.unknown(), before: z.unknown().optional(), unitIndex: z.number().int().min(0).max(999) }).passthrough().optional(),
        onlyOffice: z.boolean().optional(),
        projectId: z.string().max(64).nullable().optional(),
        general: z.boolean().optional(),
        dryRun: z.boolean().optional(),
      }),
      req.body,
    );
    const user = authOf(req).user;
    if (!body.request && !body.plan) throw new HttpError(400, 'Either request or plan is required.');
    if (body.general && !isAdmin(ctx, user)) throw new HttpError(403, 'Only administrators can save patterns for everyone.');
    const fp = await loadFloorplan();
    const author = officeOf(user).label ?? 'PLOTRA';
    let out: NonNullable<ReturnType<NonNullable<FloorplanModule['planPatternFromRequest']>>>;
    let shown: { sketchAfter: unknown; sketchBefore: unknown; field: unknown } | null = null;
    let req0: Record<string, unknown>;
    if (body.plan) {
      if (!fp?.planPatternFromPlan) throw new HttpError(503, 'The floor plan generator cannot build patterns from plans on this server.');
      const p0 = body.plan as Record<string, unknown>;
      const o = fp.planPatternFromPlan({ ...p0, author });
      out = o;
      shown = { sketchAfter: o.sketchAfter, sketchBefore: o.sketchBefore, field: o.field };
      // gespeichert wird die Skizze samt Feld (wie Stufe 2), nicht die ganze Grundriss-Fassung
      req0 = { after: o.sketchAfter, before: o.sketchBefore, field: o.field, ...(typeof p0.tolerance === 'string' ? { tolerance: p0.tolerance } : {}), ...(typeof p0.label_de === 'string' ? { label_de: p0.label_de } : {}), ...(typeof p0.state === 'string' ? { state: p0.state } : {}) };
    } else {
      if (!fp?.planPatternFromRequest) throw new HttpError(503, 'The floor plan generator cannot build patterns from plans on this server.');
      req0 = (body.request && typeof body.request === 'object' ? body.request : {}) as Record<string, unknown>;
      out = fp.planPatternFromRequest({ ...req0, author });
    }
    const check = { reproduced: out.reproduced, maxDevMm: out.maxDevMm, devByTag: out.devByTag, probes: out.probes, changes: out.changes, ...(out.notes_de?.length ? { notes_de: out.notes_de } : {}), ...(shown ?? {}) };
    if (!out.ok || !out.pattern) {
      res.status(422).json({ saved: false, errors: out.errors, check });
      return;
    }
    if (body.dryRun) {
      res.json({ saved: false, errors: out.errors, check, pattern: { id: out.pattern.id, label_de: out.pattern.label_de, unitTypes: out.pattern.unitTypes } });
      return;
    }
    const src = { request: { ...req0, author: undefined }, outcome: { reproduced: out.reproduced, maxDevMm: out.maxDevMm, devByTag: out.devByTag, probes: out.probes, changes: out.changes, ...(out.notes_de?.length ? { notes_de: out.notes_de } : {}) } };
    if (body.general) {
      if (!fp?.releasePlanPattern) throw new HttpError(503, 'The floor plan generator cannot release patterns on this server.');
      const g = fp.releasePlanPattern(out.pattern);
      const row = saveGeneralPattern(ctx, user, g, src, null);
      audit(ctx, user.id, 'unit-pattern.create-general', 'unit_pattern', g.id, { label: g.label_de });
      res.status(201).json({ saved: true, pattern: planPatternView(row), check });
      return;
    }
    const row = savePlanPattern(ctx, user, out.pattern, src, { onlyOffice: !!body.onlyOffice, projectId: body.projectId ?? null });
    res.status(201).json({ saved: true, pattern: planPatternView(row), check });
  });
  // Zimmer- oder Büromodul als Muster (Dok. 121 §18, Fundament): prüfen und beim Büro speichern; Prüfung durch den Admin wie bei
  // Wohnungen. `dryRun`: nur prüfen. Der Wohnungsgenerator rechnet damit nicht; eingesetzt wird es auf wt/nutzungen.
  r.post('/unit-patterns/module', requireAuth(ctx), (req, res) => {
    const body = parse(z.object({ pattern: z.unknown(), onlyOffice: z.boolean().optional(), projectId: z.string().max(64).nullable().optional(), dryRun: z.boolean().optional() }), req.body);
    const v = validateModulePattern(body.pattern);
    if (!v.pattern) {
      res.status(422).json({ saved: false, errors: v.errors });
      return;
    }
    if (body.dryRun) {
      res.json({ saved: false, errors: [], pattern: { id: v.pattern.id, label_de: v.pattern.label_de, use: v.pattern.use, kind: v.pattern.kind } });
      return;
    }
    const row = saveModulePattern(ctx, authOf(req).user, v.pattern, { onlyOffice: !!body.onlyOffice, projectId: body.projectId ?? null });
    res.status(201).json({ saved: true, pattern: planPatternView(row) });
  });
  // Muster aus einem Plan mit anderer Feldtoleranz neu erzeugen (Dok. 131 §7): aus der gespeicherten Skizze, als neues Muster des
  // Büros (gleiche Prüfung wie beim Speichern); das bisherige bleibt, bis das Büro es löscht
  r.post('/unit-patterns/:id/tolerance', requireAuth(ctx), async (req, res) => {
    const { tolerance } = parse(z.object({ tolerance: z.enum(['eng', 'normal', 'weit']) }), req.body);
    const user = authOf(req).user;
    const row = getUnitPattern(ctx, user, String(req.params.id));
    if (!row) throw new HttpError(404, 'Pattern not found');
    const src = fromJson<{ request?: Record<string, unknown> }>(row.source ?? '{}', {});
    if (!src.request || typeof src.request !== 'object') throw new HttpError(409, 'Only patterns saved from a floor plan can be recreated with another tolerance.');
    if (toleranceOf(src.request) === tolerance) throw new HttpError(409, 'The pattern already uses this tolerance.');
    const fp = await loadFloorplan();
    if (!fp?.planPatternFromRequest) throw new HttpError(503, 'The floor plan generator cannot build patterns from plans on this server.');
    const req0 = { ...src.request, tolerance };
    const out = fp.planPatternFromRequest({ ...req0, author: officeOf(user).label ?? 'PLOTRA' });
    const check = { reproduced: out.reproduced, maxDevMm: out.maxDevMm, devByTag: out.devByTag, probes: out.probes, changes: out.changes, ...(out.notes_de?.length ? { notes_de: out.notes_de } : {}) };
    if (!out.ok || !out.pattern) {
      res.status(422).json({ saved: false, errors: out.errors, check });
      return;
    }
    const saved = savePlanPattern(ctx, user, out.pattern, { request: req0, outcome: check }, { onlyOffice: row.review === null, projectId: row.project_id ?? null });
    res.status(201).json({ saved: true, pattern: planPatternView(saved), check, previous: row.id });
  });
  r.patch('/unit-patterns/:id', requireAuth(ctx), (req, res) => {
    const { status, propose } = parse(z.object({ status: z.enum(['draft', 'active', 'off']).optional(), propose: z.boolean().optional() }), req.body);
    const user = authOf(req).user;
    const id = String(req.params.id);
    if (!getUnitPattern(ctx, user, id)) throw new HttpError(404, 'Pattern not found');
    if (status === 'active' && !FLOORPLAN_PLANS.has(user.plan_type)) throw new HttpError(461, 'Floor plans are available from the Studio plan.', { reason: 'PLAN_REQUIRED', feature: 'floor-plans' });
    if (status) setUnitPatternStatus(ctx, user, id, status);
    if (propose !== undefined) proposeUnitPattern(ctx, user, id, propose);
    res.json(planPatternView(getUnitPattern(ctx, user, id)!));
  });
  r.delete('/unit-patterns/:id', requireAuth(ctx), (req, res) => {
    if (!deleteUnitPattern(ctx, authOf(req).user, String(req.params.id))) throw new HttpError(404, 'Pattern not found');
    res.json({ ok: true });
  });
  // allgemeines Muster für das eigene Büro aus- bzw. wieder einschalten
  r.post('/unit-patterns/general/:id/opt-out', requireAuth(ctx), (req, res) => {
    const { off } = parse(z.object({ off: z.boolean() }), req.body);
    const user = authOf(req).user;
    const id = String(req.params.id);
    if (!getGeneralPattern(ctx, id)) throw new HttpError(404, 'Pattern not found');
    setGeneralOptOut(ctx, user, id, off);
    res.json({ id, optedOut: off });
  });

  // Erschließungsvarianten des Büros (Nutzer 29.11.2026): Liste (mit den Kennungen der freigegebenen für die Generierung in der App),
  // Freigabe/Ausschalten, Löschen
  r.get('/access-variants', requireAuth(ctx), (req, res) => {
    const user = authOf(req).user;
    const list = listAccessVariants(ctx, user).map(accessVariantView);
    res.json({ variants: list, active: list.filter((v) => v.status === 'active').map((v) => v.id) });
  });
  r.patch('/access-variants/:id', requireAuth(ctx), (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['draft', 'active', 'off']) }), req.body);
    const user = authOf(req).user;
    const id = String(req.params.id);
    if (!getAccessVariant(ctx, user, id)) throw new HttpError(404, 'Access variant not found');
    if (status === 'active' && !FLOORPLAN_PLANS.has(user.plan_type)) throw new HttpError(461, 'Floor plans are available from the Studio plan.', { reason: 'PLAN_REQUIRED', feature: 'floor-plans' });
    res.json(accessVariantView(setAccessVariantStatus(ctx, user, id, status)!));
  });
  r.delete('/access-variants/:id', requireAuth(ctx), (req, res) => {
    if (!deleteAccessVariant(ctx, authOf(req).user, String(req.params.id))) throw new HttpError(404, 'Access variant not found');
    res.json({ ok: true });
  });

  // Grundrisse behalten (Nutzer 10.12.2026): Aufträge leben nur 1 h im Speicher; das fertige Ergebnis liegt je Variante und Gebäude
  // in floorplan_results, die App holt es beim Öffnen der Variante zurück (ohne Neuberechnung, ohne Credits)
  const scenarioOf = (projectId: string, scenarioId: string) => {
    const ev = getEvaluation(ctx, scenarioId);
    if (!ev || ev.project_id !== projectId) throw new HttpError(404, 'Scenario not found');
    return ev.id;
  };
  const choiceSchema = z.record(z.string().regex(/^\d{1,4}$/), z.number().int().min(0).max(999));
  r.get('/compute/floor-plans/saved', (req, res) => {
    const q = parse(z.object({ projectId: objectIdSchema, scenarioId: objectIdSchema }), req.query);
    requireProject(ctx, authOf(req).user.id, q.projectId);
    const scenarioId = scenarioOf(q.projectId, q.scenarioId);
    const rows = ctx.db.prepare('SELECT building_id, signature, choice, job FROM floorplan_results WHERE project_id = ? AND scenario_id = ?').all(q.projectId, scenarioId) as { building_id: string; signature: string; choice: string; job: string }[];
    res.json({ results: rows.map((x) => ({ buildingId: x.building_id, signature: x.signature, choice: JSON.parse(x.choice) as Record<string, number>, job: JSON.parse(x.job) as unknown })) });
  });
  r.put('/compute/floor-plans/saved', async (req, res) => {
    const body = parse(
      z.object({
        projectId: objectIdSchema,
        scenarioId: objectIdSchema,
        buildingId: z.string().min(1).max(200),
        /** fertiger Auftrag (aus dem Speicher des Servers); fehlt = nur die gewählten Varianten ändern */
        jobId: z.string().min(1).max(100).optional(),
        signature: z.string().max(200_000).optional(),
        choice: choiceSchema.default({}),
      }),
      req.body,
    );
    const { user } = authOf(req);
    requireProject(ctx, user.id, body.projectId, PERMISSIONS.CREATE_EVALUATION);
    const scenarioId = scenarioOf(body.projectId, body.scenarioId);
    const now = new Date().toISOString();
    if (body.jobId) {
      const job = service().get(body.jobId);
      if (!job || job.userId !== user.id || job.projectId !== body.projectId || job.buildingId !== body.buildingId) throw new HttpError(404, 'Job not found');
      if (job.status !== 'done') throw new HttpError(409, 'The floor plan calculation has not finished.');
      if (!body.signature) throw new HttpError(400, 'signature is required');
      // ohne das übernommene Gebäude: die App hat es beim Berechnen schon übernommen
      const { building: _b, teilungAdopted: _t, ...view } = (await viewOf(job)) as Record<string, unknown>;
      ctx.db
        .prepare(
          `INSERT INTO floorplan_results (project_id, scenario_id, building_id, signature, choice, job, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, scenario_id, building_id) DO UPDATE SET signature = excluded.signature, choice = excluded.choice, job = excluded.job, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        )
        .run(body.projectId, scenarioId, body.buildingId, body.signature, JSON.stringify(body.choice), JSON.stringify(view), now, user.id);
    } else {
      const r2 = ctx.db.prepare('UPDATE floorplan_results SET choice = ?, updated_at = ?, updated_by = ? WHERE project_id = ? AND scenario_id = ? AND building_id = ?').run(JSON.stringify(body.choice), now, user.id, body.projectId, scenarioId, body.buildingId);
      if (!r2.changes) throw new HttpError(404, 'No saved floor plans');
    }
    res.json({ ok: true });
  });

  r.get('/compute/floor-plans/:jobId', async (req, res) => {
    const job = service().get(req.params.jobId);
    if (!job || job.userId !== authOf(req).user.id) throw new HttpError(404, 'Job not found');
    res.json(await viewOf(job));
  });

  r.delete('/compute/floor-plans/:jobId', (req, res) => {
    const job = service().get(req.params.jobId);
    if (!job || job.userId !== authOf(req).user.id) throw new HttpError(404, 'Job not found');
    res.json(service().view(service().cancel(job.id)!));
  });

  return r;
}
