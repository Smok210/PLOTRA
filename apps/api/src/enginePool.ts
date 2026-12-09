/**
 * Rechenprozesse (worker_threads) für die schweren Funktionen von @plotra/engine. Die API bleibt während einer
 * Baukörper-Berechnung ansprechbar, und mehrere Nutzer rechnen parallel (bis zur Zahl der Prozesse).
 *
 * ENGINE_WORKERS: Zahl der Prozesse (Standard: Kerne − 1, höchstens 3; 0 = alles im Hauptthread, z. B. Tests).
 * ENGINE_TIMEOUT_MS: Zeitgrenze je Aufruf (Standard 120 s); danach wird der Prozess ersetzt.
 *
 * Der Pool ist nicht an die Engine gebunden: er lädt ein beliebiges ES-Modul (URL) und ruft dessen Exporte auf. So rechnet auch die
 * Nachrechnung von Grundriss-Bearbeitungen (lib/planReplay.ts, @plotra/planedit) in eigenen Prozessen mit harter Zeitgrenze.
 * Fehler kommen mit `code` und `detail` des Originals zurück (z. B. PlanReplayError); eine überschrittene Zeitgrenze mit
 * code POOL_TIMEOUT (PoolError).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

/** Funktionen, die im Pool laufen (rechenintensiv, Argumente und Ergebnis sind reine Daten) */
export const POOLED = [
  'generateOnParcel',
  'planDeferredGarage',
  'regenerateBuilding',
  'generateOnBlock',
  'createDetailedBuilding',
  'optimizeUnitMix',
  'scenarioSetbackCheck',
  'createStreetNetwork',
  'getBlockPlanTypologies',
  // Kennzahlen (Performance 09.12.2026): mit Tiefgarage rechnet computeStatistics den Zonenplan des 1. UG – Sekunden bis Minuten, die den
  // Hauptthread (Socket, Grundriss-Aufträge, Health-Check) sonst blockierten
  'computeStatistics',
] as const;

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
let engine = null;
const ready = import(workerData.engineUrl).then((m) => { engine = { ...(m.default ?? {}), ...m }; });
parentPort.on('message', async ({ id, name, args }) => {
  try {
    await ready;
    const fn = engine[name];
    if (typeof fn !== 'function') throw new Error('@plotra/engine exportiert ' + name + '() nicht');
    const result = await fn(...args);
    parentPort.postMessage({ id, ok: true, result });
  } catch (err) {
    const code = err && typeof err.code === 'string' ? err.code : undefined;
    const detail = err && err.detail && typeof err.detail === 'object' ? err.detail : undefined;
    parentPort.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err), code, detail });
  }
});
`;

/** Fehler aus dem Pool: `code` des Originalfehlers bzw. POOL_TIMEOUT (Zeitgrenze, Prozess beendet) */
export class PoolError extends Error {
  constructor(message: string, readonly code?: string, readonly detail?: Record<string, number>) {
    super(message);
    this.name = 'PoolError';
  }
}

export interface PoolOptions {
  /** Name der Threads (Diagnose) */
  name?: string;
  /** Threads halten den Prozess nicht am Leben (z. B. Tests, die den Pool nicht schließen) */
  unref?: boolean;
  /** eigene Zeitgrenze je Funktion (ms), sonst `timeoutMs` des Pools */
  timeouts?: Record<string, number>;
}

interface Task { id: number; name: string; args: unknown[]; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout; timedOut?: boolean; aborted?: boolean }
interface Slot { worker: Worker; task: Task | null }

export class EnginePool {
  private slots: Slot[] = [];
  private queue: Task[] = [];
  private nextId = 1;
  private closed = false;

  constructor(private engineUrl: string, readonly size: number, private timeoutMs: number, private opts: PoolOptions = {}) {
    for (let i = 0; i < size; i++) this.slots.push(this.spawn());
  }

  private spawn(): Slot {
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { engineUrl: this.engineUrl }, name: this.opts.name ?? 'plotra-engine' });
    if (this.opts.unref) worker.unref();
    const slot: Slot = { worker, task: null };
    worker.on('message', (m: { id: number; ok: boolean; result?: unknown; error?: string; code?: string; detail?: Record<string, number> }) => {
      const t = slot.task;
      if (!t || t.id !== m.id) return;
      clearTimeout(t.timer);
      slot.task = null;
      if (m.ok) t.resolve(m.result);
      else t.reject(new PoolError(m.error ?? 'Fehler im Rechenprozess', m.code, m.detail));
      this.pump();
    });
    const fail = (why: string) => {
      const t = slot.task;
      slot.task = null;
      if (t) {
        clearTimeout(t.timer);
        t.reject(
          t.aborted
            ? new PoolError('Rechnung abgebrochen', 'POOL_ABORTED')
            : t.timedOut
              ? new PoolError(`Rechenprozess nach ${this.opts.timeouts?.[t.name] ?? this.timeoutMs} ms beendet (Zeitgrenze)`, 'POOL_TIMEOUT', { ms: this.opts.timeouts?.[t.name] ?? this.timeoutMs })
              : new PoolError(why),
        );
      }
      if (this.closed) return;
      const i = this.slots.indexOf(slot);
      if (i >= 0) this.slots[i] = this.spawn();
      this.pump();
    };
    worker.on('error', (e) => fail(`Rechenprozess ausgefallen: ${e.message}`));
    worker.on('exit', (code) => code !== 0 && fail(`Rechenprozess beendet (Code ${code})`));
    return slot;
  }

  /**
   * Aufruf im Pool. `signal` (22.11.2026): bricht der Aufrufer ab (die App hat die Anfrage verworfen), fällt ein wartender Aufruf aus
   * der Schlange; ein laufender beendet seinen Rechenprozess, der ersetzt wird (die Engine rechnet synchron und kann nicht anders
   * unterbrochen werden). Abgelehnt wird mit PoolError 'POOL_ABORTED'.
   */
  run(name: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('Rechenpool beendet'));
    if (signal?.aborted) return Promise.reject(new PoolError('Rechnung abgebrochen', 'POOL_ABORTED'));
    return new Promise((resolve, reject) => {
      const task: Task = { id: this.nextId++, name, args, resolve, reject };
      if (signal) {
        const onAbort = () => {
          const qi = this.queue.indexOf(task);
          if (qi >= 0) {
            this.queue.splice(qi, 1);
            reject(new PoolError('Rechnung abgebrochen', 'POOL_ABORTED'));
            return;
          }
          const slot = this.slots.find((s) => s.task === task);
          if (!slot) return; // schon fertig
          task.aborted = true;
          clearTimeout(task.timer);
          void slot.worker.terminate(); // fail() lehnt ab und ersetzt den Prozess
        };
        signal.addEventListener('abort', onAbort, { once: true });
        const done = () => signal.removeEventListener('abort', onAbort);
        task.resolve = (v) => { done(); resolve(v); };
        task.reject = (e) => { done(); reject(e); };
      }
      this.queue.push(task);
      this.pump();
    });
  }

  /** wartende + laufende Aufrufe */
  load(): { running: number; queued: number } {
    return { running: this.slots.filter((s) => s.task).length, queued: this.queue.length };
  }

  private pump() {
    for (const slot of this.slots) {
      if (slot.task) continue;
      const t = this.queue.shift();
      if (!t) return;
      slot.task = t;
      const limit = this.opts.timeouts?.[t.name] ?? this.timeoutMs;
      t.timer = setTimeout(() => {
        // hängender Aufruf: Prozess beenden und ersetzen (fail() lehnt die Aufgabe ab)
        t.timedOut = true;
        void slot.worker.terminate();
      }, limit);
      slot.worker.postMessage({ id: t.id, name: t.name, args: t.args });
    }
  }

  async close() {
    this.closed = true;
    for (const t of this.queue) t.reject(new Error('Rechenpool beendet'));
    this.queue = [];
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
  }
}

/**
 * URL des Einstiegs (exports["."].import bzw. main) eines Pakets für den Rechenprozess. `from` ist import.meta.url des Aufrufers.
 * import.meta.resolve() gibt es unter Node (tsx, kompiliert), nicht in vitest – dort über die node_modules-Suchpfade.
 */
export function packageEntryUrl(spec: string, from: string, resolve?: (s: string) => string): string {
  if (typeof resolve === 'function') return resolve(spec);
  for (const dir of createRequire(from).resolve.paths(spec) ?? []) {
    const pkgDir = path.join(dir, spec);
    const pkgFile = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgFile)) continue;
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as { main?: string; exports?: { '.'?: { import?: string } } };
    return pathToFileURL(path.join(pkgDir, pkg.exports?.['.']?.import ?? pkg.main ?? 'index.js')).href;
  }
  throw new Error(`Paket ${spec} nicht gefunden`);
}

export function engineWorkerCount(): number {
  const env = process.env.ENGINE_WORKERS;
  if (env !== undefined && env !== '') return Math.max(0, Number(env) || 0);
  if (process.env.VITEST) return 0;
  return Math.max(1, Math.min(3, availableParallelism() - 1));
}
