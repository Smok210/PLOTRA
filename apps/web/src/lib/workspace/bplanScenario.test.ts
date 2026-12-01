import { describe, expect, it } from 'vitest';
import { consentDeadline, hasPlanTargets, planTargets, stanceOf } from './bplanScenario';
import type { BplanZone } from './bplanTypes';

const zone = (z: Partial<BplanZone>): BplanZone => ({ id: 'z', name: 'WA 1', origin: 'manual', confirmed: true, ...z });
const base = { targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, maxHeight: 22 };
const ctx = { area: 2000, floorHeight: 3 };

describe('planTargets', () => {
  it('Plan einhalten: Geschosse, kleinere GFZ, kleinste Höhe', () => {
    expect(planTargets(zone({ grz: 0.4, gfz: 1.2, storeys: 3, eavesM: 10.5, ridgeM: 14 }), base, 'conform', ctx)).toEqual({ targetFloorAreaRatio: 1.2, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 3, maxHeight: 10.5 });
    // ohne GFZ begrenzt die GRZ über die Geschosse
    expect(planTargets(zone({ grz: 0.35, storeys: 4 }), base, 'conform', ctx).targetFloorAreaRatio).toBe(1.4);
    // GFZ höher als GRZ × Geschosse: die GRZ gilt
    expect(planTargets(zone({ grz: 0.3, gfz: 2, storeys: 2 }), base, 'conform', ctx).targetFloorAreaRatio).toBe(0.6);
  });

  it('nicht Festgesetztes bleibt', () => {
    expect(planTargets(zone({ gfz: 1.5 }), base, 'conform', ctx)).toEqual({ ...base, targetFloorAreaRatio: 1.5 });
    expect(planTargets(zone({}), base, 'conform', ctx)).toEqual(base);
    expect(hasPlanTargets(zone({}))).toBe(false);
    expect(hasPlanTargets(zone({ storeys: 3 }))).toBe(true);
    expect(hasPlanTargets(null)).toBe(false);
  });

  it('zwingend, Spanne, absolute Flächen, Höhe über NHN', () => {
    expect(planTargets(zone({ storeys: 5, storeysKind: 'mandatory' }), base, 'conform', ctx)).toMatchObject({ averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5 });
    expect(planTargets(zone({ storeys: 5, storeysMin: 3, storeysKind: 'range' }), base, 'conform', ctx)).toMatchObject({ averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 5 });
    expect(planTargets(zone({ gr: 500, gf: 1800 }), base, 'conform', ctx).targetFloorAreaRatio).toBe(0.9);
    expect(planTargets(zone({ heightM: 240, heightRef: 'nhn' }), base, 'conform', ctx).maxHeight).toBe(22);
  });

  it('ein Geschoss mehr: GRZ bleibt, GFZ und Höhe wachsen mit', () => {
    expect(planTargets(zone({ grz: 0.4, gfz: 1.2, storeys: 3, eavesM: 10.5 }), base, 'plus', ctx)).toEqual({ targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 4, maxHeight: 13.5 });
  });

  it('erkennt die Stellung an den Eingaben', () => {
    const z = zone({ grz: 0.4, gfz: 1.2, storeys: 3, eavesM: 10.5 });
    expect(stanceOf(z, planTargets(z, base, 'conform', ctx), ctx)).toBe('conform');
    expect(stanceOf(z, planTargets(z, base, 'plus', ctx), ctx)).toBe('plus');
    expect(stanceOf(z, base, ctx)).toBe('free');
  });
});

describe('consentDeadline', () => {
  it('drei Monate, derselbe Tag; Monatsende; Wochenende', () => {
    expect(consentDeadline('2026-11-24', 0, '2026-11-24')).toEqual({ end: '2027-02-24', shifted: false, daysLeft: 92 });
    // 30.11. + 3 Monate = 28.02.2027 (Sonntag) → Montag 01.03.
    expect(consentDeadline('2026-11-30', 0, '2026-12-01')).toMatchObject({ end: '2027-03-01', shifted: true });
    // 02.01.2027 + 3 Monate = 02.04.2027 (Freitag)
    expect(consentDeadline('2027-01-02', 0, '2027-04-05')).toEqual({ end: '2027-04-02', shifted: false, daysLeft: -3 });
  });
  it('Öffentlichkeitsbeteiligung verlängert, höchstens 31 Tage', () => {
    expect(consentDeadline('2026-11-24', 14, '2026-11-24')?.end).toBe('2027-03-10');
    expect(consentDeadline('2026-11-24', 90, '2026-11-24')?.end).toBe('2027-03-29');
  });
  it('ungültiges Datum', () => {
    expect(consentDeadline('24.11.2026')).toBeNull();
    expect(consentDeadline('2026-02-31')).toBeNull();
  });
});
