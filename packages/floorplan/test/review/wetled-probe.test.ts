/** Phase C probe (WETLED_PROBE=1): wet-led re-derivation of the G5 all-4-Zi partition (shaft follows the bath). */
import { describe, expect, it } from 'vitest';
import type { DeriveResult, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!process.env.WETLED_PROBE)('wet-led probe', () => {
  it('G5 4Zi', async () => {
    const { prepare, newCaches, libraryFor } = await import('@/gen/pipeline');
    const { partitionSkeleton, planShafts, planShaftsAtWet, buildSlotContexts, canonicalizeContext } = await import('@/gen/floor');
    const { deriveUnit, LIBRARY, zoneDerive } = await import('@/gen/unit');
    const { assembleFloor } = await import('@/gen/assemble');
    const { resolveProjectOptions } = await import('@/core');
    const { profileView } = await import('@/rules');
    const input = makeGenInput('G5-PH-22x22', 'SN');
    const prep = prepare(input, INIT, 0);
    const P = profileView(prep.profile);
    const opts = resolveProjectOptions(input.options);
    const lib = libraryFor(INIT, prep.profile, newCaches(), opts);
    const sk = prep.skeletons[0]!;
    const part = partitionSkeleton(sk, prep.plate, P, input.mix, { K: 6, pass: 1 }).partitions[0]!;
    console.log('PART', part.slots.map((s) => s.unitType).join(','));
    const sp = planShafts(part, sk, prep.plate, P);
    const derive = (plan: typeof sp) => buildSlotContexts(part, sk, plan, prep.plate, P.track('slotContext'), input.seed).map((c) => ({ ctx: c, result: deriveUnit(canonicalizeContext(c), LIBRARY, lib, P, prep.budget, opts) as DeriveResult }));
    const d0 = derive(sp);
    console.log('DEFAULT', d0.map((d) => d.result.derivations.length).join(','));
    const asm = assembleFloor(sk, part, sp, prep.plate, d0, P, prep.budget);
    console.log('ASM', asm.length);
    if (!asm[0]) return;
    const spW = planShaftsAtWet(part, sk, sp, asm[0].placed);
    console.log('WETPLAN', spW ? spW.shafts.map((s) => `${s.kind}:${JSON.stringify(s.rect)}`).join(' ') : 'null');
    if (!spW) return;
    for (const c of buildSlotContexts(part, sk, spW, prep.plate, P.track('slotContext'), input.seed)) {
      const fails = new Map<string, number>();
      const z = zoneDerive(canonicalizeContext(c), lib, P, prep.budget, fails, opts);
      console.log('W', c.slotId, z.derivations.length, z.derivations.map((d) => `${d.costTerms['wetNotAtShaft'] ? 'OFF' : 'AT'} ${d.cost}`).join(' '), [...fails].filter(([k]) => !k.startsWith('EX|')).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}×${n}`).join(' ; '));
    }
    expect(true).toBe(true);
  }, 600_000);
});
