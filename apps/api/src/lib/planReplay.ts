/**
 * Der Server rechnet bearbeitete Grundrisse selbst (Dok. 57 E4): Ausgangsfassung (floorplan_edits.base) + Operationen → bearbeitete
 * Variante, mit demselben Code wie der Editor im Browser (@plotra/planedit). Maßgeblich für Prüfung und Lernen ist dieses Ergebnis,
 * nicht die Variante, die der Browser mitschickt.
 *
 * Grenzen (die Server-CPU ist etwa halb so schnell wie ein Arbeitsrechner; gemessen 18.11.: ≈ 3 ms je Operation auf einem MacBook):
 *   - höchstens REPLAY_LIMITS.maxOps Operationen (nach dem Zusammenfassen, so speichert der Editor) → 413
 *   - Rechenzeit REPLAY_LIMITS.timeMs je Nachrechnung, Abbruch vor der nächsten Operation → 422
 *   - harte Zeitgrenze (O3): die Nachrechnung läuft in einem eigenen Prozess (worker_threads, Rechenpool aus enginePool.ts); hängt ein
 *     einzelner Schritt (z. B. Wandgraph an einem großen Plan) über replayHardMs() hinaus, wird der Prozess beendet und ersetzt → 422
 *     wie oben. Die API antwortet währenddessen weiter.
 *   - Nachrechnungen je Nutzer und Minute (REPLAY_PER_MINUTE, Speichern und Prüfen zusammen) → 429
 *
 * PLAN_REPLAY_WORKERS: Zahl der Prozesse (Standard 2, in Tests 1; 0 = im Hauptthread wie vor O3, ohne harte Zeitgrenze).
 * PLAN_REPLAY_HARD_MS: harte Zeitgrenze (Standard REPLAY_LIMITS.timeMs + 2 s, damit die weiche Grenze zuerst greift).
 * PLAN_REPLAY_QUEUE: höchstens so viele Nachrechnungen warten auf einen Prozess (Standard 4 je Prozess); darüber → 503 REPLAY_BUSY,
 *   der Editor speichert nach kurzer Pause erneut. So bleibt die Wartezeit begrenzt (≤ Warteschlange / Prozesse × harte Grenze).
 * Die Prozesse bleiben bestehen (kleine Pläne: nur das Übertragen der Daten kommt hinzu, wenige ms).
 *
 * Ergebnisse werden kurz zwischengespeichert (Ausgangsfassung + Operationen → Ergebnis), damit Speichern und die folgende Prüfung
 * nicht zweimal rechnen.
 */
import crypto from 'node:crypto';
import { agentPlanRun, PlanReplayError, replayPlanEdit, type AgentRunInput, type AgentRunOutput, type FpVariant, type PlanOp, type PlanReplay } from '@plotra/planedit';
import { EnginePool, packageEntryUrl, PoolError } from '../enginePool.js';
import { HttpError } from './errors.js';

export const REPLAY_LIMITS = { maxOps: 800, timeMs: 4000 } as const;
export const REPLAY_PER_MINUTE = 240;
const CACHE_SIZE = 24;

const cache = new Map<string, PlanReplay>();
const calls = new Map<string, number[]>();

// ---------------------------------------------------------------------------------------------------------------------------------
// Rechenprozesse

/** Einstellungen der Prozesse; Tests ersetzen das Modul (hängender Schritt) bzw. die Grenze */
interface WorkerConfig {
  workers: number;
  hardMs: number;
  /** höchstens so viele wartende Nachrechnungen */
  maxQueue: number;
  /** ES-Modul mit replayPlanEdit(base, ops, limits) – sonst @plotra/planedit */
  moduleUrl?: string;
}
let config: WorkerConfig | null = null;
let pool: EnginePool | null = null;

function workerConfig(): WorkerConfig {
  if (config) return config;
  const env = process.env.PLAN_REPLAY_WORKERS;
  const workers = env !== undefined && env !== '' ? Math.max(0, Number(env) || 0) : process.env.VITEST ? 1 : 2;
  const hardMs = Number(process.env.PLAN_REPLAY_HARD_MS) || REPLAY_LIMITS.timeMs + 2000;
  const maxQueue = Number(process.env.PLAN_REPLAY_QUEUE) || Math.max(1, workers) * 4;
  return (config = { workers, hardMs, maxQueue });
}

/** harte Zeitgrenze einer Nachrechnung in ms (Prozess wird beendet) */
export function replayHardMs(): number {
  return workerConfig().hardMs;
}

function replayPool(): EnginePool | null {
  const c = workerConfig();
  if (c.workers <= 0) return null;
  pool ??= new EnginePool(c.moduleUrl ?? packageEntryUrl('@plotra/planedit', import.meta.url, import.meta.resolve), c.workers, c.hardMs, { name: 'plotra-replay', unref: true });
  return pool;
}

/** Prozesse beim Start anlegen (das Laden des Moduls kostet sonst die erste Nachrechnung) */
export function warmReplayPool(): void {
  replayPool();
}

/** Auslastung (Health-Check); null = im Hauptthread */
export function replayPoolLoad() {
  return pool ? { size: pool.size, ...pool.load() } : null;
}

export async function closeReplayPool(): Promise<void> {
  const p = pool;
  pool = null;
  await p?.close();
  const a = agentPool;
  agentPool = null;
  await a?.close();
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Assistent bearbeitet Grundrisse (Dok. 113): eigener Prozess mit längerer Zeitgrenze – Befehle wie „Raum auf 6 m²“ rechnen mehrere
// Lagen nach; der Hauptthread der API bleibt frei (Staging-Performance 9.12.: blockierende Rechnungen legten die API lahm)

/** Zeitgrenze eines Aufrufs des Assistenten (ms) */
export const AGENT_PLAN_MS = 30_000;
let agentPool: EnginePool | null = null;

/** Lesen bzw. Bearbeiten eines Grundrisses für den Assistenten (packages/planedit agentPlanRun), im eigenen Rechenprozess */
export async function runAgentPlan(input: AgentRunInput): Promise<AgentRunOutput> {
  const c = workerConfig();
  if (c.workers <= 0 || c.moduleUrl) return agentPlanRun(input);
  agentPool ??= new EnginePool(packageEntryUrl('@plotra/planedit', import.meta.url, import.meta.resolve), 1, AGENT_PLAN_MS, { name: 'plotra-plan-agent', unref: true });
  try {
    return (await agentPool.run('agentPlanRun', [input])) as AgentRunOutput;
  } catch (err) {
    if (err instanceof PoolError && err.code === 'POOL_TIMEOUT') throw new HttpError(422, 'Recalculating the floor plan took too long. Try fewer or simpler changes at once.', { reason: 'AGENT_TIME' });
    throw err;
  }
}

/** nur für Tests: Prozesse neu einstellen (undefined = aus der Umgebung) */
export async function configureReplayWorkers(c?: Partial<WorkerConfig>): Promise<void> {
  await closeReplayPool();
  config = null;
  if (c) config = { ...workerConfig(), ...c };
}

/** Nachrechnungen je Nutzer begrenzen (429) */
export function chargeReplay(userId: string, now = Date.now()): void {
  const recent = (calls.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= REPLAY_PER_MINUTE) throw new HttpError(429, 'Too many floor plan recalculations, please wait a moment');
  recent.push(now);
  calls.set(userId, recent);
}

/** nur für Tests */
export function resetReplayState(): void {
  cache.clear();
  calls.clear();
}

/** Ausgangsfassung (JSON wie gespeichert) parsen; null, wenn sie kein Objekt ist */
export function parseBase(json: string): FpVariant | null {
  try {
    const b = JSON.parse(json) as unknown;
    return b && typeof b === 'object' && !Array.isArray(b) && Array.isArray((b as { units?: unknown }).units) ? (b as FpVariant) : null;
  } catch {
    return null;
  }
}

/**
 * Bearbeitung nachrechnen (mit Zwischenspeicher), im Rechenprozess. `baseHash` identifiziert die Ausgangsfassung
 * (floorplan_edits.base_hash), `opsJson` die Operationen. HttpError 413/422 bei überschrittenen Grenzen.
 */
export async function replayStored(baseHash: string, baseJson: string | (() => string), ops: readonly PlanOp[], opsJson = JSON.stringify(ops)): Promise<PlanReplay | null> {
  const key = `${baseHash}:${crypto.createHash('sha256').update(opsJson).digest('hex')}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const base = parseBase(typeof baseJson === 'function' ? baseJson() : baseJson);
  if (!base) return null;
  const p = replayPool();
  // Warteschlange voll: lieber gleich ablehnen als unbegrenzt warten lassen (der Editor versucht es nach kurzer Pause erneut)
  if (p && p.load().queued >= workerConfig().maxQueue) {
    const retryAfterSec = Math.max(1, Math.ceil(replayHardMs() / 1000));
    throw new HttpError(503, 'The server is busy recalculating floor plans. Your edit will be saved again in a moment.', { reason: 'REPLAY_BUSY', retryAfterSec });
  }
  let r: PlanReplay;
  try {
    r = p ? ((await p.run('replayPlanEdit', [base, ops, REPLAY_LIMITS])) as PlanReplay) : replayPlanEdit(base, ops, REPLAY_LIMITS);
  } catch (err) {
    // aus dem Rechenprozess kommen Code und Angaben des PlanReplayError (die Klasse geht beim Übertragen verloren)
    const code = err instanceof PlanReplayError || err instanceof PoolError ? err.code : undefined;
    const detail = (err as { detail?: Record<string, number> }).detail ?? {};
    if (code === 'TOO_MANY_OPS') throw new HttpError(413, `The edit has too many steps to recalculate on the server (${ops.length}, at most ${REPLAY_LIMITS.maxOps}). Please reset part of the edit.`, { reason: 'REPLAY_OPS', ...detail });
    if (code === 'TIMEOUT' || code === 'POOL_TIMEOUT') {
      throw new HttpError(422, `Recalculating the edit took too long on the server (more than ${REPLAY_LIMITS.timeMs / 1000} s). Please simplify the edit.`, { reason: 'REPLAY_TIME', ...(code === 'POOL_TIMEOUT' ? { total: ops.length } : {}), ...detail });
    }
    throw err;
  }
  cache.set(key, r);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return r;
}

/** Kurzfassung des Server-Ergebnisses für floorplan_edits.server_result (Wohnungen, Räume, Flächen; ohne Geometrie) */
export interface ServerResult {
  v: 1;
  /** false: Ausgangsfassung ohne Bauteilmodell (ältere Ergebnisse) – nicht nachrechenbar */
  replayed: boolean;
  skipped: number;
  skippedAt: number[];
  ops: number;
  ms: number;
  at: string;
  wohnflaecheM2: number | null;
  units: { index: number; unitType: string; woflvM2: number; rooms: { type: string; areaM2: number }[] }[];
}

export function serverResultOf(r: PlanReplay | null, ops: number, at: string): ServerResult {
  if (!r || !r.parts) return { v: 1, replayed: false, skipped: ops, skippedAt: [], ops, ms: r?.ms ?? 0, at, wohnflaecheM2: null, units: [] };
  return {
    v: 1,
    replayed: true,
    skipped: r.skipped,
    skippedAt: r.skippedAt.slice(0, 50),
    ops,
    ms: r.ms,
    at,
    wohnflaecheM2: r.variant.metrics?.wohnflaecheM2 ?? null,
    units: r.variant.units.map((u) => ({ index: u.index, unitType: u.unitType, woflvM2: u.woflvM2, rooms: u.rooms.map((x) => ({ type: x.type, areaM2: x.areaM2 })) })),
  };
}
