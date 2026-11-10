/** Internal helpers of gen/detail (not part of the public contract). */
import type { BoxSide, FacadeEdge, Id, Mm, ProfileView, Rect, Room, RoomRect, Segment, Vec2, Wall, WallKind } from '@/model';
import { GRID_MM } from '@/model';
import { mm } from '@/core';

export type WallThickness = Record<WallKind, Mm>;

/** Thickness of a parapet (Laubengang open side, loggia open side; RFC 017). */
export const PARAPET_THICKNESS_MM: Mm = 150;

/** Wall thicknesses from design.walls (metres → mm); the gallery wall is an exterior wall (outer). */
export function wallThicknesses(P: ProfileView): WallThickness {
  const w = P.get('design.walls');
  return { outer: mm(w.outer), party: mm(w.party), core: mm(w.core), inner: mm(w.inner), shaft: mm(w.shaft), gallery: mm(w.outer), parapet: PARAPET_THICKNESS_MM };
}

export function segLen(s: Segment): Mm {
  return Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
}

export function isHorizontal(s: Segment): boolean {
  return s.a.y === s.b.y;
}

export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Contact of a rect side with a facade segment: `side` = side of the rect facing the facade. */
export interface FacadeContact {
  facade: FacadeEdge;
  side: BoxSide;
  /** interval along the facade (x for S/N, y for W/E), clipped to rect and facade segment */
  lo: Mm;
  hi: Mm;
  /** perpendicular coordinate of the facade segment (wall axis) */
  line: Mm;
  /** perpendicular coordinate of the rect side */
  edge: Mm;
}

/**
 * Facade contacts of a rect. Room rects end at the inner face of outer walls, facade segments lie on the outer wall
 * axis: a side counts as touching when it lies within `tol` (≥ half outer wall) of the facade line on the inner side.
 */
export function facadeContacts(r: Rect, facades: readonly FacadeEdge[], tol: Mm): FacadeContact[] {
  const out: FacadeContact[] = [];
  for (const f of facades) {
    const s = f.seg;
    if (s.a.y === s.b.y) {
      const y = s.a.y;
      const lo = Math.max(r.x0, Math.min(s.a.x, s.b.x));
      const hi = Math.min(r.x1, Math.max(s.a.x, s.b.x));
      if (hi <= lo) continue;
      if (r.y0 >= y && r.y0 - y <= tol) out.push({ facade: f, side: 'S', lo, hi, line: y, edge: r.y0 });
      else if (r.y1 <= y && y - r.y1 <= tol) out.push({ facade: f, side: 'N', lo, hi, line: y, edge: r.y1 });
    } else if (s.a.x === s.b.x) {
      const x = s.a.x;
      const lo = Math.max(r.y0, Math.min(s.a.y, s.b.y));
      const hi = Math.min(r.y1, Math.max(s.a.y, s.b.y));
      if (hi <= lo) continue;
      if (r.x0 >= x && r.x0 - x <= tol) out.push({ facade: f, side: 'W', lo, hi, line: x, edge: r.x0 });
      else if (r.x1 <= x && x - r.x1 <= tol) out.push({ facade: f, side: 'E', lo, hi, line: x, edge: r.x1 });
    }
  }
  return out;
}

/** Point on a contact: `t` along the facade, on the facade line (wall axis). */
export function contactPoint(c: FacadeContact, t: Mm): Vec2 {
  return c.side === 'S' || c.side === 'N' ? { x: t, y: c.line } : { x: c.line, y: t };
}

/** Room realising a template tag (direct tag or member of a merged room). */
export function roomForTag<T extends { tag: string; mergedTags?: string[] }>(rooms: readonly T[], tag: string): T | undefined {
  return rooms.find((r) => r.tag === tag) ?? rooms.find((r) => (r.mergedTags ?? []).includes(tag) || r.tag.split('+').includes(tag));
}

export function roomRectsForTag(rooms: readonly RoomRect[], tag: string): RoomRect | undefined {
  return roomForTag(rooms, tag);
}

/** Longest shared edge between two rect sets (ties: smaller start coordinate). */
export function longestShared(as: readonly Rect[], bs: readonly Rect[], shared: (a: Rect, b: Rect) => Segment | null): Segment | null {
  let best: Segment | null = null;
  for (const a of as) for (const b of bs) {
    const s = shared(a, b);
    if (!s) continue;
    if (!best || segLen(s) > segLen(best) || (segLen(s) === segLen(best) && (s.a.x < best.a.x || (s.a.x === best.a.x && s.a.y < best.a.y)))) best = s;
  }
  return best;
}

/** Wall whose centre line contains point p (closed), optionally restricted to walls separating ids a and b. */
export function wallAt(p: Vec2, walls: readonly Wall[], between?: [Id | null, Id | null]): Wall | undefined {
  const hits = walls.filter((w) => {
    if (w.a.y === w.b.y) {
      if (p.y !== w.a.y) return false;
      return p.x >= Math.min(w.a.x, w.b.x) && p.x <= Math.max(w.a.x, w.b.x);
    }
    if (p.x !== w.a.x) return false;
    return p.y >= Math.min(w.a.y, w.b.y) && p.y <= Math.max(w.a.y, w.b.y);
  });
  if (between) {
    const [x, y] = between;
    const m = hits.find((w) => (x === null || w.sides.includes(x)) && (y === null || w.sides.includes(y)));
    if (m) return m;
  }
  return hits[0];
}

/**
 * RFC 011 (D4): an OPEN contract edge between a kitchen of its own ('k' or Essküche 'k+e', type KUECHE) and
 * Essen/Wohnen is a separable kitchen bay – gen/detail keeps a wall on the shared boundary except for one opening of
 * at most kitchenModes.bay.maxOpening (walls.ts), so the bay could later take a wall with a (sliding) door.
 */
export function isKitchenBayPair(a: { tag: string; type: string }, b: { tag: string; type: string }): boolean {
  const kitchen = (x: { tag: string; type: string }) => x.type === 'KUECHE' && x.tag.split('+').includes('k');
  const day = (x: { tag: string; type: string }) => (x.type === 'WOHNEN' || x.type === 'ESSEN' || x.type === 'WOHNKUECHE') && !x.tag.split('+').includes('k');
  return (kitchen(a) && day(b)) || (kitchen(b) && day(a));
}

/** Width (mm) of the opening of a separable kitchen bay: maxOpening − 0,25 m on the grid (2,25 m for 2,50 m). */
export function bayOpeningWidths(P: ProfileView): { max: Mm; open: Mm; stubMin: Mm } {
  const max = mm(P.tryGet('design.kitchen')?.bay.maxOpening ?? 2.5);
  return { max, open: Math.floor((max - 250) / GRID_MM) * GRID_MM, stubMin: 300 };
}

/** Snap to GRID_MM, then clamp into [lo, hi] (clamping keeps integer mm). */
export function snapClamp(x: Mm, lo: Mm, hi: Mm, grid: Mm = GRID_MM): Mm {
  if (hi < lo) return Math.round((lo + hi) / 2);
  let v = Math.round(x / grid) * grid;
  if (v < lo) v = Math.ceil(lo / grid) * grid;
  if (v > hi) v = Math.floor(hi / grid) * grid;
  if (v < lo || v > hi) v = Math.round((lo + hi) / 2);
  return v === 0 ? 0 : v;
}

export const BEDROOM_TYPES: ReadonlySet<Room['type']> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
export const WET_TYPES: ReadonlySet<Room['type']> = new Set(['BAD', 'WC']);

/** "3Zi" → 3 */
export function zimmerOf(unitType: string): number {
  const n = Number.parseInt(unitType, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Okta rough width for a clear width: n·125 + 10 ≥ clear + 75 (800 → 885, 900 → 1010, 1000 → 1135). */
export function roughDoorWidth(clear: Mm): Mm {
  return Math.ceil((clear + 75) / GRID_MM) * GRID_MM + 10;
}
