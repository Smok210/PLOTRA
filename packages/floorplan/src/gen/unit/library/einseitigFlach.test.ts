import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import type { SlotContext, UnitDerivation } from '@/model';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { derivationProblems, makeCertFromLibrary } from '../__tests__/helpers';
import { activeLibrary, deriveUnit } from '../index';
import { Z3_3ZI_FLACH_D, Z3_3ZI_FLACH_E, Z3_3ZI_FLACH_E_KG, Z3_3ZI_FLACH_E_KN } from './einseitigFlach';

/**
 * Kompakte Dielen im flachen einseitigen 3-Zi-Feld (Nutzer 15.11.2026: „keine 20-m²-Dielen“, Richtwert Diele + Flur ≤ 12 m²
 * bzw. ≤ 15 % der Wohnfläche, Zimmer am Ende des Flurs statt langer Gänge). Kontexte aus dem Generator mitgeschnitten
 * (Leipziger 1, Stand 6ee38fa): B0 Feld 12,525 × 6,525 m (Eingang 0–3,5 m, Schacht im Rückstreifen), B1 13,275 × 6,525 m
 * (Eingang am anderen Ende, gespiegelt). Vorher gewann Z3-3Zi-FLACH-d mit einem 2,0–2,125 m tiefen Rückstreifen über die
 * ganze Wohnteilbreite: Diele + Flur 13,5–14,6 m² (Render 14,1/15,2 m²).
 */
const P = makeProfileView('SN');
const opts = resolveProjectOptions(undefined);
const load = (f: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../__tests__/fixtures/${f}`, import.meta.url)), 'utf8')) as SlotContext;
type R = { x0: number; y0: number; x1: number; y1: number };
const area = (rs: readonly R[]) => rs.reduce((t, q) => t + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);
const circOf = (d: UnitDerivation) => area(d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').flatMap((q) => q.rects));
const totalOf = (d: UnitDerivation) => area(d.rooms.flatMap((q) => q.rects));
const best = (ds: readonly UnitDerivation[]) => [...ds].sort((a, b) => a.cost - b.cost)[0];

const FIELDS: [string, string][] = [
  ['Leipziger 1 B0 (12,525 × 6,525 m, Schacht im Rückstreifen)', 'leipziger1-b0-3zi-flach.ctx.json'],
  ['Leipziger 1 B1 (13,275 × 6,525 m, gespiegelt)', 'leipziger1-b1-3zi-flach.ctx.json'],
];
const E_FAMILY = [Z3_3ZI_FLACH_E, Z3_3ZI_FLACH_E_KG, Z3_3ZI_FLACH_E_KN];

describe('Z3-3Zi-FLACH-e: kompakter Gang im flachen einseitigen 3-Zi-Feld', () => {
  for (const [name, file] of FIELDS) {
    it(`${name}: Diele + Flur ≤ 12 m² und ≤ 15 %, Gang 1,625 m, Bad in eigener Spalte, Schlafen am Gangende`, () => {
      const ctx = load(file);
      const r = deriveUnit(ctx, E_FAMILY, makeCertFromLibrary(E_FAMILY), P, BUDGETS.normal);
      expect(r.derivations.length).toBeGreaterThan(0);
      for (const d of r.derivations) {
        expect(derivationProblems(d, ctx)).toEqual([]);
        const circ = circOf(d);
        expect(circ, `${d.patternId}: Diele + Flur ${circ.toFixed(2)} m²`).toBeLessThanOrEqual(12);
        expect(circ / totalOf(d), `${d.patternId}: Anteil Diele + Flur`).toBeLessThanOrEqual(0.15);
        // ein gerader Gang an der Rückwand (y0 = 0 im kanonischen Rahmen), höchstens 1,75 m tief
        const gang = d.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').flatMap((q) => q.rects);
        expect(new Set(gang.map((q) => q.y0)).size).toBe(1);
        expect(new Set(gang.map((q) => q.y1)).size).toBe(1);
        for (const q of gang) expect(q.y1 - q.y0, JSON.stringify(q)).toBeLessThanOrEqual(1750);
        // Bad und Abstellraum rechteckig; das Bad tiefer als der Gang (eigene Spalte), Bad ≥ 1,75 m Achsmaß breit
        const bad = d.rooms.find((q) => q.tag === 'b')!;
        const ab = d.rooms.find((q) => q.tag === 'a')!;
        expect(bad.rects).toHaveLength(1);
        expect(ab.rects).toHaveLength(1);
        const b = bad.rects[0]!;
        expect(b.y1 - b.y0).toBeGreaterThan(gang[0]!.y1 - gang[0]!.y0);
        expect(Math.min(b.x1 - b.x0, b.y1 - b.y0)).toBeGreaterThanOrEqual(1750);
        // Schlafen über die ganze Tiefe am Gangende: der Gang endet an seiner Wand
        const sl = d.rooms.find((q) => q.tag === 's')!;
        expect(sl.rects).toHaveLength(1);
        const s = sl.rects[0]!;
        expect([s.y0, s.y1]).toEqual([ctx.box.y0, ctx.box.y1]);
        expect(gang.some((q) => q.x1 === s.x0 || q.x0 === s.x1)).toBe(true);
      }
    });

    it(`${name}: in der vollen Bibliothek gewinnt die kompakte Variante (vorher FLACH-d mit Diele + Flur > 13 m²)`, () => {
      const ctx = load(file);
      const lib = activeLibrary(opts);
      const r = deriveUnit(ctx, lib, certifyLibrary(lib, makeRulesJson(), P), P, BUDGETS.normal, opts);
      const top = best(r.derivations)!;
      expect(top.patternId.startsWith(Z3_3ZI_FLACH_E.id), top.patternId).toBe(true);
      expect(circOf(top)).toBeLessThanOrEqual(12);
      // die Ursache bleibt nachvollziehbar: FLACH-d allein legt den Rückstreifen so tief wie das Bad
      const d = deriveUnit(ctx, [Z3_3ZI_FLACH_D], makeCertFromLibrary([Z3_3ZI_FLACH_D]), P, BUDGETS.normal);
      const dBest = best(d.derivations);
      if (dBest) expect(circOf(dBest)).toBeGreaterThan(12);
    });
  }

  it('Leipziger 1 B2 (durchgesteckt 6,9 × 12,3 m, Eingang am Kern): Z2-3Zi-TIEF-a mit Diele ≤ 12 m² statt Zonen-Suche', () => {
    const ctx = load('leipziger1-b2-3zi-tief.ctx.json');
    const lib = activeLibrary(opts);
    const r = deriveUnit(ctx, lib, certifyLibrary(lib, makeRulesJson(), P), P, BUDGETS.normal, opts);
    const top = best(r.derivations)!;
    expect(top.patternId.startsWith('Z2-3Zi-TIEF-a'), top.patternId).toBe(true);
    expect(circOf(top)).toBeLessThanOrEqual(12);
    expect(circOf(top) / totalOf(top)).toBeLessThanOrEqual(0.15);
  });
});
