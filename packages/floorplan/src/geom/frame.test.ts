import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Polygon } from '@/model';
import { dominantAxisDeg, localFrameOrigin, normDeg, outwardAzimuth, sector8, toLocal, toLocalPoint, toPlanPoint } from './frame';
import { polygonBBox, polygonEdges, rectToPolygon } from './polygon';
import { rect } from './rect';

const rotated = (w: number, h: number, deg: number, ox = 0, oy = 0): Polygon => {
  const a = (deg * Math.PI) / 180;
  return { outer: [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => ({ x: Math.round(ox + x! * Math.cos(a) - y! * Math.sin(a)), y: Math.round(oy + x! * Math.sin(a) + y! * Math.cos(a)) })) };
};

describe('frame', () => {
  it('dominantAxisDeg', () => {
    expect(dominantAxisDeg(rectToPolygon(rect(0, 0, 25000, 13000)))).toBe(0);
    expect(dominantAxisDeg(rotated(25000, 13000, 30))).toBeCloseTo(30, 2);
    expect(dominantAxisDeg(rotated(25000, 13000, -20))).toBeCloseTo(-20, 2);
    expect(dominantAxisDeg(rotated(25000, 13000, 80))).toBeCloseTo(-10, 2);
    // one short slanted edge does not change the axis
    const p: Polygon = { outer: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 10000 }, { x: 2000, y: 12000 }, { x: 0, y: 12000 }] };
    expect(dominantAxisDeg(p)).toBe(0);
  });
  it('property: dominant axis of rotated rectangles', () => {
    fc.assert(
      fc.property(fc.integer({ min: -44, max: 45 }), fc.integer({ min: 8000, max: 40000 }), fc.integer({ min: 6000, max: 20000 }), (deg, w, h) => {
        // the axis is defined mod 90° (±45° are the same axis)
        const d = ((((dominantAxisDeg(rotated(w, h, deg)) - deg) % 90) + 135) % 90) - 45;
        expect(Math.abs(d)).toBeLessThan(0.05);
      }),
    );
  });
  it('toLocal / toPlanPoint round trip and local bbox at the origin', () => {
    const p = rotated(25000, 13000, 30, 5000, 7000);
    const rot = dominantAxisDeg(p);
    const origin = localFrameOrigin(p, rot);
    const loc = toLocal(p, rot, origin);
    const bb = polygonBBox(loc);
    expect(Math.abs(bb.x0)).toBeLessThanOrEqual(1);
    expect(Math.abs(bb.y0)).toBeLessThanOrEqual(1);
    expect(Math.abs(bb.x1 - 25000)).toBeLessThanOrEqual(2);
    for (const v of p.outer) {
      const back = toPlanPoint(toLocalPoint(v, rot, origin), rot, origin);
      expect(Math.abs(back.x - v.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.y - v.y)).toBeLessThanOrEqual(1);
    }
    // rot = 0 is exact
    expect(toLocal(rectToPolygon(rect(100, 200, 300, 400)), 0, { x: 100, y: 200 })).toEqual(rectToPolygon(rect(0, 0, 200, 200)));
  });
  it('outwardAzimuth of a north-up rectangle: S 180, E 90, N 0, W 270', () => {
    const edges = polygonEdges(rectToPolygon(rect(0, 0, 25000, 13000)));
    expect(edges.map((e) => outwardAzimuth(e, 0, 0))).toEqual([180, 90, 0, 270]);
    // plan +Y points east (northDeg 90) ⇒ everything turns by 90°
    expect(edges.map((e) => outwardAzimuth(e, 90, 0))).toEqual([270, 180, 90, 0]);
    // local frame rotated by +90° CCW into the plan: local S edge faces plan +x = east
    expect(outwardAzimuth(edges[0]!, 0, 90)).toBe(90);
  });
  it('sector8 boundaries', () => {
    expect([0, 22.4999, 22.5, 67.5, 90, 157.5, 180, 202.5, 270, 337.4, 337.5, 359.9, -10, 360].map(sector8)).toEqual([
      'N', 'N', 'NE', 'E', 'E', 'S', 'S', 'SW', 'W', 'NW', 'N', 'N', 'N', 'N',
    ]);
    expect(normDeg(-90)).toBe(270);
    expect(normDeg(720)).toBe(0);
  });
});
