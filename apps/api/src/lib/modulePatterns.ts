/**
 * Musterbibliothek für andere Nutzungen – Fundament (Dok. 121 §18, Dok. 131 §18.3; Nutzer 18.12.2026: „1“ = nur das gemeinsame
 * Fundament jetzt). Ein Muster hat eine Nutzung (`use_id`: apartments | hotel | student | office) und eine Art (`kind`):
 * - 'unit'   = Wohnungsmuster (Grammatik, @plotra/floorplan) – nur diese rechnet der Wohnungsgenerator;
 * - 'module' = Zimmer- oder Büromodul (ModulePattern): Vorlage im lokalen Rahmen zwischen Flurkante (v = 0) und Fassade (v = D),
 *              u längs des Flurs. Eingesetzt wird es erst auf wt/nutzungen (lodgingModule bzw. PlannedCell, Stufen M2/M3).
 * Speichern, Prüfung durch den Admin, Freigabe, Abwahl und Ähnlichkeit laufen über dieselbe Tabelle `unit_patterns` wie bei Wohnungen.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { fromJson } from '../db.js';
import type { UserRow } from './auth.js';
import { nowIso } from './ids.js';
import { GENERAL_OFFICE_KEY, getUnitPattern, officeKeyOf, optedOut, saveUnitPatternDraft, type UnitPatternRow } from './unitPatterns.js';

export const PATTERN_USES = ['apartments', 'hotel', 'student', 'office'] as const;
export type PatternUse = (typeof PATTERN_USES)[number];
export type PatternKind = 'unit' | 'module';
export type ModuleUse = Exclude<PatternUse, 'apartments'>;

/** Modularten je Nutzung (Zimmertypen wie lodgingRooms.ts LodgingRoomType, Bürozellen wie officeRooms.ts) */
export const MODULE_KINDS: Record<ModuleUse, readonly string[]> = {
  hotel: ['hotel', 'hotel-bf', 'hotel-suite'],
  student: ['student', 'student-bf', 'student-double'],
  office: ['office-cell', 'office-double', 'office-meeting', 'office-middle'],
};
export const USE_DE: Record<PatternUse, string> = { apartments: 'Wohnen', hotel: 'Hotel', student: 'Wohnheim', office: 'Büro' };

/** Toleranz „normal“ des Rahmens (Dok. 121 §18.2): Achse ± 0,15 m, Tiefe ± 0,60 m */
export const MODULE_TOL = { W: 0.15, D: 0.6 } as const;
/** Mindestanteil des Rahmens, den die Räume belegen (Rest: Wandstärken, Schacht) */
export const MODULE_MIN_COVER = 0.85;

const n = (lo: number, hi: number) => z.number().finite().min(lo).max(hi);
const pt = z.tuple([n(-1, 40), n(-1, 40)]);
const rect = z.tuple([n(-0.01, 40), n(-0.01, 40), n(-0.01, 40), n(-0.01, 40)]);
export const modulePatternInput = z.object({
  use: z.enum(['hotel', 'student', 'office']),
  kind: z.string().min(2).max(32),
  label_de: z.string().trim().min(10).max(120),
  frame: z.object({ W: n(1.5, 30), D: n(2, 25) }),
  span: z.object({ W: z.tuple([n(1, 30), n(1, 30)]), D: z.tuple([n(1, 25), n(1, 25)]) }).optional(),
  rooms: z.array(z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/), rects: z.array(rect).min(1).max(8) })).min(1).max(20),
  walls: z.array(z.object({ a: pt, b: pt, kind: z.enum(['aussen', 'kern', 'innen', 'trenn']) })).max(80).default([]),
  doors: z.array(z.object({ a: pt, b: pt, kind: z.enum(['eingang', 'innen', 'bad', 'balkon']).default('innen') })).min(1).max(20),
  windows: z.array(z.object({ a: pt, b: pt })).max(20).default([]),
  furniture: z
    .array(z.object({ type: z.string().min(2).max(32), u: n(-1, 40), v: n(-1, 40), dir: z.enum(['N', 'E', 'S', 'W']), w: n(0.1, 10), d: n(0.1, 10), anchor: z.enum(['flur', 'fassade', 'wand-links', 'wand-rechts']).default('flur') }))
    .max(40)
    .default([]),
  stretch: z.object({ u: z.enum(['zimmer', 'vorraum', 'keins']).default('zimmer'), v: z.enum(['zimmer', 'keins']).default('zimmer') }).default({ u: 'zimmer', v: 'zimmer' }),
  mirror: z.boolean().default(true),
  bf: z.boolean().default(false),
});
export type ModulePatternInput = z.input<typeof modulePatternInput>;
export type ModulePattern = Omit<z.output<typeof modulePatternInput>, 'span'> & { id: string; span: { W: [number, number]; D: [number, number] }; contractVersion: 1 };

const EPS = 0.02;
type Box = [number, number, number, number];
const area = (r: Box) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const norm = (q: readonly number[]): Box => [Math.min(q[0]!, q[2]!), Math.min(q[1]!, q[3]!), Math.max(q[0]!, q[2]!), Math.max(q[1]!, q[3]!)];
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** JSON mit sortierten Schlüsseln (Kennung unabhängig von der Reihenfolge der Eingabe) */
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v);

/** Prüfen und vervollständigen (Spanne, Kennung `MZ-<Nutzung>-<Inhalt>`); Fehler auf Deutsch für die Oberfläche */
export function validateModulePattern(input: unknown): { ok: boolean; errors: string[]; pattern: ModulePattern | null } {
  const parsed = modulePatternInput.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'Muster'}: ${i.message}`), pattern: null };
  const p = parsed.data;
  const errors: string[] = [];
  const { W, D } = p.frame;
  if (!MODULE_KINDS[p.use].includes(p.kind)) errors.push(`Art „${p.kind}“ gibt es für ${USE_DE[p.use]} nicht (${MODULE_KINDS[p.use].join(', ')}).`);
  const inFrame = (u: number, v: number) => u >= -EPS && u <= W + EPS && v >= -EPS && v <= D + EPS;
  const rects = p.rooms.flatMap((r) => r.rects.map((q) => ({ code: r.code, q: norm(q) })));
  for (const { code, q } of rects) {
    if (area(q) < 0.05) errors.push(`${code}: Fläche zu klein.`);
    if (!inFrame(q[0], q[1]) || !inFrame(q[2], q[3])) errors.push(`${code} liegt außerhalb des Rahmens ${r3(W)} × ${r3(D)} m.`);
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlap(rects[i]!.q, rects[j]!.q) > 0.01) errors.push(`${rects[i]!.code} und ${rects[j]!.code} überlappen.`);
  const cover = rects.reduce((s, r) => s + area(r.q), 0) / (W * D);
  if (cover < MODULE_MIN_COVER) errors.push(`Die Räume belegen nur ${Math.round(cover * 100)} % des Rahmens (mindestens ${MODULE_MIN_COVER * 100} %).`);
  if (!p.doors.some((d) => Math.min(d.a[1], d.b[1]) <= 0.05)) errors.push('Tür zum Flur fehlt (an der Flurkante v = 0).');
  if (p.use !== 'office' && !p.rooms.some((r) => r.code === 'BAD')) errors.push('Ein Zimmer braucht ein Bad.');
  if (p.kind.endsWith('-bf') && !p.bf) errors.push('Barrierefreie Art nur mit geprüfter Barrierefreiheit (bf).');
  for (const f of p.furniture) if (!inFrame(f.u, f.v)) errors.push(`Möbel ${f.type} liegt außerhalb des Rahmens.`);
  for (const w of [...p.walls, ...p.doors, ...p.windows]) if (!inFrame(w.a[0], w.a[1]) || !inFrame(w.b[0], w.b[1])) errors.push('Wand, Tür oder Fenster außerhalb des Rahmens.');
  const span = p.span ?? { W: [W - MODULE_TOL.W, W + MODULE_TOL.W], D: [D - MODULE_TOL.D, D + MODULE_TOL.D] };
  const sW: [number, number] = [r3(Math.min(...span.W)), r3(Math.max(...span.W))];
  const sD: [number, number] = [r3(Math.min(...span.D)), r3(Math.max(...span.D))];
  if (W < sW[0] - EPS || W > sW[1] + EPS || D < sD[0] - EPS || D > sD[1] + EPS) errors.push('Die Spanne muss den eigenen Rahmen enthalten.');
  if (errors.length) return { ok: false, errors: [...new Set(errors)], pattern: null };
  const { label_de, ...rest } = { ...p, span: { W: sW, D: sD }, contractVersion: 1 as const };
  // gleiches Modul = gleiche Kennung (ohne Name), wie bei den Wohnungsmustern
  const hash = createHash('sha256').update(canonical(rest)).digest('hex').slice(0, 8);
  return { ok: true, errors: [], pattern: { id: `MZ-${p.use}-${hash}`, label_de, ...rest } };
}

/** Freigabe für alle: gleiche Vorlage unter `PLOTRA-Z-<Nutzung>-<Inhalt>` */
export function releaseModulePattern(p: ModulePattern, label?: string): ModulePattern {
  return { ...p, id: p.id.replace(/^MZ-/, 'PLOTRA-Z-'), ...(label ? { label_de: label } : {}) };
}

export const isModuleRow = (r: Pick<UnitPatternRow, 'kind'>) => r.kind === 'module';

/** Nutzung und Art einer Zeile setzen (Speichern legt eine Wohnungszeile an; ein Modul wird danach umgestellt) */
export function setPatternMeta(ctx: Ctx, officeKey: string, id: string, use: PatternUse, kind: PatternKind): void {
  ctx.db.prepare('UPDATE unit_patterns SET use_id = ?, kind = ? WHERE office_key = ? AND id = ?').run(use, kind, officeKey, id);
}

/** Modul beim Büro speichern: Entwurf; Prüfung „ausstehend“, außer `onlyOffice` (wie Muster aus Plänen) */
export function saveModulePattern(ctx: Ctx, user: UserRow, p: ModulePattern, opts: { onlyOffice: boolean; projectId: string | null }): UnitPatternRow {
  const row = saveUnitPatternDraft(ctx, user, { ...p, unitTypes: [p.kind] }, { passes: true, derived: 1, applicable: 1 }, opts.projectId);
  const review = opts.onlyOffice ? null : row.review === 'released' ? 'released' : 'pending';
  ctx.db.prepare('UPDATE unit_patterns SET review = ?, review_note = NULL, updated_at = ? WHERE office_key = ? AND id = ?').run(review, nowIso(), row.office_key, row.id);
  setPatternMeta(ctx, row.office_key, row.id, p.use, 'module');
  return getUnitPattern(ctx, user, p.id)!;
}

/**
 * Aktive Module einer Nutzung für eine Berechnung (eigene + allgemeine, ohne abgewählte), erneut geprüft. Noch ohne Abnehmer im
 * Wohnungsgenerator; wt/nutzungen ruft es für Zimmer (M2) und Büros (M3).
 */
export function activeModulePatterns(ctx: Ctx, user: UserRow, use: ModuleUse): ModulePattern[] {
  const off = optedOut(ctx, user);
  const rows = ctx.db
    .prepare("SELECT office_key, id, pattern FROM unit_patterns WHERE office_key IN (?, ?) AND status = 'active' AND kind = 'module' AND use_id = ? ORDER BY office_key DESC, id")
    .all(officeKeyOf(user), GENERAL_OFFICE_KEY, use) as Pick<UnitPatternRow, 'office_key' | 'id' | 'pattern'>[];
  const out: ModulePattern[] = [];
  for (const r of rows) {
    if (r.office_key === GENERAL_OFFICE_KEY && off.has(r.id)) continue;
    const v = validateModulePattern(fromJson<unknown>(r.pattern, null));
    if (v.pattern) out.push({ ...v.pattern, id: r.id });
  }
  return out;
}

/** Vorschau wie die Beispielgrundrisse der Wohnungen (m, y = Tiefe ab Flurkante) */
export function modulePreview(patternJson: string) {
  const p = fromJson<Partial<ModulePattern> | null>(patternJson, null);
  if (!p?.frame || !Array.isArray(p.rooms)) return null;
  return {
    field: { w: p.frame.W, d: p.frame.D, variant: p.use ?? '', label_de: `${USE_DE[(p.use ?? 'hotel') as PatternUse]} · ${p.kind ?? ''}` },
    rooms: p.rooms.map((r) => ({ type: r.code, rects: r.rects.map(norm) })),
    voids: [] as Box[],
    shafts: [] as Box[],
  };
}

/** Ähnlichkeit (Dok. 131 §6.3) für Module: gleiche Nutzung und Art, gleiche Raumfolge und Türzahl, ohne Maße */
export function moduleSimilarKey(patternJson: string): string {
  const p = fromJson<Partial<ModulePattern>>(patternJson, {});
  const body = { use: p.use, kind: p.kind, rooms: (p.rooms ?? []).map((r) => r.code).sort(), doors: (p.doors ?? []).length, bf: !!p.bf };
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
}
