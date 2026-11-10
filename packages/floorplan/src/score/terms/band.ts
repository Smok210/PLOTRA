import { roundScore } from '@/core';
import { clamp01 } from './util';

/**
 * s_band: 1 inside the funding band [lo, hi] (m² WoFlV), linear to 0 at ±tolerance (default 15 %) outside.
 * deviation = relative distance outside the band (0 inside).
 */
export function sBand(woflv: number, lo: number | null, hi: number | null, tolerance = 0.15): { s_band: number; deviation: number; inBand: boolean } {
  let deviation = 0;
  if (hi !== null && hi > 0 && woflv > hi) deviation = (woflv - hi) / hi;
  else if (lo !== null && lo > 0 && woflv < lo) deviation = (lo - woflv) / lo;
  const tol = tolerance > 0 ? tolerance : 0.15;
  return { s_band: clamp01(1 - deviation / tol), deviation: roundScore(deviation), inBand: deviation === 0 };
}
