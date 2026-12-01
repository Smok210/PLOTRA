/**
 * Plan 66, Paket P2 „Zeilenschar“: parallele Zeilen im Inneren der Zone (rows.ts), nicht nur entlang ganzer Zonenseiten.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import { DEFAULT_BLOCK_PLAN_CONFIG, DEFAULT_INPUTS, PLAN } from '../src/defaults.js';
import { cross, dist, dot, norm, perp, sub, type V } from '../src/geometry.js';
import { buildingInside, DEFAULT_GAPS, generateCandidates, type LayoutBuilding } from '../src/layout.js';
import { rowDirections, rowLayouts } from '../src/rows.js';
import type { Building, PolylineFootprint } from '../src/types.js';
import { makeZone, rect } from './helpers.js';

const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };

/** größte Zahl zueinander paralleler Zeilen (2-Punkt-Footprints) eines Ergebnisses */
function parallelRows(bs: Building[]): number {
  const dirs = bs.map((b) => (b.footprint as PolylineFootprint).points).filter((p) => p.length === 2).map((p) => norm(sub(p[1], p[0])));
  // Footprints sind gebäudelokal; die Drehung des Gebäudes gehört zur Richtung
  const world = dirs.map((d, i) => {
    const r = (bs[i].transformation.rotation * Math.PI) / 180;
    return { x: d.x * Math.cos(r) - d.y * Math.sin(r), y: d.x * Math.sin(r) + d.y * Math.cos(r) };
  });
  return Math.max(0, ...world.map((a) => world.filter((b) => Math.abs(cross(a, b)) < 0.05).length));
}

const buildingsOf = (r: ReturnType<typeof generateOnParcel>) => r.plotraObjects.filter((o): o is Building => o.type === 'building');

describe('Zeilenschar Mickten (Dreieck, Flurstück 323/5)', () => {
  const Z: V[] = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
  const zone = () => {
    const z = makeZone(Z, 18.12, 'mickten', { x: -7.33, y: 10.835 });
    Object.assign(z.properties, { streetHalfWidths: [10.7, 20, 12.8, 0, 0, 0, 0] });
    return z;
  };
  const setbackRules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true };
  const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: true, setbackRules };
  const gen = (seed: number, extra: object = {}) => generateOnParcel({ generativeZone: zone(), inputs: { ...base, ...NONE, slabBuildings: true, ...extra }, plotraObjects: [], seed, variation: 0.12 });

  it('mit Abstandsflächen (Fixture): parallele Zeilen im Inneren, nur Zeilen, keine Verstöße', () => {
    // Vorher (nur Randzeilen) lagen die Zeilen an zwei verschiedenen Zonenseiten, nie parallel. Mehr als zwei Zeilen passen
    // hier nicht: Laubengang 10,5 m + lichter Abstand ≥ 12 m, die Nachbarkante um die Abstandsfläche eingerückt – die
    // dritte Zeile bliebe an der 35°-Spitze unter der Mindestlänge.
    let best = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = gen(seed);
      const bs = buildingsOf(r);
      expect(bs.length).toBeGreaterThan(0);
      for (const b of bs) expect((b.footprint as PolylineFootprint).points.length).toBe(2);
      expect(r.messages.some((m) => /Abstandsflächen: .* still violate/.test(m.message))).toBe(false);
      best = Math.max(best, parallelRows(bs));
    }
    expect(best).toBeGreaterThanOrEqual(2);
  });

  it('ohne Abstandsflächen, GFZ 2,0: mindestens ein Klick mit ≥ 3 parallelen Zeilen', () => {
    let best = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = gen(seed, { setbackRules: { enabled: false }, targetFloorAreaRatio: 2.0 });
      const bs = buildingsOf(r);
      for (const b of bs) expect((b.footprint as PolylineFootprint).points.length).toBe(2);
      best = Math.max(best, parallelRows(bs));
    }
    expect(best).toBeGreaterThanOrEqual(3);
  });
});

describe('Zeilenschar Rechteck 60 × 90', () => {
  it('nur Zeilen: es entsteht eine Schar aus ≥ 3 parallelen Zeilen', () => {
    let best = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = generateOnParcel({ generativeZone: makeZone(rect(60, 90)), inputs: { ...NONE, slabBuildings: true }, plotraObjects: [], seed, variation: 0.12 });
      const bs = buildingsOf(r);
      expect(bs.length).toBeGreaterThan(0);
      best = Math.max(best, parallelRows(bs));
    }
    expect(best).toBeGreaterThanOrEqual(3);
  });

  it('die Kandidaten enthalten die Schar (generateCandidates mit nur Zeilen)', () => {
    const ls = generateCandidates(rect(60, 90), {
      inputs: DEFAULT_INPUTS,
      cfg: DEFAULT_BLOCK_PLAN_CONFIG,
      allowed: new Set(['slab']),
      depth: { slab: 13, L: 13, U: 13, O: 13 },
      point: { length: 19, width: 18, blocks: [] },
    });
    expect(ls.some((l) => l.buildings.length >= 3)).toBe(true);
  });
});

describe('rowLayouts (Einheit)', () => {
  const zone = rect(60, 90);
  const w = 13;
  const gaps = { ...DEFAULT_GAPS, facing: 15 };
  const ls = rowLayouts(zone, {
    inputs: DEFAULT_INPUTS,
    cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    allowed: new Set(['slab']),
    depth: { slab: w, L: w, U: w, O: w },
    point: { length: 19, width: 18, blocks: [] },
    gaps,
  });

  it('Richtungen: die Rechteckseiten (zweimal parallel) und Ost-West fallen zusammen', () => {
    expect(rowDirections(zone).length).toBe(2);
  });

  it('liefert Scharen mit mindestens zwei Zeilen, darunter drei Zeilen (77 m Spanne, Raster 28 m)', () => {
    expect(ls.length).toBeGreaterThan(0);
    for (const l of ls) expect(l.buildings.length).toBeGreaterThanOrEqual(2);
    expect(ls.some((l) => l.buildings.length === 3)).toBe(true);
  });

  it('Zeilen parallel, lichter Abstand ≥ verlangter Abstand, Mindestlänge, alle in der Zone', () => {
    const check = (a: LayoutBuilding, b: LayoutBuilding) => {
      const da = norm(sub(a.points[1], a.points[0]));
      const db = norm(sub(b.points[1], b.points[0]));
      expect(Math.abs(cross(da, db))).toBeLessThan(1e-6);
      // Abstand der Mittellinien minus Tiefe = lichte Weite zwischen den Fassaden
      const clear = Math.abs(dot(sub(b.points[0], a.points[0]), perp(da))) - w;
      expect(clear).toBeGreaterThanOrEqual(gaps.facing - 0.05);
    };
    for (const l of ls) {
      for (const b of l.buildings) {
        expect(b.shape).toBe('slab');
        expect(b.points.length).toBe(2);
        expect(dist(b.points[0], b.points[1])).toBeGreaterThanOrEqual(PLAN.minBlock - 1e-6);
        expect(buildingInside(b, zone)).toBe(true);
        expect(b.blocks.length).toBeGreaterThan(0);
      }
      for (let i = 0; i < l.buildings.length; i++) for (let j = i + 1; j < l.buildings.length; j++) check(l.buildings[i], l.buildings[j]);
    }
  });

  it('zu kleine Zone: keine Schar', () => {
    expect(rowLayouts(rect(30, 30), { inputs: DEFAULT_INPUTS, cfg: DEFAULT_BLOCK_PLAN_CONFIG, allowed: new Set(['slab']), depth: { slab: 13, L: 13, U: 13, O: 13 }, point: { length: 19, width: 18, blocks: [] } })).toEqual([]);
  });
});

describe('Zeilenschar und Hindernisse (Review 21.11.2026)', () => {
  it('Hindernisstreifen am Rand: Zeilen werden davor gekürzt statt verworfen; Hindernis in der Mitte teilt die Zeile', () => {
    const Z = rect(90, 60);
    const base = { inputs: DEFAULT_INPUTS, cfg: DEFAULT_BLOCK_PLAN_CONFIG, allowed: new Set(['slab'] as const), depth: { slab: 12, L: 12, U: 12, O: 12 }, point: { length: 19, width: 18, blocks: [] } };
    const rand = [{ x: 42, y: -30 }, { x: 45, y: -30 }, { x: 45, y: 30 }, { x: 42, y: 30 }];
    const withEdge = rowLayouts(Z, { ...base, obstacles: [rand] });
    // Zeilen parallel zur langen Seite (x-Richtung) gibt es weiter, sie enden vor dem Streifen
    const xRows = withEdge.flatMap((l) => l.buildings).filter((b) => Math.abs(b.points[0].y - b.points[1].y) < 1e-6);
    expect(xRows.length).toBeGreaterThan(0);
    for (const b of xRows) for (const p of b.points) expect(p.x).toBeLessThanOrEqual(42 + 1e-6);
    const mitte = [{ x: -3, y: -40 }, { x: 3, y: -40 }, { x: 3, y: 40 }, { x: -3, y: 40 }];
    const split = rowLayouts(Z, { ...base, obstacles: [mitte] }).flatMap((l) => l.buildings).filter((b) => Math.abs(b.points[0].y - b.points[1].y) < 1e-6);
    expect(split.some((b) => b.points.every((p) => p.x <= -3 + 1e-6))).toBe(true);
    expect(split.some((b) => b.points.every((p) => p.x >= 3 - 1e-6))).toBe(true);
  });
});
