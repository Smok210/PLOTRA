/**
 * gen/floor (A4) – S1 Plattenanalyse, S2 Vorprüfung, S3 Kern-Bausteine/Erschließungsgrammatik/Skelette,
 * S4/S13 Segment-DP, S5 Schachtplan, S6 Slot-Kontexte (module-contracts §4.6, architektur-generator §4.2–4.7).
 */
export { analysePlate } from './plate';
export { precheck } from './precheck';
export { buildCoreBaustein, coreKindsFor } from './coreBaustein';
export { FLOOR_PRODUCTIONS, type FloorProduction, type FloorGuardCtx } from './floorGrammar';
export { enumerateSkeletons } from './skeleton';
export { partitionSkeleton, partitionFromFields, projectAnchor, calibrateKNet, DEFAULT_KNET, slotBanKey, type PartitionOptions } from './segmentDP';
export { addOwnWetShafts, planShafts, planShaftsAtWet, type ShaftPlanVariant } from './shafts';
export { buildSlotContexts, canonicalizeContext } from './context';
