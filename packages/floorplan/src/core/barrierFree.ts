/**
 * Required number of barrier-free units – ONE implementation for rules (LBO-BARRIEREFREI) and score/metrics
 * (FloorMetrics.barrierFreeUnitsRequired, shown in the UI). Review round 2: both used to count differently.
 *
 * SN § 50 SächsBO = units of one storey (if more than `trigger` units); BY Art. 48 Abs. 1 S. 2 BayBO =
 * max(units of one storey, ⌈n/3⌉) in buildings that MUST have lifts (oneThirdIfElevator; Aufzugspflicht, not a
 * voluntary lift).
 */
import type { BarrierFreeRule, GenInput } from '@/model';

/** Units per storey: unitsTotalEstimate split over the storeys (remainder to the lowest ones), else the generated floor repeated. */
export function unitsPerStoreyOf(b: Pick<GenInput['building'], 'storeys' | 'unitsTotalEstimate'>, unitsOnFloor: number): number[] {
  const storeys = Math.max(1, b.storeys);
  if (b.unitsTotalEstimate !== undefined && b.unitsTotalEstimate > 0) {
    const base = Math.floor(b.unitsTotalEstimate / storeys);
    const rest = b.unitsTotalEstimate - base * storeys;
    return Array.from({ length: storeys }, (_, i) => base + (i < rest ? 1 : 0));
  }
  return Array.from({ length: storeys }, () => unitsOnFloor);
}

/** Required barrier-free units for the profile rule (law.barrierFree), the units per storey and the lift obligation. */
export function barrierFreeCount(rule: Pick<BarrierFreeRule, 'trigger' | 'oneThirdIfElevator'> | undefined, unitsPerStorey: readonly number[], liftIsRequired: boolean): number {
  const n = unitsPerStorey.reduce((a, b) => a + b, 0);
  const trigger = /units\s*>\s*(\d+)/.exec(rule?.trigger ?? '');
  const threshold = trigger ? Number(trigger[1]) : 2;
  if (n <= threshold) return 0;
  const storey = unitsPerStorey.length ? Math.max(...unitsPerStorey) : 0;
  return rule?.oneThirdIfElevator && liftIsRequired ? Math.max(storey, Math.ceil(n / 3)) : storey;
}
