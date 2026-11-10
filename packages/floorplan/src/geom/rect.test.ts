import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BoxSide, Rect } from '@/model';
import {
  aspect, areaMm2, bboxOf, containsRect, cutSizes, guillotineRemainders, height, intersection, intersects, minSide,
  overlapsAny, rect, rectSide, rectsUnionArea, sharedLength, sharedSegment, sideInterval, splitRect, translate, width,
} from './rect';
import { arbRect } from './testArbs';

describe('rect basics', () => {
  it('normalises and measures', () => {
    const r = rect(10, 20, 0, 5);
    expect(r).toEqual({ x0: 0, y0: 5, x1: 10, y1: 20 });
    expect([width(r), height(r), areaMm2(r), minSide(r)]).toEqual([10, 15, 150, 10]);
    expect(aspect(r)).toBe(1.5);
    expect(aspect(rect(0, 0, 0, 5))).toBe(Infinity);
    expect(translate(r, 5, -5)).toEqual({ x0: 5, y0: 0, x1: 15, y1: 15 });
    expect(bboxOf([rect(0, 0, 1, 1), rect(5, -2, 6, 0)])).toEqual({ x0: 0, y0: -2, x1: 6, y1: 1 });
    expect(() => bboxOf([])).toThrow();
  });
  it('intersection needs positive area', () => {
    expect(intersects(rect(0, 0, 10, 10), rect(10, 0, 20, 10))).toBe(false);
    expect(intersection(rect(0, 0, 10, 10), rect(5, 5, 20, 20))).toEqual(rect(5, 5, 10, 10));
    expect(intersection(rect(0, 0, 10, 10), rect(10, 0, 20, 10))).toBeNull();
    expect(containsRect(rect(0, 0, 10, 10), rect(0, 0, 10, 10))).toBe(true);
    expect(containsRect(rect(0, 0, 10, 10), rect(-1, 0, 10, 10))).toBe(false);
  });
  it('splitRect and cutSizes', () => {
    expect(splitRect(rect(0, 0, 10, 4), 'x', 3)).toEqual([rect(0, 0, 3, 4), rect(3, 0, 10, 4)]);
    expect(splitRect(rect(0, 0, 10, 4), 'y', 1)).toEqual([rect(0, 0, 10, 1), rect(0, 1, 10, 4)]);
    expect(() => splitRect(rect(0, 0, 10, 4), 'x', 10)).toThrow();
    expect(cutSizes(rect(0, 0, 10, 4), 'x', [2, 3, 5]).map((r) => r.x1)).toEqual([2, 5, 10]);
    expect(() => cutSizes(rect(0, 0, 10, 4), 'x', [2, 3])).toThrow();
    expect(() => cutSizes(rect(0, 0, 10, 4), 'y', [4, 0])).toThrow();
  });
  it('shared segments', () => {
    expect(sharedSegment(rect(0, 0, 10, 10), rect(10, 5, 20, 30))).toEqual({ a: { x: 10, y: 5 }, b: { x: 10, y: 10 } });
    expect(sharedSegment(rect(0, 10, 10, 20), rect(4, 0, 8, 10))).toEqual({ a: { x: 4, y: 10 }, b: { x: 8, y: 10 } });
    expect(sharedSegment(rect(0, 0, 10, 10), rect(10, 10, 20, 20))).toBeNull(); // corner only
    expect(sharedSegment(rect(0, 0, 10, 10), rect(5, 5, 20, 20))).toBeNull(); // overlap
    expect(sharedLength(rect(0, 0, 10, 10), rect(10, 5, 20, 30))).toBe(5);
  });
  it('sideInterval and rectSide', () => {
    const box = rect(0, 0, 100, 50);
    expect(sideInterval(rect(20, 0, 40, 10), box, 'S')).toEqual({ lo: 20, hi: 40 });
    expect(sideInterval(rect(20, 0, 40, 10), box, 'N')).toBeNull();
    expect(sideInterval(rect(90, 10, 100, 30), box, 'E')).toEqual({ lo: 10, hi: 30 });
    expect(sideInterval(rect(0, 40, 10, 60), box, 'W')).toEqual({ lo: 40, hi: 50 });
    // CCW ring order ⇒ outward normal (dy, −dx)
    for (const [s, n] of [['S', [0, -1]], ['E', [1, 0]], ['N', [0, 1]], ['W', [-1, 0]]] as [BoxSide, number[]][]) {
      const sg = rectSide(box, s);
      const dx = Math.sign(sg.b.x - sg.a.x);
      const dy = Math.sign(sg.b.y - sg.a.y);
      expect([dy, -dx === 0 ? 0 : -dx]).toEqual(n);
    }
  });
});

describe('guillotineRemainders', () => {
  it('corner anchor: two variants with ≤ 2 pieces, larger first', () => {
    const v = guillotineRemainders(rect(0, 0, 100, 50), rect(0, 0, 30, 20));
    expect(v.map((x) => x.order)).toEqual(['parallelFirst', 'perpendicularFirst']);
    expect(v[0]!.rects).toEqual([rect(0, 20, 100, 50), rect(30, 0, 100, 20)]);
    expect(v[1]!.rects).toEqual([rect(30, 0, 100, 50), rect(0, 20, 30, 50)]);
  });
  it('side anchor S, explicit side, full-span anchors', () => {
    const v = guillotineRemainders(rect(0, 0, 100, 50), rect(0, 0, 30, 20), 'W');
    expect(v[0]!.rects).toEqual([rect(30, 0, 100, 50), rect(0, 20, 30, 50)]);
    const mid = guillotineRemainders(rect(0, 0, 100, 50), rect(40, 0, 60, 20));
    expect(mid[0]!.rects.length).toBe(3);
    const full = guillotineRemainders(rect(0, 0, 100, 50), rect(0, 0, 100, 20));
    expect(full).toEqual([{ order: 'parallelFirst', rects: [rect(0, 20, 100, 50)] }]);
    expect(guillotineRemainders(rect(0, 0, 10, 10), rect(0, 0, 10, 10))).toEqual([{ order: 'parallelFirst', rects: [] }]);
    expect(() => guillotineRemainders(rect(0, 0, 100, 50), rect(10, 10, 20, 20))).toThrow();
    expect(() => guillotineRemainders(rect(0, 0, 100, 50), rect(0, 0, 10, 10), 'N')).toThrow();
  });
  it('tie-break by position S, W, N, E for equal areas', () => {
    const v = guillotineRemainders(rect(0, 0, 30, 10), rect(10, 0, 20, 10));
    // pieces W and E of equal area: W first
    expect(v[0]!.rects).toEqual([rect(0, 0, 10, 10), rect(20, 0, 30, 10)]);
  });
  it('property: pieces ∪ inner = outer, no overlap, every variant', () => {
    const arb = fc.tuple(arbRect(5000), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 7 })).filter(([o]) => width(o) >= 250 && height(o) >= 250);
    fc.assert(
      fc.property(arb, ([o, a, b, corner]) => {
        const w = Math.max(125, Math.floor(((width(o) - 125) * a) / 1000 / 125) * 125);
        const h = Math.max(125, Math.floor(((height(o) - 125) * b) / 1000 / 125) * 125);
        // anchor at a corner (0..3) or a side middle (4..7)
        const xs = [o.x0, o.x1 - w, o.x1 - w, o.x0, o.x0 + Math.floor((width(o) - w) / 250) * 125, o.x1 - w, o.x0 + Math.floor((width(o) - w) / 250) * 125, o.x0];
        const ys = [o.y0, o.y0, o.y1 - h, o.y1 - h, o.y0, o.y0 + Math.floor((height(o) - h) / 250) * 125, o.y1 - h, o.y0 + Math.floor((height(o) - h) / 250) * 125];
        const inner = rect(xs[corner]!, ys[corner]!, xs[corner]! + w, ys[corner]! + h);
        for (const v of guillotineRemainders(o, inner)) {
          const all: Rect[] = [inner, ...v.rects];
          expect(overlapsAny(all)).toBe(false);
          expect(rectsUnionArea(all)).toBe(areaMm2(o));
          expect(v.rects.length).toBeLessThanOrEqual(3);
          for (let i = 1; i < v.rects.length; i++) expect(areaMm2(v.rects[i - 1]!)).toBeGreaterThanOrEqual(areaMm2(v.rects[i]!));
        }
      }),
    );
  });
});

describe('union area / overlap', () => {
  it('exact union area', () => {
    expect(rectsUnionArea([rect(0, 0, 10, 10), rect(5, 5, 15, 15)])).toBe(175);
    expect(rectsUnionArea([rect(0, 0, 10, 10), rect(0, 0, 10, 10)])).toBe(100);
    expect(rectsUnionArea([])).toBe(0);
    expect(overlapsAny([rect(0, 0, 10, 10), rect(10, 0, 20, 10)])).toBe(false);
    expect(overlapsAny([rect(0, 0, 10, 10), rect(30, 0, 40, 10), rect(9, 9, 11, 11)])).toBe(true);
  });
  it('property: cutSizes preserves area and tiles the rectangle', () => {
    fc.assert(
      fc.property(arbRect(), fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 1, maxLength: 6 }), fc.boolean(), (r, weights, ax) => {
        const axis = ax ? 'x' : 'y';
        const span = (axis === 'x' ? width(r) : height(r)) / 125;
        if (span < weights.length) return;
        // integer partition of span proportional to weights, each ≥ 1 grid step
        const tot = weights.reduce((a, b) => a + b, 0);
        const sizes = weights.map((w) => Math.max(1, Math.floor((w * span) / tot)));
        let diff = span - sizes.reduce((a, b) => a + b, 0);
        for (let i = 0; diff !== 0; i = (i + 1) % sizes.length) {
          if (diff > 0) {
            sizes[i]!++;
            diff--;
          } else if (sizes[i]! > 1) {
            sizes[i]!--;
            diff++;
          }
        }
        const parts = cutSizes(r, axis, sizes.map((s) => s * 125));
        expect(parts.reduce((a, p) => a + areaMm2(p), 0)).toBe(areaMm2(r));
        expect(overlapsAny(parts)).toBe(false);
        expect(rectsUnionArea(parts)).toBe(areaMm2(r));
      }),
    );
  });
  it('property: union area ≤ sum, ≥ max; overlapsAny ⇔ union < sum', () => {
    fc.assert(
      fc.property(fc.array(arbRect(), { minLength: 1, maxLength: 6 }), (rs) => {
        const u = rectsUnionArea(rs);
        const sum = rs.reduce((a, r) => a + areaMm2(r), 0);
        expect(u).toBeLessThanOrEqual(sum);
        expect(u).toBeGreaterThanOrEqual(Math.max(...rs.map(areaMm2)));
        expect(overlapsAny(rs)).toBe(u < sum);
      }),
    );
  });
});
