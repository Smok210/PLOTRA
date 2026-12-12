/**
 * Typology catalogue.
 * The floor-plan variants are generated deterministically as unit-mix multisets per family.
 */
import { DEFAULT_BLOCK_PLAN_CONFIG, PLAN } from './defaults.js';
import { sharedCoreDepth, sharedGalleryDepth } from './coreDepth.js';
import { polylineLength } from './geometry.js';
import { FEASIBILITY_ATLAS, type AtlasKind } from './feasibilityAtlas.js';
import type {
  BlockPlanConfig,
  BlockPlanTypologiesRequest,
  BlockPlanTypologiesResult,
  TargetUnitDistribution,
  TypologyOption,
  UnitTypeCount,
} from './types.js';

/** Standard-Geschosshöhe (m; Nutzer 13.11.2026: 3,0 m) */
export const DEFAULT_FLOOR_HEIGHT = 3;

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
 * blocks (the Generic fallback below 11 m) are treated as single-loaded.
 */
export const THROUGH_MIN_DEPTH = 11;
export function loadedForWidth(width: number): Loaded {
  return width >= THROUGH_MIN_DEPTH - 1e-6 ? 'double' : 'single';
}

/**
 * Can a floor plan for `unitType` be derived in a field of the given facade width / depth?
 * Facade width is the hard gate; the area check (nominal lower bound) is a loose backstop.
 */
/**
 * Fassadenbreiten-Spanne (m), in der der Grundrissgenerator für diesen Typ und diese Feldart einen Grundriss ableitet
 * (gemessen, feasibilityAtlas.ts). Zeile mit der nächstgelegenen Tiefe; null = in keiner Breite ableitbar,
 * undefined = für diese Feldart/diesen Typ liegt keine Messung vor.
 */
export function atlasRange(kind: AtlasKind, unitType: UnitType, depthM: number): [number, number] | null | undefined {
  const rows = FEASIBILITY_ATLAS[kind]?.[unitType];
  if (!rows || !rows.length) return undefined;
  let best = rows[0];
  for (const r of rows) if (Math.abs(r.depth - depthM) < Math.abs(best.depth - depthM) - 1e-9) best = r;
  return best.range;
}

export function fieldFeasible(unitType: UnitType, facadeWidthM: number, depthM: number, loaded: Loaded, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): boolean {
  if (facadeWidthM < MIN_FACADE[loaded][unitType] - 1e-6) return false;
  const usableDepth = Math.max(0, depthM - 2 * cfg.outerWallThickness);
  if (facadeWidthM * usableDepth < UNIT_SIZES[unitType].min - 1e-6) return false;
  // Hinweis (Dok. 41, 12.11.2026): die gemessene Spanne des Grundrissgenerators (atlasRange) ist hier bewusst NICHT
  // verdrahtet. Der Vergleichslauf zeigte keinen Gewinn, solange fieldFacades die Felder nur schätzt; die Prüfung
  // gehört an die echten Felder der Teilung (Kernrechteck, Bandwohnung vor dem Kern).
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
  /**
   * Laubengang (14.11.2026): Wohnungen nebeneinander an einer Galerie an der Kernfassade, je Abschnitt ein Laubengangkern
   * mit Aufzug – nur, wenn der Laubengang gewählt ist oder die Tiefe ihn nahelegt (siehe laubengangFor)
   */
  laubengang?: boolean;
  /**
   * Mittelgang (Dok. 63, 20.11.2026): Giebelspänner des Grundrissgenerators (RFC 022) je Abschnitt – Kern an einer Längsfassade,
   * zwei Wohnungen neben dem Kern, Flur 1,50 m in der Tiefenmitte, gegenüber je eine Wohnung an den Abschnittsenden und dazwischen
   * einseitige Wohnungen; nur wenn der Mittelgang gewählt ist (mittelgangFor)
   */
  mittelgang?: boolean;
  /** Dok. 81 §18: Laubengang-Abschnitt mit Weg C (zwei Treppenräume, Hochhaus bis 30 m) – nur, wenn die Abschnittsbildung ihn verlangt */
  hochhausC?: boolean;
  /**
   * Eckkern mit Laubengängen (Nutzer 29.11.2026: „Spänner-Treppenhaus in der Innenecke, von dem zwei Laubengänge von der Innenseite
   * abgehen“): ein Winkel als EIN Eckabschnitt, Kern in der Innenecke, Galerien an beiden Innenseiten, keine Kerne in den Armen. Nur auf
   * Wunsch (Gebäude-Umriss `eckkern`), nie von der automatischen Wahl.
   */
  eckkern?: boolean;
  /** Small preference penalty (0 = most common family). */
  prior: number;
}

const S: UnitType = 'Studio';
const B1: UnitType = '1-bed';
const B2: UnitType = '2-bed';
const B3: UnitType = '3-bed';
const B4: UnitType = '4-bed';

/** Untergrenze 11 m = THROUGH_MIN_DEPTH (durchgesteckte Wohnungen); Atlas hat Messungen ab 11,25 m */
const MID: [number, number] = [THROUGH_MIN_DEPTH, 14.5];
/** Gebäudetiefe des Laubengangs einschließlich Galerie (m) */
export const LG_W: [number, number] = [9.5, 12];
/** Tiefen der Laubengang-Ecke: unter 11 m (ab 11 m Spänner-Eckmodul, Regel LG-2) */
export const LG_CORNER_W: [number, number] = [9.5, THROUGH_MIN_DEPTH - 0.01];
const DEEP: [number, number] = [14.5, 17];
/** Gebäudetiefe des Mittelgangs: Nordband ≥ 6 m ab Wandachse + Flur 1,50 m + Südband ≥ 6 m (Generator MG_*), Außenwände */
export const MG_W: [number, number] = [15, 18.5];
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
  { id: 'AO2_a', spans: 2, units: [B2, B3], variantCount: 28, ranges: [{ w: [THROUGH_MIN_DEPTH, 18.5], L: [12, 17.5] }], prior: 0.01 },
  // Kurzer Zweispänner (abgespaltener Restabschnitt 12–13 m, Längskern): zwei Wohnungen von je ~50–60 m² – zwei 2-/3-Zimmer-
  // Wohnungen (AO2_a) fänden hier keine planbaren Felder (Kopffeld 4,5 m breit); Typ je Feld nach Fläche (Regel B)
  { id: 'AO2_k', spans: 2, units: [S, B1, B2], variantCount: 6, ranges: [{ w: [THROUGH_MIN_DEPTH, 18.5], L: [12, 13] }], prior: 0.01 },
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
  // Laubengang (14.11.2026): Tiefe 9,5–12 m einschließlich Galerie, 1–3 Zi (der Generator plant am Laubengang keine
  // 4-Zi-Wohnungen in der Standardtiefe); Längen nach Wohnungszahl, ein Kern je Abschnitt (Abschnitt ≤ 40 m: Rettungsweg)
  // (LG2 ab 14 m: kurze Riegel und Reststücke zwischen Ecken bekommen eine Teilung mit Galerie statt der freien Suche ohne Galerie in
  // 3D – der Generator plante sie frei ohnehin als Laubengang mit zwei Wohnungen, Prüfung 15.11.2026)
  { id: 'LG2_a', spans: 2, units: [S, B1, B2], variantCount: 6, ranges: [{ w: LG_W, L: [14, 22] }], laubengang: true, prior: 0.01 },
  { id: 'LG3_a', spans: 3, units: [S, B1, B2], variantCount: 10, ranges: [{ w: LG_W, L: [19, 28] }], laubengang: true, prior: 0 },
  { id: 'LG4_a', spans: 4, units: [S, B1, B2], variantCount: 15, ranges: [{ w: LG_W, L: [22, 34] }], laubengang: true, prior: 0 },
  { id: 'LG5_a', spans: 5, units: [S, B1, B2], variantCount: 21, ranges: [{ w: LG_W, L: [28, 40] }], laubengang: true, prior: 0 },
  { id: 'LG6_a', spans: 6, units: [S, B1, B2], variantCount: 28, ranges: [{ w: LG_W, L: [33, 40] }], laubengang: true, prior: 0.01 },
  // Dok. 81 §18: Weg C am Laubengang (Hochhaus bis 30 m, Sachsen/Bayern) – zwei Treppenräume an der Galerie, ein Kern mit Aufzügen
  { id: 'LGC6_a', spans: 6, units: [S, B1, B2], variantCount: 28, ranges: [{ w: LG_W, L: [40, 44] }], laubengang: true, hochhausC: true, prior: 0 },
  { id: 'LGC7_a', spans: 7, units: [S, B1, B2], variantCount: 36, ranges: [{ w: LG_W, L: [42, 44] }], laubengang: true, hochhausC: true, prior: 0 },
  // Dok. 81 §24: 45–69 m mit drei Kernen (K3-GT, K1-G, K3-GT), rund 16,4 m Kernbreite an der Galerie; Längen je Wohnungszahl für 4,6–6,2 m
  // Galeriebreite je Wohnung (breitere Wohnungen überschreiten 50 m zum Feuerwehraufzug, schmalere planen nicht; Messung 27.11.2026)
  // nur 1 und 2 Zi: ein 3-Zi-Feld in der Galeriemitte (rund 8 m) plant der Generator nicht (Messung 27.11.2026, 46–54 m)
  { id: 'LGC5_b', spans: 5, units: [S, B1], variantCount: 6, ranges: [{ w: LG_W, L: [45, 47] }], laubengang: true, hochhausC: true, prior: 0.01 },
  { id: 'LGC6_b', spans: 6, units: [S, B1], variantCount: 7, ranges: [{ w: LG_W, L: [45, 53] }], laubengang: true, hochhausC: true, prior: 0 },
  { id: 'LGC7_b', spans: 7, units: [S, B1], variantCount: 8, ranges: [{ w: LG_W, L: [48, 59] }], laubengang: true, hochhausC: true, prior: 0 },
  { id: 'LGC8_b', spans: 8, units: [S, B1], variantCount: 9, ranges: [{ w: LG_W, L: [53, 66] }], laubengang: true, hochhausC: true, prior: 0 },
  { id: 'LGC9_b', spans: 9, units: [S, B1], variantCount: 10, ranges: [{ w: LG_W, L: [58, 69] }], laubengang: true, hochhausC: true, prior: 0 },
  { id: 'LGC10_b', spans: 10, units: [S, B1], variantCount: 11, ranges: [{ w: LG_W, L: [62, 69] }], laubengang: true, hochhausC: true, prior: 0.01 },
  // Laubengang-Eckabschnitt (Regel LG-2, 15.11.2026) unter 11 m Tiefe – nur noch an schiefen und zur Straße drehenden Ecken
  // (rechtwinklige Ecken sind ein Stoß zweier gerader Abschnitte, segmentation.ts): der erste Arm läuft bis an die
  // Außenecke (Eckwohnung mit zwei Straßenfassaden), der zweite stößt an; je Arm eine Galerie an der Hofseite (um die Innenecke)
  // und ein Laubengangkern; Wohnungen je Arm nach der Abschnittslänge (planBlock teilt die Wohnungsfolge auf die Arme). Längen: Eckschenkel
  // 2 × 20 m (segmentation.ts LG_CORNER_LEG) plus Reststücke unter 14 m
  { id: 'LG4_corner', spans: 4, units: [S, B1, B2], variantCount: 15, ranges: [{ w: LG_CORNER_W, L: [36, 46] }], corner: true, laubengang: true, prior: 0.01 },
  { id: 'LG5_corner', spans: 5, units: [S, B1, B2], variantCount: 21, ranges: [{ w: LG_CORNER_W, L: [40, 52] }], corner: true, laubengang: true, prior: 0 },
  { id: 'LG6_corner', spans: 6, units: [S, B1, B2], variantCount: 28, ranges: [{ w: LG_CORNER_W, L: [46, 56] }], corner: true, laubengang: true, prior: 0.01 },
  // Mittelgang (Dok. 63): Giebelspänner je Abschnitt mit 2 + 2 + m Wohnungen (m einseitige Wohnungen am Flur, m ≥ 2: der Flur
  // reicht je Seite ≥ 2 m über den Kern hinaus, Generator giebelSteps/gEnds); Länge nach der Zahl der Felder am Flur
  // (Messreihe 20.11.2026: unter 21 m passen Kern und Flurenden nicht, über 28 m werden die beiden Nordwohnungen 4-Zi-Felder von 12–15 m
  // Länge ohne Grundriss; Tiefe 15–18,5 m)
  { id: 'MG6_a', spans: 6, units: [S, B1, B2, B3], variantCount: 24, ranges: [{ w: MG_W, L: [23, 26] }], mittelgang: true, prior: 0 },
  { id: 'MG7_a', spans: 7, units: [S, B1, B2, B3], variantCount: 24, ranges: [{ w: MG_W, L: [24, 28] }], mittelgang: true, prior: 0.005 },
  // Dok. 78 G3: Mittelgang im Hochhaus (Hochhauskern 9,40 m, generate.ts MG_BLOCK_HH 26–34 m) – längere Abschnitte, ein Feld mehr am Flur
  { id: 'MG8_a', spans: 8, units: [S, B1, B2, B3], variantCount: 24, ranges: [{ w: MG_W, L: [28, 34] }], mittelgang: true, prior: 0.01 },
  // Dok. 81 Phase G: Mittelgang im Hochhaus mit Weg C (zwei Treppenräume, generate.ts MG_BLOCK_HH_C 38–56 m) – die Typen je Feld setzt
  // planBlock nach Fläche (layoutMittelgangC)
  { id: 'MG12_a', spans: 12, units: [S, B1, B2, B3], variantCount: 24, ranges: [{ w: MG_W, L: [34, 56] }], mittelgang: true, prior: 0.01 },
  // Eckkern mit Laubengängen (Nutzer 29.11.2026): Winkel mit zwei Schenkeln bis je rund 33 m (Rettungsweg 35 m vom Galerieende zum
  // Eckkern), Tiefe wie der Laubengang; Wohnungen nach der Gesamtlänge der Mittellinie (Eckwohnung im Gelenk eingeschlossen)
  ...[4, 5, 6, 7, 8, 9].map((n): Family => ({ id: `LGE${n}_corner`, spans: n, units: [S, B1, B2], variantCount: 24, ranges: [{ w: LG_W, L: [4 + 6.5 * n, 10 + 8.5 * n] }], corner: true, laubengang: true, eckkern: true, prior: 0 })),
  // corner modules (22.7 m legs)
  { id: 'AF3_c_corner', spans: 3, units: [S, B1, B2, B3], variantCount: 3, ranges: [{ w: [THROUGH_MIN_DEPTH, 16], L: [18, 40] }], corner: true, prior: 0 },
  { id: 'AF3_cm_corner', spans: 3, units: [S, B1, B2, B3], variantCount: 3, ranges: [{ w: [THROUGH_MIN_DEPTH, 16], L: [18, 40] }], corner: true, prior: 0 },
];

export interface Variant {
  typologyId: string;
  variantId: string;
  units: UnitType[];
}

const familyById = new Map(FAMILIES.map((f) => [f.id, f]));
export const getFamily = (id: string): Family | undefined => familyOf(id);

// ---------------------------------------------------------------------------
// Erschließungsvarianten des Büros (Nutzer 29.11.2026: „Lass den Assistenten neue Grundrisstypologien entwickeln können – auch
// Erschließungstypen“). Die Geometrie von Kern, Galerie und Mittelgang bleibt die der Engine (Spänner, Laubengang, Mittelgang); neu
// sind Familien mit eigener Wohnungszahl je Abschnitt, eigenen Wohnungstypen und eigenem Tiefen- und Längenbereich. Die Kennung
// beschreibt die Familie vollständig – ein Gebäude mit einer solchen Familie bleibt überall lesbar (App, Server, Statistik) ohne
// Register; nur die Auswahl beim Generieren braucht die Liste (BlockPlanConfig.customFamilies).
//   KX-<Art><Wohnungen>-<Typen>-<Tiefe von>-<Tiefe bis>-<Länge von>-<Länge bis>[-v<Vorrang>]
//   Art SP (Spänner) | LG (Laubengang) | MG (Mittelgang); Typen aus S (Studio) 1 2 3 4 (1-bed … 4-bed); Maße in cm; Vorrang 0–50
//   (Abzug in Tausendsteln auf die Wahl der Familie: > 0 vor den eingebauten Familien gleicher Eignung)
// ---------------------------------------------------------------------------

export const CUSTOM_FAMILY_PREFIX = 'KX-';
export type CustomFamilyKind = 'SP' | 'LG' | 'MG';
/** zulässige Bereiche je Art: Tiefe und Länge wie die eingebauten Familien (Rettungsweg, Messungen), Wohnungen je Abschnitt */
export const CUSTOM_FAMILY_LIMITS: Record<CustomFamilyKind, { w: [number, number]; L: [number, number]; spans: [number, number] }> = {
  SP: { w: [THROUGH_MIN_DEPTH, 18.5], L: [12, 34], spans: [2, 8] },
  LG: { w: LG_W, L: [14, 40], spans: [2, 8] },
  MG: { w: MG_W, L: [23, 34], spans: [6, 8] },
};
const UNIT_CODE: Record<string, UnitType> = { S: 'Studio', '1': '1-bed', '2': '2-bed', '3': '3-bed', '4': '4-bed' };
const CODE_OF: Record<UnitType, string> = { Studio: 'S', '1-bed': '1', '2-bed': '2', '3-bed': '3', '4-bed': '4' };
const CUSTOM_RE = /^KX-(SP|LG|MG)(\d{1,2})-([S1234]{1,5})-(\d{3,4})-(\d{3,4})-(\d{3,4})-(\d{3,4})(?:-v(\d{1,2}))?$/;

export interface CustomFamilySpec {
  kind: CustomFamilyKind;
  /** Wohnungen je Abschnitt (je Geschoss) */
  spans: number;
  units: UnitType[];
  /** Gebäudetiefe (m) */
  width: [number, number];
  /** Abschnittslänge (m) */
  length: [number, number];
  /** Vorrang 0–50 vor eingebauten Familien gleicher Eignung */
  priority?: number;
}

/** Fehler einer Angabe (leer = gültig) */
export function customFamilyErrors(s: CustomFamilySpec): string[] {
  const e: string[] = [];
  const lim = CUSTOM_FAMILY_LIMITS[s.kind];
  if (!lim) return [`Art ${String(s.kind)} unbekannt (SP, LG, MG)`];
  if (!Number.isInteger(s.spans) || s.spans < lim.spans[0] || s.spans > lim.spans[1]) e.push(`Wohnungen je Abschnitt ${s.spans}: erlaubt ${lim.spans[0]}–${lim.spans[1]}`);
  if (!s.units.length || s.units.some((u) => !CODE_OF[u])) e.push('Wohnungstypen: mindestens einer aus Studio, 1-bed, 2-bed, 3-bed, 4-bed');
  const inside = (r: [number, number], l: [number, number]) => r[0] >= l[0] - 1e-6 && r[1] <= l[1] + 1e-6 && r[0] <= r[1];
  if (!inside(s.width, lim.w)) e.push(`Tiefe ${s.width[0]}–${s.width[1]} m: erlaubt ${lim.w[0]}–${lim.w[1]} m`);
  if (!inside(s.length, lim.L)) e.push(`Länge ${s.length[0]}–${s.length[1]} m: erlaubt ${lim.L[0]}–${lim.L[1]} m${s.kind === 'LG' ? ' (ein Kern je Abschnitt, Rettungsweg)' : ''}`);
  if (s.priority !== undefined && (!Number.isInteger(s.priority) || s.priority < 0 || s.priority > 50)) e.push('Vorrang: ganze Zahl 0–50');
  return e;
}

/** Kennung einer Erschließungsvariante (Maße auf 5 cm gerundet, Typen sortiert) */
export function customFamilyId(s: CustomFamilySpec): string {
  const cm = (m: number) => String(Math.round((m * 100) / 5) * 5).padStart(3, '0');
  const codes = [...new Set(s.units.map((u) => CODE_OF[u]))].sort((a, b) => 'S1234'.indexOf(a) - 'S1234'.indexOf(b)).join('');
  return `${CUSTOM_FAMILY_PREFIX}${s.kind}${s.spans}-${codes}-${cm(s.width[0])}-${cm(s.width[1])}-${cm(s.length[0])}-${cm(s.length[1])}${s.priority ? `-v${s.priority}` : ''}`;
}

/** Angabe aus der Kennung (null = keine gültige Erschließungsvariante) */
export function parseCustomFamilyId(id: string): CustomFamilySpec | null {
  const m = CUSTOM_RE.exec(id);
  if (!m) return null;
  const s: CustomFamilySpec = {
    kind: m[1] as CustomFamilyKind,
    spans: Number(m[2]),
    units: [...new Set(m[3]!.split(''))].map((c) => UNIT_CODE[c]!),
    width: [Number(m[4]) / 100, Number(m[5]) / 100],
    length: [Number(m[6]) / 100, Number(m[7]) / 100],
    ...(m[8] ? { priority: Number(m[8]) } : {}),
  };
  return customFamilyErrors(s).length ? null : s;
}

const customCache = new Map<string, Family | null>();
function customFamily(id: string): Family | null {
  if (!id.startsWith(CUSTOM_FAMILY_PREFIX)) return null;
  if (customCache.has(id)) return customCache.get(id)!;
  const s = parseCustomFamilyId(id);
  const variants = s ? Math.min(40, multisets(s.units, s.spans).length) : 0;
  const f: Family | null = s
    ? {
        id,
        spans: s.spans,
        units: s.units,
        variantCount: Math.max(1, variants),
        ranges: [{ w: s.width, L: s.length }],
        ...(s.kind === 'LG' ? { laubengang: true } : {}),
        ...(s.kind === 'MG' ? { mittelgang: true } : {}),
        prior: -(s.priority ?? 0) / 1000,
      }
    : null;
  customCache.set(id, f);
  return f;
}

/** Familie zu einer Kennung: eingebaut oder Erschließungsvariante des Büros */
export function familyOf(id: string): Family | undefined {
  return familyById.get(id) ?? customFamily(id) ?? undefined;
}

/** Erschließungsvarianten aus den Einstellungen (ungültige Kennungen fallen weg) */
export function customFamiliesOf(cfg: Pick<BlockPlanConfig, 'customFamilies'> | undefined): Family[] {
  return (cfg?.customFamilies ?? []).map(customFamily).filter((f): f is Family => !!f);
}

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
  const fam = familyOf(typologyId);
  if (!fam) {
    list = [{ typologyId, variantId: '1', units: [] }];
  } else {
    const r = fam.ranges[0];
    const midL = (r.L[0] + r.L[1]) / 2;
    // Variantenreihenfolge unabhängig von der erweiterten Untergrenze (11 m): Mitte wie bei Untergrenze 12 m
    const midW = Math.min(16, (Math.max(12, r.w[0]) + r.w[1]) / 2);
    const avail = fam.laubengang
      ? estimateFloorNia(midL, (r.w[0] + r.w[1]) / 2, DEFAULT_BLOCK_PLAN_CONFIG, fam.spans, !fam.corner, !fam.corner, !!fam.corner, true)
      : estimateFloorNia(midL, midW, DEFAULT_BLOCK_PLAN_CONFIG, fam.spans, true, true, !!fam.corner);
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
    if (fam.corner && !fam.laubengang) {
      // Eckmodule mit vier Wohnungen am Eckkern (Nutzer 12.11.2026: übergroße Eckwohnungen durch mehr Wohnungen je Kern auflösen)
      const base = nominalSum(list[0].units);
      for (const k of [4, 5]) {
        const more = multisets(fam.units, k)
          .filter((m) => nominalSum(m) >= 0.9 * base && nominalSum(m) <= 1.15 * base)
          .sort((a, b) => {
            const da = Math.abs(nominalSum(a) - avail);
            const db = Math.abs(nominalSum(b) - avail);
            return da - db || a.join().localeCompare(b.join());
          })
          .slice(0, 12);
        more.forEach((set) => list.push({ typologyId, variantId: String(list.length + 1), units: arrangeUnits(set) }));
      }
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
  corner = false,
  laubengang = false,
): number {
  const t = cfg.outerWallThickness;
  const innerL = length - (startGable ? t : cfg.coreSeparatingWallThickness / 2) - (endGable ? t : cfg.coreSeparatingWallThickness / 2);
  const innerW = width - 2 * t;
  const coreW = PLAN.coreLength + 2 * cfg.shaftWallThickness;
  if (laubengang) {
    // Laubengang: Galerie über die ganze Länge, der Kern ragt mit Treppe und Aufzug in den Wohnungsstreifen
    const g = sharedGalleryDepth();
    const intr = Math.max(0, sharedCoreDepth('laubengang', DEFAULT_FLOOR_HEIGHT, false) - g);
    const walls = Math.max(0, units - 1) * cfg.unitSeparatingWallThickness * (innerW - g);
    // Laubengang-Ecke: je Arm ein Kern
    return Math.max(0, innerL * (innerW - g) - (corner ? 2 : 1) * coreW * intr - walls);
  }
  // Schätzung: Querkern bei Standard-Geschosshöhe mit Krankentragen-Aufzug (konservativ)
  const coreD = Math.min(innerW - 1, sharedCoreDepth('quer', DEFAULT_FLOOR_HEIGHT, true));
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
  /** nur die Laubengang-Familien (true) bzw. keine (sonst) */
  laubengang?: boolean;
  /** nur die Mittelgang-Familien (true) bzw. keine (sonst) */
  mittelgang?: boolean;
  /** nur die Familien für Weg C am Laubengang (true) bzw. keine (sonst) */
  hochhausC?: boolean;
  /** nur die Eckkern-Laubengang-Familien (true) bzw. keine (sonst) */
  eckkern?: boolean;
}

/** Geschätzte Wohnfläche eines Geschosses für eine Familie in einem Abschnitt */
export function familyNia(f: Family, ctx: BlockContext, cfg: BlockPlanConfig): number {
  return estimateFloorNia(ctx.length, ctx.width, cfg, f.spans, ctx.startGable, ctx.endGable, ctx.corner, !!f.laubengang);
}

/** Mittelgang-Familie? */
export const isMittelgangId = (id: string | undefined): boolean => !!id && !!familyOf(id)?.mittelgang;

/** Mittelgang nur auf Wunsch und nur in seinem Tiefenbereich (MG_W) */
export function mittelgangFor(width: number, requested?: boolean | null): boolean {
  return requested === true && width >= MG_W[0] - 1e-6 && width <= MG_W[1] + 1e-6;
}

/** Laubengang-Familie? */
export const isLaubengangId = (id: string | undefined): boolean => !!id && !!familyOf(id)?.laubengang;
/** Dok. 81 §18: Laubengang-Familie für Weg C (zwei Treppenräume) */
export const isLaubengangCId = (id: string | undefined): boolean => !!id && !!familyOf(id)?.hochhausC;
/** Eckkern mit Laubengängen (Familien LGE*_corner) */
export const isEckkernLgId = (id: string | undefined): boolean => !!id && !!familyOf(id)?.eckkern;

/**
 * Laubengang für eine Gebäudetiefe: gewählt (`requested` true) bei 9,5–12 m; ohne Wahl (undefined) automatisch bei 9,5 bis
 * unter 11 m, wo die Engine sonst keine Teilung hat (Generic); `false` schaltet ihn ab.
 */
export function laubengangFor(width: number, requested?: boolean): boolean {
  if (requested === false) return false;
  if (width < LG_W[0] - 1e-6 || width > LG_W[1] + 1e-6) return false;
  return requested === true || width < THROUGH_MIN_DEPTH - 1e-6;
}

export function familyFits(f: Family, ctx: BlockContext): boolean {
  if (!!f.corner !== ctx.corner) return false;
  if (!!f.laubengang !== !!ctx.laubengang) return false;
  if (!!f.mittelgang !== !!ctx.mittelgang) return false;
  if (!!f.hochhausC !== !!ctx.hochhausC) return false;
  if (!!f.eckkern !== !!ctx.eckkern) return false;
  const gable = ctx.startGable || ctx.endGable;
  return f.ranges.some((r) => {
    const minL = gable && f.gableMinLength !== undefined ? f.gableMinLength : r.L[0];
    return ctx.width >= r.w[0] - 1e-6 && ctx.width <= r.w[1] + 1e-6 && ctx.length >= minL - 1e-6 && ctx.length <= r.L[1] + 1e-6;
  });
}

export function feasibleFamilies(ctx: BlockContext, cfg?: Pick<BlockPlanConfig, 'customFamilies' | 'onlyCustomFamilies'>): Family[] {
  const custom = customFamiliesOf(cfg).filter((f) => familyFits(f, ctx));
  // nur die Varianten des Büros, wo eine passt (sonst wie bisher die eingebauten)
  if (cfg?.onlyCustomFamilies && custom.length) return custom;
  return [...FAMILIES.filter((f) => familyFits(f, ctx)), ...custom];
}

/**
 * Tiefes Punkthaus (Nutzer 30.11.2026: gezeichnete 22 × 22 m ohne Wohnungen; Punktgrundrisse hängen vom Seitenverhältnis ab): ein gerader
 * Abschnitt mit zwei Giebeln, tiefer als jeder Spänner (18,5 m), wird als Punkthaus mit vier Rechteckfeldern (Windmühle) um den
 * Mittelkern geplant (Familie POINT_DEEP_FAMILY, Typ je Feld nach Fläche bis 4 Zi). Grenzen gemessen 30.11.2026 mit dem Generator
 * (84 Rechtecke, Tiefe 19–24,5 m in 0,5-m-Schritten, Länge in 1-m-Schritten bis 1,8 × Tiefe): bis 20,5 m Tiefe planen alle vier Felder
 * bis 27,5 m Länge (28 m nicht), darüber nur bis Länge + Tiefe = 44 m (21 × 23, 21,5 × 22,5, 22 × 22 m); ab 22,5 m Tiefe keine Größe.
 */
export const POINT_DEEP_MAX = 22;
export const POINT_DEEP_FAMILY = 'AO4_a';
export function pointDeepMaxLength(width: number): number {
  return width <= 20.5 + 1e-6 ? 27.5 : 44 - width;
}
export function isDeepPointBlock(width: number, length: number): boolean {
  return width > 18.5 + 1e-6 && width <= POINT_DEEP_MAX + 1e-6 && length <= pointDeepMaxLength(width) + 1e-6;
}

/**
 * Großes Punkthaus (Nutzer 11.12.2026, Freiformen; Referenz „Bauen mit Holz“ Teilprojekt 1: Punkthaus 27 × 27 m, Treppenhaus mit
 * notwendigem Flur, 6–7 Wohnungen): ein gerader Abschnitt mit zwei Giebeln, tiefer als 18,5 m und zu groß für vier Felder um den Kern
 * (isDeepPointBlock) – Kern im Flurring, Wohnungen in Bändern davor und dahinter und an den Seiten (floorplan.layoutPointHH).
 */
export const POINT_BIG_MAX = 32;
export function isBigPointBlock(width: number, length: number): boolean {
  // Eckwohnung der Bänder: reicht von der Giebelfassade bis 1,5 m an den Flurring (rund 9 m breit, 7,4 m tief) – über BIG_POINT_CORNER_MAX
  // fand der Generator keinen Grundriss (34 × 24 m: 14,15 × 8,28 m; 32 × 24 m mit 106 m² plant, Messung 12.12.2026)
  const corner = ((length - 9) / 2 + 1.5) * ((width - 7.4) / 2);
  return width > 18.5 + 1e-6 && width <= POINT_BIG_MAX + 1e-6 && length >= 18.5 - 1e-6 && length <= Math.min(1.8 * width, POINT_BIG_MAX + 4) + 1e-6 && corner <= BIG_POINT_CORNER_MAX && !isDeepPointBlock(width, length);
}
/** größte Eckwohnung der Bänder im großen Punkthaus (m² brutto, geschätzt aus Länge und Tiefe) */
const BIG_POINT_CORNER_MAX = 109;

/** Generic fallback (no unit layout) is used for depths outside the catalogue (e.g. 10 m). */
export function usesGeneric(width: number): boolean {
  return width < THROUGH_MIN_DEPTH - 1e-6 || width > 18.5 + 1e-6;
}

const familyChoiceCache = new Map<string, string>();

/** Best family (by unit fit + prior) for a block; Generic_straight if none fits. */
export function chooseFamily(ctx: BlockContext, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): string {
  // tiefes Punkthaus: eigene Teilung (vier Rechteckfelder um den Kern), die Spänner-Familie liefert nur die Wohnungsfolge
  if (ctx.startGable && ctx.endGable && !ctx.corner && !ctx.laubengang && !ctx.mittelgang && (isDeepPointBlock(ctx.width, ctx.length) || isBigPointBlock(ctx.width, ctx.length))) return POINT_DEEP_FAMILY;
  if (usesGeneric(ctx.width) && !ctx.laubengang && !ctx.mittelgang) return GENERIC_ID;
  const key = `${ctx.width.toFixed(2)}|${ctx.length.toFixed(2)}|${ctx.startGable}|${ctx.endGable}|${ctx.corner}|${!!ctx.laubengang}|${!!ctx.mittelgang}|${!!ctx.hochhausC}|${!!ctx.eckkern}|${cfg.outerWallThickness}|${(cfg.customFamilies ?? []).join(',')}|${cfg.onlyCustomFamilies ? 1 : 0}`;
  const hit = familyChoiceCache.get(key);
  if (hit) return hit;
  let best = GENERIC_ID;
  let bestScore = Infinity;
  for (const f of feasibleFamilies(ctx, cfg)) {
    const avail = familyNia(f, ctx, cfg);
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
export function rankVariants(
  typologyId: string,
  available: number,
  floors: number,
  counter: UnitCounter,
  shares: Record<UnitType, number>,
  geom?: VariantGeom,
): Variant[] {
  const variants = getVariants(typologyId);
  const lg = isLaubengangId(typologyId);
  const seen = new Set<string>();
  const scored: { v: Variant; i: number; score: number }[] = [];
  for (const v of variants) {
    const key = v.units.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const trial = { ...counter };
    for (const u of v.units) trial[u] += Math.max(1, floors);
    // Laubengang: die Schätzung über die Fassadenbreite gilt dort nicht (Prüfung an den echten Feldern in building.ts)
    const feas = geom && !lg ? INFEASIBLE_FIELD_PENALTY * variantInfeasibleFields(v.units, geom.length, geom.width, geom.cfg) : 0;
    const score = fitScore(v.units, available) + 0.6 * distError(trial, shares) + feas;
    scored.push({ v, i: scored.length, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((x) => x.v);
}

export function chooseVariant(
  typologyId: string,
  available: number,
  floors: number,
  counter: UnitCounter,
  shares: Record<UnitType, number>,
  geom?: VariantGeom,
): Variant {
  const variants = getVariants(typologyId);
  const lg = isLaubengangId(typologyId);
  let best = variants[0];
  let bestScore = Infinity;
  const seen = new Set<string>();
  for (const v of variants) {
    const key = v.units.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const trial = { ...counter };
    for (const u of v.units) trial[u] += Math.max(1, floors);
    // Laubengang: die Schätzung über die Fassadenbreite gilt dort nicht (Prüfung an den echten Feldern in building.ts)
    const feas = geom && !lg ? INFEASIBLE_FIELD_PENALTY * variantInfeasibleFields(v.units, geom.length, geom.width, geom.cfg) : 0;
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
  if (usesGeneric(ctx.width) && !ctx.laubengang) return null;
  let best: Variant | null = null;
  let bestScore = Infinity;
  const geom: VariantGeom = { length: ctx.length, width: ctx.width, cfg };
  for (const f of feasibleFamilies(ctx, cfg)) {
    const avail = familyNia(f, ctx, cfg);
    const v = chooseVariant(f.id, avail, floors, counter, shares, geom);
    const trial = { ...counter };
    for (const u of v.units) trial[u] += Math.max(1, floors);
    const feas = f.laubengang ? 0 : INFEASIBLE_FIELD_PENALTY * variantInfeasibleFields(v.units, ctx.length, ctx.width, cfg);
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

// Größen-codierte Wohnungsfarben – identisch zur Plan-Ansicht der App (UNIT_TYPE_COLORS in
// apps/web/.../SceneView.ts): Violettrampe hell→dunkel = klein→groß. So entspricht die Thumbnail-Farbe
// der Farbe im erzeugten Grundriss (Nutzer 12.11.2026: „echte Teilung samt Wohnungsfarben für die Größe").
const SIZE_RAMP = ['#ece8f7', '#d9d1ee', '#bcb0e0', '#9c8ad0', '#5b4ba3'];
const CORE_FILL = '#dedede'; // = STAIRCASE_COLOR der App
const UNIT_RANK: Record<UnitType, number> = { Studio: 0, '1-bed': 1, '2-bed': 2, '3-bed': 3, '4-bed': 4 };
const unitColor = (u: UnitType): string => SIZE_RAMP[Math.min(UNIT_RANK[u] ?? 0, SIZE_RAMP.length - 1)]!;
const unitRooms = (u: UnitType): number => (UNIT_RANK[u] ?? 0) + 1; // Studio = 1 Zi, 4-bed = 5 Zi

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

// ---- Aufsicht-Thumbnail (reale Teilung von oben, wie Hektar) ----------------
type XY = { x: number; y: number };
const _sub = (a: XY, b: XY): XY => ({ x: a.x - b.x, y: a.y - b.y });
const _len = (a: XY): number => Math.hypot(a.x, a.y);
const _unit = (a: XY): XY => { const l = _len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const _lerp = (a: XY, b: XY, t: number): XY => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Offset-Kanten (links/rechts) einer Mittellinie um ±h (Gehrung an Knicken) + kumulierte Bogenlänge. */
function offsetEdges(cl: XY[], h: number): { left: XY[]; right: XY[]; cum: number[] } {
  const n = cl.length;
  const dir: XY[] = [];
  for (let i = 0; i < n - 1; i++) dir.push(_unit(_sub(cl[i + 1]!, cl[i]!)));
  const nrm = (d: XY): XY => ({ x: -d.y, y: d.x });
  const left: XY[] = [], right: XY[] = [], cum: number[] = [0];
  for (let i = 0; i < n; i++) {
    const a = nrm(i > 0 ? dir[i - 1]! : dir[0]!);
    const b = nrm(i < n - 1 ? dir[i]! : dir[n - 2]!);
    const k = 1 + (a.x * b.x + a.y * b.y);
    const mx = (a.x + b.x) / (Math.abs(k) > 1e-3 ? k : 1), my = (a.y + b.y) / (Math.abs(k) > 1e-3 ? k : 1);
    left.push({ x: cl[i]!.x + h * mx, y: cl[i]!.y + h * my });
    right.push({ x: cl[i]!.x - h * mx, y: cl[i]!.y - h * my });
    if (i > 0) cum.push(cum[i - 1]! + _len(_sub(cl[i]!, cl[i - 1]!)));
  }
  return { left, right, cum };
}
/** Punkt auf einer Offset-Kante bei Bogenlänge s (innerhalb eines Segments linear). */
function edgeAt(edge: XY[], cum: number[], s: number): XY {
  let k = 0;
  while (k < cum.length - 2 && cum[k + 1]! < s) k++;
  const seg = (cum[k + 1]! - cum[k]!) || 1;
  return _lerp(edge[k]!, edge[k + 1]!, Math.max(0, Math.min(1, (s - cum[k]!) / seg)));
}

export interface ThumbGeom { centerline: XY[]; width: number }

/**
 * Aufsicht (von oben) der realen Teilung (Nutzer 12.11.2026 „wie bei Hektar"): Footprint aus Mittellinie ± Breite,
 * entlang der Mittellinie in Wohnungs-Scheiben geschnitten (Ecken werden als Winkel/L dargestellt), größen-codiert
 * gefärbt wie die Plan-Ansicht, Erschließungskern grau.
 */
type Cell = { pts: XY[]; rooms: number; rank: number };
/**
 * Dachaufsicht eines Abschnitts wie bei Hektar (Nutzer 12.11.2026, Referenz Hektar „Type plans"): das Abschnitt-
 * Rechteck (reale Proportion, bei Ecken als Winkel) in volltiefe Wohnungs-Spalten geteilt (= die Teilung), größen-
 * codiert gefärbt mit Zimmer-Zahl; der Erschließungskern ist ein KLEINES Rechteck an der Fassade an einer
 * Teilungslinie. Keine Flurbänder / Zwei-Reihen-Schemata – genau die Teilung, 1:1.
 */
export function divisionThumbnail(units: UnitType[], geom: ThumbGeom): string {
  const cl = geom.centerline;
  if (!cl || cl.length < 2 || geom.width <= 0) return thumbStrip(units);
  const W = 124, H = 78, pad = 8;
  const Wd = geom.width;
  const total = nominalSum(units) || 1;
  const { left, right, cum } = offsetEdges(cl, Wd / 2);
  const L = cum[cum.length - 1]!;
  if (L < 1e-6) return thumbStrip(units);
  const nInner = cl.length;
  // Volltiefe Wohnungs-Spalten entlang der Mittellinie (Zwischen-Eckpunkte einschließen → Winkel bleibt erhalten).
  const polyOf = (s0: number, s1: number): XY[] => {
    const pts: XY[] = [edgeAt(left, cum, s0)];
    for (let j = 1; j < nInner - 1; j++) if (cum[j]! > s0 + 1e-6 && cum[j]! < s1 - 1e-6) pts.push(left[j]!);
    pts.push(edgeAt(left, cum, s1), edgeAt(right, cum, s1));
    for (let j = nInner - 2; j >= 1; j--) if (cum[j]! > s0 + 1e-6 && cum[j]! < s1 - 1e-6) pts.push(right[j]!);
    pts.push(edgeAt(right, cum, s0));
    return pts;
  };
  const cells: Cell[] = [];
  const bounds: number[] = [0];
  let s = 0;
  for (const u of units) { const w = (L * UNIT_SIZES[u].nominal) / total; const rank = UNIT_RANK[u] ?? 0; cells.push({ pts: polyOf(s, s + w), rooms: rank + 1, rank }); s += w; bounds.push(s); }
  const outline: XY[] = [...left, ...[...right].reverse()];
  // Kern: kleines Rechteck an der (unten gezeichneten) Fassade, auf einer Teilungslinie nahe der Mitte.
  let coreRect: XY[] | null = null;
  if (units.length > 1) {
    const avgY = (e: XY[]) => e.reduce((a, p) => a + p.y, 0) / e.length;
    const facade = avgY(left) <= avgY(right) ? left : right, other = facade === left ? right : left;
    const inAt = (s2: number): XY => _unit(_sub(edgeAt(other, cum, s2), edgeAt(facade, cum, s2)));
    const sB = bounds.reduce((best, b) => (Math.abs(b - L / 2) < Math.abs(best - L / 2) && b > 1e-6 && b < L - 1e-6 ? b : best), L / 2);
    const cw = Math.min(3.8, Math.max(2.4, L * 0.1)), cd = Math.min(4.5, Wd * 0.34), inw = inAt(sB);
    const b0 = edgeAt(facade, cum, sB - cw / 2), b1 = edgeAt(facade, cum, sB + cw / 2);
    coreRect = [b0, b1, { x: b1.x + inw.x * cd, y: b1.y + inw.y * cd }, { x: b0.x + inw.x * cd, y: b0.y + inw.y * cd }];
  }
  // Fit (Seitenverhältnis erhalten, zentriert, Y gespiegelt: Plan y-hoch → SVG y-runter).
  const all = outline.concat(...cells.map((c) => c.pts), coreRect ?? []);
  const minX = Math.min(...all.map((p) => p.x)), maxX = Math.max(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y)), maxY = Math.max(...all.map((p) => p.y));
  const bw = maxX - minX || 1, bh = maxY - minY || 1;
  const sc = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh);
  const offX = pad + (W - 2 * pad - bw * sc) / 2, offY = pad + (H - 2 * pad - bh * sc) / 2;
  const TX = (p: XY) => `${(offX + (p.x - minX) * sc).toFixed(1)},${(offY + (maxY - p.y) * sc).toFixed(1)}`;
  const d = (pts: XY[]) => pts.map(TX).join(' ');
  let body = '';
  if (!cells.length) body += `<polygon points="${d(outline)}" fill="#8a9a96" fill-opacity="0.45" stroke="#9a93b5" stroke-width="1.2"/>`;
  for (const c of cells) {
    body += `<polygon points="${d(c.pts)}" fill="${SIZE_RAMP[Math.min(c.rank, SIZE_RAMP.length - 1)]}" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/>`;
    const cx = c.pts.reduce((a, p) => a + p.x, 0) / c.pts.length, cy = c.pts.reduce((a, p) => a + p.y, 0) / c.pts.length;
    const area = Math.abs(c.pts.reduce((a, p, i) => { const q = c.pts[(i + 1) % c.pts.length]!; return a + (p.x * q.y - q.x * p.y); }, 0) / 2) * sc * sc;
    if (area > 95) body += `<text x="${(offX + (cx - minX) * sc).toFixed(1)}" y="${(offY + (maxY - cy) * sc + 4).toFixed(1)}" font-family="system-ui,-apple-system,Arial" font-size="11" font-weight="600" text-anchor="middle" fill="${c.rank >= 3 ? '#fff' : '#3a3550'}">${c.rooms}</text>`;
  }
  body += `<polygon points="${d(outline)}" fill="none" stroke="#9a93b5" stroke-width="1.3" stroke-linejoin="round"/>`;
  if (coreRect) body += `<polygon points="${d(coreRect)}" fill="${CORE_FILL}" stroke="#8d86a8" stroke-width="1.1" stroke-linejoin="round"/>`;
  return base64(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`);
}

/** Abstrakter Streifen – Rückfall, wenn keine Geometrie vorliegt. */
function thumbStrip(units: UnitType[]): string {
  const W = 100, H = 44, pad = 3, hh = H - 2 * pad, coreW = 9;
  const total = nominalSum(units) || 1;
  const half = units.length > 1 ? Math.ceil(units.length / 2) : units.length;
  const inner = W - 2 * pad - (units.length > 1 ? coreW : 0);
  let x = pad, body = '';
  units.forEach((u, i) => {
    if (i === half && units.length > 1) { body += `<rect x="${x.toFixed(1)}" y="${pad}" width="${coreW}" height="${hh}" fill="${CORE_FILL}" stroke="#bbb" stroke-width="0.5"/>`; x += coreW; }
    const w = (inner * UNIT_SIZES[u].nominal) / total, rank = UNIT_RANK[u] ?? 0;
    body += `<rect x="${x.toFixed(1)}" y="${pad}" width="${w.toFixed(1)}" height="${hh}" fill="${unitColor(u)}" stroke="#fff" stroke-width="1"/>`;
    if (w >= 9) body += `<text x="${(x + w / 2).toFixed(1)}" y="${(pad + hh / 2 + 4).toFixed(1)}" font-family="system-ui,-apple-system,Arial" font-size="11" font-weight="600" text-anchor="middle" fill="${rank >= 3 ? '#fff' : '#3a3550'}">${rank + 1}</text>`;
    x += w;
  });
  if (!units.length) body = `<rect x="${pad}" y="${pad}" width="${W - 2 * pad}" height="${hh}" fill="#8a9a96" opacity="0.5"/>`;
  body += `<rect x="${pad - 0.5}" y="${pad - 0.5}" width="${W - 2 * pad + 1}" height="${hh + 1}" fill="none" stroke="#cfcadd" stroke-width="1" rx="2"/>`;
  return base64(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`);
}

const thumbCache = new Map<string, string>();
export function thumbnailBase64(v: Variant, geom?: ThumbGeom): string {
  const gk = geom ? `${geom.width.toFixed(2)}:${geom.centerline.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')}` : '';
  const key = `${v.typologyId}:${v.variantId}:${gk}`;
  const c = thumbCache.get(key);
  if (c) return c;
  const b = geom ? divisionThumbnail(v.units, geom) : thumbStrip(v.units);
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
  for (const f of feasibleFamilies(ctx, cfg)) {
    const avail = familyNia(f, ctx, cfg);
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
  /** Tiefe (m); bei Tiefe je Schenkel die des ersten Segments (Familienwahl wie assembleBuilding) */
  width: number;
  /** Tiefe je Segment der Mittellinie (Tiefe je Schenkel); die Flächenschätzung einer Ecke nimmt die nach Länge gewichtete Tiefe */
  widths?: readonly number[];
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
  const ctx: BlockContext = { width, length, startGable: !!opts.startGable, endGable: !!opts.endGable, corner, laubengang: isLaubengangId(block.typologyId), ...(isLaubengangCId(block.typologyId) ? { hochhausC: true } : {}) };
  const maxFit = opts.maxFit ?? 0.6;
  const out: SectionVariant[] = [];
  const seen = new Set<string>();
  // Flächenschätzung wie assembleBuilding: Ecke mit verschieden tiefen Schenkeln → nach Schenkellänge gewichtete Tiefe
  const ws = opts.widths;
  let wEff = width;
  if (ws && ws.length > 1 && pts.length === ws.length + 1) {
    let sl = 0;
    let sw = 0;
    for (let i = 0; i < ws.length; i++) {
      const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      sl += l;
      sw += l * ws[i];
    }
    if (sl > 0) wEff = sw / sl;
  }
  const niaCtx: BlockContext = { ...ctx, width: wEff };
  for (const f of feasibleFamilies(ctx, cfg)) {
    const avail = familyNia(f, niaCtx, cfg);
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
  if (!corner && !ctx.laubengang && width >= 12 && length >= PLAN.minBlock - 1e-6) {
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
