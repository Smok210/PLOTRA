import { clamp01 } from './util';

/** Kind of wet point for the shaft term (AP-6): sanitary rooms (BAD, WC), kitchens, HWR (washing machine). */
export type ShaftPointKind = 'sanitary' | 'kitchen' | 'hwr';

/** A wet point with its distance to the nearest (own) shaft in metres; a bare number is a sanitary room. */
export type ShaftPoint = number | { d: number; kind: ShaftPointKind };

/**
 * Distance bands [full, zero] in metres per kind (datensaetze-integration §1.3 Stufe 1, AP-6; ANNAHME on FAKT):
 * - sanitary: full at d ≤ 0,5 m, 0 from 2,0 m. SD v3 (research/derived/priors.json → wet, room polygon → shaft
 *   ≥ 0,30 m², floors with shaft): BAD p50 0,12 m, 69 % ≤ 0,5 m (base rate ZIMMER/SCHLAFEN 20 %); WC 58 % ≤ 0,5 m.
 *   "0 from 2 m" scores the ≈ 25 % of real baths beyond p75 (2,4 m) with 0 – deliberate (D5: bath at shaft ≥ 65 %);
 *   C-H8 (WC 4 m / sink 6 m) stays the hard limit.
 * - kitchen: full at d ≤ 2,0 m (SD v3 KUECHE p50 1,7–2,0 m), 0 at 6,0 m (= design.shaftMaxDist.sink, C-H8).
 * - hwr: like the kitchen; 6,0 m = rules.json storage.hwr.shaftMaxDist (EV-HWR).
 */
export const SHAFT_BANDS: Readonly<Record<ShaftPointKind, readonly [number, number]>> = {
  sanitary: [0.5, 2.0],
  kitchen: [2.0, 6.0],
  hwr: [2.0, 6.0],
};

/** Score of one wet point: 1 up to the full distance, linear to 0 at the zero distance. */
export function shaftPointScore(dM: number, kind: ShaftPointKind = 'sanitary'): number {
  const [full, zero] = SHAFT_BANDS[kind];
  if (!(dM > full)) return 1;
  return clamp01((zero - dM) / (zero - full));
}

/** EV-17 (AP-6): mean point score over wet points, +0,1 if bath and kitchen share a shaft (cap 1); none ⇒ 1. */
export function sShaft(points: readonly ShaftPoint[], bathKitchenShareShaft: boolean): number {
  if (!points.length) return 1;
  const m = points.reduce<number>((a, p) => a + (typeof p === 'number' ? shaftPointScore(p) : shaftPointScore(p.d, p.kind)), 0) / points.length;
  return clamp01(m + (bathKitchenShareShaft ? 0.1 : 0));
}
