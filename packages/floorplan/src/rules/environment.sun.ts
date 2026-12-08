/**
 * Regelwerk Umweltfaktoren, Teil Besonnung und Tageslicht aus der Sonnenrechnung (Dok. 49, Paket U2, UMW-B5–B8).
 *
 * Eingang: GenInput.environment.facadeSun je Umrisskante (mögliche Besonnungsdauer am 21.3./17.1. nach DIN 5034-1:2011-07,
 * 3.6 – Sonne mindestens 6° über dem Horizont – und VSC des ungünstigsten Wohngeschosses, Verschattung durch Umgebung,
 * eigene Baukörper und übrige Gebäude des Szenarios; Server apps/api/src/lib/environment/sun.ts, Rechnung
 * @plotra/engine/sun). Die App zeigt die astronomisch möglichen Stunden (Sonne über 0,5°), bei freier Sicht am 21.3. rund
 * 1 h mehr.
 *
 * Normen: DIN 5034-1:2011-07 liegt im Referenzarchiv und ist geprüft (3.6 Begriff, 4.4 Empfehlung 4 h zur Tag- und
 * Nachtgleiche in mindestens einem Aufenthaltsraum, 1 h am 17.1.; Nachweisort Fenstermitte in Fassadenebene – hier 1,5 m über
 * Fußboden, 0,35 m vor der Fassade). DIN EN 17037 liegt nicht im Archiv; die Stufen 1,5/3/4 h (gering/mittel/hoch, an
 * einem Tag zwischen 1.2. und 21.3.) sind aus der Sekundärliteratur übernommen und ohne Abschnittsnummer zitiert. Vermerk:
 * Nach DIN 5034-2:2025 (Vorwort) ergänzt die Reihe DIN 5034 inzwischen DIN EN 17037 nur noch um nationale Mindestanforderungen,
 * die Begriffe stehen künftig in DIN 5034-1 – eine Neufassung von Teil 1 ist daher zu erwarten; Abschnitte 3.6/4.4 bei deren
 * Erscheinen neu prüfen. DIN 4108-2 (UMW-B8): geltend 2013-02 (vom GModG § 14 zitiert), im Archiv liegt der Entwurf 2024-12.
 * Fehlt die Angabe einer Kante, gilt dort die Näherung EV-13 je Himmelsrichtung (gen/floor/util.ts) und
 * keine der Prüfungen B6–B8 wertet: UMW-B3 („keine reine Nordwohnung“) bleibt dann der Rückfall.
 * Alle Werte sind orientierend und ersetzen kein Besonnungs- oder Tageslichtgutachten.
 */
import type { FacadeSunLevel } from '@/model';
import type { EnvironmentRule } from './environment';

export type SunRuleId = 'UMW-B5' | 'UMW-B6' | 'UMW-B7' | 'UMW-B8';

/** DIN EN 17037 (Empfehlung Besonnungsdauer an einem Tag zwischen 1.2. und 21.3.): gering 1,5 h, mittel 3 h, hoch 4 h */
export const SUN_MIN_H = 1.5;
export const SUN_TARGET_H = 3;
/** DIN 5034-1:2011-07, 4.4: am 17. Januar mindestens 1 h */
export const SUN_JAN_MIN_H = 1;
/** BRE 209 (2022): VSC ≥ 27 % gute Tageslichtversorgung, < 15 % stark verbaut */
export const VSC_GOOD_PCT = 27;
export const VSC_LOW_PCT = 15;
/** UMW-B6: Kosten einer Wohnung ohne Aufenthaltsraum ≥ SUN_MIN_H, obwohl sie eine solche Fassade hat (wie livingNorth) */
export const SUN_MIN_COST = 0.8;
/** DIN 5034-1:2011-07, 4.4: Empfehlung 4 h mögliche Besonnungsdauer zur Tag- und Nachtgleiche in mindestens einem Aufenthaltsraum */
export const SUN_DIN_REC_H = 4;
/** UMW-B6 Familienwohnungen: ab dieser Zimmerzahl soll ein Wohnraum (Wohnen/Wohnküche) ≥ SUN_MIN_H haben */
export const FAMILY_MIN_ROOMS = 3;
/** UMW-B6: Kosten einer Familienwohnung, deren Wohnraum keine Fassade ≥ SUN_MIN_H berührt, obwohl die Wohnung eine hat */
export const SUN_FAMILY_COST = 0.8;
/** UMW-B7: bei VSC < VSC_LOW_PCT kostet ein Aufenthaltsraum an dieser Fassade je angefangenem Meter Tiefe über 5 m */
export const VSC_DEPTH_MAX_MM = 5000;
export const VSC_DEPTH_COST = 0.3;
/** UMW-B8: Kosten eines Schlafraums, dessen Fenster ausschließlich nach Westen liegen (Hinweis + leichte Kosten) */
export const WEST_SLEEP_COST = 0.2;
/** UMW-B8: West-Sektor (Außennormale) für Schlafräume ohne andere Fassade; Wohnräume ab dieser Fläche nach Süd/West mit Hinweis */
export const WEST_SECTOR_DEG: readonly [number, number] = [225, 315];
export const SOUTH_WEST_SECTOR_DEG: readonly [number, number] = [135, 315];
export const LARGE_LIVING_M2 = 25;
/** Fassadenberührung, ab der ein Raum als „an dieser Fassade“ gilt (mm; wie livingNorth in gen/unit/engine/derive.ts) */
export const SUN_CONTACT_MIN = 1000;

/** Außennormale (Grad ab Nord) im West-Sektor von UMW-B8; ohne Angabe nein */
export function inWestSector(az: number | null | undefined): boolean {
  if (typeof az !== 'number' || !Number.isFinite(az)) return false;
  const a = ((az % 360) + 360) % 360;
  return a >= WEST_SECTOR_DEG[0] && a <= WEST_SECTOR_DEG[1];
}

/** Sonnenstunden einer Kante für den Generator (FacadeEdge.sunHours): auf 0,1 h gerundet (stabile Cache-Schlüssel) */
export function measuredSunHours(l: FacadeSunLevel): number | null {
  const h = l.hours21Mar;
  return typeof h === 'number' && Number.isFinite(h) ? Math.round(Math.max(0, Math.min(24, h)) * 10) / 10 : null;
}

export const SUN_RULES: readonly EnvironmentRule[] = Object.freeze([
  {
    id: 'UMW-B5', thema: 'Besonnung',
    title_de: 'Sonnenstunden je Fassade aus der Sonnenrechnung',
    regel_de: 'Mit Werten der Sonnenrechnung (mögliche Besonnungsdauer am 21.3. und 17.1. nach DIN 5034-1, Sonne ≥ 6°; VSC; ungünstigstes Wohngeschoss, Verschattung durch Umgebungsgebäude, eigene Baukörper und übrige Gebäude des Szenarios) gelten diese je Fassade statt der Näherung EV-13 je Himmelsrichtung. Sind keine Umgebungsgebäude geladen, rechnet der Server nur mit den eigenen Baukörpern und den Gebäuden des Szenarios (Werte eher zu günstig, so gekennzeichnet); ohne Werte (Umweltdaten aus, Zeitgrenze) bleibt EV-13 der Rückfall. Der Bericht nennt die Werte je Fassade.',
    begruendung_de: 'Die Himmelsrichtung allein überschätzt die Besonnung im Blockrand: Hoffassaden und untere Geschosse liegen oft im Schatten der Nachbarn und eigener Flügel.',
    quellen: ['DIN 5034-1:2011-07, 3.6 (Besonnungsdauer, Sonne ≥ 6°) und 4.4 (Neufassung erwartet, s. DIN 5034-2:2025 Vorwort)', 'DIN EN 17037 (Besonnung; nicht im Referenzarchiv, Abschnitt ungeprüft)', 'Dok. 49 Abschnitt 3.2'],
    wirkung_de: 'gen/floor/plate.ts: FacadeEdge.sunHours = hours21Mar der Kante (GenInput.environment.facadeSun), über context.ts in die Labels (beste Fassade weight × sunHours, Tagseite), derive.ts livingNorth/sunMin, Freisitz, Score s_sun; Bericht checks/environment.sun.ts.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B6', thema: 'Besonnung',
    title_de: 'Mindestbesonnung je Wohnung',
    regel_de: 'Jede Wohnung hat mindestens einen Aufenthaltsraum an einer Fassade mit ≥ 1,5 h möglicher Besonnungsdauer am 21.3. (DIN EN 17037 „gering“), Ziel 3 h („mittel“); DIN 5034-1 empfiehlt 4 h zur Tag- und Nachtgleiche und ≥ 1 h am 17.1. (Hinweise). Familienwohnungen ab 3 Zimmern: zusätzlich ein Wohnraum (Wohnen/Wohnküche) mit ≥ 1,5 h. Hat die Wohnung eine solche Fassade, liegt dort aber kein Aufenthaltsraum bzw. Wohnraum, ist das eine Abweichung; hat sie keine, ist es ein Befund der Lage (Baukörper/Umgebung).',
    begruendung_de: 'Besonnung ist Wohnqualität und Gesundheitsschutz; ohne einen besonnten Aufenthaltsraum fehlt der Wohnung direktes Sonnenlicht ganz.',
    quellen: ['DIN EN 17037 (Besonnung; nicht im Referenzarchiv, Abschnitt ungeprüft)', 'DIN 5034-1:2011-07, 4.4 (Neufassung erwartet, s. DIN 5034-2:2025 Vorwort)', 'Dok. 49 UMW-B6'],
    wirkung_de: 'gen/unit/engine/derive.ts (Muster) und gen/unit/zones.ts (Zonensuche), nur mit Werten der Sonnenrechnung: Kostenterm sunMin (SUN_MIN_COST), wenn eine Fassade ≥ 1,5 h hat und kein Aufenthaltsraum sie berührt; ab 3 Zimmern sunFamily (SUN_FAMILY_COST), wenn kein Wohnraum sie berührt. Bericht checks/environment.sun.ts, Score-Abzug Gruppe Licht/Ruhe. Ersetzt UMW-B3, sobald Werte der Sonnenrechnung vorliegen. Grenze: die Kosten wählen nur unter den Ableitungen eines Felds der Teilung (Engine); liegt ein Feld nur an Fassaden unter 1,5 h, bleibt es ein Befund der Lage, und im Eck-L-Feld (EK-3Zi-*) liegt die Wohnküche musterbedingt im Band an der Hauptfassade, das Schlafen im Bein an der Stirnseite – ist nur die Stirnseite besonnt, bleibt die Warnung (Leipziger 1, B5).',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B7', thema: 'Besonnung',
    title_de: 'Tageslicht: Vertical Sky Component',
    regel_de: 'Je Fassade mit VSC-Wert: ab 27 % gut, 15–27 % eingeschränkt (größere Fenster, Raumtiefe ≤ 5 m empfohlen), unter 15 % stark verbaut (Raumtiefen ≤ 5 m, breitere Fensterachsen, im EG keine Schlafräume).',
    begruendung_de: 'Der VSC beschreibt das Himmelslicht vor dem Fenster; bei starker Verbauung reicht das Tageslicht nur in flache Räume.',
    quellen: ['BRE 209 (3. Aufl. 2022), 2.2', 'DIN EN 17037:2022-07, 5.1 (Tageslichtversorgung)'],
    wirkung_de: 'gen/unit/engine/derive.ts (Muster) und gen/unit/zones.ts (Zonensuche), nur mit Werten der Sonnenrechnung: Kostenterm vscDepth (VSC_DEPTH_COST je angefangenem Meter Tiefe über 5 m, Achsmaß senkrecht zur Fassade) für Aufenthaltsräume an Fassaden mit VSC < 15 %. Bericht checks/environment.sun.ts (Hinweis bzw. Warnung je Fassade). „Im EG keine Schlafräume“ und breitere Fensterachsen wirken nicht: der Generator plant ein Regelgeschoss für alle Geschosse, und die Fensterachsen legt die Detaillierung fest; der Wert der Seite ist bereits das ungünstigste Wohngeschoss.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B8', thema: 'Besonnung',
    title_de: 'Sommerlicher Wärmeschutz',
    regel_de: 'Schlafräume nicht ausschließlich nach Westen (besonders im obersten Geschoss); große Wohnräume (ab 25 m²) nach Süden/Westen mit außenliegendem Sonnenschutz. Leichte Kosten (Schlafraum nur West) und Hinweise.',
    begruendung_de: 'Westfassaden erhalten die Nachmittagssonne bei hoher Außentemperatur; Schlafräume kühlen dann nachts schlecht aus.',
    quellen: [
      'DIN 4108-2:2013-02, Abschnitt 8 (Mindestanforderungen an den sommerlichen Wärmeschutz; 8.3.2/8.3.3 Sonneneintragskennwert) – geltende Fassung, im GModG (vormals GEG) § 14 Abs. 2 so in Bezug genommen (Referenzarchiv, Abruf 13.11.2026)',
      'E DIN 4108-2:2024-12 (Entwurf, vorgesehen als Ersatz für 2013-02; Abschnitt 8 dort ebenfalls sommerlicher Wärmeschutz) – nach Erscheinen der Norm Fassung und Abschnitte neu prüfen',
      'Dok. 49 UMW-B8',
    ],
    wirkung_de: 'gen/unit/engine/derive.ts (Muster) und gen/unit/zones.ts (Zonensuche), nur mit Werten der Sonnenrechnung: Kostenterm westSleep (WEST_SLEEP_COST) für einen Schlafraum mit Fenstern ausschließlich nach Westen (für alle Geschosse, da der Generator ein Regelgeschoss plant); die Westlage kommt als Label-Kennzeichen westFacing (gen/floor/context.ts, im Cache-Schlüssel), weil die Kanonisierung den Azimut auf den Vertreter der Spiegelklasse setzt. Bericht checks/environment.sun.ts (Hinweise).',
    pruefung: 'bericht',
  },
] satisfies EnvironmentRule[]);
