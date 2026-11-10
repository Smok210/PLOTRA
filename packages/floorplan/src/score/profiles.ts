/**
 * RFC 014 (E3/E4) – novelty of the organisation and variant profiles (rules.json `organisation.novelty`,
 * `variantProfiles`; constants mirrored here, compared with src/data/rules.json in a test):
 *
 *  s_novelty        1 if the organisation class is missing among the better-ranked proposals, else 1 − max Jaccard
 *                   of the access-topology tokens to those of the same class (selection only, weight 0 in S)
 *  flaecheneffizient top share (34 %) of the gate-free variants by 0,6·s_eff + 0,25·s_circ + 0,15·s_circ_waste, no
 *                   Sonderlösung
 *  gutOrganisiert   no Sonderlösung, s_graph ≥ 0,75, s_circ_waste ≥ 0,9, in every unit C-S2 ≥ 0,8 and C-S6 = 1
 *  ungewoehnlich    plausible (no law finding, S ≥ 0,9 · best S) and Sonderlösung, a Swiss reference unit, or an
 *                   organisation class other than rank 1 („ungewöhnlich, plausibel (Sonderlösung)“; Fixer 1)
 */
import type { Candidate, OrganisationClass, ScoreTermId, TraceStep, VariantProfileId } from '@/model';
import { floorOrganisationClass, organisationClassOf } from './organisation';

type V = Candidate['variant'];

/** rules.json `variantProfiles` (criteria). */
export const PROFILE_RULES = Object.freeze({
  flaecheneffizient: Object.freeze({ rankBy: Object.freeze({ s_eff: 0.6, s_circ: 0.25, s_circ_waste: 0.15 }) as Readonly<Partial<Record<ScoreTermId, number>>>, topShare: 0.34 }),
  gutOrganisiert: Object.freeze({ min: Object.freeze({ s_graph: 0.75, s_circ_waste: 0.9 }) as Readonly<Partial<Record<ScoreTermId, number>>>, graphParts: Object.freeze({ 'C-S2': 0.8, 'C-S6': 1.0 }) as Readonly<Record<string, number>> }),
  ungewoehnlich: Object.freeze({ minNovelty: 0.5, minRelScore: 0.9 }),
});

/** rules.json `organisation.novelty`. */
export const NOVELTY_RULES = Object.freeze({ lambdaOrganisation: 0.5, minDistinctClasses: 3, withinRelScore: 0.9 });

/** Per-unit organisation classes of a variant (slot order). */
export function unitClasses(v: V): OrganisationClass[] {
  return [...v.floor.units].sort((a, b) => (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0)).map((u) => organisationClassOf(u));
}

/** Floor organisation class (Variant.organisationClass when set by the generator). */
export function variantOrganisationClass(v: V): OrganisationClass | undefined {
  return v.organisationClass ?? floorOrganisationClass(unitClasses(v));
}

/** Access-topology tokens of a variant: unit type, organisation class and WL hash of the realised access graph per unit. */
export function topologyTokens(v: V): Set<string> {
  const out = new Set<string>();
  const us = [...v.floor.units].sort((a, b) => (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0));
  for (const u of us) out.add(`${u.unitType}:${organisationClassOf(u)}:${u.graphs?.topologyHash ?? u.instanceId}`);
  return out;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** s_novelty of `v` against `others` (see file header). 1 without others. */
export function novelty(v: { cls: OrganisationClass | undefined; topo: ReadonlySet<string> }, others: readonly { cls: OrganisationClass | undefined; topo: ReadonlySet<string> }[]): number {
  const same = others.filter((o) => o.cls === v.cls);
  if (!same.length) return 1;
  let sim = 0;
  for (const o of same) sim = Math.max(sim, jaccard(v.topo, o.topo));
  return Math.round((1 - sim) * 1e9) / 1e9;
}

/** Ranking value of the profile „flächeneffizient“. */
export function efficiencyValue(v: V): number {
  let s = 0;
  for (const [t, w] of Object.entries(PROFILE_RULES.flaecheneffizient.rankBy) as [ScoreTermId, number][]) s += w * (v.score.terms[t] ?? 0);
  return Math.round(s * 1e9) / 1e9;
}

/**
 * Cut of „flächeneffizient“ in a pool (gate-free, no Sonderlösung): a variant is a member iff its value is above the
 * value of the first variant outside the top share – ties at the border are not members (a pool of equal plans has
 * no efficient one). −∞ when the pool is not larger than the top share.
 */
export function efficiencyThreshold(pool: readonly V[]): number {
  const vals = pool.filter((v) => v.score.G === 1 && !v.sonderloesung).map(efficiencyValue).sort((a, b) => b - a);
  if (!vals.length) return Number.POSITIVE_INFINITY;
  const k = Math.max(1, Math.ceil(PROFILE_RULES.flaecheneffizient.topShare * vals.length));
  return k < vals.length ? (vals[k] as number) : Number.NEGATIVE_INFINITY;
}

export function isFlaecheneffizient(v: V, cut: number): boolean {
  return v.score.G === 1 && !v.sonderloesung && efficiencyValue(v) > cut;
}

export function isGutOrganisiert(v: V): boolean {
  if (v.sonderloesung) return false;
  const r = PROFILE_RULES.gutOrganisiert;
  for (const [t, m] of Object.entries(r.min) as [ScoreTermId, number][]) if (!((v.score.terms[t] ?? 0) >= m)) return false;
  for (const u of v.floor.units) {
    for (const [k, m] of Object.entries(r.graphParts)) {
      const x = u.metrics?.graphParts?.[k];
      if (x !== undefined && !(x >= m)) return false;
    }
  }
  return true;
}

/** Trace steps of the variant and its units that name a source (RFC 014 TraceStep.source). */
export function sourcedSteps(v: Pick<V, 'trace' | 'floor'>): TraceStep[] {
  return [...v.trace, ...v.floor.units.flatMap((u) => u.trace ?? [])].filter((t) => t.source !== undefined);
}

/** „plausibel“: no law finding and S ≥ minRelScore · best S. */
export function isPlausible(v: V, bestS: number): boolean {
  if (v.report.hard.some((f) => f.category === 'law')) return false;
  return v.score.S >= PROFILE_RULES.ungewoehnlich.minRelScore * bestS;
}

/**
 * „ungewöhnlich, plausibel (Sonderlösung)“ strictly by its definition (i18n: „Andere Organisation als die übrigen
 * Vorschläge, Sonderlösung oder Schweizer Vorbild“; Fixer 1): plausible AND (Sonderlösung OR a unit after a Swiss
 * reference OR an organisation class other than the class of the best-ranked proposal `topCls`). A variant of the
 * same class as rank 1 is not „ungewöhnlich“ by a different access-topology hash alone (s_novelty stays a selection
 * term). `topCls` undefined (no better-ranked proposal) ⇒ the organisation criterion does not apply.
 */
export function isUngewoehnlich(v: V, cls: OrganisationClass | undefined, topCls: OrganisationClass | undefined, bestS: number): boolean {
  if (!isPlausible(v, bestS)) return false;
  if (v.sonderloesung) return true;
  if (referenceUnitCount(v) > 0) return true;
  return topCls !== undefined && cls !== undefined && cls !== topCls;
}

/** Units of a variant that carry a Swiss reference source (TraceStep source kind 'reference'). */
export function referenceUnitCount(v: Pick<V, 'floor'>): number {
  return v.floor.units.filter((u) => (u.trace ?? []).some((t) => t.source?.kind === 'reference')).length;
}

/** Profiles of a variant in VARIANT_PROFILE_IDS order. */
export function profilesOf(v: V, ctx: { threshold: number; cls: OrganisationClass | undefined; topCls: OrganisationClass | undefined; bestS: number }): VariantProfileId[] {
  const out: VariantProfileId[] = [];
  if (isFlaecheneffizient(v, ctx.threshold)) out.push('flaecheneffizient');
  if (isGutOrganisiert(v)) out.push('gutOrganisiert');
  if (isUngewoehnlich(v, ctx.cls, ctx.topCls, ctx.bestS)) out.push('ungewoehnlich');
  return out;
}
