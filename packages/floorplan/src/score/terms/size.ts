import { clamp01 } from './util';

/** Lower bound of the log-space spread (RFC 010 §4). */
export const SIGMA_LN_MIN = 0.05;

/** One room with a DE-scaled prior: net area a (m²), target (m²) and log-space spread σ. */
export interface SizeSample { area: number; target: number; sigmaLn: number }

/** Gauss likelihood of one room area against its target in log space: exp(−z²/2), z = (ln a − ln target)/σ. */
export function sizeLikelihood(s: SizeSample): number {
  if (!(s.area > 0) || !(s.target > 0)) return 0;
  const sigma = Math.max(SIGMA_LN_MIN, Number.isFinite(s.sigmaLn) ? s.sigmaLn : SIGMA_LN_MIN);
  const z = (Math.log(s.area) - Math.log(s.target)) / sigma;
  return Math.exp(-(z * z) / 2);
}

/**
 * s_size (RFC 010 §4, ANNAHME checked against AP-10): area-weighted Gauss likelihood of the room areas against the
 * two-step DE targets, s = Σ a_r · exp(−z_r²/2) / Σ a_r ∈ (0, 1]. Rooms without prior are not passed in; no room
 * with prior (e.g. no priors.json) ⇒ 1 (neutral, ranking unchanged).
 */
export function sSize(rooms: readonly SizeSample[]): number {
  let wa = 0;
  let s = 0;
  for (const r of rooms) {
    if (!(r.area > 0)) continue;
    wa += r.area;
    s += r.area * sizeLikelihood(r);
  }
  return wa > 0 ? clamp01(s / wa) : 1;
}
