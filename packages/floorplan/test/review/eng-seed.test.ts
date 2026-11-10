/** Engineering review (round 1): does input.seed influence the result at all? */
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: seed sensitivity', () => {
  it('G1/G2 with seeds 1..4', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    for (const id of ['G1-Z2-25x13', 'G2-Z3-30x12.5'] as const) {
      const base = makeGenInput(id, 'SN');
      const sets = [1, 2, 3, 20261030].map((seed) => {
        const r = generateSync({ ...base, seed } as GenInput, INIT);
        return r.variants.map((v) => v.resultHash).join(',');
      });
      console.log(id, 'distinct result lists:', new Set(sets).size, 'of', sets.length);
    }
    expect(true).toBe(true);
  }, 300_000);
});
