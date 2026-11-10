/**
 * Internal: compressed cell grids for exact rectilinear operations (union, boundary tracing,
 * erosion, maximal rectangles). Not exported through the barrel.
 */
import type { Polygon, Rect, Vec2 } from '@/model';
import { normalizePolygon, removeCollinear, ringArea2 } from './polygon';

export interface CellGrid {
  xs: number[];
  ys: number[];
  nx: number;
  ny: number;
  /** occ[j * nx + i] = 1 ⇔ cell [xs[i], xs[i+1]] × [ys[j], ys[j+1]] is inside */
  occ: Uint8Array;
}

export function uniqSorted(v: number[]): number[] {
  const s = [...v].sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of s) if (out[out.length - 1] !== x) out.push(x);
  return out;
}

function indexOf(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const x = arr[m] as number;
    if (x === v) return m;
    if (x < v) lo = m + 1;
    else hi = m - 1;
  }
  return -1;
}

export function emptyGrid(xs: number[], ys: number[]): CellGrid {
  const nx = Math.max(0, xs.length - 1);
  const ny = Math.max(0, ys.length - 1);
  return { xs, ys, nx, ny, occ: new Uint8Array(nx * ny) };
}

/** Marks the cells of rectangle r (whose coordinates must be grid lines) with value v. */
export function paintRect(g: CellGrid, r: Rect, v: 0 | 1): void {
  const i0 = indexOf(g.xs, r.x0);
  const i1 = indexOf(g.xs, r.x1);
  const j0 = indexOf(g.ys, r.y0);
  const j1 = indexOf(g.ys, r.y1);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) g.occ[j * g.nx + i] = v;
}

export function gridFromRects(rs: readonly Rect[], extraXs: number[] = [], extraYs: number[] = []): CellGrid {
  const xs = uniqSorted([...rs.flatMap((r) => [r.x0, r.x1]), ...extraXs]);
  const ys = uniqSorted([...rs.flatMap((r) => [r.y0, r.y1]), ...extraYs]);
  const g = emptyGrid(xs, ys);
  for (const r of rs) if (r.x1 > r.x0 && r.y1 > r.y0) paintRect(g, r, 1);
  return g;
}

/** Cell grid of a RECTILINEAR polygon (even-odd over all rings, holes subtract). */
export function gridFromPolygon(p: Polygon, extraXs: number[] = [], extraYs: number[] = []): CellGrid {
  const rings = [p.outer, ...(p.holes ?? [])];
  const pts = rings.flat();
  const xs = uniqSorted([...pts.map((v) => v.x), ...extraXs]);
  const ys = uniqSorted([...pts.map((v) => v.y), ...extraYs]);
  const g = emptyGrid(xs, ys);
  // vertical edges
  const vEdges: { x: number; ylo: number; yhi: number }[] = [];
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Vec2;
      const b = r[(i + 1) % r.length] as Vec2;
      if (a.x === b.x && a.y !== b.y) vEdges.push({ x: a.x, ylo: Math.min(a.y, b.y), yhi: Math.max(a.y, b.y) });
    }
  }
  for (let j = 0; j < g.ny; j++) {
    const yc = ((g.ys[j] as number) + (g.ys[j + 1] as number)) / 2;
    const cross = vEdges.filter((e) => e.ylo < yc && e.yhi > yc).map((e) => e.x).sort((a, b) => a - b);
    for (let i = 0; i < g.nx; i++) {
      const xc = ((g.xs[i] as number) + (g.xs[i + 1] as number)) / 2;
      let c = 0;
      for (const x of cross) if (x < xc) c++;
      if (c % 2 === 1) g.occ[j * g.nx + i] = 1;
    }
  }
  return g;
}

export function cellAt(g: CellGrid, i: number, j: number): number {
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return 0;
  return g.occ[j * g.nx + i] as number;
}

export function occupiedArea(g: CellGrid): number {
  let a = 0;
  for (let j = 0; j < g.ny; j++) {
    const h = (g.ys[j + 1] as number) - (g.ys[j] as number);
    for (let i = 0; i < g.nx; i++) if (g.occ[j * g.nx + i]) a += ((g.xs[i + 1] as number) - (g.xs[i] as number)) * h;
  }
  return a;
}

/** 4-connected component labels (−1 = empty), deterministic scan order. */
export function components(g: CellGrid): { label: Int32Array; count: number } {
  const label = new Int32Array(g.nx * g.ny).fill(-1);
  let count = 0;
  const stack: number[] = [];
  for (let k = 0; k < g.nx * g.ny; k++) {
    if (!g.occ[k] || label[k] !== -1) continue;
    label[k] = count;
    stack.push(k);
    while (stack.length) {
      const c = stack.pop() as number;
      const i = c % g.nx;
      const j = (c - i) / g.nx;
      const nb: [number, number][] = [
        [i + 1, j],
        [i - 1, j],
        [i, j + 1],
        [i, j - 1],
      ];
      for (const [a, b] of nb) {
        if (a < 0 || b < 0 || a >= g.nx || b >= g.ny) continue;
        const q = b * g.nx + a;
        if (g.occ[q] && label[q] === -1) {
          label[q] = count;
          stack.push(q);
        }
      }
    }
    count++;
  }
  return { label, count };
}

// Directions: 0 = E(+x), 1 = N(+y), 2 = W(−x), 3 = S(−y)
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

interface DEdge {
  i: number;
  j: number;
  dir: number;
  /** occupied cell index on the left */
  cell: number;
  used: boolean;
}

/**
 * Traces the boundary of the occupied cells into rings with the interior on the left (outer CCW, holes CW),
 * 4-connectivity convention (left turn preferred at pinch vertices). Returns polygons per component.
 */
export function cellsToPolygons(g: CellGrid): Polygon[] {
  const { nx, ny } = g;
  const W = nx + 1;
  const edgesFrom = new Map<number, DEdge[]>();
  const all: DEdge[] = [];
  const add = (i: number, j: number, dir: number, cell: number) => {
    const e: DEdge = { i, j, dir, cell, used: false };
    all.push(e);
    const k = j * W + i;
    const l = edgesFrom.get(k);
    if (l) l.push(e);
    else edgesFrom.set(k, [e]);
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (!g.occ[c]) continue;
      if (!cellAt(g, i, j - 1)) add(i, j, 0, c); // bottom, +x
      if (!cellAt(g, i + 1, j)) add(i + 1, j, 1, c); // right, +y
      if (!cellAt(g, i, j + 1)) add(i + 1, j + 1, 2, c); // top, −x
      if (!cellAt(g, i - 1, j)) add(i, j + 1, 3, c); // left, −y
    }
  }
  const { label } = components(g);
  const rings: { pts: Vec2[]; comp: number }[] = [];
  for (const start of all) {
    if (start.used) continue;
    const verts: Vec2[] = [];
    let e: DEdge = start;
    for (;;) {
      e.used = true;
      verts.push({ x: g.xs[e.i] as number, y: g.ys[e.j] as number });
      const ei = e.i + (DX[e.dir] as number);
      const ej = e.j + (DY[e.dir] as number);
      const cands = (edgesFrom.get(ej * W + ei) ?? []).filter((x) => !x.used);
      if (!cands.length) break;
      // prefer left turn, then straight, then right
      const pref = [(e.dir + 1) % 4, e.dir, (e.dir + 3) % 4];
      let next: DEdge | undefined;
      for (const d of pref) {
        next = cands.find((x) => x.dir === d);
        if (next) break;
      }
      if (!next) break;
      e = next;
    }
    const pts = removeCollinear(verts);
    if (pts.length >= 4) rings.push({ pts, comp: label[start.cell] as number });
  }
  const byComp = new Map<number, { outer: Vec2[] | null; holes: Vec2[][] }>();
  for (const r of rings) {
    let entry = byComp.get(r.comp);
    if (!entry) {
      entry = { outer: null, holes: [] };
      byComp.set(r.comp, entry);
    }
    if (ringArea2(r.pts) > 0) entry.outer = r.pts;
    else entry.holes.push(r.pts);
  }
  const polys: Polygon[] = [];
  for (const c of [...byComp.keys()].sort((a, b) => a - b)) {
    const e = byComp.get(c);
    if (!e?.outer) continue;
    polys.push(normalizePolygon(e.holes.length ? { outer: e.outer, holes: e.holes } : { outer: e.outer }));
  }
  const area = (p: Polygon) => ringArea2(p.outer) + (p.holes ?? []).reduce((s, h) => s + ringArea2(h), 0);
  polys.sort((a, b) => area(b) - area(a) || (a.outer[0] as Vec2).x - (b.outer[0] as Vec2).x || (a.outer[0] as Vec2).y - (b.outer[0] as Vec2).y);
  return polys;
}

/** Deterministic partition of the occupied cells into rectangles (row runs merged vertically). */
export function gridToRects(g: CellGrid): Rect[] {
  const out: Rect[] = [];
  let open = new Map<string, Rect>();
  for (let j = 0; j < g.ny; j++) {
    const runs: [number, number][] = [];
    let i = 0;
    while (i < g.nx) {
      if (!g.occ[j * g.nx + i]) {
        i++;
        continue;
      }
      const s = i;
      while (i < g.nx && g.occ[j * g.nx + i]) i++;
      runs.push([s, i]);
    }
    const next = new Map<string, Rect>();
    for (const [a, b] of runs) {
      const key = `${a}:${b}`;
      const prev = open.get(key);
      if (prev) {
        prev.y1 = g.ys[j + 1] as number;
        next.set(key, prev);
        open.delete(key);
      } else {
        next.set(key, { x0: g.xs[a] as number, y0: g.ys[j] as number, x1: g.xs[b] as number, y1: g.ys[j + 1] as number });
      }
    }
    for (const r of open.values()) out.push(r);
    open = next;
  }
  for (const r of open.values()) out.push(r);
  return out.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/** 2D prefix sums over occupied cell COUNTS, for O(1) "rectangle fully occupied" tests. */
export function prefixCounts(g: CellGrid): (i0: number, j0: number, i1: number, j1: number) => number {
  const W = g.nx + 1;
  const ps = new Int32Array((g.nx + 1) * (g.ny + 1));
  for (let j = 0; j < g.ny; j++) {
    for (let i = 0; i < g.nx; i++) {
      ps[(j + 1) * W + (i + 1)] =
        (g.occ[j * g.nx + i] as number) + (ps[j * W + (i + 1)] as number) + (ps[(j + 1) * W + i] as number) - (ps[j * W + i] as number);
    }
  }
  // number of occupied cells in [i0, i1) × [j0, j1)
  return (i0, j0, i1, j1) =>
    (ps[j1 * W + i1] as number) - (ps[j0 * W + i1] as number) - (ps[j1 * W + i0] as number) + (ps[j0 * W + i0] as number);
}
