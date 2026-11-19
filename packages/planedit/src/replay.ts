// Nachrechnen einer Bearbeitung (Dok. 57 E4): Ausgangsfassung + Operationen → bearbeitete Variante, genau wie der Editor im Browser
// rechnet (planEditor.svelte.ts: Raumflächen aus dem Modell, applyPlanOps, Kennzahlen der Wohnungen). Der Server nutzt das Ergebnis
// statt der Variante, die der Browser schickt; dazu Grenzen für die Rechenzeit (die Server-CPU ist langsamer als ein Arbeitsrechner).

import type { FpModel, FpVariant } from './floorPlanDto.js';
import { applyPlanOps, PlanOpsTimeout, type PlanEditResult } from './planEdit.js';
import type { PlanOp } from './planEditTypes.js';
import { withModelAreas } from './planAreas.js';
import { withEditedMetrics } from './planMetrics.js';

export interface ReplayLimits {
  /** höchstens so viele Operationen (nach compactOps) */
  maxOps: number;
  /** Rechenzeit in ms; danach Abbruch vor der nächsten Operation */
  timeMs: number;
}

export interface PlanReplay {
  /** Ausgangsfassung mit Raumflächen aus dem Modell (so zeigt der Editor sie) */
  base: FpVariant;
  /** bearbeitete Variante (ohne Modell: die Ausgangsfassung) */
  variant: FpVariant;
  /** bearbeitete Teilstücke des Modells; null = Ausgangsfassung ohne lesbares Modell, nichts nachrechenbar */
  parts: FpModel[] | null;
  /** Teilstücke der Ausgangsfassung (nur lesen) */
  baseParts: readonly FpModel[] | null;
  /** übersprungene Operationen (Ziel fehlt bzw. greift nicht) und ihre Nummern */
  skipped: number;
  skippedAt: number[];
  ms: number;
  /** Rohergebnis von applyPlanOps (Mengen der berührten Wände, neue Räume …) */
  res: PlanEditResult;
}

export type ReplayErrorCode = 'TOO_MANY_OPS' | 'TIMEOUT';
export class PlanReplayError extends Error {
  constructor(readonly code: ReplayErrorCode, message: string, readonly detail: Record<string, number> = {}) {
    super(message);
    this.name = 'PlanReplayError';
  }
}

/**
 * Bearbeitung nachrechnen. Wirft PlanReplayError bei zu vielen Operationen bzw. überschrittener Rechenzeit. Die Ausgangsfassung wird
 * nicht verändert. Ohne Modell (ältere Ergebnisse) ist `parts` null und alle Operationen gelten als übersprungen – wie im Browser.
 */
export function replayPlanEdit(base: FpVariant, ops: readonly PlanOp[], limits?: Partial<ReplayLimits>): PlanReplay {
  const t0 = Date.now();
  if (limits?.maxOps !== undefined && ops.length > limits.maxOps) {
    throw new PlanReplayError('TOO_MANY_OPS', `too many operations to recalculate (${ops.length}, at most ${limits.maxOps})`, { ops: ops.length, max: limits.maxOps });
  }
  const b = withModelAreas(base);
  let res: PlanEditResult;
  try {
    res = applyPlanOps(b, ops, limits?.timeMs !== undefined ? { deadline: t0 + limits.timeMs } : {});
  } catch (err) {
    if (err instanceof PlanOpsTimeout) {
      throw new PlanReplayError('TIMEOUT', `recalculating the edit took too long (${err.done} of ${err.total} operations in ${limits?.timeMs} ms)`, { done: err.done, total: err.total, ms: Date.now() - t0 });
    }
    throw err;
  }
  const variant = res.parts ? withEditedMetrics(res.variant, b) : res.variant;
  const skippedAt = res.parts ? (res.skippedAt ?? []) : ops.map((_, i) => i);
  return { base: b, variant, parts: res.parts, baseParts: res.baseParts ?? null, skipped: res.skipped, skippedAt, ms: Date.now() - t0, res };
}
