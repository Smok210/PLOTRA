/**
 * „Warum?“-Sätze der Strategie-Engine (design/strategie-engine.md §9, Kritik Recht R13):
 *
 *   Strategie {Name} ({Id}): weil {gemessene Merkmale}. Zug: {Kurzform}. Abwägung: {Abweichungen | keine Abweichung}.
 *   In den Vergleichsdaten bei rund {n} Wohnungen an {m} Standorten beobachtet.
 *
 * Zählwerte nur bei nWhg ≥ 10 und nSites ≥ 3, gerundet. Keine Bilder, keine Planreferenzen, nicht die Wörter
 * „Vorbild“/„Referenz“ (die gehören allein dem Referenzmodus, RFC 014 U4). TraceStep.source.kind = 'strategy' (RFC 014).
 */
import type { SonderloesungDeviation, TraceStep } from '@/model';
import { fmtNum, trace } from '@/core';
import type { StrategyDef, StrategyRegistry } from './catalog';
import type { StrategyCandidate, StrategyPlan } from './select';

/** R13 rounding: < 100 → 5er, < 1000 → 10er, sonst 100er; de-DE Gruppierung. */
export function roundCount(n: number): string {
  const step = n < 100 ? 5 : n < 1000 ? 10 : 100;
  return fmtNum(Math.max(step, Math.round(n / step) * step), 0);
}

export function evidenceSentence(s: StrategyDef): string | null {
  const n = s.evidenz.nWhg;
  const m = s.evidenz.nSites;
  if (typeof n !== 'number' || typeof m !== 'number' || n < 10 || m < 3) return null;
  return `In den Vergleichsdaten bei rund ${roundCount(n)} Wohnungen an ${roundCount(m)} Standorten beobachtet.`;
}

function abwaegung(devs: readonly SonderloesungDeviation[], note_de?: string): string {
  const parts = devs.map((d) => `${d.begruendung_de} (${d.ruleId}, ${d.klasse === 'foerderung' ? 'Förderung' : d.klasse === 'profil' ? 'Profil' : d.klasse === 'entwurf' ? 'Entwurf' : 'Büro'})`);
  if (note_de) parts.push(note_de);
  return parts.length ? parts.join('; ') : 'keine Abweichung';
}

/** Trace step of an applied strategy (stage 'derive', code 'STRATEGIE'). */
export function strategyTrace(
  reg: StrategyRegistry, c: StrategyCandidate, opts: { realised_de: string; deviations?: readonly SonderloesungDeviation[]; note_de?: string; operators?: readonly string[] },
): TraceStep {
  const s = reg.byId.get(c.strategyId) as StrategyDef;
  const ev = evidenceSentence(s);
  const sl = (opts.deviations?.length ?? 0) > 0 || s.modus === 'sonderloesung';
  const msg =
    `Strategie ${s.name_de} (${s.id})${sl ? ' – Sonderlösung' : ''}: weil ${c.because_de || 'Vorbedingung erfüllt'}. ` +
    `Zug: ${s.kurz_de.replace(/\.$/, '')}; realisiert: ${opts.realised_de}. Abwägung: ${abwaegung(opts.deviations ?? [], opts.note_de)}.` +
    (ev ? ` ${ev}` : '');
  const t = trace('derive', 'STRATEGIE', msg, ['strategie-engine §9', s.id], {
    strategy: s.id, applicability: c.applicability, prior: c.prior, catalogue: reg.version, operators: (opts.operators ?? c.implementedOps).join(','),
  });
  t.source = {
    kind: 'strategy',
    id: s.id,
    label_de: s.name_de,
    licence: 'CC-BY-4.0',
    attribution_de: `Entwurfsstrategie aus aggregierten Datensätzen: ${reg.attribution_de}`,
  };
  return t;
}

/** „geprüft, nicht gewählt“ (§9): up to `max` rejected strategies of the plan with their reasons. */
export function rejectedTrace(plan: StrategyPlan, max = 6): TraceStep | null {
  const notApplicable = plan.rejected.filter((r) => !r.reason_de.startsWith('nur im Modus'));
  if (!notApplicable.length) return null;
  const shown = notApplicable.slice(0, max).map((r) => `${r.strategyId}: ${r.reason_de}`);
  const more = notApplicable.length > max ? ` … (+${notApplicable.length - max})` : '';
  return trace('derive', 'STRATEGIE_GEPRUEFT', `Strategien geprüft, nicht gewählt: ${shown.join('; ')}${more}`, ['strategie-engine §9'], { checked: plan.candidates.length + plan.rejected.length });
}
