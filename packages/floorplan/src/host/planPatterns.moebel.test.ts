/**
 * Muster aus Plan, Stufe 1b (Dok. 131 Ebenen 4 und 5): Türlage zum Eingang, schmale Tür als Ausweg, gemerkte Möbelorte –
 * am Beispiel des Nutzers vom 17.12.2026 im eigenen Feld und in den Probefeldern ±0,5 m.
 */
import { describe, expect, it } from 'vitest';
import type { DetailedUnit, DoorIntent, PatternFurniture, Rect, RoomRect, SlotContext, UnitDerivation, UnitPattern, Vec2 } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { BUDGETS, defaultProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary } from '@/gen/unit';
import { benchContextOfSpec, derivationQuality, derivePatternOnly, forPattern } from '@/gen/unit/library/derivability';
import { netRooms, placeDoors, runDetailProbes } from '@/gen/detail';
import { NARROW_DOOR_CLEAR_MM } from '@/gen/detail/doors';
import { validCustomPatterns } from './customPatterns';
import { initData } from './index';
import { patternFromSketch } from './planPatterns';
import { BEISPIEL_NACHHER_VOLL, beispielSpec } from './planPatterns.beispiel';

const init = initData();
const P = profileView(resolveProfile(init.rules, init.stateProfiles, { state: FALLBACK_STATE as never, funding: 'free', mode: 'standard' }));
const opts = defaultProjectOptions();

const bbox = (rs: readonly Rect[]): Rect => rs.reduce((a, q) => ({ x0: Math.min(a.x0, q.x0), y0: Math.min(a.y0, q.y0), x1: Math.max(a.x1, q.x1), y1: Math.max(a.y1, q.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const distTo = (r: Rect, p: Vec2) => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));

/** Wohnung bis Türen und Möbelproben, ohne Geschoss: Räume ohne Wände, Eingang vom Podest vor der Eingangsseite */
function detailOf(ctx: SlotContext, rooms: readonly RoomRect[], intents: readonly DoorIntent[], furniture: readonly PatternFurniture[]): DetailedUnit {
  const box = bbox(rooms.flatMap((r) => r.rects));
  const { side, interval } = ctx.entry;
  const [lo, hi] = [interval.lo, interval.hi];
  const landing: Rect = side === 'W' ? { x0: box.x0 - 1500, y0: lo, x1: box.x0, y1: hi } : side === 'E' ? { x0: box.x1, y0: lo, x1: box.x1 + 1500, y1: hi } : side === 'S' ? { x0: lo, y0: box.y0 - 1500, x1: hi, y1: box.y0 } : { x0: lo, y0: box.y1, x1: hi, y1: box.y1 + 1500 };
  const u = {
    id: 'u1', slotId: 's1', unitType: ctx.unitType, persons: ctx.persons, mode: ctx.mode, polygon: { outer: [] },
    rooms: netRooms([...rooms].filter((r) => r.type !== 'FREISITZ'), [], P, { unitId: 'u1' }),
    walls: [], doors: [], openings: [], windows: [], freisitz: [], probes: [], entranceDoorId: '', shaftIds: [],
    patternId: '', instanceId: '', synthesizer: 'pattern', derivationId: '', mirrored: false, trace: [],
  } as unknown as DetailedUnit;
  const { doors, openings } = placeDoors(u, [], intents as DoorIntent[], ctx, P, { circulation: [{ id: ctx.entry.from, kind: 'LANDING', rect: landing, coreId: 'c1' }] });
  u.doors = doors;
  u.openings = openings;
  u.probes = runDetailProbes(u, P, [], furniture);
  return u;
}

const pattern = patternFromSketch(BEISPIEL_NACHHER_VOLL).pattern as UnitPattern;
const cert = certifyLibrary(activeLibrary({ ...opts, customPatterns: [pattern] }), init.rules, P);
const deriveIn = (dW: number, dD: number): { ctx: SlotContext; d: UnitDerivation } | null => {
  const ctx = forPattern(benchContextOfSpec('3Zi', 'L-dual', beispielSpec(dW, dD), `moebel|${dW}|${dD}`), pattern);
  const d = derivePatternOnly(ctx, pattern, cert, P, BUDGETS.fast, { ...opts, customPatterns: [pattern] }).derivations.find((x) => derivationQuality(x, ctx, P, opts).ok);
  return d ? { ctx, d } : null;
};
const roomOf = (u: DetailedUnit, tag: string) => u.rooms.find((r) => r.tag === tag || r.mergedTags.includes(tag));
const doorOf = (u: DetailedUnit, a: string, b: string) => u.doors.find((d) => d.accessEdge && ((d.accessEdge.a === a && d.accessEdge.b === b) || (d.accessEdge.a === b && d.accessEdge.b === a)));

describe('Muster aus Plan, Stufe 1b: Türen und Möbel', () => {
  it('Muster trägt Türlage, Ausweg „schmal“ und Möbelorte; Schema und Vertragsbindung nehmen sie an', () => {
    const intents = pattern.contract.intents;
    expect(intents.find((i) => i.b === 'k+e+w')?.pos).toBe('fernEingang');
    expect(intents.find((i) => i.b === 'z1')?.pos).toBe('nahEingang');
    expect(intents.find((i) => i.b === 's')?.pos).toBe('nahEingang');
    expect(intents.find((i) => i.b === 'b')?.width).toBe('schmal');
    expect(intents.find((i) => i.b === 'a')?.width).toBeUndefined();
    expect(pattern.furniture).toEqual([
      { tag: 'k+e+w', kind: 'dining', near: 'a' },
      { tag: 'a', kind: 'washingMachine', near: expect.any(String) },
      // Garderobe in der Nische an der Badwand
      { tag: 'd', kind: 'garderobe', near: 'b' },
    ]);
    expect(validCustomPatterns([pattern]).map((p) => p.id)).toEqual([pattern.id]);
    expect(cert.bindings.find((b) => b.patternId === pattern.id)?.ok).toBe(true);
  });

  for (const [dW, dD, label] of [[0, 0, 'eigenes Feld'], [-500, 0, '0,5 m schmaler'], [500, 0, '0,5 m breiter'], [0, -500, '0,5 m flacher'], [0, 500, '0,5 m tiefer']] as const) {
    it(`${label}: Wohnküchentür am Flurende, Zimmertüren zum Eingang, Esstisch in der Ecke am Abstellraum, Waschmaschine im Abstellraum`, () => {
      const r = deriveIn(dW, dD);
      expect(r).toBeTruthy();
      const { ctx, d } = r as NonNullable<typeof r>;
      expect(d.furniture).toEqual(pattern.furniture);
      const u = detailOf(ctx, d.rooms, d.intents, d.furniture ?? []);
      const ent = u.doors.find((x) => x.kind === 'entrance');
      expect(ent).toBeTruthy();
      const e = (ent as NonNullable<typeof ent>).center;
      const diele = bbox((roomOf(u, 'd') as NonNullable<ReturnType<typeof roomOf>>).axisRects);
      // Wohnküchentür am fernen Ende der Diele (vom Eingang aus)
      const wk = doorOf(u, 'd', 'k+e+w');
      expect(wk).toBeTruthy();
      const farX = Math.abs(e.x - diele.x0) <= Math.abs(e.x - diele.x1) ? diele.x1 : diele.x0;
      const nearX = farX === diele.x1 ? diele.x0 : diele.x1;
      const fWk = Math.abs((wk as NonNullable<typeof wk>).center.x - nearX) / Math.abs(farX - nearX);
      expect(fWk).toBeGreaterThan(0.6);
      // Zimmer- und Schlafzimmertür am Raumende zum Eingang
      for (const t of ['z1', 's']) {
        const dr = doorOf(u, 'd', t);
        const rr = bbox((roomOf(u, t) as NonNullable<ReturnType<typeof roomOf>>).axisRects);
        expect(dr).toBeTruthy();
        const near = Math.abs(e.x - rr.x0) <= Math.abs(e.x - rr.x1) ? rr.x0 : rr.x1;
        expect(Math.abs((dr as NonNullable<typeof dr>).center.x - near)).toBeLessThan((rr.x1 - rr.x0) / 3);
      }
      // Badtür: die Regeltür passt auf die Wand in der Nische → Standard, der Ausweg „schmal“ wird nicht gebraucht
      expect(doorOf(u, 'd', 'b')?.clearWidth).toBeGreaterThan(NARROW_DOOR_CLEAR_MM);
      // Esstisch: näher am Abstellraum als ohne gemerkten Ort, und höchstens 1 m von der Ecke
      const wkRoom = roomOf(u, 'k+e+w') as NonNullable<ReturnType<typeof roomOf>>;
      const abst = roomOf(u, 'a') as NonNullable<ReturnType<typeof roomOf>>;
      const corner = { x: bbox(abst.axisRects).x0 + (bbox(abst.axisRects).x1 - bbox(abst.axisRects).x0) / 2, y: bbox(abst.axisRects).y0 };
      const dining = u.probes.find((p) => p.kind === 'dining' && p.roomId === wkRoom.id)?.placements[0];
      expect(dining).toBeTruthy();
      const plain = detailOf(ctx, d.rooms, d.intents, []).probes.find((p) => p.kind === 'dining' && p.roomId === wkRoom.id)?.placements[0];
      expect(distTo(dining as Rect, corner)).toBeLessThanOrEqual(1000);
      if (plain) expect(distTo(dining as Rect, corner)).toBeLessThanOrEqual(distTo(plain, corner));
      // Waschmaschine im Abstellraum, auch im Standardmodus
      const wm = u.probes.find((p) => p.kind === 'washingMachine');
      expect(wm?.roomId).toBe(abst.id);
      expect(wm?.pass).toBe(true);
    });
  }

  it('Ausweg „schmal“: auf einem kurzen Wandstück nimmt die Tür die schmale Breite, ohne Ausweg bleibt die Regelbreite', () => {
    const r = deriveIn(0, 0) as NonNullable<ReturnType<typeof deriveIn>>;
    // Wandstück Bad–Diele künstlich auf 1,00 m kürzen: Bad endet 1,00 m nach dem Wandanfang, der Rest geht an die Diele
    const bad = r.d.rooms.find((x) => x.tag === 'b') as RoomRect;
    const bb = bbox(bad.rects);
    const short: RoomRect[] = r.d.rooms.map((x) => (x.tag === 'b' ? { ...x, rects: [{ ...bb, y0: bb.y0 }] } : x));
    const dieleR = short.find((x) => x.tag === 'd') as RoomRect;
    const nb = bbox(dieleR.rects);
    // Nische der Diele vor dem Bad auf 1,00 m Breite begrenzen (der Rest wird Teil des Zimmers z1)
    const touch = dieleR.rects.filter((q) => q.y1 === bb.y0 && q.x0 < bb.x1 && q.x1 > bb.x0);
    expect(touch.length).toBeGreaterThan(0);
    const cut = Math.min(...touch.map((q) => q.x0)) + 1000;
    const rooms2 = short.map((x) => (x.tag === 'd' ? { ...x, rects: x.rects.map((q) => (q.y1 === bb.y0 && q.x1 > cut && q.x0 < cut ? { ...q, x1: cut } : q)) } : x));
    expect(nb.x1).toBeGreaterThan(cut);
    const narrow = detailOf(r.ctx, rooms2, r.d.intents, []);
    expect(doorOf(narrow, 'd', 'b')?.clearWidth).toBe(NARROW_DOOR_CLEAR_MM);
    const std = detailOf(r.ctx, rooms2, r.d.intents.map((i) => { const { width: _w, ...rest } = i; return rest; }), []);
    expect(doorOf(std, 'd', 'b')?.clearWidth).toBeGreaterThan(NARROW_DOOR_CLEAR_MM);
  });
});
