import type { Interval, Mm } from '@/model';

/** Length of the overlap of two closed intervals (0 if disjoint or touching). */
export function overlap1D(a: Interval, b: Interval): Mm {
  const d = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
  return d > 0 ? d : 0;
}

/** Intersection of two closed intervals; null if empty. A touching pair yields a degenerate interval lo = hi. */
export function intersect1D(a: Interval, b: Interval): Interval | null {
  const lo = Math.max(a.lo, b.lo);
  const hi = Math.min(a.hi, b.hi);
  return lo <= hi ? { lo, hi } : null;
}

/** Union of intervals: sorted by lo, overlapping or touching intervals merged. Input is not mutated. */
export function mergeIntervals(xs: Interval[]): Interval[] {
  const s = xs.map((i) => ({ lo: Math.min(i.lo, i.hi), hi: Math.max(i.lo, i.hi) })).sort((a, b) => a.lo - b.lo || a.hi - b.hi);
  const out: Interval[] = [];
  for (const i of s) {
    const last = out[out.length - 1];
    if (last && i.lo <= last.hi) {
      if (i.hi > last.hi) last.hi = i.hi;
    } else {
      out.push({ lo: i.lo, hi: i.hi });
    }
  }
  return out;
}

/** Total length of the union of intervals. */
export function unionLength(xs: Interval[]): Mm {
  let s = 0;
  for (const i of mergeIntervals(xs)) s += i.hi - i.lo;
  return s;
}

/** a minus the union of bs (sorted, positive-length pieces only). */
export function subtractIntervals(a: Interval, bs: Interval[]): Interval[] {
  const out: Interval[] = [];
  let cur = a.lo;
  for (const b of mergeIntervals(bs)) {
    if (b.hi <= cur) continue;
    if (b.lo >= a.hi) break;
    if (b.lo > cur) out.push({ lo: cur, hi: Math.min(b.lo, a.hi) });
    cur = Math.max(cur, b.hi);
    if (cur >= a.hi) break;
  }
  if (cur < a.hi) out.push({ lo: cur, hi: a.hi });
  return out;
}
