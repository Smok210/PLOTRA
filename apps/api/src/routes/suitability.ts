/**
 * Eignungsprofil (Dok. 60, Stufen 1 und 2), Datenvertrag lib/site/suitabilityTypes.ts:
 *
 *   GET /api/suitability/:projectId?scenario=<evaluationId>            → SuitabilityResponse
 *   PUT /api/suitability/:projectId/profile                            ← { profile } → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/marks?scenario=<evaluationId>      ← { criterion, kind, checked } → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/checklist?scenario=<evaluationId>  ← { item, status, note? } → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/report                             ← { report } → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/weights                            ← { profile, subAreas?, criteria?, reset? } → SuitabilityResponse (Schreibrecht)
 *
 * Grundstück wie im Standort-Plan (resolvePlot: Grenze der Variante, sonst generative Zonen, sonst Flurstück). Eingaben:
 * - Standort-Plan (site_map): fehlt er, stößt GET den Lauf an wie GET /api/site-map (Leserecht genügt, rechnet lokal);
 * - Umweltdaten am Grundstück (site_environment): fehlen sie, stößt GET die Abfrage an (öffentliche Dienste, nur Koordinaten);
 * - Standortanalyse (site_analysis, Schutzgebiete/Denkmal, planungsrechtlicher Hinweis): fehlt sie, startet GET den Lauf nur mit
 *   Schreibrecht (wie /site-analysis);
 * - Zuschnitt aus dem Grundstücksring, BGF/GFZ aus der Statistik der Variante (evaluations.statistics), Prüfliste der Variante.
 * - Stufe 3: Besonnung des Baufelds (site_sun, gerechnet im Aufruf, wenn Grundstück oder Nachbargebäude neu sind), Querungen auf
 *   dem Schulweg (Standort-Plan + Querungshilfen der Plan-Datei) und ÖPNV-Takt (Fahrplandatei gtfs.sqlite).
 * - Stufe 5: Gastronomie (Standort-Plan; Ziel-Datei mit meta.gastro), Steigung auf den Alltagswegen (Terrain Tiles, Laden im
 *   Hintergrund – solange: status 'running'), angepasste Gewichte je Profil (suitability_settings.weights).
 * - Markt (Konzept §4.6, Entscheidung D): Kennzahlen ohne Note aus Zensus-Gitterzellen, Gemeinde/Kreis (BKG VG250) mit Werten
 *   der Zensus-Datenbank (nur mit Zugang) und INKAR-Kreiswerten (site_market, im Hintergrund wie die Umweltdaten) und dem
 *   Bodenrichtwert der Standortanalyse; Feld `market`, nicht in der Gewichtung.
 * Altlastenauskunft: Häkchen über /marks (criterion contamination, kind missing) schreibt in die Prüfliste – eine Stelle.
 * Solange etwas läuft: status 'running' mit dem Profil aus dem, was schon da ist (Fehlendes als „wird berechnet“).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { fromJson, PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { toLocal } from '../lib/geo.js';
import { nowIso } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import { rememberSuitability } from '../lib/projectFigures.js';
import { cachedSiteAnalysis, RETRY_FAILED_AFTER_MS, siteAnalysisRunning, sitePoint, startSiteAnalysis } from '../lib/site/index.js';
import { buildMarket, marketEnabled, marketRunning, marketStale, startMarket, storedMarket, type MarketInputs } from '../lib/site/market.js';
import type { SiteMap } from '../lib/site/mapTypes.js';
import { zensusDbCreds } from '../lib/site/zensusDb.js';
import { plotEnvironmentRunning, plotEnvironmentStale, siteEnvironmentEnabled, startPlotEnvironment, storedPlotEnvironment } from '../lib/site/siteEnvironment.js';
import { planDbPath } from '../lib/site/planDb.js';
import { fileStamp, resolvePlot, siteMapRunning, siteMapUnavailable, startSiteMap, storedSiteMap, type SitePlot } from '../lib/site/siteMap.js';
import { osmDbPath } from '../lib/site/osmDb.js';
import { gtfsDbPath, gtfsInfo, plotSunFor, schoolRouteFromMap, transitFor } from '../lib/site/suitabilityStage3.js';
import { gastroDataMissing, gradientFor } from '../lib/site/suitabilityStage5.js';
import {
  CHECKLIST_ITEM_IDS,
  CHECKLIST_NOTE_MAX,
  checklistItems,
  compactWeights,
  computeSuitability,
  locationInputsFromSiteMap,
  plotShape,
  PROFILES,
  SUB_AREA_IDS,
  SUITABILITY_PROFILE_IDS,
  SUITABILITY_REVISION,
  WEIGHT_MAX,
  WEIGHT_MIN,
  type ChecklistEntry,
  type ChecklistItemId,
  type ChecklistStatus,
  type CriterionId,
  type MassingInputs,
  type InputState,
  type LocationInputs,
  type MissingReason,
  type SchoolRouteInputs,
  type SuitabilityInputs,
  type SuitabilityMarket,
  type TransitInputs,
  type SuitabilityMark,
  type SuitabilityProfileId,
  type SuitabilityResponse,
  type SuitabilityWeights,
  type SubAreaId,
} from '../lib/site/suitability.js';

/** so lange wartet GET auf einen gerade gestarteten Lauf (ms) */
const WAIT_MS = 1200;

/** alle Kriterien aller Profile */
const CRITERIA: readonly CriterionId[] = [...new Set(SUITABILITY_PROFILE_IDS.flatMap((p) => SUB_AREA_IDS.flatMap((a) => PROFILES[p][a].map((d) => d.id))))];
const profileSchema = z.object({ profile: z.enum(SUITABILITY_PROFILE_IDS as [SuitabilityProfileId, ...SuitabilityProfileId[]]) }).strict();
const markSchema = z.object({ criterion: z.enum(CRITERIA as [CriterionId, ...CriterionId[]]), kind: z.enum(['found', 'missing']), checked: z.boolean() }).strict();
const checklistSchema = z
  .object({ item: z.enum(CHECKLIST_ITEM_IDS as [ChecklistItemId, ...ChecklistItemId[]]), status: z.enum(['open', 'checked', 'problem']), note: z.string().max(CHECKLIST_NOTE_MAX).optional() })
  .strict();
const reportSchema = z.object({ report: z.boolean() }).strict();
const weightValue = z.number().int().min(WEIGHT_MIN).max(WEIGHT_MAX);
const weightsSchema = z
  .object({
    profile: z.enum(SUITABILITY_PROFILE_IDS as [SuitabilityProfileId, ...SuitabilityProfileId[]]),
    subAreas: z.partialRecord(z.enum(SUB_AREA_IDS as [SubAreaId, ...SubAreaId[]]), weightValue).optional(),
    criteria: z.partialRecord(z.enum(CRITERIA as [CriterionId, ...CriterionId[]]), weightValue).optional(),
    reset: z.boolean().optional(),
  })
  .strict();

/** Variante aus der Anfrage (?scenario=); ungültig oder fehlend = null */
function scenarioOf(req: Request): string | null {
  const v = req.query.scenario;
  return typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null;
}

/**
 * Auszug aus dem gespeicherten Standort-Plan (geparst nur bei neuem Stand; der Plan ist bis ~2 MB groß): Lage-Eingaben, Querungen
 * auf dem Schulweg (hängen zusätzlich vom Stand der Plan-Datei ab) und ÖPNV-Takt im 10-Minuten-Gebiet (Stand der Fahrplandatei).
 * Der Schlüssel enthält alle drei Stände.
 */
interface MapDerived {
  map: Pick<SiteMap, 'base' | 'reach' | 'pois'>;
  location: LocationInputs;
  school: SchoolRouteInputs | null;
  schoolMissing?: MissingReason;
  transit: TransitInputs | null;
}
const locCache = new Map<string, MapDerived>();
const LOC_CACHE_MAX = 16;
function mapDerivedOf(key: string, data: string, plot: SitePlot, planFile: string, gtfsFile: string): MapDerived | null {
  const hit = locCache.get(key);
  if (hit) return hit;
  try {
    const map = JSON.parse(data) as SiteMap;
    const sr = schoolRouteFromMap(map, planFile);
    const out: MapDerived = { map: { base: map.base, reach: map.reach, pois: map.pois }, location: locationInputsFromSiteMap(map), school: sr.route, ...(sr.missing ? { schoolMissing: sr.missing } : {}), transit: transitFor(gtfsFile, plot, map) };
    locCache.set(key, out);
    if (locCache.size > LOC_CACHE_MAX) locCache.delete(locCache.keys().next().value!);
    return out;
  } catch (e) {
    console.warn('[api] suitability map inputs failed', (e as Error).message);
    return null;
  }
}

export function profileOf(ctx: Ctx, projectId: string): SuitabilityProfileId {
  return settingsOf(ctx, projectId).profile;
}

type WeightsByProfile = Partial<Record<SuitabilityProfileId, SuitabilityWeights>>;

function settingsOf(ctx: Ctx, projectId: string): { profile: SuitabilityProfileId; report: boolean; reportChosen: boolean; weights: WeightsByProfile } {
  const row = ctx.db.prepare('SELECT profile, report, report_chosen, weights FROM suitability_settings WHERE project_id = ?').get(projectId) as
    | { profile: string; report: number; report_chosen: number; weights: string | null }
    | undefined;
  const profile = SUITABILITY_PROFILE_IDS.includes(row?.profile as SuitabilityProfileId) ? (row!.profile as SuitabilityProfileId) : 'family';
  const raw = fromJson<Record<string, SuitabilityWeights> | null>(row?.weights ?? null, null);
  const weights: WeightsByProfile = {};
  for (const p of SUITABILITY_PROFILE_IDS) {
    const w = raw && typeof raw === 'object' ? compactWeights(p, raw[p]) : null;
    if (w) weights[p] = w;
  }
  return { profile, report: !!row?.report, reportChosen: !!row?.report_chosen, weights };
}

const userName = (first: string | null, last: string | null) => [first, last].filter(Boolean).join(' ').trim();

export function checklistOf(ctx: Ctx, projectId: string, scenarioKey: string): Map<ChecklistItemId, ChecklistEntry> {
  type Row = { item: string; status: string; note: string | null; updated_at: string; first_name: string | null; last_name: string | null };
  const rows = ctx.db
    .prepare('SELECT c.item, c.status, c.note, c.updated_at, u.first_name, u.last_name FROM suitability_checklist c LEFT JOIN users u ON u.id = c.user_id WHERE c.project_id = ? AND c.scenario_key = ?')
    .all(projectId, scenarioKey) as Row[];
  const out = new Map<ChecklistItemId, ChecklistEntry>();
  for (const r of rows) {
    if (!CHECKLIST_ITEM_IDS.includes(r.item as ChecklistItemId)) continue;
    const status: ChecklistStatus = r.status === 'checked' || r.status === 'problem' ? r.status : 'open';
    const by = userName(r.first_name, r.last_name);
    out.set(r.item as ChecklistItemId, { status, ...(r.note ? { note: r.note } : {}), at: r.updated_at, ...(by ? { by } : {}) });
  }
  return out;
}

function writeChecklist(ctx: Ctx, projectId: string, key: string, item: ChecklistItemId, status: ChecklistStatus, note: string | undefined, userId: string): void {
  const prev = ctx.db.prepare('SELECT note FROM suitability_checklist WHERE project_id = ? AND scenario_key = ? AND item = ?').get(projectId, key, item) as { note: string | null } | undefined;
  const nextNote = (note === undefined ? (prev?.note ?? '') : note).trim();
  if (status === 'open' && !nextNote) {
    ctx.db.prepare('DELETE FROM suitability_checklist WHERE project_id = ? AND scenario_key = ? AND item = ?').run(projectId, key, item);
    return;
  }
  ctx.db
    .prepare('INSERT INTO suitability_checklist (project_id, scenario_key, item, status, note, user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, scenario_key, item) DO UPDATE SET status = excluded.status, note = excluded.note, user_id = excluded.user_id, updated_at = excluded.updated_at')
    .run(projectId, key, item, status, nextNote || null, userId, nowIso());
}

/** Kennzahlen des Baukörpers der Variante (wie resolvePlot: angefragte Variante, sonst die zuletzt geänderte); null ohne BGF */
export function massingOf(ctx: Ctx, projectId: string, scenarioId: string | null): MassingInputs | null {
  type Ev = { statistics: string };
  const ev = ((scenarioId && ctx.db.prepare('SELECT statistics FROM evaluations WHERE id = ? AND project_id = ?').get(scenarioId, projectId)) ||
    ctx.db.prepare('SELECT statistics FROM evaluations WHERE project_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT 1').get(projectId)) as Ev | undefined;
  if (!ev) return null;
  const stats = fromJson<{ name?: string; value?: unknown }[]>(ev.statistics, []);
  const v = (n: string) => {
    const x = Array.isArray(stats) ? stats.find((s) => s?.name === n)?.value : undefined;
    return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
  };
  const gfa = v('GFA');
  const far = v('FLOOR_AREA_RATIO');
  if (!gfa || !far) return null;
  const grz = v('SITE_COVERAGE_RATIO');
  const units = v('NUMBER_OF_APTS');
  return { gfa, far, ...(grz !== undefined ? { grz } : {}), ...(units !== undefined ? { units } : {}) };
}

export function marksOf(ctx: Ctx, projectId: string, scenarioKey: string): Map<CriterionId, SuitabilityMark> {
  type Row = { criterion: string; kind: string; created_at: string; first_name: string | null; last_name: string | null };
  const rows = ctx.db
    .prepare('SELECT m.criterion, m.kind, m.created_at, u.first_name, u.last_name FROM suitability_marks m LEFT JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND m.scenario_key = ?')
    .all(projectId, scenarioKey) as Row[];
  const out = new Map<CriterionId, SuitabilityMark>();
  for (const r of rows) {
    const by = userName(r.first_name, r.last_name);
    out.set(r.criterion as CriterionId, { kind: r.kind === 'missing' ? 'missing' : 'found', at: r.created_at, ...(by ? { by } : {}) });
  }
  return out;
}

function sitePointOf(ctx: Ctx, projectId: string) {
  const p = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string | null } | undefined;
  return p ? sitePoint(p) : null;
}

/** Markt-Kennzahlen: Zensus aus site_market, Bodenrichtwert aus der Standortanalyse; Fehlendes mit Grund */
function marketOf(ctx: Ctx, mk: ReturnType<typeof storedMarket>, mkRunning: boolean, analysis: ReturnType<typeof cachedSiteAnalysis>, analysisPending: boolean): SuitabilityMarket {
  const inp: MarketInputs = {
    zensus: mk?.zensus ?? null,
    ...(mk?.zensus ? {} : { zensusMissing: mkRunning ? 'pending' : !marketEnabled(ctx) ? 'service-off' : mk?.failed ? 'service-failed' : 'pending' }),
    ...(mk && mk.area !== undefined ? { area: mk.area } : { areaMissing: mkRunning || !mk ? (marketEnabled(ctx) ? 'pending' : 'service-off') : 'service-failed' }),
    ...(mk?.zensusDb
      ? { zensusDb: mk.zensusDb }
      : { zensusDbMissing: mk?.zensusDbState === 'no-access' || (!mk && !zensusDbCreds(ctx)) ? 'no-access' : mkRunning || !mk ? (marketEnabled(ctx) ? 'pending' : 'service-off') : 'service-failed' }),
    landValues: analysis?.landValues ?? null,
    ...(analysis?.landValues
      ? {}
      : { landValuesMissing: analysisPending || analysis?.pending?.includes('landValues') ? 'pending' : ctx.cfg.offlineLayers && !analysis ? 'service-off' : 'service-failed' }),
  };
  return buildMarket(inp);
}

/**
 * Antwort zusammensetzen. `kick`: fehlende Eingaben anstoßen (GET); `canStartAnalysis`: Schreibrecht (Standortanalyse fragt rund
 * 20 Dienste ab und startet daher nur für Mitglieder mit Schreibrecht).
 */
export async function respond(ctx: Ctx, projectId: string, scenario: string | null, kick: boolean, canStartAnalysis: boolean): Promise<SuitabilityResponse> {
  const { profile, report, reportChosen, weights } = settingsOf(ctx, projectId);
  const plot: SitePlot | null = resolvePlot(ctx, projectId, scenario);
  const computedAt = nowIso();
  const checklist = checklistOf(ctx, projectId, scenario ?? '');
  if (!plot) return { status: 'unavailable', reason: 'no-plot', revision: SUITABILITY_REVISION, profile, profiles: null, inputs: { siteMap: 'unavailable', environment: 'unavailable', analysis: 'unavailable' }, checklist: checklistItems(checklist), report, reportChosen, computedAt };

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
  // Markt: Zensus-Gitterzellen am Abfragepunkt der Standortanalyse (Mitte des Flurstücks bzw. Geländes)
  const at = sitePointOf(ctx, projectId);
  let mk = at ? storedMarket(ctx, projectId, at) : null;
  if (kick && at && marketEnabled(ctx) && marketStale(mk, ctx) && !marketRunning(projectId)) waits.push(startMarket(ctx, projectId, at));
  if (waits.length) {
    await Promise.race([Promise.allSettled(waits), new Promise<void>((ok) => setTimeout(ok, WAIT_MS))]);
    stored = storedSiteMap(ctx, projectId, plot);
    env = storedPlotEnvironment(ctx, projectId, plot);
    analysis = cachedSiteAnalysis(ctx, projectId, scenario);
    mk = at ? storedMarket(ctx, projectId, at) : null;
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

  const planFile = planDbPath(ctx.cfg);
  const gtfsFile = gtfsDbPath(ctx.cfg);
  const gtfsStamp = gtfsInfo(gtfsFile)?.stamp ?? '';
  const derived = ownMap ? mapDerivedOf(`${projectId}|${ownMap.plotHash}|${ownMap.updatedAt}|${fileStamp(planFile, osmDbPath(ctx.cfg)) ?? ''}|${gtfsStamp}`, ownMap.data, plot, planFile, gtfsFile) : null;
  const location = derived?.location ?? null;
  // ÖPNV-Takt ohne Standort-Plan: Luftlinie mit Umwegfaktor vom Grundstücksrand
  const transit = derived ? derived.transit : transitFor(gtfsFile, plot, null);
  const sun = plotSunFor(ctx, projectId, plot);
  // Stufe 5: Steigung (Kacheln im Hintergrund; kurz warten, damit ein Zwischenspeicher-Treffer gleich zählt)
  let grad = derived && ownMap ? gradientFor(ctx, projectId, `${projectId}|${ownMap.plotHash}|${ownMap.updatedAt}`, derived.map) : null;
  if (grad?.promise && kick) {
    await Promise.race([grad.promise, new Promise<void>((ok) => setTimeout(ok, WAIT_MS))]);
    grad = gradientFor(ctx, projectId, `${projectId}|${ownMap!.plotHash}|${ownMap!.updatedAt}`, derived!.map);
  }
  const gastroMissing = gastroDataMissing(ctx);
  const inputs: SuitabilityInputs = {
    location,
    ...(location ? {} : { locationMissing: mapRunning ? 'pending' : 'no-site-map' }),
    schoolRoute: derived?.school ?? null,
    ...(derived?.school ? {} : { schoolRouteMissing: derived?.schoolMissing ?? (mapRunning ? 'pending' : 'no-site-map') }),
    transit,
    ...(transit ? {} : { transitMissing: 'no-timetable' as const }),
    sun: sun.sun,
    ...(sun.missing ? { sunMissing: sun.missing } : {}),
    sunSource: sun.source,
    ...(gastroMissing ? { gastroMissing } : {}),
    gradient: grad?.inputs ?? null,
    ...(grad?.inputs ? {} : { gradientMissing: grad?.missing ?? (mapRunning ? 'pending' : 'no-site-map') }),
    environment: env?.env ?? null,
    ...(env ? {} : { environmentMissing: !envOn ? 'service-off' : envRunning ? 'pending' : 'service-failed' }),
    planning,
    ...(planning ? {} : { planningMissing: anRunning || (!analysis && canStartAnalysis && !ctx.cfg.offlineLayers) ? 'pending' : ctx.cfg.offlineLayers ? 'service-off' : 'service-failed' }),
    plot: plotShape(plot.plot.map((p) => toLocal(p, plot.origin))),
    massing: massingOf(ctx, projectId, scenario),
  };
  const profiles = computeSuitability(inputs, marksOf(ctx, projectId, scenario ?? ''), checklist, weights);
  const mkRunning = marketRunning(projectId);
  const market = marketOf(ctx, mk, mkRunning, analysis, anRunning || (!analysis && canStartAnalysis && !ctx.cfg.offlineLayers));
  const running = mapState === 'running' || envState === 'running' || anState === 'running' || grad?.missing === 'pending' || mkRunning;
  return { status: running ? 'running' : 'ready', revision: SUITABILITY_REVISION, profile, profiles, inputs: { siteMap: mapState, environment: envState, analysis: anState }, checklist: checklistItems(checklist), report, reportChosen, market, computedAt };
}

/** Antwort nach einer Änderung; die Kurzform für die Projektübersicht (Dok. 61 §5.1) wird mit festgehalten */
async function respondAndRemember(ctx: Ctx, projectId: string, scenario: string | null): Promise<SuitabilityResponse> {
  const body = await respond(ctx, projectId, scenario, false, false);
  rememberSuitability(ctx, projectId, scenario, body);
  return body;
}

export function suitabilityRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/suitability', requireAuth(ctx));

  r.get('/suitability/:projectId', async (req, res) => {
    const projectId = req.params.projectId as string;
    const access = requireProject(ctx, authOf(req).user.id, projectId);
    const body = await respond(ctx, projectId, scenarioOf(req), true, access.permissions.includes(PERMISSIONS.UPDATE_PROJECT));
    rememberSuitability(ctx, projectId, scenarioOf(req), body);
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
    res.json(await respondAndRemember(ctx, projectId, scenarioOf(req)));
  });

  r.put('/suitability/:projectId/marks', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = markSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, `Invalid suitability mark: ${parsed.error.issues[0]?.message ?? 'shape'}`);
    const { criterion, kind, checked } = parsed.data;
    const key = scenarioOf(req) ?? '';
    if (criterion === 'contamination' && kind === 'missing') {
      // dieselbe Sache wie die Altlastenauskunft der Prüfliste: dort speichern (Notiz bleibt)
      const cur = checklistOf(ctx, projectId, key).get('contamination')?.status ?? 'open';
      writeChecklist(ctx, projectId, key, 'contamination', checked ? (cur === 'problem' ? 'problem' : 'checked') : 'open', undefined, user.id);
    } else if (checked) {
      ctx.db
        .prepare('INSERT INTO suitability_marks (project_id, scenario_key, criterion, kind, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, scenario_key, criterion) DO UPDATE SET kind = excluded.kind, user_id = excluded.user_id, created_at = excluded.created_at')
        .run(projectId, key, criterion, kind, user.id, nowIso());
    } else {
      ctx.db.prepare('DELETE FROM suitability_marks WHERE project_id = ? AND scenario_key = ? AND criterion = ?').run(projectId, key, criterion);
    }
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id, ...(key ? { evaluationId: key } : {}) });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respondAndRemember(ctx, projectId, scenarioOf(req)));
  });

  r.put('/suitability/:projectId/checklist', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = checklistSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, `Invalid checklist item: ${parsed.error.issues[0]?.message ?? 'shape'}`);
    const key = scenarioOf(req) ?? '';
    writeChecklist(ctx, projectId, key, parsed.data.item, parsed.data.status, parsed.data.note, user.id);
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id, ...(key ? { evaluationId: key } : {}) });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respondAndRemember(ctx, projectId, scenarioOf(req)));
  });

  r.put('/suitability/:projectId/report', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid report flag');
    ctx.db
      .prepare(
        "INSERT INTO suitability_settings (project_id, profile, report, report_chosen, updated_at, updated_by) VALUES (?, 'family', ?, 1, ?, ?) ON CONFLICT(project_id) DO UPDATE SET report = excluded.report, report_chosen = 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(projectId, parsed.data.report ? 1 : 0, nowIso(), user.id);
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respondAndRemember(ctx, projectId, scenarioOf(req)));
  });

  r.put('/suitability/:projectId/weights', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = weightsSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, `Invalid weights: ${parsed.error.issues[0]?.message ?? 'shape'}`);
    const { profile, subAreas, criteria, reset } = parsed.data;
    const own = new Set(SUB_AREA_IDS.flatMap((a) => PROFILES[profile][a].map((d) => d.id)));
    const foreign = Object.keys(criteria ?? {}).find((c) => !own.has(c as CriterionId));
    if (foreign) throw new HttpError(400, `Criterion ${foreign} is not part of profile ${profile}`);
    const all = settingsOf(ctx, projectId).weights;
    const cur = reset ? {} : (all[profile] ?? {});
    const next: SuitabilityWeights = { subAreas: { ...cur.subAreas, ...subAreas }, criteria: { ...cur.criteria, ...criteria } };
    // je Ebene mindestens ein Gewicht über 0 (sonst gäbe es keine Note)
    const subSum = SUB_AREA_IDS.reduce((s, a) => s + (next.subAreas?.[a] ?? PROFILES[profile].weights[a]), 0);
    if (!(subSum > 0)) throw new HttpError(400, 'At least one sub-area weight must be above 0');
    for (const a of SUB_AREA_IDS) {
      if (!(PROFILES[profile][a].reduce((s, d) => s + (next.criteria?.[d.id] ?? d.weight), 0) > 0)) throw new HttpError(400, `At least one criterion weight in ${a} must be above 0`);
    }
    const compact = compactWeights(profile, next);
    if (compact) all[profile] = compact;
    else delete all[profile];
    const json = Object.keys(all).length ? JSON.stringify(all) : null;
    ctx.db
      .prepare("INSERT INTO suitability_settings (project_id, profile, weights, updated_at, updated_by) VALUES (?, 'family', ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET weights = excluded.weights, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
      .run(projectId, json, nowIso(), user.id);
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId, by: user.id });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await respondAndRemember(ctx, projectId, scenarioOf(req)));
  });

  return r;
}

/** Eignung rechnen ohne Anfrage (Hintergrund der Projektübersicht, lib/suitabilityBackground.ts) */
export { respond as suitabilityFor };
