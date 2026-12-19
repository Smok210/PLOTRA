/* =====================================================================================
 * Grundrissgenerator "BKG-H" – Baukasten-Grammatik (hybrid) mit zertifizierten Graphverträgen
 * Shared TypeScript model – SINGLE SOURCE OF TRUTH  (schema v2, 2026-10-30)
 *
 * Backbone: BKG-G (Erschließungsgrammatik + Segment-DP + autorisierte Wohnungsmuster)
 * Grafts:   GCSE (Template-Expansion + Zertifizierung, typisierte Randlabels, ganzzahlige
 *           Kontakt-Reparatur mit Infeasibility-Diagnose, Profil-Key-Tracking),
 *           GSF  (Determinismus-Disziplin, Paarterme auf Geschossebene, Such-Fallback Phase 2).
 * Design doc: design/architektur-generator.md · Module contracts: design/module-contracts.md
 *
 * Location in the app: copied VERBATIM to  app/src/model/index.ts  (owner: Agent A1 "kernel").
 * Other agents MUST NOT edit it; change requests go through the RFC process (module-contracts.md §0.3).
 *
 * Conventions (binding for every module):
 *  - Geometry in INTEGER MILLIMETRES (type Mm) in the generator's LOCAL frame (plate rotated so
 *    that its dominant axis is local x; FloorPlan.frame* carries it back to plan coordinates).
 *  - Profile / rules parameters are in METRES exactly as in rules.json / state-profiles.json.
 *    Convert with core/units.mm(). Never mix.
 *  - Areas for display/metrics in m² (M2). Internal rect areas in mm² are plain numbers.
 *  - Azimuth: degrees clockwise from geographic north (0 = N, 90 = E, 180 = S, 270 = W).
 *  - All types are plain data (structured-clone and JSON safe): no classes, Map, Set,
 *    functions (exception: *View / *Solver / *Handle interfaces, never sent to workers),
 *    no Date, no undefined-only keys. Records instead of Maps. Sorted arrays where order matters.
 *  - Ids are deterministic strings (core/ids.makeId), never random UUIDs.
 *  - Determinism: results depend only on (GenInput, rules.json, state-profiles.json, code version).
 *    Budgets are counted in work units (expansions, nodes), never in milliseconds.
 *  - German user-facing texts end in `_de`.
 * ===================================================================================== */

// =====================================================================================
// 0. Primitives & constants
// =====================================================================================

/** Integer millimetres. */
export type Mm = number;
/** Metres (only for profile/rules parameters and DSL size specs). */
export type Meter = number;
/** Square metres (display, metrics). */
export type M2 = number;
/** Degrees. */
export type Deg = number;
/** Deterministic id string. */
export type Id = string;

export interface Vec2 { x: Mm; y: Mm }
/** Axis-aligned rectangle, x0 < x1, y0 < y1 (integer mm). */
export interface Rect { x0: Mm; y0: Mm; x1: Mm; y1: Mm }
/** Closed 1D interval lo <= hi. */
export interface Interval { lo: Mm; hi: Mm }
export interface Segment { a: Vec2; b: Vec2 }
/** Closed polygon, CCW outer ring, CW holes, no duplicated closing vertex, integer mm. */
export interface Polygon { outer: Vec2[]; holes?: Vec2[][] }

export type Axis = 'x' | 'y';
/** Local side of an axis-aligned box: S = y0 edge, N = y1 edge, W = x0 edge, E = x1 edge (LOCAL frame, not compass). */
export type BoxSide = 'S' | 'N' | 'W' | 'E';
/** Dihedral group element: 0..3 = rotation by k·90° CCW, 4..7 = mirror at x=0 then rotation by (k-4)·90°. */
export type D4 = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** p' = rot/mirror(d4)(p) + (tx, ty). */
export interface Transform2 { d4: D4; tx: Mm; ty: Mm }

export type Sector8 = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

/** Okta-metric fine grid (DIN 4172): all generated coordinates are multiples of this. */
export const GRID_MM = 125 as const;
/** Facade axis grid (Achsraster) used for party walls and windows (1250 preferred, 625 allowed). */
export const AXIS_GRID_MM = 625 as const;
export const AXIS_GRID_PREFERRED_MM = 1250 as const;
/** Model schema version (GenInput, Variant JSON export). */
export const MODEL_SCHEMA_VERSION = 2 as const;

// =====================================================================================
// 1. Domain enums
// =====================================================================================

export type RoomType =
  | 'WOHNEN' | 'WOHNKUECHE' | 'ESSEN' | 'KUECHE' | 'KOCHNISCHE'
  | 'SCHLAFEN' | 'ZIMMER' | 'SCHALTZIMMER'
  | 'DIELE' | 'FLUR'
  | 'BAD' | 'WC' | 'ABSTELL'
  | 'FREISITZ' | 'SCHACHT';

/** Node types of access/adjacency graphs on unit level. */
export type UnitNodeType = RoomType | 'EXT';

/** Node types of the floor (Erschließung) graph. */
export type FloorNodeType = 'STAIR' | 'LIFT' | 'LANDING' | 'GALLERY' | 'CORRIDOR' | 'UNIT' | 'OUTSIDE';

export type Zone = 'day' | 'night' | 'circulation' | 'service' | 'outdoor' | 'core';

export type UnitTypeKey = '1Zi' | '2Zi' | '3Zi' | '4Zi' | '5Zi';
export const UNIT_TYPE_KEYS: readonly UnitTypeKey[] = ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'] as const;

export type Typology =
  | 'Einspaenner' | 'Zweispaenner' | 'Dreispaenner' | 'Vierspaenner'
  | 'Punkthaus' | 'Laubengang' | 'Mittelgang';

/**
 * Label variant of a room type (RFC 011, D1). 'HWR' = Hauswirtschaftsraum: a room of type ABSTELL that also holds
 * the washing machine / dryer (probe 'washingMachine'). No own RoomType: HWR counts as storage everywhere
 * (C-H6 interior allowed, WoFlV, priors group ABSTELL); only label, probe and shaft preference differ.
 */
/** RFC 021: 'ANKLEIDE' – a dressing room off the bedroom (extension node 'ak' of graph/expand). */
export type RoomVariant = 'HWR' | 'ANKLEIDE';
/** Template node id of the storage/HWR extension node created by graph/expand (RFC 011). */
export const HWR_TAG = 'hwr' as const;
/** RFC 021: template node id of the Ankleide extension node (ABSTELL with a door from the bedroom). */
export const ANKLEIDE_TAG = 'ak' as const;

export type Mode = 'standard' | 'BF' | 'R';
/** Kürzel der 16 Länder (ISO 3166-2:DE). */
export const LAND_IDS = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const;
export type LandId = (typeof LAND_IDS)[number];
/** Profil der Musterbauordnung: Rückfall für jedes Land ohne eigenes Profil (Nutzerentscheidung 17.11.2026). */
export const FALLBACK_STATE = 'MBO' as const;
/**
 * Landesrecht einer Berechnung: ein Land oder die Musterbauordnung. Ob ein Land ein eigenes Profil hat, entscheiden
 * allein die Daten (Block in state-profiles.json); ohne Block wird nach `FALLBACK_STATE` gerechnet (core/stateLaw.ts).
 * Ein weiteres Land braucht deshalb keine Änderung an diesem Typ.
 */
export type StateId = LandId | typeof FALLBACK_STATE;
export type FundingId = 'SN' | 'BY' | 'BE2026' | 'WIEN' | 'CH' | 'free';
/** 'KalibriertCH' (RFC 010/011, AP-4): weights calibrated against SD v3 (AP-11); until then equal to 'Default'. */
/** RFC 020 (Nutzer 04.11.2026): priorities Ausgewogen (Default), Wirtschaftlichkeit, Wohnqualität, Förderung (GefoerdertDE) set the group weights. */
export type ScoringPresetId = 'Default' | 'Wirtschaftlich' | 'Wohnqualitaet' | 'GefoerdertDE' | 'KalibriertCH';
export type Effort = 'fast' | 'normal' | 'thorough';

export type FacadeTag = 'quiet' | 'noisy' | 'gallery' | 'street' | 'court' | 'noWindows';

/**
 * Lärmklasse einer Fassade (Regelwerk Umweltfaktoren, rules/environment.ts): ruhig (Lärmpegelbereich I–II,
 * maßgeblicher Außenlärmpegel ≤ 60 dB(A)), mäßig (III, 61–65), laut (IV, 66–70), sehr laut (V–VII, > 70).
 */
export type NoiseClass = 'quiet' | 'moderate' | 'loud' | 'very_loud';
/** Lärmpegelbereich nach DIN 4109-1:2018-01, Tabelle 7 */
export type Laermpegelbereich = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

// =====================================================================================
// 2. Raw data files (typed views; validated by rules/loader with zod)
// =====================================================================================

/** Room spec as in rules.json roomTypes (metres). */
export interface RoomSpec {
  minArea: number;
  minAreaBF?: number;
  toleranceArea?: number;
  softMinAreaByRooms?: Record<string, number>;
  minWidth: number;
  minWidthBF?: number;
  minWidthTwoRow?: number;
  targetWidth?: number;
  /** quality target width (score/info only, never hard), e.g. BAD 1.70 (WBS, RFC 011 D3) */
  qualityMinWidth?: number;
  /** HARD upper net area (generation cap + design check), e.g. WC 3.8 (RFC 011 D3); absent = no hard cap */
  maxArea?: number;
  /** soft aspect limit (warning B2-ASPECT, score); `maxAspectHard` is the hard limit (RFC 011, AP-4) */
  maxAspect: number | null;
  maxAspectHard?: number | null;
  needsDaylight: boolean | 'preferred';
  zone: Zone;
  needsShaft: boolean;
  habitable: boolean;
  freeRectAtEntrance?: [number, number];
  maxUnlitLength?: number;
  minDepth?: number;
  targetDepth?: number;
  targetArea?: number;
  woflvFactor?: number;
  persons?: number;
  status?: 'fact' | 'inference';
  refs?: string[];
  [extra: string]: unknown;
}

export interface TemplateNode {
  id: string;
  type: UnitNodeType;
  optional?: boolean | 'niche';
  mayMergeWith?: string;
  inside?: string;
  ensuiteOf?: string;
  minArea?: number;
  note?: string;
}
export interface TemplateEdge {
  /** may be 'd|fl' (alternative source) */
  a: string;
  /** may be 'SCHACHT' for kind 'adj' */
  b: string;
  /** 'door' | 'open' | 'door|open' | 'open|door' | 'adj' */
  kind: string;
  required: boolean;
  alternativeTo?: string;
  softRing?: string;
}
export interface UnitTemplate {
  key: UnitTypeKey;
  persons: number;
  area: [number, number, number]; // min, max, target (m²)
  rooms: string[];
  accessGraph: {
    nodes: TemplateNode[];
    edges: TemplateEdge[];
    forbidden: [UnitNodeType, UnitNodeType][];
    maxDepth: number;
    maxDepthByType: Partial<Record<UnitNodeType, number>>;
    minDepthByType?: Partial<Record<UnitNodeType, number>>;
    softRings?: { day: number; night: number };
    /**
     * RFC 014 (U3): „Wohnflur“ – the FLUR (Stichflur) may be reached through ONE day room (WOHNEN, ESSEN or
     * WOHNKUECHE). C-H3 then accepts SCHLAFEN/ZIMMER whose path to EXT has inner nodes ⊆ {DIELE, FLUR} plus at most
     * one day room; bedrooms stay leaves (door degree 1). A BAD behind the day room is accepted only if another
     * BAD/WC is reachable via circulation only (as for en-suite baths). Absent/false ⇒ C-H3 unchanged.
     */
    wohnflur?: boolean;
  };
  /**
   * RFC 013: named template variants (variant topologies and Sonderlösungen), keyed by variant id (kebab-case). Each
   * variant is a patch on the base template; it is expanded on its own and its instances are added to the base
   * instances only when ExpandOptions.templateVariants enables it. Absent ⇒ no variants.
   */
  variants?: Record<string, TemplateVariant>;
}

/**
 * RFC 013: 'vorlage' = variant topology within the Regelwerk (C2 hard rules, C4 template conventions and depth bounds
 * kept); 'sonderloesung' = deviates from an office convention of C4 (depth bounds, Nachtflur, Gäste-WC position) –
 * never from the hard graph rules C-H1 … C-H9 or from the law; the deviations are listed in `deviations_de`.
 */
export type TemplateVariantStatus = 'vorlage' | 'sonderloesung';
/** RFC 013: which template variants are expanded: none (default), only 'vorlage', or 'vorlage' + 'sonderloesung'. */
export type TemplateVariantMode = 'aus' | 'vorlagen' | 'sonderloesungen';
export const TEMPLATE_VARIANT_MODES: readonly TemplateVariantMode[] = ['aus', 'vorlagen', 'sonderloesungen'] as const;
/**
 * RFC 015 (Strategie-Engine, design/strategie-engine.md §7.1): which catalogue strategies (entwurfsstrategien.json) act
 * on the unit derivation: none (default until the office approves), only those with modus standard|beides in their
 * conforming form, or also Sonderlösungen (weighted office/funding deviations listed, law always hard).
 */
export type StrategyMode = 'aus' | 'standard' | 'sonderloesungen';
export const STRATEGY_MODES: readonly StrategyMode[] = ['aus', 'standard', 'sonderloesungen'] as const;

/**
 * RFC 013: patch of a template variant, applied in this order: removeEdges (exact template `a`/`b` strings),
 * removeNodes (drops the node, every edge to it and its id from 'd|fl' alternatives), addNodes, addEdges, depth
 * overrides (merged over the base bounds). The forbidden pairs (C-H2) cannot be patched.
 */
export interface TemplateVariantPatch {
  removeEdges?: { a: string; b: string }[];
  removeNodes?: string[];
  addNodes?: TemplateNode[];
  addEdges?: TemplateEdge[];
  maxDepth?: number;
  maxDepthByType?: Partial<Record<UnitNodeType, number>>;
  minDepthByType?: Partial<Record<UnitNodeType, number>>;
  /** RFC 014 (U3): sets accessGraph.wohnflur on the variant template */
  wohnflur?: boolean;
}
/** RFC 013: aggregate data evidence of a variant (no plan ids, no coordinates, no single-plan dimensions). */
export interface TemplateVariantEvidence {
  source: string;
  /** units with the variant feature / units of the reference set */
  n: number;
  nTotal: number;
  share: number;
  basis_de: string;
}
export interface TemplateVariant {
  label_de: string;
  status: TemplateVariantStatus;
  /** explicit deviations from the Regelwerk conventions (empty for 'vorlage') */
  deviations_de: string[];
  note_de?: string;
  evidence?: TemplateVariantEvidence;
  /**
   * RFC 014: user/office decision that admits the variant independent of the 15 % evidence threshold of RFC 013
   * (e.g. 'U1 2026-10-31: Küche nur von der Diele ist eine normale Lösung'). The evidence is still reported.
   */
  decision_de?: string;
  patch: TemplateVariantPatch;
}

/** Typed view of research/rules.json (only the parts the code uses are strictly typed). */
export interface RulesJson {
  meta: { version: string; date: string; modes: Mode[]; fundingProfiles: FundingId[]; [k: string]: unknown };
  roomTypes: Record<RoomType, RoomSpec>;
  dimensions: Record<string, unknown>;
  unitSizes: {
    defaultTarget: Record<string, [number, number, number]>;
    personsByRooms: Record<string, number>;
    caps: Record<string, unknown>;
    bandTolerance: number;
    areaPerPersonFlag: number;
  };
  unitTemplates: Record<UnitTypeKey, Omit<UnitTemplate, 'key'>>;
  graphRules: {
    hard: { id: string; check: string; status: string }[];
    soft: { id: string; metric: string; pass?: number; full?: number }[];
    spaceSyntax: Record<string, unknown>;
  };
  typologies: Record<string, unknown>;
  scoring: {
    formula: string;
    terms: { id: ScoreTermId; ref: string; formula: string; weight: number }[];
    presets: Record<string, unknown>;
    [k: string]: unknown;
  };
  orientation: { weights: Record<'S' | 'E' | 'W' | 'N', number>; northSector: [number, number]; quietSideTolerance: number };
  /** RFC 014 (U3): passage widths, Stichflur and circulation-waste parameters (EV-PASSAGE, EV-FLUR-STICH, s_circ_waste) */
  circulation?: CirculationRules;
  /** RFC 014 (U2): weighting of the requested mix (weak by default, strong with option „Mix strikt einhalten“) */
  mixPolicy?: MixPolicyRules;
  /** RFC 014 (E4): variant profiles shown as tags/filters in the UI */
  variantProfiles?: Partial<Record<VariantProfileId, VariantProfileRule>>;
  /** RFC 014 (E3): organisation classes of the access topology and the novelty term */
  organisation?: OrganisationRules;
  /** RFC 014 (U4): reference mode (retrieval + adaptation of Swiss units, internal test build) */
  referenceMode?: ReferenceModeRules;
}

/** RFC 014 (U3a/b): rules.json `circulation`. Lengths in m, areas in m² (rules.json units), converted with core/units. */
export interface CirculationRules {
  passage: {
    /** clear passage width along every circulation path entrance → room door, per mode */
    clearWidth: Record<Mode, number>;
    /** clear width of 'open' edges between two circulation spaces / a circulation space and a Wohnflur day room */
    openingMin: Record<Mode, number>;
    /** raster of the free-polygon test (m) */
    raster: number;
    [k: string]: unknown;
  };
  stich: {
    /** maximal FLUR/DIELE extension beyond the far jamb of the last door (m) */
    maxOvershoot: number;
    /** purposes that justify a longer end: window at the corridor end, storage niche */
    purposes: string[];
    minWindowWidth: number;
    minNicheDepth: number;
    [k: string]: unknown;
  };
  waste: {
    /** s_circ_waste = clamp(1 − wasteM2 / (share · NWF), 0, 1) */
    share: number;
    /** required corridor = union of pathWidth strips entrance → doors + turning areas in front of doors + Garderobe */
    garderobe: [number, number];
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/** RFC 014 (U2): mix weighting; `strict` applies with ProjectOptions.mixStrict. */
export interface MixPolicyRules {
  default: { dpMixWeight: number; selectPrefRatio: number; scoreMixWeight: number };
  strict: { dpMixWeight: number; selectPrefRatio: number; scoreMixWeight: number };
  [k: string]: unknown;
}

/** RFC 014 (E4): one variant profile – membership is decided on the scored variant (tags, not exclusive). */
export interface VariantProfileRule {
  label_de: string;
  /** natural-language definition shown in the UI tooltip */
  definition_de: string;
  [k: string]: unknown;
}

/** RFC 014 (E3) */
export interface OrganisationRules {
  classes: Record<OrganisationClass, { label_de: string; definition_de: string }>;
  novelty: { lambdaOrganisation: number; minDistinctClasses: number; [k: string]: unknown };
  [k: string]: unknown;
}

/** RFC 014 (U4): reference-mode parameters (weights of the situation distance, adaptation limits). */
export interface ReferenceModeRules {
  k: number;
  featureWeights: Record<string, number>;
  adaptation: { maxStretch: number; maxAreaDelta: number; grid: number; [k: string]: unknown };
  attribution_de: string;
  [k: string]: unknown;
}

/** Level field of state-profiles.json. */
export type ProfileLevel = 'hard' | 'hard_override' | 'warning' | 'info' | 'score';

/** One parameter entry of state-profiles.json. */
export interface ProfileParam<T = unknown> {
  value: T;
  ref: string;
  url?: string;
  verified: boolean;
  level?: ProfileLevel;
  note?: string;
}

/**
 * Typed view of research/state-profiles.json: common block + one block per profile (Länder, MBO).
 * A further Land = a further top-level key with the same parameter names; no code change (docs/landesprofil-anlegen.md).
 * A profile block may restate a parameter of `common`; it then replaces the common entry for that profile
 * (value, Fundstelle, verified) – so each Land cites its own statute.
 */
export type StateProfilesFile = { common: Record<string, ProfileParam>; MBO: Record<string, ProfileParam>; SN: Record<string, ProfileParam>; BY: Record<string, ProfileParam> }
  & Partial<Record<LandId, Record<string, ProfileParam>>>;

// =====================================================================================
// 3. Resolved profile (pluggable state profile with provenance)
// =====================================================================================

/**
 * Canonical generator parameter keys. Mapping key → source path is defined in rules/paramMap.ts
 * (module-contracts.md §6). Category decides severity policy:
 *  - 'law'    : from state-profiles.json; verified=false ⇒ never hard (demoted to warning).
 *  - 'funding': from state-profiles.json subsidy blocks or rules.json unitSizes.caps.
 *  - 'design' : from rules.json (Regelwerk); severity comes from the rule registry ("Entwurfsregel").
 */
export interface ParamValueMap {
  // ---------- law (state-profiles.json) ----------
  'law.gk': Record<string, unknown>;
  'law.hochhausAbove': number;
  /** Dok. 78 G1: Hochhausrichtlinie des Landes (SächsHHBauR 2019, HHR BY 2015, MHHR 2008 als Rückfall), Profil `hochhaus`. */
  'law.hochhaus': HochhausLaw;
  'law.elevator.requiredAbove': number;
  /** BE/MV: Aufzugspflicht über so vielen oberirdischen Geschossen; 0 = Höhenregel (law.elevator.requiredAbove) */
  'law.elevator.requiredAboveStoreys': number;
  'law.elevator.car': { stretcher: [number, number]; wheelchair: [number, number]; doorClearWidth: number; frontAreaDIN18040: [number, number]; [k: string]: unknown };
  'law.elevator.exceptions': Record<string, unknown>;
  'law.unitEntryDoor.withElevator': number;
  'law.escape.maxDistance': number;
  'law.escape.routes': { routesPerUnitPerStorey: number; ladderRescueAboveSillHeight: number; [k: string]: unknown };
  'law.escape.singleRouteException': Record<string, unknown>;
  /** SN § 37 Abs. 4 SächsBO 0.90×1.20 · BY Art. 35 Abs. 4 BayBO 0.60×1.00 – NEVER hard-code. */
  'law.rescueWindow': { minClearWidth: number; minClearHeight: number; maxSillAboveFloor: number; maxHorizontalFromEaves: number; [k: string]: unknown };
  'law.stair.minFlightWidth': number;
  'law.stair.geometry': { riser: [number, number]; tread: [number, number]; headroom: number; stepFormula2sPlusA: [number, number]; smallResidentialWidth: number; [k: string]: unknown };
  'law.stairwell.lighting': { windowFreeAreaPerAboveGroundStorey: number; topSmokeVentMinArea: number; [k: string]: unknown };
  'law.stairwell.topSmokeVentAlwaysIf': string;
  /** SN § 34 Abs. 7 SächsBO: required (hard) · BY: no equivalent (warning, good practice). */
  'law.landingBeforeDoor': { required: boolean; minDepth?: number | null; generatorDefault?: string };
  'law.corridor': { smokeCompartmentMax: number; deadEndToSafetyStairMax: number; defaultWarnBelow: number; [k: string]: unknown };
  /** § 30 Abs. 2, 6 SächsBO / Art. 28 Abs. 2, 6 BayBO / § 30 MBO: innere Brandwand ≤ 40 m, an der Innenecke ≥ 5 m (RFC 018). */
  'law.brandwand': { innerCornerMinDistance: number; innerCornerExemptAngleAbove: number; innerFirewallMaxSpacing: number; [k: string]: unknown };
  /** SN § 36 Abs. 3 S. 5-6 SächsBO: true · BY Art. 34 Abs. 3 S. 5 BayBO: false. */
  'law.openWalkwayDeadEnd15m': boolean;
  'law.laubengang': { singleDirectionWindowSillMin: number; [k: string]: unknown };
  'law.window.ratio': number;
  'law.window.deviation': Record<string, unknown> | null;
  'law.clearHeight': { height: number; [k: string]: unknown };
  'law.clearHeight.attic': { height: number; minShareOfArea: number; [k: string]: unknown };
  'law.kitchenRequired': Record<string, unknown>;
  'law.bathRequired': Record<string, unknown>;
  'law.windowlessKitchen': { requires: string };
  'law.storage': Record<string, unknown>;
  'law.barrierFree': BarrierFreeRule;
  'law.din18040': Record<string, unknown>;
  'law.din18040.adoption': Record<string, unknown>;
  'law.railings': Record<string, unknown>;
  'law.smokeDetectors': Record<string, unknown>;
  'law.setback': Record<string, unknown>;
  'law.trennwaende': Record<string, unknown>;
  'law.woflv': { balconyTerraceDefault: number; balconyTerraceMax: number; heightFull: number; heightHalf: number; [k: string]: unknown };
  /** Abweichungsverfahren: SN '§ 67 SächsBO' · BY 'Art. 63 BayBO' (ref carries the citation). */
  'law.deviationProcedure': string;
  // ---------- funding ----------
  'funding.caps': FundingCaps | null;             // null for funding 'free'
  'funding.secondWcFromRooms': number | null;     // BY WFB 2023: 4
  'funding.roomMin': { onePerson: number; twoPersons: number; tolerance: number } | null;
  'funding.bandTolerance': number;
  /** "keine Durchgangs-Individualräume" of the funding profile (BY WFB 2023: 'muss'); null = no funding rule.
   *  A funding 'muss' keeps C-H3 hard even when ProjectOptions.avoidPassThrough is off (RFC 011, D2). */
  'funding.noWalkThrough': 'muss' | 'soll' | null;
  // ---------- design (rules.json / Regelwerk; own assumptions marked in ref) ----------
  'design.rooms': Record<RoomType, RoomSpec>;
  'design.doorClear': { entrance: number; interior: number; interiorR: number; clearHeight: number };
  'design.doorReveal': number;                 // 0.10 m each side (ANNAHME)
  'design.turningArea': Record<string, [number, number]>;
  'design.furnitureClearance': Record<string, unknown>;
  'design.bed': { double: [number, number]; doubleMin: [number, number]; single: [number, number] };
  'design.wbsModule14': [number, number][];
  'design.wbsModuleFreeWall': number;
  'design.kitchenModulesByRooms': Record<string, number>;
  'design.kitchenModuleWidth': number;
  'design.kitchenWorkStripDepth': number;
  'design.diningRectByRooms': Record<string, [number, number]>;
  'design.kitchenDiningMinOpening': number;
  'design.kitchenDiningMaxCentroidDist': number;
  'design.sanitaryCountByRooms': Record<string, number>;
  'design.separateWcFromRooms': number;        // Regelwerk C-H9 (4)
  'design.shaftMaxDist': { WC: number; sink: number };
  'design.grid': [number, number];             // [0.625, 1.25]
  'design.adjacencyMinSharedWall': number;     // 0.9
  'design.windowToFloorTarget': number;        // 0.2
  'design.windowHeight': number;               // rough opening height for the 1/8 linearisation (ANNAHME 1.385)
  'design.windowPier': number;                 // min pier next to a window (ANNAHME 0.36)
  'design.clearHeightQuality': number;
  'design.walls': { outer: number; party: number; core: number; inner: number; shaft: number };
  'design.window': { sill: number; head: number; cornerMin: number; roughWidths: number[]; frenchDoorMin: number };
  'design.diele': { freeRect: [number, number]; garderobe: [number, number] };
  'design.unit': { minWidth: number; defaultTarget: Record<string, [number, number, number]>; personsByRooms: Record<string, number>; areaPerPersonFlag: number };
  'design.typologies': Record<string, unknown>;
  'design.orientation': RulesJson['orientation'];
  'design.daylightDepthFactor': number;        // 2.33
  'design.core': { stairInnerWidthPerFlight: number; stairEye: number; stairRunLength: number; liftShaft: [number, number]; coreWall: number };
  'design.gallery': { width: number; widthMinWithTurning: number; turningEvery: number };
  'design.freisitz': { minDepth: number; targetDepth: number; minArea: number };
  /** rules.json `storage` (RFC 011, D1): how storage is counted and checked; the TARGET comes from ProjectOptions */
  'design.storage': StorageRules;
  /** rules.json `kitchenModes` (RFC 011, D4): separable kitchen bay and closed kitchen criteria */
  'design.kitchen': KitchenRules;
}

/** Typed view of rules.json `storage` (RFC 011). Areas m², lengths m. */
export interface StorageRules {
  /** storage area that must lie INSIDE the unit when the rest is provided outside (Keller) – DD RL III g, WFB BY */
  minInUnitM2: number;
  /** factor with which each kind counts towards the storage target */
  countFactors: { ABSTELL: number; HWR: number; niche: number; cellar: number };
  /** built-in cupboard / niche in DIELE/FLUR ends: min depth × min width (m) */
  niche: { minDepth: number; minWidth: number; maxDepth: number; where: RoomType[]; keepPathWidth: number };
  /** HWR = ABSTELL + washing machine (+ dryer) */
  hwr: {
    minArea: number;
    minWidth: number;
    capM2: number;
    /** appliance footprint (w × d, m) and number of appliances (WM + Trockner) */
    appliance: [number, number];
    appliances: number;
    /** clear depth in front of the appliances by mode */
    clearDepth: Record<Mode, number>;
    /** max distance of the HWR to the own shaft (m), ANNAHME like design.shaftMaxDist.sink */
    shaftMaxDist: number;
  };
  /** separate room target cap (m²): the room never grows beyond this even if the target is larger */
  roomCapM2: number;
  /** recommended size of a separate storage room: its target never falls below this (Nutzer 17.12.2026: 2,5–5 m²) */
  roomTargetMinM2?: number;
  /** target size of a separate storage room when the unit has one (independent of the unit's storage target, 17.12.2026) */
  roomTargetM2?: number;
  /** below this share of the target EV-STORAGE fails (warning); s_storage is continuous */
  warnBelowShare: number;
}

/** Typed view of rules.json `kitchenModes` (RFC 011). */
export interface KitchenRules {
  /** per mode: allowed kind of the kitchen edge (k–e / k–d) and whether k may merge into ESSEN/WOHNEN */
  modes: Record<KitchenMode, { label_de: string; kitchenEdge: string; mergeAllowed: boolean; requiresSeparableBay?: boolean }>;
  /** separable kitchen bay of a Wohnküche (Swiss reference): opening between kitchen bay and Essen/Wohnen (m) */
  bay: {
    minOpening: number;              // ≥ door rough width, so that a door can be fitted later
    maxOpening: number;              // ≤ width a wall + (sliding) door can close
    minArea: number;                 // kitchen bay area after closing (m²)
    ownWindow: 'required' | 'preferred';
    /** kitchen run fits on walls of the bay (modules from design.kitchenModulesByRooms) */
    runInBay: boolean;
  };
  closed: { needsDaylight: boolean; minArea: number; doorTo: ('DIELE' | 'FLUR' | 'ESSEN' | 'WOHNEN')[] };
  /** 1 Zi: KOCHNISCHE inside WOHNEN is always allowed (no own kitchen room required in any mode) */
  kochnischeFromRoomsBelow: number;
}
export type ParamKey = keyof ParamValueMap;
/** Grenzen der gelernten Raumgrößen-Faktoren (GenInput.learnedRoomScale), je Raumtyp */
export const LEARNED_ROOM_SCALE_MIN = 0.7;
export const LEARNED_ROOM_SCALE_MAX = 1.3;
export type ParamCategory = 'law' | 'funding' | 'design';
export type ParamSource = 'base' | 'common' | 'state' | 'funding' | 'mode' | 'project' | 'missing';

export interface BarrierFreeRule {
  trigger: string;                 // "units > 2"
  required: string;
  oneThirdIfElevator: boolean;     // BY true, SN false
  oneThirdRounding?: string;
  combine?: string;                // BY "max(units of one storey, ceil(n/3))"
  rooms: string[];
  washingMachineSpace: boolean;    // BY true (Art. 48 BayBO)
  relief?: string;
  generatorCount?: string;
  /** HE § 54 Abs. 1 HBO: Quote statt Geschossregel – ⌈share · n⌉, höchstens maxUnits */
  quota?: { share: number; maxUnits?: number };
  /** TH § 53 Abs. 1 S. 1 Nr. 2 ThürBO: bei Aufzugspflicht die Wohnungen von so vielen Geschossen */
  storeysIfElevatorRequired?: number;
  /** SL § 50 Abs. 1 S. 2 LBO: bei Aufzugspflicht alle Wohnungen */
  allUnitsIfElevatorRequired?: boolean;
  /** NI § 49 Abs. 1 NBauO: alle Wohnungen (oberhalb des Triggers) */
  allUnits?: boolean;
  /** SL § 50 Abs. 1 S. 4 LBO, HB § 50 Abs. 1 BremLBO: rollstuhlgerechte Wohnungen (R) ab mehr als `above` Wohnungen, je Stufe `count` */
  wheelchairUnits?: { above: number; count: number }[];
  /** NI § 49 Abs. 1 NBauO (je 8), BE § 50 Abs. 1 S. 5 BauO Bln (je 100 ab mehr als 100): ⌊n / per⌋ rollstuhlgerecht, wenn n > above */
  wheelchairEvery?: { per: number; above: number };
  /** RP § 51 Abs. 1 LBauO: eine von den ersten `first` Wohnungen, je `per` weitere eine (volle Gruppen) */
  wheelchairFirstThenEvery?: { first: number; per: number };
  /** SL § 50 Abs. 1 S. 4 LBO: Rollstuhlquote nur bei Aufzugspflicht */
  wheelchairOnlyIfElevatorRequired?: boolean;
  /** BE § 50 Abs. 1 S. 4 BauO Bln: bei Aufzugspflicht dieser Anteil aller Wohnungen (⌈share · n⌉) */
  quotaIfElevatorRequired?: { share: number };
  /** NW § 49 Abs. 1 BauO NRW: Pflicht nur in diesen Gebäudeklassen ('GK3' …); fehlt = alle */
  appliesToGK?: string[];
}

/** Normalised funding caps (m² WoFlV), keyed '1-1', '2-2', '3-3', ... (rooms-persons) and/or persons only. */
export interface FundingCaps {
  profile: FundingId;
  byRoomsPersons: Record<string, number>;
  byPersons: Record<string, number>;
  byRooms: Record<string, number>;
  perExtraPerson: number;
  minArea?: number;
  freisitzOnTopOfCap?: boolean;
}

export interface ProvenanceEntry {
  source: ParamSource;
  layerId: string;          // 'rules.json', 'state-profiles.common', 'state-profiles.SN', 'funding:BY', 'mode:BF', 'project'
  ref: string;
  url?: string;
  verified: boolean;
  level?: ProfileLevel;
  value: unknown;
}

export interface ResolvedParam<K extends ParamKey = ParamKey> {
  key: K;
  value: ParamValueMap[K];
  category: ParamCategory;
  source: ParamSource;
  ref: string;
  url?: string;
  verified: boolean;
  level?: ProfileLevel;
  note?: string;
  /** top layer first */
  chain: ProvenanceEntry[];
}

export interface ProfileGap {
  key: ParamKey;
  usedByRules: RuleId[];
  message_de: string;      // "Profilwert fehlt – Regel nicht prüfbar"
}

/** Project-level rule override. Raising is always allowed; lowering a verified 'law' rule needs a Deviation. */
export interface RuleOverride { enabled?: boolean; severity?: Severity }

/** Abweichung (§ 67 SächsBO / Art. 63 BayBO): explicit, justified, always reported. */
export interface DeviationRequest { justification_de: string }

/** Plain-data resolved profile; transferable to workers. Wrap with rules/profile.profileView(). */
export interface ResolvedProfileData {
  id: string;                         // e.g. 'SN|SN|standard|<hash8>'
  hash: string;                       // stable hash of all values (FNV-1a over stable JSON)
  state: StateId;
  funding: FundingId;
  mode: Mode;
  municipality?: string;
  params: { [K in ParamKey]?: ResolvedParam<K> };
  ruleOverrides: Record<RuleId, RuleOverride>;
  deviations: Record<RuleId, DeviationRequest>;
  gaps: ProfileGap[];
  warnings_de: string[];              // unknown keys, type mismatches, rejected overrides (non-fatal)
  /**
   * RFC 010: data priors resolved for (state, funding, mode) as plain data, so that workers get them with the
   * profile. Sorted by (type, zi). Absent without priors.json (generator keeps its built-in targets/caps).
   * `hash` enters `ResolvedProfileData.hash`.
   */
  priors?: { hash: string; provenance_de: string; attribution_de: string; rooms: ResolvedRoomPrior[] };
}

/** Accessor API returned by rules/profile.profileView(data). Not transferable (has functions). */
export interface ProfileView {
  readonly data: ResolvedProfileData;
  get<K extends ParamKey>(key: K): ParamValueMap[K];          // throws ProfileMissingError
  tryGet<K extends ParamKey>(key: K): ParamValueMap[K] | undefined;
  prov<K extends ParamKey>(key: K): ResolvedParam<K>;
  has(key: ParamKey): boolean;
  /** scalar metres → integer mm (round) */
  mm(key: ParamKey, pick?: (v: any) => number): Mm;
  /** room spec with mode applied (minWidthBF etc. when mode != standard) */
  room(type: RoomType): RoomSpec & { effMinWidth: Meter; effMinArea: Meter };
  /** ParamRef list for findings */
  refs(keys: ParamKey[]): ParamRef[];
  /** Returns a view that records every key read (per-stage dependency tracking, cache invalidation). */
  track(stage: Stage): TrackedProfileView;
  readonly mode: Mode;
  readonly state: StateId;
  /** RFC 010: content hash of the data priors resolved into this profile; undefined without priors.json */
  readonly priorsHash?: string;
  /** RFC 010: DE-scaled prior of a room type for a unit with `zi` rooms; null if no prior (callers fall back) */
  roomPrior?(type: RoomType, zi: number): ResolvedRoomPrior | null;
}

export interface TrackedProfileView extends ProfileView {
  readonly stage: Stage;
  /** sorted, deduplicated */
  reads(): ParamKey[];
  /** hash over the values of reads(); part of stage cache keys */
  subsetHash(): string;
}

// =====================================================================================
// 4. Generator input
// =====================================================================================

export interface MixTarget {
  unitType: UnitTypeKey;
  /** 0..1, shares sum to 1 (normalised by loader) */
  share: number;
  /** optional WoFlV band override [min, max] m² */
  areaRange?: [M2, M2];
  persons?: number;
}

/**
 * Eckgelenk einer schiefen Ecke in der rechtwinkligen Fassung (Plan-Koordinaten, mm). Das Gelenk ist das Rechteck
 * {p − u·intoB − v·intoA : 0 ≤ u ≤ spanU, 0 ≤ v ≤ spanV}: p = Innenecke (Drehpunkt), intoA/intoB = Einheitsvektoren von p in
 * den ersten (unverändert) bzw. zweiten Schenkel (zurückgedreht). Die Gelenkseite zum ersten Schenkel und die Außenfassade
 * gegenüber dem zweiten Schenkel gehören zur Lage A, die übrigen beiden Seiten zur Lage B.
 */
export interface SkewJointInput {
  p: Vec2;
  intoA: Vec2;
  intoB: Vec2;
  /** Ausdehnung quer zum ersten Schenkel (dessen Tiefe), mm */
  spanU: Mm;
  /** Ausdehnung quer zum zweiten Schenkel (dessen Tiefe), mm */
  spanV: Mm;
  /** tan |Δ| der Drehung rechtwinklig → echt */
  tan: number;
  /** das echte Gelenk ist kleiner als das rechtwinklige (spitze Ecke): der Eckraum verliert Fläche */
  shrink: boolean;
}

/** Eckgelenk im Slot-Rahmen (SlotContext.skew): Gelenkrechteck und Anker der beiden Lagen (Rechtecke, slot-lokal, mm) */
export interface SkewSlotCtx {
  joint: Rect;
  /** Bereiche, deren Berührung einen Raum an Lage A bindet: Schenkel A, Außenfassade A, Kerne im Schenkel A */
  a: Rect[];
  b: Rect[];
  /**
   * Kerne im Gelenk (nur spitze Ecke: der Keil zum Kern schließt sich, kein Trapezkern): der Host wählt ihre Lage selbst
   * (host/skew.ts, beide Lagen probiert); `coreFrames` = die Lagen, in denen der Kern nicht schon am Nachbarschenkel klemmt
   */
  cores: Rect[];
  coreFrames: ('A' | 'B')[];
  /** Innenecke (Drehpunkt) als Punkt-Rechteck: Berührungen nahe an ihr ergeben nur einen schmalen Keil (Vorsatzschale) */
  pi: Rect;
  /** Außenfassaden des Gelenks (für den Eckraum): Bereich jenseits der Fassade A bzw. B */
  facA: Rect;
  facB: Rect;
  tan: number;
  shrink: boolean;
}

export interface FixedCore {
  id: Id;
  /** plan coordinates (before LOCAL rotation) */
  polygon: Polygon;
  kind: 'stair' | 'stair+lift';
  /**
   * Externer Kern (Dok. 70, Knotenmodul „Kern im Keil“): der Kern steht im Nachbarstück jenseits einer Haustrennwand dieses
   * Abschnitts (außerhalb des Umrisses). `polygon` ist ein achsparalleles Ersatzrechteck an dieser Trennwand, `a`/`b` das Stück der
   * Trennwand (Plan-mm), an dem Podest bzw. Flur des Kerns anliegen: nur dort darf die Wohnungstür in der Trennwand liegen. Der
   * Kern selbst gehört zum Nachbarstück – Zeichnung und Kernliste dieses Abschnitts enthalten ihn nicht.
   */
  external?: {
    a: Vec2;
    b: Vec2;
    /**
     * Eigener Kern des Keils (Dok. 70 §2): der Kern gehört zu diesem Plan und steht unverändert in `polygon` (Kernart nach Größe,
     * Podest zur Wohnung, Stichflur des Eckkerns am Ende `b`); er wird gezeichnet und ausgeliefert. Ohne: Ersatzkern des Nachbarstücks.
     */
    own?: true;
  };
}

export interface FacadeTagInput { edgeIndex: number; tags: FacadeTag[] }

/**
 * Trennwand-Spanne einer Umrisskante (Paket G2, Dok. 56 §1.2): Stück der Kante `edgeIndex`, an das ein Nachbarabschnitt stößt
 * (Stoß-Ecke: der abgehende Arm beginnt an der Längsseite des durchlaufenden). Der Generator führt das Stück als eigene Fassade
 * mit Tag 'noWindows' (keine Fenster, keine Freisitze, keine belichtete Seite); die übrige Kante behält ihre Fassaden-ID.
 * `a`/`b`: Plan-Koordinaten (mm) auf oder nahe der Kante; maßgeblich ist ihre Projektion auf die Kante.
 */
export interface PartyWallSpanInput { edgeIndex: number; a: Vec2; b: Vec2 }

/**
 * Lärmwert einer Fassade (UMW-L*, Schnittstelle für Lärmkarten der App/des Servers). Eine der Angaben genügt; Vorrang:
 * levelDbA vor lpb vor class. levelDbA = maßgeblicher Außenlärmpegel La in dB(A) (DIN 4109-2, Tag; bei Schlafräumen
 * der um 3 dB erhöhte Nachtwert, wenn höher).
 */
export interface FacadeNoiseLevel {
  levelDbA?: number;
  /** Lnight in dB(A) aus der Lärmkarte, mit Eigenabschirmung (UMW-L9: Schlafräume); ohne Angabe gilt die Tagstufe */
  levelNightDbA?: number;
  /** Lden in dB(A) aus der Lärmkarte, mit Eigenabschirmung (UMW-L11: Freisitz) */
  levelDenDbA?: number;
  lpb?: Laermpegelbereich;
  class?: NoiseClass;
  /** Herkunft für den Bericht (z. B. 'Lärmkarte Straßenverkehr 2022') */
  source_de?: string;
}

export interface FacadeNoiseInput extends FacadeNoiseLevel { edgeIndex: number }

/**
 * Besonnung und Tageslicht einer Fassade (Regelwerk Umweltfaktoren UMW-B5–B8, Dok. 49), aus der Sonnenrechnung des Servers
 * mit Verschattung durch Umgebung und eigene Baukörper. Fehlt die Angabe, gilt die Näherung EV-13 je Himmelsrichtung.
 */
export interface FacadeSunLevel {
  /** mögliche Sonnenstunden am 21.3. (Tag-und-Nacht-Gleiche), ungünstigstes Wohngeschoss */
  hours21Mar?: number;
  /** mögliche Sonnenstunden am 17.1. (DIN 5034-1), ungünstigstes Wohngeschoss */
  hours17Jan?: number;
  /** Vertical Sky Component in % (BRE 209), ungünstigstes Wohngeschoss */
  vscPct?: number;
  /** Herkunft für den Bericht */
  source_de?: string;
}

export interface FacadeSunInput extends FacadeSunLevel { edgeIndex: number }

/**
 * Standortgefahren des Grundstücks (Regelwerk Umweltfaktoren UMW-H*, UMW-R1, UMW-S1, Dok. 49), aus öffentlichen Karten des
 * Servers. Jede Angabe optional; fehlt sie, gilt „nicht bekannt“ (kein Befund, keine Wirkung).
 */
export interface SiteHazardsInput {
  /** festgesetztes/vorläufig gesichertes Überschwemmungsgebiet (HQ100), § 76/78 WHG */
  floodHQ100?: boolean;
  /** Risikogebiet / Hochwassergefahrenfläche HQextrem, § 78b WHG */
  floodHQextrem?: boolean;
  /**
   * HQ100 laut Landesdienst festgesetzt bzw. vorläufig gesichert (§ 76 WHG, UMW-H1); false: Landesdienst hat geantwortet,
   * keine Festsetzung (HQ100 dann nur Gefahrenfläche, UMW-H2); fehlt: Festsetzung nicht bekannt (ebenfalls UMW-H2)
   */
  floodDesignated?: boolean;
  /** Wassertiefe am Baukörper bei HQ100 (bzw. HQextrem, wenn nur diese bekannt) in m */
  floodDepthM?: number;
  /** größte Wassertiefe der Starkregen-Hinweiskarte (Szenario extrem) am Baukörper in m */
  heavyRainDepthM?: number;
  /** Radonpotential bzw. Radonvorsorgegebiet (StrlSchG § 121) */
  radon?: { potential?: number; precautionArea?: boolean };
  /** Abstand zum nächsten Störfall-Betriebsbereich in m (12. BImSchV) und, falls bekannt, dessen Achtungsabstand */
  seveso?: { distanceM: number; guidanceDistanceM?: number };
  /** Herkunft je Angabe für den Bericht (Dienst, Datenstand, Namensnennung) */
  sources_de?: string[];
}

/** Umweltdaten der Eingabe (Regelwerk Umweltfaktoren). Fehlt das Feld, gelten nur die Fassaden-Tags. */
export interface EnvironmentInput {
  /** Lärm je Umrisskante; überschreibt die Lärmwirkung der Tags noisy/quiet derselben Kante */
  facadeNoise?: FacadeNoiseInput[];
  /** Hauptwindrichtung (Herkunft, Azimut im Uhrzeigersinn ab Nord, Grad); Mitteleuropa meist West–Südwest (≈ 240°) */
  windFromDeg?: Deg;
  /** Besonnung/Tageslicht je Umrisskante (UMW-B5–B8); ersetzt die Näherung EV-13 derselben Kante */
  facadeSun?: FacadeSunInput[];
  /** Standortgefahren (UMW-H*, UMW-R1, UMW-S1) */
  hazards?: SiteHazardsInput;
}

export interface BuildingParams {
  storeys: number;                    // above ground incl. ground floor
  storeyHeight: Mm;                   // floor-to-floor, default 3000
  slabThickness: Mm;                  // default 250 (lichte Höhe = storeyHeight − slab)
  /** FFL of the highest storey with Aufenthaltsräume above mean ground; default (storeys-1)*storeyHeight */
  topFloorFFL?: Mm;
  /** FFL of the generated Regelgeschoss (for rescue-window sill > 8 m checks); default topFloorFFL */
  storeyFFL?: Mm;
  unitsTotalEstimate?: number;        // for BF rule (BY one third) – defaults to units/floor × storeys
}

/** Deterministic work budgets. Never time based (time is only the safety brake). */
export interface GenBudget {
  maxSkeletons: number;               // 12
  maxPartitionsPerSkeleton: number;   // 6
  maxExpansionsPerContext: number;    // 20 000 grammar expansions
  maxRepairNodes: number;             // 4 096 DFS nodes per contact repair
  maxPolishSweeps: number;            // 60
  derivationsPerContext: number;      // 3
  floorBeam: number;                  // 6
  /** safety brake in ms; if hit, results are flagged aborted ("nicht reproduzierbar") */
  safetyMs: number;                   // 15 000
}

/** RFC: verankerte Teilung (Konzept Schritt 2). Ein Feld der vom Baukörper vorgegebenen Teilung, in PLAN-mm
 * (dasselbe Koordinatensystem wie {@link GenInput.outline}), mit fest vorgegebenem Wohnungstyp. */
export interface AnchoredField {
  rect: Polygon;        // Feld-Rechteck, Plan-mm
  /** alle Kacheln des Felds (Plan-mm), z. B. L-Feld am Kern = zwei Rechtecke; fehlt = nur {@link rect} (Dok. 41 Schritt 1d) */
  rects?: Polygon[];
  unitType: UnitTypeKey; // fixer Typ dieses Feldes
  /**
   * größerer Typ, den ein eigenes Wohnungsmuster des Büros hier tragen darf (Teilung der Engine, Nutzer 29.11.2026: flache Endfelder
   * am Flurring des Punkthochhauses). Der Adapter hebt das Feld an (unitType = upType, fallbackType = alter Typ), wenn das Büro ein
   * freigegebenes Muster dieses Typs hat
   */
  upType?: UnitTypeKey;
  /**
   * Feld angehoben (siehe {@link upType}): der Generator nimmt hier nur Grundrisse aus eigenen Mustern des Büros – ohne einen solchen
   * plant er das Feld als fallbackType (eingebaute Muster und Zonenplan des größeren Typs passen nicht in das Feld)
   */
  fallbackType?: UnitTypeKey;
  /**
   * Staffelgeschoss (Nutzer 17.12.2026: „Also der unten“ – der Grundriss des Staffelgeschosses entsteht aus dem Geschoss darunter): Muster
   * der Wohnung darunter. Der Generator plant das Feld zuerst nur mit diesen Mustern, erst ohne Ergebnis frei
   */
  patternIds?: string[];
  /**
   * Staffelgeschoss (Neustadt Abschnitt 1, 19.12.2026): Feld aus der Teilung des Geschosses darunter, an der zurückspringenden Fassade
   * gekürzt. Findet der Generator für den Typ keinen Grundriss, plant er es einen Typ kleiner (wie bei {@link patternIds})
   */
  below?: true;
  /**
   * Feldgrenzen vom Nutzer gesetzt (Grundriss-Editor, Dok. 52 E5: verschobene Wohnungstrennwand): die Kanten rasten nicht auf
   * Kernlinien (Fangweite der Engine-Felder), nur auf das Raster und die Fassaden – sonst spränge die Grenze zurück
   */
  user?: true;
  /**
   * Planungshinweis Tagzone (Plan-mm, Rechteck): der Wohnraum liegt über dieser Zone, Schlafräume und Nebenräume (Bad, WC, Abstellraum)
   * nehmen keine Fassade in ihr (Dok. 69 §16 R3/R4: die Polygonecke einer Kreuzteilung gehört dem Wohnraum). Eine Entwurfsvorgabe der
   * Teilung, kein Umweltdatum: sie ändert weder Besonnung, Lärm noch Ausrichtung und erscheint in keinem Befund
   */
  dayZone?: Polygon;
  /**
   * Fläche der Tagzone, die beim Setzen auf den echten Umriss entfällt (m²; Polygonecke schneidet die Plattenecke): der Wohnraum über der
   * Zone braucht sie als Reserve über seiner Mindestfläche. Nur mit {@link dayZone}
   */
  dayZoneLossM2?: number;
  /**
   * Zuwachs der Raumtiefe an den geraden Fassaden beim Setzen auf den echten Umriss (m; Platte kleiner als die Wohnung): die Räume dort
   * wachsen, ihre Fenster nicht – der Fensterbedarf rechnet mit der gewachsenen Fläche. Nur mit {@link dayZone}
   */
  facadeGrowthM?: number;
  /**
   * Ecke dem Nachtraum (Dok. 69 §22, Nutzer 23.11.2026, Zwölfeck): die Polygonecke ist flach (alle Innenwinkel ≥ 145°), der Wohnraum
   * liegt an der Halbseite neben dem Bad (Küche am Badschacht), ein Zimmer nimmt die Ecke. Nur mit {@link dayZone}
   */
  cornerNight?: boolean;
  /**
   * Echter Umriss der Wohnung (Plan-Koordinaten wie {@link rect}), wenn die Platte ihn nur näherungsweise abdeckt (Windmühle: die Platte
   * ragt über die Polygonecke, an den geraden Halbseiten reicht die Wohnung über die Platte hinaus). Mit {@link cornerNight}: Raumflächen
   * werden gegen ihn geprüft (Dok. 69 §22)
   */
  realOutline?: Polygon;
}
/** Verankerte Teilung: der Generator sucht nur noch Grundrisse INNERHALB dieser Felder. Die Kerne kommen weiter
 * über {@link GenInput.fixedCores}; hier stehen die Feldgrenzen (Trennwände dürfen um ±{@link tolMm} abweichen) und
 * der fixe Typ je Feld. Fehlt das Feld, sucht der Generator wie bisher frei. */
export interface AnchoredDivision {
  fields: AnchoredField[];
  /**
   * Erschließungsform der Teilung (Dok. 63): 'Mittelgang' = Giebelspänner (RFC 022) – Flur in der Tiefenmitte, der Kern der Teilung
   * an der Fassade; die Felder liegen wie die Slots von giebelSteps. Fehlt = nach Wohnungen je Kern (bzw. Galerie-Tag)
   */
  access?: 'Mittelgang' | 'Flur';
  /** Dok. 81 §11: Hochhaus-Mittelgang – Brandschutzweg, für den die Engine den Kern reserviert hat ('A' = K1-M, 'B' = K2-F2,
   *  'C' = zwei Treppenräume K3-F und K3-T, Dok. 81 Phase G) */
  hochhausRoute?: 'A' | 'B' | 'C';
  /** Dok. 78 G3 ('Flur', Punkthaus-Hochhaus): Flurstreifen neben dem Hochhauskern, Plan-mm (Erschließung, nie Wohnfläche) */
  corridors?: Polygon[];
  /** erlaubte Abweichung der Trennwände von der Feldgrenze, mm; Standard = AXIS_GRID_MM (625) */
  tolMm: number;
}

export interface GenInput {
  schemaVersion: typeof MODEL_SCHEMA_VERSION;
  /** floor-plate outline (outer face of outer walls), plan coordinates, mm */
  outline: Polygon;
  /** azimuth (clockwise from north) of the plan +Y direction; 0 = plan up is north */
  northDeg: Deg;
  facadeTags?: FacadeTagInput[];
  /** Trennwand-Spannen innerhalb von Umrisskanten (Stoß eines Nachbarabschnitts an der Längsseite); fehlt = keine */
  partyWallSpans?: PartyWallSpanInput[];
  /** Regelwerk Umweltfaktoren: Lärmwerte je Fassade, Hauptwindrichtung */
  environment?: EnvironmentInput;
  fixedCores?: FixedCore[];
  fixedShafts?: Polygon[];
  /**
   * Treppe und Aufzug der Kerne im Geschoss darunter (Staffelgeschoss, Nutzer 13.12.2026: „Treppen und Aufzug (generell Kerne) sollten
   * in allen Geschossen immer gleich sein“): Skelette, deren Kerne Treppe und Aufzug an derselben Stelle haben, gehen allen anderen
   * vor. Ohne Angabe oder ohne passendes Skelett: keine Wirkung.
   */
  fixedCoreLayouts?: { stair: Polygon; lift?: Polygon }[];
  /**
   * Schiefe Ecken (host/skew): Eckgelenke, die der Host nach dem Planen um die Innenecke zurückdreht. Der Generator bevorzugt
   * dort Grundrisse, die sich starr zurückdrehen lassen (Kosten 'skewChain' / 'skewCorner', gen/unit/skewJoint.ts). Ohne
   * Angabe: keine Wirkung.
   */
  skewJoints?: SkewJointInput[];
  /** Konzept Schritt 2: verankerte Teilung des Baukörpers (Felder + Typ je Feld). Undefiniert = freie Suche. */
  anchoredDivision?: AnchoredDivision;
  /**
   * Umbau Dok. 41, Phase 1: 'v2' plant bei verankerter Teilung genau EINE Aufteilung (die beste innerhalb der Felder)
   * statt bis zu maxPartitionsPerSkeleton je Durchgang – keine freie Typwahl, kein k_net-Durchgang 2, keine
   * Sperr-Runden. Ohne verankerte Teilung und bei 'legacy'/undefiniert bleibt das Verhalten unverändert.
   */
  pipeline?: 'legacy' | 'v2';
  /**
   * Dok. 41: kein automatischer Rückfall auf die freie Suche, wenn die verankerte Teilung keine Variante liefert. Das
   * Ergebnis bleibt dann leer und nennt je Wohnung ohne Grundriss eine Ablehnung 'FIELD-NO-PLAN'.
   */
  noFreeFallback?: boolean;
  /**
   * Nutzer 04.12.2026: der feste Eckkern der Teilung rückt mit seinen Kanten an der Innenecke auf die Achsen der Außenwände
   * (gen/floor/plate.ts snapCoreToFacadeAxes), damit Kern- und Außenwand in einer Flucht durch einen Knoten laufen. Nur ohne
   * Zurückdrehen (host/adapter: Abschnitte ohne schiefen Knick); fehlt: Kern unverändert.
   */
  coreFacadeFlush?: boolean;
  /**
   * Schiefe Ecke (Nutzer 12.12.2026): der feste Eckkern rückt an der Innenecke bis an die Innenkante der Außenwand
   * (gen/floor/plate.ts snapCoreToFacadeInner), das Podest wird bis auf die Laufbreite kürzer. Setzt host/adapter statt
   * coreFacadeFlush für Abschnitte mit zurückgedrehtem Knick.
   */
  coreInnerFlush?: boolean;
  /**
   * Erschließung auf Wunsch (Nutzer 29.11.2026, Engine-Teilung mit `eckkern`): 'eckkernLaubengang' = ein Winkel mit dem Kern in der
   * Innenecke und Laubengängen an den Innenseiten (Skelette „Laubengang ab Eckkern“, mit Außentreppe am Ende einer Galerie bei zwei
   * Laubengängen). Die Skelettsuche nimmt dann nur diese Skelette – zwei Laubengänge vor einem; ohne passendes Skelett wie ohne Wunsch.
   */
  accessPreference?: 'eckkernLaubengang';
  /**
   * Laubengang (14.11.2026): Kerne nur innerhalb des Umrisses – der Umriss ist der Baukörper der Engine (Blockrand,
   * Riegel), ein Aufzugs- oder Treppenturm vor der Galerie stünde im Straßenraum bzw. Hof und fehlte in 3D und Kennzahlen.
   * Der Laubengang nimmt dann den Laubengangkern mit innenliegendem Aufzug ('stairLaubengang+lift') statt des Turms.
   */
  coresInsideOutline?: boolean;
  /**
   * Staffelgeschoss (Dok. 118/119): Der Treppenkern läuft aus dem Regelgeschoss durch, das Geschoss ist aber weniger tief. Hinter dem
   * Kern genügen dem Zweispänner dann STAFFEL_BEHIND_MIN_MM statt 2,50 m (Bad oder Flur der Wohnung, kein Aufenthaltsraum).
   */
  staffelFloor?: boolean;
  /**
   * Knotenmodul „Kern im Keil“ (Dok. 70, host/keil.ts): Nutzfläche (m²) der echten Platte, wenn der Host den rechtwinklig geplanten
   * Grundriss danach auf eine größere Fläche setzt (Eckwohnung im Keil: die Schrägen nimmt der Wohnraum auf). Gilt nur für D-11
   * (Summe der Mindestflächen ≤ 95 % NUF); fehlt = Schätzung aus dem Umriss.
   */
  nufHintM2?: number;
  state: StateId;
  funding: FundingId;
  mode: Mode;
  municipality?: string;
  building: BuildingParams;
  mix: MixTarget[];
  /** restrict typologies; empty/undefined = automatic (A-14) */
  typologies?: Typology[];
  preset: ScoringPresetId;
  weightsOverride?: Partial<Record<ScoreTermId, number>>;
  /** RFC 019: own group weights (relative, normalised to Σ = 1); given groups replace the preset's, the others scale */
  groupWeightsOverride?: Partial<Record<ScoreGroupId, number>>;
  nVariants: number;                  // 10..20, default 15
  seed: number;                       // uint32
  effort: Effort;                     // maps to DEFAULT budgets (module-contracts §4.7)
  budgetOverride?: Partial<GenBudget>;
  exploration: boolean;               // show variants with hard violations (G = Π(1-0.15v))
  projectOverrides?: Partial<{ [K in ParamKey]: ParamValueMap[K] }>;
  /** user justification text per overridden hard_override param (logged in report) */
  overrideJustifications?: Partial<Record<ParamKey, string>>;
  ruleOverrides?: Record<RuleId, RuleOverride>;
  deviations?: Record<RuleId, DeviationRequest>;
  /**
   * Lernen aus Korrekturen (Dok. 52 §3, Paket L-b): Faktor je Raumtyp auf Ziel- und Plausibilitätsfläche der Raumgrößen-Priors
   * (z. B. { BAD: 1.1 } = Bäder 10 % größer anstreben). Gelernt aus Nutzerkorrekturen (Server, apps/api lib/learning.ts), auf
   * LEARNED_ROOM_SCALE_MIN…MAX begrenzt; harte Mindest- und Höchstflächen (RoomSpec.minArea/maxArea) bleiben unverändert.
   * Fehlt das Feld oder ist es leer, rechnet der Generator wie ohne Lernen (gleicher Profil-Hash).
   */
  learnedRoomScale?: Partial<Record<RoomType, number>>;
  /**
   * User options of the office (RFC 011, D1–D4). Absent fields = DEFAULT_PROJECT_OPTIONS; the defaults reproduce
   * the behaviour before RFC 011 except for the new rules (WC cap, storage check). Resolve with
   * core.resolveProjectOptions(); stage cache keys use the RESOLVED options (absent ≡ explicit defaults).
   */
  options?: ProjectOptionsInput;
}

/** Kitchen layout wanted by the user (RFC 011, D4). */
export type KitchenMode =
  /** generator offers open (separable) and closed kitchens; ranking decides */
  | 'auto'
  /** Wohnküche: kitchen open to Essen/Wohnen, but as a separable bay (could later be closed by a wall/door) */
  | 'wohnkueche'
  /** closed kitchen: own room with door and window */
  | 'geschlossen';

/** RFC 017: Freisitz wanted by the user – 'auto' (balcony or loggia, ranking decides), 'balkon' (no loggia patterns),
 *  'loggia' (patterns with a loggia leaf preferred; a balcony is reported as EV-FREISITZ info). */
export type FreisitzMode = 'auto' | 'balkon' | 'loggia';
export const FREISITZ_MODES: readonly FreisitzMode[] = ['auto', 'balkon', 'loggia'] as const;

/** RFC 024 L3: second escape route – 'leiter' (rescue equipment of the fire brigade) or 'baulich' (a second notwendige
 *  Treppe, e.g. no fire-brigade access): every unit then reaches two stairs over open circulation. */
export type SecondEscapeMode = 'leiter' | 'baulich';
export const SECOND_ESCAPE_MODES: readonly SecondEscapeMode[] = ['leiter', 'baulich'] as const;
/** RFC 024 L6: office attitude towards the Laubengang (Begegnungsort vs. Privatsphäre); default 'neutral'. */
export type GalleryAttitude = 'gewinn' | 'neutral' | 'nachteil';
export const GALLERY_ATTITUDES: readonly GalleryAttitude[] = ['gewinn', 'neutral', 'nachteil'] as const;

/** Storage planning (RFC 011, D1). Areas in m². */
export interface StorageOptions {
  /** plan storage (separate ABSTELL/HWR room when feasible) and check the total against the target; default true */
  enabled: boolean;
  /** storage target per unit (office standard "angemessene Größe"), default 5.0 m² – a DESIGN target, not law */
  targetM2: M2;
  /** storage outside the floor (Kellerabteil) counted towards the target ("Keller anrechnen"); default 0 */
  cellarM2: M2;
  /** niches / built-in cupboards at DIELE/FLUR ends count towards the target; default true */
  countNiches: boolean;
  /** label the storage room as HWR with washing machine: 'auto' (at the shaft or when required), 'prefer', 'never' */
  hwr: 'auto' | 'prefer' | 'never';
}

export interface ProjectOptions {
  storage: StorageOptions;
  /** "Durchgangszimmer vermeiden" (C-H3); default true. Off ⇒ C-H3 on individual rooms reported as info only,
   *  unless a funding profile requires it ('funding.noWalkThrough' = 'muss'). A door to FREISITZ never counts. */
  avoidPassThrough: boolean;
  kitchenMode: KitchenMode;
  /** RFC 012: option „Datenmuster (ungeprüft, Vorschau)“; default false. On ⇒ the unreviewed data-mined pattern
   *  candidates (pattern-candidates.json, not rejected by the office) are added to the library. Office-approved data
   *  patterns (patterns-accepted.json) are part of the library regardless of this option. */
  dataPatternsPreview: boolean;
  /** RFC 013: option „Vorlagenvarianten“; default 'aus'. 'vorlagen' adds the variant topologies of rules.json
   *  unitTemplates.<Zi>.variants with status 'vorlage' to the certified instances, 'sonderloesungen' also those with
   *  status 'sonderloesung' (explicit deviations from Regelwerk C4 conventions, reported in the trace). */
  templateVariants: TemplateVariantMode;
  /** RFC 014 (U2): option „Mix strikt einhalten“; default false. False ⇒ floor-plan quality before the requested mix
   *  (rules.json mixPolicy.default: weak DP mix weight, requested types ranked first only on near-ties); true ⇒
   *  mixPolicy.strict (the weighting before RFC 014). */
  mixStrict: boolean;
  /** RFC 014 (U4): option „Referenzmodus (Schweizer Vorbilder)“; default true in the internal test build. On ⇒ the
   *  most similar Swiss units of the reference library are adapted to the slot and compete with patterns, strategies
   *  and blocks; the „Warum?“ panel names the source (CC BY 4.0 attribution). Off ⇒ no reference candidates. */
  referenceMode: boolean;
  /** RFC 015: option „Entwurfsstrategien“ ('aus' | 'standard' | 'sonderloesungen'); default 'aus'. On ⇒ the strategy
   *  engine (gen/strategy) recognises the slot situation, selects applicable strategies of the catalogue and adds the
   *  layouts of their zone hints to the derivations (trace 'STRATEGIE' with source kind 'strategy'). Off ⇒ unchanged. */
  strategies: StrategyMode;
  /** RFC 017 (E3): option „Aufzug ab n Geschossen“ (office rule, stricter than § 39 Abs. 4 SächsBO / Art. 37 Abs. 4
   *  BayBO); default 4 (decision 2026-11-02). Every core gets a lift if storeys ≥ n or the law requires one; null ⇒
   *  law only. An office lift is not an Aufzugspflicht: law checks (BY one-third rule) keep the statutory trigger. */
  liftFromStoreys: number | null;
  /** Reserve auf Mindestfläche/-breite der Räume für Teile mit spitzem schiefem Eckgelenk (host/skew: das echte Gelenk ist kleiner
   *  als das rechtwinklige). Nur gesetzt, wenn ≠ 1 (sonst unverändert, Ergebnis-Hashes stabil). */
  skewRoomMinScale?: number;
  /** Nutzer 03.11.2026: option „Alle Wohnungen durchgesteckt“ (e.g. second escape route over the opposite facade);
   *  default false. On ⇒ only typologies whose units all reach both long facades (Zweispänner, Laubengang) and several
   *  stair cores on a short bar are no deviation. Off ⇒ a second core with ≤ 2 units per core is a severe deviation. */
  allThrough: boolean;
  /** RFC 017: option „Freisitz“ ('auto' | 'balkon' | 'loggia'); default 'auto'. */
  freisitz: FreisitzMode;
  /** RFC 024 L3: option „2. Rettungsweg“ ('leiter' | 'baulich'); default 'leiter'. */
  secondEscape: SecondEscapeMode;
  /** RFC 024 L6: option „Laubengang“ ('gewinn' | 'neutral' | 'nachteil'); default 'neutral'. */
  galleryAttitude: GalleryAttitude;
  /** Dok. 78 G1: Brandschutzweg im Hochhaus ('A' baulich, 'B' Sprinkler, 'C' zwei Treppenräume, 'auto'). Nur gesetzt, wenn
   *  ≠ 'auto' (Ergebnis-Hashes stabil). */
  fireRoute?: FireRoute;
  /** Dok. 78 G1: Hochhaus-Vorschau – LBO-HOCHHAUS bricht nicht ab, der Generator plant mit den heutigen Kernen und meldet die
   *  Hochhausregeln (noch ohne Hochhauskern). Nur gesetzt, wenn true. */
  highRisePreview?: boolean;
  /** Eigene Wohnungsmuster des Büros (vom Assistenten entworfen, vom Büro freigegeben; Nutzer 29.11.2026): werden der Bibliothek
   *  angehängt. Nur gesetzt, wenn nicht leer (Ergebnis-Hashes ohne eigene Muster stabil). */
  customPatterns?: UnitPattern[];
  /** Eingebaute Muster nur für angehobene Felder der Teilung (Slot.fallbackType; host/upgradePatterns.ts): in anderen Slots verworfen.
   *  Nur gesetzt, wenn ein Feld angehoben wurde. */
  upgradeOnlyPatterns?: string[];
  /** Option „Rollstuhlgerechte Wohnungen mitplanen“ (29.11.2026): im Modus BF plant das Regelgeschoss die nach Landesrecht
   *  geforderten R-Wohnungen in den größten Slots im Modus R (gen/floor/context.ts rSlotIds). Nur gesetzt, wenn an. */
  wheelchairUnits?: boolean;
  /** Fassadenraster (Dok. 94 §7 Schritt 1): Feldmaß und Formatfamilie der Fensterbreiten (Rohbau, mm); nur gesetzt, wenn gewählt */
  facadeGrid?: FacadeGridOption;
  /** Anrechnung von Balkonen und Loggien auf die Wohnfläche (§ 4 Nr. 4 WoFlV: in der Regel ein Viertel, höchstens die Hälfte;
   *  Nutzer 13.12.2026 „Freisitze einstellbar zu 1/4 oder 1/2 der Wohnfläche anrechnen“). Nur gesetzt, wenn ≠ law.woflv-Vorgabe. */
  freisitzShare?: number;
}

/** Dok. 78 § 2.2: Brandschutzweg im Hochhaus. A baulich ohne Sprinkler (Sicherheitstreppenraum außen am offenen Gang),
 *  B mit Sprinkler (Sicherheitstreppenraum innen mit Vorraum), C zwei notwendige Treppenräume (bis 30 m, SN/BY). D (über 60 m)
 *  ist noch nicht gebaut. */
export type FireRoute = 'A' | 'B' | 'C' | 'auto';
export const FIRE_ROUTES: readonly FireRoute[] = ['auto', 'A', 'B', 'C'] as const;
/** Höhenstufe nach Fußboden des obersten Aufenthaltsgeschosses: über 22 bis 30 m, über 30 bis 60 m, über 60 m. In der
 *  Muster-Fassung gibt es die Grenze 30 m nicht; dann ist die erste Stufe 'bis60'. */
export type HochhausTier = 'bis30' | 'bis60' | 'ueber60';

/** Profilwert `hochhaus` (state-profiles.json; Maße in m, Flächen in m²). */
export interface HochhausLaw {
  tierHeights: number[];
  safetyStairUpTo60m: number;
  exteriorIfNoSprinkler: boolean;
  allSafetyStairsAbove60m: boolean;
  twoStairwellsUpTo30m: boolean;
  escapeRouteWidth: number;
  unitDoorToCorridor: number;
  maxDistance: number;
  deadEnd: number;
  stairDoorDistance: number;
  fireLiftCoverage: number;
  fireLiftLobbyMinArea: number;
  fireLiftDoorToCorridorDoor: number;
  fireLiftCar: [number, number];
  liftsPerStorey: number;
  sharedLobbyUpTo60m: boolean;
  unitsAtLobbyWithSprinkler: number;
  cellMaxUnitArea: number;
  cellParapet: number;
  [k: string]: unknown;
}

/** Ein Brandschutzweg in der Vorprüfung: zulässig in Stufe und Land, gebaut im Generator, Begründung. */
export interface FireRouteOption {
  route: Exclude<FireRoute, 'auto'> | 'D';
  /** rechtlich zulässig in dieser Höhenstufe und diesem Land */
  allowed: boolean;
  /** der Generator hat die Kernbausteine dafür (Dok. 78 G2 ff.) */
  built: boolean;
  reason_de: string;
}

/** Dok. 78 § 3.3: Einstufung des Hochhauses in der Vorprüfung. */
export interface HochhausAssessment {
  tier: HochhausTier;
  /** Fußboden des obersten Aufenthaltsgeschosses über Gelände, mm */
  topFFL: Mm;
  /** Geschosshöhe (Dok. 81 Phase F: Oberkante Dach = topFFL + storeyHeight) */
  storeyHeight?: Mm;
  /** gewünschter Weg (Option); 'auto' = Generator wählt */
  requested: FireRoute;
  /** gewählter Weg: der gewünschte, wenn zulässig, sonst die Voreinstellung (Dok. 78 § 7.4); null = keiner zulässig */
  route: Exclude<FireRoute, 'auto'> | 'D' | null;
  options: FireRouteOption[];
  /** Vorschau (Option highRisePreview): geplant wird mit den heutigen Kernen, solange der Weg nicht gebaut ist */
  preview: boolean;
  /** Dok. 78 G3: der Generator hat Kerne und Flur für den gewählten Weg – geplant wird mit Hochhauskernen */
  built: boolean;
}

/** Partial user input; missing fields fall back to DEFAULT_PROJECT_OPTIONS field by field. */
/** Fassadenraster: Fenster auf Feldmitten je Fassadenlinie, Breiten aus der Familie (gen/detail/windows.ts) */
export interface FacadeGridOption {
  /** Feldmaß; 0 = ohne allgemeines Raster (dann nur die Seiten in `sides`) */
  fieldMm: Mm;
  widthsMm: Mm[];
  /** Raster je Fassadenseite (Himmelsrichtung der Außennormalen); null = Seite ohne Raster (Nutzer 13.12.2026) */
  sides?: Partial<Record<'N' | 'E' | 'S' | 'W', { fieldMm: Mm; widthsMm: Mm[] } | null>>;
}

export interface ProjectOptionsInput {
  storage?: Partial<StorageOptions>;
  avoidPassThrough?: boolean;
  kitchenMode?: KitchenMode;
  dataPatternsPreview?: boolean;
  templateVariants?: TemplateVariantMode;
  mixStrict?: boolean;
  referenceMode?: boolean;
  strategies?: StrategyMode;
  liftFromStoreys?: number | null;
  skewRoomMinScale?: number;
  allThrough?: boolean;
  freisitz?: FreisitzMode;
  secondEscape?: SecondEscapeMode;
  galleryAttitude?: GalleryAttitude;
  fireRoute?: FireRoute;
  highRisePreview?: boolean;
  /** Eigene Wohnungsmuster des Büros (vom Assistenten entworfen, vom Büro freigegeben; Nutzer 29.11.2026): werden der Bibliothek
   *  angehängt. Nur gesetzt, wenn nicht leer (Ergebnis-Hashes ohne eigene Muster stabil). */
  customPatterns?: UnitPattern[];
  /** Eingebaute Muster nur für angehobene Felder der Teilung (Slot.fallbackType; host/upgradePatterns.ts): in anderen Slots verworfen.
   *  Nur gesetzt, wenn ein Feld angehoben wurde. */
  upgradeOnlyPatterns?: string[];
  wheelchairUnits?: boolean;
  /** Fassadenraster (Dok. 94 §7 Schritt 1): Feldmaß und Formatfamilie der Fensterbreiten (Rohbau, mm); nur gesetzt, wenn gewählt */
  facadeGrid?: FacadeGridOption;
  /** Anrechnung von Balkonen und Loggien auf die Wohnfläche (§ 4 Nr. 4 WoFlV: in der Regel ein Viertel, höchstens die Hälfte;
   *  Nutzer 13.12.2026 „Freisitze einstellbar zu 1/4 oder 1/2 der Wohnfläche anrechnen“). Nur gesetzt, wenn ≠ law.woflv-Vorgabe. */
  freisitzShare?: number;
}

/** Office defaults (decision 2026-10-30, D1–D4; RFC 012; RFC 013; RFC 014; RFC 017 E3). Single source for UI defaults and core.resolveProjectOptions(). */
export const DEFAULT_PROJECT_OPTIONS: Readonly<{ storage: Readonly<StorageOptions>; avoidPassThrough: boolean; kitchenMode: KitchenMode; dataPatternsPreview: boolean; templateVariants: TemplateVariantMode; mixStrict: boolean; referenceMode: boolean; strategies: StrategyMode; liftFromStoreys: number | null; allThrough: boolean; freisitz: FreisitzMode; secondEscape: SecondEscapeMode; galleryAttitude: GalleryAttitude }> = {
  // Stauraum 3 m² (Nutzer 17.12.2026: „3 qm reichen meist“, 5 m² war eine Empfehlung; Stauraum darf gestückelt sein, Keller zählt mit)
  storage: { enabled: true, targetM2: 3.0, cellarM2: 0, countNiches: true, hwr: 'auto' },
  avoidPassThrough: true,
  kitchenMode: 'auto',
  dataPatternsPreview: false,
  templateVariants: 'vorlagen',
  mixStrict: false,
  referenceMode: true,
  strategies: 'aus',
  liftFromStoreys: 4,
  allThrough: false,
  freisitz: 'auto',
  secondEscape: 'leiter',
  galleryAttitude: 'neutral',
};

// =====================================================================================
// 5. Plate analysis (gen/floor)
// =====================================================================================

export interface FacadeEdge {
  id: Id;
  seg: Segment;                       // LOCAL frame, on the outer wall axis
  outwardAzimuth: Deg;
  sector: Sector8;
  tags: FacadeTag[];
  /** Lärmklasse aus GenInput.environment.facadeNoise (nur wenn angegeben; sonst gilt der Tag noisy/quiet) */
  noise?: NoiseClass;
  /** Lärmpegel dB(A) der Eingabe, falls angegeben (UMW-L5 Schallschutznachweis) */
  noiseDbA?: number;
  /** Nachtstufe aus FacadeNoiseLevel.levelNightDbA (UMW-L9, Schlafräume); fehlt sie, gilt `noise` */
  noiseNight?: NoiseClass;
  /** Lnight / Lden der Eingabe in dB(A) (Bericht UMW-L9, UMW-L11) */
  noiseNightDbA?: number;
  noiseDenDbA?: number;
  /** Fassade zur Hauptwindrichtung (UMW-W1, nur mit GenInput.environment.windFromDeg) */
  windExposed?: true;
  sunHours: number;                   // EV-13 approximation (21.3., no shading); with sunMeasured: hours21Mar of GenInput.environment.facadeSun
  /** sunHours stammt aus der Sonnenrechnung (GenInput.environment.facadeSun, UMW-B5), nicht aus EV-13 */
  sunMeasured?: true;
  /** mögliche Sonnenstunden am 17.1. der Sonnenrechnung (UMW-B6, DIN 5034-1) */
  sunHours17Jan?: number;
  /** Vertical Sky Component in % der Sonnenrechnung (UMW-B7) */
  vscPct?: number;
  orientationWeight: number;          // S 1.0, E/W 0.6, N 0.4 (rules.orientation)
  kind: 'facade' | 'gable';
  sourceEdgeIndex: number;            // index in input outline
  /** true if produced by the inner rectilinear approximation of an angled edge (N1 warning) */
  approximated: boolean;
  /**
   * Teilstück einer Umrisskante (GenInput.partyWallSpans): das Ende a bzw. b ist eine Trennstelle innerhalb der Kante, keine
   * Ecke – die Innenlinie (facadeInnerLine) reicht dort nicht über das Stück hinaus.
   */
  cut?: { a?: true; b?: true };
}

export interface Arm {
  id: Id;
  rect: Rect;                         // LOCAL frame, inner face of outer walls
  longAxis: Axis;
  length: Mm;
  depth: Mm;
  /** facade edges touching the long sides / the ends */
  facades: { lo: Id[]; hi: Id[]; endLo: Id[]; endHi: Id[] };
  /** whether arm ends are open facade (true) or a joint / neighbour (false) */
  endOpen: { lo: boolean; hi: boolean };
  typologyCandidates: Typology[];
}

export interface JointCell {
  id: Id;
  rect: Rect;
  armIds: [Id, Id];
  facadeIds: Id[];
  roles: ('cornerCore' | 'cornerUnit' | 'kopfUnit')[];
}

export interface PlateContext {
  input: GenInput;
  /** plan → LOCAL: rotate by -frameRotationDeg about frameOrigin; FloorPlan carries it back */
  frameRotationDeg: Deg;
  frameOrigin: Vec2;
  outlineLocal: Polygon;              // outer face
  innerLocal: Polygon;                // inner face (outer wall offset)
  bbox: Rect;
  isRectilinear: boolean;
  facades: FacadeEdge[];
  arms: Arm[];
  joints: JointCell[];
  /** plate shape classification for typology selection */
  shapeClass: 'bar' | 'L' | 'T' | 'U' | 'point' | 'other';
  nufEstimate: M2;
  /** area lost by the inner rectilinear approximation (m²), 0 for rectilinear plates */
  approximationLoss: M2;
  /**
   * Phase E Fixer 1: Restfläche – the parts of the real outline (LOCAL, outer face) outside outlineLocal (N1 staircase,
   * PLATTE-FORM pruned wedges/curves); absent for rectilinear plates. Drawn hatched with its m² in every plan.
   */
  residualLocal?: Polygon[];
  fixedCoresLocal: { id: Id; rect: Rect; kind: FixedCore['kind']; /** externer Kern (FixedCore.external) im LOCAL-Rahmen */ external?: { a: Vec2; b: Vec2; own?: true } }[];
  fixedShaftsLocal: Rect[];
  /** GenInput.fixedCoreLayouts im LOCAL-Rahmen; fehlt ohne Angabe */
  fixedCoreLayoutsLocal?: { stair: Rect; lift?: Rect }[];
  /** schiefe Eckgelenke (GenInput.skewJoints) im LOCAL-Rahmen; fehlt ohne Angabe */
  skewJointsLocal?: SkewSlotCtx[];
  /** Tagzonen der verankerten Felder (AnchoredField.dayZone) im LOCAL-Rahmen; fehlt ohne Angabe */
  dayZonesLocal?: { rect: Rect; lossMm2: number; growthMm: number; cornerNight?: boolean; outline?: Vec2[] }[];
  warnings: Finding[];                // N1 etc.
}

export interface PrecheckResult {
  ok: boolean;                        // false ⇒ nothing generated, fatal reasons shown
  fatal: Finding[];
  warnings: Finding[];
  info: Finding[];
  /** typologies the precheck recommends in addition (e.g. Dreispänner because Zweispänner units exceed caps) */
  suggestedTypologies: Typology[];
  estimates: { typology: Typology; unitsPerFloor: number; meanUnitWoFlV: M2; capsExceeded: boolean }[];
  gk: 'GK1' | 'GK2' | 'GK3' | 'GK4' | 'GK5' | 'Hochhaus';
  liftRequired: boolean;
  /** RFC 017 (E3): cores get a lift (law or office option „Aufzug ab n Geschossen“); absent ⇒ = liftRequired */
  liftPlanned?: boolean;
  /** Dok. 78 G1: Einstufung als Hochhaus (nur bei gk 'Hochhaus'). */
  hochhaus?: HochhausAssessment;
}

// =====================================================================================
// 6. Floor skeleton (Erschließungsgrammatik), cores, slots, shafts
// =====================================================================================

/** 'stairOutside' (RFC 018 §4.6, Nutzer 03.11.2026): offene Außentreppe am Ende eines Laubengangs (zweiter Rettungsweg). */
/** 'stairOutside1' (RFC 024 § 6 Nr. 1, Skizze 06.11.2026): einläufige offene Außentreppe parallel vor dem Laubengang.
 *  'liftOutside' (RFC 024 § 6 Nr. 2): Aufzugsturm ohne Treppe vor dem Laubengang (Podest in der Galerie) – kein Rettungsweg. */
/** 'stairHH-flach' / 'stairHH-tief' (Dok. 78 G2, Dok. 79 K2-F2 / K2-T1): Hochhauskerne für Weg B – innenliegender
 *  Sicherheitstreppenraum, Vorraum, Feuerwehraufzug und zweiter Aufzug, Schächte; Teile in CoreBaustein.hochhaus. */
export type CoreKind = 'stair2' | 'stair2+lift' | 'stair2+liftInEye' | 'stair2+liftOpposite' | 'stairQuer+lift' | 'stairLaengs+lift' | 'stairEck+lift' |'stairLaubengang' | 'stairLaubengang+liftOutside' | 'stairLaubengang+lift' | 'stairPunkthaus' | 'stairOutside' | 'stairOutside1' | 'liftOutside' | 'stairHH-flach' | 'stairHH-tief' | 'stairHH-A' | 'stairHH-AM' | 'stairHH-C' | 'stairHH-CT' | 'stairHH-CG' | 'stairHH-CS';

/** Tür im Hochhauskern (Achse der Wand, Kernrahmen). 'flur' führt auf den notwendigen Flur (= Podest des Bausteins). */
export interface HochhausCoreDoor {
  id: string;
  kind: 'treppe' | 'fwa' | 'aufzug' | 'flur';
  seg: Segment;
  /** Index in HochhausCoreParts.lobbies; −1: Treppenraumtür unmittelbar am notwendigen Flur (K3-S, Dok. 81 §22) */
  lobby: number;
  /** Tür eines Vorraums, die zum offenen Gang führt (K1-G): zählt im Türabstand am Gang */
  onGang?: boolean;
}

export interface HochhausCoreLobby {
  rect: Rect;
  /** Vorraum vor dem Treppenraum */
  stair: boolean;
  /** Vorraum vor dem Feuerwehraufzug */
  fireLift: boolean;
  /** offener Gang (Weg A, Nr. 4.2.7) statt Vorraum: nicht druckbelüftet, Türabstand 1,50 m */
  open?: boolean;
  /** offener Gang als Nische, Längsseite bündig mit der Fassade (Nr. 4.2.7 Nr. 2, K1-M): Türabstand 3,00 m */
  recessed?: boolean;
  /** Stück des notwendigen Flurs im Kern (K1-M: Durchgang vom Mittelgang zum offenen Gang), kein Vorraum */
  passage?: boolean;
}

/** Teile eines Hochhauskerns (Dok. 79). `CoreBaustein.lift` ist der Feuerwehraufzug, `lift2` der zweite Aufzug. */
export interface HochhausCoreParts {
  /** K3-F / K3-T: Treppenpaar des Wegs C (Dok. 78 § 4.4) – K3-F mit Aufzugsgruppe (wie K2-F2 ohne Druckbelüftung und Sprinkler),
   *  K3-T nur Treppenraum mit Vorraum */
  variant: 'K2-F2' | 'K2-T1' | 'K1-G' | 'K1-M' | 'K3-F' | 'K3-T' | 'K3-GT' | 'K3-S';
  lobbies: HochhausCoreLobby[];
  /** zweiter Aufzug; fehlt bei K3-T */
  lift2?: Rect;
  lift2Car?: [Mm, Mm];
  /** Technikraum (Druckbelüftung), soweit nicht in den Schächten */
  technik: Rect[];
  doors: HochhausCoreDoor[];
  /** Nutzung je Schacht (CoreBaustein.shafts, gleiche Reihenfolge): Druckbelüftung, Elektro (Nr. 7.2.1), Sprinkler (Nr. 6.3.1.2) */
  shaftUses: ('druck' | 'elektro' | 'sprinkler' | 'steigleitung')[];
}

/** Parametric core building block (dimensions from profile). Local core frame: origin bottom-left, facade side = S. */
export interface CoreBaustein {
  id: Id;
  kind: CoreKind;
  w: Mm;                              // along the bar
  d: Mm;                              // into depth, full footprint INCLUDING the landing (landing ⊂ [0,w]×[0,d]; RFC 004)
  stair: Rect;
  flightWidth: Mm;
  risers: number;
  /** Auftrittstiefe (nur stair2+liftInEye: die Läufe neben dem Aufzug sind kürzer als der Schacht, Stufen im echten Maß) */
  tread?: Mm;
  lift?: Rect;
  liftCar?: [Mm, Mm];
  landing: Rect;                      // free landing / Podest (>= 1.5×1.5 BF)
  /** Stichflur des Eckkerns (stairEck+lift): Podestfläche vom Podest bis an die Gegenseite des Kerns (weitere Wohnungstür) */
  landingExt?: Rect;
  shafts: Rect[];
  /** Dok. 78 G2: Vorräume, zweiter Aufzug und Türen der Hochhauskerne */
  hochhaus?: HochhausCoreParts;
  needsFacade: boolean;               // true: window ≥ 0.5 m²/storey (A-16); false: inside with smoke vent ≥ 1 m²
  smokeVentTop: boolean;
  refs: string[];
}

/** 'external' (Dok. 70): Kern im Nachbarstück jenseits einer Haustrennwand (FixedCore.external), nicht Teil dieses Abschnitts */
export type CorePosition = 'facadeQuiet' | 'facadeNorth' | 'facadeOther' | 'inside' | 'gable' | 'joint' | 'centre' | 'fixed' | 'external';

export interface CorePlacement {
  id: Id;
  armId: Id | null;                   // null for joint / Punkthaus centre
  baustein: CoreBaustein;
  transform: Transform2;              // core frame → LOCAL
  rect: Rect;                         // LOCAL footprint incl. landing
  landing: Rect;                      // LOCAL
  /** LOCAL: Stichflur (baustein.landingExt) */
  landingExt?: Rect;
  position: CorePosition;
  fixed: boolean;
}

export interface CirculationSpace {
  id: Id;
  kind: 'GALLERY' | 'CORRIDOR' | 'LANDING';
  rect: Rect;
  coreId: Id;
}

export type BehindCoreRule = 'splitBoth' | 'toLeft' | 'toRight' | 'middleUnit' | 'none';

export interface Skeleton {
  id: Id;
  key: string;                        // canonical: typologies|core positions|baustein kinds|behind rule
  typologyByArm: Record<Id, Typology>;
  cores: CorePlacement[];
  circulation: CirculationSpace[];
  behindCore: Record<Id, BehindCoreRule>;   // per core id
  /** abstract floor access graph template (A-03): star degree k / path for Laubengang */
  floorGraphTemplate: FloorGraph;
  upperBound: number;                 // optimistic score for job ordering
  trace: TraceStep[];
}

export type SlotKind = 'dual' | 'single' | 'corner' | 'head' | 'L' | 'point';

export interface EntrySpec {
  side: BoxSide;                      // in slot-local frame
  interval: Interval;                 // along that side, length >= entrance door + 2 reveals
  from: Id;                           // circulation space id (landing / gallery / corridor)
}

export interface Slot {
  id: Id;
  index: number;                      // order along arm
  armId: Id | null;
  unitType: UnitTypeKey;
  /** angehobenes Feld der Teilung (AnchoredField.fallbackType): nur Grundrisse aus eigenen Mustern, sonst dieser Typ */
  fallbackType?: UnitTypeKey;
  /** Muster der Wohnung darunter (AnchoredField.patternIds, Staffelgeschoss): zuerst nur mit ihnen planen */
  patternIds?: string[];
  /** Feld aus der Teilung darunter (AnchoredField.below): ohne Grundriss ein Typ kleiner */
  below?: true;
  kind: SlotKind;
  /** LOCAL rects whose union is the unit area (wall-axis); first = main rect, second = annex (behind core) */
  rects: Rect[];
  bbox: Rect;
  entry: EntrySpec & { local: Segment };
  /**
   * zweite Podestkante (Nutzer 18.12.2026): der Eingang eines L-Felds liegt an der Innenecke; findet das Feld dort keinen Grundriss im
   * verlangten Typ, plant der Generator mit dieser Kante (der bisherigen längsten Kontaktkante), bevor er den Typ verkleinert
   */
  entryAlt?: EntrySpec & { local: Segment };
  facadeIds: Id[];
  partyNeighbourSlotIds: Id[];
  mirrorOfSlotId?: Id;
  /** Dok. 41 Schritt 1d: Typologie dieses Slots, wenn sie nicht aus dem Skelett folgt (Felder der Teilung direkt als
   *  Slots: Zwei-/Drei-/Vierspänner nach Wohnungen je Kern); fehlt = Typologie des Skelett-Arms */
  typology?: Typology;
  targetArea: M2;                     // WoFlV target
  areaBand: [M2, M2];
  /** estimated WoFlV from DP (pass 1: k_net default; pass 2: calibrated) */
  areaEstimate: M2;
}

export interface SlotPartition {
  id: Id;
  skeletonId: Id;
  pass: 1 | 2;                        // 2 = re-run with calibrated k_net
  kNet: Record<string, number>;       // '<typology>|<unitType>' → WoFlV / axis area
  slots: Slot[];
  mixCounts: Partial<Record<UnitTypeKey, number>>;
  cost: number;
  costTerms: Record<string, number>;
  trace: TraceStep[];
}

export interface ShaftSlot {
  id: Id;
  rect: Rect;                         // LOCAL
  kind: 'pair' | 'core' | 'unit' | 'fixed';
  servesSlotIds: Id[];
  /** units stacked above each other share this key (vertical stacking axis) */
  stackKey: string;
}

export interface ShaftPlan {
  id: Id;
  partitionId: Id;
  shafts: ShaftSlot[];
  /** facade axis grid positions (LOCAL x or y, per arm) shared by all units of the floor */
  facadeAxisGrid: Record<Id, Mm[]>;
  axisPhase: Record<Id, Mm>;
  trace: TraceStep[];
}

// ---------- typed boundary labels (GCSE graft) ----------

export type LabelKind =
  | 'FACADE' | 'ENTRY' | 'PARTY' | 'CORE_STAIR' | 'CORE_LIFT' | 'LANDING' | 'GALLERY' | 'SHAFT' | 'VOID';

/**
 * A typed piece of the slot boundary (or an interior obstacle). Labels are the vocabulary in
 * which unit-level requirements are expressed: C-H6 (habitable ↔ FACADE), C-H7 (no night room
 * window on GALLERY), C-H8 (wet ↔ SHAFT), C-H1 (DIELE ↔ ENTRY), D-05 (night not on CORE_LIFT),
 * C-S9 (WOHNEN ↔ FACADE best).
 */
export interface BoundaryLabel {
  id: Id;
  kind: LabelKind;
  /** null for interior rects (SHAFT inside the slot, VOID notch) */
  side: BoxSide | null;
  interval: Interval;                 // along side; for side=null the projection on x
  rect?: Rect;                        // for SHAFT / VOID
  facadeId?: Id;
  azimuth?: Deg;
  sector?: Sector8;
  tags?: FacadeTag[];
  /** Lärmklasse der Fassade (nur wenn in der Eingabe angegeben; sonst Tag noisy → laut, quiet → ruhig) */
  noise?: NoiseClass;
  /** Nachtstufe der Fassade (UMW-L9, nur mit Lnight in der Eingabe) */
  noiseNight?: NoiseClass;
  weight?: number;                    // orientation weight
  sunHours?: number;
  /** sunHours stammt aus der Sonnenrechnung (FacadeEdge.sunMeasured, UMW-B5); nur dann wirken die Kosten UMW-B6–B8 */
  sunMeasured?: true;
  /** Vertical Sky Component der Fassade in % (FacadeEdge.vscPct, UMW-B7) */
  vscPct?: number;
  /**
   * Außennormale im West-Sektor von UMW-B8 (rules inWestSector), nur mit sunMeasured. Eigenes Kennzeichen, weil
   * canonicalizeContext() azimuth/sector auf den Vertreter der Spiegelklasse (W→E, SW→SE) setzt; es steht im Cache-Schlüssel.
   */
  westFacing?: true;
  best?: boolean;                     // argmax(weight·sunHours) among facade labels of this slot
  neighbourSlotId?: Id;               // PARTY
  acousticWeight?: number;            // CORE_LIFT 2.0, CORE_STAIR 1.5, foreign PARTY 1.0 (EV-16)
}

/** Unit problem in canonical slot-local frame; input of gen/unit. */
export interface SlotContext {
  slotId: Id;
  unitType: UnitTypeKey;
  persons: number;
  rooms: number;                      // Zimmerzahl
  mode: Mode;
  kind: SlotKind;
  typology: Typology;
  /** canonical slot-local frame: box at origin */
  box: Rect;
  /** notches of L-slots (box minus unit area) */
  voids: Rect[];
  labels: BoundaryLabel[];            // sorted by kind, side, interval.lo
  entry: EntrySpec;
  /** side preferred for WOHNEN (C-S9, A-10) and for SCHLAFEN (quiet, D-05) */
  daySide: BoxSide;
  nightSide: BoxSide;
  galleryFacadeSide?: BoxSide;        // Laubengang: no bedroom windows (C-H7)
  facadeAxisGrid: { side: BoxSide; positions: Mm[] }[];
  targetArea: M2;
  areaBand: [M2, M2];
  /** slot-local → LOCAL floor frame */
  toFloor: Transform2;
  /** canonical cache key (D4-normalised, 125 mm quantised, incl. labels, mode, type, profile subset hash) */
  cacheKey: string;
  /** transform from this context into the canonical context of cacheKey */
  toCanonical: Transform2;
  /** RNG seed for this context = deriveSeed(input.seed, cacheKey) – NEVER the job seed */
  seed: number;
  /** schiefe Ecke: der Slot liegt im Eckgelenk (Kosten skewChain/skewCorner); steht im cacheKey */
  skew?: SkewSlotCtx;
  /** Planungshinweis Tagzone im Slot-Rahmen (AnchoredField.dayZone ∩ Slot); steht im cacheKey, kein Umweltdatum */
  dayZone?: Rect;
  /** Reserve des Wohnraums über der Tagzone (AnchoredField.dayZoneLossM2, mm²); nur mit dayZone */
  dayZoneLossMm2?: number;
  /** Zuwachs der Raumtiefe an den Fassaden beim Setzen (AnchoredField.facadeGrowthM, mm); nur mit dayZone */
  facadeGrowthMm?: number;
  /** Ecke dem Nachtraum (AnchoredField.cornerNight); nur mit dayZone, steht im cacheKey */
  cornerNight?: boolean;
  /** echter Umriss der Wohnung im Slot-Rahmen (AnchoredField.realOutline); nur mit cornerNight, steht im cacheKey */
  realOutline?: Vec2[];
  /** Staffelgeschoss (GenInput.staffelFloor): Wohnküche greift am Kernkopf ins Flurband (gen/unit/zones.ts); steht im cacheKey */
  staffel?: boolean;
}

// =====================================================================================
// 7. Graph expansion & certification (graph/expand, graph/certify, graph/contract)
// =====================================================================================

export type AccessEdgeKind = 'door' | 'open' | 'entrance';

export interface GraphInstanceNode {
  id: string;                         // template node id ('d', 'w', 'fl', 'z1', ...) or merged id 'e+w'
  type: UnitNodeType;
  /** template node ids realised by this node (merge: ['e','w']) */
  members: string[];
}
export interface GraphInstanceEdge { a: string; b: string; kind: AccessEdgeKind }

/** One concrete, alternative-free instance of a rules.json unitTemplate access graph. */
export interface GraphInstance {
  id: string;                         // '<type>#<wlHash8>'
  unitType: UnitTypeKey;
  nodes: GraphInstanceNode[];
  accessEdges: GraphInstanceEdge[];
  /** node ids that must touch a SCHACHT (template 'adj' edges) */
  shaftAdjacent: string[];
  /** human readable choice-point decisions, e.g. {fl:'incl', k:'merge:e', ring:'on', 'd|fl→s':'fl'} */
  choices: Record<string, string>;
  /** e.g. 'k|e|w', 'k+e|w', 'k+e+w' – used for coverage and diversity */
  mergePattern: string;
  /** Weisfeiler–Lehman hash (3 rounds, typed nodes and edge kinds) */
  wlHash: string;
  /** graph-only soft score (C-S1..C-S5, C-S7) before geometry, 0..1 */
  graphSoft: number;
  /** RFC 013: set only on instances that exist only in a template variant (base instances never carry it) */
  variant?: GraphInstanceVariant;
}

/** RFC 013: template variant an instance comes from (copied from rules.json unitTemplates.<Zi>.variants). */
export interface GraphInstanceVariant {
  id: string;
  label_de: string;
  status: TemplateVariantStatus;
  deviations_de: string[];
}

export interface CertifiedInstance extends GraphInstance {
  certified: true;
  depthByNode: Record<string, number>;
  /** canonical edge-set signature for O(E) comparisons */
  edgeSignature: string;
  profileHash: string;
  baselineSyntax: SpaceSyntaxMetrics;
}

export interface ExpandOptions {
  mode: Mode;
  state: StateId;
  /** area surplus (m²) over the template minimum; > 8 m² activates extension nodes (ABSTELL/HWR, en-suite) */
  areaSurplus: M2;
  /** BY + BF: washing-machine space node (Art. 48 BayBO) */
  washingMachineSpace: boolean;
  maxInstances: number;               // cap after dedupe (default 64)
  /**
   * RFC 011 (D4): filters the kitchen alternatives of the templates. 'geschlossen': KUECHE keeps its own node, the
   * k–e/k–d edge is a 'door' (no merge into ESSEN); 'wohnkueche': k–e 'open' or merge with a separable bay;
   * 'auto' (default): all alternatives. 1 Zi (KOCHNISCHE) is unaffected.
   */
  kitchenMode?: KitchenMode;
  /**
   * RFC 011 (D1): storage node handling. 'prefer' (default, option on): instances with the ABSTELL/HWR node first,
   * instances without it only as cheaper-ranked fallback (no C-H9 failure); 'omit' (option off): ABSTELL nodes
   * are optional and get no preference.
   */
  storageNode?: 'prefer' | 'omit';
  /** RFC 011 (D2): false ⇒ certification does not reject pass-through individual rooms (C-H3 → info). Default true. */
  avoidPassThrough?: boolean;
  /**
   * RFC 013: template variants to expand in addition to the base template (certify.certifyInstances). Absent or 'aus'
   * ⇒ base instances only (unchanged). expandTemplate itself always expands exactly the template it is given.
   */
  templateVariants?: TemplateVariantMode;
}

export interface GraphRuleViolation { ruleId: RuleId; nodeIds: string[]; detail_de: string; magnitude: number }
export interface CertificationResult { ok: boolean; violations: GraphRuleViolation[] }

/** Binding of an authored pattern contract to a certified template instance (prevents drift). */
export interface ContractBinding {
  patternId: string;
  template: UnitTypeKey;
  instanceId: string | null;          // null ⇒ authoring error
  wlHash: string;
  ok: boolean;
  mismatch_de?: string;
}

export interface CoverageEntry {
  unitType: UnitTypeKey;
  instanceId: string;
  mergePattern: string;
  patternIds: string[];               // patterns realising this instance
  covered: boolean;                   // false ⇒ only GENERIC fallback can realise it
}

/** Result of certifying the pattern library once per worker and profile hash. */
export interface LibraryCertification {
  profileHash: string;
  instancesByType: Record<UnitTypeKey, CertifiedInstance[]>;
  bindings: ContractBinding[];
  coverage: CoverageEntry[];
  errors: Rejection[];                // authoring errors (also failing CI tests)
  /** Staffelgeschoss am Kernkopf (gen/unit/zones.ts headStores, Nutzer 13.12.2026): Instanzen der Vorlagenvariante „Gäste-WC“ für
   * die Fassung mit WC neben der Küchennische; nur in der Zonen-Suche, nie als eigene Suche */
  headWcInstances?: CertifiedInstance[];
}

// =====================================================================================
// 8. Grammar DSL (authored unit patterns, gen/unit/library)
// =====================================================================================

/** along = parallel to the slot's main facade (slot-local x), across = depth (slot-local y). */
export type GAxis = 'along' | 'across';
export type SymbolId = string;
/** Guard expression in the safe guard language (gen/unit/engine/guards.ts), e.g. "ctx.depth >= 10.5 && box.touches('N')". */
export type GuardSrc = string;

/** Sizes in METRES for readability; engine converts to mm and snaps to GRID_MM. */
export interface SizeSpec {
  min?: Meter;
  pref?: Meter;
  max?: Meter;
  grow?: number;                      // default 1
  shrink?: number;                    // default 1
  rest?: boolean;                     // take remaining length
  snap?: 'grid' | 'axis';             // 'axis' = prefer facade axis grid positions
}

export type AnchorTarget = 'entry' | 'shaft' | 'core' | 'facadeDay' | 'facadeNight' | 'party';

export type GRhs =
  | { kind: 'split'; axis: GAxis; order: 'fixed' | 'mirrorable'; children: { sym: SymbolId; size: SizeSpec }[] }
  /** anchor: place w×h touching target; remainder is cut guillotine-wise into rest[] in the
   *  canonical order (module-contracts §4.6.4): first the cut parallel to the anchor's touching side. */
  | { kind: 'anchor'; to: AnchorTarget; sym: SymbolId; w: SizeSpec; h: SizeSpec; rest: SymbolId[] /* 1..2 */ }
  | { kind: 'choice'; alts: { sym: SymbolId; prior: number }[] }
  | { kind: 'room'; type: RoomType; tag: string /* template node id; same tag in 2 leaves ⇒ L-room union */ }
  | { kind: 'void' };                 // consumes an L-slot notch / fixed obstacle

export interface GRule {
  id: string;
  lhs: SymbolId;
  guard?: GuardSrc;
  rhs: GRhs;
  cost?: number;
  refs: string[];
  why_de: string;
}

export interface DoorIntent {
  a: string;                          // tag
  b: string | 'EXT' | 'SHAFT';
  kind: 'door' | 'open' | 'entrance' | 'adjShaft';
  /** Muster aus Plan (Dok. 131 Ebene 4): Lage der Tür auf der gemeinsamen Wand, bezogen auf den Wohnungseingang; ohne: Heuristik */
  pos?: DoorPos;
  /** Muster aus Plan, Ausweg (Dok. 131 §3a): schmale Tür erlaubt, nur im Standardmodus und nur, wenn die Regelbreite auf dem Wandstück keinen Platz hat */
  width?: 'schmal';
}

export type DoorPos = 'nahEingang' | 'fernEingang' | 'mitte';

/**
 * Muster aus Plan (Dok. 131 Ebene 5): gemerkter Ort eines Möbels, ohne Koordinaten – das Möbel steht im Raum `tag` so nah wie
 * möglich an der Grenze zum Raum `near` (Raumtag) bzw. am Wohnungseingang ('EINGANG'). Ziel, keine Pflicht: Die Probe nimmt
 * die nächste freie Lage dazu; die Waschmaschine legt den Raum fest und wird in allen Modi geprüft.
 */
export interface PatternFurniture {
  tag: string;
  kind: 'dining' | 'sofa' | 'bed' | 'kitchenRun' | 'garderobe' | 'washingMachine';
  near: string;
}

export type PatternFamily =
  | 'DIELE_MITTELZONE' | 'DURCHWOHNEN' | 'NACHTFLUR' | 'RING' | 'KOPF'
  | 'LAUBENGANG' | 'EINSEITIG' | 'PUNKT_ECK' | 'GENERIC'
  /** Staffelgeschoss an der Ecke: Zimmer im Streifen vor dem Kern (Nutzerskizze 17.12.2026) */
  | 'STAFFEL_ECKE';

export interface UnitPattern {
  id: string;                         // e.g. 'Z2-3Zi-DURCH-a'
  label_de: string;
  family: PatternFamily;
  unitTypes: UnitTypeKey[];
  typologies: Typology[];
  slotKinds: SlotKind[];
  modes: Mode[];
  requires: GuardSrc;
  axiom: SymbolId;
  rules: GRule[];
  /** The access graph this pattern realises. Choice alternatives MUST NOT change tags or intents.
   *  Must bind to exactly one certified instance of the template (ContractBinding). */
  contract: { template: UnitTypeKey; intents: DoorIntent[]; tags: { tag: string; type: RoomType }[] };
  prior: number;                      // small cost bias (lower = preferred)
  refs: string[];
  /** provenance of the pattern (e.g. 'KL-Referenz Leipzig 2019, Typ B') – never a copied plan */
  source_de?: string;
  /** RFC 012: set only for data-mined patterns (AP-7/AP-8); aggregated cluster facts, never plan ids/coordinates */
  mining?: PatternMiningInfo;
  /** RFC 017: the pattern sets a FREISITZ leaf (loggia inside the outline); library filter of the option „Freisitz“ */
  freisitz?: 'loggia';
  /** Muster aus Plan (Dok. 131 Ebene 5): gemerkte Möbelorte */
  furniture?: PatternFurniture[];
}

/** Review status of a data-mined pattern (RFC 012): 'kandidat' = unreviewed (preview option only),
 *  'freigegeben' = approved by the office in patterns-accepted.json (part of the default library). */
export type DataPatternStatus = 'kandidat' | 'freigegeben';

/** Provenance of a data-mined pattern (datensaetze-integration §1.2.3 P1–P4). */
export interface PatternMiningInfo {
  status: DataPatternStatus;
  /** cluster id of the mining run (aggregate, e.g. '3Zi-A2ca98e5') */
  cluster: string;
  /** clustering level of the mining run ('A' | 'A2' | 'B') */
  level: string;
  /** supporting units and distinct sites (P1: n ≥ 10, sites ≥ 3) */
  n: number;
  sites: number;
  /** 'exact' = contract of a bound member; 'nearest' = contract of the nearest certified instance */
  contractFrom: 'exact' | 'nearest';
}

/** Office decision on one data-mined pattern candidate (patterns-accepted.json, RFC 012). */
export type PatternReviewDecision = 'freigegeben' | 'abgelehnt' | 'zurueckgestellt';

export interface PatternReviewEntry {
  id: string;                         // candidate / pattern id (e.g. 'MN-2Zi-EINS-B9d8300')
  decision: PatternReviewDecision;
  reviewer: string;                   // architect of the office (name or initials); required for 'freigegeben'
  date: string;                       // ISO date YYYY-MM-DD; required for 'freigegeben'
  note: string;                       // reason / conditions, may be empty
  /** content hash of the reviewed candidate (grammar, sizes, P1 counts, binding; RFC 012 §7). A decision applies only
   *  while the shipped candidate still has this hash – a re-mined grammar with the same id is unreviewed again. */
  contentHash: string;
}

/** app: research/patterns-accepted.json → src/data/patterns-accepted.json (scripts/copy-data.mjs, licence gate). */
export interface PatternsAcceptedFile {
  schema: 'bkgh-patterns-accepted/1';
  source: 'own';
  licence: 'proprietary-own';
  shippable: true;
  tdmIntermediate: false;
  note_de?: string;
  /** sorted by id; only 'freigegeben' entries enter LIBRARY */
  decisions: PatternReviewEntry[];
}

// =====================================================================================
// 9. Unit derivation (gen/unit), contact repair, detailing (gen/detail)
// =====================================================================================

export interface RoomRect {
  tag: string;                        // template node id (or merged id)
  type: RoomType;
  rects: Rect[];                      // 1 rect, or 2 for L-rooms (union); axis (wall-centre) coordinates, slot-local
  mergedTags?: string[];              // e.g. ['k','e','w'] for open-plan merge
  /** Mindestfläche (m²), wenn der Grundriss sie für diesen Raum senkt (flache Staffelwohnung, Nutzer 18.12.2026) */
  minAreaM2?: number;
}

/** Guillotine tree of a derivation (every grammar derivation is guillotine). */
export interface GTreeNode {
  id: string;
  kind: 'cut' | 'leaf';
  rect: Rect;                         // slot-local, wall-axis
  axis?: Axis;                        // cut: 'x' = vertical cut line at x = cut value
  cutVarId?: string;                  // cut: id of the CutVar
  children?: [string, string];        // cut: lo side, hi side
  tag?: string;                       // leaf: room tag ('' for void)
  ruleId?: string;                    // grammar rule that produced it (trace)
}
export interface GuillotineTree { rootId: string; nodes: Record<string, GTreeNode> }

/** One cut coordinate of a guillotine tree (decision variable of contact repair). */
export interface CutVar { id: string; axis: Axis; value: Mm; lo: Mm; hi: Mm; depth: number }

export type ContactGroup =
  | 'minWidth' | 'minArea' | 'aspect' | 'door' | 'open' | 'entrance'
  | 'facadeWindow' | 'shaft' | 'dieleFree' | 'gallery';

/** Linear constraint Σ coeffs[cut]·value + constant  ≥  rhs   (integer mm). */
export interface LinearConstraint {
  id: string;
  group: ContactGroup;
  ruleId: RuleId;
  paramKey?: ParamKey;
  coeffs: Record<string, number>;
  constant: Mm;
  rhs: Mm;
  hard: boolean;
  weight?: number;                    // soft constraints only
  tags: string[];                     // room tags involved
}

export interface Infeasibility {
  group: ContactGroup;
  ruleId: RuleId;
  paramKey?: ParamKey;
  constraintIds: string[];
  measured: Mm;
  required: Mm;
  message_de: string;                 // "Tür Diele–Bad nicht unterzubringen: gemeinsame Wand 0,85 m < 1,00 m"
}

export interface ContactRepairResult {
  ok: boolean;
  cuts: CutVar[];
  movedL1: Mm;                        // Σ |Δ cut| (objective)
  nodes: number;                      // DFS nodes used (≤ budget)
  binding?: Infeasibility;            // set when !ok: first group whose relaxation restores feasibility
}

export type Synthesizer = 'pattern' | 'polish' | 'generic' | 'search';

export interface CostTerms { [term: string]: number }

export interface UnitDerivation {
  id: Id;
  cacheKey: string;
  patternId: string;                  // 'GENERIC:<instanceId>' for the zone fallback
  instanceId: string;                 // certified instance realised
  synthesizer: Synthesizer;
  rooms: RoomRect[];                  // slot-local (canonical frame of cacheKey)
  tree: GuillotineTree;
  cuts: CutVar[];
  intents: DoorIntent[];
  /** Muster aus Plan: gemerkte Möbelorte des Musters (Dok. 131 Ebene 5) */
  furniture?: PatternFurniture[];
  cost: number;
  costTerms: CostTerms;
  repair: { movedL1: Mm; nodes: number } | null;
  trace: TraceStep[];
  /** RFC 015: catalogue strategies realised by this layout (strategy engine; absent with option 'aus') */
  strategies?: StrategyApplication[];
}

/**
 * RFC 015 (strategie-engine §5.4, Anhang A): a catalogue strategy realised by a unit derivation. `deviations` lists the
 * weighted office/funding deviations it causes (Sonderlösung, RFC 014 §5.5) – never a law finding.
 */
export interface StrategyApplication {
  strategyId: string;
  applicability: 'voll' | 'eingeschraenkt';
  /** prior* = prior · fit (K-04/K-12) */
  prior: number;
  /** catalogue operators realised ('bandSplit', 'anchor', …) */
  operatorsApplied: string[];
  /** how the layout realises the move (German, „Bad/WC und Diele im Mittelband …“) */
  realised_de: string;
  /** true: produced by the strategy's zone hint; false: an existing layout was found to realise it */
  generated: boolean;
  deviations: SonderloesungDeviation[];
}

export interface DeriveResult {
  derivations: UnitDerivation[];      // ≤ budget.derivationsPerContext, sorted by cost then id
  rejections: Rejection[];
  stats: { expansions: number; memoHits: number; patternsTried: number; repairNodes: number; budgetExhausted: boolean };
}

/** Optional LP back-end (phase 2: continuous dimensioning; HiGHS as test oracle). */
export interface LpProblem {
  vars: { id: string; lo: number; hi: number }[];
  objective: Record<string, number>;  // minimise
  constraints: { id: string; coeffs: Record<string, number>; op: '<=' | '>=' | '='; rhs: number }[];
}
export interface LpResult { status: 'optimal' | 'infeasible' | 'unbounded' | 'error'; x: Record<string, number>; objective: number }
export interface LpSolver { readonly name: string; solve(p: LpProblem): LpResult }

export interface Room {
  id: Id;
  unitId: Id;
  tag: string;
  type: RoomType;
  mergedTags: string[];
  axisRects: Rect[];                  // LOCAL, wall-centre
  polygonNet: Polygon;                // LOCAL, inner face of walls
  areaNet: M2;
  areaWoFlV: M2;
  minWidth: Mm;                       // smallest side of net rects (inscribed width for rectilinear)
  habitable: boolean;
  zone: Zone;
  facadeLength: Mm;
  facadeIds: Id[];
  label_de: string;
  /** RFC 011: label variant ('HWR' for an ABSTELL with washing machine); label_de then reads "HWR" */
  variant?: RoomVariant;
  /**
   * RFC 011 (D4): zones of a merged room that keep their template identity, e.g. the kitchen bay ('k') of a
   * Wohnküche 'k+e+w'. LOCAL, wall-centre rects ⊆ axisRects. Used for the separability check EV-KUECHE-ZONE.
   */
  bays?: { tag: string; type: RoomType; rect: Rect }[];
  /** Mindestfläche (m²), wenn der Grundriss sie für diesen Raum senkt (RoomRect.minAreaM2) */
  minAreaM2?: number;
}

export type WallKind = 'outer' | 'party' | 'core' | 'inner' | 'shaft' | 'gallery'
  /** RFC 017: parapet (Brüstung) on an open side of a loggia; the Laubengang parapet keeps 'gallery' (id 'wall:parapet:…') */
  | 'parapet';

export interface Wall {
  id: Id;
  a: Vec2; b: Vec2;                   // LOCAL centre line
  thickness: Mm;
  kind: WallKind;
  sides: [Id | null, Id | null];      // room/space ids left/right (null = outside)
  openingIds: Id[];
}

export interface Door {
  id: Id;
  wallId: Id;
  between: [Id, Id];                  // room ids, 'EXT:<unitId>', landing/gallery ids
  center: Vec2;
  clearWidth: Mm;
  roughWidth: Mm;
  hinge: 'a' | 'b';                   // which wall end the hinge is towards
  swing: 'in' | 'out' | 'sliding';
  swingInto: Id;                      // room id the leaf sweeps
  kind: 'entrance' | 'interior' | 'freisitz';
  accessEdge: { a: string; b: string } | null; // template tags (unit level)
}

export interface Opening {
  id: Id;
  wallId: Id | null;                  // null: no wall (merged room separator)
  between: [Id, Id];
  seg: Segment;
  width: Mm;
  accessEdge: { a: string; b: string } | null;
}

export interface Window {
  id: Id;
  wallId: Id;
  roomId: Id;                         // room or core id
  center: Vec2;
  roughWidth: Mm;                     // okta-metric n·125 + 10
  roughHeight: Mm;
  sill: Mm;
  azimuth: Deg;
  isRescue: boolean;
  isFrenchDoor: boolean;
  onGallery: boolean;                 // Laubengang: sill ≥ law.laubengang.singleDirectionWindowSillMin
}

export interface Freisitz {
  id: Id;
  unitId: Id;
  kind: 'loggia' | 'balcony';
  rect: Rect;                         // LOCAL
  depth: Mm;
  /** RFC 017: LOCAL sides with a parapet (open to the outside) – a balcony: its facade side; a loggia: 1–2 sides,
   *  two sides at a convex corner of the plate = Eckloggia */
  openSides: BoxSide[];
  /** RFC 017: wall-centre rect of a loggia leaf (LOCAL; `rect` is its net rect); absent for balconies */
  axisRect?: Rect;
  areaWoFlV: M2;
  attachedRoomId: Id;
}

/** 'storageNiche' (RFC 011): niche / built-in cupboard at a DIELE/FLUR end, counted as storage (design.storage.niche). */
export type ProbeKind = 'bed' | 'wardrobe' | 'kitchenRun' | 'workStrip' | 'dining' | 'sofa' | 'tvWall' | 'wbsModule' | 'dieleFree' | 'garderobe' | 'turningCircle' | 'washingMachine' | 'storageNiche';

export interface FurnitureProbe {
  roomId: Id;
  kind: ProbeKind;
  placements: Rect[];                 // LOCAL
  pass: boolean;
  count: number;                      // e.g. distinct bed positions
}

export interface Unit {
  id: Id;
  slotId: Id;
  unitType: UnitTypeKey;
  persons: number;
  mode: Mode;
  polygon: Polygon;                   // LOCAL axis outline
  rooms: Room[];
  walls: Wall[];                      // inner walls only (outer/party/core in FloorPlan.walls)
  doors: Door[];
  openings: Opening[];
  windows: Window[];
  freisitz: Freisitz[];
  probes: FurnitureProbe[];
  entranceDoorId: Id;
  shaftIds: Id[];
  patternId: string;
  instanceId: string;
  synthesizer: Synthesizer;
  derivationId: Id;
  mirrored: boolean;
  graphs: UnitGraphs;
  metrics: UnitMetrics;
  trace: TraceStep[];
  /** RFC 014 (E3): organisation class of the unit's access topology (set by graph/ after extraction) */
  organisationClass?: OrganisationClass;
}

export interface CoreLayout {
  id: Id;
  placement: CorePlacement;
  stairRect: Rect;
  flightWidth: Mm;
  liftRect?: Rect;
  /** Dok. 78 G3: Teile des Hochhauskerns in LOCAL (Vorräume, zweiter Aufzug, Technik, Türen in Wandachse) */
  hochhaus?: {
    lobbies: Rect[];
    lift2?: Rect;
    technik: Rect[];
    doors: { id: string; kind: HochhausCoreDoor['kind']; seg: Segment }[];
    /** Geschosspodest am unteren (x0/y0) Ende des Treppenraums – Seite der Treppenraumtür */
    stairEntryLow: boolean;
    shaftUses: HochhausCoreParts['shaftUses'];
  };
  landing: Rect;
  shafts: Rect[];
  window?: Window;
  smokeVent: boolean;
}

/** Unit as produced by gen/detail, before graph extraction (graph/) and metrics (score/). */
export type DetailedUnit = Omit<Unit, 'graphs' | 'metrics'>;

/** Floor as produced by gen/detail.detailFloor(); composed into FloorPlan by gen/pipeline. */
export interface DetailedFloor extends Omit<FloorPlan, 'units' | 'floorGraph'> {
  units: DetailedUnit[];
  /** certified instance per unit id (for fidelity and rule re-checks) */
  instanceByUnit: Record<Id, CertifiedInstance>;
}

/** Output of floor assembly (rooms placed, no doors/windows yet). Input of gen/detail. */
export interface FloorAssembly {
  plate: PlateContext;
  skeleton: Skeleton;
  partition: SlotPartition;
  shaftPlan: ShaftPlan;
  slots: Slot[];
  contexts: SlotContext[];
  /** per slot: derivation already transformed to LOCAL floor frame */
  placed: { slotId: Id; derivation: UnitDerivation; roomsLocal: RoomRect[]; mirrored: boolean }[];
  pairTerms: Partial<Record<PairTermId, number>>;
  trace: TraceStep[];
}

export interface FloorPlan {
  id: Id;
  frameRotationDeg: Deg;              // LOCAL → plan: rotate by +frameRotationDeg about frameOrigin
  frameOrigin: Vec2;
  outline: Polygon;                   // LOCAL
  cores: CoreLayout[];
  circulation: CirculationSpace[];
  units: Unit[];
  walls: Wall[];                      // outer, party, core, gallery walls
  shafts: ShaftSlot[];
  facades: FacadeEdge[];
  facadeAxisGrid: Record<Id, Mm[]>;
  floorGraph: FloorGraph;
  storeyFFL: Mm;
  /** Phase E Fixer 1: Restfläche outside `outline` (PlateContext.residualLocal, LOCAL) with its total area; absent if none */
  residual?: { polygons: Polygon[]; areaM2: M2; label_de: string };
  /** RFC 022: doors between a Treppenraum and a notwendiger Flur (CORRIDOR), opening into the Treppenraum; absent if none */
  circulationDoors?: Door[];
}

// =====================================================================================
// 10. Graphs (graph/extract, graph/syntax, graph/fidelity, graph/floor)
// =====================================================================================

export interface GraphNode {
  id: Id;                             // room id, 'EXT', 'SCHACHT:<id>', 'FAC:<facadeId>'
  type: UnitNodeType | FloorNodeType | 'FACADE';
  roomId?: Id;
  tag?: string;                       // template node id
  label_de?: string;
  area?: M2;
  zone?: Zone;
  at: Vec2;                           // label point for overlays (LOCAL)
}

export interface GraphEdge {
  id: Id;
  a: Id;
  b: Id;
  kind: AccessEdgeKind | 'adj' | 'facade';
  doorId?: Id;
  openingId?: Id;
  wallId?: Id;
  sharedWall?: Mm;
  /** walking length (floor graph, mm) */
  length?: Mm;
  /** polyline for overlay: centroid(a) → door/opening point → centroid(b) */
  path: Vec2[];
}

export interface AccessGraph { nodes: GraphNode[]; edges: GraphEdge[]; root: Id }
export interface AdjacencyGraph { nodes: GraphNode[]; edges: GraphEdge[] }

export interface SpaceSyntaxNode { depth: number; TD: number; MD: number; RA: number; RRA: number; integration: number; CV: number }
export interface SpaceSyntaxMetrics {
  root: Id;
  perNode: Record<Id, SpaceSyntaxNode>;
  meanDepth: number;
  cyclomatic: number;
  cyclomaticDay: number;
  cyclomaticNight: number;
  modularityQ: number;
  integrationSpearman: number;        // C-S1 vs target order
}

export interface GraphFidelity {
  equalToCertified: boolean;          // invariant: realised ≡ certified on hard edges
  missingEdges: string[];             // 'a-b:kind'
  extraEdges: string[];
  ged: number;                        // labelled symmetric difference size
  compat: number;                     // 1 - ged/(|V|+|E|)  (C-S8)
}

export interface UnitGraphs {
  access: AccessGraph;
  adjacency: AdjacencyGraph;
  syntax: SpaceSyntaxMetrics;
  fidelity: GraphFidelity;
  certifiedInstanceId: string;
  topologyHash: string;               // WL hash of the realised access graph
}

export interface FloorGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];                 // walking length in GraphEdge.length (mm)
  typology: Typology | 'mixed';
  coreDegrees: Record<Id, number>;    // star degree per core (A-03)
}

// =====================================================================================
// 11. Rules & report (rules/registry, rules/checks, rules/report)
// =====================================================================================

/** Rule ids: Regelwerk ids ('C-H3', 'A-15', 'B-09', ...) or composite ('LBO-FENSTER', 'FOE-FLAECHE'). Catalogue: module-contracts.md §5. */
export type RuleId = string;
export type Severity = 'hard' | 'warning' | 'info';
export type RuleScope = 'building' | 'floor' | 'unit' | 'room' | 'graph';
export type RuleCategory = 'law' | 'funding' | 'design';
/** What the rule rests on – decides wording in the report ("Rechtsverstoß" only for 'statute'). */
export type RuleBasis = 'statute' | 'funding' | 'designFact' | 'designInference';

export interface RuleMeta {
  id: RuleId;
  title_de: string;
  scope: RuleScope;
  category: RuleCategory;
  basis: RuleBasis;
  defaultSeverity: Severity;
  paramKeys: ParamKey[];
  refs: string[];                     // Regelwerk ids (A-15, B-02, ...)
  allowsBaseFallback: boolean;        // if false and a law param is missing ⇒ 'notCheckable'
  generationTier: 'construction' | 'contract' | 'repair' | 'posthoc'; // where it is (also) enforced
}

export type FindingStatus = 'pass' | 'fail' | 'notCheckable';

export interface ParamRef {
  key: ParamKey;
  ref: string;
  url?: string;
  verified: boolean;
  source: ParamSource;
  level?: ProfileLevel;
  overriddenByUser?: boolean;
  justification?: string;
}

export interface Finding {
  id: Id;
  ruleId: RuleId;
  title_de: string;
  category: RuleCategory;
  basis: RuleBasis;
  severity: Severity;                 // effective severity after level/verified/override policy
  defaultSeverity: Severity;
  demoted: boolean;                   // hard → warning because a param is verified=false
  raisedByUser: boolean;
  deviation?: DeviationRequest & { procedureRef: string };   // Abweichung applied (law rule lowered)
  verified: boolean;                  // all provenance entries verified
  status: FindingStatus;
  scope: RuleScope;
  message_de: string;
  elementIds: Id[];                   // rooms, doors, walls, units for highlighting
  measured?: number | string;
  required?: number | string;
  unit?: 'm' | 'm2' | 'count' | 'ratio' | 'deg' | 'h' | '';
  provenance: ParamRef[];
  refs: string[];
}

export type ConformLabel = 'plausibel' | 'plausibelMitAbweichung' | 'keinLabel';

/** Everything rules/evaluateRules() needs; assembled by gen/pipeline (no dependency on score/). */
export interface RuleInput {
  input: GenInput;
  plate: PlateContext;
  precheck: PrecheckResult;
  floor: DetailedFloor;
  unitGraphs: Record<Id, UnitGraphs>;
  floorGraph: FloorGraph;
  /** walking distances computed by graph/floor.escapeDistances() */
  escape: EscapeMeasurement[];
}

export interface EscapeMeasurement {
  unitId: Id;
  roomId: Id;                         // farthest habitable room
  distance: Mm;                       // walking line to the stairwell door (or outside)
  path: Vec2[];                       // LOCAL, for highlighting
}

/** Everything score/computeMetrics() needs. */
export interface MetricsInput {
  input: GenInput;
  plate: PlateContext;
  floor: DetailedFloor;
  unitGraphs: Record<Id, UnitGraphs>;
  floorGraph: FloorGraph;
  escape: EscapeMeasurement[];
  pairTerms: Partial<Record<PairTermId, number>>;
}

export interface RuleReport {
  hard: Finding[];                    // status 'fail', severity 'hard'
  warnings: Finding[];
  info: Finding[];
  passed: Finding[];
  notCheckable: Finding[];
  /** number of verdicts (pass or fail) that rest on verified=false parameters */
  unverifiedDependencies: number;
  /** "baurechtlich plausibel": no statute hard fail and no statute verdict on unverified params */
  conformLabel: ConformLabel;
  profileGaps: ProfileGap[];
  userOverrides: ParamRef[];
  deviations: { ruleId: RuleId; justification_de: string; procedureRef: string }[];
  countsByCategory: Record<RuleCategory, { hard: number; warning: number; info: number }>;
}

// =====================================================================================
// 12. Metrics & scoring (score/)
// =====================================================================================

/**
 * s_size (RFC 010 §4): area-weighted Gauss likelihood of room areas against the DE-scaled priors (1 without priors).
 * s_storage (RFC 011, D1): min(1, counted storage / target); 1 when the storage option is off.
 */
export type ScoreTermId =
  | 's_eff' | 's_circ' | 's_light' | 's_sun' | 's_furn' | 's_aspect'
  | 's_acoustic' | 's_ar_module' | 's_shaft' | 's_graph' | 's_walls' | 's_orient'
  | 's_size' | 's_storage'
  /** RFC 014 (U3b): unnecessary circulation (dead-end extensions, corridor area outside the required paths) */
  | 's_circ_waste'
  /** RFC 014 (E3): novelty of the organisation class against the already selected variants (selection only, weight 0 in S) */
  | 's_novelty';

export type Weights = Record<ScoreTermId, number>;

/** Floor-level coupling terms (GSF graft), used in the floor beam and in s_acoustic/s_shaft. */
export type PairTermId = 'sharedShaft' | 'acousticForeign' | 'bedroomCore' | 'windowAxis' | 'freisitzStack' | 'mirrorCoherence';

export interface UnitMetrics {
  woflv: M2;                          // Wohnfläche nach WoFlV (balcony per profile, default 25 %)
  nuf: M2;
  circulationArea: M2;
  circRatio: number;
  facadeLength: Mm;
  facadePerNWF: number;               // m / m²
  aspectDeltaDeg: number;             // angle between main facade orientations (s_aspect)
  sunHoursLiving: number;
  bedPositions: Record<Id, number>;
  shaftDistances: Record<Id, Mm>;     // wet room id → distance to shaft
  windowAreaRatio: Record<Id, number>;
  maxEscapeDistance: Mm;
  band: { cap: M2 | null; inBand: boolean; s_band: number; deviation: number };
  terms: Partial<Record<ScoreTermId, number>>;
  graphParts: Record<string, number>; // C-S1..C-S8 parts of s_graph
  /** RFC 011 (D1): storage balance of the unit (m², counted with design.storage.countFactors); absent if option off */
  storage?: { roomM2: M2; hwrM2: M2; nicheM2: M2; cellarM2: M2; countedM2: M2; targetM2: M2; inUnitM2: M2 };
  /** RFC 017: kind of the unit's Freisitz (absent: none) */
  freisitzKind?: 'balkon' | 'loggia' | 'eckloggia';
}

export interface FloorMetrics {
  bgf: M2;
  ngf: M2;
  nuf: M2;
  wfTotal: M2;
  eff: number;                        // ΣWF/BGF
  aVF: M2;                            // allgemeine Verkehrsfläche
  aVF_gF: number;
  mixPct: number;                     // 100·(1-½Σ|p-q|)
  mixCounts: Partial<Record<UnitTypeKey, number>>;
  uniqueUnits: number;
  totalUnits: number;
  escape: { unitId: Id; maxDistance: Mm; status: 'ok' | 'fail' }[];
  liftRequired: boolean;
  gk: PrecheckResult['gk'];
  barrierFreeUnitsRequired: number;   // SN: units of one storey · BY: max(storey, ceil(n/3)) with lift
  reportOnly: Record<string, number>; // E6
}

/** RFC 019: the six score groups (S = G · Σ w_k · g_k). */
export type ScoreGroupId = 'wirtschaft' | 'verkehr' | 'licht' | 'nutzung' | 'technik' | 'programm';

export interface ScoreBreakdown {
  S: number;
  S_geo: number;
  G: number;                          // gate (0/1, exploration Π(1-0.15v))
  s_band: number;
  terms: Record<ScoreTermId, number>;
  weights: Weights;
  preset: ScoringPresetId;
  perUnit: Record<Id, number>;
  pairTerms: Partial<Record<PairTermId, number>>;
  /** RFC 019: group values g_k (0..1); absent on variants scored before RFC 019 */
  groups?: Record<ScoreGroupId, number>;
  /** RFC 019: group weights w_k (Σ = 1) */
  groupWeights?: Record<ScoreGroupId, number>;
  /** RFC 019: values without a ScoreTermId that enter a group (s_erschl, s_fassade, s_tragwerk, u_size, s_mix) */
  groupTerms?: Record<string, number>;
  /** RFC 019: deduction per group from the listed design deviations (Sonderlösung), set at selection; S includes it */
  deviationPenalty?: Record<ScoreGroupId, number>;
  /** RFC 019: share of passed barrier-free checks (DIN 18040-2 related); null without such a check; not part of S */
  barrierefrei?: number | null;
}

// =====================================================================================
// 13. Traces, rejections, variants, results
// =====================================================================================

export type Stage =
  | 'profile' | 'plate' | 'precheck' | 'skeleton' | 'segmentDP' | 'shafts'
  | 'slotContext' | 'expand' | 'certify' | 'contract' | 'derive' | 'repair' | 'polish'
  | 'fallback' | 'calibrate' | 'assemble' | 'detail' | 'extract' | 'rules' | 'score' | 'select';

export interface TraceStep {
  stage: Stage;
  code: string;                       // stable machine code, e.g. 'TYPOLOGY_BY_DEPTH'
  message_de: string;                 // "Zweispänner, weil d = 12,30 m ≤ 14,00 m (A-14)"
  refs: string[];
  params?: Record<string, number | string | boolean>;
  /** RFC 012: provenance of the pattern applied in this step – set for data-mined patterns only (P4: cluster, n, sites) */
  source_de?: string;
  /** RFC 014: structured provenance of strategies, Swiss reference units and blocks („Warum?“ panel, attribution) */
  source?: TraceSource;
}

/**
 * RFC 014: kind of a generation source. 'strategy' = catalogue strategy (entwurfsstrategien.json), 'reference' =
 * adapted Swiss unit (referenceMode, U4), 'block' = data block (block-candidates.json), 'pattern' = hand-written or
 * data pattern, 'template' = rules.json template / template variant.
 */
export type TraceSourceKind = 'strategy' | 'reference' | 'block' | 'pattern' | 'template';

/** RFC 014 (U4): reduced sketch of a reference unit for the „Warum?“ panel (LOCAL, mm, room outlines only). */
export interface ReferenceSketch {
  bbox: Rect;
  rooms: { type: RoomType; outline: Vec2[] }[];
  entrance?: Vec2;
}

export interface TraceSource {
  kind: TraceSourceKind;
  /** strategy id ('ES-TD01'), reference id ('SDv3:<site>:<apartment>'), block id, pattern id, template variant id */
  id: string;
  label_de: string;
  /** dataset of a reference/block/strategy evidence */
  dataset?: 'SDv3' | '3CSD' | 'own';
  /** site id of a reference unit (internal test build only, U4) */
  siteId?: number;
  licence?: PriorLicenceId;
  /** mandatory for kind 'reference' and for CC-BY data: 'Vorbild: Swiss Dwellings v3 / 3C-SD, Site <id> (CC BY 4.0) …' */
  attribution_de?: string;
  /** reference units: how the unit was adapted (D4 transform, stretch factors, repairs) */
  adaptation_de?: string[];
  /** reference units: similarity of the situation features in [0, 1] */
  similarity?: number;
  sketch?: ReferenceSketch;
}

export interface Rejection {
  stage: Stage;
  key: string;                        // skeleton key / slot cache key / pattern id
  ruleId: RuleId;
  paramKey?: ParamKey;
  message_de: string;                 // "Dreispänner verworfen: Mittelwohnung einseitig Nord mit 3 Zi (D-04)"
  measured?: number | string;
  required?: number | string;
  count: number;                      // aggregated occurrences
  provenance?: ParamRef[];
}

export interface DecisionPath {
  skeletonKey: string;
  partitionId: Id;
  shaftPlanId: Id;
  perSlot: { slotId: Id; cacheKey: string; patternId: string; instanceId: string; derivationId: Id; synthesizer: Synthesizer }[];
}

export interface VariantFlags {
  exploration: boolean;               // has hard violations, shown only in exploration mode
  pareto: boolean;
  niche: string;                      // typology|family niche label
  signature: string;                  // MMR signature tokens joined
  aborted: boolean;                   // safety brake hit – "nicht reproduzierbar"
  fallbackUnits: number;              // units realised by GENERIC/search
}

export interface Variant {
  id: Id;
  rank: number;                       // 1-based after selection
  seed: number;
  /** Bundesland of the generation (= GenInput.state; export file names, display) – optional, RFC 007 */
  state?: StateId;
  inputHash: string;
  profileHash: string;
  /** sha-like stable hash of the canonical JSON of floor+report (golden determinism tests) */
  resultHash: string;
  decisionPath: DecisionPath;
  floor: FloorPlan;
  metrics: FloorMetrics;
  score: ScoreBreakdown;
  report: RuleReport;
  trace: TraceStep[];
  flags: VariantFlags;
  /** RFC 014 (E4): profile tags ('flaecheneffizient', 'gutOrganisiert', 'ungewoehnlich'); absent = not tagged yet */
  profiles?: VariantProfileId[];
  /** RFC 014 (E3): organisation class of the floor (most frequent unit class, ties by ORGANISATION_CLASSES order) */
  organisationClass?: OrganisationClass;
  /** RFC 014 (U4, strategie-engine §7): set iff the variant is a Sonderlösung (weighted office/design rules not met) */
  sonderloesung?: SonderloesungInfo;
}

/**
 * RFC 014 (E3): organisation class of a unit's access topology (diversity by organisation, not by wall shifts).
 * linear: one corridor spine (DIELE→FLUR chain) serves the rooms; zentral: one circulation node (Diele/Halle) serves
 * ≥ 75 % of the room doors; dezentral: two or more circulation nodes each serve ≥ 2 rooms (day/night split, Schleuse);
 * wohnflur: a day room (WOHNEN/ESSEN/WOHNKUECHE) is an inner node on the path to a FLUR or a bedroom.
 */
export type OrganisationClass = 'linear' | 'zentral' | 'dezentral' | 'wohnflur';
export const ORGANISATION_CLASSES: readonly OrganisationClass[] = ['linear', 'zentral', 'dezentral', 'wohnflur'] as const;

/** RFC 014 (E4): variant profiles. */
export type VariantProfileId = 'flaecheneffizient' | 'gutOrganisiert' | 'ungewoehnlich';
export const VARIANT_PROFILE_IDS: readonly VariantProfileId[] = ['flaecheneffizient', 'gutOrganisiert', 'ungewoehnlich'] as const;

/** RFC 014: class of a weighted rule a Sonderlösung deviates from (law is never weighted). */
export type DeviationClass = 'foerderung' | 'buero' | 'profil' | 'entwurf';

export interface SonderloesungDeviation {
  ruleId: RuleId;
  klasse: DeviationClass;
  unitId?: Id;
  roomId?: Id;
  measured: number | string;
  target: number | string;
  /** unit of measured/target ('m²', 'm', '%', 'Schritte', …) */
  unit?: string;
  /** relative deviation (measured − target) / target, signed; 0 for non-numeric deviations */
  delta: number;
  /** source that causes the deviation (strategy id, reference id, template variant id) */
  sourceId?: string;
  begruendung_de: string;
}

export interface SonderloesungInfo {
  deviations: SonderloesungDeviation[];
  /** D of strategie-engine §8.1 in [0, 1] */
  D: number;
  label_de: string;
}

export interface GenStats {
  elapsedMs: number;                  // informational only
  skeletons: number;
  partitions: number;
  unitContexts: number;
  cacheHits: number;
  expansions: number;
  repairNodes: number;
  derivations: number;
  fallbackDerivations: number;
  candidates: number;
  safetyBrakeHit: boolean;
  skippedSkeletons: string[];
}

export interface GenResult {
  token: number;
  done: boolean;                      // false for streamed partial results
  variants: Variant[];
  precheck: PrecheckResult;
  rejections: Rejection[];            // aggregated, sorted by count desc, then key
  profile: { id: string; hash: string; gaps: ProfileGap[]; warnings_de: string[] };
  library: { coverage: CoverageEntry[]; errors: Rejection[] };
  stats: GenStats;
}

// =====================================================================================
// 14. Worker protocol (worker/)
// =====================================================================================

/** Static data shipped once to each worker. */
export interface WorkerInitData {
  rules: RulesJson;
  stateProfiles: StateProfilesFile;
}

/** Shared per-generation context computed by worker 0 and broadcast. */
export interface PreparedGeneration {
  token: number;
  input: GenInput;
  inputHash: string;
  budget: GenBudget;                  // resolved from effort + override
  profile: ResolvedProfileData;
  plate: PlateContext;
  precheck: PrecheckResult;
  skeletons: Skeleton[];              // sorted by upperBound desc, then key
  rejections: Rejection[];
}

export interface SkeletonJob {
  token: number;
  jobKey: string;                     // 'sk/<skeletonKey>'
  skeletonId: Id;
  budget: GenBudget;
  /** absolute performance.now() ms on the worker clock; safety brake only */
  safetyDeadline: number;
}

export interface Candidate {
  variant: Omit<Variant, 'rank' | 'flags'> & { flags?: Partial<VariantFlags> };
}

export interface SkeletonJobResult {
  token: number;
  jobKey: string;
  candidates: Candidate[];
  rejections: Rejection[];
  stats: Partial<GenStats>;
}

export interface GenProgress {
  token: number;
  phase: 'prepare' | 'skeletons' | 'final';
  jobsDone: number;
  jobsTotal: number;
  /** current best selection (≈ 4 Hz) */
  partial?: GenResult;
}

/** Comlink-exposed API of gen.worker.ts. */
export interface GeneratorWorkerApi {
  init(data: WorkerInitData): Promise<{ libraryErrors: Rejection[] }>;
  prepare(input: GenInput, token: number): Promise<PreparedGeneration>;
  setPrepared(prep: PreparedGeneration): Promise<void>;
  solveSkeletonJob(job: SkeletonJob): Promise<SkeletonJobResult>;
  certifyLibrary(profile: ResolvedProfileData): Promise<LibraryCertification>;
  cancel(token: number): Promise<void>;
}

/** Main-thread handle returned by worker/orchestrator.generate(). */
export interface GenerationHandle {
  token: number;
  result: Promise<GenResult>;
  onProgress(cb: (p: GenProgress) => void): () => void;   // returns unsubscribe
  cancel(): void;
}

// =====================================================================================
// 15. Export (export/)
// =====================================================================================

export type ExportFormat = 'dxf' | 'csv-rooms' | 'csv-units' | 'csv-findings' | 'svg' | 'png' | 'json';

export interface ExportOptions {
  format: ExportFormat;
  /** 'plan' = back-rotated to input coordinates (default), 'local' = generator frame */
  frame: 'plan' | 'local';
  includeFurniture: boolean;
  includeGraphs: boolean;
  includeAxisGrid: boolean;
  /** PNG: pixels per metre (default 50) */
  pxPerM?: number;
  /** CSV: ';' (German Excel) or ',' */
  csvDelimiter?: ';' | ',';
  /** CSV/labels: decimal comma */
  decimalComma?: boolean;
}

export interface ExportArtifact {
  filename: string;                   // e.g. 'BKG-H_V03_SN_2026-10-30.dxf' (date passed in, never Date.now in core)
  mime: string;
  data: string | Uint8Array;
}

/** DXF layer names (AutoCAD R12 ASCII, units mm, $INSUNITS=4). */
export const DXF_LAYERS = {
  outline: 'A-UMRISS',
  wallOuter: 'A-WAND-AUSSEN',
  wallParty: 'A-WAND-WTW',
  wallCore: 'A-WAND-KERN',
  wallInner: 'A-WAND-INNEN',
  wallParapet: 'A-WAND-BRUESTUNG',
  door: 'A-TUER',
  window: 'A-FENSTER',
  room: 'A-RAUM',
  roomText: 'A-RAUM-TEXT',
  core: 'A-KERN',
  shaft: 'A-SCHACHT',
  freisitz: 'A-FREISITZ',
  furniture: 'A-MOEBEL',
  axisGrid: 'A-ACHSRASTER',
  graphAccess: 'Z-GRAPH-ZUGANG',
  graphAdjacency: 'Z-GRAPH-NACHBAR',
  residual: 'A-RESTFLAECHE',
} as const;
export type DxfLayer = (typeof DXF_LAYERS)[keyof typeof DXF_LAYERS];

/**
 * Renderer-neutral drawing model built by export/drawModel.buildDrawModel().
 * Consumed by export (DXF/SVG/PNG) AND by ui (PlanView2D, thumbnails) – one geometry source.
 */
export type DrawStyle =
  | 'room' | 'wallOuter' | 'wallParty' | 'wallCore' | 'wallInner' | 'door' | 'doorSwing' | 'window'
  | 'core' | 'shaft' | 'freisitz' | 'furniture' | 'axisGrid' | 'graphAccess' | 'graphAdjacency'
  | 'graphNode' | 'label' | 'dimension' | 'outline' | 'residual'
  /** Dok. 81 Phase B: Rettungsweg im Hochhauskern (Sicherheitstreppenraum, Vorräume) und Türöffnung in einer Kernwand */
  | 'escape' | 'gap';

export interface DrawPrimitive {
  id: Id;
  layer: DxfLayer;
  style: DrawStyle;
  kind: 'polygon' | 'polyline' | 'line' | 'arc' | 'circle' | 'text';
  pts: Vec2[];                        // mm, in the requested frame
  closed?: boolean;
  arc?: { center: Vec2; r: Mm; startDeg: Deg; endDeg: Deg };
  text?: string;                      // e.g. "Schlafen\n14,25 m²"
  textHeight?: Mm;
  elementId?: Id;                     // room/door/wall/unit id for hit-testing & highlighting
  zone?: Zone;
  unitId?: Id;
  /** RFC 025: room fill colour by use (style 'room' only) – e.g. BAD/WC differ from ZIMMER although both are 'night' */
  roomType?: RoomType;
}

export interface DrawModel { frame: 'plan' | 'local'; bbox: Rect; primitives: DrawPrimitive[] }

// =====================================================================================
// 16. UI state (ui/) – plain data so it can be persisted in localStorage
// =====================================================================================

export type EditorTool = 'select' | 'drawOutline' | 'editVertex' | 'core' | 'shaft' | 'facadeTag' | 'north';
export type ViewMode = '2d' | '3d' | 'split';

export interface EditorState {
  outline: Polygon;                   // plan coordinates
  northDeg: Deg;
  fixedCores: FixedCore[];
  fixedShafts: Polygon[];
  facadeTags: FacadeTagInput[];
  snapMm: Mm;                         // default 125
  orthoLock: boolean;
  tool: EditorTool;
}

export interface OverlayToggles {
  access: boolean;
  adjacency: boolean;
  floorGraph: boolean;
  depthLabels: boolean;
  rraColour: boolean;
  furniture: boolean;
  axisGrid: boolean;
  dimensions: boolean;
}

export interface UiSelection {
  variantId: Id | null;
  elementIds: Id[];                   // highlighted elements (from finding click or plan click)
  findingId: Id | null;
  unitId: Id | null;
}

export type VariantSortKey = 'S' | 'S_geo' | ScoreTermId | 'eff' | 'mixPct' | 'hardCount' | 'warningCount';

export interface UiPersisted {
  version: typeof MODEL_SCHEMA_VERSION;
  editor: EditorState;
  params: Omit<GenInput, 'outline' | 'northDeg' | 'fixedCores' | 'fixedShafts' | 'facadeTags'>;
  overlays: OverlayToggles;
  viewMode: ViewMode;
  sortKey: VariantSortKey;
}

// =====================================================================================
// 17. Golden fixtures (test/golden)
// =====================================================================================

export type GoldenId = 'G1-Z2-25x13' | 'G2-Z3-30x12.5' | 'G3-LG-40x11' | 'G4-L-30x32.5' | 'G5-PH-22x22' | 'G6-IMPOSSIBLE';

export interface GoldenExpectations {
  precheckOk: boolean;
  minVariants: number;
  typologiesPresent: Typology[];      // each must appear among the selected variants
  /** every selected non-exploration variant: no 'statute' hard fail */
  noStatuteHardFail: boolean;
  /** invariants checked on every unit of every selected variant
   *  ('noDurchgangszimmer': C-H3 with the FREISITZ-door exception, only when options.avoidPassThrough, RFC 011) */
  invariants: ('GED0' | 'noForbiddenEdge' | 'noDurchgangszimmer' | 'habitableOnFacade' | 'windowRatio' | 'escape35' | 'shaftReach' | 'noOverlap' | 'fullCoverage' | 'grid125')[];
  requiredFindings?: { ruleId: RuleId; status: FindingStatus; severity?: Severity }[];
  forbiddenFindings?: { ruleId: RuleId; status: FindingStatus }[];
  /** expected differences when the same input is run with state SN and BY */
  stateDiff?: { ruleId: RuleId; SN: { status: FindingStatus; severity?: Severity }; BY: { status: FindingStatus; severity?: Severity } }[];
  maxSelectedFallbackShare: number;   // share of units realised by GENERIC/search
  /** CI perf gate on the reference runner (4 workers); wall clock informational in dev */
  maxWallMs: number;
  /** golden hash of the top-3 variants' resultHash (updated only via `npm run golden:update`) */
  resultHashes?: string[];
}

export interface GoldenFixture {
  id: GoldenId;
  title_de: string;
  input: GenInput;
  expect: GoldenExpectations;
}

// =====================================================================================
// 18. Data-derived priors (RFC 010 incl. §8 addendum) – artefacts of datapipeline/,
//     loaded and DE-scaled by rules/ (AP-3). Schemas 'bkgh-priors/2', 'bkgh-access-priors/2'.
//     Only the fields the app relies on are typed strictly; all further artefact fields
//     (RFC 010 §8) pass through the index signatures and are validated loosely by zod.
// =====================================================================================

/** Quantiles of one measure; n = number of samples after filtering. Values in the unit named by the field. */
export interface PriorQuantiles { n: number; p10: number; p25: number; p50: number; p75: number; p90: number }

/** Frequency distribution with P1 per category (RFC 010 §8, Nachtrag AP-2): rare categories merged into 'andere'. */
export interface PriorShares { n: number; sites: number; shares: Record<string, number>; otherOf?: string[] }

export type PriorSchemaId =
  | 'bkgh-priors/1' | 'bkgh-priors/2'
  | 'bkgh-access-priors/1' | 'bkgh-access-priors/2'
  | 'bkgh-patterns/1' | 'bkgh-benchmark/1';
export type PriorSourceId = 'SDv3' | 'MSD' | 'own';
export type PriorLicenceId = 'CC-BY-4.0' | 'CC-BY-SA-4.0' | 'proprietary-own';
export type ZiKey = '1' | '2' | '3' | '4' | '5';

export interface PriorArtifactHeader {
  schema: PriorSchemaId;
  source: PriorSourceId;
  licence: PriorLicenceId;
  /** copy-data ships only artefacts with shippable, licence ∈ {'CC-BY-4.0','proprietary-own'} and source ≠ 'MSD' */
  shippable: boolean;
  /** internal TDM intermediate (§ 44b UrhG): never shipped, deletable */
  tdmIntermediate: boolean;
  /** mandatory attribution incl. "verändert: …" (CC BY 4.0 §3(a)); also in research/derived/ATTRIBUTION.txt */
  attribution_de: string;
  prelim: boolean;
  prelimReason_de?: string;
  /** population of the artefact (per unique plan; per dwelling only in `…Dwelling` fields) */
  population_de?: string;
  pipeline: {
    version: string;
    configSha256: string;
    mappingVersion: number;
    filtersVersion: number;
    priorsVersion?: number;
    inputsSha256: Record<string, string>;
    [extra: string]: unknown;
  };
  /** never written by the pipeline (determinism); kept for older artefacts, outside the content hash */
  createdAt?: string;
}

/** Width estimator (R5): 'inner-buffer' = diameter of the largest inscribed circle (binding). */
export type WidthEstimator = 'inner-buffer' | 'mrr-short';

export interface RoomPrior {
  n: number;
  sites: number;
  presence: number;
  countMean: number;
  /** CH raw value per plan (info, benchmark) */
  areaM2: PriorQuantiles;
  /** per dwelling over all storeys (SD v3 only; preferred for targets, BERICHT §4.1) */
  areaM2Dwelling?: PriorQuantiles;
  /** area / net unit area on the DE programme subset (R3); null if too few */
  share: PriorQuantiles | null;
  widthM: PriorQuantiles;
  widthEstimator: WidthEstimator;
  aspect: PriorQuantiles;
  basis_de: string;
  [extra: string]: unknown;
}

export interface UnitPrior {
  n: number;
  sites: number;
  netM2: PriorQuantiles;
  freisitzM2: PriorQuantiles;
  freisitzPresence: number;
  circShare: PriorQuantiles;
  wetCount: PriorShares;
  bathCount?: PriorShares;
  kitchenLiving: PriorShares;               // shares keys 'open' | 'door' | 'none'
  /** share of units with an ABSTELL room (info only – K7, RFC 011 D1: storage is a project option, not a CH duty) */
  storageShare: number;
  [extra: string]: unknown;
}

/** Shaft proximity (R4, Nachtrag AP-2: same denominator for all variants). Distances in m. */
export interface WetShaftPrior {
  basis: 'sanitary-feature→shaft' | 'room-polygon→shaft';
  shaftMinAreaM2: number;
  n: number;
  distM: PriorQuantiles;
  atShaftShare: number;
  atShaftShareGivenShaft?: number;
  atShaftThresholdM: number;
  /** same measure for ZIMMER/SCHLAFEN (room polygon) – the signal is the gap to this base rate */
  baseRateShare: number;
  baseRateShareGivenShaft?: number;
  [extra: string]: unknown;
}

export interface ZonePrior {
  n: number;
  sites: number;
  orders: { key: string; share: number; n: number; sites: number }[];
  bandDepthM: Record<'DAY' | 'MID' | 'NIGHT', PriorQuantiles>;
  [extra: string]: unknown;
}

/** Two-step DE scaling (R2), reference implementation datapipeline/bkgh_data/de_scaling.py. */
export interface DeCorrectionSpec {
  method: 'two-step/individual-fixed';
  individualTypes: RoomType[];
  /** group names (WOHNEN = WOHNEN + ESSEN, KUECHE = KUECHE + KOCHNISCHE, …), see remainderGroups */
  remainderTypes: string[];
  remainderGroups?: Record<string, RoomType[]>;
  remainderWeights: Partial<Record<ZiKey, Record<string, number>>>;
  programmeSubset_de: string;
  /** info only; applied only in modes where the profile says so (R8) */
  unitFactorInfo: Partial<Record<ZiKey, number>>;
  capFactorMin?: number;
  formula_de?: string;
  [extra: string]: unknown;
}

/** research/derived/priors.json */
export interface PriorsFile extends PriorArtifactHeader {
  schema: 'bkgh-priors/1' | 'bkgh-priors/2';
  rooms: Partial<Record<RoomType, Partial<Record<ZiKey, RoomPrior>>>>;
  /** main bedroom (largest night room, no 14-m² threshold) and the other night rooms per Zi */
  nightRooms?: Partial<Record<ZiKey, { main?: RoomPrior; other?: RoomPrior }>>;
  units: Partial<Record<ZiKey, UnitPrior>>;
  wet: Partial<Record<'BAD' | 'WC' | 'KUECHE', WetShaftPrior>>;
  zones: Partial<Record<SlotKind, ZonePrior>>;
  slots?: Record<string, unknown>;
  deCorrection: DeCorrectionSpec;
  /** WBS quality target 1.70 m (§6.3 T1) – info, not a DE norm */
  bathQuality170Share: number;
  [extra: string]: unknown;
}

/** research/derived/access-priors.json – aggregated only (n ≥ 10, ≥ 3 sites, P1). */
export interface AccessPatternPrior {
  wlHash: string;
  canonical: {
    nodes: { id: string; type: UnitNodeType; members?: string[] }[];
    edges: { a: string; b: string; kind: AccessEdgeKind }[];
  };
  share: number;
  n: number;
  sites: number;
  /** share of supporting UNITS passing certifyAccessGraph ∧ the pipeline's geometry gates (R6) */
  dePassShare: number;
  graphPassShare?: number;
  [extra: string]: unknown;
}

export interface AccessEdgePrior {
  a: UnitNodeType;
  b: UnitNodeType;
  zi: number;
  n: number;
  sites: number;
  pDoor: number | null;
  pOpen: number | null;
  pNone: number | null;
  pOther?: number;
  otherOf?: string[];
}

export interface AccessPriorsFile extends PriorArtifactHeader {
  schema: 'bkgh-access-priors/1' | 'bkgh-access-priors/2';
  patterns: Partial<Record<ZiKey, AccessPatternPrior[]>>;
  edges: AccessEdgePrior[];
  /** per-unit pass rates of the certifiable hard rules (§6.3 T3), info */
  unitPassRates: Partial<Record<ZiKey, Record<string, number>>>;
  [extra: string]: unknown;
}

/** Resolved, DE-scaled view (AP-3); computed in rules/ when the profile is resolved, part of ResolvedProfileData. */
export interface ResolvedRoomPrior {
  type: RoomType;
  zi: number;
  targetM2: M2;                              // two-step DE target (R2)
  capM2: M2;                                 // plausibility cap, replaces core/roomCaps roomAreaCapM2
  widthM: Meter;                             // max(minWidth_DE, widthM.p25)
  /** log-space spread for s_size: max(0.05, (ln p75 − ln p25) / 1.349) */
  sigmaLn: number;
  provenance_de: string;                     // "Kalibrierung SD v3.0.0, Modus …"
}

// =====================================================================================
// 19. RFC 014 – holdout split, reference library, Refit benchmark (internal test build)
// =====================================================================================

/** research/derived/holdout.json (schema 'bkgh-holdout/1'): site-based holdout of SD v3 / 3C-SD (E1). */
export interface HoldoutFile {
  schema: 'bkgh-holdout/1';
  /** hash rule: u = uint64(sha256(salt + ':' + siteId)[0..8]) / 2^64; holdout iff u < share */
  salt: string;
  share: number;
  method_de: string;
  sites: { total: number; holdout: number };
  holdoutSiteIds: number[];
  counts: Record<string, number>;
  [k: string]: unknown;
}

/** One adapted-ready Swiss unit of the reference library (U4; internal artefact, never in public builds). */
export interface ReferenceUnitRecord {
  /** 'SDv3:<siteId>:<apartmentId>' */
  id: string;
  dataset: 'SDv3' | '3CSD';
  siteId: number;
  unitType: UnitTypeKey;
  /** situation features of research/derived/situation-taxonomy.json (quantised) */
  features: Record<string, number | string | boolean>;
  /** rooms as LOCAL rectilinear/polygonal outlines in mm, entrance at the origin side (normalised D4 frame) */
  rooms: { type: RoomType; outline: Vec2[] }[];
  doors: { a: string; b: string; at: Vec2; width: Mm }[];
  outline: Vec2[];
  entrance: Vec2;
  shafts: Vec2[][];
  netAreaM2: M2;
}

export interface ReferenceLibraryFile {
  schema: 'bkgh-reference-library/1';
  internalOnly: true;
  licence: 'CC-BY-4.0';
  attribution_de: string;
  /** holdout sites are excluded (E1) – the file states the holdout salt it was built against */
  holdoutSalt: string;
  units: ReferenceUnitRecord[];
}

/** E2: one case of the 'Refit-Set' (real holdout floor converted to a GenInput) and its comparison. */
export interface RefitCase {
  id: string;
  siteId: number;
  shapeClass: string;
  input: GenInput;
  real: { roomTypeShares: Record<string, number>; circShare: number; facadeUse: number; accessGraphs: AccessGraph[] };
}

export interface RefitResult {
  caseId: string;
  roomTypeL1: number;
  gedAccess: number;
  circShareDelta: number;
  facadeUseDelta: number;
  hardFindings: number;
}


// =====================================================================================
// 20. RFC 026 – Plattform: Stufenmodell, Grundstück, Baurecht, Massen, Projektdatei
//     (design/rfc/026-plattform-stufenmodell-projektdatei.md). Rein additiv: GenInput/Variant bleiben unverändert;
//     StoreyProgram verpackt ein GenInput mit Herkunft (Masse, Gebäude, Geschosse) und Lagebezug.
// =====================================================================================

/** Stages of the guided workflow (stage bar, left to right). */
export type StageId = 'site' | 'law' | 'potential' | 'massing' | 'plans' | 'export';
export const STAGE_IDS: readonly StageId[] = ['site', 'law', 'potential', 'massing', 'plans', 'export'] as const;

/** Coordinate reference systems used by the platform (metres for UTM, degrees for 4326). */
export type CrsId = 'EPSG:25832' | 'EPSG:25833' | 'EPSG:4326';

/** A point in metres. In SiteModel/MassingModel it is LOCAL: metres east (x) / north (y) of SiteModel.origin. */
export interface XY { x: number; y: number }

/** Where a value comes from (shown next to every value; „Warum?“). */
export type ValueOrigin = 'daten' | 'annahme' | 'nutzer' | 'abgeleitet';
export interface ValueSource {
  origin: ValueOrigin;
  /** short German label, e.g. „ALKIS Sachsen (GeoSN)“, „ANNAHME Büro“, „§ 34: Median der Nachbarbebauung“ */
  label_de: string;
  url?: string;
  /** ISO date of retrieval / decision */
  date?: string;
  licence?: string;
}
export interface Sourced<T> { value: T; source: ValueSource }

/** A geodata source used by the project (attribution in app and export). */
export interface DataSourceRef {
  id: string;
  title_de: string;
  provider: string;
  licence: string;
  attribution_de: string;
  url?: string;
  retrieved?: string;
  /** sha256 of the frozen raw data (offline reproducibility) */
  sha256?: string;
}

export interface Parcel {
  /** e.g. „Neustadt 849/a“ */
  id: string;
  gemarkung?: string;
  number: string;
  /** local metres, counter-clockwise, not closed */
  ring: XY[];
  areaM2: number;
  /** tatsächliche Nutzung (ALKIS), e.g. „Wohnbaufläche“, „Straßenverkehr“ */
  use?: string;
  /** address text (ALKIS Lagebezeichnung) */
  address?: string;
  source: ValueSource;
}

export type ContextLod = 'LoD2' | 'LoD1' | 'OSM' | 'manuell';
export interface ContextBuilding {
  id: string;
  /** local metres, ground outline */
  footprint: XY[];
  /** terrain height at the building (m above DHHN2016) */
  groundZ: number;
  /** height above groundZ of the highest point */
  heightM: number;
  /** eaves height above groundZ, when known (LoD2) */
  eavesM?: number;
  roofType?: string;
  storeys?: number;
  /** LoD2 faces (local metres, z above sea level) – absent for extrusions */
  faces?: { kind: 'wall' | 'roof' | 'ground'; ring: [number, number, number][] }[];
  lod: ContextLod;
  /** inside the project site (existing stock) */
  onSite: boolean;
  /** existing building marked as replaceable: no Abstandsfläche, no context shadow, drawn as outline only */
  demolish?: boolean;
  address?: string;
  source: ValueSource;
}

export interface TerrainGrid {
  /** local metres of cell (0,0) centre */
  x0: number; y0: number;
  cellM: number;
  nx: number; ny: number;
  /** heights row-major (y outer), m above DHHN2016 */
  z: number[];
  source: ValueSource;
}

export interface GroundImage {
  /** url relative to the app (fixture) or data: URI */
  url: string;
  /** local metres covered by the image */
  minX: number; minY: number; maxX: number; maxY: number;
  kind: 'luftbild' | 'karte';
  attribution_de: string;
}

export interface SiteModel {
  id: string;
  name: string;
  /** projected CRS of the origin (UTM 32/33) */
  crs: CrsId;
  /** origin of the local metric frame in CRS metres */
  origin: XY;
  /** WGS84 of the origin (display, sun position) */
  lonLat: { lon: number; lat: number };
  /** grid convergence (deg, clockwise from grid north to true north) */
  convergenceDeg: number;
  state: StateId;
  municipality?: string;
  /** official municipality key (AGS), when known */
  ags?: string;
  address?: string;
  parcels: Parcel[];
  /** neighbouring parcels for display and street detection (not part of the site) */
  parcelsAround?: Parcel[];
  /** union of the parcels (local metres, CCW) – the Baugrundstück */
  boundary: XY[];
  /** street side edges of `boundary` (indices of edge i → i+1) */
  streetEdges?: number[];
  buildings: ContextBuilding[];
  terrain?: TerrainGrid;
  groundImages?: GroundImage[];
  sources: DataSourceRef[];
}

/** Planungsrechtliche Lage. */
export type PlanningBasis = 'bplan' | 'innenbereich' | 'aussenbereich';
/** Art der baulichen Nutzung (BauNVO §§ 2–11). */
export type LandUse = 'WS' | 'WR' | 'WA' | 'WB' | 'MD' | 'MI' | 'MU' | 'MK' | 'GE' | 'SO';
export type BuildingMode = 'offen' | 'geschlossen' | 'abweichend';
export type RoofForm = 'flach' | 'sattel' | 'walm' | 'pult' | 'mansard' | 'frei';
export type Ampel = 'gruen' | 'gelb' | 'rot' | 'grau';

/** Baurecht of a site; every value carries its source (data, assumption, user). */
export interface PlanningLaw {
  basis: Sourced<PlanningBasis>;
  planName?: Sourced<string>;
  landUse: Sourced<LandUse>;
  /** share of housing in the GF (0..1) */
  housingShare: Sourced<number>;
  grz: Sourced<number>;
  /** § 19 Abs. 4 BauNVO: allowed overrun for Nebenanlagen/TG (share of GR, usually 0.5, cap 0.8 GRZ) */
  grzOverrun: Sourced<number>;
  gfz: Sourced<number | null>;
  bmz?: Sourced<number | null>;
  storeysMax: Sourced<number>;
  storeysMandatory?: Sourced<number | null>;
  /** heights above Bezugshöhe, metres */
  eavesMaxM?: Sourced<number | null>;
  ridgeMaxM?: Sourced<number | null>;
  heightMaxM?: Sourced<number | null>;
  /** Bezugshöhe (m above DHHN2016) */
  refHeightM?: Sourced<number | null>;
  buildingMode: Sourced<BuildingMode>;
  /** Baugrenzen/Baulinien as polygons of the buildable area (local metres); absent ⇒ whole site minus Abstandsflächen */
  buildableArea?: Sourced<XY[][]>;
  /** Bebauungstiefe from the street line (m) */
  buildingDepthM?: Sourced<number | null>;
  roofForm: Sourced<RoofForm>;
  roofPitchDeg?: Sourced<number | null>;
  /** top storey as Nicht-Vollgeschoss (Staffel) allowed */
  stackedTop: Sourced<boolean>;
  /** Abstandsflächen factor H (0.4 standard, 1.0 Großstadtregel by statute/Satzung) and minimum (m) */
  setbackFactor: Sourced<number>;
  setbackMinM: Sourced<number>;
  /** Abweichung beantragt: Abstandsflächen dürfen so viele Meter über die Straßenmitte hinaus reichen (§ 67 SächsBO, Art. 63 BayBO) */
  setbackDeviationM?: Sourced<number>;
  /** parking spaces per dwelling (fallback when no statute key matches) */
  parkingPerUnit: Sourced<number>;
  /** Stellplatzsatzung/Landesregel (id of the key table in site/parking.ts) – RFC 026 §7 */
  parkingStatute?: Sourced<string | null>;
  /** share of subsidised dwellings (§ 26 WoFG / BayWoFG), 0..1 */
  subsidizedShare?: Sourced<number>;
  /** reduction for public transport/mobility concept (0..1, capped by the statute) */
  transitReduction?: Sourced<number>;
  /** how required spaces are provided: automatic choice, surface, underground garage */
  parkingMode?: Sourced<ParkingMode>;
  /** minimum distance of buildings from street edges (Vorzone/faktische Bauflucht, m) – RFC 026 §7 */
  frontSetbackM?: Sourced<number>;
  /** green roof / minimum unsealed share (0..1) */
  greenShare?: Sourced<number | null>;
  playground: Sourced<boolean>;
  monument?: Sourced<boolean>;
  floodZone?: Sourced<boolean>;
  noiseLevelZone?: Sourced<string | null>;
  preservationStatute?: Sourced<boolean>;
  /** Bodenrichtwert €/m² */
  landValueEurM2?: Sourced<number | null>;
  /** free notes (Festsetzungen not modelled) */
  notes_de?: string[];
}

export type ParkingMode = 'auto' | 'ebenerdig' | 'tiefgarage';

/** Stellplatznachweis einer Masse (RFC 026 §7): Bedarf nach Satzung und geometrische Abbildung. */
export interface ParkingLayout {
  /** required spaces (car, bike, accessible) and how they were computed */
  required: { car: number; bike: number; accessible: number; statute_de: string; steps_de: string[] };
  /** chosen provision */
  mode: 'ebenerdig' | 'tiefgarage' | 'gemischt' | 'keine';
  provided: number;
  surface: { stalls: XY[][]; aisles: XY[][]; count: number; areaM2: number };
  garage: { ring: XY[]; levels: number; ramp: XY[]; count: number; areaM2: number } | null;
  /** sealed area counting for § 19 Abs. 4 BauNVO beyond the buildings (m²) */
  sealedExtraM2: number;
  /** Zufahrt: Abstand Rampe bzw. Fahrgasse zur nächsten Straßenkante (m) */
  access?: { distanceM: number; ok: boolean };
  /** Fahrradabstellplätze: Anzahl, Fläche (1,5 m² netto × 1,3 mit Gang), Lage */
  bikeRoom?: { count: number; areaM2: number; where_de: string };
  /** von Hand gewählt (Variante): Nachweisart bzw. verschobene Tiefgarage */
  manual?: { mode?: 'ebenerdig' | 'tiefgarage'; garageOffset?: XY };
  costEur: number;
  notes_de: string[];
}

/** § 34 BauGB: key figures of the surrounding buildings (derived from LoD2/OSM). */
export interface ContextFigures {
  radiusM: number;
  buildingCount: number;
  /** Rahmen (85 %-Wert) der Hauptgebäude */
  eavesFrameM: number | null;
  heightFrameM: number | null;
  storeysFrame: number | null;
  depthMedianM: number | null;
  /** built ground area / analysed parcel area in the radius (rough GRZ of the surroundings) */
  grzApprox: number | null;
  gfzApprox: number | null;
  closedFrontage: boolean;
  reasons_de: string[];
}

export type MassingTypology = 'riegel' | 'winkel' | 'u' | 'blockrand' | 'punkt' | 'zeilen' | 'kombi';

export interface MassingVolume {
  id: string;
  /** local metres, rectilinear (rotated frame allowed), CCW */
  footprint: XY[];
  /** rotation of the volume's main axis (deg, CCW from local x/east) */
  axisDeg: number;
  depthM: number;
  storeys: number;
  storeyHeightM: number;
  /** top storey as Staffel set back by this many metres on the given sides (0 = none) */
  stackedSetbackM: number;
}

/** Treppen-/Aufzugskern einer Masse (RFC 026 §8, W4): Lage im Volumen, über alle Geschosse gestapelt. */
export interface MassingCore {
  id: string;
  /** local metres, CCW */
  ring: XY[];
  kind: 'stair' | 'stair+lift';
  /** 'masse' = Schätzung aus dem Volumen, 'grundriss' = aus dem gewählten Regelgeschoss übernommen */
  source: 'masse' | 'grundriss';
}

export interface MassingBuilding {
  id: string;
  typology: MassingTypology;
  volumes: MassingVolume[];
  /** Kerne aus dem Volumen (RFC 026 §8) */
  cores?: MassingCore[];
  /** Erdgeschossnutzung (RFC 026 §8): Wohnen (Grundriss) oder Gewerbe/Nebenräume (ohne Grundriss) */
  groundUse?: 'wohnen' | 'gewerbe';
}

export interface MassingMetrics {
  siteAreaM2: number;
  footprintM2: number;
  bgfM2: number;
  grz: number;
  gfz: number;
  grzUse: number;
  gfzUse: number;
  storeysMax: number;
  heightMaxM: number;
  facadeM2: number;
  /** A/V-like compactness: facade m² per m² BGF */
  facadePerBgf: number;
  wfM2: number;
  units: number;
  unitMix: { type: UnitTypeKey; count: number }[];
  parking: number;
  /** €: land value × site area */
  landValueEur: number | null;
  /** € gross construction cost (KG 300+400, ANNAHME) */
  costEur: number;
  /** share of facades with ≥ 2 h sun on 17 Jan (simple ray test) */
  sunShare: number | null;
  setbackConflicts: number;
  /** spaces provided (surface + garage), RFC 026 §7 */
  parkingProvided?: number;
}

export interface MassingFinding {
  id: string;
  ruleId: string;
  ampel: Ampel;
  message_de: string;
  ref?: string;
  /** element (volume id) */
  elementIds: string[];
}

export interface MassingVariant {
  id: string;
  parentId?: string;
  label_de: string;
  /** 'auto' generated, 'edit' user-modified */
  origin: 'auto' | 'edit';
  buildings: MassingBuilding[];
  metrics: MassingMetrics;
  findings: MassingFinding[];
  /** setback areas (Abstandsflächen) per wall, local metres */
  setbacks: { volumeId: string; ring: XY[]; conflict: boolean }[];
  score: number;
  /** Bewertungsteile 0..1 mit Gewicht (Diagramme, „Warum?“) */
  scoreParts?: { key: string; label_de: string; value: number; weight: number }[];
  /** Stellplätze/Tiefgarage (RFC 026 §7) */
  parking?: ParkingLayout;
}

/** Placement of the generator's local mm frame in the site frame. */
export interface PlanFrame {
  /** local site metres of the plan origin (0,0) */
  origin: XY;
  /** rotation (deg CCW) from site x to plan x */
  rotDeg: number;
}

/** Input of stage 3 for one storey group of one building (RFC 026: GenInput + Herkunft). */
export interface StoreyProgram {
  id: string;
  /** Erdgeschoss, Regelgeschoss oder Staffelgeschoss (RFC 026 §8); absent = Regelgeschoss */
  kind?: 'eg' | 'regel' | 'staffel';
  label_de?: string;
  massingId: string;
  buildingId: string;
  volumeId: string;
  /** storey indices (0 = EG) that share this program */
  storeys: number[];
  frame: PlanFrame;
  input: GenInput;
  /** generated plans (variant ids from the last run) and the chosen one */
  variantIds?: string[];
  chosenVariantId?: string;
  /** unit colouring for 3D: per unit id its type and outline in plan mm */
  units?: { id: string; unitType: UnitTypeKey; outline: Vec2[] }[];
}

export const PROJECT_FILE_SCHEMA = 'bkgh-project/1' as const;

/** The project file (JSON): all stages, variant tree, sources. */
export interface ProjectFile {
  schema: typeof PROJECT_FILE_SCHEMA;
  name: string;
  createdAt: string;
  savedAt: string;
  appVersion: string;
  stage: StageId;
  site: SiteModel | null;
  law: PlanningLaw | null;
  contextFigures?: ContextFigures | null;
  massings: MassingVariant[];
  selectedMassingId: string | null;
  /** ids of massings pinned for the comparison view (2–4) */
  compareIds: string[];
  storeyPrograms: StoreyProgram[];
  /** direct entry from an outline (today's app state, stage 3 only) */
  direct?: { params: UiPersisted['params']; editor: EditorState } | null;
}
