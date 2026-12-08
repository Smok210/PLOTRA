import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { classify, LEGEND, tilesFor, tileUrl, traceRings, ringArea, vectorizeTile } from '../src/lib/parcelsRaster.js';

/** synthetic colour map: two parcels above a street; the left one with a building in its yard, the right one with a house at the street and a garden behind it */
function synthetic() {
  const W = 100, H = 60;
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#fde1e1';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 45, W, 15); // street
  g.fillStyle = '#b3b3b3';
  g.fillRect(10, 10, 20, 20); // building in the left yard
  g.fillRect(51, 25, 49, 19); // house at the street, garden behind
  g.fillStyle = '#000000';
  g.fillRect(0, 44, W, 1); // street line
  g.fillRect(50, 0, 1, 44); // parcel boundary
  g.fillRect(9, 9, 22, 1), g.fillRect(9, 30, 22, 1), g.fillRect(9, 9, 1, 22), g.fillRect(30, 9, 1, 22); // building outline
  g.fillRect(51, 24, 49, 1); // house outline towards the garden
  return { rgba: g.getImageData(0, 0, W, H).data, width: W, height: H, x0: 690000, yTop: 5334030, res: 0.5 };
}

describe('Bavarian parcels from the Parzellarkarte', () => {
  it('classifies legend colours, dark lines and transparency', () => {
    expect(LEGEND[classify(0xb2, 0xb2, 0xb2, 255)].building).toBe(true);
    expect(LEGEND[classify(0xfc, 0xe0, 0xe0, 255)].name).toMatch(/Wohnbaufläche/);
    expect(LEGEND[classify(255, 255, 255, 255)].traffic).toBe(true);
    expect(classify(0, 0, 0, 255)).toBe(-1);
    expect(classify(255, 255, 255, 0)).toBe(-2);
  });

  it('merges buildings into their yards and finds the street', () => {
    const parcels = vectorizeTile(synthetic());
    expect(parcels).toHaveLength(3);
    const byUse = (u: string) => parcels.filter((p) => p.uses.join() === u);
    const yards = byUse('Wohnbaufläche, Fläche gemischter Nutzung').sort((a, b) => a.centre[0] - b.centre[0]);
    expect(yards).toHaveLength(2);
    const [yard, garden] = yards;
    expect(garden.areaM2).toBeGreaterThan(49 * 44 * 0.25 * 0.95);
    expect(yard.areaM2).toBeGreaterThan(50 * 44 * 0.25 * 0.95);
    expect(yard.areaM2).toBeLessThan(51 * 45 * 0.25 * 1.05);
    expect(yard.polygons).toHaveLength(1);
    expect(yard.polygons[0]).toHaveLength(1); // the building is no hole
    const [street] = byUse('Straßenverkehr, Weg, Platz');
    expect(street.partial).toBe(true);
    // UTM 32 coordinates of the tile
    const [x, y] = yard.polygons[0][0][0];
    expect(x).toBeGreaterThanOrEqual(690000);
    expect(x).toBeLessThanOrEqual(690050);
    expect(y).toBeLessThanOrEqual(5334030);
    expect(y).toBeGreaterThanOrEqual(5334000);
  });

  it('traces outer rings positive and holes negative', () => {
    const W = 5, H = 5;
    const grp = new Int32Array(W * H).fill(0);
    grp[2 * W + 2] = 1; // one pixel in the middle
    const rings = traceRings(grp, W, H);
    const outer = rings.get(0)!.map(ringArea).sort((a, b) => b - a);
    expect(outer).toEqual([25, -1]);
    expect(rings.get(1)!.map(ringArea)).toEqual([1]);
  });

  it('keeps a building between two yards of equal contact on its own', () => {
    const W = 100, H = 40;
    const c = createCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#fde1e1';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#000000';
    g.fillRect(50, 0, 1, H); // parcel boundary
    g.fillRect(39, 9, 23, 23); // building outline …
    g.fillStyle = '#b3b3b3';
    g.fillRect(40, 10, 21, 21); // … filled across the boundary
    const parcels = vectorizeTile({ rgba: g.getImageData(0, 0, W, H).data, width: W, height: H, x0: 0, yTop: 20, res: 0.5 });
    expect(parcels).toHaveLength(3);
    expect(parcels.filter((p) => p.uses.length === 0)).toHaveLength(1);
  });

  it('vectorises a real Munich sample into plausible parcels', async () => {
    const img = await loadImage(fs.readFileSync(path.join(__dirname, 'fixtures/parcels/by-parzellarkarte.png')));
    const c = createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    const parcels = vectorizeTile({ rgba: c.getContext('2d').getImageData(0, 0, img.width, img.height).data, width: img.width, height: img.height, x0: 0, yTop: 150, res: 0.2 });
    expect(parcels.length).toBeGreaterThan(30);
    const complete = parcels.filter((p) => !p.partial);
    // most parcels carry a use, typical inner-city parcel sizes
    expect(complete.filter((p) => p.uses.length).length / complete.length).toBeGreaterThan(0.5);
    const median = complete.map((p) => p.areaM2).sort((a, b) => a - b)[Math.floor(complete.length / 2)];
    expect(median).toBeGreaterThan(30);
    expect(median).toBeLessThan(2000);
    for (const p of parcels) for (const poly of p.polygons) for (const r of poly) expect(r[0]).toEqual(r[r.length - 1]);
  });

  it('requests the colour map in UTM 32 tiles with margin', () => {
    expect(tileUrl(1382, 10668)).toContain('BBOX=690900,5333900,691600,5334600');
    expect(tileUrl(1382, 10668)).toContain('WIDTH=3500');
    expect(tilesFor([11.565, 48.134, 11.57, 48.137])).toEqual(expect.arrayContaining([[1382, 10668]]));
  });
});
