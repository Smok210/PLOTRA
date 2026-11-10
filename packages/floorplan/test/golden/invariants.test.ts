import { describe, expect, it } from 'vitest';
import { makeProfileView, makeRulesJson, makeVariantZ2 } from '../fixtures/builders';
import { ALL_INVARIANTS, GOLDEN_FIXTURES, goldenCase, goldenMatrix, hashKey } from './fixtures';
import { checkVariant, fallbackShare, floorGraphConnected, variantTypologies } from './invariants';

describe('golden fixtures', () => {
  it('six fixtures × two states with the common parameters of §8', () => {
    expect(GOLDEN_FIXTURES.map((f) => f.id)).toEqual(['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22', 'G6-IMPOSSIBLE']);
    const m = goldenMatrix();
    expect(m).toHaveLength(12);
    expect(new Set(m.map(hashKey)).size).toBe(12);
    for (const c of m) {
      expect(c.input.state).toBe(c.state);
      expect(c.input.seed).toBe(20261030);
      expect(c.input.nVariants).toBe(15);
      expect(c.input.effort).toBe('normal');
      expect(c.input.preset).toBe('Default');
      expect(c.input.building.storeyHeight).toBe(3000);
      expect(c.input.building.slabThickness).toBe(250);
    }
    expect(goldenCase('G6-IMPOSSIBLE').expect.precheckOk).toBe(false);
    // RFC 008: the 15-m gallery limit applies only towards a Sicherheitstreppenraum ⇒ no SN/BY stateDiff in G3
    expect(goldenCase('G3-LG-40x11', 'BY').expect.stateDiff).toEqual([]);
    expect(goldenCase('G3-LG-40x11', 'SN').expect.requiredFindings?.some((f) => f.ruleId === 'LBO-LAUBENGANG-STICH' && f.status === 'pass')).toBe(true);
  });
});

describe('invariant checkers on makeVariantZ2()', () => {
  it('the hand-built fixture satisfies the structural invariants', () => {
    const v = makeVariantZ2();
    const vs = checkVariant(v, ALL_INVARIANTS.filter((i) => i !== 'grid125' && i !== 'fullCoverage'), makeProfileView('SN'), makeRulesJson());
    expect(vs).toEqual([]);
    expect(fallbackShare([v])).toBe(0);
    expect(variantTypologies(v).has('Zweispaenner')).toBe(true);
    expect(typeof floorGraphConnected(v)).toBe('boolean');
  });

  it('detects overlaps, forbidden edges and pass-through bedrooms', () => {
    const v = makeVariantZ2();
    const u = v.floor.units[0]!;
    const P = makeProfileView('SN');
    const rules = makeRulesJson();
    // overlap: copy a rect of one room into another
    u.rooms[1]!.axisRects.push({ ...u.rooms[0]!.axisRects[0]! });
    expect(checkVariant(v, ['noOverlap'], P, rules).some((x) => x.invariant === 'noOverlap')).toBe(true);
    // pass-through bedroom: route every edge to the living room via the bedroom
    const acc = u.graphs.access;
    const s = acc.nodes.find((n) => n.type === 'SCHLAFEN')!;
    const w = acc.nodes.find((n) => n.type === 'WOHNEN')!;
    acc.edges = acc.edges.filter((e) => e.a !== w.id && e.b !== w.id);
    acc.edges.push({ id: 'x', a: s.id, b: w.id, kind: 'door', path: [] });
    expect(checkVariant(v, ['noDurchgangszimmer'], P, rules).some((x) => x.invariant === 'noDurchgangszimmer')).toBe(true);
    // GED
    u.graphs.fidelity = { ...u.graphs.fidelity, equalToCertified: false, ged: 1 };
    expect(checkVariant(v, ['GED0'], P, rules)).toHaveLength(1);
  });
});
