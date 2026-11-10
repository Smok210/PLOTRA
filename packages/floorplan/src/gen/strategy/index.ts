/**
 * Strategie-Engine (design/strategie-engine.md, RFC 015). Schicht L3.5: importiert model, core, geom und Daten; wird
 * von gen/unit (Andockpunkt gen/unit/strategies.ts) und künftig gen/floor (Polygon-Slots, Geschoss-Strategien)
 * benutzt. Rein und deterministisch.
 */
export {
  SITUATION_BINS, SITUATION_FACADE, SITUATION_GEOMETRY, binLabel, buildingShape, convexHull, curveRuns, dominantAngle, edgeVectors, exposedSides,
  facadePattern, geometryClass, lageOf, mrrDims, orientPoly, outlineForm, outlineShape, polyArea, rectStats, ringTurns, ringXY, simplifyLine, wrap90,
  type AngleKind, type FacadePattern, type GeometryClass, type Lage, type OutlineShape, type PolyM, type Pt, type SpecialCorner,
} from './polygon';
export {
  exposedIntervals, kernelPolygons, residualZones, slotSituation,
  type ResidualTag, type ResidualZone, type SituationCorner, type SituationEnv, type SlotGeometry, type SlotSituation,
} from './situation';
export {
  FEATURE_DE, clausePhrase, evalClause, evalCondition, featureUnit, matchedPhrase, nearDelta,
  type Applicability, type ClauseResult, type ClauseStatus, type CondResult, type FeatureValue, type Features,
} from './condition';
export {
  StrategyCatalogueError, buildRegistry, emptyRegistry, strategyRegistry,
  type AntiPatternDef, type CondClause, type CondNode, type CondOp, type StrategyDef, type StrategyRegistry,
} from './catalog';
export { planStrategies, strategyClass, type PlanOptions, type StrategyCandidate, type StrategyClass, type StrategyPlan } from './select';
export {
  OPERATOR_VOCAB, TOPOLOGY_STRATEGIES, acuteStaging, assignResiduals, facadeContact, opBase, operatorImplemented, organisationOf, realisedBy, residualCost,
  topologyHint, type Realisation, type ResidualAssignment, type ResidualTarget, type StagingStep, type TopologyHint,
} from './operators';
export { evidenceSentence, rejectedTrace, roundCount, strategyTrace } from './explain';
