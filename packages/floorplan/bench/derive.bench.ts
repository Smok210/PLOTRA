/**
 * M1 benchmark gate (module-contracts §9): deriveUnit ≤ 25 ms per unique context (25 × 13 m, effort normal).
 * Measures the builder context (3Zi dual, 10,80 × 12,30 m) and every unique canonical context of G1's first skeleton.
 * Vitest 5 benchmark API (test context `bench`); the gate is enforced with BKG_PERF_GATE=1 (reference runner).
 *
 * Uncached (Phase C Fixer 2): deriveUnit memoises its results per library (module-level memo); repeated calls on the
 * same context were memo hits of ≈ 0,1 ms and the gate always passed. Every timed call now runs after
 * resetDeriveMemo(), so the per-context number is a real derivation.
 */
import { expect, test } from 'vitest';
import type { SlotContext, WorkerInitData } from '@/model';
import { resolveBudget } from '@/core';
import { profileView, resolveProfileForInput } from '@/rules';
import { certifyLibrary } from '@/graph';
import { LIBRARY, deriveUnit, resetDeriveMemo } from '@/gen/unit';
import { analysePlate, buildSlotContexts, canonicalizeContext, enumerateSkeletons, partitionSkeleton, planShafts, precheck } from '@/gen/floor';
import { makeGenInput, makeRulesJson, makeSlotContext3Zi, makeStateProfiles } from '../test/fixtures/builders';

const GATE_MS = 25;
const PERF_GATE = process.env.BKG_PERF_GATE === '1';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const input = makeGenInput('G1-Z2-25x13', 'SN');
const P = profileView(resolveProfileForInput(INIT, input));
const budget = resolveBudget('normal');
const lib = certifyLibrary(LIBRARY, INIT.rules, P);

function g1Contexts(): SlotContext[] {
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const sk = enumerateSkeletons(plate, pre, P, input, budget).skeletons[0];
  if (!sk) return [];
  const byKey = new Map<string, SlotContext>();
  for (const part of partitionSkeleton(sk, plate, P, input.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1 }).partitions) {
    const sp = planShafts(part, sk, plate, P);
    for (const c of buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed)) if (!byKey.has(c.cacheKey)) byKey.set(c.cacheKey, canonicalizeContext(c));
  }
  return [...byKey.keys()].sort().map((k) => byKey.get(k) as SlotContext);
}

test('deriveUnit · Builder-Kontext 3Zi dual 10,80 × 12,30 m', async ({ bench }) => {
  const ctx = makeSlotContext3Zi();
  const r = await bench('deriveUnit 3Zi (ohne Speicher)', () => {
    resetDeriveMemo();
    deriveUnit(ctx, LIBRARY, lib, P, budget);
  }).run({ iterations: 20, warmupIterations: 3, time: 0 });
  console.info(`[bench] deriveUnit 3Zi ohne Speicher: ${r.latency.mean.toFixed(2)} ms (Gate ${GATE_MS} ms)`);
  if (PERF_GATE) expect(r.latency.mean).toBeLessThanOrEqual(GATE_MS);
}, 120_000);

test('deriveUnit · G1 SN, eindeutige Kontexte des ersten Skeletts', async ({ bench }) => {
  const contexts = g1Contexts();
  expect(contexts.length).toBeGreaterThan(0);
  const r = await bench(`deriveUnit × ${contexts.length} (ohne Speicher)`, () => {
    for (const c of contexts) {
      resetDeriveMemo();
      deriveUnit(c, LIBRARY, lib, P, budget);
    }
  }).run({ iterations: 5, warmupIterations: 1, time: 0 });
  const perContext = r.latency.mean / contexts.length;
  console.info(`[bench] deriveUnit G1 ohne Speicher: ${perContext.toFixed(2)} ms je Kontext (${contexts.length} Kontexte, Gate ${GATE_MS} ms)`);
  if (PERF_GATE) expect(perContext).toBeLessThanOrEqual(GATE_MS);
}, 300_000);
