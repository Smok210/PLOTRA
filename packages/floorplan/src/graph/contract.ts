/**
 * Contract binding (architektur-generator §4.8, S8): every authored pattern contract must hit exactly one
 * certified template instance by WL hash; otherwise it is an authoring error (pattern excluded, CI test fails).
 * The coverage report lists, per type, the certified instances and the patterns that realise them.
 */
import { InvariantError, cmpStr, hashHex, rejection } from '@/core';
import {
  UNIT_TYPE_KEYS,
  type CertifiedInstance, type ContractBinding, type CoverageEntry, type GraphInstance, type GraphInstanceEdge,
  type GraphInstanceNode, type LibraryCertification, type ProfileView, type Rejection, type RulesJson, type TemplateVariantMode,
  type UnitPattern, type UnitTypeKey,
} from '@/model';
import { instanceWlHash } from './canon';
import { certifyInstances, defaultExpandOptions } from './certify';
import { mergePatternOf } from './expand';

/**
 * Graph of a pattern contract: node 'ext' (EXT) plus one node per tag (members = tag split at '+'); intents
 * 'door' | 'open' | 'entrance' become access edges ('EXT' ⇒ 'ext', kind 'entrance'); 'adjShaft' intents become
 * shaftAdjacent. Throws InvariantError for intents on unknown tags or duplicate tags (authoring error).
 */
export function graphFromContract(c: UnitPattern['contract']): GraphInstance {
  const nodes: GraphInstanceNode[] = [{ id: 'ext', type: 'EXT', members: ['ext'] }];
  const known = new Set<string>(['ext']);
  for (const t of [...c.tags].sort((a, b) => cmpStr(a.tag, b.tag))) {
    if (known.has(t.tag)) throw new InvariantError(`Vertrag ${c.template}: Tag '${t.tag}' doppelt`);
    known.add(t.tag);
    nodes.push({ id: t.tag, type: t.type, members: t.tag.split('+') });
  }
  const norm = (x: string) => (x === 'EXT' || x === 'ext' ? 'ext' : x);
  const edges: GraphInstanceEdge[] = [];
  const shaft = new Set<string>();
  const seen = new Set<string>();
  for (const it of c.intents) {
    if (it.kind === 'adjShaft') {
      const tag = it.a === 'SHAFT' ? it.b : it.a;
      if (!known.has(tag)) throw new InvariantError(`Vertrag ${c.template}: Schachtkontakt an unbekanntem Tag '${tag}'`);
      shaft.add(tag);
      continue;
    }
    const a = norm(it.a);
    const b = norm(it.b);
    if (!known.has(a) || !known.has(b)) throw new InvariantError(`Vertrag ${c.template}: Intent ${it.a}–${it.b} auf unbekanntem Tag`);
    const kind = a === 'ext' || b === 'ext' ? 'entrance' : it.kind === 'entrance' ? 'door' : it.kind;
    // orientation as in template instances: ext first, otherwise as authored
    const [ea, eb] = b === 'ext' ? [b, a] : [a, b];
    const key = ea < eb ? `${ea}\u0000${eb}` : `${eb}\u0000${ea}`;
    if (seen.has(key)) throw new InvariantError(`Vertrag ${c.template}: Intent ${it.a}–${it.b} doppelt`);
    seen.add(key);
    edges.push({ a: ea, b: eb, kind });
  }
  nodes.sort((x, y) => cmpStr(x.id, y.id));
  edges.sort((x, y) => cmpStr(x.a, y.a) || cmpStr(x.b, y.b) || cmpStr(x.kind, y.kind));
  const g: GraphInstance = {
    id: '',
    unitType: c.template,
    nodes,
    accessEdges: edges,
    shaftAdjacent: [...shaft].sort(cmpStr),
    choices: { source: 'contract' },
    mergePattern: mergePatternOf(nodes),
    wlHash: '',
    graphSoft: 0,
  };
  g.wlHash = instanceWlHash(g);
  g.id = `${c.template}#${g.wlHash.slice(0, 8)}`;
  return g;
}

function typedEdgeMultiset(g: Pick<GraphInstance, 'nodes' | 'accessEdges'>): string[] {
  const t = new Map(g.nodes.map((n) => [n.id, `${n.type}${n.members.length > 1 ? `*${n.members.length}` : ''}`]));
  return g.accessEdges
    .map((e) => {
      const a = t.get(e.a) ?? '?';
      const b = t.get(e.b) ?? '?';
      return (a < b ? `${a}–${b}` : `${b}–${a}`) + `:${e.kind}`;
    })
    .sort(cmpStr);
}

function multisetDiff(a: string[], b: string[]): { onlyA: string[]; onlyB: string[] } {
  const cnt = new Map<string, number>();
  for (const x of a) cnt.set(x, (cnt.get(x) ?? 0) + 1);
  for (const x of b) cnt.set(x, (cnt.get(x) ?? 0) - 1);
  const onlyA: string[] = [];
  const onlyB: string[] = [];
  for (const k of [...cnt.keys()].sort(cmpStr)) {
    const c = cnt.get(k) as number;
    for (let i = 0; i < c; i++) onlyA.push(k);
    for (let i = 0; i < -c; i++) onlyB.push(k);
  }
  return { onlyA, onlyB };
}

/** Explains why a contract graph hits no instance: nearest instance by typed edge multiset. */
function diagnose(g: GraphInstance, cands: readonly CertifiedInstance[]): string {
  if (!cands.length) return `Für ${g.unitType} gibt es keine zertifizierten Instanzen.`;
  const mine = typedEdgeMultiset(g);
  let best: { id: string; d: { onlyA: string[]; onlyB: string[] } } | null = null;
  for (const c of cands) {
    const d = multisetDiff(mine, typedEdgeMultiset(c));
    const size = d.onlyA.length + d.onlyB.length;
    if (!best || size < best.d.onlyA.length + best.d.onlyB.length || (size === best.d.onlyA.length + best.d.onlyB.length && c.id < best.id)) best = { id: c.id, d };
  }
  const b = best as { id: string; d: { onlyA: string[]; onlyB: string[] } };
  const parts: string[] = [];
  if (b.d.onlyA.length) parts.push(`zusätzlich ${b.d.onlyA.join(', ')}`);
  if (b.d.onlyB.length) parts.push(`fehlt ${b.d.onlyB.join(', ')}`);
  return `Nächste zertifizierte Instanz ${b.id}: ${parts.join('; ') || 'gleiche Kanten, andere Struktur'}.`;
}

/** Binds every pattern contract to exactly one certified instance; coverage per type and authoring errors. */
export function bindContracts(
  lib: readonly UnitPattern[],
  inst: Record<UnitTypeKey, CertifiedInstance[]>,
): Pick<LibraryCertification, 'bindings' | 'coverage' | 'errors'> {
  const bindings: ContractBinding[] = [];
  const errors: Rejection[] = [];
  for (const p of [...lib].sort((a, b) => cmpStr(a.id, b.id))) {
    const template = p.contract.template;
    const fail = (wl: string, msg: string) => {
      bindings.push({ patternId: p.id, template, instanceId: null, wlHash: wl, ok: false, mismatch_de: msg });
      errors.push(rejection('contract', p.id, 'CONTRACT-BINDING', `Muster ${p.id}: ${msg}`));
    };
    let g: GraphInstance;
    try {
      g = graphFromContract(p.contract);
    } catch (e) {
      fail('', e instanceof Error ? e.message : String(e));
      continue;
    }
    if (p.unitTypes.length && !p.unitTypes.includes(template)) {
      fail(g.wlHash, `Vertragsvorlage ${template} ist nicht unter den Wohnungstypen des Musters (${p.unitTypes.join(', ')}).`);
      continue;
    }
    const cands = inst[template] ?? [];
    const hits = cands.filter((c) => c.wlHash === g.wlHash);
    if (hits.length === 1) {
      const hit = hits[0] as CertifiedInstance;
      bindings.push({ patternId: p.id, template, instanceId: hit.id, wlHash: g.wlHash, ok: true });
    } else if (hits.length === 0) {
      fail(g.wlHash, `Vertrag trifft keine zertifizierte Instanz von ${template}. ${diagnose(g, cands)}`);
    } else {
      fail(g.wlHash, `Vertrag trifft ${hits.length} Instanzen von ${template} (${hits.map((h) => h.id).join(', ')}) – nicht eindeutig.`);
    }
  }
  const coverage: CoverageEntry[] = [];
  for (const t of UNIT_TYPE_KEYS) {
    for (const c of inst[t] ?? []) {
      const patternIds = bindings.filter((b) => b.ok && b.instanceId === c.id).map((b) => b.patternId).sort(cmpStr);
      coverage.push({ unitType: t, instanceId: c.id, mergePattern: c.mergePattern, patternIds, covered: patternIds.length > 0 });
    }
  }
  return { bindings, coverage, errors };
}

/** Per-worker cache of library certifications (key: profile hash + library contracts). */
const CACHE = new Map<string, LibraryCertification>();
const CACHE_MAX = 8;

/**
 * Expands + certifies all templates for profile P (defaultExpandOptions) and binds the library. Cached per
 * P.data.hash, the certification options and the library contract content; the cached object must be treated as
 * read-only. RFC 011 §2.4 (Fixer round 1): `avoidPassThrough: false` (option „Durchgangszimmer vermeiden“ off) also
 * keeps the instances with pass-through individual rooms (unless the funding requires otherwise, check.ts).
 * RFC 013: `templateVariants` (option „Vorlagenvarianten“) adds the instances of the enabled template variants.
 */
export function certifyLibrary(
  lib: readonly UnitPattern[],
  rules: RulesJson,
  P: ProfileView,
  opts: { avoidPassThrough?: boolean; templateVariants?: TemplateVariantMode } = {},
): LibraryCertification {
  const relaxed = opts.avoidPassThrough === false;
  // RFC 013: template variants ('aus' ≡ absent – same key and the same instances as before)
  const tv = opts.templateVariants && opts.templateVariants !== 'aus' ? opts.templateVariants : undefined;
  const key = `${P.data.hash}|${relaxed ? 'pt' : '-'}${tv ? `|tv:${tv}` : ''}|${hashHex([rules.meta?.version ?? '', lib.map((p) => [p.id, p.unitTypes, p.contract])])}`;
  const hit = CACHE.get(key);
  if (hit) return hit;
  const instancesByType = certifyInstances(rules, P, (t) => ({
    ...defaultExpandOptions(rules, P, t),
    ...(relaxed ? { avoidPassThrough: false } : {}),
    ...(tv ? { templateVariants: tv } : {}),
  }));
  const { bindings, coverage, errors } = bindContracts(lib, instancesByType);
  const res: LibraryCertification = { profileHash: P.data.hash, instancesByType, bindings, coverage, errors };
  if (CACHE.size >= CACHE_MAX) {
    const first = CACHE.keys().next().value;
    if (first !== undefined) CACHE.delete(first);
  }
  CACHE.set(key, res);
  return res;
}
