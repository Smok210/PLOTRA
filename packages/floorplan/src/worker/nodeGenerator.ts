/**
 * Generator mit Rechenprozessen (Node `worker_threads`) für den Server. Nutzt denselben Orchestrator wie der
 * Browser (Work-Stealing je Skelett, Zwischenergebnisse ≈ 4 Hz, Ausfallbehandlung) – nur die Worker-Fabrik ist
 * anders. `workerUrl` zeigt auf das gebaute Worker-Bundle (dist/worker.js).
 */
import { availableParallelism } from 'node:os';
import { Worker as NodeWorker } from 'node:worker_threads';
import { createGeneratorWith, type Generator, type GeneratorOptions } from './orchestratorCore';
import { workerEndpoint } from './nodeEndpoint';
import type { DeriveStoreConfig } from './deriveStore';

export interface NodeGeneratorOptions extends Omit<GeneratorOptions, 'workerFactory'> {
  /** Pfad/URL des Worker-Bundles; Standard: worker.js neben diesem Modul (dist/) */
  workerUrl?: URL | string;
  /** Speicherlimit je Rechenprozess in MB (Standard 1024) */
  maxOldGenerationSizeMb?: number;
  /** persistenter Speicher der Wohnungs-Ableitungen (SQLite-Datei, je Rechenprozess geöffnet); ohne: nur Arbeitsspeicher */
  deriveStore?: DeriveStoreConfig;
}

/** Kerne minus einer für API/Datenbank, mindestens 1, höchstens 8. */
export function serverWorkerCount(): number {
  return Math.max(1, Math.min(8, availableParallelism() - 1));
}

export function createNodeGenerator(o: NodeGeneratorOptions): Generator {
  const url = o.workerUrl ?? new URL('./worker.js', import.meta.url);
  const factory = (): Worker => {
    const w = new NodeWorker(url, {
      name: 'plotra-floorplan',
      resourceLimits: { maxOldGenerationSizeMb: o.maxOldGenerationSizeMb ?? 1024 },
      ...(o.deriveStore ? { workerData: { deriveStore: o.deriveStore } } : {}),
    });
    return workerEndpoint(w) as unknown as Worker;
  };
  return createGeneratorWith(
    { ...o, workers: o.workers ?? serverWorkerCount() },
    () => import('./deps').then((m) => m.deps),
    factory,
  );
}
