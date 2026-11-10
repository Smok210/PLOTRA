import type { DoorIntent, Infeasibility, Mm, ProfileView, Rect, RoomRect, RoomType, SlotContext } from '@/model';
import { fmtM } from '@/core';
import { sharedSegment } from '@/geom';
import { contactLen, frameOf, rectContact, type FCtx } from './frame';
import { unitParams, type UnitParams } from './params';
import { roomLabel } from './roomCost';
import { NON_LEAF_TYPES, hasKitchen, typeOfTag } from './tags';

/** L1 gap between two rectangles (0 if they touch or overlap). */
export function rectGap(a: Rect, b: Rect): Mm {
  return Math.max(0, a.x0 - b.x1, b.x0 - a.x1) + Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
}

function mergedMax(groups: Map<string, [number, number][]>): Mm {
  let best = 0;
  for (const iv of groups.values()) {
    iv.sort((p, q) => p[0] - q[0]);
    let lo = (iv[0] as [number, number])[0];
    let hi = (iv[0] as [number, number])[1];
    for (const [a, b] of iv) {
      if (a <= hi) hi = Math.max(hi, b);
      else {
        best = Math.max(best, hi - lo);
        lo = a;
        hi = b;
      }
    }
    best = Math.max(best, hi - lo);
  }
  return best;
}

/** Longest common wall between two rooms (rect unions): collinear shared pieces are merged. */
export function maxShared(as: readonly Rect[], bs: readonly Rect[]): Mm {
  const groups = new Map<string, [number, number][]>();
  for (const a of as) for (const b of bs) {
    const s = sharedSegment(a, b);
    if (!s) continue;
    const vertical = s.a.x === s.b.x;
    const key = vertical ? `x${s.a.x}` : `y${s.a.y}`;
    const iv: [number, number] = vertical ? [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)] : [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)];
    const g = groups.get(key);
    if (g) g.push(iv);
    else groups.set(key, [iv]);
  }
  return groups.size ? mergedMax(groups) : 0;
}

/** Contact of a room (rect union) with the entry line piece (collinear pieces merged). */
export function entryContact(rs: readonly Rect[], f: FCtx): Mm {
  const E = f.entry;
  if (!E || !E.side) return 0;
  const iv: [number, number][] = [];
  const horiz = E.side === 'S' || E.side === 'N';
  for (const r of rs) {
    if (contactLen(r, E) <= 0) continue;
    iv.push([Math.max(E.lo, horiz ? r.x0 : r.y0), Math.min(E.hi, horiz ? r.x1 : r.y1)]);
  }
  return iv.length ? mergedMax(new Map([['e', iv]])) : 0;
}

export function shaftContactOf(rs: readonly Rect[], f: FCtx): Mm {
  let best = 0;
  for (const r of rs) for (const s of f.shafts) best = Math.max(best, rectContact(r, s));
  return best;
}

export function shaftGapOf(rs: readonly Rect[], f: FCtx): Mm {
  let best = Number.POSITIVE_INFINITY;
  for (const r of rs) for (const s of f.shafts) best = Math.min(best, rectGap(r, s));
  return best;
}

/** Shaft requirement of a (wet) room: 'contact' (BAD), 'dist' with max distance (WC, kitchen, en-suite bath). */
export function shaftRule(tag: string, type: RoomType, params: UnitParams): { kind: 'contact' } | { kind: 'dist'; max: Mm } | null {
  // C-H8 (Regelkatalog: warning, design.shaftMaxDist): Bad/WC ≤ 4 m, Spüle ≤ 6 m zum Schacht. Direkter Kontakt
  // (≥ 0,60 m) ist erwünscht und wird über Kosten belohnt (evaluate: Term 'shaft'), nicht erzwungen.
  void tag;
  if (type === 'BAD' || type === 'WC') return { kind: 'dist', max: params.shaftMaxWC };
  if (hasKitchen(tag, type)) return { kind: 'dist', max: params.shaftMaxSink };
  return null;
}

/** smallest rough window of a bath (gen/detail windows: roughWidths[0]) */
const BATH_WINDOW_MIN: Mm = 885;
/** cost term of a provisional layout whose Tageslichtbad waits for a shaft of its own (gen/pipeline never outputs it) */
export const OWN_SHAFT = 'ownShaft';

/**
 * Bürovorgabe 02.11.2026 („Tageslichtbad mit eigenem Schacht“, Riegel-Endwohnung Variante A): a Bad on a facade beyond
 * the reach of the slot's shafts is not rejected. gen/floor gives it a shaft of its own (planShaftsAtWet: shaft in the
 * bath, WC and kitchen keep the shared shaft) and derives the unit again around it, where C-H8 holds against that
 * shaft. Until then the layout is provisional: cost term OWN_SHAFT, never part of a final floor (gen/pipeline).
 */
export function ownShaftBath(type: RoomType, rects: readonly Rect[], f: FCtx, params: Pick<UnitParams, 'pier' | 'wall'>): boolean {
  if (type !== 'BAD') return false;
  // the facade frontage takes a window between two piers (net: one inner wall less) – else it is no Tageslichtbad
  let len = 0;
  for (const q of rects) for (const l of f.facades) if (!l.gallery) len = Math.max(len, contactLen(q, l));
  return len - params.wall >= BATH_WINDOW_MIN + 2 * params.pier;
}

interface RoomLike {
  tag: string;
  type: RoomType;
  rects: readonly Rect[];
}

/** Checks every intent on final room geometry (working frame f). */
export function evalIntents(
  rooms: readonly RoomLike[],
  intents: readonly DoorIntent[],
  f: FCtx,
  params: UnitParams,
  nonRoomTags?: ReadonlySet<string>,
): { ok: boolean; failing: Infeasibility[] } {
  const skip = (tag: string): boolean => (nonRoomTags ? nonRoomTags.has(tag) : NON_LEAF_TYPES.has(typeOfTag(tag) ?? 'WOHNEN'));
  const by = new Map(rooms.map((r) => [r.tag, r]));
  const failing: Infeasibility[] = [];
  const fail = (x: Omit<Infeasibility, 'constraintIds'>): void => {
    failing.push({ ...x, constraintIds: [] });
  };
  for (const it of intents) {
    const a = by.get(it.a);
    if (it.kind === 'entrance') {
      if (!a) {
        fail({ group: 'entrance', ruleId: 'C-H1', measured: 0, required: params.doorEnt, message_de: `Eingangsraum '${it.a}' fehlt` });
        continue;
      }
      const c = entryContact(a.rects, f);
      if (c < params.doorEnt) fail({ group: 'entrance', ruleId: 'C-H1', measured: c, required: params.doorEnt, message_de: `Wohnungstür: ${roomLabel(a.type)} am Eingang ${fmtM(c)} < ${fmtM(params.doorEnt)}` });
      continue;
    }
    if (it.kind === 'adjShaft') {
      if (!a || !f.shafts.length) continue;
      const rule = shaftRule(a.tag, a.type, params);
      if (!rule) continue;
      if (rule.kind === 'contact') {
        const c = shaftContactOf(a.rects, f);
        if (c < params.shaftContact) fail({ group: 'shaft', ruleId: 'C-H8', measured: c, required: params.shaftContact, message_de: `${roomLabel(a.type)} am Schacht ${fmtM(c)} < ${fmtM(params.shaftContact)}` });
      } else {
        // C-H8 reach: since 03.11.2026 a cost in derive.evaluate (Nutzer: „Bäder können eigene Schächte haben“) – a wet
        // room beyond design.shaftMaxDist needs a shaft of its own, it no longer fails the derivation
      }
      continue;
    }
    if (it.b === 'EXT' || it.b === 'SHAFT') continue;
    const b = by.get(it.b);
    if (!a || !b) {
      // FREISITZ etc. are not slot rooms (gen/detail attaches them); a missing slot room is a failure
      const missing = !a ? it.a : it.b;
      if (skip(missing)) continue;
      fail({ group: it.kind === 'open' ? 'open' : 'door', ruleId: 'C-H3', measured: 0, required: 1, message_de: `Raum '${missing}' fehlt` });
      continue;
    }
    const need = it.kind === 'open' ? params.openMin : params.doorInt;
    const s = maxShared(a.rects, b.rects);
    if (s < need) {
      fail({
        group: it.kind === 'open' ? 'open' : 'door',
        ruleId: it.kind === 'open' ? 'C-H5' : 'C-H3',
        measured: s,
        required: need,
        message_de: `${it.kind === 'open' ? 'Öffnung' : 'Tür'} ${roomLabel(a.type)}–${roomLabel(b.type)}: gemeinsame Wand ${fmtM(s)} < ${fmtM(need)}`,
      });
    }
  }
  return { ok: failing.length === 0, failing };
}

/** Public contract: are all intents realisable on the room rects (canonical frame of ctx)? */
export function intentsRealisable(rooms: readonly RoomRect[], intents: readonly DoorIntent[], ctx: SlotContext, P: ProfileView): { ok: boolean; failing: Infeasibility[] } {
  return evalIntents(rooms, intents, frameOf(ctx, 'canon'), unitParams(P));
}
