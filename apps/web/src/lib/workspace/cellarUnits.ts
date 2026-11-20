// Wohnungen ohne Abstellraum (Nutzer 20.11.2026): nur sie bekommen ein Kellerabteil. Gezählt wird in den Detailgrundrissen der
// Abschnitte (ein Grundriss je Abschnitt gilt für alle seine Wohngeschosse) und auf die Wohnungen des Abschnitts hochgerechnet.
// Als Abstellraum zählen ein Abstellraum und ein Hauswirtschaftsraum – nicht Abstellnische, Einbauschrank oder offene Dielennische
// (so benennt sie der Grundrissgenerator, packages/floorplan core/storage.ts). Abschnitte ohne Detailgrundriss zählen mit 0:
// der Generator plant den Abstellraum in der Wohnung, ob er gelingt, zeigt erst die Berechnung.
import type { FpVariant } from './floorPlanDto';
import type { BuildingObject } from '../types';

const NOT_A_ROOM = /nische|einbauschrank|schrank/i;

/** hat die Wohnung einen eigenen Abstellraum (oder HWR)? */
export function hasStorageRoom(u: FpVariant['units'][number]): boolean {
  return u.rooms.some((r) => (r.type === 'ABSTELL' || r.type === 'HWR') && !NOT_A_ROOM.test(r.label ?? ''));
}

/**
 * Zahl der Wohnungen des Gebäudes, die ein Kellerabteil brauchen; null, wenn kein Abschnitt einen Detailgrundriss hat
 * (dann bleibt die Angabe am Gebäude, wie sie ist).
 */
export function cellarUnitsFromPlans(b: BuildingObject, plans: readonly { blockIndex: number; variant: FpVariant }[]): number | null {
  if (b.detailing.type !== 'detailed' || !plans.length) return null;
  const perBlock = new Map<number, Set<string>>();
  for (const m of b.detailing.meshDatas ?? []) {
    const p = m.properties as { type?: string; floorIndex?: number; blockIndex?: number; unitIndex?: number };
    if (p.type !== 'apartment') continue;
    const set = perBlock.get(p.blockIndex ?? 0) ?? new Set<string>();
    set.add(`${p.floorIndex}:${p.unitIndex}`);
    perBlock.set(p.blockIndex ?? 0, set);
  }
  if (!perBlock.size) return null;
  let total = 0;
  for (const pl of plans) {
    const n = pl.variant.units.length;
    if (!n) continue;
    const without = pl.variant.units.filter((u) => !hasStorageRoom(u)).length;
    total += Math.round(((perBlock.get(pl.blockIndex)?.size ?? 0) * without) / n);
  }
  return total;
}
