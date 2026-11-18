// Grundriss-Editor E2 (Dok. 57 §2): die Wand-Operationen des Editors auf dem Wandgraphen (lib/planGraph). Die Räume werden aus den
// Wänden abgeleitet statt je Operation per Polygonverknüpfung gepflegt.
//
//   wall.move   Kette parallel verschieben (Grenzen wie bisher: planWall.ts wallChain/wallMoveRange)
//   wall.remove Innenwand löschen (Räume verschmelzen)
//   wall.add    Raum mit einer Wand durch Punkt und Winkel teilen (Sehne der lichten Fläche, Enden T-Stoß)
//   wall.draw   freie Wand von a nach b, beliebiger Winkel, T-Anschluss oder freies Ende (E3-Werkzeuge setzen darauf auf)
//   wall.split  Wand teilen (w12 → w12.1, w12.2)
//   node.move   Knoten verschieben (Wände drehen bzw. strecken sich)
//
// Teilen/Verbinden von Räumen ergibt sich aus dem Flächenvergleich (planGraph/sync.ts), der Wohnungstyp wird nachgezählt.

import type { FpModel, FpModelDoor, FpModelPt, FpModelWall, FpUnit } from './floorPlanDto';
import { wallsAt, hostOf } from '../planGraph/graph';
import { faceAt, graphAndFaces, keyholeRing } from '../planGraph/faces';
import { addWall as gAddWall, moveChain, moveNode, removeWall as gRemoveWall, splitWall } from '../planGraph/ops';
import { applyGraphEdit, dtoRoomIndex, type GraphEditResult } from '../planGraph/sync';
import { dist, onSeg, segDist, type Pt } from '../planGraph/geom';
import { faceMoves, moveWall as legacyMoveWall, shiftFace, wallChain, wallMoveRange } from './planWall';
import { addWall as legacyAddWall, removeWall as legacyRemoveWall } from './planRoomEdit';
import { clearGraphFailure, lastGraphFailure } from '../planGraph/sync';

/** Stärke einer eingefügten Innenwand (wie die Ausbauwände des Generators) */
export const NEW_WALL_M = 0.1;
/** Tür in einer eingefügten Wand: Rohbaumaß und lichte Maße nach DIN 18100 (wie die Innentüren des Generators) */
export const NEW_DOOR = { width: 0.885, height: 2.135, clearWidth: 0.81, clearHeight: 2.06 } as const;
const PIER_M = 0.115;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

type Origin = { origin?: 'generator' | 'nutzer'; parent?: string };
const isUserWall = (w: FpModelWall): boolean => (w as FpModelWall & Origin).origin === 'nutzer';

export interface GraphOpOut { units: FpUnit[]; touched: string[]; res: GraphEditResult }

/**
 * Gibt der Wandgraph die Räume dieses Teilstücks wieder? Jeder Wohnraum liegt allein in einer Fläche, deren lichte Fläche höchstens
 * 1 dm² von seiner Modellfläche bzw. seinem Polygon der Variante abweicht. Sonst (Lücken im Modell, schiefe Ecken mit anders
 * geschnittenen Polygonen) rechnen die bisherigen Wand-Operationen mit Polygonen weiter (planWall.ts/planRoomEdit.ts).
 */
export function graphCapable(part: FpModel, units: readonly FpUnit[]): boolean {
  const { faces } = graphAndFaces(part.walls as never);
  const seen = new Set<unknown>();
  for (const r of part.rooms) {
    if (!r.unitId) continue;
    const f = faceAt(faces, r.at as Pt);
    if (!f || seen.has(f)) return false;
    seen.add(f);
    const h = units.length ? dtoRoomIndex(units, part.frame, r.at as Pt) : null;
    const near = (ref: number) => Math.abs(f.area - ref) <= 0.01;
    if (!near(r.areaM2) && !(h && near(areaOf(units[h.ui]!.rooms[h.ri]!.polygon)))) return false;
  }
  return true;
}
const areaOf = (poly: readonly { x: number; y: number }[]): number => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** Wand verschieben (Kette, Versatz längs der linken Normalen der Wand) */
export function graphMoveWall(part: FpModel, units: FpUnit[], wallId: string, delta: number): GraphOpOut | null {
  const chain = wallChain(part, wallId);
  if (!chain || !Number.isFinite(delta)) return null;
  const [lo, hi] = wallMoveRange(part, chain);
  if (delta < lo - 1e-3 || delta > hi + 1e-3) return null;
  if (Math.abs(delta) < 1e-6) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] } };
  const trenn = chain.ax.w.kind === 'trenn';
  const outline = trenn ? (u: FpUnit) => (u.polygon.length >= 3 && faceMoves(u.polygon, part.frame, chain, 0) ? shiftFace(u.polygon, part.frame, chain, 0, delta) : u.polygon) : undefined;
  const res = applyGraphEdit(part, units, (g) => moveChain(g, chain.ids, chain.n, delta), { newRoomId: `${wallId}~r`, keepRooms: true, ...(outline ? { outline } : {}) });
  // Verschieben teilt und verbindet keine Räume
  if (!res || res.merged.length || res.split.length) return null;
  return { units: res.units, touched: res.touched, res };
}

/** löschbare Wand: Innenwand zwischen zwei Räumen derselben Wohnung bzw. eine vom Nutzer gezeichnete Innenwand */
export function isRemovableWall(part: FpModel, wallId: string): boolean {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || w.kind !== 'innen' || !(w.thickness > 0)) return false;
  if (isUserWall(w)) return true;
  if (!w.roomLeft || !w.roomRight || w.roomLeft === w.roomRight) return false;
  const rl = part.rooms.find((r) => r.id === w.roomLeft), rr = part.rooms.find((r) => r.id === w.roomRight);
  return !!rl && !!rr && !!rl.unitId && rl.unitId === rr.unitId;
}

/** Wand löschen: angrenzende Räume verschmelzen (der größere bleibt) */
export function graphRemoveWall(part: FpModel, units: FpUnit[], wallId: string): (GraphOpOut & { keptRoom: string | null; removedRoom: string | null }) | null {
  if (!isRemovableWall(part, wallId)) return null;
  const res = applyGraphEdit(part, units, (g) => gRemoveWall(g, wallId), { newRoomId: `${wallId}~r` });
  if (!res || res.split.length) return null;
  const m = res.merged[0];
  return { units: res.units, touched: res.touched, res, keptRoom: m?.keep ?? null, removedRoom: m?.drop ?? null };
}

/** Raum mit einer neuen Innenwand teilen (bisheriges „Wand einfügen“): Punkt und Richtung (Grad, Modellrahmen) */
export interface WallAddSpec { id: string; roomId: string; p: FpModelPt; angle: number; type?: string; label?: string; door?: boolean }

/** Sehne eines Rings auf der Geraden p + s·u, die p enthält: [s0, s1] */
function chordAt(L: readonly Pt[], p: Pt, u: Pt): [number, number] | null {
  const n: Pt = [-u[1], u[0]];
  const ss: number[] = [];
  for (let i = 0; i < L.length; i++) {
    const a = L[i]!, b = L[(i + 1) % L.length]!;
    const oa = (a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1], ob = (b[0] - p[0]) * n[0] + (b[1] - p[1]) * n[1];
    if (oa > 0 === ob > 0) continue;
    const k = oa / (oa - ob);
    const q: Pt = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    ss.push((q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1]);
  }
  ss.sort((x, y) => x - y);
  for (let i = 0; i + 1 < ss.length; i += 2) if (ss[i]! <= 1e-9 && ss[i + 1]! >= -1e-9) return [ss[i]!, ss[i + 1]!];
  return null;
}

/** Endpunkte der Teilungswand: Sehne der lichten Fläche des Raums durch p in Richtung angle */
export function wallAddLine(part: FpModel, spec: Pick<WallAddSpec, 'roomId' | 'p' | 'angle'>): { a: Pt; b: Pt } | null {
  const mr = part.rooms.find((r) => r.id === spec.roomId);
  if (!mr || !mr.unitId || !Number.isFinite(spec.angle) || !spec.p.every(Number.isFinite)) return null;
  const f = faceAt(graphAndFaces(part.walls as never).faces, mr.at as Pt);
  if (!f || !f.clear.length || !faceAt([f], spec.p as Pt)) return null;
  const rad = (spec.angle * Math.PI) / 180;
  const u: Pt = [Math.cos(rad), Math.sin(rad)];
  const ch = chordAt(keyholeRing(f), spec.p as Pt, u);
  if (!ch || ch[1] - ch[0] < 0.3) return null;
  const P = (s: number): Pt => [spec.p[0] + u[0] * s, spec.p[1] + u[1] * s];
  return { a: P(ch[0]), b: P(ch[1]) };
}

/** Raum mit einer Wand teilen; null, wenn die Wand den Raum nicht teilt */
export function graphAddWall(part: FpModel, units: FpUnit[], spec: WallAddSpec): (GraphOpOut & { newRoom: string }) | null {
  if (part.walls.some((w) => w.id === spec.id) || part.rooms.some((r) => r.id === `${spec.id}.r`) || part.doors.some((d) => d.id === `${spec.id}.d`)) return null;
  const line = wallAddLine(part, spec);
  if (!line) return null;
  const mr = part.rooms.find((r) => r.id === spec.roomId)!;
  const out = graphDrawWall(part, units, { id: spec.id, a: line.a, b: line.b, door: spec.door, type: spec.type, label: spec.label, unitId: mr.unitId ?? undefined, strict: true });
  if (!out || out.res.split.length !== 1 || out.res.split[0]!.from !== spec.roomId) return null;
  return { ...out, newRoom: out.res.split[0]!.to };
}

export interface WallDrawSpec { id: string; a: Pt; b: Pt; thickness?: number; door?: boolean; type?: string; label?: string; unitId?: string; /** streng ableiten (bisherige Operation mit Rückfall) */ strict?: boolean }

/** freie Wand zeichnen (Herkunft Nutzer); teilt sie Räume, entstehen neue (`<id>.r`, `<id>.r2` …) */
export function graphDrawWall(part: FpModel, units: FpUnit[], spec: WallDrawSpec): GraphOpOut | null {
  if (part.walls.some((w) => w.id === spec.id) || part.doors.some((d) => d.id === `${spec.id}.d`)) return null;
  const th = spec.thickness ?? NEW_WALL_M;
  if (!(th > 0 && th <= 0.5)) return null;
  // Wohnung: Raum an der Mitte
  const mid: Pt = [(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2];
  let unitId = spec.unitId;
  if (!unitId) {
    const f = faceAt(graphAndFaces(part.walls as never).faces, mid);
    unitId = (f ? part.rooms.find((r) => r.unitId && faceAt([f], r.at as Pt)) : undefined)?.unitId ?? undefined;
  }
  if (!unitId) return null;
  const res = applyGraphEdit(part, units, (g) => !!gAddWall(g, { id: spec.id, a: spec.a, b: spec.b, thickness: th, unitId }), { newRoomId: `${spec.id}.r`, newType: spec.type, newLabel: spec.label, tolerant: !spec.strict });
  if (!res) return null;
  if (spec.door) addDoorIn(part, spec.id, res.split[0]?.to ?? null);
  return { units: res.units, touched: res.touched, res };
}

/** Tür in eine neue Wand: nahe dem Ende weg von der Fassade, mit Pfeiler; bei kurzer Wand mittig (wie bisher) */
function addDoorIn(part: FpModel, wallId: string, swingInto: string | null): void {
  const wall = part.walls.find((w) => w.id === wallId);
  if (!wall) return;
  const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
  const hd = NEW_DOOR.width / 2;
  if (len < NEW_DOOR.width + 2 * PIER_M + 0.1) return;
  const facade = part.walls.filter((x) => x.kind === 'aussen' || x.kind === 'bruestung');
  const toFacade = (p: FpModelPt): number => facade.reduce((m, x) => Math.min(m, segDist(p as Pt, x.a as Pt, x.b as Pt)), Infinity);
  const nearStart = hd + Math.max(PIER_M + NEW_WALL_M, 0.3);
  const atB = toFacade(wall.b) > toFacade(wall.a) + 0.05;
  const t = len >= 2 ? r4(atB ? len - nearStart : nearStart) : r4(len / 2);
  const door: FpModelDoor = { id: `${wallId}.d`, wallId, t, ...NEW_DOOR, hinge: 'a', swing: 'in', swingInto: swingInto ?? wall.roomLeft ?? wall.roomRight ?? null, kind: 'innen', rooms: [wall.roomLeft ?? null, wall.roomRight ?? null] };
  part.doors.push(door);
}

/** Wand an Lage t (m ab a) teilen */
export function graphSplitWall(part: FpModel, units: FpUnit[], wallId: string, t: number): GraphOpOut | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !Number.isFinite(t)) return null;
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  if (t <= 0.05 || t >= len - 0.05) return null;
  // keine Öffnung zerschneiden
  const spans = [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((d) => d.wallId === wallId);
  if (spans.some((d) => Math.abs(d.t - t) < d.width / 2 + 0.01)) return null;
  const P: Pt = [w.a[0] + ((w.b[0] - w.a[0]) * t) / len, w.a[1] + ((w.b[1] - w.a[1]) * t) / len];
  const res = applyGraphEdit(part, units, (g) => !!splitWall(g, wallId, P), { newRoomId: `${wallId}~r`, keepRooms: true, tolerant: true });
  if (!res || res.merged.length || res.split.length) return null;
  return { units: res.units, touched: res.touched, res };
}

/** Wandarten, deren Knoten in E2 fest bleiben (Gebäudehülle, Kern, Schacht) */
const FIXED_KINDS: ReadonlySet<string> = new Set(['aussen', 'bruestung', 'kern', 'schacht']);

/** Knoten am Ende der Wand `wallId` nahe p (Modellrahmen) nach `to` verschieben */
export function graphMoveNode(part: FpModel, units: FpUnit[], wallId: string, p: FpModelPt, to: FpModelPt): GraphOpOut | null {
  const { g: g0 } = graphAndFaces(part.walls as never);
  const gw = g0.walls.get(wallId);
  if (!gw || !to.every(Number.isFinite)) return null;
  const ends = [g0.nodes.get(gw.a)!, g0.nodes.get(gw.b)!];
  const n = ends.reduce((m, x) => (dist(x.p, p as Pt) < dist(m.p, p as Pt) ? x : m));
  if (dist(n.p, p as Pt) > 0.3) return null;
  if (wallsAt(g0, n.id).some((w) => FIXED_KINDS.has(w.kind))) return null;
  if (dist(n.p, to as Pt) < 1e-6) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] } };
  const res = applyGraphEdit(part, units, (g) => moveNode(g, n.id, to as Pt), { newRoomId: `n~r`, keepRooms: true, tolerant: true });
  if (!res || res.merged.length || res.split.length) return null;
  return { units: res.units, touched: res.touched, res };
}

/** Knoten eines Teilstücks (für die Oberfläche: Griffe an Wandenden) – mit Angabe, ob er sich verschieben lässt */
export function graphNodes(part: FpModel): { p: Pt; walls: string[]; movable: boolean; tJoint: boolean }[] {
  const { g } = graphAndFaces(part.walls as never);
  return [...g.nodes.values()].map((n) => {
    const ws = wallsAt(g, n.id);
    return { p: n.p, walls: ws.map((w) => w.id), movable: !ws.some((w) => FIXED_KINDS.has(w.kind)), tJoint: !!hostOf(g, n.id) };
  });
}

/** Lage eines Punktes auf einer Modellwand (für Tests und Oberfläche) */
export function tOnWall(w: Pick<FpModelWall, 'a' | 'b'>, p: Pt): number {
  return onSeg(w.a as Pt, w.b as Pt, p).t;
}

// ---- Weiche: Wandgraph oder bisherige Polygonrechnung (für applyPlanOps und die Vorschau der Oberfläche) ----

/**
 * Rückfall auf die bisherige Polygonrechnung, wenn der Graph die betroffenen Räume nicht ableiten kann (Lücken im Modell, Raum der
 * Variante anders geschnitten als die Fläche). Lehnt der Graph aus anderen Gründen ab (Raum verschwindet, Räume verschiedener
 * Wohnungen), gilt das.
 */
function fallback(): boolean {
  const why = lastGraphFailure ?? '';
  return why === '' || why === 'edit' || why.startsWith('ambiguous:') || why.startsWith('mismatch:') || why.startsWith('absorb:');
}
/** Wand verschieben: über den Graphen, wo er das Teilstück wiedergibt (`capable`), sonst bzw. im Rückfall mit Polygonen */
export function wallMoveAny(part: FpModel, units: FpUnit[], wallId: string, delta: number, capable: boolean): { units: FpUnit[]; touched: string[] } | null {
  clearGraphFailure();
  if (!capable) return legacyMoveWall(part, units, wallId, delta);
  return graphMoveWall(part, units, wallId, delta) ?? (fallback() ? legacyMoveWall(part, units, wallId, delta) : null);
}
export function wallRemoveAny(part: FpModel, units: FpUnit[], wallId: string, capable: boolean): { units: FpUnit[]; touched: string[]; removedRoom: string | null } | null {
  clearGraphFailure();
  // vom Nutzer gezeichnete Wände (auch frei endende) kennt nur der Graph
  if (!capable && !isUserWallId(part, wallId)) return legacyRemoveWall(part, units, wallId);
  return graphRemoveWall(part, units, wallId) ?? (fallback() ? legacyRemoveWall(part, units, wallId) : null);
}
export function wallAddAny(part: FpModel, units: FpUnit[], spec: WallAddSpec, capable: boolean): { units: FpUnit[]; touched: string[]; newRoom: string } | null {
  clearGraphFailure();
  if (!capable) return legacyAddWall(part, units, spec);
  return graphAddWall(part, units, spec) ?? (fallback() ? legacyAddWall(part, units, spec) : null);
}
const isUserWallId = (part: FpModel, id: string): boolean => { const w = part.walls.find((x) => x.id === id); return !!w && isUserWall(w); };

/** ließe sich die Wand so einfügen? (auf einer Kopie, wie applyPlanOps – Vorschau beim Platzieren) */
export function canAddWallAny(part: FpModel, units: FpUnit[], spec: WallAddSpec): boolean {
  // JSON-Kopie statt structuredClone: Pläne aus reaktivem Zustand sind Proxies
  const copy = JSON.parse(JSON.stringify(part)) as FpModel;
  return wallAddAny(copy, units, spec, graphCapable(part, units)) !== null;
}
