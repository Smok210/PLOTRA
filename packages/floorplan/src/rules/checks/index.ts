/** All rule checks by rule id (module-contracts §5). registry.ts pairs them with the catalogue metadata. */
import { CIRCULATION_CHECKS } from './circulation';
import { DESIGN_CHECKS } from './design';
import { DIN18040_CHECKS } from './din18040';
import { ENVIRONMENT_CHECKS } from './environment';
import { NOISE_MAP_CHECKS } from './environment.noise';
import { SUN_CHECKS } from './environment.sun';
import { HAZARD_CHECKS } from './environment.hazards';
import { HOCHHAUS_CHECKS } from './hochhaus';
import { FUNDING_CHECKS } from './funding';
import { GRUNDRISS_CHECKS } from './grundriss';
import { GRAPH_CHECKS } from './graph';
import { LAW_CHECKS } from './law';
import { OPTION_CHECKS } from './options';
import type { CheckFn } from './types';

export type { CheckFn, RuleOutcome } from './types';
export { barrierFreeUnitsRequired, linearDeadEnd, RESCUE_FRAME_DEDUCTION_MM } from './law';
export { hwrWetWall, unitNicheM2 } from './options';
export { flurOvershoots, unitPassageQuery } from './circulation';
export { ASPECT_SEVERE } from './design';
export { fundingCapFor, gebaeudeklasse, gkOf, topFFL, unitsPerStorey } from './util';

export const CHECKS: Readonly<Record<string, CheckFn>> = Object.freeze({
  ...LAW_CHECKS,
  ...DIN18040_CHECKS,
  ...FUNDING_CHECKS,
  ...GRAPH_CHECKS,
  ...DESIGN_CHECKS,
  ...CIRCULATION_CHECKS,
  ...OPTION_CHECKS,
  ...ENVIRONMENT_CHECKS,
  ...NOISE_MAP_CHECKS,
  ...SUN_CHECKS,
  ...HAZARD_CHECKS,
  ...GRUNDRISS_CHECKS,
  ...HOCHHAUS_CHECKS,
});
