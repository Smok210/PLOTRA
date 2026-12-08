/**
 * Dok. 81 Phase F, Stufe 2: Erdgeschoss des Hochhauses aus dem Regelgeschoss – je Hochhauskern weicht das Wohnungsfeld am Kern der
 * Eingangszone (Foyer mit Feuerwehreingang, Brandmeldezentrale, Müll- und Fahrradraum); der Treppenraum führt unmittelbar ins Freie
 * (Außenwand oder offener Gang). Laubengang Weg A (K1-G), Mittelgang Weg A (K1-M) und Weg B (K2-F2).
 */
import { describe, expect, it } from 'vitest';
import { hochhausGroundFloor } from '@/gen/floor/hochhausEG';
import { planHH } from './hochhausHelpers';

const bbox = (ps: { x: number; y: number }[]) => ({ x0: Math.min(...ps.map((p) => p.x)), y0: Math.min(...ps.map((p) => p.y)), x1: Math.max(...ps.map((p) => p.x)), y1: Math.max(...ps.map((p) => p.y)) });

describe('Dok. 81 Phase F: Erdgeschoss im Hochhaus', () => {
  for (const [name, len, depth, floors, lg, exit] of [['Laubengang A', 40, 12, 10, true, 'gang'], ['Mittelgang A', 28, 16, 10, false, 'gang'], ['Mittelgang B', 28, 18, 10, false, 'fassade']] as const) {
    it(`${name} ${len} × ${depth} m: Foyer mit Feuerwehreingang und BMZ am Kern, Ausgang ins Freie (${exit})`, () => {
      for (const { k, v, tried } of planHH(len, depth, floors, 'SN', lg)) {
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        const eg = hochhausGroundFloor(v.floor)!;
        expect(eg).not.toBeNull();
        expect(eg.stairExits.every((e) => e === exit)).toBe(true);
        expect(eg.unitIds.length).toBe(v.floor.cores.filter((c: any) => c.placement.baustein.hochhaus).length);
        for (const kind of ['foyer', 'bmz', 'muell', 'fahrrad'] as const) expect(eg.rooms.some((r) => r.kind === kind), kind).toBe(true);
        expect(eg.doors.filter((d) => d.kind === 'feuerwehr').length).toBe(eg.unitIds.length);
        expect(eg.checks.filter((c) => c.status !== 'pass').map((c) => `${c.id}: ${c.message_de}`)).toEqual([]);
        // Räume der Eingangszone liegen im Feld der weichenden Wohnung und decken es ganz
        const unit = v.floor.units.find((u: any) => u.id === eg.unitIds[0])!;
        const ub = bbox(unit.polygon.outer);
        for (const r of eg.rooms) {
          const b = bbox(r.outline);
          expect(b.x0 >= ub.x0 && b.y0 >= ub.y0 && b.x1 <= ub.x1 && b.y1 <= ub.y1, r.kind).toBe(true);
        }
        const unitArea = unit.polygon.outer.reduce((a: number, p: any, i: number, o: any[]) => a + (p.x * o[(i + 1) % o.length].y - o[(i + 1) % o.length].x * p.y), 0) / 2e6;
        expect(eg.rooms.reduce((a, r) => a + r.area, 0)).toBeCloseTo(Math.abs(unitArea), 1);
      }
    }, 900_000);
  }
});
