// Grundriss-Editor E2b (Dok. 52 §2.2): Innenwand löschen (zwei Räume derselben Wohnung werden einer) und einfügen (ein Raum wird
// mit einer neuen Innenwand geteilt). Reine Funktionen auf einem Teilstück des Bauteilmodells (Modellrahmen) und den Raumpolygonen
// der Variante (gebäudelokal); `part` wird verändert – die Aufrufer arbeiten auf Kopien (wie planWall.ts).
//
// Löschen: Vereinigung der beiden Raumpolygone mit dem Wandband dazwischen (polygon-clipping). Der größere Raum bleibt (Kennung,
// Typ, Name), der kleinere entfällt; alle Verweise auf ihn (Wände, Türen, Öffnungen, Fenster, Möbel) zeigen danach auf den
// bleibenden. Türen und Öffnungen auf der Wand entfallen. Möbel mit der Wand als Bezug bleiben an ihrem Platz und beziehen sich
// auf die nächste gleichgerichtete Wand. Angeschlossene Wände bleiben unverändert stehen.
//
// Einfügen: Die Achse läuft durch den Punkt `p` in Richtung `angle` (Grad, Modellrahmen) über die Sehne des Raums, die `p`
// enthält; der Raum minus Wandband ergibt genau zwei Räume. Die Wandenden reichen bis zur Achse anschließender Innen- und
// Trennwände (wie beim Generator), an Außen- und Kernwänden bis zur Fläche. Der größere Teil behält den Raum, der kleinere ist neu
// (Kennung `<Wand>.r`, Typ ZIMMER bzw. ABSTELL unter 4 m²); optional mit Tür (`<Wand>.d`, Rohbaumaß 0,885 m nach DIN 18100).

import polygonClipping, { type Ring } from 'polygon-clipping';
import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelDoor, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto';
import { MIN_CLEAR_M, WALL_FLUCHT_M, WALL_GRID_M, dtoRoomAt, inRing, innerPoint, polyArea, toLocal } from './planWall';

/** Stärke einer eingefügten Innenwand (wie die Ausbauwände des Generators) */
export const NEW_WALL_M = 0.1;
/** Tür in einer eingefügten Wand: Rohbaumaß und lichte Maße nach DIN 18100 (wie die Innentüren des Generators) */
/** Flächen darunter gelten bei Polygon-Operationen als Rechenartefakt */
const SLIVER_M2 = 0.05;

export const NEW_DOOR = { width: 0.885, height: 2.135, clearWidth: 0.81, clearHeight: 2.06 } as const;
/** kleiner als das wird ein neuer Raum Abstellraum statt Zimmer */
export const SMALL_ROOM_M2 = 4;
/** Namen neuer Räume, solange der Aufrufer keinen mitgibt (die Variante führt deutsche Raumnamen) */
export const DEFAULT_ROOM_LABEL: Record<string, string> = { ZIMMER: 'Zimmer', ABSTELL: 'Abstellraum', SCHLAFEN: 'Schlafen', KUECHE: 'Küche', BAD: 'Bad', WC: 'WC', HWR: 'HWR', FLUR: 'Flur', DIELE: 'Diele', ESSEN: 'Essen', WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche' };
/** Pfeiler zwischen Tür und Wandende (wie MIN_PIER_M in planEdit.ts) */
const PIER_M = 0.115;

const LINE_M = 0.012;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const r2 = (n: number): number => Math.round(n * 100) / 100;

interface Ax { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Ax => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
const local = (ax: Ax, p: FpModelPt): { t: number; o: number } => {
  const dx = p[0] - ax.w.a[0], dy = p[1] - ax.w.a[1];
  return { t: dx * ax.ex + dy * ax.ey, o: -dx * ax.ey + dy * ax.ex };
};
const toRing = (poly: readonly PtM[]): Ring => poly.map((p) => [p.x, p.y] as [number, number]);
/** Ring aus polygon-clipping → Polygon ohne Schlusspunkt, ohne doppelte und gerade durchlaufende Ecken */
function fromRing(ring: Ring): PtM[] {
  const pts = ring.map(([x, y]) => ({ x, y }));
  if (pts.length > 1 && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) < 1e-9) pts.pop();
  const out: PtM[] = [];
  for (const p of pts) if (!out.length || Math.hypot(out[out.length - 1]!.x - p.x, out[out.length - 1]!.y - p.y) > 0.0005) out.push(p);
  while (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.y - out[out.length - 1]!.y) <= 0.0005) out.pop();
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]!, p = out[i]!, b = out[(i + 1) % out.length]!;
      const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
      if (Math.abs(cross) < 2e-6) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
}
function distToSeg(p: FpModelPt, a: FpModelPt, b: FpModelPt): number {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
}
/** Schnitt der Geraden p + s·u mit q + r·v */
function intersect(p: FpModelPt, u: FpModelPt, q: FpModelPt, v: FpModelPt): FpModelPt | null {
  const det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-9) return null;
  const s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / det;
  return [p[0] + u[0] * s, p[1] + u[1] * s];
}

/** Verweise auf einen Raum im Teilstück umhängen (Wände, Türen, Öffnungen, Fenster, Möbel, Freisitze) */
function renameRoomRefs(part: FpModel, from: string, to: string): void {
  const m = (x: string | null | undefined) => (x === from ? to : x);
  for (const w of part.walls) {
    if (w.roomLeft === from) w.roomLeft = to;
    if (w.roomRight === from) w.roomRight = to;
  }
  for (const d of part.doors) { d.rooms = [m(d.rooms[0]) ?? null, m(d.rooms[1]) ?? null]; d.swingInto = m(d.swingInto) ?? null; }
  for (const o of part.openings ?? []) o.rooms = [m(o.rooms[0]) ?? null, m(o.rooms[1]) ?? null];
  for (const f of part.windows) f.roomId = m(f.roomId) ?? null;
  for (const f of part.furniture) if (f.roomId === from) f.roomId = to;
  for (const b of part.balconies) b.roomId = m(b.roomId) ?? null;
}

/** Lage eines Möbels auf eine andere Wand umrechnen, ohne dass es sich bewegt: die nächste gleichgerichtete Wand, sonst die nächste */
function rehomeFurniture(part: FpModel, back: FpModelPt, rotation: number, w: number): { refWallId: string; t: number; offset: number } | null {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad);
  let best: { ax: Ax; dist: number; par: boolean } | null = null;
  for (const x of part.walls) {
    const ax = axisOf(x);
    if (!(ax.len > 0) || x.kind === 'virtuell') continue;
    const par = Math.abs(lx * ax.ey - ly * ax.ex) < 0.02;
    const l = local(ax, back);
    const along = l.t < -w / 2 ? -w / 2 - l.t : l.t > ax.len + w / 2 ? l.t - ax.len - w / 2 : 0;
    const dist = Math.hypot(Math.abs(l.o), along);
    if (!best || (par && !best.par) || (par === best.par && dist < best.dist)) best = { ax, dist, par };
  }
  if (!best) return null;
  const l = local(best.ax, back);
  return { refWallId: best.ax.w.id, t: r4(l.t), offset: r4(l.o) };
}

/** Strecken [t0, t1] längs der Wandachse, auf denen Kanten des Polygons auf der Fläche (Abstand `face`) liegen, auf die Wand begrenzt */
function faceSpan(poly: readonly FpModelPt[], ax: Ax, face: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = local(ax, poly[i]!), q = local(ax, poly[(i + 1) % poly.length]!);
    if (Math.abs(p.o - face) > LINE_M || Math.abs(q.o - face) > LINE_M) continue;
    const a = Math.max(0, Math.min(p.t, q.t)), b = Math.min(ax.len, Math.max(p.t, q.t));
    if (b - a < 0.01) continue;
    lo = Math.min(lo, a); hi = Math.max(hi, b);
  }
  return Number.isFinite(lo) ? [lo, hi] : null;
}

/** Innenwand zwischen zwei Räumen derselben Wohnung, die sich löschen lässt */
export function isRemovableWall(part: FpModel, wallId: string): boolean {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || w.kind !== 'innen' || !(w.thickness > 0) || !w.roomLeft || !w.roomRight || w.roomLeft === w.roomRight) return false;
  const rl = part.rooms.find((r) => r.id === w.roomLeft), rr = part.rooms.find((r) => r.id === w.roomRight);
  return !!rl && !!rr && !!rl.unitId && rl.unitId === rr.unitId;
}

/**
 * Innenwand löschen und die beiden Räume zusammenlegen. null, wenn die Wand nicht zwischen zwei Räumen derselben Wohnung liegt
 * oder sich die Räume nicht zu einem Polygon vereinigen lassen.
 */
export function removeWall(part: FpModel, units: FpUnit[], wallId: string): { units: FpUnit[]; touched: string[]; keptRoom: string; removedRoom: string } | null {
  if (!isRemovableWall(part, wallId)) return null;
  const w = part.walls.find((x) => x.id === wallId)!;
  const ax = axisOf(w);
  if (!(ax.len > 0)) return null;
  const rl = part.rooms.find((r) => r.id === w.roomLeft)!, rr = part.rooms.find((r) => r.id === w.roomRight)!;
  const hl = dtoRoomAt(units, part.frame, rl.at), hr = dtoRoomAt(units, part.frame, rr.at);
  if (!hl || !hr || hl.ui !== hr.ui || hl.ri === hr.ri) return null;
  const PL = units[hl.ui]!.rooms[hl.ri]!, PR = units[hr.ui]!.rooms[hr.ri]!;
  const sl = faceSpan(PL.polygon.map((p) => toLocal(part.frame, p)), ax, w.thickness / 2);
  const sr = faceSpan(PR.polygon.map((p) => toLocal(part.frame, p)), ax, -w.thickness / 2);
  if (!sl || !sr) return null;
  const lo = Math.max(sl[0], sr[0]), hi = Math.min(sl[1], sr[1]);
  if (hi - lo < 0.05) return null;
  // Wandband zwischen den Räumen, 2 mm in beide Räume hinein (sonst bliebe eine Haarfuge)
  const e = w.thickness / 2 + 0.002;
  const strip = ([[lo, -e], [hi, -e], [hi, e], [lo, e]] as const).map(([t, o]) => fpModelToBuilding(part.frame, fpWallPoint(w, t, o)));
  let merged: PtM[];
  try {
    const u = polygonClipping.union([toRing(PL.polygon)], [toRing(PR.polygon)], [toRing(strip)]);
    // Splitter und Haarlöcher (Gleitkommarauschen der Vereinigung, Browsertest 18.11.: Loch mit 0,000 m² ließ das Löschen scheitern)
    const ringArea = (r: readonly (readonly number[])[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0]! * q[1]! - q[0]! * p[1]!; }, 0)) / 2;
    const polys = u.filter((pg) => ringArea(pg[0]!) >= SLIVER_M2).map((pg) => [pg[0]!, ...pg.slice(1).filter((h) => ringArea(h) >= SLIVER_M2)]);
    if (polys.length !== 1 || polys[0]!.length !== 1) return null;
    u.splice(0, u.length, polys[0] as never);
    merged = fromRing(u[0]![0]!);
  } catch {
    return null;
  }
  if (merged.length < 3) return null;
  // der größere Raum bleibt
  const leftKeeps = PL.areaM2 >= PR.areaM2;
  const keep = leftKeeps ? rl : rr, drop = leftKeeps ? rr : rl;
  const hk = leftKeeps ? hl : hr, hd = leftKeeps ? hr : hl;
  const areaM2 = r2(polyArea(merged));

  // Möbel mit der Wand als Bezug: Rückseite merken, bevor die Wand verschwindet
  const backs = new Map(part.furniture.filter((f) => f.refWallId === w.id).map((f) => [f.id, fpWallPoint(w, f.t, f.offset)] as const));
  part.walls = part.walls.filter((x) => x.id !== w.id);
  part.doors = part.doors.filter((d) => d.wallId !== w.id);
  if (part.openings) part.openings = part.openings.filter((o) => o.wallId !== w.id);
  for (const f of part.furniture) {
    const back = backs.get(f.id);
    if (!back) continue;
    const re = rehomeFurniture(part, back, f.rotation, f.w);
    if (re) { f.refWallId = re.refWallId; f.t = re.t; f.offset = re.offset; } else f.refWallId = null;
  }
  renameRoomRefs(part, drop.id, keep.id);
  const at = toLocal(part.frame, innerPoint(merged));
  const wallIds = [...new Set([...keep.wallIds, ...drop.wallIds])].filter((id) => id !== w.id && part.walls.some((x) => x.id === id));
  part.rooms = part.rooms.filter((r) => r.id !== drop.id).map((r) => (r.id === keep.id ? { ...r, wallIds, at: [r4(at[0]), r4(at[1])], areaM2 } : r));

  // Küche mit Wohnen bzw. Essen zusammengelegt: Name wie im Generator (offene Küche), Raumart bleibt die des Wohnraums
  const merges = new Set([units[hl.ui]!.rooms[hl.ri]!.type, units[hr.ui]!.rooms[hr.ri]!.type]);
  const openKitchen = merges.has('KUECHE') && (merges.has('WOHNEN') || merges.has('ESSEN') || merges.has('WOHNKUECHE'));
  const label = openKitchen ? (merges.has('ESSEN') || /essen/i.test(units[hk.ui]!.rooms[hk.ri]!.label) ? 'Wohnen/Kochen/Essen' : 'Wohnen/Kochen') : null;
  const keepType = openKitchen && units[hk.ui]!.rooms[hk.ri]!.type === 'KUECHE' ? 'WOHNEN' : null;
  if (keepType) part.rooms = part.rooms.map((r) => (r.id === keep.id ? { ...r, type: keepType } : r));
  const next = units.map((u, ui) => (ui !== hk.ui ? u : { ...u, rooms: u.rooms.flatMap((r, ri) => (ri === hd.ri ? [] : ri === hk.ri ? [{ ...r, polygon: merged, areaM2, ...(label ? { label } : {}), ...(keepType ? { type: keepType } : {}) }] : [r])) }));
  return { units: next, touched: [], keptRoom: keep.id, removedRoom: drop.id };
}

/** Einfügen einer Innenwand: Raum, Punkt auf der Achse und Richtung (Grad, Modellrahmen); Typ/Name/Tür des neuen Raums */
export interface WallAddSpec { id: string; roomId: string; p: FpModelPt; angle: number; type?: string; label?: string; door?: boolean }

/** Sehne des Raumpolygons (Modellrahmen) auf der Geraden p + s·u, die p enthält: [s0, s1]; null, wenn p nicht im Raum liegt */
function chordAt(L: readonly FpModelPt[], p: FpModelPt, u: FpModelPt): [number, number] | null {
  const n: FpModelPt = [-u[1], u[0]];
  const ss: number[] = [];
  for (let i = 0; i < L.length; i++) {
    const a = L[i]!, b = L[(i + 1) % L.length]!;
    const oa = (a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1], ob = (b[0] - p[0]) * n[0] + (b[1] - p[1]) * n[1];
    if (oa > 0 === ob > 0) continue;
    const k = oa / (oa - ob);
    const q: FpModelPt = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    ss.push((q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1]);
  }
  ss.sort((x, y) => x - y);
  for (let i = 0; i + 1 < ss.length; i += 2) if (ss[i]! <= 1e-9 && ss[i + 1]! >= -1e-9) return [ss[i]!, ss[i + 1]!];
  return null;
}

/** Raum eines Teilstücks mit seinem Polygon der Variante */
function roomWithPolygon(part: FpModel, units: readonly FpUnit[], roomId: string): { ui: number; ri: number; L: FpModelPt[] } | null {
  const mr = part.rooms.find((r) => r.id === roomId);
  if (!mr || !mr.unitId) return null;
  const hit = dtoRoomAt(units, part.frame, mr.at);
  if (!hit) return null;
  return { ...hit, L: units[hit.ui]!.rooms[hit.ri]!.polygon.map((p) => toLocal(part.frame, p)) };
}

/**
 * Lage einer neuen Wand beim Ziehen: Querlage des Zeigers `q` gefangen an Fluchten gleichgerichteter Wände, sonst so, dass die
 * lichte Tiefe ab der nächsten Raumkante ein Vielfaches des Ausbaurasters ist; begrenzt, sodass beide Räume die Mindestlichte
 * behalten. null, wenn der Raum dafür zu klein ist oder q außerhalb liegt.
 */
export function snapWallInsert(part: FpModel, units: readonly FpUnit[], roomId: string, angle: number, q: FpModelPt): FpModelPt | null {
  const room = roomWithPolygon(part, units, roomId);
  if (!room) return null;
  const rad = (angle * Math.PI) / 180;
  const u: FpModelPt = [Math.cos(rad), Math.sin(rad)];
  const n: FpModelPt = [-u[1], u[0]];
  const on = (p: FpModelPt) => p[0] * n[0] + p[1] * n[1];
  const os = room.L.map(on);
  const oMin = Math.min(...os), oMax = Math.max(...os);
  const h = NEW_WALL_M / 2;
  const lo = oMin + h + MIN_CLEAR_M, hi = oMax - h - MIN_CLEAR_M;
  if (hi < lo) return null;
  const raw = on(q);
  let best: number | null = null;
  for (const x of part.walls) {
    if (x.kind === 'virtuell') continue;
    const ax = axisOf(x);
    if (!(ax.len > 0) || Math.abs(ax.ex * u[1] - ax.ey * u[0]) > 0.02) continue;
    const off = on(x.a);
    for (const line of [off, off - x.thickness / 2, off + x.thickness / 2]) {
      for (const d of [line, line - h, line + h]) if (Math.abs(d - raw) <= WALL_FLUCHT_M && (best === null || Math.abs(d - raw) < Math.abs(best - raw))) best = d;
    }
  }
  // Raster: lichte Tiefe ab der näheren Raumkante
  const fromLo = oMin + h + Math.round((raw - oMin - h) / WALL_GRID_M) * WALL_GRID_M;
  const fromHi = oMax - h - Math.round((oMax - h - raw) / WALL_GRID_M) * WALL_GRID_M;
  const grid = raw - oMin <= oMax - raw ? fromLo : fromHi;
  let o = Math.max(lo, Math.min(hi, best ?? grid));
  // Fenster, Türen und Öffnungen an den Wänden dieses Raums freihalten (Bericht Fenster-Agent 18.11.: die neue Wand konnte mitten in
  // einem Fenster enden): gesperrt ist die Öffnung samt Pfeiler und halber Wanddicke; die Wand rückt auf die nächste freie Lage
  const blocked: [number, number][] = [];
  const hostOf = (wallId: string) => part.walls.find((w) => w.id === wallId);
  const block = (wallId: string, t: number, width: number) => {
    const x = hostOf(wallId);
    if (!x) return;
    const ax = axisOf(x);
    if (!(ax.len > 0) || Math.abs(ax.ex * n[0] + ax.ey * n[1]) < 0.98) return;
    const c = on(fpWallPoint(x, t, 0));
    blocked.push([c - width / 2 - PIER_M - h, c + width / 2 + PIER_M + h]);
  };
  for (const f of part.windows) if (f.roomId === roomId) block(f.wallId, f.t, f.width);
  for (const d of part.doors) if (d.rooms.includes(roomId)) block(d.wallId, d.t, d.width);
  for (const op of part.openings ?? []) if (op.rooms.includes(roomId)) block(op.wallId, op.t, op.width);
  const free = (v: number) => !blocked.some(([a, b]) => v > a + 1e-6 && v < b - 1e-6);
  if (!free(o)) {
    const cands = blocked.flatMap(([a, b]) => [a, b]).filter((v) => v >= lo - 1e-6 && v <= hi + 1e-6 && free(v));
    if (cands.length) o = cands.reduce((m, v) => (Math.abs(v - o) < Math.abs(m - o) ? v : m));
  }
  const d = o - raw;
  return [r4(q[0] + n[0] * d), r4(q[1] + n[1] * d)];
}

/** Wandende auf die Achse einer anschließenden Innen- oder Trennwand verlängern (an Außen- und Kernwänden bleibt es an der Fläche) */
function extendEnd(part: FpModel, end: FpModelPt, u: FpModelPt): FpModelPt {
  for (const x of part.walls) {
    if (!(x.thickness > 0) || x.kind === 'virtuell') continue;
    const ax = axisOf(x);
    if (!(ax.len > 0) || Math.abs(ax.ex * u[1] - ax.ey * u[0]) < 0.5) continue;
    const l = local(ax, end);
    if (Math.abs(Math.abs(l.o) - x.thickness / 2) > LINE_M || l.t < -LINE_M || l.t > ax.len + LINE_M) continue;
    // Innen- und Trennwand: bis zur Achse; sonst genau auf die Fläche (die Raumpolygone sind auf Millimeter gerundet)
    const off = x.kind === 'innen' || x.kind === 'trenn' ? 0 : Math.sign(l.o) * (x.thickness / 2);
    return intersect(end, u, [x.a[0] - ax.ey * off, x.a[1] + ax.ex * off], [ax.ex, ax.ey]) ?? end;
  }
  return end;
}

/**
 * Raum mit einer neuen Innenwand teilen. Ergebnis: neue Wohnungen (Raumpolygone, Flächen), geänderte Wände und die Kennung des
 * neuen Raums – oder null, wenn die Wand den Raum nicht in genau zwei Teile teilt.
 */
export function addWall(part: FpModel, units: FpUnit[], spec: WallAddSpec): { units: FpUnit[]; touched: string[]; newRoom: string } | null {
  const newRoomId = `${spec.id}.r`, doorId = `${spec.id}.d`;
  if (part.walls.some((w) => w.id === spec.id) || part.rooms.some((r) => r.id === newRoomId) || part.doors.some((d) => d.id === doorId)) return null;
  if (!Number.isFinite(spec.angle) || !spec.p.every(Number.isFinite)) return null;
  const mr = part.rooms.find((r) => r.id === spec.roomId);
  const room = roomWithPolygon(part, units, spec.roomId);
  if (!mr || !room) return null;
  const rad = (spec.angle * Math.PI) / 180;
  const u: FpModelPt = [Math.cos(rad), Math.sin(rad)];
  const n: FpModelPt = [-u[1], u[0]];
  const chord = chordAt(room.L, spec.p, u);
  if (!chord || chord[1] - chord[0] < 0.3) return null;
  const P = (s: number, o: number): FpModelPt => [spec.p[0] + u[0] * s + n[0] * o, spec.p[1] + u[1] * s + n[1] * o];
  const h = NEW_WALL_M / 2;
  const band = ([[chord[0] - 0.002, -h], [chord[1] + 0.002, -h], [chord[1] + 0.002, h], [chord[0] - 0.002, h]] as const).map(([s, o]) => fpModelToBuilding(part.frame, P(s, o)));
  const orig = units[room.ui]!.rooms[room.ri]!;
  let pieces: PtM[][];
  try {
    const diff = polygonClipping.difference([toRing(orig.polygon)], [toRing(band)]);
    if (diff.length !== 2 || diff.some((pg) => pg.length !== 1)) return null;
    pieces = diff.map((pg) => fromRing(pg[0]!));
  } catch {
    return null;
  }
  if (pieces.some((pc) => pc.length < 3 || polyArea(pc) < 0.3)) return null;
  const mid = (chord[0] + chord[1]) / 2;
  const probeL = fpModelToBuilding(part.frame, P(mid, h + 0.01));
  const leftIdx = pieces.findIndex((pc) => inRing(probeL, pc));
  if (leftIdx < 0) return null;
  const areas = pieces.map(polyArea);
  const bigIdx = areas[0]! >= areas[1]! ? 0 : 1;
  const big = pieces[bigIdx]!, small = pieces[1 - bigIdx]!;
  const smallArea = r2(areas[1 - bigIdx]!), bigArea = r2(areas[bigIdx]!);
  const type = spec.type || (smallArea < SMALL_ROOM_M2 ? 'ABSTELL' : 'ZIMMER');
  const label = spec.label || DEFAULT_ROOM_LABEL[type] || type;
  const idOf = (i: number) => (i === bigIdx ? mr.id : newRoomId);

  // Wand: Sehne, Enden bis zur Achse anschließender Innen-/Trennwände
  const a = extendEnd(part, P(chord[0], 0), [-u[0], -u[1]]);
  const b = extendEnd(part, P(chord[1], 0), u);
  const wall: FpModelWall = { id: spec.id, a: [r4(a[0]), r4(a[1])], b: [r4(b[0]), r4(b[1])], thickness: NEW_WALL_M, kind: 'innen', tragend: false, roomLeft: idOf(leftIdx), roomRight: idOf(1 - leftIdx), ...(mr.unitId ? { unitId: mr.unitId } : {}) };

  // Verweise auf den geteilten Raum: was im neuen Teil liegt, zeigt auf den neuen Raum
  const inSmall = (p: FpModelPt): boolean => inRing(fpModelToBuilding(part.frame, p), small);
  const inBig = (p: FpModelPt): boolean => inRing(fpModelToBuilding(part.frame, p), big);
  for (const x of part.walls) {
    for (const side of ['roomLeft', 'roomRight'] as const) {
      if (x[side] !== mr.id) continue;
      const ax = axisOf(x);
      const o = (side === 'roomLeft' ? 1 : -1) * (x.thickness / 2 + 0.03);
      let ns = 0, nb = 0;
      for (let k = 0; k <= 8; k++) { const q = fpWallPoint(x, (ax.len * k) / 8, o); if (inSmall(q)) ns++; else if (inBig(q)) nb++; }
      if (ns > nb) x[side] = newRoomId;
    }
  }
  const sideHit = (wallId: string, t: number): boolean => {
    const x = part.walls.find((y) => y.id === wallId);
    if (!x) return false;
    return [1, -1].some((s) => inSmall(fpWallPoint(x, t, s * (x.thickness / 2 + 0.1))));
  };
  for (const d of part.doors) {
    if (!(d.rooms.includes(mr.id) || d.swingInto === mr.id) || !sideHit(d.wallId, d.t)) continue;
    d.rooms = [d.rooms[0] === mr.id ? newRoomId : d.rooms[0], d.rooms[1] === mr.id ? newRoomId : d.rooms[1]];
    if (d.swingInto === mr.id) d.swingInto = newRoomId;
  }
  for (const o of part.openings ?? []) if (o.rooms.includes(mr.id) && sideHit(o.wallId, o.t)) o.rooms = [o.rooms[0] === mr.id ? newRoomId : o.rooms[0], o.rooms[1] === mr.id ? newRoomId : o.rooms[1]];
  for (const f of part.windows) if (f.roomId === mr.id && sideHit(f.wallId, f.t)) f.roomId = newRoomId;
  for (const f of part.furniture) {
    if (f.roomId !== mr.id) continue;
    const ref = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
    if (!ref) continue;
    const back = fpWallPoint(ref, f.t, f.offset);
    const r = (f.rotation * Math.PI) / 180;
    if (inSmall([back[0] - Math.sin(r) * (f.d / 2), back[1] + Math.cos(r) * (f.d / 2)])) f.roomId = newRoomId;
  }
  part.walls.push(wall);

  // Tür nahe dem Wandende, das von der Fassade weg liegt (innen, zur Erschließung hin; nicht ans Fenster), mit Pfeiler zur
  // anschließenden Wand; bei kurzer Wand mittig (Browsertest 17.11.: die Tür lag am Fensterende)
  if (spec.door) {
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    const hd = NEW_DOOR.width / 2;
    if (len >= NEW_DOOR.width + 2 * PIER_M + 0.1) {
      const facade = part.walls.filter((x) => x.kind === 'aussen' || x.kind === 'bruestung');
      const toFacade = (p: FpModelPt): number => facade.reduce((m, x) => Math.min(m, distToSeg(p, x.a, x.b)), Infinity);
      const nearStart = hd + Math.max(PIER_M + NEW_WALL_M, 0.3);
      const atB = toFacade(wall.b) > toFacade(wall.a) + 0.05;
      const t = len >= 2 ? r4(atB ? len - nearStart : nearStart) : r4(len / 2);
      const door: FpModelDoor = { id: doorId, wallId: wall.id, t, ...NEW_DOOR, hinge: 'a', swing: 'in', swingInto: newRoomId, kind: 'innen', rooms: [wall.roomLeft ?? null, wall.roomRight ?? null] };
      part.doors.push(door);
    }
  }

  // Räume: der bleibende behält Kennung, Typ und Namen; Wandlisten nach Berührung
  const touches = (poly: readonly PtM[], id: string): boolean => {
    const x = part.walls.find((y) => y.id === id);
    if (!x) return false;
    return poly.some((q) => distToSeg(toLocal(part.frame, q), x.a, x.b) <= x.thickness / 2 + 0.02);
  };
  const atBig = toLocal(part.frame, innerPoint(big)), atSmall = toLocal(part.frame, innerPoint(small));
  const ids = [...mr.wallIds, spec.id];
  part.rooms = part.rooms.map((r) => (r.id === mr.id ? { ...r, wallIds: ids.filter((id) => touches(big, id)), at: [r4(atBig[0]), r4(atBig[1])], areaM2: bigArea } : r));
  part.rooms.push({ id: newRoomId, type, unitId: mr.unitId, wallIds: ids.filter((id) => touches(small, id)), at: [r4(atSmall[0]), r4(atSmall[1])], areaM2: smallArea });

  const next = units.map((un, ui) => (ui !== room.ui ? un : { ...un, rooms: [...un.rooms.map((r, ri) => (ri === room.ri ? { ...r, polygon: big, areaM2: bigArea } : r)), { type, label, areaM2: smallArea, polygon: small }] }));
  return { units: next, touched: [spec.id], newRoom: newRoomId };
}

/** ließe sich die Wand so einfügen? (auf Kopien geprüft – für die Vorschau beim Platzieren) */
export function canAddWall(part: FpModel, units: FpUnit[], spec: WallAddSpec): boolean {
  // JSON-Kopie statt structuredClone: Pläne aus reaktivem Zustand sind Proxies, structuredClone wirft dort DataCloneError
  // (Browsertest 18.11.: Wand einfügen setzte nichts, jede Zeigerbewegung warf)
  return addWall(JSON.parse(JSON.stringify(part)) as FpModel, units, spec) !== null;
}
