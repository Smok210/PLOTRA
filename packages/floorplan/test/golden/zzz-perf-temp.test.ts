/** TEMP profiling test (remove before commit). Times generateSync on G2-Z3-30x12.5 SN. */
process.env.PLOTRA_PROF = process.env.PLOTRA_PROF ?? '1';
import { describe, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe('TEMP perf', () => {
  it('G2 free maxSkeletons:1 and full', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const { profReport } = await import('@/gen/unit/engine/__prof');
    const base = makeGenInput('G2-Z3-30x12.5', 'SN');

    const run = (label: string, maxSkeletons: number): void => {
      const input = { ...base, budgetOverride: { ...(base.budgetOverride ?? {}), maxSkeletons } };
      resetDeriveMemo();
      const t0 = performance.now();
      const r = generateSync(input, INIT);
      const ms = performance.now() - t0;
      console.log(`[PERF] ${label}: ${ms.toFixed(0)} ms, variants=${r.variants.length}, skeletons=${r.stats.skeletons}`);
    };

    run('free maxSkeletons=1', 1);
    profReport();
  }, 600_000);
});
