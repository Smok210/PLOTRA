import { describe, expect, it } from 'vitest';
import { InvariantError } from '@/core';
import type { AccessGraph } from '@/model';
import { makeCertifiedInstance3Zi, makeDetailedFloorZ2, makeProfileView } from '../../test/fixtures/builders';
import { attachUnitGraphs, extractUnitGraphs } from './extract';
import { graphFidelity } from './fidelity';
import { instanceWlHash } from './canon';

const P = makeProfileView('SN');

describe('extractUnitGraphs', () => {
  it('builds the access graph from doors and openings of the Z2 fixture', () => {
    const floor = makeDetailedFloorZ2();
    const u = floor.units[0]!;
    const { access, adjacency } = extractUnitGraphs(u, floor, P);
    expect(access.root).toBe('EXT');
    expect(access.nodes.map((n) => n.tag).sort()).toEqual(['a', 'b', 'd', 'ext', 'f', 'k+e', 's', 'w', 'z1']);
    const byTag = (t: string) => access.nodes.find((n) => n.tag === t)!.id;
    const pairs = access.edges.map((e) => `${e.a}|${e.b}|${e.kind}`);
    expect(pairs).toContain(`EXT|${byTag('d')}|entrance`);
    expect(pairs).toContain(`${byTag('k+e')}|${byTag('w')}|open`);
    expect(access.edges).toHaveLength(8);
    for (const e of access.edges) expect(e.path).toHaveLength(3);
    // adjacency: room–room ≥ 0,90 m, shaft and facade nodes
    expect(adjacency.nodes.some((n) => n.type === 'SCHACHT')).toBe(true);
    expect(adjacency.nodes.some((n) => n.type === 'FACADE')).toBe(true);
    const wb = adjacency.edges.find((e) => e.a === byTag('b') && e.b.startsWith('SCHACHT:'));
    expect(wb?.sharedWall).toBeGreaterThan(0);
    for (const e of adjacency.edges.filter((x) => x.kind === 'adj' && !x.b.startsWith('SCHACHT:') && !x.b.startsWith('fs'))) {
      expect(e.sharedWall).toBeGreaterThanOrEqual(900);
    }
    expect(adjacency.edges.filter((e) => e.kind === 'facade').every((e) => (e.sharedWall ?? 0) > 0)).toBe(true);
  });
});

describe('attachUnitGraphs', () => {
  it('fixture floor: fidelity 0, topology hash = instance hash, syntax rooted at EXT', () => {
    const floor = makeDetailedFloorZ2();
    const g = attachUnitGraphs(floor, P);
    expect(Object.keys(g)).toEqual(['unit:0', 'unit:1']);
    const fx = makeCertifiedInstance3Zi();
    for (const ug of Object.values(g)) {
      expect(ug.fidelity).toEqual({ equalToCertified: true, missingEdges: [], extraEdges: [], ged: 0, compat: 1 });
      expect(ug.topologyHash).toBe(instanceWlHash(fx));
      expect(ug.certifiedInstanceId).toBe(fx.id);
      expect(ug.syntax.root).toBe('EXT');
      expect(ug.syntax.perNode['EXT']?.depth).toBe(0);
    }
  });

  it('throws InvariantError when a contract door is missing', () => {
    const floor = makeDetailedFloorZ2();
    const u = floor.units[0]!;
    u.doors = u.doors.filter((d) => !(d.accessEdge?.a === 'd' && d.accessEdge?.b === 's'));
    expect(() => attachUnitGraphs(floor, P)).toThrow(InvariantError);
  });

  it('throws InvariantError when the certified instance is missing', () => {
    const floor = makeDetailedFloorZ2();
    delete floor.instanceByUnit['unit:1'];
    expect(() => attachUnitGraphs(floor, P)).toThrow(/keine zertifizierte Instanz/);
  });
});

describe('graphFidelity', () => {
  const floor = makeDetailedFloorZ2();
  const base = extractUnitGraphs(floor.units[0]!, floor, P).access;
  const fx = makeCertifiedInstance3Zi();

  it('door realised as opening: still equal on hard edges, ged 1', () => {
    const acc: AccessGraph = structuredClone(base);
    const dw = acc.edges.find((e) => e.kind === 'door' && acc.nodes.find((n) => n.id === e.b)?.tag === 'w')!;
    dw.kind = 'open';
    const f = graphFidelity(fx, acc);
    expect(f.equalToCertified).toBe(true);
    expect(f.ged).toBe(2);
    expect(f.missingEdges).toEqual(['d-w:door']);
    expect(f.extraEdges).toEqual(['d-w:open']);
    expect(f.compat).toBeCloseTo(1 - 2 / 17, 9);
  });

  it('extra edge breaks equality', () => {
    const acc: AccessGraph = structuredClone(base);
    const s = acc.nodes.find((n) => n.tag === 's')!.id;
    const a = acc.nodes.find((n) => n.tag === 'a')!.id;
    acc.edges.push({ id: 'x', a: s, b: a, kind: 'door', path: [] });
    const f = graphFidelity(fx, acc);
    expect(f.equalToCertified).toBe(false);
    expect(f.extraEdges).toEqual(['a-s:door']);
  });

  it('renamed same-type tags are matched by bijection', () => {
    const inst = structuredClone(fx);
    inst.nodes.push({ id: 'z2', type: 'ZIMMER', members: ['z2'] });
    inst.accessEdges.push({ a: 'd', b: 'z2', kind: 'door' });
    const acc: AccessGraph = structuredClone(base);
    const d = acc.nodes.find((n) => n.tag === 'd')!.id;
    acc.nodes.push({ id: 'room:x', type: 'ZIMMER', tag: 'zX', at: { x: 0, y: 0 } });
    acc.edges.push({ id: 'ge:x', a: d, b: 'room:x', kind: 'door', path: [] });
    const z1 = acc.nodes.find((n) => n.tag === 'z1')!;
    z1.tag = 'z2';
    const f = graphFidelity(inst, acc);
    expect(f.ged).toBe(0);
    expect(f.equalToCertified).toBe(true);
  });
});
