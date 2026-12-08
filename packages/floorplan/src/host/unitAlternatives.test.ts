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
  /**
   * Wohnung (1-basiert) mit echten Alternativen: Alternativen sind nur andere Raumanordnungen, keine verschobenen Trennwände
   * (Nutzer 05.12.2026) – im schmalen 2-Zi-Feld der ersten Wohnung gibt es keine.
   */
  let withAlts: { unitIndex: number; r: ReturnType<typeof unitAlternatives> } | null = null;
  const unitWithAlts = () => {
    for (let i = 1; !withAlts && i <= v.units.length; i++) {
      const r = unitAlternatives(a.input, { variantKey: v.key, unitIndex: i });
      if (r.alternatives.length > 1) withAlts = { unitIndex: i, r };
    }
    if (!withAlts) throw new Error('keine Wohnung mit Alternativen');
    return withAlts;
  };

  it('liefert andere Raumanordnungen für dasselbe Feld (keine bloß verschobenen Wände), die übrigen Wohnungen bleiben', () => {
    const { unitIndex: n, r } = unitWithAlts();
    const k = n - 1;
    console.log(`Alternativen: ${r.alternatives.length - 1} für Wohnung ${n}`);
    expect(r.found).toBe(true);
    const [cur, ...alts] = r.alternatives;
    expect(cur!.current).toBe(true);
    expect(sig(cur!.unit)).toBe(sig(v.units[k]!));
    expect(alts.length).toBeGreaterThanOrEqual(1);
    for (const x of alts) {
      expect(x.current).toBe(false);
      const w = x.variant!;
      expect(w.units).toHaveLength(v.units.length);
      expect(w.units[k]!.polygon).toEqual(v.units[k]!.polygon);
      expect(sig(w.units[k]!)).not.toBe(sig(v.units[k]!));
      // nur die gewählte Wohnung ändert sich
      for (let i = 0; i < v.units.length; i++) if (i !== k) expect(sig(w.units[i]!), `Wohnung ${i + 1}`).toBe(sig(v.units[i]!));
      expect(w.key).not.toBe(v.key);
      expect(x.unit).toEqual(w.units[k]);
    }
    // jede Anordnung nur einmal
    expect(new Set(r.alternatives.map((x) => sig(x.unit))).size).toBe(r.alternatives.length);
  }, 300_000);

  it('bietet generierte Grundrisse der Standardbibliothek an (Variantenfabrik, Zonenbaukasten), die die Planung selbst nicht nimmt', () => {
    const gen = (id: string) => id.startsWith('ZB-') || /-V[rs]/.test(id);
    const all = v.units.flatMap((_, i) => unitAlternatives(a.input, { variantKey: v.key, unitIndex: i + 1 }).alternatives);
    // die automatische Planung bleibt bei Handmustern und Zonen-Suche (die gewählte Anordnung jeder Wohnung)
    for (const x of all.filter((y) => y.current)) expect(gen(x.patternId), x.patternId).toBe(false);
    const offered = all.filter((x) => gen(x.patternId));
    console.log(`generierte Alternativen: ${offered.map((x) => x.patternId).join(', ')}`);
    expect(offered.length).toBeGreaterThan(0);
  }, 600_000);

  it('übernommene Anordnung einer Wohnung bleibt in den Alternativen der nächsten', () => {
    const { unitIndex: n, r: r1 } = unitWithAlts();
    const pick = r1.alternatives[1]!;
    // die nächste Wohnung: wieder dieselbe (die übernommene ist jetzt die gewählte, die bisherige eine Alternative)
    const r2 = unitAlternatives(a.input, { variantKey: v.key, unitIndex: n, swaps: [{ unitIndex: n, id: pick.id }] });
    expect(r2.found).toBe(true);
    const [cur, ...alts] = r2.alternatives;
    expect(cur!.current).toBe(true);
    expect(sig(cur!.unit)).toBe(sig(pick.unit));
    expect(sig(cur!.variant!.units[n - 1]!)).toBe(sig(pick.unit));
    expect(alts.length).toBeGreaterThan(0);
    for (const x of alts) expect(sig(x.unit)).not.toBe(sig(pick.unit));
    // eine andere Wohnung behält die übernommene Anordnung in jeder ihrer Alternativen
    const other = n === 1 ? v.units.length : 1;
    const r4 = unitAlternatives(a.input, { variantKey: v.key, unitIndex: other, swaps: [{ unitIndex: n, id: pick.id }] });
    expect(r4.found).toBe(true);
    expect(sig(r4.alternatives[0]!.variant!.units[n - 1]!)).toBe(sig(pick.unit));
    for (const x of r4.alternatives.slice(1)) expect(sig(x.variant!.units[n - 1]!)).toBe(sig(pick.unit));
    // unbekannte Kennung: Hinweis statt falscher Variante
    const last = v.units.length;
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
