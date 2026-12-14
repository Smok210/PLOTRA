// Treppenhaus verschieben (core.move): Treppe, Podest und Aufzug wandern zusammen – einzeln nach dem Schwerpunkt geprüft blieb der
// Aufzug knapp außerhalb des Kastens stehen, der Kern riss auseinander (Nutzer 14.12.2026, Darmstadt)
import { expect, it } from 'vitest';
import { groupedCoreShift } from './planModelDraw';
import type { FpDraw } from './floorPlanDto';

const rect = (s: string, x0: number, y0: number, x1: number, y1: number): FpDraw =>
  ({ k: 'poly', s, p: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] }) as unknown as FpDraw;

it('Kern wandert als Ganzes, auch Teile knapp außerhalb des Kastens', () => {
  const stair = rect('core', 0, 0, 2.6, 5);
  const landing = rect('core', 0, 5, 2.6, 6.5);
  const lift = rect('core', 2.6, 3, 4.8, 5.4); // Schwerpunkt außerhalb des Kastens [0,0,3,6.5]
  const other = rect('core', 20, 0, 22, 4); // anderes Treppenhaus
  const box = [0, 0, 3, 6.5];
  const single = (d: FpDraw) => {
    const c = d.p.reduce((s, q) => ({ x: s.x + q.x / d.p.length, y: s.y + q.y / d.p.length }), { x: 0, y: 0 });
    return c.x >= box[0]! - 0.3 && c.x <= box[2]! + 0.3 && c.y >= box[1]! && c.y <= box[3]! ? { ...d, p: d.p.map((q) => ({ x: q.x + 1, y: q.y })) } : null;
  };
  expect(single(lift)).toBeNull();
  const shift = groupedCoreShift([stair, landing, lift, other], single);
  for (const d of [stair, landing, lift]) expect(shift(d)?.p[0]!.x).toBeCloseTo(d.p[0]!.x + 1);
  expect(shift(other)).toBeNull();
  // Wandfläche ohne Verweis im Aufzugsschacht wandert mit
  expect(shift(rect('wallCore', 4.6, 3, 4.8, 5.4))?.p[0]!.x).toBeCloseTo(5.6);
});
