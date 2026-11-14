import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUDGETS } from '@/core';
import type { SlotContext } from '@/model';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { derivationProblems, makeCertFromLibrary } from '../__tests__/helpers';
import { deriveUnit } from '../index';
import { EK_4ZI_L_A } from './eckL4';

/**
 * EK-4Zi-L-a im großen Eck-L-Feld 12,15 × 9,15 m mit tiefer Podestkerbe 5,63 × 3,25 m (Fall „Leipziger 1“, B0 schiefe Ecke
 * 95,7° und B1 rechtwinklig; Kontexte aus dem Generator mitgeschnitten). Nutzer 14.11.2026: Diele kompakt, Diele + Flur
 * ≤ ~15 % der Wohnfläche. Bisher wurde der Gang zu Bad und Schlafen (Dielenstück + Flur) 2,25–2,5 m tief – ein zweiter Raum
 * statt eines Flurs; die Tiefe hinter der Kerbe geht jetzt an Bad und Abstellraum.
 */
const P = makeProfileView('SN');
const pat = [EK_4ZI_L_A];
const load = (f: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../__tests__/fixtures/${f}`, import.meta.url)), 'utf8')) as SlotContext;
const area = (r: { rects: readonly { x0: number; y0: number; x1: number; y1: number }[] }) => r.rects.reduce((t, q) => t + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);

describe('EK-4Zi-L-a: kompakte Diele im Eck-L-Feld mit tiefer Kerbe', () => {
  for (const f of ['leipziger1-b0-4zi-eckL.ctx.json', 'leipziger1-b1-4zi-eckL.ctx.json']) {
    it(`${f}: Diele + Flur ≤ 15 % der Fläche als gerader Gang`, () => {
      const ctx = load(f);
      const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
      const own = r.derivations.filter((d) => d.patternId.startsWith(EK_4ZI_L_A.id));
      expect(own.length).toBeGreaterThan(0);
      for (const d of own) {
        expect(derivationProblems(d, ctx)).toEqual([]);
        const total = d.rooms.reduce((t, q) => t + area(q), 0);
        const circ = d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').reduce((t, q) => t + area(q), 0);
        expect(circ / total, `${d.patternId}: Diele + Flur ${circ.toFixed(1)} von ${total.toFixed(1)} m²`).toBeLessThanOrEqual(0.15);
        expect(circ, `${d.patternId}: Diele + Flur ${circ.toFixed(1)} m² (Richtwert 12 m²)`).toBeLessThanOrEqual(12.5);
        // Diele und Flur bilden einen geraden Gang in einer Flucht (keine Aufweitung zum Vorraum vor Bad und Schlafen), höchstens 1,8 m breit
        const gang = d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').flatMap((q) => q.rects);
        const sameY = gang.every((q) => q.y0 === gang[0]!.y0 && q.y1 === gang[0]!.y1);
        const sameX = gang.every((q) => q.x0 === gang[0]!.x0 && q.x1 === gang[0]!.x1);
        expect(sameY || sameX, JSON.stringify(gang)).toBe(true);
        for (const q of gang) expect(sameY ? q.y1 - q.y0 : q.x1 - q.x0).toBeLessThanOrEqual(1800);
        // Bad und Abstellraum bleiben je ein Rechteck
        for (const q of d.rooms.filter((x) => x.tag === 'b' || x.tag === 'a')) expect(q.rects).toHaveLength(1);
      }
    });
  }
});
