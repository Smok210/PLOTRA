// DXF eines Büro- bzw. Hotelgeschosses (Parität Wohnen, Dok. 121, 16.12.2026): Räume, Wände und Raumtexte aus dem Grundriss
import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { floorPlanFiles } from './dxfPlan';
import { officePlansOf } from '../workspace/officeFloorModel';
import type { BuildingObject } from '../types';

const regen = (use: string): BuildingObject => {
  const poly = [[0, 0], [60, 0], [60, 15.5], [0, 15.5]].map(([x, y]) => ({ x: x!, y: y! }));
  const b0 = { id: 'o', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 3 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: BuildingObject[] };
  return r.plotraObjects.find((o) => o.type === 'building')!;
};

describe('DXF Büro-/Hotelgeschoss', () => {
  for (const [use, word] of [['office', 'b\\U+00FCro'], ['hotel', 'Hotelzimmer']] as const)
    it(use, () => {
      const b = regen(use);
      // je Geschoss eine Datei (DXF-Export seit 149854b5): das 1. OG aus dem Büro- bzw. Hotelgrundriss
      const dxf = floorPlanFiles(b, { floors: [1], detail: [], basement: null, ground: (bb, f) => officePlansOf(bb, f) }).map((x) => x.data).join('');
      expect(dxf).toContain('A-RAUM-FLAECHE');
      expect(dxf).toContain('A-WAND-');
      // Raumtexte des Grundrisses
      expect(dxf.split(word).length - 1, `${word} im DXF`).toBeGreaterThan(5);
    }, 120_000);
});
