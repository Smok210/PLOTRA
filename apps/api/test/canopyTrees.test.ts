import { describe, expect, it } from 'vitest';
import { _utm, canopyTrees, detectTrees, suppress, type HeightGrid } from '../src/lib/canopyTrees.js';

const B: [number, number, number, number] = [0, 0, 0.001, 0.001];
/** 100 × 100 px grid at 0.5 m; pixel (x, y) ↔ lon/lat linear inside B */
function grid(fill: (x: number, y: number) => number): HeightGrid {
  const w = 100;
  const h = 100;
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = fill(x, y);
  return {
    data, w, h, px: 0.5,
    toLonLat: (x, y) => [((x + 0.5) / w) * B[2], B[3] - ((y + 0.5) / h) * B[3]],
    toPixel: (lon, lat) => [(lon / B[2]) * w - 0.5, ((B[3] - lat) / B[3]) * h - 0.5],
  };
}
const dome = (cx: number, cy: number, top: number, r: number) => (x: number, y: number) => Math.max(0, top * (1 - ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)));

describe('canopy tree detection', () => {
  it('UTM32 round trip stays below a centimetre', () => {
    const [x, y] = _utm.utmForward(6.9578, 50.9413);
    expect(x).toBeCloseTo(356525, -1);
    const [lon, lat] = _utm.utmInverse(x, y);
    expect(lon).toBeCloseTo(6.9578, 6);
    expect(lat).toBeCloseTo(50.9413, 6);
  });

  it('finds one tree per crown with height and crown diameter', () => {
    const a = dome(30, 30, 15, 12);
    const b = dome(70, 65, 9, 8);
    const trees = suppress(detectTrees(grid((x, y) => Math.max(a(x, y), b(x, y))), B));
    expect(trees).toHaveLength(2);
    const [big, small] = trees;
    expect(big!.height).toBeCloseTo(15, 0);
    expect(small!.height).toBeCloseTo(9, 0);
    // half-height radius of the dome = r/√2 px = 4.2 m → diameter ≈ 8.5 m
    expect(big!.crownDiameter).toBeGreaterThan(6);
    expect(big!.crownDiameter).toBeLessThan(11);
  });

  it('ignores flat roofs, low vegetation and thin posts', () => {
    const roof = (x: number, y: number) => (x > 20 && x < 60 && y > 20 && y < 60 ? 12 : 0);
    const shrub = dome(80, 80, 2, 6);
    const post = (x: number, y: number) => (x === 80 && y === 20 ? 8 : 0);
    expect(detectTrees(grid((x, y) => Math.max(roof(x, y), shrub(x, y), post(x, y))), B)).toEqual([]);
  });

  it('suppresses a second top inside the same crown', () => {
    const t = (h: number, x: number) => ({ position: [x, 0] as [number, number], height: h, crownDiameter: 8 });
    expect(suppress([t(10, 0), t(9, 0.00002), t(12, 0.001)]).map((x) => x.height)).toEqual([12, 10]);
  });

  it('falls back to the next source and reports none when nothing answers', async () => {
    const empty = { id: 'lidar' as const, label: 'x', coverage: [-1, -1, 1, 1] as [number, number, number, number], load: async () => [] };
    const one = { id: 'canopy' as const, label: 'y', coverage: [-1, -1, 1, 1] as [number, number, number, number], load: async () => [grid(dome(50, 50, 14, 12))] };
    const r = await canopyTrees(B, [], fetch, [empty, one]);
    expect(r.source?.id).toBe('canopy');
    expect(r.trees).toHaveLength(1);
    expect((await canopyTrees(B, [], fetch, [empty])).source).toBeNull();
  });
});
