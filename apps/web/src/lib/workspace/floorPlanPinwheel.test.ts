import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { extractFloor, hasPlanDivision, pinwheelFan, planBlockCount, unitFloors } from './floorPlan';
import { buildingSignature } from './detailedPlans.svelte';
import type { BuildingObject } from '../types';

/** Achteck Ø 22 m, Erdgeschoss Gewerbe, darüber fünf Wohngeschosse → Windmühle (Dok. 69 §13) */
function octagonTower(): BuildingObject {
  const polygon = Array.from({ length: 8 }, (_, i) => ({ x: 11 * Math.cos((Math.PI / 4) * i + Math.PI / 8), y: 11 * Math.sin((Math.PI / 4) * i + Math.PI / 8) }));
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

  it('veraltete Teilung (Umriss geändert) zählt nicht; die Signatur folgt dem Umriss', () => {
    const moved = structuredClone(b);
    (moved.footprint as { polygon: { x: number; y: number }[] }).polygon[0].x += 3;
    expect(hasPlanDivision(moved)).toBe(false);
    expect(buildingSignature(moved)).not.toBe(buildingSignature(b));
  });
});
