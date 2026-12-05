import { describe, expect, it } from 'vitest';
import type { BuildingObject } from '../types';
import { bestSunVariant, darkSide, groupUnits, proposeSunImprovement, sideSunOfBlocks, sunChanges, sunGroups, withFloors, withSunSides, type SunSides } from './sunImprove';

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

// ---------------------------------------------------------------------------------------------------------------------
// Teilung nach Besonnung (Regel BES-T1)
// ---------------------------------------------------------------------------------------------------------------------

/** Quader als Engine-Netz (8 Ecken, 12 Dreiecke) */
function box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number) {
  const positions = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positions, indices };
}
const apt = (x0: number, y0: number, x1: number, y1: number) => ({ mesh: box(x0, y0, x1, y1, 0, 3), properties: { type: 'apartment', unitTypeName: '1-bed' } });

/** Ost-West-Riegel 30 × 12 m, ein Geschoss; links der Mittellinie = Norden */
const bar = (units: ReturnType<typeof apt>[], block: Record<string, unknown> = {}) =>
  ({
    id: 'r',
    type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    detailing: { type: 'detailed', facadeAlignment: 'center', meshDatas: units, blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 1, firstFloorHeight: 3, floorHeight: 3, zOffset: 0, ...block }] },
    properties: { isLocked: false, isVisible: true }
  }) as unknown as BuildingObject;
const LEIPZIG: [number, number] = [12.37, 51.34];
// eine Wohnung nur nach Norden, eine nur nach Süden
const northSouth = () => bar([apt(8, 0, 22, 6), apt(8, -6, 22, 0)]);
// beide durchgesteckt
const through = (block: Record<string, unknown> = {}) => bar([apt(8, -6, 15, 6), apt(15, -6, 22, 6)], block);

describe('darkSide', () => {
  it('needs one side below and one side at or above 1.5 h', () => {
    expect(darkSide({ left: 0, right: 6 })).toBe('left');
    expect(darkSide({ left: 2, right: 1.4 })).toBe('right');
    expect(darkSide({ left: 1.5, right: 6 })).toBeNull();
    expect(darkSide({ left: 0.2, right: 1 })).toBeNull();
    expect(darkSide({ right: 6 })).toBeNull();
    expect(darkSide(undefined)).toBeNull();
  });
});

describe('sideSunOfBlocks', () => {
  it('measures the north side of an east–west bar as dark and the south side as sunny', () => {
    const b = northSouth();
    const prisms = [{ polygon: [{ x: 0, y: -6 }, { x: 30, y: -6 }, { x: 30, y: 6 }, { x: 0, y: 6 }], height: 3 }];
    const s = sideSunOfBlocks([b], new Set(['r']), prisms, LEIPZIG).get('r')![0]!;
    expect(s.left).toBeLessThan(1.5);
    expect(s.right).toBeGreaterThan(4);
    expect(s.start).toBeGreaterThan(1.5);
    expect(s.end).toBeGreaterThan(1.5);
    expect(darkSide(s)).toBe('left');
  });
});

describe('withSunSides', () => {
  const sides: SunSides[] = [{ left: 0, right: 6 }];
  it('sets the hours where the dark side differs from the one the division was made for', () => {
    const nb = withSunSides(northSouth(), sides)!;
    expect((nb.detailing as { blocks: { sunSides?: SunSides }[] }).blocks[0]!.sunSides).toEqual(sides[0]);
  });
  it('returns null when the division already follows that side, is hand-made or comes from an adopted floor plan', () => {
    expect(withSunSides(through({ teilung: { fields: [], sun: { dark: 'left' } } }), sides)).toBeNull();
    expect(withSunSides(through({ teilung: { fields: [], user: { source: 'plan-edit', fields: [] } } }), sides)).toBeNull();
    expect(withSunSides(through({ floorplanKey: 'k' }), sides)).toBeNull();
    expect(withSunSides(northSouth(), [{ left: 5, right: 6 }])).toBeNull();
  });
});

describe('proposeSunImprovement with re-division', () => {
  it('re-divides before lowering and reports the state before and after', async () => {
    const asked: BuildingObject[] = [];
    const p = (await proposeSunImprovement([northSouth()], [], LEIPZIG, {
      redivide: async (b) => {
        asked.push(b);
        return through();
      }
    }))!;
    expect(asked.length).toBe(1);
    expect(darkSide((asked[0]!.detailing as { blocks: { sunSides?: SunSides }[] }).blocks[0]!.sunSides)).toBe('left');
    expect(p.result.before).toMatchObject({ count: 2, ok: 1 });
    expect(p.redivided.map((b) => b.id)).toEqual(['r']);
    expect(p.divided).toMatchObject({ count: 2, ok: 2 });
    expect(p.result.after.share).toBe(1);
    expect(p.changes).toEqual([]);
  });
  it('keeps the division when the re-divided building is no better, and without a redivide function', async () => {
    const same = (await proposeSunImprovement([northSouth()], [], LEIPZIG, { redivide: async () => northSouth() }))!;
    expect(same.redivided).toEqual([]);
    expect(same.divided).toBeUndefined();
    const failed = (await proposeSunImprovement([northSouth()], [], LEIPZIG, { redivide: async () => null }))!;
    expect(failed.redivided).toEqual([]);
    const plain = (await proposeSunImprovement([northSouth()], [], LEIPZIG))!;
    expect(plain.redivided).toEqual([]);
    expect(plain.result.before).toMatchObject({ count: 2, ok: 1 });
  });
  it('does not ask for buildings whose apartments all reach 1.5 h', async () => {
    let n = 0;
    const p = (await proposeSunImprovement([through()], [], LEIPZIG, { redivide: async () => (n++, null) }))!;
    expect(n).toBe(0);
    expect(p.result.before.share).toBe(1);
  });
});
