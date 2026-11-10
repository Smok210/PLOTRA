import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Polygon } from '@/model';
import { clipDifference, clipIntersection, clipUnion, innerRectilinearApprox, offsetPolygon } from './clip';
import { isRectilinear, pointInPolygon, polygonArea, polygonBBox, rectToPolygon } from './polygon';
import { rect } from './rect';
import { arbRect, arbRectilinearPolygon, samplePoints } from './testArbs';

const sum = (ps: Polygon[]) => ps.reduce((a, p) => a + polygonArea(p), 0);

describe('clip (clipper2 adapter)', () => {
  it('offset of a square (miter and square joins)', () => {
    const sq = rectToPolygon(rect(0, 0, 1000, 1000));
    expect(offsetPolygon(sq, -100)).toEqual([rectToPolygon(rect(100, 100, 900, 900))]);
    expect(offsetPolygon(sq, 100)).toEqual([rectToPolygon(rect(-100, -100, 1100, 1100))]);
    const sqJ = offsetPolygon(sq, 100, 'square');
    expect(sqJ.length).toBe(1);
    expect(polygonArea(sqJ[0]!)).toBeLessThan(1200 * 1200);
    expect(polygonArea(sqJ[0]!)).toBeGreaterThan(1000 * 1000 + 4 * 100 * 1000);
    expect(offsetPolygon(sq, -600)).toEqual([]);
    expect(offsetPolygon(sq, 0)).toEqual([sq]);
  });
  it('offset of a triangle stays inside', () => {
    const tri: Polygon = { outer: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 0, y: 7000 }] };
    const r = offsetPolygon(tri, -500);
    expect(r.length).toBe(1);
    for (const v of r[0]!.outer) expect(pointInPolygon(v, tri)).toBe(true);
  });
  it('boolean ops on overlapping squares', () => {
    const a = rectToPolygon(rect(0, 0, 1000, 1000));
    const b = rectToPolygon(rect(500, 500, 1500, 1500));
    expect(clipIntersection(a, b)).toEqual([rectToPolygon(rect(500, 500, 1000, 1000))]);
    expect(sum(clipUnion([a, b]))).toBe(1_750_000);
    expect(sum(clipDifference(a, b))).toBe(750_000);
    const hole = clipDifference(rectToPolygon(rect(0, 0, 1000, 1000)), rectToPolygon(rect(200, 200, 800, 800)));
    expect(hole.length).toBe(1);
    expect(hole[0]!.holes?.length).toBe(1);
    expect(polygonArea(hole[0]!)).toBe(1_000_000 - 360_000);
  });
  it('property: inclusion–exclusion |A∪B| = |A| + |B| − |A∩B|, |A\\B| = |A| − |A∩B|', () => {
    fc.assert(
      fc.property(arbRectilinearPolygon(), arbRect(10000, 250), (a, rb) => {
        const b = rectToPolygon(rb);
        const i = sum(clipIntersection(a, b));
        expect(sum(clipUnion([a, b]))).toBe(polygonArea(a) + polygonArea(b) - i);
        expect(sum(clipDifference(a, b))).toBe(polygonArea(a) - i);
      }),
      { numRuns: 120 },
    );
  });
});

describe('innerRectilinearApprox', () => {
  it('rectilinear on grid ⇒ identical, loss 0', () => {
    const p = rectToPolygon(rect(0, 0, 25000, 13000));
    expect(innerRectilinearApprox(p, 125)).toEqual({ poly: p, lossMm2: 0 });
  });
  it('off-grid rectangle snaps inward', () => {
    const r = innerRectilinearApprox(rectToPolygon(rect(10, 10, 1010, 520)), 125);
    expect(polygonBBox(r.poly)).toEqual(rect(125, 125, 1000, 500));
    expect(r.lossMm2).toBe(1000 * 510 - 875 * 375);
  });
  it('triangle: staircase inside, positive loss', () => {
    const tri: Polygon = { outer: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 0, y: 7000 }] };
    const r = innerRectilinearApprox(tri, 125);
    expect(isRectilinear(r.poly)).toBe(true);
    expect(r.lossMm2).toBeGreaterThan(0);
    expect(r.lossMm2).toBeLessThan(polygonArea(tri) * 0.1);
    for (const v of r.poly.outer) {
      expect(v.x % 125).toBe(0);
      expect(v.y % 125).toBe(0);
      expect(pointInPolygon(v, tri)).toBe(true);
    }
  });
  it('property: approximation of a rotated rectangle lies inside', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3000, max: 20000 }), fc.integer({ min: 3000, max: 15000 }), fc.integer({ min: 1, max: 44 }), (w, h, deg) => {
        const a = (deg * Math.PI) / 180;
        const pts = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => ({ x: Math.round(x! * Math.cos(a) - y! * Math.sin(a)), y: Math.round(x! * Math.sin(a) + y! * Math.cos(a)) }));
        const p: Polygon = { outer: pts };
        const r = innerRectilinearApprox(p, 125);
        expect(r.lossMm2).toBeGreaterThanOrEqual(0);
        if (!r.poly.outer.length) return;
        for (const pt of samplePoints(polygonBBox(r.poly), 40, w + h + deg)) {
          if (pointInPolygon(pt, r.poly)) expect(pointInPolygon(pt, p)).toBe(true);
        }
      }),
      { numRuns: 60 },
    );
  });
});
