import type { DoorIntent, Mm, Rect, RoomRect, RoomType, SlotContext, UnitDerivation } from '@/model';
import { GRID_MM } from '@/model';
import { fmtM, fmtM2, roomHardCap, trace } from '@/core';
import { sharedSegment } from '@/geom';
import { contactLen, frameOf } from './engine/frame';
import { evalIntents } from './engine/intents';
import { sideInset } from './engine/roomCost';
import { inscribed } from './zones';
import { passFrameOf, unitPassage } from './engine/passage';
import { retagPiece } from './retag';
import { windowNeed, type UnitParams } from './engine/params';
import { roomStrips, stripTotal } from './engine/strips';

/**
 * RFC 014 § 3.2 (U3b) – EV-FLUR-STICH and the repair STICH_KUERZEN: a FLUR ends at its last door. The part of a
 * corridor rect beyond the last required contact (doors keep doorInt, open edges openMin, the join to the Diele the
 * clear passage width + one wall, joins between corridor pieces their full length) is cut back to the 125-mm grid and
 * given to the neighbouring room at the corridor end – preferably the last bedroom (U3b: „das letzte Schlafzimmer
 * könnte größer sein“), else storage / bath. Works on the wall-axis room rects of a derivation (canonical frame);
 * the guillotine tree is not used downstream (gen/detail, gen/assemble work on the rooms).
 *
 * The cut is skipped when no neighbour can take the piece within its area cap or when the passage check (EV-PASSAGE)
 * would fail afterwards.
 *
 * Phase E review r0-3: the rule applies „sinngemäß“ to an elongated DIELE piece (long side ≥ 2 × short side) as well;
 * the contact with the Wohnungstür (frame entry) is kept like a door. A doorless ABSTELL (open alcove of the Diele) never
 * receives a cut piece – that only relabelled the corridor end as „Dielennische“.
 *
 * Wandflucht (user, 02.11.2026, G5 Punkthaus): when a room closes the corridor end and also lines its long side (an
 * L-shaped Schlafen wrapped round the corridor end), that room takes the corridor piece up to the line of its own wall
 * and becomes a rectangle; its door moves to the new end wall. Bürovorgabe: an oversized room is the smaller problem
 * than a long corridor – night rooms may grow to NIGHT_CAP_FACTOR × their plausibility cap at a corridor end.
 */

/** receivers of the freed corridor end in order of preference (U3b) */
const RECEIVER_RANK: Partial<Record<RoomType, number>> = {
  // ABSTELL only with a door (trimStich)
  SCHLAFEN: 0,
  ZIMMER: 1,
  ABSTELL: 2,
  BAD: 3,
  WOHNKUECHE: 4,
  WOHNEN: 4,
  ESSEN: 4,
  // a WC takes a leftover strip (Restfläche neben der Kerbe) only, within its hard maximum (3,8 m²)
  WC: 5,
};

/** Diele/Flur strips narrower than this are leftovers, not walkways (axis mm; 0,60 m) [ANNAHME BKG-H] */
const SLIVER_MAX_MM = 600;
/** smallest Diele/Flur piece left by a cut (Bürovorgabe: no Restflächen-Streifen < 0,60 m) */
const REST_MIN_MM = 600;

/**
 * Restfläche (user, 02.11.2026, G1 Riegel: „Warum ist das WC nicht bis an die Treppenhauswand geführt?“): a Diele/Flur
 * strip narrower than SLIVER_MAX_MM – e.g. the entry band running on under the core notch – goes to a neighbour that
 * lines its long side from one end of the strip on (WC, Abstellraum, Bad …). The passage check of trimStich keeps every
 * way open; the strip is cut at that neighbour's extent.
 */
export function sliverCuts(rooms: readonly RoomRect[]): { flTag: string; rectIdx: number; end: 'lo' | 'hi'; cut: Rect; len: Mm; receiver: string }[] {
  const out: { flTag: string; rectIdx: number; end: 'lo' | 'hi'; cut: Rect; len: Mm; receiver: string }[] = [];
  for (const fl of rooms) {
    if (fl.type !== 'FLUR' && fl.type !== 'DIELE') continue;
    fl.rects.forEach((R, ri) => {
      const horiz = R.x1 - R.x0 >= R.y1 - R.y0;
      if ((horiz ? R.y1 - R.y0 : R.x1 - R.x0) >= SLIVER_MAX_MM) return;
      const lo0 = horiz ? R.x0 : R.y0;
      const hi0 = horiz ? R.x1 : R.y1;
      for (const x of [...rooms].sort((a, b) => (a.tag < b.tag ? -1 : 1))) {
        if (x.tag === fl.tag || RECEIVER_RANK[x.type] === undefined) continue;
        for (const q of x.rects) {
          const c = contactOn(R, q, horiz);
          if (!c.iv) continue;
          const [a, b] = c.iv;
          if (a === lo0 && b > a) {
            out.push({ flTag: fl.tag, rectIdx: ri, end: 'lo', len: b - a, receiver: x.tag, cut: horiz ? { ...R, x1: b } : { ...R, y1: b } });
          } else if (b === hi0 && b > a) {
            out.push({ flTag: fl.tag, rectIdx: ri, end: 'hi', len: b - a, receiver: x.tag, cut: horiz ? { ...R, x0: a } : { ...R, y0: a } });
          }
        }
      }
    });
  }
  return out;
}

interface Need {
  /** other room (or 'fl-join' for the joint to another piece of the same corridor) */
  tag: string;
  /** contact still required (mm, along the corridor axis) */
  need: Mm;
  /** contact on the other rects of the corridor (not affected by this cut) */
  other: Mm;
  /** contact intervals on the long axis of the cut rect */
  iv: [Mm, Mm][];
  /** contact on an end wall of the rect (lo / hi end) */
  endLo: boolean;
  endHi: boolean;
}

function contactOn(r: Rect, q: Rect, horiz: boolean): { iv: [Mm, Mm] | null; endLo: boolean; endHi: boolean; len: Mm } {
  const s = sharedSegment(r, q);
  if (!s) return { iv: null, endLo: false, endHi: false, len: 0 };
  const len = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
  if (horiz) {
    if (s.a.y === s.b.y)
      return { iv: [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)], endLo: false, endHi: false, len };
    return { iv: null, endLo: s.a.x === r.x0, endHi: s.a.x === r.x1, len };
  }
  if (s.a.x === s.b.x) return { iv: [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)], endLo: false, endHi: false, len };
  return { iv: null, endLo: s.a.y === r.y0, endHi: s.a.y === r.y1, len };
}

function netAreaMm2(rs: readonly Rect[], wall: Mm): number {
  // pieces of one room: half a wall on each outer side, no wall between the pieces (approximation, ± a few cm²)
  let a = 0;
  for (const r of rs) a += (r.x1 - r.x0) * (r.y1 - r.y0);
  let per = 0;
  for (const r of rs) per += 2 * (r.x1 - r.x0 + r.y1 - r.y0);
  for (let i = 0; i < rs.length; i++)
    for (let j = i + 1; j < rs.length; j++) {
      const s = sharedSegment(rs[i] as Rect, rs[j] as Rect);
      if (s) per -= 2 * (Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y));
    }
  return Math.max(0, a - (per * wall) / 4);
}

/** a corridor end cut; `receiver` is set when the end room takes the piece up to its wall line (Wandflucht) */
export interface StichCut {
  tag: string;
  receiver: string;
  cut: Rect;
  overshoot: Mm;
}

/**
 * Overshoot of every FLUR beyond its last required contact (mm, per rect end) – the EV-FLUR-STICH measure on the
 * generator side (before doors are placed: the door may sit at the far end of its wall).
 */
/** Entrance segment of the unit in the frame of the rooms (FCtx.entry): side line at c, interval lo..hi. */
export interface StichEntry {
  side: 'S' | 'N' | 'W' | 'E' | null;
  c: Mm;
  lo: Mm;
  hi: Mm;
}

/** Smallest furnishable leg of an L-shaped room (mm, both directions). [ANNAHME BKG-H] */
export const L_LEG_MIN_MM = 2400;

/** Diele in front of the Wohnungstür kept as Garderobe (mm along the landing contact). [ANNAHME BKG-H] */
export const GARDEROBE_MAX_MM = 2250;

/** Contact of rect R with the entrance segment: interval on the long axis or an end wall (null: no contact). */
function entryNeed(R: Rect, horiz: boolean, e: StichEntry, params: UnitParams): Need | null {
  if (e.side === null) return null;
  const tol = params.wall;
  const onY = e.side === 'S' || e.side === 'N';
  const line = onY ? [R.y0, R.y1] : [R.x0, R.x1];
  const span = onY ? [R.x0, R.x1] : [R.y0, R.y1];
  const atLo = Math.abs(e.c - (line[0] as Mm)) <= tol;
  const atHi = Math.abs(e.c - (line[1] as Mm)) <= tol;
  const a = Math.max(e.lo, span[0] as Mm);
  const b = Math.min(e.hi, span[1] as Mm);
  if ((!atLo && !atHi) || b <= a) return null;
  // the entrance on a long side keeps the whole contact with the landing up to GARDEROBE_MAX_MM (Nutzer 04.11.2026,
  // Kalibrierung Paar 4: „Der kleine Anhang nahe Eingang wird der Diele als Garderobe zugeschlagen“ – before, only the
  // door width stayed and the rest in front of the Wohnungstür went to the neighbouring room, which became an L);
  // on an end wall that end is never cut
  if (horiz === onY) return { tag: 'entry', need: Math.min(b - a, Math.max(params.doorEnt, GARDEROBE_MAX_MM)), other: 0, iv: [[a, b]], endLo: false, endHi: false };
  return { tag: 'entry', need: 0, other: 0, iv: [], endLo: atLo, endHi: atHi };
}

export function stichCuts(
  rooms: readonly RoomRect[],
  intents: readonly DoorIntent[],
  params: UnitParams,
  phase: { x: Mm; y: Mm } = { x: 0, y: 0 },
  entry: StichEntry | null = null,
): { flTag: string; rectIdx: number; end: 'lo' | 'hi'; cut: Rect; len: Mm; receiver?: string }[] {
  const out: { flTag: string; rectIdx: number; end: 'lo' | 'hi'; cut: Rect; len: Mm; receiver?: string }[] = [];
  const byTag = new Map(rooms.map((r) => [r.tag, r]));
  for (const fl of rooms) {
    if (fl.type !== 'FLUR' && fl.type !== 'DIELE') continue;
    fl.rects.forEach((R, ri) => {
      const w = R.x1 - R.x0;
      const h = R.y1 - R.y0;
      const horiz = w >= h;
      // a Diele only on its elongated pieces (a compact Diele is the arrival area, not a corridor)
      if (fl.type === 'DIELE' && Math.max(w, h) < 2 * Math.min(w, h)) return;
      const lo0 = horiz ? R.x0 : R.y0;
      const hi0 = horiz ? R.x1 : R.y1;
      const needs: Need[] = [];
      const en = entry ? entryNeed(R, horiz, entry, params) : null;
      if (en) needs.push(en);
      // a Diele without a known entrance is never trimmed (the Wohnungstür could sit at either end)
      else if (fl.type === 'DIELE' && !entry) return;
      // joins to the other pieces of the same corridor: kept completely
      fl.rects.forEach((Q, qi) => {
        if (qi === ri) return;
        const c = contactOn(R, Q, horiz);
        if (c.len > 0)
          needs.push({
            tag: 'fl-join',
            need: c.iv ? c.iv[1] - c.iv[0] : 0,
            other: 0,
            iv: c.iv ? [c.iv] : [],
            endLo: c.endLo,
            endHi: c.endHi,
          });
      });
      for (const it of intents) {
        if (it.kind !== 'door' && it.kind !== 'open') continue;
        if (it.a !== fl.tag && it.b !== fl.tag) continue;
        const o = byTag.get(it.a === fl.tag ? it.b : it.a);
        if (!o) continue;
        const circ = o.type === 'DIELE' || o.type === 'FLUR';
        const need = circ ? params.passage.clear + params.wall : it.kind === 'open' ? params.openMin : params.doorInt;
        let other = 0;
        const iv: [Mm, Mm][] = [];
        let endLo = false;
        let endHi = false;
        fl.rects.forEach((Q, qi) => {
          for (const q of o.rects) {
            const c = contactOn(Q, q, horiz);
            if (qi !== ri) other += c.len;
            else {
              if (c.iv) iv.push(c.iv);
              endLo ||= c.endLo;
              endHi ||= c.endHi;
            }
          }
        });
        needs.push({ tag: o.tag, need, other, iv, endLo, endHi });
      }
      // lowest admissible new lo end / highest admissible new hi end (without the needs of `excl`)
      const bounds = (excl: string | null): { newLo: Mm; newHi: Mm } => {
        let newLo = hi0 - (params.passage.clear + params.wall);
        let newHi = lo0 + (params.passage.clear + params.wall);
        for (const n of needs) {
          if (n.tag === excl || n.other >= n.need || !n.iv.length) continue;
          const rest = n.need - n.other;
          const b = Math.max(...n.iv.map((x) => x[1]));
          const a = Math.min(...n.iv.map((x) => x[0]));
          newLo = Math.min(newLo, b - rest);
          newHi = Math.max(newHi, a + rest);
        }
        return { newLo, newHi };
      };
      const { newLo, newHi } = bounds(null);
      const loBlock = needs.filter((n) => n.endLo);
      const hiBlock = needs.filter((n) => n.endHi);
      const cutLo = !loBlock.length;
      const cutHi = !hiBlock.length;
      // new ends on the 125-mm grid of the frame (coordinates ≡ phase mod 125)
      const ph = horiz ? phase.x : phase.y;
      const snapDown = (v: Mm): Mm => ph + Math.floor((v - ph) / GRID_MM) * GRID_MM;
      const snapUp = (v: Mm): Mm => ph + Math.ceil((v - ph) / GRID_MM) * GRID_MM;
      const width = horiz ? h : w;
      // Wandflucht: the single room closing an end that also lines the long side from that end on takes the piece up to
      // its wall line; it keeps a door contact on the new end wall (corridor width) or on the rest of the long side
      const flucht = (block: Need[], end: 'lo' | 'hi'): void => {
        if (block.length !== 1) return;
        const n = block[0] as Need;
        const x = byTag.get(n.tag);
        if (!x || RECEIVER_RANK[x.type] === undefined) return;
        const iv = [...n.iv].sort((a, b) => a[0] - b[0]);
        let reach: Mm;
        if (end === 'lo') {
          reach = lo0;
          for (const [a, b] of iv) if (a <= reach) reach = Math.max(reach, b);
        } else {
          reach = hi0;
          for (const [a, b] of [...iv].reverse()) if (b >= reach) reach = Math.min(reach, a);
        }
        const other = bounds(n.tag);
        const at = end === 'lo' ? Math.min(reach, snapDown(other.newLo)) : Math.max(reach, snapUp(other.newHi));
        const len = end === 'lo' ? at - lo0 : hi0 - at;
        if (len <= params.stichMax) return;
        const keepSide = end === 'lo' ? reach - at : at - reach;
        if (width < n.need && keepSide < n.need) return;
        const cut: Rect =
          end === 'lo'
            ? horiz ? { x0: R.x0, y0: R.y0, x1: at, y1: R.y1 } : { x0: R.x0, y0: R.y0, x1: R.x1, y1: at }
            : horiz ? { x0: at, y0: R.y0, x1: R.x1, y1: R.y1 } : { x0: R.x0, y0: at, x1: R.x1, y1: R.y1 };
        out.push({ flTag: fl.tag, rectIdx: ri, end, len, cut, receiver: x.tag });
      };
      if (!cutLo) flucht(loBlock, 'lo');
      if (!cutHi) flucht(hiBlock, 'hi');
      // free end (facade, no room closing it): a night room lining the long side from the end on takes the corridor end
      // up to its own wall line and becomes a rectangle, its door moves to the new end wall (Nutzer 02.11.2026, G1:
      // „das Zimmer bis zur Unterkante des Flurs mit Eingang über die Stirnseite“ – instead of an L-shaped Schlafen)
      const freeEnd = (end: 'lo' | 'hi'): void => {
        for (const x of [...rooms].sort((a, b) => (a.tag < b.tag ? -1 : 1))) {
          if (x.tag === fl.tag || !NIGHT_RECEIVER.has(x.type) || x.rects.length !== 1) continue;
          const q = x.rects[0] as Rect;
          const c = contactOn(R, q, horiz);
          if (!c.iv) continue;
          const [a, b] = c.iv;
          const qa = horiz ? q.x0 : q.y0;
          const qb = horiz ? q.x1 : q.y1;
          // the room covers the corridor end exactly (its far wall on the end line) and ends inside the corridor
          if (end === 'lo' ? !(a === lo0 && qa === lo0 && b === qb && b < hi0) : !(b === hi0 && qb === hi0 && a === qa && a > lo0)) continue;
          const other = bounds(x.tag);
          const at = end === 'lo' ? b : a;
          if (end === 'lo' ? at > snapDown(other.newLo) : at < snapUp(other.newHi)) continue;
          const len = end === 'lo' ? at - lo0 : hi0 - at;
          if (len <= params.stichMax || width < params.doorInt) continue;
          const cut: Rect =
            end === 'lo'
              ? horiz ? { x0: R.x0, y0: R.y0, x1: at, y1: R.y1 } : { x0: R.x0, y0: R.y0, x1: R.x1, y1: at }
              : horiz ? { x0: at, y0: R.y0, x1: R.x1, y1: R.y1 } : { x0: R.x0, y0: at, x1: R.x1, y1: R.y1 };
          out.push({ flTag: fl.tag, rectIdx: ri, end, len, cut, receiver: x.tag });
        }
      };
      if (cutLo && fl.type === 'FLUR') freeEnd('lo');
      if (cutHi && fl.type === 'FLUR') freeEnd('hi');
      if (cutLo) {
        const len = snapDown(newLo) - lo0;
        if (len > params.stichMax)
          out.push({
            flTag: fl.tag,
            rectIdx: ri,
            end: 'lo',
            len,
            cut: horiz
              ? { x0: R.x0, y0: R.y0, x1: R.x0 + len, y1: R.y1 }
              : { x0: R.x0, y0: R.y0, x1: R.x1, y1: R.y0 + len },
          });
      }
      if (cutHi) {
        const len = hi0 - snapUp(newHi);
        if (len > params.stichMax)
          out.push({
            flTag: fl.tag,
            rectIdx: ri,
            end: 'hi',
            len,
            cut: horiz
              ? { x0: R.x1 - len, y0: R.y0, x1: R.x1, y1: R.y1 }
              : { x0: R.x0, y0: R.y1 - len, x1: R.x1, y1: R.y1 },
          });
      }
    });
  }
  return out;
}

/** Adds piece p to the rects of a room; merged into a rect that shares a full side with it (stays one rect). */
function mergeInto(rs: readonly Rect[], p: Rect): Rect[] {
  const out = rs.map((q) => ({ ...q }));
  for (let i = 0; i < out.length; i++) {
    const q = out[i] as Rect;
    if (q.x0 === p.x0 && q.x1 === p.x1 && (q.y1 === p.y0 || q.y0 === p.y1)) {
      out[i] = { x0: q.x0, x1: q.x1, y0: Math.min(q.y0, p.y0), y1: Math.max(q.y1, p.y1) };
      return out;
    }
    if (q.y0 === p.y0 && q.y1 === p.y1 && (q.x1 === p.x0 || q.x0 === p.x1)) {
      out[i] = { y0: q.y0, y1: q.y1, x0: Math.min(q.x0, p.x0), x1: Math.max(q.x1, p.x1) };
      return out;
    }
  }
  out.push({ ...p });
  return out;
}

const NIGHT_RECEIVER: ReadonlySet<RoomType> = new Set<RoomType>(['SCHLAFEN', 'ZIMMER']);
/** area cap (mm², net) of an Abstellraum taking a corridor end */
const STORE_END_CAP = 8e6;
const LIVING_RECEIVER: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNKUECHE', 'WOHNEN', 'ESSEN']);
/**
 * Night-room receivers of a corridor end: up to this multiple of the plausibility cap. Bürovorgabe (02.11.2026): an
 * oversized room is the smaller problem than a long corridor (was 1,2 [ANNAHME BKG-H]); larger rooms are listed as a
 * deviation (score/deviations).
 */
const NIGHT_CAP_FACTOR = 1.5;

/** Area cap of a receiver (mm², net): the plausibility cap of the zone search, merged rooms + 8 m². */
function capOf(params: UnitParams, r: RoomRect, zimmer: number): number {
  const rp = params.room(r.type, zimmer);
  // the last bedroom may grow a little beyond its plausibility cap (U3b: „das letzte Schlafzimmer größer“)
  const base = NIGHT_RECEIVER.has(r.type) ? Math.round(rp.capA * NIGHT_CAP_FACTOR) : rp.capA;
  const cap = r.tag.includes('+') ? base + 8e6 : base;
  // NUTZER 05.11.2026: harte Höchstfläche der Aufenthaltsräume (Spanne + 15 %, B2-MAXAREA-HART) gilt auch hier – sonst wächst das
  // letzte Schlafzimmer am Flurende auf 1,5 × und die ganze Variante fällt (Staging-U 13.11.2026: Schlafen 22,08 > 21,03 m²)
  const hard = r.tag.includes('+') ? Number.POSITIVE_INFINITY : roomHardCap(rp.capA, r.type);
  const capped = Math.min(cap, Math.floor(hard * 0.995));
  return rp.hardMaxA !== null && !r.tag.includes('+') ? Math.min(capped, rp.hardMaxA) : capped;
}

/**
 * STICH_KUERZEN on a derivation (canonical frame). Returns the derivation unchanged when no corridor overshoots or no
 * cut is admissible; otherwise the trimmed rooms with a trace step per cut.
 */
/** Clear (inscribed) width of a room's pieces: each piece inset by its walls, sides shared with another piece open. */
function clearWidth(rects: readonly Rect[], f: ReturnType<typeof frameOf>, params: UnitParams): Mm {
  const shared = (p: Rect, s: 'S' | 'N' | 'W' | 'E') => rects.some((q) => q !== p && sharedSegment(p, q) !== null
    && ((s === 'S' && q.y1 === p.y0) || (s === 'N' && q.y0 === p.y1) || (s === 'W' && q.x1 === p.x0) || (s === 'E' && q.x0 === p.x1)));
  const ins = (p: Rect, s: 'S' | 'N' | 'W' | 'E') => (shared(p, s) ? 0 : sideInset(p, s, f, params));
  const net = rects.map((p) => ({ x0: p.x0 + ins(p, 'W'), y0: p.y0 + ins(p, 'S'), x1: p.x1 - ins(p, 'E'), y1: p.y1 - ins(p, 'N') })).filter((q) => q.x1 > q.x0 && q.y1 > q.y0);
  return inscribed(net);
}

export function trimStich(d: UnitDerivation, ctx: SlotContext, params: UnitParams): UnitDerivation {
  let rooms = d.rooms.map((r) => ({ ...r, rects: r.rects.map((q) => ({ ...q })) }));
  let tree = d.tree;
  let treeCuts = d.cuts;
  const steps = [];
  const f = frameOf(ctx, 'canon');
  const doorTags = new Set(d.intents.filter((it) => it.kind === 'door').flatMap((it) => [it.a, it.b]));
  const facadeOf = (rs: readonly Rect[]): Mm => rs.reduce((a, q) => a + f.facades.reduce((b, l) => b + contactLen(q, l), 0), 0);
  for (let guard = 0; guard < 8; guard++) {
    const cuts = [...stichCuts(rooms, d.intents, params, f.phase, f.entry), ...sliverCuts(rooms)];
    if (!cuts.length) break;
    let applied = false;
    const stripBefore = stripTotal(roomStrips(rooms, f, params));
    for (const c of cuts) {
      const fl = rooms.find((r) => r.tag === c.flTag) as RoomRect;
      const lShaped = (r: RoomRect): boolean => NIGHT_RECEIVER.has(r.type) && r.rects.length === 1 && mergeInto(r.rects, c.cut).length > 1;
      // receivers: rooms sharing the long side of the cut piece (full length), by preference, then by contact
      const cands = rooms
        .filter((r) => r.tag !== fl.tag && RECEIVER_RANK[r.type] !== undefined && (r.type !== 'ABSTELL' || doorTags.has(r.tag)))
        .filter((r) => c.receiver === undefined || r.tag === c.receiver)
        .map((r) => {
          let s = 0;
          for (const q of r.rects) {
            const seg = sharedSegment(q, c.cut);
            if (seg) s = Math.max(s, Math.abs(seg.b.x - seg.a.x) + Math.abs(seg.b.y - seg.a.y));
          }
          return { r, s };
        })
        .filter((x) => x.s >= c.len)
        .sort(
          (a, b) =>
            // Nutzer 02.11.2026: no L-shaped bedroom from a corridor end (it fails at the furniture) – a night room that
            // stays one rectangle first, one that would become an L only as the fallback
            Number(lShaped(a.r)) - Number(lShaped(b.r)) ||
            (RECEIVER_RANK[a.r.type] as number) - (RECEIVER_RANK[b.r.type] as number) ||
            b.s - a.s ||
            (a.r.tag < b.r.tag ? -1 : 1),
        );
      for (const { r } of cands) {
        const R = fl.rects[c.rectIdx] as Rect;
        const rest: Rect =
          c.end === 'lo'
            ? R.x1 - R.x0 >= R.y1 - R.y0
              ? { ...R, x0: c.cut.x1 }
              : { ...R, y0: c.cut.y1 }
            : R.x1 - R.x0 >= R.y1 - R.y0
              ? { ...R, x1: c.cut.x0 }
              : { ...R, y1: c.cut.y0 };
        // Bürovorgabe „keine Restflächen-Streifen < 0,60 m in Diele/Flur“: the cut leaves no sliver of the Diele/Flur piece
        // (a bath door landed on a 0,275-m Diele strip, golden doorBacked G4, 03.11.2026)
        const restMin = Math.min(rest.x1 - rest.x0, rest.y1 - rest.y0);
        if (restMin > 0 && restMin < REST_MIN_MM) continue;
        const recv = mergeInto(r.rects, c.cut);
        // Nutzer 04.11.2026: „Alle Räume möglichst rechteckförmig. L-förmige Räume nur, wenn beide Schenkel eine
        // ausreichende Nutzbarkeit (Möblierung) versprechen“ – a room that would become an L takes the piece only when the
        // new leg is furnishable in both directions; otherwise the Diele/Flur keeps it (e.g. the Garderobe in front of the
        // Wohnungstür). Slivers (< SLIVER_MAX_MM) still go to the neighbour: they only straighten a wall.
        const pieceMin = Math.min(c.cut.x1 - c.cut.x0, c.cut.y1 - c.cut.y0);
        if (recv.length > r.rects.length && pieceMin >= SLIVER_MAX_MM && pieceMin < L_LEG_MIN_MM) continue;
        // a living room takes a piece only while its facade still carries the window area of the larger room (LBO)
        if (LIVING_RECEIVER.has(r.type) && facadeOf(recv) < windowNeed(params, netAreaMm2(recv, params.wall))) continue;
        // a leftover strip may fill a room up to its hard maximum (WC 3,8 m²), not only its plausibility cap
        const sliver = Math.min(R.x1 - R.x0, R.y1 - R.y0) < SLIVER_MAX_MM;
        const hardMax = params.room(r.type, ctx.rooms).hardMaxA;
        // an Abstellraum may take a corridor end up to STORE_END_CAP – a larger store is the smaller defect than an
        // L-shaped bedroom (Nutzer 02.11.2026)
        const capBase = r.type === 'ABSTELL' ? Math.max(capOf(params, r, ctx.rooms), STORE_END_CAP) : capOf(params, r, ctx.rooms);
        const cap = sliver ? (hardMax ?? Math.round(capBase * NIGHT_CAP_FACTOR)) : capBase;
        if (netAreaMm2(recv, params.wall) > cap) continue;
        const next = rooms.map((x) =>
          x.tag === fl.tag
            ? { ...x, rects: x.rects.map((q, i) => (i === c.rectIdx ? rest : q)) }
            : x.tag === r.tag
              ? { ...x, rects: recv }
              : x,
        );
        // Nutzer 17.11.2026 („keine schmalen, langen Raumfortsätze in irgendeinem Raum“, Regel STREIFEN): das Dielen-/Flurende geht
        // nicht an einen Raum, der damit einen Fortsatz schmaler als 1,25 m netto bekommt (Mickten B1 k3: das 0,5-m-Ende der
        // Diele wurde ein Streifen des Bads), und die Kürzung lässt keinen schmalen Dielen-/Flurrest stehen
        if (stripTotal(roomStrips(next, f, params)) > stripBefore + 0.01) continue;
        // EV-PASSAGE after the cut (the join to the Diele and every door contact is kept by construction)
        const pass = unitPassage(next, d.intents, f.entry, params, undefined, passFrameOf(f));
        if (pass && !pass.ok) continue;
        // the Diele/Flur keeps its clear width (B2-MINWIDTH, report): giving away its wide end left a 1,25-m Diele with a
        // 0,275-m strip (1,35 m < 1,40 m) in G2 with two lift cores, 03.11.2026 – only a cut that keeps
        // min(before, minimum) is applied
        const fNext = next.find((x) => x.tag === fl.tag) as RoomRect;
        const minW = params.room(fl.type, ctx.rooms).minW;
        if (clearWidth(fNext.rects, f, params) + 10 < Math.min(clearWidth(fl.rects, f, params), minW)) continue;
        // the contract openings/doors stay realisable (a Flur end taken over shrank a Diele–Flur opening to 1,00 m,
        // property case 88 × 83, 4 Zi – exposed once the shaft reach became a cost, 03.11.2026)
        if (!evalIntents(next, d.intents, f, params).ok) continue;
        // the guillotine tree follows (rooms = union of the leaves per tag, module-contracts § 4.7.1)
        const rt = retagPiece(tree, treeCuts, c.cut, fl.tag, r.tag, `stich${steps.length}`);
        if (!rt) continue;
        tree = rt.tree;
        treeCuts = rt.cuts;
        rooms = next;
        applied = true;
        steps.push(
          trace(
            'polish',
            'STICH_KUERZEN',
            c.receiver !== undefined && Math.min(R.x1 - R.x0, R.y1 - R.y0) < SLIVER_MAX_MM
              ? `Restfläche ${fl.type === 'DIELE' ? 'der Diele' : 'des Flurs'} (${fmtM(Math.min(R.x1 - R.x0, R.y1 - R.y0))} breiter Streifen, ${fmtM2((c.len * Math.min(c.cut.x1 - c.cut.x0, c.cut.y1 - c.cut.y0)) / 1e6)}) dem Raum ${r.tag} zugeschlagen`
              : c.receiver !== undefined
              ? `${fl.type === 'DIELE' ? 'Diele' : 'Flur'} bis zur Wandflucht verkürzt: ${fmtM(c.len)} (${fmtM2((c.len * Math.min(c.cut.x1 - c.cut.x0, c.cut.y1 - c.cut.y0)) / 1e6)}) dem Raum ${r.tag} am Ende zugeschlagen, Tür in der Stirnwand`
              : `${fl.type === 'DIELE' ? 'Diele' : 'Flur'} endet an der letzten Tür: ${fmtM(c.len)} ${fl.type === 'DIELE' ? 'Dielenende' : 'Flurende'} (${fmtM2((c.len * Math.min(c.cut.x1 - c.cut.x0, c.cut.y1 - c.cut.y0)) / 1e6)}) dem Raum ${r.tag} zugeschlagen`,
            ['EV-FLUR-STICH', 'RFC 014 U3b'],
            { flur: fl.tag, receiver: r.tag, overshoot: c.len },
          ),
        );
        break;
      }
      if (applied) break;
    }
    if (!applied) break;
  }
  if (!steps.length) return d;
  return { ...d, rooms, tree, cuts: treeCuts, trace: [...d.trace, ...steps] };
}

/**
 * Nutzer 14.11.2026: Ableitungen, deren Flur nach STICH_KUERZEN noch über die letzte Tür hinausläuft (EV-FLUR-STICH im Bericht),
 * hinter die übrigen stellen (stabil) – sonst gewinnt z. B. Z3-3Zi-FLACH-b die Auswahl je Feld und die Variante fällt am Ende.
 */
export function stichLast(ds: readonly UnitDerivation[], ctx: SlotContext, params: UnitParams): UnitDerivation[] {
  const f = frameOf(ctx, 'canon');
  const bad = (d: UnitDerivation): boolean => stichCuts(d.rooms, d.intents, params, f.phase, f.entry).some((c) => c.len > params.stichMax);
  const flags = ds.map(bad);
  return [...ds.filter((_, i) => !flags[i]), ...ds.filter((_, i) => flags[i])];
}
