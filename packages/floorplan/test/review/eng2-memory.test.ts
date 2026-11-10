/** Engineering review (round 2): growth of the per-worker memo (caches.derive) over repeated generations with a new
 *  seed ("Neuer Seed" in the UI) – the Map has no bound. REVIEW_ENG2=1 */
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const RUN = process.env.REVIEW_ENG2 === '1';

describe.skipIf(!RUN)('review r2: memo growth', () => {
  it('G4 SN, 4 seeds on one cache set', async () => {
    const { generateSync, newCaches } = await import('@/gen/pipeline');
    const caches = newCaches();
    const rows: { seed: number; entries: number; mb: number; heapMb: number }[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const input: GenInput = { ...makeGenInput('G4-L-30x32.5', 'SN'), seed };
      generateSync(input, INIT, { caches });
      let bytes = 0;
      for (const v of caches.derive.values()) bytes += JSON.stringify(v).length;
      globalThis.gc?.();
      rows.push({ seed, entries: caches.derive.size, mb: Math.round(bytes / 1e5) / 10, heapMb: Math.round(process.memoryUsage().heapUsed / 1e6) });
    }
    console.log('MEMO', JSON.stringify(rows));
    expect(rows[3]!.entries).toBeGreaterThan(rows[0]!.entries);
  }, 600_000);
});
