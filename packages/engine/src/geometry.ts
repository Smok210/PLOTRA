import type { Point2 } from './types.js';

export type V = Point2;
export const EPS = 1e-9;

export const v = (x: number, y: number): V => ({ x, y });
export const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: V, s: number): V => ({ x: a.x * s, y: a.y * s });
export const dot = (a: V, b: V): number => a.x * b.x + a.y * b.y;
export const cross = (a: V, b: V): number => a.x * b.y - a.y * b.x;
export const len = (a: V): number => Math.hypot(a.x, a.y);
export const dist = (a: V, b: V): number => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: V): V => {
  const l = len(a);
  return l < EPS ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
/** Left normal (CCW 90°). */
export const perp = (a: V): V => ({ x: -a.y, y: a.x });
export const lerp = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const round = (n: number, d = 3): number => {
  const f = Math.pow(10, d);
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
export const roundPt = (p: V, d = 3): V => ({ x: round(p.x, d), y: round(p.y, d) });

export const deg2rad = (d: number): number => (d * Math.PI) / 180;

export function rotate(p: V, deg: number, origin: V = { x: 0, y: 0 }): V {
  if (!deg) return { x: p.x, y: p.y };
  const a = deg2rad(deg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c };
}

/** Signed area (positive = counter-clockwise). */
export function signedArea(poly: V[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export const polygonArea = (poly: V[]): number => Math.abs(signedArea(poly));

export function centroid(poly: V[]): V {
  const a = signedArea(poly);
  if (Math.abs(a) < EPS) {
    const s = poly.reduce((acc, p) => add(acc, p), v(0, 0));
    return mul(s, 1 / Math.max(1, poly.length));
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export function ensureCCW(poly: V[]): V[] {
  return signedArea(poly) < 0 ? [...poly].reverse() : [...poly];
}

/** Remove duplicate consecutive points, closing duplicates and (almost) collinear vertices. */
export function cleanPolygon(poly: V[], tol = 1e-3): V[] {
  let pts = poly.filter((p, i) => dist(p, poly[(i + 1) % poly.length]) > tol);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      const d1 = norm(sub(b, a));
      const d2 = norm(sub(c, b));
      if (Math.abs(cross(d1, d2)) < 0.01 && dot(d1, d2) > 0) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

export function pointInPolygon(p: V, poly: V[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function distPointSegment(p: V, a: V, b: V): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < EPS) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, add(a, mul(ab, t)));
}

export function distToPolygonBoundary(p: V, poly: V[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distPointSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/** Inside or within `tol` of the boundary. */
export function pointInPolygonTol(p: V, poly: V[], tol = 0.05): boolean {
  return pointInPolygon(p, poly) || distToPolygonBoundary(p, poly) <= tol;
}

function segIntersect(a: V, b: V, c: V, d: V): boolean {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  return d1 * d2 < -EPS && d3 * d4 < -EPS;
}

export function segmentDistance(a: V, b: V, c: V, d: V): number {
  if (segIntersect(a, b, c, d)) return 0;
  return Math.min(distPointSegment(a, c, d), distPointSegment(b, c, d), distPointSegment(c, a, b), distPointSegment(d, a, b));
}

/** Minimum distance between two simple polygons (0 if they overlap). */
export function polygonDistance(p: V[], q: V[]): number {
  if (pointInPolygon(p[0], q) || pointInPolygon(q[0], p)) return 0;
  let d = Infinity;
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      d = Math.min(d, segmentDistance(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length]));
      if (d === 0) return 0;
    }
  }
  return d;
}

/** Polygon (CCW) is fully contained in `outer` (with tolerance), and no vertex of `outer` lies strictly inside it. */
export function polygonInside(inner: V[], outer: V[], tol = 0.05): boolean {
  for (const p of inner) if (!pointInPolygonTol(p, outer, tol)) return false;
  for (const o of outer) {
    if (pointInPolygon(o, inner) && distToPolygonBoundary(o, inner) > tol) return false;
  }
  // edge midpoints (concave outer polygons)
  for (let i = 0; i < inner.length; i++) {
    const m = lerp(inner[i], inner[(i + 1) % inner.length], 0.5);
    if (!pointInPolygonTol(m, outer, tol)) return false;
  }
  return true;
}

function lineIntersection(p: V, d: V, q: V, e: V): V | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), e) / den;
  return add(p, mul(d, t));
}

/**
 * Inward offset (inset) of a polygon by distance d using mitred edge offsets.
 * Edges that collapse are removed iteratively. Returns null if the polygon vanishes.
 * Result keeps an `edgeIndex` map (index of the input edge for each inset edge) via the second return value.
 */
export function insetPolygon(polyIn: V[], d: number): { polygon: V[]; edgeSource: number[] } | null {
  let poly = ensureCCW(polyIn);
  let src = poly.map((_, i) => i);
  if (d <= 0) return { polygon: poly, edgeSource: src };
  for (let iter = 0; iter < 64; iter++) {
    const n = poly.length;
    if (n < 3) return null;
    const lines = poly.map((p, i) => {
      const q = poly[(i + 1) % n];
      const dir = norm(sub(q, p));
      return { p: add(p, mul(perp(dir), d)), dir };
    });
    const out: V[] = [];
    for (let i = 0; i < n; i++) {
      const prev = lines[(i - 1 + n) % n];
      const cur = lines[i];
      const x = lineIntersection(prev.p, prev.dir, cur.p, cur.dir);
      out.push(x ?? cur.p);
    }
    // detect collapsed / reversed edges
    let bad = -1;
    let worst = Infinity;
    for (let i = 0; i < n; i++) {
      const a = out[i];
      const b = out[(i + 1) % n];
      const proj = dot(sub(b, a), lines[i].dir);
      if (proj < 1e-6 && proj < worst) {
        worst = proj;
        bad = i;
      }
    }
    if (bad < 0) {
      if (signedArea(out) <= 1e-6) return null;
      // reject self-intersecting results
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          if (segIntersect(out[i], out[(i + 1) % n], out[j], out[(j + 1) % n])) return null;
        }
      }
      return { polygon: out, edgeSource: src };
    }
    poly = poly.filter((_, i) => i !== (bad + 1) % n);
    // removing vertex bad+1 merges edges bad and bad+1 -> the edge from poly[bad] to poly[bad+2]
    // which is not parallel to either; instead we drop the collapsed edge by intersecting neighbours.
    // Re-derive: recompute from lines without edge `bad`.
    const keep = lines.filter((_, i) => i !== bad);
    const keepSrc = src.filter((_, i) => i !== bad);
    if (keep.length < 3) return null;
    // reconstruct a polygon whose offset lines are `keep` at distance d: shift lines back by -d
    const rebuilt: V[] = [];
    for (let i = 0; i < keep.length; i++) {
      const prev = keep[(i - 1 + keep.length) % keep.length];
      const cur = keep[i];
      const pp = sub(prev.p, mul(perp(prev.dir), d));
      const cp = sub(cur.p, mul(perp(cur.dir), d));
      const x = lineIntersection(pp, prev.dir, cp, cur.dir);
      if (!x) return null;
      rebuilt.push(x);
    }
    poly = rebuilt;
    src = keepSrc;
  }
  return null;
}

export function polylineLength(pts: V[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

/**
 * Offset an open polyline sideways by d (positive = left) with mitred joins.
 */
/** Versatz einer Polylinie um d (links positiv); `d` je Segment möglich (Tiefe je Schenkel), Ecken als Schnitt der Versatzlinien */
export function offsetPolyline(pts: V[], dist0: number | readonly number[]): V[] {
  const dOf = (i: number): number => (typeof dist0 === 'number' ? dist0 : dist0.length ? dist0[Math.min(i, dist0.length - 1)] : 0);
  const allZero = typeof dist0 === 'number' ? Math.abs(dist0) < EPS : dist0.every((x) => Math.abs(x) < EPS);
  if (allZero || pts.length < 2) return pts.map((p) => ({ ...p }));
  const closed = pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6;
  const base = closed ? pts.slice(0, -1) : pts;
  const n = base.length;
  const segs = closed ? n : n - 1;
  const lines: { p: V; dir: V }[] = [];
  for (let i = 0; i < segs; i++) {
    const a = base[i];
    const b = base[(i + 1) % n];
    const dir = norm(sub(b, a));
    lines.push({ p: add(a, mul(perp(dir), dOf(i))), dir });
  }
  const out: V[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && i === 0) {
      out.push(lines[0].p);
      continue;
    }
    if (!closed && i === n - 1) {
      out.push(add(base[n - 1], mul(perp(lines[segs - 1].dir), dOf(segs - 1))));
      continue;
    }
    const prev = lines[(i - 1 + segs) % segs];
    const cur = lines[i % segs];
    out.push(lineIntersection(prev.p, prev.dir, cur.p, cur.dir) ?? cur.p);
  }
  if (closed) out.push({ ...out[0] });
  return out;
}

/** Oriented rectangle around segment a-b (extended by extA/extB along the axis), width w, centred. CCW. */
export function segmentRect(a: V, b: V, w: number, extA = 0, extB = 0): V[] {
  const dir = norm(sub(b, a));
  const n = perp(dir);
  const a2 = sub(a, mul(dir, extA));
  const b2 = add(b, mul(dir, extB));
  const h = w / 2;
  return [sub(a2, mul(n, h)), sub(b2, mul(n, h)), add(b2, mul(n, h)), add(a2, mul(n, h))];
}

/** Convex polygon clip (Sutherland–Hodgman): subject clipped by convex CCW `clip`. */
export function clipPolygon(subject: V[], clip: V[]): V[] {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const inside = (p: V) => cross(sub(b, a), sub(p, a)) >= -1e-9;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j];
      const q = input[(j + 1) % input.length];
      const pi = inside(p);
      const qi = inside(q);
      if (pi) out.push(p);
      if (pi !== qi) {
        const x = lineIntersection(p, sub(q, p), a, sub(b, a));
        if (x) out.push(x);
      }
    }
  }
  return out;
}

export function bbox(pts: V[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

/** Distance from p along dir until the polygon boundary is hit (Infinity if never). */
export function rayCast(p: V, dir: V, poly: V[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const e = sub(b, a);
    const den = cross(dir, e);
    if (Math.abs(den) < 1e-12) continue;
    const t = cross(sub(a, p), e) / den;
    const u = cross(sub(a, p), dir) / den;
    if (t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}

/** Interior angle (degrees) at vertex b of a CCW polygon a-b-c. */
export function interiorAngle(a: V, b: V, c: V): number {
  const d1 = norm(sub(a, b));
  const d2 = norm(sub(c, b));
  let ang = Math.atan2(cross(d2, d1), dot(d1, d2)) * (180 / Math.PI);
  if (ang < 0) ang += 360;
  return ang;
}

/** Angle (degrees) of the longest edge of a polygon. */
export function dominantAngle(poly: V[]): number {
  let best = 0;
  let ang = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const l = dist(a, b);
    if (l > best) {
      best = l;
      ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    }
  }
  return ang;
}

/**
 * Cut narrow protrusions ("ears") off a polygon, e.g. the access strip of a flag lot or a small added parcel: a chain
 * of vertices between two reflex corners that lie closer together than `maxWidth`. No building fits on such a strip,
 * but it breaks the generation: the zone inset collapses there (micro edges, no per-edge street inset) and every
 * building line along that side is split. The result stays inside the input polygon; at most `maxLoss` of the area
 * is cut off in total.
 */
export function removeEars(polyIn: V[], maxWidth: number, maxLoss = 0.1): V[] {
  let poly = ensureCCW(polyIn);
  const area0 = polygonArea(poly);
  let lost = 0;
  for (let iter = 0; iter < 8; iter++) {
    const n = poly.length;
    if (n < 5) break;
    const reflex = poly.map((v, i) => cross(sub(v, poly[(i - 1 + n) % n]), sub(poly[(i + 1) % n], v)) < -1e-9);
    let best: { i: number; len: number; area: number } | null = null;
    for (let i = 0; i < n; i++) {
      if (!reflex[i]) continue;
      for (let len = 2; len <= Math.min(6, n - 3); len++) {
        const j = (i + len + 1) % n;
        if (!reflex[j]) continue;
        const a = poly[i];
        const b = poly[j];
        if (dist(a, b) >= maxWidth) continue;
        const chain = [a];
        for (let k = 1; k <= len; k++) chain.push(poly[(i + k) % n]);
        chain.push(b);
        const area = signedArea(chain);
        if (area <= 1e-6) continue; // not a protrusion
        // the chord must not cross the rest of the outline
        let crosses = false;
        for (let k = j; k !== i; k = (k + 1) % n) {
          const p = poly[k];
          const q = poly[(k + 1) % n];
          if (k === j || (k + 1) % n === i) continue; // edges touching the chord's ends
          if (segIntersect(a, b, p, q)) {
            crosses = true;
            break;
          }
        }
        if (crosses) continue;
        if (!best || area < best.area) best = { i, len, area };
      }
    }
    if (!best || lost + best.area > maxLoss * area0) break;
    lost += best.area;
    const drop = new Set<number>();
    for (let k = 1; k <= best.len; k++) drop.add((best.i + k) % n);
    poly = poly.filter((_, k) => !drop.has(k));
  }
  return poly;
}

/**
 * Reduce a polygon to at most maxVertices by removing convex vertices with the smallest cut-off
 * triangle (the result stays inside the input polygon).
 */
export function simplifyInside(polyIn: V[], maxVertices: number, maxLossFraction = 0.06): V[] {
  let poly = ensureCCW(polyIn);
  const total = polygonArea(poly);
  let lost = 0;
  while (poly.length > maxVertices) {
    let best = -1;
    let bestArea = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i - 1 + poly.length) % poly.length];
      const b = poly[i];
      const c = poly[(i + 1) % poly.length];
      const cr = cross(sub(b, a), sub(c, b));
      if (cr <= 0) continue; // reflex: removing would grow the polygon
      const ar = Math.abs(cr) / 2;
      if (ar < bestArea) {
        bestArea = ar;
        best = i;
      }
    }
    if (best < 0 || lost + bestArea > total * maxLossFraction) break;
    lost += bestArea;
    poly = poly.filter((_, i) => i !== best);
  }
  return poly;
}
