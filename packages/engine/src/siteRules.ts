/**
 * Städtebauliche Regeln und Grundstückskontext (Dok. 121 §10/§11, Schritt R1).
 *
 * - `SITE_RULES`: die Regeln aus der Recherche (§10.2) als Tabelle – Kennung, Gruppe, Kostenstufe, Gewicht, Rampe und was die
 *   Regel im Grundstück braucht. Schwellwerte sind Rampen, keine Filter (§10.1: Jurys bewerten relativ); hart bleibt nur das Recht.
 * - `siteContext`: Stufe S0 (§11.3) – einmal je Zone vorgerechnet und gemerkt: Kanten, Auslöser, Nachbarstatistik, Dichte-Vorwahl,
 *   Freiraum-Raster der leeren Zone, Sonnen-Ersatzmaß. Spätere Stufen (S1 in `scorePass`, S2 für die Spitzengruppe) lesen nur
 *   noch daraus.
 *
 * R1 hat noch keine Wirkung auf die Wahl: der Kontext wird gebaut, gemessen und im Prüflauf gezeigt.
 */
import { add, dist, distPointSegment, polygonDistance, distToPolygonBoundary, dot, ensureCCW, interiorAngle, mul, norm, pointInPolygon, polygonArea, sub, type V } from './geometry.js';

/** Zeitmessung in Browser, Worker und Node; die Engine baut ohne DOM- und Node-Typen (tsconfig lib ES2022, types []) */
declare const performance: { now(): number };

// ---------------------------------------------------------------------------------------------------------------------------
// Regeltabelle

/** Kostenstufe (§11.2): S0 je Grundstück, S1 je Layout, S2 Spitzengruppe, S3 Endauswahl */
export type RuleTier = 'S0' | 'S1' | 'S2' | 'S3';
/** Gruppen aus §10.2: Hochpunkt, Straßenkante/Fugen, Freiraum, Höhe/Maßstab, Ordnung, Adresse */
export type RuleGroup = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
/** was eine Regel im Grundstück braucht; fehlt es, kostet die Regel nichts (§11.6) */
export type RuleNeed = 'street' | 'neighbours' | 'trigger' | 'green' | 'dominant' | 'firewall';

export interface SiteRule {
  id: string;
  group: RuleGroup;
  tier: RuleTier;
  /** Gewicht im Score (Malus-Einheiten wie das Zielglied: 0,01 ≈ 1 % Zielabweichung) */
  weight: number;
  /** Rampe: Malus 0 bis `at`, voll bei `at + width` (Einheit je Regel, siehe `unit`) */
  ramp?: { at: number; width: number; unit: string };
  needs: RuleNeed[];
  /** eigene Ableitung (Dok. 121 §10: „[Ableitung]“), kein Wert aus der Quelle */
  derived?: boolean;
  title: string;
}

/**
 * Regeln aus Dok. 121 §10.2. Gewichte sind Startwerte für R2/R3 und werden mit dem Vielfalt-Prüfstand geeicht. S3-Regeln wirken
 * nur auf Anzeige und Begründung.
 */
export const SITE_RULES: readonly SiteRule[] = [
  { id: 'A1', group: 'A', tier: 'S1', weight: 0.03, needs: [], title: 'Hochpunkt nur an einem Auslöser (Spitze, Kreuzung, Ecke zweier Straßen, Platz)' },
  { id: 'A2', group: 'A', tier: 'S1', weight: 0.02, ramp: { at: 0, width: 3, unit: 'Geschosse unter H_n + 3' }, needs: ['neighbours'], derived: true, title: 'Hochpunkt deutlich höher als die Umgebung oder gar nicht' },
  { id: 'A3', group: 'A', tier: 'S1', weight: 0.02, ramp: { at: 0, width: 6, unit: 'm über der Dominante' }, needs: ['dominant'], derived: true, title: 'nicht höher als eine bestehende Dominante im Umkreis von 300 m' },
  { id: 'A4', group: 'A', tier: 'S0', weight: 0, needs: ['neighbours'], derived: true, title: 'kein Hochpunkt im niedrigen, kleinteiligen Bestand (≤ 2 G. Traufe im Mittel: Rolle entfällt)' },
  { id: 'A5', group: 'A', tier: 'S1', weight: 0.02, needs: [], derived: true, title: 'wenige, nicht gleichförmige Hochpunkte (≤ 1 je 1,5 ha)' },
  { id: 'A6', group: 'A', tier: 'S1', weight: 0.01, needs: [], title: 'mehrere Hochpunkte an den Rand, Binnenraum frei' },
  { id: 'A7', group: 'A', tier: 'S3', weight: 0, needs: [], title: 'kein Dauerschatten auf Spielflächen und Plätze' },
  { id: 'A8', group: 'A', tier: 'S1', weight: 0.02, needs: [], title: 'keine radiale Ausrichtung auf einen Hochpunkt' },
  { id: 'A9', group: 'A', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Hochpunkt als Gelenk: im Ensemble an die Raumkanten angebunden, nicht frei daneben (Jury 15.12.2026)' },
  { id: 'B1', group: 'B', tier: 'S1', weight: 0.08, ramp: { at: 0.1, width: 0.3, unit: 'ungefasster Anteil der Straßenlänge' }, needs: ['street'], title: 'Haupt-/Lärmstraße als klare Kante fassen' },
  { id: 'B2', group: 'B', tier: 'S1', weight: 0.01, needs: ['green'], title: 'zum Grün öffnen, aber nicht ausfransen' },
  { id: 'B3', group: 'B', tier: 'S1', weight: 0, needs: ['street'], title: 'offener Block: eigenständige Häuser an der Flucht, Fugen ≥ Abstandsfläche' },
  { id: 'B4', group: 'B', tier: 'S2', weight: 0.01, needs: [], title: 'Fugen mit Ziel (Wunschlinie, Sichtachse)' },
  { id: 'B5', group: 'B', tier: 'S1', weight: 0.06, needs: ['street'], title: 'Ecke zweier Straßen besetzen, nicht öffnen' },
  { id: 'B7', group: 'B', tier: 'S1', weight: 0.06, ramp: { at: 0.1, width: 0.4, unit: 'unbedeckter Anteil der Brandwände der Nachbarn' }, needs: ['firewall'], derived: true, title: 'Brandwand des Nachbarn anbauen, keine sichtbare Brandwand' },
  { id: 'B6', group: 'B', tier: 'S1', weight: 0.01, needs: ['street'], title: 'keine Rückseiten zur Straße; Solitär mit Umgang' },
  { id: 'C1', group: 'C', tier: 'S2', weight: 0.04, ramp: { at: 0.15, width: 0.25, unit: 'Anteil Restfläche (< 12 m breit) an der Freifläche' }, needs: [], derived: true, title: 'Freiraum als positive Figur, keine Restflächen' },
  { id: 'C2', group: 'C', tier: 'S2', weight: 0.02, needs: [], title: 'eine ablesbare gemeinsame Mitte' },
  { id: 'C3', group: 'C', tier: 'S1', weight: 0.01, needs: [], title: 'Hof mit Öffnung zu einem größeren Raum' },
  { id: 'C4', group: 'C', tier: 'S2', weight: 0.03, ramp: { at: 0, width: 0.5, unit: 'Fehlbetrag Hoftiefe / Traufhöhe unter 1,0' }, needs: [], derived: true, title: 'Höfe und Gassen nicht zu eng' },
  { id: 'C5', group: 'C', tier: 'S2', weight: 0.01, needs: [], title: 'hohe Bauteile nicht auf die Südseite des Freiraums' },
  { id: 'C6', group: 'C', tier: 'S2', weight: 0.03, ramp: { at: 0, width: 0.3, unit: 'Anteil Südfassaden ohne Ersatz-Besonnung' }, needs: [], derived: true, title: 'Besonnung DIN EN 17037 (Ersatz: freie Strecke ≥ Faktor × Höhe nach Süden)' },
  { id: 'C8', group: 'C', tier: 'S2', weight: 0.08, needs: [], derived: true, title: 'Freiraum gegliedert: gefasster Hof oder Mitte mit Randräumen, keine gleichwertigen Räume (Nutzer 14.12.2026)' },
  { id: 'C7', group: 'C', tier: 'S1', weight: 0.02, needs: [], title: 'keine dichte, gleichförmige Zeilenschar' },
  { id: 'D1', group: 'D', tier: 'S1', weight: 0.01, needs: [], title: 'einheitliche Grundhöhe, Akzente sparsam' },
  { id: 'D2', group: 'D', tier: 'S1', weight: 0.02, ramp: { at: 2, width: 2, unit: 'Geschosse Unterschied zur Nachbartraufe' }, needs: ['neighbours'], derived: true, title: 'zum Bestand abstaffeln' },
  { id: 'D3', group: 'D', tier: 'S1', weight: 0, needs: [], derived: true, title: 'Platzränder nicht zu niedrig (innerstädtisch ≥ 4 G.)' },
  { id: 'D4', group: 'D', tier: 'S1', weight: 0.01, ramp: { at: 2, width: 1, unit: 'Riegellänge / Median der Nachbarlängen' }, needs: ['neighbours'], derived: true, title: 'Körnung des Bestands aufnehmen' },
  { id: 'D5', group: 'D', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Maßstab: kleine Grundstücke (< 1500 m²) höchstens 5 G., Nachbarhäuser höchstens 2 G. Unterschied (Jury 15.12.2026)' },
  { id: 'E1', group: 'E', tier: 'S1', weight: 0.02, ramp: { at: 2, width: 2, unit: 'Ordnungsrichtungen' }, needs: [], title: 'höchstens zwei bis drei Ordnungsrichtungen' },
  { id: 'E2', group: 'E', tier: 'S0', weight: 0, needs: [], title: 'Neigungen nur entlang realer Fluchten' },
  { id: 'E3', group: 'E', tier: 'S1', weight: 0.02, ramp: { at: 2, width: 2, unit: 'Typologien' }, needs: [], title: 'Vielfalt als Familie' },
  { id: 'E4', group: 'E', tier: 'S1', weight: 0.01, needs: ['street'], title: 'Auftakt am Gebietszugang' },
  { id: 'E5', group: 'E', tier: 'S1', weight: 0.03, ramp: { at: 0, width: 0.5, unit: 'Anteil Häuser ohne gemeinsame Flucht' }, needs: [], derived: true, title: 'Häuser teilen Fluchten untereinander oder mit der Straße (kein Streuen)' },
  { id: 'C11', group: 'C', tier: 'S2', weight: 0.03, needs: [], derived: true, title: 'Grundstück gleichmäßig nutzen: kein Bereich weiter als 25 m von Häusern, außer im gefassten Hof (Jury 15.12.2026)' },
  { id: 'C10', group: 'C', tier: 'S2', weight: 0.02, needs: [], derived: true, title: 'Güte der Mitte: je gefasster und kompakter der größte Raum, desto besser (stetig, entscheidet unter sonst gleichen Ensembles)' },
  { id: 'C12', group: 'C', tier: 'S2', weight: 0.04, ramp: { at: 0, width: 0.5, unit: 'Anteil des Mittagsschattens über der Mitte des Hauptfreiraums' }, needs: [], derived: true, title: 'Mitte besonnt: Bauten südlich des Hauptfreiraums nicht höher, als seine Tiefe trägt (Freiraumjury 15.12.2026, R1)' },
  { id: 'C16', group: 'C', tier: 'S2', weight: 0.055, ramp: { at: 0.3, width: 0.2, unit: 'verschatteter Anteil der Mitte (21.3., 10–14 Uhr)' }, needs: [], derived: true, title: 'Mitte als Fläche besonnt: mindestens 70 % der Mitte ohne Schatten zwischen 10 und 14 Uhr am 21. März (Auswertung beider Jurys 15.12.2026, Dok. 121 §13 R2)' },
  { id: 'C14', group: 'C', tier: 'S2', weight: 0.05, needs: [], derived: true, title: 'Kein Schlauchhof: der gefasste Hauptfreiraum höchstens etwa 2,5-mal so lang wie breit, sonst durch einen Querbau in eine Raumfolge gliedern (Städtebaujury A, 15.12.2026)' },
  { id: 'E10', group: 'E', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Bauteile an der Grenze parallel oder stirnseitig, keine Keile (Jury 15.12.2026)' },
  { id: 'E11', group: 'E', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Fugen zwischen Häusern 0 (angebaut) oder ≥ 12 m, keine Schlitze (Jury 15.12.2026)' },
  { id: 'E12', group: 'E', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'keine Schlucht: parallele Längsseiten zweier Häuser mindestens Traufhöhe auseinander (Jury 15.12.2026)' },
  { id: 'E14', group: 'E', tier: 'S1', weight: 0.04, needs: ['street'], derived: true, title: 'Hinterland niedrig: auf Hinterliegergrundstücken (Straße < 20 m) Häuser ohne Straßenfront höchstens 5 G (Jury A 15.12.2026, fahne)' },
  { id: 'E13', group: 'E', tier: 'S1', weight: 0.02, needs: [], derived: true, title: 'kein Restsolitär: kleines Einzelhaus abseits der Straße ohne Anschluss (Jury 15.12.2026)' },
  { id: 'E9', group: 'E', tier: 'S1', weight: 0.04, needs: [], derived: true, title: 'Winkel ohne Stummel: kurzer Schenkel ≥ 35 % des langen und ≥ 18 m bis zum Knie (Jury 15.12.2026)' },
  { id: 'C9', group: 'C', tier: 'S1', weight: 0.04, needs: [], derived: true, title: 'keine Häuser als Inseln in der Mitte: Häuser stehen am Rand oder an anderen Häusern (Nutzer 14.12.2026)' },
  { id: 'E8', group: 'E', tier: 'S1', weight: 0.04, needs: [], derived: true, title: 'kein zu kleines Haus im Ensemble (Masse, Nutzer 14.12.2026)' },
  { id: 'E6', group: 'E', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Häuser im Innern als Schar: eine Richtung' },
  { id: 'E7', group: 'E', tier: 'S1', weight: 0.03, needs: [], derived: true, title: 'Punkthaus nur als Familie oder an einem Auslöser' },
  { id: 'F1', group: 'F', tier: 'S1', weight: 0.01, needs: [], title: 'jedes Haus mit Eingang am öffentlichen Raum' },
  { id: 'F2', group: 'F', tier: 'S3', weight: 0, needs: [], title: 'öffentlich, halböffentlich, privat trennen' },
  { id: 'F3', group: 'F', tier: 'S1', weight: 0, needs: [], title: 'robuste Baufelder (Planbarkeit)' },
];

/** Gewichtssätze nach `volumePriority` (§6): „Ziele + Licht“ verschiebt Gewicht zu Freiraum und Licht */
export const GROUP_FACTORS: Record<'targets' | 'targetsAndSkyViewFactor' | 'targetsAndDirectSun', Record<RuleGroup, number>> = {
  targets: { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 },
  targetsAndSkyViewFactor: { A: 1, B: 0.8, C: 1.6, D: 1, E: 1, F: 1 },
  targetsAndDirectSun: { A: 1.2, B: 0.8, C: 2, D: 1, E: 1, F: 1 },
};

/**
 * Gewichte nach Nutzungsfamilie (Dok. 125 §5.2, Stufe 2), mit denen nach `volumePriority` multipliziert: Die Freiraumregeln (C: Mitte,
 * Sonne, Spielplatz) sind auf Wohnen geeicht – Büro und Handel brauchen keine besonnte Mitte, aber Adresse und gefasste
 * Straßenkante (B); Beherbergung dazwischen. Fluchten, Fugen, Schluchten und Keile (E) gelten für alle. Ohne Familie (Wohnen,
 * eigene Nutzungen, Gemeinbedarf) bleibt alles wie bisher.
 */
export const USE_FACTORS: Partial<Record<string, Partial<Record<RuleGroup, number>>>> = {
  buero: { B: 1.5, C: 0.25 },
  handel: { B: 1.5, C: 0.25 },
  beherbergung: { B: 1.25, C: 0.5 },
};

/** Malus einer Rampe: 0 bis `at`, linear bis 1 bei `at + width` */
export function rampOf(rule: SiteRule, x: number): number {
  if (!rule.ramp) return x > 0 ? 1 : 0;
  return Math.max(0, Math.min(1, (x - rule.ramp.at) / rule.ramp.width));
}

// ---------------------------------------------------------------------------------------------------------------------------
// Grundstückskontext (S0)

/** Straßen mit dieser halben Breite (m) gelten als Hauptstraße (B1) [Ableitung: ≥ 16 m Straßenraum] */
const MAIN_STREET_HALF = 8;
/** Nachbarn so weit vor einer Kante (m) zählen für deren Traufe */
const EDGE_NEIGHBOUR_REACH = 30;
/** Spitzen (wie der Kopf, generate.ts HEAD_MAX_DEG / HEAD_TRUNC_MAX) */
const TIP_MAX_DEG = 65;
const TIP_TRUNC_MAX = 25;
/** Ecke zweier Straßen: Innenwinkel in diesem Bereich (sonst Spitze oder stumpfe Ecke) */
const CORNER_DEG: [number, number] = [65, 120];
/** Nachbarn für die Statistik: Hauptgebäude ab dieser Traufe (m) und Grundfläche (m²) [Ableitung] */
const NEIGHBOUR_MIN_HEIGHT = 4.5;
const NEIGHBOUR_MIN_AREA = 60;
/** A4: Bestand bis zu dieser mittleren Geschosszahl gilt als niedrig und kleinteilig [Ableitung] */
const LOW_CONTEXT_FLOORS = 2;
/** Dominante (A3): so viel höher als die mittlere Traufe, sonst keine [Ableitung] */
const DOMINANT_FACTOR = 1.4;
const DOMINANT_MIN_EXTRA = 9;
/** Umkreis der Dominanten-Suche (m) */
export const DOMINANT_RADIUS = 300;
/** Raster für Freiraummaße (m) */
const CELL = 2;
/** Rand des Rasters um die Zone (m) */
const RASTER_MARGIN = 8;
export const FREE = 1, BLOCKED = 0, OUTSIDE = 2;
/** außen, aber von einem Nachbarhaus gefasst (bis NB_FRAME hinter der Grenze): zählt für die Fassung eines Raums halb */
export const FRAMED = 3;
const NB_FRAME = 12;
/** Nachbarn als Hindernisse für den Licht-Ersatz (C6): höchstens so weit (m) von der Zone */
const SOLID_REACH = 40;
/** Breitengrad, solange die Engine keinen kennt (Mitte Deutschlands) */
const DEFAULT_LATITUDE = 51;
/** angenommene GRZ für die Dichte-Vorwahl, solange keine Vorgabe kommt [Ableitung] */
const DEFAULT_GRZ = 0.4;

export type EdgeKind = 'street' | 'firewall' | 'neighbour' | 'open';

export interface SiteEdge {
  a: V;
  b: V;
  length: number;
  /** Richtung der Kante 0 … 180° (Zonenrahmen) */
  dirDeg: number;
  /** Außennormale (Zonenrahmen) */
  normal: V;
  /** Himmelsrichtung der Außenseite, Grad im Uhrzeigersinn ab Nord */
  azimuth: number;
  kind: EdgeKind;
  /** halbe Straßenbreite (nur Straßen) */
  half: number;
  /** Rang der Straße (B1) */
  rank?: 'main' | 'side';
  /** höchste Traufe (m) der Nachbarn vor der Kante, null = keine */
  neighbourHeight: number | null;
}

export type TriggerKind = 'tip' | 'truncatedTip' | 'streetCorner';

export interface SiteTrigger {
  kind: TriggerKind;
  /** Scheitel (bei der gekappten Spitze der Schnittpunkt der Schenkel) */
  at: V;
  /** Innenwinkel (°) */
  angle: number;
  /** Zahl der Straßenkanten am Auslöser */
  streets: number;
  /** Gewicht für die Reihenfolge (mehr Straßen, spitzer) */
  weight: number;
}

export interface SiteNeighbours {
  count: number;
  /** mittlere Traufe (m), flächengewichtet, null = keine Nachbarn */
  meanHeight: number | null;
  meanFloors: number | null;
  /** höchstes Bestandsgebäude im Umkreis (m), nur wenn deutlich über der Umgebung (A3) */
  dominant: number | null;
  /** Median der Gebäudelängen (m, längste Seite) für die Körnung (D4) */
  medianLength: number | null;
}

/** Dichte-Vorwahl (§10.3) */
export interface SiteDensity {
  far: number;
  grz: number;
  /** nötige mittlere Geschosszahl bei voller Überbauung */
  L: number;
  /** edge: Rand/Winkel genügt; mixed: Mischung; points: Punkthäuser oder Hochpunkt nötig */
  kind: 'edge' | 'mixed' | 'points';
  /** Hochpunkt als Rolle zulässig (A2/A4) */
  highPoint: boolean;
}

export interface SiteRaster {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  cell: number;
  /** je Zelle: FREE (in der Zone, frei), BLOCKED (geschützter Baum, Reservierung), OUTSIDE (Rand außerhalb der Zone, offen) */
  free: Uint8Array;
  freeCells: number;
}

export interface SiteSun {
  latitude: number;
  /** Sonnenhöhe (°) am Rand des 1,5-h-Fensters um Mittag am 21. März */
  altitude: number;
  /** Richtung zur Sonne am Mittag (Zonenrahmen, Einheitsvektor) */
  south: V;
  /** Ersatzmaß C6: freie Strecke vor einer Südfassade ≥ factor × Höhe des Gegenübers */
  factor: number;
}

export interface SiteContext {
  area: number;
  edges: SiteEdge[];
  /** Hauptgebäude der Nachbarn nahe der Zone (Licht-Ersatz C6) */
  solids: { polygon: V[]; height: number }[];
  /** Ordnungssysteme (E1): Richtungen der Fluchten mod 90° (Kante und ihre Senkrechte sind ein System) */
  systems: number[];
  triggers: SiteTrigger[];
  neighbours: SiteNeighbours;
  density: SiteDensity;
  raster: SiteRaster;
  sun: SiteSun;
  /** was vorhanden ist; Regeln mit fehlenden Bedürfnissen sind aus (§11.6) */
  has: Record<RuleNeed, boolean>;
  /** Kennungen der Regeln, die hier rechnen */
  active: string[];
  /** Rechenzeit (ms) beim Bauen; 0 bei gemerktem Kontext */
  ms: number;
  cached: boolean;
}

export interface SiteContextInput {
  zone: V[];
  streets?: { a: V; b: V; half: number }[];
  boundaryEdges?: { a: V; b: V }[];
  /** Nachbarn im Zonenrahmen (Grundfläche + Traufe), nahe der Zone (≈ 100 m) */
  neighbours: { polygon: V[]; height: number }[];
  /** höchstes Gebäude im Umkreis DOMINANT_RADIUS (m), vorab nur nach Höhe ermittelt */
  farMaxHeight?: number;
  trees?: { x: number; y: number; r: number }[];
  reserved?: V[][];
  /** Nord im Zonenrahmen */
  north: V;
  far: number;
  floorHeight: number;
  firstFloorHeight: number;
  grz?: number;
  latitude?: number;
}

const CACHE = new Map<string, SiteContext>();
const CACHE_MAX = 16;

const r1 = (x: number) => Math.round(x * 10);

/** Grundstückskontext (S0), je Eingabe gemerkt (höchstens 16) */
export function siteContext(inp: SiteContextInput): SiteContext {
  const key = JSON.stringify([
    inp.zone.map((p) => [r1(p.x), r1(p.y)]),
    (inp.streets ?? []).map((s) => [r1(s.a.x), r1(s.a.y), r1(s.b.x), r1(s.b.y), s.half]),
    (inp.boundaryEdges ?? []).map((s) => [r1(s.a.x), r1(s.a.y), r1(s.b.x), r1(s.b.y)]),
    inp.neighbours.length,
    inp.neighbours.reduce((s, n) => s + n.height + n.polygon[0].x, 0).toFixed(1),
    inp.farMaxHeight ?? 0,
    (inp.trees ?? []).length,
    (inp.reserved ?? []).length,
    r1(inp.north.x),
    r1(inp.north.y),
    inp.far,
    inp.floorHeight,
    inp.firstFloorHeight,
    inp.grz ?? 0,
    inp.latitude ?? 0,
  ]);
  const hit = CACHE.get(key);
  if (hit) return { ...hit, ms: 0, cached: true };
  const t0 = performance.now();
  const ctx = buildSiteContext(inp);
  ctx.ms = performance.now() - t0;
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, ctx);
  return ctx;
}

function buildSiteContext(inp: SiteContextInput): SiteContext {
  const zone = ensureCCW(inp.zone);
  const n = zone.length;
  const area = polygonArea(zone);
  const north = norm(inp.north);
  const east = { x: north.y, y: -north.x };
  const compass = (d: V) => ((Math.atan2(dot(d, east), dot(d, north)) * 180) / Math.PI + 360) % 360;
  const nearSeg = (p: V, q: V, a: V, b: V, tol = 2) => distPointSegment(p, a, b) <= tol && distPointSegment(q, a, b) <= tol;
  const streetOf = (a: V, b: V) => (inp.streets ?? []).find((s) => nearSeg(a, b, s.a, s.b) || nearSeg(s.a, s.b, a, b));
  const isFirewall = (a: V, b: V) => (inp.boundaryEdges ?? []).some((s) => nearSeg(a, b, s.a, s.b) || nearSeg(s.a, s.b, a, b));

  // Kanten
  const edges: SiteEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = zone[i], b = zone[(i + 1) % n];
    const L = dist(a, b);
    if (L < 1e-6) continue;
    const d = mul(sub(b, a), 1 / L);
    const normal = { x: d.y, y: -d.x };
    const st = streetOf(a, b);
    let nh: number | null = null;
    for (const nb of inp.neighbours) {
      // vor der Kante: ein Eckpunkt außen und nah genug
      for (const p of nb.polygon) {
        const w = sub(p, a);
        const t = dot(w, d), o = dot(w, normal);
        if (o > 0 && o <= EDGE_NEIGHBOUR_REACH && t >= -5 && t <= L + 5) {
          nh = Math.max(nh ?? 0, nb.height);
          break;
        }
      }
    }
    const kind: EdgeKind = st && st.half > 0 ? 'street' : isFirewall(a, b) ? 'firewall' : nh !== null ? 'neighbour' : 'open';
    edges.push({
      a,
      b,
      length: L,
      dirDeg: ((Math.atan2(d.y, d.x) * 180) / Math.PI + 180) % 180,
      normal,
      azimuth: compass(normal),
      kind,
      half: st?.half ?? 0,
      rank: kind === 'street' ? ((st?.half ?? 0) >= MAIN_STREET_HALF ? 'main' : 'side') : undefined,
      neighbourHeight: nh,
    });
  }

  // Auslöser: Spitzen (wie der Kopf) und Ecken zweier Straßen
  const E = edges.length;
  const P = (i: number) => edges[((i % E) + E) % E].a;
  const onStreet = (i: number) => edges[((i % E) + E) % E].kind === 'street';
  const triggers: SiteTrigger[] = [];
  for (let i = 0; i < E; i++) {
    // Ecke i liegt zwischen Kante i−1 und Kante i
    const ang = interiorAngle(P(i - 1), P(i), P(i + 1));
    const streets = +onStreet(i - 1) + +onStreet(i);
    if (ang > 1 && ang < TIP_MAX_DEG) triggers.push({ kind: 'tip', at: P(i), angle: ang, streets, weight: 0 });
    else if (streets === 2 && ang >= CORNER_DEG[0] && ang <= CORNER_DEG[1]) triggers.push({ kind: 'streetCorner', at: P(i), angle: ang, streets, weight: 0 });
    // gekappte Spitze: Kante i kurz, beide Ecken stumpf, Nachbarkanten laufen zusammen
    const a2 = interiorAngle(P(i), P(i + 1), P(i + 2));
    const conv = ang + a2 - 180;
    if (edges[i].length <= TIP_TRUNC_MAX && ang > 90 && a2 > 90 && conv > 1 && conv < TIP_MAX_DEG) {
      const dA = norm(sub(P(i), P(i - 1))), dB = norm(sub(P(i + 2), P(i + 1)));
      const den = dA.x * dB.y - dA.y * dB.x;
      if (Math.abs(den) < 1e-6) continue;
      const w = sub(P(i + 1), P(i - 1));
      const apex = add(P(i - 1), mul(dA, (w.x * dB.y - w.y * dB.x) / den));
      triggers.push({ kind: 'truncatedTip', at: apex, angle: conv, streets: +onStreet(i - 1) + +onStreet(i) + +onStreet(i + 1), weight: 0 });
    }
  }
  for (const t of triggers) t.weight = t.streets + (t.kind === 'streetCorner' ? 0 : (TIP_MAX_DEG - t.angle) / TIP_MAX_DEG);
  triggers.sort((x, y) => y.weight - x.weight);

  // Nachbarn
  // Hauptgebäude: Garagen, Schuppen und kleine Anbauten (LoD2-Teile) verfälschen Traufe und Körnung
  const nb = inp.neighbours.filter((x) => x.polygon.length >= 3 && x.height >= NEIGHBOUR_MIN_HEIGHT && polygonArea(ensureCCW(x.polygon)) >= NEIGHBOUR_MIN_AREA);
  let meanHeight: number | null = null;
  let medianLength: number | null = null;
  if (nb.length) {
    let sa = 0, sh = 0;
    const lengths: number[] = [];
    for (const x of nb) {
      const A = polygonArea(ensureCCW(x.polygon));
      sa += A;
      sh += A * x.height;
      let longest = 0;
      for (let i = 0; i < x.polygon.length; i++) longest = Math.max(longest, dist(x.polygon[i], x.polygon[(i + 1) % x.polygon.length]));
      lengths.push(longest);
    }
    meanHeight = sa > 0 ? sh / sa : null;
    lengths.sort((p, q) => p - q);
    medianLength = lengths[Math.floor(lengths.length / 2)];
  }
  const storey = (h: number) => Math.max(1, Math.round((h - inp.firstFloorHeight) / inp.floorHeight) + 1);
  const farMax = Math.max(inp.farMaxHeight ?? 0, ...nb.map((x) => x.height));
  const dominant = meanHeight !== null && farMax >= Math.max(DOMINANT_FACTOR * meanHeight, meanHeight + DOMINANT_MIN_EXTRA) ? farMax : null;
  const neighbours: SiteNeighbours = { count: nb.length, meanHeight, meanFloors: meanHeight === null ? null : storey(meanHeight), dominant, medianLength };

  // Dichte-Vorwahl (§10.3)
  const grz = inp.grz && inp.grz > 0 ? inp.grz : DEFAULT_GRZ;
  const L = inp.far / grz;
  const Hn = neighbours.meanFloors;
  const kind: SiteDensity['kind'] = Hn !== null ? (L <= Hn + 1 ? 'edge' : L >= Hn + 3 ? 'points' : 'mixed') : L <= 4 ? 'edge' : L >= 7 ? 'points' : 'mixed';
  // A4: kein Hochpunkt im niedrigen, kleinteiligen Bestand – Einzelhausgebiete (≤ 2 Geschosse Traufe im Mittel). Nicht schon bei 3:
  // gemischte Stadtquartiere mit Steildächern haben im Mittel ≈ 3 Geschosse Traufe (Darmstadt 9,6 m) und tragen einen Kopf
  const highPoint = !(Hn !== null && Hn <= LOW_CONTEXT_FLOORS);
  const density: SiteDensity = { far: inp.far, grz, L, kind, highPoint };

  // Freiraum-Raster der leeren Zone
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of zone) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  // Rand um die Zone: außen gilt als offen (Straße, Nachbargrund) – Streifen an der Grenze sind keine Restflächen (C1)
  x0 -= RASTER_MARGIN;
  y0 -= RASTER_MARGIN;
  x1 += RASTER_MARGIN;
  y1 += RASTER_MARGIN;
  const nx = Math.max(1, Math.ceil((x1 - x0) / CELL));
  const ny = Math.max(1, Math.ceil((y1 - y0) / CELL));
  const free = new Uint8Array(nx * ny).fill(OUTSIDE);
  const trees = inp.trees ?? [];
  const reserved = (inp.reserved ?? []).filter((q) => q.length >= 3);
  let freeCells = 0;
  for (let j = 0; j < ny; j++) {
    const y = y0 + (j + 0.5) * CELL;
    // Schnittpunkte der Zeile mit dem Rand (Scanline statt Punkt-in-Polygon je Zelle)
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = zone[i], b = zone[(i + 1) % n];
      if (a.y <= y !== b.y <= y) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / CELL - 0.5));
      const i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / CELL - 0.5));
      for (let i = i0; i <= i1; i++) {
        const c = { x: x0 + (i + 0.5) * CELL, y };
        if (trees.some((t) => (t.x - c.x) ** 2 + (t.y - c.y) ** 2 < t.r * t.r) || reserved.some((q) => pointInPolygon(c, q))) {
          free[j * nx + i] = BLOCKED;
          continue;
        }
        free[j * nx + i] = FREE;
        freeCells++;
      }
    }
  }
  // Rand vor Nachbarhäusern (Jury 15.12.2026, lang-quer): ein Hof, der sich zum Nachbarn öffnet, ist dort gefasst
  // je Nachbar nur die Zellen in seinem um NB_FRAME erweiterten Rahmen
  for (const nb of inp.neighbours) {
    if (nb.polygon.length < 3) continue;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of nb.polygon) { bx0 = Math.min(bx0, p.x); by0 = Math.min(by0, p.y); bx1 = Math.max(bx1, p.x); by1 = Math.max(by1, p.y); }
    const i0 = Math.max(0, Math.floor((bx0 - NB_FRAME - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((bx1 + NB_FRAME - x0) / CELL));
    const j0 = Math.max(0, Math.floor((by0 - NB_FRAME - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((by1 + NB_FRAME - y0) / CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        if (free[k] !== OUTSIDE) continue;
        const c = { x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL };
        if (pointInPolygon(c, nb.polygon) || distToPolygonBoundary(c, nb.polygon) <= NB_FRAME) free[k] = FRAMED;
      }
  }
  const raster: SiteRaster = { x0, y0, nx, ny, cell: CELL, free, freeCells };

  // Sonne (C6): 1,5 h um Mittag am 21. März (Deklination 0), Rand des Fensters ±45 min
  const lat = inp.latitude ?? DEFAULT_LATITUDE;
  const phi = (lat * Math.PI) / 180;
  const h = (11.25 * Math.PI) / 180;
  const alt = Math.asin(Math.cos(phi) * Math.cos(h));
  const az = Math.atan2(Math.sin(h), Math.sin(phi) * Math.cos(h));
  const sun: SiteSun = { latitude: lat, altitude: (alt * 180) / Math.PI, south: mul(north, -1), factor: Math.cos(az) / Math.tan(alt) };

  const has: Record<RuleNeed, boolean> = {
    street: edges.some((e) => e.kind === 'street'),
    neighbours: neighbours.count > 0,
    trigger: triggers.length > 0,
    green: false,
    dominant: dominant !== null,
    firewall: edges.some((e) => e.kind === 'firewall'),
  };
  const active = SITE_RULES.filter((r) => r.needs.every((x) => has[x])).map((r) => r.id);
  // Ordnungssysteme aus den Kanten ab 8 m (mod 90°, auf SYSTEM_TOL zusammengefasst), längste zuerst
  const systems: number[] = [];
  for (const e of [...edges].filter((x) => x.length >= 8).sort((x, y) => y.length - x.length)) {
    const d = e.dirDeg % 90;
    if (!systems.some((q) => angMod90(q, d) <= SYSTEM_TOL)) systems.push(d);
  }
  const near = (q: V[]) => q.some((p) => p.x > x0 - SOLID_REACH && p.x < x1 + SOLID_REACH && p.y > y0 - SOLID_REACH && p.y < y1 + SOLID_REACH);
  const solids = nb.filter((x) => near(x.polygon));
  return { area, edges, solids, systems, triggers, neighbours, density, raster, sun, has, active, ms: 0, cached: false };
}

/** Kurzfassung für Prüflauf und Trace */
export function describeSiteContext(c: SiteContext): string {
  const kinds = c.edges.map((e) => (e.kind === 'street' ? `S${e.rank === 'main' ? '+' : ''}` : e.kind === 'firewall' ? 'B' : e.kind === 'neighbour' ? 'N' : 'o')).join('');
  const trig = c.triggers.map((t) => `${t.kind}${Math.round(t.angle)}°/${t.streets}`).join(' ') || '–';
  const nb = c.neighbours.meanFloors === null ? 'keine' : `${c.neighbours.count}, Ø ${c.neighbours.meanFloors} G. (${(c.neighbours.meanHeight ?? 0).toFixed(1)} m), Länge ${Math.round(c.neighbours.medianLength ?? 0)} m${c.neighbours.dominant ? `, Dominante ${Math.round(c.neighbours.dominant)} m` : ''}`;
  return `Kanten ${kinds} · Auslöser ${trig} · Nachbarn ${nb} · Dichte L ${c.density.L.toFixed(1)} → ${c.density.kind}${c.density.highPoint ? '' : ' (ohne Hochpunkt)'} · Raster ${c.raster.nx}×${c.raster.ny} (${c.raster.freeCells} frei) · Sonne ${c.sun.altitude.toFixed(0)}° ×${c.sun.factor.toFixed(2)} · Regeln ${c.active.length}/${SITE_RULES.length}`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// S1: Lageglieder je Layout (Dok. 121 §11.4)

/** Richtungen gelten bis zu diesem Winkel (°) als ein Ordnungssystem bzw. als Flucht */
const SYSTEM_TOL = 4;
/** Fassade gilt als an der Straße, wenn höchstens so weit (m) hinter der Kante und parallel (±10°) [Ableitung] */
const STREET_REACH = 8;
/** B7: Nachbar steht auf der Grenze, wenn eine Ecke bis so weit (m) an der Kante liegt; Anbau = Fassade bis FIREWALL_REACH davor */
const FIREWALL_TOUCH = 1;
const FIREWALL_REACH = 1.5;
/** E7: Mitten einer Punkthaus-Familie auf einer Linie bis so viel (m) Versatz */
const FAMILY_TOL = 1.5;
/** E8: Häuser mit weniger Grundfläche (m²) sind zu klein für ein Ensemble */
const SMALL_HOUSE = 320;
/** C9: weiter als dies (m) von jeder Zonenkante steht ein Haus in der Mitte */
const ISLAND_REACH = 15;
/** C11: frei, aber weiter als so viel (m) vom nächsten Haus */
const FAR_FROM_HOUSE = 25;
/** C9: Spielraum über der Abstandsfläche, der noch als „am Rand“ gilt (m) */
const ISLAND_SLACK = 4;
/** B1: so lang (m) darf ein Straßenende an einem Nachbargrundstück offen bleiben */
const OPEN_CORNER = 12;
/** E5: Fassaden ab dieser Länge (m) bilden Fluchten; auf einer Linie bis FLUCHT_TOL (m) Versatz und FLUCHT_SIN Winkel */
const FLUCHT_MIN = 8;
const FLUCHT_TOL = 1;
const FLUCHT_SIN = Math.sin((3 * Math.PI) / 180);
const PARALLEL_SIN = Math.sin((10 * Math.PI) / 180);
/** Ecke zweier Straßen gilt als besetzt, wenn ein Körper höchstens so weit (m) vom Eckpunkt liegt [Ableitung] */
const CORNER_REACH = 8;
/** Ecken einer Kappe: so nahe (m) am Scheitel der gekappten Spitze */
const TIP_CAP_REACH = 40;
/** Hochpunkt: so viele Geschosse über dem Median des Layouts; Auslöser höchstens so weit (m) entfernt [Ableitung] */
const HIGH_POINT_EXTRA = 2;
const TRIGGER_REACH = 30;
/** Fläche je Hochpunkt (m², A5) [Ableitung] */
const AREA_PER_HIGH_POINT = 15000;
/** Körnung: Bezugslänge mindestens (m), Bestand mit kurzen Häusern bleibt sonst zu streng [Ableitung] */
const GRAIN_MIN = 25;
/** Nachbar-Anschluss (D2): Körper höchstens so weit (m) innen vor einer Nachbarkante */
const NEIGHBOUR_REACH_IN = 25;

const angMod90 = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 90) + 90) % 90);
  return Math.min(d, 90 - d);
};

/** Gebäude eines Layouts, wie `scorePass` sie kennt (layout.ts LayoutBuilding) */
export interface SiteBuilding {
  shape: string;
  points: V[];
  closed: boolean;
  parts: { quad: V[]; dir: V }[];
}

/** angebaute Häuser (Abstand < 0,3 m) bilden eine Gruppe – ein Haus mit gestaffelter Höhe (Jury A 15.12.2026: Eckbau betont) */
export function attachedGroups(quads: readonly (readonly V[][])[]): number[] {
  const n = quads.length;
  const g = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (g[i] === i ? i : (g[i] = find(g[i])));
  /* Hüllkästen je Bauteil: freistehende Häuser (der Normalfall) und die fernen Schenkel eines Winkels kosten keine
     Polygonabstände (16.12.2026: je Haus gerechnet waren das ~15 % von siteTerms) */
  const qb = quads.map((qs) => qs.map(quadBox));
  const box = qb.map((bs) => { if (bs.length === 1) return bs[0]; const r = [Infinity, Infinity, -Infinity, -Infinity]; for (const b of bs) { if (b[0] < r[0]) r[0] = b[0]; if (b[1] < r[1]) r[1] = b[1]; if (b[2] > r[2]) r[2] = b[2]; if (b[3] > r[3]) r[3] = b[3]; } return r; });
  const near = (a0: readonly number[], b0: readonly number[]) => !(a0[0] > b0[2] + 0.3 || b0[0] > a0[2] + 0.3 || a0[1] > b0[3] + 0.3 || b0[1] > a0[3] + 0.3);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (!near(box[i], box[j]) || find(i) === find(j)) continue;
      if (quads[i].some((a, ia) => quads[j].some((b, jb) => near(qb[i][ia], qb[j][jb]) && touching(a, b)))) g[find(i)] = find(j);
    }
  return g.map((_, i) => find(i));
}

const QBOX = new WeakMap<readonly V[], readonly number[]>();
function quadBox(q: readonly V[]): readonly number[] {
  let r = QBOX.get(q);
  if (r) return r;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of q) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  QBOX.set(q, (r = [x0, y0, x1, y1]));
  return r;
}

/* Bauteile sind unveränderliche Arrays der Häuser (EnsembleHouse.bars) und kehren in tausenden Suchzuständen wieder:
   der Abstand eines Paars wird einmal gerechnet */
const TOUCH = new WeakMap<readonly V[], WeakMap<readonly V[], boolean>>();
function touching(a: readonly V[], b: readonly V[]): boolean {
  let m = TOUCH.get(a);
  const hit = m?.get(b);
  if (hit !== undefined) return hit;
  const t = polygonDistance(a as V[], b as V[]) < 0.3;
  if (!m) TOUCH.set(a, (m = new WeakMap()));
  m.set(b, t);
  let n = TOUCH.get(b);
  if (!n) TOUCH.set(b, (n = new WeakMap()));
  n.set(a, t);
  return t;
}

const GROUPS = new WeakMap<readonly SiteBuilding[], { parts: unknown[]; g: number[] }>();
/** `attachedGroups` der Bauteile eines Layouts, je Gebäudeliste nur einmal gerechnet (E8, E3, Häuserzahl in scoreBuildings);
 *  wiederverwendet nur, wenn die Liste dieselben Bauteile hält */
export function buildingGroups(buildings: readonly SiteBuilding[]): number[] {
  const c = GROUPS.get(buildings);
  if (c && c.parts.length === buildings.length && c.parts.every((p, i) => p === buildings[i].parts)) return c.g;
  const g = attachedGroups(buildings.map((b) => b.parts.map((p) => p.quad)));
  GROUPS.set(buildings, { parts: buildings.map((b) => b.parts), g });
  return g;
}

let ACTIVE: SiteContext | null = null;
let ACTIVE_FACTORS: Record<RuleGroup, number> = GROUP_FACTORS.targets;
let ACTIVE_BOUND = 0;
let ACTIVE_FH = { first: 3, floor: 3 };
/** Regeln, die `siteTerms` rechnet */
const S1_RULES = ['A1', 'A2', 'A3', 'A5', 'B1', 'B5', 'B7', 'C7', 'D2', 'D4', 'E1', 'E3', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E13', 'D5', 'C9'];
/** E11: kleinste Fuge zwischen zwei Häusern, die nicht angebaut sind (m) */
const GAP_MIN = 12;
/** E10: Bauteile, deren Mitte näher als so viel (m) an einer Zonenkante liegt, gelten als „an der Grenze“ */
const EDGE_NEAR = 20;
/** D5: kleines Grundstück (m²) */
const SMALL_SITE = 1500;
/** E9: kürzester Winkelschenkel, Achse bis Knie (m) */
const LEG_SHORT = 18;
const RULE = new Map(SITE_RULES.map((r) => [r.id, r]));

/**
 * Kontext für die Bewertung der Zone setzen (generateZone), `fn` damit ausführen, danach zurücksetzen. Ohne Kontext rechnet
 * `siteTerms` 0 (Aufrufe außerhalb einer Zone, Tests der Bausteine). `family`: Nutzungsfamilie der Zone (USE_FACTORS).
 */
export function withSite<T>(ctx: SiteContext | null, priority: keyof typeof GROUP_FACTORS | undefined, fh: { first: number; floor: number }, fn: () => T, family?: string | null): T {
  const prev = [ACTIVE, ACTIVE_FACTORS, ACTIVE_BOUND, ACTIVE_FH] as const;
  ACTIVE = ctx;
  const base = GROUP_FACTORS[priority ?? 'targets'] ?? GROUP_FACTORS.targets;
  const uf = family ? USE_FACTORS[family] : undefined;
  ACTIVE_FACTORS = uf ? (Object.fromEntries(Object.entries(base).map(([g, f]) => [g, f * (uf[g as RuleGroup] ?? 1)])) as Record<RuleGroup, number>) : base;
  ACTIVE_FH = fh;
  ACTIVE_BOUND = ctx ? S1_RULES.filter((id) => ctx.active.includes(id)).reduce((s, id) => s + RULE.get(id)!.weight * ACTIVE_FACTORS[RULE.get(id)!.group], 0) : 0;
  try {
    return fn();
  } finally {
    [ACTIVE, ACTIVE_FACTORS, ACTIVE_BOUND, ACTIVE_FH] = prev;
  }
}

/** obere Schranke aller S2-Glieder (Spitzengruppe: wer um mehr hinter dem besten liegt, wird nicht gerechnet) */
export function spaceBound(): number {
  const c = ACTIVE;
  if (!c) return 0;
  return ['C1', 'C2', 'C4', 'C5', 'C6', 'C8', 'C10', 'C11', 'C12', 'C14', 'C16'].filter((id) => c.active.includes(id)).reduce((s, id) => s + RULE.get(id)!.weight * ACTIVE_FACTORS[RULE.get(id)!.group] * (id === 'C16' ? c16Share(c) : 1), 0);
}

/** obere Schranke aller S1-Glieder (für das Sparen in `scorePass`): ein Layout, das ohne sie schon um mehr schlechter ist, verliert */
export function siteBound(): number {
  return ACTIVE_BOUND;
}

/**
 * Regeln aus den Jury-Runden der Ensemble-Suche (15.12.2026): sie bewerten Kompositionen aus ganzen Häusern. Im Generator sind
 * Gebäude Abschnitte, deren Abstände und Höhen die Teilung bestimmt – dort verschoben sie die Wahl (Büro-Erschließung, UG-Rampe, D6)
 */
const ENSEMBLE_ONLY = new Set(['A9', 'B7', 'C8', 'C9', 'C10', 'C11', 'C12', 'C14', 'C16', 'D5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12', 'E13', 'E14']);
/** Gewichte/Rampen, die der Generator behält (Stand vor der Ensemble-Schärfung 5e7b8034; dort grün: Höhenverlauf, Höhenstaffelung, UG) */
const GENERATOR_RULE = new Map<string, SiteRule>(
  [
    { id: 'B1', weight: 0.05, ramp: { at: 0.25, width: 0.45 } },
    { id: 'B5', weight: 0.02 },
    { id: 'E3', weight: 0.01, ramp: { at: 3, width: 1 } },
  ].map((o) => {
    const r = SITE_RULES.find((x) => x.id === o.id)!;
    return [o.id, { ...r, weight: o.weight, ...(o.ramp ? { ramp: { ...r.ramp!, ...o.ramp } } : {}) } as SiteRule];
  }),
);

/** Zählwerk für den Prüflauf: wie oft `siteTerms` gerechnet bzw. durch die Schranke gespart wurde */
export const siteStats = { computed: 0, skipped: 0, ms: 0, space: 0, spaceMs: 0 };

/**
 * Lageglieder S1 (≥ 0, Malus) eines Layouts mit `floors` Geschossen je Gebäude. `detail` sammelt die Werte je Regel (Prüflauf).
 * Rechnet nur über Gebäudeteile und die Tabellen des Kontexts; keine Polygon-Operationen.
 */
export function siteTerms(buildings: readonly SiteBuilding[], floors: readonly number[], detail?: Record<string, number>, ensemble = false): number {
  const c = ACTIVE;
  if (!c || !buildings.length) return 0;
  const t0 = performance.now();
  let sum = 0;
  const add = (id: string, x: number) => {
    if (!(x > 0) || !c.active.includes(id) || (!ensemble && ENSEMBLE_ONLY.has(id))) return;
    const r = (!ensemble && GENERATOR_RULE.get(id)) || RULE.get(id)!;
    const v = r.weight * ACTIVE_FACTORS[r.group] * Math.min(1, x);
    sum += v;
    if (detail) detail[id] = (detail[id] ?? 0) + v;
  };
  const ramp = (id: string, x: number) => rampOf((!ensemble && GENERATOR_RULE.get(id)) || RULE.get(id)!, x);
  const quads = buildings.map((b) => b.parts.map((p) => p.quad));

  // Abdeckung einer Kante durch parallele Fassaden bis `reach` (m) davor: Intervalle entlang der Kante
  const coverOf = (e: SiteEdge, reach: number): [number, number][] => {
    const d = mul(sub(e.b, e.a), 1 / e.length);
    const iv: [number, number][] = [];
    for (const qs of quads)
      for (const q of qs)
        for (let k = 0; k < q.length; k++) {
          const p0 = q[k], p1 = q[(k + 1) % q.length];
          const L = dist(p0, p1);
          if (L < 1) continue;
          const dq = mul(sub(p1, p0), 1 / L);
          if (Math.abs(d.x * dq.y - d.y * dq.x) > PARALLEL_SIN) continue;
          const m = mul(add2(p0, p1), 0.5);
          const off = -dot(sub(m, e.a), e.normal);
          if (off < -1 || off > reach) continue;
          let t0 = dot(sub(p0, e.a), d), t1 = dot(sub(p1, e.a), d);
          if (t0 > t1) [t0, t1] = [t1, t0];
          t0 = Math.max(0, t0);
          t1 = Math.min(e.length, t1);
          if (t1 > t0) iv.push([t0, t1]);
        }
    return iv;
  };
  // B1 Straßen fassen: ungefasster Anteil der Straßenlänge (Hauptstraßen voll, Nebenstraßen 0,6)
  let wSum = 0, wOpen = 0;
  c.edges.forEach((e, i) => {
    if (e.kind !== 'street' || e.length < 8) return;
    const iv = coverOf(e, STREET_REACH);
    // offene Ecke (Nutzer 14.12.2026, Gegenwinkel): grenzt die Straße an ein Nachbargrundstück, darf ihr Ende bis OPEN_CORNER
    // offen bleiben, wenn die Straße sonst gefasst ist
    if (iv.length) {
      const n = c.edges.length;
      // an einer Brandwand ist die Ecke nicht offen: dort setzt die Straßenwand des Nachbarn fort (Baulücke, 15.12.2026)
      const openEnd = (k: SiteEdge['kind']) => k !== 'street' && k !== 'firewall';
      if (openEnd(c.edges[(i - 1 + n) % n].kind)) iv.push([0, OPEN_CORNER]);
      if (openEnd(c.edges[(i + 1) % n].kind)) iv.push([e.length - OPEN_CORNER, e.length]);
      // spitze Straßenecke (< 75°, Jury 15.12.2026): Rücksprung bis zur Abstandsfläche + 10 m ist keine Lücke
      const tipOpen = (o: SiteEdge) => {
        const u = { x: e.b.x - e.a.x, y: e.b.y - e.a.y }, v = { x: o.b.x - o.a.x, y: o.b.y - o.a.y };
        const cos = -(u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
        const ang = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
        return ang < 75 ? Math.min(30, 16 / Math.tan((ang * Math.PI) / 360)) : 0;
      };
      const pe = c.edges[(i - 1 + n) % n], ne = c.edges[(i + 1) % n];
      if (pe.kind === 'street' && tipOpen(pe) > 0) iv.push([0, tipOpen(pe)]);
      if (ne.kind === 'street' && tipOpen(ne) > 0) iv.push([e.length - tipOpen(ne), e.length]);
    }
    const cov = coveredLength(iv, 0, e.length);
    const w = (e.rank === 'main' ? 1 : 0.6) * e.length;
    wSum += w;
    wOpen += w * (1 - cov / e.length);
  });
  if (wSum > 0) add('B1', ramp('B1', wOpen / wSum));

  // B7 Brandwände: der Teil der Kante, an dem ein Nachbar auf der Grenze steht, soll angebaut sein (Fassade bis 1,5 m davor)
  let fwLen = 0, fwOpen = 0;
  for (const e of c.edges) {
    if (e.kind !== 'firewall' || e.length < 3) continue;
    const d = mul(sub(e.b, e.a), 1 / e.length);
    // Ausdehnung der Brandwand: Nachbarn bis 1 m vor der Kante, auf die Kante projiziert
    let s0 = Infinity, s1 = -Infinity;
    for (const n of c.solids) {
      const touching = n.polygon.filter((p) => Math.abs(dot(sub(p, e.a), e.normal)) <= FIREWALL_TOUCH);
      for (const p of touching) {
        const t = dot(sub(p, e.a), d);
        s0 = Math.min(s0, t);
        s1 = Math.max(s1, t);
      }
    }
    s0 = Math.max(0, s0);
    s1 = Math.min(e.length, s1);
    if (!(s1 - s0 > 3)) {
      s0 = 0;
      s1 = e.length;
    }
    fwLen += s1 - s0;
    fwOpen += s1 - s0 - coveredLength(coverOf(e, FIREWALL_REACH), s0, s1);
  }
  if (fwLen > 0) add('B7', ramp('B7', fwOpen / fwLen));

  // B5 Ecke zweier Straßen besetzt
  // dazu Spitzen an mindestens zwei Straßen (Darmstadt: Kopf an drei Straßen) – im Umkreis wie beim Hochpunkt (A1)
  const corners = c.triggers.filter((t) => t.kind === 'streetCorner' || t.streets >= 2);
  if (corners.length) {
    const tipReach = (t: SiteTrigger) => TRIGGER_REACH / Math.max(0.35, Math.sin((t.angle * Math.PI) / 360)) - 10;
    const tips = c.triggers.filter((t) => t.kind !== 'streetCorner');
    const occupied = (at: V, r: number) => quads.some((qs) => qs.some((q) => nearQuad(at, q, r)));
    // eine Ecke an der Kappe einer gekappten Spitze ist auch besetzt, wenn die Spitze besetzt ist (Kopf, Darmstadt)
    const empty = corners.filter((t) => {
      if (t.kind !== 'streetCorner') return !occupied(t.at, tipReach(t));
      if (occupied(t.at, CORNER_REACH)) return false;
      return !tips.some((u) => dist(u.at, t.at) <= TIP_CAP_REACH && occupied(u.at, tipReach(u)));
    }).length;
    add('B5', empty / corners.length);
  }

  // A1/A2/A3/A5 Hochpunkte: Gebäude mit ≥ HIGH_POINT_EXTRA Geschossen über dem Median (nur bei mehreren Gebäuden)
  // Hochpunkte an einem Auslöser: ihre Höhe ist begründet, sie staffeln nicht zum Nachbarn ab (D2)
  const justified = new Set<number>();
  if (buildings.length > 1) {
    const sorted = [...floors].sort((x, y) => x - y);
    // unterer Median: bei zwei Gebäuden zählt das niedrigere als Grundhöhe
    const med = sorted.length === 2 ? sorted[0] : sorted[sorted.length >> 1];
    let highs = 0;
    buildings.forEach((b, i) => {
      if (floors[i] < med + HIGH_POINT_EXTRA) return;
      highs++;
      const centre = centroidOf(quads[i]);
      // an einer Spitze liegt die Mitte weit vom Scheitel (Rand und Halbmesser laufen im spitzen Winkel auseinander)
      const reach = (t: SiteTrigger) => TRIGGER_REACH / (t.kind === 'streetCorner' ? 1 : Math.max(0.35, Math.sin((t.angle * Math.PI) / 360)));
      if (!c.triggers.some((t) => dist(t.at, centre) <= reach(t) + spanOf(quads[i]))) add('A1', 1);
      else justified.add(i);
      if (c.neighbours.meanFloors !== null) add('A2', ramp('A2', c.neighbours.meanFloors + 3 - floors[i]));
      if (c.neighbours.dominant !== null) add('A3', ramp('A3', ACTIVE_FH.first + (floors[i] - 1) * ACTIVE_FH.floor - c.neighbours.dominant));
    });
    const allowed = Math.max(1, Math.floor(c.area / AREA_PER_HIGH_POINT));
    if (highs > allowed) add('A5', (highs - allowed) / allowed);
  }

  // E1 Ordnung: genutzte Ordnungssysteme + freie Richtungen (zählen doppelt, E2)
  const used = new Set<number>();
  const free: number[] = [];
  for (const b of buildings)
    for (const p of b.parts) {
      const deg = ((Math.atan2(p.dir.y, p.dir.x) * 180) / Math.PI + 360) % 90;
      const k = c.systems.findIndex((q) => angMod90(q, deg) <= SYSTEM_TOL);
      if (k >= 0) used.add(k);
      else if (!free.some((q) => angMod90(q, deg) <= SYSTEM_TOL)) free.push(deg);
    }
  add('E1', ramp('E1', used.size + 2 * free.length));

  // E5 gemeinsame Fluchten: lange Fassaden (≥ FLUCHT_MIN) jedes Hauses auf einer Linie mit einem anderen Haus oder an einer Straße
  if (buildings.length >= 2) {
    type Line = { b: number; u: V; off: number };
    const lines: Line[] = [];
    buildings.forEach((b, i) => {
      for (const p of b.parts)
        for (let k = 0; k < p.quad.length; k++) {
          const a = p.quad[k], e = p.quad[(k + 1) % p.quad.length];
          const L = dist(a, e);
          if (L < FLUCHT_MIN) continue;
          let u = mul(sub(e, a), 1 / L);
          if (u.x < -1e-9 || (Math.abs(u.x) < 1e-9 && u.y < 0)) u = mul(u, -1);
          lines.push({ b: i, u, off: a.x * -u.y + a.y * u.x });
        }
    });
    const onStreet = (l: Line) =>
      c.edges.some((e) => {
        if (e.kind !== 'street' || e.length < 8) return false;
        const d = mul(sub(e.b, e.a), 1 / e.length);
        if (Math.abs(d.x * l.u.y - d.y * l.u.x) > PARALLEL_SIN) return false;
        // Abstand der Linie zur Straßenkante (Punkt der Kante gegen die Linie)
        const o = Math.abs(e.a.x * -l.u.y + e.a.y * l.u.x - l.off);
        return o <= STREET_REACH + 1;
      });
    let loose = 0;
    buildings.forEach((_, i) => {
      const own = lines.filter((l) => l.b === i);
      const ok = own.some((l) => onStreet(l) || lines.some((m) => m.b !== i && Math.abs(l.u.x * m.u.y - l.u.y * m.u.x) <= FLUCHT_SIN && Math.abs(l.off - m.off) <= FLUCHT_TOL));
      if (!ok) loose++;
    });
    add('E5', ramp('E5', loose / buildings.length));
  }

  // E6 Häuser im Innern (ohne Fassade an Straße oder Brandwand) als Schar: eine gemeinsame Richtung
  // E7 Punkthäuser (Punkt, Vieleck) nur als Familie (≥ 2 ähnliche auf einer Linie eines Ordnungssystems) oder am Auslöser
  {
    const atEdge = buildings.map((_, i) =>
      c.edges.some((e) => (e.kind === 'street' || e.kind === 'firewall') && e.length >= 8 && coverOfOne(e, quads[i], e.kind === 'street' ? STREET_REACH : FIREWALL_REACH)),
    );
    // Richtungen eines Hauses: je Teil die lange Achse (ein Winkel hat zwei, er passt zu beiden – Jury 15.12.2026, Blockrand)
    const axesOf = (b: SiteBuilding): number[] | null => {
      if (b.shape === 'point' || b.shape === 'polygon') return null;
      return b.parts.map((p) => {
        let best = 0, deg = 0;
        for (let k = 0; k < p.quad.length; k++) {
          const a = p.quad[k], q = p.quad[(k + 1) % p.quad.length];
          const L = dist(a, q);
          if (L > best) {
            best = L;
            deg = ((Math.atan2(q.y - a.y, q.x - a.x) * 180) / Math.PI + 180) % 180;
          }
        }
        return deg;
      });
    };
    // aneinanderstoßende Häuser im Innern (Gelenk, gegliederter Ring) zählen als ein Körper: ihre Achsen zusammen
    const grp = buildings.map((_, i) => i);
    const root = (i: number): number => (grp[i] === i ? i : (grp[i] = root(grp[i])));
    const touch = (i: number, j: number) => buildings[i].parts.some((p) => p.quad.some((v) => buildings[j].parts.some((r) => r.quad.some((w) => dist(v, w) < 0.5))));
    for (let i = 0; i < buildings.length; i++) for (let j = i + 1; j < buildings.length; j++) if (!atEdge[i] && !atEdge[j] && root(i) !== root(j) && touch(i, j)) grp[root(i)] = root(j);
    const merged = new Map<number, number[]>();
    buildings.forEach((b, i) => { const ax = atEdge[i] ? null : axesOf(b); if (ax) merged.set(root(i), [...(merged.get(root(i)) ?? []), ...ax]); });
    const inner = [...merged.values()];
    if (inner.length) {
      const diff = (a: number, b: number) => { const x = Math.abs(a - b) % 180; return Math.min(x, 180 - x); };
      // Bezug: die Richtung, die die meisten Häuser im Innern teilen
      let most = 0;
      for (const a of inner.flat()) most = Math.max(most, inner.filter((bs) => bs.some((b) => diff(a, b) <= 3)).length);
      const off = inner.length - most;
      // Ein einzelnes Haus im Innern quer zu allen Häusern am Rand zählt ebenso
      add('E6', off / Math.max(2, inner.length));
    }
    const pts = buildings.map((b, i) => ({ b, i })).filter(({ b }) => b.shape === 'point' || b.shape === 'polygon');
    if (pts.length) {
      const info = pts.map(({ b, i }) => {
        const all = b.parts.flatMap((p) => p.quad);
        const cc = centroidOf(b.parts.map((p) => p.quad));
        return { i, cc, area: b.parts.reduce((s0, p) => s0 + Math.abs(polygonArea(p.quad)), 0), span: spanOf(quads[i]), n: all.length };
      });
      const sysDirs = (c.systems.length ? c.systems : [0]).flatMap((s0) => [dirOf(s0), dirOf(s0 + 90)]);
      let loose = 0;
      for (const p of info) {
        // an einer spitzen Spitze steht ein Körper weiter von ihr ab (wie A1: Reichweite mit dem Winkel)
        const atTrigger = c.triggers.some((t) => dist(t.at, p.cc) <= TRIGGER_REACH / (t.kind === 'streetCorner' ? 1 : Math.max(0.35, Math.sin((t.angle * Math.PI) / 360))) + p.span);
        const family = info.some((o) => o !== p && Math.abs(o.area - p.area) <= 0.15 * p.area && sysDirs.some((u) => Math.abs(dot(sub(o.cc, p.cc), { x: -u.y, y: u.x })) <= FAMILY_TOL));
        if (!atTrigger && !family) loose++;
      }
      add('E7', loose / pts.length);
    }
  }

  // A9 Hochpunkt als Gelenk (Jury 15.12.2026, Darmstadt): ein Turm (Vieleck über den übrigen Häusern) neben mindestens zwei
  // Häusern bindet die Kanten an – frei daneben voller Abzug, an einem Haus 40 %, an zweien keiner
  if (buildings.length >= 3) {
    const fs = [...floors].sort((a, b) => a - b), med = fs[fs.length >> 1];
    let pen = 0, n = 0;
    buildings.forEach((b, i) => {
      if (b.shape !== 'polygon' || floors[i] <= med) return;
      n++;
      let k = 0;
      for (let j = 0; j < buildings.length; j++) if (j !== i && quads[i].some((qa) => quads[j].some((qb) => polygonDistance(qa, qb) < 1))) k++;
      // an einer spitzen Spitze (≤ 75°) darf nur ein Arm anbauen (HBO § 6 Abs. 3: die Abstandsflächen beider Arme träfen sich
      // im Keil vor dem Kopf) – dort ist ein angebautes Haus das Gelenk
      const q0 = quads[i][0];
      let cx = 0, cy = 0;
      for (const p of q0) { cx += p.x / q0.length; cy += p.y / q0.length; }
      const cc = { x: cx, y: cy };
      const tip = c.triggers.filter((t) => t.kind !== 'streetCorner').sort((x, y) => dist(x.at, cc) - dist(y.at, cc))[0];
      const acute = !!tip && tip.angle <= 75 && dist(tip.at, cc) <= TRIGGER_REACH / Math.max(0.35, Math.sin((tip.angle * Math.PI) / 360));
      pen += k === 0 ? 1 : k === 1 && !acute ? 0.4 : 0;
    });
    if (n) add('A9', pen / n);
  }

  // E8 kein zu kleines Haus: Grundfläche unter SMALL_HOUSE m² bzw. unter 40 % des Medians der Häuser (ab zwei Häusern)
  if (buildings.length >= 2) {
    const own = quads.map((qs) => qs.reduce((s0, q) => s0 + Math.abs(polygonArea(q)), 0));
    /* angebaute Teile zählen mit ihrem Haus (Gruppe) */
    const grp = buildingGroups(buildings);
    const areas = own.map((_, i) => own.reduce((t, a, j) => (grp[j] === grp[i] ? t + a : t), 0));
    const sorted = [...areas].sort((a, b) => a - b);
    // zwei Häuser (15.12.2026): Median wäre das größere – ein üblicher Riegel neben einem großen Winkel galt als zu klein
    const med = sorted[(sorted.length - 1) >> 1];
    // Köpfe (Vielecke) sind Türme: kleine Grundfläche ist dort gewollt
    const small = areas.filter((a, i) => buildings[i].shape !== 'polygon' && a < Math.max(SMALL_HOUSE, 0.4 * med)).length;
    add('E8', small / Math.max(1, buildings.length - 1));
  }
  // E10 an der Grenze parallel (Jury 15.12.2026): ein Bauteil nah an einer Zonenkante steht parallel zu ihr oder stirnseitig
  // (rechtwinklig), nicht schräg – sonst bleiben Keile zwischen Haus und Grenze
  {
    let bad = 0, nP = 0;
    for (const b of buildings) {
      if (b.shape === 'point' || b.shape === 'polygon') continue;
      for (const p of b.parts) {
        const q = p.quad;
        let best: SiteEdge | null = null, bd = Infinity;
        // nächste Kante von der Mitte des Bauteils aus (an Ecken berühren die Ecken beide Kanten)
        const m = { x: q.reduce((t, v) => t + v.x, 0) / q.length, y: q.reduce((t, v) => t + v.y, 0) / q.length };
        for (const e of c.edges) {
          const dd = distPointSegment(m, e.a, e.b);
          if (dd < bd) [bd, best] = [dd, e];
        }
        if (!best || bd > EDGE_NEAR) continue;
        nP++;
        const pd = (Math.atan2(p.dir.y, p.dir.x) * 180) / Math.PI;
        let dlt = Math.abs((((pd - best.dirDeg) % 180) + 180) % 180);
        dlt = Math.min(dlt, 180 - dlt);
        // 0° parallel, 90° stirnseitig: beides gut; dazwischen schräg
        const off = Math.min(dlt, 90 - dlt);
        bad += clamp01((off - 4) / 8);
      }
    }
    if (nP) add('E10', bad / nP);
  }
  // D5 Maßstab (Jury 15.12.2026): auf kleinen Grundstücken nicht hoch; benachbarte Häuser ohne Sprünge > 2 Geschosse
  {
    const top = Math.max(...floors);
    let x = c.area < SMALL_SITE ? clamp01((top - 5) / 2) : 0;
    let jumps = 0, pairs = 0;
    for (let i = 0; i < buildings.length; i++)
      for (let j = i + 1; j < buildings.length; j++) {
        if (buildings[i].shape === 'polygon' || buildings[j].shape === 'polygon') continue;
        const near = buildings[i].parts.some((p) => buildings[j].parts.some((q) => p.quad.some((v) => q.quad.some((w) => dist(v, w) < 30))));
        if (!near) continue;
        pairs++;
        if (Math.abs(floors[i] - floors[j]) > 2) jumps++;
      }
    if (pairs) x = Math.max(x, jumps / pairs);
    add('D5', x);
  }
  // E11 Fugen (Jury 15.12.2026): zwischen zwei Häusern entweder angebaut (≤ 1 m) oder ein Durchgang ≥ GAP_MIN – Schlitze
  // dazwischen sind weder Hof noch Weg
  if (buildings.length >= 2) {
    let bad = 0;
    // umschließende Rechtecke: weiter als GAP_MIN auseinander → keine Prüfung nötig
    const box = (q: V[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of q) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return [x0, y0, x1, y1];
    };
    const far = (a: number[], b: number[]) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]) >= GAP_MIN;
    const pb = quads.map((qs) => qs.map(box));
    const bb = pb.map((bs) => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))]);
    for (let i = 0; i < quads.length; i++)
      for (let j = i + 1; j < quads.length; j++) {
        if (far(bb[i], bb[j])) continue;
        let g = Infinity;
        for (let a = 0; a < quads[i].length && g > 1; a++)
          for (let b = 0; b < quads[j].length && g > 1; b++) if (!far(pb[i][a], pb[j][b])) g = Math.min(g, polygonDistance(quads[i][a], quads[j][b]));
        if (g > 1 && g < GAP_MIN) bad += clamp01((GAP_MIN - g) / 4);
      }
    add('E11', bad / buildings.length);
  }
  // E12 Schlucht (Jury 15.12.2026, langer Keil): zwei Häuser, deren Längsseiten sich parallel gegenüberstehen, brauchen
  // mindestens die größere Traufhöhe Abstand – sonst ein Schacht zwischen den Fassaden, weder Hof noch Weg
  if (buildings.length >= 2) {
    let bad = 0;
    const axis = (q: V[]) => {
      const e0 = sub(q[1], q[0]), e1 = sub(q[2], q[1]);
      const long = Math.hypot(e0.x, e0.y) >= Math.hypot(e1.x, e1.y) ? e0 : e1;
      const L = Math.hypot(long.x, long.y);
      return { u: mul(long, 1 / L), L, short: Math.min(Math.hypot(e0.x, e0.y), Math.hypot(e1.x, e1.y)) };
    };
    for (let i = 0; i < quads.length; i++)
      for (let j = i + 1; j < quads.length; j++) {
        const H = ACTIVE_FH.first + (Math.max(1, Math.max(floors[i], floors[j])) - 1) * ACTIVE_FH.floor;
        /* Jury A 15.12.2026 (tief-schmal): Freiraum zwischen parallelen Fassaden braucht 1,5 × Traufhöhe */
        const Hn = 1.5 * H;
        let worst = 0;
        for (const qa of quads[i])
          for (const qb of quads[j]) {
            if (qa.length !== 4 || qb.length !== 4) continue;
            // billige Vorprüfung: umschließende Rechtecke weiter als die Traufhöhe auseinander
            const xa = qa.map((p) => p.x), ya = qa.map((p) => p.y), xb = qb.map((p) => p.x), yb = qb.map((p) => p.y);
            if (Math.max(Math.min(...xa) - Math.max(...xb), Math.min(...xb) - Math.max(...xa), Math.min(...ya) - Math.max(...yb), Math.min(...yb) - Math.max(...ya)) >= Hn) continue;
            const A = axis(qa), B = axis(qb);
            if (A.L < 1.5 * A.short || B.L < 1.5 * B.short) continue;
            if (Math.abs(dot(A.u, B.u)) < Math.cos((15 * Math.PI) / 180)) continue;
            const g = polygonDistance(qa, qb);
            if (g <= 1 || g >= Hn) continue;
            // Überdeckung längs der Achse: die Längsseiten müssen sich gegenüberstehen, nicht nur die Stirnseiten
            const pa = qa.map((p) => dot(p, A.u)), pb = qb.map((p) => dot(p, A.u));
            const ov = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
            const share = ov / Math.min(A.L, B.L);
            if (share < 0.5) continue;
            worst = Math.max(worst, clamp01((Hn - g) / (Hn - H)) * share);
          }
        bad += worst;
      }
    add('E12', bad / (buildings.length - 1));
  }
  // E13 Restsolitär (Jury 15.12.2026, stumpfe Ecke/Knick): ein kleines einteiliges Haus abseits der Straße, frei zwischen den
  // anderen – Füllmasse ohne Bezug; besser als Flügel an ein anderes Haus oder weglassen
  if (buildings.length >= 3) {
    const foot = buildings.map((b) => b.parts.reduce((s, p) => s + polygonArea(p.quad), 0));
    const total = foot.reduce((s, x) => s + x, 0);
    const streets = c.edges.filter((e) => e.kind === 'street');
    let bad = 0;
    buildings.forEach((b, i) => {
      if (b.shape === 'polygon' || b.parts.length !== 1 || foot[i] > 0.2 * total) return;
      const q = b.parts[0].quad;
      if (streets.some((e) => q.some((v) => distPointSegment(v, e.a, e.b) < 8))) return;
      const attached = buildings.some((o, j) => j !== i && o.parts.some((p) => polygonDistance(p.quad, q) <= 1));
      if (!attached) bad += 1;
    });
    add('E13', bad / buildings.length);
  }
  // E14 Hinterland niedrig (Jury A 15.12.2026, fahne): ein Haus ohne Fassade an einer Straße (nur über Stiel oder Hof erschlossen)
  // überragt mit mehr als 5 G das Hinterland
  const streetsE14 = c.edges.filter((e) => e.kind === 'street');
  /* nur Hinterlieger (Fahne): Straßenkanten zusammen kürzer als 20 m */
  if (buildings.length && c.active.includes('E14') && streetsE14.reduce((t, e) => t + e.length, 0) < 20) {
    const streets = streetsE14;
    let bad = 0;
    buildings.forEach((b, i) => {
      if ((floors[i] ?? 0) <= 5) return;
      // Straßenfront: eine Fassade parallel zur Straße (± 15°), beide Enden höchstens 6 m vor der Straßengrenze (Jury A)
      const front = b.parts.some((p) => p.quad.some((v, k) => {
        const w = p.quad[(k + 1) % p.quad.length];
        const L = dist(v, w);
        return L >= 8 && streets.some((e) => Math.abs(dot(mul(sub(w, v), 1 / L), mul(sub(e.b, e.a), 1 / e.length))) > Math.cos((15 * Math.PI) / 180) && distPointSegment(v, e.a, e.b) <= 6 && distPointSegment(w, e.a, e.b) <= 6);
      }));
      if (front) return;
      /* zweite Reihe: nur Häuser, die ganz mehr als 15 m hinter jeder Straße stehen */
      if (b.parts.some((p) => streets.some((e) => p.quad.some((v) => distPointSegment(v, e.a, e.b) <= 15)))) return;
      bad += clamp01((floors[i] - 5) / 2);
    });
    add('E14', bad / buildings.length);
  }
  // E9 Winkel ohne Stummel (Jury 15.12.2026): kurzer Schenkel (Achse bis Knie) mindestens 35 % des langen und LEG_SHORT m
  {
    let bad = 0, nL = 0;
    for (const b of buildings) {
      if (b.shape !== 'L' || b.points.length !== 3) continue;
      nL++;
      const la = dist(b.points[0], b.points[1]), lb = dist(b.points[1], b.points[2]);
      const lo = Math.min(la, lb), hi = Math.max(la, lb);
      bad += Math.max(clamp01((0.35 * hi - lo) / (0.2 * hi)), clamp01((LEG_SHORT - lo) / 6));
    }
    if (nL) add('E9', bad / nL);
  }

  // C9 Inseln: Haus weiter als ISLAND_REACH von jeder Zonenkante und nicht an ein anderes Haus angebaut (≤ 1 m)
  if (buildings.length >= 2) {
    const ring = c.edges.map((e) => e.a);
    let isl = 0;
    quads.forEach((qs, i) => {
      const pts = qs.flat();
      // am Rand: höchstens Abstandsfläche + ISLAND_SLACK von der Grenze (Jury 15.12.2026), höchstens ISLAND_REACH
      const h = ACTIVE_FH.first + (Math.max(1, floors[i]) - 1) * ACTIVE_FH.floor;
      const reach = Math.min(ISLAND_REACH, Math.max(3, 0.4 * h) + ISLAND_SLACK);
      if (Math.min(...pts.map((p) => distToPolygonBoundary(p, ring))) < reach) return;
      for (let j = 0; j < quads.length; j++) {
        if (j === i) continue;
        for (const q of quads[j]) if (pts.some((p) => pointInPolygon(p, q) || distToPolygonBoundary(p, q) <= 1)) return;
      }
      isl++;
    });
    add('C9', (2 * isl) / buildings.length);
  }

  // E3 Typologien
  {
    /* angebaute Teile (Eckhaus + Schenkel) sind ein Winkel, keine drei Typologien */
    const grp = buildingGroups(buildings);
    const shapeOf = (i: number) => (grp.filter((x) => x === grp[i]).length > 1 ? 'L' : buildings[i].shape);
    add('E3', ramp('E3', new Set(buildings.map((_, i) => shapeOf(i))).size));
  }

  // C7 Zeilenschar: ≥ 3 Riegel gleicher Richtung (±3°) und Länge (±15 %)
  const slabs = buildings.filter((b) => b.shape === 'slab' && b.points.length === 2).map((b) => ({ deg: ((Math.atan2(b.points[1].y - b.points[0].y, b.points[1].x - b.points[0].x) * 180) / Math.PI + 360) % 180, L: dist(b.points[0], b.points[1]) }));
  if (slabs.length >= 3 && slabs.some((s) => slabs.filter((o) => Math.min(Math.abs(o.deg - s.deg), 180 - Math.abs(o.deg - s.deg)) <= 3 && Math.abs(o.L - s.L) <= 0.15 * s.L).length >= 3)) add('C7', 1);

  // D2 Abstaffeln zum Nachbarn, D4 Körnung
  if (c.neighbours.meanFloors !== null) {
    let worst = 0;
    for (const e of c.edges) {
      if (e.neighbourHeight === null || (e.kind !== 'neighbour' && e.kind !== 'firewall')) continue;
      const nf = Math.max(1, Math.round((e.neighbourHeight - ACTIVE_FH.first) / ACTIVE_FH.floor) + 1);
      buildings.forEach((_, i) => {
        if (justified.has(i)) return;
        if (quads[i].some((q) => q.some((p) => { const o = -dot(sub(p, e.a), e.normal); const t = dot(sub(p, e.a), mul(sub(e.b, e.a), 1 / e.length)); return o >= 0 && o <= NEIGHBOUR_REACH_IN && t >= 0 && t <= e.length; }))) worst = Math.max(worst, Math.abs(floors[i] - nf));
      });
    }
    add('D2', ramp('D2', worst));
    const grain = Math.max(GRAIN_MIN, c.neighbours.medianLength ?? 0);
    let longest = 0;
    for (const b of buildings) for (let k = 1; k < b.points.length; k++) longest = Math.max(longest, dist(b.points[k - 1], b.points[k]));
    add('D4', ramp('D4', longest / grain));
  }

  siteStats.computed++;
  siteStats.ms += performance.now() - t0;
  return sum;
}

const add2 = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const dirOf = (deg: number): V => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });

function centroidOf(qs: V[][]): V {
  let x = 0, y = 0, n = 0;
  for (const q of qs) for (const p of q) {
    x += p.x;
    y += p.y;
    n++;
  }
  return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
}

/** halbe Ausdehnung der Teile (m) */
function spanOf(qs: V[][]): number {
  const c = centroidOf(qs);
  let r = 0;
  for (const q of qs) for (const p of q) r = Math.max(r, dist(c, p));
  return r;
}

/** Punkt höchstens `reach` von einem Viereck entfernt (innen = 0) */
function nearQuad(p: V, q: V[], reach: number): boolean {
  if (pointInPolygon(p, q)) return true;
  for (let k = 0; k < q.length; k++) if (distPointSegment(p, q[k], q[(k + 1) % q.length]) <= reach) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------------
// S2: Freiraum und Licht für die Spitzengruppe (Dok. 121 §11.5)

/** Restfläche: freie Zellen, in die kein Kreis dieses Halbmessers (m) passt (C1: schmaler als 12 m) [Ableitung] */
const REST_RADIUS = 6;
/** Hauptfreifläche (C2, C8): Kern mindestens so weit (m) von Häusern und Zonenrand – Gänge unter 12 m verbinden nicht */
const EDGE_CORE = 6;
/** Räume: Verschmelzen nur über Engstellen ≥ ROOM_NECK × Radius des kleineren Raums; Räume ab ROOM_MIN_PEAK (m) Radius */
const ROOM_NECK = 0.8;
const ROOM_MIN_PEAK = 5;
/** C8: Räume zählen ab dieser Fläche (m²); ein Raum allein ist ein Hof ab diesem Anteil gefasster Ränder; gegliedert ab diesem Anteil außerhalb der Mitte */
const ROOM_MIN_AREA = 400;
const ROOM_HOF = 0.7;
/** C8: Mitte gilt als zerfasert (Häuser als Halbinseln) unter dieser Konvexität */
const ROOM_FRAYED = 0.65;
/** C8: so viel des Rands der Mitte muss an Häusern liegen, auch bei gegliedertem Freiraum */
const ROOM_FRAMED = 0.65;
const ROOM_ZONED = 0.25;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** gegenüberliegende Fassaden: Überdeckung mindestens (m), Abstand höchstens (m) (C4) */
const FACING_OVERLAP = 4;
const FACING_MAX = 40;
/** Licht-Ersatz (C6): Fensterhöhe als Anteil der eigenen Höhe – das untere Drittel darf verschattet sein [Ableitung] */
const WINDOW_SHARE = 1 / 3;
/** C5: der höchste Bau gilt als südlich des Freiraums, wenn so weit (m) südlich von dessen Mitte */
const SOUTH_OF_FREE = 5;

interface SpaceGeom {
  /** Anteil Restfläche an der freien Fläche der Zone */
  rest: number;
  /** Anteil der freien Fläche weiter als FAR_FROM_HOUSE vom nächsten Haus (C11) */
  far: number;
  /** Anteil der größten zusammenhängenden Freifläche */
  largest: number;
  /** Mitte der größten Freifläche */
  centre: V | null;
  /** Konvexität der Hauptfreifläche (Kern ≥ REST_RADIUS von Häusern): Fläche / konvexe Hülle, 1 = konvex (C8) */
  convex: number;
  /** alle Freiräume (Kernflächen, ≥ EDGE_CORE von Häusern und Rand), größte zuerst: Fläche des Kerns (m²), Konvexität */
  spaces: { area: number; convex: number; centre: V }[];
  /** Freiräume nach Engstellen getrennt (Wasserscheide über den Abstand zu Häusern und Rand): Fläche (m²), Radius (m), Konvexität */
  rooms: { area: number; peak: number; convex: number; enclosed: number }[];
}

const SPACE_CACHE = new WeakMap<object, SpaceGeom>();

/** Anteil, mit dem C16 wirkt (Dok. 121 §13 R1): voll, wo nach zwei Haustiefen (2 × 13 m) kein Hof von 30 m bleibt, aus ab 34,5 m;
 * auf weiten Orten entscheidet die Fassung (Jury A 15.12.2026: sonst zerfallen dort Winkel in Einzelriegel) */
function c16Share(c: SiteContext): number {
  return clamp01((34.5 - (2 * zoneRadius(c.raster) - 26)) / 4.5);
}

/** größter Inkreisradius der Zone (m), Chamfer-Abstand zu Zellen außerhalb; je Raster gemerkt (Dok. 121 §13 R1) */
const ZONE_R = new WeakMap<object, number>();
function zoneRadius(r: SiteRaster): number {
  const hit = ZONE_R.get(r);
  if (hit !== undefined) return hit;
  const { nx, ny, cell, free } = r;
  const D = new Float32Array(nx * ny);
  const big = 1e9, d1 = cell, d2 = cell * Math.SQRT2;
  for (let k = 0; k < D.length; k++) D[k] = free[k] === FREE || free[k] === BLOCKED ? big : 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!D[k]) continue;
      let v = D[k];
      if (i > 0) v = Math.min(v, D[k - 1] + d1); else v = Math.min(v, d1);
      if (j > 0) v = Math.min(v, D[k - nx] + d1); else v = Math.min(v, d1);
      if (i > 0 && j > 0) v = Math.min(v, D[k - nx - 1] + d2);
      if (i < nx - 1 && j > 0) v = Math.min(v, D[k - nx + 1] + d2);
      D[k] = v;
    }
  let m = 0;
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (!D[k]) continue;
      let v = D[k];
      if (i < nx - 1) v = Math.min(v, D[k + 1] + d1); else v = Math.min(v, d1);
      if (j < ny - 1) v = Math.min(v, D[k + nx] + d1); else v = Math.min(v, d1);
      if (i < nx - 1 && j < ny - 1) v = Math.min(v, D[k + nx + 1] + d2);
      if (i > 0 && j < ny - 1) v = Math.min(v, D[k + nx - 1] + d2);
      D[k] = v;
      if (v > m) m = v;
    }
  ZONE_R.set(r, m);
  return m;
}

/**
 * Freiraum- und Lichtglieder S2 (≥ 0, Malus) für ein Layout. Der Rasterteil hängt nur von der Lage ab und wird je Gebäudeliste
 * gemerkt; Hofabstände und Licht hängen von den Geschossen ab und sind billig.
 */
export function siteSpace(buildings: readonly SiteBuilding[], floors: readonly number[], detail?: Record<string, number>, cachedOnly = false, ensemble = false): number {
  const c = ACTIVE;
  if (!c || !buildings.length) return 0;
  // Endbewertung: Layouts außerhalb der Spitzengruppe bekommen die Schranke statt einer Rasterrechnung (wie S1)
  if (cachedOnly && !SPACE_CACHE.has(buildings)) return spaceBound();
  const t0 = performance.now();
  let sum = 0;
  const add = (id: string, x: number) => {
    if (!(x > 0) || !c.active.includes(id) || (!ensemble && ENSEMBLE_ONLY.has(id))) return;
    const r = (!ensemble && GENERATOR_RULE.get(id)) || RULE.get(id)!;
    const v = r.weight * ACTIVE_FACTORS[r.group] * Math.min(1, x);
    sum += v;
    if (detail) detail[id] = (detail[id] ?? 0) + v;
  };
  const ramp = (id: string, x: number) => rampOf((!ensemble && GENERATOR_RULE.get(id)) || RULE.get(id)!, x);
  const heightOf = (f: number) => ACTIVE_FH.first + (Math.max(1, f) - 1) * ACTIVE_FH.floor;

  let g = SPACE_CACHE.get(buildings);
  if (!g) {
    g = spaceGeom(c.raster, buildings);
    SPACE_CACHE.set(buildings, g);
  }
  add('C1', ramp('C1', g.rest));
  add('C2', Math.max(0, 0.5 - g.largest) / 0.5);
  // C8 Gliederung (Nutzer 14.12.2026): Räume ab ROOM_MIN_AREA; ein Raum muss ein gefasster Hof sein, sonst Mitte mit
  // Randräumen (Anteil außerhalb der Mitte ≥ 25 %); gleich große Räume (zweiter ≥ 60 % des größten) ohne Mitte
  {
    const rooms = g.rooms.filter((r) => r.area >= ROOM_MIN_AREA);
    if (rooms.length) {
      const T = rooms.reduce((s0, r) => s0 + r.area, 0);
      const main = rooms[0];
      const zoned = (T - main.area) / T;
      // Mitte: von Häusern gefasst (Ränder an Häusern) und kompakt (keine Häuser als Halbinseln darin)
      /* einspringende Ecke (Jury A+B 15.12.2026, innen-eck): eine einzige große Mitte im Knick (r ≥ 18 m) gilt ab 55 % Fassung als gefasst */
      const big = oneReflex(c) && main.peak >= 18 && rooms.length === 1;
      const hof = clamp01(((big ? 0.55 : ROOM_HOF) - main.enclosed) / 0.3);
      const zon = clamp01((ROOM_ZONED - zoned) / ROOM_ZONED);
      // Kompaktheit relativ zur Zone: auf einem L-Grundstück ist auch der beste Hof L-förmig (Jury 15.12.2026)
      const kz = zoneConvexity(c.edges.map((e) => e.a));
      const convex = Math.min(1, main.convex / kz);
      const frayed = clamp01((ROOM_FRAYED - convex) / 0.3);
      const equal = rooms.length > 1 ? clamp01((rooms[1].area / main.area - 0.6) / 0.3) : 0;
      // die Mitte braucht auch mit Randräumen eine Fassung (sonst: zwei Häuser in einer Leere)
      const open = clamp01(((big ? 0.55 : ROOM_FRAMED) - main.enclosed) / 0.3);
      add('C8', Math.min(1, Math.max(hof * zon, frayed, open) + equal));
      // C11 Fläche nutzen (Jury 15.12.2026): weit von allen Häusern nur in einem gefassten Hof
      add('C11', clamp01((g.far - 0.03) / 0.12) * (1 - main.enclosed));
      add('C10', 1 - (big ? Math.min(1, main.enclosed / 0.55) : main.enclosed) * convex);
      // C14 Schlauchhof: Länge zu Breite aus Fläche und Radius des größten Kreises (Quadrat = 1), nur für einen gefassten Raum
      const stretch = main.area / (4 * main.peak * main.peak);
      add('C14', clamp01((stretch - 2.5) / 2) * clamp01((main.enclosed - 0.35) / 0.3));
    }
  }
  if (detail && (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.DBG_SP) (detail as Record<string, unknown>).spaces = g.rooms.map((x) => `${x.area.toFixed(0)}/r${x.peak.toFixed(0)}/k${x.convex.toFixed(2)}/g${x.enclosed.toFixed(2)}`).join(' ') as unknown as number;

  // Teile mit Höhe und nach außen zeigenden Kanten
  const parts: { q: V[]; b: number; H: number }[] = [];
  buildings.forEach((b, i) => b.parts.forEach((p) => parts.push({ q: p.quad, b: i, H: heightOf(floors[i]) })));
  const facades = parts.flatMap((p, pi) => {
    const m0 = centroidOf([p.q]);
    const same = parts.filter((o, oi) => oi !== pi && o.b === p.b);
    return p.q.flatMap((a, k) => {
      const b = p.q[(k + 1) % p.q.length];
      const L = dist(a, b);
      const d = L > 0 ? mul(sub(b, a), 1 / L) : { x: 1, y: 0 };
      let n = { x: d.y, y: -d.x };
      const m = mul(add2(a, b), 0.5);
      if (dot(sub(m, m0), n) < 0) n = mul(n, -1);
      // Fuge zu einem anderen Teil desselben Gebäudes (Abschnitt, Gehrung, Knie): keine Fassade
      const probe = add2(m, mul(n, 0.3));
      if (same.some((o) => pointInPolygon(probe, o.q))) return [];
      return [{ a, b, m, d, n, L, pi }];
    });
  });

  // C4 gegenüberliegende Fassaden: Abstand gegen die Höhe
  let worst = 0;
  for (let i = 0; i < facades.length; i++) {
    const f1 = facades[i];
    if (f1.L < FACING_OVERLAP) continue;
    for (let j = i + 1; j < facades.length; j++) {
      const f2 = facades[j];
      if (f2.pi === f1.pi || parts[f2.pi].b === parts[f1.pi].b || f2.L < FACING_OVERLAP || dot(f1.n, f2.n) > -0.95) continue;
      const gap = dot(sub(f2.m, f1.m), f1.n);
      if (gap <= 1 || gap > FACING_MAX) continue;
      const t = [dot(sub(f2.a, f1.a), f1.d), dot(sub(f2.b, f1.a), f1.d)].sort((x, y) => x - y);
      if (Math.min(f1.L, t[1]) - Math.max(0, t[0]) < FACING_OVERLAP) continue;
      const H = Math.max(parts[f1.pi].H, parts[f2.pi].H);
      worst = Math.max(worst, 1 - gap / H);
    }
  }
  add('C4', ramp('C4', worst));

  // C6 Licht-Ersatz: Südfassaden, deren Strahl zur Mittagssonne ein zu hohes Hindernis trifft
  const south = c.sun.south;
  let lenS = 0, lenBlocked = 0;
  const obstacles = [...parts.map((p) => ({ q: p.q, H: p.H, pi: parts.indexOf(p) })), ...c.solids.map((x) => ({ q: x.polygon, H: x.height, pi: -1 }))];
  for (const f of facades) {
    if (f.L < 3 || dot(f.n, south) < 0.5) continue;
    lenS += f.L;
    const hw = parts[f.pi].H * WINDOW_SHARE;
    const o = add2(f.m, mul(f.n, 0.05));
    let blocked = false;
    for (const ob of obstacles) {
      if (ob.pi === f.pi || ob.H <= hw) continue;
      const t = rayHit(o, south, ob.q);
      if (t > 0.5 && (ob.H - hw) * c.sun.factor > t) {
        blocked = true;
        break;
      }
    }
    if (blocked) lenBlocked += f.L;
  }
  if (lenS > 0) add('C6', ramp('C6', lenBlocked / lenS));

  // C12 Mitte besonnt (Freiraumjury 15.12.2026, R1): drei Strahlen aus der Mitte des Hauptfreiraums zur Sonne (Mittag und ±45 min am
  // 21. März); ein Bau, dessen Schatten über die Mitte reicht, kostet nach dem Anteil, um den er zu hoch ist
  if (g.centre && c.active.includes('C12')) {
    const tanA = Math.tan((c.sun.altitude * Math.PI) / 180);
    const west = { x: c.sun.south.y, y: -c.sun.south.x };
    let worst = 0;
    for (const sa of [-0.2, 0, 0.2]) {
      const d = norm(add2(c.sun.south, mul(west, sa)));
      for (const p of parts) {
        const t = rayHit(g.centre, d, p.q);
        if (!(t < Infinity) || t <= 0) continue;
        const reach = p.H / tanA;
        if (reach > t) worst = Math.max(worst, (reach - t) / reach);
      }
    }
    add('C12', ramp('C12', worst));
  }
  // C16 Mitte als Fläche besonnt (Dok. 121 §13 R2): neun Punkte im größten Kreis der Mitte, je drei Sonnenstände (≈ 10, 12, 14 Uhr
  // am 21. März); ein Punkt ist verschattet, wenn ein Bau in Sonnenrichtung höher steht, als sein Abstand trägt
  const c16w = c.active.includes('C16') ? c16Share(c) : 0;
  if (g.centre && g.rooms.length && c16w > 0) {
    const tanA = Math.tan((c.sun.altitude * Math.PI) / 180);
    const west = { x: c.sun.south.y, y: -c.sun.south.x };
    /* drei Ringe bis an den Rand des größten Kreises (Jury A+B 15.12.2026, innen-eck: der Rand der Mitte zählt mit) */
    const pts: V[] = [g.centre];
    for (const f of [0.35, 0.65, 0.95]) for (let a = 0; a < 8; a++) { const rr = f * g.rooms[0].peak, w = (a + (f === 0.65 ? 0.5 : 0)) * Math.PI / 4; pts.push(add2(g.centre, { x: rr * Math.cos(w), y: rr * Math.sin(w) })); }
    let n = 0, shade = 0;
    for (const pt of pts) {
      if (parts.some((p) => pointInPolygon(pt, p.q))) continue;
      n++;
      let sh = 0;
      for (const sa of [-0.9, 0, 0.9]) {
        const d = norm(add2(c.sun.south, mul(west, sa)));
        // am Vor- und Nachmittag steht die Sonne tiefer (≈ 30° statt 38° am 21.3. in 50° N)
        const tA = sa ? tanA * 0.75 : tanA;
        if (parts.some((p) => { const t = rayHit(pt, d, p.q); return t > 0 && t < Infinity && p.H / tA > t; })) sh++;
      }
      shade += sh >= 2 ? 1 : sh / 3;
    }
    if (n) add('C16', c16w * ramp('C16', shade / n));
  }
  // C5 hoher Bau südlich des Freiraums
  if (g.centre && buildings.length > 1) {
    const lo = Math.min(...floors), hi = Math.max(...floors);
    if (hi >= lo + 2) {
      const k = floors.indexOf(hi);
      const cc = centroidOf(buildings[k].parts.map((p) => p.quad));
      if (dot(sub(cc, g.centre), south) > SOUTH_OF_FREE) add('C5', 1);
    }
  }
  siteStats.space++;
  siteStats.spaceMs += performance.now() - t0;
  return sum;
}

/** Länge von [s0, s1], die von den Intervallen überdeckt ist */
function coveredLength(iv: [number, number][], s0: number, s1: number): number {
  const xs = iv.map(([a, b]) => [Math.max(a, s0), Math.min(b, s1)] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let cov = 0, end = -Infinity;
  for (const [a, b] of xs) {
    if (b <= end) continue;
    cov += b - Math.max(a, end);
    end = b;
  }
  return cov;
}

/** Hat das Haus eine Fassade parallel zur Kante bis `reach` davor? */
function coverOfOne(e: SiteEdge, qs: V[][], reach: number): boolean {
  const d = mul(sub(e.b, e.a), 1 / e.length);
  for (const q of qs)
    for (let k = 0; k < q.length; k++) {
      const p0 = q[k], p1 = q[(k + 1) % q.length];
      const L = dist(p0, p1);
      if (L < 4) continue;
      const dq = mul(sub(p1, p0), 1 / L);
      if (Math.abs(d.x * dq.y - d.y * dq.x) > PARALLEL_SIN) continue;
      const off = -dot(sub(mul(add2(p0, p1), 0.5), e.a), e.normal);
      if (off < -1 || off > reach) continue;
      const t0 = dot(sub(p0, e.a), d), t1 = dot(sub(p1, e.a), d);
      if (Math.max(t0, t1) > 0 && Math.min(t0, t1) < e.length) return true;
    }
  return false;
}

/** Abstand entlang des Strahls bis zum Rand des Vielecks (Infinity = kein Treffer) */
function rayHit(o: V, d: V, q: V[]): number {
  let best = Infinity;
  for (let k = 0; k < q.length; k++) {
    const a = q[k], b = q[(k + 1) % q.length];
    const e = sub(b, a);
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-9) continue;
    const w = sub(a, o);
    const t = (w.x * e.y - w.y * e.x) / den;
    const u = (w.x * d.y - w.y * d.x) / den;
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

/** Rasterteil von S2: Restflächen (Öffnen mit REST_RADIUS) und größte zusammenhängende Freifläche */
/** Fläche / Fläche der konvexen Hülle (1 = konvex) */
function zoneConvexity(ring: V[]): number {
  const pts = [...ring].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: V[] = [], hi: V[] = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of [...pts].reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  const hull = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  const h = Math.abs(polygonArea(hull));
  return h > 0 ? Math.max(0.3, Math.min(1, Math.abs(polygonArea(ring)) / h)) : 1;
}

const REFLEX = new WeakMap<SiteContext, boolean>();
/** Zone mit genau einer Innenecke über 240° (Wendung gegen den Umlaufsinn > 60°), je Kontext einmal gerechnet */
function oneReflex(c: SiteContext): boolean {
  let r = REFLEX.get(c);
  if (r !== undefined) return r;
  const zv = c.edges.map((e) => e.a), zvn = zv.length;
  const turn = zv.map((p, i) => { const pr = zv[(i - 1 + zvn) % zvn], nx = zv[(i + 1) % zvn]; return Math.atan2((p.x - pr.x) * (nx.y - p.y) - (p.y - pr.y) * (nx.x - p.x), (p.x - pr.x) * (nx.x - p.x) + (p.y - pr.y) * (nx.y - p.y)); });
  const tsum = turn.reduce((t, x) => t + x, 0);
  REFLEX.set(c, (r = turn.filter((t) => t * tsum < 0 && Math.abs(t) > Math.PI / 3).length === 1));
  return r;
}

/** gefasster Anteil der größten Mitte (0…1), für Endvarianten, die nur übernommen werden, wenn sie die Mitte besser fassen */
export function mainEnclosed(buildings: readonly SiteBuilding[]): number {
  const c = ACTIVE;
  if (!c || !buildings.length) return 0;
  const g = spaceGeom(c.raster, buildings);
  return g.rooms.length ? g.rooms[0].enclosed : 0;
}

function spaceGeom(r: SiteRaster, buildings: readonly SiteBuilding[]): SpaceGeom {
  const { nx, ny, x0, y0, cell } = r;
  const N = nx * ny;
  // 0 = Hindernis (Gebäude, Baum, Reservierung), 1 = frei in der Zone, 2 = außen (offen)
  const g = buf('g', N);
  g.set(r.free);
  for (const b of buildings)
    for (const p of b.parts) {
      let qx0 = Infinity, qy0 = Infinity, qx1 = -Infinity, qy1 = -Infinity;
      for (const v of p.quad) {
        qx0 = Math.min(qx0, v.x); qy0 = Math.min(qy0, v.y); qx1 = Math.max(qx1, v.x); qy1 = Math.max(qy1, v.y);
      }
      const i0 = Math.max(0, Math.floor((qx0 - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((qx1 - x0) / cell));
      const j0 = Math.max(0, Math.floor((qy0 - y0) / cell)), j1 = Math.min(ny - 1, Math.floor((qy1 - y0) / cell));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) if (g[j * nx + i] !== BLOCKED && pointInPolygon({ x: x0 + (i + 0.5) * cell, y: y0 + (j + 0.5) * cell }, p.quad)) g[j * nx + i] = BLOCKED;
    }
  // Abstand zum nächsten Hindernis (Chamfer, zwei Durchläufe), dann Kern = weiter als REST_RADIUS, dann Abstand zum Kern
  const D1 = chamfer(g, nx, ny, cell, (v) => v === BLOCKED, buf('d1', N));
  const core = buf('core', N);
  for (let k = 0; k < N; k++) core[k] = g[k] !== BLOCKED && D1[k] >= REST_RADIUS ? 1 : 0;
  const D2 = chamfer(core, nx, ny, cell, (v) => v === 1, buf('d2', N));
  let inside = 0, rest = 0, far = 0;
  for (let k = 0; k < N; k++) {
    if (g[k] !== FREE) continue;
    inside++;
    if (D2[k] > REST_RADIUS) rest++;
    if (D1[k] > FAR_FROM_HOUSE) far++;
  }
  // Hauptfreifläche: größte zusammenhängende Fläche des Kerns (frei, ≥ REST_RADIUS von Häusern, 4er-Nachbarschaft). Ein Hof
  // ist ein Kern, eine Streuung ein Netz aus Gängen um die Häuser – das zeigt die Konvexität (Fläche / konvexe Hülle).
  const seen = buf('seen', N);
  seen.fill(0, 0, N);
  const stack = buf('stack', N);
  // Kern der Hauptfläche auch fern vom Zonenrand: Streifen am Rand sind Vorzone bzw. Abstandsfläche, sie verbinden nichts
  const D0 = chamfer(g, nx, ny, cell, (v) => v === BLOCKED || v === OUTSIDE || v === FRAMED, buf('d0', N));
  const isCore = (k: number) => g[k] === FREE && D0[k] >= EDGE_CORE;
  let coreAll = 0;
  for (let k = 0; k < N; k++) if (isCore(k)) coreAll++;
  // je Freiraum (Komponente des Kerns): Fläche (Zellen), Mitte, Konvexität (Fläche / Hülle aus den Zeilenenden)
  const spaces: { cells: number; centre: V; convex: number }[] = [];
  const lo = new Float64Array(ny), hi = new Float64Array(ny);
  for (let k0 = 0; k0 < N; k0++) {
    if (!isCore(k0) || seen[k0]) continue;
    let top = 0, size = 0, sx = 0, sy = 0;
    lo.fill(Infinity);
    hi.fill(-Infinity);
    stack[top++] = k0;
    seen[k0] = 1;
    while (top) {
      const k = stack[--top];
      size++;
      const i = k % nx, j = (k / nx) | 0;
      sx += i;
      sy += j;
      if (i < lo[j]) lo[j] = i;
      if (i > hi[j]) hi[j] = i;
      if (i > 0 && isCore(k - 1) && !seen[k - 1]) { seen[k - 1] = 1; stack[top++] = k - 1; }
      if (i < nx - 1 && isCore(k + 1) && !seen[k + 1]) { seen[k + 1] = 1; stack[top++] = k + 1; }
      if (j > 0 && isCore(k - nx) && !seen[k - nx]) { seen[k - nx] = 1; stack[top++] = k - nx; }
      if (j < ny - 1 && isCore(k + nx) && !seen[k + nx]) { seen[k + nx] = 1; stack[top++] = k + nx; }
    }
    const pts: V[] = [];
    for (let j = 0; j < ny; j++) {
      if (lo[j] === Infinity) continue;
      pts.push({ x: lo[j], y: j }, { x: lo[j], y: j + 1 }, { x: hi[j] + 1, y: j }, { x: hi[j] + 1, y: j + 1 });
    }
    const ha = Math.abs(polygonArea(convexHull(pts)));
    spaces.push({ cells: size, centre: { x: x0 + (sx / size + 0.5) * cell, y: y0 + (sy / size + 0.5) * cell }, convex: ha > 0 ? Math.min(1, size / ha) : 1 });
  }
  spaces.sort((p, q) => q.cells - p.cells);
  const rooms = roomsOf(g, D0, nx, ny, cell);

  const largest = spaces[0]?.cells ?? 0;
  const centre = spaces[0]?.centre ?? null;
  const convex = spaces[0]?.convex ?? 1;
  return { rest: inside ? rest / inside : 0, far: inside ? far / inside : 0, largest: coreAll ? largest / coreAll : 1, centre, convex, spaces: spaces.map((x) => ({ area: x.cells * cell * cell, convex: x.convex, centre: x.centre })), rooms };
}

/**
 * Räume des Freiraums (Nutzer 14.12.2026: Mitte und Randräume): Zellen nach dem Abstand D zu Häusern und Zonenrand absteigend,
 * Vereinigung benachbarter Zellen; zwei Räume verschmelzen nur, wenn die Engstelle (D an der Berührung) mindestens NECK × dem
 * Radius des kleineren Raums ist. Fugen zwischen Häusern trennen also Räume, weite Öffnungen nicht.
 */
function roomsOf(g: Uint8Array, D: Float32Array, nx: number, ny: number, cell: number): { area: number; peak: number; convex: number; enclosed: number }[] {
  const N = nx * ny;
  // freie Zellen nach Abstand absteigend (Eimer zu 1/8 Zelle statt Vergleichssortierung)
  let maxD = 0, nFree = 0;
  for (let k = 0; k < N; k++) if (g[k] === FREE) { nFree++; if (D[k] > maxD) maxD = D[k]; }
  const Q = 8;
  const nb = Math.ceil(maxD * Q) + 2;
  const bucket = (k: number) => nb - 1 - Math.min(nb - 1, Math.round(D[k] * Q));
  const start = new Int32Array(nb + 1);
  for (let k = 0; k < N; k++) if (g[k] === FREE) start[bucket(k) + 1]++;
  for (let i = 1; i <= nb; i++) start[i] += start[i - 1];
  const idx = new Int32Array(nFree);
  for (let k = 0; k < N; k++) if (g[k] === FREE) idx[start[bucket(k)]++] = k;
  const parent = new Int32Array(N).fill(-1);
  const peak = new Float32Array(N);
  const size = new Int32Array(N);
  const find = (k: number): number => {
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]];
      k = parent[k];
    }
    return k;
  };
  const rs = [0, 0, 0, 0];
  for (let t = 0; t < nFree; t++) {
    const k = idx[t];
    const i = k % nx, j = (k / nx) | 0;
    let nr = 0;
    for (let q = 0; q < 4; q++) {
      const m = q === 0 ? (i > 0 ? k - 1 : -1) : q === 1 ? (i < nx - 1 ? k + 1 : -1) : q === 2 ? (j > 0 ? k - nx : -1) : j < ny - 1 ? k + nx : -1;
      if (m < 0 || parent[m] < 0) continue;
      const r = find(m);
      let seen = false;
      for (let u = 0; u < nr; u++) if (rs[u] === r) seen = true;
      if (!seen) rs[nr++] = r;
    }
    if (!nr) {
      parent[k] = k;
      peak[k] = D[k];
      size[k] = 1;
      continue;
    }
    let main = rs[0];
    for (let u = 1; u < nr; u++) if (peak[rs[u]] > peak[main]) main = rs[u];
    parent[k] = main;
    size[main]++;
    for (let u = 0; u < nr; u++) {
      const r = rs[u];
      if (r === main) continue;
      if (D[k] >= ROOM_NECK * Math.min(peak[main], peak[r])) {
        parent[r] = main;
        size[main] += size[r];
      }
    }
  }
  // Räume mit Radius ≥ ROOM_MIN_PEAK; Konvexität aus den Zeilenenden der zugewiesenen Zellen
  const slot = new Map<number, number>();
  const rooms: { r: number; lo: Int32Array; hi: Int32Array; n: number; b: number; o: number }[] = [];
  for (let t = 0; t < nFree; t++) {
    const k = idx[t];
    const r = find(k);
    if (peak[r] < ROOM_MIN_PEAK) continue;
    let si = slot.get(r);
    if (si === undefined) {
      si = rooms.length;
      slot.set(r, si);
      rooms.push({ r, lo: new Int32Array(ny).fill(nx), hi: new Int32Array(ny).fill(-1), n: 0, b: 0, o: 0 });
    }
    const e = rooms[si];
    const i = k % nx, j = (k / nx) | 0;
    e.n++;
    // Rand des Raums: an Häusern (gefasst) oder am Zonenrand (offen)
    if (i > 0) { const v = g[k - 1]; if (v === BLOCKED) e.b++; else if (v === OUTSIDE) e.o++; else if (v === FRAMED) { e.b += 0.5; e.o += 0.5; } }
    if (i < nx - 1) { const v = g[k + 1]; if (v === BLOCKED) e.b++; else if (v === OUTSIDE) e.o++; else if (v === FRAMED) { e.b += 0.5; e.o += 0.5; } }
    if (j > 0) { const v = g[k - nx]; if (v === BLOCKED) e.b++; else if (v === OUTSIDE) e.o++; else if (v === FRAMED) { e.b += 0.5; e.o += 0.5; } }
    if (j < ny - 1) { const v = g[k + nx]; if (v === BLOCKED) e.b++; else if (v === OUTSIDE) e.o++; else if (v === FRAMED) { e.b += 0.5; e.o += 0.5; } }
    if (i < e.lo[j]) e.lo[j] = i;
    if (i > e.hi[j]) e.hi[j] = i;
  }
  const out: { area: number; peak: number; convex: number; enclosed: number }[] = [];
  for (const e of rooms) {
    const pts: V[] = [];
    for (let j = 0; j < ny; j++) {
      if (e.hi[j] < 0) continue;
      const l = e.lo[j], h = e.hi[j];
      pts.push({ x: l, y: j }, { x: l, y: j + 1 }, { x: h + 1, y: j }, { x: h + 1, y: j + 1 });
    }
    const ha = Math.abs(polygonArea(convexHull(pts)));
    out.push({ area: e.n * cell * cell, peak: peak[e.r], convex: ha > 0 ? Math.min(1, e.n / ha) : 1, enclosed: e.b + e.o ? e.b / (e.b + e.o) : 0 });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** Konvexe Hülle (monotone Kette) */
function convexHull(ps: V[]): V[] {
  const p = [...ps].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: V[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: V[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Chamfer-Abstand (m) jeder Zelle zur nächsten Quellzelle */
const BUF = { d0: new Float32Array(0), d1: new Float32Array(0), d2: new Float32Array(0), core: new Uint8Array(0), seen: new Uint8Array(0), stack: new Int32Array(0), g: new Uint8Array(0) };
function buf<K extends keyof typeof BUF>(k: K, n: number): (typeof BUF)[K] {
  if (BUF[k].length < n) (BUF as Record<string, unknown>)[k] = new (BUF[k].constructor as new (n: number) => (typeof BUF)[K])(n);
  return BUF[k];
}

function chamfer(src: Uint8Array, nx: number, ny: number, cell: number, isSource: (v: number) => boolean, D: Float32Array): Float32Array {
  const N = nx * ny;
  const a = cell, b = cell * Math.SQRT2;
  for (let k = 0; k < N; k++) D[k] = isSource(src[k]) ? 0 : 1e9;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      let d = D[k];
      if (i > 0) d = Math.min(d, D[k - 1] + a);
      if (j > 0) {
        d = Math.min(d, D[k - nx] + a);
        if (i > 0) d = Math.min(d, D[k - nx - 1] + b);
        if (i < nx - 1) d = Math.min(d, D[k - nx + 1] + b);
      }
      D[k] = d;
    }
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      let d = D[k];
      if (i < nx - 1) d = Math.min(d, D[k + 1] + a);
      if (j < ny - 1) {
        d = Math.min(d, D[k + nx] + a);
        if (i < nx - 1) d = Math.min(d, D[k + nx + 1] + b);
        if (i > 0) d = Math.min(d, D[k + nx - 1] + b);
      }
      D[k] = d;
    }
  return D;
}
