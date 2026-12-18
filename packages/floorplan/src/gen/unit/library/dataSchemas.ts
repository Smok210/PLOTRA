/**
 * zod schemas of the data-mined pattern files (RFC 012, AP-8, datensaetze-integration §1.2.2–§1.2.4):
 *  - src/data/derived/pattern-candidates.json  ('bkgh-pattern-candidates/1', datapipeline `cli.py mine`, CC BY 4.0)
 *  - src/data/patterns-accepted.json            ('bkgh-patterns-accepted/1', office decisions, proprietary-own)
 *
 * The pattern AND the candidate envelope are validated STRICTLY (unknown fields fail: anything else could carry plan
 * data, Fixer 1). On top of zod, `guardrailViolations()` enforces the binding guardrails P1/P3 at load time: n ≥ 10
 * distinct units from ≥ 3 sites (no site > 40 %), contract from ≥ 10 bound units from ≥ 3 sites, no coordinates /
 * rectangles / WKT / plan, site or unit ids anywhere in a candidate, never MSD. scripts/copy-data.mjs checks the same
 * at packaging time (licence gate).
 */
import { z } from 'zod';
import { hash64Hex } from '@/core';
import type { BoxSide, Mode, PatternFamily, PatternReviewDecision, RoomType, SlotKind, Typology, UnitTypeKey } from '@/model';

/** exhaustive key lists (a missing / extra union member is a compile error) */
const ROOM_TYPES: Record<RoomType, true> = {
  WOHNEN: true, WOHNKUECHE: true, ESSEN: true, KUECHE: true, KOCHNISCHE: true, SCHLAFEN: true, ZIMMER: true, SCHALTZIMMER: true,
  DIELE: true, FLUR: true, BAD: true, WC: true, ABSTELL: true, FREISITZ: true, SCHACHT: true,
};
const UNIT_TYPES: Record<UnitTypeKey, true> = { '1Zi': true, '2Zi': true, '3Zi': true, '4Zi': true, '5Zi': true };
const TYPOLOGIES: Record<Typology, true> = {
  Einspaenner: true, Zweispaenner: true, Dreispaenner: true, Vierspaenner: true, Punkthaus: true, Laubengang: true, Mittelgang: true,
};
const SLOT_KINDS: Record<SlotKind, true> = { dual: true, single: true, corner: true, head: true, L: true, point: true };
const MODES: Record<Mode, true> = { standard: true, BF: true, R: true };
const FAMILIES: Record<PatternFamily, true> = {
  DIELE_MITTELZONE: true, DURCHWOHNEN: true, NACHTFLUR: true, RING: true, KOPF: true, LAUBENGANG: true, EINSEITIG: true, PUNKT_ECK: true, GENERIC: true, STAFFEL_ECKE: true,
};
const SIDES: Record<BoxSide, true> = { S: true, N: true, W: true, E: true };
const DECISIONS: Record<PatternReviewDecision, true> = { freigegeben: true, abgelehnt: true, zurueckgestellt: true };

const keysOf = <T extends string>(r: Record<T, true>) => Object.keys(r) as [T, ...T[]];

const num = z.number().finite();
const sym = z.string().min(1).max(64);

const sizeSpec = z.strictObject({
  min: num.nonnegative().optional(),
  pref: num.nonnegative().optional(),
  max: num.nonnegative().optional(),
  grow: num.nonnegative().optional(),
  shrink: num.nonnegative().optional(),
  rest: z.boolean().optional(),
  snap: z.enum(['grid', 'axis']).optional(),
});

const rhs = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('split'), axis: z.enum(['along', 'across']), order: z.enum(['fixed', 'mirrorable']), children: z.array(z.strictObject({ sym, size: sizeSpec })).min(1) }),
  z.strictObject({
    kind: z.literal('anchor'),
    to: z.enum(['entry', 'shaft', 'core', 'facadeDay', 'facadeNight', 'party']),
    sym,
    w: sizeSpec,
    h: sizeSpec,
    rest: z.array(sym).min(1).max(2),
  }),
  z.strictObject({ kind: z.literal('choice'), alts: z.array(z.strictObject({ sym, prior: num })).min(1) }),
  z.strictObject({ kind: z.literal('room'), type: z.enum(keysOf(ROOM_TYPES)), tag: z.string().min(1).max(32) }),
  z.strictObject({ kind: z.literal('void') }),
]);

const gRule = z.strictObject({
  id: z.string().min(1),
  lhs: sym,
  guard: z.string().optional(),
  rhs,
  cost: num.optional(),
  refs: z.array(z.string()),
  why_de: z.string(),
});

const doorIntent = z.strictObject({
  a: z.string().min(1),
  b: z.string().min(1),
  kind: z.enum(['door', 'open', 'entrance', 'adjShaft']),
  pos: z.enum(['nahEingang', 'fernEingang', 'mitte']).optional(),
  width: z.literal('schmal').optional(),
});
const patternFurniture = z.strictObject({ tag: z.string().min(1).max(32), kind: z.enum(['dining', 'sofa', 'bed', 'kitchenRun', 'garderobe', 'washingMachine']), near: z.string().min(1).max(32) });

/** UnitPattern (model.ts §8) as plain data; `mining` is set by the app (data.ts), never read from the file. */
export const unitPatternSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,63}$/),
  label_de: z.string().min(10),
  family: z.enum(keysOf(FAMILIES)),
  unitTypes: z.array(z.enum(keysOf(UNIT_TYPES))).min(1),
  typologies: z.array(z.enum(keysOf(TYPOLOGIES))),
  slotKinds: z.array(z.enum(keysOf(SLOT_KINDS))),
  modes: z.array(z.enum(keysOf(MODES))),
  requires: z.string(),
  axiom: sym,
  rules: z.array(gRule).min(1),
  contract: z.strictObject({
    template: z.enum(keysOf(UNIT_TYPES)),
    intents: z.array(doorIntent).min(1),
    tags: z.array(z.strictObject({ tag: z.string().min(1), type: z.enum(keysOf(ROOM_TYPES)) })).min(1),
  }),
  prior: num,
  refs: z.array(z.string()),
  source_de: z.string().min(1),
  furniture: z.array(patternFurniture).max(24).optional(),
});

const quantiles = z.strictObject({ p10: num, p20: num, p50: num, p80: num, p90: num });
const shareMap = z.record(z.string().max(32), num);

/** One mined candidate (bkgh-pattern-candidates/1). Strict allowlist (Fixer 1): unknown fields are errors. */
export const patternCandidateSchema = z.strictObject({
  id: z.string(),
  clusterId: z.string().min(1),
  level: z.string().min(1),
  priorityClass: z.string().optional(),
  classes: z.array(z.string().max(32)).optional(),
  /** effective units (distinct, site share capped) */
  n: z.number().int().min(10),
  /** distinct units before the site cap (identical units of one site count once) */
  nDistinct: z.number().int().min(10),
  sites: z.number().int().min(3),
  /** largest share of one site among the effective units */
  maxSiteShare: num.min(0).max(1),
  shareOfZi: num.optional(),
  entrySide: z.enum(keysOf(SIDES)).optional(),
  facadeConfig: z.string().optional(),
  slicing: z.string().optional(),
  wlHash: z.string().optional(),
  binding: z.strictObject({
    contractFrom: z.enum(['exact', 'nearest']),
    instanceId: z.string().min(1),
    template: z.enum(keysOf(UNIT_TYPES)),
    profile: z.string().optional(),
    membersBoundShare: num.optional(),
    /** units bound to the contract instance (P1 for the topology: ≥ 10 from ≥ 3 sites) */
    boundN: z.number().int().min(0),
    boundSites: z.number().int().min(0),
  }),
  appCheck: z.strictObject({
    ok: z.boolean(),
    guardError: z.string().nullable().optional(),
    patternErrors: z.array(z.string()).optional(),
    bindings: z.record(z.string(), z.strictObject({ ok: z.boolean(), instanceId: z.string().optional(), mismatch_de: z.string().nullable().optional() })).optional(),
  }),
  stats: z.strictObject({
    widthM: quantiles.nullable().optional(),
    depthM: quantiles.nullable().optional(),
    netAreaM2: quantiles.nullable().optional(),
    typology: z.strictObject({ n: z.number().int(), sites: z.number().int(), shares: shareMap }).nullable().optional(),
    wetAtShaftShare: shareMap.optional(),
    notchShare: num.optional(),
    slotKindShares: shareMap.optional(),
    kitchenOpenShare: num.optional(),
    bedroomFreisitzDoorShare: num.optional(),
    normalisationShare: shareMap.optional(),
    contractLevelRuleShare: shareMap.optional(),
    graphPassShareBY: num.optional(),
    geometrySourceShare: shareMap.optional(),
  }),
  pattern: unitPatternSchema,
});

const SHIPPABLE = z.enum(['CC-BY-4.0', 'proprietary-own']);

/** Top-level keys of bkgh-pattern-candidates/1 (Fixer 2: strict – an extra top-level key such as `layouts` could carry
 *  single-plan rectangles or ids into the bundle). scripts/copy-data.mjs CANDIDATES_TOP_KEYS holds the same list. */
export const CANDIDATES_TOP_KEYS = ['attribution_de', 'candidates', 'counts', 'dataSources', 'guardrails_de', 'licence', 'method_de', 'pipeline', 'prelim', 'review', 'schema', 'shippable', 'source', 'tdmIntermediate'] as const;

/** a JSON value without integer quadruples ([x0, y0, x1, y1] rectangles of single plans) and without id-like keys */
const ID_KEY = /^(plan|site|apartment|unit|building|floor|area)(_?ids?)?$/i;
function hasPlanData(v: unknown): boolean {
  if (Array.isArray(v)) return (v.length === 4 && v.every((x) => Number.isInteger(x))) || v.some(hasPlanData);
  if (v !== null && typeof v === 'object') return Object.entries(v).some(([k, x]) => ID_KEY.test(k) || hasPlanData(x));
  return false;
}
const metaBlock = z.unknown().refine((v) => !hasPlanData(v), { message: 'Kopfblock enthält Rechtecke oder Einzelplan-Ids (P1/P3)' });

export const patternCandidatesFileSchema = z.strictObject({
  schema: z.literal('bkgh-pattern-candidates/1'),
  licence: SHIPPABLE,
  source: z.string().refine((s) => !s.split('+').includes('MSD'), { message: 'MSD-Ableitungen werden nie ausgeliefert (§1.2.4)' }),
  shippable: z.literal(true),
  tdmIntermediate: z.literal(false),
  prelim: z.boolean().optional(),
  attribution_de: z.string().min(20),
  dataSources: metaBlock.optional(),
  counts: metaBlock.optional(),
  guardrails_de: metaBlock.optional(),
  method_de: metaBlock.optional(),
  pipeline: metaBlock.optional(),
  review: metaBlock.optional(),
  candidates: z.array(patternCandidateSchema),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT');

export const patternReviewEntrySchema = z
  .strictObject({
    id: z.string().min(1),
    decision: z.enum(keysOf(DECISIONS)),
    reviewer: z.string(),
    date: z.union([isoDate, z.literal('')]),
    note: z.string(),
    /** candidateReviewHash() of the candidate the office reviewed (RFC 012 §7) */
    contentHash: z.string().regex(/^[0-9a-f]{16}$/, 'contentHash: 16 Hex-Zeichen aus dem Prüfbogen'),
  })
  .refine((e) => e.decision !== 'freigegeben' || (e.reviewer.trim().length > 0 && e.date.length > 0), {
    message: 'Freigabe ohne Prüfer/in oder Datum (§1.2.2 Stufe 3: ohne Nachweis keine Freigabe)',
  });

export const patternsAcceptedFileSchema = z.looseObject({
  schema: z.literal('bkgh-patterns-accepted/1'),
  source: z.literal('own'),
  licence: z.literal('proprietary-own'),
  shippable: z.literal(true),
  tdmIntermediate: z.literal(false),
  note_de: z.string().optional(),
  decisions: z.array(patternReviewEntrySchema),
});

export type PatternCandidate = z.infer<typeof patternCandidateSchema>;
export type PatternCandidatesFile = z.infer<typeof patternCandidatesFileSchema>;

/**
 * Content hash of a candidate as the office reviews it (RFC 012 §7, Fixer 1): grammar, sizes, P1 counts and binding.
 * A re-mined grammar with the same id but other sizes/requires/counts gets another hash, so an old approval no longer
 * applies. scripts/copy-data.mjs computes the same value (port of core/hash.ts).
 */
export function candidateReviewHash(c: { id: unknown; n: unknown; nDistinct?: unknown; sites: unknown; maxSiteShare?: unknown; binding: unknown; stats: unknown; pattern: unknown }): string {
  return hash64Hex({ id: c.id, n: c.n, nDistinct: c.nDistinct, sites: c.sites, maxSiteShare: c.maxSiteShare, binding: c.binding, stats: c.stats, pattern: c.pattern });
}

/** Keys that would carry plan geometry or the identity of a single source plan (P1, P3), incl. the pipeline's internal
 *  evidence fields (`_units`, `members`, slicing `trees`/`rect`). */
const FORBIDDEN_KEY = /^(x|y|x0|y0|x1|y1|xy|coords?|coordinates|points?|vertices|polygon|polygons|geometry|geom|wkt|bbox|rects?|trees?|_?units?|_?members?|planids?|plan_ids?|siteids?|site_ids?|unitids?|unit_ids?|apartmentids?|apartment_ids?|floorids?|floor_ids?|areaids?|area_ids?|buildingids?|building_ids?|memberids?)$/i;
/** 32-hex apartment/area ids of SD v3 */
const ID_VALUE = /\b[0-9a-f]{32}\b/i;
/** P1 site cap (mining.yaml clustering.site_share_max) */
export const SITE_SHARE_MAX = 0.4;

/** Guardrail violations of one candidate (empty = ok): P1 aggregation and the forbidden-key / value scan (P1/P3). */
export function guardrailViolations(c: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) {
      // integer quadruples outside the grammar rules look like plan rectangles [x0, y0, x1, y1]
      if (v.length === 4 && v.every((x) => Number.isInteger(x)) && !path.startsWith('$.pattern.rules')) out.push(`${path}: Rechteck-Koordinaten (P1)`);
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
    } else if (v !== null && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (FORBIDDEN_KEY.test(k)) out.push(`${path}.${k}: Feld mit Plangeometrie oder Einzelplan-Id (P1/P3)`);
        walk(x, `${path}.${k}`);
      }
    } else if (typeof v === 'string') {
      if (/\b(POLYGON|MULTIPOLYGON|LINESTRING|POINT)\s*\(/.test(v)) out.push(`${path}: WKT-Geometrie (P1)`);
      if (ID_VALUE.test(v)) out.push(`${path}: Einzelplan-Id (P3)`);
    }
  };
  walk(c, '$');
  if (c !== null && typeof c === 'object') {
    const o = c as { n?: unknown; nDistinct?: unknown; sites?: unknown; maxSiteShare?: unknown; binding?: { boundN?: unknown; boundSites?: unknown } };
    if (typeof o.n === 'number' && o.n < 10) out.push(`n = ${o.n} < 10 (P1)`);
    if (typeof o.sites === 'number' && o.sites < 3) out.push(`sites = ${o.sites} < 3 (P1)`);
    if (typeof o.nDistinct !== 'number' || o.nDistinct < 10) out.push(`verschiedene Wohnungen nDistinct = ${String(o.nDistinct)} < 10 (P1)`);
    if (typeof o.maxSiteShare !== 'number' || o.maxSiteShare > SITE_SHARE_MAX + 1e-6) out.push(`größter Site-Anteil ${String(o.maxSiteShare)} > ${SITE_SHARE_MAX} (P1)`);
    const bn = o.binding?.boundN;
    const bs = o.binding?.boundSites;
    if (typeof bn !== 'number' || typeof bs !== 'number' || bn < 10 || bs < 3) out.push(`Vertrag nicht P1-belegt (gebunden ${String(bn)} aus ${String(bs)} Sites)`);
  }
  return out;
}
