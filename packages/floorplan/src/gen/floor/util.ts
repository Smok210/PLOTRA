/**
 * Internal helpers of gen/floor (not exported through the barrel): unit-type bands and caps, orientation,
 * arm frames and small rectangle algorithms. All geometry in integer mm (LOCAL frame).
 */
import {
  GRID_MM,
  type Arm, type BoxSide, type FundingCaps, type Id, type Interval, type M2, type MixTarget, type Mm, type PlateContext,
  type ProfileView, type Rect, type Sector8, type Segment, type UnitTypeKey,
} from '@/model';
import { ceilTo, cmpNum, cmpStr, fundingCap, mm } from '@/core';
import { areaMm2, bboxOf, intersection, rect, sharedSegment } from '@/geom';

// ---------------------------------------------------------------------------------------------------------------------
// Unit types, persons, bands, funding caps
// ---------------------------------------------------------------------------------------------------------------------

export function roomsOf(t: UnitTypeKey): number {
  return Number(t.charAt(0));
}

export function personsOf(t: UnitTypeKey, P: ProfileView, mix: readonly MixTarget[]): number {
  const m = mix.find((x) => x.unitType === t);
  if (m?.persons !== undefined) return m.persons;
  const unit = P.tryGet('design.unit');
  const p = unit?.personsByRooms[String(roomsOf(t))];
  return typeof p === 'number' ? p : roomsOf(t);
}

/** Funding cap (m² WoFlV) for rooms/persons, or null (free financing / no value) – core/fundingCap. */
export function capFor(caps: FundingCaps | null | undefined, rooms: number, persons: number): M2 | null {
  return fundingCap(caps, rooms, persons);
}

export interface UnitBand {
  type: UnitTypeKey;
  rooms: number;
  persons: number;
  /** WoFlV target (m²) */
  target: M2;
  /** [min, max] m² after mix override and funding cap */
  band: [M2, M2];
  cap: M2 | null;
  tolerance: number;
}

/** WoFlV target and band of a unit type (mix override → Regelwerk default → funding cap). */
export function unitBand(t: UnitTypeKey, P: ProfileView, mix: readonly MixTarget[]): UnitBand {
  const rooms = roomsOf(t);
  const persons = personsOf(t, P, mix);
  const unit = P.tryGet('design.unit');
  const dt = unit?.defaultTarget[String(rooms)] ?? [25 + 15 * rooms, 35 + 15 * rooms, 30 + 15 * rooms];
  const m = mix.find((x) => x.unitType === t);
  let lo = dt[0];
  let hi = dt[1];
  let target = dt[2];
  if (m?.areaRange) {
    lo = m.areaRange[0];
    hi = m.areaRange[1];
    target = (lo + hi) / 2;
  }
  const cap = capFor(P.tryGet('funding.caps'), rooms, persons);
  if (cap !== null) {
    hi = Math.min(hi, cap);
    lo = Math.min(lo, hi);
    target = Math.min(target, hi);
  }
  const tolerance = P.tryGet('funding.bandTolerance') ?? 0.15;
  return { type: t, rooms, persons, target, band: [lo, hi], cap, tolerance };
}

/** Normalised mix shares (Σ = 1); empty mix ⇒ empty list. */
export function mixShares(mix: readonly MixTarget[]): { type: UnitTypeKey; share: number }[] {
  const tot = mix.reduce((s, x) => s + Math.max(0, x.share), 0);
  if (tot <= 0) return [];
  return mix
    .filter((x) => x.share > 0)
    .map((x) => ({ type: x.unitType, share: x.share / tot }))
    .sort((a, b) => cmpStr(a.type, b.type));
}

/** Mix-weighted mean of WoFlV targets (m²). */
export function mixMeanTarget(P: ProfileView, mix: readonly MixTarget[]): M2 {
  const sh = mixShares(mix);
  if (!sh.length) return unitBand('3Zi', P, mix).target;
  return sh.reduce((s, x) => s + x.share * unitBand(x.type, P, mix).target, 0);
}

/** Mix-weighted mean of minimum WoFlV (m²) – D-11. */
export function mixMeanMin(P: ProfileView, mix: readonly MixTarget[]): M2 {
  const sh = mixShares(mix);
  if (!sh.length) return unitBand('3Zi', P, mix).band[0];
  return sh.reduce((s, x) => s + x.share * unitBand(x.type, P, mix).band[0], 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Orientation (D-04, EV-13)
// ---------------------------------------------------------------------------------------------------------------------

/** EV-13 approximation (Dresden, 21.3., no shading): S 11 h, SE/SW 8,5 h, E/W 5 h, NE/NW 2 h, N 0 h [ANNAHME]. */
const SUN_HOURS: Record<Sector8, number> = { N: 0, NE: 2, E: 5, SE: 8.5, S: 11, SW: 8.5, W: 5, NW: 2 };

export function sunHoursOf(s: Sector8): number {
  return SUN_HOURS[s];
}

/** Orientation weight from rules.orientation (S 1,0 · E/W 0,6 · N 0,4), intercardinal sectors averaged. */
export function orientationWeightOf(s: Sector8, P: ProfileView): number {
  const w = P.tryGet('design.orientation')?.weights ?? { S: 1, E: 0.6, W: 0.6, N: 0.4 };
  const one = (c: 'S' | 'E' | 'W' | 'N') => w[c];
  switch (s) {
    case 'N':
    case 'E':
    case 'S':
    case 'W':
      return one(s);
    case 'NE':
      return (one('N') + one('E')) / 2;
    case 'SE':
      return (one('S') + one('E')) / 2;
    case 'SW':
      return (one('S') + one('W')) / 2;
    case 'NW':
      return (one('N') + one('W')) / 2;
  }
}

export function isNorthish(s: Sector8): boolean {
  return s === 'N' || s === 'NE' || s === 'NW';
}

// ---------------------------------------------------------------------------------------------------------------------
// Profile-derived dimensions
// ---------------------------------------------------------------------------------------------------------------------

export function outerWall(P: ProfileView): Mm {
  return P.mm('design.walls', (w: { outer: number }) => w.outer);
}

/** Minimum entry contact: entrance door clear width + 2 reveals, on the 125 grid (C-H1). */
export function entryMin(P: ProfileView): Mm {
  const door = P.tryGet('design.doorClear')?.entrance ?? 0.9;
  const reveal = P.tryGet('design.doorReveal') ?? 0.1;
  return ceilTo(mm(door + 2 * reveal), GRID_MM);
}

/** Minimum unit width (design.unit.minWidth, default 4,50 m). */
export function minUnitWidth(P: ProfileView): Mm {
  return mm(P.tryGet('design.unit')?.minWidth ?? 4.5);
}

/** Gallery width (Laubengang) on the grid. */
export function galleryWidth(P: ProfileView): Mm {
  return ceilTo(mm(P.tryGet('design.gallery')?.width ?? 1.5), GRID_MM);
}

// ---------------------------------------------------------------------------------------------------------------------
// Arm frame: u along the long axis, v across; 'lo' = v0 side (S or W), 'hi' = v1 side (N or E)
// ---------------------------------------------------------------------------------------------------------------------

export type ArmSide = 'lo' | 'hi';

export interface ArmFrame {
  id: Id;
  rect: Rect;
  axis: 'x' | 'y';
  u0: Mm;
  u1: Mm;
  v0: Mm;
  v1: Mm;
}

export function armFrame(id: Id, r: Rect, axis: 'x' | 'y'): ArmFrame {
  return axis === 'x'
    ? { id, rect: r, axis, u0: r.x0, u1: r.x1, v0: r.y0, v1: r.y1 }
    : { id, rect: r, axis, u0: r.y0, u1: r.y1, v0: r.x0, v1: r.x1 };
}

/** LOCAL rect from arm coordinates. */
export function armRect(f: ArmFrame, u0: Mm, u1: Mm, v0: Mm, v1: Mm): Rect {
  return f.axis === 'x' ? rect(u0, v0, u1, v1) : rect(v0, u0, v1, u1);
}

/** u/v extent of a LOCAL rect in the arm frame. */
export function rectInArm(f: ArmFrame, r: Rect): { u0: Mm; u1: Mm; v0: Mm; v1: Mm } {
  return f.axis === 'x' ? { u0: r.x0, u1: r.x1, v0: r.y0, v1: r.y1 } : { u0: r.y0, u1: r.y1, v0: r.x0, v1: r.x1 };
}

/** Box side of an arm side. */
export function boxSideOf(f: ArmFrame, s: ArmSide): BoxSide {
  if (f.axis === 'x') return s === 'lo' ? 'S' : 'N';
  return s === 'lo' ? 'W' : 'E';
}

/**
 * Effective arm id: a plate arm plus the joint cells merged into it ('arm:0+joint:0'). The union must be a
 * rectangle; the long axis is recomputed.
 */
export function effectiveArm(plate: PlateContext, effId: Id): { frame: ArmFrame; arm: Arm; jointIds: Id[] } {
  const parts = effId.split('+');
  const arm = plate.arms.find((a) => a.id === parts[0]);
  if (!arm) throw new RangeError(`effectiveArm: Arm '${parts[0]}' unbekannt`);
  const rs: Rect[] = [arm.rect];
  const jointIds = parts.slice(1);
  for (const jid of jointIds) {
    const j = plate.joints.find((x) => x.id === jid);
    if (!j) throw new RangeError(`effectiveArm: Gelenk '${jid}' unbekannt`);
    rs.push(j.rect);
  }
  const bb = bboxOf(rs);
  // ohne Gelenk gilt die Achse der Platte (bei quadratischem Teilstück mit festem Längskern nicht die längere Seite, plate.ts)
  const axis = jointIds.length === 0 ? arm.longAxis : bb.x1 - bb.x0 >= bb.y1 - bb.y0 ? 'x' : 'y';
  return { frame: armFrame(effId, bb, axis), arm, jointIds };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rectangles
// ---------------------------------------------------------------------------------------------------------------------

/** Disjoint rectangles covering `box` minus the union of `cut` (row sweep over the coordinate grid). */
export function subtractRects(box: Rect, cut: readonly Rect[]): Rect[] {
  const cs = cut.map((c) => intersection(box, c)).filter((c): c is Rect => c !== null);
  if (!cs.length) return [{ ...box }];
  const xs = [...new Set([box.x0, box.x1, ...cs.flatMap((c) => [c.x0, c.x1])])].sort(cmpNum);
  const ys = [...new Set([box.y0, box.y1, ...cs.flatMap((c) => [c.y0, c.y1])])].sort(cmpNum);
  const out: Rect[] = [];
  // per row: merge free cells horizontally, then merge vertically identical runs
  let prev: Rect[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const y0 = ys[j] as Mm;
    const y1 = ys[j + 1] as Mm;
    const runs: Rect[] = [];
    let start: Mm | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const x0 = xs[i] as Mm;
      const x1 = xs[i + 1] as Mm;
      const covered = cs.some((c) => c.x0 <= x0 && c.x1 >= x1 && c.y0 <= y0 && c.y1 >= y1);
      if (!covered && start === null) start = x0;
      if (covered && start !== null) {
        runs.push(rect(start, y0, x0, y1));
        start = null;
      }
    }
    if (start !== null) runs.push(rect(start, y0, xs[xs.length - 1] as Mm, y1));
    const next: Rect[] = [];
    for (const r of runs) {
      const above = prev.find((p) => p.x0 === r.x0 && p.x1 === r.x1 && p.y1 === r.y0);
      if (above) {
        above.y1 = r.y1;
        next.push(above);
      } else {
        out.push(r);
        next.push(r);
      }
    }
    prev = next;
  }
  return out.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

export function sumArea(rs: readonly Rect[]): number {
  return rs.reduce((s, r) => s + areaMm2(r), 0);
}

export function segLength(s: Segment): Mm {
  return Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
}

/** Longest shared edge between any rect of `a` and any rect of `b` (deterministic tie-break by position). */
export function longestContact(a: readonly Rect[], b: readonly Rect[]): { seg: Segment; len: Mm; ai: number; bi: number } | null {
  let best: { seg: Segment; len: Mm; ai: number; bi: number } | null = null;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const s = sharedSegment(a[i] as Rect, b[j] as Rect);
      if (!s) continue;
      const len = segLength(s);
      if (!best || len > best.len) best = { seg: s, len, ai: i, bi: j };
    }
  }
  return best;
}

/** Outward side of rect r for a segment lying on its boundary. */
export function sideOfSegment(r: Rect, s: Segment): BoxSide {
  if (s.a.y === s.b.y) return s.a.y === r.y0 ? 'S' : 'N';
  return s.a.x === r.x0 ? 'W' : 'E';
}

/** Interval along a segment's direction (x for horizontal, y for vertical). */
export function segInterval(s: Segment): Interval {
  if (s.a.y === s.b.y) return { lo: Math.min(s.a.x, s.b.x), hi: Math.max(s.a.x, s.b.x) };
  return { lo: Math.min(s.a.y, s.b.y), hi: Math.max(s.a.y, s.b.y) };
}

export function sortRects(rs: Rect[]): Rect[] {
  return rs.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1);
}
