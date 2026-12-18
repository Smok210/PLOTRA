import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUDGETS } from '@/core';
import type { SlotContext } from '@/model';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { derivationProblems, makeCertFromLibrary } from '../__tests__/helpers';
import { deriveUnit } from '../index';
import { EK_3ZI_L_INNEN_A } from './eckL';

/**
 * EK-3Zi-L_INNEN-a im L-Feld um die Kernecke (Neustadt Abschnitt 5 oben, Regelgeschoss, 8,15 × 12,475 m mit Kerbe 2,25 × 5,95 m;
 * Kontext aus dem Generator mitgeschnitten). Nutzer 18.12.2026: „Eingangstür an die rechte Wand, Wohnküche über gesamte Tiefe und
 * Flurende nicht bis zur Fassade führen.“ „Verkehrsfläche immer so gering wie möglich, Wohnküche immer so groß wie möglich.“
 * Vorher: PH-3Zi-ECK-a mit 23,8 m² Diele am Kern entlang bis zur Fassade.
 */
const P = makeProfileView('SN');
const pat = [EK_3ZI_L_INNEN_A];
const ctx = JSON.parse(readFileSync(fileURLToPath(new URL('../__tests__/fixtures/neustadt-a5-3zi-eckL-innen.ctx.json', import.meta.url)), 'utf8')) as SlotContext;
type R = { x0: number; y0: number; x1: number; y1: number };
const area = (r: { rects: readonly R[] }) => r.rects.reduce((t, q) => t + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);
const touches = (a: R, b: R) => (a.x1 === b.x0 || a.x0 === b.x1 ? Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) : a.y1 === b.y0 || a.y0 === b.y1 ? Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) : 0) > 0;

describe('EK-3Zi-L_INNEN-a: Eingang an der Innenecke, Wohnküche über die ganze Tiefe', () => {
  it('kurze Diele ohne Fassade, Wohnküche von der Fassade bis an den Kern', () => {
    const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
    const own = r.derivations.filter((d) => d.patternId.startsWith(EK_3ZI_L_INNEN_A.id));
    expect(own.length).toBeGreaterThan(0);
    const box = ctx.box;
    const v = ctx.voids[0]!;
    // Fassaden des Felds: W (x = 0) und N (y = box.y1)
    const onFacade = (q: R) => q.x0 === box.x0 || q.y1 === box.y1;
    for (const d of own) {
      expect(derivationProblems(d, ctx)).toEqual([]);
      const total = d.rooms.reduce((t, q) => t + area(q), 0);
      const diele = d.rooms.filter((q) => q.type === 'DIELE' || q.type === 'FLUR');
      const circ = diele.reduce((t, q) => t + area(q), 0);
      expect(circ, `${d.patternId}: Diele ${circ.toFixed(1)} m² (Achsmaß)`).toBeLessThanOrEqual(12.5);
      expect(circ / total, `${d.patternId}: Diele ${circ.toFixed(1)} von ${total.toFixed(1)} m²`).toBeLessThanOrEqual(0.15);
      // Flure nie bis zur Fassade
      for (const q of diele.flatMap((x) => x.rects)) expect(onFacade(q), `Diele an der Fassade ${JSON.stringify(q)}`).toBe(false);
      // die Diele liegt am Eingang (Kernwand an der Innenecke)
      expect(diele.some((x) => x.rects.some((q) => q.y0 === v.y1 && q.x1 > ctx.entry.interval.lo && q.x0 < ctx.entry.interval.hi))).toBe(true);
      // Wohnküche (bzw. Wohnen/Essen + Küche) über die ganze Tiefe: von der Fassade bis an den Kern
      const living = d.rooms.filter((q) => q.type === 'WOHNKUECHE' || q.type === 'WOHNEN' || q.type === 'KUECHE').flatMap((q) => q.rects);
      expect(living.some(onFacade)).toBe(true);
      expect(living.some((q) => touches(q, v)), JSON.stringify(living)).toBe(true);
    }
  });
});
