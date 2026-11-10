/** Engineering review (round 2): main-thread rescore with the SAME preset must reproduce the generated ranking
 *  (UI: clicking the active preset again must not reorder). REVIEW_ENG2=1 */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const RUN = process.env.REVIEW_ENG2 === '1';

describe.skipIf(!RUN)('review r2: rescore idempotence', () => {
  for (const [id, st] of [['G1-Z2-25x13', 'SN'], ['G2-Z3-30x12.5', 'SN'], ['G4-L-30x32.5', 'BY']] as const) {
    it(`${id} ${st}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const { rescore } = await import('@/score');
      const input = makeGenInput(id, st);
      const r = generateSync(input, INIT);
      const re = rescore(r.variants, INIT.rules, input.preset, input.weightsOverride);
      const a = r.variants.map((v) => `${v.rank}:${v.id}:${v.score.S.toFixed(6)}:${v.flags.pareto}:${v.flags.niche}:${v.flags.fallbackUnits}`);
      const b = re.map((v) => `${v.rank}:${v.id}:${v.score.S.toFixed(6)}:${v.flags.pareto}:${v.flags.niche}:${v.flags.fallbackUnits}`);
      console.log('RESCORE', id, st, JSON.stringify({ a, b }));
      expect(b).toEqual(a);
    }, 120_000);
  }
});
