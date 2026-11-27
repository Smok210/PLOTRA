import { describe, expect, it } from 'vitest';
import { improveSunlight, unitSunDetail, SUN_IMPROVE_MAX_ROUNDS, type SunImproveGroup, type SunImproveUnit } from '../src/environment/sun.js';

const box = (x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
];
const BERLIN = { lat: 52.52, lon: 13.4 };

// Riegel A (5 Geschosse) mit Südwohnungen; 18 m südlich davon ein langer hoher Riegel B (10 Geschosse), der A verschattet
const A: SunImproveGroup = { id: 'A', prisms: [{ polygon: box(0, 0, 40, 12), height: 15 }], floors: 5, floorHeight: 3, floorArea: 480 };
const B: SunImproveGroup = { id: 'B', prisms: [{ polygon: box(-100, -30, 140, -18), height: 30 }], floors: 10, floorHeight: 3, floorArea: 2880 };
const unitsOf = (g: string, ring: { x: number; y: number }[], n: number): SunImproveUnit[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${g}${i}`, group: g, ring, floorZ: i * 3 }));
const units = [...unitsOf('A', box(10, 0, 20, 6), 5), ...unitsOf('B', box(10, -30, 20, -24), 10)];

describe('unitSunDetail', () => {
  it('attributes the lost sun of a shaded flat to the blocking prism', () => {
    const prisms = [...A.prisms, ...B.prisms];
    const { hours, blockers } = unitSunDetail([units[0]!], prisms, BERLIN, () => true);
    expect(hours[0]).toBeLessThan(1.5);
    expect(blockers[0]!.get(1)).toBeGreaterThan(1);
    expect(blockers[0]!.has(0)).toBe(false);
  });
});

describe('improveSunlight', () => {
  it('lowers the blocking slab storey by storey until the share stops improving', () => {
    const r = improveSunlight(units, [A, B], [], BERLIN);
    expect(r.before.share).toBeLessThan(1);
    expect(r.after.share).toBeGreaterThan(r.before.share);
    expect(r.changes.map((c) => c.id)).toEqual(['B']);
    const c = r.changes[0]!;
    expect(c.to).toBeGreaterThanOrEqual(3);
    expect(c.from - c.to).toBeLessThanOrEqual(SUN_IMPROVE_MAX_ROUNDS);
    expect(r.rounds).toBe(c.from - c.to);
    expect(c.lostGfa).toBe((c.from - c.to) * 2880);
    expect(r.lostGfa).toBe(c.lostGfa);
    // die oberen Wohnungen von B entfallen
    expect(r.after.count).toBe(units.length - (c.from - c.to));
  });

  it('respects the storey floor and the round limit', () => {
    const r = improveSunlight(units, [A, { ...B, minFloors: 9 }], [], BERLIN);
    expect(r.changes.every((c) => c.to >= 9)).toBe(true);
    const r1 = improveSunlight(units, [A, B], [], { ...BERLIN, maxRounds: 1 });
    expect(r1.rounds).toBeLessThanOrEqual(1);
  });

  it('does not touch anything without other blocking buildings (north flats stay dark, own body is not a blocker)', () => {
    const north: SunImproveUnit[] = unitsOf('A', box(10, 6, 20, 12), 5).map((u) => ({ ...u, id: 'n' + u.id }));
    const r = improveSunlight(north, [A], [], BERLIN);
    expect(r.changes).toEqual([]);
    expect(r.rounds).toBe(0);
    expect(r.after).toEqual(r.before);
  });

  it('never lowers fixed prisms (context)', () => {
    const r = improveSunlight(unitsOf('A', box(10, 0, 20, 6), 5), [A], B.prisms, BERLIN);
    expect(r.changes).toEqual([]);
  });
});
