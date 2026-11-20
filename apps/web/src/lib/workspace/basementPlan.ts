// Untergeschosse im Schritt „Grundrisse“ (Nutzer 20.11.2026: „Bei den Grundrissen sollten sich auch die Untergeschosse
// darstellen lassen.“). Vereinfachter, regelbasierter UG-Plan – nur Anzeige, kein Generatorergebnis:
//
// - Ein Gebäude hat Untergeschosse, wenn eine geplante Tiefgarage (Parkobjekt „underground-parking“ bzw. Parkhaus unter
//   Gelände) unter ihm liegt; Zahl der UG = Geschosse der Tiefgarage. Ohne Tiefgarage kennt das Modell kein UG.
// - Umriss je UG: 1. UG = Gebäudeumriss ∪ Tiefgarage(n), tiefere UG = die Tiefgaragen mit so vielen Ebenen.
// - Kerne (Treppenhaus/Aufzug aus den meshDatas, Treppe/Aufzug/Schächte aus dem detaillierten Grundriss) laufen an derselben
//   Lage durch; in tieferen UG nur, soweit sie in der Tiefgarage stehen.
// - Tiefgarage: Stellplätze, Fahrgassen und Rampe aus der Engine (garageLayout, dieselbe Funktion wie Statistik und 3D).
// - Nebenräume im 1. UG an den Kernen: Kellergang 1,20 m aus dem Kern entlang der Gebäudeachse, beidseits Räume über die
//   halbe Gebäudetiefe – Hausanschlussraum, Technikraum, Fahrradraum, Kellerabteile 2,0 × 2,0 m an 1,0 m breiten Stichgängen.
//   Stellplätze, die in dieser Zone lägen, entfallen im Plan (Anzahl wird ausgewiesen).
//
// Rechtsgrundlage und Hausregeln (state-profiles.json storageRequirements, rules.json storage): Landesrecht (SächsBO § 48 (2),
// BayBO Art. 46 (2), MBO) verlangt je Wohnung einen ausreichend großen Abstellraum, innerhalb oder außerhalb der Wohnung, ohne
// m²-Angabe. Hausregel: Bürostandard 5,0 m² Abstellfläche je WE, davon ≥ 1,0 m² in der Wohnung (rules.json minInUnitM2) →
// Kellerabteil 4,0 m². Fahrradraum 1 Platz je WE à 1,5 m² (ANNAHME: SN-VwV-Rückfall 1 je WE, Flächenansatz Dresden). Technik:
// Hausanschlussraum ≥ 2,0 m breit (DIN 18012) und Technikraum max(10 m², 0,3 m² je WE) (ANNAHME). BGF der UG zählt nicht zur
// Wohnfläche (WoFlV: Kellerräume außer Ansatz).
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { convexOverlap } from '@plotra/engine/garage';
import type { BuildingObject, ParkingObject, PlotraObject } from '../types';
import { extractFloor, pointInRing, ringArea, unitFloors, type P, type Ring } from './floorPlan';
import { plannedGarageLayout } from './parkingLayout';
import { rotationToRad } from '../util/geo';
import type { FpVariant } from './floorPlanDto';

/** Kellerabteil (Hausregel): 2,0 × 2,0 m = 4,0 m² = Bürostandard 5,0 m² − 1,0 m² in der Wohnung */
export const CELLAR_W = 2.0;
export const CELLAR_M2 = CELLAR_W * CELLAR_W;
/** Kellergang aus dem Kern (Hauptgang) und Stichgang zwischen den Abteilen */
export const CORRIDOR_W = 1.2;
export const AISLE_W = 1.0;
/** kleinste Raumbreite (Hausanschlussraum DIN 18012: 2,0 m bei beidseitiger Belegung) */
const ROOM_MIN_W = 2.0;
/** Fahrradraum: Plätze je WE und Fläche je Platz (ANNAHME) */
export const BIKES_PER_UNIT = 1;
export const BIKE_M2 = 1.5;
/** Hausanschlussraum (Mindestfläche) und Technikraum (ANNAHME) */
export const UTILITY_M2 = 6;
export const technicalM2 = (units: number) => Math.max(10, Math.round(0.3 * units));

export type BasementRoomKind = 'cellar' | 'cellarRoom' | 'corridor' | 'utility' | 'technical' | 'bike';
export interface BasementRoom {
  kind: BasementRoomKind;
  ring: Ring;
  area: number;
  /** englischer Quelltext (übersetzt in der Darstellung) */
  label: string;
  /** Kellerabteil: laufende Nummer */
  no?: number;
}
export interface BasementGarage {
  id: string;
  name: string;
  outline: Ring;
  /** Stellplätze dieses Geschosses (ohne die der Nebenraumzone) */
  spots: Ring[];
  /** Stellplätze der Engine, die im 1. UG den Nebenräumen weichen */
  removed: Ring[];
  /** Fahrgassen-Leitlinien (Innenring der Randreihe) */
  aisles: Ring[];
  ramp: Ring | null;
  levels: number;
  /** Stellplätze je Ebene laut Engine (Layout bzw. Fläche/Stellplatz) */
  spotsPerLevel: number;
  /** ohne geplantes Layout (nur nach Fläche bemessen) */
  areaOnly: boolean;
}
export interface BasementLevel {
  /** 1 = 1. UG */
  level: number;
  /** Umriss (äußere Ringe gegen den Uhrzeigersinn, Löcher im Uhrzeigersinn) */
  outline: Ring[];
  /** Gebäudeumriss darüber (gestrichelt) */
  above: Ring[];
  cores: Ring[];
  stairs: Ring[];
  lifts: Ring[];
  shafts: Ring[];
  /** Kerne anderer Gebäude in der gemeinsamen Tiefgarage */
  otherCores: Ring[];
  garages: BasementGarage[];
  rooms: BasementRoom[];
  /** BGF des Geschosses (m²) – nicht Teil der Wohnfläche */
  gfa: number;
  spots: number;
  spotsEngine: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}
export interface BasementPlan {
  levels: BasementLevel[];
  units: number;
  cellars: { needed: number; placed: number; areaEach: number };
  bikes: { spaces: number; placed: number };
  technical: boolean;
}

const isGarage = (o: PlotraObject): o is ParkingObject =>
  o.type === 'parking' && (o as ParkingObject).properties.type !== 'ground-parking' && (o as ParkingObject).properties.type !== 'elevated-courtyard-parking' && o.properties?.isVisible !== false && (o as ParkingObject).footprint?.type === 'polygon';

type V = { x: number; y: number };
const toP = (p: V): P => [p.x, p.y];
const toV = (p: P): V => ({ x: p[0], y: p[1] });

/** Welt → gebäudelokal (Umkehrung von transformPoints) */
function localOf(b: BuildingObject) {
  const r = -rotationToRad(b.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = b.transformation.position;
  return (p: V): P => {
    const x = p.x - px, y = p.y - py;
    return [x * c - y * s, x * s + y * c];
  };
}
function worldOf(o: { transformation: { position: V; rotation: number } }) {
  const r = rotationToRad(o.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = o.transformation.position;
  return (p: V): V => ({ x: p.x * c - p.y * s + px, y: p.x * s + p.y * c + py });
}

const closeRing = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0][0], r[0][1]]];
const openRing = (r: [number, number][]): Ring => {
  const pts = r.map((p) => [p[0], p[1]] as P);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
};
const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
const multiRings = (m: MultiPolygon): Ring[] => m.flatMap((pg) => pg.map((r, i) => (i === 0 ? ccw(openRing(r)) : [...ccw(openRing(r))].reverse())));
const multiArea = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i === 0 ? 1 : -1) * Math.abs(ringArea(openRing(r))), 0), 0);
function safeUnion(polys: Polygon[]): MultiPolygon {
  if (!polys.length) return [];
  try {
    return polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return polys.map((p) => p);
  }
}
function safeIntersectionArea(a: Polygon[], b: Polygon): number {
  try {
    return multiArea(polygonClipping.intersection(a as MultiPolygon, b));
  } catch {
    return 0;
  }
}

/** Gebäudeumriss als Polygone mit Löchern (Ringe aus extractFloor: außen gegen, Höfe im Uhrzeigersinn) */
function footprintPolys(outline: Ring[]): Polygon[] {
  const outer = outline.filter((r) => ringArea(r) > 0);
  const holes = outline.filter((r) => ringArea(r) < 0);
  return outer.map((o) => [closeRing(o), ...holes.filter((h) => pointInRing(h[0], o)).map((h) => closeRing([...h].reverse()))]);
}

/** Tiefgaragen unter (bzw. am) Gebäude, gebäudelokal */
function garagesOf(b: BuildingObject, objects: readonly PlotraObject[], foot: Polygon[]) {
  const loc = localOf(b);
  const out: { o: ParkingObject; outline: Ring; levels: number }[] = [];
  for (const o of objects) {
    if (!isGarage(o)) continue;
    const w = worldOf(o);
    const outline = ccw(o.footprint.polygon.map((p) => loc(w(p))));
    if (outline.length < 3) continue;
    if (safeIntersectionArea(foot, [closeRing(outline)]) < 1) continue;
    out.push({ o, outline, levels: Math.max(1, Math.round(Number(o.properties.numberOfStoreys ?? 1))) });
  }
  return out;
}

/** Zahl der Untergeschosse eines Gebäudes (0 = keins) */
export function basementLevels(b: BuildingObject, objects: readonly PlotraObject[]): number {
  if (b.detailing.type !== 'detailed') return 0;
  const f0 = extractFloor(b, unitFloors(b)[0] ?? 0);
  if (!f0?.outline.length) return 0;
  return Math.max(0, ...garagesOf(b, objects, footprintPolys(f0.outline)).map((g) => g.levels));
}

/** Wohnungen und Wohnfläche (Engine, alle Geschosse) */
function unitsOf(b: BuildingObject): number {
  if (b.detailing.type !== 'detailed') return 0;
  const seen = new Set<string>();
  for (const m of b.detailing.meshDatas ?? []) {
    const p = m.properties as { type?: string; floorIndex?: number; blockIndex?: number; unitIndex?: number } | undefined;
    if (p?.type === 'apartment') seen.add(`${p.floorIndex}:${p.blockIndex}:${p.unitIndex}`);
  }
  return seen.size;
}

// ---- Nebenräume an einem Kern ----
/** kleinster Abstand vom Punkt p in Richtung d bis zu einer Kante der Ringe (Infinity = keine) */
function rayHit(p: P, d: P, rings: Ring[]): number {
  let best = Infinity;
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const t = (wx * ey - wy * ex) / den;
      const s = (wx * d[1] - wy * d[0]) / den;
      if (t > 1e-6 && s >= -1e-9 && s <= 1 + 1e-9) best = Math.min(best, t);
    }
  return best;
}
const centroidOf = (r: Ring): P => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i];
    const [x1, y1] = r[(i + 1) % r.length];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  return a ? [cx / (3 * a), cy / (3 * a)] : r[0];
};

interface Cursor {
  dir: 1 | -1;
  side: 1 | -1;
  /** belegte Länge ab der Kernseite */
  o: number;
  /** Tiefe der Seite ab dem Kellergang */
  depth: number;
  alive: boolean;
}
interface CoreFrame {
  c: P;
  U: P;
  V: P;
  /** Kernseiten in U (relativ zu c) */
  u0: number;
  u1: number;
  cursors: Cursor[];
}
type Item = { kind: 'utility' | 'technical' | 'bike'; area: number; label: string } | { kind: 'cellars'; n: number };

/** Rahmen eines Kerns: U entlang der Gebäudeachse (längere Ausdehnung durch den Kern), Seiten links/rechts des Kellergangs */
function coreFrame(core: Ring, outline: Ring[]): CoreFrame | null {
  const c = centroidOf(core);
  if (!outline.some((r) => ringArea(r) > 0 && pointInRing(c, r)) || outline.some((r) => ringArea(r) < 0 && pointInRing(c, r))) return null;
  let e: P = [1, 0];
  let el = 0;
  for (let i = 0; i < core.length; i++) {
    const a = core[i], b = core[(i + 1) % core.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > el) {
      el = l;
      e = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    }
  }
  const axes: P[] = [e, [-e[1], e[0]]];
  const ext = (d: P) => rayHit(c, d, outline) + rayHit(c, [-d[0], -d[1]], outline);
  const U = ext(axes[0]) >= ext(axes[1]) ? axes[0] : axes[1];
  const V: P = [-U[1], U[0]];
  const pu = core.map((p) => (p[0] - c[0]) * U[0] + (p[1] - c[1]) * U[1]);
  const up = rayHit(c, V, outline);
  const dn = rayHit(c, [-V[0], -V[1]], outline);
  const half = CORRIDOR_W / 2;
  const cursors: Cursor[] = [];
  for (const dir of [1, -1] as const)
    for (const side of [1, -1] as const) {
      const depth = (side === 1 ? up : dn) - half;
      if (Number.isFinite(depth) && depth >= ROOM_MIN_W) cursors.push({ dir, side, o: 0, depth, alive: true });
    }
  return { c, U, V, u0: Math.min(...pu), u1: Math.max(...pu), cursors };
}
/** Punkt (u, v) des Kernrahmens → gebäudelokal */
const at = (f: CoreFrame, u: number, v: number): P => [f.c[0] + f.U[0] * u + f.V[0] * v, f.c[1] + f.U[1] * u + f.V[1] * v];
/** Rechteck u ∈ [ua, ub], v ∈ [va, vb] */
const rectOf = (f: CoreFrame, ua: number, ub: number, va: number, vb: number): Ring => ccw([at(f, ua, va), at(f, ub, va), at(f, ub, vb), at(f, ua, vb)]);
/** Abschnitt der Seite: u-Bereich ab der Kernseite, v ab dem Kellergang */
function slice(f: CoreFrame, k: Cursor, o: number, w: number, d0: number, d1: number): Ring {
  const ua = k.dir === 1 ? f.u1 + o : f.u0 - o - w;
  const ub = k.dir === 1 ? f.u1 + o + w : f.u0 - o;
  const h = CORRIDOR_W / 2;
  const va = k.side === 1 ? h + d0 : -h - d1;
  const vb = k.side === 1 ? h + d1 : -h - d0;
  return rectOf(f, ua, ub, va, vb);
}

function fits(r: Ring, outline: Ring[], blocked: Ring[]): boolean {
  const pts = r.flatMap((p, i) => {
    const q = r[(i + 1) % r.length];
    return [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as P];
  });
  // Ecken dürfen auf dem Umriss liegen: 2 cm nach innen geprüft
  const c = centroidOf(r);
  const inner = pts.map((p) => {
    const dx = c[0] - p[0], dy = c[1] - p[1], l = Math.hypot(dx, dy) || 1;
    return [p[0] + (dx / l) * 0.02, p[1] + (dy / l) * 0.02] as P;
  });
  const inside = (p: P) => outline.some((o) => ringArea(o) > 0 && pointInRing(p, o)) && !outline.some((o) => ringArea(o) < 0 && pointInRing(p, o));
  if (!inner.every(inside)) return false;
  const rv = r.map(toV);
  return !blocked.some((x) => convexOverlap(rv, x.map(toV), 0.02));
}

/** legt die Posten an einem Kern ab; gibt die nicht untergebrachten zurück */
function placeAt(f: CoreFrame, items: Item[], outline: Ring[], blocked: Ring[], rooms: BasementRoom[], no: { n: number }): Item[] {
  const rest: Item[] = [];
  const next = () => f.cursors.filter((k) => k.alive).sort((a, b) => a.o - b.o)[0];
  for (const it0 of items) {
    let it: Item | null = it0;
    while (it) {
      const k = next();
      if (!k) {
        rest.push(it);
        break;
      }
      if (it.kind === 'cellars') {
        const rows = Math.floor(k.depth / CELLAR_W);
        if (rows < 1) {
          k.alive = false;
          continue;
        }
        const two = it.n > rows;
        const w = two ? 2 * CELLAR_W + AISLE_W : CELLAR_W + AISLE_W;
        const outer = slice(f, k, k.o, w, 0, k.depth);
        if (!fits(outer, outline, blocked)) {
          k.alive = false;
          continue;
        }
        const take = Math.min(it.n, two ? 2 * rows : rows);
        const cells: BasementRoom[] = [];
        // Spalte an der Kernseite, Stichgang, zweite Spalte; Reihen vom Kellergang nach außen
        const cols = two ? [0, CELLAR_W + AISLE_W] : [AISLE_W];
        let placed = 0;
        for (const co of cols)
          for (let r = 0; r < rows && placed < take; r++, placed++)
            cells.push({ kind: 'cellar', ring: slice(f, k, k.o + co, CELLAR_W, r * CELLAR_W, (r + 1) * CELLAR_W), area: CELLAR_M2, label: 'Cellar', no: ++no.n });
        rooms.push({ kind: 'cellarRoom', ring: outer, area: Math.abs(ringArea(outer)), label: 'Cellar compartments' }, ...cells);
        k.o += w;
        it = it.n > take ? { kind: 'cellars', n: it.n - take } : null;
      } else {
        const w = Math.max(ROOM_MIN_W, Math.ceil((it.area / k.depth) * 10) / 10);
        const r = slice(f, k, k.o, w, 0, k.depth);
        if (!fits(r, outline, blocked)) {
          k.alive = false;
          continue;
        }
        rooms.push({ kind: it.kind, ring: r, area: Math.abs(ringArea(r)), label: it.label });
        k.o += w;
        it = null;
      }
    }
  }
  return rest;
}

/** Kellergang je Richtung bis zum weitesten Raum */
function corridors(f: CoreFrame): BasementRoom[] {
  const out: BasementRoom[] = [];
  const h = CORRIDOR_W / 2;
  for (const dir of [1, -1] as const) {
    const len = Math.max(0, ...f.cursors.filter((k) => k.dir === dir).map((k) => k.o));
    if (len <= 0) continue;
    const r = dir === 1 ? rectOf(f, f.u1, f.u1 + len, -h, h) : rectOf(f, f.u0 - len, f.u0, -h, h);
    out.push({ kind: 'corridor', ring: r, area: Math.abs(ringArea(r)), label: 'Basement corridor' });
  }
  return out;
}

const boundsOf = (rings: Ring[]) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings)
    for (const [x, y] of r) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  return { minX, minY, maxX, maxY };
};

/**
 * Vereinfachter UG-Plan eines Gebäudes (gebäudelokale Koordinaten wie extractFloor); null ohne Untergeschoss.
 * @param detailed detaillierte Grundrisse der Abschnitte (Treppe, Aufzug, Schächte); leer = nur die Kerne der Engine
 */
export function basementPlan(b: BuildingObject, objects: readonly PlotraObject[], detailed: readonly { variant: FpVariant }[] = []): BasementPlan | null {
  if (b.detailing.type !== 'detailed') return null;
  const f0 = extractFloor(b, unitFloors(b)[0] ?? 0);
  if (!f0?.outline.length) return null;
  const foot = footprintPolys(f0.outline);
  const gs = garagesOf(b, objects, foot);
  if (!gs.length) return null;
  const nLevels = Math.max(...gs.map((g) => g.levels));
  const loc = localOf(b);
  const units = unitsOf(b);
  const garageOutlines = gs.map((g) => g.outline);
  const inGarage = (p: P, lvl: number) => gs.some((g) => g.levels >= lvl && pointInRing(p, g.outline));

  // Engine-Layouts der Tiefgaragen (gebäudelokal)
  const layouts = gs.map((g) => {
    const p = g.o.properties;
    const l = p.garage ? plannedGarageLayout(g.o) : null;
    const spots = (l?.spots ?? []).map((s) => s.map((q) => loc(q)));
    const area = Math.abs(ringArea(g.outline));
    return {
      g,
      spots,
      aisles: (l?.perimeterLines ?? []).map((r) => r.map((q) => loc(q))),
      ramp: p.garage?.ramp ? (() => { const w = worldOf(g.o); return p.garage!.ramp!.map((q) => loc(w(q))); })() : null,
      rampBlock: l?.rampZones ? [l.rampZones.occupied, ...l.rampZones.maneuvering].map((z) => z.map((q) => loc(q))) : [],
      otherCores: (p.garage?.cores ?? []).map((k) => { const w = worldOf(g.o); return k.map((q) => loc(w(q))); }),
      spotsPerLevel: p.garage ? spots.length : Math.max(0, Math.floor(area / Math.max(1, p.areaPerParkingSpot || 25))),
      areaOnly: !p.garage
    };
  });

  // Treppe, Aufzug, Schächte aus dem detaillierten Grundriss
  const stairs = detailed.flatMap((d) => d.variant.cores.map((c) => c.stair.map(toP)));
  const lifts = detailed.flatMap((d) => d.variant.cores.flatMap((c) => (c.lift ? [c.lift.map(toP)] : [])));
  const shafts = detailed.flatMap((d) => d.variant.shafts.map((s) => s.map(toP)));

  // ---- Nebenräume im 1. UG ----
  const ug1Rings = multiRings(safeUnion([...foot, ...garageOutlines.map((o) => [closeRing(o)] as Polygon)]));
  const ownCores = f0.cores;
  const otherCores = layouts.flatMap((l) => l.otherCores).filter((k) => !ownCores.some((c) => Math.hypot(centroidOf(c)[0] - centroidOf(k)[0], centroidOf(c)[1] - centroidOf(k)[1]) < 0.5));
  const blocked = [...ownCores, ...otherCores, ...layouts.flatMap((l) => l.rampBlock)];
  const frames = ownCores.map((c) => coreFrame(c, f0.outline)).filter((f): f is CoreFrame => !!f);
  const rooms: BasementRoom[] = [];
  const needed = units;
  const bikes = units * BIKES_PER_UNIT;
  const no = { n: 0 };
  let cellarsPlaced = 0, bikesPlaced = 0, technical = false;
  if (frames.length) {
    const share = (i: number) => Math.floor(needed / frames.length) + (i < needed % frames.length ? 1 : 0);
    // Reihenfolge: Hausanschluss und Technik am ersten Kern, Kellerabteile anteilig an allen Kernen (Abstellraum je Wohnung ist
    // Landesrecht, GK 3–5), was an einem Kern keinen Platz fand an den übrigen, zuletzt der Fahrradraum (kann auch ebenerdig liegen)
    const placeAll = (items: Item[], from = 0) => {
      let rest = items;
      for (let k = 0; k < frames.length && rest.length; k++) rest = placeAt(frames[(from + k) % frames.length]!, rest, f0.outline, blocked, rooms, no);
      return rest;
    };
    let rest = placeAll([{ kind: 'utility', area: UTILITY_M2, label: 'Utility connection room' }, { kind: 'technical', area: technicalM2(units), label: 'Plant room' }]);
    frames.forEach((f, i) => {
      if (share(i) > 0) rest.push(...placeAt(f, [{ kind: 'cellars', n: share(i) }], f0.outline, blocked, rooms, no));
    });
    rest = placeAll(rest);
    if (bikes > 0) placeAll([{ kind: 'bike', area: bikes * BIKE_M2, label: 'Bicycle room' }], frames.length - 1);
    for (const f of frames) rooms.push(...corridors(f));
    cellarsPlaced = no.n;
    technical = rooms.some((r) => r.kind === 'technical');
    bikesPlaced = rooms.some((r) => r.kind === 'bike') ? bikes : 0;
  }

  const levels: BasementLevel[] = [];
  for (let lvl = 1; lvl <= nLevels; lvl++) {
    const lgs = layouts.filter((l) => l.g.levels >= lvl);
    const outline = lvl === 1 ? ug1Rings : multiRings(safeUnion(lgs.map((l) => [closeRing(l.g.outline)] as Polygon)));
    const keep = (r: Ring) => lvl === 1 || inGarage(centroidOf(r), lvl);
    const nebenraum = lvl === 1 ? rooms.filter((r) => r.kind !== 'cellar') : [];
    const garages: BasementGarage[] = lgs.map((l) => {
      const removed = nebenraum.length ? l.spots.filter((s) => nebenraum.some((r) => convexOverlap(s.map(toV), r.ring.map(toV), 0.05))) : [];
      return {
        id: l.g.o.id,
        name: l.g.o.properties.name,
        outline: l.g.outline,
        spots: l.spots.filter((s) => !removed.includes(s)),
        removed,
        aisles: l.aisles,
        ramp: l.ramp,
        levels: l.g.levels,
        spotsPerLevel: l.spotsPerLevel,
        areaOnly: l.areaOnly
      };
    });
    const lvlRooms = lvl === 1 ? rooms : [];
    const cores = ownCores.filter(keep);
    levels.push({
      level: lvl,
      outline,
      above: f0.outline,
      cores,
      stairs: stairs.filter(keep),
      lifts: lifts.filter(keep),
      shafts: shafts.filter(keep),
      otherCores: otherCores.filter(keep),
      garages,
      rooms: lvlRooms,
      gfa: Math.round(outline.reduce((s, r) => s + ringArea(r), 0) * 10) / 10,
      spots: garages.reduce((s, g) => s + (g.areaOnly ? g.spotsPerLevel : g.spots.length), 0),
      spotsEngine: garages.reduce((s, g) => s + g.spotsPerLevel, 0),
      bounds: boundsOf([...outline, ...f0.outline])
    });
  }
  return { levels, units, cellars: { needed, placed: cellarsPlaced, areaEach: CELLAR_M2 }, bikes: { spaces: bikes, placed: bikesPlaced }, technical };
}
