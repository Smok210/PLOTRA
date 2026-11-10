/** Engineering review (round 1): size breakdown of one candidate as sent from worker to main thread. */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

const RUN_ENG = process.env.REVIEW_ENG === '1';
describe.skipIf(!RUN_ENG)('review: candidate size', () => {
  it('G1', async () => {
    const { newCaches, prepare, solveSkeleton } = await import('@/gen/pipeline');
    const { safetyBrake } = await import('@/core');
    const prep = prepare(makeGenInput('G1-Z2-25x13', 'SN'), INIT, 1);
    const r = solveSkeleton(prep, INIT, prep.skeletons[0]!.id, newCaches(), safetyBrake(Number.POSITIVE_INFINITY));
    const v = r.candidates[0]!.variant;
    const sz = (x: unknown) => JSON.stringify(x).length;
    const units = v.floor.units.map((u) => ({ total: sz(u), graphs: sz(u.graphs), trace: sz((u as unknown as { trace?: unknown }).trace ?? null), furniture: sz((u as unknown as { furniture?: unknown }).furniture ?? null) }));
    console.log('SIZE', { candidates: r.candidates.length, variant: sz(v), floor: sz(v.floor), report: sz(v.report), trace: sz(v.trace), floorGraph: sz(v.floor.floorGraph), units });
    expect(true).toBe(true);
  }, 60_000);
});
