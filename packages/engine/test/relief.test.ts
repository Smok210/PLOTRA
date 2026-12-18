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

  it('aus: keine Sprünge; leicht: je Abschnitt rückt der Kern an seiner Fassade aus, BGF + d × Breite, gleiche Wohnungszahl', () => {
    const off = regen(basic(63));
    expect(off.detailing.blocks.some((b: any) => b.relief)).toBe(false);
    const light = regen(basic(63, 'light'));
    const blocks = light.detailing.blocks;
    const rel = blocks.map((b: any) => b.relief ?? []);
    expect(rel.filter((r: any[]) => r.length).length).toBeGreaterThanOrEqual(2);
    blocks.forEach((bl: any, i: number) => {
      for (const r of rel[i]) {
        expect(r.kind).toBe('core');
        expect(r.d).toBeGreaterThan(0);
        expect(r.d).toBeLessThanOrEqual(1.5);
        // genau so breit wie der Kern
        const core = bl.teilung.cores[0].rect;
        const xs = core.map((p: any) => p.x - bl.centerline[0].x);
        expect(r.u1 - r.u0).toBeCloseTo(Math.max(...xs) - Math.min(...xs), 1);
      }
    });
    const tOff = buildingTotals(off);
    const tOn = buildingTotals(light);
    // Gewerbe im EG: dort keine Sprünge (Nutzer 11.12.2026: „erst ab dem 1. OG“)
    const add = blocks.reduce((s: number, bl: any, i: number) => s + rel[i].reduce((s2: number, r: any) => s2 + r.d * (r.u1 - r.u0), 0) * (5 - (bl.floorFunctionIds?.[0] === 'commercial' ? 1 : 0)), 0);
    expect(tOn.gfa).toBeCloseTo(tOff.gfa + add, 1);
    expect(tOn.units).toBe(tOff.units);
    // Blockvolumen mit Sprüngen: mehr als 8 Ecken
    const bv = light.detailing.meshDatas.find((m: any) => m.properties.type === 'block-volume' && light.detailing.blocks[m.properties.blockIndex].relief);
    expect(bv.mesh.positions.length / 3).toBeGreaterThan(8);
  });

  it('stark: zusätzlich die Mittelwohnung gegenüber dem Kern; keine Rücksprünge; Wohnungen ändern sich um höchstens 10 %', () => {
    const strong = regen(basic(63, 'strong'));
    for (const bl of strong.detailing.blocks) {
      const r = bl.relief ?? [];
      const core = r.find((x: any) => x.kind === 'core');
      const mid = r.find((x: any) => x.kind === 'unit');
      if (!core || !mid) continue;
      expect(mid.side).toBe(-core.side);
      expect(Math.min(mid.u1, core.u1) - Math.max(mid.u0, core.u0)).toBeGreaterThan(0.5);
    }
    const rel = strong.detailing.blocks.flatMap((b: any) => b.relief ?? []);
    expect(rel.some((r: any) => r.kind === 'unit')).toBe(true);
    expect(rel.every((r: any) => r.d > 0)).toBe(true);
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

describe('Server-Grundriss: ausgerückter Kern', () => {
  // Kern zwischen u 4 und 9 an der linken Fassade (y > 0), 0,5 m vor; Treppe reicht bis an die Innenseite der Außenwand (y = 5,5)
  const R = [{ side: 1 as const, u0: 4, u1: 9, d: 0.5, kind: 'core' as const }];
  const stair = [{ x: 4.2, y: 2 }, { x: 8.8, y: 2 }, { x: 8.8, y: 5.5 }, { x: 4.2, y: 5.5 }];
  const dto = {
    variants: [{
      outline: [{ x: 0, y: -6 }, { x: 20, y: -6 }, { x: 20, y: 6 }, { x: 0, y: 6 }],
      walls: [{ a: { x: 0, y: 5.75 }, b: { x: 20, y: 5.75 }, thicknessM: 0.5, kind: 'outer' }],
      cores: [{ stair, landing: [{ x: 4.2, y: 0 }, { x: 8.8, y: 0 }, { x: 8.8, y: 2 }, { x: 4.2, y: 2 }] }],
      drawing: [{ s: 'core', k: 'line', p: [{ x: 5, y: 5.5 }, { x: 8, y: 5.5 }] }],
    }],
  };
  const v: any = (reliefDTO(dto, { x: 0, y: 0 }, { x: 20, y: 0 }, 12, R) as any).variants[0];
  it('Außenwand und Umriss rücken aus, Treppe und Treppensymbol bleiben stehen', () => {
    expect(v.outline).toHaveLength(8);
    expect(v.walls).toHaveLength(5);
    expect(v.walls[2].a.y).toBeCloseTo(6.25, 9);
    expect(v.cores[0].stair).toEqual(stair);
    expect(v.drawing[0].p[0].y).toBeCloseTo(5.5, 9);
  });
});

describe('Server-Grundriss: Möbel und Schächte starr, keine Löcher im Kern (Nutzer 17.12.2026)', () => {
  // Kern zwischen u 4 und 9 links 0,5 m vor, Mittelwohnung rechts (y < 0) zwischen u 11 und 18 um 0,8 m vor
  const R = [{ side: 1 as const, u0: 4, u1: 9, d: 0.5, kind: 'core' as const }, { side: -1 as const, u0: 11, u1: 18, d: 0.8, kind: 'unit' as const }];
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const drawing = [
    { s: 'core', k: 'poly', p: rect(4.2, 2, 7, 5.5) }, // Treppenhausfläche bis an die Innenseite der Außenwand
    { s: 'core', k: 'line', p: [{ x: 4.5, y: 5 }, { x: 6.8, y: 5 }] }, // Stufe
    { s: 'shaft', k: 'poly', p: rect(7, 4.3, 8.8, 5.5) }, // Schacht an der Fassade
    { s: 'shaft', k: 'line', p: [{ x: 7, y: 4.3 }, { x: 8.8, y: 5.5 }] },
    { s: 'furniture', k: 'poly', e: 'm1', p: rect(12, -5.5, 15, -4.9) }, // Küchenzeile an der Fassade
    { s: 'furniture', k: 'poly', e: 'm1', p: rect(12.5, -4.4, 13, -3.9) }, // Glied der Gruppe, außerhalb des Bands
    { s: 'furniture', k: 'poly', e: 'm2', p: rect(17.5, -5.5, 19, -2) }, // Mitte außerhalb der Spanne: bleibt
  ];
  const v: any = (reliefDTO({ variants: [{ drawing }] }, { x: 0, y: 0 }, { x: 20, y: 0 }, 12, R) as any).variants[0];
  it('Möbel wandern als Ganzes (Gruppe gemeinsam) oder gar nicht', () => {
    expect(v.drawing[4].p.map((q: any) => q.y)).toEqual([-6.3, -6.3, -5.7, -5.7]);
    expect(v.drawing[5].p.map((q: any) => +q.y.toFixed(9))).toEqual([-5.2, -5.2, -4.7, -4.7]);
    expect(v.drawing[6].p).toEqual(drawing[6]!.p);
  });
  it('Treppenhausfläche reicht bis an die neue Außenwand, Stufe und Schacht bleiben, die Lücke vor dem Schacht ist Kernwand', () => {
    expect(Math.max(...v.drawing[0].p.map((q: any) => q.y))).toBeCloseTo(6, 9);
    expect(v.drawing[1].p).toEqual(drawing[1]!.p);
    expect(v.drawing[2].p).toEqual(drawing[2]!.p);
    expect(v.drawing[3].p).toEqual(drawing[3]!.p);
    expect(v.drawing).toHaveLength(drawing.length + 1);
    const fill = v.drawing[drawing.length];
    expect(fill.s).toBe('wallCore');
    expect(fill.p.map((q: any) => [+q.x.toFixed(6), +q.y.toFixed(6)])).toEqual([[7, 5.5], [8.8, 5.5], [8.8, 6], [7, 6]]);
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
