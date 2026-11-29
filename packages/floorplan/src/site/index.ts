// RFC 026: Grundstück, Baurecht, Potential, Abstandsflächen, Projektdatei (L2.5, rein).
export { crsForLon, lonLatToUtm, utmToLonLat, project, unproject, utmZoneOf } from './crs';
export { sunPosition, sunVector, type SunPosition } from './sun';
export {
  ringArea, absArea, ccw, centroid, bbox, pointInRing, union, intersect, subtract, offset, sumArea, orientedRect, longestEdge, rotate,
} from './metric';
export {
  setbackRuleFor, setbackDepthM, wallSetbacks, allowedSetbackArea, streetHalfWidths, setbackAreas, outsideArea, overlapArea, innerBuildable, neighbourSetbacks,
  type SetbackRule, type WallSetback, type NeighbourSetback,
} from './setbacks';
export { BAUNVO17, LAND_USE_LABEL_DE, parkingKey, lawDefaults, contextFigures, frontLineM, frontSetbackDefault } from './law';
export {
  PARKING_STATUTES, STATE_PARKING, statuteFor, parkingStatuteDefault, parkingDemand, unitsFromMix,
  type ParkingStatute, type ParkingTier, type ParkingUnit, type ParkingDemand, type StateParkingRule,
} from './parking';
export {
  potential, unitsFromWf, averageUnitM2, heightProfile, WF_PER_BGF, COST_EUR_PER_BGF, UNIT_SIZE_M2, DEFAULT_MIX, STOREY_HEIGHT_M, PARAPET_M, STACKED_SHARE,
  type Potential, type PotentialFigure, type HeightProfile,
} from './potential';
export { projectFileSchema, emptyProject, serializeProject, parseProject, type ParseResult } from './projectFile';
export { assembleSite, SITE_BUNDLE_SCHEMA, type SiteBundle, type BundleParcel, type BundleBuilding, type AssembleOptions } from './bundle';
export { facadeSamples, sunHours, type Prism, type FacadeSample } from './sunhours';
export { detectStreetEdges, cleanRing, withBoundary, blankSite, parseBoundary } from './boundary';
export { PARKING_GEOMETRY, PARKING_PLANNING, PARKING_DATA_STAND } from './parkingData';
export {
  parseXPlan, xplanToLaw, crsFromSrsName,
  type XPlanResult, type XPlanArea, type XPlanPlan, type XPlanPoint, type XPlanRing,
} from './xplan';
