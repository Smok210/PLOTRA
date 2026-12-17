// Standortanalyse eines Projekts (Dok. 56 §4): Erreichbarkeit (OSM), Bevölkerung (Zensus 2022), Bodenrichtwerte mit Zeitreihe,
// Planungsgrundlagen. Läuft im Hintergrund – nach dem Anlegen eines Projekts (finalizeProjectContext) und beim ersten Abruf –,
// je Projekt höchstens ein Lauf gleichzeitig. Das Ergebnis liegt in `site_analysis` (Revision des Verfahrens + Punkt); bei
// neuer Revision oder anderem Punkt wird neu gerechnet. Fällt ein Dienst aus, bleiben die übrigen Teile erhalten und der Teil
// steht in `failed` (die Oberfläche bietet „Erneut laden“).
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { boundsCenter, outerRing, type LonLat } from '../geo.js';
import { nowIso } from '../ids.js';
import { applyManualLandValue, landValuesAt } from './landValue.js';
import type { ManualLandValue } from './types.js';
import { accessibilityAt, localAccessibilityAt, type AccessPlot } from './poi.js';
import { osmDbPath } from './osmDb.js';
import { planDbPath } from './planDb.js';
import { planningAt } from './planning.js';
import { resolvePlot, type SitePlot } from './siteMap.js';
import type { SiteAnalysis, SiteDeps, SiteSource } from './types.js';
import { demographyAt } from './zensus.js';

export type * from './types.js';

/** Version des Verfahrens: höher → gespeicherte Ergebnisse werden neu gerechnet */
// 4 (20.11.2026): Innen-/Außenbereich aus den Gebäuden der Plan-Datei um das Grundstück statt aus den (anfangs leeren)
// Umgebungsgebäuden; Bebauungspläne aus Stadt- und Landesdiensten (bplanSources)
// 5 (17.12.2026): Bodenrichtwerte NI, HB, HH, HE, BB, TH, MV, ST, sonst Link aufs Landesportal (Dok. 128 §C1);
// Überschwemmungsgebiete der Länder und der BfG in der Planungsabfrage (§C2)
// 6 (17.12.2026): Rheinland-Pfalz über BORIS-D; Landesportal und BORIS-D am Punkt als Links (portal, viewUrl)
export const SITE_REVISION = 6;

const DEFAULT_DEPS: SiteDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 35_000 };
let depsOverride: SiteDeps | undefined;

/** Zugriff auf die Dienste (in Tests die eingespielten Antworten) */
export const siteDeps = (): SiteDeps => depsOverride ?? DEFAULT_DEPS;

/** Nur für Tests: eingespielte Antworten statt Live-Dienste */
export function setSiteDepsOverride(d: SiteDeps | undefined): void {
  depsOverride = d;
}

const jobs = new Map<string, Promise<SiteAnalysis | null>>();

interface ProjectSiteRow {
  id: string;
  context_bounds: string;
  property: string | null;
  context_buildings: string | null;
}

/** Abfragepunkt: Mitte des Flurstücks, sonst Mitte des Geländes */
export function sitePoint(p: Pick<ProjectSiteRow, 'context_bounds' | 'property'>): LonLat | null {
  const ring = outerRing((fromJson<{ geometry?: unknown } | null>(p.property, null))?.geometry);
  if (ring && ring.length >= 3) {
    const pts = ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1] ? ring.slice(0, -1) : ring;
    return [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
  }
  const b = fromJson<number[]>(p.context_bounds, []);
  return b.length === 4 ? boundsCenter(b) : null;
}

const samePoint = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

const accessPlot = (plot: SitePlot | null | undefined): AccessPlot | null => (plot ? { ring: plot.plot, origin: plot.origin } : null);

/** eigene OSM-Datei für die Erreichbarkeit (null in Tests mit Ersatzdiensten und ohne Dateiablage) */
function localPlanFile(ctx: Ctx): string | undefined {
  return depsOverride || !ctx.cfg.filesDir ? undefined : planDbPath(ctx.cfg);
}

function localOsmFile(ctx: Ctx): string | undefined {
  return depsOverride || !ctx.cfg.filesDir ? undefined : osmDbPath(ctx.cfg);
}

/**
 * gespeichertes Ergebnis, wenn es zur aktuellen Revision und zum Punkt passt. Die Luftlinien der Erreichbarkeit beziehen sich
 * auf das Grundstück des Standort-Plans (resolvePlot: Grenze des Szenarios `scenarioId`, sonst des zuletzt bearbeiteten,
 * sonst Flurstück). Hat es sich seit dem Lauf geändert, wird – mit eigener OSM-Datei, in Millisekunden, ohne fremde Dienste –
 * nur die Erreichbarkeit neu bezogen und gespeichert; Zensus, Bodenrichtwert und Planung bleiben.
 */
/** gespeicherte Standortanalyse mit dem eigenen Bodenrichtwert des Projekts (falls eingetragen) */
export function cachedSiteAnalysis(ctx: Ctx, projectId: string, scenarioId?: string | null): SiteAnalysis | null {
  return withManual(ctx, projectId, storedSiteAnalysis(ctx, projectId, scenarioId));
}

function withManual(ctx: Ctx, projectId: string, a: SiteAnalysis | null): SiteAnalysis | null {
  const manual = a && manualLandValueOf(ctx, projectId);
  return a && manual ? { ...a, landValues: applyManualLandValue(a.landValues, manual) } : a;
}

/** gespeicherte Fassung (wie abgefragt, ohne eigene Eingabe) */
function storedSiteAnalysis(ctx: Ctx, projectId: string, scenarioId?: string | null): SiteAnalysis | null {
  const p = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ?').get(projectId) as ProjectSiteRow | undefined;
  const at = p && sitePoint(p);
  if (!at) return null;
  const row = ctx.db.prepare('SELECT revision, point, data FROM site_analysis WHERE project_id = ?').get(projectId) as { revision: number; point: string; data: string } | undefined;
  if (!row || row.revision !== SITE_REVISION || !samePoint(fromJson<LonLat>(row.point, [0, 0]), at)) return null;
  const a = fromJson<SiteAnalysis | null>(row.data, null);
  if (!a?.accessibility) return a;
  const file = localOsmFile(ctx);
  if (!file) return a;
  const plot = resolvePlot(ctx, projectId, scenarioId);
  if (!plot || a.plotHash === plot.hash) return a;
  const acc = localAccessibilityAt(file, at, accessPlot(plot));
  if (!acc) return a;
  const next: SiteAnalysis = { ...a, accessibility: acc, plotHash: plot.hash };
  // während eines Laufs nicht speichern (der Lauf schreibt die Zeile), aber auch nicht die Luftlinien eines anderen Grundstücks zeigen
  if (!jobs.has(projectId)) store(ctx, projectId, at, next);
  return next;
}

export function siteAnalysisRunning(projectId: string): boolean {
  return jobs.has(projectId);
}

type Part = 'accessibility' | 'demography' | 'landValues' | 'planning';
const PARTS: Part[] = ['accessibility', 'demography', 'landValues', 'planning'];

function assemble(at: LonLat, got: Partial<Record<Part, PromiseSettledResult<unknown>>>): SiteAnalysis {
  const out: SiteAnalysis = { revision: SITE_REVISION, at, computedAt: nowIso(), failed: [], sources: [] };
  const pending: Part[] = [];
  for (const part of PARTS) {
    const r = got[part];
    if (!r) pending.push(part);
    else if (r.status === 'fulfilled') (out as unknown as Record<string, unknown>)[part] = r.value;
    else out.failed.push(part);
  }
  if (pending.length) out.pending = pending;
  const sources: SiteSource[] = [];
  const add = (s?: SiteSource) => s && !sources.some((x) => x.id === s.id) && sources.push(s);
  add(out.accessibility?.source);
  add(out.demography?.source);
  if (!out.landValues?.unavailable) add(out.landValues?.source);
  out.sources = sources;
  return out;
}

/**
 * alle Teile rechnen; einzelne Ausfälle landen in `failed`. `onPartial`: Zwischenstand, sobald alle Teile außer den noch
 * laufenden fertig sind (die OSM-Abfrage braucht bei überlasteten Overpass-Servern Minuten – die übrigen Teile sollen nicht warten).
 */
export async function computeSiteAnalysis(
  ctx: Ctx,
  at: LonLat,
  context: unknown[],
  deps: SiteDeps = depsOverride ?? DEFAULT_DEPS,
  onPartial?: (a: SiteAnalysis) => void,
  plot?: SitePlot | null,
): Promise<SiteAnalysis> {
  const got: Partial<Record<Part, PromiseSettledResult<unknown>>> = {};
  const settle = (part: Part, p: Promise<unknown>) =>
    p.then(
      (value) => void (got[part] = { status: 'fulfilled', value }),
      (reason) => {
        got[part] = { status: 'rejected', reason };
        console.warn(`[api] site analysis part ${part} failed:`, (reason as Error)?.message);
      },
    );
  const fast = Promise.all([settle('demography', demographyAt(deps, at)), settle('landValues', landValuesAt(deps, at)), settle('planning', planningAt(deps, ctx.cfg, plot?.origin ?? at, context, { plot: plot?.plot, planFile: localPlanFile(ctx) }))]);
  const slow = settle('accessibility', accessibilityAt(deps, at, localOsmFile(ctx), accessPlot(plot)));
  await fast;
  if (!got.accessibility && onPartial) onPartial(assemble(at, got));
  await slow;
  const out = assemble(at, got);
  // Luftlinien beziehen sich auf dieses Grundstück (nur, wenn die Erreichbarkeit aus diesem Lauf stammt)
  if (plot && out.accessibility) out.plotHash = plot.hash;
  if (out.planning) out.planningPlot = plot?.hash ?? '';
  return out;
}

/** gespeicherte Teile eines früheren Ergebnisses am selben Punkt übernehmen, wo der neue Lauf ausfiel oder noch läuft */
function mergePrevious(a: SiteAnalysis, prev: SiteAnalysis | null): SiteAnalysis {
  if (!prev) return a;
  const out = { ...a, failed: [...a.failed], ...(a.pending ? { pending: [...a.pending] } : {}) } as SiteAnalysis;
  for (const part of PARTS) {
    if ((out.failed.includes(part) || out.pending?.includes(part)) && prev[part]) {
      (out as unknown as Record<string, unknown>)[part] = prev[part];
      out.failed = out.failed.filter((f) => f !== part);
      // ältere Erreichbarkeit: deren Bezug gilt (fehlt er, bezieht cachedSiteAnalysis neu)
      if (part === 'accessibility') {
        if (prev.plotHash) out.plotHash = prev.plotHash;
        else delete out.plotHash;
      }
      if (part === 'planning') {
        if (prev.planningPlot !== undefined) out.planningPlot = prev.planningPlot;
        else delete out.planningPlot;
      }
    }
  }
  if (!out.sources.length) out.sources = prev.sources;
  return out;
}

/** eigener Bodenrichtwert des Projekts (projects.land_value_manual) */
export function manualLandValueOf(ctx: Ctx, projectId: string): ManualLandValue | null {
  const r = ctx.db.prepare('SELECT land_value_manual AS m FROM projects WHERE id = ?').get(projectId) as { m: string | null } | undefined;
  return r?.m ? fromJson<ManualLandValue | null>(r.m, null) : null;
}

export function setManualLandValue(ctx: Ctx, projectId: string, m: ManualLandValue | null): void {
  ctx.db.prepare('UPDATE projects SET land_value_manual = ? WHERE id = ?').run(m ? toJson(m) : null, projectId);
  // Kennwerte der Projektübersicht hängen am Stand der Standortanalyse
  ctx.db.prepare('UPDATE site_analysis SET updated_at = ? WHERE project_id = ?').run(nowIso(), projectId);
}

function store(ctx: Ctx, projectId: string, at: LonLat, a: SiteAnalysis) {
  if (!ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return;
  ctx.db
    .prepare('INSERT INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, point = excluded.point, data = excluded.data, updated_at = excluded.updated_at')
    .run(projectId, SITE_REVISION, toJson(at), toJson(a), nowIso());
}

function hasContextBuildings(ctx: Ctx, projectId: string): boolean {
  const r = ctx.db.prepare('SELECT length(context_buildings) AS n FROM projects WHERE id = ?').get(projectId) as { n: number | null } | undefined;
  return (r?.n ?? 0) > 2;
}

/**
 * Die Planung wurde für ein anderes Grundstück abgefragt (oder vor dem Zeichnen des Grundstücks am Projektmittelpunkt):
 * Bebauungspläne, die nur das Grundstück erfassen, fehlten dann dauerhaft (Staging 22.11.2026, Dresden Nicolaistraße).
 */
export function planningStale(ctx: Ctx, projectId: string, a: SiteAnalysis | null, scenarioId?: string | null): boolean {
  if (!a?.planning) return false;
  const plot = resolvePlot(ctx, projectId, scenarioId);
  return !!plot && a.planningPlot !== plot.hash;
}

/** nur die Planung neu abfragen (Grundstück geändert); die übrigen Teile bleiben. Läuft wie ein Lauf: gemeldet über `siteAnalysisUpdated` */
function startPlanningRefresh(ctx: Ctx, projectId: string, at: LonLat, p: ProjectSiteRow, scenarioId: string | null, deps: SiteDeps = depsOverride ?? DEFAULT_DEPS): Promise<SiteAnalysis | null> {
  const plot = resolvePlot(ctx, projectId, scenarioId);
  const job = planningAt(deps, ctx.cfg, plot?.origin ?? at, fromJson<unknown[]>(p.context_buildings, []), { plot: plot?.plot, planFile: localPlanFile(ctx) })
    .then((planning) => {
      const cur = storedSiteAnalysis(ctx, projectId, scenarioId);
      if (!cur) return null;
      const next: SiteAnalysis = { ...cur, planning, planningPlot: plot?.hash ?? '', failed: cur.failed.filter((f) => f !== 'planning') };
      store(ctx, projectId, at, next);
      return withManual(ctx, projectId, next);
    })
    .catch((e) => {
      console.warn('[api] planning refresh failed', (e as Error).message);
      return null;
    })
    .finally(() => {
      jobs.delete(projectId);
      ctx.rt.toProject(projectId, 'siteAnalysisUpdated', projectId);
    });
  jobs.set(projectId, job);
  return job;
}

/** nach einem Teilausfall frühestens so viel später automatisch neu versuchen (ms) – keine Dauerschleife gegen die Dienste */
export const RETRY_FAILED_AFTER_MS = 10 * 60 * 1000;

/**
 * Standortanalyse anstoßen bzw. laufenden Lauf zurückgeben. `force`: auch bei passendem gespeichertem Ergebnis neu rechnen
 * (Nutzer: „Erneut laden“). `scenarioId`: Grundstück dieses Szenarios für die Luftlinien der Erreichbarkeit (wie im
 * Standort-Plan), sonst das des zuletzt bearbeiteten. Meldet das Ergebnis über das Projekt-Ereignis `siteAnalysisUpdated`.
 */
export function startSiteAnalysis(ctx: Ctx, projectId: string, force = false, scenarioId: string | null = null): Promise<SiteAnalysis | null> {
  const running = jobs.get(projectId);
  if (running) return running;
  if (ctx.cfg.offlineLayers && !depsOverride) return Promise.resolve(null);
  if (!force) {
    const cached = storedSiteAnalysis(ctx, projectId, scenarioId);
    // ohne Gebäudedaten eingeordnet (Projekt war gerade angelegt): neu rechnen, sobald die Umgebungsgebäude da sind
    const stale = !!cached?.planning?.hint.noBuildingData && hasContextBuildings(ctx, projectId);
    if (cached && !stale && !cached.failed.length && !cached.pending?.length) {
      if (!planningStale(ctx, projectId, cached, scenarioId)) return Promise.resolve(withManual(ctx, projectId, cached));
      const row = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as ProjectSiteRow | undefined;
      const point = row && sitePoint(row);
      if (row && point) return startPlanningRefresh(ctx, projectId, point, row, scenarioId);
    }
  }
  const p = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as ProjectSiteRow | undefined;
  const at = p && sitePoint(p);
  if (!p || !at) return Promise.resolve(null);
  const prev = storedSiteAnalysis(ctx, projectId, scenarioId);
  const plot = resolvePlot(ctx, projectId, scenarioId);
  const job = computeSiteAnalysis(ctx, at, fromJson<unknown[]>(p.context_buildings, []), undefined, (partial) => {
    // Zwischenstand speichern und melden: Bodenrichtwert, Zensus und Planung sind da, die Erreichbarkeit folgt
    store(ctx, projectId, at, mergePrevious(partial, prev));
    ctx.rt.toProject(projectId, 'siteAnalysisUpdated', projectId);
  }, plot)
    .then((a) => {
      const merged = mergePrevious(a, prev);
      store(ctx, projectId, at, merged);
      return withManual(ctx, projectId, merged);
    })
    .catch((e) => {
      console.warn('[api] site analysis failed', (e as Error).message);
      return null;
    })
    .finally(() => {
      jobs.delete(projectId);
      ctx.rt.toProject(projectId, 'siteAnalysisUpdated', projectId);
    });
  jobs.set(projectId, job);
  return job;
}
