import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUDGETS } from '@/core';
import type { SlotContext } from '@/model';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { derivationProblems, makeCertFromLibrary } from '../__tests__/helpers';
import { deriveUnit } from '../index';
import { EK_3ZI_L_INNEN_A, EK_3ZI_L_STAFFEL_A } from './eckL';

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

/** Staffelgeschoss darüber (Nutzer 18.12.2026: „3 Zimmer, nicht 2“): Feld 6,65 × 12,475 m, Bad am Schacht des Bads darunter */
describe('EK-3Zi-L_STAFFEL-a: 3 Zi im flachen Staffelfeld über der Ecke', () => {
  it('3 Zimmer, Bad am Schacht, kurze Diele ohne Fassade, Wohnküche bis an den Kern', () => {
    const cs = JSON.parse(readFileSync(fileURLToPath(new URL('../__tests__/fixtures/neustadt-a5-3zi-eckL-staffel.ctx.json', import.meta.url)), 'utf8')) as SlotContext;
    const lib = [EK_3ZI_L_STAFFEL_A];
    const r = deriveUnit(cs, lib, makeCertFromLibrary(lib), P, BUDGETS.normal);
    expect(r.derivations.length).toBeGreaterThan(0);
    const box = cs.box;
    const v = cs.voids[0]!;
    const shaft = (cs.labels as unknown as { kind: string; rect?: R }[]).find((l) => l.kind === 'SHAFT' && l.rect && l.rect.x1 === box.x1 && l.rect.y0 > v.y1)!.rect!;
    const onFacade = (q: R) => q.x0 === box.x0 || q.y1 === box.y1;
    for (const d of r.derivations) {
      expect(derivationProblems(d, cs)).toEqual([]);
      expect(d.rooms.filter((q) => q.type === 'SCHLAFEN' || q.type === 'ZIMMER')).toHaveLength(2);
      const diele = d.rooms.filter((q) => q.type === 'DIELE').flatMap((q) => q.rects);
      expect(diele.reduce((t, q) => t + area({ rects: [q] }), 0)).toBeLessThanOrEqual(10);
      for (const q of diele) expect(onFacade(q), JSON.stringify(q)).toBe(false);
      const bad = d.rooms.find((q) => q.type === 'BAD')!.rects;
      expect(bad.some((q) => q.x1 === box.x1 && q.y0 < shaft.y1 && q.y1 > shaft.y0), JSON.stringify(bad)).toBe(true);
      const wk = d.rooms.find((q) => q.type === 'WOHNKUECHE')!.rects;
      expect(wk.some((q) => q.x0 === box.x0 && touches(q, v))).toBe(true);
    }
  });
});
