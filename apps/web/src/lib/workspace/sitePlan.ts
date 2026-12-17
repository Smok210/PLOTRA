// Lageplan des Szenarios als 2D-Modell (Lauf 2, 2026-11-10): eine Quelle für die Grafik im Auswerten-Schritt,
// die Präsentationsblätter, den SVG-Export und den DXF-Export. Lokale Meter, x = Ost, y = Nord.
import polygonClipping from 'polygon-clipping';
import { stackParts } from '@plotra/engine/stack';
import { scenarioTrees } from './vegetation';
import type { BuildingObject, ContextBuildingNormalized, PlotraObject, Point2 } from '../types';
import { formatNumber } from '../util/math';
import { blockPolygon, centroid, footprintPolygon, polygonArea, transformPoints } from '../util/geo';

import { PAL } from '../palette.gen';
export type PlanLayer = 'context' | 'road' | 'park' | 'parking' | 'zone' | 'building' | 'site';

export interface PlanShape {
  id: string;
  layer: PlanLayer;
  pts: Point2[];
  /** building: number of floors above ground */
  floors?: number;
  name?: string;
  /**
   * Hausabschnitte eines detaillierten Gebäudes (Nutzer 17.12.2026: Lageplan mit Geschossen, Höhe und Teilung je Abschnitt):
   * jeder Abschnitt mit eigener Geschosszahl und Höhe, Staffelgeschosse als eigener Umriss. `outline` ist die Vereinigung der
   * Abschnitte (Ringe außen und Höfe) – ohne die Schlitzlinie, mit der ein geschlossener Ring als ein Polygon gespeichert ist.
   */
  parts?: PlanPart[];
  outline?: Point2[][];
}

export interface PlanPart {
  pts: Point2[];
  /** Geschosse über Gelände, Staffelgeschosse eingeschlossen */
  floors: number;
  /** Höhe über Gelände (m) */
  height: number;
  /** zurückgesetzte oberste Geschosse: Umriss und Zahl */
  staffel?: { pts: Point2[]; floors: number };
}

export interface PlanBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SitePlanModel {
  /** drawing order: context, roads, parks, parking, zones, buildings, site boundary */
  shapes: PlanShape[];
  trees: Point2[];
  /** extent of the scenario itself (site boundary if there is one), without context */
  bounds: PlanBounds;
  empty: boolean;
  /**
   * Straßen vor dem Grundstück (Nutzer 17.12.2026: Straßengrenzen und Straßennamen in allen Lageplänen): je Straßenkante der
   * Grundstücksgrenze (sonst des Baufelds) die Kante, die Richtung nach außen, die halbe Straßenbreite und der Name
   */
  streets?: PlanStreet[];
  /** Straßenachsen aus Mapbox (Nutzer 17.12.2026: „Straßen wie bei Mapbox oder wie ein richtiger Lageplan“) */
  roadLines?: { line: Point2[]; cls: string; name?: string }[];
  /** Bestandsbäume der Umgebung (Kataster, OSM, Laser): Stamm und Kronendurchmesser */
  contextTrees?: { p: Point2; r: number }[];
  /** Flurstücke aus dem Kataster: Grenzen, Nummern, Verkehrsflächen (= Straßenkanten) */
  parcels?: { rings: Point2[][]; label: string; road: boolean }[];
}

/** Fahrbahnbreite (m) je Straßenklasse von mapbox-streets-v8 */
export function roadWidthOf(cls: string): number {
  if (cls.startsWith('motorway') || cls.startsWith('trunk')) return 18;
  if (cls.startsWith('primary')) return 14;
  if (cls.startsWith('secondary')) return 12;
  if (cls.startsWith('tertiary')) return 10;
  if (cls === 'service') return 4.5;
  return 8;
}

export interface PlanStreet {
  a: Point2;
  b: Point2;
  /** Einheitsvektor nach außen (zur Straße) */
  n: Point2;
  half: number;
  name: string | null;
}

/** Straßenkanten eines Rings aus den gespeicherten halben Breiten und Namen (Zone/Grundstück) */
export function streetEdgesOf(ring: Point2[], halves: readonly number[] | undefined, names: readonly (string | null)[] | undefined): PlanStreet[] {
  const n = ring.length;
  if (!halves || halves.length !== n) return [];
  let area = 0;
  for (let i = 0; i < n; i++) area += ring[i].x * ring[(i + 1) % n].y - ring[(i + 1) % n].x * ring[i].y;
  const out: PlanStreet[] = [];
  for (let i = 0; i < n; i++) {
    const half = halves[i] ?? 0;
    if (!(half > 0.2)) continue;
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.5) continue;
    const dx = (b.x - a.x) / L;
    const dy = (b.y - a.y) / L;
    // außen: bei Gegenuhrzeigersinn rechts der Laufrichtung
    const nrm = area > 0 ? { x: dy, y: -dx } : { x: -dy, y: dx };
    out.push({ a, b, n: nrm, half, name: (names?.length === n ? names[i] : null) ?? null });
  }
  return out;
}

const ORDER: PlanLayer[] = ['context', 'road', 'park', 'parking', 'zone', 'building', 'site'];

export function boundsOf(list: Point2[][]): PlanBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pts of list)
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  return { minX, minY, maxX, maxY };
}

function layerOf(o: PlotraObject): PlanLayer | null {
  switch (o.type) {
    case 'building':
      return 'building';
    case 'parking':
      return 'parking';
    case 'road':
      return 'road';
    case 'park':
      return 'park';
    case 'zone':
      return o.properties.type === 'site-boundary' ? 'site' : o.properties.type === 'generative-zone' ? 'zone' : null;
    default:
      return null;
  }
}

/**
 * @param floors floors per building id (from the statistics)
 * @param context neighbour buildings; only those near the scenario are kept
 */
export interface SitePlanContext {
  floors?: Map<string, number>;
  context?: ContextBuildingNormalized[];
  roads?: { line: Point2[]; cls: string; name?: string }[];
  trees?: { position: Point2; crownDiameter?: number; hidden?: boolean }[];
  parcels?: { polygons: Point2[][][]; label: string; road: boolean }[];
}

export function sitePlanModel(objects: PlotraObject[], opts: SitePlanContext = {}): SitePlanModel {
  const shapes: PlanShape[] = [];
  const trees: Point2[] = [];
  for (const o of objects) {
    if (o.properties?.isVisible === false) continue;
    if (o.type === 'tree' || o.type === 'treeRow') continue;
    const layer = layerOf(o);
    if (!layer || !('footprint' in o) || !o.footprint) continue;
    const pts = transformPoints(footprintPolygon(o.footprint), o.transformation);
    if (pts.length < 3) continue;
    const parts = layer === 'building' ? buildingParts(o as BuildingObject) : null;
    shapes.push({
      id: o.id,
      layer,
      pts,
      floors: layer === 'building' ? opts.floors?.get(o.id) : undefined,
      name: typeof o.properties.name === 'string' ? o.properties.name : undefined,
      ...(parts ? { parts, outline: unionRings(parts.map((x) => x.pts)) ?? undefined } : {})
    });
  }
  // Bäume: Generator, Einzelbäume, Baumreihen und die Verteilung der Parks (Vegetation)
  for (const tr of scenarioTrees(objects)) trees.push({ x: tr.pos.x, y: tr.pos.y });
  const site = shapes.filter((s) => s.layer === 'site');
  const own = site.length ? site : shapes;
  const empty = !own.length;
  const bounds = empty ? { minX: -50, minY: -50, maxX: 50, maxY: 50 } : boundsOf(own.map((s) => s.pts));
  if (opts.context?.length && !empty) {
    const reach = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 0.9 + 60;
    const own = shapes.filter((s) => s.layer === 'building');
    for (const c of opts.context) {
      if (c.hidden || c.polygon.length < 3) continue;
      const m = centroid(c.polygon);
      if (m.x < bounds.minX - reach || m.x > bounds.maxX + reach || m.y < bounds.minY - reach || m.y > bounds.maxY + reach) continue;
      // a neighbour under one of our buildings is replaced by the design
      if (own.some((b) => inside(m, b.pts))) continue;
      shapes.push({ id: c.id, layer: 'context', pts: c.polygon });
    }
  }
  shapes.sort((a, b) => ORDER.indexOf(a.layer) - ORDER.indexOf(b.layer));
  // Straßen: Kanten der Grundstücksgrenze, ohne Straßenkanten dort die des Baufelds
  const streetsOf = (kind: 'site-boundary' | 'generative-zone') => {
    const list: PlanStreet[] = [];
    for (const o of objects) {
      if (o.type !== 'zone' || o.properties.type !== kind || o.properties.isVisible === false) continue;
      const ring = transformPoints(footprintPolygon(o.footprint), o.transformation);
      list.push(...streetEdgesOf(ring, o.properties.streetHalfWidths, o.properties.streetNames));
    }
    return list;
  };
  const streets = streetsOf('site-boundary');
  if (!streets.length) streets.push(...streetsOf('generative-zone'));
  // Straßenachsen im Umkreis des Grundstücks
  const reach = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 1.5 + 80;
  const near = (p: Point2) => p.x > bounds.minX - reach && p.x < bounds.maxX + reach && p.y > bounds.minY - reach && p.y < bounds.maxY + reach;
  const roadLines = empty ? [] : (opts.roads ?? []).filter((r) => r.line.length >= 2 && r.line.some(near));
  const ownB = shapes.filter((x) => x.layer === 'building');
  const contextTrees = empty
    ? []
    : (opts.trees ?? [])
        .filter((tr) => !tr.hidden && near(tr.position) && !ownB.some((b) => inside(tr.position, b.pts)))
        .map((tr) => ({ p: tr.position, r: Math.min(9, Math.max(1.5, (tr.crownDiameter ?? 6) / 2)) }));
  const parcels = empty
    ? []
    : (opts.parcels ?? []).flatMap((pc) => pc.polygons.filter((rings) => rings[0]?.some(near)).map((rings) => ({ rings, label: pc.label, road: pc.road })));
  return { shapes, trees, bounds, empty, ...(streets.length ? { streets } : {}), ...(roadLines.length ? { roadLines } : {}), ...(contextTrees.length ? { contextTrees } : {}), ...(parcels.length ? { parcels } : {}) };
}

/**
 * Hausabschnitte eines detaillierten Gebäudes in Weltkoordinaten: Umriss, Geschosse und Höhe je Abschnitt, Staffelgeschoss
 * (veränderte oberste Geschosse mit kleinerem Umriss) aus dem Geschossstapel. Ohne Abschnitte null.
 */
export function buildingParts(b: BuildingObject): PlanPart[] | null {
  const d = b.detailing;
  if (d?.type !== 'detailed' || !d.blocks.length || b.footprint?.type !== 'polyline') return null;
  const width = b.footprint.width;
  let stack: ReturnType<typeof stackParts> = null;
  try {
    stack = stackParts(b as never);
  } catch {
    stack = null;
  }
  const out: PlanPart[] = [];
  d.blocks.forEach((bl, bi) => {
    const local = blockPolygon(bl, width);
    if (local.length < 3) return;
    const pts = transformPoints(local, b.transformation);
    const floors = Math.max(0, bl.numberOfFloors);
    const height = bl.firstFloorHeight + Math.max(0, floors - 1) * bl.floorHeight;
    const part: PlanPart = { pts, floors, height };
    // Staffel: veränderte Teile dieses Abschnitts, deren Umriss kleiner ist als der Abschnitt (Auskragungen zählen nicht)
    const base = Math.abs(polygonArea(local));
    const top = (stack?.parts ?? []).filter((p) => p.blockIndex === bi && p.modified && p.polygon.length >= 3 && Math.abs(polygonArea(p.polygon)) < base * 0.97);
    if (top.length && floors > 1) {
      const n = top.reduce((s, p) => s + (p.floorTo - p.floorFrom + 1), 0);
      const first = top.reduce((a, p) => (p.floorFrom < a.floorFrom ? p : a));
      if (n > 0 && n < floors) part.staffel = { pts: transformPoints(first.polygon, b.transformation), floors: n };
    }
    out.push(part);
  });
  return out.length ? out : null;
}

/**
 * Ring um `eps` nach außen versetzt (Gehrung, bei spitzen Ecken begrenzt). Abschnitte stoßen in den Daten nicht immer exakt
 * aneinander (Eckpunkte bis einige Zentimeter versetzt); ohne Versatz bleibt in der Vereinigung eine haarfeine Lücke, und der
 * kräftige Umriss läuft ein Stück in die Fuge hinein (Nutzer 17.12.2026: „Trennlinie auf der einen Seite dicker“).
 */
export function growRing(pts: Point2[], eps: number): Point2[] {
  const n = pts.length;
  if (n < 3) return pts;
  let twice = 0;
  for (let i = 0; i < n; i++) twice += pts[i]!.x * pts[(i + 1) % n]!.y - pts[(i + 1) % n]!.x * pts[i]!.y;
  const sgn = twice >= 0 ? 1 : -1;
  const norm = (a: Point2, b: Point2) => {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    // nach außen: Vorzeichen aus der Umlaufrichtung (polygonArea liefert den Betrag)
    return { x: (sgn * dy) / l, y: (-sgn * dx) / l };
  };
  return pts.map((p, i) => {
    const a = norm(pts[(i - 1 + n) % n]!, p), b = norm(p, pts[(i + 1) % n]!);
    const k = Math.max(0.25, 1 + a.x * b.x + a.y * b.y);
    return { x: p.x + ((a.x + b.x) / k) * eps, y: p.y + ((a.y + b.y) / k) * eps };
  });
}

/** Vereinigung der Abschnitte als Ringe (außen und Höfe), null bei Fehlern der Polygonrechnung */
export function unionRings(list: Point2[][]): Point2[][] | null {
  try {
    const polys = list.map((pts) => [growRing(pts, 0.06).map((p) => [p.x, p.y] as [number, number])]);
    const u = polygonClipping.union(polys[0] as never, ...(polys.slice(1) as never[]));
    // Löcher unter 2 m² sind Reste von Fugen, keine Höfe
    return u.flatMap((poly) => poly.filter((ring, i) => i === 0 || Math.abs(polygonArea(ring.map(([x, y]) => ({ x, y })))) >= 2).map((ring) => ring.map(([x, y]) => ({ x, y }))));
  } catch {
    return null;
  }
}

function inside(pt: Point2, poly: Point2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** view window around the scenario with the given aspect ratio (width / height) and margin */
export function planWindow(b: PlanBounds, aspect = 1, margin = 0.14): { x: number; y: number; w: number; h: number } {
  const bw = Math.max(1, b.maxX - b.minX);
  const bh = Math.max(1, b.maxY - b.minY);
  const pad = Math.max(bw, bh) * margin + 4;
  let w = bw + 2 * pad;
  let h = bh + 2 * pad;
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** round length for a scale bar that takes about a fifth of the width */
export function scaleBarLength(widthM: number): number {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  const want = widthM / 5;
  let best = steps[0];
  for (const s of steps) if (s <= want) best = s;
  return best;
}

/** floors as Roman numeral, the convention on German site plans */
export function roman(n: number): string {
  if (!Number.isFinite(n) || n < 1) return '';
  const map: [number, string][] = [[40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let r = '';
  let v = Math.round(n);
  for (const [k, s] of map)
    while (v >= k) {
      r += s;
      v -= k;
    }
  return r;
}

export const PLAN_COLORS = {
  // Stufe 5: Land Weave-Grün 25 %, Straßen weiß, Grün Weave-Grün, Bäume Weave-Grün mit Fog-Kontur,
  // alle Gebäude weiß (geplant Graphite-Kontur), Grundstück Sunrise
  paper: PAL.mapGreen25,
  // Bestand grau wie im amtlichen Lageplan (Nutzer 17.12.2026: Umgebung gehört dazu)
  context: PAL.fog50,
  contextLine: PAL.graphite50,
  parcelLine: PAL.graphite50,
  treeLine: PAL.fog150,
  road: PAL.white,
  roadCasing: PAL.fog75,
  park: PAL.mapGreen50,
  parking: PAL.mapGreen50,
  parkingLine: PAL.graphite75,
  zone: PAL.parcel100,
  building: PAL.white,
  buildingLine: PAL.graphite100,
  site: PAL.parcel100,
  tree: PAL.mapGreen,
  ink: PAL.graphite100,
  ink2: PAL.graphite75
} as const;

const polyLen = (pts: Point2[]) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

/**
 * Lage der Straßennamen: je Name das längste Stück einer Achse im Ausschnitt (von links nach rechts lesbar); ohne Achsen
 * die Mitte der Straße vor der längsten Straßenkante
 */
function streetLabels(roads: { line: Point2[]; name?: string }[], streets: PlanStreet[], win: { x: number; y: number; w: number; h: number }): { name: string; pts: Point2[]; len: number }[] {
  const m = Math.min(win.w, win.h) * 0.04;
  const best = new Map<string, { name: string; pts: Point2[]; len: number }>();
  const offer = (name: string, pts: Point2[]) => {
    if (pts.length < 2) return;
    const len = polyLen(pts);
    if ((best.get(name)?.len ?? 0) >= len) return;
    // lesbar: Schrift läuft von links nach rechts
    const flip = pts[pts.length - 1].x < pts[0].x;
    best.set(name, { name, pts: flip ? [...pts].reverse() : pts, len });
  };
  const x0 = win.x + m, x1 = win.x + win.w - m, y0 = win.y + m, y1 = win.y + win.h - m;
  // Strecke auf das Fenster kappen (Liang–Barsky); null, wenn ganz außerhalb
  const clip = (p: Point2, q: Point2): [Point2, Point2] | null => {
    let t0 = 0, t1 = 1;
    const dx = q.x - p.x, dy = q.y - p.y;
    for (const [pp, qq] of [[-dx, p.x - x0], [dx, x1 - p.x], [-dy, p.y - y0], [dy, y1 - p.y]] as const) {
      if (pp === 0) {
        if (qq < 0) return null;
        continue;
      }
      const r = qq / pp;
      if (pp < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return null;
    }
    return [{ x: p.x + dx * t0, y: p.y + dy * t0 }, { x: p.x + dx * t1, y: p.y + dy * t1 }];
  };
  for (const r of roads) {
    if (!r.name) continue;
    let run: Point2[] = [];
    for (let i = 1; i < r.line.length; i++) {
      const c = clip(r.line[i - 1], r.line[i]);
      const last = run[run.length - 1];
      if (c && last && Math.hypot(last.x - c[0].x, last.y - c[0].y) < 1e-6) run.push(c[1]);
      else {
        offer(r.name, run);
        run = c ? [c[0], c[1]] : [];
      }
    }
    offer(r.name, run);
  }
  if (!roads.length)
    for (const st of streets) {
      if (!st.name) continue;
      const off = (p: Point2) => ({ x: p.x + st.n.x * st.half, y: p.y + st.n.y * st.half });
      offer(st.name, [off(st.a), off(st.b)]);
    }
  return [...best.values()];
}

/** Höhe über Gelände im Lageplan: „22,0 m“ */
const formatHeight = (h: number) => `${formatNumber(h, 1)} m`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const n2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** distance from a point to the outline of a polygon */
function edgeDistance(p: Point2, pts: Point2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const k = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy));
  }
  return best;
}

/**
 * Point for a label inside a polygon: the centroid where it lies well inside, else the point of a coarse grid that is
 * farthest from the outline (L-, U- and courtyard shapes have their centroid in the yard).
 */
export function labelPoint(pts: Point2[]): Point2 {
  const b = boundsOf([pts]);
  const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const c = polygonArea(pts) ? centroid(pts) : mid;
  let best = c;
  let bestD = inside(c, pts) ? edgeDistance(c, pts) * 1.6 : -1; // the centroid wins unless another point is clearly deeper
  const N = 14;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const q = { x: b.minX + ((i + 0.5) / N) * (b.maxX - b.minX), y: b.minY + ((j + 0.5) / N) * (b.maxY - b.minY) };
      if (!inside(q, pts)) continue;
      const d = edgeDistance(q, pts);
      if (d > bestD) {
        bestD = d;
        best = q;
      }
    }
  }
  return bestD < 0 ? mid : best;
}

export interface SitePlanSvgOptions {
  /** width / height of the frame the plan fills */
  aspect?: number;
  /** Roman floor numbers on the buildings */
  labels?: boolean;
  northArrow?: boolean;
  scaleBar?: boolean;
  /** accessible name */
  title?: string;
  /** stand-alone file (xmlns, fixed size in mm) instead of an inline graphic */
  standalone?: boolean;
  /** highlighted building */
  selectedId?: string | null;
  /**
   * Abstandsflächen über Zonen, unter den Gebäuden (Berichtsblatt „Abstandsflächen“): frei schraffiert dunkelgrün, Bestand
   * gestrichelt grau, Konflikt flächig rot – wie die Schicht in der Szene (SETBACK_STYLE). Der Ausschnitt wächst mit.
   */
  setbacks?: { pts: Point2[]; kind: 'free' | 'existing' | 'conflict' | 'street' }[];
  /** Straßen vor dem Grundstück mit Begrenzungslinie und Namen (Vorgabe an) */
  streets?: boolean;
  /** Umgebung (Bestand, Kataster, Straßen, Bestandsbäume) blass, z. B. unter den Abstandsflächen (Nutzer 18.12.2026) */
  faintContext?: boolean;
}

/** Farben der Abstandsflächen im Plan (gleich SETBACK_STYLE der Szene) */
export const SETBACK_COLORS = { free: PAL.graphite50, existing: PAL.graphite25, conflict: PAL.graphite100, street: PAL.graphite75 } as const;

/**
 * Lageplan als SVG-Text. Norden oben, Maßstabsbalken in Metern; alle Farben stehen als Attribute im SVG,
 * damit Druck, Export und eingebettete Grafik gleich aussehen.
 */
export function sitePlanSVG(m: SitePlanModel, o: SitePlanSvgOptions = {}): string {
  const sb = o.setbacks?.filter((x) => x.pts.length >= 3) ?? [];
  // Ausschnitt: Grundstück, Abstandsflächen und die Straßenachsen davor (Namen sollen lesbar sein)
  const axes = o.streets === false ? [] : (m.streets ?? []).map((st) => [st.a, st.b].map((p) => ({ x: p.x + st.n.x * st.half * 2, y: p.y + st.n.y * st.half * 2 })));
  const bounds = sb.length || axes.length ? boundsOf([[{ x: m.bounds.minX, y: m.bounds.minY }, { x: m.bounds.maxX, y: m.bounds.maxY }], ...sb.map((x) => x.pts), ...axes]) : m.bounds;
  const win = planWindow(bounds, o.aspect ?? 1.4, sb.length ? 0.06 : 0.14);
  const u = win.w / 100; // 1 % of the width – lettering and line weights follow the window
  const Y = (y: number) => -y;
  const vb = `${n2(win.x)} ${n2(Y(win.y + win.h))} ${n2(win.w)} ${n2(win.h)}`;
  const d = (pts: Point2[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${n2(p.x)} ${n2(Y(p.y))}`).join('') + 'Z';
  const C = PLAN_COLORS;
  const out: string[] = [];
  const size = o.standalone ? ` width="${n2(Math.min(400, win.w))}mm" height="${n2((Math.min(400, win.w) * win.h) / win.w)}mm"` : '';
  out.push(
    `<svg${o.standalone ? ' xmlns="http://www.w3.org/2000/svg"' : ''}${size} viewBox="${vb}" preserveAspectRatio="xMidYMid meet" role="img" font-family="Geist Variable, Geist, Helvetica, Arial, sans-serif"${o.title ? ` aria-label="${esc(o.title)}"` : ''}>`
  );
  if (o.title) out.push(`<title>${esc(o.title)}</title>`);
  out.push(`<rect x="${n2(win.x)}" y="${n2(Y(win.y + win.h))}" width="${n2(win.w)}" height="${n2(win.h)}" fill="${C.paper}"/>`);
  const group = (layer: PlanLayer, attrs: string, extra?: (s: PlanShape) => string) => {
    const list = m.shapes.filter((s) => s.layer === layer);
    if (!list.length) return;
    out.push(`<g id="${layer}" ${attrs}>`);
    for (const s of list) out.push(`<path d="${d(s.pts)}"${extra ? extra(s) : ''}/>`);
    out.push('</g>');
  };
  // Kataster wie im amtlichen Lageplan: Verkehrsflächen weiß (Straßenkanten), alle Flurstücksgrenzen fein
  const parcels = o.streets === false ? [] : (m.parcels ?? []);
  const ringsD = (rings: Point2[][]) => rings.map(d).join('');
  if (parcels.some((x) => x.road)) {
    out.push(`<g id="road-parcels" fill="${C.road}" stroke="${C.roadCasing}" stroke-width="${n2(u * 0.14)}" fill-rule="evenodd">`);
    for (const x of parcels) if (x.road) out.push(`<path d="${ringsD(x.rings)}"/>`);
    out.push('</g>');
  }
  group('road', `fill="${C.road}" stroke="none"`);
  const streets = o.streets === false ? [] : (m.streets ?? []);
  const roadLines = o.streets === false ? [] : (m.roadLines ?? []);
  if (roadLines.length && !parcels.some((x) => x.road)) {
    // wie Mapbox: erst alle Ränder (grau), dann alle Fahrbahnen (weiß) – Kreuzungen fließen ineinander
    const pl = (line: Point2[]) => line.map((p, i) => `${i ? 'L' : 'M'}${n2(p.x)} ${n2(Y(p.y))}`).join('');
    const sorted = [...roadLines].sort((x, y) => roadWidthOf(x.cls) - roadWidthOf(y.cls));
    out.push(`<g id="roads" fill="none" stroke-linecap="round" stroke-linejoin="round">`);
    for (const r of sorted) out.push(`<path d="${pl(r.line)}" stroke="${C.roadCasing}" stroke-width="${n2(roadWidthOf(r.cls) + Math.max(0.6, u * 0.35))}"/>`);
    for (const r of sorted) out.push(`<path d="${pl(r.line)}" stroke="${C.road}" stroke-width="${n2(roadWidthOf(r.cls))}"/>`);
    out.push('</g>');
  }
  group('context', `fill="${C.context}" stroke="${C.contextLine}" stroke-width="${n2(u * 0.1)}" stroke-linejoin="round"`);
  if (parcels.length) {
    out.push(`<g id="parcels" fill="none" stroke="${C.parcelLine}" stroke-width="${n2(u * 0.07)}">`);
    for (const x of parcels) out.push(`<path d="${ringsD(x.rings)}"/>`);
    out.push('</g>');
  }
  group('park', `fill="${C.park}" stroke="none"`);
  group('parking', `fill="${C.parking}" stroke="${C.parkingLine}" stroke-width="${n2(u * 0.14)}"`);
  group('zone', `fill="${C.zone}" fill-opacity="0.07" stroke="${C.zone}" stroke-width="${n2(u * 0.16)}" stroke-dasharray="${n2(u * 0.9)} ${n2(u * 0.6)}"`);
  if (m.contextTrees?.length) {
    // Bestandsbäume: Krone als Kreis mit Stammpunkt (Planzeichen Baum, Bestand)
    out.push(`<g id="context-trees" fill="${C.tree}" fill-opacity="0.55" stroke="${C.treeLine}" stroke-width="${n2(u * 0.08)}">`);
    for (const tr of m.contextTrees) out.push(`<circle cx="${n2(tr.p.x)}" cy="${n2(Y(tr.p.y))}" r="${n2(tr.r)}"/>`);
    out.push(`</g><g id="context-tree-stems" fill="${C.treeLine}">`);
    for (const tr of m.contextTrees) out.push(`<circle cx="${n2(tr.p.x)}" cy="${n2(Y(tr.p.y))}" r="${n2(Math.max(0.25, u * 0.12))}"/>`);
    out.push('</g>');
  }
  if (m.trees.length) {
    out.push(`<g id="trees" fill="${C.tree}" fill-opacity="0.28" stroke="${C.tree}" stroke-width="${n2(u * 0.1)}">`);
    for (const p of m.trees) out.push(`<circle cx="${n2(p.x)}" cy="${n2(Y(p.y))}" r="${n2(Math.max(2.2, u * 0.9))}"/>`);
    out.push('</g>');
  }
  if (sb.length) {
    const S = SETBACK_COLORS;
    const gap = Math.max(0.8, u * 0.9);
    out.push(
      `<defs><pattern id="sb-hatch" patternUnits="userSpaceOnUse" width="${n2(gap)}" height="${n2(gap)}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${n2(gap)}" stroke="${S.free}" stroke-opacity="0.45" stroke-width="${n2(u * 0.09)}"/></pattern>` +
        `<pattern id="sb-hatch-st" patternUnits="userSpaceOnUse" width="${n2(gap)}" height="${n2(gap)}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${n2(gap)}" stroke="${S.street}" stroke-opacity="0.55" stroke-width="${n2(u * 0.09)}"/></pattern>` +
        `<pattern id="sb-hatch-ex" patternUnits="userSpaceOnUse" width="${n2(gap)}" height="${n2(gap)}" patternTransform="rotate(-45)"><line x1="0" y1="0" x2="0" y2="${n2(gap)}" stroke="${S.existing}" stroke-opacity="0.5" stroke-width="${n2(u * 0.09)}"/></pattern></defs>`
    );
    const layer = (kind: 'free' | 'existing' | 'conflict' | 'street', attrs: string) => {
      const list = sb.filter((x) => x.kind === kind);
      if (!list.length) return;
      out.push(`<g id="setbacks-${kind}" ${attrs}>`);
      for (const x of list) out.push(`<path d="${d(x.pts)}"/>`);
      out.push('</g>');
    };
    layer('existing', `fill="url(#sb-hatch-ex)" stroke="${S.existing}" stroke-width="${n2(u * 0.1)}" stroke-dasharray="${n2(u * 0.6)} ${n2(u * 0.4)}"`);
    layer('free', `fill="url(#sb-hatch)" stroke="${S.free}" stroke-opacity="0.9" stroke-width="${n2(u * 0.1)}"`);
    layer('street', `fill="url(#sb-hatch-st)" stroke="${S.street}" stroke-width="${n2(u * 0.12)}" stroke-dasharray="${n2(u * 0.6)} ${n2(u * 0.4)}"`);
    layer('conflict', `fill="${S.conflict}" fill-opacity="0.38" stroke="${S.conflict}" stroke-width="${n2(u * 0.18)}"`);
  }
  // Gebäude: ohne Abschnitte als ein Umriss; mit Abschnitten (detailliert) je Abschnitt eine Fläche mit dünner Fuge, Staffel
  // gestrichelt, darüber der Gesamtumriss kräftig (Vereinigung, keine Schlitzlinie im Ring)
  const buildings = m.shapes.filter((s) => s.layer === 'building');
  if (buildings.length) {
    out.push(`<g id="building" fill="${C.building}" stroke="${C.buildingLine}" stroke-width="${n2(u * 0.22)}" stroke-linejoin="round">`);
    for (const s of buildings) {
      const sel = o.selectedId && s.id === o.selectedId ? ` fill="${C.buildingLine}"` : '';
      if (!s.parts?.length) {
        out.push(`<path d="${d(s.pts)}"${sel}/>`);
        continue;
      }
      out.push(`<g stroke-width="${n2(u * 0.08)}"${sel}>`);
      for (const p of s.parts) out.push(`<path d="${d(p.pts)}"/>`);
      out.push('</g>');
      const st = s.parts.filter((p) => p.staffel);
      if (st.length) {
        out.push(`<g fill="none" stroke-width="${n2(u * 0.09)}" stroke-dasharray="${n2(u * 0.5)} ${n2(u * 0.35)}">`);
        for (const p of st) out.push(`<path d="${d(p.staffel!.pts)}"/>`);
        out.push('</g>');
      }
      const rings = s.outline?.length ? s.outline : [s.pts];
      out.push(`<path d="${rings.map(d).join('')}" fill="none" fill-rule="evenodd"/>`);
    }
    out.push('</g>');
  }
  if (streets.length) {
    // Straßenbegrenzungslinie an der Grundstückskante (wie im Lageplan des Vermessers)
    out.push(`<g id="street-lines" fill="none" stroke="${C.ink2}" stroke-linecap="round" stroke-width="${n2(u * 0.22)}">`);
    for (const st of streets) out.push(`<path d="M${n2(st.a.x)} ${n2(Y(st.a.y))}L${n2(st.b.x)} ${n2(Y(st.b.y))}"/>`);
    out.push('</g>');
  }
  // Straßennamen: längs der Achse (Mapbox), je Name einmal am längsten sichtbaren Stück; ohne Achsen vor der Straßenkante
  const labels = streetLabels(roadLines, streets, win);
  if (labels.length) {
    const fs = u * 1.35;
    out.push(`<defs>${labels.map((l, i) => `<path id="sn-${i}" d="${l.pts.map((p, k) => `${k ? 'L' : 'M'}${n2(p.x)} ${n2(Y(p.y))}`).join('')}"/>`).join('')}</defs>`);
    out.push(`<g id="street-names" fill="${C.ink2}" font-size="${n2(fs)}" letter-spacing="${n2(fs * 0.04)}">`);
    labels.forEach((l, i) => {
      if (l.len < l.name.length * fs * 0.6) return;
      out.push(`<text dy="${n2(fs * 0.35)}"><textPath href="#sn-${i}" startOffset="50%" text-anchor="middle">${esc(l.name)}</textPath></text>`);
    });
    out.push('</g>');
  }
  group('site', `fill="none" stroke="${C.site}" stroke-width="${n2(u * 0.34)}" stroke-linejoin="round" stroke-dasharray="${n2(u * 1.6)} ${n2(u * 0.5)} ${n2(u * 0.3)} ${n2(u * 0.5)}"`);
  // Flurstücksnummern (klein, kursiv) in Flurstücken, die groß genug sind; nicht auf Gebäuden des Entwurfs
  if (parcels.length) {
    const fs = u * 0.95;
    const own = m.shapes.filter((x) => x.layer === 'building' || x.layer === 'context');
    const seen = new Set<string>();
    out.push(`<g id="parcel-labels" fill="${C.parcelLine}" font-size="${n2(fs)}" font-style="italic" text-anchor="middle">`);
    for (const x of parcels) {
      if (x.road || !x.label || seen.has(x.label)) continue;
      const ring = x.rings[0];
      const b = boundsOf([ring]);
      if (Math.min(b.maxX - b.minX, b.maxY - b.minY) < fs * 3 || polygonArea(ring) < 80) continue;
      const q = labelPoint(ring);
      if (q.x < win.x || q.x > win.x + win.w || q.y < win.y || q.y > win.y + win.h) continue;
      if (own.some((bd) => inside(q, bd.pts))) continue;
      seen.add(x.label);
      out.push(`<text x="${n2(q.x)}" y="${n2(Y(q.y))}">${esc(x.label)}</text>`);
    }
    out.push('</g>');
  }
  // Grenzpunkte (Designsystem D, wie im Lageplan des Vermessers): Ringe an den Ecken der Grundstücksgrenze, ohne Grenze an
  // den Ecken der generativen Zone
  // nur für die gewählte Grenze oder Zone (Nutzer 17.11.2026: Eckpunkte nur bei Auswahl)
  const cornerShapes = o.selectedId ? m.shapes.filter((x) => (x.layer === 'site' || x.layer === 'zone') && x.id === o.selectedId) : [];
  if (cornerShapes.length) {
    // Website-Sprache 18.11.2026: Ringgriffe wie der Auswahlrahmen auf plotra.ai – weiß mit violettem Ring (PLAN_COLORS bleiben)
    out.push(`<g id="grenzpunkte" fill="${C.paper}" stroke="${C.zone}" stroke-width="${n2(u * 0.2)}">`);
    for (const sh of cornerShapes) {
      const pts = sh.pts.length > 1 && sh.pts[0].x === sh.pts[sh.pts.length - 1].x && sh.pts[0].y === sh.pts[sh.pts.length - 1].y ? sh.pts.slice(0, -1) : sh.pts;
      for (const p of pts) out.push(`<circle cx="${n2(p.x)}" cy="${n2(Y(p.y))}" r="${n2(u * 0.45)}"/>`);
    }
    out.push('</g>');
  }
  if (o.labels !== false) {
    out.push(`<g id="labels" fill="${PAL.graphite100}" font-weight="600" text-anchor="middle">`);
    for (const s of m.shapes) {
      if (s.layer !== 'building') continue;
      if (s.parts?.length) {
        // je Abschnitt: Vollgeschosse römisch (+ S für Staffelgeschosse), darunter die Höhe über Gelände
        for (const p of s.parts) {
          if (!p.floors) continue;
          const b = boundsOf([p.pts]);
          const span = Math.min(b.maxX - b.minX, b.maxY - b.minY);
          const fs = Math.min(u * 1.5, span * 0.34);
          if (fs < u * 0.6) continue;
          const sf = p.staffel?.floors ?? 0;
          const q = labelPoint(p.pts);
          const label = roman(p.floors - sf) + (sf ? ` + ${sf > 1 ? sf : ''}S` : '');
          const hs = fs * 0.62;
          const showH = span > fs * 2.6;
          const y0 = Y(q.y) + (showH ? -fs * 0.05 : fs * 0.35);
          out.push(`<text x="${n2(q.x)}" y="${n2(y0)}" font-size="${n2(fs)}">${label}</text>`);
          if (showH) out.push(`<text x="${n2(q.x)}" y="${n2(y0 + hs * 1.25)}" font-size="${n2(hs)}" font-weight="400" fill="${C.ink2}">${formatHeight(p.height)}</text>`);
        }
        continue;
      }
      if (!s.floors) continue;
      const b = boundsOf([s.pts]);
      const fs = Math.min(u * 1.9, (b.maxX - b.minX) * 0.32, (b.maxY - b.minY) * 0.5);
      if (fs < u * 0.7) continue;
      const p = labelPoint(s.pts);
      out.push(`<text x="${n2(p.x)}" y="${n2(Y(p.y) + fs * 0.35)}" font-size="${n2(fs)}">${roman(s.floors)}</text>`);
    }
    out.push('</g>');
  }
  const pad = u * 3;
  if (o.scaleBar !== false) {
    const len = scaleBarLength(win.w);
    const x = win.x + pad;
    const y = Y(win.y) - pad;
    const h = u * 0.55;
    out.push(
      `<g id="scale" font-size="${n2(u * 1.5)}" fill="${C.ink2}">` +
        `<rect x="${n2(x)}" y="${n2(y - h)}" width="${n2(len / 2)}" height="${n2(h)}" fill="${C.ink}"/>` +
        `<rect x="${n2(x + len / 2)}" y="${n2(y - h)}" width="${n2(len / 2)}" height="${n2(h)}" fill="${C.paper}" stroke="${C.ink}" stroke-width="${n2(u * 0.1)}"/>` +
        `<text x="${n2(x)}" y="${n2(y - h - u * 0.7)}">0</text>` +
        `<text x="${n2(x + len)}" y="${n2(y - h - u * 0.7)}" text-anchor="end">${len} m</text>` +
        `</g>`
    );
  }
  if (o.northArrow !== false) {
    const s = u * 2.6;
    const cx = win.x + win.w - pad - s * 0.5;
    const top = Y(win.y + win.h) + pad;
    out.push(
      `<g id="north" transform="translate(${n2(cx)} ${n2(top)})" stroke="${C.ink}" stroke-width="${n2(u * 0.14)}" stroke-linejoin="round">` +
        `<path d="M0 0 ${n2(s * 0.42)} ${n2(s * 1.25)} 0 ${n2(s)} ${n2(-s * 0.42)} ${n2(s * 1.25)}Z" fill="${C.paper}"/>` +
        `<path d="M0 0 0 ${n2(s)} ${n2(-s * 0.42)} ${n2(s * 1.25)}Z" fill="${C.ink}"/>` +
        `<text x="0" y="${n2(s * 1.25 + u * 2)}" font-size="${n2(u * 1.6)}" font-weight="600" fill="${C.ink}" stroke="none" text-anchor="middle">N</text>` +
        `</g>`
    );
  }
  out.push('</svg>');
  let svg = out.join('');
  if (o.faintContext)
    for (const id of ['road-parcels', 'roads', 'road', 'context', 'parcels', 'context-trees', 'context-tree-stems', 'parcel-labels', 'street-names'])
      svg = svg.replace(`<g id="${id}" `, `<g id="${id}" opacity="0.4" `);
  return svg;
}
