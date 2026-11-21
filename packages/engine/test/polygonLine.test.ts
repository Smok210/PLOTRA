import { describe, expect, it } from 'vitest';
import { polygonToLine, rasterIou } from '../src/polygonLine.js';
import { footprintOutline } from '../src/stack.js';
import { polygonArea } from '../src/geometry.js';

const rot = (pts: { x: number; y: number }[], deg: number) => pts.map((p) => ({ x: p.x * Math.cos((deg * Math.PI) / 180) - p.y * Math.sin((deg * Math.PI) / 180), y: p.x * Math.sin((deg * Math.PI) / 180) + p.y * Math.cos((deg * Math.PI) / 180) }));

describe('Polygon → Liniengebäude (Dok. 68 Stufe 3)', () => {
  it('Rechteck 40 × 12: eine Linie, Tiefe 12', () => {
    const r = polygonToLine(rot([{ x: -20, y: -6 }, { x: 20, y: -6 }, { x: 20, y: 6 }, { x: -20, y: 6 }], 17))!;
    expect(r.footprint.points).toHaveLength(2);
    expect(r.footprint.width).toBeCloseTo(12, 2);
    expect(Math.hypot(r.footprint.points[1].x - r.footprint.points[0].x, r.footprint.points[1].y - r.footprint.points[0].y)).toBeCloseTo(40, 1);
    expect(r.iou).toBeGreaterThan(0.98);
  });

  it('L mit verschiedenen Tiefen je Schenkel', () => {
    // Schenkel Ost–West 40 m lang, 12 m tief (y 0…12); Schenkel Nord 14 m tief (x 0…14), bis y = 35
    const L = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 12 }, { x: 14, y: 12 }, { x: 14, y: 35 }, { x: 0, y: 35 }];
    const r = polygonToLine(L)!;
    expect(r).not.toBeNull();
    expect(r.footprint.points).toHaveLength(3);
    expect([...(r.footprint.widths ?? [])].sort()).toEqual([12, 14]);
    expect(r.iou).toBeGreaterThan(0.97);
  });

  it('abgeknickter Riegel (15°) und Trapez mit schiefen Enden', () => {
    const a = (15 * Math.PI) / 180;
    // Mittellinie (−30,0) → (0,0) → 30·(cos a, sin a), Tiefe 13: Umriss mit Gehrung
    const knick = footprintOutline({ type: 'polyline', points: [{ x: -30, y: 0 }, { x: 0, y: 0 }, { x: 30 * Math.cos(a), y: 30 * Math.sin(a) }], width: 13, alignment: 'center' });
    const r = polygonToLine(knick)!;
    expect(r.footprint.points).toHaveLength(3);
    expect(r.footprint.width).toBeCloseTo(13, 1);
    const trapez = [{ x: -22, y: -6 }, { x: 24, y: -6 }, { x: 20, y: 6 }, { x: -20, y: 6 }];
    const t = polygonToLine(trapez)!;
    expect(t.footprint.points).toHaveLength(2);
    expect(t.iou).toBeGreaterThan(0.93);
  });

  it('U-Form', () => {
    const U = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }, { x: 38, y: 30 }, { x: 38, y: 12 }, { x: 12, y: 12 }, { x: 12, y: 30 }, { x: 0, y: 30 }];
    const r = polygonToLine(U)!;
    expect(r.footprint.points).toHaveLength(4);
    expect(r.footprint.width).toBeCloseTo(12, 2);
  });

  it('nicht riegelartig: Quadrat 24 × 24, Achteck, Sägezahn, sehr tief → null', () => {
    expect(polygonToLine([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }])).toBeNull();
    const oct = Array.from({ length: 8 }, (_, k) => ({ x: 12 * Math.cos((k * Math.PI) / 4), y: 12 * Math.sin((k * Math.PI) / 4) }));
    expect(polygonToLine(oct)).toBeNull();
    expect(polygonToLine([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }])).toBeNull();
  });

  it('Rasterdeckung', () => {
    const a = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(rasterIou(a, a)).toBeCloseTo(1, 5);
    expect(rasterIou(a, [{ x: 5, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 10 }, { x: 5, y: 10 }])).toBeCloseTo(1 / 3, 1);
    expect(polygonArea(a)).toBe(100);
  });
});
