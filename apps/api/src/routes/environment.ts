/**
 * Umweltdaten eines Gebäudes für die App (Dok. 49, Paket U4): Lärm und Besonnung je Fassadenseite, Standortgefahren,
 * Quellen mit Namensnennung. Gleiche Rechte wie die Grundrisse (Projektrecht und ab Pro-Tarif), ohne Credits.
 *
 *   POST /api/compute/environment  { projectId, building }  → { enabled, environment: SiteEnvironment | null, timedOut }
 *   GET  /api/environment/wind/:projectId                    → { wind: SiteWind }  Hauptwindrichtung am Bezugspunkt (Dok. 49, W2)
 *   POST /api/environment/solar-yield/:projectId  { orientations } → { source: 'pvgis' | 'approx', yields, lat }  PV-Ertrag je
 *                                                               Neigung/Ausrichtung aus PVGIS (Dok. 129 S2)
 *   GET  /api/environment/landcover/:projectId               → { enabled, ...LandcoverResponse }  WorldCover-Klassen und blau-grüne
 *                                                               OSM-Flächen der Projektgrenzen (Oberflächenwärme, Blau-grünes Gerüst)
 *
 * Die Werte sind abgeleitet (orientierend, ersetzen kein Gutachten). Eigene Korrekturen je Fassadenseite speichert die
 * App am Gebäude (detailing.blocks[i].sideNoise / sideSun); sie haben vor diesen Werten Vorrang (applyEnvironment).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { projectReferencePoint } from '../lib/domain.js';
import { getSiteEnvironment, type SiteEnvironment } from '../lib/environment/index.js';
import { windForSite } from '../lib/environment/wind.js';
import { requireProject, type ProjectRow } from '../lib/permissions.js';
import { createLimiter } from '../lib/rateLimit.js';
import { objectIdSchema, parse } from '../lib/validate.js';
import { ENVIRONMENT_PLANS } from '../lib/catalog.js';
import { cachedLandcoverFor, readWorldCover, type Bounds, type LandcoverDeps } from '../lib/environment/landcover.js';
import { fetchOverpassOnce } from '../lib/site/poi.js';
import { PVGIS_MAX_ORIENTATIONS, pvYields } from '../lib/environment/pvgis.js';

/** Höchstdauer einer Abfrage (ms), wie vor der Grundrissberechnung */
const ENVIRONMENT_BUDGET_MS = 45_000;
/** Abfragen je Nutzer und Stunde (die Anbieter speichern zwischen; das schützt nur vor Dauerschleifen) */
const ENVIRONMENT_PER_HOUR = 120;

type EnvironmentSource = (ctx: Ctx, project: ProjectRow, building: Record<string, unknown>) => Promise<SiteEnvironment | null>;

let override: EnvironmentSource | undefined;
let landcoverOverride: LandcoverDeps | undefined;

/** Nur für Tests: Landbedeckung/OSM aus eingespielten Werten (nie Live-Dienste in Tests) */
export function setLandcoverSourceOverride(deps: LandcoverDeps | undefined): void {
  landcoverOverride = deps;
}
/** Abrufe der Landbedeckung je Nutzer und Stunde (Antworten werden je Grenzen zwischengespeichert) */
const LANDCOVER_PER_HOUR = 120;

/** Nur für Tests: Umweltdaten aus eingespielten Werten statt aus den Anbietern (nie Live-Dienste in Tests) */
export function setEnvironmentSourceOverride(fn: EnvironmentSource | undefined): void {
  override = fn;
}

export function environmentRouter(ctx: Ctx): Router {
  const r = Router();
  const perHour = createLimiter(ENVIRONMENT_PER_HOUR, 60 * 60 * 1000);
  const landcoverPerHour = createLimiter(LANDCOVER_PER_HOUR, 60 * 60 * 1000);

  r.post('/compute/environment', requireAuth(ctx), async (req, res) => {
    const body = parse(
      z.object({
        projectId: objectIdSchema,
        building: z.record(z.string(), z.unknown()),
      }),
      req.body,
    );
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, body.projectId, PERMISSIONS.CREATE_EVALUATION);
    if (!ENVIRONMENT_PLANS.has(user.plan_type)) {
      throw new HttpError(461, 'Environmental data is available from the Pro plan.', { reason: 'PLAN_REQUIRED', feature: 'environment' });
    }
    const det = body.building['detailing'] as { type?: unknown; blocks?: unknown } | undefined;
    if (det?.type !== 'detailed' || !Array.isArray(det.blocks) || !det.blocks.length) throw new HttpError(400, 'The building has no detailed blocks.');
    const limit = perHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for environmental data reached.', { retryAfter: limit.retryAfterSec });
    }
    const enabled = !!override || ctx.cfg.environmentData;
    const source: EnvironmentSource = override ?? ((c, p, b) => getSiteEnvironment(c, p, b));
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const environment = enabled
      ? await Promise.race([
          source(ctx, access.project, body.building).catch((): SiteEnvironment | null => null),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => ((timedOut = true), resolve(null)), ENVIRONMENT_BUDGET_MS);
            timer.unref();
          }),
        ])
      : null;
    if (timer) clearTimeout(timer);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ enabled, environment, timedOut });
  });

  /**
   * Hauptwindrichtung des Projektstandorts mit Herkunft, wie die Grundrissberechnung sie ohne Übersteuerung nimmt (dieselbe
   * Funktion, routes/floorplans.ts) – damit die App den Wert vor der Berechnung zeigen kann. Reine Rechnung aus der mitgelieferten
   * Stationstabelle am Bezugspunkt: keine Abfrage nach außen, kein Zwischenspeicher, keine Wirkung auf Umweltdaten oder Teilung.
   * Leserecht am Projekt genügt (keine Credits, kein Tarif: die Auskunft kostet nichts).
   */
  r.get('/environment/wind/:projectId', requireAuth(ctx), (req, res) => {
    const projectId = parse(objectIdSchema, req.params['projectId']);
    const access = requireProject(ctx, authOf(req).user.id, projectId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ wind: windForSite(projectReferencePoint(ctx, access.project)) });
  });

  /**
   * PV-Ertrag je Neigung und Ausrichtung am Bezugspunkt (PVGIS, gerundet und ein Jahr zwischengespeichert, lib/environment/pvgis.ts).
   * Leserecht genügt, keine Credits. Ohne Umweltdienste (Tests) oder bei Ausfall: nur Gespeichertes, die App rechnet den Rest
   * mit der Näherung (`complete: false`).
   */
  const solarPerHour = createLimiter(ENVIRONMENT_PER_HOUR, 60 * 60 * 1000);
  r.post('/environment/solar-yield/:projectId', requireAuth(ctx), async (req, res) => {
    const projectId = parse(objectIdSchema, req.params['projectId']);
    const body = parse(
      z.object({
        orientations: z
          .array(z.object({ tilt: z.number().min(0).max(90), azimuth: z.number().min(-360).max(720) }))
          .max(PVGIS_MAX_ORIENTATIONS * 4),
      }),
      req.body,
    );
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, projectId);
    const limit = solarPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for solar yield reached.', { retryAfter: limit.retryAfterSec });
    }
    const [lon, lat] = projectReferencePoint(ctx, access.project);
    const out = await pvYields(ctx, lat, lon, body.orientations, ctx.cfg.environmentData);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ source: 'pvgis', yields: out.yields, complete: out.complete, lat });
  });

  /**
   * Landbedeckung (ESA WorldCover 10 m) und blau-grüne OSM-Flächen in den Projektgrenzen (contextBounds) für die Analysen
   * „Oberflächenwärme“ und „Blau-grünes Gerüst“ der App. Gesendet werden an die Dienste nur die Grenzen. Leserecht genügt.
   * Teilausfälle: landcover bzw. features null, sources[].ok false.
   */
  r.get('/environment/landcover/:projectId', requireAuth(ctx), async (req, res) => {
    const projectId = parse(objectIdSchema, req.params['projectId']);
    const { user } = authOf(req);
    const access = requireProject(ctx, user.id, projectId);
    const b = JSON.parse(access.project.context_bounds || '[]') as number[];
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite) || !(b[2]! > b[0]!) || !(b[3]! > b[1]!)) throw new HttpError(400, 'The project has no area bounds.');
    const enabled = !!landcoverOverride || ctx.cfg.environmentData;
    res.setHeader('Cache-Control', 'no-store');
    if (!enabled) {
      res.json({ enabled, landcover: null, features: null, sources: [] });
      return;
    }
    const limit = landcoverPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for environmental data reached.', { retryAfter: limit.retryAfterSec });
    }
    const deps: LandcoverDeps = landcoverOverride ?? {
      readWorldCover: (bb) => readWorldCover(bb),
      // Overpass bricht selbst erst nach 60 s ab: nach 25 s ohne OSM weiter (Antwort wird dann nicht zwischengespeichert)
      overpass: (q) =>
        Promise.race([
          fetchOverpassOnce({ fetch, timeoutMs: 25_000 }, q) as never,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('overpass timeout')), 25_000).unref()),
        ]),
    };
    const result = await cachedLandcoverFor(b as Bounds, deps);
    res.json({ enabled, ...result });
  });

  return r;
}
