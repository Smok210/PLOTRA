import { describe, expect, it } from 'vitest';
import type { DoorIntent, Rect, RoomRect, RoomType } from '@/model';
import { makeProfileView } from '../../../test/fixtures/builders';
import { unitParams } from './engine/params';
import { passageQueryOf, unitPassage } from './engine/passage';
import { stichCuts } from './stich';

const P = makeProfileView('BY');
const params = unitParams(P);
const R = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });
const room = (tag: string, type: RoomType, ...rects: Rect[]): RoomRect => ({ tag, type, rects });
const door = (a: string, b: string): DoorIntent => ({ a, b, kind: 'door' });

/** G5 Punkthaus BY 4 Zi corner unit as derived before RFC 014 (user critique U3, wall-axis rects, slot-local). */
function g5(dieleTop: number): { rooms: RoomRect[]; intents: DoorIntent[] } {
  return {
    rooms: [
      room('a', 'ABSTELL', R(6375, dieleTop, 8000, 11000)),
      room('b', 'BAD', R(8000, 4475, 11000, 5125), R(8000, 5125, 10750, 6375)),
      room('d', 'DIELE', R(6375, 5475, 8000, dieleTop), R(8000, 7975, 9625, 11000)),
      room('fl', 'FLUR', R(350, 4475, 8000, 5475)),
      room('k+e+w', 'WOHNKUECHE', R(350, 5475, 6375, 11000)),
      room('s', 'SCHLAFEN', R(350, 350, 4250, 4475)),
      room('wc', 'WC', R(8000, 6375, 9625, 7975)),
      room('z1', 'ZIMMER', R(7000, 350, 11000, 4475)),
      room('z2', 'ZIMMER', R(4250, 350, 7000, 4475)),
    ],
    intents: [
      { a: 'd', b: 'EXT', kind: 'entrance' }, door('d', 'k+e+w'), { a: 'd', b: 'fl', kind: 'open' }, door('d', 'wc'), door('fl', 's'), door('fl', 'z1'),
      door('fl', 'z2'), door('fl', 'b'), door('d', 'a'),
    ],
  };
}
const ENTRY = { side: 'E' as const, c: 9625, lo: 8000, hi: 11000 };

describe('gen/unit EV-PASSAGE and STICH_KUERZEN (RFC 014 U3)', () => {
  it('EV-PASSAGE: the G5 Diele pinched between WC and Abstellraum (0,25 m) fails, a 1,00-m joint passes', () => {
    const bad = g5(8225);
    const r = unitPassage(bad.rooms, bad.intents, ENTRY, params);
    expect(r?.ok).toBe(false);
    expect(r?.unreachable).toEqual(expect.arrayContaining(['d→k+e+w', 'fl→s', 'fl→z2']));
    const good = g5(8975);
    expect(unitPassage(good.rooms, good.intents, ENTRY, params)?.ok).toBe(true);
  });

  it('EV-PASSAGE query: a Wohnflur day room (only access of the Flur) is walkable', () => {
    const { rooms, intents } = g5(8975);
    const wf = intents.filter((i) => !(i.a === 'd' && i.b === 'fl')).concat([door('k+e+w', 'fl')]);
    const q = passageQueryOf(rooms, wf, ENTRY, params);
    expect(q?.free).toEqual(expect.arrayContaining([R(350, 5475, 6375, 11000)]));
    expect(q?.targets.map((t) => t.id)).not.toContain('d→k+e+w');
  });

  it('STICH_KUERZEN: the Flur pulled to the west facade overshoots the Schlafen door by 2,90 m (grid), the bath end stays; Wandflucht of the Schlafen first', () => {
    const { rooms, intents } = g5(8975);
    const cuts = stichCuts(rooms, intents, params);
    expect(cuts).toHaveLength(2);
    // Wandflucht first (Nutzer 02.11.2026): the Schlafen lining the free end takes the corridor up to its own wall line
    // (4,25 m) and stays a rectangle, its door in the new end wall; the plain cut to the last door (2,90 m) would make it an L
    expect(cuts[0]).toMatchObject({ flTag: 'fl', end: 'lo', len: 3900, cut: R(350, 4475, 4250, 5475), receiver: 's' });
    expect(cuts[1]).toMatchObject({ flTag: 'fl', end: 'lo', len: 2900, cut: R(350, 4475, 3250, 5475) });
  });

  it('the entrance is kept: with the G5 entry the result is the same (the compact Diele piece is never cut)', () => {
    const { rooms, intents } = g5(8975);
    expect(stichCuts(rooms, intents, params, { x: 0, y: 0 }, ENTRY)).toEqual(stichCuts(rooms, intents, params));
  });

  it('review r0-3: an elongated Diele running past its last door is cut on the far side from the Wohnungstür', () => {
    const rooms = [
      room('d', 'DIELE', R(0, 0, 6000, 1250)),
      room('z1', 'ZIMMER', R(0, 1250, 2500, 5000)),
      room('s', 'SCHLAFEN', R(2500, 1250, 6000, 5000)),
      room('b', 'BAD', R(0, -2500, 3000, 0)),
    ];
    const intents: DoorIntent[] = [{ a: 'd', b: 'EXT', kind: 'entrance' }, door('d', 'z1'), door('d', 's'), door('d', 'b')];
    // entrance at the west end ⇒ only the east end is cut
    const west = stichCuts(rooms, intents, params, { x: 0, y: 0 }, { side: 'W', c: 0, lo: 0, hi: 1250 });
    expect(west).toHaveLength(1);
    expect(west[0]).toMatchObject({ flTag: 'd', end: 'hi' });
    expect(west[0]!.len).toBeGreaterThan(params.stichMax);
    // entrance at the east end ⇒ that end is kept
    const east = stichCuts(rooms, intents, params, { x: 0, y: 0 }, { side: 'E', c: 6000, lo: 0, hi: 1250 });
    expect(east.every((c) => c.end === 'lo')).toBe(true);
    // without a known entrance a Diele is never trimmed
    expect(stichCuts(rooms, intents, params)).toEqual([]);
  });

  it('Wandflucht (user, G5): the L-shaped Schlafen round the corridor end takes the Flur up to the Zimmer wall line', () => {
    const { rooms, intents } = g5(8975);
    const trimmed = rooms.map((r) => (r.tag === 'fl' ? room('fl', 'FLUR', R(3250, 4475, 8000, 5475)) : r.tag === 's' ? room('s', 'SCHLAFEN', R(350, 350, 4250, 4475), R(350, 4475, 3250, 5475)) : r));
    const cuts = stichCuts(trimmed, intents, params);
    expect(cuts).toEqual([{ flTag: 'fl', rectIdx: 0, end: 'lo', len: 1000, cut: R(3250, 4475, 4250, 5475), receiver: 's' }]);
    // afterwards the Schlafen is a rectangle, its door on the Flur end wall, and nothing is left to cut
    const done = trimmed.map((r) => (r.tag === 'fl' ? room('fl', 'FLUR', R(4250, 4475, 8000, 5475)) : r.tag === 's' ? room('s', 'SCHLAFEN', R(350, 350, 4250, 4475), R(350, 4475, 4250, 5475)) : r));
    expect(stichCuts(done, intents, params)).toEqual([]);
  });

  it('Wandflucht only when the end room keeps a door contact and no other door is lost', () => {
    const { rooms, intents } = g5(8975);
    // the Zimmer z2 door needs the Flur up to its own wall: the Schlafen may not take more than up to x = 4250
    const trimmed = rooms.map((r) => (r.tag === 'fl' ? room('fl', 'FLUR', R(3250, 4475, 8000, 5475)) : r.tag === 's' ? room('s', 'SCHLAFEN', R(350, 350, 4750, 4475), R(350, 4475, 3250, 5475)) : r.tag === 'z2' ? room('z2', 'ZIMMER', R(4750, 350, 7000, 4475)) : r));
    const [c] = stichCuts(trimmed, intents, params);
    expect(c?.receiver).toBe('s');
    expect(c!.cut.x1).toBeLessThanOrEqual(7000 - params.doorInt);
    // a corridor narrower than a door contact keeps the end room's long-side door
    const narrow = { ...params, doorInt: 1500 };
    expect(stichCuts(trimmed, intents, narrow).filter((x) => x.receiver === 's').every((x) => x.cut.x1 <= 4750 - 1500)).toBe(true);
  });
});
