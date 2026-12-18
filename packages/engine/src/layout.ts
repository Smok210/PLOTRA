/**
 * Candidate generation and selection for a generative zone.
 * Works in the zone-local frame (zone polygon as given, unrotated).
 *
 * Model: every zone side i (vertex i -> i+1) may carry a building centreline at depth/2 from the edge
 * ("ring" = polygon inset by depth/2). A topology assigns each side occupied/empty and each vertex a state:
 *   join  – both sides belong to the same building (corner module)
 *   prev / next – the building on that side passes through the corner (extends to the zone edge),
 *                 the other one stops with a 4.5 m gap
 *   point – a point house sits in the corner, both neighbours keep a 4.5 m gap
 *   none  – free corner
 * Runs of joined sides become slab (1 side), L (2), U (≥3) or O (closed ring) buildings.
 */
import { siteBound, siteStats, siteTerms } from './siteRules.js';
import { PLAN } from './defaults.js';
import { officeSpec } from './office.js';
import { activeMix, isResidentialUse } from './useMix.js';
import { lodgingSpec } from './lodging.js';
import { structurePlannable } from './officeStructure.js';
import {
  add,
  cross,
  dist,
  distToPolygonBoundary,
  dominantAngle,
  dot,
  insetPolygon,
  interiorAngle,
  mul,
  norm,
  perp,
  pointInPolygon,
  pointInPolygonTol,
  polygonArea,
  polygonDistance,
  polygonInside,
  polylineLength,
  rayCast,
  rotate,
  segmentRect,
  sub,
  v,
  clipPolygon,
  ensureCCW,
  type V,
} from './geometry.js';
import type { Rng } from './random.js';
import type { Compass } from './stack.js';
import { rowLayouts } from './rows.js';
import { segmentRun, type SegBlock } from './segmentation.js';
import { laubengangFor } from './typologies.js';
import type { BlockPlanConfig, GenerateOnParcelInputs } from './types.js';

export type Shape = 'slab' | 'L' | 'U' | 'O' | 'point';

export interface LayoutBuilding {
  shape: Shape;
  /** zone-local centreline; closed rings repeat the first point at the end */
  points: V[];
  closed: boolean;
  width: number;
  blocks: SegBlock[];
  parts: { quad: V[]; dir: V }[];
  perFloor: number;
}

export interface Layout {
  buildings: LayoutBuilding[];
}

export interface ScoredLayout extends Layout {
  /** storeys per building (with `blockFloors`: the lowest section) */
  floors: number[];
  /** storeys per section (block) of each building, once the Abstandsflächen were fitted per section */
  blockFloors?: number[][];
  /**
   * Staffel je Abschnitt (Dok. 126): das oberste Geschoss springt auf `sides` (Himmelsrichtung in Weltkoordinaten) um `depth` zurück.
   * Gilt nur, solange der Abschnitt `f` Geschosse hat; der Generator setzt sie statt ein Geschoss zu streichen.
   */
  blockStaffel?: (StaffelCut | null)[][];
  /** Dok. 126: Seiten je Abschnitt ("i:k"), die im Staffelgeschoss bündig bleiben – aus der Kernprobe bei der Wahl */
  staffelBlocked?: Map<string, Set<Compass>>;
  /** Dok. 126: Abschnitte (i:k), deren Staffel eine Fläche hinter die Straßenmitte holt */
  staffelStreet?: Set<string>;
  /**
   * Dok. 126: echte Form des Staffelgeschosses eines Abschnitts (Kern an der Fassade bündig, Giebel- und Eckregeln wie in 3D) aus der
   * Kernprobe, im Rahmen der Anordnung; fehlt = Rechenmodell (Rechteck ringsum eingerückt). null = so nicht planbar.
   */
  staffelShape?: (i: number, k: number, cut: StaffelCut) => V[][] | null;
  gfa: number;
  score: number;
}

/** Staffel eines Abschnitts im Generator (Dok. 126) */
export interface StaffelCut {
  depth: number;
  sides: Compass[];
  /** Geschosszahl des Abschnitts, für die die Staffel gilt */
  f: number;
}

type VState = 'join' | 'prev' | 'next' | 'point' | 'none';

export interface PointSpec {
  length: number;
  width: number;
  blocks: { typologyId: string; length: number }[];
}

export function pointHouseSpec(variant: GenerateOnParcelInputs['pointHouseVariant']): PointSpec {
  switch (variant) {
    case 'pointHouse16m':
      return { length: 25, width: 16, blocks: [{ typologyId: 'AO2_a', length: 12.5 }, { typologyId: 'AO2_a', length: 12.5 }] };
    case 'pointHouse17m':
      return { length: 18, width: 17, blocks: [{ typologyId: 'AO4_a', length: 18 }] };
    case 'pointHouse24m':
      // Dok. 78 G3: Punkthaus-Hochhaus – Hochhauskern K2-F2 mit U-Flur und Windmühle aus sechs Wohnungen (floorplan.ts layoutPointHH)
      return { length: 24, width: 24, blocks: [{ typologyId: 'AO4_a', length: 24 }] };
    default:
      return { length: 19, width: 18, blocks: [{ typologyId: 'AO4_a', length: 19 }] };
  }
}

/**
 * Bürohaus statt Würfel (Nutzer 15.12.2026): Büro-Punkthaus als großes Rechteck 40,50 × 24,30 m (5 × 3 Stützfelder à 8,10 m) mit
 * innenliegendem Kern in der Mittelzone – Regelgeschoss ≈ 980 m², als Hochhaus oder kompakter Solitär.
 */
export const OFFICE_POINT: PointSpec = { length: 40.5, width: 24.3, blocks: [{ typologyId: 'AO4_a', length: 40.5 }] };

/**
 * A/V-Verhältnis einer Anordnung (m²/m³): Hüllfläche (Fassaden über die Höhe + Dach + Boden) je Bauvolumen. Fassadenlänge aus der
 * Mittellinie: offene Baukörper 2 × Länge + 2 × Tiefe, Ringe 2 × Länge (innen und außen).
 */
export function envelopeRatio(l: Layout, floors: readonly number[], inputs: Pick<GenerateOnParcelInputs, 'firstFloorHeight' | 'floorHeight'>): number {
  let A = 0, V = 0;
  l.buildings.forEach((b, i) => {
    const f = Math.max(1, floors[i] ?? 1);
    const H = inputs.firstFloorHeight + (f - 1) * inputs.floorHeight;
    let L = 0;
    for (let k = 0; k + 1 < b.points.length; k++) L += Math.hypot(b.points[k + 1]!.x - b.points[k]!.x, b.points[k + 1]!.y - b.points[k]!.y);
    const facade = b.closed ? 2 * L : 2 * L + 2 * b.width;
    A += facade * H + 2 * b.perFloor;
    V += b.perFloor * H;
  });
  return V > 0 ? A / V : 1;
}
/** Kompaktheitsterm für Büro (stark gewichtet): 2 × A/V + 0,03 je Gebäude; für andere Nutzungen 0 */
export function officeCompactTerm(l: Layout, floors: readonly number[], inputs: GenerateOnParcelInputs): number {
  // Bürokörper aus dem Raumprogramm (keepFloors) treffen ihre Fläche genau – dort entscheidet die Fläche, nicht die Hülle
  if (!officeSpec(inputs.use)?.workplaces || inputs.keepFloors || (inputs as { targetNia?: number }).targetNia) return 0;
  return 2 * envelopeRatio(l, floors, inputs) + 0.03 * l.buildings.length;
}

export function maxStories(inputs: GenerateOnParcelInputs): number {
  if (inputs.maxHeight < inputs.firstFloorHeight) return 0;
  if (inputs.floorHeight <= 0) return 1;
  return Math.floor((inputs.maxHeight - inputs.firstFloorHeight) / inputs.floorHeight + 1e-9) + 1;
}

export function floorBounds(inputs: GenerateOnParcelInputs): { lo: number; hi: number } {
  const hi = Math.max(0, Math.min(Math.floor(inputs.averageNumberOfFloorsMax), maxStories(inputs)));
  const lo = Math.max(1, Math.min(Math.ceil(inputs.averageNumberOfFloorsMin), hi));
  return { lo, hi };
}

function buildingParts(points: V[], closed: boolean, w: number): { quad: V[]; dir: V }[] {
  const parts: { quad: V[]; dir: V }[] = [];
  const m = points.length - 1;
  for (let i = 0; i < m; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (dist(a, b) < 1e-6) continue;
    const extA = closed || i > 0 ? w / 2 : 0;
    const extB = closed || i < m - 1 ? w / 2 : 0;
    parts.push({ quad: segmentRect(a, b, w, extA, extB), dir: norm(sub(b, a)) });
  }
  return parts;
}

/** Exact outline pieces (mitred at the corners) – for the inside-zone test; setbacks keep the rectangles. */
export function mitredParts(points: V[], closed: boolean, w0: number | readonly number[]): { quad: V[]; dir: V }[] {
  // segments of the centreline (zero-length ones dropped); Tiefe je Schenkel: jede Seite mit ihrer eigenen Tiefe (Liste je
  // Segment der Mittellinie, fehlende Einträge erben den letzten Wert)
  const segs: [V, V][] = [];
  const ws: number[] = [];
  const wAt = (i: number): number => (typeof w0 === 'number' ? w0 : w0.length ? w0[Math.min(i, w0.length - 1)] : 13);
  for (let i = 0; i + 1 < points.length; i++)
    if (dist(points[i], points[i + 1]) >= 1e-6) {
      segs.push([points[i], points[i + 1]]);
      ws.push(wAt(i));
    }
  const m = segs.length;
  // corner point of the facade on side s (+1 left, −1 right) between segment i−1 and i: intersection of the two offset
  // lines (mitre). Right-angled corners give the same rectangles as before; oblique corners no longer overshoot.
  const side = (k: number, sgn: number) => {
    const [a, b] = segs[k];
    const d = norm(sub(b, a));
    const nrm = { x: -d.y * sgn, y: d.x * sgn };
    return { p: add(a, mul(nrm, ws[k] / 2)), d };
  };
  const miter = (k0: number, k1: number, sgn: number, at: V): V | null => {
    const A = side(k0, sgn);
    const B = side(k1, sgn);
    const den = A.d.x * B.d.y - A.d.y * B.d.x;
    if (Math.abs(den) < 0.05) return add(at, mul(sub(B.p, segs[k1][0]), 1)); // (almost) straight: plain offset
    const wv = sub(B.p, A.p);
    const t = (wv.x * B.d.y - wv.y * B.d.x) / den;
    const x = add(A.p, mul(A.d, t));
    return dist(x, at) <= 1.5 * Math.max(ws[k0], ws[k1]) ? x : null; // very sharp corners: no long spike
  };
  const rectCorner = (k: number, sgn: number, at: V, ext: number): V => {
    const S = side(k, sgn);
    return add(add(at, sub(S.p, segs[k][0])), mul(S.d, ext));
  };
  const parts: { quad: V[]; dir: V }[] = [];
  for (let k = 0; k < m; k++) {
    const [a, b] = segs[k];
    const d = norm(sub(b, a));
    const nrm = { x: -d.y, y: d.x };
    const hasPrev = closed || k > 0;
    const hasNext = closed || k < m - 1;
    const kp = (k - 1 + m) % m;
    const kn = (k + 1) % m;
    const aL = (hasPrev && miter(kp, k, 1, a)) || rectCorner(k, 1, a, hasPrev ? -ws[kp] / 2 : 0);
    const aR = (hasPrev && miter(kp, k, -1, a)) || rectCorner(k, -1, a, hasPrev ? -ws[kp] / 2 : 0);
    const bL = (hasNext && miter(k, kn, 1, b)) || rectCorner(k, 1, b, hasNext ? ws[kn] / 2 : 0);
    const bR = (hasNext && miter(k, kn, -1, b)) || rectCorner(k, -1, b, hasNext ? ws[kn] / 2 : 0);
    parts.push({ quad: [aR, bR, bL, aL], dir: d });
  }
  return parts;
}

export function makeBuilding(shape: Shape, points: V[], closed: boolean, w: number, blocks: SegBlock[]): LayoutBuilding {
  return {
    shape,
    points,
    closed,
    width: w,
    blocks,
    parts: buildingParts(points, closed, w),
    perFloor: polylineLength(points) * w,
  };
}

/** Clear distances between buildings: facing façades, gables/others, point houses (defaults). */
export interface Gaps {
  facing: number;
  gable: number;
  point: number;
  /** Clear width of courtyards inside one building (U/O); default = facing */
  courtyard?: number;
}
export const DEFAULT_GAPS: Gaps = { facing: PLAN.minFacing, gable: PLAN.minGap, point: PLAN.minPointGap };

/** Minimum required clear distance between two parts of different buildings. */
function requiredGap(a: LayoutBuilding, pa: { quad: V[]; dir: V }, b: LayoutBuilding, pb: { quad: V[]; dir: V }, gaps: Gaps): number {
  if (a.shape === 'point' && b.shape === 'point') return gaps.point;
  if (Math.abs(cross(pa.dir, pb.dir)) < 0.17) {
    // parallel: facing if the projections overlap by more than 3 m
    const proj = (q: V[]) => {
      const vals = q.map((p) => dot(p, pa.dir));
      return [Math.min(...vals), Math.max(...vals)];
    };
    const [a0, a1] = proj(pa.quad);
    const [b0, b1] = proj(pb.quad);
    const overlap = Math.min(a1, b1) - Math.max(a0, b0);
    if (overlap > 3) return gaps.facing;
  }
  return gaps.gable;
}

export function buildingsCompatible(a: LayoutBuilding, b: LayoutBuilding, gaps: Gaps = DEFAULT_GAPS): boolean {
  for (const pa of a.parts) {
    for (const pb of b.parts) {
      const need = requiredGap(a, pa, b, pb, gaps);
      if (polygonDistance(pa.quad, pb.quad) < need - 0.05) return false;
    }
  }
  return true;
}

export function buildingInside(b: LayoutBuilding, zone: V[], obstacles: V[][] = [], clearance = 0): boolean {
  // corners: the mitred outline (the rectangles of the parts overshoot oblique corners by up to w/2·tan(Δ))
  const outline = b.shape === 'point' || !b.points?.length ? b.parts : mitredParts(b.points, b.closed, b.width);
  if (!outline.every((p) => polygonInside(p.quad, zone, 0.1))) return false;
  // Obstacles (setback areas and footprints of existing neighbour buildings reaching into the zone); the new
  // building keeps its own setback depth (`clearance`) from them, so the areas do not overlap either
  // Begrenzungsrechteck-Vorfilter (Dok. 121 §7): Hindernisse weiter als `clearance` vom Teil brauchen weder Schnitt noch Abstand
  return (
    !obstacles.length ||
    b.parts.every((p) => {
      const pb = boxOf(p.quad);
      return obstacles.every((o) => {
        const ob = obstacleBox(o);
        if (ob.minX > pb.maxX + clearance || ob.maxX < pb.minX - clearance || ob.minY > pb.maxY + clearance || ob.maxY < pb.minY - clearance) return true;
        return clippedArea(o, p.quad) <= 0.5 && (clearance <= 0 || polygonDistance(p.quad, o) >= clearance - 0.05);
      });
    })
  );
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };
function boxOf(q: V[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of q) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}
/** Hindernisse sind feste Polygone je Zone: Rechteck einmal je Polygon */
const OBSTACLE_BOX = new WeakMap<V[], Box>();
function obstacleBox(o: V[]): Box {
  let b = OBSTACLE_BOX.get(o);
  if (!b) OBSTACLE_BOX.set(o, (b = boxOf(o)));
  return b;
}

/** area of polygon `subject` inside the convex quad `clip` */
function clippedArea(subject: V[], clip: V[]): number {
  const c = clipPolygon(ensureCCW(subject), ensureCCW(clip));
  return c.length >= 3 ? polygonArea(c) : 0;
}

// ---------------------------------------------------------------------------

interface ZoneCtx {
  zone: V[];
  n: number;
  angles: number[];
  sideLen: number[];
  dirs: V[];
  rings: Map<number, V[] | null>;
  /** zone sides that vanish in the ring of depth w (no building along them) */
  dropped: Map<number, Set<number>>;
  cfg: BlockPlanConfig;
  gaps: Gaps;
  obstacles: V[][];
  clearance: number;
  /** Teilungen je Mittellinie (gleiche Läufe kommen in vielen Topologien und Kappenzonen vor) */
  seg: Map<string, SegBlock[] | null>;
}

function makeCtx(zone: V[], cfg: BlockPlanConfig, gaps: Gaps = DEFAULT_GAPS, obstacles: V[][] = [], clearance = 0): ZoneCtx {
  const n = zone.length;
  const angles = zone.map((p, i) => interiorAngle(zone[(i - 1 + n) % n], p, zone[(i + 1) % n]));
  const sideLen = zone.map((p, i) => dist(p, zone[(i + 1) % n]));
  const dirs = zone.map((p, i) => norm(sub(zone[(i + 1) % n], p)));
  return { zone, n, angles, sideLen, dirs, rings: new Map(), dropped: new Map(), cfg, gaps, obstacles, clearance, seg: new Map() };
}

/**
 * Centreline ring of the buildings of depth w: the zone inset by w/2, one point per zone vertex (start of that side).
 * Short zone sides may vanish in the inset (Mickten 20.11.2026: two short kinks of a diagonal neighbour edge – before,
 * the whole ring was discarded then, and no slab, L or U fitted any more, only point houses). Now the surviving sides
 * keep their inset piece: the point of a vanished side is the start of the next surviving one, and `dropped` lists the
 * vanished sides – no building may run along them.
 */
function ring(ctx: ZoneCtx, w: number): V[] | null {
  if (ctx.rings.has(w)) return ctx.rings.get(w)!;
  const r = insetPolygon(ctx.zone, w / 2);
  let res: V[] | null = null;
  const dropped = new Set<number>();
  if (r && r.polygon.length === ctx.n && r.edgeSource.every((s, i) => s === i)) res = r.polygon;
  else if (r && r.polygon.length >= 3 && r.edgeSource.every((s, i) => i === 0 || s > r.edgeSource[i - 1])) {
    // edgeSource strictly increasing: the inset keeps the order of the sides (only some vanished)
    const startOf = new Map(r.edgeSource.map((e, j) => [e, r.polygon[j]] as const));
    res = new Array<V>(ctx.n);
    for (let v = 0; v < ctx.n; v++) {
      if (!startOf.has(v)) dropped.add(v);
      let k = v;
      while (!startOf.has(k % ctx.n)) k++;
      res[v] = startOf.get(k % ctx.n)!;
    }
  }
  ctx.rings.set(w, res);
  ctx.dropped.set(w, dropped);
  return res;
}

/** Point house placed in a convex corner. */
function cornerPointHouse(ctx: ZoneCtx, vtx: number, spec: PointSpec, occ: boolean[]): LayoutBuilding | null {
  const ang = ctx.angles[vtx];
  if (ang < 60 || ang > 135) return null;
  const n = ctx.n;
  const prevSide = (vtx - 1 + n) % n;
  const nextSide = vtx;
  const r = Math.max(spec.length, spec.width) / 2;
  const dIn = ctx.dirs[nextSide];
  const dPrevRev = mul(ctx.dirs[prevSide], -1);
  const bis = norm(add(dIn, dPrevRev));
  const half = (ang * Math.PI) / 360;
  const c = add(ctx.zone[vtx], mul(bis, r / Math.sin(half)));
  // orientation: along the free side, else the longer side
  let dir: V;
  const prevFree = !occ[prevSide];
  const nextFree = !occ[nextSide];
  if (prevFree && !nextFree) dir = ctx.dirs[prevSide];
  else if (nextFree && !prevFree) dir = ctx.dirs[nextSide];
  else dir = ctx.sideLen[prevSide] >= ctx.sideLen[nextSide] ? ctx.dirs[prevSide] : ctx.dirs[nextSide];
  return pointHouseAt(c, dir, spec, ctx.cfg);
}

export function pointHouseAt(c: V, dir: V, spec: PointSpec, cfg: BlockPlanConfig): LayoutBuilding {
  const a = sub(c, mul(dir, spec.length / 2));
  const b = add(c, mul(dir, spec.length / 2));
  const blocks: SegBlock[] = [];
  let cur = a;
  spec.blocks.forEach((bl, i) => {
    const nxt = add(cur, mul(dir, bl.length));
    blocks.push({
      centerline: [cur, nxt],
      widths: [spec.width],
      corner: false,
      startGable: i === 0,
      endGable: i === spec.blocks.length - 1,
      typologyId: bl.typologyId,
      length: bl.length,
    });
    cur = nxt;
  });
  void cfg;
  return makeBuilding('point', [a, b], false, spec.width, blocks);
}

interface Topology {
  occ: boolean[];
  vs: VState[];
}

/** `mustJoin`: nur Topologien mit einer Gebäudeecke ('join') an mindestens einer dieser Ecken (Kappenzonen, Dok. 66) –
 * schon in der Aufzählung, damit die Obergrenze `cap` nur gültige zählt */
function enumerateTopologies(ctx: ZoneCtx, allowPoint: boolean, cap: number, mustJoin?: boolean[]): Topology[] {
  const n = ctx.n;
  const out: Topology[] = [];
  // L/U corners: 80–110°. Spitze Ecken (< 80°) bekommt der Grundriss-Generator nicht geteilt (Mickten 20.11.2026:
  // L mit 77°-Ecke ohne Teilung; vgl. Trapezkern 14.11.) – dort entstehen zwei Zeilen statt eines L.
  // stumpf bis 105° (Grundriss-Prüfung 21.11.2026, Dok. 66: an einer 107°-Ecke lag der Kern im abgeschnittenen Stück, kein Plan)
  const canJoin = ctx.angles.map((a) => a >= 80 && a <= JOIN_MAX_DEG);
  const pointOk = ctx.angles.map((a) => allowPoint && a >= 60 && a <= 135);
  const restricted = n > 5;
  if (n > 12) {
    out.push({ occ: new Array(n).fill(true), vs: ctx.angles.map((_, i) => (canJoin[i] ? 'join' : 'prev') as VState) });
    return out;
  }
  const total = 1 << n;
  for (let mask = 1; mask < total; mask++) {
    const occ = Array.from({ length: n }, (_, i) => !!(mask & (1 << i)));
    if (mustJoin && !mustJoin.some((m, i) => m && canJoin[i] && occ[(i - 1 + n) % n] && occ[i])) continue;
    const options: VState[][] = [];
    for (let vtx = 0; vtx < n; vtx++) {
      const p = occ[(vtx - 1 + n) % n];
      const q = occ[vtx];
      const o: VState[] = [];
      if (p && q) {
        if (canJoin[vtx]) o.push('join');
        if (restricted) {
          if (!canJoin[vtx]) o.push(ctx.sideLen[(vtx - 1 + n) % n] >= ctx.sideLen[vtx] ? 'prev' : 'next');
        } else o.push('prev', 'next');
      } else if (p) o.push('prev');
      else if (q) o.push('next');
      else o.push('none');
      if (pointOk[vtx] && !(restricted && p && q)) o.push('point');
      options.push(o);
    }
    const vs: VState[] = new Array(n);
    const rec = (i: number) => {
      if (out.length >= cap) return;
      if (i === n) {
        if (mustJoin && !vs.some((st, k) => st === 'join' && mustJoin[k])) return;
        out.push({ occ, vs: [...vs] });
        return;
      }
      for (const s of options[i]) {
        vs[i] = s;
        rec(i + 1);
      }
    };
    rec(0);
    if (out.length >= cap) break;
  }
  return out;
}

interface Run {
  sides: number[];
  closed: boolean;
  shape: Shape;
  depth: number;
}

function extractRuns(t: Topology, n: number): { sides: number[]; closed: boolean }[] | null {
  const runs: { sides: number[]; closed: boolean }[] = [];
  if (t.occ.every(Boolean) && t.vs.every((s) => s === 'join')) return [{ sides: Array.from({ length: n }, (_, i) => i), closed: true }];
  for (let s = 0; s < n; s++) {
    if (!t.occ[s] || t.vs[s] === 'join') continue;
    const sides = [s];
    let k = s;
    while (t.vs[(k + 1) % n] === 'join') {
      k = (k + 1) % n;
      if (k === s) return null;
      sides.push(k);
    }
    runs.push({ sides, closed: false });
  }
  return runs;
}

export interface CandidateOptions {
  inputs: GenerateOnParcelInputs;
  cfg: BlockPlanConfig;
  allowed: Set<Shape>;
  depth: Record<Exclude<Shape, 'point'>, number>;
  point: PointSpec;
  /** clear distances (derived from the Abstandsflächen depth) */
  gaps?: Gaps;
  /** Areas no building part may cover (neighbours' setback areas / footprints), zone coordinates */
  obstacles?: V[][];
  /** distance new buildings keep from the obstacles (their own setback depth) */
  obstacleClearance?: number;
  /** Varianten-Operatoren (Durchgänge, Rücksprünge, Dok. 66 P3) – nur mit Variation */
  variants?: boolean;
  /** Nordrichtung in Zonenkoordinaten (Galerieseite des Laubengangs, Regel LG-7); Standard +y */
  north?: V;
  /**
   * Zeilenscharen im Inneren der Zone (rows.ts) anbieten; Standard ja. generate.ts schaltet sie ab, wenn der Nutzer keine
   * Typologie gewählt hat und ohne Variation gerechnet wird (deterministische Aufrufe bleiben bei den Randformen); der Klick
   * auf „Generieren“ (Variation) bekommt sie auch im Standardmodus.
   */
  rowSchemes?: boolean;
}

/** All valid layouts (perimeter topologies + point-house-only layouts). */
export function generateCandidates(zoneIn: V[], opts: CandidateOptions): Layout[] {
  const zone = dropStraightCorners(zoneIn);
  const ctx = makeCtx(zone, opts.cfg, opts.gaps ?? DEFAULT_GAPS, opts.obstacles ?? [], opts.obstacleClearance ?? 0);
  const layouts: Layout[] = [];
  const seen = new Set<string>();
  const push = (l: Layout) => {
    if (!l.buildings.length) return;
    const key = l.buildings
      .map((b) => `${b.shape}:${b.width}:${b.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')}`)
      .sort()
      .join('|');
    if (seen.has(key)) return;
    seen.add(key);
    layouts.push(l);
  };
  const perimeterShapes = (['slab', 'L', 'U', 'O'] as Shape[]).filter((s) => opts.allowed.has(s));
  if (perimeterShapes.length) {
    for (const t of enumerateTopologies(ctx, opts.allowed.has('point'), 6000)) {
      const l = buildTopology(ctx, t, opts);
      if (l) push(l);
    }
    // Eckkappen (Dok. 66 P1, nach Spacio Dok. 65 §3.3): spitze Zonenecken werden in Varianten gekappt; auf der
    // gekappten Zone entstehen Ringe, U und L mit einem Kopf vor der Spitze, die Kappenfläche bleibt frei. Die Gebäude
    // liegen in der gekappten Zone, also auch in der ursprünglichen – alle Prüfungen bleiben dieselben.
    const w = Math.max(...perimeterShapes.map((s) => opts.depth[s as Exclude<Shape, 'point'>]));
    const cornerShapes = perimeterShapes.some((s) => s !== 'slab');
    const orig = new Set(zone.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`));
    for (const capped of cornerShapes ? cornerCapZones(zone, w, ctx.gaps) : []) {
      const cctx = { ...makeCtx(capped, opts.cfg, ctx.gaps, ctx.obstacles, ctx.clearance), seg: ctx.seg };
      // Kappenseiten = Seiten mit einem neuen Eckpunkt; nur Topologien, die eine davon bebauen, bringen neue Formen (die
      // übrigen wiederholen die Zeilen der ungekappten Zone, nur kürzer)
      // Kappenecken = neue Eckpunkte; nur Topologien mit einer Gebäudeecke ('join') an einer davon bringen neue Formen
      // (L/U/O mit Kopf) – Zeilen auf der gekappten Zone wiederholen nur die der ungekappten Zone, kürzer
      const isNew = capped.map((q) => !orig.has(`${q.x.toFixed(2)},${q.y.toFixed(2)}`));
      for (const t of enumerateTopologies(cctx, false, CAP_TOPOLOGY_LIMIT, isNew)) {
        const l = buildTopology(cctx, t, opts);
        if (l) push(l);
      }
    }
  }
  // Zeilenschar: parallele Zeilen im Inneren der Zone (Plan 66, P2)
  if (opts.allowed.has('slab') && opts.rowSchemes !== false) for (const l of rowLayouts(zone, opts)) push(l);
  if (opts.allowed.has('point')) for (const l of pointOnlyLayouts(ctx, opts)) push(l);
  // Büro: Atriumhaus (Nutzer 15.12.2026: „Flachbau mit Lichthof“) – kompakter Block mit Lichthof in der Mitte der Zone
  if (opts.allowed.has('O') && officeSpec(opts.inputs.use)?.workplaces) for (const l of atriumLayouts(ctx, opts)) push(l);
  // Öffnungen (Dok. 66 P3): Ringe, U, L und lange Zeilen mit einem Durchgang als zusätzliche Varianten
  // nur mit Variation (Klick auf „Generieren“): ohne bleibt das bisher beste Layout das Ergebnis
  if (perimeterShapes.length && opts.variants) for (const l of openingVariants(ctx, layouts.slice(), opts)) push(l);
  return layouts;
}

/** lichte Weiten des Lichthofs (m): mindestens 12 m für Tageslicht in den Innenzonen, bis 18 m */
const ATRIUM_COURTS = [12, 15, 18, 24];

/**
 * Atriumhäuser für Büro (Dok. 121): ein freistehender Ring um einen Lichthof (12–18 m lichte Weite, glasgedeckt oder offen), parallel
 * zur längsten Zonenseite und mittig in der Zone. Außenmaß = 2 × Tiefe + Hof (Hof quadratisch bis 2 : 1); die Bewertung wählt nach Fläche und A/V. Die Hofbreite folgt nicht den Abstandsflächen (Lichthof im eigenen Gebäude).
 */
function atriumLayouts(ctx: ZoneCtx, opts: CandidateOptions): Layout[] {
  const w = opts.depth.O;
  const zone = ctx.zone;
  let k = 0;
  for (let i = 1; i < zone.length; i++) if (ctx.sideLen[i] > ctx.sideLen[k]) k = i;
  const ex = ctx.dirs[k], ey = perp(ex);
  // Schwerpunkt der Zone
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < zone.length; i++) {
    const p = zone[i], q = zone[(i + 1) % zone.length], c = p.x * q.y - q.x * p.y;
    A += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  if (Math.abs(A) < 1e-6) return [];
  const C = v(cx / (3 * A), cy / (3 * A));
  const out: Layout[] = [];
  // lichte Hofmaße längs (ex) und quer (ey): quadratisch bis gestreckt; Außenmaß = 2 × Tiefe + Hof
  for (const cx0 of ATRIUM_COURTS)
    for (const cy0 of ATRIUM_COURTS) {
      if (cy0 > cx0) continue;
      const X = 2 * w + cx0, Y = 2 * w + cy0;
      for (const [ax, ay] of [[ex, ey], [ey, mul(ex, -1)]] as const) {
        const hx = (X - w) / 2, hy = (Y - w) / 2;
        const ring = [add(C, add(mul(ax, -hx), mul(ay, -hy))), add(C, add(mul(ax, hx), mul(ay, -hy))), add(C, add(mul(ax, hx), mul(ay, hy))), add(C, add(mul(ax, -hx), mul(ay, hy)))];
        const outer = [add(C, add(mul(ax, -X / 2), mul(ay, -Y / 2))), add(C, add(mul(ax, X / 2), mul(ay, -Y / 2))), add(C, add(mul(ax, X / 2), mul(ay, Y / 2))), add(C, add(mul(ax, -X / 2), mul(ay, Y / 2)))];
        if (!polygonInside(outer, zone, 0.1)) continue;
        const blocks = segmentCached(ctx, ring, true, w, opts);
        if (!blocks) continue;
        const b = makeBuilding('O', [...ring, ring[0]], true, w, blocks);
        if (buildingInside(b, zone, ctx.obstacles, ctx.clearance)) out.push({ buildings: [b] });
        if (cx0 === cy0) break;
      }
    }
  return out;
}

/** Durchgänge je Layout höchstens; Schnittlagen auf der längsten Seite (Anteil der Seitenlänge, Mitte zuerst). */
const OPENING_MAX_PER_LAYOUT = 2;
const OPENING_POSITIONS = [0.5, 0.42, 0.58, 0.34, 0.66];
/** Seiten kürzer als das bekommen keinen Durchgang (zwei Abschnitte + Lücke). */
const OPENING_MIN_SIDE = 2 * PLAN.minBlock;
/** lichte Breite eines Durchgangs mindestens (Spacio: 8 m bzw. Brandabstand); schmaler wäre nur ein Schlitz im Ring */
const OPENING_MIN_WIDTH = 8;
/** Rücksprung eines abgetrennten Zeilenstücks nach innen (m), der erste passende gilt. */
const RECESS_STEPS = [2, 4];

/**
 * Durchgänge (Dok. 66 P3, nach Spacios „Openness“, Dok. 65 §3.2): die längste Seite eines Gebäudes wird an einer Stelle
 * geöffnet – ein Ring wird zum offenen Ring (Hof mit Zugang), ein U/L/eine lange Zeile zu zwei Gebäuden. Die Lücke ist der
 * Giebelabstand der Zone (`gaps.gable`, mit Abstandsflächen 2 × Tiefe am Giebel). Gültig nur, was dieselben Prüfungen
 * besteht wie jede Topologie: Teilung (`segmentRun`), Lage in der Zone, Abstände zu den anderen Gebäuden.
 */
function openingVariants(ctx: ZoneCtx, layouts: Layout[], opts: CandidateOptions): Layout[] {
  const out: Layout[] = [];
  const gap = Math.max(OPENING_MIN_WIDTH, ctx.gaps.gable);
  const shapeFor = (pts: V[]): Shape => (pts.length === 2 ? 'slab' : pts.length === 3 ? 'L' : 'U');
  const piece = (pts: V[], w: number): LayoutBuilding | null => {
    for (let i = 0; i + 1 < pts.length; i++) if (dist(pts[i], pts[i + 1]) < (i === 0 || i === pts.length - 2 ? PLAN.minBlock / 2 : 1)) return null;
    if (pts.length === 2 && dist(pts[0], pts[1]) < PLAN.minBlock - 1e-6) return null;
    const shape = shapeFor(pts);
    if (!opts.allowed.has(shape)) return null;
    const blocks = segmentCached(ctx, pts, false, w, opts);
    if (!blocks) return null;
    const b = makeBuilding(shape, pts, false, w, blocks);
    return buildingInside(b, ctx.zone, ctx.obstacles, ctx.clearance) ? b : null;
  };
  for (const l of layouts) {
    let made = 0;
    for (let bi = 0; bi < l.buildings.length && made < OPENING_MAX_PER_LAYOUT; bi++) {
      const b = l.buildings[bi];
      if (b.shape === 'point') continue;
      const P = b.closed ? b.points.slice(0, -1) : b.points;
      const m = b.closed ? P.length : P.length - 1;
      // längste Seite
      let k = -1;
      let best = 0;
      for (let i = 0; i < m; i++) {
        const len = dist(P[i], P[(i + 1) % P.length]);
        if (len > best) [best, k] = [len, i];
      }
      if (k < 0 || best < OPENING_MIN_SIDE + gap) continue;
      const a = P[k];
      const c = P[(k + 1) % P.length];
      const d = norm(sub(c, a));
      for (const t of OPENING_POSITIONS) {
        const s = add(a, mul(d, t * best));
        const e1 = sub(s, mul(d, gap / 2 + 0.01));
        const e2 = add(s, mul(d, gap / 2 + 0.01));
        let parts: (LayoutBuilding | null)[];
        if (b.closed) {
          // offener Ring: vom Schnitt über alle Ecken zurück zum Schnitt
          const pts = [e2];
          for (let j = 1; j <= P.length; j++) pts.push(P[(k + j) % P.length]);
          pts.push(e1);
          parts = [piece(pts, b.width)];
        } else parts = [piece([...P.slice(0, k + 1), e1], b.width), piece([e2, ...P.slice(k + 1)], b.width)];
        if (parts.some((x) => !x)) continue;
        const others = l.buildings.filter((_, j) => j !== bi);
        const next = [...others, ...(parts as LayoutBuilding[])];
        const ok = (parts as LayoutBuilding[]).every((p, pi) => others.every((o) => buildingsCompatible(p, o, ctx.gaps)) && (parts as LayoutBuilding[]).every((q, qi) => qi <= pi || buildingsCompatible(p, q, ctx.gaps)));
        if (!ok) continue;
        out.push({ buildings: next });
        made++;
        // Rücksprung (Spacio „Facade setback“): ein abgetrenntes Zeilenstück springt nach innen zurück
        if (!b.closed) for (const pi of [0, 1]) {
          const pc = (parts as LayoutBuilding[])[pi];
          if (pc.points.length !== 2) continue;
          const dir = norm(sub(pc.points[1], pc.points[0]));
          const mid = mul(add(pc.points[0], pc.points[1]), 0.5);
          // „innen“ = die Seite, auf der die Zeile mehr Abstand zum Zonenrand hat (nicht zum Eckmittel: bei konkaven Zonen läge
          // das auf der falschen Seite, Review 21.11.2026)
          const room = (nn: V) => {
            const q = add(mid, mul(nn, pc.width / 2 + RECESS_STEPS[RECESS_STEPS.length - 1] + 0.5));
            return pointInPolygon(q, ctx.zone) ? distToPolygonBoundary(q, ctx.zone) : -1;
          };
          let nIn = perp(dir);
          if (room(mul(nIn, -1)) > room(nIn)) nIn = mul(nIn, -1);
          for (const off of RECESS_STEPS) {
            const moved = piece(pc.points.map((q) => add(q, mul(nIn, off))), pc.width);
            if (!moved) continue;
            const rest = [...others, (parts as LayoutBuilding[])[1 - pi]];
            if (!rest.every((o) => buildingsCompatible(moved, o, ctx.gaps))) continue;
            out.push({ buildings: [...rest, moved] });
            break;
          }
        }
        break;
      }
    }
  }
  return out;
}

/** Ecken unter diesem Innenwinkel bekommen Kappen-Varianten: dort darf kein L/U/O-Eck stehen (`canJoin` ab 80°). */
export const CAP_MAX_DEG = 80;
/** stumpfeste Ecke eines L/U/O (Innenwinkel, Grad) */
export const JOIN_MAX_DEG = 105;
/** höchstens so viele Kappenzonen je Aufruf (Sternformen mit vielen Spitzen, Review 21.11.2026) */
const CAP_MAX_ZONES = 16;
/** Topologien je gekappter Zone (die ungekappte Zone hat 6000): die Kappen vervielfachen die Zonen. */
const CAP_TOPOLOGY_LIMIT = 2500;

/**
 * Zonenvarianten mit gekappten spitzen Ecken (Dok. 66 P1). Je Ecke < `CAP_MAX_DEG` drei Schnittrichtungen – senkrecht zur
 * Winkelhalbierenden (zwei gleiche Ecken 90° + θ/2) und senkrecht zu je einer der beiden Seiten (eine rechtwinklige Ecke,
 * an der ein L oder U ansetzen kann) – mit zwei Kopflängen: Zeile am Kopf (w + Mindestabschnitt) und Hof dahinter
 * (2 w + Hofabstand). Dazu bei mehreren spitzen Ecken alle zugleich gekappt (Winkelhalbierende). Eine Kappe darf höchstens
 * 35 % der Zone abschneiden. Rückgabe: gegen den Uhrzeigersinn, ohne fast gerade Ecken.
 */
export function cornerCapZones(zoneIn: V[], w: number, gaps: Gaps = DEFAULT_GAPS): V[][] {
  const zone = ensureCCW(zoneIn);
  const n = zone.length;
  const area = polygonArea(zone);
  const lengths = [...new Set([w + PLAN.minBlock, 2 * w + (gaps.courtyard ?? gaps.facing)].map((c) => Math.round(c * 2) / 2))];
  const out: V[][] = [];
  const seen = new Set<string>();
  const add1 = (poly: V[] | null) => {
    if (!poly || poly.length < 3) return;
    const p = dropStraightCorners(ensureCCW(poly));
    const a = polygonArea(p);
    if (a < 0.65 * area || a < PLAN.minBlock * PLAN.minBlock) return;
    const key = p.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(';');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  const acute: { i: number; ang: number }[] = [];
  for (let i = 0; i < n; i++) {
    const ang = interiorAngle(zone[(i - 1 + n) % n], zone[i], zone[(i + 1) % n]);
    if (ang > 1 && ang < CAP_MAX_DEG) acute.push({ i, ang });
  }
  // Schnitt an der Ecke mit diesen Koordinaten (nicht über den Index: frühere Schnitte verschieben die Liste). Gültig nur,
  // wenn er genau diese Ecke abschneidet – sonst nimmt die Halbebene bei kurzen Nachbarseiten oder konkaven Zonen mehr
  // weg als die Spitze (Review 21.11.2026: Absturz bei mehrfachen Kappen).
  const cutAt = (poly: V[] | null, V0: V, mode: 'bis' | 'a' | 'b', c: number): V[] | null => {
    if (!poly) return null;
    const m = poly.length;
    const i = poly.findIndex((q) => dist(q, V0) < 1e-6);
    if (i < 0) return null;
    const uA = norm(sub(poly[(i - 1 + m) % m], V0));
    const uB = norm(sub(poly[(i + 1) % m], V0));
    const nrm = mode === 'bis' ? norm(add(uA, uB)) : mode === 'a' ? uA : uB;
    const ka = dot(uA, nrm);
    const kb = dot(uB, nrm);
    if (ka < 0.05 || kb < 0.05) return null;
    // Länge der Schnittkante zwischen den beiden Seiten je Meter Abstand s vom Eckpunkt
    const k = dist(mul(uA, 1 / ka), mul(uB, 1 / kb));
    if (k < 1e-6) return null;
    const s0 = c / k;
    // genau zwei Kreuzungen der Schnittlinie mit dem Umriss: es fällt ein zusammenhängendes Stück um die Spitze weg (bei
    // konkaven Zonen sonst mehrere Stücke und ein Polygon mit Doppelkanten)
    const side = poly.map((q) => dot(sub(q, V0), nrm) >= s0);
    if (side[i]) return null;
    if (side.filter((x, j) => x !== side[(j + 1) % m]).length !== 2) return null;
    const r = clipHalfPlane(poly, V0, nrm, s0);
    // nur Punkte unter 10 cm Abstand zusammenfassen (cleanPolygon würde auch fast gerade konkave Knicke glätten und damit
    // einige Zentimeter aus der Zone treten)
    if (!r) return null;
    // fallen zwei Punkte zusammen, bleibt die Originalecke (sonst kann die Kappe an einem Innenknick Zentimeter über die
    // Zone treten, Review 21.11.2026)
    const orig = (q: V) => poly.some((o) => dist(o, q) < 1e-9);
    const out: V[] = [];
    for (const q of r) {
      const last = out[out.length - 1];
      if (last && dist(last, q) <= 0.1) {
        if (orig(q) && !orig(last)) out[out.length - 1] = q;
        continue;
      }
      out.push(q);
    }
    if (out.length > 1 && dist(out[0], out[out.length - 1]) <= 0.1) {
      if (orig(out[out.length - 1]) && !orig(out[0])) out[0] = out[out.length - 1];
      out.pop();
    }
    return out.length >= 3 ? out : null;
  };
  // Winkelhalbierende nur, wo die beiden neuen Ecken (90° + θ/2) noch verbunden werden können (≤ 110°)
  const bisOk = (ang: number) => 90 + ang / 2 <= JOIN_MAX_DEG;
  for (const { i, ang } of acute)
    for (const mode of ['bis', 'a', 'b'] as const) {
      if (mode === 'bis' && !bisOk(ang)) continue;
      for (const c of lengths) add1(cutAt(zone, zone[i], mode, c));
    }
  // beide Enden einer Seite rechtwinklig zu ihr gekappt: U mit zwei Köpfen über dieser Seite
  const isAcute = new Set(acute.map((x) => x.i));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!isAcute.has(i) || !isAcute.has(j)) continue;
    // erst j (Schnitt senkrecht zur Seite i–j: dort ist sie die Vorgängerseite 'a'), dann i (dort Nachfolgerseite 'b')
    for (const c of lengths) add1(cutAt(cutAt(zone, zone[j], 'a', c), zone[i], 'b', c));
  }
  const sharp = acute.filter((x) => bisOk(x.ang));
  if (sharp.length >= 2)
    for (const c of lengths) {
      // alle sehr spitzen Ecken zugleich
      let poly: V[] | null = zone;
      for (const { i } of sharp) poly = cutAt(poly, zone[i], 'bis', c);
      add1(poly);
    }
  return out.slice(0, CAP_MAX_ZONES);
}

/** Teil des Polygons mit dot(x − p, n) ≥ s (Sutherland–Hodgman an einer Geraden). */
export function clipHalfPlane(poly: V[], p: V, nrm: V, s: number): V[] | null {
  const f = (q: V) => dot(sub(q, p), nrm) - s;
  const res: V[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) res.push(a);
    if ((fa >= 0) !== (fb >= 0)) res.push(add(a, mul(sub(b, a), fa / (fa - fb))));
  }
  return res.length >= 3 ? res : null;
}

/**
 * Remove almost straight convex corners (turn < `maxTurnDeg`, e.g. two edges of one street front 1° apart): a perimeter
 * building treats each zone vertex as a corner, so such a vertex blocks rings (O) and splits fronts. Cutting a convex
 * vertex keeps the zone inside the input one; reflex vertices are kept.
 */
export function dropStraightCorners(poly: V[], maxTurnDeg = 8): V[] {
  let P = [...poly];
  for (let guard = 0; guard < poly.length && P.length > 3; guard++) {
    let best = -1;
    let bestTurn = Infinity;
    for (let i = 0; i < P.length; i++) {
      const a = P[(i - 1 + P.length) % P.length];
      const b = P[i];
      const c = P[(i + 1) % P.length];
      const u = norm(sub(b, a));
      const v = norm(sub(c, b));
      const cross = u.x * v.y - u.y * v.x; // > 0: convex (CCW)
      const turn = (Math.atan2(cross, dot(u, v)) * 180) / Math.PI;
      if (turn >= 0 && turn < maxTurnDeg && turn < bestTurn) {
        bestTurn = turn;
        best = i;
      }
    }
    if (best < 0) break;
    P = P.filter((_, i) => i !== best);
  }
  return P;
}

function shapeOf(r: { sides: number[]; closed: boolean }, n: number): Shape | null {
  if (r.closed) return 'O';
  if (r.sides.length === 1) return 'slab';
  if (r.sides.length === 2) return 'L';
  if (r.sides.length === 3) return 'U';
  // longer open runs only on polygons with more than four sides (a 4-side open run would be a broken ring)
  return n > 4 && r.sides.length < n ? 'U' : null;
}

function buildTopology(ctx: ZoneCtx, t: Topology, opts: CandidateOptions): Layout | null {
  const n = ctx.n;
  const raw = extractRuns(t, n);
  if (!raw) return null;
  const runs: Run[] = [];
  for (const r of raw) {
    const shape = shapeOf(r, n);
    if (!shape || !opts.allowed.has(shape)) return null;
    runs.push({ ...r, shape, depth: opts.depth[shape as Exclude<Shape, 'point'>] });
  }
  const sideDepth = new Array<number>(n).fill(0);
  for (const r of runs) for (const s of r.sides) sideDepth[s] = r.depth;

  // point houses in corners
  const points: (LayoutBuilding | null)[] = new Array(n).fill(null);
  for (let vtx = 0; vtx < n; vtx++) {
    if (t.vs[vtx] !== 'point') continue;
    const ph = cornerPointHouse(ctx, vtx, opts.point, t.occ);
    if (!ph || !buildingInside(ph, ctx.zone, ctx.obstacles, ctx.clearance)) return null;
    points[vtx] = ph;
  }

  const buildings: LayoutBuilding[] = [];
  for (const r of runs) {
    const rg = ring(ctx, r.depth);
    if (!rg) return null;
    const w = r.depth;
    const gone = ctx.dropped.get(w)!;
    if (r.sides.some((s) => gone.has(s)) || (r.closed && gone.size)) return null;
    if (r.closed) {
      // ring corners: right angles by default; the corner typologies also handle moderately oblique corners
      for (const s of r.sides) if (ctx.angles[s] < 60 || ctx.angles[s] > 120) return null;
      // courtyard
      for (let i = 0; i < n; i++) if (dist(rg[i], rg[(i + 1) % n]) < w + (ctx.gaps.courtyard ?? ctx.gaps.facing)) return null;
      // Lage vor der Segmentierung prüfen (die Teile hängen nur von den Punkten ab; Hindernisse verwerfen sonst erst danach)
      if (!buildingInside(makeBuilding('O', [...rg, rg[0]], true, w, []), ctx.zone, ctx.obstacles, ctx.clearance)) return null;
      const blocks = segmentCached(ctx, rg, true, w, opts);
      if (!blocks) return null;
      const b = makeBuilding('O', [...rg, rg[0]], true, w, blocks);
      buildings.push(b);
      continue;
    }
    const s0 = r.sides[0];
    const s1 = r.sides[r.sides.length - 1];
    const vStart = s0;
    const vEnd = (s1 + 1) % n;
    const trimS = vertexTrim(ctx, t, vStart, 'next', s0, w, rg, sideDepth, points[vStart]);
    const trimE = vertexTrim(ctx, t, vEnd, 'prev', s1, w, rg, sideDepth, points[vEnd]);
    if (trimS === null || trimE === null) return null;
    const start = add(rg[vStart], mul(ctx.dirs[s0], trimS));
    const end = sub(rg[vEnd], mul(ctx.dirs[s1], trimE));
    const pts: V[] = [start];
    for (let i = 1; i < r.sides.length; i++) pts.push(rg[r.sides[i]]);
    pts.push(end);
    // direction preserved on first/last side
    if (dot(sub(pts[1], pts[0]), ctx.dirs[s0]) < 1) return null;
    if (dot(sub(pts[pts.length - 1], pts[pts.length - 2]), ctx.dirs[s1]) < 1) return null;
    if (r.sides.length === 1 && dist(start, end) < PLAN.minBlock - 1e-6) return null;
    // courtyard width for U shapes
    for (let i = 1; i < r.sides.length - 1; i++) {
      const s = r.sides[i];
      if (dist(rg[s], rg[(s + 1) % n]) < w + (ctx.gaps.courtyard ?? ctx.gaps.facing)) return null;
    }
    if (!buildingInside(makeBuilding(r.shape, pts, false, w, []), ctx.zone, ctx.obstacles, ctx.clearance)) return null;
    const blocks = segmentCached(ctx, pts, false, w, opts);
    if (!blocks) return null;
    const b = makeBuilding(r.shape, pts, false, w, blocks);
    buildings.push(b);
  }
  for (const p of points) if (p) buildings.push(p);
  for (let i = 0; i < buildings.length; i++) {
    for (let j = i + 1; j < buildings.length; j++) if (!buildingsCompatible(buildings[i], buildings[j], ctx.gaps)) return null;
  }
  return { buildings };
}

/** `segmentRun` mit Zwischenspeicher je Zonenkontext; liefert eine Kopie, weil die Blöcke später ergänzt werden. */
function segmentCached(ctx: ZoneCtx, pts: V[], closed: boolean, w: number, opts: CandidateOptions): SegBlock[] | null {
  const key = `${closed ? 1 : 0}|${w}|${pts.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';')}`;
  // Büro im Skelettbau: durchgehende Platte je Lauf (segmentation.ts skeletonRun, Dok. 121)
  // Nutzungsmix „gemischt“ (Dok. 132 §5) mit einer weiteren Nutzung: Abschnitte mit eigenen Kernen, damit die Nutzungen je Abschnitt
  // wechseln können – eine durchgehende Büroplatte trug nur eine Nutzung (Nutzer 18.12.2026: U-Form Büro 60 / Wohnen 40 → nur Büro)
  const inp = opts.inputs;
  const mixed = inp.useLayout !== 'ensemble' && !(inp.useLayout === 'podium' && inp.podiumUse) && (activeMix(inp) ?? []).some((m) => m.use !== (inp.use || 'apartments') && !(officeSpec(m.use) && officeSpec(inp.use)));
  // mit Wohnungen im Mix die Spänner-Teilung (Familien mit Wohnungsgrundriss), auch für die Hotel-/Wohnheim-Abschnitte daneben
  const mixedRes = mixed && (activeMix(inp) ?? []).some((m) => isResidentialUse(m.use));
  const skeleton = (!!officeSpec(opts.inputs.use) && !mixed) || (!!lodgingSpec(opts.inputs.use) && !mixed && !closed && pts.length >= 3 && !laubengangFor(w, opts.inputs.laubengang) && structurePlannable(pts, w));
  if (!ctx.seg.has(key)) ctx.seg.set(key, segmentRun(pts, closed, w, opts.cfg, undefined, { laubengang: laubengangFor(w, opts.inputs.laubengang), north: opts.north, ...(skeleton ? { skeleton: true } : {}), ...(lodgingSpec(opts.inputs.use) && !mixedRes ? { openPlan: true, lodging: true } : {}) }));
  const r = ctx.seg.get(key)!;
  // tiefe Kopie (nur Zahlen, Punkte, Zeichenketten), weil die Blöcke später ergänzt werden
  return r ? (JSON.parse(JSON.stringify(r)) as SegBlock[]) : null;
}

/** Trim (positive = shorten, negative = extend) at a run end. */
function vertexTrim(
  ctx: ZoneCtx,
  t: Topology,
  vtx: number,
  role: 'prev' | 'next',
  side: number,
  w: number,
  rg: V[],
  sideDepth: number[],
  ph: LayoutBuilding | null,
): number | null {
  const n = ctx.n;
  const R = rg[vtx];
  const dir = ctx.dirs[side];
  const o = role === 'next' ? mul(dir, -1) : dir; // outward direction at this end
  const nrm = perp(dir);
  const endPoint = (trim: number) => sub(R, mul(o, trim));
  const cornersInside = (trim: number) => {
    const p = endPoint(trim);
    return pointInPolygonTol(add(p, mul(nrm, w / 2)), ctx.zone, 0.1) && pointInPolygonTol(sub(p, mul(nrm, w / 2)), ctx.zone, 0.1);
  };
  // maximum extension that keeps the end face inside the zone
  let ext = rayCast(R, o, ctx.zone);
  if (!Number.isFinite(ext)) ext = 0;
  ext = Math.min(ext, w * 2);
  while (ext > 0 && !cornersInside(-ext)) ext -= 0.25;
  ext = Math.max(0, ext);
  let minTrim = -ext;
  if (!cornersInside(minTrim)) {
    let tt = 0;
    while (tt < 10 && !cornersInside(tt)) tt += 0.25;
    if (!cornersInside(tt)) return null;
    minTrim = tt;
  }
  const state = t.vs[vtx];
  if (state === role) return minTrim;
  if (state === 'point') {
    if (!ph) return null;
    for (let tt = minTrim; tt < ctx.sideLen[side]; tt += 0.25) {
      const p = endPoint(tt);
      const quad = segmentRect(p, sub(p, mul(o, 3)), w);
      let ok = true;
      for (const part of ph.parts) if (polygonDistance(quad, part.quad) < ctx.gaps.gable) ok = false;
      if (ok) return tt;
    }
    return null;
  }
  // trimmed by the building on the other side of the vertex
  const other = role === 'next' ? (vtx - 1 + n) % n : vtx;
  const wo = sideDepth[other] || w;
  const Zo = ctx.zone[other];
  const nO = perp(ctx.dirs[other]); // inward normal of the other edge
  const k = -dot(o, nO);
  if (k < 0.2) return null;
  let need = minTrim;
  for (const sgn of [1, -1]) {
    const c = add(R, mul(nrm, (sgn * w) / 2));
    const d0 = dot(sub(c, Zo), nO);
    need = Math.max(need, (wo + ctx.gaps.gable - d0) / k);
  }
  return need;
}

// ---------------------------------------------------------------------------
// Point-house-only layouts

function pointOnlyLayouts(ctx: ZoneCtx, opts: CandidateOptions): Layout[] {
  const spec = opts.point;
  const positions: { c: V; dir: V; prio: number }[] = [];
  const n = ctx.n;
  const occNone = new Array(n).fill(false);
  for (let vtx = 0; vtx < n; vtx++) {
    const ph = cornerPointHouse(ctx, vtx, spec, occNone);
    if (ph) positions.push({ c: mul(add(ph.points[0], ph.points[1]), 0.5), dir: norm(sub(ph.points[1], ph.points[0])), prio: 0 });
  }
  // along sides
  for (let s = 0; s < n; s++) {
    const L = ctx.sideLen[s];
    const dir = ctx.dirs[s];
    const inward = perp(dir);
    const step = spec.length + ctx.gaps.point;
    const cnt = Math.floor((L - spec.length) / step);
    for (let i = 1; i <= cnt; i++) {
      const along = spec.length / 2 + ((L - spec.length) * i) / (cnt + 1);
      const c = add(add(ctx.zone[s], mul(dir, along)), mul(inward, spec.width / 2 + 0.5));
      positions.push({ c, dir, prio: 1 });
    }
  }
  // interior grid for large zones
  const ang = dominantAngle(ctx.zone);
  const local = ctx.zone.map((p) => rotate(p, -ang));
  const minX = Math.min(...local.map((p) => p.x));
  const maxX = Math.max(...local.map((p) => p.x));
  const minY = Math.min(...local.map((p) => p.y));
  const maxY = Math.max(...local.map((p) => p.y));
  const sx = spec.length + ctx.gaps.point;
  const sy = spec.width + ctx.gaps.point;
  const gdir = rotate(v(1, 0), ang);
  for (let x = minX + spec.length / 2 + 0.5 + sx; x < maxX - sx / 2; x += sx) {
    for (let y = minY + spec.width / 2 + 0.5 + sy; y < maxY - sy / 2; y += sy) {
      positions.push({ c: rotate(v(x, y), ang), dir: gdir, prio: 2 });
    }
  }
  const candidates = positions
    .map((p) => ({ ...p, b: pointHouseAt(p.c, p.dir, spec, opts.cfg) }))
    .filter((p) => buildingInside(p.b, ctx.zone, ctx.obstacles, ctx.clearance));
  const layouts: Layout[] = [];
  // single houses at every position
  for (const p of candidates) layouts.push({ buildings: [p.b] });
  // greedy accumulations in priority order
  const ordered = [...candidates].sort((a, b) => a.prio - b.prio);
  const acc: LayoutBuilding[] = [];
  for (const p of ordered) {
    if (acc.every((q) => buildingsCompatible(q, p.b, ctx.gaps))) {
      acc.push(p.b);
      layouts.push({ buildings: [...acc] });
    }
  }
  for (const l of pointRowLayouts(ctx, opts, minX, maxX, minY, maxY, ang)) layouts.push(l);
  return layouts;
}

/**
 * Point houses packed in rows along the zone's main direction. The greedy accumulation above takes the corner houses
 * first and then whatever still fits between them – on long or irregular zones that leaves most of the land empty
 * (two houses where four fit). Here each row is swept from one end: a house is set at the first place where it lies
 * inside the zone and keeps the point-house distance to the houses already set, then the sweep jumps on by house +
 * gap. Wider gaps (factors) give the sparser, evenly spread layouts needed when the target asks for fewer houses.
 */
function pointRowLayouts(ctx: ZoneCtx, opts: CandidateOptions, minX: number, maxX: number, minY: number, maxY: number, ang: number): Layout[] {
  const spec = opts.point;
  const gap = ctx.gaps.point;
  const out: Layout[] = [];
  const STEP = 1.5;
  const EDGE = 0.5;
  const dirX = rotate(v(1, 0), ang);
  const dirY = rotate(v(0, 1), ang);
  // house along the row (length in x) or across it
  for (const along of [true, false]) {
    const len = along ? spec.length : spec.width;
    const dep = along ? spec.width : spec.length;
    const hdir = along ? dirX : dirY;
    const y0 = minY + dep / 2 + EDGE;
    const y1 = maxY - dep / 2 - EDGE;
    if (y1 < y0 - 1e-6 || maxX - minX < len + 2 * EDGE) continue;
    const maxRows = Math.max(1, Math.min(6, Math.floor((y1 - y0) / (dep + gap) + 1e-9) + 1));
    const rowSets: number[][] = [[(y0 + y1) / 2], [y0], [y1]];
    for (let r = 2; r <= maxRows; r++) rowSets.push(Array.from({ length: r }, (_, i) => y0 + ((y1 - y0) * i) / (r - 1)));
    for (const rows of rowSets) {
      for (const factor of [1, 1.4, 2, 3]) {
        for (const fromLeft of [true, false]) {
          const acc: LayoutBuilding[] = [];
          for (const y of rows) {
            const xa = minX + len / 2 + EDGE;
            const xb = maxX - len / 2 - EDGE;
            for (let t = 0; xa + t <= xb + 1e-6; ) {
              const x = fromLeft ? xa + t : xb - t;
              const b = pointHouseAt(rotate(v(x, y), ang), hdir, spec, opts.cfg);
              if (buildingInside(b, ctx.zone, ctx.obstacles, ctx.clearance) && acc.every((q) => buildingsCompatible(q, b, ctx.gaps))) {
                acc.push(b);
                t += len + gap * factor;
              } else t += STEP;
            }
          }
          if (acc.length > 1) out.push({ buildings: acc });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Floors and scoring

/**
 * Integer floors per building in the hard band [lo,hi] to approach the target GFA.
 * `hi` (averageNumberOfFloorsMax) is a hard cap here: floors never exceed it. The explicit high-point path
 * (accentFloors) is the only thing allowed to exceed the band, and it runs separately in generate.ts.
 */
export function assignFloors(perFloor: number[], target: number, lo: number, hi: number): number[] {
  const S = perFloor.reduce((a, b) => a + b, 0);
  if (S <= 0 || hi <= 0) return perFloor.map(() => 0);
  const base = Math.max(lo, Math.min(hi, Math.floor(target / S)));
  const floors = perFloor.map(() => base);
  let R = target - base * S;
  if (base < hi) {
    const order = perFloor.map((a, i) => ({ a, i })).sort((x, y) => y.a - x.a || x.i - y.i);
    for (const { a, i } of order) {
      if (Math.abs(R - a) < Math.abs(R) - 1e-9) {
        floors[i] += 1;
        R -= a;
      }
    }
  }
  return floors;
}

export function scoreLayouts(
  layouts: Layout[],
  zoneArea: number,
  inputs: GenerateOnParcelInputs,
  rng: Rng,
  noneSelected: boolean,
  variation = 0,
): ScoredLayout | null {
  const { lo, hi } = floorBounds(inputs);
  if (hi <= 0) return null;
  const T = inputs.targetFloorAreaRatio * zoneArea;
  // Hard band: floors stay in [lo,hi]. averageNumberOfFloorsMax is no longer silently exceeded to chase the target
  // (that produced 7/8 storeys on a 4–6 band). The explicit high-point path (accentFloors) handles over-band on purpose.
  return scorePass(layouts, zoneArea, inputs, rng, noneSelected, lo, hi, T, variation);
}

/**
 * All layouts with their floors and score, best first (deterministic, no variation). The setback search uses the list
 * to fall back to the next layouts when the best-scored one cannot keep its Abstandsflächen.
 */
export function rankLayouts(layouts: Layout[], zoneArea: number, inputs: GenerateOnParcelInputs, noneSelected: boolean): ScoredLayout[] {
  const { lo, hi } = floorBounds(inputs);
  if (hi <= 0) return [];
  const T = inputs.targetFloorAreaRatio * zoneArea;
  const all: ScoredLayout[] = [];
  scorePass(layouts, zoneArea, inputs, null, noneSelected, lo, hi, T, 0, all);
  return all.map((l, i) => ({ l, i })).sort((a, b) => a.l.score - b.l.score || a.i - b.i).map((x) => x.l);
}

function scorePass(
  layouts: Layout[],
  zoneArea: number,
  inputs: GenerateOnParcelInputs,
  rng: Rng | null,
  noneSelected: boolean,
  lo: number,
  hi: number,
  T: number,
  variation = 0,
  collect?: ScoredLayout[],
): ScoredLayout | null {
  let best: ScoredLayout[] = [];
  let bestScore = Infinity;
  const all: ScoredLayout[] = collect ?? [];
  // Lageglieder (Dok. 121 §11.4, S1) mit Schranke: erst alle ohne sie bewerten; nur wer damit höchstens um die Summe ihrer
  // Gewichte hinter dem besten liegt, bekommt sie gerechnet – die übrigen können nicht mehr gewinnen und erhalten die Schranke
  const W = siteBound();
  const pre: { l: Layout; floors: number[]; gfa: number; score: number }[] = [];
  let bestPre = Infinity;
  for (const l of layouts) {
    const per = l.buildings.map((b) => b.perFloor);
    const floors = assignFloors(per, T, lo, hi);
    const gfa = per.reduce((s, a, i) => s + a * floors[i], 0);
    const S = per.reduce((a, b) => a + b, 0);
    const err = Math.abs(gfa - T) / Math.max(T, 1);
    const avgF = S > 0 ? gfa / S : 0;
    const scr = S / zoneArea;
    const count = l.buildings.length;
    const pointShare = l.buildings.filter((b) => b.shape === 'point').length / Math.max(1, count);
    let score = err + 0.004 * count + 0.02 * Math.max(0, avgF - hi) + officeCompactTerm(l, floors, inputs);
    switch (inputs.volumePriority) {
      case 'targetsAndSkyViewFactor':
        score += 0.35 * scr - 0.05 * pointShare - 0.03 * Math.min(1, count / 4);
        break;
      case 'targetsAndDirectSun':
        score += 0.35 * scr + 0.03 * count;
        break;
      default:
        score += coverageTerm(inputs, avgF, scr, lo, hi);
    }
    if (noneSelected) score -= 0.02 * (new Set(l.buildings.map((b) => b.shape)).size - 1);
    pre.push({ l, floors, gfa, score });
    if (score < bestPre) bestPre = score;
  }
  for (const { l, floors, gfa, score: s0 } of pre) {
    let score = s0;
    if (W > 0) {
      if (s0 <= bestPre + W + 1e-9) score += siteTerms(l.buildings, floors);
      else {
        score += W;
        siteStats.skipped++;
      }
    }
    score = Math.round(score * 1e6) / 1e6;
    if (variation > 0 || collect) all.push({ ...l, floors, gfa, score });
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = [{ ...l, floors, gfa, score }];
    } else if (Math.abs(score - bestScore) <= 1e-9) {
      best.push({ ...l, floors, gfa, score });
    }
  }
  if (!best.length) return null;
  // Variation 0 is fully deterministic (no rng draw): the candidate order is seed-independent, so the first best wins.
  if (variation <= 0 || !rng) return best[0];
  // Variation > 0: draw only among options within an ABSOLUTE GFA window of the target (never a far-undershoot layout);
  // the pool content is deterministic, only the weighted draw uses the seed.
  return pickByTarget(all, T, variation, rng) ?? best[0];
}

/**
 * „Überbauung“ (coverage 0 … 1, default 0.5 = the previous scoring): the preference for few storeys
 * (0.24·c, i.e. 0.12 at 0.5) and a term on the footprint share (0.4·(0.5 − c)·GRZ) – low coverage favours small
 * footprints that reach the target with more storeys, high coverage large footprints with few storeys.
 */
export function coverageTerm(inputs: { coverage?: number }, avgF: number, footprintShare: number, lo: number, hi: number): number {
  const c = Math.max(0, Math.min(1, inputs.coverage ?? 0.5));
  return (0.24 * c * Math.max(0, avgF - lo)) / Math.max(1, hi - lo) + 0.4 * (0.5 - c) * footprintShare;
}

/**
 * "Generieren" yields a new variant per click (new seed per click): random choice among the layouts whose
 * score is at most `variation` worse than the best, weighted towards the better ones (weight = 1 − Δ/variation, ≥ 0.15).
 */
/** Formkennung eines Layouts: Formen und Lage der Gebäude (10-m-Raster der Mittellinienmitte). */
export function formKey(l: Layout): string {
  return l.buildings
    .map((b) => {
      const pts = b.closed ? b.points.slice(0, -1) : b.points;
      const c = pts.reduce((a, p) => add(a, mul(p, 1 / pts.length)), v(0, 0));
      return `${b.shape}${pts.length}@${Math.round(c.x / 10)},${Math.round(c.y / 10)}`;
    })
    .sort()
    .join('|');
}

/**
 * Wie `pickVariant`, aber erst nach Form (Dok. 66): unter den Layouts innerhalb `variation` des besten wird zuerst eine
 * Form gezogen (Gewicht = bestes Gewicht der Form), dann deren bestes Layout. Sonst stellen die vielen Höhenstufen
 * derselben Form den Großteil des Pools, und ein Klick auf „Generieren“ wechselt selten die Bebauungsform.
 */
export function pickDiverse<T extends { score: number }>(items: T[], bestScore: number, variation: number, rng: Rng, key: (x: T) => string): T | null {
  const pool = items.filter((x) => x.score <= bestScore + variation + 1e-9);
  if (!pool.length) return null;
  const groups = new Map<string, T>();
  for (const x of pool) {
    const k = key(x);
    const g = groups.get(k);
    if (!g || x.score < g.score) groups.set(k, x);
  }
  // jede Form im Fenster gleich wahrscheinlich: der Abstand zum besten Wert ist schon durch das Fenster begrenzt
  const reps = [...groups.values()].sort((a, b) => a.score - b.score);
  return reps[Math.min(reps.length - 1, Math.floor(rng.next() * reps.length))];
}

export function pickVariant<T extends { score: number }>(items: T[], bestScore: number, variation: number, rng: Rng): T | null {
  const pool = items.filter((x) => x.score <= bestScore + variation + 1e-9);
  if (!pool.length) return null;
  const w = pool.map((x) => Math.max(0.15, 1 - (x.score - bestScore) / variation));
  let r = rng.next() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= w[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/**
 * Variant draw restricted to options within an ABSOLUTE GFA window of the target (`variation · T`). Unlike the
 * relative-score `pickVariant`, this never admits a layout that misses the target far more than the best one, so a
 * new "click" stays near the target (and, with the band being hard, inside the floor band). The pool is deterministic;
 * only the weighted draw consumes the seed, so variation 0 callers never reach this.
 */
export function pickByTarget<T extends { gfa: number }>(items: T[], target: number, variation: number, rng: Rng): T | null {
  if (!items.length) return null;
  const errOf = (x: T) => Math.abs(x.gfa - target);
  const bestErr = Math.min(...items.map(errOf));
  const tol = variation * Math.max(target, 1);
  const pool = items.filter((x) => errOf(x) <= bestErr + tol + 1e-9);
  if (!pool.length) return null;
  const w = pool.map((x) => Math.max(0.15, 1 - (errOf(x) - bestErr) / Math.max(tol, 1e-9)));
  let r = rng.next() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= w[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

export { polygonArea, pointInPolygon, distToPolygonBoundary };
