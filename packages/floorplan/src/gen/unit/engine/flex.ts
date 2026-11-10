import type { Mm } from '@/model';
import { GRID_MM } from '@/model';
import { roundScore } from '@/core';

export interface FlexKid {
  min: Mm;
  pref: Mm;
  max: Mm | null;
  rest: boolean;
  grow: number;
  shrink: number;
  snapAxis: boolean;
  w: number;
}
export interface FlexSolution {
  sizes: Mm[];
  cost: number;
}

const G = GRID_MM;
const AXIS_SNAP_MM = 250; // "Schnitt aufs Achsraster, falls ≤ 2 Raster entfernt" (architektur-generator §4.9)

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/**
 * Snaps the continuous sizes s to boundaries on the 125 grid (absolute: origin + Σ sizes ≡ 0 mod 125 for every
 * inner boundary) with Σ sizes == L exactly; respects min (hard) and max (as far as feasible). null if impossible.
 */
function snapBoundaries(s: readonly number[], kids: readonly FlexKid[], L: Mm, origin: Mm): number[] | null {
  const n = kids.length;
  const end = origin + L;
  const minTail: number[] = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) minTail[i] = (minTail[i + 1] as number) + (kids[i] as FlexKid).min;
  const p: number[] = [origin];
  let cum = origin;
  for (let i = 1; i < n; i++) {
    cum += s[i - 1] as number;
    const prev = p[i - 1] as number;
    const k = kids[i - 1] as FlexKid;
    const lo = Math.ceil((prev + k.min) / G) * G;
    const hi = Math.floor((end - (minTail[i] as number)) / G) * G;
    if (lo > hi) return null;
    let target = Math.round(cum / G) * G;
    if (k.max !== null) target = Math.min(target, Math.floor((prev + k.max) / G) * G);
    p.push(clamp(target, lo, hi));
  }
  p.push(end);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) sizes.push((p[i + 1] as number) - (p[i] as number));
  if (sizes.some((z, i) => z < (kids[i] as FlexKid).min)) return null;
  return sizes;
}

function costOf(sizes: readonly number[], kids: readonly FlexKid[], onAxis: boolean): number {
  let c = 0;
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i] as FlexKid;
    if (k.rest) continue;
    const pref = Math.max(1, k.pref);
    const d = ((sizes[i] as number) - pref) / pref;
    c += k.w * d * d;
    if (k.max !== null && (sizes[i] as number) > k.max) c += k.w * (((sizes[i] as number) - k.max) / pref) * 4;
  }
  return roundScore(c - (onAxis ? 0.02 : 0));
}

/**
 * Distributes L over the kids (water filling from pref, rest kids absorb first), snaps to the 125 grid and adds
 * alternatives whose boundaries next to `snapAxis` kids move onto facade axis positions (≤ 250 mm away).
 * Returns ≤ 3 solutions sorted by cost, then sizes. Σ sizes == L for every solution; [] if infeasible.
 */
export function flexSolve(kids: readonly FlexKid[], L: Mm, axisPositions: readonly Mm[], origin: Mm): FlexSolution[] {
  const n = kids.length;
  if (n === 0) return [];
  let sumMin = 0;
  let sumMax = 0;
  let anyRest = false;
  for (const k of kids) {
    sumMin += k.min;
    sumMax += k.max ?? Number.POSITIVE_INFINITY;
    if (k.rest) anyRest = true;
  }
  if (sumMin > L) return [];
  if (!anyRest && sumMax < L) return [];
  const s = kids.map((k) => (k.rest ? k.min : clamp(k.pref, k.min, k.max ?? Number.POSITIVE_INFINITY)));
  let free = kids.map((_, i) => i);
  for (let it = 0; it < n + 2; it++) {
    let sum = 0;
    for (const v of s) sum += v;
    const d = L - sum;
    if (Math.abs(d) < 1 || free.length === 0) break;
    const wts = free.map((i) => {
      const k = kids[i] as FlexKid;
      return d > 0 ? (k.rest ? 10 : k.grow) : k.shrink;
    });
    let ws = 0;
    for (const w of wts) ws += w;
    if (ws <= 0) break;
    free.forEach((i, j) => {
      const k = kids[i] as FlexKid;
      s[i] = clamp((s[i] as number) + (d * (wts[j] as number)) / ws, k.min, k.max ?? Number.POSITIVE_INFINITY);
    });
    free = free.filter((i) => {
      const k = kids[i] as FlexKid;
      const v = s[i] as number;
      return d > 0 ? k.max === null || v < k.max - 0.5 : v > k.min + 0.5;
    });
  }
  // remaining difference (all kids at bounds): put it on the last rest kid or, failing that, the last kid
  let sum = 0;
  for (const v of s) sum += v;
  if (Math.abs(L - sum) >= 1) {
    let idx = -1;
    for (let i = n - 1; i >= 0; i--) if ((kids[i] as FlexKid).rest) {
      idx = i;
      break;
    }
    if (idx < 0) idx = n - 1;
    s[idx] = (s[idx] as number) + (L - sum);
  }
  const base = snapBoundaries(s, kids, L, origin);
  if (!base) return [];
  const sols: number[][] = [base];
  const onAxisOf = (sizes: readonly number[]): boolean => {
    if (!axisPositions.length) return false;
    let p = origin;
    for (let i = 0; i < n - 1; i++) {
      p += sizes[i] as number;
      if ((kids[i] as FlexKid).snapAxis || (kids[i + 1] as FlexKid).snapAxis) if (axisPositions.includes(p)) return true;
    }
    return false;
  };
  // axis shifts
  if (axisPositions.length) {
    let p = origin;
    for (let i = 0; i < n - 1; i++) {
      p += base[i] as number;
      const a = kids[i] as FlexKid;
      const b = kids[i + 1] as FlexKid;
      if (!a.snapAxis && !b.snapAxis) continue;
      let best: number | null = null;
      for (const q of axisPositions) if (Math.abs(q - p) <= AXIS_SNAP_MM && q !== p && ((q % G) + G) % G === 0) {
        if (best === null || Math.abs(q - p) < Math.abs(best - p) || (Math.abs(q - p) === Math.abs(best - p) && q < best)) best = q;
      }
      if (best === null) continue;
      const d = best - p;
      const z = [...base];
      z[i] = (z[i] as number) + d;
      z[i + 1] = (z[i + 1] as number) - d;
      if ((z[i] as number) >= a.min && (z[i + 1] as number) >= b.min) sols.push(z);
    }
  }
  // size variants of the first boundary (±250) for structural diversity
  if (n >= 2) for (const d of [-2 * G, 2 * G]) {
    const z = [...base];
    z[0] = (z[0] as number) + d;
    z[1] = (z[1] as number) - d;
    if ((z[0] as number) >= (kids[0] as FlexKid).min && (z[1] as number) >= (kids[1] as FlexKid).min) sols.push(z);
  }
  const seen = new Set<string>();
  const out: FlexSolution[] = [];
  for (const z of sols) {
    const key = z.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ sizes: z, cost: costOf(z, kids, onAxisOf(z)) });
  }
  out.sort((a, b) => a.cost - b.cost || (a.sizes.join(',') < b.sizes.join(',') ? -1 : a.sizes.join(',') > b.sizes.join(',') ? 1 : 0));
  return out.slice(0, 3);
}
