import { describe, expect, it } from 'vitest';
import { barrierFreeCount, barrierFreeRuleText, wheelchairCount } from './barrierFree';

const base = { trigger: 'units > 2', oneThirdIfElevator: false };
describe('barrierFreeCount – Formen der Landesbauordnungen', () => {
  const ups = [4, 4, 4, 4, 3]; // 19 Wohnungen
  it('Grundform: Wohnungen eines Geschosses; bis zum Trigger keine', () => {
    expect(barrierFreeCount(base, ups, true)).toBe(4);
    expect(barrierFreeCount(base, [1, 1], true)).toBe(0);
  });
  it('BY/HH: bei Aufzugspflicht ⌈n/3⌉', () => {
    expect(barrierFreeCount({ ...base, oneThirdIfElevator: true }, ups, true)).toBe(7);
    expect(barrierFreeCount({ ...base, oneThirdIfElevator: true }, ups, false)).toBe(4);
  });
  it('HE: 20 %, höchstens 20', () => {
    expect(barrierFreeCount({ ...base, quota: { share: 0.2, maxUnits: 20 } }, ups, false)).toBe(4);
    expect(barrierFreeCount({ ...base, quota: { share: 0.2, maxUnits: 20 } }, Array(10).fill(15), false)).toBe(20);
  });
  it('TH: bei Aufzugspflicht Wohnungen von zwei Geschossen', () => {
    expect(barrierFreeCount({ ...base, storeysIfElevatorRequired: 2 }, ups, true)).toBe(8);
    expect(barrierFreeCount({ ...base, storeysIfElevatorRequired: 2 }, ups, false)).toBe(4);
  });
  it('SL/HB: bei Aufzugspflicht alle; NI: ab 5 Wohnungen alle', () => {
    expect(barrierFreeCount({ ...base, allUnitsIfElevatorRequired: true }, ups, true)).toBe(19);
    expect(barrierFreeCount({ ...base, trigger: 'units > 4', allUnits: true }, ups, false)).toBe(19);
    expect(barrierFreeCount({ ...base, trigger: 'units > 4', allUnits: true }, [2, 2], false)).toBe(0);
    expect(barrierFreeRuleText({ ...base, allUnitsIfElevatorRequired: true }, ups, true)).toMatch(/alle 19/);
  });
  it('BE: Hälfte bei Aufzugspflicht; NW: nur GK 3–5', () => {
    expect(barrierFreeCount({ ...base, quotaIfElevatorRequired: { share: 0.5 } }, ups, true)).toBe(10);
    expect(barrierFreeCount({ ...base, appliesToGK: ['GK3', 'GK4', 'GK5'], allUnits: true }, ups, false, 'GK2')).toBe(0);
    expect(barrierFreeCount({ ...base, appliesToGK: ['GK3', 'GK4', 'GK5'], allUnits: true }, ups, false, 'GK4')).toBe(19);
  });
  it('rollstuhlgerechte Wohnungen: Stufen (SL, HB) und jede k-te (NI)', () => {
    expect(wheelchairCount({ ...base, wheelchairUnits: [{ above: 8, count: 1 }, { above: 20, count: 2 }] }, 19)).toBe(1);
    expect(wheelchairCount({ ...base, wheelchairUnits: [{ above: 8, count: 1 }, { above: 20, count: 2 }] }, 21)).toBe(2);
    expect(wheelchairCount({ ...base, trigger: 'units > 4', wheelchairEvery: { per: 8, above: 4 } }, 19)).toBe(2);
    expect(wheelchairCount({ ...base, wheelchairEvery: { per: 100, above: 100 } }, 100)).toBe(0);
    expect(wheelchairCount({ ...base, wheelchairEvery: { per: 100, above: 100 } }, 230)).toBe(2);
    expect(wheelchairCount(base, 50)).toBe(0);
    // RP: 1 von den ersten 3, je 8 weitere eine
    expect(wheelchairCount({ ...base, wheelchairFirstThenEvery: { first: 3, per: 8 } }, 2)).toBe(0);
    expect(wheelchairCount({ ...base, wheelchairFirstThenEvery: { first: 3, per: 8 } }, 10)).toBe(1);
    expect(wheelchairCount({ ...base, wheelchairFirstThenEvery: { first: 3, per: 8 } }, 11)).toBe(2);
    // SL: nur bei Aufzugspflicht
    expect(wheelchairCount({ ...base, wheelchairUnits: [{ above: 6, count: 1 }], wheelchairOnlyIfElevatorRequired: true }, 10, false)).toBe(0);
  });
});
