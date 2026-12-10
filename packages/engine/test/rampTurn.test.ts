import { describe, expect, it } from 'vitest';
import { rampSweep, rampTurnBodies, rampTurnClear } from '../src/garage.js';

// Nutzer 10.12.2026: „ein Auto kam fast nie um die Kurve, ohne mit einem Stellplatz oder Nebenraum zu kollidieren“
describe('Schleppkurve hinter der Rampe', () => {
  // Garage 40 × 30 m, Rampe an der Südwand nach Norden (Mündung bei y = 21), 3,5 m breit
  const outline = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
  const ramp = [{ x: 18, y: 0 }, { x: 21.5, y: 0 }, { x: 21.5, y: 21 }, { x: 18, y: 21 }];
  const spot = (x: number, y: number) => [{ x, y }, { x: x + 2.5, y }, { x: x + 2.5, y: y + 5 }, { x, y: y + 5 }];

  it('Stellplätze unter der gewählten Kurve entfallen, die übrigen bleiben', () => {
    // Reihe quer vor der Mündung (in jeder Kurve) und eine Reihe weit weg an der Westwand
    const inTurn = [spot(16, 23), spot(18.5, 23), spot(21, 23)];
    const far = [spot(0, 0), spot(0, 2.5)].map((s) => s.map((p) => ({ x: p.y, y: p.x + 5 })));
    const r = rampTurnClear(ramp, outline, [], [], [...inTurn, ...far], 6.5);
    expect(r.bodies).not.toBeNull();
    expect(r.spots.length).toBeLessThan(inTurn.length + far.length);
    for (const f of far) expect(r.spots).toContain(f);
    const sweep = rampSweep(r.bodies!);
    expect(sweep).not.toBeNull();
  });

  it('nie durch einen Kern: die Kurve weicht auf die andere Seite aus', () => {
    // Kern rechts neben der Mündung
    const core = [{ x: 23, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 27 }, { x: 23, y: 27 }];
    const r = rampTurnClear(ramp, outline, [core], [], [], 6.5);
    expect(r.bodies).not.toBeNull();
    const xs = r.bodies!.at(-1)!.map((p) => p.x);
    expect(Math.max(...xs)).toBeLessThan(21.5);
  });

  it('die Vereinigung der Fahrzeugkörper scheitert nicht an Rundung', () => {
    for (const sg of [1, -1] as const) for (const s0 of [0, 3.25, 6.5, 11]) expect(rampSweep(rampTurnBodies(ramp, sg, s0, 0.3))).not.toBeNull();
  });
});
