/**
 * Regelwerk Umweltfaktoren (Nutzer 14.11.2026: „lass insgesamt die Umweltfaktoren stärker in die Grundrissermittlung
 * einfließen, erstelle Regeln dafür“).
 *
 * Jede Regel hat eine Id (UMW-L* Lärm, UMW-B* Besonnung, UMW-W* Wind), eine Begründung, die Quelle und den Ort ihrer
 * Wirkung im Generator. Die Regeln mit Prüfung stehen zusätzlich im Regelkatalog (catalog.ts, Prüfungen in
 * checks/environment.ts) und erscheinen im Prüfbericht; die übrigen wirken als Kosten bei der Ableitung (Raumlage,
 * Kernseite, Freisitz) und sind hier dokumentiert, damit jede Wirkung eine Regel hat.
 *
 * Lärmdaten: ohne Angaben gilt der Fassaden-Tag ('noisy' = laut, 'quiet' = ruhig; im geschlossenen Blockrand setzt der
 * Host die Außenseite laut und den Hof ruhig). Mit GenInput.environment.facadeNoise (Pegel in dB(A), Lärmpegelbereich
 * oder Klasse je Umrisskante – die Schnittstelle für Lärmkarten der App/des Servers) gilt die Stufe der Eingabe.
 * Fassaden ohne Tag und ohne Angabe haben keine Lärmangabe: an ihnen wertet keine Lärmregel.
 */
import type { FacadeNoiseLevel, FacadeTag, Laermpegelbereich, NoiseClass, RoomType } from '@/model';
import { NOISE_MAP_RULES } from './environment.noise';
// Besonnung aus der Sonnenrechnung (Dok. 49, Paket U2): eigene Datei
import { SUN_RULES, type SunRuleId } from './environment.sun';

export type EnvironmentRuleId =
  | 'UMW-L1' | 'UMW-L2' | 'UMW-L3' | 'UMW-L4' | 'UMW-L5'
  // Lärmkarten (Dok. 49 U1, rules/environment.noise.ts)
  | 'UMW-L6' | 'UMW-L7' | 'UMW-L8' | 'UMW-L9' | 'UMW-L10' | 'UMW-L11'
  // Schallschutz-Grundriss in der Teilung (rules/environment.noise.ts TEILUNG_NOISE_RULE)
  | 'UMW-L12'
  | 'UMW-B1' | 'UMW-B2' | 'UMW-B3' | 'UMW-B4'
  | 'UMW-W1'
  | SunRuleId;

export interface EnvironmentRule {
  id: EnvironmentRuleId;
  thema: 'Lärm' | 'Besonnung' | 'Wind';
  title_de: string;
  regel_de: string;
  begruendung_de: string;
  quellen: string[];
  /** Wo die Regel im Generator wirkt (Datei, Mechanismus) */
  wirkung_de: string;
  /** Prüfung im Regelbericht (catalog.ts) oder nur Ableitungskosten */
  pruefung: 'bericht' | 'ableitung';
}

export const ENVIRONMENT_RULES: readonly EnvironmentRule[] = Object.freeze([
  {
    id: 'UMW-L1', thema: 'Lärm',
    title_de: 'Schlafräume zur ruhigen Seite',
    regel_de: 'Schlafen und Zimmer (Kinderzimmer) liegen an der lärmabgewandten Fassade, wenn die Wohnung eine ruhige Fassade hat. Ein Schlafraum nur an lärmbelasteten Fassaden (mäßig, laut oder sehr laut – dieselbe Schwelle wie die Tagseite nach UMW-L2), während an der ruhigen Fassade ein Wohn- oder Kochraum liegt, ist eine Abweichung (direkter Tausch möglich); liegen dort nur Neben- oder Nassräume, ist es ein Hinweis.',
    begruendung_de: 'Nachtschlaf ist die lärmempfindlichste Nutzung; der passive Schallschutz der Außenbauteile wirkt nur bei geschlossenem Fenster. Eine lärmabgewandte Seite erlaubt Lüften bei offenem Fenster.',
    quellen: ['DIN 4109-1:2018-01, 7.1 (Gl. 6, Tab. 7)', 'DIN 4109-2:2018-01, 4.4.5 (Nachtschlaf: Nachtpegel + 3 dB(A) + 10 dB)', 'TA Lärm 6.1 (Nachtwerte 15 dB(A) unter den Tagwerten)', 'Nutzer 14.11.2026 (Blockrand: Schlafräume an den straßenabgewandten Seiten)'],
    wirkung_de: 'gen/unit/noise.ts noiseCost: Kosten je Schlafraum an lauter Fassade, Stärke je Lärmstufe (mit ruhiger Fassade in der Wohnung zählt mäßig wie laut, dieselbe Schwelle wie der Bericht, noiseStrength), in der Zonen-Suche (zones.ts) doppelt bei ruhiger Fassade in der Wohnung, in der Musterableitung (engine/roomCost.ts) einfach – die Handmuster legen Tag- und Nachtseite fest, die Verdopplung verschob dort nur die Rangfolge der Spiegelvarianten (Leipziger 1, B1: schlechterer Grundriss bei gleicher Lärmlage); engine/design.ts dropFlagged: ein Grundriss mit Bad abseits des Schachts bleibt vor D5 „Bad am Schacht“, wenn er mindestens 1,0 Schlafraumlärm spart und das Bad in Schachtreichweite liegt (kein eigener Schacht); Bericht checks/environment.ts, Score-Abzug Gruppe Licht/Ruhe (score.ts DESIGN_PENALTY). Liegen an der ruhigen Fassade nur Neben- oder Nassräume (Bad, WC, HWR, Abstell, Diele, Flur), meldet der Bericht nur einen Hinweis ohne Score-Abzug: die Lage folgt Schacht und Erschließung (z. B. Leipziger 1, Mittelblöcke, Wohnung hinter dem Podest: auch mit 20-facher Lärmgewichtung findet die Zonen-Suche keinen Grundriss mit beiden Schlafräumen am Hof).',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-L2', thema: 'Lärm',
    title_de: 'Wohnräume dürfen zur lauten Seite',
    regel_de: 'Liegt eine Seite am Lärm (mäßig, laut oder sehr laut) und eine andere ruhig, ist die lauteste Seite die Tagseite: Wohnen, Wohnküche und Essen gehen dorthin, die ruhige Seite wird Nachtseite – vor der Besonnung. Ohne ruhige Seite (z. B. laut gegenüber mäßig) entscheidet die Besonnung über die Tagseite; die Nachtseite meidet die lautere Fassade (Kosten nach UMW-L1).',
    begruendung_de: 'Tagnutzungen sind weniger empfindlich (Tagwert); so bleibt die ruhige Fassade den Schlafräumen.',
    quellen: ['DIN 4109-1:2018-01, 7.1 (gleiche Anforderung für alle Aufenthaltsräume, Schlafräume nachts strenger nach DIN 4109-2, 4.4.5)', 'Nutzer 14.11.2026 (Wohnräume zur Straße)'],
    wirkung_de: 'gen/floor/context.ts: Tagseite = lauteste Seite (Stufe vor Länge), wenn eine andere Seite ruhig ist; nightScore: ruhig +2, mäßig −1, laut −2, sehr laut −3.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L3', thema: 'Lärm',
    title_de: 'Freisitz nicht an der lauten Fassade',
    regel_de: 'Balkon/Loggia liegen bevorzugt an der ruhigen Fassade; an einer lärmbelasteten Fassade (ab mäßig) nur, wenn die Wohnung keine ruhigere Fassade am Wohnraum hat.',
    begruendung_de: 'Der Freisitz ist ungeschützter Außenraum; Lärmschutz wirkt dort nicht.',
    quellen: ['DIN 18005 Beiblatt 1 (Orientierungswerte für Außenwohnbereiche)', 'Raumpilot Wohnen (Freisitz: Ruhe, Besonnung)'],
    wirkung_de: 'gen/detail/freisitz.ts contactValue: Faktor je Lärmstufe (laut × 0,5, sehr laut × 0,25); Bericht checks/environment.ts.',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-L4', thema: 'Lärm',
    title_de: 'Kern, Laubengang und Nebenräume zur lauten Seite',
    regel_de: 'Treppenhaus, Laubengang, Bäder und Abstellräume liegen bevorzugt an der lauten (oder nördlichen) Fassade; sie schirmen die Aufenthaltsräume ab.',
    begruendung_de: 'Räume ohne Schutzanspruch als Puffer zur Lärmquelle (Grundrissorientierung als aktiver Schallschutz).',
    quellen: ['DIN 4109-2:2018-01, 4.4.1 (unterschiedlich orientierte Außenbauteile)', 'Regelwerk A-08 / A-16 / D-05'],
    wirkung_de: 'gen/floor/skeleton.ts sideScore (mäßig/laut/sehr laut oder Galerie +, ruhig −); Engine building.ts chooseCoreSide (Blockrand: Kern zum Hof hat Vorrang vor der Nordlage, Nutzer 14.11.2026).',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-L5', thema: 'Lärm',
    title_de: 'Schallschutz der Außenbauteile nach Lärmpegelbereich',
    regel_de: 'Für jede Fassade mit Lärmangabe in dB(A) oder Lärmpegelbereich nennt der Bericht das erforderliche gesamte bewertete Bau-Schalldämm-Maß R′w,ges = La − 30 dB (Aufenthaltsräume in Wohnungen), mindestens 30 dB; über 50 dB bzw. ab LPB VII nach örtlichen Gegebenheiten.',
    begruendung_de: 'Nachweisgröße für Fenster und Außenwand; ab LPB V/VI sind Schallschutzfenster und schallgedämmte Lüfter nötig – der Grundriss sollte dann Schlafräume dort vermeiden.',
    quellen: ['DIN 4109-1:2018-01, 7.1 Gl. (6) und Tabelle 7'],
    wirkung_de: 'Bericht checks/environment.ts (Hinweis je Fassade mit Lärmangabe).',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B1', thema: 'Besonnung',
    title_de: 'Wohnraum nach Süden/Westen',
    regel_de: 'Der Wohnraum liegt an der Fassade mit der längsten möglichen Besonnung (Süd vor West vor Ost, Nord zuletzt); Gleichstand West vor Ost (Abendsonne).',
    begruendung_de: 'Besonnung des Hauptaufenthaltsraums zur Tageszeit seiner Nutzung.',
    quellen: ['DIN 5034-1:2011-07, 4.4 (mögliche Besonnungsdauer mind. eines Wohnraums: 4 h zur Tag-und-Nachtgleiche, 1 h am 17. Januar)', 'rules.json orientation (A-10)'],
    wirkung_de: 'gen/floor/context.ts beste Fassade (weight × sunHours, A-10); Score s_sun (EV-13), C-S9.',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-B2', thema: 'Besonnung',
    title_de: 'Schlafräume nach Osten/Norden',
    regel_de: 'Ohne Lärmvorgabe liegt die Nachtseite bevorzugt im Osten (Morgensonne), sonst im Norden; nie an der Galerie.',
    begruendung_de: 'Schlafräume brauchen keine Nachmittagssonne (sommerliche Überhitzung), Morgensonne ist erwünscht.',
    quellen: ['Raumpilot Wohnen (Orientierung der Räume)', 'rules.json orientation (A-10)'],
    wirkung_de: 'gen/floor/context.ts nightScore (Ost +0,3, Nord +0,1).',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-B3', thema: 'Besonnung',
    title_de: 'Keine reine Nordwohnung für Familien',
    regel_de: 'Eine Wohnung ab 3 Zimmern hat mindestens einen Aufenthaltsraum mit Fenster außerhalb des Nordsektors (315°–45°).',
    begruendung_de: 'Ohne Fenster außerhalb des Nordsektors erreicht keine Wohnung die Mindestbesonnung nach DIN 5034-1; Familienwohnungen werden ganztägig genutzt.',
    quellen: ['DIN 5034-1:2011-07, 4.4', 'Regelwerk D-04 (einseitig orientierte Wohnung höchstens 2 Zimmer)', 'rules.json orientation.northSector'],
    wirkung_de: 'Bericht checks/environment.ts; Ableitung: D-04 und orientSwap (zones.ts).',
    pruefung: 'bericht',
  },
  {
    id: 'UMW-B4', thema: 'Besonnung',
    title_de: 'Freisitz besonnt',
    regel_de: 'Der Freisitz liegt nicht an einer Nordfassade (≤ 2 h Sonne), solange der Wohnraum eine andere Fassade hat.',
    begruendung_de: 'Außenwohnbereich wird vor allem bei Sonne genutzt (Nutzer 05.11.2026: Freisitz nach Osten bzw. Westen).',
    quellen: ['DIN 5034-1:2011-07, 4.4 (sinngemäß)', 'Nutzer 05.11.2026 (Skizze G9)'],
    wirkung_de: 'gen/detail/freisitz.ts (Nordkontakt erst im 3. Durchgang).',
    pruefung: 'ableitung',
  },
  {
    id: 'UMW-W1', thema: 'Wind',
    title_de: 'Freisitz nicht zur Hauptwindrichtung',
    regel_de: 'Mit angegebener Hauptwindrichtung (GenInput.environment.windFromDeg) wiegt ein Freisitz an einer Fassade, die innerhalb ±45° der Windrichtung liegt, weniger (× 0,8).',
    begruendung_de: 'Windexponierte Freisitze sind weniger nutzbar; in Mitteleuropa kommt der Wind überwiegend aus West bis Südwest.',
    quellen: ['DIN EN 1991-1-4 (Windrichtungen, nur sinngemäß)', 'Raumpilot Grundlagen (Mikroklima)'],
    wirkung_de: 'gen/floor/plate.ts windExposed, gen/detail/freisitz.ts contactValue.',
    pruefung: 'ableitung',
  },
  // Lärmkarten UMW-L6–L11 (Dok. 49 U1)
  ...NOISE_MAP_RULES,
  // UMW-B5–B8 (Sonnenrechnung, Dok. 49 Paket U2): rules/environment.sun.ts
  ...SUN_RULES,
] satisfies EnvironmentRule[]);

// ------------------------------------------------------------------------------------------------
// Lärm: Stufen und Parameter
// ------------------------------------------------------------------------------------------------

/** Maßgeblicher Außenlärmpegel La (dB) je Lärmpegelbereich, DIN 4109-1:2018-01 Tabelle 7 (VII: > 80). */
export const LPB_LA_DB: Readonly<Record<Laermpegelbereich, number>> = Object.freeze({ I: 55, II: 60, III: 65, IV: 70, V: 75, VI: 80, VII: 85 });

/** Lärmpegelbereich eines maßgeblichen Außenlärmpegels (Obergrenzen nach Tabelle 7: I ≤ 55, II ≤ 60 … VI ≤ 80, VII darüber). */
export function lpbOfDbA(db: number): Laermpegelbereich {
  if (db <= 55) return 'I';
  if (db <= 60) return 'II';
  if (db <= 65) return 'III';
  if (db <= 70) return 'IV';
  if (db <= 75) return 'V';
  if (db <= 80) return 'VI';
  return 'VII';
}

/** Lärmklasse je Lärmpegelbereich: I–II ruhig, III mäßig, IV laut, V–VII sehr laut. */
export const LPB_CLASS: Readonly<Record<Laermpegelbereich, NoiseClass>> = Object.freeze({ I: 'quiet', II: 'quiet', III: 'moderate', IV: 'loud', V: 'very_loud', VI: 'very_loud', VII: 'very_loud' });

export const NOISE_RANK: Readonly<Record<NoiseClass, number>> = Object.freeze({ quiet: 0, moderate: 1, loud: 2, very_loud: 3 });

/** Lärmklasse einer Lärmangabe (Vorrang dB(A) vor Lärmpegelbereich vor Klasse); null ohne gültige Angabe. */
export function noiseClassOfLevel(l: FacadeNoiseLevel): NoiseClass | null {
  if (typeof l.levelDbA === 'number' && Number.isFinite(l.levelDbA)) return LPB_CLASS[lpbOfDbA(l.levelDbA)];
  if (l.lpb && l.lpb in LPB_CLASS) return LPB_CLASS[l.lpb];
  if (l.class && l.class in NOISE_RANK) return l.class;
  return null;
}

/** Maßgeblicher Außenlärmpegel einer Lärmangabe in dB (aus dB(A) oder Lärmpegelbereich); null ohne. */
export function laOfLevel(l: FacadeNoiseLevel): number | null {
  if (typeof l.levelDbA === 'number' && Number.isFinite(l.levelDbA)) return l.levelDbA;
  if (l.lpb && l.lpb in LPB_LA_DB) return LPB_LA_DB[l.lpb];
  return null;
}

/**
 * Lärmklasse einer Fassade: die Stufe der Eingabe (FacadeEdge.noise / BoundaryLabel.noise), sonst aus den Tags
 * ('noisy' = laut, 'quiet' = ruhig); null = keine Lärmangabe.
 */
export function noiseClassOf(tags: readonly FacadeTag[] | undefined, noise?: NoiseClass): NoiseClass | null {
  if (noise) return noise;
  if (tags?.includes('noisy')) return 'loud';
  if (tags?.includes('quiet')) return 'quiet';
  return null;
}

/** Tags, die eine Lärmklasse für die übrige Generatorlogik (Tagseite, Kernseite, Freisitz) setzt. */
export function noiseTags(c: NoiseClass): FacadeTag[] {
  return c === 'loud' || c === 'very_loud' ? ['noisy'] : c === 'quiet' ? ['quiet'] : [];
}

/**
 * UMW-L1, Kosten eines Schlafraums an einer lauten Fassade (Ableitungskosten). Basis laut: Schlafen 0,8, Zimmer 0,4
 * (Nutzer 14.11.2026, vorher 0,15). Stärke je Stufe: mäßig × 0,5, laut × 1, sehr laut × 1,75; mit ruhiger Fassade in der
 * Wohnung mäßig wie laut (noiseStrength).
 * Hat die Wohnung eine ruhige Fassade (lärmabgewandte Seite), verdoppelt sich die Kostenstufe in der Zonen-Suche: dann
 * ist die Lage am Lärm vermeidbar (Leipziger 1, 14.11.2026: mit 0,8 + 0,4 wog ein Schlafraum neben dem Schacht schwerer
 * als beide Schlafräume zur Straße). Die Musterableitung rechnet einfach (gen/unit/noise.ts patternSleepNoiseCost):
 * dort verschlechterte die Verdopplung in Leipziger 1, B1 einen Grundriss, ohne die Lärmlage zu ändern (15.11.2026).
 */
export const NOISE_SLEEP_COST = Object.freeze({ SCHLAFEN: 0.8, ZIMMER: 0.4 });
export const NOISE_STRENGTH: Readonly<Record<NoiseClass, number>> = Object.freeze({ quiet: 0, moderate: 0.5, loud: 1, very_loud: 1.75 });
export const QUIET_SIDE_FACTOR = 2;

/**
 * Stärke einer Lärmstufe für UMW-L1. Hat die Wohnung eine ruhige Fassade, zählt jede lärmbelastete Stufe (ab mäßig,
 * isNoisy) mindestens wie laut: der Bericht meldet dann jeden Schlafraum nur am Lärm als Abweichung, gleich welche
 * Stufe – der Generator muss dieselbe Lage vermeiden (Prüfung 15.11.2026, Leipziger 1 mit streetNoise = mäßig: B2
 * wählte mit halbem Gewicht den Grundriss mit 2 UMW-L1-Abweichungen, die die Standardeinstellung nicht hat). Ohne
 * ruhige Fassade bleibt die Abstufung (die Nachtseite meidet die lautere Fassade, UMW-L2).
 */
export function noiseStrength(cls: NoiseClass, quietSide: boolean): number {
  const s = NOISE_STRENGTH[cls];
  return quietSide && isNoisy(cls) ? Math.max(s, NOISE_STRENGTH.loud) : s;
}

/** Kosten in der Zonen-Suche: Stärke nach noiseStrength, bei ruhiger Fassade × QUIET_SIDE_FACTOR. */
export function noiseCost(type: RoomType, cls: NoiseClass | null, quietSide: boolean): number {
  if (!cls) return 0;
  const base = type === 'SCHLAFEN' ? NOISE_SLEEP_COST.SCHLAFEN : NOISE_SLEEP_COST.ZIMMER;
  return base * noiseStrength(cls, quietSide) * (quietSide ? QUIET_SIDE_FACTOR : 1);
}

/**
 * Lärmbelastete Fassade (mäßig, laut, sehr laut) für die Berichtsprüfungen UMW-L1/UMW-L3 – dieselbe Schwelle wie die
 * Tagseite nach UMW-L2 (context.ts: Stufe > ruhig). Prüfung 15.11.2026: vorher zählte „mäßig“ im Bericht nicht, obwohl
 * eine mäßige Fassade gegenüber einer ruhigen schon Tagseite wird.
 */
export function isNoisy(c: NoiseClass | null): boolean {
  return c !== null && NOISE_RANK[c] > NOISE_RANK.quiet;
}

/** UMW-L3: Faktor auf den Wert einer Freisitz-Fassade je Lärmstufe. */
export const FREISITZ_NOISE_FACTOR: Readonly<Record<NoiseClass, number>> = Object.freeze({ quiet: 1, moderate: 0.75, loud: 0.5, very_loud: 0.25 });

/** UMW-L5: K_Raumart für Aufenthaltsräume in Wohnungen (DIN 4109-1 Gl. 6), Mindestwert und Grenze der Tabelle. */
export const K_RAUMART_WOHNEN_DB = 30;
export const RW_GES_MIN_DB = 30;
export const RW_GES_LOCAL_ABOVE_DB = 50;

/** Erforderliches R′w,ges (dB) für Aufenthaltsräume in Wohnungen; `local` = über 50 dB / La > 80: örtlich festzulegen. */
export function requiredRwGes(la: number): { db: number; local: boolean } {
  const db = Math.max(RW_GES_MIN_DB, Math.ceil(la - K_RAUMART_WOHNEN_DB));
  return { db, local: db > RW_GES_LOCAL_ABOVE_DB || la > LPB_LA_DB.VI };
}

// ------------------------------------------------------------------------------------------------
// Wind
// ------------------------------------------------------------------------------------------------

/** UMW-W1: Fassaden innerhalb ±WIND_SECTOR_DEG der Herkunftsrichtung gelten als windexponiert. */
export const WIND_SECTOR_DEG = 45;
export const FREISITZ_WIND_FACTOR = 0.8;

/** Fassade mit Außennormale `azimuth` zeigt in den Wind aus `windFromDeg` (beide Grad im Uhrzeigersinn ab Nord). */
export function facesWind(azimuth: number, windFromDeg: number): boolean {
  const d = Math.abs(((azimuth - windFromDeg) % 360 + 540) % 360 - 180);
  return d <= WIND_SECTOR_DEG;
}
