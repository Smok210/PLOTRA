// Grundriss-Editor E2a (Dok. 52 §2.2): Innenwand senkrecht zu ihrer Achse verschieben. Reine Funktionen auf einem Teilstück des
// Bauteilmodells (im Modellrahmen) und den Raumpolygonen der Variante (gebäudelokal); die Aufrufer arbeiten auf Kopien.
//
// Verfahren:
// - Kette: die gewählte Wand, verlängert über Knoten, an denen nur eine gleichgerichtete Wand anschließt (reine Teilungsknoten) –
//   sonst entstünde dort eine offene Lücke.
// - Angeschlossene Wände (ein Ende liegt auf der Kettenachse) folgen: ihr Ende wandert auf die neue Achse (Schnitt der Geraden,
//   gilt auch für schräge Anschlüsse). Hält am selben Knoten eine stehen bleibende gleichgerichtete Wand fest, wird das Ende nur
//   verlängert, nie gekürzt – sonst verlöre die stehen bleibende Wand ihren Anschluss.
// - Lage auf angeschlossenen Wänden (Türen, Fenster, Öffnungen, Möbel) bleibt im Raum stehen: wandert das Ende a, wird t nachgeführt.
// - Räume links und rechts der Kette: Ecken auf der jeweiligen Wandfläche wandern mit; läuft eine Raumkante über das Kettenende
//   hinaus, entsteht dort ein Versatz (zwei Ecken). Flächen werden aus den Polygonen neu berechnet.
// Gesperrt sind Außen-, Kern- und Schachtwände und Ketten, die eine gesperrte Wand mitziehen müssten.
//
// E2c: Wohnungstrennwände (`trenn`) lassen sich ebenso verschieben. Sie tragen keine Raumverweise; die Räume beider Wohnungen
// an ihren Flächen und die Wohnungsumrisse (an der Achse) werden geometrisch gefunden und nachgeführt. Gesperrte Wände, an denen
// die Kette endet (Kernwand am Treppenhaus), folgen nicht – die Kette darf nur so weit wandern, wie ihr Ende auf ihnen bleibt.

import { fpModelToBuilding, type FpModel, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto';

/** Ausbauraster (Dok. 52 §2.2) */
export const WALL_GRID_M = 0.0625;
/** Fangweite für Fluchten anderer Wände */
export const WALL_FLUCHT_M = 0.08;
/** kleinste lichte Weite, die zwischen der verschobenen Wand und der nächsten gleichgerichteten Wand bleibt */
export const MIN_CLEAR_M = 0.6;

const NODE_M = 0.005;
/** Möbel, deren Rückseite höchstens so weit von der Wandfläche entfernt ist, stehen an der Wand */
const FACE_M = 0.02;
const LINE_M = 0.012;
const PAR = 0.02;

interface Ax { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Ax => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
const near = (p: FpModelPt, q: FpModelPt, tol = NODE_M): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
const parallel = (a: Ax, b: Ax): boolean => Math.abs(a.ex * b.ey - a.ey * b.ex) < PAR;
/** Lage längs (ab a) und quer (links positiv) zur Achse */
const local = (ax: Ax, p: FpModelPt): { t: number; o: number } => {
  const dx = p[0] - ax.w.a[0], dy = p[1] - ax.w.a[1];
  return { t: dx * ax.ex + dy * ax.ey, o: -dx * ax.ey + dy * ax.ex };
};
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

export const isMovableWall = (w: FpModelWall): boolean => w.kind === 'innen' && w.thickness > 0;
/** im Editor verschiebbar: Innenwände und (E2c) Wohnungstrennwände */
export const isEditableWall = (w: FpModelWall): boolean => (w.kind === 'innen' || w.kind === 'trenn') && w.thickness > 0;
/** Wände dieser Arten folgen einer verschobenen Kette (ihr Ende wandert mit); andere halten fest */
const follows = (chainKind: string, w: FpModelWall): boolean => w.kind === 'innen' || w.kind === 'virtuell' || w.kind === chainKind;

/** Wand und Kette, wie sie verschoben würden; null, wenn die Wand nicht verschiebbar ist */
export interface WallChain {
  /** Bezugswand (gewählt) und ihre Achse; Normale n = links */
  ax: Ax;
  n: FpModelPt;
  /** Wände der Kette (alle gleichgerichtet, auf einer Geraden) */
  ids: string[];
  /** Ausdehnung der Kette längs der Bezugsachse (m ab a der Bezugswand) */
  t0: number;
  t1: number;
  /** angeschlossene Wände: welches Ende, ob es nur verlängert werden darf */
  attached: { id: string; end: 'a' | 'b'; extendOnly: boolean }[];
  /** angeschlossene gesperrte Wände (Kern-, Außenwände): folgen nicht, begrenzen den Versatz */
  locked: { id: string; end: 'a' | 'b' }[];
}

export function wallChain(part: FpModel, wallId: string): WallChain | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !isEditableWall(w)) return null;
  // eingefroren: moveWall verändert die Wände, die Bezugsachse muss die alte Lage behalten
  const ax = axisOf({ ...w, a: [...w.a] as FpModelPt, b: [...w.b] as FpModelPt });
  if (!(ax.len > 0)) return null;
  const axes = new Map(part.walls.map((x) => [x.id, axisOf(x)]));
  const onLine = (p: FpModelPt): boolean => Math.abs(local(ax, p).o) <= LINE_M;
  const colinear = (o: Ax): boolean => parallel(ax, o) && onLine(o.w.a) && onLine(o.w.b);
  const endsAt = (p: FpModelPt): FpModelWall[] => part.walls.filter((x) => near(x.a, p) || near(x.b, p));

  // Kette über reine Teilungsknoten verlängern
  const ids = new Set([w.id]);
  const queue: FpModelPt[] = [w.a, w.b];
  while (queue.length) {
    const p = queue.pop()!;
    const others = endsAt(p).filter((x) => !ids.has(x.id));
    if (others.length !== 1) continue;
    const o = axes.get(others[0]!.id)!;
    if (!colinear(o)) continue;
    // läuft eine fremde Wand durch den Knoten (T von der Seite), ist es kein reiner Teilungsknoten
    if (part.walls.some((x) => !ids.has(x.id) && x.id !== o.w.id && Math.abs(local(axes.get(x.id)!, p).o) <= axes.get(x.id)!.w.thickness / 2 + LINE_M && (() => { const l = local(axes.get(x.id)!, p); return l.t > -LINE_M && l.t < axes.get(x.id)!.len + LINE_M; })())) continue;
    if (o.w.kind !== w.kind || !(o.w.thickness > 0)) return null;
    ids.add(o.w.id);
    queue.push(near(o.w.a, p) ? o.w.b : o.w.a);
  }
  let t0 = Infinity, t1 = -Infinity;
  for (const id of ids) for (const p of [axes.get(id)!.w.a, axes.get(id)!.w.b]) { const t = local(ax, p).t; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }

  // angeschlossene Wände: ein Ende auf der Kettenachse, innerhalb der Kette
  const attached: WallChain['attached'] = [];
  const locked: WallChain['locked'] = [];
  for (const o of axes.values()) {
    if (ids.has(o.w.id) || parallel(ax, o) || !(o.len > 0)) continue;
    for (const end of ['a', 'b'] as const) {
      const p = o.w[end];
      const l = local(ax, p);
      if (Math.abs(l.o) > LINE_M || l.t < t0 - LINE_M || l.t > t1 + LINE_M) continue;
      // stehen bleibende gleichgerichtete Wand am selben Knoten hält das Ende fest
      const held = part.walls.some((x) => !ids.has(x.id) && x.id !== o.w.id && (near(x.a, p) || near(x.b, p)) && colinear(axes.get(x.id)!));
      if (follows(w.kind, o.w)) attached.push({ id: o.w.id, end, extendOnly: held });
      else locked.push({ id: o.w.id, end });
    }
  }
  return { ax, n: [-ax.ey, ax.ex], ids: [...ids], t0, t1, attached, locked };
}

/** zulässiger Versatz [min, max] längs n: lichte Weite zur nächsten gleichgerichteten Wand je Seite bleibt ≥ MIN_CLEAR_M */
export function wallMoveRange(part: FpModel, chain: WallChain): [number, number] {
  const th = part.walls.find((x) => x.id === chain.ax.w.id)!.thickness;
  let lo = -Infinity, hi = Infinity;
  for (const x of part.walls) {
    if (chain.ids.includes(x.id) || !(x.thickness > 0) || x.kind === 'virtuell') continue;
    const o = axisOf(x);
    if (!parallel(chain.ax, o)) continue;
    const la = local(chain.ax, x.a), lb = local(chain.ax, x.b);
    const ov = Math.min(chain.t1, Math.max(la.t, lb.t)) - Math.max(chain.t0, Math.min(la.t, lb.t));
    if (ov <= 0.05) continue;
    const off = (la.o + lb.o) / 2;
    const gap = Math.abs(off) - x.thickness / 2 - th / 2 - MIN_CLEAR_M;
    if (off > 0) hi = Math.min(hi, gap);
    else lo = Math.max(lo, -gap);
  }
  // angeschlossene Wände, die gekürzt würden, dürfen nicht unter die Mindestlänge fallen (sonst überspränge die Wand ihr Ende)
  for (const a of chain.attached) {
    if (a.extendOnly) continue;
    const x = part.walls.find((y) => y.id === a.id)!;
    const other = local(chain.ax, x[a.end === 'a' ? 'b' : 'a']).o;
    if (other > 0) hi = Math.min(hi, other - MIN_CLEAR_M);
    else lo = Math.max(lo, other + MIN_CLEAR_M);
  }
  // gesperrte Wand am Kettenende: das Ende muss auf ihr (bzw. ihrer gleichgerichteten Fortsetzung am Knoten) bleiben
  for (const lk of chain.locked) {
    const x = part.walls.find((y) => y.id === lk.id)!;
    const lax = axisOf(x);
    const node = x[lk.end];
    const tn = local(lax, node).t;
    let s0 = Infinity, s1 = -Infinity;
    for (const y of part.walls) {
      const yax = axisOf(y);
      if (!(yax.len > 0) || !parallel(lax, yax)) continue;
      const la = local(lax, y.a), lb = local(lax, y.b);
      if (Math.abs(la.o) > LINE_M || Math.abs(lb.o) > LINE_M) continue;
      const y0 = Math.min(la.t, lb.t), y1 = Math.max(la.t, lb.t);
      if (tn < y0 - LINE_M || tn > y1 + LINE_M) continue;
      s0 = Math.min(s0, y0); s1 = Math.max(s1, y1);
    }
    const k = chain.n[0] * lax.ex + chain.n[1] * lax.ey;
    if (!Number.isFinite(s0) || Math.abs(k) < 0.5) { lo = Math.max(lo, 0); hi = Math.min(hi, 0); continue; }
    const a = (s0 + th / 2 - tn) / k, b = (s1 - th / 2 - tn) / k;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  return [Math.min(0, lo), Math.max(0, hi)];
}

/** Versatz fangen: Flucht mit einer Fläche oder Achse einer anderen gleichgerichteten Wand, sonst Ausbauraster; dann begrenzen */
export function snapWallDelta(part: FpModel, chain: WallChain, raw: number): number {
  const [lo, hi] = wallMoveRange(part, chain);
  const th = part.walls.find((x) => x.id === chain.ax.w.id)!.thickness;
  let best: number | null = null;
  for (const x of part.walls) {
    if (chain.ids.includes(x.id) || x.kind === 'virtuell') continue;
    const o = axisOf(x);
    if (!parallel(chain.ax, o)) continue;
    const off = (local(chain.ax, x.a).o + local(chain.ax, x.b).o) / 2;
    for (const line of [off, off - x.thickness / 2, off + x.thickness / 2]) {
      for (const d of [line, line - th / 2, line + th / 2]) {
        if (Math.abs(d - raw) <= WALL_FLUCHT_M && (best === null || Math.abs(d - raw) < Math.abs(best - raw))) best = d;
      }
    }
  }
  const d = best ?? Math.round(raw / WALL_GRID_M) * WALL_GRID_M;
  return r4(Math.max(lo, Math.min(hi, d)));
}

/** Schnitt der Geraden p + s·u mit q + r·v */
function intersect(p: FpModelPt, u: FpModelPt, q: FpModelPt, v: FpModelPt): FpModelPt | null {
  const det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-9) return null;
  const s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / det;
  return [p[0] + u[0] * s, p[1] + u[1] * s];
}

export function polyArea(p: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i]!, r = p[(i + 1) % p.length]!; a += q.x * r.y - r.x * q.y; }
  return Math.abs(a) / 2;
}
export function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Punkt im Inneren eines Polygons (Schwerpunkt, sonst Mitte der breitesten waagrechten Sehne durch den Schwerpunkt) */
export function innerPoint(ring: readonly PtM[]): PtM {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; const f = p.x * q.y - q.x * p.y; a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f; }
  const c = a ? { x: cx / (3 * a), y: cy / (3 * a) } : ring[0]!;
  if (inRing(c, ring)) return c;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    if ((p.y > c.y) !== (q.y > c.y)) xs.push(p.x + ((c.y - p.y) * (q.x - p.x)) / (q.y - p.y));
  }
  xs.sort((x, y) => x - y);
  let bx = c.x, bw = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1]! - xs[i]! > bw) { bw = xs[i + 1]! - xs[i]!; bx = (xs[i]! + xs[i + 1]!) / 2; }
  return { x: bx, y: c.y };
}
/** gebäudelokal → Modellrahmen */
export function toLocal(frame: FpModel['frame'], p: PtM): FpModelPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}

/**
 * Ecken eines Raumpolygons auf der Wandfläche (Abstand `face` von der Kettenachse) innerhalb [t0, t1] um `delta` längs n
 * verschieben; an Kanten, die über das Kettenende hinauslaufen, einen Versatz einfügen. Polygon und Ergebnis gebäudelokal.
 */
export function shiftFace(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number, delta: number): PtM[] {
  const L = poly.map((p) => toLocal(frame, p));
  const on = L.map((p) => Math.abs(local(chain.ax, p).o - face) <= LINE_M);
  const tt = L.map((p) => local(chain.ax, p).t);
  const inside = (t: number): boolean => t >= chain.t0 - LINE_M && t <= chain.t1 + LINE_M;
  const mv = L.map((_, i) => on[i]! && inside(tt[i]!));
  const out: { p: FpModelPt; m: boolean }[] = [];
  const at = (t: number): FpModelPt => {
    const o = fpLine(chain, t, face);
    return o;
  };
  for (let i = 0; i < L.length; i++) {
    const j = (i + 1) % L.length;
    out.push({ p: L[i]!, m: mv[i]! });
    // Kante auf der Fläche, die die Grenze der Kette kreuzt bzw. an ihr beginnt: Versatz einfügen
    if (on[i] && on[j] && mv[i] !== mv[j]) {
      const tin = mv[i] ? tt[i]! : tt[j]!, tout = mv[i] ? tt[j]! : tt[i]!;
      const tb = tout < tin ? chain.t0 : chain.t1;
      const pb = at(tb);
      if (mv[i]) out.push({ p: pb, m: true }, { p: pb, m: false });
      else out.push({ p: pb, m: false }, { p: pb, m: true });
    }
  }
  const moved = out.map(({ p, m }) => (m ? [p[0] + chain.n[0] * delta, p[1] + chain.n[1] * delta] as FpModelPt : p));
  // doppelte und gerade durchlaufende Ecken entfernen
  const clean: FpModelPt[] = [];
  for (const p of moved) if (!clean.length || !near(clean[clean.length - 1]!, p, 0.0005)) clean.push(p);
  while (clean.length > 1 && near(clean[0]!, clean[clean.length - 1]!, 0.0005)) clean.pop();
  const simple = clean.filter((p, i) => {
    const a = clean[(i - 1 + clean.length) % clean.length]!, b = clean[(i + 1) % clean.length]!;
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-7;
  });
  return simple.map((p) => fpModelToBuilding(frame, p));
}
const fpLine = (chain: WallChain, t: number, off: number): FpModelPt => [
  chain.ax.w.a[0] + chain.ax.ex * t + chain.n[0] * off,
  chain.ax.w.a[1] + chain.ax.ey * t + chain.n[1] * off
];

/** Raum der Variante, in dem der Modellpunkt liegt */
export function dtoRoomAt(units: readonly FpUnit[], frame: FpModel['frame'], at: FpModelPt): { ui: number; ri: number } | null {
  const p = fpModelToBuilding(frame, at);
  for (let ui = 0; ui < units.length; ui++) {
    const rooms = units[ui]!.rooms;
    for (let ri = 0; ri < rooms.length; ri++) if (rooms[ri]!.polygon.length >= 3 && inRing(p, rooms[ri]!.polygon)) return { ui, ri };
  }
  return null;
}

/**
 * Kette um `delta` (m, längs der linken Normalen der Bezugswand) verschieben. `part` wird verändert (Kopie übergeben!);
 * zurück kommen die neuen Wohnungen (Raumpolygone, Flächen) und die geänderten Wände – oder null, wenn nicht verschiebbar.
 */
export function moveWall(part: FpModel, units: FpUnit[], wallId: string, delta: number): { units: FpUnit[]; touched: string[] } | null {
  const chain = wallChain(part, wallId);
  if (!chain || !Number.isFinite(delta)) return null;
  if (Math.abs(delta) < 1e-6) return { units, touched: [] };
  // außerhalb des zulässigen Bereichs (Mindestlichte) nicht anwenden – gilt auch für fremde bzw. übertragene Operationen
  // (Review 17.11.: die Grenze galt nur beim Ziehen, eine Operation mit großem Versatz verschob Wände durch Räume)
  const [lo, hi] = wallMoveRange(part, chain);
  if (delta < lo - 1e-3 || delta > hi + 1e-3) return null;
  const dx = chain.n[0] * delta, dy = chain.n[1] * delta;
  const touched = new Set<string>(chain.ids);
  const byId = new Map(part.walls.map((w) => [w.id, w]));

  // Räume links und rechts der Kette, bevor sich etwas bewegt (über den Modellpunkt ihres Raums)
  const sides: { roomId: string; face: number }[] = [];
  for (const id of chain.ids) {
    const w = byId.get(id)!;
    const s = local(chain.ax, w.a).o; // ≈ 0
    for (const [roomId, sign] of [[w.roomLeft, 1], [w.roomRight, -1]] as const) {
      if (roomId && !sides.some((x) => x.roomId === roomId && Math.sign(x.face) === sign)) sides.push({ roomId, face: s + (sign * w.thickness) / 2 });
    }
  }
  const roomHits = sides.map((s) => {
    const mr = part.rooms.find((r) => r.id === s.roomId);
    return { ...s, mr, hit: mr ? dtoRoomAt(units, part.frame, mr.at) : null };
  });

  // angeschlossene Wände: Ende auf die neue Achse; Lagen auf der Wand nachführen, wenn sich a bewegt
  const shiftT = new Map<string, number>();
  for (const a of chain.attached) {
    const w = byId.get(a.id)!;
    const o = axisOf(w);
    const p = intersect(w.a, [o.ex, o.ey], [chain.ax.w.a[0] + dx, chain.ax.w.a[1] + dy], [chain.ax.ex, chain.ax.ey]);
    if (!p) continue;
    const old = w[a.end];
    const far = w[a.end === 'a' ? 'b' : 'a'];
    if (a.extendOnly && Math.hypot(p[0] - far[0], p[1] - far[1]) < Math.hypot(old[0] - far[0], old[1] - far[1])) continue;
    if (a.end === 'a') shiftT.set(w.id, (p[0] - old[0]) * o.ex + (p[1] - old[1]) * o.ey);
    w[a.end] = [r4(p[0]), r4(p[1])];
    touched.add(w.id);
  }
  for (const id of chain.ids) {
    const w = byId.get(id)!;
    // Möbel an der Wandfläche wandern mit der Wand; frei im Raum stehende (nur auf die Wand bezogene) bleiben stehen
    const sameDir = Math.sign(chain.n[0] * -axisOf(w).ey + chain.n[1] * axisOf(w).ex) || 1;
    for (const f of part.furniture) {
      if (f.refWallId === id && Math.abs(f.offset) - w.thickness / 2 > FACE_M) f.offset = r4(f.offset - sameDir * delta);
    }
    w.a = [r4(w.a[0] + dx), r4(w.a[1] + dy)];
    w.b = [r4(w.b[0] + dx), r4(w.b[1] + dy)];
  }
  for (const [id, k] of shiftT) {
    for (const d of part.doors) if (d.wallId === id) d.t = r4(d.t - k);
    for (const f of part.windows) if (f.wallId === id) f.t = r4(f.t - k);
    for (const o of part.openings ?? []) if (o.wallId === id) o.t = r4(o.t - k);
    for (const f of part.furniture) if (f.refWallId === id) f.t = r4(f.t - k);
  }

  // Raumpolygone und Flächen
  let next = units;
  if (chain.ax.w.kind === 'trenn') return { units: shiftUnits(part, units, chain, delta), touched: [...touched] };
  for (const r of roomHits) {
    if (!r.hit) continue;
    const { ui, ri } = r.hit;
    const room = next[ui]!.rooms[ri]!;
    const polygon = shiftFace(room.polygon, part.frame, chain, r.face, delta);
    const areaM2 = Math.round(polyArea(polygon) * 100) / 100;
    next = next.map((u, i) => (i !== ui ? u : { ...u, rooms: u.rooms.map((x, k) => (k !== ri ? x : { ...x, polygon, areaM2 })) }));
    if (r.mr) {
      const at = toLocal(part.frame, innerPoint(polygon));
      part.rooms = part.rooms.map((x) => (x.id === r.mr!.id ? { ...x, at: [r4(at[0]), r4(at[1])], areaM2: areaM2 } : x));
    }
  }
  return { units: next, touched: [...touched] };
}

/** liegt eine Ecke des Polygons auf der Fläche (Abstand `face` von der Kettenachse) innerhalb der Kette? */
function faceMoves(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number): boolean {
  return poly.some((q) => {
    const l = local(chain.ax, toLocal(frame, q));
    return Math.abs(l.o - face) <= LINE_M && l.t >= chain.t0 - LINE_M && l.t <= chain.t1 + LINE_M;
  });
}

/**
 * Wohnungstrennwand (E2c): Räume beider Wohnungen an den Wandflächen und Wohnungsumrisse an der Achse nachführen. Die Räume
 * werden geometrisch gefunden (Trennwände tragen keine Raumverweise); Schildpunkt und Fläche der Modellräume folgen.
 */
function shiftUnits(part: FpModel, units: FpUnit[], chain: WallChain, delta: number): FpUnit[] {
  const th = chain.ax.w.thickness;
  return units.map((u) => {
    let changed = false;
    const rooms = u.rooms.map((r) => {
      // ein Raum liegt auf einer Seite; beide Flächen am Ausgangspolygon prüfen (nach dem Verschieben läge er auf der anderen)
      const face = r.polygon.length < 3 ? undefined : [th / 2, -th / 2].find((x) => faceMoves(r.polygon, part.frame, chain, x));
      if (face === undefined) return r;
      const poly = shiftFace(r.polygon, part.frame, chain, face, delta);
      changed = true;
      const areaM2 = Math.round(polyArea(poly) * 100) / 100;
      const mr = part.rooms.find((m) => inRing(fpModelToBuilding(part.frame, m.at), r.polygon));
      if (mr) {
        const at = toLocal(part.frame, innerPoint(poly));
        part.rooms = part.rooms.map((x) => (x.id === mr.id ? { ...x, at: [r4(at[0]), r4(at[1])], areaM2 } : x));
      }
      return { ...r, polygon: poly, areaM2 };
    });
    const polygon = u.polygon.length >= 3 && faceMoves(u.polygon, part.frame, chain, 0) ? shiftFace(u.polygon, part.frame, chain, 0, delta) : u.polygon;
    if (!changed && polygon === u.polygon) return u;
    return { ...u, rooms, polygon };
  });
}

/**
 * Lichte Tiefe der Räume links (+1) und rechts (−1) der Wand, gemessen in der Mitte der Wand senkrecht zu ihr bis zur nächsten
 * Kante des Raumpolygons (für die Maßeingabe). null, wenn kein Raum anliegt.
 */
export function roomDepths(part: FpModel, units: readonly FpUnit[], wallId: string): { left: { roomId: string; depth: number } | null; right: { roomId: string; depth: number } | null } {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return { left: null, right: null };
  const ax = axisOf(w);
  const n: FpModelPt = [-ax.ey, ax.ex];
  const mid = fpLineOf(ax, ax.len / 2, 0);
  const depth = (roomId0: string | undefined, sign: 1 | -1): { roomId: string; depth: number } | null => {
    let roomId = roomId0;
    let hit: { ui: number; ri: number } | null = null;
    if (roomId) {
      const mr = part.rooms.find((r) => r.id === roomId);
      hit = mr ? dtoRoomAt(units, part.frame, mr.at) : null;
    } else {
      // ohne Raumverweis (Trennwand): Raum neben der Wandmitte, Modellraum über seinen Schildpunkt
      hit = dtoRoomAt(units, part.frame, [mid[0] + n[0] * sign * (w.thickness / 2 + 0.05), mid[1] + n[1] * sign * (w.thickness / 2 + 0.05)]);
      const poly = hit ? units[hit.ui]!.rooms[hit.ri]!.polygon : null;
      roomId = poly ? part.rooms.find((r) => inRing(fpModelToBuilding(part.frame, r.at), poly))?.id : undefined;
    }
    if (!hit || !roomId) return null;
    const poly = units[hit.ui]!.rooms[hit.ri]!.polygon.map((p) => toLocal(part.frame, p));
    const start: FpModelPt = [mid[0] + n[0] * sign * (w.thickness / 2 + 0.01), mid[1] + n[1] * sign * (w.thickness / 2 + 0.01)];
    const dir: FpModelPt = [n[0] * sign, n[1] * sign];
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const e: FpModelPt = [q[0] - p[0], q[1] - p[1]];
      const det = dir[0] * -e[1] - dir[1] * -e[0];
      if (Math.abs(det) < 1e-9) continue;
      const rx = p[0] - start[0], ry = p[1] - start[1];
      const s = (rx * -e[1] - ry * -e[0]) / det;
      const u = (dir[0] * ry - dir[1] * rx) / det;
      if (s > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, s);
    }
    return Number.isFinite(best) ? { roomId, depth: Math.round((best + 0.01) * 1000) / 1000 } : null;
  };
  return { left: depth(w.roomLeft, 1), right: depth(w.roomRight, -1) };
}
const fpLineOf = (ax: Ax, t: number, off: number): FpModelPt => [ax.w.a[0] + ax.ex * t - ax.ey * off, ax.w.a[1] + ax.ey * t + ax.ex * off];
