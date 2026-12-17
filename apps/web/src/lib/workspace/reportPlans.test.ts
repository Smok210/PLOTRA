// Grundrisse im Bericht (Nutzer 17.12.2026): Geschosse zusammenfassen, Wohnungen zählen, Legende je Farbmodus.
import { describe, expect, it } from 'vitest';
import { chunk, defaultLook, groupFloors, labelsOf, planLegend, planSettingsOf, sheetCols, sheetLegend, unitSummary } from './reportPlans';
import type { FpVariant } from './floorPlanDto';

const room = (type: string) => ({ type, label: type, areaM2: 10, polygon: [] });
const v = { units: [
  { index: 0, unitType: '2Zi', woflvM2: 55, persons: 2, polygon: [], rooms: [room('WOHNEN'), room('SCHLAFEN'), room('BAD')], freisitze: [{ kind: 'loggia', polygon: [], areaM2: 6 }] },
  { index: 1, unitType: '2Zi', woflvM2: 61, persons: 2, polygon: [], rooms: [room('WOHNKUECHE'), room('DIELE')], freisitze: [] },
  { index: 2, unitType: '4Zi', woflvM2: 92, persons: 4, polygon: [], rooms: [room('KUECHE')], freisitze: [] },
  { index: 3, unitType: '1Zi', woflvM2: 120, persons: 0, polygon: [], rooms: [], freisitze: [], name: 'Gewerbe 1' }
] } as unknown as FpVariant;
const items = [{ blockIndex: 0, variant: v }];
const order = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];

describe('Grundrisse im Bericht', () => {
  it('fasst gleiche Geschosse hintereinander zusammen', () => {
    const sig = (f: number) => (f <= 3 ? 'a' : f === 4 ? 'b' : 'a');
    expect(groupFloors([1, 2, 3, 4, 5], sig)).toEqual([[1, 2, 3], [4], [5]]);
    expect(groupFloors([1, 3], () => 'a')).toEqual([[1], [3]]);
  });
  it('zählt Wohnungen nach Typ, ohne Gewerbe', () => {
    expect(unitSummary(items, order)).toEqual([
      { type: '1-bed', n: 2, sum: 116 },
      { type: '3-bed', n: 1, sum: 92 }
    ]);
  });
  it('Legende folgt dem Farbmodus', () => {
    expect(planLegend(items, 'units', (t) => `c-${t}`, order).map((l) => l.label)).toEqual(['1-bed', '3-bed']);
    expect(planLegend(items, 'rooms', () => '', order).map((l) => l.label)).toEqual(['Living / dining', 'Kitchen', 'Bedroom', 'Bath / WC', 'Hall / corridor', 'Balcony / loggia']);
    expect(planLegend(items, 'none', () => '', order)).toEqual([]);
  });
  it('Einstellungen robust lesen, alter Stand „Schema“ wird mehrere je Blatt', () => {
    expect(planSettingsOf({ perSheet: 4, picks: ['a', 3], looks: { a: { detail: 'furnished', colors: 'rooms' }, b: { detail: 'x', colors: 'units' } } })).toEqual({ perSheet: 4, picks: ['a'], looks: { a: { detail: 'furnished', colors: 'rooms' } } });
    expect(planSettingsOf({ depth: 'schematic' }).perSheet).toBe(9);
    expect(planSettingsOf(null)).toEqual({ perSheet: 1, picks: null, looks: {} });
  });
  it('Vorgaben je Geschoss: EG nach Raumart, UG ohne Farben, OG nach Wohnungsgröße', () => {
    expect(defaultLook(0, 1)).toEqual({ detail: 'detailed', colors: 'rooms' });
    expect(defaultLook(-1, 1).colors).toBe('none');
    expect(defaultLook(2, 1).colors).toBe('units');
    expect(defaultLook(2, 4).detail).toBe('schematic');
    expect(labelsOf({ detail: 'schematic', colors: 'units' })).toBe('none');
    expect(labelsOf({ detail: 'detailed', colors: 'units' })).toBe('units');
    expect(labelsOf({ detail: 'detailed', colors: 'none' })).toBe('rooms');
    expect(labelsOf({ detail: 'furnished', colors: 'units' })).toBe('rooms');
  });
  it('Layout: Blätter und Spalten', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect([1, 2, 4, 5, 9].map(sheetCols)).toEqual([1, 2, 2, 3, 3]);
  });
  it('gemeinsame Legende eines Blatts ohne Doppelte', () => {
    const l = sheetLegend([{ items, colors: 'units' }, { items, colors: 'units' }, { items, colors: 'rooms' }], () => '#000', order).map((x) => x.label);
    expect(l).toEqual(['1-bed', '3-bed', 'Living / dining', 'Kitchen', 'Bedroom', 'Bath / WC', 'Hall / corridor', 'Balcony / loggia']);
  });
});
