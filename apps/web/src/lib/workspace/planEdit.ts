// Grundriss-Editor, Grundstufe (Dok. 52 E1): Bearbeitungen als Liste von Operationen auf dem Bauteilmodell einer Variante.
// Reine Funktionen ohne Zustand und ohne DOM: Operationen anwenden, Möbel an Wänden fangen und drehen, Türen auf ihrer Wand
// führen, schnelle Prüfungen. Die Ausgangsfassung (`base`) bleibt unverändert; angezeigt wird immer base + ops.
//
// Koordinaten: Das Modell rechnet je Teilstück in seinem Rahmen (`frame`, siehe floorPlanDto.ts), die Oberfläche in
// gebäudelokalen Metern. toModel/fpModelToBuilding rechnen um. Winkel in Grad gegen den Uhrzeigersinn im Modellrahmen.

import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpRoom, type FpUnit, type FpVariant, type PtM } from './floorPlanDto';

import type { PlanOp } from './planEditTypes';
import { moveWall } from './planWall';
import { NEW_DOOR, addWall, removeWall } from './planRoomEdit';
import { applyOpeningOp, checkOpenings, isOpeningOp, mergeOpeningOps, type OpeningIssueCode } from './planOpening';
export type { PlanOp } from './planEditTypes';

export interface PlanEditResult {
  /** Variante mit bearbeitetem Modell und umbenannten Räumen; `drawing` bleibt die der Ausgangsfassung */
  variant: FpVariant;
  /** bearbeitete Teilstücke des Modells (null: Variante ohne lesbares Modell – nichts bearbeitbar) */
  parts: FpModel[] | null;
  /** Wände, deren Öffnungen sich geändert haben: sie werden ganz aus dem Modell gezeichnet */
  touchedWalls: Set<string>;
  /** entfernte Möbel (Hauptobjekte, mit ihrer Gruppe) */
  removed: Set<string>;
  /** hinzugefügte und getauschte Möbel: gezeichnet aus dem Symbolkatalog (planFurniture.ts), nicht aus `drawing` */
  catalog: Set<string>;
  /** Räume, die durch Einfügen einer Wand neu entstanden sind */
  newRooms: Set<string>;
  /** Operationen, deren Bauteil es in der Ausgangsfassung nicht gibt */
  skipped: number;
}

export interface PlanIssue { id: string; code: 'MOEBEL-AUSSERHALB' | 'MOEBEL-UEBERLAPPT' | 'TUER-PFEILER' | 'TUER-AUSSERHALB' | 'RAUM-KLEIN' | 'RAUM-ZUGANG' | 'RAUM-DURCHGANG' | OpeningIssueCode; message_de: string }

/** kleinere Räume meldet die Prüfung (neu entstandene und durch Wände veränderte) */
export const MIN_ROOM_M2 = 1.5;

/** kleinster Pfeiler zwischen zwei Öffnungen bzw. zum Wandende (wie die Prüfregel PFEILER des Generators) */
export const MIN_PIER_M = 0.115;
/** Abstand, in dem ein Möbel an eine Wandfläche gefangen wird */
export const SNAP_M = 0.3;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const normDeg = (d: number): number => r3(((d % 360) + 360) % 360);

/** gebäudelokaler Punkt → Modellrahmen des Teilstücks */
export function toModel(frame: FpModel['frame'], p: PtM): FpModelPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}

interface WallAxis { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): WallAxis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
/** Lage längs (ab a) und quer (links positiv) zur Achse */
const onAxis = (ax: WallAxis, p: FpModelPt): { t: number; offset: number } => {
  const dx = p[0] - ax.w.a[0], dy = p[1] - ax.w.a[1];
  return { t: dx * ax.ex + dy * ax.ey, offset: dx * -ax.ey + dy * ax.ex };
};

export const partOfFurniture = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.furniture.some((f) => f.id === id));
export const partOfDoor = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.doors.some((d) => d.id === id));
export const partOfRoom = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.rooms.some((r) => r.id === id));

/** Mitte der Rückseite eines Möbels im Modellrahmen; ohne Bezugswand null (nicht bearbeitbar) */
export function furnitureBack(part: FpModel, f: FpModelFurniture): FpModelPt | null {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  return w ? fpWallPoint(w, f.t, f.offset) : null;
}
/** Umriss eines Möbels (Länge w längs der Drehrichtung, Tiefe d quer dazu) als Ring im Modellrahmen */
export function furnitureRect(part: FpModel, f: FpModelFurniture): FpModelPt[] | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const rad = (f.rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad);
  const h = f.w / 2;
  return [
    [back[0] - lx * h, back[1] - ly * h],
    [back[0] + lx * h, back[1] + ly * h],
    [back[0] + lx * h - ly * f.d, back[1] + ly * h + lx * f.d],
    [back[0] - lx * h - ly * f.d, back[1] - ly * h + lx * f.d]
  ];
}

/**
 * Lage eines Möbels aus der Mitte seiner Rückseite (Modellrahmen) und seiner Drehung: gefangen an der Wandfläche der nächsten
 * Wand, die parallel hinter ihm liegt – auch in einem anderen Raum als bisher, Möbel dürfen den Raum wechseln (innerhalb SNAP_M); sonst frei, bezogen auf die nächste parallele Wand dahinter
 * bzw. die bisherige Bezugswand.
 */
export function placeFurniture(part: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number): { t: number; offset: number; rotation: number; refWallId: string | null; snapped: boolean } {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad);
  const dxD = -ly, dyD = lx; // Tiefe zeigt in den Raum
  let best: { ax: WallAxis; dist: number; sign: number; t: number } | null = null;
  for (const w of part.walls) {
    if (!(w.thickness > 0)) continue;
    const ax = axisOf(w);
    if (!(ax.len > 0) || Math.abs(lx * ax.ey - ly * ax.ex) > 0.02) continue; // parallel zur Länge
    const { t, offset } = onAxis(ax, back);
    if (t < -f.w / 2 || t > ax.len + f.w / 2) continue;
    const sign = offset >= 0 ? 1 : -1;
    // die Wand liegt hinter dem Möbel: von der Achse zur Rückseite geht es in Tiefenrichtung
    if (sign * (-ax.ey * dxD + ax.ex * dyD) < 0.5) continue;
    const dist = Math.abs(offset) - w.thickness / 2;
    if (!best || Math.abs(dist) < Math.abs(best.dist)) best = { ax, dist, sign, t };
  }
  if (best && best.dist <= SNAP_M && best.dist >= -SNAP_M) {
    return { t: r3(best.t), offset: r3((best.sign * best.ax.w.thickness) / 2), rotation: normDeg(rotation), refWallId: best.ax.w.id, snapped: true };
  }
  const ref = best?.ax ?? (f.refWallId ? part.walls.filter((w) => w.id === f.refWallId).map(axisOf)[0] : undefined);
  if (!ref) return { t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId, snapped: false };
  const { t, offset } = onAxis(ref, back);
  return { t: r3(t), offset: r3(offset), rotation: normDeg(rotation), refWallId: ref.w.id, snapped: false };
}

/** Möbel um seine Mitte um `deltaDeg` drehen (Vielfache von 90°), danach wie beim Verschieben fangen */
export function rotateFurniture(part: FpModel, f: FpModelFurniture, deltaDeg: number): ReturnType<typeof placeFurniture> | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const r0 = (f.rotation * Math.PI) / 180, r1 = ((f.rotation + deltaDeg) * Math.PI) / 180;
  const c: FpModelPt = [back[0] - Math.sin(r0) * (f.d / 2), back[1] + Math.cos(r0) * (f.d / 2)];
  const nb: FpModelPt = [c[0] + Math.sin(r1) * (f.d / 2), c[1] - Math.cos(r1) * (f.d / 2)];
  return placeFurniture(part, f, nb, f.rotation + deltaDeg);
}

/** zulässige Lage einer Tür auf ihrer Wand, möglichst nah an `t`: innerhalb der Wand, mit Pfeiler zu den anderen Öffnungen */
export function clampDoorT(part: FpModel, d: FpModelDoor, t: number): number {
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return d.t;
  const len = axisOf(w).len;
  const h = d.width / 2;
  const lo = h + MIN_PIER_M, hi = len - h - MIN_PIER_M;
  if (hi < lo) return d.t;
  // gesperrte Bereiche für die Türmitte: andere Öffnungen ± (eigene halbe Breite + Pfeiler)
  const blocked: [number, number][] = [];
  const others = [...part.doors.filter((x) => x.id !== d.id), ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === d.wallId);
  for (const o of others) {
    // deckungsgleiche Öffnung (Fenstertür zur Freisitztür) zählt nicht gegen sich selbst
    blocked.push([o.t - o.width / 2 - h - MIN_PIER_M, o.t + o.width / 2 + h + MIN_PIER_M]);
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const free: [number, number][] = [];
  let cur = lo;
  for (const [b0, b1] of blocked) {
    if (b0 > cur) free.push([cur, Math.min(b0, hi)]);
    cur = Math.max(cur, b1);
    if (cur >= hi) break;
  }
  if (cur < hi) free.push([cur, hi]);
  const ok = free.filter(([a, b]) => b >= a);
  if (!ok.length) return d.t;
  let best = d.t, bd = Infinity, seg: [number, number] = [d.t, d.t];
  for (const [a, b] of ok) {
    const c = Math.max(a, Math.min(b, t));
    if (Math.abs(c - t) < bd) { bd = Math.abs(c - t); best = c; seg = [a, b]; }
  }
  // auf Millimeter runden, am Rand aber nach innen – sonst fehlt dem Pfeiler ein halber Millimeter und die Prüfung schlägt an
  const r = r3(best);
  if (r > seg[1]) return Math.floor(seg[1] * 1000) / 1000;
  if (r < seg[0]) return Math.ceil(seg[0] * 1000) / 1000;
  return r;
}

/** Lage für eine neue Tür der Breite `width` auf der Wand, möglichst nah an `t`, mit Pfeilern; null, wenn kein Platz ist */
export function freeDoorT(part: FpModel, wallId: string, width: number, t: number): number | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const probe: FpModelDoor = { id: '', wallId, t, width, height: 0, clearWidth: 0, clearHeight: 0, hinge: 'a', swing: 'in', swingInto: null, kind: 'innen', rooms: [null, null] };
  const c = clampDoorT(part, probe, t);
  const len = axisOf(w).len, h = width / 2;
  if (c - h < MIN_PIER_M - 1e-6 || c + h > len - MIN_PIER_M + 1e-6) return null;
  const others = [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === wallId);
  return others.some((o) => Math.abs(o.t - c) < (o.width + width) / 2 + MIN_PIER_M - 1e-6) ? null : c;
}

function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function distToRing(p: PtM, ring: readonly PtM[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
}

/** Raum der Variante (units[].rooms), in dem der Punkt des Modellraums liegt: [Wohnungsindex im Array, Raumindex] */
export function dtoRoomOf(v: Pick<FpVariant, 'units'>, part: FpModel, modelRoomId: string): { ui: number; ri: number; room: FpRoom } | null {
  const mr = part.rooms.find((r) => r.id === modelRoomId);
  if (!mr) return null;
  const p = fpModelToBuilding(part.frame, mr.at);
  for (let ui = 0; ui < v.units.length; ui++) {
    const rooms = v.units[ui]!.rooms;
    for (let ri = 0; ri < rooms.length; ri++) if (rooms[ri]!.polygon.length >= 3 && inRing(p, rooms[ri]!.polygon)) return { ui, ri, room: rooms[ri]! };
  }
  return null;
}

/** Operationen auf die Ausgangsfassung anwenden */
export function applyPlanOps(base: FpVariant, ops: readonly PlanOp[]): PlanEditResult {
  const parsed = parseFpModel(base);
  const touchedWalls = new Set<string>();
  const removed = new Set<string>();
  const catalog = new Set<string>();
  const newRooms = new Set<string>();
  if (!parsed) return { variant: base, parts: null, touchedWalls, removed, catalog, newRooms, skipped: ops.length };
  // tiefe Kopie: Operationen ändern Wände, Türen, Räume, Freisitze an Ort und Stelle – die Ausgangsfassung (oft reaktiver Zustand) darf
  // dabei nie mitverändert werden (sonst Svelte state_unsafe_mutation und eine verfälschte eingefrorene Fassung)
  const parts: FpModel[] = JSON.parse(JSON.stringify(parsed)) as FpModel[];
  let units = base.units;
  let skipped = 0;
  for (const op of ops) {
    if (op.op === 'furniture.move') {
      const part = partOfFurniture(parts, op.id);
      const f = part?.furniture.find((x) => x.id === op.id);
      const ref = op.refWallId === undefined ? f?.refWallId : op.refWallId;
      if (!part || !f || (ref && !part.walls.some((w) => w.id === ref))) { skipped++; continue; }
      f.t = op.t; f.offset = op.offset; f.rotation = op.rotation; f.refWallId = ref ?? null;
      // der Raum folgt der neuen Lage (Möbel dürfen den Raum wechseln; sonst unterschieden sich Hinzufügen + Verschieben und
      // Hinzufügen an der neuen Stelle, die compactOps daraus macht – Fuzz 18.11.)
      if (catalog.has(f.id)) f.roomId = roomAtFurniture(part, { units }, f) ?? f.roomId;
    } else if (op.op === 'furniture.remove') {
      const part = partOfFurniture(parts, op.id);
      if (!part) { skipped++; continue; }
      const main = part.furniture.find((x) => x.id === op.id)!;
      const key = main.group ?? main.id;
      removed.add(key);
      part.furniture = part.furniture.filter((x) => x.id !== key && x.group !== key);
    } else if (op.op === 'door.move') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      if (!part || !d) { skipped++; continue; }
      d.t = op.t;
      touchedWalls.add(d.wallId);
    } else if (op.op === 'door.flip') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      if (!part || !d) { skipped++; continue; }
      if (op.hinge) d.hinge = op.hinge;
      if (op.swingInto !== undefined) d.swingInto = op.swingInto;
    } else if (op.op === 'room.rename') {
      const part = partOfRoom(parts, op.id);
      const hit = part ? dtoRoomOf({ units }, part, op.id) : null;
      if (!part || !hit) { skipped++; continue; }
      units = units.map((u, ui) => (ui !== hit.ui ? u : { ...u, rooms: u.rooms.map((r, ri) => (ri !== hit.ri ? r : { ...r, ...(op.label !== undefined ? { label: op.label } : {}), ...(op.type !== undefined ? { type: op.type } : {}) })) }));
      if (op.type !== undefined) part.rooms = part.rooms.map((r) => (r.id === op.id ? { ...r, type: op.type! } : r));
    } else if (op.op === 'wall.move') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const r = part ? moveWall(part, units, op.id, op.delta) : null;
      if (!r) { skipped++; continue; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
    } else if (op.op === 'wall.remove') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const r = part ? removeWall(part, units, op.id) : null;
      if (!r) { skipped++; continue; }
      units = r.units;
      newRooms.delete(r.removedRoom);
      touchedWalls.delete(op.id);
    } else if (op.op === 'wall.add') {
      const part = partOfRoom(parts, op.roomId);
      const r = part ? addWall(part, units, op) : null;
      if (!r) { skipped++; continue; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      newRooms.add(r.newRoom);
    } else if (op.op === 'door.add') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.wallId));
      const w = part?.walls.find((x) => x.id === op.wallId);
      if (!part || !w || w.kind !== 'innen' || !(w.thickness > 0) || parts.some((p) => p.doors.some((d) => d.id === op.id))) { skipped++; continue; }
      const width = op.width ?? NEW_DOOR.width;
      const k = width / NEW_DOOR.width;
      part.doors.push({ id: op.id, wallId: w.id, t: op.t, width, height: NEW_DOOR.height, clearWidth: Math.round(NEW_DOOR.clearWidth * k * 1000) / 1000, clearHeight: NEW_DOOR.clearHeight, hinge: 'a', swing: 'in', swingInto: w.roomLeft ?? w.roomRight ?? null, kind: 'innen', rooms: [w.roomLeft ?? null, w.roomRight ?? null] });
      touchedWalls.add(w.id);
    } else if (op.op === 'door.remove') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      // nur Innentüren: Wohnungseingang und Freisitztür gehören zur Teilung bzw. Fassade
      if (!part || !d || d.kind !== 'innen') { skipped++; continue; }
      part.doors = part.doors.filter((x) => x.id !== op.id);
      touchedWalls.add(d.wallId);
    } else if (op.op === 'furniture.add') {
      const part = op.refWallId ? parts.find((p) => p.walls.some((w) => w.id === op.refWallId)) : undefined;
      if (!part || parts.some((p) => p.furniture.some((f) => f.id === op.id)) || !(op.w > 0) || !(op.d > 0)) { skipped++; continue; }
      const f: FpModelFurniture = { id: op.id, type: op.type, roomId: '', refWallId: op.refWallId, t: op.t, offset: op.offset, rotation: op.rotation, w: op.w, d: op.d };
      f.roomId = roomAtFurniture(part, { units }, f) ?? '';
      part.furniture.push(f);
      catalog.add(op.id);
    } else if (op.op === 'furniture.swap') {
      const part = partOfFurniture(parts, op.id);
      const f = part?.furniture.find((x) => x.id === op.id);
      const ref = op.refWallId === undefined ? f?.refWallId : op.refWallId;
      if (!part || !f || f.group !== undefined && f.group !== f.id || !(op.w > 0) || !(op.d > 0) || (ref && !part.walls.some((w) => w.id === ref))) { skipped++; continue; }
      f.type = op.type; f.w = op.w; f.d = op.d; f.t = op.t; f.offset = op.offset; f.rotation = op.rotation; f.refWallId = ref ?? null;
      // die Gruppe (Stühle, Couchtisch) gehört zum alten Möbel
      part.furniture = part.furniture.filter((x) => x.id === f.id || x.group !== f.id);
      catalog.add(op.id);
    } else if (isOpeningOp(op)) {
      // Fenster und Türen (planOpening.ts)
      if (!applyOpeningOp(parts, units, op, touchedWalls)) skipped++;
    }
  }
  return { variant: withAreas(base, units, parts), parts, touchedWalls, removed, catalog, newRooms, skipped };
}

/** Raum (Modell), in dem die Mitte eines Möbels steht */
function roomAtFurniture(part: FpModel, v: Pick<FpVariant, 'units'>, f: FpModelFurniture): string | null {
  const rect = furnitureRect(part, f);
  if (!rect) return null;
  const c = fpModelToBuilding(part.frame, [rect.reduce((s, p) => s + p[0], 0) / 4, rect.reduce((s, p) => s + p[1], 0) / 4]);
  const poly = v.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && inRing(c, r.polygon))?.polygon;
  return poly ? (part.rooms.find((r) => inRing(fpModelToBuilding(part.frame, r.at), poly))?.id ?? null) : null;
}

/**
 * Wohnflächen nachführen: geänderte Raumflächen ändern die Wohnfläche der Wohnung um denselben Betrag (die Freisitzanteile bleiben),
 * die Kennzahlen der Variante folgen (Summe der Wohnflächen, Effizienz).
 */
function withAreas(base: FpVariant, units: FpUnit[], parts: FpModel[]): FpVariant {
  if (units === base.units) return { ...base, units, model: parts };
  const sum = (u: FpUnit) => u.rooms.reduce((s, r) => s + r.areaM2, 0);
  const next = units.map((u) => {
    const u0 = base.units.find((x) => x.index === u.index);
    if (!u0 || u === u0) return u;
    const d = sum(u) - sum(u0);
    return Math.abs(d) < 0.005 ? u : { ...u, woflvM2: Math.round((u0.woflvM2 + d) * 100) / 100 };
  });
  const m = base.metrics;
  if (!m) return { ...base, units: next, model: parts };
  const wohn = Math.round((m.wohnflaecheM2 + next.reduce((s, u) => s + u.woflvM2, 0) - base.units.reduce((s, u) => s + u.woflvM2, 0)) * 100) / 100;
  return { ...base, units: next, model: parts, metrics: { ...m, wohnflaecheM2: wohn, effizienz: m.wohnflaecheM2 > 0 ? Math.round(m.effizienz * (wohn / m.wohnflaecheM2) * 10000) / 10000 : m.effizienz } };
}

/**
 * Räume, die von einer Wohnungstür aus über Innentüren, Wandöffnungen und virtuelle Wände erreichbar sind; null, wenn das Teilstück
 * keine Wohnungstür kennt (dann ist keine Aussage möglich).
 */
/** Individualräume: Zugang durch einen solchen Raum macht den dahinter liegenden zum „gefangenen“ Raum (RAUM-DURCHGANG) */
const PRIVATE_ROOM_TYPES = new Set(['SCHLAFEN', 'ZIMMER']);

/**
 * Räume einer Wohnung, die von der Wohnungstür aus erreichbar sind. `noPass`: Raumarten, die betreten, aber nicht durchquert werden
 * dürfen (für RAUM-DURCHGANG: ein Zimmer, das nur durch ein anderes Zimmer erreichbar ist).
 */
export function reachableRooms(part: FpModel, noPass?: ReadonlySet<string>): Set<string> | null {
  const adj = new Map<string, Set<string>>();
  const link = (a: string | null | undefined, b: string | null | undefined) => {
    if (!a || !b || a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const d of part.doors) if (d.kind === 'innen') link(d.rooms[0], d.rooms[1]);
  for (const o of part.openings ?? []) link(o.rooms[0], o.rooms[1]);
  for (const w of part.walls) if (w.kind === 'virtuell') link(w.roomLeft, w.roomRight);
  const unitRoom = new Set(part.rooms.filter((r) => r.unitId).map((r) => r.id));
  const start = part.doors.filter((d) => d.kind === 'wohnungseingang').flatMap((d) => d.rooms).filter((r): r is string => !!r && unitRoom.has(r));
  if (!start.length) return null;
  const seen = new Set(start);
  const queue = [...start];
  const blocked = noPass ? new Set(part.rooms.filter((r) => noPass.has(r.type)).map((r) => r.id)) : null;
  while (queue.length) {
    const cur = queue.pop()!;
    // Startraum (Diele) wird immer durchquert; ein gesperrter Raum ist erreichbar, führt aber nicht weiter
    if (blocked?.has(cur) && !start.includes(cur)) continue;
    for (const n of adj.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

/** Rechtecke überlappen (Trennachsen-Test), mit Spiel `gap` */
export function rectsOverlap(a: readonly FpModelPt[], b: readonly FpModelPt[], gap: number): boolean {
  for (const ring of [a, b]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const l = Math.hypot(nx, ny) || 1;
      const pr = (r: readonly FpModelPt[]) => r.map((v) => (v[0] * nx + v[1] * ny) / l);
      const pa = pr(a), pb = pr(b);
      if (Math.max(...pa) <= Math.min(...pb) + gap || Math.max(...pb) <= Math.min(...pa) + gap) return false;
    }
  }
  return true;
}

/** schnelle Prüfungen der bearbeiteten Variante: nur Bauteile, die eine Operation berührt hat */
export function checkPlanEdit(res: PlanEditResult, ops: readonly PlanOp[]): PlanIssue[] {
  const parts = res.parts;
  if (!parts) return [];
  const out: PlanIssue[] = [];
  const movedFurn = new Set(ops.filter((o) => o.op === 'furniture.move' || o.op === 'furniture.add' || o.op === 'furniture.swap').map((o) => o.id));
  const movedDoor = new Set(ops.filter((o) => o.op === 'door.move' || o.op === 'door.add').map((o) => o.id));
  const removedFurn = new Set(ops.filter((o) => o.op === 'furniture.remove').map((o) => o.id));
  const wallOps = ops.some((o) => o.op === 'wall.move' || o.op === 'wall.add' || o.op === 'wall.remove');
  // Räume, deren Größe bzw. Zugang zu prüfen ist: neu entstandene und die an geänderten Wänden
  const checkRooms = new Set(res.newRooms);
  const accessRooms = new Set(res.newRooms);
  // Zugang neu prüfen: Tür entfernt, Raum geteilt oder Tür auf eine andere Wand gesetzt (Browsertest 18.11.: gefangener Raum blieb unbemerkt)
  const doorsGone = ops.some((o) => o.op === 'door.remove' || o.op === 'wall.add' || o.op === 'door.rehost');
  // geänderte Wände: Möbel der anliegenden Räume bzw. mit der Wand als Bezug und Türen auf den Wänden mitprüfen
  if (wallOps || doorsGone) {
    for (const part of parts) {
      const rooms = new Set(part.walls.filter((w) => res.touchedWalls.has(w.id)).flatMap((w) => [w.roomLeft, w.roomRight]).filter((x): x is string => !!x));
      if (wallOps) {
        for (const r of rooms) checkRooms.add(r);
        for (const f of part.furniture) if ((rooms.has(f.roomId) || (f.refWallId && res.touchedWalls.has(f.refWallId))) && !removedFurn.has(f.id) && (f.group === undefined || f.group === f.id)) movedFurn.add(f.id);
        for (const d of part.doors) if (res.touchedWalls.has(d.wallId) && d.kind !== 'freisitz') movedDoor.add(d.id);
      }
      if (doorsGone) for (const r of rooms) accessRooms.add(r);
    }
  }
  for (const part of parts) {
    // Erreichbarkeit je Wohnung von der Wohnungstür aus: über Innentüren, Wandöffnungen und offene (virtuelle) Kanten; die Balkontür
    // zählt nicht (Browsertest 17.11.: nach dem Entfernen der Dielentür galt der Wohnraum wegen seiner Balkontür als erreichbar)
    const reached = reachableRooms(part);
    let direct: Set<string> | null | undefined;
    for (const r of part.rooms) {
      if (!r.unitId) continue;
      if (checkRooms.has(r.id) && r.areaM2 < MIN_ROOM_M2) out.push({ id: r.id, code: 'RAUM-KLEIN', message_de: 'Der Raum ist sehr klein.' });
      if (!accessRooms.has(r.id)) continue;
      if (reached && !reached.has(r.id)) out.push({ id: r.id, code: 'RAUM-ZUGANG', message_de: 'Der Raum ist von der Wohnungstür aus nicht erreichbar.' });
      else if (reached && PRIVATE_ROOM_TYPES.has(r.type) && !(direct ??= reachableRooms(part, PRIVATE_ROOM_TYPES))?.has(r.id))
        out.push({ id: r.id, code: 'RAUM-DURCHGANG', message_de: 'Der Raum ist nur durch ein anderes Zimmer erreichbar (gefangener Raum).' });
    }
  }
  for (const part of parts) {
    for (const f of part.furniture) {
      if (!movedFurn.has(f.id)) continue;
      const rect = furnitureRect(part, f);
      if (!rect) continue;
      // Maßgeblich ist der Raum, in dem das Möbel jetzt steht (Mitte), nicht der, in dem es der Generator aufgestellt hat
      const ring = rect.map((p) => fpModelToBuilding(part.frame, p));
      const c = { x: ring.reduce((a, p) => a + p.x, 0) / ring.length, y: ring.reduce((a, p) => a + p.y, 0) / ring.length };
      const poly = res.variant.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && inRing(c, r.polygon))?.polygon;
      if (!poly) out.push({ id: f.id, code: 'MOEBEL-AUSSERHALB', message_de: 'Das Möbel steht außerhalb der Räume.' });
      else if (ring.some((b) => !inRing(b, poly) && distToRing(b, poly) > 0.03)) out.push({ id: f.id, code: 'MOEBEL-AUSSERHALB', message_de: 'Das Möbel ragt über die Raumgrenze.' });
      const key = f.group ?? f.id;
      for (const o of part.furniture) {
        if (o.id === f.id || (o.group ?? o.id) === key) continue;
        const or = furnitureRect(part, o);
        if (or && rectsOverlap(rect, or, 0.02)) { out.push({ id: f.id, code: 'MOEBEL-UEBERLAPPT', message_de: 'Das Möbel steht auf einem anderen Möbel.' }); break; }
      }
    }
    for (const d of part.doors) {
      if (!movedDoor.has(d.id)) continue;
      const w = part.walls.find((x) => x.id === d.wallId);
      if (!w) continue;
      const len = axisOf(w).len;
      if (d.t - d.width / 2 < MIN_PIER_M - 1e-6 || d.t + d.width / 2 > len - MIN_PIER_M + 1e-6) out.push({ id: d.id, code: 'TUER-AUSSERHALB', message_de: 'Die Tür sitzt zu nah am Wandende.' });
      const others = [...part.doors.filter((x) => x.id !== d.id), ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === d.wallId);
      if (others.some((o) => Math.abs(o.t - d.t) < (o.width + d.width) / 2 + MIN_PIER_M - 1e-6)) out.push({ id: d.id, code: 'TUER-PFEILER', message_de: 'Zwischen Tür und nächster Öffnung bleibt kein Pfeiler.' });
    }
  }
  // Fenster und Türen: Pfeiler und Belichtung (planOpening.ts)
  out.push(...checkOpenings(res, ops, out));
  return out;
}

/** aufeinanderfolgende Operationen desselben Bauteils und derselben Art zu einer zusammenfassen (Ziehen = eine Operation) */
export function compactOps(ops: readonly PlanOp[]): PlanOp[] {
  const out: PlanOp[] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    // Fenster und Türen (planOpening.ts): ersetzt bzw. hebt auf
    const merged = last ? mergeOpeningOps(last, op) : undefined;
    if (merged !== undefined) { out.pop(); if (merged) out.push(merged); continue; }
    // Wandversatz nur in derselben Richtung zusammenfassen: hin und zurück ist nicht dasselbe wie die Summe – gehaltene Anschlusswände
    // bleiben beim Hinschieben stehen und folgen danach nicht mehr (Fuzz 18.11.: nach dem Speichern sah der Plan anders aus)
    if (last && last.op === 'wall.move' && op.op === 'wall.move' && last.id === op.id && Math.sign(last.delta) === Math.sign(op.delta)) {
      out[out.length - 1] = { ...last, delta: Math.round((last.delta + op.delta) * 10000) / 10000 };
    } else if (last && last.op === op.op && last.id === op.id && (op.op === 'furniture.move' || op.op === 'door.move' || op.op === 'furniture.swap')) out[out.length - 1] = op;
    // Hinzufügen und gleich danach Verschieben bzw. Tauschen: ein Hinzufügen in der neuen Lage
    else if (last && last.id === op.id && (last.op === 'furniture.add' || last.op === 'furniture.swap') && op.op === 'furniture.move') out[out.length - 1] = { ...last, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId === undefined ? last.refWallId ?? null : op.refWallId };
    else if (last && last.id === op.id && last.op === 'furniture.add' && op.op === 'furniture.swap') out[out.length - 1] = { ...last, type: op.type, w: op.w, d: op.d, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId === undefined ? last.refWallId : op.refWallId };
    else if (last && last.id === op.id && last.op === 'door.add' && op.op === 'door.move') out[out.length - 1] = { ...last, t: op.t };
    // Hinzufügen und gleich wieder Entfernen hebt sich auf
    else if (last && last.id === op.id && ((last.op === 'furniture.add' && op.op === 'furniture.remove') || (last.op === 'door.add' && op.op === 'door.remove') || (last.op === 'wall.add' && op.op === 'wall.remove'))) out.pop();
    else out.push(op);
  }
  return out;
}
