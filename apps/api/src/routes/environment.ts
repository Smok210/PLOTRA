/**
 * Umweltdaten eines Gebäudes für die App (Dok. 49, Paket U4): Lärm und Besonnung je Fassadenseite, Standortgefahren,
 * Quellen mit Namensnennung. Gleiche Rechte wie die Grundrisse (Projektrecht und ab Pro-Tarif), ohne Credits.
 *
 *   POST /api/compute/environment  { projectId, building }  → { enabled, environment: SiteEnvironment | null, timedOut }
 *   GET  /api/environment/wind/:projectId                    → { wind: SiteWind }  Hauptwindrichtung am Bezugspunkt (Dok. 49, W2)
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

/** Höchstdauer einer Abfrage (ms), wie vor der Grundrissberechnung */
const ENVIRONMENT_BUDGET_MS = 45_000;
/** Abfragen je Nutzer und Stunde (die Anbieter speichern zwischen; das schützt nur vor Dauerschleifen) */
const ENVIRONMENT_PER_HOUR = 120;

type EnvironmentSource = (ctx: Ctx, project: ProjectRow, building: Record<string, unknown>) => Promise<SiteEnvironment | null>;

let override: EnvironmentSource | undefined;

/** Nur für Tests: Umweltdaten aus eingespielten Werten statt aus den Anbietern (nie Live-Dienste in Tests) */
export function setEnvironmentSourceOverride(fn: EnvironmentSource | undefined): void {
  override = fn;
}

export function environmentRouter(ctx: Ctx): Router {
  const r = Router();
  const perHour = createLimiter(ENVIRONMENT_PER_HOUR, 60 * 60 * 1000);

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

  return r;
}
