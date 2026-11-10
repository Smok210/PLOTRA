/** Engineering review (round 2): run time of larger-but-plausible outlines (normal / thorough effort) vs safetyMs. REVIEW_ENG2=1 */
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const RUN = process.env.REVIEW_ENG2 === '1';
const rect = (w: number, h: number) => ({ outer: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] });

describe.skipIf(!RUN)('review r2: scale', () => {
  const cases: [string, Partial<GenInput>][] = [
    ['Riegel 60x13', { outline: rect(60000, 13000) as GenInput['outline'] }],
    ['Riegel 48x14 thorough', { outline: rect(48000, 14000) as GenInput['outline'], effort: 'thorough' }],
    ['Riegel 36x16', { outline: rect(36000, 16000) as GenInput['outline'] }],
  ];
  for (const [name, patch] of cases) {
    it(name, async () => {
      const { generateSync, prepare, solveSkeleton, newCaches } = await import('@/gen/pipeline');
      const { safetyBrake } = await import('@/core');
      const input: GenInput = { ...makeGenInput('G1-Z2-25x13', 'SN'), facadeTags: [], ...patch };
      const prep = prepare(input, INIT, 1);
      const caches = newCaches();
      const jobMs: number[] = [];
      for (const sk of prep.skeletons) {
        const t = performance.now();
        solveSkeleton(prep, INIT, sk.id, caches, safetyBrake(Number.POSITIVE_INFINITY));
        jobMs.push(Math.round(performance.now() - t));
      }
      const t0 = performance.now();
      const r = generateSync(input, INIT);
      const ms = Math.round(performance.now() - t0);
      console.log('SCALE', name, JSON.stringify({ ok: prep.precheck.ok, skeletons: prep.skeletons.length, jobMs, maxJob: Math.max(0, ...jobMs), sumJobs: jobMs.reduce((a, b) => a + b, 0), safetyMs: prep.budget.safetyMs, syncMs: ms, variants: r.variants.length }));
      expect(true).toBe(true);
    }, 600_000);
  }
});
