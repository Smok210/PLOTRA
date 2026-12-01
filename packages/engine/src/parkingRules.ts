// Stellplatzregeln: Satzungen der Gemeinden und Landesrecht (parkingRulesData.ts, je Regel mit Fundstelle und Prüfvermerk) und die
// Auswahl am Standort. Gerechnet wird in parkingDemand.ts.
import type { ParkingRule } from './parkingDemand.js';
import { PARKING_RULES_DATA } from './parkingRulesData.js';

/**
 * Planungswert ohne Ortsrecht: 1 Stellplatz je Wohnung. Gilt als letzter Rückfall (Standort unbekannt oder außerhalb Deutschlands)
 * und ist ausdrücklich keine Rechtsaussage.
 */
export const PLANNING_RULE: ParkingRule = {
  id: 'plan',
  scope: 'model',
  name: 'Planungswert',
  land: '',
  source: { title: 'Planungswert 1 Stellplatz je Wohnung (keine Rechtsgrundlage)' },
  obligation: false,
  tiers: [{ maxUnitArea: null, perUnit: 1 }],
  reductions: [],
  rounding: 'ceil',
  verified: false,
  note: 'Die Musterbauordnung nennt keine Zahl (§ 49 MBO, örtliche Bauvorschrift nach § 86 Abs. 1 Nr. 4).',
};

export const PARKING_RULES: readonly ParkingRule[] = [...PARKING_RULES_DATA, PLANNING_RULE];

const byId = new Map(PARKING_RULES.map((r) => [r.id, r]));
export const parkingRuleById = (id: string): ParkingRule | undefined => byId.get(id);

/**
 * Regeln am Standort in der Reihenfolge ihrer Geltung: Satzung der Gemeinde (Gemeindeschlüssel), Landesrecht, Planungswert. Die
 * erste ist der Vorschlag; die übrigen bleiben wählbar (z. B. wenn die Satzung im Gebiet eines Bebauungsplans nicht gilt).
 */
export function parkingRulesFor(ags: string | null | undefined, land: string | null | undefined): ParkingRule[] {
  const out: ParkingRule[] = [];
  if (ags) out.push(...PARKING_RULES.filter((r) => r.scope === 'municipality' && r.ags === ags));
  if (land) out.push(...PARKING_RULES.filter((r) => r.scope === 'state' && r.land === land));
  out.push(PLANNING_RULE);
  return out;
}
