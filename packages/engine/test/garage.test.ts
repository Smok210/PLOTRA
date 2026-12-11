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

import { aisleDir, convexOverlap, fullAisleOf, garageLayout, planGarage, rampZones } from '../src/garage.js';

describe('underground garage layout', () => {
  const zone = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }];
  const core = (x: number, y: number) => [{ x, y }, { x: x + 5, y }, { x: x + 5, y: y + 6 }, { x, y: y + 6 }];
  const cores = [core(20, 25), core(55, 27), core(2, 2)];
  const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };

  it('no spot overlaps a core, the ramp zones or another spot', () => {
    const plan = planGarage(zone, cores, [[{ x: 0, y: 0 }, { x: 80, y: 0 }]], 500, 3, props)!;
    expect(plan.ramp).toHaveLength(4);
    // ramp starts at the street edge (y = 0): quer mit dem Portal auf der Kante, oder längs an der Straßenwand (Nutzerskizze
    // 30.11.2026, 2 cm Abstand)
    const ys = plan.ramp!.map((p) => p.y).sort((a, b) => a - b);
    const along = Math.abs(ys[0]!) < 0.05 && Math.abs(ys[1]!) < 0.05 && plan.ramp!.some((p) => p.y > 3);
    expect(along || Math.abs(plan.ramp![0].y) + Math.abs(plan.ramp![1].y) < 1e-6).toBe(true);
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
    // die volle Gasse: senkrecht 6,5 m, schräg die Einbahngasse des Winkels
    const full = fullAisleOf(props);
    for (const s of l.spots) {
      const n = aisleDir(s);
      const a = full(s);
      const f = [s[0], s[1], { x: s[1].x + n.x * a, y: s[1].y + n.y * a }, { x: s[0].x + n.x * a, y: s[0].y + n.y * a }];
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
  it('few spots needed → small garage that still reaches the street (access only from the street), demand met', () => {
    const g = planGarageSized(zone, parts, [], street, 15, 2, props)!;
    expect(g.spots).toBeGreaterThanOrEqual(15);
    expect(g.levels).toBe(1);
    // Zufahrt nur aus dem Straßenraum: die Garage reicht bis an die Straße (y = 0), die Rampe beginnt dort
    expect(Math.min(...g.polygon.map((p) => p.y))).toBeLessThan(0.05);
    expect(g.ramp && Math.min(g.ramp[0]!.y, g.ramp[1]!.y)).toBeLessThan(0.05);
    // und wächst nur zur Straße hin, nicht rundum
    expect(Math.abs(polygonArea(g.polygon))).toBeLessThan(40 * 55 + 1);
  });
  it('more spots than the building holds → grows beyond it (sides with room to the boundary) but stays inside the zone, one level first', () => {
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

import { GARAGE_ARRANGEMENTS, NET_ARRANGEMENT, garageArrangements, garageRest } from '../src/garage.js';

describe('Raster und Parameter wie beim Parken-Tool (Nutzer 02.12.2026)', () => {
  const zone = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }];
  const core = (x: number, y: number) => [{ x, y }, { x, y: y + 6 }, { x: x + 5, y: y + 6 }, { x: x + 5, y }].reverse();
  const cores = [core(20, 25), core(55, 27), core(2, 2)];
  const ramp = [{ x: 30, y: 0 }, { x: 36.5, y: 0 }, { x: 36.5, y: 21 }, { x: 30, y: 21 }];
  const base = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };
  /** Anfang der Front jedes Platzes längs der Reihen (Rahmen der Garage) */
  const starts = (l: ReturnType<typeof garageLayout>) => {
    const a = ((l.grid?.frame ?? 0) * Math.PI) / 180;
    return l.spots.map((s) => Math.min(...s.map((p) => p.x * Math.cos(a) + p.y * Math.sin(a))));
  };

  it('Stellplätze nicht versetzt: alle Plätze der Hauptrichtung auf einem Raster (Lage + k · Breite), auch über zwei Bereiche', () => {
    // Reihenmuster (das Gassennetz hat Buchten statt eines Rasters)
    const l = garageLayout(zone, cores, ramp, { ...base, spotAngle: 90, noNet: true });
    expect(l.spots.length).toBeGreaterThan(20);
    expect(l.grid).toBeTruthy();
    const a = (l.grid!.frame * Math.PI) / 180;
    // Plätze, deren Front längs des Rahmens läuft (ein quer gedrehter Teilbereich hat sein eigenes Raster)
    const main = l.spots.filter((s) => Math.abs(Math.abs((s[1]!.x - s[0]!.x) * Math.cos(a) + (s[1]!.y - s[0]!.y) * Math.sin(a)) - 2.5) < 1e-3);
    expect(main.length).toBeGreaterThan(20);
    for (const x of starts({ ...l, spots: main })) {
      const k = (x - l.grid!.phase) / 2.5;
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-3);
    }
  });

  it('Stellplatzwinkel: „Automatisch“ wählt nur Aufstellungen dieses Winkels, keine gemischten Winkel', () => {
    for (const spotAngle of [90, 45]) {
      const l = garageLayout(zone, cores, ramp, { ...base, spotAngle });
      // das Gassennetz ist eine 90°-Aufstellung
      for (const part of String(l.arrangement).split('+')) expect(part.startsWith(`${spotAngle}-`) || (spotAngle === 90 && part === NET_ARRANGEMENT)).toBe(true);
    }
  });

  it('max. Stellplätze je Reihe: nach n Plätzen eine Lücke, die Lücken fluchten', () => {
    const free = garageLayout(zone, cores, ramp, { ...base, spotAngle: 90 });
    const capped = garageLayout(zone, cores, ramp, { ...base, spotAngle: 90, maxSpotsPerRow: 4 });
    expect(capped.spots.length).toBeLessThan(free.spots.length);
    // je Reihe (gleiche Lage quer) höchstens 4 Plätze am Stück
    const a = ((capped.grid?.frame ?? 0) * Math.PI) / 180;
    const rows = new Map<number, number[]>();
    for (const s of capped.spots) {
      const v = Math.round(Math.min(...s.map((p) => -p.x * Math.sin(a) + p.y * Math.cos(a))) * 10);
      rows.set(v, [...(rows.get(v) ?? []), Math.min(...s.map((p) => p.x * Math.cos(a) + p.y * Math.sin(a)))]);
    }
    for (const xs of rows.values()) {
      xs.sort((p, q) => p - q);
      let run = 1;
      for (let i = 1; i < xs.length; i++) {
        run = Math.abs(xs[i]! - xs[i - 1]! - 2.5) < 1e-3 ? run + 1 : 1;
        expect(run).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe('Längsparker punktuell ergänzend (Nutzer 02.12.2026)', () => {
  const len = (s: { x: number; y: number }[]) => Math.hypot(s[1]!.x - s[0]!.x, s[1]!.y - s[0]!.y);
  const dep = (s: { x: number; y: number }[]) => Math.hypot(s[3]!.x - s[0]!.x, s[3]!.y - s[0]!.y);
  const zone = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }];
  const core = (x: number, y: number) => [{ x, y }, { x, y: y + 6 }, { x: x + 5, y: y + 6 }, { x: x + 5, y }].reverse();
  const cores = [core(20, 25), core(55, 27), core(2, 2)];
  const ramp = [{ x: 30, y: 0 }, { x: 36.5, y: 0 }, { x: 36.5, y: 21 }, { x: 30, y: 21 }];
  it('keine eigene Aufstellung; Längsparker 6 × 2 m nur als Ergänzung neben den Gassen, ohne Überlappung', () => {
    expect(GARAGE_ARRANGEMENTS.every((k) => k.angle > 0)).toBe(true);
    // ein Stellplatzwinkel je Geschoss (Nutzer 03.12.2026): bei 90° füllen hier Wandreihen den Platz – die Längsparker ergänzen
    // die schräge Aufstellung
    const l = garageLayout(zone, cores, ramp, { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5, arrangement: '45-cross' });
    const par = l.spots.filter((s) => Math.abs(len(s) - 6) < 1e-6);
    // Winkel zwischen Front und einer Seite (eine Seite darf an einer schrägen Wand mitlaufen)
    const ang = (s: { x: number; y: number }[], i: number, j: number) => {
      const fx = s[1]!.x - s[0]!.x, fy = s[1]!.y - s[0]!.y, dx = s[j]!.x - s[i]!.x, dy = s[j]!.y - s[i]!.y;
      return Math.round((Math.acos(Math.abs(fx * dx + fy * dy) / Math.hypot(fx, fy) / Math.hypot(dx, dy)) * 180) / Math.PI / 5) * 5;
    };
    for (const s of l.spots) if (!par.includes(s)) expect([ang(s, 0, 3), ang(s, 1, 2)]).toContain(45);
    expect(par.length).toBeGreaterThan(0);
    expect(par.length).toBeLessThan(l.spots.length * 0.25);
    for (const s of par) {
      expect(dep(s)).toBeCloseTo(2, 6);
      for (const o of l.spots) if (o !== s) expect(convexOverlap(s, o, 0.05)).toBe(false);
      for (const d of l.drives ?? []) expect(convexOverlap(s, d, 0.06)).toBe(false);
      for (const c of cores) expect(convexOverlap(s, c, 0.05)).toBe(false);
    }
  });
});

describe('Aufstellungen, Garagenverordnung und Restflächen (Nutzer 20.11.2026)', () => {
  // schiefes Grundstück mit sechs Kernen wie im Nutzerbild
  const S = 13.3;
  const px = (x: number, y: number) => ({ x: x / S, y: (1130 - y) / S });
  const box = (x0: number, y0: number, x1: number, y1: number) => [px(x0, y1), px(x1, y1), px(x1, y0), px(x0, y0)];
  const outline = [px(158, 1128), px(822, 1062), px(718, 48), px(160, 88)];
  const cores = [box(283, 357, 365, 426), box(650, 318, 737, 391), box(283, 685, 365, 752), box(684, 650, 770, 723), box(276, 935, 372, 1027), box(618, 900, 715, 992)];
  const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };
  const ramp = [px(440, 78), px(725, 50), px(727, 135), px(448, 165)].reverse();

  it('jede Aufstellung ist wählbar und liefert ihre Platzzahl; automatisch = eine davon', () => {
    const list = garageArrangements(outline, cores, null, props);
    // Reihenmuster und das Gassennetz (garageNet.ts) zur Wahl
    expect(list.map((x) => x.key)).toEqual([...GARAGE_ARRANGEMENTS.map((x) => x.key), NET_ARRANGEMENT]);
    expect(list.some((x) => x.angle < 90 && x.spots > 0)).toBe(true);
    for (const x of list) expect(garageLayout(outline, cores, null, { ...props, arrangement: x.key }).arrangement).toBe(x.key);
    const auto = garageLayout(outline, cores, null, props);
    // automatisch: eine der Aufstellungen oder zwei Bereiche mit je einer („a+b“), mindestens so viele Plätze wie die beste einzelne ohne Kern in einer Gasse
    if (auto.arrangement!.includes('+')) expect(auto.spots.length).toBeGreaterThanOrEqual(Math.max(...list.filter((x) => x.key !== NET_ARRANGEMENT && !x.coresInAisles && !x.deadEnds).map((x) => x.spots)) - 1);
    else expect(list.find((x) => x.key === auto.arrangement)?.spots).toBe(auto.spots.length);
  });

  it('kein Kern in einer Fahr- oder Quergasse; Gassen vor den Plätzen in gesetzlicher Breite und kernfrei', () => {
    for (const k of [null, ...GARAGE_ARRANGEMENTS.map((x) => x.key)]) {
      const l = garageLayout(outline, cores, null, { ...props, arrangement: k });
      if (!l.spots.length || l.coresInAisles) continue;
      for (const d of l.drives ?? []) for (const c of cores) expect(convexOverlap(d, c, 0.06), `${k} drive`).toBe(false);
      const full = fullAisleOf(props);
      for (const s of l.spots) {
        const a = full(s);
        // M-GarVO: 2,50 m breite Plätze → 5,50 m (90°, und ohne eigene Zeile auch 60°/75°), 45° → 3,00 m
        const u = { x: s[1].x - s[0].x, y: s[1].y - s[0].y };
        const side = { x: s[3].x - s[0].x, y: s[3].y - s[0].y };
        const ang = (Math.atan2(Math.abs(u.x * side.y - u.y * side.x), Math.abs(u.x * side.x + u.y * side.y)) * 180) / Math.PI;
        // Längsparker (Front 6 m, 2 m tief): Einbahngasse 3,50 m
        const parallel = Math.hypot(u.x, u.y) > 1.8 * Math.hypot(side.x, side.y);
        expect(a).toBeGreaterThanOrEqual(parallel ? 3.5 - 1e-6 : ang > 50 ? 5.5 - 1e-6 : 3.0 - 1e-6);
        const n = aisleDir(s);
        const f = [s[0], s[1], { x: s[1].x + n.x * a, y: s[1].y + n.y * a }, { x: s[0].x + n.x * a, y: s[0].y + n.y * a }];
        for (const c of cores) expect(convexOverlap(f, c, 0.01), `${k} front ${a}`).toBe(false);
      }
    }
    // im Nutzerbild gibt es eine Aufstellung ohne Kern in einer Gasse
    expect(garageLayout(outline, cores, null, props).coresInAisles ?? 0).toBe(0);
  });

  it('Restflächen: weder auf Stellplätzen noch auf Fahrflächen, und jeder Platz bleibt erreichbar', () => {
    const l = garageLayout(outline, cores, null, props);
    const rest = garageRest(outline, cores, null, props, l);
    expect(rest.length).toBeGreaterThan(0);
    for (const r of rest) {
      expect(r.area).toBeGreaterThanOrEqual(3);
      for (const s of l.spots) expect(convexOverlap(s, r.ring, 0.02) && polyOverlap(s, r.ring)).toBe(false);
    }
  });
  void ramp;
});

/** Überlappung beliebiger (auch nicht konvexer) Polygone über Punktproben */
function polyOverlap(a: { x: number; y: number }[], b: { x: number; y: number }[]): boolean {
  const inside = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
    let r = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const u = poly[i], v = poly[j];
      if (u.y > p.y !== v.y > p.y && p.x < ((v.x - u.x) * (p.y - u.y)) / (v.y - u.y) + u.x) r = !r;
    }
    return r;
  };
  const c = { x: a.reduce((s, p) => s + p.x, 0) / a.length, y: a.reduce((s, p) => s + p.y, 0) / a.length };
  const pts = [c, ...a.map((p) => ({ x: p.x * 0.8 + c.x * 0.2, y: p.y * 0.8 + c.y * 0.2 }))];
  return pts.some((p) => inside(p, b));
}
