import { clamp01 } from './util';

/** EV-01: eff = ΣWF/BGF; clamp((eff − 0,62)/(0,75 − 0,62)). */
export function sEff(eff: number): number {
  return clamp01((eff - 0.62) / (0.75 - 0.62));
}
