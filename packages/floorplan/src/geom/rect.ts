import type { Axis, BoxSide, Interval, Mm, Rect, Segment } from '@/model';
import { InvariantError } from '@/core';

/** Normalised rectangle (x0 ≤ x1, y0 ≤ y1). */
export function rect(x0: Mm, y0: Mm, x1: Mm, y1: Mm): Rect {
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

export function width(r: Rect): Mm {
  return r.x1 - r.x0;
}

export function height(r: Rect): Mm {
  return r.y1 - r.y0;
}

/** Area in mm². */
export function areaMm2(r: Rect): number {
  return (r.x1 - r.x0) * (r.y1 - r.y0);
}

export function minSide(r: Rect): Mm {
  return Math.min(r.x1 - r.x0, r.y1 - r.y0);
}

export function maxSide(r: Rect): Mm {
  return Math.max(r.x1 - r.x0, r.y1 - r.y0);
}

/** long side / short side (≥ 1); Infinity for degenerate rectangles. */
export function aspect(r: Rect): number {
  const a = minSide(r);
  return a > 0 ? maxSide(r) / a : Infinity;
}

/** true iff the overlap has positive area (touching edges do not count). */
export function intersects(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Overlap rectangle with positive area, else null. */
export function intersection(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null;
}

/** inner ⊆ outer (closed). */
export function containsRect(outer: Rect, inner: Rect): boolean {
  return inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
}

export function rectEquals(a: Rect, b: Rect): boolean {
  return a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
}

/** Bounding box; throws on an empty list. */
export function bboxOf(rs: readonly Rect[]): Rect {
  const first = rs[0];
  if (!first) throw new InvariantError('bboxOf: leere Liste');
  let { x0, y0, x1, y1 } = first;
  for (const r of rs) {
    if (r.x0 < x0) x0 = r.x0;
    if (r.y0 < y0) y0 = r.y0;
    if (r.x1 > x1) x1 = r.x1;
    if (r.y1 > y1) y1 = r.y1;
  }
  return { x0, y0, x1, y1 };
}

export function translate(r: Rect, dx: Mm, dy: Mm): Rect {
  return { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy };
}

/** Grows (d > 0) or shrinks (d < 0) a rectangle on all sides. */
export function expandRect(r: Rect, d: Mm): Rect {
  return rect(r.x0 - d, r.y0 - d, r.x1 + d, r.y1 + d);
}

/** Cuts r at a coordinate: axis 'x' ⇒ cut line x = at. Returns [lo side, hi side]. `at` must lie strictly inside. */
export function splitRect(r: Rect, axis: Axis, at: Mm): [Rect, Rect] {
  if (axis === 'x') {
    if (!(at > r.x0 && at < r.x1)) throw new InvariantError(`splitRect: x=${at} nicht in (${r.x0}, ${r.x1})`);
    return [{ ...r, x1: at }, { ...r, x0: at }];
  }
  if (!(at > r.y0 && at < r.y1)) throw new InvariantError(`splitRect: y=${at} nicht in (${r.y0}, ${r.y1})`);
  return [{ ...r, y1: at }, { ...r, y0: at }];
}

/** Consecutive slices along an axis ('x' ⇒ slices side by side in x). Σ sizes must equal the span, every size > 0. */
export function cutSizes(r: Rect, axis: Axis, sizes: readonly Mm[]): Rect[] {
  const span = axis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0;
  let sum = 0;
  for (const s of sizes) {
    if (!(s > 0)) throw new InvariantError(`cutSizes: Größe ${s} ≤ 0`);
    sum += s;
  }
  if (sum !== span) throw new InvariantError(`cutSizes: Σ Größen ${sum} ≠ Spannweite ${span}`);
  const out: Rect[] = [];
  let c = axis === 'x' ? r.x0 : r.y0;
  for (const s of sizes) {
    out.push(axis === 'x' ? { x0: c, y0: r.y0, x1: c + s, y1: r.y1 } : { x0: r.x0, y0: c, x1: r.x1, y1: c + s });
    c += s;
  }
  return out;
}

/**
 * Common edge piece of two non-overlapping rectangles with positive length, else null.
 * Vertical segments run bottom→top, horizontal ones left→right.
 */
export function sharedSegment(a: Rect, b: Rect): Segment | null {
  if (intersects(a, b)) return null;
  if (a.x1 === b.x0 || b.x1 === a.x0) {
    const x = a.x1 === b.x0 ? a.x1 : a.x0;
    const lo = Math.max(a.y0, b.y0);
    const hi = Math.min(a.y1, b.y1);
    if (hi > lo) return { a: { x, y: lo }, b: { x, y: hi } };
  }
  if (a.y1 === b.y0 || b.y1 === a.y0) {
    const y = a.y1 === b.y0 ? a.y1 : a.y0;
    const lo = Math.max(a.x0, b.x0);
    const hi = Math.min(a.x1, b.x1);
    if (hi > lo) return { a: { x: lo, y }, b: { x: hi, y } };
  }
  return null;
}

/** Length of the shared edge (0 if none). */
export function sharedLength(a: Rect, b: Rect): Mm {
  const s = sharedSegment(a, b);
  return s ? Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y) : 0;
}

/**
 * Part of r lying on side `side` of `box` as an interval along that side (x for S/N, y for W/E),
 * clipped to the box; null if r does not touch that side with positive length.
 */
export function sideInterval(r: Rect, box: Rect, side: BoxSide): Interval | null {
  let touches: boolean;
  let lo: number;
  let hi: number;
  switch (side) {
    case 'S':
      touches = r.y0 === box.y0;
      lo = Math.max(r.x0, box.x0);
      hi = Math.min(r.x1, box.x1);
      break;
    case 'N':
      touches = r.y1 === box.y1;
      lo = Math.max(r.x0, box.x0);
      hi = Math.min(r.x1, box.x1);
      break;
    case 'W':
      touches = r.x0 === box.x0;
      lo = Math.max(r.y0, box.y0);
      hi = Math.min(r.y1, box.y1);
      break;
    case 'E':
      touches = r.x1 === box.x1;
      lo = Math.max(r.y0, box.y0);
      hi = Math.min(r.y1, box.y1);
      break;
  }
  return touches && hi > lo ? { lo, hi } : null;
}

/** Side of a rectangle as a segment in CCW ring order (S: x0→x1, E: y0→y1, N: x1→x0, W: y1→y0). */
export function rectSide(r: Rect, side: BoxSide): Segment {
  switch (side) {
    case 'S':
      return { a: { x: r.x0, y: r.y0 }, b: { x: r.x1, y: r.y0 } };
    case 'E':
      return { a: { x: r.x1, y: r.y0 }, b: { x: r.x1, y: r.y1 } };
    case 'N':
      return { a: { x: r.x1, y: r.y1 }, b: { x: r.x0, y: r.y1 } };
    case 'W':
      return { a: { x: r.x0, y: r.y1 }, b: { x: r.x0, y: r.y0 } };
  }
}

/** Sides of `box` that `inner` touches, in the canonical order S, W, N, E. */
export function touchedSides(inner: Rect, box: Rect): BoxSide[] {
  const out: BoxSide[] = [];
  if (inner.y0 === box.y0) out.push('S');
  if (inner.x0 === box.x0) out.push('W');
  if (inner.y1 === box.y1) out.push('N');
  if (inner.x1 === box.x1) out.push('E');
  return out;
}

const SIDE_RANK: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };

/** Position of a remainder piece relative to the anchor (for the tie-break S, W, N, E). */
function sideOfPiece(piece: Rect, inner: Rect): BoxSide {
  if (piece.y1 <= inner.y0) return 'S';
  if (piece.x1 <= inner.x0) return 'W';
  if (piece.y0 >= inner.y1) return 'N';
  return 'E';
}

function orderPieces(ps: Rect[], inner: Rect): Rect[] {
  return ps
    .filter((p) => p.x1 > p.x0 && p.y1 > p.y0)
    .sort((a, b) => areaMm2(b) - areaMm2(a) || SIDE_RANK[sideOfPiece(a, inner)] - SIDE_RANK[sideOfPiece(b, inner)]);
}

/**
 * Guillotine remainders of `outer` minus an anchored `inner` (module-contracts §4.7.4).
 * The anchor side s is `side` or, by default, the first touched side in the order S, W, N, E.
 *  - 'parallelFirst': first the cut parallel to s along the far edge of inner (piece "behind" the anchor,
 *    full width), then cuts perpendicular to s beside the anchor.
 *  - 'perpendicularFirst': first the perpendicular cuts beside the anchor (full depth), then the piece behind it.
 * Pieces are ordered by area desc, ties by their position S, W, N, E. A corner anchor yields ≤ 2 pieces per
 * variant, an anchor touching only one side 3 pieces. Variants with identical piece sets are returned once.
 */
export function guillotineRemainders(
  outer: Rect,
  inner: Rect,
  side?: BoxSide,
): { order: 'parallelFirst' | 'perpendicularFirst'; rects: Rect[] }[] {
  if (!containsRect(outer, inner) || inner.x1 <= inner.x0 || inner.y1 <= inner.y0) {
    throw new InvariantError('guillotineRemainders: inner liegt nicht (mit positiver Fläche) in outer');
  }
  const touched = touchedSides(inner, outer);
  if (touched.length === 0) throw new InvariantError('guillotineRemainders: inner berührt keine Seite von outer');
  const s = side ?? (touched[0] as BoxSide);
  if (!touched.includes(s)) throw new InvariantError(`guillotineRemainders: inner berührt Seite ${s} nicht`);

  const { x0, y0, x1, y1 } = outer;
  let par: Rect[];
  let perp: Rect[];
  if (s === 'S' || s === 'N') {
    const behind = s === 'S' ? rect(x0, inner.y1, x1, y1) : rect(x0, y0, x1, inner.y0);
    const bandY0 = s === 'S' ? y0 : inner.y0;
    const bandY1 = s === 'S' ? inner.y1 : y1;
    par = [behind, rect(x0, bandY0, inner.x0, bandY1), rect(inner.x1, bandY0, x1, bandY1)];
    perp = [
      rect(x0, y0, inner.x0, y1),
      rect(inner.x1, y0, x1, y1),
      s === 'S' ? rect(inner.x0, inner.y1, inner.x1, y1) : rect(inner.x0, y0, inner.x1, inner.y0),
    ];
  } else {
    const behind = s === 'W' ? rect(inner.x1, y0, x1, y1) : rect(x0, y0, inner.x0, y1);
    const bandX0 = s === 'W' ? x0 : inner.x0;
    const bandX1 = s === 'W' ? inner.x1 : x1;
    par = [behind, rect(bandX0, y0, bandX1, inner.y0), rect(bandX0, inner.y1, bandX1, y1)];
    perp = [
      rect(x0, y0, x1, inner.y0),
      rect(x0, inner.y1, x1, y1),
      s === 'W' ? rect(inner.x1, inner.y0, x1, inner.y1) : rect(x0, inner.y0, inner.x0, inner.y1),
    ];
  }
  const a = orderPieces(par, inner);
  const b = orderPieces(perp, inner);
  const same = a.length === b.length && a.every((r, i) => rectEquals(r, b[i] as Rect));
  return same ? [{ order: 'parallelFirst', rects: a }] : [{ order: 'parallelFirst', rects: a }, { order: 'perpendicularFirst', rects: b }];
}

/** Exact area (mm²) of the union of rectangles (sweep over x slabs). */
export function rectsUnionArea(rs: readonly Rect[]): number {
  const valid = rs.filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
  if (valid.length === 0) return 0;
  const xs = [...new Set(valid.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const xa = xs[i] as number;
    const xb = xs[i + 1] as number;
    const ys: [number, number][] = [];
    for (const r of valid) if (r.x0 <= xa && r.x1 >= xb) ys.push([r.y0, r.y1]);
    if (!ys.length) continue;
    ys.sort((p, q) => p[0] - q[0]);
    let len = 0;
    let [lo, hi] = ys[0] as [number, number];
    for (const [a, b] of ys) {
      if (a > hi) {
        len += hi - lo;
        lo = a;
        hi = b;
      } else if (b > hi) hi = b;
    }
    len += hi - lo;
    total += len * (xb - xa);
  }
  return total;
}

/** true iff any two rectangles overlap with positive area ("noOverlap" invariant is !overlapsAny). */
export function overlapsAny(rs: readonly Rect[]): boolean {
  const s = [...rs].sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < s.length; i++) {
    const a = s[i] as Rect;
    for (let j = i + 1; j < s.length; j++) {
      const b = s[j] as Rect;
      if (b.x0 >= a.x1) break;
      if (intersects(a, b)) return true;
    }
  }
  return false;
}
