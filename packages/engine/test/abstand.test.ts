import { describe, expect, it } from 'vitest';
import { buildingLineOffset, buildingSolid, checkSetbacks, insetPolygonVar, streetFronts, generateOnParcel, partRoof, roofAddition, scenarioSetbackCheck, setbackAreas, setbackDepth, DEFAULT_SETBACK_RULES } from '../src/index.js';
import type { Roof } from '../src/index.js';
import { allInside, buildingQuads, floorsOf, makeZone, rect, run, worldZone } from './helpers.js';
import { computeStatistics } from '../src/index.js';
import { polygonArea } from '../src/geometry.js';
import type { Building } from '../src/types.js';

const box = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe('Abstandsflächen (SächsBO § 6)', () => {
  it('depth = 0.4 H, at least 3 m', () => {
    expect(setbackDepth(5)).toBe(3);
    expect(setbackDepth(16.8)).toBeCloseTo(6.72, 6);
  });

  it('flags areas off the plot and overlapping areas, exempts inner corners of one building', () => {
    const plot = box(0, 0, 60, 40);
    // two slabs 12 m apart, 16.8 m high → need 2 × 6.72 = 13.44 m
    const a = { id: 'a', parts: [{ quad: box(10, 10, 50, 22), height: 16.8 }] };
    const b = { id: 'b', parts: [{ quad: box(10, 34, 50, 46), height: 16.8 }] };
    const r = checkSetbacks([a, b], plot);
    expect(r.violations).toBeGreaterThan(0);
    expect(r.areas.some((x) => x.issues.includes('plot'))).toBe(true); // b sticks out / its area leaves the plot
    expect(r.areas.some((x) => x.issues.includes('overlap'))).toBe(true);
    // L-shaped building alone in a big plot: inner corner areas overlap but are exempt
    const L = { id: 'L', parts: [{ quad: box(20, 20, 60, 32), height: 10 }, { quad: box(48, 20, 60, 60), height: 10 }] };
    const ok = checkSetbacks([L], box(0, 0, 100, 100));
    expect(ok.violations).toBe(0);
    // courtyard: opposite parallel walls of one building closer than 2 × depth → violation
    const U = { id: 'U', parts: [{ quad: box(20, 20, 32, 60), height: 20 }, { quad: box(20, 20, 60, 32), height: 20 }, { quad: box(38, 20, 50, 60), height: 20 }] };
    expect(checkSetbacks([U], box(0, 0, 100, 100)).violations).toBeGreaterThan(0);
  });

  it('generator with setback rules keeps every Abstandsfläche on the plot and free', () => {
    for (const [w, h] of [
      [60, 40],
      [100, 60],
      [150, 150],
    ]) {
      const r = run(rect(w, h), { setbackRules: { enabled: true } });
      expect(r.buildings.length).toBeGreaterThan(0);
      const check = scenarioSetbackCheck([...r.buildings, r.zone]);
      expect(check.violations).toBe(0);
    }
  });

  it('areas may extend onto a public street; past its middle only a note, onto a neighbour plot a violation', () => {
    const plot = box(0, 0, 60, 40);
    // slab 16.8 m high standing on the south line (y = 0): its area (6.72 m) falls south of the plot
    const slab = { id: 's', parts: [{ quad: box(10, 0, 50, 12), height: 16.8 }] };
    const onNeighbour = checkSetbacks([slab], plot);
    expect(onNeighbour.areas.some((a) => a.issues.includes('plot'))).toBe(true);
    // south edge borders a 15 m street → half 7.5 m ≥ 6.72 m: fine
    const street = { polygon: plot, streets: [{ a: { x: 0, y: 0 }, b: { x: 60, y: 0 }, half: 7.5 }] };
    expect(checkSetbacks([slab], street).areas.filter((a) => a.issues.includes('plot'))).toHaveLength(0);
    // narrow lane (half 2 m): the area reaches past the middle → a note only (20.11.2026), not a violation
    const lane = { polygon: plot, streets: [{ a: { x: 0, y: 0 }, b: { x: 60, y: 0 }, half: 2 }] };
    const r = checkSetbacks([slab], lane);
    expect(r.violations).toBe(0);
    const south = r.areas.find((a) => a.normal.y < -0.9)!;
    expect(south.ok).toBe(true);
    expect(south.notes).toEqual(['street']);
    expect(south.streetExcess).toBeCloseTo(40 * (6.72 - 2), 0);
    expect(r.notes).toBe(1);
    // the same slab reaching sideways over the west plot line stays a violation even with the street
    const wide = { id: 'w', parts: [{ quad: box(0, 0, 50, 12), height: 16.8 }] };
    const rw = checkSetbacks([wide], lane);
    expect(rw.areas.find((a) => a.normal.x < -0.9)!.issues).toContain('plot');
  });

  it('at a street corner (junction) the area may reach into the corner between both streets', () => {
    const plot = box(0, 0, 60, 40);
    // building turned by 30° near the south-west corner, 16.8 m high: the area of its south-west wall reaches
    // diagonally into the corner between both streets (outside both street rectangles)
    const c30 = Math.cos(Math.PI / 6);
    const A = { x: 6, y: 1 };
    const B = { x: A.x + 12 * c30, y: A.y + 12 * 0.5 };
    const D = { x: A.x - 10 * 0.5, y: A.y + 10 * c30 };
    const corner = { id: 'c', parts: [{ quad: [A, B, { x: B.x - 5, y: B.y + 10 * c30 }, D], height: 16.8 }] };
    const streets = [
      { a: { x: 0, y: 0 }, b: { x: 60, y: 0 }, half: 7.5 },
      { a: { x: 0, y: 40 }, b: { x: 0, y: 0 }, half: 7.5 },
    ];
    expect(checkSetbacks([corner], { polygon: plot, streets }).violations).toBe(0);
    // only one street: the part west of the plot falls on the neighbour plot
    expect(checkSetbacks([corner], { polygon: plot, streets: [streets[0]] }).violations).toBeGreaterThan(0);
  });

  it('reentrant plot corner: overlapping street strips are not counted twice', () => {
    // L-shaped plot; both edges at the reentrant corner (30, 20) border streets with half width 10 m
    const plot = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 20 },
      { x: 30, y: 20 },
      { x: 30, y: 50 },
      { x: 0, y: 50 },
    ];
    const streets = [
      { a: { x: 60, y: 20 }, b: { x: 30, y: 20 }, half: 10 },
      { a: { x: 30, y: 20 }, b: { x: 30, y: 50 }, half: 10 },
    ];
    // building on the plot below the reentrant corner, 37.5 m high → 15 m areas. Its north area (x 30–45, y 20–35)
    // lies in both street strips (counted twice before) and 5 m beyond them: 25 m² past the street middle – a note
    // (20.11.2026), counted once, and nothing on foreign ground.
    const b = { id: 'b', parts: [{ quad: [{ x: 30, y: 15 }, { x: 45, y: 15 }, { x: 45, y: 20 }, { x: 30, y: 20 }], height: 37.5 }] };
    const res = checkSetbacks([b], { polygon: plot, streets });
    const north = res.areas.find((a) => a.normal.y > 0.9)!;
    expect(north.issues).not.toContain('plot');
    expect(north.notes).toEqual(['street']);
    expect(north.streetExcess).toBeCloseTo(25, 0);
  });

  it('generator uses the street side: buildings may stand on the street line', () => {
    const zone = rect(80, 60);
    const withStreet = run(zone, { setbackRules: { enabled: true } }, {});
    const z = { ...withStreet.zone, properties: { ...withStreet.zone.properties, streetHalfWidths: [7.5, 0, 0, 0] } };
    const r = generateOnParcel({ generativeZone: z, inputs: { setbackRules: { enabled: true } }, plotraObjects: [] });
    const blds = r.plotraObjects.filter((o) => o.type === 'building');
    expect(scenarioSetbackCheck([...blds, z]).violations).toBe(0);
    // street edge (south, y = -30) is used: a building comes closer to it than the general depth
    const minY = Math.min(...blds.flatMap((b) => (b.type === 'building' && b.footprint.type === 'polyline' ? b.footprint.points.map((p) => p.y + b.transformation.position.y) : [])));
    const minYNoStreet = Math.min(...withStreet.buildings.flatMap((b) => (b.footprint.type === 'polyline' ? b.footprint.points.map((p) => p.y + b.transformation.position.y) : [])));
    expect(minY).toBeLessThan(minYNoStreet - 0.5);
  });

  it('roof shapes add to the wall height (§ 6 Abs. 4): < 70° one third, steeper fully', () => {
    expect(roofAddition({ type: 'flat' }, 12)).toBe(0);
    // gable 45° on 12 m depth → roof 6 m → +2 m
    expect(roofAddition({ type: 'gable', angle: 45, rotated: false }, 12)).toBeCloseTo(2, 6);
    // monopitch 30° on 12 m → 6.93 m → +2.31 m
    expect(roofAddition({ type: 'monopitch', angle: 30, flipped: false }, 12)).toBeCloseTo(2.309, 2);
    // mansard-like 75° gable → counts fully
    expect(roofAddition({ type: 'gable', angle: 75, rotated: false }, 12)).toBeCloseTo(6 * Math.tan((75 * Math.PI) / 180), 6);
  });

  it('generated buildings get the chosen roof; the setbacks include it', () => {
    const roof = { type: 'gable' as const, angle: 42, rotated: false };
    // 120×80 at FAR 4 so the setbacks bind cleanly (no violations either way): the roof then genuinely lowers the
    // achievable density (flat ≈ 3.15, gable ≈ 2.92). Since the storeys are fitted per section (20.11.2026) both reach
    // FAR 3 within 3 %, so at FAR 3 the comparison was rounding noise – as before on smaller plots at FAR 2.
    const flat = run(rect(120, 80), { targetFloorAreaRatio: 4, setbackRules: { enabled: true } });
    const pitched = run(rect(120, 80), { targetFloorAreaRatio: 4, setbackRules: { enabled: true }, roof });
    expect(pitched.buildings.every((b) => b.detailing.type === 'detailed' && b.detailing.blocks.every((bl) => bl.roof?.type === 'gable'))).toBe(true);
    expect(scenarioSetbackCheck([...pitched.buildings, pitched.zone]).violations).toBe(0);
    // the roof enlarges the areas → the flat variant may stand closer / be denser
    expect(pitched.far).toBeLessThanOrEqual(flat.far + 1e-6);
  });

  it('without rules the unchanged layout (buildings on the plot line) violates them', () => {
    const r = run(rect(100, 60));
    expect(scenarioSetbackCheck([...r.buildings, r.zone]).violations).toBeGreaterThan(0);
  });

  it('setbacks keep the target where the plot allows it, and report an honest miss where it does not', () => {
    const off = run(rect(100, 60), { targetFloorAreaRatio: 2 });
    const on = run(rect(100, 60), { targetFloorAreaRatio: 2, setbackRules: { enabled: true } });
    // 100×60 at FAR 2 is reachable with setbacks: the generator must now hit it (≥ 95 %), not settle for an undershoot
    expect(on.far).toBeGreaterThanOrEqual(2 * 0.95);
    expect(on.far).toBeLessThanOrEqual(off.far * 1.05);
    // every section stays inside the floor band
    for (const f of floorsOf(on)) {
      expect(f).toBeGreaterThanOrEqual(5);
      expect(f).toBeLessThanOrEqual(12);
    }
    // a tight target the plot cannot hold with setbacks → message instead of a silent miss
    const tight = run(rect(60, 40), { targetFloorAreaRatio: 3, setbackRules: { enabled: true } });
    expect(tight.result.messages.some((m) => /Abstandsflächen/.test(m.message))).toBe(true);
  });
});

describe('Massen-Regression: hartes Geschossband, Zielerreichung, Determinismus (P0)', () => {
  const SHAPES = { slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true };
  // generate on a rectangle, optionally with streets on its edges (order: south, east, north, west), and a seed/variation
  function gen(w: number, h: number, inputs: any, opts: { halves?: number[]; seed?: number; variation?: number } = {}) {
    const z0 = makeZone(rect(w, h));
    const zone = opts.halves ? ({ ...z0, properties: { ...z0.properties, streetHalfWidths: opts.halves } } as typeof z0) : z0;
    const result = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed: opts.seed, variation: opts.variation });
    const blds = result.plotraObjects.filter((o): o is Building => o.type === 'building');
    const floors = blds.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.numberOfFloors) : []));
    const far = computeStatistics(result.plotraObjects, polygonArea(rect(w, h))).find((s) => s.name === 'FLOOR_AREA_RATIO')?.value ?? 0;
    return { result, blds, floors, far, far95: far };
  }
  const band46 = { averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, setbackRules: { enabled: true as const }, ...SHAPES };

  it('(a) every section stays inside the floor band – no under- or over-band storeys', () => {
    // tight bare plot: setbacks cap the density, but the storeys never leave [4,6]
    const tight = gen(70, 55, { targetFloorAreaRatio: 3.7, ...band46 });
    expect(tight.floors.length).toBeGreaterThan(0);
    for (const f of tight.floors) {
      expect(f).toBeGreaterThanOrEqual(4);
      expect(f).toBeLessThanOrEqual(6);
    }
    // loose plot: the band maximum is hard – the generator must NOT climb to 7/8 storeys to chase the target
    const loose = gen(90, 70, { targetFloorAreaRatio: 3.7, ...band46 });
    expect(Math.max(...loose.floors)).toBeLessThanOrEqual(6);
    expect(Math.min(...loose.floors)).toBeGreaterThanOrEqual(4);
  });

  it('(b) reaches ≥ 95 % of the target where the plot geometrically allows it (street-bordered)', () => {
    // 100×60 bordered by streets on all sides, default band [5,12], FAR 3 → reachable within the band
    const s = gen(100, 60, { targetFloorAreaRatio: 3, setbackRules: { enabled: true }, ...SHAPES }, { halves: [8, 8, 8, 8] });
    expect(s.far).toBeGreaterThanOrEqual(3 * 0.95);
    for (const f of s.floors) expect(f).toBeLessThanOrEqual(12);
    // 70×55 bordered by streets, band 4–6, FAR 3.7 → reached at the band maximum (6 storeys)
    // Geschosshöhe 3,2 m fest: bei 3,0 m (Standard seit 13.11.2026) wählt die symmetrische Zielfunktion ein U mit 92 % statt des
    // Rings mit 108 % des Ziels (beide ≈ 8 % daneben) – der Fall prüft die Erreichbarkeit, nicht die Formwahl
    const t = gen(70, 55, { targetFloorAreaRatio: 3.7, ...band46, floorHeight: 3.2 }, { halves: [7.5, 7.5, 7.5, 7.5] });
    expect(t.far).toBeGreaterThanOrEqual(3.7 * 0.95);
    expect(Math.max(...t.floors)).toBe(6);
  });

  it('(c) variation 0 is deterministic across seeds; variation 0.12 stays inside the band', () => {
    const inp = { targetFloorAreaRatio: 3.7, ...band46 };
    // variation 0: identical storeys and FAR for every seed (the choice is no longer seeded)
    const base = gen(70, 55, inp, { seed: 1, variation: 0 });
    for (const seed of [2, 3, 4, 5]) {
      const r = gen(70, 55, inp, { seed, variation: 0 });
      expect(r.floors.join(',')).toBe(base.floors.join(','));
      expect(Math.round(r.far * 1000)).toBe(Math.round(base.far * 1000));
    }
    // variation 0.12: results vary per seed but always keep the storeys inside the band
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = gen(70, 55, inp, { seed, variation: 0.12 });
      expect(r.floors.length).toBeGreaterThan(0);
      for (const f of r.floors) {
        expect(f).toBeGreaterThanOrEqual(4);
        expect(f).toBeLessThanOrEqual(6);
      }
    }
  });
});

describe('Abstandsflächen bei Dachneigungen (SächsBO § 6 Abs. 4, VwV-Abbildungen)', () => {
  // slab 30 × 12 m along x, eaves height Hw = 15 m (segmentRect order)
  const quad = [
    { x: 0, y: -6 },
    { x: 30, y: -6 },
    { x: 30, y: 6 },
    { x: 0, y: 6 },
  ];
  const areasFor = (roof: Roof) => setbackAreas([{ id: 'b', parts: [{ quad, height: 15, roof: partRoof(roof, quad) }] }]);
  const side = (areas: ReturnType<typeof areasFor>, nx: number, ny: number) => areas.filter((a) => Math.abs(a.normal.x - nx) < 1e-6 && Math.abs(a.normal.y - ny) < 1e-6);
  const t42 = Math.tan((42 * Math.PI) / 180);

  it('gable < 70°: eaves walls 0.4 (Hw + D/3), gable walls follow the gable up to 0.4 (Hw + D)', () => {
    const A = areasFor({ type: 'gable', angle: 42, rotated: false });
    const D = 6 * t42;
    for (const a of [...side(A, 0, 1), ...side(A, 0, -1)]) expect(a.depth).toBeCloseTo(0.4 * (15 + D / 3), 6);
    const gable = side(A, 1, 0);
    expect(gable).toHaveLength(2); // pentagon = two trapezoids meeting under the ridge
    expect(Math.max(...gable.map((a) => a.depth))).toBeCloseTo(0.4 * (15 + D), 6);
    // at the corners only the wall height Hw counts
    const corner = gable[0].polygon;
    expect(Math.hypot(corner[3].x - corner[0].x, corner[3].y - corner[0].y)).toBeCloseTo(0.4 * 15, 6);
  });

  it('monopitch: low eaves Hw + D/3, high wall Hw + D, side walls trapezoids', () => {
    const A = areasFor({ type: 'monopitch', angle: 10, flipped: false });
    const D = 12 * Math.tan((10 * Math.PI) / 180);
    expect(side(A, 0, 1)[0].depth).toBeCloseTo(0.4 * (15 + D), 6); // rises towards +y
    expect(side(A, 0, -1)[0].depth).toBeCloseTo(0.4 * (15 + D / 3), 6);
    const s = side(A, 1, 0);
    expect(s).toHaveLength(1);
    expect(s[0].depth).toBeCloseTo(0.4 * (15 + D), 6);
    const flipped = areasFor({ type: 'monopitch', angle: 10, flipped: true });
    expect(side(flipped, 0, -1)[0].depth).toBeCloseTo(0.4 * (15 + D), 6);
  });

  it('truncated gable: roof height capped at the cap height (as drawn)', () => {
    const A = areasFor({ type: 'truncatedGable', angle: 42, capHeight: 3, rotated: false });
    expect(side(A, 0, 1)[0].depth).toBeCloseTo(0.4 * (15 + 1), 6);
    const g = side(A, 1, 0);
    expect(g).toHaveLength(3); // slope, flat top, slope
    expect(Math.max(...g.map((a) => a.depth))).toBeCloseTo(0.4 * 18, 6);
    expect(roofAddition({ type: 'truncatedGable', angle: 42, capHeight: 3, rotated: false }, 12)).toBeCloseTo(1, 6);
  });

  it('ridge across the building swaps eaves and gable walls', () => {
    const A = areasFor({ type: 'gable', angle: 42, rotated: true });
    const D = 15 * t42;
    expect(Math.max(...side(A, 0, 1).map((a) => a.depth))).toBeCloseTo(0.4 * (15 + D), 6);
    expect(side(A, 1, 0)[0].depth).toBeCloseTo(0.4 * (15 + D / 3), 6);
  });

  it('roofs ≥ 70° count fully on eaves walls', () => {
    const steep = setbackAreas([{ id: 'b', parts: [{ quad, height: 15, roof: partRoof({ type: 'gable', angle: 75, rotated: false }, quad) }] }]);
    const D = 6 * Math.tan((75 * Math.PI) / 180);
    expect(side(steep, 0, 1)[0].depth).toBeCloseTo(0.4 * (15 + D), 6);
  });

  it('the 3 m minimum splits a gable piece where 0.4 H crosses 3 m', () => {
    // Hw = 5 m → corners 3 m (min), ridge 0.4 (5 + D)
    const A = setbackAreas([{ id: 'b', parts: [{ quad, height: 5, roof: partRoof({ type: 'gable', angle: 42, rotated: false }, quad) }] }]);
    const g = side(A, 1, 0);
    expect(g.length).toBe(4);
    expect(Math.min(...g.map((a) => a.depth))).toBeCloseTo(3, 6);
  });
});

describe('Abstandsflächen der Umgebungsbebauung', () => {
  const plot = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 40 },
    { x: 0, y: 40 },
  ];
  // existing 30 m high neighbour on the next plot (x < 0) right at the boundary → its area reaches 12 m onto our plot
  const neighbour = { id: 'n', parts: [{ quad: [{ x: -15, y: 5 }, { x: 0, y: 5 }, { x: 0, y: 35 }, { x: -15, y: 35 }], height: 30 }] };

  it('a new building standing in a neighbour\'s area is a violation; the neighbour area is reported', () => {
    const inArea = { id: 'b', parts: [{ quad: [{ x: 6, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 25 }, { x: 6, y: 25 }], height: 7 }] };
    const r = checkSetbacks([inArea], plot, undefined, 0.5, [neighbour]);
    expect(r.context?.length).toBeGreaterThan(0);
    const east = r.context!.find((a) => a.normal.x > 0.9)!;
    expect(east.depth).toBeCloseTo(12, 6);
    expect(east.issues).toContain('building');
    expect(r.violations).toBeGreaterThan(0);
    // far enough away (12 m area + own area): fine
    const away = { id: 'b', parts: [{ quad: [{ x: 18, y: 10 }, { x: 32, y: 10 }, { x: 32, y: 25 }, { x: 18, y: 25 }], height: 7 }] };
    const ok = checkSetbacks([away], plot, undefined, 0.5, [neighbour]);
    expect(ok.violations).toBe(0);
    // without the neighbour the first building would pass
    expect(checkSetbacks([inArea], plot).violations).toBe(0);
  });

  it('the generator keeps the neighbours\' areas free', () => {
    const zone = { ...makeZone(rect(80, 50)), properties: { ...makeZone(rect(80, 50)).properties, streetHalfWidths: [7.5, 0, 0, 0] } };
    // neighbour west of the zone (zone spans x −40…40), 30 m high, 2 m from the boundary (directly on it it would be a
    // fire wall to build against, Dok. 121 K1 – anbau.test.ts)
    const ctx = [{ id: 'n', polygon: [{ x: -57, y: -20 }, { x: -42, y: -20 }, { x: -42, y: 20 }, { x: -57, y: 20 }], height: 30 }];
    const r = generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.5 }, plotraObjects: [], contextBuildings: ctx });
    const blds = r.plotraObjects.filter((o) => o.type === 'building');
    expect(blds.length).toBeGreaterThan(0);
    const check = scenarioSetbackCheck([...blds, zone], undefined, ctx);
    expect(check.context?.length).toBeGreaterThan(0);
    expect(check.violations).toBe(0);
    // a neighbour area cutting a notch into a zone corner: the zone is straightened, perimeter shapes still fit and
    // the target is reached (before: every building touching the area was dropped → one building or none)
    const corner = [{ id: 'c', polygon: [{ x: 22, y: 30 }, { x: 45, y: 30 }, { x: 45, y: 45 }, { x: 22, y: 45 }], height: 30 }];
    const notch = generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.5 }, plotraObjects: [], contextBuildings: corner });
    const nb = notch.plotraObjects.filter((o) => o.type === 'building');
    expect(nb.length).toBeGreaterThan(0);
    expect(notch.messages.some((m) => /target FAR is not reached/.test(m.message))).toBe(false);
    expect(scenarioSetbackCheck([...nb, zone], undefined, corner).violations).toBe(0);
    // without knowing the neighbour the generator builds into its area
    const blind = generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.5 }, plotraObjects: [] });
    expect(scenarioSetbackCheck([...blind.plotraObjects.filter((o) => o.type === 'building'), zone], undefined, ctx).violations).toBeGreaterThan(0);
  });
});

describe('Gebäudefluchten der Umgebung', () => {
  // zone 80 × 50 (x −40…40, y −25…25), street along the south edge; neighbours west and east along the same street
  // with their street facades 4 m behind the street edge (y = −21)
  const ctx = [
    { id: 'w', polygon: [{ x: -75, y: -21 }, { x: -45, y: -21 }, { x: -45, y: -8 }, { x: -75, y: -8 }], height: 13 },
    { id: 'e', polygon: [{ x: 45, y: -21 }, { x: 80, y: -21 }, { x: 80, y: -8 }, { x: 45, y: -8 }], height: 13 },
  ];
  it('finds the building line of the neighbours along a street edge', () => {
    expect(buildingLineOffset({ x: -40, y: -25 }, { x: 40, y: -25 }, ctx.map((c) => c.polygon))).toBeCloseTo(4, 6);
    // the north edge (reversed direction) has no neighbour facades facing it
    expect(buildingLineOffset({ x: 40, y: 25 }, { x: -40, y: 25 }, ctx.map((c) => c.polygon))).toBeNull();
  });
  it('the generator puts the street facades on that line', () => {
    const z0 = makeZone(rect(80, 50));
    const zone = { ...z0, properties: { ...z0.properties, streetHalfWidths: [7.5, 0, 0, 0] } };
    const minY = (objs: any[]) => Math.min(...objs.filter((o) => o.type === 'building').flatMap((b) => buildingSolid(b)!.parts.flatMap((p) => p.quad.map((q) => q.y))));
    // a dense target so the biggest footprint (the street line) is the on-target choice within the hard band [5,12]
    const run2 = (align: boolean) => generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 2, alignToContext: align }, plotraObjects: [], contextBuildings: ctx }).plotraObjects;
    expect(minY(run2(false))).toBeCloseTo(-25, 0); // on the street line
    expect(minY(run2(true))).toBeCloseTo(-21, 0); // on the neighbours' line
  });
});

describe('Höhenstaffelung nach der Umgebung', () => {
  it('sections next to tall neighbours get more storeys than those next to low ones; setbacks stay free', () => {
    const z0 = makeZone(rect(120, 60));
    const zone = { ...z0, properties: { ...z0.properties, streetHalfWidths: [10, 0, 10, 0] } };
    // tall row west of the zone (30 m), low houses east of it (7 m), both across a gap
    const ctx = [
      { id: 'tall', polygon: [{ x: -100, y: -30 }, { x: -85, y: -30 }, { x: -85, y: 30 }, { x: -100, y: 30 }], height: 30 },
      { id: 'low', polygon: [{ x: 70, y: -30 }, { x: 80, y: -30 }, { x: 80, y: 30 }, { x: 70, y: 30 }], height: 7 },
    ];
    const gen = (on: boolean) =>
      generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 2, contextHeights: on }, plotraObjects: [], contextBuildings: ctx });
    const r = gen(true);
    const sections = r.plotraObjects
      .filter((o) => o.type === 'building')
      .flatMap((b: any) => b.detailing.blocks.map((bl: any) => ({ x: bl.centerline.reduce((s: number, p: any) => s + p.x, 0) / bl.centerline.length + b.transformation.position.x, f: bl.numberOfFloors })));
    const west = sections.filter((s) => s.x < -20);
    const east = sections.filter((s) => s.x > 20);
    expect(west.length && east.length).toBeTruthy();
    const avg = (l: { f: number }[]) => l.reduce((s, x) => s + x.f, 0) / l.length;
    expect(avg(west)).toBeGreaterThan(avg(east));
    expect(r.messages.some((m) => /staggered/.test(m.message))).toBe(true);
    expect(scenarioSetbackCheck([...r.plotraObjects.filter((o) => o.type === 'building'), zone], undefined, ctx).violations).toBe(0);
    // switched off: uniform storeys per building
    const flat = gen(false).plotraObjects.filter((o) => o.type === 'building');
    for (const b of flat as any[]) expect(new Set(b.detailing.blocks.map((bl: any) => bl.numberOfFloors)).size).toBe(1);
  });
});

describe('Einzug an fast geraden Ecken (Bauflucht über mehrere Kanten)', () => {
  const key = (a: { x: number; y: number }, b: { x: number; y: number }) => `${a.x},${a.y},${b.x},${b.y}`;
  // south edge bent by 1° in the middle (two street edges), rest plot boundary
  const poly = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
    { x: 60, y: 0.52 },
    { x: 60, y: 40 },
    { x: 0, y: 40 },
  ];
  it('nearly collinear edges with different depths get a step, no far-off spike', () => {
    const inset = insetPolygonVar(poly, (a, b) => (a.x === 0 && b.x === 30 ? 2.5 : 0))!;
    expect(inset).not.toBeNull();
    for (const p of inset) {
      expect(p.x).toBeGreaterThan(-0.01);
      expect(p.x).toBeLessThan(60.01);
      expect(p.y).toBeGreaterThan(-0.01);
      expect(p.y).toBeLessThan(40.01);
    }
    expect(inset.length).toBe(6); // the step adds one vertex
  });
  it('equal depths leave one vertex (no micro-edge)', () => {
    const inset = insetPolygonVar(poly, (a, b) => (b.y < 1 && a.y < 1 ? 2.5 : 0))!;
    expect(inset.length).toBe(5);
  });
  it('street fronts join continuing street edges to one chord', () => {
    const f = streetFronts(poly, (a, b) => a.y < 1 && b.y < 1, key);
    expect(f.get(key(poly[0], poly[1]))).toEqual([poly[0], poly[2]]);
    expect(f.get(key(poly[1], poly[2]))).toEqual([poly[0], poly[2]]);
    expect(f.has(key(poly[2], poly[3]))).toBe(false);
  });
});

describe('O-Form auf schiefwinkligen Zonen', () => {
  it('builds a ring on a zone with 84°/96° corners and an almost straight vertex', () => {
    // parallelogram-like zone 70 × 60 m with one side split by a 1° kink
    const zone = [
      { x: 0, y: 0 },
      { x: 70, y: 0 },
      { x: 76.3, y: 60 },
      { x: 6.3, y: 60 },
      { x: 3.1, y: 30.3 },
    ];
    const r = run(zone, { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, targetFloorAreaRatio: 2 });
    expect(r.result.messages.map((m) => m.message).join(' ')).not.toMatch(/do not fit/);
    const closed = r.buildings.filter((b) => {
      const p = (b.footprint as { points: { x: number; y: number }[] }).points;
      return p.length > 3 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.05;
    });
    expect(closed.length).toBe(1);
    expect(allInside(r)).toBe(true);
  });
});

describe('Überdeckung innerhalb eines Gebäudes (Nutzerschalter)', () => {
  // two parallel wings of 20 m height, 10 m courtyard → areas of 8 m each overlap (and fall on the other wing)
  const wing = (y0: number) => [{ x: 0, y: y0 }, { x: 40, y: y0 }, { x: 40, y: y0 + 12 }, { x: 0, y: y0 + 12 }];
  const plot = [{ x: -20, y: -20 }, { x: 60, y: -20 }, { x: 60, y: 60 }, { x: -20, y: 60 }];
  const rules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };
  it('one building with a narrow courtyard: violation without the switch, allowed with it', () => {
    const b = { id: 'A', parts: [{ quad: wing(0), height: 20 }, { quad: wing(22), height: 20 }] };
    expect(checkSetbacks([b], plot, rules).violations).toBeGreaterThan(0);
    expect(checkSetbacks([b], plot, { ...rules, overlapSameBuilding: true }).violations).toBe(0);
  });
  it('two buildings of one group (shared underground garage) count as one building', () => {
    const a = { id: 'A', group: 'garage', parts: [{ quad: wing(0), height: 20 }] };
    const b = { id: 'B', group: 'garage', parts: [{ quad: wing(22), height: 20 }] };
    expect(checkSetbacks([a, b], plot, { ...rules, overlapSameBuilding: true }).violations).toBe(0);
    // without a shared group they stay separate buildings
    expect(checkSetbacks([{ ...a, group: undefined }, { ...b, group: undefined }], plot, { ...rules, overlapSameBuilding: true }).violations).toBeGreaterThan(0);
  });
});

describe('Grenzbebauung (geschlossene Bauweise, Zonen-Schalter boundaryBuilding)', () => {
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const plot = box(0, 0, 60, 40);
  // slab standing on the west plot line (x = 0), a neighbour edge
  const slab = { id: 's', parts: [{ quad: box(0, 10, 12, 30), height: 16.8 }] };

  it('without the switch the wall on the neighbour edge violates, with it the area falls away (note only)', () => {
    expect(checkSetbacks([slab], { polygon: plot }).violations).toBeGreaterThan(0);
    const r = checkSetbacks([slab], { polygon: plot, boundaryBuilding: true });
    expect(r.violations).toBe(0);
    const west = r.areas.find((a) => a.normal.x < -0.9)!;
    expect(west.notes).toEqual(['boundary']);
    expect(r.notes).toBe(0); // no "past the street middle" note
  });

  it('a wall 2 m off the neighbour edge still needs its area (only walls on the line are exempt)', () => {
    const off = { id: 'o', parts: [{ quad: box(2, 10, 14, 30), height: 16.8 }] };
    expect(checkSetbacks([off], { polygon: plot, boundaryBuilding: true }).violations).toBeGreaterThan(0);
  });

  it('a street edge stays a street edge: no Grenzbebauung exemption there', () => {
    const streets = [{ a: { x: 0, y: 40 }, b: { x: 0, y: 0 }, half: 2 }];
    const r = checkSetbacks([slab], { polygon: plot, streets, boundaryBuilding: true });
    const west = r.areas.find((a) => a.normal.x < -0.9)!;
    expect(west.notes).toEqual(['street']);
  });

  it("the neighbour's firewall on the boundary throws no area onto the plot", () => {
    const inner = { id: 'n', parts: [{ quad: box(0, 10, 12, 30), height: 16.8 }] };
    // neighbour building west of the plot, its east wall on x = 0
    const neighbour = { id: 'context:1', parts: [{ quad: box(-12, 5, 0, 35), height: 18 }] };
    const without = checkSetbacks([inner], { polygon: plot }, undefined, 0.5, [neighbour]);
    expect(without.context?.some((a) => !a.ok)).toBe(true);
    const withIt = checkSetbacks([inner], { polygon: plot, boundaryBuilding: true }, undefined, 0.5, [neighbour]);
    expect(withIt.violations).toBe(0);
  });

  it('generator: with the switch the buildings move onto the neighbour edge (Neustadt, Flurstück 848/a +2)', () => {
    const Z = [{ x: -17.137, y: 38.871 }, { x: -21.563, y: -0.888 }, { x: -23.727, y: -24.824 }, { x: -25.047, y: -38.871 }, { x: 24.997, y: -38.869 }, { x: 25.047, y: -10.525 }, { x: 24.788, y: 37.53 }];
    const gap = (boundaryBuilding: boolean) => {
      const zone = makeZone(Z, 35.52, 'z1', { x: -3.198, y: 0.627 });
      Object.assign(zone.properties, { streetHalfWidths: [6.5, 6.1, 6, 7.2, 13.3, 14.6, 0], ...(boundaryBuilding ? { boundaryBuilding } : {}) });
      const r = generateOnParcel({ generativeZone: zone, inputs: { targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } }, plotraObjects: [], seed: 1 });
      const zw = worldZone(zone);
      const a = zw[6];
      const b = zw[0];
      const segd = (p: { x: number; y: number }) => {
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
      };
      const quads = r.plotraObjects.filter((o) => o.type === 'building').flatMap((o) => buildingQuads(o as Building));
      return Math.min(...quads.flat().map(segd));
    };
    expect(gap(false)).toBeGreaterThan(3);
    expect(gap(true)).toBeLessThan(0.5);
  });
});

describe('Plastizität: Sprungwände (Nutzer 26.11.2026)', () => {
  it('Loggia-Rücksprung: gegenüberliegende Leibungen sind kein Verstoß', () => {
    // 30 × 12 m, an der Südseite ein Rücksprung 3 m breit, 1,5 m tief (ein Teil mit Sprüngen wie blockOutline)
    const quad = [
      { x: 0, y: 0 }, { x: 13.5, y: 0 }, { x: 13.5, y: 1.5 }, { x: 16.5, y: 1.5 }, { x: 16.5, y: 0 }, { x: 30, y: 0 },
      { x: 30, y: 12 }, { x: 0, y: 12 }
    ];
    const plot = [{ x: -30, y: -30 }, { x: 60, y: -30 }, { x: 60, y: 45 }, { x: -30, y: 45 }];
    const res = checkSetbacks([{ id: 'b', parts: [{ quad, height: 15 }] }], plot, { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 });
    expect(res.violations).toBe(0);
  });
  it('lange gegenüberliegende Wände (Hof) bleiben ein Verstoß', () => {
    // U-Form mit 4 m breitem Hof: die Hofwände sind 10 m lang und stehen sich gegenüber
    const quad = [
      { x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 22 }, { x: 14, y: 22 }, { x: 14, y: 12 }, { x: 10, y: 12 }, { x: 10, y: 22 }, { x: 0, y: 22 }
    ];
    const plot = [{ x: -30, y: -30 }, { x: 60, y: -30 }, { x: 60, y: 60 }, { x: -30, y: 60 }];
    const res = checkSetbacks([{ id: 'b', parts: [{ quad, height: 15 }] }], plot, { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 });
    expect(res.violations).toBeGreaterThan(0);
  });
});

describe('feste Tiefe je Gebäudeklasse (MV § 6 Abs. 5 LBauO M-V)', () => {
  const mv = { ...DEFAULT_SETBACK_RULES, depthByGK: { GK3: 3, GK4: 4, GK5: 5 } };
  it('Tiefe hängt an der Gebäudeklasse, nicht an H', () => {
    expect(setbackDepth(9.5, mv)).toBe(3);   // FFB oben 6,5 m → GK 1–3
    expect(setbackDepth(15, mv)).toBe(4);    // FFB oben 12 m → GK 4
    expect(setbackDepth(25, mv)).toBe(5);    // GK 5, nicht 0,4 · 25 = 10 m
    expect(setbackDepth(25, DEFAULT_SETBACK_RULES)).toBe(10);
  });
});
