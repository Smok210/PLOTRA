import type { Axis, CutVar, GTreeNode, GuillotineTree, Mm, Rect, RoomRect, RoomType, Transform2 } from '@/model';
import { GRID_MM } from '@/model';
import { InvariantError } from '@/core';
import { applyD4Point, applyD4Rect, areaMm2, intersection, intersects } from '@/geom';

// =====================================================================================================================
// Partial derivation trees (expansion output)
// =====================================================================================================================

export type PNode =
  // lock: the pattern fixes the leaf's size along this axis (size spec min = max, e.g. the Flur of flurOver) – polish
  // keeps it (derive polishVals)
  | { k: 'leaf'; rect: Rect; tag: string; type: RoomType | null; rule: string; lock?: { axis: Axis; size: Mm }; range?: LeafRange }
  | { k: 'cut'; rect: Rect; axis: Axis; at: Mm; lo: PNode; hi: PNode; rule: string };

export function pLeaf(rect: Rect, tag: string, type: RoomType | null, rule: string): PNode {
  return { k: 'leaf', rect, tag, type, rule };
}

const lo = (r: Rect, a: Axis): Mm => (a === 'x' ? r.x0 : r.y0);
const hi = (r: Rect, a: Axis): Mm => (a === 'x' ? r.x1 : r.y1);

function sub(r: Rect, a: Axis, from: Mm, to: Mm): Rect {
  return a === 'x' ? { x0: from, y0: r.y0, x1: to, y1: r.y1 } : { x0: r.x0, y0: from, x1: r.x1, y1: to };
}

/**
 * Guillotine tree over pieces that tile `rect` exactly. Cut lines on the preferred axis are tried first (lowest
 * coordinate first). Throws InvariantError if the pieces are not guillotine-separable.
 */
export function buildGuillotine(rect: Rect, pieces: readonly PNode[], prefer: Axis | null, rule: string): PNode {
  if (pieces.length === 1) return pieces[0] as PNode;
  if (pieces.length === 0) throw new InvariantError('buildGuillotine: keine Teile');
  const axes: Axis[] = prefer === 'y' ? ['y', 'x'] : ['x', 'y'];
  for (const a of axes) {
    const cands = new Set<Mm>();
    for (const p of pieces) {
      const l = lo(p.rect, a);
      const h = hi(p.rect, a);
      if (l > lo(rect, a)) cands.add(l);
      if (h < hi(rect, a)) cands.add(h);
    }
    for (const c of [...cands].sort((x, y) => x - y)) {
      const loP: PNode[] = [];
      const hiP: PNode[] = [];
      let ok = true;
      for (const p of pieces) {
        if (hi(p.rect, a) <= c) loP.push(p);
        else if (lo(p.rect, a) >= c) hiP.push(p);
        else {
          ok = false;
          break;
        }
      }
      if (!ok || !loP.length || !hiP.length) continue;
      const rl = sub(rect, a, lo(rect, a), c);
      const rh = sub(rect, a, c, hi(rect, a));
      return { k: 'cut', rect, axis: a, at: c, lo: buildGuillotine(rl, loP, prefer, rule), hi: buildGuillotine(rh, hiP, prefer, rule), rule };
    }
  }
  throw new InvariantError('buildGuillotine: Teile sind nicht guillotine-trennbar');
}

/** All leaves of a partial tree (DFS order lo → hi). */
export function pLeaves(n: PNode, out: Extract<PNode, { k: 'leaf' }>[] = []): Extract<PNode, { k: 'leaf' }>[] {
  if (n.k === 'leaf') out.push(n);
  else {
    pLeaves(n.lo, out);
    pLeaves(n.hi, out);
  }
  return out;
}

function carveLeaf(rect: Rect, tag: string, type: RoomType | null, rule: string, voids: readonly Rect[]): PNode {
  const vs: Rect[] = [];
  for (const v of voids) {
    const i = intersection(rect, v);
    if (i) vs.push(i);
  }
  if (!vs.length) return pLeaf(rect, tag, type, rule);
  const v = vs[0] as Rect;
  if (v.x0 === rect.x0 && v.y0 === rect.y0 && v.x1 === rect.x1 && v.y1 === rect.y1) return pLeaf(rect, '', null, 'void');
  const cands: { a: Axis; c: Mm }[] = [];
  if (v.y0 > rect.y0) cands.push({ a: 'y', c: v.y0 });
  if (v.y1 < rect.y1) cands.push({ a: 'y', c: v.y1 });
  if (v.x0 > rect.x0) cands.push({ a: 'x', c: v.x0 });
  if (v.x1 < rect.x1) cands.push({ a: 'x', c: v.x1 });
  let best: { a: Axis; c: Mm; score: number } | null = null;
  for (const cd of cands) {
    const l = sub(rect, cd.a, lo(rect, cd.a), cd.c);
    const h = sub(rect, cd.a, cd.c, hi(rect, cd.a));
    const free = Math.max(intersects(l, v) ? 0 : areaMm2(l), intersects(h, v) ? 0 : areaMm2(h));
    if (!best || free > best.score) best = { ...cd, score: free };
  }
  if (!best) throw new InvariantError('carveLeaf: kein Schnitt');
  const l = sub(rect, best.a, lo(rect, best.a), best.c);
  const h = sub(rect, best.a, best.c, hi(rect, best.a));
  return { k: 'cut', rect, axis: best.a, at: best.c, lo: carveLeaf(l, tag, type, rule, voids), hi: carveLeaf(h, tag, type, rule, voids), rule: 'void-carve' };
}

/** Carves the voids (L-notches, interior shafts) out of room leaves: void pieces become leaves with tag ''. */
export function carveVoids(n: PNode, voids: readonly Rect[]): PNode {
  if (!voids.length) return n;
  // a leaf without void contact stays as it is (keeps its pattern lock)
  if (n.k === 'leaf') return n.tag === '' || !voids.some((v) => intersection(n.rect, v)) ? n : carveLeaf(n.rect, n.tag, n.type, n.rule, voids);
  return { ...n, lo: carveVoids(n.lo, voids), hi: carveVoids(n.hi, voids) };
}

// =====================================================================================================================
// Topology with cut variables (repair / polish)
// =====================================================================================================================

export interface TNode {
  leaf: boolean;
  axis: Axis;
  cut: number; // index into Topo.cuts (cut nodes)
  lo: number;
  hi: number;
  tag: string;
  type: RoomType | null;
  rule: string;
  /** leaf size fixed by the pattern along this axis (PNode lock) */
  lock?: { axis: Axis; size: Mm };
  /** Muster aus Plan (Dok. 131): Größenspanne des Musters je Achse, die Polish und Reparatur nicht verlassen */
  range?: LeafRange;
}

export interface TCut {
  id: string;
  axis: Axis;
  value: Mm;
  min: Mm;
  max: Mm;
  depth: number;
  fixed: boolean;
}

/** Edge expression of a leaf: cut index (≥ 0) or −1 for a constant. */
export interface EdgeExpr {
  v: number;
  c: Mm;
}

export interface Topo {
  box: Rect;
  nodes: TNode[];
  root: number;
  cuts: TCut[];
  leaves: number[];
  /** per node: [x0, y0, x1, y1] edge expressions (leaves only meaningful) */
  edges: EdgeExpr[][];
}

/** Cut variables keep this distance from the box and may move at most this far (repair/polish domain). */
const DOMAIN = 1500;

export function toTopo(root: PNode, box: Rect, voids: readonly Rect[]): Topo {
  const nodes: TNode[] = [];
  const cuts: TCut[] = [];
  const walk = (n: PNode, depth: number): number => {
    const idx = nodes.length;
    if (n.k === 'leaf') {
      const tn: TNode = { leaf: true, axis: 'x', cut: -1, lo: -1, hi: -1, tag: n.tag, type: n.type, rule: n.rule };
      if (n.lock) tn.lock = n.lock;
      if (n.range) tn.range = n.range;
      nodes.push(tn);
      return idx;
    }
    nodes.push({ leaf: false, axis: n.axis, cut: -1, lo: -1, hi: -1, tag: '', type: null, rule: n.rule });
    const span = n.axis === 'x' ? [n.rect.y0, n.rect.y1] : [n.rect.x0, n.rect.x1];
    let fixed = false;
    for (const v of voids) {
      const vlo = n.axis === 'x' ? v.y0 : v.x0;
      const vhi = n.axis === 'x' ? v.y1 : v.x1;
      const e0 = n.axis === 'x' ? v.x0 : v.y0;
      const e1 = n.axis === 'x' ? v.x1 : v.y1;
      if ((e0 === n.at || e1 === n.at) && vlo < (span[1] as number) && vhi > (span[0] as number)) fixed = true;
    }
    const bLo = n.axis === 'x' ? box.x0 : box.y0;
    const bHi = n.axis === 'x' ? box.x1 : box.y1;
    const ci = cuts.length;
    cuts.push({
      id: `c${ci}`,
      axis: n.axis,
      value: n.at,
      min: fixed ? n.at : Math.max(bLo + GRID_MM, n.at - DOMAIN),
      max: fixed ? n.at : Math.min(bHi - GRID_MM, n.at + DOMAIN),
      depth,
      fixed,
    });
    const node = nodes[idx] as TNode;
    node.cut = ci;
    node.lo = walk(n.lo, depth + 1);
    node.hi = walk(n.hi, depth + 1);
    return idx;
  };
  const r = walk(root, 0);
  const edges: EdgeExpr[][] = nodes.map(() => []);
  const leaves: number[] = [];
  const rec = (i: number, e: EdgeExpr[]): void => {
    const n = nodes[i] as TNode;
    edges[i] = e;
    if (n.leaf) {
      leaves.push(i);
      return;
    }
    const ex: EdgeExpr = { v: n.cut, c: 0 };
    if (n.axis === 'x') {
      rec(n.lo, [e[0] as EdgeExpr, e[1] as EdgeExpr, ex, e[3] as EdgeExpr]);
      rec(n.hi, [ex, e[1] as EdgeExpr, e[2] as EdgeExpr, e[3] as EdgeExpr]);
    } else {
      rec(n.lo, [e[0] as EdgeExpr, e[1] as EdgeExpr, e[2] as EdgeExpr, ex]);
      rec(n.hi, [e[0] as EdgeExpr, ex, e[2] as EdgeExpr, e[3] as EdgeExpr]);
    }
  };
  rec(r, [
    { v: -1, c: box.x0 },
    { v: -1, c: box.y0 },
    { v: -1, c: box.x1 },
    { v: -1, c: box.y1 },
  ]);
  // a leaf of fixed pattern size (lock) keeps both cut lines along its lock axis: repair and polish do not move them
  for (const l of leaves) {
    const n = nodes[l] as TNode;
    if (!n.lock) continue;
    const e = edges[l] as EdgeExpr[];
    for (const ex of n.lock.axis === 'x' ? [e[0], e[2]] : [e[1], e[3]]) {
      const c = ex && ex.v >= 0 ? cuts[ex.v] : undefined;
      if (c) {
        c.fixed = true;
        c.min = c.value;
        c.max = c.value;
      }
    }
  }
  return { box, nodes, root: r, cuts, leaves, edges };
}

export function cutValues(t: Topo): number[] {
  return t.cuts.map((c) => c.value);
}

/** Value of an edge expression. */
export function ev(e: EdgeExpr, vals: readonly number[]): Mm {
  return e.v < 0 ? e.c : (vals[e.v] as number);
}

/** Rect of a leaf for the given cut values. */
export function leafRect(t: Topo, leaf: number, vals: readonly number[]): Rect {
  const e = t.edges[leaf] as EdgeExpr[];
  return { x0: ev(e[0] as EdgeExpr, vals), y0: ev(e[1] as EdgeExpr, vals), x1: ev(e[2] as EdgeExpr, vals), y1: ev(e[3] as EdgeExpr, vals) };
}

/** Größenspanne eines Blatts je Achse [min, max] (mm), aus der nächsten Teilung des Musters, die das Blatt ganz umfasst */
export interface LeafRange {
  x?: [Mm, Mm];
  y?: [Mm, Mm];
}

/** Every leaf with a pattern lock keeps its size along the lock axis (and within its pattern range, Dok. 131). */
export function locksHold(t: Topo, vals: readonly number[]): boolean {
  for (const l of t.leaves) {
    const n = t.nodes[l] as TNode;
    if (!n.lock && !n.range) continue;
    const r = leafRect(t, l, vals);
    if (n.lock && (n.lock.axis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0) !== n.lock.size) return false;
    const g = n.range;
    if (g) {
      const w = r.x1 - r.x0;
      const h = r.y1 - r.y0;
      if (g.x && (w < g.x[0] || w > g.x[1])) return false;
      if (g.y && (h < g.y[0] || h > g.y[1])) return false;
    }
  }
  return true;
}

/** Rects of all nodes for the given cut values (top-down). */
export function layout(t: Topo, vals: readonly number[]): Rect[] {
  const out: Rect[] = new Array<Rect>(t.nodes.length);
  const rec = (i: number, r: Rect): void => {
    out[i] = r;
    const n = t.nodes[i] as TNode;
    if (n.leaf) return;
    const c = vals[n.cut] as number;
    if (n.axis === 'x') {
      rec(n.lo, { x0: r.x0, y0: r.y0, x1: c, y1: r.y1 });
      rec(n.hi, { x0: c, y0: r.y0, x1: r.x1, y1: r.y1 });
    } else {
      rec(n.lo, { x0: r.x0, y0: r.y0, x1: r.x1, y1: c });
      rec(n.hi, { x0: r.x0, y0: c, x1: r.x1, y1: r.y1 });
    }
  };
  rec(t.root, t.box);
  return out;
}

/** true iff every node rect has positive extent (topology preserved). */
export function layoutValid(t: Topo, vals: readonly number[]): boolean {
  for (const l of t.leaves) {
    const r = leafRect(t, l, vals);
    if (r.x1 <= r.x0 || r.y1 <= r.y0) return false;
  }
  return true;
}

/** Merges rects sharing a full edge (same span) – keeps L-rooms at few rects. Sorted by area desc, y0, x0. */
export function mergeRects(rs: readonly Rect[]): Rect[] {
  const out = rs.map((x) => ({ ...x }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i] as Rect;
        const b = out[j] as Rect;
        let m: Rect | null = null;
        if (a.y0 === b.y0 && a.y1 === b.y1 && (a.x1 === b.x0 || b.x1 === a.x0)) m = { x0: Math.min(a.x0, b.x0), y0: a.y0, x1: Math.max(a.x1, b.x1), y1: a.y1 };
        else if (a.x0 === b.x0 && a.x1 === b.x1 && (a.y1 === b.y0 || b.y1 === a.y0)) m = { x0: a.x0, y0: Math.min(a.y0, b.y0), x1: a.x1, y1: Math.max(a.y1, b.y1) };
        if (m) {
          out.splice(j, 1);
          out[i] = m;
          changed = true;
          break outer;
        }
      }
    }
  }
  return out.sort((a, b) => areaMm2(b) - areaMm2(a) || a.y0 - b.y0 || a.x0 - b.x0);
}

/** Leaf rects grouped by tag (void leaves excluded), tags sorted. */
export function rectsByTag(t: Topo, vals: readonly number[]): Map<string, { type: RoomType; rects: Rect[] }> {
  const m = new Map<string, { type: RoomType; rects: Rect[] }>();
  for (const l of t.leaves) {
    const n = t.nodes[l] as TNode;
    if (!n.tag || !n.type) continue;
    const r = leafRect(t, l, vals);
    const e = m.get(n.tag);
    if (e) e.rects.push(r);
    else m.set(n.tag, { type: n.type, rects: [r] });
  }
  return new Map([...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}

/** RoomRects (rects merged where possible, transformed by t). */
export function roomRects(topo: Topo, vals: readonly number[], t: Transform2): RoomRect[] {
  const out: RoomRect[] = [];
  for (const [tag, e] of rectsByTag(topo, vals)) {
    const rr: RoomRect = { tag, type: e.type, rects: bestDecomposition(e.rects.map((r) => applyD4Rect(t, r))) };
    if (tag.includes('+')) rr.mergedTags = tag.split('+');
    out.push(rr);
  }
  return out;
}

/** Converts a topology with cut values to the model's GuillotineTree + CutVars, mapped by t. */
export function toModelTree(topo: Topo, vals: readonly number[], t: Transform2): { tree: GuillotineTree; cuts: CutVar[] } {
  const rects = layout(topo, vals);
  const swap = t.d4 % 2 === 1;
  const nodes: Record<string, GTreeNode> = {};
  const cuts: CutVar[] = topo.cuts.map((c, i) => {
    const axis: Axis = (c.axis === 'x') !== swap ? 'x' : 'y';
    const v = vals[i] as number;
    const map = (x: number): number => {
      const p = applyD4Point(t, c.axis === 'x' ? { x, y: 0 } : { x: 0, y: x });
      return axis === 'x' ? p.x : p.y;
    };
    const a = map(c.min);
    const b = map(c.max);
    return { id: c.id, axis, value: map(v), lo: Math.min(a, b), hi: Math.max(a, b), depth: c.depth };
  });
  topo.nodes.forEach((n, i) => {
    const id = `n${i}`;
    const rc = applyD4Rect(t, rects[i] as Rect);
    if (n.leaf) {
      nodes[id] = { id, kind: 'leaf', rect: rc, tag: n.tag, ruleId: n.rule };
      return;
    }
    const cv = cuts[n.cut] as CutVar;
    const loRect = applyD4Rect(t, rects[n.lo] as Rect);
    const loFirst = (cv.axis === 'x' ? loRect.x0 : loRect.y0) === (cv.axis === 'x' ? rc.x0 : rc.y0);
    nodes[id] = { id, kind: 'cut', rect: rc, axis: cv.axis, cutVarId: cv.id, children: loFirst ? [`n${n.lo}`, `n${n.hi}`] : [`n${n.hi}`, `n${n.lo}`], ruleId: n.rule };
  });
  return { tree: { rootId: `n${topo.root}`, nodes }, cuts };
}

/** Recreates a Topo from a model GuillotineTree (cut values from the tree's CutVars). */
export function topoFromModel(tree: GuillotineTree, cutVars: readonly CutVar[], typeOf: (tag: string) => RoomType | null): { topo: Topo; vals: number[] } {
  const byId = new Map(cutVars.map((c) => [c.id, c]));
  const nodes: TNode[] = [];
  const cuts: TCut[] = [];
  const vals: number[] = [];
  const root = tree.nodes[tree.rootId];
  if (!root) throw new InvariantError('topoFromModel: Wurzel fehlt');
  const walk = (g: GTreeNode, depth: number): number => {
    const idx = nodes.length;
    if (g.kind === 'leaf') {
      const tag = g.tag ?? '';
      nodes.push({ leaf: true, axis: 'x', cut: -1, lo: -1, hi: -1, tag, type: tag ? typeOf(tag) : null, rule: g.ruleId ?? '' });
      return idx;
    }
    const cv = byId.get(g.cutVarId ?? '');
    if (!cv || !g.children || !g.axis) throw new InvariantError(`topoFromModel: Schnitt ${g.id} unvollständig`);
    nodes.push({ leaf: false, axis: g.axis, cut: cuts.length, lo: -1, hi: -1, tag: '', type: null, rule: g.ruleId ?? '' });
    cuts.push({ id: cv.id, axis: cv.axis, value: cv.value, min: cv.lo, max: cv.hi, depth, fixed: cv.lo === cv.hi });
    vals.push(cv.value);
    const [a, b] = g.children;
    const na = tree.nodes[a];
    const nb = tree.nodes[b];
    if (!na || !nb) throw new InvariantError(`topoFromModel: Kind von ${g.id} fehlt`);
    const n = nodes[idx] as TNode;
    n.lo = walk(na, depth + 1);
    n.hi = walk(nb, depth + 1);
    return idx;
  };
  walk(root, 0);
  const pn = (i: number, r: Rect): PNode => {
    const n = nodes[i] as TNode;
    if (n.leaf) return pLeaf(r, n.tag, n.type, n.rule);
    const c = vals[n.cut] as number;
    const [rl, rh] = n.axis === 'x' ? [{ ...r, x1: c }, { ...r, x0: c }] : [{ ...r, y1: c }, { ...r, y0: c }];
    return { k: 'cut', rect: r, axis: n.axis, at: c, lo: pn(n.lo, rl), hi: pn(n.hi, rh), rule: n.rule };
  };
  const topo = toTopo(pn(0, root.rect), root.rect, []);
  // restore domains from the CutVars (toTopo derives default domains)
  topo.cuts.forEach((c, i) => {
    const src = cuts[i] as TCut;
    c.id = src.id;
    c.min = src.min;
    c.max = src.max;
    c.fixed = src.fixed;
  });
  return { topo, vals };
}

/** Non-void pieces of a rect carved by voids (as carveVoids would cut them), merged where possible. */
export function carvePieces(r: Rect, voids: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const l of pLeaves(carveVoids(pLeaf(r, 'x', null, ''), voids))) if (l.tag) out.push(l.rect);
  return mergeRects(out);
}

/** Slab decomposition of a rect union along one axis (cuts at every distinct coordinate), merged. */
function slabs(rs: readonly Rect[], axis: Axis): Rect[] {
  const cs = [...new Set(rs.flatMap((r) => (axis === 'y' ? [r.y0, r.y1] : [r.x0, r.x1])))].sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let i = 0; i + 1 < cs.length; i++) {
    const a = cs[i] as number;
    const b = cs[i + 1] as number;
    const iv: [number, number][] = [];
    for (const r of rs) {
      const lo = axis === 'y' ? r.y0 : r.x0;
      const hi = axis === 'y' ? r.y1 : r.x1;
      if (lo <= a && hi >= b) iv.push(axis === 'y' ? [r.x0, r.x1] : [r.y0, r.y1]);
    }
    iv.sort((p, q) => p[0] - q[0]);
    let cur: [number, number] | null = null;
    const flush = (c: [number, number]) => out.push(axis === 'y' ? { x0: c[0], y0: a, x1: c[1], y1: b } : { x0: a, y0: c[0], x1: b, y1: c[1] });
    for (const v of iv) {
      if (cur && v[0] <= cur[1]) cur[1] = Math.max(cur[1], v[1]);
      else {
        if (cur) flush(cur);
        cur = [v[0], v[1]];
      }
    }
    if (cur) flush(cur);
  }
  return mergeRects(out);
}

/**
 * Decomposition of a room's rect union into non-overlapping rects with the largest smallest side (gen/detail measures
 * the clear width per rect): candidates are the merged leaves and the horizontal / vertical slab decompositions.
 */
/**
 * Decomposition of an L/U-shaped room whose largest piece is as large as possible (merged, horizontal or vertical
 * slabs): its largest piece is the room's main rectangle for proportion and dimensions (an L-shaped Schlafen of a
 * wide body and a narrow arm is measured on the body, not on the arm leaf of the grammar).
 */
export function mainDecomposition(rs: readonly Rect[]): Rect[] {
  if (rs.length <= 1) return rs.map((r) => ({ ...r }));
  const big = (c: Rect[]) => Math.max(...c.map((r) => (r.x1 - r.x0) * (r.y1 - r.y0)));
  let best = rs.map((r) => ({ ...r }));
  for (const c of [mergeRects(rs), slabs(rs, 'y'), slabs(rs, 'x')]) if (big(c) > big(best)) best = c;
  return best;
}

export function bestDecomposition(rs: readonly Rect[]): Rect[] {
  if (rs.length <= 1) return rs.map((r) => ({ ...r }));
  const cands = [mergeRects(rs), slabs(rs, 'y'), slabs(rs, 'x')];
  let best = cands[0] as Rect[];
  const score = (c: Rect[]) => Math.min(...c.map((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0)));
  for (const c of cands.slice(1)) {
    const sc = score(c);
    const sb = score(best);
    if (sc > sb || (sc === sb && c.length < best.length)) best = c;
  }
  return best;
}

/** All decomposition candidates of a rect union (merged leaves, horizontal and vertical slabs). */
export function decompositions(rs: readonly Rect[]): Rect[][] {
  if (rs.length <= 1) return [rs.map((r) => ({ ...r }))];
  return [mergeRects(rs), slabs(rs, 'y'), slabs(rs, 'x')];
}
