import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { extractFloor, mergeTouching } from './floorPlan';
import type { BuildingObject } from '../types';

/** Winkelbau 40 + 40 m, 13 m tief; der zweite Schenkel um `deg` aus dem rechten Winkel gedreht */
const corner = (deg: number): BuildingObject => {
  const a = (deg * Math.PI) / 180;
  const points = [{ x: 0, y: 40 }, { x: 0, y: 0 }, { x: 40 * Math.cos(-a), y: 40 * Math.sin(-a) }];
  const floors = Array.from({ length: 4 }, () => ({ height: 3, functionId: 'apartments' }));
  const basic = { id: 'c', type: 'building', footprint: { type: 'polyline', points, width: 13, alignment: 'center' }, detailing: { type: 'basic', floors, niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return (regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ buildingId: 'c', blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as never) as unknown as { plotraObjects: BuildingObject[] }).plotraObjects[0];
};

describe('Eckkern im Winkelbau als eine Form (Nutzer 30.11.2026)', () => {
  it('Rechteck und Keil berühren sich: ein Ring; getrennte Kerne bleiben getrennt', () => {
    const rect = [[0, 0], [4, 0], [4, 5], [0, 5]] as [number, number][];
    const wedge = [[4, 0], [5, 5.0004], [4, 5]] as [number, number][];
    const far = [[10, 0], [12, 0], [12, 2], [10, 2]] as [number, number][];
    expect(mergeTouching([rect, wedge])).toHaveLength(1);
    expect(mergeTouching([rect, far])).toHaveLength(2);
  });

  for (const deg of [12, 25, 40])
    it(`schiefe Ecke ${deg}°: je Abschnitt höchstens ein Kern`, () => {
      const fp = extractFloor(corner(deg), 1)!;
      expect(fp.cores.length).toBe(fp.coreBlocks!.length);
      expect(new Set(fp.coreBlocks).size).toBe(fp.coreBlocks!.length);
    }, 120_000);
});
