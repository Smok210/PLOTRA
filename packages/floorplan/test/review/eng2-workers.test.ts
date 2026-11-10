/** Engineering review (round 2): real worker API over MessageChannel – identical hashes for 1/2/3 workers vs generateSync,
 *  and a reused pool (warm per-worker caches) across state / seed changes. Run with REVIEW_ENG2=1. */
import { describe, expect, it } from 'vitest';
import * as Comlink from 'comlink';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const sig = (r: GenResult) => r.variants.map((v) => `${v.id}:${v.resultHash}:${v.rank}:${v.score.S}`);
const RUN = process.env.REVIEW_ENG2 === '1';

async function makeGen(workers: number) {
  const { createWorkerApi } = await import('@/worker/api');
  const { deps } = await import('@/worker/deps');
  const { createGeneratorWith } = await import('@/worker/orchestratorCore');
  const factory = () => {
    const ch = new MessageChannel();
    Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
    return ch.port2 as unknown as Worker;
  };
  return createGeneratorWith({ init: INIT, workers, workerFactory: factory }, async () => deps);
}

describe.skipIf(!RUN)('review r2: worker-count determinism', () => {
  for (const [id, st] of [['G1-Z2-25x13', 'SN'], ['G2-Z3-30x12.5', 'BY'], ['G4-L-30x32.5', 'SN'], ['G5-PH-22x22', 'BY'], ['G3-LG-40x11', 'SN']] as const) {
    it(`${id} ${st}: 1/2/3 workers ≡ generateSync`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const input = makeGenInput(id, st);
      const t0 = performance.now();
      const ref = generateSync(input, INIT);
      const tSync = Math.round(performance.now() - t0);
      const out: Record<string, unknown> = { tSync, n: ref.variants.length, aborted: ref.variants.filter((v) => v.flags.aborted).length };
      for (const w of [1, 2, 3]) {
        const g = await makeGen(w);
        try {
          const t = performance.now();
          const r = await g.generate(input).result;
          out[`t${w}`] = Math.round(performance.now() - t);
          expect(sig(r), `${w} workers`).toEqual(sig(ref));
          expect(JSON.stringify(r.variants.map((v) => v.report)), `${w} workers report`).toEqual(JSON.stringify(ref.variants.map((v) => v.report)));
        } finally {
          g.dispose();
        }
      }
      console.log('ENG2', id, st, out);
    }, 600_000);
  }

  it('reused 2-worker pool: SN → BY → seed change ≡ cold generateSync', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const a = makeGenInput('G1-Z2-25x13', 'SN');
    const b = makeGenInput('G1-Z2-25x13', 'BY');
    const c: GenInput = { ...b, seed: 7 };
    const g = await makeGen(2);
    try {
      for (const inp of [a, b, c]) {
        const r = await g.generate(inp).result;
        expect(sig(r)).toEqual(sig(generateSync(inp, INIT)));
      }
    } finally {
      g.dispose();
    }
  }, 600_000);
});
