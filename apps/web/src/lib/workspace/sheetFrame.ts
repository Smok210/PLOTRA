// Gemeinsamer Blattrahmen der Geschosspläne und des UG-Plans (Nutzer 20.11.2026: „das UG an der exakt gleichen Stelle wie die
// oberirdischen Geschosse“): Ausrichtung nach dem Umriss des untersten Wohngeschosses, Ausschnitt über die Umrisse aller Geschosse
// und die Tiefgaragen unter dem Gebäude. Beim Wechsel des Geschosses bleibt das Gebäude so an derselben Stelle des Blatts.
import type { BuildingObject, PlotraObject } from '../types';
import { extractFloor, unitFloors, type Ring } from './floorPlan';
import { basementFrameRings, garageIdUnder } from './basementPlan';
import { localOf, worldOf } from '@plotra/engine/basement';

export interface SheetFrame {
  /** Ring, nach dessen längster Kante das Blatt ausgerichtet wird (sheetAngle) */
  angleRing: Ring | undefined;
  /** Ringe, deren Hüllrechteck den Ausschnitt bestimmt (gebäudelokal) */
  rings: Ring[];
}

const cache = new WeakMap<object, { objects: readonly PlotraObject[]; detailing: unknown; v: SheetFrame }>();

function ownFrame(b: BuildingObject, objects: readonly PlotraObject[]): SheetFrame {
  const floors = unitFloors(b);
  const plans = floors.map((f) => extractFloor(b, f)).filter((x): x is NonNullable<typeof x> => !!x);
  return { angleRing: plans[0]?.outline[0], rings: [...plans.flatMap((p) => p.outline), ...basementFrameRings(b, objects)] };
}

/**
 * Rahmen eines Hauses. Häuser über derselben Tiefgarage teilen ihn (Nutzer 10.12.2026: „Das UG wird je nachdem, welches Haus man
 * ausgewählt hat, an einer anderen Stelle angezeigt“): Ausrichtung nach dem ersten Haus über der Garage, Ausschnitt über die Rahmen
 * aller – die Garage steht so in jedem Haus an derselben Stelle des Blatts.
 */
export function sheetFrame(b: BuildingObject, objects: readonly PlotraObject[]): SheetFrame {
  const c = cache.get(b);
  if (c && c.objects === objects && c.detailing === b.detailing) return c.v;
  const g = garageIdUnder(b, objects);
  const mates = g ? (objects.filter((o) => o.type === 'building' && o.properties?.isVisible !== false && garageIdUnder(o as BuildingObject, objects) === g) as BuildingObject[]) : [];
  let v: SheetFrame;
  if (mates.length > 1) {
    const l = localOf(b as never);
    const toB = (o: BuildingObject, r: Ring): Ring => {
      if (o.id === b.id) return r;
      const w = worldOf(o as never);
      return r.map(([x, y]) => l(w({ x, y })) as [number, number]);
    };
    const fr = mates.map((o) => ({ o, f: ownFrame(o, objects) }));
    const first = fr[0]!;
    v = { angleRing: first.f.angleRing ? toB(first.o, first.f.angleRing) : undefined, rings: fr.flatMap(({ o, f }) => f.rings.map((r) => toB(o, r))) };
  } else v = ownFrame(b, objects);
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
    return ownFrame(b, objects).rings.map((r) => r.map(([x, y]) => { const p = w({ x, y }); return [p.x, p.y] as [number, number]; }));
  });
}
