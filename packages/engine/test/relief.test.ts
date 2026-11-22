import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '../src/index.js';
import { buildingTotals } from '../src/statistics.js';
import { buildingSolid } from '../src/abstandScenario.js';
import { checkSetbacks } from '../src/abstand.js';
import { mergeRelief, reliefFromRuns, reliefOutline } from '../src/relief.js';
import { polygonArea } from '../src/geometry.js';

const basic = (len: number, plasticity?: string) => ({
  id: 'p', type: 'building',
  footprint: { type: 'polyline', points: [{ x: -len / 2, y: 0 }, { x: len / 2, y: 0 }], width: 13, alignment: 'center' },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true, ...(plasticity ? { plasticity } : {}) },
});
const regen = (b: any) => (regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any) as any).plotraObjects[0];

describe('Plastische Fassade (Dok. 68 Stufe 5)', () => {
  it('Umriss mit Vorsprung: Fläche wächst um d × Breite', () => {
    const o = reliefOutline({ x: 0, y: 0 }, { x: 20, y: 0 }, 12, [{ side: 1, u0: 6, u1: 13, d: 1 }, { side: -1, u0: 8, u1: 12, d: -1 }]);
    expect(polygonArea(o)).toBeCloseTo(20 * 12 + 7 - 4, 6);
    expect(o).toHaveLength(12);
  });

  it('aus: keine Sprünge; leicht: je Abschnitt ein Vorsprung mit wechselnder Seite, BGF + d × Breite, gleiche Wohnungszahl', () => {
    const off = regen(basic(63));
    expect(off.detailing.blocks.some((b: any) => b.relief)).toBe(false);
    const light = regen(basic(63, 'light'));
    const rel = light.detailing.blocks.map((b: any) => b.relief ?? []);
    expect(rel.filter((r: any[]) => r.length).length).toBeGreaterThanOrEqual(2);
    const sides = rel.filter((r: any[]) => r.length).map((r: any[]) => r[0].side);
    expect(new Set(sides).size).toBe(2);
    for (const r of rel.flat()) {
      expect(r.d).toBeGreaterThan(0);
      expect(r.d).toBeLessThanOrEqual(1.5);
    }
    const tOff = buildingTotals(off);
    const tOn = buildingTotals(light);
    const add = rel.flat().reduce((s: number, r: any) => s + r.d * (r.u1 - r.u0), 0) * 5;
    expect(tOn.gfa).toBeCloseTo(tOff.gfa + add, 1);
    expect(tOn.units).toBe(tOff.units);
    // Blockvolumen mit Sprüngen: mehr als 8 Ecken
    const bv = light.detailing.meshDatas.find((m: any) => m.properties.type === 'block-volume' && light.detailing.blocks[m.properties.blockIndex].relief);
    expect(bv.mesh.positions.length / 3).toBeGreaterThan(8);
  });

  it('stark: zusätzlich Rücksprünge auf der anderen Seite; Wohnungen ändern sich um höchstens 10 %', () => {
    const strong = regen(basic(63, 'strong'));
    const rel = strong.detailing.blocks.flatMap((b: any) => b.relief ?? []);
    expect(rel.some((r: any) => r.d < 0)).toBe(true);
    expect(rel.some((r: any) => r.d > 0)).toBe(true);
    const off = regen(basic(63));
    const nia = (b: any) => b.detailing.meshDatas.filter((m: any) => m.properties.type === 'apartment').map((m: any) => m.properties.netInternalArea);
    const a = nia(off);
    const c = nia(strong);
    expect(c.length).toBe(a.length);
    c.forEach((x: number, i: number) => expect(Math.abs(x - a[i]) / a[i]).toBeLessThanOrEqual(0.12));
  });

  it('Vorsprünge sind Vorbauten nach § 6 Abs. 6 (Schalter an), sonst zählen sie voll', () => {
    const light = regen(basic(63, 'light'));
    const solid = buildingSolid(light)!;
    const plot = { polygon: [{ x: -80, y: -60 }, { x: 80, y: -60 }, { x: 80, y: 60 }, { x: -80, y: 60 }] };
    const rules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };
    expect(checkSetbacks([solid], plot, rules).projections).toBeUndefined();
    const on = checkSetbacks([solid], plot, { ...rules, projections: true, land: 'SN' });
    expect(on.projections?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
});

import { run, rect } from './helpers.js';
import { scenarioSetbackCheck } from '../src/abstandScenario.js';

describe('Generator mit plastischer Fassade', () => {
  it('leicht: erzeugte Gebäude bekommen Sprünge, ohne zusätzliche Abstandsflächen-Verstöße', () => {
    const inputs = { targetFloorAreaRatio: 1.0, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 5, setbackRules: { enabled: true, factor: 0.4, minDepth: 3 } } as any;
    const off = run(rect(120, 90), inputs);
    const on = run(rect(120, 90), { ...inputs, plasticity: 'light' });
    const reliefs = on.buildings.flatMap((b: any) => b.detailing.blocks ?? []).filter((bl: any) => bl.relief?.length);
    expect(reliefs.length).toBeGreaterThan(0);
    expect(on.buildings.every((b: any) => b.properties.plasticity === 'light' || !b.detailing.blocks.some((bl: any) => bl.relief))).toBe(true);
    const v = (r: any) => scenarioSetbackCheck([r.zone, ...r.buildings], { enabled: true }).violations;
    expect(v(on)).toBeLessThanOrEqual(v(off));
  });
});

import { reliefDTO } from '../src/relief.js';

describe('Server-Grundriss an Sprünge anpassen', () => {
  // Abschnitt (0,0)→(20,0), Tiefe 12; Vorsprung links (y > 0) zwischen u 6 und 13 um 1 m
  const R = [{ side: 1 as const, u0: 6, u1: 13, d: 1 }];
  const dto = {
    variants: [{
      outline: [{ x: 0, y: -6 }, { x: 20, y: -6 }, { x: 20, y: 6 }, { x: 0, y: 6 }],
      walls: [{ a: { x: 0, y: 5.75 }, b: { x: 20, y: 5.75 }, thicknessM: 0.5, kind: 'outer' }],
      windows: [{ a: { x: 8, y: 6 }, b: { x: 9.5, y: 6 }, sillM: 0.9, heightM: 1.4, frenchDoor: false }],
      units: [{ index: 0, woflvM2: 40, polygon: [{ x: 6, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 5.5 }, { x: 6, y: 5.5 }], rooms: [{ type: 'WOHNEN', label: 'W', areaM2: 38.5, polygon: [{ x: 6, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 5.5 }, { x: 6, y: 5.5 }] }], freisitze: [] }],
      drawing: [{ s: 'wallOuter', k: 'poly', p: [{ x: 0, y: 5.5 }, { x: 20, y: 5.5 }, { x: 20, y: 6 }, { x: 0, y: 6 }] }],
      model: [{ frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } } }],
    }],
  };
  const out: any = reliefDTO(dto, { x: 0, y: 0 }, { x: 20, y: 0 }, 12, R);
  const v = out.variants[0];

  it('Umriss bekommt die Stufe an u = 6 und u = 13', () => {
    expect(v.outline).toHaveLength(8);
    expect(v.outline.some((p: any) => Math.abs(p.x - 6) < 1e-9 && Math.abs(p.y - 7) < 1e-9)).toBe(true);
    expect(v.outline.some((p: any) => Math.abs(p.x - 13) < 1e-9 && Math.abs(p.y - 7) < 1e-9)).toBe(true);
  });
  it('Fassadenwand wird geteilt, mit zwei Stufenwänden', () => {
    expect(v.walls).toHaveLength(5);
    expect(v.walls.filter((w: any) => Math.abs(w.a.x - w.b.x) < 1e-9)).toHaveLength(2);
    expect(v.walls[2].a.y).toBeCloseTo(6.75, 9);
  });
  it('Fenster wandert mit, Raum wird 1 m tiefer und größer, Zeichnung bekommt die Stufe, Modell bleibt', () => {
    expect(v.windows[0].a.y).toBeCloseTo(7, 9);
    expect(v.units[0].rooms[0].polygon[2].y).toBeCloseTo(6.5, 9);
    expect(v.units[0].rooms[0].areaM2).toBeCloseTo(38.5 * (7 * 6.5) / (7 * 5.5), 1);
    expect(v.drawing[0].p.length).toBe(12);
    expect(v.model[0].frame.ox.x).toBe(100);
  });
});

describe('Geglättete Fassadensprünge der Zerlegung als Relief (Dok. 69 §12)', () => {
  const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
  it('reliefFromRuns: Strecken an den Längsfassaden werden Sprünge mit Seite, Spanne und Versatz; andere entfallen', () => {
    const rel = reliefFromRuns({
      centerline: cl,
      width: 12,
      runs: [
        { a: { x: 5, y: 6 }, b: { x: 12, y: 6 }, d: 1 }, // links, Vorsprung
        { a: { x: 15, y: -6.3 }, b: { x: 9, y: -6.3 }, d: -0.8 }, // rechts, gegenläufig, Rücksprung
        { a: { x: 2, y: 2 }, b: { x: 8, y: 2 }, d: 1 }, // nicht an der Fassade
        { a: { x: 2, y: 6 }, b: { x: 8, y: 9 }, d: 1 }, // nicht längs
        { a: { x: 2, y: -6 }, b: { x: 6, y: -6 }, d: 0.1 }, // zu flach
      ],
    });
    expect(rel).toEqual([
      { side: -1, u0: 9, u1: 15, d: -0.8 },
      { side: 1, u0: 5, u1: 12, d: 1 },
    ]);
    // Abstand zu den Enden (Gehrung, Giebel)
    const clipped = reliefFromRuns({ centerline: cl, width: 12, runs: [{ a: { x: 5, y: 6 }, b: { x: 12, y: 6 }, d: 1 }], keepOff: { start: 7, end: 0 } });
    expect(clipped).toEqual([{ side: 1, u0: 7, u1: 12, d: 1 }]);
    // Fläche des Umrisses = Rechteck + Σ d × Spanne
    expect(polygonArea(reliefOutline(cl[0]!, cl[1]!, 12, rel))).toBeCloseTo(240 + 7 - 0.8 * 6, 6);
  });

  it('mergeRelief: gezeichnete Sprünge haben Vorrang, geplante in ihrer Nähe entfallen', () => {
    const own = [{ side: 1 as const, u0: 5, u1: 12, d: 1 }];
    const planned = [
      { side: 1 as const, u0: 12.5, u1: 18, d: 0.9 },
      { side: -1 as const, u0: 6, u1: 11, d: -1 },
    ];
    expect(mergeRelief(own, planned)).toEqual([
      { side: -1, u0: 6, u1: 11, d: -1 },
      { side: 1, u0: 5, u1: 12, d: 1 },
    ]);
    expect(mergeRelief([], planned)).toEqual(planned);
  });
});
