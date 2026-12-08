/**
 * Schallschutz-Grundriss in der Teilung (Regel UMW-L12, Regelwerk Umweltfaktoren Dok. 49/50, Nutzer 16.11.2026: „Sollte der Lärm
 * enorm sein, sollten Dinge wie Laubengangerschließung auf der Lärmseite mit kleinen Wohnungen zumindest in Betracht gezogen
 * werden, die alle ihre Schlafräume zum Hof hin haben“).
 *
 * Die Teilung der Engine kennt die Lärmwerte je Blockseite (Block.sideNoise: eigene Korrektur der App; dazu die Werte des
 * Umweltdienstes, die der Server beim Neuberechnen mitgibt). Liegt an einer Seite ein Nachtpegel, der Schlafen bei offenem
 * Fenster ausschließt, und gibt es eine deutlich ruhigere Seite, dann
 *  - bleibt der Treppenkern gerader Zweispänner an der Hofseite (beide Wohnungen sind durchgesteckt; mit dem Kern an der lauten Seite
 *    legte der Generator in Leipziger 1 die Wohnküche an den Hof und ebenso viele Schlafräume an die Straße wie vorher),
 *  - kommt der Kern gerader Drei- und Mehrspänner als Puffer an die laute Seite, wenn die einseitige Wohnung vor dem Kern sonst nur an
 *    der lauten Seite läge (building.ts),
 *  - meidet die Eckteilung Felder, deren Fassaden alle an der lauten Seite liegen (gestuft: keines → nur 1 Zi → möglichst wenige
 *    Wohnungen mit Schlafraum und Schlafräume ohne ruhigen Fensterplatz, cornerDivision.ts `noise`); Lage und Länge der ruhigen Fassade
 *    eines Eckmoduls beschreibt cornerQuietBound (cornerDivision.ts),
 *  - prüft im Eckmodul mit der lauten Seite außen auch den Kern als Puffer an der Außenfassade (in der Flucht der Innenecke bzw. in der
 *    Außenecke, cornerDivision.ts `coreAt`) und wählt ihn, wenn er weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt,
 *  - behalten Ecken die Wohnungstypen der Teilung ohne Lärm, wenn der Wohnungsmix sonst ±10 % verließe (building.ts keepNoiseTypes; ein
 *    Ausgleich über die geraden Abschnitte ist geprüft und nicht eingebaut),
 *  - nimmt ein Eckmodul bei sehr hohem Lärm (veryHigh: Lnight ≥ 60 dB(A) bzw. La ≥ 76 dB(A)) eine Wohnung mehr bzw. weniger, wenn das
 *    weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt, auch wenn der Wohnungsmix dann ±10 % verlässt (Nutzerentscheid
 *    16.11.2026 „Mix kann verlassen werden“; Teilung.noise.mixLeft mit der Abweichung je Typ, Befund; die Teilung mit gehaltenem Mix ist
 *    erste Ersatzteilung). Gerade Abschnitte brauchen das nicht: Zweispänner sind durchgesteckt, Drei- und Mehrspänner haben den Kern als
 *    Puffer (keine Wohnung mit Schlafraum nur an der lauten Seite),
 *  - bewertet die Engine bei sehr hohem Lärm den Laubengang mit Galerie an der lauten Seite (laubengangNoiseAlternative, nur auf
 *    Anfrage: RegenerateBuildingRequest.noiseAlternative).
 * Teilung.noise.stage 'core' steht an geraden Abschnitten, deren Kern (Laubengang: Galerie) an der lauten Seite liegt.
 * Ohne Lärmwerte ändert sich nichts (bitgleiche Teilung).
 *
 * Alle Werte sind orientierend (Lärmkarten, Eigenabschirmung als Näherung) und ersetzen kein Schallgutachten.
 */

/** Lärmwert einer Blockseite (wie FacadeNoiseLevel des Grundrissgenerators und SideNoise des Umweltdienstes) */
export interface SideNoiseValue {
  /** maßgeblicher Außenlärmpegel La (DIN 4109-2) in dB(A) */
  levelDbA?: number;
  /** Lnight in dB(A) (Lärmkarte, mit Eigenabschirmung) */
  levelNightDbA?: number;
  /** Lden in dB(A) */
  levelDenDbA?: number;
  lpb?: 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';
  class?: 'quiet' | 'moderate' | 'loud' | 'very_loud';
  source_de?: string;
  [k: string]: unknown;
}

export type NoiseSide = 'left' | 'right' | 'start' | 'end';
export type SideNoiseMap = Partial<Record<NoiseSide, SideNoiseValue>>;

/**
 * Auslöser „laut“ für die Grundrissorientierung in der Teilung: Lnight ≥ 50 dB(A). Die Grenze für Schlafen bei gekipptem Fenster liegt
 * nach VDI 2719 schon bei Lnight > 45 dB(A) (Innenpegel um 30 dB(A); so nutzt sie der Generator in UMW-L9, L9_VENT_LNIGHT_DB = 45:
 * schallgedämmte Lüftung). Ab 45 dB(A) genügt die Lüftung im Raum; die Teilung wird erst 5 dB darüber umgestellt, weil sie Wohnungstypen
 * und Lage der Wohnungen ändert – 50 dB(A) liegt 5 dB über dem Orientierungswert der DIN 18005 Beiblatt 1 für allgemeine Wohngebiete
 * (nachts 45 dB(A), Verkehr), ab dem Bebauungspläne üblicherweise die Grundrissorientierung festsetzen (DIN 4109-1: Lärmpegelbereich IV
 * ab La 66 dB(A)). Orientierend, ersetzt kein Schallgutachten.
 */
export const NOISE_LOUD_NIGHT_DB = 50;
/** dasselbe ohne Nachtwert: La ≥ 66 dB(A) = Lärmpegelbereich IV (DIN 4109-1:2018 Tabelle 7) */
export const NOISE_LOUD_LA_DB = 66;
/**
 * Schwelle „sehr hoher Lärm“ (Laubengang an der Lärmseite als Alternative): Lnight ≥ 60 dB(A) – Auslösewert für vordringlichen
 * Handlungsbedarf der Lärmaktionsplanung (LAI-Hinweise zur Lärmaktionsplanung, 2. Aktualisierung 2022: 70 dB(A) Lden / 60 dB(A)
 * Lnight) – bzw. ohne Nachtwert La ≥ 76 dB(A) = Lärmpegelbereich VI (DIN 4109-1).
 */
export const NOISE_VERY_HIGH_NIGHT_DB = 60;
export const NOISE_VERY_HIGH_LA_DB = 76;
/** ruhigere Seite: mindestens 10 dB weniger (Pegelminderung, die die Grundrissorientierung in B-Plänen verlangt) oder Stufe ruhig/mäßig */
export const NOISE_QUIETER_DB = 10;

const LPB_LA: Record<string, number> = { I: 55, II: 60, III: 65, IV: 70, V: 75, VI: 80, VII: 85 };

/** Nachtpegel einer Seite (dB(A)) oder null */
function night(v: SideNoiseValue | undefined): number | null {
  return v && typeof v.levelNightDbA === 'number' && Number.isFinite(v.levelNightDbA) ? v.levelNightDbA : null;
}

/** maßgeblicher Außenlärmpegel einer Seite (dB(A)): La, sonst Obergrenze des Lärmpegelbereichs; null ohne Angabe */
function la(v: SideNoiseValue | undefined): number | null {
  if (!v) return null;
  if (typeof v.levelDbA === 'number' && Number.isFinite(v.levelDbA)) return v.levelDbA;
  if (v.lpb && LPB_LA[v.lpb] !== undefined) return LPB_LA[v.lpb]!;
  return null;
}

/** Stufe einer Seite für Schlafräume: 'very' sehr hoch, 'loud' laut, 'ok' nicht laut, null ohne verwertbare Angabe */
export function sleepNoiseLevel(v: SideNoiseValue | undefined): 'very' | 'loud' | 'ok' | null {
  if (!v) return null;
  const n = night(v);
  if (n !== null) return n >= NOISE_VERY_HIGH_NIGHT_DB - 1e-9 ? 'very' : n >= NOISE_LOUD_NIGHT_DB - 1e-9 ? 'loud' : 'ok';
  const a = la(v);
  if (a !== null) return a >= NOISE_VERY_HIGH_LA_DB - 1e-9 ? 'very' : a >= NOISE_LOUD_LA_DB - 1e-9 ? 'loud' : 'ok';
  if (v.class === 'very_loud') return 'very';
  if (v.class === 'loud') return 'loud';
  if (v.class === 'quiet' || v.class === 'moderate') return 'ok';
  return null;
}

/** Ist `q` gegenüber der lauten Seite `l` deutlich ruhiger (≥ 10 dB, gleiche Größe verglichen) bzw. ruhig/mäßig? */
function quieter(l: SideNoiseValue, q: SideNoiseValue | undefined): boolean {
  if (!q) return false;
  const nl = night(l);
  const nq = night(q);
  if (nl !== null && nq !== null) return nq <= nl - NOISE_QUIETER_DB + 1e-9 || nq < NOISE_LOUD_NIGHT_DB - 1e-9;
  const al = la(l);
  const aq = la(q);
  if (al !== null && aq !== null) return aq <= al - NOISE_QUIETER_DB + 1e-9 || aq < NOISE_LOUD_LA_DB - 1e-9;
  return sleepNoiseLevel(q) === 'ok';
}

/**
 * Lärmlage eines Blocks für die Teilung: laute Längsseite (links/rechts der Mittellinie), ob die andere Seite ruhiger ist, sehr hoher
 * Lärm, ruhige Giebel. null, wenn die Regel nicht greift (keine laute Längsseite, beide laut ohne ruhigere oder keine Angaben).
 */
export interface BlockNoisePlan {
  loud: 'left' | 'right';
  veryHigh: boolean;
  /** Giebel (Anfang, Ende) mit ruhiger Fassade (Angabe vorhanden und nicht laut) */
  gableQuiet: [boolean, boolean];
  /** Kennung der verwendeten Werte (Teilung.noise.sig) */
  sig: string;
}

export function blockNoisePlan(sn: SideNoiseMap | undefined): BlockNoisePlan | null {
  if (!sn) return null;
  const L = sn.left;
  const R = sn.right;
  const lv = sleepNoiseLevel(L);
  const rv = sleepNoiseLevel(R);
  const loudL = lv === 'loud' || lv === 'very';
  const loudR = rv === 'loud' || rv === 'very';
  let loud: 'left' | 'right' | null = null;
  if (loudL && !loudR && quieter(L!, R)) loud = 'left';
  else if (loudR && !loudL && quieter(R!, L)) loud = 'right';
  else if (loudL && loudR) {
    // beide Seiten laut: die lautere gilt als Lärmseite, wenn die andere mindestens 10 dB leiser ist
    const nl = night(L) ?? la(L);
    const nr = night(R) ?? la(R);
    if (nl !== null && nr !== null) loud = nl >= nr ? (quieter(L!, R) ? 'left' : null) : quieter(R!, L) ? 'right' : null;
  }
  if (!loud) return null;
  const veryHigh = (loud === 'left' ? lv : rv) === 'very';
  const gq = (v: SideNoiseValue | undefined): boolean => sleepNoiseLevel(v) === 'ok';
  const pick = (v: SideNoiseValue | undefined) => (v ? [night(v), la(v), v.class ?? null] : null);
  return { loud, veryHigh, gableQuiet: [gq(sn.start), gq(sn.end)], sig: JSON.stringify({ l: pick(L), r: pick(R), s: pick(sn.start), e: pick(sn.end) }) };
}

/** eigene Angaben (Block.sideNoise, Vorrang) über den Werten des Umweltdienstes, je Seite */
export function mergeSideNoise(own: SideNoiseMap | undefined, service: SideNoiseMap | undefined): SideNoiseMap | undefined {
  if (!own && !service) return undefined;
  const out: SideNoiseMap = { ...(service ?? {}) };
  for (const [k, v] of Object.entries(own ?? {})) if (v && typeof v === 'object') out[k as NoiseSide] = v;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Ergebnis der Regel in der Teilung (Teilung.noise): Regel, laute Seite, Stufe der Eckteilung und Befund. `loudOnly` = Felder mit
 * Fassaden nur an der lauten Seite, `loudBedrooms` = geschätzte Schlafräume ohne Fensterplatz an der ruhigen Seite.
 */
export interface TeilungNoise {
  rule: 'UMW-L12';
  loud: 'left' | 'right';
  veryHigh: boolean;
  /** Eckteilung: 'strict' keine Felder nur an der lauten Seite, 'studio' nur 1 Zi, 'min' möglichst wenige Schlafräume dort; gerader
   *  Abschnitt: 'core' Kern bzw. Galerie an der lauten Seite; 'none' Kern zur ruhigen Seite (Zweispänner) bzw. Teilung wie ohne Lärm */
  stage: 'strict' | 'studio' | 'min' | 'core' | 'none';
  loudOnly: number;
  /** davon Wohnungen mit eigenem Schlafraum (2 Zi und größer) – das Kernmaß der Regel (Nutzerauftrag 16.11.2026) */
  loudOnlyBedroomUnits?: number;
  loudBedrooms: number;
  /** Kennung der verwendeten Lärmwerte (blockNoisePlan.sig) */
  sig: string;
  /** Eckmodul: ruhige Fassade (m) und Fensterplätze an ihr im ganzen Modul (cornerDivision.ts cornerQuietBound) */
  quietFacadeM?: number;
  quietSlots?: number;
  /**
   * Eckmodul, dessen Wohnungstypen der Wohnungsmix festhält (building.ts keepNoiseTypes): Wohnungen mit Schlafraum nur an der lauten
   * Seite und Schlafräume ohne Fenster zur ruhigen Seite, die die Teilung mit freien Typen hätte (Befund)
   */
  mixKept?: { loudOnlyBedroomUnits: number; loudBedrooms: number };
  /**
   * Eckmodul mit der lauten Seite außen (Prüfung 16.11.2026): Wohnungen mit Schlafraum nur an der lauten Seite bei anderer Kernlage
   * (cornerDivision.ts CornerGeom.coreAt: 'street' Kern an der Außenfassade in der Flucht der Innenecke, 'outer' Kern in der Außenecke) –
   * null: keine regelkonforme Teilung mit dieser Kernlage. Eine Kernlage mit weniger solchen Wohnungen wird gewählt (`coreAt`).
   */
  coreAlt?: { street: number | null; outer: number | null };
  /** gewählte Kernlage, wenn nicht die Innenecke (siehe coreAlt) */
  coreAt?: 'street' | 'outer';
  /**
   * Eckmodul mit 4-Zi-Wohnung nur an der lauten Seite: false, wenn keine Teilung des Moduls (gleiche Wohnungszahl, jede geprüfte Kernlage)
   * eine 4-Zi-Wohnung mit ruhiger Fassade hat – die 4-Zi-Formen, die der Generator plant (Rechteck mit genug Fensterplätzen oder das flache
   * L EK-4Zi-L-a mit der Kerbe am Kern), erreichen die Hoffassade dann nicht
   */
  l4Quiet?: boolean;
  /** Eckmodul: Wohnungen mit Schlafraum nur an der lauten Seite mit einer Wohnung mehr bzw. weniger (freie Typen; null: keine Teilung) */
  unitsAlt?: { fewer: number | null; more: number | null };
  /**
   * Eckmodul, das den Wohnungsmix zugunsten des Schallschutzes verlässt (Nutzerentscheid 16.11.2026 „Mix kann verlassen werden“): bei
   * sehr hohem Lärm (veryHigh) eine Wohnung mehr bzw. weniger, weil das weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt.
   * `types`/`typesHeld`: Wohnungstypen je Geschoss mit bzw. ohne den Wechsel; `loudOnlyBedroomUnitsHeld`: Wohnungen mit Schlafraum nur an
   * der lauten Seite ohne den Wechsel. Gebäudeweit (building.ts): `deviationPp` Abweichung des Wohnungsmix je Typ vom Ziel
   * (Prozentpunkte, Ist − Ziel), `maxPp` größte Abweichung, `maxHeldPp` größte Abweichung, wenn alle diese Module den Mix hielten.
   */
  mixLeft?: {
    types: string[];
    typesHeld: string[];
    loudOnlyBedroomUnitsHeld: number;
    deviationPp?: Record<string, number>;
    maxPp?: number;
    maxHeldPp?: number;
  };
  /** Befund für App und Grundrissbericht (nur, wenn Wohnungen oder Schlafräume an der lauten Seite bleiben) */
  befund_de?: string;
}
