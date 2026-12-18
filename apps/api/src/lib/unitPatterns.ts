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
import { createHash } from 'node:crypto';
import { patternStats, reworkSuggestions, type PatternStats, type ReworkSuggestion } from './patternLearning.js';
import { ROOM_DE } from './learning.js';
import { impactOf, startImpact } from './patternImpact.js';
import { modulePreview, moduleSimilarKey } from './modulePatterns.js';

export type UnitPatternStatus = 'draft' | 'active' | 'off';
/** Prüfung durch den Admin (Dok. 131 §10.1/§10.2): jedes Muster aus Plan geht in die Warteschlange, außer „nur für mein Büro“ */
export type UnitPatternReview = 'pending' | 'released' | 'rejected' | 'returned' | null;
/** Büroschlüssel der allgemeinen Bibliothek (vom Admin freigegebene Muster für alle) */
export const GENERAL_OFFICE_KEY = '*';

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
  /** Dok. 131 Stufe 2 */
  scope?: 'office' | 'general';
  review?: UnitPatternReview;
  review_note?: string | null;
  released_id?: string | null;
  /** JSON: Anfrage (Vorher/Nachher/Feld) und Prüfergebnis (Rücktest, Probefelder, Änderungen) */
  source?: string;
  /** allgemeine Muster: Büro, aus dem der Vorschlag kam (nur in der Verwaltung sichtbar) */
  origin_office?: string | null;
  /** Dok. 121 §18: Nutzung (apartments | hotel | student | office) und Art (unit = Wohnungsmuster, module = Zimmer-/Büromodul) */
  use_id?: string;
  kind?: string;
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
 * Freigegebene Muster des Büros und die allgemeinen Muster für eine Grundrissberechnung (geprüft mit validCustomPatterns des Pakets;
 * ungültige fallen weg).
 * null = keine.
 */
/**
 * Wirkung des gelernten Gewichts (Dok. 131 Stufe 5) auf den Zuschlag `prior` (kleiner = bevorzugt): Faktor 1,3 (drei Stufen
 * „behalten“) senkt ihn um 0,075, Faktor 0,7 hebt ihn um 0,075 (Muster aus Plänen starten mit 0,05).
 */
export const PRIOR_SPAN = 0.25;
export function learnedPrior(prior: number, factor: number | undefined): number {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor === 1) return prior;
  return Math.round(Math.max(0, Math.min(1, prior + (1 - factor) * PRIOR_SPAN)) * 1000) / 1000;
}

export async function activeUnitPatterns(ctx: Ctx, user: UserRow, patternScale?: Record<string, number>): Promise<{ patterns: unknown[]; labels: string[] } | null> {
  // nur Wohnungsmuster: Zimmer- und Büromodule (Dok. 121 §18) rechnet der Wohnungsgenerator nicht
  const own = ctx.db.prepare("SELECT id, label_de, pattern FROM unit_patterns WHERE office_key = ? AND status = 'active' AND kind = 'unit' AND use_id = 'apartments' ORDER BY id").all(officeKeyOf(user)) as Pick<UnitPatternRow, 'id' | 'label_de' | 'pattern'>[];
  // Dok. 131 §5: die allgemeinen Muster laufen in jeden Auftrag, außer das Büro hat sie für sich ausgeschaltet
  const off = optedOut(ctx, user);
  const general = (ctx.db.prepare("SELECT id, label_de, pattern FROM unit_patterns WHERE office_key = ? AND status = 'active' AND kind = 'unit' AND use_id = 'apartments' ORDER BY id").all(GENERAL_OFFICE_KEY) as Pick<UnitPatternRow, 'id' | 'label_de' | 'pattern'>[]).filter((r) => !off.has(r.id));
  const rows = [...own, ...general];
  if (!rows.length) return null;
  const fp = await loadFloorplan();
  const raw = rows.map((r) => {
    const p = fromJson<Record<string, unknown> | null>(r.pattern, null);
    const f = patternScale?.[r.id];
    return p && typeof p.prior === 'number' && f !== undefined ? { ...p, prior: learnedPrior(p.prior, f) } : p;
  });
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
    use: r.use_id ?? 'apartments',
    kind: r.kind ?? 'unit',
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
    preview: bench.preview ?? (r.kind === 'module' ? modulePreview(r.pattern) : null),
  };
}

/* ---------------- Muster aus Plänen: Büro, Vorschlag, allgemein (Dok. 131 Stufe 2) ---------------- */

export interface PlanPatternSource {
  request: unknown;
  outcome: { reproduced: boolean; maxDevMm: number | null; devByTag: unknown[]; probes: unknown[]; changes: unknown[] };
}

const sourceJson = (src: PlanPatternSource) => toJson(src);

/**
 * Muster aus einem bearbeiteten Plan beim Büro speichern: Entwurf wie die Muster des Assistenten; Prüfung „ausstehend“ (geht in
 * die Warteschlange des Admins), außer `onlyOffice`. Gleicher Inhalt = gleiche Kennung: Quelle und Zeit werden erneuert.
 */
export function savePlanPattern(ctx: Ctx, user: UserRow, pattern: { id: string; label_de: string; unitTypes: string[] }, src: PlanPatternSource, opts: { onlyOffice: boolean; projectId: string | null }): UnitPatternRow {
  const row = saveUnitPatternDraft(ctx, user, pattern, { passes: true, derived: src.outcome.probes.length, applicable: src.outcome.probes.length }, opts.projectId);
  const review: UnitPatternReview = opts.onlyOffice ? null : row.review === 'released' ? 'released' : 'pending';
  ctx.db.prepare('UPDATE unit_patterns SET source = ?, review = ?, review_note = NULL, updated_at = ? WHERE office_key = ? AND id = ?').run(sourceJson(src), review, nowIso(), row.office_key, row.id);
  // Dok. 131 §18: Wirkung an den Prüfgebäuden für die Prüfansicht des Admins (im Hintergrund)
  if (review === 'pending' && !impactOf(getUnitPattern(ctx, user, pattern.id)!)) startImpact(ctx, row.office_key, row.id);
  return getUnitPattern(ctx, user, pattern.id)!;
}

/** Ein Büromuster nachträglich für alle vorschlagen (oder den Vorschlag zurückziehen) */
export function proposeUnitPattern(ctx: Ctx, user: UserRow, id: string, propose: boolean): UnitPatternRow | undefined {
  const row = getUnitPattern(ctx, user, id);
  if (!row) return undefined;
  if (row.review === 'released') return row;
  ctx.db.prepare('UPDATE unit_patterns SET review = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(propose ? 'pending' : null, nowIso(), row.office_key, id);
  if (propose && (row.kind ?? 'unit') === 'unit' && !impactOf(row)) startImpact(ctx, row.office_key, id);
  return getUnitPattern(ctx, user, id);
}

export function getGeneralPattern(ctx: Ctx, id: string): UnitPatternRow | undefined {
  return ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? AND id = ?').get(GENERAL_OFFICE_KEY, id) as UnitPatternRow | undefined;
}

export function listGeneralPatterns(ctx: Ctx, status?: UnitPatternStatus): UnitPatternRow[] {
  return (status
    ? ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? AND status = ? ORDER BY updated_at DESC').all(GENERAL_OFFICE_KEY, status)
    : ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? ORDER BY updated_at DESC').all(GENERAL_OFFICE_KEY)) as UnitPatternRow[];
}

/** Allgemeine Muster, die das Büro für sich ausgeschaltet hat */
export function optedOut(ctx: Ctx, user: UserRow): Set<string> {
  return new Set((ctx.db.prepare('SELECT pattern_id FROM unit_pattern_opt_out WHERE office_key = ?').all(officeKeyOf(user)) as { pattern_id: string }[]).map((r) => r.pattern_id));
}

export function setGeneralOptOut(ctx: Ctx, user: UserRow, id: string, off: boolean): void {
  if (off) ctx.db.prepare('INSERT OR IGNORE INTO unit_pattern_opt_out (office_key, pattern_id, created_at) VALUES (?, ?, ?)').run(officeKeyOf(user), id, nowIso());
  else ctx.db.prepare('DELETE FROM unit_pattern_opt_out WHERE office_key = ? AND pattern_id = ?').run(officeKeyOf(user), id);
}

/** Allgemeines Muster anlegen bzw. erneuern (freigegeben, für alle Berechnungen) */
export function saveGeneralPattern(ctx: Ctx, admin: UserRow, pattern: { id: string; label_de: string; unitTypes: string[] }, src: PlanPatternSource | null, originOffice: string | null): UnitPatternRow {
  const now = nowIso();
  const existing = getGeneralPattern(ctx, pattern.id);
  if (existing) {
    ctx.db.prepare("UPDATE unit_patterns SET pattern = ?, label_de = ?, status = 'active', updated_at = ? WHERE office_key = ? AND id = ?").run(toJson(pattern), pattern.label_de, now, GENERAL_OFFICE_KEY, pattern.id);
  } else {
    ctx.db
      .prepare("INSERT INTO unit_patterns (office_key, id, label_de, unit_type, pattern, bench, status, project_id, created_by, created_at, updated_at, scope, review, source, origin_office) VALUES (?, ?, ?, ?, ?, '{}', 'active', NULL, ?, ?, ?, 'general', 'released', ?, ?)")
      .run(GENERAL_OFFICE_KEY, pattern.id, pattern.label_de, pattern.unitTypes[0] ?? '', toJson(pattern), admin.id, now, now, src ? sourceJson(src) : '{}', originOffice);
  }
  return getGeneralPattern(ctx, pattern.id)!;
}

export function setGeneralStatus(ctx: Ctx, id: string, status: 'active' | 'off'): UnitPatternRow | undefined {
  ctx.db.prepare('UPDATE unit_patterns SET status = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(status, nowIso(), GENERAL_OFFICE_KEY, id);
  return getGeneralPattern(ctx, id);
}

export function deleteGeneralPattern(ctx: Ctx, id: string): boolean {
  const ok = ctx.db.prepare('DELETE FROM unit_patterns WHERE office_key = ? AND id = ?').run(GENERAL_OFFICE_KEY, id).changes > 0;
  if (ok) {
    ctx.db.prepare('DELETE FROM unit_pattern_opt_out WHERE pattern_id = ?').run(id);
    ctx.db.prepare("UPDATE unit_patterns SET review = NULL, released_id = NULL WHERE released_id = ?").run(id);
  }
  return ok;
}

/** Warteschlange des Admins: vorgeschlagene Büromuster, älteste zuerst */
export function reviewQueue(ctx: Ctx): UnitPatternRow[] {
  return ctx.db.prepare("SELECT * FROM unit_patterns WHERE review = 'pending' AND office_key <> ? ORDER BY updated_at ASC").all(GENERAL_OFFICE_KEY) as UnitPatternRow[];
}

export function getOfficePattern(ctx: Ctx, officeKey: string, id: string): UnitPatternRow | undefined {
  return ctx.db.prepare('SELECT * FROM unit_patterns WHERE office_key = ? AND id = ?').get(officeKey, id) as UnitPatternRow | undefined;
}

export function markReviewed(ctx: Ctx, officeKey: string, id: string, review: 'released' | 'rejected' | 'returned', note: string | null, releasedId: string | null): void {
  ctx.db.prepare('UPDATE unit_patterns SET review = ?, review_note = ?, released_id = ?, updated_at = ? WHERE office_key = ? AND id = ?').run(review, note, releasedId, nowIso(), officeKey, id);
}

/** Sicht eines Musters aus Plan: Prüfansicht (Änderungen, Probefelder, Rücktest) und Prüfstatus */
type SketchRect = { x0: number; y0: number; x1: number; y1: number };
/** Vorschau (m, wie die Muster des Generators) aus der gespeicherten Skizze und dem Feld des Plans */
function sketchPreview(req: unknown) {
  const q = (req ?? {}) as { after?: { W?: number; D?: number; rooms?: { type: string; rects: SketchRect[] }[]; voids?: SketchRect[] }; field?: { variant?: string; spec?: { shafts?: SketchRect[] } } };
  const a = q.after;
  if (!a || typeof a.W !== 'number' || typeof a.D !== 'number' || !Array.isArray(a.rooms)) return null;
  const m = (r: SketchRect): [number, number, number, number] => [r.x0 / 1000, r.y0 / 1000, r.x1 / 1000, r.y1 / 1000];
  return {
    field: { w: a.W / 1000, d: a.D / 1000, variant: q.field?.variant ?? '', label_de: 'Feld des Plans' },
    rooms: a.rooms.map((r) => ({ type: r.type, rects: (r.rects ?? []).map(m) })),
    voids: (a.voids ?? []).map(m),
    shafts: (q.field?.spec?.shafts ?? []).map(m),
  };
}

/**
 * Schlüssel ähnlicher Muster (Dok. 131 §6.3): gleicher Wohnungstyp, gleiche Raumknoten und gleiche Baumstruktur (Teilungen ohne
 * Maße). Muster mehrerer Büros mit gleichem Schlüssel erscheinen in der Prüfliste gebündelt.
 */
export function similarKey(patternJson: string): string {
  const p = fromJson<{ unitTypes?: string[]; contract?: { tags?: { tag: string; type: string }[] }; rules?: unknown[] }>(patternJson, {});
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (typeof x === 'number') continue;
        // Maße, Spannen und Gewichte zählen nicht
        if (['size', 'sizes', 'min', 'max', 'pref', 'range', 'grow', 'shrink', 'at', 'w', 'h', 'prior'].includes(k)) continue;
        o[k] = strip(x);
      }
      return o;
    }
    return v;
  };
  const body = { t: [...(p.unitTypes ?? [])].sort(), tags: (p.contract?.tags ?? []).map((t) => t.type).sort(), rules: strip(p.rules ?? []) };
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
}

/** Prüfliste mit Bündeln: je Eintrag die übrigen Muster mit gleichem Schlüssel (Anzahl, Büros, Kennungen samt Büro; allgemeine Muster mit Büro '*') */
export function similarInQueue(rows: readonly UnitPatternRow[]): Map<string, { count: number; offices: number; ids: string[]; items: { office: string; id: string }[] }> {
  const keyOf = new Map(rows.map((r) => [`${r.office_key}|${r.id}`, `${r.use_id ?? 'apartments'}|${r.kind ?? 'unit'}|${r.kind === 'module' ? moduleSimilarKey(r.pattern) : similarKey(r.pattern)}`] as const));
  const out = new Map<string, { count: number; offices: number; ids: string[]; items: { office: string; id: string }[] }>();
  for (const r of rows) {
    const k = keyOf.get(`${r.office_key}|${r.id}`)!;
    const others = rows.filter((x) => x !== r && keyOf.get(`${x.office_key}|${x.id}`) === k);
    out.set(`${r.office_key}|${r.id}`, { count: others.length, offices: new Set([r.office_key, ...others.map((x) => x.office_key)].filter((o) => o !== GENERAL_OFFICE_KEY)).size, ids: others.map((x) => x.id), items: others.map((x) => ({ office: x.office_key, id: x.id })) });
  }
  return out;
}

/** Nutzungszahlen der Muster einer Liste (Büro: eigene Zahlen; Admin: über alle Büros) */
export function statsFor(ctx: Ctx, rows: readonly UnitPatternRow[], officeKey: string | null): Map<string, PatternStats> {
  return patternStats(ctx, rows.map((r) => r.id), officeKey);
}

/** Dok. 131 §18 Vorschlag 5: wiederkehrende Nacharbeit je Muster (Büro: eigene Projekte mit Bezug; Admin: alle Büros) */
export function reworkFor(ctx: Ctx, rows: readonly UnitPatternRow[], officeKey: string | null): Map<string, ReworkSuggestion[]> {
  return reworkSuggestions(ctx, rows.map((r) => r.id), officeKey, (t) => ROOM_DE[t] ?? t);
}

const recheckOf = (r: UnitPatternRow): { ok: boolean; at: string; note_de?: string; switchedOff?: boolean } | null => {
  const b = fromJson<{ recheck?: { ok: boolean; at: string; note_de?: string; switchedOff?: boolean } }>(r.bench, {});
  return b.recheck && !b.recheck.ok ? { ok: false, at: b.recheck.at, ...(b.recheck.note_de ? { note_de: b.recheck.note_de } : {}), ...(b.recheck.switchedOff ? { switchedOff: true } : {}) } : null;
};

const TOLERANCES = ['eng', 'normal', 'weit'] as const;
export type PlanPatternTolerance = (typeof TOLERANCES)[number];
export const toleranceOf = (req: unknown): PlanPatternTolerance => {
  const t = (req as { tolerance?: unknown } | null)?.tolerance;
  return TOLERANCES.includes(t as PlanPatternTolerance) ? (t as PlanPatternTolerance) : 'normal';
};

export function planPatternView(r: UnitPatternRow, opts: { admin?: boolean; optedOut?: boolean; stats?: PatternStats; similar?: { count: number; offices: number; ids?: string[]; items?: { office: string; id: string }[] }; rework?: ReworkSuggestion[] } = {}) {
  const src = fromJson<Partial<PlanPatternSource>>(r.source ?? '{}', {});
  const base = patternView(r);
  return {
    ...base,
    preview: base.preview ?? sketchPreview(src.request),
    scope: r.scope ?? 'office',
    review: r.review ?? null,
    reviewNote: r.review_note ?? null,
    releasedId: r.released_id ?? null,
    check: src.outcome ?? null,
    // Nachprüfung nach einem Generator-Update (Dok. 131 §9): Hinweis, wenn der Nachbau nicht mehr gelingt
    ...(recheckOf(r) ? { recheck: recheckOf(r) } : {}),
    // Muster aus einem Plan: mit welcher Feldtoleranz gelesen (Dok. 131 §7 „mit anderer Toleranz neu erzeugen“)
    ...(src.request && typeof src.request === 'object' ? { tolerance: toleranceOf(src.request) } : {}),
    ...(opts.optedOut !== undefined ? { optedOut: opts.optedOut } : {}),
    ...(opts.stats ? { usage: opts.stats } : {}),
    ...(opts.similar ? { similar: opts.similar } : {}),
    ...(opts.rework?.length ? { rework: opts.rework } : {}),
    // Dok. 131 §18: Wirkung an den Prüfgebäuden (läuft / Ergebnis / Fehler)
    ...(impactOf(r) ? { impact: impactOf(r) } : {}),
    ...(opts.admin ? { officeKey: r.office_key === GENERAL_OFFICE_KEY ? null : r.office_key, originOffice: r.origin_office ?? null, request: src.request ?? null } : {}),
  };
}
