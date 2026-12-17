// Standort-Tool (Dok. 59, Nutzerentscheidung 18.11.2026): Datenvertrag zwischen Server und Browser für den 2D-Analyseplan.
// Diese Datei ist die verbindliche Schnittstelle; apps/web src/lib/workspace/siteMapTypes.ts spiegelt sie wortgleich.
//
// Koordinaten im Plan: lokale Meter relativ zu `origin` (Schwerpunkt des Grundstücks), x nach Osten, y nach Norden.
// Linien und Ringe als flache Zahlenfolgen [x0, y0, x1, y1, …], auf 0,1 m gerundet (Gebäude auf 0,5 m), damit die Antwort
// klein bleibt. Ringe ohne Wiederholung des ersten Punkts.
//
// Entscheidungen: eigener Schritt „Standort“; Wege selbst rechnen (Fuß-/Radwegenetz aus der eigenen OSM-Datei, kürzeste Wege im
// API-Prozess, kein Routingdienst); Grünzüge und Achsen automatisch vorschlagen, der Nutzer kann sie ändern, löschen und eigene
// zeichnen (SiteMapEdits).
import type { LonLat, PoiCategory, PoiGroup, SiteSource } from './types.js';

/**
 * Version des Plans; erhöhen, wenn sich Berechnung oder Format ändern (gespeicherte Pläne werden dann neu berechnet).
 * Revision 5 (Eignungsprofil Stufe 5): Zielkategorie Gastronomie (gastro, Thema Freizeit).
 * Revision 6: Haltestellen aus dem Fahrplan (GTFS) statt OSM – Lage, Name, Linien; nur regulär bediente Halte.
 * Revision 7: Grünzüge als durchgehende Bänder (Rasteranalyse) statt Lückenschlüssen und Flussmitte.
 */
export const SITE_MAP_REVISION = 7;

/** Ausschnitt des Plans um das Grundstück (m) */
export const SITE_MAP_RADIUS = 1600;

export type TravelMode = 'walk' | 'bike';
/** Geschwindigkeit (km/h): Fuß 4,8, Rad 14 */
export const SPEED_KMH: Record<TravelMode, number> = { walk: 4.8, bike: 14 };
/** Reichweiten (Minuten) je Fortbewegung */
export const ISO_MINUTES: Record<TravelMode, number[]> = { walk: [5, 10, 15], bike: [2, 4, 6] };

export type Flat = number[];

export type BuildingUse = 'residential' | 'mixed' | 'commercial' | 'public' | 'other';
export type StreetClass = 'motorway' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'pedestrian' | 'path' | 'cycleway' | 'steps';
export type RailKind = 'tram' | 'rail' | 'subway' | 'light_rail';
export type GreenKind = 'park' | 'forest' | 'grass' | 'allotments' | 'cemetery' | 'playground' | 'other';

/* ------------------------------------------------------------------ */
/* Rohdaten aus der Plan-Datei (Server-intern: planDb → Berechnung)   */
/* ------------------------------------------------------------------ */

/** Ein Weg des Netzes. Koordinaten EXAKT wie in OSM (7 Nachkommastellen, nicht vereinfacht): gemeinsame Knoten zweier Wege
 *  haben dieselbe Koordinate, daran erkennt das Routing Kreuzungen. */
export interface RawWay {
  id: number;
  pts: LonLat[];
  cls: StreetClass;
  name?: string;
  /** zu Fuß begehbar (highway=footway/path/… oder Straße ohne foot=no; motorway/trunk nie) */
  foot: boolean;
  /** mit dem Rad befahrbar (bicycle≠no, nicht steps/motorway, footway nur mit bicycle=yes/designated) */
  bike: boolean;
  bridge?: boolean;
  tunnel?: boolean;
}
export interface RawBuilding {
  ring: LonLat[];
  use: BuildingUse;
  levels?: number;
  /** Löcher (Innenhöfe ab 4 m²); fehlt = keine bzw. Plan-Datei ohne Löcher */
  holes?: LonLat[][];
}
export interface RawPlanFeatures {
  buildings: RawBuilding[];
  ways: RawWay[];
  /** id: OSM-Id des Gleises (für die Zuordnung zu Linien, `routes`) */
  rail: { pts: LonLat[]; kind: RailKind; ref?: string; name?: string; id?: number }[];
  /** Wasserflächen (Außenringe) */
  water: LonLat[][];
  /** Löcher der Wasserflächen (Inseln ab 50 m²) je Index in `water`; fehlt = keine */
  waterHoles?: Record<number, LonLat[][]>;
  /** Flüsse, Kanäle, Bäche als Linie mit geschätzter Breite (m) */
  waterLines: { pts: LonLat[]; kind: 'river' | 'canal' | 'stream'; width: number }[];
  /** holes: Löcher (Lichtungen, Bebauung in der Fläche ab 50 m²) */
  green: { ring: LonLat[]; kind: GreenKind; name?: string; holes?: LonLat[][] }[];
  /** Einzelbäume (natural=tree) */
  trees: LonLat[];
  /** Stand des OSM-Auszugs (JJJJ-MM-TT) */
  osmDate: string;
  /**
   * ÖPNV-Linien (OSM-Route-Relationen) mit Wegen im Ausschnitt: `ways` sind OSM-Ids aus `ways` (Bus) bzw. `rail` (Bahn). Fehlt bei
   * Plan-Dateien ohne Linien-Import; leer = Datei mit Linien, aber keine im Ausschnitt.
   */
  routes?: RawRoute[];
}
export interface RawRoute {
  kind: RailKind | 'bus';
  /** Liniennummer (kurz, z. B. „61“, „S1“) */
  ref?: string;
  name?: string;
  ways: number[];
}

/* ------------------------------------------------------------------ */
/* Antwort an den Browser                                             */
/* ------------------------------------------------------------------ */

export interface SiteMapBase {
  origin: LonLat;
  /** Ausschnitt (m) */
  radius: number;
  /** Grundstück (Ring) */
  plot: Flat;
  /**
   * holes (Revision 4): Löcher – Innenhöfe ab 4 m² (Gebäude), Inseln (Wasser), Lichtungen (Grün). Zeichnen mit der
   * Gerade-ungerade-Regel (fill-rule evenodd: Außenring und Löcher in einem Pfad); fehlt = keine Löcher.
   */
  buildings: { ring: Flat; use: BuildingUse; levels?: number; holes?: Flat[] }[];
  streets: { pts: Flat; cls: StreetClass; name?: string; bridge?: boolean; tunnel?: boolean }[];
  rail: { pts: Flat; kind: RailKind; ref?: string }[];
  water: Flat[];
  /** Löcher der Wasserflächen (Inseln) je Index in `water` (Revision 4); fehlt = keine */
  waterHoles?: Record<number, Flat[]>;
  waterLines: { pts: Flat; width: number; kind: 'river' | 'canal' | 'stream' }[];
  green: { ring: Flat; kind: GreenKind; name?: string; holes?: Flat[] }[];
  /** Bäume (Punkte) aus Baumkataster/OSM, falls vorhanden */
  trees: Flat;
  /** Höhenlinien aus dem DGM, falls vorhanden (z in m ü. NHN) */
  contours: { pts: Flat; z: number }[];
}

export interface MapPoi {
  /** stabil je Objekt, z. B. "n123456" (OSM-Typ + Id) */
  id: string;
  category: PoiCategory;
  group: PoiGroup;
  name?: string;
  detail?: string;
  /** lokale Meter */
  at: [number, number];
  /** Luftlinie zum Grundstücksrand (m) */
  air: number;
  /** Fläche in ha (Parks, Wald, Gewässer) */
  areaHa?: number;
  /** Haltestellen aus dem Fahrplan: Linien des Verkehrsmittels dieser Haltestelle (natürlich sortiert) */
  lines?: string[];
}

export interface Isochrone {
  minutes: number;
  /** Außenringe der erreichbaren Fläche (mehrere bei Inseln, z. B. jenseits einer Brücke) */
  rings: Flat[];
}

export interface MapRoute {
  category: PoiCategory;
  poiId: string;
  /** Weg vom Grundstücksrand zum Ziel entlang des Netzes */
  pts: Flat;
  /** Weglänge (m) */
  length: number;
  /** Luftlinie (m) */
  air: number;
  /** length / air (≥ 1) */
  detour: number;
  minutes: number;
}

export interface Reach {
  mode: TravelMode;
  speedKmh: number;
  isochrones: Isochrone[];
  /** nächstes Ziel je Kategorie */
  routes: MapRoute[];
  /** Netzentfernung (m) je erreichbarem Ziel (MapPoi.id); fehlt = nicht erreichbar im Ausschnitt */
  poiNet: Record<string, number>;
  /**
   * Weg (vereinfacht, 2 m) zu jedem übrigen Ziel innerhalb der größten Reichweite, das nicht schon in `routes` steht –
   * damit ein angeklicktes Ziel seinen eigenen Weg zeigt. Revision 2; fehlt bei älteren Karten.
   * Revision 3: Ziele und Einstiege nur auf erreichte Netzteile, Buslinien und Liniennummern aus Route-Relationen, Grundstück aus
   * dem Szenario.
   */
  paths?: Record<string, Flat>;
}

export interface StructAxis {
  id: string;
  pts: Flat;
  cls: 'motorway' | 'primary' | 'secondary' | 'tertiary';
  name?: string;
  /** die Achse läuft über den Ausschnitt hinaus (Pfeil am Ende) */
  cutStart: boolean;
  cutEnd: boolean;
}
export interface StructNode {
  id: string;
  at: [number, number];
  /** Anzahl Achsenarme */
  degree: number;
}
export interface StructCorridor {
  id: string;
  pts: Flat;
  label?: string;
  /** verbindet diese Grünflächen (Namen) */
  links: string[];
}
export interface Structure {
  axes: StructAxis[];
  nodes: StructNode[];
  transit: {
    lines: { kind: RailKind | 'bus'; pts: Flat; ref?: string }[];
    /** Haltestellen; `lines` aus dem Fahrplan (Revision 6), sonst fehlt es */
    stops: { id: string; at: [number, number]; kind: 'tram' | 'rail' | 'bus'; name?: string; lines?: string[] }[];
    /**
     * Linienverläufe aus OSM-Route-Relationen lagen vor (Revision 4): true = Buslinien und Liniennummern sind vollständig, soweit
     * OSM sie kennt; false = die Plan-Datei hat keinen Linien-Import – es gibt nur Gleise (ohne Liniennummern) und keine
     * Buslinien, nur Bushaltestellen. Der Plan soll diese Lücke nennen statt „keine Buslinie“ zu behaupten.
     */
    routeData?: boolean;
  };
  corridors: StructCorridor[];
  barriers: { kind: 'water' | 'rail' | 'motorway'; pts: Flat }[];
  bridges: { at: [number, number] }[];
  /** Kennzahlen für die Befunde (Text setzt der Browser) */
  facts: {
    /** Achsen, die das Grundstück berühren (≤ 30 m) */
    axesAtPlot: number;
    nearestNode?: { distance: number };
    nearestStop?: { kind: 'tram' | 'rail' | 'bus'; name?: string; net: number };
    nodesIn10min: number;
    corridorsWithin400: number;
    nearestBridge?: { net: number };
  };
}

export interface LayerStats {
  /** Anteile der Gebäudegrundfläche je Nutzung im Umkreis 500 m (0–1) */
  useShare500: Record<BuildingUse, number>;
  /** Grünanteil im Umkreis 500 m (0–1) */
  greenShare500: number;
  /** Höhenunterschied im Ausschnitt (m), falls DGM vorhanden */
  terrainRange?: number;
}

export interface SiteMap {
  revision: number;
  computedAt: string;
  base: SiteMapBase;
  pois: MapPoi[];
  reach: Record<TravelMode, Reach>;
  structure: Structure;
  layers: LayerStats;
  sources: SiteSource[];
}

/* ------------------------------------------------------------------ */
/* Änderungen des Nutzers (je Projekt gespeichert)                    */
/* ------------------------------------------------------------------ */

export type SketchKind = 'arrow' | 'line' | 'area' | 'text';
export interface Sketch {
  id: string;
  kind: SketchKind;
  /** lokale Meter; Text: ein Punkt */
  pts: Flat;
  text?: string;
  tone: 'accent' | 'green' | 'ink';
}
export interface SiteMapEdits {
  /** ausgeblendete automatische Elemente (StructAxis.id, StructCorridor.id) */
  hidden: string[];
  /** verschobene automatische Elemente: id → neue Punkte */
  moved: Record<string, Flat>;
  sketches: Sketch[];
  /**
   * Planblätter im Bericht (A3 quer), je Blatt mit festgehaltener Ansicht, Fortbewegung, Themen und Ebenen – damit der
   * Bericht für alle Bearbeiter und Geräte gleich aussieht und z. B. Reichweite zu Fuß und mit dem Rad nebeneinander stehen.
   * Fehlt = noch nie gewählt (der Browser setzt dann eine Grundauswahl); [] = bewusst keine Blätter.
   */
  report?: ReportSheet[];
}
/** 'scan' (früherer „Umgebungs-Scan“) nur noch in alten gespeicherten Ständen: der Server nimmt ihn an, der Browser
 *  zeigt solche Blätter nicht mehr und sendet ihn nie */
export type ReportView = 'reach' | 'routes' | 'network' | 'layers' | 'scan';
export type ReportLayer = 'planning' | 'heights' | 'use' | 'access' | 'transit' | 'reach' | 'supply' | 'green' | 'water' | 'barriers' | 'ground';
export interface ReportSheet {
  view: ReportView;
  mode: TravelMode;
  groups: PoiGroup[];
  /** Ebenen der Schichten-Ansicht (von oben nach unten) */
  sheets: ReportLayer[];
  /** Luftlinien-Ringe 250 / 500 / 1000 m (nur Erreichbarkeit); fehlt = aus */
  rings?: boolean;
}
export const EMPTY_EDITS: SiteMapEdits = { hidden: [], moved: {}, sketches: [] };

/**
 * API
 *   GET  /api/site-map/:projectId            → SiteMapResponse (startet die Berechnung, wenn keine passende vorliegt)
 *   POST /api/site-map/:projectId/refresh    → { status } (neu berechnen, Ergebnis per Ereignis `siteMapUpdated`)
 *   PUT  /api/site-map/:projectId/edits?base=<editsVersion>  ← SiteMapEdits → SiteMapEditsSaved (Schreibrecht nötig)
 *        `base`: Fassung, auf der die Änderungen beruhen. Hat inzwischen jemand anderes gespeichert, führt der Server beide Stände
 *        je Element zusammen (merged: true) – der Browser übernimmt `edits`. Basis zu alt/unbekannt: 409 mit { edits, version }.
 *        Ohne `base` gilt der gesendete Stand (letzter gewinnt).
 *   Socket-Ereignis an den Projektraum: 'siteMapUpdated' (projectId)
 */
export interface SiteMapResponse {
  /** ready: map vorhanden · running: wird berechnet · unavailable: keine Plan-Datei bzw. kein Grundstück */
  status: 'ready' | 'running' | 'unavailable';
  map: SiteMap | null;
  edits: SiteMapEdits;
  /** Grund bei 'unavailable' */
  reason?: 'no-plan-data' | 'no-plot' | 'error';
  /** Fassung von `edits` (0 = nie gespeichert); als `?base=` beim nächsten PUT mitsenden */
  editsVersion?: number;
}

/** Antwort von PUT …/edits; dieselben Felder (ohne merged) im Ereignis 'siteMapEditsUpdated' { projectId, by, edits, origin, version } */
export interface SiteMapEditsSaved {
  edits: SiteMapEdits;
  version: number;
  /** mit dem Stand eines anderen Bearbeiters zusammengeführt – `edits` weicht vom Gesendeten ab */
  merged: boolean;
}
