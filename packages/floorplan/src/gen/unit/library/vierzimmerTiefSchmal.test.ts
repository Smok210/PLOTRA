import { describe, expect, it } from 'vitest';
import { BUDGETS } from '@/core';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { derivationProblems, makeCertFromLibrary, makeCtx } from '../__tests__/helpers';
import { deriveUnit } from '../index';
import { LIBRARY } from './index';
import { Z2_4ZI_TIEF_SCHMAL_A } from './vierzimmerTiefSchmal';

/**
 * Prüfstand Ecksituationen 13.11.2026 (gerade Abschnitte, Blockrand mit 14 m Gebäudetiefe): 4-Zi-Felder von 6,9–7,6 m Breite
 * und 12,5–13,6 m Tiefe zwischen Fassade vorn und hinten, Seiteneingang am Podest des Treppenkerns. Die Kontexte
 * geben die Felder der Engine-Teilung wieder (Rahmen: Tiefe in x, Breite in y, Eingang, Kern und Nachbarwohnung an der
 * Wand S, die gegenüberliegende Wand blind). Z2-4Zi-MITTELZONE-a gilt nur für 12,0–12,5 m Tiefe.
 */
const P = makeProfileView('SN');
const pat = [Z2_4ZI_TIEF_SCHMAL_A];

/** Feld D (Tiefe) × W (Breite); Eingang `[lo, hi]` an der Wand S, Kern dahinter, Nachbarwohnung davor, Schacht am Nachbarn. */
const axes = (len: number, first: number) => Array.from({ length: Math.ceil((len - first) / 1250) }, (_, i) => first + i * 1250);
const field = (D: number, W: number, entry: [number, number], shaftX0: number, daySide: 'W' | 'E' = 'W') => {
  const base = makeCtx({
    W: D, D: W, unitType: '4Zi', mode: 'standard', typology: 'Zweispaenner',
    facades: [{ side: 'W' }, { side: 'E' }, { side: 'N', tags: ['noWindows'] }],
    entry: { side: 'S', lo: entry[0], hi: entry[1] },
    party: [{ side: 'S', lo: 0, hi: entry[0] }],
    core: [{ side: 'S', lo: entry[1], hi: D }],
    shafts: [{ x0: shaftX0, y0: 0, x1: shaftX0 + 1250, y1: 250 }],
    daySide,
    nightSide: daySide === 'W' ? 'E' : 'W',
  });
  return {
    ...base,
    // der Schacht liegt in der Wand des Nachbarn (Marke SHAFT, keine Kerbe im Feld)
    voids: [],
    labels: base.labels.filter((l) => l.kind !== 'VOID'),
    // Fensterachsen der Fassaden wie im Kontext der Teilung (Raster 1,25 m)
    facadeAxisGrid: [{ side: 'W' as const, positions: axes(W, 0) }, { side: 'N' as const, positions: axes(D, 900) }, { side: 'E' as const, positions: axes(W, 0) }],
  };
};

describe('Z2-4Zi-TIEF_SCHMAL-a (4 Zi im tiefen, schmalen Feld)', () => {
  it('ist Teil der Standardbibliothek', () => {
    expect(LIBRARY.map((p) => p.id)).toContain(Z2_4ZI_TIEF_SCHMAL_A.id);
  });
  for (const [name, ctx] of [
    ['7,03 × 13,30 m, Eingang mitten, Schacht hinter dem Kern', field(13300, 7025, [4000, 5750], 9150)],
    ['7,03 × 13,30 m, Eingang hinten, Schacht weit vor dem Eingang', field(13300, 7025, [7550, 9300], 3025)],
    ['7,03 × 13,30 m, Eingang hinten, Tagseite gespiegelt', field(13300, 7025, [7550, 9300], 2900, 'E')],
    ['6,90 × 13,30 m, Eingang hinten, Schacht neben dem Eingang', field(13300, 6900, [7300, 9300], 5775)],
    ['7,15 × 13,05 m, Eingang mitten', field(13050, 7150, [4000, 5750], 9150)],
    ['7,40 × 12,80 m, Eingang hinten', field(12800, 7400, [7050, 8800], 2900)],
    ['7,60 × 12,50 m, Eingang mitten', field(12500, 7600, [3750, 5500], 8900)],
    ['6,90 × 13,55 m, Eingang hinten', field(13550, 6900, [7800, 9550], 3000)],
  ] as const) {
    it(`leitet ${name} ab (Türen, Schacht, Raumgrößen, Fenster)`, () => {
      const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
      const own = r.derivations.filter((d) => d.patternId === Z2_4ZI_TIEF_SCHMAL_A.id);
      expect(own.length, name).toBeGreaterThan(0);
      for (const d of own) {
        expect(derivationProblems(d, ctx)).toEqual([]);
        expect(d.rooms.map((q) => q.tag).sort()).toEqual(['a', 'b', 'd', 'fl', 'k+e+w', 's', 'wc', 'z1', 'z2']);
      }
    });
  }
  it('gilt nur für das tiefe, schmale Feld: nicht im 7,5 × 12,3 m-Feld (Tiefe < 12,5 m) und nicht im 9 m breiten Feld', () => {
    for (const ctx of [field(12300, 7500, [3750, 5500], 8900), field(13300, 9000, [4000, 5750], 9150), field(13300, 6300, [4000, 5750], 9150)]) {
      const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
      expect(r.derivations.filter((d) => d.patternId === Z2_4ZI_TIEF_SCHMAL_A.id)).toHaveLength(0);
    }
  });
});
