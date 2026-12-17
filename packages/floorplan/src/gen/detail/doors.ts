/**
 * S15 – Türen ausschließlich auf Vertragskanten (architektur-generator §4.14, module-contracts §4.8):
 *  - one door per contract intent ('door' / 'entrance'), one opening per 'open' intent, nothing else;
 *  - the entrance sits at the end of its wall stretch towards the body of the Diele (free Garderobe wall behind it);
 *    interior doors sit at the end of the shared wall towards the unit entrance (reveal design.doorReveal), on GRID_MM;
 *  - clear widths: entrance ≥ design.doorClear.entrance and ≥ law.unitEntryDoor.withElevator with a lift;
 *    interior design.doorClear.interior (mode R: interiorR);
 *  - bath / WC doors open outwards in mode BF and are sliding doors in mode R (law.din18040 bathDoorNotOpeningInwards);
 *  - Phase C Fixer 2: no two leaves sweep the same floor area (G1 „geschlossen“: Diele→Wohnen and Wohnen→Küche
 *    crossed in one corner). A clashing interior door is resolved by flipping its hinge, moving it along the wall
 *    (reveal ≥ design.doorReveal kept), swinging it into the other room, or – last resort – a sliding door.
 */
import { circWaste } from '@/score';
import type { CirculationSpace, DetailedUnit, Door, DoorIntent, Id, Mm, Opening, ProfileView, Rect, Room, Segment, SlotContext, Vec2, Wall } from '@/model';
import { GRID_MM } from '@/model';
import { makeId, mm } from '@/core';
import { sharedSegment } from '@/geom';
import { swingSector, swingsCollide, type SwingSector } from './swing';
import { cmpStr, longestShared, roomForTag, roughDoorWidth, segLen, snapClamp, wallAt, WET_TYPES } from './util';

export interface DoorOptions {
  /** a lift serves the floor ⇒ entrance door ≥ law.unitEntryDoor.withElevator */
  liftPresent?: boolean;
  /** circulation spaces of the floor (entrance door towards ctx.entry.from) */
  circulation?: readonly CirculationSpace[];
  /** RFC 022: entrance window of the slot (LOCAL); the entrance is placed on its overlap with the circulation wall */
  entryWindow?: Segment;
  /** RFC 024 § 4a (Nutzer 06.11.2026: „Man läuft aktuell sehr im Zick-Zack“): stair landings of the floor – at a gallery
   *  the entrance sits at the end of its wall towards the nearest stair (shorter escape route) */
  stairLandings?: readonly Rect[];
}

const CIRC_TYPES: ReadonlySet<Room['type']> = new Set(['DIELE', 'FLUR']);

/** Room depth needed on BOTH sides of a door leaf (swing zone; review round 1: no door onto a 50-mm sliver). */
export const DOOR_BACK_DEPTH: Mm = 900;

type R4 = { x0: Mm; y0: Mm; x1: Mm; y1: Mm };

/**
 * Depth of a room (union of its axis rects) at point t of a wall line, going away from the wall in direction dir:
 * contiguous coverage, so a sliver piece followed by the main piece counts as one deep room.
 */
function depthAt(rs: readonly R4[], h: boolean, line: Mm, t: Mm, dir: 1 | -1): Mm {
  let pos = line;
  for (let guard = 0; guard < 16; guard++) {
    const probe = pos + dir;
    const r = rs.find((q) => (h ? t > q.x0 && t < q.x1 && probe > q.y0 && probe < q.y1 : t > q.y0 && t < q.y1 && probe > q.x0 && probe < q.x1));
    if (!r) break;
    pos = h ? (dir > 0 ? r.y1 : r.y0) : (dir > 0 ? r.x1 : r.x0);
  }
  return Math.abs(pos - line);
}

/**
 * Longest stretch of the walls shared by rooms A and B where BOTH rooms are ≥ depth deep (union of their rects,
 * sampled every 125 mm) – a door leaf needs room on both sides over its whole width (review round 1: no door onto a
 * 50-mm Diele sliver or straight into a landing). null if no such stretch exists.
 */
export function longestBackedShared(as: readonly R4[], bs: readonly R4[], depth: Mm): Segment | null {
  let best: Segment | null = null;
  const step = GRID_MM;
  // RFC 014 (U3a): shared walls of the room pieces on one line are merged first – a door may straddle the joint of two
  // pieces of an L-room (G5: Bad of two rects beside the Flur end; the door centred on one piece stuck into the wall
  // of the next room)
  const lines = new Map<string, { h: boolean; line: Mm; dirA: 1 | -1; iv: [Mm, Mm][] }>();
  for (const a of as) for (const b of bs) {
    const s = sharedSegment(a, b);
    if (!s) continue;
    const h = s.a.y === s.b.y;
    const line = h ? s.a.y : s.a.x;
    const lo = h ? Math.min(s.a.x, s.b.x) : Math.min(s.a.y, s.b.y);
    const hi = h ? Math.max(s.a.x, s.b.x) : Math.max(s.a.y, s.b.y);
    const dirA: 1 | -1 = (h ? a.y0 : a.x0) >= line ? 1 : -1;
    const key = `${h ? 'h' : 'v'}|${line}|${dirA}`;
    const e = lines.get(key) ?? { h, line, dirA, iv: [] };
    e.iv.push([lo, hi]);
    lines.set(key, e);
  }
  for (const key of [...lines.keys()].sort()) {
    const { h, line, dirA, iv } = lines.get(key) as { h: boolean; line: Mm; dirA: 1 | -1; iv: [Mm, Mm][] };
    iv.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const merged: [Mm, Mm][] = [];
    for (const x of iv) {
      const last = merged[merged.length - 1];
      if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
      else merged.push([x[0], x[1]]);
    }
    for (const [lo, hi] of merged) {
      let runLo: Mm | null = null;
      const flush = (end: Mm) => {
        if (runLo === null) return;
        const seg: Segment = h ? { a: { x: runLo, y: line }, b: { x: end, y: line } } : { a: { x: line, y: runLo }, b: { x: line, y: end } };
        if (!best || segLen(seg) > segLen(best) || (segLen(seg) === segLen(best) && (seg.a.x < best.a.x || (seg.a.x === best.a.x && seg.a.y < best.a.y)))) best = seg;
        runLo = null;
      };
      for (let t = lo; t < hi; t += step) {
        const m = Math.min(t + step / 2, (t + hi) / 2);
        const ok = depthAt(as, h, line, m, dirA) >= depth && depthAt(bs, h, line, m, dirA === 1 ? -1 : 1) >= depth;
        if (ok && runLo === null) runLo = t;
        if (!ok) flush(t);
      }
      flush(hi);
    }
  }
  return best;
}

function overlapOnRect(seg: Segment, r: { x0: Mm; y0: Mm; x1: Mm; y1: Mm }): Segment | null {
  if (seg.a.y === seg.b.y) {
    const y = seg.a.y;
    if (y !== r.y0 && y !== r.y1) return null;
    const lo = Math.max(r.x0, Math.min(seg.a.x, seg.b.x));
    const hi = Math.min(r.x1, Math.max(seg.a.x, seg.b.x));
    return hi > lo ? { a: { x: lo, y }, b: { x: hi, y } } : null;
  }
  const x = seg.a.x;
  if (x !== r.x0 && x !== r.x1) return null;
  const lo = Math.max(r.y0, Math.min(seg.a.y, seg.b.y));
  const hi = Math.min(r.y1, Math.max(seg.a.y, seg.b.y));
  return hi > lo ? { a: { x, y: lo }, b: { x, y: hi } } : null;
}

function along(seg: Segment): { lo: Mm; hi: Mm; h: boolean } {
  const h = seg.a.y === seg.b.y;
  return h ? { lo: Math.min(seg.a.x, seg.b.x), hi: Math.max(seg.a.x, seg.b.x), h } : { lo: Math.min(seg.a.y, seg.b.y), hi: Math.max(seg.a.y, seg.b.y), h };
}

function pointOn(seg: Segment, t: Mm): Vec2 {
  return seg.a.y === seg.b.y ? { x: t, y: seg.a.y } : { x: seg.a.x, y: t };
}

/** Door centre on a segment: towards the end nearest `ref` (or centred), keeping reveal + half rough width free. */
/** Free wall for the Garderobe behind the entrance door at the end of the Diele (mm along the Diele). [ANNAHME BKG-H] */
export const GARDEROBE_ZONE_MM = 1250;

/** Flurende: die gemeinsame Wand reicht höchstens so weit davor (mm) – Überstand des Flurs über die Tür, ab dem sie ans Ende rückt */
const FLUR_END_REACH = 400;
const FLUR_END_TOL = 600;
/** Gangende eines Stücks einer mehrteiligen Diele (Regel LG-6c): wie EV-FLUR-STICH (params.stichMax 0,30 m) */
const FLUR_PIECE_TOL = 300;

function doorCentre(seg: Segment, rough: Mm, reveal: Mm, ref: Vec2 | null): { c: Mm; hinge: 'a' | 'b'; tight: boolean } {
  const { lo, hi, h } = along(seg);
  const half = rough / 2;
  const min = lo + reveal + half;
  const max = hi - reveal - half;
  if (max < min) return { c: snapClamp((lo + hi) / 2, lo + half, hi - half), hinge: 'a', tight: true };
  if (!ref) return { c: snapClamp((lo + hi) / 2, min, max), hinge: 'a', tight: false };
  const r = h ? ref.x : ref.y;
  const nearLo = Math.abs(r - lo) <= Math.abs(r - hi);
  const c = nearLo ? snapClamp(Math.ceil(min / GRID_MM) * GRID_MM, min, max) : snapClamp(Math.floor(max / GRID_MM) * GRID_MM, min, max);
  const aIsLo = h ? seg.a.x <= seg.b.x : seg.a.y <= seg.b.y;
  return { c, hinge: nearLo === aIsLo ? 'a' : 'b', tight: false };
}

/** Lichte Breite der schmalen Innentür (Rohbau 0,76 m nach DIN 18100), nur als Ausweg eines Musters aus Plan */
export const NARROW_DOOR_CLEAR_MM = 675;

/** Ende des Wandstücks, das weiter vom Punkt `p` entfernt liegt */
function farEnd(seg: Segment, p: Vec2): Vec2 {
  const da = Math.hypot(seg.a.x - p.x, seg.a.y - p.y);
  const db = Math.hypot(seg.b.x - p.x, seg.b.y - p.y);
  return da >= db ? seg.a : seg.b;
}

function centroid(r: Room): Vec2 {
  let a = 0;
  let x = 0;
  let y = 0;
  for (const q of r.axisRects) {
    const ar = (q.x1 - q.x0) * (q.y1 - q.y0);
    a += ar;
    x += ((q.x0 + q.x1) / 2) * ar;
    y += ((q.y0 + q.y1) / 2) * ar;
  }
  return a > 0 ? { x: Math.round(x / a), y: Math.round(y / a) } : { x: 0, y: 0 };
}

/**
 * Longest stretch of the boundary shared by A and B that no wall between A and B covers (null if the walls cover it
 * all). Without walls between the two rooms this is the longest shared segment (open passage as before).
 */
function openGap(A: Room, B: Room, walls: readonly Wall[]): Segment | null {
  let best: Segment | null = null;
  const sep = walls.filter((w) => w.sides.includes(A.id) && w.sides.includes(B.id));
  for (const a of A.axisRects) for (const b of B.axisRects) {
    const s = sharedSegment(a, b);
    if (!s) continue;
    const h = s.a.y === s.b.y;
    const line = h ? s.a.y : s.a.x;
    const lo0 = h ? Math.min(s.a.x, s.b.x) : Math.min(s.a.y, s.b.y);
    const hi0 = h ? Math.max(s.a.x, s.b.x) : Math.max(s.a.y, s.b.y);
    const covered = sep
      .filter((w) => (w.a.y === w.b.y) === h && (h ? w.a.y : w.a.x) === line)
      .map((w) => (h ? [Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x)] : [Math.min(w.a.y, w.b.y), Math.max(w.a.y, w.b.y)]) as [Mm, Mm])
      .sort((x, y) => x[0] - y[0]);
    let cur = lo0;
    const gaps: [Mm, Mm][] = [];
    for (const [c0, c1] of covered) {
      if (c1 <= cur || c0 >= hi0) continue;
      if (c0 > cur) gaps.push([cur, c0]);
      cur = Math.max(cur, c1);
    }
    if (cur < hi0) gaps.push([cur, hi0]);
    for (const [g0, g1] of gaps) {
      const g: Segment = h ? { a: { x: g0, y: line }, b: { x: g1, y: line } } : { a: { x: line, y: g0 }, b: { x: line, y: g1 } };
      if (!best || segLen(g) > segLen(best)) best = g;
    }
  }
  return best;
}

/** Overlap of a wall segment with a collinear window segment, if it holds a door of `min` rough width. */
function clipToWindow(seg: Segment, win: Segment, min: Mm): Segment | null {
  const horiz = seg.a.y === seg.b.y;
  if (horiz ? win.a.y !== win.b.y || win.a.y !== seg.a.y : win.a.x !== win.b.x || win.a.x !== seg.a.x) return null;
  const k = (p: Vec2) => (horiz ? p.x : p.y);
  const lo = Math.max(Math.min(k(seg.a), k(seg.b)), Math.min(k(win.a), k(win.b)));
  const hi = Math.min(Math.max(k(seg.a), k(seg.b)), Math.max(k(win.a), k(win.b)));
  if (hi - lo < min) return null;
  return horiz ? { a: { x: lo, y: seg.a.y }, b: { x: hi, y: seg.a.y } } : { a: { x: seg.a.x, y: lo }, b: { x: seg.a.x, y: hi } };
}

/** Doors and openings of one unit (LOCAL). `u.rooms`, `u.freisitz`, `u.windows` must be set. */
export function placeDoors(
  u: DetailedUnit, walls: readonly Wall[], intents: readonly DoorIntent[], ctx: SlotContext, P: ProfileView, opts: DoorOptions = {},
): { doors: Door[]; openings: Opening[] } {
  const dc = P.get('design.doorClear');
  const reveal = mm(P.tryGet('design.doorReveal') ?? 0.1);
  const interiorClear = mm(u.mode === 'R' ? dc.interiorR : dc.interior);
  const withLift = opts.liftPresent ? mm(P.tryGet('law.unitEntryDoor.withElevator') ?? dc.entrance) : 0;
  const entranceClear = Math.max(mm(dc.entrance), withLift);
  const doors: Door[] = [];
  const openings: Opening[] = [];
  const sortedIntents = [...intents].sort((a, b) => {
    const rank = (k: DoorIntent['kind']) => (k === 'entrance' ? 0 : k === 'door' ? 1 : k === 'open' ? 2 : 3);
    return rank(a.kind) - rank(b.kind) || cmpStr(a.a, b.a) || cmpStr(String(a.b), String(b.b));
  });

  // ---- entrance
  let entryPoint: Vec2 | null = null;
  let garderobe: { roomId: Id; horiz: boolean; from: Mm; to: Mm; away: Mm } | null = null;
  for (const it of sortedIntents) {
    if (it.kind !== 'entrance') continue;
    const tag = it.a === 'EXT' || it.a === 'ext' ? String(it.b) : it.a;
    const room = roomForTag(u.rooms, tag);
    if (!room) continue;
    const fromId = ctx.entry.from;
    const circ = (opts.circulation ?? []).filter((c) => c.id === fromId);
    const pool = circ.length ? circ : (opts.circulation ?? []);
    let seg: Segment | null = null;
    // 1. boundary to the circulation space the slot is entered from
    const deep = room.axisRects.filter((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) >= DOOR_BACK_DEPTH);
    for (const c of pool) {
      const s = longestShared(deep.length ? deep : room.axisRects, [c.rect], sharedSegment) ?? longestShared(room.axisRects, [c.rect], sharedSegment);
      if (s && (!seg || segLen(s) > segLen(seg))) seg = s;
    }
    // 2. any core / gallery wall of this unit touching the room
    if (!seg) {
      for (const w of walls) {
        if ((w.kind !== 'core' && w.kind !== 'gallery') || !w.sides.includes(u.id)) continue;
        for (const r of room.axisRects) {
          const s = overlapOnRect({ a: w.a, b: w.b }, r);
          if (s && (!seg || segLen(s) > segLen(seg))) seg = s;
        }
      }
    }
    if (!seg) continue;
    const rough = roughDoorWidth(entranceClear);
    if (opts.entryWindow) seg = clipToWindow(seg, opts.entryWindow, rough) ?? seg;
    // Garderobenwand (Nutzer 04.11.2026: „Eingangstür an den äußeren Rand des Treppenhauses schieben, Türlage am Zimmer
    // auf die andere Seite spiegeln, damit Platz für eine Garderobe an der Wohnungstrennwand im Eingangsbereich ist“):
    // the entrance sits at the end of its wall stretch towards the body of the Diele, so the stub behind it stays a free
    // wall; the interior doors follow the entrance point (doorCentre ref below) and move away from that wall as well
    // RFC 024 § 4a: at a Laubengang the end towards the nearest stair (the Garderobe stays behind the door on the other side)
    const segMid = pointOn(seg, (along(seg).lo + along(seg).hi) / 2);
    const onGallery = pool.some((c) => c.kind === 'GALLERY');
    const stairRef = onGallery && opts.stairLandings?.length
      ? [...opts.stairLandings].map((r) => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 })).sort((p, q) => (Math.abs(p.x - segMid.x) + Math.abs(p.y - segMid.y)) - (Math.abs(q.x - segMid.x) + Math.abs(q.y - segMid.y)))[0]
      : undefined;
    const { c, hinge } = doorCentre(seg, rough, reveal, stairRef ?? centroid(room));
    const center = pointOn(seg, c);
    const other = circ[0]?.id ?? pool[0]?.id ?? fromId;
    const wall = wallAt(center, walls, [u.id, null]) ?? wallAt(center, walls);
    doors.push({
      id: makeId('door', u.id, 'entrance'),
      wallId: wall?.id ?? '',
      between: [room.id, other],
      center,
      clearWidth: entranceClear,
      roughWidth: rough,
      hinge,
      swing: 'in',
      swingInto: room.id,
      kind: 'entrance',
      accessEdge: { a: 'ext', b: tag },
    });
    entryPoint = center;
    // Garderobe zone: the end of the Diele behind the entrance (away from the body of the Diele), GARDEROBE_ZONE_MM long
    const bb = room.axisRects.reduce((a, q) => ({ x0: Math.min(a.x0, q.x0), y0: Math.min(a.y0, q.y0), x1: Math.max(a.x1, q.x1), y1: Math.max(a.y1, q.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    const cen = centroid(room);
    const horizD = bb.x1 - bb.x0 >= bb.y1 - bb.y0;
    const e = horizD ? center.x : center.y;
    const m = horizD ? cen.x : cen.y;
    const [lo, hi] = horizD ? [bb.x0, bb.x1] : [bb.y0, bb.y1];
    garderobe = { roomId: room.id, horiz: horizD, from: e > m ? hi - GARDEROBE_ZONE_MM : lo, to: e > m ? hi : lo + GARDEROBE_ZONE_MM, away: e > m ? lo : hi };
    break;
  }
  const circRoom = u.rooms.find((r) => CIRC_TYPES.has(r.type));
  const ref = entryPoint ?? (circRoom ? centroid(circRoom) : null);
  // swing sectors of the doors placed so far (Fixer 2: pairwise swing check)
  const rectsOf = new Map<Id, readonly Room['axisRects'][number][]>(u.rooms.map((r) => [r.id, r.axisRects]));
  const wallById = new Map(walls.map((w) => [w.id, w]));
  const sectors: SwingSector[] = [];
  /** Wandstück und Rohbaubreite je Innentür (Nachlauf Flurende) */
  const doorSeg = new Map<Id, { seg: Segment; rough: Mm }>();
  const addSector = (d: Door) => {
    const sec = swingSector(d, wallById.get(d.wallId), rectsOf.get(d.swingInto));
    if (sec) sectors.push(sec);
  };
  for (const d of doors) addSector(d);

  // ---- doors and openings between rooms
  for (const it of sortedIntents) {
    if (it.kind === 'entrance' || it.kind === 'adjShaft' || it.b === 'SHAFT' || it.b === 'EXT') continue;
    const A = roomForTag(u.rooms, it.a);
    const B = roomForTag(u.rooms, String(it.b));
    if (it.kind === 'door' && (!A || !B)) {
      // Freisitz door (room ↔ 'f')
      const room = A ?? B;
      if (!room) continue;
      const fs = u.freisitz.find((f) => f.attachedRoomId === room.id);
      if (!fs) continue;
      const french = u.windows.find((w) => w.roomId === room.id && w.isFrenchDoor);
      const center = french ? { ...french.center } : { x: Math.round((fs.rect.x0 + fs.rect.x1) / 2), y: Math.round((fs.rect.y0 + fs.rect.y1) / 2) };
      const fd: Door = {
        id: makeId('door', u.id, it.a, String(it.b)),
        wallId: french?.wallId ?? '',
        between: [room.id, fs.id],
        center,
        clearWidth: interiorClear,
        roughWidth: french ? french.roughWidth : roughDoorWidth(interiorClear),
        hinge: 'a',
        swing: 'in',
        swingInto: room.id,
        kind: 'freisitz',
        accessEdge: { a: it.a, b: String(it.b) },
      };
      doors.push(fd);
      addSector(fd);
      continue;
    }
    if (!A || !B || A.id === B.id) continue;
    const rough0 = roughDoorWidth(interiorClear);
    // doors: only on wall stretches with room depth on both sides; fallback (should not happen after the zone search
    // checks) the longest shared wall
    const backed = it.kind === 'open' ? null : longestBackedShared(A.axisRects, B.axisRects, DOOR_BACK_DEPTH);
    let seg = backed && segLen(backed) >= rough0 ? backed : longestShared(A.axisRects, B.axisRects, sharedSegment);
    if (backed && segLen(backed) < rough0) {
      // backed stretch narrower than the leaf: centre the door on it inside the shared wall that contains it
      const h = backed.a.y === backed.b.y;
      const mid = h ? (backed.a.x + backed.b.x) / 2 : (backed.a.y + backed.b.y) / 2;
      const line = h ? backed.a.y : backed.a.x;
      for (const a of A.axisRects) for (const b of B.axisRects) {
        const c = sharedSegment(a, b);
        if (!c || (c.a.y === c.b.y) !== h || (h ? c.a.y : c.a.x) !== line) continue;
        const { lo, hi } = along(c);
        if (mid < lo || mid > hi) continue;
        const want = rough0 + 2 * reveal;
        const l = Math.max(lo, Math.min(mid - want / 2, hi - want));
        const r = Math.min(hi, l + want);
        seg = h ? { a: { x: l, y: line }, b: { x: r, y: line } } : { a: { x: line, y: l }, b: { x: line, y: r } };
      }
    }
    if (!seg) continue;
    if (it.kind === 'open') {
      // separable kitchen bay (D4, walls.ts): the opening is the stretch of the shared boundary without a wall
      const gap = openGap(A, B, walls);
      if (gap) seg = gap;
      openings.push({
        id: makeId('open', u.id, it.a, String(it.b)),
        wallId: null,
        between: [A.id, B.id],
        seg,
        width: segLen(seg),
        accessEdge: { a: it.a, b: String(it.b) },
      });
      continue;
    }
    // Muster aus Plan, Ausweg (Dok. 131 §3a): schmale Tür nur, wenn die Regeltür auf dem Wandstück keinen Platz hat
    const narrow = it.width === 'schmal' && u.mode === 'standard' && segLen(seg) < roughDoorWidth(interiorClear) + 2 * reveal;
    const clear = narrow ? NARROW_DOOR_CLEAR_MM : interiorClear;
    const rough = roughDoorWidth(clear);
    // Fixer round 2 (D4): the second door of a closed kitchen goes to the corner of its first door – two doors on the
    // two long walls left no wall for the kitchen run (G1 „geschlossen“, B-07)
    const kitchen = [A, B].find((r) => r.type === 'KUECHE');
    const kDoor = kitchen ? doors.find((d) => d.kind === 'interior' && d.between.includes(kitchen.id)) : undefined;
    // Muster aus Plan (Dok. 131 Ebene 4): gemerkte Lage zum Eingang statt der Heuristik
    const posRef = it.pos === 'mitte' ? null : it.pos === 'fernEingang' && entryPoint ? farEnd(seg, entryPoint) : it.pos === 'nahEingang' && entryPoint ? entryPoint : undefined;
    let { c, hinge } = doorCentre(seg, rough, reveal, posRef !== undefined ? posRef : kDoor ? kDoor.center : ref);
    let center = pointOn(seg, c);
    const segOfDoor = seg;
    // keep the Garderobe wall free: a door of the Diele landing in the zone behind the entrance moves to the other end
    const g = garderobe;
    if (g && posRef === undefined && (A.id === g.roomId || B.id === g.roomId)) {
      const v = g.horiz ? center.x : center.y;
      if (v >= Math.min(g.from, g.to) && v <= Math.max(g.from, g.to)) {
        const alt = doorCentre(seg, rough, reveal, g.horiz ? { x: g.away, y: center.y } : { x: center.x, y: g.away });
        c = alt.c;
        hinge = alt.hinge;
        center = pointOn(seg, c);
      }
    }
    const wall = wallAt(center, walls, [A.id, B.id]);
    // leaf sweeps the non-circulation room; wet rooms: outwards (BF) or sliding (R)
    const circA = CIRC_TYPES.has(A.type);
    const circB = CIRC_TYPES.has(B.type);
    const inner = circA && !circB ? B : circB && !circA ? A : B;
    const outer = inner === A ? B : A;
    let swing: Door['swing'] = 'in';
    let swingInto: Id = inner.id;
    const wetFixed = WET_TYPES.has(inner.type) && u.mode !== 'standard';
    if (wetFixed) {
      swing = u.mode === 'R' ? 'sliding' : 'out';
      swingInto = outer.id;
    }
    const base: Door = {
      id: makeId('door', u.id, it.a, String(it.b)),
      wallId: wall?.id ?? '',
      between: [A.id, B.id],
      center,
      clearWidth: clear,
      roughWidth: rough,
      hinge,
      swing,
      swingInto,
      kind: 'interior',
      accessEdge: { a: it.a, b: String(it.b) },
    };
    const d = resolveSwing(base, seg, c, rough, reveal, wetFixed ? null : (swingInto === A.id ? B.id : A.id), walls, [A.id, B.id], sectors, wallById, rectsOf);
    doors.push(d);
    // gemerkte Lage (Muster aus Plan): bleibt, auch beim Nachlauf Flurende
    if (posRef === undefined) doorSeg.set(d.id, { seg: segOfDoor, rough });
    addSector(d);
  }
  // Nutzer 14.11.2026 (EV-FLUR-STICH): Innentüren rücken zum Eingang hin. Läuft ein Flur (oder eine langgestreckte Diele) danach
  // mehr als FLUR_END_TOL über die letzte Tür bzw. Öffnung hinaus und reicht die Wand eines angrenzenden Raums bis ans Flurende, rückt
  // dessen Tür an das Ende – der Generator hatte den Flur mit der Tür am Ende angenommen. Konforme Pläne bleiben unverändert.
  // nur, wo der Bericht einen toten Flurrest messen würde (dieselbe Messung wie EV-FLUR-STICH, score/circWaste)
  const deadEnd = (ds: readonly Door[]): number =>
    circWaste({ rooms: u.rooms, doors: ds, openings, windows: u.windows ?? [], probes: u.probes ?? [], entranceDoorId: ds.find((d) => d.kind === 'entrance')?.id ?? '' } as Parameters<typeof circWaste>[0], walls).deadEndM2;
  let dead = ref ? deadEnd(doors) : 0;
  if (ref && dead > 0.01) {
    const bbOf = (r: Room) => r.axisRects.reduce((q, x) => ({ x0: Math.min(q.x0, x.x0), y0: Math.min(q.y0, x.y0), x1: Math.max(q.x1, x.x1), y1: Math.max(q.y1, x.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    // Regel LG-6c (Prüfung 15.11.2026, Laubengang-Ecke 87°): auch das langgestreckte Stück einer mehrteiligen Diele (L-Diele um den
    // Kern: Eingangsstück an der Galerie, Gang zu den Zimmern) – ihr Gangende lief 0,55 m über die letzte Tür hinaus, die Variante
    // fiel (EV-FLUR-STICH) und mit ihr die verankerte Ecke auf die freie Suche
    const pieces = u.rooms.flatMap((F) => (F.type === 'DIELE' && F.axisRects.length > 1 ? F.axisRects.map((r) => ({ F, bb: r, piece: true })) : [{ F, bb: bbOf(F), piece: false }]));
    for (const { F, bb, piece } of pieces) {
      const h = bb.x1 - bb.x0 >= bb.y1 - bb.y0;
      const long = h ? bb.x1 - bb.x0 : bb.y1 - bb.y0;
      const short = h ? bb.y1 - bb.y0 : bb.x1 - bb.x0;
      if (!(F.type === 'FLUR' || (F.type === 'DIELE' && (F.axisRects.length === 1 || piece) && long >= 2 * short))) continue;
      const [f0, f1] = h ? [bb.x0, bb.x1] : [bb.y0, bb.y1];
      const r0 = h ? ref.x : ref.y;
      const hiEnd = Math.abs(r0 - f0) <= Math.abs(r0 - f1);
      const pos = (p: Vec2) => (h ? p.x : p.y);
      let far = hiEnd ? -Infinity : Infinity;
      const mine = doors.filter((d) => d.between.includes(F.id));
      for (const d of mine) far = hiEnd ? Math.max(far, pos(d.center) + d.roughWidth / 2) : Math.min(far, pos(d.center) - d.roughWidth / 2);
      for (const o of openings) if (o.between.includes(F.id)) far = hiEnd ? Math.max(far, pos(o.seg.a), pos(o.seg.b)) : Math.min(far, pos(o.seg.a), pos(o.seg.b));
      if (!Number.isFinite(far)) continue;
      const over = hiEnd ? f1 - far : far - f0;
      // Stück einer mehrteiligen Diele: die Schwelle des Berichts (EV-FLUR-STICH, 0,30 m über die letzte Tür)
      if (over <= (piece ? FLUR_PIECE_TOL : FLUR_END_TOL)) continue;
      // Kandidat: Tür, deren Wandstück bis ans Flurende reicht (die weiteste zuerst)
      const cands = mine.filter((d) => d.kind === 'interior' && doorSeg.has(d.id)).filter((d) => {
        const { lo, hi } = along((doorSeg.get(d.id) as { seg: Segment }).seg);
        return hiEnd ? Math.abs(hi - f1) <= FLUR_END_REACH : Math.abs(lo - f0) <= FLUR_END_REACH;
      });
      const d0 = cands[0];
      if (!d0) continue;
      const { seg: sg, rough: rg } = doorSeg.get(d0.id) as { seg: Segment; rough: Mm };
      const farRef = h ? { x: hiEnd ? f1 + 1e6 : f0 - 1e6, y: 0 } : { x: 0, y: hiEnd ? f1 + 1e6 : f0 - 1e6 };
      const alt = doorCentre(sg, rg, reveal, farRef);
      const center = pointOn(sg, alt.c);
      const wall = wallAt(center, walls, d0.between);
      const i = doors.indexOf(d0);
      const prev = doors[i] as Door;
      // Nutzer 14.11.2026: die verschobene Tür darf keinen anderen Aufschlag schneiden (sonst anderer Anschlag oder bleiben)
      const others = doors.filter((x) => x !== d0).map((x) => swingSector(x, wallById.get(x.wallId), rectsOf.get(x.swingInto))).filter((x): x is SwingSector => !!x);
      const free = (d: Door) => { const sec = swingSector(d, wallById.get(d.wallId), rectsOf.get(d.swingInto)); return !sec || !others.some((q) => swingsCollide(sec, q)); };
      let moved: Door = { ...d0, center, hinge: alt.hinge, wallId: wall?.id ?? d0.wallId };
      if (!free(moved)) moved = { ...moved, hinge: moved.hinge === 'a' ? 'b' : 'a' };
      if (!free(moved)) continue;
      doors[i] = moved;
      const after = deadEnd(doors);
      if (after < dead - 1e-6) dead = after;
      else doors[i] = prev;
    }
  }
  return { doors, openings };
}

/**
 * Phase C Fixer 2: the first door variant whose swing sector clashes with no sector placed so far. Order: as placed,
 * flipped hinge; the other grid positions along the wall stretch (nearest first, reveal kept), each with both
 * hinges; swinging into the other room (`otherRoom`, null = fixed by the mode); finally a sliding door. Deterministic.
 */
function resolveSwing(
  base: Door, seg: Segment, c0: Mm, rough: Mm, reveal: Mm, otherRoom: Id | null, walls: readonly Wall[], between: [Id, Id],
  sectors: readonly SwingSector[], wallById: ReadonlyMap<Id, Wall>, rectsOf: ReadonlyMap<Id, readonly Room['axisRects'][number][]>,
): Door {
  const clashes = (d: Door) => {
    const sec = swingSector(d, wallById.get(d.wallId), rectsOf.get(d.swingInto));
    return !!sec && sectors.some((q) => swingsCollide(sec, q));
  };
  if (base.swing === 'sliding' || !clashes(base)) return base;
  const flip = (h: Door['hinge']): Door['hinge'] => (h === 'a' ? 'b' : 'a');
  const at = (t: Mm, hinge: Door['hinge'], swingInto: Id): Door => {
    const center = pointOn(seg, t);
    const wall = wallAt(center, walls, between);
    return { ...base, center, wallId: wall?.id ?? '', hinge, swingInto };
  };
  const { lo, hi } = along(seg);
  const half = rough / 2;
  const min = lo + reveal + half;
  const max = hi - reveal - half;
  const positions: Mm[] = [];
  if (max >= min) {
    for (let t = Math.ceil(min / GRID_MM) * GRID_MM; t <= max; t += GRID_MM) if (t !== c0) positions.push(t);
    positions.sort((a, b) => Math.abs(a - c0) - Math.abs(b - c0) || a - b);
  }
  const tries: Door[] = [at(c0, flip(base.hinge), base.swingInto)];
  for (const t of positions) tries.push(at(t, base.hinge, base.swingInto), at(t, flip(base.hinge), base.swingInto));
  if (otherRoom) for (const t of [c0, ...positions]) tries.push(at(t, base.hinge, otherRoom), at(t, flip(base.hinge), otherRoom));
  for (const d of tries) if (!clashes(d)) return d;
  return slidingDoor(base, wallById.get(base.wallId));
}

/**
 * Schiebetür aus einer Tür: das Blatt läuft zu dem Wandende, an dem es in der Wand bleibt (Nutzer 26.11.2026: an der Badtür neben der
 * Außenwand lief es sonst durch die Außenwand in den Flur). Die Zeichnung legt das geöffnete Blatt um eine Türbreite zur Seite des
 * Anschlags (hinge 'a' → Wandende a).
 */
export function slidingDoor(d: Door, w: Wall | undefined): Door {
  if (!w) return { ...d, swing: 'sliding' };
  const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const t = len > 0 ? ((d.center.x - w.a.x) * (w.b.x - w.a.x) + (d.center.y - w.a.y) * (w.b.y - w.a.y)) / len : 0;
  // Überstand des geparkten Blatts über das Wandende; passt keine Seite ganz, die mit dem kleineren Überstand
  const over = (h: Door['hinge']): number => Math.max(0, h === 'a' ? 1.5 * d.clearWidth - t : t + 1.5 * d.clearWidth - len);
  const other: Door['hinge'] = d.hinge === 'a' ? 'b' : 'a';
  return { ...d, swing: 'sliding', hinge: over(other) + 1 < over(d.hinge) ? other : d.hinge };
}
