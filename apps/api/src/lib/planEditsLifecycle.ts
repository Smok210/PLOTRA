// Grundriss-Bearbeitungen im Lebenslauf einer Variante (Dok. 52, Autonomlauf 17.11.2026; offen aus Dok. 54 §11.1):
// - Variante kopieren → Bearbeitungen mitkopieren (gleiche Gebäude-IDs in der Kopie)
// - Variante speichern → Bearbeitungen entfernter Gebäude aufräumen
// - Freigabe-Link → Bearbeitungen mit Ausgangsfassung nur lesend ausliefern
import type Database from 'better-sqlite3';
import { planEditFromRow, type PlanEdit, type PlanEditRow } from './planEdits.js';

/** alle Bearbeitungen einer Variante in eine andere kopieren (bestehende Ziele bleiben unberührt) */
export function copyPlanEdits(db: Database.Database, projectId: string, fromScenario: string, toScenario: string): number {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO floorplan_edits (project_id, scenario_id, building_id, block_index, variant_key, generator_version, base, base_hash, ops, revision, created_at, updated_at, updated_by, server_result)
       SELECT project_id, ?, building_id, block_index, variant_key, generator_version, base, base_hash, ops, revision, created_at, updated_at, updated_by, server_result
       FROM floorplan_edits WHERE project_id = ? AND scenario_id = ?`
    )
    .run(toScenario, projectId, fromScenario);
  return r.changes;
}

/** Gebäude-IDs einer gespeicherten Variante (plotraObjects), auch verschachtelt (Gebäude in Zonen u. ä.) */
export function buildingIdsOf(objects: unknown): Set<string> {
  const ids = new Set<string>();
  const walk = (x: unknown, depth: number): void => {
    if (depth > 8 || !x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
    const o = x as Record<string, unknown>;
    if (o.type === 'building' && typeof o.id === 'string') ids.add(o.id);
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, depth + 1);
  };
  walk(objects, 0);
  return ids;
}

/** Bearbeitungen von Gebäuden löschen, die es in der Variante nicht mehr gibt; Anzahl gelöschter Abschnitte */
export function prunePlanEdits(db: Database.Database, projectId: string, scenarioId: string, keep: ReadonlySet<string>): number {
  const rows = db.prepare('SELECT DISTINCT building_id FROM floorplan_edits WHERE project_id = ? AND scenario_id = ?').all(projectId, scenarioId) as { building_id: string }[];
  let n = 0;
  const del = db.prepare('DELETE FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? AND building_id = ?');
  for (const { building_id } of rows) if (!keep.has(building_id)) n += del.run(projectId, scenarioId, building_id).changes;
  return n;
}

/** Bearbeitungen einer Variante mit Ausgangsfassung (Freigabe-Link, nur lesend) */
export function listPlanEditsWithBase(db: Database.Database, projectId: string, scenarioId: string): { edit: PlanEdit; base: unknown }[] {
  const rows = db.prepare('SELECT * FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? ORDER BY building_id, block_index').all(projectId, scenarioId) as PlanEditRow[];
  return rows.map((row) => {
    let base: unknown = null;
    try { base = JSON.parse(row.base); } catch { /* beschädigt: ohne Ausgangsfassung */ }
    // anonyme Betrachter: keine internen Nutzer-IDs (wie die übrigen /shared-Antworten)
    return { edit: { ...planEditFromRow(row), updatedBy: '' }, base };
  }).filter((x) => x.base !== null);
}
