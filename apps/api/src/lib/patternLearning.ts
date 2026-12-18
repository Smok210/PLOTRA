/**
 * Lernen aus Mustern (Dok. 131 §6, Stufe 5).
 *
 * 1. Nutzung: Nach jedem Auftrag zählt der Server je Bibliotheksmuster, in wie vielen Abschnitten es im besten Grundriss gewählt
 *    wurde (`unit_pattern_usage`, eine Zeile je Büro, Projekt und Abschnitt – Neuberechnungen zählen nicht doppelt).
 * 2. Urteil der Bearbeitung: Beim Speichern einer Bearbeitung wird jede Wohnung, die aus einem Bibliotheksmuster stammt (DTO
 *    `units[].pattern`), mit ihrem Ausgangsstand verglichen: unverändert = behalten (+1), Raum geteilt/verbunden/umgewidmet, Typ
 *    getauscht oder Flächen um ≥ 10 % verschoben = stark bearbeitet (−1), dazwischen leicht bearbeitet (0). Ein Signal entsteht nur,
 *    wenn sich das Urteil gegenüber der vorigen Fassung ändert; je Projekt zählt das letzte (lib/learning.ts aggregate).
 * 3. Gewicht: Die Signale laufen durch das vorhandene Lernen (Mindestzahl Projekte bzw. Büros, ±10 % je Stufe, höchstens drei Stufen,
 *    eine Stufe je Version, Rücknahme) und ergeben `patternScale` je Muster, Büro und global (global nur allgemeine Muster). Der Faktor
 *    verschiebt den Zuschlag `prior` des Musters (lib/unitPatterns.ts activeUnitPatterns).
 */
import type { Ctx } from '../context.js';
import { nowIso } from './ids.js';
import { officeOf } from './learning.js';
import { diffPlanRooms, type PlanState, type RoomRef } from '@plotra/planedit';

export type PatternVerdict = 'kept' | 'minor' | 'edited';

/** Anteil der Wohnfläche, ab dem verschobene Flächen als starke Bearbeitung zählen */
export const PATTERN_EDIT_SHARE = 0.1;
/** darunter gilt die Wohnung als unverändert (Rundung, Nachrechnung) */
export const PATTERN_KEEP_SHARE = 0.02;

interface UnitLike { index: number; unitType: string; pattern?: string }

/** Wohnungsnummer (Variante, wie units[].index) je Teilstück und Modell-Wohnung (u1, u2 … je Teilstück, fortlaufend über die Teilstücke) */
function unitIndexOf(s: PlanState): (r: Pick<RoomRef, 'part' | 'unitId'>) => number | null {
  const offset: number[] = [];
  let base = 0;
  for (const p of s.parts ?? []) {
    offset.push(base);
    const nums = p.rooms.map((r) => Number(/^u(\d+)$/.exec(r.unitId ?? '')?.[1] ?? 0));
    base += Math.max(0, ...nums);
  }
  return (r) => {
    const k = Number(/^u(\d+)$/.exec(r.unitId ?? '')?.[1] ?? 0);
    return k > 0 && offset[r.part] !== undefined ? offset[r.part]! + k : null;
  };
}

/** Urteil je Wohnung aus einem Bibliotheksmuster: Ausgangsstand → Stand (Wohnungsnummer → Muster, Urteil) */
export function patternVerdicts(units: readonly UnitLike[], base: PlanState, state: PlanState): Map<number, { pattern: string; unitType: string; verdict: PatternVerdict; share: number }> {
  const out = new Map<number, { pattern: string; unitType: string; verdict: PatternVerdict; share: number }>();
  const own = units.filter((u) => typeof u.pattern === 'string' && u.pattern);
  if (!own.length || !base.parts || !state.parts) return out;
  const d = diffPlanRooms(base, state);
  const idx = unitIndexOf(base);
  const area = new Map<number, number>();
  for (const [part, p] of base.parts.entries()) for (const r of p.rooms) {
    const i = idx({ part, unitId: r.unitId });
    if (i !== null) area.set(i, (area.get(i) ?? 0) + r.areaM2);
  }
  const strong = new Set<number>();
  const moved = new Map<number, number>();
  const at = (r: RoomRef) => idx(r);
  for (const x of d.split) { const i = at(x.parent); if (i !== null) strong.add(i); }
  for (const x of d.merged) { const i = at(x.gone); if (i !== null) strong.add(i); }
  for (const x of d.retyped) { const i = at(x.before); if (i !== null) strong.add(i); }
  for (const x of d.unitRetyped) strong.add(x.index);
  for (const x of d.resized) { const i = at(x.before); if (i !== null) moved.set(i, (moved.get(i) ?? 0) + Math.abs(x.dA)); }
  for (const u of own) {
    const a = area.get(u.index) ?? 0;
    const share = a > 0 ? (moved.get(u.index) ?? 0) / a : 0;
    // Möbel zählen nicht: sie gehören zur Einrichtung, nicht zum Zuschnitt des Musters
    const verdict: PatternVerdict = strong.has(u.index) || share >= PATTERN_EDIT_SHARE ? 'edited' : share >= PATTERN_KEEP_SHARE ? 'minor' : 'kept';
    out.set(u.index, { pattern: u.pattern!, unitType: u.unitType, verdict, share: Math.round(share * 1000) / 1000 });
  }
  return out;
}

export interface PatternSignal {
  signal: 'pattern.kept' | 'pattern.minor' | 'pattern.edited';
  unitIndex: number;
  pattern: string;
  unitType: string;
  value: 1 | 0 | -1;
  share: number;
  label_de: string;
}

const VALUE: Record<PatternVerdict, 1 | 0 | -1> = { kept: 1, minor: 0, edited: -1 };
const VERDICT_DE: Record<PatternVerdict, string> = { kept: 'unverändert behalten', minor: 'leicht bearbeitet', edited: 'stark bearbeitet' };

/**
 * Signale einer gespeicherten Bearbeitung: Urteil Ausgangsstand → neue Fassung, nur wo es sich gegenüber der vorigen Fassung
 * geändert hat (erste Fassung: alle Wohnungen aus Mustern).
 */
export function patternSignals(units: readonly UnitLike[], base: PlanState, prev: PlanState | null, next: PlanState): PatternSignal[] {
  const now = patternVerdicts(units, base, next);
  const before = prev ? patternVerdicts(units, base, prev) : null;
  const out: PatternSignal[] = [];
  for (const [i, v] of [...now].sort((a, b) => a[0] - b[0])) {
    if (before?.get(i)?.verdict === v.verdict) continue;
    out.push({
      signal: `pattern.${v.verdict}`, unitIndex: i, pattern: v.pattern, unitType: v.unitType, value: VALUE[v.verdict], share: v.share,
      label_de: `Wohnung ${i} aus Muster ${v.pattern}: ${VERDICT_DE[v.verdict]}${v.share > 0 ? ` (${Math.round(v.share * 100)} % der Fläche verschoben)` : ''}`,
    });
  }
  return out;
}

/* ---------------- Nutzung ---------------- */

/** Wohnungen je Bibliotheksmuster im besten Grundriss eines Abschnitts */
export function patternCounts(plan: unknown): Map<string, number> {
  const m = new Map<string, number>();
  const units = (plan as { variants?: { units?: UnitLike[] }[] } | null | undefined)?.variants?.[0]?.units ?? [];
  for (const u of units) if (u.pattern) m.set(u.pattern, (m.get(u.pattern) ?? 0) + 1);
  return m;
}

/** Nutzung eines Abschnitts festhalten (ersetzt die Zeilen des Abschnitts: ein Muster, das nicht mehr gewählt wird, fällt heraus) */
export function recordPatternUsage(ctx: Ctx, officeKey: string, projectId: string, buildingId: string, blockIndex: number, counts: Map<string, number>): void {
  const now = nowIso();
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM unit_pattern_usage WHERE office_key = ? AND project_id = ? AND building_id = ? AND block_index = ?').run(officeKey, projectId, buildingId, blockIndex);
    const ins = ctx.db.prepare('INSERT INTO unit_pattern_usage (office_key, pattern_id, project_id, building_id, block_index, units, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [id, n] of counts) ins.run(officeKey, id, projectId, buildingId, blockIndex, n, now);
  })();
}

export interface PatternStats {
  /** Abschnitte (Projekt × Gebäude × Geschossblock), in denen das Muster im besten Grundriss steht */
  sections: number;
  projects: number;
  units: number;
  /** Urteile der Bearbeitungen (letztes je Projekt und Wohnung) */
  kept: number;
  minor: number;
  edited: number;
}

/** Nutzungszahlen je Muster; `officeKey` null = über alle Büros (Admin, allgemeine Muster) */
export function patternStats(ctx: Ctx, ids: readonly string[], officeKey: string | null): Map<string, PatternStats> {
  const out = new Map<string, PatternStats>();
  if (!ids.length) return out;
  const q = ids.map(() => '?').join(',');
  const use = ctx.db
    .prepare(`SELECT pattern_id, COUNT(*) AS sections, COUNT(DISTINCT project_id) AS projects, SUM(units) AS units FROM unit_pattern_usage WHERE pattern_id IN (${q})${officeKey !== null ? ' AND office_key = ?' : ''} GROUP BY pattern_id`)
    .all(...ids, ...(officeKey !== null ? [officeKey] : [])) as { pattern_id: string; sections: number; projects: number; units: number }[];
  for (const id of ids) out.set(id, { sections: 0, projects: 0, units: 0, kept: 0, minor: 0, edited: 0 });
  for (const r of use) Object.assign(out.get(r.pattern_id)!, { sections: r.sections, projects: r.projects, units: r.units });
  // letztes Urteil je Projekt, Abschnitt und Wohnung
  const sig = ctx.db
    .prepare(
      `SELECT other_type AS pattern_id, signal FROM plan_feedback WHERE id IN (
         SELECT MAX(id) FROM plan_feedback WHERE signal LIKE 'pattern.%' AND other_type IN (${q})${officeKey !== null ? ' AND office_key = ?' : ''}
         GROUP BY project_hash, building_id, block_index, element_id, other_type)`,
    )
    .all(...ids, ...(officeKey !== null ? [officeKey] : [])) as { pattern_id: string; signal: string }[];
  for (const r of sig) {
    const s = out.get(r.pattern_id);
    if (!s) continue;
    if (r.signal === 'pattern.kept') s.kept++;
    else if (r.signal === 'pattern.edited') s.edited++;
    else s.minor++;
  }
  return out;
}

/** Nutzung nach einem Auftrag (lib/floorplans.ts): je fertigem Abschnitt die Muster des besten Grundrisses; Fehler nur protokolliert */
export function recordJobPatternUsage(ctx: Ctx, userId: string, projectId: string, buildingId: string, blocks: { blockIndex: number; plan?: unknown }[]): void {
  try {
    if (!blocks.length) return;
    const user = ctx.db.prepare('SELECT id, company, email FROM users WHERE id = ?').get(userId) as { id: string; company: string | null; email: string | null } | undefined;
    if (!user) return;
    const office = officeOf(user).key;
    for (const b of blocks) recordPatternUsage(ctx, office, projectId, buildingId, b.blockIndex, patternCounts(b.plan));
  } catch (err) {
    console.warn('[patterns] Nutzung nicht gezählt:', err instanceof Error ? err.message : err);
  }
}
