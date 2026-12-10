// Stellplätze nach dem UG-Grundriss (Nutzer 10.12.2026: „Stellplatzzahl angleichen“): Das UG-Modell (basementModel.ts) legt nur die
// Plätze des Generators an, die wirklich passen – Plätze unter Nebenräumen (auch der Nachbarhäuser) oder solche, die mehr als 1 m an
// Wände und Kerne stoßen, entfallen. Panel, Bilanz und Statistik zählten dagegen die Zahl der Engine (spotsPerLevel) plus die
// Bearbeitungen. Hier die Abweichung je Haus: Plätze im (bearbeiteten) Plan − Plätze laut Engine, je UG-Ebene.
//
// Eine gemeinsame Tiefgarage zeigt jedes Haus darüber ganz; ihre Korrektur zählt nur das erste Haus über ihr (Reihenfolge der
// Objekte), die übrigen tragen nur ihre eigenen Bearbeitungen bei (wie bisher).
import type { BuildingObject, PlotraObject } from '../types';
import { basementPlan, garageIdUnder, type BasementLevel } from './basementPlan';
import { basementVariant } from './basementModel';
import { effectivePlans } from './effectivePlans.svelte';
import { parseFpModel, type FpModel, type FpVariant } from './floorPlanDto';
import { UG_BLOCK } from './groundBlock';
import { outerWallThickness } from './outerWall';
import { planEditor } from './planEditor.svelte';

/** Stellplätze (Bauteile STELLPLATZ) einer Variante */
export const modelSpots = (v: FpVariant | readonly FpModel[]): number =>
  ('units' in v ? (parseFpModel(v) ?? []) : v).reduce((s, p) => s + p.furniture.filter((f) => f.type === 'STELLPLATZ').length, 0);

/** Plätze einer UG-Ebene im Plan: bearbeitet, sonst aus dem Modell; null = Ebene ohne Grundriss (Zahl der Engine gilt) */
export function levelPlanSpots(b: BuildingObject, lv: BasementLevel, wallT: number): { spots: number; edited: boolean } | null {
  const c = planEditor.committed(b.id, UG_BLOCK + lv.level - 1);
  if (c?.res.parts) return { spots: modelSpots(c.res.parts), edited: modelSpots(c.res.parts) !== modelSpots(c.base) };
  const v = basementVariant(lv, wallT);
  return v ? { spots: modelSpots(v), edited: false } : null;
}

/** Abweichung der Stellplätze des Hauses vom Generator: Plan − Engine (erstes Haus über der Garage) bzw. nur Bearbeitungen */
export function planSpotDelta(b: BuildingObject, objects: readonly PlotraObject[]): number {
  const g = garageIdUnder(b, objects);
  if (!g) return planEditor.spotDelta(b.id);
  const first = objects.find((o) => o.type === 'building' && o.properties?.isVisible !== false && garageIdUnder(o as BuildingObject, objects) === g);
  if (first?.id !== b.id) return planEditor.spotDelta(b.id);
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
