import { describe, expect, it } from 'vitest';
import { cleanRules, openingAxes, patternMatches, ruleActionAt, targetMatches, type FacadeRule, type RuleCell } from './facadeRules';
import { emptyRecord, simpleFacade, type FacadeMeshes } from './facade3d';
import { resolveDesign } from './facadeDesign';
import { roofTriangles } from './roofs';
import type { PtM } from '../workspace/floorPlanDto';

const cell = (axis: number, row: number, axes = 6, rows = 5): RuleCell => ({ axis, axes, row, rows, line: 'L' });
/** Raster der Treffer (Zeilen von unten nach oben, je Zeile die Achsen) */
const grid = (r: Partial<FacadeRule> & Pick<FacadeRule, 'pattern'>, axes = 6, rows = 4) =>
  Array.from({ length: rows }, (_, row) => Array.from({ length: axes }, (_, axis) => (patternMatches(r, cell(axis, row, axes, rows)) ? 'x' : '.')).join(''));

describe('Fassadenregeln: Muster', () => {
  it('jede Achse, jede zweite, Schachbrett', () => {
    expect(grid({ pattern: 'all' })).toEqual(['xxxxxx', 'xxxxxx', 'xxxxxx', 'xxxxxx']);
    expect(grid({ pattern: 'alternate' })).toEqual(['x.x.x.', 'x.x.x.', 'x.x.x.', 'x.x.x.']);
    expect(grid({ pattern: 'alternate', offset: 1 })).toEqual(['.x.x.x', '.x.x.x', '.x.x.x', '.x.x.x']);
    expect(grid({ pattern: 'checker' })).toEqual(['x.x.x.', '.x.x.x', 'x.x.x.', '.x.x.x']);
  });

  it('jede n-te Achse, jedes n-te Geschoss, versetzt', () => {
    expect(grid({ pattern: 'everyN', n: 3 })).toEqual(['x..x..', 'x..x..', 'x..x..', 'x..x..']);
    expect(grid({ pattern: 'everyN', n: 3, offset: 1 })).toEqual(['.x..x.', '.x..x.', '.x..x.', '.x..x.']);
    expect(grid({ pattern: 'rowsN', n: 2 })).toEqual(['xxxxxx', '......', 'xxxxxx', '......']);
    expect(grid({ pattern: 'stagger', n: 3 })).toEqual(['x..x..', '.x..x.', '..x..x', 'x..x..']);
    // versetzt mit n = 2 entspricht dem Schachbrett
    expect(grid({ pattern: 'stagger', n: 2 })).toEqual(grid({ pattern: 'checker' }));
  });

  it('zufällig: deterministisch je Startwert, Anteil ungefähr eingehalten', () => {
    const r = { pattern: 'random' as const, share: 0.3, seed: 7 };
    expect(grid(r, 20, 10)).toEqual(grid(r, 20, 10));
    expect(grid(r, 20, 10)).not.toEqual(grid({ ...r, seed: 8 }, 20, 10));
    const hits = grid(r, 40, 25).join('').split('').filter((c) => c === 'x').length;
    expect(hits / 1000).toBeGreaterThan(0.24);
    expect(hits / 1000).toBeLessThan(0.36);
    expect(grid({ ...r, share: 0 }).join('')).not.toContain('x');
  });

  it('Ziele: Erdgeschoss, Regelgeschosse, oberstes Geschoss, Enden', () => {
    expect(targetMatches('ground', cell(2, 0))).toBe(true);
    expect(targetMatches('ground', cell(2, 1))).toBe(false);
    expect(targetMatches('top', cell(2, 4))).toBe(true);
    expect(targetMatches('top', cell(2, 0, 6, 1))).toBe(false); // eingeschossig: kein eigenes oberstes Geschoss
    expect(targetMatches('typical', cell(2, 2))).toBe(true);
    expect(targetMatches('typical', cell(2, 4))).toBe(false);
    expect(targetMatches('ends', cell(0, 2))).toBe(true);
    expect(targetMatches('ends', cell(5, 2))).toBe(true);
    expect(targetMatches('ends', cell(3, 2))).toBe(false);
  });

  it('die letzte zutreffende Regel gewinnt; ausgeschaltete zählen nicht', () => {
    const rules: FacadeRule[] = [
      { id: 'a', action: 'balcony', target: 'typical', pattern: 'alternate' },
      { id: 'b', action: 'loggia', target: 'top', pattern: 'all' },
      { id: 'c', action: 'none', target: 'ends', pattern: 'all' }
    ];
    expect(ruleActionAt(rules, cell(2, 1))).toBe('balcony');
    expect(ruleActionAt(rules, cell(3, 1))).toBeNull();
    expect(ruleActionAt(rules, cell(2, 4))).toBe('loggia');
    expect(ruleActionAt(rules, cell(0, 4))).toBe('none');
    expect(ruleActionAt([{ ...rules[2]!, on: false }], cell(0, 4))).toBeNull();
  });

  it('gespeicherte Regeln werden geprüft', () => {
    const r = cleanRules([{ id: 'x', action: 'balcony', target: 'all', pattern: 'everyN', n: 99, offset: 50 }, { action: 'fly', target: 'all', pattern: 'all' }, 'junk', { id: 'y', action: 'none', target: 'ends', pattern: 'random', share: 3 }]);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ n: 12, offset: 11 });
    expect(r[1]).toMatchObject({ share: 1, seed: 1 });
    expect(cleanRules(undefined)).toEqual([]);
    expect(resolveDesign({ rules: r }).rules).toHaveLength(2);
  });
});

describe('Achsen der Öffnungen', () => {
  it('je Fassadenlinie von links nach rechts (von außen gesehen), Abstand zur nächsten Achse', () => {
    const n = { x: 0, y: -1 }; // Südseite: von außen gesehen läuft „rechts“ in −x … hier: Normale (0,−1) → rechts = (−1, 0)
    const op = (x: number, y = 0, nn: PtM = n) => ({ a: { x: x - 0.6, y }, b: { x: x + 0.6, y }, n: nn });
    const ax = openingAxes([op(1.5), op(4.5), op(7.5), op(4.6), op(1.5, 10, { x: 0, y: 1 })]);
    // Südlinie: drei Achsen (4,5 und 4,6 sind eine), rechts = −x: 7,5 ist Achse 0
    expect(ax.slice(0, 4).map((a) => a.axis)).toEqual([2, 1, 0, 1]);
    expect(ax[0]!.axes).toBe(3);
    expect(ax[1]!.gap).toBeCloseTo(3, 0);
    // Nordseite: eigene Linie mit einer Achse
    expect(ax[4]!.line).not.toBe(ax[0]!.line);
    expect(ax[4]).toMatchObject({ axis: 0, axes: 1, gap: Infinity });
  });
});

const ring = (w: number, h: number): PtM[] => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h }
];

describe('Fassadenregeln im 3D (Proxy-Fassade)', () => {
  it('Balkon an jeder 2. Achse der Regelgeschosse, keine Öffnungen an den Enden', () => {
    const design = resolveDesign({
      rules: [
        { id: 'a', action: 'balcony', target: 'typical', pattern: 'alternate' },
        { id: 'b', action: 'none', target: 'ends', pattern: 'all' }
      ]
    });
    const rec = emptyRecord(design);
    simpleFacade(ring(30, 12), [3, 3, 3, 3], true, { seed: 'r', design, record: rec });
    const base = emptyRecord(resolveDesign(null));
    simpleFacade(ring(30, 12), [3, 3, 3, 3], true, { seed: 'r', record: base, design: resolveDesign(null) });
    // die Proxy-Fassade hat eigene Hash-Balkone; die Regel setzt auf den Regelgeschossen (1, 2) jede zweite Achse
    const slabsAt = (r: typeof rec, z: number) => r.slabs.filter((s) => Math.abs(s.z - (z + 0.02)) < 1e-6).length;
    expect(slabsAt(rec, 3)).toBeGreaterThan(slabsAt(base, 3));
    // Südfläche (30 m, 10 Achsen): die Enden (Achse 0 und 9) bleiben in allen Geschossen ohne Öffnung
    const south = (r: typeof rec, z: number) => r.openings.filter((o) => o.floorZ === z && o.n.y < -0.5).map((o) => o.a.x + (o.u.x * o.L) / 2);
    for (const z of [3, 6, 9]) {
      const xs = south(rec, z);
      expect(xs.some((x) => x < 3 || x > 27)).toBe(false);
      expect(xs.length).toBeGreaterThan(0);
    }
    // deterministisch
    const rec2 = emptyRecord(design);
    simpleFacade(ring(30, 12), [3, 3, 3, 3], true, { seed: 'r', design, record: rec2 });
    expect(rec2.openings.length).toBe(rec.openings.length);
    expect(rec2.slabs.length).toBe(rec.slabs.length);
  });

  it('Loggia im obersten Geschoss', () => {
    const design = resolveDesign({ rules: [{ id: 'a', action: 'loggia', target: 'top', pattern: 'everyN', n: 3 }] });
    const rec = emptyRecord(design);
    simpleFacade(ring(30, 12), [3, 3, 3], true, { seed: 'r', design, record: rec, proxy: true });
    const top = rec.openings.filter((o) => o.floorZ === 6);
    expect(top.filter((o) => o.kind === 'loggia').length).toBeGreaterThan(0);
    expect(rec.openings.filter((o) => o.floorZ < 6 && o.kind === 'loggia').length).toBe(0);
  });
});

describe('Dachgeschoss: Gauben und Dachflächenfenster', () => {
  const center = [{ x: 0, y: 5 }, { x: 24, y: 5 }];
  const tris = roofTriangles(center, 10, { type: 'gable', angle: 45, rotated: false })!;
  const glassBoxes = (m: FacadeMeshes | null) => (m?.glass?.length ?? 0) / 9;
  it('Gauben je Fensterachse an beiden Traufseiten, keine am Giebel', () => {
    const plain = simpleFacade(ring(24, 10), [3, 3, 3], false, { seed: 'g', design: resolveDesign(null) });
    const withDormers = simpleFacade(ring(24, 10), [3, 3, 3], false, { seed: 'g', design: resolveDesign(null), attic: () => ({ tris, win: 'dormer' }) })!;
    const extra = glassBoxes(withDormers) - glassBoxes(plain);
    // je Gaube ein Glasquader (12 Dreiecke); 24 m / 3 m = 8 Achsen je Traufseite, Enden ggf. frei → mindestens 6 Gauben je Seite
    expect(extra / 12).toBeGreaterThanOrEqual(12);
    expect(extra / 12).toBeLessThanOrEqual(16);
    expect(withDormers.metal_dark?.length ?? 0).toBeGreaterThan(0);
    // Gaubenkörper liegt über der Traufe (z = 9) und unter dem First (z = 14)
    const ys = (withDormers.metal_dark ?? []).filter((_, i) => i % 3 === 1);
    expect(Math.min(...ys)).toBeGreaterThan(9 + 2);
    expect(Math.max(...ys)).toBeLessThan(14);
  });

  it('Dachflächenfenster: bündig auf der Dachfläche; flaches Dach ohne Gauben', () => {
    const plain = simpleFacade(ring(24, 10), [3, 3, 3], false, { seed: 'g', design: resolveDesign(null) });
    const sky = simpleFacade(ring(24, 10), [3, 3, 3], false, { seed: 'g', design: resolveDesign(null), attic: () => ({ tris, win: 'skylight' }) })!;
    expect(glassBoxes(sky)).toBeGreaterThan(glassBoxes(plain));
    expect(sky.metal_dark).toBeUndefined();
    const low = roofTriangles(center, 10, { type: 'gable', angle: 12, rotated: false })!;
    const none = simpleFacade(ring(24, 10), [3, 3, 3], false, { seed: 'g', design: resolveDesign(null), attic: () => ({ tris: low, win: 'dormer' }) })!;
    expect(glassBoxes(none)).toBe(glassBoxes(plain));
  });
});
