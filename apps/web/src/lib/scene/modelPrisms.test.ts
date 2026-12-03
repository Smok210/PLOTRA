import { describe, expect, it } from 'vitest';
import { rasterPrisms, topRaster } from './modelPrisms';

type P = [number, number, number];
const quad = (a: P, b: P, c: P, d: P) => [...a, ...b, ...c, ...a, ...c, ...d];
/** Quader x0..x1, z0..z1, Höhe h (nur Dach und Boden zählen von oben) */
const box = (x0: number, z0: number, x1: number, z1: number, h: number) => [
  ...quad([x0, h, z0], [x1, h, z0], [x1, h, z1], [x0, h, z1]),
  ...quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]),
  // Wände (von oben ohne Fläche)
  ...quad([x0, 0, z0], [x1, 0, z0], [x1, h, z0], [x0, h, z0])
];
const area = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2);

describe('3D-Modell als Prismen der Sonnenrechnung', () => {
  it('Quader: ein Prisma mit Umriss und Dachhöhe', () => {
    const t = box(0, 0, 20, 10, 12);
    const r = topRaster(t, 0.5)!;
    const ps = rasterPrisms(r, 0.5);
    expect(ps).toHaveLength(1);
    expect(ps[0]!.height).toBe(12);
    expect(ps[0]!.ring).toHaveLength(4);
    expect(area(ps[0]!.ring)).toBeCloseTo(200, 0);
  });

  it('zwei Höhen (Riegel mit Hochpunkt): zwei Prismen; flache Bodenplatten unter 1 m entfallen', () => {
    const t = [...box(0, 0, 10, 10, 9), ...box(10, 0, 20, 10, 21), ...box(-5, -5, 25, 15, 0.3)];
    const ps = rasterPrisms(topRaster(t, 0.5)!, 0.5).sort((a, b) => a.height - b.height);
    expect(ps.map((p) => p.height)).toEqual([9, 21]);
    expect(area(ps[0]!.ring)).toBeCloseTo(100, 0);
    expect(area(ps[1]!.ring)).toBeCloseTo(100, 0);
  });

  it('schräg liegender Riegel: Umriss begradigt (kaum Rastertreppe)', () => {
    // um 30° gedrehtes Dach 20 × 8 m
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const R = (x: number, z: number): P => [x * c - z * s, 15, x * s + z * c];
    const t = quad(R(0, 0), R(20, 0), R(20, 8), R(0, 8));
    const ps = rasterPrisms(topRaster(t, 0.5)!, 0.5);
    expect(ps).toHaveLength(1);
    expect(ps[0]!.ring.length).toBeLessThanOrEqual(16); // ohne Begradigung über 40 Rasterecken
    expect(area(ps[0]!.ring)).toBeGreaterThan(150);
    expect(area(ps[0]!.ring)).toBeLessThan(175);
  });
});
