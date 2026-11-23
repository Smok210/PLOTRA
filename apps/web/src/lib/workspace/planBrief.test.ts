import { describe, expect, it } from 'vitest';
import { roman, samePlan } from './planBrief.svelte';

describe('Steckbrief am Klickpunkt', () => {
  it('erkennt denselben Plan an der Nummer oder am enthaltenen Namen', () => {
    expect(samePlan('Bebauungsplan Nr. 3052 Nicolaistraße', 'Dresden-Altstadt II Nr. 33 – Nicolaistraße (3052)')).toBe(true);
    expect(samePlan('Testplan Neustadt Nr. 1', 'Dresden-Neustadt Nr. 47 – Alter Leipziger Bahnhof - Süd (3093)')).toBe(false);
    expect(samePlan('Niendorf 17', 'Niendorf17')).toBe(true);
    expect(samePlan('B-Plan 129.3', 'Gewerbegebiet (129,3)')).toBe(true);
    expect(samePlan(undefined, 'x')).toBe(false);
  });
  it('schreibt Vollgeschosse römisch', () => {
    expect([1, 3, 4, 9, 14].map(roman)).toEqual(['I', 'III', 'IV', 'IX', 'XIV']);
    expect(roman(2.5)).toBe('2.5');
  });
});
