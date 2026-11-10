/**
 * Certification (architektur-generator §4.8, S8): hard graph rules on template instances and re-checks on
 * extracted access graphs. The rule logic lives in check.ts (shared with expand.ts without an import cycle).
 */
import { cmpStr } from '@/core';
import {
  UNIT_TYPE_KEYS,
  type AccessGraph, type CertificationResult, type CertifiedInstance, type ExpandOptions, type GraphInstance,
  type GraphInstanceEdge, type GraphInstanceNode, type ProfileView, type RulesJson, type UnitNodeType, type UnitTemplate,
  type UnitTypeKey,
} from '@/model';
import { instanceEdgeSignature, instanceWlHash } from './canon';
import { certify } from './check';
import { mergePatternOf } from './expand';
import { bfs, buildAdj, zoneOfType } from './internal';
import { spaceSyntax } from './syntax';
import { templateFor } from './templates';
import { expandWithVariants } from './variants';

export { certify } from './check';

/**
 * Cap used for the library certification: all certified instances are kept (the 3 Zi template has ≈ 550 with
 * extensions), so a pattern contract can never miss its instance because of the cut-off. The ExpandOptions
 * default (64) is for callers that only want the best instances.
 */
export const LIBRARY_MAX_INSTANCES = 4096;

/**
 * Default expansion options for a unit type: area surplus = template band width (max − min), so the library
 * also contains the extension instances (> 8 m²); washing machine space for BY-like profiles in BF/R mode
 * (`law.barrierFree.washingMachineSpace`, Art. 48 BayBO). Keeps all instances (LIBRARY_MAX_INSTANCES).
 * TODO(architektur-generator §3, S7/S8 < 10 ms): expansion of all five templates takes ≈ 100–150 ms once per
 * worker and profile hash (cached in certifyLibrary); incremental certification of prefixes would cut that.
 */
export function defaultExpandOptions(rules: RulesJson, P: ProfileView, t: UnitTypeKey): ExpandOptions {
  const tpl = rules.unitTemplates[t];
  const surplus = tpl ? Math.max(0, tpl.area[1] - tpl.area[0]) : 0;
  const bf = P.tryGet('law.barrierFree');
  return {
    mode: P.mode,
    state: P.state,
    areaSurplus: surplus,
    washingMachineSpace: P.mode !== 'standard' && !!bf?.washingMachineSpace,
    maxInstances: LIBRARY_MAX_INSTANCES,
  };
}

/** Promotes a certified GraphInstance to a CertifiedInstance (depths, edge signature, baseline syntax). */
export function toCertifiedInstance(g: GraphInstance, P: ProfileView): CertifiedInstance {
  const root = g.nodes.find((n) => n.type === 'EXT')?.id ?? 'ext';
  const syntax = spaceSyntax(g.nodes.map((n) => ({ id: n.id, type: n.type, zone: zoneOfType(n.type, P) })), g.accessEdges, root);
  const depth = bfs(buildAdj(g.nodes.map((n) => n.id), g.accessEdges), root);
  const depthByNode: Record<string, number> = {};
  for (const n of [...g.nodes].sort((a, b) => cmpStr(a.id, b.id))) depthByNode[n.id] = depth.get(n.id) ?? -1;
  return {
    ...structuredClone(g),
    certified: true,
    depthByNode,
    edgeSignature: instanceEdgeSignature(g),
    profileHash: P.data.hash,
    baselineSyntax: syntax,
  };
}

/**
 * Expands and certifies all unit types (sorted per type as expandTemplate). RFC 013: with
 * `templateVariants` ≠ 'aus' the new instances of the enabled template variants follow the base instances.
 */
export function certifyInstances(
  rules: RulesJson,
  P: ProfileView,
  optsFor: (t: UnitTypeKey) => ExpandOptions,
): Record<UnitTypeKey, CertifiedInstance[]> {
  const out = {} as Record<UnitTypeKey, CertifiedInstance[]>;
  for (const t of UNIT_TYPE_KEYS) {
    if (!rules.unitTemplates[t]) {
      out[t] = [];
      continue;
    }
    const tpl = templateFor(rules, t);
    out[t] = expandWithVariants(tpl, optsFor(t), P).map((g) => toCertifiedInstance(g, P));
  }
  return out;
}

/**
 * Node ids of an extracted access graph in tag space: EXT → 'ext', rooms → their tag (template node id, merged
 * 'k+e'); on a collision (or without tag) the node keeps its own id. Visits nodes in id order (deterministic).
 */
export function accessGraphIdMap(access: AccessGraph): Map<string, string> {
  const idMap = new Map<string, string>();
  const used = new Set<string>();
  for (const n of [...access.nodes].sort((a, b) => cmpStr(a.id, b.id))) {
    let id = n.type === 'EXT' ? 'ext' : (n.tag ?? n.id);
    if (used.has(id)) id = n.id;
    used.add(id);
    idMap.set(n.id, id);
  }
  return idMap;
}

/**
 * Converts an extracted access graph to an instance-like graph in tag space: EXT → 'ext', rooms → their tag
 * (template node id, merged 'k+e'), members = tag split at '+'. Nodes without tag keep their id.
 */
export function accessGraphToInstance(access: AccessGraph, unitType: UnitTypeKey): GraphInstance {
  const idMap = accessGraphIdMap(access);
  const nodes: GraphInstanceNode[] = [];
  for (const n of [...access.nodes].sort((a, b) => cmpStr(a.id, b.id))) {
    const id = idMap.get(n.id) as string;
    nodes.push({ id, type: n.type as UnitNodeType, members: id === 'ext' ? ['ext'] : id.split('+') });
  }
  const edges: GraphInstanceEdge[] = [];
  for (const e of access.edges) {
    if (e.kind !== 'door' && e.kind !== 'open' && e.kind !== 'entrance') continue;
    const a = idMap.get(e.a);
    const b = idMap.get(e.b);
    if (a === undefined || b === undefined) continue;
    edges.push({ a, b, kind: e.kind });
  }
  edges.sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b) || cmpStr(x.kind, y.kind));
  nodes.sort((x, y) => cmpStr(x.id, y.id));
  const g: GraphInstance = {
    id: '', unitType, nodes, accessEdges: edges, shaftAdjacent: [], choices: { source: 'extract' },
    mergePattern: mergePatternOf(nodes), wlHash: '', graphSoft: 0,
  };
  g.wlHash = instanceWlHash(g);
  g.id = `${unitType}#${g.wlHash.slice(0, 8)}`;
  return g;
}

/** Re-check of the hard graph rules on a graph extracted from geometry. */
export function certifyAccessGraph(access: AccessGraph, tpl: UnitTemplate, P: ProfileView): CertificationResult {
  return certify(accessGraphToInstance(access, tpl.key), tpl, P);
}
