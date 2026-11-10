import { clamp01 } from './util';

/** EV-14: 1 − f_north, f_north = share of day-room window area with azimuth in the north sector (315°–45°). */
export function sOrient(northShare: number): number {
  return clamp01(1 - northShare);
}

/** true if the azimuth lies in the (wrapping) sector [from, to]. */
export function inSector(az: number, sector: readonly [number, number]): boolean {
  const a = ((az % 360) + 360) % 360;
  const [lo, hi] = sector;
  return lo <= hi ? a >= lo && a <= hi : a >= lo || a <= hi;
}
