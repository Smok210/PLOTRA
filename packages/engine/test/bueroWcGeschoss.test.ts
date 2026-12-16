import { describe, expect, it } from 'vitest';
import { floorWcPlan } from '../src/officeRooms.js';

// Nutzer 16.12.2026: WC-Anlagen je Geschoss zusammenfassen, wenn nicht zu weit auseinander, sonst verteilen
const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const section = (x: number) => ({ zones: [{ quad: box(x, 0, x + 20, 13), kind: 'Work' as const, unit: 0, form: 'Zeile' as never }], cores: [box(x + 8, 13, x + 13, 18)] });

describe('WC-Anlagen je Geschoss', () => {
  it('zwei nahe Abschnitte mit zusammen ≤ 60 Personen: eine Anlage für beide', () => {
    const plan = floorWcPlan(new Map([[0, section(0)], [1, section(20)]]), false)!;
    const hosts = [...plan.values()].filter(Boolean);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]!.persons).toBe(44);
  });
  it('Abschnitte weiter als 50 m auseinander: je eine Anlage', () => {
    const plan = floorWcPlan(new Map([[0, section(0)], [1, section(80)]]), false)!;
    expect([...plan.values()].filter(Boolean)).toHaveLength(2);
  });
  it('mit Sanitärkernen kein Geschossplan', () => {
    expect(floorWcPlan(new Map([[0, section(0)], [1, section(20)]]), true)).toBeNull();
  });
});
