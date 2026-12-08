/**
 * Lernendes API-Gedächtnis (Dok. 88 §8 Stufe 5, Lehre 8 aus Dok. 87): Fehlermeldungen gescheiterter Skripte werden je
 * API-Version gesammelt (gleiche Meldung → Zähler). Ausgewertet wird von Hand: Wiederkehrende Fehler werden als Hinweis in
 * `SCRIPT_HINTS` übernommen, die `read_api_types` im Überblick zeigt. Nichts davon geht automatisch in den Prompt.
 */
import { createHash } from 'node:crypto';
import type { Ctx } from '../../../context.js';
import { nowIso } from '../../ids.js';

/** Version der Skript-API; bei Änderungen der API hochzählen, damit alte Fehler getrennt bleiben */
export const SCRIPT_API_VERSION = '1';

/**
 * Hinweise aus gesammelten Fehlern (von Hand gepflegt). Stand 28.11.2026: aus den Live-Läufen auf Altstadt Dresden und
 * Demo Dresden.
 */
export const SCRIPT_HINTS: string[] = [
  'build.custom throws when the footprint fits nowhere in the zone: leave out position and rotation so it places itself, or check first with geom.inside(geom.rect(x, y, length, depth, rotation), zone.polygon) – instead of trying positions with build.custom; the error message names the size that fits.',
  'build.custom throws on overlap with an existing building: test geom.distance(candidate, b.outline) > 0 against scene.buildings(), or pass replaceExisting: true when the old buildings may go.',
  'Every successful build.* call counts towards the 200 changes, also one you undo later with build.remove. Search positions with geom.* first, then build once.',
  'A caught error inside try/catch leaves nothing behind and does not count as a change – still, do not loop over dozens of trial positions with build.custom: let it place itself, or compare placements with dryRun.',
  'position in build.custom is relative to the SITE centre (like scene coordinates), not to the zone centre.',
];

/** Meldung ohne Zahlen, ids und Anführungen – gleiche Fehlerart, gleicher Schlüssel */
export function normalizeScriptError(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/"[^"]{0,80}"|'[^']{0,80}'/g, '"…"')
    .replace(/-?\d+([.,]\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function recordScriptError(ctx: Ctx, a: { message: string; title?: string; code?: string; dryRun?: boolean }): void {
  try {
    const norm = normalizeScriptError(a.message);
    const key = createHash('sha256').update(`${SCRIPT_API_VERSION}\n${norm}`).digest('hex').slice(0, 32);
    const now = nowIso();
    ctx.db
      .prepare(
        `INSERT INTO agent_script_errors (fingerprint, api_version, pattern, message, sample_title, sample_code, count, dry_runs, first_at, last_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
         ON CONFLICT(fingerprint) DO UPDATE SET count = count + 1, dry_runs = dry_runs + excluded.dry_runs, message = excluded.message,
           sample_title = excluded.sample_title, sample_code = excluded.sample_code, last_at = excluded.last_at`,
      )
      .run(key, SCRIPT_API_VERSION, norm, a.message.slice(0, 2000), (a.title ?? '').slice(0, 200), (a.code ?? '').slice(0, 6000), a.dryRun ? 1 : 0, now, now);
  } catch {
    /* das Protokoll darf den Lauf nie stören */
  }
}

export interface ScriptErrorRow {
  fingerprint: string;
  api_version: string;
  pattern: string;
  message: string;
  sample_title: string;
  sample_code: string;
  count: number;
  dry_runs: number;
  first_at: string;
  last_at: string;
}

/** häufigste Fehler zuerst (Verwaltung) */
export function listScriptErrors(ctx: Ctx, limit = 100): ScriptErrorRow[] {
  return ctx.db.prepare('SELECT * FROM agent_script_errors ORDER BY count DESC, last_at DESC LIMIT ?').all(Math.min(500, Math.max(1, limit))) as ScriptErrorRow[];
}
