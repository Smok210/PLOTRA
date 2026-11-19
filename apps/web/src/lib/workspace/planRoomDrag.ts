// Raum per Ziehen tauschen bzw. versetzen (Nutzerwunsch 20.11.): Kandidaten und Lagen aus @plotra/planedit (planRoomMove.ts), hier die
// Operationen der Oberfläche samt Einrichtung. Dieselben Funktionen nutzen PlanSheet.svelte und der Fuzz (planFuzz.test.ts).
//
//   Einrichtung beim Tausch: die Möbel beider Räume (Hauptmöbel; Stühle und Couchtisch gehören zu ihrer Gruppe) wandern in den jeweils
//   anderen Raum, an eine freie Lage (planFurniture.ts addPlacement); was dort keinen freien Platz findet, entfällt
//   Einrichtung beim Versetzen: die Möbel der Quelle wandern in den neuen Raum (Lage nach dem Versetzen gerechnet), sonst entfallen sie

import { applyPlanOps, dtoRoomOf, furnitureRect, rectsOverlap, type PlanOp } from './planEdit';
import { roomMoveCandidates, roomMoveOps, type RoomMoveCand, type RoomMoveCandidates } from './planRoomMove';
import { addPlacement, familyOf } from './planFurniture';
import { toLocal } from './planWall';
import type { FpModel, FpModelFurniture, FpModelPt, FpUnit, FpVariant, PtM } from './floorPlanDto';

export { roomMoveCandidates, type RoomMoveCand, type RoomMoveCandidates };

/** Kennungen neuer Bauteile: `prefix` + laufende Nummer (die Oberfläche gibt eine im Modell freie Kennung) */
export type NewId = (kind: 'wall' | 'furniture', k: number) => string;

/** Hauptmöbel eines Raums (ohne Glieder einer Gruppe) mit Katalogfamilie */
const mainFurniture = (part: FpModel, roomId: string): FpModelFurniture[] =>
  part.furniture.filter((f) => f.roomId === roomId && (f.group === undefined || f.group === f.id) && familyOf(f.type) !== null);

/** Raumpolygon (gebäudelokal) eines Modellraums nach der Wohnung */
const polyOf = (units: readonly FpUnit[], part: FpModel, roomId: string): PtM[] | null => dtoRoomOf({ units: units as FpUnit[] }, part, roomId)?.room.polygon ?? null;

/**
 * Möbel `items` frei in den Raum `roomId` von `part` stellen: furniture.add (neue Kennungen) für die, die frei stehen (ganz im Raum,
 * ohne Überdeckung mit anderen Möbeln); die übrigen entfallen. `part` wird nicht verändert.
 */
function placeInto(part: FpModel, units: readonly FpUnit[], roomId: string, items: readonly FpModelFurniture[], newId: NewId, k0: number): PlanOp[] {
  const poly = polyOf(units, part, roomId);
  const room = part.rooms.find((r) => r.id === roomId);
  if (!poly || !room || !items.length) return [];
  const local = poly.map((p) => toLocal(part.frame, p));
  const inPoly = (p: FpModelPt): boolean => {
    let c = false;
    for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
      const a = local[i]!, b = local[j]!;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    if (c) return true;
    return local.some((a, i) => { const b = local[(i + 1) % local.length]!; const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)); return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t) <= 0.03; });
  };
  const sim: FpModel = { ...part, furniture: [...part.furniture] };
  const ops: PlanOp[] = [];
  let k = k0;
  // große zuerst (Bett, Küchenzeile, Dusche vor Waschtisch)
  for (const f of [...items].sort((x, y) => y.w * y.d - x.w * x.d || (x.id < y.id ? -1 : 1))) {
    const pl = addPlacement(sim, poly, room.at, f.w, f.d, f.type);
    if (!pl?.refWallId) continue;
    const g: FpModelFurniture = { id: newId('furniture', k), type: f.type, roomId, refWallId: pl.refWallId, t: pl.t, offset: pl.offset, rotation: pl.rotation, w: f.w, d: f.d };
    const rect = furnitureRect(sim, g);
    if (!rect || !rect.every(inPoly) || sim.furniture.some((o) => { const r = furnitureRect(sim, o); return !!r && rectsOverlap(rect, r, 0.01); })) continue;
    sim.furniture.push(g);
    ops.push({ op: 'furniture.add', id: g.id, type: g.type, w: g.w, d: g.d, t: g.t, offset: g.offset, rotation: g.rotation, refWallId: g.refWallId });
    k++;
  }
  return ops;
}

/**
 * Ziele für den Raum `roomId` wie roomMoveCandidates, dazu einmal nachgerechnet, ob die bisherige Fläche im Nachbarn aufgehen kann (für
 * alle Lagen dieselben Operationen): sperrt die Abstimmung der Türen das Verbinden (Flur, über den andere Räume erschlossen sind), gibt
 * es keine Lagen zum Versetzen (Grund 'blocked'); Tauschen bleibt.
 */
export function roomDragPlan(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], roomId: string): RoomMoveCandidates {
  const plan = roomMoveCandidates(part, units, roomId);
  if (!plan.removal || !plan.candidates.some((c) => c.kind === 'move')) return plan;
  const N = part.rooms.find((r) => r.id === plan.removal!.into);
  const label = N ? (dtoRoomOf({ units: units as FpUnit[] }, part, N.id)?.room.label ?? N.type) : '';
  const check = ([{ op: 'room.set', id: roomId, type: N?.type, label }, ...plan.removal.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true }))] as PlanOp[]).map((o): PlanOp => ({ ...o, group: 'g0:roommove' }));
  if (applyPlanOps(base, [...ops, ...check]).skipped === applyPlanOps(base, ops).skipped) return plan;
  return { ...plan, candidates: plan.candidates.filter((c) => c.kind === 'swap'), reason: 'blocked' };
}

/**
 * Operationen für einen Kandidaten (ohne Gruppe): Tausch bzw. Versetzen samt Einrichtung. `base` + `ops` = Stand vor dem Schritt (für
 * die Lage der Möbel im versetzten Raum), `part`/`units` = derselbe Stand gerechnet.
 */
export function roomDragOps(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], plan: RoomMoveCandidates, cand: RoomMoveCand, newId: NewId): PlanOp[] {
  const core = roomMoveOps(part, units, plan, cand, (k) => newId('wall', k));
  if (!core.length) return [];
  if (cand.kind === 'swap') {
    const a = mainFurniture(part, plan.source), b = mainFurniture(part, cand.target);
    if (!a.length && !b.length) return core;
    const gone = new Set([...a, ...b].flatMap((f) => [f.id, ...part.furniture.filter((x) => x.group === f.id).map((x) => x.id)]));
    const free: FpModel = { ...part, furniture: part.furniture.filter((f) => !gone.has(f.id)) };
    const intoT = placeInto(free, units, cand.target, a, newId, 0);
    const placed: FpModel = { ...free, furniture: [...free.furniture] };
    const intoS = placeInto(placed, units, plan.source, b, newId, intoT.length);
    return [...core, ...[...a, ...b].map((f): PlanOp => ({ op: 'furniture.remove', id: f.id })), ...intoT, ...intoS];
  }
  // Versetzen: Möbel der Quelle vorher entfernen (sonst blieben sie im Nachbarn stehen), dann im neuen Raum neu stellen
  const items = mainFurniture(part, plan.source);
  const removeOps = items.map((f): PlanOp => ({ op: 'furniture.remove', id: f.id }));
  const moveOps = [...removeOps, ...core];
  if (!items.length) return moveOps;
  const r = applyPlanOps(base, [...ops, ...moveOps]);
  const isNew = (id: string): boolean => cand.walls.some((_, k) => id === `${newId('wall', k)}.r`);
  const after = r.parts?.find((p) => p.rooms.some((x) => isNew(x.id)));
  const fresh = after?.rooms.find((x) => isNew(x.id));
  if (!after || !fresh) return moveOps;
  return [...moveOps, ...placeInto(after, r.variant.units, fresh.id, items, newId, 0)];
}

const inPolyM = (p: FpModelPt, r: readonly FpModelPt[]): boolean => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};

/** Raum der Wohnung unter dem Punkt q (Modellrahmen), nach den Raumpolygonen */
export function roomAtModelPoint(part: FpModel, units: readonly FpUnit[], q: FpModelPt): string | null {
  for (const r of part.rooms) {
    if (!r.unitId) continue;
    const poly = polyOf(units, part, r.id);
    if (poly && inPolyM(q, poly.map((p) => toLocal(part.frame, p)))) return r.id;
  }
  return null;
}

/**
 * Ziel beim Ziehen an der Zeigerlage q (Modellrahmen): eine Lage, in deren Rechteck der Zeiger steht; sonst im Raum unter dem Zeiger
 * der Tausch, wenn er geht, sonst die nächste Lage in diesem Raum; über der Quelle bzw. außerhalb der Wohnung keins.
 */
export function roomDragTarget(plan: RoomMoveCandidates, part: FpModel, units: readonly FpUnit[], q: FpModelPt): RoomMoveCand | null {
  const moves = plan.candidates.filter((c): c is Extract<RoomMoveCand, { kind: 'move' }> => c.kind === 'move');
  const inside = moves.find((c) => inPolyM(q, c.rect));
  if (inside) return inside;
  const T = roomAtModelPoint(part, units, q);
  if (!T || T === plan.source) return null;
  const swap = plan.candidates.find((c) => c.kind === 'swap' && c.target === T);
  if (swap) return swap;
  let best: RoomMoveCand | null = null, bd = Infinity;
  for (const c of moves) {
    if (c.target !== T) continue;
    const cx = c.rect.reduce((s, p) => s + p[0], 0) / c.rect.length, cy = c.rect.reduce((s, p) => s + p[1], 0) / c.rect.length;
    const d = Math.hypot(cx - q[0], cy - q[1]);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

/** Vorschau beim Ziehen (PlanRoomDragLayer.svelte): Ring gebäudelokal */
export interface RoomDragShape { ring: PtM[]; kind: 'source' | 'move' | 'swap'; active: boolean; label?: string }
