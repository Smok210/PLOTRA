/**
 * Erschließungsvarianten des Büros (Nutzer 29.11.2026: „… auch Erschließungstypen“; Geltung je Büro). Eine Variante ist eine Familie
 * der Baukörper-Teilung der Engine (typologies.ts, Kennung KX-…: Art Spänner/Laubengang/Mittelgang, Wohnungen je Abschnitt,
 * Wohnungstypen, Tiefe, Länge, Vorrang). Kern-, Galerie- und Flurgeometrie bleiben die der Engine. Freigegebene Varianten gehen in
 * jede Generierung des Büros (BlockPlanConfig.customFamilies) – auf dem Server (Assistent) und in der App (GET /access-variants).
 */
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import type { UserRow } from './auth.js';
import { officeOf } from './learning.js';
import { nowIso } from './ids.js';

export type AccessVariantStatus = 'draft' | 'active' | 'off';
export interface AccessVariantRow {
  office_key: string;
  id: string;
  label_de: string;
  bench: string;
  status: AccessVariantStatus;
  project_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
export const MAX_ACCESS_VARIANTS = 40;
const key = (user: UserRow) => officeOf(user).key;

export function listAccessVariants(ctx: Ctx, user: UserRow): AccessVariantRow[] {
  return ctx.db.prepare('SELECT * FROM access_variants WHERE office_key = ? ORDER BY updated_at DESC').all(key(user)) as AccessVariantRow[];
}
export function getAccessVariant(ctx: Ctx, user: UserRow, id: string): AccessVariantRow | undefined {
  return ctx.db.prepare('SELECT * FROM access_variants WHERE office_key = ? AND id = ?').get(key(user), id) as AccessVariantRow | undefined;
}
export function saveAccessVariantDraft(ctx: Ctx, user: UserRow, id: string, label: string, bench: unknown, projectId: string | null): AccessVariantRow {
  const k = key(user);
  const now = nowIso();
  if (!getAccessVariant(ctx, user, id)) {
    const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM access_variants WHERE office_key = ?').get(k) as { n: number }).n;
    if (n >= MAX_ACCESS_VARIANTS) {
      const old = ctx.db.prepare("SELECT id FROM access_variants WHERE office_key = ? AND status = 'draft' ORDER BY updated_at ASC LIMIT 1").get(k) as { id: string } | undefined;
      if (!old) throw new Error(`Das Büro hat bereits ${MAX_ACCESS_VARIANTS} Erschließungsvarianten. Bitte nicht mehr benötigte löschen.`);
      ctx.db.prepare('DELETE FROM access_variants WHERE office_key = ? AND id = ?').run(k, old.id);
    }
    ctx.db
      .prepare('INSERT INTO access_variants (office_key, id, label_de, bench, status, project_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(k, id, label, toJson(bench ?? {}), 'draft', projectId, user.id, now, now);
  } else {
    ctx.db.prepare('UPDATE access_variants SET bench = ?, label_de = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(toJson(bench ?? {}), label, now, k, id);
  }
  return getAccessVariant(ctx, user, id)!;
}
export function setAccessVariantStatus(ctx: Ctx, user: UserRow, id: string, status: AccessVariantStatus): AccessVariantRow | undefined {
  ctx.db.prepare('UPDATE access_variants SET status = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(status, nowIso(), key(user), id);
  return getAccessVariant(ctx, user, id);
}
export function deleteAccessVariant(ctx: Ctx, user: UserRow, id: string): boolean {
  return ctx.db.prepare('DELETE FROM access_variants WHERE office_key = ? AND id = ?').run(key(user), id).changes > 0;
}

/** Kennungen der freigegebenen Varianten des Büros (für BlockPlanConfig.customFamilies) */
export function activeAccessVariantIds(ctx: Ctx, user: UserRow): string[] {
  return (ctx.db.prepare("SELECT id FROM access_variants WHERE office_key = ? AND status = 'active' ORDER BY id").all(key(user)) as { id: string }[]).map((r) => r.id);
}

/**
 * Projekteinstellungen der Engine mit den Varianten des Büros: freigegebene in customFamilies; `only` = nur diese eine Variante, wo
 * sie passt (Assistent: „mit dieser Erschließung generieren“, auch als Entwurf).
 */
export function withAccessVariants(ctx: Ctx, user: UserRow, config: Record<string, any>, only?: string): Record<string, any> {
  const ids = only ? [only] : activeAccessVariantIds(ctx, user);
  if (!ids.length) return config;
  const bpc = (config?.blockPlanConfig ?? {}) as Record<string, unknown>;
  return { ...config, blockPlanConfig: { ...bpc, customFamilies: ids, ...(only ? { onlyCustomFamilies: true } : {}) } };
}

export function accessVariantView(r: AccessVariantRow) {
  const b = fromJson<Record<string, any>>(r.bench, {});
  return { id: r.id, label: r.label_de, status: r.status, spec: b.spec ?? null, casesOk: b.casesOk ?? 0, cases: b.cases ?? [], sketch: b.sketch ?? null, probe: b.probe ?? null, coreNote: b.coreNote ?? null, projectId: r.project_id, updatedAt: r.updated_at };
}
