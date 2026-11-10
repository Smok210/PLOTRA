/**
 * Severity policy (module-contracts §4.4, architektur-generator §6.3) – binding order of the 7 cases:
 *  1. missing param and allowsBaseFallback=false ⇒ notCheckable, severity 'info'
 *  2. s0 = min(defaultSeverity, level of each law/funding param); 'score' ⇒ info, hard_override ⇒ hard
 *  3. any law/funding param verified=false ⇒ ≤ warning, demoted = (s0 === 'hard')
 *  4. hard_override param overridden by the project WITH justification ⇒ ≤ warning
 *  5. ruleOverrides[id].severity higher ⇒ raised (raisedByUser)
 *  6. ruleOverrides[id].severity lower: statute only with deviations[id] (procedureRef from law.deviationProcedure),
 *     otherwise ignored (warning OVERRIDE_REJECTED is emitted by resolveProfile); non-statute rules: accepted
 *  7. enabled=false only for design rules (isRuleEnabled); ignored for law/funding
 *
 * Design-category params (rules.json, always verified=false / level 'score') do not take part in 2 and 3:
 * the severity of an "Entwurfsregel" comes from the registry (model.ts ParamCategory doc). The same holds for
 * funding generator parameters taken from rules.json (source 'base', e.g. funding.bandTolerance).
 */
import type { DeviationRequest, ProfileLevel, ProfileView, RuleMeta, Severity } from '@/model';

export interface SeverityDecision {
  severity: Severity; demoted: boolean; raisedByUser: boolean; notCheckable: boolean;
  deviation?: DeviationRequest & { procedureRef: string };
}

export const SEVERITY_RANK: Readonly<Record<Severity, number>> = Object.freeze({ info: 0, warning: 1, hard: 2 });

export function minSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b;
}

export function levelToSeverity(level: ProfileLevel | undefined): Severity {
  switch (level) {
    case undefined:
    case 'hard':
    case 'hard_override':
      return 'hard';
    case 'warning':
      return 'warning';
    case 'info':
    case 'score':
      return 'info';
  }
}

/** Rule is evaluated: design rules can be switched off per project, law/funding rules never. */
export function isRuleEnabled(meta: RuleMeta, P: ProfileView): boolean {
  const ro = P.data.ruleOverrides[meta.id];
  return !(ro?.enabled === false && meta.category === 'design');
}

export function effectiveSeverity(meta: RuleMeta, P: ProfileView): SeverityDecision {
  // 1. missing parameters
  const missing = meta.paramKeys.filter((k) => !P.has(k));
  if (missing.length && !meta.allowsBaseFallback) {
    return { severity: 'info', demoted: false, raisedByUser: false, notCheckable: true };
  }

  // 2. + 3. level and verification of law/funding parameters
  let s0: Severity = meta.defaultSeverity;
  let unverified = false;
  let justifiedOverride = false;
  for (const key of meta.paramKeys) {
    if (!P.has(key)) continue;
    const p = P.prov(key);
    if (p.category === 'design' || (p.category === 'funding' && p.source === 'base')) continue;
    const level = p.source === 'project' ? (p.chain[1]?.level ?? p.level) : p.level;
    s0 = minSeverity(s0, levelToSeverity(level));
    if (!p.verified) unverified = true;
    if (p.source === 'project' && level === 'hard_override' && p.note) justifiedOverride = true;
  }
  let severity = s0;
  let demoted = false;
  if (unverified && SEVERITY_RANK[severity] > SEVERITY_RANK.warning) {
    severity = 'warning';
    demoted = s0 === 'hard';
  }
  // 4. justified project override of a hard_override value
  if (justifiedOverride) severity = minSeverity(severity, 'warning');

  // 5. + 6. rule overrides
  const ro = P.data.ruleOverrides[meta.id];
  let raisedByUser = false;
  let deviation: SeverityDecision['deviation'];
  if (ro?.severity) {
    const want = ro.severity;
    if (SEVERITY_RANK[want] > SEVERITY_RANK[severity]) {
      severity = want;
      raisedByUser = true;
    } else if (SEVERITY_RANK[want] < SEVERITY_RANK[severity]) {
      if (meta.basis !== 'statute') {
        severity = want;
      } else {
        const dev = P.data.deviations[meta.id];
        if (dev && dev.justification_de.trim()) {
          severity = want;
          const procedureRef = P.has('law.deviationProcedure') ? P.prov('law.deviationProcedure').ref : 'Abweichung (Fundstelle fehlt im Profil)';
          deviation = { justification_de: dev.justification_de, procedureRef };
        }
        // else: ignored – resolveProfile has emitted OVERRIDE_REJECTED
      }
    }
  }
  const d: SeverityDecision = { severity, demoted, raisedByUser, notCheckable: false };
  if (deviation) d.deviation = deviation;
  return d;
}
