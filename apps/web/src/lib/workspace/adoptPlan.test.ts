import { describe, expect, it } from 'vitest';
import { adoptionBlocks, planKey } from './adoptPlan';
import { extractFloor } from './floorPlan';
import type { Block, BuildingObject } from '../types';
import type { FpPlan, FpVariant } from './floorPlanDto';

describe('Grundriss → 3D und Kennzahlen (adoptFloorplan)', () => {
  it('die Volumen zeigen nach der Übernahme die Wohnungen und Kerne des gewählten Grundrisses; danach nichts mehr zu tun', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b1',
      type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 48, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    const bl = (b.detailing as { blocks: Block[] }).blocks[0]!;
    const fields = (bl.teilung as unknown as { fields: { rects: { x: number; y: number }[][] }[] }).fields;
    expect(fields.length).toBeGreaterThan(1);
    // Grundriss der freien Suche: zwei Wohnungen (erstes Feld 2 Zi, Rest über die Hülle als 3 Zi) und ein Kern an anderer Stelle
    const all = fields.slice(1).flatMap((f) => f.rects.flat());
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const rest = [{ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }, { x: Math.min(...xs), y: Math.max(...ys) }];
    const core = { stair: [{ x: 100, y: 0 }, { x: 102.6, y: 0 }, { x: 102.6, y: 3 }, { x: 100, y: 3 }], landing: [{ x: 100, y: 3 }, { x: 102.6, y: 3 }, { x: 102.6, y: 5 }, { x: 100, y: 5 }] };
    const variant = { key: 'v7', units: [{ index: 0, unitType: '2Zi', polygon: fields[0]!.rects[0]!, woflvM2: 51.5 }, { index: 1, unitType: '3Zi', polygon: rest, woflvM2: 0 }], cores: [core] } as unknown as FpVariant;
    const plan = { blockIndex: 0, variants: [variant] } as unknown as FpPlan;
    const todo = adoptionBlocks(b, [{ blockIndex: 0, plan, variant }]);
    expect(todo).toHaveLength(1);
    expect(todo[0]!.key).toBe(planKey(plan, variant));
    expect(todo[0]!.cores).toHaveLength(1);
    // Wohnfläche des Grundrisses geht mit (NIA in 3D und Kennzahlen); ohne Angabe rechnet die Engine mit der Umrissfläche
    expect(todo[0]!.units.map((u) => u.woflvM2)).toEqual([51.5, undefined]);
    const res = eng.adoptFloorplan({ building: b as never, blocks: todo as never });
    expect(res.success).toBe(true);
    const nb = res.plotraObjects[0] as unknown as BuildingObject;
    // Geschossplan aus den Volumen: dieselben Wohnungen wie der Grundriss, Ampel der Teilung entfällt
    const floor = (nb.detailing as { meshDatas: { properties: { type: string; floorIndex: number } }[] }).meshDatas.find((m) => m.properties.type === 'apartment')!.properties.floorIndex;
    const fp = extractFloor(nb, floor)!;
    const units = fp.units.filter((u) => u.blockIndex === 0);
    expect(units.map((u) => u.type)).toEqual(['1-bed', '2-bed']);
    expect(units.every((u) => u.fit === null)).toBe(true);
    expect(units[0]!.nia).toBeCloseTo(51.5, 3);
    // übernommen: kein weiterer Auftrag für diesen Abschnitt
    expect(adoptionBlocks(nb, [{ blockIndex: 0, plan, variant }])).toHaveLength(0);
  });

  it('Kerne gehen nur mit, wenn sie von den Kernen der Teilung abweichen', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b2',
      type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    const bl = (b.detailing as { blocks: Block[] }).blocks[0]!;
    const cores = (bl.teilung as unknown as { cores: { rect: { x: number; y: number }[] }[] }).cores;
    expect(cores.length).toBeGreaterThan(0);
    const variant = { key: 'v1', units: [{ index: 0, unitType: '2Zi', polygon: [{ x: 0, y: -6 }, { x: 8, y: -6 }, { x: 8, y: 6 }, { x: 0, y: 6 }] }], cores: cores.map((c) => ({ stair: c.rect, landing: [] })) } as unknown as FpVariant;
    const plan = { blockIndex: 0, variants: [variant] } as unknown as FpPlan;
    const todo = adoptionBlocks(b, [{ blockIndex: 0, plan, variant }]);
    expect(todo).toHaveLength(1);
    expect(todo[0]!.cores).toBeUndefined();
  });
});

describe('Staffelgeschoss (Dok. 118)', () => {
  it('Grundriss des Staffelgeschosses geht nur in dessen Geschoss; der Regelplan bleibt, danach nichts mehr zu tun', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b2',
      type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    (b.properties as Record<string, unknown>).stack = [{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }];
    const st = eng.staffelBlocks(b as never)!;
    expect(st.blocks.length).toBeGreaterThan(0);
    const s0 = st.blocks[0]!;
    const n = (b.detailing as { blocks: Block[] }).blocks[s0.blockIndex]!.numberOfFloors;
    expect(s0.floors).toEqual([n - 1]);
    // zwei Wohnungen im Staffelumriss (Hälften des Rechtecks)
    const xs = s0.outline.map((p) => p.x);
    const ys = s0.outline.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const xm = (x0 + x1) / 2;
    const rect = (a: number, c: number) => [{ x: a, y: y0 }, { x: c, y: y0 }, { x: c, y: y1 }, { x: a, y: y1 }];
    const variant = { key: 's1', units: [{ index: 0, unitType: '3Zi', polygon: rect(x0, xm), woflvM2: 80 }, { index: 1, unitType: '3Zi', polygon: rect(xm, x1), woflvM2: 80 }], cores: [] } as unknown as FpVariant;
    const plan = { blockIndex: 3000 + s0.blockIndex, variants: [variant] } as unknown as FpPlan;
    const todo = adoptionBlocks(b, [{ blockIndex: 3000 + s0.blockIndex, plan, variant }]);
    expect(todo).toHaveLength(1);
    expect(todo[0]!.blockIndex).toBe(s0.blockIndex);
    expect(todo[0]!.floors).toEqual(s0.floors);
    const res = eng.adoptFloorplan({ building: b as never, blocks: todo as never });
    expect(res.success).toBe(true);
    const nb = res.plotraObjects[0] as unknown as BuildingObject;
    const apts = (nb.detailing as { meshDatas: { properties: { type: string; floorIndex: number; stackPlan?: boolean } }[] }).meshDatas.filter((m) => m.properties.type === 'apartment');
    const top = apts.filter((m) => m.properties.stackPlan);
    expect(top).toHaveLength(2);
    expect(top.every((m) => m.properties.floorIndex === n - 1)).toBe(true);
    expect(adoptionBlocks(nb, [{ blockIndex: 3000 + s0.blockIndex, plan, variant }])).toEqual([]);
  });
});
