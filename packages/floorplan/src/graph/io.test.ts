import { describe, expect, it } from 'vitest';
import { UNIT_TYPE_KEYS } from '@/model';
import { makeCertifiedInstance3Zi, makeDetailedFloorZ2, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { instanceWlHash } from './canon';
import { accessGraphToInstance, certifyInstances, defaultExpandOptions } from './certify';
import { extractUnitGraphs } from './extract';
import {
  UNIT_GRAPH_SCHEMA, type UnitGraphJson, parseUnitGraph, stringifyUnitGraph, unitGraphFromAccessGraph, unitGraphFromInstance,
  unitGraphToInstance,
} from './io';

const rules = makeRulesJson();
const P = makeProfileView('SN');

function valid(): UnitGraphJson {
  return unitGraphFromInstance(makeCertifiedInstance3Zi(), 'fx:3zi', { meta: { source: 'test', n: 1 } });
}

const errorsOf = (json: unknown) => {
  const r = parseUnitGraph(json);
  return r.ok ? [] : r.errors;
};

describe('unit graph JSON – export', () => {
  it('writes the documented canonical form', () => {
    const j = valid();
    expect(j.schema).toBe(UNIT_GRAPH_SCHEMA);
    expect(j.nodes.map((n) => n.id)).toEqual(['a', 'b', 'd', 'ext', 'f', 'k+e', 's', 'w', 'z1']);
    // members only where they differ from the id split at '+'
    expect(j.nodes.every((n) => n.members === undefined)).toBe(true);
    // edges a < b, sorted
    for (const e of j.edges) expect(e.a < e.b).toBe(true);
    expect(j.edges.map((e) => `${e.a}-${e.b}`)).toEqual([...j.edges.map((e) => `${e.a}-${e.b}`)].sort());
    expect(j.shaftAdjacent).toEqual(['b', 'k+e']);
    expect(stringifyUnitGraph(j)).toBe(stringifyUnitGraph(structuredClone(j)));
    expect(stringifyUnitGraph(j).startsWith('{"edges":[')).toBe(true);
  });

  it('round trip keeps the WL hash for every certified instance of every template', () => {
    const inst = certifyInstances(rules, P, (t) => defaultExpandOptions(rules, P, t));
    let n = 0;
    for (const t of UNIT_TYPE_KEYS) {
      for (const c of inst[t]) {
        const j = unitGraphFromInstance(c, c.id);
        const text = stringifyUnitGraph(j);
        const back = parseUnitGraph(JSON.parse(text));
        expect(back.ok, back.ok ? '' : back.errors.join('; ')).toBe(true);
        if (!back.ok) continue;
        const g = unitGraphToInstance(back.graph);
        expect(g.wlHash).toBe(c.wlHash);
        expect(g.id).toBe(c.id);
        expect(g.mergePattern).toBe(c.mergePattern);
        expect(stringifyUnitGraph(unitGraphFromInstance(g, c.id))).toBe(text);
        n++;
      }
    }
    expect(n).toBeGreaterThan(500);
  });

  it('explicit members express a merge independent of the node id', () => {
    const j = valid();
    const merged: UnitGraphJson = {
      ...j,
      nodes: j.nodes.map((n) => (n.id === 'k+e' ? { id: 'kue', type: 'KUECHE', members: ['k', 'e'] } : n)),
      edges: j.edges.map((e) => ({ ...e, a: e.a === 'k+e' ? 'kue' : e.a, b: e.b === 'k+e' ? 'kue' : e.b })),
      shaftAdjacent: ['b', 'kue'],
    };
    expect(unitGraphToInstance(merged).wlHash).toBe(instanceWlHash(makeCertifiedInstance3Zi()));
    // without members, 'kue' would be a single KUECHE (different hash: 'KUECHE' instead of 'KUECHE*2')
    const plain = { ...merged, nodes: merged.nodes.map((n) => (n.id === 'kue' ? { id: 'kue', type: 'KUECHE' as const } : n)) };
    expect(unitGraphToInstance(plain).wlHash).not.toBe(unitGraphToInstance(merged).wlHash);
    const out = unitGraphFromInstance(unitGraphToInstance(merged), 'x');
    expect(out.nodes.find((n) => n.id === 'kue')?.members).toEqual(['k', 'e']);
  });

  it('exports realised access graphs in tag space with rounded areas', () => {
    const floor = makeDetailedFloorZ2();
    const u = floor.units[0]!;
    const { access } = extractUnitGraphs(u, floor, P);
    const j = unitGraphFromAccessGraph(access, '3Zi', 'gen:U1', { source: 'BKG-H' });
    expect(parseUnitGraph(j).ok).toBe(true);
    const g = unitGraphToInstance(j);
    expect(g.wlHash).toBe(accessGraphToInstance(access, '3Zi').wlHash);
    const withArea = j.nodes.filter((n) => n.areaM2 !== undefined);
    expect(withArea.length).toBeGreaterThan(0);
    for (const n of withArea) expect(Math.round((n.areaM2 as number) * 100) / 100).toBe(n.areaM2);
    expect(j.meta).toEqual({ source: 'BKG-H' });
  });
});

describe('unit graph JSON – validation', () => {
  it('accepts the canonical export', () => {
    expect(parseUnitGraph(valid())).toEqual({ ok: true, graph: valid() });
  });

  it('rejects structural errors with JSON paths (zod)', () => {
    expect(errorsOf(null)[0]).toMatch(/^\$: /);
    expect(errorsOf({ ...valid(), schema: 'bkgh-unit-graph/2' })[0]).toMatch(/^schema: /);
    expect(errorsOf({ ...valid(), unitType: '6Zi' })[0]).toMatch(/^unitType: /);
    expect(errorsOf({ ...valid(), extra: 1 })[0]).toMatch(/extra/);
    const j = valid();
    (j.nodes[1] as { type: string }).type = 'KELLER';
    expect(errorsOf(j)[0]).toMatch(/^nodes\[1\]\.type: /);
    const k = valid();
    (k.edges[0] as { kind: string }).kind = 'window';
    expect(errorsOf(k)[0]).toMatch(/^edges\[0\]\.kind: /);
    const m = valid();
    (m.nodes[0] as { areaM2: number }).areaM2 = -1;
    expect(errorsOf(m)[0]).toMatch(/^nodes\[0\]\.areaM2: /);
    expect(errorsOf({ ...valid(), meta: { nested: { x: 1 } } })[0]).toMatch(/^meta\.nested: /);
  });

  it('rejects inconsistent graphs (German messages, sorted)', () => {
    const base = valid();
    const dupe = { ...base, nodes: [...base.nodes, { id: 'b', type: 'WC' as const }] };
    expect(errorsOf(dupe)).toContain(`nodes[9].id: doppelte Knoten-Id 'b'`);
    const noExt = { ...base, nodes: base.nodes.filter((n) => n.type !== 'EXT'), edges: base.edges.filter((e) => e.a !== 'ext' && e.b !== 'ext') };
    expect(errorsOf(noExt)).toEqual(['nodes: genau ein Knoten vom Typ EXT erwartet (gefunden 0)']);
    const renamedExt = { ...base, nodes: base.nodes.map((n) => (n.type === 'EXT' ? { ...n, id: 'eingang' } : n)), edges: base.edges.map((e) => ({ ...e, b: e.b === 'ext' ? 'eingang' : e.b })) };
    expect(errorsOf(renamedExt)).toContain(`nodes: der EXT-Knoten muss die Id 'ext' tragen (gefunden 'eingang')`);
    const dangling = { ...base, edges: [...base.edges, { a: 'd', b: 'zz', kind: 'door' as const }] };
    expect(errorsOf(dangling)).toEqual([`edges[8].b: unbekannter Knoten 'zz'`]);
    const loop = { ...base, edges: [...base.edges, { a: 'd', b: 'd', kind: 'door' as const }] };
    expect(errorsOf(loop)).toEqual([`edges[8]: Schleife an 'd'`]);
    const parallel = { ...base, edges: [...base.edges, { a: 'w', b: 'd', kind: 'open' as const }] };
    expect(errorsOf(parallel)).toEqual([`edges[8]: mehrere Kanten zwischen 'w' und 'd'`]);
    const extDoor = { ...base, edges: base.edges.map((e) => (e.kind === 'entrance' ? { ...e, kind: 'door' as const } : e)) };
    expect(errorsOf(extDoor)[0]).toMatch(/Kante am EXT-Knoten muss 'entrance' sein/);
    const innerEntrance = { ...base, edges: base.edges.map((e) => (e.a === 'b' && e.b === 'd' ? { ...e, kind: 'entrance' as const } : e)) };
    expect(errorsOf(innerEntrance)[0]).toMatch(/'entrance' nur am EXT-Knoten/);
    expect(errorsOf({ ...base, shaftAdjacent: ['nope'] })).toEqual([`shaftAdjacent[0]: unbekannter Knoten 'nope'`]);
  });

  it('never throws on arbitrary input', () => {
    for (const x of [undefined, 1, 'x', [], {}, { schema: UNIT_GRAPH_SCHEMA }, { nodes: 'x' }]) {
      expect(parseUnitGraph(x).ok).toBe(false);
    }
  });
});
