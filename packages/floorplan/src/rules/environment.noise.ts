/**
 * Regelwerk Umweltfaktoren, Lärm aus Lärmkarten (Dok. 49, Abschnitt 3.1, Regeln UMW-L6–L11, Paket U1).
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

export const NOISE_MAP_RULES: readonly EnvironmentRule[] = Object.freeze([
  {
    id: 'UMW-L6', thema: 'Lärm',
    title_de: 'Fassadenpegel aus der Lärmkarte',
    regel_de: 'Je Fassadenabschnitt 1–4 Stützpunkte 3 m vor der Fassade; je Quelle (Straße, Schiene, Flug, Industrie) und Größe (Lden, Lnight) gilt die höchste Klasse, an Klassengrenzen die höhere, als Pegel die Klassenobergrenze. Keine Antwort heißt „nicht kartiert/unter 55 bzw. 50 dB“ und nicht „ruhig“: dann gelten Projekteinstellung und Blockrand-Annahme.',
    begruendung_de: 'Die Lärmkarten sind die einzige flächendeckende, öffentliche Quelle für Verkehrs- und Industrielärm; sie liegen in 5-dB-Klassen vor.',
    quellen: ['Richtlinie 2002/49/EG (Umgebungslärm)', '34. BImSchV', 'UBA Lärmkartierung 2022 (dl-de/by-2-0)'],
    wirkung_de: 'Server apps/api/src/lib/environment/noise.ts (Stützpunkte, Klassen-Parser, Zeitgrenze/Wiederholung wmsQuery.ts); Ergebnis als detailing.blocks[i].sideNoise.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L7', thema: 'Lärm',
    title_de: 'Eigenabschirmung des Neubaus',
    regel_de: 'Die Karte zeigt den Bestand ohne den Neubau. Hofseite eines geschlossenen Rings: lauteste Außenfassade des Gebäudes − 20 dB (Kartenwerte im Hof nie übernehmen); Rückseite einer Zeile bzw. eines L: zugewandte Längsseite − 10 dB; Stirnseite: lauteste Längsseite − 3 dB – jeweils nur, wenn die Karte dort eine niedrigere Klasse zeigt (sonst eigene Quelle auf dieser Seite).',
    begruendung_de: 'Ein geschlossener Blockrand schirmt den Hof ab, eine Zeile ihre Rückseite; ohne Abschlag wäre die Hofseite so laut wie der Bestand ohne Neubau.',
    quellen: ['DIN ISO 9613-2 (Abschirmung, orientierend)', 'VDI 2720 Blatt 1 (Schallschutz durch Abschirmung)'],
    wirkung_de: 'Server noise.ts (Hofprüfung: Strahlen vor der Fassade treffen den eigenen Baukörper); Näherung, im Bericht gekennzeichnet.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L8', thema: 'Lärm',
    title_de: 'Maßgeblicher Außenlärmpegel und Lärmpegelbereich',
    regel_de: 'La = Lr,Tag + 3 dB mit Lden ≈ Lr,Tag; ist Lr,Tag − Lr,Nacht < 10 dB, gilt La = Lr,Nacht + 10 + 3 dB. Schiene −5 dB. Quellen energetisch addiert. Daraus Lärmpegelbereich (DIN 4109-1 Tab. 7) und R′w,ges = La − 30 dB (≥ 30). Im Generator ist FacadeNoiseLevel.levelDbA = La.',
    begruendung_de: 'Nachweisgröße der Außenbauteile nach DIN 4109; die Nachtregel trägt dem Schutz des Nachtschlafs Rechnung.',
    quellen: ['DIN 4109-1:2018-01, 7.1 und Tab. 7', 'DIN 4109-2:2018-01, 4.4.5'],
    wirkung_de: 'Server noise.ts laOfSide; Generator: Lärmstufe aus La (rules/environment.ts noiseClassOfLevel), Bericht UMW-L5.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L9', thema: 'Lärm',
    title_de: 'Nachtpegel für Schlafräume',
    regel_de: 'Für Schlafen und Zimmer zählt Lnight (> 45 dB(A) mäßig, > 50 laut, > 55 sehr laut), für Wohnräume La/Lden. Schlafräume gehören an die Fassade mit dem niedrigsten Nachtpegel der Wohnung; liegt ein Schlafraum an einer Fassade mit Lnight > 45 dB(A), nennt der Bericht schallgedämmte Lüftung.',
    begruendung_de: 'Nachtschlaf ist die lärmempfindlichste Nutzung; der Orientierungswert nachts im allgemeinen Wohngebiet ist 45 dB(A), die WHO empfiehlt für Straßenverkehr nachts < 45 dB Lnight.',
    quellen: ['DIN 18005 Beiblatt 1:2023-07 (WA nachts 45 dB(A))', 'WHO Environmental Noise Guidelines 2018', 'VDI 2719 (Lüftung von Schlafräumen)'],
    wirkung_de: 'gen/unit/noise.ts nightSleepNoiseCost (Zonen-Suche zones.ts, Musterableitung engine/roomCost.ts): Kosten je Stufe über der leisesten Nachtseite der Wohnung; Bericht checks/environment.noise.ts.',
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
