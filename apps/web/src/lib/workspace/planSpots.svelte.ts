// Stellplätze nach dem UG-Grundriss (Nutzer 10.12.2026: „Stellplatzzahl angleichen“): Das UG-Modell (basementModel.ts) legt nur die
// Plätze des Generators an, die wirklich passen – Plätze unter Nebenräumen (auch der Nachbarhäuser) oder solche, die mehr als 1 m an
// Wände und Kerne stoßen, entfallen. Panel, Bilanz und Statistik zählten dagegen die Zahl der Engine (spotsPerLevel) plus die
// Bearbeitungen. Hier die Abweichung je Haus: Plätze im (bearbeiteten) Plan − Plätze laut Engine, je UG-Ebene.
//
// Eine gemeinsame Tiefgarage zeigt jedes Haus darüber ganz; ihre Korrektur zählt nur das erste Haus über ihr (Reihenfolge der
// Objekte); es führt auch ihre Stellplätze – die übrigen Häuser zeigen dessen Stand, ohne die Plätze selbst zu bearbeiten.
import type { BuildingObject, PlotraObject } from '../types';
import { basementPlan, garageIdUnder, type BasementLevel } from './basementPlan';
import { basementPlansOf, basementVariant } from './basementModel';
import { furnitureRect } from './planEdit';
import { localOf, worldOf } from '@plotra/engine/basement';
import type { Ring } from './floorPlan';
import { effectivePlans } from './effectivePlans.svelte';
import { fpModelToBuilding, parseFpModel, type FpModel, type FpVariant } from './floorPlanDto';
import { UG_BLOCK } from './groundBlock';
import { outerWallThickness } from './outerWall';
import { planEditor } from './planEditor.svelte';

/** Stellplätze (Bauteile STELLPLATZ) einer Variante */
export const modelSpots = (v: FpVariant | readonly FpModel[]): number =>
  ('units' in v ? (parseFpModel(v) ?? []) : v).reduce((s, p) => s + p.furniture.filter((f) => f.type === 'STELLPLATZ').length, 0);

/**
 * Haus, das die Stellplätze der gemeinsamen Tiefgarage unter `b` führt (das erste sichtbare Haus über ihr); null, wenn `b` selbst es
 * ist oder keine Garage darunter liegt
 */
export function garageOwner(b: BuildingObject, objects: readonly PlotraObject[]): BuildingObject | null {
  const g = garageIdUnder(b, objects);
  if (!g) return null;
  const first = objects.find((o) => o.type === 'building' && o.properties?.isVisible !== false && garageIdUnder(o as BuildingObject, objects) === g) as BuildingObject | undefined;
  return first && first.id !== b.id ? first : null;
}

/** Stellplätze (Rechtecke, gebäudelokal) im UG-Plan eines Hauses auf Ebene `level`, bearbeitet oder aus dem Modell; null ohne Plan */
function spotRings(o: BuildingObject, objects: readonly PlotraObject[], level: number): { rings: Ring[]; edited: boolean } | null {
  const c = planEditor.committed(o.id, UG_BLOCK + level - 1);
  let parts: readonly FpModel[] | null = c?.res.parts ?? null;
  const edited = !!parts && modelSpots(parts) !== modelSpots(c!.base);
  if (!parts) {
    const u = basementPlansOf(o, objects, (x) => effectivePlans(x), level);
    parts = u ? parseFpModel(u.variants[0]!.variant) : null;
  }
  if (!parts) return null;
  const rings: Ring[] = [];
  for (const p of parts) for (const f of p.furniture) {
    if (f.type !== 'STELLPLATZ') continue;
    const r = furnitureRect(p, f);
    if (r) rings.push(r.map((q) => { const m = fpModelToBuilding(p.frame, q); return [m.x, m.y]; }) as Ring);
  }
  return { rings, edited };
}

/** Stellplätze, die `b` in einer gemeinsamen Tiefgarage vom führenden Haus übernimmt (in `b` lokal); null = `b` führt selbst */
export function sharedSpots(b: BuildingObject, objects: readonly PlotraObject[], level: number): { owner: BuildingObject; rings: Ring[]; edited: boolean } | null {
  const owner = garageOwner(b, objects);
  if (!owner) return null;
  const s = spotRings(owner, objects, level);
  if (!s) return null;
  const w = worldOf(owner as never), l = localOf(b as never);
  return { owner, rings: s.rings.map((r) => r.map(([x, y]) => l(w({ x, y }))) as Ring), edited: s.edited };
}

/** UG-Grundriss eines Hauses auf Ebene `level` – in einer gemeinsamen Tiefgarage mit den Stellplätzen des führenden Hauses */
export function ugPlansOf(b: BuildingObject, objects: readonly PlotraObject[], level: number): (ReturnType<typeof basementPlansOf> & { owner: BuildingObject | null }) | null {
  const sh = sharedSpots(b, objects, level);
  const u = basementPlansOf(b, objects, (x) => effectivePlans(x), level, sh ? () => sh.rings : undefined);
  return u ? { ...u, owner: sh?.owner ?? null } : null;
}

/** Plätze einer UG-Ebene im Plan: bearbeitet, sonst aus dem Modell; null = Ebene ohne Grundriss (Zahl der Engine gilt) */
export function levelPlanSpots(b: BuildingObject, lv: BasementLevel, wallT: number, objects?: readonly PlotraObject[]): { spots: number; edited: boolean } | null {
  const sh = objects ? sharedSpots(b, objects, lv.level) : null;
  if (sh) return { spots: sh.rings.length, edited: sh.edited };
  const c = planEditor.committed(b.id, UG_BLOCK + lv.level - 1);
  if (c?.res.parts) return { spots: modelSpots(c.res.parts), edited: modelSpots(c.res.parts) !== modelSpots(c.base) };
  const v = basementVariant(lv, wallT);
  return v ? { spots: modelSpots(v), edited: false } : null;
}

/** Abweichung der Stellplätze des Hauses vom Generator: Plan − Engine (erstes Haus über der Garage) bzw. nur Bearbeitungen */
export function planSpotDelta(b: BuildingObject, objects: readonly PlotraObject[]): number {
  if (!garageIdUnder(b, objects)) return planEditor.spotDelta(b.id);
  // die übrigen Häuser zeigen die Plätze des ersten (sharedSpots) und tragen nichts bei
  if (garageOwner(b, objects)) return 0;
  const plans = effectivePlans(b);
  const bp = basementPlan(b, objects, plans, (o) => effectivePlans(o));
  if (!bp) return planEditor.spotDelta(b.id);
  const wallT = outerWallThickness(plans);
  let d = 0;
  for (const lv of bp.levels) {
    if (!lv.garages.length) continue;
    const x = levelPlanSpots(b, lv, wallT);
    if (x) d += x.spots - lv.spots;
  }
  return d;
}
