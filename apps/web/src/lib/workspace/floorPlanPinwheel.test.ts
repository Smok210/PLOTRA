import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { extractFloor, hasPlanDivision, pinwheelFan, planBlockCount, unitFloors } from './floorPlan';
import { buildingSignature } from './detailedPlans.svelte';
import type { BuildingObject } from '../types';

/** Achteck Ø 22 m, Erdgeschoss Gewerbe, darüber fünf Wohngeschosse → Windmühle (Dok. 69 §13) */
function octagonTower(r = 11): BuildingObject {
  const polygon = Array.from({ length: 8 }, (_, i) => ({ x: r * Math.cos((Math.PI / 4) * i + Math.PI / 8), y: r * Math.sin((Math.PI / 4) * i + Math.PI / 8) }));
  const floors = Array.from({ length: 6 }, (_, i) => ({ height: i ? 3 : 4, functionId: i ? 'apartments' : 'commercial' }));
  const basic = {
    id: 'wm', type: 'building', footprint: { type: 'polygon', polygon }, detailing: { type: 'basic', floors, niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true }
  };
  return (regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [], options: { changedParameter: 'unit_mix' } } as never) as unknown as { plotraObjects: BuildingObject[] }).plotraObjects[0];
}

describe('Windmühlen-Punkthaus im Schritt „Grundrisse“', () => {
  const b = octagonTower();

  it('gilt als Gebäude mit Grundrissen: vier Blöcke, Wohngeschosse aus detailing.floors', () => {
    expect(pinwheelFan(b)).not.toBeNull();
    expect(hasPlanDivision(b)).toBe(true);
    expect(planBlockCount(b)).toBe(4);
    expect(unitFloors(b)).toEqual([1, 2, 3, 4, 5]);
  });

  it('Geschoss: Wohnung i = Block i, ein Kern, Umriss = Achteck; Gewerbegeschoss ohne Plan', () => {
    const fp = extractFloor(b, 2)!;
    expect(fp.units.map((u) => u.key)).toEqual(['0:0', '1:0', '2:0', '3:0']);
    expect(fp.cores).toHaveLength(1);
    expect(fp.outline[0]).toHaveLength(8);
    expect(fp.floors).toBe(5);
    expect(extractFloor(b, 0)).toBeNull();
  });

  it('Staffelgeschoss (Dok. 118): eigener Umriss und eigene Fächerteilung, Blöcke 3000 + Wohnung; darunter unverändert', () => {
    // Ø 26 m: der Staffelumriss Ø 22 m teilt sich wieder als Kreuz um denselben Kern (Ø 22 → Ø 18 nur noch Strahlen ohne Grundrisse)
    const big = octagonTower(13);
    const st = { ...big, properties: { ...big.properties, stack: [{ type: 'staffel', floors: 1, depth: 2 }] } } as BuildingObject;
    const small = { ...b, properties: { ...b.properties, stack: [{ type: 'staffel', floors: 1, depth: 2 }] } } as BuildingObject;
    expect(extractFloor(small, 5)).toBeNull();
    const top = extractFloor(st, 5)!;
    expect(top.units.map((u) => u.blockIndex)).toEqual([3000, 3001, 3002, 3003]);
    const area = (r: [number, number][]) => Math.abs(r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0)) / 2;
    expect(area(top.outline[0]!)).toBeLessThan(area(extractFloor(st, 4)!.outline[0]!) - 20);
    expect(extractFloor(st, 4)!.units.map((u) => u.key)).toEqual(['0:0', '1:0', '2:0', '3:0']);
  });

  it('veraltete Teilung (Umriss geändert) zählt nicht; die Signatur folgt dem Umriss', () => {
    const moved = structuredClone(b);
    (moved.footprint as { polygon: { x: number; y: number }[] }).polygon[0].x += 3;
    expect(hasPlanDivision(moved)).toBe(false);
    expect(buildingSignature(moved)).not.toBe(buildingSignature(b));
  });
});
