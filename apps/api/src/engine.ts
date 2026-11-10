/**
 * Lazy loader for `@plotra/engine` (packages/engine, built in parallel).
 * The import is dynamic so the API builds, starts and tests even when the engine has not been built yet.
 */

export interface PlotraEngine {
  generateOnParcel?: (req: unknown) => unknown;
  regenerateBuilding?: (req: unknown) => unknown;
  getBlockPlanTypologies?: (req: unknown) => unknown;
  createStreetNetwork?: (req: unknown) => unknown;
  computeStatistics?: (objects: unknown[], siteArea?: number) => unknown;
  generateOnBlock?: (req: unknown) => unknown;
  createDetailedBuilding?: (req: unknown) => unknown;
  [key: string]: unknown;
}

let override: PlotraEngine | null | undefined;
let cached: PlotraEngine | null = null;
let lastError: string | null = null;

/** Test hook: inject a stub engine (`null` simulates a missing engine, `undefined` restores the real import). */
export function setEngineOverride(engine: PlotraEngine | null | undefined) {
  override = engine;
}

export async function loadEngine(): Promise<PlotraEngine | null> {
  if (override !== undefined) return override;
  if (cached) return cached;
  try {
    const spec = '@plotra/engine';
    const mod = (await import(spec)) as PlotraEngine & { default?: PlotraEngine };
    cached = { ...(mod.default ?? {}), ...mod };
    lastError = null;
    return cached;
  } catch (err) {
    // not cached: retried on next call, so a freshly built engine is picked up without restart
    lastError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

export function engineLoadError(): string | null {
  return lastError;
}
