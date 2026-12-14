// Bebauungsplan-Steckbrief (Dok. 75 §3, Stufe 1): Festsetzungen je Baugebiet, von Hand erfasst, mit Herkunft und Bestätigung.
// Spiegel von apps/api/src/lib/site/bplanTypes.ts (Datenvertrag GET/PUT /api/bplan/:projectId) – beide gleich halten.
// Die Werte sind eine Arbeitsgrundlage für den Soll-Ist-Vergleich, keine Planungsauskunft.

/**
 * woher ein Baugebiet stammt: von Hand, aus dem Plan gelesen, aus XPlanung, oder von anderen Nutzern für denselben Plan
 * bestätigt (shared – nicht amtlich, der Nutzer prüft selbst)
 */
export type BplanOrigin = 'manual' | 'read' | 'xplan' | 'shared';

/** Art der baulichen Nutzung nach BauNVO (Kurzzeichen) */
export const BPLAN_LAND_USES = ['WS', 'WR', 'WA', 'WB', 'MD', 'MDW', 'MI', 'MU', 'MK', 'GE', 'GI', 'SO'] as const;
export type BplanLandUse = (typeof BPLAN_LAND_USES)[number];

export const BPLAN_BUILDING_MODES = ['open', 'closed', 'deviating'] as const;
export type BplanBuildingMode = (typeof BPLAN_BUILDING_MODES)[number];

/** Hausform nach § 22 Abs. 2 BauNVO: nur Einzelhäuser (E), nur Doppelhäuser (D), nur Hausgruppen (H) oder zwei davon (ED, DH) */
export const BPLAN_HOUSE_TYPES = ['single', 'double', 'group', 'single-double', 'double-group'] as const;
export type BplanHouseTypes = (typeof BPLAN_HOUSE_TYPES)[number];
/** Texte der Hausform (englische Quelltexte für t()) – Dialog und Steckbrief nutzen dieselben */
export const HOUSE_TYPE_LABEL: Record<BplanHouseTypes, string> = {
  single: 'Detached houses only',
  double: 'Semi-detached houses only',
  group: 'Terraced houses only',
  'single-double': 'Detached and semi-detached houses only',
  'double-group': 'Semi-detached and terraced houses only'
};

/** Geschosszahl: Höchstmaß (Regelfall), zwingend oder Mindest- und Höchstmaß */
export const BPLAN_STOREY_KINDS = ['max', 'mandatory', 'range'] as const;
export type BplanStoreyKind = (typeof BPLAN_STOREY_KINDS)[number];

export const BPLAN_ROOFS = ['flat', 'gable', 'hip', 'mono', 'mansard', 'other'] as const;
export type BplanRoof = (typeof BPLAN_ROOFS)[number];

/** Bezug der Höhenangaben */
export const BPLAN_HEIGHT_REFS = ['terrain', 'street', 'nhn', 'other'] as const;
export type BplanHeightRef = (typeof BPLAN_HEIGHT_REFS)[number];

/** Festsetzungen eines Baugebiets (Nutzungsschablone); fehlende Felder = nicht festgesetzt bzw. nicht erfasst */
export interface BplanZone {
  id: string;
  /** Bezeichnung im Plan, z. B. „WA 1“ */
  name: string;
  origin: BplanOrigin;
  /** vom Nutzer gegen den Plan geprüft */
  confirmed: boolean;
  landUse?: BplanLandUse;
  /** Grundflächenzahl bzw. zulässige Grundfläche (m²) */
  grz?: number;
  gr?: number;
  /** Geschossflächenzahl bzw. zulässige Geschossfläche (m²) */
  gfz?: number;
  gf?: number;
  /** Baumassenzahl */
  bmz?: number;
  /** Zahl der Vollgeschosse (Höchstmaß bzw. zwingend) und ihre Art; storeysMin nur bei 'range' */
  storeys?: number;
  storeysKind?: BplanStoreyKind;
  storeysMin?: number;
  /** Traufhöhe, Firsthöhe, Gebäudehöhe als Höchstmaß (m) */
  eavesM?: number;
  ridgeM?: number;
  heightM?: number;
  /**
   * kleinste festgesetzte Gebäudehöhe (m), wenn der Plan eine Spanne nennt („GH 13,5–14,0“) oder je Baufenster
   * verschiedene Höhen festsetzt; heightM bleibt das Höchstmaß, mit dem verglichen wird
   */
  heightMinM?: number;
  heightRef?: BplanHeightRef;
  buildingMode?: BplanBuildingMode;
  houseTypes?: BplanHouseTypes;
  roof?: BplanRoof;
  /** Dachneigung (°), z. B. „30–45“ */
  roofPitch?: string;
  /** Baugrenzen bzw. Baulinien sind im Plan festgesetzt (Geometrie folgt in Stufe 4) */
  buildingLines?: boolean;
  /** Sonstiges aus dem Textteil (Stellplätze, Begrünung, Lärm, geförderter Wohnungsbau) */
  note?: string;
}

/** Planunterlage (hochgeladen über /file-upload/upload); Adressen löst der Server beim Lesen auf */
export interface BplanFile {
  fileId: string;
  name: string;
  /** vom Server: Seitenbilder (PDF) bzw. das Bild selbst */
  urls?: string[];
  /** vom Server: Original zum Herunterladen */
  url?: string;
  type?: 'pdf' | 'image';
}

/** Zustimmung der Gemeinde nach § 36a BauGB (Dok. 75 §4.5): Eingang des Ersuchens und Verlauf, für den Fristenrechner */
export interface BplanConsent {
  /** Eingang des Ersuchens bei der Gemeinde (JJJJ-MM-TT) */
  requestedAt?: string;
  /** Dauer einer Öffentlichkeitsbeteiligung in Tagen (0–31); verlängert die Frist */
  participationDays?: number;
  /** Bedingungen bzw. Anforderungen der Gemeinde in Stichworten */
  conditions?: string;
}

/**
 * Lage der Planzeichnung (Dok. 75 §5): Abbildung Blatt ↔ Gelände aus der Einpassung an den Flurstücksgrenzen.
 * Geländepunkt (Meter Ost e, Nord n um `origin`) → Blatt in Metern ab oben links: erst (e·k, −n·k), dann um `rot` Grad drehen,
 * dann um (ox, oy) verschieben; Meter je PDF-Punkt = scale · 0,0254 / 72.
 */
export interface BplanGeoref {
  fileId: string;
  page: number;
  /** Maßstabszahl laut Plankopf (500 für 1:500) */
  scale: number;
  origin: [number, number];
  ox: number;
  oy: number;
  rot: number;
  k: number;
  /** Seitengröße in PDF-Punkten */
  sheet: { w: number; h: number };
  /** nur dieser Ausschnitt (PDF-Punkte ab oben links) passt: Teilblatt einer Collage aus mehreren Scans */
  crop?: { x: number; y: number; w: number; h: number };
}

/** Baufenster (überbaubare Fläche) aus der Planzeichnung: Ring in Länge/Breite, Fläche in m² */
export interface BplanWindow {
  ring: [number, number][];
  area: number;
}

export interface BplanRecord {
  /** Plan laut Dienst bzw. Eingabe, z. B. „Dresden-Seidnitz/Tolkewitz Nr. 3038“ */
  planName?: string;
  /** Stand im Wortlaut (in Kraft getreten, Öffentliche Auslegung …) und Datum (TT.MM.JJJJ) */
  stage?: string;
  date?: string;
  /** maßgebliche Fassung der BauNVO (Jahr), z. B. „1990“ */
  baunvo?: string;
  zones: BplanZone[];
  /** das für das Grundstück maßgebliche Baugebiet (BplanZone.id) */
  activeZoneId?: string;
  files: BplanFile[];
  consent?: BplanConsent;
  /** Lage der Planzeichnung, wenn sie belastbar eingepasst werden konnte */
  georef?: BplanGeoref;
  /** vom Nutzer übernommene Baufenster; der Vergleich prüft, welcher Teil des Entwurfs darin liegt */
  windows?: BplanWindow[];
  /** 'xplan' = Baufenster aus amtlicher XPlanung-Geometrie (Dok. 121), sonst aus der eingepassten Zeichnung */
  windowsOrigin?: 'xplan' | 'drawing';
  updatedAt?: string;
}

/** von anderen Nutzern für denselben Plan bestätigte Werte (Dok. 75 Entscheidung 9.1): nur Werte, keine Dateien, keine Notizen */
export interface BplanShared {
  planName?: string;
  stage?: string;
  date?: string;
  baunvo?: string;
  zones: BplanZone[];
  updatedAt: string;
}

export interface BplanResponse {
  record: BplanRecord | null;
  /** nur, wenn der Dienst am Grundstück einen Plan nennt und dafür bestätigte Werte vorliegen */
  shared?: BplanShared | null;
}

export const BPLAN_LIMITS = { zones: 12, files: 8, name: 120, note: 600, windows: 60, windowPoints: 200 } as const;
