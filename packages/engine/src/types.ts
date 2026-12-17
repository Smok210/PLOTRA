/**
 * Public types of @plotra/engine.
 * All coordinates are local metres ({x,y}) relative to Evaluation.referencePoint.
 */
import type { Teilung } from './floorplan.js';
import type { SideNoiseMap } from './noiseDivision.js';
import type { SunSides } from './sunDivision.js';
import type { NoiseAlternative } from './noiseAlternative.js';

export interface Point2 {
  x: number;
  y: number;
}

export interface Point3 extends Point2 {
  z: number;
}

export interface Transformation2D {
  position: Point2;
  /** Rotation in degrees, counter-clockwise (assumption, see README). */
  rotation: number;
}

export interface Transformation3D {
  position: Point2 & { z?: number };
  rotation: number;
}

export interface PolygonFootprint {
  type: 'polygon';
  polygon: Point2[];
}

export type Alignment = 'left' | 'center' | 'right';

export interface PolylineFootprint {
  type: 'polyline';
  points: Point2[];
  /** Gebäudetiefe (m); bei Tiefe je Schenkel die Standardtiefe für Seiten ohne eigenen Wert */
  width: number;
  alignment: Alignment;
  /**
   * Tiefe je Seite (Segment i von points[i] nach points[i+1]; Nutzer 14.11.2026, z. B. Blockrand mit 12 m tiefem Nord- und 14 m
   * tiefem Südschenkel). Fehlt das Feld oder ein Eintrag, gilt `width`. Bei alignment left/right bleibt die Bezugslinie die Fassade,
   * die Tiefe wächst nach innen.
   */
  widths?: number[];
  /** Erschließung je Seite: true = Laubengang (Tiefe 9,5–12 m), false = Spänner, null/fehlend = automatisch nach Tiefe */
  laubengang?: (boolean | null)[];
  /** Mittelgang je Seite (Dok. 63): true = Mittelgang gewählt (nur gerade Gebäude, 15–18,5 m Tiefe); fehlt/null = nicht */
  mittelgang?: (boolean | null)[];
  /**
   * Eckkern mit Laubengängen (Nutzer 29.11.2026): ein Winkel aus zwei Schenkeln wird EIN Eckabschnitt mit dem Kern in der Innenecke und
   * Galerien an beiden Innenseiten (Familien LGE*_corner). Nur bei Laubengang-Tiefe (9,5–12 m) und Schenkeln bis 33 m; sonst wie ohne.
   */
  eckkern?: boolean;
  /**
   * Fugen an den Enden (Dok. 69): das Ende stößt an ein anderes Teil eines Verbunds – kein Giebel; Wert = Gehrungswinkel (Grad,
   * 0 = rechtwinklig, Vorzeichen wie mitre.ts)
   */
  joints?: { start?: number; end?: number };
  /**
   * Schräger Giebel (Nutzer 11.12.2026: Trapez, Parallelogramm, Keil): das freie Ende verläuft schräg – Giebel mit Fenstern wie sonst,
   * der Abschnitt wird rechtwinklig geplant und am Ende geschert (Gehrungswinkel in Grad wie `joints`, mitre.ts)
   */
  gableMitre?: { start?: number; end?: number };
  /** gekappte Spitzen (Nutzer 17.12.2026): an Knickpunkt `at` die Außenecke rechtwinklig zur Winkelhalbierenden abgeschnitten, Schnittkante `len` m (cornerCut.ts) */
  cuts?: { at: number; len: number }[];
  /** verdeckte Fassadenstrecken (lokal, a–b auf der Fassade): dort stößt ein anderes Teil an – keine Fenster, keine Freisitze */
  covered?: { a: Point2; b: Point2 }[];
  /** Verbund (Dok. 69): bei der Zerlegung geglättete Fassadensprünge (Strecke a→b, Versatz d m; + = vor) – die Fassade zeigt sie wieder (relief.ts reliefFromRuns) */
  facadeRuns?: { a: Point2; b: Point2; d: number }[];
}

export type Footprint = PolygonFootprint | PolylineFootprint;

/**
 * Dachgeschoss (Planimetric-Idee, Dok. 85): den Dachraum eines geneigten Dachs als Geschoss nutzen (`attic`) – Fläche mit lichter
 * Höhe ≥ 1,5 m zählt als Dachgeschoss in den Kennzahlen (web `lib/scene/attic.ts`); `atticWin`: Gauben oder Dachflächenfenster
 * je Fensterachse der Fassade (Standard Gauben).
 */
export interface RoofAttic {
  attic?: boolean;
  atticWin?: 'dormer' | 'skylight' | 'none';
}

export type Roof =
  | { type: 'flat' }
  | (
    | { type: 'gable'; angle: number; rotated: boolean }
    | { type: 'truncatedGable'; angle: number; capHeight: number; rotated: boolean }
    | { type: 'monopitch'; angle: number; flipped: boolean }
    /** Dachformen-Übersicht (Nutzer 27.11.2026): Walm, Krüppelwalm, Zelt, Fußwalm, Nur-, Mansard(walm)-, Tonnen-, Schmetterlings-,
     *  versetztes Pult-, Shed- und Paralleldach; `flipped` kehrt Pult-/Shedrichtung um */
    | { type: 'hip' | 'halfHip' | 'pyramid' | 'footHip' | 'aframe' | 'mansard' | 'mansardHip' | 'barrel' | 'butterfly' | 'splitMonopitch' | 'sawtooth' | 'parallel'; angle: number; flipped?: boolean }
  ) & RoofAttic;

export interface Block {
  centerline: Point2[];
  /** Tiefe je Segment der Mittellinie (Tiefe je Schenkel); nur gesetzt, wenn sie von footprint.width abweicht */
  widths?: number[];
  typologyId: string;
  variantId: string;
  numberOfFloors: number;
  floorsBelowLevelZero: number;
  firstFloorHeight: number;
  floorHeight: number;
  isFlipped: boolean | null;
  isMirrored: boolean | null;
  zOffset: number;
  floorFunctionIds: string[];
  roof?: Roof;
  /** Gelenk an einem flachen Knick (Dok. 68 §5.2): halber Knickwinkel am Anfang/Ende (Grad), Übergangsfeld mitre.ts */
  mitre?: { start?: number; end?: number };
  /** Vor-/Rücksprünge der plastischen Fassade (Dok. 68 §5.4, relief.ts): Seite, Spanne längs der Mittellinie, Versatz */
  relief?: { side: 1 | -1; u0: number; u1: number; d: number }[];
  /**
   * Sides of the block covered by an abutting building part up to that many storeys (point tower next to a
   * lower wing) – those storeys get a plan whose units all keep a free facade. Sides in strip terms: x0 = start, x1 =
   * end of the centreline, y0 = right, y1 = left of it.
   */
  coveredSides?: { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[];
  /** verankerte Teilung des Blocks (Konzept Schritt 2a): Kerne + Felder + Typ je Feld, gebäude-lokale Meter */
  teilung?: Teilung;
  /** Wohnungs- und Kernvolumen aus diesem Grundriss übernommen (adoptFloorplan); fehlt = aus der Teilung */
  floorplanKey?: string;
  /** Wohnungen des Staffelgeschosses aus diesem Grundriss übernommen (Dok. 118, adoptFloorplan mit `floors`) */
  staffelPlanKey?: string;
  /**
   * Lärmwerte je Seite (eigene Korrektur der App, Panel „Umwelt“; Vorrang vor den Werten des Umweltdienstes). Die Teilung liest sie
   * (Regel UMW-L12, noiseDivision.ts); die Engine übernimmt sie beim Neuberechnen auf die Blöcke an gleicher Lage.
   */
  sideNoise?: SideNoiseMap;
  /**
   * Mögliche Sonnenstunden am 21. März je Seite (Regel BES-T1, sunDivision.ts): von „Besonnung verbessern“ gegen Szenario und Umgebung
   * gerechnet. Die Teilung meidet damit Wohnungen nur an der dunklen Seite; bleibt beim Neuberechnen am Block gleicher Lage.
   */
  sunSides?: SunSides;
}

/** 'gallery': Laubengang je Wohngeschoss (Erschließungsfläche, keine Wohnung); 'room': Fläche eines Nicht-Wohngeschosses mit Plan
 *  (Dok. 121): Beherbergung N1 (unitTypeName 'Room' | 'Room-BF' | 'Service' | 'Lobby'), Büro N2 ('Work' | 'Middle' | 'Corridor') */
export type MeshType = 'block-volume' | 'staircase' | 'commercial' | 'apartment' | 'gallery' | 'room' | 'column' | 'GFA' | 'GIA' | 'NIA';

export interface MeshProperties {
  type: MeshType;
  /** Treppenhaus aus zwei Quadern (Eckkern, Nutzer 17.12.2026): erster Quader Treppenhaus, weitere Aufsatz (Schacht) */
  coreAnnex?: boolean;
  /** Gemeinschaftsraum in der spitzen Gebäudeecke (Nutzer 17.12.2026) */
  cornerCommon?: boolean;
  /** Nebenraum am Knick zwischen Eckkern und zweitem Schenkel (Fünfeck aus mehreren Quadern, ein Raum) */
  cornerKnot?: boolean;
  grossFloorArea: number;
  grossInternalArea: number;
  netInternalArea: number;
  /** Wohnung aus einem Grundriss: Grundfläche ihrer Freisitze (BGF Sonderfall) und davon Loggien im Umriss (adoptFloorplan) */
  openArea?: number;
  recessArea?: number;
  footprintArea: number;
  facadeArea: number;
  numberOfFloors: number;
  /** -1 for objects spanning all floors (block-volume, staircase). */
  floorIndex: number;
  /** -1 when not a unit. */
  unitIndex: number;
  /** "Studio" | "1-bed" | … | "Commercial"; null when not a unit. */
  unitTypeName: string | null;
  buildingId: string;
  blockIndex: number;
  /** Wohnung (bzw. Wohnungstrennwand) aus dem Grundriss eines Staffelgeschosses (Dok. 118, adoptFloorplan `floors`): gilt auch im
   *  veränderten Geschoss des Stapels */
  stackPlan?: boolean;
  /** Staffelgeschoss: Abschnitte ohne eigenen Kern, deren Staffelgeschoss dieser Grundriss mit abdeckt */
  stackCovers?: number[];
  /** Beherbergung (type 'room'): Nutzung des Geschosses */
  useId?: string;
  /** Beherbergung: Weg von der Zimmertür über den Flur bis zum nächsten Treppenraum (m) */
  escapeRoute?: number;
  /** Beherbergung: Länge des Stichflurs bis zur Zimmertür (m, 0 = Treppenräume in beiden Richtungen) */
  deadEnd?: number;
  /** Büro (type 'room', unitTypeName 'Work' | 'Middle' | 'Corridor', unitIndex = Mieteinheit): Arbeitsplätze dieser Arbeitszone */
  workplaces?: number;
  /** Büro: Büroform des Abschnitts ('2B' Zweibund, '3B' Kombi/Dreibund, 'OS' Open Space) */
  officeForm?: string;
  /** Büro: Richtung des Flügels (Grad, 0–180, Strip-Längsrichtung im Objektsystem) – für den Ausbau je Flügel */
  officeAxis?: number;
  /** Büro: Mieteinheit erreicht keinen Treppenraum direkt (notwendiger Flur nötig) */
  noCore?: boolean;
  /** Büro: Eckfeld eines geknickten Flügels (officeStructure.ts) – schief keine WC-Anlage */
  officeCorner?: boolean;
  /** Beherbergung (Zimmer, Etagenoffice): Richtung von der Zimmerfläche zum Flur bzw. Laubengang (Grad im Objektsystem) */
  corridorDir?: number;
  /** Hotel/Wohnheim: Nebenraum ohne Fenster – die Außenkante liegt am angrenzenden Flügel (Querflur, 15.12.2026) */
  dark?: boolean;
  /** Hotel/Wohnheim: Eckzimmer am Knick aus zwei Stücken (Zimmermodul + äußeres Eckfeld, officeStructure) – ein Zimmer */
  lodgingCorner?: boolean;
  /** Zimmer aus der Struktur (officeStructure/restructureLodging): schon geteilt, keine Gehrungs-Neuteilung */
  lodgingStruct?: boolean;
}

/** Uncompressed mesh. z is up, coordinates local to the building (relative to transformation.position). */
export interface Mesh {
  positions: number[];
  indices: number[];
}

export interface MeshData {
  properties: MeshProperties;
  mesh: Mesh;
}

export interface VolumeDetailing {
  type: 'volume';
  height: number;
  functionId: string;
  roof?: Roof;
}

export interface BasicDetailing {
  type: 'basic';
  floors: { height: number; functionId: string }[];
  niaToGfaRatio: number;
  roof?: Roof;
  /** Fächerteilung eines Vieleck-Punkthauses (Dok. 68 §5.3, fan.ts): Kern und Wohnungen je Regelgeschoss, lokale Koordinaten */
  fan?: import('./fan.js').FanDivision;
}

/** Detail line types: floor slabs, unit/shaft walls, block separations and outlines. */
export type LineType = 'floor-slab' | 'unit-separating-wall' | 'shaft-wall' | 'block-separating-wall' | 'block-outline';

/** `lineDatas` entry: polylines as flat [x, y, z, …] arrays in building-local coordinates. */
export interface LineData {
  properties: { type: LineType; wallThickness: number; buildingId: string; blockIndex: number; /** Staffelgeschoss (Dok. 118) */ stackPlan?: boolean };
  /** shown only while hovered/selected (lines on faces shared with a neighbouring block) */
  shared: boolean;
  polylines: number[][];
}

export interface DetailedDetailing {
  type: 'detailed';
  blocks: Block[];
  facadeAlignment: Alignment;
  meshDatas?: MeshData[];
  lineDatas?: LineData[];
}

export type Detailing = VolumeDetailing | BasicDetailing | DetailedDetailing;

export interface UnitDistributionEntry {
  name: string;
  percentage: number;
}

export interface TargetUnitDistribution {
  targetDistribution: UnitDistributionEntry[];
}

export interface ObjectBaseProperties {
  isLocked: boolean;
  isVisible: boolean;
  /** Geschossstapel (Dok. 68): Operationen für Geschosse mit eigenem Umriss, nur Gebäude (stack.ts) */
  stack?: import('./stack.js').StackOp[];
  /** Plastische Fassade (Dok. 68 §5.4): aus | leicht | stark, nur Gebäude (relief.ts) */
  plasticity?: import('./relief.js').Plasticity;
}

export interface Building {
  id: string;
  type: 'building';
  footprint: Footprint;
  detailing: Detailing;
  transformation: Transformation3D;
  targets?: { targetUnitDistribution?: TargetUnitDistribution };
  properties: ObjectBaseProperties;
}

/** google-clip: Fläche, in der das Google-3D-Mesh ausgeblendet wird (Bestand, der in den Umgebungsdaten fehlt) – keine Planung */
export type ZoneType = 'site-boundary' | 'statistics-zone' | 'generative-zone' | 'google-clip';

export interface ZoneProperties extends Partial<ObjectBaseProperties> {
  type: ZoneType;
  name: string;
  offset?: number;
}

export interface Zone {
  id: string;
  type: 'zone';
  footprint: PolygonFootprint;
  transformation: Transformation2D;
  properties: ZoneProperties;
}

export type ParkingType = 'ground-parking' | 'parking-house' | 'underground-parking' | 'elevated-courtyard-parking';

export interface ParkingProperties extends ObjectBaseProperties {
  type: ParkingType;
  name: string;
  areaPerParkingSpot: number;
  numberOfStoreys?: number;
  spotWidth?: number;
  spotDepth?: number;
  aisleWidth?: number;
  maxSpotsPerRow?: number;
  spotAngle?: number;
  typology?: 'perimeter' | 'double-rows' | 'single-row' | 'parallel';
  /** Required spots of the zone (units × parking ratio), carried by the zone's first generated parking */
  requiredSpots?: number;
  /** davon Richtwert der Nicht-Wohnnutzungen (Dok. 121), damit die Statistik nach Nutzungswechseln neu rechnen kann */
  usesSpots?: number;
  /** vom Nutzer gezeichnet (Parken-Werkzeug): bleibt beim Generieren stehen, Gebäude/Stellplätze/Bäume halten die Fläche frei */
  drawn?: boolean;
  /** Herleitung von requiredSpots nach Ortsrecht (Regel, Schritte, Minderung), wenn der Bedarf aus einer Regel stammt */
  demand?: import('./parkingDemand.js').ParkingDemand;
  /** Underground garage planned by the generator (object-relative coordinates) */
  garage?: { ramp: Point2[] | null; /** gebogene Rampe: Bogen von der Einfahrt bis zum geraden Stück `ramp` (garage.ts rampBent), gilt nur, solange er an `ramp` anschließt */ rampBend?: Point2[] | null; cores: Point2[][]; spotsPerLevel: number; maxLevels: number; limited: boolean; /** gewählte Aufstellung (garage.ts GARAGE_ARRANGEMENTS), leer = automatisch */ arrangement?: string | null; /** Land der Garagenverordnung, leer = M-GarVO */ land?: string | null; /** Aufstellung aus der Größenwahl, kommt sicher in die automatische Suche (nur Rechenzeit) */ hint?: string | null; /** vorgegebener Stellplatzwinkel, leer = automatisch je Abschnitt */ angle?: number | null; /** Maßstufe (garageRules.ts spotSpec): 'min' | 'standard' | 'comfort' | 'custom' (Breite/Tiefe/Gasse von Hand), leer = 'standard' */ sizeLevel?: 'min' | 'standard' | 'comfort' | 'custom' | null; /** Stützenraster (Dok. 116 Stufe D): 'short' Kurzspann, 'none' ohne Stützen, leer = 'short' (Nutzer 11.12.2026: „Es fehlt das Stützraster“) */ columns?: 'short' | 'none' | null };
}

export interface Parking {
  id: string;
  type: 'parking';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: ParkingProperties;
}

export interface Tree {
  id: string;
  type: 'tree';
  transformation: Transformation2D;
  properties: ObjectBaseProperties;
}

export interface Road {
  id: string;
  type: 'road';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: Partial<ObjectBaseProperties> & { roadType: 'street' | 'path'; name: string; /** vom Generator angelegt (Hof einer Halle, Dok. 121 N7): wird beim Neugenerieren der Zone ersetzt */ generated?: boolean };
}

export interface Park {
  id: string;
  type: 'park';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: Partial<ObjectBaseProperties> & { name: string };
}

export interface ImageOverlay {
  id: string;
  type: 'imageOverlay';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: Partial<ObjectBaseProperties> & { imageUrl: string; name: string; opacity?: number; stackIndex?: number };
}

export interface LinearNoise {
  id: string;
  type: 'linearNoise';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: Partial<ObjectBaseProperties> & {
    name: string;
    trafficVolume: number;
    speedLimit: number;
    hardGroundPercentage: number;
    dbaThreshold: number;
  };
}

export type PlotraObject = Building | Zone | Parking | Tree | Road | Park | ImageOverlay | LinearNoise;

export interface AreaSpan {
  name: string;
  areaSpan: { t0: number; t1: number };
}

export interface BlockPlanConfig {
  /** Hochhaus-Zentralkern K8 (Dok. 121): Büroring ohne eigene Kerne, einbündig zum Kern (BuildingProperties.centralCore) */
  centralCore?: boolean;
  outerWallThickness: number;
  coreSeparatingWallThickness: number;
  shaftWallThickness: number;
  unitSeparatingWallThickness: number;
  landingDepth: number;
  /**
   * Dok. 81 Phase G, Weg C: das Land kennt zwei notwendige Treppenräume statt eines Sicherheitstreppenraums bis 30 m (Nr. 4.2.3 Satz 2
   * SächsHHBauR / HHR Bayern; Generator law.hochhaus.twoStairwellsUpTo30m). Dann teilt die Engine Hochhaus-Mittelgänge bis 30 m in
   * lange Abschnitte (MG_BLOCK_HH_C) mit zwei Treppenräumen je Abschnitt (Teilung.hochhausRoute 'C'). Die App setzt es aus dem Land
   * des Projekts; ohne Angabe nicht.
   */
  hochhausWegC?: boolean;
  areaSpansStraight?: AreaSpan[];
  areaSpansCorner?: AreaSpan[];
  /**
   * Erschließungsvarianten des Büros (Nutzer 29.11.2026, typologies.ts KX-…): freigegebene Familien, die die Teilung neben den
   * eingebauten wählen kann. Fehlt = nur die eingebauten.
   */
  customFamilies?: string[];
  /** nur die Erschließungsvarianten des Büros, wo eine passt (Assistent: „mit dieser Erschließung generieren“) */
  onlyCustomFamilies?: boolean;
}

export interface ParkingConfig {
  standardParkingDepth: number;
  standardParkingWidth: number;
  standardDrivewayDepth: number;
  parkingSizeGround: number;
  parkingSizeUnderGround: number;
  parkingSizeParkingHouse: number;
  maxParkingRatio: number;
}

export interface GlobalInputs {
  blockPlanConfig: BlockPlanConfig;
  parkingConfig: ParkingConfig;
}

export type VolumePriority = 'targets' | 'targetsAndSkyViewFactor' | 'targetsAndDirectSun';
export type ParkingSolution = 'parkingGarage' | 'undergroundParking' | 'groundParking' | 'underCourtyardParking';
export type GroundFloorUse = 'commercial' | 'apartments' | 'street';
export type PointHouseVariant = 'pointHouse16m' | 'pointHouse17m' | 'pointHouse18m' | 'pointHouse24m';

export interface GenerateOnParcelInputs {
  /** Plastische Fassade der erzeugten Gebäude (Dok. 68 §5.4): aus | leicht | stark; fehlt = aus */
  plasticity?: import('./relief.js').Plasticity;
  /**
   * Nutzung im Erdgeschoss der erzeugten Gebäude (Nutzer 01.12.2026, „nicht alle Gebäude sollen Gewerbe im EG haben“):
   * 'commercial' überall Gewerbe, 'apartments' überall Wohnen, 'street' (fehlt = so) Gewerbe nur in Abschnitten an einer
   * Straßenkante der Zone, Wohnen im Hof; ohne bekannte Straßenkanten wie 'commercial'
   */
  groundFloorUse?: GroundFloorUse;
  /** Hauptnutzung des Szenarios (Dok. 121, uses.ts): ersetzt Wohnen in den Obergeschossen (und im EG, wenn dort Wohnen gälte) */
  use?: string;
  /**
   * Nutzungsmix der Zone (Dok. 125 Stufe 4): Nutzungen mit Anteil an der BGF (beliebige Einheit, normiert); ab zwei Nutzungen
   * bekommt jedes Haus eine Nutzung nach Mix und Straßenlage (useMix.ts). Hallen mischen sich nicht.
   */
  useMix?: { use: string; share: number }[];
  /**
   * Anordnung des Nutzungsprogramms (Dok. 132 §5): 'ensemble' = je Gebäude eine Nutzung, Häuser der Nicht-Wohnnutzungen vorgesetzt mit
   * eigener Tiefe; 'podium' = `podiumUse` im EG aller Häuser, oben `use`; 'mixed' (fehlt = so) = Vergabe je Abschnitt wie bisher
   */
  useLayout?: 'ensemble' | 'podium' | 'mixed';
  /** Nutzung des Sockels (EG) bei `useLayout: 'podium'` */
  podiumUse?: string;
  /** Hallen-Nutzungen (Dok. 121 N7, halls.ts): Leitgröße und Optionen des Hallen-Generators (Rechenzentrum, Logistik, Produktion, Fachmarkt) */
  hall?: import('./halls.js').HallInputs;
  /** BGF-Ziel (m²) statt GFZ (Dok. 121 N5, Volumenvorschlag aus dem Raumprogramm): mehrere Läufe mit nachgeregelter GFZ */
  targetGfa?: number;
  /** NUF-Ziel (m²) des Raumprogramms; hat Vorrang vor targetGfa (BGF folgt aus der NUF der erzeugten Gebäude) */
  targetNia?: number;
  volumePriority: VolumePriority;
  targetFloorAreaRatio: number;
  averageNumberOfFloorsMin: number;
  averageNumberOfFloorsMax: number;
  /** Mindestgeschosse beim NUF-/BGF-Ziel halten (Bürokörper aus dem Raumprogramm, Dok. 121 M3): kein Rückfall auf ein Geschoss */
  keepFloors?: boolean;
  /** Zimmerachse Hotel/Wohnheim aus dem Raumprogramm (m); wird als Gebäudeeigenschaft `lodgingAxis` gespeichert */
  lodgingAxis?: number;
  /** Büro aus dem Raumprogramm mit Zellen bzw. Kombibüros (zoning.ts organisation ≠ open): keine Open-Space-Zonen als Vorgabe */
  officeCells?: boolean;
  /** Achse der barrierefreien Zimmer aus dem Raumprogramm (m); Gebäudeeigenschaft `lodgingBfAxis` */
  lodgingBfAxis?: number;
  /** Zimmermix aus dem Raumprogramm (Anteil Paarzimmer 0–0,6); Gebäudeeigenschaft `lodgingMix` */
  lodgingMix?: number;
  maxHeight: number;
  targetParkingRatio: number;
  siteDivisionActive: boolean;
  streetWidth: number;
  typicalBlockSideLengthTop: number;
  typicalBlockSideLengthBot: number;
  parkingSolution: ParkingSolution[];
  firstFloorHeight: number;
  floorHeight: number;
  pointHouseBuildings: boolean;
  slabBuildings: boolean;
  lShapedBuildings: boolean;
  uShapedBuildings: boolean;
  oShapedBuildings: boolean;
  slabDepth: number;
  lDepth: number;
  uDepth: number;
  oDepth: number;
  pointHouseVariant: PointHouseVariant;
  targetUnitDistribution: TargetUnitDistribution;
  /** Roof of the generated buildings (default flat) */
  roof?: Roof;
  /** Abstandsflächen (MBO/SächsBO § 6) – enabled by default, see abstand.ts */
  /** intern: Straßenkanten der Zone (aus streetHalfWidths) – Zufahrt der Tiefgarage nur von dort */
  accessStreets?: { a: Point2; b: Point2; half: number }[];
  /** intern: gezeichnete Parkplätze in der Zone (Zonenkoordinaten) – werden freigehalten, nicht überbaut */
  reservedAreas?: Point2[][];
  setbackRules?: { enabled?: boolean; factor?: number; minDepth?: number; depthByGK?: { GK3: number; GK4: number; GK5: number }; exemptAngleDeg?: number; streets?: { a: Point2; b: Point2; half: number }[]; overlapSameBuilding?: boolean; boundaryBuilding?: boolean; /** Anbaukanten (Brandwände der Nachbarn auf der Grenze, Dok. 121 K1) – setzt der Generator selbst */ boundaryEdges?: { a: Point2; b: Point2 }[] };
  /** Take up the building lines (Fluchten) of the neighbours along the streets (default on) */
  alignToContext?: boolean;
  /** Stagger the section heights after the neighbouring buildings (default on) */
  contextHeights?: boolean;
  /**
   * Staffelgeschosse automatisch (Dok. 126, Vorgabe an): statt einem Abschnitt wegen der Abstandsflächen ein Geschoss zu nehmen,
   * springt sein oberstes Geschoss auf der betroffenen Seite zurück; beim Auffüllen zum BGF-Ziel darf ein zusätzliches Geschoss
   * als Staffel kommen. Die Staffel zählt als Geschoss (Höchstzahl gilt).
   */
  autoStaffel?: boolean;
  /** intern: Drehung des Zonenrahmens (Grad), für die Himmelsrichtung der Staffelseiten */
  frameRotation?: number;
  /**
   * „Überbauung“ (0 … 1, default 0.5): 0 = little footprint, taller; 1 = much footprint, lower.
   * Weights the layout scoring (footprint share vs. preference for few storeys).
   */
  coverage?: number;
  /**
   * „Höhenakzent“ (0 … 1, default 0): probability and strength of a high point – one section raised
   * towards the max. storeys at a corner / street / tall neighbour, the other sections lowered to keep the floor area.
   */
  heightAccent?: number;
  /**
   * Agent / explicit request: high point with exactly this many storeys (the other sections keep
   * their storeys – no floor-area compensation). Implies a high point.
   */
  accentFloors?: number;
  /** Compass direction of the high point within the zone (N, NE, E, SE, S, SW, W, NW); implies a high point */
  accentDirection?: 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';
  /**
   * Point the high point is aimed at (scenario coordinates, x = east, y = north), e.g. the corner of two streets resolved by the agent
   * (Nutzer 28.11.2026: „Hochpunkt Ecke Leipziger Str. / Eisenbahnstraße“). Wins over accentDirection: the section nearest to it takes
   * the high point; implies a high point.
   */
  accentPoint?: { x: number; y: number };
  /**
   * „Höhenverlauf“ (0 … 1, default 0 = off; Dok. 66 P4): the section storeys rise linearly across the zone in
   * `gradientDirection`, by up to strength · 3 storeys, neighbouring sections of a building at most 1 storey apart,
   * the target FAR kept by shifting the whole profile. Not set and variation > 0: a weak gradient on some clicks.
   */
  /** Durchgänge und Rücksprünge als Varianten (Dok. 66 P3, wie Spacios „Openness“); Standard an, wirkt nur mit Variation */
  openings?: boolean;
  /**
   * Bauform „Solitär“ (Dok. 69 Schritt 2): ein allseitig frei stehender Einzelbaukörper beliebiger Form je Zone – Vieleck bzw. Rundbau
   * (Fächerteilung um einen Mittelkern) oder freie Form aus zwei Riegeln in den Richtungen der Straßen und Nachbargebäude
   * (verschnitten als Kreuz/T, als L oder mit Knick). Gewählt hat er Vorrang; passt keiner, die übrigen Bauformen.
   */
  solitaireBuildings?: boolean;
  /**
   * Städtebauliche Variante (Dok. 121 E4): ab 1 ersetzt das n-te Ensemble der Kompositionssuche (Baufelder, Blockrand, Winkel,
   * Hof) die Anordnung der Zone; Geschosse, Grundrisse und Abstandsflächen wie sonst. 0/fehlend: bisherige Suche (Laufzeit gleich).
   */
  ensembleVariant?: number;
  /** Bestandsbäume schützen (DIN 18920: Kronentraufe + 1,50 m frei); Standard an, wirkt mit GenerateOnParcelRequest.contextTrees */
  protectTrees?: boolean;
  heightGradient?: number;
  /**
   * Direction of the rise in world coordinates, degrees clockwise from north (0 = north is high, south low;
   * 90 = east high). Missing: random per click with variation, otherwise 0.
   */
  gradientDirection?: number;
  /** Shape of the high point – 'section' (raised section of the block, default) or 'point' (free-standing point house with inner core) */
  accentShape?: 'section' | 'point';
  /** Keep every section below the high-rise limit (SächsBO § 2 (4) Nr. 1: top floor level ≤ 22 m) */
  stayBelowHighRise?: boolean;
  /** Layout of generated parking (spot angle, width, depth, drive aisle; see parking.ts) */
  parkingLayout?: { spotAngle?: number; spotWidth?: number; spotDepth?: number; aisleWidth?: number; maxSpotsPerRow?: number | null };
  /** Max. number of underground garage levels (default 2) */
  maxUndergroundLevels?: number;
  /**
   * Plan parking from the demand (surface layout / underground garage with ramp and cores, see
   * garage.ts). Off = underground/courtyard parking sized by area, none for ground.
   */
  plannedParking?: boolean;
  /**
   * Stellplatzbedarf nach Ortsrecht (parkingDemand.ts): Regel aus parkingRules.ts über ihre Id, dazu Zone, gewählte Minderungen und
   * Anteil geförderter Wohnungen. Ohne Angabe (oder mit unbekannter Id) gilt Wohnungen × targetParkingRatio.
   */
  parkingDemand?: { ruleId: string; choices?: import('./parkingDemand.js').ParkingChoices };
  /** Bundesland des Standorts (ISO 3166-2 ohne „DE-“): die Garage wird gegen dessen Garagenverordnung geprüft (garageRules.ts) */
  garageLand?: string;
  /**
   * Laubengang (14.11.2026): gerade Abschnitte als Laubengang (Galerie an der Kernfassade, Wohnungen nebeneinander) bei
   * Gebäudetiefen von 9,5 bis 12 m. Ohne Angabe nur automatisch bei 9,5 bis unter 11 m (dort gibt es sonst keine Teilung);
   * false schaltet auch das ab.
   */
  laubengang?: boolean;
  /**
   * Mittelflur (Nutzer 27.11.2026): gerade Riegel mit Flur in der Tiefenmitte (Dok. 63, Tiefe 15–18,5 m); die Riegeltiefe rückt dafür in
   * dieses Band. Ecken, Höfe und andere Formen bleiben Spänner.
   */
  mittelgang?: boolean;
}

export interface V2 {
  x: number;
  y: number;
}

export interface GenerateOnParcelRequest {
  generativeZone: Zone;
  inputs: Partial<GenerateOnParcelInputs>;
  plotraObjects?: PlotraObject[];
  globalInputs?: Partial<GlobalInputs>;
  /** Random seed (default derived from the zone id). Only affects tie-breaks, ids and tree positions. */
  seed?: number;
  /** Score tolerance for per-click variants (0 = always the best layout; the app sends 0.12 with a new seed) */
  variation?: number;
  /** Existing neighbour buildings (scenario coordinates, wall height H) – their Abstandsflächen are kept free */
  contextBuildings?: { id: string; polygon: V2[]; height: number }[];
  /** Bestandsbäume (Szenariokoordinaten): Kronendurchmesser bzw. Höhe; Quelle 'fill' (geschätzter Füllwald) wird nicht geschützt */
  contextTrees?: { id?: string; position: V2; height?: number; crownDiameter?: number; source?: string }[];
  /** Tiefgarage nicht planen, sondern als Auftrag zurückgeben (ComputeResult.garageJobs → planDeferredGarage) – die App zeigt die Gebäude sofort */
  deferGarage?: boolean;
  /** Spur der Suche zurückgeben (ComputeResult.trace): alle geprüften Anordnungen, für die Vorschau in 3D (Nutzer 28.11.2026) */
  trace?: boolean;
  /** genau diese Anordnung (Form-Schlüssel aus der Spur, `GenTraceEntry.form`) wählen statt der besten – „Alternative übernehmen“ */
  pickForm?: string;
}

/** eine geprüfte Anordnung der Generator-Suche (Szenariokoordinaten) */
export interface GenTraceEntry {
  /** je Gebäude die Grundflächen-Vierecke, die Höhe (m) und die Geschosse (höchster Abschnitt) */
  buildings: { quads: V2[][]; height: number; floors: number }[];
  gfa: number;
  /** überbaute Fläche (m²) */
  footprint: number;
  /** Abschnitte, deren Abstandsflächen auch mit dem Mindestgeschoss noch verletzt sind (0 = eingehalten, −1 = nach der Bewertung aussortiert, nicht geprüft) */
  violations: number;
  /** Bewertung der Suche (kleiner = besser) */
  score: number;
  /** Form-Schlüssel (für `pickForm`) */
  form: string;
  /** Bauformen der Gebäude, z. B. ['U'] */
  shapes: string[];
  /** gewählt */
  chosen?: boolean;
  /** Rang unter den verschiedenen Formen der engeren Wahl (0 = beste) */
  rank?: number;
}

export interface GenTrace {
  zoneId?: string;
  zoneArea: number;
  /** Zahl der geprüften Anordnungen (die Liste ist auf eine Auswahl gekürzt) */
  tested: number;
  entries: GenTraceEntry[];
}

export interface ComputeMessage {
  message: string;
  [key: string]: unknown;
}

export interface ComputeResult {
  plotraObjects: PlotraObject[];
  messages: ComputeMessage[];
  success: boolean;
  /** bewertete Alternativen, die nicht übernommen wurden (Regel UMW-L12: Laubengang an der Lärmseite, noiseAlternative.ts) */
  alternatives?: NoiseAlternative[];
  /** mit `deferGarage`: Tiefgaragen, die noch zu planen sind (planDeferredGarage; reine Daten, generate.ts GarageJob) */
  garageJobs?: unknown[];
  /** mit `trace`: die geprüften Anordnungen der Suche je Zone */
  trace?: GenTrace[];
  /** mit `pickForm`: true, wenn genau diese Anordnung erzeugt wurde; false = es gab sie nicht, das Ergebnis ist die beste */
  picked?: boolean;
}

export interface BlockPlanGenerationParams {
  buildingId: string;
  blockIndex: number;
  isStartGable: boolean;
  isEndGable: boolean;
}

export type ChangedParameter =
  | 'floors'
  | 'unit_mix'
  | 'width'
  | 'reference_line'
  | 'orientation'
  | 'position'
  | 'height'
  | 'alignment'
  | 'efficiency'
  | 'detailing'
  | 'roof'
  | 'building_function';

export interface RegenerateBuildingOptions {
  targetUnitDistribution?: TargetUnitDistribution;
  /**
   * gezeichnete Länge behalten (Vorgabe): Eckschenkel an freien Enden werden nicht auf das Giebelfenster des Generators gekürzt.
   * false nur für Baukörper, die der Generator selbst anlegt (dort darf das Gebäude früher enden).
   */
  keepLength?: boolean;
  editedFootprint?: PolylineFootprint;
  /**
   * intern (Verbund aus einer Zerlegung): Sehnen, an denen dieses Teil an seine Nachbarn stößt. Fassungen, die den Umriss verlassen
   * (Hof als U, Winkel, Zeilenpaar), müssen dort gebaut bleiben – sonst steht das Teil frei neben dem Verbund (Nutzer 12.12.2026)
   */
  attach?: { a: { x: number; y: number }; b: { x: number; y: number } }[];
  /**
   * intern (Verbund): kein Punkthaus um einen Mittelkern für dieses Teil – der Kopf am Riegel wird als Hof-Flügel gerechnet, damit
   * Riegel und Kopf ein Gebäude bleiben können (Nutzer 12.12.2026: „der Baukörper wurde geteilt“)
   */
  noPointHouse?: boolean;
  /** intern: Trapez-Bürohaus – Ersatzrechteck wird schon gerechnet (officeTrapez.ts) */
  trapezRect?: boolean;
  /** intern: Hotel/Wohnheim – Zentralkern-Ring schon gegen den Hofring verglichen bzw. ausgeschlossen (generate.ts, 16.12.2026) */
  centralCoreChecked?: 'with' | 'without';
  changedParameter?: ChangedParameter;
  /**
   * Galerieseite je Seite des Umrisses für den Laubengang-Lauf (true = Hof, false = Straße, null = frei; Regel LG-1/LG-7). Nur beim
   * Neuzuschnitt (editedFootprint) und nur im Laubengang-Lauf mit Stoß-Ecken bzw. Laubengang-Eckabschnitten wirksam; lässt die Vorgabe
   * keine Belegung nach Regel LG-2 zu, schlägt die Neuberechnung fehl. Intern für die Lärmfassung (noiseAlternative.ts, UMW-L12).
   */
  galleryCourt?: (boolean | null)[];
}

export interface RegenerateBuildingRequest {
  projectId?: string;
  building: Building;
  blockPlanGenerationParamsList?: BlockPlanGenerationParams[];
  userProjectDefaults?: Partial<GlobalInputs>;
  options?: RegenerateBuildingOptions;
  seed?: number;
  /**
   * Lärmwerte des Umweltdienstes je Block und Seite (Server, Dok. 49; Blockindex des übergebenen Gebäudes). Die Teilung nutzt sie
   * unter den eigenen Angaben am Block (Block.sideNoise, Vorrang) für die Regel UMW-L12; sie werden nicht am Gebäude gespeichert.
   */
  environment?: { blocks: { blockIndex: number; sideNoise?: SideNoiseMap }[] };
  /** Laubengang-Alternative bei sehr hohem Lärm prüfen (Regel UMW-L12, noiseAlternative.ts); nur mit true (Server vor den Grundrissen) */
  noiseAlternative?: boolean;
}

export interface GenerateOnBlockRequest {
  projectId?: string;
  building: Building;
  blockPlanGenerationParams: BlockPlanGenerationParams;
  userProjectDefaults?: Partial<GlobalInputs>;
}

export interface BlockPlanTypologiesRequest {
  projectId?: string;
  block: Block;
  width: number;
  transformation?: Transformation3D;
  userProjectDefaults?: Partial<GlobalInputs>;
  isStartGable: boolean;
  isEndGable: boolean;
}

export interface UnitTypeCount {
  key: string;
  count: number;
}

export interface TypologyOption {
  displayName: string;
  typologyId: string;
  variantId: string;
  unitTypeCounts: UnitTypeCount[];
  /** Base64 of a tiny generated SVG. */
  thumbnailBase64: string;
}

export interface BlockPlanTypologiesResult {
  blockPlanTypologies: TypologyOption[];
  success: boolean;
}

export interface StreetNetworkArea {
  generativeZone: Zone;
  typicalBlockSideLengthBot: number;
  typicalBlockSideLengthTop: number;
  streetWidth: number;
}

export interface StreetNetworkRequest {
  projectId?: string;
  areas: StreetNetworkArea[];
}

export interface StreetNetworkResult {
  zones: Zone[];
  messages: ComputeMessage[];
  success: boolean;
}

export interface BuildingSpecification {
  targetUnitDistribution: TargetUnitDistribution;
  blockPlanConfig: BlockPlanConfig;
  startIsGable: boolean;
  endIsGable: boolean;
  numberOfFloors: number;
  firstFloorHeight: number;
  floorHeight: number;
  isClosed: boolean;
  floorFunctionIds?: string[];
  roof?: Roof;
}

export interface CreateDetailedBuildingRequest {
  projectId?: string;
  footprint: Footprint;
  transformation: Transformation3D;
  detailing?: Detailing;
  buildingSpecification: BuildingSpecification;
  seed?: number;
}

export type StatisticName =
  | 'GFA'
  | 'NIA'
  | 'GIA'
  | 'FOOTPRINT_AREA'
  | 'FACADE_AREA'
  | 'NUMBER_OF_APTS'
  | 'STAIRCASES'
  | 'FLOOR_AREA_RATIO'
  | 'SITE_COVERAGE_RATIO'
  | 'GIA_GFA_RATIO'
  | 'NIA_GFA_RATIO'
  | 'AVERAGE_UNITS_STAIRCASE_RATIO'
  | 'AVERAGE_UNIT_SIZE'
  | 'PARKING_PER_APARTMENT'
  | 'DEDICATED_PARKING_AREA'
  | 'GROUND_PARKING_SPOTS'
  | 'PARKING_HOUSE_PARKING_SPOTS'
  | 'UNDERGROUND_PARKING_SPOTS'
  | 'ELEVATED_COURTYARD_PARKING_SPOTS'
  | 'PARKING_REQUIRED'
  | 'PARKING_BALANCE';

export interface Statistic {
  name: StatisticName;
  displayName: string;
  value: number;
  unit: string;
  decimalPlaces: number;
  tooltip: { description: string; imageUrl?: string };
}
