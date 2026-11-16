/**
 * Regelwerk Umweltfaktoren, Teil Besonnung und Tageslicht aus der Sonnenrechnung (Dok. 49, Paket U2, UMW-B5–B8).
 *
 * Eingang: GenInput.environment.facadeSun je Umrisskante (mögliche Sonnenstunden am 21.3./17.1. und VSC des ungünstigsten
 * Wohngeschosses, Verschattung durch Umgebung und eigene Baukörper; Server apps/api/src/lib/environment/sun.ts, Rechnung
 * @plotra/engine/sun). Fehlt die Angabe einer Kante, gilt dort die Näherung EV-13 je Himmelsrichtung (gen/floor/util.ts) und
 * keine der Prüfungen B6–B8 wertet: UMW-B3 („keine reine Nordwohnung“) bleibt dann der Rückfall.
 * Alle Werte sind orientierend und ersetzen kein Besonnungs- oder Tageslichtgutachten.
 */
import type { FacadeSunLevel } from '@/model';
import type { EnvironmentRule } from './environment';

export type SunRuleId = 'UMW-B5' | 'UMW-B6' | 'UMW-B7' | 'UMW-B8';

/** DIN EN 17037:2022, Tab. A.6 (Besonnungsdauer am 1.2.–21.3.): gering 1,5 h, mittel 3 h, hoch 4 h */
export const SUN_MIN_H = 1.5;
export const SUN_TARGET_H = 3;
/** DIN 5034-1:2011-07, 4.4: am 17. Januar mindestens 1 h */
export const SUN_JAN_MIN_H = 1;
/** BRE 209 (2022): VSC ≥ 27 % gute Tageslichtversorgung, < 15 % stark verbaut */
export const VSC_GOOD_PCT = 27;
export const VSC_LOW_PCT = 15;
/** UMW-B6: Kosten einer Wohnung ohne Aufenthaltsraum ≥ SUN_MIN_H, obwohl sie eine solche Fassade hat (wie livingNorth) */
export const SUN_MIN_COST = 0.8;
/** UMW-B8: West-Sektor (Außennormale) für Schlafräume ohne andere Fassade; Wohnräume ab dieser Fläche nach Süd/West mit Hinweis */
export const WEST_SECTOR_DEG: readonly [number, number] = [225, 315];
export const SOUTH_WEST_SECTOR_DEG: readonly [number, number] = [135, 315];
export const LARGE_LIVING_M2 = 25;

/** Sonnenstunden einer Kante für den Generator (FacadeEdge.sunHours): auf 0,1 h gerundet (stabile Cache-Schlüssel) */
export function measuredSunHours(l: FacadeSunLevel): number | null {
  const h = l.hours21Mar;
  return typeof h === 'number' && Number.isFinite(h) ? Math.round(Math.max(0, Math.min(24, h)) * 10) / 10 : null;
}

export const SUN_RULES: readonly EnvironmentRule[] = Object.freeze([
  {
    id: 'UMW-B5', thema: 'Besonnung',
    title_de: 'Sonnenstunden je Fassade aus der Sonnenrechnung',
    regel_de: 'Mit Werten der Sonnenrechnung (mögliche Sonnenstunden am 21.3. und 17.1., VSC; ungünstigstes Wohngeschoss, Verschattung durch Umgebungsgebäude und eigene Baukörper) gelten diese je Fassade statt der Näherung EV-13 je Himmelsrichtung. Ohne Werte (keine Umgebungsgebäude geladen) bleibt EV-13 der Rückfall. Der Bericht nennt die Werte je Fassade.',
    begruendung_de: 'Die Himmelsrichtung allein überschätzt die Besonnung im Blockrand: Hoffassaden und untere Geschosse liegen oft im Schatten der Nachbarn und eigener Flügel.',
    quellen: ['DIN EN 17037:2022-07, 5.4 und Anhang A.5 (Besonnungsdauer)', 'DIN 5034-1:2011-07, 4.4', 'Dok. 49 Abschnitt 3.2'],
    wirkung_de: 'gen/floor/plate.ts: FacadeEdge.sunHours = hours21Mar der Kante (GenInput.environment.facadeSun), über context.ts in die Labels (beste Fassade weight × sunHours, Tagseite), derive.ts livingNorth/sunMin, Freisitz, Score s_sun; Bericht checks/environment.sun.ts.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B6', thema: 'Besonnung',
    title_de: 'Mindestbesonnung je Wohnung',
    regel_de: 'Jede Wohnung hat mindestens einen Aufenthaltsraum an einer Fassade mit ≥ 1,5 h möglicher Sonne am 21.3. (DIN EN 17037 „gering“), Ziel 3 h („mittel“); am 17.1. nach DIN 5034-1 ≥ 1 h (Hinweis). Hat die Wohnung eine solche Fassade, liegt dort aber kein Aufenthaltsraum, ist das eine Abweichung; hat sie keine, ist es ein Befund der Lage (Baukörper/Umgebung).',
    begruendung_de: 'Besonnung ist Wohnqualität und Gesundheitsschutz; ohne einen besonnten Aufenthaltsraum fehlt der Wohnung direktes Sonnenlicht ganz.',
    quellen: ['DIN EN 17037:2022-07, Tab. A.6', 'DIN 5034-1:2011-07, 4.4', 'Dok. 49 UMW-B6'],
    wirkung_de: 'gen/unit/engine/derive.ts: Kostenterm sunMin (SUN_MIN_COST) in der Musterableitung, wenn eine Fassade ≥ 1,5 h hat und kein Aufenthaltsraum sie berührt; Bericht checks/environment.sun.ts, Score-Abzug Gruppe Licht/Ruhe. Ersetzt UMW-B3, sobald Werte der Sonnenrechnung vorliegen.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B7', thema: 'Besonnung',
    title_de: 'Tageslicht: Vertical Sky Component',
    regel_de: 'Je Fassade mit VSC-Wert: ab 27 % gut, 15–27 % eingeschränkt (größere Fenster, Raumtiefe ≤ 5 m empfohlen), unter 15 % stark verbaut (Raumtiefen ≤ 5 m, breitere Fensterachsen, im EG keine Schlafräume).',
    begruendung_de: 'Der VSC beschreibt das Himmelslicht vor dem Fenster; bei starker Verbauung reicht das Tageslicht nur in flache Räume.',
    quellen: ['BRE 209 (3. Aufl. 2022), 2.2', 'DIN EN 17037:2022-07, 5.1 (Tageslichtversorgung)'],
    wirkung_de: 'Bericht checks/environment.sun.ts (Hinweis bzw. Warnung je Fassade). Keine Ableitungskosten: der Generator plant ein Regelgeschoss für alle Geschosse; Raumtiefe und EG-Nutzung sind offen (Dok. 49).',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B8', thema: 'Besonnung',
    title_de: 'Sommerlicher Wärmeschutz',
    regel_de: 'Schlafräume nicht ausschließlich nach Westen (besonders im obersten Geschoss); große Wohnräume (ab 25 m²) nach Süden/Westen mit außenliegendem Sonnenschutz. Nur Hinweise.',
    begruendung_de: 'Westfassaden erhalten die Nachmittagssonne bei hoher Außentemperatur; Schlafräume kühlen dann nachts schlecht aus.',
    quellen: ['DIN 4108-2:2013-02, 8 (Sonneneintragskennwert)', 'Dok. 49 UMW-B8'],
    wirkung_de: 'Bericht checks/environment.sun.ts (Hinweise), nur mit Werten der Sonnenrechnung.',
    pruefung: 'bericht',
  },
] satisfies EnvironmentRule[]);
