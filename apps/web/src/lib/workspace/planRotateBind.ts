// Drehmodus für Möbel (Dok. 57, Folgeauftrag „Drehen“): Kandidatenrichtungen für den Winkelfang und die Lage nach dem Drehen.
// Die Zustandsmaschine (planRotate.ts) und der Winkelfang (planSnap.snapAngle) sind bauteilunabhängig; hier steht nur, was
// Möbel betrifft. Die Lage geht wie beim Ziehen über placeFurniture (Wandbänder hart, kein Flächenfang).

import { fpModelToBuilding, type FpModel, type FpModelFurniture, type FpModelPt, type PtM } from './floorPlanDto';
import { fitRotatedInRoom, furnitureBack, furnitureRect, placeFurniture, type FurniturePlacement } from './planEdit';
import { closestOnSegment, type AngleCandidate, type SnapKind } from './planSnap';
import { normDelta, rotatePoint } from './planRotate';
import type { PlanOp } from './planEditTypes';

/**
 * Was gedreht wird (Möbel, Wand – E3): Standard-Drehpunkt, Ausgangsrichtung, Fangperiode, Kandidaten für den Winkelfang und die
 * Operation zu einer Drehung. Wände drehen um ein Ende (`fixedPivot`; B wechselt das Ende über `swap`).
 */
export interface RotateSubject {
  center: FpModelPt;
  /** Richtung des Bauteils beim Start (Grad, Modellrahmen) */
  base: number;
  /** Fangperiode: 90 = parallel oder rechtwinklig */
  period: number;
  fixedPivot?: boolean;
  candidates(pivot: FpModelPt): AngleCandidate[];
  op(delta: number, pivot: FpModelPt): PlanOp | null;
  /** Wand: Lage des freien Endes nach der Drehung (für die Vorschau), null wenn es dort nicht hinkann */
  endAt?(delta: number): FpModelPt | null;
  swap?(): RotateSubject | null;
}

/** Wände und Möbel in dieser Entfernung (m, ab Drehpunkt bzw. Möbelmitte) zählen für den Winkelfang */
export const ROTATE_REACH_M = 3;

const degOf = (a: readonly number[], b: readonly number[]): number => (Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) * 180) / Math.PI;

/** Mitte eines Möbels (Modellrahmen) */
export function furnitureCenter(part: FpModel, f: FpModelFurniture): FpModelPt | null {
  const r = furnitureRect(part, f);
  return r ? [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2] : null;
}

/**
 * Kandidaten für den Winkelfang beim Drehen eines Möbels: Richtungen der Wände in Reichweite (Außenwände als Fassadenwinkel,
 * sonst parallel/rechtwinklig; die Bezugswand bevorzugt) und der anderen Möbel in Reichweite (ohne die eigene Gruppe).
 */
export function furnitureAngleCandidates(part: FpModel, f: FpModelFurniture, at: FpModelPt, reach = ROTATE_REACH_M): AngleCandidate[] {
  const out: AngleCandidate[] = [];
  const key = f.group ?? f.id;
  for (const w of part.walls) {
    if (w.kind === 'virtuell' || Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) < 1e-6) continue;
    const isRef = w.id === f.refWallId;
    if (!isRef && closestOnSegment(at, w.a, w.b).d - w.thickness / 2 > reach) continue;
    const kind: SnapKind = w.kind === 'aussen' ? 'angle' : 'parallel';
    out.push({ deg: degOf(w.a, w.b), kind, ref: { a: w.a, b: w.b }, bias: isRef ? 0.8 : 1 });
  }
  for (const o of part.furniture) {
    if (o.id === f.id || (o.group ?? o.id) === key || o.group === f.id) continue;
    const r = furnitureRect(part, o);
    if (!r) continue;
    const c: FpModelPt = [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2];
    if (Math.hypot(c[0] - at[0], c[1] - at[1]) > reach) continue;
    // Kante entlang der Möbellänge als Bezug
    out.push({ deg: o.rotation, kind: 'parallel', ref: { a: r[0]!, b: r[1]! }, bias: 1.1 });
  }
  return out;
}

/** Lage des Möbels nach Drehung um `deg` um den Drehpunkt `pivot` (Modellrahmen) */
export function rotateFurnitureAbout(part: FpModel, f: FpModelFurniture, pivot: FpModelPt, deg: number, rooms?: readonly (readonly PtM[])[]): FurniturePlacement | null {
  const c0 = furnitureCenter(part, f);
  if (!c0 || !furnitureBack(part, f)) return null;
  const c1 = rotatePoint(c0, pivot, deg);
  const rot = f.rotation + deg;
  const r1 = (rot * Math.PI) / 180;
  const back: FpModelPt = [c1[0] + Math.sin(r1) * (f.d / 2), c1[1] - Math.cos(r1) * (f.d / 2)];
  // ganz im Raum: sonst zum nächsten Platz gerückt (fitRotatedInRoom)
  return fitRotatedInRoom(part, f, placeFurniture(part, f, back, rot, { faceSnap: false }), rooms);
}

/** Möbel als Drehgegenstand: um die Mitte, Fang parallel/rechtwinklig zu Wänden und Möbeln in Reichweite */
export function furnitureSubject(part: FpModel, f: FpModelFurniture, rooms?: readonly (readonly PtM[])[]): RotateSubject | null {
  const c = furnitureCenter(part, f);
  if (!c) return null;
  return {
    center: c,
    base: f.rotation,
    period: 90,
    candidates: (pivot) => furnitureAngleCandidates(part, f, pivot),
    op: (delta, pivot) => {
      const pl = rotateFurnitureAbout(part, f, pivot, delta, rooms);
      return pl ? { op: 'furniture.move', id: f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId } : null;
    }
  };
}

/** Drehgriff: vor der Vorderkante des Möbels, `gap` Modellmeter von ihr entfernt */
export function furnitureRotateHandle(part: FpModel, f: FpModelFurniture, gap: number): FpModelPt | null {
  const c = furnitureCenter(part, f);
  if (!c) return null;
  const r = (f.rotation * Math.PI) / 180;
  const k = f.d / 2 + gap;
  return [c[0] - Math.sin(r) * k, c[1] + Math.cos(r) * k];
}

/** Hilfslinie vom Drehpunkt zum nächsten Punkt des Bezugsobjekts (gebäudelokal), dazu das Bezugsobjekt selbst */
export function angleGuides(part: FpModel, pivot: FpModelPt, cand: AngleCandidate | null): { a: { x: number; y: number }; b: { x: number; y: number } }[] {
  if (!cand?.ref) return [];
  const B = (p: readonly number[]) => fpModelToBuilding(part.frame, [p[0]!, p[1]!]);
  const q = closestOnSegment(pivot, cand.ref.a, cand.ref.b).q;
  return [{ a: B(cand.ref.a), b: B(cand.ref.b) }, { a: B(pivot), b: B(q) }];
}

/** Drehung, die zu einem eingetippten Ansichtswinkel führt (`toModelDeg` rechnet Ansicht → Modell) */
export const deltaForAngle = (base: number, modelDeg: number): number => normDelta(modelDeg - base);
