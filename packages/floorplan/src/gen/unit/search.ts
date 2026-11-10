import type { CertifiedInstance, GenBudget, ProfileView, Rejection, SlotContext, UnitDerivation } from '@/model';
import { deriveSeed, mulberry32 } from '@/core';
import { searchDeriveWith } from './generic';

const RESTARTS = 6;

/**
 * Public contract (Phase 2, behind a feature flag in gen/pipeline): search fallback for a certified instance,
 * synthesizer 'search'. Deterministic: RNG = mulberry32(deriveSeed(ctx.seed, 'search')).
 * Simplified MVP version – see searchDeriveWith; TODO(architektur-generator §4.12 Nr. 2): SA over Polish expressions.
 */
export function searchDerive(ctx: SlotContext, inst: CertifiedInstance, P: ProfileView, budget: GenBudget): UnitDerivation | Rejection {
  return searchDeriveWith(ctx, inst, P, budget, mulberry32(deriveSeed(ctx.seed, 'search')), RESTARTS);
}
