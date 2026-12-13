/**
 * Möbel aus den Wänden und Türaufschlägen rücken – letzter Schritt vor der Auslieferung (Befundzählung 13.12.2026).
 *
 * Auf schiefen Teilstücken (Übergang mit verzogenen Räumen, Knicke, Ausgleichsräume) stehen Möbel des rechtwinklig geplanten
 * Grundrisses danach oft wenige Zentimeter, an Knicken auch deutlich in einer Wand – die Serverprüfung meldet das als
 * MOEBEL-STELLFLAECHE („ragt in eine Wand“), schon im unbearbeiteten Plan. Hier wird jede Möbelgruppe, die in eine Wand ragt,
 * kleinstmöglich verschoben (von der Wand weg, dazu längs ihrer Bezugswand), bis sie in keiner Wand steht, ihr Standort im selben Raum
 * bleibt und die Prüfung an ihr weniger Fehler findet (Stellfläche, Türaufschlag, Bewegungsfläche – auch die der Nachbarn). Gruppen ohne
 * Wandtreffer mit anderen Fehlern rücken nur wenig (bis 0,30 m von der Wand, 0,80 m längs). Gelingt das nicht, bleibt sie, wo sie war. Zeichnung und Modell rücken gemeinsam.
 *
 * Maßstab ist dieselbe Prüfung wie auf dem Server (@plotra/engine/clearances, checkClearances).
 */
import { checkClearances, furnitureFrame, frameRect, convexOverlap, type CPart, type CPt } from '@plotra/engine/clearances';
import { modelToBuilding, type FloorPlanModelDTO } from './model';
import type { FloorPlanVariantDTO } from './dto';

type Pt = { x: number; y: number };
type Furn = FloorPlanModelDTO['furniture'][number];

const STEP = 0.025;
/** größte Verschiebung von der Wand weg bzw. längs der Bezugswand (m) */
const MAX_PUSH = 0.6;
const MAX_SLIDE = 1.2;
/** Eindringen, ab dem gerückt wird (wie die Prüfung: 1 cm) */
const WALL_EPS = 0.01;

function inRing(q: Pt, poly: readonly Pt[]): boolean {
  let k = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const A = poly[i]!, C = poly[j]!;
    if (A.y > q.y !== C.y > q.y && q.x < ((C.x - A.x) * (q.y - A.y)) / (C.y - A.y) + A.x) k = !k;
  }
  return k;
}
const centroid = (ring: readonly CPt[]): CPt => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];

/** Fehler der Prüfung, an denen eine Gruppe beteiligt ist (Stellfläche, Türaufschlag, Bewegungsfläche – als Möbel oder als Hindernis) */
function errorCount(part: CPart, ids: ReadonlySet<string>): number {
  return checkClearances(part, { subjects: ids }).filter((f) => f.severity === 'error' && (ids.has(f.id) || (f.other !== undefined && ids.has(f.other)))).length;
}
/** höchstens so viele Prüfläufe je Gruppe (Laufzeit) */
const MAX_EVALS = 160;

/** Möbel mit Lage auf ihrer Bezugswand um `s` (Modellrahmen, m) verschoben */
function shifted(part: Pick<CPart, 'walls'>, f: Furn, s: CPt): Furn {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  if (!w) return f;
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  return { ...f, t: Math.round((f.t + s[0] * ux + s[1] * uy) * 1000) / 1000, offset: Math.round((f.offset + s[0] * -uy + s[1] * ux) * 1000) / 1000 };
}

/**
 * Möbel eines Teilstücks aus den Wänden rücken. `roomPolys`: Raumumrisse im Gebäuderahmen (Standort muss im selben Raum bleiben).
 * Gibt das Modell und die Verschiebungen je Hauptmöbel (Gebäuderahmen) zurück.
 */
export function settleFurniture(md: FloorPlanModelDTO, roomPolys: readonly Pt[][]): { model: FloorPlanModelDTO; moved: Map<string, Pt> } {
  const moved = new Map<string, Pt>();
  let part = md as unknown as CPart & FloorPlanModelDTO;
  const groupOf = (f: Furn): string => f.group ?? f.id;
  const groups = new Map<string, Furn[]>();
  for (const f of md.furniture) {
    const g = groupOf(f);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(f);
  }
  const wallRings = (p: CPart): { id: string; ring: CPt[]; n: CPt }[] => p.walls.flatMap((w) => {
    if (w.kind === 'virtuell' || !(w.thickness > 0.01)) return [];
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy);
    if (!(L > 0)) return [];
    const e = w.thickness / 2, nx = -dy / L, ny = dx / L;
    return [{ id: w.id, n: [nx, ny] as CPt, ring: [[w.a[0] + nx * e, w.a[1] + ny * e], [w.b[0] + nx * e, w.b[1] + ny * e], [w.b[0] - nx * e, w.b[1] - ny * e], [w.a[0] - nx * e, w.a[1] - ny * e]] as CPt[] }];
  });
  const walls = wallRings(part);
  // Gruppen mit Fehlern der Prüfung (ein Lauf über das ganze Teilstück)
  const bad = new Set<string>();
  const groupById = new Map(md.furniture.map((f) => [f.id, groupOf(f)]));
  for (const f of checkClearances(part)) {
    if (f.severity !== 'error') continue;
    for (const id of [f.id, f.other]) { const g = id ? groupById.get(id) : undefined; if (g) bad.add(g); }
  }
  for (const [gid, items] of groups) {
    if (!bad.has(gid)) continue;
    const main = items.find((f) => f.id === gid) ?? items[0]!;
    const rings = items.map((f) => { const fr = furnitureFrame(part, f); return fr ? frameRect(fr) : null; });
    if (rings.some((r) => !r) || !main.refWallId) continue;
    // tiefste Wand, in die die Gruppe ragt
    let worst: { n: CPt; depth: number; c: CPt; wc: CPt } | null = null;
    for (const r of rings as CPt[][]) for (const w of walls) {
      const d = convexOverlap(r, w.ring);
      if (d > WALL_EPS && (!worst || d > worst.depth)) worst = { n: w.n, depth: d, c: centroid(r), wc: centroid(w.ring) };
    }
    const ids = new Set(items.map((f) => f.id));
    const before = errorCount(part, ids);
    if (!before) continue;
    const ref = part.walls.find((w) => w.id === main.refWallId);
    if (!ref) continue;
    const rdx = ref.b[0] - ref.a[0], rdy = ref.b[1] - ref.a[1], rL = Math.hypot(rdx, rdy) || 1;
    const along: CPt = [rdx / rL, rdy / rL];
    const c0 = centroid(rings[0]!);
    // Richtung von der Wand weg (zur Möbelmitte): die getroffene Wand, sonst die Bezugswand
    const n: CPt = worst ? worst.n : [-along[1], along[0]];
    const wc: CPt = worst ? worst.wc : [(ref.a[0] + ref.b[0]) / 2, (ref.a[1] + ref.b[1]) / 2];
    const side = Math.sign((c0[0] - wc[0]) * n[0] + (c0[1] - wc[1]) * n[1]) || 1;
    const away: CPt = [n[0] * side, n[1] * side];
    const roomOf = (p: CPt): number => { const b = modelToBuilding(md.frame, p); return roomPolys.findIndex((poly) => poly.length >= 3 && inRing(b, poly)); };
    const room0 = roomOf(c0);
    // ohne Wandtreffer (Türaufschlag, Bewegungsfläche) nur kleine Wege: eher längs der Wand als von ihr weg
    const maxPush = worst ? MAX_PUSH : 0.3, maxSlide = worst ? MAX_SLIDE : 0.8, step = worst ? STEP : 0.05;
    const tries: CPt[] = [];
    for (let a = 0; a <= maxPush + 1e-9; a += step) for (let s = 0; s <= maxSlide + 1e-9; s += step) for (const sg of s ? [1, -1] : [1]) {
      if (a === 0 && s === 0) continue;
      tries.push([away[0] * a + along[0] * s * sg, away[1] * a + along[1] * s * sg]);
    }
    tries.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
    let done: { part: CPart & FloorPlanModelDTO; s: CPt } | null = null;
    let evals = 0;
    for (const s of tries) {
      // schnell: keine Wand getroffen, Standort im selben Raum
      const movedRings = (rings as CPt[][]).map((r) => r.map((p) => [p[0] + s[0], p[1] + s[1]] as CPt));
      if (movedRings.some((r) => walls.some((w) => convexOverlap(r, w.ring) > WALL_EPS))) continue;
      if (room0 >= 0 && roomOf([c0[0] + s[0], c0[1] + s[1]]) !== room0) continue;
      if (++evals > MAX_EVALS) break;
      const next = { ...part, furniture: (part.furniture as Furn[]).map((f) => (ids.has(f.id) ? shifted(part, f, s) : f)) } as CPart & FloorPlanModelDTO;
      if (errorCount(next, ids) >= before) continue;
      done = { part: next, s };
      break;
    }
    if (!done) continue;
    part = done.part;
    const o = modelToBuilding(md.frame, [0, 0]), b = modelToBuilding(md.frame, done.s);
    moved.set(gid, { x: b.x - o.x, y: b.y - o.y });
  }
  return { model: part, moved };
}

/** alle Teilstücke einer Variante; die Zeichnung der verschobenen Möbel (Verweis e) rückt mit */
export function settleVariantFurniture(v: FloorPlanVariantDTO): FloorPlanVariantDTO {
  if (!v.model?.length) return v;
  const roomPolys = (v.units ?? []).flatMap((u) => u.rooms.map((r) => r.polygon)).filter((p) => p.length >= 3);
  const moved = new Map<string, Pt>();
  const model = v.model.map((md) => {
    const r = settleFurniture(md, roomPolys);
    for (const [k, s] of r.moved) moved.set(k, s);
    return r.model;
  });
  if (!moved.size) return v;
  const rp = (n: number): number => Math.round(n * 1000) / 1000;
  const drawing = v.drawing.map((d) => {
    const s = d.s === 'furniture' && d.e ? moved.get(d.e) : undefined;
    return s ? { ...d, p: d.p.map((q) => ({ x: rp(q.x + s.x), y: rp(q.y + s.y) })) } : d;
  });
  return { ...v, model, drawing };
}
