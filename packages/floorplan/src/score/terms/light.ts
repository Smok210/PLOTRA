import { clamp01, wmean } from './util';

/** One habitable room for the room-depth criterion (all lengths in metres, area in m²). */
export interface DepthRoom { area: number; L: number; W: number; H: number }

/**
 * EV-12/EV-20 room-depth criterion: L·(1/W + 1/H) ≤ 4 ⇒ 1, linear to 0 at L = 1,3·L_max (L_max = 4/(1/W + 1/H)).
 * A habitable room without facade (W = 0) scores 0.
 */
export function depthScore(r: DepthRoom): number {
  if (!(r.W > 0) || !(r.H > 0)) return 0;
  const Lmax = 4 / (1 / r.W + 1 / r.H);
  if (r.L <= Lmax) return 1;
  return clamp01(1 - (r.L - Lmax) / (0.3 * Lmax));
}

/** s_fac: facade length per NWF (m/m²) in the band 0,12–0,18 ⇒ 1, linear to 0 at 0,08 and 0,26. */
export function facadeScore(facadePerNWF: number): number {
  const f = facadePerNWF;
  if (f >= 0.12 && f <= 0.18) return 1;
  if (f < 0.12) return clamp01((f - 0.08) / 0.04);
  return clamp01((0.26 - f) / 0.08);
}

/** EV-12/EV-20: s_light = 0,5·s_depth (area weighted) + 0,5·s_fac. */
export function sLight(rooms: readonly DepthRoom[], facadePerNWF: number): { s: number; sDepth: number; sFac: number } {
  const sDepth = clamp01(wmean(rooms.map((r) => ({ v: depthScore(r), w: r.area })), 1));
  const sFac = facadeScore(facadePerNWF);
  return { s: clamp01(0.5 * sDepth + 0.5 * sFac), sDepth, sFac };
}
