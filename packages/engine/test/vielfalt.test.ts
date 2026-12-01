// Typologievielfalt (Dok. 66): Eckkappen (P1)
import { describe, expect, it } from 'vitest';
import { CAP_MAX_DEG, cornerCapZones, generateCandidates } from '../src/layout.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import { ensureCCW, insetPolygon, interiorAngle, polygonArea, pointInPolygonTol, type V } from '../src/geometry.js';
import { generateOnParcel } from '../src/index.js';
import type { Building } from '../src/types.js';
import { makeZone } from './helpers.js';

const MICKTEN: V[] = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const angles = (p: V[]) => p.map((q, i) => interiorAngle(p[(i - 1 + p.length) % p.length], q, p[(i + 1) % p.length]));

describe('Eckkappen (Dok. 66 P1)', () => {
  const zone = insetPolygon(ensureCCW(MICKTEN), 3)!.polygon;

  it('cornerCapZones: Varianten liegen in der Zone, schneiden höchstens 35 % ab und tragen eine rechtwinklige Kappenecke', () => {
    const caps = cornerCapZones(zone, 10.5, { facing: 12, gable: 12, point: 12, courtyard: 12 });
    expect(caps.length).toBeGreaterThanOrEqual(6);
    const A = polygonArea(zone);
    let right = 0;
    for (const c of caps) {
      expect(polygonArea(c)).toBeGreaterThanOrEqual(0.65 * A - 1e-6);
      expect(polygonArea(c)).toBeLessThan(A);
      for (const q of c) expect(pointInPolygonTol(q, zone, 0.01)).toBe(true);
      if (angles(c).some((a) => Math.abs(a - 90) < 0.5)) right++;
    }
    expect(right).toBeGreaterThan(0);
  });

  it('Rechteck: keine spitze Ecke → keine Kappen', () => {
    const r: V[] = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }];
    expect(cornerCapZones(r, 12)).toEqual([]);
    expect(CAP_MAX_DEG).toBe(80);
  });

  it('Kandidaten auf Mickten: L und U mit Kopf vor einer spitzen Ecke, alle Gebäudeecken 80–105°', () => {
    const ls = generateCandidates(zone, {
      inputs: { laubengang: true } as never,
      cfg: DEFAULT_BLOCK_PLAN_CONFIG,
      allowed: new Set(['slab', 'L', 'U', 'O'] as const),
      depth: { slab: 10.5, L: 10.5, U: 10.5, O: 10.5 },
      point: { length: 20, width: 14, blocks: [] },
      gaps: { facing: 12, gable: 12, point: 12, courtyard: 12 },
    });
    const shapes = new Set(ls.flatMap((l) => l.buildings.map((b) => b.shape)));
    expect(shapes.has('L')).toBe(true);
    expect(shapes.has('U')).toBe(true);
    for (const l of ls)
      for (const b of l.buildings) {
        const p = b.closed ? b.points.slice(0, -1) : b.points;
        for (let i = b.closed ? 0 : 1; i < (b.closed ? p.length : p.length - 1); i++) {
          const a = interiorAngle(p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length]);
          const d = Math.min(a, 360 - a);
          expect(d).toBeGreaterThanOrEqual(79.5);
          expect(d).toBeLessThanOrEqual(105.5);
        }
      }
  });

  it('generateOnParcel auf Mickten: über 8 Seeds mehr als eine Form (vorher immer zwei Zeilen), keine Abstandsflächen-Verstöße', () => {
    const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: true, setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };
    const typ = { pointHouseBuildings: false, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true };
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      const z = makeZone(MICKTEN, 18.12, 'mickten', { x: -7.33, y: 10.835 });
      Object.assign(z.properties, { streetHalfWidths: [10.7, 20, 12.8, 0, 0, 0, 0] });
      const r = generateOnParcel({ generativeZone: z, inputs: { ...base, ...typ } as never, plotraObjects: [], seed, variation: 0.12 });
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      expect(bs.length).toBeGreaterThan(0);
      expect(r.messages.some((m) => /still violate/.test(m.message))).toBe(false);
      kinds.add(bs.map((b) => (b.footprint as { points: V[] }).points.length).sort().join('+'));
    }
    expect(kinds.size).toBeGreaterThan(1);
    expect([...kinds].some((k) => k.split('+').some((n) => Number(n) >= 3))).toBe(true);
  });
});

describe('Durchgänge (Dok. 66 P3)', () => {
  const rect: V[] = [{ x: -45, y: -35 }, { x: 45, y: -35 }, { x: 45, y: 35 }, { x: -45, y: 35 }];
  const opts = {
    inputs: {} as never,
    cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    allowed: new Set(['slab', 'L', 'U', 'O'] as const),
    depth: { slab: 12, L: 12, U: 12, O: 12 },
    point: { length: 20, width: 14, blocks: [] },
    gaps: { facing: 12, gable: 9, point: 12, courtyard: 12 },
    variants: true,
  };

  it('Ring mit Durchgang: offener Lauf über alle vier Seiten, Enden im Giebelabstand', () => {
    const ls = generateCandidates(rect, opts);
    const opened = ls.flatMap((l) => l.buildings).filter((b) => !b.closed && b.points.length >= 5);
    expect(opened.length).toBeGreaterThan(0);
    for (const b of opened) {
      const gap = Math.hypot(b.points[0].x - b.points.at(-1)!.x, b.points[0].y - b.points.at(-1)!.y);
      expect(gap).toBeGreaterThanOrEqual(9 - 1e-6);
      expect(gap).toBeGreaterThanOrEqual(8);
      expect(b.blocks.length).toBeGreaterThan(0);
    }
  });

  it('ohne Variation keine Durchgänge (das beste Layout bleibt wie bisher)', () => {
    const ls = generateCandidates(rect, { ...opts, variants: false });
    expect(ls.flatMap((l) => l.buildings).some((b) => !b.closed && b.points.length >= 5)).toBe(false);
  });

  it('nur O: keine geöffneten Varianten (U/Zeile nicht gewählt)', () => {
    const ls = generateCandidates(rect, { ...opts, allowed: new Set(['O'] as const) });
    expect(ls.length).toBeGreaterThan(0);
    for (const l of ls) for (const b of l.buildings) expect(b.closed).toBe(true);
  });
});

describe('Eckkappen: Zufallszonen (Review 21.11.2026)', () => {
  // sternförmige Zonen mit 4–12 Ecken: kein Absturz, jede Kappe liegt in der Zone, nimmt höchstens 35 % und hat keine
  // Kanten unter 10 cm
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  it('500 Zonen ohne Absturz, gültige Kappen', () => {
    for (let k = 0; k < 500; k++) {
      const n = 4 + Math.floor(rnd() * 9);
      const Z: V[] = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * 2 * Math.PI + (rnd() - 0.5) * 0.4;
        const r = 40 + rnd() * 70;
        return { x: r * Math.cos(a), y: r * Math.sin(a) };
      });
      const caps = cornerCapZones(Z, 12, { facing: 12, gable: 10, point: 12, courtyard: 12 });
      const A = polygonArea(ensureCCW(Z));
      for (const c of caps) {
        expect(polygonArea(c)).toBeGreaterThanOrEqual(0.65 * A - 1e-6);
        for (let i = 0; i < c.length; i++) expect(Math.hypot(c[i].x - c[(i + 1) % c.length].x, c[i].y - c[(i + 1) % c.length].y)).toBeGreaterThan(0.1 - 1e-9);
        for (const q of c) expect(pointInPolygonTol(q, ensureCCW(Z), 0.01)).toBe(true);
      }
    }
  });
  it('Zone aus dem Review (12 Ecken): generateOnParcel bricht nicht ab', () => {
    const Z = [{ x: 31.67, y: -1.68 }, { x: 99.41, y: 66.11 }, { x: 35.74, y: 53.9 }, { x: 0.17, y: 47.57 }, { x: -53.89, y: 89.04 }, { x: -68.21, y: 46.55 }, { x: -32.38, y: 0.54 }, { x: -75.29, y: -48.33 }, { x: -15.95, y: -27.84 }, { x: 0.85, y: -87.16 }, { x: 36.77, y: -62.5 }, { x: 97.41, y: -50.9 }];
    const r = generateOnParcel({ generativeZone: makeZone(Z), inputs: { targetFloorAreaRatio: 1.2, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 6, maxHeight: 100, slabBuildings: true, lShapedBuildings: true, uShapedBuildings: true, oShapedBuildings: true, pointHouseBuildings: false } as never, plotraObjects: [], seed: 3, variation: 0.12 });
    expect(r.success).toBe(true);
  });
});

describe('Schalter Durchgänge (inputs.openings)', () => {
  it('openings: false – auch mit Variation kein geöffneter Ring', () => {
    const R: V[] = [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }];
    for (let seed = 1; seed <= 6; seed++) {
      const r = generateOnParcel({ generativeZone: makeZone(R), inputs: { targetFloorAreaRatio: 2.2, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, oShapedBuildings: true, uShapedBuildings: false, lShapedBuildings: false, slabBuildings: false, pointHouseBuildings: false, openings: false } as never, plotraObjects: [], seed, variation: 0.12 });
      for (const b of r.plotraObjects.filter((o): o is Building => o.type === 'building')) {
        const p = (b.footprint as { points: V[] }).points;
        if (p.length >= 4) expect(Math.hypot(p[0].x - p.at(-1)!.x, p[0].y - p.at(-1)!.y)).toBeLessThan(0.01);
      }
    }
  });
});
