import { clamp01 } from './util';

/** Acoustic conflict weights (EV-16). */
export const ACOUSTIC_WEIGHTS = { lift: 2.0, stair: 1.5, foreignDayWet: 1.0, ownWc: 0.5 } as const;

/** EV-16: 1 − min(1, Σ weighted conflict length / Σ bedroom perimeter at party wall or core); no such perimeter ⇒ 1. */
export function sAcoustic(weightedConflict: number, bedroomPerimeterPartyCore: number): number {
  if (!(bedroomPerimeterPartyCore > 0)) return weightedConflict > 0 ? 0.5 : 1;
  return clamp01(1 - Math.min(1, weightedConflict / bedroomPerimeterPartyCore));
}
