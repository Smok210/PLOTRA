/**
 * Graph fidelity (architektur-generator §4.15, Regelwerk C-S8): labelled graph edit distance between the
 * certified instance and the access graph extracted from geometry.
 *
 *  - The realised graph is mapped to tag space (EXT → 'ext', rooms → tag). If that identity mapping is not
 *    perfect, a type-preserving node bijection minimising the edit distance is searched (small graphs: the
 *    only interchangeable nodes are same-typed rooms such as z1/z2).
 *  - ged = |node symmetric difference (id+type)| + |edge symmetric difference ('a-b:kind')|.
 *  - equalToCertified ⇔ same nodes (id+type) and same edge endpoints ("hard edges": the Wegebeziehungen);
 *    a door realised as an opening (or vice versa) only counts in ged/compat.
 *  - compat = 1 − ged / (|V| + |E|) of the certified instance (≥ 0).
 */
import { cmpStr, roundScore } from '@/core';
import type { AccessGraph, CertifiedInstance, GraphFidelity } from '@/model';
import { accessGraphToInstance } from './certify';
import { edgeKey } from './internal';

/** Upper bound on bijection candidates tried (deterministic cut-off). */
const MAX_MAPPINGS = 50_000;

interface Tagged {
  nodes: { id: string; type: string }[];
  edges: { a: string; b: string; kind: string }[];
}

function diff(cert: Tagged, real: Tagged, map: ReadonlyMap<string, string>) {
  const certNodes = new Set(cert.nodes.map((n) => `${n.id}:${n.type}`));
  const realNodes = new Set(real.nodes.map((n) => `${map.get(n.id) ?? n.id}:${n.type}`));
  const certEdges = new Set(cert.edges.map((e) => edgeKey(e.a, e.b, e.kind)));
  const realEdges = new Set(real.edges.map((e) => edgeKey(map.get(e.a) ?? e.a, map.get(e.b) ?? e.b, e.kind)));
  const pairs = (s: Set<string>) => new Set([...s].map((k) => k.slice(0, k.lastIndexOf(':'))));
  let nodeDiff = 0;
  for (const n of certNodes) if (!realNodes.has(n)) nodeDiff++;
  for (const n of realNodes) if (!certNodes.has(n)) nodeDiff++;
  const missingEdges = [...certEdges].filter((k) => !realEdges.has(k)).sort(cmpStr);
  const extraEdges = [...realEdges].filter((k) => !certEdges.has(k)).sort(cmpStr);
  const cp = pairs(certEdges);
  const rp = pairs(realEdges);
  const pairsEqual = cp.size === rp.size && [...cp].every((k) => rp.has(k));
  return { nodeDiff, missingEdges, extraEdges, ged: nodeDiff + missingEdges.length + extraEdges.length, hardEqual: nodeDiff === 0 && pairsEqual };
}

/** Fidelity of a realised access graph against its certified instance. */
export function graphFidelity(cert: CertifiedInstance, access: AccessGraph): GraphFidelity {
  const real = accessGraphToInstance(access, cert.unitType);
  const certT: Tagged = { nodes: cert.nodes, edges: cert.accessEdges };
  const realT: Tagged = { nodes: real.nodes, edges: real.accessEdges };
  const identity = new Map(real.nodes.map((n) => [n.id, n.id]));
  let best = diff(certT, realT, identity);

  if (best.ged > 0) {
    // type-preserving bijection search (only when the type multisets agree)
    const byTypeCert = new Map<string, string[]>();
    const byTypeReal = new Map<string, string[]>();
    for (const n of cert.nodes) byTypeCert.set(n.type, [...(byTypeCert.get(n.type) ?? []), n.id]);
    for (const n of real.nodes) byTypeReal.set(n.type, [...(byTypeReal.get(n.type) ?? []), n.id]);
    const types = [...byTypeCert.keys()].sort(cmpStr);
    const sameMultiset =
      byTypeCert.size === byTypeReal.size && types.every((t) => (byTypeReal.get(t)?.length ?? -1) === (byTypeCert.get(t) as string[]).length);
    if (sameMultiset) {
      const groups = types.filter((t) => (byTypeCert.get(t) as string[]).length > 1);
      const map = new Map(identity);
      for (const t of types) {
        const c = (byTypeCert.get(t) as string[]).sort(cmpStr);
        const r = (byTypeReal.get(t) as string[]).sort(cmpStr);
        if (c.length === 1) map.set(r[0] as string, c[0] as string);
      }
      let tried = 0;
      const permute = (gi: number): void => {
        if (tried >= MAX_MAPPINGS || best.ged === 0) return;
        if (gi === groups.length) {
          tried++;
          const d = diff(certT, realT, map);
          if (d.ged < best.ged) best = d;
          return;
        }
        const t = groups[gi] as string;
        const c = (byTypeCert.get(t) as string[]).sort(cmpStr);
        const r = (byTypeReal.get(t) as string[]).sort(cmpStr);
        const usedC = new Set<string>();
        const assign = (ri: number): void => {
          if (tried >= MAX_MAPPINGS || best.ged === 0) return;
          if (ri === r.length) {
            permute(gi + 1);
            return;
          }
          for (const cid of c) {
            if (usedC.has(cid)) continue;
            usedC.add(cid);
            map.set(r[ri] as string, cid);
            assign(ri + 1);
            usedC.delete(cid);
          }
        };
        assign(0);
      };
      permute(0);
    }
  }
  const size = cert.nodes.length + cert.accessEdges.length;
  return {
    equalToCertified: best.hardEqual,
    missingEdges: best.missingEdges,
    extraEdges: best.extraEdges,
    ged: best.ged,
    compat: roundScore(size > 0 ? Math.max(0, 1 - best.ged / size) : 1),
  };
}
