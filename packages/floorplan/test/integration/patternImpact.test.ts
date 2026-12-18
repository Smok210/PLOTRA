// Dok. 131 §18 Vorschlag 2: Wirkung eines Musters vor der Freigabe über die Prüffelder seines Wohnungstyps
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, patternImpact, resultToDTO, type BlockGeometry } from '../../src/host';
import { planPatternFromPlan } from '../../src/host/planPatternRequest';

const RIEGEL: BlockGeometry = { centerline: [{ x: -12.5, y: 0 }, { x: 12.5, y: 0 }], width: 13, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 };

describe('Wirkung eines Musters vor der Freigabe (Dok. 131 §18)', () => {
  it('Planmuster aus dem Riegel: Felder gezählt, Vergleich mit der eingebauten Bibliothek, Zusammenfassung', () => {
    const a = blockToGenInput(RIEGEL, { state: 'SN', mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 }, effort: 'fast', nVariants: 4 });
    if (!a.ok) throw new Error('Eingabe');
    const v = resultToDTO(generate(a.input), a.frame, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
    const r = planPatternFromPlan({ after: v, unitIndex: 1, label_de: 'Wirkung Riegel 1', state: 'SN' } as never);
    expect(r.pattern).toBeTruthy();
    const imp = patternImpact(r.pattern as never, 'SN', { buildings: [0] });
        expect(imp.buildings).toHaveLength(1);
    expect(imp.buildingsUsed).toBeGreaterThan(0);
    expect(imp.fits).toBeLessThanOrEqual(imp.applicable);
    expect(imp.gap + imp.better + imp.worse).toBe(imp.fits);
    expect(imp.summary_de).toMatch(/Prüfgebäuden/);
  }, 600_000);
});
