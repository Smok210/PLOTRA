import type { Deg, Polygon, Sector8, Segment, Vec2 } from '@/model';
import { InvariantError } from '@/core';
import { polygonEdges } from './polygon';

const RAD = Math.PI / 180;

function nz(x: number): number {
  return x === 0 ? 0 : x;
}

function cleanDeg(x: number): number {
  return nz(Math.round(x * 1e9) / 1e9);
}

/** Normalises an angle to [0, 360). */
export function normDeg(a: Deg): Deg {
  const r = cleanDeg(((a % 360) + 360) % 360);
  return r === 360 ? 0 : r;
}

/**
 * Dominant axis of a polygon: length-weighted histogram of edge angles mod 90° (0.5° bins, circular,
 * smoothed over ±1 bin); the result is the weighted circular mean of the edges within ±1° of the peak,
 * mapped to (−45°, 45°]. Rectilinear polygons give exactly 0.
 */
export function dominantAxisDeg(p: Polygon): Deg {
  const edges = polygonEdges(p);
  if (!edges.length) throw new InvariantError('dominantAxisDeg: keine Kanten');
  const items = edges.map((e) => {
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    let a = Math.atan2(dy, dx) / RAD;
    a = ((a % 90) + 90) % 90;
    if (a >= 90 - 1e-12) a = 0;
    return { a, w: Math.hypot(dx, dy) };
  });
  const BINS = 180;
  const hist = new Float64Array(BINS);
  for (const it of items) hist[Math.floor(it.a / 0.5) % BINS]! += it.w;
  let best = 0;
  let bestW = -1;
  for (let b = 0; b < BINS; b++) {
    const w = hist[b]! + 0.5 * (hist[(b + 1) % BINS]! + hist[(b - 1 + BINS) % BINS]!);
    if (w > bestW + 1e-9) {
      bestW = w;
      best = b;
    }
  }
  const peak = best * 0.5 + 0.25;
  // circular mean with period 90° (angle × 4 on the unit circle)
  let sx = 0;
  let sy = 0;
  for (const it of items) {
    let d = it.a - peak;
    d = ((d + 45) % 90 + 90) % 90 - 45;
    if (Math.abs(d) > 1.25) continue;
    sx += it.w * Math.cos(it.a * 4 * RAD);
    sy += it.w * Math.sin(it.a * 4 * RAD);
  }
  let mean = Math.atan2(sy, sx) / RAD / 4; // (−45, 45]
  if (Math.abs(sy) < 1e-9 * Math.max(1, Math.abs(sx))) mean = sx >= 0 ? 0 : 45;
  if (mean <= -45) mean += 90;
  return cleanDeg(mean);
}

function rotate(p: { x: number; y: number }, deg: Deg): { x: number; y: number } {
  if (deg === 0) return { x: p.x, y: p.y };
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
}

function roundPt(p: { x: number; y: number }): Vec2 {
  return { x: nz(Math.round(p.x)), y: nz(Math.round(p.y)) };
}

/**
 * Plan → LOCAL: q = R(−rotDeg) · (p − origin), rounded to integer mm. `origin` is the plan position of the
 * LOCAL origin (choose it with localFrameOrigin() so that the local bbox starts at (0, 0)).
 */
export function toLocal(p: Polygon, rotDeg: Deg, origin: Vec2): Polygon {
  const f = (v: Vec2) => roundPt(rotate({ x: v.x - origin.x, y: v.y - origin.y }, -rotDeg));
  const out: Polygon = { outer: p.outer.map(f) };
  if (p.holes?.length) out.holes = p.holes.map((h) => h.map(f));
  return out;
}

/** Single point plan → LOCAL (inverse of toPlanPoint up to rounding). */
export function toLocalPoint(p: Vec2, rotDeg: Deg, origin: Vec2): Vec2 {
  return roundPt(rotate({ x: p.x - origin.x, y: p.y - origin.y }, -rotDeg));
}

/** LOCAL → plan: p = R(rotDeg) · q + origin, rounded to integer mm. */
export function toPlanPoint(p: Vec2, rotDeg: Deg, origin: Vec2): Vec2 {
  const r = rotate(p, rotDeg);
  return roundPt({ x: r.x + origin.x, y: r.y + origin.y });
}

/** Plan position of the LOCAL origin such that the rotated polygon's bbox starts at (0, 0). */
export function localFrameOrigin(p: Polygon, rotDeg: Deg): Vec2 {
  let minX = Infinity;
  let minY = Infinity;
  for (const v of p.outer) {
    const r = rotate(v, -rotDeg);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
  }
  return roundPt(rotate({ x: minX, y: minY }, rotDeg));
}

/**
 * Azimuth (clockwise from geographic north) of the outward normal of a LOCAL segment of a CCW ring.
 * Outward normal of a→b is (dy, −dx); it is rotated by +rotDeg into the plan frame; plan +Y has azimuth northDeg.
 */
export function outwardAzimuth(seg: Segment, northDeg: Deg, rotDeg: Deg): Deg {
  const dx = seg.b.x - seg.a.x;
  const dy = seg.b.y - seg.a.y;
  if (dx === 0 && dy === 0) throw new InvariantError('outwardAzimuth: Segment der Länge 0');
  const n = rotate({ x: dy, y: -dx }, rotDeg);
  const phi = Math.atan2(n.y, n.x) / RAD; // math angle, CCW from plan +x
  return normDeg(northDeg + 90 - phi);
}

const SECTORS: readonly Sector8[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** 8 compass sectors of 45°, centred on the directions: N = [337.5, 22.5), NE = [22.5, 67.5), … */
export function sector8(az: Deg): Sector8 {
  const a = normDeg(az);
  return SECTORS[Math.floor(((a + 22.5) % 360) / 45)] as Sector8;
}
