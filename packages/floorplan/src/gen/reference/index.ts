/**
 * gen/reference – Referenzmodus (RFC 014 U4, WP-E9; NUR interner Testgenerator). Layer 4.5: uses gen/unit
 * (deriveFixedLayout, instanceIntents), is used by gen/pipeline. Library loading is the worker's job
 * (worker/referenceData.ts); gen/ only reads the registry.
 */
export {
  decodeReferenceLibrary, referenceLibrary, referenceMemoTag, setReferenceLibrary, toReferenceLibraryFile, toReferenceRecord, ReferenceLibraryError, REFERENCE_SCHEMA,
  type RefRoom, type RefUnit, type ReferenceLibrary,
} from './library';
export { lageOf, orientations, retrieve, slotView, type Orientation, type Retrieved, type SlotView } from './retrieve';
export { axisMap, clusterEdges, orientUnit, rasterise, toRef, type AxisMap, type CellGrid, type OrientedUnit } from './adapt';
export { classOf, countsCompatible, instanceInfo, matchInstance, type MatchResult } from './match';
export { deriveReference, referenceSourceOf, withReferences, type ReferenceDeriveResult } from './derive';
