// Grundriss → 3D und Kennzahlen: welche Abschnitte eines Gebäudes den gewählten detaillierten Grundriss noch nicht in ihren Volumen
// tragen (Block.floorplanKey), und was die Engine dafür braucht (adoptFloorplan: Wohnungen je Geschoss, Kerne der freien Suche).
import type { BuildingObject, Point2 } from '../types';
import type { FpPlan, FpVariant } from './floorPlanDto';
import { staffelBlocks } from '@plotra/engine/staffel';
import { STAFFEL_BLOCK, isStaffelBlock } from './groundBlock';

export interface AdoptBlock {
  blockIndex: number;
  key: string;
  units: { unitType: string; polygon: Point2[]; woflvM2?: number }[];
  cores?: Point2[][];
  /** Staffelgeschoss (Dok. 118): Wohnungen nur in diesen Geschossen (Engine adoptFloorplan `floors`) */
  floors?: number[];
  /** Staffelgeschoss: Abschnitte ohne eigenen Kern, die dieser Grundriss mit abdeckt */
  covers?: number[];
}

const centroid = (p: Point2[]): Point2 => ({ x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length });

function inRing(q: Point2, r: Point2[], tol: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const c = r[j]!;
    if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  if (inside) return true;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const c = r[(i + 1) % r.length]!;
    const dx = c.x - a.x;
    const dy = c.y - a.y;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy) <= tol) return true;
  }
  return false;
}

const ringArea = (r: readonly Point2[]): number => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
/**
 * Freisitze einer Wohnung für die Kennzahlen (DIN 277): Grundfläche aller Freisitze (BGF Sonderfall) und davon die Loggien – sie
 * liegen im Umriss des Baukörpers und zählen deshalb nicht zur BGF Regelfall
 */
export function freisitzAreas(u: { freisitze?: { kind: 'loggia' | 'balcony'; polygon: Point2[] }[] }): { openM2?: number; recessM2?: number } {
  const fs = (u.freisitze ?? []).filter((f) => f.polygon.length >= 3);
  if (!fs.length) return {};
  const open = fs.reduce((s, f) => s + ringArea(f.polygon), 0), recess = fs.filter((f) => f.kind === 'loggia').reduce((s, f) => s + ringArea(f.polygon), 0);
  return { openM2: Math.round(open * 100) / 100, ...(recess > 0 ? { recessM2: Math.round(recess * 100) / 100 } : {}) };
}

/**
 * Schlüssel eines gewählten Grundrisses je Abschnitt (Variante); bei einem bearbeiteten Plan mit dem Bearbeitungsstand (`editKey`,
 * effectivePlans), damit 3D und Kennzahlen nach jedem gespeicherten Schritt neu übernommen werden.
 */
export const planKey = (plan: FpPlan, v: FpVariant, editKey = ''): string => `${plan.blockIndex}:${v.key}${editKey ? `:${editKey}` : ''}`;

/**
 * Abschnitte, deren Volumen dem gewählten Grundriss noch nicht folgen. Kerne gehen nur mit, wenn der Grundriss andere Treppenräume
 * hat als die Teilung (freie Suche ohne Kerne der Teilung oder andere Lage).
 */
export function adoptionBlocks(b: BuildingObject, selected: { blockIndex: number; plan: FpPlan; variant: FpVariant; editKey?: string }[]): AdoptBlock[] {
  if (b.detailing.type !== 'detailed') return [];
  const blocks = b.detailing.blocks;
  const out: AdoptBlock[] = [];
  // Staffelgeschosse (Abschnittsnummer STAFFEL_BLOCK + Abschnitt): nach den Regelgeschossen, nur in ihren Geschossen
  const staffel = selected.some((s) => isStaffelBlock(s.blockIndex)) ? staffelBlocks(b as never) : null;
  for (const s of [...selected].sort((x, y) => Number(isStaffelBlock(x.blockIndex)) - Number(isStaffelBlock(y.blockIndex)))) {
    if (isStaffelBlock(s.blockIndex)) {
      const bi = s.blockIndex - STAFFEL_BLOCK;
      const bl = blocks[bi];
      const sb = staffel?.blocks.find((x) => x.blockIndex === bi);
      const floors = sb?.floors;
      const key = planKey(s.plan, s.variant, s.editKey);
      if (!bl || !floors?.length || bl.staffelPlanKey === key || !s.variant.units.length) continue;
      out.push({ blockIndex: bi, key, floors, ...(sb?.covers.length ? { covers: [...sb.covers] } : {}), units: s.variant.units.map((u) => ({ unitType: u.unitType, polygon: u.polygon, ...(u.woflvM2 > 0 ? { woflvM2: u.woflvM2 } : {}), ...freisitzAreas(u) })) });
      continue;
    }
    const bl = blocks[s.blockIndex];
    const key = planKey(s.plan, s.variant, s.editKey);
    if (!bl || bl.floorplanKey === key || !s.variant.units.length) continue;
    const tCores = bl.teilung?.cores ?? [];
    const pCores = s.variant.cores.map((c) => [...c.stair, ...c.landing, ...(c.lift ?? [])]).filter((c) => c.length >= 3);
    const same = pCores.length === tCores.length && pCores.every((c) => tCores.some((t) => t.rect.length >= 3 && inRing(centroid(c), t.rect, 0.5)));
    out.push({
      blockIndex: s.blockIndex,
      key,
      units: s.variant.units.map((u) => ({ unitType: u.unitType, polygon: u.polygon, ...(u.woflvM2 > 0 ? { woflvM2: u.woflvM2 } : {}), ...freisitzAreas(u) })),
      ...(same ? {} : { cores: pCores }),
    });
  }
  return out;
}
