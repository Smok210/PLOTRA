// Rampe der Tiefgarage mit den Kernen des UG-Plans (Nutzer 11.12.2026: „Die Rampe ist so gelegt worden, dass sie ein Treppenhaus
// durchquert und etwas unter dem Gebäude herausschaut … Mache die Rampe beweglich, sodass sie auch selber platziert werden kann im
// Editor“). Die Generierung legt die Rampe mit den Kernen der Baukörper; der UG-Plan zeigt die Treppenräume aus den Grundrissen
// (garageCoresOf) – Ziehen, Neuwahl und Prüfung rechnen deshalb mit diesen.
import { garageRampSite } from '@plotra/engine/basement';
import { bestRamp, convexOverlap, garageSizeProps, rampBentFollow, rampFollow, type BendSpec, type GarageProps } from '@plotra/engine/garage';
import type { ParkingObject, Point2, PlotraObject } from '../types';
import { transformPoints } from '../util/geo';
import { toLocalPoint } from './complexes';
import { plannedGarageLayout, streetEdgesOf } from './parkingLayout';

export type RampSite = { outline: Point2[]; cores: Point2[][]; buildings: Point2[][]; width: number; props: GarageProps; streets: ReturnType<typeof streetEdgesOf>; /** Fahrgassen der jetzigen Aufstellung (Mündung der Rampe) */ drives: Point2[][] };

/** Rampenbreite wie beim Ziehen in der Karte: die Fahrgasse, mindestens 5,5 m */
export const rampWidthOf = (o: ParkingObject): number => Math.max(garageSizeProps(o.properties).aisleWidth ?? 6.5, 5.5);

export function rampSiteOf(o: ParkingObject, objects: readonly PlotraObject[]): RampSite | null {
  const s = garageRampSite(o as never, objects as never);
  if (!s) return null;
  const g = o.properties.garage!;
  return {
    ...s,
    width: rampWidthOf(o),
    props: { ...garageSizeProps(o.properties), arrangement: g.arrangement ?? null, land: g.land ?? null, maxSpotsPerRow: o.properties.maxSpotsPerRow ?? null, spotAngle: g.angle ?? null },
    streets: streetEdgesOf(objects),
    drives: plannedGarageLayout(o).drives ?? []
  };
}

/** gespeicherte Rampe in Weltkoordinaten (null ohne Rampe) */
export function storedRamp(o: ParkingObject): Point2[] | null {
  const r = o.properties.garage?.ramp;
  return r && r.length === 4 ? transformPoints(r, o.transformation) : null;
}

/** Rampe (Welt) → Garagenkoordinaten, wie sie gespeichert wird */
export const rampToLocal = (o: ParkingObject, ramp: readonly Point2[]): Point2[] => ramp.map((q) => { const l = toLocalPoint(q, o.transformation); return { x: +l.x.toFixed(3), y: +l.y.toFixed(3) }; });

/** schneidet die gespeicherte Rampe einen Treppenraum des UG-Plans? */
export function rampHitsCore(o: ParkingObject, objects: readonly PlotraObject[]): boolean {
  const r = storedRamp(o);
  if (!r) return false;
  const s = garageRampSite(o as never, objects as never);
  return !!s && s.cores.some((k) => k.length >= 3 && convexOverlap(r, k, 0.05));
}

/** neue Rampenlage mit den Kernen des UG-Plans (schnelle Schätzung der Engine), null wenn keine geht */
export function autoRampOf(o: ParkingObject, objects: readonly PlotraObject[], fast = true): { ramp: Point2[]; spots: number } | null {
  const s = rampSiteOf(o, objects);
  if (!s) return null;
  const r = bestRamp(s.outline, s.cores, s.streets, s.props, 8, fast, s.buildings);
  return r.ramp ? { ramp: r.ramp, spots: r.spots } : null;
}

/** Rampenlage am Zeiger `p` (Welt) */
export function followRamp(s: RampSite, p: Point2) {
  return rampFollow(s.outline, s.cores, p, s.width, s.streets, s.buildings);
}

/**
 * Bogen einer gebogenen Rampe (Garagenkoordinaten), null ohne Bogen oder wenn er nicht mehr an das gerade Stück anschließt (eine
 * neu gelegte gerade Rampe – Automatik, Kernausweichen – lässt einen alten Bogen stehen; er gilt dann nicht)
 */
export function rampBendOf(g: { ramp: readonly Point2[] | null; rampBend?: readonly Point2[] | null } | undefined): Point2[] | null {
  const r = g?.ramp, b = g?.rampBend;
  if (!r || r.length !== 4 || !b || b.length < 6 || b.length % 2) return null;
  const n = b.length / 2;
  const near = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y) < 0.02;
  return near(b[n - 1]!, r[0]!) && near(b[n]!, r[1]!) ? [...b] : null;
}

/** gebogene Rampe am Zeiger `p` (Welt) */
export function followBentRamp(s: RampSite, p: Point2, spec?: BendSpec) {
  return rampBentFollow(s.outline, s.cores, p, s.width, s.streets, spec, s.buildings, s.drives, s.props.aisleWidth ?? 6.5);
}
