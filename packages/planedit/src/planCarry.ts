// Möbel folgen Wand-Operationen (Nutzerwunsch 19.11.: „Auch Möbel sollten automatisch mit Wänden mitrutschen.“). Teil der Anwendung
// der Operation (applyPlanOps) wie planAdjust.ts, damit Browser und Server-Nachrechnung (Dok. 57 E4) dasselbe ergeben.
//
// Nach wall.move bzw. node.move gelten als bewegt die Wände, deren Achse quer verschoben oder gedreht wurde (nicht nur verlängert bzw.
// gekürzt wie die Anschlusswände).
//   An der Wand   Ein Möbel, das vorher mit der Rückseite an einer Fläche einer bewegten Wand stand (gleich, auf welche Wand es sich
//                 bezieht), folgt ihr: gleicher Abstand, gleiche Lage längs der Wand, bei node.move mit ihrer Drehung (um ihr festes
//                 Ende). Seine Gruppe (Stühle am Tisch, Couchtisch am Sofa) folgt starr.
//   Nachbarwand   Ein Möbel an einer anderen Wand, das jetzt in eine bewegte Wand ragt (seine Wand wurde kürzer), rückt längs seiner
//                 Wand so weit nach, dass es nicht mehr hineinragt.
//   Kollision     Stieße ein Möbel unterwegs an ein anderes Möbel (außerhalb seiner Gruppe), in einen Türaufschlag oder an eine Wand, in
//                 die es vorher nicht ragte, rückt es nur bis dorthin (nie in eine neue Überdeckung, nie gelöscht).
//   Sonst         Frei stehende Möbel bleiben stehen; was danach noch in einer Wand steht, holt settleFurniture (planEdit.ts) heraus.

import { fpWallPoint, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall } from './floorPlanDto.js';

type Ring = FpModelPt[];
/** Rückseite höchstens so weit von der Wandfläche entfernt (bzw. so tief darin): das Möbel steht an der Wand */
const AT_FACE_M = 0.05;
const IN_FACE_M = 0.01;
/** Abweichung der Drehung von der Wandnormale, bis zu der ein Möbel als „mit der Rückseite an der Wand“ gilt (wie der Fang, 15°) */
const FACING_COS = Math.cos((15 * Math.PI) / 180);
/** Überdeckung, ab der ein Möbel als kollidierend gilt (m): Möbel wie checkClearances (CLEARANCE_EPS), Wände und Aufschläge knapp darunter */
const HIT_FURNITURE_M = 0.0049;
const HIT_M = 0.0099;
/** Anteil der Toleranz, bis zu dem ein Möbel beim Mitrutschen an ein Hindernis heran darf (Rest: Spiel für settleFurniture) */
const SWEEP_K = 0.9;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const normDeg = (d: number): number => r3(((d % 360) + 360) % 360);

/** Lage der Möbel (Mitte der Rückseite, Drehung) und Wandachsen vor einer Operation */
export interface CarryState {
  pose: Map<string, { back: FpModelPt; rotation: number }>;
  walls: Map<string, { a: FpModelPt; b: FpModelPt; thickness: number }>;
}

export function carryState(part: FpModel): CarryState {
  const pose = new Map<string, { back: FpModelPt; rotation: number }>();
  for (const f of part.furniture) {
    const back = backOf(part, f);
    if (back) pose.set(f.id, { back, rotation: f.rotation });
  }
  return { pose, walls: new Map(part.walls.map((w) => [w.id, { a: [w.a[0], w.a[1]], b: [w.b[0], w.b[1]], thickness: w.thickness }])) };
}

const backOf = (part: FpModel, f: FpModelFurniture): FpModelPt | null => {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  return w ? fpWallPoint(w, f.t, f.offset) : null;
};
/** Umriss aus Rückseite und Drehung (wie furnitureRect in planEdit.ts) */
export function rectOf(back: FpModelPt, rotation: number, w: number, d: number): Ring {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad), h = w / 2;
  return [
    [back[0] - lx * h, back[1] - ly * h],
    [back[0] + lx * h, back[1] + ly * h],
    [back[0] + lx * h - ly * d, back[1] + ly * h + lx * d],
    [back[0] - lx * h - ly * d, back[1] - ly * h + lx * d]
  ];
}

interface Axis { a: FpModelPt; len: number; e: FpModelPt; n: FpModelPt; th: number }
const axis = (w: { a: FpModelPt; b: FpModelPt; thickness: number }): Axis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], len = Math.hypot(dx, dy);
  const e: FpModelPt = len > 0 ? [dx / len, dy / len] : [1, 0];
  return { a: w.a, len, e, n: [-e[1], e[0]], th: w.thickness };
};
const solid = (w: FpModelWall): boolean => w.kind !== 'virtuell' && w.thickness > 0;
/**
 * Wandband (Achse ± halbe Stärke); ein Ende ragt nur dort über die Achse hinaus, wo es an eine quer laufende massive Wand stößt (bis zu
 * deren halber Stärke, wie checkClearances) – ein freies Wandende endet an der Achse
 */
const bandOf = (x: Axis, walls: readonly FpModelWall[]): Ring => {
  const e = x.th / 2, p = (t: number, o: number): FpModelPt => [x.a[0] + x.e[0] * t + x.n[0] * o, x.a[1] + x.e[1] * t + x.n[1] * o];
  const cap = (q: FpModelPt): number => {
    let c = 0;
    for (const o of walls) {
      if (!solid(o)) continue;
      const y = axis(o);
      if (!(y.len > 0) || Math.abs(x.e[0] * y.e[1] - x.e[1] * y.e[0]) < 0.2) continue;
      const dx = q[0] - y.a[0], dy = q[1] - y.a[1], t = dx * y.e[0] + dy * y.e[1];
      const k = Math.max(0, Math.min(y.len, t));
      if (Math.hypot(dx - y.e[0] * k, dy - y.e[1] * k) > o.thickness / 2 + 1e-3) continue;
      c = Math.max(c, o.thickness / 2);
    }
    return c;
  };
  const c0 = cap(x.a), c1 = cap(p(x.len, 0));
  return [p(-c0, -e), p(x.len + c1, -e), p(x.len + c1, e), p(-c0, e)];
};

/** Projektion auf u */
const proj = (r: readonly FpModelPt[], u: FpModelPt): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const p of r) { const s = p[0] * u[0] + p[1] * u[1]; lo = Math.min(lo, s); hi = Math.max(hi, s); }
  return [lo, hi];
};
const axesOf = (rings: readonly (readonly FpModelPt[])[]): FpModelPt[] => {
  const out: FpModelPt[] = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > 1e-9) out.push([-(q[1] - p[1]) / l, (q[0] - p[0]) / l]);
  }
  return out;
};
/** Eindringtiefe zweier konvexer Ringe (≤ 0: getrennt) */
export function overlapDepth(a: readonly FpModelPt[], b: readonly FpModelPt[]): number {
  let best = Infinity;
  for (const u of axesOf([a, b])) {
    const [a0, a1] = proj(a, u), [b0, b1] = proj(b, u);
    best = Math.min(best, Math.min(a1, b1) - Math.max(a0, b0));
    if (best <= 0) return best;
  }
  return best;
}
/**
 * Weg (0…S), den `a` längs der Einheitsrichtung `dir` gehen kann, bevor es tiefer als `tol` in `b` eindringt (Trennachsen, lineare
 * Bewegung); S, wenn es frei bleibt
 */
function sweep(a: readonly FpModelPt[], b: readonly FpModelPt[], dir: FpModelPt, S: number, tol: number): number {
  let enter = -Infinity, exit = Infinity;
  for (const u of axesOf([a, b])) {
    const [a0, a1] = proj(a, u), [b0, b1] = proj(b, u);
    const v = dir[0] * u[0] + dir[1] * u[1];
    // Überdeckung tiefer als tol: a1 + v s > b0 + tol und a0 + v s < b1 − tol
    if (Math.abs(v) < 1e-12) { if (a1 <= b0 + tol || a0 >= b1 - tol) return S; continue; }
    const s0 = (b0 + tol - a1) / v, s1 = (b1 - tol - a0) / v;
    enter = Math.max(enter, Math.min(s0, s1));
    exit = Math.min(exit, Math.max(s0, s1));
    if (enter >= exit) return S;
  }
  if (exit <= 0 || enter >= S) return S;
  return Math.max(0, enter);
}

/** Bewegung einer bewegten Wand: Verschiebung quer zur Achse bzw. Drehung um ihr (weniger bewegtes) Ende */
interface WallMotion { id: string; before: Axis; after: Axis; shift: FpModelPt; angle: number; anchor0: FpModelPt; anchor1: FpModelPt }
function motionOf(id: string, was: { a: FpModelPt; b: FpModelPt; thickness: number }, w: FpModelWall): WallMotion | null {
  const before = axis(was), after = axis(w);
  if (!(before.len > 0) || !(after.len > 0)) return null;
  const angle = Math.atan2(before.e[0] * after.e[1] - before.e[1] * after.e[0], before.e[0] * after.e[0] + before.e[1] * after.e[1]);
  // Rundung der Wandenden auf 0,1 mm dreht eine lange Wand um bis zu ~1e-5: das ist keine Drehung
  if (Math.abs(angle) < 1e-4) {
    const m0: FpModelPt = [(was.a[0] + was.b[0]) / 2, (was.a[1] + was.b[1]) / 2], m1: FpModelPt = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    const s = (m1[0] - m0[0]) * before.n[0] + (m1[1] - m0[1]) * before.n[1];
    if (Math.abs(s) < 1e-4) return null;
    return { id, before, after, shift: [before.n[0] * s, before.n[1] * s], angle: 0, anchor0: m0, anchor1: m0 };
  }
  const da = Math.hypot(w.a[0] - was.a[0], w.a[1] - was.a[1]), db = Math.hypot(w.b[0] - was.b[0], w.b[1] - was.b[1]);
  const [anchor0, anchor1] = da <= db ? [was.a, w.a] : [was.b, w.b];
  return { id, before, after, shift: [0, 0], angle, anchor0, anchor1 };
}
/** Punkt mit dem Anteil k der Wandbewegung */
const moveBy = (m: WallMotion, p: FpModelPt, k: number): FpModelPt => {
  if (m.angle === 0) return [p[0] + m.shift[0] * k, p[1] + m.shift[1] * k];
  const c = Math.cos(m.angle * k), s = Math.sin(m.angle * k);
  const vx = p[0] - m.anchor0[0], vy = p[1] - m.anchor0[1];
  const ax = m.anchor0[0] + (m.anchor1[0] - m.anchor0[0]) * k, ay = m.anchor0[1] + (m.anchor1[1] - m.anchor0[1]) * k;
  return [ax + c * vx - s * vy, ay + s * vx + c * vy];
};

/** steht das Möbel (Rückseite `back`, Drehung, Länge w) an einer Fläche der Wand? Abstand der Rückseite zur Fläche, sonst null */
function atFace(x: Axis, back: FpModelPt, rotation: number, w: number): number | null {
  if (!(x.len > 0)) return null;
  const dx = back[0] - x.a[0], dy = back[1] - x.a[1];
  const off = dx * x.n[0] + dy * x.n[1], t = dx * x.e[0] + dy * x.e[1];
  const side = off >= 0 ? 1 : -1;
  const rad = (rotation * Math.PI) / 180;
  // Tiefe des Möbels zeigt von der Fläche weg
  if ((-Math.sin(rad) * x.n[0] + Math.cos(rad) * x.n[1]) * side < FACING_COS) return null;
  const gap = Math.abs(off) - x.th / 2;
  if (gap > AT_FACE_M || gap < -IN_FACE_M) return null;
  // die Rückseite liegt mindestens 0,1 m an der Wand an
  const lo = Math.max(t - w / 2, -x.th / 2), hi = Math.min(t + w / 2, x.len + x.th / 2);
  return hi - lo >= Math.min(0.1, w / 2) ? Math.abs(gap) : null;
}

/** Türaufschläge (Viertelkreis um das Band, wie checkClearances), ohne Schiebe- und Freisitztüren */
export function swingRings(part: FpModel): { id: string; ring: Ring }[] {
  const out: { id: string; ring: Ring }[] = [];
  for (const d of part.doors) {
    const ring = swingRing(part, d);
    if (ring) out.push({ id: d.id, ring });
  }
  return out;
}
/** Seite des Aufschlags (links bzw. rechts der Wandachse) wie die Zeichnung (planModelDraw.ts sideOf) */
export function swingSide(part: Pick<FpModel, 'rooms'>, d: Pick<FpModelDoor, 'swingInto' | 't'>, w: FpModelWall): 1 | -1 {
  if (!d.swingInto) return 1;
  if (w.roomLeft === d.swingInto && w.roomRight !== d.swingInto) return 1;
  if (w.roomRight === d.swingInto && w.roomLeft !== d.swingInto) return -1;
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
  const p = part.rooms.find((r) => r.id === d.swingInto)?.at, c = fpWallPoint(w, d.t);
  return p && (p[0] - c[0]) * -ey + (p[1] - c[1]) * ex < 0 ? -1 : 1;
}
/** Türaufschlag einer Tür (Viertelkreis um das Band, wie checkClearances); null bei Schiebe- und Freisitztüren */
export function swingRing(part: FpModel, d: FpModelDoor): Ring | null {
  if (d.swing === 'sliding' || d.kind === 'freisitz') return null;
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return null;
  const side = swingSide(part, d, w);
  const cw = d.clearWidth && d.clearWidth > 0 ? d.clearWidth : d.width;
  const s = d.hinge === 'b' ? 1 : -1;
  const face = side * (w.thickness / 2);
  const hingeT = d.t + s * (cw / 2);
  const ring: Ring = [fpWallPoint(w, hingeT, face)];
  for (let k = 0; k <= 8; k++) {
    const a = ((Math.PI / 2) * k) / 8;
    ring.push(fpWallPoint(w, hingeT - s * cw * Math.cos(a), face + side * cw * Math.sin(a)));
  }
  return ring;
}

const groupOf = (f: Pick<FpModelFurniture, 'id' | 'group'>): string => f.group ?? f.id;

/** Hindernisse für Möbel: andere Möbel (je Gruppe), Wandbänder, Türaufschläge */
export interface Obstacles { items: { group: string | null; wall?: string; ring: Ring; tol: number }[] }
export function obstacles(part: FpModel, ringOf: (f: FpModelFurniture) => Ring | null, withWalls = true): Obstacles {
  const items: Obstacles['items'] = [];
  for (const f of part.furniture) { const r = ringOf(f); if (r) items.push({ group: groupOf(f), ring: r, tol: HIT_FURNITURE_M }); }
  if (withWalls) for (const w of part.walls) if (solid(w)) { const x = axis(w); if (x.len > 0) items.push({ group: null, wall: w.id, ring: bandOf(x, part.walls), tol: HIT_M }); }
  for (const s of swingRings(part)) items.push({ group: null, ring: s.ring, tol: HIT_M });
  return { items };
}
/** Hindernisse, in die die Gruppe `group` mit den Umrissen `R` neu (nicht schon in `R0`) eindringt */
export function newHits(obs: Obstacles, group: string, R0: readonly Ring[], R: readonly Ring[]): boolean {
  return obs.items.some((o) => o.group !== group && R.some((r, i) => overlapDepth(r, o.ring) > o.tol && !(overlapDepth(R0[i]!, o.ring) > o.tol)));
}

/**
 * Möbel nach wall.move bzw. node.move nachführen (siehe oben). Verändert `part`; gibt die Zahl der Möbel zurück, deren Lage sich
 * gegenüber vorher geändert hat.
 */
export function carryFurniture(part: FpModel, before: CarryState, touched: readonly string[]): number {
  const motions: WallMotion[] = [];
  for (const id of [...touched].sort()) {
    const w = part.walls.find((x) => x.id === id), was = before.walls.get(id);
    if (!w || !was || !solid(w)) continue;
    const m = motionOf(id, was, w);
    if (m) motions.push(m);
  }
  if (!motions.length) return 0;
  const moving = new Set(motions.map((m) => m.id));
  const wallsBefore = part.walls.map((w) => { const b = before.walls.get(w.id); return b ? { ...w, a: b.a, b: b.b } : w; });
  const bands = motions.map((m) => ({ m, band: bandOf(m.after, part.walls), was: bandOf(m.before, wallsBefore) }));

  // Gruppen (Hauptmöbel zuerst) mit ihrer Lage vorher
  const groups = new Map<string, FpModelFurniture[]>();
  for (const f of part.furniture) (groups.get(groupOf(f)) ?? groups.set(groupOf(f), []).get(groupOf(f))!).push(f);
  type Plan = { members: FpModelFurniture[]; R0: Ring[]; go: (k: number) => { back: FpModelPt; rotation: number }[]; S: number; dir: FpModelPt | null; wall?: string; all: boolean };
  const plans = new Map<string, Plan>();
  const posesOf = (members: FpModelFurniture[]) => members.map((m) => before.pose.get(m.id));
  for (const [g, members] of groups) {
    const main = members.find((m) => m.id === g) ?? members[0]!;
    const p0 = before.pose.get(main.id);
    const poses = posesOf(members);
    if (!p0 || poses.some((p) => !p) || members.some((m) => !m.refWallId || !part.walls.some((w) => w.id === m.refWallId))) continue;
    const P = poses as { back: FpModelPt; rotation: number }[];
    const R0 = members.map((m, i) => rectOf(P[i]!.back, P[i]!.rotation, m.w, m.d));
    // an einer bewegten Wand: die nächste
    let best: { m: WallMotion; gap: number } | null = null;
    for (const m of motions) {
      const gap = atFace(m.before, p0.back, p0.rotation, main.w);
      if (gap !== null && (!best || gap < best.gap)) best = { m, gap };
    }
    if (best) {
      const m = best.m;
      const deg = (m.angle * 180) / Math.PI;
      const go = (k: number) => P.map((p) => ({ back: moveBy(m, p.back, k), rotation: p.rotation + deg * k }));
      const S = Math.hypot(m.shift[0], m.shift[1]);
      plans.set(g, { members, R0, go, S, dir: m.angle === 0 ? [m.shift[0] / S, m.shift[1] / S] : null, wall: m.id, all: false });
      continue;
    }
    // ragt jetzt in eine bewegte Wand (vorher nicht): längs der eigenen (nicht bewegten) Wand nachrücken
    const into = bands.filter((b) => R0.some((r) => overlapDepth(r, b.band) > HIT_M && !(overlapDepth(r, b.was) > HIT_M)));
    if (!into.length) continue;
    let own: Axis | null = null;
    for (const w of part.walls) {
      if (moving.has(w.id) || !solid(w)) continue;
      const was = before.walls.get(w.id);
      if (!was) continue;
      const x = axis(was);
      if (atFace(x, p0.back, p0.rotation, main.w) !== null) { own = x; break; }
    }
    if (!own) continue;
    const u = own.e;
    // Richtung längs der eigenen Wand: zur Seite der Wand, auf der die Mitte des Hauptmöbels jetzt steht (dort ist sein Raum, wie
    // settleFurniture); steht die Mitte im Band, mit der Bewegung der Wand (sie schiebt das Möbel vor sich her)
    let need = 0;
    const [m0, m1] = proj(R0[members.indexOf(main)]!, u), mc = (m0 + m1) / 2;
    for (const b of into) {
      const [b0, b1] = proj(b.band, u);
      let side = mc > b1 ? 1 : mc < b0 ? -1 : 0;
      if (!side) {
        const c1 = moveBy(b.m, p0.back, 1);
        const push = (c1[0] - p0.back[0]) * u[0] + (c1[1] - p0.back[1]) * u[1];
        side = push > 1e-6 ? 1 : push < -1e-6 ? -1 : 0;
      }
      if (!side) continue;
      for (const r of R0) {
        if (overlapDepth(r, b.band) <= HIT_M) continue;
        const [r0, r1] = proj(r, u);
        const s = side > 0 ? b1 - r0 : b0 - r1;
        if (Math.abs(s) > Math.abs(need)) need = s;
      }
    }
    if (Math.abs(need) < 1e-6) continue;
    const dir: FpModelPt = [u[0] * Math.sign(need), u[1] * Math.sign(need)];
    const S = Math.abs(need);
    const go = (k: number) => P.map((p) => ({ back: [p.back[0] + dir[0] * S * k, p.back[1] + dir[1] * S * k] as FpModelPt, rotation: p.rotation }));
    plans.set(g, { members, R0, go, S, dir, all: true });
  }
  if (!plans.size) return 0;

  // nacheinander: Hindernisse sind die übrigen Möbel in ihrer Lage – nachgeführte in der neuen, noch nicht nachgeführte geplante am
  // Ziel (folgen zwei Möbel derselben Wand, stehen sie sich nicht im Weg; bleibt eines zurück, hält es das spätere auf)
  const placed = new Map<string, Ring>();
  const goal = new Map<string, Ring>();
  for (const pl of plans.values()) pl.go(1).forEach((q, i) => { const f = pl.members[i]!; goal.set(f.id, rectOf(q.back, q.rotation, f.w, f.d)); });
  const ringOf = (f: FpModelFurniture): Ring | null => {
    const p = placed.get(f.id) ?? goal.get(f.id);
    if (p) return p;
    const b = backOf(part, f);
    return b ? rectOf(b, f.rotation, f.w, f.d) : null;
  };
  // erst das Nachrücken an Nachbarwänden (kleine Korrekturen im schon festen Raum), dann die mitgeführten, vorderste zuerst (in
  // Bewegungsrichtung): sonst hielte ein noch nicht nachgeführtes Möbel davor das folgende auf
  const ahead = (pl: Plan): number => {
    if (!pl.dir) return Infinity;
    const r = pl.R0[0]!;
    return -r.reduce((a, q) => a + q[0] * pl.dir![0] + q[1] * pl.dir![1], 0) / r.length;
  };
  const order = [...plans].map(([g, pl], i) => ({ g, pl, i, key: ahead(pl) })).sort((a, b) => Number(b.pl.all) - Number(a.pl.all) || a.key - b.key || a.i - b.i);
  let count = 0;
  for (const { g, pl } of order) {
    const obs = obstacles(part, ringOf);
    // die Wand, der die Gruppe folgt, zählt nicht (sie steht an ihrer Fläche)
    const own = obs.items.filter((o) => o.group !== g && (!pl.wall || o.wall !== pl.wall));
    const at = (k: number) => pl.go(k).map((q, i) => rectOf(q.back, q.rotation, pl.members[i]!.w, pl.members[i]!.d));
    let k = 1;
    if (pl.dir) {
      // gerade Bewegung: bis zur Berührung (Trennachsen, mit 90 % der Toleranz der Prüfung; wer schon so tief anlag, darf nicht
      // tiefer), nur an Hindernissen, in die die Gruppe vorher nicht ragte
      let s = pl.S;
      for (const o of own) for (const r of pl.R0) { const d0 = overlapDepth(r, o.ring); if (!(d0 > o.tol)) s = Math.min(s, sweep(r, o.ring, pl.dir, pl.S, Math.max(o.tol * SWEEP_K, d0 + 1e-7))); }
      k = pl.S > 0 ? s / pl.S : 1;
      // Nachrücken an der Nachbarwand nur ganz (halb nachgerückt stünde es weiter in der Wand)
      if (pl.all && k < 1) k = 0;
    } else if (newHits({ items: own }, g, pl.R0, at(1))) {
      // Drehung: größter Anteil ohne neue Überdeckung (Halbierung)
      let lo = 0, hi = 1;
      for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; if (newHits({ items: own }, g, pl.R0, at(mid))) hi = mid; else lo = mid; }
      k = lo;
    }
    const target = pl.go(k);
    pl.members.forEach((f, i) => {
      const q = target[i]!;
      const cur = backOf(part, f);
      // schon in dieser Lage (Möbel, die sich auf die bewegte Wand beziehen, gingen mit ihr): Werte unverändert lassen
      const same = cur && Math.hypot(cur[0] - q.back[0], cur[1] - q.back[1]) < 1e-3 && Math.abs(normDeg(f.rotation) - normDeg(q.rotation)) < 1e-3;
      if (!same) {
        const w = part.walls.find((x) => x.id === f.refWallId)!;
        const x = axis(w);
        const dx = q.back[0] - x.a[0], dy = q.back[1] - x.a[1];
        f.t = r4(dx * x.e[0] + dy * x.e[1]);
        f.offset = r4(dx * x.n[0] + dy * x.n[1]);
        if (Math.abs(normDeg(f.rotation) - normDeg(q.rotation)) >= 1e-3) f.rotation = normDeg(q.rotation);
      }
      const p0 = before.pose.get(f.id)!;
      const now = backOf(part, f)!;
      if (Math.hypot(now[0] - p0.back[0], now[1] - p0.back[1]) > 1e-3 || Math.abs(normDeg(f.rotation) - normDeg(p0.rotation)) > 1e-3) count++;
      placed.set(f.id, rectOf(now, f.rotation, f.w, f.d));
    });
  }
  return count;
}
