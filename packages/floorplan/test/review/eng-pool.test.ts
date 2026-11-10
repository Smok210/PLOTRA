/** Engineering review (round 1): worker pool reused across generations (as in the UI) vs the reference runner. */
import { describe, expect, it } from 'vitest';
import * as Comlink from 'comlink';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const hashes = (r: GenResult) => r.variants.map((v) => v.resultHash);

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: reused pool after effort change', () => {
  it('fast then thorough on the same generator ≡ cold generateSync(thorough)', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const { createWorkerApi } = await import('@/worker/api');
    const { deps } = await import('@/worker/deps');
    const { createGeneratorWith } = await import('@/worker/orchestratorCore');
    const a: GenInput = { ...makeGenInput('G1-Z2-25x13', 'SN'), effort: 'fast' };
    const b: GenInput = { ...a, effort: 'thorough' };
    const ref = hashes(generateSync(b, INIT));
    const factory = () => {
      const ch = new MessageChannel();
      Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
      return ch.port2 as unknown as Worker;
    };
    const g = createGeneratorWith({ init: INIT, workers: 2, workerFactory: factory }, async () => deps);
    try {
      await g.generate(a).result;
      const r = await g.generate(b).result;
      expect(hashes(r)).toEqual(ref);
    } finally {
      g.dispose();
    }
  }, 300_000);
});
