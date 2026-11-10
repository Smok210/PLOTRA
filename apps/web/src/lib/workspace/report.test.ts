import { describe, expect, it } from 'vitest';
import { areaChain, buildingRows, niceMax, siteTargets, siteUse } from './report';
import type { Areas } from './statistics';
import type { PlotraObject } from '../types';

const areas = (p: Partial<Areas>): Areas => ({ grossFloorArea: 0, grossInternalArea: 0, netInternalArea: 0, averageUnitSize: 0, footprintArea: 0, parkArea: 0, roadArea: 0, parkingArea: 0, ...p });
const zone = (id: string, w: number, h: number, type = 'generative-zone'): PlotraObject =>
  ({ id, type: 'zone', footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: false, isVisible: true, type, name: id } }) as PlotraObject;

describe('siteUse', () => {
  it('splits the plot into uses plus the open remainder, shares add up to 1', () => {
    const u = siteUse(areas({ siteArea: 1000, footprintArea: 300, parkingArea: 100, roadArea: 50, parkArea: 150, openArea: 400 }));
    expect(u.segments.map((s) => s.key)).toEqual(['built', 'parking', 'road', 'park', 'open']);
    expect(u.segments.at(-1)).toMatchObject({ value: 400, rest: true });
    expect(u.segments.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
  });
  it('drops empty uses and has no remainder without a plot', () => {
    const u = siteUse(areas({ footprintArea: 200 }));
    expect(u.segments.map((s) => s.key)).toEqual(['built']);
    expect(u.area).toBeUndefined();
    expect(u.segments[0].share).toBe(1);
  });
  it('never exceeds 100 % when the uses overlap the plot', () => {
    const u = siteUse(areas({ siteArea: 100, footprintArea: 80, parkingArea: 60 }));
    expect(u.total).toBe(140);
    expect(u.segments.every((s) => s.share <= 1)).toBe(true);
    expect(u.segments.some((s) => s.rest)).toBe(false);
  });
});

describe('areaChain', () => {
  it('relates internal and usable area to the gross floor area', () => {
    const c = areaChain(areas({ grossFloorArea: 1000, grossInternalArea: 900, netInternalArea: 720 }));
    expect(c.map((r) => r.share)).toEqual([1, 0.9, 0.72]);
    expect(c.map((r) => r.label)).toEqual(['BGF', expect.any(String), 'NUF']);
  });
  it('is zero without buildings', () => {
    expect(areaChain(areas({})).every((r) => r.share === 0)).toBe(true);
  });
});

describe('buildingRows', () => {
  it('ranks by gross floor area and keeps the object order as number', () => {
    const rows = buildingRows({ buildings: [{ buildingId: 'a', gfa: 100, nia: 70, units: 2, floors: 3 }, { buildingId: 'b', gfa: 400, nia: 300, units: 8, floors: 5 }] });
    expect(rows.map((r) => [r.id, r.no])).toEqual([['b', 2], ['a', 1]]);
  });
});

describe('siteTargets', () => {
  it('weights the generator targets by zone area', () => {
    const objects = [zone('z1', 10, 10), zone('z2', 30, 10), zone('s', 100, 100, 'site-boundary')];
    const tg = siteTargets(objects, [
      { parcelId: 'z1', inputs: { targetFloorAreaRatio: 1, averageNumberOfFloorsMin: 2, averageNumberOfFloorsMax: 4, targetParkingRatio: 1 } },
      { parcelId: 'z2', inputs: { targetFloorAreaRatio: 2, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 8, targetParkingRatio: 0.5 } }
    ])!;
    expect(tg.area).toBe(400);
    expect(tg.far).toBeCloseTo(1.75);
    expect(tg.gfa).toBeCloseTo(700);
    expect(tg.scrMin).toBeCloseTo(0.25);
    expect(tg.scrMax).toBeCloseTo(0.5);
    expect(tg.parkingRatio).toBeCloseTo(0.625);
  });
  it('is limited to one zone and null without generative zones', () => {
    const objects = [zone('z1', 10, 10), zone('z2', 30, 10)];
    expect(siteTargets(objects, [{ parcelId: 'z1', inputs: { targetFloorAreaRatio: 1.2 } }], 'z1')!.far).toBeCloseTo(1.2);
    expect(siteTargets([zone('s', 10, 10, 'site-boundary')], [])).toBeNull();
  });
});

describe('niceMax', () => {
  it('rounds up to 1, 2, 2.5, 5 × 10ⁿ', () => {
    expect([0.31, 1.2, 2.2, 3, 7, 0].map(niceMax)).toEqual([0.5, 2, 2.5, 5, 10, 1]);
  });
});
