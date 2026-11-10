import { describe, expect, it } from 'vitest';
import { makeCertifiedInstance3Zi } from '../../test/fixtures/builders';
import { edgeSignature, instanceEdgeSignature, instanceWlHash, wlHash } from './canon';

describe('wlHash', () => {
  const nodes = [
    { id: 'ext', type: 'EXT' }, { id: 'd', type: 'DIELE' }, { id: 'w', type: 'WOHNEN' }, { id: 's', type: 'SCHLAFEN' },
  ];
  const edges = [{ a: 'ext', b: 'd', kind: 'entrance' }, { a: 'd', b: 'w', kind: 'door' }, { a: 'd', b: 's', kind: 'door' }];

  it('is a 16-hex string, independent of ids and order', () => {
    const h = wlHash(nodes, edges);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    const ren = (x: string) => `n_${x}`;
    const h2 = wlHash(
      [...nodes].reverse().map((n) => ({ ...n, id: ren(n.id) })),
      [...edges].reverse().map((e) => ({ a: ren(e.b), b: ren(e.a), kind: e.kind })),
    );
    expect(h2).toBe(h);
  });

  it('distinguishes types, edge kinds and structure', () => {
    const h = wlHash(nodes, edges);
    expect(wlHash(nodes.map((n) => (n.id === 's' ? { ...n, type: 'ZIMMER' } : n)), edges)).not.toBe(h);
    expect(wlHash(nodes, edges.map((e) => (e.b === 'w' ? { ...e, kind: 'open' } : e)))).not.toBe(h);
    expect(wlHash(nodes, [...edges.filter((e) => e.b !== 's'), { a: 'w', b: 's', kind: 'door' }])).not.toBe(h);
  });

  it('throws on dangling edges', () => {
    expect(() => wlHash(nodes, [...edges, { a: 'd', b: 'x', kind: 'door' }])).toThrow();
  });

  it('separates k+e|w from k|e+w via member counts', () => {
    const base = makeCertifiedInstance3Zi();
    const other = {
      ...base,
      nodes: base.nodes.map((n) =>
        n.id === 'k+e' ? { id: 'k', type: 'KUECHE' as const, members: ['k'] } : n.id === 'w' ? { id: 'e+w', type: 'WOHNEN' as const, members: ['e', 'w'] } : n,
      ),
      accessEdges: base.accessEdges.map((e) => ({ ...e, a: e.a === 'k+e' ? 'k' : e.a === 'w' ? 'e+w' : e.a, b: e.b === 'k+e' ? 'k' : e.b === 'w' ? 'e+w' : e.b })),
    };
    expect(instanceWlHash(other)).not.toBe(instanceWlHash(base));
  });
});

describe('edgeSignature', () => {
  it('matches the fixture signature format and normalises EXT', () => {
    const fx = makeCertifiedInstance3Zi();
    expect(instanceEdgeSignature(fx)).toBe(fx.edgeSignature);
    const sig = edgeSignature([{ a: 'EXT', b: 'room:d', kind: 'entrance' }, { a: 'room:d', b: 'EXT', kind: 'entrance' }], (id) => (id === 'EXT' ? 'EXT' : 'DIELE'));
    expect(sig).toBe('ext-room:d:entrance');
  });
});
