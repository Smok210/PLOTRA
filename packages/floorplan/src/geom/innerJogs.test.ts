import { describe, expect, it } from 'vitest';
import { innerJogs } from './fluchten';

const R = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const box = R(0, 0, 8000, 6000);

describe('innerJogs (versetzte Querwände in der Wohnung)', () => {
  it('zählt zwei Querwände, die 250 mm versetzt von beiden Seiten auf dieselbe Wand treffen', () => {
    // unten: A | B bei x = 4000, oben: C | D bei x = 4250, Wand y = 3000
    const rooms = [
      { tag: 'A', rects: [R(0, 0, 4000, 3000)] },
      { tag: 'B', rects: [R(4000, 0, 8000, 3000)] },
      { tag: 'C', rects: [R(0, 3000, 4250, 6000)] },
      { tag: 'D', rects: [R(4250, 3000, 8000, 6000)] },
    ];
    expect(innerJogs(rooms, box)).toBe(1);
  });
  it('fluchtende Querwände (Kreuz) und weit auseinanderliegende zählen nicht', () => {
    const kreuz = [
      { tag: 'A', rects: [R(0, 0, 4000, 3000)] },
      { tag: 'B', rects: [R(4000, 0, 8000, 3000)] },
      { tag: 'C', rects: [R(0, 3000, 4000, 6000)] },
      { tag: 'D', rects: [R(4000, 3000, 8000, 6000)] },
    ];
    expect(innerJogs(kreuz, box)).toBe(0);
    const weit = [
      { tag: 'A', rects: [R(0, 0, 4000, 3000)] },
      { tag: 'B', rects: [R(4000, 0, 8000, 3000)] },
      { tag: 'C', rects: [R(0, 3000, 5500, 6000)] },
      { tag: 'D', rects: [R(5500, 3000, 8000, 6000)] },
    ];
    expect(innerJogs(weit, box)).toBe(0);
  });
  it('eine gestufte Raumgrenze (Raum aus zwei Rechtecken) zählt ebenfalls', () => {
    const rooms = [
      { tag: 'A', rects: [R(0, 0, 4000, 3000), R(0, 3000, 4250, 6000)] },
      { tag: 'B', rects: [R(4000, 0, 8000, 3000)] },
      { tag: 'D', rects: [R(4250, 3000, 8000, 6000)] },
    ];
    expect(innerJogs(rooms, box)).toBe(1);
    // ohne Wand auf der Linie (oben und unten derselbe Raum) kein Versatz
    const offen = [
      { tag: 'A', rects: [R(0, 0, 4000, 6000)] },
      { tag: 'B', rects: [R(4000, 0, 8000, 3000)] },
      { tag: 'D', rects: [R(4000, 3000, 8000, 6000)] },
    ];
    expect(innerJogs(offen, box)).toBe(0);
  });
});
