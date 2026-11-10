/**
 * Space syntax on unit access graphs and the graph-only soft score (architektur-generator §4.15, §5.2;
 * Regelwerk C3 C-S1…C-S7, E4).
 *
 *   depth  = BFS depth from the root (EXT); −1 if unreachable
 *   TD     = Σ shortest-path lengths to all reachable nodes
 *   MD     = TD / (k − 1)                      (Regelwerk test case: k = 7, TD = 9 ⇒ MD = 1,5)
 *   RA     = 2 (MD − 1) / (k − 2)
 *   RRA    = RA / D_k,   D_k = 2 {k [log2((k + 2)/3) − 1] + 1} / ((k − 1)(k − 2))   (diamond value)
 *   integration = 1 / RRA (capped at 100 for RRA → 0, i.e. a node adjacent to all others)
 *   CV     = Σ_{neighbours} 1 / deg(neighbour)
 *   cyclomatic = E − V + C;  day: day zone ∪ DIELE; night: night zone ∪ FLUR (C-S4)
 *   modularityQ: Newman modularity with the zones as communities (C-S2)
 *   integrationSpearman: ρ(integration rank, target order DIELE/FLUR, WOHNEN, ESSEN, KUECHE, BAD, ZIMMER, SCHLAFEN) (C-S1)
 *
 * k is the size of the node's connected component (= |V| for connected graphs).
 */
import { roundScore } from '@/core';
import type { GraphInstance, Id, ProfileView, RoomSpec, SpaceSyntaxMetrics, SpaceSyntaxNode, UnitNodeType, Zone } from '@/model';
import {
  BEDROOM_TYPES, CIRC_TYPES, bfs, buildAdj, clamp01, cyclomaticOf, roomsOfKey, spearman, uniquePairs, zoneOfType,
} from './internal';

/** Maximum integration value (RRA → 0). */
const INTEGRATION_CAP = 100;

/** C-S1 target order (Regelwerk C3): lower = should be more integrated. */
const TARGET_RANK: Readonly<Record<string, number>> = {
  DIELE: 0, FLUR: 0, WOHNEN: 1, WOHNKUECHE: 1, ESSEN: 2, KUECHE: 3, KOCHNISCHE: 3,
  BAD: 4, WC: 4, ZIMMER: 5, SCHALTZIMMER: 5, SCHLAFEN: 6,
};

/** E4 weights of the graph-only parts (Regelwerk E4; C-S7 has no E4 weight – 0,05 [ANNAHME]). */
const SOFT_WEIGHTS: Readonly<Record<string, number>> = {
  'C-S1': 0.2, 'C-S2': 0.15, 'C-S3': 0.05, 'C-S4': 0.05, 'C-S5': 0.15, 'C-S7': 0.05,
};
/** C-S1: Spearman ρ ≥ 0,6 passes, full score from 0,8 (rules.json graphRules.soft). */
const CS1_PASS = 0.6;
const CS1_FULL = 0.8;
/** C-S2: modularity target Q ≥ 0,3. */
const CS2_Q = 0.3;
/** C-S7: CV of night room areas ≤ 0,25. */
const CS7_CV = 0.25;

function diamondD(k: number): number {
  if (k <= 2) return 1;
  return (2 * (k * (Math.log2((k + 2) / 3) - 1) + 1)) / ((k - 1) * (k - 2));
}

/** Space-syntax metrics of an undirected graph (multi-edges and self loops are ignored). */
export function spaceSyntax(
  nodes: { id: Id; type: UnitNodeType; zone?: Zone }[],
  edges: { a: Id; b: Id }[],
  root: Id,
): SpaceSyntaxMetrics {
  const ids = nodes.map((n) => n.id).sort();
  const typeOf = new Map<string, string>(nodes.map((n) => [n.id, n.type]));
  const zoneOf = new Map<string, Zone>(nodes.map((n) => [n.id, n.zone ?? zoneOfType(n.type)]));
  const adj = buildAdj(ids, edges);
  const pairs = uniquePairs(edges).filter((e) => typeOf.has(e.a) && typeOf.has(e.b));
  const fromRoot = bfs(adj, root);
  const perNode: Record<Id, SpaceSyntaxNode> = {};
  for (const id of ids) {
    const d = bfs(adj, id);
    let TD = 0;
    for (const x of d.values()) TD += x;
    const k = d.size;
    const MD = k > 1 ? TD / (k - 1) : 0;
    const RA = k > 2 ? (2 * (MD - 1)) / (k - 2) : 0;
    const RRA = k > 2 ? RA / diamondD(k) : 0;
    let CV = 0;
    for (const v of adj.get(id) ?? []) CV += 1 / Math.max(1, (adj.get(v) ?? []).length);
    perNode[id] = {
      depth: fromRoot.get(id) ?? -1,
      TD,
      MD: roundScore(MD),
      RA: roundScore(RA),
      RRA: roundScore(RRA),
      integration: k > 2 ? roundScore(Math.min(INTEGRATION_CAP, 1 / Math.max(RRA, 1 / INTEGRATION_CAP))) : 0,
      CV: roundScore(CV),
    };
  }
  // modularity with zones as communities
  const m = pairs.length;
  let Q = 0;
  if (m > 0) {
    const lc = new Map<Zone, number>();
    const dc = new Map<Zone, number>();
    for (const e of pairs) {
      const za = zoneOf.get(e.a) as Zone;
      const zb = zoneOf.get(e.b) as Zone;
      if (za === zb) lc.set(za, (lc.get(za) ?? 0) + 1);
    }
    for (const id of ids) {
      const z = zoneOf.get(id) as Zone;
      dc.set(z, (dc.get(z) ?? 0) + (adj.get(id) ?? []).length);
    }
    for (const z of [...dc.keys()].sort()) Q += (lc.get(z) ?? 0) / m - ((dc.get(z) ?? 0) / (2 * m)) ** 2;
  }
  // Spearman of integration order vs target order
  const ranked = ids.filter((id) => TARGET_RANK[typeOf.get(id) as string] !== undefined);
  const rho = spearman(
    ranked.map((id) => -(perNode[id] as SpaceSyntaxNode).integration),
    ranked.map((id) => TARGET_RANK[typeOf.get(id) as string] as number),
  );
  const rootNode = perNode[root];
  const reachable = fromRoot.size;
  let meanDepth = 0;
  if (rootNode && reachable > 1) meanDepth = rootNode.TD / (reachable - 1);
  const dayIds = ids.filter((id) => zoneOf.get(id) === 'day' || typeOf.get(id) === 'DIELE');
  const nightIds = ids.filter((id) => zoneOf.get(id) === 'night' || typeOf.get(id) === 'FLUR');
  return {
    root,
    perNode,
    meanDepth: roundScore(meanDepth),
    cyclomatic: cyclomaticOf(ids, pairs),
    cyclomaticDay: cyclomaticOf(dayIds, pairs),
    cyclomaticNight: cyclomaticOf(nightIds, pairs),
    modularityQ: roundScore(Q),
    integrationSpearman: roundScore(rho),
  };
}

function roomSpecOf(P: ProfileView, type: string): RoomSpec | undefined {
  const rooms = P.tryGet('design.rooms') as Record<string, RoomSpec | undefined> | undefined;
  return rooms?.[type];
}

/**
 * Graph-only soft score 0..1 of an instance before geometry (C-S1…C-S5, C-S7; weights from Regelwerk E4,
 * normalised over the parts available without geometry). `parts` holds each part 0..1.
 */
export function graphSoftScore(g: GraphInstance, P: ProfileView): { score: number; parts: Record<string, number> } {
  const zone = new Map<string, Zone>(g.nodes.map((n) => [n.id, zoneOfType(n.type, P)]));
  const type = new Map<string, string>(g.nodes.map((n) => [n.id, n.type]));
  const root = g.nodes.find((n) => n.type === 'EXT')?.id ?? 'ext';
  const syn = spaceSyntax(
    g.nodes.map((n) => ({ id: n.id, type: n.type, zone: zone.get(n.id) as Zone })),
    g.accessEdges,
    root,
  );
  const ids = g.nodes.map((n) => n.id).sort();
  const adj = buildAdj(ids, g.accessEdges);
  const rooms = roomsOfKey(g.unitType);
  const of = (pred: (t: string) => boolean) => ids.filter((id) => pred(type.get(id) as string));
  const node = (id: string) => syn.perNode[id] as SpaceSyntaxNode;
  const bedrooms = of((t) => BEDROOM_TYPES.has(t));
  const parts: Record<string, number> = {};

  // C-S1 integration order
  {
    const living = of((t) => t === 'WOHNEN' || t === 'WOHNKUECHE' || t === 'ESSEN' || t === 'DIELE');
    let orderOk = 1;
    if (living.length && bedrooms.length) {
      const maxLiving = Math.max(...living.map((id) => node(id).RRA));
      const minBed = Math.min(...bedrooms.map((id) => node(id).RRA));
      orderOk = maxLiving < minBed ? 1 : 0;
    }
    const rho = syn.integrationSpearman;
    const sp = rho >= CS1_FULL ? 1 : rho >= CS1_PASS ? 0.6 + (0.4 * (rho - CS1_PASS)) / (CS1_FULL - CS1_PASS) : Math.max(0, rho);
    parts['C-S1'] = 0.5 * orderOk + 0.5 * sp;
  }
  // C-S2 day/night zoning
  {
    let cross = 0;
    for (const e of uniquePairs(g.accessEdges)) {
      const za = zone.get(e.a);
      const zb = zone.get(e.b);
      if ((za === 'day' && zb === 'night') || (za === 'night' && zb === 'day')) cross++;
    }
    const day = ids.filter((id) => zone.get(id) === 'day');
    const night = ids.filter((id) => zone.get(id) === 'night');
    const avoid = (z: Zone) => bfs(adj, root, (id) => zone.get(id) !== z);
    const viaNoDay = avoid('day');
    const viaNoNight = avoid('night');
    const sep = (night.every((id) => viaNoDay.has(id)) ? 0.5 : 0) + (day.every((id) => viaNoNight.has(id)) ? 0.5 : 0);
    parts['C-S2'] = 0.5 * Math.max(0, 1 - 0.5 * cross) + 0.25 * sep + 0.25 * clamp01(syn.modularityQ / CS2_Q);
  }
  // C-S3 control value
  {
    const cand = ids.filter((id) => type.get(id) !== 'EXT');
    let best = '';
    let bestCv = -1;
    for (const id of cand) {
      const cv = node(id).CV;
      if (cv > bestCv) {
        bestCv = cv;
        best = id;
      }
    }
    const argOk = best !== '' && CIRC_TYPES.has(type.get(best) as string) ? 1 : 0;
    const bedOk = bedrooms.length ? bedrooms.filter((id) => node(id).CV < 1).length / bedrooms.length : 1;
    parts['C-S3'] = 0.5 * argOk + 0.5 * bedOk;
  }
  // C-S4 ring logic (day ring from 3 rooms, night tree)
  {
    const dayRing = rooms >= 3 ? (syn.cyclomaticDay >= 1 ? 1 : 0) : 1;
    const nightTree = syn.cyclomaticNight === 0 ? 1 : 0;
    parts['C-S4'] = 0.5 * dayRing + 0.5 * nightTree;
  }
  // C-S5 circulation economy (graph part: door degree of DIELE ≥ 3, #circulation nodes ≤ ceil(rooms/3))
  {
    const diele = of((t) => t === 'DIELE');
    const degOk = diele.length ? (Math.max(...diele.map((id) => (adj.get(id) ?? []).length)) >= 3 ? 1 : 0) : 0;
    const nCirc = of((t) => CIRC_TYPES.has(t)).length;
    const circOk = nCirc <= Math.max(1, Math.ceil(rooms / 3)) ? 1 : 0;
    parts['C-S5'] = 0.5 * degOk + 0.5 * circOk;
  }
  // C-S7 neutrality: CV of night room (target) areas ≤ 0,25; every night room reached from circulation
  {
    let cvPart = 1;
    if (bedrooms.length >= 2) {
      const areas = bedrooms.map((id) => {
        const s = roomSpecOf(P, type.get(id) as string);
        return s ? (typeof s.targetArea === 'number' ? s.targetArea : s.minArea) : 0;
      });
      const mean = areas.reduce((a, b) => a + b, 0) / areas.length;
      const sd = Math.sqrt(areas.reduce((a, b) => a + (b - mean) ** 2, 0) / areas.length);
      const cv = mean > 0 ? sd / mean : 0;
      cvPart = cv <= CS7_CV ? 1 : clamp01(1 - (cv - CS7_CV) / CS7_CV);
    }
    const own = bedrooms.length
      ? bedrooms.filter((id) => (adj.get(id) ?? []).some((nb) => CIRC_TYPES.has(type.get(nb) as string))).length / bedrooms.length
      : 1;
    parts['C-S7'] = 0.5 * cvPart + 0.5 * own;
  }
  let wsum = 0;
  let s = 0;
  for (const k of Object.keys(SOFT_WEIGHTS).sort()) {
    const w = SOFT_WEIGHTS[k] as number;
    const p = roundScore(clamp01(parts[k] ?? 0));
    parts[k] = p;
    wsum += w;
    s += w * p;
  }
  return { score: roundScore(wsum > 0 ? s / wsum : 0), parts };
}
