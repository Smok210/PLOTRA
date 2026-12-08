import { beforeAll, describe, expect, it, vi } from 'vitest';

// die Bibliothek ist nur für den Browser gebaut (Emscripten ENVIRONMENT=web, UMD mit `self`): Browser-Globals vortäuschen
vi.hoisted(() => {
  const g = globalThis as { self?: unknown; window?: unknown };
  g.self ??= globalThis;
  g.window ??= globalThis;
});
import { approximateRoofKind, initSkeletonRoofs, offsetRing, polygonRoofRise, polygonRoofTriangles } from './skeletonRoof';
import type { Point2, Roof } from '../types';

const rect = (w: number, h: number): Point2[] => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h }
];
const L: Point2[] = [
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 10 },
  { x: 10, y: 10 },
  { x: 10, y: 30 },
  { x: 0, y: 30 }
];
const hip: Roof = { type: 'hip', angle: 45 };
const gable: Roof = { type: 'gable', angle: 45, rotated: false };

function tris(t: number[]) {
  const out: [number, number, number][][] = [];
  for (let i = 0; i < t.length; i += 9) out.push([0, 3, 6].map((k) => [t[i + k], t[i + k + 1], t[i + k + 2]]) as [number, number, number][]);
  return out;
}
const normal = (tr: [number, number, number][]) => {
  const [a, b, c] = tr;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
};

beforeAll(async () => {
  expect(await initSkeletonRoofs()).toBe(true);
});

describe('skeleton roofs on free polygons', () => {
  it('maps roof shapes to the three families', () => {
    expect(approximateRoofKind({ type: 'flat' })).toBeNull();
    expect(approximateRoofKind({ type: 'pyramid', angle: 30 })).toBe('hip');
    expect(approximateRoofKind({ type: 'mansard', angle: 30 })).toBe('gable');
    expect(approximateRoofKind({ type: 'butterfly', angle: 10 })).toBe('mono');
  });

  it('hip over a 20 × 10 rectangle rises half the depth at 45°', () => {
    const t = polygonRoofTriangles(rect(20, 10), hip, 0)!;
    expect(t).not.toBeNull();
    expect(polygonRoofRise(rect(20, 10), hip)).toBeCloseTo(5, 3);
    // alle Dachflächen zeigen nach oben
    for (const tr of tris(t)) expect(normal(tr)[2]).toBeGreaterThan(-1e-9);
  });

  it('gable over a rectangle gets two vertical gable walls and a ridge across the full length', () => {
    const t = polygonRoofTriangles(rect(20, 10), gable, 0)!;
    const ts = tris(t);
    const vertical = ts.filter((tr) => Math.abs(normal(tr)[2]) < 1e-6);
    expect(vertical.length).toBeGreaterThanOrEqual(2);
    // Firstpunkte liegen auf den Giebelseiten x = 0 und x = 20
    const ridge = ts.flat().filter((p) => p[2] > 4.99);
    expect(Math.min(...ridge.map((p) => p[0]))).toBeCloseTo(0, 3);
    expect(Math.max(...ridge.map((p) => p[0]))).toBeCloseTo(20, 3);
    // Giebelwände zeigen nach außen
    for (const tr of vertical) {
      const n = normal(tr);
      const cx = (tr[0][0] + tr[1][0] + tr[2][0]) / 3;
      expect(Math.sign(n[0])).toBe(cx < 10 ? -1 : 1);
    }
  });

  it('a square under "gable" stays a pyramid (the apex is shared)', () => {
    const ts = tris(polygonRoofTriangles(rect(10, 10), gable, 0)!);
    expect(ts.every((tr) => normal(tr)[2] > 1e-6)).toBe(true);
  });

  it('L-shaped gable roof ends both wings in a gable', () => {
    const ts = tris(polygonRoofTriangles(L, gable, 0)!);
    const vertical = ts.filter((tr) => Math.abs(normal(tr)[2]) < 1e-6);
    const xs = vertical.map((tr) => tr[0][0]);
    const ys = vertical.map((tr) => tr[0][1]);
    expect(xs.some((x) => Math.abs(x - 30) < 1e-6)).toBe(true);
    expect(ys.some((y) => Math.abs(y - 30) < 1e-6)).toBe(true);
  });

  it('overhang lowers the eaves so the roof passes the wall head at z = 0', () => {
    const t = polygonRoofTriangles(rect(20, 10), hip, 0.5)!;
    const zs = tris(t).flat().map((p) => p[2]);
    expect(Math.min(...zs)).toBeCloseTo(-0.5, 3);
    expect(Math.max(...zs)).toBeCloseTo(5, 3);
    const o = offsetRing(rect(20, 10), 0.5);
    expect(o[0].x).toBeCloseTo(-0.5);
    expect(o[0].y).toBeCloseTo(-0.5);
  });

  it('monopitch rises away from the longest edge', () => {
    const t = polygonRoofTriangles(rect(20, 10), { type: 'monopitch', angle: 45, flipped: false }, 0)!;
    const top = tris(t).flat();
    expect(Math.max(...top.map((p) => p[2]))).toBeCloseTo(10, 3);
    const flipped = tris(polygonRoofTriangles(rect(20, 10), { type: 'monopitch', angle: 45, flipped: true }, 0)!).flat();
    const highAt = (ps: number[][]) => ps.find((p) => p[2] > 9.99)![1];
    expect(highAt(top)).not.toBeCloseTo(highAt(flipped));
  });

  it('flat or degenerate input gives no roof', () => {
    expect(polygonRoofTriangles(rect(20, 10), { type: 'flat' })).toBeNull();
    expect(polygonRoofTriangles(rect(1, 1), hip)).toBeNull();
  });
});
