// @plotra/planedit – gemeinsamer Kern des Grundriss-Editors (Dok. 57 E4) für Browser und Server.
// Einzelne Module sind auch als Unterpfade erreichbar (z. B. '@plotra/planedit/planEdit'); hier die Schnittstelle für die API.

export type { PlanOp, PlanOpName, PlanEdit } from './planEditTypes.js';
export type { FpModel, FpModelFurniture, FpModelPt, FpModelRoom, FpModelWall, FpRoom, FpUnit, FpUnitType, FpVariant, PtM } from './floorPlanDto.js';
export { parseFpModel, fpModelToBuilding, fpWallPoint } from './floorPlanDto.js';
export { applyPlanOps, compactOps, checkPlanEdit, PlanOpsTimeout, type ApplyPlanOpsOptions, type PlanEditResult, type PlanIssue } from './planEdit.js';
export { withModelAreas } from './planAreas.js';
export { withEditedMetrics, planMetrics } from './planMetrics.js';
export { replayPlanEdit, PlanReplayError, type PlanReplay, type ReplayLimits, type ReplayErrorCode } from './replay.js';
export { compareVariants, diffPlanRooms, RESIZE_MIN_M2, type PlanRoomDiff, type PlanState, type RoomRef, type FurnitureRef, type VariantComparison } from './compare.js';
export { checkFacades, type FacadeIssue } from './planFacade.js';
export { checkAccessibility, minWidth, type AccessIssueCode } from './planAccess.js';
export { roomMoveCandidates, roomMoveOps, roomMinArea, roomMinWidth, type RoomMoveCand, type RoomMoveCandidate, type RoomSwapCandidate, type RoomMoveCandidates, type RoomMoveConflict, type RoomMoveNote, type RoomMoveReason } from './planRoomMove.js';
export { roomDragPlan, roomDragStep, tidyFurniture, type RoomDragStep, type NewId } from './planRoomDrag.js';
export {
  agentBase, agentPlanRun, planStateOf, describePlan, planActions, summarizeChange, planRefMarks, resolveRoom, resolveWall, roomNumber, roomTypeOf, unitRef, aiGroup, isAiGroup,
  parseCompass, compassOf, modelDirToWorld, worldDirToModel, PlanRefError,
  type PlanState as AgentPlanState, type PlanAction, type PlanActionWithScope, type ActionOutcome, type PlanDescription, type DescribeOptions, type ChangeSummary, type PlanRefMark, type AgentRunInput, type AgentRunOutput,
} from './planAgent.js';
