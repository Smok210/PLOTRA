/**
 * S18 – Score (architektur-generator §4.17, Regelwerk E1/E2; RFC 019 since 04.11.2026):
 *   G     = no hard findings ? 1 : (exploration ? Π_v (1 − 0,15) = 0,85^v : 0)
 *   S     = G · Σ_k w_k · g_k   six groups (groups.ts): wirtschaft 0,25 · verkehr 0,20 · licht 0,20 · nutzung 0,15 ·
 *                               technik 0,10 · programm 0,10. The former factors live in their groups: E (access cost)
 *                               as s_erschl in wirtschaft; B (band, "Gefördert DE": s_band²), Z (unit size vs band,
 *                               RFC 008 – not the room-size term s_size of RFC 010) and M (mix) in programm; the design
 *                               deductions Q (DESIGN_PENALTY) in verkehr, nutzung and technik (groupPenalties)
 *   S_geo = Π max(s_i, 0,05)^{w_i}               (tie-break; exp/log rounded to 1e-9 – V8 in Node and Chromium
 *                                                 share the libm port, golden hashes are checked in both)
 * Floor terms are the WoFlV-weighted means of the unit terms; s_eff comes from the floor efficiency.
 * Pair terms: s_shaft gets +0,05·sharedShaft (shafts shared across the party wall, EV-17); the acoustic pair terms
 * are already contained geometrically in the unit s_acoustic (no double counting).
 */
import type { FloorMetrics, Id, PairTermId, RuleReport, ScoreBreakdown, ScoreGroupId, ScoreTermId, ScoringPresetId, UnitMetrics, Weights } from '@/model';
import { roundScore } from '@/core';
import { clamp01, sEff, wmean } from './terms';
import { PRESET_BAND, SCORE_TERM_IDS } from './weights';
import { GALLERY_ATTITUDE_SHIFT, HAS_GALLERY, MIX_POLICY, OPT_GALLERY_ATTITUDE, isMixStrict } from './policy';
import { ERSCHL_COST_KEY, sErschliessung } from './erschliessung';
import {
  BF_RULE_IDS, FASSADE_KEY, FLUCHT_PER_UNIT, GROUP_PENALTY_SCALE, MATRIX_PARTS, PROGRAMM_MIX_STRICT, RULE_GROUP, SCORE_GROUP_IDS, TRAGWERK_KEY, groupWeights, sFassade,
  sTragwerk,
} from './groups';
import { M } from './matrix';

/** Per-violation factor of the exploration gate (Regelwerk E1). */
export const EXPLORATION_FACTOR = 0.85;
/** Floor of a term in S_geo (Regelwerk E2). */
export const GEO_FLOOR = 0.05;

/** Deviation above the band that is still free of the size factor (= funding.bandTolerance default 0,15). */
export const SIZE_FREE_DEVIATION = 0.15;
/** Deviation beyond SIZE_FREE_DEVIATION at which u_size (factor Z) reaches 0. */
export const SIZE_ZERO_EXCESS = 0.25;

/**
 * Unit size factor Z of a unit (review round 1, RFC 008; not the room-size term s_size of RFC 010): 1 inside band + 15 %, linear to 0 at band + 40 % (e.g. a 3Zi of 117 m² against a 75-m² cap).
 * Only the excess ABOVE the band counts (UnitMetrics.band.deviation is signed; below-band units are handled by s_band).
 */
export function sUnitSize(u: UnitMetrics): number {
  const dev = u.band.deviation; // signed (metrics.ts): > 0 above the band
  if (!(dev > 0)) return 1;
  return clamp01(1 - Math.max(0, dev - SIZE_FREE_DEVIATION) / SIZE_ZERO_EXCESS);
}

/**
 * Mix factor M = 1 − w·(1 − mixPct/100) (review round 2): the requested unit mix enters the score as an explicit term
 * (FloorMetrics.mixPct = 100·(1 − ½Σ|share − target|)); before it acted only through the band factor.
 * RFC 014 (U2, Grundrissqualität vor Mix): w = rules.json mixPolicy.default.scoreMixWeight (0,05); with the option
 * „Mix strikt einhalten“ w = mixPolicy.strict.scoreMixWeight (0,15, the weight before RFC 014 = MIX_WEIGHT_STRICT).
 */
export const MIX_WEIGHT = MIX_POLICY.default.scoreMixWeight;
export const MIX_WEIGHT_STRICT = MIX_POLICY.strict.scoreMixWeight;

export function mixFactor(mixPct: number, weight: number = MIX_WEIGHT): number {
  return clamp01(1 - weight * (1 - clamp01(mixPct / 100)));
}

/**
 * Design-quality factor Q (review round 2): failed design warnings that mark plans users would reject – surplus area
 * dumped into one room, hose-like rooms, no arrival area at the door, doors off 0,6-m strips, wet rooms away from
 * their shaft, living rooms without sofa/TV wall – cost per unit (penalty sum / number of units, capped).
 * Only findings that are still failing warnings or hard findings count (a rule switched off or lowered to 'info'
 * by the project does not penalise). [ANNAHME BKG-H, Kalibrierung M4]
 */
export const DESIGN_PENALTY: Readonly<Record<string, number>> = Object.freeze({
  // EV-17 (bath not at the own shaft) as heavy as B2-MAXAREA since integration round 1: the office accepted "Bad am
  // Schacht ≥ 65 %" as a target (D5); at 0,06 a shorter Diele elsewhere outranked a whole floor of baths at the shaft
  // Fixer round 1: EV-04 (a door only reachable through a passage < 0,90 m) 0,1 → 0,2 – a G5/BY variant with the
  // passage pinched to 0,275 m by a shaft in the Diele still ranked first; EV-17 0,12 → 0,25 – since a bath only counts
  // as "am Schacht" when the shaft is seated in it (core.shaftSeated), the floors with every bath at a real shaft
  // must outrank the ones without (D5 ≥ 65 %)
  'B2-MAXAREA': 0.12, 'B2-ASPECT': 0.06, 'EV-18': 0.1, 'EV-04': 0.2, 'EV-17': 0.25, 'B-05': 0.06,
  // RFC 011 (D1, D4): storage below 80 % of the target / no 1 m² inside, HWR without appliance space or far from the
  // shaft, kitchen bay not separable, closed kitchen without daylight. Small, because s_storage and the kitchen checks
  // in s_furn already grade them continuously. [ANNAHME BKG-H]
  // Fixer round 2 (D1): EV-STORAGE 0,03 → 0,08 – variants that meet the storage target with a separate room must win
  'EV-STORAGE': 0.08, 'EV-HWR': 0.03,
  // integration round 2: with kitchenMode 'geschlossen' (D4, chosen by the user) a unit with an open kitchen weighs
  // like a bath off its shaft – at 0,04 a floor of Wohnküchen outranked one with closed kitchens (G1/SN)
  // Fixer round 2 (D4: a Wohnküche is always a separable zone, also in 'auto'): EV-KUECHE-ZONE 0,04 → 0,12 – a floor of
  // merged Wohnküchen without a separable bay ranked first in G1–G5
  'EV-KUECHE-GESCHLOSSEN': 0.12, 'EV-KUECHE-ZONE': 0.12,
  // Wandfluchten (Nutzer 03.11.2026): per near miss at a party wall (FLUCHT_K below, at most FLUCHT_MAX per unit)
  'EV-FLUCHT': 0.06,
  // Regelwerk Umweltfaktoren (14.11.2026): Schlafraum am Lärm trotz ruhiger Fassade der Wohnung (UMW-L1), Freisitz am
  // Lärm trotz ruhigerer Fassade (UMW-L3), Familienwohnung nur nach Norden (UMW-B3) – Abzug in der Gruppe Licht/Ruhe.
  // Nur wo das Geschoss eine laute und eine ruhige Fassade hat (Lärmdaten/Blockrand); ohne Lärmunterschied keine Prüfung
  'UMW-L1': 0.2, 'UMW-L3': 0.04, 'UMW-B3': 0.1,
  // Sonnenrechnung (Dok. 49, Paket U2): Wohnung ohne Aufenthaltsraum mit 1,5 h am 21.3. (ersetzt UMW-B3 mit Werten der Rechnung)
  'UMW-B6': 0.1,
});
/** EV-FLUCHT: penalty per near-miss wall end, counted up to FLUCHT_MAX per unit. [ANNAHME BKG-H] */
export const FLUCHT_K = 0.06;
export const FLUCHT_MAX = 3;
/**
 * Cap of the design penalty per unit average. 0,4 → 0,6 in Fixer round 1: with the new D1/D4 checks and EV-04 0,2 the
 * oversized units of G5 reached the cap with and without the bath at the shaft (EV-17), so Q no longer separated them
 * and a floor of baths off the shaft ranked first. [ANNAHME BKG-H]
 */
export const DESIGN_PENALTY_MAX = 0.6;
/**
 * Fixer round 2: B2-MAXAREA additionally costs in proportion to the excess of EVERY oversized room (measured / cap − 1,
 * at most 2 per room): a 43-m² Schlafen (cap 18 m²) or a 31-m² Diele (cap 12 m²) weighed like a room 5 % over its cap,
 * so floors with such rooms still ranked first (G1, G5). [ANNAHME BKG-H]
 */
export const MAXAREA_EXCESS_K = 0.1;

/**
 * Factor Q. Each rule counts at most once per unit (integration round 1): an oversized unit used to collect one
 * B2-MAXAREA per room (G5: 16 findings on 4 units), so every variant reached the cap and Q no longer separated, e.g.,
 * a floor with all baths at the shaft (EV-17) from one without. Findings without a unit element count singly.
 */
export function designQuality(report: Pick<RuleReport, 'hard' | 'warnings'>, units: number): number {
  let sum = 0;
  const seen = new Set<string>();
  for (const f of [...report.hard, ...report.warnings]) {
    if (f.status !== 'fail') continue;
    const p = DESIGN_PENALTY[f.ruleId] ?? 0;
    if (!p) continue;
    if (f.ruleId === 'B2-MAXAREA' && typeof f.measured === 'number' && typeof f.required === 'number' && f.required > 0) {
      sum += MAXAREA_EXCESS_K * Math.min(2, Math.max(0, f.measured / f.required - 1));
    }
    if (f.ruleId === 'EV-FLUCHT' && typeof f.measured === 'number') sum += FLUCHT_K * (Math.min(FLUCHT_MAX, f.measured) - 1);
    const unit = (f.elementIds ?? []).map((e) => /unit:[^:]+/.exec(e)?.[0]).find((x) => x !== undefined);
    if (unit !== undefined) {
      const k = `${f.ruleId}|${unit}`;
      if (seen.has(k)) continue;
      seen.add(k);
    }
    sum += p;
  }
  return roundScore(1 - Math.min(DESIGN_PENALTY_MAX, sum / Math.max(1, units)));
}

/** Gate G from the number of hard findings. */
export function gate(hardCount: number, exploration: boolean): number {
  if (hardCount <= 0) return 1;
  if (!exploration) return 0;
  let g = 1;
  for (let i = 0; i < hardCount; i++) g *= EXPLORATION_FACTOR;
  return roundScore(Math.max(0, g));
}

/**
 * Terms that are neutral (1) when no unit carries them: s_orient (no context geometry), s_size (no priors) and
 * s_storage (option off), s_circ_waste / s_novelty (RFC 014, until computed) – also keeps variants persisted before
 * RFC 011 / RFC 014 comparable in rescore.
 */
const NEUTRAL_WHEN_MISSING: ReadonlySet<ScoreTermId> = new Set<ScoreTermId>(['s_orient', 's_size', 's_storage', 's_circ_waste', 's_novelty']);

/** Floor-level term values from unit metrics (WoFlV-weighted) and floor efficiency. */
export function floorTerms(m: { floor: FloorMetrics; units: Record<Id, UnitMetrics> }, pairTerms: Partial<Record<PairTermId, number>> = {}): Record<ScoreTermId, number> {
  const ids = Object.keys(m.units).sort();
  const out = {} as Record<ScoreTermId, number>;
  for (const t of SCORE_TERM_IDS) {
    if (t === 's_eff') {
      out[t] = sEff(m.floor.eff);
      continue;
    }
    const vs = ids
      .map((id) => m.units[id] as UnitMetrics)
      .filter((u) => u.terms[t] !== undefined)
      .map((u) => ({ v: u.terms[t] as number, w: u.woflv }));
    out[t] = clamp01(wmean(vs, NEUTRAL_WHEN_MISSING.has(t) ? 1 : 0));
  }
  out.s_shaft = clamp01(out.s_shaft + 0.05 * (pairTerms.sharedShaft ?? 0));
  return out;
}

/** Score breakdown of one variant. */
export function scoreVariant(
  m: { floor: FloorMetrics; units: Record<Id, UnitMetrics> }, report: RuleReport, w: Weights, preset: ScoringPresetId,
  exploration: boolean, pairTerms: Partial<Record<PairTermId, number>>, groupOverride?: Partial<Record<ScoreGroupId, number>>,
): ScoreBreakdown {
  const terms = floorTerms(m, pairTerms);
  const ids = Object.keys(m.units).sort();
  const sBandV = ids.length ? clamp01(ids.reduce((a, id) => a + (m.units[id] as UnitMetrics).band.s_band, 0) / ids.length) : 1;
  const band = PRESET_BAND[preset] ?? PRESET_BAND.Default;
  let bandPart = sBandV;
  if (band.strict) {
    bandPart = 1;
    for (let i = 0; i < band.exponent; i++) bandPart *= sBandV; // integer exponent: exact, no transcendental function
  }
  const sSizeV = ids.length ? clamp01(ids.reduce((a, id) => a + sUnitSize(m.units[id] as UnitMetrics), 0) / ids.length) : 1;
  const strictMix = isMixStrict(m.floor);
  // the mix only counts where one was requested (Nutzer 04.11.2026: „Mix nur falls angegeben“)
  const hasMix = (m.floor.reportOnly?.[M.mixGiven] ?? 1) > 0;
  const sMix = clamp01(m.floor.mixPct / 100);
  const ro = m.floor.reportOnly ?? {};
  // RFC 020: measured figures (FloorMetrics.reportOnly M_*); variants scored before RFC 020 fall back to the old terms
  const fig = (k: string, fallback: number): number => (typeof ro[k] === 'number' ? (ro[k] as number) : fallback);
  const nUnits = Math.max(1, ids.length);
  const flucht = [...report.hard, ...report.warnings].filter((f) => f.ruleId === 'EV-FLUCHT' && f.status === 'fail').reduce((a, f) => a + (typeof f.measured === 'number' ? f.measured : 1), 0);
  const groupTerms: Record<string, number> = {
    s_vf_gesamt: fig(M.sVfTotal, terms.s_circ),
    s_diele: fig(M.sDiele, 1),
    s_belichtung: fig(M.sLit, terms.s_light),
    s_zweiseitig: fig(M.sAspect, terms.s_aspect),
    s_ngf: fig(M.sNgf, terms.s_eff),
    s_erschl: roundScore(sErschliessung(ro[ERSCHL_COST_KEY])),
    s_fassade: roundScore(sFassade(ro[FASSADE_KEY])),
    s_nassraeume: fig(M.sWet, 1),
    s_raumgroessen: fig(M.sRoomTarget, terms.s_size),
    s_hierarchie: fig(M.sHierarchy, 1),
    s_rechteck: fig(M.sRect, 1),
    s_schaechte: fig(M.sShaftCount, 1),
    s_tragwerk: roundScore(sTragwerk(ro[TRAGWERK_KEY])),
    s_fluchten: roundScore(clamp01(1 - FLUCHT_PER_UNIT * (flucht / nUnits))),
    s_wohnungsgroesse: band.strict ? roundScore(bandPart) : fig(M.sUnitTarget, sSizeV),
    u_size: roundScore(sSizeV),
    s_mix: roundScore(sMix),
  };
  const t = (k: string): number => groupTerms[k] as number;
  // RFC 020 composition (Nutzer 04.11.2026: „alle Vorschläge gut“) – shares inside each group
  const P = MATRIX_PARTS;
  const mixW = !hasMix ? 0 : strictMix ? PROGRAMM_MIX_STRICT : P.programm.mix;
  const pen = groupPenalties(report, ids.length);
  const base: Record<ScoreGroupId, number> = {
    wirtschaft: P.wirtschaft.ngf * t('s_ngf') + P.wirtschaft.erschl * t('s_erschl') + P.wirtschaft.fassade * t('s_fassade') + P.wirtschaft.nass * t('s_nassraeume') + P.wirtschaft.waende * terms.s_walls,
    verkehr: P.verkehr.gesamt * t('s_vf_gesamt') + P.verkehr.wohnung * terms.s_circ + P.verkehr.ziele * (0.6 * t('s_diele') + 0.4 * terms.s_circ_waste),
    licht: P.licht.belichtung * t('s_belichtung') + P.licht.zweiseitig * t('s_zweiseitig') + P.licht.sonne * terms.s_sun + P.licht.ruhe * terms.s_acoustic,
    // RFC 024 L6 (Nutzer 06.11.2026: Haltung zum Laubengang, Standard neutral): ± on every variant with a gallery
    nutzung: (ro[HAS_GALLERY] === 1 ? GALLERY_ATTITUDE_SHIFT * (ro[OPT_GALLERY_ATTITUDE] ?? 0) : 0) + P.nutzung.moebel * terms.s_furn + P.nutzung.raumgroessen * t('s_raumgroessen') + P.nutzung.proportion * terms.s_ar_module + P.nutzung.rechteck * t('s_rechteck') + P.nutzung.hierarchie * t('s_hierarchie') + P.nutzung.abstell * terms.s_storage,
    technik: P.technik.schaechte * t('s_schaechte') + P.technik.abstand * terms.s_shaft + P.technik.schotten * t('s_tragwerk') + P.technik.fluchten * t('s_fluchten'),
    programm: (1 - mixW) * t('s_wohnungsgroesse') + mixW * sMix,
  };
  const gw = groupWeights(preset, groupOverride);
  const groups = {} as Record<ScoreGroupId, number>;
  let sum = 0;
  for (const g of SCORE_GROUP_IDS) {
    groups[g] = roundScore(clamp01(base[g] * (1 - Math.min(1, GROUP_PENALTY_SCALE[g] * pen[g]))));
    sum += gw[g] * groups[g];
  }
  const G = gate(report.hard.length, exploration);
  let logGeo = 0;
  for (const t of SCORE_TERM_IDS) {
    const wi = w[t] ?? 0;
    if (wi > 0) logGeo += wi * Math.log(Math.max(terms[t], GEO_FLOOR));
  }
  const perUnit: Record<Id, number> = {};
  for (const id of ids) {
    const u = m.units[id] as UnitMetrics;
    let s = 0;
    for (const t of SCORE_TERM_IDS) s += (w[t] ?? 0) * (t === 's_eff' ? terms.s_eff : (u.terms[t] ?? terms[t]));
    perUnit[id] = roundScore(s);
  }
  const weights = {} as Weights;
  for (const t of SCORE_TERM_IDS) weights[t] = w[t] ?? 0;
  const pt: Partial<Record<PairTermId, number>> = {};
  for (const k of Object.keys(pairTerms).sort() as PairTermId[]) if (pairTerms[k] !== undefined) pt[k] = pairTerms[k] as number;
  return {
    S: roundScore(G * sum),
    S_geo: roundScore(Math.exp(logGeo)),
    G,
    s_band: sBandV,
    terms,
    weights,
    preset,
    perUnit,
    pairTerms: pt,
    groups,
    groupWeights: gw,
    groupTerms,
    barrierefrei: barrierFreeShare(report),
  };
}

/** Deductions per group (former factor Q): the DESIGN_PENALTY sum per unit, each rule once per unit. */
export function groupPenalties(report: Pick<RuleReport, 'hard' | 'warnings'>, units: number): Record<ScoreGroupId, number> {
  const sum = Object.fromEntries(SCORE_GROUP_IDS.map((g) => [g, 0])) as Record<ScoreGroupId, number>;
  const seen = new Set<string>();
  for (const f of [...report.hard, ...report.warnings]) {
    if (f.status !== 'fail') continue;
    const p = DESIGN_PENALTY[f.ruleId] ?? 0;
    const g = RULE_GROUP[f.ruleId];
    if (!p || !g) continue;
    if (f.ruleId === 'B2-MAXAREA' && typeof f.measured === 'number' && typeof f.required === 'number' && f.required > 0) {
      sum[g] += MAXAREA_EXCESS_K * Math.min(2, Math.max(0, f.measured / f.required - 1));
    }
    if (f.ruleId === 'EV-FLUCHT' && typeof f.measured === 'number') sum[g] += FLUCHT_K * (Math.min(FLUCHT_MAX, f.measured) - 1);
    const unit = (f.elementIds ?? []).map((e) => /unit:[^:]+/.exec(e)?.[0]).find((x) => x !== undefined);
    if (unit !== undefined) {
      const k = `${f.ruleId}|${unit}`;
      if (seen.has(k)) continue;
      seen.add(k);
    }
    sum[g] += p;
  }
  const n = Math.max(1, units);
  for (const g of SCORE_GROUP_IDS) sum[g] = roundScore(sum[g] / n);
  return sum;
}

/** Share of passed barrier-free checks (BF_RULE_IDS); null without such a check. */
export function barrierFreeShare(report: Pick<RuleReport, 'hard' | 'warnings' | 'passed'>): number | null {
  const failed = [...report.hard, ...report.warnings].filter((f) => f.status === 'fail' && BF_RULE_IDS.has(f.ruleId)).length;
  const passed = report.passed.filter((f) => BF_RULE_IDS.has(f.ruleId)).length;
  return failed + passed > 0 ? roundScore(passed / (failed + passed)) : null;
}
