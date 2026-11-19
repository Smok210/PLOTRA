// Umweltdaten am Grundstück für das Eignungsprofil (Dok. 60, Stufen 1 und 2): Gefahrendienste (hazards.ts, an Schwerpunkt, Ecken und
// Kantenmitten des Grundstücks statt am Baukörper) und Lärmkarte (UBA, identify entlang des Grundstücksrands: lauteste Stelle;
// Stufe 2 zusätzlich Messstellen rundum für die ruhige Seite, siehe quietSide).
// Gesendet werden nur Koordinaten an öffentliche Dienste, wie bei den Umweltdaten der Gebäude (Dok. 49).
//
// Läuft im Hintergrund, je Projekt und Grundstück höchstens ein Lauf; Ergebnis in `site_environment` je (Projekt, Hash des
// Grundstücks). Abgeschaltet mit ENVIRONMENT_DATA=off (cfg.environmentData) – dann fehlen die Werte im Profil („Dienste
// abgeschaltet“). Ausgefallene Dienste stehen mit Grund in `sources`; nach RETRY_FAILED_MS fragt der nächste Abruf erneut.
// Meldung an den Projektraum: 'suitabilityUpdated' { projectId }.
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { HAZARDS_REVISION, hazardsForProbes, plotProbes } from '../environment/hazards.js';
import { AGGLOMERATION_LAYER, NOISE_LAYER_GROUPS, NOISE_REQUEST_TIMEOUT_MS, UBA_NOISE_ATTRIBUTION, UBA_NOISE_REST, coverageOfFeatures, energySum, levelsOfFeatures, type NoiseCoverageInfo, type SourceLevels } from '../environment/noise.js';
import type { EnvDeps, EnvSource } from '../environment/types.js';
import { arcgisIdentify } from '../environment/wmsQuery.js';
import { fromLocal, toLocal, type LonLat, type Point2 } from '../geo.js';
import { nowIso } from '../ids.js';
import type { SitePlot } from './siteMap.js';
import { STATE_SOURCES_REVISION, stateProbePoints, stateSourcesForPlot } from './stateSources.js';
import type { PlotEnvironment, PlotNoise } from './suitability.js';

/**
 * Version (Gefahren- und Landesdienst-Revision fließen ein): höher → gespeicherte Werte werden neu abgefragt (200: ruhige Seite beim
 * Lärm; 1000: Stufe 4 – Denkmal und Bergbau aus Landesdiensten, stateSources.ts)
 */
export const SITE_ENVIRONMENT_REVISION = 1000 + 100 * STATE_SOURCES_REVISION + HAZARDS_REVISION;
/** nach einem Teilausfall frühestens so viel später automatisch neu abfragen (ms) */
export const RETRY_FAILED_MS = 10 * 60 * 1000;
/** gespeicherte Grundstücke je Projekt */
const KEEP_PER_PROJECT = 4;

const DEFAULT_DEPS: EnvDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 20_000 };
let depsOverride: EnvDeps | undefined;
/** Nur für Tests: eingespielte Antworten statt Live-Dienste (gilt auch bei ENVIRONMENT_DATA=off) */
export function setSiteEnvironmentDepsOverride(d: EnvDeps | undefined): void {
  depsOverride = d;
}

/** Umweltdienste für Grundstücke an? (Tests mit Ersatzdiensten: immer) */
export function siteEnvironmentEnabled(ctx: Ctx): boolean {
  return !!depsOverride || ctx.cfg.environmentData;
}

/* ------------------------------------------------------------------ */
/* Lärm am Grundstücksrand                                            */
/* ------------------------------------------------------------------ */

const SOURCES = ['road', 'rail', 'air', 'industry'] as const;

/** energetische Summe der Quellen je Größe (Klassenobergrenzen); null = keine Quelle kartiert */
export function plotNoiseOf(levels: SourceLevels, cov: NoiseCoverageInfo): PlotNoise {
  const sum = (m: 'lden' | 'lnight') => {
    const v = energySum(SOURCES.map((s) => levels[s]?.[m]?.db).filter((x): x is number => typeof x === 'number'));
    return v === null ? null : Math.round(v * 10) / 10;
  };
  return { lden: sum('lden'), lnight: sum('lnight'), coverage: cov.coverage, ...(cov.agglomeration ? { agglomeration: cov.agglomeration } : {}) };
}

/** Messstellen der ruhigen Seite: etwa alle QUIET_SPACING_M entlang des Rands, mindestens/höchstens so viele */
export const QUIET_SPACING_M = 15;
export const QUIET_SAMPLES_MIN = 8;
export const QUIET_SAMPLES_MAX = 16;
/** so weit innen (m) liegt eine Messstelle – der Wert gehört zum Grundstück, nicht zur Straße davor */
export const QUIET_INSET_M = 3;
/** gleichzeitige Abfragen der Messstellen */
const QUIET_CONCURRENCY = 4;

export interface NoiseSample {
  p: Point2;
  lden: number | null;
  lnight: number | null;
}

/** Messstellen gleichmäßig entlang des Rings (lokale Meter), je QUIET_INSET_M nach innen versetzt (bei sehr schmalen Stellen auf dem Rand) */
export function quietSamplePoints(ring: readonly Point2[]): Point2[] {
  const n = ring.length;
  if (n < 3) return [];
  const area2 = ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % n]!.y - ring[(i + 1) % n]!.x * p.y, 0);
  const ccw = area2 > 0;
  const lens = ring.map((p, i) => Math.hypot(ring[(i + 1) % n]!.x - p.x, ring[(i + 1) % n]!.y - p.y));
  const perim = lens.reduce((a, b) => a + b, 0);
  if (!(perim > 0)) return [];
  const cx = ring.reduce((t, p) => t + p.x, 0) / n;
  const cy = ring.reduce((t, p) => t + p.y, 0) / n;
  const count = Math.max(QUIET_SAMPLES_MIN, Math.min(QUIET_SAMPLES_MAX, Math.round(perim / QUIET_SPACING_M)));
  const inside = (q: Point2) => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const out: Point2[] = [];
  for (let k = 0; k < count; k++) {
    let d = ((k + 0.5) / count) * perim;
    let i = 0;
    while (i < n - 1 && d > lens[i]!) d -= lens[i++]!;
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const l = lens[i]! || 1;
    const t = Math.min(1, d / l);
    const on = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    // Innennormale: links der Kante bei Umlauf gegen den Uhrzeigersinn
    const nx = ccw ? -(b.y - a.y) / l : (b.y - a.y) / l;
    const ny = ccw ? (b.x - a.x) / l : -(b.x - a.x) / l;
    const ins = { x: on.x + nx * QUIET_INSET_M, y: on.y + ny * QUIET_INSET_M };
    // an einer Ecke: zum Schwerpunkt hin versetzen
    const dc = Math.hypot(cx - on.x, cy - on.y) || 1;
    const toC = { x: on.x + ((cx - on.x) / dc) * QUIET_INSET_M, y: on.y + ((cy - on.y) / dc) * QUIET_INSET_M };
    out.push(inside(ins) ? ins : inside(toC) ? toC : on);
  }
  return out;
}

/**
 * Ruhige Seite aus den Messstellen rundum: lauteste Messstelle bestimmen (Lden, dann Lnight); von ihr abgewandt ist die Hälfte der
 * Messstellen, die mindestens halb so weit entfernt liegt wie die entfernteste. Unter diesen gilt die leiseste (Lnight, dann Lden –
 * Schlafräume) als ruhige Seite; beide Werte stammen von derselben Stelle. „Unter der Kartierungsschwelle“ (null) ist leiser als jeder
 * Wert. Weniger als drei beantwortete Messstellen: keine Aussage (null).
 */
export function quietSide(samples: readonly (NoiseSample | null)[]): NonNullable<PlotNoise['quiet']> | null {
  const ok = samples.filter((x): x is NoiseSample => !!x);
  if (ok.length < 3) return null;
  const lv = (v: number | null) => (v === null ? -Infinity : v);
  let loud = ok[0]!;
  for (const x of ok) if (lv(x.lden) > lv(loud.lden) || (lv(x.lden) === lv(loud.lden) && lv(x.lnight) > lv(loud.lnight))) loud = x;
  const dist = (x: NoiseSample) => Math.hypot(x.p.x - loud.p.x, x.p.y - loud.p.y);
  const dmax = Math.max(...ok.map(dist));
  const rear = ok.filter((x) => dist(x) >= dmax / 2);
  let quiet = rear[0]!;
  for (const x of rear) {
    const a = [lv(x.lnight), lv(x.lden), -dist(x)];
    const b = [lv(quiet.lnight), lv(quiet.lden), -dist(quiet)];
    if (a[0]! < b[0]! || (a[0] === b[0] && (a[1]! < b[1]! || (a[1] === b[1] && a[2]! < b[2]!)))) quiet = x;
  }
  return { lden: quiet.lden, lnight: quiet.lnight, distanceM: Math.round(dist(quiet)), samples: ok.length };
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Lärmkarte entlang des Grundstücksrands (identify mit dem Ring als Linie): je Quelle die höchste Klasse. Ballungsraum-Ebenen
 * zuerst; nur ohne Treffer dort die Hauptverkehrs-Ebenen (wie noise.ts). Wirft bei Ausfall des Dienstes. Danach die Messstellen
 * rundum (Punktabfragen derselben Ebenengruppe) für die ruhige Seite; fallen sie aus, fehlt nur `quiet`.
 */
export async function noiseForPlot(ring: LonLat[], deps: EnvDeps): Promise<PlotNoise> {
  const path = [...ring, ring[0]!];
  const qo = { retries: 1, timeoutMs: Math.min(deps.timeoutMs, NOISE_REQUEST_TIMEOUT_MS) };
  const centre: LonLat = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const covTask = arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: [AGGLOMERATION_LAYER], geometry: { point: centre } }, qo).then(coverageOfFeatures, (): NoiseCoverageInfo => ({ coverage: 'unknown' }));
  const [blr, hlq] = NOISE_LAYER_GROUPS;
  const ask = (g: typeof blr | typeof hlq) => arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: g.restLayers, geometry: { paths: [path] } }, qo).then((fs) => levelsOfFeatures(fs, g.restLayers));
  let group: typeof blr | typeof hlq = blr;
  let levels = await ask(blr);
  if (!SOURCES.some((s) => levels[s])) {
    group = hlq;
    levels = await ask(hlq);
  }
  const loud = plotNoiseOf(levels, await covTask);
  // ruhige Seite: ohne kartierten Lärm am Rand ist überall „unter der Schwelle“ – keine Punktabfragen nötig
  let quiet: PlotNoise['quiet'] | null = null;
  if (loud.lden === null && loud.lnight === null) quiet = { lden: null, lnight: null, distanceM: 0, samples: 0 };
  else {
    const local = ring.map((p) => toLocal(p, centre));
    const pts = quietSamplePoints(local);
    const res = await mapLimit(pts, QUIET_CONCURRENCY, (p) =>
      arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: group.restLayers, geometry: { point: fromLocal(p, centre) } }, qo).then(
        (fs): NoiseSample => {
          const n = plotNoiseOf(levelsOfFeatures(fs, group.restLayers), { coverage: 'unknown' });
          return { p, lden: n.lden, lnight: n.lnight };
        },
        () => null,
      ),
    );
    quiet = quietSide(res);
  }
  return { ...loud, ...(quiet ? { quiet } : {}) };
}

/* ------------------------------------------------------------------ */
/* Lauf und Speicher                                                  */
/* ------------------------------------------------------------------ */

/** Umweltdaten am Grundstück abfragen (rein bis auf die Dienste) */
export async function computePlotEnvironment(plot: Pick<SitePlot, 'plot' | 'origin'>, deps: EnvDeps): Promise<PlotEnvironment> {
  const ring = plot.plot.map((p) => toLocal(p, plot.origin));
  const centroid = { x: ring.reduce((t, p) => t + p.x, 0) / ring.length, y: ring.reduce((t, p) => t + p.y, 0) / ring.length };
  const [hz, noise, states] = await Promise.all([
    hazardsForProbes(plotProbes(ring, plot.origin), plot.origin, deps),
    noiseForPlot(plot.plot, deps).then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, reason: String((e as Error)?.message ?? e).slice(0, 200) }),
    ),
    stateSourcesForPlot(plot.plot, stateProbePoints(centroid, quietSamplePoints(ring), plot.origin), deps),
  ]);
  const noiseSource: EnvSource = { id: 'uba-noise', name_de: 'UBA Lärmkartierung 2022 (Runde 4), entlang des Grundstücksrands', attribution: UBA_NOISE_ATTRIBUTION, ok: noise.ok, ...(noise.ok ? {} : { reason_de: noise.reason }) };
  return {
    revision: SITE_ENVIRONMENT_REVISION,
    computedAt: nowIso(),
    ...(hz.value ? { hazards: hz.value } : {}),
    ...(noise.ok ? { noise: noise.v } : {}),
    ...(states.monument ? { monument: states.monument } : {}),
    ...(states.mining ? { mining: states.mining } : {}),
    sources: [...hz.sources, noiseSource, ...states.sources],
  };
}

export interface StoredPlotEnvironment {
  env: PlotEnvironment;
  updatedAt: string;
}

export function storedPlotEnvironment(ctx: Ctx, projectId: string, plot: SitePlot | null): StoredPlotEnvironment | null {
  if (!plot) return null;
  const row = ctx.db.prepare('SELECT data, updated_at FROM site_environment WHERE project_id = ? AND plot_hash = ? AND revision = ?').get(projectId, plot.hash, SITE_ENVIRONMENT_REVISION) as { data: string; updated_at: string } | undefined;
  const env = row && fromJson<PlotEnvironment | null>(row.data, null);
  return env ? { env, updatedAt: row.updated_at } : null;
}

const jobs = new Map<string, Promise<void>>();
/** Lauf ganz gescheitert (Ausnahme): Zeitpunkt – kein neuer Versuch vor RETRY_FAILED_MS */
const failedAt = new Map<string, number>();
const jobKey = (projectId: string, hash: string) => `${projectId}|${hash}`;

export function plotEnvironmentRunning(projectId: string, plot: SitePlot | null): boolean {
  return !!plot && jobs.has(jobKey(projectId, plot.hash));
}

/** braucht der gespeicherte Stand einen neuen Lauf? (fehlt, oder Teilausfall älter als RETRY_FAILED_MS) */
export function plotEnvironmentStale(stored: StoredPlotEnvironment | null): boolean {
  if (!stored) return true;
  return stored.env.sources.some((s) => !s.ok) && Date.now() - Date.parse(stored.env.computedAt) > RETRY_FAILED_MS;
}

/** Lauf anstoßen bzw. laufenden zurückgeben; meldet das Ende über 'suitabilityUpdated' */
export function startPlotEnvironment(ctx: Ctx, projectId: string, plot: SitePlot): Promise<void> {
  const key = jobKey(projectId, plot.hash);
  const running = jobs.get(key);
  if (running) return running;
  if (!siteEnvironmentEnabled(ctx)) return Promise.resolve();
  const failed = failedAt.get(key);
  if (failed && Date.now() - failed < RETRY_FAILED_MS) return Promise.resolve();
  const deps = depsOverride ?? DEFAULT_DEPS;
  const job = (async () => {
    const t0 = performance.now();
    const env = await computePlotEnvironment(plot, deps);
    console.log(`[api] site environment ${projectId}: ${Math.round(performance.now() - t0)} ms, ausgefallen: ${env.sources.filter((s) => !s.ok).map((s) => s.id).join(', ') || '–'}`);
    if (!ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return;
    ctx.db.transaction(() => {
      ctx.db
        .prepare('INSERT INTO site_environment (project_id, plot_hash, revision, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, plot_hash) DO UPDATE SET revision = excluded.revision, data = excluded.data, updated_at = excluded.updated_at')
        .run(projectId, plot.hash, SITE_ENVIRONMENT_REVISION, toJson(env), nowIso());
      ctx.db
        .prepare('DELETE FROM site_environment WHERE project_id = ? AND (revision != ? OR plot_hash NOT IN (SELECT plot_hash FROM site_environment WHERE project_id = ? AND revision = ? ORDER BY updated_at DESC LIMIT ?))')
        .run(projectId, SITE_ENVIRONMENT_REVISION, projectId, SITE_ENVIRONMENT_REVISION, KEEP_PER_PROJECT);
    })();
  })()
    .catch((e) => {
      failedAt.set(key, Date.now());
      console.warn('[api] site environment failed', (e as Error).message);
    })
    .finally(() => {
      jobs.delete(key);
      ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId });
    });
  jobs.set(key, job);
  return job;
}
