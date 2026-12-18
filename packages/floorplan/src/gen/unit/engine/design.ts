/**
 * Phase C Fixer 2 – unit-level design rules of a German office (review of the golden plans), shared by the pattern
 * path (engine/derive evaluate) and the zone search (zones.ts). Each violated rule is a flag `fx2:<rule>` in the
 * derivation's cost terms (value 0). deriveUnit drops flagged derivations whenever the slot has a layout without the
 * flag (lexicographic, after the bath at the shaft) and runs the zone search when every pattern layout is flagged –
 * "hard where an alternative exists". Without any alternative the layout stays (the report shows the deviation).
 *
 *  - dieleOverLiving: Diele ≥ Wohnen (circulation larger than the living room: G1 2 Zi Diele 17,8 m² beside Wohnen
 *             16,2 m²) – the only flag for which deriveUnit also runs the zone search (see gen/unit/index.ts)
 *  - diele:   Diele > max(1,5 × DE target, 0,6 × Wohnen) (G4 NW: 16,8 vs 17,5 m²)
 *  - hier:    Zimmer > Schlafen, or Schlafen / Zimmer > 1,35 × DE target (G4 west: Zimmer 21,5 m² beside Schlafen
 *             14,5 m²; G3 2 Zi: Schlafen 22,3 m² ≈ Wohnküche)
 *  - wetDay:  Bad, WC or HWR on the day facade (windowless strips on the best facade, G2/G3/G4)
 *  - hwr:     HWR above 1,4 × the storage target (D1: 5 m² ⇒ 7 m²) or longer than 3 : 1 (G2: 1,3 × 6,7 m)
 *  - badKerbe: Bad or WC cut out of the corner of a Schlafen / Zimmer (Nutzer 17.12.2026, Neustadt: „Sie sollte das Bad nicht im
 *             Schlafzimmer haben sondern an der Stelle des HWR“ – Bad 1,7 × 2,3 m in der Ecke des Schlafraums, das Zimmer wird ein L)
 *  - hwrKerbe: HWR cut out of the corner of a Schlafen / Zimmer (Nutzer 18.12.2026, Neustadt Abschnitt 2: „HWR am rechten
 *             Flurende statt im Schlafen“) – it belongs at the end of the corridor
 */
import type { CostTerms, Mm, RoomType } from '@/model';
import { HWR_TAG } from '@/model';
import { HWR_CAP_MIN_M2, ZIMMER_FREE_M2 } from '@/core';
import type { UnitParams } from './params';
import { NOISE_BEFORE_SHAFT, NOISE_QUIET_TERM } from '../noise';

export const FX2 = 'fx2:';
export const FX2_RULES = ['wetDay', 'badKerbe', 'hwrKerbe', 'dieleOverLiving', 'diele', 'hier', 'hwr'] as const;
export type Fx2Rule = (typeof FX2_RULES)[number];

/** Diele cap: max(DIELE_TARGET_FACTOR × DE target, DIELE_LIVING_SHARE × Wohnen), and always below Wohnen */
export const DIELE_TARGET_FACTOR = 1.5;
export const DIELE_LIVING_SHARE = 0.6;
/** Schlafen / Zimmer at most this multiple of their DE target */
export const NIGHT_TARGET_FACTOR = 1.35;
/** HWR at most this multiple of the storage target (D1) and at most HWR_MAX_ASPECT long */
export const HWR_TARGET_FACTOR = 1.4;
export const HWR_MAX_ASPECT = 3;

export interface DesignRoom {
  tag: string;
  type: RoomType;
  /** net area mm² */
  area: number;
  /** contact with the day facade (mm) */
  dayFacade: Mm;
  /** bounding-box aspect of the room pieces (≥ 1) */
  aspect: number;
  /** pieces of the room (unit frame, mm); without them no badKerbe check */
  rects?: readonly { x0: number; y0: number; x1: number; y1: number }[];
}

/** Anteil der Badfläche im Hüllrechteck eines Schlafraums, ab dem das Bad als aus dessen Ecke geschnitten gilt */
export const BAD_KERBE_SHARE = 0.8;

/** Bad/WC liegt im Hüllrechteck eines Schlafraums, der es L-förmig umschließt (badKerbe) */
function cutIntoNight(wet: DesignRoom, rooms: readonly DesignRoom[]): boolean {
  const wr = wet.rects ?? [];
  const wa = wr.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0);
  if (!(wa > 0)) return false;
  for (const n of rooms) {
    if ((n.type !== 'SCHLAFEN' && n.type !== 'ZIMMER') || !n.rects?.length) continue;
    const b = { x0: Math.min(...n.rects.map((q) => q.x0)), y0: Math.min(...n.rects.map((q) => q.y0)), x1: Math.max(...n.rects.map((q) => q.x1)), y1: Math.max(...n.rects.map((q) => q.y1)) };
    const inside = wr.reduce((a, q) => a + Math.max(0, Math.min(q.x1, b.x1) - Math.max(q.x0, b.x0)) * Math.max(0, Math.min(q.y1, b.y1) - Math.max(q.y0, b.y0)), 0);
    if (inside >= BAD_KERBE_SHARE * wa) return true;
  }
  return false;
}

const LIVING: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE']);

/** Violated design rules of a unit layout (sorted as FX2_RULES). */
export function designFlags(rooms: readonly DesignRoom[], params: UnitParams, zimmer: number): Fx2Rule[] {
  const out = new Set<Fx2Rule>();
  const maxOf = (t: RoomType) => rooms.filter((r) => r.type === t).reduce((m, r) => Math.max(m, r.area), 0);
  const living = rooms.filter((r) => LIVING.has(r.type)).reduce((m, r) => Math.max(m, r.area), 0);
  const diele = maxOf('DIELE');
  if (living > 0 && diele > 0) {
    const t = params.room('DIELE', zimmer).targetA;
    if (diele >= living) out.add('dieleOverLiving');
    if (diele >= living || diele > Math.max(DIELE_TARGET_FACTOR * t, DIELE_LIVING_SHARE * living)) out.add('diele');
  }
  const sl = maxOf('SCHLAFEN');
  const zm = maxOf('ZIMMER');
  const zFree = ZIMMER_FREE_M2 * 1e6;
  if ((sl > 0 && zm > sl && zm > zFree) || (sl > 0 && sl > NIGHT_TARGET_FACTOR * params.room('SCHLAFEN', zimmer).targetA)
    || (zm > 0 && zm > Math.max(zFree, NIGHT_TARGET_FACTOR * params.room('ZIMMER', zimmer).targetA))) out.add('hier');
  for (const r of rooms) {
    const wet = r.type === 'BAD' || r.type === 'WC' || r.tag === HWR_TAG;
    if (wet && r.dayFacade > 0) out.add('wetDay');
    if ((r.type === 'BAD' || r.type === 'WC') && cutIntoNight(r, rooms)) out.add('badKerbe');
    if (r.tag === HWR_TAG && cutIntoNight(r, rooms)) out.add('hwrKerbe');
    if (r.tag === HWR_TAG && params.options.storage.enabled) {
      const cap = Math.max(HWR_CAP_MIN_M2, HWR_TARGET_FACTOR * params.options.storage.targetM2) * 1e6;
      if (r.area > cap || r.aspect > HWR_MAX_ASPECT + 1e-9) out.add('hwr');
    }
  }
  return FX2_RULES.filter((k) => out.has(k));
}

/** Adds the flags to cost terms (value 0: they rank lexicographically, not by cost). */
export function addDesignFlags(terms: CostTerms, flags: readonly Fx2Rule[]): void {
  for (const f of flags) terms[`${FX2}${f}`] = terms[`${FX2}${f}`] ?? 0;
}

/** Flags present in cost terms. */
export function flagsOf(terms: CostTerms | undefined): Fx2Rule[] {
  if (!terms) return [];
  return FX2_RULES.filter((k) => terms[`${FX2}${k}`] !== undefined);
}

/** Pattern path: the bath has no shaft contact (C-H8 soft term) – zone search: cost term 'wetNotAtShaft'. */
export const WET_OFF_SHAFT = 'wetOffShaft';
/** Wet room / kitchen beyond the shaft reach (C-H8): it needs a shaft of its own – a cost (Nutzer 03.11.2026). [ANNAHME BKG-H] */
export const SHAFT_FAR_COST = 0.3;
/** Kostenterm: Nassraum/Küche außerhalb der Schachtreichweite (zones.ts, derive.ts; C-H8). */
export const SHAFT_FAR_TERM = 'shaftFar';
/** Kostenterm: Bad mit eigenem Schacht (derive.ts, = intents.ts OWN_SHAFT). */
export const OWN_SHAFT_TERM = 'ownShaft';
/** Zone search: the bath shares no wall with a shaft of the slot (was hard in tiers 0–2, 3 in tier 3). [ANNAHME BKG-H] */
export const WET_OFF_COST = 1;

/**
 * Lexicographic drop over items with design flags: rule by rule (FX2_RULES order), the items with the flag go when an
 * item without it remains; last (Nutzer 03.11.2026: „Schächte schwächer gewichten“ – was first, before every design
 * flag), among the remaining items those with the bath off the shaft go when one with the bath at the shaft remains.
 * Stable; returns a new array.
 */
export function dropFlagged<T>(items: readonly T[], termsOf: (x: T) => CostTerms | undefined): T[] {
  let cur = [...items];
  const wetOff = (x: T) => termsOf(x)?.[WET_OFF_SHAFT] !== undefined || termsOf(x)?.['wetNotAtShaft'] !== undefined;
  for (const k of FX2_RULES) {
    const key = `${FX2}${k}`;
    const without = cur.filter((x) => termsOf(x)?.[key] === undefined);
    if (without.length && without.length < cur.length) cur = without;
  }
  const atShaft = cur.filter((x) => !wetOff(x));
  if (atShaft.length && atShaft.length < cur.length) {
    // Regelwerk Umweltfaktoren (UMW-L1 vor D5): ein Grundriss mit Bad abseits des Schachts bleibt, wenn er bei ruhiger
    // Fassade der Wohnung deutlich weniger Schlafraumlärm hat als jeder mit Bad am Schacht (Leipziger 1, B2: beide
    // Schlafräume zur Straße, weil nur so das Bad am Kernschacht lag). Begrenzt auf Bäder in Reichweite eines Schachts
    // (kein 'shaftFar', kein eigener Schacht 'ownShaft'): die Leitung bleibt kurz, ein neuer Schacht entsteht dafür nie
    const noise = (x: T) => termsOf(x)?.[NOISE_QUIET_TERM] ?? 0;
    const inReach = (x: T) => termsOf(x)?.[SHAFT_FAR_TERM] === undefined && termsOf(x)?.[OWN_SHAFT_TERM] === undefined;
    const best = Math.min(...atShaft.map(noise));
    cur = cur.filter((x) => !wetOff(x) || (inReach(x) && noise(x) <= best - NOISE_BEFORE_SHAFT));
  }
  return cur;
}
