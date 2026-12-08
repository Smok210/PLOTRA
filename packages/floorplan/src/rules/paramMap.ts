/**
 * ParamKey → source mapping (module-contracts §6). Pure data plus small normalising transforms.
 *
 * Layer order (later layers override earlier ones): rules (base) → common → state → funding → (mode) → project.
 * The resolver lives in profile.ts; this file only says WHERE a value comes from.
 *
 * Path syntax
 *  - layer 'common' | 'state': '<profileKey>' (= ProfileParam.value) or '<profileKey>.value.<sub>…' (drill into value).
 *  - layer 'rules': dotted path from the rules.json root, e.g. 'dimensions.doorClearWidth'.
 *  - layer 'funding': '<SN|BY>.<profileKey>.value.<sub>…' (state-profiles block of the FUNDING profile) or
 *    'rules.<path>' (rules.json); '{funding}' is replaced by the funding id. `fundings` restricts the source.
 *  - constant sources carry `value` (and `ref`); they are own assumptions ('ANNAHME BKG-H') unless `ref` says otherwise.
 */
import type { FundingCaps, FundingId, Mode, ParamCategory, ParamKey, StateId } from '@/model';
import type { FundingCapsExt } from '@/core';

export interface ParamSourceSpec {
  layer: 'common' | 'state' | 'rules' | 'funding';
  path: string;                       // z. B. 'rescueWindow' oder 'stairs.value.minFlightWidthMFH_GK3to5' bzw. 'dimensions.doorClearWidth'
  /** funding layer only: the funding profiles this source applies to (default: all) */
  fundings?: readonly FundingId[];
  /** constant value instead of a lookup (own assumption or explicit "no value" = null) */
  value?: unknown;
  /** reference text for constants / rules.json sources (default 'ANNAHME BKG-H' resp. 'Regelwerk <path>') */
  ref?: string;
}

export interface ParamMapping {
  key: ParamKey;
  category: ParamCategory;
  sources: ParamSourceSpec[];         // erste gefundene Quelle je Layer; spätere Layer überschreiben frühere
  allowsBaseFallback: boolean;
  transform?: (raw: unknown, ctx: { state: StateId; funding: FundingId; mode: Mode }) => unknown;
  /** object values of all found layers are shallow-merged (top layer wins per field) instead of replaced */
  merge?: boolean;
  /** expected JS shape of the resolved value (type mismatch ⇒ warnings_de + gap) */
  expect?: 'number' | 'boolean' | 'string' | 'object' | 'array' | 'object|null' | 'number|null' | 'any';
  /** direction of strictness for numeric project overrides: 'min' = higher is stricter, 'max' = lower is stricter */
  strictness?: 'min' | 'max';
  /** the reference of the top entry is the value itself (law.deviationProcedure) */
  refFromValue?: boolean;
  /**
   * Further profile entries attached as FIELDS of the (object) value without entering the provenance chain, so that
   * their level/ref cannot change the severity of the rules reading the key (review round 2: e.g. SN/BY
   * ladderRescueConcernsClause on law.escape.routes). `refField` receives the reference of the entry.
   * Workaround for closed ParamKey union – see design/rfc/009-fixer-r2-profile-supplements.md.
   */
  supplements?: readonly ParamSupplement[];
}

export interface ParamSupplement { field: string; source: ParamSourceSpec; refField?: string }

export const ASSUMPTION_REF = 'ANNAHME BKG-H';

// ---------------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------------

const c = (path: string): ParamSourceSpec => ({ layer: 'common', path });
const s = (path: string): ParamSourceSpec => ({ layer: 'state', path });
const r = (path: string, ref?: string): ParamSourceSpec => (ref ? { layer: 'rules', path, ref } : { layer: 'rules', path });
const k = (value: unknown, ref = ASSUMPTION_REF): ParamSourceSpec => ({ layer: 'rules', path: 'const', value, ref });
const f = (path: string, fundings: readonly FundingId[]): ParamSourceSpec => ({ layer: 'funding', path, fundings });
const fk = (value: unknown, fundings: readonly FundingId[], ref: string): ParamSourceSpec => ({ layer: 'funding', path: 'const', value, fundings, ref });

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function numRecord(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(v)) return out;
  for (const key of Object.keys(v).sort()) {
    const x = v[key];
    if (typeof x === 'number' && Number.isFinite(x)) out[key] = x;
  }
  return out;
}

/**
 * Normalises one funding source to FundingCaps (keys 'rooms-persons', persons, rooms).
 *  - SN FRL gMW: {maxAreaByPersons: {'1': 45, …, perAdditional}}
 *  - BY WFB 2023: {minArea, maxAreaByRoomsPersons: {'1Zi_1P': 40, '3Zi_3-4P': 75, perAdditionalPerson}, freisitzOnTopOfCap}
 *  - rules.unitSizes.caps.<id>: {byPersons | byRoomsPersons | byRooms | minByRooms, perExtraPerson, min}
 */
export function normaliseFundingCaps(raw: unknown, funding: FundingId, mode: Mode = 'standard'): FundingCaps | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) return null;
  if (isRecord(raw['maxAreaByPersons'])) {
    const m = raw['maxAreaByPersons'];
    const byPersons: Record<string, number> = {};
    for (const key of Object.keys(m).sort()) if (/^\d+$/.test(key) && typeof m[key] === 'number') byPersons[key] = m[key];
    const caps: FundingCapsExt = { profile: funding, byRoomsPersons: {}, byPersons, byRooms: {}, perExtraPerson: typeof m['perAdditional'] === 'number' ? m['perAdditional'] : 0 };
    if (typeof raw['minArea'] === 'number') caps.minArea = raw['minArea'];
    // SN FRL gMW: Gebietskulisse (research §28 „Modus nur in Gebietskulisse, Liste als Daten“)
    const elig = raw['eligibleMunicipalities'];
    if (Array.isArray(elig) && elig.every((x) => typeof x === 'string')) caps.eligibleMunicipalities = [...(elig as string[])];
    // SN FRL gMW Nr. 2 cc: Rollstuhl „im erforderlichen Umfang“ (kein m²) ⇒ +15 m² nur als markierte Annahme
    const cc = isRecord(raw['overrides']) ? raw['overrides']['cc'] : undefined;
    if (mode === 'R' && typeof cc === 'string') return withWheelchairBonus(caps, SN_WHEELCHAIR_ASSUMPTION_M2, true);
    return caps;
  }
  if (isRecord(raw['maxAreaByRoomsPersons'])) {
    const m = raw['maxAreaByRoomsPersons'];
    const byRoomsPersons: Record<string, number> = {};
    for (const key of Object.keys(m).sort()) {
      const mt = /^(\d+)Zi_(\d+)(?:-(\d+))?P$/.exec(key);
      const val = m[key];
      if (!mt || typeof val !== 'number') continue;
      const lo = Number(mt[2]);
      const hi = mt[3] !== undefined ? Number(mt[3]) : lo;
      for (let p = lo; p <= hi; p++) byRoomsPersons[`${mt[1]}-${p}`] = val;
    }
    const caps: FundingCapsExt = {
      profile: funding, byRoomsPersons, byPersons: {}, byRooms: {},
      perExtraPerson: typeof m['perAdditionalPerson'] === 'number' ? m['perAdditionalPerson'] : 0,
    };
    if (typeof raw['minArea'] === 'number') caps.minArea = raw['minArea'];
    if (typeof raw['freisitzOnTopOfCap'] === 'boolean') caps.freisitzOnTopOfCap = raw['freisitzOnTopOfCap'];
    // BY WFB 2023 Nr. 12: Neubau – alle Wohnungen barrierefrei nach DIN 18040-2 (Soll)
    if (raw['barrierFreeAllUnitsNewBuild'] === true) caps.barrierFreeAllUnitsNewBuild = true;
    // BY WFB 2023: R-WE +15 m² (wheelchairBonus) – the generator's mode 'R' plans every unit as R-WE
    if (mode === 'R' && typeof raw['wheelchairBonus'] === 'number' && raw['wheelchairBonus'] > 0) return withWheelchairBonus(caps, raw['wheelchairBonus'], false);
    return caps;
  }
  // rules.json unitSizes.caps.<funding>
  const caps: FundingCaps = {
    profile: funding,
    byRoomsPersons: numRecord(raw['byRoomsPersons']),
    byPersons: numRecord(raw['byPersons']),
    byRooms: { ...numRecord(raw['minByRooms']), ...numRecord(raw['byRooms']) },
    perExtraPerson: typeof raw['perExtraPerson'] === 'number' ? raw['perExtraPerson'] : 0,
  };
  if (typeof raw['min'] === 'number') caps.minArea = raw['min'];
  if (raw['extraFreisitz'] !== undefined) caps.freisitzOnTopOfCap = true;
  return caps;
}

/** ANNAHME BKG-H (state-profiles SN overrides.cc): Rollstuhl-Mehrfläche „im erforderlichen Umfang“ ≈ +15 m². */
export const SN_WHEELCHAIR_ASSUMPTION_M2 = 15;

/** Adds the wheelchair bonus to every cap entry (all units of a mode-'R' run are R-WE). */
function withWheelchairBonus(caps: FundingCapsExt, bonus: number, assumed: boolean): FundingCapsExt {
  const add = (r: Record<string, number>) => Object.fromEntries(Object.keys(r).sort().map((k) => [k, (r[k] as number) + bonus]));
  return { ...caps, byRoomsPersons: add(caps.byRoomsPersons), byPersons: add(caps.byPersons), byRooms: add(caps.byRooms), wheelchairBonus: bonus, wheelchairBonusAssumed: assumed };
}

const pick = (name: string) => (v: unknown) => (isRecord(v) ? v[name] : undefined);

// ---------------------------------------------------------------------------------------------------------------------
// the map
// ---------------------------------------------------------------------------------------------------------------------

type Def = Omit<ParamMapping, 'key'>;
const law = (sources: ParamSourceSpec[], o: Partial<Def> = {}): Def => ({ category: 'law', sources, allowsBaseFallback: false, expect: 'object', ...o });
const design = (sources: ParamSourceSpec[], o: Partial<Def> = {}): Def => ({ category: 'design', sources, allowsBaseFallback: true, expect: 'any', ...o });

const DEFS: Record<ParamKey, Def> = {
  // ---------- law (state-profiles.json) ----------
  'law.gk': law([c('gebaeudeklassen')]),
  'law.hochhausAbove': law([c('hochhausAbove')], { expect: 'number', strictness: 'max' }),
  // Dok. 78 G1: Hochhausrichtlinie je Land (SN SächsHHBauR 2019, BY HHR 2015, sonst MHHR 2008 über das Profil MBO)
  'law.hochhaus': law([s('hochhaus')]),
  'law.elevator.requiredAbove': law([c('elevatorRequiredAbove')], { expect: 'number', strictness: 'max' }),
  // BE § 39 Abs. 4 BauO Bln, MV § 39 Abs. 4 LBauO M-V: Geschosszahl statt Höhe; sonst 0 (core/liftObligation)
  'law.elevator.requiredAboveStoreys': law([s('elevatorRequiredAboveStoreys'), k(0, 'keine Geschossregel – Aufzugspflicht nach Höhe')], { expect: 'number' }),
  'law.elevator.car': law([c('elevatorCar')]),
  'law.elevator.exceptions': law([s('elevatorExceptions')]),
  'law.unitEntryDoor.withElevator': law([c('unitEntryDoorWhenElevator')], { expect: 'number', strictness: 'min' }),
  'law.escape.maxDistance': law([c('maxEscapeDistance.value.distance')], { expect: 'number', strictness: 'max' }),
  // SN § 33 Abs. 3 S. 2 SächsBO „alle Gebäude“ · BY Art. 31 Abs. 3 S. 2 BayBO „nur Sonderbauten“ (LBO-ANLEITERN)
  'law.escape.routes': law([c('escapeRoutes')], {
    supplements: [{ field: 'ladderRescueConcernsClause', source: s('ladderRescueConcernsClause'), refField: 'ladderRescueConcernsRef' }],
  }),
  'law.escape.singleRouteException': law([s('singleEscapeRouteException')], {
    transform: (raw) => (typeof raw === 'boolean' ? { applies: raw } : raw),
  }),
  'law.rescueWindow': law([s('rescueWindow')]),
  'law.stair.minFlightWidth': law([c('stairs.value.minFlightWidthMFH_GK3to5')], { expect: 'number', strictness: 'min' }),
  'law.stair.geometry': law([c('stairGeometryDIN18065')]),
  // SN Nr. 35.3.2.2.1 VwVSächsBO (innenliegender Treppenraum GK 4) · BY null ⇒ no check (LBO-TREPPENRAUM-INNEN)
  'law.stairwell.lighting': law([c('stairwellLightingSmoke')], {
    supplements: [{ field: 'interiorStairwellGK4', source: s('interiorStairwellGK4'), refField: 'interiorStairwellGK4Ref' }],
  }),
  'law.stairwell.topSmokeVentAlwaysIf': law([s('stairwellTopSmokeVentAlwaysIf')], { expect: 'string' }),
  'law.landingBeforeDoor': law([s('landingBeforeDoor')]),
  'law.corridor': law([c('notwendigerFlur')]),
  'law.brandwand': law([c('brandwandPlacement')]),
  'law.openWalkwayDeadEnd15m': law([s('openWalkwayDeadEnd15mApplies')], { expect: 'boolean' }),
  'law.laubengang': law([c('laubengang')]),
  'law.window.ratio': law([c('windowAreaRatio.value.ratio')], { expect: 'number', strictness: 'min' }),
  'law.window.deviation': law([k(null, 'kein Landeswert (Basis-Fallback)'), s('windowDeviation')], { allowsBaseFallback: true, expect: 'object|null' }),
  'law.clearHeight': law([s('minClearHeight')]),
  'law.clearHeight.attic': law([s('atticClearHeight')]),
  'law.kitchenRequired': law([c('kitchenRequired')]),
  'law.bathRequired': law([c('bathRequired')]),
  'law.windowlessKitchen': law([s('windowlessKitchen')]),
  'law.storage': law([s('storageRequirements')]),
  'law.barrierFree': law([s('barrierFreeRule')]),
  'law.din18040': law([c('din18040_2')]),
  'law.din18040.adoption': law([s('din18040Adoption')]),
  'law.railings': law([s('railings')]),
  'law.smokeDetectors': law([c('smokeDetectorsAnnotation'), s('smokeDetectors')], { merge: true }),
  'law.setback': law([c('setbackBase'), s('setback')], { merge: true, allowsBaseFallback: true }),
  'law.trennwaende': law([c('trennwaende')]),
  'law.woflv': law([c('wohnflaecheWoFlV')]),
  'law.deviationProcedure': law([s('minClearHeight.value.deviationVia')], { expect: 'string', refFromValue: true }),
  // ---------- funding ----------
  'funding.caps': {
    category: 'funding',
    sources: [
      r('unitSizes.caps.{funding}'),
      f('SN.subsidy.value.rentalNewBuild_FRLgMW', ['SN']),
      f('BY.subsidy.value.WFB2023', ['BY']),
      fk(null, ['free'], 'freie Finanzierung (kein Förderdeckel)'),
    ],
    allowsBaseFallback: true,
    expect: 'object|null',
    transform: (raw, ctx) => normaliseFundingCaps(raw, ctx.funding, ctx.mode),
  },
  'funding.secondWcFromRooms': {
    category: 'funding',
    sources: [k(null, 'kein Förderwert'), f('BY.subsidy.value.WFB2023.secondWcFromRooms', ['BY'])],
    allowsBaseFallback: true,
    expect: 'number|null',
  },
  'funding.roomMin': {
    category: 'funding',
    sources: [k(null, 'kein Förderwert'), f('BY.subsidy.value.WFB2023.roomMin', ['BY'])],
    allowsBaseFallback: true,
    expect: 'object|null',
    transform: (raw) => {
      if (!isRecord(raw)) return null;
      const one = raw['1P'];
      const two = raw['2P'];
      if (typeof one !== 'number' || typeof two !== 'number') return null;
      return { onePerson: one, twoPersons: two, tolerance: typeof raw['tolerance'] === 'number' ? raw['tolerance'] : 0 };
    },
  },
  'funding.bandTolerance': { category: 'funding', sources: [r('unitSizes.bandTolerance')], allowsBaseFallback: true, expect: 'number' },
  // RFC 011 (D2): funding rule "keine Durchgangs-Individualräume" (BY WFB 2023: muss) keeps C-H3 hard when the option is off
  'funding.noWalkThrough': {
    category: 'funding',
    sources: [k(null, 'kein Förderwert'), f('BY.subsidy.value.WFB2023.noWalkThroughIndividualRooms', ['BY'])],
    allowsBaseFallback: true,
    expect: 'any',
  },
  // ---------- design (rules.json / Regelwerk; own assumptions in ref) ----------
  'design.rooms': design([r('roomTypes')], { expect: 'object' }),
  'design.doorClear': design([r('dimensions.doorClearWidth')], { expect: 'object' }),
  'design.doorReveal': design([k(0.1)], { expect: 'number' }),
  'design.turningArea': design([r('dimensions.turningArea')], { expect: 'object' }),
  'design.furnitureClearance': design([r('dimensions.furnitureClearance')], { expect: 'object' }),
  'design.bed': design([r('dimensions.bed')], { expect: 'object' }),
  'design.wbsModule14': design([r('dimensions.wbsAreaModule14')], { expect: 'array' }),
  'design.wbsModuleFreeWall': design([r('dimensions.wbsModuleFreeWall')], { expect: 'number' }),
  'design.kitchenModulesByRooms': design([r('dimensions.kitchenModulesByRooms')], { expect: 'object' }),
  'design.kitchenModuleWidth': design([r('dimensions.kitchenModuleWidth')], { expect: 'number' }),
  'design.kitchenWorkStripDepth': design([r('dimensions.kitchenWorkStripDepth')], { expect: 'number' }),
  'design.diningRectByRooms': design([r('dimensions.diningRectByRooms')], { expect: 'object' }),
  'design.kitchenDiningMinOpening': design([r('dimensions.kitchenDiningMinOpening')], { expect: 'number' }),
  'design.kitchenDiningMaxCentroidDist': design([r('dimensions.kitchenDiningMaxCentroidDist')], { expect: 'number' }),
  'design.sanitaryCountByRooms': design([r('dimensions.sanitaryCountByRooms')], { expect: 'object' }),
  'design.separateWcFromRooms': design([k(4, 'Regelwerk C-H9')], { expect: 'number' }),
  'design.shaftMaxDist': design([r('dimensions.shaftMaxDist')], { expect: 'object' }),
  'design.grid': design([r('dimensions.gridModule')], { expect: 'array' }),
  'design.adjacencyMinSharedWall': design([r('dimensions.adjacencyMinSharedWall')], { expect: 'number' }),
  'design.windowToFloorTarget': design([r('dimensions.windowToFloorTarget')], { expect: 'number' }),
  'design.windowHeight': design([k(1.385)], { expect: 'number' }),
  'design.windowPier': design([k(0.36)], { expect: 'number' }),
  'design.clearHeightQuality': design([r('dimensions.clearHeightQuality')], { expect: 'number' }),
  'design.walls': design([k({ outer: 0.35, party: 0.25, core: 0.25, inner: 0.1, shaft: 0.1 })], { expect: 'object' }),
  'design.window': design([k({ sill: 0.9, head: 2.285, cornerMin: 0.49, roughWidths: [0.885, 1.01, 1.135, 1.26, 1.51, 1.76, 2.01], frenchDoorMin: 0.885 })], { expect: 'object' }),
  'design.diele': design([r('roomTypes.DIELE.freeRectAtEntrance', 'Regelwerk roomTypes.DIELE / ANNAHME BKG-H (Garderobe)')], {
    expect: 'object',
    transform: (raw) => ({ freeRect: Array.isArray(raw) ? raw : [1.4, 1.7], garderobe: [1.2, 0.6] }),
  }),
  'design.unit': design([r('unitSizes', 'Regelwerk unitSizes / ANNAHME BKG-H (minWidth 4,50 m)')], {
    expect: 'object',
    transform: (raw) => {
      const u = isRecord(raw) ? raw : {};
      return { minWidth: 4.5, defaultTarget: u['defaultTarget'] ?? {}, personsByRooms: u['personsByRooms'] ?? {}, areaPerPersonFlag: u['areaPerPersonFlag'] ?? 35 };
    },
  }),
  'design.typologies': design([r('typologies')], { expect: 'object' }),
  'design.orientation': design([r('orientation')], { expect: 'object' }),
  'design.daylightDepthFactor': design([r('typologies.daylightDepthFactor')], { expect: 'number' }),
  'design.core': design([k({ stairInnerWidthPerFlight: 1.0, stairEye: 0.2, stairRunLength: 2.24, liftShaft: [1.6, 2.65], coreWall: 0.25 })], { expect: 'object' }),
  'design.gallery': design([r('typologies.Laubengang', 'Regelwerk typologies.Laubengang')], {
    expect: 'object',
    transform: (raw) => {
      const g = isRecord(raw) ? raw : {};
      return { width: pick('galleryWidth')(g) ?? 1.5, widthMinWithTurning: pick('galleryWidthMinWithTurning')(g) ?? 1.2, turningEvery: pick('turningEvery')(g) ?? 15 };
    },
  }),
  // RFC 011 (D1, D4): storage counting / HWR and kitchen modes; the storage TARGET is a project option (GenInput.options)
  'design.storage': design([r('storage', 'Regelwerk storage / RFC 011 (Büroentscheidung D1)')], { expect: 'object' }),
  'design.kitchen': design([r('kitchenModes', 'Regelwerk kitchenModes / RFC 011 (Büroentscheidung D4)')], { expect: 'object' }),
  'design.freisitz': design([r('roomTypes.FREISITZ', 'Regelwerk roomTypes.FREISITZ')], {
    expect: 'object',
    transform: (raw) => {
      const g = isRecord(raw) ? raw : {};
      return { minDepth: pick('minDepth')(g) ?? 1.4, targetDepth: pick('targetDepth')(g) ?? 2.0, minArea: pick('minArea')(g) ?? 5.0 };
    },
  }),
};

export const PARAM_MAP: Readonly<Record<ParamKey, ParamMapping>> = Object.freeze(
  Object.fromEntries(
    (Object.keys(DEFS) as ParamKey[]).sort().map((key) => [key, Object.freeze({ key, ...DEFS[key] })]),
  ) as Record<ParamKey, ParamMapping>,
);

/** All ParamKeys in sorted order. */
export const PARAM_KEYS: readonly ParamKey[] = Object.freeze(Object.keys(PARAM_MAP).sort() as ParamKey[]);

/**
 * state-profiles.json keys the generator knows but does not (yet) map to a ParamKey (out of scope: plot,
 * parking, fire walls …). Keys that are neither mapped nor listed here are reported in `warnings_de`.
 */
export const INFORMATIONAL_PROFILE_KEYS: readonly string[] = Object.freeze([
  'basementDefinition', 'brandwandVariants', 'decken', 'elevatorShaft', 'fireResistanceMapping',
  'gk4SplitUnits', 'handrails', 'lawTexts', 'legalBasis',
  'mboComparison', 'municipal', 'parking', 'parkingFahrgassen', 'parkingSpaceDimensions', 'playground', 'schema',
  'setbackBigCity', 'setbackOutbuildings', 'setbackProjections', 'stairs', 'stairwellExit', 'stairwellOpenings',
  'stairwellRequired', 'stairwellWalls', 'subsidy', 'trennwandOpeningsLimited', 'unbuiltAreas',
]);

/** state-profiles keys referenced by PARAM_MAP (first path segment of common/state/funding sources). */
export function mappedProfileKeys(): string[] {
  const out = new Set<string>();
  for (const key of PARAM_KEYS) {
    for (const src of [...PARAM_MAP[key].sources, ...(PARAM_MAP[key].supplements ?? []).map((x) => x.source)]) {
      if ('value' in src) continue;
      if (src.layer === 'common' || src.layer === 'state') out.add(src.path.split('.')[0] as string);
      if (src.layer === 'funding' && !src.path.startsWith('rules.')) out.add(src.path.split('.')[1] as string);
    }
  }
  return [...out].sort();
}
