import { roundScore } from '@/core';

/** clamp to [0, 1] and round to 1e-9 (module-contracts §0.5). */
export function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return roundScore(Math.min(1, Math.max(0, x)));
}

/** Piecewise linear interpolation through (x, y) points sorted by x; constant outside. */
export function piecewise(x: number, pts: readonly (readonly [number, number])[]): number {
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return 0;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i] as readonly [number, number];
    const [x1, y1] = pts[i + 1] as readonly [number, number];
    if (x >= x0 && x <= x1) return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return last[1];
}

/** Weighted mean; equal weights when all weights are 0; `empty` for an empty list. */
export function wmean(vs: readonly { v: number; w: number }[], empty = 1): number {
  if (!vs.length) return empty;
  const W = vs.reduce((a, x) => a + Math.max(0, x.w), 0);
  if (W <= 0) return vs.reduce((a, x) => a + x.v, 0) / vs.length;
  return vs.reduce((a, x) => a + x.v * Math.max(0, x.w), 0) / W;
}
