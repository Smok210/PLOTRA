// Standortanalyse eines Projekts (Dok. 56 §4): Erreichbarkeit (OSM), Bevölkerung (Zensus 2022), Bodenrichtwerte mit Zeitreihe,
// Planungsgrundlagen. Läuft im Hintergrund – nach dem Anlegen eines Projekts (finalizeProjectContext) und beim ersten Abruf –,
// je Projekt höchstens ein Lauf gleichzeitig. Das Ergebnis liegt in `site_analysis` (Revision des Verfahrens + Punkt); bei
// neuer Revision oder anderem Punkt wird neu gerechnet. Fällt ein Dienst aus, bleiben die übrigen Teile erhalten und der Teil
// steht in `failed` (die Oberfläche bietet „Erneut laden“).
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { boundsCenter, outerRing, type LonLat } from '../geo.js';
import { nowIso } from '../ids.js';
import { landValuesAt } from './landValue.js';
import { accessibilityAt } from './poi.js';
import { osmDbPath } from './osmDb.js';
import { planningAt } from './planning.js';
import type { SiteAnalysis, SiteDeps, SiteSource } from './types.js';
import { demographyAt } from './zensus.js';

export type * from './types.js';

/** Version des Verfahrens: höher → gespeicherte Ergebnisse werden neu gerechnet */
export const SITE_REVISION = 2;

const DEFAULT_DEPS: SiteDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 35_000 };
let depsOverride: SiteDeps | undefined;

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

/** gespeichertes Ergebnis, wenn es zur aktuellen Revision und zum Punkt passt */
export function cachedSiteAnalysis(ctx: Ctx, projectId: string): SiteAnalysis | null {
  const p = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ?').get(projectId) as ProjectSiteRow | undefined;
  const at = p && sitePoint(p);
  if (!at) return null;
  const row = ctx.db.prepare('SELECT revision, point, data FROM site_analysis WHERE project_id = ?').get(projectId) as { revision: number; point: string; data: string } | undefined;
  if (!row || row.revision !== SITE_REVISION || !samePoint(fromJson<LonLat>(row.point, [0, 0]), at)) return null;
  return fromJson<SiteAnalysis | null>(row.data, null);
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
  const fast = Promise.all([settle('demography', demographyAt(deps, at)), settle('landValues', landValuesAt(deps, at)), settle('planning', planningAt(deps, ctx.cfg, at, context))]);
  const slow = settle('accessibility', accessibilityAt(deps, at, depsOverride || !ctx.cfg.filesDir ? undefined : osmDbPath(ctx.cfg)));
  await fast;
  if (!got.accessibility && onPartial) onPartial(assemble(at, got));
  await slow;
  return assemble(at, got);
}

/** gespeicherte Teile eines früheren Ergebnisses am selben Punkt übernehmen, wo der neue Lauf ausfiel oder noch läuft */
function mergePrevious(a: SiteAnalysis, prev: SiteAnalysis | null): SiteAnalysis {
  if (!prev) return a;
  const out = { ...a, failed: [...a.failed], ...(a.pending ? { pending: [...a.pending] } : {}) } as SiteAnalysis;
  for (const part of PARTS) {
    if ((out.failed.includes(part) || out.pending?.includes(part)) && prev[part]) {
      (out as unknown as Record<string, unknown>)[part] = prev[part];
      out.failed = out.failed.filter((f) => f !== part);
    }
  }
  if (!out.sources.length) out.sources = prev.sources;
  return out;
}

function store(ctx: Ctx, projectId: string, at: LonLat, a: SiteAnalysis) {
  if (!ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return;
  ctx.db
    .prepare('INSERT INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, point = excluded.point, data = excluded.data, updated_at = excluded.updated_at')
    .run(projectId, SITE_REVISION, toJson(at), toJson(a), nowIso());
}

/** nach einem Teilausfall frühestens so viel später automatisch neu versuchen (ms) – keine Dauerschleife gegen die Dienste */
export const RETRY_FAILED_AFTER_MS = 10 * 60 * 1000;

/**
 * Standortanalyse anstoßen bzw. laufenden Lauf zurückgeben. `force`: auch bei passendem gespeichertem Ergebnis neu rechnen
 * (Nutzer: „Erneut laden“). Meldet das Ergebnis über das Projekt-Ereignis `siteAnalysisUpdated`.
 */
export function startSiteAnalysis(ctx: Ctx, projectId: string, force = false): Promise<SiteAnalysis | null> {
  const running = jobs.get(projectId);
  if (running) return running;
  if (ctx.cfg.offlineLayers && !depsOverride) return Promise.resolve(null);
  if (!force) {
    const cached = cachedSiteAnalysis(ctx, projectId);
    if (cached && !cached.failed.length && !cached.pending?.length) return Promise.resolve(cached);
  }
  const p = ctx.db.prepare('SELECT id, context_bounds, property, context_buildings FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as ProjectSiteRow | undefined;
  const at = p && sitePoint(p);
  if (!p || !at) return Promise.resolve(null);
  const prev = cachedSiteAnalysis(ctx, projectId);
  const job = computeSiteAnalysis(ctx, at, fromJson<unknown[]>(p.context_buildings, []), undefined, (partial) => {
    // Zwischenstand speichern und melden: Bodenrichtwert, Zensus und Planung sind da, die Erreichbarkeit folgt
    store(ctx, projectId, at, mergePrevious(partial, prev));
    ctx.rt.toProject(projectId, 'siteAnalysisUpdated', projectId);
  })
    .then((a) => {
      const merged = mergePrevious(a, prev);
      store(ctx, projectId, at, merged);
      return merged;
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
