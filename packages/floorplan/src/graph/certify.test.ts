import { describe, expect, it } from 'vitest';
import type { GraphInstance, GraphInstanceEdge, GraphInstanceNode } from '@/model';
import { makeCertifiedInstance3Zi, makeDetailedFloorZ2, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { certify, certifyAccessGraph, certifyInstances, defaultExpandOptions, toCertifiedInstance } from './certify';
import { extractUnitGraphs } from './extract';
import { templateFor } from './templates';

const rules = makeRulesJson();
const P = makeProfileView('SN');
const tpl3 = templateFor(rules, '3Zi');

function withEdges(g: GraphInstance, edges: GraphInstanceEdge[]): GraphInstance {
  return { ...g, accessEdges: edges };
}
const ruleIds = (g: GraphInstance, tpl = tpl3) => [...new Set(certify(g, tpl, P).violations.map((v) => v.ruleId))].sort();

describe('certify', () => {
  it('certifies the classic 3-Zi Diele instance', () => {
    const r = certify(makeCertifiedInstance3Zi(), tpl3, P);
    expect(r).toEqual({ ok: true, violations: [] });
  });

  it('bedroom only via living room ⇒ C-H3 fail (Regelwerk E4 test case)', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, g.accessEdges.map((e) => (e.a === 'd' && e.b === 's' ? { a: 'w', b: 's', kind: 'door' } : e)));
    const r = certify(bad, tpl3, P);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.ruleId === 'C-H3' && v.nodeIds.includes('s'))).toBe(true);
    expect(r.violations.find((v) => v.ruleId === 'C-H2')?.detail_de).toContain('Wohnen–Schlafen');
  });

  it('pass-through bedroom (two doors) ⇒ C-H3', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, [...g.accessEdges, { a: 's', b: 'a', kind: 'door' }]);
    expect(ruleIds(bad)).toEqual(['C-H3']);
  });

  it('kitchen–bath edge ⇒ C-H2 (member types of merged nodes count)', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, [...g.accessEdges, { a: 'k+e', b: 'b', kind: 'door' }]);
    expect(ruleIds(bad)).toContain('C-H2');
  });

  it('entrance into living room ⇒ C-H1', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, [...g.accessEdges, { a: 'ext', b: 'w', kind: 'entrance' }]);
    expect(ruleIds(bad)).toContain('C-H1');
  });

  it('kitchen two steps from dining ⇒ C-H5 and depth', () => {
    const nodes: GraphInstanceNode[] = makeCertifiedInstance3Zi().nodes.filter((n) => n.id !== 'k+e');
    nodes.push({ id: 'k', type: 'KUECHE', members: ['k'] }, { id: 'e', type: 'ESSEN', members: ['e'] });
    const g = makeCertifiedInstance3Zi();
    const edges = g.accessEdges.filter((e) => e.a !== 'k+e' && e.b !== 'k+e');
    edges.push({ a: 'e', b: 'w', kind: 'open' }, { a: 'k', b: 'a', kind: 'door' });
    const r = ruleIds({ ...g, nodes, accessEdges: edges });
    expect(r).toContain('C-H5');
  });

  it('RFC 014 (U1): closed kitchen reached only from the Diele passes C-H5', () => {
    const nodes: GraphInstanceNode[] = makeCertifiedInstance3Zi().nodes.filter((n) => n.id !== 'k+e');
    nodes.push({ id: 'k', type: 'KUECHE', members: ['k'] }, { id: 'e', type: 'ESSEN', members: ['e'] });
    const g = makeCertifiedInstance3Zi();
    const edges = g.accessEdges.filter((e) => e.a !== 'k+e' && e.b !== 'k+e');
    edges.push({ a: 'e', b: 'w', kind: 'open' }, { a: 'd', b: 'k', kind: 'door' });
    expect(ruleIds({ ...g, nodes, accessEdges: edges })).not.toContain('C-H5');
  });

  it('missing separate WC from 4 rooms ⇒ C-H9', () => {
    const tpl4 = templateFor(rules, '4Zi');
    const inst = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0 }))['4Zi'][0] as GraphInstance;
    expect(certify(inst, tpl4, P).ok).toBe(true);
    const nodes = inst.nodes.filter((n) => n.type !== 'WC');
    const wc = inst.nodes.find((n) => n.type === 'WC')?.id;
    const bad = { ...inst, nodes, accessEdges: inst.accessEdges.filter((e) => e.a !== wc && e.b !== wc) };
    expect(ruleIds(bad, tpl4)).toContain('C-H9');
  });

  it('en-suite bath allowed only with a second bath/WC via circulation', () => {
    const g = makeCertifiedInstance3Zi();
    const ens: GraphInstance = { ...g, nodes: [...g.nodes, { id: 'b2', type: 'BAD', members: ['b2'] }], accessEdges: [...g.accessEdges, { a: 's', b: 'b2', kind: 'door' }] };
    expect(certify(ens, tpl3, P).ok).toBe(true);
    // remove the circulation bath ⇒ en-suite exception no longer applies
    const only: GraphInstance = { ...ens, nodes: ens.nodes.filter((n) => n.id !== 'b'), accessEdges: ens.accessEdges.filter((e) => e.b !== 'b') };
    const ids = ruleIds(only);
    expect(ids).toContain('C-H3');
    expect(ids).toContain('C-H4');
  });

  it('unreachable node and depth bounds ⇒ DEPTH', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, g.accessEdges.filter((e) => !(e.a === 'w' && e.b === 'f')));
    const r = certify(bad, tpl3, P);
    expect(r.violations.some((v) => v.ruleId === 'DEPTH' && v.nodeIds[0] === 'f')).toBe(true);
    expect(r.violations.every((v) => v.detail_de.length > 0)).toBe(true);
  });

  it('violations are sorted and deterministic', () => {
    const g = makeCertifiedInstance3Zi();
    const bad = withEdges(g, [...g.accessEdges, { a: 'ext', b: 's', kind: 'entrance' }, { a: 'k+e', b: 'b', kind: 'door' }]);
    const a = certify(bad, tpl3, P);
    const b = certify(withEdges(bad, [...bad.accessEdges].reverse()), tpl3, P);
    expect(b).toEqual(a);
    const sorted = [...a.violations].sort((x, y) => (x.ruleId < y.ruleId ? -1 : x.ruleId > y.ruleId ? 1 : 0));
    expect(a.violations.map((v) => v.ruleId)).toEqual(sorted.map((v) => v.ruleId));
  });
});

describe('certifyInstances / toCertifiedInstance', () => {
  it('returns all unit types with certified, profile-stamped instances', () => {
    const all = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0, maxInstances: 8 }));
    expect(Object.keys(all).sort()).toEqual(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi']);
    for (const [t, xs] of Object.entries(all)) {
      expect(xs.length).toBeGreaterThan(0);
      expect(xs.length).toBeLessThanOrEqual(8);
      for (const x of xs) {
        expect(x.certified).toBe(true);
        expect(x.unitType).toBe(t);
        expect(x.profileHash).toBe(P.data.hash);
        expect(x.depthByNode['ext']).toBe(0);
        expect(x.baselineSyntax.root).toBe('ext');
        expect(certify(x, templateFor(rules, x.unitType), P).ok).toBe(true);
      }
    }
  });

  it('toCertifiedInstance reproduces the fixture depths and edge signature', () => {
    const fx = makeCertifiedInstance3Zi();
    const c = toCertifiedInstance(fx, P);
    expect(c.depthByNode).toEqual(fx.depthByNode);
    expect(c.edgeSignature).toBe(fx.edgeSignature);
  });
});

describe('certifyAccessGraph', () => {
  it('re-certifies the access graph extracted from the Z2 fixture floor', () => {
    const floor = makeDetailedFloorZ2();
    const u = floor.units[0]!;
    const { access } = extractUnitGraphs(u, floor, P);
    expect(certifyAccessGraph(access, tpl3, P)).toEqual({ ok: true, violations: [] });
  });

  it('detects a pass-through room in extracted geometry', () => {
    const floor = makeDetailedFloorZ2();
    const u = floor.units[0]!;
    const { access } = extractUnitGraphs(u, floor, P);
    const s = access.nodes.find((n) => n.tag === 's')!.id;
    const z = access.nodes.find((n) => n.tag === 'z1')!.id;
    access.edges.push({ id: 'ge:extra', a: s, b: z, kind: 'door', path: [] });
    const r = certifyAccessGraph(access, tpl3, P);
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.ruleId)).toContain('C-H3');
  });
});
