/**
 * Public generator entry point (module-contracts §4.10): worker pool with streaming, or inline (tests/fallback).
 * The pipeline is loaded lazily (dynamic import of ./deps), so importing this module is cheap for the UI.
 */
import { createGeneratorWith, type Generator, type GeneratorOptions } from './orchestratorCore';

export { type Generator, type GeneratorOptions, defaultWorkerCount, GenerationAbortedError, PARTIAL_INTERVAL_MS } from './orchestratorCore';

const defaultWorkerFactory = (): Worker => new Worker(new URL('./gen.worker.ts', import.meta.url), { type: 'module', name: 'bkg-h-generator' });

export function createGenerator(o: GeneratorOptions): Generator {
  return createGeneratorWith(o, () => import('./deps').then((m) => m.deps), defaultWorkerFactory);
}
