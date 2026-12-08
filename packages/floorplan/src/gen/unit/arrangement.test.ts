import { describe, expect, it } from 'vitest';
import type { RoomRect, RoomType } from '@/model';
import { arrangementSignature } from './arrangement';

const room = (tag: string, type: RoomType, x0: number, y0: number, x1: number, y1: number): RoomRect => ({ tag, type, rects: [{ x0, y0, x1, y1 }] });

/** 3-Zi-Feld 10 × 7 m: oben Zimmer | Schlafen | Bad, unten Diele | Wohnküche */
const base = (wall = 3000, swap = false): RoomRect[] => [
  room('a', swap ? 'SCHLAFEN' : 'ZIMMER', 0, 4000, wall, 7000),
  room('b', swap ? 'ZIMMER' : 'SCHLAFEN', wall, 4000, 7500, 7000),
  room('c', 'BAD', 7500, 4000, 10000, 7000),
  room('d', 'DIELE', 0, 0, 3500, 4000),
  room('e', 'WOHNKUECHE', 3500, 0, 10000, 4000),
];

describe('Raumanordnung ohne Maße', () => {
  it('eine um 30 cm verschobene Trennwand ist dieselbe Anordnung', () => {
    expect(arrangementSignature(base(3300))).toBe(arrangementSignature(base(3000)));
  });
  it('Schlafen und Zimmer vertauscht (nur die Größe entscheidet die Bezeichnung): dieselbe Anordnung', () => {
    expect(arrangementSignature(base(3000, true))).toBe(arrangementSignature(base(3000)));
  });
  it('Bad und Zimmer vertauscht: andere Anordnung', () => {
    const r = base().map((x) => (x.type === 'BAD' ? { ...x, type: 'ZIMMER' as const } : x.tag === 'a' ? { ...x, type: 'BAD' as const } : x));
    expect(arrangementSignature(r)).not.toBe(arrangementSignature(base()));
  });
  it('hängt nicht von Tags und Reihenfolge der Räume ab', () => {
    const r = base().map((x, i) => ({ ...x, tag: `t${i}` })).reverse();
    expect(arrangementSignature(r)).toBe(arrangementSignature(base()));
  });
  it('ein Raum wechselt die Nachbarschaft (Bad neben Diele statt neben Schlafen): andere Anordnung', () => {
    const moved = [
      room('a', 'ZIMMER', 0, 4000, 4000, 7000),
      room('b', 'SCHLAFEN', 4000, 4000, 10000, 7000),
      room('c', 'BAD', 0, 0, 2500, 4000),
      room('d', 'DIELE', 2500, 0, 5000, 4000),
      room('e', 'WOHNKUECHE', 5000, 0, 10000, 4000),
    ];
    expect(arrangementSignature(moved)).not.toBe(arrangementSignature(base()));
  });
});
