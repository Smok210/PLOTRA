/**
 * Grundrisse (Pro): Auftrag je Gebäude anlegen, Stand abfragen, abbrechen.
 *
 *   POST   /api/compute/floor-plans          → 202 Auftrag (Blöcke aus dem Cache sind sofort fertig)
 *   GET    /api/compute/floor-plans/:jobId   → Stand und Ergebnisse (nur eigene Aufträge)
 *   DELETE /api/compute/floor-plans/:jobId   → abbrechen
 *   POST   /api/compute/floor-plans/:jobId/unit-alternatives → Grundrissalternativen einer Wohnung (Grundrissbibliothek pro Wohnung)
 *   GET    /api/floor-plan-library           → Musterverzeichnis der Grundrissbibliothek (nur Lesen, angemeldet)
 *
 * Socket-Ereignisse an den Nutzer: floorPlanProgress (≤ 2/s), floorPlanReady (Auftrag beendet).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { getCredits, outOfCreditsMessage } from '../lib/credits.js';
import { HttpError } from '../lib/errors.js';
import { applyEnvironment, getSiteEnvironment, noiseMapState, type SiteEnvironment } from '../lib/environment/index.js';
import { noiseTeilung, type NoiseTeilungEngine, type NoiseTeilungResult } from '../lib/environment/teilung.js';
import { resolveWind, windForSite } from '../lib/environment/wind.js';
import { projectReferencePoint } from '../lib/domain.js';
import { loadEngine } from '../engine.js';
import { floorplanLoadError, LEGAL_STATES, loadFloorplan, type FloorplanJob } from '../lib/floorplans.js';
import { effectiveLearned } from '../lib/learning.js';
import { accessVariantView, deleteAccessVariant, getAccessVariant, listAccessVariants, setAccessVariantStatus } from '../lib/accessVariants.js';
import { activeUnitPatterns, deleteUnitPattern, getUnitPattern, listUnitPatterns, patternView, setUnitPatternStatus } from '../lib/unitPatterns.js';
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
      const picks = job.blocks.filter((b) => b.teilungAlt).map((b) => ({ blockIndex: b.blockIndex, depth: b.teilungAlt! }));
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
        blockIndex: z.number().int().min(0).max(200).optional(),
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
        /** Fassadenraster aus der Fassadengestaltung des Gebäudes (Dok. 94 §7 Schritt 1): Feldmaß und Fensterbreiten in mm */
        facadeGrid: z.object({ fieldMm: z.number().min(1875).max(6000), widthsMm: z.array(z.number().min(760).max(3010)).min(1).max(3) }).strict().optional(),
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
    const job = await svc.create({
      userId: user.id,
      projectId: body.projectId,
      // Umweltwerte nach den Blöcken des Gebäudes, aus dem die Grundrisse entstehen (gewählte Laubengang-Fassung: umgelegt)
      building: applyEnvironment(building, noise ? noise.env : env),
      userBuilding: building,
      ...(noise ? { noise: { blocks: noise.blocks, ...(noise.alternative ? { alternative: noise.alternative } : {}) } } : {}),
      ...(body.blockIndex !== undefined ? { blockIndex: body.blockIndex } : {}),
      adoptBase: building,
      project: { state: body.state, ...(body.mix ? { mix: body.mix } : {}), effort: body.effort, ...(wind.windFromDeg !== null ? { windFromDeg: wind.windFromDeg } : {}), ...(streetNoise ? { streetNoise } : {}), ...(body.facadeGrid ? { facadeGrid: body.facadeGrid } : {}) },
      windSource: wind.windSource,
      ...(wind.wind ? { wind: wind.wind } : {}),
      noiseSource: mapState === 'map' ? 'map' : mapState === 'partial' ? 'partial' : streetNoise ? 'manual' : 'default',
      // Lernen aus Korrekturen (Dok. 52 §3): wirksame Präferenzen des Nutzers (global + Büro, Büro gewinnt; aus bei learning = 'off')
      learned: effectiveLearned(ctx, user),
      // eigene Wohnungsmuster des Büros (Nutzer 29.11.2026): freigegebene gehen in die Bibliothek dieser Berechnung
      customPatterns: await activeUnitPatterns(ctx, user),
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
    // jedes Mal nachfragen (ETag → 304): nach einem Bibliotheksstand zeigt der Browser sofort die neuen Beispielgrundrisse
    res.setHeader('Cache-Control', 'private, no-cache');
    res.json(fp.patternCatalog());
  });

  // Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026): Liste, Freigabe/Ausschalten, Löschen – angemeldet, je Büro
  r.get('/unit-patterns', requireAuth(ctx), (req, res) => {
    res.json({ patterns: listUnitPatterns(ctx, authOf(req).user).map(patternView) });
  });
  r.patch('/unit-patterns/:id', requireAuth(ctx), (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['draft', 'active', 'off']) }), req.body);
    const user = authOf(req).user;
    if (!getUnitPattern(ctx, user, String(req.params.id))) throw new HttpError(404, 'Pattern not found');
    if (status === 'active' && !FLOORPLAN_PLANS.has(user.plan_type)) throw new HttpError(461, 'Floor plans are available from the Studio plan.', { reason: 'PLAN_REQUIRED', feature: 'floor-plans' });
    res.json(patternView(setUnitPatternStatus(ctx, user, String(req.params.id), status)!));
  });
  r.delete('/unit-patterns/:id', requireAuth(ctx), (req, res) => {
    if (!deleteUnitPattern(ctx, authOf(req).user, String(req.params.id))) throw new HttpError(404, 'Pattern not found');
    res.json({ ok: true });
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

  r.get('/compute/floor-plans/:jobId', async (req, res) => {
    const job = service().get(req.params.jobId);
    if (!job || job.userId !== authOf(req).user.id) throw new HttpError(404, 'Job not found');
    res.json(await viewOf(job));
  });

  // Grundrissbibliothek pro Wohnung (Nutzer 05.12.2026): Alternativen für das Feld einer Wohnung eines eigenen, fertigen Auftrags; ohne
  // Kosten (der Auftrag ist bezahlt), aber begrenzt – jeder Aufruf ohne Zwischenspeicher rechnet den Lauf eines Teilstücks neu
  const altPerHour = createLimiter(120, 60 * 60 * 1000);
  r.post('/compute/floor-plans/:jobId/unit-alternatives', async (req, res) => {
    const body = parse(
      z.object({
        blockIndex: z.number().int().min(0).max(200),
        variantIndex: z.number().int().min(0).max(50),
        /** Wohnung im Blockplan, 1-basiert (units[].index) */
        unitIndex: z.number().int().min(1).max(500),
        /** schon übernommene Anordnungen derselben Blockvariante (Wohnung, Kennung der Ableitung) – gelten in jeder Alternative */
        swaps: z.array(z.object({ unitIndex: z.number().int().min(1).max(500), id: z.string().min(1).max(300) }).strict()).max(200).default([]),
      }),
      req.body,
    );
    const { user } = authOf(req);
    const job = service().get(String(req.params.jobId));
    if (!job || job.userId !== user.id) throw new HttpError(404, 'Job not found');
    if (!FLOORPLAN_PLANS.has(user.plan_type)) {
      throw new HttpError(461, 'Floor plans are available from the Studio plan.', { reason: 'PLAN_REQUIRED', feature: 'floor-plans' });
    }
    if (job.status !== 'done') throw new HttpError(409, 'The floor plan calculation has not finished yet.');
    const limit = altPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for unit alternatives reached.', { retryAfter: limit.retryAfterSec });
    }
    const r0 = await service().unitAlternatives(job, body.blockIndex, body.variantIndex, body.unitIndex, body.swaps);
    if ('unavailable' in r0) {
      res.json({ schema: 'plotra-unit-alternatives/1', ...body, variantKey: null, reason_de: r0.unavailable, alternatives: [] });
      return;
    }
    res.json(r0);
  });

  r.delete('/compute/floor-plans/:jobId', (req, res) => {
    const job = service().get(req.params.jobId);
    if (!job || job.userId !== authOf(req).user.id) throw new HttpError(404, 'Job not found');
    res.json(service().view(service().cancel(job.id)!));
  });

  return r;
}
