// Drehmodus des Grundriss-Editors (Klick – Bewegen – Klick), unabhängig vom Bauteiltyp: Möbel heute, Wände mit E2/E3.
// Ablauf wie „Drehen“ im CAD: optional erst den Drehpunkt (Basispunkt) klicken, dann folgt der Winkel der Zeigerbewegung um den
// Drehpunkt; ein Klick übernimmt, Esc bricht ab. Der Winkel wird absolut gefangen (Bauteilrichtung = Ausgangswinkel + Drehung),
// den Fang liefert der Aufrufer (planSnap.snapAngle mit Kandidaten). Reine Funktionen, keine Svelte-Abhängigkeit.

import { roundDeg, type AngleSnapResult } from './planSnap';

export type RotatePt = readonly [number, number];
export interface RotateState {
  /** 'pivot': nächster Klick setzt den Drehpunkt; 'angle': Zeiger bestimmt den Winkel */
  phase: 'pivot' | 'angle';
  pivot: [number, number];
  /** Drehwinkel des Bauteils beim Start (Grad) */
  base: number;
  /** Bezugsstrahl: Zeigerlage, ab der gedreht wird (null bis der Zeiger weit genug vom Drehpunkt ist) */
  ref: [number, number] | null;
  /** letzte Zeigerlage */
  pointer: [number, number] | null;
  /** Drehung gegenüber dem Start (Grad, −180 < delta ≤ 180) */
  delta: number;
  /** Ergebnis des Winkelfangs (für Symbol und Hilfslinie) */
  snap: AngleSnapResult | null;
  /** getippter Winkel: der Zeiger ändert ihn nicht mehr */
  typed: boolean;
}

/** Winkelfang: absoluter Winkel → gefangener Winkel; ohne Fang frei auf 0,1° */
export type AngleSnapper = (absDeg: number) => AngleSnapResult;
const free: AngleSnapper = (d) => ({ deg: roundDeg(d), kind: null, cand: null });

/** Drehung normieren auf (−180, 180] */
export const normDelta = (d: number): number => { const x = ((((d + 180) % 360) + 360) % 360) - 180; return x === -180 ? 180 : Math.round(x * 1e6) / 1e6; };
const angleOf = (p: RotatePt, o: RotatePt): number => (Math.atan2(p[1] - o[1], p[0] - o[0]) * 180) / Math.PI;

/**
 * Drehen beginnen: um `center` (Standard-Drehpunkt) oder – mit `pickPivot` – erst Drehpunkt wählen. `start` ist die Zeigerlage
 * beim Start (Griff); sie wird Bezugsstrahl, wenn sie weit genug vom Drehpunkt liegt.
 */
export function rotateStart(center: RotatePt, base: number, opts: { pickPivot?: boolean; start?: RotatePt | null; minR?: number } = {}): RotateState {
  const s: RotateState = { phase: opts.pickPivot ? 'pivot' : 'angle', pivot: [center[0], center[1]], base, ref: null, pointer: null, delta: 0, snap: null, typed: false };
  if (!opts.pickPivot && opts.start && Math.hypot(opts.start[0] - center[0], opts.start[1] - center[1]) >= (opts.minR ?? 0)) s.ref = [opts.start[0], opts.start[1]];
  return s;
}

/** Zeiger bewegt: im Winkelschritt Drehung aus dem Strahl Drehpunkt → Zeiger gegen den Bezugsstrahl, gefangen */
export function rotatePointer(s: RotateState, p: RotatePt, snap: AngleSnapper = free, minR = 0): RotateState {
  const pointer: [number, number] = [p[0], p[1]];
  if (s.phase === 'pivot' || s.typed) return { ...s, pointer };
  if (Math.hypot(p[0] - s.pivot[0], p[1] - s.pivot[1]) < Math.max(minR, 1e-9)) return { ...s, pointer };
  if (!s.ref) return { ...s, pointer, ref: pointer, delta: 0, snap: null };
  const raw = angleOf(p, s.pivot) - angleOf(s.ref, s.pivot);
  const r = snap(s.base + raw);
  return { ...s, pointer, delta: normDelta(r.deg - s.base), snap: r.kind ? r : null };
}

/** Klick: im Drehpunkt-Schritt Drehpunkt setzen; im Winkelschritt übernehmen (`commit` = Drehung in Grad) */
export function rotateClick(s: RotateState, p: RotatePt, snap: AngleSnapper = free, minR = 0): { state: RotateState | null; commit: number | null } {
  if (s.phase === 'pivot') return { state: { ...s, phase: 'angle', pivot: [p[0], p[1]], ref: null, pointer: [p[0], p[1]], delta: 0, snap: null }, commit: null };
  const t = rotatePointer(s, p, snap, minR);
  return { state: null, commit: t.delta };
}

/** Drehpunkt neu wählen (Taste B bzw. Knopf): zurück in den Drehpunkt-Schritt */
export const rotatePickPivot = (s: RotateState): RotateState => ({ ...s, phase: 'pivot', ref: null, delta: 0, snap: null, typed: false });

/** Drehung eintippen (Grad): gilt bis zum Übernehmen */
export const rotateTyped = (s: RotateState, delta: number): RotateState => ({ ...s, phase: 'angle', delta: normDelta(roundDeg(delta)), snap: null, typed: true });

/** um einen festen Schritt weiterdrehen (Taste R im Drehmodus: 90°) */
export const rotateStep = (s: RotateState, step: number): RotateState => ({ ...s, phase: 'angle', delta: normDelta(s.delta + step), snap: null, typed: true });

/** Punkt q um den Drehpunkt um `deg` drehen */
export function rotatePoint(q: RotatePt, pivot: RotatePt, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
  const x = q[0] - pivot[0], y = q[1] - pivot[1];
  return [pivot[0] + c * x - sn * y, pivot[1] + sn * x + c * y];
}
