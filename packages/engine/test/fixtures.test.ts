/**
 * Regression tests for the probe fixtures A1…K1.
 * Tolerances instead of equality.
 */
import { describe, expect, it } from 'vitest';
import { TOO_SMALL_MESSAGE, generateOnParcel, regenerateBuilding } from '../src/index.js';
import { makeZone } from './helpers.js';
import type { Building, PolylineFootprint } from '../src/types.js';
import {
  allInside,
  blocksOf,
  floorsOf,
  isClosed,
  isPointHouse,
  minBuildingDistance,
  polylineLen,
  rect,
  run,
  type Run,
} from './helpers.js';

const R6040 = rect(60, 40);
const R8060 = rect(80, 60);

function commonChecks(r: Run, lo = 5, hi = 12) {
  expect(r.result.success).toBe(true);
  expect(r.buildings.length).toBeGreaterThan(0);
  expect(allInside(r)).toBe(true);
  if (r.buildings.length > 1) expect(minBuildingDistance(r)).toBeGreaterThanOrEqual(4.4);
  for (const f of floorsOf(r)) {
    expect(Number.isInteger(f)).toBe(true);
    expect(f).toBeGreaterThanOrEqual(lo);
    expect(f).toBeLessThanOrEqual(hi);
  }
  for (const b of r.buildings) {
    expect(b.footprint.type).toBe('polyline');
    expect((b.footprint as PolylineFootprint).alignment).toBe('center');
    // per building one floor count (floors mixed per building, not per block)
    const fl = b.detailing.type === 'detailed' ? new Set(b.detailing.blocks.map((x) => x.numberOfFloors)) : new Set();
    expect(fl.size).toBe(1);
  }
}

describe('A – 60x40, FAR 3, defaults', () => {
  it('A1 hits the target FAR with a mix of typologies and underground parking', () => {
    const r = run(R6040);
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.buildings.length).toBeGreaterThanOrEqual(1);
    expect(r.buildings.length).toBeLessThanOrEqual(6);
    for (const b of r.buildings) expect([13, 18]).toContain((b.footprint as PolylineFootprint).width);
    expect(r.parkings).toHaveLength(1);
    expect(r.parkings[0].properties.type).toBe('underground-parking');
    const parkingArea = r.stat('DEDICATED_PARKING_AREA')!;
    expect(parkingArea).toBeGreaterThan(300); // reference 640 m²
    expect(parkingArea).toBeLessThan(1200);
    expect(r.trees.length).toBeLessThanOrEqual(3); // reference 0–1
  });

  it('A1/A2 same seed is fully deterministic', () => {
    const a = run(R6040, {}, { seed: 42 });
    const b = run(R6040, {}, { seed: 42 });
    expect(JSON.stringify(a.result)).toBe(JSON.stringify(b.result));
  });

  it('A2 variation 0 is fully deterministic across seeds (same KPIs and same arrangement)', () => {
    const gfas = new Set<number>();
    const layouts = new Set<string>();
    const floors = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const r = run(R6040, {}, { seed });
      gfas.add(Math.round(r.gfa));
      floors.add(floorsOf(r).join(','));
      layouts.add(
        r.buildings
          .map((b) => `${b.transformation.position.x.toFixed(1)},${b.transformation.position.y.toFixed(1)}`)
          .sort()
          .join('|'),
      );
    }
    expect(gfas.size).toBe(1);
    // with variation 0 the choice is no longer seeded: every seed yields the identical layout and storeys
    expect(layouts.size).toBe(1);
    expect(floors.size).toBe(1);
  });

  it('default seed is derived from the zone id', () => {
    const a = run(R6040, {}, { id: 'abc' });
    const b = run(R6040, {}, { id: 'abc' });
    expect(JSON.stringify(a.result)).toBe(JSON.stringify(b.result));
  });
});

describe('B – FAR variation on 60x40', () => {
  it('B1 FAR 1 → one small building (point house) at ≥ min floors', () => {
    const r = run(R6040, { targetFloorAreaRatio: 1 });
    commonChecks(r);
    expect(Math.abs(r.far - 1)).toBeLessThanOrEqual(0.3);
    expect(r.buildings.length).toBeLessThanOrEqual(2);
  });
  it('B2 FAR 2', () => {
    const r = run(R6040, { targetFloorAreaRatio: 2 });
    commonChecks(r);
    expect(Math.abs(r.far - 2)).toBeLessThanOrEqual(0.3);
  });
  it('B3 FAR 4', () => {
    const r = run(R6040, { targetFloorAreaRatio: 4 });
    commonChecks(r);
    expect(Math.abs(r.far - 4)).toBeLessThanOrEqual(0.3);
  });
  it('B4 FAR 6 → higher site coverage', () => {
    const r = run(R6040, { targetFloorAreaRatio: 6 });
    commonChecks(r);
    expect(Math.abs(r.far - 6)).toBeLessThanOrEqual(0.3);
    expect(r.stat('SITE_COVERAGE_RATIO')!).toBeGreaterThanOrEqual(0.5);
  });
});

describe('C – zone sizes', () => {
  it('C1 20x20 → one slab of 20 m', () => {
    const r = run(rect(20, 20));
    commonChecks(r);
    expect(r.buildings).toHaveLength(1);
    expect((r.buildings[0].footprint as PolylineFootprint).points).toHaveLength(2);
    expect(polylineLen(r.buildings[0])).toBeCloseTo(20, 0);
    expect(r.far).toBeGreaterThanOrEqual(2.5);
    expect(r.far).toBeLessThanOrEqual(4); // reference 3.3
  });
  it('C2 30x30 → one slab of 30 m split into two 15 m blocks', () => {
    const r = run(rect(30, 30));
    commonChecks(r);
    expect(r.buildings).toHaveLength(1);
    expect(polylineLen(r.buildings[0])).toBeCloseTo(30, 0);
    expect(blocksOf(r)).toHaveLength(2);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
  });
  it('C3 100x60', () => {
    const r = run(rect(100, 60));
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
  });
  it('C4 150x150 → elevated courtyard parking and ~25 trees', () => {
    // Hofgarage ausdrücklich (Standard ist seit 21.11.2026 die Tiefgarage)
    const r = run(rect(150, 150), { parkingSolution: ['underCourtyardParking', 'undergroundParking'] });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.parkings).toHaveLength(1);
    expect(r.parkings[0].properties.type).toBe('elevated-courtyard-parking');
    expect(r.trees.length).toBeGreaterThanOrEqual(15);
    expect(r.trees.length).toBeLessThanOrEqual(40);
  });
  it('C5 300x200 without site division → floors capped at the band maximum (hard band), target not forced, many trees', () => {
    const r = run(rect(300, 200), { parkingSolution: ['underCourtyardParking', 'undergroundParking'] }); // Hofgarage ausdrücklich (Standard: Tiefgarage)
    commonChecks(r); // hard band [5,12]: no soft override above averageNumberOfFloorsMax
    // the band maximum (12 storeys) is the hard cap: a big block cannot reach FAR 3 without exceeding it, so the
    // generator stops at 12 storeys and undershoots instead of silently building 15–16 (the old soft-max behaviour)
    expect(Math.max(...floorsOf(r))).toBe(12);
    expect(r.far).toBeGreaterThan(2);
    expect(r.far).toBeLessThanOrEqual(3 + 1e-6);
    expect(r.parkings[0].properties.type).toBe('elevated-courtyard-parking');
    expect(r.trees.length).toBeGreaterThanOrEqual(50);
    expect(r.trees.length).toBeLessThanOrEqual(120);
  });
});

describe('D – single typologies on 80x60', () => {
  it('D1 point houses only → AO4_a 19x18 near the corners', () => {
    const r = run(R8060, { pointHouseBuildings: true });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.buildings.length).toBeGreaterThanOrEqual(2);
    expect(r.buildings.length).toBeLessThanOrEqual(6);
    for (const b of r.buildings) {
      expect(isPointHouse(b)).toBe(true);
      expect((b.footprint as PolylineFootprint).width).toBe(18);
      expect(polylineLen(b)).toBeCloseTo(19, 1);
      expect(b.detailing.type === 'detailed' && b.detailing.blocks[0].typologyId).toBe('AO4_a');
    }
  });
  it('D2 slabs only → straight 2-point centrelines', () => {
    const r = run(R8060, { slabBuildings: true });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).points).toHaveLength(2);
    for (const bl of blocksOf(r)) {
      const L = Math.hypot(bl.centerline[1].x - bl.centerline[0].x, bl.centerline[1].y - bl.centerline[0].y);
      expect(L).toBeGreaterThanOrEqual(14);
      expect(L).toBeLessThanOrEqual(28.01);
    }
  });
  it('D3 L-shapes only → 3-point centrelines with a 22.7 m corner module', () => {
    const r = run(R8060, { lShapedBuildings: true });
    commonChecks(r);
    // reference missed the target here (5 f, FAR ~2.5)
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.6);
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).points).toHaveLength(3);
    const corners = blocksOf(r).filter((bl) => bl.typologyId.endsWith('_corner'));
    expect(corners.length).toBe(r.buildings.length);
    for (const c of corners) {
      expect(c.centerline).toHaveLength(3);
      const L = Math.hypot(c.centerline[1].x - c.centerline[0].x, c.centerline[1].y - c.centerline[0].y) + Math.hypot(c.centerline[2].x - c.centerline[1].x, c.centerline[2].y - c.centerline[1].y);
      expect(L).toBeGreaterThanOrEqual(22.6);
    }
  });
  it('D4 U-shape only → one 4-point building', () => {
    const r = run(R8060, { uShapedBuildings: true });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.buildings).toHaveLength(1);
    expect((r.buildings[0].footprint as PolylineFootprint).points).toHaveLength(4);
    expect(polylineLen(r.buildings[0])).toBeGreaterThan(150); // reference 194 m
  });
  it('D5 O-ring only → closed 5-point ring of 228 m with 4 corner modules', () => {
    const r = run(R8060, { oShapedBuildings: true });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.buildings).toHaveLength(1);
    const b = r.buildings[0];
    expect((b.footprint as PolylineFootprint).points).toHaveLength(5);
    expect(isClosed(b)).toBe(true);
    expect(polylineLen(b)).toBeCloseTo(228, 0);
    const corners = blocksOf(r).filter((bl) => bl.typologyId.endsWith('_corner'));
    expect(corners).toHaveLength(4);
    expect(new Set(corners.map((c) => c.typologyId))).toEqual(new Set(['AF3_c_corner', 'AF3_cm_corner']));
    // the ring centreline lies width/2 inside the zone edge (±33.5 / ±23.5)
    const pts = (b.footprint as PolylineFootprint).points.map((p) => ({ x: p.x + b.transformation.position.x, y: p.y + b.transformation.position.y }));
    for (const p of pts) {
      expect(Math.abs(Math.abs(p.x) - 33.5)).toBeLessThan(0.01);
      expect(Math.abs(Math.abs(p.y) - 23.5)).toBeLessThan(0.01);
    }
  });
  it('D6 all typologies selected → mixed result', () => {
    const r = run(R8060, { pointHouseBuildings: true, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    expect(r.buildings.length).toBeGreaterThanOrEqual(2);
  });
});

describe('E – floors and height', () => {
  it('E1 floors 8–8 → all blocks 8 floors', () => {
    const r = run(R8060, { averageNumberOfFloorsMin: 8, averageNumberOfFloorsMax: 8 });
    commonChecks(r, 8, 8);
    expect(new Set(floorsOf(r))).toEqual(new Set([8]));
  });
  it('E2 floors 3–15', () => {
    const r = run(R8060, { averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 15 });
    commonChecks(r, 3, 15);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
  });
  it('E3 maxHeight 20 m → at most 6 floors (4 + 5·3.2)', () => {
    const r = run(R8060, { maxHeight: 20 });
    commonChecks(r, 5, 6);
    for (const bl of blocksOf(r)) expect(bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight).toBeLessThanOrEqual(20 + 1e-9);
    expect(r.far).toBeLessThanOrEqual(3.3);
  });
  it('E3b very low maxHeight caps floors below the minimum', () => {
    const r = run(R6040, { maxHeight: 12 });
    expect(r.result.success).toBe(true);
    for (const f of floorsOf(r)) expect(f).toBeLessThanOrEqual(3);
  });
});

describe('F – volume priority', () => {
  const base = run(R8060);
  const avgFloors = (r: Run) => r.gfa / r.stat('FOOTPRINT_AREA')!;
  it('F1 sky view factor → point houses, taller buildings', () => {
    const r = run(R8060, { volumePriority: 'targetsAndSkyViewFactor' });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.4);
    expect(r.buildings.some(isPointHouse)).toBe(true);
    expect(avgFloors(r)).toBeGreaterThan(avgFloors(base));
  });
  it('F2 direct sun → fewer, taller buildings', () => {
    const r = run(R8060, { volumePriority: 'targetsAndDirectSun' });
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.4);
    expect(r.buildings.length).toBeLessThanOrEqual(base.buildings.length);
    expect(avgFloors(r)).toBeGreaterThan(avgFloors(base));
  });
});

describe('G – rotation and irregular polygons', () => {
  it('G1 rotated 30° → buildings inside the rotated zone, elevated courtyard parking', () => {
    const r = run(R8060, { parkingSolution: ['underCourtyardParking', 'undergroundParking'] }, { rotation: 30 }); // Hofgarage ausdrücklich (Standard: Tiefgarage)
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.3);
    for (const b of r.buildings) expect(b.transformation.rotation).toBe(0);
    expect(r.parkings[0]?.properties.type).toBe('elevated-courtyard-parking');
    // rotation-invariant KPIs
    const r0 = run(R8060);
    expect(Math.round(r.gfa)).toBe(Math.round(r0.gfa));
  });
  it('G1b zone position offset is applied to all generated objects', () => {
    const r = run(R6040, {}, { seed: 7 });
    const s = run(R6040, {}, { seed: 7, position: { x: 100, y: -50 } });
    expect(s.gfa).toBeCloseTo(r.gfa, 6);
    r.buildings.forEach((b, i) => {
      expect(s.buildings[i].transformation.position.x).toBeCloseTo(b.transformation.position.x + 100, 2);
      expect(s.buildings[i].transformation.position.y).toBeCloseTo(b.transformation.position.y - 50, 2);
    });
    expect(allInside(s)).toBe(true);
  });
  it('G2 triangle → slabs along the longest edges', () => {
    // Zeilen gewählt: ohne Wahl stünde an der spitzen Ecke ein Kopf (Dok. 121 K2, kopf.test.ts)
    const r = run(
      [
        { x: -40, y: -30 },
        { x: 40, y: -30 },
        { x: 0, y: 40 },
      ],
      { slabBuildings: true },
    );
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.4);
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).points.length).toBeLessThanOrEqual(3);
  });
  it('G3 L-shaped zone', () => {
    const r = run([
      { x: -40, y: -35 },
      { x: 40, y: -35 },
      { x: 40, y: -5 },
      { x: -10, y: -5 },
      { x: -10, y: 35 },
      { x: -40, y: 35 },
    ]);
    commonChecks(r);
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.4);
  });
});

describe('H – depth', () => {
  it('H1 depth 10 → Laubengang (automatisch unter 11 m), mit laubengang: false Generic_straight, width 10', () => {
    // 14.11.2026: unter 11 m Tiefe hatte die Engine keine Teilung (Generic); dort ist der Laubengang die naheliegende Typologie
    const r = run(R8060, { slabDepth: 10, slabBuildings: true });
    commonChecks(r);
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).width).toBe(10);
    for (const bl of blocksOf(r)) expect(bl.typologyId).toMatch(/^(LG[3-6]_a|Generic_straight)$/);
    expect(blocksOf(r).some((bl) => /^LG/.test(bl.typologyId))).toBe(true);
    const off = run(R8060, { slabDepth: 10, slabBuildings: true, laubengang: false });
    for (const bl of blocksOf(off)) expect(bl.typologyId).toBe('Generic_straight');
  });
  it('H2 depth 16 → Wohnen nur mit Mittelflur (16 m) oder als Spänner in 13,5 m (Nutzer 18.12.2026, kein Kern an der Fassade)', () => {
    const r = run(R8060, { slabDepth: 16, lDepth: 16, uDepth: 16, oDepth: 16, slabBuildings: true });
    commonChecks(r);
    for (const b of r.buildings) {
      const w = (b.footprint as PolylineFootprint).width;
      const ids = ((b.detailing as { blocks?: { typologyId: string }[] }).blocks ?? []).map((x) => x.typologyId);
      if (w > 14) expect(ids.every((id) => /^MG\d+_a$/.test(id) || id === 'AO4_a')).toBe(true);
      else expect(w).toBe(13.5);
    }
    expect(r.buildings.some((b) => ((b.detailing as { blocks?: { typologyId: string }[] }).blocks ?? []).some((x) => /^MG/.test(x.typologyId)))).toBe(true);
  });
  it('footprint width equals the depth input for every shape', () => {
    const r = run(R8060, { oShapedBuildings: true, oDepth: 14 });
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).width).toBe(14);
  });
});

describe('I – site division', () => {
  it('I1 300x200 with site division → many buildings and parking per block', () => {
    const r = run(rect(300, 200), { siteDivisionActive: true });
    commonChecks(r);
    expect(r.buildings.length).toBeGreaterThanOrEqual(10); // reference 26
    expect(r.parkings.length).toBeGreaterThanOrEqual(4); // reference 9
    expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.5);
    // streets stay free: no building closer than streetWidth/2 to a block border line between blocks is hard to test;
    // at least the buildings must not overlap
    expect(minBuildingDistance(r)).toBeGreaterThanOrEqual(4.4);
  });
});

describe('J – parking rules', () => {
  it('J1 targetParkingRatio 0 → no parking object', () => {
    expect(run(R8060, { targetParkingRatio: 0 }).parkings).toHaveLength(0);
  });
  it('J2 groundParking only → no parking object', () => {
    expect(run(R8060, { targetParkingRatio: 1, parkingSolution: ['groundParking'] }).parkings).toHaveLength(0);
  });
  it('J3 parkingGarage → underground parking ≈ units × ratio × 30 m²', () => {
    const r = run(R8060, { parkingSolution: ['parkingGarage'] });
    expect(r.parkings).toHaveLength(1);
    expect(r.parkings[0].properties.type).toBe('underground-parking');
    const units = r.stat('NUMBER_OF_APTS')!;
    expect(r.stat('DEDICATED_PARKING_AREA')!).toBeCloseTo(units * 0.3 * 30, 0);
    expect(r.stat('UNDERGROUND_PARKING_SPOTS')!).toBeCloseTo(units * 0.3, 1);
  });
});

describe('K – point house variants', () => {
  it('K1 pointHouse16m → 25 m double houses of two AO2_a blocks (12.5 m), width 16', () => {
    const r = run(R8060, { pointHouseBuildings: true, pointHouseVariant: 'pointHouse16m' });
    commonChecks(r);
    for (const b of r.buildings) {
      expect((b.footprint as PolylineFootprint).width).toBe(16);
      expect(polylineLen(b)).toBeCloseTo(25, 1);
      const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
      expect(blocks.map((x) => x.typologyId)).toEqual(['AO2_a', 'AO2_a']);
    }
  });
  it('pointHouse17m → 18x17', () => {
    const r = run(R8060, { pointHouseBuildings: true, pointHouseVariant: 'pointHouse17m' });
    for (const b of r.buildings) expect((b.footprint as PolylineFootprint).width).toBe(17);
  });
});

describe('too small', () => {
  it('14x14 zone → "too small" message', () => {
    const r = run(rect(14, 14));
    expect(r.result.success).toBe(false);
    expect(r.buildings).toHaveLength(0);
    expect(r.result.messages.map((m) => m.message)).toContain(TOO_SMALL_MESSAGE);
    expect(TOO_SMALL_MESSAGE).toBe('This zone is too small for automatic generation.');
  });
  it('long thin strip 100x12 is too small for a 13 m deep building', () => {
    const r = run(rect(100, 12));
    expect(r.result.success).toBe(false);
  });
});

describe('robustness (beyond the fixtures)', () => {
  const circle = (r: number, n: number) => Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / n), y: r * Math.sin((2 * Math.PI * i) / n) }));
  const shapes: Record<string, { x: number; y: number }[]> = {
    circle32: circle(50, 32),
    hexagon: circle(50, 6),
    clockwise: [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 70, y: 50 },
      { x: 70, y: 0 },
    ],
    irregular: [
      { x: 0, y: 0 },
      { x: 90, y: 5 },
      { x: 110, y: 70 },
      { x: 40, y: 95 },
      { x: -10, y: 60 },
    ],
  };
  for (const [name, poly] of Object.entries(shapes)) {
    it(`${name}: valid layout inside the (rotated) zone`, () => {
      const r = run(poly, {}, { rotation: 15, position: { x: 12, y: -7 } });
      commonChecks(r);
      expect(Math.abs(r.far - 3)).toBeLessThanOrEqual(0.5);
    });
  }
  it('unit mix approximates the target distribution (0/40/40/20/0)', () => {
    const r = run(rect(150, 150));
    const names = r.buildings.flatMap((b) =>
      b.detailing.type === 'detailed' ? b.detailing.meshDatas!.filter((m) => m.properties.type === 'apartment').map((m) => m.properties.unitTypeName) : [],
    );
    const share = (n: string) => names.filter((x) => x === n).length / names.length;
    expect(Math.abs(share('1-bed') - 0.4)).toBeLessThanOrEqual(0.12);
    expect(Math.abs(share('2-bed') - 0.4)).toBeLessThanOrEqual(0.12);
    // 0,15 statt 0,12 (12.11.2026, Dok. 41 Schritt 1e): die Teilung meidet Felder, für die der Grundrissgenerator nach
    // Messung keinen Grundriss findet. 4-Zi-Wohnungen sind als L-Feld am Kern und einseitig heute nicht planbar, ihr
    // Anteil weicht deshalb stärker vom Ziel ab (gemessen 0,133). Zurück auf 0,12, sobald die 4-Zi-Muster da sind (1f).
    expect(Math.abs(share('3-bed') - 0.2)).toBeLessThanOrEqual(0.15);
    expect(share('4-bed')).toBe(0);
  });
});

describe('variants per click', () => {
  it('different seeds with a score tolerance give different layouts close to the target', () => {
    const sigs = new Set<string>();
    for (let s = 1; s <= 8; s++) {
      const zone = makeZone(R6040);
      const result = generateOnParcel({ generativeZone: zone, inputs: {}, plotraObjects: [], seed: s * 7919, variation: 0.12 });
      const bs = result.plotraObjects.filter((o) => o.type === 'building') as Building[];
      expect(bs.length).toBeGreaterThan(0);
      sigs.add(bs.map((b) => (b.footprint as PolylineFootprint).points.map((p) => `${Math.round(p.x + b.transformation.position.x)},${Math.round(p.y + b.transformation.position.y)}`).join(' ')).sort().join('|'));
    }
    expect(sigs.size).toBeGreaterThan(1);
  });
});

describe('height profiles, coverage, high-rise', () => {
  const floorsOfRun = (r: ReturnType<typeof run>) => r.buildings.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((x) => x.numberOfFloors) : []));
  it('a strong height accent raises one section and lowers the others (floor area kept)', () => {
    const even = run(R6040, { averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 9, targetFloorAreaRatio: 2.5, setbackRules: { enabled: false } });
    const acc = run(R6040, { averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 9, targetFloorAreaRatio: 2.5, heightAccent: 1, setbackRules: { enabled: false } });
    const fe = floorsOfRun(even);
    const fa = floorsOfRun(acc);
    expect(Math.max(...fa)).toBeGreaterThan(Math.max(...fe));
    expect(acc.result.messages.some((m) => /High point/.test(m.message))).toBe(true);
    expect(Math.abs(acc.far - even.far)).toBeLessThanOrEqual(0.35);
  });
  it('stayBelowHighRise caps the storeys at a top floor level of 22 m', () => {
    const r = run(R6040, { averageNumberOfFloorsMin: 8, averageNumberOfFloorsMax: 12, targetFloorAreaRatio: 5, stayBelowHighRise: true, setbackRules: { enabled: false } });
    // 4 m ground floor + 3.0 m storeys (Standard seit 13.11.2026): top floor level of 8 storeys = 4 + 6 × 3 = 22 m, 9 → 25 m
    expect(Math.max(...floorsOfRun(r))).toBeLessThanOrEqual(8);
    expect(r.result.messages.some((m) => /High-rise/.test(m.message))).toBe(false);
  });
  it('flags sections above the high-rise limit', () => {
    const r = run(R6040, { averageNumberOfFloorsMin: 9, averageNumberOfFloorsMax: 12, targetFloorAreaRatio: 5, setbackRules: { enabled: false } });
    expect(r.result.messages.some((m) => /High-rise/.test(m.message))).toBe(true);
  });
  it('low coverage gives less footprint than high coverage', () => {
    const fp = (c: number) => {
      const r = run(R6040, { coverage: c, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 9, targetFloorAreaRatio: 2, setbackRules: { enabled: false } });
      return r.buildings.reduce((s, b) => s + (b.detailing.type === 'detailed' ? b.detailing.blocks.reduce((t, bl) => t + polylineLen({ ...b, footprint: { ...(b.footprint as PolylineFootprint), points: bl.centerline } } as Building), 0) : 0), 0);
    };
    expect(fp(0)).toBeLessThan(fp(1));
  });
});

describe('editing the footprint keeps the section heights', () => {
  it('a lengthened building keeps different storeys per section', () => {
    const r = run(rect(110, 40), { slabBuildings: true, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, targetFloorAreaRatio: 1.2, setbackRules: { enabled: false } });
    const b = r.buildings.find((x) => x.detailing.type === 'detailed' && x.detailing.blocks.length >= 2 && (x.footprint as PolylineFootprint).points.length === 2)!;
    expect(b).toBeTruthy();
    const d = b.detailing as any;
    d.blocks[0].numberOfFloors = 3;
    d.blocks[d.blocks.length - 1].numberOfFloors = 8;
    const fp = b.footprint as PolylineFootprint;
    // lengthen at the end by 12 m along the last segment
    const pts = fp.points.map((p) => ({ ...p }));
    const a = pts[pts.length - 2];
    const e = pts[pts.length - 1];
    const L = Math.hypot(e.x - a.x, e.y - a.y);
    pts[pts.length - 1] = { x: e.x + ((e.x - a.x) / L) * 12, y: e.y + ((e.y - a.y) / L) * 12 };
    const edited = { ...fp, points: pts };
    const res = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: { editedFootprint: edited, changedParameter: 'reference_line' } });
    const nb = res.plotraObjects.find((o) => o.type === 'building') as Building;
    const fl = (nb.detailing as any).blocks.map((x: any) => x.numberOfFloors);
    expect(fl[0]).toBe(3);
    expect(fl[fl.length - 1]).toBe(8);
    expect(new Set(fl).size).toBeGreaterThan(1);
  });
});
