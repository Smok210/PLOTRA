/**
 * Whole-pipeline benchmark on the reference runner generateSync (gate M3: < 5 s with 4 workers; the single-thread
 * number here is an upper bound). Gate enforced with BKG_PERF_GATE=1.
 *
 * Cold per iteration (Phase C Fixer 2): every timed iteration first drops the module-level deriveUnit memo
 * (resetDeriveMemo – newCaches() does not cover it), so the gate measures derivations, not memo hits. Before the fix
 * the bench reported ≈ 1,1 s (G2/SN) and 0,3 s (G4/SN) warm while the cold runs took 9–11 s. The warm number is
 * reported separately (labelled „warm“, no gate).
 */
import { expect, test } from 'vitest';
import type { GoldenId, WorkerInitData } from '@/model';
import { generateSync, resetDeriveMemo } from '@/gen/pipeline';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../test/fixtures/builders';

const GATE_MS = 5000;
const PERF_GATE = process.env.BKG_PERF_GATE === '1';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const IDS: GoldenId[] = ['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22'];

for (const id of IDS) {
  test(`generateSync kalt · ${id} (SN, normal)`, async ({ bench }) => {
    const input = makeGenInput(id, 'SN');
    const r = await bench(`${id} kalt`, () => {
      resetDeriveMemo();
      generateSync(input, INIT);
    }).run({ iterations: 3, warmupIterations: 0, time: 0 });
    console.info(`[bench] generateSync ${id} kalt: ${Math.round(r.latency.mean)} ms (Gate ${GATE_MS} ms mit 4 Workern; ein Thread = obere Schranke)`);
    if (PERF_GATE) expect(r.latency.mean).toBeLessThan(GATE_MS);
  }, 900_000);

  test(`generateSync warm · ${id} (SN, normal, deriveUnit-Speicher gefüllt, ohne Gate)`, async ({ bench }) => {
    const input = makeGenInput(id, 'SN');
    resetDeriveMemo();
    generateSync(input, INIT);
    const r = await bench(`${id} warm`, () => {
      generateSync(input, INIT);
    }).run({ iterations: 3, warmupIterations: 0, time: 0 });
    console.info(`[bench] generateSync ${id} warm: ${Math.round(r.latency.mean)} ms (nur Information, kein Gate)`);
  }, 900_000);
}
