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

/**
 * Up to this offset two cross walls on opposite sides of a wall count as a jog (Nutzer 11.12.2026). As wide as FLUCHT_NEAR:
 * with 500 mm the polish moved a 250 mm jog to exactly 500 mm instead of closing it.
 */
export const JOG_MAX: Mm = FLUCHT_NEAR;

/**
 * Versetzte Querwände in einer Wohnung (Nutzer 11.12.2026: „Immer noch viele Vor- und Rücksprünge“): two walls that meet
 * the same inner wall from opposite sides, offset by more than FLUCHT_TOL and less than JOG_MAX – the short piece of wall
 * between them shows as a step. Returns the number of such pairs. Only walls between different rooms count; edges on the
 * box are façade or party walls.
 */
export function innerJogs(rooms: readonly { tag: string; rects: readonly Rect[] }[], box: Rect): number {
  const all = rooms.flatMap((r) => r.rects.map((rc) => ({ rc, tag: r.tag })));
  const tagAt = (x: number, y: number): string | null => {
    for (const { rc, tag } of all) if (x > rc.x0 && x < rc.x1 && y > rc.y0 && y < rc.y1) return tag;
    return null;
  };
  const E = 1;
  let n = 0;
  for (const axis of ['x', 'y'] as const) {
    // lines: horizontal (axis 'x': cross walls on x = c meet the line y = at) or vertical
    const ats = new Set<number>();
    for (const { rc } of all) for (const v of axis === 'x' ? [rc.y0, rc.y1] : [rc.x0, rc.x1]) if (v !== (axis === 'x' ? box.y0 : box.x0) && v !== (axis === 'x' ? box.y1 : box.x1)) ats.add(v);
    for (const at of ats) {
      const side: Mm[][] = [[], []];
      for (const { rc, tag } of all) {
        const [lo, hi] = axis === 'x' ? [rc.y0, rc.y1] : [rc.x0, rc.x1];
        const k = hi === at ? 0 : lo === at ? 1 : -1;
        if (k < 0) continue;
        for (const c of axis === 'x' ? [rc.x0, rc.x1] : [rc.y0, rc.y1]) {
          if (c === (axis === 'x' ? box.x0 : box.y0) || c === (axis === 'x' ? box.x1 : box.y1)) continue;
          // a wall: the room on the other side of c (same side of the line) differs
          const off = k === 0 ? -E : E;
          const mid = (axis === 'x' ? (rc.x0 + rc.x1) : (rc.y0 + rc.y1)) / 2;
          const out = c + (c < mid ? -E : E);
          const other = axis === 'x' ? tagAt(out, at + off) : tagAt(at + off, out);
          if (other !== null && other !== tag) side[k]!.push(c);
        }
      }
      for (const a of new Set(side[0])) for (const b of new Set(side[1])) {
        const d = Math.abs(a - b);
        if (d <= FLUCHT_TOL || d >= JOG_MAX) continue;
        // the step between them is a wall: the rooms on both sides of the line differ there
        const m = (a + b) / 2;
        const t0 = axis === 'x' ? tagAt(m, at - E) : tagAt(at - E, m);
        const t1 = axis === 'x' ? tagAt(m, at + E) : tagAt(at + E, m);
        if (t0 !== null && t1 !== null && t0 !== t1) n++;
      }
    }
  }
  return n;
}
