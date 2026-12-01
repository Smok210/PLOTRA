import { describe, expect, it } from 'vitest';
import { apply, fitVector, simFromSegments, simLeastSquares, vectorFitTrusted, type P, type Sim } from './planVectorFit';

const ring = (pts: P[]): P[] => [...pts, pts[0]];
const rect = (x: number, y: number, w: number, h: number): P[] => ring([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

describe('Einpassen über Vektorlinien', () => {
  it('Strecke auf Strecke und Ausgleich nach kleinsten Quadraten geben die erzeugende Abbildung zurück', () => {
    const s: Sim = { a: 0.4, b: 0.3, tx: 10, ty: -5 };
    const p0: P = [1, 2], p1: P = [7, -3];
    const r = simFromSegments(p0, p1, apply(s, p0), apply(s, p1))!;
    expect(r.a).toBeCloseTo(s.a, 9);
    expect(r.b).toBeCloseTo(s.b, 9);
    const src: P[] = [[0, 0], [10, 0], [3, 8], [-4, 2]];
    const l = simLeastSquares(src, src.map((p) => apply(s, p)))!;
    expect(l.tx).toBeCloseTo(s.tx, 9);
    expect(l.ty).toBeCloseTo(s.ty, 9);
  });

  it('Lageplan mit Bestand, Flurstück und Neubau: findet Maßstab, Drehung und Lage trotz Messabweichungen und fremder Gebäude', () => {
    // Blatt-mm: drei Bestandsgebäude, ein Winkelbau, Flurstücksgrenze, Neubau (gibt es im Gelände noch nicht)
    const plan: P[][] = [
      rect(10, -60, 40, 18),
      rect(70, -40, 15, 55),
      ring([[20, -150], [80, -150], [80, -130], [40, -130], [40, -100], [20, -100]]),
      rect(110, -120, 30, 30),
      ring([[0, -170], [160, -170], [160, 20], [0, 20]]),
      rect(30, -90, 25, 12) // Neubau
    ];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const truth: Sim = { a: 0.5 * Math.cos(0.6), b: 0.5 * Math.sin(0.6), tx: 140, ty: 60 }; // 1:500, 34,4°
    const ground: P[][] = plan.slice(0, 5).map((l) => l.map((p) => apply(truth, p)).map(([x, y]) => [x + (rnd() - 0.5) * 1.2, y + (rnd() - 0.5) * 1.2] as P));
    for (let i = 0; i < 120; i++) {
      const cx = (rnd() - 0.5) * 500, cy = (rnd() - 0.5) * 500, w = 8 + rnd() * 30, h = 8 + rnd() * 14, a = rnd() * Math.PI;
      const c = Math.cos(a), s = Math.sin(a);
      ground.push(ring(([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as P[]).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c] as P)));
    }
    const r = fitVector({ plan, ground })!;
    expect(r.scale).toBeGreaterThan(490);
    expect(r.scale).toBeLessThan(510);
    expect(r.rot).toBeCloseTo((0.6 * 180) / Math.PI, 0);
    const m = apply(r, [80, -75]);
    const t = apply(truth, [80, -75]);
    expect(Math.hypot(m[0] - t[0], m[1] - t[1])).toBeLessThan(0.5);
    expect(vectorFitTrusted(r)).toBe(true);
  });

  it('ohne passenden Bestand: nicht belastbar', () => {
    const plan: P[][] = [rect(10, -60, 40, 18), rect(70, -40, 15, 55), rect(110, -120, 30, 30)];
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const ground: P[][] = [];
    for (let i = 0; i < 80; i++) {
      const cx = (rnd() - 0.5) * 400, cy = (rnd() - 0.5) * 400, w = 6 + rnd() * 20, h = 6 + rnd() * 20, a = rnd() * Math.PI;
      const c = Math.cos(a), s = Math.sin(a);
      ground.push(ring(([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as P[]).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c] as P)));
    }
    expect(vectorFitTrusted(fitVector({ plan, ground }))).toBe(false);
  });
});
