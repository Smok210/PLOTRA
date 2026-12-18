/**
 * Wirkung eines vorgeschlagenen Musters vor der Freigabe (Dok. 131 §18 Vorschlag 2): @plotra/floorplan patternImpact rechnet drei
 * Prüfgebäude mit und ohne das Muster (einige Minuten). Das läuft in einem eigenen Rechenprozess (enginePool.ts), damit die API
 * ansprechbar bleibt; das Ergebnis steht danach im Prüfstand des Musters (`bench.impact`) und in der Prüfansicht des Admins.
 *
 * Gestartet wird beim Speichern eines Musters, das in die Prüfliste geht, und auf Wunsch des Admins (Neu berechnen).
 * PATTERN_IMPACT_WORKERS: Zahl der Prozesse (Standard 1; 0 = aus, die Wirkung wird nicht berechnet).
 */
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import { EnginePool, packageEntryUrl } from '../enginePool.js';
import { nowIso } from './ids.js';
import type { UnitPatternRow } from './unitPatterns.js';

/** Zeitgrenze je Muster (Prüfgebäude im langsamen Server-Prozessor) */
const IMPACT_TIMEOUT_MS = 20 * 60_000;

export interface ImpactState {
  status: 'running' | 'done' | 'failed';
  at: string;
  /** Ergebnis von patternImpact (status done) */
  result?: Record<string, unknown> & { summary_de?: string; buildingsWorse?: number };
  error?: string;
}

type Runner = (pattern: unknown, state: string) => Promise<Record<string, unknown>>;
let runner: Runner | null | undefined;
let pool: EnginePool | null = null;
const inFlight = new Set<string>();

/** Tests setzen einen eigenen Rechner (null = Berechnung aus) */
export function setImpactRunner(r: Runner | null | undefined): void {
  runner = r;
}

function defaultRunner(): Runner | null {
  const env = process.env.PATTERN_IMPACT_WORKERS;
  const workers = env !== undefined && env !== '' ? Math.max(0, Number(env) || 0) : process.env.VITEST ? 0 : 1;
  if (workers <= 0) return null;
  pool ??= new EnginePool(packageEntryUrl('@plotra/floorplan', import.meta.url, import.meta.resolve), workers, IMPACT_TIMEOUT_MS, { name: 'plotra-impact', unref: true });
  return (pattern, state) => pool!.run('patternImpact', [pattern, state]) as Promise<Record<string, unknown>>;
}

export const impactOf = (r: Pick<UnitPatternRow, 'bench'>): ImpactState | null => fromJson<{ impact?: ImpactState }>(r.bench, {}).impact ?? null;

function writeImpact(ctx: Ctx, officeKey: string, id: string, impact: ImpactState): void {
  const row = ctx.db.prepare('SELECT bench FROM unit_patterns WHERE office_key = ? AND id = ?').get(officeKey, id) as { bench: string } | undefined;
  if (!row) return;
  ctx.db.prepare('UPDATE unit_patterns SET bench = ? WHERE office_key = ? AND id = ?').run(toJson({ ...fromJson<Record<string, unknown>>(row.bench, {}), impact }), officeKey, id);
}

/**
 * Wirkung eines Musters berechnen (im Hintergrund). Ergebnis: false, wenn die Berechnung auf diesem Server aus ist oder schon läuft.
 * Das Muster wird beim Start gelesen; ändert es sich währenddessen, zählt das Ergebnis trotzdem für die gespeicherte Kennung (gleicher
 * Inhalt = gleiche Kennung).
 */
export function startImpact(ctx: Ctx, officeKey: string, id: string, state = 'SN'): boolean {
  const run = runner === undefined ? defaultRunner() : runner;
  const key = `${officeKey}|${id}`;
  if (!run || inFlight.has(key)) return false;
  const row = ctx.db.prepare('SELECT pattern FROM unit_patterns WHERE office_key = ? AND id = ?').get(officeKey, id) as { pattern: string } | undefined;
  if (!row) return false;
  inFlight.add(key);
  writeImpact(ctx, officeKey, id, { status: 'running', at: nowIso() });
  void run(fromJson(row.pattern, {}), state)
    .then((result) => writeImpact(ctx, officeKey, id, { status: 'done', at: nowIso(), result }))
    .catch((e: unknown) => writeImpact(ctx, officeKey, id, { status: 'failed', at: nowIso(), error: e instanceof Error ? e.message : String(e) }))
    .finally(() => inFlight.delete(key));
  return true;
}

/** läuft gerade eine Berechnung (Tests) */
export const impactRunning = () => inFlight.size;
