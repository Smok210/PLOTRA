/**
 * Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026: „Lass den Assistenten neue Grundrisstypologien entwickeln können“; Geltung:
 * „Für mein Büro“). Der Assistent entwirft ein Muster als Daten (@plotra/floorplan customPatternFromSpec), der Prüfstand leitet es
 * ab (benchCustomPattern), es wird als Entwurf beim Büro gespeichert. Erst freigegeben ('active') rechnen alle Grundrisse des Büros
 * damit (routes/floorplans.ts → JobRequest.customPatterns); 'off' schaltet es aus, ohne es zu löschen.
 */
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import type { UserRow } from './auth.js';
import { loadFloorplan } from './floorplans.js';
import { officeOf } from './learning.js';
import { nowIso } from './ids.js';

export type UnitPatternStatus = 'draft' | 'active' | 'off';

export interface UnitPatternRow {
  office_key: string;
  id: string;
  label_de: string;
  unit_type: string;
  pattern: string;
  bench: string;
  status: UnitPatternStatus;
  project_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Höchstzahl gespeicherter Muster je Büro (Entwürfe eingeschlossen) */
export const MAX_PATTERNS_PER_OFFICE = 60;

export const officeKeyOf = (user: UserRow) => officeOf(user).key;

export function listUnitPatterns(ctx: Ctx, user: UserRow): UnitPatternRow[] {
  return ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? ORDER BY updated_at DESC').all(officeKeyOf(user)) as UnitPatternRow[];
}

export function getUnitPattern(ctx: Ctx, user: UserRow, id: string): UnitPatternRow | undefined {
  return ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? AND id = ?').get(officeKeyOf(user), id) as UnitPatternRow | undefined;
}

/** Entwurf speichern (gleicher Inhalt = gleiche Kennung: aktualisiert Prüfstand und Zeit, Status bleibt) */
export function saveUnitPatternDraft(ctx: Ctx, user: UserRow, pattern: { id: string; label_de: string; unitTypes: string[] }, bench: unknown, projectId: string | null): UnitPatternRow {
  const key = officeKeyOf(user);
  const now = nowIso();
  const existing = getUnitPattern(ctx, user, pattern.id);
  if (!existing) {
    const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM unit_patterns WHERE office_key = ?').get(key) as { n: number }).n;
    if (n >= MAX_PATTERNS_PER_OFFICE) {
      // ältesten Entwurf verdrängen; freigegebene bleiben
      const old = ctx.db.prepare("SELECT id FROM unit_patterns WHERE office_key = ? AND status = 'draft' ORDER BY updated_at ASC LIMIT 1").get(key) as { id: string } | undefined;
      if (!old) throw new Error(`Das Büro hat bereits ${MAX_PATTERNS_PER_OFFICE} Muster. Bitte nicht mehr benötigte löschen.`);
      ctx.db.prepare('DELETE FROM unit_patterns WHERE office_key = ? AND id = ?').run(key, old.id);
    }
    ctx.db
      .prepare('INSERT INTO unit_patterns (office_key, id, label_de, unit_type, pattern, bench, status, project_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(key, pattern.id, pattern.label_de, pattern.unitTypes[0] ?? '', toJson(pattern), toJson(bench ?? {}), 'draft', projectId, user.id, now, now);
  } else {
    ctx.db.prepare('UPDATE unit_patterns SET bench = ?, label_de = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(toJson(bench ?? {}), pattern.label_de, now, key, pattern.id);
  }
  return getUnitPattern(ctx, user, pattern.id)!;
}

export function setUnitPatternStatus(ctx: Ctx, user: UserRow, id: string, status: UnitPatternStatus): UnitPatternRow | undefined {
  ctx.db.prepare('UPDATE unit_patterns SET status = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(status, nowIso(), officeKeyOf(user), id);
  return getUnitPattern(ctx, user, id);
}

export function deleteUnitPattern(ctx: Ctx, user: UserRow, id: string): boolean {
  return ctx.db.prepare('DELETE FROM unit_patterns WHERE office_key = ? AND id = ?').run(officeKeyOf(user), id).changes > 0;
}

/**
 * Freigegebene Muster des Büros für eine Grundrissberechnung (geprüft mit validCustomPatterns des Pakets; ungültige fallen weg).
 * null = keine.
 */
export async function activeUnitPatterns(ctx: Ctx, user: UserRow): Promise<{ patterns: unknown[]; labels: string[] } | null> {
  const rows = ctx.db.prepare("SELECT id, label_de, pattern FROM unit_patterns WHERE office_key = ? AND status = 'active' ORDER BY id").all(officeKeyOf(user)) as Pick<UnitPatternRow, 'id' | 'label_de' | 'pattern'>[];
  if (!rows.length) return null;
  const fp = await loadFloorplan();
  const raw = rows.map((r) => fromJson<unknown>(r.pattern, null));
  const valid = fp?.validCustomPatterns ? fp.validCustomPatterns(raw) : [];
  if (!valid.length) return null;
  const ids = new Set(valid.map((p) => p.id));
  return { patterns: valid, labels: rows.filter((r) => ids.has(r.id)).map((r) => r.label_de) };
}

/** Sicht für App und Assistent (ohne Grammatik) */
export function patternView(r: UnitPatternRow) {
  const bench = fromJson<Record<string, unknown>>(r.bench, {});
  const p = fromJson<Record<string, unknown>>(r.pattern, {});
  return {
    id: r.id,
    label: r.label_de,
    unitType: r.unit_type,
    status: r.status,
    slotKinds: p.slotKinds ?? [],
    typologies: p.typologies ?? [],
    family: p.family ?? null,
    projectId: r.project_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    bench: {
      passes: bench.passes ?? false,
      derived: bench.derived ?? 0,
      applicable: bench.applicable ?? 0,
      widths: bench.widths ?? null,
      depths: bench.depths ?? null,
      byVariant: bench.byVariant ?? [],
      reasons: bench.reasons_de ?? [],
      rooms: bench.rooms ?? [],
      diagnosis: bench.diagnosis ?? null,
    },
    preview: bench.preview ?? null,
  };
}
