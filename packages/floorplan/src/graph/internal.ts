/**
 * Internal helpers of src/graph (not exported through the barrel).
 * Small, allocation-light graph utilities on string ids; all iteration orders are sorted (module-contracts §0.5).
 */
import type { ProfileView, RoomSpec, UnitNodeType, Zone } from '@/model';
import { cmpStr } from '@/core';

/** Circulation node types (Verkehrsknoten, C-H1/C-H3/C-H4). */
export const CIRC_TYPES: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);
/** Individual rooms and wet rooms that must be leaves on circulation (C-H3). */
export const LEAF_TYPES: ReadonlySet<string> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'BAD', 'WC']);
export const BEDROOM_TYPES: ReadonlySet<string> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
export const SANITARY_TYPES: ReadonlySet<string> = new Set(['BAD', 'WC']);
export const KITCHEN_TYPES: ReadonlySet<string> = new Set(['KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);

/**
 * Fallback zones (mirror of rules.json roomTypes[*].zone) – used only when no ProfileView is given or a type is
 * missing in `design.rooms`. EXT counts as circulation.
 */
export const DEFAULT_ZONE: Readonly<Record<UnitNodeType, Zone>> = {
  EXT: 'circulation', DIELE: 'circulation', FLUR: 'circulation',
  WOHNEN: 'day', WOHNKUECHE: 'day', ESSEN: 'day', KUECHE: 'day', KOCHNISCHE: 'day',
  SCHLAFEN: 'night', ZIMMER: 'night', SCHALTZIMMER: 'night', BAD: 'night',
  WC: 'service', ABSTELL: 'service', FREISITZ: 'outdoor', SCHACHT: 'core',
};

/** Zone of a node type: profile (`design.rooms`) first, fallback table second, 'core' for unknown types. */
export function zoneOfType(type: string, P?: ProfileView): Zone {
  if (type === 'EXT') return 'circulation';
  if (P) {
    const rooms = P.tryGet('design.rooms') as Record<string, RoomSpec | undefined> | undefined;
    const z = rooms?.[type]?.zone;
    if (z) return z;
  }
  return (DEFAULT_ZONE as Record<string, Zone | undefined>)[type] ?? 'core';
}

/**
 * Label used for hashing a node: the type, plus the member count for merged nodes ('KUECHE*2' for 'k+e').
 * Distinguishes 'k+e|w' from 'k|e+w', which are equal on bare types.
 */
export function hashLabel(type: string, members: number): string {
  return members > 1 ? `${type}*${members}` : type;
}

/** Undirected adjacency (sorted, de-duplicated neighbour lists, no self loops). Unknown endpoints are ignored. */
export function buildAdj(ids: readonly string[], edges: readonly { a: string; b: string }[]): Map<string, string[]> {
  const sets = new Map<string, Set<string>>();
  for (const id of ids) sets.set(id, new Set());
  for (const e of edges) {
    if (e.a === e.b) continue;
    const sa = sets.get(e.a);
    const sb = sets.get(e.b);
    if (!sa || !sb) continue;
    sa.add(e.b);
    sb.add(e.a);
  }
  const adj = new Map<string, string[]>();
  for (const id of [...sets.keys()].sort(cmpStr)) adj.set(id, [...(sets.get(id) as Set<string>)].sort(cmpStr));
  return adj;
}

/**
 * BFS distances from `src`. `through(id)` decides whether the search may continue FROM a node (the source is
 * always expanded); target nodes are still reached. Unreached nodes are absent from the map.
 */
export function bfs(adj: ReadonlyMap<string, readonly string[]>, src: string, through?: (id: string) => boolean): Map<string, number> {
  const d = new Map<string, number>();
  if (!adj.has(src)) return d;
  d.set(src, 0);
  const q: string[] = [src];
  for (let i = 0; i < q.length; i++) {
    const u = q[i] as string;
    if (u !== src && through && !through(u)) continue;
    const du = d.get(u) as number;
    for (const v of adj.get(u) ?? []) {
      if (!d.has(v)) {
        d.set(v, du + 1);
        q.push(v);
      }
    }
  }
  return d;
}

/** Number of connected components of the subgraph induced by `ids`. */
export function components(ids: readonly string[], edges: readonly { a: string; b: string }[]): number {
  const parent = new Map<string, string>(ids.map((v) => [v, v]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c) as string;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  for (const e of edges) {
    if (!parent.has(e.a) || !parent.has(e.b)) continue;
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const roots = new Set<string>();
  for (const v of ids) roots.add(find(v));
  return roots.size;
}

/** Unique undirected pairs 'a\u0000b' (a < b) of an edge list (no self loops). */
export function uniquePairs(edges: readonly { a: string; b: string }[]): { a: string; b: string }[] {
  const seen = new Set<string>();
  const out: { a: string; b: string }[] = [];
  for (const e of edges) {
    if (e.a === e.b) continue;
    const [a, b] = e.a < e.b ? [e.a, e.b] : [e.b, e.a];
    const k = `${a}\u0000${b}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ a, b });
  }
  return out.sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b));
}

/** Cyclomatic number E − V + C of the subgraph induced by `ids` (unique pairs). */
export function cyclomaticOf(ids: readonly string[], edges: readonly { a: string; b: string }[]): number {
  if (ids.length === 0) return 0;
  const set = new Set(ids);
  const es = uniquePairs(edges).filter((e) => set.has(e.a) && set.has(e.b));
  return es.length - ids.length + components(ids, es);
}

/** Canonical undirected edge key 'a-b:kind' (endpoints in code-unit order). */
export function edgeKey(a: string, b: string, kind: string): string {
  return a < b ? `${a}-${b}:${kind}` : `${b}-${a}:${kind}`;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Zimmerzahl from a unit type key ('3Zi' → 3). */
export function roomsOfKey(key: string): number {
  const n = Number.parseInt(key, 10);
  return Number.isFinite(n) ? n : 0;
}

/** Average ranks (1-based) with ties averaged. */
export function ranks(vals: readonly number[]): number[] {
  const order = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const rk = new Array<number>(vals.length).fill(0);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && (order[j + 1] as { v: number }).v === (order[i] as { v: number }).v) j++;
    for (let q = i; q <= j; q++) rk[(order[q] as { i: number }).i] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return rk;
}

/** Spearman correlation of two equally long series (0 if degenerate). */
export function spearman(x: readonly number[], y: readonly number[]): number {
  if (x.length < 2 || x.length !== y.length) return 0;
  const rx = ranks(x);
  const ry = ranks(y);
  const mx = rx.reduce((s, v) => s + v, 0) / rx.length;
  const my = ry.reduce((s, v) => s + v, 0) / ry.length;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < rx.length; i++) {
    const a = (rx[i] as number) - mx;
    const b = (ry[i] as number) - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
