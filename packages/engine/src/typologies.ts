/**
 * Typology catalogue.
 * The floor-plan variants are generated deterministically as unit-mix multisets per family.
 */
import { DEFAULT_BLOCK_PLAN_CONFIG, PLAN } from './defaults.js';
import { polylineLength } from './geometry.js';
import type {
  BlockPlanConfig,
  BlockPlanTypologiesRequest,
  BlockPlanTypologiesResult,
  TargetUnitDistribution,
  TypologyOption,
  UnitTypeCount,
} from './types.js';

export const UNIT_TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

/** NIA ranges and nominal sizes. */
/**
 * Wohnungsgrößen (m²) der Baukörper-Teilung – abgeglichen mit dem Grundrissgenerator (Nutzer 11.11.2026: Vorschau soll
 * den erzeugten Grundrissen ähneln). Grundlage: Sollflächen der Generator-Vorlagen (1–5 Zi. → Studio…4-bed) und die
 * Mediane bisher erzeugter Grundrisse (Stand 11.11.2026: 1 Zi. ≈ 37, 2 Zi. ≈ 69, 3 Zi. ≈ 78 m² WoFlV).
 */
export const UNIT_SIZES: Record<UnitType, { min: number; max: number; nominal: number }> = {
  Studio: { min: 35, max: 45, nominal: 40 },
  '1-bed': { min: 52, max: 70, nominal: 60 },
  '2-bed': { min: 68, max: 84, nominal: 76 },
  '3-bed': { min: 80, max: 96, nominal: 88 },
  '4-bed': { min: 90, max: 110, nominal: 100 },
};

export const GENERIC_ID = 'Generic_straight';
export const CORNER_IDS = ['AF3_c_corner', 'AF3_cm_corner'] as const;

// ---------------------------------------------------------------------------
// Feasibility of a single unit "field" (the facade slice the division hands a
// unit). The Baukörper division must not place a unit type in a field that no
// floor plan can fill. The binding constraint is the FACADE WIDTH: every
// habitable room has to touch a facade (Designregel „keine reinen Innenräume").
//
// Room min-widths at the facade (from the floor-plan rules / Diagnose Strom B):
//   day / living room (Wohnraum)  ≥ 3.0 m
//   each night / bed room (Schlafraum) ≥ 2.4 m
//   bath / kitchen / hall are interior or secondary → not counted here.
//
// Habitable rooms per type (German Zimmer = living + bedrooms; 1–5 Zi → Studio…4-bed):
//   Studio (1 Zi): [day]                     → 1 room
//   1-bed  (2 Zi): [day, night]              → 2 rooms
//   2-bed  (3 Zi): [day, night, night]       → 3 rooms
//   3-bed  (4 Zi): [day, night×3]            → 4 rooms
//   4-bed  (5 Zi): [day, night×4]            → 5 rooms
//
// single-loaded (einbündig): every room sits on ONE facade → min facade = Σ room widths.
// through / double-loaded (durchgesteckt): the unit spans the full depth and has two
//   facades, so the rooms split over both → min facade = the smaller achievable of the
//   two sides' room sums (balanced partition of the room widths).
//
// Derived (documented) table — e.g. single-loaded 2-bed = 3.0 + 2.4 + 2.4 = 7.8 m, the
// known hard infeasibility: a 3-Zimmer unit cannot be derived in a 7.5 m single-loaded field.
export type Loaded = 'single' | 'double';
export const MIN_FACADE: Record<Loaded, Record<UnitType, number>> = {
  // Σ of room widths (day 3.0 + night 2.4 each)
  single: { Studio: 3.0, '1-bed': 5.4, '2-bed': 7.8, '3-bed': 10.2, '4-bed': 12.6 },
  // balanced split of the room widths over the two facades (max side):
  //   1-bed {3.0}|{2.4}=3.0 · 2-bed {3.0}|{2.4,2.4}=4.8 · 3-bed {3.0,2.4}|{2.4,2.4}=5.4 · 4-bed {3.0,2.4}|{2.4,2.4,2.4}=7.2
  double: { Studio: 3.0, '1-bed': 3.0, '2-bed': 4.8, '3-bed': 5.4, '4-bed': 7.2 },
};

/**
 * Whether a block of this depth (building width) carries through / double-loaded units
 * (rooms stacked front-to-back over two facades) or must be single-loaded (all rooms on
 * one facade). A through unit needs the depth for two habitable-room depths plus
 * circulation (≈ day-room depth + night-room depth + corridor + walls ≈ 11 m). Shallower
 * blocks (incl. the Generic fallback below 12 m) are treated as single-loaded.
 */
export const THROUGH_MIN_DEPTH = 11;
export function loadedForWidth(width: number): Loaded {
  return width >= THROUGH_MIN_DEPTH - 1e-6 ? 'double' : 'single';
}

/**
 * Can a floor plan for `unitType` be derived in a field of the given facade width / depth?
 * Facade width is the hard gate; the area check (nominal lower bound) is a loose backstop.
 */
export function fieldFeasible(unitType: UnitType, facadeWidthM: number, depthM: number, loaded: Loaded, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): boolean {
  if (facadeWidthM < MIN_FACADE[loaded][unitType] - 1e-6) return false;
  const usableDepth = Math.max(0, depthM - 2 * cfg.outerWallThickness);
  if (facadeWidthM * usableDepth < UNIT_SIZES[unitType].min - 1e-6) return false;
  return true;
}

/**
 * Facade width (m) the division gives each unit of a variant on a section of length `length`.
 * The units tile the section along its length (the small band unit sits in front of the stair
 * core rather than taking a separate slot), so each unit gets a share of the full length in
 * proportion to its nominal size (bigger unit → wider field). Deliberately not discounting the
 * core keeps the check conservative (it rejects only genuinely too-narrow fields).
 */
export function fieldFacades(units: UnitType[], length: number): number[] {
  if (!units.length) return [];
  const sum = nominalSum(units) || 1;
  return units.map((u) => (length * UNIT_SIZES[u].nominal) / sum);
}

/** Number of unit fields of a variant that no floor plan can fill on the given section geometry. */
export function variantInfeasibleFields(units: UnitType[], length: number, width: number, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): number {
  if (!units.length) return 0;
  const loaded = loadedForWidth(width);
  const facs = fieldFacades(units, length);
  let bad = 0;
  for (let i = 0; i < units.length; i++) if (!fieldFeasible(units[i], facs[i], width, loaded, cfg)) bad++;
  return bad;
}

interface Range {
  w: [number, number];
  L: [number, number];
}

export interface Family {
  id: string;
  spans: number;
  units: UnitType[];
  variantCount: number;
  ranges: Range[];
  /** Minimum length when the block has a gable end (overrides L[0] of all ranges). */
  gableMinLength?: number;
  corner?: boolean;
  /** Small preference penalty (0 = most common family). */
  prior: number;
}

const S: UnitType = 'Studio';
const B1: UnitType = '1-bed';
const B2: UnitType = '2-bed';
const B3: UnitType = '3-bed';
const B4: UnitType = '4-bed';

const MID: [number, number] = [12, 14.5];
const DEEP: [number, number] = [14.5, 17];
const DEEPX: [number, number] = [14.5, 18.5];

export const FAMILIES: Family[] = [
  { id: 'AF2_a', spans: 2, units: [B2, B3], variantCount: 15, ranges: [{ w: MID, L: [14, 17.5] }, { w: DEEP, L: [14, 17.5] }], prior: 0 },
  { id: 'AF3_a', spans: 3, units: [S, B1, B2, B3], variantCount: 105, ranges: [{ w: [9.5, 14.5], L: [15, 25] }], prior: 0 },
  { id: 'AF3_b', spans: 3, units: [S, B1, B2, B3], variantCount: 105, ranges: [{ w: MID, L: [17.5, 25] }], prior: 0.005 },
  { id: 'AF3_c', spans: 3, units: [S, B1, B2, B3], variantCount: 3, ranges: [{ w: MID, L: [17.5, 25] }, { w: DEEP, L: [15, 20] }], gableMinLength: 18, prior: 0.02 },
  { id: 'AF3_d', spans: 3, units: [B1, B2], variantCount: 4, ranges: [{ w: MID, L: [19, 23] }], prior: 0.03 },
  { id: 'AF4_a', spans: 4, units: [S, B1, B2, B3], variantCount: 115, ranges: [{ w: MID, L: [20, 32] }, { w: [17, 18.5], L: [24, 26] }], prior: 0 },
  { id: 'AF4_b', spans: 4, units: [S, B1, B2], variantCount: 4, ranges: [{ w: MID, L: [20, 23] }], prior: 0.03 },
  { id: 'AF4_c', spans: 4, units: [S, B1], variantCount: 13, ranges: [{ w: MID, L: [20, 32] }], gableMinLength: 17.5, prior: 0.03 },
  { id: 'AF4_EL2_a', spans: 4, units: [S, B1, B2, B3], variantCount: 4, ranges: [{ w: MID, L: [20, 23] }], prior: 0.04 },
  { id: 'AF5_EL5_a', spans: 5, units: [S, B2], variantCount: 3, ranges: [{ w: MID, L: [24, 32] }], prior: 0.04 },
  { id: 'AO2_a', spans: 2, units: [B2, B3], variantCount: 28, ranges: [{ w: [12, 18.5], L: [12, 17.5] }], prior: 0.01 },
  { id: 'AO3_a', spans: 3, units: [S, B1, B2], variantCount: 115, ranges: [{ w: DEEPX, L: [15, 22.5] }], prior: 0 },
  { id: 'AO3_b', spans: 3, units: [S, B1, B2], variantCount: 104, ranges: [{ w: DEEPX, L: [15, 22.5] }], prior: 0.005 },
  { id: 'AO3_c', spans: 3, units: [B2, B4], variantCount: 2, ranges: [{ w: DEEPX, L: [18, 22.5] }], prior: 0.03 },
  { id: 'AO3_d', spans: 3, units: [B2, B4], variantCount: 1, ranges: [{ w: DEEPX, L: [18, 22.5] }], prior: 0.03 },
  { id: 'AO4_a', spans: 4, units: [S, B1, B2, B3], variantCount: 129, ranges: [{ w: DEEPX, L: [18, 25] }], prior: 0 },
  { id: 'AO4_c', spans: 4, units: [B1, B2], variantCount: 4, ranges: [{ w: DEEPX, L: [24, 32] }], prior: 0.01 },
  { id: 'AO4_EL2_a', spans: 4, units: [S, B2], variantCount: 2, ranges: [{ w: DEEP, L: [15, 22.5] }], prior: 0.04 },
  { id: 'AO5_E2_b', spans: 5, units: [S, B1, B2], variantCount: 4, ranges: [{ w: DEEP, L: [28, 32] }], prior: 0.03 },
  { id: 'AO5_EL5_a', spans: 5, units: [S, B2], variantCount: 1, ranges: [{ w: DEEP, L: [20, 22.5] }], prior: 0.04 },
  { id: 'AO6_EL5_a', spans: 6, units: [S, B1, B2], variantCount: 7, ranges: [{ w: DEEP, L: [20, 23] }], prior: 0.04 },
  { id: 'AO8_EL5R5_a', spans: 8, units: [S, B1, B2], variantCount: 6, ranges: [{ w: DEEP, L: [28, 32] }], prior: 0.04 },
  { id: 'BO2_a', spans: 2, units: [B3], variantCount: 1, ranges: [{ w: DEEP, L: [14, 17.5] }], prior: 0.03 },
  { id: 'BO4_E2_a', spans: 4, units: [S, B1, B2, B3], variantCount: 11, ranges: [{ w: DEEPX, L: [20, 32] }], prior: 0.02 },
  // corner modules (22.7 m legs)
  { id: 'AF3_c_corner', spans: 3, units: [S, B1, B2, B3], variantCount: 3, ranges: [{ w: [12, 16], L: [18, 40] }], corner: true, prior: 0 },
  { id: 'AF3_cm_corner', spans: 3, units: [S, B1, B2, B3], variantCount: 3, ranges: [{ w: [12, 16], L: [18, 40] }], corner: true, prior: 0 },
];

export interface Variant {
  typologyId: string;
  variantId: string;
  units: UnitType[];
}

const familyById = new Map(FAMILIES.map((f) => [f.id, f]));
export const getFamily = (id: string): Family | undefined => familyById.get(id);

function multisets(units: UnitType[], k: number): UnitType[][] {
  const out: UnitType[][] = [];
  const rec = (start: number, acc: UnitType[]) => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < units.length; i++) {
      acc.push(units[i]);
      rec(i, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

const variantCache = new Map<string, Variant[]>();

/** Deterministic variant list of a family: unit-mix multisets ordered by plausibility, cycled up to variantCount. */
export function getVariants(typologyId: string): Variant[] {
  const cached = variantCache.get(typologyId);
  if (cached) return cached;
  let list: Variant[];
  const fam = familyById.get(typologyId);
  if (!fam) {
    list = [{ typologyId, variantId: '1', units: [] }];
  } else {
    const r = fam.ranges[0];
    const midL = (r.L[0] + r.L[1]) / 2;
    const midW = Math.min(16, (r.w[0] + r.w[1]) / 2);
    const avail = estimateFloorNia(midL, midW, DEFAULT_BLOCK_PLAN_CONFIG, fam.spans, true, true, !!fam.corner);
    const sets = multisets(fam.units, fam.spans).sort((a, b) => {
      const da = Math.abs(nominalSum(a) - avail);
      const db = Math.abs(nominalSum(b) - avail);
      return da - db || a.join().localeCompare(b.join());
    });
    list = [];
    for (let i = 0; i < fam.variantCount; i++) {
      const set = sets[i % sets.length];
      // interleave large and small units so cores are flanked evenly (plan order)
      list.push({ typologyId, variantId: String(i + 1), units: arrangeUnits(set) });
    }
  }
  variantCache.set(typologyId, list);
  return list;
}

function arrangeUnits(set: UnitType[]): UnitType[] {
  const sorted = [...set].sort((a, b) => UNIT_SIZES[b].nominal - UNIT_SIZES[a].nominal);
  const left: UnitType[] = [];
  const right: UnitType[] = [];
  let sl = 0;
  let sr = 0;
  for (const u of sorted) {
    if (sl <= sr) {
      left.push(u);
      sl += UNIT_SIZES[u].nominal;
    } else {
      right.push(u);
      sr += UNIT_SIZES[u].nominal;
    }
  }
  return [...left.reverse(), ...right];
}

export function getVariant(typologyId: string, variantId: string): Variant {
  const list = getVariants(typologyId);
  return list.find((v) => v.variantId === variantId) ?? list[0];
}

export const nominalSum = (units: UnitType[]): number => units.reduce((s, u) => s + UNIT_SIZES[u].nominal, 0);

export function unitTypeCounts(units: UnitType[]): UnitTypeCount[] {
  const out: UnitTypeCount[] = [];
  for (const t of UNIT_TYPES) {
    const c = units.filter((u) => u === t).length;
    if (c) out.push({ key: t, count: c });
  }
  return out;
}

/**
 * Estimated NIA of one apartment floor of a block (mirrors floorplan.ts geometry).
 */
export function estimateFloorNia(
  length: number,
  width: number,
  cfg: BlockPlanConfig,
  units: number,
  startGable: boolean,
  endGable: boolean,
  _corner = false,
): number {
  const t = cfg.outerWallThickness;
  const innerL = length - (startGable ? t : cfg.coreSeparatingWallThickness / 2) - (endGable ? t : cfg.coreSeparatingWallThickness / 2);
  const innerW = width - 2 * t;
  const coreW = PLAN.coreLength + 2 * cfg.shaftWallThickness;
  const coreD = Math.min(innerW - 1, cfg.landingDepth + PLAN.stairFlightDepth + cfg.shaftWallThickness);
  const core = coreW * (coreD + cfg.shaftWallThickness);
  const walls = Math.max(0, units - 1) * cfg.unitSeparatingWallThickness * innerW;
  return Math.max(0, innerL * innerW - core - walls);
}

/** How well a unit mix fits an available area (0 = perfect). */
export function fitScore(units: UnitType[], available: number): number {
  if (!units.length) return 1;
  const sum = nominalSum(units);
  const s = available / sum;
  let pen = 0.2 * Math.abs(s - 1);
  for (const u of units) {
    const r = UNIT_SIZES[u];
    const size = r.nominal * s;
    if (size < r.min) pen += (r.min - size) / r.nominal;
    else if (size > r.max) pen += (size - r.max) / r.nominal;
  }
  return pen;
}

export interface BlockContext {
  width: number;
  length: number;
  startGable: boolean;
  endGable: boolean;
  corner: boolean;
}

export function familyFits(f: Family, ctx: BlockContext): boolean {
  if (!!f.corner !== ctx.corner) return false;
  const gable = ctx.startGable || ctx.endGable;
  return f.ranges.some((r) => {
    const minL = gable && f.gableMinLength !== undefined ? f.gableMinLength : r.L[0];
    return ctx.width >= r.w[0] - 1e-6 && ctx.width <= r.w[1] + 1e-6 && ctx.length >= minL - 1e-6 && ctx.length <= r.L[1] + 1e-6;
  });
}

export function feasibleFamilies(ctx: BlockContext): Family[] {
  return FAMILIES.filter((f) => familyFits(f, ctx));
}

/** Generic fallback (no unit layout) is used for depths outside the catalogue (e.g. 10 m). */
export function usesGeneric(width: number): boolean {
  return width < 12 - 1e-6 || width > 18.5 + 1e-6;
}

const familyChoiceCache = new Map<string, string>();

/** Best family (by unit fit + prior) for a block; Generic_straight if none fits. */
export function chooseFamily(ctx: BlockContext, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): string {
  if (usesGeneric(ctx.width)) return GENERIC_ID;
  const key = `${ctx.width.toFixed(2)}|${ctx.length.toFixed(2)}|${ctx.startGable}|${ctx.endGable}|${ctx.corner}|${cfg.outerWallThickness}`;
  const hit = familyChoiceCache.get(key);
  if (hit) return hit;
  let best = GENERIC_ID;
  let bestScore = Infinity;
  for (const f of feasibleFamilies(ctx)) {
    const avail = estimateFloorNia(ctx.length, ctx.width, cfg, f.spans, ctx.startGable, ctx.endGable, ctx.corner);
    let fs = Infinity;
    for (const v of getVariants(f.id)) fs = Math.min(fs, fitScore(v.units, avail));
    const score = fs + f.prior;
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = f.id;
    }
  }
  if (!Number.isFinite(bestScore)) best = GENERIC_ID;
  familyChoiceCache.set(key, best);
  return best;
}

/** Target shares per unit type (fractions summing to 1 over known types). */
export function targetShares(d: TargetUnitDistribution | undefined): Record<UnitType, number> {
  const res: Record<UnitType, number> = { Studio: 0, '1-bed': 0, '2-bed': 0, '3-bed': 0, '4-bed': 0 };
  let sum = 0;
  for (const e of d?.targetDistribution ?? []) {
    if ((UNIT_TYPES as readonly string[]).includes(e.name) && Number.isFinite(e.percentage)) {
      res[e.name as UnitType] = Math.max(0, e.percentage);
      sum += Math.max(0, e.percentage);
    }
  }
  if (sum <= 0) return { Studio: 0, '1-bed': 0.4, '2-bed': 0.4, '3-bed': 0.2, '4-bed': 0 };
  for (const t of UNIT_TYPES) res[t] /= sum;
  return res;
}

export type UnitCounter = Record<UnitType, number>;
export const emptyCounter = (): UnitCounter => ({ Studio: 0, '1-bed': 0, '2-bed': 0, '3-bed': 0, '4-bed': 0 });

function distError(counter: UnitCounter, shares: Record<UnitType, number>): number {
  const total = UNIT_TYPES.reduce((s, t) => s + counter[t], 0);
  if (!total) return 0;
  return UNIT_TYPES.reduce((s, t) => s + Math.abs(counter[t] / total - shares[t]), 0);
}

/** Section geometry used to score the physical feasibility of a variant's unit fields. */
export interface VariantGeom {
  length: number;
  width: number;
  cfg: BlockPlanConfig;
}

/** Penalty per unit field that no floor plan can fill – large enough to always lose to a feasible
 * variant, while still letting the least-bad (fewest infeasible fields, nearest the mix) win when
 * nothing is perfectly feasible, so the generator's deviation/fallback handles the rest. */
const INFEASIBLE_FIELD_PENALTY = 2;

/**
 * Choose a variant of a family for a block, steering the running unit counter towards the target
 * distribution. When `geom` is given, variants that would place a unit type in a field below that
 * type's minimum facade/area (physically non-generatable) are penalised, so the division prefers
 * the feasible variant nearest the mix target rather than creating a "nicht generierbare Wohnung".
 */
export function chooseVariant(
  typologyId: string,
  available: number,
  floors: number,
  counter: UnitCounter,
  shares: Record<UnitType, number>,
  geom?: VariantGeom,
): Variant {
  const variants = getVariants(typologyId);
  let best = variants[0];
  let bestScore = Infinity;
  const seen = new Set<string>();
  for (const v of variants) {
    const key = v.units.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const trial = { ...counter };
    for (const u of v.units) trial[u] += Math.max(1, floors);
    const feas = geom ? INFEASIBLE_FIELD_PENALTY * variantInfeasibleFields(v.units, geom.length, geom.width, geom.cfg) : 0;
    const score = fitScore(v.units, available) + 0.6 * distError(trial, shares) + feas;
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

/**
 * Joint choice of family and variant for a straight block (used when the unit mix may change the family).
 */
export function chooseTypologyForMix(
  ctx: BlockContext,
  cfg: BlockPlanConfig,
  floors: number,
  counter: UnitCounter,
  shares: Record<UnitType, number>,
): Variant | null {
  if (usesGeneric(ctx.width)) return null;
  let best: Variant | null = null;
  let bestScore = Infinity;
  const geom: VariantGeom = { length: ctx.length, width: ctx.width, cfg };
  for (const f of feasibleFamilies(ctx)) {
    const avail = estimateFloorNia(ctx.length, ctx.width, cfg, f.spans, ctx.startGable, ctx.endGable, ctx.corner);
    const v = chooseVariant(f.id, avail, floors, counter, shares, geom);
    const trial = { ...counter };
    for (const u of v.units) trial[u] += Math.max(1, floors);
    const feas = INFEASIBLE_FIELD_PENALTY * variantInfeasibleFields(v.units, ctx.length, ctx.width, cfg);
    const score = fitScore(v.units, avail) + 0.6 * distError(trial, shares) + f.prior + feas;
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Thumbnails: tiny SVG (base64) of the plan.

const COLORS: Record<UnitType, string> = {
  Studio: '#f4d58d',
  '1-bed': '#9ad1a6',
  '2-bed': '#7fb3d5',
  '3-bed': '#c39bd3',
  '4-bed': '#e59866',
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(str: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64[b0 >> 2] + B64[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? '=' : B64[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? '=' : B64[b2 & 63];
  }
  return out;
}

const thumbCache = new Map<string, string>();
export function thumbnailBase64(v: Variant): string {
  const key = `${v.typologyId}:${v.variantId}`;
  const c = thumbCache.get(key);
  if (c) return c;
  const W = 96;
  const H = 40;
  const total = nominalSum(v.units) || 1;
  const coreW = 10;
  const half = Math.ceil(v.units.length / 2);
  let x = 2;
  let rects = '';
  v.units.forEach((u, i) => {
    if (i === half) {
      rects += `<rect x="${x}" y="2" width="${coreW}" height="${H - 4}" fill="#666"/>`;
      x += coreW;
    }
    const w = ((W - 4 - coreW) * UNIT_SIZES[u].nominal) / total;
    rects += `<rect x="${x.toFixed(1)}" y="2" width="${w.toFixed(1)}" height="${H - 4}" fill="${COLORS[u]}" stroke="#333" stroke-width="0.5"/>`;
    x += w;
  });
  if (!v.units.length) rects = `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" fill="#ccc"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${rects}</svg>`;
  const b = base64(svg);
  thumbCache.set(key, b);
  return b;
}

// ---------------------------------------------------------------------------

/** /compute/block-plan-typologies */
export function getBlockPlanTypologies(req: BlockPlanTypologiesRequest): BlockPlanTypologiesResult {
  const cfg = { ...DEFAULT_BLOCK_PLAN_CONFIG, ...(req.userProjectDefaults?.blockPlanConfig ?? {}) };
  const pts = req.block?.centerline ?? [];
  const length = polylineLength(pts);
  const corner = pts.length >= 3;
  const width = req.width;
  const ctx: BlockContext = { width, length, startGable: !!req.isStartGable, endGable: !!req.isEndGable, corner };
  const options: TypologyOption[] = [];
  if (length < PLAN.minBlock - 1e-6 && !corner) return { blockPlanTypologies: [], success: true };
  for (const f of feasibleFamilies(ctx)) {
    const avail = estimateFloorNia(length, width, cfg, f.spans, ctx.startGable, ctx.endGable, corner);
    const seen = new Set<string>();
    const scored = getVariants(f.id)
      .filter((v) => {
        const key = v.units.join(',');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((v) => ({ v, s: fitScore(v.units, avail) }));
    const minScore = Math.min(...scored.map((x) => x.s));
    for (const { v, s } of scored) {
      if (s > Math.max(0.35, minScore + 1e-9)) continue;
      options.push({
        displayName: `${f.spans}-span`,
        typologyId: f.id,
        variantId: v.variantId,
        unitTypeCounts: unitTypeCounts(v.units),
        thumbnailBase64: thumbnailBase64(v),
      });
    }
  }
  if (!corner && width >= 12 && length >= PLAN.minBlock - 1e-6) {
    const g = getVariants(GENERIC_ID)[0];
    options.push({ displayName: 'Generic', typologyId: GENERIC_ID, variantId: g.variantId, unitTypeCounts: [], thumbnailBase64: thumbnailBase64(g) });
  }
  return { blockPlanTypologies: options, success: true };
}

// ---------------------------------------------------------------------------
// Ebene 1: candidate division variants for one building section (block).
// Clickable "type-plan" grid – a block's division is fully determined by its
// typology + variant, so the catalogue of choices is just the distinct unit-mix
// variants of every family that fits the section geometry, each with its
// per-floor NIA and unit counts.

/** One selectable division variant for a section (block). */
export interface SectionVariant {
  typologyId: string;
  variantId: string;
  /** e.g. "3-span" / "Generic" */
  displayName: string;
  /** unit-type multiset of one apartment floor */
  unitCounts: UnitTypeCount[];
  /** approx. net internal area of one apartment floor (m²) */
  nia: number;
  /** tiny base64 SVG preview of the division */
  thumbnailBase64: string;
  /** fit of the mix to the section geometry (0 = perfect, lower is better) */
  fit: number;
  /** true when this is the section's current typology + variant */
  current: boolean;
}

export interface SectionVariantsOptions {
  width: number;
  startGable: boolean;
  endGable: boolean;
  cfg?: BlockPlanConfig;
  /** keep variants with fit ≤ maxFit (default 0.6); the current variant is always kept */
  maxFit?: number;
  /** cap on returned variants (default 48); the current variant is always kept */
  limit?: number;
}

/**
 * Candidate division variants of a section, for the clickable type-plan grid.
 * Returns the distinct unit-mix variants of every family that fits the section's
 * depth / length (plus the generic fallback), each with its per-floor NIA and
 * unit counts. Selecting one = writing its `typologyId`/`variantId` onto the block
 * and re-running the building (see regenerateBuilding, changedParameter !== 'unit_mix').
 */
export function sectionVariants(
  block: { centerline: { x: number; y: number }[]; typologyId?: string; variantId?: string },
  opts: SectionVariantsOptions,
): SectionVariant[] {
  const cfg = opts.cfg ?? DEFAULT_BLOCK_PLAN_CONFIG;
  const pts = block.centerline ?? [];
  const length = polylineLength(pts);
  const corner = pts.length >= 3;
  const width = opts.width;
  if (length < PLAN.minBlock - 1e-6 && !corner) return [];
  const ctx: BlockContext = { width, length, startGable: !!opts.startGable, endGable: !!opts.endGable, corner };
  const maxFit = opts.maxFit ?? 0.6;
  const out: SectionVariant[] = [];
  const seen = new Set<string>();
  for (const f of feasibleFamilies(ctx)) {
    const avail = estimateFloorNia(length, width, cfg, f.spans, ctx.startGable, ctx.endGable, corner);
    const localSeen = new Set<string>();
    for (const v of getVariants(f.id)) {
      const mixKey = v.units.join(',');
      if (localSeen.has(mixKey)) continue;
      localSeen.add(mixKey);
      const dedupe = `${f.id}|${mixKey}`;
      if (seen.has(dedupe)) continue;
      const fit = fitScore(v.units, avail);
      const current = block.typologyId === v.typologyId && block.variantId === v.variantId;
      if (fit > maxFit && !current) continue;
      seen.add(dedupe);
      out.push({
        typologyId: v.typologyId,
        variantId: v.variantId,
        displayName: `${f.spans}-span`,
        unitCounts: unitTypeCounts(v.units),
        nia: avail,
        thumbnailBase64: thumbnailBase64(v),
        fit,
        current,
      });
    }
  }
  if (!corner && width >= 12 && length >= PLAN.minBlock - 1e-6) {
    const g = getVariants(GENERIC_ID)[0];
    out.push({
      typologyId: GENERIC_ID,
      variantId: g.variantId,
      displayName: 'Generic',
      unitCounts: [],
      nia: estimateFloorNia(length, width, cfg, 1, ctx.startGable, ctx.endGable, false),
      thumbnailBase64: thumbnailBase64(g),
      fit: 1,
      current: block.typologyId === GENERIC_ID,
    });
  }
  out.sort((a, b) => (a.current === b.current ? a.fit - b.fit : a.current ? -1 : 1));
  const limit = opts.limit ?? 48;
  if (out.length <= limit) return out;
  const kept = out.slice(0, limit);
  if (!kept.some((o) => o.current)) {
    const cur = out.find((o) => o.current);
    if (cur) kept[kept.length - 1] = cur;
  }
  return kept;
}
