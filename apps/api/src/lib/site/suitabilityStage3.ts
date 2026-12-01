// Eingaben der Stufe 3 des Eignungsprofils (Dok. 60): Besonnung des Baufelds, Querungen auf dem Schulweg, ÖPNV-Takt. Liest
// Projekt (Umgebungsgebäude), Plan-Datei (Querungshilfen, Gebäude als Rückfall), Fahrplandatei (GTFS) und den gespeicherten
// Standort-Plan; die Bewertung selbst bleibt in suitability.ts (rein).
import type { Ctx } from '../../context.js';
import { contextPrisms } from '../environment/index.js';
import { fromJson, toJson } from '../../db.js';
import { toLocal, type Point2 } from '../geo.js';
import { nowIso } from '../ids.js';
import { pointInRing } from './geo.js';
import { gtfsDbPath, gtfsDepartures, gtfsInfo, gtfsStationsAround, GTFS_SOURCE_NAME, GTFS_WINDOW_HOURS, TRANSIT_MODES } from './gtfs.js';
import type { SiteMap } from './mapTypes.js';
import { openPlanDb, planCrossingsAround, planDbPath, planFeaturesAround } from './planDb.js';
import { computePlotSun, heightFromLevels, plotSunKey, PLOT_SUN_REVISION, SUN_CONTEXT_MARGIN_M, type SunBuilding } from './plotSun.js';
import { countRouteCrossings, type SchoolRouteStreet } from './schoolRoute.js';
import type { SitePlot } from './siteMap.js';
import type { CriterionSource, MissingReason, PlotSun, SchoolRouteInputs, TransitInputs } from './suitability.js';

const flatPts = (f: readonly number[]): Point2[] => {
  const out: Point2[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
};

/* ------------------------------------------------------------------ */
/* Besonnung                                                           */
/* ------------------------------------------------------------------ */

/** gespeicherte Ergebnisse je Projekt */
const SUN_KEEP_PER_PROJECT = 4;

export const PLOT_SUN_SOURCE_CONTEXT = 'Besonnungsrechnung PLOTRA (21.3./21.12., Umgebungsgebäude des Projekts, DIN 5034-1: Sonne ≥ 6°) – orientierend, ersetzt kein Gutachten';
export const PLOT_SUN_SOURCE_MIXED =
  'Besonnungsrechnung PLOTRA (21.3./21.12., Umgebungsgebäude des Projekts, außerhalb davon Gebäude aus OpenStreetMap mit geschätzter Höhe, DIN 5034-1: Sonne ≥ 6°) – orientierend, ersetzt kein Gutachten';
export const PLOT_SUN_SOURCE_PLAN = 'Besonnungsrechnung PLOTRA (21.3./21.12., Gebäude aus OpenStreetMap mit geschätzter Höhe, DIN 5034-1: Sonne ≥ 6°) – orientierend, ersetzt kein Gutachten';

/** Gebäude der Plan-Datei um ein Grundstück (lokale Meter, Höhe aus Geschossen), je Grundstück und Stand der Plan-Datei gemerkt */
type PlanSunBuilding = SunBuilding & { lonLat: [number, number] };
const planBuildingCache = new Map<string, PlanSunBuilding[]>();
function planBuildings(planFile: string, plot: SitePlot): PlanSunBuilding[] {
  const stamp = openPlanDb(planFile)?.meta.builtAt;
  if (!stamp) return [];
  const key = `${plot.hash}|${stamp}`;
  const hit = planBuildingCache.get(key);
  if (hit) return hit;
  const ring = plot.plot.map((p) => toLocal(p, plot.origin));
  const reach = Math.max(...ring.map((p) => Math.hypot(p.x, p.y))) + SUN_CONTEXT_MARGIN_M;
  const raw = planFeaturesAround(planFile, plot.origin, reach);
  const out: PlanSunBuilding[] = (raw?.buildings ?? []).map((b) => ({ polygon: b.ring.map((p) => toLocal(p, plot.origin)), height: heightFromLevels(b.levels), lonLat: b.ring[0]! }));
  planBuildingCache.set(key, out);
  if (planBuildingCache.size > 16) planBuildingCache.delete(planBuildingCache.keys().next().value!);
  return out;
}

/**
 * Besonnung des Grundstücks: Umgebungsgebäude des Projekts (wie die 3D-Szene); außerhalb ihres Ausschnitts (context_bounds) und
 * ganz ohne sie die Gebäude der Plan-Datei mit Höhe aus den Geschossen – der Ausschnitt der 3D-Szene ist oft kleiner als die
 * Schattenlänge im Winter. Ergebnis im Rechenspeicher `site_sun` je (Projekt, Kennung aus Grundstück + Gebäuden + Verfahren);
 * gerechnet wird nur bei neuer Kennung (unter 100 ms, im Aufruf).
 */
export function plotSunFor(ctx: Ctx, projectId: string, plot: SitePlot): { sun: PlotSun | null; missing?: MissingReason; source: CriterionSource } {
  const row = ctx.db.prepare('SELECT context_buildings, context_bounds FROM projects WHERE id = ?').get(projectId) as { context_buildings: string | null; context_bounds: string | null } | undefined;
  const context: SunBuilding[] = row ? contextPrisms({ context_buildings: row.context_buildings ?? '[]' }, plot.origin) : [];
  const bounds = fromJson<number[] | null>(row?.context_bounds ?? null, null);
  const inBounds = (p: [number, number]) => !!bounds && bounds.length === 4 && p[0] >= bounds[0]! && p[0] <= bounds[2]! && p[1] >= bounds[1]! && p[1] <= bounds[3]!;
  const plan = planBuildings(planDbPath(ctx.cfg), plot);
  // mit Umgebungsgebäuden: aus der Plan-Datei nur, was außerhalb ihres Ausschnitts liegt
  const extra = context.length ? plan.filter((b) => !inBounds(b.lonLat)) : plan;
  const buildings: SunBuilding[] = [...context, ...extra.map((b) => ({ polygon: b.polygon, height: b.height }))];
  const basis: PlotSun['basis'] = context.length ? 'context' : 'plan';
  const source: CriterionSource = { id: 'plot-sun', name: basis === 'plan' ? PLOT_SUN_SOURCE_PLAN : extra.length ? PLOT_SUN_SOURCE_MIXED : PLOT_SUN_SOURCE_CONTEXT };
  if (!buildings.length) return { sun: null, missing: 'no-buildings', source };
  const key = plotSunKey(plot.hash, buildings, basis);
  const hit = ctx.db.prepare('SELECT data FROM site_sun WHERE project_id = ? AND key = ?').get(projectId, key) as { data: string } | undefined;
  const stored = hit ? fromJson<PlotSun | null>(hit.data, null) : null;
  if (stored && stored.revision === PLOT_SUN_REVISION) return { sun: stored, source };
  const ring = plot.plot.map((p) => toLocal(p, plot.origin));
  const sun = { ...computePlotSun(ring, buildings, plot.origin[1], plot.origin[0], basis), fromPlan: extra.length };
  ctx.db.transaction(() => {
    ctx.db.prepare('INSERT INTO site_sun (project_id, key, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(projectId, key, toJson(sun), nowIso());
    ctx.db
      .prepare('DELETE FROM site_sun WHERE project_id = ? AND key NOT IN (SELECT key FROM site_sun WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?)')
      .run(projectId, projectId, SUN_KEEP_PER_PROJECT);
  })();
  console.log(`[api] plot sun ${projectId}: ${sun.points} Punkte, ${sun.buildings} Gebäude (${basis}), ${sun.ms} ms`);
  return { sun, source };
}

/* ------------------------------------------------------------------ */
/* Schulweg                                                            */
/* ------------------------------------------------------------------ */

/**
 * Querungen auf dem Weg zur nächsten Grundschule aus dem Standort-Plan und den Querungshilfen der Plan-Datei. `missing`:
 * no-crossing-data (Plan-Datei ohne Querungshilfen) bzw. no-answer (keine Grundschule im Ausschnitt, kein Weg).
 */
export function schoolRouteFromMap(map: Pick<SiteMap, 'base' | 'reach' | 'pois' | 'sources'>, planFile: string): { route: SchoolRouteInputs | null; missing?: MissingReason } {
  const walk = map.reach.walk;
  const best = walk.routes.filter((r) => r.category === 'primary_school').sort((a, b) => a.length - b.length)[0];
  if (!best || best.pts.length < 4) return { route: null, missing: 'no-answer' };
  const nodes = planCrossingsAround(planFile, map.base.origin, map.base.radius + 100);
  if (!nodes) return { route: null, missing: 'no-crossing-data' };
  const streets: SchoolRouteStreet[] = map.base.streets.map((s) => ({ pts: flatPts(s.pts), cls: s.cls, ...(s.name ? { name: s.name } : {}), ...(s.bridge ? { bridge: true } : {}), ...(s.tunnel ? { tunnel: true } : {}) }));
  const res = countRouteCrossings(
    flatPts(best.pts),
    streets,
    nodes.map(([lon, lat, flags]) => ({ p: toLocal([lon, lat], map.base.origin), flags })),
  );
  const name = map.pois.find((p) => p.id === best.poiId)?.name;
  const osm = map.sources[0];
  return {
    route: {
      school: { poiId: best.poiId, length: Math.round(best.length), minutes: best.minutes, ...(name ? { name } : {}) },
      crossings: res.crossings.map((c) => ({ aid: c.aid, ...(c.street ? { street: c.street } : {}) })),
      secured: res.secured,
      unsecured: res.unsecured,
      source: { id: 'school-route', name: `${osm?.name ?? 'OpenStreetMap'}, eigene Wegeberechnung – Querungen von Hauptstraßen auf dem Weg zur nächsten Grundschule`, ...(osm?.stand ? { stand: osm.stand } : {}) },
    },
  };
}

/* ------------------------------------------------------------------ */
/* ÖPNV-Takt                                                           */
/* ------------------------------------------------------------------ */

/** 10 Minuten zu Fuß (4,8 km/h) */
export const TRANSIT_WALK_M = 800;
/** Umwegfaktor, wenn kein 10-Minuten-Gebiet vorliegt: Luftlinie ≤ 800 m / 1,3 */
export const TRANSIT_DETOUR = 1.3;

function distToRing(p: Point2, ring: readonly Point2[]): number {
  if (pointInRing(p, ring as Point2[])) return 0;
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const abx = b.x - a.x, aby = b.y - a.y;
    const l2 = abx * abx + aby * aby;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
    d = Math.min(d, Math.hypot(p.x - a.x - abx * t, p.y - a.y - aby * t));
  }
  return d;
}

/** natürliche Sortierung der Liniennamen („3“ vor „13“, „S1“ vor „S2“) */
const lineOrder = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true });

/**
 * Abfahrten werktags 7–9 Uhr an den Stationen im 10-Minuten-Gebiet zu Fuß (Reichweite des Standort-Plans, Netzentfernung) bzw. ohne
 * Plan in 800 m / 1,3 Luftlinie vom Grundstücksrand. Je Fahrt eine Abfahrt, auch wenn sie mehrere Stationen im Gebiet anfährt;
 * beide Richtungen zählen. null ohne Fahrplandatei.
 */
export function transitFor(gtfsFile: string, plot: SitePlot, map: Pick<SiteMap, 'base' | 'reach'> | null): TransitInputs | null {
  const info = gtfsInfo(gtfsFile);
  if (!info) return null;
  const origin = map?.base.origin ?? plot.origin;
  const ring = map ? flatPts(map.base.plot) : plot.plot.map((p) => toLocal(p, origin));
  const iso = map?.reach.walk.isochrones.find((i) => i.minutes === 10)?.rings.map(flatPts).filter((r) => r.length >= 3) ?? [];
  const reach = Math.max(...ring.map((p) => Math.hypot(p.x, p.y))) + TRANSIT_WALK_M + 200;
  const stations = gtfsStationsAround(gtfsFile, origin, reach) ?? [];
  const method: TransitInputs['method'] = iso.length ? 'isochrone' : 'air';
  const inArea = stations.filter((s) => {
    const p = toLocal([s.lon, s.lat], origin);
    if (pointInRing(p, ring)) return true;
    return method === 'isochrone' ? iso.some((r) => pointInRing(p, r)) : distToRing(p, ring) <= TRANSIT_WALK_M / TRANSIT_DETOUR;
  });
  const deps = gtfsDepartures(gtfsFile, inArea.map((s) => s.id));
  const perHour = Object.fromEntries(TRANSIT_MODES.map((m) => [m, 0])) as TransitInputs['perHour'];
  const lines: Record<string, Set<string>> = {};
  for (const d of deps) {
    perHour[d.mode] += 1 / GTFS_WINDOW_HOURS;
    if (d.line) (lines[d.mode] ??= new Set()).add(d.line);
  }
  for (const m of TRANSIT_MODES) perHour[m] = Math.round(perHour[m] * 2) / 2;
  return {
    perHour,
    lines: Object.fromEntries(Object.entries(lines).map(([m, set]) => [m, [...set].sort(lineOrder).slice(0, 12)])),
    stops: inArea.length,
    refDate: info.refDate,
    method,
    source: { id: 'gtfs', name: `${GTFS_SOURCE_NAME} – Abfahrten werktags 7–9 Uhr (Stichtag ${info.refDate.split('-').reverse().join('.')})`, ...(info.stand ? { stand: info.stand.split('-').reverse().join('.') } : {}) },
  };
}

export { gtfsDbPath, gtfsInfo };
