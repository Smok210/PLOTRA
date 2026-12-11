// Installationsschacht wandert mit dem Bad (Nutzer 11.12.2026: „Schächte in diesem Schritt mit einem Hinweis trotzdem tauschen und die
// Änderung dann auf allen Geschossen durchführen, damit der Schacht mitverschoben wird“). Der Schacht ist eine Sperrfläche (keepOut,
// aus `shafts` der Variante); die Zeichnung des Generators wandert über `coreMoves` mit (planModelDraw.ts coreShift).

import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelPt, type FpVariant, type PtM } from './floorPlanDto.js';
import { rectsOverlap } from './planEdit.js';

type Pt = readonly [number, number];
const inRing = (p: Pt, ring: readonly Pt[]): boolean => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};
const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2));
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
};
/** Punkt in der Fläche oder auf ihrem Rand (eps) */
const inside = (p: Pt, ring: readonly Pt[], eps = 0.02): boolean => inRing(p, ring) || ring.some((a, i) => segDist(p, a, ring[(i + 1) % ring.length]!) <= eps);
const centroid = (q: readonly Pt[]): FpModelPt => [q.reduce((s, p) => s + p[0], 0) / q.length, q.reduce((s, p) => s + p[1], 0) / q.length];
const bbox = (q: readonly Pt[]): [number, number, number, number] => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/** Sperrfläche eines Schachts (nicht Treppe/Aufzug: höchstens 2,5 m²) am Punkt p bzw. null */
export function shaftAt(part: FpModel, p: Pt): FpModelPt[] | null {
  return (part.keepOut ?? []).find((q) => q.length >= 3 && inside(p, q, 0.05) && area(q) <= 2.5) ?? null;
}
const area = (q: readonly Pt[]): number => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]!; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;

/** Schächte in bzw. an einer Raumfläche (lichte Fläche `ring`, Abstand ≤ 0,3 m) */
export function shaftsOf(part: FpModel, ring: readonly Pt[]): FpModelPt[][] {
  return (part.keepOut ?? []).filter((q) => q.length >= 3 && area(q) <= 2.5 && (inRing(centroid(q), ring) || q.every((p) => ring.some((a, i) => segDist(p, a, ring[(i + 1) % ring.length]!) <= 0.3))));
}

/**
 * Neue Lage für den Schacht `shaft` in der Raumfläche `ring` (lichte Fläche, Modellrahmen): in einer Ecke, ganz im Raum, frei von
 * Türaufschlägen und Fenstern; die Ecke nächst der alten Lage (kurze Leitungen zu den Nachbarn). Ergebnis: Versatz oder null.
 */
export function shaftSpot(part: FpModel, shaft: readonly Pt[], ring: readonly Pt[], roomId: string): FpModelPt | null {
  const [x0, y0, x1, y1] = bbox(shaft);
  const w = x1 - x0, h = y1 - y0, c0 = centroid(shaft);
  const blocks: FpModelPt[][] = [];
  for (const dr of part.doors) {
    const wall = part.walls.find((x) => x.id === dr.wallId);
    if (!wall || !(dr.rooms.includes(roomId) || dr.swingInto === roomId)) continue;
    const hh = wall.thickness / 2, half = dr.width / 2 + 0.05;
    for (const s of [1, -1]) blocks.push([fpWallPoint(wall, dr.t - half, s * hh), fpWallPoint(wall, dr.t + half, s * hh), fpWallPoint(wall, dr.t + half, s * (hh + dr.width)), fpWallPoint(wall, dr.t - half, s * (hh + dr.width))]);
  }
  for (const wi of part.windows) {
    const wall = part.walls.find((x) => x.id === wi.wallId);
    if (!wall) continue;
    const hh = wall.thickness / 2;
    for (const s of [1, -1]) blocks.push([fpWallPoint(wall, wi.t - wi.width / 2, s * hh), fpWallPoint(wall, wi.t + wi.width / 2, s * hh), fpWallPoint(wall, wi.t + wi.width / 2, s * (hh + 0.4)), fpWallPoint(wall, wi.t - wi.width / 2, s * (hh + 0.4))]);
  }
  const others = (part.keepOut ?? []).filter((q) => q !== shaft && !(q.length === shaft.length && q.every((p, i) => p[0] === shaft[i]![0] && p[1] === shaft[i]![1])));
  let best: { d: FpModelPt; dist: number } | null = null;
  for (const v of ring) for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    // Rechteck mit einer Ecke im Raumeck, in den Raum hinein
    const ax = v[0], ay = v[1], bx = v[0] + sx * w, by = v[1] + sy * h;
    const rect: FpModelPt[] = [[Math.min(ax, bx), Math.min(ay, by)], [Math.max(ax, bx), Math.min(ay, by)], [Math.max(ax, bx), Math.max(ay, by)], [Math.min(ax, bx), Math.max(ay, by)]];
    if (!rect.every((p) => inside(p, ring)) || !inRing(centroid(rect), ring)) continue;
    if (blocks.some((b) => rectsOverlap(rect, b, 0.01)) || others.some((o) => rectsOverlap(rect, o, 0.01))) continue;
    const c = centroid(rect), dist = Math.hypot(c[0] - c0[0], c[1] - c0[1]);
    if (!best || dist < best.dist) best = { d: [r4(c[0] - c0[0]), r4(c[1] - c0[1])], dist };
  }
  return best && best.dist > 0.01 ? best.d : null;
}

/** Operation shaft.move auf ein Teilstück: Sperrfläche um d, Zeichnung über coreMoves; false ohne Schacht am Punkt */
export function moveShaft(part: FpModel, p: Pt, d: Pt): boolean {
  const q = shaftAt(part, p);
  if (!q) return false;
  const box = bbox(q);
  part.keepOut = (part.keepOut ?? []).map((x) => (x === q ? x.map((s) => [r4(s[0] + d[0]), r4(s[1] + d[1])] as FpModelPt) : x));
  // nur die Zeichnung im Umriss des Schachts (coreShift prüft den Schwerpunkt mit 0,3 m Rand: Rand hier abziehen)
  const m = 0.3 - 0.02;
  part.coreMoves = [...(part.coreMoves ?? []), { box: [box[0] + m, box[1] + m, box[2] - m, box[3] - m].map(r4) as [number, number, number, number], d: [r4(d[0]), r4(d[1])], shaft: true }];
  return true;
}

/**
 * `shafts` der Variante nach den Schritten shaft.move (coreMoves mit `shaft`, über die Ausgangsteile `base0` hinaus): EG und UG, die aus
 * dem bearbeiteten Regelgeschoss abgeleitet werden (groundFloorPlan.ts, basementPlan.ts), bekommen den Schacht an der neuen Stelle.
 */
export function shaftsAfter(shafts: readonly PtM[][], base0: readonly FpModel[], parts: readonly FpModel[]): PtM[][] {
  let out: PtM[][] | null = null;
  parts.forEach((md, i) => {
    for (const m of (md.coreMoves ?? []).slice(base0[i]?.coreMoves?.length ?? 0)) {
      if (!m.shaft) continue;
      const c = fpModelToBuilding(md.frame, [(m.box[0] + m.box[2]) / 2, (m.box[1] + m.box[3]) / 2]);
      const c1 = fpModelToBuilding(md.frame, [(m.box[0] + m.box[2]) / 2 + m.d[0], (m.box[1] + m.box[3]) / 2 + m.d[1]]);
      const dx = c1.x - c.x, dy = c1.y - c.y;
      const cur: PtM[][] = out ?? shafts.map((q) => q);
      const k = cur.findIndex((q) => q.length >= 3 && inside([c.x, c.y], q.map((p) => [p.x, p.y] as const), 0.05));
      if (k < 0) continue;
      cur[k] = cur[k]!.map((p) => ({ x: Math.round((p.x + dx) * 1000) / 1000, y: Math.round((p.y + dy) * 1000) / 1000 }));
      out = cur;
    }
  });
  return out ?? (shafts as PtM[][]);
}
