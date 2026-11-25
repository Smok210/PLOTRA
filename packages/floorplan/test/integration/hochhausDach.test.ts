/**
 * Dok. 81 Phase F, Stufe 3: Dach des Hochhauses – je Hochhauskern Treppenraumkopf (Rauchableitung 1 m²), Schachtköpfe der Aufzüge
 * (2,5 % der Schachtfläche, mindestens 0,10 m²) und der Installationsschächte; Weg B mit zwei getrennten Druckbelüftungen.
 */
import { describe, expect, it } from 'vitest';
import { hochhausRoof, HH_DACH } from '@/gen/floor/hochhausDach';
import { planHH } from './hochhausHelpers';

const inside = (a: { x: number; y: number }[], r: { x0: number; y0: number; x1: number; y1: number }) => a.every((p) => p.x >= r.x0 - 1 && p.x <= r.x1 + 1 && p.y >= r.y0 - 1 && p.y <= r.y1 + 1);

describe('Dok. 81 Phase F: Dach im Hochhaus', () => {
  for (const [name, len, depth, lg, route] of [['Laubengang A', 40, 12, true, 'A'], ['Mittelgang B', 28, 18, false, 'B']] as const) {
    it(`${name} ${len} × ${depth} m, 10 Geschosse: Aufbauten über den Kernen`, () => {
      for (const { k, v, tried } of planHH(len, depth, 10, 'SN', lg)) {
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        const cores = v.floor.cores.filter((c: any) => c.placement.baustein.hochhaus);
        const roof = hochhausRoof(v.floor, { route, topFFL: 28_000, storeyHeight: 3000 })!;
        expect(roof).not.toBeNull();
        expect(roof.items.filter((x) => x.kind === 'treppe').length).toBe(cores.length);
        expect(roof.items.filter((x) => x.kind === 'aufzug').length).toBe(2 * cores.length);
        for (const x of roof.items.filter((y) => y.kind === 'aufzug')) expect(x.vent).toBeGreaterThanOrEqual(HH_DACH.ventShaftMin);
        // alle Aufbauten liegen im Kern
        for (const x of roof.items) expect(cores.some((c: any) => inside(x.outline, c.placement.rect)), x.label_de).toBe(true);
        expect(roof.roofTop).toBe(31_000);
        expect(roof.top).toBe(31_000 + HH_DACH.treppe);
        expect(roof.checks.some((c) => c.id === 'HH-DACH-DRUCK')).toBe(route === 'B');
        expect(roof.checks.filter((c) => c.status !== 'pass').map((c) => c.id)).toEqual([]);
      }
    }, 900_000);
  }
});
