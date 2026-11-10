/**
 * Template expansion (architektur-generator §4.8, S7): every choice point of a rules.json access-graph template
 * is multiplied out, each concrete graph is certified, deduplicated by WL hash (best graphSoft per hash) and the
 * result is sorted by graphSoft desc, wlHash asc.
 *
 * Options: `kitchenMode` is applied by gen/unit (kitchen.ts, a filter on the pattern/instance kitchen kind);
 * `avoidPassThrough` is passed to the certification (check.ts); `storageNode` orders the result (ABSTELL node is
 * optional in the templates since rules.json 1.1.1).
 *
 * Choice points (sorted by kind, then id – the enumeration order never depends on the template's array order):
 *   node      optional node: 'incl' | 'excl'; `optional: 'niche'`: 'incl' | 'niche' (niche ⇒ its door|open edges
 *             are 'open', i.e. an entrance niche of the living room, C-H1 for 1 Zi); en-suite nodes only with an
 *             area surplus > 8 m²
 *   merge     `mayMergeWith`: 'sep' | 'merge:<target>' (k|e|w, k+e|w, k|e+w, k+e+w);
 *             `inside` (Kochnische in Wohnen): 'open:<host>' | 'merge:<host>'
 *   extension area surplus > 8 m² (or BY + BF washing machine space): 'none' | 'hwr' | 'ensuite' | 'ankleide' (RFC 021)
 *   endpoint  'd|fl' alternatives (only alternatives that are present)
 *   edgeOpt   optional edges incl. the day ring d–k: 'on' | 'off' (forced 'on' for the only edge of a node)
 *   kind      'door|open': 'door' | 'open'
 * Irrelevant choice points (edge not present, endpoint excluded …) get their first allowed option only, so
 * equivalent assignments are not enumerated twice.
 *
 * Merged nodes: id = members in chain order joined by '+' ('k+e', 'e+w', 'k+e+w'); type: WOHNEN+KUECHE ⇒
 * WOHNKUECHE, WOHNEN (+ESSEN/KOCHNISCHE) ⇒ WOHNEN, KUECHE+ESSEN ⇒ KUECHE. Pattern contracts (gen/unit/library)
 * must use the same ids and types to bind (contract.ts).
 */
import { InvariantError, cmpStr, stableStringify } from '@/core';
import { ANKLEIDE_TAG } from '@/model';
import type {
  AccessEdgeKind, ExpandOptions, GraphInstance, GraphInstanceEdge, GraphInstanceNode, ProfileView, TemplateEdge,
  TemplateNode, UnitNodeType, UnitTemplate,
} from '@/model';
import { instanceWlHash } from './canon';
import { certify } from './check';
import { graphSoftScore } from './syntax';

export interface ChoicePoint {
  id: string;
  kind: 'node' | 'merge' | 'endpoint' | 'kind' | 'edgeOpt' | 'extension';
  options: string[];
}

/** Area surplus (m²) above which extension nodes are activated (architektur-generator §4.8). */
export const EXTENSION_SURPLUS_M2 = 8;
/** Default cap after dedupe (ExpandOptions.maxInstances). */
export const DEFAULT_MAX_INSTANCES = 64;
/** Safety cap on raw assignments (data error guard; the real templates stay far below). */
const MAX_RAW_ASSIGNMENTS = 200_000;

const KIND_ORDER: Readonly<Record<ChoicePoint['kind'], number>> = { node: 0, merge: 1, extension: 2, endpoint: 3, edgeOpt: 4, kind: 5 };
const KIND_STRENGTH: Readonly<Record<AccessEdgeKind, number>> = { entrance: 3, door: 2, open: 1 };
/** Order of the kitchen/dining/living chain in merge patterns. */
const KEW_RANK: Readonly<Record<string, number>> = { KUECHE: 0, KOCHNISCHE: 0, WOHNKUECHE: 0, ESSEN: 1, WOHNEN: 2 };

interface PlanEdge {
  key: string;
  alts: string[];
  b: string;
  kinds: AccessEdgeKind[];
  required: boolean;
  endpointCp?: string;
  optCp?: string;
  kindCp?: string;
}

interface Plan {
  tpl: UnitTemplate;
  nodes: Map<string, TemplateNode>;
  edges: PlanEdge[];
  shaftAdj: string[];
  cps: ChoicePoint[];
  nodeCp: Map<string, string>;
  mergeCp: Map<string, string>;
  extensionCp?: string;
  /** id of the extension en-suite bath ('b2' unless taken) */
  ensuiteId: string;
  /** BY + BF: washing machine space is recorded in choices.wm ('hwr' or 'bad') */
  washingMachine: boolean;
  /** choice point id → merging node id / plan edge */
  mergeNodeOfCp: Map<string, string>;
  edgeOfCp: Map<string, PlanEdge>;
}

function isAccessKind(k: string): k is AccessEdgeKind {
  return k === 'door' || k === 'open' || k === 'entrance';
}

/** Merged node type (see module comment). */
export function mergedType(types: readonly string[]): UnitNodeType {
  const s = new Set(types);
  if (s.has('WOHNKUECHE')) return 'WOHNKUECHE';
  if (s.has('WOHNEN') && s.has('KUECHE')) return 'WOHNKUECHE';
  if (s.has('WOHNEN')) return 'WOHNEN';
  if (s.has('KUECHE')) return 'KUECHE';
  if (s.has('KOCHNISCHE')) return 'KOCHNISCHE';
  return types[types.length - 1] as UnitNodeType;
}

/** Merge pattern of the kitchen/dining/living chain, e.g. 'k+e|w' (groups by rank, '|' separated). */
export function mergePatternOf(nodes: readonly GraphInstanceNode[]): string {
  return nodes
    .filter((n) => KEW_RANK[n.type] !== undefined)
    .sort((a, b) => (KEW_RANK[a.type] as number) - (KEW_RANK[b.type] as number) || cmpStr(a.id, b.id))
    .map((n) => n.members.join('+'))
    .join('|');
}

function buildPlan(tpl: UnitTemplate, opts: ExpandOptions): Plan {
  const nodes = new Map<string, TemplateNode>();
  for (const n of [...tpl.accessGraph.nodes].sort((a, b) => cmpStr(a.id, b.id))) {
    if (nodes.has(n.id)) throw new InvariantError(`Vorlage ${tpl.key}: doppelte Knoten-Id '${n.id}'`);
    nodes.set(n.id, n);
  }
  const cps: ChoicePoint[] = [];
  const used = new Set<string>();
  const uid = (base: string) => {
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}#${i}`;
    used.add(id);
    return id;
  };
  const nodeCp = new Map<string, string>();
  const mergeCp = new Map<string, string>();
  const surplus = opts.areaSurplus > EXTENSION_SURPLUS_M2;

  for (const n of nodes.values()) {
    if (n.type === 'EXT') continue;
    if (n.optional === 'niche') {
      const id = uid(n.id);
      nodeCp.set(n.id, id);
      cps.push({ id, kind: 'node', options: ['incl', 'niche'] });
    } else if (n.optional === true) {
      const id = uid(n.id);
      nodeCp.set(n.id, id);
      cps.push({ id, kind: 'node', options: n.ensuiteOf && !surplus ? ['excl'] : ['incl', 'excl'] });
    }
  }
  for (const n of nodes.values()) {
    const target = n.mayMergeWith ?? n.inside;
    if (!target || !nodes.has(target)) continue;
    const id = uid(nodeCp.has(n.id) ? `${n.id}:merge` : n.id);
    mergeCp.set(n.id, id);
    cps.push({ id, kind: 'merge', options: n.mayMergeWith ? ['sep', `merge:${target}`] : [`open:${target}`, `merge:${target}`] });
  }
  const hasEnsuiteNode = [...nodes.values()].some((n) => n.ensuiteOf);
  const hasBedroom = [...nodes.values()].some((n) => n.type === 'SCHLAFEN');
  const ensuiteId = nodes.has('b2') ? 'b2x' : 'b2';
  const ext: string[] = ['none'];
  if (surplus || opts.washingMachineSpace) ext.push('hwr');
  if (surplus && hasBedroom && !hasEnsuiteNode) ext.push('ensuite');
  // RFC 021 (Nutzer 04.11.2026): Ankleide – a dressing room off the bedroom, only where the geometry allows it
  if (surplus && hasBedroom) ext.push('ankleide');
  let extensionCp: string | undefined;
  if (ext.length > 1) {
    extensionCp = uid('extension');
    cps.push({ id: extensionCp, kind: 'extension', options: ext });
  }

  const edges: PlanEdge[] = [];
  const shaftAdj: string[] = [];
  for (const e of templateEdges(tpl.accessGraph) as TemplateEdge[]) {
    if (e.kind === 'adj') {
      if (e.b === 'SCHACHT') shaftAdj.push(e.a);
      else if (e.a === 'SCHACHT') shaftAdj.push(e.b);
      continue;
    }
    const alts = e.a.split('|').filter((x) => x.length > 0);
    const kinds = e.kind.split('|').filter(isAccessKind);
    if (!alts.length || !kinds.length || !nodes.has(e.b) || alts.some((x) => !nodes.has(x))) {
      throw new InvariantError(`Vorlage ${tpl.key}: ungültige Kante ${e.a}–${e.b} (${e.kind})`);
    }
    const pe: PlanEdge = { key: `${e.a}-${e.b}`, alts, b: e.b, kinds, required: e.required };
    if (alts.length > 1) {
      pe.endpointCp = uid(`${e.a}→${e.b}`);
      cps.push({ id: pe.endpointCp, kind: 'endpoint', options: [...alts] });
    }
    if (!e.required) {
      pe.optCp = uid(e.softRing ? 'ring' : `${e.a}-${e.b}:opt`);
      cps.push({ id: pe.optCp, kind: 'edgeOpt', options: ['on', 'off'] });
    }
    if (kinds.length > 1) {
      pe.kindCp = uid(`${e.a}-${e.b}`);
      cps.push({ id: pe.kindCp, kind: 'kind', options: [...kinds] });
    }
    edges.push(pe);
  }
  cps.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || cmpStr(a.id, b.id));
  const mergeNodeOfCp = new Map<string, string>([...mergeCp].map(([n, c]) => [c, n]));
  const edgeOfCp = new Map<string, PlanEdge>();
  for (const pe of edges) for (const c of [pe.endpointCp, pe.optCp, pe.kindCp]) if (c) edgeOfCp.set(c, pe);
  const plan: Plan = {
    tpl, nodes, edges, shaftAdj: [...new Set(shaftAdj)].sort(cmpStr), cps, nodeCp, mergeCp, ensuiteId,
    washingMachine: opts.washingMachineSpace, mergeNodeOfCp, edgeOfCp,
  };
  if (extensionCp) plan.extensionCp = extensionCp;
  return plan;
}

type Asg = Record<string, string | undefined>;

function present(plan: Plan, asg: Asg, id: string): boolean {
  const n = plan.nodes.get(id);
  if (!n) return false;
  const cp = plan.nodeCp.get(id);
  if (!cp) return true;
  const v = asg[cp];
  return v === undefined ? true : v !== 'excl';
}

function isNiche(plan: Plan, asg: Asg, id: string): boolean {
  const cp = plan.nodeCp.get(id);
  return cp !== undefined && asg[cp] === 'niche';
}

/** member → group root via merge choices (only between present nodes). */
function mergeParent(plan: Plan, asg: Asg): Map<string, string> {
  const parent = new Map<string, string>();
  for (const [nid, cp] of plan.mergeCp) {
    const val = asg[cp];
    if (!val || !val.startsWith('merge:')) continue;
    const t = val.slice(6);
    if (present(plan, asg, nid) && present(plan, asg, t)) parent.set(nid, t);
  }
  return parent;
}

function rootOf(parent: ReadonlyMap<string, string>, id: string): { root: string; dist: number } {
  let r = id;
  let d = 0;
  const seen = new Set<string>([id]);
  while (parent.has(r)) {
    r = parent.get(r) as string;
    d++;
    if (seen.has(r)) throw new InvariantError(`Zyklische Zusammenlegung bei '${id}'`);
    seen.add(r);
  }
  return { root: r, dist: d };
}

/** Count of present access edges incident to node `id` (template edges, any endpoint alternative). */
function onlyEdgeOf(plan: Plan, asg: Asg, pe: PlanEdge): boolean {
  const ends = [...pe.alts.filter((a) => present(plan, asg, a)), pe.b].filter((x) => present(plan, asg, x));
  for (const x of ends) {
    if (plan.nodes.get(x)?.type === 'EXT') continue;
    const count = plan.edges.filter((o) => o.b === x || o.alts.includes(x)).length;
    const inside = plan.nodes.get(x)?.inside ? 1 : 0;
    if (count + inside === 1) return true;
    if (plan.nodes.get(x)?.ensuiteOf) return true;
  }
  return false;
}

function allowedOptions(plan: Plan, asg: Asg, cp: ChoicePoint): string[] {
  switch (cp.kind) {
    case 'node':
    case 'extension':
      return cp.options;
    case 'merge': {
      const nid = plan.mergeNodeOfCp.get(cp.id) as string;
      const target = (cp.options[1] as string).slice(6);
      if (!present(plan, asg, nid) || !present(plan, asg, target)) return [cp.options[0] as string];
      return cp.options;
    }
    case 'endpoint': {
      const pe = plan.edgeOfCp.get(cp.id) as PlanEdge;
      const alts = pe.alts.filter((a) => present(plan, asg, a));
      if (!present(plan, asg, pe.b) || alts.length === 0) return [cp.options[0] as string];
      return alts;
    }
    case 'edgeOpt': {
      const pe = plan.edgeOfCp.get(cp.id) as PlanEdge;
      const a = pe.endpointCp ? asg[pe.endpointCp] ?? pe.alts[0] : pe.alts[0];
      if (!a || !present(plan, asg, a) || !present(plan, asg, pe.b)) return ['off'];
      const parent = mergeParent(plan, asg);
      if (rootOf(parent, a).root === rootOf(parent, pe.b).root) return ['off'];
      if (onlyEdgeOf(plan, asg, pe)) return ['on'];
      return cp.options;
    }
    case 'kind': {
      const pe = plan.edgeOfCp.get(cp.id) as PlanEdge;
      const a = pe.endpointCp ? asg[pe.endpointCp] ?? pe.alts[0] : pe.alts[0];
      const active = !!a && present(plan, asg, a) && present(plan, asg, pe.b) && (!pe.optCp || asg[pe.optCp] !== 'off');
      if (!active) return [cp.options[0] as string];
      const parent = mergeParent(plan, asg);
      if (rootOf(parent, a).root === rootOf(parent, pe.b).root) return [cp.options[0] as string];
      if ((isNiche(plan, asg, a) || isNiche(plan, asg, pe.b)) && cp.options.includes('open')) return ['open'];
      return cp.options;
    }
  }
}

interface RawEdge extends GraphInstanceEdge { required: boolean }

/** Builds the concrete graph of a complete assignment; null if the combination is degenerate (parallel edges). */
function instantiate(plan: Plan, asg: Asg): GraphInstance | null {
  const tpl = plan.tpl;
  const presentIds = [...plan.nodes.keys()].filter((id) => present(plan, asg, id));
  const parent = mergeParent(plan, asg);
  const groups = new Map<string, { id: string; dist: number }[]>();
  for (const id of presentIds) {
    const { root, dist } = rootOf(parent, id);
    const g = groups.get(root) ?? [];
    g.push({ id, dist });
    groups.set(root, g);
  }
  const gid = new Map<string, string>();
  const nodes: GraphInstanceNode[] = [];
  for (const root of [...groups.keys()].sort(cmpStr)) {
    const members = (groups.get(root) as { id: string; dist: number }[]).sort((a, b) => b.dist - a.dist || cmpStr(a.id, b.id)).map((m) => m.id);
    const id = members.join('+');
    for (const m of members) gid.set(m, id);
    const types = members.map((m) => (plan.nodes.get(m) as TemplateNode).type);
    nodes.push({ id, type: members.length > 1 ? mergedType(types) : (types[0] as UnitNodeType), members });
  }
  const ext = asg[plan.extensionCp ?? ''] ?? 'none';
  const firstOfType = (t: string) => presentIds.filter((id) => plan.nodes.get(id)?.type === t).sort(cmpStr)[0];
  const raw: RawEdge[] = [];
  const isExt = (id: string) => plan.nodes.get(id)?.type === 'EXT';
  // a bedroom whose template edge offers 'd|fl' and that is attached to the Diele while a Flur is present
  let roomAtDiele = false;
  for (const pe of plan.edges) {
    if (pe.optCp && asg[pe.optCp] === 'off') continue;
    const a = pe.endpointCp ? (asg[pe.endpointCp] as string) : (pe.alts[0] as string);
    if (!present(plan, asg, a) || !present(plan, asg, pe.b)) continue;
    const bt = plan.nodes.get(pe.b)?.type;
    if (a === 'd' && pe.alts.includes('fl') && present(plan, asg, 'fl') && (bt === 'ZIMMER' || bt === 'SCHLAFEN')) roomAtDiele = true;
    const ga = gid.get(a) as string;
    const gb = gid.get(pe.b) as string;
    if (ga === gb) continue;
    let kind = (pe.kindCp ? asg[pe.kindCp] : pe.kinds[0]) as AccessEdgeKind;
    if (isExt(a) || isExt(pe.b)) kind = 'entrance';
    raw.push({ a: ga, b: gb, kind, required: pe.required });
  }
  // Nutzer 02.11.2026 (Riegel-Dreispänner): a Zimmer may open to the Diele instead of the Flur only where Diele and
  // Flur are one open corridor (d–fl 'open'); a Diele closed off from the Flur by a door keeps its rooms at the Flur
  if (roomAtDiele) {
    const gd = gid.get('d');
    const gf = gid.get('fl');
    const dfl = raw.find((e) => (e.a === gd && e.b === gf) || (e.a === gf && e.b === gd));
    if (!dfl || dfl.kind !== 'open') return null;
  }
  for (const [nid, cp] of [...plan.mergeCp].sort((x, y) => cmpStr(x[0], y[0]))) {
    const val = asg[cp];
    if (!val || !val.startsWith('open:') || !present(plan, asg, nid)) continue;
    const host = val.slice(5);
    if (!present(plan, asg, host)) continue;
    raw.push({ a: gid.get(host) as string, b: gid.get(nid) as string, kind: 'open', required: true });
  }
  const shaft = new Set<string>();
  for (const s of plan.shaftAdj) if (present(plan, asg, s)) shaft.add(gid.get(s) as string);
  if (ext === 'hwr') {
    const host = firstOfType('FLUR') ?? firstOfType('DIELE');
    if (!host) return null;
    nodes.push({ id: 'hwr', type: 'ABSTELL', members: ['hwr'] });
    raw.push({ a: gid.get(host) as string, b: 'hwr', kind: 'door', required: true });
  } else if (ext === 'ensuite') {
    const host = firstOfType('SCHLAFEN');
    if (!host) return null;
    nodes.push({ id: plan.ensuiteId, type: 'BAD', members: [plan.ensuiteId] });
    raw.push({ a: gid.get(host) as string, b: plan.ensuiteId, kind: 'door', required: true });
    shaft.add(plan.ensuiteId);
  } else if (ext === 'ankleide') {
    const host = firstOfType('SCHLAFEN');
    if (!host) return null;
    nodes.push({ id: ANKLEIDE_TAG, type: 'ABSTELL', members: [ANKLEIDE_TAG] });
    raw.push({ a: gid.get(host) as string, b: ANKLEIDE_TAG, kind: 'door', required: true });
  }
  // parallel edges after contraction: degenerate unless all were required (then keep the strongest kind)
  const byPair = new Map<string, RawEdge[]>();
  for (const e of raw) {
    const k = e.a < e.b ? `${e.a}\u0000${e.b}` : `${e.b}\u0000${e.a}`;
    const l = byPair.get(k) ?? [];
    l.push(e);
    byPair.set(k, l);
  }
  const edges: GraphInstanceEdge[] = [];
  for (const k of [...byPair.keys()].sort(cmpStr)) {
    const l = byPair.get(k) as RawEdge[];
    if (l.length > 1 && l.some((e) => !e.required)) return null;
    const best = [...l].sort((x, y) => KIND_STRENGTH[y.kind] - KIND_STRENGTH[x.kind])[0] as RawEdge;
    edges.push({ a: best.a, b: best.b, kind: best.kind });
  }
  edges.sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b) || cmpStr(x.kind, y.kind));
  nodes.sort((x, y) => cmpStr(x.id, y.id));
  const choices: Record<string, string> = {};
  for (const cp of plan.cps) choices[cp.id] = asg[cp.id] as string;
  if (plan.washingMachine) choices['wm'] = ext === 'hwr' ? 'hwr' : 'bad';
  return {
    id: '',
    unitType: tpl.key,
    nodes,
    accessEdges: edges,
    shaftAdjacent: [...shaft].sort(cmpStr),
    choices,
    mergePattern: mergePatternOf(nodes),
    wlHash: '',
    graphSoft: 0,
  };
}

/** C-H2 prefix check: an edge whose endpoint choice is made must not join a forbidden type pair. */
function prefixOk(plan: Plan, asg: Asg): boolean {
  const forb = plan.tpl.accessGraph.forbidden;
  for (const pe of plan.edges) {
    if (pe.endpointCp && asg[pe.endpointCp] === undefined) continue;
    const a = pe.endpointCp ? (asg[pe.endpointCp] as string) : (pe.alts[0] as string);
    const ta = plan.nodes.get(a)?.type;
    const tb = plan.nodes.get(pe.b)?.type;
    if (!ta || !tb) continue;
    if (forb.some(([x, y]) => (x === ta && y === tb) || (x === tb && y === ta))) {
      if (!pe.required && pe.optCp && asg[pe.optCp] !== 'on') continue;
      if (present(plan, asg, a) && present(plan, asg, pe.b)) return false;
    }
  }
  return true;
}

/**
 * Edges of a template graph as the expansion uses them, sorted. Nutzer 02.11.2026 (Riegel-Dreispänner, Zimmer über der
 * Kerbe am Eingang): where Diele and Flur may be one open corridor (edge d–fl 'open|door'), the two Zimmer with the
 * highest ids may open to the Diele instead of the Flur ('d|fl'); instantiate() keeps that only with d–fl 'open'. Two
 * rooms only, so the instance count at most quadruples.
 */
export function templateEdges(g: UnitTemplate['accessGraph']): TemplateEdge[] {
  const sorted = [...g.edges].sort((x, y) => cmpStr(`${x.a}|${x.b}|${x.kind}`, `${y.a}|${y.b}|${y.kind}`)) as TemplateEdge[];
  const kindsOf = (e: TemplateEdge) => e.kind.split('|');
  const dfl = sorted.find((e) => e.a === 'd' && e.b === 'fl' && kindsOf(e).includes('open') && kindsOf(e).includes('door'));
  const rooms = dfl ? new Set(g.nodes.filter((n) => n.type === 'ZIMMER').map((n) => n.id).sort(cmpStr).slice(-2)) : new Set<string>();
  return rooms.size ? sorted.map((e) => (rooms.has(e.b) && e.a === 'fl' && e.kind === 'door' ? { ...e, a: 'd|fl' } : e)) : sorted;
}

/** Choice points of a template (sorted by kind, then id). */
export function choicePoints(tpl: UnitTemplate, opts: ExpandOptions): ChoicePoint[] {
  return buildPlan(tpl, opts).cps.map((c) => ({ id: c.id, kind: c.kind, options: [...c.options] }));
}

/** Enumerates complete assignments depth-first in choice-point order with relevance and prefix pruning. */
function enumerate(plan: Plan, visit: (asg: Asg) => void): void {
  const asg: Asg = {};
  let count = 0;
  const rec = (i: number): void => {
    if (count >= MAX_RAW_ASSIGNMENTS) return;
    if (i === plan.cps.length) {
      count++;
      visit({ ...asg });
      return;
    }
    const cp = plan.cps[i] as ChoicePoint;
    for (const opt of allowedOptions(plan, asg, cp)) {
      asg[cp.id] = opt;
      if (cp.kind !== 'endpoint' || prefixOk(plan, asg)) rec(i + 1);
    }
    asg[cp.id] = undefined;
  };
  rec(0);
}

/**
 * All certified, WL-deduplicated instances of a template (sorted graphSoft desc, wlHash asc, ≤ opts.maxInstances).
 * Deterministic and independent of the order of nodes/edges in the template.
 */
export function expandTemplate(tpl: UnitTemplate, opts: ExpandOptions, P: ProfileView): GraphInstance[] {
  const plan = buildPlan(tpl, opts);
  const best = new Map<string, { g: GraphInstance; key: string }>();
  enumerate(plan, (asg) => {
    const g = instantiate(plan, asg);
    if (!g) return;
    if (!certify(g, tpl, P, { avoidPassThrough: opts.avoidPassThrough ?? true }).ok) return;
    g.wlHash = instanceWlHash(g);
    g.id = `${tpl.key}#${g.wlHash.slice(0, 8)}`;
    const key = stableStringify(g.choices);
    const cur = best.get(g.wlHash);
    // graphSoft is an isomorphism invariant ⇒ equal WL hash ⇒ equal graphSoft; ties resolved by the choice key
    if (cur) {
      if (key < cur.key) best.set(g.wlHash, { g: { ...g, graphSoft: cur.g.graphSoft }, key });
      return;
    }
    g.graphSoft = graphSoftScore(g, P).score;
    best.set(g.wlHash, { g, key });
  });
  const max = opts.maxInstances > 0 ? opts.maxInstances : DEFAULT_MAX_INSTANCES;
  // RFC 011 §2.4 (D1): 'prefer' – instances with a storage node (ABSTELL/HWR) first, those without only after them
  // (fallback, no C-H9 failure); 'omit' – instances without it first. Absent: graphSoft order only (library).
  const store = (g: GraphInstance) => (g.nodes.some((n) => n.type === 'ABSTELL') ? 0 : 1);
  const storeRank = opts.storageNode === 'prefer' ? store : opts.storageNode === 'omit' ? (g: GraphInstance) => 1 - store(g) : () => 0;
  return [...best.values()]
    .map((x) => x.g)
    .sort((a, b) => storeRank(a) - storeRank(b) || b.graphSoft - a.graphSoft || cmpStr(a.wlHash, b.wlHash))
    .slice(0, max);
}
