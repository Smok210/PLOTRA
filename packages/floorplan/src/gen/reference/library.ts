/**
 * RFC 014 U4 (Referenzmodus, WP-E9) – reference library of adapted-ready Swiss units. INTERNAL TEST BUILD ONLY.
 *
 * File: `bkgh-reference-library/1` (datapipeline/bkgh_data/reference_library.py), copied into the app only over the
 * internal channel (`node scripts/copy-data.mjs --internal` → src/data/internal/reference-library.json) and loaded
 * lazily in the worker (worker/referenceData.ts). The pipeline reads it through the registry below, so gen/ stays
 * free of I/O; without a loaded library the reference mode yields no candidates (the option is then a no-op).
 *
 * Compact file record (lengths in `quantMm` units, LOCAL frame: unit grid, D4-normalised so that the unit door lies
 * on the bottom side y = 0, origin = bbox min, sides S, E, N, W):
 *   { i, s, p, z, a, qu, w, d, fs[4], cs[4], e[2], er, r: [[typeIdx, x0, y0, …]], sh: [[x0, y0, …]], dr: [[i, j, cm]], f }
 */
import type { Mm, Rect, ReferenceLibraryFile, ReferenceUnitRecord, RoomType, UnitTypeKey, Vec2 } from '@/model';
import { hashHex } from '@/core';

export const REFERENCE_SCHEMA = 'bkgh-reference-library/1' as const;

export interface RefRoom {
  /** null = untyped in the pipeline ('X') */
  type: RoomType | null;
  ring: Vec2[];
  bbox: Rect;
  /** mm² */
  area: number;
}

export interface RefUnit {
  /** '3CSD:<site>:<apartment>' */
  id: string;
  dataset: '3CSD' | 'SDv3';
  siteId: number;
  planId: number;
  zimmer: number;
  unitType: UnitTypeKey;
  netAreaM2: number;
  /** pipeline quality 0..1 */
  quality: number;
  W: Mm;
  D: Mm;
  /** facade length per side S, E, N, W (mm) */
  facade: [Mm, Mm, Mm, Mm];
  /** core / gallery contact per side S, E, N, W (mm) */
  core: [Mm, Mm, Mm, Mm];
  entrance: Vec2;
  entranceRoom: number;
  rooms: RefRoom[];
  shafts: Vec2[][];
  /** interior doors between room indices (clear width mm) */
  doors: [number, number, Mm][];
  features: Record<string, number | string | boolean>;
}

export interface ReferenceLibrary {
  schema: typeof REFERENCE_SCHEMA;
  attribution_de: string;
  holdoutSalt: string;
  /** content fingerprint (memo keys) */
  version: string;
  units: RefUnit[];
  byZimmer: ReadonlyMap<number, readonly RefUnit[]>;
}

export class ReferenceLibraryError extends Error {}

const UNIT_TYPES: Record<number, UnitTypeKey> = { 1: '1Zi', 2: '2Zi', 3: '3Zi', 4: '4Zi', 5: '5Zi' };
const ROOM_TYPES: ReadonlySet<string> = new Set([
  'WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL',
]);

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function nums(x: unknown, what: string): number[] {
  if (!Array.isArray(x) || !x.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new ReferenceLibraryError(`Referenzbibliothek: ${what} ist keine Zahlenliste`);
  return x as number[];
}

function ringOf(flat: readonly number[], q: number): Vec2[] {
  const out: Vec2[] = [];
  for (let k = 0; k + 1 < flat.length; k += 2) out.push({ x: (flat[k] as number) * q, y: (flat[k + 1] as number) * q });
  return out;
}

function bboxOfRing(ring: readonly Vec2[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of ring) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

function ringAreaAbs(ring: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Vec2;
    const b = ring[(i + 1) % ring.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Validates and decodes a parsed library file (throws ReferenceLibraryError on a wrong schema or a public flag). */
export function decodeReferenceLibrary(raw: unknown): ReferenceLibrary {
  if (!isObj(raw) || raw['schema'] !== REFERENCE_SCHEMA) throw new ReferenceLibraryError(`Referenzbibliothek: Schema ≠ ${REFERENCE_SCHEMA}`);
  if (raw['internalOnly'] !== true) throw new ReferenceLibraryError('Referenzbibliothek: internalOnly fehlt (Datei nur für den internen Testgenerator)');
  const q = typeof raw['quantMm'] === 'number' ? (raw['quantMm'] as number) : 50;
  const types = Array.isArray(raw['roomTypes']) ? (raw['roomTypes'] as unknown[]).map(String) : [];
  const list = Array.isArray(raw['units']) ? (raw['units'] as unknown[]) : [];
  const units: RefUnit[] = [];
  for (const x of list) {
    if (!isObj(x)) continue;
    const z = Number(x['z']);
    const unitType = UNIT_TYPES[z];
    if (!unitType) continue;
    const rooms: RefRoom[] = [];
    for (const r of Array.isArray(x['r']) ? (x['r'] as unknown[]) : []) {
      const a = nums(r, 'Raum');
      const tn = types[a[0] as number] ?? 'X';
      const ring = ringOf(a.slice(1), q);
      if (ring.length < 3) continue;
      rooms.push({ type: ROOM_TYPES.has(tn) ? (tn as RoomType) : null, ring, bbox: bboxOfRing(ring), area: ringAreaAbs(ring) });
    }
    if (!rooms.length) continue;
    const fs = nums(x['fs'], 'Fassaden').map((v) => v * q);
    const cs = nums(x['cs'] ?? [0, 0, 0, 0], 'Kern').map((v) => v * q);
    const e = nums(x['e'], 'Eingang');
    const feats: Record<string, number | string | boolean> = {};
    if (isObj(x['f'])) for (const [k, v] of Object.entries(x['f'])) if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') feats[k] = v;
    const id = String(x['i']);
    units.push({
      id,
      dataset: id.startsWith('SDv3:') ? 'SDv3' : '3CSD',
      siteId: Number(x['s']),
      planId: Number(x['p']),
      zimmer: z,
      unitType,
      netAreaM2: Number(x['a']),
      quality: Number(x['qu'] ?? 0) / 100,
      W: Number(x['w']) * q,
      D: Number(x['d']) * q,
      facade: [fs[0] ?? 0, fs[1] ?? 0, fs[2] ?? 0, fs[3] ?? 0],
      core: [cs[0] ?? 0, cs[1] ?? 0, cs[2] ?? 0, cs[3] ?? 0],
      entrance: { x: (e[0] ?? 0) * q, y: (e[1] ?? 0) * q },
      entranceRoom: Number(x['er'] ?? -1),
      rooms,
      shafts: (Array.isArray(x['sh']) ? (x['sh'] as unknown[]) : []).map((s) => ringOf(nums(s, 'Schacht'), q)).filter((s) => s.length >= 3),
      doors: (Array.isArray(x['dr']) ? (x['dr'] as unknown[]) : []).map((d) => {
        const a = nums(d, 'Tür');
        return [a[0] as number, a[1] as number, (a[2] ?? 80) * 10] as [number, number, Mm];
      }),
      features: feats,
    });
  }
  units.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const byZimmer = new Map<number, RefUnit[]>();
  for (const u of units) {
    const l = byZimmer.get(u.zimmer);
    if (l) l.push(u);
    else byZimmer.set(u.zimmer, [u]);
  }
  const version = hashHex([raw['schema'], raw['holdoutSalt'], raw['counts'] ?? null, units.length, units.slice(0, 4).map((u) => u.id), units.slice(-4).map((u) => u.id)]);
  return {
    schema: REFERENCE_SCHEMA,
    attribution_de: typeof raw['attribution_de'] === 'string' ? raw['attribution_de'] : '',
    holdoutSalt: typeof raw['holdoutSalt'] === 'string' ? raw['holdoutSalt'] : '',
    version,
    units,
    byZimmer,
  };
}

/** Model view of a decoded unit (ReferenceUnitRecord, design/model.ts § 19) – exports and tests. */
export function toReferenceRecord(u: RefUnit): ReferenceUnitRecord {
  return {
    id: u.id,
    dataset: u.dataset,
    siteId: u.siteId,
    unitType: u.unitType,
    features: { ...u.features },
    rooms: u.rooms.filter((r) => r.type !== null).map((r) => ({ type: r.type as RoomType, outline: r.ring.map((p) => ({ ...p })) })),
    doors: u.doors.map(([a, b, w]) => ({ a: String(a), b: String(b), at: { x: 0, y: 0 }, width: w })),
    outline: [{ x: 0, y: 0 }, { x: u.W, y: 0 }, { x: u.W, y: u.D }, { x: 0, y: u.D }],
    entrance: { ...u.entrance },
    shafts: u.shafts.map((s) => s.map((p) => ({ ...p }))),
    netAreaM2: u.netAreaM2,
  };
}

/** Model file view (ReferenceLibraryFile) of a decoded library. */
export function toReferenceLibraryFile(lib: ReferenceLibrary): ReferenceLibraryFile {
  return {
    schema: REFERENCE_SCHEMA,
    internalOnly: true,
    licence: 'CC-BY-4.0',
    attribution_de: lib.attribution_de,
    holdoutSalt: lib.holdoutSalt,
    units: lib.units.map(toReferenceRecord),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// registry (one per worker / thread)
// ---------------------------------------------------------------------------------------------------------------------

let LIBRARY: ReferenceLibrary | null = null;

/** Installs (or with null removes) the reference library of this thread. */
export function setReferenceLibrary(lib: ReferenceLibrary | null): void {
  LIBRARY = lib;
}

/** The reference library of this thread, or null when none was loaded. */
export function referenceLibrary(): ReferenceLibrary | null {
  return LIBRARY;
}

/**
 * Part of the derive memo key that depends on the reference mode: the option alone is not enough, because a worker
 * may load the library after its first derivations (a hit must stay bit-identical to recomputation).
 */
export function referenceMemoTag(options: { referenceMode?: boolean } | undefined): string {
  if (!options?.referenceMode) return '';
  return `|ref:${LIBRARY ? LIBRARY.version : 'none'}`;
}
