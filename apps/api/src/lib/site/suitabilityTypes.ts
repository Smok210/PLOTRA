// Eignungsprofil (Dok. 60, Stufen 1–3, Nutzerentscheidungen 19.11.2026): Datenvertrag zwischen Server und Browser.
// Diese Datei ist die verbindliche Schnittstelle; apps/web src/lib/workspace/suitabilityTypes.ts spiegelt sie wortgleich.
//
// Entscheidungen: drei Wohnprofile (A); Gewichte sichtbar, in Stufe 1 nicht änderbar (B); Name „Eignungsprofil“ (E); Gesamtnote nur
// mit Profil, ausreichender Datenbasis und ohne ungeprüften Ausschlussgrund (F); kein Markt-Teilbereich (D).
// Stufe 2: Planungsrecht und Baupotenzial als vierter, gewichteter Teilbereich; Lärm mit lauter und ruhiger Seite; Prüfliste
// Grundstück (Status offen / geprüft / Problem, „Problem“ sperrt wie ein Ausschlussgrund); Berichtsblatt „Eignungsprofil“.
// Stufe 3: Besonnung des Baufelds (21.3./21.12.), Schulweg-Sicherheit (Querungen von Hauptstraßen, Familie), ÖPNV-Takt (GTFS).
// Stufe 4: Denkmal aus Landesdiensten weiterer Länder, Störfall auch Hamburg und Saarland, Bergbau/Altbergbau Sachsen (Kriterium mining).
// Stufe 5 (ohne Markt – der braucht eine lizenzierte Quelle): Profile „Büro / Gewerbe“ und „Mischnutzung“, Gastronomie, Steigung auf
// den Alltagswegen (Senioren), Straßenanbindung und Erdgeschoss-Frequenz; Gewichte je Projekt und Profil änderbar (Entscheidung B,
// Kennzeichnung „angepasste Gewichtung“ in Reiter und Bericht).
// Markt (Entscheidung D, Nutzerentscheidung 19.11.: zunächst nur kostenlose Quellen): Kennzahlen ohne Note, nicht in der Gewichtung –
// Bodenrichtwert (BORIS) und Zensus 2022 (Nettokaltmiete, Leerstand, Eigentümerquote, Wohnungsgröße) mit Vergleichswerten.
//
// Der Server rechnet alle Profile auf einmal (wenige Millisekunden); der Browser zeigt das gewählte. Texte setzt der Browser
// (Kennungen statt Sätze), nur Quellennamen kommen als Eigennamen vom Server.

/** Version des Verfahrens (Kurven, Gewichte, Kriterien); steht in der Antwort, damit Bericht und Vergleich sie nennen können */
export const SUITABILITY_REVISION = 5;

export type SuitabilityProfileId = 'family' | 'compact' | 'senior' | 'office' | 'mixed';
export const SUITABILITY_PROFILE_IDS: readonly SuitabilityProfileId[] = ['family', 'compact', 'senior', 'office', 'mixed'];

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
  // Stufe 3: Schulweg-Sicherheit (Querungen auf dem Weg zur Grundschule), ÖPNV-Takt (Abfahrten 7–9 Uhr im 10-Minuten-Gebiet)
  | 'school_route'
  | 'transit_frequency'
  // Stufe 5: Gastronomie (Anzahl bis 500 m Gehweg), Steigung auf den Alltagswegen (Senioren), Straßenanbindung (Büro),
  // Erdgeschoss-Frequenz (Front an Hauptachsen, Mischnutzung)
  | 'gastro'
  | 'gradient'
  | 'road_access'
  | 'ground_floor'
  // Umwelt
  | 'noise_lden'
  | 'noise_lnight'
  | 'green_share'
  // Stufe 3: Besonnung des Baufelds (Anteil der Fläche mit mindestens 4 h am 21.3. bzw. 2 h am 21.12.)
  | 'sun_march'
  | 'sun_winter'
  // Risiken und Bindungen
  | 'flood'
  | 'heavy_rain'
  | 'radon'
  | 'seveso'
  | 'nature'
  | 'water_protection'
  | 'monument'
  // Stufe 4: Bergbau/Altbergbau (Sachsen: Hohlraumkarte, Berechtsamskarte, Bergaufsicht des Oberbergamts)
  | 'mining'
  | 'contamination'
  // Planungsrecht und Baupotenzial (Stufe 2)
  | 'planning_basis'
  | 'floor_area'
  | 'plot_compactness'
  | 'plot_width'
  | 'plot_angle'
  | 'frontage'
  | 'access';

/**
 * m: Netzentfernung, Abstand bzw. Länge · db: dB(A) · share: Anteil 0–1 · count: Anzahl · depth: Wassertiefe in m · index:
 * Radonpotenzial · ratio: Verhältniszahl (GFZ) · deg: Winkel in Grad · class: Klasse (valueClass) · perhour: Abfahrten je Stunde ·
 * percent: Steigung in %
 */
export type CriterionUnit = 'm' | 'db' | 'share' | 'count' | 'depth' | 'index' | 'ratio' | 'deg' | 'class' | 'perhour' | 'percent';

/**
 * Warum ein Wert fehlt: pending = wird noch berechnet bzw. abgefragt · no-site-map = kein Standort-Plan (keine Plan-Datei, kein
 * Grundstück) · service-off = Umweltdienste auf diesem Server abgeschaltet · service-failed = Dienst nicht erreichbar · not-in-state =
 * für dieses Land gibt es keinen angebundenen Dienst · no-answer = Dienst ohne Aussage für den Ort · not-available = in PLOTRA
 * noch keine Quelle (z. B. Altlasten) · no-massing = in der Variante noch kein Baukörper (keine BGF) · no-plot = kein Grundstück ·
 * no-crossing-data = Plan-Datei noch ohne Querungshilfen (vor dem Neuaufbau) · no-timetable = keine Fahrplandatei (GTFS) auf dem
 * Server · no-buildings = keine Umgebungsgebäude (weder im Projekt noch in der Plan-Datei) für die Besonnung · partial-coverage = der
 * Landesdienst erfasst nur einen Teil des Landes bzw. der Objekte (Stufe 4, Denkmal): kein Treffer ist keine Freigabe ·
 * no-gastro-data = Ziel-Datei (pois.sqlite) noch ohne Gastronomie (vor dem Neuaufbau, Stufe 5) · no-access = Zugang zu einer
 * anmeldepflichtigen Quelle auf dem Server nicht eingerichtet (Markt: Zensus-Datenbank)
 */
export type MissingReason =
  | 'pending'
  | 'no-site-map'
  | 'service-off'
  | 'service-failed'
  | 'not-in-state'
  | 'no-answer'
  | 'not-available'
  | 'no-massing'
  | 'no-plot'
  | 'no-crossing-data'
  | 'no-timetable'
  | 'no-buildings'
  | 'partial-coverage'
  | 'no-gastro-data'
  | 'no-access';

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

/** eine Seite des Grundstücks beim Lärm: Messwert (dB(A)), unter der Kartierungsschwelle, Note der Kurve */
export interface CriterionSide {
  value: number;
  below?: boolean;
  score: number;
}

export interface SuitabilityCriterion {
  id: CriterionId;
  /** Gewicht im Teilbereich, auf 100 je Teilbereich normiert (Standard bzw. angepasst) */
  weight: number;
  /** Standardgewicht des Profils (Stufe 5) */
  defaultWeight: number;
  /** eingegebenes Gewicht vor dem Normieren (= Standard ohne Anpassung); 0 nimmt das Kriterium aus der Note */
  inputWeight: number;
  unit: CriterionUnit;
  /** Messwert in `unit`; null ohne Wert (fehlende Daten oder kein Ziel im Ausschnitt, siehe `missing` / `valueClass`) */
  value: number | null;
  /** Wert unter der Kartierungsschwelle (Lärm: `value` ist die Schwelle, gemeint ist „unter …“) */
  below?: boolean;
  /**
   * Lärm (Stufe 2): laute Seite (= `value`) und ruhige Seite des Grundstücks mit eigener Note; `score` = loudShare × laut +
   * (1 − loudShare) × ruhig. Fehlt, wenn die ruhige Seite nicht gemessen werden konnte (dann zählt nur die laute Seite).
   */
  sides?: { loud: CriterionSide; quiet: CriterionSide; loudShare: number };
  /**
   * Klasse: flood designated | hq100-open (HQ100, Festsetzung unbekannt) | hq100 | extreme | none · nature nsg | natura2000 | none ·
   * water_protection zone-1-2 | zone-unknown | zone-3 | none · monument monument | area | none · mining cavity (Hohlraum, Grubenbaue,
   * Sperrbereich am Grundstück) | restriction (Baubeschränkungsgebiet) | operation (aktiver Hauptbetriebsplan in der Nähe) | permit
   * (Bewilligung/Bergwerkseigentum am Grundstück) | none · seveso none (kein Betriebsbereich im
   * Umkreis 3 km) · radon precaution (Radonvorsorgegebiet) · heavy_rain none (keine Fläche ≥ 10 cm) · Lage: none-in-area (kein Ziel
   * im Ausschnitt von 1,6 km) · planning_basis b-plan (§ 30) | inner (§ 34) | outer (§ 35) | unknown · access local | collector |
   * arterial | service | none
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
  /**
   * Zusatzangaben: Lärm coverage ('agglomeration' | 'major-sources'), quietDistance (m zwischen lauter und ruhiger Messstelle),
   * quietMissing; Seveso name, guidance (Achtungsabstand laut Land, m); Stufe 4: monument name (Treffer, „; “-getrennt), mining name,
   * operationM (m zum nächsten aktiven Hauptbetriebsplan); Haltestelle kind; floor_area gfa (m²), grz, units; plot_width depth (m), area (m²); frontage/access
   * street (Name der Zufahrtsstraße); Stufe 3: school_route secured, unsecured, signals, marked, island (Anzahl je Hilfe),
   * securedPenalty (Abzug je gesicherter Querung), streets (gequerte Hauptstraßen, kommagetrennt); transit_frequency bus, tram,
   * subway, rail, other (Abfahrten je Stunde), lines_<Verkehrsmittel> (Liniennamen, kommagetrennt), stops (Stationen), refDate
   * (Stichtag JJJJ-MM-TT), method ('isochrone' 10-Minuten-Gebiet | 'air' Luftlinie mit Umwegfaktor); sun_march/sun_winter
   * meanHours, minHours (Schwelle), freeHours (ohne Verschattung möglich), points, spacing (m), buildings, basis ('context' |
   * 'plan'); Stufe 5: gastro walkM (Gehweg-Grenze); gradient grade_<Ziel>, climb_<Ziel> (Ziele gp, pharmacy, supermarket, stop:
   * steilstes 50-m-Stück in %, Anstieg in m), worst (Ziel mit der größten Steigung), climb (größter Anstieg), window (m);
   * road_access name (Hauptstraße); ground_floor arterial, collector (Front in m), axes (Hauptachsen am Grundstück), street …
   */
  note?: Record<string, string | number>;
}

export interface SuitabilitySubArea {
  id: SubAreaId;
  /** Gewicht in der Gesamtnote, auf 100 normiert (Summe der vier Teilbereiche 100) */
  weight: number;
  defaultWeight: number;
  inputWeight: number;
  /** Teilnote 0–100; null ohne Daten */
  score: number | null;
  /** gewichteter Anteil der Kriterien mit echten Daten (0–1) */
  dataBasis: number;
  /** Datenbasis unter 70 %: Teilnote grau, „vorläufig“ */
  provisional: boolean;
  criteria: SuitabilityCriterion[];
}

/** Grund, warum keine Gesamtnote erscheint (Reihenfolge = Vorrang in der Anzeige) */
export type SuitabilityBlock =
  | { reason: 'exclusion'; criterion: CriterionId }
  | { reason: 'checklist'; item: ChecklistItemId }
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
  /** Gewichte am Projekt angepasst (Entscheidung B): Kennzeichnung „angepasste Gewichtung“ in Reiter und Bericht */
  customWeights: boolean;
}

/* ---------------- Gewichte je Projekt (Stufe 5, Entscheidung B) ---------------- */

/** Eingabegrenzen je Gewicht (ganze Zahlen); je Ebene muss mindestens ein Gewicht über 0 liegen */
export const WEIGHT_MIN = 0;
export const WEIGHT_MAX = 100;
/** Schritt der Knöpfe im Reiter */
export const WEIGHT_STEP = 5;

/** angepasste Gewichte eines Profils (Eingabewerte vor dem Normieren); fehlende Einträge = Standard */
export interface SuitabilityWeights {
  subAreas?: Partial<Record<SubAreaId, number>>;
  criteria?: Partial<Record<CriterionId, number>>;
}

/* ---------------- Prüfliste Grundstück (Konzept §4.3, Stufe 2) ---------------- */

export type ChecklistItemId =
  | 'soil'
  | 'groundwater'
  | 'easements'
  | 'land_register'
  | 'preemption'
  | 'charges'
  | 'water_supply'
  | 'sewage'
  | 'power'
  | 'district_heating'
  | 'telecom'
  | 'contamination'
  | 'ordnance';
/** Reihenfolge der Anzeige (gruppiert: Boden, Rechte und Beiträge, Medien, Auskünfte) */
export const CHECKLIST_ITEM_IDS: readonly ChecklistItemId[] = [
  'soil', 'groundwater', 'easements', 'land_register', 'preemption', 'charges', 'water_supply', 'sewage', 'power', 'district_heating', 'telecom', 'contamination', 'ordnance',
];
export type ChecklistGroup = 'ground' | 'legal' | 'utilities' | 'authorities';
export const CHECKLIST_GROUP: Record<ChecklistItemId, ChecklistGroup> = {
  soil: 'ground',
  groundwater: 'ground',
  easements: 'legal',
  land_register: 'legal',
  preemption: 'legal',
  charges: 'legal',
  water_supply: 'utilities',
  sewage: 'utilities',
  power: 'utilities',
  district_heating: 'utilities',
  telecom: 'utilities',
  contamination: 'authorities',
  ordnance: 'authorities',
};
export type ChecklistStatus = 'open' | 'checked' | 'problem';
/** höchste Länge der Notiz (Zeichen) */
export const CHECKLIST_NOTE_MAX = 280;

/**
 * Punkt der Prüfliste (je Projekt und Variante). „problem“ sperrt die Gesamtnote wie ein Ausschlussgrund, bis der Status geändert
 * wird. `criterion`: derselbe Sachverhalt wie ein Kriterium – Altlastenauskunft = fehlende Auskunft beim Kriterium „Altlasten“
 * (nur eine Stelle: „geprüft“ hier hebt auch die Sperre „Altlastenauskunft fehlt“ auf).
 */
export interface SuitabilityChecklistItem {
  id: ChecklistItemId;
  group: ChecklistGroup;
  status: ChecklistStatus;
  note?: string;
  updatedAt?: string;
  updatedBy?: string;
  criterion?: CriterionId;
  /** offen sperrt die Gesamtnote (fehlende Auskunft zu einem möglichen Ausschlussgrund) */
  blocksWhenOpen?: boolean;
}

/** Stand der Eingaben: Standort-Plan, Umweltdaten am Grundstück, Standortanalyse (Schutzgebiete, Denkmal) */
export type InputState = 'ready' | 'running' | 'unavailable' | 'off' | 'failed';

/**
 * API
 *   GET /api/suitability/:projectId?scenario=<evaluationId>            → SuitabilityResponse (stößt fehlende Eingaben an)
 *   PUT /api/suitability/:projectId/profile                            ← SuitabilityProfileBody → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/marks?scenario=<evaluationId>      ← SuitabilityMarkBody → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/checklist?scenario=<evaluationId>  ← SuitabilityChecklistBody → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/report                             ← SuitabilityReportBody → SuitabilityResponse (Schreibrecht)
 *   PUT /api/suitability/:projectId/weights                            ← SuitabilityWeightsBody → SuitabilityResponse (Schreibrecht)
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
  /** Prüfliste der Variante (alle Punkte in CHECKLIST_ITEM_IDS-Reihenfolge, auch offene ohne Eintrag) */
  checklist: SuitabilityChecklistItem[];
  /** Berichtsblatt „Eignungsprofil“ in den Präsentationsblättern (am Projekt, für alle gleich) */
  report: boolean;
  /** `report` wurde am Projekt ausdrücklich gewählt (PUT /report); sonst gilt die Berichtsvorlage des Modus (Dok. 61 §5.4) */
  reportChosen?: boolean;
  /** Markt-Kennzahlen ohne Note (fehlt ohne Grundstück) */
  market?: SuitabilityMarket;
  computedAt: string;
}

/* ---------------- Markt (Konzept §4.6, Entscheidung D: Kennzahlen ohne Note) ---------------- */

/**
 * Bodenrichtwert · Nettokaltmiete · Leerstandsquote · marktaktive Leerstandsquote · Eigentümerquote · Wohnfläche je Wohnung (Zensus 2022)
 * · Kreiswerte aus INKAR (BBSR): Angebotsmiete (Wiedervermietung) · Neubauwohnungen je 1.000 Einwohner · Bevölkerungsentwicklung
 * 5 Jahre · prognostizierte Bevölkerungsentwicklung 2022–2040 · monatliches Haushaltseinkommen je Einwohner
 */
export type MarketFigureId =
  | 'land_value'
  | 'rent'
  | 'vacancy'
  | 'market_vacancy'
  | 'owner_share'
  | 'flat_size'
  | 'offer_rent'
  | 'completions'
  | 'pop_change'
  | 'pop_forecast'
  | 'income';
export const MARKET_FIGURE_IDS: readonly MarketFigureId[] = ['land_value', 'rent', 'vacancy', 'market_vacancy', 'owner_share', 'flat_size', 'offer_rent', 'completions', 'pop_change', 'pop_forecast', 'income'];

/** eur_sqm: €/m² · share: Anteil 0–1 · sqm: m² · per_1000: je 1.000 Einwohner · change: Veränderung als Anteil (0,015 = +1,5 %) · eur_month: € je Monat */
export type MarketUnit = 'eur_sqm' | 'share' | 'sqm' | 'per_1000' | 'change' | 'eur_month';

/**
 * Vergleichswert: region = 10-km-Gitterzelle des Zensus um das Grundstück · municipality / district = Gemeinde bzw. Kreis des
 * Grundstücks (Zensus-Datenbank, nur mit Zugang auf dem Server) · germany = Bundeswert (Zensus-Datenbank, sonst nur, wo
 * veröffentlicht und geprüft; INKAR: Bundeswert derselben Ausgabe)
 */
export interface MarketCompare {
  level: 'region' | 'municipality' | 'district' | 'germany';
  value: number;
}

/**
 * Kennzahl ohne Note. Zensus: `value` = 100-m-Zelle des Grundstücks, `km` = 1-km-Zelle (Viertel); geheimgehaltene oder leere Zellen
 * fehlen (null), nicht 0. Bodenrichtwert: `value` = Zone am Grundstück, Zusatz in `note` (year, changePa – mittlere Änderung je Jahr
 * 0–1 –, use, zone). `missing`, wenn weder Grundstück noch Viertel einen Wert haben. INKAR (`scope` 'district'): `value` = Wert
 * des Kreises, `note.year` = Jahrgang, `note.period` = Zeitraum („2018–2023“, „2022–2040“).
 */
export interface MarketFigure {
  id: MarketFigureId;
  unit: MarketUnit;
  value: number | null;
  km?: number | null;
  /** 'district': `value` gilt für den Kreis, nicht für das Grundstück */
  scope?: 'district';
  compare: MarketCompare[];
  missing?: MissingReason;
  source: CriterionSource | null;
  note?: Record<string, string | number>;
}

/** Quelle mit Lizenz für die Namensnennung (Reiter und Bericht) */
export interface MarketSource {
  id: string;
  name: string;
  attribution: string;
  license: string;
  stand?: string;
  url?: string;
}

/**
 * Gemeinde und Kreis am Grundstück (BKG VG250): Schlüssel (Gemeinde: ARS 12 Stellen, Kreis: 5 Stellen) und Name; `cityDistrict`:
 * kreisfreie Stadt (Gemeinde = Kreis). `compareMissing`: warum Gemeinde- und Kreiswerte der Zensus-Datenbank fehlen (no-access =
 * Zugang auf dem Server nicht eingerichtet). `missing`: Gemeinde/Kreis nicht bestimmbar.
 */
export interface MarketArea {
  municipality?: { key: string; name: string };
  district?: { key: string; name: string };
  cityDistrict?: boolean;
  compareMissing?: MissingReason;
  missing?: MissingReason;
}

export interface SuitabilityMarket {
  figures: MarketFigure[];
  sources: MarketSource[];
  area?: MarketArea;
}

export interface SuitabilityProfileBody {
  profile: SuitabilityProfileId;
}

export interface SuitabilityMarkBody {
  criterion: CriterionId;
  kind: 'found' | 'missing';
  checked: boolean;
}

export interface SuitabilityChecklistBody {
  item: ChecklistItemId;
  status: ChecklistStatus;
  /** fehlt = Notiz unverändert; leer = Notiz löschen */
  note?: string;
}

export interface SuitabilityReportBody {
  report: boolean;
}

/**
 * Gewichte eines Profils setzen: angegebene Einträge ersetzen die gespeicherten (Eingabewerte, ganze Zahlen 0–100), `reset` stellt
 * den Standard wieder her. Gleichen alle Werte dem Standard, wird nichts gespeichert (keine Kennzeichnung).
 */
export interface SuitabilityWeightsBody {
  profile: SuitabilityProfileId;
  subAreas?: Partial<Record<SubAreaId, number>>;
  criteria?: Partial<Record<CriterionId, number>>;
  reset?: boolean;
}
