// RFC 026: Massenstudie (L4) – Erzeugung, Prüfung, Übergabe an den Grundriss-Generator.
export {
  generateMassings, evaluateMassing, buildableEnvelope, withCores, withParking, stackedSetbackFor, DEFAULT_MASSING_OPTIONS, TYPOLOGY_LABEL_DE, type MassingOptions, type MassingResult, type EvalContext,
} from './generate';
export { storeyPartsOf, storeyProgramsOf, fixedCoresFor, coresFromPlan, planToSite, type StoreyPart } from './program';
export { coresFor, CORE_W, CORE_W_LIFT, CORE_D, ESCAPE_MAX_M, type CorePlan } from './cores';
export { layoutParking, STALL_W, STALL_L, AISLE, RAMP_W, RAMP_L, COST_TG_PER_SPACE, COST_SURFACE_PER_SPACE, type ParkingOptions } from './parking';
