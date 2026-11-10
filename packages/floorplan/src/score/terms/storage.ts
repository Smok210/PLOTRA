import type { StorageRules } from '@/model';
import type { StorageBalanceM2 } from '@/core';
import { clamp01 } from './util';

/** Count factors when rules.json `storage` is missing (same values as rules.json 1.1.2). */
export const DEFAULT_STORAGE_FACTORS: StorageRules['countFactors'] = Object.freeze({ ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 });
/** HWR appliance footprint when rules.json `storage` is missing (2 × 0,60 × 0,60 m, rules.json 1.1.2). */
export const DEFAULT_HWR_APPLIANCE_M2 = 0.72;

/**
 * s_storage (RFC 011, D1) = min(1, counted/target) on the balance of core/storage (the same balance EV-STORAGE
 * reports, so report and score never disagree); 1 without a balance (option off) or with target 0.
 */
export function sStorage(b: Pick<StorageBalanceM2, 'countedM2' | 'targetM2'> | null | undefined): number {
  if (!b || !(b.targetM2 > 0)) return 1;
  return clamp01(b.countedM2 / b.targetM2);
}
