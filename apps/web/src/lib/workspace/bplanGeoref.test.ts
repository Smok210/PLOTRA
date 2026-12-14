import { describe, expect, it } from 'vitest';
import { metresPerPoint, sheetPlacement, sheetToLonLat } from './bplanGeoref';
import type { BplanGeoref } from './bplanTypes';

const mpp = metresPerPoint(500);
// Ursprung liegt 100 m rechts und 80 m unter der Blattecke oben links
const g: BplanGeoref = { fileId: 'f', page: 1, scale: 500, origin: [13.74, 51.05], ox: 100, oy: 80, rot: 0, k: 1, sheet: { w: 400 / mpp, h: 300 / mpp } };
const M = 111_320;

describe('bplanGeoref', () => {
  it('der Ursprung des Geländes liegt bei (ox, oy) auf dem Blatt', () => {
    const [lon, lat] = sheetToLonLat(g, 100 / mpp, 80 / mpp);
    expect(lon).toBeCloseTo(13.74, 9);
    expect(lat).toBeCloseTo(51.05, 9);
  });
  it('rechts ist Ost, unten ist Süd', () => {
    const [lon, lat] = sheetToLonLat(g, 200 / mpp, 180 / mpp);
    expect((lon - 13.74) * M * Math.cos((51.05 * Math.PI) / 180)).toBeCloseTo(100, 3);
    expect((lat - 51.05) * M).toBeCloseTo(-100, 3);
  });
  it('Drehung: Blatt-rechts zeigt bei positivem Winkel nach Nordost', () => {
    const [lon, lat] = sheetToLonLat({ ...g, rot: 90 }, 200 / mpp, 80 / mpp);
    expect((lon - 13.74) * M).toBeCloseTo(0, 3);
    expect((lat - 51.05) * M).toBeCloseTo(100, 3);
  });
  it('Lage des Blatts als Unterlage: Mitte, Größe im Gelände, Drehung', () => {
    const p = sheetPlacement({ ...g, rot: 1, k: 1.005 }, [13.74, 51.05]);
    expect(p.width).toBeCloseTo(400 / 1.005, 3);
    expect(p.height).toBeCloseTo(300 / 1.005, 3);
    expect(p.rotation).toBe(1);
    // Blattmitte liegt 100 m östlich und 70 m südlich des Ursprungs (leicht gedreht und gestaucht)
    expect(p.center.x).toBeGreaterThan(95);
    expect(p.center.x).toBeLessThan(103);
    expect(p.center.y).toBeLessThan(-65);
    expect(p.center.y).toBeGreaterThan(-73);
  });
  it('Teilblatt einer Collage: nur der Ausschnitt liegt unter dem Entwurf', () => {
    // Ausschnitt 100 m breit, 50 m hoch, oben links bei (250, 0) m auf dem Blatt
    const p = sheetPlacement({ ...g, crop: { x: 250 / mpp, y: 0, w: 100 / mpp, h: 50 / mpp } }, [13.74, 51.05]);
    expect(p.width).toBeCloseTo(100, 3);
    expect(p.height).toBeCloseTo(50, 3);
    // Mitte bei (300, 25) m auf dem Blatt: 200 m östlich, 55 m nördlich des Ursprungs
    expect(p.center.x).toBeCloseTo(200, 0);
    expect(p.center.y).toBeCloseTo(55, 0);
  });
});
