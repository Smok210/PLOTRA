/**
 * Orchestration logic (module-contracts §4.10, §7; architektur-generator §4.19) with injected generator functions,
 * so that it can be tested with fake workers. The public entry point is orchestrator.ts (createGenerator).
 *
 *  generate(input): token = ++n · W0.prepare · W1..k.setPrepared · one job per skeleton, work stealing in skeleton
 *  order · partial selection ≈ 4 Hz · final = finalizeResult(sorted by jobKey) · late answers of old tokens ignored.
 */
import type { ScoreGroupId,
  Candidate, GenInput, GenProgress, GenResult, GenerationHandle, LibraryCertification, PreparedGeneration,
  ScoringPresetId, ScoreTermId, SkeletonJob, SkeletonJobResult, Variant, WorkerInitData,
} from '@/model';
import { SAFETY_RUN_FACTOR, jobSafetyBrake, rejection, resolveBudget, resolveProjectOptions, withRelaxationAsync } from '@/core';
import { WorkerDeadError, createPool, type WorkerPool } from './pool';
import type { CandidateFilter, FinalizeOptions, GenerateSyncOptions, PipelineCaches } from '@/gen/pipeline';

/** Generator functions used on the main thread (see deps.ts). */
export interface OrchestratorDeps {
  finalizeResult(prep: PreparedGeneration, results: readonly SkeletonJobResult[], lib: LibraryCertification | null, o: FinalizeOptions): GenResult;
  generateSync(input: GenInput, init: WorkerInitData, opts?: GenerateSyncOptions): GenResult;
  /** Konzept Schritt 1: mark a free-search result returned as the anchored fallback (fehlt in Test-Fakes). */
  markAnchorFallback?(free: GenResult, reason_de: string): GenResult;
  jobKeys(prep: PreparedGeneration): string[];
  newCaches(): PipelineCaches;
  /** Ergebnis-Hash an der vollständigen Variante (fehlt in Test-Fakes) */
  withResultHash?<T extends Variant>(v: T): T;
  rescore(vs: readonly Variant[], rules: WorkerInitData['rules'], preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>, o?: undefined, groupOverride?: Partial<Record<ScoreGroupId, number>>): Variant[];
  /** RFC 014 U4: loads the internal reference library on this thread (inline runner); absent in fakes */
  ensureReferenceLibrary?(): Promise<boolean>;
  /** Fixer 1: 'failed' ⇒ the inline run reports that it ran without the reference library */
  referenceLoadState?(): string;
  referenceLoadFailedDe?: string;
}

export interface GeneratorOptions {
  /** default min(4, hardwareConcurrency − 1), at least 1 */
  workers?: number;
  init: WorkerInitData;
  workerFactory?: () => Worker;
  /** tests / fallback: run generateSync on this thread */
  inline?: boolean;
  /**
   * Server (Performance 09.12.2026): mehrere Läufe gleichzeitig statt „ein neuer Lauf bricht den alten ab“. Die Skelett-Jobs aller Läufe
   * teilen sich die Worker über eine gemeinsame Schlange; der ältere Lauf geht vor, so wartet ein Lauf nie auf Jobs eines jüngeren.
   */
  concurrent?: boolean;
  /** Abstand der Zwischenauswahl (ms), Standard PARTIAL_INTERVAL_MS; der Server braucht sie nur für die Vorschau */
  partialIntervalMs?: number;
}

/** Optionen eines einzelnen Laufs (nicht serialisierbar: bleiben im Hauptthread, wo die Auswahl S19 läuft). */
export interface GenerateRunOptions {
  /** Host-Filter der Kandidaten vor der Auswahl (siehe FinalizeOptions.accept in gen/pipeline) */
  accept?: CandidateFilter;
}

export interface Generator {
  generate(input: GenInput, ro?: GenerateRunOptions): GenerationHandle;
  /** main thread, no workers, no regeneration */
  rescore(result: GenResult, preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>, groupOverride?: Partial<Record<ScoreGroupId, number>>): GenResult;
  dispose(): void;
}

/** Notice for selected variants whose full report could not be fetched from their worker (review round 2). */
export function slimNotice(n: number): string {
  return `Für ${n} Variante${n === 1 ? '' : 'n'} war der vollständige Prüfbericht nicht vom Worker abrufbar: bestandene Prüfungen fehlen, JSON- und Befund-Export sind gesperrt – bitte neu generieren.`;
}

/** Streaming interval of partial results (≈ 4 Hz). */
export const PARTIAL_INTERVAL_MS = 250;

const now = (): number => performance.now();
const epochNow = (): number => performance.timeOrigin + performance.now();

export function defaultWorkerCount(): number {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(4, hc - 1));
}

export class GenerationAbortedError extends Error {
  constructor() {
    super('Generierung abgebrochen');
    this.name = 'AbortError';
  }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface Run {
  token: number;
  cancelled: boolean;
  emit(p: GenProgress): void;
}

/** Handle plumbing shared by the pool and the inline runner. */
function makeHandle(token: number, body: (run: Run) => Promise<GenResult>, onCancel: () => void): GenerationHandle {
  const listeners = new Set<(p: GenProgress) => void>();
  const run: Run = {
    token,
    cancelled: false,
    emit(p) {
      if (run.cancelled) return;
      for (const l of [...listeners]) {
        try {
          l(p);
        } catch {
          /* a failing listener must not break the generation */
        }
      }
    },
  };
  let resolveFn!: (r: GenResult) => void;
  let rejectFn!: (e: unknown) => void;
  const result = new Promise<GenResult>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  result.catch(() => undefined); // consumers that ignore a cancelled run must not see an unhandled rejection
  // start asynchronously so that callers can subscribe to onProgress first
  void Promise.resolve()
    .then(() => body(run))
    .then(
      (r) => {
        if (!run.cancelled) resolveFn(r);
      },
      (e: unknown) => {
        if (!run.cancelled) rejectFn(e);
      },
    );
  return {
    token,
    result,
    onProgress(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    cancel() {
      if (run.cancelled) return;
      run.cancelled = true;
      onCancel();
      rejectFn(new GenerationAbortedError());
    },
  };
}

/** gleichzeitig aktive Läufe im Serverbetrieb (concurrent); muss unter KEEP_PREPARED (worker/api.ts, 8) bleiben */
export const MAX_ACTIVE_RUNS = 4;

export function createGeneratorWith(o: GeneratorOptions, loadDeps: () => Promise<OrchestratorDeps>, defaultFactory?: () => Worker): Generator {
  let deps: OrchestratorDeps | null = null;
  let depsP: Promise<OrchestratorDeps> | null = null;
  const getDeps = (): Promise<OrchestratorDeps> => {
    if (!depsP) {
      depsP = loadDeps().then((d) => (deps = d));
      depsP.catch(() => {
        depsP = null;
      });
    }
    return depsP;
  };
  void getDeps().catch(() => undefined); // preload (rescore is synchronous)

  let tokens = 0;
  let active: GenerationHandle | null = null;
  /** laufende Läufe (concurrent) und ihr Run-Objekt je Token (Abbruch: wartende Jobs aus der Schlange) */
  const live = new Set<GenerationHandle>();
  const runOf = new Map<number, Run>();
  let disposed = false;

  const rescore = (result: GenResult, preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>, groupOverride?: Partial<Record<ScoreGroupId, number>>): GenResult => {
    if (!deps) throw new Error('Neubewertung noch nicht möglich: Generatorfunktionen werden geladen.');
    return { ...result, variants: deps.rescore(result.variants, o.init.rules, preset, override, undefined, groupOverride) };
  };

  // ---------------------------------------------------------------------------------------------------- inline
  let inlineCaches: PipelineCaches | null = null;
  /** Host-Filter je Lauf (Token) */
  const accepts = new Map<number, CandidateFilter>();
  const acceptOf = (token: number): { accept?: CandidateFilter } => {
    const a = accepts.get(token);
    return a ? { accept: a } : {};
  };
  /** generateSync on this thread (o.inline, or fallback when no worker could be started / all workers died) */
  const runInline = async (run: Run, input: GenInput, note_de?: string): Promise<GenResult> => {
    const token = run.token;
    const d = await getDeps();
    inlineCaches ??= d.newCaches();
    const refFailed = resolveProjectOptions(input.options).referenceMode && (await d.ensureReferenceLibrary?.()) === false && d.referenceLoadState?.() === 'failed';
    run.emit({ token, phase: 'prepare', jobsDone: 0, jobsTotal: 0 });
    const t0 = now();
    const budget = resolveBudget(input.effort, input.budgetOverride);
    // per-job brake as in the workers (core.jobSafetyBrake), emergency deadline SAFETY_RUN_FACTOR × safetyMs
    const runDeadline = now() + SAFETY_RUN_FACTOR * budget.safetyMs;
    const r = d.generateSync(input, o.init, { token, caches: inlineCaches, ...acceptOf(token), brakeFor: () => jobSafetyBrake(runDeadline, budget.safetyMs, now) });
    const notes = [
      ...(note_de ? [rejection('select', 'worker-pool', 'INTERNAL', note_de)] : []),
      ...(refFailed ? [rejection('select', 'reference-library', 'INTERNAL', d.referenceLoadFailedDe ?? 'Referenzbibliothek nicht geladen – Ergebnis ohne Vorbilder')] : []),
    ];
    const rejections = notes.length ? [...r.rejections, ...notes] : r.rejections;
    const final: GenResult = { ...r, rejections, stats: { ...r.stats, elapsedMs: Math.round(now() - t0) } };
    run.emit({ token, phase: 'final', jobsDone: final.stats.skeletons, jobsTotal: final.stats.skeletons, partial: final });
    return final;
  };

  if (o.inline) {
    return {
      generate(input, ro) {
        if (disposed) throw new Error('Generator wurde beendet.');
        active?.cancel();
        const token = ++tokens;
        accepts.delete(token - 1);
        if (ro?.accept) accepts.set(token, ro.accept);
        const h = makeHandle(token, (run) => runInline(run, input), () => undefined);
        active = h;
        return h;
      },
      rescore,
      dispose() {
        disposed = true;
        active?.cancel();
      },
    };
  }

  // ---------------------------------------------------------------------------------------------------- pool
  const factory = o.workerFactory ?? defaultFactory;
  if (!factory) throw new Error('createGenerator: keine Worker-Fabrik angegeben.');
  let pool: WorkerPool | null = null;
  let poolError = '';
  try {
    pool = createPool(o.workers ?? defaultWorkerCount(), factory);
  } catch (e) {
    // e.g. a browser without module workers: new Worker(…, { type: 'module' }) throws synchronously
    poolError = errorText(e);
    console.error('[BKG-H] Rechen-Worker konnten nicht gestartet werden – Berechnung im Hauptthread', e);
  }
  const FALLBACK_NOTE = 'Rechen-Worker nicht startbar – Ergebnis im Hauptthread berechnet (langsamer).';
  /** every worker died (load error, crash): the handle rejects with a German message that the store shows */
  const allDead = (): Error => new Error('Alle Rechen-Worker sind ausgefallen (Lade- oder Laufzeitfehler im Worker). Bitte die Seite neu laden; tritt der Fehler erneut auf, einen aktuellen Browser verwenden.');
  /**
   * Gemeinsame Schlange der Skelett-Jobs (Performance 09.12.2026). Jeder freie Worker nimmt den ältesten wartenden Job; ein Job eines
   * ausgefallenen Workers kommt vorn wieder hinein. Die Not-Zeitgrenze eines Laufs (SAFETY_RUN_FACTOR × safetyMs) beginnt mit seinem
   * ersten gestarteten Job – wie im Einzelbetrieb, wo der erste Job sofort startet.
   */
  type JobOutcome = { ok: true; r: SkeletonJobResult; i: number } | { ok: false; e: unknown; i: number };
  interface QJob { run: Run; job: SkeletonJob; st: { deadline: number | null; safetyMs: number }; settle: (o: JobOutcome | null) => void }
  const jq: QJob[] = [];
  const busy = new Set<number>();
  const pumpJobs = (): void => {
    const p = pool;
    if (!p) return;
    if (!p.aliveIndices().length) {
      // alle Worker ausgefallen: die wartenden Jobs enden (der Lauf meldet allDead)
      for (const q of jq.splice(0)) q.settle(null);
      return;
    }
    for (const i of p.aliveIndices()) {
      if (busy.has(i)) continue;
      let q = jq.shift();
      while (q && q.run.cancelled) { q.settle(null); q = jq.shift(); }
      if (!q) return;
      const cur = q;
      busy.add(i);
      // gleichzeitige Läufe teilen sich die Worker: die Not-Zeitgrenze wächst mit der Zahl der Läufe, die beim Start mitrechnen, damit
      // sie nicht früher greift als im Einzelbetrieb (die Grenze je Job, safetyMs ab Jobbeginn im Worker, bleibt unverändert)
      cur.st.deadline ??= epochNow() + SAFETY_RUN_FACTOR * cur.st.safetyMs * Math.max(1, live.size);
      p.call(i, 'solveSkeletonJob', { ...cur.job, safetyDeadline: cur.st.deadline }).then(
        (r) => { busy.delete(i); cur.settle({ ok: true, r, i }); pumpJobs(); },
        (e: unknown) => {
          busy.delete(i);
          if (e instanceof WorkerDeadError || !p.alive(i)) {
            jq.unshift(cur); // ein anderer Worker übernimmt
            console.error(`[BKG-H] Rechen-Worker ${i + 1} ausgefallen – Skelett-Job ${cur.job.jobKey} wird neu verteilt`, e);
          } else cur.settle({ ok: false, e, i });
          pumpJobs();
        },
      );
    }
  };
  /** wartende Jobs eines abgebrochenen Laufs sofort aus der Schlange */
  const purgeRun = (run: Run): void => {
    for (let n = jq.length - 1; n >= 0; n--) if (jq[n]!.run === run) jq.splice(n, 1)[0]!.settle(null);
  };
  let initP: Promise<void> | null = null;
  /** init on every living worker; a worker whose init rejects is marked dead (no retry loop) */
  const ensureInit = (p: WorkerPool): Promise<void> => {
    if (!initP) {
      initP = Promise.all(p.aliveIndices().map((i) => p.call(i, 'init', o.init).then(
        () => undefined,
        (e: unknown) => p.markDead(i, `Initialisierung fehlgeschlagen (${errorText(e)})`),
      ))).then(() => undefined);
    }
    return initP;
  };
  /** calls m on the first living worker; a dead worker is skipped. Returns null if none is alive. */
  const callFirstAlive = async <T>(p: WorkerPool, fn: (i: number) => Promise<T>): Promise<{ i: number; r: T } | null> => {
    for (const i of p.aliveIndices()) {
      try {
        return { i, r: await fn(i) };
      } catch (e) {
        if (e instanceof WorkerDeadError || !p.alive(i)) continue;
        throw e;
      }
    }
    return null;
  };

  /** replaces the slim selected variants by the full candidates kept in the owning workers (fetchCandidates) */
  const withFullVariants = async (p: WorkerPool, token: number, final: GenResult, ownerOf: Map<string, number>, d: OrchestratorDeps): Promise<GenResult> => {
    const byWorker = new Map<number, string[]>();
    for (const v of final.variants) {
      const w = ownerOf.get(v.id);
      if (w === undefined || !p.alive(w)) continue;
      byWorker.set(w, [...(byWorker.get(w) ?? []), v.id]);
    }
    const fullById = new Map<string, Candidate>();
    await Promise.all([...byWorker.entries()].map(async ([w, ids]) => {
      try {
        for (const c of await p.call(w, 'fetchCandidates', token, ids)) fullById.set(c.variant.id, c);
      } catch (e) {
        // older worker API or a dead worker: keep the slim variant (report without passed findings)
        console.warn('[floorplan] Vollständige Varianten nicht abrufbar', e);
      }
    }));
    const missing = final.variants.filter((v) => !fullById.has(v.id)).length;
    const variants = final.variants.map((v) => {
      const c = fullById.get(v.id);
      const h = <T extends Variant>(x: T): T => d.withResultHash?.(x) ?? x;
      if (!c) return h(v);
      const { flags: _f, ...rest } = c.variant;
      void _f;
      return h({ ...rest, rank: v.rank, flags: v.flags });
    });
    // review round 2: a slim variant (report.passed emptied) must not pass silently as a complete result
    const profile = missing ? { ...final.profile, warnings_de: [...final.profile.warnings_de, slimNotice(missing)] } : final.profile;
    return { ...final, variants, profile };
  };

  /**
   * Höchstens MAX_ACTIVE_RUNS Läufe gleichzeitig vorbereitet und in der Schlange (concurrent): die Worker behalten KEEP_PREPARED (api.ts)
   * Vorbereitungen – mehr aktive Läufe würden ältere verdrängen. Weitere warten in Startreihenfolge.
   */
  let activeRuns = 0;
  const waiting: (() => void)[] = [];
  const acquire = async (run: Run): Promise<void> => {
    if (!o.concurrent) return;
    if (activeRuns < MAX_ACTIVE_RUNS) { activeRuns++; return; }
    await new Promise<void>((res) => waiting.push(res));
    if (run.cancelled) { release(); throw new GenerationAbortedError(); }
  };
  const release = (): void => {
    if (!o.concurrent) return;
    const next = waiting.shift();
    if (next) next(); // der Platz geht direkt weiter
    else activeRuns--;
  };
  const body = async (run: Run, input: GenInput): Promise<GenResult> => {
    if (!pool) return runInline(run, input, `${FALLBACK_NOTE} (${poolError})`);
    await acquire(run);
    try {
      return await bodyPool(run, input);
    } finally {
      release();
    }
  };
  const bodyPool = async (run: Run, input: GenInput): Promise<GenResult> => {
    if (!pool) return runInline(run, input, `${FALLBACK_NOTE} (${poolError})`);
    const p = pool;
    const token = run.token;
    const t0 = now();
    const d = await getDeps();
    await ensureInit(p);
    if (run.cancelled) throw new GenerationAbortedError();
    if (!p.aliveIndices().length) throw allDead();
    run.emit({ token, phase: 'prepare', jobsDone: 0, jobsTotal: 0 });
    const prepAt = await callFirstAlive(p, (i) => p.call(i, 'prepare', input, token));
    if (run.cancelled) throw new GenerationAbortedError();
    if (!prepAt) throw allDead();
    const prep = prepAt.r;
    const libP: Promise<LibraryCertification | null> = p.call(prepAt.i, 'certifyLibrary', prep.profile).catch(() => null);

    if (!prep.precheck.ok || prep.skeletons.length === 0) {
      const final = d.finalizeResult(prep, [], await libP, { token, done: true, elapsedMs: Math.round(now() - t0), ...acceptOf(token) });
      run.emit({ token, phase: 'final', jobsDone: 0, jobsTotal: 0, partial: final });
      return final;
    }

    await Promise.all(p.aliveIndices().filter((i) => i !== prepAt.i).map((i) => p.call(i, 'setPrepared', prep).catch((e: unknown) => {
      p.markDead(i, `Vorbereitung nicht übernommen (${errorText(e)})`);
    })));
    const keys = d.jobKeys(prep);
    // emergency deadline of the whole run; each job is braked after safetyMs of its own (worker api, jobSafetyBrake). Im gemeinsamen
    // Plan beginnt sie mit dem ersten gestarteten Job des Laufs (pumpJobs)
    const st = { deadline: null as number | null, safetyMs: prep.budget.safetyMs };
    const jobs: SkeletonJob[] = prep.skeletons.map((sk, i) => ({ token, jobKey: keys[i] as string, skeletonId: sk.id, budget: prep.budget, safetyDeadline: 0 }));
    const results: SkeletonJobResult[] = [];
    const ownerOf = new Map<string, number>();
    const skipped: string[] = [];
    let done = 0;
    let dirty = false;
    let lost = false;
    run.emit({ token, phase: 'skeletons', jobsDone: 0, jobsTotal: jobs.length });

    const onOutcome = (job: SkeletonJob, o: JobOutcome | null): void => {
      if (!o) { if (!run.cancelled) lost = true; return; }
      if (o.ok) {
        if (o.r.token === token) { // late answers of other tokens are ignored
          results.push(o.r);
          for (const c of o.r.candidates) if (!ownerOf.has(c.variant.id)) ownerOf.set(c.variant.id, o.i);
        }
      } else {
        // internal error (e.g. InvariantError) – keep the other skeletons, report the failure
        console.error(`[BKG-H] Skelett-Job ${job.jobKey} fehlgeschlagen`, o.e);
        skipped.push(job.jobKey);
        results.push({
          token, jobKey: job.jobKey, candidates: [],
          rejections: [rejection('select', job.jobKey, 'INTERNAL', `Interner Fehler im Skelett-Job: ${errorText(o.e)}`)],
          stats: { skippedSkeletons: [job.jobKey] },
        });
      }
      done++;
      dirty = true;
      run.emit({ token, phase: 'skeletons', jobsDone: done, jobsTotal: jobs.length });
    };
    const timer = setInterval(() => {
      if (!dirty || run.cancelled) return;
      dirty = false;
      try {
        run.emit({ token, phase: 'skeletons', jobsDone: done, jobsTotal: jobs.length, partial: d.finalizeResult(prep, results, null, { token, done: false, skippedSkeletons: skipped, hashes: false }) });
      } catch (e) {
        console.error('[BKG-H] Teilauswahl fehlgeschlagen', e);
      }
    }, o.partialIntervalMs ?? PARTIAL_INTERVAL_MS);
    try {
      // Jobs in Skelett-Reihenfolge in die gemeinsame Schlange (hinter die Jobs älterer Läufe)
      await Promise.all(jobs.map((job) => new Promise<void>((res) => {
        jq.push({ run, job, st, settle: (oc) => { onOutcome(job, oc); res(); } });
      }).catch(() => undefined)).concat([Promise.resolve().then(pumpJobs)]));
    } finally {
      clearInterval(timer);
    }
    if (run.cancelled) throw new GenerationAbortedError();
    if (lost) throw allDead(); // every worker died mid-run
    const sel = d.finalizeResult(prep, results, await libP, { token, done: true, elapsedMs: Math.round(now() - t0), skippedSkeletons: skipped, hashes: false, ...acceptOf(token) });
    const final = await withFullVariants(p, token, sel, ownerOf, d);
    if (run.cancelled) throw new GenerationAbortedError();
    run.emit({ token, phase: 'final', jobsDone: done, jobsTotal: jobs.length, partial: final });
    return final;
  };

  return {
    generate(input, ro) {
      if (disposed) throw new Error('Generator wurde beendet.');
      if (!o.concurrent) active?.cancel(); // one active generation per generator (Browser); der Server rechnet mehrere zugleich
      const token = ++tokens;
      if (!o.concurrent) accepts.delete(token - 1);
      if (ro?.accept) accepts.set(token, ro.accept);
      // Lockerungsleiter (core/relax): a run without a variant is repeated with the lowest-priority parameter relaxed.
      // Konzept Schritt 1 (Rückfall auf freie Suche, nicht verhandelbar) – jetzt AUCH auf dem Produktions-/Worker-Pfad
      // (host/index.ts createServerGenerator → createNodeGenerator → dieser Orchestrator), nicht nur in generateSync:
      // endet der verankerte Lauf (nach der Lockerungsleiter) mit 0 Varianten und precheck ok, wird ohne die Teilung neu
      // erzeugt und das (markierte) Ergebnis zurückgegeben. Der Inline-Runner läuft über generateSync und hat den Rückfall
      // bereits – die zweite Erzeugung greift daher nur auf dem Pool-Pfad. Ergebnis ist nie leer, nur weil eine Teilung
      // gesetzt war. Nach Abschluss (async Handle), damit Streaming/Zwischenergebnisse unberührt bleiben.
      const runFor = (run: Run, i: GenInput): Promise<GenResult> => (pool ? withRelaxationAsync(i, (x) => body(run, x)) : body(run, i));
      const h = makeHandle(token, async (run) => {
        runOf.set(token, run);
        const r = await runFor(run, input);
        if (!input.anchoredDivision || input.noFreeFallback || !r.precheck.ok || r.variants.length > 0) return r;
        const d = await getDeps();
        if (!d.markAnchorFallback) return r;
        const free = await runFor(run, { ...input, anchoredDivision: undefined });
        return free.variants.length > 0
          ? d.markAnchorFallback(free, 'Grundgerüst/Teilung oder Grundrisse der Felder auch nach Lockerung nicht lösbar')
          : r;
      }, () => {
        if (!pool) return;
        const rr = runOf.get(token);
        if (rr) purgeRun(rr);
        for (const i of pool.aliveIndices()) pool.call(i, 'cancel', token).catch(() => undefined);
      });
      active = h;
      live.add(h);
      void h.result.finally(() => { live.delete(h); runOf.delete(token); if (o.concurrent) accepts.delete(token); }).catch(() => undefined);
      return h;
    },
    rescore,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const h of [...live]) h.cancel();
      active?.cancel();
      pool?.dispose();
    },
  };
}

