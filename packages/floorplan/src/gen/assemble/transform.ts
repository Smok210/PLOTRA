import type { RoomRect, SlotContext, Transform2, UnitDerivation } from '@/model';
import { applyD4Rect, composeT, invertT } from '@/geom';

/**
 * Transform canonical frame (of ctx.cacheKey) → LOCAL floor frame:
 *   p_slot  = invert(toCanonical)(p_canon)
 *   p_LOCAL = toFloor(p_slot)
 * composeT(a, b) applies b first, then a.
 */
export function canonicalToFloor(ctx: SlotContext): Transform2 {
  return composeT(ctx.toFloor, invertT(ctx.toCanonical));
}

/**
 * Rooms of a derivation (canonical slot-local frame) in the LOCAL floor frame
 * (architektur-generator §4.13: invert(toCanonical) ∘ toFloor). Rects stay normalised; the
 * room order of the derivation is kept, rects of one room are sorted (y0, x0) for stable output.
 */
export function toFloorFrame(d: UnitDerivation, ctx: SlotContext): RoomRect[] {
  const t = canonicalToFloor(ctx);
  return d.rooms.map((rr) => {
    const rects = rr.rects.map((r) => applyD4Rect(t, r)).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1);
    const out: RoomRect = { tag: rr.tag, type: rr.type, rects };
    if (rr.mergedTags) out.mergedTags = [...rr.mergedTags];
    if (rr.minAreaM2 !== undefined) out.minAreaM2 = rr.minAreaM2;
    return out;
  });
}
