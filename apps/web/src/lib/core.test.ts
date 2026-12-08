import { describe, expect, it } from 'vitest';
import { clamp, clampStep, roundDisplay, formatNumber, normalizeNumberInput } from './util/math';
import { setLocale } from './i18n/index.svelte';
import { farFromGfa, gfaFromFar, targetRange, validateTargets, validateUnitDistribution, DEFAULT_GENERATION_INPUTS } from './far';
import { sunPosition, localTimeToUTC } from './solar';
import { polygonArea, polylineToPolygon, lonLatToLocal, localToLonLat } from './util/geo';

describe('clamp', () => {
  it('clamps floors to 1..20 like the detailed building panel', () => {
    expect(clamp(25, 1, 20)).toBe(20);
    expect(clamp(0, 1, 20)).toBe(1);
    expect(clamp(7, 1, 20)).toBe(7);
    expect(clamp(Number.NaN, 1, 20)).toBe(1);
  });
  it('floor height 2..6 step 0.1', () => {
    expect(clampStep(3.24, 2, 6, 0.1)).toBe(3.2);
    expect(clampStep(6.7, 2, 6, 0.1)).toBe(6);
    expect(clampStep(1.2, 2, 6, 0.1)).toBe(2);
  });
  it('rounds statistics (decimalPlaces -1 → tens)', () => {
    expect(roundDisplay(15369, -1)).toBe('15370');
    expect(formatNumber(15369, -1)).toBe('15,370');
    expect(formatNumber(12287, -1)).toBe('12,290');
    expect(formatNumber(2562.4, 0)).toBe('2,562');
  });
  it('groups thousands like plotra.ai in German and reads them back', async () => {
    await setLocale('de', false);
    try {
      expect(formatNumber(10965, 0)).toBe('10.965');
      expect(formatNumber(-2070, 0)).toBe('-2.070');
      expect(formatNumber(1234.5, 1)).toBe('1.234,5');
      expect(normalizeNumberInput('10.965')).toBe('10965');
      expect(normalizeNumberInput('1.234,5')).toBe('1234.5');
      expect(normalizeNumberInput('3,5')).toBe('3.5');
      expect(normalizeNumberInput('3.5')).toBe('3.5');
    } finally {
      await setLocale('en', false);
    }
  });
});

describe('GFA ⇄ FAR coupling', () => {
  it('GFA = FAR × zone area and back', () => {
    expect(gfaFromFar(3, 2400)).toBe(7200);
    expect(farFromGfa(7200, 2400)).toBe(3);
    expect(farFromGfa(100, 0)).toBe(0);
    // example: zone ≈ 1630.3 m², FAR 3.0 → GFA ≈ 4891
    expect(Math.round(gfaFromFar(3, 1630.33))).toBe(4891);
  });
  it('target range with defaults (FAR 3, 5–12 floors)', () => {
    const r = targetRange(DEFAULT_GENERATION_INPUTS, 10000);
    expect(r.scrBot).toBeCloseTo(0.25);
    expect(r.scrTop).toBeCloseTo(0.6);
    expect(r.maxNumberOfStories).toBe(33); // Geschosshöhe 3,0 m (Nutzer 13.11.2026)
    expect(r.avgFloorHeightBot).toBeCloseTo(16);
    expect(r.avgFloorHeightTop).toBeCloseTo(37);
  });
  it('validates avg floors range 3–15 and SCR ≤ 1', () => {
    const errs = validateTargets({ ...DEFAULT_GENERATION_INPUTS, averageNumberOfFloorsMin: 2, averageNumberOfFloorsMax: 16 }, 4000);
    expect(errs.map((e) => e.text)).toContain('Avg. floors must be at least 3.');
    expect(errs.map((e) => e.text)).toContain('Avg. floors can not exceed 15.');
    const scr = validateTargets({ ...DEFAULT_GENERATION_INPUTS, targetFloorAreaRatio: 8, averageNumberOfFloorsMin: 5 }, 4000);
    expect(scr.some((e) => e.text === 'SCR cannot exceed 1.0.')).toBe(true);
  });
  it('unit distribution must sum to 100', () => {
    expect(validateUnitDistribution([{ name: 'Studio', percentage: 50 }, { name: '1-bed', percentage: 40 }])).toBe('Total must be 100%');
    expect(validateUnitDistribution([{ name: 'Studio', percentage: 60 }, { name: '1-bed', percentage: 40 }])).toBeNull();
  });
});

describe('solar position', () => {
  it('summer solstice noon in Dresden is high in the south', () => {
    // 21 June 2026, solar noon Dresden (51.05N 13.74E) ≈ 11:07 UTC → max altitude 90 − 51.05 + 23.44 ≈ 62.4°
    const p = sunPosition(new Date(Date.UTC(2026, 5, 21, 11, 7)), 51.05, 13.74);
    expect(p.altitude).toBeGreaterThan(61.9);
    expect(p.altitude).toBeLessThan(62.8);
    expect(p.azimuth).toBeGreaterThan(160);
    expect(p.azimuth).toBeLessThan(185);
  });
  it('sun is below the horizon at midnight and rises in the east', () => {
    const night = sunPosition(new Date(Date.UTC(2026, 5, 21, 22, 0)), 51.05, 13.74);
    expect(night.altitude).toBeLessThan(0);
    const morning = sunPosition(new Date(Date.UTC(2026, 2, 20, 6, 0)), 51.05, 13.74);
    expect(morning.azimuth).toBeGreaterThan(70);
    expect(morning.azimuth).toBeLessThan(110);
  });
  it('local time conversion uses longitude-based zone', () => {
    const d = localTimeToUTC(2026, 5, 21, 12 * 60, 13.74);
    expect(d.getUTCHours()).toBe(11);
  });
});

describe('geometry', () => {
  it('polygon area and polyline buffer', () => {
    expect(polygonArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }])).toBe(50);
    const poly = polylineToPolygon([{ x: 0, y: 0 }, { x: 20, y: 0 }], 13, 'center');
    expect(polygonArea(poly)).toBeCloseTo(260);
  });
  it('lon/lat round trip', () => {
    const ref: [number, number] = [13.76, 51.07];
    const p = lonLatToLocal(13.765, 51.072, ref);
    const [lon, lat] = localToLonLat(p, ref);
    expect(lon).toBeCloseTo(13.765, 8);
    expect(lat).toBeCloseTo(51.072, 8);
  });
});

import { creditLevel } from './util/credit';
describe('credit meter colour', () => {
  it('matches the expected levels', () => {
    expect(creditLevel(23 / 50)).toBe('medium');
    expect(creditLevel(21 / 50)).toBe('medium');
    expect(creditLevel(13 / 50)).toBe('low');
    expect(creditLevel(50 / 50)).toBe('high');
  });
});

import { mixCompliance } from './workspace/statistics';
describe('unit mix compliance (statistics panel)', () => {
  it('is the overlap of target and actual shares; rows only for used types', () => {
    const target = [{ name: 'Studio', percentage: 20 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 30 }, { name: '3-bed', percentage: 10 }, { name: '4-bed', percentage: 0 }];
    const m = mixCompliance({ Studio: 0, '1-bed': 36, '2-bed': 50, '3-bed': 14, '4-bed': 0 }, target);
    expect(m.compliance).toBeCloseTo(0.76, 6);
    expect(m.rows.map((r) => r.type)).toEqual(['Studio', '1-bed', '2-bed', '3-bed']);
    expect(mixCompliance({}, target).compliance).toBe(0);
  });
});
