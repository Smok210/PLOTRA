/**
 * S19 – Auswahl (architektur-generator §4.18, §7.2): gate filter, dedupe, Pareto front over
 * (s_eff, s_light + s_sun, s_furn) (≤ paretoMax members always included), then MMR with λ over Jaccard similarity of
 * signature tokens and a niche quota per typology. Deterministic and independent of the candidate input order.
 *
 * RFC 014: mix preference only on near-ties (U2, option „Mix strikt einhalten“ restores the old ratio); Sonderlösungen
 * only when allowed; diversity by ORGANISATION before geometry (E3: organisation tokens, party-wall tokens at half
 * weight, novelty bonus, at least min(3, available) organisation classes); profile tags (E4) with at least one variant
 * per profile where available.
 */
import type { Candidate, FreisitzMode, Id, OrganisationClass, RulesJson, ScoreGroupId, ScoreTermId, ScoringPresetId, Typology, UnitMetrics, UnitTypeKey, Variant, VariantFlags, VariantProfileId } from '@/model';
import { VARIANT_PROFILE_IDS } from '@/model';
import { fnv1a32, roundScore } from '@/core';
import { paretoFront } from './pareto';
import { scoreVariant } from './score';
import { resolveWeights } from './weights';
import { MIX_POLICY, allowsSonderloesung, isMixStrict } from './policy';
import { organisationClassOf } from './organisation';
import { designDeviationList, deviationPenalties, deviationWeight, hasSevereDeviation, sonderloesungOf, wetOffShaftUnitIds } from './deviations';
import { SCORE_GROUP_IDS } from './groups';
export { BIG_3ZI_NET_M2, CIRC_DEVIATION_RATIO, CIRC_SEVERE_RATIO, ROOM_DEVIATION_M2, UNIT_DEVIATION_M2 } from './deviations';
import {
  NOVELTY_RULES, efficiencyThreshold, isFlaecheneffizient, isGutOrganisiert, isUngewoehnlich, novelty, profilesOf, topologyTokens,
  variantOrganisationClass,
} from './profiles';

export interface SelectOptions {
  n: number; lambda: number; exploration: boolean; paretoMax: number; nicheCap: number;
  /**
   * Unit types of the requested mix (review round 2). Variants made only of requested types are selected and ranked
   * before variants with an unrequested type (as long as they reach MIX_PREF_RATIO of the best score); the latter
   * only fill the list (e.g. a Dreispänner whose single-aspect middle unit must have ≤ 2 Zi, D-04, while the mix asks
   * for 3/4 Zi). Empty / undefined = no preference.
   */
  requestedTypes?: readonly UnitTypeKey[];
  /**
   * RFC 014 (U2): option „Mix strikt einhalten“. Undefined ⇒ read from the candidates (FloorMetrics.reportOnly,
   * score/policy). Strict ⇒ MIX_PREF_RATIO_STRICT, else MIX_PREF_RATIO (preference only on near-ties).
   */
  mixStrict?: boolean;
  /** RFC 014: Sonderlösungen allowed. Undefined ⇒ read from the candidates (absent ⇒ allowed). */
  allowSonderloesung?: boolean;
  /** RFC 017 § 11: option „Freisitz“ – 'loggia' lists a balcony (or no Freisitz) as deviation ZIEL-FREISITZ (ranking by bands). */
  freisitz?: FreisitzMode;
}

/** flags.signature tokens: the variant has only requested unit types / an unrequested one (kept for rescore). */
const MIX_REQ = 'mix:req';
const MIX_UNREQ = 'mix:unreq';

/** Requested types recovered from flags of a previous selection (rescore keeps the mix preference). */
function requestedFromFlags(vs: readonly Variant[]): UnitTypeKey[] | undefined {
  const toks = (v: Variant) => (v.flags.signature ?? '').split('|');
  if (!vs.some((v) => toks(v).includes(MIX_UNREQ))) return undefined;
  return [...new Set(vs.filter((v) => toks(v).includes(MIX_REQ)).flatMap((v) => v.floor.units.map((u) => u.unitType)))].sort();
}

/**
 * Requested-mix variants rank first only while their best score is at least this share of the overall best.
 * RFC 014 (U2): rules.json mixPolicy.default.selectPrefRatio (0,97 – near-ties only); strict 0,85 (before RFC 014).
 */
export const MIX_PREF_RATIO = MIX_POLICY.default.selectPrefRatio;
export const MIX_PREF_RATIO_STRICT = MIX_POLICY.strict.selectPrefRatio;

/** Fixer 1: the plausibility filter never cuts the list below this many variants (or n). */
export const MIN_LIST = 3;

/** Minimum MMR distance (1 − Jaccard) to every selected variant before a candidate is taken in the first round. */
export const MIN_DISTANCE = 0.02;

export const DEFAULT_SELECT: Readonly<Omit<SelectOptions, 'n' | 'exploration' | 'nicheCap'>> = { lambda: 0.35, paretoMax: 4 };

type V = Candidate['variant'];

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Seed-dependent tie-break in [0, 1): hash of (variant id, input seed). Architektur-generator §7.1: "Ein neuer Seed
 * mischt Beinahe-Gleichstände neu" – equal input and seed ⇒ identical order, another seed reshuffles near-ties.
 */
export function seedTieBreak(v: Pick<V, 'id' | 'seed'>): number {
  return fnv1a32(v.id, (Math.trunc(v.seed) >>> 0) ^ 0x9e3779b9) / 0x100000000;
}

/** Half-width of the MMR near-tie band reshuffled by the seed (score units). */
export const NEAR_TIE_EPS = 0.01;

/** Kennungen gespeicherter Muster (Büro, allgemein, Assistent – Dok. 131; host/dto visiblePatternId) */
const OWN_PATTERN_ID = /^(MU|PLOTRA|KI)-/;
/** Wohnungen eines Plans aus gespeicherten Mustern */
function ownUnits(v: V): number {
  return v.floor.units.filter((u) => OWN_PATTERN_ID.test(u.patternId)).length;
}

function rankCmp(a: V, b: V): number {
  // gleich gut: der Plan mit mehr Wohnungen aus gespeicherten Mustern zuerst (Dok. 131 §17 – ohne eigene Muster unverändert)
  return roundScore(b.score.S) - roundScore(a.score.S) || roundScore(b.score.S_geo) - roundScore(a.score.S_geo)
    || ownUnits(b) - ownUnits(a) || seedTieBreak(a) - seedTieBreak(b) || cmpStr(a.id, b.id);
}

/** Typology of a variant (floor graph, else first segment of the skeleton key). */
export function typologyOf(v: V): Typology | 'mixed' | string {
  const t = v.floor.floorGraph?.typology;
  return t ?? v.decisionPath.skeletonKey.split('|')[0] ?? '';
}

function familyOf(patternId: string): string {
  if (patternId.startsWith('GENERIC')) return 'GENERIC';
  const parts = patternId.split('-');
  const last = parts[parts.length - 1] ?? '';
  return parts.length > 1 && /^[a-z]$/.test(last) ? parts.slice(0, -1).join('-') : patternId;
}

/**
 * MMR signature tokens: typology, skeleton key parts (core position, baustein kind, behind-core rule), core
 * position/kind, per slot unit type, pattern family, access topology and living-room sector, party walls on the
 * 625 grid (architektur-generator §4.18). RFC 014 (E3): organisation class per unit and floor (`org…`), the
 * certified instance only as access topology (`topo…`, WL hash of the realised access graph) – no geometry.
 */
export function signature(c: Candidate): string[] {
  const v = c.variant;
  const f = v.floor;
  const tokens = new Set<string>();
  tokens.add(`typ:${typologyOf(v)}`);
  v.decisionPath.skeletonKey.split('|').forEach((p, i) => tokens.add(`sk${i}:${p}`));
  for (const core of [...f.cores].sort((a, b) => cmpStr(a.id, b.id))) tokens.add(`core:${core.placement.position}:${core.placement.baustein.kind}`);
  const facadeSector = new Map(f.facades.map((x) => [x.id, x.sector]));
  [...f.units].sort((a, b) => cmpStr(a.slotId, b.slotId)).forEach((u, i) => {
    tokens.add(`u${i}:${u.unitType}`);
    tokens.add(`fam${i}:${familyOf(u.patternId)}`);
    tokens.add(`topo${i}:${u.graphs?.topologyHash ?? u.instanceId}`);
    tokens.add(`org${i}:${organisationClassOf(u)}`);
    const living = u.rooms.find((r) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE');
    const sectors = (living?.facadeIds ?? []).map((id) => facadeSector.get(id)).filter((s): s is NonNullable<typeof s> => !!s).sort();
    if (sectors.length) tokens.add(`liv${i}:${sectors.join('+')}`);
  });
  const fc = variantOrganisationClass(v);
  if (fc) tokens.add(`org:${fc}`);
  for (const w of f.walls) {
    if (w.kind !== 'party') continue;
    const vertical = w.a.x === w.b.x;
    tokens.add(`pw:${vertical ? 'x' : 'y'}:${Math.round((vertical ? w.a.x : w.a.y) / 625)}`);
  }
  return [...tokens].sort();
}

/** RFC 014 (E3): party-wall tokens (wall shifts) count half in the MMR similarity. */
export const PARTY_WALL_TOKEN_WEIGHT = 0.5;
const tokenWeight = (t: string) => (t.startsWith('pw:') ? PARTY_WALL_TOKEN_WEIGHT : 1);

/** Weighted Jaccard similarity of two token sets (party-wall tokens at half weight). */
export function weightedJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  let union = 0;
  for (const x of a) {
    const w = tokenWeight(x);
    union += w;
    if (b.has(x)) inter += w;
  }
  for (const x of b) if (!a.has(x)) union += tokenWeight(x);
  return union > 0 ? inter / union : 1;
}


/**
 * Geometry signature (review round 2): identical plans reached over different skeletons/partitions (equal room
 * rects, only the floor id differs) are one variant. Rooms by type and axis rects (LOCAL), cores and circulation.
 * TODO(architektur-generator §4.18): modulo the D4 symmetries of the outline.
 */
export function geometryKey(v: V): string {
  const f = v.floor;
  const r = (q: { x0: number; y0: number; x1: number; y1: number }) => `${q.x0},${q.y0},${q.x1},${q.y1}`;
  const units = f.units.map((u) => `${u.unitType}[${u.rooms.map((x) => `${x.type}:${x.axisRects.map(r).sort().join(';')}`).sort().join('|')}]`).sort();
  const cores = f.cores.map((c) => r(c.placement.rect)).sort();
  const circ = f.circulation.map((c) => `${c.kind}:${r(c.rect)}`).sort();
  return String(fnv1a32(`${units.join('/')}#${cores.join('/')}#${circ.join('/')}`, 0x2545f491)) + `:${f.units.length}`;
}

function paretoVec(v: V): number[] {
  const t = v.score.terms;
  return [t.s_eff ?? 0, (t.s_light ?? 0) + (t.s_sun ?? 0), t.s_furn ?? 0];
}

/**
 * Phase C Fixer 2 / Phase E Fixer 1 – number of design deviations of a variant (score/deviations designDeviationList:
 * room and unit oversize, circulation share and waste, Diele ≥ Wohnen, inverted hierarchy, HWR/Abstell, windowless
 * facade use). Lexicographic rank key after the units off the shaft. Computed from room and unit-metric data only.
 */
export function designDeviations(v: V, requested: ReadonlySet<UnitTypeKey>, freisitz?: FreisitzMode): number {
  return designDeviationList(v, requested, freisitz).length;
}

/**
 * Severity of the design deviations per unit (user, 02.11.2026, G1/BY: the COUNT made 2 × 3 Zi with 147/127 m² win over
 * a Dreispänner with S 0,33 – every extra unit brings its own entries): Σ min(1, relative excess) / number of units.
 */
export function deviationLoad(v: V, requested: ReadonlySet<UnitTypeKey>, freisitz?: FreisitzMode): number {
  const n = Math.max(1, v.floor.units.length);
  return Math.round((deviationWeight(designDeviationList(v, requested, freisitz)) / n) * 1000) / 1000;
}
/** Loads within this band count as equal – then the score S decides (abwägen statt fester Rangfolge). */
export const DEVIATION_LOAD_BAND = 0.5;

/** Units whose Bad/WC is off the unit's shafts (score/deviations ZIEL-SCHACHT; the golden check wetAtShaft). */
export function wetOffShaftUnits(v: V): number {
  return wetOffShaftUnitIds(v).length;
}

/** Net areas within this step (m²) count as the same unit for twin detection (G4: 89 vs 90 m² was the same plan). */
const PLAN_AREA_STEP_M2 = 2.5;
/** Skeleton and the units' types and net areas (rounded to 2,5 m²): variants with the same key differ only in details. */
function planKey(v: V): string {
  return `${v.decisionPath.skeletonKey}|${[...v.floor.units].map((u) => `${u.unitType}:${Math.round(u.metrics.woflv / PLAN_AREA_STEP_M2)}`).sort().join(',')}`;
}

/**
 * RFC 019: S with the listed design deviations as deduction per group (deviationPenalties); idempotent – score.groups
 * stay the values of scoreVariant, S = G · Σ w_k · g_k · (1 − d_k).
 */
export function withDeviationScore(v: V): V {
  const sc = v.score;
  if (!sc.groups || !sc.groupWeights) return v;
  const d = deviationPenalties(v.sonderloesung?.deviations ?? [], v.floor.units.length);
  let sum = 0;
  for (const g of SCORE_GROUP_IDS) sum += sc.groupWeights[g] * sc.groups[g] * (1 - d[g]);
  return { ...v, score: { ...sc, deviationPenalty: d, S: roundScore(sc.G * sum) } };
}

/** Trace-Code der Kandidaten an schiefen Ecken (gen/pipeline.ts): params.skewStrict = Wohnungen mit Kette aus Nebenräumen */
export const SKEW_TRACE = 'SKEW_CHAINS';
/** Varianten ohne Kette gehen vor, wenn die beste von ihnen mindestens diesen Anteil des besten S erreicht */
const SKEW_PREF_RATIO = 0.9;

/** Selected, ranked and flagged variants (≤ n). */
export function selectVariants(cands: readonly Candidate[], o: SelectOptions): Variant[] {
  const n = Math.max(0, Math.floor(o.n));
  if (!n) return [];
  const sorted = [...cands].filter((c) => o.exploration ? c.variant.score.G > 0 : c.variant.score.G === 1).sort((a, b) => rankCmp(a.variant, b.variant));
  // RFC 014: options of the run (explicit, else carried by the candidates' metrics)
  const strict = o.mixStrict ?? sorted.some((c) => isMixStrict(c.variant.metrics));
  const allowSonder = o.allowSonderloesung ?? !sorted.some((c) => !allowsSonderloesung(c.variant.metrics));
  const seen = new Map<string, number>();
  let pool: Candidate[] = [];
  for (const c of sorted) {
    // identical geometry = identical plan (review round 2); the decision-path key alone also merged different room
    // arrangements of one partition, the geometry key alone kept twins from different skeletons
    const g = geometryKey(c.variant);
    const at = seen.get(g);
    if (at !== undefined) {
      // Dok. 131 §17: ein Zwilling mit Wohnungen aus eigenen Mustern ersetzt den gleichen Plan ohne – ein Muster, das eine
      // Wohnung genau nachbildet, zeigt sonst nie „Aus Muster“ (Winkel Whg. 2: beide S = 0,654, der erste gewann)
      if (ownUnits(c.variant) > ownUnits((pool[at] as Candidate).variant)) pool[at] = c;
      continue;
    }
    seen.set(g, pool.length);
    pool.push(c);
  }
  const req = new Set(o.requestedTypes ?? []);
  // Phase E Fixer 1: implausible variants (room/unit far above the caps, circulation share above CIRC_SEVERE_RATIO) are
  // not proposed while another exists (exploration shows them); every other design deviation makes the variant a
  // Sonderlösung with the deviations listed (U4: office/design rules weighted, deviations explicit)
  // – per typology, so that a typology the plate can only carry with deviations stays visible (flagged). A unit with
  // its Bad/WC off the shaft is no longer severe (Nutzer 03.11.2026): a listed deviation ZIEL-SCHACHT.
  // The list is never cut below MIN_LIST by this filter: then the severe ones fill it, ranked last (ord below).
  const severe = new Set(pool.filter((c) => hasSevereDeviation(c.variant)).map((c) => c.variant.id));
  if (!o.exploration) {
    const clean = new Set(pool.filter((c) => !severe.has(c.variant.id)).map((c) => String(typologyOf(c.variant))));
    const kept = pool.filter((c) => !severe.has(c.variant.id) || !clean.has(String(typologyOf(c.variant))));
    if (kept.length >= Math.min(n, MIN_LIST)) pool = kept;
  }
  pool = pool.map((c) => {
    const sl = sonderloesungOf(c.variant, req, o.freisitz);
    if (sl === c.variant.sonderloesung) return c;
    const { sonderloesung: _s, ...rest } = c.variant;
    void _s;
    return { ...c, variant: sl ? { ...rest, sonderloesung: sl } : rest };
  }).map((c) => ({ ...c, variant: withDeviationScore(c.variant) }));
  // „Sonderlösungen zulassen“ off: Sonderlösungen are not proposed while regular variants fill the list; otherwise they
  // only fill it, ranked after every regular variant (below)
  const regular = pool.filter((c) => !c.variant.sonderloesung);
  if (!allowSonder && regular.length >= n) pool = regular;
  const primary = (c: Candidate): boolean => !req.size || c.variant.floor.units.every((u) => req.has(u.unitType));
  // the preference holds while the best requested-mix variant reaches the ratio of the best score: a mix the plate
  // cannot carry (G1: 3/4 Zi only as 130–150-m² Zweispänner units) must not push oversized plans to rank 1. RFC 014
  // (U2): by default only near-ties (0,97), with „Mix strikt einhalten“ 0,85
  const ratio = strict ? MIX_PREF_RATIO_STRICT : MIX_PREF_RATIO;
  const bestS = pool.reduce((m, c) => Math.max(m, c.variant.score.S), 0);
  const bestPrimaryS = pool.filter(primary).reduce((m, c) => Math.max(m, c.variant.score.S), Number.NEGATIVE_INFINITY);
  const anyPrimary = bestPrimaryS >= ratio * bestS && bestPrimaryS > Number.NEGATIVE_INFINITY;
  // Fixer 2: among the preferred pool, the variants with the smallest design deviations first (lexicographic, like the
  // mix preference: the others only fill the list) – severity per unit, in bands of DEVIATION_LOAD_BAND: within a band
  // the score S decides (was: number of deviations). The bath off the shaft is one of the deviations (ZIEL-SCHACHT,
  // 03.11.2026; was a key of its own before the bands, 1000 per unit)
  const dev = new Map<Candidate, number>(pool.map((c) => [c, Math.floor(deviationLoad(c.variant, req, o.freisitz) / DEVIATION_LOAD_BAND)]));
  const prefPool = pool.filter((c) => !anyPrimary || primary(c));
  const bestDev = prefPool.reduce((m, c) => Math.min(m, dev.get(c) as number), Number.POSITIVE_INFINITY);
  // RFC 019 (Nutzer 04.11.2026, Bewertung in sechs Gruppen): the listed deviations lower their group (withDeviationScore),
  // so S weighs them – the fixed ladder keeps only what is not a matter of weighing: implausible plans, Sonderlösungen
  // when the option is off, and the requested mix with „Mix strikt einhalten“. The deviation band and the soft mix
  // preference no longer outrank S (they let a 123-m² 4 Zi beat a 4 × 73-m² Zweispänner, G2)
  void bestDev;
  // schiefe Ecke (gen/unit/skewJoint.ts, Koordinator 17.11.2026): Varianten mit einer Kette aus Bad/WC/Abstell quer zur
  // Lagengrenze (nur Rückdrehen der Stufe 3) nach denen ohne, solange eine ohne mindestens SKEW_PREF_RATIO des besten S erreicht
  const chainOf = (c: Candidate): number => Number(c.variant.trace.find((t) => t.code === SKEW_TRACE)?.params?.['skewStrict'] ?? 0);
  const bestFree = pool.filter((c) => chainOf(c) === 0 && c.variant.trace.some((t) => t.code === SKEW_TRACE)).reduce((m, c) => Math.max(m, c.variant.score.S), Number.NEGATIVE_INFINITY);
  const skewPref = bestFree >= SKEW_PREF_RATIO * bestS;
  const ord = (c: Candidate): number => (severe.has(c.variant.id) ? 8 : 0) + (!allowSonder && c.variant.sonderloesung ? 4 : 0) + (strict && anyPrimary && !primary(c) ? 2 : 0) + (skewPref && chainOf(c) > 0 ? 1 : 0);
  // Fixer 1: among Sonderlösungen the smaller deviation weight per unit first, in bands of DEVIATION_LOAD_BAND (02.11.2026)
  // – within a band the score S decides (a 151-m² 3 Zi with 11 deviations must not rank
  // before a plan with 3 small ones only because its S is higher)
  const devW = new Map<Candidate, number>(pool.map((c) => [c, c.variant.sonderloesung ? Math.floor(deviationWeight(c.variant.sonderloesung.deviations) / Math.max(1, c.variant.floor.units.length) / DEVIATION_LOAD_BAND) : 0]));
  // RFC 019 (04.11.2026): no deviation-weight band before S any more – the deviations already lower S (withDeviationScore);
  // with the band, a user's group weights (Investor/Architektur) could not reorder Sonderlösungen (G1-BY)
  void devW;
  const finalCmp = (a: Candidate, b: Candidate): number => ord(a) - ord(b) || rankCmp(a.variant, b.variant);
  // best rank class present (0 unless every variant is, e.g., a Sonderlösung or off the requested mix)
  const ord0 = pool.reduce((m, c) => Math.min(m, ord(c)), Number.POSITIVE_INFINITY);
  const sigs = new Map<Candidate, Set<string>>(pool.map((c) => [c, new Set(signature(c))]));
  // E3: organisation class and access-topology tokens per candidate
  const org = new Map<Candidate, { cls: OrganisationClass | undefined; topo: Set<string> }>(pool.map((c) => [c, { cls: variantOrganisationClass(c.variant), topo: topologyTokens(c.variant) }]));
  const orgOf = (c: Candidate) => org.get(c) as { cls: OrganisationClass | undefined; topo: Set<string> };
  const withinOrg = (c: Candidate) => c.variant.score.S >= NOVELTY_RULES.withinRelScore * bestS;
  const niche = (c: Candidate) => String(typologyOf(c.variant));
  // Pareto members of the preferred (requested-mix) pool first
  const front = paretoFront(pool.filter((c) => ord(c) === ord0), (c) => paretoVec(c.variant)).slice(0, Math.min(Math.max(0, o.paretoMax), n));
  const frontSet = new Set(front);
  const sel: Candidate[] = [...front];
  const cap = Math.max(1, Math.floor(o.nicheCap));
  const nicheCount = new Map<string, number>();
  for (const c of sel) nicheCount.set(niche(c), (nicheCount.get(niche(c)) ?? 0) + 1);
  // rounds: (preferred pool, distance floor) → (preferred pool) → (all, distance floor) → (all)
  const rounds: { pref: boolean; floor: boolean; twins?: boolean }[] = [{ pref: true, floor: true }, { pref: true, floor: false }, { pref: false, floor: true }, { pref: false, floor: false }, { pref: false, floor: false, twins: true }];
  // Nutzer 03.11.2026 („nicht nur eine Top-Variante, sondern die besten 5 oder 10, mit denen man weiterarbeiten kann“):
  // the same skeleton with the same units (type and area) is one plan – kitchen form or a door swing make no new
  // variant; such twins only fill the list when nothing else is left (last round)
  const planKeys = new Set(sel.map((c) => planKey(c.variant)));
  while (sel.length < n) {
    let best: Candidate | null = null;
    let bestVal = Number.NEGATIVE_INFINITY;
    for (const rd of rounds) {
      for (const c of pool) {
        if (sel.includes(c) || (nicheCount.get(niche(c)) ?? 0) >= cap) continue;
        if (!rd.twins && planKeys.has(planKey(c.variant))) continue;
        if (rd.pref && ord(c) !== ord0) continue;
        const sc = sigs.get(c) as Set<string>;
        let sim = 0;
        for (const s of sel) sim = Math.max(sim, weightedJaccard(sc, sigs.get(s) as Set<string>));
        if (rd.floor && 1 - sim < MIN_DISTANCE) continue;
        // E3: novelty of the organisation (only among plausible variants, S ≥ 0,9 · best)
        const nov = withinOrg(c) ? novelty(orgOf(c), sel.map(orgOf)) : 0;
        // near-ties (±NEAR_TIE_EPS) are reshuffled by the seed; display order stays by S (rankCmp)
        const val = roundScore(c.variant.score.S - o.lambda * sim + o.lambda * NOVELTY_RULES.lambdaOrganisation * nov + (seedTieBreak(c.variant) - 0.5) * 2 * NEAR_TIE_EPS);
        if (best === null || val > bestVal || (val === bestVal && rankCmp(c.variant, best.variant) < 0)) {
          best = c;
          bestVal = val;
        }
      }
      if (best) break;
    }
    if (!best) break;
    sel.push(best);
    planKeys.add(planKey(best.variant));
    nicheCount.set(niche(best), (nicheCount.get(niche(best)) ?? 0) + 1);
  }

  // E3/E4 coverage: at least min(minDistinctClasses, available) organisation classes and one variant per profile –
  // a missing one replaces the weakest selected variant that is not on the Pareto front and whose removal keeps the
  // coverage reached so far (candidates only from the plausible range S ≥ 0,9 · best)
  const threshold = efficiencyThreshold(pool.map((c) => c.variant));
  // s_novelty against the better-ranked members of a set (null for the best-ranked one)
  const noveltyIn = (c: Candidate, set: readonly Candidate[]): number | null => {
    const better = set.filter((x) => x !== c && finalCmp(x, c) < 0);
    return better.length ? novelty(orgOf(c), better.map(orgOf)) : null;
  };
  // class of the best-ranked member of a set other than c (undefined when c is the best-ranked one)
  const topClassIn = (c: Candidate, set: readonly Candidate[]): OrganisationClass | undefined => {
    const better = set.filter((x) => x !== c && finalCmp(x, c) < 0).sort(finalCmp)[0];
    return better ? orgOf(better).cls : undefined;
  };
  const profileOk = (c: Candidate, p: VariantProfileId, set: readonly Candidate[]): boolean =>
    p === 'flaecheneffizient' ? isFlaecheneffizient(c.variant, threshold)
      : p === 'gutOrganisiert' ? isGutOrganisiert(c.variant)
        : isUngewoehnlich(c.variant, orgOf(c).cls, topClassIn(c, set), bestS);
  type Need = { has(set: readonly Candidate[]): boolean; fits(c: Candidate, set: readonly Candidate[]): boolean };
  const needs: Need[] = [];
  const availClasses = [...new Set(pool.filter(withinOrg).map((c) => orgOf(c).cls).filter((x): x is OrganisationClass => !!x))];
  const wantClasses = Math.min(NOVELTY_RULES.minDistinctClasses, availClasses.length);
  const classCount = (set: readonly Candidate[]) => new Set(set.map((c) => orgOf(c).cls).filter(Boolean)).size;
  const classNeed: Need = {
    has: (set) => classCount(set) >= wantClasses,
    fits: (c, set) => withinOrg(c) && !set.some((x) => orgOf(x).cls === orgOf(c).cls),
  };
  needs.push(classNeed);
  // Fixer 1 (U3b): a feasible Wohnflur/Essdiele organisation (day room as distributor) is always among the proposals –
  // also below 90 % of the best score – unless it is implausible (severe) or has a law finding
  const wohnflurOk = (c: Candidate) => orgOf(c).cls === 'wohnflur' && !severe.has(c.variant.id) && !c.variant.report.hard.some((f) => f.category === 'law');
  if (pool.some(wohnflurOk)) needs.push({ has: (set) => set.some((c) => orgOf(c).cls === 'wohnflur'), fits: (c) => wohnflurOk(c) });
  for (const p of VARIANT_PROFILE_IDS) {
    needs.push({ has: (set) => set.some((c) => profileOk(c, p, set)), fits: (c, set) => profileOk(c, p, [...set, c]) && (p === 'flaecheneffizient' || withinOrg(c)) });
  }
  const done: Need[] = [];
  for (const need of needs) {
    for (let guard = 0; !need.has(sel) && guard < n; guard++) {
      const pick = pool.filter((c) => !sel.includes(c) && need.fits(c, sel)).sort((a, b) => finalCmp(a, b))[0];
      if (!pick) break;
      if (sel.length < n) {
        sel.push(pick);
        continue;
      }
      // weakest replaceable variant: not Pareto, and every satisfied need still holds without it (with the pick)
      const out = [...sel].filter((c) => !frontSet.has(c)).sort((a, b) => finalCmp(b, a)).find((c) => {
        const next = [...sel.filter((x) => x !== c), pick];
        return done.every((d) => d.has(next)) && classCount(next) >= classCount(sel) + (need === classNeed ? 1 : 0);
      });
      if (!out) break;
      sel.splice(sel.indexOf(out), 1, pick);
    }
    if (need.has(sel)) done.push(need);
  }

  return sel.sort(finalCmp).map((c, i) => {
    const v = c.variant;
    const fallbackUnits = v.floor.units.filter((u) => u.synthesizer === 'generic' || u.synthesizer === 'search').length;
    const flags: VariantFlags = {
      exploration: v.score.G < 1,
      pareto: frontSet.has(c),
      niche: niche(c),
      signature: [...(sigs.get(c) as Set<string>), ...(req.size && anyPrimary ? [primary(c) ? MIX_REQ : MIX_UNREQ] : [])].join('|'),
      aborted: v.flags?.aborted ?? false,
      fallbackUnits,
    };
    // s_novelty against the better-ranked proposals (selection only, weight 0 in S; 1 for rank 1); profiles on the
    // selected set
    const novIn = noveltyIn(c, sel);
    const nov = novIn ?? 1;
    const cls = orgOf(c).cls;
    const profiles = profilesOf(v, { threshold, cls, topCls: topClassIn(c, sel), bestS });
    const { flags: _f, ...rest } = v;
    void _f;
    return {
      ...rest,
      score: { ...v.score, terms: { ...v.score.terms, s_novelty: nov } },
      rank: i + 1,
      flags,
      profiles,
      ...(cls ? { organisationClass: cls } : {}),
    };
  });
}

/** Re-scoring of already generated variants with another preset / weights (no regeneration, main thread). */
export function rescore(
  vs: readonly Variant[], rules: RulesJson, preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>, o?: Partial<SelectOptions>,
  groupOverride?: Partial<Record<ScoreGroupId, number>>,
): Variant[] {
  const w = resolveWeights(rules, preset, override);
  const exploration = o?.exploration ?? vs.some((v) => v.flags.exploration);
  const requestedTypes = o?.requestedTypes ?? requestedFromFlags(vs);
  const cands: Candidate[] = vs.map((v) => {
    const units: Record<Id, UnitMetrics> = {};
    for (const u of v.floor.units) units[u.id] = u.metrics;
    const score = scoreVariant({ floor: v.metrics, units }, v.report, w, preset, exploration, v.score.pairTerms, groupOverride);
    const { rank: _r, flags, ...rest } = v;
    void _r;
    return { variant: { ...rest, score, flags: { aborted: flags.aborted } } };
  });
  return selectVariants(cands, {
    n: o?.n ?? vs.length,
    lambda: o?.lambda ?? DEFAULT_SELECT.lambda,
    exploration,
    paretoMax: o?.paretoMax ?? DEFAULT_SELECT.paretoMax,
    nicheCap: o?.nicheCap ?? Math.max(1, vs.length),
    ...(requestedTypes ? { requestedTypes } : {}),
    ...(o?.mixStrict !== undefined ? { mixStrict: o.mixStrict } : {}),
    ...(o?.allowSonderloesung !== undefined ? { allowSonderloesung: o.allowSonderloesung } : {}),
  });
}
