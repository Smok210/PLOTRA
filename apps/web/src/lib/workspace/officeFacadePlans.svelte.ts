// Fassade aus dem Grundriss für Büro, Hotel und Wohnheim (Dok. 121, 16.12.2026): wie beim Wohnen (effectivePlans) liefert der
// Grundriss des Regelgeschosses – samt Bearbeitung im Editor – Fenster und Türen der 3D-Fassade, statt eines festen Achsrasters
import type { BuildingObject, PlotraObject } from '../types';
import type { FpPlan, FpVariant } from './floorPlanDto';
import { officePlansOf } from './officeFloorModel';
import { officeSourceBlock } from './groundBlock';
import { programPlanOf } from '../program/programPlan';
import { planEditor } from './planEditor.svelte';

export interface FacadePlan { blockIndex: number; variant: FpVariant; plan: FpPlan; editKey: string }

/** Regelgeschoss: erstes Obergeschoss (Hotel-EG trägt Lobby), bei eingeschossigen Bauten das EG */
const regelFloor = (b: BuildingObject): number => {
  const d = b.detailing;
  const n = d.type === 'detailed' ? Math.max(0, ...d.blocks.map((bl) => bl.numberOfFloors ?? 1)) : 1;
  return n > 1 ? 1 : 0;
};

/** Büro-/Beherbergungsgrundrisse je Abschnitt (Abschnittsnummer des Gebäudes) im bearbeiteten Stand; leer ohne solche Grundrisse */
export function officeFacadePlans(b: BuildingObject, objects: readonly PlotraObject[]): FacadePlan[] {
  const vs = officePlansOf(b, regelFloor(b), programPlanOf(objects as never), objects) ?? [];
  const out: FacadePlan[] = [];
  const seen = new Set<number>();
  for (const x of vs) {
    const bi = officeSourceBlock(x.blockIndex);
    if (seen.has(bi)) continue;
    seen.add(bi);
    const c = planEditor.committed(b.id, x.blockIndex);
    const variant = c?.res.parts ? c.res.variant : x.variant;
    out.push({ blockIndex: bi, variant, plan: { blockIndex: bi } as FpPlan, editKey: c?.res.parts ? c.sig : '' });
  }
  return out;
}
