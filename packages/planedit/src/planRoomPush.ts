/**
 * Raum bearbeiten (Nutzer 27.11.2026): Wände über den Raum ziehen, Nachbarwände schieben sich mit.
 *
 *   wallPushOps   eine Wand um `delta` verschieben; reicht ihr Spielraum (planWall.ts wallMoveRange: lichte Weite ≥ 0,60 m) nicht, wird
 *                 die gleichgerichtete Wand davor um den Rest mitgeschoben – und deren Vordermann ebenso (höchstens drei Wände tief).
 *                 Feste Wände (Außen-, Schacht-, Brüstungswände) schieben sich nicht: dort endet der Weg.
 *   roomMoveOps   den ganzen Raum um einen Vektor verschieben: alle Wandlinien des Raums wandern um ihren Anteil am Vektor (zuerst die
 *                 in Bewegungsrichtung vorn liegenden), jede mit wallPushOps. Ein Raum im Treppenhauskern (ohne Wohnung) verschiebt den
 *                 Kern (core.move).
 *
 * Rein und deterministisch: die Oberfläche zeigt die Operationen als Vorschau und übernimmt sie als eine Gruppe (ein Rückgängig-Schritt).
 */
import type { FpModel, FpModelPt, FpModelWall, FpVariant } from './floorPlanDto.js';
import { applyPlanOps } from './planEdit.js';
import type { PlanOp } from './planEditTypes.js';
import { faceAt, graphAndFaces } from './planGraph/faces.js';
import { isEditableWall, wallChain, wallMoveRange, type WallChain } from './planWall.js';

const MAX_DEPTH = 3;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

const moveOp = (c: WallChain, id: string, delta: number): PlanOp => ({ op: 'wall.move', id, delta: r4(delta), ...(c.line ? { line: true } : {}) });

/** nächste gleichgerichtete Wand vor der Kette in Richtung `sign`·n (überdeckt die Kette längs), null ohne */
function blockerOf(part: FpModel, c: WallChain, sign: number): FpModelWall | null {
  const a = c.ax.w.a, ex = c.ax.ex, ey = c.ax.ey;
  let best: { w: FpModelWall; o: number } | null = null;
  for (const x of part.walls) {
    if (c.ids.includes(x.id) || !(x.thickness > 0) || x.kind === 'virtuell') continue;
    const dx = x.b[0] - x.a[0], dy = x.b[1] - x.a[1], L = Math.hypot(dx, dy);
    if (!(L > 0) || Math.abs((dx * ey - dy * ex) / L) > 0.02) continue;
    const loc = (p: FpModelPt) => ({ t: (p[0] - a[0]) * ex + (p[1] - a[1]) * ey, o: -(p[0] - a[0]) * ey + (p[1] - a[1]) * ex });
    const la = loc(x.a), lb = loc(x.b);
    const ov = Math.min(c.t1, Math.max(la.t, lb.t)) - Math.max(c.t0, Math.min(la.t, lb.t));
    if (ov <= 0.05) continue;
    const o = ((la.o + lb.o) / 2) * sign;
    if (o <= 0.01) continue;
    if (!best || o < best.o) best = { w: x, o };
  }
  return best?.w ?? null;
}

/**
 * Operationen, um die Wand `wallId` um `delta` (längs ihrer Normalen, links positiv) zu verschieben, mit mitgeschobenen Vorderwänden.
 * `delta` im Ergebnis: tatsächlich erreichter Versatz (kleiner, wo nichts mehr nachgibt); ops leer, wenn sich nichts bewegt.
 */
export function wallPushOps(part: FpModel, wallId: string, delta: number, opts: { line?: boolean; depth?: number } = {}): { ops: PlanOp[]; delta: number } {
  const c = wallChain(part, wallId, { line: opts.line ?? false });
  if (!c || !Number.isFinite(delta) || Math.abs(delta) < 1e-6) return { ops: [], delta: 0 };
  const [lo, hi] = wallMoveRange(part, c);
  const free = delta > 0 ? Math.max(0, hi) : Math.min(0, lo);
  if (Math.abs(delta) <= Math.abs(free) + 1e-6) return { ops: [moveOp(c, wallId, delta)], delta };
  const depth = opts.depth ?? MAX_DEPTH;
  const sign = Math.sign(delta);
  const b = depth > 0 ? blockerOf(part, c, sign) : null;
  let pushed = 0;
  let pre: PlanOp[] = [];
  if (b && isEditableWall(b)) {
    const bc = wallChain(part, b.id);
    if (bc) {
      // Richtung der Nachbarwand: ihre Normale kann gegenläufig sein
      const same = bc.n[0] * c.n[0] + bc.n[1] * c.n[1] >= 0 ? 1 : -1;
      const need = delta - free;
      const sub = wallPushOps(part, b.id, need * same, { depth: depth - 1 });
      pushed = sub.delta * same;
      pre = sub.ops;
    }
  }
  const reach = free + pushed;
  const d = sign > 0 ? Math.min(delta, reach) : Math.max(delta, reach);
  if (Math.abs(d) < 1e-6) return { ops: [], delta: 0 };
  return { ops: [...pre, moveOp(c, wallId, d)], delta: d };
}

/**
 * wallPushOps auf einer Variante, geprüft: greift die Folge nicht ganz (eine andere Grenze hält die Wand), dann nur so weit, wie die Wand
 * ohne Mitschieben frei ist. `prior` = Operationen davor (Bearbeitungsstand).
 */
export function wallPushPlan(variant: FpVariant, prior: readonly PlanOp[], wallId: string, delta: number, opts: { line?: boolean } = {}): { ops: PlanOp[]; delta: number } {
  const res0 = applyPlanOps(variant, prior);
  const part = res0.parts?.find((p) => p.walls.some((w) => w.id === wallId));
  if (!part) return { ops: [], delta: 0 };
  const full = wallPushOps(part, wallId, delta, opts);
  if (!full.ops.length || applyPlanOps(variant, [...prior, ...full.ops]).skipped === res0.skipped) return full;
  const c = wallChain(part, wallId, { line: opts.line ?? false });
  if (!c) return { ops: [], delta: 0 };
  const [lo, hi] = wallMoveRange(part, c);
  const d = delta > 0 ? Math.min(delta, Math.max(0, hi)) : Math.max(delta, Math.min(0, lo));
  return Math.abs(d) < 1e-6 ? { ops: [], delta: 0 } : { ops: [moveOp(c, wallId, d)], delta: d };
}

/** Wandlinien des Raums (Kennungen der Wände an seiner Fläche, ohne virtuelle Grenzen) */
export function roomWalls(part: FpModel, roomId: string): FpModelWall[] {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r) return [];
  const f = faceAt(graphAndFaces(part.walls as never).faces, r.at as never);
  const ids = new Set(f?.wallIds ?? r.wallIds);
  return part.walls.filter((w) => ids.has(w.id) && w.thickness > 0 && w.kind !== 'virtuell');
}

/**
 * Raum um den Vektor `v` (Modellrahmen, m) verschieben. Treppenhaus (Raum ohne Wohnung an Kernwänden): core.move je Achse. Sonst jede
 * bewegliche Wandlinie des Raums um ihren Anteil am Vektor, die vorn liegenden zuerst; feste Wände (Außenwand) bleiben – der Raum
 * wird dort größer bzw. kleiner.
 */
export function roomMoveOps(variant: FpVariant, prior: readonly PlanOp[], roomId: string, v: FpModelPt): PlanOp[] {
  if (!(Math.hypot(v[0], v[1]) > 1e-4)) return [];
  const partNow = (ops: readonly PlanOp[]): FpModel | null => applyPlanOps(variant, [...prior, ...ops]).parts?.find((p) => p.rooms.some((r) => r.id === roomId)) ?? null;
  const part0 = partNow([]);
  const room = part0?.rooms.find((x) => x.id === roomId);
  if (!part0 || !room) return [];
  const walls = roomWalls(part0, roomId);
  const kern = walls.filter((w) => w.kind === 'kern');
  const ops: PlanOp[] = [];
  if (!room.unitId && kern.length) {
    // je Achse eine Kernwand, deren Normale dazu passt
    const used: [number, number][] = [];
    for (const w of kern) {
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (!(L > 0)) continue;
      const n: [number, number] = [-(w.b[1] - w.a[1]) / L, (w.b[0] - w.a[0]) / L];
      if (used.some((u) => Math.abs(u[0] * n[1] - u[1] * n[0]) < 0.1)) continue;
      const d = v[0] * n[0] + v[1] * n[1];
      used.push(n);
      if (Math.abs(d) >= 0.001) ops.push({ op: 'core.move', id: w.id, delta: r4(d) });
    }
    return ops;
  }
  // Wandlinien des Raums (je Gerade einmal), die vorn liegenden zuerst; jede auf dem Stand nach den vorigen
  const seen = new Set<string>();
  const lines: { id: string; front: number }[] = [];
  const cx = room.at[0], cy = room.at[1];
  for (const w of walls) {
    if (seen.has(w.id) || !isEditableWall(w)) continue;
    const c = wallChain(part0, w.id, { line: true });
    if (!c) continue;
    for (const id of c.ids) seen.add(id);
    if (Math.abs(v[0] * c.n[0] + v[1] * c.n[1]) < 0.001) continue;
    const mx = (w.a[0] + w.b[0]) / 2 - cx, my = (w.a[1] + w.b[1]) / 2 - cy;
    lines.push({ id: w.id, front: mx * v[0] + my * v[1] });
  }
  lines.sort((x, y) => y.front - x.front);
  for (const l of lines) {
    const part = partNow(ops);
    const c = part ? wallChain(part, l.id, { line: true }) : null;
    if (!part || !c) continue;
    ops.push(...wallPushPlan(variant, [...prior, ...ops], l.id, v[0] * c.n[0] + v[1] * c.n[1], { line: true }).ops);
  }
  return ops;
}
