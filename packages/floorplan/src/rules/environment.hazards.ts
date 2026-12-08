/**
 * Regelwerk Umweltfaktoren, Teil Standortgefahren (Dok. 49, Abschnitt 3.3/3.4, Paket U3): Hochwasser (UMW-H1–H3),
 * Starkregen (UMW-H4), Radon (UMW-R1) und Störfallbetriebe (UMW-S1).
 *
 * Eingang: GenInput.environment.hazards (SiteHazardsInput) – vom Server aus öffentlichen Karten am Baukörper ermittelt
 * (apps/api/src/lib/environment/hazards.ts), je Block aufgelöst (host/adapter.ts hazardsOf). Fehlt eine Angabe, gilt
 * „nicht bekannt“: keine Wirkung, kein Befund. Alle Werte sind orientierend und ersetzen kein Gutachten.
 *
 * Keine Regel ändert den Grundriss (Umweltwerte dürfen höchstens umsortieren; ein Wohnungsmix nur aus 1-Zimmer-Wohnungen
 * löste UMW-H3 ohnehin nicht – dort schläft man im einzigen Raum). UMW-H3 („keine Schlafräume im EG bei HQ100/HQextrem“)
 * meldet jeden Schlafplatz, der im EG liegt, als Warnung (Nutzung des EG prüfen): Schlafräume und der Wohn-/Schlafraum
 * einer Wohnung ohne eigenen Schlafraum (1 Zimmer). Ein Plan liegt im EG, wenn er eingeschossig ist, sein Fußboden unter
 * der halben Geschosshöhe liegt oder er als Regelgeschoss für alle Geschosse gilt (Host: kein eigener EG-Plan, kein
 * storeyFFL). Die übrigen Regeln sind Befunde (Bericht) und Massenbefunde (gen/massing/generate.ts). Die Massenbefunde
 * wirken nur, wo generateMassings die Gefahren erhält (heute Tests; API und App rufen das Massing noch nicht auf).
 */
import type { GenInput, Room, SiteHazardsInput, Unit } from '@/model';

export type HazardRuleId = 'UMW-H1' | 'UMW-H2' | 'UMW-H3' | 'UMW-H4' | 'UMW-R1' | 'UMW-S1';

export interface HazardRule {
  id: HazardRuleId;
  thema: 'Hochwasser' | 'Starkregen' | 'Radon' | 'Störfall';
  title_de: string;
  regel_de: string;
  begruendung_de: string;
  quellen: string[];
  /** Wo die Regel wirkt (Datei, Mechanismus) */
  wirkung_de: string;
}

/** Freibord über dem Bemessungswasserstand für den Fertigfußboden EG (m) */
export const FLOOD_FREEBOARD_M = 0.5;
/** Starkregen: ab dieser Wassertiefe am Baukörper Hinweis zu Lichtschächten/Kellerabgängen (m) */
export const HEAVY_RAIN_HINT_M = 0.3;
/** Starkregen: ab dieser Wassertiefe EG-Eingang an der höheren Seite (m) */
export const HEAVY_RAIN_ENTRANCE_M = 0.5;
/**
 * Radonpotenzial (BfS-Karte, dimensionslos), ab dem auch außerhalb eines Radonvorsorgegebiets ein Hinweis erscheint: Beginn der
 * oberen Klassen der BfS-Legende (40–45, 45–50, > 50). Orientierend; rechtlich maßgeblich sind nur die Vorsorgegebiete.
 */
export const RADON_POTENTIAL_HINT = 40;
/** KAS-18 Achtungsabstände ohne Detailkenntnisse: Klasse I 200 m … Klasse IV 1.500 m */
export const SEVESO_GUIDANCE_MIN_M = 200;
export const SEVESO_GUIDANCE_MAX_M = 1500;

export const HAZARD_RULES: readonly HazardRule[] = Object.freeze([
  {
    id: 'UMW-H1', thema: 'Hochwasser',
    title_de: 'Festgesetztes Überschwemmungsgebiet (HQ100)',
    regel_de: 'Liegt der Baukörper laut Landesdienst in einem festgesetzten oder vorläufig gesicherten Überschwemmungsgebiet, ist Bauen nur ausnahmsweise zulässig (§ 78 Abs. 5 WHG): Massenbefund rot, Warnung im Bericht. Eine Hochwassergefahrenfläche HQ100 ohne bekannte Festsetzung gehört zu UMW-H2.',
    begruendung_de: 'In festgesetzten Überschwemmungsgebieten ist die Errichtung baulicher Anlagen untersagt; Ausnahmen nur bei nachgewiesener Hochwasserverträglichkeit (Retentionsraum, Wasserstand, Abfluss).',
    quellen: ['WHG § 76, § 78 Abs. 4 und 5', 'SächsWG § 72', 'Hochwasserschutzfibel BMWSB (2022)'],
    wirkung_de: 'gen/massing/generate.ts (MASS-HOCHWASSER rot), Bericht rules/checks/environment.hazards.ts (je Block mit Festsetzung am Baukörper).',
  },
  {
    id: 'UMW-H2', thema: 'Hochwasser',
    title_de: 'Hochwassergefahrenfläche HQ100 / Risikogebiet HQextrem',
    regel_de: 'Liegt der Baukörper in einer Hochwassergefahrenfläche HQ100 ohne bekannte Festsetzung (BfG bzw. Landesdienst) oder im Risikogebiet außerhalb von Überschwemmungsgebieten (HQextrem, überschwemmungsgefährdetes Gebiet), ist hochwasserangepasst zu bauen (§ 78b WHG): Massenbefund gelb. Bericht: HQ100 mit offener Festsetzung = Warnung (bei der Wasserbehörde prüfen), sonst Hinweis.',
    begruendung_de: 'Seltene Hochwasser erreichen das Gebäude; Schäden lassen sich durch angepasste Bauweise (Höhenlage, Materialien, Technik oben) begrenzen.',
    quellen: ['WHG § 78b', 'SächsWG § 75', 'Hochwasserschutzfibel BMWSB (2022)'],
    wirkung_de: 'gen/massing/generate.ts (MASS-HOCHWASSER gelb), Bericht (Warnung bzw. Hinweis).',
  },
  {
    id: 'UMW-H3', thema: 'Hochwasser',
    title_de: 'Hochwasser: keine Schlafräume im EG, EG-Höhe, Untergeschoss',
    regel_de: 'Bei HQ100 oder HQextrem am Baukörper keine Schlafräume im Erdgeschoss, solange dessen Fertigfußboden nicht über Wasserspiegel + 0,5 m Freibord liegt; keine Aufenthaltsräume im Untergeschoss, keine Tiefgarage ohne Hochwasserschutz, Haustechnik/HAR nicht im UG. Ist eine Wassertiefe bekannt, nennt der Befund die nötige Höhe des Fertigfußbodens.',
    begruendung_de: 'Nachts überraschende Überflutung gefährdet Schlafende im EG; Untergeschosse laufen zuerst voll (Lebensgefahr, Totalschaden der Technik).',
    quellen: ['Hochwasserschutzfibel BMWSB (2022), Kap. 4–5', 'VDI 6004 Blatt 1', 'WHG § 78 Abs. 5 Nr. 1 d (hochwasserangepasste Ausführung)'],
    wirkung_de: 'Bericht (kein Eingriff in den Grundriss): Plan im EG (eingeschossig, Fußboden unter halber Geschosshöhe oder Regelgeschoss für alle Geschosse) = Warnung je Schlafplatz bzw. eine Sammelwarnung (Schlafräume und Wohn-/Schlafraum der 1-Zimmer-Wohnung, Nutzung des EG prüfen); reiner Obergeschoss-Plan = Hinweis für EG und UG. Engine: die Höhe des Fertigfußbodens EG nur als Kennzahl im Befund, und nur mit bekannter Wassertiefe (kein Dienst liefert sie bisher; Block.firstFloorHeight ist die Geschosshöhe des EG, ein Sockel ist im Baukörper nicht modelliert).',
  },
  {
    id: 'UMW-H4', thema: 'Starkregen',
    title_de: 'Starkregen: Lichtschächte, Kellerabgänge, Eingang',
    regel_de: 'Starkregengefahr (BKG-Hinweiskarte, Szenario extrem): ab 0,3 m Wassertiefe am Baukörper keine ebenerdigen Lichtschächte und Kellerabgänge an der betroffenen Seite; ab 0,5 m den EG-Eingang an der höheren Seite anordnen bzw. Schwellen und Rückstauschutz vorsehen.',
    begruendung_de: 'Oberflächenabfluss nach Starkregen dringt über tief liegende Öffnungen ein; Starkregen trifft auch Lagen fern von Gewässern.',
    quellen: ['BKG Starkregengefahrenhinweiskarte', 'DWA-M 119 (Risikomanagement Starkregen)'],
    wirkung_de: 'Bericht (Hinweis). Eine Kernlage nach Geländehöhe (Engine-Kosten) ist nicht umgesetzt: die Karte liefert Wassertiefen, keine Geländehöhe je Seite.',
  },
  {
    id: 'UMW-R1', thema: 'Radon',
    title_de: 'Radon: Schutz der Aufenthaltsräume',
    regel_de: 'Im Radonvorsorgegebiet: radondichte Bodenplatte/Abdichtung und keine Aufenthaltsräume im UG ohne Maßnahmen (§ 123 StrlSchG, § 154 StrlSchV). Außerhalb, aber mit erhöhtem Radonpotenzial (BfS ≥ 40): Hinweis. Kein Einfluss auf den Grundriss.',
    begruendung_de: 'Radon ist nach dem Rauchen die häufigste Ursache für Lungenkrebs; der Neubau muss den Zutritt aus dem Baugrund erschweren.',
    quellen: ['StrlSchG §§ 121–123', 'StrlSchV § 154', 'BfS Radonkarte (orientierend)'],
    wirkung_de: 'Bericht (Hinweis), Massenbefund MASS-RADON.',
  },
  {
    id: 'UMW-S1', thema: 'Störfall',
    title_de: 'Abstand zu Störfall-Betriebsbereichen',
    regel_de: 'Liegt ein Betriebsbereich nach Störfall-Verordnung näher als sein Achtungsabstand (KAS-18; ohne Kenntnis der Klasse: unter 200 m sicher innerhalb, bis 1.500 m möglich), ist eine Einzelfallprüfung nötig: Massenbefund rot bzw. gelb, Befund im Bericht; Freisitze bevorzugt an der abgewandten Seite.',
    begruendung_de: 'Schutzbedürftige Nutzungen (Wohnen) sollen angemessenen Abstand zu Störfallbetrieben halten (Art. 13 Seveso-III-Richtlinie, § 50 BImSchG).',
    quellen: ['12. BImSchV (Störfall-Verordnung)', 'KAS-18 Leitfaden (2. Aufl. 2010)', '§ 50 BImSchG'],
    wirkung_de: 'gen/massing/generate.ts (MASS-STOERFALL), Bericht. Die Freisitzseite ist nicht umgesetzt (Richtung zum Betriebsbereich fehlt in der Eingabe).',
  },
]);

/* -------------------------------------------------------------------------------------------------------------- */

/** Hochwasser am Baukörper (HQ100 oder HQextrem) */
export function floodAffected(h: SiteHazardsInput | undefined): boolean {
  return !!(h?.floodHQ100 || h?.floodHQextrem);
}

/** nötige Höhe des Fertigfußbodens EG über Gelände (m) aus der Wassertiefe, undefined ohne bekannte Tiefe */
export function requiredGroundFloorM(h: SiteHazardsInput | undefined): number | undefined {
  return typeof h?.floodDepthM === 'number' ? Math.round((h.floodDepthM + FLOOD_FREEBOARD_M) * 100) / 100 : undefined;
}

/** Höhe des Fertigfußbodens des geplanten Geschosses (mm), wie rules/checks/util storeyFFL ohne Grundriss */
function plannedFFL(input: GenInput): number {
  const b = input.building;
  return b.storeyFFL ?? b.topFloorFFL ?? Math.max(0, b.storeys - 1) * b.storeyHeight;
}

/** Plan eines Erdgeschosses: eingeschossig oder Fertigfußboden unter der halben Geschosshöhe (Hochparterre zählt mit) */
export function isGroundStorey(input: GenInput): boolean {
  return input.building.storeys <= 1 || plannedFFL(input) < input.building.storeyHeight / 2;
}

/**
 * Gilt der Plan (auch) für das EG? Erdgeschoss-Plan (isGroundStorey) oder Regelgeschoss ohne eigenes storeyFFL – der Host
 * übernimmt diesen einen Plan für alle Geschosse, einen eigenen EG-Plan gibt es nicht.
 */
export function planServesGround(input: GenInput): boolean {
  return isGroundStorey(input) || input.building.storeyFFL === undefined;
}

/**
 * UMW-H3: Schlafplätze dieses Plans lägen im EG am Hochwasser (Plan gilt für das EG, Hochwasser am Baukörper, Fußboden
 * nicht nachweislich über Wassertiefe + Freibord – ohne bekannte Wassertiefe nie nachgewiesen).
 */
export function groundSleepingConcern(input: GenInput): boolean {
  const h = input.environment?.hazards;
  if (!floodAffected(h) || !planServesGround(input)) return false;
  const req = requiredGroundFloorM(h);
  // ein Regelgeschoss für alle Geschosse hat im EG den Fußboden auf Geländehöhe (kein Sockel modelliert)
  const egFFL = isGroundStorey(input) ? plannedFFL(input) : 0;
  return req === undefined || egFFL < req * 1000;
}

const SLEEPING_TYPES: ReadonlySet<Room['type']> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const LIVING_TYPES: ReadonlySet<Room['type']> = new Set(['WOHNEN', 'WOHNKUECHE']);

/**
 * Schlafplätze einer Wohnung (UMW-H3): ihre Schlafräume; ohne eigenen Schlafraum (1-Zimmer-Wohnung) der Wohnraum, in dem
 * dann geschlafen wird.
 */
export function sleepingPlaces(u: Pick<Unit, 'rooms'>): Room[] {
  const sleep = u.rooms.filter((r) => SLEEPING_TYPES.has(r.type));
  if (sleep.length) return sleep;
  const living = u.rooms.filter((r) => LIVING_TYPES.has(r.type)).sort((a, b) => b.areaNet - a.areaNet || a.id.localeCompare(b.id));
  return living.slice(0, 1);
}

/* -------------------------------------------------------------------------------------------------------------- */
/* Massenbefunde (gen/massing/generate.ts)                                                                         */
/* -------------------------------------------------------------------------------------------------------------- */

export interface HazardMassFinding {
  ruleId: 'MASS-HOCHWASSER' | 'MASS-STARKREGEN' | 'MASS-RADON' | 'MASS-STOERFALL';
  ampel: 'rot' | 'gelb' | 'grau';
  message_de: string;
}

const ORIENT = ' (orientierend, ersetzt kein Gutachten)';
const m1 = (v: number) => v.toFixed(2).replace('.', ',');

function floorHint(h: SiteHazardsInput): string {
  const req = requiredGroundFloorM(h);
  return req !== undefined
    ? `Fertigfußboden EG mind. ${m1(req)} m über Gelände (Wassertiefe ${m1(h.floodDepthM!)} m + ${m1(FLOOD_FREEBOARD_M)} m Freibord)`
    : `Fertigfußboden EG über Bemessungswasserstand + ${m1(FLOOD_FREEBOARD_M)} m Freibord (Wasserstand bei der Wasserbehörde erfragen)`;
}

/**
 * Massenbefunde der Standortgefahren (UMW-H1, H2, H4, R1, S1). `floodZone` ist die bisherige Angabe des Planungsrechts
 * (law.floodZone, ohne Kartenabfrage): ohne Gefahrendaten bleibt deren gelber Befund wie bisher.
 */
export function hazardMassFindings(floodZone: boolean | undefined, h: SiteHazardsInput | undefined): HazardMassFinding[] {
  const out: HazardMassFinding[] = [];
  if (h?.floodHQ100 && h.floodDesignated) {
    out.push({
      ruleId: 'MASS-HOCHWASSER', ampel: 'rot',
      message_de: `Festgesetztes Überschwemmungsgebiet (HQ100) am Baukörper: Bauen nur ausnahmsweise (§ 78 Abs. 5 WHG). ${floorHint(h)}; keine Aufenthaltsräume im UG, keine Tiefgarage ohne Hochwasserschutz, keine Schlafräume im EG${ORIENT}.`,
    });
  } else if (h?.floodHQ100) {
    out.push({
      ruleId: 'MASS-HOCHWASSER', ampel: 'gelb',
      message_de: `Hochwassergefahrenfläche HQ100 am Baukörper${h.floodDesignated === false ? ' (laut Landesdienst nicht festgesetzt)' : ''}: Festsetzung als Überschwemmungsgebiet bei der Wasserbehörde ${h.floodDesignated === false ? 'bestätigen' : 'prüfen'}, hochwasserangepasst bauen (§ 78b WHG). ${floorHint(h)}; keine Aufenthaltsräume im UG, keine Schlafräume im EG${ORIENT}.`,
    });
  } else if (h?.floodHQextrem) {
    out.push({ ruleId: 'MASS-HOCHWASSER', ampel: 'gelb', message_de: `Risikogebiet HQextrem am Baukörper: hochwasserangepasst bauen (§ 78b WHG). ${floorHint(h)}; Technik nicht im UG, keine Schlafräume im EG${ORIENT}.` });
  } else if (floodZone) {
    out.push({ ruleId: 'MASS-HOCHWASSER', ampel: 'gelb', message_de: 'Überschwemmungsgefährdetes Gebiet: EG-Höhe und Tiefgarage prüfen.' });
  }
  if (typeof h?.heavyRainDepthM === 'number' && h.heavyRainDepthM >= HEAVY_RAIN_HINT_M) {
    out.push({
      ruleId: 'MASS-STARKREGEN', ampel: 'gelb',
      message_de: `Starkregen (Szenario extrem): bis ${m1(h.heavyRainDepthM)} m Wassertiefe am Baukörper – keine ebenerdigen Lichtschächte/Kellerabgänge${h.heavyRainDepthM >= HEAVY_RAIN_ENTRANCE_M ? ', EG-Eingang an der höheren Seite, Schwellen und Rückstauschutz' : ''}${ORIENT}.`,
    });
  }
  if (h?.radon?.precautionArea) {
    out.push({ ruleId: 'MASS-RADON', ampel: 'gelb', message_de: `Radonvorsorgegebiet: radondichte Bodenplatte/Abdichtung, keine Aufenthaltsräume im UG ohne Maßnahmen (§ 123 StrlSchG, § 154 StrlSchV)${ORIENT}.` });
  } else if (typeof h?.radon?.potential === 'number' && h.radon.potential >= RADON_POTENTIAL_HINT) {
    out.push({ ruleId: 'MASS-RADON', ampel: 'grau', message_de: `Erhöhtes Radonpotenzial (BfS ${String(h.radon.potential).replace('.', ',')}), kein Radonvorsorgegebiet: Abdichtung nach § 123 StrlSchG sorgfältig planen${ORIENT}.` });
  }
  const sv = h?.seveso;
  if (sv) {
    const g = sv.guidanceDistanceM;
    const inside = g !== undefined ? sv.distanceM < g : sv.distanceM < SEVESO_GUIDANCE_MIN_M;
    const maybe = g === undefined && sv.distanceM < SEVESO_GUIDANCE_MAX_M;
    if (inside) out.push({ ruleId: 'MASS-STOERFALL', ampel: 'rot', message_de: `Störfall-Betriebsbereich in ${Math.round(sv.distanceM)} m – innerhalb des Achtungsabstands${g !== undefined ? ` (${Math.round(g)} m)` : ''}: Einzelfallprüfung (KAS-18, § 50 BImSchG)${ORIENT}.` });
    else if (maybe) out.push({ ruleId: 'MASS-STOERFALL', ampel: 'gelb', message_de: `Störfall-Betriebsbereich in ${Math.round(sv.distanceM)} m – möglicherweise innerhalb des Achtungsabstands (KAS-18 bis 1.500 m je nach Klasse): Einzelfallprüfung${ORIENT}.` });
  }
  return out;
}
