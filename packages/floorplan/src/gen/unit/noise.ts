/**
 * Kosten eines Schlafraums an einer lauten Fassade (Regelwerk Umweltfaktoren UMW-L1, rules/environment.ts).
 * Nutzer 14.11.2026: Schlafräume zur straßenabgewandten Seite, Wohnräume zur Straße. Die Stärke folgt der Lärmstufe
 * der Fassade (mäßig/laut/sehr laut). In der Zonen-Suche verdoppelt sie sich, wenn die Wohnung eine ruhige Fassade hat
 * (sleepNoiseCost); in der Musterableitung wirkt sie einfach (patternSleepNoiseCost).
 */
import type { NoiseClass, RoomType } from '@/model';
import { NOISE_RANK, NOISE_SLEEP_COST, noiseCost, noiseStrength } from '@/rules';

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
