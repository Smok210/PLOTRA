import { describe, expect, it } from 'vitest';
import type { GraphInstance, SpaceSyntaxNode } from '@/model';
import { makeCertifiedInstance3Zi, makeProfileView } from '../../test/fixtures/builders';
import { graphSoftScore, spaceSyntax } from './syntax';

const P = makeProfileView('SN');

describe('spaceSyntax', () => {
  it('Regelwerk test case: k = 7, TD = 9 ⇒ MD = 1,5', () => {
    // r – a, b, c; a – d, e; b – f  ⇒ TD(r) = 3·1 + 3·2 = 9
    const nodes = ['r', 'a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, type: 'DIELE' as const }));
    const edges = [
      { a: 'r', b: 'a' }, { a: 'r', b: 'b' }, { a: 'r', b: 'c' }, { a: 'a', b: 'd' }, { a: 'a', b: 'e' }, { a: 'b', b: 'f' },
    ];
    const s = spaceSyntax(nodes, edges, 'r');
    const r = s.perNode['r'] as SpaceSyntaxNode;
    expect(r.TD).toBe(9);
    expect(r.MD).toBe(1.5);
    expect(r.RA).toBeCloseTo((2 * (1.5 - 1)) / 5, 9);
    expect(r.depth).toBe(0);
    expect((s.perNode['d'] as SpaceSyntaxNode).depth).toBe(2);
    expect(s.meanDepth).toBe(1.5);
    expect(s.cyclomatic).toBe(0);
    // root is the most integrated node
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) expect(r.integration).toBeGreaterThan((s.perNode[id] as SpaceSyntaxNode).integration);
  });

  it('cyclomatic numbers, CV and multi-edges', () => {
    const nodes = [
      { id: 'ext', type: 'EXT' as const }, { id: 'd', type: 'DIELE' as const }, { id: 'k', type: 'KUECHE' as const },
      { id: 'w', type: 'WOHNEN' as const }, { id: 's', type: 'SCHLAFEN' as const },
    ];
    const edges = [{ a: 'ext', b: 'd' }, { a: 'd', b: 'k' }, { a: 'k', b: 'w' }, { a: 'w', b: 'd' }, { a: 'd', b: 's' }, { a: 'd', b: 's' }];
    const s = spaceSyntax(nodes, edges, 'ext');
    expect(s.cyclomatic).toBe(1);
    expect(s.cyclomaticDay).toBe(1); // day ∪ DIELE ring d–k–w–d
    expect(s.cyclomaticNight).toBe(0);
    // CV(d) = 1/deg(ext) + 1/deg(k) + 1/deg(w) + 1/deg(s) = 1 + 0,5 + 0,5 + 1
    expect((s.perNode['d'] as SpaceSyntaxNode).CV).toBe(3);
    expect(Number.isFinite(s.modularityQ)).toBe(true);
  });

  it('is independent of node and edge order', () => {
    const inst = makeCertifiedInstance3Zi();
    const a = spaceSyntax(inst.nodes, inst.accessEdges, 'ext');
    const b = spaceSyntax([...inst.nodes].reverse(), [...inst.accessEdges].reverse(), 'ext');
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});

describe('graphSoftScore', () => {
  it('classic 3-Zi Diele flat > 0,8 (Regelwerk E4)', () => {
    const { score, parts } = graphSoftScore(makeCertifiedInstance3Zi(), P);
    expect(score).toBeGreaterThan(0.8);
    expect(score).toBeLessThanOrEqual(1);
    expect(Object.keys(parts).sort()).toEqual(['C-S1', 'C-S2', 'C-S3', 'C-S4', 'C-S5', 'C-S7']);
  });

  it('day ring raises C-S4', () => {
    const base = makeCertifiedInstance3Zi();
    const ring: GraphInstance = { ...base, accessEdges: [...base.accessEdges, { a: 'd', b: 'k+e', kind: 'door' }] };
    expect(graphSoftScore(ring, P).parts['C-S4']).toBeGreaterThan(graphSoftScore(base, P).parts['C-S4'] as number);
  });

  it('bedroom only via living room scores lower (zoning, control)', () => {
    const base = makeCertifiedInstance3Zi();
    const bad: GraphInstance = {
      ...base,
      accessEdges: base.accessEdges.map((e) => (e.a === 'd' && e.b === 's' ? { a: 'w', b: 's', kind: 'door' as const } : e)),
    };
    expect(graphSoftScore(bad, P).score).toBeLessThan(graphSoftScore(base, P).score);
    expect(graphSoftScore(bad, P).parts['C-S2']).toBeLessThan(1);
  });
});
