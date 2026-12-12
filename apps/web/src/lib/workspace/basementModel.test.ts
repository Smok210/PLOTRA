// Begradigung der UG-Ringe (Nutzer 11.12.2026: „Vor- und Rücksprünge, Schächte und doppelte Wände“): Splitterkanten der
// Flächenvereinigung, Risalite, Knicke zwischen Haus- und Garagenachse und Zipfel längs einer Wand
import { describe, expect, it } from 'vitest';
import { straighten } from './basementModel';

const area = (r: readonly (readonly number[])[]) => Math.abs(r.reduce((s, p, i) => s + p[0]! * r[(i + 1) % r.length]![1]! - r[(i + 1) % r.length]![0]! * p[1]!, 0) / 2);

describe('straighten', () => {
  it('Risalit von 50 cm entfällt, auch wenn der Ring Splitterkanten von Millimetern trägt', () => {
    // Rechteck 40 × 20 mit Vorsprung 6 × 0,5 an der Unterkante und zwei Splittern (2 mm, 2 cm) an einer Ecke
    const r = [[0, 0], [10, 0], [10, -0.5], [16, -0.5], [16, 0], [40, 0], [40.002, 0.001], [40.01, 0.02], [40, 20], [0, 20]];
    const s = straighten(r, 0.6);
    expect(s.length).toBe(4);
    expect(Math.abs(area(s) - 800)).toBeLessThan(4);
  });
  it('ohne Splitter und Stufen bleibt der Ring, wie er ist', () => {
    const r = [[0, 0], [40, 0], [40, 20], [20, 20], [20, 12], [0, 12]];
    expect(straighten(r, 0.6)).toEqual(r);
  });
  it('Knick: kurzes Stück wenige Grad neben der Flucht des Nachbarn geht in dessen Linie auf (nur mit Winkelspiel)', () => {
    // Unterkante 10 m, davor 1,2 m um 6° verdreht
    const k = [1.2 * Math.cos((6 * Math.PI) / 180), -1.2 * Math.sin((6 * Math.PI) / 180)];
    const r = [[0, 0], [k[0]!, k[1]!], [k[0]! + 10, k[1]!], [k[0]! + 10, 8], [0, 8]];
    expect(straighten(r, 0.6).length).toBe(5);
    const s = straighten(r, 0.6, 0.13);
    expect(s.length).toBe(4);
    expect(Math.abs(area(s) - area(r))).toBeLessThan(1);
  });
  it('Zipfel: halber Meter Streifen längs einer Kante mit kurzer Kappe entfällt', () => {
    // Raum 8 × 6 an der Wand x = 0: die Oberkante endet 60 cm vor der Wand, ein 1,6 m langer Streifen läuft an ihr hoch
    const r = [[0, 0], [8, 0], [8, 6], [0.6, 6], [0.55, 7.6], [0, 7.6]];
    const s = straighten(r, 0.6, 0.13);
    expect(s.length).toBe(4);
    expect(Math.abs(area(s) - 48)).toBeLessThan(0.5);
  });
});
