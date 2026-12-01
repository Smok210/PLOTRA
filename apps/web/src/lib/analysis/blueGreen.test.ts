import { describe, expect, it } from 'vitest';
import { BG, OSM_BIT, blueGreenFramework, distanceTo } from './blueGreen';
import { cellLonLat, components, lonLatCell, rasterizeLine, rasterizePolygon, resample, sampleBilinear, type GeoGrid } from './geoGrid';
import { WC, boxBlur, heatClass, heatShares, surfaceHeat } from './heat';

/** Landbedeckung aus Zeichen: T Baum, G Grünland, B bebaut, W Wasser, O offen */
function cover(rows: string[]): { lc: Uint8Array; w: number; h: number } {
  const code: Record<string, number> = { T: WC.tree, G: WC.grass, B: WC.built, W: WC.water, O: WC.bare, '.': WC.built };
  const w = rows[0].length;
  const lc = new Uint8Array(w * rows.length);
  rows.forEach((r, j) => [...r].forEach((ch, i) => (lc[j * w + i] = code[ch])));
  return { lc, w, h: rows.length };
}

describe('Raster in geografischen Grenzen', () => {
  const g: GeoGrid = { w: 10, h: 10, bounds: [12, 51, 12.01, 51.01] };
  it('Zellmitte und zurück', () => {
    const [lon, lat] = cellLonLat(g, 3, 7);
    const [x, y] = lonLatCell(g, lon, lat);
    expect(x).toBeCloseTo(3, 9);
    expect(y).toBeCloseTo(7, 9);
  });
  it('bilinear und Umrechnung auf ein anderes Gitter', () => {
    const data = Float32Array.from({ length: 100 }, (_, k) => k % 10);
    expect(sampleBilinear(g, data, ...cellLonLat(g, 2.5, 4))).toBeCloseTo(2.5, 5);
    expect(sampleBilinear(g, data, 11, 51)).toBeNaN();
    const half = resample(g, data, { w: 5, h: 5, bounds: g.bounds });
    expect(half[0]).toBeCloseTo(0.5, 5);
  });
  it('Fläche und Linie ins Raster', () => {
    const out = new Uint8Array(100);
    rasterizePolygon(g, [[cellLonLat(g, 1.5, 1.5), cellLonLat(g, 4.5, 1.5), cellLonLat(g, 4.5, 4.5), cellLonLat(g, 1.5, 4.5)]], out, 7);
    expect(out.filter((v) => v === 7).length).toBe(9);
    expect(out[2 * 10 + 2]).toBe(7);
    const line = new Uint8Array(100);
    rasterizeLine(g, [cellLonLat(g, 0, 8), cellLonLat(g, 9, 8)], 1, line, 1);
    expect(line.slice(80, 90).every((v) => v === 1)).toBe(true);
    expect(line.filter(Boolean).length).toBe(10);
  });
  it('zusammenhängende Gebiete (8er-Nachbarschaft)', () => {
    const m = Uint8Array.from([1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0]);
    const c = components(m, 4, 3);
    expect(c.sizes.slice(1)).toEqual([1, 2, 1]);
    expect(c.label[3]).toBe(c.label[7]);
  });
});

describe('Oberflächenwärme', () => {
  it('bebaut heiß, Wasser und Wald kühl; die Umgebung wirkt mit', () => {
    const { lc, w, h } = cover(['BBBBBBTTTTTT', 'BBBBBBTTTTTT', 'BBBBBBTTTTTT', 'BBBBBBTTTTTT', 'WWWWWWWWWWWW']);
    const heat = surfaceHeat({ w, h, cx: 10, cy: 10, landcover: lc });
    expect(heatClass(heat[0])).toBe('hot');
    expect(heatClass(heat[11])).toBe('cold');
    // Baum am Rand zum Bebauten ist wärmer als Baum im Inneren
    expect(heat[w + 6]).toBeGreaterThan(heat[w + 11]);
    expect(heat[4 * w + 3]).toBeLessThan(heat[3]);
  });
  it('eigene Gebäude heben den Wert', () => {
    const { lc, w, h } = cover(['GGGGGG', 'GGGGGG', 'GGGGGG']);
    const before = surfaceHeat({ w, h, cx: 10, cy: 10, landcover: lc });
    const sealed = new Uint8Array(w * h);
    sealed[w + 2] = sealed[w + 3] = 1;
    const after = surfaceHeat({ w, h, cx: 10, cy: 10, landcover: lc, sealed });
    expect(after[w + 2]).toBeGreaterThan(before[w + 2] + 0.2);
    expect(after[w]).toBeGreaterThan(before[w]);
    const s = heatShares(after);
    expect(s.n).toBe(18);
    expect(s.mean).toBeGreaterThan(heatShares(before).mean);
  });
  it('Kastenmittel erhält konstante Felder', () => {
    const v = new Float32Array(30).fill(0.4);
    expect([...boxBlur(v, 6, 5, 2, 1)].every((x) => Math.abs(x - 0.4) < 1e-6)).toBe(true);
  });
});

describe('Blau-grünes Gerüst', () => {
  // zwei Waldflächen links und rechts (je 6×10 Zellen à 10 m = 0,6 ha), dazwischen Bebauung mit einer nassen Rinne in Zeile 7
  const rows = [
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTGGGGGGGGGGGGGGGGGGGTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT',
    'TTTTTTBBBBBBBBBBBBBBBBBBBTTTTTT'
  ];
  const { lc, w, h } = cover(rows);
  const hand = new Float32Array(w * h).fill(4);
  for (let i = 0; i < w; i++) hand[7 * w + i] = 0.3;

  it('durchgehend grüne Rinne: die Flächen hängen schon zusammen, kein Korridor nötig', () => {
    const r = blueGreenFramework({ w, h, cx: 10, cy: 10, landcover: lc, hand }, { patchM2: 3_000, ecoParkM2: 1e9 });
    expect(r.corridors).toHaveLength(0);
    expect(r.category[7 * w + 15]).toBe(BG.green);
  });

  it('Korridor folgt der Tieflage, wo sie nicht durchgehend grün ist', () => {
    const lc2 = lc.slice();
    // Rinne als offene Fläche (kein Grün): Kosten niedrig, aber kein Kern
    for (let i = 6; i < 25; i++) lc2[7 * w + i] = WC.bare;
    const r = blueGreenFramework({ w, h, cx: 10, cy: 10, landcover: lc2, hand }, { patchM2: 3_000, ecoParkM2: 1e9 });
    expect(r.corridors).toHaveLength(1);
    const ys = r.corridors[0].path.map((p) => p[1]);
    const inRinne = ys.filter((y) => y === 7).length / ys.length;
    expect(inRinne).toBeGreaterThan(0.8);
    expect(r.corridors[0].lengthM).toBeGreaterThan(180);
  });

  it('geplante Gebäude sind nicht passierbar', () => {
    const lc2 = lc.slice();
    for (let i = 6; i < 25; i++) lc2[7 * w + i] = WC.bare;
    const built = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) built[j * w + 15] = 1;
    const r = blueGreenFramework({ w, h, cx: 10, cy: 10, landcover: lc2, hand, built }, { patchM2: 3_000, ecoParkM2: 1e9 });
    expect(r.corridors).toHaveLength(0);
  });

  it('Wasser, Schutz (OSM), Ökopark auf nassen offenen Flächen und Pocket-Park fern vom Grün', () => {
    const W = 60;
    const H = 40;
    const lc3 = new Uint8Array(W * H).fill(WC.built);
    const osm = new Uint8Array(W * H);
    const hand3 = new Float32Array(W * H).fill(6);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        if (i < 3) lc3[k] = WC.water; // Fluss am Westrand
        else if (i < 15 && j < 15) (lc3[k] = WC.tree), (osm[k] = OSM_BIT.protected); // Schutzgebiet
        else if (i < 12 && j >= 20) (lc3[k] = WC.grass), (hand3[k] = 0.5); // nasse Aue (0,9 · 2 ha)
        else if (i >= 50 && i < 54 && j >= 30 && j < 34) lc3[k] = WC.bare; // Brache weit weg vom Grün
      }
    const r = blueGreenFramework({ w: W, h: H, cx: 10, cy: 10, landcover: lc3, osm, hand: hand3 });
    expect(r.category[5 * W + 1]).toBe(BG.water);
    expect(r.category[5 * W + 8]).toBe(BG.protect);
    expect(r.protectedLand[0].areaM2).toBe(12 * 15 * 100);
    expect(r.ecoParks).toHaveLength(1);
    expect(r.category[25 * W + 6]).toBe(BG.ecoPark);
    expect(r.pocketParks).toHaveLength(1);
    expect(r.pocketParks[0].areaM2).toBe(1600);
    expect(r.category[31 * W + 51]).toBe(BG.pocketPark);
    expect(Math.round(r.pocketParks[0].i)).toBe(52);
  });

  it('Abstandstransformation', () => {
    const m = new Uint8Array(25);
    m[0] = 1;
    const d = distanceTo(m, 5, 5, 10, 10);
    expect(d[4]).toBe(40);
    expect(d[24]).toBeCloseTo(4 * Math.hypot(10, 10), 5);
  });
});
