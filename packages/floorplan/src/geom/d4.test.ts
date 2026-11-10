import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BoxSide, D4, Rect, Transform2 } from '@/model';
import { applyD4Point, applyD4Rect, applyD4Side, canonicalD4, composeT, d4ToOrigin, invertT } from './d4';
import { rect, rectSide } from './rect';

const arbT: fc.Arbitrary<Transform2> = fc.record({
  d4: fc.integer({ min: 0, max: 7 }).map((x) => x as D4),
  tx: fc.integer({ min: -50000, max: 50000 }),
  ty: fc.integer({ min: -50000, max: 50000 }),
});
const arbPt = fc.record({ x: fc.integer({ min: -1e6, max: 1e6 }), y: fc.integer({ min: -1e6, max: 1e6 }) });

describe('D4', () => {
  it('elements: rotations CCW, mirror at x = 0 then rotation', () => {
    const p = { x: 2, y: 1 };
    const img = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => applyD4Point({ d4: k as D4, tx: 0, ty: 0 }, p));
    expect(img).toEqual([
      { x: 2, y: 1 }, { x: -1, y: 2 }, { x: -2, y: -1 }, { x: 1, y: -2 },
      { x: -2, y: 1 }, { x: -1, y: -2 }, { x: 2, y: -1 }, { x: 1, y: 2 },
    ]);
  });
  it('sides follow the rectangle image', () => {
    const box = rect(0, 0, 40, 10);
    for (let k = 0; k < 8; k++) {
      const t: Transform2 = { d4: k as D4, tx: 3, ty: -7 };
      const img = applyD4Rect(t, box);
      for (const s of ['S', 'W', 'N', 'E'] as BoxSide[]) {
        const sg = rectSide(box, s);
        const a = applyD4Point(t, sg.a);
        const b = applyD4Point(t, sg.b);
        const s2 = applyD4Side(k as D4, s);
        const target = rectSide(img, s2);
        const xs = [target.a.x, target.b.x].sort((u, v) => u - v);
        const ys = [target.a.y, target.b.y].sort((u, v) => u - v);
        expect([a.x, b.x].sort((u, v) => u - v)).toEqual(xs);
        expect([a.y, b.y].sort((u, v) => u - v)).toEqual(ys);
      }
    }
  });
  it('property: applyD4 ∘ invertT = id', () => {
    fc.assert(
      fc.property(arbT, arbPt, (t, p) => {
        expect(applyD4Point(invertT(t), applyD4Point(t, p))).toEqual(p);
        expect(applyD4Point(t, applyD4Point(invertT(t), p))).toEqual(p);
      }),
    );
  });
  it('property: composeT(a, b) = first b then a; associative', () => {
    fc.assert(
      fc.property(arbT, arbT, arbT, arbPt, (a, b, c, p) => {
        expect(applyD4Point(composeT(a, b), p)).toEqual(applyD4Point(a, applyD4Point(b, p)));
        expect(composeT(composeT(a, b), c)).toEqual(composeT(a, composeT(b, c)));
        expect(composeT(t0(), a)).toEqual(a);
      }),
    );
    function t0(): Transform2 {
      return { d4: 0, tx: 0, ty: 0 };
    }
  });
  it('property: rect image has the same area; d4ToOrigin moves the box to the origin', () => {
    fc.assert(
      fc.property(arbT, fc.integer({ min: 1, max: 9999 }), fc.integer({ min: 1, max: 9999 }), (t, w, h) => {
        const r: Rect = rect(t.tx, t.ty, t.tx + w, t.ty + h);
        const img = applyD4Rect(t, r);
        expect((img.x1 - img.x0) * (img.y1 - img.y0)).toBe(w * h);
        const o = applyD4Rect(d4ToOrigin(r, t.d4), r);
        expect([o.x0, o.y0]).toEqual([0, 0]);
      }),
    );
  });
  it('canonicalD4: minimal key, invariant under the group (mirrored contexts share a key)', () => {
    // a context = box + a marked sub-rect; encode the transformed sub-rect
    const box = rect(0, 0, 12000, 9000);
    const mark = rect(0, 0, 3000, 2000);
    const enc = (b: Rect, m: Rect) => (t: Transform2) => {
      const x = applyD4Rect(t, m);
      const y = applyD4Rect(t, b);
      return JSON.stringify([y.x1, y.y1, x.x0, x.y0, x.x1, x.y1]);
    };
    const c0 = canonicalD4(box, enc(box, mark));
    for (let k = 0; k < 8; k++) {
      const t = d4ToOrigin(box, k as D4);
      const b2 = applyD4Rect(t, box);
      const m2 = applyD4Rect(t, mark);
      const c = canonicalD4(b2, enc(b2, m2));
      expect(c.key).toBe(c0.key);
      // mapping the moved context with its canonical transform yields the same canonical geometry
      expect(applyD4Rect(c.t, m2)).toEqual(applyD4Rect(c0.t, mark));
    }
  });
});
