import { describe, expect, it } from 'vitest';
import { fieldPieceRects, teilungWithRectFields } from './fieldRects';

const area = (r: { x: number; y: number }[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
// gedreht wie ein schiefer Arm (35°)
const rot = (p: { x: number; y: number }) => ({ x: p.x * Math.cos(0.61) - p.y * Math.sin(0.61), y: p.x * Math.sin(0.61) + p.y * Math.cos(0.61) });

describe('Feldstücke als Rechtecke (Editor „Wohnung teilen“, 17.12.2026)', () => {
  it('Punkt auf der Kante entfällt: Fünfeck → Rechteck', () => {
    const r = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 2, y: 4 }, { x: 0, y: 4 }].map(rot);
    const out = fieldPieceRects(r);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(4);
  });
  it('L-Sechseck → zwei Rechtecke mit derselben Fläche', () => {
    const r = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 7 }, { x: 0, y: 7 }].map(rot);
    const out = fieldPieceRects(r);
    expect(out).toHaveLength(2);
    for (const q of out) expect(q).toHaveLength(4);
    expect(out.reduce((s, q) => s + area(q), 0)).toBeCloseTo(area(r), 6);
  });
  it('schiefes Vieleck (Keil) bleibt unverändert; Teilung ohne Vielecke bleibt dasselbe Objekt', () => {
    const keil = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 3, y: 5 }, { x: 0, y: 4 }];
    expect(fieldPieceRects(keil)).toEqual([keil]);
    const t = { fields: [{ rects: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]] }] };
    expect(teilungWithRectFields(t)).toBe(t);
  });
});
