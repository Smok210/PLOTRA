/**
 * Rule catalogue metadata (module-contracts §5) – plain data without check functions, so that the L3 files
 * (profile: gap → usedByRules, override validation) can use it. registry.ts attaches the checks.
 */
import type { ParamKey, RuleId, RuleMeta } from '@/model';

type M = Omit<RuleMeta, 'allowsBaseFallback'> & { allowsBaseFallback?: boolean };

/** Hochhausregel (Dok. 78): Kennung, Titel, Fundstelle, Stufe der Durchsetzung, Wege, für die sie gilt. */
export interface HochhausRuleDef {
  id: RuleId;
  title_de: string;
  ref: string;
  scope: RuleMeta['scope'];
  severity: RuleMeta['defaultSeverity'];
  tier: RuleMeta['generationTier'];
  routes: readonly ('A' | 'B' | 'C' | 'D')[];
  /** Paket in Dok. 78 § 11.2, ab dem die Regel am Grundriss prüfbar ist */
  paket: string;
}

const ALL = ['A', 'B', 'C', 'D'] as const;
const hh = (id: string, title_de: string, ref: string, tier: RuleMeta['generationTier'], routes: readonly ('A' | 'B' | 'C' | 'D')[], paket: string, scope: RuleMeta['scope'] = 'floor', severity: RuleMeta['defaultSeverity'] = 'hard'): HochhausRuleDef =>
  ({ id, title_de, ref, scope, severity, tier, routes, paket });

/** Dok. 78 § 5 (harte Regeln) und § 6.1 (Warnungen). K = construction, A = contract, M = posthoc. */
export const HOCHHAUS_RULES: readonly HochhausRuleDef[] = Object.freeze([
  // § 5.1 Einstufung und Weg
  hh('HH-STUFE', 'Hochhaus: Höhenstufe', 'Nr. 4.2.1–4.2.3; Hochhausbegriff der Landesbauordnung', 'contract', ALL, 'G1', 'building'),
  hh('HH-WEG-ZULAESSIG', 'Hochhaus: Brandschutzweg zulässig', 'Nr. 4.2.1–4.2.3, 8.1', 'contract', ALL, 'G1', 'building'),
  hh('HH-2RW-BAULICH', 'Hochhaus: zwei bauliche Rettungswege oder Sicherheitstreppenraum', 'Nr. 4.1.1, 4.2.1', 'contract', ALL, 'G2'),
  hh('HH-STR-ZAHL', 'Hochhaus über 60 m: mindestens zwei Sicherheitstreppenräume', 'Nr. 4.2.2', 'contract', ['D'], 'später'),
  hh('HH-TR-30', 'Zwei gewöhnliche Treppenräume nur bis 30 m', 'Nr. 4.2.3 Satz 2', 'contract', ['C'], 'G1', 'building'),
  // § 5.2 Treppenraum und Vorraum
  hh('HH-STR-LAGE', 'Ohne Sprinkler: Sicherheitstreppenraum außen am offenen Gang', 'Nr. 4.2.1 Satz 2', 'contract', ['A'], 'G4'),
  hh('HH-TR-FENSTER', 'Treppenraum ohne Fenster: Sicherheitstreppenraum oder Treppenpaar mit Vorraum', 'Nr. 4.2.3, 4.2.9', 'contract', ['B', 'C'], 'G2'),
  hh('HH-OFFENER-GANG-BREITE', 'Offener Gang vor dem Treppenraum höchstens 2,0 m', 'Nr. 4.2.7', 'construction', ['A'], 'G4'),
  hh('HH-OFFENER-GANG-LAGE', 'Offener Gang im freien Luftstrom', 'Nr. 4.2.7 Nr. 1, 2', 'contract', ['A'], 'G4'),
  hh('HH-TUERABSTAND-GANG', 'Türabstand Treppenraum – Flur am offenen Gang', 'Nr. 4.2.7', 'construction', ['A'], 'G4'),
  hh('HH-STR-OEFFNUNG', 'Öffnungen des Sicherheitstreppenraums', 'Nr. 4.2.7, 4.2.8', 'construction', ['A', 'B', 'D'], 'G2'),
  hh('HH-VORRAUM', 'Vorraum vor dem innenliegenden Sicherheitstreppenraum', 'Nr. 4.2.8', 'construction', ['B', 'D'], 'G2'),
  hh('HH-VORRAUM-OEFFNUNG', 'Öffnungen des Vorraums; mit Sprinkler bis zu zwei Wohnungen', 'Nr. 4.2.8, 8.4', 'contract', ['B'], 'G2'),
  hh('HH-TUERABSTAND', 'Türabstand im Vorraum 3,0 m', 'Nr. 4.2.8, 4.2.9', 'construction', ['B', 'C', 'D'], 'G2'),
  hh('HH-VORRAUM-GEMEINSAM', 'Gemeinsamer Vorraum Treppe und Feuerwehraufzug', 'Nr. 8.3', 'construction', ['A', 'B'], 'G2'),
  hh('HH-TR-AUSGANG', 'Ausgang des Treppenraums ins Freie', 'Nr. 4.2.5', 'posthoc', ALL, 'G6', 'building'),
  hh('HH-KELLER-TREPPE', 'Kellertreppe getrennt von der Treppe der Obergeschosse', 'Nr. 4.2.4', 'posthoc', ALL, 'G6', 'building'),
  // § 5.3 Flur und Wege
  hh('HH-FLUR-PFLICHT', 'Wohnungstür an notwendigem Flur, offenem Gang oder Vorraum', 'Nr. 4.3.1, 3.3.1, 8.4', 'contract', ALL, 'G3'),
  hh('HH-FLUR-STICH', 'Stichflur höchstens 15 m', 'Nr. 4.3.3', 'contract', ALL, 'G3'),
  hh('HH-FLUR-ZIEL', 'Stichflur führt zu Vorraum, Flur mit zwei Richtungen oder offenem Gang', 'Nr. 4.3.3 Satz 2', 'contract', ALL, 'G3'),
  hh('HH-RW-35', 'Rettungsweg bis Treppenraum oder Vorraum höchstens 35 m', 'Nr. 4.3.2', 'posthoc', ALL, 'G3', 'unit'),
  hh('HH-RW-BREITE', 'Lichte Breite von Flur, Gang, Treppe mindestens 1,20 m', 'Nr. 4.1.2', 'construction', ALL, 'G3'),
  hh('HH-TUER-WOHNUNG', 'Wohnungstür mindestens 0,90 m licht', 'Nr. 4.1.2', 'construction', ALL, 'G3', 'unit'),
  hh('HH-RW-UNABHAENGIG', 'Zwei Treppenräume in entgegengesetzter Richtung erreichbar', 'Nr. 4.1.1', 'contract', ['C'], 'G5'),
  // § 5.4 Aufzüge
  hh('HH-FWA', 'Feuerwehraufzug mit eigenem Schacht', 'Nr. 6.1.1.1, 6.1.1.3', 'construction', ALL, 'G2'),
  hh('HH-FWA-KABINE', 'Feuerwehraufzug: Fahrkorb für Krankentrage', 'Nr. 6.1.1.6', 'construction', ALL, 'G2'),
  hh('HH-FWA-50', 'Feuerwehraufzug höchstens 50 m entfernt', 'Nr. 6.1.1.2', 'contract', ALL, 'G3'),
  hh('HH-FWA-VORRAUM', 'Vorraum des Feuerwehraufzugs mindestens 6 m²', 'Nr. 6.1.1.4, 6.1.3.1', 'construction', ALL, 'G2'),
  hh('HH-FWA-NAEHE', 'Feuerwehraufzug nah am notwendigen Treppenraum', 'Nr. 6.1.1.4 (Maß eigene Annahme)', 'contract', ALL, 'G2', 'floor', 'warning'),
  hh('HH-AUFZUG-2', 'Mindestens zwei Aufzüge je Geschoss', 'Nr. 7.1.1', 'construction', ALL, 'G2'),
  hh('HH-AUFZUG-VORRAUM', 'Vorraum vor jeder Fahrschachttür', 'Nr. 7.1.2', 'construction', ALL, 'G2'),
  hh('HH-AUFZUG-TR', 'Kein Aufzug im Treppenraum', 'Landesbauordnung (Aufzüge)', 'construction', ALL, 'G2'),
  // § 5.5 Brandzellen, Schächte, Fassade
  hh('HH-ZELLE-NE', 'Wohnung höchstens 200 m² Brutto-Grundfläche', 'Nr. 8.1 Nr. 2', 'contract', ['A', 'C'], 'G1', 'unit'),
  hh('HH-ZELLE-BRUESTUNG', 'Je Geschoss 1 m Brüstung oder Kragplatte', 'Nr. 8.1 Nr. 3', 'posthoc', ['A', 'C'], 'Fassade', 'building'),
  hh('HH-SCHACHT-ELEKTRO', 'Elektroleitungen im eigenen Schacht', 'Nr. 7.2.1', 'posthoc', ALL, 'G2'),
  hh('HH-SCHACHT-SPRINKLER', 'Zwei Sprinkler-Steigleitungen in getrennten Schächten', 'Nr. 6.3.1.2', 'posthoc', ['B', 'D'], 'G2'),
  hh('HH-HYDRANT', 'Nasse Steigleitung mit Wandhydrant', 'Nr. 6.3.2.1', 'construction', ALL, 'G2'),
  // § 6.1 Warnungen
  hh('HH-W-RESERVE', 'Hochhaus knapp über einer Stufengrenze', 'Nr. 4.2.1–4.2.3', 'posthoc', ALL, 'G1', 'building', 'warning'),
  hh('HH-W-STICH-RESERVE', 'Stichflur nah an 15 m', 'eigene Annahme', 'posthoc', ALL, 'G3', 'floor', 'warning'),
  hh('HH-W-RW-RESERVE', 'Rettungsweg nah an 35 m', 'eigene Annahme', 'posthoc', ALL, 'G3', 'unit', 'warning'),
  hh('HH-W-RAUCHABSCHNITT', 'Notwendiger Flur über 30 m: Rauchschutztür', 'Landesbauordnung (notwendige Flure, Soll-Vorschrift)', 'posthoc', ALL, 'G3', 'floor', 'warning'),
  hh('HH-W-KERNANTEIL', 'Hoher Anteil von Kern und Flur', 'eigene Annahme', 'posthoc', ALL, 'G2', 'floor', 'warning'),
  hh('HH-W-WE-JE-KERN', 'Wenige Wohnungen je Hochhauskern', 'eigene Annahme', 'posthoc', ALL, 'G2', 'floor', 'warning'),
  hh('HH-W-AUFZUG-ZAHL', 'Zwei Aufzüge können knapp sein', 'eigene Annahme', 'posthoc', ALL, 'G1', 'building', 'warning'),
  hh('HH-W-GANG-WIND', 'Offener Gang in großer Höhe', 'eigene Annahme', 'posthoc', ['A'], 'G1', 'building', 'warning'),
  hh('HH-W-C-NORD', 'Weg C: einseitige Wohnungen zwischen den Treppenräumen nach Norden', 'D-04; Dok. 81 §16', 'posthoc', ['C'], 'G5', 'floor', 'warning'),
  hh('HH-W-SCHERE', 'Weg C: Scherentreppenhaus als zwei unabhängige Rettungswege', 'Nr. 4.1.1, 4.2.3; Dok. 81 §22', 'posthoc', ['C'], 'G5', 'floor', 'warning'),
  hh('HH-W-TURM-ABSTAND', 'Treppenturm vor der Fassade: Abstandsflächen', 'Bauordnung', 'posthoc', ['A'], 'G4', 'building', 'warning'),
  hh('HH-W-GESTAFFELT', 'Niedriger Abschnitt hängt am Hochhaus', 'Hochhausbegriff der Landesbauordnung', 'posthoc', ALL, 'Server', 'building', 'warning'),
  hh('HH-W-TECHNIK-FLAECHE', 'Technikflächen im Sockel', 'Nr. 6.4.4, 6.6.1', 'posthoc', ALL, 'G6', 'building', 'warning'),
  hh('HH-W-BRANDSCHUTZBEAUFTRAGTER', 'Betriebspflichten (Brandschutzbeauftragter)', 'Nr. 9.3.2', 'posthoc', ALL, 'G1', 'building', 'info'),
  hh('HH-W-ABWEICHUNG-LAND', 'Land ohne ausgewertete Hochhausrichtlinie', 'Dok. 77 § 1.1', 'posthoc', ALL, 'G1', 'building', 'warning'),
]);


const law = (id: RuleId, title_de: string, scope: RuleMeta['scope'], defaultSeverity: RuleMeta['defaultSeverity'], paramKeys: ParamKey[], generationTier: RuleMeta['generationTier'], refs: string[] = []): M =>
  ({ id, title_de, scope, category: 'law', basis: 'statute', defaultSeverity, paramKeys, refs, generationTier });
const fund = (id: RuleId, title_de: string, scope: RuleMeta['scope'], paramKeys: ParamKey[], generationTier: RuleMeta['generationTier'], refs: string[] = []): M =>
  ({ id, title_de, scope, category: 'funding', basis: 'funding', defaultSeverity: 'warning', paramKeys, refs, generationTier, allowsBaseFallback: true });
const des = (id: RuleId, title_de: string, scope: RuleMeta['scope'], basis: 'designFact' | 'designInference', defaultSeverity: RuleMeta['defaultSeverity'], paramKeys: ParamKey[], generationTier: RuleMeta['generationTier'], refs: string[] = [id]): M =>
  ({ id, title_de, scope, category: 'design', basis, defaultSeverity, paramKeys, refs, generationTier, allowsBaseFallback: true });

/** DIN 18040-2-Regeln: Normwerte und ihre Einführung im Land (Landes-VV TB) */
const BF_KEYS: ParamKey[] = ['law.din18040', 'law.din18040.adoption'];

const DEFS: M[] = [
  // ---------- Bauordnung (law/statute) ----------
  law('LBO-FENSTER', 'Fensterfläche der Aufenthaltsräume', 'room', 'hard', ['law.window.ratio'], 'repair', ['B-01', 'C-H6']),
  law('LBO-AUFENTHALT-FASSADE', 'Aufenthaltsraum an der Fassade', 'room', 'hard', ['law.window.ratio'], 'construction', ['C-H6']),
  law('LBO-KUECHE', 'Küche oder Kochnische je Wohnung', 'unit', 'hard', ['law.kitchenRequired'], 'contract', ['C-H9']),
  law('LBO-BAD-WC', 'Bad und Toilette je Wohnung', 'unit', 'hard', ['law.bathRequired'], 'contract', ['C-H9']),
  law('LBO-FENSTERLOSE-KUECHE', 'Fensterlose Küche', 'room', 'warning', ['law.windowlessKitchen'], 'posthoc', ['LBO-03']),
  law('LBO-ABSTELL', 'Abstellraum je Wohnung', 'unit', 'info', ['law.storage'], 'posthoc', ['B-09']),
  law('LBO-LICHTE-HOEHE', 'Lichte Raumhöhe', 'building', 'hard', ['law.clearHeight'], 'posthoc'),
  law('LBO-BRANDWAND-ECKE', 'Brandwand an der Innenecke', 'building', 'hard', ['law.brandwand'], 'posthoc', ['RFC-018']),
  law('LBO-RETTUNGSWEG-35', 'Rettungsweglänge', 'unit', 'hard', ['law.escape.maxDistance'], 'posthoc', ['A-15']),
  law('LBO-2RW', 'Zweiter Rettungsweg / Rettungsfenster', 'unit', 'hard', ['law.escape.routes', 'law.rescueWindow'], 'posthoc', ['A-15']),
  // review round 2: warnings that research asks for (were only message suffixes of pass findings)
  law('LBO-ANLEITERN', 'Anleitern über 8 m: Hubrettungsfahrzeug', 'building', 'warning', ['law.escape.routes'], 'posthoc', ['A-15']),
  law('LBO-HOCHHAUS-RESERVE', 'Höhenreserve zur Hochhausgrenze', 'building', 'warning', ['law.hochhausAbove'], 'posthoc', ['A-17']),
  law('LBO-LICHTE-HOEHE-KOMFORT', 'Lichte Raumhöhe: eigene Warnschwelle', 'building', 'warning', ['law.clearHeight'], 'posthoc'),
  law('LBO-TREPPENRAUM-INNEN', 'Innenliegender Treppenraum', 'floor', 'warning', ['law.stairwell.lighting'], 'construction', ['A-16']),
  // split (review round 1, RFC 008): the verified width stays HART, the unverified DIN 18065 geometry is a WARNUNG
  law('LBO-TREPPE-LAUF', 'Treppenlauf: nutzbare Laufbreite', 'floor', 'hard', ['law.stair.minFlightWidth'], 'construction', ['A-16']),
  law('LBO-TREPPE-STEIGUNG', 'Treppenlauf: Steigungsverhältnis (DIN 18065)', 'floor', 'warning', ['law.stair.geometry'], 'construction', ['A-16']),
  law('LBO-TREPPENRAUM-LICHT', 'Treppenraum: Belichtung und Rauchableitung', 'floor', 'hard', ['law.stairwell.lighting', 'law.stairwell.topSmokeVentAlwaysIf'], 'construction', ['A-16']),
  law('LBO-PODEST-VOR-TUER', 'Podest vor der Wohnungstür', 'unit', 'hard', ['law.landingBeforeDoor'], 'construction'),
  law('LBO-AUFZUG', 'Aufzug mit Krankentragenmaß', 'building', 'hard', ['law.elevator.requiredAbove', 'law.elevator.requiredAboveStoreys', 'law.elevator.car'], 'construction', ['A-17']),
  law('LBO-WOHNUNGSTUER', 'Wohnungseingangstür bei Aufzugspflicht', 'unit', 'hard', ['law.unitEntryDoor.withElevator', 'law.elevator.requiredAbove'], 'construction'),
  law('LBO-NOTW-FLUR', 'Notwendiger Flur: Stichlänge und Rauchabschnitt', 'floor', 'hard', ['law.corridor'], 'posthoc'),
  law('LBO-LAUBENGANG-STICH', 'Offener Gang zum Sicherheitstreppenraum: Stichlänge 15 m', 'floor', 'hard', ['law.openWalkwayDeadEnd15m', 'law.corridor'], 'posthoc'),
  law('LBO-LAUBENGANG-BRUESTUNG', 'Fenster zum offenen Gang: Brüstungshöhe', 'room', 'hard', ['law.laubengang'], 'construction', ['C-H7']),
  // law.din18040 (DIN 18040-2, unverified) is not read by the count check and would demote it (RFC 008)
  law('LBO-BARRIEREFREI', 'Barrierefreie Wohnungen', 'building', 'hard', ['law.barrierFree', 'law.elevator.requiredAbove'], 'posthoc'),
  law('LBO-HOCHHAUS', 'Hochhausgrenze', 'building', 'hard', ['law.hochhausAbove'], 'posthoc', ['A-17']),
  law('LBO-GK', 'Gebäudeklasse', 'building', 'info', ['law.gk'], 'posthoc', ['A-17']),
  law('LBO-TRENNWAND', 'Feuerwiderstand der Wohnungstrennwände', 'floor', 'info', ['law.trennwaende', 'law.gk'], 'posthoc'),
  law('LBO-RAUCHMELDER', 'Rauchwarnmelder', 'unit', 'info', ['law.smokeDetectors'], 'posthoc'),
  // ---------- Barrierefreiheit DIN 18040-2 (checks/din18040.ts): Geometrie der BF/R-Wohnungen und ihrer Erschließung ----------
  law('BF-WOHNUNGSTUER', 'DIN 18040-2: Wohnungseingangstür', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.3.1.1']),
  law('BF-TUEREN', 'DIN 18040-2: Türen in der Wohnung', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.3.1.2']),
  law('BF-SANITAER-TUER', 'DIN 18040-2: Tür des Sanitärraums schlägt nicht nach innen', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.5.1']),
  law('BF-FLUR', 'DIN 18040-2: Flur in der Wohnung', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.2', 'EV-PASSAGE']),
  law('BF-BEWEGUNG', 'DIN 18040-2: Bewegungsflächen in Räumen und Bad', 'room', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.4', 'DIN 18040-2 5.5.2']),
  law('BF-FREISITZ', 'DIN 18040-2: Freisitz', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 5.6']),
  law('BF-STUFENLOS', 'DIN 18040-2: Wohnungen stufenlos erreichbar', 'building', 'warning', BF_KEYS, 'posthoc', ['DIN 18040-2 4.3.1', 'LBO-BARRIEREFREI']),
  law('BF-AUFZUG', 'DIN 18040-2: Fläche vor dem Aufzug', 'floor', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 4.3.5']),
  law('BF-ERSCHLIESSUNG', 'DIN 18040-2: Flure und Gänge des Gebäudes', 'floor', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 4.3.2']),
  law('BF-R', 'DIN 18040-2: R-Werte der rollstuhlgerechten Wohnungen (wo „R“ eingeführt ist)', 'unit', 'hard', BF_KEYS, 'posthoc', ['DIN 18040-2 R']),
  law('BF-EMPFEHLUNG', 'DIN 18040-2: R-Werte und im Land nicht eingeführte Abschnitte', 'unit', 'warning', BF_KEYS, 'posthoc', ['DIN 18040-2']),
  law('BF-NACHWEIS', 'DIN 18040-2: am Grundriss nicht prüfbare Anforderungen', 'building', 'info', BF_KEYS, 'posthoc', ['DIN 18040-2']),
  // ---------- Hochhaus (Dok. 78 § 5, § 6.1; SächsHHBauR 2019 / HHR BY 2015 / MHHR 2008) ----------
  ...HOCHHAUS_RULES.map((r) => law(r.id, r.title_de, r.scope, r.severity, ['law.hochhaus', 'law.hochhausAbove'], r.tier, [r.ref])),
  // ---------- Förderung ----------
  fund('FOE-FLAECHE', 'Förderfähige Wohnfläche', 'unit', ['funding.caps', 'funding.bandTolerance'], 'construction'),
  fund('FOE-RAUM-MIN', 'Mindestgröße der Individualräume (Förderung)', 'room', ['funding.roomMin'], 'posthoc'),
  fund('FOE-2WC', 'Separates WC (Förderung)', 'unit', ['funding.secondWcFromRooms'], 'contract'),
  fund('FOE-GEBIET', 'Gebietskulisse der Förderung', 'building', ['funding.caps'], 'posthoc'),
  fund('FOE-BF-ALLE', 'Barrierefreiheit aller Wohnungen (Förderung)', 'building', ['funding.caps'], 'posthoc'),
  // ---------- Entwurfsregeln: harte Graphregeln (Regelwerk C2) ----------
  des('C-H1', 'Erschließung über Diele', 'graph', 'designInference', 'hard', ['design.rooms'], 'contract'),
  des('C-H2', 'Keine verbotenen Zugangsbeziehungen', 'graph', 'designInference', 'hard', ['design.rooms'], 'contract'),
  // RFC 011 (D2): a door to the Freisitz never counts; option avoidPassThrough off ⇒ individual-room part info only,
  // unless the funding profile requires it (funding.noWalkThrough = 'muss', BY WFB 2023 Nr. 7.1)
  des('C-H3', 'Keine Durchgangszimmer', 'graph', 'designFact', 'hard', ['design.rooms', 'funding.noWalkThrough'], 'contract'),
  des('C-H4', 'Sanitärraum von der Diele erreichbar', 'graph', 'designInference', 'hard', ['design.rooms'], 'contract'),
  des('C-H5', 'Küche–Essen–Wohnen benachbart', 'graph', 'designInference', 'hard', ['design.rooms'], 'contract'),
  des('C-H6', 'Aufenthaltsraum belichtet (→ LBO-FENSTER)', 'room', 'designFact', 'hard', ['law.window.ratio'], 'construction'),
  des('C-H7', 'Laubengang: kein Schlafraumfenster zur Galerie', 'room', 'designFact', 'hard', ['design.typologies'], 'construction'),
  des('C-H8', 'Nassräume am Schacht', 'room', 'designInference', 'warning', ['design.shaftMaxDist'], 'repair'),
  des('EV-17', 'Nassraum direkt am eigenen Schacht', 'unit', 'designInference', 'warning', ['design.shaftMaxDist'], 'repair', ['EV-17', 'C-H8']),
  // RFC 011 (D1): without the storage room (→ EV-STORAGE)
  des('C-H9', 'Raumprogramm der Wohnung', 'unit', 'designFact', 'hard', ['design.rooms', 'design.separateWcFromRooms'], 'contract'),
  // ---------- Entwurfsregeln: Maße, Typologie, Möblierbarkeit ----------
  des('B2-MINAREA', 'Mindestfläche je Raum', 'room', 'designInference', 'hard', ['design.rooms'], 'construction', ['B-02']),
  des('B2-MINWIDTH', 'Mindestbreite je Raum', 'room', 'designInference', 'hard', ['design.rooms'], 'construction', ['B-02']),
  // review round 2: upper bounds (warnings with score penalty, score.ts DESIGN_PENALTY)
  // AP-4: warning above maxAspect (+10 %), HARD above maxAspectHard (outcomes below the hard limit are capped at warning)
  des('B2-ASPECT', 'Seitenverhältnis je Raum', 'room', 'designInference', 'hard', ['design.rooms'], 'construction', ['B-02']),
  des('B2-MAXAREA', 'Plausible Höchstfläche je Raum', 'room', 'designInference', 'warning', ['design.rooms'], 'construction', ['B-02']),
  des('B2-MAXAREA-HART', 'Höchstfläche je Raum (Aufenthaltsräume Spanne + 15 %, Nebenräume + 50 %)', 'room', 'designFact', 'hard', ['design.rooms'], 'construction', ['B-02']),
  des('EV-04', 'Bewegungsfläche vor Türen an Diele/Flur', 'unit', 'designInference', 'warning', ['design.rooms'], 'construction', ['EV-04']),
  // RFC 014 (U3a/b): clear passage along the circulation (Entwurfsminimum, hard) and the Stichflur rule (Büro, hard)
  des('EV-PASSAGE', 'Lichte Durchgangsbreite entlang der Erschließung', 'unit', 'designInference', 'hard', ['design.rooms'], 'construction', ['EV-PASSAGE', 'EV-04']),
  des('EV-FLUR-STICH', 'Flur endet an der letzten Tür', 'unit', 'designInference', 'hard', ['design.rooms'], 'construction', ['EV-FLUR-STICH', 'EV-03']),
  // Nutzer 14.11.2026: Türflügel schlagen nicht ineinander (Wohnungstür/Bad/Abstell in einer kleinen Diele)
  des('EV-TUER-AUFSCHLAG', 'Türflügel schlagen nicht ineinander', 'unit', 'designInference', 'hard', ['design.rooms'], 'construction', ['EV-TUER-AUFSCHLAG']),
  // RFC 017 (B-10): Freisitz depth ≥ 1,40 m and area ≥ 5 m² (balcony and loggia); a balcony under the option „Loggia“ is reported
  des('EV-FREISITZ', 'Freisitz: Tiefe und Fläche', 'unit', 'designFact', 'warning', ['design.freisitz'], 'posthoc', ['B-10']),
  des('A-01', 'Raumtiefe und Tageslicht', 'room', 'designInference', 'warning', ['design.daylightDepthFactor', 'law.clearHeight'], 'construction'),
  des('D-04', 'Einseitig orientierte Wohnung höchstens 2 Zimmer', 'unit', 'designInference', 'hard', ['design.typologies'], 'construction', ['A-05', 'D-04']),
  des('A-14', 'Typologie aus der Gebäudetiefe', 'building', 'designInference', 'info', ['design.typologies'], 'construction'),
  des('B-05', 'Wohnraum: Stellfläche Wohnmodul', 'room', 'designInference', 'warning', ['design.wbsModule14'], 'construction'),
  des('B-06', 'Schlafraum: Bettstellung', 'room', 'designInference', 'warning', ['design.bed', 'design.furnitureClearance'], 'construction'),
  des('B-07', 'Küchenzeile und Essplatz', 'unit', 'designInference', 'warning', ['design.diningRectByRooms', 'design.kitchenModulesByRooms'], 'construction'),
  des('EV-18', 'Freifläche an der Wohnungstür (Diele)', 'unit', 'designInference', 'warning', ['design.diele'], 'construction', ['EV-18', 'REF-08']),
  des('B-09', 'Abstellfläche in der Wohnung', 'unit', 'designInference', 'warning', ['design.rooms', 'design.storage'], 'contract'),
  // ---------- Nutzeroptionen und Büroentscheidungen (RFC 011, D1–D4) ----------
  des('EV-STORAGE', 'Abstellfläche je Wohnung (Projektziel)', 'unit', 'designInference', 'warning', ['design.storage'], 'posthoc', ['EV-STORAGE', 'B-09']),
  des('EV-HWR', 'Hauswirtschaftsraum: Geräteplatz und Schachtnähe', 'room', 'designInference', 'warning', ['design.storage', 'design.shaftMaxDist'], 'posthoc', ['EV-HWR']),
  des('EV-WC-MAX', 'Höchstfläche WC', 'room', 'designFact', 'hard', ['design.rooms'], 'construction', ['EV-WC-MAX', 'B-02']),
  des('EV-BAD-170', 'Bad: Qualitätsbreite 1,70 m', 'room', 'designInference', 'info', ['design.rooms'], 'posthoc', ['EV-BAD-170']),
  des('EV-KUECHE-ZONE', 'Wohnküche: abtrennbare Küchennische', 'unit', 'designInference', 'warning', ['design.kitchen', 'design.kitchenModulesByRooms', 'design.kitchenDiningMinOpening'], 'posthoc', ['EV-KUECHE-ZONE', 'B-07']),
  des('EV-KUECHE-GESCHLOSSEN', 'Geschlossene Küche: Tür, Tageslicht, Fläche', 'unit', 'designInference', 'warning', ['design.kitchen'], 'posthoc', ['EV-KUECHE-GESCHLOSSEN']),
  // Wandfluchten über Wohnungsgrenzen (Nutzer 03.11.2026, Büroregel): walls ending at a party wall beside a neighbour wall
  des('EV-FLUCHT', 'Wandflucht an der Wohnungstrennwand', 'unit', 'designInference', 'warning', ['design.rooms'], 'posthoc', []),
  des('D-05', 'Schlafraum nicht an Aufzug oder fremdem Wohnraum', 'room', 'designInference', 'warning', [], 'construction'),
  des('D-11', 'Flächenbilanz: Mindest-Wohnfläche ≤ 95 % NUF', 'floor', 'designInference', 'hard', ['design.unit'], 'construction'),
  // ---------- Regelwerk Umweltfaktoren (rules/environment.ts, Nutzer 14.11.2026) ----------
  // Prüfungen nur mit Lärmunterschied im Geschoss (laut + ruhig) bzw. mit Pegelangabe; die übrigen wirken als
  // Ableitungskosten und stehen zur Dokumentation im Katalog
  des('UMW-L1', 'Lärm: Schlafräume zur ruhigen Seite', 'room', 'designInference', 'warning', [], 'construction', ['UMW-L1', 'D-05', 'DIN 4109-2 4.4.5']),
  des('UMW-L2', 'Lärm: Wohnräume dürfen zur lauten Seite', 'unit', 'designInference', 'info', [], 'construction', ['UMW-L2', 'C-S9']),
  des('UMW-L3', 'Lärm: Freisitz nicht an der lauten Fassade', 'unit', 'designInference', 'warning', [], 'posthoc', ['UMW-L3', 'B-10']),
  des('UMW-L4', 'Lärm: Kern, Laubengang und Nebenräume zur lauten Seite', 'floor', 'designInference', 'info', [], 'construction', ['UMW-L4', 'A-08', 'A-16']),
  des('UMW-L5', 'Lärm: Schallschutz der Außenbauteile nach Lärmpegelbereich', 'floor', 'designFact', 'info', [], 'posthoc', ['UMW-L5', 'DIN 4109-1 7.1']),
  des('UMW-B1', 'Besonnung: Wohnraum nach Süden/Westen', 'unit', 'designInference', 'info', ['design.orientation'], 'construction', ['UMW-B1', 'A-10', 'EV-13']),
  des('UMW-B2', 'Besonnung: Schlafräume nach Osten/Norden', 'unit', 'designInference', 'info', ['design.orientation'], 'construction', ['UMW-B2', 'A-10']),
  des('UMW-B3', 'Besonnung: keine reine Nordwohnung ab 3 Zimmern', 'unit', 'designInference', 'warning', ['design.orientation'], 'posthoc', ['UMW-B3', 'D-04', 'DIN 5034-1']),
  des('UMW-B4', 'Besonnung: Freisitz besonnt', 'unit', 'designInference', 'info', [], 'construction', ['UMW-B4', 'B-10']),
  des('UMW-W1', 'Wind: Freisitz nicht zur Hauptwindrichtung', 'unit', 'designInference', 'info', [], 'construction', ['UMW-W1']),
  // ---------- Lärmkarten UMW-L6–L11 (rules/environment.noise.ts, Dok. 49 U1): Berichtseinträge nur mit Pegeln der Lärmkarte ----------
  des('UMW-L6', 'Lärm: Fassadenpegel aus der Lärmkarte', 'floor', 'designFact', 'info', [], 'posthoc', ['UMW-L6', '34. BImSchV']),
  des('UMW-L7', 'Lärm: Eigenabschirmung des Neubaus', 'floor', 'designInference', 'info', [], 'posthoc', ['UMW-L7', 'DIN ISO 9613-2']),
  des('UMW-L8', 'Lärm: maßgeblicher Außenlärmpegel und Lärmpegelbereich', 'floor', 'designFact', 'info', [], 'posthoc', ['UMW-L8', 'DIN 4109-2 4.4.5']),
  des('UMW-L9', 'Lärm: Nachtpegel für Schlafräume', 'room', 'designInference', 'info', [], 'construction', ['UMW-L9', 'DIN 18005 Bbl. 1', 'VDI 2719']),
  des('UMW-L10', 'Lärm: Schallschutz-Grundriss (Schlafraum zur ruhigen Seite ab LPB IV)', 'unit', 'designInference', 'warning', [], 'construction', ['UMW-L10', 'DIN 4109-1']),
  des('UMW-L11', 'Lärm: Freisitz nicht an Fassaden über 65 dB(A) Lden', 'unit', 'designInference', 'warning', [], 'posthoc', ['UMW-L11', 'UMW-L3', 'B-10']),
  // UMW-L12 (rules/environment.noise.ts TEILUNG_NOISE_RULE): wirkt in der Teilung der Engine; der Bericht prüft ihr Ergebnis je Wohnung
  des('UMW-L12', 'Lärm: Schallschutz-Grundriss in der Teilung (Wohnung mit Schlafraum nicht nur an der lauten Seite)', 'unit', 'designInference', 'warning', [], 'posthoc', ['UMW-L12', 'DIN 4109-1', 'VDI 2719', 'DIN 18005 Bbl. 1']),
  // Besonnung aus der Sonnenrechnung (Dok. 49, Paket U2, rules/environment.sun.ts): nur mit GenInput.environment.facadeSun
  des('UMW-B5', 'Besonnung: Sonnenstunden je Fassade (Sonnenrechnung)', 'floor', 'designFact', 'info', [], 'posthoc', ['UMW-B5', 'DIN 5034-1', 'DIN EN 17037']),
  des('UMW-B6', 'Besonnung: Mindestbesonnung je Wohnung (1,5 h am 21.3., Familienwohnung: Wohnraum)', 'unit', 'designInference', 'warning', [], 'construction', ['UMW-B6', 'DIN EN 17037', 'DIN 5034-1']),
  des('UMW-B7', 'Tageslicht: Vertical Sky Component je Fassade', 'floor', 'designInference', 'warning', [], 'construction', ['UMW-B7', 'BRE 209']),
  des('UMW-B8', 'Sommerlicher Wärmeschutz: Westlage und Sonnenschutz', 'unit', 'designInference', 'info', [], 'construction', ['UMW-B8', 'DIN 4108-2:2013-02']),
  // ---------- Regelwerk Umweltfaktoren: Standortgefahren (rules/environment.hazards.ts, Dok. 49 Paket U3) ----------
  // Nur mit Gefahrendaten des Servers (GenInput.environment.hazards); Befunde ohne Score-Abzug
  des('UMW-H1', 'Hochwasser: festgesetztes Überschwemmungsgebiet (HQ100)', 'building', 'designFact', 'warning', [], 'posthoc', ['UMW-H1', 'WHG § 78']),
  des('UMW-H2', 'Hochwasser: Gefahrenfläche HQ100 / Risikogebiet HQextrem', 'building', 'designFact', 'warning', [], 'posthoc', ['UMW-H2', 'WHG § 78b']),
  des('UMW-H3', 'Hochwasser: keine Schlafräume im EG, kein Aufenthalt im UG', 'room', 'designInference', 'warning', [], 'posthoc', ['UMW-H3', 'Hochwasserschutzfibel']),
  des('UMW-H4', 'Starkregen: Öffnungen und Eingang', 'building', 'designInference', 'info', [], 'posthoc', ['UMW-H4', 'DWA-M 119']),
  des('UMW-R1', 'Radon: Schutz der Aufenthaltsräume', 'building', 'designFact', 'info', [], 'posthoc', ['UMW-R1', 'StrlSchG § 123']),
  des('UMW-S1', 'Störfall: Achtungsabstand', 'building', 'designInference', 'warning', [], 'posthoc', ['UMW-S1', 'KAS-18']),
  // ---------- Grundrissfehler aus den Nutzer-Screenshots 16.11.2026 (rules/checks/grundriss.ts) ----------
  des('EV-ABSTELL-NUTZBAR', 'Abstellraum nutzbar (ab 1,5 m²)', 'room', 'designInference', 'warning', ['design.rooms'], 'construction', ['EV-ABSTELL-NUTZBAR', 'B-09']),
  des('EV-TUER-MOEBEL', 'Türflügel schlagen nicht über Möbel', 'unit', 'designInference', 'warning', ['design.rooms'], 'posthoc', ['EV-TUER-MOEBEL', 'EV-TUER-AUFSCHLAG']),
  des('EV-DIELE-TUEREN', 'Diele nicht mit Türen überladen', 'room', 'designInference', 'warning', ['design.rooms'], 'posthoc', ['EV-DIELE-TUEREN', 'C-H1']),
  des('EV-DIELE-MAX', 'Diele (mit offenem Flur) höchstens 12 m²', 'unit', 'designInference', 'warning', ['design.rooms'], 'construction', ['EV-DIELE-MAX', 'C-S5']),
  des('EV-AUFENTHALT-STREIFEN', 'Kein Raumteil eines Aufenthaltsraums schmaler als 1,25 m', 'room', 'designInference', 'warning', ['design.rooms'], 'construction', ['EV-AUFENTHALT-STREIFEN', 'B2-MINWIDTH']),
  des('EV-BAD-FASSADE', 'Bad/WC nicht zwischen Aufenthaltsräumen an der Fassade', 'room', 'designInference', 'warning', ['design.rooms'], 'posthoc', ['EV-BAD-FASSADE', 'C-S9']),
  // ---------- Plattenanalyse (S1, gen/floor) ----------
  des('N1', 'Rechtwinkel-Näherung des Umrisses', 'floor', 'designInference', 'warning', [], 'construction'),
  des('PLATTE-FORM', 'Plattenform', 'floor', 'designInference', 'info', [], 'construction', ['A-11']),
  // ---------- Entwurfsregeln: weiche Graphregeln (nur Score) ----------
  des('C-S1', 'Integrationsreihenfolge (Space Syntax)', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S2', 'Trennung Tag/Nacht', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S3', 'Verteiler mit höchster Kontrolle', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S4', 'Rundlauf im Tagbereich', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S5', 'Verkehrsflächenanteil', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S6', 'Weg Schlafraum–Bad', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S7', 'Ausgewogene Schlafraumgrößen', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S8', 'Graphtreue zum Vertrag', 'graph', 'designInference', 'info', ['design.rooms'], 'posthoc'),
  des('C-S9', 'Wohnen an der besten Fassade', 'graph', 'designInference', 'info', ['design.orientation'], 'posthoc'),
];

/** Rule ids that are merged into another catalogue entry ('A-05 / D-04'). */
export const RULE_ALIASES: Readonly<Record<RuleId, RuleId>> = Object.freeze({ 'A-05': 'D-04' });

/** Catalogue metadata sorted by id. */
export const RULE_METAS: readonly RuleMeta[] = Object.freeze(
  DEFS.map((d): RuleMeta => Object.freeze({ ...d, allowsBaseFallback: d.allowsBaseFallback ?? false, paramKeys: [...d.paramKeys], refs: [...d.refs] }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
);

const BY_ID: ReadonlyMap<RuleId, RuleMeta> = new Map(RULE_METAS.map((m) => [m.id, m]));

/** Metadata by id (aliases resolved) or undefined. */
export function findRuleMeta(id: RuleId): RuleMeta | undefined {
  return BY_ID.get(RULE_ALIASES[id] ?? id);
}

/** Rule ids that read `key` (sorted). */
export function rulesUsingParam(key: ParamKey): RuleId[] {
  return RULE_METAS.filter((m) => m.paramKeys.includes(key)).map((m) => m.id);
}
