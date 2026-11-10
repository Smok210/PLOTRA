/** Generator web worker: exposes GeneratorWorkerApi via Comlink (module-contracts §4.10). */
import * as Comlink from 'comlink';
import { createWorkerApi } from './api';

Comlink.expose(createWorkerApi());
