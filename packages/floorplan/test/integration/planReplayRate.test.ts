// Dok. 131 §14: Rücktest an echten Plänen – jede unveränderte Wohnung des Generators lässt sich als Muster speichern
// (Riegel, Winkel, langer Riegel: 16 Wohnungen). Vorher 2 von 10; Ursachen und Abhilfen in Dok. 131 §15.
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, resultToDTO, type BlockGeometry } from '../../src/host';
import { planPatternFromPlan } from '../../src/host/planPatternRequest';

const BLOCKS: Record<string, BlockGeometry> = {
  Riegel: { centerline: [{ x: -12.5, y: 0 }, { x: 12.5, y: 0 }], width: 13, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 },
  Winkel: { centerline: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 24 }], width: 12.5, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 },
  Lang: { centerline: [{ x: -20, y: 0 }, { x: 20, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 },
};

describe('Rücktest an echten Plänen (Dok. 131)', () => {
  for (const [name, g] of Object.entries(BLOCKS)) {
    it(`${name}: jede Wohnung wird aus ihrem Muster wieder erzeugt`, () => {
      const a = blockToGenInput(g, { state: 'SN', mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 }, effort: 'fast', nVariants: 4 });
      expect(a.ok).toBe(true);
      if (!a.ok) return;
      const v = resultToDTO(generate(a.input), a.frame, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
      const failed: string[] = [];
      for (const u of v.units) {
        const r = planPatternFromPlan({ after: v, unitIndex: u.index, label_de: 'Rücktest an echten Plänen', state: 'SN' } as never);
        if (!r.reproduced) failed.push(`${u.index} ${u.unitType}: ${r.errors.join(' | ')}`);
      }
      expect(failed).toEqual([]);
    }, 600_000);
  }
});
