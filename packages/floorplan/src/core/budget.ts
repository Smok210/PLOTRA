/**
 * Work budgets (deterministic, counted in work units) and the time-based safety brake.
 * This file is the ONLY place in core where wall-clock time may be read (module-contracts §0.5).
 */

export interface WorkCounter {
  /** Consumes n units (default 1). Returns false – and consumes nothing – once the limit would be exceeded. */
  spend(n?: number): boolean;
  readonly used: number;
  readonly limit: number;
  /** true once used ≥ limit or a spend() was refused */
  readonly exhausted: boolean;
}

export function workCounter(limit: number): WorkCounter {
  if (!(limit >= 0) || !Number.isFinite(limit)) throw new RangeError(`workCounter: ungültiges Limit ${limit}`);
  let used = 0;
  let refused = false;
  return {
    spend(n = 1): boolean {
      if (n < 0 || !Number.isFinite(n)) throw new RangeError(`workCounter.spend: ungültige Menge ${n}`);
      if (used + n > limit) {
        refused = true;
        return false;
      }
      used += n;
      return true;
    },
    get used() {
      return used;
    },
    get limit() {
      return limit;
    },
    get exhausted() {
      return refused || used >= limit;
    },
  };
}

export interface SafetyBrake {
  /** true once the deadline has passed (sticky). */
  hit(): boolean;
  readonly wasHit: boolean;
}

const defaultNow = (): number => performance.now();

/**
 * Safety brake against runaway computations. `deadline` is absolute on the `now` clock
 * (default performance.now()). If it fires, results are flagged aborted ("nicht reproduzierbar").
 */
export function safetyBrake(deadline: number, now: () => number = defaultNow): SafetyBrake {
  let wasHit = false;
  return {
    hit(): boolean {
      if (!wasHit && now() >= deadline) wasHit = true;
      return wasHit;
    },
    get wasHit() {
      return wasHit;
    },
  };
}

/**
 * Fixer round 1 (review Phase B): the safety brake is per skeleton job. A job is cut when IT runs longer than
 * `safetyMs` (jobStart + safetyMs), or when the whole run exceeds SAFETY_RUN_FACTOR × safetyMs (emergency, the
 * orchestrator's `SkeletonJob.safetyDeadline`). With one deadline shared by all jobs, a pool with 1 worker (or the
 * inline fallback) truncated the later jobs that 4 workers still finished – different variant lists for the same
 * input. Now a truncation depends only on the job itself (and the brake marks every variant aborted).
 */
export const SAFETY_RUN_FACTOR = 4;

/** Brake for one skeleton job: hit at min(run deadline, start of this job + safetyMs). */
export function jobSafetyBrake(runDeadline: number, safetyMs: number, now: () => number = defaultNow): SafetyBrake {
  return safetyBrake(Math.min(runDeadline, now() + safetyMs), now);
}


/**
 * Zeitmessung je Pipeline-Stufe (nur Diagnose/Benchmark). Geht NIE in ein Ergebnis oder einen Hash ein: der Zeitmesser
 * wird von außen übergeben und nur vom Aufrufer gelesen. Verschachtelte Stufen zählen in beiden Stufen.
 */
export interface StageTimer {
  readonly ms: Record<string, number>;
  readonly calls: Record<string, number>;
  time<T>(stage: string, f: () => T): T;
}

export function stageTimer(now: () => number = defaultNow): StageTimer {
  const ms: Record<string, number> = {};
  const calls: Record<string, number> = {};
  return {
    ms,
    calls,
    time<T>(stage: string, f: () => T): T {
      const t0 = now();
      try {
        return f();
      } finally {
        ms[stage] = (ms[stage] ?? 0) + (now() - t0);
        calls[stage] = (calls[stage] ?? 0) + 1;
      }
    },
  };
}

/** Zeitmesser ohne Uhr: ruft nur f auf (Standard, wenn keine Messung gewünscht ist). */
export const NO_TIMER: StageTimer = { ms: {}, calls: {}, time: <T>(_stage: string, f: () => T): T => f() };
