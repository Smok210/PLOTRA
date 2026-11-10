import { describe, expect, it } from 'vitest';
import { UNIT_TYPE_KEYS, type ExpandOptions, type UnitTemplate } from '@/model';
import { mulberry32 } from '@/core';
import { makeCertifiedInstance3Zi, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { instanceWlHash } from './canon';
import { certify, defaultExpandOptions } from './certify';
import { choicePoints, expandTemplate, mergedType } from './expand';
import { templateFor } from './templates';

const rules = makeRulesJson();
const P = makeProfileView('SN');
const opts = (t: Parameters<typeof templateFor>[1], o: Partial<ExpandOptions> = {}): ExpandOptions => ({ ...defaultExpandOptions(rules, P, t), ...o });

function shuffledTemplate(tpl: UnitTemplate, seed: number): UnitTemplate {
  const rng = mulberry32(seed);
  const c = structuredClone(tpl);
  rng.shuffle(c.accessGraph.nodes);
  rng.shuffle(c.accessGraph.edges);
  rng.shuffle(c.accessGraph.forbidden);
  return c;
}

describe('templateFor', () => {
  it('returns a copy with key for every unit type', () => {
    for (const t of UNIT_TYPE_KEYS) {
      const tpl = templateFor(rules, t);
      expect(tpl.key).toBe(t);
      tpl.accessGraph.nodes.length = 0;
      expect(templateFor(rules, t).accessGraph.nodes.length).toBeGreaterThan(0);
    }
  });
  it('throws for a missing template', () => {
    expect(() => templateFor({ ...rules, unitTemplates: {} as typeof rules.unitTemplates }, '3Zi')).toThrow(/3Zi/);
  });
});

describe('choicePoints', () => {
  it('lists the 3-Zi choice points sorted by kind then id', () => {
    const cps = choicePoints(templateFor(rules, '3Zi'), opts('3Zi'));
    const ids = cps.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['fl', 'k', 'e', 'd|fl→s', 'd|fl→z1', 'd|fl→b', 'ring', 'd-w', 'extension']));
    expect(cps.find((c) => c.id === 'k')?.options).toEqual(['sep', 'merge:e']);
    expect(cps.find((c) => c.id === 'fl')?.kind).toBe('node');
    const order = ['node', 'merge', 'extension', 'endpoint', 'edgeOpt', 'kind'];
    const ranks = cps.map((c) => order.indexOf(c.kind));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
  it('extensions only with area surplus > 8 m² or washing machine space', () => {
    const tpl = templateFor(rules, '3Zi');
    expect(choicePoints(tpl, opts('3Zi', { areaSurplus: 0 })).some((c) => c.kind === 'extension')).toBe(false);
    expect(choicePoints(tpl, opts('3Zi', { areaSurplus: 0, washingMachineSpace: true })).find((c) => c.kind === 'extension')?.options).toEqual(['none', 'hwr']);
    expect(choicePoints(tpl, opts('3Zi', { areaSurplus: 9 })).find((c) => c.kind === 'extension')?.options).toEqual(['none', 'hwr', 'ensuite', 'ankleide']);
  });
});

describe('expandTemplate', () => {
  it('every instance passes certify; hashes unique; sorted by graphSoft desc, wlHash asc', () => {
    for (const t of UNIT_TYPE_KEYS) {
      const tpl = templateFor(rules, t);
      const xs = expandTemplate(tpl, opts(t), P);
      expect(xs.length).toBeGreaterThan(0);
      expect(new Set(xs.map((x) => x.wlHash)).size).toBe(xs.length);
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i]!;
        expect(certify(x, tpl, P).ok).toBe(true);
        expect(x.wlHash).toBe(instanceWlHash(x));
        expect(x.id).toBe(`${t}#${x.wlHash.slice(0, 8)}`);
        expect(x.graphSoft).toBeGreaterThanOrEqual(0);
        expect(x.graphSoft).toBeLessThanOrEqual(1);
        if (i > 0) {
          const p = xs[i - 1]!;
          expect(p.graphSoft > x.graphSoft || (p.graphSoft === x.graphSoft && p.wlHash < x.wlHash)).toBe(true);
        }
      }
    }
  });

  it('covers the merge patterns k|e|w, k+e|w, k|e+w, k+e+w for 3 Zi', () => {
    const xs = expandTemplate(templateFor(rules, '3Zi'), opts('3Zi', { areaSurplus: 0 }), P);
    expect(new Set(xs.map((x) => x.mergePattern))).toEqual(new Set(['k|e|w', 'k+e|w', 'k|e+w', 'k+e+w']));
    const kew = xs.find((x) => x.mergePattern === 'k+e+w')!;
    expect(kew.nodes.find((n) => n.id === 'k+e+w')?.type).toBe('WOHNKUECHE');
    // k|e|w needs the day ring d–k (k would otherwise lie at depth 4 > maxDepth 3)
    for (const x of xs.filter((y) => y.mergePattern === 'k|e|w')) expect(x.choices['ring']).toBe('on');
  });

  it('contains the classic Diele-hub instance of the fixture', () => {
    const fx = makeCertifiedInstance3Zi();
    const xs = expandTemplate(templateFor(rules, '3Zi'), opts('3Zi'), P);
    const hit = xs.find((x) => x.wlHash === instanceWlHash(fx));
    expect(hit).toBeDefined();
    expect(hit!.mergePattern).toBe('k+e|w');
    expect(hit!.shaftAdjacent).toEqual(['b', 'k+e']);
    expect(hit!.accessEdges.find((e) => e.a === 'ext')?.kind).toBe('entrance');
  });

  it('1 Zi: niche Diele and Kochnische open/merged into Wohnen', () => {
    const xs = expandTemplate(templateFor(rules, '1Zi'), opts('1Zi', { areaSurplus: 0 }), P);
    expect(new Set(xs.map((x) => x.mergePattern))).toEqual(new Set(['k|w', 'k+w']));
    const merged = xs.find((x) => x.mergePattern === 'k+w')!;
    expect(merged.nodes.find((n) => n.id === 'k+w')?.type).toBe('WOHNEN');
    expect(merged.shaftAdjacent).toContain('k+w');
    // a niche Diele is graph-identical to an included Diele with open edges (deduplicated by WL hash)
    expect(xs.some((x) => x.accessEdges.some((e) => e.a === 'd' && e.b === 'w' && e.kind === 'open'))).toBe(true);
    expect(choicePoints(templateFor(rules, '1Zi'), opts('1Zi')).find((c) => c.id === 'd')?.options).toEqual(['incl', 'niche']);
  });

  it('5 Zi en-suite b2 only with surplus; ensuite edge forced on', () => {
    const tpl = templateFor(rules, '5Zi');
    expect(expandTemplate(tpl, opts('5Zi', { areaSurplus: 0 }), P).some((x) => x.nodes.some((n) => n.id === 'b2'))).toBe(false);
    const xs = expandTemplate(tpl, opts('5Zi', { areaSurplus: 10 }), P).filter((x) => x.nodes.some((n) => n.id === 'b2'));
    expect(xs.length).toBeGreaterThan(0);
    for (const x of xs) expect(x.accessEdges.some((e) => e.a === 's' && e.b === 'b2')).toBe(true);
  });

  it('respects maxInstances', () => {
    expect(expandTemplate(templateFor(rules, '3Zi'), opts('3Zi', { maxInstances: 5 }), P)).toHaveLength(5);
  });

  it('is deterministic and independent of template array order', () => {
    for (const t of ['2Zi', '3Zi', '4Zi'] as const) {
      const tpl = templateFor(rules, t);
      const ref = JSON.stringify(expandTemplate(tpl, opts(t), P));
      expect(JSON.stringify(expandTemplate(templateFor(rules, t), opts(t), P))).toBe(ref);
      for (const seed of [1, 2, 3]) expect(JSON.stringify(expandTemplate(shuffledTemplate(tpl, seed), opts(t), P))).toBe(ref);
    }
  });

  it('BY + BF records the washing machine space', () => {
    const PB = makeProfileView('BY', 'BF');
    const o = defaultExpandOptions(rules, PB, '2Zi');
    expect(o.washingMachineSpace).toBe(true);
    const xs = expandTemplate(templateFor(rules, '2Zi'), o, PB);
    expect(new Set(xs.map((x) => x.choices['wm']))).toEqual(new Set(['hwr', 'bad']));
    expect(defaultExpandOptions(rules, makeProfileView('SN', 'BF'), '2Zi').washingMachineSpace).toBe(false);
  });
});

describe('mergedType', () => {
  it('maps merge groups to node types', () => {
    expect(mergedType(['KUECHE', 'ESSEN'])).toBe('KUECHE');
    expect(mergedType(['ESSEN', 'WOHNEN'])).toBe('WOHNEN');
    expect(mergedType(['KUECHE', 'ESSEN', 'WOHNEN'])).toBe('WOHNKUECHE');
    expect(mergedType(['KOCHNISCHE', 'WOHNEN'])).toBe('WOHNEN');
  });
});
