/** Barrel of src/worker (A7, module-contracts §4.10). gen.worker.ts is the worker entry and not re-exported. */
export { createGenerator, defaultWorkerCount, GenerationAbortedError, PARTIAL_INTERVAL_MS, type Generator, type GeneratorOptions } from './orchestrator';
export { createGeneratorWith, type OrchestratorDeps, type GenerateRunOptions } from './orchestratorCore';
export { createPool, type WorkerPool } from './pool';
export { createMockGenerator, mockRescoreVariant } from './mock';
export { createNodeGenerator, serverWorkerCount, type NodeGeneratorOptions } from './nodeGenerator';
export { PersistentDeriveMap, type DeriveStoreConfig } from './deriveStore';
