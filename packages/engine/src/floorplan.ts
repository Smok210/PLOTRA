/**
 * Parametric floor-plan generator per block: staircase core, units along the block,
 * ground-floor commercial, outer walls from blockPlanConfig. Produces meshDatas with the
 * mesh property schema and uncompressed box meshes (z up, building-local coordinates).
 */
import { hasMitre, mitreWarp, warpXYZ, type Mitre } from './mitre.js';
import { applyRelief, type Relief } from './relief.js';
import { pushPrism } from './adoptFloorplan.js';
import polygonClipping from 'polygon-clipping';
import { PLAN } from './defaults.js';
import { annotateTeilungFit, sectionRange } from './teilungCheck.js';
import type { TeilungUser } from './userTeilung.js';
import { add, dist, dot, mul, norm, perp, round, sub, type V } from './geometry.js';
import { GENERIC_ID, UNIT_SIZES, UNIT_TYPES, isBigPointBlock, isEckkernLgId, isLaubengangCId, isLaubengangId, isMittelgangId, type UnitType } from './typologies.js';
import { ECK_BAND_MAX, ECK_SIDE_BAND_MAX, ECK_STICH, HOCHHAUS_ABOVE_M, HOCHHAUS_C_MAX_M, hochhausCore, sharedCoreDepth, sharedGalleryDepth, sharedLandingDepth, sharedMittelgang, stairRun } from './coreDepth.js';
import { bedroomsOf, cornerCoreRect, cornerFieldType, cornerQuietBound, divideCorner, divisionSignature, fieldViolations, loudBedrooms, quietFacade, type CornerGeom, type CRect } from './cornerDivision.js';
import { blockNoisePlan, type BlockNoisePlan, type SideNoiseMap, type TeilungNoise } from './noiseDivision.js';
import { blockSunPlan, teilungSunOf, type SunSides, type TeilungSun } from './sunDivision.js';
import { fitWidths, lgMaxWidth, lgMinWidth, lgRange, type LgPos } from './laubengang.js';
import { snapToAxes } from './axisSnap.js';
import type { BlockPlanConfig, LineData, LineType, Mesh, MeshData, MeshProperties, MeshType } from './types.js';
import { hasDwellings } from './uses.js';
import { assignService, divideLodging, lodgingSpec, type LodgingSegment, type LodgingSpec, type ModuleKind } from './lodging.js';
import { OFFICE_M2_PER_WORKPLACE, officeSpec, officeUnits, officeZones, type OfficeSpec, type OfficeZoneKind } from './office.js';
import { CORE_THROUGH_MIN } from './officeCore.js';
import { officeStructure, ringArea, type OfficeStructure } from './officeStructure.js';

interface Strip {
  origin: V;
  dir: V;
  len: number;
  /** Gebäudetiefe dieses Strips (Tiefe je Schenkel, Nutzer 14.11.2026); y läuft von −w/2 bis w/2 */
  w: number;
  /** wall/offset at x=0 and x=len */
  startFace: number;
  endFace: number;
  /**
   * Oblique end cuts (dx/dy) at x=0 and x=len for corners away from 90° – the strip end then follows the
   * facade of the adjoining arm instead of a square cut (which overlaps on one side and leaves a gap on the other).
   * Applies to the end lines and end walls only (see shearAt); cross lines in between stay square.
   */
  k0?: number;
  k1?: number;
}

interface Slot {
  strip: Strip;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface Piece extends Slot {}

/**
 * Verankerte Teilung eines Blocks (Konzept Schritt 2a), gebäude-lokale Meter. Die Engine schreibt die von ihr
 * berechnete Teilung – Treppenkerne, Felder je Einheit und Typ je Feld – als eine gespeicherte Wahrheit; der
 * Engine↔Generator-Adapter rechnet sie in {@link GenInput.anchoredDivision} + {@link GenInput.fixedCores} um.
 */
export interface TeilungPt { x: number; y: number }
export interface TeilungCore {
  id: string;
  /** Kern-Rechteck als Polygon (gegen den Uhrzeigersinn), gebäude-lokale Meter */
  rect: TeilungPt[];
  kind: 'stair' | 'stair+lift';
  /**
   * Knotenmodul (Dok. 70): Kern im Keil, der diesen Fugenabschnitt erschließt – `a`/`b` = Stück der Trennwand zum Keil, an dem der Flur
   * des Kerns anliegt (Wohnungstür dort)
   */
  external?: { a: TeilungPt; b: TeilungPt };
}
/**
 * Machbarkeit eines Felds nach Messung des Grundrissgenerators (sectionAtlas.ts): ok = es wird ein Grundriss gefunden.
 * `range` ist die Spanne der Fassadenbreite (m), in der diese Feldart mit diesem Wohnungstyp und dieser Tiefe planbar
 * ist (null = in keiner Breite). Fehlt `fit` am Feld, liegt keine Messung vor.
 */
export interface TeilungFit {
  ok: boolean;
  /** 'gallery': Wohnung am Laubengang (Messung laubengang.ts); 'corridor': Wohnung am Mittelgang (Flächenband des Typs) */
  kind: 'dual' | 'head' | 'L' | 'Ll' | 'single' | 'corner' | 'Ecke' | 'gallery' | 'corridor';
  widthM: number;
  depthM: number;
  range: [number, number] | null;
}
export interface TeilungField {
  id: string;
  /** Kern, den dieses Feld erschließt (nächstgelegener Kern) */
  coreId: string;
  /** Engine-Wohnungstyp (Studio | 1-bed | … | 4-bed) */
  unitType: UnitType;
  /** eine oder mehrere Kacheln des Feldes (gebäude-lokale Meter) */
  rects: TeilungPt[][];
  /** nominale Zielgröße des Typs, m² */
  nominalAreaM2: number;
  /** Machbarkeit nach Messung (Ampel); fehlt = keine Messung */
  fit?: TeilungFit;
  /**
   * größerer Typ, den ein eigenes Wohnungsmuster des Büros hier tragen darf (Nutzer 29.11.2026: flache Endfelder am Flurring des
   * Punkthochhauses – eingebaut nur 1 Zi): der Grundriss-Adapter hebt das Feld an, wenn das Büro ein freigegebenes Muster dieses Typs
   * hat; ohne Grundriss aus einem eigenen Muster plant der Generator wieder `unitType`
   */
  upType?: UnitType;
}
/** Laubengang (Galerie) eines Abschnitts: Erschließungsfläche an der Kernfassade, gebäude-lokale Meter */
export interface TeilungGallery {
  id: string;
  /** Galerie-Rechteck (gegen den Uhrzeigersinn) von der Fassade bis an die Wohnungen; die Podeste der Kerne liegen darin */
  rect: TeilungPt[];
}
export interface Teilung {
  /**
   * Dok. 96 Stufe 2: Stützenraster bei Gewerbe im EG – Wohnungstrennwände (ohne Kernwände) des geraden Abschnitts und wie viele
   * davon auf einer Achse bzw. Feldlinie liegen, `moved` = vom Raster verschoben. Fehlt ohne Gewerbe-EG oder ohne freie Trennwand.
   */
  axisGrid?: { axisM: number; walls: number; onAxis: number; onField: number; moved: number };
  schema: typeof TEILUNG_SCHEMA;
  /** bei jeder inhaltlichen Änderung der Teilung-Ableitung erhöhen (fließt in den Cache-Schlüssel) */
  revision: number;
  cores: TeilungCore[];
  fields: TeilungField[];
  typologyId: string;
  variantId: string;
  /** Erschließungsform; fehlt = Spänner (Wohnungen am Geschosspodest); 'mittelgang' (Dok. 63): Flur in der Tiefenmitte */
  access?: 'laubengang' | 'mittelgang' | 'flur';
  /**
   * Dok. 81 §11: Brandschutzweg des Hochhaus-Mittelgangs, für den die Teilung den Kern reserviert – 'A' Kern K1-M (offener Gang als
   * Nische an der Nordfassade, ohne Sprinkler), 'B' Kern K2-F2 (Vorräume, mit Sprinkler), 'C' zwei Treppenräume K3-F und K3-T (bis 30 m,
   * ohne Sprinkler, Dok. 81 Phase G). Fehlt = kein Hochhaus-Mittelgang.
   */
  hochhausRoute?: 'A' | 'B' | 'C';
  /** Laubengang: Galerie(n) an der Kernfassade (optional, Schema bleibt plotra-teilung/1) */
  galleries?: TeilungGallery[];
  /**
   * Eckkern mit Laubengängen (Nutzer 29.11.2026, Familien LGE*_corner): ein Kern in der Innenecke, Galerien an beiden Innenseiten. Der
   * Grundrissgenerator plant den Winkel dann als Ganzes mit seinen Eckkern-Skeletten („Laubengang ab Eckkern“, Außentreppe am Ende einer
   * Galerie als zweiter Rettungsweg) statt verankert – Kerne und Felder dieser Teilung sind die Vorschau.
   */
  eckkern?: boolean;
  /** Mittelgang: Flur(e) in der Tiefenmitte (ohne den Anschluss vom Kern, den legt der Generator selbst an); 'flur' (Dok. 78 G3,
   *  Punkthaus-Hochhaus): die beiden Flurstreifen neben dem Hochhauskern (sein eigener Flurstreifen gehört zum Kern) */
  corridors?: TeilungGallery[];
  /** Schallschutz-Grundriss (Regel UMW-L12, noiseDivision.ts): nur, wenn der Block eine laute und eine ruhigere Seite hat */
  noise?: TeilungNoise;
  /** Besonnung in der Teilung (Regel BES-T1, sunDivision.ts): nur, wenn der Block eine dunkle und eine helle Längsseite hat und UMW-L12 nicht greift */
  sun?: TeilungSun;
  /**
   * Ersatzteilung (schiefe Ecke mit 4-Zi-Eckmuster, Ecke zwischen verschieden tiefen Schenkeln): der Server rechnet sie, wenn diese
   * Teilung keinen Grundriss bekommt. Eine Ersatzteilung kann ihrerseits eine haben (Kette, der Server versucht höchstens drei).
   */
  alt?: Teilung;
  /**
   * Vorgabe des Nutzers (Dok. 52 E5, userTeilung.ts): Feldgrenzen aus dem Grundriss-Editor (verschobene Wohnungstrennwand). Eine
   * solche Teilung behält die Engine bei jeder Neuberechnung des Baukörpers mit unveränderter Geometrie und Typologie.
   */
  user?: TeilungUser;
  /** Knotenmodul (Dok. 70, knot.ts): Kern im Keil, der die Wohnung dieses Fugenabschnitts erschließt (nicht in `cores`) */
  externalCores?: TeilungCore[];
  /** Knotenmodul: Geometrie des Keils bzw. Lage des Fußes eines Fugenabschnitts (packages/floorplan host/keil.ts) */
  knot?: { kind: 'keil' | 'fuge' } & Record<string, unknown>;
}
export const TEILUNG_SCHEMA = 'plotra-teilung/1' as const;
/** Stützenraster bei Gewerbe im EG (Dok. 96 §5): Achsmaß und größte Verschiebung einer Wohnungstrennwand dorthin (m) */
export const AXIS_GRID_M = 7.5;
export const AXIS_SNAP_MAX_M = 1.5;
/**
 * 2 (14.11.2026): Eckteilung mit Eingängen nur am Geschosspodest und Eckkern mit Stichflur – ältere Eckteilungen planen nicht mehr.
 * 3 (14.11.2026): Laubengang (access 'laubengang', galleries) als Typologie der Engine.
 * 4 (14.11.2026): 4-Zi-Eckmuster auch in schiefen Ecken, Ersatzteilung alt.
 * Die Revisionen 5–12 entstanden getrennt in zwei Zweigen und wurden nie ausgeliefert (Staging lief bis zur Zusammenführung mit 4);
 * dieselbe Nummer bedeutet je Zweig etwas anderes:
 * Zweig Tiefe je Schenkel 5–6:
 *   5 (15.11.2026): Tiefe je Schenkel (Felder mit eigener Tiefe je Arm), Ersatzteilung alt auch an Ecken zwischen verschieden tiefen
 *     Schenkeln, Variantenwahl gerader Abschnitte über bis zu 40 Kandidaten.
 *   6 (15.11.2026): Tiefe je Schenkel – Richtung der Ecken nach dem Schenkelfenster (langer Schenkel zuerst, wo nötig), gerade
 *     Abschnitte auch mit anderen Spänner-Familien, Kette von Ersatzteilungen (alt.alt …) mit anderen Feldaufteilungen der Ecke.
 * Zweig Laubengang 5–12:
 *   5 (14.11.2026): Laubengang – Galerie zur Nord-/Lärmseite, Ersatzteilung alt mit anderer Wohnungsfolge, Wechsel auf den Spänner
 *     ohne planbare Laubengang-Variante (ab 11 m), Eckabschnitte mit langen Schenkeln unter 11 m Tiefe.
 *   6 (15.11.2026): Laubengang – Laubengang-Ecke unter 11 m (Familien LG4–6_corner, je Arm Galerie und Kern, Galerien zum Hof um die
 *     Innenecke), Galerieseite je Gebäude einheitlich (unter 11 m Hof, ab 11 m Straße), kein Wechsel auf den Spänner, Rückfallkette
 *     endet mit der Galerie ohne Kerne und Felder, LG2 ab 14 m.
 *   7 (15.11.2026): Laubengang – rechtwinklige Ecken unter 11 m als Stoß zweier gerader Abschnitte (kein Eckabschnitt), übrige
 *     Laubengang-Eckabschnitte zuerst mit der freien Suche an der Galerie.
 *   8 (15.11.2026): Laubengang – Galerieseite je Arm nach Lärm und Besonnung (Regel LG-7), Stoß-Ecken bis 2,5° schief, Laubengang-
 *     Eckabschnitte wieder zuerst verankert (Host-Adapter plant sie als Stoß, Regel LG-2c), Abschnittszahl nach planbarer Teilung
 *     (Regel LG-8), 2 Zi in der Mitte ab 8,0 m auch bei 11,5 und 12 m.
 *   9 (15.11.2026): Laubengang-Eckabschnitt mit Galerieseite je Arm (Regel LG-7a: der zweite Arm übernimmt die Seite seines
 *     Flügels, `flipped` = Galerie des zweiten Arms an der Außenseite der Drehung), Breite des ersten Felds im zweiten Arm ab dem
 *     rechtwinkligen Schnitt an der Innenecke (wie der Host-Adapter plant).
 *   10 (15.11.2026): Laubengang – Galerieseite mit Nordsektor-Zuschlag (Regel LG-7b: Wohnräume nicht nach Norden an die Straße),
 *     Schenkel einer Laubengang-Ecke nimmt den Rest eines Arms mit Straßengalerie auf (bis 28 m), ab 11 m Tiefe Stoß-Ecken statt
 *     Spänner-Ecken mit nicht planbaren Schenkeln (Regel LG-2d).
 *   11 (15.11.2026): Laubengang – Schenkel schiefer Laubengang-Ecken + 1 m (Regel LG-2e), bis zu drei Ersatzteilungen je
 *     Laubengang-Ecke (Regel LG-6a), Abschnitt ohne planbare Wohnungsfolge verschiebt Länge in die Spänner-Ecken (Regel LG-8b).
 *   12 (15.11.2026): Laubengang – planbare Abschnittslänge heißt grün in planBlock (Regel LG-8c, lgGreen.ts), nicht nur in der
 *     Spannenrechnung (Blockrand 80 × 60 m bei 11,5 m: 25,85 m bekam die freie Suche als erste Teilung).
 * 13 (15.11.2026): Zusammenführung Tiefe je Schenkel und Laubengang – Laubengang je Seite mit eigener Tiefe; Laubengang-Ecken (Stoß
 *   und Eckabschnitt) nur bei gleicher Tiefe beider Schenkel, sonst Spänner-Eckmodul bzw. generische Ecke (segmentation.ts);
 *   Laubengang-Eckabschnitt mit Galerie, Kern und Ampel je Arm nach dessen Tiefe.
 * 14 (16.11.2026, Zweig teilung): Schallschutz-Grundriss in der Teilung (Regel UMW-L12) – mit Lärmwerten je Blockseite
 *   (Block.sideNoise und Werte des Umweltdienstes) Eckteilung ohne Felder nur an der lauten Seite bzw. mit möglichst wenigen Wohnungen
 *   mit Schlafraum und Schlafräumen dort; im Eckmodul mit der lauten Seite außen auch Kern an der Außenfassade (Flucht der Innenecke
 *   oder Außenecke), wenn er weniger solche Wohnungen ergibt; Kern gerader Drei- und Mehrspänner als Puffer an der lauten Seite
 *   (Zweispänner behalten den Kern zum Hof); Ecken behalten die Wohnungstypen der Teilung ohne Lärm, wenn der Wohnungsmix sonst ±10 %
 *   verließe (kein Ausgleich über die geraden Abschnitte); Teilung.noise mit Befund. Ohne Lärmwerte unverändert.
 * 16 (17.11.2026, Zweig wt/punkthaus): Punkthaus (Windmühle um den innenliegenden Kern) mit dem Eckkern samt Stichflur (6,75 m statt
 *   5,125 m breit) – jede der vier Wohnungen liegt an Podest oder Stichflur; vorher blieb die Wohnung hinter der Treppe ohne Eingang
 *   und der Grundrissgenerator plante das Haus nicht. Typ je Feld nach Fläche (größere Typen der Variante in die größeren Felder).
 * 17 (18.11.2026, Zweig wt/g1, Dok. 56 §1.1): Laubengang an der Lärmseite (UMW-L12) unter 11 m – Galerieseite je Umrissseite
 *   vorgegeben und neu segmentiert statt gerade Abschnitte einzeln zu drehen: Eckarme und durchlaufende Arme gehen mit, an jedem Stoß
 *   behält ein Arm die Hofgalerie (LG-2); ohne zulässige Belegung bleibt die Galerieseite der Segmentierung. Prüfung „eine
 *   Galerieseite je Schenkel“ (teilungCheck.ts galleryLegConflicts, Regel LG-1). Ab 11 m unverändert.
 * 18 (21.11.2026, Zweig wt/zerlegung, Dok. 70 §7): Knotenmodul „Kern im Keil“ – stumpfe Ecken (100–150° Innenwinkel) als Keil mit
 *   polygonalem Treppenhaus an der Innenecke (Querkern rechtwinklig zu Flügel B, Schacht und Podest-Verlängerung nehmen die Schräge
 *   auf) und Eckwohnung unter dem Podest (Teilung.knot) zwischen zwei Fugenabschnitten mit je einer Wohnung, die der Kern im Keil
 *   erschließt (Teilung.externalCores); Fugenabschnitt A bekommt den Fuß unter dem Podest (zweites Rechteck im Feld, höchstens
 *   3,5 m breit). Vorher Eckmodul, das der Grundrissgenerator nicht plante.
 * 19 (23.11.2026): Eckkern mit Stichflur bündig an der Innenecke – die Linie zwischen Kern/Eckquadrat und zweitem Arm rückt um
 *   0,375 m (Wandzone 0,5 m minus halbe Kernwandstärke), die Außenfläche der Kernwand liegt in der Flucht der Außenwand des ersten
 *   Arms; der Kern wird um dieses Maß tiefer, das Feld im zweiten Arm beginnt später (layoutCorner `lift`).
 * 20 (24.11.2026, Zweig wt/hochhaus, Dok. 81 §11): Hochhaus-Mittelgang reserviert den Kern K1-M (Weg A, offener Gang als Nische an
 *   der Nordfassade), wo der Stichflur durch seinen Durchgang höchstens 15 m bleibt, sonst K2-F2 (Weg B); Teilung.hochhausRoute.
 * 21 (25.11.2026, Zweig wt/hochhaus, Dok. 81 Phase G): Weg C – Hochhaus-Mittelgang bis 30 m in Ländern mit zwei notwendigen
 *   Treppenräumen (BlockPlanConfig.hochhausWegC): lange Abschnitte (38–56 m) mit zwei Kernen im Nordband, K3-F mit Aufzugsgruppe
 *   ('stair+lift') und K3-T ('stair'), einseitige Wohnungen zur Kernseite zwischen ihnen; Teilung.hochhausRoute 'C'.
 * 22 (26.11.2026, Zweig wt/hochhaus, Dok. 81 §17): Weg C auch in kurzen Abschnitten ab 34 m (beide Kerne nebeneinander, ohne Wohnung
 *   zwischen ihnen); 58–76 m ein Abschnitt mit Weg C und einer bis 27 m mit Weg A.
 * 23 (26.11.2026, Zweig wt/hochhaus, Dok. 81 §18): Weg C am Laubengang – Familien LGC6_a/LGC7_a (40–44 m), Kern K1-G ('stair+lift')
 *   und Treppenraum K3-GT ('stair') an der Galerie, Teilung.hochhausRoute 'C'; 70–80 m mit einem Abschnitt Weg A, 80–88 m zwei.
 * 24 (26.11.2026, Zweig wt/hochhaus, Dok. 81 §21–22): Weg C im Punkthaus-Hochhaus – ein Kern K3-S mit Scherentreppenhaus im Flurring
 *   (Maße hochhausCore('schere')), Teilung.hochhausRoute 'C', Ersatzteilung Weg B (alt).
 * 25 (27.11.2026, Zweig wt/hochhaus, Dok. 81 §23): Punkthaus mit Weg C – Ersatzteilung mit nur Eckwohnungen in den Bändern (keine einseitige
 *   Mittelwohnung), vor der Ersatzteilung mit Weg B.
 * 26 (27.11.2026, Zweig wt/hochhaus, Dok. 81 §24): Weg C am Laubengang 45–69 m – ein Abschnitt mit drei Kernen (K3-GT, K1-G, K3-GT),
 *   Familien LGC5_b–LGC10_b (1 und 2 Zi).
 * 27 (27.11.2026, Zweig wt/hochhaus, Dok. 81 §25): Laubengang 70–88 m – Abschnitt mit Giebel nur am Ende gespiegelt (K3-GT an der
 *   Haustrennwand, K1-G zum Giebel), Abschnitte an der Haustrennwand dürfen auf LGC*_b ausweichen.
 * 28 (30.11.2026, Zweig wt/xlsx-farben, Baukörper verschmelzen): Verbund-Knoten – neben einer verdeckten Kernfassade behält jede
 *   Endwohnung mindestens 4,5–6 m freie Fassade (das Band vor dem Kern wird schmaler); an Fugenenden die größte Wohnung.
 */
export const TEILUNG_REVISION = 28;
/**
 * Erste Revision, in der `isFlipped` eines Laubengang-Eckabschnitts die Galerieseite des zweiten Arms trägt (Regel LG-7a).
 * Bleibt 9 (Zusammenführung 15.11.2026): ausgeliefert wurde nur Revision 4 (keine Laubengang-Eckabschnitte). Laubengang-Eckabschnitte
 * (LG4–6_corner) gibt es nur im Zweig Laubengang; dort tragen die Revisionen 9–12 die Galerieseite des zweiten Arms, 5–8 nicht. Der
 * Zweig Tiefe je Schenkel (Revisionen 5–6) hat keine Laubengang-Eckabschnitte gespeichert – seine gleich nummerierten Revisionen
 * fallen unter 9 und würden ohnehin neu abgeleitet. Ab 13 (Zusammenführung) gilt die Bedeutung wie ab 9.
 */
export const LG_CORNER_ARM_SIDE_REVISION = 9;

export interface PlanBlockInput {
  centerline: V[];
  /** Gelenk an einem flachen Knick (Dok. 68): Meshes und Linien werden zum Übergangsfeld geschert (mitre.ts); Teilung bleibt rechteckig */
  mitre?: Mitre;
  /** Vor-/Rücksprünge der plastischen Fassade (Dok. 68 §5.4, relief.ts), lokal zur geraden Mittellinie */
  relief?: Relief[];
  /** Gebäudetiefe (m); bei Tiefe je Schenkel die des ersten Segments */
  width: number;
  /** Tiefe je Mittellinien-Segment (Tiefe je Schenkel); fehlt = `width` überall */
  widths?: number[];
  typologyId: string;
  /** Provenienz der Teilung (Family-Variante); Standard '1' */
  variantId?: string;
  units: UnitType[];
  numberOfFloors: number;
  firstFloorHeight: number;
  floorHeight: number;
  floorFunctionIds: string[];
  startGable: boolean;
  endGable: boolean;
  blockIndex: number;
  buildingId: string;
  cfg: BlockPlanConfig;
  zOffset?: number;
  /** `isFlipped`: core on the other facade (+y / left of the centreline direction) */
  flipped?: boolean;
  /** Sides covered by abutting building parts up to a storey count (see Block.coveredSides) */
  covered?: { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[];
  /**
   * Verbund (Dok. 69 §8): gewünschte Kernmitte längs der Mittellinie (m ab ihrem Anfang) – dort stößt ein anderes Teil an die
   * Kernfassade (`flipped` wählt die Seite). Nur gerade Spänner-Abschnitte; der Kern rückt so weit wie möglich dorthin.
   */
  coreAt?: number;
  /**
   * Hotel/Wohnheim im Verbund (Nutzer 16.12.2026): verdeckte Strecken der Längsfassaden (m längs der Mittellinie, Seite +1 = links) –
   * dort stößt ein anderer Flügel an; dessen Mittelflur läuft als Querflur in den eigenen, die Reste werden Nebenräume
   */
  coveredRuns?: { side: 1 | -1; u0: number; u1: number }[];
  /**
   * Verbund (Dok. 69): Enden, die an ein anderes Teil stoßen (Fuge). Die Fassade dort liegt in einer Innenecke – wie an Ecke und
   * Giebel kommt die größte Wohnung an dieses Ende, damit ihre Fassade über die Innenecke hinaus reicht (Nutzer 30.11.2026)
   */
  jointEnds?: { start?: boolean; end?: boolean };
  /** Achsmaß des Stützenrasters bei Gewerbe im EG (m, Dok. 96); Vorgabe AXIS_GRID_M = 7,50 m, NRW 8,00 m */
  axisGridM?: number;
  /** Zimmerachse Hotel/Wohnheim aus dem Raumprogramm (m, Gebäudeeigenschaft `lodgingAxis`, 16.12.2026); fehlt = Richtwert der Nutzung */
  lodgingAxis?: number;
  /** Büro aus dem Raumprogramm mit Zellen/Kombibüros (Gebäudeeigenschaft `officeCells`): keine Open-Space-Zonen als Vorgabe */
  officeCells?: boolean;
  /** Achse der barrierefreien Zimmer aus dem Raumprogramm (m, `lodgingBfAxis`); fehlt = max(Richtwert, Achse + 0,80 m) */
  lodgingBfAxis?: number;
  /** Nebenteil eines zerlegten Hauses: Hotel-EG ohne Lobby (Gästezimmer) */
  lodgingNoLobby?: boolean;
  /** intern: in schiefen Ecken kein 4-Zi-Eckmuster (für die Ersatzteilung Teilung.alt) */
  noL4Skew?: boolean;
  /** intern: Punkthaus-Windrad mit höchstens 2 Zi in Feldern schmaler als 7,5 m (Ersatzteilung Teilung.alt) */
  pointNarrowCap?: boolean;
  /** intern: Eckmodul – diese Feldaufteilungen nicht wählen (PlanBlockResult.cornerSig; Ersatzteilung Teilung.alt) */
  excludeCorner?: string[];
  /**
   * Lärmwerte je Blockseite (Regel UMW-L12, noiseDivision.ts): eigene Angaben (Block.sideNoise) über den Werten des Umweltdienstes.
   * Ohne Angabe bzw. ohne laute und ruhigere Seite: Teilung wie bisher.
   */
  sideNoise?: SideNoiseMap;
  /**
   * Sonnenstunden je Blockseite (Regel BES-T1, sunDivision.ts, Block.sunSides): die dunkle Längsseite gilt für die Teilung wie die laute
   * Seite (dieselben Schalter noiseKeepTypes/noiseReport/noiseHoldMix/noiseMeasureOnly); Lärm geht vor. Ergebnis in Teilung.sun.
   */
  sunSides?: SunSides;
  /** Regel UMW-L12 im Eckmodul nur mit denselben Wohnungstypen wie die Teilung ohne Lärm (Wohnungsmix ±10 %, building.ts) */
  noiseKeepTypes?: boolean;
  /**
   * Regel UMW-L12 im Eckmodul: auch Kernlagen an der Außenfassade prüfen (und wählen, wenn sie weniger Wohnungen mit Schlafraum nur an
   * der lauten Seite ergeben) sowie 4-Zi mit ruhiger Fassade und eine Wohnung mehr/weniger messen (Teilung.noise). Nur für die Teilung,
   * die building.ts nach der Variantenwahl ablegt – die Probeläufe der Variantenwahl rechnen ohne diese Suchen (Rechenzeit).
   */
  noiseReport?: boolean;
  /**
   * Regel UMW-L12: Eckmodul ohne den Wechsel der Wohnungszahl bei sehr hohem Lärm (Teilung.noise.mixLeft) – für die Ersatzteilung mit
   * gehaltenem Wohnungsmix (building.ts)
   */
  noiseHoldMix?: boolean;
  /**
   * Regel UMW-L12: Teilung wie ohne Lärmwerte, Teilung.noise nur gemessen (Stufe 'none', Befund) – für die Ersatzteilung ohne Lärm
   * (building.ts): übernimmt das Gebäude sie, weil nur sie plant, bleiben Befund und Kennzahlen der Lärmregel erhalten
   */
  noiseMeasureOnly?: boolean;
}

export interface PlanBlockResult {
  meshDatas: MeshData[];
  /** detail lines (`lineDatas`) */
  lineDatas: LineData[];
  floorGFA: number;
  gfa: number;
  gia: number;
  nia: number;
  apartmentNia: number;
  units: { type: UnitType; area: number; floor: number }[];
  height: number;
  /** cores and unshrunk unit tiles (strip coordinates) – for access checks */
  layout: BlockLayout;
  /** verankerte Teilung (Kerne + Felder + Typ je Feld) in gebäude-lokalen Metern; fehlt bei generischen Blöcken */
  teilung?: Teilung;
  /** Eckmodul: Anzahl der Felder, die die Teilungsregeln A–D verletzen (0 = regelkonform); sonst 0 */
  cornerViolations: number;
  /** schiefe Ecke mit 4-Zi-L-Feld (Ersatzteilung ohne 4-Zi-Eckmuster nötig, siehe building.ts) */
  skewL4?: boolean;
  /** Eckmodul mit regelkonformer Teilung: Kennung der Feldaufteilung (divisionSignature) */
  cornerSig?: string;
  /** Regel UMW-L12: die Eckteilung mit Lärm hat andere Wohnungstypen als die ohne Lärm (Wohnungsmix prüfen, building.ts) */
  noiseTypesChanged?: boolean;
  /** Regel UMW-L12, Eckmodul: Wohnungstypen und geschätzte Schlafräume an der lauten Seite der Teilung ohne Lärm (Bezug für den Mix) */
  noiseBlind?: { types: UnitType[]; loudBedrooms: number };
}

export function blockHeight(floors: number, firstFloorHeight: number, floorHeight: number): number {
  if (floors <= 0) return 0;
  return firstFloorHeight + (floors - 1) * floorHeight;
}

/** Tiefe je Mittellinien-Segment: eine Zahl gilt für alle Segmente, fehlende Einträge erben die letzte Tiefe */
export function segmentDepths(ws: number | readonly number[], segments: number): number[] {
  const list = typeof ws === 'number' ? [ws] : ws.length ? ws : [13];
  return Array.from({ length: Math.max(0, segments) }, (_, i) => list[Math.min(i, list.length - 1)]);
}

function buildStrips(cl: V[], ws: number | readonly number[], cfg: BlockPlanConfig, startGable: boolean, endGable: boolean): Strip[] {
  const t = cfg.outerWallThickness;
  const half = cfg.coreSeparatingWallThickness / 2;
  const strips: Strip[] = [];
  const m = cl.length - 1;
  const depth = segmentDepths(ws, m);
  // per inner vertex j (1…m−1): signed turn → reach of the corner along both arms (w/2 / |sin θ|) and the cut slope.
  // Corners flatter than 30° / sharper than 150° keep the square cut (cot θ would explode).
  // Tiefe je Schenkel: der Strip vor dem Knick reicht um die halbe Tiefe des FOLGENDEN Schenkels über den Knick (bis an dessen
  // Außenfassade), der Strip danach beginnt um die halbe Tiefe des VORIGEN hinter dem Knick (an dessen Innenfassade) – die Ecke
  // bleibt eine saubere Gehrung ohne Versatz
  const joint = (j: number) => {
    const d0 = norm(sub(cl[j], cl[j - 1]));
    const d1 = norm(sub(cl[j + 1], cl[j]));
    const sn = d0.x * d1.y - d0.y * d1.x;
    const cs = dot(d0, d1);
    const wIn = depth[j - 1];
    const wOut = depth[j];
    if (Math.abs(sn) < 0.5) return { reachEnd: wOut / 2, reachStart: wIn / 2, kEnd: 0, kStart: 0 };
    return { reachEnd: wOut / 2 / Math.abs(sn), reachStart: wIn / 2 / Math.abs(sn), kEnd: cs / sn, kStart: -cs / sn };
  };
  for (let i = 0; i < m; i++) {
    const a = cl[i];
    const b = cl[i + 1];
    const segLen = dist(a, b);
    if (segLen < 1e-6) continue;
    const dir = norm(sub(b, a));
    const jStart = i > 0 ? joint(i) : null;
    const jEnd = i < m - 1 ? joint(i + 1) : null;
    const startOff = jStart ? jStart.reachStart : 0;
    const endExt = jEnd ? jEnd.reachEnd : 0;
    const len = segLen - startOff + endExt;
    if (len <= 1e-6) continue;
    strips.push({
      origin: add(a, mul(dir, startOff)),
      dir,
      len,
      w: depth[i],
      startFace: i === 0 ? (startGable ? t : half) : 0,
      endFace: i === m - 1 ? (endGable ? t : half) : t,
      k0: jStart?.kStart ?? 0,
      k1: jEnd?.kEnd ?? 0,
    });
  }
  return strips;
}

/**
 * Shear of the cross line at strip x: only the strip ends (and their end walls) follow an oblique cut; every cross line
 * in between stays square to the facade, so stair cores and separating walls are rectangular and the first/last unit
 * takes up the angle as a trapezoid (rule E5, Nutzer 11.11.2026 „diagonaler Schnitt durch den Flügel“ – a shear
 * interpolated along the whole strip tilted every cross wall by a few degrees).
 */
function shearAt(s: Strip, x: number): number {
  if (s.k0 && x <= s.startFace + 1e-6) return s.k0;
  if (s.k1 && x >= s.len - s.endFace - 1e-6) return s.k1;
  return 0;
}

function stripPoint(s: Strip, x: number, y: number): V {
  const n = perp(s.dir);
  const k = shearAt(s, x);
  return add(add(s.origin, mul(s.dir, x + y * k)), mul(n, y));
}

/** Konstruktionsraster des Büro-Skelettbaus (Dok. 121 „Skelettbau“): Achsabstand der Stützen längs (6 Ausbauachsen à 1,35 m) */
export const OFFICE_BAY = 8.1;
const OFFICE_AXIS = 1.35;
/** Stützenquerschnitt (Stahlbeton, m) */
export const OFFICE_COLUMN = 0.3;
/** Rettungsweg (MBO § 35: ≤ 35 m von jeder Stelle eines Aufenthaltsraums): längs bis zum Kern höchstens 28 m – dazu quer bis zur Fassade
 *  rund 6 m und die Hälfte der Kernlänge; Kerne höchstens doppelt so weit voneinander */
const OFFICE_CORE_REACH = 28;
/** Plattenfläche je Kern, ab der der Kern zwei Felder lang wird (WC nach ASR A4.1 für > 50 Beschäftigte je Geschlecht) */
const OFFICE_CORE_SERVES = 1100;

/** Knick am Ende von Strip k (Winkel, U): Drehsinn (+1 links) und folgender Strip; null bei geradem Weiterlauf oder Ende */
function stripTurn(strips: readonly Strip[], k: number): { sign: number; next: Strip } | null {
  const st = strips[k], nx = strips[k + 1];
  if (!st || !nx) return null;
  const sn = st.dir.x * nx.dir.y - st.dir.y * nx.dir.x;
  return Math.abs(sn) < 0.5 ? null : { sign: Math.sign(sn), next: nx };
}

/**
 * Knoten eines Winkels im Skelettbau: die Gänge und die Mittelzone des folgenden Arms laufen durch die Arbeitszone des Strips auf der
 * Seite der Drehung bis zu dessen Flur bzw. Mittelzone (sonst endete der Flur des zweiten Arms an einer Bürozone). Bereiche längs (x im
 * Strip) mit der Zonenart des Arms; null, wenn y0…y1 nicht die Arbeitszone auf der Drehseite ist.
 */
/** Handel/Gastronomie (OfficeSpec.open): offene Zonen im gerade geplanten Abschnitt – gesetzt je Aufruf der Abschnittsplanung */
let OFFICE_OPEN = false;
/** nur Handel/Gastronomie bzw. erzwungen: offene Zonen auch an Knicken (Büro behält dort die Flurstruktur, Ausbau Open Space) */
let OFFICE_OPEN_TRADE = false;
/** Trapez-Bürohaus (officeTrapez.ts): Großraum mit Kern in der Mitte erzwingen, solange gesetzt (generate.ts, synchron) */
let OFFICE_OPEN_FORCE = false;
export function withOfficeOpen<T>(fn: () => T): T {
  const prev = OFFICE_OPEN_FORCE;
  OFFICE_OPEN_FORCE = true;
  try { return fn(); } finally { OFFICE_OPEN_FORCE = prev; }
}
// Büro-Open-Space (Nutzer 17.12.2026): Kern in der Mittelzone wie beim Trapez-Bürohaus – ab 13,50 m lichter Tiefe 4 Achsen Mittelzone,
// der Durchgangskern (5,35 m) liegt ganz innen, man geht auf beiden Seiten an ihm vorbei, und er bleibt im Staffelgeschoss innerhalb
// der zurückgesetzten Fassade (vorher 3 m Mittelzone, der 6,7 m tiefe Kern stand an der Fassade)
const officeZonesFp = (y0: number, y1: number, eb = 0) => officeZones(y0, y1, eb, OFFICE_OPEN, OFFICE_OPEN_FORCE || (OFFICE_OPEN && !OFFICE_OPEN_TRADE));

function officeKnotLanes(strips: readonly Strip[], st: Strip, y0: number, y1: number, yIn: (st: Strip) => [number, number], eb = 0): { x0: number; x1: number; kind: OfficeZoneKind }[] | null {
  const k = strips.indexOf(st);
  const turn = stripTurn(strips, k);
  if (!turn) return null;
  const [j0, j1] = yIn(st);
  const zs = officeZonesFp(j0, j1, eb).zones;
  const tz = turn.sign > 0 ? zs[zs.length - 1]! : zs[0]!;
  if (Math.abs(tz.y0 - y0) > 1e-6 || Math.abs(tz.y1 - y1) > 1e-6) return null;
  const cx = st.len - turn.next.w / 2;
  const [n0, n1] = yIn(turn.next);
  return officeZonesFp(n0, n1, eb).zones
    .filter((q) => q.kind !== 'Work')
    .map((q) => {
      const a = cx - turn.sign * q.y0, b = cx - turn.sign * q.y1;
      return { x0: Math.min(a, b), x1: Math.max(a, b), kind: q.kind };
    });
}

/**
 * Büro im Skelettbau (Dok. 121 „Bürotypologien und Skelettbau“, Nutzer 14.12.2026): Kerne und Stützen einer durchgehenden Platte.
 * - Kerne eine Achse lang (8,10 m) auf dem Konstruktionsraster: in der Mittelzone (Kombi, Open Space, ≥ 4,05 m breit) mittig, sonst als
 *   Kernbucht in einer Arbeitszone (Zweibund); im Knoten eines Winkels in der Mittelzone bzw. im inneren Eckfeld (dunkle Innenecke) –
 *   die Gänge beider Arme treffen sich daneben.
 * - Zahl und Lage nach dem Rettungsweg: freies Ende ≤ 28 m vom nächsten Kern, Kerne ≤ 56 m auseinander (Weg ≤ 35 m mit Querweg).
 * - Stützen 30 × 30 cm im Achsabstand 8,10 m längs; quer in der Fassadenebene und an den Grenzen der Arbeitszonen zu Flur bzw.
 *   Mittelzone (Spannweiten 4–8 m, Flachdecke); keine Stützen in Kernen.
 */
function officeSkeletonOf(strips: readonly Strip[], yIn: (st: Strip) => [number, number], ringHalf: 'stair' | 'sanitary' | null = null, coreless = false, hochhaus = false, minCores = 1, eb = 0): { cores: { strip: Strip; x0: number; x1: number; y0: number; y1: number; san?: boolean }[]; columns: { strip: Strip; x0: number; x1: number; y0: number; y1: number }[] } {
  type R = { strip: Strip; x0: number; x1: number; y0: number; y1: number; san?: boolean };
  const cores: R[] = [];
  const columns: R[] = [];
  const Z = strips.map((st) => { const [i0, i1] = yIn(st); return { i0, i1, ...officeZonesFp(i0, i1, eb) }; });
  const midOf = (k: number) => {
    const m = Z[k]!.zones.find((z) => z.kind === 'Middle');
    return m && m.y1 - m.y0 >= 3 * OFFICE_AXIS - 1e-6 ? m : null;
  };
  /** Kern um xc: Mittelzone, sonst Kernbucht in der Arbeitszone auf Seite side (−1: y0) */
  const coreAt = (k: number, xc: number, side: number, bays = 1): R => {
    const st = strips[k]!;
    const m = midOf(k);
    // zweites Feld (Kernmuster 1 × 2 Felder, ASR A4.1: mehr WC) zum längeren freien Ende hin
    const xb = st.len - st.endFace;
    const ext = bays > 1 ? (xc + OFFICE_BAY * 1.5 <= xb + 1e-6 ? 1 : -1) : 0;
    const x0 = xc - OFFICE_BAY / 2 + (ext < 0 ? -OFFICE_BAY : 0), x1 = xc + OFFICE_BAY / 2 + (ext > 0 ? OFFICE_BAY : 0);
    if (m) {
      // Durchgangskern (officeCore.ts) über die ganze Mittelzone, sonst auf volle Ausbaumodule
      const mw = m.y1 - m.y0;
      // höchstens 4 Achsen (5,40 m) breit: breite Mittelzonen (Punkthaus) behalten Flächen an den Kernenden;
      // schmaler als 5,40 m: über die ganze Mittelzone (kein Spalt zwischen Kern- und Zonenwand – sonst zwei Wände dicht nebeneinander)
      const cd0 = Math.min(mw, Math.max(CORE_THROUGH_MIN, 4 * OFFICE_AXIS));
      // Reste unter 3 m je Seite sind keine Räume, sondern Streifen zwischen Kern und Flur – der Vorraum erreicht dann keinen Flur
      // (Punkthaus 19 × 18: alle Büros unerreichbar, Nutzer 15.12.2026); dann über die ganze Mittelzone
      const cd = (mw - cd0) / 2 < 3 ? mw : cd0;
      const yc = (m.y0 + m.y1) / 2;
      return { strip: st, x0, x1, y0: yc - cd / 2, y1: yc + cd / 2 };
    }
    const zs = Z[k]!.zones;
    const w = side > 0 ? zs[zs.length - 1]! : zs[0]!;
    return { strip: st, x0, x1, y0: w.y0, y1: w.y1 };
  };
  // Seite der Kernbuchten: zur Drehung hin (Hofseite; Blockrand-Referenz Dok. 121, Nutzer 14.12.2026 – die Straßenfassade bleibt
  // durchgehend Arbeitsplatz, die schlechter belichtete Hofreihe nimmt Kerne und Nebenräume)
  const turnSum = strips.reduce((s, _, k) => s + (stripTurn(strips, k)?.sign ?? 0), 0);
  const bucht = turnSum > 0 ? 1 : turnSum < 0 ? -1 : -1;
  /**
   * Ringhälfte mit Sanitärecken (Blockrand, Dok. 121): die Innenecken nehmen WC-Anlagen und Schacht statt Treppen; die Treppen stehen in
   * der anderen Hälfte an deren Innenecken. Kerne dieser Hälfte nach dem Rettungsweg über die ganze Kette: von den Treppen der
   * Nachbarhälfte (je eine Schenkellänge vor den Enden) ≤ 56 m Abstand – beim quadratischen Hof ein Kern in der Mitte des Gegenflügels.
   */
  const chainCores = new Map<number, number[]>();
  if (ringHalf === 'sanitary') {
    // Bogenlänge längs der Mittellinie: Strips überlappen im Knoten (Anfang hinter dem Knoten um die halbe Tiefe des vorigen Arms
    // versetzt, Ende um die halbe Tiefe des folgenden verlängert)
    const startOff = strips.map((st, k) => (k > 0 && stripTurn(strips, k - 1) ? strips[k - 1]!.w / 2 : 0));
    const endExt = strips.map((st, k) => (stripTurn(strips, k) ? strips[k + 1]!.w / 2 : 0));
    const seg = strips.map((st, k) => st.len + startOff[k]! - endExt[k]!);
    const A: number[] = [];
    seg.reduce((acc, l, i) => ((A[i] = acc), acc + l), 0);
    const S = seg.reduce((acc, l) => acc + l, 0);
    // Treppen der Nachbarhälfte: an deren Innenecken, je eine Schenkellänge vor den Enden (gespiegelt)
    const d0 = seg[0]!, d1 = seg[seg.length - 1]!;
    const G = S + d0 + d1;
    const n = Math.max(1, Math.ceil(G / (2 * OFFICE_CORE_REACH) - 1e-9) - 1);
    for (let j = 1; j <= n; j++) {
      const sc = Math.min(Math.max(-d0 + (j * G) / (n + 1), 0), S - 1e-6);
      const k = Math.max(0, A.findIndex((o, i) => sc >= o && sc < o + seg[i]!));
      (chainCores.get(k) ?? chainCores.set(k, []).get(k)!).push(sc - A[k]! - startOff[k]!);
    }
  }
  strips.forEach((st, k) => {
    const xa = st.startFace;
    const xb = st.len - st.endFace;
    if (xb - xa < 6) return;
    const turn = stripTurn(strips, k);
    const prev = k > 0 ? stripTurn(strips, k - 1) : null;
    const mine: R[] = [];
    // Knotenkern am Ende
    let endCore: number | null = null;
    if (turn) {
      const cx = st.len - turn.next.w / 2;
      if (midOf(k)) {
        mine.push(coreAt(k, cx, bucht));
        endCore = cx;
      } else if (ringHalf === 'sanitary') {
        // Sanitärecke: WC D/H und Schacht im inneren Eckfeld, kein Treppenraum (zählt nicht für den Rettungsweg)
        const lanes = officeKnotLanes(strips, st, ...((): [number, number] => { const zs = Z[k]!.zones; const tz = turn.sign > 0 ? zs[zs.length - 1]! : zs[0]!; return [tz.y0, tz.y1]; })(), yIn, eb) ?? [];
        const lane0 = Math.min(...lanes.map((l) => l.x0), cx);
        const x0 = st.len - turn.next.w;
        const zs = Z[k]!.zones;
        const tz = turn.sign > 0 ? zs[zs.length - 1]! : zs[0]!;
        if (lane0 - x0 >= 4 * OFFICE_AXIS - 1e-6) mine.push({ strip: st, x0, x1: lane0, y0: tz.y0, y1: tz.y1, san: true });
      } else {
        // Zweibund: inneres Eckfeld zwischen Innenecke und dem Gang des folgenden Arms
        const lanes = officeKnotLanes(strips, st, ...((): [number, number] => { const zs = Z[k]!.zones; const tz = turn.sign > 0 ? zs[zs.length - 1]! : zs[0]!; return [tz.y0, tz.y1]; })(), yIn, eb) ?? [];
        const lane0 = Math.min(...lanes.map((l) => l.x0), cx);
        const x0 = st.len - turn.next.w; // Innenecke (rechter Winkel)
        const zs = Z[k]!.zones;
        const tz = turn.sign > 0 ? zs[zs.length - 1]! : zs[0]!;
        if (lane0 - x0 >= 4 * OFFICE_AXIS - 1e-6) {
          mine.push({ strip: st, x0, x1: lane0, y0: tz.y0, y1: tz.y1 });
          endCore = (x0 + lane0) / 2;
        }
      }
    }
    // Kern des vorigen Knotens (liegt im vorigen Strip, hinter dem Anfang dieses Strips)
    const startCore = prev && cores.some((c) => c.strip === strips[k - 1] && !c.san) ? -strips[k - 1]!.w / 2 : null;
    // freie Strecken nach dem Rettungsweg füllen
    const add: number[] = [];
    const a = startCore ?? xa, b = endCore ?? xb;
    const d = b - a;
    if (coreless) { /* Ringglied ohne eigenen Kern */ }
    else if (ringHalf === 'sanitary') add.push(...(chainCores.get(k) ?? []));
    else if (startCore === null && endCore === null) {
      // über 60 m (MHHR 4.2.1) mindestens zwei Sicherheitstreppenräume je Geschoss
      const n = Math.max(strips.length === 1 ? minCores : 1, Math.ceil(d / (2 * OFFICE_CORE_REACH) - 1e-9));
      for (let j = 0; j < n; j++) add.push(a + ((j + 0.5) * d) / n);
    } else if (startCore === null || endCore === null) {
      const n = d > OFFICE_CORE_REACH + 1e-6 ? Math.ceil(d / (2 * OFFICE_CORE_REACH) - 0.5 - 1e-9) : 0;
      const g = d / (n + 0.5);
      for (let j = 1; j <= n; j++) add.push(endCore !== null ? b - j * g : a + j * g);
    } else {
      const n = Math.max(0, Math.ceil(d / (2 * OFFICE_CORE_REACH) - 1e-9) - 1);
      for (let j = 1; j <= n; j++) add.push(a + (j * d) / (n + 1));
    }
    // Kerngröße nach Belegung (Dok. 121 Kernmuster): mehr als etwa 1.100 m² Platte je Kern (≈ 100 Beschäftigte, 50 je Geschlecht nach
    // ASR A4.1) → Kern über zwei Felder
    const [i0k, i1k] = [Z[k]!.i0, Z[k]!.i1];
    const served = ((b - a) * (i1k - i0k)) / Math.max(1, add.length + mine.length);
    // Hochhaus (Nutzer 15.12.2026): zwei Felder – Sicherheitstreppenraum, Feuerwehraufzug + Aufzug mit Vorraum und die WC-Anlage mit
    // eigenem Vorraum (officeCore.hochhausCoreFit, flach)
    const bays = hochhaus || served > OFFICE_CORE_SERVES ? 2 : 1;
    for (const x of add) {
      // auf das Konstruktionsraster (Achsfeld ab dem Strip-Anfang)
      let xc = xa + Math.round((x - xa - OFFICE_BAY / 2) / OFFICE_BAY) * OFFICE_BAY + OFFICE_BAY / 2;
      xc = Math.min(Math.max(xc, xa + OFFICE_BAY / 2), xb - OFFICE_BAY / 2);
      const clash = (x: number) => mine.some((c) => x > c.x0 - OFFICE_BAY / 2 && x < c.x1 + OFFICE_BAY / 2);
      if (clash(xc)) {
        // Ringhälfte mit Sanitärecken: die Treppe trägt den Rettungsweg – ein Feld neben die Sanitärecke rücken statt entfallen
        if (ringHalf !== 'sanitary') continue;
        const alt = [xc - OFFICE_BAY, xc + OFFICE_BAY, xc - 2 * OFFICE_BAY, xc + 2 * OFFICE_BAY].find((x) => x >= xa + OFFICE_BAY / 2 - 1e-6 && x <= xb - OFFICE_BAY / 2 + 1e-6 && !clash(x));
        if (alt === undefined) continue;
        xc = alt;
      }
      mine.push(coreAt(k, xc, bucht, bays));
    }
    cores.push(...mine);
    // Stützen: Reihen quer (Fassade, Grenzen der Arbeitszonen), Achsen längs
    const zs = Z[k]!.zones;
    const h = OFFICE_COLUMN / 2;
    const rows = [Z[k]!.i0 + h, Z[k]!.i1 - h];
    for (let i = 1; i < zs.length; i++) {
      const lo = zs[i - 1]!, hi = zs[i]!;
      if (lo.kind === 'Work' && hi.kind !== 'Work') rows.push(lo.y1 - h);
      else if (lo.kind !== 'Work' && hi.kind === 'Work') rows.push(hi.y0 + h);
    }
    const xs: number[] = [];
    for (let x = xa; x <= xb + 1e-6; x += OFFICE_BAY) xs.push(x);
    // Rest am Ende: unter 3 m rückt die letzte Achse an das Ende (kein Stützenpaar dicht nebeneinander), sonst eine Achse mehr
    if (xb - xs[xs.length - 1]! > 1) { if (xb - xs[xs.length - 1]! < 3 && xs.length > 1) xs[xs.length - 1] = xb; else xs.push(xb); }
    for (const x0 of xs) {
      if (st.startFace === 0 && x0 < 0.5) continue; // Anfang hinter einem Knoten: die Stützen stehen im vorigen Strip
      const x = Math.min(Math.max(x0, xa + h), xb - h);
      for (const y of rows) {
        if (mine.some((c) => x > c.x0 - 0.2 && x < c.x1 + 0.2 && y > c.y0 - 0.2 && y < c.y1 + 0.2)) continue;
        columns.push({ strip: st, x0: x - h, x1: x + h, y0: y - h, y1: y + h });
      }
    }
  });
  return { cores, columns };
}

function pushBox(mesh: Mesh, s: Strip, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6 || z1 - z0 < 1e-6) return;
  const base = mesh.positions.length / 3;
  // both ends sheared (a very short strip behind an obtuse corner): the start cut must not pass the end cut on either
  // long side – else the box is a bow tie; that side then ends in a point (triangle)
  const at0 = (y: number): V => (x0 + y * shearAt(s, x0) > x1 + y * shearAt(s, x1) ? stripPoint(s, x1, y) : stripPoint(s, x0, y));
  const corners = [at0(y0), stripPoint(s, x1, y0), stripPoint(s, x1, y1), at0(y1)];
  for (const z of [z0, z1]) for (const c of corners) mesh.positions.push(round(c.x), round(c.y), round(z));
  const q = (a: number, b: number, c: number, d: number) => mesh.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
  q(3, 2, 1, 0); // bottom
  q(4, 5, 6, 7); // top
  q(0, 1, 5, 4);
  q(1, 2, 6, 5);
  q(2, 3, 7, 6);
  q(3, 0, 4, 7);
}

/** closed rectangle outline of a strip at height z as flat [x, y, z, …] */
function stripOutline(s: Strip, z: number): number[] {
  const w = s.w;
  const c = [stripPoint(s, 0, -w / 2), stripPoint(s, s.len, -w / 2), stripPoint(s, s.len, w / 2), stripPoint(s, 0, w / 2)];
  return [...c, c[0]].flatMap((p) => [round(p.x), round(p.y), round(z)]);
}

/** Umriss eines Strukturkerns: Rechteck, mit Aufsatz (Eckkern) das Fünfeck */
function coreOutline(k: { quad: V[]; annex?: V[] }): V[] {
  if (!k.annex) return k.quad;
  const R = (q: V[]) => [[...q.map((p) => [p.x, p.y] as [number, number]), [q[0]!.x, q[0]!.y] as [number, number]]];
  try {
    const u = polygonClipping.union(R(k.quad) as never, R(k.annex) as never);
    if (u.length === 1) return u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
  } catch { /* Rechteck */ }
  return k.quad;
}

function props(p: Partial<MeshProperties> & { type: MeshType; buildingId: string; blockIndex: number }): MeshProperties {
  return {
    type: p.type,
    grossFloorArea: round(p.grossFloorArea ?? 0, 3),
    grossInternalArea: round(p.grossInternalArea ?? 0, 3),
    netInternalArea: round(p.netInternalArea ?? 0, 3),
    footprintArea: round(p.footprintArea ?? 0, 3),
    facadeArea: round(p.facadeArea ?? 0, 3),
    numberOfFloors: p.numberOfFloors ?? 0,
    floorIndex: p.floorIndex ?? -1,
    unitIndex: p.unitIndex ?? -1,
    unitTypeName: p.unitTypeName ?? null,
    buildingId: p.buildingId,
    blockIndex: p.blockIndex,
    ...(p.useId !== undefined ? { useId: p.useId } : {}),
    ...(p.escapeRoute !== undefined ? { escapeRoute: round(p.escapeRoute, 2) } : {}),
    ...(p.deadEnd !== undefined ? { deadEnd: round(p.deadEnd, 2) } : {}),
    ...(p.workplaces !== undefined ? { workplaces: round(p.workplaces, 2) } : {}),
    ...(p.officeForm !== undefined ? { officeForm: p.officeForm } : {}),
    ...(p.officeAxis !== undefined ? { officeAxis: round(p.officeAxis, 1) } : {}),
    ...(p.noCore ? { noCore: true } : {}),
    ...(p.officeCorner ? { officeCorner: true } : {}),
    ...(p.lodgingCorner ? { lodgingCorner: true } : {}),
    ...(p.lodgingStruct ? { lodgingStruct: true } : {}),
    ...(p.corridorDir !== undefined ? { corridorDir: round(p.corridorDir, 1) } : {}),
    ...(p.dark ? { dark: true } : {}),
    ...(p.coreAnnex ? { coreAnnex: true } : {}),
    ...(p.cornerCommon ? { cornerCommon: true } : {}),
    ...(p.cornerKnot ? { cornerKnot: true } : {}),
  };
}

const area = (p: Piece) => (p.x1 - p.x0) * (p.y1 - p.y0);
const EPS = 1e-6;
/** Minimum contact length between a unit and its core (door + reveal). */
// 1,25 statt 1,0 (12.11.2026, Dok. 41): der Grundrissgenerator verlangt für die Wohnungstür mindestens 1,125 m Kontakt
// zum Podest (Tür + Leibungen); mit 1,0 m blieben Vierspänner mit zwei kleinen Wohnungen vor dem Kern ohne Eingang
const DOOR = 1.25;
/** Maximum units per floor that one core can serve with the left/right × front/back arrangement. */
const UNITS_PER_CORE = 4;

interface Core {
  strip: Strip;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Sanitärkern ohne Treppe (Blockrand-Ecke, Büro) */
  san?: boolean;
}

interface BlockLayout {
  cores: Core[];
  /** touching tiles (walls not yet subtracted) per unit, in unit order */
  tiles: Piece[][];
  /** apartment pieces with the separating/shaft walls subtracted (shrunk), per unit – the analytical geometry
   * (areas, wall thicknesses); the display meshes may extend to the facade (Mittellinien-Modell) */
  apt?: Piece[][];
}

/** Rechteck in Strip-Koordinaten → Polygon in gebäude-lokalen Metern (4 Ecken gegen den Uhrzeigersinn). */
function rectToBuilding(strip: Strip, x0: number, x1: number, y0: number, y1: number): TeilungPt[] {
  const c = [stripPoint(strip, x0, y0), stripPoint(strip, x1, y0), stripPoint(strip, x1, y1), stripPoint(strip, x0, y1)];
  return c.map((p) => ({ x: round(p.x), y: round(p.y) }));
}

const centroidOf = (poly: TeilungPt[]): TeilungPt => {
  const n = poly.length || 1;
  return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
};

/**
 * Mittelgang (Dok. 63): Giebelspänner des Grundrissgenerators (RFC 022, layout.ts giebelSteps) als Teilung eines geraden Abschnitts.
 * Kern mittig an der Fassade y0, daneben je eine Wohnung im Nordband (bis zur Flurkante), Flur 1,50 m quer zur Tiefe; gegenüber an
 * beiden Abschnittsenden je eine Wohnung über Südband und Flurband (der Flur endet an ihrer Trennwand) und dazwischen m einseitige
 * Wohnungen am Flur. Felder in derselben Lage wie die Slots des Generators, sonst trägt sein Giebelspänner-Gerüst die Teilung nicht.
 * Reihenfolge der Kacheln: Nord links, Ende Anfang, Mitte 1 … m, Ende Schluss, Nord rechts. null, wenn Tiefe oder Länge nicht reichen.
 */
/** schmalste Endwohnung am Mittelgang ohne Giebel (m): Mindestbreite einer Wohnung im Generator (design.unit.minWidth 4,50 m, gemessen
 *  im Armrahmen 0,20 m weiter innen als die Engine) plus Rasterreserve */
const MG_END_MIN_W = 4.8;
/** längste Nordwohnung am Giebel neben dem Kern (m) */
const MG_NORTH_MAX_L = 11;
/** Breiten der Mittelgang-Ersatzteilungen relativ zur ersten Teilung (Kette Teilung.alt, höchstens drei versucht der Server) */
const MG_ALT_END_SCALES = [1.15, 0.88, 1.3];

function layoutMittelgang(st: Strip, y0: number, y1: number, coreW: number, coreD: number, startGable: boolean, endGable: boolean, scale = 1, minNorthGable = 0, coreShift = 0, thru = true): (BlockLayout & { corridor: Piece; types: UnitType[] }) | null {
  const mg = sharedMittelgang();
  // Flur bis an den Giebel (Nutzer 18.12.2026); im Hochhaus nicht – der Stichflur bis zum Giebel überschritte bei Weg A die 15 m
  const tS = startGable && thru;
  const tE = endGable && thru;
  const xa = st.startFace;
  const xb = st.len - st.endFace;
  const L = xb - xa;
  const nE = y0 + Math.max(coreD, mg.northMin);
  const cE = nE + mg.corridor;
  const SB = y1 - cE;
  const ED = y1 - nE;
  if (SB < mg.southMin - 1e-6) return null;
  // Messreihe 20.11.2026 (Generator): einseitige Wohnungen am Flur plant er als 1 Zi (2-Zi-Felder 5,5–6,8 × 7,8–9,8 m blieben ohne
  // Grundriss; auch sein freier Giebelspänner legt dort 1 Zi), die großen Wohnungen liegen an den Giebeln (über Eck) und neben dem
  // Kern. Breiten: 1 Zi nach seiner Nennfläche, Giebelwohnung nach der 3-Zi-Fläche; `scale` für die Ersatzteilungen (Teilung.alt)
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const wS = clamp((UNIT_SIZES.Studio.nominal / SB) * scale, MG_END_MIN_W, 6.5);
  // Nutzer 18.12.2026 („Lange Flure bei den Giebelwohnungen vermeiden“): an einem Giebel läuft der Flur bis zur Fassade, die
  // Giebelwohnung liegt nur im Südband (Eingang vom Flur) – Breite nach ihrer Tiefe SB statt über Süd- und Flurband
  let gs = startGable ? clamp((UNIT_SIZES['1-bed'].nominal / (tS ? SB : ED)) * scale, 6, 8) : clamp((UNIT_SIZES.Studio.nominal / ED) * scale, MG_END_MIN_W, 6);
  let ge = endGable ? clamp((UNIT_SIZES['1-bed'].nominal / (tE ? SB : ED)) * scale, 6, 8) : clamp((UNIT_SIZES.Studio.nominal / ED) * scale, MG_END_MIN_W, 6);
  // der Flur braucht Platz für den Kern, je 2 m Flur neben ihm und mindestens eine Flurwohnung: sonst die Endwohnungen schmaler
  const need = Math.max(coreW + 2 * mg.entryBeyondCore, wS) + 0.05;
  if (L - gs - ge < need) {
    const lo = (g: boolean) => (g ? 6 : MG_END_MIN_W);
    const room = L - need;
    const k = Math.max(0, Math.min(1, (room - lo(startGable) - lo(endGable)) / Math.max(1e-6, gs - lo(startGable) + ge - lo(endGable))));
    gs = lo(startGable) + (gs - lo(startGable)) * k;
    ge = lo(endGable) + (ge - lo(endGable)) * k;
    if (L - gs - ge < need - 0.05) return null;
  }
  let m = Math.max(1, Math.round((L - gs - ge) / wS));
  if (m > 1 && (L - gs - ge) / m < MG_END_MIN_W - 1e-6) m--;
  const wMid = (L - gs - ge) / m;
  // Kern in der Mitte des Flurs; mit einer Haustrennwand an nur einem Ende rückt er an dieses Ende (2 m Flur daneben): die
  // durchgesteckte Eckwohnung dort bleibt klein, die Nordwohnung am Giebel hat Giebelfenster (Messreihe 20.11.2026: mittig wurden die
  // Eckwohnungen 4–5-Zi-Felder von 8–10 × 16–17 m ohne Grundriss)
  // (die Nordwohnung am Giebel höchstens MG_NORTH_MAX_L lang – länger wurde sie ein 4-Zi-Feld 15,5 × 6,0 m ohne Grundriss)
  const cx0 = startGable === endGable
    ? xa + gs + (L - gs - ge - coreW) / 2
    : startGable
      ? Math.min(xb - ge - mg.entryBeyondCore - 0.05 - coreW, Math.max(xa + gs + mg.entryBeyondCore + 0.05, xa + MG_NORTH_MAX_L))
      : Math.max(xa + gs + mg.entryBeyondCore + 0.05, Math.min(xb - ge - mg.entryBeyondCore - 0.05 - coreW, xb - MG_NORTH_MAX_L - coreW));
  // Dok. 78 G3 (Hochhauskern 9,40 m): die Nordwohnung am Giebel neben dem Kern mindestens minNorthGable breit (8,10 m planten nicht,
  // 8,80 m planten – Messung 24.11.2026); der Kern rückt dafür zum anderen Ende, solange der Flur dort reicht
  let cxA = cx0;
  if (minNorthGable > 0) {
    if (startGable && cxA - xa < minNorthGable) cxA = Math.min(xa + minNorthGable, xb - ge - mg.entryBeyondCore - 0.05 - coreW);
    if (endGable && xb - (cxA + coreW) < minNorthGable) cxA = Math.max(xb - minNorthGable - coreW, xa + gs + mg.entryBeyondCore + 0.05);
  }
  // Dok. 81 §11: Kern K1-M um den Versatz seines Durchgangs gerückt (der Generator spiegelt ihn, bis der Durchgang zur Flurmitte zeigt)
  cxA += coreShift;
  if (minNorthGable > 0 && ((startGable && cxA - xa < minNorthGable - 1e-6) || (endGable && xb - (cxA + coreW) < minNorthGable - 1e-6))) return null;
  const cx1 = cxA + coreW;
  if (cxA - (xa + gs) < mg.entryBeyondCore - 1e-6 || xb - ge - cx1 < mg.entryBeyondCore - 1e-6) return null;
  const piece = (x0: number, x1: number, ya: number, yb: number): Piece => ({ strip: st, x0, x1, y0: ya, y1: yb });
  // Ende ohne Giebel (Haustrennwand): Nordwohnung und Endwohnung als eine durchgesteckte Wohnung um das Flurende (Nord- und Südfassade)
  // – eine reine Nordwohnung plant der Generator nicht (Regel D-04, Messreihe 20.11.2026: 2 Zi 7,4 × 6,0 m ohne Grundriss)
  const tiles: Piece[][] = [];
  const types: UnitType[] = [];
  // Nordband am Giebel länger als MG_NORTH_MAX_L (Flur bis zum Giebel, Kern mittig): zwei Wohnungen – Giebelwohnung über Eck und
  // Wohnung am Kern, beide vom Flur aus; eine 15–18 m lange Nordwohnung bekam eine Diele von über 20 m² (Messung 18.12.2026)
  const northSplit = (a: number, b: number): [number, number][] => (thru && b - a > MG_NORTH_MAX_L ? [[a, a + (b - a) / 2], [a + (b - a) / 2, b]] : [[a, b]]);
  if (startGable) {
    const ns = northSplit(xa, cxA);
    tiles.push(...ns.map(([a, b]) => [piece(a, b, y0, nE)]), [piece(xa, xa + gs, tS ? cE : nE, y1)]);
    types.push(...ns.map(() => '1-bed' as UnitType), '1-bed');
  } else {
    tiles.push([piece(xa, cxA, y0, nE), piece(xa, xa + gs, nE, y1)]);
    types.push('2-bed');
  }
  for (let i = 0; i < m; i++) {
    tiles.push([piece(xa + gs + i * wMid, i === m - 1 ? xb - ge : xa + gs + (i + 1) * wMid, cE, y1)]);
    types.push('Studio');
  }
  if (endGable) {
    const ns = northSplit(cx1, xb);
    tiles.push([piece(xb - ge, xb, tE ? cE : nE, y1)], ...ns.map(([a, b]) => [piece(a, b, y0, nE)]));
    types.push('1-bed', ...ns.map(() => '1-bed' as UnitType));
  } else {
    tiles.push([piece(cx1, xb, y0, nE), piece(xb - ge, xb, nE, y1)]);
    types.push('2-bed');
  }
  return { cores: [{ strip: st, x0: cxA, x1: cx1, y0, y1: y0 + coreD }], tiles, corridor: piece(tS ? xa : xa + gs, tE ? xb : xb - ge, nE, cE), types };
}

/**
 * Dok. 78 § 4.4 MG-2 / Dok. 81 Phase G, Weg C: Mittelgang im Hochhaus mit zwei notwendigen Treppenräumen je Abschnitt. Im Nordband von
 * jedem Ende: Giebelwohnung (bzw. Nordteil der Wohnung um das Flurende an einer Haustrennwand), Kern, dann einseitige Wohnungen zur
 * Kernseite zwischen den Kernen (Nutzer 25.11.2026: benannte Abweichung von D-04, wo die Kernseite nach Norden zeigt). Am Anfang der
 * Kern mit Aufzugsgruppe K3-F (`w1`), am Ende der Treppenraum K3-T (`w2`); beide enden an der Flurkante, der Flur hat zwischen ihnen
 * zwei Fluchtrichtungen. Südband und Enden wie {@link layoutMittelgang}.
 */
function layoutMittelgangC(st: Strip, y0: number, y1: number, w1: number, w2: number, coreD: number, startGable: boolean, endGable: boolean, scale = 1, minNorthGable = 0): (BlockLayout & { corridor: Piece; types: UnitType[] }) | null {
  const mg = sharedMittelgang();
  const xa = st.startFace;
  const xb = st.len - st.endFace;
  const L = xb - xa;
  const nE = y0 + Math.max(coreD, mg.northMin);
  const cE = nE + mg.corridor;
  const SB = y1 - cE;
  const ED = y1 - nE;
  const ND = nE - y0;
  if (SB < mg.southMin - 1e-6) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const wS = clamp((UNIT_SIZES.Studio.nominal / SB) * scale, MG_END_MIN_W, 6.5);
  const gs = startGable ? clamp((UNIT_SIZES['1-bed'].nominal / ED) * scale, 6, 8) : clamp((UNIT_SIZES.Studio.nominal / ED) * scale, MG_END_MIN_W, 6);
  const ge = endGable ? clamp((UNIT_SIZES['1-bed'].nominal / ED) * scale, 6, 8) : clamp((UNIT_SIZES.Studio.nominal / ED) * scale, MG_END_MIN_W, 6);
  // Nordteil an jedem Ende: mindestens der Flur neben dem Kern (entryBeyondCore) über die Endwohnung hinaus, am Giebel minNorthGable
  const nS = Math.max(gs + mg.entryBeyondCore + 0.05, startGable ? minNorthGable : 0);
  const nEnd = Math.max(ge + mg.entryBeyondCore + 0.05, endGable ? minNorthGable : 0);
  const free = xb - nEnd - nS - xa - w1 - w2;
  if (free < -1e-6) return null;
  // einseitige Wohnungen zur Kernseite: Breite nach der 1-Zi-Fläche (Nordband ND tief); passt keine, stehen die beiden Kerne
  // nebeneinander in der Mitte des Nordbands (kurze Abschnitte, Dok. 81 §17) und der Rest geht je zur Hälfte an die Giebelwohnungen
  const wN = clamp((UNIT_SIZES.Studio.nominal / ND) * scale, MG_END_MIN_W, 7);
  const pair = free < MG_END_MIN_W - 1e-6;
  const c1x0 = xa + nS + (pair ? free / 2 : 0);
  const c1x1 = c1x0 + w1;
  const c2x0 = pair ? c1x1 : xb - nEnd - w2;
  const c2x1 = c2x0 + w2;
  const mid = c2x0 - c1x1;
  let k = pair ? 0 : Math.max(1, Math.round(mid / wN));
  if (k > 1 && mid / k < MG_END_MIN_W - 1e-6) k--;
  let m = Math.max(1, Math.round((L - gs - ge) / wS));
  if (m > 1 && (L - gs - ge) / m < MG_END_MIN_W - 1e-6) m--;
  const wMid = (L - gs - ge) / m;
  const piece = (x0: number, x1: number, ya: number, yb: number): Piece => ({ strip: st, x0, x1, y0: ya, y1: yb });
  const tiles: Piece[][] = [];
  const types: UnitType[] = [];
  if (startGable) {
    tiles.push([piece(xa, c1x0, y0, nE)], [piece(xa, xa + gs, nE, y1)]);
    types.push('1-bed', '1-bed');
  } else {
    tiles.push([piece(xa, c1x0, y0, nE), piece(xa, xa + gs, nE, y1)]);
    types.push('2-bed');
  }
  for (let i = 0; i < k; i++) {
    tiles.push([piece(c1x1 + (i * mid) / k, i === k - 1 ? c2x0 : c1x1 + ((i + 1) * mid) / k, y0, nE)]);
    types.push('Studio');
  }
  for (let i = 0; i < m; i++) {
    tiles.push([piece(xa + gs + i * wMid, i === m - 1 ? xb - ge : xa + gs + (i + 1) * wMid, cE, y1)]);
    types.push('Studio');
  }
  if (endGable) {
    tiles.push([piece(xb - ge, xb, nE, y1)], [piece(c2x1, xb, y0, nE)]);
    types.push('1-bed', '1-bed');
  } else {
    tiles.push([piece(c2x1, xb, y0, nE), piece(xb - ge, xb, nE, y1)]);
    types.push('2-bed');
  }
  const cores = [{ strip: st, x0: c1x0, x1: c1x1, y0, y1: y0 + coreD }, { strip: st, x0: c2x0, x1: c2x1, y0, y1: y0 + coreD }];
  return { cores, tiles, corridor: piece(xa + gs, xb - ge, nE, cE), types };
}

/** Weg C: der kleinere der beiden Kerne ist der Treppenraum ohne Aufzüge (K3-T), der breitere der Kern mit Aufzugsgruppe (K3-F) */
function markWegCCores(t: Teilung): void {
  if (t.cores.length < 2) return;
  const width = (c: TeilungCore): number => {
    const xs = c.rect.map((p) => p.x);
    const ys = c.rect.map((p) => p.y);
    return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  };
  // der größte Kern trägt die Aufzugsgruppe, die übrigen sind Treppenräume (Dok. 81 §24: am Laubengang bis zu zwei)
  const big = t.cores.reduce((a, c) => (width(c) > width(a) ? c : a), t.cores[0]!);
  for (const c of t.cores) if (c !== big) c.kind = 'stair';
}

/**
 * Baut die {@link Teilung} aus dem (bereits gespiegelten) {@link BlockLayout}: Kerne und Felder werden über
 * {@link stripPoint} aus Strip- in gebäude-lokale Meter überführt, der Typ je Feld kommt aus `unitTypes`. Jedes Feld
 * wird dem nächstgelegenen Kern zugeordnet (coreId). Gibt `null`, wenn keine Felder/Typen vorliegen (generischer Block).
 */
export function buildTeilung(layout: BlockLayout, unitTypes: UnitType[], typologyId: string, variantId: string): Teilung | null {
  if (!unitTypes.length || unitTypes.length !== layout.tiles.length) return null;
  const cores: TeilungCore[] = layout.cores.map((c, i) => ({ id: `c${i}`, rect: rectToBuilding(c.strip, c.x0, c.x1, c.y0, c.y1), kind: 'stair+lift' }));
  const coreCentroids = cores.map((c) => centroidOf(c.rect));
  const nearestCore = (fieldCenter: TeilungPt): string => {
    if (!cores.length) return '';
    let best = 0;
    let bestD = Infinity;
    coreCentroids.forEach((cc, i) => {
      const d = (cc.x - fieldCenter.x) ** 2 + (cc.y - fieldCenter.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return cores[best].id;
  };
  const fields: TeilungField[] = layout.tiles.map((tiles, i) => {
    const rects = tiles.map((p) => rectToBuilding(p.strip, p.x0, p.x1, p.y0, p.y1));
    const all = rects.flat();
    const center = all.length ? centroidOf(all) : { x: 0, y: 0 };
    const unitType = unitTypes[i];
    return { id: `f${i}`, coreId: nearestCore(center), unitType, rects, nominalAreaM2: UNIT_SIZES[unitType].nominal };
  });
  return { schema: TEILUNG_SCHEMA, revision: TEILUNG_REVISION, cores, fields, typologyId, variantId };
}

/** Narrowest usable leg (strip of an end unit at the opposite facade) and the width a narrow one is widened to (m). */
const LEG_MIN = 2.5;
const LEG_OK = 3.5;
/** Schenkel einer L-Wohnung um das Band vor dem Kern (Achsmaß, m): Wohnzimmer ≈ 3,9 m lichte Breite bei rund 5,6 m lichter Bandtiefe → 1 : 1,45 */
const LEG_LIVING = 4.2;
/** Kachelfläche je m² Wohnfläche der Bandwohnung (die Kachel reicht bis in die Wandachsen) */
const BAND_GROSS = 1.04;

/**
 * Edge of the band towards an arm end at `end` (dir +1: band edge right of the end, −1: left of it): the leg between
 * end and edge is either dropped (narrower than LEG_MIN → the band reaches the end) or at least LEG_OK wide, but the
 * band never gives up the core edge `coreEdge`.
 */
export function legEdge(end: number, edge: number, coreEdge: number, dir: 1 | -1): number {
  const leg = (edge - end) * dir;
  if (leg <= EPS) return edge;
  if (leg < LEG_MIN) return end;
  if (leg < LEG_OK) {
    const wide = end + dir * LEG_OK;
    return (coreEdge - wide) * dir >= 0 ? wide : end;
  }
  return edge;
}

/** Schmalste Wohnung am Laubengang an der Galerie (m): Wohnungstür, Diele und Bad nebeneinander */
const LG_MIN_BAND = 3.5;

/**
 * Laubengang-Abschnitt (14.11.2026, ein gerader Strip): Galerie über die ganze Länge an der Kernfassade (y0 … gEnd), die
 * Wohnungen nebeneinander im Streifen dahinter (gEnd … y1), jede mit Eingang von der Galerie. Der Laubengangkern (Podest =
 * Galerie, Treppe und Aufzug dahinter bis coreEnd) steht an einer Wohnungsgrenze; das Stück hinter dem Kern gehört einer
 * Nachbarwohnung (L-Feld wie im freien Laubengang des Generators, Hinterzone 'toLeft'/'toRight'). Wahl der Kernlage: alle
 * Felder in der gemessenen Spanne (laubengang.ts), Rettungsweg ≤ 35 m, Kern nahe der Mitte, am liebsten eine 2-Zi-Wohnung
 * mit dem Kernstück. Breiten nach den Flächenanteilen, auf die Mindestbreiten angehoben (fitWidths).
 */
function layoutGallery(st: Strip, shares: number[], types: UnitType[], y0: number, y1: number, coreW: number, gEnd: number, coreEnd: number, depth: number, startGable: boolean, endGable: boolean, xEnd?: number, xStart?: number, reach?: { start?: number; end?: number }): BlockLayout & { score: number } {
  // xStart: Anfang der Galerie in der zweiten Hälfte eines Abschnitts mit zwei Kernen (Weg C, layoutGalleryC)
  const xa = xStart ?? st.startFace;
  // xEnd: Ende der Galerie vor der Eckwohnung der Laubengang-Ecke (sonst das Strip-Ende)
  const xb = xEnd ?? st.len - st.endFace;
  const L = xb - xa;
  const BD = y1 - gEnd;
  const H = Math.max(0, y1 - coreEnd);
  const intr = coreEnd - gEnd;
  const k = shares.length;
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const A = Math.max(0, L * BD - coreW * intr);
  const area = shares.map((v) => (A * v) / sum);
  // Rettungsweg (35 m) bis zum Kern: Weg in der Wohnung ≈ Gebäudetiefe, Rest auf der Galerie (Reserve 1,5 m)
  const deadMax = 35 - depth - 1.5;
  type Plan = { m: number; owner: number; widths: number[]; score: number };
  let best: Plan | null = null;
  // Kern vor Wohnung m (0 … k): das Stück hinter dem Kern gehört der linken (m − 1) oder rechten (m) Nachbarwohnung
  for (let m = 0; m <= k; m++) {
    for (const owner of [m - 1, m]) {
      if (owner < 0 || owner >= k) continue;
      const pos = (i: number): LgPos => {
        const g = (i === 0 && startGable) || (i === k - 1 && endGable);
        return i === owner ? (g ? 'GL' : 'L') : g ? 'G' : 'M';
      };
      const want = area.map((a, i) => (i === owner ? (a - coreW * H) / BD : a / BD));
      let missing = 0;
      const min = types.map((t, i) => {
        const v = lgMinWidth(t, pos(i), depth);
        if (v === null) missing++;
        // auch die Untergrenze der Fläche des Typs (Kernstück der L-Wohnung abgezogen)
        return Math.max(v ?? 0, (UNIT_SIZES[t].min - (i === owner ? coreW * H : 0)) / BD);
      });
      // Obergrenze aus der Fläche des Typs: sonst stuft upgradeByArea die Wohnung hoch (z. B. 2 Zi mit Kernstück → 3 Zi am Kern)
      // und die gemessene Höchstbreite der Feldart
      const max = types.map((t, i) => Math.max(min[i], Math.min(lgMaxWidth(t, pos(i), depth), (UNIT_SIZES[t].max - (i === owner ? coreW * H : 0)) / BD)));
      const { widths, short } = fitWidths(want, min, max);
      // geometrisch nie schmaler als LG_MIN_BAND an der Galerie (auch wenn die Variante nicht planbar ist): von der breitesten nehmen
      for (let i = 0; i < k; i++) {
        if (widths[i] >= LG_MIN_BAND) continue;
        const j = widths.reduce((bj, x, q) => (q !== i && x > widths[bj] ? q : bj), i === 0 ? Math.min(1, k - 1) : 0);
        if (j === i) continue;
        widths[j] -= LG_MIN_BAND - widths[i];
        widths[i] = LG_MIN_BAND;
      }
      let x = xa;
      let cx0 = xa;
      for (let i = 0; i < k; i++) {
        if (i === owner) {
          cx0 = owner === m ? x : x + widths[i];
          x += widths[i] + coreW;
        } else x += widths[i];
      }
      const dead = Math.max(cx0 - xa, xb - cx0 - coreW);
      const cc = cx0 + coreW / 2;
      // Weg C (layoutGalleryC): Kernanfang höchstens reach.start vom Anfang bzw. höchstens reach.end vor dem Ende der Galerie (Stich ≤ 15 m)
      const over = Math.max(0, reach?.start !== undefined ? cx0 - xa - reach.start : 0, reach?.end !== undefined ? xb - cx0 - reach.end : 0);
      // Weg C: der Kern mit Feuerwehraufzug so weit zur Abschnittsmitte, wie der Stich es zulässt (Lauflinie ≤ 50 m); die Endwohnung am
      // Giebel greift nicht um den Treppenraum am anderen Ende (ihr Weg zum Feuerwehraufzug würde um das Kernstück länger)
      const lean = reach?.start !== undefined ? Math.abs(cx0 - xa - reach.start) / Math.max(L, 1) : Math.abs(cc - (xa + xb) / 2) / Math.max(L, 1);
      const endWrap = reach?.end !== undefined && owner === k - 1 && endGable ? 1 : 0;
      const score = lean + 10 * short + 20 * missing + (dead > deadMax ? 50 + dead - deadMax : 0) + (over > 0 ? 50 + over : 0) + endWrap + (types[owner] === '1-bed' ? 0 : 0.1);
      if (!best || score < best.score - 1e-9) best = { m, owner, widths, score };
    }
  }
  const tiles: Piece[][] = shares.map(() => []);
  const cores: Core[] = [];
  if (!best) return { cores, tiles, score: Infinity };
  const push = (u: number, x0: number, x1: number, ya: number, yb: number) => {
    if (x1 - x0 > EPS && yb - ya > EPS) tiles[u].push({ strip: st, x0, x1, y0: ya, y1: yb });
  };
  // Wohnungen der Reihe nach; die letzte endet am Abschnittsende (Rundung)
  let x = xa;
  for (let i = 0; i < k; i++) {
    const last = i === k - 1;
    if (i === best.owner) {
      const bw = last ? Math.max(0, xb - x - coreW) : best.widths[i];
      if (best.owner === best.m) {
        cores.push({ strip: st, x0: x, x1: x + coreW, y0, y1: coreEnd });
        push(i, x, x + coreW, coreEnd, y1);
        push(i, x + coreW, x + coreW + bw, gEnd, y1);
      } else {
        push(i, x, x + bw, gEnd, y1);
        cores.push({ strip: st, x0: x + bw, x1: x + bw + coreW, y0, y1: coreEnd });
        push(i, x + bw, x + bw + coreW, coreEnd, y1);
      }
      x += bw + coreW;
    } else {
      const xe = last ? xb : x + best.widths[i];
      push(i, x, xe, gEnd, y1);
      x = xe;
    }
  }
  return { cores, tiles, score: best.score };
}

/** Dok. 81 §18: Stich auf der Galerie hinter einem Treppenraum höchstens 15 m (Nr. 4.3.3) – Lage der Kerne mit Reserve: Anfang K1-G
 *  höchstens 11,9 m vom Galerieanfang (gemessener Stich = Kernanfang + 2,95 m), Anfang K3-GT höchstens 14 m vor dem Galerieende (Tür rund
 *  1,4 m weiter) */
const LG_C_REACH_START = 11.9;
const LG_C_REACH_END = 14;
/** Dok. 81 §18/§24: Laubengang mit Weg C – bis 44 m zwei Kerne (K1-G am Anfang, K3-GT am Ende), darüber drei (K3-GT, K1-G, K3-GT) */
const LG_C2_MAX_M = 44;

/**
 * Dok. 81 §18, Weg C am Laubengang: zwei Hälften der Galerie mit je einem Kern – vorn der Kern mit Aufzugsgruppe (K1-G, `w1`, bis
 * `end1`), hinten der Treppenraum K3-GT (`w2`, bis `end2`). Die Wohnungen werden nach Fläche auf die Hälften verteilt; jede Hälfte
 * teilt {@link layoutGallery} (Kern nahe ihrer Mitte), so stehen die Treppen bei rund einem Viertel und drei Vierteln der Länge.
 */
function layoutGalleryC(st: Strip, shares: number[], types: UnitType[], y0: number, y1: number, w1: number, w2: number, gEnd: number, end1: number, end2: number, depth: number, startGable: boolean, endGable: boolean, mirror = false): BlockLayout & { score: number } {
  const xa = st.startFace;
  const xb = st.len - st.endFace;
  const k = shares.length;
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  let best: (BlockLayout & { score: number }) | null = null;
  for (let sp = 1; sp < k; sp++) {
    const sl = shares.slice(0, sp).reduce((a, b) => a + b, 0);
    const xm = mirror ? xa + w2 + ((xb - xa - w1 - w2) * sl) / sum : xa + w1 + ((xb - xa - w1 - w2) * sl) / sum;
    // Dok. 81 §25 (mirror): Abschnitt mit Giebel nur am Ende (Haustrennwand am Anfang) – K3-GT an der Trennwand, K1-G zum Giebel; die
    // L-Wohnung mit dem Stück hinter K1-G ist dann eine Giebelwohnung (an der Trennwand wäre sie 14 m breit ohne Grundriss, 86 m)
    const left = mirror
      ? layoutGallery(st, shares.slice(0, sp), types.slice(0, sp), y0, y1, w2, gEnd, end2, depth, startGable, false, xm, undefined, { start: LG_C_REACH_END - w2 })
      : layoutGallery(st, shares.slice(0, sp), types.slice(0, sp), y0, y1, w1, gEnd, end1, depth, startGable, false, xm, undefined, { start: LG_C_REACH_START });
    const right = mirror
      ? layoutGallery(st, shares.slice(sp), types.slice(sp), y0, y1, w1, gEnd, end1, depth, false, endGable, undefined, xm, { end: LG_C_REACH_START + w1 })
      : layoutGallery(st, shares.slice(sp), types.slice(sp), y0, y1, w2, gEnd, end2, depth, false, endGable, undefined, xm, { end: LG_C_REACH_END });
    const score = left.score + right.score + Math.abs(sl / sum - 0.5);
    if (!best || score < best.score - 1e-9) best = { cores: [...left.cores, ...right.cores], tiles: [...left.tiles, ...right.tiles], score };
  }
  return best ?? { cores: [], tiles: shares.map(() => []), score: Infinity };
}

/**
 * Dok. 81 §24, Weg C am Laubengang 45–69 m: drei Kerne – Treppenraum K3-GT an jedem Ende (Breite wT, Stich bis zum Ende höchstens
 * LG_C_REACH_END), dazwischen K1-G mit Aufzugsgruppe (Breite wF). Die Wohnungsfolge wird an zwei Stellen geteilt; jede Gruppe hat ihren
 * Kern, die Galerie läuft durch. Feuerwehraufzug in der Mitte: höchstens rund 31 m Galerie bis zum Ende (50 m Lauflinie mit dem Weg in der
 * Endwohnung).
 */
function layoutGalleryC3(st: Strip, shares: number[], types: UnitType[], y0: number, y1: number, wF: number, wT: number, gEnd: number, endF: number, endT: number, depth: number, startGable: boolean, endGable: boolean): BlockLayout & { score: number } {
  const xa = st.startFace;
  const xb = st.len - st.endFace;
  const k = shares.length;
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const U = xb - xa - 2 * wT - wF;
  let best: (BlockLayout & { score: number }) | null = null;
  for (let s1 = 1; s1 < k - 1; s1++) {
    for (let s2 = s1 + 1; s2 < k; s2++) {
      const a1 = shares.slice(0, s1).reduce((a, b) => a + b, 0);
      const a2 = shares.slice(0, s2).reduce((a, b) => a + b, 0);
      const xm1 = xa + wT + (U * a1) / sum;
      const xm2 = xm1 + wF + (U * (a2 - a1)) / sum;
      // K3-GT am Anfang gespiegelt zum Ende: Kernende höchstens LG_C_REACH_END vom Anfang der Galerie (Stich ≤ 15 m)
      const left = layoutGallery(st, shares.slice(0, s1), types.slice(0, s1), y0, y1, wT, gEnd, endT, depth, startGable, false, xm1, undefined, { start: LG_C_REACH_END - wT });
      const mid = layoutGallery(st, shares.slice(s1, s2), types.slice(s1, s2), y0, y1, wF, gEnd, endF, depth, false, false, xm2, xm1);
      const right = layoutGallery(st, shares.slice(s2), types.slice(s2), y0, y1, wT, gEnd, endT, depth, false, endGable, undefined, xm2, { end: LG_C_REACH_END });
      // Feuerwehraufzug möglichst mittig (Reichweite 50 m zu beiden Enden)
      const fc = mid.cores[0] ? (mid.cores[0].x0 + mid.cores[0].x1) / 2 : (xm1 + xm2) / 2;
      const off = Math.abs(fc - (xa + xb) / 2) / Math.max(1, xb - xa);
      const score = left.score + mid.score + right.score + off;
      if (!best || score < best.score - 1e-9) best = { cores: [...left.cores, ...mid.cores, ...right.cores], tiles: [...left.tiles, ...mid.tiles, ...right.tiles], score };
    }
  }
  return best ?? { cores: [], tiles: shares.map(() => []), score: Infinity };
}

/**
 * Eckkern mit Laubengängen (Nutzer 29.11.2026): zwei Strips wie die Laubengang-Ecke (der erste läuft bis an die Außenecke, der zweite
 * beginnt an seiner Innenseite). Im ungespiegelten Rahmen (Rechtsdrehung) ist y0 bei beiden Armen die Innenseite. Der Kern steht im
 * Eckquadrat des ersten Arms an der Innenecke; die Galerie des ersten Arms endet an ihm, die des zweiten beginnt an seiner Stirnseite.
 * Die Eckwohnung nimmt das übrige Eckquadrat (vom Podest erschlossen), die Wohnungen der Arme liegen hinter den Galerien – je Arm nach
 * der Länge verteilt (Anteile wie in der Variante).
 */
function layoutEckkernGallery(strips: Strip[], shares: number[], geo: (st: Strip) => LgStripGeo, coreW: number): BlockLayout {
  const [a, b] = strips as [Strip, Strip];
  const ga = geo(a);
  const gb = geo(b);
  const xEndA = a.len - a.endFace;
  // Innenfassade des zweiten Arms im Rahmen des ersten (rechtwinklig: Tiefe des zweiten vor dem Ende)
  const xJ = Math.max(a.startFace + 2, a.len - b.w);
  const k = shares.length;
  const tiles: Piece[][] = shares.map(() => []);
  const cores: Core[] = [{ strip: a, x0: xJ, x1: Math.min(xEndA - 1.5, xJ + coreW), y0: ga.y0, y1: ga.coreEnd }];
  const core = cores[0]!;
  if (k < 3) return { cores, tiles };
  // Eckwohnung: übriges Eckquadrat
  const corner = Math.min(k - 2, Math.max(1, Math.round((k - 1) * ((xJ - a.startFace) / Math.max(1, xJ - a.startFace + (b.len - b.endFace - b.startFace))))));
  tiles[corner] = [
    { strip: a, x0: core.x1, x1: xEndA, y0: ga.y0, y1: ga.y1 },
    { strip: a, x0: core.x0, x1: core.x1, y0: core.y1, y1: ga.y1 },
  ];
  const row = (st: Strip, g: LgStripGeo, x0: number, x1: number, idx: number[]) => {
    const sum = idx.reduce((s2, i) => s2 + (shares[i] ?? 1), 0) || 1;
    let x = x0;
    idx.forEach((i, j) => {
      const xe = j === idx.length - 1 ? x1 : x + ((x1 - x0) * (shares[i] ?? 1)) / sum;
      tiles[i] = [{ strip: st, x0: x, x1: xe, y0: g.gEnd, y1: g.y1 }];
      x = xe;
    });
  };
  // erster Arm: Wohnungen 0 … corner−1 vom Giebel bis an den Kern; zweiter Arm: corner+1 … k−1 von der Innenfassade bis zum Giebel
  row(a, ga, a.startFace, xJ, Array.from({ length: corner }, (_, i) => i));
  row(b, gb, b.startFace, b.len - b.endFace, Array.from({ length: k - corner - 1 }, (_, i) => corner + 1 + i));
  return { cores, tiles };
}

/**
 * Laubengang-Ecke (Regel LG-2, 15.11.2026): zwei Strips – der erste läuft bis an die Außenecke, der zweite stößt an seine
 * Innenseite. Die Galerien liegen an der Hofseite beider Arme und treffen sich an der Innenecke (Galerie um die Ecke); die
 * Galerie des ersten Arms läuft im Eckquadrat an der Anschlusswand des zweiten Arms entlang bis zur Eckwohnung. Die letzte
 * Wohnung des ersten Arms ist die Eckwohnung mit zwei Straßenfassaden (Außenseite und Giebel), Eingang von der Galerie – eine
 * gewöhnliche Giebelwohnung am Laubengang. Jeder Arm hat seinen Kern. Die Wohnungsfolge wird an jeder Stelle auf die Arme geteilt
 * (je Arm mindestens eine Wohnung). Messung 15.11.2026 (Blockrand 70 × 70 m, 10,5 m): mit Galerien an der Außenseite liegt das
 * Eckquadrat hinter der Galerie ohne Hoffassade – weder verankert noch frei planbar; hofseitig plant der Generator die Ecke.
 */
function layoutGalleryCorner(strips: Strip[], shares: number[], types: UnitType[], geo: (st: Strip) => LgStripGeo, coreW: number, startGable: boolean, endGable: boolean, cutB?: number): BlockLayout {
  const [a, b] = strips as [Strip, Strip];
  // Tiefe je Schenkel (Zusammenführung 15.11.2026): jeder Arm mit Querlage, Galerie- und Kerntiefe seines Strips
  const ga = geo(a);
  const gb = geo(b);
  // schiefe Ecke (Prüfung 15.11.2026, Trapez-Blockrand 80,5°): der Host-Adapter plant den zweiten Arm ab dem rechtwinkligen Schnitt
  // durch die Innenecke (Regel LG-2c, der Keil bis zur schrägen Stirnwand fällt beim Zurückdrehen an das Eckquadrat des ersten
  // Arms bzw. kommt von dort). Die Breiten des zweiten Arms werden deshalb ab diesem Schnitt bemessen; die Kacheln behalten die
  // schräge Stirnwand (3D). Mit einem Kern am Armanfang bleibt die bisherige Bemessung (der Kern bliebe sonst nicht rechtwinklig).
  const bCut: Strip | null = cutB !== undefined && Math.abs(cutB - b.startFace) > 1e-6 ? { ...b, startFace: cutB, k0: 0 } : null;
  const layB = (sh: number[], ty: UnitType[]): BlockLayout & { score: number } => {
    const plain = layoutGallery(b, sh, ty, gb.y0, gb.y1, coreW, gb.gEnd, gb.coreEnd, b.w, false, endGable);
    if (!bCut) return plain;
    const cut = layoutGallery(bCut, sh, ty, gb.y0, gb.y1, coreW, gb.gEnd, gb.coreEnd, b.w, false, endGable);
    if (cut.cores.some((c) => Math.abs(c.x0 - bCut.startFace) < 1e-6)) return plain;
    const back = <T extends Slot>(q: T): T => ({ ...q, strip: b, x0: Math.abs(q.x0 - bCut.startFace) < 1e-6 ? b.startFace : q.x0 });
    return { cores: cut.cores.map(back), tiles: cut.tiles.map((ps) => ps.map(back)), score: cut.score };
  };
  let best: (BlockLayout & { score: number }) | null = null;
  for (let k0 = 1; k0 < shares.length; k0++) {
    const la = layoutGallery(a, shares.slice(0, k0), types.slice(0, k0), ga.y0, ga.y1, coreW, ga.gEnd, ga.coreEnd, a.w, startGable, true);
    const lb = layB(shares.slice(k0), types.slice(k0));
    const score = la.score + lb.score;
    if (!best || score < best.score - 1e-9) best = { cores: [...la.cores, ...lb.cores], tiles: [...la.tiles, ...lb.tiles], score };
  }
  return best ? { cores: best.cores, tiles: best.tiles } : { cores: [], tiles: shares.map(() => []) };
}

/** Laubengang: Querlage eines Strips (Innenkanten), Ende der Galerie und des Laubengangkerns (Tiefe je Schenkel: je Strip) */
interface LgStripGeo {
  y0: number;
  y1: number;
  gEnd: number;
  coreEnd: number;
}

/** Feldart eines Laubengang-Felds (Giebel, Kernstück) aus seinen Kacheln; gableAt: liegt die Kachel an einem Giebel? */
function lgPosOf(ps: Piece[], gableAt: (q: Piece) => boolean): LgPos {
  const g = ps.some(gableAt);
  const l = ps.length > 1;
  return g ? (l ? 'GL' : 'G') : l ? 'L' : 'M';
}

/**
 * Tiefe je Schenkel im Reihenlayout (gerade Teilung über mehrere Strips, z. B. generische Ecke oder Ecke ohne Eckteilung): layoutBlock
 * rechnet mit der Tiefe des ersten Strips. In einem anders tiefen Strip rücken alle Kanten der Kernseite mit der Fassade y0 mit, die
 * Gegenfassade y1 liegt an der eigenen Außenwand – das Band vor dem Kern wird entsprechend tiefer bzw. flacher.
 */
function fitStripDepths(l: BlockLayout, w: number, y1: number): BlockLayout {
  const shift = <T extends { strip: Strip; y0: number; y1: number }>(r: T): T => {
    const dw = r.strip.w - w;
    if (Math.abs(dw) < 1e-9) return r;
    const m = (y: number): number => (Math.abs(y - y1) < 1e-6 ? y + dw / 2 : y - dw / 2);
    return { ...r, y0: m(r.y0), y1: Math.max(m(r.y0), m(r.y1)) };
  };
  if (!l.cores.some((c) => Math.abs(c.strip.w - w) > 1e-9) && !l.tiles.some((ts) => ts.some((p) => Math.abs(p.strip.w - w) > 1e-9))) return l;
  return { ...l, cores: l.cores.map(shift), tiles: l.tiles.map((ts) => ts.map(shift)) };
}

/**
 * Layout with guaranteed access:
 * every unit touches a staircase core with at least DOOR metres of wall. Per core section (see planSection)
 * through-units sit left and right of the core and small units in front of it. More than UNITS_PER_CORE
 * units per strip → several core sections. Strips too short for a section are attached to the adjacent
 * unit of the neighbouring strip. The core lies on the y0 side; `flipped` mirrors the layout to y1.
 */
function layoutBlock(
  strips: Strip[],
  shares: number[],
  y0: number,
  y1: number,
  coreW: number,
  coreD: number,
  shaft: number,
  startGable = false,
  endGable = false,
  laengs?: { coreW: number; coreD: number },
  /** je Wohnung (Index wie `shares`): Spanne der Fassadenbreite, in der eine durchgesteckte Wohnung dieses Typs planbar ist */
  widthSpan?: ([number, number] | null | undefined)[],
  /** gewünschte Kernmitte auf dem ersten Strip (PlanBlockInput.coreAt) */
  coreAt?: number,
  /** Fugenenden (PlanBlockInput.jointEnds): dort die größte Wohnung */
  jointEnds?: { start?: boolean; end?: boolean },
  /** Wohnungstypen (Index wie `shares`): Untergrenzen der Bandwohnung vor dem Kern (bandForLeg) */
  unitTypes?: readonly UnitType[],
): BlockLayout {
  const D = y1 - y0;
  const fy = Math.min(y1, y0 + coreD + shaft);
  const backD = y1 - fy;
  const coreA = coreW * (fy - y0);
  const usable = strips.map((st) => Math.max(0, st.len - st.endFace - st.startFace));
  const minSection = coreW + 2 * 3;
  let eligible = strips.map((_, i) => usable[i] >= minSection);
  if (!eligible.some(Boolean)) {
    const longest = usable.indexOf(Math.max(...usable));
    eligible = strips.map((_, i) => i === longest);
  }
  const k = shares.length;
  // --- distribute units (in order) to eligible strips by area
  const totalEl = usable.reduce((s, u, i) => s + (eligible[i] ? u : 0), 0) || 1;
  const sumShares = shares.reduce((a, b) => a + b, 0) || 1;
  const stripOf: number[] = [];
  let acc = 0;
  const elIdx = strips.map((_, i) => i).filter((i) => eligible[i]);
  for (let u = 0; u < k; u++) {
    const mid = (acc + shares[u] / 2) / sumShares;
    acc += shares[u];
    let c = 0;
    let chosen = elIdx[elIdx.length - 1];
    for (const i of elIdx) {
      c += usable[i] / totalEl;
      if (mid <= c + EPS) {
        chosen = i;
        break;
      }
    }
    stripOf.push(chosen);
  }
  const tiles: Piece[][] = shares.map(() => []);
  const cores: Core[] = [];
  const stripUnits: number[][] = strips.map(() => []);
  stripOf.forEach((si, u) => stripUnits[si].push(u));
  // strips without units are attached to a neighbour later
  strips.forEach((st, si) => {
    const us = stripUnits[si];
    if (!us.length) return;
    const xa = st.startFace;
    const xb = st.len - st.endFace;
    const n = Math.ceil(us.length / UNITS_PER_CORE);
    const groups: number[][] = [];
    for (let g = 0, j = 0; g < n; g++) {
      const size = Math.floor(us.length / n) + (g < us.length % n ? 1 : 0);
      groups.push(us.slice(j, j + size));
      j += size;
    }
    const net = (xb - xa) * D - n * coreA;
    const sumS = us.reduce((s, u) => s + shares[u], 0) || 1;
    let x = xa;
    // corners (strip joins) and gables are the most valuable ends → largest unit there
    const startBig = si > 0 || startGable || (si === 0 && !!jointEnds?.start);
    const endBig = si < strips.length - 1 || endGable || (si === strips.length - 1 && !!jointEnds?.end);
    groups.forEach((grp, g) => {
      const gArea = (net * grp.reduce((s, u) => s + shares[u], 0)) / sumS + coreA;
      const xe = g === groups.length - 1 ? xb : Math.min(xb, x + gArea / D);
      planSection(st, x, xe, grp, g, g === 0 && startBig, g === groups.length - 1 && endBig);
      x = xe;
    });
  });

  /**
   * One core section:
   * through-units (full depth, both facades) left and right of the core; the smallest unit(s) sit in the band
   * in front of the core on the opposite facade; the largest unit goes to the corner / gable end.
   */
  /** Mindestbreite des Schenkels an der freien Fassade für eine Wohnung neben einer verdeckten Kernfassade: so breit wie die Wohnung
   * als durchgesteckte (Fläche / Tiefe), zwischen 4,5 und 6 m */
  function knotLeg(area: number | undefined): number {
    return Math.min(6, Math.max(4.5, (area ?? 0) / D));
  }

  /**
   * Länge des Bands vor dem Kern, wenn die zweite Endwohnung ein L um das Band ist (Nutzer 14.12.2026, Leipziger 1 U: „3-Zi links mit zu
   * kleinem Wohnzimmer im schmalen Schenkel, die 2-Zi mit 73 m² ist größer als die 3-Zi“). Das Band wurde nach der Sollfläche der kleinen
   * Wohnung so lang (bei tiefem Kern bis zum Doppelten der Kernbreite), dass der L-Wohnung an der freien Fassade nur ein Reststück blieb:
   * unter LEG_MIN gar keins (einseitig an der Kernfassade, oft nicht planbar), sonst auf LEG_OK = 3,5 m geweitet – bei rund 5,9 m Bandtiefe
   * ein Wohnzimmer über 1 : 1,6 (WOHNEN, rules.json). Und die Mehrbreite einer verbreiterten Endwohnung (widthSpan) ging ganz zulasten der
   * L-Wohnung. Darum gibt das Band ab, bis
   *  - der Schenkel der L-Wohnung mindestens LEG_LIVING breit ist und
   *  - die L-Wohnung (mehr Zimmer) nicht kleiner ist als die Bandwohnung,
   * aber nie unter die Untergrenze der Bandwohnung (Fläche ihres Typs, gemessene Mindestbreite als einseitige Wohnung, Kernbreite).
   * Eine 4-Zi als L um das Band (L an den Giebel oder Band mittig) plant der Grundrissgenerator nicht (SECTION_ATLAS 'L'/'Ll' 3-bed ohne
   * planbare Breite) – darum bleibt die Lage der Wohnungen, nur die Grenze zwischen Band und L wandert.
   * `avail`: Länge an der freien Fassade von der Kernkante der durchgesteckten Wohnung bis zum Ende, `cs`: Länge der L-Wohnung neben dem
   * Kern an der Kernfassade.
   */
  function bandForLeg(WB: number, bu: number, ou: number, avail: number, cs: number, FD: number, BD: number, coreW: number): number {
    const bt = unitTypes?.[bu];
    const ot = unitTypes?.[ou];
    if (!bt || !ot || BD <= EPS) return WB;
    const single = sectionRange('single', bt, BD + 0.45);
    // … und nie so weit, dass die L-Wohnung über die Obergrenze ihres Typs wächst (upgradeByArea stufte sie sonst hoch, z. B. zur nicht
    // planbaren 4-Zi als L)
    const lMax = Math.min(WB, avail - (UNIT_SIZES[ot].max * BAND_GROSS - cs * FD) / BD);
    const minWB = Math.max(coreW + DOOR, (UNIT_SIZES[bt].min * BAND_GROSS) / BD, single ? single[0] : 0, lMax);
    let w = WB;
    if (avail - w < LEG_LIVING) w = avail - LEG_LIVING;
    if (UNIT_SIZES[ot].nominal > UNIT_SIZES[bt].nominal) w = Math.min(w, (cs * FD + avail * BD) / (2 * BD));
    return Math.min(WB, Math.max(minWB, w));
  }

  function planSection(st: Strip, xa: number, xb: number, grp: number[], sectionIdx: number, bigAtStart: boolean, bigAtEnd: boolean) {
    // Kernform des Abschnitts: Zweispänner (genau zwei Wohnungen) → Längskern, sonst der Querkern des Blocks
    const useLaengs = !!laengs && grp.length === 2 && xb - xa >= laengs.coreW + 2 * 3;
    const sCoreW = useLaengs ? laengs.coreW : coreW;
    const sFy = useLaengs ? Math.min(y1, y0 + laengs.coreD + shaft) : fy;
    const sBackD = y1 - sFy;
    const sCoreA = sCoreW * (sFy - y0);
    const len = xb - xa;
    const FD = sFy - y0; // core side depth (core + shaft wall)
    const BD = sBackD; // band depth in front of the core (opposite facade)
    const side = Math.max(0, Math.min(3, (len - sCoreW) / 2));
    const push = (u: number, x0: number, x1: number, ya: number, yb: number) => {
      if (x1 - x0 > EPS && yb - ya > EPS) tiles[u].push({ strip: st, x0, x1, y0: ya, y1: yb });
    };
    const net = len * D - sCoreA;
    const sumS = grp.reduce((s2, u) => s2 + shares[u], 0) || 1;
    const T = new Map(grp.map((u) => [u, (net * shares[u]) / sumS]));
    const k = grp.length;
    const clampC = (c: number, half: number) => Math.min(xb - half - side, Math.max(xa + half + side, c));
    // Verbund: Kern an die verdeckte Strecke (Dok. 69 §8)
    const hint = coreAt !== undefined && st === strips[0] && coreAt >= xa - 1e-6 && coreAt <= xb + 1e-6 ? coreAt : undefined;
    if (k === 1) {
      const c = len < sCoreW ? (xa + xb) / 2 : clampC(hint ?? (xa + xb) / 2, sCoreW / 2);
      const cx0 = c - sCoreW / 2;
      const cx1 = c + sCoreW / 2;
      cores.push({ strip: st, x0: Math.max(xa, cx0), x1: Math.min(xb, cx1), y0, y1: sFy - shaft });
      push(grp[0], xa, cx0, y0, y1);
      push(grp[0], cx0, cx1, sFy, y1);
      push(grp[0], cx1, xb, y0, y1);
      return;
    }
    // positions: band = smallest k-2 units, ends = the two largest; largest to the corner/gable side
    const bySize = [...grp].sort((u, v) => shares[u] - shares[v] || u - v);
    // smallest units → band in front of the core (opposite facade)
    const band = bySize.slice(0, k - 2);
    const [smallEnd, bigEnd] = bySize.slice(k - 2);
    // mit Kernvorgabe: die durchgesteckte (größere) Endwohnung an das Ende mit der verdeckten Strecke – sie belichtet über die freie
    // Fassade, Nassräume an die Trennwand; die L-Wohnung um das Band bräuchte dort die verdeckte Kernfassade
    const bigLeft = hint !== undefined ? hint < (xa + xb) / 2 : bigAtStart && !bigAtEnd ? true : bigAtEnd && !bigAtStart ? false : sectionIdx % 2 === 0;
    const left = bigLeft ? bigEnd : smallEnd;
    const right = bigLeft ? smallEnd : bigEnd;
    if (band.length >= 2) {
      // two small units share the core's back wall: band centred on the core, split at its middle
      const bandArea = band.reduce((s2, u) => s2 + (T.get(u) ?? 0), 0);
      let WB = Math.max(sCoreW, BD > EPS ? bandArea / BD : sCoreW);
      const TL = T.get(left) ?? 0;
      let c = xa + (TL + (sCoreW / 2) * FD + (WB / 2) * BD) / (FD + BD);
      const halfSpan = Math.max(sCoreW, WB) / 2;
      c = len < 2 * halfSpan + 2 * side ? (xa + xb) / 2 : Math.min(xb - halfSpan - side, Math.max(xa + halfSpan + side, c));
      // Verbund: an der Kernfassade stößt ein anderes Teil an (verdeckt) – die Endwohnungen belichten über die freie Fassade, ihr
      // Schenkel dort muss reichen (Nutzer 30.11.2026); das Band vor dem Kern wird schmaler, nie schmaler als der Kern
      if (hint !== undefined) WB = Math.max(sCoreW, Math.min(WB, 2 * Math.min(c - xa - knotLeg(T.get(left)), xb - knotLeg(T.get(right)) - c)));
      const cx0 = c - sCoreW / 2;
      const cx1 = c + sCoreW / 2;
      cores.push({ strip: st, x0: Math.max(xa, cx0), x1: Math.min(xb, cx1), y0, y1: sFy - shaft });
      // legs of the end units at the opposite facade: a strip narrower than LEG_MIN is no room (Nutzer 11.11.2026: „so
      // ein schmaler Schenkel, dass er faktisch nicht mehr als Zimmer funktioniert“) – it goes to the band; a strip
      // between LEG_MIN and LEG_OK is widened (the band gets narrower), never past the core edge
      const b0 = legEdge(xa, Math.max(xa + DOOR, c - WB / 2), cx0, 1);
      const b1 = legEdge(xb, Math.min(xb - DOOR, c + WB / 2), cx1, -1);
      push(left, xa, cx0, y0, sFy);
      push(left, xa, b0, sFy, y1);
      push(right, cx1, xb, y0, sFy);
      push(right, b1, xb, sFy, y1);
      let x = b0;
      band.forEach((u, i) => {
        const last = i === band.length - 1;
        let xe = last ? b1 : x + ((b1 - b0) * (T.get(u) ?? 0)) / (bandArea || 1);
        if (!last) xe = Math.min(cx1 - DOOR, Math.max(cx0 + DOOR, xe));
        push(u, x, xe, sFy, y1);
        x = xe;
      });
      return;
    }
    // The bigger end unit stays a clean full-depth rectangle beside the core; the band in front of the core
    // (opposite facade) is flush with that core edge and runs towards the other end unit.
    const bandArea = band.reduce((s2, u) => s2 + (T.get(u) ?? 0), 0);
    let WB = band.length ? Math.max(sCoreW, BD > EPS ? bandArea / BD : sCoreW) : sCoreW;
    if (band.length && WB <= 1.25 * sCoreW) WB = sCoreW; // reference: the small unit is exactly as wide as the core
    const cleanLeft = bigLeft; // which end unit is the clean rectangle
    const clean = cleanLeft ? left : right;
    const other = cleanLeft ? right : left;
    const Tc = T.get(clean) ?? 0;
    const minX = xa + side;
    const maxX = xb - side;
    // Breite der durchgesteckten Endwohnung aus ihrer Fläche – aber nie schmaler oder breiter, als der Grundrissgenerator
    // für diesen Typ planen kann (Nutzer 12.11.2026: „dann schneide das Feld größer"); der Rest geht an die Nachbarn
    let wClean = Tc / D;
    const wSpan = widthSpan?.[clean];
    if (wSpan) wClean = Math.min(Math.max(wClean, wSpan[0]), wSpan[1]);
    // die Wohnung vor dem Kern gibt Breite ab, wenn die Endwohnung sonst zu schmal bliebe (nie schmaler als der Kern)
    if (wSpan && band.length) WB = Math.max(sCoreW, Math.min(WB, maxX - minX - wClean + side));
    // core position from the clean unit's width
    const span = Math.max(sCoreW, WB);
    let edge = cleanLeft ? xa + wClean : xb - wClean; // core edge facing the clean unit
    if (cleanLeft) edge = Math.min(maxX - span, Math.max(minX, edge));
    else edge = Math.max(minX + span, Math.min(maxX, edge));
    if (len < span + 2 * side) edge = cleanLeft ? xa + (len - span) / 2 : xb - (len - span) / 2;
    const cx0 = cleanLeft ? edge : edge - sCoreW;
    const cx1 = cx0 + sCoreW;
    // Verbund (verdeckte Kernfassade, Nutzer 30.11.2026): die L-Wohnung um das Band belichtet nur über ihren Schenkel an der freien
    // Fassade – er muss so breit bleiben wie die Wohnung als durchgesteckte; das Band gibt dafür Breite ab (nie schmaler als der Kern)
    if (hint !== undefined && band.length) {
      const leg = knotLeg(T.get(other));
      WB = Math.max(sCoreW, Math.min(WB, cleanLeft ? xb - leg - cx0 : cx1 - (xa + leg)));
    } else if (band.length) WB = bandForLeg(WB, band[0], other, cleanLeft ? xb - cx0 : cx1 - xa, cleanLeft ? xb - cx1 : cx0 - xa, FD, BD, sCoreW);
    cores.push({ strip: st, x0: Math.max(xa, cx0), x1: Math.min(xb, cx1), y0, y1: sFy - shaft });
    if (cleanLeft) push(clean, xa, cx0, y0, y1);
    else push(clean, cx1, xb, y0, y1);
    // band [b0, b1] flush with the clean side's core edge
    const b0 = cleanLeft ? cx0 : legEdge(xa, Math.max(xa + DOOR, cx1 - WB), cx0, 1);
    const b1 = cleanLeft ? legEdge(xb, Math.min(xb - DOOR, cx0 + WB), cx1, -1) : cx1;
    if (cleanLeft) {
      push(other, cx1, xb, y0, sFy);
      push(other, band.length ? b1 : cx0, xb, sFy, y1);
    } else {
      push(other, xa, cx0, y0, sFy);
      push(other, xa, band.length ? b0 : cx1, sFy, y1);
    }
    if (band.length) push(band[0], b0, b1, sFy, y1);
  }

  // attach strips without units to the adjacent unit of the nearest strip with units
  strips.forEach((st, si) => {
    if (stripUnits[si].length) return;
    const xa = st.startFace;
    const xb = st.len - st.endFace;
    if (xb - xa < EPS) return;
    let target = -1;
    for (let d = 1; d < strips.length && target === -1; d++) {
      const prev = si - d;
      const next = si + d;
      if (prev >= 0 && stripUnits[prev].length) {
        const ps = strips[prev];
        const end = ps.len - ps.endFace;
        target = tiles.findIndex((ts) => ts.some((p) => p.strip === ps && Math.abs(p.x1 - end) < 1e-3 && p.y0 <= y0 + EPS));
        if (target === -1) target = stripUnits[prev][stripUnits[prev].length - 1];
      } else if (next < strips.length && stripUnits[next].length) {
        const ns = strips[next];
        target = tiles.findIndex((ts) => ts.some((p) => p.strip === ns && Math.abs(p.x0 - ns.startFace) < 1e-3 && p.y0 <= y0 + EPS));
        if (target === -1) target = stripUnits[next][0];
      }
    }
    if (target === -1) target = 0;
    if (tiles[target]) tiles[target].push({ strip: st, x0: xa, x1: xb, y0, y1 });
  });
  return { cores, tiles };
}

/** Edges shared by tiles of different units (strip coordinates), each once. */
function unitWallEdges(tiles: Piece[][]): { strip: Strip; ax: number; ay: number; bx: number; by: number }[] {
  const out: { strip: Strip; ax: number; ay: number; bx: number; by: number }[] = [];
  const flat = tiles.flatMap((ts, u) => ts.map((p) => ({ p, u })));
  for (let i = 0; i < flat.length; i++)
    for (let j = i + 1; j < flat.length; j++) {
      const { p, u } = flat[i];
      const { p: q, u: v } = flat[j];
      if (u === v || p.strip !== q.strip) continue;
      for (const [x, A, B] of [
        [p.x1, p, q],
        [p.x0, q, p],
      ] as [number, Piece, Piece][]) {
        if (Math.abs(A.x1 - B.x0) > 1e-3) continue;
        const ya = Math.max(A.y0, B.y0);
        const yb = Math.min(A.y1, B.y1);
        if (yb - ya > 1e-3) out.push({ strip: p.strip, ax: x, ay: ya, bx: x, by: yb });
      }
      for (const [y, A, B] of [
        [p.y1, p, q],
        [p.y0, q, p],
      ] as [number, Piece, Piece][]) {
        if (Math.abs(A.y1 - B.y0) > 1e-3) continue;
        const xa = Math.max(A.x0, B.x0);
        const xb = Math.min(A.x1, B.x1);
        if (xb - xa > 1e-3) out.push({ strip: p.strip, ax: xa, ay: y, bx: xb, by: y });
      }
    }
  return out;
}

/** Tiles minus half a separating wall on every side shared with another unit. */
/**
 * Hochstufung nach Fläche (gerade Abschnitte): Typ eines Felds, dessen Fläche über `UNIT_SIZES[t].max` liegt → kleinster
 * größerer Typ, dessen Obergrenze die Fläche einschließt (nur aufwärts; Felder unter dem Band bleiben, die Variantenwahl
 * meidet sie). Über dem größten Band bleibt der Typ.
 */
export function upgradeByArea(types: readonly UnitType[], pieces: readonly Piece[][], tol = 1): UnitType[] {
  return types.map((t, i) => {
    const r = UNIT_SIZES[t];
    const ps = pieces[i];
    if (!r || !ps) return t;
    const a = ps.reduce((sum, q) => sum + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
    if (a <= r.max * tol + 1e-6) return t;
    const larger = UNIT_TYPES.slice(UNIT_TYPES.indexOf(t) + 1).find((u) => a <= UNIT_SIZES[u].max + 1e-6);
    return larger ?? t;
  });
}

export function shrinkTiles(tilesIn: Piece[][], wall: number, cores: readonly Core[] = [], coreWall = 0): Piece[][] {
  const h = wall / 2;
  // A side that lies on a core only partly is split at the core's edges first – the part on the core gets the core
  // wall, the rest the separating wall (otherwise the whole side moved back by the core wall: thick walls next to it)
  const splitAtCores = (p: Piece): Piece[] => {
    if (coreWall <= 0) return [p];
    const ys = new Set<number>();
    const xs = new Set<number>();
    for (const c of cores) {
      if (c.strip !== p.strip) continue;
      const onX = (Math.abs(c.x1 - p.x0) < 1e-3 || Math.abs(c.x0 - p.x1) < 1e-3) && Math.min(c.y1, p.y1) - Math.max(c.y0, p.y0) > 1e-3;
      const onY = (Math.abs(c.y1 - p.y0) < 1e-3 || Math.abs(c.y0 - p.y1) < 1e-3) && Math.min(c.x1, p.x1) - Math.max(c.x0, p.x0) > 1e-3;
      if (onX) for (const y of [c.y0, c.y1]) if (y > p.y0 + EPS && y < p.y1 - EPS) ys.add(y);
      if (onY) for (const x of [c.x0, c.x1]) if (x > p.x0 + EPS && x < p.x1 - EPS) xs.add(x);
    }
    const yc = [p.y0, ...[...ys].sort((a, b) => a - b), p.y1];
    const xc = [p.x0, ...[...xs].sort((a, b) => a - b), p.x1];
    const out: Piece[] = [];
    for (let i = 0; i + 1 < xc.length; i++) for (let j = 0; j + 1 < yc.length; j++) out.push({ ...p, x0: xc[i], x1: xc[i + 1], y0: yc[j], y1: yc[j + 1] });
    return out;
  };
  const tiles = tilesIn.map((ts) => ts.flatMap(splitAtCores));
  const flat = tiles.flatMap((ts, u) => ts.map((p) => ({ p, u })));
  // Treppenhauswand: a side lying directly on a core edge gets the core wall (Nutzer 11.11.2026: „einseitig fehlt die
  // Treppenhauswand“ – the core reserved its wall only towards the building's middle, not along the strip)
  const onCore = (p: Piece, side: 'x0' | 'x1' | 'y0' | 'y1') =>
    coreWall > 0 &&
    cores.some((c) => {
      if (c.strip !== p.strip) return false;
      if (side === 'x0') return Math.abs(c.x1 - p.x0) < 1e-3 && Math.min(c.y1, p.y1) - Math.max(c.y0, p.y0) > 1e-3;
      if (side === 'x1') return Math.abs(c.x0 - p.x1) < 1e-3 && Math.min(c.y1, p.y1) - Math.max(c.y0, p.y0) > 1e-3;
      if (side === 'y0') return Math.abs(c.y1 - p.y0) < 1e-3 && Math.min(c.x1, p.x1) - Math.max(c.x0, p.x0) > 1e-3;
      return Math.abs(c.y0 - p.y1) < 1e-3 && Math.min(c.x1, p.x1) - Math.max(c.x0, p.x0) > 1e-3;
    });
  // a side on the line of a core edge that ends next to the piece (the wall continues the core wall – Nutzer 11.11.2026:
  // Ecken der Treppenhäuser geschlossen, Wohnungstrennwand bündig mit der Treppenhauswand): 'far' = the core lies on the
  // other side of the line (the piece gets the core wall), 'same' = on the piece's side (the piece reaches into the core
  // wall line so that the separating wall is flush with the core wall's outer face)
  const coreLine = (p: Piece, side: 'x0' | 'x1' | 'y0' | 'y1'): 'far' | 'same' | null => {
    if (coreWall <= 0) return null;
    const tol = coreWall + 1e-3;
    for (const c of cores) {
      if (c.strip !== p.strip) continue;
      if (side === 'x0' || side === 'x1') {
        const gapY = Math.max(c.y0, p.y0) - Math.min(c.y1, p.y1);
        if (gapY < -1e-3 || gapY > tol) continue;
        const line = side === 'x0' ? p.x0 : p.x1;
        const far = side === 'x0' ? c.x1 : c.x0;
        const same = side === 'x0' ? c.x0 : c.x1;
        if (Math.abs(far - line) < 1e-3) return 'far';
        if (Math.abs(same - line) < 1e-3) return 'same';
      } else {
        const gapX = Math.max(c.x0, p.x0) - Math.min(c.x1, p.x1);
        if (gapX < -1e-3 || gapX > tol) continue;
        const line = side === 'y0' ? p.y0 : p.y1;
        const far = side === 'y0' ? c.y1 : c.y0;
        const same = side === 'y0' ? c.y0 : c.y1;
        if (Math.abs(far - line) < 1e-3) return 'far';
        if (Math.abs(same - line) < 1e-3) return 'same';
      }
    }
    return null;
  };
  // a side on a piece of the own unit is no wall (the unit continues there)
  const ownTouch = (p: Piece, u: number, side: 'x0' | 'x1' | 'y0' | 'y1') =>
    flat.some(({ p: q, u: v }) => {
      if (v !== u || q === p || q.strip !== p.strip) return false;
      if (side === 'x0') return Math.abs(q.x1 - p.x0) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3;
      if (side === 'x1') return Math.abs(q.x0 - p.x1) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3;
      if (side === 'y0') return Math.abs(q.y1 - p.y0) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3;
      return Math.abs(q.y0 - p.y1) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3;
    });
  const cut = (p: Piece, u: number, side: 'x0' | 'x1' | 'y0' | 'y1') => {
    if (onCore(p, side)) return coreWall;
    const cl = ownTouch(p, u, side) ? null : coreLine(p, side);
    if (cl === 'far') return coreWall;
    const t = touches(p, u, side);
    // flush only where the unit across the line takes the core wall ('far'), so that the wall stays `wall` thick
    if (t && cl === 'same' && acrossFar(p, u, side)) return wall - coreWall;
    return t ? h : 0;
  };
  const OPP = { x0: 'x1', x1: 'x0', y0: 'y1', y1: 'y0' } as const;
  const acrossFar = (p: Piece, u: number, side: 'x0' | 'x1' | 'y0' | 'y1') => {
    const across = flat.filter(({ p: q, u: v }) => {
      if (v === u || q.strip !== p.strip) return false;
      const meets =
        side === 'x0' ? Math.abs(q.x1 - p.x0) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3
        : side === 'x1' ? Math.abs(q.x0 - p.x1) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3
        : side === 'y0' ? Math.abs(q.y1 - p.y0) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3
        : Math.abs(q.y0 - p.y1) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3;
      return meets;
    });
    return across.length > 0 && across.every(({ p: q }) => onCore(q, OPP[side]) || coreLine(q, OPP[side]) === 'far');
  };
  const touches = (p: Piece, u: number, side: 'x0' | 'x1' | 'y0' | 'y1') =>
    flat.some(({ p: q, u: v }) => {
      if (v === u || q.strip !== p.strip) return false;
      if (side === 'x0') return Math.abs(q.x1 - p.x0) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3;
      if (side === 'x1') return Math.abs(q.x0 - p.x1) < 1e-3 && Math.min(q.y1, p.y1) - Math.max(q.y0, p.y0) > 1e-3;
      if (side === 'y0') return Math.abs(q.y1 - p.y0) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3;
      return Math.abs(q.y0 - p.y1) < 1e-3 && Math.min(q.x1, p.x1) - Math.max(q.x0, p.x0) > 1e-3;
    });
  const perUnit = tiles.map((ts, u) => {
    const shrunk = ts.map((p) => ({
      ...p,
      x0: p.x0 + cut(p, u, 'x0'),
      x1: p.x1 - cut(p, u, 'x1'),
      y0: p.y0 + cut(p, u, 'y0'),
      y1: p.y1 - cut(p, u, 'y1'),
    }));
    // A side touching another unit only partly is pulled back as a whole – the gap that opens towards a piece of the
    // same unit is bridged again, so the unit stays one connected area with a single outline (Nutzer 11.11.2026)
    const bridges: Piece[] = [];
    for (let i = 0; i < ts.length; i++)
      for (let j = 0; j < ts.length; j++) {
        if (i === j || ts[i].strip !== ts[j].strip) continue;
        const [a, b, A, B] = [ts[i], ts[j], shrunk[i], shrunk[j]];
        if (Math.abs(a.x1 - b.x0) < 1e-3 && B.x0 - A.x1 > EPS) {
          const y0 = Math.max(A.y0, B.y0);
          const y1 = Math.min(A.y1, B.y1);
          if (y1 - y0 > EPS) bridges.push({ strip: a.strip, x0: A.x1, x1: B.x0, y0, y1 });
        }
        if (Math.abs(a.y1 - b.y0) < 1e-3 && B.y0 - A.y1 > EPS) {
          const x0 = Math.max(A.x0, B.x0);
          const x1 = Math.min(A.x1, B.x1);
          if (x1 - x0 > EPS) bridges.push({ strip: a.strip, x0, x1, y0: A.y1, y1: B.y0 });
        }
      }
    return [...shrunk, ...bridges];
  });
  // the stair wall runs round the whole core (corners included) and is exactly coreWall thick; a wall continuing it is a
  // bearing wall of the same thickness, flush with it (Nutzer 11.11.2026: „alle 25–30 cm“, keine Stummel)
  return alignCoreWalls(perUnit, cores, coreWall, wall).map((ps) => carveCoreWalls(ps, cores, coreWall).filter((p) => p.x1 - p.x0 > EPS && p.y1 - p.y0 > EPS));
}

/**
 * Stair walls: every piece facing a core side (gap up to CORE_FACE_REACH, overlapping the side) is set to exactly
 * coreWall from it over its whole side; a piece of another unit beside the core whose side lies on that wall line
 * (the wall continues the stair wall) is set to the core's edge line – the continuing wall is coreWall thick and flush.
 */
function alignCoreWalls(units: Piece[][], cores: readonly Core[], coreWall: number, wall = 0): Piece[][] {
  if (coreWall <= 0 || !cores.length) return units;
  const out = units.map((ps) => ps.map((p) => ({ ...p })));
  type Side = 'x0' | 'x1' | 'y0' | 'y1';
  // side of a piece that faces outward from the core side k, and its opposite
  const facing: Record<Side, Side> = { y1: 'y0', y0: 'y1', x1: 'x0', x0: 'x1' };
  for (const c of cores) {
    for (const k of ['x0', 'x1', 'y0', 'y1'] as Side[]) {
      const dir = k === 'x1' || k === 'y1' ? 1 : -1; // outward
      const edge = c[k];
      const line = edge + dir * coreWall;
      const alongX = k === 'y0' || k === 'y1';
      const lo = alongX ? c.x0 : c.y0;
      const hi = alongX ? c.x1 : c.y1;
      const ps = facing[k];
      // pieces facing this core side
      const hit: { u: number; a0: number; a1: number }[] = [];
      out.forEach((pieces, u) => {
        for (const p of pieces) {
          if (p.strip !== c.strip) continue;
          const a0 = alongX ? p.x0 : p.y0;
          const a1 = alongX ? p.x1 : p.y1;
          if (Math.min(a1, hi) - Math.max(a0, lo) <= EPS) continue;
          const gap = (p[ps] - edge) * dir;
          if (gap < -EPS || gap > CORE_FACE_REACH) continue;
          p[ps] = line;
          hit.push({ u, a0, a1 });
        }
      });
      // pieces of other units beside the core reaching into the continued wall line opposite a moved piece: the part
      // opposite it ends at the core edge (the continued wall is coreWall thick and flush); the rest stays (connection
      // of the unit to its other pieces)
      out.forEach((pieces, u) => {
        const next: Piece[] = [];
        for (const q of pieces) {
          const a0 = alongX ? q.x0 : q.y0;
          const a1 = alongX ? q.x1 : q.y1;
          const opp = facing[ps];
          const d = (q[opp] - edge) * dir;
          const beside = q.strip === c.strip && Math.min(a1, hi) - Math.max(a0, lo) <= EPS;
          if (!beside || d > coreWall + EPS || d < -CORE_FACE_REACH || Math.abs(d) <= EPS) {
            next.push(q);
            continue;
          }
          const opposite = hit.filter((h) => h.u !== u && Math.min(h.a1, a1) - Math.max(h.a0, a0) > EPS);
          if (!opposite.length) {
            next.push(q);
            continue;
          }
          // the separating wall at the end of the opposite piece belongs to the wall junction as well (else the piece
          // keeps a stub of `wall` width under the junction – Nutzer 11.11.2026, 20-cm-Versatz)
          const lo0 = Math.min(...opposite.map((h) => h.a0));
          const hi1 = Math.max(...opposite.map((h) => h.a1));
          const o0 = Math.max(a0, lo0 > a0 + EPS ? lo0 - wall : lo0);
          const o1 = Math.min(a1, hi1 < a1 - EPS ? hi1 + wall : hi1);
          const seg = (x: number, y: number): Piece => (alongX ? { ...q, x0: x, x1: y } : { ...q, y0: x, y1: y });
          if (o0 - a0 > EPS) next.push(seg(a0, o0));
          if (a1 - o1 > EPS) next.push(seg(o1, a1));
          const mid = seg(o0, o1);
          mid[opp] = edge;
          next.push(mid);
        }
        out[u] = next;
      });
    }
  }
  return out;
}

/** Reach (m) within which a piece side counts as facing a core: core wall, reserved shaft wall and a separating wall. */
const CORE_FACE_REACH = 1.0;

/** Pieces minus the cores grown by the core wall (rectangle difference, up to four pieces per cut). */
function carveCoreWalls(pieces: Piece[], cores: readonly Core[], coreWall: number): Piece[] {
  if (coreWall <= 0 || !cores.length) return pieces;
  let out = pieces;
  for (const c of cores) {
    const E = { x0: c.x0 - coreWall, x1: c.x1 + coreWall, y0: c.y0 - coreWall, y1: c.y1 + coreWall };
    const next: Piece[] = [];
    for (const p of out) {
      if (p.strip !== c.strip || Math.min(p.x1, E.x1) - Math.max(p.x0, E.x0) <= EPS || Math.min(p.y1, E.y1) - Math.max(p.y0, E.y0) <= EPS) {
        next.push(p);
        continue;
      }
      if (p.x0 < E.x0 - EPS) next.push({ ...p, x1: E.x0 });
      if (p.x1 > E.x1 + EPS) next.push({ ...p, x0: E.x1 });
      const mx0 = Math.max(p.x0, E.x0);
      const mx1 = Math.min(p.x1, E.x1);
      if (p.y0 < E.y0 - EPS) next.push({ ...p, x0: mx0, x1: mx1, y1: E.y0 });
      if (p.y1 > E.y1 + EPS) next.push({ ...p, x0: mx0, x1: mx1, y0: E.y1 });
    }
    out = next;
  }
  return out;
}

/**
 * Corner of two strips (Nutzer 11.11.2026: „L-förmige Wohnungen über Eck haben eine Wand mit der Stärke einer
 * Außenwand dazwischen“): the first strip runs through the corner square; its side face where the next strip attaches is
 * no facade there. Pieces lying on that face get a bridge up to the line of the next strip – flush when the unit continues
 * in the next strip, otherwise up to a separating wall.
 */
export function joinCornerWalls(tiles: Piece[][], strips: Strip[], t: number, wall: number, cores: readonly Core[] = [], coreWall = 0): Piece[][] {
  if (strips.length < 2) return tiles;
  const out = tiles.map((ts) => [...ts]);
  for (let i = 0; i + 1 < strips.length; i++) {
    const a = strips[i];
    const b = strips[i + 1];
    const side = a.dir.x * b.dir.y - a.dir.y * b.dir.x > 0 ? 1 : -1; // next strip on the +y (left) or −y side
    const face = side * (a.w / 2 - t);
    const line = side * (a.w / 2);
    // where the next strip's interior meets this strip's side (x range in strip a)
    // projected along a, then back to strip coordinates of a on its face line: with an oblique end cut (k0/k1) the
    // strip x is sheared by y·k(x) – ignoring that left a notch of ≈ y·k at the facade (Nutzer 11.11.2026 „Wandstummel“)
    const toStripX = (phys: number) => {
      let x = phys;
      for (let it = 0; it < 3; it++) x = phys - face * shearAt(a, x);
      return x;
    };
    const physAt = (x: number) => x + face * shearAt(a, x);
    const ps = [-b.w / 2 + t, b.w / 2 - t].map((y) => dot(sub(stripPoint(b, 0, y), a.origin), a.dir));
    const loP = Math.min(...ps);
    const hiP = Math.max(...ps);
    const lo = toStripX(loP);
    const hi = toStripX(hiP);
    if (hi - lo < EPS) continue;
    // a stair core on that face: the joint face is a stair wall line – the next strip's pieces come up to coreWall from
    // it (instead of the outer wall), pieces of this strip stay at the face unless their unit continues (Nutzer 11.11.2026)
    const coreOnFace = coreWall > 0 && t > coreWall && cores.some((c) => c.strip === a && Math.abs((side > 0 ? c.y1 : c.y0) - face) < 1e-3 && Math.min(c.x1, hi) - Math.max(c.x0, lo) > EPS);
    if (coreOnFace) {
      tiles.forEach((ts, u) => {
        const fromA = ts.some((q) => q.strip === a);
        out[u] = out[u].map((q) => (q.strip === b && Math.abs(q.x0 - b.startFace) < 1e-3 && !fromA ? { ...q, x0: q.x0 - (t - coreWall) } : q));
        if (!fromA) return;
        // a unit running through the corner (pieces in both strips): its next-strip piece lies on the stair wall line
        // too – fill up to coreWall from the face inside strip a along the whole joint (except where its own pieces of
        // strip a are bridged below): the wall to the core and to the neighbour beside it is coreWall thick and flush
        // (else outer-wall thick with a step – Nutzer 11.11.2026)
        const own = ts.filter((p) => p.strip === a && (side > 0 ? Math.abs(p.y1 - face) < 1e-3 : Math.abs(p.y0 - face) < 1e-3)).map((p) => [p.x0, p.x1] as const);
        for (const q of ts) {
          if (q.strip !== b || Math.abs(q.x0 - b.startFace) > 1e-3) continue;
          const qx = [q.y0, q.y1].map((y) => toStripX(dot(sub(stripPoint(b, 0, y), a.origin), a.dir)));
          let ranges: (readonly [number, number])[] = [[Math.max(lo, Math.min(...qx)), Math.min(hi, Math.max(...qx))]];
          for (const [o0, o1] of own) ranges = ranges.flatMap(([r0, r1]) => [[r0, Math.min(r1, o0)], [Math.max(r0, o1), r1]] as const).filter(([r0, r1]) => r1 - r0 > EPS);
          const yc = face + side * coreWall;
          for (const [x0, x1] of ranges) if (x1 - x0 > 0.15) out[u].push({ strip: a, x0, x1, y0: Math.min(yc, line), y1: Math.max(yc, line) });
        }
      });
    }
    tiles.forEach((ts, u) => {
      const continues = ts.some((q) => q.strip === b && q.x0 < 0.5);
      for (const p of ts) {
        if (p.strip !== a) continue;
        const onFace = side > 0 ? Math.abs(p.y1 - face) < 1e-3 : Math.abs(p.y0 - face) < 1e-3;
        if (!onFace) continue;
        // compared on the face line (physical): a piece end on an oblique end line is sheared; within SNAP the
        // bridge keeps the piece's own end (the end wall is measured along x – else a jog of a few cm)
        const SNAP = 0.2;
        const x0 = physAt(p.x0) >= loP - SNAP ? p.x0 : lo;
        const x1 = physAt(p.x1) <= hiP + SNAP ? p.x1 : hi;
        if (x1 - x0 < EPS) continue;
        if (coreOnFace && !continues) continue; // the wall line is the stair wall line: this side stays at the face
        const to = continues ? line : line - side * wall;
        if ((to - face) * side < EPS) continue;
        out[u].push({ strip: a, x0, x1, y0: Math.min(face, to), y1: Math.max(face, to) });
      }
    });
  }
  return out;
}

/**
 * Access check: length of contact between a unit's tiles and the non-facade sides of a core (strip coordinates,
 * tolerance for separating walls). Exported for tests.
 */
/** gemeinsame Kantenlänge zweier Rechtecke verschiedener Strips (nahezu parallele Kanten mit Abstand ≤ tol) */
function worldEdgeContact(a: Piece, b: Piece, tol: number): number {
  const corners = (q: Piece): V[] => [stripPoint(q.strip, q.x0, q.y0), stripPoint(q.strip, q.x1, q.y0), stripPoint(q.strip, q.x1, q.y1), stripPoint(q.strip, q.x0, q.y1)];
  const ea = corners(a);
  const eb = corners(b);
  let best = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = ea[i] as V;
    const p1 = ea[(i + 1) % 4] as V;
    const L = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (L < EPS) continue;
    const d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
    for (let j = 0; j < 4; j++) {
      const q0 = eb[j] as V;
      const q1 = eb[(j + 1) % 4] as V;
      const M = Math.hypot(q1.x - q0.x, q1.y - q0.y);
      if (M < EPS) continue;
      if (Math.abs(((q1.x - q0.x) * d.y - (q1.y - q0.y) * d.x) / M) > 0.05) continue;
      const dist = Math.abs((q0.x - p0.x) * d.y - (q0.y - p0.y) * d.x);
      if (dist > tol) continue;
      const t0 = (q0.x - p0.x) * d.x + (q0.y - p0.y) * d.y;
      const t1 = (q1.x - p0.x) * d.x + (q1.y - p0.y) * d.y;
      best = Math.max(best, Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)));
    }
  }
  return best;
}

export function coreContact(unit: Piece[], cores: Core[], tol = 0.5): number {
  let best = 0;
  for (const c of cores)
    for (const p of unit) {
      if (p.strip !== c.strip) {
        // Stück eines anderen Strips (zweiter Arm eines Eckabschnitts am Eckkern mit Stichflur): Kantenkontakt in Weltkoordinaten
        best = Math.max(best, worldEdgeContact(p, c, tol));
        continue;
      }
      const yOverlap = Math.min(p.y1, c.y1) - Math.max(p.y0, c.y0);
      const xOverlap = Math.min(p.x1, c.x1) - Math.max(p.x0, c.x0);
      if (Math.abs(p.x1 - c.x0) <= tol || Math.abs(p.x0 - c.x1) <= tol) best = Math.max(best, yOverlap);
      if (p.y0 >= c.y1 - EPS && p.y0 - c.y1 <= tol) best = Math.max(best, xOverlap);
      if (p.y1 <= c.y0 + EPS && c.y0 - p.y1 <= tol) best = Math.max(best, xOverlap); // flipped
    }
  return best;
}

/**
 * Corner block (two strips meeting at about 90°): the staircase core sits in the unlit inner corner of the corner
 * square, the units are arranged along the facades around it (after architectural review):
 *   A – first arm (through-unit, both facades) + the band in front of the core up to the core's middle
 *   B – the outer corner (two facades) in front of the core
 *   C – second arm (through-unit) + the piece beside the core on the end facade
 * Every unit touches the core directly; no unit lies in the inner corner. Layout for an inner side at +y (left
 * turn); `mirror` is set for right turns. 2 units: A+B merge; other counts → null (regular layout).
 */
function layoutCornerLegacy(
  strips: Strip[],
  shares: number[],
  w: number,
  y0: number,
  y1: number,
  coreW: number,
  coreD: number,
  shaft: number,
): { layout: BlockLayout; mirror: boolean } | null {
  if (strips.length !== 2 || shares.length < 2 || shares.length > 4) return null;
  const [s0, s1] = strips;
  const cross = s0.dir.x * s1.dir.y - s0.dir.y * s1.dir.x;
  const dot = s0.dir.x * s1.dir.x + s0.dir.y * s1.dir.y;
  if (Math.abs(dot) > 0.2) return null; // only near-orthogonal corners
  const xa = s0.startFace;
  const xs = s0.len - s1.w; // inner corner (start of the corner square; Tiefe des zweiten Schenkels)
  const xb = s0.len - s0.endFace;
  const arm1 = s1.len - s1.endFace - s1.startFace;
  // zweiter Schenkel mit eigener Tiefe (Tiefe je Schenkel): seine Querlage [b0, b1] und Innentiefe DB
  const tw = w / 2 - y1;
  const b0 = -s1.w / 2 + tw;
  const b1 = s1.w / 2 - tw;
  const DB = b1 - b0;
  const fyi = y1 - coreD - shaft; // front edge of the band in front of the core
  if (xs - xa < 2.5 || arm1 < 2.5 || xb - xs < coreW + 2.5 || fyi - y0 < 3) return null;
  const cx0 = xs;
  const cx1 = xs + coreW;
  const cores: Core[] = [{ strip: s0, x0: cx0, x1: cx1, y0: y1 - coreD, y1 }];
  const piece = (st: Strip, x0: number, x1: number, ya: number, yb: number): Piece => ({ strip: st, x0, x1, y0: ya, y1: yb });
  // regions
  const C: Piece[] = [piece(s0, cx1, xb, fyi, y1), piece(s1, s1.startFace, s1.len - s1.endFace, b0, b1)];
  const areaC = (xb - cx1) * (y1 - fyi) + arm1 * DB;
  const armA = piece(s0, xa, xs, y0, y1);
  const areaArmA = (xs - xa) * (y1 - y0);
  const band = fyi - y0;
  const tiles: Piece[][] = shares.map(() => []);
  const order = shares.map((_, i) => i).sort((u, v) => shares[v] - shares[u] || u - v); // largest first
  if (shares.length === 2) {
    // A+B: first arm + whole band in front of the core; C: second arm + piece beside the core
    const ab = [armA, piece(s0, xs, xb, y0, fyi)];
    const areaAB = areaArmA + (xb - xs) * band;
    const [big, small] = order;
    tiles[areaAB >= areaC ? big : small] = ab;
    tiles[areaAB >= areaC ? small : big] = C;
    return { layout: { cores, tiles }, mirror: cross < 0 };
  }
  // split xm within the core's front (both A and B keep ≥ DOOR of core contact)
  const fitXm = (targetA: number) => Math.min(cx1 - DOOR, Math.max(cx0 + DOOR, xs + (targetA - areaArmA) / band));
  const regionsFor = (xm: number) => ({
    A: { pieces: [armA, piece(s0, xs, xm, y0, fyi)], area: areaArmA + (xm - xs) * band },
    B: { pieces: [piece(s0, xm, xb, y0, fyi)], area: (xb - xm) * band },
  });
  if (shares.length === 4) {
    // 4 Wohnungen am Eckkern (Nutzer 12.11.2026): das Stück neben dem Kern wird quer geteilt bei ym – C1 (einseitig an der
    // Stirnfassade) und C2 (zweiter Arm + oberer Teil des Stücks); beide berühren die Kernseite cx1 auf derselben Leiste
    // (je ≥ DOOR). A und B wie bisher über die Teilung xm des Bands vor dem Kern. Zuordnung: die Permutation der Wohnungen
    // auf die vier Regionen mit der kleinsten relativen Flächenabweichung (xm und ym je Permutation passend gewählt).
    const sideW = xb - cx1;
    const ymLo = y1 - coreD + DOOR;
    const ymHi = y1 - DOOR;
    if (sideW < 2.5 || ymHi < ymLo) return null;
    const areaArm1 = arm1 * DB;
    const areaSide = sideW * (y1 - fyi);
    const fitYm = (targetC1: number) => Math.min(ymHi, Math.max(ymLo, fyi + targetC1 / sideW));
    const total4 = shares.reduce((a, b) => a + b, 0);
    const net4 = areaArmA + (xb - xs) * band + areaSide + areaArm1;
    const want4 = (u: number) => (net4 * shares[u]) / total4;
    const perms: number[][] = [];
    const permute = (rest: number[], acc: number[]) => { if (!rest.length) { perms.push(acc); return; } rest.forEach((u, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, u])); };
    permute([0, 1, 2, 3], []);
    let best: { cost: number; p: number[]; xm: number; ym: number } | null = null;
    for (const p of perms) {
      const [uA, uB, uC1, uC2] = p;
      const xm = fitXm(want4(uA));
      const ym = fitYm(want4(uC1));
      const r = regionsFor(xm);
      const areaC1 = sideW * (ym - fyi);
      const areaC2 = areaArm1 + sideW * (y1 - ym);
      const dev = (area: number, u: number) => ((area - want4(u)) / want4(u)) ** 2;
      const cost = dev(r.A.area, uA) + dev(r.B.area, uB) + dev(areaC1, uC1) + dev(areaC2, uC2);
      if (!best || cost < best.cost - 1e-9) best = { cost, p, xm, ym };
    }
    const [uA, uB, uC1, uC2] = best!.p;
    const r = regionsFor(best!.xm);
    tiles[uA] = r.A.pieces;
    tiles[uB] = r.B.pieces;
    tiles[uC1] = [piece(s0, cx1, xb, fyi, best!.ym)];
    tiles[uC2] = [piece(s0, cx1, xb, best!.ym, y1), piece(s1, s1.startFace, s1.len - s1.endFace, b0, b1)];
    return { layout: { cores, tiles }, mirror: cross < 0 };
  }
  // 3 units: largest → largest region; split of the band between A and B balances the other two
  const [big, u2, u3] = order;
  // C is fixed; give it the largest unit if it is the largest region, else to A/B by size
  const total = shares.reduce((a, b) => a + b, 0);
  const net = areaArmA + (xb - xs) * band + areaC;
  const want = (u: number) => (net * shares[u]) / total;
  let assignC = big;
  let ab: [number, number] = [u2, u3];
  // if C fits the smallest unit better than the largest, swap roles
  if (Math.abs(areaC - want(u3)) < Math.abs(areaC - want(big))) {
    assignC = u3;
    ab = [big, u2];
  }
  // the bigger of the two remaining goes to the outer corner (B), the other to the first arm (A)
  const [uB, uA] = shares[ab[0]] >= shares[ab[1]] ? ab : [ab[1], ab[0]];
  const xm = fitXm(want(uA));
  const r = regionsFor(xm);
  tiles[assignC] = C;
  tiles[uA] = r.A.pieces;
  tiles[uB] = r.B.pieces;
  return { layout: { cores, tiles }, mirror: cross < 0 };
}

/**
 * Plan one block: geometry, areas and meshes for all floors.
 */
/**
 * Point house plan: a free-standing, roughly square block gets an inner core in its centre and four units in
 * a pinwheel around it – every unit touches the core on one side, every unit has two facades. Null if the block is too
 * small for core + four units.
 */
/**
 * Eckmodul (Nutzer 12.11.2026, Dok. 41): Teilung nach den Regeln A–D der {@link divideCorner} (keine Streifen, Typ nach
 * Fläche, Obergrenze 4 Zi, Fassadenlänge) – die Felder umgeben den Eckkern, größere Ecken werden durch mehr Wohnungen je
 * Kern gelöst. Findet sich keine regelkonforme Teilung (z. B. sehr langer Arm: Wohnungen ohne Kern), bleibt die alte
 * Teilung (layoutCornerLegacy) erhalten; `violations` zählt dann die verletzten Regeln, damit die Variantenwahl in
 * building.ts eine andere Variante vorzieht. `types` = Typ je Kachel nach Fläche (Regel B).
 */
/**
 * Schiefer Eckknick (1–12° neben 90°): der Generator plant ihn rechtwinklig (host/skew.ts: Schenkel B um −Δ um den Knick K
 * gedreht und um c = h·tan|Δ| zum Knick verschoben, Teilung des Schenkels B entsprechend gedreht, danach zurück). Die
 * Eckteilung wird deshalb im rektifizierten Rahmen gebildet (`strips` = Streifen der rektifizierten Mittellinie) und
 * für den Generator als Urbild unter dieser Rektifizierung geschrieben (`preimage`), sodass sie dort exakt achsparallel ankommt.
 */
export interface CornerSkew {
  K: V;
  /** echte Innenecke (Drehpunkt) */
  P: V;
  /** Richtung des zweiten Schenkels (echt) und in der rechtwinkligen Fassung */
  dB: V;
  dBrect: V;
  delta: number;
  c: number;
  h: number;
  /** Drehwinkel der Mittellinie am Knick (90 = rechtwinklig; > 90 spitze Innenecke, das Gelenk schrumpft) */
  turnDeg: number;
  /** echte Mittellinie */
  cl: V[];
  /** Streifen der rektifizierten Mittellinie */
  strips: Strip[];
}
/** halbe Kernwandstärke: so weit liegt die Kernkante hinter der Flucht der Außenwand an der Innenecke (Außenflächen bündig) */
const CORE_FLUSH_INSET = 0.125;
const SKEW_MIN_DEG = 1;
/** spitze Ecken (Innenwinkel ab 60°, Nutzer 13.12.2026: Ecktreppenhaus statt Stoß) – wie host/skew.ts MAX_SKEW_DEG */
const SKEW_MAX_DEG = 30;
/** Knotenmodul (Dok. 69 §10): stumpfe Ecken bis 150° Innenwinkel rechtwinklig teilen und zurückdrehen (wie host/skew.ts MAX_OBTUSE_SKEW_DEG) */
// abgeschaltet wie host/skew.ts MAX_OBTUSE_SKEW_DEG (21.11.2026, Dok. 69 §11); wieder einschalten: 60
const SKEW_MAX_OBTUSE_DEG = 12;
/** Knotenmodul: ab dieser Abweichung (stumpf) dreht der Generator um die Außenecke (wie host/skew.ts KNOT_MIN_DEV_DEG) */
const KNOT_MIN_DEV_DEG = 12;
const SKEW_TOL = 0.05;

function cornerSkew(cl: V[], ws: readonly number[], cfg: BlockPlanConfig, startGable: boolean, endGable: boolean): CornerSkew | null {
  if (cl.length !== 3) return null;
  // Tiefe je Schenkel: die Innenecke ist der Schnitt der Innenfassaden (halbe Tiefe h_A bzw. h_B), wie in host/skew.ts rectifyBends
  const [wA, wB] = segmentDepths(ws, 2);
  const K = cl[1];
  const dA = norm(sub(K, cl[0]));
  const dB = norm(sub(cl[2], K));
  const turnDeg = (Math.acos(Math.max(-1, Math.min(1, dot(dA, dB)))) * 180) / Math.PI;
  const dev = Math.abs(turnDeg - 90);
  if (turnDeg < Math.min(45, 90 - SKEW_MAX_OBTUSE_DEG - 1e-6) || dev < SKEW_MIN_DEG || dev > (turnDeg < 90 ? SKEW_MAX_OBTUSE_DEG : SKEW_MAX_DEG) + 0.01) return null;
  const sgn = dA.x * dB.y - dA.y * dB.x > 0 ? 1 : -1;
  const dBrect = { x: -sgn * dA.y, y: sgn * dA.x };
  const delta = Math.atan2(dBrect.x * dB.y - dBrect.y * dB.x, dot(dBrect, dB));
  const h = wA / 2;
  const hB = wB / 2;
  const c = h * Math.tan(Math.abs(delta));
  // Drehpunkt = echte Innenecke (host/skew.ts rectifyBends): Schenkel B starr um Pi, Knick der Fassung auf der Achse von A
  const nA = { x: -sgn * dA.y, y: sgn * dA.x };
  const nB = { x: -sgn * dB.y, y: sgn * dB.x };
  const P = lineX(add(K, mul(nA, h)), dA, add(K, mul(nB, hB)), dB);
  // Knotenmodul (stumpf über KNOT_MIN_DEV_DEG, Dok. 69 §10): Drehpunkt ist die Außenecke – die Außenfassaden bleiben, der Keil geht in
  // die Räume des Gelenks (wie host/skew.ts rectifyBends und segmentation.ts obtuseLegGrowth)
  const pivot = turnDeg < 90 && dev > KNOT_MIN_DEV_DEG ? lineX(sub(K, mul(nA, h)), dA, sub(K, mul(nB, hB)), dB) : P;
  const q = rotAbout(cl[2], pivot, -delta);
  const Kr = lineX(K, dA, q, dBrect);
  const rectCl = [cl[0], { x: round(Kr.x), y: round(Kr.y) }, { x: round(q.x), y: round(q.y) }];
  return { K, P, dB, dBrect, delta, c, h, turnDeg, cl, strips: buildStrips(rectCl, ws, cfg, startGable, endGable) };
}

function lineX(p: V, d: V, q: V, e: V): V {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return { ...p };
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}

function rotAbout(p: V, c: V, a: number): V {
  const s = Math.sin(a);
  const co = Math.cos(a);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
}

/**
 * Wie `rectifyTeilung` (host/skew.ts) die Felder behandelt: ein Feld wird gedreht (um −Δ um K, Punkte hinter der Gelenkgrenze
 * zusätzlich um −c verschoben), wenn der Schwerpunkt seiner Kachel-Schwerpunkte jenseits des Gelenks liegt (näher am zweiten Schenkel
 * und weiter als h vom Knick). `preimage` ist die Umkehrung: Koordinaten, die der Host auf die rektifizierte Lage abbildet.
 */
function skewTools(sk: CornerSkew): { after: (rects: TeilungPt[][]) => boolean; preimage: (rects: TeilungPt[][]) => TeilungPt[][] } {
  const { K, P, delta, cl } = sk;
  const centroid = (pts: V[]): V => ({ x: pts.reduce((t, p) => t + p.x, 0) / (pts.length || 1), y: pts.reduce((t, p) => t + p.y, 0) / (pts.length || 1) });
  const nearestSeg = (p: V): number => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const d = sub(cl[i + 1], cl[i]);
      const t = Math.max(0, Math.min(1, dot(sub(p, cl[i]), d) / (dot(d, d) || 1)));
      const dd = Math.hypot(p.x - (cl[i].x + d.x * t), p.y - (cl[i].y + d.y * t));
      if (dd < bd - 1e-9) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  const dBn = norm(sub(cl[2], K));
  const after = (rects: TeilungPt[][]): boolean => {
    const cs = rects.filter((r) => r.length).map(centroid);
    if (!cs.length) return false;
    const p = centroid(cs);
    return nearestSeg(p) >= 1 && dot(sub(p, P), dBn) > SKEW_TOL;
  };
  const inv = (r: V): V => {
    const p = rotAbout(r, P, delta);
    return { x: round(p.x), y: round(p.y) };
  };
  void K;
  return { after, preimage: (rects) => rects.map((r) => r.map(inv)) };
}

/** Kennzahlen der Eckteilung nach Lärm (Regel UMW-L12) für Teilung.noise */
type CornerNoiseStats = Pick<TeilungNoise, 'stage' | 'loudOnly' | 'loudOnlyBedroomUnits' | 'loudBedrooms' | 'quietFacadeM' | 'quietSlots' | 'mixKept' | 'coreAlt' | 'coreAt' | 'l4Quiet' | 'unitsAlt' | 'mixLeft'>;

function layoutCorner(
  strips: Strip[],
  shares: number[],
  w: number,
  y0: number,
  y1: number,
  coreW: number,
  coreD: number,
  shaft: number,
  startGable: boolean,
  endGable: boolean,
  skew: CornerSkew | null,
  /** Podeststreifen (Tiefe ab Kernunterkante) und Stichflur des Eckkerns – siehe CornerGeom.landD/stich */
  access: { landD?: number; stich?: number; noLegacy?: boolean; legacyOnly?: boolean; noL4Skew?: boolean; exclude?: string[]; noise?: BlockNoisePlan | null; noiseKeep?: boolean; noiseReport?: boolean; noiseHoldMix?: boolean; noiseMeasureOnly?: boolean } = {},
): { layout: BlockLayout; mirror: boolean; types: UnitType[]; violations: number; teilungLayout?: BlockLayout; preimage?: (boolean | boolean[])[]; sig?: string; noise?: CornerNoiseStats; noiseTypesChanged?: boolean; noiseBlind?: { types: UnitType[]; loudBedrooms: number } } | null {
  if (strips.length !== 2 || shares.length < 2 || shares.length > 5) return null;
  const [s0, s1] = strips;
  const cross = s0.dir.x * s1.dir.y - s0.dir.y * s1.dir.x;
  // Geometrie der Teilung: bei schiefem Knick die rektifizierte Fassung (r0/r1), sonst die echten Streifen
  const [r0, r1] = skew && skew.strips.length === 2 ? skew.strips : [s0, s1];
  // rechtwinklig muss die Fassung sein, in der geteilt wird (stumpfe Ecke des Knotenmoduls: die rektifizierte)
  const dot = r0.dir.x * r1.dir.x + r0.dir.y * r1.dir.y;
  if (Math.abs(dot) > 0.2) return null;
  const ds = s0.len - r0.len;
  // Tiefe je Schenkel: das Eckquadrat ist so lang wie der zweite Schenkel tief; der zweite Arm liegt in seinem Strip bei [b0, b1]
  const xs = r0.len - r1.w;
  const xb = r0.len - r0.endFace;
  const fyi = y1 - coreD - shaft;
  const arm1 = r1.len - r1.endFace - r1.startFace;
  const tw = w / 2 - y1;
  const b0 = -r1.w / 2 + tw;
  const b1 = r1.w / 2 - tw;
  const DB = b1 - b0;
  const geom: CornerGeom = { xa: r0.startFace, xs, xb, cx0: xs, cx1: xs + coreW, y0, y1, fyi, coreY0: y1 - coreD, arm1, startGable, endGable, door: DOOR };
  if (Math.abs(DB - (y1 - y0)) > 1e-6) geom.armD = DB;
  if (access.landD !== undefined) geom.landD = access.landD;
  if (access.stich) geom.stich = access.stich;
  if (access.exclude?.length) geom.exclude = access.exclude;
  const tools = skew ? skewTools(skew) : null;
  // Knotenmodul (Dok. 69 §10): über KNOT_MIN_DEV_DEG hinaus (stumpfe Ecke) geht die Teilung rechtwinklig an den Host
  // nur stumpf (host/skew.ts: knot nur bei turnDeg < 90) – spitze Ecken über 12° dreht der Host wie die leicht schiefen
  const wideSkew = !!skew && skew.turnDeg < 90 && Math.abs(skew.delta) > (KNOT_MIN_DEV_DEG * Math.PI) / 180 + 1e-6;
  const mirrored = cross < 0;
  // Eckkern mit Stichflur: das Feld im zweiten Arm reicht bis an die Kernoberkante (Wandzone der Innenfassade des ersten
  // Strips, Breite w/2 − y1), damit es den Stichflur berührt – sonst endet es eine Wandstärke davor und hat keinen Eingang
  const armX0 = (a: Strip): number => (access.stich ? Math.min(a.startFace, -(w / 2 - y1)) : a.startFace);
  // Kern bündig an der Innenecke (Nutzer 23.11.2026: die Kernwand zum zweiten Arm lag 0,325 m neben der Achse der Außenwand des ersten
  // Arms, der Plan ging an der Gebäudeecke nicht auf): Eckkern in der Innenecke – die Linie zwischen Eckquadrat/Kern und zweitem Arm
  // rückt aus der Wandzone der Hoffassade (w/2 − y1) bis eine halbe Kernwandstärke hinter die Flucht der Außenwand; die Außenfläche
  // der Kernwand liegt dann bündig mit der Außenfläche der Außenwand. Der Kern wird um dieses Maß tiefer (Band vor dem Kern und
  // seine Muster bleiben, der Stichflur wird entsprechend länger), das Feld im zweiten Arm beginnt entsprechend später. Nur beim
  // Eckkern mit Stichflur (dort reicht das Feld des zweiten Arms bis an die Kernoberkante); nicht beim Kern an der Außenfassade
  // (coreAt). Vergleich an der Eck-Matrix 23.11.2026 (114 Ecken): wie bisher 107 sauber; diese Fassung 106; Kern verschoben statt
  // tiefer 99; nur der Kern gerückt (Feld des zweiten Arms mit Kerbe) 106, aber mehr Ecken in Rückdreh-Stufe 3.
  const lift = access.stich ? Math.max(0, tw - CORE_FLUSH_INSET) : 0;
  /** Feld des zweiten Arms ab der gerückten Linie */
  const armPieces = (a: Strip, start: number): Piece[] => [{ strip: a, x0: start + lift, x1: a.len - a.endFace, y0: b0, y1: b1 }];
  /** Felder des Eckquadrats neben dem Kern bis an die gerückte Linie (siehe lift) */
  const lifted = (r: CRect): CRect => (lift > 0 && r.f === 0 && r.x0 >= geom.cx1 - 1e-6 && Math.abs(r.y1 - y1) < 1e-6 ? { ...r, y1: y1 + lift } : r);
  const ptsOf = (p: Piece): TeilungPt[] => rectToBuilding(p.strip, p.x0, p.x1, mirrored ? -p.y1 : p.y0, mirrored ? -p.y0 : p.y1);
  /** Kacheln eines Felds für den Host (siehe geom.fieldOk); null, wenn der Host das Feld nicht richtig dreht */
  const plan = (rects0: CRect[]): { pieces: Piece[]; pre: boolean | boolean[] } | null => {
    if (!tools) return null;
    const rects = rects0.map(lifted);
    const base: Piece[] = rects.flatMap((r) => (r.f === 1 ? armPieces(r1, armX0(r1)) : [{ strip: r0, x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 }]));
    // Knotenmodul (stumpfe Ecke, Dok. 69 §10): die Teilung geht schon rechtwinklig an den Host, er dreht nichts (host/skew.ts
    // rectifyTeilung, `wide`) – jedes Feld kommt so an, wie es hier geteilt wurde
    if (wideSkew) return { pieces: base, pre: false };
    for (let n = 1; n <= 5; n++) {
      const pieces = n === 1 ? base : base.flatMap((p) => (p.strip === r0 ? Array.from({ length: n }, (_, i) => ({ ...p, x0: p.x0 + ((p.x1 - p.x0) * i) / n, x1: p.x0 + ((p.x1 - p.x0) * (i + 1)) / n })) : [p]));
      if (!tools.after(pieces.map(ptsOf))) return { pieces, pre: false };
    }
    if (!rects.some((r) => r.f === 0) && tools.after(tools.preimage(base.map(ptsOf)))) return { pieces: base, pre: true };
    return null;
  };
  const guard = !access.legacyOnly && xs - r0.startFace >= 2.5 && arm1 >= 2.5 && xb - xs >= coreW + 2.5 && fyi - y0 >= 3;
  if (guard) {
    if (skew) {
      // Ein Feld mit Rechteck am ersten Schenkel darf der Host nicht drehen (sonst liegt sein Stück neben dem Kern schief):
      // sein Schwerpunkt der Kachel-Schwerpunkte darf nicht jenseits des Gelenks liegen. Gegebenenfalls wird das Stück am
      // ersten Schenkel in mehrere gleiche Kacheln geteilt (gleiche Fläche, der Schwerpunkt rückt zum Kern); das Feld im
      // zweiten Schenkel allein wird als Urbild geschrieben.
      geom.fieldOk = (rects) => !!plan(rects);
      geom.variant = `skew${skew.delta.toFixed(4)}${mirrored ? 'm' : ''}`;
      // 4-Zi-Eckmuster in schiefen Ecken (Nutzer 14.11.2026, Leipziger 1: die 3-Zi im großen Eckfeld bekam eine Diele von 16 m² und
      // einen Abstellkeil): Eck-Matrix 14.11.2026 88°/92° 12 von 12, 96° 0 von 6 – deshalb schreibt planBlock die bisherige Teilung
      // als Ersatz (Teilung.alt), auf die der Server zurückfällt, wenn die Ecke mit dem 4-Zi-Muster keinen Grundriss bekommt
      if (access.noL4Skew) geom.l4Ok = false;
    }
    // Regel UMW-L12: laute Seite im Rahmen der Eckteilung (y0 = Außenseite der Drehung; ungespiegelt rechts, gespiegelt links der
    // Mittellinie), gestuft: keine Felder nur an der lauten Seite → nur 1 Zi dort → möglichst wenige Schlafräume ohne ruhigen Fensterplatz
    const nz = access.noise ? { loud: (access.noise.loud === (mirrored ? 'left' : 'right') ? 'y0' : 'y1') as 'y0' | 'y1', gableQuiet: access.noise.gableQuiet } : null;
    let fields: ReturnType<typeof divideCorner> = null;
    let noiseStage: TeilungNoise['stage'] = 'none';
    let typesChanged = false;
    let blindInfo: { types: UnitType[]; loudBedrooms: number } | undefined;
    let freeInfo: TeilungNoise['mixKept'];
    // Teilung ohne Lärm, Lärmregel nur gemessen (PlanBlockInput.noiseMeasureOnly): dieselbe Teilung wie ohne Lärmwerte, Kennzahlen der Eckteilung
    if (nz && access.noiseMeasureOnly) fields = divideCorner(geom, shares);
    else if (nz) {
      // Teilung ohne Lärm als Bezug für den Wohnungsmix (`noiseKeep`: nur Teilungen mit denselben Typen, building.ts)
      const blind = divideCorner(geom, shares);
      if (blind) {
        const gN: CornerGeom = { ...geom, noise: { ...nz, stage: 'min' } };
        blindInfo = { types: blind.map((f) => f.type), loudBedrooms: blind.reduce((s, f) => s + loudBedrooms(gN, f.rects, f.type), 0) };
      }
      const keep = blind ? blind.map((f) => f.type).sort().join(',') : undefined;
      for (const stage of ['strict', 'studio', 'min'] as const) {
        fields = divideCorner({ ...geom, noise: { ...nz, stage, ...(access.noiseKeep && keep !== undefined ? { keepTypes: keep } : {}) } }, shares);
        if (fields) {
          noiseStage = stage;
          break;
        }
      }
      if (!fields) fields = blind;
      typesChanged = !!fields && keep !== undefined && fields.map((f) => f.type).sort().join(',') !== keep;
      // Wohnungsmix hält die Typen der Teilung ohne Lärm fest (building.ts): Kennzahlen der Teilung mit freien Typen für den Befund
      if (access.noiseKeep && keep !== undefined) {
        const gN: CornerGeom = { ...geom, noise: { ...nz, stage: 'min' } };
        let free: ReturnType<typeof divideCorner> = null;
        for (const stage of ['strict', 'studio', 'min'] as const) if (!free) free = divideCorner({ ...geom, noise: { ...nz, stage } }, shares);
        if (free && free.map((f) => f.type).sort().join(',') !== keep)
          freeInfo = {
            loudOnlyBedroomUnits: free.filter((f) => !quietFacade(gN, f.rects) && bedroomsOf([f.type]) > 0).length,
            loudBedrooms: free.reduce((s, f) => s + loudBedrooms(gN, f.rects, f.type), 0),
          };
      }
    } else fields = divideCorner(geom, shares);
    // Regel UMW-L12 im Eckmodul (Prüfung 16.11.2026): andere Kernlagen, 4-Zi mit ruhiger Fassade und andere Wohnungszahl – gemessen mit
    // denselben Feldregeln A–D wie die Teilung; eine Kernlage an der Außenfassade gilt, wenn sie weniger Wohnungen mit Schlafraum nur an
    // der lauten Seite ergibt (nur rechtwinklige Ecken: die schiefe Ecke dreht der Host um den Kern der Innenecke)
    let coreAt: 'street' | 'outer' | undefined;
    let coreAlt: TeilungNoise['coreAlt'];
    let l4Quiet: boolean | undefined;
    let unitsAlt: TeilungNoise['unitsAlt'];
    let mixLeft: TeilungNoise['mixLeft'];
    if (nz && fields && access.noiseReport) {
      const lobOf = (fs: readonly { rects: CRect[]; type: UnitType }[], at?: 'street' | 'outer'): number => {
        const gq: CornerGeom = { ...geom, ...(at ? { coreAt: at } : {}), noise: { ...nz, stage: 'min' } };
        return fs.filter((f) => !quietFacade(gq, f.rects) && bedroomsOf([f.type]) > 0).length;
      };
      const staged = (g: CornerGeom, sh: number[], keepTypes?: string): { fields: NonNullable<ReturnType<typeof divideCorner>>; stage: 'strict' | 'studio' | 'min' } | null => {
        // 'min' ist die schwächste Stufe: ohne Teilung dort gibt es auch keine strengere (spart die teuren Suchen ohne Ergebnis)
        const div = (stage: 'strict' | 'studio' | 'min') => divideCorner({ ...g, noise: { ...nz, stage, ...(keepTypes !== undefined ? { keepTypes } : {}) } }, sh);
        const min = div('min');
        if (!min) return null;
        for (const stage of ['strict', 'studio'] as const) {
          const f = div(stage);
          if (f) return { fields: f, stage };
        }
        return { fields: min, stage: 'min' };
      };
      const keepNow = access.noiseKeep && typesChanged === false && blindInfo ? fields.map((f) => f.type).sort().join(',') : undefined;
      const outerGeom = (at: 'street' | 'outer'): CornerGeom => {
        const { stich: _s, fieldOk: _f, ...rest } = geom;
        void _s;
        void _f;
        return { ...rest, coreAt: at };
      };
      let lobNow = lobOf(fields);
      if (nz.loud === 'y0') {
        coreAlt = { street: null, outer: null };
        for (const at of ['street', 'outer'] as const) {
          const r = staged(outerGeom(at), shares, keepNow);
          const lob = r ? lobOf(r.fields, at) : null;
          coreAlt[at] = lob;
          if (r && lob !== null && lob < lobNow && !skew) {
            lobNow = lob;
            coreAt = at;
            fields = r.fields;
            noiseStage = r.stage;
          }
        }
      }
      // 4-Zi nur an der lauten Seite: gibt es eine Teilung mit denselben Typen, deren 4-Zi eine ruhige Fassade hat (jede geprüfte Kernlage)?
      const gq: CornerGeom = { ...geom, ...(coreAt ? { coreAt } : {}), noise: { ...nz, stage: 'min' } };
      if (fields.some((f) => f.type === '3-bed' && !quietFacade(gq, f.rects))) {
        const types = fields.map((f) => f.type).sort().join(',');
        l4Quiet = [geom, ...(nz.loud === 'y0' ? [outerGeom('street'), outerGeom('outer')] : [])].some((g) => !!staged({ ...g, l4QuietOnly: true }, shares, types));
      }
      // eine Wohnung mehr bzw. weniger (freie Typen, Innenecke): der kleinste Anteil doppelt bzw. ohne den kleinsten Anteil
      if (lobNow > 0) {
        const min = Math.min(...shares);
        const fewer = shares.length > 2 ? staged(geom, (() => { const i = shares.indexOf(min); return shares.filter((_, j) => j !== i); })()) : null;
        const more = shares.length < 5 ? staged(geom, [...shares, min]) : null;
        unitsAlt = { fewer: fewer ? lobOf(fewer.fields) : null, more: more ? lobOf(more.fields) : null };
        // Nutzerentscheid 16.11.2026 („Mix kann verlassen werden“): bei sehr hohem Lärm an der lauten Seite (Lnight ≥ 60 dB(A) bzw.
        // La ≥ 76 dB(A), BlockNoisePlan.veryHigh) nimmt das Eckmodul die Teilung mit einer Wohnung mehr bzw. weniger, wenn sie weniger
        // Wohnungen mit Schlafraum nur an der lauten Seite ergibt – auch wenn der Wohnungsmix dann ±10 % verlässt (building.ts weist die
        // Abweichung aus und nimmt diese Module nicht in die Mixprüfung keepNoiseTypes). Gleich viele: die Mix-treue Teilung bleibt.
        // `noiseHoldMix`: Ersatzteilung mit gehaltenem Mix (building.ts, Rückfall des Servers, wenn die neue Teilung nicht plant)
        if (access.noise!.veryHigh && !access.noiseHoldMix) {
          const lbOf = (fs: readonly { rects: CRect[]; type: UnitType }[]): number => {
            const gN: CornerGeom = { ...geom, noise: { ...nz, stage: 'min' } };
            return fs.reduce((s, f) => s + loudBedrooms(gN, f.rects, f.type), 0);
          };
          let best: { r: NonNullable<ReturnType<typeof staged>>; lob: number; lb: number } | null = null;
          for (const r of [more, fewer]) {
            if (!r) continue;
            const lob = lobOf(r.fields);
            const lb = lbOf(r.fields);
            if (lob < lobNow && (!best || lob < best.lob || (lob === best.lob && lb < best.lb))) best = { r, lob, lb };
          }
          if (best) {
            mixLeft = { types: best.r.fields.map((f) => f.type), typesHeld: fields.map((f) => f.type), loudOnlyBedroomUnitsHeld: lobNow };
            fields = best.r.fields;
            noiseStage = best.r.stage;
            coreAt = undefined;
            lobNow = best.lob;
            freeInfo = undefined;
            // Befund zur 4-Zi-Wohnung nur, wenn die gewählte Teilung noch eine 4-Zi-Wohnung nur an der lauten Seite hat
            const gq2: CornerGeom = { ...geom, noise: { ...nz, stage: 'min' } };
            if (!fields.some((f) => f.type === '3-bed' && !quietFacade(gq2, f.rects))) l4Quiet = undefined;
          }
        }
      }
    }
    if (nz && fields && blindInfo) typesChanged = fields.map((f) => f.type).sort().join(',') !== [...blindInfo.types].sort().join(',');
    if (fields) {
      // echte Kacheln: rechts der Kernflanke um die Streckendifferenz zwischen echter und rektifizierter Fassung verschoben
      const mx = (x: number): number => (x > geom.cx1 + EPS ? x + ds : x);
      // Kern an der Außenfassade: kein Stichflur, der zweite Arm beginnt an seiner Stirnseite
      const armStart = (a: Strip): number => (coreAt ? a.startFace : armX0(a));
      const up = coreAt ? 0 : lift;
      const mk = (a0: Strip, a1: Strip, mapX: (x: number) => number): Piece[][] =>
        fields.map((f) =>
          f.rects.map((r0_) => (coreAt ? r0_ : lifted(r0_))).flatMap((r) => (r.f === 1 ? (coreAt ? [{ strip: a1, x0: armStart(a1), x1: a1.len - a1.endFace, y0: b0, y1: b1 }] : armPieces(a1, armStart(a1))) : [{ strip: a0, x0: mapX(r.x0), x1: mapX(r.x1), y0: r.y0, y1: r.y1 }])),
        );
      const kc = cornerCoreRect({ ...geom, ...(coreAt ? { coreAt } : {}) });
      const cores: Core[] = coreAt ? [{ strip: s0, x0: mx(kc.x0), x1: mx(kc.x1), y0: kc.y0, y1: kc.y1 }] : [{ strip: s0, x0: xs, x1: xs + coreW, y0: y1 - coreD, y1: y1 + up }];
      const res: { layout: BlockLayout; mirror: boolean; types: UnitType[]; violations: number; teilungLayout?: BlockLayout; preimage?: (boolean | boolean[])[]; sig?: string; noise?: CornerNoiseStats; noiseTypesChanged?: boolean; noiseBlind?: { types: UnitType[]; loudBedrooms: number } } = {
        layout: { cores, tiles: mk(s0, s1, mx) },
        mirror: cross < 0,
        types: fields.map((f) => f.type),
        violations: 0,
        sig: divisionSignature(fields),
      };
      if (typesChanged) res.noiseTypesChanged = true;
      if (blindInfo) res.noiseBlind = blindInfo;
      if (nz) {
        const gN: CornerGeom = { ...geom, noise: { ...nz, stage: 'min' } };
        const bound = cornerQuietBound(gN);
        res.noise = {
          stage: noiseStage,
          loudOnly: fields.filter((f) => !quietFacade(gN, f.rects)).length,
          loudOnlyBedroomUnits: fields.filter((f) => !quietFacade(gN, f.rects) && bedroomsOf([f.type]) > 0).length,
          loudBedrooms: fields.reduce((s, f) => s + loudBedrooms(gN, f.rects, f.type), 0),
          quietFacadeM: Math.round(bound.quietFacadeM * 100) / 100,
          quietSlots: bound.quietSlots,
          ...(freeInfo ? { mixKept: freeInfo } : {}),
          ...(coreAlt ? { coreAlt } : {}),
          ...(coreAt ? { coreAt } : {}),
          ...(l4Quiet !== undefined ? { l4Quiet } : {}),
          ...(unitsAlt ? { unitsAlt } : {}),
          ...(mixLeft ? { mixLeft } : {}),
        };
      }
      if (skew) {
        const plans = fields.map((f) => plan(f.rects)!);
        res.teilungLayout = { cores: [{ strip: r0, x0: xs, x1: xs + coreW, y0: y1 - coreD, y1: y1 + up }], tiles: plans.map((q) => q.pieces) };
        res.preimage = plans.map((q) => q.pre);
      }
      return res;
    }
  }
  // Knotenmodul: die alte Teilung liegt im echten (stumpfen) Umriss und käme schief beim Generator an – keine
  if (access.noLegacy || wideSkew) return null;
  // keine regelkonforme Teilung: alte Teilung (bis 4 Wohnungen; bei 5 werden die zwei kleinsten Anteile zusammengelegt)
  let sh = shares;
  let extra = 0;
  if (sh.length === 5) {
    const sorted = [...sh].sort((a, b) => a - b);
    sh = [sorted[0] + sorted[1], ...sorted.slice(2)];
    extra = 1;
  }
  const legacy = layoutCornerLegacy(strips, sh, w, y0, y1, coreW, coreD, shaft);
  if (!legacy) return null;
  const toRect = (p: Piece): CRect => (p.strip === s1 ? { f: 1, x0: xb - DB, x1: xb, y0: y1, y1: y1 + arm1 } : { f: 0, x0: p.x0, x1: p.x1, y0: p.y0, y1: p.y1 });
  let violations = extra;
  const types = legacy.layout.tiles.map((ps) => {
    const rs = ps.map(toRect);
    violations += fieldViolations(geom, rs);
    return cornerFieldType(rs.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0));
  });
  return { layout: legacy.layout, mirror: legacy.mirror, types, violations };
}

function layoutPoint(s: Strip, y0: number, y1: number, coreW: number, coreD: number): BlockLayout | null {
  const xa = s.startFace;
  const xb = s.len - s.endFace;
  if (xb - xa < coreW + 2 * 4 || y1 - y0 < coreD + 2 * 4) return null;
  const mx = (xa + xb) / 2;
  const my = (y0 + y1) / 2;
  const core: Core = { strip: s, x0: mx - coreW / 2, x1: mx + coreW / 2, y0: my - coreD / 2, y1: my + coreD / 2 };
  const r = (ax: number, bx: number, ay: number, by: number): Piece[] => [{ strip: s, x0: ax, x1: bx, y0: ay, y1: by }];
  return {
    cores: [core],
    tiles: [r(xa, core.x1, y0, core.y0), r(core.x1, xb, y0, core.y1), r(core.x0, xb, core.y1, y1), r(xa, core.x0, core.y0, y1)],
  };
}

/**
 * Dok. 78 G3: Punkthaus-Hochhaus. Kern (Breite w, Tiefe d einschließlich seines Flurstreifens) im Ring des notwendigen Flurs (Breite
 * fl): Streifen links, rechts und an der Gegenseite; der Flurstreifen des Kerns schließt den Ring. Wohnungen: Bänder vor und hinter
 * dem Ring (je n Wohnungen) und je eine links und rechts. Der Generator legt den Hochhauskern so, dass sein Flurstreifen die beiden
 * Seitenstreifen verbindet.
 */
/** Punkthaus-Hochhaus: Zielbreite einer Wohnung in den Bändern vor und hinter dem U (m) und Mindestlänge ihres Eingangs am U (m) */
/** Zielfläche einer Bandwohnung (Feld, m²) und Größe, ab der ein Endfeld zwei Wohnungen trägt (m²) */
const HH_POINT_UNIT_M2 = 58;
/** großes Punkthaus unter der Hochhausgrenze: Breite des Flurrings um den Kern (notwendiger Flur, barrierefrei 1,50 m) */
const BIG_POINT_FLUR_M = 1.5;
const HH_POINT_END_SPLIT_M2 = 75;
const HH_POINT_ENTRY_M = 1.5;
/** Mindesttiefe der Endfelder neben dem Ring bzw. der Bänder vor und hinter ihm, Mindestbreite einer Bandwohnung (m) */
const HH_POINT_MIN_DEPTH_M = 4.9;
const HH_POINT_MIN_BAND_M = 5.5;
const HH_POINT_MIN_UNIT_W_M = 5;
/** Dok. 81 §22: Weg C im Punkthaus (Scherentreppenhaus K3-S) nur mit einläufigen Läufen bis 18 Stufen (DIN 18065, ohne Zwischenpodest) */
const HH_POINT_C_MAX_RISERS = 18;

function layoutPointHH(s: Strip, y0: number, y1: number, w: number, d: number, fl: number, maxBand = Infinity): (BlockLayout & { corridors: Piece[]; endTiles: number[] }) | null {
  // Ring: Kern (mit seinem Flurstreifen) + Flurstreifen links, rechts und an der Gegenseite
  const base = layoutPoint(s, y0, y1, w + 2 * fl, d + fl);
  if (!base) return null;
  // Ring auf das 125-mm-Raster ab der Innenkante der Fassade (Ringtiefe 9,375 m: die Mitte läge sonst zwischen zwei Rasterlinien)
  const g = 0.125;
  const snap = (v: number, o: number): number => o + Math.round((v - o) / g) * g;
  const u0 = base.cores[0]!;
  const ux0 = snap(u0.x0, s.startFace);
  const uy0 = snap(u0.y0, y0);
  const u: Core = { strip: s, x0: ux0, x1: ux0 + (u0.x1 - u0.x0), y0: uy0, y1: uy0 + (u0.y1 - u0.y0) };
  const xa = s.startFace;
  const xb = s.len - s.endFace;
  const core: Core = { strip: s, x0: u.x0 + fl, x1: u.x1 - fl, y0: u.y0, y1: u.y1 - fl };
  // Bänder vor und hinter dem Ring über die ganze Breite, je n Wohnungen (rund 8 m breit); jede berührt den Ring auf mindestens
  // HH_POINT_ENTRY_M; links und rechts des Rings je eine Wohnung
  const L = xb - xa;
  // Mindestmaße (Dok. 81 Phase C, Turm-Matrix 24.11.2026): Endfelder neben dem Ring und Bänder vor/hinter ihm mindestens
  // HH_POINT_MIN_DEPTH_M tief – flachere Felder tragen keine Wohnung (22 × 22 m: 4,4 m, 30 × 20 m: 5,0 m ohne Grundriss)
  if (u.x0 - xa < HH_POINT_MIN_DEPTH_M - 1e-6 || xb - u.x1 < HH_POINT_MIN_DEPTH_M - 1e-6) return null;
  if (u.y0 - y0 < HH_POINT_MIN_BAND_M - 1e-6 || y1 - u.y1 < HH_POINT_MIN_BAND_M - 1e-6) return null;
  // Grenzen der Bandwohnungen: gleich breit, die äußeren rücken so weit nach innen, dass sie den Ring auf HH_POINT_ENTRY_M berühren
  const cuts = (k: number): number[] | null => {
    const b = Array.from({ length: k + 1 }, (_, i) => xa + (L * i) / k);
    b[1] = Math.max(b[1]!, u.x0 + HH_POINT_ENTRY_M);
    b[k - 1] = Math.min(b[k - 1]!, u.x1 - HH_POINT_ENTRY_M);
    for (let i = 0; i < k; i++) if (b[i + 1]! - b[i]! < HH_POINT_MIN_UNIT_W_M - 1e-6) return null;
    return b;
  };
  // Zahl der Bandwohnungen nach Zielfläche (rund HH_POINT_UNIT_M2 je Wohnung, tiefere Bänder → mehr Wohnungen)
  const bandD = Math.min(u.y0 - y0, y1 - u.y1);
  // maxBand (Dok. 81 §23): höchstens so viele Wohnungen je Band – 2 = nur Eckwohnungen mit zwei Fassaden (keine einseitige Mittelwohnung)
  let n = Math.min(maxBand, Math.max(2, Math.round((L * bandD) / HH_POINT_UNIT_M2)));
  while (n > 2 && !cuts(n)) n--;
  const bs = cuts(n);
  if (!bs) return null;
  const P = (ax: number, bx: number, ay: number, by: number): Piece[] => [{ strip: s, x0: ax, x1: bx, y0: ay, y1: by }];
  const tiles: Piece[][] = [];
  for (let i = 0; i < n; i++) tiles.push(P(bs[i]!, bs[i + 1]!, y0, u.y0));
  // Endfelder über HH_POINT_END_SPLIT_M2 in zwei Wohnungen teilen (beide am Seitenstreifen des Rings)
  const endSplit = (xb - u.x1) * (u.y1 - u.y0) > HH_POINT_END_SPLIT_M2;
  const um = (u.y0 + u.y1) / 2;
  const endTiles = [tiles.length];
  if (endSplit) {
    tiles.push(P(u.x1, xb, u.y0, um), P(u.x1, xb, um, u.y1));
    endTiles.push(endTiles[0]! + 1);
  } else tiles.push(P(u.x1, xb, u.y0, u.y1));
  for (let i = n - 1; i >= 0; i--) tiles.push(P(bs[i]!, bs[i + 1]!, u.y1, y1));
  endTiles.push(tiles.length);
  if (endSplit) {
    tiles.push(P(xa, u.x0, um, u.y1), P(xa, u.x0, u.y0, um));
    endTiles.push(tiles.length - 1);
  } else tiles.push(P(xa, u.x0, u.y0, u.y1));
  return {
    cores: [core],
    tiles,
    endTiles,
    corridors: [
      { strip: s, x0: u.x0, x1: u.x0 + fl, y0: u.y0, y1: u.y1 },
      { strip: s, x0: u.x1 - fl, x1: u.x1, y0: u.y0, y1: u.y1 },
      { strip: s, x0: u.x0 + fl, x1: u.x1 - fl, y0: u.y1 - fl, y1: u.y1 },
    ],
  };
}

/**
 * Point house storeys with covered sides (a lower wing abuts the tower): two units instead of four, split through the
 * core across the covered side, so each unit reaches from the core to the free facades (a covered long side → split
 * along the length; only covered ends → split across the depth). Every unit keeps at least one free facade.
 */
function layoutPointCovered(s: Strip, y0: number, y1: number, coreW: number, coreD: number, sides: Set<string>): BlockLayout | null {
  const base = layoutPoint(s, y0, y1, coreW, coreD);
  if (!base) return null;
  const c = base.cores[0];
  const xa = s.startFace;
  const xb = s.len - s.endFace;
  const P = (ax: number, bx: number, ay: number, by: number): Piece => ({ strip: s, x0: ax, x1: bx, y0: ay, y1: by });
  const mx = (c.x0 + c.x1) / 2;
  const my = (c.y0 + c.y1) / 2;
  if (sides.has('y0') || sides.has('y1')) {
    // halves left and right of the core, each with an end facade and the free long side
    return {
      cores: base.cores,
      tiles: [
        [P(xa, c.x0, y0, y1), P(c.x0, mx, y0, c.y0), P(c.x0, mx, c.y1, y1)],
        [P(c.x1, xb, y0, y1), P(mx, c.x1, y0, c.y0), P(mx, c.x1, c.y1, y1)],
      ],
    };
  }
  // only ends covered: halves along the two long facades
  return {
    cores: base.cores,
    tiles: [
      [P(xa, xb, y0, c.y0), P(xa, c.x0, c.y0, my), P(c.x1, xb, c.y0, my)],
      [P(xa, xb, c.y1, y1), P(xa, c.x0, my, c.y1), P(c.x1, xb, my, c.y1)],
    ],
  };
}

/** Schlafräume je Typ (ohne Wohnraum bzw. Wohnküche) */
const BEDROOMS_OF: Record<string, number> = { Studio: 0, '1-bed': 1, '2-bed': 2, '3-bed': 3, '4-bed': 4 };

/**
 * Regel UMW-L12 am fertigen Layout (Teilung.noise): Felder nur an der lauten Seite und geschätzte Schlafräume ohne Fensterplatz an der
 * ruhigen Seite (Fensterplatz 2,9 m wie die Eckteilung, Regel D). `cornerStats`: Werte der Eckteilung (undefined = kein Eckmodul,
 * null = Eckmodul mit alter Teilung ohne Lärmstufe). Laubengang-Abschnitt: Stufe 'core', wenn die Galerie an der lauten Seite liegt;
 * gerade Spänner-Abschnitte behalten den Kern zum Hof (Stufe 'none').
 */
function teilungNoise(
  plan: BlockNoisePlan,
  layout: BlockLayout,
  types: readonly UnitType[],
  strips: readonly Strip[],
  wallT: number,
  startGable: boolean,
  endGable: boolean,
  cornerStats: CornerNoiseStats | null | undefined,
  mirror: boolean,
  /** Laubengang-Abschnitt (Teilung.access) */
  gallery: boolean,
): TeilungNoise {
  const out: TeilungNoise = { rule: 'UMW-L12', loud: plan.loud, veryHigh: plan.veryHigh, stage: 'none', loudOnly: 0, loudOnlyBedroomUnits: 0, loudBedrooms: 0, sig: plan.sig };
  if (cornerStats) Object.assign(out, cornerStats);
  else {
    // Kanten der ruhigen Seite je Strip (Layout schon gespiegelt: +y = links der Mittellinie)
    const quietEdge = (st: Strip): number => (plan.loud === 'left' ? -st.w / 2 + wallT : st.w / 2 - wallT);
    layout.tiles.forEach((ps, i) => {
      let quiet = 0;
      for (const p of ps) {
        const qe = quietEdge(p.strip);
        if (Math.abs(p.y0 - qe) < 1e-3 || Math.abs(p.y1 - qe) < 1e-3) quiet += p.x1 - p.x0;
        const si = strips.indexOf(p.strip);
        if (plan.gableQuiet[0] && startGable && si === 0 && Math.abs(p.x0 - p.strip.startFace) < 1e-3) quiet += p.y1 - p.y0;
        if (plan.gableQuiet[1] && endGable && si === strips.length - 1 && Math.abs(p.x1 - (p.strip.len - p.strip.endFace)) < 1e-3) quiet += p.y1 - p.y0;
      }
      if (quiet < 1e-3) {
        out.loudOnly++;
        if ((BEDROOMS_OF[types[i] ?? ''] ?? 0) > 0) out.loudOnlyBedroomUnits = (out.loudOnlyBedroomUnits ?? 0) + 1;
      }
      const slots = Math.max(0, Math.floor((quiet - 0.25 + 1e-6) / 2.9));
      out.loudBedrooms += Math.max(0, (BEDROOMS_OF[types[i] ?? ''] ?? 0) - slots);
    });
    if (cornerStats === undefined && layout.cores.length) {
      // Stufe 'core': Kern (Laubengang: Galerie) an der lauten Seite – Laubengang an der Lärmseite bzw. Kern als Puffer vor der
      // einseitigen Wohnung eines Drei- und Mehrspänners (building.ts); Layout schon gespiegelt, +y = links der Mittellinie
      const coreLeft = layout.cores.reduce((s, c) => s + (c.y0 + c.y1) / 2, 0) / layout.cores.length > 0;
      if (gallery || types.length >= 3) out.stage = (plan.loud === 'left') === coreLeft ? 'core' : 'none';
    }
  }
  if (out.loudOnly > 0 || out.loudBedrooms > 0) {
    const n = (v: number) => String(v).replace('.', ',');
    const lob = out.loudOnlyBedroomUnits ?? 0;
    // Eckmodul: Lage der ruhigen Fassade (cornerDivision.ts cornerQuietBound) und die gemessenen Alternativen (andere Kernlage, 4-Zi mit
    // ruhiger Fassade, eine Wohnung mehr/weniger, freie Wohnungstypen) – nur Messwerte der Teilung, keine pauschalen Aussagen
    const ca = out.coreAlt;
    const caTxt = (v: number | null): string => (v === null ? 'keine regelkonforme Teilung' : `${v} Wohnung(en) mit Schlafraum nur an der lauten Seite`);
    const geo =
      out.quietSlots !== undefined
        ? ` Eckmodul: ruhige Fassade nur vor der Innenecke und am zweiten Arm (${n(out.quietFacadeM ?? 0)} m, ${out.quietSlots} Fensterplätze); das Eckquadrat hat keine ruhige Fassade.` +
          (out.coreAt ? ` Kern als Puffer an der Außenfassade (${out.coreAt === 'outer' ? 'Außenecke' : 'Flucht der Innenecke'}) gewählt.` : '') +
          (ca ? ` Kern an der Außenfassade geprüft – in der Flucht der Innenecke: ${caTxt(ca.street)}, in der Außenecke: ${caTxt(ca.outer)}.` : '') +
          (out.l4Quiet === false ? ' Die 4-Zi-Wohnung erreicht in keiner geprüften Teilung die ruhige Seite (planbar sind ein Rechteck mit vier Fensterplätzen oder das flache L EK-4Zi-L-a mit der Kerbe am Kern).' : '') +
          (out.unitsAlt && !out.mixLeft ? ` Mit einer Wohnung ${[out.unitsAlt.more !== null ? `mehr: ${out.unitsAlt.more}` : '', out.unitsAlt.fewer !== null ? `weniger: ${out.unitsAlt.fewer}` : ''].filter(Boolean).join(', ') || 'mehr oder weniger: keine regelkonforme Teilung'} Wohnung(en) mit Schlafraum nur an der lauten Seite (andere Typen, Wohnungsmix).` : '')
        : '';
    const mix = out.mixKept
      ? ` Mit freien Wohnungstypen wären es ${out.mixKept.loudOnlyBedroomUnits} Wohnung(en) und etwa ${out.mixKept.loudBedrooms} Schlafräume – die Typen der Teilung ohne Lärm bleiben, weil der Wohnungsmix sonst ±10 % verließe.`
      : '';
    out.befund_de = `Regel UMW-L12: ${lob} Wohnung(en) mit Schlafraum nur an der lauten Seite (${out.loudOnly} Wohnung(en) insgesamt), etwa ${out.loudBedrooms} Schlafraum/-räume ohne Fenster zur ruhigen Seite – Schallschutzfenster mit fensterunabhängiger Lüftung (VDI 2719) vorsehen.${geo}${mix}`;
  }
  return out;
}

/** a free-standing, roughly square single-section building → point house plan with inner core */
export const isPointBlock = (stripCount: number, len: number, width: number, startGable: boolean, endGable: boolean) =>
  stripCount === 1 && startGable && endGable && width >= 14 && len <= 1.8 * width;

/** Ersetzt Zonen, Kerne und Stützen der Bürogeschosse eines Abschnitts durch die Struktur aus der Kontur (officeStructure.ts) */
function restructureOffice(
  S: OfficeStructure,
  form: string,
  meshDatas: MeshData[],
  lineDatas: LineData[],
  c: { base: { buildingId: string; blockIndex: number; numberOfFloors: number }; floors: number; zOff: number; H: number; input: PlanBlockInput; cfg: BlockPlanConfig },
): void {
  const { base, floors, zOff, H, input, cfg } = c;
  const prism = (mesh: Mesh, q0: readonly V[], z0: number, z1: number) => {
    // Vielecke (Fünfeck am Knick) als Fächer aus Vierecken: die Leser (boxQuads) erwarten Quader mit vier Ecken
    for (const q of fanQuads(q0)) {
      const b0 = mesh.positions.length / 3;
      for (const z of [z0, z1]) for (const p of q) mesh.positions.push(round(p.x), round(p.y), round(z));
      const q4 = (a: number, b: number, cc: number, d: number) => mesh.indices.push(b0 + a, b0 + b, b0 + cc, b0 + a, b0 + cc, b0 + d);
      q4(3, 2, 1, 0); q4(4, 5, 6, 7); q4(0, 1, 5, 4); q4(1, 2, 6, 5); q4(2, 3, 7, 6); q4(3, 0, 4, 7);
    }
  };
  const officeFloors = new Set<number>();
  for (let i = meshDatas.length - 1; i >= 0; i--) {
    const p = meshDatas[i]!.properties;
    if (p.type === 'room' && p.officeForm) { officeFloors.add(p.floorIndex ?? 0); meshDatas.splice(i, 1); }
    else if (p.type === 'staircase' || p.type === 'column') meshDatas.splice(i, 1);
  }
  const f0 = form as keyof typeof OFFICE_M2_PER_WORKPLACE;
  // Open Space (Nutzer 17.12.2026: „bei Open Space Spitzen sollte alles eine Farbe sein“): Spitze und Knickraum gehören zur offenen Fläche
  const osOpen = (z: OfficeStructure['zones'][number]) => form === 'OS' && (!!z.common || (!!z.knot && z.kind === 'Middle'));
  for (const f of [...officeFloors].sort((a, b) => a - b)) {
    const z0 = zOff + (f === 0 ? 0 : input.firstFloorHeight + (f - 1) * input.floorHeight);
    const z1 = z0 + (f === 0 ? input.firstFloorHeight : input.floorHeight);
    const fn = input.floorFunctionIds[f] ?? 'office';
    const ospec = officeSpec(fn);
    for (const z of S.zones) {
      const mesh: Mesh = { positions: [], indices: [] };
      prism(mesh, z.quad, z0, z1 - 0.3);
      const a = z.area;
      const u = S.units[z.unit]!;
      meshDatas.push({
        properties: props({
          ...base, type: 'room', netInternalArea: a, grossInternalArea: a, floorIndex: f, unitIndex: z.unit, unitTypeName: osOpen(z) ? 'Work' : z.kind, useId: fn,
          officeForm: form, officeAxis: z.axis,
          ...((z.kind === 'Work' || osOpen(z)) && ospec?.workplaces ? { workplaces: a / OFFICE_M2_PER_WORKPLACE[f0] } : {}),
          ...(u.route >= 0 ? { escapeRoute: u.route } : {}),
          ...(u.noCore ? { noCore: true } : {}),
          ...(z.corner ? { officeCorner: true } : {}),
          ...(z.common && form !== 'OS' ? { cornerCommon: true } : {}),
          ...(z.knot && !osOpen(z) && !(form === 'OS' && z.kind === 'Corridor') ? { cornerKnot: true } : {}),
        }),
        mesh,
      });
    }
  }
  for (const k of S.cores) {
    const mesh: Mesh = { positions: [], indices: [] };
    prism(mesh, k.quad, zOff, zOff + H);
    // Eckkern als Fünfeck (Nutzer 17.12.2026): zweiter Quader im selben Kern – Leser: erster Quader Treppenhaus, zweiter Aufsatz (Schacht)
    if (k.annex) prism(mesh, k.annex, zOff, zOff + H);
    const a = ringArea(k.quad) + (k.annex ? ringArea(k.annex) : 0);
    meshDatas.push({ properties: props({ ...base, type: 'staircase', grossInternalArea: a * floors, footprintArea: a, ...(k.annex ? { coreAnnex: true } : {}) }), mesh });
  }
  if (S.columns.length) {
    const mesh: Mesh = { positions: [], indices: [] };
    for (const q of S.columns) prism(mesh, q, zOff, zOff + H);
    meshDatas.push({ properties: props({ ...base, type: 'column', grossInternalArea: 0, footprintArea: 0 }), mesh });
  }
  const sw = lineDatas.find((l) => l.properties.type === 'shaft-wall');
  const shaft = S.cores.map((k) => { const o = coreOutline(k); return [...o, o[0]!].flatMap((p) => [round(p.x), round(p.y), round(zOff + H)]); });
  if (sw) sw.polylines = shaft;
  else if (shaft.length) lineDatas.push({ properties: { type: 'shaft-wall', wallThickness: cfg.shaftWallThickness, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared: false, polylines: shaft });
  // Trennwände der Strip-Einheiten gelten nicht mehr
  const uw = lineDatas.findIndex((l) => l.properties.type === 'unit-separating-wall');
  if (uw >= 0 && [...officeFloors].length >= floors - 1) lineDatas.splice(uw, 1);
}

/**
 * Geknickter Hotel-/Wohnheimflügel (Nutzer 17.12.2026: „Das gleiche nun auch für Hotels“): Struktur aus der Kontur (officeStructure –
 * Zimmerbänder an den Fassaden, Mittelflur auf Gehrung, Kerne als Bucht im inneren Zimmerband), danach die Zimmer je Schenkel auf der
 * Flurkante abgeteilt (divideLodging, Barrierefreie/Etagenoffice wie bisher). Das letzte Zimmer am Knick nimmt die Gehrung auf (außen
 * Eckzimmer mit längerer Fassade), das innere Eckfeld wird Nebenraum ohne Fenster. Ersetzt Zimmer, Flure, Kerne der Strip-Planung.
 */
function restructureLodging(
  S: OfficeStructure,
  spec: LodgingSpec,
  meshDatas: MeshData[],
  lineDatas: LineData[],
  c: { base: { buildingId: string; blockIndex: number; numberOfFloors: number }; floors: number; zOff: number; H: number; input: PlanBlockInput; cfg: BlockPlanConfig; w: number; t: number },
): void {
  const { base, floors, zOff, H, input, cfg, w, t } = c;
  const prism = (mesh: Mesh, q0: readonly V[], z0: number, z1: number) => {
    // Vielecke (Fünfeck am Knick) als Fächer aus Vierecken: die Leser (boxQuads) erwarten Quader mit vier Ecken
    for (const q of fanQuads(q0)) {
      const b0 = mesh.positions.length / 3;
      for (const z of [z0, z1]) for (const p of q) mesh.positions.push(round(p.x), round(p.y), round(z));
      const q4 = (a: number, b: number, cc: number, d: number) => mesh.indices.push(b0 + a, b0 + b, b0 + cc, b0 + a, b0 + cc, b0 + d);
      q4(3, 2, 1, 0); q4(4, 5, 6, 7); q4(0, 1, 5, 4); q4(1, 2, 6, 5); q4(2, 3, 7, 6); q4(3, 0, 4, 7);
    }
  };
  const F = S.frames;
  const off: number[] = [];
  F.reduce((acc, f, i) => ((off[i] = acc), acc + f.L), 0);
  const loc = (i: number, p: V) => { const d = { x: p.x - F[i]!.o.x, y: p.y - F[i]!.o.y }; return { x: d.x * F[i]!.e.x + d.y * F[i]!.e.y, y: d.x * F[i]!.n.x + d.y * F[i]!.n.y }; };
  const P = (i: number, x: number, y: number): V => ({ x: F[i]!.o.x + F[i]!.e.x * x + F[i]!.n.x * y, y: F[i]!.o.y + F[i]!.e.y * x + F[i]!.n.y * y });
  const coreX = S.cores.map((k) => ({ seg: k.seg, x0: k.s0 - off[k.seg]!, x1: k.s1 - off[k.seg]! }));
  const coreIv = S.cores.map((k) => [k.s0, k.s1] as const);
  const depth = w / 2 - t - spec.corridor / 2;
  // Zimmerbänder (ohne Eckfelder): je Band die Flurkante yC, die Fassade yF und die Enden lo(y)/hi(y) (an Knicken schräg)
  type Band = { i: number; yC: number; yF: number; lo: (y: number) => number; hi: (y: number) => number; seg: LodgingSegment };
  const bands: Band[] = [];
  for (const z of S.zones) {
    if (z.kind !== 'Work' || z.corner) continue;
    const i = z.seg;
    const L = z.quad.map((p) => loc(i, p));
    const y0 = L[0]!.y, y1 = L[2]!.y;
    const yC = Math.abs(y0) < Math.abs(y1) ? y0 : y1, yF = yC === y0 ? y1 : y0;
    const lin = (a: { x: number; y: number }, b: { x: number; y: number }) => (y: number) => a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y || 1);
    const lo = lin(L[0]!, L[3]!), hi = lin(L[1]!, L[2]!);
    const xa = Math.max(lo(yC), lo(yF)), xb = Math.min(hi(yC), hi(yF));
    if (xb - xa < 0.5) continue;
    const atS = coreX.some((k) => k.seg === i && Math.abs(k.x1 - lo(yC)) < 1e-3), atE = coreX.some((k) => k.seg === i && Math.abs(k.x0 - hi(yC)) < 1e-3);
    bands.push({ i, yC, yF, lo, hi, seg: { len: xb - xa, coreSide: atS && atE ? 'both' : atS ? 'start' : atE ? 'end' : null, depth } });
  }
  const div = divideLodging(bands.map((b) => b.seg), spec);
  assignService(div, bands.map((b) => b.seg), bands.map(() => depth), spec);
  type Mod = { quad: V[]; kind: ModuleKind; dir: number; s: number; dark?: boolean; kite?: V[]; extra?: V[][]; band?: number; last?: boolean; first?: boolean; common?: boolean };
  const mods: Mod[] = [];
  const dirOf = (i: number, toward: number) => (Math.atan2(F[i]!.n.y * toward, F[i]!.n.x * toward) * 180) / Math.PI;
  // Zimmer am inneren Eckfeld rechtwinklig abschneiden, der Keil gehört zum Eckfeld (Nutzer 17.12.2026: Innenwände rechtwinklig an die
  // Außenwand, Teilung neben der Ecke – sonst stark verzogene Zimmer, deren Bad und Bett in die Ecke ragen)
  const darkZ = S.zones.filter((z) => z.corner && z.kind === 'Middle');
  const pieces = new Map<(typeof darkZ)[number], V[][]>();
  // beide Punkte auf dem Rand des Eckfelds (Ecke oder Kante)
  const onRing = (q: readonly V[], p: V) => q.some((r, k) => {
    const s2 = q[(k + 1) % q.length]!, dx = s2.x - r.x, dy = s2.y - r.y, L2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((p.x - r.x) * dx + (p.y - r.y) * dy) / L2));
    return Math.hypot(r.x + u * dx - p.x, r.y + u * dy - p.y) < 0.02;
  });
  const touches = (q: readonly V[], a: V, b: V) => onRing(q, a) && onRing(q, b);
  bands.forEach((b, bi) => {
    const d = div[bi]!;
    const xa = Math.max(b.lo(b.yC), b.lo(b.yF)), xb = Math.min(b.hi(b.yC), b.hi(b.yF));
    const wedge = (xc: number, xf: number, xr: number) => {
      if (Math.abs(xc - xf) < 0.3) return false;
      const z = darkZ.find((q) => touches(q.quad, P(b.i, xc, b.yC), P(b.i, xf, b.yF)));
      if (!z) return false;
      pieces.set(z, [...(pieces.get(z) ?? []), [P(b.i, xc, b.yC), P(b.i, xr, b.yC), P(b.i, xr, b.yF), P(b.i, xf, b.yF)]]);
      return true;
    };
    const sqS = wedge(b.lo(b.yC), b.lo(b.yF), xa), sqE = wedge(b.hi(b.yC), b.hi(b.yF), xb);
    let x = xa;
    const n = d.widths.length;
    d.widths.forEach((wd, j) => {
      const a = (y: number) => (j === 0 ? (sqS ? xa : b.lo(y)) : x);
      const e = (y: number) => (j === n - 1 ? (sqE ? xb : b.hi(y)) : x + wd);
      mods.push({ quad: [P(b.i, a(b.yC), b.yC), P(b.i, e(b.yC), b.yC), P(b.i, e(b.yF), b.yF), P(b.i, a(b.yF), b.yF)], kind: d.kinds[j]!, dir: dirOf(b.i, Math.sign(b.yC - b.yF)), s: off[b.i]! + x + wd / 2, band: bi, first: j === 0, last: j === n - 1 });
      x += wd;
    });
  });
  // äußeres Eckfeld: gehört zum letzten Zimmer des Schenkels davor – ein Eckzimmer (bei 90° ein Rechteck über zwei Achsen, Tür am Flur);
  // sonst trennte eine Wand auf der Winkelhalbierenden zwei Zimmer mit schräg angeschnittenen Bädern
  for (const z of S.zones) {
    if (!z.corner || z.kind !== 'Work') continue;
    const cz = loc(z.seg, z.quad.reduce((a, p) => ({ x: a.x + p.x / z.quad.length, y: a.y + p.y / z.quad.length }), { x: 0, y: 0 }));
    // spitze Außenecke: eigener Gemeinschaftsraum am Flur (Nutzer 17.12.2026)
    if (z.common) { mods.push({ quad: z.quad, kind: 'Service', dir: dirOf(z.seg, -Math.sign(cz.y) || 1), s: off[z.seg]! + cz.x, common: true }); continue; }
    // Gastgeber: das Zimmer, das eine Kante mit dem Eckfeld teilt (zwei Ecken gemeinsam) – letztes des Schenkels, sonst erstes danach
    const shares = (m: Mod) => m.quad.filter((p) => z.quad.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.02)).length >= 2;
    const host = mods.find((m) => m.last && m.band !== undefined && bands[m.band]!.i === z.seg && shares(m))
      ?? mods.find((m) => m.first && m.band !== undefined && bands[m.band]!.i === z.seg + 1 && shares(m));
    if (host) { host.kite = z.quad; if (host.kind === 'Service') host.kind = 'Room'; }
    else mods.push({ quad: z.quad, kind: 'Service', dir: dirOf(z.seg, -Math.sign(cz.y) || 1), s: off[z.seg]! + cz.x, dark: true });
  }
  // inneres Eckfeld: Nebenraum (Lager, Wäsche) am Flur, ohne Fenster – spitzwinklig (Knick unter 45°, Spitze in der einspringenden Ecke):
  // gehört zum letzten Zimmer davor (Nutzer 17.12.2026: keine Räume mit spitzen Innenwinkeln), das Zimmer wird ein Fünfeck
  const minAngle = (q: readonly V[]) => Math.min(...q.map((p, k) => { const a = q[(k + q.length - 1) % q.length]!, c = q[(k + 1) % q.length]!; const u = { x: a.x - p.x, y: a.y - p.y }, v = { x: c.x - p.x, y: c.y - p.y }; const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y); return lu < 0.05 || lv < 0.05 ? 180 : (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (lu * lv)))) * 180) / Math.PI; }));
  for (const z of S.zones) {
    if (!z.corner || z.kind !== 'Middle' || minAngle(z.quad) >= 80) continue;
    const shares = (m: Mod) => m.quad.filter((p) => z.quad.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.02)).length >= 2;
    const host = mods.find((m) => !m.kite && m.last && m.band !== undefined && bands[m.band]!.i === z.seg && shares(m))
      ?? mods.find((m) => !m.kite && m.first && m.band !== undefined && bands[m.band]!.i === z.seg + 1 && shares(m));
    if (host) { host.kite = z.quad; if (host.kind === 'Service') host.kind = 'Room'; (z as { hosted?: boolean }).hosted = true; }
  }
  for (const z of S.zones) {
    if (!z.corner || z.kind !== 'Middle' || (z as { hosted?: boolean }).hosted) continue;
    const cz = loc(z.seg, z.quad.reduce((a, p) => ({ x: a.x + p.x / z.quad.length, y: a.y + p.y / z.quad.length }), { x: 0, y: 0 }));
    mods.push({ quad: z.quad, kind: 'Service', dir: dirOf(z.seg, -Math.sign(cz.y) || 1), s: off[z.seg]! + cz.x, dark: true, ...(pieces.get(z) ? { extra: pieces.get(z) } : {}) });
  }
  const route = (s: number) => (coreIv.length ? Math.min(...coreIv.map(([c0, c1]) => (s < c0 ? c0 - s : s > c1 ? s - c1 : 0))) : -1);
  const stich = (s: number) => (coreIv.some(([, c1]) => c1 <= s + 1e-3) && coreIv.some(([c0]) => c0 >= s - 1e-3) ? 0 : route(s));
  const lodgingFloors = new Set<number>();
  for (let i = meshDatas.length - 1; i >= 0; i--) {
    const p = meshDatas[i]!.properties;
    if (p.type === 'room' && !p.officeForm && (p.unitTypeName === 'Room' || p.unitTypeName === 'Room-BF' || p.unitTypeName === 'Service' || p.unitTypeName === 'Corridor')) { lodgingFloors.add(p.floorIndex ?? 0); meshDatas.splice(i, 1); }
    else if (p.type === 'staircase') meshDatas.splice(i, 1);
  }
  const corrQ = S.zones.filter((z) => z.kind === 'Corridor').map((z) => z.quad);
  for (const f of [...lodgingFloors].sort((a, b) => a - b)) {
    const z0 = zOff + (f === 0 ? 0 : input.firstFloorHeight + (f - 1) * input.floorHeight);
    const z1 = z0 + (f === 0 ? input.firstFloorHeight : input.floorHeight);
    const fn = input.floorFunctionIds[f] ?? spec.use;
    mods.forEach((m, ui) => {
      const mesh: Mesh = { positions: [], indices: [] };
      prism(mesh, m.quad, z0, z1 - 0.3);
      if (m.kite) prism(mesh, m.kite, z0, z1 - 0.3);
      for (const e of m.extra ?? []) prism(mesh, e, z0, z1 - 0.3);
      // Fläche innerhalb der Außenwand (Fassadenkante um die Wandstärke)
      const a = Math.max(0, ringArea(m.quad) - (m.dark ? 0 : t * Math.hypot(m.quad[3]!.x - m.quad[2]!.x, m.quad[3]!.y - m.quad[2]!.y))) + (m.kite ? S.zones.find((z) => z.quad === m.kite)?.area ?? ringArea(m.kite) : 0) + (m.extra ?? []).reduce((acc, e) => acc + ringArea(e), 0);
      const r = route(m.s);
      meshDatas.push({
        properties: props({
          ...base, type: 'room', netInternalArea: a, grossInternalArea: a, floorIndex: f, unitIndex: ui, unitTypeName: m.kind, useId: fn,
          ...(r >= 0 && m.kind !== 'Service' ? { escapeRoute: r, deadEnd: stich(m.s) } : {}),
          corridorDir: m.dir,
          ...(m.dark ? { dark: true } : {}),
          ...(m.kite ? { lodgingCorner: true } : {}),
          ...(m.common ? { cornerCommon: true } : {}),
          lodgingStruct: true,
        }),
        mesh,
      });
    });
    const cMesh: Mesh = { positions: [], indices: [] };
    for (const q of corrQ) prism(cMesh, q, z0, z1 - 0.3);
    meshDatas.push({ properties: props({ ...base, type: 'room', grossInternalArea: corrQ.reduce((s, q) => s + ringArea(q), 0), floorIndex: f, unitTypeName: 'Corridor', useId: fn }), mesh: cMesh });
  }
  for (const k of S.cores) {
    const mesh: Mesh = { positions: [], indices: [] };
    prism(mesh, k.quad, zOff, zOff + H);
    // Eckkern als Fünfeck (Nutzer 17.12.2026): zweiter Quader im selben Kern – Leser: erster Quader Treppenhaus, zweiter Aufsatz (Schacht)
    if (k.annex) prism(mesh, k.annex, zOff, zOff + H);
    const a = ringArea(k.quad) + (k.annex ? ringArea(k.annex) : 0);
    meshDatas.push({ properties: props({ ...base, type: 'staircase', grossInternalArea: a * floors, footprintArea: a, ...(k.annex ? { coreAnnex: true } : {}) }), mesh });
  }
  const sw = lineDatas.find((l) => l.properties.type === 'shaft-wall');
  const shaft = S.cores.map((k) => { const o = coreOutline(k); return [...o, o[0]!].flatMap((p) => [round(p.x), round(p.y), round(zOff + H)]); });
  if (sw) sw.polylines = shaft;
  else if (shaft.length) lineDatas.push({ properties: { type: 'shaft-wall', wallThickness: cfg.shaftWallThickness, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared: false, polylines: shaft });
  const uw = lineDatas.findIndex((l) => l.properties.type === 'unit-separating-wall');
  if (uw >= 0 && lodgingFloors.size >= floors - 1) lineDatas.splice(uw, 1);
}

export function planBlock(input: PlanBlockInput): PlanBlockResult {
  const r0 = planBlockWarped(input);
  if (!input.relief?.length || input.centerline.length !== 2) return r0;
  const w = input.widths?.[0] ?? input.width;
  const rr = applyRelief(r0.meshDatas, r0.lineDatas, input.centerline[0]!, input.centerline[1]!, w, input.relief, (outline, z0, z1) => {
    const m = { positions: [] as number[], indices: [] as number[] };
    pushPrism(m, outline, z0, z1);
    return m;
  });
  return { ...r0, ...rr };
}

function planBlockWarped(input: PlanBlockInput): PlanBlockResult {
  const r = planBlockRect(input);
  if (!hasMitre(input.mitre) || input.centerline.length !== 2) return r;
  const floors = input.floorFunctionIds.length;
  const fns = Array.from({ length: floors }, (_, k) => input.floorFunctionIds[k]);
  // Beherbergungs-Ringglied (wie lodgingLink in planBlockRect): Scherung über das ganze Glied, Zimmer gleichmäßig in der Bandmitte bemessen
  const spread = !input.startGable && !input.endGable && !!input.mitre?.start && !!input.mitre?.end && fns.every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) && fns.some((fn) => !!lodgingSpec(fn));
  const f = mitreWarp(input.centerline[0], input.centerline[1], input.mitre, { spread });
  // Kopien scheren: Positions-Arrays können zwischen Meshes geteilt sein
  const meshDatas = r.meshDatas.map((m) => (m.mesh?.positions ? { ...m, mesh: { ...m.mesh, positions: warpXYZ([...m.mesh.positions], f) } } : m));
  const lineDatas = r.lineDatas.map((l) => ({ ...l, polylines: l.polylines.map((pl) => warpXYZ([...pl], f)) }));
  return { ...r, meshDatas, lineDatas };
}

/** Typen der Felder eines gezeichneten Hochhaus-Punkthauses vor der Stufung nach Fläche (Mix der Familie AO4_a: 1 und 2 Schlafzimmer) */
const HH_POINT_GENERIC_UNITS: UnitType[] = ['1-bed', '2-bed', '1-bed', '1-bed'];

function hhGenericPoint(input: PlanBlockInput): PlanBlockInput | null {
  if (input.typologyId !== GENERIC_ID && input.units.length) return null;
  const floors = Math.max(0, Math.round(input.numberOfFloors));
  const top = floors <= 1 ? 0 : input.firstFloorHeight + (floors - 2) * input.floorHeight;
  if (input.centerline.length !== 2) return null;
  const [a, b] = input.centerline as [V, V];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const w = input.widths?.[0] ?? input.width;
  if (!isPointBlock(1, len, w, !!input.startGable, !!input.endGable)) return null;
  // unter der Hochhausgrenze nur das große Punkthaus (Flurring, typologies.isBigPointBlock)
  if (!(floors > 1 && top > HOCHHAUS_ABOVE_M + 1e-9) && !isBigPointBlock(w, len)) return null;
  return { ...input, typologyId: 'AO4_a', units: [...HH_POINT_GENERIC_UNITS] };
}

/** Dok. 78 G3: Mindestbreite der Nordwohnung am Giebel neben dem Hochhauskern im Mittelgang (m, Messung 24.11.2026) */
const HH_MG_NORTH_GABLE_MIN_M = 8.8;

/** Wandachse → Innenkante der Außenwand (m), wie coreDepth.ts AXIS_TO_INNER */
const AXIS_TO_INNER_M = 0.15;
/** Dok. 81 §11: Stichflur im Hochhaus höchstens 15 m (Nr. 4.3.3), mit kleiner Reserve gegen die Rasterung der Messung (m) */
const HH_MG_STICH_MAX_M = 14.9;

/**
 * Dok. 81 §11: längster Stichflur bis zum offenen Gang beim Kern K1-M, wie ihn der Generator misst (hochhausFlur.ts, Rasterweg):
 * vom fernsten Ende des Mittelgangs bis zum Durchgang, durch den Durchgang (Nordband ohne Gang) bis zur Tür am Gang. Der Durchgang
 * liegt um `passageOff` neben der Kernmitte; der Generator spiegelt den Kern so, dass er näher an der Flurmitte liegt (skeleton.ts).
 * Nachgemessen 28 × 18 m ungerückt: 15,50 m geschätzt und gemessen.
 */
function hhMgStich(l: { corridor: Piece; cores: Core[] }, k: { w: number; d: number; flur: number; passageOff?: number }): number {
  const c = l.corridor;
  const core = l.cores[0];
  if (!core) return Infinity;
  const kc = (core.x0 + core.x1) / 2;
  // der Generator dreht den Kern so, dass der Durchgang näher an der Flurmitte liegt
  const cc = (c.x0 + c.x1) / 2;
  const off = k.passageOff ?? 0;
  const pc = Math.abs(kc - off - cc) <= Math.abs(kc + off - cc) ? kc - off : kc + off;
  const along = Math.max(pc - c.x0, c.x1 - pc);
  return along + (k.d - k.flur) + (c.y1 - c.y0) - 0.25;
}

/** Dok. 81 Phase E: kleinste Tiefe des L-Stücks hinter dem Hochhauskern K1-G, die der Generator plant (m) */
const HH_L_MIN_M = 3.0;

function planBlockRect(input0: PlanBlockInput): PlanBlockResult {
  // Dok. 81 Phase C: ein gezeichneter Turm über 18,5 m Tiefe hat keine Familie (Generic, keine Teilung). Im Hochhaus wird er, wenn er
  // ein Punkthaus ist, als Punkthaus mit Hochhauskern und Flurring geteilt (Wohnungstypen nach Fläche, Familie AO4_a)
  const input = hhGenericPoint(input0) ?? input0;
  const { cfg } = input;
  const floors = Math.max(0, Math.round(input.numberOfFloors));
  const zOff = input.zOffset ?? 0;
  const t = cfg.outerWallThickness;
  const depths = segmentDepths(input.widths?.length ? input.widths : input.width, input.centerline.length - 1);
  const strips = buildStrips(input.centerline, depths, cfg, input.startGable, input.endGable);
  // Tiefe des ersten Strips (Kern, gerade Abschnitte); weitere Strips eines Eckabschnitts haben ihre eigene Tiefe (Strip.w)
  const w = strips[0]?.w ?? depths[0] ?? input.width;
  const y0 = -w / 2 + t;
  const y1 = w / 2 - t;
  const innerDepth = Math.max(0, y1 - y0);
  const H = blockHeight(floors, input.firstFloorHeight, input.floorHeight);
  /** Querlage der Innenkanten (Außenwand abgezogen) eines Strips */
  const yIn = (st: Strip): [number, number] => [-st.w / 2 + t, st.w / 2 - t];

  const floorGFA = strips.reduce((s, st) => s + st.len * st.w, 0);
  const floorGIA = strips.reduce((s, st) => s + Math.max(0, st.len - st.startFace - st.endFace) * Math.max(0, st.w - 2 * t), 0);

  // --- cores and unit layout (same on every apartment floor)
  // Aufzug für Krankentragen nur über der baurechtlichen Schwelle (oberster Fußboden > 13 m), sonst der kleinere Schacht
  const topFloorFFL = floors <= 1 ? 0 : input.firstFloorHeight + (floors - 2) * input.floorHeight;
  const stretcher = topFloorFFL > PLAN.stretcherLiftAboveM;
  // Dok. 78: Hochhaus, wenn der oberste Fußboden über 22 m liegt (Generator precheck LBO-HOCHHAUS)
  const hochhaus = floors > 1 && topFloorFFL > HOCHHAUS_ABOVE_M + 1e-9;
  const hhCore = hochhausCore('flach', input.floorHeight);
  const hhMg = hochhausCore('mittel', input.floorHeight);
  const hhTreppe = hochhausCore('treppe', input.floorHeight);
  const hhSchere = hochhausCore('schere', input.floorHeight);
  // Weg C nur bis 30 m und wo das Land ihn kennt (BlockPlanConfig.hochhausWegC); die Abschnitte dafür bildet generate.ts (MG_BLOCK_HH_C)
  const wegC = hochhaus && !!input.cfg.hochhausWegC && topFloorFFL <= HOCHHAUS_C_MAX_M + 1e-9;
  const coreW = PLAN.coreLength + 2 * cfg.shaftWallThickness;
  // Kerntiefe aus Geschosshöhe und Aufzugsart wie im Grundrissgenerator (coreDepth.ts)
  const coreD = Math.min(Math.max(0, innerDepth - 1), sharedCoreDepth('quer', input.floorHeight, stretcher));
  // Längskern für Abschnitte mit genau zwei Wohnungen (Zweispänner), wenn die Gebäudetiefe ihn trägt
  const laengsD = sharedCoreDepth('laengs', input.floorHeight, stretcher);
  const laengs = innerDepth - laengsD - cfg.shaftWallThickness >= PLAN.laengsMinRest ? { coreW: PLAN.laengsCoreLength + 2 * cfg.shaftWallThickness, coreD: laengsD } : undefined;
  const s0 = strips[0];
  const generic = input.typologyId === GENERIC_ID || input.units.length === 0;
  const shares = generic ? [1] : input.units.map((u) => UNIT_SIZES[u].nominal);
  // planbare Breiten-Spanne der durchgesteckten Wohnung je Typ (Messung, sectionAtlas.ts; Tiefe bis zur Wandachse)
  const widthSpan = generic ? undefined : input.units.map((u) => sectionRange('dual', u, innerDepth + 0.3));
  // corner blocks: core in the unlit inner corner, units along the facades (see layoutCorner)
  const skew = generic ? null : cornerSkew(input.centerline, depths, cfg, !!input.startGable, !!input.endGable);
  // Eckkern (Nutzer 13.11.2026): Wohnungen nur vom Geschosspodest; ab drei Wohnungen am Kern der Eckkern mit Stichflur
  // (42_kern_eck_fuenfspaenner.png) – die Wohnung im zweiten Arm hat dort ihren Eingang am Ende des Stichflurs (mit dem
  // Querkern bräuchte sie ein Bein bis an das Podest: 4-Zi-L-Felder, die der Generator nicht plant); sonst der Querkern;
  // ohne regelkonforme Teilung die alte Teilung mit Querkern
  const landD = sharedLandingDepth();
  // Regel UMW-L12: laute und ruhigere Längsseite des Blocks (null: Teilung wie ohne Lärm)
  const lawNoisePlan = generic ? null : blockNoisePlan(input.sideNoise);
  // Regel BES-T1: dunkle Längsseite wie die laute Seite (nur ohne Lärmlage)
  const sunPlan = generic || lawNoisePlan ? null : blockSunPlan(input.sunSides);
  const noisePlan = lawNoisePlan ?? sunPlan;
  // tiefe Ecke (Dok. 119 Nachtrag 3, 13.12.2026): ab rund 15 m Gebäudetiefe wäre die Wohnung vor dem Eckkern über 8 m tief mit nur einer
  // Fassade (Fensterfläche < 1/8, cornerDivision FACADE_PER_AREA) – der Eckkern mit Stichflur wird so tief, dass sie höchstens
  // ECK_BAND_MAX tief ist; das Podest nimmt die Mehrtiefe auf (Generator: skeleton.ts FIXED_CORE_DEEP_MM). Bis 14 m unverändert; ab 16 m
  // scheitern die durchgesteckten Schenkelwohnungen an derselben Regel (pipeline.ts DEEP_CORNER_MM nennt es)
  const eckCoreD = Math.max(coreD, innerDepth - ECK_BAND_MAX);
  const lc = (cw: number, acc: { landD?: number; stich?: number; noLegacy?: boolean; legacyOnly?: boolean }) =>
    layoutCorner(strips, shares, w, y0, y1, cw, cw > coreW ? eckCoreD : coreD, cfg.shaftWallThickness, !!input.startGable, !!input.endGable, skew, { ...acc, noL4Skew: !!input.noL4Skew, ...(input.excludeCorner?.length ? { exclude: input.excludeCorner } : {}), ...(noisePlan ? (input.noiseMeasureOnly ? { noise: noisePlan, noiseMeasureOnly: true } : { noise: noisePlan, noiseKeep: !!input.noiseKeepTypes, noiseReport: !!input.noiseReport, noiseHoldMix: !!input.noiseHoldMix }) : {}) });
  // … und (nur an der Ecke; Punkthaus und Staffel-Punkthaus behalten eckW) so breit, dass die Wohnung neben dem Stichflur (bis zur
  // Außenfassade des zweiten Arms) höchstens ECK_SIDE_BAND_MAX tief ist
  const eckW = coreW + ECK_STICH;
  const eckCornerW = strips.length === 2 ? Math.max(eckW, (w + innerDepth) / 2 - ECK_SIDE_BAND_MAX) : eckW;
  // Laubengang (14.11.2026): gerade Abschnitte einer Laubengang-Familie – Galerie an der Kernfassade, Laubengangkern
  // Laubengang-Ecke (Regel LG-2): zwei Strips, Galerie an der Hofseite beider Arme
  const lgCorner = !generic && isLaubengangId(input.typologyId) && strips.length === 2 && !!s0;
  // Eckkern mit Laubengängen (Familien LGE*_corner): ein Kern in der Innenecke, Galerien an beiden Innenseiten
  const eckLg = lgCorner && isEckkernLgId(input.typologyId);
  const lg = !generic && isLaubengangId(input.typologyId) && (strips.length === 1 || lgCorner) && !!s0;
  // Mittelgang (Dok. 63): nur gerade Abschnitte (Giebelspänner je Abschnitt)
  const mgBlock = !generic && isMittelgangId(input.typologyId) && strips.length === 1 && !!s0;
  // Hofseite der Ecke: der Kern (Galerie) liegt im ungespiegelten Layout an y0 (rechts der Laufrichtung) – bei einer Rechtsdrehung
  // ist das die Innenseite, bei einer Linksdrehung wird gespiegelt
  const lgCornerMirror = lgCorner && (() => {
    const [p0, p1, p2] = input.centerline as [V, V, V];
    const d0 = sub(p1, p0);
    const d1 = sub(p2, p1);
    return d0.x * d1.y - d0.y * d1.x > 0;
  })();
  // Regel LG-7a: `flipped` legt die Galerie des zweiten Arms an die Außenseite der Drehung (sein Flügel hat die Galerie an der
  // Straße bzw. an der Hofseite einer zur Straße drehenden Ecke); der erste Arm läuft bis an die Außenecke, Galerie innen
  const lgMirrorB = lgCorner && (eckLg ? lgCornerMirror : lgCornerMirror !== !!input.flipped);
  // rechtwinkliger Schnitt des zweiten Arms durch die Innenecke (Strip-x), wie der Host-Adapter ihn plant (Regel LG-2c)
  // (Tiefe je Schenkel: die Innenecke liegt an der Fassade des zweiten Strips, halbe Tiefe dieses Strips)
  const lgCutB = lgCorner && strips[1] ? strips[1].startFace + (lgCornerMirror ? 1 : -1) * (strips[1].w / 2) * (strips[1].k0 ?? 0) : undefined;
  /** Laubengang: liegt die Kachel an einem Giebel (Blockenden mit Giebel; an der Laubengang-Ecke auch das Ende des ersten Arms)? */
  const lgGableAt = (q: Piece): boolean => {
    const si = strips.indexOf(q.strip);
    const atStart = Math.abs(q.x0 - q.strip.startFace) < 1e-3;
    const atEnd = Math.abs(q.x1 - (q.strip.len - q.strip.endFace)) < 1e-3;
    return (si === 0 && atStart && !!input.startGable) || (si === strips.length - 1 && atEnd && !!input.endGable) || (lgCorner && si === 0 && atEnd);
  };
  const gEnd = y0 + sharedGalleryDepth();
  const lgCoreEnd = Math.min(y1 - 2, y0 + sharedCoreDepth('laubengang', input.floorHeight, stretcher));
  /** Laubengang je Strip (Tiefe je Schenkel: der zweite Arm einer Laubengang-Ecke hat seine eigene Tiefe); für den ersten Strip wie oben */
  const lgGeo = (st: Strip): LgStripGeo => {
    const [a, b] = yIn(st);
    return { y0: a, y1: b, gEnd: a + sharedGalleryDepth(), coreEnd: Math.min(b - 2, a + sharedCoreDepth('laubengang', input.floorHeight, stretcher)) };
  };
  const corner = generic || lg || mgBlock
    ? null
    : shares.length >= 4
      ? // Vier-/Fünfspänner in der Innenecke nur mit dem Eckkern (Stichflur) – mit dem Querkern bräuchte die Wohnung im zweiten Arm
        // einen langen Zugangsflur neben dem Kern (Staging-Ring 3,0 m: Diele 14,5 m² und Abstellstreifen); sonst die alte Teilung
        lc(eckCornerW, { landD, stich: ECK_STICH, noLegacy: true }) ?? lc(coreW, { landD, legacyOnly: true })
      : shares.length === 3
      ? lc(eckCornerW, { landD, stich: ECK_STICH, noLegacy: true }) ?? lc(coreW, { landD })
      : lc(coreW, { landD, noLegacy: true }) ?? lc(eckCornerW, { landD, stich: ECK_STICH, noLegacy: true }) ?? lc(coreW, { landD });
  // Knotenmodul (stumpfe Ecke über KNOT_MIN_DEV_DEG): ohne Eckteilung bliebe nur die gerade Teilung über den echten, stumpfen Umriss –
  // ihre Felder kämen schief beim Generator an (kein Grundriss). Sie zählt deshalb wie verletzte Eckregeln je Wohnung, damit die
  // Variantenwahl (building.ts) eine Variante mit Eckteilung vorzieht
  const knotMiss = !corner && !generic && !lg && !mgBlock && strips.length === 2 && !!skew && Math.abs(skew.delta) > (KNOT_MIN_DEV_DEG * Math.PI) / 180 + 1e-6 ? shares.length : 0;
  // Free-standing square-ish block (point house) → inner core with a pinwheel of four units
  // Kern des Punkthauses (17.11.2026): der Eckkern mit Stichflur (Breite eckW) statt des Querkerns – am Querkern liegt das Podest
  // nur an einer Kernseite, die Wohnung an der Gegenseite (hinter Treppe und Aufzug) hätte keinen Eingang („Kein Grundgerüst trägt
  // die Teilung"); der Stichflur neben der Treppe führt vom Podest bis an die Gegenseite. Nur wo der breitere Kern nicht passt, der Querkern.
  // Dok. 78 G3: Punkthaus im Hochhaus – Hochhauskern K2-F2 mit U-förmigem notwendigem Flur (eigener Flurstreifen + zwei Seitenstreifen),
  // die Wohnungen in Bändern um das U; jede berührt einen Flurstreifen (Eingang)
  // Dok. 81 §22: Weg C (bis 30 m, Land kennt ihn) – Kern K3-S mit Scherentreppenhaus im Flurring statt K2-F2 (zwei Treppenräume in einem
  // Schacht, Türen an den Stirnseiten zu gegenüberliegenden Ringseiten); passt er nicht, Weg B wie bisher
  const ptOk = hochhaus && !generic && !lg && !mgBlock && !corner && !!s0 && isPointBlock(strips.length, s0.len, w, input.startGable, input.endGable);
  const hhPointC = ptOk && s0 && wegC && stairRun(input.floorHeight).risers <= HH_POINT_C_MAX_RISERS ? layoutPointHH(s0, y0, y1, hhSchere.w, hhSchere.d, hhSchere.flur) : null;
  // großes Punkthaus unter der Hochhausgrenze (typologies.isBigPointBlock): der gewöhnliche Kern im Flurring
  const bigPt = !hochhaus && !generic && !lg && !mgBlock && !corner && !!s0 && isPointBlock(strips.length, s0.len, w, input.startGable, input.endGable) && isBigPointBlock(w, s0.len);
  const hhPoint = ptOk && s0 ? hhPointC ?? layoutPointHH(s0, y0, y1, hhCore.w, hhCore.d, hhCore.flur) : bigPt && s0 ? layoutPointHH(s0, y0, y1, coreW, coreD, BIG_POINT_FLUR_M) : null;
  const point = hhPoint ?? (!generic && !lg && !mgBlock && !corner && s0 && isPointBlock(strips.length, s0.len, w, input.startGable, input.endGable) ? layoutPoint(s0, y0, y1, eckW, coreD) ?? layoutPoint(s0, y0, y1, coreW, coreD) : null);
  // Punkthaus: Typ je Feld nach Fläche (wie Regel B der Eckteilung) – die größeren Typen der Variante in die größeren Felder. Mit dem
  // Eckkern sind die Felder an den Kern-Längsseiten breiter (z. B. 12,4 × 5,9 m) als die an den Schmalseiten (5,6 × 11,1 m); ein
  // 3-Zi-Typ im schmalen Feld fand keinen Grundriss. Die Zahl der Wohnungen je Typ bleibt unverändert.
  const pointTypes = (l: BlockLayout): UnitType[] => {
    const cyc = l.tiles.map((_, i) => input.units[i % input.units.length]);
    const area = l.tiles.map((ps) => ps.reduce((sum, q) => sum + (q.x1 - q.x0) * (q.y1 - q.y0), 0));
    const order = area.map((_, i) => i).sort((a, b) => area[b] - area[a] || a - b);
    const bySize = cyc.map((t, i) => ({ t, i })).sort((a, b) => UNIT_SIZES[b.t].nominal - UNIT_SIZES[a.t].nominal || a.i - b.i).map((x) => x.t);
    const out = [...cyc];
    order.forEach((tile, k) => { out[tile] = bySize[k]; });
    // Ersatzteilung (Nutzer 11.12.2026, Freiformen: tiefes Punkthaus 16 × 22 m, 3 Zi in 7,28 × 10,28 m ohne Grundriss): schmale Felder 2 Zi
    if (input.pointNarrowCap)
      l.tiles.forEach((ps, i) => {
        const wMin = Math.min(...ps.map((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0)));
        if (wMin < 7.5 && UNIT_SIZES[out[i]].nominal > UNIT_SIZES['1-bed'].nominal) out[i] = '1-bed';
      });
    return out;
  };
  // Dok. 78 G3: Punkthaus-Hochhaus – die flachen Endfelder neben dem Ring (rund 9,4 × 5,3 m, eine Fassade, Eingang über die ganze Breite)
  // plant der Generator als 1 Zi, als 2 Zi nicht (Messung 24.11.2026). Nutzer 29.11.2026: 2 Zi mit einem eigenen Muster des Büros
  // (TeilungField.upType, markHHEndUp) – das Muster des Assistenten trägt 9,375 × 5,525 m, bei 5,375 m Tiefe passen Wohnküche
  // (≥ 20,3 m²) und Schlafen (≥ 14 m²) nicht nebeneinander
  const hhPointTypes = (l: NonNullable<typeof hhPoint>, base?: UnitType[]): UnitType[] => {
    // Typ nach Fläche (wie Mittelgang und Eckteilung): größere Felder bekommen größere Typen, Toleranz 7 %
    const shr = shrinkTiles(l.tiles, cfg.unitSeparatingWallThickness, l.cores, cfg.shaftWallThickness);
    let ts = upgradeByArea(base ?? pointTypes(l), shr, 0.95);
    // flache Endfelder (unter 50 m²) bleiben 1 Zi; größere stuft die Fläche
    const areaOf = (i: number): number => (shr[i] ?? []).reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
    for (const i of l.endTiles) if (ts[i] && areaOf(i) < 50) ts[i] = 'Studio';
    // großes Punkthaus (bigPt): Endfelder schmaler als 5,5 m tragen nur 1 Zi (27 × 27 m: 2 Zi in 5,13 × 9,78 m ohne Grundriss)
    if (bigPt) for (const i of l.endTiles) {
      const ps = shr[i] ?? [];
      const wMin = ps.length ? Math.min(...ps.map((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0))) : 0;
      if (ts[i] && wMin < 5.5) ts[i] = 'Studio';
    }
    // Obergrenzen (Turm-Matrix 24.11.2026): Endfelder mit einer Fassade höchstens 2 Zi, Bandfelder höchstens 3 Zi – größere Typen
    // fanden dort keinen Grundriss (3 Zi 7,4 × 9,4 m, 4 Zi 11,9 × 7,0 m)
    const capT = (t: UnitType, max: UnitType): UnitType => (UNIT_SIZES[t].nominal > UNIT_SIZES[max].nominal ? max : t);
    ts = ts.map((t, i) => capT(t, l.endTiles.includes(i) ? '1-bed' : '2-bed'));
    return ts;
  };
  // tiefes Punkthaus (Nutzer 30.11.2026, typologies.isDeepPointBlock): Felder bis rund 15 × 9 m – Typ nach Fläche statt der
  // Wohnungsfolge des Spänners (sonst 1 Zi in 110-m²-Feldern)
  // höchstens 4 Zi: 5-Zi-Felder (22 × 22 m) fand der Generator nicht (Räume zu groß bzw. zu schmal, Messung 30.11.2026)
  const deepPointTypes = (l: BlockLayout): UnitType[] => upgradeByArea(pointTypes(l), shrinkTiles(l.tiles, cfg.unitSeparatingWallThickness, l.cores, cfg.shaftWallThickness), 0.95).map((t) => (UNIT_SIZES[t].nominal > UNIT_SIZES['3-bed'].nominal ? '3-bed' : t));
  let unitTypes: UnitType[] = hhPoint ? hhPointTypes(hhPoint) : point ? (w > 18.5 + 1e-6 ? deepPointTypes(point) : pointTypes(point)) : corner ? corner.types : input.units;
  // Dok. 81 §21: Ersatz zur Teilung mit Weg C – die Teilung mit Weg B (K2-F2 im Ring), falls der Generator Weg C nicht plant
  const hhPointB = hhPointC && s0 ? layoutPointHH(s0, y0, y1, hhCore.w, hhCore.d, hhCore.flur) : null;
  // Dok. 81 §23: Ersatz mit Weg C und nur Eckwohnungen in den Bändern – eine Mittelwohnung mit nur einer Fassade nach Norden plant der
  // Generator nicht (D-04; die Engine kennt die Himmelsrichtung hier nicht), 28 × 24 m und 30 × 24 m (Messung 27.11.2026)
  const hhPointC2 = hhPointC && s0 && hhPointC.tiles.length > 6 ? layoutPointHH(s0, y0, y1, hhSchere.w, hhSchere.d, hhSchere.flur, 2) : null;
  const layStraight = (ws?: typeof widthSpan): BlockLayout => fitStripDepths(layoutBlock(strips, shares, y0, y1, coreW, coreD, cfg.shaftWallThickness, input.startGable, input.endGable, laengs, ws, input.coreAt, input.jointEnds, generic ? undefined : unitTypes), w, y1);
  // Verbreiterte Endwohnung nur, wenn dadurch keine Wohnung aus dem Flächenband ihres Typs fällt – sonst die Teilung
  // nach Flächen (die Variantenwahl in building.ts meidet dann die nicht planbare Variante)
  const outOfBand = (l: BlockLayout): boolean =>
    shrinkTiles(l.tiles, cfg.unitSeparatingWallThickness, l.cores, cfg.shaftWallThickness).some((ps, i) => {
      const r = UNIT_SIZES[unitTypes[i]];
      const a = ps.reduce((sum, q) => sum + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
      return !!r && (a < r.min * 0.93 || a > r.max * 1.07);
    });
  let straight: BlockLayout | null = null;
  let mgCorridor: Piece | null = null;
  let mgRoute: 'A' | 'B' | 'C' | undefined;
  // Mittelgang: Teilung je Endbreite (1 = gleich breite Wohnungen am Südband); Typ je Feld nach Fläche (wie Punkthaus und Eckteilung):
  // die größeren Typen der Variante in die größeren Felder; Wohnungen am Giebel (zwei Fassaden) mindestens 2 Zimmer (Nutzer 13.11.2026)
  const mgLayout = (scale: number): { l: BlockLayout & { corridor: Piece }; types: UnitType[]; route?: 'A' | 'B' | 'C' } | null => {
    // Dok. 81 §11: Weg A ohne Sprinkler ist im Hochhaus-Mittelgang die Voreinstellung – Kern K1-M (offener Gang als Nische an der
    // Nordfassade, Durchgang zum Mittelgang); er endet am Mittelgang, das Nordband ist seine volle Tiefe. Sein Durchgang zählt zum
    // Stichflur (Nr. 4.3.3, höchstens 15 m bis zum offenen Gang) und liegt nicht in Kernmitte – reicht der Stich nicht (längere
    // Abschnitte), reserviert die Teilung wie bisher (Dok. 78 G3) den Kern K2-F2 für Weg B: getrennte Vorräume, Feuerwehraufzug +
    // zweiter Aufzug im Nordband, sein Flurstreifen ist der Mittelgang (Generator hochhausCore.ts k2Flach)
    let route: 'A' | 'B' | 'C' | undefined;
    let l: ReturnType<typeof layoutMittelgang>;
    if (hochhaus) {
      // der Durchgang liegt neben der Kernmitte: Kern zuerst um diesen Versatz gerückt (Durchgang in der Flurmitte), dann ungerückt
      const off = hhMg.passageOff ?? 0;
      l = null;
      for (const sh of off > 0 ? [-off, off, 0] : [0]) {
        const t = layoutMittelgang(s0!, y0, y1, hhMg.w, hhMg.d - AXIS_TO_INNER_M, !!input.startGable, !!input.endGable, scale, HH_MG_NORTH_GABLE_MIN_M, sh, false);
        if (t && hhMgStich(t, hhMg) <= HH_MG_STICH_MAX_M) { l = t; break; }
      }
      route = 'A';
      // Dok. 81 Phase G: Weg C (zwei Treppenräume, ohne Sprinkler) für die langen Abschnitte, wo das Land ihn kennt und der oberste
      // Fußboden höchstens 30 m hoch liegt – Kern K3-F (wie K2-F2) am Anfang, Treppenraum K3-T am Ende des Nordbands
      if (!l && wegC) {
        l = layoutMittelgangC(s0!, y0, y1, hhCore.w, hhTreppe.w, hhCore.d - hhCore.flur - AXIS_TO_INNER_M, !!input.startGable, !!input.endGable, scale, HH_MG_NORTH_GABLE_MIN_M);
        route = 'C';
      }
      if (!l) {
        l = layoutMittelgang(s0!, y0, y1, hhCore.w, hhCore.d - hhCore.flur - AXIS_TO_INNER_M, !!input.startGable, !!input.endGable, scale, HH_MG_NORTH_GABLE_MIN_M, 0, false);
        route = 'B';
      }
    } else l = layoutMittelgang(s0!, y0, y1, coreW, coreD, !!input.startGable, !!input.endGable, scale);
    if (!l) return null;
    // Typ nach Fläche: Nordwohnungen und Giebelwohnungen nach ihrer Fläche gestuft (einseitige Flurwohnungen bleiben 1 Zi)
    const shr = shrinkTiles(l.tiles, cfg.unitSeparatingWallThickness, l.cores, cfg.shaftWallThickness);
    const up = upgradeByArea(l.types, shr, 1.07);
    // Dok. 78 G3 (Messung 24.11.2026, 60 × 16 m): im Hochhaus bleibt die L-Wohnung um das Flurende an der Haustrennwand höchstens
    // 3 Zi – ihr Endstück hat nur eine Fassade, ein viertes Zimmer bekam dort kein Fenster (LBO-FENSTER)
    const cap = (t: UnitType, i: number): UnitType => (hochhaus && (l.tiles[i]?.length ?? 0) > 1 && UNIT_SIZES[t].nominal > UNIT_SIZES['2-bed'].nominal ? '2-bed' : t);
    return { l, types: l.types.map((t, i) => (t === 'Studio' ? t : cap(up[i]!, i))), ...(route ? { route } : {}) };
  };
  if (mgBlock) {
    const r = mgLayout(1);
    if (r) {
      mgCorridor = r.l.corridor;
      mgRoute = r.route;
      straight = { cores: r.l.cores, tiles: r.l.tiles };
      unitTypes = r.types;
    }
  }
  // Dok. 81 Phase E: im Hochhaus Weg A mit Kern K1-G (Generator 'stairHH-A'): Treppenraum, Vorraum mit zweitem Aufzug und
  // Feuerwehraufzug nebeneinander an der Galerie (offener Gang), breiter und tiefer als der Laubengangkern
  const hhGang = hochhaus && lg && !lgCorner ? hochhausCore('gang', input.floorHeight) : null;
  // Dok. 81 §18: Weg C am Laubengang (Familie LGC*): K1-G mit Aufzugsgruppe und der Treppenraum K3-GT an der Galerie
  const lgC = !!hhGang && wegC && isLaubengangCId(input.typologyId);
  const hhGangT = lgC ? hochhausCore('gangTreppe', input.floorHeight) : null;
  if (straight) {
    // Mittelgang: Teilung steht
  } else if (lg) {
    const lgW = hhGang ? hhGang.w : coreW;
    const lgEnd = hhGang ? Math.min(y1 - 2, y0 + hhGang.d - AXIS_TO_INNER_M) : lgCoreEnd;
    const layGallery = (): BlockLayout =>
      eckLg
        ? layoutEckkernGallery(strips, shares, lgGeo, coreW)
        : lgCorner
        ? layoutGalleryCorner(strips, shares, unitTypes, lgGeo, coreW, !!input.startGable, !!input.endGable, lgCutB)
        : hhGangT && s0.len - s0.startFace - s0.endFace > LG_C2_MAX_M - 0.4
          // Dok. 81 §24: über 44 m Abschnittslänge drei Kerne (K3-GT, K1-G, K3-GT); innen gemessen (ohne Giebelwände) ab 43,6 m
          ? layoutGalleryC3(s0, shares, unitTypes, y0, y1, lgW, hhGangT.w, gEnd, lgEnd, Math.min(y1 - 2, y0 + hhGangT.d - AXIS_TO_INNER_M), w, !!input.startGable, !!input.endGable)
          : hhGangT
          ? layoutGalleryC(s0, shares, unitTypes, y0, y1, lgW, hhGangT.w, gEnd, lgEnd, Math.min(y1 - 2, y0 + hhGangT.d - AXIS_TO_INNER_M), w, !!input.startGable, !!input.endGable, !input.startGable && !!input.endGable)
          : layoutGallery(s0, shares, unitTypes, y0, y1, lgW, gEnd, lgEnd, w, !!input.startGable, !!input.endGable);
    straight = layGallery();
    // 1 Zi nur einseitig belichtet (Nutzer 13.11.2026): am Laubengang zählt die Galerieseite nicht als belichtete Fassade
    // (keine Aufenthaltsraumfenster zur Galerie, C-H7) – nur ein 1-Zi-Feld an Gartenfassade und Giebel wird 2 Zi
    const atGable = (ps: Piece[]): boolean => ps.some(lgGableAt);
    const units1 = unitTypes.map((t, i) => (t === 'Studio' && atGable(straight!.tiles[i] ?? []) ? ('1-bed' as UnitType) : t));
    if (units1.some((t, i) => t !== unitTypes[i])) {
      unitTypes = units1;
      shares.splice(0, shares.length, ...units1.map((u) => UNIT_SIZES[u].nominal));
      straight = layGallery();
    }
    // Typ nach Fläche wie im geraden Abschnitt; ändert sich ein Typ, neu teilen (Mindestbreiten und Kernlage hängen am Typ)
    // (Toleranz 7 % wie die Variantenwahl: die L-Wohnung mit dem Kernstück liegt bei 11,5 m Tiefe an der Obergrenze der 2 Zi)
    const up = upgradeByArea(unitTypes, shrinkTiles(straight.tiles, cfg.unitSeparatingWallThickness, straight.cores, cfg.shaftWallThickness), 1.07);
    if (up.some((t, i) => t !== unitTypes[i])) {
      unitTypes = up;
      shares.splice(0, shares.length, ...up.map((u) => UNIT_SIZES[u].nominal));
      straight = layGallery();
    }
  } else if (!point && !corner?.layout && s0) {
    straight = layStraight(widthSpan);
    // Nutzer 13.11.2026: 1-Zimmer-Wohnungen nur einseitig belichtet – ein durchgestecktes Feld (beide Längsfassaden) oder ein
    // Feld an Längsfassade und Giebel ist mindestens eine 2-Zimmer-Wohnung (Bad in der unbelichteten Mitte am Küchenschacht,
    // ein Zimmer an der Fassade). Typ umstellen und mit den Anteilen der 2 Zi neu teilen.
    const lit = (ps: Piece[]): number => {
      let n = 0;
      if (ps.some((q) => Math.abs(q.y0 - y0) < 1e-3)) n++;
      if (ps.some((q) => Math.abs(q.y1 - y1) < 1e-3)) n++;
      if (ps.some((q) => (input.startGable && strips.indexOf(q.strip) === 0 && Math.abs(q.x0 - q.strip.startFace) < 1e-3) || (input.endGable && strips.indexOf(q.strip) === strips.length - 1 && Math.abs(q.x1 - (q.strip.len - q.strip.endFace)) < 1e-3))) n++;
      return n;
    };
    const units1 = unitTypes.map((t, i) => (t === 'Studio' && straight && lit(straight.tiles[i] ?? []) >= 2 ? ('1-bed' as UnitType) : t));
    if (units1.some((t, i) => t !== unitTypes[i])) {
      unitTypes = units1;
      shares.splice(0, shares.length, ...units1.map((u) => UNIT_SIZES[u].nominal));
      const ws = units1.map((u) => sectionRange('dual', u, innerDepth + 0.3));
      widthSpan?.splice(0, widthSpan.length, ...ws);
      straight = layStraight(widthSpan);
    }
    if (widthSpan && outOfBand(straight)) straight = layStraight(undefined);
    // Typ nach Fläche auch im geraden Abschnitt (Nutzer 13.11.2026, wie die Eckteilung): ein Feld über der Obergrenze
    // seines Typs wird auf den kleinsten größeren Typ gestuft, dessen Band die Fläche enthält. Gerade 14-m-Abschnitte
    // ergaben sonst 3-Zi-Felder mit 87–89 m² (Band bis 84 m², Toleranz der Variantenwahl 7 %), die der Generator nur
    // mit überzogenen Räumen füllen kann (Fall d-O-90-70x70-t14).
    unitTypes = upgradeByArea(unitTypes, shrinkTiles(straight.tiles, cfg.unitSeparatingWallThickness, straight.cores, cfg.shaftWallThickness));
  }
  let axisStats: Teilung['axisGrid'];
  // Dok. 96 Stufe 2: Gewerbe im Erdgeschoss – Wohnungstrennwände auf das Stützenraster (Achsen 7,50 m, sonst Feldlinien 3,75 m),
  // damit Stützen im EG und in der Tiefgarage unter den tragenden Wänden stehen. Nicht im Hochhaus (Kernplan) und nicht an Ecken.
  // Laubengang (planbare Spannen je Feldart, Ersatzteilungen) und Ecken mit mehreren Strips folgen in einer späteren Stufe.
  if (straight && !point && !corner?.layout && !lg && strips.length === 1 && !hochhaus && floors >= 2 && (input.floorFunctionIds[0] ?? 'commercial') === 'commercial') {
    const snap = snapToAxes(straight.tiles, straight.cores, {
      axis: input.axisGridM ?? AXIS_GRID_M,
      maxShift: AXIS_SNAP_MAX_M,
      minWidth: 2.6,
      // Raster am Gebäude verankert: Achsen bei Vielfachen des Achsmaßes ab dem Gebäudeursprung, längs des Strips gemessen –
      // so läuft es über alle geraden Abschnitte einer Flucht durch (Tiefgarage darunter, EG-Stützen)
      phaseOf: (st) => -dot((st as Strip).origin, (st as Strip).dir),
      // im Flächenband des Typs (Toleranz 7 % wie die Variantenwahl) – oder wenigstens nicht weiter davon entfernt als vorher
      areaOk: (u, ts, before) => {
        const r = UNIT_SIZES[unitTypes[u]!];
        if (!r) return true;
        const off = (ps: readonly { x0: number; x1: number; y0: number; y1: number }[]) => {
          const a = ps.reduce((sum, q) => sum + (q.x1 - q.x0) * (q.y1 - q.y0), 0) * 0.95;
          return Math.max(0, r.min * 0.93 - a, a - r.max * 1.07);
        };
        return off(ts) <= Math.max(0, off(before)) + 1e-9;
      },
    });
    if (snap.moved) straight = { ...straight, tiles: snap.tiles };
    if (snap.total) axisStats = { axisM: input.axisGridM ?? AXIS_GRID_M, walls: snap.total, onAxis: snap.onAxis, onField: snap.onField, moved: snap.moved };
  }
  const raw = point ?? corner?.layout ?? straight ?? { cores: [], tiles: [] };
  // flipped: mirror across the centreline (y → −y), core on the other facade; corner layouts mirror by turn direction
  const mirror = point ? false : corner ? corner.mirror : lgCorner ? lgCornerMirror : !!input.flipped;
  const mirrorOf = (st?: Strip): boolean => (lgCorner && st === strips[1] ? lgMirrorB : mirror);
  const fl = <T extends { y0: number; y1: number; strip?: Strip }>(r: T): T => (mirrorOf(r.strip) ? { ...r, y0: -r.y1, y1: -r.y0 } : r);
  const layout: BlockLayout = { cores: raw.cores.map(fl), tiles: raw.tiles.map((ts) => ts.map(fl)) };
  // Büro/Beherbergung in Abschnitten ohne Wohnungsteilung (generisch, Dok. 121 N2): eigene Kerne nach dem Rettungsweg
  // Beherbergungs-Ring aus Gliedern mit Gehrung (Vieleck, 16.12.2026): keine Wohnkerne der generischen Teilung, Kerne unten nach dem
  // Rettungsweg nur in jedem n-ten Glied
  const lodgingLink = generic && !input.startGable && !input.endGable && strips.length === 1 && !!input.mitre?.start && !!input.mitre?.end &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).some((fn) => !!lodgingSpec(fn));
  // Hotel-/Wohnheimturm mit Zentralkern (K8, cfg.centralCore): Ring ohne eigene Kerne, Zimmer einbündig zur Fassade, Flur am Kern
  const lodgingCentral = generic && !!input.cfg.centralCore &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).some((fn) => !!lodgingSpec(fn));
  const lodgingEinbund = lodgingCentral ? ((): number => { const tr = strips.map((_, k) => stripTurn(strips, k)).find((x) => !!x); return tr ? tr.sign : Math.sign(input.mitre?.end ?? input.mitre?.start ?? 1) || 1; })() : 0;
  // generischer Hotel-/Wohnheimabschnitt (17.12.2026: Abschnitte bis 65 m statt Spänner): keine Wohnkerne der generischen Teilung,
  // die Kerne setzt synthCores nach Rettungsweg und Stichflur
  const lodgingOnly = generic && strips.length === 1 && strips[0]!.len >= 15 && !input.mitre?.start && !input.mitre?.end && !input.cfg.centralCore && Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).some((fn) => !!lodgingSpec(fn));
  if (lodgingLink || lodgingCentral || lodgingOnly) layout.cores.length = 0;
  const synthCores =
    generic &&
    layout.cores.length === 0 &&
    Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).some((fn) => !!officeSpec(fn) || !!lodgingSpec(fn));
  // Büro (generischer Abschnitt): Kerne nur aus dem Skelettraster – die generische Teilung legt sonst einen Wohnkern an
  // Skelettbau auch für Büro-Punkthäuser: deren Wohn-Typologie (Windmühlenkern) passt nicht zu den Bürozonen – der Kern ragte in die
  // Arbeitszone, seine Tür lag mitten im Raum, kein Büro war erreichbar (Nutzer 15.12.2026)
  const officeAll = floors > 1 && Array.from({ length: floors - 1 }, (_, f) => input.floorFunctionIds[f + 1]).every((fn) => !!officeSpec(fn));
  const officeSkeleton = (generic || officeAll) && Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).some((fn) => !!officeSpec(fn));
  const offFns = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).filter((fn) => !!officeSpec(fn));
  OFFICE_OPEN_TRADE = officeSkeleton && (OFFICE_OPEN_FORCE || offFns.every((fn) => !!officeSpec(fn)!.open));
  // Büro: Open Space als Vorgabe (Nutzer 17.12.2026 „Alle Büros“)
  // gerader Abschnitt (ein Strip, ohne Gehrung): Zonen wie Open Space (Fassadenzonen bis 7,50 m); Winkel, Ringe, Knicke behalten die
  // Flurbänder – Eckkerne neben der Ecke und Rettungswege hängen daran – und werden im Ausbau Open Space (officeRooms applyFitOut)
  // Hochhaus: Sicherheitstreppenraum mit Vorräumen braucht den Flur – Flurbänder bleiben, Ausbau Open Space
  const straightOs = strips.length === 1 && !input.mitre?.start && !input.mitre?.end && !hochhaus && !input.officeCells;
  OFFICE_OPEN = OFFICE_OPEN_TRADE || (straightOs && officeSkeleton && offFns.every((fn) => !!officeSpec(fn)!.open || !!officeSpec(fn)!.openDefault));
  /** Stützen des Skelettbaus (Dok. 121 „Skelettbau“): Rechtecke je Strip */
  const columns: { strip: Strip; x0: number; x1: number; y0: number; y1: number }[] = [];
  /** Ringglied ohne eigenen Kern (Büro-Vieleck): trägt trotzdem den Zonenplan */
  let ringLink = false;
  /** Blockrand-Ringhälfte des Skelettbaus (Sanitär- bzw. Treppenhälfte) */
  let officeRingHalf: 'stair' | 'sanitary' | null = null;
  /**
   * Hochhaus-Zentralkern K8 (Dok. 121, BuildingProperties.centralCore): der Ring um den Kern hat keine eigenen Kerne, Büros liegen
   * einbündig zur Fassade, der Flur an der Kernseite (Innenseite der Drehung, beim Ringglied die Seite der Gehrung). 0 = sonst
   */
  let officeEinbund = 0;
  if (officeSkeleton && input.cfg.centralCore) {
    const tr = strips.map((_, k) => stripTurn(strips, k)).find((x) => !!x);
    // Ringglied: Seite der stärkeren Gehrung – an einer leicht eingeknickten Ecke (frei gezeichnet) dreht die schwächere Gehrung andersherum,
    // der Flur lag dann an der Fassade (Zufallsprüfung 16.12.2026)
    officeEinbund = tr ? tr.sign : Math.sign((input.mitre?.end ?? 0) + (input.mitre?.start ?? 0)) || Math.sign(input.mitre?.end ?? input.mitre?.start ?? 1) || 1;
  }
  if (officeSkeleton) {
    layout.cores.length = 0;
    // Blockrand (Dok. 121, Referenz 14.12.2026): Ringhälften ohne Giebel mit zwei Innenecken – jede zweite Hälfte trägt Sanitärecken
    const turns = strips.reduce((n, _, k) => n + (stripTurn(strips, k) ? 1 : 0), 0);
    const ringHalf = !input.startGable && !input.endGable && turns >= 2 ? (input.blockIndex % 2 === 1 ? 'sanitary' : 'stair') : null;
    // Ringglied (Vieleck/Rundbau, segmentation.ts skeletonRun: gerader Lauf mit Gehrung an beiden Enden, 16.12.2026): die Geschossplatte
    // läuft ringsum durch – ein Kern nur in jedem `step`-ten Glied, so dass der Rettungsweg über die Flure der Nachbarglieder reicht
    const link = !input.startGable && !input.endGable && turns === 0 && !!input.mitre?.start && !!input.mitre?.end && strips.length === 1;
    const step = link ? Math.max(1, Math.floor((2 * OFFICE_CORE_REACH) / Math.max(1, strips[0]!.len))) : 1;
    ringLink = (link && input.blockIndex % step !== 0) || !!officeEinbund;
    officeRingHalf = officeEinbund ? null : ringHalf;
    const sk = officeSkeletonOf(strips, yIn, officeRingHalf, ringLink, hochhaus, hochhaus && topFloorFFL > 60 + 1e-9 ? 2 : 1, officeEinbund);
    layout.cores.push(...sk.cores);
    columns.push(...sk.columns);
  } else if (synthCores) {
    // Beherbergung: Treppe, Aufzug, WC in 5,40 × 8,10 m mittig in der Tiefe, Abstand ≤ 65 m (Weg ≤ 35 m)
    const step = lodgingLink ? Math.max(1, Math.floor((2 * OFFICE_CORE_REACH) / Math.max(1, strips[0]!.len))) : 1;
    if ((lodgingLink && input.blockIndex % step !== 0) || lodgingCentral) ringLink = true;
    for (const st of ringLink ? [] : strips) {
      const xa = st.startFace;
      const xb = st.len - st.endFace;
      const L = xb - xa;
      if (L < (lodgingLink ? 6 : 12)) continue;
      // Kerne gleichmäßig: Abstand ≤ 65 m (Weg ≤ 35 m) und Stichflur ≤ 15 m bis zur Kernkante (17.12.2026: lange Hotelabschnitte im
      // Ensemble mit einem Kern hatten 24 m Stichflur) – ein Kern je angefangene 35 m
      // je Ende: am Giebel Stichflur ≤ 15 m bis zur Kernkante (Kernmitte ≤ 19 m), an einer Fuge zum Nachbarabschnitt läuft der Flur
      // weiter (Kernmitte ≤ 32,5 m, halber Kernabstand); dazwischen Kernabstand ≤ 65 m
      const si = strips.indexOf(st);
      const endA = si === 0 && input.startGable ? 19 : 32.5, endB = si === strips.length - 1 && input.endGable ? 19 : 32.5;
      const span = L - endA - endB;
      // frei stehendes Hotel aus einem Abschnitt mit mehr als 60 Gastbetten (Schätzung: zwei Bänder Zimmer à 3,6 m, zwei Betten je
      // Zimmer): zwei Treppenräume (MBeVO § 6), versetzt in beiden Zimmerbändern
      const roomFloorsB = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).filter((fn) => fn === 'hotel').length;
      const twoStairs = lodgingOnly && strips.length === 1 && !!input.startGable && !!input.endGable && L >= 20 && roomFloorsB * 2 * Math.floor(L / 3.6) * 2 > 60;
      const n = Math.max(twoStairs ? 2 : 1, span <= 0 ? 1 : 1 + Math.ceil(span / 65 - 1e-9));
      const xs: number[] = twoStairs && span <= 0 ? [L / 3, (2 * L) / 3] : n === 1 ? [Math.max(L - endB, Math.min(endA, L / 2))] : Array.from({ length: n }, (_, k) => Math.min(endA, L / 2) + (k * (L - Math.min(endA, L / 2) - Math.min(endB, L / 2))) / (n - 1));
      const cw = 5.4;
      const cd = Math.min(8.1, st.w - 2 * t - 4);
      if (lodgingLink) {
        // Ringglied: Kern längs im hofseitigen Zimmerband (Innenseite der Drehung), der Ringflur läuft an ihm vorbei
        const fnL = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).find((fn) => !!lodgingSpec(fn));
        const corr = (fnL && lodgingSpec(fnL)?.corridor) || 1.8;
        const inner = Math.sign(input.mitre?.end ?? 1) || 1;
        const dep = Math.min(cw, st.w / 2 - t - corr / 2);
        const len = Math.min(8.1, L);
        const xm = xa + L / 2;
        const ya = corr / 2, yb = corr / 2 + dep;
        layout.cores.push({ strip: st, x0: xm - len / 2, x1: xm + len / 2, y0: inner > 0 ? ya : -yb, y1: inner > 0 ? yb : -ya });
        continue;
      }
      // Hotel-/Wohnheimabschnitt (17.12.2026): Kern längs in einem Zimmerband, der Mittelflur läuft an ihm vorbei (wie im Ringglied) –
      // kein Kern quer über Flur und beide Zimmerbänder
      const fnB = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]).find((fn) => !!lodgingSpec(fn));
      const corrB = (fnB && lodgingSpec(fnB)?.corridor) || 1.8;
      // Kern über die ganze Bandtiefe bis zur Fassade (kein Reststreifen hinter dem Kern, der als Abstellraum übrig blieb), Länge so, dass
      // die Fläche des 5,4 × 8,1-m-Kerns bleibt
      const depB = st.w / 2 - t - corrB / 2;
      const axB = (fnB && lodgingSpec(fnB)?.axis) || 3.6;
      let prevEnd = 0;
      for (let k = 0; k < n; k++) {
        let xm = lodgingOnly ? xa + xs[k]! : xa + ((k + 0.5) * L) / n;
        if (lodgingOnly && depB >= 4.4) {
          const len = Math.min(8.1, L, Math.max(5.4, (5.4 * 8.1) / depB));
          // Kern aufs Zimmerraster (17.12.2026): das Band vor dem Kern ein Vielfaches der Achse, sonst blieben 6,1-m-Stücke als ein
          // Zimmer; am Giebel nur zum Giebel hin schieben (Stichflur)
          const left = xm - len / 2 - xa - prevEnd;
          const fit = (v: number) => (v < axB * 0.8 ? 0 : Math.max(1, Math.floor(v / (axB * 0.86) + 1e-6)));
          const score = (sh: number) => fit(left + sh) + (k === n - 1 ? fit(L - (xm + sh + len / 2 - xa)) : 0);
          let best = 0, bestS = score(0);
          for (let sh = -axB / 2; sh <= axB / 2 + 1e-6; sh += 0.1) {
            if (sh > 0 && k === 0 && endA < 32.5 && xs[k]! + sh > endA) continue;
            if (sh < 0 && k === n - 1 && endB < 32.5 && xs[k]! + sh < L - endB && xs[k]! + sh < L / 2) continue;
            if (xm + sh - len / 2 < xa + 0.5 || xm + sh + len / 2 > xa + L - 0.5) continue;
            const sc = score(sh);
            if (sc > bestS + 1e-9 || (sc === bestS && Math.abs(sh) < Math.abs(best))) { best = sh; bestS = sc; }
          }
          xm += best;
          prevEnd = xm + len / 2 - xa;
          const other = twoStairs && span <= 0 && k === 1;
          layout.cores.push({ strip: st, x0: xm - len / 2, x1: xm + len / 2, y0: other ? -corrB / 2 - depB : corrB / 2, y1: other ? -corrB / 2 : corrB / 2 + depB });
          continue;
        }
        layout.cores.push({ strip: st, x0: xm - cw / 2, x1: xm + cw / 2, y0: -cd / 2, y1: cd / 2 });
      }
    }
  }
  /** Querflure an verdeckten Strecken (Hotel/Wohnheim im Verbund): Lage längs des Strips, Seite (+1: y > 0), Strecke */
  const coveredJoins = (st: Strip, cw: number): { ySide: number; c0: number; c1: number; xc: number }[] => {
    if (strips.length !== 1 || !input.coveredRuns?.length || input.centerline.length !== 2) return [];
    const cl0 = input.centerline[0]!, ux = norm(sub(input.centerline[1]!, cl0));
    const left = { x: -ux.y, y: ux.x };
    const p0 = stripPoint(st, 0, 0);
    const sgn = Math.sign(dot(sub(stripPoint(st, 0, 1), p0), left)) || 1;
    const xs = Math.sign(dot(sub(stripPoint(st, 1, 0), p0), ux)) || 1;
    const u0w = dot(sub(p0, cl0), ux);
    const xOf = (u: number) => (u - u0w) * xs;
    const xa = st.startFace, xb = st.len - st.endFace;
    const out: { ySide: number; c0: number; c1: number; xc: number }[] = [];
    for (const r of input.coveredRuns) {
      if (r.u1 - r.u0 < 3) continue;
      const c0 = Math.max(xa, Math.min(xOf(r.u0), xOf(r.u1))), c1 = Math.min(xb, Math.max(xOf(r.u0), xOf(r.u1)));
      if (c1 - c0 < cw + 0.5) continue;
      out.push({ ySide: r.side * sgn, c0, c1, xc: (c0 + c1) / 2 });
    }
    return out;
  };
  // Kern aus der Einmündung des Querflurs rücken (die Wohntypologie setzt ihn mittig – genau dort, wo der Flur des anderen Flügels ankommt)
  {
    const fnsAll = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]);
    const fnL = fnsAll.find((fn) => !!lodgingSpec(fn));
    if (fnL && fnsAll.every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) && input.coveredRuns?.length) {
      const cw = lodgingSpec(fnL)!.corridor;
      for (const st of strips)
        for (const jn of coveredJoins(st, cw)) {
          const g0 = jn.xc - cw / 2 - 0.3, g1 = jn.xc + cw / 2 + 0.3;
          for (const c of layout.cores) {
            if (c.strip !== st || c.x1 <= g0 || c.x0 >= g1 || !(jn.ySide > 0 ? c.y1 > cw / 2 + 0.1 : c.y0 < -cw / 2 - 0.1)) continue;
            const dl = c.x1 - g0, dr = g1 - c.x0;
            const okL = c.x0 - dl >= st.startFace - 1e-6, okR = c.x1 + dr <= st.len - st.endFace + 1e-6;
            const d = okL && (!okR || dl <= dr) ? -dl : okR ? dr : 0;
            c.x0 += d;
            c.x1 += d;
          }
        }
    }
  }
  /** Hochhauskern Hotel/Wohnheim (officeCore.hochhausCoreFit 6,80 × 6,05 m innen nach Trimmen, Achsmaß mit Reserve) */
  const HH_CORE_X = 7.0, HH_CORE_D = 6.3, HH_CORE_XF = 9.9;
  // Kern quer über dem Mittelflur (Nutzer 15.12.2026, Hotel-L: „Der Kern erschließt gar nichts“ – die Wohntypologie setzt den Kern
  // mittig über die ganze Gebäudetiefe; Treppe, Aufzug und Durchgang passen in 5,35 m nicht nebeneinander, der Flur lief in den
  // Aufzugsschacht): bei Hotel/Wohnheim rückt der Kern neben den Flur in das Zimmerband – auf die Seite ohne einmündenden Querflur,
  // sonst die tiefere; der Flur läuft an ihm vorbei, die Kerntür liegt an der Flurseite
  if (!lg) {
    const fnsAll = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]);
    const fnL = fnsAll.find((fn) => !!lodgingSpec(fn));
    if (fnL && fnsAll.every((fn) => fn === 'commercial' || !!lodgingSpec(fn))) {
      const cw = lodgingSpec(fnL)!.corridor;
      for (const c of layout.cores) {
        const st = c.strip;
        const acc = mgCorridor && mgCorridor.strip === st ? fl(mgCorridor) : { y0: -cw / 2, y1: cw / 2 };
        if (!(c.y0 < acc.y0 + 0.3 && c.y1 > acc.y1 - 0.3)) continue;
        // nur Kerne, die neben dem Flur Vorraum, Treppenraum und Aufzug fassen (beide Seiten ≥ 4,5 m); schmale Kerne bleiben quer
        // (sonst läge der Aufzug hinter dem Treppenraum)
        if (Math.min(c.x1 - c.x0, c.y1 - c.y0) < 4.5) continue;
        const [i0, i1] = yIn(st);
        const h = Math.max(c.y1 - c.y0, hochhaus ? HH_CORE_D : 0);
        const joinSides = (input.coveredRuns?.length ? coveredJoins(st, cw) : []).filter((jn) => jn.xc + cw / 2 > c.x0 - 3 && jn.xc - cw / 2 < c.x1 + 3).map((jn) => jn.ySide);
        const opts = ([1, -1] as const)
          .map((sd) => ({ sd, room: sd > 0 ? i1 - acc.y1 : acc.y0 - i0 }))
          .filter((o) => o.room >= h - 1e-6)
          .sort((a, b) => Number(joinSides.includes(a.sd)) - Number(joinSides.includes(b.sd)) || b.room - a.room);
        const o = opts[0];
        if (!o) continue;
        // am Flur (Zugang zuerst); nur ein Reststreifen unter 1,2 m zur Fassade gehört zum Kern, ein tieferer wird Nebenraum mit Fenster
        // (Nutzer 15.12.2026: Kern nicht größer als nötig)
        if (o.sd > 0) { c.y0 = acc.y1; c.y1 = acc.y1 + h; if (i1 - c.y1 < 1.2) c.y1 = i1; }
        else { c.y1 = acc.y0; c.y0 = acc.y0 - h; if (c.y0 - i0 < 1.2) c.y0 = i0; }
        // längs des Flurs höchstens 5,2 m (Nutzer 15.12.2026: „nur so groß wie den anderen“ – Wohnkern 6,75 m ergab einen übergroßen Vorraum)
        const CORE_MAX_X = hochhaus ? HH_CORE_X : 5.2;
        if (c.x1 - c.x0 > CORE_MAX_X) { const m = (c.x0 + c.x1) / 2; c.x0 = m - CORE_MAX_X / 2; c.x1 = m + CORE_MAX_X / 2; }
      }
      // schmaler Kern neben dem Flur (Punkthaus: 2,8 m längs des Flurs, Aufzug hinter der Treppe nur durch den Treppenraum erreichbar):
      // längs des Flurs auf 4,8 m verbreitern – Treppenraum und daneben Vorraum mit Aufzug (kompakter Kern, zwei Streifen)
      const CORE_MIN_X = hochhaus ? HH_CORE_X : 4.8;
      for (const c of layout.cores) {
        const st = c.strip;
        const acc = mgCorridor && mgCorridor.strip === st ? fl(mgCorridor) : { y0: -cw / 2, y1: cw / 2 };
        // Hochhaus: auch ein Kern, der nur in den Flur hineinragt (Wohnheimflur 2,5 m breiter als der Flur der Teilung), zählt als neben dem Flur
        const am = (acc.y0 + acc.y1) / 2;
        const lowSide = c.y1 <= acc.y0 + 0.05 || (hochhaus && c.y1 <= am && c.y0 < acc.y0);
        const beside = c.y0 >= acc.y1 - 0.05 || lowSide || (hochhaus && c.y0 >= am && c.y1 > acc.y1);
        if (!beside || c.y1 - c.y0 < 4.5) continue;
        // Hochhaus (Nutzer 15.12.2026): Sicherheitstreppenraum + Vorraum ≥ 6 m² + Feuerwehraufzug und zweiter Aufzug brauchen
        // 7,0 × 6,3 m – ein längerer Kern (Wohn-Hochhauskern 9,4 m) wird gekürzt, ein flacherer zur Fassade hin vertieft
        let minX = CORE_MIN_X;
        if (hochhaus) {
          const [j0, j1] = yIn(st);
          // schmales Zimmerband (< 6,3 m neben dem Flur): flacher Hochhauskern, länger längs des Flurs
          if ((!lowSide ? j1 - acc.y1 : acc.y0 - j0) < 6.1) minX = HH_CORE_XF;
          if (c.x1 - c.x0 > minX + 0.4) { const m = (c.x0 + c.x1) / 2; c.x0 = m - minX / 2; c.x1 = m + minX / 2; }
          const [i0, i1] = [j0, j1];
          // an den Flur rücken (Kern an der Fassade ließe einen Flurstich bis zur Kerntür), mindestens 6,3 m tief; Rest unter 1,2 m zur
          // Fassade gehört zum Kern
          const hh0 = Math.max(c.y1 - c.y0, HH_CORE_D);
          if (!lowSide) { c.y0 = acc.y1; c.y1 = Math.min(i1, c.y0 + hh0); if (i1 - c.y1 < 1.2) c.y1 = i1; }
          else { c.y1 = acc.y0; c.y0 = Math.max(i0, c.y1 - hh0); if (c.y0 - i0 < 1.2) c.y0 = i0; }
        }
        if (c.x1 - c.x0 >= minX - 1e-6) continue;
        const need = minX - (c.x1 - c.x0);
        const xa = st.startFace, xb = st.len - st.endFace;
        const others = layout.cores.filter((o) => o !== c && o.strip === st && o.y0 < c.y1 && o.y1 > c.y0);
        const roomL = Math.min(c.x0 - xa, ...others.filter((o) => o.x1 <= c.x0 + 1e-6).map((o) => c.x0 - o.x1));
        const roomR = Math.min(xb - c.x1, ...others.filter((o) => o.x0 >= c.x1 - 1e-6).map((o) => o.x0 - c.x1));
        if (roomL + roomR < need) continue;
        const dl = Math.min(roomL, Math.max(need / 2, need - roomR));
        c.x0 -= dl;
        c.x1 += need - dl;
      }
      // über 60 m (MHHR 4.2.1, Dok. 121 §16): jedes Geschoss braucht zwei Sicherheitstreppenräume – ein Abschnitt mit nur einem Kern
      // (Punkthaus, kurzer Riegel) bekommt einen zweiten: beide Kerne je ein Viertel vom Ende, gegenüber am Flur, sonst auf derselben Seite
      if (hochhaus && topFloorFFL > 60 + 1e-9 && strips.length === 1 && layout.cores.length === 1) {
        const c = layout.cores[0]!;
        const st = c.strip;
        const acc = mgCorridor && mgCorridor.strip === st ? fl(mgCorridor) : { y0: -cw / 2, y1: cw / 2 };
        const [i0, i1] = yIn(st);
        const xa = st.startFace, xb = st.len - st.endFace;
        const wx = c.x1 - c.x0, d = c.y1 - c.y0;
        const high = c.y0 >= (acc.y0 + acc.y1) / 2;
        const other = high ? acc.y0 - i0 : i1 - acc.y1;
        const L = xb - xa;
        const q = (k: number) => xa + k * L - wx / 2;
        if (L >= 2 * wx + 4 && Math.min(c.y0 - i0, i1 - c.y1) >= -1e-6) {
          const x0a = Math.max(xa, q(0.25)), x0b = Math.min(xb - wx, q(0.75));
          const opp = other >= Math.min(d, HH_CORE_D) - 1e-6;
          const y = opp ? (high ? { y0: Math.max(i0, acc.y0 - d), y1: acc.y0 } : { y0: acc.y1, y1: Math.min(i1, acc.y1 + d) }) : { y0: c.y0, y1: c.y1 };
          if (y.y0 > i0 && y.y0 - i0 < 1.2) y.y0 = i0;
          if (y.y1 < i1 && i1 - y.y1 < 1.2) y.y1 = i1;
          c.x0 = x0a;
          c.x1 = x0a + wx;
          layout.cores.push({ ...c, x0: x0b, x1: x0b + wx, y0: y.y0, y1: y.y1 });
        }
      }
    }
  }
  const allTiles = layout.tiles.flat();
  const aptTiles = joinCornerWalls(shrinkTiles(layout.tiles, cfg.unitSeparatingWallThickness, layout.cores, cfg.shaftWallThickness), strips, t, cfg.unitSeparatingWallThickness, layout.cores, cfg.shaftWallThickness);
  layout.apt = aptTiles; // geschrumpfte Wohnungsgeometrie (Kennzahlen/Wandprüfungen) – unabhängig von der Darstellung
  // verankerte Teilung: Kerne + Felder + Typ je Feld (gebäude-lokale Meter) aus demselben Layout wie die Meshes
  // Schiefer Eckknick: die Teilung für den Generator stammt aus der rektifizierten Fassung (Urbild unter host/skew.ts)
  const teilungSrc: BlockLayout = corner?.teilungLayout ? { cores: corner.teilungLayout.cores.map(fl), tiles: corner.teilungLayout.tiles.map((ts) => ts.map(fl)) } : layout;
  const teilung = generic ? null : buildTeilung(teilungSrc, unitTypes, input.typologyId, input.variantId ?? '1');
  if (teilung && axisStats) teilung.axisGrid = axisStats;
  // Laubengang: Galerie über die ganze Abschnittslänge an der Kernfassade (Podeste der Kerne liegen darin); an der Ecke je Arm eine
  // (Eckkern mit Laubengängen: die Galerie des ersten Arms endet am Eckkern)
  const galleryRects: Piece[] = lg ? strips.map((st, si) => fl({ strip: st, x0: st.startFace, x1: eckLg && si === 0 ? Math.max(st.startFace, st.len - strips[1]!.w) : st.len - st.endFace, y0: lgGeo(st).y0, y1: lgGeo(st).gEnd })) : [];
  if (teilung && galleryRects.length) {
    teilung.access = 'laubengang';
    if (eckLg) teilung.eckkern = true;
    if (lgC && teilung.cores.length >= 2) {
      teilung.hochhausRoute = 'C';
      markWegCCores(teilung);
    }
    teilung.galleries = galleryRects.map((g, i) => ({ id: `g${i}`, rect: rectToBuilding(g.strip, g.x0, g.x1, g.y0, g.y1) }));
    // Ampel je Feld nach der Laubengang-Messung: Breite an der Galerie gegen die planbare Spanne der Feldart
    const r2 = (v: number): number => Math.round(v * 100) / 100;
    raw.tiles.forEach((ps, i) => {
      const f = teilung.fields[i];
      if (!f) return;
      const pos = lgPosOf(ps, lgGableAt);
      const band = ps.find((q) => Math.abs(q.y0 - lgGeo(q.strip).gEnd) < 1e-6);
      // Tiefe je Schenkel: Messung nach der Tiefe des Strips, an dem das Feld die Galerie berührt
      const bw = band?.strip.w ?? w;
      const bg = band ? lgGeo(band.strip) : lgGeo(s0!);
      // erstes Feld im zweiten Arm der Laubengang-Ecke: Breite ab dem rechtwinkligen Schnitt an der Innenecke (wie geplant)
      const x0 = band && lgCutB !== undefined && band.strip === strips[1] && Math.abs(band.x0 - band.strip.startFace) < 1e-6 ? lgCutB : band?.x0 ?? 0;
      const widthM = band ? band.x1 - x0 : 0;
      const min = lgMinWidth(unitTypes[i], pos, bw);
      // Hochhaus (K1-G, 7,6 m breit): das L-Stück hinter dem Kern unter 3,0 m Tiefe (Riegel 10,5 m: 2,65 m; 11 m: 3,15 m plant er) plant der Generator nicht (Matrix 24.11.2026,
      // 40 × 10,5 m) – Feld rot, der Server rechnet dann zuerst die freie Suche an der Galerie
      const hhL = !!hhGang && ps.length > 1 && bg.y1 - (bg.y0 + hhGang.d - AXIS_TO_INNER_M) < HH_L_MIN_M - 1e-6;
      const ok = !hhL && min !== null && widthM >= min - 0.05 && widthM <= lgMaxWidth(unitTypes[i], pos, bw) + 0.05;
      f.fit = { ok, kind: 'gallery', widthM: r2(widthM), depthM: r2(bg.y1 - bg.gEnd), range: lgRange(unitTypes[i], pos, bw) };
    });
    // Eckkern mit Laubengängen: keine Messung für diese Erschließung (Eckwohnung am Podest, Wohnungen am Laubengang ab Eckkern) – die
    // Felder sind Vorschau, der Generator plant den Winkel selbst; keine Ampel statt einer irreführenden
    if (eckLg) for (const f of teilung.fields) delete f.fit;
  }
  // flache Endfelder am Flurring: 1 Zi eingebaut, 2 Zi mit einem eigenen Muster des Büros (TeilungField.upType)
  const markHHEndUp = (t: Teilung, l: { endTiles: number[] }): void => {
    for (const i of l.endTiles) {
      const f = t.fields[i];
      if (f?.unitType === 'Studio') f.upType = '1-bed';
    }
  };
  if (teilung && hhPoint) {
    teilung.access = 'flur';
    markHHEndUp(teilung, hhPoint);
    if (hhPointC) {
      teilung.hochhausRoute = 'C';
      // Ersatzteilung (Kette alt): Weg B wie bisher, wenn der Generator die Teilung mit Weg C nicht plant
      // Typen ab 2 Zi nach Fläche gestuft (die Typen der Variante sind für die Teilung mit Weg C gewählt)
      const tb = hhPointB ? buildTeilung(hhPointB, hhPointTypes(hhPointB, hhPointB.tiles.map(() => '1-bed' as UnitType)), input.typologyId, input.variantId ?? '1') : null;
      if (tb && hhPointB) {
        tb.access = 'flur';
        markHHEndUp(tb, hhPointB);
        tb.corridors = hhPointB.corridors.map((c, i) => ({ id: `k${i}`, rect: rectToBuilding(c.strip, c.x0, c.x1, c.y0, c.y1) }));
        teilung.alt = tb;
      }
      const t2 = hhPointC2 ? buildTeilung(hhPointC2, hhPointTypes(hhPointC2), input.typologyId, input.variantId ?? '1') : null;
      if (t2 && hhPointC2 && t2.fields.length !== teilung.fields.length) {
        t2.access = 'flur';
        t2.hochhausRoute = 'C';
        markHHEndUp(t2, hhPointC2);
        t2.corridors = hhPointC2.corridors.map((c, i) => ({ id: `k${i}`, rect: rectToBuilding(c.strip, c.x0, c.x1, c.y0, c.y1) }));
        t2.alt = teilung.alt;
        teilung.alt = t2;
      }
    }
    teilung.corridors = hhPoint.corridors.map((c, i) => ({ id: `k${i}`, rect: rectToBuilding(c.strip, c.x0, c.x1, c.y0, c.y1) }));
  }
  // Mittelgang: Flur als Erschließung der Teilung, Ampel je Feld nach dem Flächenband des Typs (keine Messung wie beim Spänner)
  if (teilung && mgCorridor) {
    teilung.access = 'mittelgang';
    if (mgRoute) teilung.hochhausRoute = mgRoute;
    if (mgRoute === 'C') markWegCCores(teilung);
    const fc = fl(mgCorridor);
    teilung.corridors = [{ id: 'k0', rect: rectToBuilding(fc.strip, fc.x0, fc.x1, fc.y0, fc.y1) }];
    const shr = shrinkTiles(raw.tiles, cfg.unitSeparatingWallThickness, raw.cores, cfg.shaftWallThickness);
    raw.tiles.forEach((ps, i) => {
      const f = teilung.fields[i];
      const q = ps[0];
      if (!f || !q) return;
      const a = (shr[i] ?? []).reduce((sum, r) => sum + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
      const band = UNIT_SIZES[unitTypes[i]];
      const r2 = (v: number): number => Math.round(v * 100) / 100;
      // 1 Zi am Flur: bis 15 % über dem Band (der Generator plant sie bis ≈ 50 m², Messreihe 20.11.2026)
      const hi = unitTypes[i] === 'Studio' ? 1.15 : 1.07;
      f.fit = { ok: !!band && a >= band.min * 0.93 && a <= band.max * hi, kind: 'corridor', widthM: r2(q.x1 - q.x0), depthM: r2(q.y1 - q.y0), range: null };
    });
    // Ersatzteilungen (Kette alt, der Server versucht sie, wenn der Generator diese Teilung nicht plant): Endwohnungen schmaler bzw.
    // breiter – das tiefe Endfeld über Flur- und Südband plant der Generator je nach Breite und Typ (Messung 20.11.2026)
    let tail: Teilung = teilung;
    const seen = new Set([JSON.stringify(teilung.fields.map((f) => [f.unitType, f.rects]))]);
    for (const sc of MG_ALT_END_SCALES) {
      const r = mgLayout(sc);
      if (!r) continue;
      const t2 = buildTeilung({ cores: r.l.cores.map(fl), tiles: r.l.tiles.map((ts) => ts.map(fl)) }, r.types, input.typologyId, input.variantId ?? '1');
      if (!t2) continue;
      const key = JSON.stringify(t2.fields.map((f) => [f.unitType, f.rects]));
      if (seen.has(key)) continue;
      seen.add(key);
      const c2 = fl(r.l.corridor);
      t2.access = 'mittelgang';
      if (r.route) t2.hochhausRoute = r.route;
      if (r.route === 'C') markWegCCores(t2);
      t2.corridors = [{ id: 'k0', rect: rectToBuilding(c2.strip, c2.x0, c2.x1, c2.y0, c2.y1) }];
      tail.alt = t2;
      tail = t2;
    }
  }
  if (teilung && skew && corner?.preimage) {
    const tools = skewTools(skew);
    teilung.fields = teilung.fields.map((f, i) => {
      const pre = corner.preimage![i];
      if (Array.isArray(pre)) return { ...f, rects: f.rects.map((r, j) => (pre[j] ? tools.preimage([r])[0]! : r)) };
      return pre ? { ...f, rects: tools.preimage(f.rects) } : f;
    });
  }
  // schiefe Ecke mit 4-Zi-L-Feld: building.ts legt dann die Teilung ohne 4-Zi-Eckmuster als Ersatz ab (Teilung.alt)
  const skewL4 = !!skew && !input.noL4Skew && !!corner?.types.some((t, i) => t === '3-bed' && (corner.layout.tiles[i]?.length ?? 0) > 1);
  if (teilung) annotateTeilungFit({ teilung, centerline: input.centerline, width: w, outerWallThickness: cfg.outerWallThickness, startGable: !!input.startGable, endGable: !!input.endGable, cornerViolations: corner?.violations ?? knotMiss });
  if (teilung && noisePlan) {
    const nz = teilungNoise(noisePlan, layout, unitTypes, strips, t, !!input.startGable, !!input.endGable, corner ? corner.noise ?? null : undefined, mirror, teilung.access === 'laubengang');
    if (sunPlan) teilung.sun = teilungSunOf(nz);
    else teilung.noise = nz;
  }
  const wallEdges = generic ? [] : unitWallEdges(layout.tiles);
  // Point house storeys next to a lower wing (covered sides) – their own plan (two units with free facades)
  const coveredAt = (f: number) => new Set((point ? input.covered ?? [] : []).filter((c) => f < c.floors).map((c) => c.side));
  const coveredPlans = new Map<string, { apt: Piece[][]; walls: ReturnType<typeof unitWallEdges>; types: UnitType[] } | null>();
  const coveredPlan = (f: number) => {
    const sides = coveredAt(f);
    if (!sides.size || !s0) return null;
    const key = [...sides].sort().join(',');
    if (!coveredPlans.has(key)) {
      const l = layoutPointCovered(s0, y0, y1, eckW, coreD, sides) ?? layoutPointCovered(s0, y0, y1, coreW, coreD, sides);
      const big = [...input.units].sort((a, b) => UNIT_SIZES[b].nominal - UNIT_SIZES[a].nominal);
      coveredPlans.set(key, l ? { apt: shrinkTiles(l.tiles, cfg.unitSeparatingWallThickness, l.cores, cfg.shaftWallThickness), walls: unitWallEdges(l.tiles), types: [big[0], big[1] ?? big[0]] } : null);
    }
    return coveredPlans.get(key)!;
  };

  const meshDatas: MeshData[] = [];
  const base = { buildingId: input.buildingId, blockIndex: input.blockIndex, numberOfFloors: floors };
  const units: PlanBlockResult['units'] = [];
  let niaTotal = 0;
  let aptNia = 0;

  const floorMeshes: MeshData[] = [];
  const unitWallLines: number[][] = [];
  const slabLines: number[][] = [];

  // Mittellinien-Modell, Wohnungsgrößen-Ansicht (Nutzer 11.11.2026): die farbigen Flächen werden aus den
  // ungeschrumpften Kacheln gebildet und an den Fassaden bis an die Außenkante gezogen (statt um die Außenwand
  // eingerückt). So laufen die Wohnungen bis an die Fassade, teilen sich die Kachelgrenzen und es entsteht keine
  // Doppellinie/Außenwand-Umrandung. Die Kennzahlen (NIA) bleiben auf den geschrumpften Flächen.
  const facadeExtend = (p: Piece): Piece => {
    const si = strips.indexOf(p.strip);
    // Feld im zweiten Arm am Eckkern mit Stichflur: es reicht in der Teilung bis an die Kernoberkante (x0 < 0); in der Darstellung
    // reichen die Kacheln des ersten Strips an der Innenfassade schon bis zur Außenkante – sonst überlappen sich die Flächen
    const x0 = si > 0 && p.x0 < 0 ? 0 : p.x0;
    // Nutzer 14.11.2026 („komische Wände/Rücksprünge an den Enden der Verschneidungen/Ecken“): auch an der Außenwand der Ecke (Ende
    // des ersten Strips im Eckquadrat) und an Abschnittsfugen (halbe Trennwand) bis an die Kante – sonst bleibt ein Wandstreifen ohne
    // Fläche, und zwei Abschnitte zeigen eine Doppellinie.
    // Längsseiten: jede Kachelkante in der Wandzone (zwischen Innenfläche der Außenwand und Außenkante) geht bis an die Kante, nicht
    // nur die an der Innenfläche. Eckkern mit Stichflur (layoutCorner, CORE_FLUSH_INSET): das Feld neben dem Kern im Eckquadrat endet
    // an der Kernlinie w/2 − 0,125 m, das Feld des zweiten Arms beginnt in der Darstellung erst bei w/2 (x0 oben) – dazwischen blieb
    // ein 0,125 m breiter Streifen ohne Wohnung (Plan: Spalt zwischen Wohnungsumrissen; 3D: zwei Linien dicht nebeneinander an der Ecke)
    const [yi0, yi1] = yIn(p.strip);
    return {
      ...p,
      x0: Math.abs(x0 - p.strip.startFace) < 1e-3 && (si > 0 || input.startGable || p.strip.startFace > 0) ? 0 : x0,
      x1: Math.abs(p.x1 - (p.strip.len - p.strip.endFace)) < 1e-3 ? p.strip.len : p.x1,
      y0: p.y0 < yi0 + 1e-3 ? Math.min(p.y0, -p.strip.w / 2) : p.y0,
      y1: p.y1 > yi1 - 1e-3 ? Math.max(p.y1, p.strip.w / 2) : p.y1,
    };
  };
  // Beherbergung (Dok. 121 N1): Zimmermodule am Flur, je Nutzung einmal geplant (alle Geschosse gleich, Kerne wie die Wohngeschosse)
  type LodgingPlan = { tiles: Piece[][]; apt: Piece[][]; kinds: ModuleKind[]; route: number[]; stich: number[]; walls: ReturnType<typeof unitWallEdges>; door: number[]; corr: Piece[]; dark: boolean[] };
  const lodgingPlans = new Map<string, LodgingPlan | null>();
  const lodgingPlan = (spec: LodgingSpec): LodgingPlan | null => {
    if (lodgingPlans.has(spec.use)) return lodgingPlans.get(spec.use)!;
    // Flur je Strip: Laubengang, Mittelflur des Mittelgang-Layouts oder ein mittiger Flur
    const access = (st: Strip): [number, number] => {
      const g = galleryRects.find((r) => r.strip === st);
      if (g) return [g.y0, g.y1];
      if (mgCorridor && mgCorridor.strip === st) {
        const c = fl(mgCorridor);
        return [c.y0, c.y1];
      }
      // Zentralkern: Flur an der Kernseite
      if (lodgingEinbund) return lodgingEinbund > 0 ? [st.w / 2 - spec.corridor, st.w / 2] : [-st.w / 2, -st.w / 2 + spec.corridor];
      return [-spec.corridor / 2, spec.corridor / 2];
    };
    // Lauflänge entlang der Flure: Strips hintereinander (an Ecken genähert)
    const off: number[] = [];
    strips.reduce((s, st, i) => ((off[i] = s), s + st.len), 0);
    const coreIv = layout.cores.map((c) => [off[strips.indexOf(c.strip)]! + c.x0, off[strips.indexOf(c.strip)]! + c.x1] as const);
    const tiles: Piece[][] = [];
    const kinds: ModuleKind[] = [];
    const route: number[] = [];
    const stich: number[] = [];
    const segs: (LodgingSegment & { st: Strip; x0: number; y0: number; y1: number; realLen?: number; side: number; dark?: boolean })[] = [];
    /** Flur (Mittelflur) je Strip ohne Laubengang, ohne Kerne, die ihn überdecken – Grundrisse der Zimmer (lodgingRooms.ts) */
    const corr: Piece[] = [];
    for (const st of strips) {
      const [i0, i1] = yIn(st);
      const [a0, a1] = access(st);
      /** Kerne, die den Flur sperren: der Flur weicht in das Zimmerband gegenüber aus (Zimmer dort flacher, Prüfstand Knick 15.12.2026) */
      const blockers: { x0: number; x1: number; side: number }[] = [];
      // Zentralkern: Flurring an den Ecken offen (Nutzer 15.12.2026: „Flurring nicht schließen, da sonst die Eckeinheiten nicht
      // erreichbar sind“) – der Flur läuft bis zur Fassade, die Eckeinheiten liegen an ihm
      if (!galleryRects.some((r) => r.strip === st) && a1 - a0 > 0.5) {
        // Zentralkern: an der Abschnittsfuge (Stirn < 1 m) läuft der Flur durch
        // nach einer Ecke im Abschnitt (Gehrung): der Flur beginnt an der Kernseite des vorigen Arms, ohne Scherung (sonst Dreieck über
        // dem Flurstück des vorigen Arms, der die Ecke besitzt)
        const kPrev = lodgingEinbund && strips.indexOf(st) > 0 ? stripTurn(strips, strips.indexOf(st) - 1) : null;
        const xa = kPrev ? st.startFace + 1e-5 : lodgingEinbund && st.startFace < 1 ? 0 : st.startFace, xb = lodgingEinbund && st.endFace < 1 ? st.len : st.len - st.endFace;
        // nur Kerne, die den Flur sperren (Restbreite < 1,0 m); ragt ein Kern nur hinein, läuft der Flur vorbei (Kern im Grundriss gekürzt)
        const cuts = layout.cores.filter((c) => c.strip === st && c.y0 < a1 - 1e-3 && c.y1 > a0 + 1e-3 && Math.max(c.y0 - a0, a1 - c.y1) < 1.0).map((c) => [Math.max(xa, c.x0), Math.min(xb, c.x1)] as const).sort((p, q) => p[0] - q[0]);
        let x = xa;
        for (const [c0, c1] of [...cuts, [xb, xb] as const]) {
          if (c0 - x > 0.3) corr.push({ strip: st, x0: x, x1: c0, y0: lodgingEinbund ? a0 : Math.max(a0, i0), y1: lodgingEinbund ? a1 : Math.min(a1, i1) });
          x = Math.max(x, c1);
        }
        for (const c of layout.cores) {
          if (c.strip !== st || !(c.y0 < a1 - 1e-3 && c.y1 > a0 + 1e-3 && Math.max(c.y0 - a0, a1 - c.y1) < 1.0)) continue;
          // Band ohne Kern: unten (y < a0) frei → Umgehung dort (side +1), sonst oben
          const freeLow = c.y0 > a0 - 0.1, freeHigh = c.y1 < a1 + 0.1;
          const side = freeLow && a0 - i0 - (a1 - a0) >= spec.minDepth ? 1 : freeHigh && i1 - a1 - (a1 - a0) >= spec.minDepth ? -1 : 0;
          if (!side) continue;
          const x0 = Math.max(xa, c.x0), x1 = Math.min(xb, c.x1);
          blockers.push({ x0, x1, side });
          const cw = a1 - a0;
          corr.push({ strip: st, x0, x1, y0: side > 0 ? a0 - cw : a1, y1: side > 0 ? a0 : a1 + cw });
        }
      }
      // Querflur (Nutzer 16.12.2026): stößt ein anderer Flügel an die Längsfassade (verdeckte Strecke), läuft dessen Mittelflur
      // durch das Zimmerband in den eigenen Flur – die verdeckten Zimmer hätten kein Fenster, sie werden Nebenräume
      const joins = !galleryRects.some((r) => r.strip === st) && a1 - a0 > 0.5
        ? coveredJoins(st, a1 - a0).filter((jn) => !layout.cores.some((c) => c.strip === st && c.x0 < jn.xc + (a1 - a0) / 2 && c.x1 > jn.xc - (a1 - a0) / 2 && (jn.ySide > 0 ? c.y1 > a1 + 0.1 : c.y0 < a0 - 0.1)))
        : [];
      for (const jn of joins) {
        const cw = a1 - a0;
        corr.push({ strip: st, x0: jn.xc - cw / 2, x1: jn.xc + cw / 2, y0: jn.ySide > 0 ? a1 : -st.w / 2, y1: jn.ySide > 0 ? st.w / 2 : a0 });
      }
      const bands: [number, number, number][] = [];
      // dritter Wert: Seite des Flurs (+1: Flur bei größerem y)
      if (a0 - i0 > 0.5) bands.push([i0, Math.min(a0, i1), 1]);
      if (i1 - a1 > 0.5) bands.push([Math.max(a1, i0), i1, -1]);
      for (const [y0, y1, side] of bands) {
        const xa = st.startFace;
        const xb = st.len - st.endFace;
        const byp = blockers.filter((b) => b.side === side);
        const myJoins = joins.filter((j) => (j.ySide > 0 ? side < 0 : side > 0));
        const cuts = [
          ...layout.cores.filter((c) => c.strip === st && c.y0 < y1 - 1e-3 && c.y1 > y0 + 1e-3).map((c) => [Math.max(xa, c.x0), Math.min(xb, c.x1)] as const),
          ...byp.map((b) => [b.x0, b.x1] as const),
          ...myJoins.map((j) => [j.c0, j.c1] as const),
        ]
          .filter(([c0, c1]) => c1 > c0)
          .sort((p, q) => p[0] - q[0]);
        let x = xa;
        for (const [c0, c1] of [...cuts, [xb, xb] as const]) {
          if (c0 - x > 0.5) {
            const atStart = cuts.some(([, e]) => Math.abs(e - x) < 1e-3);
            const atEnd = c0 < xb - 1e-3;
            const coreSide = atStart && atEnd ? 'both' : atStart ? 'start' : atEnd ? 'end' : null;
            // flaches Band (Flur nahe der Fassade): Nebenfläche statt Zimmer
            const shallow = y1 - y0 < spec.minDepth;
            // Ringglied mit Gehrung: das Band ist zur Innenseite kürzer (mitreWarp: Länge bei y = L − y·(tan ms + tan me)) – Zimmer in der
            // Bandmitte bemessen, sonst lägen innen zu schmale Zimmer (Wohnheim < 12 m², Vieleck-Ring 16.12.2026)
            const tq = lodgingLink ? Math.tan(((input.mitre?.start ?? 0) * Math.PI) / 180) + Math.tan(((input.mitre?.end ?? 0) * Math.PI) / 180) : 0;
            const scale = tq && st.len > 1 ? Math.max(0.5, Math.min(1.5, (st.len - ((y0 + y1) / 2) * tq) / st.len)) : undefined;
            segs.push({ len: shallow ? 0 : c0 - x, coreSide, st, x0: x, y0, y1, side, depth: y1 - y0, ...(shallow ? { realLen: c0 - x } : {}), ...(scale !== undefined ? { scale } : {}) });
          }
          x = Math.max(x, c1);
        }
        // verdeckte Strecke: Nebenräume links und rechts des Querflurs (ohne Fenster)
        for (const j of myJoins) {
          const cw = a1 - a0;
          const coreCuts = [...layout.cores.filter((c) => c.strip === st && c.y0 < y1 - 1e-3 && c.y1 > y0 + 1e-3).map((c) => [c.x0, c.x1] as const), ...byp.map((b) => [b.x0, b.x1] as const)].sort((p, q) => p[0] - q[0]);
          for (const [p0, q0] of [[j.c0, j.xc - cw / 2], [j.xc + cw / 2, j.c1]] as const) {
            let x = p0;
            for (const [k0, k1] of [...coreCuts.filter(([k0, k1]) => k1 > p0 && k0 < q0), [q0, q0] as const]) {
              const e = Math.min(k0, q0);
              // in Räume von höchstens ≈ 4 m Breite (Lager, Wäsche, Technik statt eines 50-m²-Raums ohne Fenster)
              if (e - x > 0.8) {
                const n = Math.max(1, Math.ceil((e - x) / 4.2));
                for (let i = 0; i < n; i++) segs.push({ len: 0, coreSide: null, st, x0: x + ((e - x) * i) / n, y0, y1, side, realLen: (e - x) / n, dark: true });
              }
              x = Math.max(x, k1);
            }
          }
        }
        // hinter der Umgehung: flacheres Zimmerband
        for (const b of byp) {
          const cw = a1 - a0;
          const ny0 = side > 0 ? y0 : y0 + cw, ny1 = side > 0 ? y1 - cw : y1;
          if (b.x1 - b.x0 > 0.5) segs.push({ len: b.x1 - b.x0, coreSide: null, st, x0: b.x0, y0: ny0, y1: ny1, side, depth: ny1 - ny0 });
        }
      }
    }
    const div = divideLodging(segs, spec);
    // Etagenoffice bzw. Gemeinschaftsraum je Geschoss (Reststücke zuerst, sonst Zimmer am Kern)
    // generischer Hotelabschnitt ohne eigenen Kern (Eckglied zwischen zwei Abschnitten, 17.12.2026): das Etagenoffice liegt im Abschnitt
    // mit dem Treppenhaus, nicht noch einmal im Eckglied
    // generische Hotelabschnitte (17.12.2026, Abschnitte ≈ 20–25 m mit je einem Kern): ein Etagenoffice je rund 25 Zimmer – in jedem
    // zweiten Abschnitt, in langen Abschnitten (≥ 20 Zimmer) immer; je Abschnitt ab 10 Zimmern gab ein Drittel mehr Nebenräume
    const lodgingRoomsHere = div.reduce((t, d) => t + d.kinds.filter((k) => k !== 'Service').length, 0);
    const officeHere = !lodgingOnly || spec.servicePerRoom > 0 || (!!layout.cores.length && (lodgingRoomsHere >= 20 || (input.blockIndex ?? 0) % 2 === 0));
    if (officeHere) assignService(div, segs, segs.map((g) => g.y1 - g.y0), spec);
    const door: number[] = [];
    const dark: boolean[] = [];
    segs.forEach((sg, i) => {
      // Richtung Zimmer → Flur (Grad im Objektsystem): Querrichtung des Strips zur Flurseite
      const n = sub(stripPoint(sg.st, sg.x0, 1), stripPoint(sg.st, sg.x0, 0));
      const ang = (Math.atan2(n.y * sg.side, n.x * sg.side) * 180) / Math.PI;
      const d = sg.realLen !== undefined ? { widths: [sg.realLen], kinds: ['Service' as ModuleKind] } : div[i]!;
      let x = sg.x0;
      d.widths.forEach((w, j) => {
        const kind = d.kinds[j]!;
        tiles.push([{ strip: sg.st, x0: x, x1: x + w, y0: sg.y0, y1: sg.y1 }]);
        kinds.push(kind);
        door.push(ang);
        dark.push(!!sg.dark);
        const s = off[strips.indexOf(sg.st)]! + x + w / 2;
        if (!coreIv.length) {
          route.push(-1);
          stich.push(-1);
        } else {
          const dd = coreIv.map(([c0, c1]) => (s < c0 ? c0 - s : s > c1 ? s - c1 : 0));
          const r = Math.min(...dd);
          // generischer Hotel-/Wohnheimabschnitt (17.12.2026): an einer Fuge (kein Giebel) läuft der Flur in den Nachbarabschnitt weiter,
          // dessen Kern höchstens 32,5 m hinter der Fuge liegt (synthCores) – kein Stichflur
          const joinLo = lodgingOnly && !input.startGable, joinHi = lodgingOnly && !input.endGable;
          const both = (joinLo || coreIv.some(([, c1]) => c1 <= s + 1e-3)) && (joinHi || coreIv.some(([c0]) => c0 >= s - 1e-3));
          route.push(r);
          stich.push(both ? 0 : r);
        }
        x += w;
      });
    });
    const plan = tiles.length
      ? { tiles, apt: shrinkTiles(tiles, cfg.unitSeparatingWallThickness, layout.cores, cfg.shaftWallThickness), kinds, route, stich, walls: unitWallEdges(tiles), door, corr, dark }
      : null;
    lodgingPlans.set(spec.use, plan);
    return plan;
  };

  // Büro (Dok. 121 N2): Zonenplan je Strip (Arbeitszonen an der Fassade, Mittelzone, Flure) und Mieteinheiten ≤ 400 m² zwischen den
  // Kernen; Fläche je Zone = Zone ∩ geschrumpfte Mieteinheit (Trennwände der Einheiten und Kernwände abgezogen)
  type OfficePlan = { tiles: Piece[][]; apt: Piece[][]; kinds: OfficeZoneKind[]; unit: number[]; route: number[]; noCore: boolean[]; form: string[]; walls: ReturnType<typeof unitWallEdges> };
  const officePlans = new Map<string, OfficePlan | null>();
  const officePlan = (spec: OfficeSpec): OfficePlan | null => {
    if (officePlans.has(spec.use)) return officePlans.get(spec.use)!;
    const off: number[] = [];
    strips.reduce((s, st, i) => ((off[i] = s), s + st.len), 0);
    // Rettungsweg nur zu Treppen (Sanitärkerne der Blockrand-Ecken zählen nicht)
    const coreIv: (readonly [number, number])[] = layout.cores.filter((c) => !(c as { san?: boolean }).san).map((c) => [off[strips.indexOf(c.strip)]! + c.x0, off[strips.indexOf(c.strip)]! + c.x1] as const);
    // Ringhälfte mit Sanitärecken (Blockrand, Lichthof-Solitär): die Treppen der Nachbarhälfte stehen an deren Innenecken, je eine
    // Schenkellänge hinter den Fugen (wie officeSkeletonOf/chainCores) – über die Fuge erreichbar
    if (officeRingHalf === 'sanitary' && strips.length >= 2) {
      const total = off[strips.length - 1]! + strips[strips.length - 1]!.len;
      coreIv.push([-strips[0]!.len, -strips[0]!.len], [total + strips[strips.length - 1]!.len, total + strips[strips.length - 1]!.len]);
    }
    const units: { st: Strip; x0: number; x1: number; form: string; zones: { y0: number; y1: number; kind: OfficeZoneKind }[] }[] = [];
    for (const st of strips) {
      const [i0, i1] = yIn(st);
      const oz = officeZonesFp(i0, i1, officeEinbund);
      // Einbund am Zentralkern: über 7,5 m tiefe Fassadenzone als Open Space (Zellen wären 9–10 m tief)
      const form = officeEinbund && i1 - i0 - 1.8 > 7.5 ? 'OS' : oz.form;
      const zones = oz.zones;
      const xa = st.startFace;
      const xb = st.len - st.endFace;
      // Mieteinheiten je Strip nach der Flächengrenze (≤ 400 m²); ob eine Einheit einen Treppenraum erreicht, prüft noCore
      const stops = [xa, xb];
      for (let k = 1; k < stops.length; k++) {
        let x = stops[k - 1]!;
        for (const w of officeUnits(stops[k]! - x, i1 - i0, spec)) {
          units.push({ st, x0: x, x1: x + w, form, zones });
          x += w;
        }
      }
    }
    if (!units.length) {
      officePlans.set(spec.use, null);
      return null;
    }
    // Einheit als Kacheln (ohne Kerne): für Trennwände und die geschrumpfte Fläche
    const minusCores = (st: Strip, x0: number, x1: number, y0: number, y1: number): Piece[] => {
      const hit = layout.cores.filter((c) => c.strip === st && c.y0 < y1 - 1e-3 && c.y1 > y0 + 1e-3 && c.x0 < x1 - 1e-3 && c.x1 > x0 + 1e-3);
      const cuts = hit.map((c) => [c.x0, c.x1] as const).sort((a, b) => a[0] - b[0]);
      const out: Piece[] = [];
      // neben einem Kern, der schmaler ist als die Zone (Mittelkern in einer breiten Mittelzone): die Streifen davor und dahinter
      // bleiben Fläche (vorher fiel die ganze Zonenbreite weg – weiße Leerflächen ohne Raum am Kern)
      for (const c of hit) {
        const a0 = Math.max(c.x0, x0), a1 = Math.min(c.x1, x1);
        if (c.y0 - y0 > 0.05) out.push({ strip: st, x0: a0, x1: a1, y0, y1: c.y0 });
        if (y1 - c.y1 > 0.05) out.push({ strip: st, x0: a0, x1: a1, y0: c.y1, y1 });
      }
      let x = x0;
      for (const [c0, c1] of [...cuts, [x1, x1] as const]) {
        if (Math.min(c0, x1) - x > 0.05) out.push({ strip: st, x0: x, x1: Math.min(c0, x1), y0, y1 });
        x = Math.max(x, c1);
        if (x >= x1) break;
      }
      return out;
    };
    const unitTiles = units.map((u) => u.zones.flatMap((z) => minusCores(u.st, u.x0, u.x1, z.y0, z.y1)));
    const shrunk = shrinkTiles(unitTiles, cfg.unitSeparatingWallThickness, layout.cores, cfg.shaftWallThickness);
    const inter = (p: Piece, q: Piece): Piece | null => {
      if (p.strip !== q.strip) return null;
      const x0 = Math.max(p.x0, q.x0), x1 = Math.min(p.x1, q.x1), y0 = Math.max(p.y0, q.y0), y1 = Math.min(p.y1, q.y1);
      return x1 - x0 > 1e-3 && y1 - y0 > 1e-3 ? { strip: p.strip, x0, x1, y0, y1 } : null;
    };
    const plan: OfficePlan = { tiles: [], apt: [], kinds: [], unit: [], route: [], noCore: [], form: [], walls: unitWallEdges(unitTiles) };
    units.forEach((u, ui) => {
      const s0 = off[strips.indexOf(u.st)]! + u.x0;
      const s1 = off[strips.indexOf(u.st)]! + u.x1;
      // Rettungsweg: vom entferntesten Ende der Einheit bis zum nächsten Treppenraum; ohne Kern im oder am Rand der Einheit: notwendiger Flur
      const distTo = (s: number) => (coreIv.length ? Math.min(...coreIv.map(([c0, c1]) => (s < c0 ? c0 - s : s > c1 ? s - c1 : 0))) : -1);
      const route = coreIv.length ? Math.max(distTo(s0), distTo(s1)) : -1;
      const noCore = !coreIv.some(([c0, c1]) => c1 >= s0 - 0.2 && c0 <= s1 + 0.2);
      // Open Space: Mittelzone an einer Giebelfassade (Punkthaus, Riegelkopf) ist belichtet – dort eine Tischreihe Arbeitszone (halbe Fassadenzonentiefe)
      // (Kombi behält am Kopf den Flurring um die Mittelzone)
      const si = strips.indexOf(u.st);
      const fz = u.zones[0] ? (u.zones[0].y1 - u.zones[0].y0) / 2 : 0; // eine Tischreihe am Giebel
      const ga = si === 0 && input.startGable ? u.st.startFace + fz : -Infinity;
      const gb = si === strips.length - 1 && input.endGable ? u.st.len - u.st.endFace - fz : Infinity;
      const parts = u.zones.flatMap((z) => {
        if (z.kind !== 'Middle' || u.form !== 'OS') return [{ ...z, x0: u.x0, x1: u.x1 }];
        const cuts = [u.x0, Math.min(Math.max(ga, u.x0), u.x1), Math.max(Math.min(gb, u.x1), u.x0), u.x1];
        return [
          { ...z, x0: cuts[0]!, x1: cuts[1]!, kind: 'Work' as OfficeZoneKind },
          { ...z, x0: cuts[1]!, x1: cuts[2]! },
          { ...z, x0: cuts[2]!, x1: cuts[3]!, kind: 'Work' as OfficeZoneKind },
        ].filter((q) => q.x1 - q.x0 > 0.05);
      });
      // Knoten eines Winkels (Skelettbau): Gänge und Mittelzone des folgenden Arms laufen durch die Arbeitszone auf der Drehseite
      const knotted = parts.flatMap((z) => {
        if (z.kind !== 'Work') return [z];
        const lanes = officeKnotLanes(strips, u.st, z.y0, z.y1, yIn, officeEinbund);
        if (!lanes?.length) return [z];
        const out: typeof parts = [];
        let x = z.x0;
        for (const l of [...lanes].sort((p, q) => p.x0 - q.x0)) {
          const l0 = Math.max(l.x0, z.x0), l1 = Math.min(l.x1, z.x1);
          if (l1 - l0 < 0.05) continue;
          if (l0 - x > 0.05) out.push({ ...z, x0: x, x1: l0 });
          out.push({ ...z, x0: l0, x1: l1, kind: l.kind });
          x = l1;
        }
        if (z.x1 - x > 0.05) out.push({ ...z, x0: x, x1: z.x1 });
        return out;
      });
      // Zentralkern: Flur bis zur Fassade (Nutzer 15.12.2026: „Flurring nicht schließen, da sonst die Eckeinheiten nicht erreichbar sind“)
      const zoned = knotted;
      for (const z of zoned)
        for (const t of minusCores(u.st, z.x0, z.x1, z.y0, z.y1)) {
          plan.tiles.push([t]);
          plan.apt.push((shrunk[ui] ?? []).map((q) => inter(t, q)).filter((q): q is Piece => !!q));
          plan.kinds.push(z.kind);
          plan.unit.push(ui);
          plan.route.push(route);
          plan.noCore.push(noCore);
          plan.form.push(u.form);
        }
    });
    officePlans.set(spec.use, plan);
    return plan;
  };

  for (let f = 0; f < floors; f++) {
    const z0 = zOff + (f === 0 ? 0 : input.firstFloorHeight + (f - 1) * input.floorHeight);
    const z1 = z0 + (f === 0 ? input.firstFloorHeight : input.floorHeight);
    const fn = input.floorFunctionIds[f] ?? (f === 0 ? 'commercial' : 'apartments');
    // Nutzungen ohne Wohnungen (Dok. 121): Geschoss als eine Fläche wie Gewerbe
    const lspec0 = lodgingSpec(fn);
    // Zimmerachse aus dem Raumprogramm; das BF-Zimmer bleibt mindestens 0,8 m breiter (Bewegungsfläche 1,50 m neben dem Bett)
    const lspec = lspec0 && (input.lodgingAxis || input.lodgingBfAxis)
      ? { ...lspec0, axis: input.lodgingAxis ?? lspec0.axis, bfAxis: Math.max(input.lodgingBfAxis ?? lspec0.bfAxis, (input.lodgingAxis ?? lspec0.axis) + 0.8) }
      : lspec0;
    const lobby = !!lspec && f === 0 && lspec.lobby && !input.lodgingNoLobby;
    const lplan = lspec && !lobby && (!generic || layout.cores.length > 0 || ringLink) ? lodgingPlan(lspec) : null;
    const ospec = officeSpec(fn);
    const oplan = ospec && (!generic || layout.cores.length > 0 || ringLink) ? officePlan(ospec) : null;
    const commercial = !hasDwellings(fn) && !lplan && !oplan;
    let pieces: Piece[][];
    let types: (UnitType | 'Commercial' | ModuleKind | 'Lobby' | OfficeZoneKind | null)[];
    let wallsHere: ReturnType<typeof unitWallEdges> = [];
    // dispPieces: ungeschrumpfte Kacheln für die Flächen-Darstellung (Mittellinien-Modell); pieces bleibt geschrumpft
    // für die Kennzahlen. Index je Einheit deckt sich mit pieces.
    let dispPieces: Piece[][];
    if (oplan) {
      pieces = oplan.apt;
      types = oplan.kinds;
      dispPieces = oplan.tiles;
      wallsHere = oplan.walls;
    } else if (lplan) {
      pieces = lplan.apt;
      types = lplan.kinds;
      dispPieces = lplan.tiles;
      wallsHere = lplan.walls;
    } else if (commercial) {
      pieces = [allTiles.map((p) => ({ ...p }))];
      types = [lobby ? 'Lobby' : 'Commercial'];
      dispPieces = pieces;
    } else if (generic) {
      pieces = [allTiles.map((p) => ({ ...p }))];
      types = [null];
      dispPieces = pieces;
    } else {
      const cov = coveredPlan(f);
      pieces = cov ? cov.apt : aptTiles;
      types = cov ? cov.types : unitTypes;
      dispPieces = cov ? cov.apt : layout.tiles;
      wallsHere = cov ? cov.walls : wallEdges;
    }
    {
      // unit separating walls: up the facade, across the floor top, down the facade where they meet one
      for (const e of wallsHere) {
        const st = e.strip;
        const si = strips.indexOf(st);
        const outer = (x: number, y: number): V | null => {
          if (Math.abs(y - yIn(st)[0]) < 1e-3) return stripPoint(st, x, -st.w / 2);
          if (Math.abs(y - yIn(st)[1]) < 1e-3) return stripPoint(st, x, st.w / 2);
          if (Math.abs(x - st.startFace) < 1e-3 && si === 0 && input.startGable) return stripPoint(st, 0, y);
          if (Math.abs(x - (st.len - st.endFace)) < 1e-3 && (si < strips.length - 1 || input.endGable)) return stripPoint(st, st.len, y);
          return null;
        };
        // Die Trennwand-Enden liegen bereits an den Wohnungskanten – und die Treppenhaus-Kontur wird auf dieselbe
        // äußere Schachtwand-Kante gezogen (siehe coreVisRect). Deshalb treffen Wand und Kernkontur sich von selbst,
        // ohne eigenen Kern-Verbinder (der sonst eine Nut vor dem Kern erzeugte, Nutzer 11.11.2026).
        const A = outer(e.ax, e.ay);
        const B = outer(e.bx, e.by);
        const a = A ?? stripPoint(st, e.ax, e.ay);
        const b = B ?? stripPoint(st, e.bx, e.by);
        const pl: number[] = [];
        if (A) pl.push(a.x, a.y, z0);
        pl.push(a.x, a.y, z1, b.x, b.y, z1);
        if (B) pl.push(b.x, b.y, z0);
        unitWallLines.push(pl.map((v) => round(v)));
      }
    }
    let floorNia = 0;
    const niaMesh: Mesh = { positions: [], indices: [] };
    pieces.forEach((ps, ui) => {
      const a = ps.reduce((s, p) => s + area(p), 0);
      floorNia += a;
      for (const p of ps) pushBox(niaMesh, p.strip, p.x0, p.x1, p.y0, p.y1, z0, z0 + 0.05);
      const type = types[ui];
      if (type === null) return;
      const mesh: Mesh = { positions: [], indices: [] };
      for (const p of (dispPieces[ui] ?? ps)) { const q = facadeExtend(p); pushBox(mesh, q.strip, q.x0, q.x1, q.y0, q.y1, z0, z1 - 0.3); }
      if (type === 'Commercial') {
        floorMeshes.push({
          properties: props({ ...base, type: 'commercial', netInternalArea: a, grossInternalArea: a, floorIndex: f, unitIndex: ui, unitTypeName: 'Commercial' }),
          mesh,
        });
      } else if (type === 'Work' || type === 'Middle' || type === 'Corridor') {
        if (!oplan) return;
        const r = oplan.route[ui]!;
        const form = oplan.form[ui]! as keyof typeof OFFICE_M2_PER_WORKPLACE;
        floorMeshes.push({
          properties: props({
            ...base,
            type: 'room',
            netInternalArea: a,
            grossInternalArea: a,
            floorIndex: f,
            unitIndex: oplan.unit[ui]!,
            unitTypeName: type,
            useId: fn,
            officeForm: form,
            // Flügelrichtung: Strip des größten Stücks (Ausbau je Flügel, Dok. 121 Blockrand)
            officeAxis: ((): number => { const big = (dispPieces[ui]?.length ? dispPieces[ui]! : ps).reduce((m, p) => (area(p) > area(m) ? p : m), (dispPieces[ui]?.length ? dispPieces[ui]! : ps)[0]!); if (!big) return 0; return (((Math.atan2(big.strip.dir.y, big.strip.dir.x) * 180) / Math.PI) % 180 + 180) % 180; })(),
            ...(type === 'Work' && ospec?.workplaces ? { workplaces: a / OFFICE_M2_PER_WORKPLACE[form] } : {}),
            ...(r >= 0 ? { escapeRoute: r } : {}),
            ...(oplan.noCore[ui] ? { noCore: true } : {}),
          }),
          mesh,
        });
      } else if (type === 'Lobby' || type === 'Room' || type === 'Room-BF' || type === 'Service') {
        const r = lplan?.route[ui];
        const s = lplan?.stich[ui];
        floorMeshes.push({
          properties: props({
            ...base,
            type: 'room',
            netInternalArea: a,
            grossInternalArea: a,
            floorIndex: f,
            unitIndex: ui,
            unitTypeName: type,
            useId: fn,
            ...(r !== undefined && r >= 0 && type !== 'Service' ? { escapeRoute: r, deadEnd: s ?? 0 } : {}),
            ...(lplan && type !== 'Lobby' ? { corridorDir: lplan.door[ui]! } : {}),
            // ohne Fenster: Außenkante liegt am angrenzenden Flügel (verdeckte Strecke am Querflur)
            ...(lplan?.dark[ui] ? { dark: true } : {}),
          }),
          mesh,
        });
      } else {
        aptNia += a;
        units.push({ type, area: a, floor: f });
        floorMeshes.push({
          properties: props({ ...base, type: 'apartment', netInternalArea: a, grossInternalArea: a, floorIndex: f, unitIndex: ui, unitTypeName: type }),
          mesh,
        });
      }
    });
    // Laubengang: die Galerie als eigene Fläche je Wohngeschoss (keine Wohnung, nicht in der NIA), ohne die Podeste der Kerne
    if (galleryRects.length && !commercial && !lobby) {
      const gMesh: Mesh = { positions: [], indices: [] };
      let gArea = 0;
      for (const gr of galleryRects) {
        const g = facadeExtend(gr);
        const cuts = layout.cores.filter((c) => c.strip === gr.strip).map((c) => [c.x0, c.x1] as const).sort((a, b) => a[0] - b[0]);
        let gx = g.x0;
        for (const [c0, c1] of [...cuts, [g.x1, g.x1] as const]) {
          if (c0 > gx + EPS) {
            pushBox(gMesh, gr.strip, gx, Math.min(c0, g.x1), g.y0, g.y1, z0, z1 - 0.3);
            gArea += (Math.min(c0, g.x1) - gx) * (gr.y1 - gr.y0);
          }
          gx = Math.max(gx, c1);
        }
      }
      floorMeshes.push({ properties: props({ ...base, type: 'gallery', grossInternalArea: gArea, floorIndex: f }), mesh: gMesh });
    }
    // Beherbergung: Mittelflur als eigene Fläche (Verkehrsfläche, nicht in der NUF) – Zimmergrundrisse und Erschließung (lodgingRooms.ts)
    if (lplan?.corr.length) {
      const cMesh: Mesh = { positions: [], indices: [] };
      let cArea = 0;
      for (const c of lplan.corr) {
        pushBox(cMesh, c.strip, c.x0, c.x1, c.y0, c.y1, z0, z1 - 0.3);
        cArea += (c.x1 - c.x0) * (c.y1 - c.y0);
      }
      floorMeshes.push({ properties: props({ ...base, type: 'room', grossInternalArea: cArea, floorIndex: f, unitTypeName: 'Corridor', useId: fn }), mesh: cMesh });
    }
    niaTotal += floorNia;
    if (f < floors - 1) for (const st of strips) slabLines.push(stripOutline(st, z1));
    const gfaMesh: Mesh = { positions: [], indices: [] };
    const giaMesh: Mesh = { positions: [], indices: [] };
    for (const st of strips) {
      pushBox(gfaMesh, st, 0, st.len, -st.w / 2, st.w / 2, z0, z1);
      pushBox(giaMesh, st, st.startFace, st.len - st.endFace, yIn(st)[0], yIn(st)[1], z0, z1);
    }
    floorMeshes.push({ properties: props({ ...base, type: 'GFA', grossFloorArea: floorGFA, footprintArea: f === 0 ? floorGFA : 0, floorIndex: f }), mesh: gfaMesh });
    floorMeshes.push({ properties: props({ ...base, type: 'GIA', grossInternalArea: floorGIA, floorIndex: f }), mesh: giaMesh });
    floorMeshes.push({ properties: props({ ...base, type: 'NIA', netInternalArea: floorNia, floorIndex: f }), mesh: niaMesh });
  }

  // block volume
  const volMesh: Mesh = { positions: [], indices: [] };
  for (const st of strips) pushBox(volMesh, st, 0, st.len, -st.w / 2, st.w / 2, zOff, zOff + H);
  let clLen = 0;
  for (let i = 1; i < input.centerline.length; i++) clLen += dist(input.centerline[i - 1], input.centerline[i]);
  const facade = (2 * clLen + (input.startGable ? depths[0] : 0) + (input.endGable ? depths[depths.length - 1] : 0)) * H;
  meshDatas.push({
    properties: props({
      ...base,
      type: 'block-volume',
      grossFloorArea: floorGFA * floors,
      grossInternalArea: floorGIA * floors,
      netInternalArea: niaTotal,
      footprintArea: floorGFA,
      facadeArea: facade,
    }),
    mesh: volMesh,
  });
  // Treppenhaus-Sichtrechteck (Nutzer 11.11.2026, Mittellinien-Modell): Alles liegt auf dem Kachelraster. Der Kern wird
  // an jeder Seite bis an die angrenzende KACHELGRENZE gezogen (füllt z. B. den Flur vor dem Kern bis an die Rückwand
  // der Fassadenwohnungen); gibt es dort keine Kachel, zeigt die Seite auf eine Fassade und wird bis an deren Außenkante
  // geführt (onX*/onY* – diese Kante entfällt dann in der Kontur, keine Doppellinie). So treffen sich Trennwände und
  // Kernkontur von selbst und liegen in Flucht, weil beide auf derselben Kachelgrenze sitzen.
  const lodgingOnlyCores = (() => { const fns = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]); return fns.some((fn) => !!lodgingSpec(fn)) && fns.every((fn) => fn === 'commercial' || !!lodgingSpec(fn)); })();
  const coreVisRect = (c: (typeof layout.cores)[number]) => {
    const si = strips.indexOf(c.strip);
    const wo = cfg.outerWallThickness + 1e-3;
    // Skelettbau: Kerne genau im Konstruktionsraster (die Kacheln der generischen Teilung gelten für das Büro nicht)
    // Hotel/Wohnheim ebenso: die Wohnungskacheln gelten nicht (Kern neben den Flur gerückt, Nutzer 15.12.2026 – sonst zöge die Kachelkante
    // den Kern quer über den Flur)
    const here = officeSkeleton || lodgingOnlyCores ? [] : layout.tiles.flat().filter((t) => t.strip === c.strip);
    const ovX = (t: Piece) => Math.min(t.x1, c.x1) - Math.max(t.x0, c.x0) > 1e-3;
    const ovY = (t: Piece) => Math.min(t.y1, c.y1) - Math.max(t.y0, c.y0) > 1e-3;
    const front = here.filter((t) => t.y0 >= c.y1 - 1e-3 && ovX(t)).map((t) => t.y0);
    const back = here.filter((t) => t.y1 <= c.y0 + 1e-3 && ovX(t)).map((t) => t.y1);
    const left = here.filter((t) => t.x1 <= c.x0 + 1e-3 && ovY(t)).map((t) => t.x1);
    const right = here.filter((t) => t.x0 >= c.x1 - 1e-3 && ovY(t)).map((t) => t.x0);
    const gableStart = si === 0 && !!input.startGable;
    const gableEnd = si === strips.length - 1 && !!input.endGable;
    // extend to the nearest facing tile edge; with no tile there, to the facade (and flag that edge to omit it)
    const cw = c.strip.w;
    const onY1 = front.length === 0 && Math.abs(c.y1 - cw / 2) <= wo;
    const onY0 = back.length === 0 && Math.abs(c.y0 + cw / 2) <= wo;
    const onX0 = left.length === 0 && gableStart && Math.abs(c.x0) <= wo;
    const onX1 = right.length === 0 && gableEnd && Math.abs(c.x1 - c.strip.len) <= wo;
    return {
      x0: left.length ? Math.max(...left) : onX0 ? 0 : c.x0,
      x1: right.length ? Math.min(...right) : onX1 ? c.strip.len : c.x1,
      y0: back.length ? Math.max(...back) : onY0 ? -cw / 2 : c.y0,
      y1: front.length ? Math.min(...front) : onY1 ? cw / 2 : c.y1,
      onY0, onY1, onX0, onX1,
    };
  };
  if (floors > 0)
    for (const c of layout.cores) {
      const v = coreVisRect(c);
      const coreMesh: Mesh = { positions: [], indices: [] };
      pushBox(coreMesh, c.strip, v.x0, v.x1, v.y0, v.y1, zOff, zOff + H);
      const a = (c.x1 - c.x0) * (c.y1 - c.y0 + cfg.shaftWallThickness);
      // Sanitärkern (Blockrand-Ecke): Kern ohne Treppe, gekennzeichnet für die Belegung (officeCore.ts)
      meshDatas.push({ properties: props({ ...base, type: 'staircase', grossInternalArea: a * floors, footprintArea: a, ...((c as { san?: boolean }).san ? { unitTypeName: 'Sanitär' } : {}) }), mesh: coreMesh });
    }
  // Stützen des Skelettbaus (Büro, Dok. 121): ein Mesh je Abschnitt über alle Geschosse
  if (floors > 0 && columns.length) {
    const colMesh: Mesh = { positions: [], indices: [] };
    // Stütze als Quadrat um ihren Mittelpunkt (pushBox schert an schiefen Knoten – die Stütze wurde dort zum Balken)
    for (const c of columns) {
      const xc = (c.x0 + c.x1) / 2, yc = (c.y0 + c.y1) / 2, h = (c.x1 - c.x0) / 2;
      const m = stripPoint(c.strip, xc, yc);
      const e = sub(stripPoint(c.strip, xc + 1, 0), stripPoint(c.strip, xc, 0));
      const el = Math.hypot(e.x, e.y) || 1;
      const u = { x: e.x / el, y: e.y / el }, n = { x: -u.y, y: u.x };
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: m.x + (u.x * a! + n.x * b!) * h, y: m.y + (u.y * a! + n.y * b!) * h }));
      const b0 = colMesh.positions.length / 3;
      for (const z of [zOff, zOff + H]) for (const q of corners) colMesh.positions.push(round(q.x), round(q.y), round(z));
      const q4 = (a: number, b: number, cc: number, d: number) => colMesh.indices.push(b0 + a, b0 + b, b0 + cc, b0 + a, b0 + cc, b0 + d);
      q4(3, 2, 1, 0); q4(4, 5, 6, 7); q4(0, 1, 5, 4); q4(1, 2, 6, 5); q4(2, 3, 7, 6); q4(3, 0, 4, 7);
    }
    meshDatas.push({ properties: props({ ...base, type: 'column', grossInternalArea: 0, footprintArea: 0 }), mesh: colMesh });
  }
  meshDatas.push(...floorMeshes);

  // --- detail lines (lineDatas): slabs, outlines, block separations, unit and shaft walls
  const lineDatas: LineData[] = [];
  const line = (type: LineType, wallThickness: number, polylines: number[][], shared = false) => {
    if (polylines.length) lineDatas.push({ properties: { type, wallThickness, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared, polylines });
  };
  if (floors > 0) {
    line('floor-slab', 0, slabLines);
    line('block-outline', 0, strips.flatMap((st) => [stripOutline(st, zOff), stripOutline(st, zOff + H)]));
    // vertical edges at the block ends (start of the first strip, end of the last strip)
    const first = strips[0];
    const last = strips[strips.length - 1];
    const verticals: number[][] = [];
    if (first)
      for (const y of [-first.w / 2, first.w / 2]) {
        const p = stripPoint(first, 0, y);
        verticals.push([p.x, p.y, zOff, p.x, p.y, zOff + H].map((v) => round(v)));
      }
    if (last)
      for (const y of [-last.w / 2, last.w / 2]) {
        const p = stripPoint(last, last.len, y);
        verticals.push([p.x, p.y, zOff, p.x, p.y, zOff + H].map((v) => round(v)));
      }
    line('block-separating-wall', cfg.coreSeparatingWallThickness, verticals);
    line('unit-separating-wall', cfg.unitSeparatingWallThickness, unitWallLines);
    // Treppenhaus-Kontur: das Sichtrechteck wird als GESCHLOSSENES Rechteck gezeichnet – das Treppenhaus behält seine
    // Wände (Nutzer 11.11.2026: „wieder mit Wänden wie vorher"). Weil der Kern bis an die Fassade gezogen ist, fällt
    // eine Kante an der Fassade mit der Außenlinie zusammen (eine Linie, keine Doppellinie 0,5 m davor wie früher).
    const shaftLines: number[][] = [];
    for (const k of layout.cores) {
      const v = coreVisRect(k);
      const corners: [number, number][] = [[v.x0, v.y0], [v.x1, v.y0], [v.x1, v.y1], [v.x0, v.y1]];
      const ring = [...corners, corners[0]].map(([x, y]) => stripPoint(k.strip, x, y));
      shaftLines.push(ring.flatMap((pt) => [round(pt.x), round(pt.y), round(zOff + H)]));
    }
    line('shaft-wall', cfg.shaftWallThickness, shaftLines);
  }

  // Geknickter Büroflügel (Nutzer 17.12.2026): Struktur aus der Kontur statt Strips mit Knotenflicken – Zonen zwischen Fluchtlinien
  // (Fassade um die Tiefe der äußeren Zone eingerückt), Gehrung auf der Winkelhalbierenden, Kerne nach dem Rettungsweg (officeStructure.ts)
  if (
    floors > 0 && officeSkeleton && generic && !officeEinbund && !officeRingHalf && !ringLink && !hochhaus && !hasMitre(input.mitre) &&
    input.centerline.length >= 3 && strips.length === input.centerline.length - 1 && depths.every((d) => Math.abs(d - depths[0]!) < 1e-6)
  ) {
    const [si0, si1] = yIn(strips[0]!);
    // geknickter Abschnitt: Büro behält die Flurbänder (Eckkern neben der Ecke, durchlaufender Flur), Ausbau als Open Space
    const oz = officeZones(si0, si1, 0, OFFICE_OPEN_TRADE, OFFICE_OPEN_FORCE);
    const ospec0 = Array.from({ length: floors }, (_, f) => officeSpec(input.floorFunctionIds[f])).find((s) => !!s)!;
    const S = officeStructure({
      centerline: input.centerline,
      width: w,
      outerWall: t,
      bands: oz.zones.map((z, j, a) => ({ y0: j === 0 ? -w / 2 : z.y0, y1: j === a.length - 1 ? w / 2 : z.y1, kind: z.kind })),
      startGable: input.startGable,
      endGable: input.endGable,
      bay: OFFICE_BAY,
      column: OFFICE_COLUMN,
      reach: OFFICE_CORE_REACH,
      units: (l, d) => officeUnits(l, d, ospec0),
      midCoreMin: 3 * OFFICE_AXIS,
      midCoreDepth: Math.max(CORE_THROUGH_MIN, 4 * OFFICE_AXIS),
      kiteMin: 0.5,
      // Flur an großen Knicks durchlaufend bis zur Fassade (Nutzer 17.12.2026), keine Wand auf der Winkelhalbierenden
      throughMinDeg: 60,
      // Treppenkern in der dunklen Innenecke ab 45° (Nutzer 17.12.2026), Fassade frei für Räume mit Tageslicht
      cornerCoreMinDeg: 45,
    });
    // spitzer Knick (Spitze < 90°, Nutzer 17.12.2026 nach Dudler): Open Space statt Zellen – sonst bleibt in der Mitte viel Fläche ohne
    // Tageslicht; der Ausbau je Mieteinheit (officeFitOut) kann es überschreiben
    const acuteKnick = input.centerline.slice(1, -1).some((p, i) => {
      const a = input.centerline[i]!, c2 = input.centerline[i + 2]!;
      const d1 = { x: p.x - a.x, y: p.y - a.y }, d2 = { x: c2.x - p.x, y: c2.y - p.y };
      const turn = Math.abs(Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.x * d2.x + d1.y * d2.y));
      return turn > (90.5 * Math.PI) / 180;
    });
    if (S?.cores.length) restructureOffice(S, acuteKnick || OFFICE_OPEN ? 'OS' : oz.form, meshDatas, lineDatas, { base, floors, zOff, H, input, cfg });
  }
  // Geknickter Hotel-/Wohnheimflügel (Nutzer 17.12.2026): dieselbe Struktur – Flur auf Gehrung, Zimmer je Schenkel, Kerne als Bucht
  {
    const fnsH = Array.from({ length: floors }, (_, f) => input.floorFunctionIds[f]);
    const fnL = fnsH.find((fn) => !!lodgingSpec(fn));
    const spec0 = fnL ? lodgingSpec(fnL) : null;
    if (
      spec0 && floors > 0 && generic && fnsH.every((fn) => fn === 'commercial' || !!lodgingSpec(fn)) && !lodgingCentral && !lodgingLink && !ringLink && !hochhaus &&
      !hasMitre(input.mitre) && !galleryRects.length && !mgCorridor && layout.cores.length > 0 &&
      input.centerline.length >= 3 && strips.length === input.centerline.length - 1 && depths.every((d) => Math.abs(d - depths[0]!) < 1e-6)
    ) {
      const spec = input.lodgingAxis || input.lodgingBfAxis
        ? { ...spec0, axis: input.lodgingAxis ?? spec0.axis, bfAxis: Math.max(input.lodgingBfAxis ?? spec0.bfAxis, (input.lodgingAxis ?? spec0.axis) + 0.8) }
        : spec0;
      const cw = spec.corridor;
      const depB = w / 2 - t - cw / 2;
      if (depB >= spec.minDepth) {
        const S = officeStructure({
          centerline: input.centerline,
          width: w,
          outerWall: t,
          bands: [{ y0: -w / 2, y1: -cw / 2, kind: 'Work' }, { y0: -cw / 2, y1: cw / 2, kind: 'Corridor' }, { y0: cw / 2, y1: w / 2, kind: 'Work' }],
          startGable: input.startGable,
          endGable: input.endGable,
          // Kern 5,40 × 8,10 m bzw. über die ganze Bandtiefe mit derselben Fläche
          bay: Math.min(8.1, Math.max(5.4, (5.4 * 8.1) / depB)),
          column: 0,
          // Stichflur ≤ 15 m bis zur Kernkante; zwischen zwei Kernen ≤ 56 m (Mitte–Mitte: 35 m Rettungsweg ab jeder Stelle, davon rund 7 m im Zimmer)
          reach: 17.5,
          reachBetween: 56,
          units: (l) => [l],
          midCoreMin: Infinity,
          midCoreDepth: 0,
          kiteMin: 1,
          throughMinDeg: 60,
          cornerCoreMinDeg: 45,
        });
        if (S?.cores.length) restructureLodging(S, spec, meshDatas, lineDatas, { base, floors, zOff, H, input, cfg, w, t });
      }
    }
  }

  return {
    meshDatas,
    lineDatas,
    floorGFA,
    gfa: floorGFA * floors,
    gia: floorGIA * floors,
    nia: niaTotal,
    apartmentNia: aptNia,
    units,
    height: H,
    layout,
    cornerViolations: corner?.violations ?? knotMiss,
    ...(skewL4 ? { skewL4 } : {}),
    ...(corner?.sig ? { cornerSig: corner.sig } : {}),
    ...(corner?.noiseTypesChanged ? { noiseTypesChanged: true } : {}),
    ...(corner?.noiseBlind ? { noiseBlind: corner.noiseBlind } : {}),
    ...(teilung ? { teilung } : {}),
  };
}

/** Vieleck → Vierecke (Fächer ab der ersten Ecke; Dreiecke mit verdoppelter Kantenmitte): konvexe Vielecke ohne Überlappung */
function fanQuads(q: readonly V[]): V[][] {
  if (q.length === 4) return [[...q]];
  const tri = (a: V, b: V, c: V): V[] => [a, b, { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }, c];
  if (q.length === 3) return [tri(q[0]!, q[1]!, q[2]!)];
  const out: V[][] = [];
  let k = 1;
  while (k + 2 < q.length) { out.push([q[0]!, q[k]!, q[k + 1]!, q[k + 2]!]); k += 2; }
  if (k + 1 < q.length) out.push(tri(q[0]!, q[k]!, q[k + 1]!));
  return out;
}
