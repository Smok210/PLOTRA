import { describe, expect, it } from 'vitest';
import { contextSolidsOf, violatingWalls } from '../src/lib/agent/tools.js';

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

  // Live-Test 28.11.2026: wie die App (normalizeContextBuildings) – Gebäude ohne Teile, Höhenänderung des Nutzers
  it('Gebäude ohne Teile und mit Höhenänderung (heightDelta) zählen wie in der App', () => {
    const raw = [
      { id: 'a', height: 12, footprints: [sq(13.735, 51.0645)] },
      { mapboxBuildingId: 5, heightDelta: 6, parts: [{ footprints: [sq(13.736, 51.0645)[0]], height: 9 }] },
    ];
    const s = contextSolidsOf(raw as any, ref);
    expect(s).toHaveLength(2);
    expect(s[0]!.height).toBe(12);
    expect(s[1]!.height).toBe(15);
    expect(s[1]!.polygon).toHaveLength(4);
  });
});

describe('Abstandsflächen je Wand für den Assistenten (Live-Test 28.11.2026: „wo genau?“)', () => {
  it('verletzende Wände mit Blickrichtung, Lage zur Grundstücksmitte, größte Konfliktfläche zuerst', () => {
    const zone = { id: 'z', type: 'zone', footprint: { polygon: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'site-boundary' } };
    const areas = [
      { buildingId: 'b', ok: true, polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }], normal: { x: 0, y: -1 }, height: 10, depth: 4, issues: [], conflictArea: 0 },
      { buildingId: 'b', ok: false, polygon: [{ x: 10, y: 10 }, { x: 10, y: 0 }], normal: { x: 1, y: 0 }, height: 19, depth: 7.6, issues: ['plot'], conflictArea: 12 },
      { buildingId: 'b', ok: false, polygon: [{ x: 0, y: 10 }, { x: 10, y: 10 }], normal: { x: 0, y: 1 }, height: 19, depth: 7.6, issues: ['building'], conflictArea: 30 },
    ];
    const w = violatingWalls(areas, [zone]);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ faces: 'N', position: { east: 5, north: 10 }, length: 10, issues: ['building'] });
    expect(w[1]).toMatchObject({ faces: 'E', position: { east: 10, north: 5 }, depth: 7.6 });
  });
});
