// Snapping while a footprint corner is dragged. Same targets and ranking as the draw tool (snapping
// service: corners > lines, then screen distance; building lines of the surroundings and their crossings),
// plus guides through the two neighbouring corners of the edited shape: the extension of their other edge and the
// perpendicular – and the crossing of a guide from each side (right-angled corners, e.g. rectangles).
import type { Point2 } from '../types';
import type { SnapGeometry } from './drawTool';
import { SNAP_PX } from './drawTool';

export interface SnapResult {
  p: Point2;
  kind: 'point' | 'line' | 'guide' | null;
  guides: { from: Point2; to: Point2 }[];
}

/** how far beyond a facade its building line is offered (m), as in the draw tool */
const ALIGN_REACH = 80;

interface Neighbour {
  /** the neighbouring corner */
  at: Point2;
  /** the corner beyond it (defines the edge whose extension / perpendicular is offered) */
  beyond?: Point2;
}

export function snapDraggedCorner(
  raw: Point2,
  px: (p: Point2) => number,
  geo: SnapGeometry | null,
  neighbours: Neighbour[],
  /** the corner's position before the drag: snap target (back to the start) and direction of its two edges */
  origin?: Point2,
): SnapResult {
  type Cand = { p: Point2; d: number; rank: number; kind: 'point' | 'line' | 'guide'; guides: { from: Point2; to: Point2 }[] };
  let best: Cand | null = null;
  const offer = (c: Cand) => {
    if (c.d >= SNAP_PX) return;
    if (!best || c.rank > best.rank || (c.rank === best.rank && c.d < best.d)) best = c;
  };
  const project = (a: Point2, d: Point2) => {
    const t = (raw.x - a.x) * d.x + (raw.y - a.y) * d.y;
    return { x: a.x + d.x * t, y: a.y + d.y * t };
  };
  if (geo) {
    for (const q of geo.points) offer({ p: q, d: px(q), rank: 1, kind: 'point', guides: [] });
    for (const [a, b] of geo.segments) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((raw.x - a.x) * dx + (raw.y - a.y) * dy) / l2));
      const q = { x: a.x + dx * t, y: a.y + dy * t };
      offer({ p: q, d: px(q), rank: 0, kind: 'line', guides: [] });
    }
    for (const [a, b] of geo.alignLines ?? []) {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      const t = (raw.x - a.x) * d.x + (raw.y - a.y) * d.y;
      if ((t > -ALIGN_REACH && t < 0) || (t > L && t < L + ALIGN_REACH)) {
        const q = { x: a.x + d.x * t, y: a.y + d.y * t };
        offer({ p: q, d: px(q), rank: 0, kind: 'guide', guides: [{ from: t < 0 ? a : b, to: q }] });
      }
    }
  }
  if (origin) offer({ p: { ...origin }, d: px(origin), rank: 2, kind: 'point', guides: [] });
  // guides through the neighbouring corners: extension of the edge beyond and its perpendicular
  const lines: { a: Point2; d: Point2 }[] = [];
  // … and along the corner's own edges (the corner slides along an edge, keeping its direction)
  if (origin)
    for (const nb of neighbours) {
      const v = { x: origin.x - nb.at.x, y: origin.y - nb.at.y };
      const l = Math.hypot(v.x, v.y);
      if (l < 1e-6) continue;
      const d = { x: v.x / l, y: v.y / l };
      lines.push({ a: nb.at, d });
      const q = project(nb.at, d);
      offer({ p: q, d: px(q), rank: 0, kind: 'guide', guides: [{ from: nb.at, to: q }] });
    }
  for (const nb of neighbours) {
    if (!nb.beyond) continue;
    const v = { x: nb.at.x - nb.beyond.x, y: nb.at.y - nb.beyond.y };
    const l = Math.hypot(v.x, v.y);
    if (l < 1e-6) continue;
    const along = { x: v.x / l, y: v.y / l };
    for (const d of [along, { x: -along.y, y: along.x }]) {
      lines.push({ a: nb.at, d });
      const q = project(nb.at, d);
      offer({ p: q, d: px(q), rank: 0, kind: 'guide', guides: [{ from: nb.at, to: q }] });
    }
  }
  // crossing of a guide from each neighbour (both corners right-angled / aligned at once)
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i];
      const B = lines[j];
      if (A.a === B.a) continue;
      const den = A.d.x * B.d.y - A.d.y * B.d.x;
      if (Math.abs(den) < 0.2) continue;
      const t = ((B.a.x - A.a.x) * B.d.y - (B.a.y - A.a.y) * B.d.x) / den;
      const q = { x: A.a.x + A.d.x * t, y: A.a.y + A.d.y * t };
      offer({ p: q, d: px(q), rank: 1, kind: 'guide', guides: [{ from: A.a, to: q }, { from: B.a, to: q }] });
    }
  const b = best as Cand | null;
  return b ? { p: b.p, kind: b.kind, guides: b.guides } : { p: raw, kind: null, guides: [] };
}
