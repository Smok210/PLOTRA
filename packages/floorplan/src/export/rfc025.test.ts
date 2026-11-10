// RFC 025: wall polygons joined with weighted contours, wet rooms by type, display furnishing.
import { describe, expect, it } from 'vitest';
import { DXF_LAYERS, type Vec2 } from '@/model';
import { makeVariantZ2 } from '../../test/fixtures/builders';
import { buildDrawModel } from './drawModel';
import { furnishPrims } from './furnish';
import { wallContours, type WallQuad } from './wallOutline';

const quad = (x0: number, y0: number, x1: number, y1: number, weight: number, id: string): WallQuad => ({
  pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  weight, style: weight > 0.2 ? 'wallOuter' : 'wallInner', layer: weight > 0.2 ? DXF_LAYERS.wallOuter : DXF_LAYERS.wallInner, elementId: id,
});

const len = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.y - a.y);

describe('wallContours (RFC 025 § 2)', () => {
  it('T-joint: the inner wall merges into the outer wall, the outer face line is interrupted', () => {
    // outer wall 10 m × 0,30 m, inner wall 0,10 m thick meeting it from below up to its axis
    const outer = quad(0, 0, 10000, 300, 0.25, 'o');
    const inner = quad(4950, -3000, 5050, 150, 0.09, 'i');
    const segs = wallContours([outer, inner]);
    const total = segs.reduce((s, x) => s + len(x.a, x.b), 0);
    // outer: top 10 000 + two ends 2 × 300 + bottom 10 000 − 100; inner: two sides 2 × 3000 + end 100
    expect(total).toBeCloseTo(10000 + 600 + 9900 + 6000 + 100, 0);
    // no contour runs inside the union (the part of the inner wall inside the outer wall)
    expect(segs.some((x) => x.a.y > 0 && x.a.y < 300 && x.b.y > 0 && x.b.y < 300)).toBe(false);
    // the outer face keeps the heavy line, the inner sides the light one
    expect(segs.filter((x) => x.quad.elementId === 'i').every((x) => x.quad.weight === 0.09)).toBe(true);
  });

  it('collinear abutting pieces become one line, a shared edge is no contour', () => {
    const segs = wallContours([quad(0, 0, 2000, 200, 0.09, 'a'), quad(2000, 0, 5000, 200, 0.09, 'a')]);
    expect(segs.some((x) => x.a.x === 2000 && x.b.x === 2000)).toBe(false);
    expect(segs.filter((x) => x.a.y === x.b.y && x.a.y === 0)).toHaveLength(1);
  });
});

describe('drawing model (RFC 025)', () => {
  it('walls: one white polygon per piece and contour lines; rooms carry their type', () => {
    const dm = buildDrawModel(makeVariantZ2(), { frame: 'local', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: false });
    const wallStyles = new Set(['wallOuter', 'wallParty', 'wallCore', 'wallInner']);
    const fills = dm.primitives.filter((p) => wallStyles.has(p.style) && p.kind === 'polygon');
    const lines = dm.primitives.filter((p) => wallStyles.has(p.style) && p.kind === 'line');
    expect(fills.length).toBeGreaterThan(0);
    expect(lines.length).toBeGreaterThan(0);
    // all fills come before all contours (joined poché)
    expect(dm.primitives.indexOf(fills[fills.length - 1]!)).toBeLessThan(dm.primitives.indexOf(lines[0]!));
    const bad = dm.primitives.find((p) => p.style === 'room' && p.roomType === 'BAD');
    expect(bad).toBeDefined();
  });

  it('dining table seats by number of rooms: 2 Zi → 4, 4–5 Zi → 6, 3 Zi → 4 or 6', () => {
    const v = makeVariantZ2();
    let checked = 0;
    for (const u of v.floor.units) {
      const prims = furnishPrims(u, v.floor).filter((p) => p.elementId?.endsWith(':dining') && p.kind === 'polygon');
      if (!prims.length) continue;
      const size = (p: (typeof prims)[number]) => {
        const xs = p.pts.map((q) => q.x);
        const ys = p.pts.map((q) => q.y);
        return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      };
      const chairs = prims.filter((p) => size(p).every((d) => d === 400)).length;
      const zi = Number.parseInt(u.unitType, 10);
      if (zi <= 2) expect(chairs).toBe(4);
      else if (zi === 3) expect([4, 6]).toContain(chairs);
      else expect(chairs).toBe(6);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('furniture never overlaps a wall: every symbol lies inside its unit', () => {
    const v = makeVariantZ2();
    for (const u of v.floor.units) {
      const xs = u.polygon.outer.map((p) => p.x);
      const ys = u.polygon.outer.map((p) => p.y);
      for (const p of furnishPrims(u, v.floor)) {
        for (const q of p.pts) {
          expect(q.x).toBeGreaterThanOrEqual(Math.min(...xs) - 1);
          expect(q.x).toBeLessThanOrEqual(Math.max(...xs) + 1);
          expect(q.y).toBeGreaterThanOrEqual(Math.min(...ys) - 1);
          expect(q.y).toBeLessThanOrEqual(Math.max(...ys) + 1);
        }
      }
    }
  });

  it('room fills (incl. shaft patches) stay inside their own room – no fill reaches into another unit', () => {
    const v = makeVariantZ2();
    const dm = buildDrawModel(v, { frame: 'local', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: false });
    const rooms = new Map(v.floor.units.flatMap((u) => u.rooms.map((r) => [r.id, r] as const)));
    for (const p of dm.primitives.filter((q) => q.style === 'room')) {
      const r = rooms.get(p.elementId ?? '');
      expect(r).toBeDefined();
      const tol = 200;
      for (const q of p.pts) {
        expect(r!.axisRects.some((a) => q.x >= a.x0 - tol && q.x <= a.x1 + tol && q.y >= a.y0 - tol && q.y <= a.y1 + tol)).toBe(true);
      }
    }
  });
});
