/**
 * Wall contours (RFC 025 § 2, Nutzer 06.11.2026): walls are drawn as polygons of their thickness, white fill and a
 * black contour whose line weight depends on the wall kind (Zeichenordnung KNERER UND LANG, Layer 02 Grundriss-Wand-*).
 * The polygons of all wall pieces intersect each other: only the boundary of their union is drawn, so T- and
 * L-joints read as one solid wall. The walls themselves stay parametric (axis + thickness in the model) – the
 * union is recomputed on every draw, a moved wall re-joins automatically.
 *
 * Algorithm (exact for any convex quads, no dependency): every quad edge is split at all crossings with other quad
 * edges and at the end points of collinear overlapping edges; a sub-segment is a contour if exactly one side of it
 * lies inside the union. Coincident contour pieces are deduplicated (heaviest line wins) and collinear neighbours of
 * the same wall kind are merged into one line.
 */
import type { DrawStyle, DxfLayer, Id, Vec2 } from '@/model';

export interface WallQuad {
  /** four corners in order (counter-clockwise or clockwise) */
  pts: readonly [Vec2, Vec2, Vec2, Vec2];
  /** contour line weight (mm at 1:1 on paper, e.g. 0.25) – the heavier one wins on shared edges */
  weight: number;
  style: DrawStyle;
  layer: DxfLayer;
  elementId: Id;
  unitId?: Id;
}

export interface WallContour {
  a: Vec2;
  b: Vec2;
  quad: WallQuad;
}

const EPS = 1e-6;
/** probe offset of the inside/outside test on both sides of a sub-segment (mm) */
const PROBE = 2;
/** tolerance for collinear edges and split points (mm) */
const TOL = 0.5;

interface BBox { x0: number; y0: number; x1: number; y1: number }

function bboxOf(q: WallQuad): BBox {
  const xs = q.pts.map((p) => p.x);
  const ys = q.pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const touches = (a: BBox, b: BBox, t: number): boolean => a.x0 <= b.x1 + t && b.x0 <= a.x1 + t && a.y0 <= b.y1 + t && b.y0 <= a.y1 + t;

/** strictly inside a convex quad (on-edge points count as outside) */
function insideQuad(p: Vec2, q: WallQuad, bb: BBox): boolean {
  if (p.x < bb.x0 || p.x > bb.x1 || p.y < bb.y0 || p.y > bb.y1) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q.pts[i] as Vec2;
    const b = q.pts[(i + 1) % 4] as Vec2;
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(c) < EPS) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Contour segments of the union of the quads (see file header). Deterministic for a given input order. */
export function wallContours(quads: readonly WallQuad[]): WallContour[] {
  const valid = quads.filter((q) => Math.abs(polyArea(q.pts)) > 1);
  const boxes = valid.map(bboxOf);
  const kept = new Map<string, WallContour>();
  for (let i = 0; i < valid.length; i++) {
    const q = valid[i] as WallQuad;
    const bi = boxes[i] as BBox;
    const near: number[] = [];
    for (let j = 0; j < valid.length; j++) if (j !== i && touches(bi, boxes[j] as BBox, TOL)) near.push(j);
    for (let k = 0; k < 4; k++) {
      const a = q.pts[k] as Vec2;
      const b = q.pts[(k + 1) % 4] as Vec2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < TOL) continue;
      const ux = dx / len;
      const uy = dy / len;
      const ts: number[] = [0, len];
      for (const j of near) {
        const o = valid[j] as WallQuad;
        for (let m = 0; m < 4; m++) {
          const c = o.pts[m] as Vec2;
          const d = o.pts[(m + 1) % 4] as Vec2;
          const ex = d.x - c.x;
          const ey = d.y - c.y;
          const den = ux * ey - uy * ex;
          // distances of c and d from the line of edge k
          const dc = (c.x - a.x) * -uy + (c.y - a.y) * ux;
          const dd = (d.x - a.x) * -uy + (d.y - a.y) * ux;
          if (Math.abs(dc) < TOL && Math.abs(dd) < TOL) {
            // collinear: split at the projections of c and d
            for (const p of [c, d]) {
              const t = (p.x - a.x) * ux + (p.y - a.y) * uy;
              if (t > TOL && t < len - TOL) ts.push(t);
            }
            continue;
          }
          if (Math.abs(den) < EPS) continue;
          // a + t·u = c + s·(d − c)
          const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / den;
          const s = ((c.x - a.x) * uy - (c.y - a.y) * ux) / den;
          if (s < -EPS || s > 1 + EPS) continue;
          if (t > TOL && t < len - TOL) ts.push(t);
        }
      }
      ts.sort((x, y) => x - y);
      const nx = -uy;
      const ny = ux;
      for (let s = 0; s + 1 < ts.length; s++) {
        const t0 = ts[s] as number;
        const t1 = ts[s + 1] as number;
        if (t1 - t0 < TOL) continue;
        const tm = (t0 + t1) / 2;
        const mx = a.x + ux * tm;
        const my = a.y + uy * tm;
        const left = { x: mx + nx * PROBE, y: my + ny * PROBE };
        const right = { x: mx - nx * PROBE, y: my - ny * PROBE };
        let inL = false;
        let inR = false;
        for (let j = 0; j < valid.length && !(inL && inR); j++) {
          const o = valid[j] as WallQuad;
          const bj = boxes[j] as BBox;
          if (!inL && insideQuad(left, o, bj)) inL = true;
          if (!inR && insideQuad(right, o, bj)) inR = true;
        }
        if (inL === inR) continue;
        const p0 = rp(a.x + ux * t0, a.y + uy * t0);
        const p1 = rp(a.x + ux * t1, a.y + uy * t1);
        if (p0.x === p1.x && p0.y === p1.y) continue;
        const key = segKey(p0, p1);
        const prev = kept.get(key);
        if (!prev || q.weight > prev.quad.weight) kept.set(key, { a: p0, b: p1, quad: prev && prev.quad.weight >= q.weight ? prev.quad : q });
      }
    }
  }
  return mergeCollinear([...kept.values()]);
}

const rp = (x: number, y: number): Vec2 => ({ x: Math.round(x), y: Math.round(y) });

function segKey(p: Vec2, q: Vec2): string {
  return p.x < q.x || (p.x === q.x && p.y <= q.y) ? `${p.x},${p.y},${q.x},${q.y}` : `${q.x},${q.y},${p.x},${p.y}`;
}

function polyArea(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j] as Vec2).x * (pts[i] as Vec2).y - (pts[i] as Vec2).x * (pts[j] as Vec2).y;
  return s / 2;
}

/** Joins collinear, touching contour pieces of the same wall (same quad style, weight and element). */
function mergeCollinear(segs: WallContour[]): WallContour[] {
  const groups = new Map<string, { s: WallContour; t0: number; t1: number }[]>();
  const out: WallContour[] = [];
  for (const s of segs) {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    // canonical direction: positive x, or positive y on vertical lines
    let ux = dx / len;
    let uy = dy / len;
    if (ux < -EPS || (Math.abs(ux) <= EPS && uy < 0)) { ux = -ux; uy = -uy; }
    const off = Math.round(s.a.x * -uy + s.a.y * ux);
    const key = `${ux.toFixed(6)},${uy.toFixed(6)},${off}|${s.quad.style}|${s.quad.weight}|${s.quad.elementId}`;
    const ta = s.a.x * ux + s.a.y * uy;
    const tb = s.b.x * ux + s.b.y * uy;
    const arr = groups.get(key) ?? [];
    arr.push({ s, t0: Math.min(ta, tb), t1: Math.max(ta, tb) });
    groups.set(key, arr);
  }
  for (const arr of groups.values()) {
    arr.sort((x, y) => x.t0 - y.t0);
    let cur = arr[0] as { s: WallContour; t0: number; t1: number };
    let start = cur.t0;
    let end = cur.t1;
    const flush = (proto: WallContour) => {
      const dx = proto.b.x - proto.a.x;
      const dy = proto.b.y - proto.a.y;
      const len = Math.hypot(dx, dy);
      let ux = dx / len;
      let uy = dy / len;
      if (ux < -EPS || (Math.abs(ux) <= EPS && uy < 0)) { ux = -ux; uy = -uy; }
      const off = proto.a.x * -uy + proto.a.y * ux;
      // point on the line at parameter t: t·u + off·n with n = (−uy, ux)
      const at = (t: number): Vec2 => rp(t * ux + off * -uy, t * uy + off * ux);
      out.push({ a: at(start), b: at(end), quad: proto.quad });
    };
    for (let i = 1; i < arr.length; i++) {
      const nx = arr[i] as { s: WallContour; t0: number; t1: number };
      if (nx.t0 <= end + TOL) {
        end = Math.max(end, nx.t1);
        continue;
      }
      flush(cur.s);
      cur = nx;
      start = nx.t0;
      end = nx.t1;
    }
    flush(cur.s);
  }
  // deterministic order: by element id, then coordinates
  return out.sort((p, q) => (p.quad.elementId < q.quad.elementId ? -1 : p.quad.elementId > q.quad.elementId ? 1 : 0) || p.a.x - q.a.x || p.a.y - q.a.y || p.b.x - q.b.x || p.b.y - q.b.y);
}
