/**
 * Andockpunkt der Strategie-Engine in der Wohnungsableitung (RFC 015, design/strategie-engine.md §6.2): je Slot
 * Situation (S6+) → Strategieplan (S8+) → Zonen-Suche mit dem Zonen-Hinweis jeder Topologie-Strategie (S9) →
 * Realisierungsprüfung, Abweichungsliste, „Warum?“-Trace. Strategien FÜGEN Kandidaten hinzu und ersetzen keine
 * (§6.2 Nr. 4). Läuft nur mit ProjectOptions.strategies ≠ 'aus'; sonst wird nichts aufgerufen.
 */
import type { CertifiedInstance, GenBudget, LibraryCertification, ProfileView, ProjectOptions, Rejection, SlotContext, SonderloesungDeviation, StrategyApplication, UnitDerivation } from '@/model';
import { makeId, rejection, trace } from '@/core';
import {
  planStrategies, realisedBy, rejectedTrace, slotSituation, strategyRegistry, strategyTrace, topologyHint, type StrategyCandidate, type StrategyRegistry,
} from '@/gen/strategy';
import { zoneDerive } from './zones';

/**
 * search budget share of one strategy expansion (§12: ≤ 40 % of the context budget; measured on G1/G5/G10 with 0,4:
 * +55–80 % run time, so 0,25 – the hint filter ends the search early once a realising layout is found)
 */
export const STRATEGY_SEARCH_SHARE = 0.25;
/** the first expansion (highest p_konform, e.g. the Wohnecke EK01 in corner units) gets this share */
export const STRATEGY_SEARCH_SHARE_FIRST = 0.4;

export interface StrategyDeriveResult {
  /** new layouts produced by the strategies' zone hints (≤ 1 per expanded strategy), best prior first */
  derivations: UnitDerivation[];
  rejections: Rejection[];
}

/** weighted deviations of a layout (RFC 014 §5.5): template-variant Sonderlösung conventions (never law) */
function deviationsOf(inst: CertifiedInstance | undefined, strategyId: string): SonderloesungDeviation[] {
  const v = inst?.variant;
  if (!v || v.status !== 'sonderloesung') return [];
  return v.deviations_de.map((t) => ({ ruleId: 'C4', klasse: 'buero' as const, measured: v.label_de, target: 'Regelwerk C4', delta: 0, sourceId: `${strategyId}/${v.id}`, begruendung_de: t }));
}

/** at most this many weighted deviations per unit in a Sonderlösung (strategie-engine §7.3) */
const MAX_DEVIATIONS = 3;

function application(c: StrategyCandidate, ops: readonly string[], realised_de: string, generated: boolean, deviations: SonderloesungDeviation[]): StrategyApplication {
  return { strategyId: c.strategyId, applicability: c.applicability, prior: c.prior, operatorsApplied: [...ops], realised_de, generated, deviations };
}

/**
 * Strategy pass of one slot context (canonical frame). `base` are the layouts found so far (patterns or fallbacks): they
 * are checked against the implemented topology strategies and get a 'STRATEGIE' trace step when they realise one
 * (mutated in place – they are fresh objects of this derivation). Returns the additional layouts of the strategies.
 */
export function strategyDerive(
  ctx: SlotContext, cert: LibraryCertification, P: ProfileView, budget: GenBudget, opts: ProjectOptions, base: readonly UnitDerivation[], reg: StrategyRegistry = strategyRegistry(),
): StrategyDeriveResult {
  if (opts.strategies === 'aus' || !reg.strategies.length) return { derivations: [], rejections: [] };
  const noWalk = P.tryGet('funding.noWalkThrough') ?? null;
  const sit = slotSituation(ctx, { funding: P.data.funding, noWalkThrough: noWalk, mode: P.mode, kitchenMode: opts.kitchenMode });
  const plan = planStrategies(sit, reg, { mode: opts.strategies, k: budget.derivationsPerContext >= 4 ? 3 : 2 });
  const all = cert.instancesByType[ctx.unitType] ?? [];
  const instById = new Map(all.map((i) => [i.id, i] as const));
  const rejections: Rejection[] = [];
  const checked = rejectedTrace(plan);
  // 1. existing layouts that already realise an implemented strategy (verification only)
  const expandIds = plan.expand.map((c) => c.strategyId);
  const realised = new Set<string>();
  for (const d of base) {
    const hits = realisedBy(expandIds, sit, ctx, d, instById.get(d.instanceId));
    for (const h of hits) {
      const c = plan.expand.find((x) => x.strategyId === h.strategyId) as StrategyCandidate;
      const devs = deviationsOf(instById.get(d.instanceId), c.strategyId);
      d.trace.push(strategyTrace(reg, c, { realised_de: h.why_de, deviations: devs }));
      realised.add(h.strategyId);
      (d.strategies ??= []).push(application(c, c.implementedOps, h.why_de, false, devs));
    }
  }
  // 2. expansions: zone search restricted to the strategy's instances, keeping only layouts that realise it
  const out: UnitDerivation[] = [];
  for (const [rank, c] of plan.expand.entries()) {
    // a strategy a pattern layout already realises needs no search of its own (run time, §12)
    if (realised.has(c.strategyId)) continue;
    const h = topologyHint(c.strategyId, sit, ctx);
    if (!h) {
      rejections.push(rejection('derive', `STRATEGIE:${c.strategyId}`, c.strategyId, `Strategie ${c.strategyId}: im Wohnungsfeld nicht formulierbar`));
      continue;
    }
    // Wohnflur needs the walk-through of a day room: excluded where the funding profile forbids it (BY WFB: muss)
    const insts = all.filter((i) => (!i.variant || h.variants) && h.instances(i) && !(noWalk === 'muss' && c.strategyId === 'ES-TB05'));
    if (!insts.length) {
      rejections.push(rejection('derive', `STRATEGIE:${c.strategyId}`, c.strategyId, `Strategie ${c.strategyId}: keine zertifizierte Instanz mit dieser Zugangsorganisation${h.variants ? ' (Vorlagenvarianten einschalten)' : ''}`));
      continue;
    }
    const sub: LibraryCertification = { ...cert, instancesByType: { ...cert.instancesByType, [ctx.unitType]: insts } };
    const useCtx: SlotContext = h.daySide && h.daySide !== ctx.daySide ? { ...ctx, daySide: h.daySide, nightSide: ctx.daySide } : ctx;
    const z = zoneDerive(useCtx, sub, P, budget, undefined, opts, undefined, rank === 0 ? STRATEGY_SEARCH_SHARE_FIRST : STRATEGY_SEARCH_SHARE, { accept: (d) => h.accept(d, instById.get(d.instanceId)).ok });
    const d = z.derivations[0];
    if (!d) {
      rejections.push(rejection('derive', `STRATEGIE:${c.strategyId}`, c.strategyId, `Strategie ${c.strategyId} im Wohnungsfeld nicht realisierbar (Zonen-Suche mit Hinweis ohne Ergebnis)`));
      continue;
    }
    const inst = instById.get(d.instanceId);
    const devs = deviationsOf(inst, c.strategyId);
    if (devs.length && opts.strategies !== 'sonderloesungen') continue; // 'standard': conforming form only
    if (devs.length > MAX_DEVIATIONS) continue;
    const r = h.accept(d, inst);
    d.id = makeId('der', ctx.cacheKey, 'STRATEGIE', c.strategyId, d.instanceId);
    d.patternId = `STRATEGIE:${c.strategyId}:${d.instanceId}`;
    d.trace = d.trace.filter((t) => t.code !== 'SEARCH_FALLBACK');
    d.trace.unshift(trace('derive', 'STRATEGIE_ZONEN', `Zonen-Suche mit Zonen-Hinweis der Strategie ${c.strategyId} (Instanz ${d.instanceId})`, ['strategie-engine §6.2'], { strategy: c.strategyId }));
    d.trace.push(strategyTrace(reg, c, { realised_de: r.why_de, deviations: devs, operators: h.ops }));
    (d.strategies ??= []).push(application(c, h.ops, r.why_de, true, devs));
    // the other implemented strategies this layout realises as well
    for (const x of realisedBy(expandIds.filter((id) => id !== c.strategyId), sit, ctx, d, inst)) {
      const cx = plan.expand.find((y) => y.strategyId === x.strategyId) as StrategyCandidate;
      (d.strategies ??= []).push(application(cx, cx.implementedOps, x.why_de, false, deviationsOf(inst, cx.strategyId)));
    }
    if (!out.some((o) => JSON.stringify(o.rooms) === JSON.stringify(d.rooms))) out.push(d);
  }
  if (checked) for (const d of [...base, ...out]) d.trace.push({ ...checked, refs: [...checked.refs], ...(checked.params ? { params: { ...checked.params } } : {}) });
  return { derivations: out, rejections };
}
