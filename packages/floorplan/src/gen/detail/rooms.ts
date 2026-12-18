/**
 * S15 – Netto-Polygone und WoFlV (architektur-generator §4.14). Each room rect is inset on every side by half the
 * thickness of the wall lying on that side (outer walls do not lie on room sides: rooms end at their inner face);
 * the net polygon is the union of the inset rects. WoFlV factor from law.woflv (clear height ≥ heightFull ⇒ 1,0,
 * ≥ heightHalf ⇒ 0,5, else 0).
 * TODO(architektur-generator §4.14): exact per-segment inset where one room side meets walls of different thickness
 * (currently the thickest wall on the side is used – conservative by a few cm²).
 */
import type { FacadeEdge, Id, Mm, ProfileView, Rect, Room, RoomRect, RoomType, Wall } from '@/model';
import { m2, makeId, mm } from '@/core';
import { minSide, polygonArea, rectsToPolygons, rectsUnionArea, rectToPolygon } from '@/geom';
import { facadeContacts, wallThicknesses } from './util';

/** Outer walls lie outside the rooms (facade line = inner face) – except the loggia walls (RFC 017), which run on the
 *  room side between a room and its loggia leaf and inset both like any wall. */
function insetsRoom(w: Wall): boolean {
  return w.kind !== 'outer' || w.id.startsWith('wall:outer:loggia');
}

export const ROOM_LABEL_DE: Readonly<Record<RoomType, string>> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', KOCHNISCHE: 'Kochnische',
  SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer', SCHALTZIMMER: 'Schaltzimmer', DIELE: 'Diele', FLUR: 'Flur', BAD: 'Bad',
  WC: 'WC', ABSTELL: 'Abstellraum', FREISITZ: 'Freisitz', SCHACHT: 'Schacht',
};

/** German label of a (possibly merged) room, e.g. KUECHE + e ⇒ "Kochen/Essen". */
export function roomLabel(type: RoomType, mergedTags: readonly string[]): string {
  const has = (t: string) => mergedTags.includes(t);
  if (type === 'KUECHE' && has('e') && has('w')) return 'Wohnen/Kochen/Essen';
  if (type === 'WOHNEN' && (has('k') || has('e'))) return has('k') ? 'Wohnen/Kochen/Essen' : 'Wohnen/Essen';
  if (type === 'KUECHE' && has('e')) return 'Kochen/Essen';
  return ROOM_LABEL_DE[type];
}

export interface NetRoomOptions {
  /** unit id used for room ids (makeId('room', unitId, tag)); default 'unit' */
  unitId?: Id;
  /** facade edges for facadeLength / facadeIds; default none */
  facades?: readonly FacadeEdge[];
  /** clear room height in mm for the WoFlV factor; default: full height */
  clearHeight?: Mm;
}

function halfWallOnSide(r: Rect, side: 'S' | 'N' | 'W' | 'E', walls: readonly Wall[]): Mm {
  let best = 0;
  for (const w of walls) {
    if (!insetsRoom(w)) continue;
    if (w.a.y === w.b.y) {
      if (side !== 'S' && side !== 'N') continue;
      const y = side === 'S' ? r.y0 : r.y1;
      if (w.a.y !== y) continue;
      const ov = Math.min(r.x1, Math.max(w.a.x, w.b.x)) - Math.max(r.x0, Math.min(w.a.x, w.b.x));
      if (ov > 0) best = Math.max(best, w.thickness);
    } else {
      if (side !== 'W' && side !== 'E') continue;
      const x = side === 'W' ? r.x0 : r.x1;
      if (w.a.x !== x) continue;
      const ov = Math.min(r.y1, Math.max(w.a.y, w.b.y)) - Math.max(r.y0, Math.min(w.a.y, w.b.y));
      if (ov > 0) best = Math.max(best, w.thickness);
    }
  }
  // half thickness rounded up to whole mm (integer geometry)
  return Math.ceil(best / 2);
}

/** Inset of one axis rect by the half wall thickness on each side (never below 1 mm). */
export function netRect(r: Rect, walls: readonly Wall[]): Rect {
  const s = halfWallOnSide(r, 'S', walls);
  const n = halfWallOnSide(r, 'N', walls);
  const w = halfWallOnSide(r, 'W', walls);
  const e = halfWallOnSide(r, 'E', walls);
  const x0 = r.x0 + w;
  const x1 = Math.max(x0 + 1, r.x1 - e);
  const y0 = r.y0 + s;
  const y1 = Math.max(y0 + 1, r.y1 - n);
  return { x0, y0, x1, y1 };
}

/**
 * Inscribed (clear) width of a rectilinear room given as a union of rects: the largest w such that an axis-aligned
 * rectangle with both sides ≥ w fits inside the union (model.ts Room.minWidth "inscribed width for rectilinear").
 * Exact over the coordinate grid of the rects (prefix sums over covered cells).
 */
export function inscribedWidth(rects: readonly Rect[]): Mm {
  if (rects.length === 0) return 0;
  if (rects.length === 1) return minSide(rects[0] as Rect);
  const xs = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  // prefix sum of covered cells
  const ps: number[][] = Array.from({ length: nx + 1 }, () => new Array<number>(ny + 1).fill(0));
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const cx = (xs[i]! + xs[i + 1]!) / 2;
      const cy = (ys[j]! + ys[j + 1]!) / 2;
      const cov = rects.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1) ? 1 : 0;
      ps[i + 1]![j + 1] = cov + ps[i]![j + 1]! + ps[i + 1]![j]! - ps[i]![j]!;
    }
  }
  const full = (i0: number, i1: number, j0: number, j1: number): boolean =>
    ps[i1]![j1]! - ps[i0]![j1]! - ps[i1]![j0]! + ps[i0]![j0]! === (i1 - i0) * (j1 - j0);
  let best = 0;
  for (let i0 = 0; i0 < nx; i0++) {
    for (let i1 = i0 + 1; i1 <= nx; i1++) {
      const w = xs[i1]! - xs[i0]!;
      if (w <= best) continue;
      for (let j0 = 0; j0 < ny; j0++) {
        for (let j1 = j0 + 1; j1 <= ny; j1++) {
          if (!full(i0, i1, j0, j1)) break;
          const h = ys[j1]! - ys[j0]!;
          best = Math.max(best, Math.min(w, h));
        }
      }
    }
  }
  return best;
}

/**
 * Cap of a wall end (mm): half the thickness of a perpendicular wall the end meets (corner, T-joint), else 0. Gebaut
 * füllt die Wand den Eckwürfel bis zur Außenfläche der anderen Wand – ohne den Überstand bliebe an einer Außenecke
 * (z. B. Badecke neben einer offenen Nische) ein Eckquadrat in der Nettofläche eines Raums, der die Ecke nur über
 * Eck berührt, und ein wandbündiger Einbau ragte dort in die Wand (MOEBEL-STELLFLAECHE).
 */
function endCap(w: Wall, p: { x: number; y: number }, walls: readonly Wall[]): number {
  const horiz = w.a.y === w.b.y;
  let cap = 0;
  for (const o of walls) {
    if (o === w || !insetsRoom(o) || o.thickness <= 0) continue;
    const oh = o.a.y === o.b.y;
    if (oh === horiz) continue; // collinear continuation: no cap
    const on = oh
      ? Math.abs(p.y - o.a.y) <= 1 && p.x >= Math.min(o.a.x, o.b.x) - 1 && p.x <= Math.max(o.a.x, o.b.x) + 1
      : Math.abs(p.x - o.a.x) <= 1 && p.y >= Math.min(o.a.y, o.b.y) - 1 && p.y <= Math.max(o.a.y, o.b.y) + 1;
    if (on) cap = Math.max(cap, Math.ceil(o.thickness / 2));
  }
  return cap;
}

/**
 * Body of a (non-outer) wall: its axis segment widened by half the thickness to both sides, its ends extended into the
 * corner cube where they meet a perpendicular wall (endCap).
 */
function wallBody(w: Wall, walls: readonly Wall[] = []): Rect {
  const h = Math.ceil(w.thickness / 2);
  const lo = w.a.x + w.a.y <= w.b.x + w.b.y ? w.a : w.b;
  const hi = lo === w.a ? w.b : w.a;
  const c0 = endCap(w, lo, walls);
  const c1 = endCap(w, hi, walls);
  const x0 = Math.min(w.a.x, w.b.x);
  const x1 = Math.max(w.a.x, w.b.x);
  const y0 = Math.min(w.a.y, w.b.y);
  const y1 = Math.max(w.a.y, w.b.y);
  return w.a.y === w.b.y ? { x0: x0 - c0, y0: y0 - h, x1: x1 + c1, y1: y1 + h } : { x0: x0 - h, y0: y0 - c0, x1: x1 + h, y1: y1 + c1 };
}

/**
 * Net region of a room: union of its axis rects minus the bodies of all walls (outer walls are not on room sides:
 * rooms end at their inner face). Exact per wall segment – a side that meets walls of different thickness (e.g. a
 * shaft wall over part of it) is only inset where that wall runs. Returns maximal row rects of the region.
 */
export function netRegion(axisRects: readonly Rect[], walls: readonly Wall[]): Rect[] {
  if (axisRects.length === 0) return [];
  const bb = axisRects.reduce((a, r) => ({ x0: Math.min(a.x0, r.x0), y0: Math.min(a.y0, r.y0), x1: Math.max(a.x1, r.x1), y1: Math.max(a.y1, r.y1) }), { ...axisRects[0]! });
  const bodies: Rect[] = [];
  // walls near the room (a cap reaches at most half a wall beyond the axis segment)
  const M = 400;
  const near = walls.filter((w) => insetsRoom(w)
    && Math.max(w.a.x, w.b.x) >= bb.x0 - M && Math.min(w.a.x, w.b.x) <= bb.x1 + M
    && Math.max(w.a.y, w.b.y) >= bb.y0 - M && Math.min(w.a.y, w.b.y) <= bb.y1 + M);
  for (const w of near) {
    const b = wallBody(w, near);
    if (b.x1 <= bb.x0 || b.x0 >= bb.x1 || b.y1 <= bb.y0 || b.y0 >= bb.y1) continue;
    bodies.push({ x0: Math.max(b.x0, bb.x0), y0: Math.max(b.y0, bb.y0), x1: Math.min(b.x1, bb.x1), y1: Math.min(b.y1, bb.y1) });
  }
  const xs = [...new Set([...axisRects, ...bodies].flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const ys = [...new Set([...axisRects, ...bodies].flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const inside = (rs: readonly Rect[], cx: number, cy: number) => rs.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1);
  const out: Rect[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const cy = (ys[j]! + ys[j + 1]!) / 2;
    let start: number | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i]! + xs[i + 1]!) / 2;
      const cov = inside(axisRects, cx, cy) && !inside(bodies, cx, cy);
      if (cov && start === null) start = xs[i]!;
      if (!cov && start !== null) {
        out.push({ x0: start, y0: ys[j]!, x1: xs[i]!, y1: ys[j + 1]! });
        start = null;
      }
    }
    if (start !== null) out.push({ x0: start, y0: ys[j]!, x1: xs[xs.length - 1]!, y1: ys[j + 1]! });
  }
  // merge vertically identical row rects
  const merged: Rect[] = [];
  for (const r of out) {
    const m = merged.find((q) => q.x0 === r.x0 && q.x1 === r.x1 && q.y1 === r.y0);
    if (m) m.y1 = r.y1;
    else merged.push({ ...r });
  }
  return merged;
}

/** Net rooms (LOCAL): polygons at the inner face of walls, net area, WoFlV area, facade contact. */
export function netRooms(placed: RoomRect[], walls: readonly Wall[], P: ProfileView, opts: NetRoomOptions = {}): Room[] {
  const unitId = opts.unitId ?? 'unit';
  const T = wallThicknesses(P);
  const woflv = P.get('law.woflv');
  const clear = opts.clearHeight ?? Number.POSITIVE_INFINITY;
  const factor = clear >= mm(woflv.heightFull) ? 1 : clear >= mm(woflv.heightHalf) ? 0.5 : 0;
  const facades = opts.facades ?? [];
  return placed.map((rr) => {
    const spec = P.room(rr.type);
    const axisRects = rr.rects.map((r) => ({ ...r }));
    const region = netRegion(axisRects, walls);
    const nets = region.length ? region : axisRects.map((r) => netRect(r, walls));
    const comps = rectsToPolygons(nets);
    // main component = largest area (a wall may cut off a sliver)
    const polygonNet = [...comps].sort((a, b) => polygonArea(b) - polygonArea(a))[0] ?? rectToPolygon(nets[0] ?? axisRects[0] ?? { x0: 0, y0: 0, x1: 1, y1: 1 });
    const areaMm2 = rectsUnionArea(nets);
    const areaNet = m2(areaMm2);
    const isShaft = rr.type === 'SCHACHT';
    const facadeIds = new Set<Id>();
    let facadeLength = 0;
    for (const r of axisRects) {
      for (const c of facadeContacts(r, facades, T.outer)) {
        facadeIds.add(c.facade.id);
        facadeLength += c.hi - c.lo;
      }
    }
    const mergedTags = rr.mergedTags ? [...rr.mergedTags] : rr.tag.includes('+') ? rr.tag.split('+') : [rr.tag];
    const room: Room = {
      id: makeId('room', unitId, rr.tag),
      unitId,
      tag: rr.tag,
      type: rr.type,
      mergedTags,
      axisRects,
      polygonNet,
      areaNet,
      areaWoFlV: isShaft ? 0 : m2(areaMm2 * factor),
      minWidth: inscribedWidth(nets),
      habitable: spec.habitable === true,
      zone: spec.zone,
      facadeLength,
      facadeIds: [...facadeIds].sort(),
      label_de: roomLabel(rr.type, mergedTags),
      ...(rr.minAreaM2 !== undefined ? { minAreaM2: rr.minAreaM2 } : {}),
    };
    return room;
  });
}
