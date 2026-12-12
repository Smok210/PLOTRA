import { describe, expect, it } from 'vitest';
import { decomposePolygon, facadeRuns, flattenJogs } from '../src/decompose.js';
import { reliefFromRuns, reliefOutline } from '../src/relief.js';
import { polygonArea } from '../src/geometry.js';

const rot = (pts: { x: number; y: number }[], deg: number) => pts.map((p) => ({ x: p.x * Math.cos((deg * Math.PI) / 180) - p.y * Math.sin((deg * Math.PI) / 180), y: p.x * Math.sin((deg * Math.PI) / 180) + p.y * Math.cos((deg * Math.PI) / 180) }));
// T: Riegel 50 × 12 (y 0…12), Stamm 12 breit von y = 12 bis 35, mittig
const T = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -25, y: 12 }];
// X: zwei Riegel 50 × 12 gekreuzt
const X = [{ x: -25, y: -6 }, { x: -6, y: -6 }, { x: -6, y: -25 }, { x: 6, y: -25 }, { x: 6, y: -6 }, { x: 25, y: -6 }, { x: 25, y: 6 }, { x: 6, y: 6 }, { x: 6, y: 25 }, { x: -6, y: 25 }, { x: -6, y: 6 }, { x: -25, y: 6 }];

describe('Polygon-Zerlegung mit Knoten (Dok. 69 Schritt 1)', () => {
  it('T: durchlaufender Riegel + anstoßender Stamm mit Fuge (rechtwinklig), verdeckte Strecke am Riegel', () => {
    const d = decomposePolygon(T)!;
    expect(d.parts).toHaveLength(2);
    const bar = d.parts.find((p) => Math.abs(polygonArea(p.polygon) - 600) < 1)!;
    const stem = d.parts.find((p) => p !== bar)!;
    expect(bar.kind).toBe('line');
    expect(stem.line!.joints).toBeDefined();
    const j = stem.line!.joints!;
    expect(j.start === 0 || j.end === 0).toBe(true);
    expect(bar.line!.covered).toHaveLength(1);
    const cv = bar.line!.covered![0]!;
    expect(Math.hypot(cv.b.x - cv.a.x, cv.b.y - cv.a.y)).toBeCloseTo(12, 1);
    expect(d.chords).toHaveLength(1);
  });

  it('X: drei Teile (ein durchlaufender Riegel, zwei Stämme), gedreht ebenso', () => {
    for (const deg of [0, 23]) {
      const d = decomposePolygon(rot(X, deg))!;
      expect(d.parts).toHaveLength(3);
      expect(d.parts.filter((p) => p.line?.joints).length).toBe(2);
    }
  });

  it('schräges T (Stamm 70° zum Riegel): Fuge mit Gehrung 20°', () => {
    // Stamm unter 70° angesetzt
    const a = (70 * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const w = 12;
    const L = 22;
    const b0 = { x: -w / 2 / dy, y: 12 };
    const b1 = { x: w / 2 / dy, y: 12 };
    const T70 = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: b1.x, y: 12 }, { x: b1.x + L * dx, y: 12 + L * dy }, { x: b0.x + L * dx, y: 12 + L * dy }, { x: b0.x, y: 12 }, { x: -25, y: 12 }];
    const d = decomposePolygon(T70)!;
    expect(d.parts).toHaveLength(2);
    const stem = d.parts.find((p) => p.line?.joints)!;
    const j = stem.line!.joints!;
    expect(Math.abs((j.start ?? j.end)!)).toBeCloseTo(20, 0);
  });

  it('Riegel mit Kopfbau (Punkthaus): Linie + Fächer', () => {
    const P = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: -4 }, { x: 60, y: -4 }, { x: 60, y: 16 }, { x: 40, y: 16 }, { x: 40, y: 12 }, { x: 0, y: 12 }];
    const d = decomposePolygon(P)!;
    expect(d).not.toBeNull();
    expect(d.parts.length).toBe(2);
  });

  it('einfache Formen bleiben ein Teil; zu spitzer Knoten oder Unförmiges: null', () => {
    expect(decomposePolygon([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 12 }, { x: 0, y: 12 }])!.parts).toHaveLength(1);
    // Stamm unter 40° (zu spitz)
    const a = (40 * Math.PI) / 180;
    const off = 6 / Math.sin(a);
    const P = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: off, y: 12 }, { x: off + 25 * Math.cos(a), y: 12 + 25 * Math.sin(a) }, { x: -off + 25 * Math.cos(a), y: 12 + 25 * Math.sin(a) }, { x: -off, y: 12 }, { x: -25, y: 12 }];
    const d = decomposePolygon(P);
    expect(d === null || d.parts.every((p) => !p.line?.joints || Math.abs((p.line.joints.start ?? p.line.joints.end ?? 0)) <= 30)).toBe(true);
  });
});

// Dok. 69 §12: schräge Sprünge, verdrehte Raster, gefaste Ecken
const len2 = (r: { a: { x: number; y: number }; b: { x: number; y: number } }) => Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y);
// Riegel 40 × 12 mit schrägem Sprung (Sprungkante 45°, 1,5 m) in der unteren Fassade
const OBL = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 21.5, y: -1.5 }, { x: 40, y: -1.5 }, { x: 40, y: 12 }, { x: 0, y: 12 }];
// T, rechte Stammfassade springt ab y = 24 um 1,2 m vor (Sprungkante 45°)
const TJOG = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 22.8 }, { x: 7.2, y: 24 }, { x: 7.2, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -25, y: 12 }];
// T mit vier gefasten Riegelecken (1,5 m unter 45°)
const TCHAM = [{ x: -23.5, y: 0 }, { x: 23.5, y: 0 }, { x: 25, y: 1.5 }, { x: 25, y: 10.5 }, { x: 23.5, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -23.5, y: 12 }, { x: -25, y: 10.5 }, { x: -25, y: 1.5 }];

describe('Glättung schräger Sprünge vor der Zerlegung (Dok. 69 §12)', () => {
  it('schräger Sprung in schief stehender Fassade: Riegel wird Linie, der Vorsprung bleibt als Fassadensprung erhalten', () => {
    for (const deg of [0, 17, -33]) {
      const d = decomposePolygon(rot(OBL, deg))!;
      expect(d).not.toBeNull();
      expect(d.parts).toHaveLength(1);
      expect(d.parts[0]!.kind).toBe('line');
      expect(d.jogs).toHaveLength(1);
      expect(d.jogs[0]!.kind).toBe('jog');
      expect(d.jogs[0]!.depth).toBeCloseTo(1.5, 2);
      // Vorsprung 1,5 m über das 18,5 m lange Stück hinter der Sprungkante
      expect(d.runs).toHaveLength(1);
      expect(d.runs[0]!.d).toBeCloseTo(1.5, 2);
      expect(len2(d.runs[0]!)).toBeCloseTo(18.5, 1);
      expect(d.parts[0]!.line!.facadeRuns).toHaveLength(1);
    }
  });

  it('zwei leicht verdrehte Raster (8°) mit Sprung quer: der Sprung wird geglättet, der Knick zwischen den Rastern bleibt', () => {
    const t8 = Math.tan((8 * Math.PI) / 180);
    const P = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 12 }, { x: 20, y: 12 }, { x: 20, y: 13 }, { x: 0, y: 13 + 20 * t8 }];
    for (const deg of [0, 61]) {
      const f = flattenJogs(rot(P, deg));
      expect(f.jogs.map((j) => j.kind)).toEqual(['jog']);
      expect(f.jogs[0]!.depth).toBeCloseTo(1, 1);
      expect(f.polygon).toHaveLength(5);
      expect(f.polygon.every((p, i) => len2({ a: p, b: f.polygon[(i + 1) % 5]! }) > 3)).toBe(true);
    }
  });

  it('T mit schrägem Sprung am Stamm: zerlegbar (vorher nicht), der Rücksprung liegt am Stamm', () => {
    const d = decomposePolygon(TJOG)!;
    expect(d).not.toBeNull();
    expect(d.parts).toHaveLength(2);
    const stem = d.parts.find((p) => p.line?.joints)!;
    expect(stem.line!.facadeRuns).toHaveLength(1);
    const r = stem.line!.facadeRuns![0]!;
    expect(r.d).toBeCloseTo(-1.2, 2);
    expect(len2(r)).toBeCloseTo(10.8, 1);
    // der durchlaufende Riegel hat keinen Sprung
    expect(d.parts.find((p) => p !== stem)!.line!.facadeRuns).toBeUndefined();
  });

  it('Kette bis zur Fassade: der Rücksprung des Stamms wird zum Relief des Abschnitts und stellt die gezeichnete Fassade wieder her', () => {
    const d = decomposePolygon(TJOG)!;
    const stem = d.parts.find((p) => p.line?.joints)!.line!;
    expect(stem.points).toHaveLength(2);
    const rel = reliefFromRuns({ centerline: stem.points, width: stem.width, runs: stem.facadeRuns! });
    expect(rel).toHaveLength(1);
    expect(rel[0]!.d).toBeCloseTo(-1.2, 2);
    expect(rel[0]!.u1 - rel[0]!.u0).toBeCloseTo(10.8, 1);
    const out = reliefOutline(stem.points[0]!, stem.points[1]!, stem.width, rel);
    // die gezeichneten Ecken der Stammfassade (x = 6 von der Fuge bis y = 22,8) liegen wieder auf dem Umriss
    const near = (q: { x: number; y: number }) => Math.min(...out.map((p) => Math.hypot(p.x - q.x, p.y - q.y)));
    expect(near({ x: 6, y: 22.8 })).toBeLessThan(0.15);
    expect(near({ x: 6, y: 12 })).toBeLessThan(0.15);
  });

  it('gefaste Ecken (Schrägen bis 3 m) werden ergänzt: T mit vier gefasten Riegelecken ist zerlegbar, ohne Fassadensprünge', () => {
    for (const deg of [0, 17]) {
      const d = decomposePolygon(rot(TCHAM, deg))!;
      expect(d).not.toBeNull();
      expect(d.parts).toHaveLength(2);
      expect(d.jogs.filter((j) => j.kind === 'corner')).toHaveLength(4);
      expect(d.runs).toHaveLength(0);
    }
  });

  it('echte Formen bleiben: Knick 10° mit 30-m-Schenkeln behält die Ecke, 3,5 m Versatz und spitze Formen werden nicht geglättet', () => {
    const k = (10 * Math.PI) / 180;
    const KN = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30 + 30 * Math.cos(k), y: 30 * Math.sin(k) }, { x: 30 + 30 * Math.cos(k) - 12 * Math.sin(k), y: 30 * Math.sin(k) + 12 * Math.cos(k) }, { x: 30 - 12 * Math.tan(k / 2), y: 12 }, { x: 0, y: 12 }];
    expect(flattenJogs(KN).jogs).toHaveLength(0);
    const DEEP = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: -3.5 }, { x: 40, y: -3.5 }, { x: 40, y: 12 }, { x: 0, y: 12 }];
    expect(flattenJogs(DEEP).jogs).toHaveLength(0);
    // spitzer Keil: die kurze Kante an der Spitze ist keine Fase (die Nachbarkanten würden umklappen)
    const W = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 1 }, { x: 0, y: 12 }];
    expect(flattenJogs(W).polygon.length).toBeGreaterThanOrEqual(4);
  });

  it('facadeRuns: Nische 1 m tief und 5 m breit ergibt einen Rücksprung über 5 m; die Fassadenstrecken zeigen in Umlaufrichtung', () => {
    const orig = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 1 }, { x: 15, y: 1 }, { x: 15, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 0, y: 12 }];
    const flat = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 0, y: 12 }];
    const r = facadeRuns(orig, flat);
    expect(r).toHaveLength(1);
    expect(r[0]!.d).toBeCloseTo(-1, 2);
    expect(r[0]!.a.x).toBeCloseTo(10, 1);
    expect(r[0]!.b.x).toBeCloseTo(15, 1);
    expect(facadeRuns(flat, flat)).toHaveLength(0);
  });
});

import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '../src/index.js';
import { buildingTotals } from '../src/statistics.js';
import { scenarioSetbackCheck } from '../src/abstandScenario.js';

const basicPoly = (poly: { x: number; y: number }[]) => ({
  id: 'fz', type: 'building', footprint: { type: 'polygon', polygon: poly },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: i === 0 ? 'commercial' : 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true },
});

describe('Zerlegung beim Teilen (regenerateBuilding)', () => {
  it('T-Polygon: zwei Gebäude eines Verbunds, beide mit Wohnungen; Fuge und verdeckte Strecke bleiben im Umriss', () => {
    const r: any = regenerateBuilding({ building: basicPoly(T), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
    expect(r.success).toBe(true);
    const bs = r.plotraObjects;
    expect(bs).toHaveLength(2);
    expect(bs[0].id).toBe('fz');
    expect(new Set(bs.map((b: any) => b.properties.complexId)).size).toBe(1);
    for (const b of bs) {
      expect(b.detailing.type).toBe('detailed');
      expect(buildingTotals(b).units).toBeGreaterThan(0);
    }
    expect(bs.some((b: any) => b.footprint.joints)).toBe(true);
    expect(bs.some((b: any) => b.footprint.covered?.length)).toBe(true);
    // Verbund: an der Fuge keine Abstandsflächen gegeneinander
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 60, y: 70 }, { x: -60, y: 70 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', name: 'z', isLocked: false, isVisible: true } };
    expect(scenarioSetbackCheck([zone, ...bs] as any, { enabled: true }).violations).toBe(0);
  });

  it('Kern an den Knoten: der durchlaufende Riegel legt seine Kerne an die verdeckte Strecke (Dok. 69 §8)', () => {
    const r: any = regenerateBuilding({ building: basicPoly(T), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
    const bar = r.plotraObjects.find((b: any) => b.footprint.covered?.length);
    const c = bar.footprint.covered[0];
    const segDist = (p: { x: number; y: number }) => {
      const ab = { x: c.b.x - c.a.x, y: c.b.y - c.a.y };
      const t = Math.max(0, Math.min(1, ((p.x - c.a.x) * ab.x + (p.y - c.a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y)));
      return Math.hypot(p.x - c.a.x - t * ab.x, p.y - c.a.y - t * ab.y);
    };
    const cores = bar.detailing.blocks.flatMap((bl: any) => bl.teilung?.cores ?? []);
    expect(cores.length).toBeGreaterThan(0);
    // keine Abschnittsgrenze in der Strecke: ein Abschnitt liegt mittig darüber, sein Kern an der verdeckten Fassade
    const sx = bar.detailing.blocks.map((bl: any) => bl.centerline[0].x).slice(1);
    expect(sx.every((x: number) => x < c.a.x - 1 || x > c.b.x + 1)).toBe(true);
    const near = cores.filter((k: any) => Math.min(...k.rect.map(segDist)) < 0.6);
    expect(near).toHaveLength(1);
    const cx = near[0].rect.reduce((s: number, p: any) => s + p.x, 0) / near[0].rect.length;
    expect(Math.abs(cx)).toBeLessThan(2);
  });

  it('schräges T: das anstoßende Teil hat am Fugenende eine Gehrung (Übergangsfeld)', () => {
    const a = (70 * Math.PI) / 180;
    const off = 6 / Math.sin(a);
    const P = [{ x: -25, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: off, y: 12 }, { x: off + 22 * Math.cos(a), y: 12 + 22 * Math.sin(a) }, { x: -off + 22 * Math.cos(a), y: 12 + 22 * Math.sin(a) }, { x: -off, y: 12 }, { x: -25, y: 12 }];
    const r: any = regenerateBuilding({ building: basicPoly(P), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
    const stem = r.plotraObjects.find((b: any) => b.footprint.joints);
    const blocks = stem.detailing.blocks;
    const m = blocks[0].mitre?.start ?? blocks[blocks.length - 1].mitre?.end;
    expect(Math.abs(m)).toBeCloseTo(20, 0);
  });
});

describe('gezeichnete Fassadensprünge in der Fassade (Dok. 69 §10)', () => {
  it('ein 1,5-m-Vorsprung am T-Riegel bleibt nach der Zerlegung als Sprung der Fassade erhalten, auch ohne Plastizität', () => {
    // T wie oben, Riegel mit 1,5 m Vorsprung an der Südfassade zwischen x = -20 und -12
    const Tj = [{ x: -25, y: 0 }, { x: -20, y: 0 }, { x: -20, y: -1.5 }, { x: -12, y: -1.5 }, { x: -12, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 12 }, { x: 6, y: 12 }, { x: 6, y: 35 }, { x: -6, y: 35 }, { x: -6, y: 12 }, { x: -25, y: 12 }];
    const r: any = regenerateBuilding({ building: basicPoly(Tj), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
    expect(r.success).toBe(true);
    const bar = r.plotraObjects.find((b: any) => b.footprint.facadeRuns?.length);
    expect(bar).toBeTruthy();
    const reliefs = bar.detailing.blocks.flatMap((bl: any) => bl.relief ?? []);
    expect(reliefs.some((j: any) => Math.abs(Math.abs(j.d) - 1.5) < 0.05)).toBe(true);
  });
});

describe('Riegel mit schräg angesetztem Kopf (Nutzer 11.12.2026)', () => {
  it('wird Zeile + Punkthaus mit rechtwinkliger Fuge statt Massenmodell', () => {
    // Darmstadt: Riegel 13,5 m tief, oben ein breiterer, schräg abgeknickter Kopf
    const P = [[-8.298, -38.416], [5.006, -40.712], [15.985, 22.886], [1.545, 33.939], [-13.206, 18.631], [-1.033, 3.672]].map(([x, y]) => ({ x: x!, y: y! }));
    const d = decomposePolygon(P);
    expect(d?.parts.map((p) => p.kind).sort()).toEqual(['fan', 'line']);
    const bar = d!.parts.find((p) => p.kind === 'line')!;
    expect(bar.line!.width).toBeCloseTo(13.5, 0);
    expect(Object.values(bar.line!.joints ?? {})).toEqual([0]);
  });
});
