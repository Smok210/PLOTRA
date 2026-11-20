/**
 * Nebenraumzone im 1. Untergeschoss und die Stellplätze der Tiefgarage darunter – eine Quelle für UG-Plan, Kennzahlen,
 * Stellplatznachweis, 3D und Export (20.11.2026: der UG-Plan zeigte weniger Stellplätze als die Statistik, weil die
 * Kellerzone dort nur im Plan verdrängt wurde; Nutzerentscheidung: angleichen).
 *
 * - Ein Gebäude hat Untergeschosse, wenn eine geplante Tiefgarage (Parkobjekt „underground-parking“ bzw. Parkhaus unter
 *   Gelände) unter ihm liegt; Zahl der UG = Geschosse der Tiefgarage. Ohne Tiefgarage kennt das Modell kein UG.
 * - Nebenräume im 1. UG an den Kernen: Kellergang 1,20 m aus dem Kern entlang der Gebäudeachse, beidseits Räume über die
 *   halbe Gebäudetiefe – Hausanschlussraum, Technikraum, Fahrradraum, Kellerabteile 2,0 × 2,0 m an 1,0 m breiten
 *   Stichgängen (`cellarZone`, gebäudelokal aus den meshDatas).
 * - Tiefgarage (`garageLevels`): das 1. UG wird mit den Nebenräumen der Gebäude darüber als Hindernis geplant – wie Kerne:
 *   kein Stellplatz darauf, keiner, dessen Zufahrt hineinläuft, und steht ein Raum in einer Fahrgasse, wird die Gasse um
 *   ihn herumgeführt (Fahrring). Tiefere UG behalten das volle Layout. Stellplätze = 1. UG + (Ebenen − 1) × volles Layout.
 *
 * Rechtsgrundlage und Hausregeln (state-profiles.json storageRequirements, rules.json storage): Landesrecht (SächsBO § 48 (2),
 * BayBO Art. 46 (2), MBO) verlangt je Wohnung einen ausreichend großen Abstellraum, innerhalb oder außerhalb der Wohnung, ohne
 * m²-Angabe. Hausregel: Bürostandard 5,0 m² Abstellfläche je WE, davon ≥ 1,0 m² in der Wohnung (rules.json minInUnitM2) →
 * Kellerabteil 4,0 m². Fahrradraum 1 Platz je WE à 1,5 m² (ANNAHME: SN-VwV-Rückfall 1 je WE, Flächenansatz Dresden). Technik:
 * Hausanschlussraum ≥ 2,0 m breit (DIN 18012) und Technikraum max(10 m², 0,3 m² je WE) (ANNAHME).
 */
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { aisleDir, convexOverlap, garageLayout, mainAngle, rampZones, reachableWith, type GarageLayout } from './garage.js';
import type { Building, MeshData, Parking, Point2 } from './types.js';
import { distToPolygonBoundary, polygonDistance } from './geometry.js';

export type P = [number, number];
export type Ring = P[];
type V = Point2;

// ---------------- Umrisse aus den meshDatas (auch vom Grundrissschritt der App genutzt) ----------------

const EPS = 0.02;

/** bottom face triangles (all three vertices at the mesh's lowest z) projected to XY */
export function bottomTriangles(positions: number[], indices: number[]): P[][] {
  let zmin = Infinity;
  for (let i = 2; i < positions.length; i += 3) zmin = Math.min(zmin, positions[i]);
  const out: P[][] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    if (tri.every((k) => Math.abs(positions[k * 3 + 2] - zmin) < EPS)) out.push(tri.map((k) => [positions[k * 3], positions[k * 3 + 1]] as P));
  }
  return out;
}

/** T-junction tolerance (m): the engine rounds to mm – a vertex this close to an edge lies on it */
const T_EPS = 0.004;
const mmKey = (p: P) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;

/**
 * Outer boundary loops of a triangle set, collinear points removed.
 * Directed edges: every triangle is turned counter-clockwise, an edge inside the set occurs once in each direction
 * and cancels – the diagonal of a box face as well as the seam between two touching boxes. Edges are split at
 * T-junctions first (an L-shaped unit has corners on the edge of the neighbouring box; Nutzer 11.11.2026: eine
 * Wohnung = ein Umriss). Undirected counting split the diagonals of thin boxes (wall bridges of 0,1–0,2 m) at nearby
 * corners as well, a real boundary edge then counted three times and vanished – the outline fell apart or jumped
 * diagonally (Nutzer 11.11.2026 „zerschnittene Wohnungen“). Where two parts only touch at a corner, the walk takes
 * the sharpest left turn, so every loop stays simple.
 */
export function boundaryRings(tris: P[][]): Ring[] {
  const verts = new Map<string, P>();
  for (const t of tris) for (const p of t) if (!verts.has(mmKey(p))) verts.set(mmKey(p), p);
  const vlist = [...verts.values()];
  const split = (a: P, b: P): P[] => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return [a, b];
    const inner: { t: number; p: P }[] = [];
    for (const p of vlist) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
      if (t <= 1e-6 || t >= 1 - 1e-6) continue;
      const qx = a[0] + t * dx, qy = a[1] + t * dy;
      if (Math.hypot(p[0] - qx, p[1] - qy) < T_EPS) inner.push({ t, p });
    }
    inner.sort((x, y) => x.t - y.t);
    return [a, ...inner.map((x) => x.p), b];
  };
  // net count per undirected segment: +1 for a→b (a < b by key), −1 for b→a
  const net = new Map<string, { a: P; b: P; n: number }>();
  for (const t0 of tris) {
    const area2 = (t0[1][0] - t0[0][0]) * (t0[2][1] - t0[0][1]) - (t0[1][1] - t0[0][1]) * (t0[2][0] - t0[0][0]);
    if (Math.abs(area2) < 1e-9) continue;
    const t = area2 > 0 ? t0 : [t0[0], t0[2], t0[1]];
    for (let i = 0; i < 3; i++) {
      const pts = split(t[i], t[(i + 1) % 3]);
      for (let j = 0; j + 1 < pts.length; j++) {
        const ka = mmKey(pts[j]);
        const kb = mmKey(pts[j + 1]);
        if (ka === kb) continue;
        const fwd = ka < kb;
        const k = fwd ? `${ka}|${kb}` : `${kb}|${ka}`;
        const e = net.get(k) ?? net.set(k, { a: verts.get(fwd ? ka : kb)!, b: verts.get(fwd ? kb : ka)!, n: 0 }).get(k)!;
        e.n += fwd ? 1 : -1;
      }
    }
  }
  // directed boundary edges (interior on the left)
  const out = new Map<string, P[]>();
  let left = 0;
  for (const { a, b, n } of net.values()) {
    if (n === 0) continue;
    const [p, q] = n > 0 ? [a, b] : [b, a];
    (out.get(mmKey(p)) ?? out.set(mmKey(p), []).get(mmKey(p))!).push(q);
    left++;
  }
  const rings: Ring[] = [];
  const take = (from: P, to: P) => {
    const l = out.get(mmKey(from))!;
    l.splice(l.indexOf(to), 1);
    left--;
  };
  let guard = 0;
  while (left > 0 && guard++ < 100000) {
    const startK = [...out.keys()].find((k) => out.get(k)!.length > 0);
    if (!startK) break;
    const start = verts.get(startK)!;
    let prev = start;
    let cur = out.get(startK)![0]!;
    take(prev, cur);
    const ring: P[] = [start];
    let steps = 0;
    while (mmKey(cur) !== startK && steps++ < 100000) {
      ring.push(cur);
      const cands = out.get(mmKey(cur)) ?? [];
      if (!cands.length) break;
      // sharpest left turn relative to the incoming direction
      const din = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]);
      let best = cands[0]!;
      let bestTurn = -Infinity;
      for (const c of cands) {
        let turn = Math.atan2(c[1] - cur[1], c[0] - cur[0]) - din;
        while (turn <= -Math.PI) turn += 2 * Math.PI;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        if (turn > bestTurn) {
          bestTurn = turn;
          best = c;
        }
      }
      take(cur, best);
      prev = cur;
      cur = best;
    }
    if (ring.length >= 3) rings.push(simplify(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

function simplify(r: Ring): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length];
    const b = r[i];
    const c = r[(i + 1) % r.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (len > 1e-9 && Math.abs(cross) / len > 1e-3) out.push(b);
  }
  return out;
}

export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInRing(p: P, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** the subset of MeshData read here */
type MD = Pick<MeshData, 'mesh'> & { properties: { type: string; floorIndex?: number; blockIndex?: number; unitIndex?: number } };

/**
 * Umriss (alle Abschnitte, außen gegen den Uhrzeigersinn, Höfe im Uhrzeigersinn), Kerne und Wohnungszahl eines Gebäudes
 * aus seinen meshDatas (gebäudelokal) – wie `extractFloor` der App für das unterste Wohngeschoss. Gemerkt je meshDatas-Liste.
 */
export interface BasementBase {
  outline: Ring[];
  cores: Ring[];
  units: number;
}
const baseMemo = new WeakMap<object, BasementBase | null>();
export function basementBase(meshes: readonly MeshData[] | undefined): BasementBase | null {
  if (!meshes) return null;
  if (baseMemo.has(meshes)) return baseMemo.get(meshes)!;
  const r = computeBase(meshes);
  baseMemo.set(meshes, r);
  return r;
}
function computeBase(meshes: readonly MeshData[]): BasementBase | null {
  const md = (meshes as unknown as MD[]).filter((m) => m.mesh?.positions?.length);
  if (!md.length) return null;
  const cores: Ring[] = [];
  const blockTris: P[][] = [];
  const seen = new Set<string>();
  for (const m of md) {
    const p = m.properties;
    if (p.type === 'apartment') seen.add(`${p.floorIndex}:${p.blockIndex}:${p.unitIndex}`);
    else if (p.type === 'staircase') cores.push(...boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)));
    else if (p.type === 'block-volume') blockTris.push(...bottomTriangles(m.mesh.positions, m.mesh.indices));
  }
  const outline = boundaryRings(blockTris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)));
  return outline.length ? { outline, cores, units: seen.size } : null;
}

// ---------------- Nebenräume an den Kernen ----------------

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

export interface CellarZone {
  rooms: BasementRoom[];
  cellars: { needed: number; placed: number };
  bikes: { spaces: number; placed: number };
  technical: boolean;
}

const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
const toV = (p: P): V => ({ x: p[0], y: p[1] });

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
export const centroidOf = (r: Ring): P => {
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

/**
 * Nebenräume im 1. UG an den Kernen (gebäudelokal): Hausanschluss und Technik am ersten Kern, Kellerabteile anteilig an
 * allen Kernen (Abstellraum je Wohnung ist Landesrecht, GK 3–5), was an einem Kern keinen Platz fand an den übrigen,
 * zuletzt der Fahrradraum (kann auch ebenerdig liegen).
 * @param blocked Flächen, die frei bleiben (Kerne, Kerne anderer Gebäude, Rampe mit ihren Zonen)
 */
export function cellarZone(outline: Ring[], cores: Ring[], units: number, blocked: Ring[], startAt?: number, cellarUnits: number = units): CellarZone {
  const frames = cores.map((c) => coreFrame(c, outline)).filter((f): f is CoreFrame => !!f);
  const rooms: BasementRoom[] = [];
  const needed = cellarUnits;
  const bikes = units * BIKES_PER_UNIT;
  const no = { n: 0 };
  if (!frames.length) return { rooms, cellars: { needed, placed: 0 }, bikes: { spaces: bikes, placed: 0 }, technical: false };
  const share = (i: number) => Math.floor(needed / frames.length) + (i < needed % frames.length ? 1 : 0);
  // gebündelt (startAt): alles der Reihe nach ab einem Kern, dann an den nächstgelegenen – lange zusammenhängende Streifen
  // statt vieler Stücke; sonst anteilig je Kern
  const start = startAt !== undefined && frames[startAt] ? frames[startAt]! : null;
  const order = start ? [...frames].sort((x, y) => Math.hypot(x.c[0] - start.c[0], x.c[1] - start.c[1]) - Math.hypot(y.c[0] - start.c[0], y.c[1] - start.c[1])) : frames;
  const placeAll = (items: Item[], from = 0) => {
    let rest = items;
    for (let k = 0; k < order.length && rest.length; k++) rest = placeAt(order[(from + k) % order.length]!, rest, outline, blocked, rooms, no);
    return rest;
  };
  let rest = placeAll([{ kind: 'utility', area: UTILITY_M2, label: 'Utility connection room' }, { kind: 'technical', area: technicalM2(units), label: 'Plant room' }]);
  if (start) rest.push({ kind: 'cellars', n: needed });
  else
    frames.forEach((f, i) => {
      if (share(i) > 0) rest.push(...placeAt(f, [{ kind: 'cellars', n: share(i) }], outline, blocked, rooms, no));
    });
  rest = placeAll(rest);
  if (bikes > 0) placeAll([{ kind: 'bike', area: bikes * BIKE_M2, label: 'Bicycle room' }], start ? 0 : frames.length - 1);
  for (const f of frames) rooms.push(...corridors(f));
  return {
    rooms,
    cellars: { needed, placed: no.n },
    bikes: { spaces: bikes, placed: rooms.some((r) => r.kind === 'bike') ? bikes : 0 },
    technical: rooms.some((r) => r.kind === 'technical'),
  };
}

// ---------------- Gebäude über Tiefgaragen ----------------

type Placed = { transformation: { position: V; rotation: number } };

/** Tiefgarage im Sinne des UG: Parkobjekt mit Polygon, nicht ebenerdig/Hofdeck, sichtbar */
export function isUndergroundGarage(o: { type: string; properties?: unknown; footprint?: { type: string } }): o is Parking {
  const p = o.properties as { type?: string; isVisible?: boolean } | undefined;
  return o.type === 'parking' && p?.type !== 'ground-parking' && p?.type !== 'elevated-courtyard-parking' && p?.isVisible !== false && o.footprint?.type === 'polygon';
}

const rad = (deg: number | undefined) => ((deg ?? 0) * Math.PI) / 180;
/** Welt → objektlokal */
export function localOf(o: Placed): (p: V) => P {
  const r = -rad(o.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = o.transformation.position;
  return (p) => {
    const x = p.x - px, y = p.y - py;
    return [x * c - y * s, x * s + y * c];
  };
}
/** objektlokal → Welt */
export function worldOf(o: Placed): (p: V) => V {
  const r = rad(o.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = o.transformation.position;
  return (p) => ({ x: p.x * c - p.y * s + px, y: p.x * s + p.y * c + py });
}

const closeRing = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0][0], r[0][1]]];
const openRing = (r: [number, number][]): Ring => {
  const pts = r.map((p) => [p[0], p[1]] as P);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
};
const multiArea = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i === 0 ? 1 : -1) * Math.abs(ringArea(openRing(r))), 0), 0);
function safeIntersectionArea(a: Polygon[], b: Polygon): number {
  try {
    return multiArea(polygonClipping.intersection(a as MultiPolygon, b));
  } catch {
    return 0;
  }
}

/** Gebäudeumriss als Polygone mit Löchern (außen gegen, Höfe im Uhrzeigersinn) */
export function footprintPolys(outline: Ring[]): Polygon[] {
  const outer = outline.filter((r) => ringArea(r) > 0);
  const holes = outline.filter((r) => ringArea(r) < 0);
  return outer.map((o) => [closeRing(o), ...holes.filter((h) => pointInRing(h[0], o)).map((h) => closeRing([...h].reverse()))]);
}

export interface GarageUnder {
  o: Parking;
  /** Umriss gebäudelokal (gegen den Uhrzeigersinn) */
  outline: Ring;
  levels: number;
}

/** Tiefgaragen unter (bzw. am) Gebäude, gebäudelokal; `outline` = Gebäudeumriss aus `basementBase` */
export function garagesUnder(b: Placed, outline: Ring[], objects: readonly { type: string }[]): GarageUnder[] {
  const loc = localOf(b);
  const foot = footprintPolys(outline);
  const out: GarageUnder[] = [];
  for (const o of objects as { type: string; properties?: unknown; footprint?: { type: string } }[]) {
    if (!isUndergroundGarage(o) || o.footprint.type !== 'polygon') continue;
    const w = worldOf(o);
    const gl = ccw(o.footprint.polygon.map((p) => loc(w(p))));
    if (gl.length < 3) continue;
    if (safeIntersectionArea(foot, [closeRing(gl)]) < 1) continue;
    out.push({ o, outline: gl, levels: Math.max(1, Math.round(Number(o.properties.numberOfStoreys ?? 1))) });
  }
  return out;
}

export type MeshesOf = (b: Building) => readonly MeshData[] | undefined;
const storedMeshes: MeshesOf = (b) => (b.detailing.type === 'detailed' ? b.detailing.meshDatas : undefined);

/** gewählte Nebenraumzone je Gebäudeobjekt (die Wahl rechnet mehrere Garagenlayouts) */
const zoneMemo = new WeakMap<object, { key: string; zone: CellarZone }>();

export interface BuildingBasement {
  outline: Ring[];
  cores: Ring[];
  units: number;
  garages: GarageUnder[];
  /** Kerne anderer Gebäude in der gemeinsamen Tiefgarage (gebäudelokal) */
  otherCores: Ring[];
  /** Rampe mit Belegungs- und Rangierzonen (gebäudelokal) */
  rampBlock: Ring[];
  zone: CellarZone;
}

/**
 * UG-Grundlage eines Gebäudes: Tiefgaragen darunter und Nebenraumzone des 1. UG (gebäudelokal); null ohne Untergeschoss.
 * @param meshesOf meshDatas des Gebäudes (Vorgabe: die gespeicherten; der Server rechnet fehlende nach)
 */
export function buildingBasement(b: Building, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): BuildingBasement | null {
  if (b.type !== 'building' || b.detailing.type !== 'detailed') return null;
  const base = basementBase(meshesOf(b));
  if (!base) return null;
  const garages = garagesUnder(b, base.outline, objects);
  if (!garages.length) return null;
  const loc = localOf(b);
  const toLoc = (o: Parking) => {
    const w = worldOf(o);
    return (q: V) => loc(w(q));
  };
  const otherCores = garages
    .flatMap((g) => (g.o.properties.garage?.cores ?? []).map((k) => k.map(toLoc(g.o))))
    .filter((k) => !base.cores.some((c) => Math.hypot(centroidOf(c)[0] - centroidOf(k)[0], centroidOf(c)[1] - centroidOf(k)[1]) < 0.5));
  const rampBlock = garages.flatMap((g) => {
    const p = g.o.properties;
    if (!p.garage?.ramp || p.garage.ramp.length !== 4) return [];
    const z = rampZones(p.garage.ramp, Math.max(p.aisleWidth ?? 6.5, 5.5));
    return [z.occupied, ...z.maneuvering].map((r) => r.map(toLoc(g.o)));
  });
  // Nebenräume: bei einer vom Generator geplanten Garage aus deren Restflächen (garageRooms), sonst an den Kernen
  const planned = garages.find((g) => g.o.properties.garage);
  let zone: CellarZone;
  if (planned) {
    const gr = garageRooms(planned.o, objects, meshesOf);
    const mine = gr.byBuilding.get(b.id);
    const inv = (q: V) => loc(q);
    zone = mine
      ? { rooms: mine.rooms.map((r) => ({ ...r, ring: ccw(r.ring.map((q) => inv(toV(q)))) })), cellars: mine.cellars, bikes: mine.bikes, technical: mine.technical }
      : { rooms: [], cellars: { needed: cellarUnitsOf(b, base.units), placed: 0 }, bikes: { spaces: base.units * BIKES_PER_UNIT, placed: 0 }, technical: false };
  } else zone = cellarZone(base.outline, base.cores, base.units, [...base.cores, ...otherCores, ...rampBlock], undefined, cellarUnitsOf(b, base.units));
  return { ...base, garages, otherCores, rampBlock, zone };
}

/** Räume der Nebenraumzone, die Stellplatzfläche belegen (die Abteile liegen im Abteilraum) */
export const zoneObstacles = (z: CellarZone): BasementRoom[] => z.rooms.filter((r) => r.kind !== 'cellar');

/**
 * Wohnungen des Gebäudes, die ein Kellerabteil brauchen (Nutzer 20.11.2026): nur Wohnungen ohne Abstellraum im Grundriss.
 * Die Zahl steht am Gebäude (`properties.cellarUnits`, von der App aus den Detailgrundrissen gesetzt). Ohne Angabe gilt 0 –
 * der Grundrissgenerator plant den Abstellraum in der Wohnung; ob er überall gelingt, zeigt erst die Grundrissberechnung.
 */
export function cellarUnitsOf(b: { properties?: unknown }, units: number): number {
  const n = Number((b.properties as { cellarUnits?: unknown } | undefined)?.cellarUnits);
  return Number.isFinite(n) ? Math.max(0, Math.min(units, Math.round(n))) : 0;
}

// ---------------- Nebenräume der Garage: Restflächen zuerst ----------------
// Nutzer 20.11.2026: Vorrang haben Stellplätze und durchgehende Fahrgassen. Die Garage wird deshalb zuerst ohne Nebenräume
// geplant; Hausanschluss, Technik und Kellerabteile kommen dann in die Restflächen (hinter und neben den Kernen, in Ecken),
// nach der Nähe zum Kern. Ein Raum gilt nur, wenn danach noch jeder Stellplatz erreichbar ist. Reichen die Restflächen nicht,
// weichen die Stellplätze, die den Kernen am nächsten liegen (je Stellplatz zwei Abteile). Der Fahrradraum nimmt nur, was übrig
// bleibt – er kann auch ebenerdig liegen.

/** Raster der Abteile im Rahmen der Garage: zwei Spalten von 2,0 m an einem Stichgang von 1,0 m (Periode 5 m), Reihen 2,0 m */
const MODULE_PERIOD = 2 * CELLAR_W + AISLE_W;

export interface GarageRoom extends BasementRoom {
  /** Gebäude, dem der Raum zugeordnet ist */
  building: string;
}
export interface GarageRooms {
  rest: GarageLayout;
  first: GarageLayout;
  /** alle Nebenräume (Weltkoordinaten) */
  rooms: GarageRoom[];
  obstacles: V[][];
  displaced: number;
  byBuilding: Map<string, { rooms: GarageRoom[]; cellars: { needed: number; placed: number }; bikes: { spaces: number; placed: number }; technical: boolean }>;
}

const roomsMemo = new WeakMap<object, { key: string; value: GarageRooms }>();

export function garageRooms(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): GarageRooms {
  const pr = p.properties;
  const tw = worldOf(p);
  const outline = (p.footprint.type === 'polygon' ? p.footprint.polygon : []).map(tw);
  const cores = (pr.garage?.cores ?? []).map((k) => k.map(tw));
  const ramp = pr.garage?.ramp ? pr.garage.ramp.map(tw) : null;
  const props = { spotWidth: pr.spotWidth, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth };
  const aisle = Math.max(pr.aisleWidth ?? 6.5, 5.5);
  // Gebäude über dieser Garage: Einheiten und Kerne (Welt)
  const houses: { id: string; units: number; cellars: number; cores: P[] }[] = [];
  for (const b of objects as Building[]) {
    if (b.type !== 'building' || b.detailing.type !== 'detailed' || houses.some((h) => h.id === b.id)) continue; // der Generator reicht Gebäude doppelt herein
    const base = basementBase(meshesOf(b));
    if (!base || !garagesUnder(b, base.outline, objects).some((g) => g.o.id === p.id)) continue;
    const w = worldOf(b);
    houses.push({ id: b.id, units: base.units, cellars: cellarUnitsOf(b, base.units), cores: base.cores.map((c) => { const q = w(toV(centroidOf(c))); return [q.x, q.y] as P; }) });
  }
  const key = JSON.stringify([outline, cores, ramp, props, houses]);
  const memo = roomsMemo.get(p);
  if (memo?.key === key) return memo.value;

  const rest = garageLayout(outline, cores, ramp, props);
  const byBuilding: GarageRooms['byBuilding'] = new Map(houses.map((h) => [h.id, { rooms: [], cellars: { needed: h.cellars, placed: 0 }, bikes: { spaces: h.units * BIKES_PER_UNIT, placed: 0 }, technical: false }]));
  const done = (value: GarageRooms) => {
    roomsMemo.set(p, { key, value });
    return value;
  };
  const units = houses.reduce((s0, h) => s0 + h.units, 0);
  if (!units || outline.length < 3) return done({ rest, first: rest, rooms: [], obstacles: [], displaced: 0, byBuilding });

  // Kerne der Gebäude; ohne Kern in der Garage zählt der Abstand zum nächsten Garagenkern
  const anchors: { at: P; house: string }[] = houses.flatMap((h) => h.cores.map((c) => ({ at: c, house: h.id })));
  const near = (q: V) => {
    let best = anchors[0];
    let d = Infinity;
    for (const a of anchors) {
      const dd = Math.hypot(a.at[0] - q.x, a.at[1] - q.y);
      if (dd < d) { d = dd; best = a; }
    }
    return { d, house: best?.house ?? houses[0]!.id };
  };

  // feste Sperrflächen: Kerne, Rampe mit Zonen, Stellplätze mit der Fahrgasse davor
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, aisle) : null;
  const blockers: V[][] = [...cores, ...(zones ? [zones.occupied, ...zones.maneuvering] : [])];
  for (const sp of rest.spots) {
    const n = aisleDir(sp);
    blockers.push(sp, [sp[0], sp[1], { x: sp[1].x + n.x * aisle, y: sp[1].y + n.y * aisle }, { x: sp[0].x + n.x * aisle, y: sp[0].y + n.y * aisle }]);
  }
  const boxes = blockers.map((q) => ({ q, x0: Math.min(...q.map((v) => v.x)), x1: Math.max(...q.map((v) => v.x)), y0: Math.min(...q.map((v) => v.y)), y1: Math.max(...q.map((v) => v.y)) }));
  const outlineRing: Ring = outline.map((q) => [q.x, q.y]);
  const admissible = (m: V[]) => {
    // Ecken dürfen auf dem Umriss liegen (Räume an der Grenze): 3 cm nach innen geprüft
    const cx = m.reduce((a0, q) => a0 + q.x, 0) / m.length, cy = m.reduce((a0, q) => a0 + q.y, 0) / m.length;
    for (const q of m) {
      const l = Math.hypot(cx - q.x, cy - q.y) || 1;
      if (!pointInRing([q.x + ((cx - q.x) / l) * 0.03, q.y + ((cy - q.y) / l) * 0.03], outlineRing)) return false;
    }
    const x0 = Math.min(...m.map((v) => v.x)), x1 = Math.max(...m.map((v) => v.x)), y0 = Math.min(...m.map((v) => v.y)), y1 = Math.max(...m.map((v) => v.y));
    for (const b of boxes) if (b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1 && convexOverlap(m, b.q, 0.02)) return false;
    return true;
  };
  // Modulraster im Rahmen der Garage, beide Richtungen des Stichgangs; es gilt die Richtung mit mehr Modulen nahe den Kernen
  const ang = mainAngle(outline);
  const cosA = Math.cos((ang * Math.PI) / 180), sinA = Math.sin((ang * Math.PI) / 180);
  const toW = (x: number, y: number): V => ({ x: x * cosA - y * sinA, y: x * sinA + y * cosA });
  const loc = outline.map((q) => ({ x: q.x * cosA + q.y * sinA, y: -q.x * sinA + q.y * cosA }));
  const lx0 = Math.min(...loc.map((q) => q.x)), lx1 = Math.max(...loc.map((q) => q.x)), ly0 = Math.min(...loc.map((q) => q.y)), ly1 = Math.max(...loc.map((q) => q.y));
  type Mod = { ring: V[]; d: number; house: string; col: number; row: number; strip?: boolean };
  const NEAR_M = 30;
  const modules = (swap: boolean): Mod[] => {
    const out: Mod[] = [];
    const [u0, u1, v0, v1] = swap ? [ly0, ly1, lx0, lx1] : [lx0, lx1, ly0, ly1];
    let col = 0;
    for (let u = u0 + 0.15; u + CELLAR_W <= u1 - 0.15; u += MODULE_PERIOD)
      for (const off of [0, CELLAR_W + AISLE_W]) {
        col++;
        const ua = u + off;
        if (ua + CELLAR_W > u1 - 0.15) continue;
        let row = 0;
        for (let v = v0 + 0.15; v + CELLAR_W <= v1 - 0.15; v += CELLAR_W, row++) {
          const c: [number, number][] = [[ua, v], [ua + CELLAR_W, v], [ua + CELLAR_W, v + CELLAR_W], [ua, v + CELLAR_W]];
          const ring = c.map(([a, b]) => (swap ? toW(b, a) : toW(a, b)));
          if (swap) ring.reverse();
          const mid = { x: (ring[0].x + ring[2].x) / 2, y: (ring[0].y + ring[2].y) / 2 };
          const n = near(mid);
          if (n.d > NEAR_M || !admissible(ring)) continue;
          out.push({ ring, d: n.d, house: n.house, col, row });
        }
      }
    return out;
  };
  // Bandlayout: Nebenräume nur in die Randstreifen hinter eingerückten Kernen (Nutzer 20.11.2026: unzugängliche Randflächen
  // werden Keller); was dort nicht unterkommt, nimmt weiter unten die Stellplätze neben den Kernen. Ohne Randstreifen (andere
  // Layouts) wie bisher alle Restflächen.
  const strips = rest.strips ?? [];
  // Abteile im Randstreifen: Reihen entlang der Grenze, 2,0 m tief und 2,0 m breit. Ab 5 m Streifentiefe zwei Reihen (an der
  // Grenze und an der Stellplatzreihe) mit dem Gang dazwischen, darunter eine Reihe an der Grenze mit dem Gang davor.
  const stripCells = (): Mod[] => {
    const out: Mod[] = [];
    strips.forEach((q, si) => {
      const [A, B, , D] = q;
      const L = Math.hypot(B.x - A.x, B.y - A.y), g = Math.hypot(D.x - A.x, D.y - A.y);
      if (L < CELLAR_W || g < CELLAR_W) return;
      const u = { x: (B.x - A.x) / L, y: (B.y - A.y) / L }, v = { x: (D.x - A.x) / g, y: (D.y - A.y) / g };
      const mid = (p0: V, p1: V) => ({ x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 });
      const wallAtA = distToPolygonBoundary(mid(A, B), outline) <= distToPolygonBoundary(mid(D, q[2]), outline);
      const depth = g >= 2 * CELLAR_W + AISLE_W ? CELLAR_W : Math.min(g, Math.max(CELLAR_W, g - AISLE_W));
      const len = Math.max(CELLAR_W, Math.ceil((CELLAR_M2 / depth) * 10) / 10);
      const rows = g >= 2 * CELLAR_W + AISLE_W ? [0, g - CELLAR_W] : [wallAtA ? 0 : g - depth];
      rows.forEach((v0, ri) => {
        let k = 0;
        for (let t = 0.15; t + len <= L - 0.15; t += len, k++) {
          const at = (du: number, dv: number): V => ({ x: A.x + u.x * du + v.x * dv, y: A.y + u.y * du + v.y * dv });
          const ring = [at(t, v0), at(t + len, v0), at(t + len, v0 + depth), at(t, v0 + depth)];
          const n = near(mid(ring[0], ring[2]));
          if (!admissible(ring)) continue;
          out.push({ ring, d: n.d, house: n.house, col: 1000 + si * 2 + ri, row: k, strip: true });
        }
      });
    });
    return out;
  };
  // Bandlayout: Nebenräume nur in die Randstreifen hinter eingerückten Kernen (Nutzer 20.11.2026: unzugängliche Randflächen
  // werden Keller); was dort nicht unterkommt, nimmt weiter unten die Stellplätze neben den Kernen. Ohne Bandlayout wie bisher
  // alle Restflächen im Modulraster.
  let cand: Mod[];
  if (rest.strips) cand = stripCells().sort((x, y) => x.d - y.d);
  else {
    const ma = modules(false), mb = modules(true);
    cand = (mb.length > ma.length ? mb : ma).sort((x, y) => x.d - y.d);
  }

  // Bedarf in Modulen: Hausanschluss, Technik, Abteile (je Gebäude), Fahrrad
  const rooms: GarageRoom[] = [];
  const taken: Mod[] = [];
  const quota = new Map(houses.map((h) => [h.id, h.cellars]));
  let utility = Math.ceil(UTILITY_M2 / CELLAR_M2);
  let technical = Math.ceil(technicalM2(units) / CELLAR_M2);
  let cellarsLeft = houses.reduce((s0, h) => s0 + h.cellars, 0);
  let no = 0;
  const kindOf = (m: Mod): { kind: BasementRoomKind; house: string } | null => {
    if (utility > 0) { utility--; return { kind: 'utility', house: m.house }; }
    if (technical > 0) { technical--; return { kind: 'technical', house: m.house }; }
    if (cellarsLeft > 0) {
      // dem Gebäude des nächsten Kerns, solange es Abteile braucht, sonst dem mit dem größten Rest
      const h = (quota.get(m.house) ?? 0) > 0 ? m.house : [...quota].sort((x, y) => y[1] - x[1])[0]![0];
      quota.set(h, (quota.get(h) ?? 0) - 1);
      cellarsLeft--;
      return { kind: 'cellar', house: h };
    }
    return null;
  };
  const stillAll = (list: Mod[]) => reachableWith(outline, cores, ramp, props, list.map((m) => m.ring), rest.spots).length === rest.spots.length;
  const need = () => utility + technical + cellarsLeft;
  const accepted: Mod[] = [];
  const tryAdd = (chunk: Mod[]): void => {
    if (!chunk.length) return;
    if (stillAll([...accepted, ...chunk])) accepted.push(...chunk);
    else if (chunk.length > 1) {
      tryAdd(chunk.slice(0, chunk.length >> 1));
      tryAdd(chunk.slice(chunk.length >> 1));
    }
  };
  // Räume schließen an: an die Wand, an einen Kern oder (über den Stichgang) an einen schon gesetzten Raum – keine einzelnen
  // Abteile mitten im Fahrbereich
  const rectDist = (m: V[], q: V[]) => polygonDistance(m, q);
  const attached = (m: Mod, set: Mod[]) =>
    !!m.strip || cores.some((c) => rectDist(m.ring, c) <= 0.8) || distToOutline(m.ring) <= 0.8 || set.some((o) => rectDist(m.ring, o.ring) <= AISLE_W + 0.1);
  const distToOutline = (m: V[]) => Math.min(...m.map((q) => distToPolygonBoundary(q, outline)));
  let pool = cand;
  const fill = (count: number): Mod[] => {
    const added: Mod[] = [];
    let progress = true;
    while (added.length < count && progress && pool.length) {
      progress = false;
      const chunk: Mod[] = [];
      const later: Mod[] = [];
      const want = Math.min(12, count - added.length);
      for (const m of pool) (chunk.length < want && attached(m, [...accepted, ...chunk]) ? chunk : later).push(m);
      pool = later;
      if (chunk.length) {
        const before = accepted.length;
        tryAdd(chunk);
        added.push(...accepted.slice(before));
        progress = true;
      }
    }
    return added;
  };
  fill(need());
  const label: Record<string, string> = { utility: 'Utility connection room', technical: 'Plant room', cellar: 'Cellar', bike: 'Bicycle room' };
  const emit = (m: Mod, kind: BasementRoomKind, house: string) => {
    const ring = m.ring.map((q) => [q.x, q.y] as P);
    rooms.push({ kind, ring, area: Math.round(Math.abs(ringArea(ring)) * 10) / 10, label: label[kind]!, building: house, ...(kind === 'cellar' ? { no: ++no } : {}) });
    taken.push(m);
  };
  for (const m of accepted) {
    const k = kindOf(m);
    if (k) emit(m, k.kind, k.house);
  }
  // Rest des Bedarfs: die Stellplätze nächst den Kernen weichen (je Stellplatz zwei Abteile hintereinander, schräge einer)
  const removed = new Set<number>();
  if (need() > 0) {
    const order = rest.spots.map((sp, i) => ({ i, sp, n: near({ x: (sp[0].x + sp[2].x) / 2, y: (sp[0].y + sp[2].y) / 2 }) })).sort((x, y) => x.n.d - y.n.d);
    for (const o of order) {
      if (need() <= 0) break;
      const sp = o.sp;
      const u = { x: sp[1].x - sp[0].x, y: sp[1].y - sp[0].y };
      const wl = Math.hypot(u.x, u.y);
      const back = { x: sp[3].x - sp[0].x, y: sp[3].y - sp[0].y };
      const dl = Math.hypot(back.x, back.y);
      const square = Math.abs(u.x * back.x + u.y * back.y) < 0.05 * wl * dl;
      if (wl < CELLAR_W) continue;
      const ux = { x: u.x / wl, y: u.y / wl }, bx = { x: back.x / dl, y: back.y / dl };
      // Abteile in voller Stellplatzbreite: benachbarte weichende Plätze ergeben geschlossene Reihen mit dem Stichgang dazwischen
      const o0 = sp[0];
      const cell = (t: number): V[] => [0, 1, 2, 3].map((k) => ({ x: o0.x + ux.x * (k === 1 || k === 2 ? wl : 0) + bx.x * (t + (k >= 2 ? CELLAR_W : 0)), y: o0.y + ux.y * (k === 1 || k === 2 ? wl : 0) + bx.y * (t + (k >= 2 ? CELLAR_W : 0)) }));
      const cells = square && dl >= 2 * CELLAR_W + AISLE_W - 0.01 ? [cell(dl - CELLAR_W), cell(dl - 2 * CELLAR_W - AISLE_W)] : square && dl >= CELLAR_W ? [cell(dl - CELLAR_W)] : [];
      if (!cells.length) continue;
      removed.add(o.i);
      for (const ring of cells) {
        const m: Mod = { ring, d: o.n.d, house: o.n.house, col: -1, row: -1 };
        const k = kindOf(m);
        if (k) emit(m, k.kind, k.house);
      }
    }
  }
  // Fahrradraum: nur aus weiteren Restflächen (ohne Stellplätze zu verdrängen)
  const bikeModules = Math.ceil((units * BIKES_PER_UNIT * BIKE_M2) / CELLAR_M2);
  const bikeMods: Mod[] = fill(bikeModules);
  for (const m of bikeMods) emit(m, 'bike', m.house);

  // Hausanschluss, Technik und Fahrrad: Module einer Spalte in Folge zu einem Raum zusammenfassen
  const merged: GarageRoom[] = [];
  const idxOf = new Map(taken.map((m, i) => [m, i]));
  const used = new Set<number>();
  taken.forEach((m, i) => {
    const r = rooms[i]!;
    if (used.has(i)) return;
    if (r.kind === 'cellar' || m.col < 0) { merged.push(r); return; }
    const run = [i];
    for (let row = m.row + 1; ; row++) {
      const nx = taken.find((q) => q.col === m.col && q.row === row && rooms[idxOf.get(q)!]!.kind === r.kind && rooms[idxOf.get(q)!]!.building === r.building && !used.has(idxOf.get(q)!));
      if (!nx) break;
      run.push(idxOf.get(nx)!);
    }
    if (taken.some((q) => q.col === m.col && q.row === m.row - 1 && rooms[idxOf.get(q)!]!.kind === r.kind && rooms[idxOf.get(q)!]!.building === r.building && !used.has(idxOf.get(q)!))) return; // beginnt weiter vorn
    run.forEach((k) => used.add(k));
    const a0 = taken[run[0]!]!.ring, a1 = taken[run[run.length - 1]!]!.ring;
    // Modulraster: die Folge läuft quer zur ersten Kante, im Randstreifen entlang der ersten Kante
    const ring = m.strip ? [a0[0], a1[1], a1[2], a0[3]] : [a0[0], a0[1], a1[2], a1[3]];
    const rr = ring.map((q) => [q.x, q.y] as P);
    merged.push({ ...r, ring: rr, area: Math.round(Math.abs(ringArea(rr)) * 10) / 10 });
  });
  taken.forEach((_, i) => { if (!used.has(i) && rooms[i]!.kind !== 'cellar' && taken[i]!.col >= 0 && !merged.includes(rooms[i]!)) merged.push(rooms[i]!); });

  for (const r of merged) {
    const e = byBuilding.get(r.building);
    if (!e) continue;
    e.rooms.push(r);
    if (r.kind === 'cellar') e.cellars.placed++;
    if (r.kind === 'technical') e.technical = true;
    if (r.kind === 'bike') e.bikes.placed = Math.min(e.bikes.spaces, e.bikes.placed + Math.floor(r.area / BIKE_M2));
  }
  const first: GarageLayout = removed.size ? { ...rest, spots: rest.spots.filter((_, i) => !removed.has(i)) } : rest;
  return done({ rest, first, rooms: merged, obstacles: merged.map((r) => r.ring.map(toV)), displaced: removed.size, byBuilding });
}

export interface GarageLevels {
  /** Layout des 1. UG ohne die Nebenraumzone der Gebäude darüber (Weltkoordinaten) */
  first: GarageLayout;
  /** Layout der tieferen UG (Weltkoordinaten) */
  rest: GarageLayout;
  levels: number;
  /** Stellplätze aller Ebenen */
  spots: number;
  /** Plätze, die im 1. UG gegenüber dem vollen Layout entfallen */
  displaced: number;
  /** Nebenräume im 1. UG (Weltkoordinaten, konvexe Rechtecke) */
  obstacles: V[][];
}

/**
 * Die Tiefgarage eines vom Generator geplanten Parkobjekts je Ebene: das 1. UG mit der Nebenraumzone der Gebäude darüber
 * als Hindernis, tiefere UG voll. Ohne Gebäude mit Untergeschoss darüber sind beide Layouts gleich. null ohne Garagenplanung.
 */
export function garageLevels(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): GarageLevels | null {
  const pr = p.properties;
  if (p.footprint.type !== 'polygon' || !pr.garage || pr.type === 'ground-parking') return null;
  const tw = worldOf(p);
  const outline = p.footprint.polygon.map(tw);
  const cores = pr.garage.cores.map((k) => k.map(tw));
  const ramp = pr.garage.ramp ? pr.garage.ramp.map(tw) : null;
  const props = { spotWidth: pr.spotWidth, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth };
  const levels = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
  const gr = isUndergroundGarage(p) ? garageRooms(p, objects, meshesOf) : null;
  const rest = gr ? gr.rest : garageLayout(outline, cores, ramp, props);
  const first = gr ? gr.first : rest;
  const obstacles: V[][] = gr ? gr.obstacles : [];
  return { first, rest, levels, spots: first.spots.length + rest.spots.length * (levels - 1), displaced: rest.spots.length - first.spots.length, obstacles };
}
