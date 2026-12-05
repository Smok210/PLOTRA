/**
 * Grundrissbibliothek pro Wohnung (host/unitAlternatives.ts): Alternativen für das Feld einer Wohnung als ganze Geschossvarianten,
 * in denen nur diese Wohnung getauscht ist.
 */
import { describe, expect, it } from 'vitest';
import { blockToGenInput, type BlockGeometry } from './adapter';
import { generate, IDENTITY_FRAME, resultToDTO, unitAlternatives } from './index';

const block: BlockGeometry = { centerline: [{ x: 0, y: 0 }, { x: 36, y: 0 }], width: 12.5, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 };
const sig = (u: { rooms: { type: string; areaM2: number }[] }) => u.rooms.map((r) => `${r.type}:${r.areaM2}`).sort().join('|');

describe('Grundrissalternativen einer Wohnung', () => {
  const a = blockToGenInput(block, { state: 'SN', effort: 'fast' });
  if (!a.ok) throw new Error(a.reason_de);
  const plan = resultToDTO(generate(a.input), IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 5 });
  const v = plan.variants[0]!;

  it('liefert mehrere Anordnungen für dasselbe Feld, die übrigen Wohnungen bleiben', () => {
    const t0 = Date.now();
    const r = unitAlternatives(a.input, { variantKey: v.key, unitIndex: 1 });
    console.log(`Alternativen: ${r.alternatives.length - 1} in ${Date.now() - t0} ms`);
    expect(r.found).toBe(true);
    const [cur, ...alts] = r.alternatives;
    expect(cur!.current).toBe(true);
    expect(sig(cur!.unit)).toBe(sig(v.units[0]!));
    expect(alts.length).toBeGreaterThanOrEqual(2);
    for (const x of alts) {
      expect(x.current).toBe(false);
      const w = x.variant!;
      expect(w.units).toHaveLength(v.units.length);
      expect(w.units[0]!.polygon).toEqual(v.units[0]!.polygon);
      expect(sig(w.units[0]!)).not.toBe(sig(v.units[0]!));
      // nur die gewählte Wohnung ändert sich
      for (let i = 1; i < v.units.length; i++) expect(sig(w.units[i]!), `Wohnung ${i + 1}`).toBe(sig(v.units[i]!));
      expect(w.key).not.toBe(v.key);
      expect(x.unit).toEqual(w.units[0]);
    }
    // jede Anordnung nur einmal
    expect(new Set(r.alternatives.map((x) => sig(x.unit))).size).toBe(r.alternatives.length);
  }, 300_000);

  it('übernommene Anordnung einer Wohnung bleibt in den Alternativen der nächsten', () => {
    const r1 = unitAlternatives(a.input, { variantKey: v.key, unitIndex: 1 });
    const pick = r1.alternatives[1]!;
    const last = v.units.length;
    const r2 = unitAlternatives(a.input, { variantKey: v.key, unitIndex: last, swaps: [{ unitIndex: 1, id: pick.id }] });
    expect(r2.found).toBe(true);
    const [cur, ...alts] = r2.alternatives;
    expect(cur!.current).toBe(true);
    expect(sig(cur!.variant!.units[0]!)).toBe(sig(pick.unit));
    expect(sig(cur!.unit)).toBe(sig(v.units[last - 1]!));
    expect(alts.length).toBeGreaterThan(0);
    for (const x of alts) {
      expect(sig(x.variant!.units[0]!)).toBe(sig(pick.unit));
      expect(sig(x.unit)).not.toBe(sig(v.units[last - 1]!));
    }
    // unbekannte Kennung: Hinweis statt falscher Variante
    const r3 = unitAlternatives(a.input, { variantKey: v.key, unitIndex: last, swaps: [{ unitIndex: 1, id: 'gibt-es-nicht' }] });
    expect(r3.alternatives).toEqual([]);
    expect(r3.reason_de).toMatch(/neu berechnen/);
  }, 300_000);

  it('unbekannte Variante: keine Alternativen, mit Hinweis', () => {
    const r = unitAlternatives(a.input, { variantKey: 'gibt-es-nicht', unitIndex: 1 });
    expect(r.found).toBe(false);
    expect(r.alternatives).toEqual([]);
    expect(r.reason_de).toMatch(/neu berechnen/);
  }, 300_000);
});
