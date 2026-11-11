/**
 * Generator functions the main thread needs (merge + selection, inline runner, re-scoring). Loaded lazily by the
 * orchestrator (dynamic import) so that the UI bundle only pulls the pipeline when a generation starts.
 */
import { finalizeResult, generateSync, jobKeys, markAnchorFallback, newCaches, withResultHash } from '@/gen/pipeline';
import { rescore } from '@/score';
import type { OrchestratorDeps } from './orchestratorCore';
import { REFERENCE_LOAD_FAILED_DE as referenceLoadFailedDe, ensureReferenceLibrary, referenceLoadState } from './referenceData';

export const deps: OrchestratorDeps = { finalizeResult, generateSync, markAnchorFallback, jobKeys, newCaches, withResultHash, rescore, ensureReferenceLibrary, referenceLoadState, referenceLoadFailedDe };
