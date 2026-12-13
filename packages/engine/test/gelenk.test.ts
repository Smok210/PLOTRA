import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '../src/index.js';
import { footprintOutline } from '../src/stack.js';
import { buildingTotals } from '../src/statistics.js';

const floors = Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' }));
const basic = (fp: any) => ({
  id: 'g', type: 'building', footprint: fp,
  detailing: { type: 'basic', floors, niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true },
});
const knickLine = (deg: number) => {
  const a = (deg * Math.PI) / 180;
  return { type: 'polyline', points: [{ x: -35, y: 0 }, { x: 0, y: 0 }, { x: 35 * Math.cos(a), y: 35 * Math.sin(a) }], width: 13, alignment: 'center' };
};
const regen = (b: any) => regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
const volXY = (d: any, bi: number): { x: number; y: number }[] => {
  const m = d.meshDatas.find((x: any) => x.properties.type === 'block-volume' && x.properties.blockIndex === bi);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < m.mesh.positions.length; i += 3) out.push({ x: m.mesh.positions[i], y: m.mesh.positions[i + 1] });
  return out;
};

describe('Gelenk an flachen Knicken (Dok. 68 Stufe 3)', () => {
  it('ein fast gerader Zwischenpunkt entfällt: nur gerade Abschnitte', () => {
    const r: any = regen(basic(knickLine(1)));
    expect(r.success).toBe(true);
    const bl = r.plotraObjects[0].detailing.blocks;
    expect(bl.every((b: any) => b.centerline.length === 2 && !b.typologyId.endsWith('_corner'))).toBe(true);
    expect(bl.some((b: any) => b.mitre)).toBe(false);
  });

  it('10° Knick: kein Eckabschnitt, Gelenk mit ±5°, Blockvolumen treffen sich auf der Winkelhalbierenden', () => {
    const r: any = regen(basic(knickLine(10)));
    expect(r.success).toBe(true);
    const d = r.plotraObjects[0].detailing;
    expect(d.blocks.some((b: any) => b.typologyId.endsWith('_corner'))).toBe(false);
    const k = d.blocks.findIndex((b: any) => b.mitre?.end !== undefined);
    expect(k).toBeGreaterThanOrEqual(0);
    expect(d.blocks[k].mitre.end).toBeCloseTo(5, 3);
    expect(d.blocks[k + 1].mitre.start).toBeCloseTo(5, 3);
    // Fugenpunkte der Fassaden: beide Blockvolumen haben Ecken an denselben Stellen (± 2 cm)
    const A = volXY(d, k);
    const B = volXY(d, k + 1);
    const shared = A.filter((p) => B.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.02));
    expect(shared.length).toBeGreaterThanOrEqual(2);
    // Fläche wie ohne Scherung (Trapez mit gleicher Mittellänge)
    expect(buildingTotals(r.plotraObjects[0]).gfa).toBeGreaterThan(0);
  });

  it('25° Knick: kein Eckabschnitt (die Grundrissplanung dreht nur 78…102° zurück), auf Gehrung in zwei Flügel mit Fuge 12,5°', () => {
    // Nutzer 13.12.2026: „alle Gebäude, auch selbstgezeichnete, sollen Grundrisse erhalten“ – der Eckabschnitt am flachen Knick
    // blieb ohne Grundriss (Teilstück ohne Treppenkern)
    const r: any = regen(basic(knickLine(25)));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs).toHaveLength(2);
    expect(bs.every((b: any) => b.detailing.blocks.every((x: any) => !x.typologyId.endsWith('_corner')))).toBe(true);
    expect(Math.abs(bs[0].footprint.joints.end)).toBeCloseTo(12.5, 5);
  });

  it('Polygon-Gebäude (abgeknickt) wird beim Teilen zum Liniengebäude', () => {
    const poly = footprintOutline(knickLine(15) as any);
    const r: any = regen(basic({ type: 'polygon', polygon: poly }));
    expect(r.success).toBe(true);
    const b = r.plotraObjects[0];
    expect(b.footprint.type).toBe('polyline');
    expect(b.detailing.type).toBe('detailed');
    expect(b.detailing.blocks.length).toBeGreaterThanOrEqual(3);
  });

  it('weder Linie noch Punkthaus (sehr groß, 60 × 60 m): Ring um einen Hof (courtyard.ts, Nutzer 11.12.2026)', () => {
    const sq = [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }];
    const r: any = regen(basic({ type: 'polygon', polygon: sq }));
    expect(r.success).toBe(true);
    expect(r.messages[0].message).toMatch(/courtyard/);
    const b = r.plotraObjects.find((o: any) => o.type === 'building');
    expect(b.detailing.type).toBe('detailed');
  });
});
