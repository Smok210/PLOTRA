/**
 * Rechenprozess für die Grundrissalternativen einer Wohnung (Node `worker_threads`, dist/alternatives.js): rechnet den Lauf eines
 * Teilstücks neu (host/unitAlternatives.ts), ohne den Server zu blockieren. Das Memo der Ableitungen bleibt über Aufrufe erhalten
 * (mit Pfad: derselbe persistente Speicher wie die Grundrissberechnung).
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { GenInput } from '@/model';
import { newCaches } from '@/gen/pipeline';
import { PersistentDeriveMap, type DeriveStoreConfig } from '@/worker';
import { unitAlternatives } from './index';

if (!parentPort) throw new Error('alternatives.worker.ts muss als worker_thread gestartet werden');
const store = (workerData as { deriveStore?: DeriveStoreConfig } | null | undefined)?.deriveStore;
const base = newCaches();
const caches = store ? { ...base, derive: new PersistentDeriveMap(store) } : base;

const port = parentPort;
port.on('message', (m: { id: number; input: GenInput; o: Parameters<typeof unitAlternatives>[1] }) => {
  try {
    port.postMessage({ id: m.id, result: unitAlternatives(m.input, m.o, { caches }) });
  } catch (e) {
    port.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
  }
});
