/** fast-check arbitraries shared by geom tests (test-only helper, not exported via the barrel). */
import fc from 'fast-check';
import type { Polygon, Rect } from '@/model';
import { rectsToPolygons } from './polygon';

export const arbRect = (max = 20000, step = 125): fc.Arbitrary<Rect> =>
  fc
    .tuple(fc.integer({ min: 0, max: max / step }), fc.integer({ min: 0, max: max / step }), fc.integer({ min: 1, max: max / step }), fc.integer({ min: 1, max: max / step }))
    .map(([x, y, w, h]) => ({ x0: x * step, y0: y * step, x1: (x + w) * step, y1: (y + h) * step }));

/** Random rectilinear polygon (largest component of a union of 1..5 rects on a 500 mm grid). */
export const arbRectilinearPolygon = (): fc.Arbitrary<Polygon> =>
  fc.array(arbRect(10000, 500), { minLength: 1, maxLength: 5 }).map((rs) => rectsToPolygons(rs)[0] as Polygon);

export function samplePoints(r: Rect, n: number, seed: number): { x: number; y: number }[] {
  // deterministic quasi-random points at half-millimetre offsets (never on integer boundaries)
  const out: { x: number; y: number }[] = [];
  let a = seed >>> 0;
  for (let i = 0; i < n; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    const u = a / 4294967296;
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    const v = a / 4294967296;
    out.push({ x: Math.floor(r.x0 + u * (r.x1 - r.x0)) + 0.5, y: Math.floor(r.y0 + v * (r.y1 - r.y0)) + 0.5 });
  }
  return out;
}
