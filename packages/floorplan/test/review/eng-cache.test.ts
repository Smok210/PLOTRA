/** Engineering review (round 1): warm derive caches must not change results when seed or effort change. */
import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const hashes = (r: GenResult) => r.variants.map((v) => v.resultHash);

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: warm cache vs cold run', () => {
  it('different seed after warm-up', async () => {
    const { generateSync, newCaches } = await import('@/gen/pipeline');
    const a = makeGenInput('G1-Z2-25x13', 'SN');
    const b: GenInput = { ...a, seed: 4711 };
    const caches = newCaches();
    generateSync(a, INIT, { caches });
    const warm = generateSync(b, INIT, { caches });
    const cold = generateSync(b, INIT);
    expect(hashes(warm)).toEqual(hashes(cold));
  }, 120_000);

  it('different effort after warm-up', async () => {
    const { generateSync, newCaches } = await import('@/gen/pipeline');
    const a: GenInput = { ...makeGenInput('G1-Z2-25x13', 'SN'), effort: 'fast' };
    const b: GenInput = { ...a, effort: 'thorough' };
    const caches = newCaches();
    generateSync(a, INIT, { caches });
    const warm = generateSync(b, INIT, { caches });
    const cold = generateSync(b, INIT);
    expect(hashes(warm)).toEqual(hashes(cold));
  }, 300_000);
});
