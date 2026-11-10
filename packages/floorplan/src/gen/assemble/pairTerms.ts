/**
 * Floor-level coupling terms (GSF graft, architektur-generator §4.13). Every term is a plain
 * value in [0, 1]; the beam weights them (+0,05 sharedShaft, −0,08 acousticForeign, −0,10 bedroomCore,
 * +0,02 windowAxis, +0,02 freisitzStack, +0,03 mirrorCoherence – see PAIR_WEIGHTS).
 * Terms that are undefined for the floor (e.g. no mirrored pair) are omitted (Partial record).
 */
import type { BoundaryLabel, FloorAssembly, Id, Mm, PairTermId, Rect, RoomRect, RoomType, Segment, ShaftPlan, Skeleton, SlotContext } from '@/model';
import { roundScore } from '@/core';
import { applyD4Point, applyD4Rect, sharedLength } from '@/geom';

/** Beam weights of the pair terms (architektur-generator §4.13). */
export const PAIR_WEIGHTS: Readonly<Record<PairTermId, number>> = {
  sharedShaft: 0.05,
  acousticForeign: -0.08,
  bedroomCore: -0.1,
  windowAxis: 0.02,
  freisitzStack: 0.02,
  mirrorCoherence: 0.03,
};

const BED: ReadonlySet<RoomType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const FOREIGN_CONFLICT: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'KUECHE', 'ESSEN', 'KOCHNISCHE', 'BAD', 'WC']);
const WET: ReadonlySet<RoomType> = new Set(['BAD', 'WC', 'KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
const LIVING: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN']);

/** Acoustic weights of core elements (EV-16). */
const W_LIFT = 2.0;
const W_STAIR = 1.5;

type Placed = FloorAssembly['placed'][number];

function rectsOf(p: Placed, f: (t: RoomType) => boolean): Rect[] {
  const out: Rect[] = [];
  for (const rr of p.roomsLocal) if (f(rr.type)) out.push(...rr.rects);
  return out;
}

function sumShared(as: readonly Rect[], bs: readonly Rect[]): Mm {
  let s = 0;
  for (const a of as) for (const b of bs) s += sharedLength(a, b);
  return s;
}

/** Overlap length of a rect side lying on the (axis-parallel) segment, 0 if none. */
export function rectOnSegment(r: Rect, seg: Segment): Mm {
  if (seg.a.y === seg.b.y) {
    const y = seg.a.y;
    if (r.y0 !== y && r.y1 !== y) return 0;
    const lo = Math.max(r.x0, Math.min(seg.a.x, seg.b.x));
    const hi = Math.min(r.x1, Math.max(seg.a.x, seg.b.x));
    return Math.max(0, hi - lo);
  }
  if (seg.a.x === seg.b.x) {
    const x = seg.a.x;
    if (r.x0 !== x && r.x1 !== x) return 0;
    const lo = Math.max(r.y0, Math.min(seg.a.y, seg.b.y));
    const hi = Math.min(r.y1, Math.max(seg.a.y, seg.b.y));
    return Math.max(0, hi - lo);
  }
  return 0;
}

/** FACADE labels of a slot context as LOCAL segments (labels lie on the box sides). */
export function facadeLabelSegments(ctx: SlotContext): { label: BoundaryLabel; seg: Segment }[] {
  const out: { label: BoundaryLabel; seg: Segment }[] = [];
  const b = ctx.box;
  for (const l of ctx.labels) {
    if (l.kind !== 'FACADE' || l.side === null) continue;
    let s: Segment;
    switch (l.side) {
      case 'S': s = { a: { x: l.interval.lo, y: b.y0 }, b: { x: l.interval.hi, y: b.y0 } }; break;
      case 'N': s = { a: { x: l.interval.lo, y: b.y1 }, b: { x: l.interval.hi, y: b.y1 } }; break;
      case 'W': s = { a: { x: b.x0, y: l.interval.lo }, b: { x: b.x0, y: l.interval.hi } }; break;
      case 'E': s = { a: { x: b.x1, y: l.interval.lo }, b: { x: b.x1, y: l.interval.hi } }; break;
    }
    out.push({ label: l, seg: { a: applyD4Point(ctx.toFloor, s.a), b: applyD4Point(ctx.toFloor, s.b) } });
  }
  return out;
}

function coreRects(sk: Skeleton): { rect: Rect; w: number }[] {
  const out: { rect: Rect; w: number }[] = [];
  for (const c of sk.cores) {
    out.push({ rect: applyD4Rect(c.transform, c.baustein.stair), w: W_STAIR });
    out.push({ rect: c.landing, w: W_STAIR });
    if (c.baustein.lift) out.push({ rect: applyD4Rect(c.transform, c.baustein.lift), w: W_LIFT });
  }
  return out;
}

function unitsTouch(a: Placed, b: Placed): boolean {
  return sumShared(rectsOf(a, () => true), rectsOf(b, () => true)) > 0;
}

function touchesRect(rs: readonly Rect[], s: Rect): boolean {
  for (const r of rs) {
    if (sharedLength(r, s) > 0) return true;
    if (r.x0 < s.x1 && s.x0 < r.x1 && r.y0 < s.y1 && s.y0 < r.y1) return true; // shaft inside a room rect
  }
  return false;
}

function onGrid(c: Mm, positions: readonly Mm[]): number {
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i] as Mm;
    if (p === c) return 1;
    const q = positions[i + 1];
    if (q !== undefined && (p + q) / 2 === c) return 0.5;
  }
  return 0;
}

/**
 * Pair terms of a (partial) floor assembly. Deterministic, independent of the order of `ctxs`.
 * - sharedShaft: share of neighbouring unit pairs that both reach one common shaft with a wet room.
 * - acousticForeign: share of bedroom wall length to foreign units that adjoins foreign day/wet rooms (D-05).
 * - bedroomCore: weighted bedroom wall length at the core (lift 2,0 / stair 1,5) / bedroom wall length at party or core.
 * - windowAxis: share of facade-touching room partitions on the floor's facade axis grid (½ on the 625 mid-axis).
 * - freisitzStack: share of units whose living room faces the most common living facade.
 * - mirrorCoherence: share of mirrored slot pairs realised by the identical derivation.
 */
export function pairTerms(
  placed: FloorAssembly['placed'],
  sp: ShaftPlan,
  sk: Skeleton,
  ctxs: readonly SlotContext[],
): Partial<Record<PairTermId, number>> {
  const out: Partial<Record<PairTermId, number>> = {};
  const ctxBySlot = new Map<Id, SlotContext>();
  for (const c of ctxs) ctxBySlot.set(c.slotId, c);
  const ps = [...placed].sort((a, b) => (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0));

  // --- sharedShaft
  let neighbourPairs = 0;
  let sharing = 0;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i] as Placed;
      const b = ps[j] as Placed;
      if (!unitsTouch(a, b)) continue;
      neighbourPairs++;
      const wa = rectsOf(a, (t) => WET.has(t));
      const wb = rectsOf(b, (t) => WET.has(t));
      const shared = sp.shafts.some((s) => s.servesSlotIds.includes(a.slotId) && s.servesSlotIds.includes(b.slotId) && touchesRect(wa, s.rect) && touchesRect(wb, s.rect));
      if (shared) sharing++;
    }
  }
  if (neighbourPairs > 0) out.sharedShaft = roundScore(Math.min(1, sharing / neighbourPairs));

  // --- acousticForeign + bedroomCore
  const cores = coreRects(sk);
  let foreignTotal = 0;
  let foreignConflict = 0;
  let coreWeighted = 0;
  let coreLen = 0;
  for (const a of ps) {
    const beds = rectsOf(a, (t) => BED.has(t));
    if (!beds.length) continue;
    for (const b of ps) {
      if (b === a) continue;
      for (const rr of b.roomsLocal) {
        const l = sumShared(beds, rr.rects);
        foreignTotal += l;
        if (FOREIGN_CONFLICT.has(rr.type)) foreignConflict += l;
      }
    }
    for (const c of cores) {
      const l = sumShared(beds, [c.rect]);
      coreLen += l;
      coreWeighted += c.w * l;
    }
  }
  out.acousticForeign = foreignTotal > 0 ? roundScore(foreignConflict / foreignTotal) : 0;
  const den = foreignTotal + coreLen;
  out.bedroomCore = den > 0 ? roundScore(Math.min(1, coreWeighted / (W_LIFT * den))) : 0;

  // --- windowAxis
  const positions: Mm[] = [];
  for (const k of Object.keys(sp.facadeAxisGrid).sort()) positions.push(...(sp.facadeAxisGrid[k] ?? []));
  positions.sort((a, b) => a - b);
  let axisN = 0;
  let axisHit = 0;
  const livingFacade: (Id | null)[] = [];
  for (const p of ps) {
    const ctx = ctxBySlot.get(p.slotId);
    if (!ctx) continue;
    const segs = facadeLabelSegments(ctx);
    let bestLiving: { id: Id; v: number } | null = null;
    for (const rr of p.roomsLocal) {
      for (const r of rr.rects) {
        for (const { label, seg } of segs) {
          if (rectOnSegment(r, seg) <= 0) continue;
          const horizontal = seg.a.y === seg.b.y;
          const lo = Math.min(horizontal ? seg.a.x : seg.a.y, horizontal ? seg.b.x : seg.b.y);
          const hi = Math.max(horizontal ? seg.a.x : seg.a.y, horizontal ? seg.b.x : seg.b.y);
          for (const c of horizontal ? [r.x0, r.x1] : [r.y0, r.y1]) {
            if (c <= lo || c >= hi) continue; // slot/plate boundary, not a partition
            axisN++;
            axisHit += onGrid(c, positions);
          }
          if (LIVING.has(rr.type) && label.facadeId) {
            const v = (label.weight ?? 0) * (1 + (label.sunHours ?? 0));
            if (!bestLiving || v > bestLiving.v || (v === bestLiving.v && label.facadeId < bestLiving.id)) bestLiving = { id: label.facadeId, v };
          }
        }
      }
    }
    livingFacade.push(bestLiving ? bestLiving.id : null);
  }
  if (axisN > 0 && positions.length) out.windowAxis = roundScore(axisHit / axisN);

  // --- freisitzStack
  const withLiving = livingFacade.filter((x): x is Id => x !== null);
  if (withLiving.length) {
    const counts = new Map<Id, number>();
    for (const f of withLiving) counts.set(f, (counts.get(f) ?? 0) + 1);
    let best = 0;
    for (const v of counts.values()) best = Math.max(best, v);
    out.freisitzStack = roundScore(best / ps.length);
  }

  // --- mirrorCoherence (slot.mirrorOfSlotId is not visible here: a pair = two placed slots whose contexts share the cacheKey)
  let pairs = 0;
  let coherent = 0;
  for (const p of ps) {
    if (!p.mirrored) continue;
    const ctx = ctxBySlot.get(p.slotId);
    if (!ctx) continue;
    const partner = ps.find((q) => q !== p && !q.mirrored && ctxBySlot.get(q.slotId)?.cacheKey === ctx.cacheKey);
    if (!partner) continue;
    pairs++;
    if (partner.derivation.id === p.derivation.id) coherent++;
  }
  if (pairs > 0) out.mirrorCoherence = roundScore(coherent / pairs);
  return out;
}

/** Weighted sum of pair terms (beam contribution). */
export function pairTermValue(pt: Partial<Record<PairTermId, number>>): number {
  let s = 0;
  for (const k of Object.keys(pt).sort() as PairTermId[]) s += PAIR_WEIGHTS[k] * (pt[k] ?? 0);
  return roundScore(s);
}

/** Room rects helper for tests and detail: all rects of a RoomRect list. */
export function allRects(rooms: readonly RoomRect[]): Rect[] {
  const out: Rect[] = [];
  for (const r of rooms) out.push(...r.rects);
  return out;
}
