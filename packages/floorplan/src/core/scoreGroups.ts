/**
 * RFC 019 – vocabulary and weights of the six score groups. In core (not in score) because the UI sets the weights
 * (Nutzer 04.11.2026: „eigenständig verstellbar“) and may not import the score layer (module-contracts §0.2).
 */
import type { ScoreGroupId, ScoringPresetId } from '@/model';
import { roundScore } from './units';

export const SCORE_GROUP_IDS: readonly ScoreGroupId[] = ['wirtschaft', 'verkehr', 'licht', 'nutzung', 'technik', 'programm'] as const;

export const SCORE_GROUP_LABEL_DE: Readonly<Record<ScoreGroupId, string>> = {
  wirtschaft: 'Wirtschaftlichkeit',
  verkehr: 'Verkehrsfläche',
  licht: 'Licht und Lage',
  nutzung: 'Nutzbarkeit',
  technik: 'Haustechnik und Konstruktion',
  programm: 'Wohnungsprogramm',
};

/** Group weights (Nutzer 04.11.2026: „Gewichtung passt“). */
export const GROUP_WEIGHTS: Readonly<Record<ScoreGroupId, number>> = {
  wirtschaft: 0.25, verkehr: 0.2, licht: 0.2, nutzung: 0.15, technik: 0.1, programm: 0.1,
};

/**
 * Priorities (presets) set the group weights; given values replace the defaults, the others are scaled proportionally.
 * [ANNAHME BKG-H: Zahlen der Prioritäten, RFC 020]
 */
const PRESET_GROUPS: Readonly<Partial<Record<ScoringPresetId, Partial<Record<ScoreGroupId, number>>>>> = {
  // RFC 020 (Nutzer 04.11.2026): four priorities instead of persons – Ausgewogen (Default), Wirtschaftlichkeit,
  // Wohnqualität, Förderung (with s_band² in programm, PRESET_BAND)
  Wirtschaftlich: { wirtschaft: 0.5, verkehr: 0.2, licht: 0.05, nutzung: 0.05, technik: 0.15, programm: 0.05 },
  Wohnqualitaet: { wirtschaft: 0.1, verkehr: 0.25, licht: 0.25, nutzung: 0.25, technik: 0.05, programm: 0.1 },
  GefoerdertDE: { wirtschaft: 0.2, verkehr: 0.15, licht: 0.15, nutzung: 0.15, technik: 0.05, programm: 0.3 },
};

function fixGroups(base: Record<ScoreGroupId, number>, fixed: Partial<Record<ScoreGroupId, number>>): Record<ScoreGroupId, number> {
  const fx: Partial<Record<ScoreGroupId, number>> = {};
  for (const g of SCORE_GROUP_IDS) {
    const v = fixed[g];
    if (v !== undefined && Number.isFinite(v)) fx[g] = Math.max(0, v);
  }
  const fixedSum = SCORE_GROUP_IDS.reduce((a, g) => a + (fx[g] ?? 0), 0);
  const restBase = SCORE_GROUP_IDS.filter((g) => fx[g] === undefined).reduce((a, g) => a + base[g], 0);
  const raw = {} as Record<ScoreGroupId, number>;
  for (const g of SCORE_GROUP_IDS) {
    const f = fx[g];
    // all groups given (sliders) or nothing left to scale: the given values are relative and normalised below
    raw[g] = f !== undefined ? f : fixedSum < 1 && restBase > 0 ? (base[g] * (1 - fixedSum)) / restBase : 0;
  }
  const sum = SCORE_GROUP_IDS.reduce((a, g) => a + raw[g], 0);
  const out = {} as Record<ScoreGroupId, number>;
  for (const g of SCORE_GROUP_IDS) out[g] = roundScore(sum > 0 ? raw[g] / sum : GROUP_WEIGHTS[g]);
  return out;
}

/** Group weights of a preset plus an optional own setting (GenInput.groupWeightsOverride); Σ = 1. */
export function groupWeights(preset: ScoringPresetId, override?: Partial<Record<ScoreGroupId, number>>): Record<ScoreGroupId, number> {
  const w = fixGroups({ ...GROUP_WEIGHTS }, PRESET_GROUPS[preset] ?? {});
  return override && Object.keys(override).length ? fixGroups(w, override) : w;
}

