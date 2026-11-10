/**
 * A5 property test (module-contracts §4.7): random box (8–14 m × 9–14 m) × type × mode ⇒ every derivation satisfies
 * §4.7.1 (guillotine coverage, no overlap, 125 mm grid, contract intents realisable) or there is a rejection with a
 * reason. Deterministic per run (fast-check seed fixed).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BoxSide, Mode, UnitTypeKey } from '@/model';
import { BUDGETS } from '@/core';
import { deriveUnit, intentsRealisable, LIBRARY } from '@/gen/unit';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';
import { derivationProblems, makeCtx } from '../../src/gen/unit/__tests__/helpers';

const CERT = certifyLibrary(LIBRARY, makeRulesJson(), makeProfileView('SN'));
const PROFILES = new Map<string, ReturnType<typeof makeProfileView>>();
const prof = (mode: Mode) => {
  const k = mode;
  let p = PROFILES.get(k);
  if (!p) {
    p = makeProfileView('SN', mode);
    PROFILES.set(k, p);
  }
  return p;
};

describe('deriveUnit – Property', () => {
  it('Ableitung erfüllt 4.7.1 oder es gibt eine begründete Ablehnung', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 64, max: 112 }),
        fc.integer({ min: 72, max: 112 }),
        fc.constantFrom<UnitTypeKey>('1Zi', '2Zi', '3Zi', '4Zi', '5Zi'),
        fc.constantFrom<Mode>('standard', 'BF'),
        fc.constantFrom<'side' | 'back'>('side', 'back'),
        fc.boolean(),
        (w8, d8, unitType, mode, entryKind, dual) => {
          const W = w8 * 125;
          const D = d8 * 125;
          const entry: { side: BoxSide; lo: number; hi: number } =
            entryKind === 'side' ? { side: 'E', lo: Math.round((D * 0.55) / 125) * 125, hi: Math.round((D * 0.55) / 125) * 125 + 1250 } : { side: 'N', lo: 1250, hi: 2500 };
          const ctx = makeCtx({
            W,
            D,
            unitType,
            mode,
            facades: dual ? [{ side: 'S' }, { side: 'N', lo: entryKind === 'back' ? 2500 : 0, hi: W }] : [{ side: 'S' }],
            entry,
            shafts: [{ x0: W - 2500, y0: Math.round((D * 0.45) / 125) * 125, x1: W - 1875, y1: Math.round((D * 0.45) / 125) * 125 + 1000 }],
          });
          const P = prof(mode);
          const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.fast);
          if (!r.derivations.length) {
            expect(r.rejections.length).toBeGreaterThan(0);
            for (const x of r.rejections) expect(x.ruleId.length).toBeGreaterThan(0);
            return;
          }
          for (const d of r.derivations) {
            expect(derivationProblems(d, ctx)).toEqual([]);
            expect(intentsRealisable(d.rooms, d.intents, ctx, P).ok).toBe(true);
          }
        },
      ),
      { numRuns: 40, seed: 20261030 },
    );
  });
});
