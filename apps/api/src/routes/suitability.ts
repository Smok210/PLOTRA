/**
 * Eignungsprofil (Dok. 60, Stufe 1), Datenvertrag lib/site/suitabilityTypes.ts:
 *
 *   GET /api/suitability/:projectId?scenario=<evaluationId>        → SuitabilityResponse
 *   PUT /api/suitability/:projectId/profile                        ← { profile } → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/marks?scenario=<evaluationId>  ← { criterion, kind, checked } → SuitabilityResponse (Schreibrecht)
 *
 * Grundstück wie im Standort-Plan (resolvePlot: Grenze der Variante, sonst generative Zonen, sonst Flurstück). Eingaben:
 * - Standort-Plan (site_map): fehlt er, stößt GET den Lauf an wie GET /api/site-map (Leserecht genügt, rechnet lokal);
 * - Umweltdaten am Grundstück (site_environment): fehlen sie, stößt GET die Abfrage an (öffentliche Dienste, nur Koordinaten);
 * - Standortanalyse (site_analysis, Schutzgebiete/Denkmal): fehlt sie, startet GET den Lauf nur mit Schreibrecht (wie /site-analysis).
 * Solange etwas läuft: status 'running' mit dem Profil aus dem, was schon da ist (Fehlendes als „wird berechnet“).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import { cachedSiteAnalysis, RETRY_FAILED_AFTER_MS, siteAnalysisRunning, startSiteAnalysis } from '../lib/site/index.js';
import type { SiteMap } from '../lib/site/mapTypes.js';
import { plotEnvironmentRunning, plotEnvironmentStale, siteEnvironmentEnabled, startPlotEnvironment, storedPlotEnvironment } from '../lib/site/siteEnvironment.js';
import { resolvePlot, siteMapRunning, siteMapUnavailable, startSiteMap, storedSiteMap, type SitePlot } from '../lib/site/siteMap.js';
import {
  computeSuitability,
  locationInputsFromSiteMap,
  SUITABILITY_PROFILE_IDS,
  SUITABILITY_REVISION,
  type CriterionId,
  type InputState,
  type LocationInputs,
  type SuitabilityInputs,
  type SuitabilityMark,
  type SuitabilityProfileId,
  type SuitabilityResponse,
} from '../lib/site/suitability.js';

/** so lange wartet GET auf einen gerade gestarteten Lauf (ms) */
const WAIT_MS = 1200;

const CRITERIA: readonly CriterionId[] = [
  'kita', 'primary_school', 'playground', 'park', 'supermarket', 'stop', 'rail_tram', 'supply_mix', 'gp', 'pharmacy', 'doctor', 'culture', 'carsharing',
  'noise_lden', 'noise_lnight', 'green_share', 'flood', 'heavy_rain', 'radon', 'seveso', 'nature', 'water_protection', 'monument', 'contamination',
];
const profileSchema = z.object({ profile: z.enum(SUITABILITY_PROFILE_IDS as [SuitabilityProfileId, ...SuitabilityProfileId[]]) }).strict();
const markSchema = z.object({ criterion: z.enum(CRITERIA as [CriterionId, ...CriterionId[]]), kind: z.enum(['found', 'missing']), checked: z.boolean() }).strict();

/** Variante aus der Anfrage (?scenario=); ungültig oder fehlend = null */
function scenarioOf(req: Request): string | null {
  const v = req.query.scenario;
  return typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null;
}

/** Auszug aus dem gespeicherten Standort-Plan (geparst nur bei neuem Stand; der Plan ist bis ~2 MB groß) */
const locCache = new Map<string, LocationInputs>();
const LOC_CACHE_MAX = 16;
function locationOf(key: string, data: string): LocationInputs | null {
  const hit = locCache.get(key);
  if (hit) return hit;
  try {
    const loc = locationInputsFromSiteMap(JSON.parse(data) as SiteMap);
    locCache.set(key, loc);
    if (locCache.size > LOC_CACHE_MAX) locCache.delete(locCache.keys().next().value!);
    return loc;
  } catch {
    return null;
  }
}

export function profileOf(ctx: Ctx, projectId: string): SuitabilityProfileId {
  const row = ctx.db.prepare('SELECT profile FROM suitability_settings WHERE project_id = ?').get(projectId) as { profile: string } | undefined;
  return SUITABILITY_PROFILE_IDS.includes(row?.profile as SuitabilityProfileId) ? (row!.profile as SuitabilityProfileId) : 'family';
}

export function marksOf(ctx: Ctx, projectId: string, scenarioKey: string): Map<CriterionId, SuitabilityMark> {
  type Row = { criterion: string; kind: string; created_at: string; first_name: string | null; last_name: string | null };
  const rows = ctx.db
    .prepare('SELECT m.criterion, m.kind, m.created_at, u.first_name, u.last_name FROM suitability_marks m LEFT JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND m.scenario_key = ?')
    .all(projectId, scenarioKey) as Row[];
  const out = new Map<CriterionId, SuitabilityMark>();
  for (const r of rows) {
    const by = [r.first_name, r.last_name].filter(Boolean).join(' ').trim();
    out.set(r.criterion as CriterionId, { kind: r.kind === 'missing' ? 'missing' : 'found', at: r.created_at, ...(by ? { by } : {}) });
  }
  return out;
}

/**
 * Antwort zusammensetzen. `kick`: fehlende Eingaben anstoßen (GET); `canStartAnalysis`: Schreibrecht (Standortanalyse fragt rund
 * 20 Dienste ab und startet daher nur für Mitglieder mit Schreibrecht).
 */
async function respond(ctx: Ctx, projectId: string, scenario: string | null, kick: boolean, canStartAnalysis: boolean): Promise<SuitabilityResponse> {
  const profile = profileOf(ctx, projectId);
  const plot: SitePlot | null = resolvePlot(ctx, projectId, scenario);
  const computedAt = nowIso();
  if (!plot) return { status: 'unavailable', reason: 'no-plot', revision: SUITABILITY_REVISION, profile, profiles: null, inputs: { siteMap: 'unavailable', environment: 'unavailable', analysis: 'unavailable' }, computedAt };

  const waits: Promise<unknown>[] = [];
  // Standort-Plan
  let stored = storedSiteMap(ctx, projectId, plot);
  if (kick && !stored?.current && !siteMapRunning(projectId, plot) && !siteMapUnavailable(projectId, plot)) waits.push(startSiteMap(ctx, projectId, false, plot));
  // Umweltdaten am Grundstück
  let env = storedPlotEnvironment(ctx, projectId, plot);
  const envOn = siteEnvironmentEnabled(ctx);
  if (kick && envOn && plotEnvironmentStale(env) && !plotEnvironmentRunning(projectId, plot)) waits.push(startPlotEnvironment(ctx, projectId, plot));
  // Standortanalyse
  let analysis = cachedSiteAnalysis(ctx, projectId, scenario);
  const retryFailed = !!analysis && (analysis.failed.includes('planning') || !!analysis.pending?.includes('planning')) && Date.now() - Date.parse(analysis.computedAt) > RETRY_FAILED_AFTER_MS;
  if (kick && canStartAnalysis && (!analysis || retryFailed) && !siteAnalysisRunning(projectId)) waits.push(startSiteAnalysis(ctx, projectId, false, scenario));
  if (waits.length) {
    await Promise.race([Promise.allSettled(waits), new Promise<void>((ok) => setTimeout(ok, WAIT_MS))]);
    stored = storedSiteMap(ctx, projectId, plot);
    env = storedPlotEnvironment(ctx, projectId, plot);
    analysis = cachedSiteAnalysis(ctx, projectId, scenario);
  }

  // nur der Plan dieses Grundstücks zählt (der zuletzt gerechnete eines anderen Grundstücks hätte andere Wege)
  const ownMap = stored && stored.plotHash === plot.hash ? stored : null;
  const mapRunning = siteMapRunning(projectId, plot);
  const mapState: InputState = ownMap && (ownMap.current || !mapRunning) ? 'ready' : mapRunning ? 'running' : siteMapUnavailable(projectId, plot) === 'error' ? 'failed' : ownMap ? 'ready' : 'unavailable';
  const envRunning = plotEnvironmentRunning(projectId, plot);
  const envState: InputState = !envOn && !env ? 'off' : env && !envRunning ? (env.env.sources.some((s) => !s.ok) ? 'failed' : 'ready') : envRunning ? 'running' : env ? 'ready' : 'unavailable';
  const planning = analysis?.planning ?? null;
  const anRunning = siteAnalysisRunning(projectId);
  const anState: InputState = planning ? 'ready' : anRunning ? 'running' : analysis?.failed.includes('planning') ? 'failed' : ctx.cfg.offlineLayers ? 'off' : 'unavailable';

  const location = ownMap ? locationOf(`${projectId}|${ownMap.plotHash}|${ownMap.updatedAt}`, ownMap.data) : null;
  const inputs: SuitabilityInputs = {
    location,
    ...(location ? {} : { locationMissing: mapRunning ? 'pending' : 'no-site-map' }),
    environment: env?.env ?? null,
    ...(env ? {} : { environmentMissing: !envOn ? 'service-off' : envRunning ? 'pending' : 'service-failed' }),
    planning,
    ...(planning ? {} : { planningMissing: anRunning || (!analysis && canStartAnalysis && !ctx.cfg.offlineLayers) ? 'pending' : ctx.cfg.offlineLayers ? 'service-off' : 'service-failed' }),
  };
  const profiles = computeSuitability(inputs, marksOf(ctx, projectId, scenario ?? ''));
  const running = mapState === 'running' || envState === 'running' || anState === 'running';
  return { status: running ? 'running' : 'ready', revision: SUITABILITY_REVISION, profile, profiles, inputs: { siteMap: mapState, environment: envState, analysis: anState }, computedAt };
}

export function suitabilityRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/suitability', requireAuth(ctx));

  r.get('/suitability/:projectId', async (req, res) => {
    const projectId = req.params.projectId as string;
    const access = requireProject(ctx, authOf(req).user.id, projectId);
    const body = await respond(ctx, projectId, scenarioOf(req), true, access.permissions.includes(PERMISSIONS.UPDATE_PROJECT));
    res.setHeader('Cache-Control', 'no-store');
    res.json(body);
  });

  r.put('/suitability/:projectId/profile', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid suitability profile');
    ctx.db
      .prepare('INSERT INTO suitability_settings (project_id, profile, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET profile = excluded.profile, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .run(projectId, parsed.data.profile, nowIso(), user.id);
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respond(ctx, projectId, scenarioOf(req), false, false));
  });

  r.put('/suitability/:projectId/marks', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = markSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, `Invalid suitability mark: ${parsed.error.issues[0]?.message ?? 'shape'}`);
    const { criterion, kind, checked } = parsed.data;
    const key = scenarioOf(req) ?? '';
    if (checked) {
      ctx.db
        .prepare('INSERT INTO suitability_marks (project_id, scenario_key, criterion, kind, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, scenario_key, criterion) DO UPDATE SET kind = excluded.kind, user_id = excluded.user_id, created_at = excluded.created_at')
        .run(projectId, key, criterion, kind, user.id, nowIso());
    } else {
      ctx.db.prepare('DELETE FROM suitability_marks WHERE project_id = ? AND scenario_key = ? AND criterion = ?').run(projectId, key, criterion);
    }
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id, ...(key ? { evaluationId: key } : {}) });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respond(ctx, projectId, scenarioOf(req), false, false));
  });

  return r;
}
