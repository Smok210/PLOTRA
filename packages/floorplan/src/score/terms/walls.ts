import { clamp01 } from './util';

/** EV-21: w_int = interior wall length (m) / NWF (m²); clamp((1,10 − w_int)/0,40) − 0,1 per room with > 6 corners. */
export function sWalls(interiorWallLengthM: number, nwf: number, roomsOverSixCorners: number): number {
  if (!(nwf > 0)) return 0;
  const wInt = interiorWallLengthM / nwf;
  return clamp01((1.1 - wInt) / 0.4 - 0.1 * roomsOverSixCorners);
}
