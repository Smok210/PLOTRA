/** Rechenprozess für den Server (Node `worker_threads`): stellt dieselbe Worker-API bereit wie gen.worker.ts. */
import { parentPort } from 'node:worker_threads';
import * as Comlink from 'comlink';
import { createWorkerApi } from './api';
import { parentEndpoint } from './nodeEndpoint';

if (!parentPort) throw new Error('node.worker.ts muss als worker_thread gestartet werden');
Comlink.expose(createWorkerApi(), parentEndpoint(parentPort) as unknown as Comlink.Endpoint);
