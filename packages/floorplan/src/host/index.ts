/**
 * Öffentliche Server-Schnittstelle von @plotra/floorplan.
 *
 * Dieses Paket läuft ausschließlich serverseitig (apps/api). Es darf nie in ein Browser-Bundle gelangen
 * (siehe docs: Schutz des Algorithmus). Die Host-Schicht setzt die Voreinstellungen für den öffentlichen Betrieb:
 *  - Referenzmodus aus (Referenzbibliothek ist nur für interne Testbuilds freigegeben),
 *  - Strategie-Katalog aus (nicht zur Auslieferung freigegeben).
 */
import type { GenInput, GenResult, RulesJson, Variant, Candidate, StateProfilesFile, WorkerInitData } from '@/model';
import rulesJson from '@/data/rules.json';
import stateProfilesJson from '@/data/state-profiles.json';
import { generateSync, newCaches, type GenerateSyncOptions, type PipelineCaches } from '@/gen/pipeline';
import { bundledAttributionText, loadBundledData } from '@/rules';
import { hash64Hex } from '@/core';
import { offsetPolygon, polygonArea } from '@/geom';
import { planToBuilding, type BlockFrame } from './adapter';
import { SKEW_UNSAFE, variantToDTO, type FloorPlanVariantDTO, type SkewStage } from './dto';
import { checkPlanDTO, countByRule, unitHoles, type DtoRuleId, type DtoViolation } from './dtoChecks';
import { checkSkewVariant, skewDTOAll, type SkewBend, type SkewOptions, type SkewRules } from './skew';
import { checkSkewVariant as checkSkewVariantLegacy, skewDTOAll as skewDTOAllLegacy } from './skewLegacy';
import { clipModelAtParty, clipWallAtParty, markModelSkew, modelToBuilding, singleCoreWalls, withModelProbe, type FloorPlanModelDTO } from './model';
import { extendLiftWalls, fitLiftsToSlantedWalls, mergeLandings } from './landing';
import { skewModelVariant } from './skewModel';
import { settleVariantFurniture } from './furnitureSettle';
import { knotDTOAll } from './knot';
import { knotCheck, placeFugeDTO, placeKeilDTO, type FugeFrame, type KeilFrame, type KnotProfile } from './keil';
import { chamferVariant, flushCoreWalls, placeFanArmDTO, roomsFollowModel, type FanArmFrame } from './windmill';

/** Prüfung nach dem Setzen am Knoten (Dok. 70 §7): Regeln des Profils wie beim Zurückdrehen schiefer Ecken, Räume höchstens 15 % kleiner */
function knotRulesOf(profile: KnotProfile | undefined) {
  return profile ? skewRulesOf([{ profile } as unknown as SkewBend]) : undefined;
}
function knotCheckOf(profile: KnotProfile | undefined) {
  const rules = knotRulesOf(profile);
  return knotCheck(rules, (b, a, r) => checkSkewVariant(b, a, [], r, SKEW_MODEL_MAX_ROOM_LOSS).violations);
}
import { profileView, resolveProfileForInput } from '@/rules';
import { createNodeGenerator, serverWorkerCount, type GenerateRunOptions, type Generator, type NodeGeneratorOptions } from '@/worker';

export type { GenInput, GenResult, Variant, FloorPlan, WorkerInitData } from '@/model';
export { newCaches, type PipelineCaches, type GenerateSyncOptions };
/** nur Diagnose/Benchmark (scripts/bench-buildings.mjs): Zeitmessung je Stufe und Leeren des Modul-Memos */
export { stageTimer, type StageTimer } from '@/core';
export { resetDeriveMemo } from '@/gen/pipeline';
export { resolveProjectOptions, defaultProjectOptions } from '@/core';
// Landesrecht als Daten: Profile der ausgelieferten state-profiles.json, Rückfall MBO (docs/landesprofil-anlegen.md)
export { stateLaw, stateProfileIds, hasStateProfile, profileIdFor, type StateLaw, type LawTexts } from '@/core';
export { FALLBACK_STATE, LAND_IDS, type StateId, type LandId } from '@/model';
/** Musterverzeichnis (nur Lesen) für die Bibliotheksansicht der Web-App */
export { patternCatalog, type PatternCatalog, type CatalogPattern, type PatternPreview } from './catalog';
/** Eigene Wohnungsmuster des Büros (vom Assistenten entworfen): Prüfung, Prüfstand, Anleitung */
export { customPatternFromSpec, validCustomPatterns, benchCustomPattern, customPatternGuide, CUSTOM_PATTERN_PREFIX, NAMED_CONTRACTS, type CustomPatternSpec, type CustomPatternCheck, type CustomPatternBench } from './customPatterns';

let INIT: WorkerInitData | null = null;

/**
 * Regel- und Landesdaten (rules.json, state-profiles.json), einmal je Prozess geladen. Die Dateien werden mit zod
 * geprüft (Abbruch bei Paketfehlern), an den Generator gehen aber – wie in den Golden-Tests und im bisherigen
 * Browser-Host – die Rohdaten; die Normalisierung von loadRules würde die Ergebnis-Hashes verändern.
 */
export function initData(): WorkerInitData {
  if (!INIT) {
    loadBundledData();
    INIT = { rules: structuredClone(rulesJson) as unknown as RulesJson, stateProfiles: structuredClone(stateProfilesJson) as unknown as StateProfilesFile };
  }
  return INIT;
}

/**
 * Kurze CC-BY-4.0-Namensnennung für Oberfläche und Exporte (Urheber, Titel, Lizenz, Quelle, Hinweis auf Änderung).
 * Der vollständige interne Text (bundledAttributionText) beschreibt die Datenaufbereitung und wird nicht ausgeliefert.
 */
export const PUBLIC_ATTRIBUTION =
  'Raumgrößen-Statistik abgeleitet aus: Swiss Dwellings v3.0.0 (Archilyse AG, doi:10.5281/zenodo.7788422) und 3C-SD (Carlone, Albrecht, Huhnt, TU Berlin, doi:10.14279/depositonce-26718), jeweils CC BY 4.0 (creativecommons.org/licenses/by/4.0), verändert.';

export function attributionText(): string | null {
  return bundledAttributionText() ? PUBLIC_ATTRIBUTION : null;
}

/** Erzwingt die Optionen des öffentlichen Betriebs; alle übrigen Eingaben bleiben unverändert. */
export function publicInput(input: GenInput): GenInput {
  return { ...input, options: { ...input.options, referenceMode: false, strategies: 'aus' } };
}

export interface GenerateOptions extends GenerateSyncOptions {
  /** nur für interne Tests: Eingabe unverändert durchreichen (Referenzmodus/Strategien wie angegeben) */
  internal?: boolean;
}

/** Erzeugt Grundrissvarianten in einem Thread (deterministisch; gleiche Eingabe → gleiche resultHash-Werte). */
export function generate(input: GenInput, opts: GenerateOptions = {}): GenResult {
  const { internal, ...rest } = opts;
  return generateSync(internal ? input : publicInput(input), initData(), rest);
}

export { serverWorkerCount, type Generator, type GenerateRunOptions };
export type { GenerationHandle, GenProgress } from '@/model';

/**
 * Generator mit Rechenprozessen für den Server (worker_threads, Work-Stealing, Zwischenergebnisse). Erzwingt die
 * Optionen des öffentlichen Betriebs (publicInput). Ergebnisse sind identisch mit `generate` (Determinismus).
 */
export function createServerGenerator(o: Omit<NodeGeneratorOptions, 'init' | 'deriveStore'> & { internal?: boolean; /** SQLite-Datei für die Wohnungs-Ableitungen; ohne: nur Arbeitsspeicher */ deriveStorePath?: string } = {}): Generator {
  const { internal, deriveStorePath, ...rest } = o;
  // Performance 09.12.2026: mehrere Läufe zugleich (gemeinsame Job-Schlange, Ergebnis je Lauf unverändert); Zwischenauswahl nur noch
  // jede Sekunde – der Server zeigt sie höchstens alle 2 s als Vorschau
  const g = createNodeGenerator({ concurrent: true, partialIntervalMs: 1000, ...rest, init: initData(), ...(deriveStorePath ? { deriveStore: { path: deriveStorePath, version: generatorVersion() } } : {}) });
  return {
    generate: (input, ro) => g.generate(internal ? input : publicInput(input), ro),
    rescore: (...a) => g.rescore(...a),
    dispose: () => g.dispose(),
  };
}

export { fanArmGenInput, fanArmWarp, fanArmPlate, fanArmBlocks, placeFanArmDTO, type FanArmSpec, type FanArmFrame } from './windmill';
export { keilGenInput, keilWarp, keilPlate, placeKeilDTO, fugeGenInput, fugeWarp, placeFugeDTO, type KeilSpec, type KeilFrame, type FugeSpec, type FugeFrame } from './keil';
export { learnedGenFields, type LearnedSettings, blockToGenInput, blockToGenInputs, splitObliqueCorners, blocksOfBuilding, type EngineBuildingLike, planToBuilding, toMix, ENGINE_UNIT_TO_ZI, ZI_TO_ENGINE_UNIT, DEFAULT_MIX, type BlockGeometry, type BlockFrame, type ProjectSettings, type AdapterResult, type PtM } from './adapter';
export { rectifyBend, rectifyBends, rectifyTeilung, skewDTO, skewDTOAll, checkSkewVariant, MAX_SKEW_DEG, type SkewBend, type SkewRules } from './skew';
/** Prüfregeln auf dem ausgelieferten DTO (Dok. 53, E0): Messgröße, noch keine Nutzerregel */
export { checkPlanDTO, countByRule, narrowStrips, facadeDirections, unitHoles, DTO_RULES, type DtoViolation, type DtoRuleId, type DtoCheckOptions } from './dtoChecks';
/** Bauteilmodell im DTO (Dok. 53 E2) */
export { modelToBuilding, warpModel, DIN18100_WIDTHS_MM, DIN18100_HEIGHTS_MM, DOOR_HEIGHT_MM, DOOR_REVEAL_MM, type FloorPlanModelDTO, type ModelWallDTO, type ModelDoorDTO, type ModelWindowDTO, type ModelOpeningDTO, type ModelFurnitureDTO, type ModelBalconyDTO, type ModelRoomDTO, type ModelSkewDTO, type ModelLiningDTO, type ModelPt, type ModelWallKind, type ModelWallFacade, type ModelDoorKind } from './model';
export type { FurnType } from '@/export';
export { teilungToAnchored, buildingToPlan, type Teilung, type TeilungCore, type TeilungField } from './teilung';
export { SKEW_UNSAFE, variantToDTO, resultToDTO, combinePlans, planCirculationShare, CIRCULATION_SHARE_LIMIT, FLOORPLAN_DTO_SCHEMA, type FloorPlanDTO, type FloorPlanVariantDTO, type FloorPlanUnitDTO, type FloorPlanRoomDTO, type FloorPlanDoorDTO, type FloorPlanWindowDTO, type FloorPlanFindingDTO, type FloorPlanGrade } from './dto';

const PACKAGE_VERSION = '0.1.0';
/**
 * Bei jeder Änderung am Inhalt des FloorPlanDTO erhöhen. Änderungen am Verhalten des Generators müssen hier NICHT mehr
 * eingetragen werden: der Build bettet einen Hash aller gebündelten Quelldateien ein (BUILD_HASH, scripts/build.mjs),
 * der in generatorVersion einfließt. 7 = Qualitätsstufe (grade) statt Bewertungszahl im DTO, 12.11.2026. 8 = leicht schiefe
 * Ecken (≤ 12°) rechtwinklig geplant und zurückgedreht (Trapezwohnung), 12.11.2026.
 * 12–18 wurden am 14./15.11.2026 in vier parallelen Zweigen unabhängig vergeben (Werte überschneiden sich):
 * - Zweig Diele: 12 = EK-4Zi-L-a mit schmalem Gang in der Flucht der Diele; 13 = schiefe Ecke ohne Kleinstkanten, Bad/Abstell/HWR
 *   nur noch letzter Ausgleichsraum; 14 = EK-4Zi-L-a bei tiefer Kerbe mit breitem Bad statt Schlauchbad 1 : 2, Zeichnungslinien der
 *   schiefen Ecke offen; 15 = breites Bad auch bei Kerbkanten abseits des Rasters.
 * - Zweig Umweltfaktoren: 12 = Regelwerk Umweltfaktoren (UMW-*-Befunde, Lärmseite in schiefen Ecken); 13 = UMW-L2 mit Stufe mäßig,
 *   Bad-Abwägung nur in Schachtreichweite; 14 = UMW-L1 in der Musterableitung, Hinweis bei Nebenräumen; 15 = UMW-L1/L3 ab Stufe
 *   mäßig, Projekteinstellung Straßenlärm (streetNoise); 16 = Stufe mäßig in Generator und Bericht mit gleicher Schwelle.
 * - Zweig Tiefe je Schenkel: 12 = Block.widths (Umriss mit Gehrung je Segmenttiefe, schiefe Ecken mit zwei Tiefen); 13 = stärkere
 *   Raumreserve im Gelenk schiefer Ecken mit zwei Tiefen.
 * - Zweig Laubengang: 12 = Kerne nur im Umriss; 13 = Galerie-Tag je Arm; 14 = Laubengang-Ecke als Stoß (Blockanfang an der
 *   Längsseite ist Trennwand); 15 = Eckabschnitt als Stoß zweier gerader Teilstücke, ein Kern je ≥ 17,5 m Galerie;
 *   16 = Mindestausdehnungen der Muster je Parametersatz, Felder auf ihr Teilstück zugeschnitten; 17 = Gangende einer mehrteiligen
 *   Diele mit Tür (LG-6c); 18 = Brandwand nie Tag-/Nachtseite der Laubengangwohnung.
 * 19 = Zusammenführung der vier Zweige (Diele, Umweltfaktoren, Tiefe je Schenkel, Laubengang), 15.11.2026.
 * 20 = Umweltfaktoren (Dok. 49), je Zweig auf Basis 19 gesetzt:
 * - Zweig Lärm (U1): Lnight/Lden je Fassade aus der Lärmkarte, UMW-L9–L11 in Kosten und Bericht, Tagseite nach Lden,
 *   UMW-L10 nur mit Kartenwerten.
 * - Zweig Sonne (U2): Sonnenstunden je Kante aus der Sonnenrechnung (facadeSun, UMW-B5) statt EV-13, Kosten UMW-B6–B8 nur mit
 *   Sonnenrechnung, West-Kennzeichen (UMW-B8) im Cache-Schlüssel.
 * - Zweig Gefahren (U3): UMW-H1–H4/R1/S1 im Bericht (UMW-H3: Schlafplätze im EG als Warnung, Grundriss unverändert).
 * - Zweig Dielen (U5): Z3-3Zi-FLACH-e (Bad in eigener Spalte, Gang 1,625 m, bis 6,6 m Tiefe), Z2-3Zi-TIEF-a ab 12,0 m Tiefe;
 *   Schacht am Bad: ein Tageslichtbad umschließt einen in es verlegten Schacht, sonst einmal wiederholter Schachtplan.
 * 21 = Zusammenführung der Umwelt-Zweige (Lärm, Sonne, Gefahren, Dielen, App), 16.11.2026.
 * 22 (Zweig grundriss) = Grundrissfehler aus den Nutzer-Screenshots 16.11.2026: Trapezkern auch außerhalb des Gelenks (Keil ins
 *    Treppenhaus, Wohnungsgrenze am Podest gerade; nur mit schmalem Keil in der eigenen Schenkellage), Zonen-Suche ohne Schläuche
 *    < 1,25 m in Aufenthaltsräumen (Stufe 0–2 hart, Stufe 3 Kosten; in Stufe 3 Vorrang vor der übrigen Auswahl, wenn nach Kosten
 *    nicht schlechter), Zonen-Suche mit Kosten für Diele + Flur über 12 m², Türen/Aufschläge/Möbel beim Zurückdrehen starr,
 *    neue Berichtsregeln EV-AUFENTHALT-STREIFEN, EV-DIELE-MAX, EV-ABSTELL-NUTZBAR, EV-TUER-MOEBEL, EV-DIELE-TUEREN (alle
 *    Türen), EV-BAD-FASSADE.
 * 22 (Zweig teilung) = Regelbericht mit UMW-L12 (Wohnung mit Schlafraum nur an der lauten Seite, Ergebnis der Teilung nach Lärm);
 *   Grundrisse unverändert, nur der Bericht der Pläne im Cache bekäme den Eintrag sonst nicht.
 * 23 = Zusammenführung grundriss + teilung (beide 22).
 * 24 = Bauteilmodell `model` im DTO (Dok. 53 E2): Wände, Türen DIN 18100, Fenster, Möbel, Balkone, Räume mit IDs.
 * 25 = Streifenregel netto für alle Räume (Diele/Flur/Bad/WC/Abstell), Dielen > 12 m² seltener, kompakte Abstellräume.
 * 26 (Zweig bauteil-e1, Dok. 53 E1) = schiefe Ecken starr je Bauteil: Wände (Achse starr, Knoten gelöst), Türen samt Blatt und
 *    Bogen, Fenster, Möbel, Balkone als Ganzes mit ihrer Lage; Ausgleichsräume aus den Wänden; Lagenwahl in Stufen (1 streng, 2 Diele/Flur
 *    trapezförmig, 3 Übergang: Rückdrehen wie vor E1); Vorsatzschale als Wandfläche; skewStage je Variante; Prüfregeln checkPlanDTO.
 * 27 (Zweig bauteil-e3, Dok. 53 E3) = Rückdrehen auf dem Bauteilmodell (skewModel.ts) als Stufe 4 zwischen Stufe 2 und 3: Wände je
 *    Lage starr gedreht (durchlaufende Linien, Knoten als Achsschnitt), Gelenk gleitet längs der Fassaden (Versatz auf mehrere Räume),
 *    Räume aus den Wänden neu (Flächen exakt), Türen/Fenster auf ihrer Achse, Möbel/Balkone starr, Vorsatzschale an Diele/Flur,
 *    Trapezkern; Zeichnung aus dem Modell erzeugt; Modell im Gebäuderahmen (skew.rectified false, skewStage 4).
 * 28 (Zweig bauteil-e5, Dok. 53 E5) = Modellstufe: Pfeiler zwischen gleitenden Öffnungen bleiben (Prüfregel PFEILER, hart),
 *    Möbeldrehung im Gebäuderahmen; Modell mit Wandöffnungen ohne Tür (`openings`).
 * 29 (Zweig modell12, Dok. 53 E5) = Bauteilmodell auch in den Stufen 1 und 2 im Gebäuderahmen (skew.rectified false): Wände,
 *    Türen, Fenster, Möbel, Balkone und Räume folgen dem zurückgedrehten Plan; nur Stufe 3 bleibt im rechtwinkligen Rahmen.
 *    Dazu (Zweig wt/punkthaus): Punkthaus der Teilung (Windmühle um den innenliegenden Kern): Skelett mit festem Innenkern (Eckkern mit
 *    Stichflur), Felder der Teilung unverändert – vorher „Kein Grundgerüst trägt die Teilung".
 * 30 (Zweig g2, Dok. 56 §1.2) = Stoßspannen als Trennwand: das Wandstück der Längsseite, an das ein Nachbarabschnitt stößt
 *    (Laubengang-Ecke LG-2, Spänner-Stoß), ist eigenes Fassadenstück mit Tag noWindows (GenInput.partyWallSpans) – keine Fenster,
 *    keine Freisitze, keine belichtete Seite; vorher Fenster an der Brandwand.
 */
/* 31 (Dok. 56 G3, zusammen mit G2 = 30) = Ecken Stufe 1/2: Knoten des zurückgedrehten Modells geschlossen (fluchtende Wände verschiedener Lage:
 *    die Querwand wird bis zum äußersten Schnitt verlängert, virtuelle Wände wieder an ihre Wand), Lochprüfung auf dem Modell (sonst bleibt
 *    es im rechtwinkligen Rahmen), Raumflächen aus dem Modell, Keile als Vorsatzschale im Modell (`linings`, Zeichnung mit `e`);
 *    Modell an der Gebäudefuge wie die Zeichnung (halbierte Außenwände).
 */
/* 32 (Dok. 58, Normabstände) = Möblierung nach @plotra/engine/clearances: Esstisch nur an den Stuhlseiten mit Stuhlzone + 0,30/0,70 m,
 *    Tischlängen 1,30/1,80 m, Küchenzeile 1,20 m davor und 0,10 m zur Türleibung, Sofa 0,70 m davor, Bad mit Seitenabständen,
 *    Waschtisch 0,55 m tief, Türaufschlag über höchstens der Hälfte einer Bewegungsfläche (Anschlag/Aufschlag nach außen/Schiebetür
 *    in Bad und WC, normDoors).
 */
/* 33 = Einbauschränke ohne Normfehler: Nettoflächen mit Eckwürfel – ein Wandende, das auf eine quer laufende Wand stößt, reicht bis zu
 *    deren Außenfläche (gen/detail/rooms.ts endCap); ein Raum, der eine Außenecke nur über Eck berührt (Diele um die Badecke), verliert
 *    das Eckquadrat, der Nischenschrank ragt nicht mehr in die Wand (MOEBEL-STELLFLAECHE). Nischenschränke: Rückseite an der Wand mit
 *    offener Gegenseite (export/furnish builtInBack), Durchgangsprüfung schon bei der Wahl der Nische, Abstand zum Türflügel
 *    (Rohbaubreite + 0,20 m ab Wandachse) – vorher Bewegungsfläche vor einer Wand bzw. Schrank im Aufschlag der Wohnungstür.
 */
/* 34 = Fassade der Wand im Bauteilmodell (model.walls[].facade, optional): 'galerie' an der Wohnungsseite eines Laubengangs,
 *    'nowindows' an Fassaden ohne Fenster (Brandwand, Tag noWindows) – der Editor (planedit planFacade.ts) setzt dort keine
 *    Schlafraumfenster bzw. gar keine Fenster und hält die Galeriebrüstung.
 */
/* 35 = Wand zwischen Wohnung und Laubengang im Bauteilmodell als Außenwand (`kind: 'aussen'`, `facade: 'galerie'`) statt Brüstung –
 *    fachlich die Außenwand der Wohnung; nur die dünne Brüstung an der offenen Seite bleibt `bruestung`. Der Editor (planedit
 *    parseFpModel) liest ältere Pläne (Brüstung mit facade 'galerie') als Außenwand.
 */
/* 36 (Zweig wt/zerlegung, Dok. 70 §7) = Knotenmodul „Kern im Keil“: Keil-Abschnitt mit polygonalem Treppenhaus (Podest und
 *    Podest-Verlängerung in circulation, Schacht und Kernwände vom Host gezeichnet) und Eckwohnung, rechtwinklig geplant und auf die
 *    Schrägen gesetzt (host/keil.ts, Modell im rechtwinkligen Rahmen `skew.rectified`); Fugenabschnitte ohne eigenen Kern (externer
 *    Kern nicht in cores/circulation/Zeichnung), Fugenwohnung A über den Fuß unter dem Podest gestreckt.
 */
/* 37 (Zweig wt/zerlegung, Dok. 69 §13) = Windmühle: Vieleck-Punkthäuser mit vier Wohnungen – je Wohnung ein Block (fanArm), rechteckige
 *    Platte mit externem Kern, danach die Fassadenränder auf das Vieleck gesetzt (host/windmill.ts); Kern am ersten Arm gezeichnet.
 */
/* 38 (Zweig wt/zerlegung, Dok. 69 §14) = Windmühlen-Kern: Kern je Gebäude gesucht (A/D), Wohnungstür dort, wo der Vorraum die
 *    Kernseite berührt; Treppe mit Stufen und Aufzugsschacht am ersten Arm gezeichnet.
 */
/* 39 (Zweig wt/zerlegung, Dok. 69 §15) = kompakte L-Felder (Kreuzteilung): Schenkel neben dem Kern bleibt Teil der Platte (kein
 *    Restflächen-Schnitt), Zonen-Suche tauscht Schlafen/Zimmer zwischen den Bändern, Band neben der Kerbe ab dem kleinsten Nachtraum.
 */
/* 40 (Zweig wt/zerlegung, Dok. 69 §16) = Planungshinweis Tagzone (AnchoredField.dayZone) für die Wohnungen der Kreuzteilung: Polygonecke
 *    dem Wohnraum, Schlaf-/Nebenräume an die Halbseiten (Kosten + lexikografisch in der Zonen-Suche), Tag-/Nachtseite aus der Zone.
 */
/* 41 (Zweig wt/zerlegung, Dok. 69 §16) = Eck-Bandstruktur der Zonen-Suche (Wohnraum über der Ecke, Nachträume an den Halbseiten,
 *    Bad/Diele an der Kerbe), Eck-Platte 'fit' in der Kette, Reserve für die Polygonecke, Flächen geschrumpfter Räume nachgeführt.
 */
/* 42 (Zweig wt/zerlegung, Dok. 69 §18) = Fenster wachsen beim Setzen der Windmühlen-Wohnungen mit dem Raum (growWindows): Fensteranteil
 *    der an den Halbseiten gewachsenen Räume hält, 3 Zi auch am Zwölfeck und am gedrehten Achteck.
 */
/* 43 (Zweig wt/zerlegung, Dok. 69 §19) = keine spitzen Ecken an Vielecksecken: Wände knicken auch an Ecken auf die spitz getroffene
 *    Kante ab (Zwölfeck: 60°-Wohnküchen), Faltung der Raumumrisse über einer Vielecksecke aufgelöst (untangleRing).
 */
/* 44 (Zweig wt/zerlegung, Dok. 69 §20) = Eck-Bandstruktur: gibt Nachtraum B den Streifen am Mittelband dem Wohnraum ab, endet die Diele
 *    bündig mit dem Dielenstich (keine vom Wohnraum umschlossene Fluraufweitung mehr); Dielenstich so breit wie das Mittelband tief;
 *    Schrankmöbel (Nischen) in Diele/Flur nur im Eingangsbereich (alle Grundrisse).
 */
/* 45 (Zweig wt/zerlegung, Dok. 69 §21) = Ersatzkern eines externen Kerns liegt längs der Trennwand so, dass er am wenigsten Feldfläche
 *    nimmt (Windmühle: kein leerer Spalt mehr zwischen Kern und Bad); Fenster an Innenwänden der Windmühle gekürzt (trimWindowsAtWalls).
 */
/* 46 (Zweig wt/zerlegung, Dok. 69 §22) = Ecke dem Nachtraum bei flachen Polygonecken (Zwölfeck, Nutzerskizze): Wohnküche am Eingang,
 *    Abstellraum am Dielenende, Zimmer in der Ecke, Schlafen über dem Bad; Raumflächen gegen den echten Umriss, Lücken an der Ecke gefüllt.
 */
/* 47 (Zweig wt/hochhaus, Dok. 78 G2/G3) = Hochhaus mit Weg B: Hochhauskern K2-F2 (Vorräume, Feuerwehraufzug, zweiter Aufzug,
 *    Schächte) im Mittelgang und im Punkthaus mit Flurring; Flurregeln HH-* gemessen.
 */
/* 48 (Dok. 81 Phase A/B) = Grundriss-Daten tragen die Hochhausregeln mit Messwert (variant.hochhaus); Meldung „Teilung trägt keinen
 *    Hochhauskern“.
 */
/* 50 (Dok. 81 Phase E, Zweig wt/hochhaus; 49 belegt die Wandachsen-Arbeit im Hauptordner) = Hochhaus am Laubengang mit Weg A
 *    (Kern K1-G am offenen Gang, Regeln Weg A); Eckwohnungen mit größerer Wohnküche und Kochnische (5202f91).
 */
/* 51 (Dok. 81 §10/§11, Zweig wt/hochhaus) = Hochhaus-Mittelgang mit Weg A (Kern K1-M, offener Gang als Nische an der Nordfassade), wo
 *    die Teilung ihn reserviert; Türabstände am offenen Gang im Ergebnis HH-TUERABSTAND-GANG; Schiebetüren im Kern.
 */
/* 52 (Dok. 81 Phase F, Zweig wt/hochhaus) = Erdgeschoss des Hochhauses im Ergebnis (hochhaus.groundFloor: Foyer mit Feuerwehreingang,
 *    Brandmeldezentrale, Müll- und Fahrradraum am Kern; Ausgang des Treppenraums ins Freie) und die Befunde HH-EG-*.
 */
/* 53 (Dok. 81 Phase F, Zweig wt/hochhaus) = Dach des Hochhauses im Ergebnis (hochhaus.roof: Aufbauten über den Kernen mit
 *    Rauchableitung, Höhe über Gelände) und die Befunde HH-DACH-*.
 */
/* 54 (Dok. 81 Phase G, Zweig wt/hochhaus) = Weg C: Mittelgang mit zwei Treppenräumen (Kerne K3-F und K3-T, Teilung hochhausRoute 'C'),
 *    Stich und Rauchabschnitt mit zwei Fluchtrichtungen, Rauchschutztür zwischen den Treppenräumen, HH-RW-UNABHAENGIG.
 */
/* 55 (Dok. 81 §17–18) = Weg C-Nordhinweis HH-W-C-NORD; Weg C am Laubengang: Kern K1-G und Treppenraum K3-GT an der Galerie
 *    (stairHH-CG), Treppenpaar am offenen Gang, Teilung hochhausRoute 'C' auch am Laubengang.
 */
/* 56 (Dok. 81 §21–22) = Weg C im Punkthaus-Hochhaus: Kern K3-S mit Scherentreppenhaus (stairHH-CS, zwei Treppenräume in einem Schacht,
 *    Türen unmittelbar am Flurring), zwei Rauchschutztüren im Ring, zwei Ausgänge im Erdgeschoss, Hinweis HH-W-SCHERE; Flurraster mit
 *    Rand; Ersatzteilung Weg B.
 */
/* 57 (Nutzer 29.11.2026, Zweig wt/eck-schief) = Bauteilmodell auch in Stufe 3 und am Knotenmodul im Gebäuderahmen (skew.rectified
 *    false): die Wandenden des Modells laufen durch dieselbe Abbildung wie die Zeichnung (MODEL_PROBE_KEY), T-Stöße werden wieder an
 *    ihre Wand gelegt, Türen/Fenster/Möbel/Räume wie in Stufe 1 und 2 (rectifyModel). Vorher lag hinter der verzerrten Eckwohnung die
 *    rechtwinklige Struktur, der Editor griff an ihr. Bleibt das Modell offen, bleibt es wie bisher rechtwinklig (nicht bearbeitbar).
 */
/* 58 (Nutzer 30.11.2026, Winkelbau 102°: Grundriss in der Winkel-Ecke fehlerhaft und nicht bearbeitbar) = Knotenmodul „Kern im Keil“:
 *    Eckwohnung über die ganze Breite gleichmäßig in der Höhe gestaucht (keilWarp, kein Splitter in der oberen Raumzeile; Rückfall auf die
 *    bisherige Abbildung, wenn die Regeln sonst nicht halten); Bauteilmodell von Keil und Fugenwohnung A im Gebäuderahmen wie Stufe 3
 *    (Wände der Oberkante an der Podestecke geteilt) – der Editor nimmt sie an.
 */
/* 59 (Dok. 97 Stufe 1, Nutzer 30.11.2026: Eckgrundrisse neu zeichnen statt verzerren) = Eckwohnung im Keil neu gezogen (keilRedraw):
 *    Raumfolge der Platte, jede Wand als Gerade in Rahmen B oder A (Räume an der Wand zum Fuß), Ecken als Schnittpunkte; die schräge
 *    Ecke nimmt der Raum, an dem die Richtungen wechseln (Geometrie, nicht Nutzung). Hält das die Regeln nicht: gestaucht, dann Ränder.
 * 60 (Dok. 97 Stufe 2) = Fugenwohnung A neu gezogen (fugeRedraw): Wände im Rahmen A, Zeilen des Fußes senkrecht gestreckt, Ende auf Wand
 *    an der Eckwohnung / Seite des Treppenhauses / Senkrechte durch P1, Tür mittig im Podestende, Wandzeilen am Ende nach Fläche
 *    verschoben (kein Keil unter der Seite des Treppenhauses); Möbel, die der Umriss anschneiden würde, entfallen. Gewählt wird die
 *    regelkonforme Fassung mit den wenigsten Befunden (neu gezogen mit/ohne verschobene Zeilen, bisherige Abbildung).
 * 61 (Nutzer 01.12.2026, spitze 84°-Ecken verzogen) = leicht schiefe Ecken: Ausgleich ab 0,5° (vorher 1°, Lücke zur Achstoleranz des
 *    Adapters); Bauteilmodell (Stufe 4) dreht Möbel im Ausgleichsraum mit der Lage einer Raumwand – spitze Ecken fielen sonst wegen
 *    um Δ verdrehter Dielenmöbel auf den Übergang (Stufe 3, verzogene Räume) zurück; Teilung je Rechteck begradigt.
 */
/* 62 (Nutzer 02.12.2026, offene Winkel) = Bauteilmodell teilt durchlaufende Innenwände an einem T-Stoß, wenn starre Räume beider
 *    Schenkel daran hängen (96°/11,5 m statt Übergang); Keil: Balkone rechtwinklig, Öffnungen auf ihrer Wand; Engine bemisst Keile für den
 *    tieferen Kern (102°-Ecken mit 6 Geschossen bekamen keine Teilung).
 */
/* 63 (Nutzer 11.12.2026, händische Teilung: „rechte Winkel in spitzen Ecken“) = bei Teilungen mit Nutzervorgabe greift an spitzen
 *    Ecken (Innenwinkel unter 90°) das Bauteilmodell (Stufe 4) vor den Stufen 1/2; diese lassen die Wohnung vor dem schrägen Kern
 *    rechtwinklig (Keil als Loch bzw. im Treppenhaus). Teilung der Engine und stumpfe Ecken unverändert.
 */
/* 64 (Nutzer 11.12.2026: „Alle Ecktreppenhäuser komplett rechtwinklig und einwandig zeichnen“) = kein Trapezkern mehr: in den Stufen
 *    1/2 öffnet sich kein Keil zum Kern, im Bauteilmodell (Stufe 4) geht das Podest starr mit Lauf und Aufzug – der Kern liegt ganz in
 *    einer Lage, den Keil nehmen die Räume.
 */
/* 65 (Nutzer 11.12.2026: Grundriss-Editor für Punkthäuser) = Windmühle/Kreuzteilung: Bauteilmodell jeder Wohnung im Gebäuderahmen
 *    (windmill.ts armModelToBuilding: Fassadenwände an den Vielecksecken geteilt, Rand- und Innenabbildung wie die Zeichnung, T-Stöße an
 *    der gestreckten Fassade bis 4 m geschlossen, Türen/Fenster starr mit ihrer Wand) – vorher rechtwinklig (Stufe 3, Editor gesperrt).
 */
/* 66 (Nutzer 11.12.2026: „Trapez Treppenhaus im UG stimmt nicht mit OG überein“, „Treppenhaus im EG hat merkwürdige Nischen“) = auch
 *    Stufe 3 (skewLegacy, Rückdrehen wie vor E1) ohne Trapezkern: die Kernwand knickt nicht mehr an der Gelenkfuge.
 */
/* 67 (Nutzer 11.12.2026: „Immer noch viele Vor- und Rücksprünge“) = Stufe 3: fluchtende Kern-, Schacht- und Trennwände liegen nach
 *    dem Rückdrehen wieder auf einer Geraden (model.ts straightenLines, vorher nur Innenwände); Kernecken bleiben fest.
 */
/* 68 (Nutzer 12.12.2026: „Die Rückseite des Kerns am Treppenpodest und Schacht dürfen schräg sein, alle anderen Wände der Kerne immer
 *    rechtwinklig“) = Stufe 3: Kernwände an einer starren Kernecke exakt rechtwinklig (model.ts squareCoreWalls), das freie Ende
 *    rutscht auf der schrägen Rückwand. Wohnungs-Engine: Kostenterm 'jog' (JOG_W je Paar) für Querwände, die von beiden Seiten
 *    6 cm bis 1 m versetzt auf dieselbe Innenwand treffen (geom innerJogs) – die Feinjustierung legt sie in eine Flucht.
 */
/* 69 (Nutzer 12.12.2026: weiße Keile am Kern mit schräger Rückwand) = Stufe 3: Grundfläche `coreBase` (konvexe Hülle der Kernwände)
 *    unter der Kernzeichnung (model.ts coreBaseFills) – Podest und Treppe reichen bis an die schräge Rückwand.
 */
/* 70 (Nutzer 12.12.2026: „Knicke aus Kernwand entfernen bzw. Podest“) = Stufe 3: Podest, Treppe (Zwischenpodest) und Schacht der
 *    Zeichnung rücken bis an die Innenseite der schrägen Kern-/Schachtwand (model.ts alignToBackWall).
 */
/* 71 (Nutzer 12.12.2026: „Teste die rechtwinkliche Ecklösung und rutsche den Kern weiter zur Straße. Podesttiefe sollte gleich
 *    Treppenbreite sein“) = schiefe Ecke mit festem Eckkern: der Kern rückt an die Innenkante beider Fassaden (GenInput.coreInnerFlush,
 *    gen/floor/plate.ts snapCoreToFacadeInner), quer zum Podest als Ganzes, das Podest wird bis auf die Laufbreite kürzer. Die
 *    Kernwandachse liegt eine halbe Kernwand vor der Innenkante: die Kernwände setzen die Fassadenwände gerade fort, Schachtecke und
 *    Innenecke der Fassade treffen sich („Die beiden rot markierten Ecken müssen sich treffen“). Der Kern bleibt beim Zurückdrehen
 *    rechtwinklig (Stufe 1, skew.ts: Kernecke auf die zurückgedrehte Fassade, Wandköpfe als Ganzes, Fassadenecke nur von Fassaden
 *    verlängert), den Keil nehmen die Wohnungen dahinter auf.
 */
const DTO_REVISION = 71;
declare const __FLOORPLAN_BUILD_HASH__: string | undefined;
/** Hash der gebündelten Quellen (vom Build gesetzt); 'dev' beim Lauf aus den Quellen (Tests). */
export const BUILD_HASH: string = typeof __FLOORPLAN_BUILD_HASH__ === 'string' ? __FLOORPLAN_BUILD_HASH__ : 'dev';
let VERSION: string | null = null;
/**
 * Stand des Generators für Cache-Schlüssel: Paketversion + DTO-Revision + Hash der gebündelten Quellen + Hash der
 * Regel- und Landesdaten. Ändert sich bei jeder Code-, Daten- oder Versionsänderung, damit alte Ergebnisse nicht
 * wiederverwendet werden.
 */
export function generatorVersion(): string {
  VERSION ??= `${PACKAGE_VERSION}+dto${DTO_REVISION}+src${BUILD_HASH}+${hash64Hex({ r: rulesJson, s: stateProfilesJson })}`;
  return VERSION;
}

/** Blockrahmen ohne Verschiebung: DTO-Koordinaten = Plan-Meter (für den Cache, unabhängig von der Blocklage). */
export const IDENTITY_FRAME: BlockFrame = { origin: { x: 0, y: 0 }, ex: { x: 1, y: 0 }, ey: { x: 0, y: 1 }, shift: { x: 0, y: 0 } };

/**
 * Bildet ein in Plan-Metern (IDENTITY_FRAME) erzeugtes DTO in den Gebäuderahmen eines Blocks ab. Mit `skew` (Knickdaten
 * eines rechtwinklig geplanten, leicht schiefen Blocks) wird der Plan danach in die echte Lage zurückgedreht
 * (Trapezwohnung) und je Variante auf Regelsicherheit geprüft: eine Variante, deren Wohnungen/Räume dabei Fläche
 * verlieren oder deren Wände/Öffnungen kürzer werden, wird NICHT ausgeliefert (Meldung „SKEW-UNSAFE“, kein Rückfall).
 */
export function placeDTO<T>(dto: T, frame: BlockFrame, skew?: readonly SkewBend[]): T {
  // Knotenmodul (Dok. 70): Keil – Eckwohnung auf die Schrägen gesetzt, Flur über dem Kern (host/keil.ts)
  // Windmühle (Dok. 69 §13): Wohnung eines Vieleck-Punkthauses auf ihr Vieleck gesetzt
  if ((frame as FanArmFrame).fanArm) return withMergedLandings(placeFanArmDTO(dto, frame as FanArmFrame, knotCheckOf((frame as FanArmFrame).profile), knotRulesOf((frame as FanArmFrame).profile)));
  if ((frame as KeilFrame).keil) return withMergedLandings(placeKeilDTO(dto, frame as KeilFrame, knotCheckOf((frame as KeilFrame).profile)));
  if ((frame as FugeFrame).fuge) return withMergedLandings(placeFugeDTO(dto, frame as FugeFrame, knotCheckOf((frame as FugeFrame).profile)));
  const placed = placeDTOPlain(dto, frame);
  return withMergedLandings(skew?.length ? modelRooms(markModelSkew(skewPlaced(placed, skew), placed, skew)) : placed);
}

/** Podest und Stichflur je Treppenhaus als eine Fläche, Aufzugswand zur Treppe bis an die Treppenhauswand (landing.ts), dann Möbel aus den
 *  Wänden rücken (furnitureSettle.ts) – letzter Schritt vor der Auslieferung */
function withMergedLandings<T>(dto: T): T {
  const d = dto as unknown as { variants?: FloorPlanVariantDTO[] };
  if (!Array.isArray(d.variants)) return dto;
  return { ...(dto as object), variants: d.variants.map((v) => (Array.isArray(v?.circulation) && Array.isArray(v?.cores) ? fitLiftsToSlantedWalls(extendLiftWalls(mergeLandings(v))) : v)).map((v) => (Array.isArray(v?.model) ? { ...v, model: v.model.map(singleCoreWalls).map(flushCoreWalls) } : v)).map(dropRoomSlivers).map((v) => chamferVariant(v as never) as FloorPlanVariantDTO).map(settleVariantFurniture) } as T;
}

/** Raumteile schmaler als 2 · SLIVER_MM (mm) entfallen (dropRoomSlivers) */
const SLIVER_MM = 60;

/**
 * Schmale Ausläufer der Raumumrisse (Rechteck 30 × 26, 16.12.2026: die Wohnküche lief 7,5 cm breit und 6,5 m lang zwischen zwei
 * Wänden weiter): Öffnung des Umrisses um SLIVER_MM – Teile unter 12 cm Breite fallen weg, alles andere bleibt, wie es ist.
 */
function dropRoomSlivers(v: FloorPlanVariantDTO): FloorPlanVariantDTO {
  if (!Array.isArray(v?.units)) return v;
  type Q = { x: number; y: number };
  const fix = (poly: Q[]): Q[] => {
    if (!Array.isArray(poly) || poly.length < 4) return poly;
    const outer = poly.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) }));
    const a0 = polygonArea({ outer });
    if (!(a0 > 0)) return poly;
    const opened = offsetPolygon({ outer }, -SLIVER_MM).flatMap((g) => offsetPolygon(g, SLIVER_MM));
    if (opened.length !== 1 || opened[0]!.holes?.length) return poly;
    const a1 = polygonArea(opened[0]!);
    // nur ein Ausläufer: Fläche verliert mehr als 0,02 m², aber höchstens 10 %
    if (a0 - a1 < 20_000 || a1 < 0.9 * a0) return poly;
    return opened[0]!.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
  };
  return { ...v, units: v.units.map((u) => ({ ...u, rooms: (u.rooms ?? []).map((r) => ({ ...r, polygon: fix(r.polygon as Q[]) as typeof r.polygon })) })) };
}


/** Aufenthaltsräume mit Fensterpflicht (wie HABITABLE_FALLBACK der Regelprüfung) */
const HABITABLE_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
/** Räume ohne Größenregel (B2-MINAREA/B2-MINWIDTH überspringen sie) */
const NO_SIZE_RULE: ReadonlySet<string> = new Set(['FREISITZ', 'SCHACHT']);

/** Schwellen der Regelprüfung aus dem Profil des Plans (dieselben Werte wie B2-MINAREA, B2-MINWIDTH, law.window.ratio, design.unit) */
export function skewRulesOf(bends: readonly SkewBend[]): SkewRules | undefined {
  const pr = bends[0]?.profile;
  if (!pr) return undefined;
  const P = profileView(resolveProfileForInput(initData(), pr as unknown as GenInput));
  const unit = P.get('design.unit');
  return {
    roomMinArea: (type) => {
      if (NO_SIZE_RULE.has(type)) return 0;
      const spec = P.room(type as never);
      const min = spec.effMinArea;
      if (!(min > 0)) return 0;
      // wie B2-MINAREA: im Standardmodus gilt die Toleranz als Untergrenze
      return P.mode === 'standard' && spec.toleranceArea !== undefined ? spec.toleranceArea : min;
    },
    roomMinWidth: (type) => (NO_SIZE_RULE.has(type) ? 0 : Math.max(0, P.room(type as never).effMinWidth)),
    habitable: (type) => HABITABLE_TYPES.has(type),
    windowRatio: P.get('law.window.ratio'),
    unitMinArea: (unitType) => unit.defaultTarget[String(Number.parseInt(unitType, 10))]?.[0] ?? 0,
  };
}

/** Reserve eines Raums gegenüber seiner Mindestfläche (Fläche / Mindestfläche; ohne Anforderung: unendlich), siehe SkewOptions.reserve */
function skewOptionsOf(rules: SkewRules | undefined): SkewOptions | undefined {
  return rules ? { reserve: (type, area) => { const min = rules.roomMinArea(type); return min > 0 ? area / min : Number.POSITIVE_INFINITY; } } : undefined;
}

/** Prüfregeln auf dem ausgelieferten DTO, die das Rückdrehen nicht verschlechtern darf (Dok. 53 E1) */
const SKEW_DTO_RULES: readonly DtoRuleId[] = ['TUER', 'WAND', 'STREIFEN', 'RECHTWINKLIG', 'TRAPEZ', 'LOCH', 'PFEILER'];
/** Prüfregeln, die nach dem Zurückdrehen in jedem Fall 0 sein müssen (Koordinator 17.11.2026: Löcher sind ein harter Fehler) */
const SKEW_DTO_HARD: readonly DtoRuleId[] = ['LOCH', 'PFEILER'];

/**
 * Rückdrehen einer platzierten Variante + Regelprüfung in zwei Stufen (Stufe 1 streng, Stufe 2 nur ohne Lösung in Stufe 1, siehe
 * SkewOptions.stage): zurückgedrehte Variante oder die Verletzungen. Dok. 53 E1: nur noch die
 * starre Lagenwahl (kleinster Schnitt, Bauteile starr je Lage) – kein schrittweiser oder bilinearer Rückfall mehr. Verworfen wird,
 * was sich nicht starr zurückdrehen lässt, was die Regeln des Regelwerks danach nicht hält (checkSkewVariant, u. a. höchstens 10 %
 * Flächenverlust je Aufenthaltsraum) und was nach den Prüfregeln auf dem DTO (checkPlanDTO: Türen, Wände, Streifen, Möbel/Balkone, keine
 * Trapez-Nebenräume) mehr Verstöße hat als der rechtwinklige Plan. Ohne regelsichere Lösung rückt die nächste Variante nach.
 */
function skewTry(v: unknown, skew: readonly SkewBend[], rules: SkewRules | undefined): { after: unknown; stage: SkewStage } | { violations: string[] } {
  // Knotenmodul (stumpfe Ecke über MAX_SKEW_DEG, Dok. 69 §10): eigene Abbildung um die Außenecke (knot.ts), keine Lagenwahl
  if (skew.some((b) => b.knot)) return skewTryKnot(v, skew, rules);
  if (SKEW_FORCE_STAGE3) {
    const s = skewTryLegacy(v, skew, rules);
    return 'after' in s ? mark(s.after, 3) : s;
  }
  // Spitze Ecke (Nutzer 11.12.2026, händische Teilung: „wenn ich die Wohnungsgrenzen ändere, erscheinen wieder die rechten Winkel in
  // spitzen Ecken“): die Stufen 1/2 drehen jeden Raum starr in die Lage eines Schenkels – die Wohnung am Kern im zweiten Schenkel bleibt
  // rechtwinklig, der Keil zum schrägen Kern bleibt als Loch bzw. geht ins Treppenhaus. Welche Stufe griff, hing nur an der Lage der
  // Grenzen (84°-Ecke: Teilung der Engine Stufe 4, dieselbe Teilung mit 0,25–0,5 m verschobener Grenze Stufe 1/2). An spitzen Ecken
  // bei einer Teilung mit Nutzervorgabe (SkewBend.userTeilung) zuerst das Bauteilmodell (Wände je Schenkel, Keil verteilt), Stufen 1/2
  // nur, wenn es keine regelsichere Lösung hat. Die Teilung der Engine bleibt bei der bisherigen Reihenfolge: an Leipziger 1 B0 /
  // Block 2 (84,3°) ist Stufe 1 gewollt („Bild-1-Wohnung rechtwinklig“, skewTrapezKern/micktenPruefregeln/skewCornerG3)
  const modelFirst = !SKEW_MODEL_OFF && skew.some((b) => b.userTeilung === true && acuteBend(b));
  const s4first = modelFirst ? skewTryModel(v, skew, rules) : null;
  if (s4first && 'after' in s4first) return mark(s4first.after, 4);
  const s1 = skewTryStage(v, skew, rules, 1);
  if ('after' in s1) return mark(s1.after, 1);
  // Stufe 2 (Koordinator 17.11.2026: „Plan schlägt Strenge“) nur, wenn Stufe 1 keine Lösung hat
  const s2 = skewTryStage(v, skew, rules, 2);
  if ('after' in s2) return mark(s2.after, 2);
  // Stufe 4 = Bauteilmodell (Dok. 53 E3): Rückdrehen auf dem Modell, Zeichnung neu erzeugt – vor dem Übergang
  const s4 = s4first ?? (SKEW_MODEL_OFF ? { violations: ['Bauteilmodell abgeschaltet'] } : skewTryModel(v, skew, rules));
  if ('after' in s4) return mark(s4.after, 4);
  // Stufe 3 (Übergang): das Rückdrehen vor E1 (skewLegacy) mit seinen Rückfällen – kein Planverlust gegenüber dem Hauptstand
  const s3 = skewTryLegacy(v, skew, rules);
  if ('after' in s3) {
    const a = s3.after as { findings?: unknown[] };
    // Löcher (Prüfregel LOCH) werden im Übergang gemessen und als Befund ausgewiesen (Koordinator 17.11.2026)
    const holes = unitHoles(s3.after as FloorPlanVariantDTO);
    a.findings = [
      ...(a.findings ?? []),
      {
        severity: 'warning',
        category: 'Schiefe Ecke',
        title: 'Schiefe Ecke: Ausgleich Stufe 3 (Übergang)',
        message: 'Schiefe Ecke: Ausgleich Stufe 3 (Übergang) – Wände/Türen können verzogen sein, wird mit dem Bauteilmodell behoben.',
        refs: [],
      },
      ...(holes.length
        ? [{
            severity: 'warning',
            category: 'Schiefe Ecke',
            title: 'Schiefe Ecke: Lücke zwischen Räumen',
            message: `Nach dem Ausgleich (Stufe 3) bleiben Flächen ohne Raum: ${holes.map((h) => `Wohnung ${h.unit} ${h.areaM2.toFixed(2)} m²`).join(', ')}.`,
            refs: [],
          }]
        : []),
    ];
    return mark(s3.after, 3);
  }
  return { violations: [...s1.violations, ...s2.violations.map((x) => `Stufe 2: ${x}`), ...s4.violations.map((x) => `Bauteilmodell: ${x}`), ...s3.violations.map((x) => `Stufe 3: ${x}`)] };
}

/**
 * Knotenmodul (Dok. 69 §10): Zurückdrehen um die Außenecke (knot.ts knotDTOAll). Die Räume des Gelenks nehmen den Keil auf und werden
 * größer, keiner kleiner; geschert werden die Wände der Eckwohnung und am Kern. Geprüft wie Stufe 4: Regeln des Regelwerks
 * (checkSkewVariant: Mindestflächen/-breiten, Fensteranteil, Kern frei, Türen/Fenster nicht kürzer) und die harten Prüfregeln auf dem
 * DTO (LOCH, PFEILER); Wände und Türen (TUER, WAND) nicht schlechter als im rechtwinkligen Plan. Schräge Wände im Gelenk (TRAPEZ,
 * RECHTWINKLIG) sind hier gewollt und als Befund ausgewiesen. Ausgeliefert als Stufe 3 (Zeichnung abgebildet, Modell rechtwinklig).
 * Mehrere Knicke je Teilstück: nur, wenn alle Knotenmodul-Ecken sind.
 */
function skewTryKnot(v: unknown, skew: readonly SkewBend[], rules: SkewRules | undefined): { after: unknown; stage: SkewStage } | { violations: string[] } {
  if (!skew.every((b) => b.knot)) return { violations: ['Knotenmodul mit leicht schiefer Ecke im selben Teilstück'] };
  const after = (knotDTOAll({ variants: [withModelProbe(v)] }, skew) as { variants: unknown[] }).variants[0]!;
  const c = checkSkewVariant(v, after, skew, rules, SKEW_MODEL_MAX_ROOM_LOSS);
  const violations = [...c.violations];
  const before = countByRule(checkPlanDTO(v as FloorPlanVariantDTO));
  const nowAll = checkPlanDTO(after as FloorPlanVariantDTO);
  const now = countByRule(nowAll);
  for (const r of ['TUER', 'WAND', 'LOCH', 'PFEILER'] as const) {
    if (now[r] <= (SKEW_DTO_HARD.includes(r) ? 0 : before[r])) continue;
    const x = nowAll.filter((y) => y.rule === r).slice(0, 3).map((y) => y.detail).join(' | ');
    violations.push(`Prüfregel ${r} nach dem Zurückdrehen (${now[r]} statt ${before[r]}${x ? `: ${x}` : ''})`);
  }
  if (violations.length) return { violations: violations.map((x) => `Knotenmodul: ${x}`) };
  const a = after as { findings?: unknown[] };
  a.findings = [
    ...(a.findings ?? []),
    {
      severity: 'info',
      category: 'Schiefe Ecke',
      title: 'Stumpfe Ecke: Knotenmodul',
      message: 'Die stumpfe Ecke wurde rechtwinklig geplant und um die Außenecke zurückgedreht: Fassaden und Fenster unverändert, der Keil zur Innenecke vergrößert die Räume am Kern und in der Eckwohnung (schräge Innenwände im Gelenk).',
      refs: [],
    },
  ];
  return mark(after, 3);
}

/**
 * Spitze Ecke: Innenwinkel an der Außenecke unter 90° (der zweite Schenkel dreht weiter als im rechten Winkel). rectifyBends: Δ dreht
 * die rechtwinklige Fassung in die echte Lage; dreht sie im Drehsinn des Knicks weiter, ist die Ecke spitz. Knotenmodul (stumpf) nie.
 */
export function acuteBend(b: SkewBend): boolean {
  if (b.knot) return false;
  const turn = b.dA.x * b.dBrect.y - b.dA.y * b.dBrect.x;
  return b.delta * turn > 0;
}

/** Schalter für Vergleichsläufe (Eck-Matrix vorher/nachher): SKEW_MODEL_OFF=1 überspringt Stufe 4 */
const SKEW_MODEL_OFF = typeof process !== 'undefined' && process.env?.['SKEW_MODEL_OFF'] === '1';
/** Schalter für Tests (Stufe 3 im Gebäuderahmen): SKEW_FORCE_STAGE3=1 rechnet jede schiefe Ecke nur im Übergang (skewLegacy) */
const SKEW_FORCE_STAGE3 = typeof process !== 'undefined' && process.env?.['SKEW_FORCE_STAGE3'] === '1';
/** Flächenverlust je Aufenthaltsraum im Bauteilmodell (Dok. 53 E3: höchstens 15 %) */
export const SKEW_MODEL_MAX_ROOM_LOSS = 0.15;

/**
 * Stufe 4 (Dok. 53 E3): Rückdrehen auf dem Bauteilmodell (skewModel.ts). Danach dieselben Prüfungen wie in Stufe 2: Regeln des
 * Regelwerks (checkSkewVariant mit höchstens 15 % Flächenverlust je Aufenthaltsraum, Mindestflächen/-breiten) und die Prüfregeln
 * auf dem DTO (checkPlanDTO: TUER/WAND/STREIFEN/RECHTWINKLIG/TRAPEZ nicht mehr als im rechtwinkligen Plan); nur Diele und Flur
 * dürfen trapezförmig werden (Befund im Bericht).
 */
function skewTryModel(v: unknown, skew: readonly SkewBend[], rules: SkewRules | undefined): { after: unknown } | { violations: string[] } {
  const before = countByRule(checkPlanDTO(v as FloorPlanVariantDTO));
  let trapezDiele: DtoViolation[] = [];
  const accept = (after: FloorPlanVariantDTO): string[] => {
    const c = checkSkewVariant(v, after, skew, rules, SKEW_MODEL_MAX_ROOM_LOSS);
    const violations = [...c.violations];
    const nowAll = checkPlanDTO(after);
    trapezDiele = nowAll.filter((x) => x.rule === 'TRAPEZ' && STAGE2_TRAPEZ.has(x.code));
    const now = nowAll.filter((x) => !trapezDiele.includes(x));
    const cnt = countByRule(now);
    for (const rr of SKEW_DTO_RULES) {
      if (cnt[rr] <= (SKEW_DTO_HARD.includes(rr) ? 0 : before[rr])) continue;
      const x = now.find((y) => y.rule === rr);
      violations.push(`Prüfregel ${rr} nach dem Zurückdrehen (${cnt[rr]} statt ${before[rr]}${x ? `: ${x.detail}` : ''})`);
    }
    return violations;
  };
  const r = skewModelVariant(v as FloorPlanVariantDTO, skew, { ...(rules ? { rules } : {}), maxRoomLoss: SKEW_MODEL_MAX_ROOM_LOSS, accept });
  if ('unsafe' in r) return { violations: r.unsafe };
  const after = r.after;
  const where = trapezDiele.map((x) => x.detail).join('; ');
  after.findings = [
    ...(after.findings ?? []),
    {
      severity: 'warning',
      category: 'Schiefe Ecke',
      title: 'Schiefe Ecke: Ausgleich über das Bauteilmodell',
      message: `Die schiefe Ecke wurde auf dem Bauteilmodell ausgeglichen: Wände je Schenkel gedreht, der Versatz der Außenecke auf mehrere Räume längs der Fassade verteilt${where ? `; trapezförmige Diele bzw. Flur (${where})` : ''}${r.info.length ? ` (${r.info.join('; ')})` : ''}.`,
      refs: [],
    },
  ];
  return { after };
}

/**
 * Stufen 1/2: das Modell folgt dem zurückgedrehten Plan (rectifyModel), die Raumumrisse kommen aus dem Plan – an offenen Übergängen
 * (virtuelle Wand) lagen sie auf verschiedenen Kantenlinien (Winkel + stumpfer Knick 15.12.2026: Diele und Wohnen 0,6 m² doppelt).
 * Die Umrisse folgen danach den Modellwänden.
 */
function pointInRing(q: { x: number; y: number }, poly: readonly { x: number; y: number }[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function modelRooms<T>(placed: T): T {
  const vs = (placed as unknown as { variants?: Record<string, unknown>[] }).variants ?? [];
  type R = { polygon: { x: number; y: number }[] };
  for (const v of vs) {
    const st = (v as { skewStage?: number }).skewStage;
    if (st !== 1 && st !== 2) continue;
    const rooms = ((v.units as { rooms?: R[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
    const keep = rooms.map((r) => r.polygon);
    roomsFollowModel(v);
    const fresh = rooms.map((r) => r.polygon);
    rooms.forEach((r, i) => (r.polygon = keep[i]!));
    // je Raum: jeder Raumpunkt des Modells liegt danach weiter in einem Raum (Leipziger 1 B0: Flur außerhalb), sonst der alte Umriss
    const models = (v.model as FloorPlanModelDTO[] | undefined) ?? [];
    const pts = models.flatMap((md) => md.rooms.map((r) => modelToBuilding(md.frame, r.at))).filter((q) => rooms.some((x) => pointInRing(q, x.polygon)));
    const ok = (): boolean => pts.every((q) => rooms.some((x) => pointInRing(q, x.polygon)));
    rooms.forEach((r, i) => {
      if (fresh[i] === keep[i]) return;
      r.polygon = fresh[i]!;
      if (!ok()) r.polygon = keep[i]!;
    });
  }
  return placed;
}

/** Kennzeichen der Stufe je Variante (maschinenlesbar, FloorPlanVariantDTO.skewStage) */
function mark(after: unknown, stage: SkewStage): { after: unknown; stage: SkewStage } {
  (after as { skewStage?: number }).skewStage = stage;
  return { after, stage };
}

/** Stufe 3: das Rückdrehen des Hauptstands vor E1 (umbau/pipeline-v2 9d803c0) unverändert */
function skewTryLegacy(v: unknown, skew: readonly SkewBend[], rules: SkewRules | undefined): { after: unknown } | { violations: string[] } {
  const o = skewOptionsOf(rules);
  // Wandenden des Modells laufen mit (markModelSkew legt das Modell danach in den Gebäuderahmen)
  const vp = withModelProbe(v);
  const after = (skewDTOAllLegacy({ variants: [vp] }, skew, o) as { variants: unknown[] }).variants[0]!;
  const c = checkSkewVariantLegacy(v, after, skew, rules);
  if (c.ok) return { after };
  const afterG = (skewDTOAllLegacy({ variants: [vp] }, skew, { ...o, solver: 'greedy' }) as { variants: unknown[] }).variants[0]!;
  if (checkSkewVariantLegacy(v, afterG, skew, rules).ok) return { after: afterG };
  const after2 = (skewDTOAllLegacy({ variants: [vp] }, skew, { ...o, rigid: false }) as { variants: unknown[] }).variants[0]!;
  const c2 = checkSkewVariantLegacy(v, after2, skew, rules);
  return c2.ok ? { after: after2 } : { violations: c.violations };
}

/** Raumarten, die in Stufe 2 trapezförmig werden dürfen (Prüfregel TRAPEZ, Code = Raumart) */
const STAGE2_TRAPEZ: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);

function skewTryStage(v: unknown, skew: readonly SkewBend[], rules: SkewRules | undefined, stage: 1 | 2): { after: unknown } | { violations: string[] } {
  const unsafe: string[] = [];
  const after = (skewDTOAll({ variants: [v] }, skew, { ...skewOptionsOf(rules), stage, onUnsafe: (r) => unsafe.push(r) }) as { variants: unknown[] }).variants[0]!;
  if (unsafe.length) return { violations: [...new Set(unsafe)].map((r) => `nicht starr zurückdrehbar: ${r}`) };
  // Stufe 2: Aufenthaltsräume dürfen bis zur Mindestfläche verlieren (die Mindestflächen prüft checkSkewVariant weiter)
  const c = checkSkewVariant(v, after, skew, rules, stage === 2 ? 1 : undefined);
  const violations = [...c.violations];
  const before = countByRule(checkPlanDTO(v as FloorPlanVariantDTO));
  const nowAll = checkPlanDTO(after as FloorPlanVariantDTO);
  // Diele und Flur dürfen auch in Stufe 1 trapezförmig werden: den Keil nimmt der Raum auf, nicht eine keilförmige Wand (Nutzer
  // 12.12.2026: „Diele wird schief“, wo ein Abstell zwischen Kern und Diele liegt); die Keilbreite begrenzt skew.ts (SERVICE_WEDGE_MAX)
  const trapezDiele = nowAll.filter((x) => x.rule === 'TRAPEZ' && STAGE2_TRAPEZ.has(x.code));
  const now = nowAll.filter((x) => !trapezDiele.includes(x));
  const cnt = countByRule(now);
  for (const r of SKEW_DTO_RULES) {
    if (cnt[r] <= (SKEW_DTO_HARD.includes(r) ? 0 : before[r])) continue;
    const x = now.find((y) => y.rule === r);
    violations.push(`Prüfregel ${r} nach dem Zurückdrehen (${cnt[r]} statt ${before[r]}${x ? `: ${x.detail}` : ''})`);
  }
  if (violations.length) return { violations };
  if (stage === 2) {
    // Befund im Bericht des Plans: welche Stufe gegriffen hat
    const a = after as { findings?: unknown[] };
    const where = trapezDiele.map((x) => x.detail).join('; ');
    a.findings = [
      ...(a.findings ?? []),
      {
        severity: 'warning',
        category: 'Schiefe Ecke',
        title: 'Schiefe Ecke: Ausgleich Stufe 2',
        message: `Die schiefe Ecke ließ sich nicht mit rechtwinkligen Nebenräumen ausgleichen (Stufe 1). Ausgleich in Stufe 2: ${where ? `trapezförmige Diele bzw. Flur (${where}); ` : ''}Aufenthaltsräume bis zur Mindestfläche, Treppenhaus mit breiterem Keil.`,
        refs: [],
      },
    ];
  }
  return { after };
}

/**
 * Skew-bewusste Auswahl (Nutzer 12.11.2026): Filter für den Generator (GenerateSyncOptions.accept / GenerateRunOptions.accept),
 * der VOR der Auswahl der auszuliefernden Varianten jeden konformen Kandidaten rückdreht und auf Regelsicherheit prüft
 * (dasselbe wie placeDTO danach). So rücken sichere Alternativen nach, statt dass die zuerst gewählten Top-Varianten alle
 * verworfen werden. Ohne Knickdaten: null (kein Filter). Ergebnis je Kandidat wird zwischengespeichert (Variant-Objekt).
 */
export function skewAcceptor(frame: BlockFrame, skew: readonly SkewBend[] | undefined): ((v: Candidate['variant']) => boolean | string) | null {
  if (!skew?.length) return null;
  const rules = skewRulesOf(skew);
  const memo = new WeakMap<object, boolean | string>();
  return (v) => {
    const hit = memo.get(v);
    if (hit !== undefined) return hit;
    const placed = placeDTOPlain({ variants: [variantToDTO({ ...v, rank: 0, flags: { ...v.flags } as Variant['flags'] }, IDENTITY_FRAME)] }, frame).variants[0]!;
    const tr = skewTry(placed, skew, rules);
    const ok: boolean | string = 'after' in tr ? true : [...new Set(tr.violations)].join(', ') || false;
    memo.set(v, ok);
    return ok;
  };
}

function skewPlaced<T>(placed: T, skew: readonly SkewBend[]): T {
  const d = placed as unknown as { variants?: unknown[]; notice_de?: string | null };
  if (!Array.isArray(d.variants)) return placed;
  const rules = skewRulesOf(skew);
  const kept: unknown[] = [];
  const problems: string[] = [];
  const stages: number[] = [];
  for (const v of d.variants) {
    const t = skewTry(v, skew, rules);
    if ('after' in t) {
      kept.push(t.after);
      stages.push(t.stage);
    } else problems.push(...t.violations);
  }
  // Stufe 3 als Malus (Koordinator 17.11.2026): eine gleichwertige Variante (gleiche Qualitätsstufe) aus Stufe 1/2 geht vor; Stufe 4
  // (Bauteilmodell, E3) liegt dazwischen: hinter gleichwertigen Varianten aus Stufe 1/2, vor Stufe 3
  const GR = ['A', 'B', 'C'];
  const gi = (x: unknown) => GR.indexOf(String((x as { grade?: string }).grade ?? 'C'));
  // spitze Ecke (skewTry): Bauteilmodell vor den Stufen 1/2
  const modelFirst = !SKEW_MODEL_OFF && skew.some((b) => b.userTeilung === true && acuteBend(b));
  const worse = (x: number | undefined, y: number | undefined) =>
    (x === 3 && y !== 3) || (modelFirst ? (x === 1 || x === 2) && y === 4 : x === 4 && (y === 1 || y === 2));
  const order = kept.map((_, i) => i);
  for (let i = 0; i < order.length; i++) {
    for (let j = order.length - 1; j > i; j--) {
      const a = order[j - 1]!;
      const b = order[j]!;
      if (worse(stages[a], stages[b]) && gi(kept[b]) <= gi(kept[a])) {
        order[j - 1] = b;
        order[j] = a;
      }
    }
  }
  const sorted = order.map((i, r) => ({ ...(kept[i] as object), rank: r + 1 }));
  kept.length = 0;
  kept.push(...sorted);
  const notice = kept.length
    ? (d.notice_de ?? null)
    : d.variants.length
      ? `${SKEW_UNSAFE}: Der Grundriss der leicht schiefen Ecke kann nicht regelsicher zurückgedreht werden (${[...new Set(problems)].slice(0, 3).join('; ')}). Die Ecke an dieser Stelle anpassen (Winkel oder Wohnungstyp).`
      : (d.notice_de ?? null);
  return { ...(placed as object), variants: kept, notice_de: notice } as T;
}

function placeDTOPlain<T>(dto: T, frame: BlockFrame): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 2 && typeof o.x === 'number' && typeof o.y === 'number') return planToBuilding({ x: o.x * 1000, y: o.y * 1000 }, frame);
      const out: Record<string, unknown> = {};
      for (const k of keys) out[k] = walk(o[k]);
      return out;
    }
    return v;
  };
  const placed = walk(dto) as T;
  return frame.cuts?.length ? clipAtParty(placed, frame.cuts) : placed;
}

type Pt = { x: number; y: number };
/** keeps the part of a polygon on the inner side of the cut (Sutherland–Hodgman, one half-plane) */
function clipPoly(pts: Pt[], c: { p: Pt; n: Pt }): Pt[] {
  const f = (q: Pt) => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const fa = f(a), fb = f(b);
    if (fa <= 1e-6) out.push(a);
    if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}
/** pieces of a polyline on the inner side of the cut */
function clipLine(pts: Pt[], c: { p: Pt; n: Pt }): Pt[][] {
  const f = (q: Pt) => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
  const runs: Pt[][] = [];
  let cur: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const fa = f(a);
    if (fa <= 1e-6) cur.push(a);
    const b = pts[i + 1];
    if (!b) break;
    const fb = f(b);
    if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
      const t = fa / (fa - fb);
      const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      cur.push(m);
      if (fa < -1e-6) {
        runs.push(cur);
        cur = [];
      }
    }
  }
  if (cur.length) runs.push(cur);
  return runs.filter((r) => r.length >= 2);
}
/**
 * Haustrennwand (Nutzer 11.11.2026): the drawing of a section ends at its true border – walls and outline beyond it
 * (the generator computed the outer wall there) are cut, so two neighbouring sections share one party wall.
 */
function clipAtParty<T>(dto: T, cuts: { p: Pt; n: Pt }[]): T {
  const d = dto as unknown as { variants?: { outline?: Pt[]; drawing?: { s: string; k: 'poly' | 'line'; p: Pt[] }[]; walls?: { a: Pt; b: Pt; thicknessM: number }[]; model?: FloorPlanModelDTO[] }[] };
  if (!Array.isArray(d.variants)) return dto;
  const variants = d.variants.map((v) => {
    let outline = v.outline;
    if (outline) for (const c of cuts) outline = clipPoly(outline, c);
    const drawing = v.drawing?.flatMap((it) => {
      if (it.k === 'poly') {
        let p = it.p;
        for (const c of cuts) p = p.length >= 3 ? clipPoly(p, c) : p;
        return p.length >= 3 ? [{ ...it, p }] : [];
      }
      let runs = [it.p];
      for (const c of cuts) runs = runs.flatMap((r) => clipLine(r, c));
      return runs.map((p) => ({ ...it, p }));
    });
    // Bauteilmodell wie die Zeichnung (Dok. 56 G3): halbierte Wände an der Fuge mit ihrer gezeichneten Stärke und Achse
    // Wände des Plans ebenso (Bauteilmodell und Wandliste bleiben eins zu eins zugeordnet)
    const model = v.model?.map((md) => clipModelAtParty(md, cuts));
    const r3 = (n: number): number => Math.round(n * 1000) / 1000;
    const walls = v.walls?.map((w) => {
      const c = clipWallAtParty(w.a, w.b, w.thicknessM, cuts);
      return c.a === w.a && c.b === w.b && c.t === w.thicknessM ? w : { ...w, a: { x: r3(c.a.x), y: r3(c.a.y) }, b: { x: r3(c.b.x), y: r3(c.b.y) }, thicknessM: r3(c.t) };
    });
    return { ...v, ...(outline ? { outline } : {}), ...(drawing ? { drawing } : {}), ...(walls ? { walls } : {}), ...(model ? { model } : {}) };
  });
  return { ...(dto as object), variants } as T;
}
