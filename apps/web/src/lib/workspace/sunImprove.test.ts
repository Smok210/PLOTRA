import { describe, expect, it } from 'vitest';
import type { BuildingObject } from '../types';
import { bestSunVariant, groupUnits, sunChanges, sunGroups, withFloors } from './sunImprove';

const basic = (id: string, x: number, floors: number, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type: 'building',
    footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }] },
    transformation: { position: { x, y: 0 }, rotation: 0 },
    detailing: { type: 'basic', niaToGfaRatio: 0.8, floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: 'apartments' })) },
    properties: { isLocked: false, isVisible: true, ...extra }
  }) as unknown as BuildingObject;

const detailed = (id: string) =>
  ({
    id,
    type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }], width: 12, alignment: 'center' },
    transformation: { position: { x: 0, y: 100 }, rotation: 0 },
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [
        { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 6, firstFloorHeight: 3, floorHeight: 3, zOffset: 0 },
        { centerline: [{ x: 30, y: 0 }, { x: 30, y: 25 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, zOffset: 0 }
      ]
    },
    properties: { isLocked: false, isVisible: true }
  }) as unknown as BuildingObject;

describe('sunGroups', () => {
  it('turns plain buildings into one group and detailed buildings into one group per section', () => {
    const g = sunGroups([basic('a', 0, 5), detailed('d')]);
    expect(g.groups.map((x) => x.id)).toEqual(['a', 'd#b0', 'd#b1']);
    const a = g.groups[0]!;
    expect(a).toMatchObject({ floors: 5, floorHeight: 3, floorArea: 200 });
    expect(a.prisms[0]!.height).toBe(16);
    expect(g.groups[1]).toMatchObject({ floors: 6, floorHeight: 3 });
    expect(g.groups[1]!.prisms[0]!.height).toBe(18);
    expect(g.targets.get('d#b1')).toEqual({ buildingId: 'd', blockIndex: 1 });
    expect(g.targets.get('a')).toEqual({ buildingId: 'a', blockIndex: null });
    expect(g.blocks.get('d')!.length).toBe(2);
  });
  it('keeps locked buildings fixed and skips hidden ones', () => {
    const g = sunGroups([basic('a', 0, 5, { isLocked: true }), basic('h', 50, 5, { isVisible: false })]);
    expect(g.groups).toEqual([]);
    expect(g.fixed.length).toBe(1);
  });
});

describe('groupUnits', () => {
  it('assigns apartments to the section that contains them, else to the building', () => {
    const g = sunGroups([basic('a', 0, 5), detailed('d')]);
    const ring = (x: number, y: number) => [{ x, y }, { x: x + 4, y }, { x: x + 4, y: y + 4 }, { x, y: y + 4 }];
    const u = groupUnits(
      [
        { id: 'd#0', ring: ring(5, 98), floorZ: 0 },
        { id: 'd#1', ring: ring(27, 115), floorZ: 0 },
        { id: 'a#0', ring: ring(2, 2), floorZ: 0 }
      ],
      g
    );
    expect(u.map((x) => x.group)).toEqual(['d#b0', 'd#b1', 'a']);
  });
});

describe('sunChanges and withFloors', () => {
  it('maps engine changes back to buildings and sections', () => {
    const g = sunGroups([basic('a', 0, 5), detailed('d')]);
    expect(sunChanges({ changes: [{ id: 'd#b0', from: 6, to: 4, lostGfa: 1 }, { id: 'a', from: 5, to: 3, lostGfa: 1 }, { id: 'x', from: 2, to: 1, lostGfa: 0 }] }, g.targets)).toEqual([
      { buildingId: 'd', blockIndex: 0, floors: 4 },
      { buildingId: 'a', blockIndex: null, floors: 3 }
    ]);
  });
  it('removes the top storeys of a plain building', () => {
    const b = withFloors(basic('a', 0, 5), 3);
    expect((b.detailing as { floors: unknown[] }).floors.length).toBe(3);
    const v = withFloors({ ...basic('v', 0, 1), detailing: { type: 'volume', height: 15, functionId: 'apartments' } } as unknown as BuildingObject, 3);
    expect((v.detailing as { height: number }).height).toBe(9);
  });
});

describe('bestSunVariant', () => {
  it('picks the sunniest variant among those with about the largest GFA', () => {
    const v = [{ gfa: 10000 }, { gfa: 9700 }, { gfa: 8000 }];
    // die dritte ist am sonnigsten, hat aber 20 % weniger BGF
    expect(bestSunVariant(v, [70, 80, 95])).toBe(1);
    expect(bestSunVariant(v, [85, 80, 95])).toBe(0);
    expect(bestSunVariant(v, [null, 60, 95])).toBe(1);
    expect(bestSunVariant(v, [null, null, null])).toBe(-1);
    // Gleichstand: mehr BGF gewinnt
    expect(bestSunVariant(v, [80, 80, null])).toBe(0);
  });
});
