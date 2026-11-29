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

type CountRule = Pick<BarrierFreeRule, 'trigger' | 'oneThirdIfElevator'> & Partial<Pick<BarrierFreeRule, 'quota' | 'storeysIfElevatorRequired' | 'allUnitsIfElevatorRequired' | 'allUnits' | 'wheelchairUnits' | 'quotaIfElevatorRequired' | 'appliesToGK'>>;

/** Wohnungen der `k` Geschosse mit den meisten Wohnungen */
const topStoreys = (ups: readonly number[], k: number): number => [...ups].sort((a, b) => b - a).slice(0, Math.max(0, k)).reduce((a, b) => a + b, 0);

/**
 * Required barrier-free units for the profile rule (law.barrierFree), the units per storey and the lift obligation.
 * Grundform: Wohnungen eines Geschosses (SN, MBO, die meisten Länder); Quote (HE); bei Aufzugspflicht ⌈n/3⌉ (BY, HH),
 * Wohnungen von k Geschossen (TH) oder alle Wohnungen (SL) – jeweils als Maximum mit der Grundform.
 */
export function barrierFreeCount(rule: CountRule | undefined, unitsPerStorey: readonly number[], liftIsRequired: boolean, gk?: string): number {
  const n = unitsPerStorey.reduce((a, b) => a + b, 0);
  const trigger = /units\s*>\s*(\d+)/.exec(rule?.trigger ?? '');
  const threshold = trigger ? Number(trigger[1]) : 2;
  if (n <= threshold) return 0;
  if (rule?.appliesToGK && gk !== undefined && !rule.appliesToGK.includes(gk)) return 0;
  const storey = unitsPerStorey.length ? Math.max(...unitsPerStorey) : 0;
  if (rule?.allUnits) return n;
  let req = rule?.quota ? Math.min(Math.ceil(rule.quota.share * n - 1e-9), rule.quota.maxUnits ?? Infinity) : storey;
  if (liftIsRequired) {
    if (rule?.oneThirdIfElevator) req = Math.max(req, Math.ceil(n / 3));
    if (rule?.quotaIfElevatorRequired) req = Math.max(req, Math.ceil(rule.quotaIfElevatorRequired.share * n - 1e-9));
    if (rule?.storeysIfElevatorRequired) req = Math.max(req, topStoreys(unitsPerStorey, rule.storeysIfElevatorRequired));
    if (rule?.allUnitsIfElevatorRequired) req = n;
  }
  return Math.min(req, n);
}

/** Rollstuhlgerecht (R) geforderte Wohnungen (SL § 50 Abs. 1 S. 4 LBO); 0 ohne solche Regel. */
export function wheelchairCount(rule: Pick<BarrierFreeRule, 'trigger' | 'wheelchairUnits' | 'wheelchairEvery' | 'wheelchairFirstThenEvery' | 'wheelchairOnlyIfElevatorRequired'> | undefined, unitsTotal: number, liftIsRequired = true): number {
  if (rule?.wheelchairOnlyIfElevatorRequired && !liftIsRequired) return 0;
  const ft = rule?.wheelchairFirstThenEvery;
  const firstThen = ft && unitsTotal >= ft.first ? 1 + Math.floor((unitsTotal - ft.first) / ft.per) : 0;
  const steps = (rule?.wheelchairUnits ?? []).filter((s) => unitsTotal > s.above).reduce((m, s) => Math.max(m, s.count), 0);
  const trigger = /units\s*>\s*(\d+)/.exec(rule?.trigger ?? '');
  const above = Math.max(rule?.wheelchairEvery?.above ?? 0, trigger ? Number(trigger[1]) : 2);
  const every = rule?.wheelchairEvery && unitsTotal > above ? Math.floor(unitsTotal / rule.wheelchairEvery.per) : 0;
  return Math.max(steps, every, firstThen);
}

/**
 * Rollstuhlgerechte Wohnungen je Regelgeschoss, die der Generator im Modus BF mitplant (größte Slots im Modus R): die geforderte
 * Zahl, verteilt auf die Geschosse, die stufenlos erreichbar sind (mit Aufzugspflicht alle, sonst nur eines). Das Regelgeschoss
 * wiederholt sich – geplant werden also ⌈nR / Geschosse⌉ je Geschoss (eher mehr als gefordert, nie weniger).
 */
export function wheelchairPerFloor(rule: Parameters<typeof wheelchairCount>[0], unitsPerStorey: readonly number[], liftIsRequired: boolean): number {
  const n = unitsPerStorey.reduce((a, b) => a + b, 0);
  const nR = wheelchairCount(rule, n, liftIsRequired);
  if (nR <= 0) return 0;
  const storeys = liftIsRequired ? Math.max(1, unitsPerStorey.length) : 1;
  return Math.min(Math.ceil(nR / storeys), Math.max(...unitsPerStorey, 0));
}

/** Beschreibung der Rechenregel für Meldungen */
export function barrierFreeRuleText(rule: CountRule | undefined, unitsPerStorey: readonly number[], liftIsRequired: boolean): string {
  const n = unitsPerStorey.reduce((a, b) => a + b, 0);
  const storey = unitsPerStorey.length ? Math.max(...unitsPerStorey) : 0;
  if (rule?.allUnits) return `alle ${n} Wohnungen`;
  const parts = [rule?.quota ? `${Math.round(rule.quota.share * 100)} % von ${n}${rule.quota.maxUnits ? `, höchstens ${rule.quota.maxUnits}` : ''}` : `WE eines Geschosses = ${storey}`];
  if (liftIsRequired && rule?.oneThirdIfElevator) parts.push(`⌈${n}/3⌉`);
  if (liftIsRequired && rule?.quotaIfElevatorRequired) parts.push(`${Math.round(rule.quotaIfElevatorRequired.share * 100)} % von ${n}`);
  if (liftIsRequired && rule?.storeysIfElevatorRequired) parts.push(`WE von ${rule.storeysIfElevatorRequired} Geschossen = ${topStoreys(unitsPerStorey, rule.storeysIfElevatorRequired)}`);
  if (liftIsRequired && rule?.allUnitsIfElevatorRequired) return `alle ${n} Wohnungen (Aufzugspflicht)`;
  return parts.length > 1 ? `max(${parts.join(', ')})` : parts[0]!;
}
