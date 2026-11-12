import type { BoxSide, DoorIntent, Mm, Rect, RoomType } from '@/model';
import { passageCheck, type PassageResult, type PassageZone } from '@/core';
import { sharedSegment, subtractIntervals } from '@/geom';
import type { UnitParams } from './params';
import type { FCtx } from './frame';
import { prof, profCount } from './__prof';

/**
 * RFC 014 § 3.1 (U3a) – EV-PASSAGE in the unit engine (pattern derivation, GENERIC, zone search): the clear passage
 * width along the circulation, measured on the free circulation area of the WALL-AXIS rects (core/passage, square of
 * side clear + one inner wall ⇔ clear width between the inner faces). Doors are not placed yet: each door/open intent
 * of a circulation room is a dock zone 0,30 m deep along the whole shared wall (a door can sit anywhere on it), the
 * entrance a dock zone along the entry line. Wohnflur (RFC 014 § 4.2): a day room that is the only access of a FLUR
 * is part of the free area (its pass-through zone; furniture is not known yet).
 */
export interface PassRoom {
  tag: string;
  type: RoomType;
  rects: readonly Rect[];
}

/** entry line of the slot in the frame of the rects (FLabel / zone-search line) */
export interface PassEntry {
  side: BoxSide | null | undefined;
  c: Mm;
  lo: Mm;
  hi: Mm;
}

const CIRC: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR']);
const DAY: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE']);
/** dock depth in front of a door (rules.json circulation.passage: „Andockpunkt 0,30 m vor der Tür“) */
const DOCK = 300;
const MEMO_MAX = 20_000;
const MEMO = new Map<string, PassageResult>();

function isDayRoom(r: PassRoom): boolean {
  if (!DAY.has(r.type)) return false;
  if (r.type !== 'KUECHE') return true;
  return r.tag.split('+').some((t) => t === 'e' || t === 'w');
}

/** Dock zone inside rect `own` along its common edge with `other` (null if they share no edge). */
function dockZone(own: Rect, other: Rect, depth: Mm): { zone: Rect; len: Mm } | null {
  const s = sharedSegment(own, other);
  if (!s) return null;
  if (s.a.x === s.b.x) {
    const x = s.a.x;
    const lo = Math.min(s.a.y, s.b.y);
    const hi = Math.max(s.a.y, s.b.y);
    const zone =
      x === own.x1
        ? { x0: Math.max(own.x0, x - depth), y0: lo, x1: x, y1: hi }
        : { x0: x, y0: lo, x1: Math.min(own.x1, x + depth), y1: hi };
    return { zone, len: hi - lo };
  }
  const y = s.a.y;
  const lo = Math.min(s.a.x, s.b.x);
  const hi = Math.max(s.a.x, s.b.x);
  const zone =
    y === own.y1
      ? { x0: lo, y0: Math.max(own.y0, y - depth), x1: hi, y1: y }
      : { x0: lo, y0: y, x1: hi, y1: Math.min(own.y1, y + depth) };
  return { zone, len: hi - lo };
}

/** Dock zone of the entrance inside rect r (null if r does not touch the entry line). */
function entryZone(r: Rect, e: PassEntry, depth: Mm): Rect | null {
  const horiz = e.side === 'S' || e.side === 'N';
  if (horiz) {
    const lo = Math.max(e.lo, r.x0);
    const hi = Math.min(e.hi, r.x1);
    if (hi <= lo) return null;
    if (e.side === 'S' && r.y0 === e.c) return { x0: lo, y0: r.y0, x1: hi, y1: Math.min(r.y1, r.y0 + depth) };
    if (e.side === 'N' && r.y1 === e.c) return { x0: lo, y0: Math.max(r.y0, r.y1 - depth), x1: hi, y1: r.y1 };
    return null;
  }
  const lo = Math.max(e.lo, r.y0);
  const hi = Math.min(e.hi, r.y1);
  if (hi <= lo) return null;
  if (e.side === 'W' && r.x0 === e.c) return { x0: r.x0, y0: lo, x1: Math.min(r.x1, r.x0 + depth), y1: hi };
  if (e.side === 'E' && r.x1 === e.c) return { x0: Math.max(r.x0, r.x1 - depth), y0: lo, x1: r.x1, y1: hi };
  return null;
}

/**
 * Slot frame of the rects: box, notches/shafts and facade lines (gallery = Laubengang exterior wall). Optional: with it
 * the generator measures the real party/core/gallery wall thicknesses like the report (rules/checks/circulation.ts) as
 * blocked wall bands (wallBands). Passed by the zone search (Integrator round 1).
 */
export interface PassFrame {
  box: Rect;
  voids: readonly Rect[];
  facades: readonly { side: BoxSide | null | undefined; c: Mm; lo: Mm; hi: Mm; gallery: boolean }[];
}

const FRAME_OF = new WeakMap<FCtx, PassFrame>();
/** PassFrame of a working frame (box, notches/shafts, facade lines) – cached per frame. */
export function passFrameOf(f: FCtx): PassFrame {
  let fr = FRAME_OF.get(f);
  if (!fr) FRAME_OF.set(f, (fr = { box: f.box, voids: f.voids, facades: f.facades }));
  return fr;
}

/**
 * Wall bands of the frame that are thicker than half an inner wall (the free area of the wall-axis rects already ends
 * half an inner wall off every face): along notches/shafts and non-facade box sides the party/core wall (halfParty),
 * along gallery facades the gallery wall (halfGallery) – the difference is subtracted as BLOCKED strips. Integrator
 * round 1 (Phase E): blocked strips instead of moving whole rect sides inward – a side that touches a notch only on
 * part of its length was moved as a whole and cut the Diele into disconnected pieces (G4/BY: every layout failed).
 */
function wallBands(fr: PassFrame, params: UnitParams): Rect[] {
  const half = Math.ceil(params.wall / 2);
  const party = Math.max(0, params.halfParty - half);
  const gallery = Math.max(0, params.halfGallery - half);
  const out: Rect[] = [];
  if (party > 0) for (const v of fr.voids) out.push({ x0: v.x0 - party, y0: v.y0 - party, x1: v.x1 + party, y1: v.y1 + party });
  const b = fr.box;
  for (const sd of ['S', 'N', 'W', 'E'] as const) {
    const horiz = sd === 'S' || sd === 'N';
    const c = sd === 'S' ? b.y0 : sd === 'N' ? b.y1 : sd === 'W' ? b.x0 : b.x1;
    const lo = horiz ? b.x0 : b.y0;
    const hi = horiz ? b.x1 : b.y1;
    const on = fr.facades.filter((l) => l.side === sd && l.c === c && Math.min(hi, l.hi) > Math.max(lo, l.lo));
    const strips: { lo: number; hi: number; t: number }[] = [];
    for (const l of on) if (l.gallery && gallery > 0) strips.push({ lo: Math.max(lo, l.lo), hi: Math.min(hi, l.hi), t: gallery });
    if (party > 0)
      for (const iv of subtractIntervals({ lo, hi }, on.map((l) => ({ lo: l.lo, hi: l.hi }))))
        strips.push({ lo: iv.lo, hi: iv.hi, t: party });
    for (const st of strips) {
      if (st.hi <= st.lo) continue;
      if (sd === 'S') out.push({ x0: st.lo, y0: c, x1: st.hi, y1: c + st.t });
      else if (sd === 'N') out.push({ x0: st.lo, y0: c - st.t, x1: st.hi, y1: c });
      else if (sd === 'W') out.push({ x0: c, y0: st.lo, x1: c + st.t, y1: st.hi });
      else out.push({ x0: c - st.t, y0: st.lo, x1: c, y1: st.hi });
    }
  }
  return out;
}

/**
 * Free area, start and target dock zones of a unit layout (wall-axis rects). Null when the unit has no circulation
 * room at the entrance (nothing to check, e.g. 1 Zi without Diele).
 */
export function passageQueryOf(
  rooms: readonly PassRoom[],
  intents: readonly DoorIntent[],
  entry: PassEntry | null,
  params: UnitParams,
  nonRoom?: ReadonlySet<string>,
  frame?: PassFrame,
): { free: Rect[]; blocked: Rect[]; starts: Rect[]; targets: PassageZone[]; clear: Mm; raster: Mm } | null {
  if (!entry || !entry.side) return null;
  const byTag = new Map(rooms.map((r) => [r.tag, r]));
  const circ = new Set(rooms.filter((r) => CIRC.has(r.type)).map((r) => r.tag));
  if (!circ.size) return null;
  const ent = intents.find((i) => i.kind === 'entrance' && circ.has(i.a));
  if (!ent) return null;
  // Wohnflur: a day room on the only path to a FLUR (the FLUR has no circulation neighbour) is walkable
  const neigh = new Map<string, Set<string>>();
  for (const i of intents) {
    if (i.kind !== 'door' && i.kind !== 'open') continue;
    if (!neigh.has(i.a)) neigh.set(i.a, new Set());
    if (!neigh.has(i.b)) neigh.set(i.b, new Set());
    neigh.get(i.a)!.add(i.b);
    neigh.get(i.b)!.add(i.a);
  }
  const walk = new Set(circ);
  for (const r of rooms) {
    if (!isDayRoom(r)) continue;
    const ns = neigh.get(r.tag);
    if (!ns) continue;
    for (const n of ns) {
      const fr = byTag.get(n);
      if (!fr || fr.type !== 'FLUR') continue;
      const circNeigh = [...(neigh.get(n) ?? [])].filter((x) => circ.has(x));
      if (circNeigh.length === 0) walk.add(r.tag);
    }
  }
  const free: Rect[] = [];
  for (const t of [...walk].sort())
    for (const q of byTag.get(t)?.rects ?? []) free.push(q);
  const blocked = frame ? wallBands(frame, params) : [];
  const depth = Math.ceil(params.wall / 2) + DOCK;
  const starts: Rect[] = [];
  for (const q of byTag.get(ent.a)?.rects ?? []) {
    const z = entryZone(q, entry, depth);
    if (z) starts.push(z);
  }
  const targets: PassageZone[] = [];
  const seen = new Set<string>();
  for (const i of intents) {
    if (i.kind !== 'door' && i.kind !== 'open') continue;
    if (i.b === 'EXT' || i.b === 'SHAFT' || nonRoom?.has(i.a) || nonRoom?.has(i.b)) continue;
    const inA = walk.has(i.a);
    const inB = walk.has(i.b);
    if (inA === inB) continue; // both walkable (internal) or neither (not a circulation door)
    const w = inA ? i.a : i.b;
    const o = inA ? i.b : i.a;
    const wr = byTag.get(w);
    const or = byTag.get(o);
    if (!wr || !or) continue;
    const id = `${w}→${o}`;
    if (seen.has(id)) continue;
    let best: { zone: Rect; len: Mm } | null = null;
    for (const a of wr.rects)
      for (const b of or.rects) {
        const z = dockZone(a, b, depth);
        if (z && (!best || z.len > best.len)) best = z;
      }
    if (!best) continue;
    seen.add(id);
    targets.push({ id, zone: best.zone });
  }
  return { free, blocked, starts, targets, clear: params.passage.clear + params.wall, raster: params.passage.raster };
}

/** EV-PASSAGE of a unit layout in wall-axis rects (memoised; pure). Null = nothing to check. */
export function unitPassage(
  rooms: readonly PassRoom[],
  intents: readonly DoorIntent[],
  entry: PassEntry | null,
  params: UnitParams,
  nonRoom?: ReadonlySet<string>,
  frame?: PassFrame,
): PassageResult | null {
  return prof('unitPassage', () => unitPassageImpl(rooms, intents, entry, params, nonRoom, frame));
}
function unitPassageImpl(
  rooms: readonly PassRoom[],
  intents: readonly DoorIntent[],
  entry: PassEntry | null,
  params: UnitParams,
  nonRoom?: ReadonlySet<string>,
  frame?: PassFrame,
): PassageResult | null {
  const q = passageQueryOf(rooms, intents, entry, params, nonRoom, frame);
  if (!q) return null;
  if (!q.starts.length) return { ok: false, unreachable: q.targets.map((t) => t.id).sort(), noStart: true };
  const key = JSON.stringify([
    q.free.map((r) => [r.x0, r.y0, r.x1, r.y1]),
    q.blocked.map((r) => [r.x0, r.y0, r.x1, r.y1]),
    q.starts.map((r) => [r.x0, r.y0, r.x1, r.y1]),
    q.targets.map((t) => [t.id, t.zone.x0, t.zone.y0, t.zone.x1, t.zone.y1]),
    q.clear,
    q.raster,
  ]);
  const hit = MEMO.get(key);
  if (hit) { profCount('passage_memohit'); return hit; }
  const res = prof('passageCheck', () => passageCheck({ free: q.free, blocked: q.blocked, clear: q.clear, raster: q.raster, starts: q.starts, targets: q.targets }));
  if (MEMO.size >= MEMO_MAX) MEMO.clear();
  MEMO.set(key, res);
  return res;
}

/** German finding text of a failed passage check. */
export function passageMessage(res: PassageResult, clear: Mm): string {
  const cm = `${(clear / 1000).toFixed(2).replace('.', ',')} m`;
  if (res.noStart) return `Durchgang an der Wohnungstür schmaler als ${cm}`;
  return `kein Durchgang ${cm} zu ${res.unreachable.slice(0, 3).join(', ')}${res.unreachable.length > 3 ? ' …' : ''}`;
}
