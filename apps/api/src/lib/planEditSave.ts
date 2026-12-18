/**
 * Speichern einer Grundriss-Bearbeitung (Dok. 52 E0, Dok. 57 E4): nachrechnen, Fassung und Ausgangsfassung prüfen, schreiben, lernen.
 * Gemeinsam für die Route PUT …/plan-edits/… (Editor im Browser) und den Assistenten (Dok. 113, lib/agent/planTools.ts) – beide gehen
 * denselben Weg, mit denselben Konflikten (409) und Grenzen (422/413).
 */
import type { Ctx } from '../context.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso } from './ids.js';
import { recordPlanFeedback } from './learning.js';
import { planEditFromRow, type PlanEdit, type PlanEditInput, type PlanEditRow, type PlanOp } from './planEdits.js';
import { chargeReplay, replayStored, serverResultOf } from './planReplay.js';
import type { PlanReplay } from '@plotra/planedit';

export interface PlanEditKey { projectId: string; scenarioId: string; buildingId: string; blockIndex: number }

const META = 'project_id, scenario_id, building_id, block_index, variant_key, generator_version, base_hash, ops, revision, created_at, updated_at, updated_by';
const WHERE = 'project_id = ? AND scenario_id = ? AND building_id = ? AND block_index = ?';
const keyArgs = (k: PlanEditKey) => [k.projectId, k.scenarioId, k.buildingId, k.blockIndex] as const;

/** gespeicherte Operationen (beschädigt: keine) */
export function parseOps(json: string): PlanOp[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as PlanOp[]) : [];
  } catch {
    return [];
  }
}

/** gespeicherte Bearbeitung samt Ausgangsfassung (JSON) */
export function loadPlanEditRow(ctx: Ctx, key: PlanEditKey): PlanEditRow | undefined {
  return ctx.db.prepare(`SELECT * FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(key)) as PlanEditRow | undefined;
}

export interface SavedPlanEdit { edit: PlanEdit; server: { replayed: boolean; skipped: number | null } }

export async function savePlanEditCore(ctx: Ctx, user: UserRow, key: PlanEditKey, input: PlanEditInput, learningContext?: unknown): Promise<SavedPlanEdit> {
  const loadMeta = (k: PlanEditKey) => ctx.db.prepare(`SELECT ${META} FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(k)) as Omit<PlanEditRow, 'base'> | undefined;
  const conflict = (message: string, edit: PlanEdit | null, reason: string) => new HttpError(409, message, { error: message, reason, edit });
  const now = nowIso();
  // Nachrechnen (Dok. 57 E4) vor dem Schreiben: auf der gespeicherten Ausgangsfassung bzw. der mitgeschickten (erstes Speichern)
  chargeReplay(user.id);
  const stored = ctx.db.prepare(`SELECT base, base_hash, ops, revision, variant_key FROM floorplan_edits WHERE ${WHERE}`).get(...keyArgs(key)) as
    { base: string; base_hash: string; ops: string; revision: number; variant_key: string } | undefined;
  const baseHash = stored?.base_hash ?? input.base?.hash;
  const baseJson = stored?.base ?? input.base?.json;
  // Konflikte (409, unten in der Transaktion) gehen vor: dann nicht erst nachrechnen
  const conflicting = stored
    ? (input.ifRevision !== undefined && input.ifRevision !== stored.revision) || input.variantKey !== stored.variant_key || (!!input.base && (input.base.hash !== stored.base_hash || input.ifRevision === undefined))
    : input.ifRevision !== undefined && input.ifRevision !== 0;
  let next: PlanReplay | null = null;
  let prev: PlanReplay | null = null;
  if (baseHash && baseJson && !conflicting) {
    next = await replayStored(baseHash, baseJson, input.ops, input.opsJson);
    if (next?.parts) {
      // vorige Fassung (für den Vergleich übersprungener Operationen und das Lernen); scheitert sie an den Grenzen, zählt sie nicht
      try {
        prev = stored ? await replayStored(baseHash, baseJson, parseOps(stored.ops), stored.ops) : await replayStored(baseHash, baseJson, [], '[]');
      } catch {
        prev = null;
      }
      const allowed = stored ? (prev?.parts ? prev.skipped : Infinity) : 0;
      if (next.skipped > allowed) {
        const at = next.skippedAt.slice(0, 20);
        throw new HttpError(422, `${next.skipped === 1 ? 'One step' : `${next.skipped} steps`} of the edit cannot be applied to this floor plan`, {
          reason: 'SKIPPED', skipped: next.skipped, skippedAt: at, ops: at.map((i) => input.ops[i]?.op ?? null),
        });
      }
    }
  }
  const serverResult = JSON.stringify(serverResultOf(next, input.ops.length, now));
  let prevOps = '[]';
  const saved = ctx.db.transaction((): Omit<PlanEditRow, 'base'> => {
    const existing = loadMeta(key);
    prevOps = existing?.ops ?? '[]';
    if (!existing) {
      // die Bearbeitung, auf die sich der Aufrufer bezieht, gibt es nicht (mehr): nicht stillschweigend neu anlegen
      if (input.ifRevision !== undefined && input.ifRevision !== 0) {
        throw conflict('The edit was reset in the meantime.', null, 'REVISION');
      }
      if (!input.base) throw new HttpError(400, 'base: the floor plan variant is required when saving for the first time');
      ctx.db
        .prepare(
          `INSERT INTO floorplan_edits (project_id, scenario_id, building_id, block_index, variant_key, generator_version, base, base_hash, ops,
             revision, created_at, updated_at, updated_by, server_result)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(...keyArgs(key), input.variantKey, input.generatorVersion, input.base.json, input.base.hash, input.opsJson, now, now, user.id, serverResult);
    } else {
      const current = planEditFromRow(existing);
      if (input.ifRevision !== undefined && input.ifRevision !== existing.revision) {
        throw conflict('The edit was changed by someone else in the meantime.', current, 'REVISION');
      }
      if (input.variantKey !== existing.variant_key) {
        throw conflict('The edit belongs to a different floor plan variant.', current, 'VARIANT');
      }
      if (input.base && input.base.hash !== existing.base_hash) {
        throw conflict('The floor plan has changed since the edit was started.', current, 'BASE');
      }
      // erstes Speichern (mit Ausgangsfassung, ohne Fassung) trifft auf eine vorhandene Bearbeitung: nicht überschreiben (Review 17.11.:
      // sonst ersetzt ein zweiter Nutzer, der den Abschnitt gleichzeitig begonnen hat, die Operationen des ersten ohne Warnung)
      if (input.base && input.ifRevision === undefined) {
        throw conflict('Someone else has started editing this section in the meantime.', current, 'REVISION');
      }
      // Ausgangsfassung und ihr Generatorstand bleiben unverändert; nur die Operationen werden ersetzt
      ctx.db
        .prepare(`UPDATE floorplan_edits SET ops = ?, revision = revision + 1, updated_at = ?, updated_by = ?, server_result = ? WHERE ${WHERE}`)
        .run(input.opsJson, now, user.id, serverResult, ...keyArgs(key));
    }
    return loadMeta(key)!;
  })();
  // Lernen aus Korrekturen (Dok. 52 §3, L-a): neue bzw. geänderte Operationen als Signale protokollieren (nie blockierend)
  // mit den Server-Ergebnissen beider Fassungen: Raumvergleich statt Deutung einzelner Operationen (Dok. 57 E4)
  const plans = prev?.parts && next?.parts && prevOps === (stored?.ops ?? '[]') ? { prev, next } : undefined;
  // Dok. 131 Stufe 5: Wohnungen aus Bibliotheksmustern gegen die Ausgangsfassung (vorige Fassung nur, wenn sie die gespeicherte ist)
  const patterns = next?.parts && next.baseParts && next.base.units.some((u) => u.pattern)
    ? { base: { variant: next.base, parts: next.baseParts }, prev: stored && plans ? prev : null, next }
    : undefined;
  recordPlanFeedback(ctx, user, key, prevOps, saved.ops, learningContext, plans, patterns);
  return { edit: planEditFromRow(saved), server: { replayed: !!next?.parts, skipped: next?.parts ? next.skipped : null } };
}
