/**
 * Findings and the rule report (module-contracts §4.4/§5, architektur-generator §6.2/§6.3).
 *
 * Wording: basis 'statute' = „Bauordnung“, 'funding' = „Förderung“, 'design*' = „Entwurfsregel“.
 * conformLabel („baurechtlich plausibel“):
 *  - 'keinLabel' if any statute finding fails with severity hard, or fails although it was demoted only because a
 *    parameter is unverified (a statute fail resting on verified=false values cannot be called plausible);
 *  - 'plausibelMitAbweichung' if otherwise plausible but an Abweichung was applied;
 *  - 'plausibel' otherwise.
 * unverifiedDependencies = number of law/funding verdicts (pass or fail) whose parameters are not all verified.
 */
import { cmpStr, makeId } from '@/core';
import type { Finding, FindingStatus, Id, ParamRef, ProfileView, RuleCategory, RuleMeta, RuleReport, Severity } from '@/model';
import { effectiveSeverity, minSeverity } from './severity';

export const BASIS_LABEL_DE: Readonly<Record<Finding['basis'], string>> = Object.freeze({
  statute: 'Bauordnung',
  funding: 'Förderung',
  designFact: 'Entwurfsregel',
  designInference: 'Entwurfsregel',
});

const SEVERITY_ORDER: Record<Severity, number> = { hard: 0, warning: 1, info: 2 };
const STATUS_ORDER: Record<FindingStatus, number> = { fail: 0, notCheckable: 1, pass: 2 };

export function makeFinding(meta: RuleMeta, P: ProfileView, o: {
  status: FindingStatus; message_de: string; elementIds?: Id[];
  measured?: number | string; required?: number | string; unit?: Finding['unit']; idSuffix?: string;
  severityCap?: Severity; extraProvenance?: ParamRef[];
}): Finding {
  const dec = effectiveSeverity(meta, P);
  // outcome-level cap: design rules only (RFC 011 – project options never switch law or funding rules)
  if (o.severityCap && meta.category === 'design' && !dec.raisedByUser) dec.severity = minSeverity(dec.severity, o.severityCap);
  const provenance: ParamRef[] = [...P.refs(meta.paramKeys), ...(o.extraProvenance ?? []).map((p) => ({ ...p }))];
  const elementIds = [...(o.elementIds ?? [])];
  const suffix = o.idSuffix ?? (elementIds.length ? elementIds.join('+') : 'gesamt');
  const status: FindingStatus = dec.notCheckable ? 'notCheckable' : o.status;
  const message_de = dec.notCheckable && o.status !== 'notCheckable'
    ? `Profilwert fehlt (${meta.paramKeys.filter((k) => !P.has(k)).join(', ')}) – Regel nicht prüfbar.`
    : o.message_de;
  const f: Finding = {
    id: makeId('finding', meta.id, suffix),
    ruleId: meta.id,
    title_de: meta.title_de,
    category: meta.category,
    basis: meta.basis,
    severity: dec.severity,
    defaultSeverity: meta.defaultSeverity,
    demoted: dec.demoted,
    raisedByUser: dec.raisedByUser,
    verified: provenance.every((p) => p.verified),
    status,
    scope: meta.scope,
    message_de,
    elementIds,
    provenance,
    refs: [...meta.refs],
  };
  if (dec.deviation) f.deviation = { ...dec.deviation };
  if (o.measured !== undefined) f.measured = o.measured;
  if (o.required !== undefined) f.required = o.required;
  if (o.unit !== undefined) f.unit = o.unit;
  return f;
}

/** Deterministic finding order: status (fail first), severity, category, rule id, finding id. */
export function compareFindings(a: Finding, b: Finding): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    cmpStr(a.category, b.category) ||
    cmpStr(a.ruleId, b.ruleId) ||
    cmpStr(a.id, b.id)
  );
}

/** Law/funding verdict resting on a verified=false parameter (design params are Regelwerk values, not counted). */
function restsOnUnverified(f: Finding): boolean {
  if (f.status === 'notCheckable' || f.category === 'design') return false;
  return f.provenance.some((p) => !p.verified && !p.key.startsWith('design.') && !(p.key.startsWith('funding.') && p.source === 'base'));
}

export function buildReport(findings: Finding[], P: ProfileView): RuleReport {
  const fs = [...findings].sort(compareFindings);
  const fails = fs.filter((f) => f.status === 'fail');
  const counts: RuleReport['countsByCategory'] = {
    law: { hard: 0, warning: 0, info: 0 },
    funding: { hard: 0, warning: 0, info: 0 },
    design: { hard: 0, warning: 0, info: 0 },
  };
  for (const f of fails) counts[f.category as RuleCategory][f.severity]++;

  const devMap = new Map<string, { ruleId: string; justification_de: string; procedureRef: string }>();
  for (const f of fs) if (f.deviation && !devMap.has(f.ruleId)) devMap.set(f.ruleId, { ruleId: f.ruleId, justification_de: f.deviation.justification_de, procedureRef: f.deviation.procedureRef });
  const deviations = [...devMap.values()].sort((a, b) => cmpStr(a.ruleId, b.ruleId));

  const statuteBlocked = fails.some((f) => f.basis === 'statute' && (f.severity === 'hard' || f.demoted));
  const conformLabel: RuleReport['conformLabel'] = statuteBlocked ? 'keinLabel' : deviations.length ? 'plausibelMitAbweichung' : 'plausibel';

  const projectKeys = (Object.keys(P.data.params) as (keyof typeof P.data.params)[])
    .filter((k) => P.data.params[k]?.source === 'project')
    .sort();
  const userOverrides = P.refs(projectKeys);

  return {
    hard: fails.filter((f) => f.severity === 'hard'),
    warnings: fails.filter((f) => f.severity === 'warning'),
    info: fails.filter((f) => f.severity === 'info'),
    passed: fs.filter((f) => f.status === 'pass'),
    notCheckable: fs.filter((f) => f.status === 'notCheckable'),
    unverifiedDependencies: fs.filter(restsOnUnverified).length,
    conformLabel,
    profileGaps: P.data.gaps.map((g) => ({ ...g, usedByRules: [...g.usedByRules] })),
    userOverrides,
    deviations,
    countsByCategory: counts,
  };
}

/** Short German label line for a finding (UI/CSV): "Bauordnung · Verstoß: …" – „Verstoß“ only for statute. */
export function findingHeadline_de(f: Finding): string {
  const badge = BASIS_LABEL_DE[f.basis];
  if (f.status === 'pass') return `${badge} · erfüllt: ${f.title_de}`;
  if (f.status === 'notCheckable') return `${badge} · nicht prüfbar: ${f.title_de}`;
  const word = f.severity === 'info' ? 'Hinweis' : f.basis === 'statute' ? 'Verstoß' : 'Abweichung vom Richtwert';
  return `${badge} · ${word}: ${f.title_de}`;
}
