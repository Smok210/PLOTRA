/**
 * Access-graph templates per unit type from rules.json `unitTemplates` (Regelwerk C4).
 */
import { RulesSchemaError } from '@/core';
import type { RulesJson, UnitTemplate, UnitTypeKey } from '@/model';

/** Deep copy of the template of unit type `t` (callers may mutate it). Throws RulesSchemaError if missing. */
export function templateFor(rules: RulesJson, t: UnitTypeKey): UnitTemplate {
  const raw = (rules.unitTemplates as Partial<Record<UnitTypeKey, Omit<UnitTemplate, 'key'>>>)[t];
  if (!raw) throw new RulesSchemaError(`unitTemplates.${t}`, 'Vorlage fehlt');
  if (!raw.accessGraph || !Array.isArray(raw.accessGraph.nodes) || !Array.isArray(raw.accessGraph.edges)) {
    throw new RulesSchemaError(`unitTemplates.${t}.accessGraph`, 'Zugangsgraph unvollständig');
  }
  const copy = structuredClone(raw);
  return { key: t, ...copy };
}
