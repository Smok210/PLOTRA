/**
 * S17 – rule evaluation (architektur-generator §4.16): runs the registry on the finished floor, attaches severity
 * and provenance (report.makeFinding) and builds the report. Constructively guaranteed rules are re-checked
 * (double bookkeeping against implementation errors).
 */
import { ProfileMissingError } from '@/core';
import type { Finding, ProfileView, RuleInput, RuleReport } from '@/model';
import { RULES, type RuleOutcome } from './registry';
import { buildReport, makeFinding } from './report';
import { isRuleEnabled } from './severity';

export { barrierFreeUnitsRequired } from './checks';

export function evaluateRules(ri: RuleInput, P: ProfileView): RuleReport {
  const findings: Finding[] = [];
  const seen = new Map<string, number>();
  for (const rule of RULES) {
    if (!isRuleEnabled(rule, P)) continue;
    let outcomes: RuleOutcome[];
    try {
      outcomes = rule.check(ri, P);
    } catch (e) {
      if (!(e instanceof ProfileMissingError)) throw e;
      outcomes = [{ status: 'notCheckable', message_de: `Profilwert ${e.key} fehlt – Regel nicht prüfbar.` }];
    }
    for (const o of outcomes) {
      const f = makeFinding(rule, P, o);
      const n = seen.get(f.id) ?? 0;
      seen.set(f.id, n + 1);
      if (n > 0) f.id = `${f.id}:${n}`;
      findings.push(f);
    }
  }
  return buildReport(findings, P);
}
