import type { Polygon, Rect, Segment, Vec2 } from '@/model';
import { InvariantError } from '@/core';
import { cellsToPolygons, gridFromRects } from './cells';

/** Twice the signed area of a ring (CCW > 0), exact for integer coordinates up to ~1e7. */
export function ringArea2(ring: readonly Vec2[]): number {
  let s = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i] as Vec2;
    const b = ring[(i + 1) % n] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Signed area of a ring in mm² (CCW positive). */
export function ringSignedArea(ring: readonly Vec2[]): number {
  return ringArea2(ring) / 2;
}

/** Area in mm²: |outer| − Σ|holes| (orientation-independent). */
export function polygonArea(p: Polygon): number {
  let a = Math.abs(ringArea2(p.outer));
  for (const h of p.holes ?? []) a -= Math.abs(ringArea2(h));
  const r = a / 2;
  return r === 0 ? 0 : r;
}

/** Removes consecutive duplicates (incl. a duplicated closing vertex). */
export function dedupeRing(ring: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1) {
    const f = out[0] as Vec2;
    const l = out[out.length - 1] as Vec2;
    if (f.x === l.x && f.y === l.y) out.pop();
    else break;
  }
  return out;
}

/** Removes vertices lying on the straight line between their neighbours (exact integer test). */
export function removeCollinear(ring: readonly Vec2[]): Vec2[] {
  let pts = dedupeRing(ring);
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const out: Vec2[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n] as Vec2;
      const b = pts[i] as Vec2;
      const c = pts[(i + 1) % n] as Vec2;
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (cross === 0) changed = true;
      else out.push(b);
    }
    pts = out;
  }
  return pts;
}

function ringIsRectilinear(ring: readonly Vec2[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i] as Vec2;
    const b = ring[(i + 1) % n] as Vec2;
    if (a.x !== b.x && a.y !== b.y) return false;
  }
  return true;
}

/** All edges (outer and holes) axis-parallel. */
export function isRectilinear(p: Polygon): boolean {
  if (!ringIsRectilinear(p.outer)) return false;
  for (const h of p.holes ?? []) if (!ringIsRectilinear(h)) return false;
  return true;
}

/** Bounding box of the outer ring. */
export function polygonBBox(p: Polygon): Rect {
  const f = p.outer[0];
  if (!f) throw new InvariantError('polygonBBox: leerer Umriss');
  let x0 = f.x;
  let y0 = f.y;
  let x1 = f.x;
  let y1 = f.y;
  for (const v of p.outer) {
    if (v.x < x0) x0 = v.x;
    if (v.y < y0) y0 = v.y;
    if (v.x > x1) x1 = v.x;
    if (v.y > y1) y1 = v.y;
  }
  return { x0, y0, x1, y1 };
}

/**
 * Edges of the outer ring in CCW order. A CCW input keeps its vertex order (edge i = input edge i,
 * zero-length edges skipped); a CW input is reversed.
 */
export function polygonEdges(p: Polygon): Segment[] {
  const ring = ringArea2(p.outer) < 0 ? [...p.outer].reverse() : p.outer;
  const out: Segment[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i] as Vec2;
    const b = ring[(i + 1) % n] as Vec2;
    if (a.x !== b.x || a.y !== b.y) out.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
  }
  return out;
}

function onSegment(pt: Vec2, a: Vec2, b: Vec2): boolean {
  const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);
  if (cross !== 0) return false;
  return pt.x >= Math.min(a.x, b.x) && pt.x <= Math.max(a.x, b.x) && pt.y >= Math.min(a.y, b.y) && pt.y <= Math.max(a.y, b.y);
}

/** Point in polygon (closed: points on the outer or a hole boundary count as inside). */
export function pointInPolygon(pt: Vec2, p: Polygon): boolean {
  const rings = [p.outer, ...(p.holes ?? [])];
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      if (onSegment(pt, r[i] as Vec2, r[(i + 1) % r.length] as Vec2)) return true;
    }
  }
  let inside = false;
  for (const r of rings) {
    const n = r.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = r[i] as Vec2;
      const b = r[j] as Vec2;
      if (a.y > pt.y !== b.y > pt.y) {
        const xi = a.x + ((pt.y - a.y) * (b.x - a.x)) / (b.y - a.y);
        if (pt.x < xi) inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * Rectilinear union of rectangles as ONE polygon (outer CCW, holes CW, collinear points removed,
 * normalised). Throws InvariantError if the union is empty or not 4-connected (use rectsToPolygons).
 */
export function rectsToPolygon(rs: readonly Rect[]): Polygon {
  const ps = rectsToPolygons(rs);
  if (ps.length !== 1) throw new InvariantError(`rectsToPolygon: Vereinigung hat ${ps.length} Komponenten (erwartet 1)`);
  return ps[0] as Polygon;
}

/** Rectilinear union of rectangles as polygons, one per 4-connected component, sorted by area desc. */
export function rectsToPolygons(rs: readonly Rect[]): Polygon[] {
  const valid = rs.filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
  if (!valid.length) return [];
  return cellsToPolygons(gridFromRects(valid));
}

function cmpPt(a: Vec2, b: Vec2): number {
  return a.x - b.x || a.y - b.y;
}

function rotateToMin(ring: Vec2[]): Vec2[] {
  if (!ring.length) return ring;
  let k = 0;
  for (let i = 1; i < ring.length; i++) if (cmpPt(ring[i] as Vec2, ring[k] as Vec2) < 0) k = i;
  return [...ring.slice(k), ...ring.slice(0, k)];
}

/**
 * Canonical form: consecutive/closing duplicates removed, outer CCW, holes CW, each ring starting at its
 * lexicographically smallest vertex (x, then y), degenerate holes dropped, holes sorted by start vertex.
 */
export function normalizePolygon(p: Polygon): Polygon {
  let outer = dedupeRing(p.outer);
  if (ringArea2(outer) < 0) outer.reverse();
  outer = rotateToMin(outer);
  const holes: Vec2[][] = [];
  for (const h of p.holes ?? []) {
    let r = dedupeRing(h);
    if (r.length < 3 || ringArea2(r) === 0) continue;
    if (ringArea2(r) > 0) r.reverse();
    r = rotateToMin(r);
    holes.push(r);
  }
  holes.sort((a, b) => cmpPt(a[0] as Vec2, b[0] as Vec2));
  return holes.length ? { outer, holes } : { outer };
}

/** Polygon of a rectangle (CCW from (x0, y0)). */
export function rectToPolygon(r: Rect): Polygon {
  return {
    outer: [
      { x: r.x0, y: r.y0 },
      { x: r.x1, y: r.y0 },
      { x: r.x1, y: r.y1 },
      { x: r.x0, y: r.y1 },
    ],
  };
}

/** Area centroid of the polygon (holes subtracted); not rounded. */
export function polygonCentroid(p: Polygon): { x: number; y: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  const add = (ring: readonly Vec2[], sign: number) => {
    const s = ringArea2(ring) < 0 ? -sign : sign;
    for (let i = 0; i < ring.length; i++) {
      const p0 = ring[i] as Vec2;
      const p1 = ring[(i + 1) % ring.length] as Vec2;
      const c = (p0.x * p1.y - p1.x * p0.y) * s;
      a += c;
      cx += (p0.x + p1.x) * c;
      cy += (p0.y + p1.y) * c;
    }
  };
  add(p.outer, 1);
  for (const h of p.holes ?? []) add(h, -1);
  if (a === 0) throw new InvariantError('polygonCentroid: Fläche 0');
  return { x: cx / (3 * a), y: cy / (3 * a) };
}
