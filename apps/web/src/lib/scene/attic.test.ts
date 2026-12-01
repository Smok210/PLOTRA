import { beforeAll, describe, expect, it, vi } from 'vitest';

// straight-skeleton ist nur für den Browser gebaut: Browser-Globals vortäuschen (wie skeletonRoof.test.ts)
vi.hoisted(() => {
  const g = globalThis as { self?: unknown; window?: unknown };
  g.self ??= globalThis;
  g.window ??= globalThis;
});
import { ATTIC_BUILDUP, ATTIC_NET_FACTOR, atticAreas, atticOn, atticWinOf, buildingAttic, roofAreaAbove, roofHeightAt } from './attic';
import { roofTriangles } from './roofs';
import { initSkeletonRoofs } from './skeletonRoof';
import { buildingTotals, computeScenarioStatistics } from '../workspace/statistics';
import type { BuildingObject, Roof } from '../types';

const line = (len: number) => [{ x: 0, y: 0 }, { x: len, y: 0 }];
const gable45: Roof = { type: 'gable', angle: 45, rotated: false, attic: true };

function detailed(roof: Roof, floors = 3, width = 10, len = 20): BuildingObject {
  return {
    id: 'b1',
    type: 'building',
    footprint: { type: 'polyline', points: line(len), width, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: { isLocked: false, isVisible: true },
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [{ centerline: line(len), typologyId: 'Generic_straight', variantId: 'v', numberOfFloors: floors, floorsBelowLevelZero: 0, firstFloorHeight: 3, floorHeight: 3, isFlipped: null, isMirrored: null, zOffset: 0, floorFunctionIds: Array(floors).fill('apartments'), roof }]
    }
  } as unknown as BuildingObject;
}

describe('Dachgeschoss: Fläche nach lichter Höhe', () => {
  it('Satteldach 45°, 10 m tief, 20 m lang: Breite mit Dachhöhe ≥ h = 10 − 2h', () => {
    const t = roofTriangles(line(20), 10, gable45)!;
    // Dachhöhe ≥ 0: ganze Grundfläche; Giebel sind senkrecht und zählen nicht
    expect(roofAreaAbove(t, 0)).toBeCloseTo(200, 6);
    expect(roofAreaAbove(t, 2)).toBeCloseTo(20 * 6, 6);
    expect(roofAreaAbove(t, 5.1)).toBe(0);
    expect(roofHeightAt(t, { x: 10, y: 0 })).toBeCloseTo(5, 6);
    expect(roofHeightAt(t, { x: 10, y: 4 })).toBeCloseTo(1, 6);
    expect(roofHeightAt(t, { x: 30, y: 0 })).toBeNull();
  });

  it('BGF ab 1,5 m lichter Höhe, Wohnfläche nach WoFlV (≥ 2 m voll, 1–2 m halb)', () => {
    const a = atticAreas(roofTriangles(line(20), 10, gable45));
    const B = ATTIC_BUILDUP;
    expect(a.gross).toBeCloseTo(20 * (10 - 2 * (1.5 + B)), 6);
    expect(a.full).toBeCloseTo(20 * (10 - 2 * (2 + B)), 6);
    expect(a.half).toBeCloseTo(20 * 2 * 1, 6); // je Seite 1 m Breite zwischen 1 m und 2 m lichter Höhe
    expect(a.living).toBeCloseTo((a.full + a.half / 2) * ATTIC_NET_FACTOR, 6);
    expect(a.maxClear).toBeCloseTo(5 - B, 6);
  });

  it('flaches Dach (15°) ergibt kaum Dachgeschoss, Mansarddach mehr als Satteldach gleicher Neigung', () => {
    const flat = atticAreas(roofTriangles(line(20), 10, { type: 'gable', angle: 15, rotated: false }));
    expect(flat.gross).toBe(0);
    const g = atticAreas(roofTriangles(line(20), 12, { type: 'gable', angle: 30, rotated: false }));
    const m = atticAreas(roofTriangles(line(20), 12, { type: 'mansard', angle: 30 }));
    expect(m.gross).toBeGreaterThan(g.gross);
  });

  it('Walmdach: weniger Fläche als Satteldach (Walmflächen an den Enden)', () => {
    const g = atticAreas(roofTriangles(line(20), 10, gable45));
    const h = atticAreas(roofTriangles(line(20), 10, { type: 'hip', angle: 45 }));
    expect(h.gross).toBeLessThan(g.gross);
    // Walm 45°: Fläche ≥ 1,8 m ist das um 1,8 m eingerückte Rechteck
    expect(h.gross).toBeCloseTo((20 - 3.6) * (10 - 3.6), 4);
  });

  it('Option nur bei geneigten Dächern, Standard-Belichtung Gauben', () => {
    expect(atticOn({ type: 'flat' })).toBe(false);
    expect(atticOn({ type: 'gable', angle: 40, rotated: false })).toBe(false);
    expect(atticOn(gable45)).toBe(true);
    expect(atticWinOf(gable45)).toBe('dormer');
    expect(atticWinOf({ ...gable45, atticWin: 'skylight' })).toBe('skylight');
  });
});

describe('Dachgeschoss in den Kennzahlen', () => {
  it('Gebäude mit Abschnitten: Dachgeschoss in BGF und NUF, nicht in der GFZ', () => {
    const off = buildingTotals(detailed({ ...gable45, attic: false }));
    const on = buildingTotals(detailed(gable45));
    const a = buildingAttic(detailed(gable45))!;
    expect(off.roofGfa).toBe(0);
    expect(on.roofGfa).toBeCloseTo(a.total.gross, 6);
    expect(on.gfa - off.gfa).toBeCloseTo(a.total.gross, 6);
    expect(on.nia - off.nia).toBeCloseTo(a.total.living, 6);
    const site = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: false, isVisible: true, type: 'site-boundary', name: 'S' } };
    const s1 = computeScenarioStatistics([site, detailed({ ...gable45, attic: false })] as never);
    const s2 = computeScenarioStatistics([site, detailed(gable45)] as never);
    expect(s2.areas.roofStoreyArea).toBeCloseTo(a.total.gross, 6);
    expect(s2.areas.grossFloorArea).toBeGreaterThan(s1.areas.grossFloorArea);
    expect(s2.ratios.floorAreaRatio).toBeCloseTo(s1.ratios.floorAreaRatio!, 9);
    expect(s1.areas.roofStoreyArea).toBeUndefined();
  });

  describe('freie Polygone (Straight Skeleton)', () => {
    let ok = false;
    beforeAll(async () => {
      ok = await initSkeletonRoofs();
    });
    const square = (w: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: w }, { x: 0, y: w }];
    const poly = (roof: Roof): BuildingObject =>
      ({ id: 'p', type: 'building', footprint: { type: 'polygon', polygon: square(12) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: false, isVisible: true }, detailing: { type: 'basic', floors: [{ height: 3, functionId: 'apartments' }, { height: 3, functionId: 'apartments' }], niaToGfaRatio: 0.8, roof } }) as unknown as BuildingObject;

    it('Zeltdach über einem Quadrat: Fläche ≥ h ist das eingerückte Quadrat', () => {
      expect(ok).toBe(true);
      const a = buildingAttic(poly({ type: 'hip', angle: 45, attic: true }))!;
      expect(a.approximate).toBe(false);
      const d = 1.5 + ATTIC_BUILDUP;
      expect(a.total.gross).toBeCloseTo((12 - 2 * d) ** 2, 3);
    });

    it('Pultdach braucht das Skeleton nicht', () => {
      const a = buildingAttic(poly({ type: 'monopitch', angle: 30, flipped: false, attic: true }))!;
      // Höhe steigt über 12 m Tiefe auf 12 · tan 30° ≈ 6,9 m: Anteil mit Höhe ≥ 1,8 m
      const tan = Math.tan(Math.PI / 6);
      expect(a.total.gross).toBeCloseTo(12 * (12 - (1.5 + ATTIC_BUILDUP) / tan), 3);
    });
  });
});
