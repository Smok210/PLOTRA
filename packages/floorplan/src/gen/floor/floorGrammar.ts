/**
 * S3 – Erschließungsgrammatik (architektur-generator §4.4). Productions are data: guard, right-hand side, Regelwerk
 * refs and a German reason that goes into the skeleton trace. skeleton.ts applies them per arm / joint / point.
 *
 * Implemented right-hand sides: Laubengang, Bay → Z2 | Z3, Gelenk → Eck-/Kopfwohnung (joint merged into one arm),
 * Punkt → Zentralkern · Slot(Ecke)^4.
 * TODO(arch §4.4): Z2Kopf (end unit wrapping the gable), EckKern in the joint and inner cores with RWA (Kernlage
 * 'inside') are not generated yet; Einspänner/Vierspänner/Mittelgang are Phase 2.
 */
import type { Arm, JointCell, MixTarget, PlateContext, PrecheckResult, ProfileView } from '@/model';
import { toM } from '@/core';
import { roomsOf } from './util';

export interface FloorGuardCtx { arm?: Arm; joint?: JointCell; plate: PlateContext; pre: PrecheckResult; P: ProfileView; mix: MixTarget[]; /** Teilung verlangt den Mittelgang (Dok. 63) */ anchoredMittelgang?: boolean }

export interface FloorProduction {
  id: string;
  lhs: 'Arm' | 'Bay' | 'Joint' | 'Point';
  guard: (ctx: FloorGuardCtx) => boolean;
  rhs: string;
  refs: string[];
  why_de: string;
  penalty?: number;
}

const depthM = (ctx: FloorGuardCtx): number => (ctx.arm ? toM(ctx.arm.depth) : 0);
const hasSmallTypes = (mix: readonly MixTarget[]): boolean => mix.some((m) => m.share > 0 && roomsOf(m.unitType) <= 2);
const hasLargeTypes = (mix: readonly MixTarget[]): boolean => mix.some((m) => m.share > 0 && roomsOf(m.unitType) >= 3);

/**
 * RFC 022 (Nutzer 04.11.2026: „geht nur, wenn Ost- und Westfassade Fenster haben können, nicht im Blockrand“): both arm
 * ends are open facade without the tag 'noWindows'.
 */
function gablesWindowable(ctx: FloorGuardCtx): boolean {
  const arm = ctx.arm;
  if (!arm || !arm.endOpen.lo || !arm.endOpen.hi) return false;
  const ok = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => !ctx.plate.facades.find((f) => f.id === id)?.tags.includes('noWindows'));
  return ok(arm.facades.endLo) && ok(arm.facades.endHi);
}

export const FLOOR_PRODUCTIONS: readonly FloorProduction[] = [
  {
    id: 'ARM_LAUBENGANG',
    lhs: 'Arm',
    guard: (ctx) => !!ctx.arm && ctx.arm.typologyCandidates.includes('Laubengang'),
    rhs: 'Arm → Laubengang(Galerie an N/lauter Seite) · Kern_LG · Slot^n',
    refs: ['A-08', 'A-14', 'RFC-023'],
    why_de: 'Laubengang (A-14 bis 10 m; tiefer als Laubengang tief nach RFC 023: durchgesteckte Wohnungen, Nebenräume in der Mittelzone, Loggien); Galerie zur Nord- bzw. Lärmseite (A-08)',
  },
  {
    id: 'ARM_BAYS',
    lhs: 'Arm',
    guard: (ctx) => !!ctx.arm && depthM(ctx) > 10 && depthM(ctx) <= 14 && ctx.arm.typologyCandidates.some((t) => t === 'Zweispaenner' || t === 'Dreispaenner' || t === 'Vierspaenner'),
    rhs: 'Arm → Bay^n',
    refs: ['A-02', 'A-14'],
    why_de: 'Spännertypen, weil 10 m < Tiefe ≤ 14 m (A-14)',
  },
  {
    id: 'ARM_BAYS_DEEP',
    lhs: 'Arm',
    guard: (ctx) => !!ctx.arm && depthM(ctx) > 14 && ctx.arm.typologyCandidates.some((t) => t === 'Zweispaenner' || t === 'Dreispaenner' || t === 'Vierspaenner' || t === 'Mittelgang'),
    rhs: 'Arm → Bay^n (ohne Mittelzone)',
    refs: ['A-14'],
    why_de: 'Spännertypen trotz Tiefe > 14 m: Mittelzone erst in Phase 2, daher Abwertung (A-14)',
    penalty: 0.15,
  },
  {
    id: 'BAY_Z2',
    lhs: 'Bay',
    guard: (ctx) => !!ctx.arm && ctx.arm.typologyCandidates.includes('Zweispaenner'),
    rhs: 'Bay → Slot(dual) · Kern · Slot(dual), Hinterzone ∈ {splitBoth, toLeft, toRight}',
    refs: ['A-04'],
    why_de: 'Zweispänner: jede Wohnung hat zwei Fassaden (Querlüftung), geeignet für 2–5 Zimmer (A-04)',
  },
  {
    id: 'BAY_Z3',
    lhs: 'Bay',
    guard: (ctx) =>
      !!ctx.arm &&
      ctx.arm.typologyCandidates.includes('Dreispaenner') &&
      (hasSmallTypes(ctx.mix) || ctx.pre.suggestedTypologies.includes('Dreispaenner') || ctx.arm.endOpen.lo || ctx.arm.endOpen.hi),
    rhs: 'Bay → Slot(dual) · Kern ⊕ Slot(einseitig, ≤ 2 Zi, Gegenfassade) · Slot(dual)',
    refs: ['A-05', 'A-06', 'D-04'],
    why_de: 'Dreispänner: Mittelwohnung einseitig mit ≤ 2 Zimmern zur Gegenfassade des Kerns (A-05, D-04)',
  },
  {
    id: 'BAY_Z4',
    lhs: 'Bay',
    guard: (ctx) => !!ctx.arm && ctx.arm.typologyCandidates.includes('Vierspaenner'),
    rhs: 'Bay → Slot(L, Ende) · Kern ⊕ Gang ⊕ Slot(einseitig, ≤ 2 Zi)² · Slot(L, Ende)',
    refs: ['A-05', 'D-04', 'RFC-018'],
    why_de: 'Vierspänner: Kern an der Fassade, kurzer Gang mit vier Eingängen, zwei durchgesteckte Endwohnungen und zwei einseitige Mittelwohnungen mit ≤ 2 Zimmern zur Gegenfassade (RFC 018 §4, höhere Wohnfläche je Verkehrsfläche)',
  },
  {
    id: 'BAY_MG',
    lhs: 'Bay',
    // Dok. 63: verlangt die Teilung den Mittelgang, auch ohne Fenster an den Giebeln (Abschnitt im langen Riegel: die Endwohnungen
    // sind dann einseitig zur Längsfassade belichtet, die Teilung hat ihre Typen danach gewählt)
    guard: (ctx) => !!ctx.arm && ctx.arm.typologyCandidates.includes('Mittelgang') && (gablesWindowable(ctx) || !!ctx.anchoredMittelgang),
    rhs: 'Bay → Slot(Ecke N)² · Kern ⊕ Flur · Slot(Ecke S)² ⊕ Slot(einseitig S)^m',
    refs: ['A-14', 'D-04', 'RFC-022'],
    why_de: 'Giebelspänner (RFC 022): tiefer Riegel mit Fenstern an beiden Giebeln – Kern an der Nordfassade, kurzer Flur in der Tiefenmitte, Eckwohnungen über Eck zu den Giebeln, einseitige Wohnungen nur nach Süden (keine reinen Nordwohnungen)',
  },
  {
    id: 'JOINT_ECKWOHNUNG',
    lhs: 'Joint',
    guard: (ctx) => !!ctx.joint && ctx.joint.facadeIds.length >= 1,
    rhs: 'Gelenk → EckWohnung | KopfWohnung (Gelenk wird Teil des Armendes)',
    refs: ['A-10', 'A-11'],
    why_de: 'Gelenk als Eck- bzw. Kopfwohnung mit zwei Fassaden am Armende (A-10, A-11)',
  },
  {
    id: 'POINT_ZENTRALKERN',
    lhs: 'Point',
    guard: (ctx) => ctx.plate.shapeClass === 'point',
    rhs: 'Punkt → Zentralkern · Slot(Ecke)^4',
    refs: ['A-03', 'A-06'],
    why_de: 'Punkthaus: Seitenverhältnis 1,0–1,3, Zentralkern mit vier Eckwohnungen und je zwei Fassaden (A-03, A-06)',
  },
];

/** Productions for a left-hand side whose guard holds (declaration order). */
export function applicableProductions(lhs: FloorProduction['lhs'], ctx: FloorGuardCtx): FloorProduction[] {
  return FLOOR_PRODUCTIONS.filter((p) => p.lhs === lhs && p.guard(ctx));
}

/** A-14: Zweispänner preferred for ≥ 3 Zi, Dreispänner for small units (score bonus in the skeleton upper bound). */
export function typologyMixBonus(typology: string, mix: readonly MixTarget[]): number {
  if (typology === 'Zweispaenner') return hasLargeTypes(mix) ? 0.05 : -0.05;
  if (typology === 'Dreispaenner') return hasSmallTypes(mix) ? 0.05 : 0;
  if (typology === 'Vierspaenner') return hasSmallTypes(mix) ? 0.05 : 0;
  if (typology === 'Laubengang') return hasSmallTypes(mix) ? 0.05 : -0.03;
  return 0;
}
