/**
 * Integration readiness: the pipeline needs the barrels of every generator module (A2–A6). While the agents
 * still build them, integration and golden tests are skipped with an explicit reason instead of failing on import.
 * Once all barrels exist, the tests run for real (import errors then fail loudly).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const REQUIRED = ['rules', 'graph', 'gen/floor', 'gen/unit', 'gen/assemble', 'gen/detail', 'score'];

export const MISSING_MODULES: readonly string[] = REQUIRED.filter((m) => !existsSync(`${SRC}${m}/index.ts`));
export const PIPELINE_READY: boolean = MISSING_MODULES.length === 0;
export const NOT_READY_REASON = `Pipeline-Module fehlen noch: ${MISSING_MODULES.join(', ')}`;
