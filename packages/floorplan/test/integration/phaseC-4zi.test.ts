/**
 * Phase C (SLOTS+4Zi+PERF): 4-Zi units in the G5 corner slot (10,65 × 10,65 m, core notch, entry and shaft on the
 * party side). The zone search tries the night band at the front (`swap`), a Flur-only corridor band, split service
 * plans and Diele/Flur splits from the door needs; a 4-Zi layout is only returned with the bath or the WC at a shaft
 * of the slot (no dead shaft, golden wetAtShaft), otherwise the slot gets a ZONES-SLOT summary.
 */
import { describe, expect, it } from 'vitest';
import type { UnitTypeKey, WorkerInitData } from '@/model';
import { resolveProjectOptions } from '@/core';
import { profileView } from '@/rules';
import { buildSlotContexts, canonicalizeContext, partitionSkeleton, planShafts } from '@/gen/floor';
import { zoneDerive } from '@/gen/unit';
import { libraryFor, newCaches, prepare } from '@/gen/pipeline';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

function cornerContext(type: UnitTypeKey) {
  const input = makeGenInput('G5-PH-22x22', 'SN');
  const prep = prepare(input, INIT, 0);
  const P = profileView(prep.profile);
  const opts = resolveProjectOptions(input.options);
  const lib = libraryFor(INIT, prep.profile, newCaches(), opts);
  const sk = prep.skeletons[0]!;
  const part = partitionSkeleton(sk, prep.plate, P, input.mix, { K: 6, pass: 1 }).partitions[0]!;
  const forced = { ...part, slots: part.slots.map((s, i) => (i === 0 ? { ...s, unitType: type } : s)) };
  const sp = planShafts(forced, sk, prep.plate, P);
  const ctx = buildSlotContexts(forced, sk, sp, prep.plate, P.track('slotContext'), input.seed).find((c) => c.slotId === forced.slots[0]!.id)!;
  return { ctx: canonicalizeContext(ctx), lib, P, budget: prep.budget, opts };
}

describe('Phase C: 4 Zi in the G5 corner slot', () => {
  it('a 4-Zi layout never carries a dead shaft: bath or WC at the shaft, otherwise a slot summary with the reasons', () => {
    const { ctx, lib, P, budget, opts } = cornerContext('4Zi');
    const z = zoneDerive(ctx, lib, P, budget, undefined, opts);
    for (const d of z.derivations) {
      const types = d.rooms.map((r) => r.type);
      expect(types.filter((t) => t === 'ZIMMER' || t === 'SCHLAFEN')).toHaveLength(3);
      expect(types).toContain('FLUR');
      // bath off the shaft only with the WC at it (cost 1,5 instead of 3)
      if (d.costTerms['wetNotAtShaft'] !== undefined) expect(d.costTerms['wetNotAtShaft']).toBeLessThan(3);
    }
    if (!z.derivations.length) {
      const r = z.rejections.find((x) => x.ruleId === 'ZONES-SLOT');
      expect(r?.message_de).toMatch(/Zonen-Suche 4Zi ohne Grundriss im Feld .* Hauptgründe/);
    }
    // deterministic
    const z2 = zoneDerive(ctx, lib, P, budget, undefined, opts);
    expect(z2.derivations.map((x) => x.id)).toEqual(z.derivations.map((x) => x.id));
    expect(z2.rejections).toEqual(z.rejections);
  });

  it('caps are preferences with priority: a returned set never mixes layouts within and above the caps', () => {
    for (const t of ['3Zi', '4Zi'] as const) {
      const { ctx, lib, P, budget, opts } = cornerContext(t);
      const z = zoneDerive(ctx, lib, P, budget, undefined, opts);
      const over = z.derivations.map((d) => d.costTerms['capOver'] !== undefined);
      expect(new Set(over).size).toBeLessThanOrEqual(1);
    }
  });

  it('a slot without layout reports one summary per slot with the dominant reasons (ZONES-SLOT)', () => {
    const { ctx, lib, P, budget, opts } = cornerContext('5Zi');
    const z = zoneDerive(ctx, lib, P, budget, undefined, opts);
    if (z.derivations.length) return; // a 5-Zi layout in the corner would be fine as well
    const r = z.rejections.find((x) => x.ruleId === 'ZONES-SLOT');
    expect(r?.message_de).toMatch(/Zonen-Suche 5Zi ohne Grundriss im Feld/);
    expect(r?.message_de).toMatch(/Hauptgründe/);
  });
});
