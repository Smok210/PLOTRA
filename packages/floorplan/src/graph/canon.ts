/**
 * Canonical hashing of small typed graphs (architektur-generator §4.8, §5.5).
 *
 *  - wlHash: Weisfeiler–Lehman colour refinement with typed nodes and edge kinds. Independent of node ids and of
 *    the order of `nodes`/`edges`. Used for instance dedupe, contract binding and the realised topology hash.
 *  - edgeSignature: id-based canonical edge set ('a-b:kind' sorted, '|' joined) for O(E) comparisons between a
 *    certified instance and a realised graph that use the same tags. EXT nodes are normalised to 'ext' so that
 *    an extracted access graph (root 'EXT') and an instance (node 'ext') compare equal.
 */
import { InvariantError, cmpStr, fnv1a32, hash64Hex } from '@/core';
import type { GraphInstance } from '@/model';
import { edgeKey, hashLabel } from './internal';

/**
 * Weisfeiler–Lehman hash (16 hex chars). Initial colour = `type`; each round a node's colour becomes
 * H(colour, sorted multiset of (edge kind, neighbour colour)). The result hashes the colour histograms of all
 * rounds plus |V| and |E|. Isomorphic graphs (type- and kind-preserving) always get the same hash.
 */
export function wlHash(
  nodes: { id: string; type: string }[],
  edges: { a: string; b: string; kind: string }[],
  rounds = 3,
): string {
  const colour = new Map<string, string>();
  for (const n of nodes) {
    if (colour.has(n.id)) throw new InvariantError(`wlHash: doppelte Knoten-Id '${n.id}'`);
    colour.set(n.id, n.type);
  }
  const inc = new Map<string, { kind: string; nb: string }[]>();
  for (const id of colour.keys()) inc.set(id, []);
  for (const e of edges) {
    const la = inc.get(e.a);
    const lb = inc.get(e.b);
    if (!la || !lb) throw new InvariantError(`wlHash: Kante ${e.a}–${e.b} verweist auf unbekannten Knoten`);
    la.push({ kind: e.kind, nb: e.b });
    if (e.a !== e.b) lb.push({ kind: e.kind, nb: e.a });
  }
  const ids = [...colour.keys()].sort(cmpStr);
  const histograms: string[][] = [];
  const hist = () => ids.map((id) => colour.get(id) as string).sort(cmpStr);
  histograms.push(hist());
  for (let r = 0; r < rounds; r++) {
    const next = new Map<string, string>();
    for (const id of ids) {
      const sig = (inc.get(id) as { kind: string; nb: string }[]).map((x) => `${x.kind}>${colour.get(x.nb) as string}`).sort(cmpStr);
      next.set(id, (fnv1a32(`${colour.get(id) as string}(${sig.join(',')})`) >>> 0).toString(16).padStart(8, '0'));
    }
    for (const [k, v] of next) colour.set(k, v);
    histograms.push(hist());
  }
  return hash64Hex({ v: nodes.length, e: edges.length, h: histograms });
}

/**
 * Canonical edge-set signature: sorted 'a-b:kind' entries (endpoints in code-unit order) joined by '|'.
 * `typeOf` resolves node types; nodes of type EXT are written as 'ext'. Duplicate edges are kept once.
 */
export function edgeSignature(edges: { a: string; b: string; kind: string }[], typeOf: (id: string) => string): string {
  const norm = (id: string) => (typeOf(id) === 'EXT' ? 'ext' : id);
  const keys = new Set<string>();
  for (const e of edges) keys.add(edgeKey(norm(e.a), norm(e.b), e.kind));
  return [...keys].sort(cmpStr).join('|');
}

/** WL hash of a GraphInstance (members counted, see internal.hashLabel). */
export function instanceWlHash(g: Pick<GraphInstance, 'nodes' | 'accessEdges'>): string {
  return wlHash(
    g.nodes.map((n) => ({ id: n.id, type: hashLabel(n.type, n.members.length) })),
    g.accessEdges.map((e) => ({ a: e.a, b: e.b, kind: e.kind })),
    3,
  );
}

/** Edge signature of a GraphInstance. */
export function instanceEdgeSignature(g: Pick<GraphInstance, 'nodes' | 'accessEdges'>): string {
  const t = new Map(g.nodes.map((n) => [n.id, n.type as string]));
  return edgeSignature(g.accessEdges, (id) => t.get(id) ?? '');
}
