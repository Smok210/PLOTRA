import { clamp01 } from './util';

/** E4 weights of s_graph (Regelwerk; G21 "geomLight" = geometry and daylight). */
export const GRAPH_PART_WEIGHTS: Readonly<Record<string, number>> = {
  'C-S1': 0.2, 'C-S2': 0.15, 'C-S6': 0.1, 'C-S5': 0.15, 'C-S3': 0.05, 'C-S4': 0.05, 'C-S8': 0.15, geomLight: 0.15,
};

/** C-S1: Spearman ρ of the integration order: ≤ 0 → 0, 0,6 → 0,5 (pass), ≥ 0,8 → 1 (full), linear between. */
export function integrationOrderScore(rho: number): number {
  if (!(rho > 0)) return 0;
  if (rho >= 0.8) return 1;
  if (rho >= 0.6) return clamp01(0.5 + ((rho - 0.6) / 0.2) * 0.5);
  return clamp01((rho / 0.6) * 0.5);
}

/** C-S4 part without a day ring (rules.json s_graph: "C-S4bonus = 1 with day ring, else 0,66"; AP-4: ring rare in CH). */
export const RING_ABSENT = 0.66;

/**
 * C-S4 as a bonus (AP-4/AP-6): from 3 Zi a day ring scores 1, none RING_ABSENT (no longer 0,5 for the missing ring);
 * below 3 Zi no ring is expected (1). A ring through the night zone halves the part (unchanged rule).
 */
export function ringBonus(zi: number, cyclomaticDay: number, cyclomaticNight: number): number {
  const day = zi >= 3 ? (cyclomaticDay >= 1 ? 1 : RING_ABSENT) : 1;
  return clamp01(day * (cyclomaticNight > 0 ? 0.5 : 1));
}

/** E4: s_graph = Σ weight · part (missing parts count 0). Only meaningful if all C-H rules hold (gate). */
export function sGraph(parts: Readonly<Record<string, number>>): number {
  let s = 0;
  for (const k of Object.keys(GRAPH_PART_WEIGHTS).sort()) s += (GRAPH_PART_WEIGHTS[k] as number) * clamp01(parts[k] ?? 0);
  return clamp01(s);
}
