// Grundstückskontext S0 und Regeltabelle (Dok. 121 §10/§11, Schritt R1): noch ohne Wirkung auf die Wahl
import { describe, expect, it } from 'vitest';
import { SITE_RULES, rampOf, siteContext } from '../src/siteRules.js';
import { generateOnParcel, setSiteContextSink } from '../src/generate.js';
import { makeZone } from './helpers.js';
import type { SiteContext } from '../src/siteRules.js';

const sq = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const base = { north: { x: 0, y: 1 }, far: 1.6, floorHeight: 3, firstFloorHeight: 3 };

describe('Regeltabelle', () => {
  it('Kennungen eindeutig, Rampen gültig, alle Gruppen A–F', () => {
    const ids = SITE_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(SITE_RULES.map((r) => r.group))).toEqual(new Set(['A', 'B', 'C', 'D', 'E', 'F']));
    for (const r of SITE_RULES) if (r.ramp) expect(r.ramp.width).toBeGreaterThan(0);
    const b1 = SITE_RULES.find((r) => r.id === 'B1')!;
    expect(rampOf(b1, 0.3)).toBe(0);
    expect(rampOf(b1, 0.6)).toBeCloseTo(0.5);
    expect(rampOf(b1, 2)).toBe(1);
  });
});

describe('Grundstückskontext', () => {
  // Viereck mit 52°-Spitze bei (0, 0), Südkante Nachbar, sonst Straßen
  const tip = [{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }];
  const streets = [
    { a: tip[1], b: tip[2], half: 6 },
    { a: tip[2], b: tip[3], half: 10 },
    { a: tip[3], b: tip[0], half: 6 },
  ];
  const neighbours = [{ polygon: sq(20, -25, 30, 12), height: 15 }];
  const c = siteContext({ ...base, zone: tip, streets, neighbours, farMaxHeight: 45 });

  it('Kanten: Nachbar im Süden, drei Straßen, eine davon Hauptstraße', () => {
    expect(c.edges.map((e) => e.kind)).toEqual(['neighbour', 'street', 'street', 'street']);
    expect(c.edges[2].rank).toBe('main');
    expect(c.edges[0].neighbourHeight).toBe(15);
    // Außenseite der Südkante zeigt nach Süden
    expect(Math.abs(c.edges[0].azimuth - 180)).toBeLessThan(1);
  });
  it('Auslöser: die 52°-Spitze an einer Straße', () => {
    const t = c.triggers.find((x) => x.kind === 'tip');
    expect(t).toBeDefined();
    expect(Math.round(t!.angle)).toBe(52);
    expect(t!.at).toEqual({ x: 0, y: 0 });
  });
  it('Nachbarn, Dominante, Dichte, Raster, Sonne', () => {
    expect(c.neighbours.meanFloors).toBe(5);
    expect(c.neighbours.dominant).toBe(45);
    expect(c.density.L).toBeCloseTo(4);
    expect(c.density.kind).toBe('edge');
    expect(c.raster.freeCells * 4).toBeGreaterThan(0.9 * c.area);
    expect(c.raster.freeCells * 4).toBeLessThan(1.1 * c.area);
    expect(c.sun.factor).toBeGreaterThan(1.1);
    expect(c.sun.factor).toBeLessThan(1.4);
    expect(c.active).toContain('A3');
    expect(c.active).not.toContain('B2');
  });
  it('gemerkt: zweiter Aufruf ohne Rechnung', () => {
    const c2 = siteContext({ ...base, zone: tip, streets, neighbours, farMaxHeight: 45 });
    expect(c2.cached).toBe(true);
    expect(c2.ms).toBe(0);
  });
  it('ohne Straßen und Nachbarn: Regeln mit diesen Bedürfnissen sind aus', () => {
    const r = siteContext({ ...base, zone: sq(0, 0, 60, 40), neighbours: [] });
    expect(r.edges.every((e) => e.kind === 'open')).toBe(true);
    expect(r.triggers).toEqual([]);
    expect(r.active).not.toContain('B1');
    expect(r.active).not.toContain('D2');
    expect(r.density.highPoint).toBe(true);
  });
  it('Einzelhausgebiet: kein Hochpunkt (A4), Garagen zählen nicht', () => {
    const houses = [0, 20, 40].map((x) => ({ polygon: sq(x, -20, 10, 10), height: 6 }));
    const garages = [0, 20].map((x) => ({ polygon: sq(x + 12, -16, 3, 6), height: 2.5 }));
    const r = siteContext({ ...base, zone: sq(0, 0, 60, 40), neighbours: [...houses, ...garages] });
    expect(r.neighbours.count).toBe(3);
    expect(r.density.highPoint).toBe(false);
  });
});

describe('im Generator (ohne Wirkung)', () => {
  it('jede Zone bekommt einen Kontext; das Ergebnis ist mit und ohne Empfänger gleich', () => {
    const z = makeZone(sq(0, 0, 80, 50));
    const req = { generativeZone: z, inputs: { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.2 }, plotraObjects: [], deferGarage: true };
    const a = generateOnParcel(req);
    const got: SiteContext[] = [];
    setSiteContextSink((c) => got.push(c));
    try {
      const b = generateOnParcel(req);
      expect(got.length).toBeGreaterThan(0);
      expect(JSON.stringify(b.plotraObjects)).toBe(JSON.stringify(a.plotraObjects));
    } finally {
      setSiteContextSink(null);
    }
  });
});
