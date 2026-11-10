/** Stage composition (module-contracts §4.9): prepare, jobKeys, solveSkeleton, composeFloorPlan, finalizeResult. */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { InvariantError, hashHex, resolveBudget, safetyBrake } from '@/core';
import { makeDetailedFloorZ2, makeGenInput, makeProfileView, makeRulesJson, makeStateProfiles, makeVariantZ2 } from '../fixtures/builders';
import { ALL_INVARIANTS } from '../golden/fixtures';
import { checkVariant } from '../golden/invariants';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const never = () => safetyBrake(Number.POSITIVE_INFINITY);

describe.skipIf(!PIPELINE_READY)('pipeline', () => {
  it('prepare G1: profile, budget, sorted skeletons', async () => {
    const { prepare, jobKeys } = await import('@/gen/pipeline');
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    const prep = prepare(input, INIT, 3);
    expect(prep.token).toBe(3);
    expect(prep.inputHash).toBe(hashHex(input));
    expect(prep.budget).toEqual(resolveBudget('normal'));
    expect(prep.profile.state).toBe('SN');
    expect(prep.precheck.ok).toBe(true);
    expect(prep.skeletons.length).toBeGreaterThan(0);
    expect(prep.skeletons.length).toBeLessThanOrEqual(prep.budget.maxSkeletons);
    for (let i = 1; i < prep.skeletons.length; i++) {
      const a = prep.skeletons[i - 1]!;
      const b = prep.skeletons[i]!;
      expect(a.upperBound > b.upperBound || (a.upperBound === b.upperBound && a.key <= b.key)).toBe(true);
    }
    const keys = jobKeys(prep);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('sk/'))).toBe(true);
    // plain data (worker transfer)
    expect(() => structuredClone(prep)).not.toThrow();
  });

  it('prepare G6: fatal precheck, no skeletons; generateSync explains instead of generating', async () => {
    const { prepare, generateSync } = await import('@/gen/pipeline');
    const input = makeGenInput('G6-IMPOSSIBLE', 'SN');
    const prep = prepare(input, INIT, 0);
    expect(prep.precheck.ok).toBe(false);
    expect(prep.skeletons).toEqual([]);
    const r = generateSync(input, INIT);
    expect(r.variants).toEqual([]);
    expect(r.precheck.fatal.length).toBeGreaterThan(0);
    expect(r.done).toBe(true);
  });

  it('solveSkeleton: candidates satisfy the invariants and are reproducible with warm caches', async () => {
    const { prepare, solveSkeleton, newCaches } = await import('@/gen/pipeline');
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    const prep = prepare(input, INIT, 1);
    const sk = prep.skeletons[0]!;
    const caches = newCaches();
    const a = solveSkeleton(prep, INIT, sk.id, caches, never());
    const b = solveSkeleton(prep, INIT, sk.id, caches, never());
    const c = solveSkeleton(prep, INIT, sk.id, newCaches(), never());
    expect(a.jobKey).toBe(`sk/${sk.key}`);
    expect(b.candidates.map((x) => x.variant.resultHash)).toEqual(a.candidates.map((x) => x.variant.resultHash));
    expect(c.candidates.map((x) => x.variant.resultHash)).toEqual(a.candidates.map((x) => x.variant.resultHash));
    expect((b.stats.cacheHits ?? 0)).toBeGreaterThan(0);
    const P = makeProfileView('SN');
    for (const cand of a.candidates) {
      const v = { ...cand.variant, rank: 1, flags: { exploration: false, pareto: false, niche: '', signature: '', aborted: false, fallbackUnits: 0, ...cand.variant.flags } };
      expect(checkVariant(v, ALL_INVARIANTS, P, INIT.rules)).toEqual([]);
      expect(v.decisionPath.skeletonKey).toBe(sk.key);
      expect(v.decisionPath.perSlot.length).toBe(v.floor.units.length);
    }
  }, 120_000);

  it('derive memo is bounded (LRU, review round 2) and an evicted entry is recomputed identically', async () => {
    const { BoundedMap, DERIVE_MEMO_MAX, newCaches, prepare, solveSkeleton } = await import('@/gen/pipeline');
    const m = new BoundedMap<string, number>(3);
    for (const k of ['a', 'b', 'c']) m.set(k, k.charCodeAt(0));
    expect(m.get('a')).toBe(97); // refresh 'a' ⇒ 'b' is the oldest
    m.set('d', 100);
    expect([...m.keys()]).toEqual(['c', 'a', 'd']);
    expect(newCaches().derive).toBeInstanceOf(BoundedMap);
    expect((newCaches().derive as InstanceType<typeof BoundedMap>).max).toBe(DERIVE_MEMO_MAX);
    // a tiny memo (constant eviction) gives the same results as an unbounded one
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    const prep = prepare(input, INIT, 1);
    const sk = prep.skeletons[0]!;
    const tiny = { derive: new BoundedMap<string, never>(1), library: new Map() } as unknown as ReturnType<typeof newCaches>;
    const a = solveSkeleton(prep, INIT, sk.id, tiny, never());
    const b = solveSkeleton(prep, INIT, sk.id, newCaches(), never());
    expect(a.candidates.map((x) => x.variant.resultHash)).toEqual(b.candidates.map((x) => x.variant.resultHash));
    expect(tiny.derive.size).toBeLessThanOrEqual(1);
  }, 120_000);

  it('composeFloorPlan reproduces the builder variant and guards missing data', async () => {
    const { composeFloorPlan } = await import('@/gen/pipeline');
    const v = makeVariantZ2();
    const graphs = Object.fromEntries(v.floor.units.map((u) => [u.id, u.graphs]));
    const metrics = Object.fromEntries(v.floor.units.map((u) => [u.id, u.metrics]));
    const fp = composeFloorPlan(makeDetailedFloorZ2(), graphs, metrics, v.floor.floorGraph);
    expect(fp).toEqual(v.floor);
    expect('instanceByUnit' in fp).toBe(false);
    expect(() => composeFloorPlan(makeDetailedFloorZ2(), {}, metrics, v.floor.floorGraph)).toThrow(InvariantError);
  });
});

describe.skipIf(PIPELINE_READY)('pipeline · wartet auf Module', () => {
  it.skip(NOT_READY_REASON, () => undefined);
});
