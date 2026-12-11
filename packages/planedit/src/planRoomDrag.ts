// Raum per Ziehen tauschen bzw. versetzen (Nutzerwunsch 20.11.): Kandidaten und Lagen aus @plotra/planedit (planRoomMove.ts), hier die
// Operationen der Oberfläche samt Einrichtung. Dieselben Funktionen nutzen PlanSheet.svelte und der Fuzz (planFuzz.test.ts).
//
//   Einrichtung: Möbel entfallen nie (Nutzervorgabe). Jede Gruppe (Tisch mit Stühlen, Sofa mit Couchtisch, Sanitärobjekte einzeln)
//   wandert vollständig per furniture.move an eine freie Lage im anderen Raum – ganz im Raum, ohne Überdeckung, ohne Türaufschlag, ohne
//   mehr Fehler der Bewegungsflächen (STELLMASSE, checkClearances) als vorher. Findet sie keine, bleibt sie an der alten Stelle (beim
//   Versetzen gehört sie dann zum Nachbarn, der die alte Fläche übernimmt); die Oberfläche meldet die Zahl.

import { applyPlanOps, dtoRoomOf, furnitureBack, furnitureRect, placeFurniture, rectsOverlap, type PlanOp } from './planEdit.js';
import { roomMoveCandidates, roomMoveOps, type RoomMoveCand, type RoomMoveCandidates, type RoomMoveConflict } from './planRoomMove.js';
import { toLocal } from './planWall.js';
import { fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type FpUnit, type FpVariant, type PtM } from './floorPlanDto.js';
import { checkClearances } from '@plotra/engine/clearances';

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
    const placed = placeGroup(sim, units, roomId, g, clearanceErrors(orig, ids), relax);
    if (!placed) { left.push(g); continue; }
    sim.furniture = [...sim.furniture.filter((f) => !ids.has(f.id)), ...placed];
    for (const f of placed) ops.push({ op: 'furniture.move', id: f.id, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId });
  }
  return { ops, left };
}

/** Schritt „Raum versetzen“ bzw. „Räume tauschen“: Operationen und die Zahl der Möbel, die an ihrer alten Stelle bleiben */
export interface RoomDragStep { ops: PlanOp[]; left: number; /** Möbel des Ziels, die im neuen Raum bzw. in seiner Wand stehen blieben (Hauptmöbel der Gruppen) */ stranded?: string[] }

/**
 * Operationen für einen Kandidaten (ohne Gruppe) samt Einrichtung. Möbel entfallen nie: sie wandern als ganze Gruppe an eine freie Lage
 * im anderen Raum (furniture.move), sonst bleiben sie an ihrer alten Stelle (beim Versetzen gehören sie dann zum Nachbarn, der die
 * alte Fläche übernimmt). `base` + `ops` = Stand vor dem Schritt, `part`/`units` = derselbe Stand gerechnet.
 */
export function roomDragStep(base: FpVariant, ops: readonly PlanOp[], part: FpModel, units: readonly FpUnit[], plan: RoomMoveCandidates, cand: RoomMoveCand, newId: NewId): RoomDragStep {
  const core = roomMoveOps(part, units, plan, cand, (k) => newId('wall', k));
  if (!core.length) return { ops: [], left: 0 };
  const count = (gs: readonly FpModelFurniture[][]) => gs.reduce((t, g) => t + g.length, 0);
  if (cand.kind === 'swap') {
    const gS = groupsIn(part, plan.source), gT = groupsIn(part, cand.target);
    if (!gS.length && !gT.length) return { ops: core, left: 0 };
    // beide Räume geräumt gedacht; was nicht passt, bleibt stehen und ist für die andere Richtung ein Hindernis (bis nichts mehr wechselt)
    const key = (g: readonly FpModelFurniture[]) => g[0]!.id;
    let stayS = new Set<string>(), stayT = new Set<string>();
    for (let round = 0; round < 6; round++) {
      // wandernde Gruppen aus dem Stand genommen (stehen sich nicht selbst im Weg), bleibende stehen
      const sim: FpModel = { ...part, furniture: part.furniture.filter((f) => ![...gS, ...gT].some((g) => !(stayS.has(key(g)) || stayT.has(key(g))) && g.some((x) => x.id === f.id))) };
      const toT = moveGroups(sim, part, units, cand.target, gS.filter((g) => !stayS.has(key(g))), true);
      const toS = moveGroups(sim, part, units, plan.source, gT.filter((g) => !stayT.has(key(g))), true);
      const s2 = new Set([...stayS, ...toT.left.map(key)]), t2 = new Set([...stayT, ...toS.left.map(key)]);
      if (s2.size === stayS.size && t2.size === stayT.size) return { ops: [...core, ...toT.ops, ...toS.ops], left: count(gS.filter((g) => stayS.has(key(g)))) + count(gT.filter((g) => stayT.has(key(g)))) };
      stayS = s2; stayT = t2;
    }
    // (nicht erreicht: die Mengen wachsen nur) – zur Sicherheit nichts bewegen
    return { ops: core, left: count(gS) + count(gT) };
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
  const bad = new Set(checkClearances(part).filter((x) => x.severity === 'error').map((x) => x.id));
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
  const plan = roomMoveCandidates(part, units, roomId);
  if (!plan.removal || !plan.candidates.some((c) => c.kind === 'move')) return plan;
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
  return best;
}

/** Vorschau beim Ziehen (PlanRoomDragLayer.svelte): Ring gebäudelokal */
export interface RoomDragShape { ring: PtM[]; kind: 'source' | 'move' | 'swap'; active: boolean; label?: string; /** Konfliktlage (Warnfarbe) mit Begründung */ conflict?: string }
