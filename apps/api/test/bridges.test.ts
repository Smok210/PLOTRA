import { describe, expect, it } from 'vitest';
import { bridgeDecks, bufferLine, deckProfile, type HeightGrid } from '../src/lib/bridges.js';

// synthetisches Gelände: Straße in Nord-Süd-Richtung 6 m tief (Unterführung), darüber eine Brücke Ost-West
const B: [number, number, number, number] = [13.0, 51.0, 13.002, 51.001];
function grids(): { dgm: HeightGrid; dom: HeightGrid } {
  const width = 140;
  const height = 111;
  const dgm = new Float32Array(width * height);
  const dom = new Float32Array(width * height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const xM = (i + 0.5 - width / 2) * 1; // ≈ 1 m Pixel
      const yM = (height / 2 - j - 0.5) * 1;
      const cut = Math.abs(xM) < 8 ? -6 : 0; // Straße unter der Brücke
      dgm[j * width + i] = 110 + cut;
      // DOM: Deck auf 111 m im Streifen |y| < 4, sonst wie das Gelände
      dom[j * width + i] = Math.abs(yM) < 4 && Math.abs(xM) < 20 ? 111 : 110 + cut;
    }
  return { dgm: { data: dgm, width, height, bounds: B }, dom: { data: dom, width, height, bounds: B } };
}

describe('bridges', () => {
  it('buffers a line into a closed outline', () => {
    const r = bufferLine([[0, 0], [10, 0]], 2);
    expect(r).toHaveLength(4);
    expect(r.map((p) => p[1]).sort()).toEqual([-2, -2, 2, 2]);
  });

  it('profile follows the DOM over the gap', () => {
    const prof = deckProfile(
      [[-15, -3], [15, -3], [15, 3], [-15, 3]],
      [1, 0],
      { dom: (x, y) => (Math.abs(x) < 20 && Math.abs(y) < 4 ? 111 : 110), dgm: (x) => (Math.abs(x) < 8 ? 104 : 110) },
    );
    expect(prof).not.toBeNull();
    const mid = prof!.profile[Math.floor(prof!.profile.length / 2)]!;
    expect(mid[1]).toBeCloseTo(111, 1);
    expect(prof!.clearance).toBeGreaterThan(6);
  });

  it('builds a deck from an OSM bridge way and drops culverts', () => {
    const { dgm, dom } = grids();
    const lon = (xM: number) => 13.001 + xM / (111319.49 * Math.cos((51.0005 * Math.PI) / 180));
    const els = [
      { type: 'way' as const, id: 1, tags: { highway: 'residential', bridge: 'yes' }, geometry: [{ lat: 51.0005, lon: lon(-15) }, { lat: 51.0005, lon: lon(15) }] },
    ];
    const decks = bridgeDecks(els, dgm, dom, B);
    expect(decks).toHaveLength(1);
    expect(decks[0]!.kind).toBe('road');
    expect(decks[0]!.clearance).toBeGreaterThan(5);
    // ohne Lücke im Gelände (Durchlass) kein Deck
    const flat = { ...dgm, data: dgm.data.map(() => 110) };
    expect(bridgeDecks(els, flat, { ...dom, data: dom.data.map(() => 110.3) }, B)).toHaveLength(0);
  });
});
