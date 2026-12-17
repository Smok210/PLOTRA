import { describe, expect, it } from 'vitest';
import { boundaryRings, extractFloor, ringArea, roomSchema, stackChangedBlocks, stackRoofsBelow, unitFloors, type FloorPlan, type PlanUnit, type Ring } from './floorPlan';
import type { BuildingObject } from '../types';

const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1]
];

describe('floorPlan', () => {
  it('finds the outer boundary of a triangulated rectangle', () => {
    const tris = [
      [[0, 0], [10, 0], [10, 6]],
      [[0, 0], [10, 6], [0, 6]]
    ] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(1);
    expect(Math.abs(ringArea(rings[0]))).toBeCloseTo(60, 5);
    expect(rings[0]).toHaveLength(4);
  });

  it('returns one outline for an L-shaped unit made of two rectangles (T-junction)', () => {
    // A: 0–4 × 0–2, B: 0–6 × 2–5 – A's corner (4, 2) lies on B's lower edge
    const tris = [
      [[0, 0], [4, 0], [4, 2]],
      [[0, 0], [4, 2], [0, 2]],
      [[0, 2], [6, 2], [6, 5]],
      [[0, 2], [6, 5], [0, 5]]
    ] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(1);
    expect(Math.abs(ringArea(rings[0]))).toBeCloseTo(26, 5);
    expect(rings[0]).toHaveLength(6);
  });

  it('keeps one straight outline with thin wall bridges (Nutzer 11.11.2026: zerschnittene Wohnungen)', () => {
    // the unit of a 15,3-m block (engine): body, two thin bridges (0,2 / 0,1 m), column – a corner of a bridge lies
    // 11 mm off the diagonal of the other bridge; boxes triangulated in both windings as the engine meshes them
    const box = (x0: number, y0: number, x1: number, y1: number, flip: boolean) => {
      const [a, b, c, d] = rect(x0, y0, x1, y1);
      return flip ? [[d, c, b], [d, b, a]] : [[a, b, c], [a, c, d]];
    };
    const tris = [
      ...box(9.554, -5.5, 14.8, -0.6, true),
      ...box(11.2, -0.6, 14.8, -0.4, true),
      ...box(11.4, -0.4, 14.8, -0.3, false),
      ...box(11.4, -0.3, 14.8, 5.5, true)
    ] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(1);
    const area = (14.8 - 9.554) * 4.9 + 3.6 * 0.2 + 3.4 * 5.9;
    expect(Math.abs(ringArea(rings[0]))).toBeCloseTo(area, 3);
    // every edge axis-parallel – no diagonal across the unit
    const r = rings[0];
    for (let i = 0; i < r.length; i++) {
      const [p, q] = [r[i], r[(i + 1) % r.length]];
      expect(Math.min(Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]))).toBeLessThan(1e-9);
    }
  });

  it('splits two parts touching only at a corner into two simple loops', () => {
    const tris = [...[[[0, 0], [2, 0], [2, 2]], [[0, 0], [2, 2], [0, 2]]], ...[[[2, 2], [4, 2], [4, 4]], [[2, 2], [4, 4], [2, 4]]]] as [number, number][][];
    const rings = boundaryRings(tris);
    expect(rings).toHaveLength(2);
    for (const r of rings) expect(Math.abs(ringArea(r))).toBeCloseTo(4, 6);
  });

  it('zones a one-sided 2-bed unit: rooms on the facade, bath and hall at the core', () => {
    // unit 12 m along the facade (y = 0), 7 m deep; core behind it at y > 7
    const unit: PlanUnit = { key: '0:0', blockIndex: 0, unitIndex: 0, type: '2-bed', nia: 84, gfa: 90, ring: rect(0, 0, 12, 7), rings: [rect(0, 0, 12, 7)], tris: [], fit: null };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [rect(3, 7.2, 9, 12)], outline: [], bounds: { minX: 0, minY: 0, maxX: 12, maxY: 12 } };
    const s = roomSchema(unit, plan)!;
    expect(s).not.toBeNull();
    expect(s.through).toBe(false);
    const kinds = s.rooms.map((r) => r.kind);
    expect(kinds.filter((k) => k === 'bed')).toHaveLength(2);
    expect(kinds).toContain('living');
    expect(kinds).toContain('bath');
    // room areas add up to the unit
    expect(s.rooms.reduce((a, r) => a + r.area, 0)).toBeCloseTo(84, 3);
    // every habitable room has daylight
    expect(s.rooms.filter((r) => r.kind === 'living' || r.kind === 'bed').every((r) => r.daylight)).toBe(true);
  });

  it('reports too narrow rooms instead of hiding them', () => {
    const unit: PlanUnit = { key: '0:1', blockIndex: 0, unitIndex: 1, type: '3-bed', nia: 50, gfa: 55, ring: rect(0, 0, 8, 6.2), rings: [rect(0, 0, 8, 6.2)], tris: [], fit: null };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [rect(2, 6.4, 6, 9)], outline: [], bounds: { minX: 0, minY: 0, maxX: 8, maxY: 9 } };
    const s = roomSchema(unit, plan)!;
    expect(s.issues.length).toBeGreaterThan(0);
  });

  it('leaves non-rectangular units to the later generator', () => {
    const unit: PlanUnit = { key: '0:2', blockIndex: 0, unitIndex: 2, type: '2-bed', nia: 80, gfa: 85, ring: [[0, 0], [10, 0], [10, 4], [5, 4], [5, 10], [0, 10]], rings: [], tris: [], fit: null };
    const plan: FloorPlan = { floors: 1, floor: 1, units: [unit], cores: [], outline: [], bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } };
    expect(roomSchema(unit, plan)).toBeNull();
  });

  // Nutzer 12.12.2026: „Die Dachterrasse bzw. Dachaufsicht sollte trotzdem zu sehen sein“
  it('Staffelgeschoss: die Dachaufsicht des Geschosses darunter gehört zum Plan (Dachterrasse neben dem Rücksprung), im Regelgeschoss nicht', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b1', type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 48, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    (b.properties as Record<string, unknown>).stack = [{ type: 'staffel', floors: 1, depth: 2, sides: ['S'] }];
    const top = unitFloors(b).length - 1;
    const fp = extractFloor(b, top)!;
    expect(fp.roofs?.length).toBeGreaterThan(0);
    const area = (rs: Ring[]) => rs.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
    // darunter der volle Umriss (48 × 13 m), das Staffelgeschoss 2 m schmaler: 96 m² Dachterrasse
    expect(area(fp.roofs!)).toBeCloseTo(48 * 13, 0);
    expect(area(stackRoofsBelow(b, top)) - area([...stackChangedBlocks(b, top).values()])).toBeCloseTo(48 * 2, 0);
    // die Dachaufsicht zählt zum Planausschnitt
    expect(fp.bounds.maxY - fp.bounds.minY).toBeCloseTo(13, 1);
    expect(extractFloor(b, top - 1)!.roofs).toBeUndefined();
  });

  // Nutzer 17.12.2026: niedrigere Hausteile „als einfache Dachaufsicht ohne Treppenkerne“
  it('Abschnitte, die unter dem Geschoss enden, erscheinen nur als Dachaufsicht – ohne Kerne, nicht im Umriss', async () => {
    const eng = await import('@plotra/engine');
    const base = {
      id: 'b2', type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: base as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    if (b.detailing.type !== 'detailed') throw new Error('detailed');
    const blocks = new Set((b.detailing.meshDatas as { properties: { blockIndex: number } }[]).map((m) => m.properties.blockIndex));
    expect(blocks.size).toBeGreaterThan(1);
    const top = unitFloors(b).length - 1;
    // Abschnitt 0 endet ein Geschoss tiefer: seine Wohnungen im obersten Geschoss fallen weg
    (b.detailing as { meshDatas: unknown[] }).meshDatas = (b.detailing.meshDatas as { properties: { blockIndex: number; floorIndex: number; type: string } }[]).filter(
      (m) => !(m.properties.blockIndex === 0 && m.properties.floorIndex === top && (m.properties.type === 'apartment' || m.properties.type === 'commercial'))
    );
    const fp = extractFloor(b, top)!;
    expect(fp.lowerRoofs?.length).toBeGreaterThan(0);
    expect(fp.units.some((u) => u.blockIndex === 0)).toBe(false);
    expect((fp.coreBlocks ?? []).includes(0)).toBe(false);
    const area = (rs: Ring[]) => rs.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
    expect(area(fp.outline) + area(fp.lowerRoofs!.map((r) => r.ring))).toBeCloseTo(60 * 13, 0);
    expect(fp.lowerRoofs!.every((r) => r.top === top - 1 && r.label)).toBe(true);
    // ein Geschoss tiefer steht der Abschnitt noch ganz da
    expect(extractFloor(b, top - 1)!.lowerRoofs).toBeUndefined();
    // Nutzer 17.12.2026: Höhenunterschiede bleiben sichtbar – endet ein zweiter Abschnitt zwei Geschosse tiefer, je Höhe ein Umriss
    expect(blocks.size).toBeGreaterThan(2);
    {
      (b.detailing as { meshDatas: unknown[] }).meshDatas = (b.detailing.meshDatas as { properties: { blockIndex: number; floorIndex: number; type: string } }[]).filter(
        (m) => !(m.properties.blockIndex === 2 && m.properties.floorIndex >= top - 1 && (m.properties.type === 'apartment' || m.properties.type === 'commercial'))
      );
      const lv = extractFloor(b, top)!.lowerRoofs!;
      expect(new Set(lv.map((r) => r.top))).toEqual(new Set([top - 1, top - 2]));
      expect(lv[0]!.z).toBeLessThan(lv[lv.length - 1]!.z);
    }
  });
});

describe('seamBridges: L-Wohnung aus Kacheln in eigenen Rahmen (schiefe Ecke, Nutzer 17.12.2026)', () => {
  it('der Keil zwischen den Kacheln wird geschlossen: ein Umriss ohne Trennlinie, Fassadenkanten bekommen keine Brücke', async () => {
    const { seamBridges } = await import('./floorPlan');
    const pc = (await import('polygon-clipping')).default;
    // Feld f2 der Trapez-Ecke 103° (Engine staffelBlocks, Seed 1)
    const a: [number, number][] = [[-23.782, 3.535], [-15.67, 4.347], [-16.232, 9.969], [-23.063, 9.285]];
    const b: [number, number][] = [[-24.281, -0.455], [-13.862, -1.757], [-13.13, 4.098], [-23.845, 3.027]];
    const br = seamBridges([a, b] as never);
    expect(br.length).toBeGreaterThan(0);
    const u = pc.union([[...a, a[0]!]], [[...b, b[0]!]], ...br.map((r) => [[...r, r[0]!]] as [number, number][][]));
    expect(u.length).toBe(1);
    expect(u[0]!.length).toBe(1);
    // nur der schmale Keil kommt dazu (< 6 m²), keine Fläche außerhalb der Fassaden
    const area = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    expect(area(u[0]![0]!) - area(a) - area(b)).toBeLessThan(6);
    // zwei Kacheln übereinander mit 30 cm Fuge: genau eine Brücke über die Fuge, keine an den Fassadenkanten in einer Flucht
    expect(seamBridges([[[0, 0], [5, 0], [5, 4], [0, 4]], [[0, 4.3], [5, 4.3], [5, 8], [0, 8]]] as never).length).toBe(1);
  });
});
