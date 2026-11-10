/**
 * Score weights (Regelwerk E3/E5, rules.json scoring.terms / scoring.presets). Weights always sum to 1.
 * Presets fix some weights ("others scaled proportionally to sum 1"); a user override fixes further weights the
 * same way. "GefoerdertDE" keeps the default weights and changes the band multiplier (see score.ts, PRESET_BAND).
 */
import type { RulesJson, ScoreTermId, ScoringPresetId, Weights } from '@/model';
import { roundScore } from '@/core';

export const SCORE_TERM_IDS: readonly ScoreTermId[] = [
  's_eff', 's_circ', 's_light', 's_sun', 's_furn', 's_aspect', 's_acoustic', 's_ar_module', 's_shaft', 's_graph', 's_walls', 's_orient',
  's_size', 's_storage',
  // RFC 014: neutral (1) until WP-E3 (s_circ_waste) / WP-E6 (s_novelty, weight 0 – selection only) compute them
  's_circ_waste', 's_novelty',
] as const;

/** Band multiplier per preset: E2 (0,85 + 0,15·s_band) or E5 "Gefördert DE" (s_band² as full multiplier). */
export const PRESET_BAND: Readonly<Record<ScoringPresetId, { exponent: number; strict: boolean }>> = {
  Default: { exponent: 1, strict: false },
  Wirtschaftlich: { exponent: 1, strict: false },
  Wohnqualitaet: { exponent: 1, strict: false },
  GefoerdertDE: { exponent: 2, strict: true },
  KalibriertCH: { exponent: 1, strict: false },
};

function isTerm(k: string): k is ScoreTermId {
  return (SCORE_TERM_IDS as readonly string[]).includes(k);
}

/** Default weights from rules.json (missing terms 0), normalised. */
export function defaultWeights(rules: RulesJson): Weights {
  const w = Object.fromEntries(SCORE_TERM_IDS.map((t) => [t, 0])) as Weights;
  for (const t of rules.scoring.terms) if (isTerm(t.id) && Number.isFinite(t.weight)) w[t.id] = Math.max(0, t.weight);
  return normalise(w);
}

function normalise(w: Weights): Weights {
  const s = SCORE_TERM_IDS.reduce((a, t) => a + w[t], 0);
  const out = {} as Weights;
  for (const t of SCORE_TERM_IDS) out[t] = s > 0 ? roundScore(w[t] / s) : roundScore(1 / SCORE_TERM_IDS.length);
  return out;
}

/** Fixes the given weights and scales the remaining ones proportionally so that the sum is 1. */
export function fixWeights(base: Weights, fixed: Partial<Record<ScoreTermId, number>>): Weights {
  const fx: Partial<Record<ScoreTermId, number>> = {};
  for (const t of SCORE_TERM_IDS) {
    const v = fixed[t];
    if (v !== undefined && Number.isFinite(v)) fx[t] = Math.max(0, v);
  }
  const fixedSum = SCORE_TERM_IDS.reduce((a, t) => a + (fx[t] ?? 0), 0);
  if (fixedSum >= 1) {
    const out = Object.fromEntries(SCORE_TERM_IDS.map((t) => [t, fx[t] ?? 0])) as Weights;
    return normalise(out);
  }
  const restBase = SCORE_TERM_IDS.filter((t) => fx[t] === undefined).reduce((a, t) => a + base[t], 0);
  const out = {} as Weights;
  for (const t of SCORE_TERM_IDS) {
    const v = fx[t];
    out[t] = v !== undefined ? v : restBase > 0 ? (base[t] * (1 - fixedSum)) / restBase : 0;
  }
  return normalise(out);
}

/**
 * Numeric term weights of a rules.json preset entry (other keys like "others", "strictCaps", "status" are ignored).
 * A string `basis` naming another preset inherits that preset's fixed weights first (e.g. KalibriertCH: basis
 * "Default" until AP-11 writes learned weights; own numeric entries then override the inherited ones).
 */
export function presetFixed(rules: RulesJson, preset: ScoringPresetId): Partial<Record<ScoreTermId, number>> {
  const presets = rules.scoring.presets as Record<string, unknown>;
  const out: Partial<Record<ScoreTermId, number>> = {};
  const seen = new Set<string>();
  const chain: Record<string, unknown>[] = [];
  let name: string | undefined = preset;
  while (name !== undefined && !seen.has(name)) {
    seen.add(name);
    const raw: unknown = presets[name];
    if (!raw || typeof raw !== 'object') break;
    chain.unshift(raw as Record<string, unknown>);
    const basis: unknown = (raw as Record<string, unknown>)['basis'];
    name = typeof basis === 'string' ? basis : undefined;
  }
  for (const raw of chain) {
    for (const k of Object.keys(raw).sort()) {
      const v = raw[k];
      if (isTerm(k) && typeof v === 'number') out[k] = v;
    }
  }
  return out;
}

/** Weights for a preset plus optional user override; Σ = 1 (up to 1e-9 rounding). */
export function resolveWeights(rules: RulesJson, preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>): Weights {
  let w = defaultWeights(rules);
  const pf = presetFixed(rules, preset);
  if (Object.keys(pf).length) w = fixWeights(w, pf);
  if (override && Object.keys(override).length) w = fixWeights(w, override);
  return w;
}
