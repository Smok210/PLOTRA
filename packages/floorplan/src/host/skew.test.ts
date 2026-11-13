import { describe, expect, it } from 'vitest';
import { ringAreaM2, skewDTO, type SkewBend } from './skew';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** Knick bei (0,0): erster Schenkel entlang +x endend, zweiter Schenkel entlang +y; 6° schief, Tiefe 13 m */
function bend(): SkewBend {
  const delta = (6 * Math.PI) / 180;
  const h = 6.5;
  const cl = [{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 20 }];
  return { index: 1, cl, K: { x: 0, y: 0 }, dA: { x: 1, y: 0 }, dBrect: { x: 0, y: 1 }, delta, h, c: h * Math.tan(delta) };
}

/** Gelenk (s 0…6,5, t −6,5…6,5 ⇒ x = −t): Küche außen (x 3…6,5), Bad (x 1…3), Rest innen (x −6,5…1); Bad bei y 3,5…5,5 (knapp) */
function plan() {
  const room = (type: string, p: P[]) => ({ type, polygon: p, areaM2: ringAreaM2(p) });
  const rooms = [room('KUECHE', rect(3, 0.2, 6.5, 6.5)), room('BAD', rect(1, 3.5, 3, 5.5)), room('WOHNEN', rect(-6.5, 0.2, 1, 6.5))];
  return { variants: [{ units: [{ polygon: rect(-6.5, 0.2, 6.5, 6.5), woflvM2: 80, rooms }], metrics: { wohnflaecheM2: 80, bgfM2: 100, effizienz: 0.8 }, cores: [] }] };
}

describe('skewDTO – Querprofil der Scherung im Gelenk', () => {
  const areaOf = (d: ReturnType<typeof plan>, type: string): number => ringAreaM2(d.variants[0]!.units[0]!.rooms.find((r) => r.type === type)!.polygon);

  it('gleichmäßig über die Tiefe: das Bad verliert Fläche', () => {
    const out = skewDTO(plan(), bend());
    expect(areaOf(out, 'BAD')).toBeLessThan(areaOf(plan(), 'BAD') - 0.05);
  });

  it('mit knappem Bad: Bad behält seine Fläche, die Stauchung liegt in den übrigen Räumen', () => {
    const before = plan();
    const out = skewDTO(before, bend(), { reserve: (type) => (type === 'BAD' ? 1.02 : Number.POSITIVE_INFINITY) });
    expect(areaOf(out, 'BAD')).toBeCloseTo(areaOf(before, 'BAD'), 1);
    const loss = (t: string) => areaOf(before, t) - areaOf(out, t);
    const uniform = skewDTO(plan(), bend());
    // Gesamtverlust der Wohnung bleibt (nur umverteilt)
    const total = (d: ReturnType<typeof plan>) => ringAreaM2(d.variants[0]!.units[0]!.polygon);
    expect(total(out)).toBeCloseTo(total(uniform), 1);
    expect(loss('KUECHE') + loss('WOHNEN')).toBeGreaterThan(0);
  });
});
