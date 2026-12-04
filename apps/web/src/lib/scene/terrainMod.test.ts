import { describe, expect, it } from 'vitest';
import { applyTerrainMods, massBalance, meanHeightIn, polygonDistance, type TerrainMod } from './terrainMod';

const sq = (s: number) => [
  { x: 0, y: 0 },
  { x: s, y: 0 },
  { x: s, y: s },
  { x: 0, y: s },
];

describe('Geländemodellierung', () => {
  it('Abstand zum Vieleck: innen 0, außen bis zur Kante', () => {
    expect(polygonDistance(sq(10), 5, 5)).toBe(0);
    expect(polygonDistance(sq(10), 13, 5)).toBeCloseTo(3);
    expect(polygonDistance(sq(10), 13, 14)).toBeCloseTo(5);
  });

  it('Plateau auf ebenem Gelände: innen Zielhöhe, Böschung 1:2 läuft nach 2·Δh aus', () => {
    const m: TerrainMod = { polygon: sq(20), z: 3, slope: 2, mode: 'cutfill' };
    const f = applyTerrainMods(() => 0, [m]);
    expect(f(10, 10)).toBe(3);
    expect(f(22, 10)).toBeCloseTo(2); // 2 m außerhalb → 1 m tiefer
    expect(f(26, 10)).toBe(0); // 6 m außerhalb: Böschung schon ausgelaufen
  });

  it('nur Abtrag hebt nicht an, nur Auftrag senkt nicht ab', () => {
    const cut = applyTerrainMods(() => 0, [{ polygon: sq(10), z: 2, slope: 1, mode: 'cut' }]);
    const fill = applyTerrainMods(() => 5, [{ polygon: sq(10), z: 2, slope: 1, mode: 'fill' }]);
    expect(cut(5, 5)).toBe(0);
    expect(fill(5, 5)).toBe(5);
  });

  it('Massenbilanz: Würfel 10×10×2 m Auftrag + Böschungskeil', () => {
    const m: TerrainMod = { polygon: sq(10), z: 2, slope: 1, mode: 'cutfill' };
    const b = massBalance(() => 0, m, 0.25);
    // Prisma 200 m³ + Böschungen an 4 Seiten (Keil 10·2·2/2 = 20 je Seite) + Ecken (Kegelviertel π·4·2/3/4·4 ≈ 8,4)
    expect(b.fill).toBeGreaterThan(280);
    expect(b.fill).toBeLessThan(295);
    expect(b.cut).toBeCloseTo(0);
    expect(b.area).toBeCloseTo(100);
  });

  it('Hang: Plateau auf Mittelhöhe gleicht Abtrag und Auftrag annähernd aus', () => {
    const slope = (x: number) => 0.2 * x; // 20 % Gefälle
    const poly = sq(20);
    const z = meanHeightIn((x) => slope(x), poly, 0.5);
    expect(z).toBeCloseTo(2, 1);
    const b = massBalance((x) => slope(x), { polygon: poly, z, slope: 1.5, mode: 'cutfill' }, 0.5);
    expect(b.cut).toBeGreaterThan(50);
    expect(Math.abs(b.net) / (b.cut + b.fill)).toBeLessThan(0.15);
  });
});

import { clipSegment } from './SceneView';
describe('Flurstückslinien am Geländeblock', () => {
  const box = { x0: 0, x1: 10, y0: 0, y1: 10 };
  it('schneidet eine Strecke an der Kante ab und verwirft äußere', () => {
    expect(clipSegment({ x: -5, y: 5 }, { x: 5, y: 5 }, box)).toEqual([{ x: 0, y: 5 }, { x: 5, y: 5 }]);
    expect(clipSegment({ x: 12, y: 0 }, { x: 15, y: 9 }, box)).toBeNull();
    expect(clipSegment({ x: 2, y: 2 }, { x: 3, y: 3 }, null)).toEqual([{ x: 2, y: 2 }, { x: 3, y: 3 }]);
  });
});
