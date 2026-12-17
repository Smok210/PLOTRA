// Standortanalyse (Dok. 56 §4): Datenmodell. Jeder Wert trägt seine Quelle (Name, Lizenz, Stand) und die Methode, damit die
// Namensnennung (dl-de/by, ODbL) automatisch auf Panel und Berichtsseite steht. Werte sind orientierend und ersetzen weder
// Gutachten noch Planungsauskunft.

export type LonLat = [number, number];

export interface SiteSource {
  id: string;
  name: string;
  attribution: string;
  license: string;
  stand?: string;
  url?: string;
}

/** Themen der Erreichbarkeit */
export type PoiGroup = 'education' | 'supply' | 'mobility' | 'leisure' | 'green';

export type PoiCategory =
  | 'kita'
  | 'primary_school'
  | 'secondary_school'
  | 'supermarket'
  | 'bakery'
  | 'drugstore'
  | 'pharmacy'
  | 'gp'
  | 'doctor'
  | 'hospital'
  | 'rail'
  | 'tram'
  | 'bus'
  | 'carsharing'
  | 'playground'
  | 'sport'
  | 'culture'
  /** Stufe 5 (Eignungsprofil): Restaurant, Café, Imbiss, Bar, Kneipe (amenity=restaurant/cafe/fast_food/bar/pub) */
  | 'gastro'
  | 'park'
  | 'forest'
  | 'water';

export interface Poi {
  name?: string;
  /** Lage (bei Flächen: nächster Randpunkt bzw. Mitte) */
  at: LonLat;
  /** Luftlinie vom Grundstück (m); 0 = Grundstück liegt in der Fläche */
  distance: number;
  /** Fläche in ha (Park, Wald, Gewässer) */
  areaHa?: number;
  detail?: string;
}

export interface PoiTopic {
  category: PoiCategory;
  group: PoiGroup;
  /** nächstes Ziel; fehlt, wenn im Suchradius keins liegt */
  nearest?: Poi;
  /** Anzahl im Umkreis 500 m / 1000 m (Luftlinie) */
  within500: number;
  within1000: number;
  /** die nächsten (höchstens 5) */
  items: Poi[];
}

export interface Accessibility {
  /** Suchradius (m) */
  radius: number;
  method: 'airline';
  /**
   * Bezug der Luftlinien: 'plot-edge' = vom Rand des Grundstücks (wie im Standort-Plan, 0 = im bzw. am Grundstück); fehlt =
   * vom Mittelpunkt des Flurstücks (ältere Ergebnisse, Overpass ohne Grundstück).
   */
  reference?: 'plot-edge';
  topics: PoiTopic[];
  /** Anteil Grün- und Waldflächen im Umkreis von 300 m (0–1) */
  greenShare300?: number;
  source: SiteSource;
}

/** Zensus-2022-Werte einer Gitterzelle */
export interface ZensusCell {
  population?: number;
  rentPerSqm?: number;
  meanAge?: number;
  shareUnder18?: number;
  share65plus?: number;
  vacancy?: number;
  householdSize?: number;
  livingSpacePerPerson?: number;
  ownerShare?: number;
}

export interface Demography {
  /** 100-m-Zelle des Grundstücks */
  cell: ZensusCell;
  /** 1-km-Zelle (Viertel) */
  km: ZensusCell;
  stand: string;
  source: SiteSource;
}

export interface LandValue {
  /** Bodenrichtwert in €/m² */
  value: number;
  year: number;
  stand: string;
  /** Art der Nutzung, z. B. „gewerbliche Baufläche“, „W – Wohnbaufläche“ */
  use?: string;
  /** Entwicklungszustand, z. B. „Baureifes Land“ */
  development?: string;
  /** wertrelevante Geschossflächenzahl */
  wgfz?: string;
  /** beitragsrechtlicher Zustand */
  contribution?: string;
  /** Sanierungs- oder Entwicklungsgebiet */
  redevelopment?: string;
  zone?: string;
  committee?: string;
  /** Umrechnungskoeffizienten / Bodenrichtwertdokument */
  link?: string;
}

export interface LandValues {
  current?: LandValue;
  /** Zeitreihe am Grundstück, ältester Jahrgang zuerst */
  series: { year: number; value: number }[];
  /** mittlere jährliche Änderung über die Zeitreihe (Anteil, 0.04 = +4 % p. a.) */
  changePa?: number;
  source: SiteSource;
  /** kein Bodenrichtwertdienst für das Land angebunden */
  unavailable?: boolean;
  /** amtliches Auskunftsportal des Landes (zum Nachsehen, auch ohne offenen Dienst) */
  portal?: { name: string; url: string };
  /** BORIS-D an diesem Punkt (Ansicht) */
  viewUrl?: string;
  /** eigene Eingabe im Projekt; `current` ist dann dieser Wert, `official` der abgefragte */
  manual?: ManualLandValue;
  official?: LandValue;
}

/** selbst eingetragener Bodenrichtwert (aus dem Landesportal, einem Gutachten o. Ä.) */
export interface ManualLandValue {
  value: number;
  /** Stichtag, z. B. „01.01.2026“ */
  stand?: string;
  use?: string;
  wgfz?: string;
  /** Herkunft, z. B. „BORIS-Bayern, Zone 123“ */
  source?: string;
  note?: string;
  enteredBy?: string;
  enteredAt: string;
}

export interface PlanningHit {
  layerId: string;
  layerName: string;
  group: 'planning' | 'protection' | 'environment' | 'value';
  /** Kurztext, z. B. Planname oder Gebietsart */
  label: string;
  details: { key: string; value: string }[];
  /** Teilebene laut Antwort des Dienstes (z. B. Berlin b_bp_fs = festgesetzt, a_bp_iv = im Verfahren) */
  sublayer?: string;
  /** Bebauungsplan aus bplanSources: Stand laut Attributen des Plans */
  status?: 'in-force' | 'in-progress';
  /** site: am Schwerpunkt des Grundstücks; part: nur an einer Stelle nahe dem Rand (Teilfläche) */
  share?: 'site' | 'part';
  /** Seite des Plans beim Träger */
  link?: string;
}

export interface Planning {
  hits: PlanningHit[];
  /** geprüfte Ebenen (auch ohne Treffer), für „keine Festsetzung gefunden“ */
  checked: { layerId: string; layerName: string; ok: boolean }[];
  /** planungsrechtliche Einordnung – nur ein Hinweis, keine Auskunft */
  /** noBuildingData: weder Plan-Datei noch Umgebungsgebäude lagen vor – beim nächsten Abruf neu einordnen */
  hint: { paragraph: '30' | '34' | '35' | 'unknown'; reason: string; noBuildingData?: boolean };
  /** für das Land gibt es keine landesweiten Bebauungspläne */
  noBplanData: boolean;
  /** Abdeckung der Bebauungsplan-Dienste am Ort: complete = kein Treffer heißt „kein Bebauungsplan“; partial = kein Treffer ist keine Aussage */
  bplanCoverage?: 'complete' | 'partial' | 'none';
  /** Quellen der Bebauungsplan-Dienste, die geantwortet haben */
  bplanSources?: { id: string; attribution: string; license: string }[];
}

export interface SiteAnalysis {
  revision: number;
  at: LonLat;
  computedAt: string;
  accessibility?: Accessibility;
  demography?: Demography;
  landValues?: LandValues;
  planning?: Planning;
  /** Teile, die nicht geladen werden konnten (Dienst nicht erreichbar) */
  failed: ('accessibility' | 'demography' | 'landValues' | 'planning')[];
  /** Teile, die noch geladen werden (Zwischenstand: die schnellen Teile sind schon da) */
  pending?: ('accessibility' | 'demography' | 'landValues' | 'planning')[];
  sources: SiteSource[];
  /**
   * Grundstück (siteMap.ts SitePlot.hash), auf das sich die Luftlinien der Erreichbarkeit beziehen. Ändert sich das Grundstück
   * (Grenze, Variante), wird nur die Erreichbarkeit aus der eigenen OSM-Datei neu bezogen.
   */
  plotHash?: string;
  /**
   * Grundstück, an dem die Planung (Bebauungspläne, Schutzgebiete) abgefragt wurde; '' = ohne Grundstück am Projektmittelpunkt.
   * Fehlt der Wert oder passt er nicht mehr zum Grundstück, wird nur die Planung neu abgefragt (index.ts planningStale).
   */
  planningPlot?: string;
}

/** Abhängigkeiten (in Tests ersetzt: nie Live-Dienste in Tests) */
export interface SiteDeps {
  fetch: (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
  timeoutMs: number;
}
