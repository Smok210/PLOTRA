/**
 * Verwaltung · Datenexport eines Nutzers (Auskunft nach Art. 15 DSGVO): alle Zeilen, die dem Konto zugeordnet sind, als JSON.
 * - Tabellen werden über ihre Spalten gefunden (user_id, creator_id, created_by), neue Tabellen sind damit automatisch dabei.
 * - Geheimnisse bleiben draußen: Spalten mit hash, token, secret, password oder key im Namen.
 * - Sehr lange Texte (Geometrie, Grundriss-Daten) werden gekürzt; die Auskunft betrifft personenbezogene Daten, nicht jede
 *   Rechenzwischenstufe. Höchstens MAX_ZEILEN je Tabelle.
 * Jeder Export steht im Protokoll.
 */
import type { Ctx } from '../context.js';
import { audit } from './admin.js';
import type { UserRow } from './auth.js';
import { HttpError } from './errors.js';
import { nowIso } from './ids.js';

const NUTZER_SPALTEN = ['user_id', 'creator_id', 'created_by'] as const;
const GEHEIM = /hash|token|secret|password|(^|_)key$/i;
/** reine Zwischenspeicher ohne personenbezogene Inhalte */
const AUSSER = new Set(['users', 'floorplan_cache', 'zensus_db_cache']);
const MAX_ZEILEN = 5000;
const MAX_TEXT = 20_000;

function wert(v: unknown): unknown {
  if (typeof v === 'string' && v.length > MAX_TEXT) return `[gekürzt: ${v.length} Zeichen]`;
  if (Buffer.isBuffer(v)) return `[binär: ${v.length} Bytes]`;
  return v;
}

export function exportUserData(ctx: Ctx, admin: UserRow, id: string) {
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!user) throw new HttpError(404, 'User not found');
  const sauber = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !GEHEIM.test(k)).map(([k, v]) => [k, wert(v)]));

  const tabellen = (ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[])
    .map((t) => t.name)
    .filter((t) => !AUSSER.has(t));
  const daten: Record<string, { spalte: string; zeilen: Record<string, unknown>[]; gekuerzt?: boolean }> = {};
  for (const t of tabellen) {
    const spalten = new Set((ctx.db.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name));
    for (const s of NUTZER_SPALTEN) {
      if (!spalten.has(s)) continue;
      const zeilen = ctx.db.prepare(`SELECT * FROM "${t}" WHERE "${s}" = ? LIMIT ?`).all(id, MAX_ZEILEN + 1) as Record<string, unknown>[];
      if (!zeilen.length) continue;
      const key = NUTZER_SPALTEN.filter((x) => spalten.has(x)).length > 1 ? `${t}.${s}` : t;
      daten[key] = { spalte: s, zeilen: zeilen.slice(0, MAX_ZEILEN).map(sauber), ...(zeilen.length > MAX_ZEILEN ? { gekuerzt: true } : {}) };
    }
  }
  audit(ctx, admin.id, 'user.export', 'user', id, { tables: Object.keys(daten).length });
  return {
    erstellt: nowIso(),
    hinweis:
      'Auskunft nach Art. 15 DSGVO: alle dem Konto zugeordneten Daten aus der PLOTRA-App. Zugangsgeheimnisse (Passwort-Hashes, Tokens, Schlüssel) sind nicht enthalten; sehr lange technische Felder sind gekürzt.',
    konto: sauber(user),
    daten,
  };
}
