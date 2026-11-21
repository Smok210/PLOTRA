import { describe, expect, it } from 'vitest';
import { checkSetbacks, projectionRuleFor, type SetbackBuilding, type SetbackPlot } from '../src/abstand.js';

// Riegel x −15…15, y 0…12, Erker an der Südseite (Breite w, Tiefe d) in der Mitte, Wandhöhe 12 m → Abstandsfläche 4,8 m
const bay = (w: number, d: number): SetbackBuilding => ({
  id: 'b',
  parts: [{ quad: [{ x: -15, y: 0 }, { x: -w / 2, y: 0 }, { x: -w / 2, y: -d }, { x: w / 2, y: -d }, { x: w / 2, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 12 }, { x: -15, y: 12 }], height: 12 }],
});
// Grundstück: Südgrenze bei y = south, sonst weit weg; `street` = Südgrenze ist Straßenkante (halbe Breite 6 m)
const plot = (south: number, street = false): SetbackPlot => {
  const polygon = [{ x: -40, y: south }, { x: 40, y: south }, { x: 40, y: 40 }, { x: -40, y: 40 }];
  return { polygon, ...(street ? { streets: [{ a: polygon[0]!, b: polygon[1]!, half: 6 }] } : {}) };
};
const base = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };
const run = (b: SetbackBuilding, p: SetbackPlot, extra: Record<string, unknown> = {}) => checkSetbacks([b], p, { ...base, ...extra });

describe('Vorbauten bei den Abstandsflächen (Dok. 68 Stufe 4)', () => {
  it('Standard aus: der Erker wirft seine Fläche ab der Vorderseite (Verstoß an der Südgrenze)', () => {
    const r = run(bay(6, 1.2), plot(-5.5));
    expect(r.violations).toBeGreaterThan(0);
    expect(r.projections).toBeUndefined();
  });

  it('eingeschaltet (SächsBO): Erker 6 × 1,2 m bleibt außer Betracht, Seitenwände entfallen', () => {
    const r = run(bay(6, 1.2), plot(-5.5), { projections: true, land: 'SN' });
    expect(r.violations).toBe(0);
    expect(r.projections).toHaveLength(1);
    expect(r.projections![0]).toMatchObject({ depth: 1.2, law: 'SächsBO § 6 Abs. 6 Nr. 2' });
    const south = r.areas.filter((a) => a.normal.y < -0.9);
    // Fläche des Erkers beginnt an der Außenwand (y = 0) und reicht 4,8 m
    const front = south.find((a) => a.projection)!;
    expect(Math.min(...front.polygon.map((p) => p.y))).toBeCloseTo(-4.8, 3);
    // keine Flächen der kurzen Seitenwände (Normalen ±x im Bereich des Erkers)
    expect(r.areas.filter((a) => Math.abs(a.normal.x) > 0.9 && Math.abs(a.polygon[0]!.x) < 4)).toHaveLength(0);
  });

  it('zu breit (12 m > ⅓ von 30 m) oder zu tief (2 m) – kein Vorbau', () => {
    expect(run(bay(12, 1.2), plot(-5.5), { projections: true }).violations).toBeGreaterThan(0);
    expect(run(bay(6, 2), plot(-6.5), { projections: true }).violations).toBeGreaterThan(0);
  });

  it('Länder: 1,55 m tief gilt in NRW (1,60 m), nicht in Sachsen; 6 m breit gilt in Sachsen, nicht in BW (5 m)', () => {
    expect(run(bay(6, 1.55), plot(-5.5), { projections: true, land: 'NW' }).projections).toHaveLength(1);
    expect(run(bay(6, 1.55), plot(-5.5), { projections: true, land: 'SN' }).projections).toBeUndefined();
    expect(run(bay(6, 1.2), plot(-5.5), { projections: true, land: 'BW' }).projections).toBeUndefined();
    expect(run(bay(4.5, 1.2), plot(-5.5), { projections: true, land: 'BW' }).projections).toHaveLength(1);
    expect(projectionRuleFor('BE')).toMatchObject({ law: 'MBO § 6 Abs. 6 Nr. 2', exact: false });
  });

  it('Nachbargrenze näher als 2 m vor dem Erker: kein Vorbau; an einer Straße gilt der Abstand nicht', () => {
    expect(run(bay(6, 1.2), plot(-3), { projections: true }).projections).toBeUndefined();
    expect(run(bay(6, 1.2), plot(-3, true), { projections: true }).projections).toHaveLength(1);
  });
});
