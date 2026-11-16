/** Barrel of src/rules (module-contracts §4.4). */
export {
  loadRules, loadStateProfiles, loadBundledData, loadPriors, loadAccessPriors, loadBundledPriors, loadBundledAccessPriors,
  bundledAttributionText, type LoadedPriors,
} from './loader';
export { resolvePriors, priorsProvenanceLabel, priorsWoflvTarget } from './priors';
export { SHIPPABLE_LICENCES } from './schemas';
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
  HAZARD_RULES, FLOOD_FREEBOARD_M, HEAVY_RAIN_HINT_M, RADON_POTENTIAL_HINT, floodAffected, groundSleepingConcern, hazardMassFindings, isGroundStorey,
  planServesGround, requiredGroundFloorM, sleepingPlaces, type HazardMassFinding, type HazardRule, type HazardRuleId,
} from './environment.hazards';
