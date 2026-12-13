/**
 * Bearbeitungen eines Grundrisses (Dok. 52, Etappe E0): reine Funktionen für Prüfung und kanonische Serialisierung.
 *
 * Eine Bearbeitung gehört zu genau einem Abschnitt eines Gebäudes einer Variante (Szenario) eines Projekts. Sie besteht aus
 * der eingefrorenen Ausgangsfassung (die berechnete Grundrissvariante, wie das Web sie vom Grundrissdienst hat) und einer
 * Liste von Operationen. Der Server prüft Form und Größe, nicht die Geometrie.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { HttpError, zodMessage } from './errors.js';

export const PLAN_EDIT_SCHEMA = 'plotra-plan-edit/1';

/** Grenzen des Vertrags */
export const PLAN_EDIT_LIMITS = {
  /** Ausgangsfassung, kanonisch serialisiert (Bytes, UTF-8) */
  baseBytes: 2 * 1024 * 1024,
  /** Operationen, serialisiert (Bytes, UTF-8) */
  opsBytes: 300 * 1000,
  opsCount: 2000,
  idLength: 64,
  labelLength: 80,
  typeLength: 40,
  variantKeyLength: 200,
  generatorVersionLength: 200,
  /** Schachtelungstiefe der Ausgangsfassung (Schutz vor Stapelüberlauf) */
  baseDepth: 64,
} as const;

const L = PLAN_EDIT_LIMITS;

/** Kennungen von Bauteilen, Räumen, Möbeln und Gebäuden */
export const PLAN_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

const id = z.string().regex(PLAN_ID_PATTERN, `must be 1 to ${L.idLength} characters of A-Z a-z 0-9 . _ : -`);
const num = z.number().refine((n) => Number.isFinite(n), 'must be a finite number');
/** Koordinate im Modellrahmen eines Grundrisses (m) */
const coord = num.refine((n) => Math.abs(n) <= 10000, 'must be within ±10000 m');
/** Maß eines Möbels (m) */
const size = num.refine((n) => n >= 0.05 && n <= 10, 'must be between 0.05 and 10 m');
/** Art eines Möbels aus dem Katalog (z. B. bett-doppel) */
/** Rohbaubreite eines Fensters (m) */
const windowWidth = num.refine((n) => n >= 0.5 && n <= 4, 'must be between 0.5 and 4 m');
/** Brüstungshöhe eines Fensters (m) */
const sill = num.refine((n) => n >= 0 && n <= 2, 'must be between 0 and 2 m');
const furnitureType = z.string().regex(/^[a-z0-9-]{1,40}$/, 'must be 1 to 40 characters of a-z 0-9 -');

/** Rückgängig-Gruppe (mehrere Operationen = ein Schritt, z. B. ein gezeichneter Wandzug); optional, Form wie eine Kennung */
const group = { group: id.optional() };

const planOpSchema = z.discriminatedUnion('op', [
  z.object({ ...group, op: z.literal('furniture.move'), id, t: num, offset: num, rotation: num, refWallId: id.nullable().optional() }),
  z.object({ ...group, op: z.literal('furniture.remove'), id }),
  z.object({ ...group, op: z.literal('door.move'), id, t: num }),
  z.object({ ...group, op: z.literal('door.flip'), id, hinge: z.enum(['a', 'b']).optional(), swingInto: id.nullable().optional() }),
  z.object({ ...group, op: z.literal('room.rename'), id, label: z.string().max(L.labelLength).optional(), type: z.string().max(L.typeLength).optional() }),
  // Innenwand senkrecht verschieben (Dok. 52 E2a); Versatz in m, mehr als ein Geschoss breit ist es nie
  // `line`: ganze gerade Wandlinie in der Wohnung (Nutzerbefund 19.11.)
  z.object({ ...group, op: z.literal('wall.move'), id, delta: num.refine((n) => Math.abs(n) <= 50, 'must be within ±50 m'), line: z.boolean().optional(), collapse: z.enum(['rotate', 'remove']).optional() }),
  // Innenwand löschen bzw. einfügen (Dok. 52 E2b); neue Wand mit Punkt auf der Achse und Richtung im Modellrahmen. `clean`: Wandreste
  // gleich mit entfernen
  z.object({ ...group, op: z.literal('wall.remove'), id, clean: z.boolean().optional() }),
  z.object({
    ...group,
    op: z.literal('wall.add'),
    id,
    roomId: id,
    p: z.tuple([coord, coord]),
    angle: num.refine((n) => Math.abs(n) <= 360, 'must be within ±360°'),
    type: z.string().max(L.typeLength).optional(),
    label: z.string().max(L.labelLength).optional(),
    door: z.boolean().optional(),
  }),
  // Innentür setzen bzw. entfernen; Rohbaumaß in m
  z.object({ ...group, op: z.literal('door.add'), id, wallId: id, t: num, width: num.refine((n) => n >= 0.5 && n <= 3, 'must be between 0.5 and 3 m').optional() }),
  z.object({ ...group, op: z.literal('door.remove'), id }),
  // Möbel aus dem Katalog hinzufügen bzw. tauschen
  z.object({ ...group, op: z.literal('furniture.add'), id, type: furnitureType, w: size, d: size, t: num, offset: num, rotation: num, refWallId: id.nullable() }),
  z.object({ ...group, op: z.literal('furniture.swap'), id, type: furnitureType, w: size, d: size, t: num, offset: num, rotation: num, refWallId: id.nullable().optional() }),
  // Fenster (Rohbaubreite 0,5–4 m, Brüstung 0–2 m) und Türen (Rohbaubreite, Dreh- bzw. Schiebetür, andere Wand)
  z.object({ ...group, op: z.literal('window.move'), id, t: num }),
  // Balkone und Loggien (planBalcony.ts): verschieben, Balkon ↔ Loggia (Breite 1,5–12 m, Tiefe 1,25–2,5 m)
  z.object({ ...group, op: z.literal('balcony.move'), id, t: num }),
  z.object({ ...group, op: z.literal('balcony.set'), id, kind: z.enum(['balcony', 'loggia']), t: num.optional(), width: z.number().min(1.5).max(30).optional(), depth: z.number().min(0.5).max(20).optional(), /** Teil-Loggia: Auskragung vor die Fassade (m) */ project: z.number().min(0).max(2.5).optional(), /** schräge Loggia: Versatz der hinteren Ecken (m), null = rechtwinklig */ skew: z.tuple([z.number().min(-20).max(20), z.number().min(-20).max(20), z.number().min(-20).max(20), z.number().min(-20).max(20)]).nullable().optional() }),
  z.object({ ...group, op: z.literal('window.resize'), id, width: windowWidth, t: num.optional() }),
  z.object({ ...group, op: z.literal('window.add'), id, wallId: id, t: num, width: windowWidth, sill: sill.optional(), frenchDoor: z.boolean().optional() }),
  z.object({ ...group, op: z.literal('window.remove'), id }),
  z.object({ ...group, op: z.literal('window.set'), id, frenchDoor: z.boolean().optional(), sill: sill.optional() }),
  z.object({ ...group, op: z.literal('door.set'), id, width: num.refine((n) => n >= 0.5 && n <= 3, 'must be between 0.5 and 3 m').optional(), swing: z.enum(['in', 'out', 'sliding']).optional() }),
  z.object({ ...group, op: z.literal('door.rehost'), id, wallId: id, t: num }),
  // Wandgraph (Dok. 57 E2): Knoten verschieben (Ende der Wand `id` nahe p), freie Wand von a nach b, Wand teilen, Raum setzen
  z.object({ ...group, op: z.literal('node.move'), id, p: z.tuple([coord, coord]), to: z.tuple([coord, coord]) }),
  // Mehrfachauswahl: Knoten nahe pts gemeinsam um d verschieben
  // Treppenhaus als Ganzes (fehlte bisher – Speichern scheiterte) und Installationsschacht mit dem Bad (Nutzer 11.12.2026)
  z.object({ ...group, op: z.literal('core.move'), id, delta: num.refine((n) => Math.abs(n) <= 100, 'must be within ±100 m') }),
  z.object({ ...group, op: z.literal('shaft.move'), id, p: z.tuple([coord, coord]), d: z.tuple([coord, coord]) }),
  z.object({ ...group, op: z.literal('nodes.move'), id, pts: z.array(z.tuple([coord, coord])).min(1).max(200), d: z.tuple([coord, coord]) }),
  z.object({
    ...group,
    op: z.literal('wall.draw'),
    id,
    a: z.tuple([coord, coord]),
    b: z.tuple([coord, coord]),
    thickness: num.refine((n) => n > 0 && n <= 0.5, 'must be between 0 and 0.5 m').optional(),
    type: z.string().max(L.typeLength).optional(),
    label: z.string().max(L.labelLength).optional(),
    door: z.boolean().optional(),
  }),
  z.object({ ...group, op: z.literal('wall.split'), id, t: num.refine((n) => n > 0 && n <= 1000, 'must be between 0 and 1000 m') }),
  // Wand kürzen bzw. verlängern: Ende a oder b, neue Länge (Achse, m)
  z.object({ ...group, op: z.literal('wall.trim'), id, end: z.enum(['a', 'b']), len: num.refine((n) => n > 0 && n <= 1000, 'must be between 0 and 1000 m') }),
  z.object({ ...group, op: z.literal('room.set'), id, label: z.string().max(L.labelLength).optional(), type: z.string().max(L.typeLength).optional() }),
]);

export type PlanOp = z.infer<typeof planOpSchema>;

export const PLAN_OP_NAMES = [
  'furniture.move',
  'furniture.remove',
  'furniture.add',
  'furniture.swap',
  'door.move',
  'door.flip',
  'door.add',
  'door.remove',
  'room.rename',
  'wall.move',
  'wall.remove',
  'wall.add',
  'window.move',
  'window.resize',
  'window.add',
  'window.remove',
  'window.set',
  'door.set',
  'door.rehost',
  'node.move',
  'nodes.move',
  'wall.draw',
  'wall.split',
  'wall.trim',
  'room.set',
  'core.move',
  'shaft.move',
  'balcony.move',
  'balcony.set',
] as const;

export interface PlanEdit {
  schema: typeof PLAN_EDIT_SCHEMA;
  buildingId: string;
  blockIndex: number;
  variantKey: string;
  generatorVersion: string | null;
  baseHash: string;
  ops: PlanOp[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

const bad = (message: string) => new HttpError(400, message);

/**
 * Kanonische JSON-Serialisierung: Objektschlüssel sortiert, sonst wie JSON.stringify (undefined/Funktionen entfallen in
 * Objekten und werden in Feldern zu null, nicht endliche Zahlen zu null). Gleicher Inhalt ergibt unabhängig von der
 * Schlüsselreihenfolge dieselbe Zeichenkette. `maxChars` bricht früh ab (400), ebenso eine zu tiefe Schachtelung.
 */
export function canonicalJson(value: unknown, opts: { maxChars?: number; maxDepth?: number; what?: string } = {}): string {
  const maxChars = opts.maxChars ?? Infinity;
  const maxDepth = opts.maxDepth ?? 200;
  const what = opts.what ?? 'value';
  const parts: string[] = [];
  let length = 0;
  const push = (s: string) => {
    length += s.length;
    if (length > maxChars) throw bad(`${what} is too large`);
    parts.push(s);
  };
  const skip = (v: unknown) => v === undefined || typeof v === 'function' || typeof v === 'symbol';
  const walk = (v: unknown, depth: number) => {
    if (v === null || skip(v)) return push('null');
    if (typeof v === 'number') return push(Number.isFinite(v) ? JSON.stringify(v) : 'null');
    if (typeof v === 'boolean') return push(v ? 'true' : 'false');
    if (typeof v === 'string') return push(JSON.stringify(v));
    if (typeof v === 'bigint') throw bad(`${what} contains a value that is not JSON`);
    if (depth >= maxDepth) throw bad(`${what} is nested too deeply`);
    if (Array.isArray(v)) {
      push('[');
      for (let i = 0; i < v.length; i++) {
        if (i) push(',');
        walk(v[i], depth + 1);
      }
      return push(']');
    }
    const obj = v as Record<string, unknown>;
    push('{');
    let first = true;
    for (const k of Object.keys(obj).sort()) {
      if (skip(obj[k])) continue;
      if (!first) push(',');
      first = false;
      push(JSON.stringify(k));
      push(':');
      walk(obj[k], depth + 1);
    }
    push('}');
  };
  walk(value, 0);
  return parts.join('');
}

export interface FrozenBase {
  /** kanonische Serialisierung (so wird sie gespeichert) */
  json: string;
  /** SHA-256 (hex) der kanonischen Serialisierung */
  hash: string;
}

/** Prüft die Ausgangsfassung (JSON-Objekt, höchstens 2 MB) und friert sie ein: kanonische Zeichenkette und ihr Hash. */
export function freezeBase(base: unknown): FrozenBase {
  if (base === null || typeof base !== 'object' || Array.isArray(base)) throw bad('base must be a JSON object (the floor plan variant)');
  const json = canonicalJson(base, { maxChars: L.baseBytes, maxDepth: L.baseDepth, what: 'base' });
  if (Buffer.byteLength(json, 'utf8') > L.baseBytes) throw bad('base is too large (at most 2 MB)');
  return { json, hash: crypto.createHash('sha256').update(json, 'utf8').digest('hex') };
}

/** Prüft die Operationen (Art, Felder, Anzahl, Größe); unbekannte Felder entfallen. Liefert die bereinigte Liste und ihre Serialisierung. */
export function validateOps(ops: unknown): { ops: PlanOp[]; json: string } {
  if (!Array.isArray(ops)) throw bad('ops must be an array');
  if (ops.length > L.opsCount) throw bad(`ops: at most ${L.opsCount} operations are allowed`);
  const out: PlanOp[] = [];
  for (let i = 0; i < ops.length; i++) {
    const raw = ops[i] as { op?: unknown } | null;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`ops.${i}: must be an object`);
    if (typeof raw.op !== 'string' || !(PLAN_OP_NAMES as readonly string[]).includes(raw.op)) {
      throw bad(`ops.${i}.op: unknown operation, allowed are ${PLAN_OP_NAMES.join(', ')}`);
    }
    const r = planOpSchema.safeParse(raw);
    if (!r.success) throw bad(`ops.${i}.${zodMessage(r.error)}`);
    out.push(r.data);
  }
  const json = JSON.stringify(out);
  if (Buffer.byteLength(json, 'utf8') > L.opsBytes) throw bad('ops is too large (at most 300 kB)');
  return { ops: out, json };
}

const bodySchema = z.object({
  variantKey: z.string().min(1).max(L.variantKeyLength),
  generatorVersion: z.string().min(1).max(L.generatorVersionLength).nullable().optional(),
  base: z.unknown().optional(),
  ops: z.unknown(),
  ifRevision: z.number().int().min(0).optional(),
});

export interface PlanEditInput {
  variantKey: string;
  generatorVersion: string | null;
  /** eingefrorene Ausgangsfassung, falls mitgesendet */
  base: FrozenBase | null;
  ops: PlanOp[];
  opsJson: string;
  ifRevision: number | undefined;
}

/** Prüft den Rumpf von PUT …/plan-edits/… (400 mit verständlicher Meldung). */
export function parsePlanEditBody(body: unknown): PlanEditInput {
  const r = bodySchema.safeParse(body ?? {});
  if (!r.success) throw bad(zodMessage(r.error));
  const { ops, json } = validateOps(r.data.ops);
  const hasBase = r.data.base !== undefined && r.data.base !== null;
  return {
    variantKey: r.data.variantKey,
    generatorVersion: r.data.generatorVersion ?? null,
    base: hasBase ? freezeBase(r.data.base) : null,
    ops,
    opsJson: json,
    ifRevision: r.data.ifRevision,
  };
}

/** Schlüsselteile aus dem Pfad: Kennung des Gebäudes und Nummer des Abschnitts (ganzzahlig ≥ 0) */
export function parsePlanEditKey(buildingId: unknown, blockIndex: unknown): { buildingId: string; blockIndex: number } {
  if (typeof buildingId !== 'string' || !PLAN_ID_PATTERN.test(buildingId)) throw bad('buildingId: must be 1 to 64 characters of A-Z a-z 0-9 . _ : -');
  if (typeof blockIndex !== 'string' || !/^(0|[1-9][0-9]{0,5})$/.test(blockIndex)) throw bad('blockIndex: must be an integer of 0 or more');
  return { buildingId, blockIndex: Number(blockIndex) };
}

export interface PlanEditRow {
  project_id: string;
  scenario_id: string;
  building_id: string;
  block_index: number;
  variant_key: string;
  generator_version: string | null;
  base: string;
  base_hash: string;
  ops: string;
  revision: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

/** Zeile → Vertrag (ohne Ausgangsfassung) */
export function planEditFromRow(row: Omit<PlanEditRow, 'base'>): PlanEdit {
  let ops: PlanOp[] = [];
  try {
    ops = JSON.parse(row.ops) as PlanOp[];
  } catch {
    /* beschädigte Zeile: ohne Operationen ausliefern */
  }
  return {
    schema: PLAN_EDIT_SCHEMA,
    buildingId: row.building_id,
    blockIndex: row.block_index,
    variantKey: row.variant_key,
    generatorVersion: row.generator_version,
    baseHash: row.base_hash,
    ops,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}
