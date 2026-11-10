/**
 * Property tests for src/graph (A3, module-contracts §4.5).
 *  - certification ⇔ no forbidden edge and no pass-through room (random edges added to certified instances)
 *  - WL hash invariant under relabelling / reordering
 *  - expandTemplate independent of the template's array order
 *  - space syntax identities on random trees
 *  - contract round trip: a contract written from an instance binds to exactly that instance
 *  - fidelity: a realisation equal up to same-type renaming has ged 0
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/core';
import {
  bindContracts, certify, certifyInstances, defaultExpandOptions, expandTemplate, graphFidelity, spaceSyntax, templateFor, wlHash,
} from '@/graph';
import type {
  AccessGraph, CertifiedInstance, DoorIntent, GraphInstance, GraphInstanceEdge, SpaceSyntaxNode, UnitPattern, UnitTemplate,
  UnitTypeKey,
} from '@/model';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';

const rules = makeRulesJson();
const P = makeProfileView('SN');
const INST = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0 }));
const TYPES: UnitTypeKey[] = ['2Zi', '3Zi', '4Zi', '5Zi'];
const LEAF = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'BAD', 'WC']);

const arbInstance = fc
  .tuple(fc.constantFrom(...TYPES), fc.nat())
  .map(([t, i]) => {
    const xs = INST[t];
    return xs[i % xs.length] as CertifiedInstance;
  });

function memberTypes(g: GraphInstance, tpl: UnitTemplate, id: string): Set<string> {
  const n = g.nodes.find((x) => x.id === id)!;
  const s = new Set<string>([n.type]);
  if (n.members.length > 1) for (const m of n.members) {
    const t = tpl.accessGraph.nodes.find((x) => x.id === m)?.type;
    if (t) s.add(t);
  }
  return s;
}

describe('certify (property)', () => {
  it('certified ⇔ no forbidden edge and no pass-through room', () => {
    fc.assert(
      fc.property(arbInstance, fc.array(fc.tuple(fc.nat(), fc.nat(), fc.constantFrom<'door' | 'open'>('door', 'open')), { maxLength: 4 }), (inst, adds) => {
        const tpl = templateFor(rules, inst.unitType);
        const ids = inst.nodes.filter((n) => n.type !== 'EXT').map((n) => n.id).sort();
        const has = new Set(inst.accessEdges.map((e) => [e.a, e.b].sort().join('|')));
        const extra: GraphInstanceEdge[] = [];
        for (const [i, j, kind] of adds) {
          const a = ids[i % ids.length] as string;
          const b = ids[j % ids.length] as string;
          const key = [a, b].sort().join('|');
          if (a === b || has.has(key)) continue;
          has.add(key);
          extra.push({ a, b, kind });
        }
        const g: GraphInstance = { ...inst, accessEdges: [...inst.accessEdges, ...extra] };
        const type = (id: string) => g.nodes.find((n) => n.id === id)!.type as string;
        const forbidden = extra.some((e) =>
          tpl.accessGraph.forbidden.some(([x, y]) => {
            const A = memberTypes(g, tpl, e.a);
            const B = memberTypes(g, tpl, e.b);
            return (A.has(x) && B.has(y)) || (A.has(y) && B.has(x));
          }),
        );
        // RFC 011 (D2): a door to the Freisitz never makes a room a Durchgangsraum
        const passThrough = extra.some((e) => (LEAF.has(type(e.a)) && type(e.b) !== 'FREISITZ') || (LEAF.has(type(e.b)) && type(e.a) !== 'FREISITZ'));
        expect(certify(g, tpl, P).ok).toBe(!forbidden && !passThrough);
      }),
      { numRuns: 300, seed: 20261030 },
    );
  });

  it('every expanded instance certifies', () => {
    for (const t of TYPES) for (const x of INST[t]) expect(certify(x, templateFor(rules, t), P).ok).toBe(true);
  });
});

describe('wlHash (property)', () => {
  it('is invariant under relabelling and reordering', () => {
    fc.assert(
      fc.property(arbInstance, fc.integer({ min: 1, max: 1_000_000 }), (inst, seed) => {
        const rng = mulberry32(seed);
        const ren = new Map(inst.nodes.map((n, i) => [n.id, `x${(i * 7919 + seed) % 100_003}_${i}`]));
        const nodes = rng.shuffle(inst.nodes.map((n) => ({ id: ren.get(n.id)!, type: n.type })));
        const edges = rng.shuffle(inst.accessEdges.map((e) => (rng.next() < 0.5 ? { a: ren.get(e.a)!, b: ren.get(e.b)!, kind: e.kind } : { a: ren.get(e.b)!, b: ren.get(e.a)!, kind: e.kind })));
        const plain = (g: { nodes: { id: string; type: string }[]; edges: { a: string; b: string; kind: string }[] }) => wlHash(g.nodes, g.edges);
        expect(plain({ nodes, edges })).toBe(plain({ nodes: inst.nodes, edges: inst.accessEdges }));
      }),
      { numRuns: 100, seed: 1 },
    );
  });
});

describe('expandTemplate (property)', () => {
  it('does not depend on the order of template nodes, edges and forbidden pairs', () => {
    const ref = new Map<UnitTypeKey, string>();
    for (const t of ['2Zi', '4Zi'] as const) ref.set(t, JSON.stringify(expandTemplate(templateFor(rules, t), defaultExpandOptions(rules, P, t), P)));
    fc.assert(
      fc.property(fc.constantFrom<UnitTypeKey>('2Zi', '4Zi'), fc.integer({ min: 1, max: 1_000_000 }), (t, seed) => {
        const rng = mulberry32(seed);
        const tpl = templateFor(rules, t);
        rng.shuffle(tpl.accessGraph.nodes);
        rng.shuffle(tpl.accessGraph.edges);
        rng.shuffle(tpl.accessGraph.forbidden);
        expect(JSON.stringify(expandTemplate(tpl, defaultExpandOptions(rules, P, t), P))).toBe(ref.get(t));
      }),
      { numRuns: 12, seed: 7 },
    );
  });
});

describe('spaceSyntax (property)', () => {
  it('trees: cyclomatic 0, MD = TD/(k−1), root depth 0, depth = BFS level', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { minLength: 2, maxLength: 14 }), (parents) => {
        const k = parents.length + 1;
        const nodes = Array.from({ length: k }, (_, i) => ({ id: `n${i}`, type: (i === 0 ? 'EXT' : 'ZIMMER') as 'EXT' | 'ZIMMER' }));
        const edges = parents.map((p, i) => ({ a: `n${p % (i + 1)}`, b: `n${i + 1}` }));
        const depth = new Map<string, number>([['n0', 0]]);
        for (const e of edges) depth.set(e.b, (depth.get(e.a) as number) + 1);
        const s = spaceSyntax(nodes, edges, 'n0');
        expect(s.cyclomatic).toBe(0);
        for (const n of nodes) {
          const x = s.perNode[n.id] as SpaceSyntaxNode;
          expect(x.depth).toBe(depth.get(n.id));
          expect(x.MD).toBeCloseTo(x.TD / (k - 1), 8);
          expect(x.integration).toBeGreaterThanOrEqual(0);
        }
        expect(s.meanDepth).toBeCloseTo([...depth.values()].reduce((a, b) => a + b, 0) / (k - 1), 8);
      }),
      { numRuns: 200, seed: 3 },
    );
  });
});

function contractOf(inst: GraphInstance): UnitPattern['contract'] {
  const intents: DoorIntent[] = [];
  for (const e of inst.accessEdges) {
    if (e.kind === 'entrance') intents.push({ a: e.a === 'ext' ? e.b : e.a, b: 'EXT', kind: 'entrance' });
    else intents.push({ a: e.a, b: e.b, kind: e.kind });
  }
  for (const s of inst.shaftAdjacent) intents.push({ a: s, b: 'SHAFT', kind: 'adjShaft' });
  return { template: inst.unitType, intents, tags: inst.nodes.filter((n) => n.type !== 'EXT').map((n) => ({ tag: n.id, type: n.type as Exclude<typeof n.type, 'EXT'> })) };
}

describe('contract binding (property)', () => {
  it('a contract written from an instance binds to exactly that instance', () => {
    fc.assert(
      fc.property(arbInstance, (inst) => {
        const p: UnitPattern = {
          id: `P-${inst.id}`, label_de: 'Test', family: 'GENERIC', unitTypes: [inst.unitType], typologies: ['Zweispaenner'], slotKinds: ['dual'],
          modes: ['standard'], requires: 'true', axiom: 'U', rules: [], contract: contractOf(inst), prior: 0, refs: [],
        };
        const res = bindContracts([p], INST);
        expect(res.errors).toEqual([]);
        expect(res.bindings[0]?.instanceId).toBe(inst.id);
      }),
      { numRuns: 100, seed: 11 },
    );
  });
});

describe('graphFidelity (property)', () => {
  it('realisation equal up to renaming of same-typed rooms ⇒ ged 0', () => {
    fc.assert(
      fc.property(arbInstance, fc.integer({ min: 1, max: 1_000_000 }), (inst, seed) => {
        const rng = mulberry32(seed);
        // permute tags within each type group
        const byType = new Map<string, string[]>();
        for (const n of inst.nodes) byType.set(n.type, [...(byType.get(n.type) ?? []), n.id]);
        const ren = new Map<string, string>();
        for (const ids of byType.values()) {
          const perm = rng.shuffle([...ids]);
          ids.forEach((id, i) => ren.set(id, perm[i] as string));
        }
        const access: AccessGraph = {
          root: 'EXT',
          nodes: inst.nodes.map((n) => ({ id: n.type === 'EXT' ? 'EXT' : `room:${n.id}`, type: n.type, tag: n.type === 'EXT' ? 'ext' : ren.get(n.id)!, at: { x: 0, y: 0 } })),
          edges: inst.accessEdges.map((e, i) => ({
            id: `e${i}`, a: e.a === 'ext' ? 'EXT' : `room:${e.a}`, b: e.b === 'ext' ? 'EXT' : `room:${e.b}`, kind: e.kind, path: [],
          })),
        };
        const f = graphFidelity(inst, access);
        expect(f.ged).toBe(0);
        expect(f.equalToCertified).toBe(true);
        expect(f.compat).toBe(1);
      }),
      { numRuns: 100, seed: 5 },
    );
  });
});
