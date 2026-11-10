import type { Axis, Mm, Rect, SlotContext, Transform2 } from '@/model';
import { hashHex } from '@/core';
import { applyD4Linear, applyD4Point, FLUCHT_NEAR, FLUCHT_TOL, sortLines, wallEndOffsets, type WallLine } from '@/geom';

/**
 * Wandfluchten über Wohnungsgrenzen (Nutzer 03.11.2026: „4 R Wohnung sollte die Linien aufnehmen … innenliegender Teil
 * auf Unterkante Treppenhaus … Wohnküche auf selbe Tiefe wie 2 R“). A hint is a wall line of a neighbour that meets the
 * shared wall: axis 'x' = a wall on the line x = c meeting the (horizontal) shared wall y = at, axis 'y' = a wall on
 * y = c meeting the (vertical) shared wall x = at. The engine snaps cuts to these lines (expand) and charges the walls
 * of the unit that end at the shared wall near, but not on, a neighbour line (evaluate, cost term 'align').
 *
 * The hints travel beside the model (a SlotContext copy keyed in a WeakMap), so the model stays unchanged; gen/pipeline
 * computes them from the neighbours of the best floor assembly.
 */
export type AlignHint = WallLine;

/** Cost per wall end at the shared wall: near miss (≤ 1 m off a neighbour line) / unrelated line. */
export const ALIGN_NEAR_W = 0.7;
export const ALIGN_FAR_W = 0.1;

const HINTS = new WeakMap<SlotContext, readonly AlignHint[]>();

/** A copy of the context that carries the hints (frame and derive caches see a new context object). */
export function withAlignHints(ctx: SlotContext, hints: readonly AlignHint[]): SlotContext {
  const c: SlotContext = { ...ctx };
  HINTS.set(c, sortLines(hints));
  return c;
}

export function alignHintsOf(ctx: SlotContext): readonly AlignHint[] {
  return HINTS.get(ctx) ?? [];
}

export function alignKey(ctx: SlotContext): string {
  const h = HINTS.get(ctx);
  return h && h.length ? hashHex(h) : '';
}

/** Hints mapped by t (source frame → target frame). */
export function mapHints(t: Transform2, hs: readonly AlignHint[]): AlignHint[] {
  return sortLines(hs.map((h) => {
    const p = applyD4Point(t, h.axis === 'x' ? { x: h.c, y: h.at } : { x: h.at, y: h.c });
    const lin = applyD4Linear(t.d4, h.axis === 'x' ? { x: 1, y: 0 } : { x: 0, y: 1 });
    const axis: Axis = lin.x !== 0 ? 'x' : 'y';
    return axis === 'x' ? { axis, c: p.x, at: p.y } : { axis, c: p.y, at: p.x };
  }));
}

/**
 * Cut positions a split of `rect` along `axis` may snap to: neighbour lines whose shared wall the cut reaches or ends
 * within FLUCHT_NEAR of (a split beside a notch leaf reaches the party wall only after carveVoids).
 */
export function alignEdges(hints: readonly AlignHint[], rect: Rect, axis: Axis): Mm[] {
  const out: Mm[] = [];
  for (const h of hints) {
    if (h.axis !== axis) continue;
    const [lo, hi] = axis === 'x' ? [rect.x0, rect.x1] : [rect.y0, rect.y1];
    const [clo, chi] = axis === 'x' ? [rect.y0, rect.y1] : [rect.x0, rect.x1];
    if (h.c > lo && h.c < hi && h.at >= clo - FLUCHT_NEAR && h.at <= chi + FLUCHT_NEAR) out.push(h.c);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/**
 * Misalignment of the unit's walls at the shared walls: every wall end of `rects` on a shared wall (not a box edge)
 * costs ALIGN_NEAR_W when a neighbour line lies within 1 m but not on it, ALIGN_FAR_W when it is farther. 0 without
 * hints.
 */
export function alignCost(rects: readonly Rect[], hints: readonly AlignHint[], box: Rect): number {
  if (!hints.length) return 0;
  let cost = 0;
  for (const d of wallEndOffsets(rects, hints, box)) {
    if (d <= FLUCHT_TOL) continue;
    cost += d < FLUCHT_NEAR ? ALIGN_NEAR_W : ALIGN_FAR_W;
  }
  return cost;
}
