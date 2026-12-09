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

import { EnginePool, POOLED, engineWorkerCount } from './enginePool.js';

let override: PlotraEngine | null | undefined;
let pool: EnginePool | null = null;

/** Auslastung des Rechenpools (Health-Check); null = ohne Pool */
export function enginePoolLoad() {
  return pool ? { size: pool.size, ...pool.load() } : null;
}

export async function closeEnginePool() {
  await pool?.close();
  pool = null;
}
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
    // schwere Funktionen in Rechenprozesse auslagern (gleiche Signatur, Ergebnis als Promise)
    const n = engineWorkerCount();
    if (n > 0) {
      // Kennzahlen mit großer Tiefgarage brauchen länger als ein Baukörper (Zonenplan des 1. UG): eigene Zeitgrenze
      pool ??= new EnginePool(import.meta.resolve(spec), n, Number(process.env.ENGINE_TIMEOUT_MS ?? 120_000), { timeouts: { computeStatistics: Number(process.env.STATISTICS_TIMEOUT_MS ?? 600_000) } });
      const p = pool;
      for (const name of POOLED) if (typeof cached[name] === 'function') cached[name] = (...args: unknown[]) => p.run(name, args);
    }
    lastError = null;
    return cached;
  } catch (err) {
    // not cached: retried on next call, so a freshly built engine is picked up without restart
    lastError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

/**
 * Engine-Aufruf, den der Aufrufer abbrechen kann (22.11.2026): im Rechenpool mit `signal` (wartend → aus der Schlange, laufend → Prozess
 * beendet); ohne Pool (Tests, ENGINE_WORKERS=0) oder mit Test-Engine direkt und ohne Abbruch.
 */
export async function runEngine(name: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
  const engine = await loadEngine();
  if (!engine) throw new Error('@plotra/engine is not available');
  if (pool && override === undefined && (POOLED as readonly string[]).includes(name)) return pool.run(name, args, signal);
  const f = engine[name];
  if (typeof f !== 'function') throw new Error(`@plotra/engine does not export ${name}()`);
  return (f as (...a: unknown[]) => unknown)(...args);
}

export function engineLoadError(): string | null {
  return lastError;
}
