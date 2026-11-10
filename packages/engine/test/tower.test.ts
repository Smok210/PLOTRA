import { describe, expect, it } from 'vitest';
import { assembleBuilding } from '../src/building.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import { sectionToTower } from '../src/tower.js';

const common = { firstFloorHeight: 4, floorHeight: 3.2, targetUnitDistribution: {} as any, cfg: DEFAULT_BLOCK_PLAN_CONFIG };
const boxOf = (m: any) => {
  const q = m.mesh.positions;
  const xs = [0, 1, 2, 3].map((k) => q[k * 3]);
  const ys = [0, 1, 2, 3].map((k) => q[k * 3 + 1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

describe('point house with inner core', () => {
  it('a free-standing square-ish block gets a central core and four units around it', () => {
    const a = assembleBuilding({ id: 'p', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }], width: 18, blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], typologyId: 'AO4_a', startGable: true, endGable: true, corner: false, numberOfFloors: 8 }], ...common });
    const md = a.building.detailing.type === 'detailed' ? a.building.detailing.meshDatas! : [];
    const core = boxOf(md.find((m) => m.properties.type === 'staircase'));
    // core in the middle: at least 4 m from every facade (building centred at its position)
    expect(core.x0).toBeGreaterThan(-10 + 4);
    expect(core.x1).toBeLessThan(10 - 4);
    expect(core.y0).toBeGreaterThan(-9 + 4);
    expect(core.y1).toBeLessThan(9 - 4);
    expect(md.filter((m) => m.properties.type === 'apartment' && m.properties.floorIndex === 3)).toHaveLength(4);
  });
});

describe('section → tower', () => {
  const bar = () =>
    assembleBuilding({
      id: 'b',
      points: [{ x: 0, y: 0 }, { x: 60, y: 0 }],
      width: 13,
      blocks: [0, 20, 40].map((x0, i) => ({ centerline: [{ x: x0, y: 0 }, { x: x0 + 20, y: 0 }], typologyId: 'AF4_a', startGable: i === 0, endGable: i === 2, corner: false, numberOfFloors: i === 1 ? 9 : 4 })),
      ...common,
    }).building;
  let n = 0;
  it('splits off the section as a deeper point house; the rest keeps its sections and floors', () => {
    const r = sectionToTower(bar(), 1, { newId: () => `n${n++}`, extend: 7 });
    expect(r.buildings).toHaveLength(3);
    const t = r.tower.building;
    expect(t.footprint.type === 'polyline' && t.footprint.width).toBeCloseTo(20, 1);
    expect(t.detailing.type === 'detailed' && t.detailing.blocks[0].numberOfFloors).toBe(9);
    expect(t.detailing.type === 'detailed' && t.detailing.blocks[0].typologyId).toBe('AO4_a');
    const rest = r.buildings.slice(1).map((a) => a.building);
    expect(rest.map((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((x) => x.numberOfFloors) : []))).toEqual([[4], [4]]);
    // the first rest keeps the id; all parts form one complex for the Abstandsflächen
    expect(rest[0].id).toBe('b');
    for (const a of r.buildings) expect((a.building.properties as any).complexId).toBe('b');
  });
  it('an explicit rectangle (face push in the app) is taken as it is', () => {
    const rect = [{ x: 20, y: -6.5 }, { x: 40, y: -6.5 }, { x: 40, y: 12 }, { x: 20, y: 12 }];
    const r = sectionToTower(bar(), 1, { newId: () => `m${n++}`, rect });
    expect(r.rect).toEqual(rect);
    const t = r.tower.building;
    expect(t.footprint.type === 'polyline' && t.footprint.width).toBeCloseTo(18.5, 1);
  });
});

describe('tower next to a lower wing', () => {
  it('storeys with a covered side get two units that both keep a free facade; above, the pinwheel with four', () => {
    const bar = assembleBuilding({
      id: 'w',
      points: [{ x: 0, y: 0 }, { x: 60, y: 0 }],
      width: 13,
      blocks: [0, 20, 40].map((x0, i) => ({ centerline: [{ x: x0, y: 0 }, { x: x0 + 20, y: 0 }], typologyId: 'AF4_a', startGable: i === 0, endGable: i === 2, corner: false, numberOfFloors: i === 1 ? 9 : 4 })),
      ...common,
    }).building;
    const r = sectionToTower(bar, 1, { newId: () => 't', extend: 7 });
    const t = r.tower.building;
    const blk = t.detailing.type === 'detailed' ? t.detailing.blocks[0] : null;
    // both ends of the tower touch the 4-storey wings
    expect(blk?.coveredSides?.map((c) => c.side).sort()).toEqual(['x0', 'x1']);
    expect(blk?.coveredSides?.every((c) => c.floors === 4)).toBe(true);
    const md = t.detailing.type === 'detailed' ? t.detailing.meshDatas! : [];
    const apts = (f: number) => md.filter((m) => m.properties.type === 'apartment' && m.properties.floorIndex === f).length;
    expect(apts(2)).toBe(2); // covered storey
    expect(apts(6)).toBe(4); // above the wings
  });
});
