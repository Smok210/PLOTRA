import { describe, expect, it } from 'vitest';
import { detectOrthoTrees, distanceTransform, heightFromCrown, orthoParams, rgbGridOf, treeMask, type RgbGrid } from '../src/lib/orthoTrees.js';
import { emptyShare, imageSize, orthoServicesFor } from '../src/lib/orthophoto.js';
import { mergeOrthoTrees, orthoAgreement, type ContextTree } from '../src/lib/contextTrees.js';
import type { ContextBuilding } from '../src/lib/contextBuilder.js';

// synthetisches Luftbild: 160 × 160 px zu 0,5 m (80 × 80 m), Pixel (x, y) ↔ lon/lat linear in B
const W = 160;
const B: [number, number, number, number] = [0, 0, 0.001, 0.001];
const toLonLat = (x: number, y: number): [number, number] => [((x + 0.5) / W) * B[2], B[3] - ((y + 0.5) / W) * B[3]];
const toPixel = (lon: number, lat: number): [number, number] => [(lon / B[2]) * W - 0.5, ((B[3] - lat) / B[3]) * W - 0.5];
// Pixelmaß passend zu B (0,001° ≈ 111 m → 0,7 m je Pixel)
const PX = (0.001 * 111320) / W;

/** deterministischer Zufall je Pixel */
const noise = (x: number, y: number, seed = 1) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

type Paint = (x: number, y: number) => [number, number, number] | null;
function image(...layers: Paint[]): RgbGrid {
  const rgba = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      // Asphalt
      let c: [number, number, number] = [122 + 8 * noise(x, y), 122 + 8 * noise(x, y), 126 + 8 * noise(x, y)];
      for (const l of layers) c = l(x, y) ?? c;
      rgba.set([...c, 255], (y * W + x) * 4);
    }
  }
  return { rgba, w: W, h: W, px: PX, toLonLat, toPixel };
}
/** Krone: dunkles Grün mit Licht und Schatten in Flecken von 2 × 2 px */
const crown = (cx: number, cy: number, r: number, bright = 1): Paint => (x, y) => {
  if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
  const n = noise(x >> 1, y >> 1, cx + cy) - 0.5;
  return [Math.max(0, (45 + 60 * n) * bright), Math.max(0, (80 + 80 * n) * bright), Math.max(0, (35 + 50 * n) * bright)];
};
/** gemähter Rasen: helles, gleichmäßiges Grün */
const lawn = (x0: number, y0: number, x1: number, y1: number): Paint => (x, y) =>
  x >= x0 && x < x1 && y >= y0 && y < y1 ? [105 + 4 * noise(x, y, 7), 150 + 4 * noise(x, y, 7), 72 + 4 * noise(x, y, 7)] : null;

const metres = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 110540);

describe('Bäume aus dem Luftbild', () => {
  it('findet einzelne Kronen mit Lage und Durchmesser', () => {
    const g = image(crown(40, 40, 6), crown(110, 50, 9), crown(70, 120, 5));
    const trees = detectOrthoTrees(g, B, []);
    expect(trees).toHaveLength(3);
    for (const [cx, cy, r] of [[40, 40, 6], [110, 50, 9], [70, 120, 5]] as const) {
      const t = trees.find((t) => metres(t.position, toLonLat(cx, cy)) < 1.5);
      expect(t, `Krone bei ${cx},${cy}`).toBeTruthy();
      expect(Math.abs(t!.crownDiameter - 2 * r * PX)).toBeLessThan(2);
      expect(t!.height).toBe(heightFromCrown(t!.crownDiameter));
    }
  });

  it('hält Rasen und Asphalt nicht für Bäume', () => {
    const g = image(lawn(10, 10, 150, 80));
    expect(detectOrthoTrees(g, B, [])).toHaveLength(0);
    // der Baum auf dem Rasen wird gefunden
    const g2 = image(lawn(10, 10, 150, 80), crown(80, 45, 7));
    expect(detectOrthoTrees(g2, B, [])).toHaveLength(1);
  });

  it('trennt zwei zusammengewachsene Kronen', () => {
    const g = image(crown(60, 80, 9), crown(76, 80, 9));
    const trees = detectOrthoTrees(g, B, []);
    expect(trees).toHaveLength(2);
    expect(metres(trees[0]!.position, trees[1]!.position)).toBeGreaterThan(8);
  });

  it('maskiert Gebäudeumrisse (grünes Dach, Dachgarten)', () => {
    const g = image(crown(40, 40, 7), crown(115, 115, 7));
    const ring = [toLonLat(100, 100), toLonLat(130, 100), toLonLat(130, 130), toLonLat(100, 130), toLonLat(100, 100)];
    const building = { parts: [{ footprints: [[ring]] }] } as unknown as ContextBuilding;
    const trees = detectOrthoTrees(g, B, [building]);
    expect(trees).toHaveLength(1);
    expect(metres(trees[0]!.position, toLonLat(40, 40))).toBeLessThan(1.5);
  });

  it('Empfindlichkeit: kleine, blasse Kronen erst bei hoher Empfindlichkeit', () => {
    // kleine Krone (Ø ≈ 2,8 m) mit wenig Farbe
    const faint: Paint = (x, y) => {
      if ((x - 80) ** 2 + (y - 80) ** 2 > 2 * 2) return null;
      const n = noise(x, y, 3) - 0.5;
      return [95 + 30 * n, 112 + 30 * n, 88 + 30 * n];
    };
    const g = image(crown(30, 30, 6), faint);
    expect(detectOrthoTrees(g, B, [], 0)).toHaveLength(1);
    expect(detectOrthoTrees(g, B, [], 1)).toHaveLength(2);
    // Standard liegt dazwischen
    const p = orthoParams();
    expect(p.exg).toBeLessThan(orthoParams(0).exg);
    expect(p.exg).toBeGreaterThan(orthoParams(1).exg);
  });

  it('belegt einen geschlossenen Bestand mit mehreren Kronen', () => {
    const forest: Paint = (x, y) => (x >= 20 && x < 140 && y >= 20 && y < 140 ? crown(80, 80, 200)(x, y) : null);
    const trees = detectOrthoTrees(image(forest), B, []);
    // 84 × 84 m Wald: Kronen ≤ 12,7 m, also deutlich mehr als eine, aber kein Pixelrauschen
    expect(trees.length).toBeGreaterThan(8);
    expect(trees.length).toBeLessThan(120);
    expect(Math.max(...trees.map((t) => t.crownDiameter))).toBeLessThanOrEqual(13);
  });

  it('Maske und Abstandstransformation', () => {
    const g = image(crown(80, 80, 10));
    const m = treeMask(g, orthoParams());
    let inCrown = 0;
    let hit = 0;
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if ((x - 80) ** 2 + (y - 80) ** 2 <= 81) (inCrown++, (hit += m[y * W + x]!));
    expect(hit / inCrown).toBeGreaterThan(0.95);
    expect(m[5 * W + 5]).toBe(0);
    // Abstandstransformation einer Scheibe mit Radius 10 px: Mitte ≈ 10 px vom Rand (Chamfer-Näherung)
    const disc = new Uint8Array(W * W).map((_, i) => ((i % W) - 80) ** 2 + (Math.floor(i / W) - 80) ** 2 <= 100 ? 1 : 0);
    const d = distanceTransform(disc, W, W, 1);
    expect(d[80 * W + 80]).toBeGreaterThan(8.5);
    expect(d[80 * W + 80]).toBeLessThan(11.5);
  });

  it('Rastergeometrie im Mercator-Rechteck', () => {
    const b: [number, number, number, number] = [13.4, 52.5, 13.41, 52.505];
    const { width, height } = imageSize(b, 0.5, 4096);
    const grid = rgbGridOf(new Uint8Array(width * height * 4), width, height, b);
    expect(grid.px).toBeCloseTo(0.5, 1);
    const [x, y] = grid.toPixel(13.405, 52.5025);
    const [lon, lat] = grid.toLonLat(x, y);
    expect(lon).toBeCloseTo(13.405, 7);
    expect(lat).toBeCloseTo(52.5025, 7);
  });
});

describe('Luftbild-Dienste', () => {
  it('wählt den Landesdienst, an der Grenze auch den Nachbarn', () => {
    expect(orthoServicesFor([13.40, 52.51, 13.41, 52.52])[0]?.id).toBe('de-be');
    expect(orthoServicesFor([6.95, 50.93, 6.96, 50.94])[0]?.id).toBe('de-nw');
    expect(orthoServicesFor([11.57, 48.13, 11.58, 48.14])[0]?.id).toBe('de-by');
    expect(orthoServicesFor([4.89, 52.36, 4.9, 52.37]).map((s) => s.id)).toEqual(['nl-pdok']);
    expect(orthoServicesFor([7.43, 46.94, 7.44, 46.95])[0]?.id).toBe('ch-swisstopo');
    expect(orthoServicesFor([16.36, 48.2, 16.37, 48.21])[0]?.id).toBe('at-basemap');
    expect(orthoServicesFor([2.34, 48.84, 2.35, 48.85])[0]?.id).toBe('fr-ign');
    // Potsdam/Berlin: Grenzlage – beide Länder
    const ids = orthoServicesFor([13.08, 52.41, 13.1, 52.42]).map((s) => s.id);
    expect(ids).toContain('de-bb');
    expect(orthoServicesFor([-74, 40.7, -73.99, 40.71])).toEqual([]);
  });

  it('erkennt leere Bilder außerhalb der Abdeckung', () => {
    const white = new Uint8Array(400 * 4).fill(255);
    expect(emptyShare(white)).toBe(1);
    const photo = new Uint8Array(400 * 4).map((_, i) => (i % 4 === 3 ? 255 : 80 + (i % 7) * 10));
    expect(emptyShare(photo)).toBe(0);
  });
});

describe('Zusammenführung mit vorhandenen Bäumen', () => {
  it('ergänzt nur Kronen ohne Nachbarn', () => {
    const kept: ContextTree[] = [{ id: 'a', position: [13.4, 52.5], elevation: 0, height: 12, crownDiameter: 8, source: 'canopy' }];
    const near: [number, number] = [13.4 + 2 / 67800, 52.5]; // ≈ 2 m daneben
    const far: [number, number] = [13.4 + 20 / 67800, 52.5]; // ≈ 20 m daneben
    const added = mergeOrthoTrees(kept, [
      { position: near, height: 10, crownDiameter: 6 },
      { position: far, height: 10, crownDiameter: 6 },
    ]);
    expect(added).toHaveLength(1);
    expect(added[0]!.source).toBe('ortho');
    expect(added[0]!.position).toEqual(far);
  });

  it('Übereinstimmung mit der Baumhöhenkarte', () => {
    const map = [0, 1, 2, 3].map((i) => ({ position: [13.4 + (i * 30) / 67800, 52.5] as [number, number], height: 12, crownDiameter: 8 }));
    const ortho = [{ position: [13.4 + 1 / 67800, 52.5] as [number, number], height: 10, crownDiameter: 6 }];
    expect(orthoAgreement(map, ortho)).toBe(0.25);
    expect(orthoAgreement(map, [])).toBe(0);
    expect(orthoAgreement([], ortho)).toBe(1);
  });
});
