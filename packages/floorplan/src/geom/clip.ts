/**
 * Adapter for non-rectilinear polygon operations. The ONLY file that imports the Clipper2 port
 * (module-contracts §0.2; package `clipper2-ts`, see design/rfc/000-dependency-versions.md).
 * Integer mm in, integer mm out; outputs are normalised (outer CCW, holes CW) and sorted by area desc.
 */
import { Clipper, Clipper64, ClipType, EndType, FillRule, JoinType, PolyTree64, type Path64, type Paths64 } from 'clipper2-ts';
import type { Interval, Mm, Polygon, Vec2 } from '@/model';
import { InvariantError } from '@/core';
import { cellsToPolygons, emptyGrid, paintRect } from './cells';
import { mergeIntervals } from './interval';
import { normalizePolygon, polygonArea, polygonBBox, removeCollinear, ringArea2 } from './polygon';

type PolyNode = PolyTree64 & { poly: Path64 | null; count: number; child(i: number): PolyNode };

function ringToPath(r: readonly Vec2[]): Path64 {
  return r.map((v) => ({ x: v.x, y: v.y }));
}

/** Rings of a polygon as Clipper paths with outer CCW (positive) and holes CW. */
function toPaths(p: Polygon): Paths64 {
  const n = normalizePolygon(p);
  if (n.outer.length < 3) return [];
  return [ringToPath(n.outer), ...(n.holes ?? []).map(ringToPath)];
}

function pathToRing(path: Path64): Vec2[] {
  return removeCollinear(path.map((pt) => ({ x: Math.round(pt.x), y: Math.round(pt.y) })));
}

function sortPolys(ps: Polygon[]): Polygon[] {
  return ps.sort((a, b) => polygonArea(b) - polygonArea(a) || (a.outer[0] as Vec2).x - (b.outer[0] as Vec2).x || (a.outer[0] as Vec2).y - (b.outer[0] as Vec2).y);
}

function treeToPolygons(tree: PolyNode): Polygon[] {
  const out: Polygon[] = [];
  const visitOuter = (node: PolyNode) => {
    const outer = node.poly ? pathToRing(node.poly) : [];
    const holes: Vec2[][] = [];
    for (let i = 0; i < node.count; i++) {
      const h = node.child(i);
      if (h.poly) {
        const ring = pathToRing(h.poly);
        if (ring.length >= 3 && ringArea2(ring) !== 0) holes.push(ring);
      }
      for (let k = 0; k < h.count; k++) visitOuter(h.child(k)); // islands inside holes
    }
    if (outer.length >= 3 && ringArea2(outer) !== 0) out.push(normalizePolygon(holes.length ? { outer, holes } : { outer }));
  };
  for (let i = 0; i < tree.count; i++) visitOuter(tree.child(i));
  return sortPolys(out);
}

function boolean(ct: ClipType, subj: Paths64, clip: Paths64): Polygon[] {
  const c = new Clipper64();
  if (subj.length) c.addSubject(subj);
  if (clip.length) c.addClip(clip);
  const tree = new PolyTree64() as PolyNode;
  c.execute(ct, FillRule.NonZero, tree);
  return treeToPolygons(tree);
}

/**
 * Offset of a polygon: d > 0 grows, d < 0 shrinks (holes behave accordingly). 'miter' uses a miter limit
 * of 2 (exact for right angles), 'square' squares off convex corners.
 */
export function offsetPolygon(p: Polygon, d: Mm, join: 'miter' | 'square' = 'miter'): Polygon[] {
  const paths = toPaths(p);
  if (!paths.length) return [];
  if (d === 0) return boolean(ClipType.Union, paths, []);
  const jt = join === 'miter' ? JoinType.Miter : JoinType.Square;
  const solution = Clipper.inflatePaths(paths, d, jt, EndType.Polygon, 2);
  return boolean(ClipType.Union, solution, []);
}

export function clipIntersection(a: Polygon, b: Polygon): Polygon[] {
  return boolean(ClipType.Intersection, toPaths(a), toPaths(b));
}

export function clipUnion(ps: readonly Polygon[]): Polygon[] {
  return boolean(ClipType.Union, ps.flatMap(toPaths), []);
}

export function clipDifference(a: Polygon, b: Polygon): Polygon[] {
  return boolean(ClipType.Difference, toPaths(a), toPaths(b));
}

/** Inside x-intervals of the polygon on the horizontal line y (even-odd over all rings; y must avoid vertices). */
function crossSection(rings: readonly Vec2[][], y: number): Interval[] {
  const xs: number[] = [];
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Vec2;
      const b = r[(i + 1) % r.length] as Vec2;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
  }
  xs.sort((p, q) => p - q);
  const out: Interval[] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push({ lo: xs[i] as number, hi: xs[i + 1] as number });
  return out;
}

/**
 * Inner rectilinear approximation on a `grid` (N1, architektur-generator §4.2): the union of all grid cells
 * (aligned to multiples of `grid`) lying completely inside p; largest 4-connected component.
 * lossMm2 = area(p) − area(poly). Exact for rectilinear input already on the grid (loss 0).
 */
export function innerRectilinearApprox(p: Polygon, grid: Mm): { poly: Polygon; lossMm2: number } {
  if (!(grid > 0) || !Number.isInteger(grid)) throw new InvariantError(`innerRectilinearApprox: Raster ${grid} ungültig`);
  const n = normalizePolygon(p);
  if (n.outer.length < 3) return { poly: { outer: [] }, lossMm2: 0 };
  const rings = [n.outer, ...(n.holes ?? [])];
  const bb = polygonBBox(n);
  const gx0 = Math.floor(bb.x0 / grid) * grid;
  const gy0 = Math.floor(bb.y0 / grid) * grid;
  const gx1 = Math.ceil(bb.x1 / grid) * grid;
  const gy1 = Math.ceil(bb.y1 / grid) * grid;
  const nx = (gx1 - gx0) / grid;
  const ny = (gy1 - gy0) / grid;
  const xs = Array.from({ length: nx + 1 }, (_, i) => gx0 + i * grid);
  const ys = Array.from({ length: ny + 1 }, (_, j) => gy0 + j * grid);
  const g = emptyGrid(xs, ys);
  const edges = rings.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length] as Vec2] as const));
  for (let j = 0; j < ny; j++) {
    const ya = gy0 + j * grid;
    const yb = ya + grid;
    // x-intervals where some edge passes through the open band interior
    const blocked: Interval[] = [];
    for (const [a, b] of edges) {
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      if (hi <= ya || lo >= yb) continue; // no part strictly inside the band
      if (a.y === b.y) continue; // horizontal edge strictly inside band would have lo > ya: handled below
      const t0 = (Math.max(lo, ya) - a.y) / (b.y - a.y);
      const t1 = (Math.min(hi, yb) - a.y) / (b.y - a.y);
      const xa = a.x + t0 * (b.x - a.x);
      const xb = a.x + t1 * (b.x - a.x);
      blocked.push({ lo: Math.min(xa, xb), hi: Math.max(xa, xb) });
    }
    for (const [a, b] of edges) {
      if (a.y === b.y && a.y > ya && a.y < yb) blocked.push({ lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
    }
    const merged = mergeIntervals(blocked);
    const inside = crossSection(rings, (ya + yb) / 2);
    for (let i = 0; i < nx; i++) {
      const xa = gx0 + i * grid;
      const xb = xa + grid;
      // blocked if an edge crosses the open cell (xa, xb) – degenerate (vertical) pieces strictly inside too
      let hit = false;
      for (const m of merged) {
        if (m.lo >= xb) break;
        if (m.hi > xa && m.lo < xb && (m.hi > m.lo || (m.lo > xa && m.lo < xb))) {
          hit = true;
          break;
        }
      }
      if (hit) continue;
      const xc = (xa + xb) / 2;
      if (inside.some((iv) => iv.lo <= xc && xc <= iv.hi)) paintRect(g, { x0: xa, y0: ya, x1: xb, y1: yb }, 1);
    }
  }
  const polys = cellsToPolygons(g);
  const poly = polys[0] ?? { outer: [] };
  const lossMm2 = polygonArea(n) - (poly.outer.length ? polygonArea(poly) : 0);
  return { poly, lossMm2: lossMm2 === 0 ? 0 : lossMm2 };
}
