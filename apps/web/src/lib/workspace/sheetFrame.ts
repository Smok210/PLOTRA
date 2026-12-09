// Gemeinsamer Blattrahmen der Geschosspläne und des UG-Plans (Nutzer 20.11.2026: „das UG an der exakt gleichen Stelle wie die
// oberirdischen Geschosse“): Ausrichtung nach dem Umriss des untersten Wohngeschosses, Ausschnitt über die Umrisse aller Geschosse
// und die Tiefgaragen unter dem Gebäude. Beim Wechsel des Geschosses bleibt das Gebäude so an derselben Stelle des Blatts.
import type { BuildingObject, PlotraObject } from '../types';
import { extractFloor, unitFloors, type Ring } from './floorPlan';
import { basementFrameRings } from './basementPlan';
import { worldOf } from '@plotra/engine/basement';

export interface SheetFrame {
  /** Ring, nach dessen längster Kante das Blatt ausgerichtet wird (sheetAngle) */
  angleRing: Ring | undefined;
  /** Ringe, deren Hüllrechteck den Ausschnitt bestimmt (gebäudelokal) */
  rings: Ring[];
}

const cache = new WeakMap<object, { objects: readonly PlotraObject[]; detailing: unknown; v: SheetFrame }>();

export function sheetFrame(b: BuildingObject, objects: readonly PlotraObject[]): SheetFrame {
  const c = cache.get(b);
  if (c && c.objects === objects && c.detailing === b.detailing) return c.v;
  const floors = unitFloors(b);
  const plans = floors.map((f) => extractFloor(b, f)).filter((x): x is NonNullable<typeof x> => !!x);
  const v: SheetFrame = { angleRing: plans[0]?.outline[0], rings: [...plans.flatMap((p) => p.outline), ...basementFrameRings(b, objects)] };
  cache.set(b, { objects, detailing: b.detailing, v });
  return v;
}

/**
 * Gemeinsamer Ausschnitt der Übersicht aller Häuser (Nutzer 09.12.2026: „EG und UG in der Ansicht Alle Häuser exakt an der gleichen
 * Position wie die Obergeschosse“): die Rahmenringe jedes Hauses (Umrisse aller Geschosse und Tiefgaragen darunter) in Weltlage
 * (x, y; das Blatt zeichnet x, −y). Obergeschoss-, EG- und UG-Übersicht nehmen dieselben Ringe, so bleibt der Ausschnitt beim
 * Geschosswechsel gleich.
 */
export function overviewFrameRings(buildings: readonly BuildingObject[], objects: readonly PlotraObject[]): Ring[] {
  return buildings.flatMap((b) => {
    const w = worldOf(b as never);
    return sheetFrame(b, objects).rings.map((r) => r.map(([x, y]) => { const p = w({ x, y }); return [p.x, p.y] as [number, number]; }));
  });
}
