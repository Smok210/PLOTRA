/**
 * Kosten eines Schlafraums an einer lauten Fassade (Regelwerk Umweltfaktoren UMW-L1, rules/environment.ts).
 * Nutzer 14.11.2026: Schlafräume zur straßenabgewandten Seite, Wohnräume zur Straße. Die Stärke folgt der Lärmstufe
 * der Fassade (mäßig/laut/sehr laut) und verdoppelt sich, wenn die Wohnung eine ruhige Fassade hat.
 */
import type { NoiseClass, RoomType } from '@/model';
import { NOISE_RANK, NOISE_SLEEP_COST, noiseCost } from '@/rules/environment';

/** Kosten bei lauter Fassade ohne ruhige Seite (Stand vor dem Regelwerk, Golden-Fälle mit Tag 'noisy'). */
export const NOISY_SCHLAFEN = NOISE_SLEEP_COST.SCHLAFEN;
export const NOISY_NIGHT = NOISE_SLEEP_COST.ZIMMER;

/** Lauteste Klasse unter den berührten Fassaden (null ohne Lärmangabe). */
export function loudestOf(cs: Iterable<NoiseClass | null>): NoiseClass | null {
  let best: NoiseClass | null = null;
  for (const c of cs) if (c && (best === null || NOISE_RANK[c] > NOISE_RANK[best])) best = c;
  return best;
}

/** Kosten eines Schlafraums (SCHLAFEN, sonst Zimmer-Satz) an Fassaden der Klassen `touched`. */
export function sleepNoiseCost(type: RoomType, touched: Iterable<NoiseClass | null>, quietSide: boolean): number {
  return noiseCost(type, loudestOf(touched), quietSide);
}

/**
 * Kostenterm eines Schlafraums am Lärm, wenn die Wohnung eine ruhige Fassade hat (ohne ruhige Fassade: Term 'acoustic'
 * wie bisher). engine/design.ts dropFlagged hält damit Grundrisse mit Bad abseits des Schachts, die Schlafräume vom Lärm
 * nehmen (UMW-L1 vor D5 „Bad am Schacht“; das Bad bekommt im schachtgeführten Plan einen eigenen Schacht).
 */
export const NOISE_QUIET_TERM = 'noiseQuiet';
/** Mindestersparnis an NOISE_QUIET_TERM (≈ ein Schlafen, zwei Zimmer an lauter Fassade bei ruhiger Seite), damit sie vor dem Bad am Schacht zählt. */
export const NOISE_BEFORE_SHAFT = 1;
