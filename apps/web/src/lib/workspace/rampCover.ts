// Überbaute Rampe der Tiefgarage (Nutzer 13.12.2026: „Liegt eine Rampe unter dem Gebäude, kann sie ab einer entsprechenden Länge bzw.
// lichten Höhe auch gedeckelt sein, was sich im EG-Grundriss entsprechend abbilden sollte“).
//
// Planungswerte (Recherche 13.12.2026):
// - lichte Höhe mindestens 2,00 m (M-GarVO 2022 § 6, „auch unter Unterzügen, Lüftungsleitungen“); geplant wird 2,10 m – die übliche
//   Durchfahrtshöhe mit 10 cm Reserve (Eger, Handbuch Garagenplanung). Barrierefreie Wege 2,20 m, Rampen an Kuppe und Wanne
//   empfohlen 2,30 m (bauforumstahl) – die Decke beginnt erst hinter der Kuppe, dort gilt 2,10 m.
// - Neigung höchstens 15 % (M-GarVO § 4 Abs. 1); die Rampe des Generators hat 1:7 ≈ 14,3 % (RAMP_SLOPE).
// - Kuppe ab 8 % Neigungswechsel abgeflacht: halbe Neigung über 1,50 m (EAR 05, Bild 4.5-6).
// - vor der Rampe 3 m Aufstellfläche ≤ 5 % (M-GarVO § 4 Abs. 2) – außerhalb der Garage, nicht Teil der Rampe hier.
// - Decke über der Rampe: Rohdecke, Dämmung und EG-Fußboden zusammen 0,45 m; EG-Fußboden 0,30 m über Gelände am Portal.
//
// Die Fahrbahn muss unter der Deckenunterkante um Δh = lichte Höhe + Decke − EG über Gelände abgesenkt sein (2,10 + 0,45 − 0,30 = 2,25 m).
// Bei 1:7 mit abgeflachter Kuppe ist das 1,50 + (2,25 − 1,50 · s/2) / s ≈ 16,5 m hinter dem Portal erreicht: bis dahin bleibt die Rampe
// offen (keine EG-Decke, Rampenöffnung), dahinter darf das Gebäude sie überdecken.
import { RAMP_SLOPE } from '@plotra/engine/garage';
import type { P, Ring } from './floorPlan';

export const RAMP_CLEAR_HEIGHT_M = 2.1;
export const RAMP_SLAB_M = 0.45;
export const GROUND_FLOOR_ABOVE_GRADE_M = 0.3;
export const RAMP_CREST_M = 1.5;

/** Abstand vom Portal (m), ab dem die EG-Decke über der Rampe beginnen darf; `slope` = Neigung als Verhältnis (1:7 → 1/7) */
export function rampCoverFrom(slope = 1 / RAMP_SLOPE): number {
  const drop = RAMP_CLEAR_HEIGHT_M + RAMP_SLAB_M - GROUND_FLOOR_ABOVE_GRADE_M;
  const crestDrop = RAMP_CREST_M * (slope / 2);
  return RAMP_CREST_M + Math.max(0, drop - crestDrop) / slope;
}

/**
 * Rampe (Punkte 0–1 Portal auf Geländehöhe, 2–3 Mündung im UG) geteilt in den offenen Teil bis zum Deckenbeginn und den überbaubaren
 * Teil dahinter (null, wenn die Rampe kürzer ist); `cut` = Linie des Deckenbeginns
 */
export function rampSections(ramp: Ring, slope = 1 / RAMP_SLOPE): { open: Ring; covered: Ring | null; cut: [P, P] | null } {
  if (ramp.length !== 4) return { open: ramp, covered: null, cut: null };
  const [r0, r1, r2, r3] = ramp as [P, P, P, P];
  const m0: P = [(r0[0] + r1[0]) / 2, (r0[1] + r1[1]) / 2];
  const m1: P = [(r2[0] + r3[0]) / 2, (r2[1] + r3[1]) / 2];
  const L = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
  const x = rampCoverFrom(slope);
  if (!(L > x + 0.1)) return { open: ramp, covered: null, cut: null };
  const k = x / L;
  const lerp = (a: P, b: P): P => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const c1 = lerp(r1, r2), c0 = lerp(r0, r3);
  return { open: [r0, r1, c1, c0], covered: [c0, c1, r2, r3], cut: [c0, c1] };
}
