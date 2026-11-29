import { describe, expect, it } from 'vitest';
import {
  FAMILIES,
  UNIT_SIZES,
  computeStatistics,
  createDetailedBuilding,
  createStreetNetwork,
  generateOnBlock,
  getBlockPlanTypologies,
  getVariants,
  planBlock,
  coreContact,
  chooseCoreSide,
  regenerateBuilding,
  DEFAULT_BLOCK_PLAN_CONFIG,
} from '../src/index.js';
import { legEdge, shrinkTiles } from '../src/floorplan.js';
import {
  clipPolygon,
  insetPolygon,
  offsetPolyline,
  pointInPolygon,
  polygonArea,
  rotate,
  signedArea,
} from '../src/geometry.js';
import type { Block, Building, DetailedDetailing, PolylineFootprint } from '../src/types.js';
import { makeZone, rect, run } from './helpers.js';

describe('geometry', () => {
  it('area, orientation and point-in-polygon', () => {
    const r = rect(60, 40);
    expect(polygonArea(r)).toBe(2400);
    expect(signedArea(r)).toBeGreaterThan(0);
    expect(pointInPolygon({ x: 0, y: 0 }, r)).toBe(true);
    expect(pointInPolygon({ x: 31, y: 0 }, r)).toBe(false);
  });
  it('inset by width/2 gives the expected centreline ring (60x40, w13 → ±23.5/±13.5)', () => {
    const res = insetPolygon(rect(60, 40), 6.5)!;
    expect(res.polygon).toHaveLength(4);
    for (const p of res.polygon) {
      expect(Math.abs(p.x)).toBeCloseTo(23.5, 6);
      expect(Math.abs(p.y)).toBeCloseTo(13.5, 6);
    }
    expect(insetPolygon(rect(12, 12), 6.5)).toBeNull();
  });
  it('inset of a CW polygon and of a concave L', () => {
    const cw = [...rect(20, 20)].reverse();
    expect(polygonArea(insetPolygon(cw, 2)!.polygon)).toBeCloseTo(256, 6);
    const L = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
      { x: 20, y: 20 },
      { x: 20, y: 40 },
      { x: 0, y: 40 },
    ];
    const ins = insetPolygon(L, 2)!;
    expect(ins.polygon).toHaveLength(6);
    expect(polygonArea(ins.polygon)).toBeCloseTo(36 * 16 + 16 * 20, 6);
  });
  it('rotation and polyline offset', () => {
    const p = rotate({ x: 1, y: 0 }, 90);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(1, 9);
    const off = offsetPolyline(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      1,
    );
    expect(off[0]).toEqual({ x: 0, y: 1 });
    expect(off[1].x).toBeCloseTo(9, 9);
    expect(off[1].y).toBeCloseTo(1, 9);
  });
  it('convex clip', () => {
    const c = clipPolygon(rect(10, 10), rect(4, 20));
    expect(polygonArea(c)).toBeCloseTo(40, 6);
  });
});

describe('typology catalogue', () => {
  it('variant counts follow the catalogue and ids are stable strings', () => {
    const count = (id: string) => getVariants(id).length;
    expect(count('AF3_a')).toBe(105);
    expect(count('AF4_a')).toBe(115);
    expect(count('AO4_a')).toBe(129);
    // Eckfamilien: 3 Varianten mit drei Wohnungen (wie im Katalog), dazu Varianten mit vier und fünf Wohnungen am Eckkern (12.11.2026)
    expect(getVariants('AF3_c_corner').filter((v) => v.units.length === 3)).toHaveLength(3);
    expect(count('AF3_c_corner')).toBeGreaterThan(3);
    expect(getVariants('AF3_a')[0].variantId).toBe('1');
    for (const f of FAMILIES) for (const v of getVariants(f.id)) expect(v.units.length === f.spans || (!!f.corner && (v.units.length === 4 || v.units.length === 5))).toBe(true);
  });
  const block = (L: number, w?: number): Block => ({
    centerline: [
      { x: 0, y: 0 },
      { x: L, y: 0 },
    ],
    typologyId: 'AF3_a',
    variantId: '1',
    numberOfFloors: 5,
    floorsBelowLevelZero: 0,
    firstFloorHeight: 4,
    floorHeight: 3.2,
    isFlipped: false,
    isMirrored: false,
    zOffset: 0,
    floorFunctionIds: ['commercial', 'apartments'],
    roof: { type: 'flat' },
  });
  const families = (L: number, w: number, gable = false) =>
    new Set(getBlockPlanTypologies({ block: block(L), width: w, isStartGable: gable, isEndGable: false }).blockPlanTypologies.map((t) => t.typologyId));

  it('w13 L<15 → none; L15 → AF2_a, AO2_a, AF3_a, Generic', () => {
    expect(families(14, 13).size).toBe(0);
    expect(families(15, 13)).toEqual(new Set(['AF2_a', 'AO2_a', 'AF3_a', 'Generic_straight']));
  });
  it('w13 L25 → AF3_a/b/c, AF4_a/c, AF5_EL5_a (+Generic)', () => {
    expect(families(25, 13)).toEqual(new Set(['AF3_a', 'AF3_b', 'AF3_c', 'AF4_a', 'AF4_c', 'AF5_EL5_a', 'Generic_straight']));
  });
  it('w10 → only AF3_a from L15', () => {
    expect(families(20, 10)).toEqual(new Set(['AF3_a']));
  });
  it('w16 L30 → AO8_EL5R5_a, AO4_c, BO4_E2_a, AO5_E2_b', () => {
    const f = families(30, 16);
    for (const id of ['AO8_EL5R5_a', 'AO4_c', 'BO4_E2_a', 'AO5_E2_b']) expect(f.has(id)).toBe(true);
  });
  it('w18 L25 → AF4_a, AO4_a, AO4_c, BO4_E2_a', () => {
    const f = families(25, 18);
    for (const id of ['AF4_a', 'AO4_a', 'AO4_c', 'BO4_E2_a']) expect(f.has(id)).toBe(true);
  });
  it('gable at w13 L17.5: +AF4_c, −AF3_c', () => {
    const plain = families(17.5, 13);
    const gable = families(17.5, 13, true);
    expect(gable.has('AF4_c')).toBe(true);
    expect(plain.has('AF4_c')).toBe(false);
    expect(gable.has('AF3_c')).toBe(false);
  });
  it('options carry displayName, unitTypeCounts and an SVG thumbnail', () => {
    const res = getBlockPlanTypologies({ block: block(21), width: 13, isStartGable: false, isEndGable: false });
    expect(res.success).toBe(true);
    const o = res.blockPlanTypologies.find((t) => t.typologyId === 'AF3_a')!;
    expect(o.displayName).toBe('3-span');
    expect(o.unitTypeCounts.reduce((s, u) => s + u.count, 0)).toBe(3);
    expect(atob(o.thumbnailBase64)).toMatch(/^<svg/);
  });
});

describe('legs of end units (Nutzer 11.11.2026)', () => {
  it('drops legs under 2,5 m, widens legs under 3,5 m, keeps wider ones, never past the core edge', () => {
    expect(legEdge(0, 1.2, 6, 1)).toBe(0); // 1,2 m → Band bis zum Ende
    expect(legEdge(0, 3, 6, 1)).toBe(3.5); // 3 m → 3,5 m
    expect(legEdge(0, 4.2, 6, 1)).toBe(4.2);
    expect(legEdge(0, 3, 3.2, 1)).toBe(0); // Verbreitern ginge über die Kernkante → Band bis zum Ende
    expect(legEdge(20, 18.8, 14, -1)).toBe(20);
    expect(legEdge(20, 17, 14, -1)).toBe(16.5);
  });
});

describe('floor plan per block', () => {
  const plan = (floors = 6) =>
    planBlock({
      centerline: [
        { x: 0, y: 0 },
        { x: 21, y: 0 },
      ],
      width: 13,
      typologyId: 'AF3_b',
      units: ['1-bed', '2-bed', '3-bed'],
      numberOfFloors: floors,
      firstFloorHeight: 4,
      floorHeight: 3.2,
      floorFunctionIds: ['commercial', ...Array(floors - 1).fill('apartments')],
      startGable: true,
      endGable: false,
      blockIndex: 0,
      buildingId: 'b1',
      cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    });

  it('produces detail lines (lineDatas: slabs, outline, block ends, unit and shaft walls)', () => {
    const p = plan();
    const byType = Object.fromEntries(p.lineDatas.map((l) => [l.properties.type, l]));
    expect(Object.keys(byType).sort()).toEqual(['block-outline', 'block-separating-wall', 'floor-slab', 'shaft-wall', 'unit-separating-wall']);
    expect(byType['floor-slab'].polylines).toHaveLength(5); // between 6 floors
    expect(byType['block-outline'].polylines).toHaveLength(2); // base + top
    expect(byType['block-separating-wall'].polylines).toHaveLength(4); // 2 vertical edges at each block end
    // 3 units per floor: through-unit | small unit in front of the core | through-unit → cross walls plus steps around the core band
    expect(byType['unit-separating-wall'].polylines.length).toBeGreaterThanOrEqual(5 * 2);
    for (const l of p.lineDatas) {
      expect(l.properties.buildingId).toBe('b1');
      for (const pl of l.polylines) expect(pl.length % 3).toBe(0);
    }
    // top outline lies at the block height
    const top = byType['block-outline'].polylines[1];
    expect(top[2]).toBeCloseTo(p.height, 3);
  });

  it('produces block-volume, one staircase, GFA/GIA/NIA per floor, commercial ground floor and apartments', () => {
    const p = plan();
    const types = p.meshDatas.map((m) => m.properties.type);
    expect(types.filter((t) => t === 'block-volume')).toHaveLength(1);
    expect(types.filter((t) => t === 'staircase')).toHaveLength(1);
    for (const t of ['GFA', 'GIA', 'NIA'] as const) expect(types.filter((x) => x === t)).toHaveLength(6);
    expect(types.filter((t) => t === 'commercial')).toHaveLength(1);
    expect(types.filter((t) => t === 'apartment')).toHaveLength(15);
    const keys = Object.keys(p.meshDatas[0].properties).sort();
    expect(keys).toEqual(
      ['type', 'grossFloorArea', 'grossInternalArea', 'netInternalArea', 'footprintArea', 'facadeArea', 'numberOfFloors', 'floorIndex', 'unitIndex', 'unitTypeName', 'buildingId', 'blockIndex'].sort(),
    );
    const vol = p.meshDatas[0].properties;
    expect(vol.grossFloorArea).toBeCloseTo(21 * 13 * 6, 6);
    expect(vol.footprintArea).toBeCloseTo(273, 6);
    expect(vol.netInternalArea / vol.grossFloorArea).toBeGreaterThan(0.74);
    expect(vol.netInternalArea / vol.grossFloorArea).toBeLessThan(0.84);
    expect(p.height).toBeCloseTo(4 + 5 * 3.2, 9);
  });
  it('every apartment touches a staircase core (all families, lengths, corner blocks)', () => {
    const cases: { cl: { x: number; y: number }[]; w: number; units: string[]; id: string }[] = [];
    // Mittelgang (Dok. 63): die Wohnungen gegenüber dem Kern liegen am Flur, nicht am Kern
    // (Eckkern mit Laubengängen, Nutzer 29.11.2026: die Armwohnungen liegen an der Galerie ab Eckkern – geprüft mit dem Generator,
    // packages/floorplan test/integration/eckkernLaubengang.test.ts)
    for (const f of FAMILIES.filter((x) => !x.mittelgang && !x.eckkern)) {
      for (const r of f.ranges) {
        const w = (r.w[0] + r.w[1]) / 2;
        for (const L of [r.L[0], (r.L[0] + r.L[1]) / 2, r.L[1]]) {
          // Eckvarianten mit vier Wohnungen brauchen das Eckquadrat mit beiden Schenkeln (nicht bei den kürzesten Ecken)
          for (const v of getVariants(f.id).slice(0, 6).filter((x) => !f.corner || x.units.length === 3 || L >= 29)) {
            const cl = f.corner
              ? [
                  { x: 0, y: 0 },
                  { x: L / 2, y: 0 },
                  { x: L / 2, y: L / 2 },
                ]
              : [
                  { x: 0, y: 0 },
                  { x: L, y: 0 },
                ];
            cases.push({ cl, w, units: v.units, id: f.id });
          }
        }
      }
    }
    expect(cases.length).toBeGreaterThan(100);
    for (const c of cases)
      for (const [sg, eg] of [
        [true, true],
        [false, false],
        [true, false],
      ]) {
        const p = planBlock({
          centerline: c.cl,
          width: c.w,
          typologyId: c.id,
          units: c.units as never,
          numberOfFloors: 3,
          firstFloorHeight: 4,
          floorHeight: 3.2,
          floorFunctionIds: ['apartments', 'apartments', 'apartments'],
          startGable: sg,
          endGable: eg,
          blockIndex: 0,
          buildingId: 'b',
          cfg: DEFAULT_BLOCK_PLAN_CONFIG,
        });
        // Laubengang: jede Wohnung liegt mit mindestens einer Türbreite an der Galerie (nicht am Kern)
        // (die Laubengang-Ecke liegt gespiegelt: Galerie an der Hofseite, d. h. an y1 bei einer Linksdrehung)
        const gal = p.teilung?.access === 'laubengang' ? -c.w / 2 + DEFAULT_BLOCK_PLAN_CONFIG.outerWallThickness + 1.35 : null;
        p.layout.tiles.forEach((unit, i) => {
          if (gal !== null) {
            const at = (lo: boolean) => unit.filter((t) => Math.abs((lo ? t.y0 : -t.y1) - gal) < 1e-6).reduce((s, t) => s + t.x1 - t.x0, 0);
            const front = Math.max(at(true), at(false));
            if (front < 1.25) throw new Error(`${c.id} w=${c.w} unit ${i} (${c.units[i]}) an der Galerie nur ${front.toFixed(2)} m`);
            return;
          }
          const contact = coreContact(unit, p.layout.cores);
          if (contact < 0.99) throw new Error(`${c.id} L=${c.cl.length} w=${c.w} unit ${i} (${c.units[i]}) contact ${contact.toFixed(2)} m`);
        });
        // every unit stays one connected area after the separating walls are subtracted (one outline per unit)
        const shrunk = shrinkTiles(p.layout.tiles, DEFAULT_BLOCK_PLAN_CONFIG.unitSeparatingWallThickness, p.layout.cores, DEFAULT_BLOCK_PLAN_CONFIG.shaftWallThickness);
        // every stair wall is exactly one wall thick: the nearest unit piece opposite each core side is coreWall away
        for (const k of p.layout.cores) {
          const cw = DEFAULT_BLOCK_PLAN_CONFIG.shaftWallThickness;
          const all = shrunk.flat().filter((t) => t.strip === k.strip);
          const near = (gap: (t: (typeof all)[number]) => number | null) => {
            const gs = all.map(gap).filter((g): g is number => g !== null && g >= -1e-6 && g < 1.0);
            return gs.length ? Math.min(...gs) : null;
          };
          const ovx = (t: (typeof all)[number]) => Math.min(t.x1, k.x1) - Math.max(t.x0, k.x0) > 1e-6;
          const ovy = (t: (typeof all)[number]) => Math.min(t.y1, k.y1) - Math.max(t.y0, k.y0) > 1e-6;
          const sides = [
            near((t) => (ovx(t) && t.y0 >= k.y1 - 1e-6 ? t.y0 - k.y1 : null)),
            near((t) => (ovx(t) && t.y1 <= k.y0 + 1e-6 ? k.y0 - t.y1 : null)),
            near((t) => (ovy(t) && t.x0 >= k.x1 - 1e-6 ? t.x0 - k.x1 : null)),
            near((t) => (ovy(t) && t.x1 <= k.x0 + 1e-6 ? k.x0 - t.x1 : null)),
          ];
          for (const g of sides) if (g !== null && Math.abs(g - cw) > 1e-6) throw new Error(`${c.id} L=${c.cl.length} w=${c.w}: stair wall ${g.toFixed(3)} m instead of ${cw} m`);
        }
        // the stair wall runs round the whole core, corners included: no piece reaches into the core grown by the wall
        for (const pieces of shrunk)
          for (const t of pieces)
            for (const k of p.layout.cores) {
              if (t.strip !== k.strip) continue;
              const cw = DEFAULT_BLOCK_PLAN_CONFIG.shaftWallThickness;
              const ox = Math.min(t.x1, k.x1 + cw) - Math.max(t.x0, k.x0 - cw);
              const oy = Math.min(t.y1, k.y1 + cw) - Math.max(t.y0, k.y0 - cw);
              if (ox > 1e-6 && oy > 1e-6) throw new Error(`${c.id} L=${c.cl.length} w=${c.w}: unit piece inside the stair wall ring`);
            }
        // a wall on every side of the stair core: no unit piece lies directly on a core edge
        for (const pieces of shrunk)
          for (const t of pieces)
            for (const k of p.layout.cores) {
              if (t.strip !== k.strip) continue;
              const ox = Math.min(t.x1, k.x1) - Math.max(t.x0, k.x0);
              const oy = Math.min(t.y1, k.y1) - Math.max(t.y0, k.y0);
              const flushX = (Math.abs(t.x1 - k.x0) < 1e-6 || Math.abs(t.x0 - k.x1) < 1e-6) && oy > 1e-6;
              const flushY = (Math.abs(t.y1 - k.y0) < 1e-6 || Math.abs(t.y0 - k.y1) < 1e-6) && ox > 1e-6;
              if (flushX || flushY) throw new Error(`${c.id} L=${c.cl.length} w=${c.w}: unit piece directly on the core (no stair wall)`);
            }
        // separating walls are 0,20 m, or 0,30 m where they continue a stair wall (bearing, flush) – nothing in between
        const W = DEFAULT_BLOCK_PLAN_CONFIG.unitSeparatingWallThickness;
        shrunk.forEach((A, i) => shrunk.forEach((B, j) => {
          if (i === j) return;
          for (const a of A) {
            // nearest piece of the other unit in +x and +y direction (with overlap): that gap is the wall between them
            let gx = Infinity;
            let gy = Infinity;
            for (const b of B) {
              if (a.strip !== b.strip) continue;
              if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6 && b.x0 >= a.x1 - 1e-9) gx = Math.min(gx, b.x0 - a.x1);
              if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && b.y0 >= a.y1 - 1e-9) gy = Math.min(gy, b.y0 - a.y1);
            }
            // own pieces in between (a step of the own unit) are not a wall to the other unit
            const ownBetween = (g: number, axis: 'x' | 'y') => A.some((o) => o !== a && (axis === 'x' ? o.x0 >= a.x1 - 1e-9 && o.x0 - a.x1 < g && Math.min(a.y1, o.y1) - Math.max(a.y0, o.y0) > 1e-6 : o.y0 >= a.y1 - 1e-9 && o.y0 - a.y1 < g && Math.min(a.x1, o.x1) - Math.max(a.x0, o.x0) > 1e-6));
            for (const [g, axis] of [[gx, 'x'], [gy, 'y']] as const)
              if (g > 1e-6 && g < 0.6 && Math.abs(g - W) > 1e-6 && Math.abs(g - DEFAULT_BLOCK_PLAN_CONFIG.shaftWallThickness) > 1e-6 && !ownBetween(g, axis)) throw new Error(`${c.id} L=${c.cl.length} w=${c.w}: wall between units ${i} and ${j} is ${g.toFixed(3)} m, not ${W} m`);
          }
        }));
        shrunk.forEach((pieces, i) => {
          const touch = (a: (typeof pieces)[number], b: (typeof pieces)[number]) =>
            a.strip === b.strip &&
            (((Math.abs(a.x1 - b.x0) < 1e-6 || Math.abs(b.x1 - a.x0) < 1e-6) && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6) ||
              ((Math.abs(a.y1 - b.y0) < 1e-6 || Math.abs(b.y1 - a.y0) < 1e-6) && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6) ||
              (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6));
          const seen = new Set([0]);
          for (let grow = true; grow; ) {
            grow = false;
            pieces.forEach((q, k) => {
              if (!seen.has(k) && [...seen].some((j) => touch(pieces[j], q))) {
                seen.add(k);
                grow = true;
              }
            });
          }
          // pieces on different strips (corner blocks) are joined across the strip boundary – checked per strip only
          const strips = new Set(pieces.map((q) => q.strip));
          if (strips.size === 1 && seen.size !== pieces.length) throw new Error(`${c.id} L=${c.cl.length} w=${c.w} unit ${i}: ${pieces.length - seen.size} piece(s) detached`);
        });
        // no unusable legs: every piece of an L-shaped unit is at least LEG_MIN (2,5 m) wide along the facade
        // (Eckblöcke: Stück neben dem Eckkern noch offen)
        if (!c.id.includes('corner')) p.layout.tiles.forEach((unit, i) => {
          if (unit.length < 2) return;
          for (const t of unit) if (t.x1 - t.x0 < 2.5 - 1e-6 && t.y1 - t.y0 < 2.5 - 1e-6) throw new Error(`${c.id} L=${c.cl.length} w=${c.w} unit ${i}: piece ${(t.x1 - t.x0).toFixed(2)} × ${(t.y1 - t.y0).toFixed(2)} m`);
          for (const t of unit) if (t.x1 - t.x0 < 2.5 - 1e-6 && t.y1 - t.y0 > 3 && unit.some((q) => q !== t && (Math.abs(q.x0 - t.x1) < 1e-6 || Math.abs(q.x1 - t.x0) < 1e-6))) throw new Error(`${c.id} L=${c.cl.length} w=${c.w} unit ${i}: leg ${(t.x1 - t.x0).toFixed(2)} m wide`);
        });
        // tiles never overlap a core
        for (const unit of p.layout.tiles)
          for (const t of unit)
            for (const k of p.layout.cores)
              if (t.strip === k.strip) expect(Math.min(t.x1, k.x1) - Math.max(t.x0, k.x0) <= 1e-6 || Math.min(t.y1, k.y1) - Math.max(t.y0, k.y0) <= 1e-6).toBe(true);
      }
  });

  it('corner block: core in the unlit inner corner, every unit on a facade and touching the core (left and right turns)', () => {
    const w = 13;
    for (const turn of [1, -1]) {
      for (const units of [['3-bed', '2-bed', '2-bed'], ['3-bed', '2-bed']] as const) {
        const p = planBlock({
          centerline: [
            { x: 0, y: 0 },
            { x: 11.35, y: 0 },
            { x: 11.35, y: 11.35 * turn },
          ],
          width: w,
          typologyId: 'AF3_c_corner',
          units: [...units] as never,
          numberOfFloors: 3,
          firstFloorHeight: 4,
          floorHeight: 3.2,
          floorFunctionIds: ['apartments', 'apartments', 'apartments'],
          startGable: false,
          endGable: false,
          blockIndex: 0,
          buildingId: 'b',
          cfg: DEFAULT_BLOCK_PLAN_CONFIG,
          flipped: turn > 0, // must not matter for corners
        });
        expect(p.layout.cores).toHaveLength(1);
        const c = p.layout.cores[0];
        // strip 0 runs along +x from the origin, its y axis is the left normal (+y): world = strip coordinates
        const centre = { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 };
        const inner = { x: 11.35 - w / 2, y: (turn * w) / 2 };
        const outer = { x: 11.35 + w / 2, y: (-turn * w) / 2 };
        expect(Math.hypot(centre.x - inner.x, centre.y - inner.y)).toBeLessThan(Math.hypot(centre.x - outer.x, centre.y - outer.y) / 2);
        // the core touches no facade: it starts at the inner corner, away from the outer facade and the end facade
        expect(c.x0).toBeGreaterThanOrEqual(11.35 - w / 2 - 1e-6);
        expect(Math.min(Math.abs(c.y0 + w / 2), Math.abs(c.y1 - w / 2)) > 0.2 || turn * centre.y > 0).toBe(true);
        p.layout.tiles.forEach((unit, i) => {
          expect(coreContact(unit, p.layout.cores), `unit ${i}`).toBeGreaterThanOrEqual(1);
          // on a facade: some piece reaches the outer facade line of its strip (|y| = w/2 − wall)
          expect(unit.some((t) => Math.abs(Math.abs(t.y0) - (w / 2 - DEFAULT_BLOCK_PLAN_CONFIG.outerWallThickness)) < 1e-6 || Math.abs(Math.abs(t.y1) - (w / 2 - DEFAULT_BLOCK_PLAN_CONFIG.outerWallThickness)) < 1e-6)).toBe(true);
        });
      }
    }
  });

  it('no wall stub where a unit bridges round a separating wall next to the stair wall line (Nutzer 11.11.2026)', () => {
    const p = planBlock({ centerline: [{ x: 0, y: 0 }, { x: 15.3, y: 0 }], width: 12, typologyId: 'AF3_a', units: ['1-bed', '1-bed', '1-bed'], numberOfFloors: 2, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: ['apartments', 'apartments'], startGable: true, endGable: true, blockIndex: 0, buildingId: 'b', cfg: DEFAULT_BLOCK_PLAN_CONFIG });
    // unit 1: body beside the core, column at the end, thin bridges in between – the bridges start at the column's
    // edge (x 11,4), not under the neighbour's separating wall (x 11,2 – a 0,2-m stub)
    const m = p.meshDatas.find((d) => d.properties.type === 'apartment' && d.properties.floorIndex === 1 && d.properties.unitIndex === 1)!;
    const pos = m.mesh.positions;
    const boxes: { x0: number; y0: number; y1: number }[] = [];
    for (let b = 0; b < pos.length / 3; b += 8) {
      const xs = [0, 1, 2, 3].map((k) => pos[(b + k) * 3]);
      const ys = [0, 1, 2, 3].map((k) => pos[(b + k) * 3 + 1]);
      boxes.push({ x0: Math.min(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
    }
    const column = Math.min(...boxes.filter((q) => q.y1 > 5).map((q) => q.x0));
    for (const q of boxes.filter((q) => q.y1 - q.y0 < 0.25)) expect(q.x0).toBeGreaterThanOrEqual(column - 1e-3);
  });

  it('corner block: the wall between the first arm and the second arm is never outer-wall thick (Nutzer 11.11.2026)', () => {
    for (const flipped of [false, true]) {
      const p = planBlock({ centerline: [{ x: 0, y: 0 }, { x: 11, y: 0 }, { x: 11, y: 9 }], width: 13, typologyId: 'AF3_c_corner', units: ['3-bed', '3-bed', '3-bed'], numberOfFloors: 2, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: ['apartments', 'apartments'], startGable: false, endGable: false, blockIndex: 0, buildingId: 'b', cfg: DEFAULT_BLOCK_PLAN_CONFIG, flipped });
      // strip 0 runs along +x (world = strip coordinates): its side face lies at y = 6,0, the second arm starts at
      // y = 6,5. Under every apartment box of the second arm the next box below (any unit) reaches y ≥ 6,2 – a
      // separating wall (0,20) or the stair wall line (0,30), never the 0,50-m outer wall (old: unit beside the core)
      // analytical (shrunk) apartment geometry in world coords – independent of the display meshes, which may extend
      // to the facade in the Mittellinien display (stripPoint: origin + dir·x + perp(dir)·y, no shear in this block)
      const toW = (s: { origin: { x: number; y: number }; dir: { x: number; y: number } }, x: number, y: number) => ({
        x: s.origin.x + x * s.dir.x + y * -s.dir.y,
        y: s.origin.y + x * s.dir.y + y * s.dir.x,
      });
      const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
      for (const ts of p.layout.apt ?? [])
        for (const t of ts) {
          const cs = [[t.x0, t.y0], [t.x1, t.y0], [t.x1, t.y1], [t.x0, t.y1]].map(([x, y]) => toW(t.strip, x, y));
          const xs = cs.map((c) => c.x), ys = cs.map((c) => c.y);
          boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
        }
      let checked = 0;
      for (const top of boxes.filter((q) => Math.abs(q.y0 - 6.5) < 1e-3)) {
        for (let x = top.x0 + 0.25; x < top.x1 - 0.25; x += 0.5) {
          const below = boxes.filter((q) => q.x0 <= x && q.x1 >= x && q.y1 <= 6.5 + 1e-3 && q.y0 < 6.5 - 1e-3);
          if (!below.length) continue; // a vertical wall or the core below
          checked++;
          expect(Math.max(...below.map((q) => q.y1)), `x ${x.toFixed(2)} ${flipped ? 'gespiegelt' : ''}`).toBeGreaterThanOrEqual(6.2 - 1e-3);
        }
      }
      expect(checked).toBeGreaterThan(5);
    }
  });

  it('roof: a unit separating wall pointing at the staircase core reaches the core edge (Nutzer 11.11.2026)', () => {
    const p = planBlock({
      centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }],
      width: 13, typologyId: 'AF4_a', units: ['2-bed', '3-bed', '2-bed', '3-bed'],
      numberOfFloors: 3, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: ['apartments', 'apartments', 'apartments'],
      startGable: true, endGable: true, blockIndex: 0, buildingId: 'b', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    });
    const core = p.layout.cores[0];
    const H = p.height;
    const ld = p.lineDatas.find((l) => l.properties.type === 'unit-separating-wall')!;
    // the wall between the two north units runs at an x inside the core's x-span; its lower (core-side) end must sit on
    // the core edge, not a shaft wall short of it
    let checked = 0;
    for (const pl of ld.polylines) {
      const top: [number, number][] = [];
      for (let i = 0; i + 2 < pl.length; i += 3) if (Math.abs(pl[i + 2] - H) < 1e-3) top.push([pl[i], pl[i + 1]]);
      if (top.length < 2) continue;
      const xConst = Math.abs(top[0][0] - top[1][0]) < 1e-3;
      if (!xConst) continue;
      const x = top[0][0];
      if (x < core.x0 - 1e-3 || x > core.x1 + 1e-3) continue; // not pointing at the core
      const lowY = Math.min(...top.map((q) => q[1]));
      // the core sits on the −y side here; the staircase contour is drawn on the OUTER shaft-wall edge (core.y1 + shaft
      // wall thickness, flush with the facing unit walls), and the wall's low end must land on that same line (within 1 mm)
      const t = DEFAULT_BLOCK_PLAN_CONFIG.shaftWallThickness;
      expect(Math.min(Math.abs(lowY - (core.y0 - t)), Math.abs(lowY - (core.y1 + t))), `wall at x=${x.toFixed(2)} ends at y=${lowY.toFixed(2)}`).toBeLessThan(1e-2);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('oblique corner (84°): cross walls stay square to their facade, only the strip ends follow the cut (Nutzer 11.11.2026)', () => {
    const deg = 84;
    for (const turn of [1, -1]) {
      const a = (turn * (180 - deg) * Math.PI) / 180;
      const p = planBlock({
        centerline: [
          { x: 0, y: 0 },
          { x: 14, y: 0 },
          { x: 14 + 12 * Math.cos(a), y: 12 * Math.sin(a) },
        ],
        width: 13,
        typologyId: 'AF3_c_corner',
        units: ['3-bed', '2-bed', '2-bed'],
        numberOfFloors: 2,
        firstFloorHeight: 3.5,
        floorHeight: 3,
        floorFunctionIds: ['apartments', 'apartments'],
        startGable: false,
        endGable: false,
        blockIndex: 0,
        buildingId: 'b',
        cfg: DEFAULT_BLOCK_PLAN_CONFIG,
      });
      // every box edge runs along one of the two arms or square to one (mod 180°) – an edge in between is a skewed wall
      const ok = [0, 90, (turn * (180 - deg)) % 180, (turn * (180 - deg) + 90) % 180].map((v) => (v + 180) % 180);
      // analytical geometry (shrunk apartments + cores) in world coords, replicating stripPoint incl. the end shear –
      // independent of the display meshes (which may extend to the facade in the Mittellinien display)
      type St = { origin: { x: number; y: number }; dir: { x: number; y: number }; len: number; startFace: number; endFace: number; k0?: number; k1?: number };
      const shearAt = (s: St, x: number) => (s.k0 && x <= s.startFace + 1e-6 ? s.k0 : s.k1 && x >= s.len - s.endFace - 1e-6 ? s.k1 : 0);
      const sp = (s: St, x: number, y: number) => { const k = shearAt(s, x); return { x: s.origin.x + (x + y * k) * s.dir.x + y * -s.dir.y, y: s.origin.y + (x + y * k) * s.dir.y + y * s.dir.x }; };
      const corners = (b: { strip: St; x0: number; x1: number; y0: number; y1: number }) => {
        const at0 = (y: number) => (b.x0 + y * shearAt(b.strip, b.x0) > b.x1 + y * shearAt(b.strip, b.x1) ? sp(b.strip, b.x1, y) : sp(b.strip, b.x0, y));
        return [at0(b.y0), sp(b.strip, b.x1, b.y0), sp(b.strip, b.x1, b.y1), at0(b.y1)];
      };
      let n = 0;
      const rects = [...(p.layout.apt ?? []).flat(), ...p.layout.cores];
      for (const r of rects) {
        const cs = corners(r as never);
        for (let k = 0; k < 4; k++) {
          const a = cs[k], b = cs[(k + 1) % 4];
          const dx = b.x - a.x, dy = b.y - a.y;
          if (Math.hypot(dx, dy) < 0.05) continue;
          const ang = (((Math.atan2(dy, dx) * 180) / Math.PI) % 180 + 180) % 180;
          const dev = Math.min(...ok.map((o) => Math.min(Math.abs(ang - o), 180 - Math.abs(ang - o))));
          expect(dev, `edge at ${ang.toFixed(2)}°`).toBeLessThan(0.2);
          n++;
        }
      }
      expect(n).toBeGreaterThan(20);
    }
  });

  it('reference arrangement: through-units at the ends, the smallest unit in front of the core; flipped mirrors the core side', () => {
    for (const flipped of [false, true]) {
      const p = planBlock({
        centerline: [
          { x: 0, y: 0 },
          { x: 21, y: 0 },
        ],
        width: 13,
        typologyId: 'AF3_b',
        units: ['2-bed', 'Studio', '3-bed'],
        numberOfFloors: 2,
        firstFloorHeight: 4,
        floorHeight: 3.2,
        floorFunctionIds: ['apartments', 'apartments'],
        startGable: true,
        endGable: false,
        blockIndex: 0,
        buildingId: 'b',
        cfg: DEFAULT_BLOCK_PLAN_CONFIG,
        flipped,
      });
      const [core] = p.layout.cores;
      expect(Math.sign(core.y0 + core.y1)).toBe(flipped ? 1 : -1);
      const reach = (unit: { y0: number; y1: number }[]) => [Math.min(...unit.map((t) => t.y0)), Math.max(...unit.map((t) => t.y1))];
      // 3-bed (largest) at the gable start, 2-bed at the other end: both run through the full depth
      for (const u of [0, 2]) {
        const [a, b] = reach(p.layout.tiles[u]);
        expect(b - a).toBeCloseTo(12, 3);
      }
      expect(Math.min(...p.layout.tiles[2].map((t) => t.x0))).toBeCloseTo(0.5, 3);
      // studio only on the facade opposite the core
      const [sa, sb] = reach(p.layout.tiles[1]);
      expect(flipped ? sb < core.y0 + 1e-6 : sa > core.y1 - 1e-6).toBe(true);
    }
  });

  it('unit sizes are inside the NIA ranges', () => {
    for (const u of plan().units) {
      const r = UNIT_SIZES[u.type];
      expect(u.area).toBeGreaterThanOrEqual(r.min * 0.93);
      expect(u.area).toBeLessThanOrEqual(r.max * 1.07);
    }
  });
  it('meshes are valid indexed triangle lists, local to the building', () => {
    for (const m of plan().meshDatas) {
      expect(m.mesh.positions.length % 3).toBe(0);
      expect(m.mesh.indices.length % 3).toBe(0);
      const n = m.mesh.positions.length / 3;
      for (const i of m.mesh.indices) expect(i).toBeLessThan(n);
      for (let i = 0; i < m.mesh.positions.length; i += 3) {
        expect(m.mesh.positions[i]).toBeGreaterThanOrEqual(-0.01);
        expect(m.mesh.positions[i]).toBeLessThanOrEqual(21.01);
        expect(Math.abs(m.mesh.positions[i + 1])).toBeLessThanOrEqual(6.51);
      }
    }
  });
});

describe('core side by orientation (isFlipped)', () => {
  // closed CCW ring 60 × 40: courtyard is on the left of the travel direction
  const ring = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 40 },
    { x: 0, y: 40 },
    { x: 0, y: 0 },
  ];
  it('south wing (W→E): core to the north / courtyard', () => expect(chooseCoreSide([ring[0], ring[1]], ring)).toBe(true));
  it('north wing (E→W): core to the north / street, living rooms to the sunny courtyard', () => expect(chooseCoreSide([ring[2], ring[3]], ring)).toBe(false));
  it('west wing (N→S): east/west facades → core to the courtyard', () => expect(chooseCoreSide([ring[3], ring[4]], ring)).toBe(true));
  it('east wing (S→N): core to the courtyard (west)', () => expect(chooseCoreSide([ring[1], ring[2]], ring)).toBe(true));
  it('straight bar uses north first, then the courtyard hint; rotation is applied', () => {
    const bar = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
    ];
    expect(chooseCoreSide(bar, bar)).toBe(true); // left = north
    expect(chooseCoreSide(bar, bar, 180)).toBe(false); // rotated: left faces south
    expect(chooseCoreSide(bar, bar, 90, { x: 20, y: -30 })).toBe(false); // N–S bar: courtyard on the right
    expect(chooseCoreSide(bar, bar, 90, { x: 20, y: 30 })).toBe(true);
  });
});

describe('statistics', () => {
  it('statistics formulas on a generated scenario', () => {
    const r = run(rect(80, 60));
    const s = r.stat;
    expect(s('FLOOR_AREA_RATIO')).toBeCloseTo(s('GFA')! / 4800, 3);
    expect(s('SITE_COVERAGE_RATIO')).toBeCloseTo(s('FOOTPRINT_AREA')! / 4800, 3);
    expect(s('GIA_GFA_RATIO')).toBeCloseTo(s('GIA')! / s('GFA')!, 3);
    expect(s('NIA_GFA_RATIO')!).toBeGreaterThan(0.75);
    expect(s('NIA_GFA_RATIO')!).toBeLessThan(0.83); // reference ≈ 0.79
    expect(s('GIA_GFA_RATIO')!).toBeGreaterThan(0.86);
    expect(s('GIA_GFA_RATIO')!).toBeLessThan(0.94); // reference ≈ 0.91
    expect(s('AVERAGE_UNITS_STAIRCASE_RATIO')).toBeCloseTo(s('NUMBER_OF_APTS')! / s('STAIRCASES')!, 1);
    // average unit size uses apartment NIA only (no commercial)
    expect(s('AVERAGE_UNIT_SIZE')! * s('NUMBER_OF_APTS')!).toBeLessThan(s('NIA')!);
    expect(s('PARKING_PER_APARTMENT')).toBeCloseTo(0.3, 2);
    const st = computeStatistics(r.result.plotraObjects, 4800).find((x) => x.name === 'GFA')!;
    expect(st).toMatchObject({ displayName: 'GFA', unit: 'M2', decimalPlaces: -1 });
    expect(st.tooltip.description).toMatch(/total area of all floors/);
  });
  it('without a site area FAR/SCR are omitted; site-boundary zones provide it', () => {
    const r = run(rect(60, 40));
    const noSite = computeStatistics(r.result.plotraObjects);
    expect(noSite.find((x) => x.name === 'FLOOR_AREA_RATIO')).toBeUndefined();
    const site = makeZone(rect(60, 40));
    site.properties = { type: 'site-boundary', name: 'Site', isLocked: false, isVisible: true };
    const withSite = computeStatistics([...r.result.plotraObjects, site]);
    expect(withSite.find((x) => x.name === 'FLOOR_AREA_RATIO')!.value).toBeCloseTo(r.far, 3);
  });
  it('detailed buildings saved without meshDatas are re-planned', () => {
    const r = run(rect(60, 40));
    const stripped = r.result.plotraObjects.map((o) =>
      o.type === 'building' ? { ...o, detailing: { ...(o.detailing as DetailedDetailing), meshDatas: undefined } } : o,
    );
    const a = computeStatistics(r.result.plotraObjects, 2400).find((x) => x.name === 'GFA')!.value;
    const b = computeStatistics(stripped, 2400).find((x) => x.name === 'GFA')!.value;
    expect(b).toBeCloseTo(a, 3);
  });
  it('basic buildings use the client formulas', () => {
    const b: Building = {
      id: 'x',
      type: 'building',
      footprint: { type: 'polygon', polygon: rect(20, 10) },
      detailing: { type: 'basic', floors: Array(4).fill({ height: 3, functionId: 'apartments' }), niaToGfaRatio: 0.8 },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      properties: { isLocked: false, isVisible: true },
    };
    const s = computeStatistics([b], 400);
    const g = (n: string) => s.find((x) => x.name === n)!.value;
    expect(g('GFA')).toBe(800);
    expect(g('GIA')).toBe((200 - 0.5 * 60) * 4);
    expect(g('NIA')).toBe(640);
    expect(g('FLOOR_AREA_RATIO')).toBe(2);
  });
});

describe('regenerate / generate-on-block / create-detailed-building', () => {
  const base = () => run(rect(80, 60), { slabBuildings: true }, { seed: 3 }).buildings[0];
  const floorsOf = (b: Building) => (b.detailing as DetailedDetailing).blocks.map((x) => x.numberOfFloors);

  it('floors: re-plans with the edited floor count', () => {
    const b = base();
    const det = b.detailing as DetailedDetailing;
    const edited: Building = { ...b, detailing: { ...det, blocks: det.blocks.map((x) => ({ ...x, numberOfFloors: 9 })) } };
    const res = regenerateBuilding({ building: edited, options: { changedParameter: 'floors' } });
    expect(res.success).toBe(true);
    const out = res.plotraObjects[0] as Building;
    expect(out.id).toBe(b.id);
    expect(floorsOf(out)).toEqual(det.blocks.map(() => 9));
    const vol = (out.detailing as DetailedDetailing).meshDatas!.filter((m) => m.properties.type === 'block-volume');
    for (const v of vol) expect(v.properties.numberOfFloors).toBe(9);
    expect((out.detailing as DetailedDetailing).blocks[0].floorFunctionIds).toHaveLength(9);
    expect(out.transformation).toEqual(b.transformation);
  });
  it('unit_mix: steers the variants towards the new distribution', () => {
    const b = base();
    const res = regenerateBuilding({
      building: b,
      options: {
        changedParameter: 'unit_mix',
        targetUnitDistribution: {
          targetDistribution: [
            { name: 'Studio', percentage: 50 },
            { name: '1-bed', percentage: 50 },
            { name: '2-bed', percentage: 0 },
            { name: '3-bed', percentage: 0 },
            { name: '4-bed', percentage: 0 },
          ],
        },
      },
    });
    const apts = (res.plotraObjects[0] as Building).detailing as DetailedDetailing;
    const names = apts.meshDatas!.filter((m) => m.properties.type === 'apartment').map((m) => m.properties.unitTypeName);
    const small = names.filter((n) => n === 'Studio' || n === '1-bed').length;
    expect(small / names.length).toBeGreaterThan(0.6);
  });
  it('width: re-segments with the new depth', () => {
    const b = base();
    const fp = b.footprint as PolylineFootprint;
    const res = regenerateBuilding({ building: b, options: { changedParameter: 'width', editedFootprint: { ...fp, width: 16 } } });
    const out = res.plotraObjects[0] as Building;
    expect((out.footprint as PolylineFootprint).width).toBe(16);
    for (const bl of (out.detailing as DetailedDetailing).blocks) expect(bl.typologyId).toMatch(/^(A|B)O|AF2_a|AF3_c/);
  });
  it('alignment: left-aligned reference line keeps the given points', () => {
    const b = base();
    const fp = b.footprint as PolylineFootprint;
    const res = regenerateBuilding({ building: b, options: { changedParameter: 'alignment', editedFootprint: { ...fp, alignment: 'left' } } });
    const out = res.plotraObjects[0] as Building;
    expect((out.footprint as PolylineFootprint).alignment).toBe('left');
    expect((out.footprint as PolylineFootprint).points).toEqual(fp.points);
    const cl = (out.detailing as DetailedDetailing).blocks[0].centerline;
    // the centreline is shifted by width/2 to the right of the reference line
    const d = Math.abs(cl[0].x - fp.points[0].x) + Math.abs(cl[0].y - fp.points[0].y);
    expect(d).toBeCloseTo(6.5, 1);
  });
  it('height and roof keep the block plan', () => {
    const b = base();
    const det = b.detailing as DetailedDetailing;
    const edited: Building = { ...b, detailing: { ...det, blocks: det.blocks.map((x) => ({ ...x, floorHeight: 3.5, roof: { type: 'gable', angle: 30, rotated: false } })) } };
    const out = regenerateBuilding({ building: edited, options: { changedParameter: 'height' } }).plotraObjects[0] as Building;
    const od = out.detailing as DetailedDetailing;
    expect(od.blocks.map((x) => x.variantId)).toEqual(det.blocks.map((x) => x.variantId));
    expect(od.blocks[0].floorHeight).toBe(3.5);
    expect(od.blocks[0].roof).toEqual({ type: 'gable', angle: 30, rotated: false });
    const roofOut = regenerateBuilding({ building: edited, options: { changedParameter: 'roof' } });
    expect(roofOut.success).toBe(true);
  });
  it('generate-on-block honours a typology picked by the user', () => {
    const b = base();
    const det = b.detailing as DetailedDetailing;
    const blocks = det.blocks.map((x, i) => (i === 0 ? { ...x, typologyId: 'AF3_a', variantId: '2' } : x));
    const res = generateOnBlock({ building: { ...b, detailing: { ...det, blocks } }, blockPlanGenerationParams: { buildingId: b.id, blockIndex: 0, isStartGable: true, isEndGable: false } });
    const ob = (res.plotraObjects[0] as Building).detailing as DetailedDetailing;
    expect(ob.blocks[0].typologyId).toBe('AF3_a');
    expect(ob.blocks[0].variantId).toBe('2');
  });
  it('create-detailed-building from a polyline', () => {
    const res = createDetailedBuilding({
      footprint: {
        type: 'polyline',
        points: [
          { x: -30, y: 0 },
          { x: 30, y: 0 },
          { x: 30, y: 40 },
        ],
        width: 13,
        alignment: 'center',
      },
      transformation: { position: { x: 10, y: 20, z: 0 }, rotation: 0 },
      buildingSpecification: {
        targetUnitDistribution: { targetDistribution: [{ name: '2-bed', percentage: 100 }] },
        blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG,
        startIsGable: true,
        endIsGable: true,
        numberOfFloors: 6,
        firstFloorHeight: 4,
        floorHeight: 3.2,
        isClosed: false,
      },
    });
    expect(res.success).toBe(true);
    const b = res.plotraObjects[0] as Building;
    const det = b.detailing as DetailedDetailing;
    expect(det.blocks.some((x) => x.typologyId.endsWith('_corner'))).toBe(true);
    expect(det.blocks.every((x) => x.numberOfFloors === 6)).toBe(true);
    expect(b.transformation.position).toEqual({ x: 10, y: 20, z: 0 });
  });
});

describe('street network', () => {
  it('subdivides 300x200 into blocks separated by streets', () => {
    const res = createStreetNetwork({
      areas: [{ generativeZone: makeZone(rect(300, 200)), typicalBlockSideLengthBot: 70, typicalBlockSideLengthTop: 120, streetWidth: 14 }],
    });
    expect(res.success).toBe(true);
    expect(res.zones.length).toBeGreaterThanOrEqual(4);
    expect(res.messages[0].message).toBe(`Subdivided into ${res.zones.length} zones`);
    const total = res.zones.reduce((s, z) => s + polygonArea(z.footprint.polygon), 0);
    expect(total).toBeLessThan(60000);
    expect(total).toBeGreaterThan(60000 * 0.6);
    for (const z of res.zones) {
      expect(z.properties.type).toBe('generative-zone');
      expect(polygonArea(z.footprint.polygon)).toBeGreaterThan(70 * 70 * 0.5);
    }
  });
});
