/**
 * decomposeArms, zweiter Durchgang (Eckabschnitt): L aus Eckquadrat + kurzem Schenkel → 2 Arme + 1 Gelenk;
 * ohne den Schalter und für einzelne gedrungene Rechtecke bleibt alles wie zuvor.
 */
import { describe, expect, it } from 'vitest';
import { decomposeArms } from '@/geom';

const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })) });
// Innenfläche eines Eckmoduls: Eckquadrat 12,3 × 12,3 m, Schenkel dahinter 5,125 × 12,3 m (links) und 12,3 × 5,125 m (oben)
const L = poly([[350, 350], [17775, 350], [17775, 17775], [5475, 17775], [5475, 12650], [350, 12650]]);

describe('decomposeArms – zweiter Durchgang', () => {
  it('ohne Schalter: wie bisher, kein Arm (beide maximalen Rechtecke sind gedrungen)', () => {
    const d = decomposeArms(L, 1.5);
    expect(d.arms).toHaveLength(0);
  });

  it('mit Schalter: zwei Arme und das Eckquadrat als Gelenk', () => {
    const d = decomposeArms(L, 1.5, true);
    expect(d.arms).toHaveLength(2);
    expect(d.joints).toEqual([{ x0: 5475, y0: 350, x1: 17775, y1: 12650 }]);
    expect(d.arms.map((a) => (a.x1 - a.x0) * (a.y1 - a.y0)).sort()).toEqual([63_037_500, 63_037_500]);
  });

  it('ein einzelnes gedrungenes Rechteck bleibt ohne Arm', () => {
    const r = poly([[0, 0], [17000, 0], [17000, 13000], [0, 13000]]);
    expect(decomposeArms(r, 1.5, true).arms).toHaveLength(0);
  });

  it('ein Riegel mit Schenkel bleibt unverändert (erster Durchgang deckt alles)', () => {
    const T = poly([[0, 0], [30000, 0], [30000, 13000], [12000, 13000], [12000, 25000], [0, 25000]]);
    expect(decomposeArms(T, 1.5, true)).toEqual(decomposeArms(T, 1.5, false));
  });
});
