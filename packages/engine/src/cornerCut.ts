/**
 * Gekappte Spitze (Nutzer 17.12.2026): an einem spitzen Knick eines Liniengebäudes wird die Außenecke abgeschnitten – rechtwinklig zur
 * Winkelhalbierenden, die Schnittkante `len` m breit. Der Grundriss wird für die volle Spitze geplant und danach an der Schnittkante
 * beschnitten (Meshes als Quader, Linien); der Umriss (footprintOutline/lineOutline) trägt die Kappung.
 *
 * Lokale Koordinaten wie der Umriss. Erkennung aus einem gezeichneten Polygon: polygonLine.ts (kurze Kante zwischen zwei konvexen Ecken).
 */
import { add, dot, mul, norm, polygonArea, sub, type V } from './geometry.js';
import type { Building, DetailedDetailing, LineData, MeshData, PolylineFootprint } from './types.js';

export interface CornerCut {
  /** Index des Knickpunkts der Mittellinie (1 … n−2) */
  at: number;
  /** Breite der Schnittkante (m) */
  len: number;
}

/** Halbebene je Kappung: behalten wird dot(x − p, n) ≥ 0; `o` = Außenecke, `r` = Reichweite (nur Punkte näher als r an o) */
export interface CutPlane { p: V; n: V; o: V; r: number }

const widthAt = (fp: PolylineFootprint, i: number): number => (fp.widths?.[i] && fp.widths[i]! > 0 ? fp.widths[i]! : fp.width);

/** Halbebenen der Kappungen eines Liniengebäudes (Ausrichtung beliebig: Versatz der Fassaden aus alignment) */
export function cutPlanes(fp: PolylineFootprint, cuts: readonly CornerCut[] | undefined = fp.cuts): CutPlane[] {
  if (!cuts?.length) return [];
  const out: CutPlane[] = [];
  const al = fp.alignment ?? 'center';
  for (const c of cuts) {
    const i = c.at;
    if (i < 1 || i > fp.points.length - 2 || !(c.len > 0)) continue;
    const a = fp.points[i - 1]!, b = fp.points[i]!, cc = fp.points[i + 1]!;
    const d1 = norm(sub(b, a)), d2 = norm(sub(cc, b));
    const cross = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(cross) < 1e-6) continue;
    // Außenseite: rechts bei Linksdrehung (cross > 0)
    const w1 = widthAt(fp, i - 1), w2 = widthAt(fp, i);
    const side = cross > 0 ? -1 : 1; // Vorzeichen der Linksnormalen zur Außenseite
    const off = (w: number) => (al === 'center' ? w / 2 : al === 'left' ? (side > 0 ? 0 : w) : side > 0 ? w : 0);
    const n1 = { x: -d1.y * side, y: d1.x * side }, n2 = { x: -d2.y * side, y: d2.x * side };
    const p1 = add(b, mul(n1, off(w1))), p2 = add(b, mul(n2, off(w2)));
    // Außenecke o = Schnitt der Außenfassaden
    const den = d1.x * d2.y - d1.y * d2.x;
    const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den;
    const o = add(p1, mul(d1, t));
    // Winkelhalbierende nach innen
    const u = norm(sub(d2, d1));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    const half = (Math.PI - turn) / 2;
    if (half <= 1e-3) continue;
    const s = c.len / 2 / Math.tan(half);
    out.push({ p: add(o, mul(u, s)), n: u, o, r: s + c.len + Math.max(w1, w2) * 3 });
  }
  return out;
}

const inside = (q: V, c: CutPlane) => dot(sub(q, c.p), c.n) >= -1e-9;
const near = (q: V, c: CutPlane) => Math.hypot(q.x - c.o.x, q.y - c.o.y) <= c.r;

/** Polygon an einer Halbebene (Sutherland–Hodgman), nur in der Nähe der Ecke */
export function clipToCut(poly: readonly V[], c: CutPlane): V[] {
  if (!poly.some((q) => near(q, c) && !inside(q, c))) return [...poly];
  const f = (q: V) => dot(sub(q, c.p), c.n);
  const res: V[] = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
    const fa = f(a), fb = f(b);
    if (fa >= -1e-9) res.push(a);
    if ((fa >= -1e-9) !== (fb >= -1e-9)) res.push(add(a, mul(sub(b, a), fa / (fa - fb))));
  }
  return res;
}

/** Umriss mit Kappungen */
export function applyCuts(outline: V[], fp: PolylineFootprint): V[] {
  let P = outline;
  for (const c of cutPlanes(fp)) P = clipToCut(P, c);
  return P;
}

/** Viereck-Fächer (Leser erwarten Quader mit vier Ecken), wie floorplan.ts */
function fanQuads(q: readonly V[]): V[][] {
  if (q.length === 4) return [[...q]];
  // Fünfeck: zwei echte Vierecke (Teilpunkt auf der Kante gegenüber einer Ecke), das kleinere so groß wie möglich
  if (q.length === 5) {
    let best: V[][] | null = null, bestA = -1;
    for (let r = 0; r < 5; r++) {
      const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((k) => q[(k + r) % 5]!);
      const X = { x: (c!.x + d!.x) / 2, y: (c!.y + d!.y) / 2 };
      const q1 = [a!, b!, c!, X], q2 = [a!, X, d!, e!];
      const m = Math.min(Math.abs(polygonArea(q1)), Math.abs(polygonArea(q2)));
      if (m > bestA) { bestA = m; best = [q1, q2]; }
    }
    return best!;
  }
  const tri = (a: V, b: V, c: V): V[] => [a, b, { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }, c];
  if (q.length === 3) return [tri(q[0]!, q[1]!, q[2]!)];
  const out: V[][] = [];
  let k = 1;
  while (k + 2 < q.length) { out.push([q[0]!, q[k]!, q[k + 1]!, q[k + 2]!]); k += 2; }
  if (k + 1 < q.length) out.push(tri(q[0]!, q[k]!, q[k + 1]!));
  return out;
}

const AREA_KEYS = ['netInternalArea', 'grossInternalArea', 'footprintArea', 'gfa', 'nia', 'area'] as const;

/** Meshes (Quader zu 8 Ecken) an den Kappungen beschneiden; Flächenangaben im Verhältnis */
function clipMeshes(meshDatas: MeshData[], planes: readonly CutPlane[]): MeshData[] {
  const out: MeshData[] = [];
  for (const md of meshDatas) {
    const pos = md.mesh.positions;
    const pts: V[] = [];
    for (let k = 0; k + 2 < pos.length; k += 3) pts.push({ x: pos[k]!, y: pos[k + 1]! });
    const touched = planes.filter((c) => pts.some((q) => near(q, c) && !inside(q, c)));
    if (!touched.length) { out.push(md); continue; }
    if (planes.some((c) => pts.every((q) => near(q, c) && !inside(q, c)))) continue;
    if (pos.length % 24 !== 0) { out.push(md); continue; }
    const np: number[] = [], ni: number[] = [];
    let a0 = 0, a1 = 0;
    for (let k = 0; k < pos.length; k += 24) {
      const vs = Array.from({ length: 8 }, (_, j) => ({ x: pos[k + 3 * j]!, y: pos[k + 3 * j + 1]!, z: pos[k + 3 * j + 2]! }));
      const z0 = Math.min(...vs.map((v) => v.z)), z1 = Math.max(...vs.map((v) => v.z));
      const bot = vs.filter((v) => v.z < z0 + 1e-3).map((v) => ({ x: v.x, y: v.y }));
      if (bot.length !== 4) { const b0 = np.length / 3; np.push(...pos.slice(k, k + 24)); for (const ix of BOX_IDX) ni.push(b0 + ix); continue; }
      const cx = bot.reduce((s, v) => s + v.x, 0) / 4, cy = bot.reduce((s, v) => s + v.y, 0) / 4;
      bot.sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
      let poly: V[] = bot;
      for (const c of touched) { poly = clipToCut(poly, c); if (poly.length < 3) break; }
      // Leser erwarten Vierecke: ein Fünfeck mit winziger Ecke (Flurkeil an der Schnittkante) verliert diese Ecke (≤ 0,6 m²)
      while (poly.length > 4) {
        let kMin = -1, aMin = Infinity;
        for (let k = 0; k < poly.length; k++) {
          const pa = poly[(k - 1 + poly.length) % poly.length]!, pv = poly[k]!, pc = poly[(k + 1) % poly.length]!;
          const ar = Math.abs((pv.x - pa.x) * (pc.y - pa.y) - (pv.y - pa.y) * (pc.x - pa.x)) / 2;
          if (ar < aMin) { aMin = ar; kMin = k; }
        }
        if (aMin > 0.6) break;
        poly = poly.filter((_, k) => k !== kMin);
      }
      a0 += Math.abs(polygonArea(bot));
      if (poly.length < 3 || Math.abs(polygonArea(poly)) < 1e-3) continue;
      a1 += Math.abs(polygonArea(poly));
      for (const q of fanQuads(poly)) {
        const b0 = np.length / 3;
        for (const z of [z0, z1]) for (const p of q) np.push(Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000, Math.round(z * 1000) / 1000);
        for (const ix of BOX_IDX) ni.push(b0 + ix);
      }
    }
    if (!np.length) continue;
    const ratio = a0 > 1e-6 ? a1 / a0 : 1;
    const props = { ...md.properties } as Record<string, unknown>;
    for (const key of AREA_KEYS) if (typeof props[key] === 'number') props[key] = (props[key] as number) * ratio;
    if (np.length / 24 > pos.length / 24) props.cutTip = true;
    out.push({ properties: props as unknown as MeshData["properties"], mesh: { ...md.mesh, positions: np, indices: ni } });
  }
  return out;
}

const BOX_IDX = (() => {
  const r: number[] = [];
  const q4 = (a: number, b: number, c: number, d: number) => r.push(a, b, c, a, c, d);
  q4(3, 2, 1, 0); q4(4, 5, 6, 7); q4(0, 1, 5, 4); q4(1, 2, 6, 5); q4(2, 3, 7, 6); q4(3, 0, 4, 7);
  return r;
})();

/** Linien (x, y, z …) an den Kappungen beschneiden: geschlossene Ringe als Polygon (mit Schnittkante), offene Linien geteilt */
function clipLines(lineDatas: LineData[], planes: readonly CutPlane[]): LineData[] {
  return lineDatas.map((ld) => ({
    ...ld,
    polylines: ld.polylines.flatMap((pl) => {
      const P = Array.from({ length: Math.floor(pl.length / 3) }, (_, k) => ({ x: pl[3 * k]!, y: pl[3 * k + 1]!, z: pl[3 * k + 2]! }));
      if (!planes.some((c) => P.some((q) => near(q, c) && !inside(q, c)))) return [pl];
      const closed = P.length > 3 && Math.hypot(P[0]!.x - P[P.length - 1]!.x, P[0]!.y - P[P.length - 1]!.y) < 1e-6 && Math.abs(P[0]!.z - P[P.length - 1]!.z) < 1e-6;
      const flat = P.every((q) => Math.abs(q.z - P[0]!.z) < 1e-6);
      if (closed && flat) {
        let ring: V[] = P.slice(0, -1).map((q) => ({ x: q.x, y: q.y }));
        for (const c of planes) ring = clipToCut(ring, c);
        if (ring.length < 3) return [];
        const z = P[0]!.z;
        return [[...ring, ring[0]!].flatMap((q) => [Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000, z])];
      }
      // offene Linie: Stücke innerhalb aller Halbebenen
      const pieces: number[][] = [];
      let cur: number[] = [];
      const ok = (q: V) => planes.every((c) => !near(q, c) || inside(q, c));
      for (let k = 0; k < P.length; k++) {
        const q = P[k]!;
        if (k > 0) {
          const a = P[k - 1]!, ia = ok(a), ib = ok(q);
          if (ia !== ib) {
            // Schnittpunkt mit der verletzten Halbebene
            const c = planes.find((cp) => near(ia ? q : a, cp) && !inside(ia ? q : a, cp))!;
            const fa = dot(sub(a, c.p), c.n), fb = dot(sub(q, c.p), c.n);
            const t = fa / (fa - fb);
            const x = { x: a.x + (q.x - a.x) * t, y: a.y + (q.y - a.y) * t, z: a.z + (q.z - a.z) * t };
            cur.push(x.x, x.y, x.z);
            if (ia) { if (cur.length >= 6) pieces.push(cur); cur = []; }
          }
        }
        if (ok(q)) cur.push(q.x, q.y, q.z);
      }
      if (cur.length >= 6) pieces.push(cur);
      return pieces;
    }),
  })).filter((ld) => ld.polylines.length);
}

/** Gebäude mit Grundriss an seinen Kappungen beschneiden (Meshes, Linien); ohne Kappung unverändert */
export function clipBuildingToCuts(b: Building): Building {
  const fp = b.footprint;
  if (fp.type !== 'polyline' || !fp.cuts?.length || b.detailing.type !== 'detailed') return b;
  const planes = cutPlanes(fp);
  if (!planes.length) return b;
  const det = b.detailing as DetailedDetailing;
  return {
    ...b,
    detailing: {
      ...det,
      ...(det.meshDatas ? { meshDatas: clipMeshes(det.meshDatas, planes) } : {}),
      ...(det.lineDatas ? { lineDatas: clipLines(det.lineDatas, planes) } : {}),
    },
  };
}
