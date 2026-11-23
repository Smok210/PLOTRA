/**
 * Golden floors G1–G6 (module-contracts §8, architektur-generator §10.3). Inputs come from the A1 builders
 * (makeGenInput); expectations are encoded here. Every fixture runs with state 'SN' and 'BY'.
 *
 * `GoldenFixture.expect` holds the model-level expectations; `extra` holds checks that the model type cannot express
 * (precheck findings, counts that differ between the Länder, plate analysis), evaluated in golden.test.ts.
 */
import type { GoldenExpectations, GoldenFixture, GoldenId, RuleId, StateId, Typology } from '@/model';
import { GOLDEN_IDS, makeGenInput } from '../fixtures/builders';

export const GOLDEN_STATES: readonly StateId[] = ['SN', 'BY'];

/**
 * Invariants of architektur-generator §10.2 – checked on every unit of every selected variant. 'shaftReach' (Bad/WC
 * ≤ 4 m, Spüle ≤ 6 m vom Schacht) is no longer one since 03.11.2026 (Nutzer: „Bäder können eigene Schächte haben … die
 * Regel blockiert viele Lösungen“): the reach is a cost, a wet room beyond it needs a shaft of its own (C-H8 warning).
 */
export const ALL_INVARIANTS: GoldenExpectations['invariants'] = [
  'GED0', 'noForbiddenEdge', 'noDurchgangszimmer', 'habitableOnFacade', 'windowRatio', 'escape35', 'noOverlap',
  'fullCoverage', 'grid125',
];

/** M3 gate: < 5 s wall clock on the reference runner (4 workers). */
const MAX_WALL_MS = 5000;

/**
 * Milestone of the golden run (module-contracts §9, architektur-generator §11). The fallback-share gate
 * (`maxSelectedFallbackShare`) is an **M4** gate ("Fallback ≤ 15 % auf G1–G5", needs ≥ 30 patterns); before M4 the
 * share is reported, not enforced. Select with GOLDEN_MILESTONE=M4.
 */
export type GoldenMilestone = 'M3' | 'M4';
export const GOLDEN_MILESTONE: GoldenMilestone = process.env.GOLDEN_MILESTONE === 'M4' ? 'M4' : 'M3';

/**
 * Known gaps of the current MVP: expectation keys that are reported as a warning instead of failing the run.
 * Every entry names its reason; BKG_STRICT_GOLDEN=1 enforces them anyway. Remove an entry as soon as it passes
 * (the test prints a hint when a known gap is no longer needed).
 */
export type GoldenGapKey = 'topTypology' | 'minMixPct' | 'middleUnitSouthMaxRooms' | 'doorBacked' | 'wetAtShaft' | 'minVariants' | 'typologiesPresent';
export interface GoldenGap {
  key: GoldenGapKey;
  reason_de: string;
}

export interface GoldenExtra {
  precheck?: {
    fatal?: RuleId[];
    warnings?: RuleId[];
    /** rule id that must appear in fatal, warnings or info */
    notes?: RuleId[];
    suggestedTypologies?: Typology[];
    liftRequired?: boolean;
  };
  /** typology of the rank-1 variant */
  topTypology?: Typology;
  /** typology every selected variant must have (single typology plates) */
  allTypology?: Typology;
  /** FloorMetrics.mixPct of the rank-1 variant (%) */
  minMixPct?: number;
  /** number of arms / joints found by the plate analysis */
  plate?: { arms?: number; joints?: number };
  /** all units reachable in the floor graph */
  floorGraphConnected?: boolean;
  /** core position at a facade side of the bar ('N' = plan north, all rank ≤ 3 variants) */
  coreAtNorthFacade?: boolean;
  /** memo hits > 0 (mirrored halves share the cacheKey) */
  cacheHits?: boolean;
  /** units per selected variant with exactly this number of cores, per state (G3) */
  coreCounts?: Partial<Record<StateId, { all?: number[]; some?: number }>>;
  /** FloorMetrics.barrierFreeUnitsRequired per state (G5) */
  barrierFreeRequired?: Partial<Record<StateId, number>>;
  /** minimum clear rescue window [width, height] mm per state (G5) – checked on isRescue windows */
  rescueWindowMin?: Partial<Record<StateId, [number, number]>>;
  /** minimum clear width of unit entrance doors (mm) */
  minEntranceDoorClear?: number;
  /** single-sided units must have ≤ this number of rooms (D-04) */
  maxRoomsSingleSided?: number;
  /** a 'single' slot unit facing south must exist with ≤ n rooms (G2 middle unit) */
  middleUnitSouthMaxRooms?: number;
  /** the stateDiff / extra checks need hard-failing candidates to be visible: run with exploration */
  stateDiffNeedsExploration?: boolean;
  /** review round 1: every interior door has room on both sides (400 mm samples) in the top-3 variants */
  doorBacked?: boolean;
  /** review round 1: in every unit with a shaft a Bad/WC shares a wall with it (top-3 variants) */
  wetAtShaft?: boolean;
  /** known gaps of the MVP (see GoldenGap) */
  knownGaps?: GoldenGap[];
}

export interface GoldenCase extends GoldenFixture {
  state: StateId;
  extra: GoldenExtra;
}

/**
 * G2 ranking: the 1-core Dreispänner (2/3/4 Zi, mix 99 %) is generated and passes all invariants, but on 30 m its end
 * units are ≈ 128 m² WoFlV and are realised by the zone search fallback (patterns do not fit the A4 contexts yet), so
 * the 2-core Zweispänner (4 × ≈ 75 m²) ranks first (S ≈ 0,74 vs. 0,61). Needs M4 patterns for Z3 end units.
 */
const G2_GAPS: GoldenGap[] = [
  { key: 'topTypology', reason_de: 'Rang 1 ist ein Doppel-Zweispänner; Dreispänner-Endwohnungen nur über Zonen-Suche (Musterlücke, M4)' },
  // minMixPct: STATE_GAPS (SN seit 03.11.2026 wieder offen: Fluchten vor Mix)
  { key: 'middleUnitSouthMaxRooms', reason_de: 'folgt aus Rang 1: Doppel-Zweispänner hat keine einseitige Mittelwohnung' },
];

function expectations(id: GoldenId): { expect: GoldenExpectations; extra: GoldenExtra; title_de: string } {
  const base: GoldenExpectations = {
    precheckOk: true,
    minVariants: 3,
    typologiesPresent: [],
    noStatuteHardFail: true,
    invariants: ALL_INVARIANTS,
    maxSelectedFallbackShare: 0.15,
    maxWallMs: MAX_WALL_MS,
  };
  switch (id) {
    case 'G1-Z2-25x13':
      return {
        title_de: 'Zweispänner 25 × 13 m, Nordfassade laut',
        expect: { ...base, typologiesPresent: ['Zweispaenner', 'Dreispaenner'] },
        extra: {
          precheck: { warnings: ['FOE-FLAECHE'], suggestedTypologies: ['Dreispaenner'], liftRequired: false },
          coreAtNorthFacade: true,
          cacheHits: true,
        },
      };
    case 'G2-Z3-30x12.5':
      return {
        title_de: 'Dreispänner 30 × 12,5 m',
        expect: { ...base, typologiesPresent: ['Dreispaenner'], forbiddenFindings: [{ ruleId: 'D-04', status: 'fail' }] },
        extra: {
          topTypology: 'Dreispaenner',
          minMixPct: 80,
          maxRoomsSingleSided: 2,
          middleUnitSouthMaxRooms: 2,
          knownGaps: G2_GAPS,
        },
      };
    case 'G3-LG-40x11':
      return {
        title_de: 'Laubengang 40 × 11 m, Galerie Nord',
        expect: {
          ...base,
          typologiesPresent: ['Laubengang'],
          // RFC 008: the 15-m limit of § 36 Abs. 3 S. 5 SächsBO applies only towards a Sicherheitstreppenraum, which the
          // generator does not plan ⇒ the former stateDiff (SN fail / BY pass for the 1-core skeleton) is void; both
          // states pass LBO-LAUBENGANG-STICH and may use 1 core (escape route ≤ 35 m still bounds the core count)
          requiredFindings: [{ ruleId: 'C-H7', status: 'pass' }, { ruleId: 'LBO-RETTUNGSWEG-35', status: 'pass' }, { ruleId: 'LBO-LAUBENGANG-STICH', status: 'pass' }],
          stateDiff: [],
        },
        extra: { allTypology: 'Laubengang', coreCounts: { SN: { some: 1 }, BY: { some: 1 } }, stateDiffNeedsExploration: true },
      };
    case 'G4-L-30x32.5':
      return {
        title_de: 'L-Form 30 × 32,5 m',
        expect: { ...base, maxSelectedFallbackShare: 0.25 },
        extra: { plate: { arms: 2, joints: 1 }, floorGraphConnected: true },
      };
    case 'G5-PH-22x22':
      return {
        title_de: 'Punkthaus 22 × 22 m, 6 Geschosse',
        expect: {
          ...base,
          typologiesPresent: ['Punkthaus'],
          stateDiff: [{ ruleId: 'LBO-PODEST-VOR-TUER', SN: { status: 'pass', severity: 'hard' }, BY: { status: 'pass', severity: 'warning' } }],
        },
        extra: {
          precheck: { liftRequired: true },
          allTypology: 'Punkthaus',
          barrierFreeRequired: { SN: 4, BY: 8 },
          rescueWindowMin: { SN: [900, 1200], BY: [600, 1000] },
          minEntranceDoorClear: 900,
        },
      };
    case 'G6-IMPOSSIBLE':
      return {
        title_de: 'Unlösbar: 25 × 19 m, 10 Geschosse, nur 5-Zimmer-Wohnungen, Hochhaus mit Weg A (Kern noch nicht gebaut)',
        expect: { ...base, precheckOk: false, minVariants: 0, invariants: [], maxSelectedFallbackShare: 0 },
        extra: { precheck: { fatal: ['LBO-HOCHHAUS'], notes: ['A-14'] } },
      };
  }
}

/** One golden case (fixture × state). */
/**
 * Review round 1 invariants doorBacked / wetAtShaft (golden.test.ts, top-3 variants). doorBacked is enforced
 * (gen/detail doors.ts places leaves only where both rooms are ≥ 0,90 m deep). wetAtShaft: since 03.11.2026 a unit
 * with its Bad/WC off the shafts is allowed (Nutzer: Schächte schwächer gewichten) – it must be listed as deviation
 * ZIEL-SCHACHT of its variant.
 */
const REVIEW_R1_GAPS: Partial<Record<GoldenId, GoldenGapKey[]>> = {};
const R1_REASON: Record<string, string> = {};

/**
 * Phase B (integration round 1): since B2-ASPECT above maxAspectHard is design-hard (G = 0) and the room caps come
 * from the SD v3 priors, the zone search finds a complete floor for only one G3 partition in BY and for no G4
 * partition in BY (smaller WFB slots; dominant rejections: bath beyond the 4-m shaft reach, Diele/bath clear width,
 * proportion). Before Phase B: 4 / 5 variants with 12-m² baths and Schlauch rooms. Open for AP-5/A3.
 */
const STATE_GAPS: Partial<Record<`${GoldenId}|${StateId}`, GoldenGap[]>> = {
  // wetAtShaft gaps (G2-BY, G4-BY, G5-BY) dropped 03.11.2026: the bath off the shaft is a listed deviation (ZIEL-SCHACHT)
  // 'G1-Z2-25x13|SN' wetAtShaft: closed in the integration of Phase D B/C (Phase-D 4-Zi patterns in the default library)
  // 'G2-Z3-30x12.5|BY' wetAtShaft: met since 02.11.2026
  // Nutzerentscheidung 03.11.2026 „Fluchten vor Mix“: Abschlag EV-FLUCHT hebt den Doppel-Zweispänner auf Rang 1.
  'G2-Z3-30x12.5|SN': [
    { key: 'minMixPct', reason_de: 'Fluchten vor Mix (Nutzer 03.11.2026): Rang 1 Doppel-Zweispänner mit durchlaufenden Wandfluchten ⇒ Mix 67 %' },
    { key: 'typologiesPresent', reason_de: 'harte Höchstfläche 05.11.2026 nach dem Merge mit wip/erschliessung-g1: kein Dreispänner mehr unter den Varianten (Enden über den Höchstflächen); Nutzer „Als Lücken nach main“' },
  ],
  'G2-Z3-30x12.5|BY': [
    { key: 'minMixPct', reason_de: 'folgt aus Rang 1 (Doppel-Zweispänner 2/2/3/3 ⇒ Mix 67 %); Dreispänner 3/2/4 mit 99 % liegt dahinter' },
    { key: 'typologiesPresent', reason_de: 'harte Höchstfläche 05.11.2026: Dreispänner-Endwohnungen (4 Zi, Z2-4Zi-ENDE-a/b) überschreiten die Höchstflächen in den 30-m-Slots' },
    { key: 'wetAtShaft', reason_de: 'harte Höchstfläche 05.11.2026: Nachrang-Varianten der Zonen-Suche mit Bad abseits des Schachts (unter Last beobachtet, Gesamtsuite)' },
  ],
  'G4-L-30x32.5|BY': [{ key: 'wetAtShaft', reason_de: 'Nassräume in der gelockerten Zonen-Suche (übergroße Plätze) teils nicht am Schacht (nur Kosten)' }],
  // NUTZER 05.11.2026 harte Höchstfläche (Aufenthaltsräume Spanne + 15 %, Nebenräume + 50 %): die übergroßen Wohnungen,
  // die bisher die vorderen Ränge füllten, sind unzulässig; nachrückende Varianten (Zonen-Suche, Z3-2Zi-MITTE-a-LO auf
  // 3 + 2 + 3) haben teils Bäder abseits des Paar-/Kernschachts (nur Kosten EV-17/C-H8, Wet-led-Plan deckt den
  // Abstand nicht). Handmuster Z2-4Zi/5Zi sind für die kleineren Slots zu groß ⇒ Typologien fehlen. Offen: Rückfall der
  // Teilung auf mehr Wohnungen / anderen Typ, Neuentwurf der Muster-Größen (Stand in CLAUDE.md).
  'G1-Z2-25x13|SN': [{ key: 'wetAtShaft', reason_de: 'harte Höchstfläche 05.11.2026: Nachrang-Varianten (3 + 2 + 3) mit Bad abseits des Schachts' }],
  'G1-Z2-25x13|BY': [{ key: 'typologiesPresent', reason_de: 'harte Höchstfläche 05.11.2026: Zweispänner 5 + 5 Zi (123 m²) nur in SN; in BY (barrierefrei) fehlt ein 5-Zi-Muster innerhalb der Höchstflächen' }],
  'G3-LG-40x11|BY': [{ key: 'wetAtShaft', reason_de: 'harte Höchstfläche 05.11.2026: Nachrang-Varianten der Zonen-Suche mit Bad abseits des Schachts' }],
  'G4-L-30x32.5|SN': [{ key: 'wetAtShaft', reason_de: 'harte Höchstfläche 05.11.2026: Nachrang-Varianten der Zonen-Suche mit Bad abseits des Schachts' }],
  // Phase C Fixer 2: G5 hat nur 5 Varianten, davon 2 ohne Wohnung mit Bad abseits des gemeinsamen Kernschachts; Rang 3
  // ist daher immer eine Variante mit totem Schacht (Auswahl reiht sie jetzt nach hinten: score/select wetOffShaftUnits).
  // Jede der Änderungen HWR-Deckel 7 m², Küchenmalus „auto“ und Entwurfs-Flags kippt den bisher knapp sauberen Rang 3
  // (gemessen, einzeln geschaltet). Warum die Zonen-Suche dort Bäder abseits des gemeinsamen Schachts liefert, ist offen.
  // 'G5-PH-22x22|SN' wetAtShaft: met since Phase E Integrator round 1
  // 'G5-PH-22x22|BY' wetAtShaft: met since 02.11.2026 (Tageslichtbad mit eigenem Schacht, Zonen-Suche neben der 2-Zi-Mitte)
  // 'G3-LG-40x11|BY' minVariants: closed in integration round 2 (5 variants; access-end and wet-led shaft plans)
  // 'G4-L-30x32.5|BY' minVariants: closed in Fixer round 2 (4 variants). The cause was not B2-ASPECT/prior caps but the
  // storage option: with it on, zoneDerive searched only instances with a storage room (now a fallback without one,
  // STORAGE_FALLBACK) – plus a window 0,03 m² short of LBO-FENSTER (gen/detail lowers the sill).
};

export function goldenCase(id: GoldenId, state: StateId = 'SN'): GoldenCase {
  const e = expectations(id);
  const gaps = [...(REVIEW_R1_GAPS[id] ?? []).map((key): GoldenGap => ({ key, reason_de: R1_REASON[key] ?? key })), ...(STATE_GAPS[`${id}|${state}`] ?? [])];
  const extra: GoldenExtra = { ...e.extra, doorBacked: true, wetAtShaft: true, knownGaps: [...(e.extra.knownGaps ?? []), ...gaps] };
  return { id, title_de: e.title_de, state, input: makeGenInput(id, state), expect: e.expect, extra };
}

/** The six golden fixtures (state SN), as GoldenFixture. */
export const GOLDEN_FIXTURES: readonly GoldenFixture[] = GOLDEN_IDS.map((id) => {
  const { state: _s, extra: _e, ...f } = goldenCase(id, 'SN');
  void _s;
  void _e;
  return f;
});

/** All 12 cases: G1–G6 × SN/BY. */
export function goldenMatrix(): GoldenCase[] {
  return GOLDEN_IDS.flatMap((id) => GOLDEN_STATES.map((s) => goldenCase(id, s)));
}

/** Key of a case in hashes.json. */
export const hashKey = (c: Pick<GoldenCase, 'id' | 'state'>): string => `${c.id}|${c.state}`;
