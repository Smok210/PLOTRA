/**
 * Parking for generated buildings, planned from the demand (without it, no surface spots are created and the
 * underground parking is sized only by area).
 *
 * - Surface parking: the free land of the zone (minus the buildings with a clearance) is split into simple pieces; each
 *   gets the surface parking layout (parking.ts). Pieces with the most spots are used until the demand is met; the last one is
 *   cut back along its long axis to what is needed.
 * - Underground garage: wall rows + perimeter aisle + double rows in the inner
 *   island, cores cut out with an aisle around them, ramp with clearance zones (details below). The same layout on every
 *   level; levels = demand / spots per level, limited.
 *
 * All coordinates in the zone frame.
 */
import polygonClipping from 'polygon-clipping';
import { PARKING_ANGLES, parkingLayout, type ParkingProps } from './parking.js';
import { GARAGE_RULES, minAisleByRule } from './garageRules.js';
import { add, cross, dist, distToPolygonBoundary, dot, ensureCCW, mul, norm, polygonArea, polygonInside, rayCast, rotate, sub, type V } from './geometry.js';


type Ring = [number, number][];
const toRing = (p: V[]): Ring => p.map((q) => [q.x, q.y] as [number, number]);
type MultiPoly = [Ring, ...Ring[]][];

/**
 * polygon-clipping with a safety net. The library throws ("Unable to find segment … in SweepLine tree") when points
 * of the operands almost coincide – e.g. the edge bands of `insetRings` on a zone whose edges are a few mm from being
 * collinear. One such throw aborted the whole generation ("Fehler" toast, 19.11.2026). Retry with the coordinates
 * snapped to 1 mm, then 1 cm; for a difference then cut by cut, leaving out a cut that still fails. If nothing works
 * the result is empty (no parking there) instead of an exception.
 */
function safeClip(op: 'difference' | 'intersection', subject: unknown, clips: unknown[]): MultiPoly {
  const run = (sub: unknown, cl: unknown[]) => (polygonClipping[op] as (a: unknown, ...b: unknown[]) => unknown)(sub, ...cl) as MultiPoly;
  const snap = (g: unknown, q: number): unknown => (Array.isArray(g) ? (typeof g[0] === 'number' ? [Math.round((g[0] as number) / q) * q, Math.round((g[1] as number) / q) * q] : g.map((x) => snap(x, q))) : g);
  try {
    return run(subject, clips);
  } catch {
    /* retry below */
  }
  for (const q of [1e-3, 1e-2]) {
    try {
      return run(snap(subject, q), clips.map((c) => snap(c, q)));
    } catch {
      /* next grid */
    }
  }
  if (op === 'difference' && clips.length > 1) {
    let cur: unknown = snap(subject, 1e-3);
    for (const c of clips) {
      for (const q of [1e-3, 1e-2, 5e-2]) {
        try {
          cur = run(snap(cur, q), [snap(c, q)]);
          break;
        } catch {
          /* coarser grid, else this cut is left out */
        }
      }
    }
    return cur as MultiPoly;
  }
  return [];
}

const fromRing = (r: Ring): V[] => {
  const pts = r.map(([x, y]) => ({ x, y }));
  if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts.pop();
  return pts;
};

/** a parallelogram/rectangle part grown by `c` along both of its axes */
function grow(q: V[], c: number): V[] {
  const u = norm(sub(q[1], q[0]));
  const w = norm(sub(q[3], q[0]));
  return [
    add(add(q[0], mul(u, -c)), mul(w, -c)),
    add(add(q[1], mul(u, c)), mul(w, -c)),
    add(add(q[2], mul(u, c)), mul(w, c)),
    add(add(q[3], mul(u, -c)), mul(w, c)),
  ];
}

/** main direction of a polygon: its longest edge (degrees) */
export function mainAngle(p: V[]): number {
  let best = 0;
  let ang = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const l = dist(a, b);
    if (l > best) {
      best = l;
      ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI; // degrees (geometry.rotate)
    }
  });
  return ang;
}

/**
 * split polygons with holes into simple pieces: bands across the main direction at the holes' extents – inside a band a
 * hole spans the whole band, so the band falls apart into hole-free parts (repeated a few times for nested cases)
 */
function simplePieces(poly: [Ring, ...Ring[]][], angle: number, depth = 0): V[][] {
  const out: V[][] = [];
  for (const pg of poly) {
    const [outer, ...holes] = pg;
    if (!holes.length || depth > 3) {
      const p = fromRing(outer);
      if (p.length >= 3 && Math.abs(polygonArea(p)) > 1) out.push(p);
      continue;
    }
    const local = (r: Ring) => r.map(([x, y]) => rotate({ x, y }, -angle));
    const ol = local(outer);
    const xs = [Math.min(...ol.map((p) => p.x)), Math.max(...ol.map((p) => p.x))];
    const cuts = new Set<number>(xs);
    for (const h of holes) for (const p of local(h)) cuts.add(Math.round(p.x * 100) / 100);
    const sorted = [...cuts].sort((a, b) => a - b);
    const yMin = Math.min(...ol.map((p) => p.y)) - 1;
    const yMax = Math.max(...ol.map((p) => p.y)) + 1;
    for (let i = 0; i + 1 < sorted.length; i++) {
      if (sorted[i + 1] - sorted[i] < 0.5) continue;
      const band = [
        { x: sorted[i], y: yMin },
        { x: sorted[i + 1], y: yMin },
        { x: sorted[i + 1], y: yMax },
        { x: sorted[i], y: yMax },
      ].map((p) => rotate(p, angle));
      const parts = safeClip('intersection', pg, [[toRing(band)]]) as [Ring, ...Ring[]][];
      out.push(...simplePieces(parts, angle, depth + 1));
    }
  }
  return out;
}

export interface SurfacePlan {
  polygons: V[][];
  spots: number;
}

/** surface parking on the free land of the zone */
export function planSurfaceParking(zone: V[], buildingParts: V[][], required: number, props: ParkingProps, clearance = 3): SurfacePlan {
  if (required <= 0) return { polygons: [], spots: 0 };
  const blocked = buildingParts.map((q) => [toRing(grow(q, clearance))]);
  let free = [[toRing(zone)]] as unknown as [Ring, ...Ring[]][];
  if (blocked.length) free = safeClip('difference', free, blocked) as [Ring, ...Ring[]][];
  const angle = mainAngle(zone);
  const pieces = simplePieces(free, angle)
    .map((p) => ({ p, n: parkingLayout(p, props).spotCount }))
    .filter((x) => x.n >= 4)
    .sort((a, b) => b.n - a.n);
  const polygons: V[][] = [];
  let spots = 0;
  for (const { p, n } of pieces) {
    if (spots >= required) break;
    const need = required - spots;
    if (n > need * 1.1 + 4) {
      // cut the piece back along its long axis to the smallest part that still holds the demand
      const cut = trimTo(p, need, props);
      polygons.push(cut.p);
      spots += cut.n;
    } else {
      polygons.push(p);
      spots += n;
    }
  }
  return { polygons, spots };
}

function trimTo(p: V[], need: number, props: ParkingProps): { p: V[]; n: number } {
  const angle = mainAngle(p);
  const l = p.map((q) => rotate(q, -angle));
  const x0 = Math.min(...l.map((q) => q.x));
  const x1 = Math.max(...l.map((q) => q.x));
  const y0 = Math.min(...l.map((q) => q.y)) - 1;
  const y1 = Math.max(...l.map((q) => q.y)) + 1;
  const part = (f: number) => {
    const x = x0 + (x1 - x0) * f;
    const rect = [{ x: x0 - 1, y: y0 }, { x, y: y0 }, { x, y: y1 }, { x: x0 - 1, y: y1 }].map((q) => rotate(q, angle));
    const r = safeClip('intersection', [toRing(p)], [[toRing(rect)]]) as [Ring, ...Ring[]][];
    const best = r.map((pg) => fromRing(pg[0])).sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0];
    return best ? { p: best, n: parkingLayout(best, props).spotCount } : { p, n: 0 };
  };
  let lo = 0.05;
  let hi = 1;
  let best = { p, n: parkingLayout(p, props).spotCount };
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    const r = part(mid);
    if (r.n >= need) {
      best = r;
      hi = mid;
    } else lo = mid;
  }
  return best;
}


// ------------------------------------------------------------------------------------------------------------------
// Underground garage:
//  · perimeter: a row of 90° spots along every wall, their fronts on the outline inset by the spot depth; in front of
//    them the perimeter drive aisle (outline inset by depth + aisle)
//  · inner island (outline inset by depth + aisle): double rows back to back along axes every 2·depth + aisle,
//    parallel to the island's long side – the spots face the aisles between the axes
//  · building cores are cut out of the island grown by the aisle width (an aisle all round every core); wall spots
//    whose access aisle runs into a core are dropped
//  · ramp: aisle-wide, 1:7 × 3 m long, from a wall edge into the garage; its body, the occupied zone (axis extended by
//    the aisle width at both ends) and the manoeuvring zones before both ends stay free of spots. The ramp position is
//    chosen among street edges first, by the most spots per level ("least-spaces" choice for connections).
// Only spots that pass all checks are returned, so drawing and counting use the same geometry.
// ------------------------------------------------------------------------------------------------------------------

/** ramp gradient 1:7 (default `parkingRampInclination`), storey height 3 m */
export const RAMP_SLOPE = 7;
export const GARAGE_LEVEL_HEIGHT = 3;
export const RAMP_LENGTH = RAMP_SLOPE * GARAGE_LEVEL_HEIGHT;

export interface GarageProps {
  spotWidth?: number;
  spotDepth?: number;
  aisleWidth?: number;
}

export interface GarageLayout {
  /** spot rectangles: [front-start, front-end, back-end, back-start] */
  spots: V[][];
  /** inner island(s) and perimeter line – for drawing the aisles */
  perimeterLines: V[][];
  /**
   * Bandlayout: Randstreifen zwischen Grenze und eingerückten Kernen – für Fahrzeuge nicht erreichbar, Platz für Keller und
   * Nebenräume (basement.ts). Fehlt bei den übrigen Layouts.
   */
  strips?: V[][];
  rampZones: RampZones | null;
}

export interface RampZones {
  body: V[];
  occupied: V[];
  maneuvering: V[][];
}

const gp = (p: GarageProps) => ({ w: p.spotWidth ?? 2.5, d: p.spotDepth ?? 5, a: Math.max(p.aisleWidth ?? 6.5, 5.5) });

/** convex polygons overlap by more than `tol` (separating axis test) */
export function convexOverlap(a: V[], b: V[], tol = 0.05): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]);
      const l = Math.hypot(e.x, e.y);
      if (l < 1e-9) continue;
      const n = { x: -e.y / l, y: e.x / l };
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of a) { const t = dot(p, n); a0 = Math.min(a0, t); a1 = Math.max(a1, t); }
      for (const p of b) { const t = dot(p, n); b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
      if (a1 <= b0 + tol || b1 <= a0 + tol) return false;
    }
  }
  return true;
}

/**
 * robust inward offset with sharp corners: the polygon minus a 2·d wide band along every edge, each band extended by d
 * past both ends (that closes the wedge at reflex corners, so they stay sharp); outer rings CCW
 */
export function insetRings(poly: V[], dist0: number): V[][] {
  const P = ensureCCW(poly);
  const n = P.length;
  const cuts: Ring[][] = [];
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const b = P[(i + 1) % n];
    if (dist(a, b) < 1e-6) continue;
    const u = norm(sub(b, a));
    const w = { x: -u.y * dist0, y: u.x * dist0 };
    const a0 = sub(a, mul(u, dist0));
    const b0 = add(b, mul(u, dist0));
    cuts.push([toRing([sub(a0, w), sub(b0, w), add(b0, w), add(a0, w)])]);
  }
  const res = safeClip('difference', [toRing(P)], cuts) as [Ring, ...Ring[]][];
  return res.map((pg) => ensureCCW(fromRing(pg[0]))).filter((p) => p.length >= 3 && Math.abs(polygonArea(p)) > 1);
}

/** the zones around a ramp [wall-start, wall-end, inner-end, inner-start] (`clearanceZones`) */
export function rampZones(ramp: V[], aisle: number): RampZones {
  const a = mul(add(ramp[0], ramp[1]), 0.5);
  const b = mul(add(ramp[2], ramp[3]), 0.5);
  const w = dist(ramp[0], ramp[1]);
  const u = norm(sub(b, a));
  const rect = (p: V, q: V, width: number): V[] => {
    const n = { x: -u.y * (width / 2), y: u.x * (width / 2) };
    return [sub(p, n), sub(q, n), add(q, n), add(p, n)];
  };
  return {
    body: ramp,
    occupied: rect(sub(a, mul(u, aisle)), add(b, mul(u, aisle)), w),
    maneuvering: [rect(sub(a, mul(u, 2 * aisle)), sub(a, mul(u, aisle)), w + aisle), rect(add(b, mul(u, aisle)), add(b, mul(u, 2 * aisle)), w + aisle)],
  };
}

/** spots along a line a→b, the spot extending to the side `side` (unit vector) by `depth` – centred on the line */
function rowSpots(a: V, b: V, side: V, w: number, depth: number): V[][] {
  const len = dist(a, b);
  const n = Math.floor(len / w + 1e-6);
  if (n < 1) return [];
  const u = norm(sub(b, a));
  const s0 = add(a, mul(u, (len - n * w) / 2));
  const out: V[][] = [];
  for (let k = 0; k < n; k++) {
    const p0 = add(s0, mul(u, k * w));
    const p1 = add(p0, mul(u, w));
    out.push([p0, p1, add(p1, mul(side, depth)), add(p0, mul(side, depth))]);
  }
  return out;
}

/** unit vector from the front edge of a spot (spot[0]→spot[1]) into the aisle – perpendicular to the front, also for angled spots */
export function aisleDir(spot: V[]): V {
  const u = norm(sub(spot[1], spot[0]));
  const n = { x: -u.y, y: u.x };
  return dot(n, sub(spot[3], spot[0])) > 0 ? mul(n, -1) : n;
}

/** the aisle strip in front of a spot (its front edge is spot[0]→spot[1]) */
function frontAisle(spot: V[], aisle: number): V[] {
  const n = aisleDir(spot);
  return [spot[0], spot[1], add(spot[1], mul(n, aisle)), add(spot[0], mul(n, aisle))];
}

/** intervals where the horizontal line y = c lies inside the polygon */
function scanline(poly: V[], c: number): [number, number][] {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    if ((p.y > c) !== (q.y > c)) xs.push(p.x + ((c - p.y) / (q.y - p.y)) * (q.x - p.x));
  }
  xs.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

/**
 * split a concave island into convex parts (`innerZones`: cut at every reflex corner along the shorter extension
 * of its edges; the cut becomes an aisle-wide drive aisle between the parts)
 */
export function convexParts(poly: V[], aisle: number, depth = 0): V[][] {
  const P = ensureCCW(poly);
  const n = P.length;
  // the cut continues one edge of the reflex corner; the aisle strip lies beside it on the far side, so the part along
  // that edge keeps a straight side
  let cut: { v: V; dir: V; side: V; len: number } | null = null;
  for (let i = 0; i < n && depth < 12; i++) {
    const a = P[(i - 1 + n) % n];
    const v = P[i];
    const b = P[(i + 1) % n];
    const e0 = norm(sub(v, a));
    const e1 = norm(sub(b, v));
    if (cross(e0, e1) > -Math.sin((25 * Math.PI) / 180)) continue; // not (clearly) reflex
    for (const [dir, edge] of [[e0, e0], [mul(e1, -1), e1]] as [V, V][]) {
      const len = rayCast(add(v, mul(dir, 1e-6)), dir, P);
      const side = { x: edge.y, y: -edge.x }; // right of the followed edge (its own part lies left)
      if (Number.isFinite(len) && len > 0.1 && (!cut || len < cut.len)) cut = { v, dir, side, len };
    }
  }
  if (!cut) return [P];
  const end = add(cut.v, mul(cut.dir, cut.len + 0.5));
  const strip = [cut.v, end, add(end, mul(cut.side, aisle)), add(cut.v, mul(cut.side, aisle))];
  const res = safeClip('difference', [toRing(P)], [[toRing(strip)]]) as [Ring, ...Ring[]][];
  const parts = res.map((pg) => fromRing(pg[0])).filter((p) => p.length >= 3 && Math.abs(polygonArea(p)) > 4);
  if (parts.length === 1 && Math.abs(Math.abs(polygonArea(parts[0])) - Math.abs(polygonArea(P))) < 1) return parts; // no progress
  return parts.flatMap((p) => convexParts(p, aisle, depth + 1));
}

/**
 * layout of one garage level (all in one frame)
 * @param obstacles further convex rectangles on this level, treated like cores (no spot on them, no access aisle into
 *   them, a drive ring where one stands in an aisle) – the cellar zone of the 1st basement (basement.ts)
 */
// ------------------------------------------------------------------------------------------------------------------
// Erreichbarkeit (20.11.2026): Raster der Garage, befahrbar ist, was mindestens eine halbe Fahrspur von Wänden, Kernen,
// Nebenräumen und Stellplätzen entfernt ist. Ein Stellplatz zählt nur, wenn die Fahrgasse vor ihm von der Rampe aus
// befahrbar erreicht wird (ohne Rampe: vom größten zusammenhängenden Fahrbereich). Damit ersetzt eine Prüfung die pauschalen
// Fahrringe um jeden Kern.
// ------------------------------------------------------------------------------------------------------------------
const CELL = 0.5;
/** halbe Fahrspur: Durchfahrten sind mindestens 3 m breit (Zu- und Abfahrten 2,75 m, § 2 M-GarVO) */
const LANE_HALF = 1.5;

function pointIn(p: V, poly: V[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

interface Reach {
  /**
   * die Stellplätze, vor denen die Fahrgasse in voller Tiefe frei ist (`aisleOf`: nötige Tiefe je Stellplatz) und von der Rampe
   * aus durchgehend befahrbar erreicht wird
   */
  filter: (spots: V[][], aisleOf: (s: V[]) => number) => V[][];
}

function makeReach(P: V[], solids: V[][], zones: RampZones | null): Reach {
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const x0 = Math.min(...xs) - CELL, y0 = Math.min(...ys) - CELL;
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL) + 2;
  const ny = Math.ceil((Math.max(...ys) - y0) / CELL) + 2;
  const at = (i: number, j: number): V => ({ x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL });
  const idx = (p: V) => {
    const i = Math.floor((p.x - x0) / CELL), j = Math.floor((p.y - y0) / CELL);
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
  };
  const mark = (grid: Uint8Array, poly: V[], v: number) => {
    const i0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.x)) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(...poly.map((p) => p.x)) - x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.y)) - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((Math.max(...poly.map((p) => p.y)) - y0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointIn(at(i, j), poly)) grid[j * nx + i] = v;
  };
  // fest: außerhalb des Umrisses und auf Kernen/Nebenräumen
  const fixed = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!pointIn(at(i, j), P)) fixed[j * nx + i] = 1;
  for (const c of solids) mark(fixed, c, 1);
  // Rampe mit ihren Zonen: immer befahrbar (sie beginnt an der Wand), Ausgangspunkt der Erreichbarkeit
  const rampCells = new Uint8Array(nx * ny);
  if (zones) for (const z of [zones.occupied, ...zones.maneuvering]) mark(rampCells, z, 1);
  const R = LANE_HALF / CELL;

  const filter = (spots0: V[][], aisleOf: (s: V[]) => number): V[][] => {
    let spots = spots0;
    for (let pass = 0; pass < 3 && spots.length; pass++) {
      const occ = Uint8Array.from(fixed);
      for (const s of spots) mark(occ, s, 1);
      // Abstand zum nächsten Hindernis (Chamfer 3-4, in Zellen × 3)
      const D = new Float32Array(nx * ny).fill(1e6);
      for (let k = 0; k < occ.length; k++) if (occ[k]) D[k] = 0;
      const relax = (k: number, i: number, j: number, di: number, dj: number, c: number) => {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) { if (D[k] > c) D[k] = c; return; } // Rand des Rasters = außen
        const v = D[jj * nx + ii] + c;
        if (v < D[k]) D[k] = v;
      };
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; relax(k, i, j, -1, 0, 3); relax(k, i, j, 0, -1, 3); relax(k, i, j, -1, -1, 4); relax(k, i, j, 1, -1, 4); }
      for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; relax(k, i, j, 1, 0, 3); relax(k, i, j, 0, 1, 3); relax(k, i, j, 1, 1, 4); relax(k, i, j, -1, 1, 4); }
      const drive = new Uint8Array(nx * ny);
      for (let k = 0; k < drive.length; k++) drive[k] = !occ[k] && (D[k] / 3 >= R - 0.5 || rampCells[k]) ? 1 : 0;
      // Zusammenhang
      const comp = new Int32Array(nx * ny).fill(-1);
      const sizes: number[] = [];
      const hasRamp: boolean[] = [];
      const stack: number[] = [];
      for (let k0 = 0; k0 < drive.length; k0++) {
        if (!drive[k0] || comp[k0] >= 0) continue;
        const id = sizes.length;
        let n = 0, ramp = false;
        comp[k0] = id;
        stack.push(k0);
        while (stack.length) {
          const k = stack.pop()!;
          n++;
          if (rampCells[k]) ramp = true;
          const i = k % nx;
          for (const q of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (q >= 0 && q < drive.length && drive[q] && comp[q] < 0) { comp[q] = id; stack.push(q); }
        }
        sizes.push(n);
        hasRamp.push(ramp);
      }
      if (!sizes.length) return [];
      const withRamp = sizes.map((_, i) => i).filter((i) => hasRamp[i]);
      const pool = withRamp.length ? withRamp : sizes.map((_, i) => i);
      const main = pool.reduce((a, b) => (sizes[b] > sizes[a] ? b : a));
      const reached = (p: V) => {
        const k = idx(p);
        if (k < 0) return false;
        const i = k % nx, j = (k - i) / nx;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < nx && jj < ny && comp[jj * nx + ii] === main) return true;
        }
        return false;
      };
      const free = (p: V) => {
        const k = idx(p);
        return k >= 0 && !occ[k];
      };
      const kept = spots.filter((s) => {
        const n = aisleDir(s);
        const depth = aisleOf(s);
        // die Fahrgasse vor dem Stellplatz: in voller Tiefe frei von Stellplätzen, Kernen, Räumen und Wänden …
        for (const t of [0.15, 0.5, 0.85]) {
          const f = add(s[0], mul(sub(s[1], s[0]), t));
          for (const q of [0.35, depth / 2, depth - 0.35]) if (!free(add(f, mul(n, q)))) return false;
        }
        // … und ihre Mitte liegt im durchgehend befahrbaren Bereich
        return reached(add(mul(add(s[0], s[1]), 0.5), mul(n, Math.min(depth / 2, LANE_HALF + 0.75))));
      });
      if (kept.length === spots.length) return kept;
      spots = kept;
    }
    return spots;
  };
  return { filter };
}

/**
 * Bleiben alle Stellplätze eines Layouts erreichbar, wenn zusätzliche Hindernisse (Nebenräume) dazukommen? Liefert die
 * erreichbaren. Für die Nebenraumzone (basement.ts): Räume dürfen nur dorthin, wo sie keine Fahrgasse unterbrechen.
 */
export function reachableWith(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, extra: V[][], spots: V[][]): V[][] {
  const { a, w } = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...extra.map((o) => ensureCCW(o))];
  return makeReach(P, solids, zones).filter(spots, aisleDepth(spots, a, w));
}

/** nötige Fahrgassentiefe je Stellplatz: aus seiner Form (senkrecht: Mindestmaß zur Breite, höchstens die eingestellte; schräg: nach Winkel) */
function aisleDepth(_spots: V[][], a: number, w: number): (s: V[]) => number {
  const fa = Math.min(a, minAisleByRule(GARAGE_RULES.MBO!.geometry!, w) ?? a);
  return (s) => {
    const u = norm(sub(s[1], s[0]));
    const side = sub(s[3], s[0]);
    const along = Math.abs(dot(u, side));
    const deep = Math.abs(cross(u, side));
    if (along < 0.05) return fa;
    const ang = (Math.atan2(deep, along) * 180) / Math.PI;
    return ANGLED.find((x) => Math.abs(x.angle - ang) < 6)?.aisle ?? fa;
  };
}

/** Schrägaufstellung wie beim ebenerdigen Parken (parking.ts PARKING_ANGLES): Tiefe der Reihe und Einbahn-Fahrgasse je Winkel */
const ANGLED = PARKING_ANGLES.filter((x) => x.spotAngle < 90 && x.spotAngle >= 45).map((x) => ({ angle: x.spotAngle, depth: x.spotDepth, aisle: x.minAisleWidth }));

/**
 * layout of one garage level (all in one frame): the better of the ring layout (`garageLayoutRing`) and the grid layout –
 * wall rows plus double rows over the whole inner area in two directions and several shifts, every spot checked for a
 * drivable way from the ramp (`makeReach`). Next to a core the aisle may narrow to the legal minimum for the spot width.
 * @param obstacles further convex rectangles on this level, treated like cores – the cellar zone of the 1st basement
 */
export function garageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][] = []): GarageLayout {
  // dieselbe Garage wird beim Planen mehrfach gerechnet (Rampensuche, Größenwahl, Nebenraumzone, Statistik): Ergebnis merken
  const r3 = (q: V[]) => q.map((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000)]);
  const key = JSON.stringify([r3(outline), cores.map(r3), ramp ? r3(ramp) : null, props.spotWidth, props.spotDepth, props.aisleWidth, obstacles.map(r3)]);
  const hit = layoutMemo.get(key);
  if (hit) return hit;
  const res = computeGarageLayout(outline, cores, ramp, props, obstacles);
  if (layoutMemo.size >= 400) layoutMemo.delete(layoutMemo.keys().next().value!);
  layoutMemo.set(key, res);
  return res;
}
const layoutMemo = new Map<string, GarageLayout>();

function computeGarageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][]): GarageLayout {
  const ring = garageLayoutRing(outline, cores, ramp, props, obstacles);
  const { w, d, a } = gp(props);
  const P = ensureCCW(outline);
  const zones = ring.rampZones;
  const rampBlock = zones ? [zones.occupied, ...zones.maneuvering] : [];
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.filter((o) => o.length >= 3).map((o) => ensureCCW(o))];
  // vor dem Stellplatz frei: die eingestellte Fahrgasse, neben einem Kern mindestens das Mindestmaß der Muster-Garagenverordnung
  const fa = Math.min(a, minAisleByRule(GARAGE_RULES.MBO!.geometry!, w) ?? a);
  // Hüllrechtecke vor der genauen Überlappungsprüfung: die meisten Paare liegen weit auseinander
  type Box = { poly: V[]; x0: number; y0: number; x1: number; y1: number };
  const box = (poly: V[]): Box => ({ poly, x0: Math.min(...poly.map((p) => p.x)), y0: Math.min(...poly.map((p) => p.y)), x1: Math.max(...poly.map((p) => p.x)), y1: Math.max(...poly.map((p) => p.y)) });
  const solidBoxes = solids.map(box);
  const rampBoxes = rampBlock.map(box);
  const bodyBox = zones ? box(zones.body) : null;
  const hits = (q: V[], list: Box[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of q) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    for (const b of list) if (b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1 && convexOverlap(q, b.poly)) return true;
    return false;
  };
  const depthOf = aisleDepth([], a, w);
  const ok = (s: V[], depth = fa) => {
    if (hits(s, solidBoxes) || hits(s, rampBoxes)) return false;
    const f = frontAisle(s, depth);
    return !hits(f, solidBoxes) && !(bodyBox && hits(f, [bodyBox]));
  };
  // der Umriss ist meist ein Rechteck: Stellplätze weit im Inneren brauchen die genaue Lageprüfung nicht
  const inP = (s: V[]) => polygonInside(s, P, 0.05);
  const reach = makeReach(P, solids, zones);
  const perimeter: V[][] = [];
  for (const line of ring.perimeterLines) {
    for (let i = 0; i < line.length; i++) {
      const p = line[i];
      const q = line[(i + 1) % line.length];
      if (dist(p, q) < w) continue;
      const u = norm(sub(q, p));
      const out = { x: u.y, y: -u.x };
      for (const s of rowSpots(p, q, out, w, d)) {
        if (!polygonInside(s, P, 0.05) || perimeter.some((o) => convexOverlap(s, o)) || !ok(s)) continue;
        perimeter.push(s);
      }
    }
  }
  const islands = insetRings(P, d + a);
  const g = 2 * d + a;
  const STEPS = 8;
  let best: V[][] = reach.filter(perimeter, depthOf);
  // Kandidaten erst sammeln, dann nach Rohzahl absteigend prüfen: die teure Erreichbarkeit läuft nur, solange ein Kandidat
  // die beste geprüfte Lösung noch übertreffen kann
  const cands: { spots: V[][]; grid: boolean }[] = [];
  const base = mainAngle(P);
  for (const ang of [base, base + 90]) {
    const locs = islands.map((isl) => isl.map((p) => rotate(p, -ang)));
    if (!locs.length) continue;
    const y0 = Math.min(...locs.flatMap((l) => l.map((p) => p.y)));
    const y1 = Math.max(...locs.flatMap((l) => l.map((p) => p.y)));
    for (let k = 0; k < STEPS; k++) {
      const got: V[][] = [];
      for (let c = y0 + d + 0.01 + (k * g) / STEPS - g; c <= y1 + d; c += g) {
        locs.forEach((loc, li) => {
          for (const [xa, xb] of scanline(loc, c)) {
            for (const side of [-1, 1]) {
              for (const sl of rowSpots({ x: xa, y: c }, { x: xb, y: c }, { x: 0, y: side }, w, d)) {
                const s = [sl[3], sl[2], sl[1], sl[0]].map((p) => rotate(p, ang));
                if (!polygonInside(s, islands[li], 0.05) || !ok(s)) continue;
                got.push(s);
              }
            }
          }
        });
      }
      cands.push({ spots: [...perimeter, ...got], grid: false });
    }
  }
  // Raster ohne Randreihen: Doppelreihen über die ganze Garage, an beiden Enden jeder Reihe eine Querfahrgasse. So können
  // Kerne nahe der Wand in einem Stellplatzband stehen und die Fahrgasse läuft an der Wand entlang.
  let grid = false;
  // senkrecht mit der eingestellten Fahrgasse, dazu 75°, 60° und 45° mit Einbahn-Fahrgasse (Reihentiefe und Gasse wie beim
  // ebenerdigen Parken); die Querfahrgassen an den Reihenenden bleiben in voller Breite
  const variants = [{ angle: 90, depth: d, aisle: a }, ...ANGLED];
  for (const ang of [base, base + 90]) {
    const loc = P.map((p) => rotate(p, -ang));
    const y0 = Math.min(...loc.map((p) => p.y));
    const y1 = Math.max(...loc.map((p) => p.y));
    for (const v of variants) {
      const gv = 2 * v.depth + v.aisle;
      const pitch = w / Math.sin((v.angle * Math.PI) / 180);
      const slant = v.angle === 90 ? 0 : v.depth / Math.tan((v.angle * Math.PI) / 180);
      const steps = Math.max(6, Math.round(gv / (v.angle === 90 ? 0.75 : 1.5)));
      for (let k = 0; k < steps; k++) {
        const got: V[][] = [];
        for (let c = y0 + (k * gv) / steps - gv; c <= y1 + v.depth; c += gv) {
          for (const side of [-1, 1]) {
            // die Reihe reicht von der Achse v.depth weit: Länge aus der Mitte der Reihe, damit sie an schrägen Wänden passt
            for (const [xa, xb] of scanline(loc, c + side * v.depth * 0.5)) {
              if (xb - xa < 2 * a + pitch + slant) continue;
              for (const sl of rowSpots({ x: xa + a, y: c + side * v.depth }, { x: xb - a - slant, y: c + side * v.depth }, { x: 0, y: -side }, pitch, v.depth)) {
                // sl: [Front0, Front1, Achse1, Achse0]; schräg: die Rückseite um slant in Fahrtrichtung versetzt
                const s = [sl[0], sl[1], { x: sl[2].x + slant, y: sl[2].y }, { x: sl[3].x + slant, y: sl[3].y }].map((p) => rotate(p, ang));
                if (!polygonInside(s, P, 0.05) || !ok(s, v.angle === 90 ? fa : v.aisle)) continue;
                got.push(s);
              }
            }
          }
        }
        cands.push({ spots: got, grid: true });
      }
    }
  }
  const bands: { spots: V[][]; strips: V[][] }[] = [];
  // Bandlayout (Skizze des Nutzers, 20.11.2026): Fahrgassen parallel zur langen Seite. An jeder Längswand ein Randband, das
  // sich nach den Kernen dort richtet – stehen sie an der Wand, liegt die Stellplatzreihe an der Wand und die Kerne
  // unterbrechen sie; sind sie eingerückt, bleibt außen ein Streifen (für Keller, basement.ts) und die Reihe liegt in der
  // Flucht der Kerne davor. Dazwischen Doppelreihen; der Rest der Breite geht in die Fahrgassen. Quergassen an beiden Enden.
  // die Rampe bestimmt die Richtung mit: liegt sie nicht bündig an einer Wand, laufen die Fahrgassen parallel zu ihr
  const rampAxis = zones ? norm(sub(mul(add(zones.body[2], zones.body[3]), 0.5), mul(add(zones.body[0], zones.body[1]), 0.5))) : null;
  const rampFlush = zones ? Math.min(distToPolygonBoundary(mul(add(zones.body[0], zones.body[3]), 0.5), P), distToPolygonBoundary(mul(add(zones.body[1], zones.body[2]), 0.5), P)) < 0.3 : true;
  // Richtung: die Fahrgassen laufen längs der langen Seite; quer dazu nur, wenn eine nicht bündige Rampe es verlangt oder
  // längs kein Platz entsteht
  const alongRamp = (ang: number) => !rampAxis || rampFlush || Math.abs(dot(rampAxis, rotate({ x: 1, y: 0 }, ang))) >= 0.7;
  for (const ang of alongRamp(base) ? [base, base + 90] : [base + 90]) {
    if (ang !== base && alongRamp(base) && bands.some((c) => c.spots.length > 0)) break;
    const loc = P.map((p) => rotate(p, -ang));
    const y0 = Math.min(...loc.map((p) => p.y));
    const y1 = Math.max(...loc.map((p) => p.y));
    const coreBoxes = cores.map((c) => {
      const q = c.map((p) => rotate(p, -ang));
      return { y0: Math.min(...q.map((p) => p.y)), y1: Math.max(...q.map((p) => p.y)) };
    });
    const blockLoc = [...solids, ...rampBlock].map((c) => {
      const q = c.map((p) => rotate(p, -ang));
      return { x0: Math.min(...q.map((p) => p.x)), x1: Math.max(...q.map((p) => p.x)), y0: Math.min(...q.map((p) => p.y)), y1: Math.max(...q.map((p) => p.y)) };
    });
    // Einrückung der Kerne an jeder Längswand; unter 2 m gilt der Kern als an der Wand, ab Reihentiefe + Gasse als Kern im Inneren
    const gapOf = (lo: boolean): number[] => {
      const gaps = coreBoxes.map((c) => (lo ? c.y0 - y0 : y1 - c.y1)).filter((gap) => gap < d + a);
      const gmin = gaps.length ? Math.min(...gaps) : 0;
      // eingerückt: der Streifen außen ist verbindlich (Keller außen, Stellplätze in der Flucht der Kerne davor)
      return gmin >= 2 ? [gmin] : [0];
    };
    for (const gLo of gapOf(true))
      for (const gHi of gapOf(false))
        for (const edges of [3, 1, 2] as const) {
          // edges: Bit 1 = Reihe am unteren Rand, Bit 2 = am oberen
          const lo = edges & 1 ? y0 + gLo + d : y0 + gLo;
          const hi = edges & 2 ? y1 - gHi - d : y1 - gHi;
          const M = hi - lo;
          if (M < a) continue;
          const k = Math.floor((M - a + 1e-6) / (2 * d + a));
          const aw = (M - k * 2 * d) / (k + 1);
          const got: V[][] = [];
          const row = (front: number, side: 1 | -1, trim: number) => {
            // side: Richtung vom Stellplatz zur Fahrgasse; die Reihe reicht von `front` d weit nach −side
            // Kerne, Nebenräume und Rampenzonen im Band teilen die Reihe: jedes freie Stück wird für sich mit Plätzen gefüllt
            const ya = Math.min(front, front - side * d), yb = Math.max(front, front - side * d);
            const cuts = blockLoc.filter((c) => c.y1 > ya + 0.05 && c.y0 < yb - 0.05).map((c) => [c.x0, c.x1] as [number, number]).sort((p, q) => p[0] - q[0]);
            for (const [xa0, xb0] of scanline(loc, front - side * d * 0.5)) {
              let xa = xa0 + trim;
              const pieces: [number, number][] = [];
              for (const [c0, c1] of cuts) {
                if (c1 <= xa || c0 >= xb0 - trim) continue;
                if (c0 - xa >= w) pieces.push([xa, c0]);
                xa = Math.max(xa, c1);
              }
              if (xb0 - trim - xa >= w) pieces.push([xa, xb0 - trim]);
              for (const [pa, pb] of pieces)
                for (const sl of rowSpots({ x: pa, y: front }, { x: pb, y: front }, { x: 0, y: -side }, w, d)) {
                  const s = sl.map((p) => rotate(p, ang));
                  if (!polygonInside(s, P, 0.05) || !ok(s)) continue;
                  got.push(s);
                }
            }
          };
          if (edges & 1) row(lo, 1, 0);
          if (edges & 2) row(hi, -1, 0);
          for (let j = 0; j < k; j++) {
            const back = lo + aw + d + j * (2 * d + aw);
            row(back - d, -1, a);
            row(back + d, 1, a);
          }
          const xa = Math.min(...loc.map((p) => p.x)), xb = Math.max(...loc.map((p) => p.x));
          const strip = (ya: number, yb: number): V[] => [{ x: xa, y: ya }, { x: xb, y: ya }, { x: xb, y: yb }, { x: xa, y: yb }].map((p) => rotate(p, ang));
          bands.push({ spots: got, strips: [...(gLo > 0 ? [strip(y0, y0 + gLo)] : []), ...(gHi > 0 ? [strip(y1 - gHi, y1)] : [])] });
        }
  }
  // auch das Ringlayout zählt nur mit den Plätzen, die die Prüfung bestehen
  const ringKept = reach.filter(ring.spots, depthOf);
  if (ringKept.length > best.length) best = ringKept;
  cands.sort((x, y) => y.spots.length - x.spots.length);
  for (const c of cands) {
    if (c.spots.length <= best.length) break;
    const kept = reach.filter(c.spots, depthOf);
    if (kept.length > best.length) {
      best = kept;
      grid = c.grid;
    }
  }
  // das Bandlayout hat Vorrang, solange es nicht deutlich weniger Plätze bringt als das beste der anderen Verfahren: es
  // lässt die Randflächen für Keller frei und hält die Fahrgassen gerade und durchgehend
  let band: V[][] = [];
  let strips: V[][] = [];
  for (const c of bands.sort((x, y) => y.spots.length - x.spots.length)) {
    if (c.spots.length <= band.length) break;
    const kept = reach.filter(c.spots, depthOf);
    if (kept.length > band.length) {
      band = kept;
      strips = c.strips;
    }
  }
  if (band.length >= 0.6 * best.length && band.length > 0) return { spots: band, perimeterLines: [], rampZones: zones, strips };
  return { spots: best, perimeterLines: grid ? [] : ring.perimeterLines, rampZones: zones };
}

/** the ring layout (until 20.11.2026 the only one): perimeter rows, inner island in convex parts, a drive ring round every core in an aisle */
export function garageLayoutRing(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][] = []): GarageLayout {
  const { w, d, a } = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, a) : null;
  const rampBlock = zones ? [zones.occupied, ...zones.maneuvering] : [];
  const solids = obstacles.length ? [...cores, ...obstacles.filter((o) => o.length === 4)] : cores;
  const coreSolid = solids.map((c, i) => (i < cores.length ? grow(ensureCCW(c), 0.3) : ensureCCW(c)));
  const coreRing = solids.map((c) => grow(ensureCCW(c), a));
  const spots: V[][] = [];
  /** a spot is free of the cores, of the ring around cores standing in an aisle and of the ramp zones, and its access aisle runs into neither a core nor the ramp */
  const ok = (s: V[], rings: V[][]) => {
    if (coreSolid.some((c) => convexOverlap(s, c)) || rings.some((c) => convexOverlap(s, c)) || rampBlock.some((z) => convexOverlap(s, z))) return false;
    const f = frontAisle(s, a);
    return !coreSolid.some((c) => convexOverlap(f, c)) && !(zones && convexOverlap(f, zones.body));
  };

  // cores standing in the perimeter aisle: the aisle is led round them on the inner side – they get a drive ring that
  // blocks the inner island (cores grown by the aisle width); wall spots only lose their place where the core
  // stands right in front of them (access check)
  const perimeterLines = insetRings(P, d);
  const islands = insetRings(P, d + a);
  const inRegion = (p: V, rings: V[][]) => rings.some((r) => polygonInside([p], r, 0));
  const inPerimeterAisle = (c: V[]) => {
    const pts = [...c, mul(c.reduce((s0, p) => add(s0, p), { x: 0, y: 0 }), 1 / c.length)];
    return pts.some((p) => inRegion(p, perimeterLines) && !inRegion(p, islands));
  };
  const baseRings = coreRing.filter((_, i) => inPerimeterAisle(solids[i]));

  // perimeter rows: fronts on the outline inset by the spot depth, spots outwards to the wall
  const perimeter: V[][] = [];
  for (const ring of perimeterLines) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (dist(p, q) < w) continue;
      const u = norm(sub(q, p));
      const out = { x: u.y, y: -u.x }; // CCW ring → right side is outside
      for (const s of rowSpots(p, q, out, w, d)) {
        if (!polygonInside(s, P, 0.05)) continue;
        if (perimeter.some((o) => convexOverlap(s, o))) continue;
        if (!ok(s, [])) continue;
        perimeter.push(s);
      }
    }
  }
  spots.push(...perimeter);

  // inner island, split into convex parts with drive aisles between them: double rows back to back. The row grid is
  // shifted and turned for the most spots, so cores come to stand in the spot bands; a core that still stands in an
  // aisle gets a drive ring around it.
  const g = 2 * d + a;
  const STEPS = 8;
  for (const piece of islands.flatMap((p) => convexParts(p, a))) {
    let best: V[][] = [];
    const base = mainAngle(piece);
    for (const ang of [base, base + 90]) {
      const loc = piece.map((p) => rotate(p, -ang));
      const y0 = Math.min(...loc.map((p) => p.y));
      const y1 = Math.max(...loc.map((p) => p.y));
      const x0 = Math.min(...loc.map((p) => p.x)) - 1;
      const x1 = Math.max(...loc.map((p) => p.x)) + 1;
      const coresLoc = coreSolid.map((c) => c.map((p) => rotate(p, -ang)));
      for (let k = 0; k < STEPS; k++) {
        const first = y0 + d + 0.01 + (k * g) / STEPS;
        const axes: number[] = [];
        for (let c = first - g; c <= y1 + d; c += g) axes.push(c);
        // aisle bands of this grid inside the piece; cores in them get a ring
        const bands = axes.flatMap((c) => [[c + d, c + d + a], [c - d - a, c - d]] as [number, number][]).map(([b0, b1]) => [Math.max(b0, y0), Math.min(b1, y1)] as [number, number]).filter(([b0, b1]) => b1 - b0 > 0.1);
        const rings = [...baseRings];
        coresLoc.forEach((c, i) => {
          const cx0 = Math.min(...c.map((p) => p.x));
          const cx1 = Math.max(...c.map((p) => p.x));
          if (cx1 < x0 || cx0 > x1) return;
          const cy0 = Math.min(...c.map((p) => p.y));
          const cy1 = Math.max(...c.map((p) => p.y));
          if (bands.some(([b0, b1]) => cy1 > b0 && cy0 < b1) && !rings.includes(coreRing[i])) rings.push(coreRing[i]);
        });
        const got: V[][] = [];
        for (const c of axes) {
          if (c < y0 - 0.01 || c > y1 + 0.01) continue;
          for (const [xa, xb] of scanline(loc, c)) {
            for (const side of [-1, 1]) {
              // back at the axis, front towards the aisle
              for (const sl of rowSpots({ x: xa, y: c }, { x: xb, y: c }, { x: 0, y: side }, w, d)) {
                const s = [sl[3], sl[2], sl[1], sl[0]].map((p) => rotate(p, ang));
                if (!polygonInside(s, piece, 0.05)) continue;
                if (!ok(s, rings)) continue;
                got.push(s);
              }
            }
          }
        }
        if (got.length > best.length) best = got;
      }
    }
    spots.push(...best);
  }
  return { spots, perimeterLines, rampZones: zones };
}

export interface GaragePlan {
  polygon: V[];
  ramp: V[] | null;
  cores: V[][];
  spotsPerLevel: number;
  levels: number;
  spots: number;
  /** demand not met because of the level limit */
  limited: boolean;
}

/** the ramp at position t (0…1) along edge i of the CCW outline: aisle-wide, RAMP_LENGTH long, inwards */
export function rampAt(outline: V[], i: number, t: number, width: number): V[] {
  const P = ensureCCW(outline);
  const a = P[i % P.length];
  const b = P[(i + 1) % P.length];
  const u = norm(sub(b, a));
  const inward = { x: -u.y, y: u.x };
  const p = add(a, mul(sub(b, a), t));
  const r0 = add(p, mul(u, -width / 2));
  const r1 = add(p, mul(u, width / 2));
  return [r0, r1, add(r1, mul(inward, RAMP_LENGTH)), add(r0, mul(inward, RAMP_LENGTH))];
}

/** the ramp at the outline point nearest to p (kept a little away from the corners) – for dragging it by hand */
export function rampNear(outline: V[], p: V, width: number): V[] | null {
  const P = ensureCCW(outline);
  let best: { i: number; t: number; d: number } | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const len = dist(a, b);
    if (len < width + 0.2) continue;
    const ab = sub(b, a);
    const lo = (width / 2 + 0.1) / len;
    const t = Math.max(lo, Math.min(1 - lo, dot(sub(p, a), ab) / (len * len)));
    const d = dist(p, add(a, mul(ab, t)));
    if (!best || d < best.d) best = { i, t, d };
  }
  return best ? rampAt(P, best.i, best.t, width) : null;
}

/** why a ramp is not possible here (null = valid): inside the garage, 1 m clear of the cores, its zones clear of them */
export function rampProblem(outline: V[], cores: V[][], ramp: V[], width: number, clearance = 1): 'outside' | 'core' | null {
  const P = ensureCCW(outline);
  if (!polygonInside(ramp, P, 0.05)) return 'outside';
  if (cores.some((c) => convexOverlap(ramp, grow(ensureCCW(c), clearance)))) return 'core';
  // the ramp must not end at (or start next to) a core: its occupied and manoeuvring zones stay clear of them
  const z = rampZones(ramp, width);
  if (cores.some((c) => [z.occupied, ...z.maneuvering].some((q) => convexOverlap(q, c)))) return 'core';
  return null;
}

/** ramp candidates along all edges (several positions per edge) */
function rampCandidates(P: V[], cores: V[][], streetEdges: [V, V][], width: number, maxPerEdge = 8): { ramp: V[]; street: boolean; t: number; corner: boolean; along: boolean }[] {
  const n = P.length;
  const onStreet = (a: V, b: V) =>
    streetEdges.some(([s, t]) => (distSeg(mul(add(a, b), 0.5), s, t) < 1.5 || dist(s, a) + dist(t, b) < 1 || dist(s, b) + dist(t, a) < 1) && Math.abs(dot(norm(sub(b, a)), norm(sub(t, s)))) > 0.98);
  const out: { ramp: V[]; street: boolean; t: number; corner: boolean; along: boolean }[] = [];
  const mainRad = (mainAngle(P) * Math.PI) / 180;
  const mainDir = { x: Math.cos(mainRad), y: Math.sin(mainRad) };
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const b = P[(i + 1) % n];
    const len = dist(a, b);
    if (len < width + 2) continue;
    const street = onStreet(a, b);
    const m = Math.max(1, Math.min(maxPerEdge, Math.floor(len / 6)));
    const ts = new Set<number>([0.5]);
    for (let k = 0; k <= m; k++) ts.add((width / 2 + 1 + ((len - width - 2) * k) / m) / len);
    // die Rampe läuft längs der langen Seite (parallel zu den Fahrgassen), wenn sie an einer kurzen Wand beginnt
    const along = Math.abs(dot(norm(sub(b, a)), mainDir)) < 0.5;
    // Ecklage: die Rampe liegt bündig an der Nachbarwand, also im Randbereich parallel zur Grenze (Nutzer 20.11.2026). Dort
    // genügt ein kleiner Abstand zum Kern; passt die volle Breite nicht, eine zweispurige Rampe von 6,0 m.
    let cornerFound = false;
    for (const wd of width > 6 ? [width, 6] : [width]) {
      for (const t of [(wd / 2 + 0.02) / len, 1 - (wd / 2 + 0.02) / len]) {
        const ramp = rampAt(P, i, t, wd);
        if (rampProblem(P, cores, ramp, wd, 0.3)) continue;
        out.push({ ramp, street, t, corner: true, along });
        cornerFound = true;
      }
      if (cornerFound) break;
    }
    for (const t of ts) {
      const ramp = rampAt(P, i, t, width);
      if (rampProblem(P, cores, ramp, width)) continue;
      out.push({ ramp, street, t, corner: false, along });
    }
  }
  return out;
}

/** the ramp position with the most spots per level (street edges first); null if there is none */
export function bestRamp(outline: V[], cores: V[][], streetEdges: [V, V][], props: GarageProps, maxPerEdge = 8): { ramp: V[] | null; spots: number } {
  const P = ensureCCW(outline);
  const { a } = gp(props);
  const cands = rampCandidates(P, cores, streetEdges, a, maxPerEdge);
  const byStreet = cands.some((c) => c.street) ? cands.filter((c) => c.street) : cands;
  // Rampen bevorzugt in der Ecke (Randbereich); nur ohne mögliche Ecklage die übrigen Lagen
  // … und sonst nur Lagen längs der Fahrgassen: eine Rampe quer von der langen Wand zerschneidet die Gassen (Nutzer 20.11.2026)
  const pool = byStreet.some((c) => c.corner) ? byStreet.filter((c) => c.corner) : byStreet.some((c) => c.along) ? byStreet.filter((c) => c.along) : byStreet;
  let ramp: V[] | null = null;
  let spots = 0;
  let bestT = Infinity;
  // die schnelle Schätzung der Größenwahl (wenige Lagen je Kante) nimmt eine Vorauswahl mit dem Ringlayout: nur die drei
  // besten Lagen bekommen das volle Layout; die endgültige Suche prüft alle
  const ranked = (maxPerEdge < 8
    ? pool.map((c) => ({ c, n: garageLayoutRing(P, cores, c.ramp, props).spots.length, dt: Math.abs(c.t - 0.5) })).sort((x, y) => y.n - x.n || x.dt - y.dt).slice(0, 3)
    : pool.map((c) => ({ c })));
  for (const { c } of ranked) {
    const n = garageLayout(P, cores, c.ramp, props).spots.length;
    const dt = Math.abs(c.t - 0.5);
    if (n > spots || (n === spots && dt < bestT)) {
      spots = n;
      ramp = c.ramp;
      bestT = dt;
    }
  }
  if (!ramp) spots = garageLayout(P, cores, null, props).spots.length;
  return { ramp, spots };
}

function distSeg(p: V, a: V, b: V): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-9)));
  return dist(p, add(a, mul(ab, t)));
}

/** underground garage under the zone: ramp position with the most spots (street edges first), levels from the demand */
export function planGarage(zone: V[], cores: V[][], streetEdges: [V, V][], required: number, maxLevels: number, props: GarageProps): GaragePlan | null {
  if (required <= 0) return null;
  const P = ensureCCW(zone);
  const { ramp, spots: perLevel } = bestRamp(P, cores, streetEdges, props);
  if (perLevel <= 0) return null;
  const wanted = Math.ceil(required / perLevel);
  const limit = Math.max(1, Math.floor(maxLevels));
  const levels = Math.max(1, Math.min(limit, wanted));
  return { polygon: P, ramp, cores, spotsPerLevel: perLevel, levels, spots: perLevel * levels, limited: wanted > limit };
}

/**
 * Garage sized to the demand: it starts from the rectangle around the buildings (in the zone's main direction,
 * courtyard included). Too many spots → the rectangle is cut back along its long side (the street end stays); too few →
 * it grows on all sides beyond the buildings, never beyond the zone (plot). The fewest levels that can meet the demand
 * are used, and for them the smallest garage that still meets it (bisection on the size).
 */
export function planGarageSized(
  zone: V[],
  buildingParts: V[][],
  cores: V[][],
  streetEdges: [V, V][],
  required: number,
  maxLevels: number,
  props: GarageProps,
): GaragePlan | null {
  if (required <= 0) return null;
  const Z = ensureCCW(zone);
  const pts = buildingParts.flat();
  if (!pts.length) return planGarage(Z, cores, streetEdges, required, maxLevels, props);
  const ang = mainAngle(Z);
  const loc = pts.map((p) => rotate(p, -ang));
  const bx0 = Math.min(...loc.map((p) => p.x));
  const bx1 = Math.max(...loc.map((p) => p.x));
  const by0 = Math.min(...loc.map((p) => p.y));
  const by1 = Math.max(...loc.map((p) => p.y));
  const zl = Z.map((p) => rotate(p, -ang));
  const grow0 = Math.max(Math.max(...zl.map((p) => p.x)) - bx0, bx1 - Math.min(...zl.map((p) => p.x)), Math.max(...zl.map((p) => p.y)) - by0, by1 - Math.min(...zl.map((p) => p.y)), 0);
  const longX = bx1 - bx0 >= by1 - by0;
  const longLen = longX ? bx1 - bx0 : by1 - by0;
  // which end of the long side to keep when cutting back: the one nearer a street (else the start)
  const streetPts = streetEdges.flatMap(([a, b]) => [a, b, mul(add(a, b), 0.5)]).map((p) => rotate(p, -ang));
  const endDist = (v: number) => (streetPts.length ? Math.min(...streetPts.map((p) => Math.abs((longX ? p.x : p.y) - v))) : 0);
  const keepStart = !streetPts.length || endDist(longX ? bx0 : by0) <= endDist(longX ? bx1 : by1);
  const minLen = RAMP_LENGTH + 2;
  /** s ≥ 0: building rectangle grown by s; s < 0: cut back by −s along the long side */
  const extent = (s: number): V[] | null => {
    let x0 = bx0, x1 = bx1, y0 = by0, y1 = by1;
    if (s >= 0) {
      x0 -= s; x1 += s; y0 -= s; y1 += s;
    } else if (longX) {
      if (keepStart) x1 = Math.max(x0 + minLen, x1 + s);
      else x0 = Math.min(x1 - minLen, x0 - s);
    } else if (keepStart) y1 = Math.max(y0 + minLen, y1 + s);
    else y0 = Math.min(y1 - minLen, y0 - s);
    const rect = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map((p) => rotate(p, ang));
    const res = safeClip('intersection', [toRing(Z)], [[toRing(rect)]]) as [Ring, ...Ring[]][];
    const big = res.map((pg) => fromRing(pg[0])).sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0];
    return big && Math.abs(polygonArea(big)) > 50 ? ensureCCW(dropCollinear(big)) : null;
  };
  const coresIn = (P: V[]) => cores.filter((c) => c.some((p) => polygonInside([p], P, 0.01)));
  const quick = (s: number) => {
    const P = extent(s);
    return P ? bestRamp(P, coresIn(P), streetEdges, props, 4).spots : 0;
  };
  const sMin = -Math.max(0, longLen - minLen);
  const sMax = grow0 + 1;
  const limit = Math.max(1, Math.floor(maxLevels));
  // capacity of the largest garage with the full ramp search (the quick estimate may fall short and cost a level)
  const Pmax = extent(sMax);
  const full = Pmax ? bestRamp(Pmax, coresIn(Pmax), streetEdges, props).spots : 0;
  if (full <= 0) return null;
  let levels = limit;
  for (let L = 1; L <= limit; L++)
    if (full * L >= required) {
      levels = L;
      break;
    }
  const need = Math.ceil(required / levels);
  let s = sMax;
  // Nutzer 20.11.2026: lieber das ganze Grundstück im 1. UG als ein 2. UG auf kleinerer Fläche – verkleinert wird nur,
  // wenn eine Ebene reicht; braucht es mehrere, bleibt jede so groß wie möglich
  if (full >= need && levels === 1) {
    // smallest size that still holds the demand
    let lo = sMin;
    let hi = sMax;
    if (quick(lo) >= need) hi = lo;
    else
      for (let i = 0; i < 12 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        if (quick(mid) >= need) hi = mid;
        else lo = mid;
      }
    s = hi;
  }
  // final layout with the full ramp search; if the finer ramp choice falls short, grow a little
  for (let k = 0; k < 6; k++) {
    const P = extent(s)!;
    const cs = coresIn(P);
    const r = bestRamp(P, cs, streetEdges, props);
    if (r.spots * levels >= required || s >= sMax) {
      const wanted = Math.ceil(required / Math.max(1, r.spots));
      return { polygon: P, ramp: r.ramp, cores: cs, spotsPerLevel: r.spots, levels, spots: r.spots * levels, limited: wanted > limit };
    }
    s = Math.min(sMax, s + 2);
  }
  return null;
}

function dropCollinear(p: V[]): V[] {
  const out = p.filter((q, i) => {
    const a = p[(i - 1 + p.length) % p.length];
    const b = p[(i + 1) % p.length];
    return dist(a, q) > 0.05 && Math.abs(cross(sub(q, a), sub(b, q))) > 1e-3 * dist(a, q) * dist(q, b) + 1e-9;
  });
  return out.length >= 3 ? out : p;
}
