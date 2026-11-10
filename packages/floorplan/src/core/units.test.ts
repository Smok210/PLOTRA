import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ceilTo, floorTo, m2, mm, roundScore, roundTo, toM } from './units';

describe('units', () => {
  it('mm/toM convert metres and millimetres', () => {
    expect(mm(1.25)).toBe(1250);
    expect(mm(0.125)).toBe(125);
    expect(mm(2.4)).toBe(2400);
    expect(mm(0.1 + 0.2)).toBe(300);
    expect(Object.is(mm(-0.0001), 0)).toBe(true);
    expect(toM(12300)).toBe(12.3);
  });
  it('m2 rounds mm² to 4 decimals', () => {
    expect(m2(14_250_000)).toBe(14.25);
    expect(m2(123_456_789)).toBe(123.4568);
    expect(m2(0)).toBe(0);
  });
  it('grid rounding', () => {
    expect(floorTo(1249)).toBe(1125);
    expect(ceilTo(1126)).toBe(1250);
    expect(roundTo(1187)).toBe(1125);
    expect(roundTo(1188)).toBe(1250);
    expect(floorTo(-1)).toBe(-125);
    expect(Object.is(ceilTo(-1), 0)).toBe(true);
    expect(roundTo(1874, 625)).toBe(1875);
    expect(() => floorTo(10, 0)).toThrow(RangeError);
  });
  it('roundScore removes float noise', () => {
    expect(roundScore(0.1 + 0.2)).toBe(0.3);
    expect(roundScore(1 / 3)).toBe(0.333333333);
  });
  it('property: floorTo ≤ x ≤ ceilTo, both on grid, within one grid step', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e7, max: 1e7 }), fc.constantFrom(125, 625, 1250), (x, g) => {
        const f = floorTo(x, g);
        const c = ceilTo(x, g);
        const r = roundTo(x, g);
        expect(f % g === 0 || Object.is(f % g, -0)).toBe(true);
        expect(f <= x && x <= c).toBe(true);
        expect(c - f === 0 || c - f === g).toBe(true);
        expect(Math.abs(r - x) <= g / 2).toBe(true);
      }),
    );
  });
});
