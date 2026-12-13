import { describe, expect, it } from 'vitest';
import { RAMP_LENGTH, rampBent, rampBentFollow, rampBentProblem } from '../src/garage';

// Garage 40 × 30 m, Einfahrt an der Südkante (y = 0)
const G = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];

describe('gebogene Rampe (Nutzer 13.12.2026)', () => {
  it('Einfahrt auf der Wand, 90°-Bogen, gerades Stück, Mittellinie = Rampenlänge', () => {
    const r = rampBent(G, 0, 0.3, 3.5, 1);
    expect(r.bend[0]!.y).toBeCloseTo(0, 6);
    expect(r.bend[r.bend.length - 1]!.y).toBeCloseTo(0, 6);
    // Einfahrt 3,5 m breit
    expect(Math.abs(r.bend[0]!.x - r.bend[r.bend.length - 1]!.x)).toBeCloseTo(3.5, 6);
    // gerades Stück läuft nach +x (zum Kantenende)
    expect(r.ramp[3]!.x - r.ramp[0]!.x).toBeGreaterThan(0);
    expect(Math.abs(r.ramp[3]!.y - r.ramp[0]!.y)).toBeLessThan(1e-6);
    const ls = Math.hypot(r.ramp[3]!.x - r.ramp[0]!.x, r.ramp[3]!.y - r.ramp[0]!.y);
    expect(r.arc + ls).toBeCloseTo(RAMP_LENGTH, 3);
    // Bogen schließt an das gerade Stück an
    const n = r.bend.length / 2;
    expect(r.bend[n - 1]).toEqual(r.ramp[0]);
    expect(r.bend[n]).toEqual(r.ramp[1]);
  });
  it('zulässig mitten an der Wand, nicht an der Ecke', () => {
    expect(rampBentProblem(G, [], rampBent(G, 0, 0.3, 3.5, 1), 3.5)).toBeNull();
    expect(rampBentProblem(G, [], rampBent(G, 0, 0.95, 3.5, 1), 3.5)).toBe('outside');
  });
  it('Ziehen: Drehrichtung zur Zeigerseite', () => {
    const r = rampBentFollow(G, [], { x: 18, y: 8 }, 3.5)!;
    expect(r.problem).toBeNull();
    const r2 = rampBentFollow(G, [], { x: 22, y: 8 }, 3.5)!;
    expect(r2.problem).toBeNull();
  });
});

describe('Form der gebogenen Rampe (Editor)', () => {
  it('bendShape liest Winkel, Radius und Drehrichtung zurück', async () => {
    const { bendShape, rampBentAt } = await import('../src/garage');
    for (const [angle, radius, turn] of [[90, 5, 1], [45, 7.5, -1], [135, 6, 1]] as const) {
      const r = rampBent(G, 0, 0.4, 3.5, turn, 12, { angle, radius });
      const sh = bendShape(r.bend)!;
      expect(sh.turn).toBe(turn);
      expect(sh.spec.angle).toBeCloseTo(angle, 0);
      expect(sh.spec.radius).toBeCloseTo(radius, 1);
      // an derselben Einfahrt neu gelegt: gleicher Ring
      const again = rampBentAt(sh.p, sh.u, sh.width, sh.turn, sh.spec);
      expect(again.bend[0]!.x).toBeCloseTo(r.bend[0]!.x, 3);
      expect(again.ramp[2]!.x).toBeCloseTo(r.ramp[2]!.x, 1);
    }
  });
});
