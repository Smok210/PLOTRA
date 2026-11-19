// Eignungsprofil (Dok. 60, Stufe 1, Nutzerentscheidung 19.11.2026): Datenvertrag zwischen Server und Browser.
// Diese Datei ist die verbindliche Schnittstelle; apps/web src/lib/workspace/suitabilityTypes.ts spiegelt sie wortgleich.
//
// Entscheidungen: drei Wohnprofile (A); Gewichte sichtbar, in Stufe 1 nicht änderbar (B); Name „Eignungsprofil“ (E); Gesamtnote nur
// mit Profil, ausreichender Datenbasis und ohne ungeprüften Ausschlussgrund (F); kein Markt-Teilbereich (D). Planungsrecht und
// Baupotenzial folgen in Stufe 2 (Zeile ohne Note, nicht gewichtet).
//
// Der Server rechnet alle drei Profile auf einmal (wenige Millisekunden); der Browser zeigt das gewählte. Texte setzt der Browser
// (Kennungen statt Sätze), nur Quellennamen kommen als Eigennamen vom Server.

/** Version des Verfahrens (Kurven, Gewichte, Kriterien); steht in der Antwort, damit Bericht und Vergleich sie nennen können */
export const SUITABILITY_REVISION = 1;

export type SuitabilityProfileId = 'family' | 'compact' | 'senior';
export const SUITABILITY_PROFILE_IDS: readonly SuitabilityProfileId[] = ['family', 'compact', 'senior'];

export type SubAreaId = 'location' | 'environment' | 'risks' | 'planning';

export type CriterionId =
  // Lage und Erreichbarkeit (Netzentfernung zu Fuß vom Grundstücksrand)
  | 'kita'
  | 'primary_school'
  | 'playground'
  | 'park'
  | 'supermarket'
  | 'stop'
  | 'rail_tram'
  | 'supply_mix'
  | 'gp'
  | 'pharmacy'
  | 'doctor'
  | 'culture'
  | 'carsharing'
  // Umwelt
  | 'noise_lden'
  | 'noise_lnight'
  | 'green_share'
  // Risiken und Bindungen
  | 'flood'
  | 'heavy_rain'
  | 'radon'
  | 'seveso'
  | 'nature'
  | 'water_protection'
  | 'monument'
  | 'contamination';

/** m: Netzentfernung bzw. Abstand · db: dB(A) · share: Anteil 0–1 · count: Anzahl · depth: Wassertiefe in m · index: Radonpotenzial · class: Klasse (valueClass) */
export type CriterionUnit = 'm' | 'db' | 'share' | 'count' | 'depth' | 'index' | 'class';

/**
 * Warum ein Wert fehlt: pending = wird noch berechnet bzw. abgefragt · no-site-map = kein Standort-Plan (keine Plan-Datei, kein
 * Grundstück) · service-off = Umweltdienste auf diesem Server abgeschaltet · service-failed = Dienst nicht erreichbar · not-in-state =
 * für dieses Land gibt es keinen angebundenen Dienst · no-answer = Dienst ohne Aussage für den Ort · not-available = in PLOTRA
 * noch keine Quelle (z. B. Altlasten)
 */
export type MissingReason = 'pending' | 'no-site-map' | 'service-off' | 'service-failed' | 'not-in-state' | 'no-answer' | 'not-available';

export interface CriterionSource {
  id: string;
  /** Eigenname des Dienstes bzw. der Datei (nicht übersetzt) */
  name: string;
  stand?: string;
}

/**
 * Ausschlussgrund (Konzept §3.3): `found` = Befund am Grundstück; `missing` = ein Kriterium, das Ausschlussgrund sein kann, ist ohne
 * Daten (Gesamtnote „nicht bewertbar“). Beides sperrt die Gesamtnote, bis jemand mit Schreibrecht es als geprüft markiert (je Projekt
 * und Variante gespeichert). Eine Markierung gilt nur für die Art, für die sie gesetzt wurde.
 */
export interface SuitabilityExclusion {
  kind: 'found' | 'missing';
  checked: boolean;
  checkedAt?: string;
  checkedBy?: string;
}

export interface SuitabilityCriterion {
  id: CriterionId;
  /** Gewicht im Teilbereich (Profil, Summe je Teilbereich 100) */
  weight: number;
  unit: CriterionUnit;
  /** Messwert in `unit`; null ohne Wert (fehlende Daten oder kein Ziel im Ausschnitt, siehe `missing` / `valueClass`) */
  value: number | null;
  /** Wert unter der Kartierungsschwelle (Lärm: `value` ist die Schwelle, gemeint ist „unter …“) */
  below?: boolean;
  /**
   * Klasse: flood designated | hq100-open (HQ100, Festsetzung unbekannt) | hq100 | extreme | none · nature nsg | natura2000 | none ·
   * water_protection zone-1-2 | zone-unknown | zone-3 | none · monument monument | area | none · seveso none (kein Betriebsbereich im
   * Umkreis 3 km) · radon precaution (Radonvorsorgegebiet) · heavy_rain none (keine Fläche ≥ 10 cm) · Lage: none-in-area (kein Ziel
   * im Ausschnitt von 1,6 km)
   */
  valueClass?: string;
  /** Teilnote 0–100; null = fehlt (nicht gewichtet) */
  score: number | null;
  /** Beitrag zur Teilnote (Punkte) und höchstmöglicher Beitrag; null bei fehlenden Daten */
  points: number | null;
  maxPoints: number | null;
  /** Kurve als Stützpunkte [Wert, Note], stückweise linear, außerhalb waagrecht; fehlt bei Klassen */
  curve?: [number, number][];
  /** Noten der Klassen (unit 'class' bzw. Zusatzklassen wie radon precaution) */
  classes?: Record<string, number>;
  source: CriterionSource | null;
  missing?: MissingReason;
  exclusion?: SuitabilityExclusion;
  /** nächstes Ziel (Lage): Kennung im Standort-Plan, Name, Gehzeit */
  target?: { poiId: string; name?: string; minutes: number };
  /** passende Ansicht im Standort-Plan */
  link?: 'reach' | 'layers';
  /** Zusatzangaben: Lärm coverage ('agglomeration' | 'major-sources'), Seveso name, Haltestelle kind … */
  note?: Record<string, string | number>;
}

export interface SuitabilitySubArea {
  id: SubAreaId;
  /** Gewicht in der Gesamtnote (Summe 100; Planungsrecht 0) */
  weight: number;
  /** Teilnote 0–100; null ohne Daten bzw. bei `later` */
  score: number | null;
  /** gewichteter Anteil der Kriterien mit echten Daten (0–1) */
  dataBasis: number;
  /** Datenbasis unter 70 %: Teilnote grau, „vorläufig“ */
  provisional: boolean;
  /** folgt in einer späteren Stufe (Planungsrecht und Baupotenzial) */
  later?: boolean;
  criteria: SuitabilityCriterion[];
}

/** Grund, warum keine Gesamtnote erscheint (Reihenfolge = Vorrang in der Anzeige) */
export type SuitabilityBlock =
  | { reason: 'exclusion'; criterion: CriterionId }
  | { reason: 'missing'; criterion: CriterionId }
  | { reason: 'provisional'; subArea: SubAreaId };

export interface SuitabilityProfile {
  id: SuitabilityProfileId;
  subAreas: SuitabilitySubArea[];
  /** Gesamtnote 0–100, nur ohne `blocks` */
  score: number | null;
  /** gewichtete Datenbasis der Teilbereiche (0–1) */
  dataBasis: number;
  blocks: SuitabilityBlock[];
}

/** Stand der Eingaben: Standort-Plan, Umweltdaten am Grundstück, Standortanalyse (Schutzgebiete, Denkmal) */
export type InputState = 'ready' | 'running' | 'unavailable' | 'off' | 'failed';

/**
 * API
 *   GET /api/suitability/:projectId?scenario=<evaluationId>        → SuitabilityResponse (stößt fehlende Eingaben an)
 *   PUT /api/suitability/:projectId/profile                        ← SuitabilityProfileBody → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/marks?scenario=<evaluationId>  ← SuitabilityMarkBody → SuitabilityResponse (Schreibrecht)
 *   Socket-Ereignis an den Projektraum: 'suitabilityUpdated' { projectId } (Umweltdaten fertig, Profil oder Markierung geändert);
 *   außerdem ändern 'siteMapUpdated' und 'siteAnalysisUpdated' die Eingaben.
 */
export interface SuitabilityResponse {
  status: 'ready' | 'running' | 'unavailable';
  reason?: 'no-plot';
  revision: number;
  /** am Projekt gespeichertes Profil (Vorgabe: family) */
  profile: SuitabilityProfileId;
  profiles: Record<SuitabilityProfileId, SuitabilityProfile> | null;
  inputs: { siteMap: InputState; environment: InputState; analysis: InputState };
  computedAt: string;
}

export interface SuitabilityProfileBody {
  profile: SuitabilityProfileId;
}

export interface SuitabilityMarkBody {
  criterion: CriterionId;
  kind: 'found' | 'missing';
  checked: boolean;
}
