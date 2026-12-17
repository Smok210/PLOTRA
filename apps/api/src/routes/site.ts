/**
 * Standortanalyse (Dok. 56 §4):
 *
 *   GET  /api/site-analysis/:projectId          → { status: 'ready' | 'running' | 'none', analysis: SiteAnalysis | null }
 *   POST /api/site-analysis/:projectId/refresh  → startet einen neuen Lauf (Ergebnis per Ereignis siteAnalysisUpdated)
 *
 * Der GET-Abruf startet einen Lauf, wenn noch kein passendes Ergebnis vorliegt, und wartet höchstens kurz darauf. Gesendet
 * werden an die Dienste nur Koordinaten. `?scenario=<evaluationId>` (optional): die Luftlinien der Erreichbarkeit beziehen sich auf das
 * Grundstück dieses Szenarios – dasselbe wie im Standort-Plan (GET /api/site-map/:projectId?scenario=…); ohne Angabe das des
 * zuletzt bearbeiteten. Die Werte sind orientierend und ersetzen weder Gutachten noch Planungsauskunft.
 */
import { Router } from 'express';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { requireProject } from '../lib/permissions.js';
import { createLimiter } from '../lib/rateLimit.js';
import { gtfsDbPath } from '../lib/site/gtfs.js';
import { parkingSiteFor } from '../lib/site/parkingSite.js';
import { transitStopInfo } from '../lib/site/transitStop.js';
import { cachedSiteAnalysis, planningStale, RETRY_FAILED_AFTER_MS, siteAnalysisRunning, startSiteAnalysis } from '../lib/site/index.js';

/** neue Läufe je Nutzer und Stunde (jeder Lauf fragt rund 20 öffentliche Dienste ab) */
const REFRESH_PER_HOUR = 30;
/** so lange wartet der GET-Abruf auf einen laufenden Lauf (ms), danach antwortet er mit status 'running' */
const WAIT_MS = 1500;

/** `?scenario=<evaluationId>` prüfen; ungültig oder fehlend: null (zuletzt bearbeitetes Szenario) */
const scenarioOf = (sc: unknown): string | null => (typeof sc === 'string' && /^[\w-]{1,64}$/.test(sc) ? sc : null);

export function siteRouter(ctx: Ctx): Router {
  const r = Router();
  const perHour = createLimiter(REFRESH_PER_HOUR, 60 * 60 * 1000);
  r.use('/site-analysis', requireAuth(ctx));

  r.get('/site-analysis/:projectId', async (req, res) => {
    const projectId = req.params.projectId as string;
    const access = requireProject(ctx, authOf(req).user.id, projectId);
    const scenarioId = scenarioOf(req.query.scenario);
    let analysis = cachedSiteAnalysis(ctx, projectId, scenarioId);
    // Leserechte genügen zum Ansehen; einen Lauf starten nur Mitglieder mit Schreibrecht
    // fehlende Teile (Dienst war nicht erreichbar) frühestens nach 10 min automatisch neu versuchen; sofort nur per „Neu laden“
    const retryFailed = !!analysis && (analysis.failed.length > 0 || !!analysis.pending?.length) && Date.now() - Date.parse(analysis.computedAt) > RETRY_FAILED_AFTER_MS;
    // Grundstück seit der Abfrage der Planung gezeichnet oder geändert: nur die Planung neu abfragen
    const stalePlanning = planningStale(ctx, projectId, analysis, scenarioId);
    if ((!analysis || retryFailed || stalePlanning) && !siteAnalysisRunning(projectId) && access.permissions.includes(PERMISSIONS.UPDATE_PROJECT)) {
      const job = startSiteAnalysis(ctx, projectId, false, scenarioId);
      const done = await Promise.race([job, new Promise<'wait'>((ok) => setTimeout(() => ok('wait'), WAIT_MS))]);
      // ein schon laufender Lauf kann für ein anderes Grundstück gestartet sein: Luftlinien für dieses Szenario neu beziehen
      if (done !== 'wait' && done) analysis = cachedSiteAnalysis(ctx, projectId, scenarioId) ?? done;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: siteAnalysisRunning(projectId) ? 'running' : analysis ? 'ready' : 'none', analysis });
  });

  r.post('/site-analysis/:projectId/refresh', (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const limit = perHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for site analyses reached.', { retryAfter: limit.retryAfterSec });
    }
    void startSiteAnalysis(ctx, projectId, true, scenarioOf(req.query.scenario));
    res.json({ status: 'running' });
  });

  // Stellplatzregel am Standort: Satzung der Gemeinde bzw. Landesrecht, Haltestellen mit Takt und der daraus abgeleitete Vorschlag
  // für Zone und Minderungen (lib/site/parkingSite.ts). Gesendet wird an den Gemeindedienst nur die Koordinate.
  r.get('/parking-site/:projectId', requireAuth(ctx), async (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    const site = await parkingSiteFor(ctx, projectId, scenarioOf(req.query.scenario));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ site });
  });

  // Haltestelle im Standort-Plan: Linien und Takt (werktags 7–9 Uhr) aus der Fahrplandatei (lib/site/transitStop.ts). Rechnet nur
  // lokal, fragt keinen Dienst an. ?lon&lat (Punkt der Haltestelle), ?name (Name aus OSM, zum Abgleich).
  //   → { status: 'ok', stop } | { status: 'none' } (keine Station in der Nähe) | { status: 'nodata' } (Fahrplandatei fehlt)
  r.get('/transit-stop/:projectId', requireAuth(ctx), (req, res) => {
    requireProject(ctx, authOf(req).user.id, req.params.projectId as string);
    const lon = Number(req.query.lon);
    const lat = Number(req.query.lat);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new HttpError(400, 'lon/lat required.');
    const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 120) : undefined;
    const out = ctx.cfg.filesDir ? transitStopInfo(gtfsDbPath(ctx.cfg), [lon, lat], name) : null;
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.json(!out ? { status: 'nodata' } : out.info ? { status: 'ok', stop: out.info } : { status: 'none' });
  });

  return r;
}
