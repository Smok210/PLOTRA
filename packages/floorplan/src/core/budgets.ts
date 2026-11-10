import type { Effort, GenBudget } from '@/model';
import { InvariantError } from './errors';

/** Default budgets per effort level (module-contracts §4.2). */
export const BUDGETS: Readonly<Record<Effort, GenBudget>> = Object.freeze({
  fast: Object.freeze({
    maxSkeletons: 6, maxPartitionsPerSkeleton: 3, maxExpansionsPerContext: 5_000, maxRepairNodes: 1_024,
    maxPolishSweeps: 20, derivationsPerContext: 2, floorBeam: 4, safetyMs: 8_000,
  }),
  normal: Object.freeze({
    maxSkeletons: 12, maxPartitionsPerSkeleton: 6, maxExpansionsPerContext: 20_000, maxRepairNodes: 4_096,
    maxPolishSweeps: 60, derivationsPerContext: 3, floorBeam: 6, safetyMs: 15_000,
  }),
  thorough: Object.freeze({
    maxSkeletons: 24, maxPartitionsPerSkeleton: 8, maxExpansionsPerContext: 80_000, maxRepairNodes: 16_384,
    maxPolishSweeps: 120, derivationsPerContext: 4, floorBeam: 8, safetyMs: 60_000,
  }),
});

const BUDGET_KEYS: readonly (keyof GenBudget)[] = [
  'maxSkeletons', 'maxPartitionsPerSkeleton', 'maxExpansionsPerContext', 'maxRepairNodes',
  'maxPolishSweeps', 'derivationsPerContext', 'floorBeam', 'safetyMs',
];

/** BUDGETS[effort] with defined override fields applied. Override values must be integers ≥ 1. */
export function resolveBudget(effort: Effort, override?: Partial<GenBudget>): GenBudget {
  const base = BUDGETS[effort];
  if (!base) throw new InvariantError(`resolveBudget: unbekannter Aufwand '${String(effort)}'`);
  const out: GenBudget = { ...base };
  if (override) {
    for (const k of BUDGET_KEYS) {
      const v = override[k];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 1) throw new InvariantError(`resolveBudget: ${k} muss eine ganze Zahl ≥ 1 sein (${v})`);
      out[k] = v;
    }
  }
  return out;
}
