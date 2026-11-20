import { describe, expect, it } from 'vitest';
import { parkingLayout } from '../src/parking.js';
import { rect, run } from './helpers.js';

const parkings = (r: ReturnType<typeof run>) => r.result.plotraObjects.filter((o) => o.type === 'parking') as any[];
const msg = (r: ReturnType<typeof run>, re: RegExp) => r.result.messages.find((m) => re.test(m.message))?.message;

describe('planned parking', () => {
  it('surface parking on the free land meets the demand (units × ratio)', () => {
    const r = run(rect(120, 80), { plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 0.5, targetFloorAreaRatio: 1.2, setbackRules: { enabled: false } } as any);
    const ps = parkings(r);
    expect(ps.length).toBeGreaterThan(0);
    expect(ps.every((p) => p.properties.type === 'ground-parking')).toBe(true);
    const m = msg(r, /^Parking: \d+ of \d+ required spots provided\.$/)!;
    const [, got, need] = m.match(/(\d+) of (\d+)/)!.map(Number);
    expect(need).toBeGreaterThan(0);
    expect(got).toBeGreaterThanOrEqual(need);
    // the layout of the generated objects gives the reported spots
    const counted = ps.reduce((s, p) => s + parkingLayout(p.footprint.polygon, p.properties).spotCount, 0);
    expect(counted).toBe(got);
    expect(ps[0].properties.requiredSpots).toBe(need);
  });
  it('underground garage with ramp and cores, levels from the demand', () => {
    const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as any);
    const g = parkings(r).find((p) => p.properties.type === 'underground-parking');
    expect(g).toBeTruthy();
    expect(g.properties.garage.ramp).toHaveLength(4);
    expect(g.properties.garage.cores.length).toBeGreaterThan(0);
    expect(g.properties.numberOfStoreys).toBeGreaterThanOrEqual(1);
    expect(g.properties.numberOfStoreys).toBeLessThanOrEqual(3);
    const m = msg(r, /required spots provided/)!;
    const [, got, need] = m.match(/(\d+) of (\d+)/)!.map(Number);
    // counted like the statistics: the 1st basement without the cellar zone of the buildings above (basement.ts)
    expect(got).toBe(r.stat('UNDERGROUND_PARKING_SPOTS'));
    expect(got).toBeLessThanOrEqual(g.properties.garage.spotsPerLevel * g.properties.numberOfStoreys);
    if (!g.properties.garage.limited) expect(got).toBeGreaterThanOrEqual(need);
  });
  it('the level limit caps the garage and reports the shortfall', () => {
    const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 3, maxUndergroundLevels: 1, setbackRules: { enabled: false } } as any);
    const g = parkings(r).find((p) => p.properties.type === 'underground-parking');
    expect(g.properties.numberOfStoreys).toBe(1);
    expect(g.properties.garage.limited).toBe(true);
    expect(msg(r, /limited to 1 level/)).toBeTruthy();
    const [, got, need] = msg(r, /required spots provided/)!.match(/(\d+) of (\d+)/)!.map(Number);
    expect(got).toBeLessThan(need);
  });
});

import { convexOverlap, garageLayout, planGarage, rampZones } from '../src/garage.js';

describe('underground garage layout', () => {
  const zone = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }];
  const core = (x: number, y: number) => [{ x, y }, { x: x + 5, y }, { x: x + 5, y: y + 6 }, { x, y: y + 6 }];
  const cores = [core(20, 25), core(55, 27), core(2, 2)];
  const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };

  it('no spot overlaps a core, the ramp zones or another spot', () => {
    const plan = planGarage(zone, cores, [[{ x: 0, y: 0 }, { x: 80, y: 0 }]], 500, 3, props)!;
    expect(plan.ramp).toHaveLength(4);
    // ramp starts at the street edge (y = 0)
    expect(Math.abs(plan.ramp![0].y) + Math.abs(plan.ramp![1].y)).toBeLessThan(1e-6);
    const l = garageLayout(zone, cores, plan.ramp, props);
    expect(l.spots.length).toBe(plan.spotsPerLevel);
    expect(l.spots.length).toBeGreaterThan(100);
    const z = rampZones(plan.ramp!, 6.5);
    for (const s of l.spots) {
      for (const c of cores) expect(convexOverlap(s, c, 0.01)).toBe(false);
      expect(convexOverlap(s, z.occupied, 0.01)).toBe(false);
    }
    for (let i = 0; i < l.spots.length; i++) for (let j = i + 1; j < l.spots.length; j++) expect(convexOverlap(l.spots[i], l.spots[j], 0.01)).toBe(false);
  });

  it('no drive aisle in front of a spot runs into a core', () => {
    const l = garageLayout(zone, cores, null, props);
    for (const s of l.spots) {
      const back = { x: s[3].x - s[0].x, y: s[3].y - s[0].y };
      const len = Math.hypot(back.x, back.y);
      const f = [s[0], s[1], { x: s[1].x - (back.x / len) * 6.5, y: s[1].y - (back.y / len) * 6.5 }, { x: s[0].x - (back.x / len) * 6.5, y: s[0].y - (back.y / len) * 6.5 }];
      for (const c of cores) expect(convexOverlap(f, c, 0.01)).toBe(false);
    }
  });

  it('cores cost spots: fewer spots with cores than without', () => {
    const without = garageLayout(zone, [], null, props).spots.length;
    const withCores = garageLayout(zone, cores, null, props).spots.length;
    expect(withCores).toBeLessThan(without);
    // 80 × 60 m: ring of wall spots + 3 inner double rows – plausible order of magnitude
    expect(without).toBeGreaterThan(120);
    expect(without).toBeLessThan(200);
  });
});

import { planGarageSized } from '../src/garage.js';
import { polygonArea, polygonInside } from '../src/geometry.js';

describe('garage sized to the demand', () => {
  const zone = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }];
  // a block of 40 × 30 m in the middle
  const parts = [[{ x: 40, y: 25 }, { x: 80, y: 25 }, { x: 80, y: 55 }, { x: 40, y: 55 }]];
  const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };
  const street: [any, any][] = [[{ x: 0, y: 0 }, { x: 120, y: 0 }]];
  it('few spots needed → smaller than the building rectangle, demand still met', () => {
    const g = planGarageSized(zone, parts, [], street, 15, 2, props)!;
    expect(g.spots).toBeGreaterThanOrEqual(15);
    expect(g.levels).toBe(1);
    expect(Math.abs(polygonArea(g.polygon))).toBeLessThan(40 * 30);
  });
  it('more spots than the building holds → grows beyond it but stays inside the zone, one level first', () => {
    const g = planGarageSized(zone, parts, [], street, 120, 2, props)!;
    expect(g.levels).toBe(1);
    expect(g.spots).toBeGreaterThanOrEqual(120);
    expect(Math.abs(polygonArea(g.polygon))).toBeGreaterThan(40 * 30);
    expect(polygonInside(g.polygon, zone, 0.05)).toBe(true);
    // and smaller than the whole zone
    expect(Math.abs(polygonArea(g.polygon))).toBeLessThan(120 * 80);
  });
  it('more than the zone holds on one level → second level, then the limit', () => {
    // das Rasterlayout (20.11.2026) bringt auf 120 × 80 m rund 400 Plätze je Ebene unter
    const g2 = planGarageSized(zone, parts, [], street, 600, 2, props)!;
    expect(g2.levels).toBe(2);
    const g1 = planGarageSized(zone, parts, [], street, 1200, 2, props)!;
    expect(g1.limited).toBe(true);
  });
});
