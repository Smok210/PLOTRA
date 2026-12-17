// Standort-Tool (Dok. 59): 2D-Analyseplan eines Projekts. Grundlagen aus der eigenen Plan-Datei (planDb.ts), Ziele aus der
// eigenen OSM-Datei (osmDb.ts, Regeln aus poi.ts), Wege und Isochronen selbst gerechnet (routing.ts), Struktur-Vorschlag
// (structure.ts). Keine fremden Dienste, keine Koordinaten nach außen.
//
// Grundstück: die Grundstücksgrenze des geöffneten Szenarios (Schritt „Grundstück“), ohne sie dessen generative Zonen, zuletzt das
// Flurstück der Projektanlage (resolvePlot) – wie Statistik und Generator.
//
// Läuft im Hintergrund im API-Prozess, je Projekt und Grundstück höchstens ein Lauf. Das Ergebnis liegt in `site_map` je
// (Projekt, Hash des Grundstücks) – Varianten mit eigener Grenze rechnen nicht gegeneinander an; bei neuer SITE_MAP_REVISION,
// geändertem Grundstück oder neu aufgebauten Grundlagen-Dateien (data_stamp, wöchentlicher OSM-Aufbau) wird neu gerechnet. Die Änderungen des Nutzers liegen getrennt in `site_map_edits` (mit dem
// Bezugspunkt, in dem sie gezeichnet wurden). Meldung an den Projektraum: 'siteMapUpdated' (projectId).
import crypto from 'node:crypto';
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { fromLocal, outerRing } from '../geo.js';
import { nowIso } from '../ids.js';
import { EMPTY_EDITS, SITE_MAP_RADIUS, SITE_MAP_REVISION, type BuildingUse, type Flat, type LayerStats, type MapPoi, type RawPlanFeatures, type SiteMap, type SiteMapBase, type SiteMapEdits, type TravelMode } from './mapTypes.js';
import { gtfsDbPath, gtfsInfo, gtfsMapStops, type GtfsMapStop } from './gtfs.js';
import { openOsmDb, osmDbPath, osmElementsAround } from './osmDb.js';
import { nameScore } from './transitStop.js';
import { openPlanDb, planDbPath, planFeaturesAround } from './planDb.js';
import { CATEGORY_GROUP, classifyArea, classifyPoi, MIN_GREEN_HA, OSM_SOURCE, type OsmElement } from './poi.js';
import { buildGraph, computeReach, costAt, simplifyLine, toFlat, type ReachField, type WaterInput, type XY } from './routing.js';
import { analyseStructure, closestOnPolyline, distToPlot, pointInRing, type LocalWay } from './structure.js';
import type { LonLat, PoiCategory, SiteSource } from './types.js';
import { localFrame } from './geo.js';

/* ------------------------------------------------------------------ */
/* Ziele                                                              */
/* ------------------------------------------------------------------ */

/** unbenannte Ziele dieser Kategorien dichter als 80 m zählen als eine Anlage (wie poi.ts) */
const CLUSTER = new Set<PoiCategory>(['sport', 'playground', 'carsharing']);

function shortHash(s: string): string {
  return crypto.createHash('sha1').update(s).digest('base64url').slice(0, 10);
}

const detailOf = (cat: PoiCategory, t: Record<string, string>): string | undefined => {
  if (cat === 'bus' || cat === 'tram' || cat === 'rail') return t.route_ref || t.lines || undefined;
  if (cat === 'doctor') return t['healthcare:speciality'] || undefined;
  if (cat === 'kita' || cat === 'primary_school' || cat === 'secondary_school') return t.operator || undefined;
  return undefined;
};

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Ziele im Ausschnitt aus den OSM-Objekten (Format von osmElementsAround) mit denselben Regeln wie die Standortanalyse:
 * classifyPoi / classifyArea, Mindestgröße der Grünflächen, doppelt erfasste Haltestellen und Anlagen zusammengefasst.
 * Id stabil über Neuaufbauten der Datei: Hash aus Kategorie, Lage (1e-5°) und Name.
 */
export function mapPoisFrom(elements: OsmElement[], origin: LonLat, plot: XY[], radius = SITE_MAP_RADIUS): MapPoi[] {
  const f = localFrame(origin);
  type P = MapPoi & { lonlat: LonLat };
  const out: P[] = [];
  const push = (cat: PoiCategory, lonlat: LonLat, local: XY, t: Record<string, string>, extra: Partial<MapPoi> = {}) => {
    if (Math.hypot(local.x, local.y) > radius) return;
    const p: P = {
      id: '',
      category: cat,
      group: CATEGORY_GROUP[cat],
      at: [r1(local.x), r1(local.y)],
      air: Math.round(distToPlot(local, plot)),
      lonlat,
      ...(t.name ? { name: t.name } : {}),
      ...extra,
    };
    const d = detailOf(cat, t);
    if (d && !p.detail) p.detail = d;
    out.push(p);
  };
  for (const el of elements) {
    const t = el.tags ?? {};
    if (el.type === 'node' && el.lon !== undefined && el.lat !== undefined) {
      const cat = classifyPoi(t);
      if (cat) push(cat, [el.lon, el.lat], f.to([el.lon, el.lat]), t);
      continue;
    }
    const cat = classifyArea(t);
    if (!cat) continue;
    if (el.type === 'way' && t.waterway === 'river' && el.geometry) {
      const line = el.geometry.map((g) => f.to([g.lon, g.lat]));
      const c = closestOnPolyline({ x: 0, y: 0 }, line);
      push('water', f.from(c), c, t, { detail: 'Fluss' });
      continue;
    }
    const geoms = el.type === 'way' && el.geometry ? [el.geometry] : (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry!);
    const rings = geoms.filter((g) => g.length >= 4).map((g) => g.map((q) => f.to([q.lon, q.lat])));
    if (!rings.length) continue;
    let area = 0;
    for (const r of rings) {
      let a = 0;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j]!.x + r[i]!.x) * (r[j]!.y - r[i]!.y);
      area += Math.abs(a / 2);
    }
    const areaHa = area / 10_000;
    if (areaHa < (MIN_GREEN_HA[cat] ?? 0)) continue;
    // Pin am Rand der Fläche, der dem Grundstück am nächsten liegt; Luftlinie 0, wenn das Grundstück in der Fläche liegt
    let best = { x: rings[0]![0]!.x, y: rings[0]![0]!.y, d: Infinity };
    let containsPlot = false;
    for (const r of rings) {
      if (pointInRing({ x: 0, y: 0 }, r)) containsPlot = true;
      const c = closestOnPolyline({ x: 0, y: 0 }, r, true);
      if (c.d < best.d) best = c;
    }
    push(cat, f.from(best), best, t, { areaHa: Math.round(areaHa * 10) / 10 });
    if (containsPlot) out[out.length - 1]!.air = 0;
  }
  // doppelt erfasste Ziele zusammenfassen (nächstes behalten)
  out.sort((a, b) => a.air - b.air);
  const unique: P[] = [];
  for (const p of out) {
    const dup = unique.some((u) => {
      if (u.category !== p.category) return false;
      const d = Math.hypot(u.at[0] - p.at[0], u.at[1] - p.at[1]);
      if ((p.category === 'bus' || p.category === 'tram' || p.category === 'rail') && p.name && u.name === p.name) return d < 400;
      return (!!u.name && u.name === p.name && d < 150) || (!p.name && CLUSTER.has(p.category) && d < 80);
    });
    if (!dup) unique.push(p);
  }
  const used = new Set<string>();
  return unique.map(({ lonlat, ...p }) => {
    let id = `p${shortHash(`${p.category}|${lonlat[0].toFixed(5)}|${lonlat[1].toFixed(5)}|${p.name ?? ''}`)}`;
    for (let k = 2; used.has(id); k++) id = `${id.replace(/~\d+$/, '')}~${k}`;
    used.add(id);
    return { ...p, id };
  });
}

/* ------------------------------------------------------------------ */
/* Grundlagen und Kennzahlen                                          */
/* ------------------------------------------------------------------ */

const roundTo = (v: number, step: number) => Math.round(v / step) * step;

function flatRounded(pts: XY[], step: number): Flat {
  const out: Flat = [];
  let px = NaN, py = NaN;
  for (const p of pts) {
    const x = Math.round(roundTo(p.x, step) * 10) / 10, y = Math.round(roundTo(p.y, step) * 10) / 10;
    if (x === px && y === py) continue;
    out.push(x, y);
    px = x;
    py = y;
  }
  return out;
}

function areaOf(ring: XY[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]!.x + ring[i]!.x) * (ring[j]!.y - ring[i]!.y);
  return Math.abs(a / 2);
}

const openRing = <T extends [number, number] | XY>(r: T[]): T[] => {
  if (r.length < 2) return r;
  const a = r[0]!, b = r[r.length - 1]!;
  const same = Array.isArray(a) ? a[0] === (b as [number, number])[0] && a[1] === (b as [number, number])[1] : (a as XY).x === (b as XY).x && (a as XY).y === (b as XY).y;
  return same ? r.slice(0, -1) : r;
};

/** irgendein Punkt im Kreis (Rechteck-Vorprüfung genügt für die Auswahl) */
function touchesCircle(pts: XY[], R: number): boolean {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const cx = Math.max(x0, Math.min(0, x1)), cy = Math.max(y0, Math.min(0, y1));
  return cx * cx + cy * cy <= R * R;
}

/** Anteile im Umkreis 500 m: Gebäudegrundfläche je Nutzung (Schwerpunkt im Kreis), Grünfläche (10-m-Raster) */
export function layerStats(buildings: { ring: XY[]; use: BuildingUse; holes?: XY[][] }[], green: XY[][], greenHoles: XY[][] = []): LayerStats {
  const R = 500;
  const sums: Record<BuildingUse, number> = { residential: 0, mixed: 0, commercial: 0, public: 0, other: 0 };
  let total = 0;
  for (const b of buildings) {
    let cx = 0, cy = 0;
    for (const p of b.ring) {
      cx += p.x;
      cy += p.y;
    }
    cx /= b.ring.length;
    cy /= b.ring.length;
    if (cx * cx + cy * cy > R * R) continue;
    // Grundfläche ohne Innenhöfe
    const a = Math.max(0, areaOf(b.ring) - (b.holes ?? []).reduce((s, h) => s + areaOf(h), 0));
    sums[b.use] += a;
    total += a;
  }
  const useShare500 = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, total ? Math.round((v / total) * 100) / 100 : 0])) as Record<BuildingUse, number>;
  const boxOf = (r: XY[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of r) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    return { r, x0, y0, x1, y1 };
  };
  // Lichtungen und bebaute Inseln in Grünflächen zählen nicht als Grün
  const holeBoxes = greenHoles.map(boxOf).filter((b) => b.x1 >= -R && b.x0 <= R && b.y1 >= -R && b.y0 <= R);
  const boxes = green
    .map((r) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of r) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
      return { r, x0, y0, x1, y1 };
    })
    .filter((b) => b.x1 >= -R && b.x0 <= R && b.y1 >= -R && b.y0 <= R);
  let cells = 0, hit = 0;
  for (let x = -R + 5; x < R; x += 10)
    for (let y = -R + 5; y < R; y += 10) {
      if (x * x + y * y > R * R) continue;
      cells++;
      const p = { x, y };
      const inBox = (b: { r: XY[]; x0: number; y0: number; x1: number; y1: number }) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && pointInRing(p, b.r);
      if (boxes.some(inBox) && !holeBoxes.some(inBox)) hit++;
    }
  return { useShare500, greenShare500: cells ? Math.round((hit / cells) * 100) / 100 : 0 };
}

const formatDe = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
};

/* ------------------------------------------------------------------ */
/* Berechnung (rein)                                                  */
/* ------------------------------------------------------------------ */

export interface SiteMapInput {
  origin: LonLat;
  /** Grundstück (Länge/Breite, offener oder geschlossener Ring) */
  plot: LonLat[];
  raw: RawPlanFeatures;
  /** Objekte der eigenen OSM-Datei (osmElementsAround) */
  elements: OsmElement[];
  /** Haltestellen aus dem Fahrplan (gtfsMapStops); ersetzt die OSM-Haltestellen, wenn im Umkreis welche liegen */
  transit?: GtfsMapStop[] | null;
  radius?: number;
}

const tick = () => new Promise<void>((ok) => setImmediate(ok));

/** OSM-Name behalten, wenn er zur Fahrplan-Station passt (lesbarer als die Kürzel im Fahrplan): so weit darf er weg liegen (m) */
const OSM_NAME_M = 200;

/** Fahrplanname ohne Ortsvorsatz („Dresden Bf Neustadt (Hansastr)“ → „Bf Neustadt (Hansastr)“), wenn der Rest lesbar bleibt */
function gtfsStopName(name: string | undefined, place: string | undefined): string | undefined {
  if (!name) return undefined;
  if (place && name.startsWith(`${place} `) && name.length > place.length + 3) return name.slice(place.length + 1);
  return name.replace(/^[^,]{2,30},\s+/, '');
}

/**
 * Haltestellen im Plan aus dem Fahrplan statt aus OSM (Nutzer 17.12.2026): OSM führt auch Halte, die nur bei Umleitungen bedient
 * werden, und liegt mit Punkten oft daneben; der Klick zeigte dann die Abfahrten einer anderen Station. Mit Fahrplan: Lage und
 * Linien aus dem Fahrplan, Name aus OSM, wenn ein gleichnamiger OSM-Halt in der Nähe liegt. Ohne Fahrplan im Umkreis
 * (Datei fehlt, Gebiet nicht abgedeckt) bleiben die OSM-Haltestellen.
 */
export function withTransitStops(pois: MapPoi[], transit: GtfsMapStop[] | null | undefined, to: (p: [number, number]) => XY, plot: XY[], R: number): MapPoi[] {
  if (!transit?.length) return pois;
  const isStop = (p: MapPoi) => p.category === 'bus' || p.category === 'tram' || p.category === 'rail';
  const osmStops = pois.filter(isStop);
  const local = transit.map((s) => ({ s, xy: to([s.lon, s.lat]) })).filter((x) => Math.hypot(x.xy.x, x.xy.y) <= R);
  if (!local.length) return pois;
  // häufigster erster Namensteil = Ort („Dresden“), um ihn aus den Fahrplannamen zu kürzen
  const firstWords = new Map<string, number>();
  for (const { s } of local) {
    const w = s.name?.split(' ')[0];
    if (w && w.length > 2) firstWords.set(w, (firstWords.get(w) ?? 0) + 1);
  }
  const place = [...firstWords.entries()].sort((a, b) => b[1] - a[1])[0];
  const placeName = place && place[1] >= local.length / 2 ? place[0] : undefined;
  const used = new Set<string>();
  const stops: MapPoi[] = local.map(({ s, xy }) => {
    const mode = s.modes[0]!;
    const category: 'rail' | 'tram' | 'bus' = s.modes.some((m) => m === 'rail' || m === 'subway') ? 'rail' : s.modes.includes('tram') ? 'tram' : 'bus';
    const lineMode = category === 'rail' ? (s.lines.rail?.length ? 'rail' : 'subway') : category === 'tram' ? 'tram' : mode;
    const lines = s.lines[lineMode] ?? [];
    const osm = osmStops
      .map((p) => ({ p, d: Math.hypot(p.at[0] - xy.x, p.at[1] - xy.y) }))
      .filter((x) => x.d <= OSM_NAME_M && nameScore(x.p.name, s.name) >= 0.5)
      .sort((a, b) => a.d - b.d)[0];
    const name = osm?.p.name ?? gtfsStopName(s.name, placeName);
    let id = `g${shortHash(`${s.lon.toFixed(5)}|${s.lat.toFixed(5)}|${s.name ?? ''}`)}`;
    for (let k = 2; used.has(id); k++) id = `${id.replace(/~\d+$/, '')}~${k}`;
    used.add(id);
    return {
      id,
      category,
      group: CATEGORY_GROUP[category],
      ...(name ? { name } : {}),
      ...(lines.length ? { detail: lines.join(', '), lines } : {}),
      at: [Math.round(xy.x * 10) / 10, Math.round(xy.y * 10) / 10],
      air: Math.round(distToPlot(xy, plot)),
    };
  });
  return [...pois.filter((p) => !isStop(p)), ...stops].sort((a, b) => a.air - b.air);
}

/**
 * 2D-Analyseplan rechnen. `pause` wird zwischen den Rechenschritten abgewartet (Standard: ein Durchlauf der Ereignisschleife),
 * damit der API-Prozess während der ~1–2 s weiter Anfragen beantwortet. `timings` erhält die Dauer je Schritt (ms).
 */
export async function computeSiteMap(input: SiteMapInput, pause: () => Promise<void> = tick, timings?: Record<string, number>): Promise<SiteMap> {
  const R = input.radius ?? SITE_MAP_RADIUS;
  const f = localFrame(input.origin);
  const to = (p: [number, number]) => f.to(p);
  let t0 = performance.now();
  const lap = (k: string) => {
    const t = performance.now();
    if (timings) timings[k] = Math.round(t - t0);
    t0 = t;
  };
  const plot = openRing(input.plot.map(to));
  const raw = input.raw;

  // Grundlagen in lokale Meter
  const buildings: SiteMapBase['buildings'] = [];
  const bLocal: { ring: XY[]; use: BuildingUse; holes?: XY[][] }[] = [];
  for (const b of raw.buildings) {
    const ring = openRing(b.ring.map(to));
    if (ring.length < 3 || areaOf(ring) < 12 || !touchesCircle(ring, R)) continue;
    const holesL = (b.holes ?? []).map((h) => openRing(h.map(to))).filter((h) => h.length >= 3);
    bLocal.push({ ring, use: b.use, ...(holesL.length ? { holes: holesL } : {}) });
    const flat = flatRounded(ring, 0.5);
    if (flat.length < 6) continue;
    const holes = holesL.map((h) => flatRounded(h, 0.5)).filter((h) => h.length >= 6);
    buildings.push({ ring: flat, use: b.use, ...(b.levels ? { levels: b.levels } : {}), ...(holes.length ? { holes } : {}) });
  }
  const ways: LocalWay[] = raw.ways.map((w) => ({ id: w.id, pts: w.pts.map(to), cls: w.cls, ...(w.name ? { name: w.name } : {}), ...(w.bridge ? { bridge: true } : {}), ...(w.tunnel ? { tunnel: true } : {}) }));
  const streets: SiteMapBase['streets'] = ways
    .filter((w) => w.pts.length >= 2 && touchesCircle(w.pts, R))
    .map((w) => ({ pts: toFlat(simplifyLine(w.pts, 0.3)), cls: w.cls, ...(w.name ? { name: w.name } : {}), ...(w.bridge ? { bridge: true } : {}), ...(w.tunnel ? { tunnel: true } : {}) }));
  const railL = raw.rail.map((r) => ({ ...r, pts: r.pts.map(to) }));
  const localHoles = (hs: LonLat[][] | undefined) => (hs ?? []).map((h) => openRing(h.map(to))).filter((h) => h.length >= 3);
  // Wasserflächen mit ihren Löchern (Inseln) zusammen halten – `water` wird gefiltert, die Indizes ändern sich
  const waterWithHoles = raw.water.map((r, i) => ({ ring: openRing(r.map(to)), holes: localHoles(raw.waterHoles?.[i]) })).filter((w) => w.ring.length >= 3);
  const waterL = waterWithHoles.map((w) => w.ring);
  const greenL = raw.green.map((g) => ({ ...g, ring: openRing(g.ring.map(to)), holes: localHoles(g.holes) })).filter((g) => g.ring.length >= 3);
  /** Ring bzw. Loch für die Antwort: auf 1 m vereinfacht, offen */
  const ringFlat = (r: XY[]) => toFlat(simplifyLine([...r, r[0]!], 1).slice(0, -1));
  const waterLinesL = raw.waterLines.map((w) => ({ ...w, pts: w.pts.map(to) }));
  const trees: Flat = [];
  for (const t of raw.trees) {
    const p = to(t);
    if (p.x * p.x + p.y * p.y <= R * R) trees.push(roundTo(p.x, 0.5), roundTo(p.y, 0.5));
  }
  const base: SiteMapBase = {
    origin: input.origin,
    radius: R,
    plot: toFlat(plot),
    buildings,
    streets,
    rail: railL.filter((r) => r.pts.length >= 2 && touchesCircle(r.pts, R)).map((r) => ({ pts: toFlat(simplifyLine(r.pts, 0.5)), kind: r.kind, ...(r.ref ? { ref: r.ref } : {}) })),
    water: [],
    waterLines: waterLinesL.filter((w) => w.pts.length >= 2 && touchesCircle(w.pts, R)).map((w) => ({ pts: toFlat(simplifyLine(w.pts, 1)), width: w.width, kind: w.kind })),
    green: greenL.filter((g) => touchesCircle(g.ring, R)).map((g) => {
      const holes = g.holes.map(ringFlat).filter((h) => h.length >= 6);
      return { ring: ringFlat(g.ring), kind: g.kind, ...(g.name ? { name: g.name } : {}), ...(holes.length ? { holes } : {}) };
    }),
    trees,
    contours: [],
  };
  for (const w of waterWithHoles) {
    if (!touchesCircle(w.ring, R)) continue;
    const holes = w.holes.map(ringFlat).filter((h) => h.length >= 6);
    if (holes.length) (base.waterHoles ??= {})[base.water.length] = holes;
    base.water.push(ringFlat(w.ring));
  }
  lap('base');

  const pois = withTransitStops(mapPoisFrom(input.elements, input.origin, plot, R), input.transit, to, plot, R);
  lap('pois');
  await pause();

  // Erreichbarkeit zu Fuß und mit dem Rad
  const islands = waterWithHoles.flatMap((w) => w.holes);
  const water: WaterInput = { areas: waterL, ...(islands.length ? { holes: islands } : {}), lines: waterLinesL.map((w) => ({ pts: w.pts, width: w.width })) };
  const reach = {} as SiteMap['reach'];
  let walkField: ReachField | null = null;
  for (const mode of ['walk', 'bike'] as TravelMode[]) {
    const g = buildGraph(raw.ways, mode, to);
    const r = computeReach(mode, { ways: raw.ways, to, plot, pois, water, radius: R }, g);
    reach[mode] = r.reach;
    if (mode === 'walk') walkField = r.field;
    lap(mode);
    await pause();
  }

  // Flussnamen: aus den Zielen der Kategorie Gewässer (Fluss), wenn eines an der Linie liegt
  const rivers = pois.filter((p) => p.category === 'water' && p.detail === 'Fluss' && p.name);
  const namedLines = waterLinesL.map((w) => {
    const hit = rivers.find((p) => closestOnPolyline({ x: p.at[0], y: p.at[1] }, w.pts).d < 40);
    return hit ? { ...w, name: hit.name } : w;
  });
  const wf = walkField;
  const structure = analyseStructure({
    radius: R,
    plot,
    ways,
    rail: railL,
    ...(raw.routes?.length ? { routes: raw.routes } : {}),
    water: waterL,
    waterLines: namedLines,
    green: greenL,
    pois,
    ...(wf ? { walkCost: (x: number, y: number) => costAt(wf, x, y) } : {}),
  });
  // ohne Linien-Import der Plan-Datei fehlen Buslinien und Liniennummern – das soll der Plan sagen können
  structure.transit.routeData = !!raw.routes;
  lap('structure');

  const layers = layerStats(bLocal, greenL.map((g) => g.ring), greenL.flatMap((g) => g.holes));
  lap('layers');
  const source: SiteSource = { ...OSM_SOURCE, ...(raw.osmDate ? { stand: formatDe(raw.osmDate) } : {}) };
  return { revision: SITE_MAP_REVISION, computedAt: nowIso(), base, pois, reach, structure, layers, sources: [source] };
}

/* ------------------------------------------------------------------ */
/* Hintergrundlauf, Speicher                                          */
/* ------------------------------------------------------------------ */

export interface SiteMapDeps {
  /** Plan-Grundlagen im Rechteck (Halbkante radiusM); null ohne Plan-Datei */
  planFeatures(center: LonLat, radiusM: number): RawPlanFeatures | null;
  /** Ziele aus der eigenen OSM-Datei; null ohne Datei */
  osmElements(center: LonLat, radiusM: number): { elements: OsmElement[] } | null;
  /**
   * Stand der Grundlagen (Aufbauzeit beider Dateien und Linien-Import). Ein gespeicherter Plan mit anderem Stand gilt als
   * veraltet und wird beim nächsten Abruf neu gerechnet (wöchentlicher Neuaufbau, Nachbau mit Linien). null = keine Datei –
   * dann bleibt der gespeicherte Plan gültig (eine fehlende Datei soll vorhandene Pläne nicht verstecken).
   */
  stamp?(): string | null;
  /** Haltestellen aus dem Fahrplan (gtfsMapStops); null ohne Fahrplandatei */
  transitStops?(center: LonLat, radiusM: number): GtfsMapStop[] | null;
}

let depsOverride: SiteMapDeps | undefined;
/** Nur für Tests: Grundlagen aus Fixtures statt Dateien */
export function setSiteMapDepsOverride(d: SiteMapDeps | undefined): void {
  depsOverride = d;
}

function depsFor(ctx: Ctx): SiteMapDeps {
  if (depsOverride) return depsOverride;
  const planFile = planDbPath(ctx.cfg);
  const osmFile = osmDbPath(ctx.cfg);
  const gtfsFile = gtfsDbPath(ctx.cfg);
  return {
    planFeatures: (c, r) => planFeaturesAround(planFile, c, r),
    osmElements: (c, r) => osmElementsAround(osmFile, c, r),
    transitStops: (c, r) => gtfsMapStops(gtfsFile, c, r),
    stamp: () => fileStamp(planFile, osmFile, gtfsFile),
  };
}

/** Stand der Plan-, OSM- und Fahrplandatei: Aufbauzeit (meta.builtAt) und Linien-Import (meta.routes); null ohne Plan-Datei */
export function fileStamp(planFile: string, osmFile: string, gtfsFile?: string): string | null {
  const plan = openPlanDb(planFile);
  if (!plan) return null;
  const osm = openOsmDb(osmFile);
  const gtfs = gtfsFile ? gtfsInfo(gtfsFile) : null;
  return `${plan.meta.builtAt ?? ''}|${plan.meta.routes ?? ''}|${osm?.meta.builtAt ?? ''}${gtfs ? `|${gtfs.builtAt}` : ''}`;
}

/** aktueller Stand der Grundlagen für dieses Projekt (Tests: aus der Ersatzquelle) */
export function siteMapDataStamp(ctx: Ctx): string | null {
  return depsFor(ctx).stamp?.() ?? null;
}

interface ProjectRow {
  id: string;
  context_bounds: string;
  property: string | null;
}

/** woher das Grundstück stammt */
export type PlotSource = 'site-boundary' | 'generative-zone' | 'parcel';

export interface SitePlot {
  /** Ring (Länge/Breite) ohne Wiederholung des ersten Punkts */
  plot: LonLat[];
  /** Bezugspunkt des Plans: Schwerpunkt der Eckpunkte */
  origin: LonLat;
  hash: string;
  source: PlotSource;
}

const r7 = (v: number) => Math.round(v * 1e7) / 1e7;

function withOrigin(ring: LonLat[], source: PlotSource): SitePlot | null {
  const plot = openRing(ring.map((q) => [r7(q[0]), r7(q[1])] as LonLat));
  if (plot.length < 3) return null;
  const origin: LonLat = [r7(plot.reduce((s, q) => s + q[0], 0) / plot.length), r7(plot.reduce((s, q) => s + q[1], 0) / plot.length)];
  return { plot, origin, source, hash: shortHash(JSON.stringify({ plot, origin })) };
}

/** Flurstück der Projektanlage (projects.property) als Grundstück; null ohne Flurstück */
export function plotOf(p: Pick<ProjectRow, 'property'>): SitePlot | null {
  const ring = outerRing((fromJson<{ geometry?: unknown } | null>(p.property, null))?.geometry ?? fromJson<unknown>(p.property, null));
  if (!ring || ring.length < 3) return null;
  return withOrigin(ring.map((q) => [q[0], q[1]] as LonLat), 'parcel');
}

type Obj = { type?: unknown; footprint?: { type?: unknown; polygon?: unknown }; transformation?: { position?: { x?: number; y?: number }; rotation?: number }; properties?: { type?: unknown; isVisible?: unknown } };

/**
 * Grundstück aus den Objekten eines Szenarios wie Statistik und Generator (statistics.ts): sichtbare Grundstücksgrenzen
 * (site-boundary), ohne sie die generativen Zonen. Mehrere Flächen: die größte (der Plan kennt einen Ring). Projekt-Koordinaten
 * (x Ost, y Nord, Drehung in Grad gegen den Uhrzeigersinn) über den Bezugspunkt des Szenarios nach Länge/Breite.
 */
export function plotFromObjects(objects: unknown[], ref: LonLat): SitePlot | null {
  const zones = (Array.isArray(objects) ? objects : []).filter((o): o is Obj => {
    const z = o as Obj;
    return !!z && z.type === 'zone' && z.properties?.isVisible !== false && z.footprint?.type === 'polygon' && Array.isArray(z.footprint.polygon) && z.footprint.polygon.length >= 3;
  });
  for (const source of ['site-boundary', 'generative-zone'] as const) {
    let best: { ring: XY[]; area: number } | null = null;
    for (const z of zones) {
      if (z.properties?.type !== source) continue;
      const rot = ((z.transformation?.rotation ?? 0) * Math.PI) / 180;
      const px = z.transformation?.position?.x ?? 0, py = z.transformation?.position?.y ?? 0;
      const ring = (z.footprint!.polygon as { x?: unknown; y?: unknown }[])
        .filter((q) => q && Number.isFinite(q.x) && Number.isFinite(q.y))
        .map((q) => {
          const x = q.x as number, y = q.y as number;
          return { x: x * Math.cos(rot) - y * Math.sin(rot) + px, y: x * Math.sin(rot) + y * Math.cos(rot) + py };
        });
      if (ring.length < 3) continue;
      const area = areaOf(ring);
      if (area > 1 && (!best || area > best.area)) best = { ring, area };
    }
    if (best) return withOrigin(best.ring.map((q) => fromLocal(q, ref)), source);
  }
  return null;
}

function projectRow(ctx: Ctx, projectId: string): ProjectRow | undefined {
  return ctx.db.prepare('SELECT id, context_bounds, property FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as ProjectRow | undefined;
}

/**
 * Grundstück des Plans: Grundstücksgrenze des geöffneten Szenarios (`scenarioId`, sonst des zuletzt bearbeiteten), ohne sie
 * dessen generative Zonen, zuletzt das Flurstück der Projektanlage. null = kein Grundstück.
 */
export function resolvePlot(ctx: Ctx, projectId: string, scenarioId?: string | null): SitePlot | null {
  const p = projectRow(ctx, projectId);
  if (!p) return null;
  type Ev = { plotra_objects: string; reference_point: string };
  const ev = ((scenarioId && ctx.db.prepare('SELECT plotra_objects, reference_point FROM evaluations WHERE id = ? AND project_id = ?').get(scenarioId, projectId)) ||
    ctx.db.prepare('SELECT plotra_objects, reference_point FROM evaluations WHERE project_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT 1').get(projectId)) as Ev | undefined;
  if (ev) {
    const ref = fromJson<LonLat | null>(ev.reference_point, null);
    if (ref && Number.isFinite(ref[0]) && Number.isFinite(ref[1])) {
      const fromScenario = plotFromObjects(fromJson<unknown[]>(ev.plotra_objects, []), ref);
      if (fromScenario) return fromScenario;
    }
  }
  return plotOf(p);
}

/** Szenario-Objekte gespeichert: hat sich das Grundstück geändert (anderer Ring)? Für die Meldung an offene Standort-Pläne */
export function plotChanged(before: unknown[], after: unknown[], ref: LonLat): boolean {
  return plotFromObjects(before, ref)?.hash !== plotFromObjects(after, ref)?.hash;
}

/** gespeicherte Pläne je Projekt (verschiedene Grundstücke, z. B. Varianten mit eigener Grenze) */
const KEEP_PER_PROJECT = 4;

const jobs = new Map<string, Promise<void>>();
/** letzter Grund, warum kein Plan entstand (je Projekt und Grundstück, mit Zeit) */
const unavailable = new Map<string, { reason: 'no-plan-data' | 'no-plot' | 'error'; at: number }>();
/** so lange gilt ein „nicht verfügbar“, bevor der nächste Abruf es erneut versucht (ms) */
export const RETRY_UNAVAILABLE_MS = 10 * 60 * 1000;

const jobKey = (projectId: string, hash: string) => `${projectId}|${hash}`;

/** läuft ein Lauf für dieses Grundstück (ohne Grundstück: irgendeiner im Projekt)? */
export function siteMapRunning(projectId: string, plot?: SitePlot | null): boolean {
  if (plot) return jobs.has(jobKey(projectId, plot.hash));
  for (const k of jobs.keys()) if (k.startsWith(`${projectId}|`)) return true;
  return false;
}

export interface StoredSiteMap {
  /** SiteMap als JSON-Text (nicht geparst – die Antwort wird daraus zusammengesetzt) */
  data: string;
  updatedAt: string;
  /** passt zur aktuellen Revision und zum Grundstück */
  current: boolean;
  /** Grundstück, zu dem der Plan gerechnet wurde (≠ angefragtes: Rückfall auf den zuletzt gerechneten Plan des Projekts) */
  plotHash: string;
  /** Bezugspunkt des gespeicherten Plans (Rahmen der Änderungen in der Antwort) */
  origin: LonLat | null;
}

/** base.origin aus dem gespeicherten JSON, ohne den ganzen Plan zu parsen (JSON.stringify schreibt base.origin zuerst) */
function originOf(data: string): LonLat | null {
  const m = /"base":\{"origin":\[(-?[\d.eE+-]+),(-?[\d.eE+-]+)\]/.exec(data.slice(0, 400));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * gespeicherter Plan derselben Revision: der zum Grundstück (current), sonst der zuletzt gerechnete des Projekts (bleibt
 * sichtbar, während neu gerechnet wird).
 */
export function storedSiteMap(ctx: Ctx, projectId: string, plot: SitePlot | null): StoredSiteMap | null {
  type Row = { data: string; updated_at: string; data_stamp: string | null; plot_hash?: string };
  const own = plot && (ctx.db.prepare('SELECT data, updated_at, data_stamp FROM site_map WHERE project_id = ? AND plot_hash = ? AND revision = ?').get(projectId, plot.hash, SITE_MAP_REVISION) as Row | undefined);
  if (own) {
    // nach einem Neuaufbau der Grundlagen (anderer Stand) veraltet: bleibt sichtbar, bis der neue Lauf fertig ist
    const stamp = siteMapDataStamp(ctx);
    const current = stamp === null || own.data_stamp === stamp;
    return { data: own.data, updatedAt: own.updated_at, current, plotHash: plot.hash, origin: originOf(own.data) ?? plot.origin };
  }
  const last = ctx.db.prepare('SELECT data, updated_at, plot_hash FROM site_map WHERE project_id = ? AND revision = ? ORDER BY updated_at DESC LIMIT 1').get(projectId, SITE_MAP_REVISION) as Row | undefined;
  return last ? { data: last.data, updatedAt: last.updated_at, current: false, plotHash: last.plot_hash ?? '', origin: originOf(last.data) } : null;
}

/** Grund für „nicht verfügbar“, solange er gilt; sonst null */
export function siteMapUnavailable(projectId: string, plot: SitePlot | null): 'no-plan-data' | 'no-plot' | 'error' | null {
  if (!plot) return 'no-plot';
  const u = unavailable.get(jobKey(projectId, plot.hash));
  if (!u || Date.now() - u.at > RETRY_UNAVAILABLE_MS) return null;
  return u.reason;
}

/**
 * Lauf für ein Grundstück anstoßen bzw. laufenden zurückgeben (Grundstück: resolvePlot). `force`: auch bei passendem
 * gespeichertem Plan neu rechnen. Meldet das Ende (auch „nicht verfügbar“) über 'siteMapUpdated'.
 */
export function startSiteMap(ctx: Ctx, projectId: string, force = false, plotIn?: SitePlot | null): Promise<void> {
  const plot = plotIn === undefined ? resolvePlot(ctx, projectId) : plotIn;
  if (!plot || !projectRow(ctx, projectId)) return Promise.resolve();
  const key = jobKey(projectId, plot.hash);
  const running = jobs.get(key);
  if (running) return running;
  if (!force && storedSiteMap(ctx, projectId, plot)?.current) return Promise.resolve();
  if (force) unavailable.delete(key);
  const deps = depsFor(ctx);
  const job = (async () => {
    await tick();
    // Stand vor dem Lesen festhalten: wird die Datei während des Laufs getauscht, gilt der Plan danach als veraltet
    const stamp = deps.stamp?.() ?? null;
    const t0 = performance.now();
    const raw = deps.planFeatures(plot.origin, SITE_MAP_RADIUS + 100);
    if (!raw) {
      unavailable.set(key, { reason: 'no-plan-data', at: Date.now() });
      return;
    }
    const elements = deps.osmElements(plot.origin, SITE_MAP_RADIUS)?.elements ?? [];
    // Lesezeit beider Dateien mit protokollieren (auf dem Server der größte Posten neben dem Rechnen)
    const timings: Record<string, number> = { read: Math.round(performance.now() - t0) };
    const t = performance.now();
    const transit = deps.transitStops?.(plot.origin, SITE_MAP_RADIUS + 50) ?? null;
    const map = await computeSiteMap({ origin: plot.origin, plot: plot.plot, raw, elements, transit }, tick, timings);
    console.log(`[api] site map ${projectId} (${plot.source}): ${Math.round(performance.now() - t0)} ms gesamt, Rechnen ${Math.round(performance.now() - t)} ms`, JSON.stringify(timings));
    if (!ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return;
    ctx.db.transaction(() => {
      ctx.db
        .prepare('INSERT INTO site_map (project_id, plot_hash, revision, data, updated_at, data_stamp) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, plot_hash) DO UPDATE SET revision = excluded.revision, data = excluded.data, updated_at = excluded.updated_at, data_stamp = excluded.data_stamp')
        .run(projectId, plot.hash, SITE_MAP_REVISION, JSON.stringify(map), nowIso(), stamp);
      // ältere Grundstücke und Revisionen aufräumen
      ctx.db
        .prepare('DELETE FROM site_map WHERE project_id = ? AND (revision != ? OR plot_hash NOT IN (SELECT plot_hash FROM site_map WHERE project_id = ? AND revision = ? ORDER BY updated_at DESC LIMIT ?))')
        .run(projectId, SITE_MAP_REVISION, projectId, SITE_MAP_REVISION, KEEP_PER_PROJECT);
    })();
    unavailable.delete(key);
  })()
    .catch((e) => {
      console.warn('[api] site map failed', (e as Error).message);
      unavailable.set(key, { reason: 'error', at: Date.now() });
    })
    .finally(() => {
      jobs.delete(key);
      ctx.rt.toProject(projectId, 'siteMapUpdated', projectId);
    });
  jobs.set(key, job);
  return job;
}

/* ---------------- Änderungen des Nutzers ---------------- */

/**
 * Skizzen und verschobene Elemente sind lokale Meter um den Bezugspunkt des Plans, in dem sie gezeichnet wurden. Der Bezugspunkt
 * folgt dem Grundstück (andere Grenze, anderes Szenario) – gespeichert wird er deshalb mit (`origin`), und beim Lesen werden die
 * Punkte in den Rahmen des angefragten Plans umgerechnet, damit sie am selben Ort der Stadt bleiben.
 */
function reframe(pts: Flat, from: LonLat, to: LonLat): Flat {
  const a = localFrame(from), b = localFrame(to);
  const out: Flat = new Array(pts.length);
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const q = b.to(a.from({ x: pts[i]!, y: pts[i + 1]! }));
    out[i] = Math.round(q.x * 10) / 10;
    out[i + 1] = Math.round(q.y * 10) / 10;
  }
  return out;
}

export function reframeEdits(e: SiteMapEdits, from: LonLat, to: LonLat): SiteMapEdits {
  if (Math.abs(from[0] - to[0]) < 1e-9 && Math.abs(from[1] - to[1]) < 1e-9) return e;
  return {
    ...e,
    moved: Object.fromEntries(Object.entries(e.moved).map(([k, v]) => [k, reframe(v, from, to)])),
    sketches: e.sketches.map((s) => ({ ...s, pts: reframe(s.pts, from, to) })),
  };
}

/** gespeicherte Fassungen der Änderungen je Projekt (Basis für das Zusammenführen; ein Bearbeiter liegt selten weiter zurück) */
export const EDITS_LOG_KEEP = 50;

type StoredEdits = Partial<SiteMapEdits> & { origin?: LonLat };

/** Änderungen aus einer gespeicherten Zeile im Rahmen von `origin` (Zeilen ohne Bezugspunkt: Flurstück der Projektanlage) */
function editsFrom(ctx: Ctx, projectId: string, data: string, origin?: LonLat | null): SiteMapEdits {
  const { origin: stored, ...rest } = fromJson<StoredEdits>(data, {});
  let edits: SiteMapEdits = { ...EMPTY_EDITS, ...rest };
  const from = stored ?? (() => {
    const p = projectRow(ctx, projectId);
    return (p && plotOf(p)?.origin) ?? null;
  })();
  if (origin && from) edits = reframeEdits(edits, from, origin);
  return edits;
}

/**
 * Änderungen im Rahmen von `origin` (Bezugspunkt des Plans, den der Browser zeigt). Ältere Zeilen ohne gespeicherten Bezugspunkt
 * stammen aus der Zeit, als nur das Flurstück der Projektanlage zählte. `version` steigt mit jedem Speichern (0 = nie gespeichert).
 */
export function siteMapEdits(ctx: Ctx, projectId: string, origin?: LonLat | null): { edits: SiteMapEdits; updatedAt: string | null; version: number } {
  const row = ctx.db.prepare('SELECT data, updated_at, version FROM site_map_edits WHERE project_id = ?').get(projectId) as { data: string; updated_at: string; version: number } | undefined;
  if (!row) return { edits: EMPTY_EDITS, updatedAt: null, version: 0 };
  return { edits: editsFrom(ctx, projectId, row.data, origin), updatedAt: row.updated_at, version: row.version };
}

/** tiefe Gleichheit für JSON-Werte (Reihenfolge der Schlüssel egal) */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => same(v, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Drei-Wege-Zusammenführung je Element: `mine` entstand aus `base`, inzwischen hat ein anderer Bearbeiter `theirs` gespeichert.
 * Was `mine` gegenüber `base` geändert hat (neu, geändert, gelöscht – Skizzen und Verschiebungen je id, Ausblendungen je id,
 * Berichtsblätter als Ganzes), gewinnt; alles andere kommt aus `theirs`. So gehen gleichzeitige Skizzen zweier Bearbeiter nicht
 * verloren. Gleiches Element von beiden geändert: der zuletzt Speichernde gewinnt.
 */
export function mergeEdits(base: SiteMapEdits, theirs: SiteMapEdits, mine: SiteMapEdits): SiteMapEdits {
  const baseHidden = new Set(base.hidden), mineHidden = new Set(mine.hidden);
  const hidden = theirs.hidden.filter((id) => !(baseHidden.has(id) && !mineHidden.has(id)));
  for (const id of mine.hidden) if (!baseHidden.has(id) && !hidden.includes(id)) hidden.push(id);

  const moved: Record<string, Flat> = {};
  for (const k of new Set([...Object.keys(theirs.moved), ...Object.keys(mine.moved), ...Object.keys(base.moved)])) {
    const v = same(mine.moved[k], base.moved[k]) ? theirs.moved[k] : mine.moved[k];
    if (v) moved[k] = v;
  }

  const byId = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
  const bS = byId(base.sketches), mS = byId(mine.sketches), tS = byId(theirs.sketches);
  const pick = (id: string) => (same(mS.get(id), bS.get(id)) ? tS.get(id) : mS.get(id));
  const sketches: SiteMapEdits['sketches'] = [];
  const seen = new Set<string>();
  for (const s of [...theirs.sketches, ...mine.sketches]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const v = pick(s.id);
    if (v) sketches.push(v);
  }

  const report = same(mine.report, base.report) ? theirs.report : mine.report;
  return { hidden, moved, sketches, ...(report ? { report } : {}) };
}

/** Fassung `base` stammt nicht mehr aus dem Protokoll (zu alt) oder ist unbekannt – der Browser lädt den Stand neu */
export class EditsConflict extends Error {
  constructor(readonly current: { edits: SiteMapEdits; version: number }) {
    super('site map edits conflict');
  }
}

/**
 * Änderungen speichern; `origin` = Bezugspunkt des Plans, in dem sie entstanden. `base`: Fassung (version aus GET bzw. der
 * letzten PUT-Antwort), auf der `edits` beruhen. Hat inzwischen ein anderer gespeichert, werden beide Stände zusammengeführt
 * (mergeEdits) statt überschrieben. Ohne `base` (ältere Browser) gilt der gesendete Stand, wie bisher. Antwort: der gespeicherte
 * Stand im Rahmen von `origin` und seine Fassung. Wirft EditsConflict, wenn `base` nicht mehr bekannt ist.
 */
export function saveSiteMapEdits(
  ctx: Ctx,
  projectId: string,
  edits: SiteMapEdits,
  origin?: LonLat | null,
  base?: number | null,
): { edits: SiteMapEdits; version: number; merged: boolean } {
  return ctx.db.transaction(() => {
    const cur = ctx.db.prepare('SELECT data, version FROM site_map_edits WHERE project_id = ?').get(projectId) as { data: string; version: number } | undefined;
    const curVersion = cur?.version ?? 0;
    const curData = cur?.data ?? toJson(EMPTY_EDITS);
    let next = edits;
    let merged = false;
    if (base !== undefined && base !== null && base !== curVersion) {
      const baseRow = base < curVersion ? (ctx.db.prepare('SELECT data FROM site_map_edits_log WHERE project_id = ? AND version = ?').get(projectId, base) as { data: string } | undefined) : undefined;
      if (!baseRow) throw new EditsConflict({ edits: editsFrom(ctx, projectId, curData, origin), version: curVersion });
      next = mergeEdits(editsFrom(ctx, projectId, baseRow.data, origin), editsFrom(ctx, projectId, curData, origin), edits);
      merged = true;
    }
    const version = curVersion + 1;
    const data = toJson(origin ? { ...next, origin } : next);
    // Protokoll: auch den bisherigen Stand festhalten (Zeilen von vor der Fassungszählung, erstes Speichern)
    const log = ctx.db.prepare('INSERT OR IGNORE INTO site_map_edits_log (project_id, version, data) VALUES (?, ?, ?)');
    log.run(projectId, curVersion, curData);
    log.run(projectId, version, data);
    ctx.db.prepare('DELETE FROM site_map_edits_log WHERE project_id = ? AND version <= ?').run(projectId, version - EDITS_LOG_KEEP);
    ctx.db
      .prepare('INSERT INTO site_map_edits (project_id, data, updated_at, version) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, version = excluded.version')
      .run(projectId, data, nowIso(), version);
    return { edits: next, version, merged };
  })();
}
