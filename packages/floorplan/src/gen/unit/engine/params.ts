import type { Mm, Mode, ProfileView, ProjectOptions, RoomType, RulesJson, UnitTypeKey } from '@/model';
import { HWR_TAG } from '@/model';
import {
  STORAGE_ROOM_MAX_ASPECT, hashHex, mm, resolveProjectOptions, roomSizeM2, roomTargetInputOf, wohnkuecheMinM2,
  type RoomSize,
} from '@/core';
import rulesData from '@/data/rules.json';

const TEMPLATES = (rulesData as unknown as RulesJson).unitTemplates;
const CIRCULATION = (rulesData as unknown as RulesJson).circulation;

/** Room parameters in mm / mm² for one mode (from ProfileView.room – never hard-coded). */
export interface RoomP {
  type: RoomType;
  /** net minimum width (mm) */
  minW: Mm;
  /** net minimum area (mm²) */
  minA: number;
  maxAspect: number | null;
  habitable: boolean;
  daylight: boolean | 'preferred';
  needsShaft: boolean;
  /** soft target area (mm²) – priors (RFC 010), storage option (D1) or built-in, see core/roomCaps.roomSizeM2 */
  targetA: number;
  /** plausibility cap (mm², net, unmerged room; merged rooms add 8 m² in the zone search) */
  capA: number;
  /** HARD upper net area (mm²): RoomSpec.maxArea (WC 3,8 m², D3); null = none */
  hardMaxA: number | null;
  /** HARD aspect limit (RoomSpec.maxAspectHard, AP-4); `maxAspect` is the soft limit */
  maxAspectHard: number | null;
  /** quality target width (mm, score/info only; BAD 1,70 m, D3) */
  qualityMinW: Mm | null;
  /** preferred clear width from the priors (mm), null without priors */
  prefW: Mm | null;
  /** source of the size (trace/provenance) */
  sizeSource: RoomSize['source'];
}

/** Profile values the unit engine needs, converted once to integer mm (cached per ProfileView). */
export interface UnitParams {
  mode: Mode;
  /** inner wall thickness (axis → net: −wall per dimension between two inner walls) */
  wall: Mm;
  /** half thickness of party / core walls on the slot boundary (gen/detail insets rooms by half the wall) */
  halfParty: Mm;
  /** half thickness of the gallery wall (Laubengang: exterior wall on the slot boundary, gen/detail 'gallery') */
  halfGallery: Mm;
  /** interior door clear width + 2 reveals */
  doorInt: Mm;
  /** entrance door clear width + 2 reveals */
  doorEnt: Mm;
  /** min. opening between kitchen and dining / living (D-07) */
  openMin: Mm;
  /** min. contact of a wet room with the shaft (C-H8) */
  shaftContact: Mm;
  windowRatio: number;
  windowH: Mm;
  pier: Mm;
  /** A-01: max. room depth from the facade = daylightDepthFactor · clear height */
  daylightDepth: Mm;
  /** RFC 017 (B-10): Freisitz / loggia leaf – depth ≥ minDepth (target), area ≥ minArea (target), depth ≤ maxDepth; mm, mm² */
  freisitz: { minDepth: Mm; targetDepth: Mm; maxDepth: Mm; minArea: number; targetArea: number };
  /** DIELE free rectangle [short, long] (B2) or turning area in BF/R */
  dieleFree: [Mm, Mm];
  /** turning area per mode (BF 1.20 / R 1.50), null in standard mode */
  turning: [Mm, Mm] | null;
  shaftMaxWC: Mm;
  shaftMaxSink: Mm;
  /** HWR: max. distance to a shaft of the unit (rules.json storage.hwr.shaftMaxDist, D1) */
  hwrShaftMax: Mm;
  /** HWR: minimum clear width (rules.json storage.hwr.minWidth, D1) – every leg of an L-shaped HWR (Fixer round 2) */
  hwrMinW: Mm;
  bedDouble: [Mm, Mm];
  bedDoubleMin: [Mm, Mm];
  bedSingle: [Mm, Mm];
  bedSides: [Mm, Mm];
  wardrobeDepth: Mm;
  wbs: [Mm, Mm][];
  kitchenModuleW: Mm;
  /** clear room width of a two-row kitchen (rules.json KUECHE.minWidthTwoRow 2,40 m; Raumpilot Grundlagen S. 207) */
  kitchenTwoRowW: Mm;
  kitchenModules: Record<string, number>;
  workStrip: Mm;
  dining: Record<string, [Mm, Mm]>;
  garderobe: [Mm, Mm];
  washingMachine: boolean;
  /**
   * RFC 014 (U3a) EV-PASSAGE: clear passage width along the circulation (net mm, per mode: 0,90 / BF+R 1,20 m) and the
   * raster of the free-polygon test (rules.json circulation.passage)
   */
  passage: { clear: Mm; raster: Mm };
  /** RFC 014 (U3b) EV-FLUR-STICH: maximal corridor extension beyond the far jamb of the last door (net mm) */
  stichMax: Mm;
  /** resolved project options (RFC 011); defaults when the caller passes none */
  options: ProjectOptions;
  /** room parameters of a type (no unit context: with the storage option on, ABSTELL is sized as the lone storage room) */
  room(type: RoomType, zimmer: number): RoomP;
  /**
   * Room parameters of a tagged room of a unit whose rooms carry `unitTags` (D1: the separate storage room 'a' and the
   * HWR 'hwr' share the storage target; the HWR gets its own size and cap). Other tags: same as room(type, zimmer).
   */
  roomOf(tag: string, type: RoomType, zimmer: number, unitTags: readonly string[]): RoomP;
}

const CACHE = new WeakMap<ProfileView, Map<string, UnitParams>>();

/** RFC 017: deepest loggia accepted (ANNAHME BKG-H, as gen/detail freisitz.ts MAX_DEPTH) */
export const FREISITZ_MAX_DEPTH_MM: Mm = 3000;
/** RFC 017: plausibility cap of a loggia leaf (m², ANNAHME BKG-H) */
const FREISITZ_CAP_M2 = 12;
const SHAFT_CONTACT_MM = 600; // C-H8 / architektur-generator §4.10: Kontakt ≥ 0,60 m (ANNAHME BKG-H)

function pair(v: unknown, fallback: [number, number]): [Mm, Mm] {
  if (Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'number') return [mm(v[0]), mm(v[1])];
  return [mm(fallback[0]), mm(fallback[1])];
}

/**
 * Unit-engine parameters of a profile view (mode = P.mode) and the resolved project options (RFC 011; absent =
 * DEFAULT_PROJECT_OPTIONS).
 */
/**
 * Compact stage of a small unit (Nutzer 03.11.2026): an internal marker on the options object of one derivation (not a
 * project option) – Schlafen at the report's tolerance area, Wohnküche at the rules.json minimum (gen/unit deriveUnit).
 */
export type CompactOptions = ProjectOptions & { compactSmallUnit?: true };
export function isCompact(o: ProjectOptions): boolean {
  return (o as CompactOptions).compactSmallUnit === true;
}

export function unitParams(P: ProfileView, opts?: ProjectOptions): UnitParams {
  const options = opts ?? resolveProjectOptions(undefined);
  const optKey = hashHex(options);
  let byOpt = CACHE.get(P);
  if (!byOpt) {
    byOpt = new Map();
    CACHE.set(P, byOpt);
  }
  const hit = byOpt.get(optKey);
  if (hit) return hit;
  const mode = P.mode;
  const walls = P.tryGet('design.walls');
  const doorClear = P.get('design.doorClear');
  const reveal = P.tryGet('design.doorReveal') ?? 0.1;
  const withElevator = P.tryGet('law.unitEntryDoor.withElevator') ?? 0.9;
  const interior = mode === 'R' ? doorClear.interiorR : doorClear.interior;
  const clearH = Math.max(P.tryGet('law.clearHeight')?.height ?? 2.4, P.tryGet('design.clearHeightQuality') ?? 2.6);
  const fz = P.tryGet('design.freisitz') ?? { minDepth: 1.4, targetDepth: 2.0, minArea: 5 };
  const turningAll = P.tryGet('design.turningArea') ?? {};
  const turning = mode === 'R' ? pair(turningAll['R'], [1.5, 1.5]) : mode === 'BF' ? pair(turningAll['standard'], [1.2, 1.2]) : null;
  const diele = P.tryGet('design.diele');
  const fr = pair(diele?.freeRect, [1.4, 1.7]);
  const dieleFree: [Mm, Mm] = turning ? [Math.max(fr[0], turning[0]), Math.max(fr[1], turning[1])] : [Math.min(fr[0], fr[1]), Math.max(fr[0], fr[1])];
  const bed = P.tryGet('design.bed');
  const clearance = P.tryGet('design.furnitureClearance') as { bedSides?: Record<string, [number, number]> } | undefined;
  const sides = clearance?.bedSides?.[mode] ?? clearance?.bedSides?.['standard'] ?? [0.9, 0.7];
  const shaftMax = P.tryGet('design.shaftMaxDist') ?? { WC: 4, sink: 6 };
  const dining: Record<string, [Mm, Mm]> = {};
  const dr = P.tryGet('design.diningRectByRooms') ?? {};
  for (const k of Object.keys(dr).sort()) dining[k] = pair(dr[k], [1.6, 1.6]);
  const bf = P.tryGet('law.barrierFree');
  const roomCache = new Map<string, RoomP>();

  const params: UnitParams = {
    mode,
    wall: mm(walls?.inner ?? 0.1),
    halfParty: Math.ceil(mm(Math.max(walls?.party ?? 0.25, walls?.core ?? 0.25)) / 2),
    halfGallery: Math.ceil(mm(walls?.outer ?? 0.35) / 2),
    doorInt: mm(interior + 2 * reveal),
    doorEnt: mm(Math.max(doorClear.entrance, withElevator) + 2 * reveal),
    openMin: mm(P.tryGet('design.kitchenDiningMinOpening') ?? 1.2),
    shaftContact: SHAFT_CONTACT_MM,
    windowRatio: P.get('law.window.ratio'),
    windowH: mm(P.tryGet('design.windowHeight') ?? 1.385),
    pier: mm(P.tryGet('design.windowPier') ?? 0.36),
    daylightDepth: mm((P.tryGet('design.daylightDepthFactor') ?? 2.33) * clearH),
    freisitz: {
      minDepth: mm(fz.minDepth), targetDepth: mm(fz.targetDepth), maxDepth: FREISITZ_MAX_DEPTH_MM,
      minArea: fz.minArea * 1e6, targetArea: (P.room('FREISITZ').targetArea ?? 7) * 1e6,
    },
    dieleFree,
    turning,
    shaftMaxWC: mm(shaftMax.WC),
    shaftMaxSink: mm(shaftMax.sink),
    hwrShaftMax: mm(P.tryGet('design.storage')?.hwr.shaftMaxDist ?? shaftMax.sink),
    hwrMinW: mm(P.tryGet('design.storage')?.hwr.minWidth ?? 1.25),
    bedDouble: pair(bed?.double, [1.8, 2.0]),
    bedDoubleMin: pair(bed?.doubleMin, [1.6, 2.0]),
    bedSingle: pair(bed?.single, [0.9, 2.0]),
    bedSides: pair(sides, [0.9, 0.7]),
    wardrobeDepth: 600,
    wbs: (P.tryGet('design.wbsModule14') ?? []).map((p) => pair(p, [3.4, 4.12])),
    kitchenModuleW: mm(P.tryGet('design.kitchenModuleWidth') ?? 0.6),
    kitchenTwoRowW: mm(P.room('KUECHE').minWidthTwoRow ?? 2.4),
    kitchenModules: { ...(P.tryGet('design.kitchenModulesByRooms') ?? {}) },
    workStrip: mm(P.tryGet('design.kitchenWorkStripDepth') ?? 1.2),
    dining,
    garderobe: pair(diele?.garderobe, [1.2, 0.6]),
    washingMachine: mode !== 'standard' && bf?.washingMachineSpace === true,
    passage: {
      clear: mm(CIRCULATION?.passage.clearWidth[mode] ?? (mode === 'standard' ? 0.9 : 1.2)),
      raster: Math.max(5, mm(CIRCULATION?.passage.raster ?? 0.025)),
    },
    stichMax: mm(CIRCULATION?.stich.maxOvershoot ?? 0.3),
    options,
    room(type: RoomType, zimmer: number): RoomP {
      return roomP(type, zimmer, type === 'ABSTELL' && options.storage.enabled ? 'a' : null);
    },
    roomOf(tag: string, type: RoomType, zimmer: number, unitTags: readonly string[]): RoomP {
      if (type !== 'ABSTELL' || !options.storage.enabled) return roomP(type, zimmer, null);
      const isHwr = tag === HWR_TAG;
      const hasHwr = unitTags.includes(HWR_TAG);
      const hasAbstell = unitTags.some((t) => t !== HWR_TAG && t !== tag && /^a\d*$/.test(t));
      const base = roomP(type, zimmer, isHwr ? (hasAbstell ? 'hwr+a' : 'hwr') : hasHwr ? 'a+hwr' : 'a');
      if (isHwr) return base;
      // Fixer round 1 (D1): a separate storage room of the zone search is a usable room – at most 2:1 (soft limit,
      // core STORAGE_ROOM_MAX_ASPECT); narrower / longer spaces are labelled and counted as niches (gen/detail/storage).
      // A minimum width of 1,10 m here was tried and dropped: across the deep bands of Z2 4 Zi it pushed the storage
      // room over its area cap and the slot lost every layout. Patterns keep the spec values.
      const key = `${type}|${zimmer}|${hasHwr ? 'a+hwr' : 'a'}|room`;
      const c = roomCache.get(key);
      if (c) return c;
      const rp: RoomP = {
        ...base,
        maxAspect: Math.min(base.maxAspect ?? Number.POSITIVE_INFINITY, STORAGE_ROOM_MAX_ASPECT),
      };
      roomCache.set(key, rp);
      return rp;
    },
  };
  /** storage: null (no storage context), 'a' (lone storage room), 'a+hwr', 'hwr', 'hwr+a' */
  function roomP(type: RoomType, zimmer: number, storage: 'a' | 'a+hwr' | 'hwr' | 'hwr+a' | null): RoomP {
    const key = `${type}|${zimmer}|${storage ?? '-'}`;
    const c = roomCache.get(key);
    if (c) return c;
    // RFC 017: a FREISITZ leaf (loggia) has no room spec – width and area from the Freisitz parameters (B-10)
    if (type === 'FREISITZ') {
      const targetM2 = P.room('FREISITZ').targetArea ?? 7;
      const rp: RoomP = {
        type, minW: mm(fz.minDepth), minA: Math.round(fz.minArea * 1e6), maxAspect: null, habitable: false, daylight: false, needsShaft: false,
        targetA: Math.round(targetM2 * 1e6), capA: Math.round(Math.max(targetM2, FREISITZ_CAP_M2) * 1e6), hardMaxA: null, maxAspectHard: null,
        qualityMinW: null, prefW: null, sizeSource: 'builtin',
      };
      roomCache.set(key, rp);
      return rp;
    }
    const spec = P.room(type);
    const ti = roomTargetInputOf(P, type, zimmer);
    let minM2 = spec.effMinArea;
    // template node minima (rules.json unitTemplates, e.g. 1Zi 'w' Wohn-Schlafraum ≥ 20 m², review round 2)
    const tpl = TEMPLATES[`${zimmer}Zi` as UnitTypeKey];
    for (const n of tpl?.accessGraph.nodes ?? []) if (n.type === type && typeof n.minArea === 'number') minM2 = Math.max(minM2, n.minArea);
    // Wohnküche: Wohnen soft minimum + dining rect for the room count (review round 2) – not in the compact stage
    const compact = isCompact(options);
    if (type === 'WOHNKUECHE' && !compact) minM2 = Math.max(minM2, wohnkuecheMinM2(ti));
    // compact stage (Nutzer 03.11.2026, kleine einseitige 2 Zi): Schlafen down to the tolerance area the report accepts
    // (rules.json toleranceArea, B2-MINAREA „innerhalb der Toleranz“)
    if (compact && P.mode === 'standard' && spec.toleranceArea !== undefined && type !== 'WOHNKUECHE') minM2 = Math.min(minM2, spec.toleranceArea);
    const sr = P.tryGet('design.storage');
    let minW = mm(spec.effMinWidth);
    // HWR (D1): appliance width and minimum area of rules.json storage.hwr
    if (storage === 'hwr' || storage === 'hwr+a') {
      if (sr) {
        minM2 = Math.max(minM2, sr.hwr.minArea);
        minW = Math.max(minW, mm(sr.hwr.minWidth));
      }
    }
    const size = roomSizeM2(P, type, zimmer, storage === null
      ? {}
      : { options, hwr: storage.startsWith('hwr'), unitHasHwr: storage === 'a+hwr', unitHasAbstell: storage === 'hwr+a' });
    // spitzes schiefes Eckgelenk: Reserve, damit die Räume nach dem Zurückdrehen (Gelenk kleiner) die Mindestmaße halten
    const skewK = options.skewRoomMinScale ?? 1;
    if (skewK > 1 && minM2 > 0 && type !== 'SCHACHT') {
      minM2 *= skewK;
      minW = Math.round(minW * (1 + (skewK - 1) / 2));
    }
    const minA = Math.round(minM2 * 1e6);
    const target = Math.max(size.targetM2, minM2);
    const hardMax = size.hardMaxM2 !== null ? Math.max(size.hardMaxM2, minM2) : null;
    const rp: RoomP = {
      type,
      minW,
      minA,
      maxAspect: spec.maxAspect ?? null,
      habitable: spec.habitable === true,
      daylight: spec.needsDaylight,
      needsShaft: spec.needsShaft === true,
      targetA: Math.round(target * 1e6),
      capA: Math.round(Math.max(size.capM2, target) * 1e6),
      hardMaxA: hardMax !== null ? Math.round(hardMax * 1e6) : null,
      maxAspectHard: typeof spec.maxAspectHard === 'number' ? spec.maxAspectHard : null,
      qualityMinW: typeof spec.qualityMinWidth === 'number' ? mm(spec.qualityMinWidth) : null,
      prefW: size.widthM !== null ? mm(size.widthM) : null,
      sizeSource: size.source,
    };
    roomCache.set(key, rp);
    return rp;
  }
  byOpt.set(optKey, params);
  return params;
}

/** Window need (mm of facade contact) of a habitable room with net area a (mm²): A·ratio/h + 2·pier (LBO-FENSTER). */
export function windowNeed(params: UnitParams, netAreaMm2: number): Mm {
  return Math.ceil((netAreaMm2 * params.windowRatio) / params.windowH) + 2 * params.pier;
}
