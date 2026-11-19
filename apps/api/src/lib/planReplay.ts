/**
 * Der Server rechnet bearbeitete Grundrisse selbst (Dok. 57 E4): Ausgangsfassung (floorplan_edits.base) + Operationen → bearbeitete
 * Variante, mit demselben Code wie der Editor im Browser (@plotra/planedit). Maßgeblich für Prüfung und Lernen ist dieses Ergebnis,
 * nicht die Variante, die der Browser mitschickt.
 *
 * Grenzen (die Server-CPU ist etwa halb so schnell wie ein Arbeitsrechner; gemessen 18.11.: ≈ 3 ms je Operation auf einem MacBook):
 *   - höchstens REPLAY_LIMITS.maxOps Operationen (nach dem Zusammenfassen, so speichert der Editor) → 413
 *   - Rechenzeit REPLAY_LIMITS.timeMs je Nachrechnung, Abbruch vor der nächsten Operation → 422
 *   - Nachrechnungen je Nutzer und Minute (REPLAY_PER_MINUTE, Speichern und Prüfen zusammen) → 429
 * Ergebnisse werden kurz zwischengespeichert (Ausgangsfassung + Operationen → Ergebnis), damit Speichern und die folgende Prüfung
 * nicht zweimal rechnen.
 */
import crypto from 'node:crypto';
import { PlanReplayError, replayPlanEdit, type FpVariant, type PlanOp, type PlanReplay } from '@plotra/planedit';
import { HttpError } from './errors.js';

export const REPLAY_LIMITS = { maxOps: 800, timeMs: 4000 } as const;
export const REPLAY_PER_MINUTE = 240;
const CACHE_SIZE = 24;

const cache = new Map<string, PlanReplay>();
const calls = new Map<string, number[]>();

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
 * Bearbeitung nachrechnen (mit Zwischenspeicher). `baseHash` identifiziert die Ausgangsfassung (floorplan_edits.base_hash),
 * `opsJson` die Operationen. HttpError 413/422 bei überschrittenen Grenzen.
 */
export function replayStored(baseHash: string, baseJson: string | (() => string), ops: readonly PlanOp[], opsJson = JSON.stringify(ops)): PlanReplay | null {
  const key = `${baseHash}:${crypto.createHash('sha256').update(opsJson).digest('hex')}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const base = parseBase(typeof baseJson === 'function' ? baseJson() : baseJson);
  if (!base) return null;
  let r: PlanReplay;
  try {
    r = replayPlanEdit(base, ops, REPLAY_LIMITS);
  } catch (err) {
    if (err instanceof PlanReplayError) {
      if (err.code === 'TOO_MANY_OPS') throw new HttpError(413, `The edit has too many steps to recalculate on the server (${ops.length}, at most ${REPLAY_LIMITS.maxOps}). Please reset part of the edit.`, { reason: 'REPLAY_OPS', ...err.detail });
      throw new HttpError(422, `Recalculating the edit took too long on the server (more than ${REPLAY_LIMITS.timeMs / 1000} s). Please simplify the edit.`, { reason: 'REPLAY_TIME', ...err.detail });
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
