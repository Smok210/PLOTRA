/**
 * Implementation of GeneratorWorkerApi (module-contracts §4.10, §7). Runs inside a worker (gen.worker.ts) or,
 * for tests, behind a MessageChannel in the same thread. Each instance owns its memo caches; because context
 * seeds depend only on (input.seed, cacheKey), cache hits are bit-identical to recomputation.
 */
import type { Candidate, DeriveResult, GeneratorWorkerApi, Id, PreparedGeneration, SkeletonJobResult, WorkerInitData } from '@/model';
import { jobSafetyBrake, rejection, resolveProjectOptions, type SafetyBrake } from '@/core';
import { initLibraryErrors, libraryFor, newCaches, prepare, solveSkeleton } from '@/gen/pipeline';
import { REFERENCE_LOAD_FAILED_DE, ensureReferenceLibrary, referenceLoadState } from './referenceData';

/** Number of prepared generations kept per worker (older tokens are dropped). 8 (Performance 09.12.2026): der Server rechnet mehrere Läufe zugleich (orchestratorCore concurrent) – jeder braucht seinen Stand bis zum Ende. */
const KEEP_PREPARED = 8;

/** Wall clock of this thread in epoch ms (comparable across workers; used for the safety deadline only). */
const epochNow = (): number => performance.timeOrigin + performance.now();

/**
 * Worker API plus the transfer optimisation of round 1 (engineering review): solveSkeletonJob returns SLIM
 * candidates (report.passed emptied – ≈ 55 % of a candidate, never read by selection or the partial display) and
 * keeps the full candidates per token; the orchestrator fetches the full versions of the ≤ n selected variants
 * with fetchCandidates(). Everything selectVariants reads (score, ids, decisionPath, floor) is sent unchanged, so the
 * selection is identical to generateSync.
 */
export interface WorkerApi extends GeneratorWorkerApi {
  /** full candidates of a solved token by variant id (unknown ids are skipped) */
  fetchCandidates(token: number, ids: Id[]): Promise<Candidate[]>;
}

/** Candidate without the payload that only the selected variants need (report.passed). */
export function slimCandidate(c: Candidate): Candidate {
  const v = c.variant;
  return { ...c, variant: { ...v, report: { ...v.report, passed: [] } } };
}

export interface WorkerApiOptions {
  /** Memo der Wohnungs-Ableitungen (Standard: Arbeitsspeicher); der Node-Rechenprozess übergibt einen persistenten Speicher */
  derive?: Map<string, DeriveResult>;
}

export function createWorkerApi(o: WorkerApiOptions = {}): WorkerApi {
  let init: WorkerInitData | null = null;
  const base = newCaches();
  const caches = o.derive ? { ...base, derive: o.derive } : base;
  const prepared = new Map<number, PreparedGeneration>();
  const cancelled = new Set<number>();
  /** full candidates per token (same retention as `prepared`) */
  const full = new Map<number, Map<Id, Candidate>>();

  const need = (): WorkerInitData => {
    if (!init) throw new Error('Generator-Worker nicht initialisiert (init() fehlt).');
    return init;
  };
  const keep = (prep: PreparedGeneration) => {
    prepared.set(prep.token, prep);
    const tokens = [...prepared.keys()].sort((a, b) => a - b);
    while (tokens.length > KEEP_PREPARED) prepared.delete(tokens.shift() as number);
    for (const t of [...full.keys()]) if (!prepared.has(t)) full.delete(t);
  };

  return {
    async init(data) {
      init = data;
      caches.derive.clear();
      caches.library.clear();
      try {
        return { libraryErrors: initLibraryErrors(data, caches) };
      } catch (e) {
        // the worker stays usable; certification is retried per profile in solveSkeletonJob/certifyLibrary
        return { libraryErrors: [rejection('certify', 'library', 'LIBRARY', `Musterbibliothek nicht zertifizierbar: ${e instanceof Error ? e.message : String(e)}`)] };
      }
    },
    async prepare(input, token) {
      const prep = prepare(input, need(), token);
      keep(prep);
      return prep;
    },
    async setPrepared(prep) {
      keep(prep);
    },
    async solveSkeletonJob(job): Promise<SkeletonJobResult> {
      if (cancelled.has(job.token)) return { token: job.token, jobKey: job.jobKey, candidates: [], rejections: [], stats: { skippedSkeletons: [job.jobKey] } };
      const prep = prepared.get(job.token);
      if (!prep) throw new Error(`Generierung ${job.token} ist in diesem Worker nicht vorbereitet.`);
      // RFC 014 U4: the reference library is loaded lazily, before the first job that needs it
      const refFailed = resolveProjectOptions(prep.input.options).referenceMode && !(await ensureReferenceLibrary()) && referenceLoadState() === 'failed';
      // job.safetyDeadline is the epoch-ms emergency deadline of the whole run (performance.timeOrigin +
      // performance.now() of the orchestrator); the job itself gets safetyMs from its start (core.jobSafetyBrake)
      const timed = jobSafetyBrake(job.safetyDeadline, job.budget.safetyMs, epochNow);
      const brake: SafetyBrake = {
        hit: () => cancelled.has(job.token) || timed.hit(),
        get wasHit() {
          return timed.wasHit || cancelled.has(job.token);
        },
      };
      const r = solveSkeleton({ ...prep, budget: job.budget }, need(), job.skeletonId, caches, brake);
      let store = full.get(job.token);
      if (!store) full.set(job.token, (store = new Map()));
      for (const c of r.candidates) if (!store.has(c.variant.id)) store.set(c.variant.id, c);
      // Fixer 1: a failed library load is never silent (the other workers may have the library)
      const rejections = refFailed ? [...r.rejections, rejection('select', 'reference-library', 'INTERNAL', REFERENCE_LOAD_FAILED_DE)] : r.rejections;
      return { ...r, rejections, token: job.token, jobKey: job.jobKey, candidates: r.candidates.map(slimCandidate) };
    },
    async fetchCandidates(token, ids) {
      const store = full.get(token);
      if (!store) return [];
      return ids.flatMap((id) => {
        const c = store.get(id);
        return c ? [c] : [];
      });
    },
    async certifyLibrary(profile) {
      return libraryFor(need(), profile, caches);
    },
    async cancel(token) {
      cancelled.add(token);
      prepared.delete(token);
      full.delete(token);
    },
  };
}
