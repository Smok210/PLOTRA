import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { intersect1D, mergeIntervals, overlap1D, subtractIntervals, unionLength } from './interval';

describe('interval', () => {
  it('overlap and intersection', () => {
    expect(overlap1D({ lo: 0, hi: 10 }, { lo: 5, hi: 20 })).toBe(5);
    expect(overlap1D({ lo: 0, hi: 10 }, { lo: 10, hi: 20 })).toBe(0);
    expect(intersect1D({ lo: 0, hi: 10 }, { lo: 10, hi: 20 })).toEqual({ lo: 10, hi: 10 });
    expect(intersect1D({ lo: 0, hi: 10 }, { lo: 11, hi: 20 })).toBeNull();
  });
  it('merge sorts and merges touching intervals without mutating', () => {
    const xs = [{ lo: 5, hi: 7 }, { lo: 0, hi: 2 }, { lo: 2, hi: 3 }, { lo: 6, hi: 9 }];
    expect(mergeIntervals(xs)).toEqual([{ lo: 0, hi: 3 }, { lo: 5, hi: 9 }]);
    expect(xs[0]).toEqual({ lo: 5, hi: 7 });
    expect(unionLength(xs)).toBe(7);
  });
  it('subtract', () => {
    expect(subtractIntervals({ lo: 0, hi: 10 }, [{ lo: 2, hi: 3 }, { lo: 8, hi: 12 }])).toEqual([{ lo: 0, hi: 2 }, { lo: 3, hi: 8 }]);
    expect(subtractIntervals({ lo: 0, hi: 10 }, [{ lo: -5, hi: 15 }])).toEqual([]);
  });
  it('property: merged intervals are disjoint, sorted and cover the same points', () => {
    const arb = fc.array(fc.tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 20 })).map(([lo, l]) => ({ lo, hi: lo + l })), { maxLength: 12 });
    fc.assert(
      fc.property(arb, (xs) => {
        const m = mergeIntervals(xs);
        for (let i = 1; i < m.length; i++) expect(m[i]!.lo).toBeGreaterThan(m[i - 1]!.hi);
        for (let p = 0; p <= 120; p += 0.5) {
          expect(m.some((i) => i.lo <= p && p <= i.hi)).toBe(xs.some((i) => i.lo <= p && p <= i.hi));
        }
      }),
    );
  });
});
