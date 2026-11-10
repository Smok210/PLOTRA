import type { Axis, Mm, Rect } from '@/model';

/**
 * Wandfluchten über Wohnungsgrenzen (Nutzer 03.11.2026: „4 R Wohnung sollte die Linien aufnehmen … innenliegender Teil
 * auf Unterkante Treppenhaus … Wohnküche auf selbe Tiefe wie 2 R“). A wall line is a wall of a neighbour that meets a
 * shared wall: axis 'x' = a wall on the line x = c meeting the horizontal shared wall y = at, axis 'y' = a wall on
 * y = c meeting the vertical shared wall x = at.
 */
export interface WallLine {
  axis: Axis;
  c: Mm;
  at: Mm;
}

/** Below this offset a wall end counts as aligned (about half the 125 mm grid). */
export const FLUCHT_TOL: Mm = 60;
/** Up to this offset a wall end beside a neighbour line is a near miss (a visible step in the party wall). */
export const FLUCHT_NEAR: Mm = 1000;

/** Wall lines of the `other` rects that end on a shared edge with the `own` rects (deduplicated, sorted). */
export function partyWallLines(own: readonly Rect[], other: readonly Rect[]): WallLine[] {
  const out: WallLine[] = [];
  for (const n of other) for (const s of own) {
    if (n.x1 === s.x0 || n.x0 === s.x1) {
      const at = n.x1 === s.x0 ? s.x0 : s.x1;
      const lo = Math.max(n.y0, s.y0);
      const hi = Math.min(n.y1, s.y1);
      if (hi > lo) for (const c of [n.y0, n.y1]) if (c >= lo && c <= hi) out.push({ axis: 'y', c, at });
    }
    if (n.y1 === s.y0 || n.y0 === s.y1) {
      const at = n.y1 === s.y0 ? s.y0 : s.y1;
      const lo = Math.max(n.x0, s.x0);
      const hi = Math.min(n.x1, s.x1);
      if (hi > lo) for (const c of [n.x0, n.x1]) if (c >= lo && c <= hi) out.push({ axis: 'x', c, at });
    }
  }
  return sortLines(out);
}

export function sortLines(ls: readonly WallLine[]): WallLine[] {
  const seen = new Set<string>();
  const out: WallLine[] = [];
  for (const l of ls) {
    const k = `${l.axis}:${l.c}:${l.at}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ axis: l.axis, c: l.c, at: l.at });
  }
  return out.sort((a, b) => (a.axis < b.axis ? -1 : a.axis > b.axis ? 1 : a.at - b.at || a.c - b.c));
}

/**
 * Offsets of the wall ends of `rects` on the shared walls of `lines` (one entry per wall end that is not an edge of
 * `box`): distance to the nearest neighbour line on the same shared wall.
 */
export function wallEndOffsets(rects: readonly Rect[], lines: readonly WallLine[], box: Rect): Mm[] {
  const groups = new Map<string, { axis: Axis; at: Mm; cs: Mm[] }>();
  for (const h of lines) {
    const k = `${h.axis}:${h.at}`;
    const g = groups.get(k) ?? { axis: h.axis, at: h.at, cs: [] };
    g.cs.push(h.c);
    groups.set(k, g);
  }
  const out: Mm[] = [];
  for (const k of [...groups.keys()].sort()) {
    const g = groups.get(k) as { axis: Axis; at: Mm; cs: Mm[] };
    const ends = new Set<Mm>();
    for (const r of rects) {
      if (g.axis === 'y') {
        if (r.x0 !== g.at && r.x1 !== g.at) continue;
        for (const e of [r.y0, r.y1]) if (e !== box.y0 && e !== box.y1) ends.add(e);
      } else {
        if (r.y0 !== g.at && r.y1 !== g.at) continue;
        for (const e of [r.x0, r.x1]) if (e !== box.x0 && e !== box.x1) ends.add(e);
      }
    }
    for (const e of [...ends].sort((a, b) => a - b)) {
      let d = Number.POSITIVE_INFINITY;
      for (const c of g.cs) d = Math.min(d, Math.abs(e - c));
      out.push(d);
    }
  }
  return out;
}

/** Number of near misses (FLUCHT_TOL < offset < FLUCHT_NEAR) among the wall ends of `rects`. */
export function fluchtNearMisses(rects: readonly Rect[], lines: readonly WallLine[], box: Rect): number {
  return wallEndOffsets(rects, lines, box).filter((d) => d > FLUCHT_TOL && d < FLUCHT_NEAR).length;
}
