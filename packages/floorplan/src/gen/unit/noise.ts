/**
 * Kosten eines Schlafraums an einer lauten Fassade (Regelwerk Umweltfaktoren UMW-L1, rules/environment.ts).
 * Nutzer 14.11.2026: Schlafräume zur straßenabgewandten Seite, Wohnräume zur Straße. Die Stärke folgt der Lärmstufe
 * der Fassade (mäßig/laut/sehr laut). In der Zonen-Suche verdoppelt sie sich, wenn die Wohnung eine ruhige Fassade hat
 * (sleepNoiseCost); in der Musterableitung wirkt sie einfach (patternSleepNoiseCost).
 */
import type { NoiseClass, RoomType } from '@/model';
import { L10_UNIT_COST, NOISE_RANK, NOISE_SLEEP_COST, NOISE_STRENGTH, QUIET_SIDE_FACTOR, noiseCost, noiseStrength } from '@/rules';

/** Kosten bei lauter Fassade ohne ruhige Seite (Stand vor dem Regelwerk, Golden-Fälle mit Tag 'noisy'). */
export const NOISY_SCHLAFEN = NOISE_SLEEP_COST.SCHLAFEN;
export const NOISY_NIGHT = NOISE_SLEEP_COST.ZIMMER;

/** Lauteste Klasse unter den berührten Fassaden (null ohne Lärmangabe). */
export function loudestOf(cs: Iterable<NoiseClass | null>): NoiseClass | null {
  let best: NoiseClass | null = null;
  for (const c of cs) if (c && (best === null || NOISE_RANK[c] > NOISE_RANK[best])) best = c;
  return best;
}

/** Kosten eines Schlafraums (SCHLAFEN, sonst Zimmer-Satz) an Fassaden der Klassen `touched` (Zonen-Suche). */
export function sleepNoiseCost(type: RoomType, touched: Iterable<NoiseClass | null>, quietSide: boolean): number {
  return noiseCost(type, loudestOf(touched), quietSide);
}

/**
 * Musterableitung (engine/roomCost.ts): Kosten in einfacher Stärke, auch wenn die Wohnung eine ruhige Fassade hat.
 * Die Handmuster legen Tag- und Nachtseite fest (Spiegellagen mit Tagseite S, C-S9) – die Verdopplung verschob dort nur
 * die Rangfolge der Spiegelvarianten und darüber die Schachtlage des Geschosses, ohne einen Schlafraum vom Lärm zu nehmen
 * (Leipziger 1, B1, Prüfung 15.11.2026: letzte Wohnung Z2-2Zi-STREIFEN_TIEF-a → Z2-2Zi-DIELE-a-kn, Abstell 1,9 → 6,2 m²
 * an der Hoffassade, Diele 5,6 → 8,0 m², Schlafen in beiden Fällen am Hof, Blockscore 0,634 → 0,610).
 * Mit ruhiger Fassade (`quietSide`) zählt „mäßig“ wie „laut“ (rules/environment.ts noiseStrength).
 */
export function patternSleepNoiseCost(type: RoomType, touched: Iterable<NoiseClass | null>, quietSide = false): number {
  const cls = loudestOf(touched);
  if (!cls) return 0;
  // ohne Verdopplung, aber mit derselben Stufenschwelle wie Zonen-Suche und Bericht (mäßig wie laut bei ruhiger Fassade)
  const base = type === 'SCHLAFEN' ? NOISE_SLEEP_COST.SCHLAFEN : NOISE_SLEEP_COST.ZIMMER;
  return base * noiseStrength(cls, quietSide);
}

/**
 * Kostenterm eines Schlafraums am Lärm, wenn die Wohnung eine ruhige Fassade hat (ohne ruhige Fassade: Term 'acoustic'
 * wie bisher). engine/design.ts dropFlagged hält damit Grundrisse mit Bad abseits des Schachts, die Schlafräume vom Lärm
 * nehmen (UMW-L1 vor D5 „Bad am Schacht“; das Bad bekommt im schachtgeführten Plan einen eigenen Schacht).
 */
export const NOISE_QUIET_TERM = 'noiseQuiet';
/** Mindestersparnis an NOISE_QUIET_TERM (≈ ein Schlafen, zwei Zimmer an lauter Fassade bei ruhiger Seite), damit sie vor dem Bad am Schacht zählt. */
export const NOISE_BEFORE_SHAFT = 1;

// ------------------------------------------------------------------------------------------------
// Lärmkarten (Dok. 49 U1): Nachtpegel für Schlafräume (UMW-L9), Schallschutz-Grundriss (UMW-L10)
// ------------------------------------------------------------------------------------------------

/** Fassadenlinie mit Tag- und optional Nachtstufe */
export interface NoiseLine { noise: NoiseClass | null; noiseNight?: NoiseClass | null; gallery?: boolean }

/** UMW-L9: Stufe einer Fassade für Schlafräume – die Nachtstufe, ohne sie die Tagstufe */
export function sleepClassOf(l: NoiseLine): NoiseClass | null {
  return l.noiseNight ?? l.noise;
}

/** Die Wohnung hat Nachtwerte aus der Lärmkarte (nur dann gelten UMW-L9/L10 in den Kosten; sonst alles wie vor U1). */
export function hasNightData(lines: Iterable<NoiseLine>): boolean {
  for (const l of lines) if (!l.gallery && l.noiseNight) return true;
  return false;
}

/** Leiseste Stufe unter den Fassaden (null ohne Lärmangabe) */
export function quietestOf(cs: Iterable<NoiseClass | null>): NoiseClass | null {
  let best: NoiseClass | null = null;
  for (const c of cs) if (c && (best === null || NOISE_RANK[c] < NOISE_RANK[best])) best = c;
  return best;
}

/**
 * UMW-L9, Kosten eines Schlafraums nach Nachtstufen: Stärke der lautesten berührten Fassade über der leisesten Nachtseite
 * der Wohnung (NOISE_STRENGTH-Differenz), Basis wie UMW-L1 (Schlafen 0,8, Zimmer 0,4). Relativ statt absolut: liegt auch die
 * leiseste Seite über 45 dB(A) nachts (Hof an einer Bahnstrecke, Leipziger 1: Lnight 50), bleibt sie die richtige Seite für
 * den Schlafraum – die absolute Lage meldet der Bericht (Lüftung). Faktor: Zonen-Suche QUIET_SIDE_FACTOR (wie UMW-L1 mit
 * ruhiger Seite), Musterableitung 1 (wie patternSleepNoiseCost).
 */
export function nightSleepNoiseCost(type: RoomType, touched: Iterable<NoiseClass | null>, quietest: NoiseClass | null, factor = QUIET_SIDE_FACTOR): number {
  const cls = loudestOf(touched);
  if (!cls || !quietest) return 0;
  const d = NOISE_STRENGTH[cls] - NOISE_STRENGTH[quietest];
  if (d <= 0) return 0;
  const base = type === 'SCHLAFEN' ? NOISE_SLEEP_COST.SCHLAFEN : NOISE_SLEEP_COST.ZIMMER;
  return base * d * factor;
}

/**
 * UMW-L10, Kosten einer Wohnung (Zonen-Suche): eine Fassade der Wohnung laut oder sehr laut (La > 65 dB, LPB ≥ IV), eine ruhig
 * (La ≤ 60 dB), aber kein Schlafraum an der ruhigen. `sleepAtQuiet` je Schlafraum: berührt eine ruhige Fassade.
 */
export function l10UnitCost(dayClasses: Iterable<NoiseClass | null>, sleepAtQuiet: readonly boolean[]): number {
  let loud = false;
  let quiet = false;
  for (const c of dayClasses) {
    if (c === 'loud' || c === 'very_loud') loud = true;
    if (c === 'quiet') quiet = true;
  }
  if (!loud || !quiet || !sleepAtQuiet.length || sleepAtQuiet.some(Boolean)) return 0;
  return L10_UNIT_COST;
}
