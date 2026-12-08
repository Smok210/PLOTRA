import { describe, expect, it } from 'vitest';
import { BUDGETS } from '@/core';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { ctxZ2, derivationProblems, makeCertFromLibrary, makeCtx } from '../__tests__/helpers';
import { deriveUnit } from '../index';
import { LIBRARY } from './index';
import { Z2_2ZI_STREIFEN_TIEF_A } from './tiefeFelder';

/**
 * Prüfstand Ecksituationen 12.11.2026 (Gruppe d): 2-Zi-Streifen von 4,2–5,6 m Breite bei 12,8–13,3 m Tiefe (Gebäudetiefe
 * 13,5–14 m) – kein anderes Muster passt (Wohnen | Kochen/Essen nebeneinander braucht ≥ 5,75 m). Die Referenzkontexte
 * von derive.test.ts haben keinen so schmalen Streifen; die Ableitbarkeit wird hier an den Streifen der Engine-Teilung belegt.
 */
const P = makeProfileView('SN');
const pat = [Z2_2ZI_STREIFEN_TIEF_A];

/** Streifen W × D: Fassade vorn (S) und hinten (N), Brandwand W, Kernseite E mit Eingang im hinteren oder vorderen Teil. */
const strip = (W: number, D: number, entry: { lo: number; hi: number }, shaftY0: number) =>
  makeCtx({
    W, D, unitType: '2Zi', mode: 'standard',
    facades: [{ side: 'S' }, { side: 'N' }],
    entry: { side: 'E', ...entry },
    party: [{ side: 'W', lo: 0, hi: D }],
    core: [{ side: 'E', lo: entry.hi, hi: D }],
    shafts: [{ x0: W - 250, y0: shaftY0, x1: W, y1: shaftY0 + 1250 }],
  });

describe('Z2-2Zi-STREIFEN_TIEF-a (tiefer 2-Zi-Streifen)', () => {
  it('ist Teil der Standardbibliothek, ohne Küchenvarianten', () => {
    expect(LIBRARY.map((p) => p.id)).toContain(Z2_2ZI_STREIFEN_TIEF_A.id);
    // Varianten der Variantenfabrik (-V…) sind andere Raumanordnungen, keine Küchenvarianten
    expect(LIBRARY.some((p) => p.id.startsWith(`${Z2_2ZI_STREIFEN_TIEF_A.id}-`) && !p.id.startsWith(`${Z2_2ZI_STREIFEN_TIEF_A.id}-V`))).toBe(false);
  });
  for (const [name, ctx] of [
    ['4,53 × 12,80 m, Eingang hinten', strip(4525, 12800, { lo: 6775, hi: 12650 }, 5275)],
    ['4,28 × 13,30 m, Eingang hinten', strip(4275, 13300, { lo: 7275, hi: 13150 }, 5775)],
    ['4,53 × 12,80 m, Eingang vorn', strip(4525, 12800, { lo: 150, hi: 6025 }, 6275)],
    ['4,28 × 13,30 m, Eingang vorn', strip(4275, 13300, { lo: 150, hi: 6025 }, 6275)],
  ] as const) {
    it(`leitet ${name} ab (Türen, Schacht, Raumgrößen)`, () => {
      const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
      const own = r.derivations.filter((d) => d.patternId === Z2_2ZI_STREIFEN_TIEF_A.id);
      expect(own.length, name).toBeGreaterThan(0);
      for (const d of own) expect(derivationProblems(d, ctx)).toEqual([]);
    });
  }
  it('gilt nur für schmale tiefe Streifen: im 7,5 × 12,3 m-Zweispänner-Feld nicht angewendet', () => {
    const ctx = ctxZ2('2Zi', 7500);
    const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
    expect(r.derivations.filter((d) => d.patternId === Z2_2ZI_STREIFEN_TIEF_A.id)).toHaveLength(0);
  });
});
