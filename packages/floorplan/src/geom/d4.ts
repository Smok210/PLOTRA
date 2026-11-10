import type { BoxSide, D4, Rect, Transform2, Vec2 } from '@/model';
import { InvariantError } from '@/core';

/**
 * Linear part of each D4 element as [a, b, c, d] with p' = (a·x + b·y, c·x + d·y).
 * 0..3: rotation by k·90° CCW; 4..7: mirror at x = 0 (x → −x), then rotation by (k−4)·90°.
 */
const MAT: readonly (readonly [number, number, number, number])[] = (() => {
  const rot = [
    [1, 0, 0, 1],
    [0, -1, 1, 0],
    [-1, 0, 0, -1],
    [0, 1, -1, 0],
  ] as const;
  const out: [number, number, number, number][] = [];
  for (let k = 0; k < 4; k++) out.push([...rot[k]!] as [number, number, number, number]);
  for (let k = 0; k < 4; k++) {
    const [a, b, c, d] = rot[k]!;
    // R · M with M = diag(−1, 1)
    out.push([-a, b, -c, d]);
  }
  return out;
})();

function d4OfMatrix(a: number, b: number, c: number, d: number): D4 {
  for (let k = 0; k < 8; k++) {
    const m = MAT[k]!;
    if (m[0] === a && m[1] === b && m[2] === c && m[3] === d) return k as D4;
  }
  throw new InvariantError(`D4: keine Gruppenmatrix [${a},${b},${c},${d}]`);
}

function nz(x: number): number {
  return x === 0 ? 0 : x;
}

/** Applies only the linear part of a D4 element. */
export function applyD4Linear(d4: D4, p: Vec2): Vec2 {
  const [a, b, c, d] = MAT[d4]!;
  return { x: nz(a * p.x + b * p.y), y: nz(c * p.x + d * p.y) };
}

/** p' = rot/mirror(d4)(p) + (tx, ty) */
export function applyD4Point(t: Transform2, p: Vec2): Vec2 {
  const q = applyD4Linear(t.d4, p);
  return { x: nz(q.x + t.tx), y: nz(q.y + t.ty) };
}

/** Image of a rectangle (normalised). */
export function applyD4Rect(t: Transform2, r: Rect): Rect {
  const a = applyD4Point(t, { x: r.x0, y: r.y0 });
  const b = applyD4Point(t, { x: r.x1, y: r.y1 });
  return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
}

const SIDE_NORMAL: Record<BoxSide, Vec2> = { S: { x: 0, y: -1 }, N: { x: 0, y: 1 }, W: { x: -1, y: 0 }, E: { x: 1, y: 0 } };

/** Box side after applying d4 (the outward normal is mapped). */
export function applyD4Side(d4: D4, s: BoxSide): BoxSide {
  const n = applyD4Linear(d4, SIDE_NORMAL[s]);
  if (n.y === -1) return 'S';
  if (n.y === 1) return 'N';
  if (n.x === -1) return 'W';
  return 'E';
}

/** Composition a ∘ b: first b, then a. */
export function composeT(a: Transform2, b: Transform2): Transform2 {
  const [a1, b1, c1, d1] = MAT[a.d4]!;
  const [a2, b2, c2, d2] = MAT[b.d4]!;
  const d4 = d4OfMatrix(a1 * a2 + b1 * c2, a1 * b2 + b1 * d2, c1 * a2 + d1 * c2, c1 * b2 + d1 * d2);
  const t = applyD4Linear(a.d4, { x: b.tx, y: b.ty });
  return { d4, tx: nz(t.x + a.tx), ty: nz(t.y + a.ty) };
}

/** Inverse transform. */
export function invertT(t: Transform2): Transform2 {
  const [a, b, c, d] = MAT[t.d4]!;
  // orthogonal matrix: inverse = transpose
  const d4 = d4OfMatrix(a, c, b, d);
  const q = applyD4Linear(d4, { x: t.tx, y: t.ty });
  return { d4, tx: nz(-q.x), ty: nz(-q.y) };
}

export const IDENTITY_T: Transform2 = Object.freeze({ d4: 0, tx: 0, ty: 0 }) as Transform2;

/** Transform of element d4 that maps `box` onto a box with its min corner at the origin. */
export function d4ToOrigin(box: Rect, d4: D4): Transform2 {
  const r = applyD4Rect({ d4, tx: 0, ty: 0 }, box);
  return { d4, tx: nz(-r.x0), ty: nz(-r.y0) };
}

/**
 * Canonical D4 element: for each of the 8 elements the transform maps `box` to the origin
 * (d4ToOrigin); the element with the lexicographically smallest key (code-unit order) wins,
 * ties by the lower d4 index.
 */
// The type parameter is part of the contract signature (module-contracts §4.3) and unused.
export function canonicalD4<_T = unknown>(box: Rect, encode: (t: Transform2) => string): { t: Transform2; key: string } {
  let best: { t: Transform2; key: string } = { t: d4ToOrigin(box, 0), key: encode(d4ToOrigin(box, 0)) };
  for (let k = 1; k < 8; k++) {
    const t = d4ToOrigin(box, k as D4);
    const key = encode(t);
    if (key < best.key) best = { t, key };
  }
  return best;
}
