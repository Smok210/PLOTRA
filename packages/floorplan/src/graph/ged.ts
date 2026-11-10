/**
 * Graph edit distance (GED) for small typed room graphs (datensaetze-integration §1.4 „GED-Nähe“, §3 AP-9).
 *
 * Kostenmodell – dasselbe wie graphFidelity (architektur-generator §4.15, Regelwerk C-S8):
 *  - ged = |Knoten-Symmetriedifferenz (id+Typ)| + |Kanten-Symmetriedifferenz ('a-b:kind')| unter der besten
 *    Zuordnung der Knoten von A auf Knoten von B.
 *  - Zuordnungen sind typerhaltend (ein Knoten darf nur einem Knoten gleichen Typs entsprechen). Ein Typwechsel
 *    kostet daher 2 (löschen + einfügen), ein fehlender oder zusätzlicher Knoten 1, eine fehlende oder zusätzliche
 *    Kante 1, ein Wechsel der Kantenart (door ↔ open) 2.
 *  - Unter diesen Kosten lohnt es immer, je Typ so viele Knoten wie möglich zuzuordnen (min(nA(t), nB(t))); gesucht
 *    wird nur, WELCHE Knoten einander entsprechen, so dass möglichst viele Kanten übereinstimmen.
 *  - Bei gleicher Typ-Multimenge entspricht das genau der Bijektionssuche von graphFidelity (Test in ged.test.ts).
 *
 * Suche:
 *  - exakt (Branch and Bound) für Graphen mit höchstens `exactMaxNodes` Knoten (Standard 12, Auftrag AP-9); obere
 *    Schranke aus Kantenlabel-Zählern (Typpaar + Art). Eine feste Schrittgrenze schützt vor pathologischen Fällen
 *    (viele gleichartige Knoten); wird sie erreicht, ist das Ergebnis als `exact: false` gekennzeichnet.
 *  - darüber: begrenzte Heuristik (Branch and Bound mit kleinem Schrittbudget, bei Abbruch Tausch-Lokalsuche
 *    innerhalb der Typgruppen). `exact` ist dann nur true, wenn die Suche trotzdem vollständig war oder der Wert die
 *    untere Schranke erreicht.
 *  - `lowerBound` ist immer eine gültige untere Schranke (Typ- und Kantenlabel-Multimengen).
 *
 * Alle Iterationen laufen in sortierter Reihenfolge; Gleichstände werden nie ersetzt (nur echte Verbesserungen),
 * damit Ergebnis und Zuordnung deterministisch sind (module-contracts §0.5).
 */
import { InvariantError, cmpStr, roundScore } from '@/core';
import { edgeKey } from './internal';

/** Minimal typed graph: node ids are arbitrary, `type` and edge `kind` are the labels. Edges are undirected. */
export interface TypedGraph {
  nodes: readonly { id: string; type: string }[];
  edges: readonly { a: string; b: string; kind: string }[];
}

export interface GedOptions {
  /** graphs with at most this many nodes (larger of both) are searched exactly (default 12) */
  exactMaxNodes?: number;
  /** step budget of the exact search (default 2 000 000) */
  exactMaxSteps?: number;
  /** step budget of the branch-and-bound phase above `exactMaxNodes` (default 20 000) */
  heuristicMaxSteps?: number;
  /** maximum improvement rounds of the swap local search (default 50) */
  maxSwapRounds?: number;
}

export interface GedResult {
  /** edit distance under the best mapping found */
  ged: number;
  /** true ⇔ `ged` is proven minimal (complete search or `ged === lowerBound`) */
  exact: boolean;
  /** valid lower bound of the true GED */
  lowerBound: number;
  /** node mapping A-id → B-id (null = node of A deleted), keys sorted */
  mapping: Record<string, string | null>;
  /** search nodes expanded (diagnostics, deterministic) */
  steps: number;
}

const DEFAULTS: Required<GedOptions> = { exactMaxNodes: 12, exactMaxSteps: 2_000_000, heuristicMaxSteps: 20_000, maxSwapRounds: 50 };

interface Prepared {
  ids: string[];
  type: string[];
  /** neighbour index → kinds (sorted) per node; self loops included under the node's own index */
  adj: Map<number, string[]>[];
  /** canonical edge keys over indices 'i-j:kind' (i ≤ j) */
  edgeSet: Set<string>;
  edges: { i: number; j: number; kind: string; label: string }[];
}

function prepare(g: TypedGraph): Prepared {
  const nodes = [...g.nodes].sort((x, y) => cmpStr(x.id, y.id));
  const ids: string[] = [];
  const type: string[] = [];
  const index = new Map<string, number>();
  for (const n of nodes) {
    if (index.has(n.id)) throw new InvariantError(`typedGed: doppelte Knoten-Id '${n.id}'`);
    index.set(n.id, ids.length);
    ids.push(n.id);
    type.push(n.type);
  }
  const adj: Map<number, string[]>[] = ids.map(() => new Map());
  const edgeSet = new Set<string>();
  const edges: Prepared['edges'] = [];
  const keys = new Set<string>();
  for (const e of g.edges) {
    const ia = index.get(e.a);
    const ib = index.get(e.b);
    if (ia === undefined || ib === undefined) throw new InvariantError(`typedGed: Kante ${e.a}–${e.b} verweist auf unbekannten Knoten`);
    const k = edgeKey(e.a, e.b, e.kind);
    if (keys.has(k)) continue; // set semantics, as graphFidelity
    keys.add(k);
    const [i, j] = ia <= ib ? [ia, ib] : [ib, ia];
    edgeSet.add(`${i}-${j}:${e.kind}`);
    const ta = type[i] as string;
    const tb = type[j] as string;
    edges.push({ i, j, kind: e.kind, label: `${ta < tb ? ta : tb}|${ta < tb ? tb : ta}|${e.kind}` });
    const push = (u: number, v: number) => {
      const m = adj[u] as Map<number, string[]>;
      m.set(v, [...(m.get(v) ?? []), e.kind].sort(cmpStr));
    };
    push(i, j);
    if (i !== j) push(j, i);
  }
  edges.sort((x, y) => x.i - y.i || x.j - y.j || cmpStr(x.kind, y.kind));
  return { ids, type, adj, edgeSet, edges };
}

function countBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return m;
}

/** Σ over labels of min(countA, countB). */
function overlap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let s = 0;
  for (const [k, v] of a) s += Math.min(v, b.get(k) ?? 0);
  return s;
}

/**
 * Lower bound of the GED from the type multiset and the edge-label multiset (typpaar + Art): a common edge needs
 * equal endpoint types and kind, a matched node equal types.
 */
export function gedLowerBound(a: TypedGraph, b: TypedGraph): number {
  const A = prepare(a);
  const B = prepare(b);
  return lowerBoundOf(A, B);
}

function lowerBoundOf(A: Prepared, B: Prepared): number {
  const matched = overlap(countBy(A.type, (t) => t), countBy(B.type, (t) => t));
  const common = overlap(countBy(A.edges, (e) => e.label), countBy(B.edges, (e) => e.label));
  return A.ids.length + B.ids.length - 2 * matched + A.edges.length + B.edges.length - 2 * common;
}

/** Number of edges of A that agree under mapping `map` (A index → B index or -1). */
function commonEdges(A: Prepared, B: Prepared, map: readonly number[]): number {
  let c = 0;
  for (const e of A.edges) {
    const u = map[e.i] as number;
    const v = map[e.j] as number;
    if (u < 0 || v < 0) continue;
    const [x, y] = u <= v ? [u, v] : [v, u];
    if (B.edgeSet.has(`${x}-${y}:${e.kind}`)) c++;
  }
  return c;
}

/**
 * Typed graph edit distance between `a` and `b` (see module comment). Symmetric up to the mapping direction:
 * ged(a, b) = ged(b, a) whenever both results are exact.
 */
export function typedGed(a: TypedGraph, b: TypedGraph, options: GedOptions = {}): GedResult {
  const o = { ...DEFAULTS, ...options };
  const A = prepare(a);
  const B = prepare(b);
  const nA = A.ids.length;
  const lowerBound = lowerBoundOf(A, B);

  // candidates per type
  const bByType = new Map<string, number[]>();
  B.type.forEach((t, j) => bByType.set(t, [...(bByType.get(t) ?? []), j]));
  const aCount = countBy(A.type, (t) => t);
  const matchedNodes = overlap(aCount, countBy(B.type, (t) => t));
  /** nodes of type t in A that must stay unmatched */
  const nullBudget0 = new Map<string, number>();
  for (const [t, c] of aCount) nullBudget0.set(t, Math.max(0, c - (bByType.get(t)?.length ?? 0)));

  const gedOf = (common: number) => nA + B.ids.length - 2 * matchedNodes + A.edges.length + B.edges.length - 2 * common;

  // ---- initial mapping: same id and type first, then greedy by incremental common edges ----------------------
  const order = [...A.ids.keys()].sort((x, y) => {
    const gx = aCount.get(A.type[x] as string) as number;
    const gy = aCount.get(A.type[y] as string) as number;
    return gx - gy || (A.adj[y] as Map<number, string[]>).size - (A.adj[x] as Map<number, string[]>).size || x - y;
  });
  const gain = (map: readonly number[], u: number, v: number): number => {
    let g = 0;
    for (const [w, kinds] of A.adj[u] as Map<number, string[]>) {
      const wv = w === u ? v : (map[w] as number);
      if (wv < 0) continue;
      const bk = (B.adj[v] as Map<number, string[]>).get(wv);
      if (!bk) continue;
      for (const k of kinds) if (bk.includes(k)) g++;
    }
    return g;
  };
  const greedy = (): number[] => {
    const map = new Array<number>(nA).fill(-1);
    const used = new Set<number>();
    const bIndex = new Map(B.ids.map((id, j) => [id, j]));
    for (let i = 0; i < nA; i++) {
      const j = bIndex.get(A.ids[i] as string);
      if (j !== undefined && B.type[j] === A.type[i]) {
        map[i] = j;
        used.add(j);
      }
    }
    // every node gets a free B node of its type while there is one ⇒ maximal matching per type
    for (const i of order) {
      if ((map[i] as number) >= 0) continue;
      const t = A.type[i] as string;
      const cands = (bByType.get(t) ?? []).filter((j) => !used.has(j));
      if (!cands.length) continue;
      let best = -1;
      let bestGain = -1;
      for (const j of cands) {
        const g = gain(map, i, j);
        if (g > bestGain) {
          bestGain = g;
          best = j;
        }
      }
      map[i] = best;
      used.add(best);
    }
    return map;
  };

  let bestMap = greedy();
  let bestCommon = commonEdges(A, B, bestMap);
  /** common edges can never exceed the edge-label overlap (the lower bound is reached there) */
  const upperCommon = overlap(countBy(A.edges, (e) => e.label), countBy(B.edges, (e) => e.label));
  let steps = 0;
  let complete = bestCommon >= upperCommon;

  // ---- branch and bound -------------------------------------------------------------------------------------
  const exactMode = Math.max(nA, B.ids.length) <= o.exactMaxNodes;
  const budget = exactMode ? o.exactMaxSteps : o.heuristicMaxSteps;
  if (!complete) {
    const map = new Array<number>(nA).fill(-1);
    const assigned = new Array<boolean>(nA).fill(false);
    const used = new Array<boolean>(B.ids.length).fill(false);
    const nulls = new Map(nullBudget0);
    // remaining (undecided) edge-label counters for the bound
    const remA = countBy(A.edges, (e) => e.label);
    const remB = countBy(B.edges, (e) => e.label);
    const labelA = A.edges.map((e) => e.label);
    const edgesOfA: number[][] = A.ids.map(() => []);
    A.edges.forEach((e, k) => {
      (edgesOfA[e.i] as number[]).push(k);
      if (e.j !== e.i) (edgesOfA[e.j] as number[]).push(k);
    });
    const edgesOfB: number[][] = B.ids.map(() => []);
    B.edges.forEach((e, k) => {
      (edgesOfB[e.i] as number[]).push(k);
      if (e.j !== e.i) (edgesOfB[e.j] as number[]).push(k);
    });
    const dec = (m: Map<string, number>, k: string, d: number) => m.set(k, (m.get(k) as number) + d);
    let aborted = false;

    const rec = (pos: number, common: number): void => {
      if (aborted) return;
      if (++steps > budget) {
        aborted = true;
        return;
      }
      if (pos === order.length) {
        if (common > bestCommon) {
          bestCommon = common;
          bestMap = [...map];
        }
        return;
      }
      if (common + overlap(remA, remB) <= bestCommon) return;
      const i = order[pos] as number;
      const t = A.type[i] as string;
      // A edges of i whose other endpoint is already assigned become decided now
      const newlyA = (edgesOfA[i] as number[]).filter((k) => {
        const e = A.edges[k] as Prepared['edges'][number];
        const other = e.i === i ? e.j : e.i;
        return other === i || assigned[other];
      });
      const cands = (bByType.get(t) ?? []).filter((j) => !used[j]);
      const tryAssign = (j: number) => {
        assigned[i] = true;
        map[i] = j;
        for (const k of newlyA) dec(remA, labelA[k] as string, -1);
        let newlyB: number[] = [];
        if (j >= 0) {
          used[j] = true;
          newlyB = (edgesOfB[j] as number[]).filter((k) => {
            const e = B.edges[k] as Prepared['edges'][number];
            const other = e.i === j ? e.j : e.i;
            return other === j || used[other];
          });
          for (const k of newlyB) dec(remB, (B.edges[k] as Prepared['edges'][number]).label, -1);
        }
        rec(pos + 1, common + (j >= 0 ? gain(map, i, j) : 0));
        for (const k of newlyB) dec(remB, (B.edges[k] as Prepared['edges'][number]).label, 1);
        if (j >= 0) used[j] = false;
        for (const k of newlyA) dec(remA, labelA[k] as string, 1);
        map[i] = -1;
        assigned[i] = false;
      };
      // must every remaining node of this type be matched? (null only within the budget)
      for (const j of cands) {
        tryAssign(j);
        if (aborted || bestCommon >= upperCommon) return;
      }
      const nb = nulls.get(t) ?? 0;
      if (nb > 0 || cands.length === 0) {
        nulls.set(t, nb - 1);
        tryAssign(-1);
        nulls.set(t, nb);
      }
    };
    rec(0, 0);
    complete = !aborted || bestCommon >= upperCommon;
  }

  // ---- swap local search (only when the search above was cut off) -----------------------------------------
  if (!complete) {
    const map = [...bestMap];
    let common = bestCommon;
    for (let round = 0; round < o.maxSwapRounds; round++) {
      let improved = false;
      for (let x = 0; x < nA; x++) {
        const t = A.type[x] as string;
        // swap with another A node of the same type
        for (let y = x + 1; y < nA; y++) {
          if (A.type[y] !== t) continue;
          const mx = map[x] as number;
          const my = map[y] as number;
          if (mx === my) continue;
          map[x] = my;
          map[y] = mx;
          const c = commonEdges(A, B, map);
          steps++;
          if (c > common) {
            common = c;
            improved = true;
          } else {
            map[x] = mx;
            map[y] = my;
          }
        }
        // move to a free B node of the same type
        const usedB = new Set(map.filter((j) => j >= 0));
        for (const j of bByType.get(t) ?? []) {
          if (usedB.has(j) || (map[x] as number) < 0) continue;
          const old = map[x] as number;
          map[x] = j;
          const c = commonEdges(A, B, map);
          steps++;
          if (c > common) {
            common = c;
            improved = true;
            usedB.delete(old);
            usedB.add(j);
          } else map[x] = old;
        }
      }
      if (!improved) break;
    }
    if (common > bestCommon) {
      bestCommon = common;
      bestMap = map;
    }
  }

  const ged = gedOf(bestCommon);
  const mapping: Record<string, string | null> = {};
  for (let i = 0; i < nA; i++) {
    const j = bestMap[i] as number;
    mapping[A.ids[i] as string] = j >= 0 ? (B.ids[j] as string) : null;
  }
  return { ged, exact: complete || ged === lowerBound, lowerBound, mapping, steps };
}

/** Size |V| + |E| of a graph (edges with set semantics), the denominator of C-S8 compat. */
export function graphSize(g: TypedGraph): number {
  return g.nodes.length + new Set(g.edges.map((e) => edgeKey(e.a, e.b, e.kind))).size;
}

/** C-S8 / GED-Nähe: 1 − ged / (|V| + |E|) of the reference graph, clamped to [0, 1]. */
export function gedSimilarity(ged: number, reference: TypedGraph): number {
  const size = graphSize(reference);
  return roundScore(size > 0 ? Math.max(0, 1 - ged / size) : ged === 0 ? 1 : 0);
}

export interface NearestResult {
  /** index into `refs` */
  index: number;
  ged: number;
  exact: boolean;
  similarity: number;
}

/**
 * Nearest reference graph by GED (benchmark „GED-Nähe zum nächsten Referenzmuster gleicher Zi“). References are
 * visited in order of their lower bound (ties: input order); the search stops once the lower bound reaches the
 * best value found. Ties are broken by the smaller index. `exact` ⇔ every evaluated GED was exact. null for no refs.
 */
export function nearestByGed(g: TypedGraph, refs: readonly TypedGraph[], options: GedOptions = {}): NearestResult | null {
  if (!refs.length) return null;
  const lbs = refs.map((r, i) => ({ i, lb: gedLowerBound(g, r) })).sort((x, y) => x.lb - y.lb || x.i - y.i);
  let best: { index: number; ged: number; exact: boolean } | null = null;
  let allExact = true;
  for (const { i, lb } of lbs) {
    if (best && lb > best.ged) break;
    if (best && lb === best.ged && i > best.index) continue;
    const r = typedGed(g, refs[i] as TypedGraph, options);
    if (!r.exact) allExact = false;
    if (!best || r.ged < best.ged || (r.ged === best.ged && i < best.index)) best = { index: i, ged: r.ged, exact: r.exact };
  }
  const b = best as { index: number; ged: number; exact: boolean };
  return { index: b.index, ged: b.ged, exact: b.exact && allExact, similarity: gedSimilarity(b.ged, refs[b.index] as TypedGraph) };
}
