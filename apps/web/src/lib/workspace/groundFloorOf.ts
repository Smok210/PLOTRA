// Erdgeschoss mit Gewerbe eines Gebäudes (Dok. 96): Abschnitte mit Gewerbe im EG (floorFunctionIds[0] = 'commercial') aus ihrem
// Regelgeschoss; Nebenräume nur, soweit das Untergeschoss (Keller, Tiefgarage) sie nicht hat. Keller: `properties.cellar`
// (Vorgabe an, wie die Engine – hasCellar).
import { hasCellar } from '@plotra/engine/basement';
import type { BuildingObject, PlotraObject } from '../types';
import { basementPlan } from './basementPlan';
import { cellarUnitsFromPlans } from './cellarUnits';
import type { FpVariant } from './floorPlanDto';
import type { P, Ring } from './floorPlan';
import { groundFloorPlan, type GroundFloorPlan } from './groundFloorPlan';

type Plans = readonly { blockIndex: number; variant: FpVariant }[];

/** Abschnitte mit Gewerbe im Erdgeschoss */
export function commercialGroundBlocks(b: BuildingObject): number[] {
  if (b.detailing.type !== 'detailed') return [];
  return (b.detailing.blocks ?? []).flatMap((bl, i) => (bl?.floorFunctionIds?.[0] === 'commercial' ? [i] : []));
}

/** Wohnungen des Gebäudes (alle Geschosse) aus der Teilung */
export function unitsOfBuilding(b: BuildingObject): number {
  if (b.detailing.type !== 'detailed') return 0;
  const seen = new Set<string>();
  for (const m of b.detailing.meshDatas ?? []) {
    const p = m.properties as { type?: string; floorIndex?: number; blockIndex?: number; unitIndex?: number };
    if (p.type === 'apartment') seen.add(`${p.floorIndex}:${p.blockIndex}:${p.unitIndex}`);
  }
  return seen.size;
}

export const cellarOn = (b: BuildingObject): boolean => hasCellar(b);

/**
 * Erdgeschossplan der Gewerbe-Abschnitte; null ohne Gewerbe-EG oder ohne Detailgrundriss dieser Abschnitte. Achsmaß wie die
 * Engine-Teilung (AXIS_GRID_M = 7,50 m, am Gebäude verankert); `_state` für das Achsmaß nach Land (NRW 8,00 m), sobald die
 * Engine-Teilung es kennt.
 */
export function groundFloorOf(b: BuildingObject, objects: readonly PlotraObject[], plans: Plans, _state?: string | null): GroundFloorPlan | null {
  const blocks = new Set(commercialGroundBlocks(b));
  const mine = plans.filter((p) => blocks.has(p.blockIndex));
  if (!mine.length) return null;
  const bp = basementPlan(b, objects, plans);
  const ug = bp?.levels[0] ?? null;
  const units = unitsOfBuilding(b);
  const withoutStorage = cellarUnitsFromPlans(b, plans) ?? 0;
  const storageMissing = bp ? Math.max(0, bp.cellars.needed - bp.cellars.placed) : withoutStorage;
  return groundFloorPlan(mine, {
    units,
    below: { technical: !!bp?.technical, bikes: !!bp && bp.bikes.placed > 0, waste: !!ug?.rooms.some((r) => r.kind === 'waste') },
    ...(bp ? { bikes: bp.bikes.spaces } : {}),
    storageMissing,
    garage: !!ug?.garages.length,
  });
}

/** hat das Gebäude ein Gewerbe-EG mit Detailgrundriss eines seiner Abschnitte (dann zeigt das EG-Blatt den abgeleiteten Plan) */
export function hasGroundFloorPlan(b: BuildingObject, plans: Plans): boolean {
  const blocks = new Set(commercialGroundBlocks(b));
  return blocks.size > 0 && plans.some((p) => blocks.has(p.blockIndex));
}

/**
 * Stützen des Gewerbe-EG in der Tiefgarage (Dok. 96 Stufe 2): Stellplätze, die eine Stütze berühren (Stütze ragt in das
 * Stellplatzrechteck). Die Stellplatzreihen der Garage richtet die Engine noch nicht am Raster aus – die Zahl zeigt, wie weit
 * Garage und Raster auseinanderliegen.
 */
export function garageColumnClashes(columns: readonly Ring[], spots: readonly Ring[]): number {
  const inside = (p: P, r: Ring) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  let n = 0;
  for (const s of spots) if (columns.some((c) => c.some((q) => inside(q, s)) || inside([c.reduce((a, q) => a + q[0], 0) / c.length, c.reduce((a, q) => a + q[1], 0) / c.length], s))) n++;
  return n;
}
