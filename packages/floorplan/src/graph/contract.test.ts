import { describe, expect, it } from 'vitest';
import type { DoorIntent, UnitPattern } from '@/model';
import { makeCertifiedInstance3Zi, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { instanceWlHash } from './canon';
import { defaultExpandOptions, certifyInstances } from './certify';
import { bindContracts, certifyLibrary, graphFromContract } from './contract';

const rules = makeRulesJson();
const P = makeProfileView('SN');

const INTENTS_3ZI: DoorIntent[] = [
  { a: 'd', b: 'EXT', kind: 'entrance' },
  { a: 'd', b: 'w', kind: 'door' },
  { a: 'd', b: 's', kind: 'door' },
  { a: 'd', b: 'z1', kind: 'door' },
  { a: 'd', b: 'b', kind: 'door' },
  { a: 'd', b: 'a', kind: 'door' },
  { a: 'k+e', b: 'w', kind: 'open' },
  { a: 'w', b: 'f', kind: 'door' },
  { a: 'b', b: 'SHAFT', kind: 'adjShaft' },
  { a: 'k+e', b: 'SHAFT', kind: 'adjShaft' },
];
const TAGS_3ZI: UnitPattern['contract']['tags'] = [
  { tag: 'd', type: 'DIELE' }, { tag: 'w', type: 'WOHNEN' }, { tag: 'k+e', type: 'KUECHE' }, { tag: 's', type: 'SCHLAFEN' },
  { tag: 'z1', type: 'ZIMMER' }, { tag: 'b', type: 'BAD' }, { tag: 'a', type: 'ABSTELL' }, { tag: 'f', type: 'FREISITZ' },
];

function pattern(id: string, contract: UnitPattern['contract'], unitTypes = [contract.template]): UnitPattern {
  return {
    id, label_de: id, family: 'DIELE_MITTELZONE', unitTypes, typologies: ['Zweispaenner'], slotKinds: ['dual'], modes: ['standard'],
    requires: 'true', axiom: 'U', rules: [], contract, prior: 0, refs: [],
  };
}

describe('graphFromContract', () => {
  it('reproduces the fixture instance (same WL hash, edges, shafts)', () => {
    const g = graphFromContract({ template: '3Zi', intents: INTENTS_3ZI, tags: TAGS_3ZI });
    const fx = makeCertifiedInstance3Zi();
    expect(g.wlHash).toBe(instanceWlHash(fx));
    expect(g.shaftAdjacent).toEqual(['b', 'k+e']);
    expect(g.mergePattern).toBe('k+e|w');
    expect(g.nodes.find((n) => n.id === 'k+e')?.members).toEqual(['k', 'e']);
    expect(g.accessEdges.find((e) => e.a === 'ext')).toEqual({ a: 'ext', b: 'd', kind: 'entrance' });
  });

  it('throws on intents with unknown tags', () => {
    expect(() => graphFromContract({ template: '3Zi', intents: [...INTENTS_3ZI, { a: 'q', b: 'd', kind: 'door' }], tags: TAGS_3ZI })).toThrow(/unbekannt/);
  });
});

describe('bindContracts', () => {
  const inst = certifyInstances(rules, P, (t) => defaultExpandOptions(rules, P, t));

  it('binds a valid contract to exactly one instance and reports coverage', () => {
    const good = pattern('T-3Zi-DIELE', { template: '3Zi', intents: INTENTS_3ZI, tags: TAGS_3ZI });
    const res = bindContracts([good], inst);
    expect(res.errors).toEqual([]);
    expect(res.bindings).toHaveLength(1);
    const b = res.bindings[0]!;
    expect(b.ok).toBe(true);
    expect(inst['3Zi'].filter((i) => i.id === b.instanceId)).toHaveLength(1);
    const cov = res.coverage.filter((c) => c.covered);
    expect(cov).toHaveLength(1);
    expect(cov[0]!.patternIds).toEqual(['T-3Zi-DIELE']);
    expect(res.coverage.length).toBe(Object.values(inst).reduce((s, xs) => s + xs.length, 0));
  });

  it('reports authoring errors: uncertifiable contract, unknown tag, wrong unit type', () => {
    const passThrough = INTENTS_3ZI.map((i) => (i.a === 'd' && i.b === 's' ? { a: 'w', b: 's', kind: 'door' as const } : i));
    const bad1 = pattern('X-1', { template: '3Zi', intents: passThrough, tags: TAGS_3ZI });
    const bad2 = pattern('X-2', { template: '3Zi', intents: [...INTENTS_3ZI, { a: 'q', b: 'd', kind: 'door' }], tags: TAGS_3ZI });
    const bad3 = pattern('X-3', { template: '3Zi', intents: INTENTS_3ZI, tags: TAGS_3ZI }, ['2Zi']);
    const res = bindContracts([bad3, bad1, bad2], inst);
    expect(res.bindings.map((b) => b.patternId)).toEqual(['X-1', 'X-2', 'X-3']);
    expect(res.bindings.every((b) => !b.ok && b.instanceId === null && !!b.mismatch_de)).toBe(true);
    expect(res.bindings[0]!.mismatch_de).toContain('Nächste zertifizierte Instanz');
    expect(res.errors).toHaveLength(3);
    expect(res.errors.every((e) => e.stage === 'contract' && e.ruleId === 'CONTRACT-BINDING')).toBe(true);
    expect(res.coverage.every((c) => !c.covered)).toBe(true);
  });
});

describe('certifyLibrary', () => {
  it('certifies all types, binds, and caches per profile hash', () => {
    const lib = [pattern('T-3Zi-DIELE', { template: '3Zi', intents: INTENTS_3ZI, tags: TAGS_3ZI })];
    const a = certifyLibrary(lib, rules, P);
    expect(a.profileHash).toBe(P.data.hash);
    expect(Object.keys(a.instancesByType).sort()).toEqual(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi']);
    expect(a.bindings[0]?.ok).toBe(true);
    expect(certifyLibrary(lib, rules, makeProfileView('SN'))).toBe(a);
    const b = certifyLibrary(lib, rules, makeProfileView('BY'));
    expect(b).not.toBe(a);
    expect(b.profileHash).not.toBe(a.profileHash);
  });
});
