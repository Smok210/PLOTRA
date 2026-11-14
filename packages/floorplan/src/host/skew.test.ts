import { describe, expect, it } from 'vitest';
import { ringAreaM2, skewDTO, type SkewBend } from './skew';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** Knick bei (0,0): erster Schenkel entlang +x endend, zweiter Schenkel entlang +y; 6° schief, Tiefe 13 m */
function bend(): SkewBend {
  const delta = (6 * Math.PI) / 180;
  const h = 6.5;
  const cl = [{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 20 }];
  return { index: 1, cl, K: { x: 0, y: 0 }, dA: { x: 1, y: 0 }, dBrect: { x: 0, y: 1 }, delta, h, c: h * Math.tan(delta), P: { x: -h, y: h } };
}

/** Gelenk (s 0…6,5, t −6,5…6,5 ⇒ x = −t): Küche außen (x 3…6,5), Bad (x 1…3), Rest innen (x −6,5…1); Bad bei y 3,5…5,5 (knapp) */
function plan() {
  const room = (type: string, p: P[]) => ({ type, polygon: p, areaM2: ringAreaM2(p) });
  const rooms = [room('KUECHE', rect(3, 0.2, 6.5, 6.5)), room('BAD', rect(1, 3.5, 3, 5.5)), room('WOHNEN', rect(-6.5, 0.2, 1, 6.5))];
  return { variants: [{ units: [{ polygon: rect(-6.5, 0.2, 6.5, 6.5), woflvM2: 80, rooms }], metrics: { wohnflaecheM2: 80, bgfM2: 100, effizienz: 0.8 }, cores: [] }] };
}

describe('skewDTO – Gelenk bilinear, zweiter Schenkel starr um die Innenecke', () => {
  const areaOf = (d: ReturnType<typeof plan>, type: string): number => ringAreaM2(d.variants[0]!.units[0]!.rooms.find((r) => r.type === type)!.polygon);
  const shrink = (): SkewBend => ({ ...bend(), delta: -(6 * Math.PI) / 180 });

  it('Fassaden auf den echten Linien: Außenkante des ersten Schenkels bleibt, zweiter Schenkel starr gedreht', () => {
    const b = shrink();
    const leg = { variants: [{ units: [{ polygon: rect(-6.5, 8, -3, 12), woflvM2: 10, rooms: [] }], metrics: { wohnflaecheM2: 10, bgfM2: 10, effizienz: 1 }, cores: [] }] };
    const out = skewDTO(leg, b);
    // Raum im zweiten Schenkel: starr (Fläche und Kantenlängen gleich)
    expect(ringAreaM2(out.variants[0]!.units[0]!.polygon)).toBeCloseTo(14, 2);
    // Gelenkpunkt an der Außenfassade des ersten Schenkels (y = −6,5) bleibt auf y = −6,5
    const j = skewDTO({ variants: [{ units: [{ polygon: rect(-6.5, -6.5, 6.5, 6.5), woflvM2: 1, rooms: [] }], metrics: { wohnflaecheM2: 1, bgfM2: 1, effizienz: 1 }, cores: [] }] }, b);
    for (const q of j.variants[0]!.units[0]!.polygon) if (q.y < -6.4) expect(q.y).toBeCloseTo(-6.5, 3);
  });

  it('spitzes Gelenk: Bad zwischen zwei Räumen bleibt starr (Fläche, rechte Winkel), die Schräge nehmen Aufenthaltsräume auf', () => {
    const before = plan();
    const out = skewDTO(plan(), shrink());
    expect(areaOf(out, 'BAD')).toBeCloseTo(areaOf(before, 'BAD'), 2);
    const bad = out.variants[0]!.units[0]!.rooms.find((r) => r.type === 'BAD')!.polygon;
    for (let i = 0; i < bad.length; i++) {
      const a = bad[i]!, b = bad[(i + 1) % bad.length]!, c = bad[(i + 2) % bad.length]!;
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      expect(Math.abs(dot) / (Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y))).toBeLessThan(2e-3);
    }
  });
});
