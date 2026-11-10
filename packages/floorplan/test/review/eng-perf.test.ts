/** Engineering review (round 1): main-thread cost of finalizeResult (partial selection every 250 ms) and job sizes. */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: perf', () => {
  for (const id of ['G1-Z2-25x13', 'G4-L-30x32.5', 'G2-Z3-30x12.5'] as const) {
    it(id, async () => {
      const { finalizeResult, newCaches, prepare, solveSkeleton, libraryFor } = await import('@/gen/pipeline');
      const { safetyBrake } = await import('@/core');
      const input = makeGenInput(id, 'SN');
      const caches = newCaches();
      let t = performance.now();
      const prep = prepare(input, INIT, 1);
      const tPrep = performance.now() - t;
      const lib = libraryFor(INIT, prep.profile, caches);
      const jobMs: number[] = [];
      const results = prep.skeletons.map((sk) => {
        const t0 = performance.now();
        const r = solveSkeleton(prep, INIT, sk.id, caches, safetyBrake(Number.POSITIVE_INFINITY));
        jobMs.push(Math.round(performance.now() - t0));
        return r;
      });
      t = performance.now();
      const f = finalizeResult(prep, results, lib, { token: 1, done: true });
      const tFin = performance.now() - t;
      const bytes = JSON.stringify(results).length;
      const prepBytes = JSON.stringify(prep).length;
      console.log(id, { skeletons: prep.skeletons.length, tPrep: Math.round(tPrep), jobMs, finalizeMs: Math.round(tFin), candidates: f.stats.candidates, resultBytes: bytes, prepBytes, variants: f.variants.length, variantBytes: JSON.stringify(f.variants).length });
      expect(f.variants.length).toBeGreaterThan(0);
    }, 120_000);
  }
});
