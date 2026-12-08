/**
 * Regelwerk Umweltfaktoren, Lärm aus Lärmkarten (Dok. 49, Abschnitt 3.1, Regeln UMW-L6–L11, Paket U1) und Schallschutz-Grundriss
 * in der Teilung (UMW-L12, Dok. 50).
 *
 * Die Werte je Fassade ermittelt der Server aus der EU-Lärmkartierung (apps/api/src/lib/environment/noise.ts: Stützpunkte
 * vor der Fassade, Eigenabschirmung, maßgeblicher Außenlärmpegel La nach DIN 4109-2) und gibt sie als FacadeNoiseLevel an
 * den Generator: levelDbA = La, levelNightDbA = Lnight, levelDenDbA = Lden. Fehlen Lnight/Lden, gilt alles wie vor U1.
 *
 * Diese Datei enthält nur die Lärmkarten-Regeln (Dokumentation, Schwellen, Kosten); rules/environment.ts nimmt die
 * Dokumentation in ENVIRONMENT_RULES auf, die Prüfungen stehen in checks/environment.noise.ts. Nur Typ-Importe aus
 * ./environment (keine Werte), damit kein Importzyklus beim Laden entsteht.
 */
import type { FacadeNoiseLevel, NoiseClass } from '@/model';
import type { EnvironmentRule } from './environment';

const MAP_RULES_L6_L11: readonly EnvironmentRule[] = Object.freeze([
  {
    id: 'UMW-L6', thema: 'Lärm',
    title_de: 'Fassadenpegel aus der Lärmkarte',
    regel_de: 'Je Blockseite eine Abfrage mit einer Linie 3 m vor allen Fassadenabschnitten (lückenlos statt 3–5 Stützpunkten je Kante; ersatzweise 3–5 Stützpunkte je Abschnitt); je Quelle (Straße, Schiene, Flug, Industrie) und Größe (Lden, Lnight) gilt die höchste Klasse entlang der Fassade, an Klassengrenzen die höhere, als Pegel die Klassenobergrenze. Ebenen der Hauptverkehrsstraßen nur an Seiten ohne Treffer der Ballungsraum-Karten. Keine Fläche an einer vollständig beantworteten Fassade heißt „unter der Kartierungsschwelle 55 / 50 dB“: Die Fassade gilt nach der Lärmkarte als ruhig (Nutzervorgabe 17.11.2026: die Straße immer nach den Werten der Karte). Außerhalb der Ballungsräume erfasst die Karte nur Hauptverkehrsstraßen – das steht als Hinweis an der Fassade. Projekteinstellung und Blockrand-Annahme gelten nur noch, wenn die Karte nicht abgefragt werden konnte.',
    begruendung_de: 'Die Lärmkarten sind die einzige flächendeckende, öffentliche Quelle für Verkehrs- und Industrielärm; sie liegen in 5-dB-Klassen vor.',
    quellen: ['Richtlinie 2002/49/EG (Umgebungslärm)', '34. BImSchV', 'UBA Lärmkartierung 2022 (dl-de/by-2-0)'],
    wirkung_de: 'Server apps/api/src/lib/environment/noise.ts (Abfragelinie, Klassen-Parser, Gesamtzeitgrenze 30 s mit Teilergebnis; Zeitgrenze/Wiederholung wmsQuery.ts); Ergebnis als detailing.blocks[i].sideNoise.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L7', thema: 'Lärm',
    title_de: 'Eigenabschirmung des Neubaus',
    regel_de: 'Die Karte zeigt den Bestand ohne den Neubau. Orientierungswerte (Planung, nicht nach DIN 4109): Hofseite eines geschlossenen Rings = Außenseite desselben Blocks − 20 dB (Kartenwerte im Hof nie übernehmen); Rückseite einer Zeile bzw. eines L: gegenüberliegende Längsseite − 10 dB; Stirnseite: lauteste Längsseite − 3 dB. Rückseite und Stirnseite nur, wenn die Karte dort eine niedrigere Klasse zeigt – bei gleicher Klasse bleibt der Kartenwert (eine eigene Quelle hinter dem Neubau ist von der abgeschirmten nicht zu unterscheiden; konservative Abweichung vom Konzept). Für La, LPB und R′w,ges der Außenbauteile zusätzlich die pauschale Minderung nach DIN 4109-2:2018-01, 4.4.5.1: Innenhof/geschlossene Bebauung − 10 dB, offene Bebauung − 5 dB, Stirnseite 0 dB.',
    begruendung_de: 'Ein geschlossener Blockrand schirmt den Hof ab, eine Zeile ihre Rückseite; ohne Abschlag wäre die Hofseite so laut wie der Bestand ohne Neubau.',
    quellen: ['DIN ISO 9613-2 (Abschirmung, orientierend)', 'VDI 2720 Blatt 1 (Schallschutz durch Abschirmung)', 'DIN 4109-2:2018-01, 4.4.5.1 (Minderung abgewandter Seiten)'],
    wirkung_de: 'Server noise.ts (Hofprüfung: Strahlen vor der Fassade treffen den eigenen Baukörper); Orientierungswerte in levelDbA/levelNightDbA/levelDenDbA (gekennzeichnet „nicht nach DIN 4109“), DIN-Werte in sideNoise.detail.din.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L8', thema: 'Lärm',
    title_de: 'Maßgeblicher Außenlärmpegel und Lärmpegelbereich',
    regel_de: 'La = Lr,Tag + 3 dB mit Lden ≈ Lr,Tag; ist Lr,Tag − Lr,Nacht < 10 dB, gilt La = Lr,Nacht + 10 + 3 dB. Schiene −5 dB. Quellen energetisch addiert. Daraus Lärmpegelbereich (DIN 4109-1 Tab. 7) und R′w,ges = La − 30 dB (≥ 30). Im Generator ist FacadeNoiseLevel.levelDbA = La aus den Orientierungswerten (UMW-L7); La, LPB und R′w,ges mit der DIN-Minderung stehen in der Herleitung. Nach DIN 4109-2, 4.4.5.2 (Anm.) sind EU-Lärmkarten zur Ermittlung von La nicht heranzuziehen – alle Werte orientierend, Schallgutachten nötig.',
    begruendung_de: 'Nachweisgröße der Außenbauteile nach DIN 4109; die Nachtregel trägt dem Schutz des Nachtschlafs Rechnung.',
    quellen: ['DIN 4109-1:2018-01, 7.1 und Tab. 7', 'DIN 4109-2:2018-01, 4.4.5'],
    wirkung_de: 'Server noise.ts laOfSide; Generator: Lärmstufe aus La (rules/environment.ts noiseClassOfLevel), Bericht UMW-L5.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L9', thema: 'Lärm',
    title_de: 'Nachtpegel für Schlafräume',
    regel_de: 'Für Schlafen und Zimmer zählt Lnight (> 45 dB(A) mäßig, > 50 laut, > 55 sehr laut), für Wohnräume Lden: unter mehreren lärmbelasteten Seiten wird die mit dem höchsten Lden Tagseite. Schlafräume gehören an die Fassade mit dem niedrigsten Nachtpegel der Wohnung (Kosten relativ zu ihr); liegt ein Schlafraum an einer Fassade mit Lnight > 45 dB(A), nennt der Bericht schallgedämmte Lüftung.',
    begruendung_de: 'Nachtschlaf ist die lärmempfindlichste Nutzung; der Orientierungswert nachts im allgemeinen Wohngebiet ist 45 dB(A), die WHO empfiehlt für Straßenverkehr nachts < 45 dB Lnight.',
    quellen: ['DIN 18005 Beiblatt 1:2023-07 (WA nachts 45 dB(A))', 'WHO Environmental Noise Guidelines 2018', 'VDI 2719 (Lüftung von Schlafräumen)'],
    wirkung_de: 'gen/unit/noise.ts nightSleepNoiseCost (Zonen-Suche zones.ts, Musterableitung engine/roomCost.ts): Kosten je Stufe über der leisesten Nachtseite der Wohnung – sie bewerten, tauschen aber die Seiten nicht (die Ableitung legt Wohnräume an die Tagseite); gen/floor/context.ts: Tagseite nach Lden; Bericht checks/environment.noise.ts.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-L10', thema: 'Lärm',
    title_de: 'Schallschutz-Grundriss',
    regel_de: 'Liegt eine Fassade der Wohnung im Lärmpegelbereich IV oder höher (La > 65 dB), braucht die Wohnung mindestens einen Schlafraum an einer Fassade mit La ≤ 60 dB (ruhige Seite). Sonst Befund „fensterunabhängige Lüftung/Schallschutzfenster nötig“; durchgesteckte Wohnungen bevorzugt.',
    begruendung_de: 'Übliche Festsetzung der Grundrissorientierung in Bebauungsplänen an lauten Straßen: Lüften bei offenem Fenster an der lärmabgewandten Seite.',
    quellen: ['Bebauungsplan-Praxis „Grundrissorientierung“ (§ 9 Abs. 1 Nr. 24 BauGB)', 'DIN 4109-1:2018-01'],
    wirkung_de: 'gen/unit/zones.ts (Kosten je Wohnung ohne Schlafraum an der ruhigen Seite, noise.ts L10_UNIT_COST); Bericht checks/environment.noise.ts.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-L11', thema: 'Lärm',
    title_de: 'Freisitz nicht an Fassaden über 65 dB(A) Lden',
    regel_de: 'Ein Balkon liegt nicht an einer Fassade mit Lden > 65 dB(A); dort nur als Loggia oder verglast (Wintergarten). Erweitert UMW-L3.',
    begruendung_de: 'Außenwohnbereiche sind über 65 dB(A) tags kaum nutzbar (Schwelle der Gesundheitsgefährdung in der Lärmaktionsplanung).',
    quellen: ['DIN 18005 Beiblatt 1 (Außenwohnbereiche)', 'Lärmaktionsplanung (65 dB(A) Lden)', 'Bebauungsplan-Praxis'],
    wirkung_de: 'gen/detail/freisitz.ts contactValue (Faktor FREISITZ_L11_FACTOR); Bericht checks/environment.noise.ts.',
    pruefung: 'bericht',
  },
] satisfies EnvironmentRule[]);

/** UMW-L9: Nachtstufen nach Lnight (dB(A)): ≤ 45 ruhig, > 45 mäßig, > 50 laut, > 55 sehr laut */
export const LNIGHT_LIMITS_DB = Object.freeze({ moderate: 45, loud: 50, veryLoud: 55 });

/** Nachtstufe eines Lnight-Werts (UMW-L9) */
export function nightClassOfDbA(db: number): NoiseClass {
  if (db > LNIGHT_LIMITS_DB.veryLoud) return 'very_loud';
  if (db > LNIGHT_LIMITS_DB.loud) return 'loud';
  if (db > LNIGHT_LIMITS_DB.moderate) return 'moderate';
  return 'quiet';
}

/** Nachtstufe einer Lärmangabe; null ohne Lnight (dann gilt die Tagstufe wie vor U1) */
export function nightClassOfLevel(l: FacadeNoiseLevel): NoiseClass | null {
  return typeof l.levelNightDbA === 'number' && Number.isFinite(l.levelNightDbA) ? nightClassOfDbA(l.levelNightDbA) : null;
}

/** UMW-L11: Lden einer Lärmangabe (levelDenDbA; ohne Angabe keine Wirkung) */
export function ldenOfLevel(l: FacadeNoiseLevel): number | null {
  return typeof l.levelDenDbA === 'number' && Number.isFinite(l.levelDenDbA) ? l.levelDenDbA : null;
}

/** UMW-L10: Auslöser La > 65 dB (LPB ≥ IV), ruhige Seite La ≤ 60 dB (LPB ≤ II) */
export const L10_TRIGGER_LA_DB = 65;
export const L10_QUIET_LA_DB = 60;
/** UMW-L10: Kosten einer Wohnung mit Fassade über dem Auslöser und ruhiger Seite, aber ohne Schlafraum dort (Zonen-Suche) */
export const L10_UNIT_COST = 1.0;
/** UMW-L11: Schwelle Lden und Faktor auf den Wert einer Balkonfassade darüber (zuletzt gewählt, nicht verboten) */
export const L11_FREISITZ_LDEN_DB = 65;
export const FREISITZ_L11_FACTOR = 0.1;
/** UMW-L9: Lnight, ab dem der Bericht für einen Schlafraum schallgedämmte Lüftung nennt */
export const L9_VENT_LNIGHT_DB = 45;


// ---------- UMW-L12 Schallschutz-Grundriss in der Teilung (Nutzer 16.11.2026, Rang nach UMW-L10) ----------
/**
 * UMW-L12: Schwellen wie die Teilung der Engine (packages/engine/src/noiseDivision.ts): laut ab Lnight 50 dB(A), ohne Nachtwert ab
 * La 66 dB(A) (Lärmpegelbereich IV); ruhigere Seite mindestens 10 dB leiser bzw. nicht laut.
 */
export const L12_LOUD_LNIGHT_DB = 50;
export const L12_LOUD_LA_DB = 66;
export const L12_QUIETER_DB = 10;

/**
 * UMW-L12 als Regeltext des Regelwerks (Dok. 49/50) und Eintrag im Prüfkatalog (catalog.ts). Die Regel wirkt in der Teilung der Engine,
 * bevor der Generator Räume legt (der Generator kann Schlafräume nur innerhalb eines Felds zur ruhigen Seite legen); der Regelbericht
 * prüft ihr Ergebnis am Grundriss (checks/environment.noise.ts umwL12): je Wohnung mit Schlafraum, ob eine Fenster-Fassade an der ruhigeren
 * Seite liegt. Der Befund der Teilung selbst (Messwerte, Alternativen) steht an Teilung.noise.befund_de und in der App.
 */
export const TEILUNG_NOISE_RULE: EnvironmentRule = Object.freeze({
  id: 'UMW-L12',
  thema: 'Lärm',
  title_de: 'Schallschutz-Grundriss in der Teilung',
  regel_de:
    'Liegt an einer Blockseite Lnight ≥ 50 dB(A) (ohne Nachtwert La ≥ 66 dB(A), Lärmpegelbereich IV) und ist die andere Seite mindestens 10 dB leiser bzw. nicht laut, teilt die Engine so, dass keine Wohnung mit Schlafräumen nur Fassaden an der lauten Seite hat: zuerst ohne solche Felder, dann nur 1-Zi-Felder dort, zuletzt mit möglichst wenigen Wohnungen mit Schlafraum und Schlafräumen ohne Fenster zur ruhigen Seite (Befund). Gerade Drei- und Mehrspänner legen den Kern als Puffer an die laute Seite, wenn die einseitige Wohnung vor dem Kern sonst nur dort läge; Zweispänner behalten den Kern zum Hof. Eckmodule mit der lauten Seite außen prüfen auch den Kern an der Außenfassade (in der Flucht der Innenecke und in der Außenecke) und nehmen ihn, wenn er weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt. Eckmodule ändern ihre Wohnungstypen nach Lärm, solange der Wohnungsmix ±10 % hält (bzw. nicht schlechter als ohne Lärm); sonst behalten so wenige Eckmodule wie nötig die Typen der Teilung ohne Lärm (Befund mit den Werten bei freien Typen, anderer Kernlage und einer Wohnung mehr oder weniger). Bei sehr hohem Lärm (Lnight ≥ 60 dB(A) bzw. La ≥ 76 dB(A)) nimmt ein Eckmodul eine Wohnung mehr oder weniger, wenn das weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt – auch wenn der Wohnungsmix dann ±10 % verlässt (Nutzerentscheid 16.11.2026: Schallschutz vor Mix); der Befund nennt die Abweichung je Typ in Prozentpunkten („Mix zugunsten des Schallschutzes verlassen“), die Teilung mit gehaltenem Mix ist erste Ersatzteilung. Die Teilung ohne Lärm bleibt Ersatzteilung (kein Block ohne Plan). Bei sehr hohem Lärm (Lnight ≥ 60 dB(A) bzw. La ≥ 76 dB(A), Lärmpegelbereich VI) bewertet die Engine zusätzlich den Laubengang mit der Galerie an der lauten Seite (Wohn- und Schlafräume und Freisitze zum Hof, UMW-L11) und wählt ihn, wenn er den Baukörper nicht ändert, die Regel besser erfüllt, den Mix hält, mindestens 97 % der Wohnfläche erreicht und nicht mehr Blöcke ohne planbaren Feldsatz hat; sonst ist er ein Vorschlag. Der Regelbericht nennt jede Wohnung mit Schlafraum ohne Fenster an der ruhigeren Seite.',
  begruendung_de:
    'Schlafen bei gekipptem Fenster ist nach VDI 2719 schon ab Lnight > 45 dB(A) nicht mehr ungestört möglich (Innenpegel um 30 dB(A)); dafür nennt UMW-L9 schallgedämmte Lüftung. Die Teilung stellt erst ab 50 dB(A) nachts um (5 dB über dem Orientierungswert der DIN 18005 Beiblatt 1 für WA, ab dem Bebauungspläne üblicherweise die Grundrissorientierung festsetzen), weil sie Wohnungstypen und Lage ändert. Der Generator kann Schlafräume nur innerhalb eines Felds zur ruhigen Seite legen – ein Feld ohne ruhige Fassade muss schon in der Teilung vermieden werden. Ab 60 dB(A) nachts besteht nach der Lärmaktionsplanung vordringlicher Handlungsbedarf.',
  quellen: ['DIN 4109-1:2018-01 (Lärmpegelbereiche, Tabelle 7)', 'VDI 2719 (Schalldämmung von Fenstern, Lüftung von Schlafräumen)', 'DIN 18005 Beiblatt 1:2023-07 (WA nachts 45 dB(A))', 'LAI-Hinweise zur Lärmaktionsplanung (70/60 dB(A) Lden/Lnight)', 'Bebauungsplan-Praxis „Grundrissorientierung“ (§ 9 Abs. 1 Nr. 24 BauGB)'],
  wirkung_de: 'packages/engine: noiseDivision.ts (Schwellen, Lärmlage je Block), cornerDivision.ts (Eckteilung nach Lärm, Stufen strict/studio/min, Kernlagen coreAt), floorplan.ts (Teilung.noise mit Befund), building.ts (Kern als Puffer, Mixprüfung, Ersatzteilung ohne Lärm), noiseAlternative.ts (Laubengang-Alternative); apps/api: Teilung nach Lärm vor den Grundrissen (environment/teilung.ts); apps/web: Befund je Abschnitt (DetailedPlansCard); Regelbericht checks/environment.noise.ts umwL12.',
  pruefung: 'bericht',
});

/** Lärmkarten-Regeln UMW-L6–L11 und UMW-L12 (Teilung) für ENVIRONMENT_RULES und den Prüfkatalog */
export const NOISE_MAP_RULES: readonly EnvironmentRule[] = Object.freeze([...MAP_RULES_L6_L11, TEILUNG_NOISE_RULE]);
