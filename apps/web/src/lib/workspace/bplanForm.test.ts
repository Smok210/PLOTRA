import { describe, expect, it } from 'vitest';
import { parseDecimal, roman } from './bplanForm';

describe('bplanForm', () => {
  it('liest Dezimalkomma und -punkt, weist anderes ab', () => {
    expect(parseDecimal('0,4')).toBe(0.4);
    expect(parseDecimal(' 1.25 ')).toBe(1.25);
    expect(parseDecimal('12')).toBe(12);
    expect(parseDecimal('1 250')).toBe(1250);
    expect(parseDecimal('III')).toBeNull();
    expect(parseDecimal('-1')).toBeNull();
    expect(parseDecimal('1,2,3')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
  it('römische Geschosszahlen', () => {
    expect([1, 3, 4, 5, 9, 14, 20].map(roman)).toEqual(['I', 'III', 'IV', 'V', 'IX', 'XIV', 'XX']);
    expect(roman(45)).toBe('45');
  });
});
