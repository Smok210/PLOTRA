/**
 * zod schemas for research/rules.json and research/state-profiles.json (module-contracts §4.4, loader.ts).
 *
 * The schemas validate exactly the parts the generator relies on and keep everything else (loose objects),
 * so new research fields never break the loader. Defaults normalise gaps of the raw data (e.g. SCHACHT has no
 * `maxAspect`/`habitable` in rules.json) so that the parsed value satisfies `RulesJson` from `@/model`.
 */
import { z } from 'zod';

const num = z.number().finite();
const pair = z.tuple([num, num]);
const triple = z.tuple([num, num, num]);

export const ROOM_TYPE_IDS = [
  'WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER',
  'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL', 'FREISITZ', 'SCHACHT',
] as const;

export const UNIT_NODE_TYPE_IDS = [...ROOM_TYPE_IDS, 'EXT'] as const;

const unitNodeTypeEnum = z.enum(UNIT_NODE_TYPE_IDS);
const zoneEnum = z.enum(['day', 'night', 'circulation', 'service', 'outdoor', 'core']);

/** FREISITZ has no minWidth in rules.json: its minDepth is the governing width (default 0). */
function withMinWidth(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  return o['minWidth'] === undefined ? { ...o, minWidth: typeof o['minDepth'] === 'number' ? o['minDepth'] : 0 } : o;
}

const roomSpecObject = z.looseObject({
  minArea: num,
  minAreaBF: num.optional(),
  toleranceArea: num.optional(),
  softMinAreaByRooms: z.record(z.string(), num).optional(),
  minWidth: num,
  minWidthBF: num.optional(),
  minWidthTwoRow: num.optional(),
  targetWidth: num.optional(),
  /** RFC 011 (D3): quality target width (score/info only), e.g. BAD 1.70 */
  qualityMinWidth: num.optional(),
  /** RFC 011 (D3): HARD upper net area, e.g. WC 3.8 */
  maxArea: num.positive().optional(),
  /** soft aspect limit (B2-ASPECT warning); maxAspectHard = hard limit (AP-4) */
  maxAspect: num.nullable().default(null),
  maxAspectHard: num.nullable().optional(),
  /** RFC 011 (D1): label variants of the type, e.g. ABSTELL → ['HWR'] */
  variants: z.array(z.enum(['HWR'])).optional(),
  needsDaylight: z.union([z.boolean(), z.literal('preferred')]).default(false),
  zone: zoneEnum,
  needsShaft: z.boolean().default(false),
  habitable: z.boolean().default(false),
  freeRectAtEntrance: pair.optional(),
  maxUnlitLength: num.optional(),
  minDepth: num.optional(),
  targetDepth: num.optional(),
  targetArea: num.optional(),
  woflvFactor: num.optional(),
  persons: num.optional(),
  status: z.enum(['fact', 'inference']).optional(),
  refs: z.array(z.string()).optional(),
});

export const roomSpecSchema = z.preprocess(withMinWidth, roomSpecObject);

const templateNodeSchema = z.looseObject({
  id: z.string().min(1),
  type: unitNodeTypeEnum,
  optional: z.union([z.boolean(), z.literal('niche')]).optional(),
  mayMergeWith: z.string().optional(),
  inside: z.string().optional(),
  ensuiteOf: z.string().optional(),
  minArea: num.optional(),
  note: z.string().optional(),
});

const templateEdgeSchema = z.looseObject({
  a: z.string().min(1),
  b: z.string().min(1),
  kind: z.string().min(1),
  required: z.boolean(),
  alternativeTo: z.string().optional(),
  softRing: z.string().optional(),
});

const depthMapSchema = z.partialRecord(unitNodeTypeEnum, num);

/** RFC 013: template variant (patch on the base template; graph/variants.ts applies and checks it against the template). */
const templateVariantSchema = z.looseObject({
  label_de: z.string().min(1),
  status: z.enum(['vorlage', 'sonderloesung']),
  deviations_de: z.array(z.string().min(1)),
  note_de: z.string().optional(),
  evidence: z.looseObject({
    source: z.string().min(1),
    n: z.number().int().nonnegative(),
    nTotal: z.number().int().positive(),
    share: num.min(0).max(1),
    basis_de: z.string().min(1),
  }).optional(),
  patch: z.strictObject({
    removeEdges: z.array(z.strictObject({ a: z.string().min(1), b: z.string().min(1) })).optional(),
    removeNodes: z.array(z.string().min(1)).optional(),
    addNodes: z.array(templateNodeSchema).optional(),
    addEdges: z.array(templateEdgeSchema).optional(),
    maxDepth: num.optional(),
    maxDepthByType: depthMapSchema.optional(),
    minDepthByType: depthMapSchema.optional(),
    /** RFC 014 (U3): Wohnflur – C-H3 admits one day room on the path to bedrooms */
    wohnflur: z.boolean().optional(),
  }),
  /** RFC 014: user/office decision admitting the variant independent of the 15 % threshold */
  decision_de: z.string().min(1).optional(),
}).refine((v) => (v.status === 'vorlage') === (v.deviations_de.length === 0), {
  message: "Vorlagenvariante: 'sonderloesung' braucht Abweichungen (deviations_de), 'vorlage' hat keine",
});

const unitTemplateSchema = z.looseObject({
  persons: num,
  area: triple,
  rooms: z.array(z.string()),
  accessGraph: z.looseObject({
    nodes: z.array(templateNodeSchema).min(1),
    edges: z.array(templateEdgeSchema),
    forbidden: z.array(z.tuple([unitNodeTypeEnum, unitNodeTypeEnum])),
    maxDepth: num,
    maxDepthByType: depthMapSchema,
    minDepthByType: depthMapSchema.optional(),
    softRings: z.object({ day: num, night: num }).optional(),
    wohnflur: z.boolean().optional(),
  }),
  variants: z.record(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Varianten-Id in kebab-case'), templateVariantSchema).optional(),
});

const scoreTermIdEnum = z.enum(['s_eff', 's_circ', 's_light', 's_sun', 's_furn', 's_aspect', 's_acoustic', 's_ar_module', 's_shaft', 's_graph', 's_walls', 's_orient', 's_size', 's_storage', 's_circ_waste', 's_novelty']);

const modeRecord = z.object({ standard: num, BF: num, R: num });

/** rules.json `storage` (RFC 011, D1) – typed view StorageRules. */
export const storageRulesSchema = z.looseObject({
  minInUnitM2: num.nonnegative(),
  countFactors: z.looseObject({ ABSTELL: num.nonnegative(), HWR: num.nonnegative(), niche: num.nonnegative(), cellar: num.nonnegative() }),
  niche: z.looseObject({ minDepth: num.positive(), minWidth: num.positive(), maxDepth: num.positive(), where: z.array(z.enum(ROOM_TYPE_IDS)), keepPathWidth: num.nonnegative() }),
  hwr: z.looseObject({
    minArea: num.positive(),
    minWidth: num.positive(),
    capM2: num.positive(),
    appliance: pair,
    appliances: z.number().int().positive(),
    clearDepth: modeRecord,
    shaftMaxDist: num.nonnegative(),
  }),
  roomCapM2: num.positive(),
  roomTargetMinM2: num.positive().optional(),
  roomTargetM2: num.positive().optional(),
  warnBelowShare: num.min(0).max(1),
});

const kitchenModeEntry = z.looseObject({ label_de: z.string(), kitchenEdge: z.string(), mergeAllowed: z.boolean(), requiresSeparableBay: z.boolean().optional() });

/** rules.json `kitchenModes` (RFC 011, D4) – typed view KitchenRules. */
export const kitchenRulesSchema = z.looseObject({
  modes: z.object({ auto: kitchenModeEntry, wohnkueche: kitchenModeEntry, geschlossen: kitchenModeEntry }).loose(),
  bay: z.looseObject({
    minOpening: num.positive(),
    maxOpening: num.positive(),
    minArea: num.positive(),
    ownWindow: z.enum(['required', 'preferred']),
    runInBay: z.boolean(),
  }).refine((b) => b.maxOpening >= b.minOpening, { message: 'kitchenModes.bay: maxOpening < minOpening' }),
  closed: z.looseObject({ needsDaylight: z.boolean(), minArea: num.positive(), doorTo: z.array(z.enum(['DIELE', 'FLUR', 'ESSEN', 'WOHNEN'])) }),
  kochnischeFromRoomsBelow: num,
});

export const rulesJsonSchema = z.looseObject({
  meta: z.looseObject({
    version: z.string(),
    date: z.string(),
    modes: z.array(z.enum(['standard', 'BF', 'R'])),
    fundingProfiles: z.array(z.enum(['SN', 'BY', 'BE2026', 'WIEN', 'CH', 'free'])),
  }),
  roomTypes: z.object(Object.fromEntries(ROOM_TYPE_IDS.map((t) => [t, roomSpecSchema])) as Record<(typeof ROOM_TYPE_IDS)[number], typeof roomSpecSchema>).loose(),
  dimensions: z.looseObject({
    doorClearWidth: z.looseObject({ entrance: num, interior: num, interiorR: num, clearHeight: num }),
    shaftMaxDist: z.looseObject({ WC: num, sink: num }),
    bed: z.looseObject({ double: pair, doubleMin: pair, single: pair }),
    wbsAreaModule14: z.array(pair),
    diningRectByRooms: z.record(z.string(), pair),
    furnitureClearance: z.record(z.string(), z.unknown()),
    gridModule: pair,
  }),
  unitSizes: z.looseObject({
    defaultTarget: z.record(z.string(), triple),
    personsByRooms: z.record(z.string(), num),
    caps: z.record(z.string(), z.unknown()),
    bandTolerance: num,
    areaPerPersonFlag: num,
  }),
  unitTemplates: z.object({
    '1Zi': unitTemplateSchema,
    '2Zi': unitTemplateSchema,
    '3Zi': unitTemplateSchema,
    '4Zi': unitTemplateSchema,
    '5Zi': unitTemplateSchema,
  }).loose(),
  graphRules: z.looseObject({
    hard: z.array(z.looseObject({ id: z.string(), check: z.string(), status: z.string() })),
    soft: z.array(z.looseObject({ id: z.string(), metric: z.string(), pass: num.optional(), full: num.optional() })),
    spaceSyntax: z.record(z.string(), z.unknown()),
  }),
  typologies: z.looseObject({
    depthBands: z.array(z.looseObject({ min: num.optional(), max: num.optional(), types: z.array(z.string()).optional() })),
    daylightDepthFactor: num,
  }),
  scoring: z.looseObject({
    formula: z.string(),
    terms: z.array(z.looseObject({ id: scoreTermIdEnum, ref: z.string(), formula: z.string(), weight: num })),
    presets: z.record(z.string(), z.unknown()),
  }),
  orientation: z.looseObject({
    weights: z.object({ S: num, E: num, W: num, N: num }),
    northSector: pair,
    quietSideTolerance: num,
  }),
  // RFC 011: optional blocks (absent ⇒ profile gap for design.storage / design.kitchen, rules not checkable)
  storage: storageRulesSchema.optional(),
  kitchenModes: kitchenRulesSchema.optional(),
});

export const profileLevelEnum = z.enum(['hard', 'hard_override', 'warning', 'info', 'score']);

/** One parameter of state-profiles.json: {value, ref, url?, verified, level?, note?}. */
export const profileParamSchema = z.looseObject({
  value: z.unknown(),
  ref: z.string(),
  url: z.string().optional(),
  verified: z.boolean(),
  level: profileLevelEnum.optional(),
  note: z.string().optional(),
});

export const profileBlockSchema = z.record(z.string(), profileParamSchema);

/**
 * common + ein Block je Profil. Pflicht sind das Rückfallprofil MBO (Nutzerentscheidung 17.11.2026) und die beiden
 * ausgelieferten Länder SN und BY; jeder weitere Block (künftige Länder) wird wie ein Profilblock geprüft – ein neues
 * Land braucht hier keine Änderung.
 */
export const stateProfilesSchema = z.object({
  common: profileBlockSchema,
  SN: profileBlockSchema,
  BY: profileBlockSchema,
  MBO: profileBlockSchema,
}).catchall(profileBlockSchema);

// ---------------------------------------------------------------------------------------------------------------------
// Data-derived priors (RFC 010 §3 + §8, model.ts §18) – research/derived via scripts/copy-data.mjs → src/data/derived
// Only the fields the app relies on are checked; all further artefact fields pass through (loose objects).
// ---------------------------------------------------------------------------------------------------------------------

/** Licences that may be shipped (datensaetze-integration §2.4); MSD and CC BY-SA never. */
export const SHIPPABLE_LICENCES = ['CC-BY-4.0', 'proprietary-own'] as const;

export const ZI_KEYS = ['1', '2', '3', '4', '5'] as const;

const prob = num.min(0).max(1);
const count = z.number().int().nonnegative();

export const priorQuantilesSchema = z.looseObject({ n: count, p10: num, p25: num, p50: num, p75: num, p90: num })
  .refine((q) => q.p10 <= q.p25 && q.p25 <= q.p50 && q.p50 <= q.p75 && q.p75 <= q.p90, { message: 'Quantile nicht monoton' });

export const priorSharesSchema = z.looseObject({ n: count, sites: count, shares: z.record(z.string(), prob), otherOf: z.array(z.string()).optional() });

const pipelineSchema = z.looseObject({
  version: z.string(),
  configSha256: z.string(),
  mappingVersion: num,
  filtersVersion: num,
  priorsVersion: num.optional(),
  inputsSha256: z.record(z.string(), z.string()),
});

/**
 * Header of every shipped artefact incl. the licence gate (§2.4): shippable, licence ∈ allowlist, source ≠ MSD,
 * no TDM intermediate, non-empty attribution (CC BY 4.0 §3(a)). The same gate runs in scripts/copy-data.mjs.
 */
function headerShape<S extends readonly [string, ...string[]]>(schemaIds: S) {
  return {
    schema: z.enum(schemaIds),
    source: z.enum(['SDv3', 'MSD', 'own']),
    licence: z.enum(['CC-BY-4.0', 'CC-BY-SA-4.0', 'proprietary-own']),
    shippable: z.boolean(),
    tdmIntermediate: z.boolean(),
    attribution_de: z.string().min(1),
    prelim: z.boolean(),
    prelimReason_de: z.string().optional(),
    population_de: z.string().optional(),
    pipeline: pipelineSchema,
    createdAt: z.string().optional(),
  };
}

type Header = { shippable: boolean; licence: string; source: string; tdmIntermediate: boolean };

/** Licence gate as zod refinement (messages in German, path at the offending field). */
function licenceGate(h: Header, ctx: z.RefinementCtx): void {
  if (!h.shippable) ctx.addIssue({ code: 'custom', path: ['shippable'], message: 'Artefakt ist nicht auslieferbar (shippable = false)' });
  if (!(SHIPPABLE_LICENCES as readonly string[]).includes(h.licence)) ctx.addIssue({ code: 'custom', path: ['licence'], message: `Lizenz ${h.licence} darf nicht ausgeliefert werden` });
  if (h.source === 'MSD') ctx.addIssue({ code: 'custom', path: ['source'], message: 'MSD-Ableitungen dürfen nicht ausgeliefert werden' });
  if (h.tdmIntermediate) ctx.addIssue({ code: 'custom', path: ['tdmIntermediate'], message: 'TDM-Zwischenstand (§ 44b UrhG) darf nicht ausgeliefert werden' });
}

const roomPriorSchema = z.looseObject({
  n: count,
  sites: count,
  presence: prob,
  countMean: num.nonnegative(),
  areaM2: priorQuantilesSchema,
  areaM2Dwelling: priorQuantilesSchema.optional(),
  share: priorQuantilesSchema.nullable(),
  widthM: priorQuantilesSchema,
  widthEstimator: z.enum(['inner-buffer', 'mrr-short']),
  aspect: priorQuantilesSchema,
  basis_de: z.string(),
});

/** nightRooms.<zi>.main/other: subset of RoomPrior (no share/countMean in the artefact). */
const nightRoomSchema = z.looseObject({ n: count, sites: count, areaM2: priorQuantilesSchema, widthM: priorQuantilesSchema.optional(), aspect: priorQuantilesSchema.optional() });

const ziRecord = <T extends z.ZodType>(v: T) => z.partialRecord(z.enum(ZI_KEYS), v);
const roomTypeEnum = z.enum(ROOM_TYPE_IDS);

const unitPriorSchema = z.looseObject({
  n: count,
  sites: count,
  netM2: priorQuantilesSchema,
  freisitzM2: priorQuantilesSchema,
  freisitzPresence: prob,
  circShare: priorQuantilesSchema,
  wetCount: priorSharesSchema,
  bathCount: priorSharesSchema.optional(),
  kitchenLiving: priorSharesSchema,
  storageShare: prob,
});

const wetShaftPriorSchema = z.looseObject({
  basis: z.enum(['sanitary-feature→shaft', 'room-polygon→shaft']),
  shaftMinAreaM2: num.nonnegative(),
  n: count,
  distM: priorQuantilesSchema,
  atShaftShare: prob,
  atShaftShareGivenShaft: prob.optional(),
  atShaftThresholdM: num.nonnegative(),
  baseRateShare: prob,
  baseRateShareGivenShaft: prob.optional(),
});

const zonePriorSchema = z.looseObject({
  n: count,
  sites: count,
  orders: z.array(z.looseObject({ key: z.string(), share: prob, n: count, sites: count })),
  bandDepthM: z.object({ DAY: priorQuantilesSchema, MID: priorQuantilesSchema, NIGHT: priorQuantilesSchema }).loose(),
});

const p50p90 = z.looseObject({ p50: num.positive(), p90: num.positive() });

const deCorrectionSchema = z.looseObject({
  method: z.literal('two-step/individual-fixed'),
  individualTypes: z.array(roomTypeEnum).min(1),
  remainderTypes: z.array(z.string()),
  remainderGroups: z.record(z.string(), z.array(roomTypeEnum)).optional(),
  remainderWeights: ziRecord(z.record(z.string(), prob)),
  remainderShareP50: ziRecord(z.record(z.string(), prob)),
  remainderAreaM2: ziRecord(z.record(z.string(), p50p90)).optional(),
  individualAreaM2: ziRecord(z.record(z.string(), p50p90)).optional(),
  programmeSubset_de: z.string(),
  unitFactorInfo: ziRecord(num),
  freisitzWoflvFactor: num.min(0).max(1).optional(),
  capFactorMin: num.min(1).optional(),
  formula_de: z.string().optional(),
});

/** research/derived/priors.json (bkgh-priors/1|2) with the licence gate. */
export const priorsFileSchema = z.looseObject({
  ...headerShape(['bkgh-priors/1', 'bkgh-priors/2']),
  rooms: z.partialRecord(roomTypeEnum, ziRecord(roomPriorSchema)),
  nightRooms: z.looseObject(Object.fromEntries(ZI_KEYS.map((k) => [k, z.looseObject({ main: nightRoomSchema.optional(), other: nightRoomSchema.optional() }).optional()]))).optional(),
  units: ziRecord(unitPriorSchema),
  wet: z.looseObject({ BAD: wetShaftPriorSchema.optional(), WC: wetShaftPriorSchema.optional(), KUECHE: wetShaftPriorSchema.optional() }),
  zones: z.partialRecord(z.enum(['dual', 'single', 'corner', 'head', 'L', 'point']), zonePriorSchema),
  slots: z.record(z.string(), z.unknown()).optional(),
  deCorrection: deCorrectionSchema,
  bathQuality170Share: prob,
}).superRefine(licenceGate);

const unitNodeEnum = z.enum(UNIT_NODE_TYPE_IDS);

const accessPatternSchema = z.looseObject({
  wlHash: z.string().min(1),
  canonical: z.looseObject({
    nodes: z.array(z.looseObject({ id: z.string(), type: unitNodeEnum, members: z.array(z.string()).optional() })),
    edges: z.array(z.looseObject({ a: z.string(), b: z.string(), kind: z.enum(['door', 'open', 'entrance']) })),
  }),
  share: prob,
  n: count,
  sites: count,
  dePassShare: prob,
  graphPassShare: prob.optional(),
});

const accessEdgeSchema = z.looseObject({
  a: unitNodeEnum,
  b: unitNodeEnum,
  zi: z.number().int().min(1).max(5),
  n: count,
  sites: count,
  pDoor: prob.nullable(),
  pOpen: prob.nullable(),
  pNone: prob.nullable(),
  pOther: prob.optional(),
  otherOf: z.array(z.string()).optional(),
});

/** research/derived/access-priors.json (bkgh-access-priors/1|2) with the licence gate. */
export const accessPriorsFileSchema = z.looseObject({
  ...headerShape(['bkgh-access-priors/1', 'bkgh-access-priors/2']),
  patterns: ziRecord(z.array(accessPatternSchema)),
  edges: z.array(accessEdgeSchema),
  unitPassRates: ziRecord(z.record(z.string(), prob)),
}).superRefine(licenceGate);
