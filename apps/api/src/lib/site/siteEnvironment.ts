// Umweltdaten am Grundstück für das Eignungsprofil (Dok. 60, Stufe 1): Gefahrendienste (hazards.ts, an Schwerpunkt, Ecken und
// Kantenmitten des Grundstücks statt am Baukörper) und Lärmkarte (UBA, identify entlang des Grundstücksrands: lauteste Stelle).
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
import { toLocal, type LonLat } from '../geo.js';
import { nowIso } from '../ids.js';
import type { SitePlot } from './siteMap.js';
import type { PlotEnvironment, PlotNoise } from './suitability.js';

/** Version (Gefahren-Revision fließt ein): höher → gespeicherte Werte werden neu abgefragt */
export const SITE_ENVIRONMENT_REVISION = 100 + HAZARDS_REVISION;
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

/**
 * Lärmkarte entlang des Grundstücksrands (identify mit dem Ring als Linie): je Quelle die höchste Klasse. Ballungsraum-Ebenen
 * zuerst; nur ohne Treffer dort die Hauptverkehrs-Ebenen (wie noise.ts). Wirft bei Ausfall des Dienstes.
 */
export async function noiseForPlot(ring: LonLat[], deps: EnvDeps): Promise<PlotNoise> {
  const path = [...ring, ring[0]!];
  const qo = { retries: 1, timeoutMs: Math.min(deps.timeoutMs, NOISE_REQUEST_TIMEOUT_MS) };
  const centre: LonLat = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const covTask = arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: [AGGLOMERATION_LAYER], geometry: { point: centre } }, qo).then(coverageOfFeatures, (): NoiseCoverageInfo => ({ coverage: 'unknown' }));
  const [blr, hlq] = NOISE_LAYER_GROUPS;
  const ask = (g: typeof blr | typeof hlq) => arcgisIdentify(deps, { url: UBA_NOISE_REST, layers: g.restLayers, geometry: { paths: [path] } }, qo).then((fs) => levelsOfFeatures(fs, g.restLayers));
  let levels = await ask(blr);
  if (!SOURCES.some((s) => levels[s])) levels = await ask(hlq);
  return plotNoiseOf(levels, await covTask);
}

/* ------------------------------------------------------------------ */
/* Lauf und Speicher                                                  */
/* ------------------------------------------------------------------ */

/** Umweltdaten am Grundstück abfragen (rein bis auf die Dienste) */
export async function computePlotEnvironment(plot: Pick<SitePlot, 'plot' | 'origin'>, deps: EnvDeps): Promise<PlotEnvironment> {
  const ring = plot.plot.map((p) => toLocal(p, plot.origin));
  const [hz, noise] = await Promise.all([
    hazardsForProbes(plotProbes(ring, plot.origin), plot.origin, deps),
    noiseForPlot(plot.plot, deps).then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, reason: String((e as Error)?.message ?? e).slice(0, 200) }),
    ),
  ]);
  const noiseSource: EnvSource = { id: 'uba-noise', name_de: 'UBA Lärmkartierung 2022 (Runde 4), entlang des Grundstücksrands', attribution: UBA_NOISE_ATTRIBUTION, ok: noise.ok, ...(noise.ok ? {} : { reason_de: noise.reason }) };
  return {
    revision: SITE_ENVIRONMENT_REVISION,
    computedAt: nowIso(),
    ...(hz.value ? { hazards: hz.value } : {}),
    ...(noise.ok ? { noise: noise.v } : {}),
    sources: [...hz.sources, noiseSource],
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
