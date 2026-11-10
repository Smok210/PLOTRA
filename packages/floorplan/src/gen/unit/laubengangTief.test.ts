import { describe, expect, it } from 'vitest';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import type { UnitTypeKey } from '@/model';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { deriveUnit, WOHNFLUR_LIBRARY } from './index';
import { makeCtx } from './__tests__/helpers';

/**
 * RFC 023 § 6a (Nutzer 05.11.2026): Laubengang tief – 2 Zi mit breitem Bad am kurzen Nachtflur und Diele nur zur
 * Wohnküche (LG-2Zi-TIEF-c), 3 Zi in derselben Spaltenlogik (LG-3Zi-TIEF-a). Geprüft auf einem 12,5 m tiefen Feld
 * mit Galerie an N (Wohnküche als Verteiler: graph/check dieleOnlyToWohnkueche).
 */
const P = makeProfileView('SN');
const LIB = WOHNFLUR_LIBRARY.filter((p) => p.id.startsWith('LG-') && p.id.includes('TIEF') && !p.id.includes('ENDE'));
const CERT = certifyLibrary(LIB, makeRulesJson(), P, { templateVariants: 'vorlagen' });

function derive(t: UnitTypeKey, W: number, D = 12500) {
  const ctx = makeCtx({
    W, D, unitType: t, typology: 'Laubengang', kind: 'dual',
    facades: [{ side: 'S' }, { side: 'N', tags: ['gallery'] }],
    entry: { side: 'N', lo: 0, hi: W },
    party: [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: D }],
  });
  const band: [number, number] = t === '2Zi' ? [55, 70] : t === '3Zi' ? [75, 92] : [90, 112];
  return deriveUnit({ ...ctx, targetArea: t === '2Zi' ? 64 : t === '3Zi' ? 85 : 105, areaBand: band }, LIB, CERT, P, BUDGETS.normal, resolveProjectOptions({}));
}

describe('RFC 023 § 6a – Laubengang tief 2 Zi / 3 Zi', () => {
  it('beide Muster sind zertifiziert (Wohnküche als Verteiler)', () => {
    expect(CERT.errors).toEqual([]);
  });

  for (const [t, W, id] of [['2Zi', 6625, 'LG-2Zi-TIEF-c'], ['3Zi', 9125, 'LG-3Zi-TIEF-a']] as const) {
    it(`${t}: ${id} leitet ab, Diele nur zu Essen/Wohnen, Bad am Nachtflur`, () => {
      const r = derive(t, W);
      const d = r.derivations.find((x) => x.patternId === id);
      expect(d, `${id} abgeleitet`).toBeDefined();
      const rel = (tag: string) => d!.intents.filter((x) => x.kind !== 'entrance' && x.kind !== 'adjShaft' && (x.a === tag || x.b === tag)).map((x) => (x.a === tag ? x.b : x.a)).sort();
      expect(rel('d'), 'Diele nur zu Essen/Wohnen').toEqual(['e+w']);
      expect(rel('b'), 'Bad vom Nachtflur').toEqual(['fl']);
      // Diele and Essen/Wohnen share a wall long enough for the door (≥ 1,0 m)
      const rd = d!.rooms.find((x) => x.tag === 'd')!.rects[0]!;
      const rw = d!.rooms.find((x) => x.tag === 'e+w')!.rects[0]!;
      const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
      const shared = Math.max(
        rd.x1 === rw.x0 || rw.x1 === rd.x0 ? ov(rd.y0, rd.y1, rw.y0, rw.y1) : 0,
        rd.y1 === rw.y0 || rw.y1 === rd.y0 ? ov(rd.x0, rd.x1, rw.x0, rw.x1) : 0,
      );
      expect(shared).toBeGreaterThanOrEqual(1000);
    });
  }

  // Nutzer 06.11.2026: 4 Zi in der Mitte – Zimmerspalte der Endwohnung nach unten verschoben (Zimmer am Garten an der
  // Fassade, Flur mit WC), Zimmer am Gang hinter der Aussparung des Laubengangs (RFC 023 R7)
  it('4Zi: LG-4Zi-TIEF-MITTE-a leitet ab, Zimmer am Gang und am Garten, WC am Giebelflur', () => {
    const W = 9750;
    const D = 12500;
    const r = derive('4Zi', W, D);
    const d = r.derivations.find((x) => x.patternId === 'LG-4Zi-TIEF-MITTE-a');
    expect(d, 'LG-4Zi-TIEF-MITTE-a abgeleitet').toBeDefined();
    const box = (tag: string) => d!.rooms.find((x) => x.tag === tag)!.rects[0]!;
    const ys = d!.rooms.flatMap((x) => x.rects.flatMap((q) => [q.y0, q.y1]));
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    expect(box('z1').y1, 'Zimmer am Gang').toBe(y1);
    expect(box('z2').y0, 'Zimmer an der Gartenfassade').toBe(y0);
    const rel = (tag: string) => d!.intents.filter((x) => x.kind === 'door' && (x.a === tag || x.b === tag)).map((x) => (x.a === tag ? x.b : x.a)).sort();
    expect(rel('fl2')).toEqual(['e+w', 'wc', 'z1', 'z2']);
  });
});
