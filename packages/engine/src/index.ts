export * from './types.js';
export {
  generateOnParcel,
  planDeferredGarage,
  type GarageJob,
  regenerateBuilding,
  generateOnBlock,
  createDetailedBuilding,
  createStreetNetwork,
  subdividePolygon,
  TOO_SMALL_MESSAGE,
  HIGH_RISE_LEVEL,
  topFloorLevel,
  maxStoreysBelowHighRise,
} from './generate.js';
export { computeStatistics, buildingTotals, useBreakdown } from './statistics.js';
export * from './uses.js';
export * from './lodging.js';
export * from './office.js';
export { SITE_RULES, GROUP_FACTORS, rampOf, siteContext, siteSpace, siteTerms, withSite, describeSiteContext, siteStats, type SiteContext, type SiteRule } from './siteRules.js';
export { setSiteContextSink, setEnsembleSink } from './generate.js';
export { mitreWarp, hasMitre, type Mitre } from './mitre.js';
export { polygonToLine } from './polygonLine.js';
export { stackOps, stackParts, hasStack, floorOutlines, footprintOutline, stackAdjustedMeshes, stackedSimpleTotals, type StackOp, type StackPart, type Compass } from './stack.js';
export { staffelBlocks, staffelPlanBuilding, staffelFanBuilding, staffelFloors, isStaffelBlock, STAFFEL_BLOCK, STAFFEL_MIX, STAFFEL_MIX_SMALL, staffelMixFor, staffelCenterline, virtualTeilung, type StaffelBlock, type StaffelSkip, type StaffelResult } from './staffel.js';
export {
  getBlockPlanTypologies,
  getVariants,
  getVariant,
  sectionVariants,
  FAMILIES,
  UNIT_TYPES,
  UNIT_SIZES,
  GENERIC_ID,
  CORNER_IDS,
  MIN_FACADE,
  THROUGH_MIN_DEPTH,
  loadedForWidth,
  fieldFeasible,
  fieldFacades,
  variantInfeasibleFields,
} from './typologies.js';
export { CUSTOM_FAMILY_PREFIX, CUSTOM_FAMILY_LIMITS, customFamilyErrors, customFamilyId, parseCustomFamilyId, familyOf, type CustomFamilySpec, type CustomFamilyKind } from './typologies.js';
export { benchCustomFamily, type CustomFamilyBench, type CustomFamilyCase } from './customFamily.js';
export type { SectionVariant, SectionVariantsOptions, Loaded } from './typologies.js';
export { planBlock, blockHeight, coreContact, buildTeilung, TEILUNG_SCHEMA, TEILUNG_REVISION } from './floorplan.js';
export type { Teilung, TeilungCore, TeilungField, TeilungPt } from './floorplan.js';
export { chooseCoreSide, adoptTeilungAlternatives, type TeilungAltPick } from './building.js';
export { moveTeilungBoundaries, releaseUserTeilung, carryUserTeilung, type TeilungUser, type BoundaryMove, type BoundaryMoveOptions, type BoundaryMoveResult } from './userTeilung.js';
export { splitTeilungField, splitTeilungFieldBest, cutTeilungField, cutTeilungFieldChord, chordParts, ringMinWidth, sweepTeilungPolygon, teilungFieldAt, mergeTeilungFields, sweepTeilungBoundary, type SweepError, setTeilungFieldType, applyTeilungVolumes, markUserFields, tidyTeilungFields, teilungConsistent, fieldArea, fieldOutline, sharedEdgeLength, unitTypeForArea, teilungNiaRatio, teilungAreaFactors, extendToOutline, legNeckMin, fieldNeck, narrowedNecks, keepLegsPlanable, type HandTeilungResult, type HandTeilungError } from './handTeilung.js';
export { adoptFloorplan, ZI_TO_UNIT_TYPE, type AdoptFloorplanRequest, type AdoptFloorplanBlock } from './adoptFloorplan.js';
export { groundFloorHeightFor, groundFloorHeightOnUseChange, AUTO_COMMERCIAL_GROUND_FLOOR_HEIGHTS } from './groundFloorHeight.js';
export { DEFAULT_INPUTS, DEFAULT_BLOCK_PLAN_CONFIG, DEFAULT_PARKING_CONFIG, DEFAULT_UNIT_DISTRIBUTION, resolveInputs, resolveGlobalInputs } from './defaults.js';
export { insetPolygon, polygonArea, pointInPolygon, offsetPolyline, rotate, polylineLength } from './geometry.js';
export { checkSetbacks, setbackAreas, setbackDepth, resolveSetbackRules, DEFAULT_SETBACK_RULES, partRoof, roofHeightAt, roofRise, wallHeightProfile } from './abstand.js';
export type { SetbackRules, SetbackArea, SetbackCheck, SetbackBuilding, PartRoof } from './abstand.js';
export { scenarioSetbackCheck, buildingSolid, roofAddition, roofAdditionParts, contextSolids } from './abstandScenario.js';
export type { ContextSolid } from './abstandScenario.js';
export { mixCompliance, optimizeUnitMix } from './mix.js';
export { buildingLineOffset, streetFronts } from './generate.js';
export type { OptimizeUnitMixRequest, OptimizeUnitMixResult } from './mix.js';
export { insetPolygonVar } from './abstand.js';
export { ROOF_TYPES, ROOF_DEFAULT_ANGLE, roofProfile, roofChain, roofEndInsets, roofBays, profileHeightAt, profileRise, type RoofType } from './roofProfile.js';

export { parkingLayout, availableTypologies, minAisleWidth, spotsFromArea, PARKING_DEFAULTS, PARKING_ANGLES, PARKING_TYPOLOGIES } from './parking.js';
export type { ParkingLayout, ParkingProps, ParkingTypology } from './parking.js';

export { sectionToTower, rectToBar } from './tower.js';
export type { TowerOptions, TowerResult } from './tower.js';
export { sharedCoreDepth, sharedGalleryDepth, sharedLandingDepth, stairRun, ECK_STICH, hochhausCore, HOCHHAUS_ABOVE_M, HOCHHAUS_C_MAX_M } from './coreDepth.js';
export { blockNoisePlan, mergeSideNoise, sleepNoiseLevel, NOISE_LOUD_NIGHT_DB, NOISE_LOUD_LA_DB, NOISE_VERY_HIGH_NIGHT_DB, NOISE_VERY_HIGH_LA_DB, NOISE_QUIETER_DB } from './noiseDivision.js';
export type { SideNoiseValue, SideNoiseMap, BlockNoisePlan, TeilungNoise } from './noiseDivision.js';
export { blockSunPlan, SUN_SIDE_MIN_H } from './sunDivision.js';
export type { SunSides, TeilungSun } from './sunDivision.js';
export { laubengangNoiseAlternative } from './noiseAlternative.js';
export type { NoiseAlternative, NoiseVariantMetrics } from './noiseAlternative.js';
export { galleryLegConflicts } from './teilungCheck.js';
export type { GalleryCheckBlock } from './teilungCheck.js';
export { OCCUPANCY, OCCUPANCY_DEFAULT, estimateResidents, openSpaceArea, openSpaceShare } from './siteFigures.js';

export { parkingDemand, suggestChoices, transitMatch, baseSpotsOfUnit, chosenPct } from './parkingDemand.js';
export type { ParkingRule, ParkingChoices, ParkingDemand, ParkingDemandStep, ParkingReduction, ParkingZone, TransitCriteria, TransitStop } from './parkingDemand.js';
export { PARKING_RULES, PLANNING_RULE, parkingRuleById, parkingRulesFor } from './parkingRules.js';
export { GARAGE_RULES, garageRuleOf, minAisleByRule, checkGarage, RAMP_SECTIONS, rampSectionOf, garageClassOf, spotSpec, GARAGE_SIZE_LEVELS } from './garageRules.js';
export { COLUMN_GRID_DEFAULT, columnPitch, placeColumns, accessibleCount, ACCESSIBLE_PER_SPOTS, ACCESSIBLE_W, partyWalls, transferWalls, type ColumnGrid, type TransferReport } from './garageColumns.js';
export type { GarageRule, GarageGeometry, GarageFinding, RampSectionRule, GarageSizeLevel, SpotSpec } from './garageRules.js';
export * from './program.js';
export * from './halls.js';
export * from './zoning.js';
export * from './officeRooms.js';
export * from './programPlan.js';
export { ensembleRoles, ensembleSearch, asSiteBuilding, type Ensemble, type EnsembleHouse, type EnsembleResult, type Role } from './ensemble.js';
