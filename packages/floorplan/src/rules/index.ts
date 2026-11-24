/** Barrel of src/rules (module-contracts §4.4). */
export {
  loadRules, loadStateProfiles, loadBundledData, loadPriors, loadAccessPriors, loadBundledPriors, loadBundledAccessPriors,
  bundledAttributionText, type LoadedPriors,
} from './loader';
export { resolvePriors, priorsProvenanceLabel, priorsWoflvTarget } from './priors';
export { SHIPPABLE_LICENCES } from './schemas';
export { OUTER_WALL_M, SKIN_M, SHELL_M, SHELL_AXIS_M } from './wallLayers';
export { PARAM_MAP, PARAM_KEYS, type ParamSourceSpec, type ParamMapping, normaliseFundingCaps } from './paramMap';
export { resolveProfile, resolveProfileForInput, profileView, type ResolveOptions } from './profile';
export { effectiveSeverity, isRuleEnabled, levelToSeverity, minSeverity, type SeverityDecision } from './severity';
export { makeFinding, buildReport, compareFindings, findingHeadline_de, BASIS_LABEL_DE } from './report';
export { RULES, ruleMeta, type RuleDef, type RuleOutcome } from './registry';
export { RULE_METAS, RULE_ALIASES, rulesUsingParam } from './catalog';
export { evaluateRules, barrierFreeUnitsRequired } from './evaluate';
export { ASPECT_SEVERE, fundingCapFor, gebaeudeklasse, hwrWetWall, linearDeadEnd, RESCUE_FRAME_DEDUCTION_MM, unitNicheM2, flurOvershoots, unitPassageQuery } from './checks';
export { ASSUMPTION_REF } from './paramMap';
export {
  ENVIRONMENT_RULES, FREISITZ_NOISE_FACTOR, FREISITZ_WIND_FACTOR, LPB_CLASS, LPB_LA_DB, NOISE_RANK, NOISE_SLEEP_COST, NOISE_STRENGTH, QUIET_SIDE_FACTOR,
  facesWind, isNoisy, laOfLevel, lpbOfDbA, noiseClassOf, noiseClassOfLevel, noiseCost, noiseStrength, noiseTags, requiredRwGes,
  type EnvironmentRule, type EnvironmentRuleId,
} from './environment';
export {
  FREISITZ_L11_FACTOR, L10_QUIET_LA_DB, L10_TRIGGER_LA_DB, L10_UNIT_COST, L11_FREISITZ_LDEN_DB, L9_VENT_LNIGHT_DB, LNIGHT_LIMITS_DB, NOISE_MAP_RULES,
  ldenOfLevel, nightClassOfDbA, nightClassOfLevel,
} from './environment.noise';
export {
  FAMILY_MIN_ROOMS, LARGE_LIVING_M2, SUN_DIN_REC_H, SUN_FAMILY_COST, SUN_JAN_MIN_H, SUN_MIN_COST, SUN_MIN_H, SUN_RULES, SUN_TARGET_H, VSC_DEPTH_COST,
  SUN_CONTACT_MIN, VSC_DEPTH_MAX_MM, VSC_GOOD_PCT, VSC_LOW_PCT, WEST_SECTOR_DEG, WEST_SLEEP_COST, inWestSector, measuredSunHours, type SunRuleId,
} from './environment.sun';
export {
  HAZARD_RULES, FLOOD_FREEBOARD_M, HEAVY_RAIN_HINT_M, RADON_POTENTIAL_HINT, floodAffected, groundSleepingConcern, hazardMassFindings, isGroundStorey,
  planServesGround, requiredGroundFloorM, sleepingPlaces, type HazardMassFinding, type HazardRule, type HazardRuleId,
} from './environment.hazards';
