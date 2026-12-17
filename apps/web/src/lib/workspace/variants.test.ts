import { afterAll, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/index.svelte';
import type { ScenarioStatistics } from './statistics';
import { compareVariants, variantName } from './variants';

function stats(p: { gfa?: number; units?: number; byType?: Record<string, number>; far?: number; parking?: number; required?: number }): ScenarioStatistics {
  return {
    areas: { grossFloorArea: p.gfa ?? 0, grossInternalArea: 0, netInternalArea: (p.gfa ?? 0) * 0.75, averageUnitSize: 70, footprintArea: 0, parkArea: 0, roadArea: 0, parkingArea: 0 },
    ratios: { floorAreaRatio: p.far, niaGfaRatio: 0.75 },
    quantities: {
      numberOfUnits: p.units ?? 0,
      numberOfStaircases: 0,
      numberOfParkingSpots: p.parking ?? 0,
      requiredParkingSpots: p.required,
      numberOfBuildings: 1,
      unitsByType: p.byType ?? {},
      averageFloors: 4
    },
    buildings: [],
    uses: [],
    statisticsZones: [],
    approximate: false
  } as ScenarioStatistics;
}

describe('variantName', () => {
  afterAll(() => setLocale('en', false));
  it('übersetzt Standardnamen des Servers, eigene Namen bleiben', async () => {
    await setLocale('de', false);
    expect(variantName('Scenario 3')).toBe('Variante 3');
    expect(variantName('Scenario 1 (copy)')).toBe('Variante 1 (Kopie)');
    expect(variantName('Scenario 1 (copy) (copy)')).toBe('Variante 1 (Kopie) (Kopie)');
    expect(variantName('Blockrand Nord')).toBe('Blockrand Nord');
    expect(variantName('Blockrand (copy)')).toBe('Blockrand (Kopie)');
    expect(variantName(undefined)).toBe('');
    await setLocale('en', false);
    expect(variantName('Scenario 3')).toBe('Scenario 3');
    expect(variantName('Scenario 3 (copy)')).toBe('Scenario 3 (copy)');
  });
});

describe('compareVariants', () => {
  const a = { id: 'a', stats: stats({ gfa: 10000, units: 100, byType: { '1-bed': 50, '2-bed': 50 }, far: 1.2, parking: 80 }) };
  const b = { id: 'b', stats: stats({ gfa: 10200, units: 120, byType: { '1-bed': 60, '2-bed': 60 }, far: 1.5, parking: 80 }) };
  const c = { id: 'c', stats: stats({ gfa: 8000, units: 100, byType: { '1-bed': 80, '2-bed': 20 }, far: 1.2, parking: 60 }) };
  const row = (rows: ReturnType<typeof compareVariants>, key: string) => rows.find((r) => r.metric.key === key)!;

  it('markiert die Referenz und deutliche Abweichungen (5 %), kleine Unterschiede gelten als gleich', () => {
    const rows = compareVariants([a, b, c], 'a');
    const gfa = row(rows, 'GFA');
    expect(gfa.cells.map((x) => x.deviation)).toEqual(['ref', 'same', 'down']);
    expect(gfa.cells[1].delta).toBe(200);
    expect(gfa.differs).toBe(true);
    expect(row(rows, 'UNITS').cells.map((x) => x.deviation)).toEqual(['ref', 'up', 'same']);
    expect(row(rows, 'FAR').cells.map((x) => x.deviation)).toEqual(['ref', 'up', 'same']);
  });

  it('Wohnungsmix: Anteile, Abweichung in Prozentpunkten', () => {
    const rows = compareVariants([a, b, c], 'a');
    const mix = row(rows, 'MIX_1-bed');
    expect(mix.cells.map((x) => x.value)).toEqual([0.5, 0.5, 0.8]);
    expect(mix.cells.map((x) => x.deviation)).toEqual(['ref', 'same', 'up']);
    expect(mix.cells[2].delta).toBeCloseTo(0.3);
  });

  it('andere Referenz, Zeilen ohne Werte fallen weg, unbekannte Referenz → erste Spalte', () => {
    const rows = compareVariants([a, b, c], 'c');
    expect(row(rows, 'GFA').cells.map((x) => x.deviation)).toEqual(['up', 'up', 'ref']);
    expect(rows.some((r) => r.metric.key === 'PARKING_REQUIRED')).toBe(false);
    expect(rows.some((r) => r.metric.key === 'SCR')).toBe(false);
    expect(compareVariants([a, b], 'x')[0].cells[0].deviation).toBe('ref');
    expect(compareVariants([], null)).toEqual([]);
  });

  it('Stellplatzbilanz nur mit Soll', () => {
    const d = { id: 'd', stats: stats({ parking: 90, required: 100 }) };
    const rows = compareVariants([a, d], 'a');
    expect(row(rows, 'PARKING_BALANCE').cells.map((x) => x.value)).toEqual([undefined, -10]);
    expect(row(rows, 'PARKING_BALANCE').cells[1].deviation).toBe('none');
  });
});

describe('compareVariants – Solar (Dok. 129 S3)', () => {
  it('zeigt Leistung und Ertrag je Variante, ohne Solar keine Zeile', () => {
    const a = { id: 'a', stats: { ...stats({ gfa: 1000 }), solar: { kwp: 78, mwh: 68.6 } } };
    const b = { id: 'b', stats: { ...stats({ gfa: 1200 }), solar: { kwp: 90, mwh: null } } };
    const rows = compareVariants([a, b], 'a').filter((r) => r.metric.group === 'energy');
    expect(rows.map((r) => r.metric.key)).toEqual(['SOLAR_KWP', 'SOLAR_MWH']);
    expect(rows[0]!.cells.find((c) => c.id === 'b')?.value).toBe(90);
    expect(compareVariants([{ id: 'x', stats: stats({ gfa: 1 }) }], 'x').some((r) => r.metric.group === 'energy')).toBe(false);
  });
});
