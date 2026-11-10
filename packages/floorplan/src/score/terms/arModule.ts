import type { RoomType } from '@/model';
import { clamp01 } from './util';

/** Aspect band of a room type: s_ar = 1 up to `full`, linear to 0 at `zero`. */
export interface AspectBand { full: number; zero: number }

/** Band without type information (Regelwerk EV-06 before AP-6): 1 up to 1,5, 0 at 2,2. */
export const DEFAULT_ASPECT_BAND: AspectBand = Object.freeze({ full: 1.5, zero: 2.2 });

/**
 * SD v3 room aspect quantiles (research/derived/priors.json → rooms.*.aspect, pooled over Zi, inner-buffer
 * estimator; FAKT, rounded). Used where rules.json has no hard aspect limit: full at p75, zero at the extrapolated
 * p95 ≈ p90 + 0,5·(p90 − p75) (AP-6: "voll bis p75, null bei p95"). WOHNKUECHE uses WOHNEN, SCHALTZIMMER uses ZIMMER.
 */
export const ASPECT_PRIOR: Readonly<Partial<Record<RoomType, { p75: number; p90: number }>>> = {
  ZIMMER: { p75: 1.66, p90: 1.87 },
  SCHALTZIMMER: { p75: 1.66, p90: 1.87 },
  WOHNEN: { p75: 1.6, p90: 2.0 },
  WOHNKUECHE: { p75: 1.6, p90: 2.0 },
  SCHLAFEN: { p75: 1.51, p90: 1.7 },
  BAD: { p75: 1.62, p90: 1.88 },
  WC: { p75: 1.81, p90: 2.12 },
  KUECHE: { p75: 1.75, p90: 2.07 },
};

/**
 * Aspect band per room type (AP-6) from the soft/hard limits of rules.json (RFC 011: maxAspect = warning,
 * maxAspectHard = hard) and the SD v3 quantiles:
 * - hard limit above the soft one ⇒ full at the soft limit, 0 at the hard limit (ZIMMER 1,6/1,9, WOHNEN 1,6/2,0,
 *   SCHLAFEN 1,6/1,7 – SD v3 p90 1,87 / 2,0 / 1,70 lie at the zero line);
 * - otherwise full at min(soft, p75), 0 at max(soft, p95) (BAD 1,62 → 2,01; WC 1,81 → 2,28);
 * - no data at all ⇒ DEFAULT_ASPECT_BAND (with the soft limit as an upper bound for `full`).
 */
export function aspectBand(type: RoomType, spec?: { maxAspect?: number | null; maxAspectHard?: number | null } | null): AspectBand {
  const soft = typeof spec?.maxAspect === 'number' && spec.maxAspect > 1 ? spec.maxAspect : null;
  const hard = typeof spec?.maxAspectHard === 'number' && spec.maxAspectHard > 1 ? spec.maxAspectHard : null;
  if (soft !== null && hard !== null && hard > soft + 0.05) return { full: soft, zero: hard };
  const pr = ASPECT_PRIOR[type];
  let full: number;
  let zero: number;
  if (pr) {
    const p95 = pr.p90 + 0.5 * (pr.p90 - pr.p75);
    full = soft !== null ? Math.min(soft, pr.p75) : pr.p75;
    zero = soft !== null ? Math.max(soft, p95) : p95;
  } else {
    full = soft !== null ? Math.min(soft, DEFAULT_ASPECT_BAND.full) : DEFAULT_ASPECT_BAND.full;
    zero = soft !== null ? Math.max(soft, DEFAULT_ASPECT_BAND.zero) : DEFAULT_ASPECT_BAND.zero;
  }
  if (hard !== null) zero = Math.min(zero, hard);
  if (!(zero > full + 0.05)) zero = full + 0.05;
  return { full, zero };
}

/** s_ar of one room: aspect ≤ band.full ⇒ 1, linear to 0 at band.zero (default band 1,5 → 2,2). */
export function aspectScore(aspect: number, band: AspectBand = DEFAULT_ASPECT_BAND): number {
  if (aspect <= band.full) return 1;
  return clamp01((band.zero - aspect) / (band.zero - band.full));
}

/** One measured room proportion: a bare number uses DEFAULT_ASPECT_BAND. */
export type AspectSample = number | { aspect: number; band: AspectBand };

/** EV-06: 0,5·mean s_ar over habitable rooms, BAD and WC + 0,5·share of Zimmer that hold a WBS 14 m² module. */
export function sArModule(aspects: readonly AspectSample[], moduleFits: readonly boolean[]): number {
  const one = (x: AspectSample) => (typeof x === 'number' ? aspectScore(x) : aspectScore(x.aspect, x.band));
  const sAr = aspects.length ? aspects.reduce<number>((a, x) => a + one(x), 0) / aspects.length : 1;
  const sMod = moduleFits.length ? moduleFits.filter(Boolean).length / moduleFits.length : 1;
  return clamp01(0.5 * sAr + 0.5 * sMod);
}
