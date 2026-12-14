// Feste Tabelle der Vieleck-Solitäre mit vier Wohnungen je Geschoss (solitaer.ts FAN4_TABLE, Dok. 121 §7): rechnet sie mit der
// Fächerteilung nach. Schlägt der Test an, hat sich fanDivision geändert – Tabelle aus der Ausgabe neu schreiben.
import { expect, it } from 'vitest';
import { fanDivision } from '../src/fan.js';
import { FAN4_TABLE, POLY_CORNERS, POLY_DIAMETERS } from '../src/solitaer.js';

it('FAN4_TABLE stimmt mit fanDivision überein', () => {
  const got: string[] = [];
  for (const dia of POLY_DIAMETERS)
    for (const n of POLY_CORNERS) {
      const R = dia / 2 / Math.cos(Math.PI / n);
      const poly = Array.from({ length: n }, (_, j) => ({ x: R * Math.cos((2 * Math.PI * j) / n), y: R * Math.sin((2 * Math.PI * j) / n) }));
      const f = fanDivision(poly, [{ name: '2-bed', percentage: 50 }, { name: '3-bed', percentage: 50 }], undefined, { preferFour: true });
      if (f && f.units.length === 4 && (f.layout === 'pinwheel' || f.layout === 'cross')) got.push(`${dia}|${n}`);
    }
  expect(got).toEqual([...FAN4_TABLE]);
}, 30000);
