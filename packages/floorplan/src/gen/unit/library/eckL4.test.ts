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
 * 95,7° und B1 rechtwinklig; Kontexte aus dem Generator mitgeschnitten) und im Regelfall mit flacher Kerbe 2,25 m (Feld
 * 12,15 × 8,15 m, aus B1 abgeleitet; so in den meisten Eck-Matrix-Fällen) und 2,5 m. Nutzer 14.11.2026: Diele kompakt,
 * Diele + Flur ≤ ~15 % der Wohnfläche, Gang in einer Flucht, Bad und Abstellraum rechteckig und – wo es Bad und Schlafen
 * zulassen – bündig an der Kernwand; bei flacher Kerbe darf die Nassspalte (höchstens 3,3 m) vor die Kernwand rücken.
 */
const P = makeProfileView('SN');
const pat = [EK_4ZI_L_A];
const load = (f: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../__tests__/fixtures/${f}`, import.meta.url)), 'utf8')) as SlotContext;
type R = { x0: number; y0: number; x1: number; y1: number };
const area = (r: { rects: readonly R[] }) => r.rects.reduce((t, q) => t + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);

/** Feld B1 mit um `dy` mm flacherer Kerbe und Tiefe (alles hinter der Kerbe rückt um dy nach vorn) */
function shallower(ctx: SlotContext, dy: number): SlotContext {
  const c = structuredClone(ctx) as SlotContext & { labels: { side: string | null; kind: string; interval: { lo: number; hi: number }; rect?: R }[]; facadeAxisGrid?: { side: string; positions: number[] }[] };
  const notch = c.voids[0]!.y1;
  const sh = (y: number) => (y >= notch ? y - dy : y);
  c.box = { ...c.box, y1: c.box.y1 - dy };
  c.voids = c.voids.map((v) => ({ ...v, y1: v.y1 - dy }));
  for (const l of c.labels) {
    if (l.side === 'E' || l.side === 'W') l.interval = { lo: sh(l.interval.lo), hi: sh(l.interval.hi) };
    if (l.rect) l.rect = { ...l.rect, y0: sh(l.rect.y0), y1: sh(l.rect.y1) };
  }
  for (const g of c.facadeAxisGrid ?? []) if (g.side === 'E' || g.side === 'W') g.positions = g.positions.filter((p) => p <= c.box.y1 - 250);
  return c;
}

/** [Name, Kontext, bündig, breites Bad (Qualitätsziel D3)] */
const cases: [string, () => SlotContext, boolean, boolean][] = [
  ['Leipziger 1 B0 (Kerbe 3,25 m)', () => load('leipziger1-b0-4zi-eckL.ctx.json'), true, true],
  ['Leipziger 1 B1 (Kerbe 3,25 m)', () => load('leipziger1-b1-4zi-eckL.ctx.json'), true, true],
  // Eck-Matrix a-O-90-70x70/g0b3 (Prüfung 15.11.2026): Kerbe 5,375 × 3,25 m, Kerbkante abseits des Rasters – vorher gewann
  // das schmale Rückfallbad 1,625 × 3,25 m neben einem Abstellraum von 1,53 m
  ['Eck-Matrix a-O-90-70x70 (Kerbe 5,375 × 3,25 m)', () => load('eckmatrix-a-O-90-70x70-g0b3-4zi-eckL.ctx.json'), true, true],
  ['Kerbe 2,5 m, Tiefe 8,4 m', () => shallower(load('leipziger1-b1-4zi-eckL.ctx.json'), 750), true, false],
  ['Regelfall Kerbe 2,25 m, Tiefe 8,15 m', () => shallower(load('leipziger1-b1-4zi-eckL.ctx.json'), 1000), false, false],
];

describe('EK-4Zi-L-a: kompakte Diele im Eck-L-Feld', () => {
  for (const [name, mk, flush, wide] of cases) {
    it(`${name}: Diele + Flur ≤ 15 % als gerader Gang, Bad und Abstellraum rechteckig${flush ? ' und bündig an der Kernwand' : ', Nassspalte höchstens 3,3 m tief'}`, () => {
      const ctx = mk();
      const r = deriveUnit(ctx, pat, makeCertFromLibrary(pat), P, BUDGETS.normal);
      const own = r.derivations.filter((d) => d.patternId.startsWith(EK_4ZI_L_A.id));
      expect(own.length).toBeGreaterThan(0);
      // Kerbe hinten (y0 = 0), Fassade der Zimmer vorn (y1): quer zum Gang zählt y
      const v = ctx.voids[0]!;
      expect(v.y0).toBe(0);
      for (const [i, d] of own.entries()) {
        expect(derivationProblems(d, ctx)).toEqual([]);
        const total = d.rooms.reduce((t, q) => t + area(q), 0);
        const circ = d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').reduce((t, q) => t + area(q), 0);
        // beste Ableitung ≤ 15 %; Alternativen der Nassspalten-Variante bis 15,5 % (Richtwert „~15 %“, 125-mm-Raster)
        expect(circ / total, `${d.patternId}: Diele + Flur ${circ.toFixed(1)} von ${total.toFixed(1)} m²`).toBeLessThanOrEqual(flush || i === 0 ? 0.15 : 0.155);
        expect(circ, `${d.patternId}: Diele + Flur ${circ.toFixed(1)} m² (Richtwert 12 m²)`).toBeLessThanOrEqual(flush || i === 0 ? 12.5 : 13.0);
        // Diele und Flur: ein gerader Gang, die Wand zu den Aufenthaltsräumen läuft durch; über der Kerbe höchstens 2,0 m, sonst 1,8 m breit
        const gang = d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').flatMap((q) => q.rects);
        expect(new Set(gang.map((q) => q.y1)).size, JSON.stringify(gang)).toBe(1);
        for (const q of gang) expect(q.y1 - q.y0, JSON.stringify(q)).toBeLessThanOrEqual(q.y0 === v.y1 && q.x0 >= v.x0 - 1 ? 2000 : 1800);
        const wet = d.rooms.filter((x) => x.tag === 'b' || x.tag === 'a');
        for (const q of wet) {
          expect(q.rects).toHaveLength(1);
          const b = q.rects[0]!;
          expect(b.y1 - b.y0, `${q.tag} ${JSON.stringify(b)}`).toBeLessThanOrEqual(3400);
          // bündig: so tief wie die Kerbe, der Gang in einer Flucht (kein Versprung zwischen Diele und Flur)
          if (flush) expect([b.y0, b.y1], `${q.tag} ${JSON.stringify(b)} / Kerbe ${JSON.stringify(v)}`).toEqual([v.y0, v.y1]);
          // Bad (Prüfung 15.11.2026: „Schlauchbad“ 1,625 × 3,25 m in B0/B1, genau 1 : 2 – der Feinschliff verkleinerte das Bad
          // auf die Zielfläche): bei tiefer Kerbe Achsmaß 1,875 m fest, netto ≈ 1,78 m ≥ Qualitätsziel 1,70 m (D3, Wanne quer),
          // Seitenverhältnis ≤ 1 : 1,75; sonst (Rückfall, flache Kerbe) mindestens 1,625 m (netto ≥ 1,50 m) und ≤ 1 : 2
          if (q.tag === 'b') {
            const lo = Math.min(b.x1 - b.x0, b.y1 - b.y0);
            expect(lo, `Bad ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(wide ? 1875 : 1625);
            expect(Math.max(b.x1 - b.x0, b.y1 - b.y0) / lo, `Bad ${JSON.stringify(b)}`).toBeLessThanOrEqual(wide ? 1.75 : 2.0);
          }
          // Abstellraum: begehbar (Achsmaß ≥ 1,25 m bei tiefer Kerbe), höchstens 1 : 3 (B2-ASPECT)
          if (q.tag === 'a') {
            const lo = Math.min(b.x1 - b.x0, b.y1 - b.y0);
            if (wide) expect(lo, `Abstellraum ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(1250);
            // kompakt: die Mehrlänge geht ins Bad (bis 2,125 m), nicht in einen langen Abstellraum
            if (wide) expect(lo, `Abstellraum ${JSON.stringify(b)}`).toBeLessThanOrEqual(1375);
            expect(Math.max(b.x1 - b.x0, b.y1 - b.y0) / lo, `Abstellraum ${JSON.stringify(b)}`).toBeLessThanOrEqual(3.0);
          }
        }
        if (flush) expect(new Set(gang.map((q) => q.y0)).size, JSON.stringify(gang)).toBe(1);
      }
    });
  }
});
