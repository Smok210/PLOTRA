import { clamp01, piecewise } from './util';

/** EV-13: best sun hours (21.3.) of the living room: < 1,5 h → 0; 1,5 → 0,5; 3 → 0,8; ≥ 4 → 1 (linear between). */
export function sSun(hours: number): number {
  if (hours < 1.5) return 0;
  return clamp01(piecewise(hours, [[1.5, 0.5], [3, 0.8], [4, 1]]));
}
