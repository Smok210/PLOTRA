import type { WorkMode } from './modes/presets';
import type { ProjectFigures } from './modes/overviewColumns';
// Datenmodell (Feldnamen exakt wie in der API).
// Bewusst lokal definiert (keine Build-Abhängigkeit zu @plotra/engine), aber feldkompatibel.

export interface Point2 { x: number; y: number }
export interface Point3 extends Point2 { z: number }

export interface Transformation2D { position: Point2; rotation: number }
export interface Transformation3D { position: Point2 & { z?: number }; rotation: number }

export type Alignment = 'left' | 'center' | 'right';

export interface PolygonFootprint { type: 'polygon'; polygon: Point2[] }
export interface PolylineFootprint {
  type: 'polyline';
  points: Point2[];
  width: number;
  alignment: Alignment;
  /** Tiefe je Seite (Segment i von points[i] nach points[i+1]); fehlend = width */
  widths?: number[];
  /** Erschließung je Seite: true = Laubengang, false = Spänner, null = automatisch nach Tiefe */
  laubengang?: (boolean | null)[];
  /** Mittelgang je Seite (Dok. 63): true = Mittelgang gewählt (nur gerade Gebäude, 15–18,5 m Tiefe); fehlt/null = nicht */
  mittelgang?: (boolean | null)[];
  /** Fugen an den Enden (Dok. 69): Ende stößt an ein anderes Teil des Verbunds, Wert = Gehrungswinkel (Grad) */
  joints?: { start?: number; end?: number };
  /** schräger freier Giebel (Engine polygonLine.ts): Gehrungswinkel (Grad) am Anfang/Ende, Giebel behält seine Fenster */
  gableMitre?: { start?: number; end?: number };
  /** verdeckte Fassadenstrecken (Dok. 69): dort stößt ein anderes Teil an */
  covered?: { a: Point2; b: Point2 }[];
}
export type Footprint = PolygonFootprint | PolylineFootprint;

export interface BaseProperties { isLocked: boolean; isVisible: boolean; [k: string]: unknown }

/**
 * Darstellung eines Gebäudes (Nutzer 01.12.2026, in `properties.darstellung`): „einfach“ = weißer Baukörper ohne Fassade mit der
 * Wohnungsteilung als feiner Linie, „detailliert“ = Fassade und Material (`properties.facadeDesign`). Fehlt die Angabe (ältere
 * Projekte), folgt das Gebäude wie bisher dem Fassadenschalter.
 */
export type BuildingDetail = 'einfach' | 'detailliert';
export const buildingDetailOf = (o: { properties?: Record<string, unknown> }): BuildingDetail | null => {
  const v = o.properties?.darstellung;
  return v === 'einfach' || v === 'detailliert' ? v : null;
};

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
  /** Gelenk an einem flachen Knick (Dok. 68 §5.2): halber Knickwinkel am Anfang/Ende (Grad) */
  mitre?: { start?: number; end?: number };
  /** Vor-/Rücksprünge der plastischen Fassade (Dok. 68 §5.4) */
  relief?: { side: 1 | -1; u0: number; u1: number; d: number }[];
  /** Wohnungsteilung der Engine (Kerne, Felder); `fit` = Machbarkeit nach Messung des Grundrissgenerators */
  teilung?: {
    fields: { id: string; unitType: string; rects?: Point2[][]; fit?: { ok: boolean; kind: 'dual' | 'head' | 'L' | 'Ll' | 'single' | 'corner' | 'Ecke' | 'gallery'; widthM: number; depthM: number; range: [number, number] | null } }[];
    cores?: { id: string; rect: Point2[] }[];
    /** Regel UMW-L12 (Schallschutz-Grundriss in der Teilung): Stufe, Kennzahlen und Befund der Engine */
    noise?: { rule: 'UMW-L12'; stage: string; loudOnly: number; loudOnlyBedroomUnits?: number; loudBedrooms: number; befund_de?: string };
    /** Vorgabe des Nutzers (Grundriss-Editor, Dok. 52 E5): Felder mit vom Nutzer gesetzten Grenzen; die Engine behält diese Teilung */
    user?: { source: 'plan-edit'; fields: string[] };
  };
  /** Wohnungs- und Kernvolumen aus diesem detaillierten Grundriss übernommen (Engine adoptFloorplan; wird nicht gespeichert) */
  floorplanKey?: string;
  /** Wohnungen des Staffelgeschosses aus diesem Grundriss übernommen (Dok. 118; wird nicht gespeichert) */
  staffelPlanKey?: string;
}

export interface MeshProperties {
  type: 'block-volume' | 'staircase' | 'commercial' | 'apartment' | 'gallery' | 'GFA' | 'GIA' | 'NIA' | string;
  grossFloorArea?: number;
  grossInternalArea?: number;
  netInternalArea?: number;
  /** Wohnung aus einem Grundriss: Grundfläche ihrer Freisitze (BGF Sonderfall) und davon Loggien im Umriss */
  openArea?: number;
  recessArea?: number;
  footprintArea?: number;
  facadeArea?: number;
  unitTypeName?: string;
  floorIndex?: number;
  unitIndex?: number;
  blockIndex?: number;
  buildingId?: string;
  /** Wohnung aus dem Grundriss eines Staffelgeschosses (Dok. 118): gilt auch im veränderten Geschoss des Stapels */
  stackPlan?: boolean;
  /** Staffelgeschoss: Abschnitte ohne eigenen Kern, deren Staffelgeschoss dieser Grundriss mit abdeckt */
  stackCovers?: number[];
  /** Beherbergung (type 'room', Dok. 121 N1): Nutzung, Rettungsweg und Stichflur bis zur Zimmertür (m) */
  useId?: string;
  escapeRoute?: number;
  deadEnd?: number;
  /** Büro (Dok. 121 N2): Arbeitsplätze der Arbeitszone, Büroform, Mieteinheit ohne direkten Treppenraum */
  workplaces?: number;
  officeForm?: string;
  noCore?: boolean;
}

export interface MeshData {
  mesh?: { positions: number[]; indices: number[] };
  properties: MeshProperties;
  [k: string]: unknown;
}

export type Detailing =
  | { type: 'volume'; height: number; functionId: string; roof?: Roof }
  | {
      type: 'basic';
      floors: { height: number; functionId: string }[];
      niaToGfaRatio: number;
      roof?: Roof;
      /** Fächerteilung eines Vieleck-Punkthauses (Dok. 68 §5.3): Kern und Wohnungen je Regelgeschoss, lokale Koordinaten */
      fan?: {
        core: Point2[];
        center: Point2;
        units: { polygon: Point2[]; unitType: string; grossArea: number; netArea: number; facade: number; arm?: { origin: Point2; ex: Point2; ey: Point2; coreLen: number; coreDepth: number } }[];
        /** 'pinwheel': Windmühle (Dok. 69 §13) – vier Wohnungen, je eine an einer Kernseite; der Server plant eine Wohnung je Block */
        layout?: 'pinwheel' | 'cross';
      };
    }
  | { type: 'detailed'; blocks: Block[]; facadeAlignment: Alignment; meshDatas?: MeshData[]; lineDatas?: unknown[] };

export interface UnitDistributionEntry { name: string; percentage: number }
export interface TargetUnitDistribution { targetDistribution: UnitDistributionEntry[] }

export interface BuildingObject {
  id: string;
  type: 'building';
  footprint: Footprint;
  detailing: Detailing;
  transformation: Transformation3D;
  targets?: { targetUnitDistribution?: TargetUnitDistribution };
  properties: BaseProperties;
}

/** google-clip: Fläche, in der das Google-3D-Mesh ausgeblendet wird (Bestand, der in den Umgebungsdaten fehlt) – keine Planung */
export type ZoneType = 'site-boundary' | 'statistics-zone' | 'generative-zone' | 'google-clip';
export interface ZoneObject {
  id: string;
  type: 'zone';
  footprint: PolygonFootprint;
  transformation: Transformation2D;
  properties: BaseProperties & {
    type: ZoneType;
    name: string;
    offset?: number;
    /** half width of the public street in front of each polygon edge (0 = neighbour plot), from ALKIS */
    streetHalfWidths?: number[];
    /** Ergebnis der automatischen Erkennung je Kante (Kataster + Straßenachsen) */
    streetHalfWidthsAuto?: number[];
    /** Straßenname vor jeder Kante (Kartendaten, null = keiner) – für den Assistenten (Dok. 88) */
    streetNames?: (string | null)[];
    /** von Hand je Kante (Nutzer 26.11.2026): null = automatisch, 0 = Nachbargrundstück, > 0 = Straße mit dieser halben Breite */
    streetEdges?: (number | null)[];
    /** Grenzbebauung: walls on a neighbour edge need no setback area (closed development) */
    boundaryBuilding?: boolean;
    /** Außenanlagen des Grundstücks (lib/workspace/outdoor.ts); fehlt = Standard (an) */
    outdoor?: Partial<import('./workspace/outdoor').OutdoorSettings>;
  };
}

export type ParkingType = 'ground-parking' | 'parking-house' | 'underground-parking' | 'elevated-courtyard-parking';
export interface ParkingObject {
  id: string;
  type: 'parking';
  footprint: PolygonFootprint;
  transformation: Transformation2D;
  properties: BaseProperties & {
    type: ParkingType;
    name: string;
    areaPerParkingSpot: number;
    numberOfStoreys?: number;
    /** ground parking layout: spot width/depth, drive aisle, max spots per middle row, angle, typology */
    spotWidth?: number;
    spotDepth?: number;
    aisleWidth?: number;
    maxSpotsPerRow?: number | null;
    spotAngle?: number;
    typology?: 'perimeter' | 'double-rows' | 'single-row' | 'parallel' | null;
    /** required spots of the zone (units × parking ratio) on the zone's first generated parking */
    requiredSpots?: number;
    /** davon Richtwert der Nicht-Wohnnutzungen (Dok. 121) */
    usesSpots?: number;
    /** vom Nutzer gezeichnet (Parken-Werkzeug): bleibt beim Generieren stehen und wird freigehalten */
    drawn?: boolean;
    /** Herleitung des Bedarfs nach Ortsrecht (Engine parkingDemand), wenn er aus einer Regel stammt */
    demand?: import('@plotra/engine/parkingDemand').ParkingDemand;
    /** underground garage planned by the generator (object-relative coordinates) */
    garage?: { ramp: Point2[] | null; /** gebogene Rampe: Bogen von der Einfahrt bis zum geraden Stück `ramp` (garage.ts rampBent), gilt nur, solange er an `ramp` anschließt */ rampBend?: Point2[] | null; cores: Point2[][]; spotsPerLevel: number; maxLevels: number; limited: boolean; arrangement?: string | null; land?: string | null; angle?: number | null; sizeLevel?: 'min' | 'standard' | 'comfort' | 'custom' | null; columns?: 'short' | 'none' | null };
  };
}

export interface TreeObject {
  id: string;
  type: 'tree';
  transformation: Transformation2D;
  /** planted: vom Nutzer gesetzt (Vegetation → Einzelbaum), sonst vom Generator; treeHeight/crownDiameter in m */
  properties: BaseProperties & { planted?: boolean; treeHeight?: number; crownDiameter?: number };
}

/** Baumreihe (Vegetation, 21.11.2026): Bäume im festen Abstand entlang einer Linie */
export interface TreeRowObject {
  id: string;
  type: 'treeRow';
  footprint: PolylineFootprint;
  transformation: Transformation2D;
  properties: BaseProperties & { name: string; treeSpacing?: number; treeHeight?: number };
}

export interface RoadObject {
  id: string;
  type: 'road';
  footprint: Footprint;
  transformation: Transformation2D;
  properties: BaseProperties & { roadType: 'street' | 'path'; name: string; /** Hof einer Halle vom Generator (Dok. 121 N7): wird beim Neugenerieren ersetzt */ generated?: boolean };
}

export interface ParkObject {
  id: string;
  type: 'park';
  footprint: PolygonFootprint;
  transformation: Transformation2D;
  /** Bäume zufällig verteilt (lib/workspace/vegetation.ts); treeSpacing 0 = Rasen ohne Bäume */
  properties: BaseProperties & { name: string; treeSpacing?: number; treeHeight?: number; heightVariation?: number; edgeDistance?: number; seed?: number };
}

/**
 * Geländemodellierung (scene/terrainMod.ts): ebene Fläche auf `level` m ü. NN, Böschung bis zum Bestand – gerade mit
 * Neigung 1 : `slope` oder weich über `width` m (`profile`, fehlt = gerade)
 */
export interface TerrainModObject {
  id: string;
  type: 'terrainMod';
  footprint: PolygonFootprint;
  transformation: Transformation2D;
  properties: BaseProperties & { name: string; level: number; slope: number; mode: 'cutfill' | 'cut' | 'fill'; profile?: 'straight' | 'smooth'; width?: number };
}

export interface GenericObject {
  id: string;
  type: 'imageOverlay' | 'linearNoise' | 'cadOverlay' | 'modelOverlay';
  footprint?: Footprint;
  transformation: Transformation2D;
  properties: BaseProperties;
}

/**
 * Raumprogramm (Dok. 121 N4): höchstens eines je Szenario, ohne Geometrie. Liegt in der Objektliste, damit Speichern, Varianten und
 * Rückgängig wie bei allen Objekten gelten; die Szene zeichnet es nicht.
 */
export interface ProgramObject {
  id: string;
  type: 'program';
  transformation: Transformation2D;
  properties: BaseProperties & { name: string; program: import('@plotra/engine/program').Program };
}

export type PlotraObject = BuildingObject | ZoneObject | ParkingObject | TreeObject | TreeRowObject | RoadObject | ParkObject | TerrainModObject | GenericObject | ProgramObject;

export interface BlockPlanConfig {
  outerWallThickness: number;
  coreSeparatingWallThickness: number;
  shaftWallThickness: number;
  unitSeparatingWallThickness: number;
  landingDepth: number;
  [k: string]: unknown;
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
export interface GlobalInputs { blockPlanConfig: BlockPlanConfig; parkingConfig: ParkingConfig }

export interface Statistic {
  name: string;
  displayName: string;
  value: number;
  unit: string;
  decimalPlaces: number;
  tooltip?: { description: string; imageUrl?: string };
}

export interface Creator { userId: string; firstName?: string; lastName?: string; email?: string }

export interface Evaluation {
  _id: string;
  projectId: string;
  name: string;
  statistics?: Statistic[] | Record<string, unknown>;
  seed?: number;
  imgUrl?: string;
  creator?: Creator;
  createdAt?: string;
  updatedAt?: string;
  plotraObjects: PlotraObject[];
  referencePoint: [number, number];
  config?: GlobalInputs;
  checksum?: string;
  invalid?: boolean;
  favouriteId?: string;
  /** Generator-Ziele je Zone (Arbeitsmodi Stufe 3; lib/modes/generatorPresets.ts), null ohne gespeicherte Ziele */
  generatorTargets?: unknown;
}

export interface BuildingFunction {
  id: string;
  name: string;
  color: string;
  /** aus dem Nutzungskatalog (Dok. 121), nicht in der Projektliste: Name und Farbe fest */
  catalog?: boolean;
}

export interface ProjectMember {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role: { _id: string; name: string };
  isPending?: boolean;
}

export interface Project {
  _id: string;
  name: string;
  city?: string;
  district?: string;
  description?: string;
  contextBounds?: [number, number, number, number];
  buildingFunctions?: BuildingFunction[];
  contextStatus?: 'PENDING' | 'READY' | string;
  usageMode?: string;
  creator?: Creator;
  createdAt?: string;
  numberOfEvaluations?: number;
  members?: ProjectMember[];
  userPermissions?: string[];
  thumbnail?: string;
  zoomedThumbnail?: string;
  /** Isometrie der geplanten Gebäude (Projektübersicht), vom Arbeitsbereich erzeugt; null = noch keine */
  isoImage?: string | null;
  lastEvaluationId?: string;
  evaluations?: { _id: string; name?: string }[];
  defaultEvaluationId?: string;
  /** Arbeitsmodus am Projekt (Dok. 61); null = Modus des Erstellers */
  mode?: WorkMode | null;
  /** wirksamer Modus (am Projekt oder vom Ersteller) */
  effectiveMode?: WorkMode;
  /** Kennwerte der Projektübersicht (nur in der Projektliste) */
  figures?: ProjectFigures | null;
  [k: string]: unknown;
}

export interface User {
  _id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  planType?: 'FREE' | 'TRIAL' | 'PRO' | 'STUDIO' | 'ENTERPRISE' | string;
  createdAt?: string;
  ssoProviders?: string[];
  hasPassword?: boolean;
  /** Vorauswahl des Arbeitsmodus aus der Rolle (solange settings.mode fehlt) */
  suggestedMode?: WorkMode;
  [k: string]: unknown;
}

export interface Credits { free?: number; license?: number; licenseMax?: number; [k: string]: unknown }

export interface UserSettings {
  language?: 'EN' | 'DE' | 'SV' | 'LV';
  /** UI language (`language` above is the parameter language) */
  uiLanguage?: 'en' | 'de' | 'fr' | 'it' | 'es' | 'nl' | 'pl' | 'sv';
  projectDefaults?: GlobalInputs;
  onboarding?: { firstBuildingGuideCompleted?: boolean };
  aiChatMode?: AgentMode;
  /** Lernen aus Korrekturen (Dok. 52 §3): 'on' Büro und global (Standard), 'office' nur fürs eigene Büro, 'off' aus */
  learning?: 'on' | 'office' | 'off';
  /** Kartenebenen im Hintergrund vorladen (Dok. 56 §3): 'all' Standard, 'onDemand' erst beim Einschalten */
  preloadLayers?: 'all' | 'onDemand';
  /** Arbeitsmodus (Dok. 61): fehlt = noch nicht gewählt (einmalige Auswahl beim nächsten Start) */
  mode?: WorkMode;
}

export type AgentMode = 'read-only' | 'ask-for-approval' | 'accept-edits';

export interface ShareLink {
  shareLinkId: string;
  projectId: string;
  projectName?: string;
  url: string;
  expiresAt: number | null;
  createdAt: string;
  projectThumbnail?: string;
  evaluationId?: string;
}

export interface Render {
  _id: string;
  evaluationId: string;
  createdAt: string;
  imageUrl: string;
  thumbnailUrl?: string;
  /** nur für Admins: vollständiger Prompt, Modell, Treuewert (0–1), Aufrufe und Laufzeit (Dok. 64 §4.4) */
  prompt?: string;
  model?: string;
  fidelity?: number | null;
  /** Materialtreue (Dok. 115 §3.2, nur Admins): Anteil passender Flächen und abweichende Bauteile */
  materialFidelity?: { score: number; misses: { building: number; part: string; material: string }[] } | null;
  attempts?: number;
  elapsedMs?: number;
  /** Ebenen (Dok. 115 Stufe B): Umgebungsplatte und Gebäudeebene (RGBA) */
  layers?: { environmentUrl: string; buildingUrl: string };
  /** Bauteilkarte vorhanden: Flächen im Ergebnis lassen sich anklicken und nachbessern */
  editableParts?: boolean;
  /** Umgebungsplatte kam aus dem Zwischenspeicher (nur ein Bild abgerechnet) */
  plateCached?: boolean;
  /** Stufe C: Bäume lassen sich freistellen (Baumkarte vorhanden, noch nicht freigestellt) */
  movableTrees?: boolean;
  /** Innenansicht (Dok. 115 Stufe D): Raumangaben der Aufnahme */
  interior?: { roomType: string; roomLabel?: string; buildingId?: string; blockIndex?: number; floorIndex?: number };
  /** Stufe C: freigestellte Bäume – baumfreie Platte, Projektion der Aufnahme, Ebenen mit Rahmen und Fuß */
  trees?: { clearedUrl: string; viewProj?: number[]; layers: import('./scene/treeArrange').TreeLayerView[] };
  /** Dok. 117 E6: ohne Baumkarte – Objekte lassen sich per Zerlegung erkennen; hochgeladenes Foto */
  decomposable?: boolean;
  uploaded?: boolean;
  /** Dok. 117 E7: Modellansicht (Wischregler), Stil, Lichtstimmung und Serie (Tag bis Nacht) */
  modelUrl?: string;
  style?: string;
  light?: string;
  series?: string;
  /** Dok. 117 E8: Geschosskarte vorhanden (Bauablauf, Schnitt) und Bauablauf als Bildfolge */
  hasFloorMap?: boolean;
  sequence?: { floors: number; url: string }[];
  /** Dok. 117 §5.8: hochskalierte Fassungen je Stufe */
  upscaled?: Partial<Record<'4K' | '8K', string>>;
  /** Dok. 117 §10: offene Stapelaufträge (halber Preis, bis 24 h) */
  batchJobs?: { kind: 'relight' | 'sequence'; state: 'running' | 'failed'; startedAt: string }[];
  batch?: boolean;
  [k: string]: unknown;
}

/** gespeicherte Render-Ansicht eines Projekts */
export interface RenderView {
  _id: string;
  name: string;
  pose: import('./scene/SceneView').CameraPose;
  createdAt: string;
  userId: string;
}

export interface ComputeResult {
  plotraObjects: PlotraObject[];
  messages: { message: string }[];
  success: boolean;
  /** Generieren mit `deferGarage`: Tiefgaragen, die noch zu planen sind (Engine GarageJob, reine Daten) → computeApi.planGarage */
  garageJobs?: { buildingIds: string[] }[];
  /** Generieren mit `trace`: die geprüften Anordnungen der Suche (Engine GenTrace) */
  trace?: GenTrace[];
  /** Generieren mit `pickForm`: true = genau diese Anordnung erzeugt; false = es gab sie nicht (Ergebnis ist die beste) */
  picked?: boolean;
}

/** eine geprüfte Anordnung der Generator-Suche (Engine GenTraceEntry, Szenariokoordinaten) */
export interface GenTraceEntry {
  buildings: { quads: Point2[][]; height: number; floors: number }[];
  gfa: number;
  footprint: number;
  /** verletzende Abschnitte; 0 = eingehalten, −1 = nach der Bewertung aussortiert (nicht geprüft) */
  violations: number;
  score: number;
  form: string;
  shapes: string[];
  chosen?: boolean;
  rank?: number;
  /** nur App: Wohnungen des eingesetzten bzw. im Hintergrund durchgerechneten Entwurfs (genau, statt der Schätzung) */
  units?: number;
  /** nur App: Kennzahlen sind die des fertigen Entwurfs (nach Höhenstaffel, mit Grundrissen), nicht die der Suche */
  exact?: boolean;
  /** nur App: wird gerade im Hintergrund durchgerechnet */
  pending?: boolean;
  /** nur App: lässt sich mit dieser Umgebung nicht mehr erzeugen (Nachbargebäude oder Eingaben geändert) */
  unavailable?: boolean;
}

/**
 * genau die Eingaben einer Generierung (wie an die Engine geschickt): mit ihnen und `pickForm` entsteht eine Alternative der Suche
 * wieder – auch wenn inzwischen Nachbargebäude ein- oder ausgeblendet wurden oder der Assistent auf dem Server gesucht hat
 */
export interface GenRequest {
  inputs: GenerateOnParcelInputs;
  seed: number;
  variation: number;
  contextBuildings: { id: string; polygon: Point2[]; height: number }[];
  contextTrees: unknown[];
}
export interface GenTrace {
  zoneId?: string;
  zoneArea: number;
  tested: number;
  entries: GenTraceEntry[];
}

export interface GenerateOnParcelInputs {
  /** Hallen-Nutzungen (Dok. 121 N7): Leitgröße und Optionen des Hallen-Generators */
  hall?: import('@plotra/engine/halls').HallInputs;
  /** BGF-Ziel aus dem Raumprogramm statt GFZ (Dok. 121 N5) */
  targetGfa?: number;
  /** NUF-Ziel aus dem Raumprogramm (Vorrang vor targetGfa) */
  targetNia?: number;
  volumePriority: 'targets' | 'targetsAndSkyViewFactor' | 'targetsAndDirectSun';
  targetFloorAreaRatio: number;
  averageNumberOfFloorsMin: number;
  averageNumberOfFloorsMax: number;
  maxHeight: number;
  siteDivisionActive: boolean;
  streetWidth: number;
  typicalBlockSideLengthTop: number;
  typicalBlockSideLengthBot: number;
  targetParkingRatio: number;
  parkingSolution: ('parkingGarage' | 'undergroundParking' | 'groundParking' | 'underCourtyardParking')[];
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
  pointHouseVariant: 'pointHouse16m' | 'pointHouse17m' | 'pointHouse18m' | 'pointHouse24m';
  targetUnitDistribution: TargetUnitDistribution;
  /** roof of the generated buildings (default flat) */
  roof?: Roof;
  /** Abstandsflächen (MBO/SächsBO § 6), on by default */
  setbackRules?: { enabled: boolean; factor: number; minDepth: number; overlapSameBuilding?: boolean; /** MV: feste Tiefe je Gebäudeklasse (setbackLaw) */ depthByGK?: { GK3: number; GK4: number; GK5: number } };
  /** take up the neighbours' building lines along streets / stagger section heights after them (default on) */
  alignToContext?: boolean;
  contextHeights?: boolean;
  /** Staffelgeschosse automatisch (Dok. 126, Vorgabe an): oberstes Geschoss springt zurück statt wegzufallen */
  autoStaffel?: boolean;
  /** „Überbauung“ 0 … 1 (0 = little footprint, taller; 1 = much footprint, lower; 0.5 = neutral) */
  coverage?: number;
  /** „Höhenakzent“ 0 … 1: probability and strength of a high point per click */
  heightAccent?: number;
  /** „Höhenverlauf“ 0 … 1 (Dok. 66 P4): Geschosse steigen über die Zone an; ohne Angabe gelegentlich schwach (bei Generieren) */
  heightGradient?: number;
  /** Richtung des Anstiegs (Grad, 0 = nach Norden höher); ohne Angabe je Klick zufällig */
  gradientDirection?: number;
  /** „Durchgänge“ (Dok. 66 P3): Ringe und lange Bauten dürfen geöffnet werden, Zeilenstücke springen zurück; Standard an */
  openings?: boolean;
  /** Bauform „Solitär“ (Dok. 69 Schritt 2): ein frei stehender Einzelbaukörper beliebiger Form – Vieleck/Rundbau oder freie Form aus zwei Flügeln */
  solitaireBuildings?: boolean;
  /** Städtebauliche Variante (Dok. 121 E4): ab 1 die n-te Komposition der Ensemble-Suche statt der üblichen Anordnung */
  ensembleVariant?: number;
  /** Nutzungsmix (Dok. 125 Stufe 4): zweite Nutzung neben der Hauptnutzung der Variante, nur App (wird zu `useMix`) */
  mixUse?: string;
  /** Anteil der zweiten Nutzung an der BGF in % (10–90) */
  mixShare?: number;
  /** Nutzungsprogramm (Dok. 132 §5): weitere Nutzungen neben der Hauptnutzung mit Anteil an der BGF in %; ersetzt mixUse/mixShare */
  mixUses?: { use: string; share: number }[];
  /** Anordnung des Programms (Dok. 132 §5): je Nutzung eigene Gebäude, Sockel (zweite Nutzung im EG) oder im Haus gemischt */
  useLayout?: 'ensemble' | 'podium' | 'mixed';
  /** Nutzungsmix an den Generator: Nutzungen mit Anteil an der BGF (%); die Engine vergibt je Haus eine Nutzung */
  useMix?: { use: string; share: number }[];
  /** Typologie nach Dichte (Planimetric „Auto typology FAR“): Bauformen aus der Ziel-GFZ (lib/workspace/typologyByDensity.ts); nur App */
  autoTypology?: boolean;
  /** Bestandsbäume schützen (Krone + 1,50 m frei, DIN 18920); Standard an */
  protectTrees?: boolean;
  /** „Plastizität“ (Dok. 68 §5.4): Vor- und Rücksprünge an Wohnungsgrenzen; fehlt = aus */
  plasticity?: 'off' | 'light' | 'strong';
  /** Nutzung im Erdgeschoss (Nutzer 01.12.2026): Gewerbe nur an Straßenkanten (fehlt = so), überall Gewerbe oder überall Wohnen */
  groundFloorUse?: 'street' | 'commercial' | 'apartments';
  /** high point as a raised section ('section') or a free-standing point house with inner core ('point') */
  accentShape?: 'section' | 'point';
  /** keep the top floor level ≤ 22 m (high-rise limit SächsBO § 2 (4) Nr. 1) */
  stayBelowHighRise?: boolean;
  /** Laubengang (Galerie an der Kernseite) für gerade Abschnitte mit 9,5–12 m Tiefe; ohne Angabe nur automatisch unter 11 m */
  laubengang?: boolean;
  /** Mittelflur (Nutzer 27.11.2026): gerade Riegel mit Mittelgang (engine types.ts GenerateOnParcelInputs.mittelgang) */
  mittelgang?: boolean;
  /** Stellplätze mit eigenem Schlüssel statt nach Ortsrecht (vom Nutzer gewählt; sonst stellt ParkingDemandCard die örtlichste Regel ein) */
  parkingOwnRatio?: boolean;
  /** parking planned from the demand; max. basement levels; layout of generated parking */
  plannedParking?: boolean;
  maxUndergroundLevels?: number;
  parkingLayout?: { spotAngle?: number; spotWidth?: number; spotDepth?: number; aisleWidth?: number };
  /** Stellplatzbedarf nach Ortsrecht: Regel (Id aus @plotra/engine/parkingRules), Zone, Minderungen, Anteil geförderter Wohnungen */
  parkingDemand?: { ruleId: string; choices?: { zone?: string; reductions?: Record<string, boolean | number>; subsidizedShare?: number } };
  /** Bundesland des Standorts für die Prüfung der Garage gegen die Garagenverordnung */
  garageLand?: string;
}

export interface ContextBuildingNormalized {
  id: string;
  /** Mapbox building id (`mapboxBuildingId`) – one building can have several parts/polygons */
  buildingId?: string;
  polygon: Point2[]; // lokale Meter
  height: number;
  base: number;
  hidden?: boolean;
  /** LoD2 wall/roof surfaces in local metres (z above ground, already scaled by heightDelta) */
  surfaces?: { roof: boolean; pts: { x: number; y: number; z: number }[] }[];
}
export interface ContextTreeNormalized { id: string; position: Point2; height: number; crownDiameter?: number; hidden?: boolean }
