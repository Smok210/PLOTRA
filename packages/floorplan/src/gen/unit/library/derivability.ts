/**
 * Prüfstand Ableitbarkeit (RFC 012, AP-8, datensaetze-integration §1.2.2 Stufe 2) and the coverage report per
 * certified template instance.
 *
 * A fixed, deterministic matrix of synthetic slot contexts per Zi and slot kind (widths per Zi, depths 6,5–13 m,
 * one shaft 500 × 1250 at the entry or a pair shaft 250 × 1250 at the party wall, notch at the core for L slots).
 * A pattern is run ALONE through the regular pattern path of the unit engine (requires guard, expansion, flexSolve,
 * contact repair, polish – no GENERIC / zone fallback): a derivation is produced only without hard B2 violation
 * (minimum widths / areas, door and shaft contacts are hard constraints of the repair). P2: the bench works on
 * synthetic slots only; there is no matching against stored plans.
 *
 * Fixer round 1 (Phase C): a derivation counts as DERIVED only if it also passes `derivationQuality` on its room
 * geometry – the Bad touches a shaft of the slot (rules.json needsShaft, D5 „Bad am Schacht“; from 4 Zi Bad or WC, as
 * the zone search; off the slot's shafts it passes when a shaft of its own fits in the bath's corner, as gen/floor
 * addOwnWetShafts gives it – core ownShaftSeat, Nutzer 07.12.2026), a separate Küche
 * without window frontage touches a shaft (KUECHE.windowlessRequires 'mechVent+shaft'), and every room keeps its hard
 * minimum area on the merged room (BAD.minArea 3,8 m², D3; net area of the union, not the sum of the inset pieces).
 *
 * Pure and deterministic; used by tests (library/derivability.test.ts) and the office review sheet
 * (test/review/muster-review.test.ts). Not used at generation time.
 */
import type {
  BoundaryLabel,
  BoxSide,
  FacadeTag,
  GenBudget,
  LibraryCertification,
  ProfileView,
  ProjectOptions,
  Rect,
  SlotContext,
  SlotKind,
  Typology,
  UnitDerivation,
  UnitPattern,
  UnitTypeKey,
} from '@/model';
import { UNIT_TYPE_KEYS } from '@/model';
import { BUDGETS, deriveSeed, hashHex, ownShaftSeat, resolveProjectOptions, stableStringify } from '@/core';
import { newRunEnv, runPattern, selectAndPolish } from '../engine/derive';
import { contactLen, facadeContact, frameOf, type FCtx } from '../engine/frame';
import { evalIntents } from '../engine/intents';
import { unitParams, windowNeed, type UnitParams } from '../engine/params';
import { sideInset } from '../engine/roomCost';

/** Minimum share of applicable bench contexts a pattern must derive in (§1.2.2 Stufe 2, ANNAHME ≥ 30 %). */
export const DERIVABLE_SHARE_MIN = 0.3;

/** Bench widths along the day facade per Zi (m). */
export const BENCH_WIDTHS: Readonly<Record<UnitTypeKey, readonly number[]>> = {
  '1Zi': [3.75, 5.0, 6.25],
  '2Zi': [6.0, 7.5, 9.0, 10.5],
  '3Zi': [7.5, 9.0, 10.5, 12.0],
  '4Zi': [9.0, 10.5, 12.0, 13.5],
  '5Zi': [10.5, 12.0, 13.5, 14.0],
};
/** Bench depths (m): §1.2.2 names 8,5–13 m; 6,5 and 7,5 m added for single-loaded (einseitig/Laubengang) slots. */
export const BENCH_DEPTHS: readonly number[] = [6.5, 7.5, 8.5, 10.0, 11.5, 13.0];

/** Slot-kind variants of the bench. 'L' slots carry the notch at the core (four facade configurations). */
export type BenchVariant = 'dual' | 'laubengang' | 'single' | 'single-rand' | 'single-flur' | 'corner' | 'head' | 'L-dual' | 'L-head' | 'L-corner' | 'L-single';
export type BenchShaft = 'schacht' | 'paar';
/** Notch of the L slots: 'schmal' 1,375 × 5,0 m (core notch as in the G1 fixture U1), 'breit' 2,5 × 3,5 m. */
export type BenchNotch = 'schmal' | 'breit';

export const BENCH_VARIANTS: readonly BenchVariant[] = ['dual', 'laubengang', 'single', 'single-rand', 'corner', 'head', 'L-dual', 'L-head', 'L-corner', 'L-single'];
/**
 * Zusatzfelder nur für eigene Muster des Büros (Prüfstand des Assistenten, Nutzer 29.11.2026): 'single-flur' = flaches Endfeld am
 * Flurring des Punkthochhauses (rund 9,4 × 5,4 m, eine Fassade, Eingang über die ganze Länge am Flur, Paarschacht an der Trennwand
 * neben dem Flur). Die Handbibliothek und die Machbarkeitstabelle rechnen ohne sie (unverändert).
 */
export const BENCH_EXTRA_VARIANTS: readonly BenchVariant[] = ['single-flur'];
/** Breiten und Tiefen des Felds 'single-flur' (m): Ringtiefe 9,375 m des Kerns K2-F2, Feldtiefe ab 4,9 m (HH_POINT_MIN_DEPTH_M) */
const FLUR_WIDTHS: readonly number[] = [8.5, 9.375, 10.5];
const FLUR_DEPTHS: readonly number[] = [5.0, 5.375, 5.5, 6.0, 6.5];
const NOTCH: Readonly<Record<BenchNotch, { w: number; d: number }>> = { schmal: { w: 1375, d: 5000 }, breit: { w: 2500, d: 3500 } };
export const BENCH_NOTCH_LABEL_DE: Readonly<Record<BenchNotch, string>> = { schmal: 'Kerbe 1,375 × 5,0 m', breit: 'Kerbe 2,5 × 3,5 m' };
export const BENCH_VARIANT_LABEL_DE: Readonly<Record<BenchVariant, string>> = {
  dual: 'durchgesteckt (Zweispänner)',
  laubengang: 'durchgesteckt am Laubengang',
  single: 'einseitig (Mittelgang/Dreispänner), Eingang mittig',
  'single-rand': 'einseitig (Mittelgang/Dreispänner), Eingang am Rand',
  'single-flur': 'einseitig flach am Flurring (Punkthochhaus; Typologie Vierspaenner/Dreispaenner), Eingang über die ganze Länge',
  corner: 'Eckwohnung',
  head: 'Kopfwohnung (3 Fassaden)',
  'L-dual': 'L-Feld durchgesteckt, Kerbe am Kern',
  'L-head': 'L-Feld Kopf, Kerbe am Kern',
  'L-corner': 'L-Feld Ecke, Kerbe am Kern',
  'L-single': 'L-Feld einseitig, Kerbe am Kern',
};
export const BENCH_SHAFT_LABEL_DE: Readonly<Record<BenchShaft, string>> = {
  schacht: 'Schacht 500 × 1250 am Eingang',
  paar: 'Paarschacht 250 × 1250 an der Trennwand',
};

const KIND_OF: Readonly<Record<BenchVariant, SlotKind>> = {
  dual: 'dual', laubengang: 'dual', single: 'single', 'single-rand': 'single', 'single-flur': 'single', corner: 'corner', head: 'head', 'L-dual': 'L', 'L-head': 'L', 'L-corner': 'L', 'L-single': 'L',
};
/** typologies a variant stands for (the context takes the first one the pattern lists) */
const TYPOLOGIES_OF: Readonly<Record<BenchVariant, readonly Typology[]>> = {
  dual: ['Zweispaenner', 'Vierspaenner', 'Einspaenner'],
  laubengang: ['Laubengang'],
  single: ['Mittelgang', 'Dreispaenner', 'Vierspaenner'],
  'single-rand': ['Mittelgang', 'Dreispaenner', 'Vierspaenner', 'Laubengang'],
  // Felder der Teilung als Slots: Typologie nach Wohnungen je Kern (segmentDP), am Flurring vier und mehr bzw. drei bei Weg C
  'single-flur': ['Vierspaenner', 'Dreispaenner'],
  corner: ['Punkthaus', 'Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  head: ['Zweispaenner', 'Dreispaenner', 'Einspaenner', 'Punkthaus'],
  'L-dual': ['Zweispaenner', 'Dreispaenner', 'Vierspaenner'],
  'L-head': ['Zweispaenner', 'Dreispaenner', 'Einspaenner'],
  'L-corner': ['Punkthaus', 'Dreispaenner', 'Vierspaenner', 'Zweispaenner'],
  'L-single': ['Mittelgang', 'Dreispaenner', 'Vierspaenner', 'Laubengang'],
};
/** bench variants that serve a pattern slot kind */
const VARIANTS_OF_KIND: Readonly<Record<SlotKind, readonly BenchVariant[]>> = {
  dual: ['dual', 'laubengang'],
  single: ['single', 'single-rand'],
  corner: ['corner'],
  head: ['head'],
  L: ['L-dual', 'L-head', 'L-corner', 'L-single'],
  point: ['corner'],
};

const AZ: Record<BoxSide, number> = { S: 180, N: 0, W: 270, E: 90 };
const ROOMS: Record<UnitTypeKey, number> = { '1Zi': 1, '2Zi': 2, '3Zi': 3, '4Zi': 4, '5Zi': 5 };
const TARGET: Record<UnitTypeKey, [number, number, number]> = { '1Zi': [35, 45, 42], '2Zi': [50, 60, 56], '3Zi': [65, 75, 72], '4Zi': [80, 90, 85], '5Zi': [90, 100, 95] };
const G = 125;
const snap = (m: number): number => Math.round((m * 1000) / G) * G;

export interface BenchContext {
  /** stable id, e.g. '3Zi|L-dual|W9.0|D10.0|paar' */
  id: string;
  unitType: UnitTypeKey;
  variant: BenchVariant;
  shaft: BenchShaft;
  /** L slots only */
  notch: BenchNotch | null;
  W: number;
  D: number;
  label_de: string;
  ctx: SlotContext;
}

interface Spec {
  W: number;
  D: number;
  facades: { side: BoxSide; lo?: number; hi?: number; tags?: FacadeTag[] }[];
  entry: { side: BoxSide; lo: number; hi: number };
  party: { side: BoxSide; lo: number; hi: number }[];
  core: { side: BoxSide; lo: number; hi: number }[];
  shafts: Rect[];
  voids: Rect[];
  nightSide: BoxSide;
}

/** Geometry of one bench slot (slot-local mm, S = day facade, identity canonical transform). Null if it does not fit. */
function specOf(variant: BenchVariant, shaft: BenchShaft, W: number, D: number, notch: BenchNotch | null): Spec | null {
  const mid = (a: number) => Math.round(a / 2 / G) * G;
  const L = variant.startsWith('L-');
  const notchW = NOTCH[notch ?? 'breit'].w;
  const notchD = NOTCH[notch ?? 'breit'].d;
  if (L && (!notch || W < notchW + 3500 || D < notchD + 2500)) return null;
  const voids: Rect[] = L ? [{ x0: W - notchW, y0: D - notchD, x1: W, y1: D }] : [];
  const pairAt = (side: 'W' | 'E', y0: number): Rect => (side === 'W' ? { x0: 0, y0, x1: 250, y1: y0 + 1250 } : { x0: W - 250, y0, x1: W, y1: y0 + 1250 });
  switch (variant) {
    case 'dual': {
      const e0 = mid(D) + 250;
      return {
        W, D, nightSide: 'N', voids,
        facades: [{ side: 'S' }, { side: 'N' }],
        entry: { side: 'E', lo: e0, hi: e0 + 1500 },
        party: [{ side: 'W', lo: 0, hi: D }],
        core: [{ side: 'E', lo: e0 + 1500, hi: D }],
        shafts: [shaft === 'schacht' ? { x0: W - 1000, y0: e0 - 1375, x1: W - 500, y1: e0 - 125 } : pairAt('W', mid(D) - 625)],
      };
    }
    case 'laubengang': {
      const e0 = Math.min(1250, W - 2500);
      return {
        W, D, nightSide: 'N', voids,
        facades: [{ side: 'S' }, { side: 'N', tags: ['gallery'] }],
        entry: { side: 'N', lo: e0, hi: e0 + 1250 },
        party: [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: D }],
        core: [],
        shafts: [shaft === 'schacht' ? { x0: e0 + 1375, y0: D - 500, x1: e0 + 2625, y1: D } : pairAt('E', D - 1250)],
      };
    }
    case 'single':
    case 'single-rand': {
      const e0 = variant === 'single' ? mid(W) - 625 : 500;
      return {
        W, D, nightSide: 'N', voids,
        facades: [{ side: 'S' }],
        entry: { side: 'N', lo: e0, hi: e0 + 1250 },
        party: [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: D }],
        core: [],
        shafts: [shaft === 'schacht' ? { x0: e0 + 1375, y0: D - 500, x1: e0 + 2625, y1: D } : pairAt('W', D - 1250)],
      };
    }
    case 'single-flur':
      // Endfeld am Flurring: Flur über die ganze Länge (N), Wohnungen links und rechts, Paarschacht an einer Trennwand 0,25 m hinter dem Flur
      return {
        W, D, nightSide: 'N', voids,
        facades: [{ side: 'S' }],
        entry: { side: 'N', lo: 0, hi: W },
        party: [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: D }],
        core: [],
        shafts: [shaft === 'schacht' ? pairAt('W', D - 1500) : pairAt('E', D - 1500)],
      };
    case 'corner':
      return {
        W, D, nightSide: 'W', voids,
        facades: [{ side: 'S' }, { side: 'W' }],
        entry: { side: 'N', lo: W - 3000, hi: W - 1500 },
        party: [{ side: 'E', lo: 0, hi: D - 2500 }],
        core: [{ side: 'N', lo: W - 1500, hi: W }, { side: 'E', lo: D - 2500, hi: D }],
        shafts: [shaft === 'schacht' ? { x0: W - 4375, y0: D - 500, x1: W - 3125, y1: D } : pairAt('E', mid(D) - 1250)],
      };
    case 'head': {
      const e0 = mid(D) + 250;
      return {
        W, D, nightSide: 'N', voids,
        facades: [{ side: 'S' }, { side: 'W' }, { side: 'N' }],
        entry: { side: 'E', lo: e0, hi: e0 + 1500 },
        party: [{ side: 'E', lo: 0, hi: e0 }],
        core: [{ side: 'E', lo: e0 + 1500, hi: D }],
        shafts: [shaft === 'schacht' ? { x0: W - 1000, y0: e0 - 1375, x1: W - 500, y1: e0 - 125 } : pairAt('E', e0 - 1500)],
      };
    }
    case 'L-dual':
    case 'L-head': {
      // notch (core) in the NE corner; entry from the landing on the notch face (as U1 of the G1 fixture)
      const n0 = D - notchD;
      return {
        W, D, nightSide: 'N', voids,
        facades: variant === 'L-dual' ? [{ side: 'S' }, { side: 'N', lo: 0, hi: W - notchW }] : [{ side: 'S' }, { side: 'W' }, { side: 'N', lo: 0, hi: W - notchW }],
        entry: { side: 'E', lo: n0, hi: n0 + 1500 },
        party: variant === 'L-dual' ? [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: n0 }] : [{ side: 'E', lo: 0, hi: n0 }],
        core: [{ side: 'E', lo: n0 + 1500, hi: D }, { side: 'N', lo: W - notchW, hi: W }],
        shafts: [shaft === 'schacht' ? { x0: W - notchW - 500, y0: n0 - 1250, x1: W - notchW, y1: n0 } : pairAt('E', n0 - 1500)],
      };
    }
    case 'L-corner':
    case 'L-single': {
      // notch (core) in the NE corner; entry from the corridor / landing on the N edge beside the notch
      const n0 = D - notchD;
      const e1 = W - notchW;
      return {
        W, D, nightSide: variant === 'L-corner' ? 'W' : 'N', voids,
        facades: variant === 'L-corner' ? [{ side: 'S' }, { side: 'W' }] : [{ side: 'S' }],
        entry: { side: 'N', lo: e1 - 1500, hi: e1 },
        party: variant === 'L-corner' ? [{ side: 'E', lo: 0, hi: n0 }] : [{ side: 'W', lo: 0, hi: D }, { side: 'E', lo: 0, hi: n0 }],
        core: [{ side: 'N', lo: 0, hi: e1 - 1500 }, { side: 'E', lo: n0, hi: D }, { side: 'N', lo: e1, hi: W }],
        shafts: [shaft === 'schacht' ? { x0: e1 - 2000, y0: D - 500, x1: e1 - 1500, y1: D } : pairAt('E', n0 - 1500)],
      };
    }
  }
}

/** Builds the SlotContext of a bench slot (pattern-independent; the typology is set per pattern by `forPattern`). */
function contextOf(unitType: UnitTypeKey, variant: BenchVariant, shaft: BenchShaft, notch: BenchNotch | null, s: Spec): SlotContext {
  const labels: BoundaryLabel[] = [];
  const len = (side: BoxSide) => (side === 'S' || side === 'N' ? s.W : s.D);
  for (const f of s.facades) {
    const gallery = (f.tags ?? []).includes('gallery');
    labels.push({
      id: `lbl:fac:${f.side}`, kind: 'FACADE', side: f.side, interval: { lo: f.lo ?? 0, hi: f.hi ?? len(f.side) }, facadeId: `fac:${f.side}`,
      azimuth: AZ[f.side], sector: f.side, tags: f.tags ?? [], weight: f.side === 'S' ? 1 : f.side === 'N' ? 0.4 : 0.6,
      sunHours: f.side === 'S' ? 8 : f.side === 'N' ? 0 : 5, best: f.side === 'S',
    });
    if (gallery) labels.push({ id: `lbl:gal:${f.side}`, kind: 'GALLERY', side: f.side, interval: { lo: f.lo ?? 0, hi: f.hi ?? len(f.side) } });
  }
  labels.push({ id: 'lbl:entry', kind: 'ENTRY', side: s.entry.side, interval: { lo: s.entry.lo, hi: s.entry.hi } });
  for (const [i, p] of s.party.entries()) labels.push({ id: `lbl:party:${i}`, kind: 'PARTY', side: p.side, interval: { lo: p.lo, hi: p.hi }, neighbourSlotId: `slot:n${i}`, acousticWeight: 1 });
  for (const [i, c] of s.core.entries()) labels.push({ id: `lbl:core:${i}`, kind: 'CORE_STAIR', side: c.side, interval: { lo: c.lo, hi: c.hi }, acousticWeight: 1.5 });
  for (const [i, sh] of s.shafts.entries()) labels.push({ id: `lbl:shaft:${i}`, kind: 'SHAFT', side: null, interval: { lo: sh.x0, hi: sh.x1 }, rect: sh });
  const voids = [...s.voids, ...s.shafts.filter((sh) => sh.x0 >= 0 && sh.y0 >= 0 && sh.x1 <= s.W && sh.y1 <= s.D)];
  for (const [i, v] of voids.entries()) labels.push({ id: `lbl:void:${i}`, kind: 'VOID', side: null, interval: { lo: v.x0, hi: v.x1 }, rect: v });
  const rank: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };
  labels.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || (a.side === null ? -1 : rank[a.side]) - (b.side === null ? -1 : rank[b.side]) || a.interval.lo - b.interval.lo || (a.id < b.id ? -1 : 1));
  const t = TARGET[unitType];
  const base = {
    unitType,
    persons: ROOMS[unitType],
    rooms: ROOMS[unitType],
    mode: 'standard' as const,
    kind: KIND_OF[variant],
    typology: TYPOLOGIES_OF[variant][0] as Typology,
    box: { x0: 0, y0: 0, x1: s.W, y1: s.D },
    voids,
    labels,
    entry: { side: s.entry.side, interval: { lo: s.entry.lo, hi: s.entry.hi }, from: 'circ:bench' },
    daySide: 'S' as BoxSide,
    nightSide: s.nightSide,
    ...(variant === 'laubengang' ? { galleryFacadeSide: 'N' as BoxSide } : {}),
  };
  const cacheKey = `ctx:bench:${hashHex(stableStringify({ ...base, shaft, notch }))}`;
  return {
    slotId: 'slot:bench',
    ...base,
    facadeAxisGrid: [],
    targetArea: t[2],
    areaBand: [t[0], t[1]],
    toFloor: { d4: 0, tx: 0, ty: 0 },
    cacheKey,
    toCanonical: { d4: 0, tx: 0, ty: 0 },
    seed: deriveSeed(20261031, cacheKey),
  };
}

/** One bench slot of the given geometry (null if the variant does not fit the size). */
export function benchContext(unitType: UnitTypeKey, variant: BenchVariant, shaft: BenchShaft, Wm: number, Dm: number, notch: BenchNotch | null = null): BenchContext | null {
  const W = snap(Wm);
  const D = snap(Dm);
  const n = variant.startsWith('L-') ? notch ?? 'breit' : null;
  const s = specOf(variant, shaft, W, D, n);
  if (!s) return null;
  const fmt = (x: number) => (x / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return {
    id: `${unitType}|${variant}${n ? `-${n}` : ''}|W${fmt(W)}|D${fmt(D)}|${shaft}`,
    unitType, variant, shaft, notch: n, W, D,
    label_de: `${BENCH_VARIANT_LABEL_DE[variant]}${n ? ` (${BENCH_NOTCH_LABEL_DE[n]})` : ''}, ${fmt(W).replace('.', ',')} × ${fmt(D).replace('.', ',')} m, ${BENCH_SHAFT_LABEL_DE[shaft]}`,
    ctx: contextOf(unitType, variant, shaft, n, s),
  };
}

/** The fixed test matrix of one Zi and bench variant (widths × depths × shaft variants, sorted by id). */
export function benchMatrix(unitType: UnitTypeKey, variant: BenchVariant): BenchContext[] {
  const out: BenchContext[] = [];
  const notches: (BenchNotch | null)[] = variant.startsWith('L-') ? ['schmal', 'breit'] : [null];
  const flur = variant === 'single-flur';
  for (const W of flur ? FLUR_WIDTHS : BENCH_WIDTHS[unitType]) for (const D of flur ? FLUR_DEPTHS : BENCH_DEPTHS) for (const sh of ['schacht', 'paar'] as const) for (const n of notches) {
    const c = benchContext(unitType, variant, sh, W, D, n);
    if (c) out.push(c);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Bench variants for a pattern (its slot kinds; all variants if it lists none). */
export function benchVariantsOf(p: Pick<UnitPattern, 'slotKinds'>, extra = false): BenchVariant[] {
  const kinds = p.slotKinds.length ? p.slotKinds : (['dual', 'single', 'corner', 'head', 'L'] as SlotKind[]);
  const set = new Set<BenchVariant>();
  for (const k of kinds) for (const v of VARIANTS_OF_KIND[k]) set.add(v);
  if (extra && kinds.includes('single')) set.add('single-flur');
  return [...BENCH_VARIANTS, ...(extra ? BENCH_EXTRA_VARIANTS : [])].filter((v) => set.has(v));
}

/** The bench context with the typology the pattern accepts for that variant (first match, else the default). */
export function forPattern(bc: BenchContext, p: Pick<UnitPattern, 'typologies'>): SlotContext {
  const typ = TYPOLOGIES_OF[bc.variant].find((t) => p.typologies.includes(t));
  if (!typ || typ === bc.ctx.typology) return bc.ctx;
  return { ...bc.ctx, typology: typ, cacheKey: `${bc.ctx.cacheKey}:${typ}` };
}

export interface PatternRun {
  /** the pattern's unit types / typologies / slot kinds / modes and its `requires` guard admit the context */
  applicable: boolean;
  derivations: UnitDerivation[];
  /** first rejection messages when applicable but not derivable (German) */
  reasons_de: string[];
}

/**
 * Runs ONE pattern through the regular pattern path of the unit engine (no fallback). The binding to the certified
 * instance comes from `cert` (graph.certifyLibrary of a library that contains the pattern).
 */
export function derivePatternOnly(
  ctx: SlotContext,
  p: UnitPattern,
  cert: LibraryCertification,
  P: ProfileView,
  budget: GenBudget = BUDGETS.normal,
  options?: ProjectOptions,
): PatternRun {
  const opts = options ?? resolveProjectOptions(undefined);
  const admitted =
    p.unitTypes.includes(ctx.unitType) &&
    (p.typologies.length === 0 || p.typologies.includes(ctx.typology)) &&
    (p.slotKinds.length === 0 || p.slotKinds.includes(ctx.kind)) &&
    (p.modes.length === 0 || p.modes.includes(ctx.mode));
  if (!admitted) return { applicable: false, derivations: [], reasons_de: [] };
  const b = cert.bindings.find((x) => x.patternId === p.id && x.template === p.contract.template);
  if (!b || !b.ok || !b.instanceId) return { applicable: true, derivations: [], reasons_de: [`Vertrag ohne Bindung: ${b?.mismatch_de ?? 'Muster nicht zertifiziert'}`] };
  const f = frameOf(ctx, 'pattern');
  const env = newRunEnv(f, unitParams(P, opts), P, budget);
  const cands = runPattern({ pattern: p, instanceId: b.instanceId, synthesizer: 'pattern' }, env);
  if (env.stats.patternsTried === 0 && !cands.length) return { applicable: false, derivations: [], reasons_de: [] };
  const derivations = cands.length ? selectAndPolish(cands, Math.max(1, budget.derivationsPerContext), env, ctx) : [];
  const reasons_de = derivations.length ? [] : env.rejections.slice(0, 3).map((r) => r.message_de);
  return { applicable: true, derivations, reasons_de };
}

// ---------------------------------------------------------------------------------------------------------------------
// quality of a derived plan (Fixer round 1)
// ---------------------------------------------------------------------------------------------------------------------

/** Shaft contact: gap ≤ 125 mm (one grid step) and ≥ 300 mm of shared edge (axis coordinates). */
const SHAFT_TOUCH_GAP = 125;
const SHAFT_TOUCH_MIN = 300;

function touches(a: Rect, b: Rect): boolean {
  const gx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
  const gy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  if (gx > SHAFT_TOUCH_GAP || gy > SHAFT_TOUCH_GAP) return false;
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return (gx <= SHAFT_TOUCH_GAP && oy >= SHAFT_TOUCH_MIN) || (gy <= SHAFT_TOUCH_GAP && ox >= SHAFT_TOUCH_MIN);
}

/** Shared length of the side `s` of rect r with other rects of the same room (seam, no wall there). */
function seamLen(r: Rect, s: 'S' | 'N' | 'W' | 'E', others: readonly Rect[]): number {
  let l = 0;
  for (const o of others) {
    if (o === r) continue;
    if (s === 'S' && o.y1 === r.y0) l += Math.max(0, Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0));
    if (s === 'N' && o.y0 === r.y1) l += Math.max(0, Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0));
    if (s === 'W' && o.x1 === r.x0) l += Math.max(0, Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0));
    if (s === 'E' && o.x0 === r.x1) l += Math.max(0, Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0));
  }
  return l;
}

/**
 * Net (clear) area of a room of one or more axis rects (mm²): each piece is inset by the wall it has on each side, but
 * not along the seam it shares with another piece of the same room (the per-piece net area of the review sheet before
 * Fixer round 1 subtracted the seam twice and showed an L-shaped Bad of ≥ 3,8 m² as 3,7 m²). Voids are excluded.
 */
export function roomNetArea(rects: readonly Rect[], f: FCtx, params: UnitParams): number {
  let a = 0;
  for (const r of rects) {
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    let area = w * h;
    const ins = { S: 0, N: 0, W: 0, E: 0 };
    for (const s of ['S', 'N', 'W', 'E'] as const) {
      ins[s] = seamLen(r, s, rects) * 2 >= (s === 'S' || s === 'N' ? w : h) ? 0 : sideInset(r, s, f, params);
      const len = s === 'S' || s === 'N' ? w : h;
      area -= ins[s] * Math.max(0, len - seamLen(r, s, rects));
    }
    // corners were subtracted twice (exact for a single rect: (w − iW − iE)(h − iS − iN))
    area += (ins.W + ins.E) * (ins.S + ins.N);
    for (const v of f.voids) {
      const ix = Math.min(r.x1, v.x1) - Math.max(r.x0, v.x0);
      const iy = Math.min(r.y1, v.y1) - Math.max(r.y0, v.y0);
      if (ix > 0 && iy > 0) area -= ix * iy;
    }
    a += Math.max(0, area);
  }
  return a;
}

export interface DerivationQuality {
  /** every Bad (else WC) touches a shaft of the slot */
  bathAtShaft: boolean;
  /** Bad (else WC) off the slot's shafts, but a shaft of its own fits in its corner (gen/floor addOwnWetShafts gives it,
   *  core ownShaftSeat): tags of the wet rooms with such an own shaft (Nutzer 07.12.2026, freistehender Kern) */
  ownShaft: string[];
  /** rooms that need a shaft contact and have none (the Bad – from 4 Zi Bad or WC –, a windowless Küche) (tags) */
  shaftMissing: string[];
  /** a separate Küche (KUECHE) without window frontage on a facade */
  kitchenWindowless: boolean;
  /** … and not at a shaft either (KUECHE.windowlessRequires 'mechVent+shaft') */
  kitchenWindowlessNoShaft: boolean;
  /** rooms below their hard minimum area, measured on the merged room (tag: net m²) */
  belowMinArea: { tag: string; netM2: number; minM2: number }[];
  /** net area per room tag (m², union-aware) */
  netM2: Record<string, number>;
  ok: boolean;
  reasons_de: string[];
}

/** Quality check of one derivation on its room geometry (see module header). Pure and deterministic. */
export function derivationQuality(d: UnitDerivation, ctx: SlotContext, P: ProfileView, options?: ProjectOptions): DerivationQuality {
  const f = frameOf(ctx, 'canon');
  const params = unitParams(P, options);
  const shafts = f.shafts;
  const atShaft = (rs: readonly Rect[]) => rs.some((q) => shafts.some((sh) => touches(q, sh)));
  const reasons: string[] = [];
  const netM2: Record<string, number> = {};
  const below: DerivationQuality['belowMinArea'] = [];
  const shaftMissing: string[] = [];
  let kitchenWindowless = false;
  let kitchenWindowlessNoShaft = false;
  const baths = d.rooms.filter((r) => r.type === 'BAD');
  const wcs = d.rooms.filter((r) => r.type === 'WC');
  const bathAtShaft = shafts.length > 0 && (baths.length ? baths : wcs).some((r) => atShaft(r.rects));
  // as the zone search (D5, Phase C): the bath at a shaft; from 4 Zi the second wet room (WC) at the shaft is
  // acceptable (the floor's wet-led shaft plan gives the bath its own shaft)
  const wetAtShared = shafts.length === 0 || bathAtShaft || (ctx.rooms >= 4 && wcs.some((r) => atShaft(r.rects)));
  // Nutzer 03.11. / 07.12.2026: a Bad off the slot's shafts gets a shaft of its own in the floor (gen/floor
  // addOwnWetShafts, stacked over the storeys) – derivable when that own shaft fits (freestanding core in the middle)
  const ownShaft: string[] = [];
  if (!wetAtShared) {
    const facade = (q: Rect) => (side: 'W' | 'E' | 'S' | 'N') => f.facades.some((l) => l.side === side && contactLen(q, l) > 0);
    const linked = (tag: string) => new Set(d.intents.filter((it) => (it.kind === 'door' || it.kind === 'open') && (it.a === tag || it.b === tag)).map((it) => (it.a === tag ? it.b : it.a)));
    const r = (baths.length ? baths : wcs)[0];
    if (r && r.rects.length === 1) {
      const nb = linked(r.tag);
      const avoid = d.rooms.filter((x) => nb.has(x.tag)).flatMap((x) => x.rects);
      if (ownShaftSeat(r.rects[0]!, r.type === 'BAD' ? 'BAD' : 'WC', facade(r.rects[0]!), avoid, f.voids)) ownShaft.push(r.tag);
    }
  }
  const wetOk = wetAtShared || ownShaft.length > 0;
  if (!wetOk && (baths.length || wcs.length)) {
    const r = baths[0] ?? wcs[0]!;
    shaftMissing.push(r.tag);
    reasons.push(`${r.type === 'BAD' ? 'Bad' : 'WC'} nicht am Schacht`);
  }
  for (const r of d.rooms) {
    const spec = P.room(r.type);
    const net = roomNetArea(r.rects, f, params);
    netM2[r.tag] = Math.round(net / 1e4) / 100;
    // hard minimum as rules/checks B2-MINAREA: toleranceArea (standard mode) or the minimum area of the mode
    const min = P.mode === 'standard' && spec.toleranceArea !== undefined ? spec.toleranceArea : spec.effMinArea;
    if (!r.tag.includes('+') && net / 1e6 < min - 0.005) {
      below.push({ tag: r.tag, netM2: Math.round(net / 1e4) / 100, minM2: min });
      reasons.push(`${r.type === 'BAD' ? 'Bad' : r.tag}: ${(net / 1e6).toFixed(2).replace('.', ',')} m² netto < Mindestfläche ${String(min).replace('.', ',')} m²`);
    }
    if (r.type === 'KUECHE') {
      const fac = r.rects.reduce((s, q) => s + facadeContact(q, f, false), 0);
      if (fac < windowNeed(params, net)) {
        kitchenWindowless = true;
        if (!atShaft(r.rects)) {
          kitchenWindowlessNoShaft = true;
          shaftMissing.push(r.tag);
          reasons.push('Küche ohne Fenster und nicht am Schacht (KUECHE.windowlessRequires: Lüftung über Schacht)');
        }
      }
    }
  }
  return { bathAtShaft, ownShaft, shaftMissing, kitchenWindowless, kitchenWindowlessNoShaft, belowMinArea: below, netM2, ok: reasons.length === 0, reasons_de: reasons };
}

export interface DerivabilityCell {
  benchId: string;
  variant: BenchVariant;
  shaft: BenchShaft;
  notch: BenchNotch | null;
  W: number;
  D: number;
  applicable: boolean;
  derived: boolean;
  /** cost of the best derivation (lower = better), null if none */
  cost: number | null;
  /** all door / shaft intents realisable on the best derivation (independent re-check) */
  intentsOk: boolean | null;
  reasons_de: string[];
  /** the engine produced a derivation, but none passed derivationQuality (Fixer round 1) */
  rejectedByQuality: boolean;
  /** quality of the chosen derivation (or of the engine's best one when none passed) */
  quality: Pick<DerivationQuality, 'bathAtShaft' | 'kitchenWindowless' | 'kitchenWindowlessNoShaft' | 'shaftMissing'> | null;
}

export interface DerivabilityResult {
  patternId: string;
  unitType: UnitTypeKey;
  contexts: number;
  applicable: number;
  derived: number;
  /** derived / applicable (0 if none applicable) */
  share: number;
  /** cells where the engine derived but derivationQuality rejected every derivation */
  rejectedByQuality: number;
  /** §1.2.2 Stufe 2: derives in ≥ DERIVABLE_SHARE_MIN of the applicable contexts */
  passes: boolean;
  byVariant: Partial<Record<BenchVariant, { applicable: number; derived: number }>>;
  cells: DerivabilityCell[];
}

/** Runs the bench of a pattern (all contexts of its Zi and slot kinds). Deterministic. */
export function derivability(p: UnitPattern, cert: LibraryCertification, P: ProfileView, budget: GenBudget = BUDGETS.normal, options?: ProjectOptions, variants?: readonly BenchVariant[]): DerivabilityResult {
  const unitType = p.contract.template;
  const cells: DerivabilityCell[] = [];
  const byVariant: DerivabilityResult['byVariant'] = {};
  for (const v of variants ?? benchVariantsOf(p)) {
    for (const bc of benchMatrix(unitType, v)) {
      const ctx = forPattern(bc, p);
      const run = derivePatternOnly(ctx, p, cert, P, budget, options);
      // Fixer round 1: the first derivation (by cost) that passes the quality check on its room geometry
      const qs = run.derivations.map((x) => derivationQuality(x, ctx, P, options));
      const idx = qs.findIndex((q) => q.ok);
      const best = idx >= 0 ? run.derivations[idx] : undefined;
      const q = idx >= 0 ? qs[idx]! : qs[0] ?? null;
      const intentsOk = best ? evalIntents(best.rooms, best.intents, frameOf(ctx, 'canon'), unitParams(P, options)).ok : null;
      const rejectedByQuality = run.derivations.length > 0 && !best;
      cells.push({
        benchId: bc.id, variant: v, shaft: bc.shaft, notch: bc.notch, W: bc.W, D: bc.D, applicable: run.applicable, derived: !!best,
        cost: best ? Math.round(best.cost * 1000) / 1000 : null, intentsOk,
        reasons_de: rejectedByQuality ? [...new Set(qs.flatMap((x) => x.reasons_de))].slice(0, 3).map((x) => `Qualität: ${x}`) : run.reasons_de,
        rejectedByQuality,
        quality: q ? { bathAtShaft: q.bathAtShaft, kitchenWindowless: q.kitchenWindowless, kitchenWindowlessNoShaft: q.kitchenWindowlessNoShaft, shaftMissing: q.shaftMissing } : null,
      });
      const agg = (byVariant[v] ??= { applicable: 0, derived: 0 });
      if (run.applicable) agg.applicable++;
      if (best) agg.derived++;
    }
  }
  const applicable = cells.filter((c) => c.applicable).length;
  const derived = cells.filter((c) => c.derived).length;
  const share = applicable ? derived / applicable : 0;
  const rejectedByQuality = cells.filter((c) => c.rejectedByQuality).length;
  return { patternId: p.id, unitType, contexts: cells.length, applicable, derived, share, rejectedByQuality, passes: derived > 0 && share >= DERIVABLE_SHARE_MIN, byVariant, cells };
}

// ---------------------------------------------------------------------------------------------------------------------
// coverage per certified template instance
// ---------------------------------------------------------------------------------------------------------------------

export type CoverageSource = 'hand' | 'mined' | 'GENERIC';

export interface InstanceCoverage {
  unitType: UnitTypeKey;
  instanceId: string;
  mergePattern: string;
  handPatternIds: string[];
  /** data patterns binding to the instance, with their status */
  minedPatternIds: { id: string; status: 'kandidat' | 'freigegeben' }[];
  /** 'hand' if a hand pattern realises it, else 'mined' if a data pattern does, else only the GENERIC/zone fallback */
  source: CoverageSource;
}

/** Coverage report: for every certified instance which patterns of `lib` realise it (graph.certifyLibrary bindings). */
export function coverageReport(cert: LibraryCertification, lib: readonly UnitPattern[]): InstanceCoverage[] {
  const byId = new Map(lib.map((p) => [p.id, p]));
  const out: InstanceCoverage[] = [];
  for (const t of UNIT_TYPE_KEYS) {
    for (const inst of cert.instancesByType[t] ?? []) {
      const ids = cert.bindings.filter((b) => b.ok && b.instanceId === inst.id && byId.has(b.patternId)).map((b) => b.patternId).sort();
      const hand = ids.filter((id) => !byId.get(id)?.mining);
      const mined = ids.filter((id) => byId.get(id)?.mining).map((id) => ({ id, status: byId.get(id)?.mining?.status ?? 'kandidat' }));
      out.push({ unitType: t, instanceId: inst.id, mergePattern: inst.mergePattern, handPatternIds: hand, minedPatternIds: mined, source: hand.length ? 'hand' : mined.length ? 'mined' : 'GENERIC' });
    }
  }
  return out;
}
