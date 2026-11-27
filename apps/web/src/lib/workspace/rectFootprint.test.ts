import { describe, expect, it } from 'vitest';
import { rectDims, resizeRect, type Pt } from './rectFootprint';

const rot = (pts: Pt[], a: number): Pt[] => pts.map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a) + 5, y: p.x * Math.sin(a) + p.y * Math.cos(a) - 3 }));
const area = (p: Pt[]) => Math.abs(p.reduce((s, q, i) => s + q.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * q.y, 0)) / 2;

describe('Tiefe und Länge rechteckiger Baukörper', () => {
  const box = rot([{ x: 0, y: 0 }, { x: 0, y: 14 }, { x: 30, y: 14 }, { x: 30, y: 0 }], 0.4);

  it('erkennt Länge und Tiefe, auch gedreht und mit Schlusspunkt', () => {
    const d = rectDims([...box, box[0]!])!;
    expect(d.length).toBeCloseTo(30, 6);
    expect(d.depth).toBeCloseTo(14, 6);
  });

  it('keine Maße für Vielecke und schiefe Vierecke', () => {
    expect(rectDims([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 15 }, { x: 0, y: 10 }])).toBeNull();
    expect(rectDims([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 12, y: 8 }, { x: 2, y: 8 }])).toBeNull();
  });

  it('Tiefe ändern: Länge, Mitte und Ausrichtung bleiben', () => {
    const r = resizeRect(box, { depth: 12 })!;
    const d = rectDims(r)!;
    expect(d.length).toBeCloseTo(30, 6);
    expect(d.depth).toBeCloseTo(12, 6);
    const c = (p: Pt[]) => ({ x: p.reduce((s, q) => s + q.x, 0) / 4, y: p.reduce((s, q) => s + q.y, 0) / 4 });
    expect(c(r).x).toBeCloseTo(c(box).x, 6);
    expect(c(r).y).toBeCloseTo(c(box).y, 6);
    // lange Seite parallel zur alten
    const dir = (p: Pt[], i: number) => Math.atan2(p[(i + 1) % 4]!.y - p[i]!.y, p[(i + 1) % 4]!.x - p[i]!.x);
    expect(Math.sin(dir(r, 1) - dir(box, 1))).toBeCloseTo(0, 6);
    expect(area(r)).toBeCloseTo(360, 6);
  });

  it('Länge ändern; Tiefe über die Länge hinaus behält die Achse', () => {
    expect(rectDims(resizeRect(box, { length: 40 })!)!.length).toBeCloseTo(40, 6);
    const r = resizeRect(box, { depth: 35 })!;
    expect(area(r)).toBeCloseTo(30 * 35, 6);
  });
});
