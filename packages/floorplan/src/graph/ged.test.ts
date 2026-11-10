import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AccessGraph, CertifiedInstance, GraphInstanceEdge, UnitTypeKey } from '@/model';
import { makeCertifiedInstance3Zi, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { accessGraphToInstance, certifyInstances, defaultExpandOptions } from './certify';
import { graphFidelity } from './fidelity';
import { type TypedGraph, gedLowerBound, gedSimilarity, graphSize, nearestByGed, typedGed } from './ged';

const g = (nodes: [string, string][], edges: [string, string, string][]): TypedGraph => ({
  nodes: nodes.map(([id, type]) => ({ id, type })),
  edges: edges.map(([a, b, kind]) => ({ a, b, kind })),
});

/** 3-Zi reference (fixture instance as typed graph). */
const REF: TypedGraph = (() => {
  const c = makeCertifiedInstance3Zi();
  return { nodes: c.nodes.map((n) => ({ id: n.id, type: n.type })), edges: c.accessEdges };
})();

/**
 * Brute force: every type-preserving PARTIAL injection A → B (also non-maximal ones), unmatched nodes renamed
 * apart; ged = |node sym. diff| + |edge sym. diff|. Independent of the maximal-matching argument in ged.ts.
 */
function bruteGed(a: TypedGraph, b: TypedGraph): number {
  const bIds = b.nodes.map((n) => n.id);
  const bType = new Map(b.nodes.map((n) => [n.id, n.type]));
  const key = (x: string, y: string, k: string) => (x < y ? `${x}|${y}|${k}` : `${y}|${x}|${k}`);
  const eB = new Set(b.edges.map((e) => key(`B:${e.a}`, `B:${e.b}`, e.kind)));
  let best = Number.POSITIVE_INFINITY;
  const map = new Map<string, string>();
  const used = new Set<string>();
  const rec = (i: number) => {
    if (i === a.nodes.length) {
      const name = (id: string) => (map.has(id) ? `B:${map.get(id) as string}` : `A:${id}`);
      const nA = new Set(a.nodes.map((n) => `${name(n.id)}:${n.type}`));
      const nB = new Set(b.nodes.map((n) => `B:${n.id}:${n.type}`));
      const eA = new Set(a.edges.map((e) => key(name(e.a), name(e.b), e.kind)));
      let d = 0;
      for (const x of nA) if (!nB.has(x)) d++;
      for (const x of nB) if (!nA.has(x)) d++;
      for (const x of eA) if (!eB.has(x)) d++;
      for (const x of eB) if (!eA.has(x)) d++;
      best = Math.min(best, d);
      return;
    }
    const n = a.nodes[i]!;
    rec(i + 1); // unmatched
    for (const j of bIds) {
      if (used.has(j) || bType.get(j) !== n.type) continue;
      used.add(j);
      map.set(n.id, j);
      rec(i + 1);
      map.delete(n.id);
      used.delete(j);
    }
  };
  rec(0);
  return best;
}

describe('typedGed – test vectors (hand-computed)', () => {
  const vectors: { name: string; a: TypedGraph; b: TypedGraph; ged: number }[] = [
    { name: 'identical graph, different ids', a: REF, b: g(REF.nodes.map((n) => [`x_${n.id}`, n.type]), REF.edges.map((e) => [`x_${e.a}`, `x_${e.b}`, e.kind])), ged: 0 },
    { name: 'door → open on one edge', a: g([['d', 'DIELE'], ['w', 'WOHNEN']], [['d', 'w', 'door']]), b: g([['d', 'DIELE'], ['w', 'WOHNEN']], [['d', 'w', 'open']]), ged: 2 },
    { name: 'extra leaf room with its door', a: g([['d', 'DIELE']], []), b: g([['d', 'DIELE'], ['z', 'ZIMMER']], [['d', 'z', 'door']]), ged: 2 },
    { name: 'type change ZIMMER → ABSTELL (node 2 + edge 2)', a: g([['d', 'DIELE'], ['z', 'ZIMMER']], [['d', 'z', 'door']]), b: g([['d', 'DIELE'], ['z', 'ABSTELL']], [['d', 'z', 'door']]), ged: 4 },
    {
      name: 'same-type roles swapped (z1 ↔ z2) is free',
      a: g([['fl', 'FLUR'], ['d', 'DIELE'], ['z1', 'ZIMMER'], ['z2', 'ZIMMER']], [['d', 'fl', 'open'], ['fl', 'z1', 'door'], ['d', 'z2', 'door']]),
      b: g([['fl', 'FLUR'], ['d', 'DIELE'], ['z1', 'ZIMMER'], ['z2', 'ZIMMER']], [['d', 'fl', 'open'], ['fl', 'z2', 'door'], ['d', 'z1', 'door']]),
      ged: 0,
    },
    { name: 'empty vs 3 nodes / 2 edges', a: g([], []), b: g([['ext', 'EXT'], ['d', 'DIELE'], ['b', 'BAD']], [['ext', 'd', 'entrance'], ['d', 'b', 'door']]), ged: 5 },
    {
      name: 'bedroom moved from Diele to living room (Wohnraum als Verteiler)',
      a: g([['d', 'DIELE'], ['w', 'WOHNEN'], ['s', 'SCHLAFEN']], [['d', 'w', 'door'], ['d', 's', 'door']]),
      b: g([['d', 'DIELE'], ['w', 'WOHNEN'], ['s', 'SCHLAFEN']], [['d', 'w', 'door'], ['w', 's', 'door']]),
      ged: 2,
    },
    {
      name: 'parallel kinds on one pair count separately',
      a: g([['d', 'DIELE'], ['w', 'WOHNEN']], [['d', 'w', 'door'], ['d', 'w', 'open']]),
      b: g([['d', 'DIELE'], ['w', 'WOHNEN']], [['d', 'w', 'door']]),
      ged: 1,
    },
  ];
  for (const v of vectors) {
    it(v.name, () => {
      const r = typedGed(v.a, v.b);
      expect(r.ged).toBe(v.ged);
      expect(r.exact).toBe(true);
      expect(r.lowerBound).toBeLessThanOrEqual(r.ged);
      expect(typedGed(v.b, v.a).ged).toBe(v.ged);
      expect(bruteGed(v.a, v.b)).toBe(v.ged);
    });
  }

  it('mapping is a type-preserving partial injection with sorted keys', () => {
    const r = typedGed(REF, g([['x', 'DIELE'], ['y', 'ZIMMER'], ['q', 'ZIMMER']], []));
    expect(Object.keys(r.mapping)).toEqual(REF.nodes.map((n) => n.id).sort());
    expect(r.mapping['d']).toBe('x');
    expect(r.mapping['z1']).toBe('q'); // one ZIMMER in REF, two in B: the first candidate in id order wins ties
    expect(r.mapping['w']).toBeNull();
  });

  it('similarity = 1 − ged/(|V|+|E|) of the reference', () => {
    expect(graphSize(REF)).toBe(9 + 8);
    expect(gedSimilarity(0, REF)).toBe(1);
    expect(gedSimilarity(17, REF)).toBe(0);
    expect(gedSimilarity(40, REF)).toBe(0);
    expect(gedSimilarity(2, REF)).toBeCloseTo(1 - 2 / 17, 9);
    expect(gedSimilarity(0, g([], []))).toBe(1);
  });

  it('rejects duplicate ids and dangling edges', () => {
    expect(() => typedGed(g([['a', 'X'], ['a', 'Y']], []), REF)).toThrow(/doppelte/);
    expect(() => typedGed(g([['a', 'X']], [['a', 'b', 'door']]), REF)).toThrow(/unbekannten Knoten/);
  });
});

describe('typedGed – properties', () => {
  const TYPES = ['A', 'B', 'C'];
  const arbGraph = (maxN: number) =>
    fc
      .tuple(
        fc.array(fc.constantFrom(...TYPES), { maxLength: maxN }),
        fc.array(fc.tuple(fc.nat(), fc.nat(), fc.constantFrom('door', 'open')), { maxLength: 8 }),
      )
      .map(([types, es]): TypedGraph => {
        const nodes = types.map((type, i) => ({ id: `n${i}`, type }));
        const edges = nodes.length ? es.map(([x, y, kind]) => ({ a: `n${x % nodes.length}`, b: `n${y % nodes.length}`, kind })) : [];
        return { nodes, edges };
      });

  it('equals brute force on random small graphs (≤ 6 nodes)', () => {
    fc.assert(
      fc.property(arbGraph(6), arbGraph(6), (a, b) => {
        const r = typedGed(a, b);
        expect(r.exact).toBe(true);
        expect(r.ged).toBe(bruteGed(a, b));
        expect(r.lowerBound).toBeLessThanOrEqual(r.ged);
        expect(gedLowerBound(a, b)).toBe(r.lowerBound);
      }),
      { numRuns: 300, seed: 20261030 },
    );
  });

  it('is a metric on exact results (identity, symmetry, triangle inequality)', () => {
    fc.assert(
      fc.property(arbGraph(7), arbGraph(7), arbGraph(7), (a, b, c) => {
        expect(typedGed(a, a).ged).toBe(0);
        const ab = typedGed(a, b).ged;
        expect(typedGed(b, a).ged).toBe(ab);
        expect(ab).toBeLessThanOrEqual(typedGed(a, c).ged + typedGed(c, b).ged);
      }),
      { numRuns: 150, seed: 7 },
    );
  });

  it('is deterministic (same result and mapping for reordered input)', () => {
    fc.assert(
      fc.property(arbGraph(8), arbGraph(8), (a, b) => {
        const r1 = typedGed(a, b);
        const r2 = typedGed({ nodes: [...a.nodes].reverse(), edges: [...a.edges].reverse() }, { nodes: [...b.nodes].reverse(), edges: [...b.edges].reverse() });
        expect(r2).toEqual(r1);
      }),
      { numRuns: 100, seed: 11 },
    );
  });
});

describe('typedGed – consistency with graphFidelity (C-S8)', () => {
  const rules = makeRulesJson();
  const P = makeProfileView('SN');
  const INST = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0 }));

  /** Realised access graph from an instance: same tags, permuted same-type roles, perturbed edges. */
  function realise(c: CertifiedInstance, rnd: number[]): AccessGraph {
    const nodes = c.nodes.map((n) => ({ id: `room:${n.id}`, type: n.type, tag: n.id, at: { x: 0, y: 0 } }));
    let edges: GraphInstanceEdge[] = c.accessEdges.map((e) => ({ ...e }));
    const ids = c.nodes.filter((n) => n.type !== 'EXT').map((n) => n.id).sort();
    for (const [k, r] of rnd.entries()) {
      const op = r % 3;
      if (op === 0 && edges.length > 1) edges = edges.filter((_, i) => i !== (r >> 2) % edges.length);
      else if (op === 1 && edges.length) edges = edges.map((e, i) => (i === (r >> 2) % edges.length && e.kind !== 'entrance' ? { ...e, kind: e.kind === 'door' ? 'open' : 'door' } : e));
      else {
        const a = ids[(r >> 2) % ids.length]!;
        const b = ids[(r >> 5) % ids.length]!;
        if (a !== b && !edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))) edges.push({ a, b, kind: k % 2 ? 'door' : 'open' });
      }
    }
    const nodeId = (t: string) => `room:${t}`;
    return {
      root: 'room:ext',
      nodes: nodes.map((n) => (n.type === 'EXT' ? { ...n, id: 'room:ext' } : n)),
      edges: edges.map((e, i) => ({ id: `ge:${i}`, a: nodeId(e.a), b: nodeId(e.b), kind: e.kind, path: [] })),
    };
  }

  it('ged equals graphFidelity.ged for perturbed realisations of certified instances', () => {
    const types: UnitTypeKey[] = ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'];
    fc.assert(
      fc.property(fc.constantFrom(...types), fc.nat(), fc.array(fc.nat({ max: 1 << 12 }), { maxLength: 5 }), (t, pick, rnd) => {
        const xs = INST[t];
        const c = xs[pick % xs.length]!;
        const access = realise(c, rnd);
        const fid = graphFidelity(c, access);
        const real = accessGraphToInstance(access, c.unitType);
        const r = typedGed({ nodes: c.nodes, edges: c.accessEdges }, { nodes: real.nodes, edges: real.accessEdges }, { exactMaxNodes: 20 });
        expect(r.ged).toBe(fid.ged);
        expect(gedSimilarity(r.ged, { nodes: c.nodes, edges: c.accessEdges })).toBe(fid.compat);
      }),
      { numRuns: 200, seed: 42 },
    );
  });
});

describe('typedGed – bounded heuristic above 12 nodes', () => {
  /** Two 16-node chains of alternating types with shifted edge kinds. */
  const chain = (n: number, kindOf: (i: number) => string, prefix: string): TypedGraph => ({
    nodes: Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(2, '0')}`, type: i % 2 ? 'ZIMMER' : 'FLUR' })),
    edges: Array.from({ length: n - 1 }, (_, i) => ({ a: `${prefix}${String(i).padStart(2, '0')}`, b: `${prefix}${String(i + 1).padStart(2, '0')}`, kind: kindOf(i) })),
  });

  it('stays within the bounds, reports exactness honestly and is deterministic', () => {
    const a = chain(16, () => 'door', 'a');
    const b = chain(16, (i) => (i % 5 === 0 ? 'open' : 'door'), 'b');
    const r = typedGed(a, b);
    expect(r.ged).toBeGreaterThanOrEqual(r.lowerBound);
    // identity-like mapping a_i → b_i gives 2 per changed kind: an upper bound for the optimum
    const changed = b.edges.filter((e) => e.kind === 'open').length;
    expect(r.ged).toBeLessThanOrEqual(2 * changed);
    expect(typedGed(a, b)).toEqual(r);
    if (!r.exact) expect(r.ged).toBeGreaterThan(r.lowerBound);
  });

  it('small heuristic budget still returns a valid value and marks it as not proven', () => {
    const a = chain(16, () => 'door', 'a');
    const b = chain(16, (i) => (i % 3 === 0 ? 'open' : 'door'), 'b');
    const small = typedGed(a, b, { heuristicMaxSteps: 5, maxSwapRounds: 1 });
    const full = typedGed(a, b, { exactMaxNodes: 16 });
    expect(full.exact).toBe(true);
    expect(small.ged).toBeGreaterThanOrEqual(full.ged);
    expect(small.ged).toBeGreaterThanOrEqual(small.lowerBound);
    expect(small.steps).toBeGreaterThan(0);
    // a cut-off search is only called exact when it reached the lower bound
    if (small.exact && small.ged !== small.lowerBound) expect(small.ged).toBe(full.ged);
  });

  it('graphs ≤ 12 nodes are always exact (all certified 1–3 Zi instances against each other, sample)', () => {
    const rules = makeRulesJson();
    const P = makeProfileView('SN');
    const inst = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0, maxInstances: 6 }));
    const typed = (['1Zi', '2Zi', '3Zi'] as UnitTypeKey[]).flatMap((t) => inst[t].map((c) => ({ nodes: c.nodes, edges: c.accessEdges })));
    for (const x of typed) for (const y of typed) {
      if (Math.max(x.nodes.length, y.nodes.length) > 12) continue;
      expect(typedGed(x, y).exact).toBe(true);
    }
  });
});

describe('nearestByGed', () => {
  it('finds the reference with the smallest GED, ties by index, null for no refs', () => {
    const near = g(REF.nodes.map((n) => [n.id, n.type]), REF.edges.filter((e) => e.b !== 'a').map((e) => [e.a, e.b, e.kind]));
    const far = g([['ext', 'EXT']], []);
    const r = nearestByGed(REF, [far, near, near]);
    expect(r).toEqual({ index: 1, ged: 1, exact: true, similarity: gedSimilarity(1, near) });
    expect(nearestByGed(REF, [])).toBeNull();
    expect(nearestByGed(REF, [far, REF])?.index).toBe(1);
  });
});
