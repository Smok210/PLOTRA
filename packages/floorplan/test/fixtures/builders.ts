/**
 * Test builders (module-contracts §0.4) – hand-built, minimally valid, deterministic fixtures so that every agent
 * can test against realistic objects without the real generators. Owner: A1 (kernel).
 *
 * Rules: no dependency on gen/*, score, worker, export, ui. Only model, core, geom and the bundled JSON data.
 * Every builder returns a FRESH object (callers may mutate it).
 *
 * Geometry of the Z2 fixture (LOCAL frame = plan frame, origin at the outline's lower-left corner, mm):
 *   outline 25 000 × 13 000, outer wall 350 ⇒ inner face 350..24 650 × 350..12 650 (24 300 × 12 300).
 *   Core stair2 at the north facade, x 11 150..13 850 (2 700), y 7 650..12 650 (stair 9 150..12 650,
 *   landing 7 650..9 150). Hinterzone 2 700 × 7 300 split at x = 12 500 (behindCore 'splitBoth').
 *   Slot U1 (left): main 350..11 150 × 350..12 650 (10 800 × 12 300) + annex 11 150..12 500 × 350..7 650.
 *   Slot U2 (right): mirror image at x = 12 500. One unit shaft per slot (600 × 2 450) next to bath and kitchen.
 *   NOTE: the 350 mm outer wall of architektur-generator §4.20 puts the inner face (and therefore the slot-local
 *   origin) off the 125 mm grid; fixture coordinates are consequently not all multiples of GRID_MM.
 */
import {
  AXIS_GRID_PREFERRED_MM,
  MODEL_SCHEMA_VERSION,
  type AccessEdgeKind, type AccessGraph, type AdjacencyGraph, type Arm, type BoundaryLabel, type BoxSide,
  type CertifiedInstance, type CirculationSpace, type CoreBaustein, type CoreLayout, type CorePlacement, type CutVar,
  type DecisionPath, type DetailedFloor, type DetailedUnit, type Door, type DoorIntent, type FacadeEdge, type FacadeTag,
  type Finding, type FindingStatus, type FloorGraph, type FloorMetrics, type FloorPlan, type Freisitz,
  type FundingCaps, type FundingId, type FurnitureProbe, type GenInput, type GoldenId, type GraphEdge,
  type GraphFidelity, type GraphInstanceEdge, type GraphInstanceNode, type GraphNode, type GTreeNode, type GuillotineTree,
  type Id, type Interval, type MixTarget, type Mode, type Opening, type ParamCategory, type ParamKey, type ParamRef,
  type ParamValueMap, type PlateContext, type Polygon, type ProfileLevel, type ProfileParam, type ProfileView,
  type ProvenanceEntry, type Rect, type ResolvedParam, type ResolvedProfileData, type Room, type RoomRect,
  type RoomSpec, type RoomType, type RuleCategory, type RuleId, type RuleReport, type RulesJson, type ScoreBreakdown,
  type ScoreTermId, type Segment, type Severity, type ShaftSlot, type Skeleton, type SlotContext, type SpaceSyntaxMetrics,
  type SpaceSyntaxNode, type Stage, type StateId, type StateProfilesFile, type TrackedProfileView, type TraceStep,
  type Transform2, type Unit, type UnitDerivation, type UnitGraphs, type UnitMetrics, type UnitNodeType, type Variant,
  type Vec2, type Wall, type WallKind, type Weights, type Window, type Zone,
} from '@/model';
import {
  ProfileMissingError, deriveSeed, hash64Hex, hashHex, m2, makeId, mm, roundScore, stableStringify, trace,
} from '@/core';
import {
  applyD4Point, applyD4Rect, axisPositions, canonicalD4, areaMm2, composeT, insetRectilinear, polygonArea,
  rect, rectToPolygon, rectsToPolygon, sharedSegment, width as rectWidth, height as rectHeight,
} from '@/geom';
import rulesJson from '@/data/rules.json';
import stateProfilesJson from '@/data/state-profiles.json';

// =====================================================================================================================
// 0. Data
// =====================================================================================================================

/** rules.json as typed view (bundled copy in src/data, see scripts/copy-data.mjs). */
export function makeRulesJson(): RulesJson {
  return structuredClone(rulesJson) as unknown as RulesJson;
}

/** state-profiles.json as typed view. */
export function makeStateProfiles(): StateProfilesFile {
  return structuredClone(stateProfilesJson) as unknown as StateProfilesFile;
}

const RULES = rulesJson as unknown as RulesJson;
const SP = stateProfilesJson as unknown as StateProfilesFile;

const P = (x: number, y: number): Vec2 => ({ x, y });
const R = (x0: number, y0: number, x1: number, y1: number): Rect => rect(x0, y0, x1, y1);
const poly = (pts: [number, number][]): Polygon => ({ outer: pts.map(([x, y]) => P(x, y)) });

// =====================================================================================================================
// 1. GenInput of the golden fixtures (module-contracts §8)
// =====================================================================================================================

export const GOLDEN_IDS: readonly GoldenId[] = ['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22', 'G6-IMPOSSIBLE'];

const mix = (...xs: [MixTarget['unitType'], number][]): MixTarget[] => xs.map(([unitType, share]) => ({ unitType, share }));

/**
 * GenInput of a golden fixture. Common: seed 20261030, nVariants 15, effort 'normal', preset 'Default',
 * storeyHeight 3000, slab 250, plan-up = north. `state` defaults to 'SN'; funding follows the state.
 */
/** Förderprofil der Testfälle: SN und BY haben eigene Förderregeln; jedes andere Profil (MBO) rechnet frei finanziert. */
export const fundingOf = (state: StateId): FundingId => (state === 'SN' || state === 'BY' ? state : 'free');

export function makeGenInput(id: GoldenId, state: StateId = 'SN', funding: FundingId = fundingOf(state)): GenInput {
  const base = (outline: Polygon, storeys: number, mixT: MixTarget[], facadeTags?: GenInput['facadeTags']): GenInput => {
    const g: GenInput = {
      schemaVersion: MODEL_SCHEMA_VERSION,
      outline,
      northDeg: 0,
      state,
      funding,
      mode: 'standard',
      building: { storeys, storeyHeight: 3000, slabThickness: 250, topFloorFFL: (storeys - 1) * 3000 },
      mix: mixT,
      preset: 'Default',
      nVariants: 15,
      seed: 20261030,
      effort: 'normal',
      exploration: false,
    };
    if (facadeTags) g.facadeTags = facadeTags;
    return g;
  };
  switch (id) {
    case 'G1-Z2-25x13':
      // north edge (index 2) is noisy
      return base(poly([[0, 0], [25000, 0], [25000, 13000], [0, 13000]]), 5, mix(['3Zi', 0.5], ['4Zi', 0.5]), [{ edgeIndex: 2, tags: ['noisy'] }]);
    case 'G2-Z3-30x12.5':
      return base(poly([[0, 0], [30000, 0], [30000, 12500], [0, 12500]]), 4, mix(['2Zi', 0.34], ['3Zi', 0.33], ['4Zi', 0.33]));
    case 'G3-LG-40x11':
      // gallery (1.50 m) inside the outline on the north side
      return base(poly([[0, 0], [40000, 0], [40000, 11000], [0, 11000]]), 4, mix(['1Zi', 0.3], ['2Zi', 0.5], ['3Zi', 0.2]), [{ edgeIndex: 2, tags: ['gallery'] }]);
    case 'G4-L-30x32.5':
      return base(poly([[0, 0], [30000, 0], [30000, 12500], [12500, 12500], [12500, 32500], [0, 32500]]), 5, mix(['2Zi', 0.3], ['3Zi', 0.4], ['4Zi', 0.3]));
    case 'G5-PH-22x22':
      return base(poly([[0, 0], [22000, 0], [22000, 22000], [0, 22000]]), 6, mix(['3Zi', 0.5], ['4Zi', 0.5]));
    case 'G6-IMPOSSIBLE':
      // Dok. 78 G3: Weg B (Sprinkler) ist gebaut – der Fall bleibt unlösbar mit dem gewünschten Weg A (ohne Sprinkler, Kern K1 = Paket G4)
      return { ...base(poly([[0, 0], [25000, 0], [25000, 19000], [0, 19000]]), 10, mix(['5Zi', 1.0])), options: { fireRoute: 'A' } };
  }
}

// =====================================================================================================================
// 2. Profile stub (until A2's rules/profile is wired in; values and sources per module-contracts §6)
// =====================================================================================================================

type Layer = 'common' | 'state' | 'rules' | 'const';
interface Src {
  layer: Layer;
  /** state-profiles key (common/state), dotted rules.json path, or const id */
  path: string;
  /** picks a sub value of ProfileParam.value (state-profiles) */
  pick?: (v: unknown) => unknown;
  value?: unknown;
  ref?: string;
}
interface Spec {
  cat: ParamCategory;
  src: Src[];
  /** combine all found sources (merge objects) instead of "last wins" */
  merge?: boolean;
  /** computed value (funding caps); gets state/funding */
  compute?: (state: StateId, funding: FundingId) => { value: unknown; ref: string; layerId: string; source: ResolvedParam['source']; verified: boolean; level?: ProfileLevel } | null;
}

const ASSUMPTION = 'ANNAHME BKG-H';
const c = (path: string): Src => ({ layer: 'common', path });
const s = (path: string, pick?: (v: unknown) => unknown): Src => (pick ? { layer: 'state', path, pick } : { layer: 'state', path });
const r = (path: string): Src => ({ layer: 'rules', path });
const k = (value: unknown, ref = ASSUMPTION): Src => ({ layer: 'const', path: 'const', value, ref });
const field = (name: string) => (v: unknown) => (v as Record<string, unknown> | null)?.[name];

function rulesPath(path: string): unknown {
  let cur: unknown = RULES;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function fundingCaps(state: StateId, funding: FundingId): ReturnType<NonNullable<Spec['compute']>> {
  if (funding === 'free') return { value: null, ref: 'freie Finanzierung', layerId: 'funding:free', source: 'funding', verified: true };
  if (funding === 'SN' && state === 'SN') {
    const sub = SP.SN['subsidy'] as ProfileParam<{ rentalNewBuild_FRLgMW: { maxAreaByPersons: Record<string, number> } }>;
    const m = sub.value.rentalNewBuild_FRLgMW.maxAreaByPersons;
    const byPersons: Record<string, number> = {};
    for (const key of Object.keys(m).sort()) if (/^\d+$/.test(key)) byPersons[key] = m[key] as number;
    const caps: FundingCaps = { profile: 'SN', byRoomsPersons: {}, byPersons, byRooms: {}, perExtraPerson: m['perAdditional'] ?? 10 };
    return { value: caps, ref: sub.ref, layerId: 'funding:SN', source: 'funding', verified: sub.verified, level: sub.level ?? 'hard_override' };
  }
  if (funding === 'BY' && state === 'BY') {
    const sub = SP.BY['subsidy'] as ProfileParam<{ WFB2023: { minArea: number; maxAreaByRoomsPersons: Record<string, number>; freisitzOnTopOfCap: boolean } }>;
    const w = sub.value.WFB2023;
    const byRoomsPersons: Record<string, number> = {};
    for (const key of Object.keys(w.maxAreaByRoomsPersons).sort()) {
      const mm2 = /^(\d)Zi_(\d)(?:-(\d))?P$/.exec(key);
      if (!mm2) continue;
      const lo = Number(mm2[2]);
      const hi = mm2[3] ? Number(mm2[3]) : lo;
      for (let p = lo; p <= hi; p++) byRoomsPersons[`${mm2[1]}-${p}`] = w.maxAreaByRoomsPersons[key] as number;
    }
    const caps: FundingCaps = {
      profile: 'BY', byRoomsPersons, byPersons: {}, byRooms: {}, perExtraPerson: w.maxAreaByRoomsPersons['perAdditionalPerson'] ?? 15,
      minArea: w.minArea, freisitzOnTopOfCap: w.freisitzOnTopOfCap,
    };
    return { value: caps, ref: sub.ref, layerId: 'funding:BY', source: 'funding', verified: sub.verified, level: sub.level ?? 'hard_override' };
  }
  // other profiles from rules.unitSizes.caps
  const raw = (RULES.unitSizes.caps as Record<string, Record<string, unknown>>)[funding] ?? {};
  const caps: FundingCaps = {
    profile: funding,
    byRoomsPersons: (raw['byRoomsPersons'] as Record<string, number>) ?? {},
    byPersons: (raw['byPersons'] as Record<string, number>) ?? {},
    byRooms: (raw['byRooms'] as Record<string, number>) ?? {},
    perExtraPerson: (raw['perExtraPerson'] as number) ?? 0,
  };
  return { value: caps, ref: `Regelwerk unitSizes.caps.${funding}`, layerId: 'rules.json', source: 'base', verified: false, level: 'score' };
}

const PARAM_SPECS: Record<ParamKey, Spec> = {
  'law.gk': { cat: 'law', src: [c('gebaeudeklassen')] },
  'law.hochhausAbove': { cat: 'law', src: [c('hochhausAbove')] },
  'law.hochhaus': { cat: 'law', src: [s('hochhaus')] },
  'law.elevator.requiredAbove': { cat: 'law', src: [c('elevatorRequiredAbove')] },
  'law.elevator.requiredAboveStoreys': { cat: 'law', src: [s('elevatorRequiredAboveStoreys'), k(0)] },
  'law.elevator.car': { cat: 'law', src: [c('elevatorCar')] },
  'law.elevator.exceptions': { cat: 'law', src: [s('elevatorExceptions')] },
  'law.unitEntryDoor.withElevator': { cat: 'law', src: [c('unitEntryDoorWhenElevator')] },
  'law.escape.maxDistance': { cat: 'law', src: [{ ...c('maxEscapeDistance'), pick: field('distance') }] },
  'law.escape.routes': { cat: 'law', src: [c('escapeRoutes')] },
  'law.escape.singleRouteException': { cat: 'law', src: [s('singleEscapeRouteException')] },
  'law.rescueWindow': { cat: 'law', src: [s('rescueWindow')] },
  'law.stair.minFlightWidth': { cat: 'law', src: [{ ...c('stairs'), pick: field('minFlightWidthMFH_GK3to5') }] },
  'law.stair.geometry': { cat: 'law', src: [c('stairGeometryDIN18065')] },
  'law.stairwell.lighting': { cat: 'law', src: [c('stairwellLightingSmoke')] },
  'law.stairwell.topSmokeVentAlwaysIf': { cat: 'law', src: [s('stairwellTopSmokeVentAlwaysIf')] },
  'law.landingBeforeDoor': { cat: 'law', src: [s('landingBeforeDoor')] },
  'law.corridor': { cat: 'law', src: [c('notwendigerFlur')] },
  'law.brandwand': { cat: 'law', src: [c('brandwandPlacement')] },
  'law.openWalkwayDeadEnd15m': { cat: 'law', src: [s('openWalkwayDeadEnd15mApplies')] },
  'law.laubengang': { cat: 'law', src: [c('laubengang')] },
  'law.window.ratio': { cat: 'law', src: [{ ...c('windowAreaRatio'), pick: field('ratio') }] },
  'law.window.deviation': { cat: 'law', src: [k(null, 'kein Landeswert (allowsBaseFallback)'), s('windowDeviation')] },
  'law.clearHeight': { cat: 'law', src: [s('minClearHeight')] },
  'law.clearHeight.attic': { cat: 'law', src: [s('atticClearHeight')] },
  'law.kitchenRequired': { cat: 'law', src: [c('kitchenRequired')] },
  'law.bathRequired': { cat: 'law', src: [c('bathRequired')] },
  'law.windowlessKitchen': { cat: 'law', src: [s('windowlessKitchen')] },
  'law.storage': { cat: 'law', src: [s('storageRequirements')] },
  'law.barrierFree': { cat: 'law', src: [s('barrierFreeRule')] },
  'law.din18040': { cat: 'law', src: [c('din18040_2')] },
  'law.din18040.adoption': { cat: 'law', src: [s('din18040Adoption')] },
  'law.railings': { cat: 'law', src: [s('railings')] },
  'law.smokeDetectors': { cat: 'law', src: [s('smokeDetectors'), c('smokeDetectorsAnnotation')], merge: true },
  'law.setback': { cat: 'law', src: [c('setbackBase'), s('setback')], merge: true },
  'law.trennwaende': { cat: 'law', src: [c('trennwaende')] },
  'law.woflv': { cat: 'law', src: [c('wohnflaecheWoFlV')] },
  'law.deviationProcedure': { cat: 'law', src: [s('minClearHeight', field('deviationVia'))] },
  'funding.caps': { cat: 'funding', src: [], compute: fundingCaps },
  'funding.secondWcFromRooms': {
    cat: 'funding', src: [],
    compute: (st, f) => {
      if (st === 'BY' && f === 'BY') {
        const sub = SP.BY['subsidy'] as ProfileParam<{ WFB2023: { secondWcFromRooms: number } }>;
        return { value: sub.value.WFB2023.secondWcFromRooms, ref: sub.ref, layerId: 'funding:BY', source: 'funding', verified: sub.verified, level: 'warning' };
      }
      return { value: null, ref: 'kein Förderwert', layerId: `funding:${f}`, source: 'funding', verified: true };
    },
  },
  'funding.roomMin': {
    cat: 'funding', src: [],
    compute: (st, f) => {
      if (st === 'BY' && f === 'BY') {
        const sub = SP.BY['subsidy'] as ProfileParam<{ WFB2023: { roomMin: { '1P': number; '2P': number; tolerance: number } } }>;
        const rm = sub.value.WFB2023.roomMin;
        return { value: { onePerson: rm['1P'], twoPersons: rm['2P'], tolerance: rm.tolerance }, ref: sub.ref, layerId: 'funding:BY', source: 'funding', verified: sub.verified, level: 'warning' };
      }
      return { value: null, ref: 'kein Förderwert', layerId: `funding:${f}`, source: 'funding', verified: true };
    },
  },
  'funding.bandTolerance': { cat: 'funding', src: [r('unitSizes.bandTolerance')] },
  'funding.noWalkThrough': {
    cat: 'funding', src: [],
    compute: (st, f) => {
      if (st === 'BY' && f === 'BY') {
        const sub = SP.BY['subsidy'] as ProfileParam<{ WFB2023: { noWalkThroughIndividualRooms?: string } }>;
        return { value: sub.value.WFB2023.noWalkThroughIndividualRooms ?? null, ref: sub.ref, layerId: 'funding:BY', source: 'funding', verified: sub.verified, level: sub.level ?? 'hard_override' };
      }
      return { value: null, ref: 'kein Förderwert', layerId: `funding:${f}`, source: 'funding', verified: true };
    },
  },
  'design.rooms': { cat: 'design', src: [r('roomTypes')] },
  'design.doorClear': { cat: 'design', src: [r('dimensions.doorClearWidth')] },
  'design.doorReveal': { cat: 'design', src: [k(0.1)] },
  'design.turningArea': { cat: 'design', src: [r('dimensions.turningArea')] },
  'design.furnitureClearance': { cat: 'design', src: [r('dimensions.furnitureClearance')] },
  'design.bed': { cat: 'design', src: [r('dimensions.bed')] },
  'design.wbsModule14': { cat: 'design', src: [r('dimensions.wbsAreaModule14')] },
  'design.wbsModuleFreeWall': { cat: 'design', src: [r('dimensions.wbsModuleFreeWall')] },
  'design.kitchenModulesByRooms': { cat: 'design', src: [r('dimensions.kitchenModulesByRooms')] },
  'design.kitchenModuleWidth': { cat: 'design', src: [r('dimensions.kitchenModuleWidth')] },
  'design.kitchenWorkStripDepth': { cat: 'design', src: [r('dimensions.kitchenWorkStripDepth')] },
  'design.diningRectByRooms': { cat: 'design', src: [r('dimensions.diningRectByRooms')] },
  'design.kitchenDiningMinOpening': { cat: 'design', src: [r('dimensions.kitchenDiningMinOpening')] },
  'design.kitchenDiningMaxCentroidDist': { cat: 'design', src: [r('dimensions.kitchenDiningMaxCentroidDist')] },
  'design.sanitaryCountByRooms': { cat: 'design', src: [r('dimensions.sanitaryCountByRooms')] },
  'design.separateWcFromRooms': { cat: 'design', src: [k(4, 'Regelwerk C-H9')] },
  'design.shaftMaxDist': { cat: 'design', src: [r('dimensions.shaftMaxDist')] },
  'design.grid': { cat: 'design', src: [r('dimensions.gridModule')] },
  'design.adjacencyMinSharedWall': { cat: 'design', src: [r('dimensions.adjacencyMinSharedWall')] },
  'design.windowToFloorTarget': { cat: 'design', src: [r('dimensions.windowToFloorTarget')] },
  'design.windowHeight': { cat: 'design', src: [k(1.385)] },
  'design.windowPier': { cat: 'design', src: [k(0.36)] },
  'design.clearHeightQuality': { cat: 'design', src: [r('dimensions.clearHeightQuality')] },
  'design.walls': { cat: 'design', src: [k({ outer: 0.35, party: 0.25, core: 0.25, inner: 0.1, shaft: 0.1 })] },
  'design.window': { cat: 'design', src: [k({ sill: 0.9, head: 2.285, cornerMin: 0.49, roughWidths: [0.885, 1.01, 1.135, 1.26, 1.51, 1.76, 2.01], frenchDoorMin: 0.885 })] },
  'design.diele': { cat: 'design', src: [k({ freeRect: [1.4, 1.7], garderobe: [1.2, 0.6] }, 'Regelwerk roomTypes.DIELE / ANNAHME BKG-H')] },
  'design.unit': {
    cat: 'design', src: [k({
      minWidth: 4.5,
      defaultTarget: RULES.unitSizes.defaultTarget,
      personsByRooms: RULES.unitSizes.personsByRooms,
      areaPerPersonFlag: RULES.unitSizes.areaPerPersonFlag,
    }, 'Regelwerk unitSizes / ANNAHME minWidth')],
  },
  'design.typologies': { cat: 'design', src: [r('typologies')] },
  'design.orientation': { cat: 'design', src: [r('orientation')] },
  'design.daylightDepthFactor': { cat: 'design', src: [r('typologies.daylightDepthFactor')] },
  'design.core': { cat: 'design', src: [k({ stairInnerWidthPerFlight: 1.0, stairEye: 0.2, stairRunLength: 2.24, liftShaft: [1.6, 2.65], coreWall: 0.25 })] },
  'design.gallery': { cat: 'design', src: [k({ width: 1.5, widthMinWithTurning: 1.2, turningEvery: 15 }, 'Regelwerk typologies.Laubengang')] },
  'design.freisitz': { cat: 'design', src: [k({ minDepth: 1.4, targetDepth: 2.0, minArea: 5.0 }, 'Regelwerk roomTypes.FREISITZ')] },
  'design.storage': { cat: 'design', src: [r('storage')] },
  'design.kitchen': { cat: 'design', src: [r('kitchenModes')] },
};

function resolveOne(key: ParamKey, spec: Spec, state: StateId, funding: FundingId): ResolvedParam | null {
  const chain: ProvenanceEntry[] = [];
  if (spec.compute) {
    const res = spec.compute(state, funding);
    if (!res) return null;
    chain.push({ source: res.source, layerId: res.layerId, ref: res.ref, verified: res.verified, value: res.value, ...(res.level ? { level: res.level } : {}) });
  }
  for (const src of spec.src) {
    if (src.layer === 'const') {
      chain.push({ source: 'base', layerId: 'paramMap', ref: src.ref ?? ASSUMPTION, verified: false, level: 'score', value: src.value });
    } else if (src.layer === 'rules') {
      const v = rulesPath(src.path);
      if (v === undefined) continue;
      chain.push({ source: 'base', layerId: 'rules.json', ref: `Regelwerk ${src.path}`, verified: false, level: 'score', value: v });
    } else {
      const block = src.layer === 'common' ? SP.common : SP[state];
      const p = block?.[src.path];
      if (!p || typeof p !== 'object' || !('value' in p)) continue;
      const v = src.pick ? src.pick(p.value) : p.value;
      if (v === undefined) continue;
      const e: ProvenanceEntry = {
        source: src.layer === 'common' ? 'common' : 'state',
        layerId: src.layer === 'common' ? 'state-profiles.common' : `state-profiles.${state}`,
        ref: src.layer === 'state' && key === 'law.deviationProcedure' ? String(v) : p.ref,
        verified: p.verified,
        value: v,
      };
      if (p.url) e.url = p.url;
      if (p.level) e.level = p.level;
      chain.push(e);
    }
  }
  if (!chain.length) return null;
  let value: unknown;
  if (spec.merge) {
    value = {};
    for (const e of chain) if (e.value && typeof e.value === 'object') value = { ...(value as object), ...(e.value as object) };
  } else {
    value = (chain[chain.length - 1] as ProvenanceEntry).value;
  }
  const top = chain[chain.length - 1] as ProvenanceEntry;
  const out: ResolvedParam = {
    key,
    value: value as ResolvedParam['value'],
    category: spec.cat,
    source: top.source,
    ref: top.ref,
    verified: chain.every((e) => e.verified),
    chain: [...chain].reverse(),
  };
  if (top.url) out.url = top.url;
  if (top.level) out.level = top.level;
  return out;
}

/** Plain-data resolved profile built from the real JSON files (stub of rules/profile.resolveProfile). */
export function makeProfileData(state: StateId = 'SN', mode: Mode = 'standard', funding: FundingId = fundingOf(state)): ResolvedProfileData {
  const params: ResolvedProfileData['params'] = {};
  const gaps: ResolvedProfileData['gaps'] = [];
  for (const key of (Object.keys(PARAM_SPECS) as ParamKey[]).sort()) {
    const res = resolveOne(key, PARAM_SPECS[key], state, funding);
    if (res) (params as Record<string, ResolvedParam>)[key] = res;
    else gaps.push({ key, usedByRules: [], message_de: 'Profilwert fehlt – Regel nicht prüfbar' });
  }
  const hash = hashHex({ state, funding, mode, params: Object.fromEntries(Object.entries(params).map(([kk, v]) => [kk, v?.value ?? null])) });
  return { id: `${state}|${funding}|${mode}|${hash}`, hash, state, funding, mode, params, ruleOverrides: {}, deviations: {}, gaps, warnings_de: [] };
}

function viewOf(data: ResolvedProfileData, onRead?: (k: ParamKey) => void): ProfileView {
  const params = data.params as Record<string, ResolvedParam | undefined>;
  const view: ProfileView = {
    data,
    mode: data.mode,
    state: data.state,
    get<K extends ParamKey>(key: K): ParamValueMap[K] {
      onRead?.(key);
      const p = params[key];
      if (!p) throw new ProfileMissingError(key);
      return p.value as ParamValueMap[K];
    },
    tryGet<K extends ParamKey>(key: K): ParamValueMap[K] | undefined {
      onRead?.(key);
      return params[key]?.value as ParamValueMap[K] | undefined;
    },
    prov<K extends ParamKey>(key: K): ResolvedParam<K> {
      const p = params[key];
      if (!p) throw new ProfileMissingError(key);
      return p as unknown as ResolvedParam<K>;
    },
    has(key: ParamKey): boolean {
      return params[key] !== undefined;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- signature fixed by model.ts
    mm(key: ParamKey, pick?: (v: any) => number): number {
      const v = view.get(key);
      const n = pick ? pick(v) : v;
      if (typeof n !== 'number') throw new TypeError(`ProfileView.mm: ${key} ist keine Zahl`);
      return mm(n);
    },
    room(type: RoomType) {
      const spec = view.get('design.rooms')[type] as RoomSpec;
      const bf = data.mode !== 'standard';
      return {
        ...spec,
        effMinWidth: bf && spec.minWidthBF !== undefined ? spec.minWidthBF : spec.minWidth,
        effMinArea: bf && spec.minAreaBF !== undefined ? spec.minAreaBF : spec.minArea,
      };
    },
    refs(keys: ParamKey[]): ParamRef[] {
      return keys
        .filter((kk) => params[kk])
        .map((kk) => {
          const p = params[kk] as ResolvedParam;
          const ref: ParamRef = { key: kk, ref: p.ref, verified: p.verified, source: p.source };
          if (p.url) ref.url = p.url;
          if (p.level) ref.level = p.level;
          return ref;
        });
    },
    track(stage: Stage): TrackedProfileView {
      const reads = new Set<ParamKey>();
      const inner = viewOf(data, (kk) => {
        reads.add(kk);
        onRead?.(kk);
      });
      const sorted = () => [...reads].sort();
      return {
        ...inner,
        stage,
        reads: sorted,
        subsetHash: () => hashHex(sorted().map((kk) => [kk, params[kk]?.value ?? null])),
        track: (st: Stage) => view.track(st),
      };
    },
  };
  return view;
}

/**
 * ProfileView from the real JSON files. STUB of rules/profile.profileView(resolveProfile(...)) with the
 * sources of module-contracts §6 – no project overrides, no rule overrides.
 * TODO(A2): switch to `@/rules` (resolveProfile + profileView) once A2's resolver is stable.
 */
export function makeProfileView(state: StateId = 'SN', mode: Mode = 'standard', funding: FundingId = fundingOf(state)): ProfileView {
  return viewOf(makeProfileData(state, mode, funding));
}

// =====================================================================================================================
// 3. Plate 25 × 13 (G1)
// =====================================================================================================================

const OUTER_WALL = 350;
const INNER: Rect = R(350, 350, 24650, 12650);

const FACADE_IDS = { S: 'fac:0', E: 'fac:1', N: 'fac:2', W: 'fac:3' } as const;

function facadeEdges(): FacadeEdge[] {
  const half = OUTER_WALL / 2;
  const mk = (side: 'S' | 'E' | 'N' | 'W', idx: number, seg: Segment, az: number, sector: FacadeEdge['sector'], weight: number, sun: number, kind: FacadeEdge['kind'], tags: FacadeTag[]): FacadeEdge => ({
    id: FACADE_IDS[side], seg, outwardAzimuth: az, sector, tags, sunHours: sun, orientationWeight: weight, kind, sourceEdgeIndex: idx, approximated: false,
  });
  // wall-axis segments, CCW ring order
  return [
    mk('S', 0, { a: P(half, half), b: P(25000 - half, half) }, 180, 'S', 1.0, 8, 'facade', []),
    mk('E', 1, { a: P(25000 - half, half), b: P(25000 - half, 13000 - half) }, 90, 'E', 0.6, 5, 'gable', []),
    mk('N', 2, { a: P(25000 - half, 13000 - half), b: P(half, 13000 - half) }, 0, 'N', 0.4, 0, 'facade', ['noisy']),
    mk('W', 3, { a: P(half, 13000 - half), b: P(half, half) }, 270, 'W', 0.6, 5, 'gable', []),
  ];
}

/** PlateContext of G1 (one arm, inner 24 300 × 12 300, north facade noisy). */
export function makePlate25x13(): PlateContext {
  const input = makeGenInput('G1-Z2-25x13', 'SN');
  const outlineLocal = poly([[0, 0], [25000, 0], [25000, 13000], [0, 13000]]);
  const arm: Arm = {
    id: 'arm:0',
    rect: { ...INNER },
    longAxis: 'x',
    length: rectWidth(INNER),
    depth: rectHeight(INNER),
    facades: { lo: [FACADE_IDS.S], hi: [FACADE_IDS.N], endLo: [FACADE_IDS.W], endHi: [FACADE_IDS.E] },
    endOpen: { lo: true, hi: true },
    typologyCandidates: ['Zweispaenner', 'Dreispaenner'],
  };
  return {
    input,
    frameRotationDeg: 0,
    frameOrigin: P(0, 0),
    outlineLocal,
    innerLocal: rectToPolygon(INNER),
    bbox: R(0, 0, 25000, 13000),
    isRectilinear: true,
    facades: facadeEdges(),
    arms: [arm],
    joints: [],
    shapeClass: 'bar',
    nufEstimate: m2(areaMm2(INNER) * 0.85),
    approximationLoss: 0,
    fixedCoresLocal: [],
    fixedShaftsLocal: [],
    warnings: [],
  };
}

// =====================================================================================================================
// 4. Skeleton Z2, core at the north facade
// =====================================================================================================================

const CORE_RECT: Rect = R(11150, 7650, 13850, 12650);
const STAIR_RECT: Rect = R(11150, 9150, 13850, 12650);
const LANDING_RECT: Rect = R(11150, 7650, 13850, 9150);
const CORE_ID = 'core:0';
const LANDING_ID = 'circ:landing:0';

function coreBaustein(): CoreBaustein {
  // core frame: origin bottom-left, facade side = S (the core is rotated by 180° into the floor: facade = N)
  return {
    id: 'cb:stair2',
    kind: 'stair2',
    w: 2700,
    d: 5000,
    stair: R(0, 0, 2700, 3500),
    flightWidth: 1000,
    risers: 18,
    landing: R(0, 3500, 2700, 5000),
    shafts: [],
    needsFacade: true,
    smokeVentTop: true,
    refs: ['A-16', 'A-17', '§ 34 SächsBO'],
  };
}

function corePlacement(): CorePlacement {
  // rotation by 180° (d4 = 2): (x, y) → (−x, −y), then translate to the core rect
  const transform: Transform2 = { d4: 2, tx: 13850, ty: 12650 };
  return {
    id: CORE_ID,
    armId: 'arm:0',
    baustein: coreBaustein(),
    transform,
    rect: { ...CORE_RECT },
    landing: { ...LANDING_RECT },
    position: 'facadeNorth',
    fixed: false,
  };
}

function floorGraphTemplateZ2(): FloorGraph {
  const nodes: GraphNode[] = [
    { id: 'STAIR:core:0', type: 'STAIR', at: P(12500, 10900) },
    { id: LANDING_ID, type: 'LANDING', at: P(12500, 8400) },
    { id: 'UNIT:slot:0', type: 'UNIT', at: P(5750, 6500) },
    { id: 'UNIT:slot:1', type: 'UNIT', at: P(19250, 6500) },
  ];
  const edges: GraphEdge[] = [
    { id: 'fe:0', a: 'STAIR:core:0', b: LANDING_ID, kind: 'open', path: [P(12500, 10900), P(12500, 8400)] },
    { id: 'fe:1', a: LANDING_ID, b: 'UNIT:slot:0', kind: 'entrance', path: [P(12500, 8400), P(11150, 8400), P(5750, 6500)] },
    { id: 'fe:2', a: LANDING_ID, b: 'UNIT:slot:1', kind: 'entrance', path: [P(12500, 8400), P(13850, 8400), P(19250, 6500)] },
  ];
  return { nodes, edges, typology: 'Zweispaenner', coreDegrees: { [CORE_ID]: 2 } };
}

/** Skeleton Zweispänner with one stair2 core at the (noisy) north facade, Hinterzone split to both units. */
export function makeSkeletonZ2(): Skeleton {
  const key = 'Zweispaenner|facadeNorth|stair2|splitBoth';
  const circulation: CirculationSpace[] = [{ id: LANDING_ID, kind: 'LANDING', rect: { ...LANDING_RECT }, coreId: CORE_ID }];
  return {
    id: makeId('sk', hashHex(key)),
    key,
    typologyByArm: { 'arm:0': 'Zweispaenner' },
    cores: [corePlacement()],
    circulation,
    behindCore: { [CORE_ID]: 'splitBoth' },
    floorGraphTemplate: floorGraphTemplateZ2(),
    upperBound: 0.82,
    trace: [
      trace('skeleton', 'TYPOLOGY_BY_DEPTH', 'Zweispänner, weil d = 12,30 m ≤ 14,00 m (A-14)', ['A-14'], { depth: 12300 }),
      trace('skeleton', 'CORE_POSITION', 'Kern an der lärmseitigen Nordfassade mit Fenster ≥ 0,5 m² je Geschoss (A-16)', ['A-16', 'D-05']),
    ],
  };
}

// =====================================================================================================================
// 5. Slot context 3Zi (U1, left slot) and unit layout
// =====================================================================================================================

const SLOT_IDS = ['slot:0', 'slot:1'] as const;
/** slot-local → LOCAL of U1 */
const U1_TO_FLOOR: Transform2 = { d4: 0, tx: 350, ty: 350 };
/** LOCAL mirror at x = 12 500 (U1 → U2) */
const MIRROR_U2: Transform2 = { d4: 4, tx: 25000, ty: 0 };

/** U1 in slot-local coordinates (box 0..12 150 × 0..12 300). */
const U1 = {
  box: R(0, 0, 12150, 12300),
  main: R(0, 0, 10800, 12300),
  annex: R(10800, 0, 12150, 7300),
  coreVoid: R(10800, 7300, 12150, 12300),
  shaft: R(9150, 4250, 9750, 6700),
  entry: { lo: 7300, hi: 8800 } as Interval,
};

const qKey = (x: number) => Math.round(x / 125);

/**
 * Canonical encoding (architektur-generator §4.7): ENTRY on S first, then the day side preferably on N, then the
 * lexicographically smallest quantised geometry. Fixture version of gen/floor/context (A4).
 */
function encodeContext(ctx: Pick<SlotContext, 'box' | 'voids' | 'labels' | 'unitType' | 'mode' | 'kind' | 'typology' | 'entry' | 'daySide'>, t: Transform2): string {
  const entryRank = ({ S: 0, W: 1, N: 2, E: 3 } as const)[applySide(t, ctx.entry.side)];
  const dayRank = ({ N: 0, W: 1, E: 2, S: 3 } as const)[applySide(t, ctx.daySide)];
  const rr = (x: Rect) => {
    const y = applyD4Rect(t, x);
    return [qKey(y.x0), qKey(y.y0), qKey(y.x1), qKey(y.y1)];
  };
  const sideOf = (sd: BoxSide | null) => (sd === null ? '-' : ({ S: 0, W: 1, N: 2, E: 3 } as const)[sd]);
  return `${entryRank}${dayRank}|` + stableStringify({
    t: [ctx.unitType, ctx.mode, ctx.kind, ctx.typology],
    box: rr(ctx.box),
    voids: ctx.voids.map(rr).sort(),
    labels: ctx.labels
      .map((l) => [l.kind, sideOf(l.side === null ? null : applySide(t, l.side)), l.rect ? rr(l.rect) : null, l.sector ?? '', (l.tags ?? []).join('+')])
      .map((x) => JSON.stringify(x))
      .sort(),
  });
}

function applySide(t: Transform2, sd: BoxSide): BoxSide {
  const n = applyD4Point({ d4: t.d4, tx: 0, ty: 0 }, sd === 'S' ? P(0, -1) : sd === 'N' ? P(0, 1) : sd === 'W' ? P(-1, 0) : P(1, 0));
  return n.y === -1 ? 'S' : n.y === 1 ? 'N' : n.x === -1 ? 'W' : 'E';
}

function slotLabelsU1(): BoundaryLabel[] {
  const labels: BoundaryLabel[] = [
    { id: 'lbl:fac:S', kind: 'FACADE', side: 'S', interval: { lo: 0, hi: 12150 }, facadeId: FACADE_IDS.S, azimuth: 180, sector: 'S', tags: [], weight: 1.0, sunHours: 8, best: true },
    { id: 'lbl:fac:N', kind: 'FACADE', side: 'N', interval: { lo: 0, hi: 10800 }, facadeId: FACADE_IDS.N, azimuth: 0, sector: 'N', tags: ['noisy'], weight: 0.4, sunHours: 0, best: false },
    { id: 'lbl:fac:W', kind: 'FACADE', side: 'W', interval: { lo: 0, hi: 12300 }, facadeId: FACADE_IDS.W, azimuth: 270, sector: 'W', tags: [], weight: 0.6, sunHours: 5, best: false },
    { id: 'lbl:party:E', kind: 'PARTY', side: 'E', interval: { lo: 0, hi: 7300 }, neighbourSlotId: SLOT_IDS[1], acousticWeight: 1.0 },
    // notch edges: side = outward direction of the unit edge (the edge lies on the void boundary, see entry.local)
    { id: 'lbl:entry', kind: 'ENTRY', side: 'E', interval: { ...U1.entry } },
    { id: 'lbl:landing:E', kind: 'LANDING', side: 'E', interval: { lo: 7300, hi: 8800 } },
    { id: 'lbl:landing:N', kind: 'LANDING', side: 'N', interval: { lo: 10800, hi: 12150 } },
    { id: 'lbl:stair', kind: 'CORE_STAIR', side: 'E', interval: { lo: 8800, hi: 12300 }, acousticWeight: 1.5 },
    { id: 'lbl:shaft', kind: 'SHAFT', side: null, interval: { lo: U1.shaft.x0, hi: U1.shaft.x1 }, rect: { ...U1.shaft } },
    { id: 'lbl:void:core', kind: 'VOID', side: null, interval: { lo: U1.coreVoid.x0, hi: U1.coreVoid.x1 }, rect: { ...U1.coreVoid } },
    { id: 'lbl:void:shaft', kind: 'VOID', side: null, interval: { lo: U1.shaft.x0, hi: U1.shaft.x1 }, rect: { ...U1.shaft } },
  ];
  const sideRank = (sd: BoxSide | null) => (sd === null ? -1 : ({ S: 0, W: 1, N: 2, E: 3 } as const)[sd]);
  return labels.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || sideRank(a.side) - sideRank(b.side) || a.interval.lo - b.interval.lo);
}

/**
 * SlotContext of U1: dual, Zweispänner, 3Zi, main rect 10 800 × 12 300 plus annex 1 350 × 7 300 behind the
 * core (box 12 150 × 12 300, voids = core notch + unit shaft). Entry from the landing on the main rect's east
 * edge (notch boundary, y 7 300..8 800).
 */
export function makeSlotContext3Zi(): SlotContext {
  const input = makeGenInput('G1-Z2-25x13', 'SN');
  const labels = slotLabelsU1();
  const core = {
    unitType: '3Zi' as const, mode: 'standard' as const, kind: 'dual' as const, typology: 'Zweispaenner' as const,
    box: { ...U1.box }, voids: [{ ...U1.coreVoid }, { ...U1.shaft }], labels,
    entry: { side: 'E' as const, interval: { ...U1.entry }, from: LANDING_ID }, daySide: 'S' as const,
  };
  const P0 = makeProfileView('SN').track('slotContext');
  P0.get('design.rooms');
  P0.get('law.window.ratio');
  const subset = P0.subsetHash();
  const canon = canonicalD4(core.box, (t) => encodeContext(core, t));
  const cacheKey = `ctx:${hashHex([canon.key, subset])}`;
  const positionsS = axisPositions(350, 12500, 0, AXIS_GRID_PREFERRED_MM).map((x) => x - 350);
  const positionsN = axisPositions(350, 11150, 0, AXIS_GRID_PREFERRED_MM).map((x) => x - 350);
  return {
    slotId: SLOT_IDS[0],
    unitType: '3Zi',
    persons: 3,
    rooms: 3,
    mode: 'standard',
    kind: 'dual',
    typology: 'Zweispaenner',
    box: core.box,
    voids: core.voids,
    labels,
    entry: core.entry,
    daySide: core.daySide,
    nightSide: 'W',
    facadeAxisGrid: [
      { side: 'S', positions: positionsS },
      { side: 'N', positions: positionsN },
    ],
    targetArea: 72,
    areaBand: [65, 75],
    toFloor: { ...U1_TO_FLOOR },
    cacheKey,
    toCanonical: canon.t,
    seed: deriveSeed(input.seed, cacheKey),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// U1 room layout (slot-local), guillotine tree
// ---------------------------------------------------------------------------------------------------------------------

interface TreeSpec {
  rect: Rect;
  cut?: { axis: 'x' | 'y'; at: number; lo: TreeSpec; hi: TreeSpec };
  tag?: string;
}

const leaf = (rc: Rect, tag: string): TreeSpec => ({ rect: rc, tag });
const cutT = (rc: Rect, axis: 'x' | 'y', at: number, lo: (r: Rect) => TreeSpec, hi: (r: Rect) => TreeSpec): TreeSpec => {
  const a = axis === 'x' ? R(rc.x0, rc.y0, at, rc.y1) : R(rc.x0, rc.y0, rc.x1, at);
  const b = axis === 'x' ? R(at, rc.y0, rc.x1, rc.y1) : R(rc.x0, at, rc.x1, rc.y1);
  return { rect: rc, cut: { axis, at, lo: lo(a), hi: hi(b) } };
};

/**
 * Layout (slot-local): south band (y 0..6 700): w 0..6 250, k+e 6 250..9 150 (+ 9 150..12 150 × 0..4 250),
 * shaft void 9 150..9 750 × 4 250..6 700, b 9 750..12 150 × 4 250..6 700; middle band (6 700..8 800): s-part
 * 0..2 250, d 2 250..10 800 (+ annex top 10 800..12 150 × 6 700..7 300); north band (8 800..12 300):
 * s 0..4 500, z1 4 500..9 000, a 9 000..10 800.
 */
function treeU1(): TreeSpec {
  return cutT(U1.box, 'x', 10800,
    (main) => cutT(main, 'y', 6700,
      (south) => cutT(south, 'x', 6250,
        (r1) => leaf(r1, 'w'),
        (r2) => cutT(r2, 'x', 9150,
          (r3) => leaf(r3, 'k+e'),
          (r4) => cutT(r4, 'y', 4250,
            (r5) => leaf(r5, 'k+e'),
            (r6) => cutT(r6, 'x', 9750, (r7) => leaf(r7, ''), (r8) => leaf(r8, 'b'))))),
      (north) => cutT(north, 'y', 8800,
        (mid) => cutT(mid, 'x', 2250, (r1) => leaf(r1, 's'), (r2) => leaf(r2, 'd')),
        (top) => cutT(top, 'x', 4500,
          (r1) => leaf(r1, 's'),
          (r2) => cutT(r2, 'x', 9000, (r3) => leaf(r3, 'z1'), (r4) => leaf(r4, 'a'))))),
    (annex) => cutT(annex, 'y', 7300,
      (lo) => cutT(lo, 'y', 4250,
        (r1) => leaf(r1, 'k+e'),
        (r2) => cutT(r2, 'y', 6700, (r3) => leaf(r3, 'b'), (r4) => leaf(r4, 'd'))),
      (hi) => leaf(hi, '')));
}

const TAG_TYPES: Record<string, RoomType> = { w: 'WOHNEN', 'k+e': 'KUECHE', b: 'BAD', d: 'DIELE', s: 'SCHLAFEN', z1: 'ZIMMER', a: 'ABSTELL' };
const MERGED: Record<string, string[]> = { 'k+e': ['k', 'e'] };

/** Merges rects sharing a full edge (same span) – keeps L-rooms at ≤ 2 rects where possible. */
function mergeRects(rs: Rect[]): Rect[] {
  const out = rs.map((x) => ({ ...x }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i] as Rect;
        const b = out[j] as Rect;
        let m: Rect | null = null;
        if (a.y0 === b.y0 && a.y1 === b.y1 && (a.x1 === b.x0 || b.x1 === a.x0)) m = R(Math.min(a.x0, b.x0), a.y0, Math.max(a.x1, b.x1), a.y1);
        else if (a.x0 === b.x0 && a.x1 === b.x1 && (a.y1 === b.y0 || b.y1 === a.y0)) m = R(a.x0, Math.min(a.y0, b.y0), a.x1, Math.max(a.y1, b.y1));
        if (m) {
          out.splice(j, 1);
          out[i] = m;
          changed = true;
          break outer;
        }
      }
    }
  }
  return out.sort((a, b) => areaMm2(b) - areaMm2(a) || a.y0 - b.y0 || a.x0 - b.x0);
}

function leavesOf(t: TreeSpec, out: { rect: Rect; tag: string }[] = []): { rect: Rect; tag: string }[] {
  if (t.cut) {
    leavesOf(t.cut.lo, out);
    leavesOf(t.cut.hi, out);
  } else out.push({ rect: t.rect, tag: t.tag ?? '' });
  return out;
}

function roomRectsU1(): RoomRect[] {
  const byTag = new Map<string, Rect[]>();
  for (const l of leavesOf(treeU1())) {
    if (!l.tag) continue;
    const arr = byTag.get(l.tag) ?? [];
    arr.push(l.rect);
    byTag.set(l.tag, arr);
  }
  return [...byTag.keys()].sort().map((tag) => {
    const rr: RoomRect = { tag, type: TAG_TYPES[tag] as RoomType, rects: mergeRects(byTag.get(tag) as Rect[]) };
    if (MERGED[tag]) rr.mergedTags = [...(MERGED[tag] as string[])];
    return rr;
  });
}

/** Contract intents of the 3Zi Diele-Hub instance (k+e|w). */
function intents3Zi(): DoorIntent[] {
  return [
    { a: 'd', b: 'EXT', kind: 'entrance' },
    { a: 'd', b: 'w', kind: 'door' },
    { a: 'd', b: 's', kind: 'door' },
    { a: 'd', b: 'z1', kind: 'door' },
    { a: 'd', b: 'b', kind: 'door' },
    { a: 'd', b: 'a', kind: 'door' },
    { a: 'k+e', b: 'w', kind: 'open' },
    { a: 'w', b: 'f', kind: 'door' },
    { a: 'b', b: 'SHAFT', kind: 'adjShaft' },
    { a: 'k+e', b: 'SHAFT', kind: 'adjShaft' },
  ];
}

// =====================================================================================================================
// 6. Certified instance 3Zi (k+e|w, Diele hub)
// =====================================================================================================================

const ZONE_OF: Partial<Record<UnitNodeType, Zone>> = {
  EXT: 'circulation', DIELE: 'circulation', FLUR: 'circulation', WOHNEN: 'day', KUECHE: 'day', ESSEN: 'day',
  WOHNKUECHE: 'day', KOCHNISCHE: 'day', SCHLAFEN: 'night', ZIMMER: 'night', BAD: 'night', WC: 'service',
  ABSTELL: 'service', FREISITZ: 'outdoor', SCHACHT: 'core', SCHALTZIMMER: 'night',
};

/** Space-syntax metrics by BFS (depth, TD, MD, RA, RRA, integration, control value). */
export function computeSyntax(nodes: { id: string; type: UnitNodeType }[], edges: { a: string; b: string }[], root: string): SpaceSyntaxMetrics {
  const ids = nodes.map((n) => n.id).sort();
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) {
    adj.get(e.a)?.push(e.b);
    adj.get(e.b)?.push(e.a);
  }
  for (const v of adj.values()) v.sort();
  const kN = ids.length;
  const dk = kN > 2 ? (2 * (kN * (Math.log2((kN + 2) / 3) - 1) + 1)) / ((kN - 1) * (kN - 2)) : 1;
  const bfs = (src: string) => {
    const d = new Map<string, number>([[src, 0]]);
    const q = [src];
    while (q.length) {
      const u = q.shift() as string;
      for (const v of adj.get(u) ?? []) if (!d.has(v)) {
        d.set(v, (d.get(u) as number) + 1);
        q.push(v);
      }
    }
    return d;
  };
  const fromRoot = bfs(root);
  const perNode: Record<string, SpaceSyntaxNode> = {};
  for (const id of ids) {
    const d = bfs(id);
    let TD = 0;
    for (const x of d.values()) TD += x;
    const MD = kN > 1 ? TD / (kN - 1) : 0;
    const RA = kN > 2 ? (2 * (MD - 1)) / (kN - 2) : 0;
    const RRA = dk > 0 ? RA / dk : 0;
    let CV = 0;
    for (const v of adj.get(id) ?? []) CV += 1 / Math.max(1, (adj.get(v) ?? []).length);
    perNode[id] = {
      depth: fromRoot.get(id) ?? -1,
      TD,
      MD: roundScore(MD),
      RA: roundScore(RA),
      RRA: roundScore(RRA),
      integration: RRA > 0 ? roundScore(1 / RRA) : 0,
      CV: roundScore(CV),
    };
  }
  const zoneOf = (id: string) => ZONE_OF[(nodes.find((n) => n.id === id) as { type: UnitNodeType }).type];
  const cyc = (filter: (id: string) => boolean) => {
    const vs = ids.filter(filter);
    const es = edges.filter((e) => filter(e.a) && filter(e.b));
    if (!vs.length) return 0;
    // components via union-find
    const parent = new Map(vs.map((v) => [v, v]));
    const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x) as string));
    for (const e of es) parent.set(find(e.a), find(e.b));
    const comps = new Set(vs.map(find)).size;
    return es.length - vs.length + comps;
  };
  const m = edges.length;
  let Q = 0;
  if (m > 0) {
    const deg = (id: string) => (adj.get(id) ?? []).length;
    for (const a of ids) for (const b of ids) {
      if (zoneOf(a) !== zoneOf(b)) continue;
      const A = edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)) ? 1 : 0;
      Q += A - (deg(a) * deg(b)) / (2 * m);
    }
    Q /= 2 * m;
  }
  // Spearman between integration rank and target order (circulation > day > night > service > outdoor)
  const target: Zone[] = ['circulation', 'day', 'night', 'service', 'outdoor', 'core'];
  const scored = ids.map((id) => ({ id, integ: (perNode[id] as SpaceSyntaxNode).integration, t: target.indexOf(zoneOf(id) ?? 'core') }));
  const rank = (vals: number[]) => {
    const order = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const rk = new Array<number>(vals.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && (order[j + 1] as { v: number }).v === (order[i] as { v: number }).v) j++;
      for (let q = i; q <= j; q++) rk[(order[q] as { i: number }).i] = (i + j) / 2;
      i = j + 1;
    }
    return rk;
  };
  const ra = rank(scored.map((x) => -x.integ));
  const rb = rank(scored.map((x) => x.t));
  const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += ((ra[i] as number) - ma) * ((rb[i] as number) - mb);
    da += ((ra[i] as number) - ma) ** 2;
    db += ((rb[i] as number) - mb) ** 2;
  }
  let meanDepth = 0;
  for (const v of fromRoot.values()) meanDepth += v;
  meanDepth = kN > 1 ? meanDepth / (kN - 1) : 0;
  return {
    root,
    perNode,
    meanDepth: roundScore(meanDepth),
    cyclomatic: cyc(() => true),
    cyclomaticDay: cyc((id) => zoneOf(id) === 'day'),
    cyclomaticNight: cyc((id) => zoneOf(id) === 'night'),
    modularityQ: roundScore(Q),
    integrationSpearman: da > 0 && db > 0 ? roundScore(num / Math.sqrt(da * db)) : 0,
  };
}

function edgeSig(edges: { a: string; b: string; kind: string }[]): string {
  return edges
    .map((e) => (e.a < e.b ? `${e.a}-${e.b}:${e.kind}` : `${e.b}-${e.a}:${e.kind}`))
    .sort()
    .join('|');
}

/**
 * CertifiedInstance 3Zi `k+e|w` with Diele hub (no FLUR, ABSTELL included, no soft ring).
 * NOTE: `wlHash` is a fixture hash (FNV over the typed edge signature), not graph/canon.wlHash – compare by
 * `edgeSignature`/`mergePattern`, not by recomputing the WL hash.
 */
export function makeCertifiedInstance3Zi(): CertifiedInstance {
  const nodes: GraphInstanceNode[] = [
    { id: 'a', type: 'ABSTELL', members: ['a'] },
    { id: 'b', type: 'BAD', members: ['b'] },
    { id: 'd', type: 'DIELE', members: ['d'] },
    { id: 'ext', type: 'EXT', members: ['ext'] },
    { id: 'f', type: 'FREISITZ', members: ['f'] },
    { id: 'k+e', type: 'KUECHE', members: ['k', 'e'] },
    { id: 's', type: 'SCHLAFEN', members: ['s'] },
    { id: 'w', type: 'WOHNEN', members: ['w'] },
    { id: 'z1', type: 'ZIMMER', members: ['z1'] },
  ];
  const accessEdges: GraphInstanceEdge[] = [
    { a: 'ext', b: 'd', kind: 'entrance' },
    { a: 'd', b: 'w', kind: 'door' },
    { a: 'd', b: 's', kind: 'door' },
    { a: 'd', b: 'z1', kind: 'door' },
    { a: 'd', b: 'b', kind: 'door' },
    { a: 'd', b: 'a', kind: 'door' },
    { a: 'k+e', b: 'w', kind: 'open' },
    { a: 'w', b: 'f', kind: 'door' },
  ];
  const signature = edgeSig(accessEdges);
  const typedSig = stableStringify({ n: nodes.map((n) => [n.id, n.type]), e: signature });
  const wlHash = hashHex(typedSig);
  const syntax = computeSyntax(nodes, accessEdges, 'ext');
  const depthByNode: Record<string, number> = {};
  for (const n of nodes) depthByNode[n.id] = (syntax.perNode[n.id] as SpaceSyntaxNode).depth;
  return {
    id: `3Zi#${wlHash}`,
    unitType: '3Zi',
    nodes,
    accessEdges,
    shaftAdjacent: ['b', 'k+e'],
    choices: { fl: 'excl', k: 'merge:e', ring: 'off', 'd|fl→s': 'd', 'd|fl→z1': 'd', 'd|fl→b': 'd', a: 'incl', 'd-w': 'door', 'd-a': 'door' },
    mergePattern: 'k+e|w',
    wlHash,
    graphSoft: 0.85,
    certified: true,
    depthByNode,
    edgeSignature: signature,
    profileHash: makeProfileData('SN').hash,
    baselineSyntax: syntax,
  };
}

// =====================================================================================================================
// 7. Unit derivation 3Zi (tree + cuts) – coordinates in the canonical frame of the context's cacheKey
// =====================================================================================================================

function buildTree(spec: TreeSpec, t: Transform2): { tree: GuillotineTree; cuts: CutVar[] } {
  const nodes: Record<string, GTreeNode> = {};
  const cuts: CutVar[] = [];
  let n = 0;
  const swap = t.d4 % 2 === 1;
  const walk = (s: TreeSpec, depth: number): string => {
    const id = `n${n++}`;
    const rc = applyD4Rect(t, s.rect);
    if (!s.cut) {
      nodes[id] = { id, kind: 'leaf', rect: rc, tag: s.tag ?? '', ruleId: s.tag ? `room:${s.tag}` : 'void' };
      return id;
    }
    const lo = walk(s.cut.lo, depth + 1);
    const hi = walk(s.cut.hi, depth + 1);
    const axis = (s.cut.axis === 'x') !== swap ? 'x' : 'y';
    const p = applyD4Point(t, s.cut.axis === 'x' ? P(s.cut.at, s.rect.y0) : P(s.rect.x0, s.cut.at));
    const value = axis === 'x' ? p.x : p.y;
    const loC = axis === 'x' ? rc.x0 : rc.y0;
    const hiC = axis === 'x' ? rc.x1 : rc.y1;
    const cutVarId = `c${cuts.length}`;
    cuts.push({ id: cutVarId, axis, value, lo: loC + 125, hi: hiC - 125, depth });
    // children ordered lo side → hi side in the target frame
    const loRect = (nodes[lo] as GTreeNode).rect;
    const ordered: [string, string] = (axis === 'x' ? loRect.x0 : loRect.y0) === loC ? [lo, hi] : [hi, lo];
    nodes[id] = { id, kind: 'cut', rect: rc, axis, cutVarId, children: ordered, ruleId: 'split' };
    return id;
  };
  const rootId = walk(spec, 0);
  return { tree: { rootId, nodes }, cuts };
}

/** UnitDerivation of U1 with guillotine tree and cut variables (canonical frame of makeSlotContext3Zi().cacheKey). */
export function makeDerivation3Zi(): UnitDerivation {
  const ctx = makeSlotContext3Zi();
  const inst = makeCertifiedInstance3Zi();
  const t = ctx.toCanonical;
  const { tree, cuts } = buildTree(treeU1(), t);
  const rooms = roomRectsU1().map((rr) => ({ ...rr, rects: rr.rects.map((x) => applyD4Rect(t, x)) }));
  const costTerms = { area: 0.12, aspect: 0.05, daylight: 0.03, furniture: 0.04 };
  return {
    id: makeId('der', ctx.cacheKey, 'Z2-3Zi-DIELE_MZ-a', 0),
    cacheKey: ctx.cacheKey,
    patternId: 'Z2-3Zi-DIELE_MZ-a',
    instanceId: inst.id,
    synthesizer: 'pattern',
    rooms,
    tree,
    cuts,
    intents: intents3Zi(),
    cost: roundScore(Object.values(costTerms).reduce((a, b) => a + b, 0)),
    costTerms,
    repair: { movedL1: 0, nodes: 1 },
    trace: [trace('derive', 'PATTERN_APPLIED', 'Muster Z2-3Zi-DIELE_MZ-a: Diele als Verteiler in der Mittelzone (C-H1, D-01)', ['C-H1', 'D-01'])],
  };
}

// =====================================================================================================================
// 8. Detailed floor Z2 (2 units, doors, windows, walls)
// =====================================================================================================================

const WALL_T: Record<WallKind, number> = { outer: 350, party: 250, core: 250, inner: 100, shaft: 100, gallery: 250, parapet: 150 };
const LABEL_DE: Record<RoomType, string> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Kochen/Essen', KOCHNISCHE: 'Kochnische',
  SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer', SCHALTZIMMER: 'Schaltzimmer', DIELE: 'Diele', FLUR: 'Flur', BAD: 'Bad',
  WC: 'WC', ABSTELL: 'Abstellraum', FREISITZ: 'Loggia', SCHACHT: 'Schacht',
};

function mapT(t: Transform2) {
  return {
    rect: (x: Rect) => applyD4Rect(t, x),
    pt: (p: Vec2) => applyD4Point(t, p),
    seg: (sg: Segment): Segment => {
      const a = applyD4Point(t, sg.a);
      const b = applyD4Point(t, sg.b);
      // keep segments ascending (left→right / bottom→top)
      return a.x < b.x || (a.x === b.x && a.y <= b.y) ? { a, b } : { a: b, b: a };
    },
  };
}

function segLen(sg: Segment): number {
  return Math.abs(sg.b.x - sg.a.x) + Math.abs(sg.b.y - sg.a.y);
}

function midpoint(sg: Segment): Vec2 {
  return P(Math.round((sg.a.x + sg.b.x) / 2 / 125) * 125, Math.round((sg.a.y + sg.b.y) / 2 / 125) * 125);
}

/** Longest shared segment between any rect pair of two rooms (LOCAL). */
function longestShared(a: Rect[], b: Rect[]): Segment | null {
  let best: Segment | null = null;
  for (const x of a) for (const y of b) {
    const sg = sharedSegment(x, y);
    if (sg && (!best || segLen(sg) > segLen(best))) best = sg;
  }
  return best;
}

interface UnitBuild {
  unit: DetailedUnit;
  /** walls of the unit that belong to FloorPlan.walls (none in this fixture: shaft walls are unit walls) */
  roomIdByTag: Record<string, Id>;
}

function buildUnit(index: 0 | 1): UnitBuild {
  const uid = `unit:${index}`;
  const slotId = SLOT_IDS[index];
  const toLocal: Transform2 = index === 0 ? U1_TO_FLOOR : composeT(MIRROR_U2, U1_TO_FLOOR);
  const T = mapT(toLocal);
  const roomsSL = roomRectsU1();
  const rooms: Room[] = [];
  const roomIdByTag: Record<string, Id> = {};
  const P_SN = makeProfileView('SN');
  const facadeBox = INNER;
  for (const rr of roomsSL) {
    const id = makeId('room', uid, rr.tag);
    roomIdByTag[rr.tag] = id;
    const axisRects = rr.rects.map(T.rect).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const axisPoly = rectsToPolygon(axisRects);
    const net = insetRectilinear(axisPoly, WALL_T.inner / 2);
    const areaNet = m2(polygonArea(net));
    const spec = P_SN.room(rr.type);
    const facadeIds: Id[] = [];
    let facadeLength = 0;
    for (const [side, fid] of [['S', FACADE_IDS.S], ['N', FACADE_IDS.N], ['W', FACADE_IDS.W], ['E', FACADE_IDS.E]] as const) {
      let len = 0;
      for (const x of axisRects) {
        if (side === 'S' && x.y0 === facadeBox.y0) len += rectWidth(x);
        if (side === 'N' && x.y1 === facadeBox.y1) len += rectWidth(x);
        if (side === 'W' && x.x0 === facadeBox.x0) len += rectHeight(x);
        if (side === 'E' && x.x1 === facadeBox.x1) len += rectHeight(x);
      }
      if (len > 0) {
        facadeIds.push(fid);
        facadeLength += len;
      }
    }
    rooms.push({
      id,
      unitId: uid,
      tag: rr.tag,
      type: rr.type,
      mergedTags: rr.mergedTags ? [...rr.mergedTags] : [rr.tag],
      axisRects,
      polygonNet: net,
      areaNet,
      areaWoFlV: areaNet,
      minWidth: Math.min(...axisRects.map((x) => Math.min(rectWidth(x), rectHeight(x)) - WALL_T.inner)),
      habitable: spec.habitable,
      zone: spec.zone,
      facadeLength,
      facadeIds: facadeIds.sort(),
      label_de: LABEL_DE[rr.type],
    });
  }
  const rectsOf = (tag: string) => (rooms.find((x) => x.tag === tag) as Room).axisRects;

  // inner walls between rooms of different tags (and around the shaft)
  const walls: Wall[] = [];
  const shaftRect = T.rect(U1.shaft);
  const shaftId = makeId('shaft', uid);
  const tags = rooms.map((x) => x.tag);
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      const ta = tags[i] as string;
      const tb = tags[j] as string;
      if ((ta === 'k+e' && tb === 'w') || (ta === 'w' && tb === 'k+e')) continue; // open plan (Opening without wall)
      for (const x of rectsOf(ta)) for (const y of rectsOf(tb)) {
        const sg = sharedSegment(x, y);
        if (!sg) continue;
        walls.push({ id: makeId('wall', uid, ta, tb, walls.length), a: sg.a, b: sg.b, thickness: WALL_T.inner, kind: 'inner', sides: [roomIdByTag[ta] as Id, roomIdByTag[tb] as Id], openingIds: [] });
      }
    }
  }
  for (const room of rooms) for (const x of room.axisRects) {
    const sg = sharedSegment(x, shaftRect);
    if (sg) walls.push({ id: makeId('wall', uid, room.tag, 'shaft', walls.length), a: sg.a, b: sg.b, thickness: WALL_T.shaft, kind: 'shaft', sides: [room.id, shaftId], openingIds: [] });
  }

  const wallOn = (sg: Segment, between: [Id, Id]): Wall | undefined =>
    walls.find((w) => w.sides.includes(between[0]) && w.sides.includes(between[1]) && (w.a.x === w.b.x ? sg.a.x === w.a.x : sg.a.y === w.a.y));

  // doors
  const doors: Door[] = [];
  const openings: Opening[] = [];
  const landingDoorSeg = T.seg({ a: P(10800, U1.entry.lo), b: P(10800, U1.entry.hi) });
  const entranceDoorId = makeId('door', uid, 'entrance');
  doors.push({
    id: entranceDoorId,
    wallId: 'wall:core:0:' + (index === 0 ? 'W' : 'E'),
    between: [roomIdByTag['d'] as Id, LANDING_ID],
    center: midpoint(landingDoorSeg),
    clearWidth: 900,
    roughWidth: 1010,
    hinge: 'a',
    swing: 'in',
    swingInto: roomIdByTag['d'] as Id,
    kind: 'entrance',
    accessEdge: { a: 'ext', b: 'd' },
  });
  for (const it of intents3Zi()) {
    if (it.kind !== 'door' || it.b === 'f' || it.b === 'EXT' || it.b === 'SHAFT') continue;
    const sg = longestShared(rectsOf(it.a), rectsOf(it.b));
    if (!sg) continue;
    const between: [Id, Id] = [roomIdByTag[it.a] as Id, roomIdByTag[it.b] as Id];
    const wall = wallOn(sg, between);
    const id = makeId('door', uid, it.a, it.b);
    if (wall) wall.openingIds.push(id);
    doors.push({
      id, wallId: wall?.id ?? '', between, center: midpoint(sg), clearWidth: 800, roughWidth: 885, hinge: 'a',
      swing: it.b === 'b' ? 'out' : 'in', swingInto: it.b === 'b' ? (roomIdByTag['d'] as Id) : (roomIdByTag[it.b] as Id),
      kind: 'interior', accessEdge: { a: it.a, b: it.b },
    });
  }
  const openSeg = longestShared(rectsOf('k+e'), rectsOf('w')) as Segment;
  openings.push({ id: makeId('open', uid, 'k+e', 'w'), wallId: null, between: [roomIdByTag['k+e'] as Id, roomIdByTag['w'] as Id], seg: openSeg, width: segLen(openSeg), accessEdge: { a: 'k+e', b: 'w' } });

  // windows on facade axis grid positions (1 250 grid, phase 0) – one or two per habitable room / kitchen
  const windows: Window[] = [];
  const outerWallId = (fid: Id) => `wall:outer:${fid}`;
  for (const room of rooms) {
    if (!room.habitable && room.type !== 'KUECHE') continue;
    for (const x of room.axisRects) {
      for (const fid of room.facadeIds) {
        const onS = fid === FACADE_IDS.S && x.y0 === INNER.y0;
        const onN = fid === FACADE_IDS.N && x.y1 === INNER.y1;
        const onW = fid === FACADE_IDS.W && x.x0 === INNER.x0;
        const onE = fid === FACADE_IDS.E && x.x1 === INNER.x1;
        if (!(onS || onN || onW || onE)) continue;
        const along = onS || onN ? { lo: x.x0, hi: x.x1 } : { lo: x.y0, hi: x.y1 };
        const pos = axisPositions(along.lo + 900, along.hi - 900, 625, AXIS_GRID_PREFERRED_MM);
        const centre = pos[Math.floor(pos.length / 2)];
        if (centre === undefined) continue;
        const roughWidth = room.type === 'WOHNEN' ? 2010 : room.type === 'KUECHE' ? 1260 : 1510;
        const y = onS ? INNER.y0 - OUTER_WALL / 2 : onN ? INNER.y1 + OUTER_WALL / 2 : centre;
        const xx = onW ? INNER.x0 - OUTER_WALL / 2 : onE ? INNER.x1 + OUTER_WALL / 2 : centre;
        const az = onS ? 180 : onN ? 0 : onW ? 270 : 90;
        windows.push({
          id: makeId('win', uid, room.tag, windows.length),
          wallId: outerWallId(fid),
          roomId: room.id,
          center: P(xx, y),
          roughWidth,
          roughHeight: room.type === 'WOHNEN' ? 2260 : 1385,
          sill: room.type === 'WOHNEN' ? 0 : 900,
          azimuth: az,
          isRescue: room.type === 'SCHLAFEN' || room.type === 'ZIMMER',
          isFrenchDoor: room.type === 'WOHNEN' && onS,
          onGallery: false,
        });
      }
    }
  }

  // loggia in front of the living room on the south facade (outside the outline)
  const w = rooms.find((x) => x.tag === 'w') as Room;
  const wRect = w.axisRects[0] as Rect;
  const fz = R(wRect.x0 + 625, -1600, wRect.x0 + 625 + 3750, 0);
  const freisitz: Freisitz[] = [{ id: makeId('fs', uid), unitId: uid, kind: 'balcony', rect: fz, depth: 1600, openSides: ['S'], areaWoFlV: m2(areaMm2(fz) * 0.25), attachedRoomId: w.id }];
  doors.push({
    id: makeId('door', uid, 'w', 'f'), wallId: outerWallId(FACADE_IDS.S), between: [w.id, freisitz[0]!.id], center: P(Math.round((fz.x0 + fz.x1) / 2 / 125) * 125, INNER.y0 - OUTER_WALL / 2),
    clearWidth: 800, roughWidth: 885, hinge: 'a', swing: 'in', swingInto: w.id, kind: 'freisitz', accessEdge: { a: 'w', b: 'f' },
  });

  const probes: FurnitureProbe[] = [
    { roomId: roomIdByTag['s'] as Id, kind: 'bed', placements: [T.rect(R(1000, 9300, 2800, 11300))], pass: true, count: 2 },
    { roomId: roomIdByTag['z1'] as Id, kind: 'bed', placements: [T.rect(R(5000, 9300, 5900, 11300))], pass: true, count: 3 },
    { roomId: roomIdByTag['k+e'] as Id, kind: 'kitchenRun', placements: [T.rect(R(6350, 3650, 9050, 4250))], pass: true, count: 1 },
    { roomId: roomIdByTag['d'] as Id, kind: 'dieleFree', placements: [T.rect(R(9300, 7000, 10700, 8700))], pass: true, count: 1 },
  ];

  const unitRects = [T.rect(U1.main), T.rect(U1.annex)];
  const outline = rectsToPolygon(unitRects);
  const shaftLocal = T.rect(U1.shaft);
  const unitPoly: Polygon = { outer: outline.outer, holes: [rectToPolygon(shaftLocal).outer.slice().reverse()] };
  const inst = makeCertifiedInstance3Zi();
  const der = makeDerivation3Zi();
  const unit: DetailedUnit = {
    id: uid,
    slotId,
    unitType: '3Zi',
    persons: 3,
    mode: 'standard',
    polygon: unitPoly,
    rooms,
    walls,
    doors,
    openings,
    windows,
    freisitz,
    probes,
    entranceDoorId,
    shaftIds: [shaftId],
    patternId: der.patternId,
    instanceId: inst.id,
    synthesizer: 'pattern',
    derivationId: der.id,
    mirrored: index === 1,
    trace: [trace('detail', 'UNIT_DETAILED', `Wohnung ${index + 1}: Türen, Fenster und Wände gesetzt`, ['B-01'])],
  };
  return { unit, roomIdByTag };
}

function floorWalls(): Wall[] {
  const h = OUTER_WALL / 2;
  const outer = (fid: Id, a: Vec2, b: Vec2): Wall => ({ id: `wall:outer:${fid}`, a, b, thickness: WALL_T.outer, kind: 'outer', sides: [null, null], openingIds: [] });
  return [
    outer(FACADE_IDS.S, P(h, h), P(25000 - h, h)),
    outer(FACADE_IDS.E, P(25000 - h, h), P(25000 - h, 13000 - h)),
    outer(FACADE_IDS.N, P(25000 - h, 13000 - h), P(h, 13000 - h)),
    outer(FACADE_IDS.W, P(h, 13000 - h), P(h, h)),
    { id: 'wall:party:0', a: P(12500, 350), b: P(12500, 7650), thickness: WALL_T.party, kind: 'party', sides: ['unit:0', 'unit:1'], openingIds: [] },
    { id: 'wall:core:0:W', a: P(11150, 7650), b: P(11150, 12650), thickness: WALL_T.core, kind: 'core', sides: ['unit:0', CORE_ID], openingIds: ['door:unit:0:entrance'] },
    { id: 'wall:core:0:E', a: P(13850, 7650), b: P(13850, 12650), thickness: WALL_T.core, kind: 'core', sides: [CORE_ID, 'unit:1'], openingIds: ['door:unit:1:entrance'] },
    { id: 'wall:core:0:S', a: P(11150, 7650), b: P(13850, 7650), thickness: WALL_T.core, kind: 'core', sides: ['unit:0', CORE_ID], openingIds: [] },
  ];
}

function coreLayout(): CoreLayout {
  return {
    id: CORE_ID,
    placement: corePlacement(),
    stairRect: { ...STAIR_RECT },
    flightWidth: 1000,
    landing: { ...LANDING_RECT },
    shafts: [],
    window: {
      id: 'win:core:0', wallId: `wall:outer:${FACADE_IDS.N}`, roomId: CORE_ID, center: P(12500, 13000 - OUTER_WALL / 2),
      roughWidth: 1260, roughHeight: 1385, sill: 900, azimuth: 0, isRescue: false, isFrenchDoor: false, onGallery: false,
    },
    smokeVent: true,
  };
}

function floorShafts(): ShaftSlot[] {
  const t0 = U1_TO_FLOOR;
  const t1 = composeT(MIRROR_U2, U1_TO_FLOOR);
  return [
    { id: 'shaft:unit:0', rect: applyD4Rect(t0, U1.shaft), kind: 'unit', servesSlotIds: [SLOT_IDS[0]], stackKey: 'stack:0' },
    { id: 'shaft:unit:1', rect: applyD4Rect(t1, U1.shaft), kind: 'unit', servesSlotIds: [SLOT_IDS[1]], stackKey: 'stack:1' },
  ];
}

/** DetailedFloor of the Z2 fixture: 2 mirrored 3Zi units with rooms, walls, doors, windows, loggias. */
export function makeDetailedFloorZ2(): DetailedFloor {
  const u0 = buildUnit(0);
  const u1 = buildUnit(1);
  const inst = makeCertifiedInstance3Zi();
  return {
    id: 'floor:Z2',
    frameRotationDeg: 0,
    frameOrigin: P(0, 0),
    outline: poly([[0, 0], [25000, 0], [25000, 13000], [0, 13000]]),
    cores: [coreLayout()],
    circulation: [{ id: LANDING_ID, kind: 'LANDING', rect: { ...LANDING_RECT }, coreId: CORE_ID }],
    units: [u0.unit, u1.unit],
    walls: floorWalls(),
    shafts: floorShafts(),
    facades: facadeEdges(),
    facadeAxisGrid: { 'arm:0': axisPositions(INNER.x0, INNER.x1, 0, AXIS_GRID_PREFERRED_MM) },
    storeyFFL: 12000,
    instanceByUnit: { 'unit:0': inst, 'unit:1': structuredClone(inst) },
  };
}

// =====================================================================================================================
// 9. Variant (graphs, metrics, score, report)
// =====================================================================================================================

function centroidOfRects(rs: Rect[]): Vec2 {
  let a = 0;
  let x = 0;
  let y = 0;
  for (const q of rs) {
    const ar = areaMm2(q);
    a += ar;
    x += ((q.x0 + q.x1) / 2) * ar;
    y += ((q.y0 + q.y1) / 2) * ar;
  }
  return P(Math.round(x / a), Math.round(y / a));
}

function unitGraphs(u: DetailedUnit, inst: CertifiedInstance): UnitGraphs {
  const nodeFor = (room: Room): GraphNode => ({ id: room.id, type: room.type, roomId: room.id, tag: room.tag, label_de: room.label_de, area: room.areaNet, zone: room.zone, at: centroidOfRects(room.axisRects) });
  const ext: GraphNode = { id: 'EXT', type: 'EXT', label_de: 'Treppenhaus', at: (u.doors.find((d) => d.kind === 'entrance') as Door).center };
  const fs = u.freisitz[0] as Freisitz;
  const fNode: GraphNode = { id: fs.id, type: 'FREISITZ', tag: 'f', label_de: 'Loggia', zone: 'outdoor', area: fs.areaWoFlV, at: centroidOfRects([fs.rect]) };
  const nodes: GraphNode[] = [ext, ...u.rooms.map(nodeFor), fNode].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const byId = (id: Id) => nodes.find((n) => n.id === id) as GraphNode;
  const edges: GraphEdge[] = [];
  for (const d of u.doors) {
    const a = d.kind === 'entrance' ? 'EXT' : d.between[0];
    const b = d.between[1] === LANDING_ID ? d.between[0] : d.between[1];
    const kind: AccessEdgeKind = d.kind === 'entrance' ? 'entrance' : 'door';
    edges.push({ id: makeId('ge', u.id, d.id), a, b, kind, doorId: d.id, wallId: d.wallId, path: [byId(a).at, d.center, byId(b).at] });
  }
  for (const o of u.openings) {
    const mid = P(Math.round((o.seg.a.x + o.seg.b.x) / 2), Math.round((o.seg.a.y + o.seg.b.y) / 2));
    edges.push({ id: makeId('ge', u.id, o.id), a: o.between[0], b: o.between[1], kind: 'open', openingId: o.id, path: [byId(o.between[0]).at, mid, byId(o.between[1]).at] });
  }
  edges.sort((a, b) => (a.id < b.id ? -1 : 1));
  const access: AccessGraph = { nodes, edges, root: 'EXT' };
  const adjEdges: GraphEdge[] = [];
  for (let i = 0; i < u.rooms.length; i++) for (let j = i + 1; j < u.rooms.length; j++) {
    const ra = u.rooms[i] as Room;
    const rb = u.rooms[j] as Room;
    let len = 0;
    for (const x of ra.axisRects) for (const y of rb.axisRects) {
      const sg = sharedSegment(x, y);
      if (sg) len += segLen(sg);
    }
    if (len > 0) adjEdges.push({ id: makeId('adj', u.id, ra.tag, rb.tag), a: ra.id, b: rb.id, kind: 'adj', sharedWall: len, path: [byId(ra.id).at, byId(rb.id).at] });
  }
  const adjacency: AdjacencyGraph = { nodes: nodes.filter((n) => n.id !== 'EXT'), edges: adjEdges };
  const syntax = computeSyntax(nodes.map((n) => ({ id: n.id, type: n.type as UnitNodeType })), edges, 'EXT');
  const fidelity: GraphFidelity = { equalToCertified: true, missingEdges: [], extraEdges: [], ged: 0, compat: 1 };
  return { access, adjacency, syntax, fidelity, certifiedInstanceId: inst.id, topologyHash: inst.wlHash };
}

function unitMetrics(u: DetailedUnit, g: UnitGraphs, P_: ProfileView): UnitMetrics {
  const nwf = u.rooms.reduce((a, x) => a + x.areaWoFlV, 0);
  const fsArea = u.freisitz.reduce((a, f) => a + f.areaWoFlV, 0);
  const woflv = roundScore(nwf + fsArea);
  const circ = u.rooms.filter((x) => x.type === 'DIELE' || x.type === 'FLUR').reduce((a, x) => a + x.areaNet, 0);
  const facadeLength = u.rooms.reduce((a, x) => a + x.facadeLength, 0);
  const caps = P_.get('funding.caps');
  const cap = caps?.byPersons[String(u.persons)] ?? null;
  const tol = P_.get('funding.bandTolerance');
  const inBand = cap === null ? true : woflv <= cap * (1 + tol);
  const deviation = cap === null ? 0 : roundScore(Math.max(0, woflv - cap) / cap);
  const sBand = roundScore(Math.max(0, 1 - deviation));
  const windowAreaRatio: Record<Id, number> = {};
  for (const room of u.rooms) {
    const ws = u.windows.filter((w) => w.roomId === room.id);
    if (!ws.length) continue;
    windowAreaRatio[room.id] = roundScore(ws.reduce((a, w) => a + (w.roughWidth * w.roughHeight) / 1e6, 0) / room.areaNet);
  }
  const shaft = floorShafts()[u.mirrored ? 1 : 0] as ShaftSlot;
  const shaftDistances: Record<Id, number> = {};
  for (const room of u.rooms) {
    if (room.type !== 'BAD' && room.type !== 'KUECHE') continue;
    let best = Infinity;
    for (const x of room.axisRects) {
      const dx = Math.max(0, shaft.rect.x0 - x.x1, x.x0 - shaft.rect.x1);
      const dy = Math.max(0, shaft.rect.y0 - x.y1, x.y0 - shaft.rect.y1);
      best = Math.min(best, dx + dy);
    }
    shaftDistances[room.id] = best;
  }
  const terms: Partial<Record<ScoreTermId, number>> = { s_light: 0.78, s_sun: 1, s_furn: 0.86, s_aspect: 1, s_acoustic: 0.9, s_ar_module: 0.7, s_shaft: 1, s_graph: 0.84, s_walls: 0.66 };
  return {
    woflv,
    nuf: roundScore(nwf),
    circulationArea: roundScore(circ),
    circRatio: roundScore(circ / nwf),
    facadeLength,
    facadePerNWF: roundScore(facadeLength / 1000 / nwf),
    aspectDeltaDeg: 180,
    sunHoursLiving: 8,
    bedPositions: { [u.rooms.find((x) => x.tag === 's')!.id]: 2, [u.rooms.find((x) => x.tag === 'z1')!.id]: 3 },
    shaftDistances,
    windowAreaRatio,
    maxEscapeDistance: 21500,
    band: { cap, inBand, s_band: sBand, deviation },
    terms,
    graphParts: { 'C-S1': roundScore(Math.max(0, g.syntax.integrationSpearman)), 'C-S2': 1, 'C-S3': 0.8, 'C-S4': 1, 'C-S5': 0.9, 'C-S8': g.fidelity.compat },
  };
}

const CATEGORY_BASIS: Record<RuleCategory, Finding['basis']> = { law: 'statute', funding: 'funding', design: 'designInference' };

function finding(P_: ProfileView, o: {
  ruleId: RuleId; title_de: string; category: RuleCategory; severity: Severity; status: FindingStatus; scope: Finding['scope'];
  message_de: string; paramKeys: ParamKey[]; elementIds?: Id[]; measured?: number | string; required?: number | string; unit?: Finding['unit']; refs?: string[];
}): Finding {
  const provenance = P_.refs(o.paramKeys);
  const verified = provenance.every((x) => x.verified);
  const severity: Severity = !verified && o.severity === 'hard' ? 'warning' : o.severity;
  const f: Finding = {
    id: makeId('finding', o.ruleId, ...(o.elementIds ?? []).slice(0, 1)),
    ruleId: o.ruleId,
    title_de: o.title_de,
    category: o.category,
    basis: CATEGORY_BASIS[o.category],
    severity,
    defaultSeverity: o.severity,
    demoted: severity !== o.severity,
    raisedByUser: false,
    verified,
    status: o.status,
    scope: o.scope,
    message_de: o.message_de,
    elementIds: o.elementIds ?? [],
    provenance,
    refs: o.refs ?? [],
  };
  if (o.measured !== undefined) f.measured = o.measured;
  if (o.required !== undefined) f.required = o.required;
  if (o.unit !== undefined) f.unit = o.unit;
  return f;
}

function reportZ2(floor: FloorPlan, P_: ProfileView): RuleReport {
  const fs: Finding[] = [];
  for (const u of floor.units) {
    fs.push(finding(P_, {
      ruleId: 'LBO-FENSTER', title_de: 'Fensterfläche Aufenthaltsräume', category: 'law', severity: 'hard', status: 'pass', scope: 'unit',
      message_de: 'Alle Aufenthaltsräume erreichen 1/8 der Netto-Raumfläche als Fensterrohbaumaß.', paramKeys: ['law.window.ratio'], elementIds: [u.id], unit: 'ratio', required: 0.125, refs: ['B-01', 'C-H6'],
    }));
    fs.push(finding(P_, {
      ruleId: 'FOE-FLAECHE', title_de: 'Förderfähige Wohnfläche', category: 'funding', severity: 'warning', status: u.metrics.band.inBand ? 'pass' : 'fail', scope: 'unit',
      message_de: u.metrics.band.inBand ? 'Wohnfläche im Förderband.' : `Wohnfläche ${u.metrics.woflv.toFixed(2).replace('.', ',')} m² über dem Förderdeckel.`,
      paramKeys: ['funding.caps', 'funding.bandTolerance'], elementIds: [u.id], measured: u.metrics.woflv, required: u.metrics.band.cap ?? '', unit: 'm2',
    }));
  }
  fs.push(finding(P_, {
    ruleId: 'LBO-RETTUNGSWEG-35', title_de: 'Rettungsweglänge', category: 'law', severity: 'hard', status: 'pass', scope: 'floor',
    message_de: 'Längster Rettungsweg 21,50 m ≤ 35,00 m.', paramKeys: ['law.escape.maxDistance'], measured: 21.5, required: 35, unit: 'm',
  }));
  fs.push(finding(P_, {
    ruleId: 'LBO-GK', title_de: 'Gebäudeklasse', category: 'law', severity: 'info', status: 'pass', scope: 'building',
    message_de: 'Gebäudeklasse 4 (FFB oberstes Geschoss 12,00 m).', paramKeys: ['law.gk'], measured: 'GK4',
  }));
  fs.sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : a.id < b.id ? -1 : 1));
  const hard = fs.filter((f) => f.status === 'fail' && f.severity === 'hard');
  const warnings = fs.filter((f) => f.status === 'fail' && f.severity === 'warning');
  const info = fs.filter((f) => f.status === 'fail' && f.severity === 'info');
  const passed = fs.filter((f) => f.status === 'pass');
  const notCheckable = fs.filter((f) => f.status === 'notCheckable');
  const counts: RuleReport['countsByCategory'] = { law: { hard: 0, warning: 0, info: 0 }, funding: { hard: 0, warning: 0, info: 0 }, design: { hard: 0, warning: 0, info: 0 } };
  for (const f of fs) if (f.status === 'fail') counts[f.category][f.severity]++;
  return {
    hard, warnings, info, passed, notCheckable,
    unverifiedDependencies: fs.filter((f) => f.status !== 'notCheckable' && !f.verified).length,
    conformLabel: hard.some((f) => f.basis === 'statute') ? 'keinLabel' : 'plausibel',
    profileGaps: [...P_.data.gaps],
    userOverrides: [],
    deviations: [],
    countsByCategory: counts,
  };
}

function weightsDefault(): Weights {
  const w = {} as Weights;
  for (const t of RULES.scoring.terms) w[t.id] = t.weight;
  return w;
}

/** Complete Variant of the Z2 fixture (FloorPlan with graphs and metrics, report, score, decision path). */
export function makeVariantZ2(): Variant {
  const P_ = makeProfileView('SN');
  const input = makeGenInput('G1-Z2-25x13', 'SN');
  const df = makeDetailedFloorZ2();
  const units: Unit[] = df.units.map((u) => {
    const inst = df.instanceByUnit[u.id] as CertifiedInstance;
    const graphs = unitGraphs(u, inst);
    return { ...u, graphs, metrics: unitMetrics(u, graphs, P_) };
  });
  const { instanceByUnit: _ignored, ...rest } = df;
  void _ignored;
  const floor: FloorPlan = { ...rest, units, floorGraph: floorGraphTemplateZ2() };
  const report = reportZ2(floor, P_);
  const wfTotal = roundScore(units.reduce((a, u) => a + u.metrics.woflv, 0));
  const bgf = m2(25000 * 13000);
  const aVF = m2(areaMm2(CORE_RECT));
  const metrics: FloorMetrics = {
    bgf,
    ngf: m2(areaMm2(INNER)),
    nuf: roundScore(units.reduce((a, u) => a + u.metrics.nuf, 0)),
    wfTotal,
    eff: roundScore(wfTotal / bgf),
    aVF,
    aVF_gF: roundScore(aVF / bgf),
    mixPct: 50,
    mixCounts: { '3Zi': 2 },
    uniqueUnits: 1,
    totalUnits: 2,
    escape: units.map((u) => ({ unitId: u.id, maxDistance: u.metrics.maxEscapeDistance, status: 'ok' as const })),
    liftRequired: false,
    gk: 'GK4',
    barrierFreeUnitsRequired: 2,
    reportOnly: {},
  };
  const weights = weightsDefault();
  const terms = {} as Record<ScoreTermId, number>;
  const defaults: Record<ScoreTermId, number> = { s_eff: 0.55, s_circ: 0.6, s_light: 0.78, s_sun: 1, s_furn: 0.86, s_aspect: 1, s_acoustic: 0.9, s_ar_module: 0.7, s_shaft: 1, s_graph: 0.84, s_walls: 0.66, s_orient: 0.8, s_size: 1, s_storage: 1, s_circ_waste: 1, s_novelty: 1 };
  for (const id of Object.keys(defaults).sort() as ScoreTermId[]) terms[id] = defaults[id];
  let sGeo = 0;
  let wSum = 0;
  for (const id of Object.keys(terms).sort() as ScoreTermId[]) {
    sGeo += (weights[id] ?? 0) * terms[id];
    wSum += weights[id] ?? 0;
  }
  sGeo = roundScore(wSum > 0 ? sGeo / wSum : 0);
  const sBand = roundScore(units.reduce((a, u) => a + u.metrics.band.s_band, 0) / units.length);
  const score: ScoreBreakdown = {
    S: roundScore(sGeo * sBand),
    S_geo: sGeo,
    G: 1,
    s_band: sBand,
    terms,
    weights,
    preset: 'Default',
    perUnit: Object.fromEntries(units.map((u) => [u.id, sGeo])),
    pairTerms: { sharedShaft: 0, mirrorCoherence: 1, bedroomCore: 0, acousticForeign: 0.1, windowAxis: 1 },
  };
  const ctx = makeSlotContext3Zi();
  const der = makeDerivation3Zi();
  const sk = makeSkeletonZ2();
  const decisionPath: DecisionPath = {
    skeletonKey: sk.key,
    partitionId: 'part:0',
    shaftPlanId: 'shp:0',
    perSlot: units.map((u) => ({ slotId: u.slotId, cacheKey: ctx.cacheKey, patternId: der.patternId, instanceId: u.instanceId, derivationId: der.id, synthesizer: 'pattern' as const })),
  };
  const traceSteps: TraceStep[] = [...sk.trace, trace('select', 'VARIANT_SELECTED', 'Variante 1: bester Score in der Nische Zweispänner|DIELE_MZ', ['EV-01'])];
  return {
    id: 'var:Z2:0',
    rank: 1,
    seed: input.seed,
    inputHash: hashHex(input),
    profileHash: P_.data.hash,
    resultHash: hash64Hex({ floor, report }),
    decisionPath,
    floor,
    metrics,
    score,
    report,
    trace: traceSteps,
    flags: { exploration: false, pareto: true, niche: 'Zweispaenner|DIELE_MITTELZONE', signature: 'Z2|k+e|w|N', aborted: false, fallbackUnits: 0 },
  };
}

/**
 * Phase E Fixer 1: the Z2 fixture with plausible room areas (score/deviations: no design deviation, hence no
 * Sonderlösung) – for selection tests that are about organisation, profiles or ranking, not about room sizes. The
 * geometry is unchanged; only areaNet and the facade length of the windowless Abstellraum are overridden (Diele 6 m²:
 * Zielwert des Büros für 1–3 Zi, 02.11.2026).
 */
export function makeVariantZ2Plausible(): Variant {
  const v = makeVariantZ2();
  const AREA: Partial<Record<string, number>> = { WOHNEN: 26, KUECHE: 11, SCHLAFEN: 15, ZIMMER: 12, DIELE: 6, BAD: 6, ABSTELL: 2.5, WC: 2 };
  const units = v.floor.units.map((u) => ({
    ...u,
    rooms: u.rooms.map((r) => ({ ...r, areaNet: AREA[r.type] ?? r.areaNet, ...(r.type === 'ABSTELL' ? { facadeLength: 0 } : {}) })),
  }));
  return { ...v, floor: { ...v.floor, units } };
}
