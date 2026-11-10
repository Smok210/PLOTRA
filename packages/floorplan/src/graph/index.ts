/**
 * src/graph (A3) – template expansion, certification, canonical hashing, contract binding, space syntax,
 * graph extraction, fidelity, floor graph and escape distances (module-contracts §4.5); JSON exchange format,
 * external certification and graph edit distance for the data pipeline (datensaetze-integration §2.6, AP-9).
 * Layer L3: imports only model, core, geom (never rules).
 */
export { templateFor } from './templates';
export { type ChoicePoint, choicePoints, expandTemplate, templateEdges, mergedType, mergePatternOf, EXTENSION_SURPLUS_M2, DEFAULT_MAX_INSTANCES } from './expand';
export { certify, certifyInstances, certifyAccessGraph, defaultExpandOptions, LIBRARY_MAX_INSTANCES, toCertifiedInstance, accessGraphToInstance, accessGraphIdMap } from './certify';
export { applyVariant, expandWithVariants, variantIds, VARIANT_ID_RE } from './variants';
export { wlHash, edgeSignature, instanceWlHash, instanceEdgeSignature } from './canon';
export { graphFromContract, bindContracts, certifyLibrary } from './contract';
export { spaceSyntax, graphSoftScore } from './syntax';
export { extractUnitGraphs, attachUnitGraphs, topologyHashOf, labelPoint, EXT_NODE_ID } from './extract';
export { graphFidelity } from './fidelity';
export { floorGraphTemplate, buildFloorGraph, escapeDistances, OUTSIDE_ID, stairNodeId, liftNodeId } from './floor';
export { typedGed, gedLowerBound, gedSimilarity, graphSize, nearestByGed, type TypedGraph, type GedOptions, type GedResult, type NearestResult } from './ged';
export {
  UNIT_GRAPH_SCHEMA, unitGraphJsonSchema, parseUnitGraph, unitGraphToInstance, unitGraphFromInstance, unitGraphFromAccessGraph,
  stringifyUnitGraph, type UnitGraphJson, type UnitGraphNodeInfo, type ParseUnitGraphResult,
} from './io';
export {
  CERT_VERDICT_SCHEMA, EXTERNAL_NOT_CHECKED, makeExternalCertifier, type ExternalVerdict, type ExternalBinding, type ExternalCertifier,
  type ExternalCertifierOptions,
} from './external';
