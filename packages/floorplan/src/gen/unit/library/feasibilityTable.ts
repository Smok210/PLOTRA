/**
 * Machbarkeitstabelle (Konzept Schritt 1, 29_umsetzung_schritt_1_2.md §C).
 *
 * Aggregates the deterministic derivability bench (library/derivability.ts) into a queryable feasibility table:
 * for a (unit type, field kind, width × depth) cell, whether a floor plan is derivable from the standard pattern
 * library, with a robustness `share` and the best `cost`. The Baukörper later proposes only buildable fields.
 *
 * A cell of the bench is one (unitType, BenchVariant, W, D) with its shaft/notch sub-contexts. A cell is feasible
 * (`ok`) iff at least one library pattern derives at least one of those sub-contexts (same accept + quality gate as
 * `derivability`). `share` = derived sub-contexts / applicable sub-contexts (0 if none applicable); `cost` = minimum
 * best-derivation cost over the derived sub-contexts (null when none derive).
 *
 * `buildFeasibilityTable(lib, cert, P)` is pure and deterministic (patterns run sorted by id, cells sorted by key)
 * and produces the full table (every bench cell) for persistence. The runtime `feasible(...)` loads the committed
 * JSON artifact (./feasibility.json, built by library/feasibilityTable.build.test.ts) and never runs the generator.
 */
import type { LibraryCertification, ProfileView, SlotKind, UnitPattern, UnitTypeKey } from '@/model';
import type { GenBudget, ProjectOptions } from '@/model';
import { BUDGETS } from '@/core';
import {
  BENCH_DEPTHS,
  BENCH_VARIANTS,
  BENCH_WIDTHS,
  benchMatrix,
  derivability,
  type BenchVariant,
} from './derivability';
import feasibilityJson from './feasibility.json';

/** The field kind of a cell: a concrete bench variant, or a pattern slot kind that stands for several variants. */
export type FieldKind = BenchVariant | SlotKind;

/** The bench variants a slot kind is served by (mirror of derivability VARIANTS_OF_KIND; kept local to avoid a cycle). */
const VARIANTS_OF_KIND: Readonly<Record<SlotKind, readonly BenchVariant[]>> = {
  dual: ['dual', 'laubengang'],
  single: ['single', 'single-rand'],
  corner: ['corner'],
  head: ['head'],
  L: ['L-dual', 'L-head', 'L-corner', 'L-single'],
  point: ['corner'],
};

const BENCH_VARIANT_SET: ReadonlySet<string> = new Set(BENCH_VARIANTS);
const SLOT_KIND_SET: ReadonlySet<string> = new Set(Object.keys(VARIANTS_OF_KIND));

/** One cell of the feasibility table: a (unitType, bench variant, W × D mm) with its aggregated derivability. */
export interface FeasibilityCell {
  /** `${unitType}|${variant}|W${wMm}|D${dMm}` */
  key: string;
  unitType: UnitTypeKey;
  variant: BenchVariant;
  wMm: number;
  dMm: number;
  /** at least one library pattern derives at least one shaft/notch sub-context */
  ok: boolean;
  /** derived sub-contexts / applicable sub-contexts (0 if none applicable), rounded to 1e-3 */
  share: number;
  /** minimum best-derivation cost over the derived sub-contexts, null when none derive */
  cost: number | null;
  /** shaft/notch sub-contexts at least one pattern is applicable to */
  applicableCtx: number;
  /** shaft/notch sub-contexts at least one pattern derives */
  derivedCtx: number;
}

export interface FeasibilityTable {
  schema: 'plotra-feasibility/1';
  /** the LIBRARY_VERSION the table was built with (provenance; not a cache key here) */
  libraryVersion: string;
  /** profile the bench ran with, e.g. 'SN/standard' */
  profile: string;
  /** every bench cell, sorted by key */
  cells: FeasibilityCell[];
}

export interface FeasibleResult {
  ok: boolean;
  share: number;
  cost: number;
}

export const feasibilityCellKey = (unitType: UnitTypeKey, variant: BenchVariant, wMm: number, dMm: number): string =>
  `${unitType}|${variant}|W${wMm}|D${dMm}`;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

interface SubCtx {
  applicable: boolean;
  derived: boolean;
  cost: number | null;
}

/**
 * Builds the full feasibility table from a pattern library and its certification. Pure and deterministic: patterns
 * are run in the order given (LIBRARY is sorted by id), every bench cell is present, cells are sorted by key.
 */
export function buildFeasibilityTable(
  lib: readonly UnitPattern[],
  cert: LibraryCertification,
  P: ProfileView,
  opts?: { libraryVersion?: string; profile?: string; budget?: GenBudget; options?: ProjectOptions },
): FeasibilityTable {
  const budget = opts?.budget ?? BUDGETS.normal;
  // bucket key -> (benchId -> sub-context aggregate); seeded with the whole bench so every cell exists
  const buckets = new Map<string, { unitType: UnitTypeKey; variant: BenchVariant; wMm: number; dMm: number; subs: Map<string, SubCtx> }>();
  for (const unitType of ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as UnitTypeKey[]) {
    for (const variant of BENCH_VARIANTS) {
      for (const bc of benchMatrix(unitType, variant)) {
        const key = feasibilityCellKey(unitType, variant, bc.W, bc.D);
        let b = buckets.get(key);
        if (!b) {
          b = { unitType, variant, wMm: bc.W, dMm: bc.D, subs: new Map() };
          buckets.set(key, b);
        }
        if (!b.subs.has(bc.id)) b.subs.set(bc.id, { applicable: false, derived: false, cost: null });
      }
    }
  }
  // overlay the bench result of every library pattern
  for (const p of lib) {
    const r = derivability(p, cert, P, budget, opts?.options);
    for (const c of r.cells) {
      const key = feasibilityCellKey(r.unitType, c.variant, c.W, c.D);
      const b = buckets.get(key);
      if (!b) continue; // defensive: the seed covers every bench cell
      const sub = b.subs.get(c.benchId) ?? { applicable: false, derived: false, cost: null };
      sub.applicable ||= c.applicable;
      if (c.derived) {
        sub.derived = true;
        sub.cost = sub.cost === null ? c.cost : c.cost === null ? sub.cost : Math.min(sub.cost, c.cost);
      }
      b.subs.set(c.benchId, sub);
    }
  }
  const cells: FeasibilityCell[] = [];
  for (const b of buckets.values()) {
    let applicableCtx = 0;
    let derivedCtx = 0;
    let cost: number | null = null;
    for (const s of b.subs.values()) {
      if (s.applicable) applicableCtx++;
      if (s.derived) {
        derivedCtx++;
        if (s.cost !== null) cost = cost === null ? s.cost : Math.min(cost, s.cost);
      }
    }
    cells.push({
      key: feasibilityCellKey(b.unitType, b.variant, b.wMm, b.dMm),
      unitType: b.unitType,
      variant: b.variant,
      wMm: b.wMm,
      dMm: b.dMm,
      ok: derivedCtx > 0,
      share: applicableCtx ? round3(derivedCtx / applicableCtx) : 0,
      cost: cost === null ? null : round3(cost),
      applicableCtx,
      derivedCtx,
    });
  }
  cells.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    schema: 'plotra-feasibility/1',
    libraryVersion: opts?.libraryVersion ?? 'unknown',
    profile: opts?.profile ?? `${P.state}/${P.mode}`,
    cells,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// query
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Resolves a field kind to the bench variants it covers. A slot kind maps to all its variants (the coarse Baukörper
 * category: 'dual' → dual + laubengang, 'single' → single + single-rand, 'L' → the four L variants); the names
 * 'dual'/'single'/'corner'/'head' are read as slot kinds. A name that is only a bench variant ('laubengang',
 * 'single-rand', 'L-dual', …) maps to itself.
 */
export function variantsOfFieldKind(fieldKind: FieldKind): readonly BenchVariant[] {
  if (SLOT_KIND_SET.has(fieldKind)) return VARIANTS_OF_KIND[fieldKind as SlotKind];
  if (BENCH_VARIANT_SET.has(fieldKind)) return [fieldKind as BenchVariant];
  return [];
}

/** Index of a table for O(1)-ish nearest lookups: (unitType|variant) -> cells, sorted by W then D. */
export interface FeasibilityIndex {
  table: FeasibilityTable;
  byVariant: Map<string, FeasibilityCell[]>;
}

export function indexFeasibilityTable(table: FeasibilityTable): FeasibilityIndex {
  const byVariant = new Map<string, FeasibilityCell[]>();
  for (const c of table.cells) {
    const k = `${c.unitType}|${c.variant}`;
    (byVariant.get(k) ?? byVariant.set(k, []).get(k)!).push(c);
  }
  for (const list of byVariant.values()) list.sort((a, b) => a.wMm - b.wMm || a.dMm - b.dMm);
  return { table, byVariant };
}

const nearest = (target: number, values: readonly number[]): number | null => {
  let best: number | null = null;
  let bestD = Infinity;
  for (const v of values) {
    const d = Math.abs(v - target);
    if (d < bestD || (d === bestD && best !== null && v < best)) {
      best = v;
      bestD = d;
    }
  }
  return best;
};

let DEFAULT_INDEX: FeasibilityIndex | null = null;
/** The committed feasibility table (built artifact) and its lookup index. */
export function defaultFeasibilityIndex(): FeasibilityIndex {
  if (!DEFAULT_INDEX) DEFAULT_INDEX = indexFeasibilityTable(feasibilityJson as unknown as FeasibilityTable);
  return DEFAULT_INDEX;
}

/**
 * Whether a floor plan is derivable for a field (unit type, field kind, width × depth in metres). The width and depth
 * snap to the nearest bench bucket. A field kind that stands for several bench variants takes the best of them:
 * `ok` = any variant feasible, `share` = max share, `cost` = min cost (Infinity when not derivable).
 *
 * Defaults to the committed table; pass an index (from `indexFeasibilityTable`) to query another table.
 */
export function feasible(
  unitType: UnitTypeKey,
  fieldKind: FieldKind,
  widthM: number,
  depthM: number,
  index: FeasibilityIndex = defaultFeasibilityIndex(),
): FeasibleResult {
  const wSnap = nearest(widthM * 1000, (BENCH_WIDTHS[unitType] ?? []).map((m) => Math.round((m * 1000) / 125) * 125));
  const dTargets = BENCH_DEPTHS.map((m) => Math.round((m * 1000) / 125) * 125);
  let ok = false;
  let share = 0;
  let cost = Infinity;
  for (const variant of variantsOfFieldKind(fieldKind)) {
    const list = index.byVariant.get(`${unitType}|${variant}`);
    if (!list || !list.length) continue;
    const availW = [...new Set(list.map((c) => c.wMm))];
    const w = wSnap ?? nearest(widthM * 1000, availW);
    if (w === null) continue;
    const atW = list.filter((c) => c.wMm === w);
    const d = nearest(depthM * 1000, atW.length ? atW.map((c) => c.dMm) : dTargets);
    if (d === null) continue;
    const cell = atW.find((c) => c.dMm === d);
    if (!cell) continue;
    if (cell.ok) ok = true;
    if (cell.share > share) share = cell.share;
    if (cell.cost !== null && cell.cost < cost) cost = cell.cost;
  }
  return { ok, share, cost };
}
