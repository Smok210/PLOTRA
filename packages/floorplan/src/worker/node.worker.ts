/** Rechenprozess für den Server (Node `worker_threads`): stellt dieselbe Worker-API bereit wie gen.worker.ts. */
import { parentPort, workerData } from 'node:worker_threads';
import * as Comlink from 'comlink';
import { createWorkerApi } from './api';
import { PersistentDeriveMap, type DeriveStoreConfig } from './deriveStore';
import { parentEndpoint } from './nodeEndpoint';

if (!parentPort) throw new Error('node.worker.ts muss als worker_thread gestartet werden');
const store = (workerData as { deriveStore?: DeriveStoreConfig } | null | undefined)?.deriveStore;
Comlink.expose(createWorkerApi(store ? { derive: new PersistentDeriveMap(store) } : {}), parentEndpoint(parentPort) as unknown as Comlink.Endpoint);
