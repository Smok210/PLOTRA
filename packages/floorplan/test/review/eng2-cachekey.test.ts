/** Engineering review (round 2): per-worker derive memo (caches.derive) must not leak results between profiles that
 *  differ only in keys outside CONTEXT_PARAM_KEYS (law.barrierFree.washingMachineSpace, unitEntryDoor…). REVIEW_ENG2=1 */
import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const hashes = (r: GenResult) => r.variants.map((v) => v.resultHash);
const RUN = process.env.REVIEW_ENG2 === '1';

describe.skipIf(!RUN)('review r2: derive memo key completeness', () => {
  for (const mode of ['BF', 'standard'] as const) {
    it(`mode ${mode}: warm SN caches → BY ≡ cold BY`, async () => {
      const { generateSync, newCaches, prepare } = await import('@/gen/pipeline');
      const { buildSlotContexts } = await import('@/gen/floor');
      void buildSlotContexts;
      const sn: GenInput = { ...makeGenInput('G1-Z2-25x13', 'SN'), mode };
      const by: GenInput = { ...makeGenInput('G1-Z2-25x13', 'BY'), mode };
      const caches = newCaches();
      const a = generateSync(sn, INIT, { caches });
      const warm = generateSync(by, INIT, { caches });
      const cold = generateSync(by, INIT);
      console.log('CACHEKEY', mode, { snHits: a.stats.cacheHits, warmHits: warm.stats.cacheHits, coldHits: cold.stats.cacheHits, variants: cold.variants.length });
      void prepare;
      expect(hashes(warm)).toEqual(hashes(cold));
    }, 300_000);
  }
});
