import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Polygon } from '@/model';
import { decomposeArms, insetRectilinear, maxRectDecomposition } from './rectilinear';
import { offsetPolygon } from './clip';
import { normalizePolygon, pointInPolygon, polygonArea, rectToPolygon, rectsToPolygon } from './polygon';
import { areaMm2, aspect, overlapsAny, rect, rectsUnionArea } from './rect';
import { arbRectilinearPolygon, samplePoints } from './testArbs';

const L: Polygon = { outer: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 12500 }, { x: 12500, y: 12500 }, { x: 12500, y: 32500 }, { x: 0, y: 32500 }] };
const U: Polygon = rectsToPolygon([rect(0, 0, 40000, 12000), rect(0, 12000, 12000, 30000), rect(28000, 12000, 40000, 30000)]);
const T: Polygon = rectsToPolygon([rect(0, 20000, 40000, 32000), rect(14000, 0, 26000, 20000)]);

describe('insetRectilinear', () => {
  it('rectangle and L', () => {
    expect(insetRectilinear(rectToPolygon(rect(0, 0, 25000, 13000)), 350)).toEqual(rectToPolygon(rect(350, 350, 24650, 12650)));
    const inner = insetRectilinear(L, 350);
    expect(polygonArea(inner)).toBe(29300 * 11800 + 11800 * 20000);
    expect(insetRectilinear(rectToPolygon(rect(0, 0, 1000, 600)), 300)).toEqual({ outer: [] });
    expect(insetRectilinear(rectToPolygon(rect(0, 0, 10, 10)), -5)).toEqual(rectToPolygon(rect(-5, -5, 15, 15)));
    expect(() => insetRectilinear({ outer: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] }, 1)).toThrow();
  });
  it('hole grows when the outline shrinks', () => {
    const ring = rectsToPolygon([rect(0, 0, 30, 10), rect(0, 20, 30, 30), rect(0, 10, 10, 20), rect(20, 10, 30, 20)]);
    const r = insetRectilinear(ring, 2);
    expect(polygonArea(r)).toBe(26 * 26 - 14 * 14);
  });
  it('property: equals Clipper miter offset (oracle) for random rectilinear polygons', () => {
    fc.assert(
      fc.property(arbRectilinearPolygon(), fc.constantFrom(125, 250, 500, 750, 1000, -250, -500), (p, d) => {
        const mine = insetRectilinear(p, d);
        const oracle = offsetPolygon(p, -d, 'miter');
        const oracleArea = oracle.reduce((a, q) => a + polygonArea(q), 0);
        if (oracle.length <= 1) {
          if (!oracle.length) expect(mine.outer.length).toBe(0);
          else if (polygonArea(mine) === oracleArea) expect(mine).toEqual(normalizePolygon(oracle[0]!));
          else expect(polygonArea(mine)).toBeLessThan(oracleArea); // pinch: Clipper keeps one weakly simple ring
        } else {
          expect(polygonArea(mine)).toBe(polygonArea(oracle[0]!));
        }
        // containment by sampling
        if (mine.outer.length) {
          for (const pt of samplePoints(rect(-2000, -2000, 12000, 12000), 50, d + 7)) {
            if (pointInPolygon(pt, mine)) expect(oracle.some((q) => pointInPolygon(pt, q))).toBe(true);
          }
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe('maxRectDecomposition / decomposeArms', () => {
  it('rectangle, L, U, T', () => {
    expect(maxRectDecomposition(rectToPolygon(rect(0, 0, 25000, 13000)))).toEqual([rect(0, 0, 25000, 13000)]);
    expect(maxRectDecomposition(L)).toEqual([rect(0, 0, 12500, 32500), rect(0, 0, 30000, 12500)]);
    const l = decomposeArms(L);
    expect(l.arms).toEqual([rect(0, 12500, 12500, 32500), rect(12500, 0, 30000, 12500)]);
    expect(l.joints).toEqual([rect(0, 0, 12500, 12500)]);
    const u = decomposeArms(U);
    expect(u.arms.length).toBe(3);
    expect(u.joints.length).toBe(2);
    const t = decomposeArms(T);
    expect(t.arms.length).toBe(3);
    expect(t.joints).toEqual([rect(14000, 20000, 26000, 32000)]);
    expect(decomposeArms(rectToPolygon(rect(0, 0, 22000, 22000)))).toEqual({ arms: [], joints: [rect(0, 0, 22000, 22000)] });
    expect(decomposeArms(rectToPolygon(rect(0, 0, 40000, 11000)))).toEqual({ arms: [rect(0, 0, 40000, 11000)], joints: [] });
  });
  it('property: maximal rects lie inside and cover the polygon; arms first', () => {
    fc.assert(
      fc.property(arbRectilinearPolygon(), (p) => {
        const ms = maxRectDecomposition(p);
        expect(rectsUnionArea(ms)).toBe(polygonArea(p));
        let seenNonArm = false;
        for (const r of ms) {
          const c = { x: (r.x0 + r.x1) / 2 + 0.25, y: (r.y0 + r.y1) / 2 + 0.25 };
          expect(pointInPolygon(c, p)).toBe(true);
          const isArm = aspect(r) >= 1.5;
          if (!isArm) seenNonArm = true;
          else expect(seenNonArm).toBe(false);
        }
      }),
      { numRuns: 150 },
    );
  });
  it('property: arms ∪ joints = polygon without overlap', () => {
    fc.assert(
      fc.property(arbRectilinearPolygon(), (p) => {
        const { arms, joints } = decomposeArms(p);
        const all = [...arms, ...joints];
        expect(overlapsAny(all)).toBe(false);
        expect(all.reduce((a, r) => a + areaMm2(r), 0)).toBe(polygonArea(p));
      }),
      { numRuns: 150 },
    );
  });
});
