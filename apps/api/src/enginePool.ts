/**
 * Rechenprozesse (worker_threads) für die schweren Funktionen von @plotra/engine. Die API bleibt während einer
 * Baukörper-Berechnung ansprechbar, und mehrere Nutzer rechnen parallel (bis zur Zahl der Prozesse).
 *
 * ENGINE_WORKERS: Zahl der Prozesse (Standard: Kerne − 1, höchstens 3; 0 = alles im Hauptthread, z. B. Tests).
 * ENGINE_TIMEOUT_MS: Zeitgrenze je Aufruf (Standard 120 s); danach wird der Prozess ersetzt.
 */
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

/** Funktionen, die im Pool laufen (rechenintensiv, Argumente und Ergebnis sind reine Daten) */
export const POOLED = [
  'generateOnParcel',
  'regenerateBuilding',
  'generateOnBlock',
  'createDetailedBuilding',
  'optimizeUnitMix',
  'scenarioSetbackCheck',
  'createStreetNetwork',
  'getBlockPlanTypologies',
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
    parentPort.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
});
`;

interface Task { id: number; name: string; args: unknown[]; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
interface Slot { worker: Worker; task: Task | null }

export class EnginePool {
  private slots: Slot[] = [];
  private queue: Task[] = [];
  private nextId = 1;
  private closed = false;

  constructor(private engineUrl: string, readonly size: number, private timeoutMs: number) {
    for (let i = 0; i < size; i++) this.slots.push(this.spawn());
  }

  private spawn(): Slot {
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { engineUrl: this.engineUrl }, name: 'plotra-engine' });
    const slot: Slot = { worker, task: null };
    worker.on('message', (m: { id: number; ok: boolean; result?: unknown; error?: string }) => {
      const t = slot.task;
      if (!t || t.id !== m.id) return;
      clearTimeout(t.timer);
      slot.task = null;
      if (m.ok) t.resolve(m.result);
      else t.reject(new Error(m.error));
      this.pump();
    });
    const fail = (why: string) => {
      const t = slot.task;
      slot.task = null;
      if (t) {
        clearTimeout(t.timer);
        t.reject(new Error(why));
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

  run(name: string, args: unknown[]): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('Rechenpool beendet'));
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, name, args, resolve, reject });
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
      t.timer = setTimeout(() => {
        // hängender Aufruf: Prozess beenden und ersetzen (fail() lehnt die Aufgabe ab)
        void slot.worker.terminate();
      }, this.timeoutMs);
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

export function engineWorkerCount(): number {
  const env = process.env.ENGINE_WORKERS;
  if (env !== undefined && env !== '') return Math.max(0, Number(env) || 0);
  if (process.env.VITEST) return 0;
  return Math.max(1, Math.min(3, availableParallelism() - 1));
}
