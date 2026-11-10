/**
 * Rule registry (module-contracts §4.4/§5): catalogue metadata (catalog.ts) + check functions (checks/).
 */
import type { ProfileView, RuleId, RuleInput, RuleMeta } from '@/model';
import { RULE_METAS, findRuleMeta } from './catalog';
import { CHECKS, type RuleOutcome } from './checks';

export type { RuleOutcome } from './checks';

export interface RuleDef extends RuleMeta { check(ri: RuleInput, P: ProfileView): RuleOutcome[] }

function build(): readonly RuleDef[] {
  return Object.freeze(RULE_METAS.map((meta): RuleDef => {
    const check = CHECKS[meta.id];
    if (!check) throw new Error(`Regelregister: keine Prüfung für ${meta.id}`);
    return Object.freeze({ ...meta, paramKeys: [...meta.paramKeys], refs: [...meta.refs], check });
  }));
}

/** Catalogue §5, sorted by id. */
export const RULES: readonly RuleDef[] = build();

/** Metadata of a rule (aliases such as 'A-05' → 'D-04' resolved). Throws for unknown ids. */
export function ruleMeta(id: RuleId): RuleMeta {
  const m = findRuleMeta(id);
  if (!m) throw new RangeError(`Unbekannte Regel-Id: ${id}`);
  return m;
}
