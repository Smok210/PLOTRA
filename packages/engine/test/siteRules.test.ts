// Grundstückskontext S0 und Regeltabelle (Dok. 121 §10/§11, Schritt R1): noch ohne Wirkung auf die Wahl
import { describe, expect, it } from 'vitest';
import { SITE_RULES, rampOf, siteBound, siteContext, siteSpace, siteTerms, withSite } from '../src/siteRules.js';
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
    // ab einem Viertel ungefasster Straßenlänge (Schärfung, §11.15), voll ab 70 %
    expect(rampOf(b1, 0.1)).toBe(0);
    expect(rampOf(b1, 0.25)).toBeCloseTo(0.5);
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

describe('Lageglieder S1 (R2)', () => {
  // Rechteck 100 × 70, Südkante Hauptstraße, Ostkante Nebenstraße
  const z = sq(-50, -35, 100, 70);
  const streets = [
    { a: z[0], b: z[1], half: 10 },
    { a: z[1], b: z[2], half: 6 },
  ];
  const ctx = siteContext({ ...base, zone: z, streets, neighbours: [{ polygon: sq(-50, 40, 100, 12), height: 15 }] });
  const fh = { first: 3, floor: 3 };
  const bar = (a: { x: number; y: number }, b: { x: number; y: number }, w = 12) => {
    const d = { x: b.x - a.x, y: b.y - a.y };
    const L = Math.hypot(d.x, d.y);
    const n = { x: (-d.y / L) * (w / 2), y: (d.x / L) * (w / 2) };
    const quad = [{ x: a.x - n.x, y: a.y - n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: a.x + n.x, y: a.y + n.y }];
    return { shape: 'slab', points: [a, b], closed: false, parts: [{ quad, dir: { x: d.x / L, y: d.y / L } }] };
  };
  it('ohne Kontext 0, Schranke = Summe der aktiven Gewichte', () => {
    expect(siteTerms([bar({ x: -40, y: -29 }, { x: 40, y: -29 })], [5])).toBe(0);
    withSite(ctx, 'targets', fh, () => expect(siteBound()).toBeGreaterThan(0.1));
  });
  it('Riegel an der Hauptstraße schlägt denselben Riegel im Inneren (B1)', () => {
    withSite(ctx, 'targets', fh, () => {
      const at: Record<string, number> = {}, inner: Record<string, number> = {};
      const a = siteTerms([bar({ x: -44, y: -29 }, { x: 44, y: -29 })], [5], at);
      const b = siteTerms([bar({ x: -44, y: 0 }, { x: 44, y: 0 })], [5], inner);
      expect(a).toBeLessThan(b);
      expect((inner.B1 ?? 0) - (at.B1 ?? 0)).toBeGreaterThan(0.01);
    });
  });
  it('freie Richtung kostet mehr als eine Flucht (E1/E2)', () => {
    withSite(ctx, 'targets', fh, () => {
      const straight = siteTerms([bar({ x: -30, y: 0 }, { x: 30, y: 0 }), bar({ x: -30, y: 20 }, { x: 30, y: 20 })], [5, 5]);
      const skew = siteTerms([bar({ x: -30, y: 0 }, { x: 30, y: 0 }), bar({ x: -30, y: 10 }, { x: 30, y: 30 })], [5, 5]);
      expect(skew).toBeGreaterThan(straight);
    });
  });
  it('Häuser ohne gemeinsame Flucht werden belastet, Reihen in einer Flucht nicht (E5)', () => {
    withSite(ctx, 'targets', fh, () => {
      const row: Record<string, number> = {}, loose: Record<string, number> = {};
      siteTerms([bar({ x: -40, y: 10 }, { x: -10, y: 10 }), bar({ x: 0, y: 10 }, { x: 30, y: 10 })], [5, 5], row);
      siteTerms([bar({ x: -40, y: 10 }, { x: -10, y: 10 }), bar({ x: 0, y: 3 }, { x: 30, y: 3 })], [5, 5], loose);
      expect(row.E5 ?? 0).toBe(0);
      expect(loose.E5).toBeGreaterThan(0);
    });
  });
  it('Hochpunkt ohne Auslöser und neben niedrigerem Nachbarn wird belastet (A1, D2)', () => {
    withSite(ctx, 'targets', fh, () => {
      const d: Record<string, number> = {};
      siteTerms([bar({ x: -40, y: -29 }, { x: 0, y: -29 }), bar({ x: -40, y: 25 }, { x: -10, y: 25 })], [4, 10], d);
      expect(d.A1).toBeGreaterThan(0);
      expect(d.D2).toBeGreaterThan(0);
    });
  });
});

describe('Freiraum und Licht S2 (R3)', () => {
  const z = sq(-50, -35, 100, 70);
  const ctx = siteContext({ ...base, zone: z, streets: [{ a: z[0], b: z[1], half: 8 }], neighbours: [] });
  const fh = { first: 3, floor: 3 };
  const blk = (x: number, y: number, w: number, h: number) => ({ shape: 'slab', points: [{ x, y }, { x: x + w, y }], closed: false, parts: [{ quad: sq(x, y, w, h), dir: { x: 1, y: 0 } }] });
  it('enger Abstand gegenüberliegender Fassaden wird belastet (C4), weiter Hof nicht', () => {
    withSite(ctx, 'targets', fh, () => {
      const narrow: Record<string, number> = {}, wide: Record<string, number> = {};
      siteSpace([blk(-45, -30, 90, 12), blk(-45, -12, 90, 12)], [4, 4], narrow);
      siteSpace([blk(-45, -30, 90, 12), blk(-45, 18, 90, 12)], [4, 4], wide);
      expect(narrow.C4 ?? 0).toBeGreaterThan(0);
      expect(wide.C4 ?? 0).toBe(0);
    });
  });
  it('hoher Riegel südlich vor einer Zeile verschattet sie (C6), niedriger nicht', () => {
    withSite(ctx, 'targets', fh, () => {
      const hi: Record<string, number> = {}, lo: Record<string, number> = {};
      siteSpace([blk(-45, -30, 90, 12), blk(-45, 0, 90, 12)], [10, 4], hi);
      siteSpace([blk(-45, -30, 90, 12), blk(-45, 0, 90, 12)], [3, 4], lo);
      expect(hi.C6 ?? 0).toBeGreaterThan(lo.C6 ?? 0);
    });
  });
  it('ohne Kontext 0', () => expect(siteSpace([blk(0, 0, 10, 10)], [3])).toBe(0));
  it('Fugen zwischen Teilen desselben Gebäudes sind keine Südfassaden (C6)', () => {
    withSite(ctx, 'targets', fh, () => {
      const d: Record<string, number> = {};
      // ein Gebäude aus zwei Abschnitten übereinander: die Fuge bei y = 0 zeigt nach Süden und läge im Schatten des unteren
      const two = { shape: 'slab', points: [{ x: -20, y: -12 }, { x: -20, y: 12 }], closed: false, parts: [{ quad: sq(-20, -12, 12, 12), dir: { x: 0, y: 1 } }, { quad: sq(-20, 0, 12, 12), dir: { x: 0, y: 1 } }] };
      siteSpace([two], [8], d);
      expect(d.C6 ?? 0).toBe(0);
    });
  });
});

describe('Figur statt Streuung (F1, Dok. 121 §12)', () => {
  const z = sq(-50, -35, 100, 70);
  const fh = { first: 3, floor: 3 };
  const blk = (x: number, y: number, w: number, h: number, shape = 'slab') => ({ shape, points: [{ x, y }, { x: x + w, y }], closed: false, parts: [{ quad: sq(x, y, w, h), dir: { x: 1, y: 0 } }] });
  const ctx = siteContext({ ...base, zone: z, streets: [{ a: z[0], b: z[1], half: 8 }], neighbours: [] });
  it('Hof ohne Abzug (C8), Streuung mit Insel in der Mitte belastet (C9)', () => {
    withSite(ctx, 'targets', fh, () => {
      const ring: Record<string, number> = {}, scatter: Record<string, number> = {};
      siteSpace([blk(-48, -33, 96, 12), blk(-48, 21, 96, 12), blk(-48, -21, 12, 42), blk(36, -21, 12, 42)], [4, 4, 4, 4], ring, false, true);
      siteSpace([blk(-45, -30, 25, 12), blk(-5, -30, 25, 12), blk(-45, -5, 12, 25), blk(-15, -2, 25, 12), blk(25, -5, 12, 25), blk(-5, 20, 25, 12)], [4, 4, 4, 4, 4, 4], scatter, false, true);
      expect(ring.C8 ?? 0).toBe(0);
      // die Streuung hat ein Haus als Insel in der Mitte (C9, Nutzer 14.12.2026)
      siteTerms([blk(-45, -30, 25, 12), blk(-5, -30, 25, 12), blk(-45, -5, 12, 25), blk(-15, -2, 25, 12), blk(25, -5, 12, 25), blk(-5, 20, 25, 12)], [4, 4, 4, 4, 4, 4], scatter, true);
      expect(scatter.C9).toBeGreaterThan(0);
    });
  });
  it('Häuser im Innern als Schar (E6): quer zueinander belastet, parallel nicht', () => {
    withSite(ctx, 'targets', fh, () => {
      const par: Record<string, number> = {}, cross: Record<string, number> = {};
      siteTerms([blk(-30, -5, 30, 12), blk(-30, 15, 30, 12)], [4, 4], par, true);
      siteTerms([blk(-30, -5, 30, 12), blk(10, -5, 12, 30)], [4, 4], cross, true);
      expect(par.E6 ?? 0).toBe(0);
      expect(cross.E6).toBeGreaterThan(0);
    });
  });
  it('Punkthaus nur als Familie oder am Auslöser (E7)', () => {
    withSite(ctx, 'targets', fh, () => {
      const lone: Record<string, number> = {}, family: Record<string, number> = {};
      siteTerms([blk(-40, -30, 80, 12), blk(-10, 5, 20, 20, 'point')], [5, 5], lone, true);
      siteTerms([blk(-40, -30, 80, 12), blk(-35, 5, 20, 20, 'point'), blk(15, 5, 20, 20, 'point')], [5, 5, 5], family, true);
      expect(lone.E7).toBeGreaterThan(0);
      expect(family.E7 ?? 0).toBe(0);
    });
  });
  it('Brandwand des Nachbarn anbauen (B7)', () => {
    const fw = siteContext({ ...base, zone: z, streets: [{ a: z[0], b: z[1], half: 8 }], neighbours: [{ polygon: sq(-65, -35, 15, 70), height: 15 }], boundaryEdges: [{ a: z[3], b: z[0] }] });
    expect(fw.edges.some((e) => e.kind === 'firewall')).toBe(true);
    withSite(fw, 'targets', fh, () => {
      const open: Record<string, number> = {}, built: Record<string, number> = {};
      siteTerms([blk(-40, -34, 80, 12)], [5], open, true);
      siteTerms([blk(-50, -34, 90, 12), blk(-49.95, -22, 12, 57)], [5, 5], built, true);
      expect(open.B7).toBeGreaterThan(0.04);
      expect(built.B7 ?? 0).toBeLessThan(open.B7);
    });
  });
});
