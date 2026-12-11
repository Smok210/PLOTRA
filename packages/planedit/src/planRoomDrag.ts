// Raum per Ziehen tauschen bzw. versetzen (Nutzerwunsch 20.11.): Kandidaten und Lagen aus @plotra/planedit (planRoomMove.ts), hier die
// Operationen der Oberfläche samt Einrichtung. Dieselben Funktionen nutzen PlanSheet.svelte und der Fuzz (planFuzz.test.ts).
//
//   Einrichtung: Möbel entfallen nie (Nutzervorgabe). Jede Gruppe (Tisch mit Stühlen, Sofa mit Couchtisch, Sanitärobjekte einzeln)
//   wandert vollständig per furniture.move an eine freie Lage im anderen Raum – ganz im Raum, ohne Überdeckung, ohne Türaufschlag, ohne
//   mehr Fehler der Bewegungsflächen (STELLMASSE, checkClearances) als vorher. Findet sie keine, bleibt sie an der alten Stelle (beim
//   Versetzen gehört sie dann zum Nachbarn, der die alte Fläche übernimmt); die Oberfläche meldet die Zahl.

import { applyPlanOps, dtoRoomOf, furnitureBack, furnitureRect, placeFurniture, rectsOverlap, type PlanOp } from './planEdit.js';
import { roomMinArea, roomMoveCandidates, roomMoveOps, type RoomMoveCand, type RoomMoveCandidates, type RoomMoveConflict } from './planRoomMove.js';
import { wallPushPlan } from './planRoomPush.js';
import { wallChain } from './planWall.js';
import { HABITABLE as HABITABLE_TYPES } from './planOpening.js';
import { completePlan } from './planComplete.js';
import { toLocal } from './planWall.js';
import { fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpUnit, type FpVariant, type PtM } from './floorPlanDto.js';
import { checkClearances } from '@plotra/engine/clearances';
import { FURNITURE_CATALOG, familyOf } from './planFurniture.js';
import { moveShaft, shaftSpot, shaftsOf } from './planShaft.js';
import { WET_TYPES } from './planRoomMove.js';

export { roomMoveCandidates, type RoomMoveCand, type RoomMoveCandidates, type RoomMoveConflict };

/** Kennungen neuer Bauteile: `prefix` + laufende Nummer (die Oberfläche gibt eine im Modell freie Kennung) */
export type NewId = (kind: 'wall' | 'furniture', k: number) => string;

/** Möbelgruppen eines Raums: Hauptmöbel mit seinen Gliedern (Stühle am Tisch, Couchtisch am Sofa); Glieder einer Gruppe, deren
 * Hauptmöbel in einem anderen Raum steht, zählen für sich */
function groupsIn(part: FpModel, roomId: string): FpModelFurniture[][] {
  const mains = part.furniture.filter((f) => f.roomId === roomId && (f.group === undefined || f.group === f.id || !part.furniture.some((m) => m.id === f.group)));
  return mains.map((m) => [m, ...part.furniture.filter((x) => x.id !== m.id && x.group === m.id)]);
}

/** Raumpolygon (gebäudelokal) eines Modellraums nach der Wohnung */
const polyOf = (units: readonly FpUnit[], part: FpModel, roomId: string): PtM[] | null => dtoRoomOf({ units: units as FpUnit[] }, part, roomId)?.room.polygon ?? null;

const PLACE_STEP_M = 0.125;
/** höchstens so viele Lagen je Gruppe mit der Prüfung der Bewegungsflächen bewerten (die nächsten zur Raummitte zuerst) */
const PLACE_EVAL = 12;

/** Fehler der Bewegungsflächen (Dok. 58, STELLMASSE) der Möbel `ids` im Stand `part` */
const clearanceErrors = (part: FpModel, ids: ReadonlySet<string>): number => checkClearances(part, { subjects: ids }).filter((x) => x.severity === 'error').length;

/**
 * Lage für eine Möbelgruppe im Raum `roomId` von `sim`: das Hauptmöbel mit dem Rücken an eine Raumkante (wie addPlacement, auch mit
 * seinem bisherigen Abstand zur Wand), die Glieder starr mit ihm gedreht und verschoben. Gültig, wenn alle Teile ganz im Raum stehen,
 * kein anderes Möbel und keinen Türaufschlag überdecken und die Bewegungsflächen nicht mehr Fehler haben als an der alten Stelle.
 * Ergebnis: neue Lagen (Bezugswand des Hauptmöbels für alle) oder null.
 */
function placeGroup(sim: FpModel, units: readonly FpUnit[], roomId: string, group: readonly FpModelFurniture[], errors0: number, relax = false, best = false): FpModelFurniture[] | null {
  const poly = polyOf(units, sim, roomId);
  const room = sim.rooms.find((r) => r.id === roomId);
  const main = group[0]!;
  const back0 = furnitureBack(sim, main);
  if (!poly || !room || !back0) return null;
  const L = poly.map((p) => toLocal(sim.frame, p));
  const inPoly = (p: FpModelPt, eps = 0.03): boolean => {
    let c = false;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const a = L[i]!, b = L[j]!;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    if (c) return true;
    return L.some((a, i) => { const b = L[(i + 1) % L.length]!; const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)); return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t) <= eps; });
  };
  const ids = new Set(group.map((f) => f.id));
  // Hindernisse: übrige Möbel des Raums und die Aufschläge seiner Türen
  const obstacles: FpModelPt[][] = [];
  for (const o of sim.furniture) {
    if (ids.has(o.id)) continue;
    const r = furnitureRect(sim, o);
    if (r && r.some((p) => inPoly(p, 0.05))) obstacles.push(r);
  }
  // Schächte (Sperrflächen) im Raum
  for (const k of sim.keepOut ?? []) if (k.some((p) => inPoly(p, 0.05))) obstacles.push(k);
  for (const dr of sim.doors) {
    const wall = sim.walls.find((x) => x.id === dr.wallId);
    if (!wall || !(dr.rooms.includes(roomId) || dr.swingInto === roomId)) continue;
    const h = wall.thickness / 2;
    for (const side of [1, -1]) obstacles.push([fpWallPoint(wall, dr.t - dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * (h + dr.width)), fpWallPoint(wall, dr.t - dr.width / 2, side * (h + dr.width))]);
  }
  // bisheriger Abstand des Rückens von der Wandfläche (frei stehender Tisch)
  const ref = sim.walls.find((w) => w.id === main.refWallId);
  const gap0 = ref ? Math.max(0, Math.abs(main.offset) - ref.thickness / 2) : 0;
  const gaps = [...new Set([0, Math.round(gap0 * 1000) / 1000])];
  const at = room.at;
  const cands: { group: FpModelFurniture[]; d: number }[] = [];
  for (let i = 0; i < L.length; i++) {
    const a = L[i]!, b = L[(i + 1) % L.length]!;
    const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
    if (len < main.w) continue;
    const ux = ex / len, uy = ey / len;
    const mid: FpModelPt = [a[0] + ex / 2, a[1] + ey / 2];
    const left = inPoly([mid[0] - uy * 0.1, mid[1] + ux * 0.1], 0);
    const nx = left ? -uy : uy, ny = left ? ux : -ux;
    const deg = (Math.atan2(left ? uy : -uy, left ? ux : -ux) * 180) / Math.PI;
    for (const gap of gaps) for (let s = main.w / 2; s <= len - main.w / 2 + 1e-6; s += PLACE_STEP_M) {
      const foot: FpModelPt = [a[0] + ux * s + nx * gap, a[1] + uy * s + ny * gap];
      const pl = placeFurniture(sim, main, foot, deg, { faceSnap: gap === 0 });
      if (!pl.refWallId) continue;
      const m1: FpModelFurniture = { ...main, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
      const back1 = furnitureBack(sim, m1);
      const wall = sim.walls.find((w) => w.id === pl.refWallId);
      if (!back1 || !wall) continue;
      // Glieder starr mit (Drehung um den Rücken des Hauptmöbels), Bezugswand wie das Hauptmöbel
      const dDeg = pl.rotation - main.rotation, rad = (dDeg * Math.PI) / 180, c = Math.cos(rad), sn = Math.sin(rad);
      const wl = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]) || 1, wx = (wall.b[0] - wall.a[0]) / wl, wy = (wall.b[1] - wall.a[1]) / wl;
      const moved: FpModelFurniture[] = [m1];
      let ok = true;
      for (const m of group.slice(1)) {
        const mb = furnitureBack(sim, m);
        if (!mb) { ok = false; break; }
        const vx = mb[0] - back0[0], vy = mb[1] - back0[1];
        const p: FpModelPt = [back1[0] + c * vx - sn * vy, back1[1] + sn * vx + c * vy];
        const dx = p[0] - wall.a[0], dy = p[1] - wall.a[1];
        moved.push({ ...m, refWallId: wall.id, t: r4(dx * wx + dy * wy), offset: r4(-dx * wy + dy * wx), rotation: normDeg(m.rotation + dDeg) });
      }
      if (!ok) continue;
      const rects = moved.map((f) => furnitureRect(sim, f));
      if (rects.some((r) => !r || !r.every((q) => inPoly(q)))) continue;
      if (rects.some((r) => obstacles.some((o) => rectsOverlap(r!, o, 0.01)))) continue;
      const cx = rects.flatMap((r) => r!).reduce((t, q) => t + q[0], 0) / (rects.length * 4), cy = rects.flatMap((r) => r!).reduce((t, q) => t + q[1], 0) / (rects.length * 4);
      cands.push({ group: moved, d: Math.hypot(cx - at[0], cy - at[1]) + gap * 0.01 });
    }
  }
  cands.sort((x, y) => x.d - y.d);
  // relax (Tauschen): passt keine Lage ohne neue Fehler, nimmt die Gruppe die Lage mit den wenigsten Fehlern – Möbel ziehen mit ihrem
  // Raum um, statt im anderen Raum stehen zu bleiben (Nutzerwunsch 10.12.2026); dafür auch über die nächsten PLACE_EVAL Lagen hinaus
  let least: { group: FpModelFurniture[]; e: number } | null = null;
  // best (Möbel ordnen): die Lage mit den wenigsten Fehlern unter breit gestreuten Lagen, nur wenn sie unter errors0 liegt
  for (const cnd of relax || best ? spread(cands, PLACE_EVAL * 3) : cands.slice(0, PLACE_EVAL)) {
    const probe: FpModel = { ...sim, furniture: [...sim.furniture.filter((f) => !ids.has(f.id)), ...cnd.group] };
    const e = clearanceErrors(probe, ids);
    if (!best && e <= errors0) return cnd.group;
    if (!least || e < least.e) least = { group: cnd.group, e };
    if (best && e === 0) break;
  }
  if (best) return least && least.e < errors0 ? least.group : null;
  return relax ? (least?.group ?? null) : null;
}
/** die ersten `n` Lagen (nächste zur Raummitte) und darüber hinaus gleichmäßig verteilte */
function spread<T>(xs: readonly T[], n: number): T[] {
  if (xs.length <= n) return [...xs];
  const head = xs.slice(0, Math.ceil(n / 2));
  const rest = xs.slice(head.length), m = n - head.length;
  return [...head, ...Array.from({ length: m }, (_, k) => rest[Math.floor((k * rest.length) / m)]!)];
}
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const normDeg = (d: number): number => Math.round((((d % 360) + 360) % 360) * 1000) / 1000;

/**
 * Gruppen `groups` frei in den Raum `roomId` stellen: furniture.move je Möbel (Gruppe vollständig, alle mit der Bezugswand des
 * Hauptmöbels). `orig` = Stand mit den Gruppen an ihrer alten Stelle, `sim` wird mitgeführt (gestellte Gruppen stehen danach dort). Was keinen Platz findet, bleibt stehen (`left`).
 */
function moveGroups(sim: FpModel, orig: FpModel, units: readonly FpUnit[], roomId: string, groups: readonly FpModelFurniture[][], relax = false): { ops: PlanOp[]; left: FpModelFurniture[][] } {
  const ops: PlanOp[] = [];
  const left: FpModelFurniture[][] = [];
  // große zuerst (Bett, Küchenzeile, Dusche vor Waschtisch)
  const area = (g: readonly FpModelFurniture[]) => g.reduce((t, f) => t + f.w * f.d, 0);
  for (const g of [...groups].sort((x, y) => area(y) - area(x) || (x[0]!.id < y[0]!.id ? -1 : 1))) {
    const ids = new Set(g.map((f) => f.id));
    // Vergleich: Fehler der Gruppe an ihrer alten Stelle
    const e0 = clearanceErrors(orig, ids);
    const errs = (pl: FpModelFurniture[]): number => clearanceErrors({ ...sim, furniture: [...sim.furniture.filter((f) => !ids.has(f.id)), ...pl] }, ids);
    const placed = placeGroup(sim, units, roomId, g, e0, relax);
    let best: { g: FpModelFurniture[]; e: number; resized: boolean } | null = placed ? { g: placed, e: errs(placed), resized: false } : null;
    // Tauschen (Nutzer 11.12.2026: „Möbel mitnehmen und von der Geometrie und Fläche her anpassen, statt anzuzeigen, dass der Platz
    // nicht reicht“): bleibt ein Fehler, dieselbe Art kürzer bzw. kleiner – die erste Größe ohne Fehler, sonst die mit den wenigsten
    if (relax && g.length === 1 && (!best || best.e > 0)) {
      for (const alt of smallerSizes(g[0]!)) {
        const p2 = placeGroup(sim, units, roomId, [alt], e0, relax);
        if (!p2) continue;
        const e2 = errs(p2);
        if (!best || e2 < best.e) best = { g: p2, e: e2, resized: true };
        if (e2 === 0) break;
      }
    }
    if (!best) { left.push(g); continue; }
    sim.furniture = [...sim.furniture.filter((f) => !ids.has(f.id)), ...best.g];
    for (const f of best.g) ops.push(best.resized
      ? { op: 'furniture.swap', id: f.id, type: f.type, w: f.w, d: f.d, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId }
      : { op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId });
  }
  return { ops, left };
}

/** in der Länge ziehbare Möbel (wie planFurnitureResize.ts RESIZABLE): Mindestlänge und Schritt beim Kürzen */
const SHORTEN: Readonly<Record<string, { min: number; step: number }>> = {
  kuechenzeile: { min: 1.2, step: 0.3 }, kochinsel: { min: 1.2, step: 0.3 }, kleiderschrank: { min: 0.5, step: 0.5 }, einbauschrank: { min: 0.5, step: 0.5 }
};
/** kleinere Fassungen eines Möbels, größte zuerst: kürzer (Küche, Schrank) bzw. kleinere Katalogmaße derselben Familie */
export function smallerSizes(f: FpModelFurniture): FpModelFurniture[] {
  const sh = SHORTEN[f.type];
  if (sh) {
    const out: FpModelFurniture[] = [];
    for (let w = Math.floor((f.w - 1e-6) / sh.step) * sh.step; w >= sh.min - 1e-6; w -= sh.step) out.push({ ...f, w: Math.round(w * 1000) / 1000 });
    return out;
  }
  const fam = familyOf(f.type);
  if (!fam || fam === 'parking') return [];
  return FURNITURE_CATALOG.filter((e) => e.family === fam && e.w * e.d < f.w * f.d - 1e-6)
    .sort((a, b) => b.w * b.d - a.w * a.d)
    .map((e) => ({ ...f, type: e.type, w: e.w, d: e.d }));
}

/**
 * Schächte des Bads (bzw. WCs) beim Tausch mit einem trockenen Raum: shaft.move je Schacht in bzw. an der Fläche `from` (bisher Nassraum;
 * Kennungen bleiben bei der Fläche, die Arten tauschen) in eine Ecke der Fläche `to` (planShaft.ts shaftSpot). Leer, wenn keine Ecke frei ist.
 */
export function shaftFollow(p: FpModel, units: readonly FpUnit[], from: string, to: string, id: (k: number) => string): PlanOp[] {
  const pf = polyOf(units, p, from), pt = polyOf(units, p, to);
  if (!pf || !pt) return [];
  const rf = pf.map((q) => toLocal(p.frame, q)), rt = pt.map((q) => toLocal(p.frame, q));
  const out: PlanOp[] = [];
  const sim: FpModel = { ...p };
  shaftsOf(p, rf).forEach((q, k) => {
    const d = shaftSpot(sim, q, rt, to);
    if (!d) return;
    const c: [number, number] = [r4(q.reduce((s, v) => s + v[0], 0) / q.length), r4(q.reduce((s, v) => s + v[1], 0) / q.length)];
    if (moveShaft(sim, c, d)) out.push({ op: 'shaft.move', id: id(k), p: c, d: [d[0], d[1]] });
  });
  return out;
}

/** Schritt „Raum versetzen“ bzw. „Räume tauschen“: Operationen und die Zahl der Möbel, die an ihrer alten Stelle bleiben */
export interface RoomDragStep { ops: PlanOp[]; left: number; /** Schächte, die mit dem Bad gewandert sind (shaft.move in `ops`) */ shafts?: number; /** Möbel des Ziels, die im neuen Raum bzw. in seiner Wand stehen blieben (Hauptmöbel der Gruppen) */ stranded?: string[] }

/**
 * Operationen für einen Kandidaten (ohne Gruppe) samt Einrichtung. Möbel entfallen nie: sie wandern als ganze Gruppe an eine freie Lage
 * im anderen Raum (furniture.move), sonst bleiben sie an ihrer alten Stelle (beim Versetzen gehören sie dann zum Nachbarn, der die
 * alte Fläche übernimmt). `base` + `ops` = Stand vor dem Schritt, `part`/`units` = derselbe Stand gerechnet.
 */
export function roomDragStep(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], plan: RoomMoveCandidates, cand: RoomMoveCand, newId: NewId, pre: readonly PlanOp[] = []): RoomDragStep {
  const core = roomMoveOps(part, units, plan, cand, (k) => newId('wall', k));
  if (!core.length) return { ops: [], left: 0 };
  const count = (gs: readonly FpModelFurniture[][]) => gs.reduce((t, g) => t + g.length, 0);
  if (cand.kind === 'swap' && cand.notes.includes('shaft')) {
    // Bad fern der Leitungen: der Schacht wandert mit (auf allen Geschossen – der Editor überträgt shaft.move, Nutzer 11.12.2026)
    const at = cand.push?.length ? applyPlanOps(base, [...ops, ...core]) : null;
    const p1 = at ? at.parts?.find((p) => p.rooms.some((x) => x.id === cand.target) && p.rooms.some((x) => x.id === plan.source)) : part;
    // die bisherige Nassraum-Fläche (vor dem Tausch) gibt den Schacht ab
    const tS = part.rooms.find((x) => x.id === plan.source)?.type ?? '', tT = part.rooms.find((x) => x.id === cand.target)?.type ?? '';
    const dir = WET_TYPES.has(tS) && !WET_TYPES.has(tT) ? [plan.source, cand.target] : WET_TYPES.has(tT) && !WET_TYPES.has(tS) ? [cand.target, plan.source] : null;
    const sh = p1 && dir ? shaftFollow(p1, at?.variant.units ?? units, dir[0]!, dir[1]!, (k) => newId('wall', 900 + k)) : [];
    if (sh.length) {
      const st = roomDragStep(base, ops, part, units, plan, { ...cand, notes: cand.notes.filter((n) => n !== 'shaft') }, newId, sh);
      return { ...st, shafts: sh.length };
    }
  }
  if (cand.kind === 'swap' && cand.push?.length) {
    // Tausch mit Größe: Möbel nach dem Verschieben der Wand tauschen (Lagen im neuen Zuschnitt)
    const gS = groupsIn(part, plan.source), gT = groupsIn(part, cand.target);
    if (!gS.length && !gT.length) return { ops: [...core, ...pre], left: 0 };
    const r = applyPlanOps(base, [...ops, ...core, ...pre]);
    const after = r.parts?.find((p) => p.rooms.some((x) => x.id === cand.target) && p.rooms.some((x) => x.id === plan.source));
    if (!after) return { ops: core, left: count(gS) + count(gT) };
    const ids = new Set([...gS, ...gT].flat().map((f) => f.id));
    const sim: FpModel = { ...after, furniture: after.furniture.filter((f) => !ids.has(f.id)) };
    const live = (g: readonly FpModelFurniture[]) => g.map((f) => after.furniture.find((x) => x.id === f.id)).filter((x): x is FpModelFurniture => !!x);
    const toT = moveGroups(sim, after, r.variant.units, cand.target, gS.map(live).filter((g) => g.length), true);
    const toS = moveGroups(sim, after, r.variant.units, plan.source, gT.map(live).filter((g) => g.length), true);
    return { ops: [...core, ...pre, ...toT.ops, ...toS.ops], left: count(toT.left) + count(toS.left) };
  }
  if (cand.kind === 'swap') {
    const gS = groupsIn(part, plan.source), gT = groupsIn(part, cand.target);
    if (!gS.length && !gT.length) return { ops: [...core, ...pre], left: 0 };
    // gewanderte Schächte stehen für die Möbel schon an ihrer neuen Stelle
    if (pre.length) { part = { ...part }; for (const o of pre) if (o.op === 'shaft.move') moveShaft(part, o.p, o.d); }
    // beide Räume geräumt gedacht; was nicht passt, bleibt stehen und ist für die andere Richtung ein Hindernis (bis nichts mehr wechselt)
    const key = (g: readonly FpModelFurniture[]) => g[0]!.id;
    let stayS = new Set<string>(), stayT = new Set<string>();
    for (let round = 0; round < 6; round++) {
      // wandernde Gruppen aus dem Stand genommen (stehen sich nicht selbst im Weg), bleibende stehen
      const sim: FpModel = { ...part, furniture: part.furniture.filter((f) => ![...gS, ...gT].some((g) => !(stayS.has(key(g)) || stayT.has(key(g))) && g.some((x) => x.id === f.id))) };
      const toT = moveGroups(sim, part, units, cand.target, gS.filter((g) => !stayS.has(key(g))), true);
      const toS = moveGroups(sim, part, units, plan.source, gT.filter((g) => !stayT.has(key(g))), true);
      const s2 = new Set([...stayS, ...toT.left.map(key)]), t2 = new Set([...stayT, ...toS.left.map(key)]);
      if (s2.size === stayS.size && t2.size === stayT.size) return { ops: [...core, ...pre, ...toT.ops, ...toS.ops], left: count(gS.filter((g) => stayS.has(key(g)))) + count(gT.filter((g) => stayT.has(key(g)))) };
      stayS = s2; stayT = t2;
    }
    // (nicht erreicht: die Mengen wachsen nur) – zur Sicherheit nichts bewegen
    return { ops: [...core, ...pre], left: count(gS) + count(gT) };
  }
  // Versetzen: Lage nach dem Versetzen rechnen; Gruppen des Ziels, die jetzt (teils) im neuen Raum stehen, rücken in den Rest des Ziels,
  // dann die Gruppen der Quelle in den neuen Raum
  const groups = groupsIn(part, plan.source);
  const tIds = new Set(groupsIn(part, cand.target).flat().map((f) => f.id));
  if (!groups.length && !tIds.size) return { ops: core, left: 0 };
  const r = applyPlanOps(base, [...ops, ...core.map((o) => ({ ...o, group: 'g0:roommove' }))]);
  const isNew = (id: string): boolean => cand.walls.some((_, k) => id === `${newId('wall', k)}.r`);
  const after = r.parts?.find((p) => p.rooms.some((x) => isNew(x.id)));
  const fresh = after?.rooms.find((x) => isNew(x.id));
  if (!after || !fresh) return { ops: core, left: count(groups) };
  const sim: FpModel = { ...after, furniture: [...after.furniture] };
  const live = (g: readonly FpModelFurniture[]) => g.map((f) => sim.furniture.find((x) => x.id === f.id)).filter((x): x is FpModelFurniture => !!x);
  // Gruppen des Ziels im neuen Raum bzw. in seinen neuen Wänden (Rechteck samt Wandstärke)
  const hits = (f: FpModelFurniture): boolean => { const r = furnitureRect(sim, f); return f.roomId === fresh.id || (!!r && rectsOverlap(r, cand.rect, -0.1)); };
  const displaced = groupsIn(part, cand.target).map(live).filter((g) => g.some(hits));
  const back = after.rooms.some((x) => x.id === cand.target) ? moveGroups(sim, after, r.variant.units, cand.target, displaced) : { ops: [], left: displaced };
  const res = moveGroups(sim, after, r.variant.units, fresh.id, groups.map(live).filter((g) => g.length));
  return { ops: [...core, ...back.ops, ...res.ops], left: count(back.left) + count(res.left), ...(back.left.length ? { stranded: back.left.map((g) => g[0]!.id) } : {}) };
}

/**
 * Möbel ordnen (Nutzerwunsch 10.12.2026 „Bearbeiten möglichst automatisieren“): jede Möbelgruppe mit Fehlern der Bewegungs- bzw.
 * Stellflächen (checkClearances) rückt im eigenen Raum an die Lage mit den wenigsten Fehlern – nur wenn es dort weniger sind. `only`:
 * nur diese Räume. Ergebnis: furniture.move je bewegtem Möbel, Zahl der verbesserten und der verbleibenden Gruppen mit Fehlern.
 */
export function tidyFurniture(part: FpModel, units: readonly FpUnit[], only?: ReadonlySet<string>): { ops: PlanOp[]; fixed: number; left: number } {
  // nur die Möbel der gewählten Räume prüfen (samt Gruppen): bei `only` ein Bruchteil der Rechenzeit
  const subjects = only ? new Set(part.furniture.filter((f) => only.has(f.roomId) || part.furniture.some((m) => m.id === f.group && only.has(m.roomId))).map((f) => f.id)) : undefined;
  if (subjects && !subjects.size) return { ops: [], fixed: 0, left: 0 };
  const bad = new Set(checkClearances(part, subjects ? { subjects } : {}).filter((x) => x.severity === 'error').map((x) => x.id));
  const mainOf = (f: FpModelFurniture): FpModelFurniture => (f.group && f.group !== f.id ? (part.furniture.find((x) => x.id === f.group) ?? f) : f);
  const mains = [...new Set(part.furniture.filter((f) => bad.has(f.id)).map(mainOf))].filter((m) => !only || only.has(m.roomId));
  const sim: FpModel = { ...part, furniture: [...part.furniture] };
  const ops: PlanOp[] = [];
  let fixed = 0, left = 0;
  // große zuerst (wie moveGroups)
  for (const m of mains.sort((x, y) => y.w * y.d - x.w * x.d || (x.id < y.id ? -1 : 1))) {
    const g = [m, ...sim.furniture.filter((x) => x.id !== m.id && x.group === m.id)].map((f) => sim.furniture.find((x) => x.id === f.id) ?? f);
    const ids = new Set(g.map((f) => f.id));
    const e0 = clearanceErrors(sim, ids);
    if (!e0) continue;
    const placed = placeGroup(sim, units, m.roomId, g, e0, false, true);
    if (!placed) { left++; continue; }
    sim.furniture = [...sim.furniture.filter((f) => !ids.has(f.id)), ...placed];
    for (const f of placed) ops.push({ op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId });
    if (clearanceErrors(sim, ids)) left++;
    else fixed++;
  }
  return { ops, fixed, left };
}

/** wie roomDragStep, nur die Operationen */
export const roomDragOps = (...a: Parameters<typeof roomDragStep>): PlanOp[] => roomDragStep(...a).ops;

/**
 * Ziele für den Raum `roomId` wie roomMoveCandidates, dazu einmal nachgerechnet, ob die bisherige Fläche im Nachbarn aufgehen kann (für
 * alle Lagen dieselben Operationen): sperrt die Abstimmung der Türen das Verbinden (Flur, über den andere Räume erschlossen sind), gibt
 * es keine Lagen zum Versetzen (Grund 'blocked'); Tauschen bleibt.
 */
export function roomDragPlan(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], roomId: string): RoomMoveCandidates {
  const plan0 = roomMoveCandidates(part, units, roomId);
  // Tauschen heißt: jeder Raum nimmt seine Fläche mit, nur die Lage wechselt (Nutzer 11.12.2026). Bei verschieden großen Nachbarn rückt
  // die gemeinsame Wand (Tausch mit Größe) – dieser ersetzt den bloßen Tausch der Arten
  const sized = [...sizedSwaps(base, ops, part, plan0)];
  const bySize = new Set(sized.map((c) => c.target));
  // ein bloßer Tausch zwischen deutlich verschieden großen Räumen tauschte die Flächen mit – entfällt (der Raum lässt sich dorthin
  // versetzen und behält dabei seine Fläche)
  const S = part.rooms.find((r) => r.id === roomId);
  const areaOf = (id: string): number => part.rooms.find((r) => r.id === id)?.areaM2 ?? 0;
  const keepsArea = (c: RoomMoveCand): boolean => c.kind !== 'swap' || !S || Math.abs(areaOf(c.target) - S.areaM2) <= SWAP_PLAIN_REL * S.areaM2;
  const cands = [...plan0.candidates.filter((c) => !(c.kind === 'swap' && bySize.has(c.target)) && keepsArea(c)), ...sized];
  const changed = sized.length > 0 || cands.length !== plan0.candidates.length;
  return checkedPlan(base, ops, part, units, roomId, changed ? { ...plan0, candidates: cands } : plan0, sized.length > 0);
}

/**
 * Ziel unter dem Zeiger verbreitern (Nutzerziel „Räume überall hinschieben“): erst beim Ziehen, nur für den Raum `targetId`, der sonst
 * keine Lage hat – so kostet das Greifen nichts. Liefert die nachgerechneten Lagen (leer, wenn das Verbreitern nichts bringt).
 */
export function roomDragWiden(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], plan: RoomMoveCandidates, targetId: string): RoomMoveCand[] {
  if (plan.candidates.some((c) => c.target === targetId)) return [];
  // Tausch mit Fläche über Wände zu den Nachbarn (Räume behalten ihre Fläche, die Geometrie passt sich an)
  const sw = areaSwap(base, ops, part, plan, targetId);
  if (sw) return [sw];
  const wide = plan.removal ? widenedSpots(base, ops, part, plan, targetId) : [];
  const moves = wide.length ? checkedPlan(base, ops, part, units, plan.source, { ...plan, candidates: wide }, false).candidates.filter((c) => c.kind === 'move') : [];
  if (moves.length) return moves;
  // letzte Lösung (Nutzer 11.12.2026 „Weiter mit Lücken“): reicht der Platz nicht, die Fläche zu halten, tauschen die Räume die Lage
  // samt Größe – nur, wenn danach beide ihre Mindestfläche haben
  const S = part.rooms.find((r) => r.id === plan.source), T = part.rooms.find((r) => r.id === targetId);
  if (!S || !T || T.areaM2 < roomMinArea(S.type) - 1e-6 || S.areaM2 < roomMinArea(T.type) - 1e-6) return [];
  const plain = roomMoveCandidates(part, units, plan.source).candidates.find((c) => c.kind === 'swap' && c.target === targetId);
  return plain ? [plain] : [];
}

/** Lagen nachrechnen (Verbinden der bisherigen Fläche, je Lage Einrichtung und Möbelfehler) – Teil von roomDragPlan */
function checkedPlan(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], roomId: string, plan: RoomMoveCandidates, sized: boolean): RoomMoveCandidates {
  if (!plan.removal || !plan.candidates.some((c) => c.kind === 'move')) return sized && plan.reason !== 'entrance' ? { ...plan, reason: undefined } as RoomMoveCandidates : plan;
  const N = part.rooms.find((r) => r.id === plan.removal!.into);
  const label = N ? (dtoRoomOf({ units: units as FpUnit[] }, part, N.id)?.room.label ?? N.type) : '';
  const check = ([{ op: 'room.set', id: roomId, type: N?.type, label }, ...plan.removal.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true }))] as PlanOp[]).map((o): PlanOp => ({ ...o, group: 'g0:roommove' }));
  const r0 = applyPlanOps(base, ops);
  if (applyPlanOps(base, [...ops, ...check]).skipped !== r0.skipped) return { ...plan, candidates: plan.candidates.filter((c) => c.kind === 'swap'), reason: 'blocked' };
  // jede Lage nachrechnen (samt Einrichtung, höchstens ROOM_SIM_MAX): ohne neue Fehler an Möbeln frei; sonst Konfliktlage mit den Möbeln
  // des Ziels, die keinen Platz finden bzw. neue Fehler haben (Nutzerentscheidung 20.11.). Feste Objekte an Leitungen (Küchenzeile,
  // Kochinsel, Sanitärobjekte) in der neuen Wand bzw. im neuen Raum sperren die Lage weiterhin.
  const unitId = part.rooms.find((r) => r.id === roomId)?.unitId ?? null;
  const before = furnitureErrors(part, units, unitId);
  let n = 0;
  const candidates: RoomMoveCand[] = [];
  for (const c of plan.candidates) {
    if (c.kind === 'swap') { candidates.push(c); continue; }
    if (n++ >= ROOM_SIM_MAX) continue;
    const st = roomDragStep(base, ops, part, units, plan, c, (k, i) => `${SIM_ID}${k[0]}${i}`);
    if (!st.ops.length) continue;
    const r = applyPlanOps(base, [...ops, ...st.ops.map((o) => ({ ...o, group: 'g0:roommove' }))]);
    const p1 = r.parts?.find((p) => p.walls[0]?.id === part.walls[0]?.id);
    if (r.skipped !== r0.skipped || !p1) continue;
    // gelockerte Lage: entfallene Türen muss die Automatik ersetzen können – sonst bliebe ein Raum ohne Zugang
    if (c.relaxed) {
      const done = completePlan(base, [...ops, ...st.ops], { newId: (p, seed) => `${SIM_ID}${p}${seed.length}x${n}`, steps: ['doors'] });
      if (done.left.access.length) continue;
      // die Ersatztür darf kein Möbel in Aufschlag oder Bewegungsfläche haben
      const nd = new Set(done.ops.filter((o) => o.op === 'door.add').map((o) => (o as { id: string }).id));
      if (nd.size) {
        const rc = applyPlanOps(base, [...ops, ...st.ops, ...done.ops]);
        if (rc.parts?.some((p) => checkClearances(p).some((x) => x.severity === 'error' && !!x.other && nd.has(x.other)))) continue;
      }
    }
    const conflicts = new Map<string, RoomMoveConflict>();
    const mainOf = (id: string): FpModelFurniture | undefined => { const f = p1.furniture.find((x) => x.id === id); return f?.group && f.group !== f.id ? (p1.furniture.find((x) => x.id === f.group) ?? f) : f; };
    const note = (id: string, why: RoomMoveConflict['why']): void => {
      const f = mainOf(id);
      if (!f) return;
      const prev = conflicts.get(f.id);
      if (!prev || CONFLICT_RANK[why] < CONFLICT_RANK[prev.why]) conflicts.set(f.id, { id: f.id, type: f.type, why });
    };
    let hard = false;
    for (const id of st.stranded ?? []) { const f = mainOf(id); if (f && FIXED.has(f.type)) hard = true; note(id, 'noroom'); }
    for (const k of furnitureErrors(p1, r.variant.units, unitId)) {
      if (before.has(k)) continue;
      const [code, id = '', , other = ''] = k.split('|');
      const why: RoomMoveConflict['why'] = code === 'AUSSERHALB' || (other.startsWith(SIM_ID) && !other.endsWith('.d')) ? 'wall' : code === 'MOEBEL-TUER' || other.endsWith('.d') ? 'door' : 'clearance';
      const f = p1.furniture.find((x) => x.id === id);
      if (f && FIXED.has(mainOf(id)?.type ?? f.type) && why === 'wall') hard = true;
      note(id, why);
    }
    if (hard) continue;
    candidates.push(conflicts.size ? { ...c, conflict: [...conflicts.values()].sort((x, y) => CONFLICT_RANK[x.why] - CONFLICT_RANK[y.why] || (x.id < y.id ? -1 : 1)) } : c);
  }
  return { ...plan, candidates, ...(candidates.some((c) => c.kind === 'move') || plan.reason ? {} : { reason: 'nospot' as const }) };
}


/** Fläche eines Raums nach den Operationen (Teilstück wie `part`) */
const roomArea = (r: ReturnType<typeof applyPlanOps>, id: string): number | null => {
  for (const p of r.parts ?? []) { const x = p.rooms.find((q) => q.id === id); if (x) return x.areaM2; }
  return null;
};
const sideOfWall = (w: { a: FpModelPt; b: FpModelPt }, p: FpModelPt): number => (w.b[0] - w.a[0]) * (p[1] - w.a[1]) - (w.b[1] - w.a[1]) * (p[0] - w.a[0]);
/** Raumarten an der Wohnungstür (wie planRoomMove ENTRANCE_TYPES) */
const ENTRANCE_OK: ReadonlySet<string> = new Set(['DIELE', 'FLUR', 'WOHNEN', 'WOHNKUECHE', 'ESSEN']);

/**
 * Wand `w` rücken, bis der Raum `roomId` die Fläche `want` hat (höchstens 4 Schritte, wie Tausch mit Größe); `pre` = Operationen davor.
 * Ergebnis: Operationen und erreichte Fläche, null wenn die Wand nicht rückt.
 */
function pushToArea(base: FpVariant, pre: readonly PlanOp[], skipped0: number, part: FpModel, roomId: string, at: FpModelPt, a0: number, want: number, w: FpModelWall): { push: PlanOp[]; got: number } | null {
  // ganze Grenzlinie, wenn die Wand allein nicht rückt (Innenwand mit offener Fortsetzung)
  const line = !wallChain(part, w.id);
  const grow = sideOfWall(w, at) > 0 ? -1 : 1;
  const l = Math.max(0.5, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]));
  const need = want - a0;
  let d = (need / l) * grow;
  let push: PlanOp[] = [];
  let got = a0;
  for (let it = 0; it < 4; it++) {
    const p = wallPushPlan(base, pre, w.id, d, { line });
    if (!p.ops.length) break;
    const r = applyPlanOps(base, [...pre, ...p.ops]);
    if (r.skipped > skipped0) break;
    const a = roomArea(r, roomId);
    if (a === null) break;
    push = p.ops; got = a;
    const dA = a - a0;
    if (Math.abs(a - want) < 0.1 || Math.abs(dA) < 1e-3 || Math.abs(p.delta) < Math.abs(d) - 1e-3) break;
    d = d * (need / dA);
  }
  void part;
  return push.length ? { push, got } : null;
}

/** Innenwände des Raums `roomId` zu Nachbarn derselben Wohnung (außer `not`), die sich rücken lassen */
const movableWalls = (part: FpModel, roomId: string, not: string): FpModelWall[] => {
  const unit = part.rooms.find((r) => r.id === roomId)?.unitId;
  const other = (w: FpModelWall): string | null => (w.roomLeft === roomId ? w.roomRight : w.roomRight === roomId ? w.roomLeft : null) ?? null;
  return part.walls.filter((w) => {
    const o = other(w);
    return !!o && o !== not && (w.kind === 'innen' || w.kind === 'virtuell') && !w.fixed && part.rooms.find((r) => r.id === o)?.unitId === unit && !!(wallChain(part, w.id) ?? wallChain(part, w.id, { line: true }));
  });
};

/**
 * Tausch mit Fläche für nicht benachbarte Räume (Nutzer 11.12.2026: „Fläche behalten, aber Geometrie wird an die Gegebenheiten der
 * Wohnung angepasst“): beide tauschen Art und Lage, dann rückt je eine Wand zu einem Nachbarn, bis jeder Raum an der neuen Stelle seine
 * bisherige Fläche hat (± 25 %); alle Räume behalten ihre Mindestfläche. Erst beim Ziehen über dem Ziel gerechnet (roomDragWiden).
 */
function areaSwap(base: FpVariant, ops: readonly PlanOp[], part: FpModel, plan: RoomMoveCandidates, targetId: string): RoomMoveCand | null {
  const S = part.rooms.find((r) => r.id === plan.source), T = part.rooms.find((r) => r.id === targetId);
  if (!S?.unitId || !T || T.unitId !== S.unitId || T.type === S.type) return null;
  const entrance = new Set(part.doors.filter((d) => d.kind === 'wohnungseingang').flatMap((d) => d.rooms).filter((x): x is string => !!x));
  const lit = (id: string) => part.windows.some((w) => w.roomId === id);
  if ((entrance.has(T.id) && !ENTRANCE_OK.has(S.type)) || (entrance.has(S.id) && !ENTRANCE_OK.has(T.type))) return null;
  if ((HABITABLE_TYPES.has(S.type) && !lit(T.id)) || (HABITABLE_TYPES.has(T.type) && !lit(S.id))) return null;
  const r0 = applyPlanOps(base, ops);
  const swap: PlanOp[] = [{ op: 'room.set', id: S.id, type: T.type }, { op: 'room.set', id: T.id, type: S.type }];
  const okAll = (r: ReturnType<typeof applyPlanOps>): boolean => (r.parts ?? []).every((p) => p.rooms.every((x) => x.unitId !== S.unitId || x.areaM2 >= roomMinArea(x.type) - 1e-6 || x.areaM2 >= (part.rooms.find((y) => y.id === x.id)?.areaM2 ?? 0) - 1e-6));
  const orig = new Map(part.rooms.filter((x) => x.unitId === S.unitId && x.id !== S.id && x.id !== T.id).map((x) => [x.id, x.areaM2] as const));
  const othersDev = (r: ReturnType<typeof applyPlanOps>): number => {
    let d = 0;
    for (const p of r.parts ?? []) for (const x of p.rooms) { const a = orig.get(x.id); if (a) d += Math.abs(x.areaM2 - a) / a; }
    return d;
  };
  // erst T auf die Fläche von S, dann S auf die Fläche von T (im neuen Stand)
  // `depth`: reicht eine Wand nicht (Wohnen ↔ Küche), rückt nach der besten Teillösung eine zweite Wand des Raums
  const fit = (pre: PlanOp[], id: string, want: number, depth = 2): PlanOp[] | null => {
    const r = applyPlanOps(base, pre);
    const p = r.parts?.find((q) => q.rooms.some((x) => x.id === id));
    const room = p?.rooms.find((x) => x.id === id);
    if (!p || !room) return null;
    if (Math.abs(room.areaM2 - want) <= Math.max(SWAP_SAME_M2, SWAP_SAME_REL * want)) return [];
    // Wahl der Wand: eigene Fläche genau und die übrigen Räume der Wohnung so nah wie möglich an ihrer bisherigen Fläche (gibt der
    // zweite Schritt die frei gewordene Fläche dem Raum zurück, der im ersten nachgab, bleibt die Wohnung fast wie sie war)
    let best: { push: PlanOp[]; err: number } | null = null;
    let part0: { push: PlanOp[]; err: number } | null = null;
    const err0 = Math.abs(room.areaM2 - want) / want;
    for (const w of movableWalls(p, id, id === T.id ? S.id : T.id)) {
      const g = pushToArea(base, pre, r0.skipped, p, id, room.at, room.areaM2, want, w);
      if (!g) continue;
      const err = Math.abs(g.got - want) / want;
      if (err > 0.25 && (depth < 2 || err > err0 - 0.1)) continue;
      const after = applyPlanOps(base, [...pre, ...g.push]);
      if (!okAll(after)) continue;
      if (err > 0.25) { if (!part0 || err < part0.err) part0 = { push: g.push, err }; continue; }
      const score = err + othersDev(after);
      if (best && score >= best.err) continue;
      best = { push: g.push, err: score };
    }
    if (best) return best.push;
    if (!part0) return null;
    const more = fit([...pre, ...part0.push], id, want, depth - 1);
    return more && more.length ? [...part0.push, ...more] : null;
  };
  const pT = fit([...ops, ...swap], T.id, S.areaM2);
  if (!pT) return null;
  const pS = fit([...ops, ...swap, ...pT], S.id, T.areaM2);
  if (!pS) return null;
  const push = [...pT, ...pS];
  if (!push.length) return null;
  return { kind: 'swap', target: T.id, notes: WET_TYPES.has(S.type) !== WET_TYPES.has(T.type) ? ['shaft'] : [], push };
}

/** Flächenunterschied, bis zu dem ein Tausch die Wände stehen lässt (m² bzw. Anteil der größeren Fläche) */
const SWAP_SAME_M2 = 0.5, SWAP_SAME_REL = 0.08;
/** bloßer Tausch (ohne Wandrücken) höchstens bei diesem Flächenunterschied, bezogen auf den gezogenen Raum (wie Tausch mit Größe) */
const SWAP_PLAIN_REL = 0.25;

/**
 * Tausch mit Größe (Nutzerziel 10.12.2026): für jeden Nachbarraum T derselben Wohnung, der noch kein Ziel ist – beide tauschen Art und
 * Lage, die gemeinsame Wand rückt, bis T die Fläche der Quelle hat (höchstens 25 % daneben). Gültig, wenn danach beide Räume ihre
 * Mindestfläche haben, Aufenthaltsräume ein Fenster und die Operationen ganz greifen.
 */
function sizedSwaps(base: FpVariant, ops: readonly PlanOp[], part: FpModel, plan: RoomMoveCandidates): RoomMoveCand[] {
  const S = part.rooms.find((r) => r.id === plan.source);
  if (!S?.unitId) return [];
  const have = new Set(plan.candidates.map((c) => c.target));
  const entrance = new Set(part.doors.filter((d) => d.kind === 'wohnungseingang').flatMap((d) => d.rooms).filter((x): x is string => !!x));
  const lit = (id: string) => part.windows.some((w) => w.roomId === id);
  const r0 = applyPlanOps(base, ops);
  const out: RoomMoveCand[] = [];
  for (const T of part.rooms) {
    if (T.id === S.id || T.unitId !== S.unitId || T.type === S.type) continue;
    // schon tauschbar und fast gleich groß: der bloße Tausch hält die Flächen
    if (have.has(T.id) && Math.abs(S.areaM2 - T.areaM2) <= Math.max(SWAP_SAME_M2, SWAP_SAME_REL * Math.max(S.areaM2, T.areaM2))) continue;
    if ((entrance.has(T.id) && !ENTRANCE_OK.has(S.type)) || (entrance.has(S.id) && !ENTRANCE_OK.has(T.type))) continue;
    if ((HABITABLE_TYPES.has(S.type) && !lit(T.id)) || (HABITABLE_TYPES.has(T.type) && !lit(S.id))) continue;
    const shared = part.walls.filter((w) => ((w.roomLeft === S.id && w.roomRight === T.id) || (w.roomLeft === T.id && w.roomRight === S.id)) && (w.kind === 'innen' || w.kind === 'virtuell') && !w.fixed && wallChain(part, w.id));
    if (!shared.length) continue;
    const need = S.areaM2 - T.areaM2;
    const swap: PlanOp[] = [{ op: 'room.set', id: S.id, type: T.type }, { op: 'room.set', id: T.id, type: S.type }];
    let best: { push: PlanOp[]; err: number } | null = null;
    for (const w of shared) {
      const grow = sideOfWall(w, T.at) > 0 ? -1 : 1;
      const l = Math.max(0.5, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]));
      let d = (need / l) * grow;
      let push: PlanOp[] = [];
      let got = T.areaM2;
      for (let it = 0; it < 4; it++) {
        const p = wallPushPlan(base, [...ops, ...swap], w.id, d);
        if (!p.ops.length) break;
        const r = applyPlanOps(base, [...ops, ...swap, ...p.ops]);
        if (r.skipped > r0.skipped) break;
        const a = roomArea(r, T.id);
        if (a === null) break;
        push = p.ops; got = a;
        const dA = a - T.areaM2;
        if (Math.abs(a - S.areaM2) < 0.1 || Math.abs(dA) < 1e-3 || Math.abs(p.delta) < Math.abs(d) - 1e-3) break;
        d = d * (need / dA);
      }
      if (!push.length) continue;
      const err = Math.abs(got - S.areaM2) / S.areaM2;
      if (err > 0.25) continue;
      const r = applyPlanOps(base, [...ops, ...swap, ...push]);
      const aS = roomArea(r, S.id) ?? 0, aT = roomArea(r, T.id) ?? 0;
      if (aT < roomMinArea(S.type) - 1e-6 || aS < roomMinArea(T.type) - 1e-6) continue;
      if (!best || err < best.err) best = { push, err };
    }
    // Hinweise des bloßen Tauschs (Bad fern der Leitungen: der Schacht wandert mit) bleiben
    const plain = plan.candidates.find((c) => c.kind === 'swap' && c.target === T.id);
    const notes = plain ? [...plain.notes] : WET_TYPES.has(S.type) !== WET_TYPES.has(T.type) ? ['shaft' as const] : [];
    if (best) out.push({ kind: 'swap', target: T.id, notes, push: best.push });
  }
  return out;
}


/** höchstens so viele Zielräume je Ziehen verbreitern (Rechenzeit beim Greifen) */
const WIDEN_TARGETS = 4;
/** so weit rückt eine Wand des Ziels zum Verbreitern (m) */
const WIDEN_STEPS = [0.5, 1];

/**
 * Ziel verbreitern (Nutzerziel 10.12.2026 „Ziehe ich einen Raum an eine andere Stelle, passt er sich den Gegebenheiten an, Wände werden
 * sinnvoll gesetzt“): für Räume der Wohnung ohne jede Lage – meist zu schmal (Diele, Flur, kleines Zimmer) – rückt eine Wand des Ziels in
 * einen Nachbarn (nicht die Quelle), der danach seine Mindestfläche behält; gibt es dann eine Lage, wird sie mit dem Wandrücken davor
 * angeboten (`prep`). Das Nachrechnen in roomDragPlan prüft sie wie jede andere.
 * Für alle Ziele zu teuer beim Greifen (Median ~160 ms): roomDragWiden rechnet es erst für den Raum unter dem Zeiger.
 */
export function widenedSpots(base: FpVariant, ops: readonly PlanOp[], part: FpModel, plan: RoomMoveCandidates, only?: string): RoomMoveCand[] {
  const S = part.rooms.find((r) => r.id === plan.source);
  if (!S?.unitId || !plan.removal) return [];
  const have = new Set(plan.candidates.map((c) => c.target));
  const r0 = applyPlanOps(base, ops);
  const out: RoomMoveCand[] = [];
  let budget = WIDEN_TARGETS;
  for (const T of part.rooms) {
    if (budget <= 0) break;
    if ((only && T.id !== only) || T.unitId !== S.unitId || T.id === S.id || have.has(T.id) || T.type === S.type) continue;
    budget--;
    let found: RoomMoveCand | null = null;
    for (const w of part.walls) {
      if (found) break;
      if (!(w.kind === 'innen' || w.kind === 'virtuell') || w.fixed || !(w.roomLeft === T.id || w.roomRight === T.id)) continue;
      const oId = w.roomLeft === T.id ? w.roomRight : w.roomLeft;
      const O = oId ? part.rooms.find((r) => r.id === oId) : undefined;
      if (!O || O.id === S.id || O.unitId !== S.unitId) continue;
      const grow = sideOfWall(w, T.at) > 0 ? -1 : 1;
      for (const d of WIDEN_STEPS) {
        const p = wallPushPlan(base, ops, w.id, d * grow);
        if (!p.ops.length) continue;
        const r = applyPlanOps(base, [...ops, ...p.ops]);
        if (r.skipped > r0.skipped) continue;
        const p2 = r.parts?.find((q) => q.walls[0]?.id === part.walls[0]?.id);
        const O2 = p2?.rooms.find((x) => x.id === O.id), T2 = p2?.rooms.find((x) => x.id === T.id);
        if (!p2 || !O2 || !T2 || T2.areaM2 <= T.areaM2 + 0.1 || O2.areaM2 < roomMinArea(O.type) - 1e-6) continue;
        const c = roomMoveCandidates(p2, r.variant.units, S.id).candidates.find((x): x is Extract<RoomMoveCand, { kind: 'move' }> => x.kind === 'move' && x.target === T.id);
        if (c) { found = { ...c, prep: p.ops }; break; }
      }
    }
    if (found) out.push(found);
  }
  return out;
}

/** Kennungen der Wände beim Nachrechnen (nie im Modell) */
const SIM_ID = '__sim';
/** feste Objekte an Leitungen: dürfen nie in einer neuen Wand bzw. im neuen Raum stehen bleiben */
const FIXED: ReadonlySet<string> = new Set(['kuechenzeile', 'kochinsel', 'wc', 'waschtisch', 'handwaschbecken', 'dusche', 'badewanne']);
/** Reihenfolge der Gründe je Möbel (der schwerste zählt) */
const CONFLICT_RANK: Record<RoomMoveConflict['why'], number> = { door: 0, noroom: 1, wall: 2, clearance: 3 };

/** höchstens so viele Lagen je Raum nachrechnen (die Kandidatensuche liefert sie nach Zielraum und Ecke geordnet) */
const ROOM_SIM_MAX = 20;

/**
 * Fehler an Möbeln einer Wohnung (Schlüssel): Bewegungsflächen bzw. Stellflächen (checkClearances, nur Fehler) und Möbel, die über ihren
 * Raum hinausragen (Ecken außerhalb des Raumpolygons, 3 cm Spiel wie MOEBEL-AUSSERHALB)
 */
export function furnitureErrors(part: FpModel, units: readonly FpUnit[], unitId: string | null): Set<string> {
  const rooms = new Set(part.rooms.filter((r) => r.unitId === unitId).map((r) => r.id));
  const ids = new Set(part.furniture.filter((f) => rooms.has(f.roomId)).map((f) => f.id));
  const out = new Set<string>();
  if (!ids.size) return out;
  for (const f of checkClearances(part, { subjects: ids })) if (f.severity === 'error') out.add(`${f.code}|${f.id}|${f.zone ?? ''}|${f.other ?? ''}`);
  for (const f of part.furniture) {
    if (!ids.has(f.id)) continue;
    const rect = furnitureRect(part, f), poly = polyOf(units, part, f.roomId);
    if (!rect || !poly) continue;
    const L = poly.map((p) => toLocal(part.frame, p));
    const inside = (p: FpModelPt) => {
      let c = false;
      for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i]!, b = L[j]!; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
      return c || L.some((a, i) => { const b = L[(i + 1) % L.length]!; const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)); return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t) <= 0.03; });
    };
    if (!rect.every(inside)) out.add(`AUSSERHALB|${f.id}`);
  }
  return out;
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
  if (best) return best;
  // Raum unter dem Zeiger nimmt die Quelle nicht auf (etwa ein Zimmer auf ein innenliegendes Bad): die nächste mögliche Lage bzw. der
  // nächste Tauschraum in Reichweite – der Raum rastet dort ein, statt nichts zu zeigen (Nutzerziel 10.12.2026 „überall hinschieben“)
  for (const c of plan.candidates) {
    let at: FpModelPt | null = null;
    if (c.kind === 'move') at = [c.rect.reduce((s, p) => s + p[0], 0) / c.rect.length, c.rect.reduce((s, p) => s + p[1], 0) / c.rect.length];
    else at = part.rooms.find((r) => r.id === c.target)?.at ?? null;
    if (!at) continue;
    const d = Math.hypot(at[0] - q[0], at[1] - q[1]);
    if (d < bd) { bd = d; best = c; }
  }
  return bd <= SNAP_REACH_M ? best : null;
}
/** Reichweite, in der ein Raum beim Ziehen an die nächste mögliche Lage springt (m) */
const SNAP_REACH_M = 4;

/** Vorschau beim Ziehen (PlanRoomDragLayer.svelte): Ring gebäudelokal */
export interface RoomDragShape { ring: PtM[]; /** 'ghost': der Raum am Zeiger */ kind: 'source' | 'move' | 'swap' | 'ghost'; active: boolean; label?: string; /** Konfliktlage (Warnfarbe) mit Begründung */ conflict?: string }
