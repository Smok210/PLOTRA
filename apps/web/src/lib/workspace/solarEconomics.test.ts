import { describe, expect, it } from 'vitest';
import { blendedCt, costPerKwp, SOLAR_TARIFFS } from './solarTariffs';
import { monthlyYield, solarEconomics } from './solarEconomics';
import type { RoofFace, SolarResult } from './solar';

const face = (id: string, buildingId: string, kwh: number): RoofFace => ({
  id, buildingId, blockIndex: null, kind: 'flat', area: 100, usable: 90, tilt: 0, azimuth: 180, factor: 1, kwh, suitable: true, z: 10, tris: []
});
function result(kwp: number, kwh = 900): SolarResult {
  const f = face('f1', 'b1', kwh);
  return {
    faces: [f], used: [{ face: f, kwp, moduleArea: kwp / 0.21 }], moduleArea: kwp / 0.21, kwp, grossRoof: 500, suitableRoof: 400, factor: 1,
    kwhYear: kwp * kwh, specific: kwh, duty: null, perBuilding: [{ buildingId: 'b1', kwp, moduleArea: kwp / 0.21 }]
  };
}

describe('solarTariffs', () => {
  it('blends the size bands by capacity share (§ 48 Abs. 2 EEG)', () => {
    expect(blendedCt(SOLAR_TARIFFS.partial, 10)).toBeCloseTo(7.7);
    // 30 kWp: 10 × 7.70 + 20 × 6.66
    expect(blendedCt(SOLAR_TARIFFS.partial, 30)).toBeCloseTo((10 * 7.7 + 20 * 6.66) / 30);
    expect(blendedCt(SOLAR_TARIFFS.full, 100)).toBeCloseTo((10 * 12.22 + 90 * 10.24) / 100);
  });
  it('cost per kWp falls with size', () => {
    expect(costPerKwp(5)).toBe(1410);
    expect(costPerKwp(30)).toBe(1010);
    expect(costPerKwp(100)).toBeLessThan(costPerKwp(30));
    expect(costPerKwp(2000)).toBe(850);
  });
});

describe('solarEconomics', () => {
  it('feed-in: yield × blended full feed-in rate, simple payback', () => {
    const e = solarEconomics(result(30), { mode: 'feed-in' })!;
    const ct = blendedCt(SOLAR_TARIFFS.full, 30);
    expect(e.revenue).toBeCloseTo((30 * 900 * ct) / 100);
    expect(e.investment).toBe(30 * 1010);
    expect(e.payback).toBeCloseTo(e.investment / (e.revenue - e.operating));
  });
  it('tenant electricity earns more than feed-in', () => {
    const a = solarEconomics(result(60), { mode: 'feed-in' })!;
    const b = solarEconomics(result(60), { mode: 'tenant' })!;
    expect(b.revenue).toBeGreaterThan(a.revenue);
  });
  it('above 100 kWp: direct marketing; own cost per kWp wins', () => {
    const e = solarEconomics(result(200), { mode: 'feed-in', costPerKwp: 1000 })!;
    expect(e.investment).toBe(200_000);
    expect(e.lines.some((l) => l.text.startsWith('Above 100 kWp'))).toBe(true);
  });
  it('no yield → no economics', () => {
    expect(solarEconomics({ ...result(30), kwhYear: null }, { mode: 'feed-in' })).toBeNull();
  });
  it('monthly yield sums to the yearly yield and follows PVGIS', () => {
    const r = result(10, 1000);
    const monthly = [10, 20, 30, 40, 50, 60, 60, 50, 40, 30, 20, 10];
    const m = monthlyYield(r, { source: 'pvgis', complete: true, lat: 51, yields: [{ tilt: 10, azimuth: 90, kwhPerKwp: 900, monthly }, { tilt: 10, azimuth: 270, kwhPerKwp: 900, monthly }] } as never, 'east-west')!;
    expect(m.reduce((s, x) => s + x, 0)).toBeCloseTo(10_000);
    expect(m[5]! / m[0]!).toBeCloseTo(6);
  });
});
