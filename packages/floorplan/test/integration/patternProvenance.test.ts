// Dok. 131 Stufe 4: Herkunft je Wohnung – Wohnungen aus einem gespeicherten Muster tragen dessen Kennung im DTO,
// eingebaute Muster bleiben verborgen.
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, resultToDTO, type BlockGeometry } from '../../src/host';
import { planPatternFromPlan } from '../../src/host/planPatternRequest';
import { visiblePatternId } from '../../src/host/dto';

// langer Zweispänner: Wohnung 3 (2 Zi um den Kern) greift nach dem Speichern im echten Generator (Messung 18.12.2026)
const LANG: BlockGeometry = { centerline: [{ x: -20, y: 0 }, { x: 20, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 };
const SETTINGS = { state: 'SN' as const, mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 }, effort: 'fast' as const, nVariants: 4 };

describe('Herkunft je Wohnung (Dok. 131 Stufe 4)', () => {
  it('nur eigene und allgemeine Kennungen sind sichtbar', () => {
    expect(visiblePatternId('MU-3-abc')).toBe('MU-3-abc');
    expect(visiblePatternId('PLOTRA-3-abc')).toBe('PLOTRA-3-abc');
    expect(visiblePatternId('KI-2-x')).toBe('KI-2-x');
    expect(visiblePatternId('ZONES:i1')).toBeUndefined();
    expect(visiblePatternId('P-3ZI-DUAL-A')).toBeUndefined();
    expect(visiblePatternId(undefined)).toBeUndefined();
  });

  it('Wohnungen aus einem gespeicherten Muster tragen dessen Kennung', () => {
    const a = blockToGenInput(LANG, SETTINGS);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const v = resultToDTO(generate(a.input), a.frame, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
    expect(v.units.every((u) => u.pattern === undefined)).toBe(true);
    const unit = v.units.find((u) => u.index === 3)!;
    const r = planPatternFromPlan({ after: v, unitIndex: unit.index, label_de: 'Herkunft aus Plan', state: 'SN' } as never);
    expect(r.reproduced).toBe(true);
    const p = r.pattern as { id: string; prior?: number };
    // bevorzugt (kleiner Zuschlag), damit der Generator es nimmt, wo es passt
    const b = blockToGenInput(LANG, { ...SETTINGS, customPatterns: [{ ...p, prior: 0 }] });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const w = resultToDTO(generate(b.input), b.frame, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
    const own = w.units.filter((u) => u.pattern === p.id);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((u) => u.unitType === unit.unitType)).toBe(true);
    expect(w.units.every((u) => u.pattern === undefined || u.pattern === p.id)).toBe(true);
  }, 600_000);
});
