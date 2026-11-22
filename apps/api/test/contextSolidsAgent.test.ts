import { describe, expect, it } from 'vitest';
import { contextSolidsOf } from '../src/lib/agent/tools.js';

describe('Chat-Generator: Nachbargebäude aus dem Projekt (Dok. 69 §10)', () => {
  const ref: [number, number] = [13.735, 51.0645];
  const sq = (lon: number, lat: number, d = 0.0001) => [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]];
  it('Teile in lokalen Metern, Wandhöhe Traufe + ⅓ Dach, ausgeblendete fehlen', () => {
    const raw = [
      { mapboxBuildingId: 1, parts: [{ footprints: [sq(13.735, 51.0645)], height: 18, lod2: { surfaces: [{ t: 'r', ring: [0, 0, 12, 0, 0, 18, 0, 0, 12] }, { t: 'w', ring: [0, 0, 0] }] } }] },
      { mapboxBuildingId: 2, parts: [{ footprints: [sq(13.736, 51.0645)], height: 9 }] },
      { mapboxBuildingId: 3, hidden: true, parts: [{ footprints: [sq(13.737, 51.0645)], height: 9 }] },
    ];
    const s = contextSolidsOf(raw as any, ref);
    expect(s).toHaveLength(2);
    expect(s[0]!.height).toBeCloseTo(14, 5);
    expect(s[1]!.height).toBe(9);
    expect(s[0]!.polygon).toHaveLength(4);
    expect(Math.abs(s[0]!.polygon[0]!.x)).toBeLessThan(0.5);
    expect(s[1]!.polygon[0]!.x).toBeGreaterThan(60);
  });
});
