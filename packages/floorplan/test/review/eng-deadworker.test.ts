/** Engineering review (round 1): a worker that fails to start (script error) must not leave generate() pending forever. */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: dead worker', () => {
  it('generate() settles within 3 s when the worker never answers', async () => {
    const { deps } = await import('@/worker/deps');
    const { createGeneratorWith } = await import('@/worker/orchestratorCore');
    // a port with nobody listening on the other side ≈ a Worker whose module failed to load (only an 'error' event fires)
    const factory = () => {
      const ch = new MessageChannel();
      const w = ch.port2 as unknown as Worker;
      setTimeout(() => (w as unknown as EventTarget).dispatchEvent(new Event('error')), 10);
      return w;
    };
    const g = createGeneratorWith({ init: INIT, workers: 1, workerFactory: factory }, async () => deps);
    const settled = await Promise.race([
      g.generate(makeGenInput('G1-Z2-25x13', 'SN')).result.then(() => 'resolved', () => 'rejected'),
      new Promise((r) => setTimeout(() => r('pending'), 3000)),
    ]);
    g.dispose();
    expect(settled).not.toBe('pending');
  }, 10_000);
});
