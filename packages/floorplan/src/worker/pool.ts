/**
 * Worker pool over Comlink (module-contracts §4.10). `factory` may return a real Worker or any Comlink endpoint
 * (tests use MessageChannel ports). call(i, …) addresses worker i; scheduling (work stealing) lives in the
 * orchestrator.
 *
 * Failure handling: a worker whose module fails to load or that dies mid-job only fires an 'error' (or
 * 'messageerror') event – Comlink would leave every pending call unresolved. The pool listens for both events,
 * marks the worker dead and rejects its in-flight and all later calls with WorkerDeadError, so that the
 * orchestrator can reschedule the job or fall back to the inline runner instead of hanging forever.
 */
import * as Comlink from 'comlink';
import type { WorkerApi as GeneratorWorkerApi } from './api';

export interface WorkerPool {
  size: number;
  call<K extends keyof GeneratorWorkerApi>(i: number, m: K, ...a: Parameters<GeneratorWorkerApi[K]>): ReturnType<GeneratorWorkerApi[K]>;
  /** false once the worker fired 'error'/'messageerror' or was marked dead */
  alive(i: number): boolean;
  /** indices of the living workers (ascending) */
  aliveIndices(): number[];
  /** marks a worker dead (e.g. init failed) and rejects its in-flight calls */
  markDead(i: number, reason_de: string): void;
  dispose(): void;
}

/** A call addressed a worker that failed to start or crashed. */
export class WorkerDeadError extends Error {
  readonly workerIndex: number;
  constructor(workerIndex: number, reason_de: string) {
    super(`Rechen-Worker ${workerIndex + 1} ist ausgefallen: ${reason_de}`);
    this.name = 'WorkerDeadError';
    this.workerIndex = workerIndex;
  }
}

type Closable = { terminate?: () => void; close?: () => void };
type Listenable = { addEventListener?: (t: string, l: (e: Event) => void) => void };

const eventText = (e: Event): string => {
  const msg = (e as Partial<ErrorEvent>).message;
  if (typeof msg === 'string' && msg) return msg;
  return e.type === 'messageerror' ? 'Nachricht nicht lesbar (messageerror)' : 'Skript- oder Ladefehler im Worker';
};

export function createPool(n: number, factory: () => Worker): WorkerPool {
  const size = Math.max(1, Math.trunc(n));
  const endpoints = Array.from({ length: size }, () => factory());
  const remotes = endpoints.map((w) => Comlink.wrap<GeneratorWorkerApi>(w as unknown as Comlink.Endpoint));
  const dead: (WorkerDeadError | null)[] = endpoints.map(() => null);
  const inflight: Set<(e: unknown) => void>[] = endpoints.map(() => new Set());
  let disposed = false;

  const markDead = (i: number, reason_de: string): void => {
    if (dead[i] || disposed) return;
    const err = new WorkerDeadError(i, reason_de);
    dead[i] = err;
    for (const rej of [...(inflight[i] ?? [])]) rej(err);
    inflight[i]?.clear();
  };

  endpoints.forEach((w, i) => {
    const l = w as unknown as Listenable;
    if (typeof l.addEventListener !== 'function') return;
    l.addEventListener('error', (e) => markDead(i, eventText(e)));
    l.addEventListener('messageerror', (e) => markDead(i, eventText(e)));
  });

  return {
    size,
    call(i, m, ...a) {
      if (disposed) throw new Error('Worker-Pool wurde bereits beendet.');
      const r = remotes[i];
      if (!r) throw new RangeError(`Worker ${i} existiert nicht (Pool-Größe ${size}).`);
      const d = dead[i];
      if (d) return Promise.reject(d) as ReturnType<GeneratorWorkerApi[typeof m]>;
      const fn = (r as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[m] as (...args: unknown[]) => Promise<unknown>;
      const set = inflight[i] as Set<(e: unknown) => void>;
      return new Promise<unknown>((resolve, reject) => {
        set.add(reject);
        Promise.resolve()
          .then(() => fn(...a))
          .then(resolve, reject)
          .finally(() => set.delete(reject));
      }) as ReturnType<GeneratorWorkerApi[typeof m]>;
    },
    alive(i) {
      return i >= 0 && i < size && dead[i] === null;
    },
    aliveIndices() {
      return dead.flatMap((d, i) => (d === null ? [i] : []));
    },
    markDead,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const r of remotes) {
        try {
          r[Comlink.releaseProxy]();
        } catch {
          /* already gone */
        }
      }
      for (const w of endpoints as unknown as Closable[]) {
        if (typeof w.terminate === 'function') w.terminate();
        else if (typeof w.close === 'function') w.close();
      }
    },
  };
}
