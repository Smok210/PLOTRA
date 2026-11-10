/**
 * Strategieauswahl S8+ (design/strategie-engine.md §5; Phase E: K-04/K-12): anwendbare Strategien je Slot mit
 * dreiwertiger Anwendbarkeit, Qualitätsprior und Kombinationsregeln.
 *
 *   fit      = 1 (voll) | 0,5 (eingeschränkt) | 0
 *   prior*   = clamp(prior · fit, 0, 1)          – Qualitätserwartung (K-04/K-12; kein profil_s-Abschlag mehr,
 *                                                  Abweichungen bestraft allein β · D; kein Lift aus dem
 *                                                  situationIndex zur Laufzeit – Kritik Recht R2)
 *   pExp     = p_konform · fit                    – nur Expansionsreihenfolge (K-12)
 *
 * Modus 'standard': Strategien mit modus standard|beides (konforme Fassung); 'sonderloesungen': alle.
 * Kombination (§5.3): höchstens k Topologie-Strategien (je eine Expansion, gegenseitig exklusiv), ≤ 2 Geometrie-Vorpass,
 * alle Nachpass, ≤ 2 Programm/Vertrag; Geschoss/Parameter nicht je Slot. Stabile Sortierung (§11).
 */
import type { StrategyMode } from '@/model';
import type { StrategyDef, StrategyRegistry } from './catalog';
import { evalCondition, matchedPhrase, type Applicability, type ClauseResult } from './condition';
import { TOPOLOGY_STRATEGIES, operatorImplemented } from './operators';
import type { SlotSituation } from './situation';

export type StrategyClass = 'topologie' | 'vorpass' | 'nachpass' | 'programm' | 'geschoss' | 'parameter';

export function strategyClass(s: StrategyDef): StrategyClass {
  switch (s.operator.art) {
    case 'topologie': return 'topologie';
    case 'geometrie': case 'geometrie-vorpass': return 'vorpass';
    case 'geometrie-nachpass': case 'polish': return 'nachpass';
    case 'programm': case 'vertrag': return 'programm';
    case 'geschoss': case 'geschoss-operator': return 'geschoss';
    default: return 'parameter';
  }
}

export interface StrategyCandidate {
  strategyId: string;
  name_de: string;
  klasse: StrategyClass;
  applicability: Exclude<Applicability, 'nicht'>;
  prior: number;
  pExp: number;
  /** satisfied / near / unknown clauses with their measured values */
  matched: ClauseResult[];
  /** catalogue operators implemented in this build */
  implementedOps: string[];
  /** 'weil …' phrase of the satisfied clauses */
  because_de: string;
}

export interface StrategyPlan {
  slotId: string;
  situationHash: string;
  catalogueHash: string;
  mode: StrategyMode;
  /** applicable strategies, sorted by prior* desc, id */
  candidates: StrategyCandidate[];
  /** expansion order of the topology strategies (≤ k, implemented only) */
  expand: StrategyCandidate[];
  /** geometry pre/post passes and programme strategies chosen for the slot (implemented only) */
  passes: StrategyCandidate[];
  /** checked, not chosen – with a German reason („Front 6,80 m < 7,50 m“) */
  rejected: { strategyId: string; reason_de: string }[];
}

export interface PlanOptions { mode: StrategyMode; k?: number }

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function planStrategies(sit: SlotSituation, reg: StrategyRegistry, o: PlanOptions): StrategyPlan {
  const k = o.k ?? 2;
  const candidates: StrategyCandidate[] = [];
  const rejected: StrategyPlan['rejected'] = [];
  for (const s of reg.strategies) {
    if (o.mode === 'standard' && s.modus === 'sonderloesung') {
      rejected.push({ strategyId: s.id, reason_de: 'nur im Modus „Sonderlösungen“' });
      continue;
    }
    const r = evalCondition(s.bedingung, sit.features);
    if (r.status === 'nicht') {
      rejected.push({ strategyId: s.id, reason_de: r.reason_de ?? 'Vorbedingung nicht erfüllt' });
      continue;
    }
    const fit = r.status === 'voll' ? 1 : 0.5;
    const matched = r.clauses.filter((c) => c.status !== 'falsch');
    const because = matched.filter((c) => c.status === 'wahr').slice(0, 4).map(matchedPhrase);
    candidates.push({
      strategyId: s.id,
      name_de: s.name_de,
      klasse: strategyClass(s),
      applicability: r.status,
      prior: round3(Math.min(1, Math.max(0, s.prior * fit))),
      pExp: round3((s.p_konform ?? s.prior) * fit),
      matched,
      implementedOps: s.operator.ops.filter(operatorImplemented),
      because_de: because.join(', ') + (r.status === 'eingeschraenkt' && r.reason_de ? ` (eingeschränkt: ${r.reason_de})` : ''),
    });
  }
  const byId = (a: StrategyCandidate, b: StrategyCandidate) => (a.strategyId < b.strategyId ? -1 : a.strategyId > b.strategyId ? 1 : 0);
  candidates.sort((a, b) => b.prior - a.prior || byId(a, b));
  const expand: StrategyCandidate[] = [];
  const passes: StrategyCandidate[] = [];
  const order = [...candidates].sort((a, b) => b.pExp - a.pExp || b.prior - a.prior || byId(a, b));
  let pre = 0;
  for (const c of order) {
    const ops = reg.byId.get(c.strategyId)?.operator.ops ?? [];
    const missing = ops.filter((x) => !operatorImplemented(x));
    // expansions: strategies with a zone hint (topology, and programme moves realised by the zone search, e.g. EK04)
    if (TOPOLOGY_STRATEGIES.includes(c.strategyId)) {
      if (expand.length < k) expand.push(c);
      else rejected.push({ strategyId: c.strategyId, reason_de: `anwendbar, aber nur ${k} Topologie-Strategien je Wohnung (Prior ${String(c.prior).replace('.', ',')})` });
      continue;
    }
    // a strategy runs only when every catalogue operator of it is implemented (no half moves)
    if (missing.length || c.klasse === 'topologie' || c.klasse === 'programm') {
      rejected.push({ strategyId: c.strategyId, reason_de: `anwendbar, Operator noch nicht umgesetzt (${(missing.length ? missing : ops).join(', ')})` });
      continue;
    }
    if (c.klasse === 'vorpass') {
      if (pre < 2) {
        passes.push(c);
        pre++;
      } else rejected.push({ strategyId: c.strategyId, reason_de: 'höchstens 2 Geometrie-Vorpässe je Wohnung' });
    } else if (c.klasse === 'nachpass') passes.push(c);
    else rejected.push({ strategyId: c.strategyId, reason_de: c.klasse === 'geschoss' ? 'Geschoss-Strategie (S4/S14), nicht je Wohnung' : 'Projektparameter' });
  }
  rejected.sort((a, b) => (a.strategyId < b.strategyId ? -1 : a.strategyId > b.strategyId ? 1 : 0));
  return { slotId: sit.slotId, situationHash: sit.hash, catalogueHash: reg.hash, mode: o.mode, candidates, expand, passes, rejected };
}
