/** A6 property tests: Pareto front and MMR selection (module-contracts §4.8 tests). */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Candidate } from '@/model';
import { paretoFront, selectVariants } from '@/score';
import { makeVariantZ2 } from '../fixtures/builders';

const base = makeVariantZ2();

function cand(i: number, S: number, eff: number, light: number, furn: number, typ: number): Candidate {
  const { rank: _r, flags: _f, ...rest } = structuredClone(base);
  void _r; void _f;
  const typology = (['Zweispaenner', 'Dreispaenner', 'Laubengang'] as const)[typ % 3]!;
  return {
    variant: {
      ...rest,
      id: `v:${String(i).padStart(3, '0')}`,
      floor: { ...rest.floor, floorGraph: { ...rest.floor.floorGraph, typology } },
      decisionPath: { ...rest.decisionPath, skeletonKey: `${typology}|k${i % 4}`, partitionId: `p:${i}` },
      score: { ...rest.score, S, S_geo: S, G: 1, terms: { ...rest.score.terms, s_eff: eff, s_light: light, s_sun: 0, s_furn: furn } },
    },
  };
}

const arbCands = fc.array(
  fc.record({ S: fc.double({ min: 0, max: 1, noNaN: true }), e: fc.double({ min: 0, max: 1, noNaN: true }), l: fc.double({ min: 0, max: 1, noNaN: true }), f: fc.double({ min: 0, max: 1, noNaN: true }), t: fc.nat(5) }),
  { minLength: 1, maxLength: 14 },
).map((xs) => xs.map((x, i) => cand(i, x.S, x.e, x.l, x.f, x.t)));

describe('paretoFront (property)', () => {
  it('no member is dominated and every non-member is dominated by a member', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.nat(5), fc.nat(5), fc.nat(5)), { minLength: 1, maxLength: 20 }), (xs) => {
      const front = paretoFront(xs, (x) => [...x]);
      const dom = (a: number[], b: number[]) => a.every((v, i) => v >= (b[i] as number)) && a.some((v, i) => v > (b[i] as number));
      for (const m of front) expect(xs.some((x) => dom([...x], [...m]))).toBe(false);
      for (const x of xs) if (!front.includes(x)) expect(front.some((m) => dom([...m], [...x]))).toBe(true);
    }), { numRuns: 200 });
  });
});

describe('selectVariants (property)', () => {
  it('is deterministic under permutation, ≤ n, ranks 1..k, Pareto members (≤ paretoMax) included', () => {
    fc.assert(fc.property(arbCands, fc.integer({ min: 1, max: 10 }), fc.nat(1000), (cands, n, seed) => {
      const o = { n, lambda: 0.35, exploration: false, paretoMax: 4, nicheCap: Math.ceil(n / 3) };
      const a = selectVariants(cands, o);
      const perm = [...cands].sort((x, y) => ((x.variant.id.charCodeAt(4) * 31 + seed) % 7) - ((y.variant.id.charCodeAt(4) * 31 + seed) % 7) || (x.variant.id < y.variant.id ? 1 : -1));
      expect(JSON.stringify(selectVariants(perm, o))).toBe(JSON.stringify(a));
      expect(a.length).toBeLessThanOrEqual(n);
      expect(a.map((v) => v.rank)).toEqual(a.map((_, i) => i + 1));
      expect(a.filter((v) => v.flags.pareto).length).toBeLessThanOrEqual(Math.min(4, n));
    }), { numRuns: 150 });
  });
});
