import { clamp01 } from './util';

/**
 * Until RFC 014 (s_circ curve of AP-6; the band is still reported for comparison, e.g. in the realism tests):
 * EV-03 thresholds (AP-6, datensaetze-integration §1.3 Stufe 1; ANNAHME on FAKT): the median of real units scores 1,
 * their p90 scores 0,2 (line through (p50, 1) and (p90, 0,2), i.e. 0 at p50 + 1,25·(p90 − p50)).
 *
 * Fixer round 1 (§6.2 L3 c: MSD only internally, what ships is computed from SD v3): the bands are the shipped SD v3
 * priors `units.<Zi>.circShare` (research/derived/priors.json, Swiss Dwellings v3.0.0, Archilyse AG, CC BY 4.0) plus
 * CIRC_PATH_OFFSET. Before, the wider MSD band (p50 0,12 / p90 0,20) was used.
 */
export const SDV3_CIRC_SHARE: Readonly<Record<1 | 2 | 3 | 4 | 5, { p50: number; p90: number }>> = {
  1: { p50: 0.089, p90: 0.178 },
  2: { p50: 0.108, p90: 0.172 },
  3: { p50: 0.118, p90: 0.176 },
  4: { p50: 0.124, p90: 0.18 },
  5: { p50: 0.13, p90: 0.174 },
};

/**
 * ANNAHME BKG-H: BKG-H's c also counts the 0,90-m path strips through day rooms (Wohnküche as passage), SD v3
 * circShare only corridor/hall rooms – +0,02 of the net area on both band points (≈ a 0,9 × 1,6 m strip in 70 m²).
 */
export const CIRC_PATH_OFFSET = 0.02;

/** Band per room count (1–5 Zi; outside clamped). */
export function circBand(zi: number): { p50: number; p90: number } {
  const k = Math.min(5, Math.max(1, Math.round(zi))) as 1 | 2 | 3 | 4 | 5;
  const b = SDV3_CIRC_SHARE[k];
  return { p50: b.p50 + CIRC_PATH_OFFSET, p90: b.p90 + CIRC_PATH_OFFSET };
}

/** @deprecated kept for callers of the former two-band table: small = 3 Zi band, large = 4 Zi band (SD v3 + offset). */
export const CIRC_BANDS: Readonly<Record<'small' | 'large', { p50: number; p90: number }>> = {
  small: circBand(3),
  large: circBand(4),
};

/**
 * RFC 014 (U3b, rules.json 1.3.0 s_circ): the circulation share is penalised strongly – 1 at c ≤ S_CIRC_FULL, 0 at
 * c ≥ S_CIRC_ZERO, linear between. The SD v3 band above judged the G5 Punkthaus 4 Zi of the user critique (c ≈ 0,146,
 * Flur pulled to the facade, Wohnküche separate) as a median plan (s ≈ 0,97); the new curve gives ≈ 0,18.
 * [NUTZER U3b, ANNAHME BKG-H for the two break points]
 */
export const S_CIRC_FULL = 0.08;
export const S_CIRC_ZERO = 0.16;

/**
 * EV-03: c = (Flur + Diele + 0,9-m path strips through day rooms)/NWF; clamp((S_CIRC_ZERO − c)/(S_CIRC_ZERO − S_CIRC_FULL)).
 * `zi` is kept for callers of the former per-Zi band (circBand) and no longer changes the value.
 */
export function sCirc(circRatio: number, zi = 3): number {
  void zi;
  if (!(circRatio > S_CIRC_FULL)) return 1;
  return clamp01((S_CIRC_ZERO - circRatio) / (S_CIRC_ZERO - S_CIRC_FULL));
}

/**
 * RFC 014 (U3b) s_circ_waste: s = clamp(1 − waste / (share · NWF)), waste = dead-end area beyond the last door
 * (EV-FLUR-STICH) + circulation area outside the required corridor (score/circWaste.ts). share = rules.json
 * circulation.waste.share (0,03).
 */
export const CIRC_WASTE_SHARE = 0.03;

export function sCircWaste(wasteM2: number, nwfM2: number, share = CIRC_WASTE_SHARE): number {
  if (!(wasteM2 > 0)) return 1;
  const tol = share * Math.max(0, nwfM2);
  if (!(tol > 0)) return 0;
  return clamp01(1 - wasteM2 / tol);
}
