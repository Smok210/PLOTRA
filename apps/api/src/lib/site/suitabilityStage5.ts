// Eingaben der Stufe 5 des Eignungsprofils (Dok. 60): Steigung auf den Alltagswegen (Senioren) aus den Terrain Tiles entlang der
// Fußwege des Standort-Plans; Stand der Ziel-Datei (Gastronomie vorhanden?). Die Bewertung selbst bleibt in suitability.ts (rein).
import path from 'node:path';
import type { Ctx } from '../../context.js';
import { localFrame } from './geo.js';
import type { SiteMap } from './mapTypes.js';
import { openOsmDb, osmDbPath, osmHasGastro } from './osmDb.js';
import type { CriterionSource, GradientInputs, GradientTarget, MissingReason } from './suitability.js';
import { bridgeSkip, GRADE_WINDOW_M, heightSampler, loadTerrain, routeGrade, TERRAIN_SOURCE_NAME, type HeightAt, type TerrainDeps, type XY } from './terrain.js';
import type { PoiCategory } from './types.js';

const flatPts = (f: readonly number[]): XY[] => {
  const out: XY[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
};

/** Ziele der Alltagswege: Haltestelle = kürzester Weg zu Bahn, Straßenbahn oder Bus */
const GRADIENT_TARGETS: { id: GradientTarget['category']; cats: PoiCategory[] }[] = [
  { id: 'gp', cats: ['gp'] },
  { id: 'pharmacy', cats: ['pharmacy'] },
  { id: 'supermarket', cats: ['supermarket'] },
  { id: 'stop', cats: ['rail', 'tram', 'bus'] },
];

export const GRADIENT_SOURCE = (stand?: string): CriterionSource => ({
  id: 'terrain',
  name: `${TERRAIN_SOURCE_NAME}, eigene Wegeberechnung – Steigung auf den Fußwegen zu Hausarzt, Apotheke, Supermarkt und Haltestelle`,
  ...(stand ? { stand } : {}),
});

/** Rechteck (lon/lat) um alle Wege zu den Zielen */
export function gradientBounds(map: Pick<SiteMap, 'base' | 'reach'>): [number, number, number, number] | null {
  const f = localFrame(map.base.origin);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const cats = new Set(GRADIENT_TARGETS.flatMap((t) => t.cats));
  for (const r of map.reach.walk.routes) {
    if (!cats.has(r.category)) continue;
    for (const p of flatPts(r.pts)) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
  }
  if (!Number.isFinite(x0)) return null;
  const a = f.from({ x: x0 - 20, y: y0 - 20 });
  const b = f.from({ x: x1 + 20, y: y1 + 20 });
  return [a[0], a[1], b[0], b[1]];
}

/**
 * Steigung je Ziel aus dem Standort-Plan und einer Höhenquelle (rein, testbar mit künstlichem Gelände). null ohne Wege (kein Ziel
 * im Ausschnitt) bzw. ohne Höhen.
 */
export function gradientInputsFromMap(map: Pick<SiteMap, 'base' | 'reach' | 'pois'>, height: HeightAt, source: CriterionSource): GradientInputs | null {
  const f = localFrame(map.base.origin);
  const local = (p: XY) => height(f.from(p));
  const skip = bridgeSkip(map.base.streets.filter((s) => s.bridge || s.tunnel).map((s) => flatPts(s.pts)));
  const names = new Map(map.pois.map((p) => [p.id, p.name]));
  const targets: GradientTarget[] = [];
  for (const t of GRADIENT_TARGETS) {
    const route = map.reach.walk.routes.filter((r) => t.cats.includes(r.category)).sort((a, b) => a.length - b.length)[0];
    if (!route) continue;
    const g = routeGrade(flatPts(route.pts), local, skip);
    if (!g) continue;
    const name = names.get(route.poiId);
    targets.push({ category: t.id, poiId: route.poiId, ...(name ? { name } : {}), length: Math.round(route.length), minutes: route.minutes, maxGrade: g.maxGrade, climb: g.climb });
  }
  return targets.length ? { targets, window: GRADE_WINDOW_M, source } : null;
}

/* ------------------------------------------------------------------ */
/* Abruf (Kacheln laden im Hintergrund, Ergebnis im Speicher)          */
/* ------------------------------------------------------------------ */

let depsOverride: Partial<TerrainDeps> | undefined;
/** Nur für Tests: Netz und Platten-Zwischenspeicher ersetzen */
export function setTerrainDepsOverride(d: Partial<TerrainDeps> | undefined): void {
  depsOverride = d;
}

type Done = { inputs: GradientInputs | null; missing?: MissingReason };
const done = new Map<string, Done>();
const running = new Map<string, Promise<void>>();
const DONE_MAX = 32;

/**
 * Steigung für einen Standort-Plan (Schlüssel: Projekt, Grundstück, Stand des Plans). Liegt das Ergebnis vor, sofort; sonst
 * startet das Laden der Kacheln im Hintergrund (`pending`), danach meldet 'suitabilityUpdated' das Ergebnis. Ohne Netz
 * (offlineLayers) fehlt das Kriterium („service-off“), ohne Kacheln („service-failed“), ohne Wege („no-answer“).
 */
export function gradientFor(ctx: Ctx, projectId: string, key: string, map: Pick<SiteMap, 'base' | 'reach' | 'pois'>): Done & { promise?: Promise<void> } {
  if (ctx.cfg.offlineLayers && !depsOverride) return { inputs: null, missing: 'service-off' };
  const hit = done.get(key);
  if (hit) return hit;
  const bounds = gradientBounds(map);
  if (!bounds) return { inputs: null, missing: 'no-answer' };
  let p = running.get(key);
  if (!p) {
    const deps: TerrainDeps = { fetch: globalThis.fetch, cacheDir: path.join(path.dirname(ctx.cfg.filesDir), 'terrain'), timeoutMs: 15_000, ...depsOverride };
    p = (async () => {
      const t0 = Date.now();
      let res: Done;
      try {
        const tiles = await loadTerrain(bounds, deps);
        const ok = [...tiles.values()].filter(Boolean).length;
        if (!ok) res = { inputs: null, missing: 'service-failed' };
        else {
          const inputs = gradientInputsFromMap(map, heightSampler(tiles), GRADIENT_SOURCE());
          res = inputs ? { inputs } : { inputs: null, missing: ok < tiles.size ? 'service-failed' : 'no-answer' };
        }
        console.log(`[api] gradient ${projectId}: ${ok}/${tiles.size} Kacheln, ${res.inputs?.targets.length ?? 0} Wege, ${Date.now() - t0} ms`);
      } catch (e) {
        console.warn('[api] gradient failed', (e as Error).message);
        res = { inputs: null, missing: 'service-failed' };
      }
      done.set(key, res);
      if (done.size > DONE_MAX) done.delete(done.keys().next().value!);
      running.delete(key);
      ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId });
    })();
    running.set(key, p);
  }
  return { inputs: null, missing: 'pending', promise: p };
}

/** Nur für Tests */
export function clearGradientCache(): void {
  done.clear();
  running.clear();
}

/** Ziel-Datei enthält Gastronomie (Stufe 5); ohne Datei (Overpass-Rückfall bzw. Tests) zählt die Kategorie als vorhanden */
export function gastroDataMissing(ctx: Ctx): MissingReason | undefined {
  const h = openOsmDb(osmDbPath(ctx.cfg));
  return h && !osmHasGastro(h.meta) ? 'no-gastro-data' : undefined;
}
