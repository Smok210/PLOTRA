/** Engineering review (round 2): how far does a generation overrun once the safety deadline has passed?
 *  budgetOverride.safetyMs = 1 ⇒ deadline is already over when the first job starts. Fresh process, cold caches. REVIEW_ENG2=1 */
import { describe, expect, it } from 'vitest';
import * as Comlink from 'comlink';
import type { GenInput, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const RUN = process.env.REVIEW_ENG2 === '1';

describe.skipIf(!RUN)('review r2: safety brake overrun', () => {
  it('G4 SN normal, safetyMs = 1, 1 worker (cold)', async () => {
    const { createWorkerApi } = await import('@/worker/api');
    const { deps } = await import('@/worker/deps');
    const { createGeneratorWith } = await import('@/worker/orchestratorCore');
    const factory = () => {
      const ch = new MessageChannel();
      Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
      return ch.port2 as unknown as Worker;
    };
    const g = createGeneratorWith({ init: INIT, workers: 1, workerFactory: factory }, async () => deps);
    const input: GenInput = { ...makeGenInput('G4-L-30x32.5', 'SN'), budgetOverride: { safetyMs: 1 } };
    const t = performance.now();
    const r = await g.generate(input).result;
    const ms = Math.round(performance.now() - t);
    g.dispose();
    console.log('BRAKE', JSON.stringify({ ms, variants: r.variants.length, aborted: r.variants.filter((v) => v.flags.aborted).length, skeletons: r.stats.skeletons, brakeHit: (r.stats as unknown as Record<string, unknown>).safetyBrakeHit, candidates: r.stats.candidates }));
    expect(ms).toBeGreaterThan(0);
  }, 600_000);
});
