import { describe, expect, it } from 'vitest';
import { polygonToLine, lineOutline, rasterIou } from '../src/polygonLine.js';
import { isBigPointBlock, isDeepPointBlock } from '../src/typologies.js';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const building = (poly: { x: number; y: number }[]) => ({
  id: 'ff',
  type: 'building',
  footprint: { type: 'polygon', polygon: poly },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true },
});
const regen = (poly: { x: number; y: number }[]) =>
  regenerateBuilding({ building: building(poly), blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { success: boolean; plotraObjects: any[] };

describe('Freiformen (Nutzer 11.12.2026)', () => {
  it('Trapez und Parallelogramm: Linie mit schrägem Giebel (gableMitre), Umriss deckt', () => {
    const trapez = P([[0, 0], [40, 0], [33, 14], [7, 14]]);
    const t = polygonToLine(trapez)!;
    expect(t.footprint.points).toHaveLength(2);
    expect(Math.abs(t.footprint.gableMitre!.start!)).toBeCloseTo(26.6, 0);
    expect(Math.abs(t.footprint.gableMitre!.end!)).toBeCloseTo(26.6, 0);
    expect(rasterIou(trapez, lineOutline(t.footprint))).toBeGreaterThan(0.98);
    const par = P([[0, 0], [45, 0], [45 + 14 / Math.tan(Math.PI / 3), 14], [14 / Math.tan(Math.PI / 3), 14]]);
    const p = polygonToLine(par)!;
    expect(p.iou).toBeGreaterThan(0.98);
    expect(Math.abs(p.footprint.gableMitre!.start!)).toBeCloseTo(30, 0);
  });

  it('Rechteck: kein schräger Giebel', () => {
    expect(polygonToLine(P([[0, 0], [40, 0], [40, 13], [0, 13]]))!.footprint.gableMitre).toBeUndefined();
  });

  it('Trapez wird geteilt, die Abschnitte an den Enden tragen die Gehrung', () => {
    const r = regen(P([[0, 0], [40, 0], [33, 14], [7, 14]]));
    expect(r.success).toBe(true);
    const b = r.plotraObjects.find((o) => o.type === 'building');
    expect(b.detailing.type).toBe('detailed');
    expect(b.footprint.gableMitre).toBeDefined();
  });

  it('versetzte Riegel mit kurzem Steg: Verbund statt „zu kurz“', () => {
    const r = regen(P([[0, 0], [30, 0], [30, 20], [55, 20], [55, 33.5], [16.5, 33.5], [16.5, 13.5], [0, 13.5]]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o) => o.type === 'building');
    expect(bs.length).toBeGreaterThan(1);
    expect(bs.every((b) => b.detailing.type === 'detailed')).toBe(true);
  });

  it('großes Punkthaus: Grenzen', () => {
    expect(isBigPointBlock(22, 32)).toBe(true);
    expect(isBigPointBlock(24, 24)).toBe(true);
    expect(isBigPointBlock(20, 20)).toBe(false); // tiefes Punkthaus mit vier Feldern
    expect(isDeepPointBlock(20, 20)).toBe(true);
    expect(isBigPointBlock(16, 30)).toBe(false); // Spänner-Tiefe
    expect(isBigPointBlock(22, 60)).toBe(false); // zu lang
  });

  it('Rechteck 32 × 22: großes Punkthaus mit Flurring statt Fächer ohne Grundrisse', () => {
    const r = regen(P([[0, 0], [32, 0], [32, 22], [0, 22]]));
    expect(r.success).toBe(true);
    const b = r.plotraObjects.find((o) => o.type === 'building');
    expect(b.detailing.type).toBe('detailed');
    expect(b.detailing.blocks).toHaveLength(1);
    const t = b.detailing.blocks[0].teilung;
    expect(t.access).toBe('flur');
    expect(t.corridors.length).toBe(3);
    expect(t.fields.length).toBeGreaterThanOrEqual(6);
  });
});
