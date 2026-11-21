import { describe, expect, it } from 'vitest';
import { decomposePolygon } from '../src/decompose.js';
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
