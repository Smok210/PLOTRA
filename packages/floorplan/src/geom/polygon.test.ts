import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Polygon, Rect } from '@/model';
import {
  isRectilinear, normalizePolygon, pointInPolygon, polygonArea, polygonBBox, polygonCentroid, polygonEdges,
  rectToPolygon, rectsToPolygon, rectsToPolygons, removeCollinear, ringArea2,
} from './polygon';
import { rect, rectsUnionArea } from './rect';
import { arbRect, samplePoints } from './testArbs';

const L: Polygon = { outer: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 12500 }, { x: 12500, y: 12500 }, { x: 12500, y: 32500 }, { x: 0, y: 32500 }] };

describe('polygon', () => {
  it('area, bbox, rectilinear, centroid', () => {
    expect(polygonArea(L)).toBe(30000 * 12500 + 12500 * 20000);
    expect(polygonArea({ outer: [...L.outer].reverse() })).toBe(polygonArea(L));
    expect(polygonBBox(L)).toEqual(rect(0, 0, 30000, 32500));
    expect(isRectilinear(L)).toBe(true);
    expect(isRectilinear({ outer: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] })).toBe(false);
    const sq = { outer: rectToPolygon(rect(0, 0, 10, 10)).outer, holes: [[{ x: 2, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 2 }]] };
    expect(polygonArea(sq)).toBe(96);
    expect(polygonCentroid(rectToPolygon(rect(0, 0, 10, 20)))).toEqual({ x: 5, y: 10 });
  });
  it('edges are CCW and keep the input order for CCW input', () => {
    const e = polygonEdges(L);
    expect(e.length).toBe(6);
    expect(e[0]).toEqual({ a: { x: 0, y: 0 }, b: { x: 30000, y: 0 } });
    const cw = polygonEdges({ outer: [...L.outer].reverse() });
    expect(ringArea2(cw.map((s) => s.a))).toBeGreaterThan(0);
  });
  it('pointInPolygon (boundary inside, holes outside)', () => {
    const sq: Polygon = { outer: rectToPolygon(rect(0, 0, 10, 10)).outer, holes: [[{ x: 2, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 2 }]] };
    expect(pointInPolygon({ x: 5, y: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 3, y: 3 }, sq)).toBe(false);
    expect(pointInPolygon({ x: 2, y: 3 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 10, y: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 11, y: 5 }, sq)).toBe(false);
    expect(pointInPolygon({ x: 20000, y: 20000 }, L)).toBe(false);
    expect(pointInPolygon({ x: 6000, y: 20000 }, L)).toBe(true);
  });
  it('normalizePolygon: CCW outer, CW holes, min start, no duplicates', () => {
    const p = normalizePolygon({
      outer: [{ x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
      holes: [[{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }, { x: 2, y: 4 }]],
    });
    expect(p.outer).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
    expect(ringArea2(p.holes![0]!)).toBeLessThan(0);
    expect(p.holes![0]![0]).toEqual({ x: 2, y: 2 });
  });
  it('removeCollinear', () => {
    expect(removeCollinear([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
  });
  it('rectsToPolygon: L union, holes, disconnected', () => {
    const p = rectsToPolygon([rect(0, 0, 30000, 12500), rect(0, 12500, 12500, 32500)]);
    expect(p).toEqual(normalizePolygon(L));
    const ring = rectsToPolygon([rect(0, 0, 30, 10), rect(0, 20, 30, 30), rect(0, 10, 10, 20), rect(20, 10, 30, 20)]);
    expect(ring.holes?.length).toBe(1);
    expect(polygonArea(ring)).toBe(800);
    expect(() => rectsToPolygon([rect(0, 0, 1, 1), rect(5, 5, 6, 6)])).toThrow();
    // diagonal contact is NOT connected (4-connectivity)
    expect(rectsToPolygons([rect(0, 0, 10, 10), rect(10, 10, 20, 20)]).length).toBe(2);
    expect(rectsToPolygons([])).toEqual([]);
  });
  it('property: rectsToPolygons area = union area, membership agrees with the rects', () => {
    fc.assert(
      fc.property(fc.array(arbRect(8000, 250), { minLength: 1, maxLength: 6 }), (rs: Rect[]) => {
        const ps = rectsToPolygons(rs);
        expect(ps.reduce((a, p) => a + polygonArea(p), 0)).toBe(rectsUnionArea(rs));
        for (const p of ps) {
          expect(isRectilinear(p)).toBe(true);
          expect(normalizePolygon(p)).toEqual(p);
        }
        for (const pt of samplePoints(rect(0, 0, 16000, 16000), 60, rs.length)) {
          const inRects = rs.some((r) => pt.x > r.x0 && pt.x < r.x1 && pt.y > r.y0 && pt.y < r.y1);
          expect(ps.some((p) => pointInPolygon(pt, p))).toBe(inRects);
        }
      }),
    );
  });
});
