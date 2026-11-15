// Geschossplan aus der Wohnungsteilung der Engine (Redesign 2026-11-09, Schritt „Grundrisse“).
// 1. extractFloor: Wohnungen, Kerne und Umriss eines Geschosses als 2D-Polygone aus den meshDatas
//    (Unterseite der Prismen, Rand über Kantenzählung).
// 2. roomSchema: regelbasierte Raumzonierung je rechteckiger Wohnung (Stufe 1):
//    Aufenthaltsräume an der Fassade, Nasszone/Flur an der Kernseite, Raumprogramm nach Wohnungstyp,
//    Prüfung von Mindestbreiten und -flächen. Ohne Möblierung, ohne Fenster-Geometrie.
import type { BuildingObject } from '../types';

export type P = [number, number];
export type Ring = P[];

export type UnitFit = { ok: boolean; kind: 'dual' | 'head' | 'L' | 'Ll' | 'single' | 'corner' | 'Ecke' | 'gallery'; widthM: number; depthM: number; range: [number, number] | null };

export interface PlanUnit {
  key: string;
  blockIndex: number;
  unitIndex: number;
  type: string;
  nia: number;
  gfa: number;
  /** größte Randschleife (Beschriftung, Raumschema) */
  ring: Ring;
  /** alle Randschleifen der Wohnung (eine Wohnung kann aus mehreren Teilflächen bestehen) */
  rings: Ring[];
  /** Grundfläche exakt wie im 3D-Modell: die Dreiecke der Prismen-Unterseite */
  tris: P[][];
  /** Machbarkeit laut Engine (Ampel); null = keine Messung */
  fit: UnitFit | null;
}
export interface FloorPlan {
  floors: number;
  floor: number;
  units: PlanUnit[];
  cores: Ring[];
  /** Laubengang (Galerie) des Geschosses – Erschließungsfläche, keine Wohnung */
  galleries?: Ring[];
  outline: Ring[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const EPS = 0.02;
/** the subset of the engine's MeshData read here (web types keep these fields optional) */
interface MD {
  properties: { type: string; floorIndex: number; unitIndex: number; blockIndex: number; unitTypeName?: string | null; netInternalArea: number; grossFloorArea: number };
  mesh: { positions: number[]; indices: number[] };
}

/** bottom face triangles (all three vertices at the mesh's lowest z) projected to XY */
export function bottomTriangles(positions: number[], indices: number[]): P[][] {
  let zmin = Infinity;
  for (let i = 2; i < positions.length; i += 3) zmin = Math.min(zmin, positions[i]);
  const out: P[][] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    if (tri.every((k) => Math.abs(positions[k * 3 + 2] - zmin) < EPS)) out.push(tri.map((k) => [positions[k * 3], positions[k * 3 + 1]] as P));
  }
  return out;
}

/** T-junction tolerance (m): the engine rounds to mm – a vertex this close to an edge lies on it */
const T_EPS = 0.004;
const mmKey = (p: P) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;

/**
 * Outer boundary loops of a triangle set, collinear points removed.
 * Directed edges: every triangle is turned counter-clockwise, an edge inside the set occurs once in each direction
 * and cancels – the diagonal of a box face as well as the seam between two touching boxes. Edges are split at
 * T-junctions first (an L-shaped unit has corners on the edge of the neighbouring box; Nutzer 11.11.2026: eine
 * Wohnung = ein Umriss). Undirected counting split the diagonals of thin boxes (wall bridges of 0,1–0,2 m) at nearby
 * corners as well, a real boundary edge then counted three times and vanished – the outline fell apart or jumped
 * diagonally (Nutzer 11.11.2026 „zerschnittene Wohnungen“). Where two parts only touch at a corner, the walk takes
 * the sharpest left turn, so every loop stays simple.
 */
export function boundaryRings(tris: P[][]): Ring[] {
  const verts = new Map<string, P>();
  for (const t of tris) for (const p of t) if (!verts.has(mmKey(p))) verts.set(mmKey(p), p);
  const vlist = [...verts.values()];
  const split = (a: P, b: P): P[] => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return [a, b];
    const inner: { t: number; p: P }[] = [];
    for (const p of vlist) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
      if (t <= 1e-6 || t >= 1 - 1e-6) continue;
      const qx = a[0] + t * dx, qy = a[1] + t * dy;
      if (Math.hypot(p[0] - qx, p[1] - qy) < T_EPS) inner.push({ t, p });
    }
    inner.sort((x, y) => x.t - y.t);
    return [a, ...inner.map((x) => x.p), b];
  };
  // net count per undirected segment: +1 for a→b (a < b by key), −1 for b→a
  const net = new Map<string, { a: P; b: P; n: number }>();
  for (const t0 of tris) {
    const area2 = (t0[1][0] - t0[0][0]) * (t0[2][1] - t0[0][1]) - (t0[1][1] - t0[0][1]) * (t0[2][0] - t0[0][0]);
    if (Math.abs(area2) < 1e-9) continue;
    const t = area2 > 0 ? t0 : [t0[0], t0[2], t0[1]];
    for (let i = 0; i < 3; i++) {
      const pts = split(t[i], t[(i + 1) % 3]);
      for (let j = 0; j + 1 < pts.length; j++) {
        const ka = mmKey(pts[j]);
        const kb = mmKey(pts[j + 1]);
        if (ka === kb) continue;
        const fwd = ka < kb;
        const k = fwd ? `${ka}|${kb}` : `${kb}|${ka}`;
        const e = net.get(k) ?? net.set(k, { a: verts.get(fwd ? ka : kb)!, b: verts.get(fwd ? kb : ka)!, n: 0 }).get(k)!;
        e.n += fwd ? 1 : -1;
      }
    }
  }
  // directed boundary edges (interior on the left)
  const out = new Map<string, P[]>();
  let left = 0;
  for (const { a, b, n } of net.values()) {
    if (n === 0) continue;
    const [p, q] = n > 0 ? [a, b] : [b, a];
    (out.get(mmKey(p)) ?? out.set(mmKey(p), []).get(mmKey(p))!).push(q);
    left++;
  }
  const rings: Ring[] = [];
  const take = (from: P, to: P) => {
    const l = out.get(mmKey(from))!;
    l.splice(l.indexOf(to), 1);
    left--;
  };
  let guard = 0;
  while (left > 0 && guard++ < 100000) {
    const startK = [...out.keys()].find((k) => out.get(k)!.length > 0);
    if (!startK) break;
    const start = verts.get(startK)!;
    let prev = start;
    let cur = out.get(startK)![0]!;
    take(prev, cur);
    const ring: P[] = [start];
    let steps = 0;
    while (mmKey(cur) !== startK && steps++ < 100000) {
      ring.push(cur);
      const cands = out.get(mmKey(cur)) ?? [];
      if (!cands.length) break;
      // sharpest left turn relative to the incoming direction
      const din = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]);
      let best = cands[0]!;
      let bestTurn = -Infinity;
      for (const c of cands) {
        let turn = Math.atan2(c[1] - cur[1], c[0] - cur[0]) - din;
        while (turn <= -Math.PI) turn += 2 * Math.PI;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        if (turn > bestTurn) {
          bestTurn = turn;
          best = c;
        }
      }
      take(cur, best);
      prev = cur;
      cur = best;
    }
    if (ring.length >= 3) rings.push(simplify(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

function simplify(r: Ring): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length];
    const b = r[i];
    const c = r[(i + 1) % r.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (len > 1e-9 && Math.abs(cross) / len > 1e-3) out.push(b);
  }
  return out;
}

export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/**
 * Beschriftungspunkt einer Fläche: der Innenpunkt mit dem größten Abstand zum Rand (Rastersuche, dann verfeinert) –
 * bei L-Formen nicht der Schwerpunkt, der nahe an einer Wand oder außerhalb liegen kann (Nutzer 11.11.2026).
 */
export function labelPoint(r: Ring): P {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of r) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const edgeDist = (p: P) => {
    let d = Infinity;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
    return d;
  };
  let best: P = [(minX + maxX) / 2, (minY + maxY) / 2];
  let bd = -1;
  let step = Math.max(maxX - minX, maxY - minY) / 16;
  let cx = best[0], cy = best[1], span = Math.max(maxX - minX, maxY - minY) / 2;
  for (let round = 0; round < 3; round++) {
    for (let x = cx - span; x <= cx + span + 1e-9; x += step)
      for (let y = cy - span; y <= cy + span + 1e-9; y += step) {
        const p: P = [x, y];
        if (!pointInRing(p, r)) continue;
        const d = edgeDist(p);
        if (d > bd) {
          bd = d;
          best = p;
        }
      }
    cx = best[0];
    cy = best[1];
    span = step;
    step /= 4;
  }
  return best;
}

export function pointInRing(p: P, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** number of apartment floors of a detailed building (0 when it has no unit division) */
export function unitFloors(b: BuildingObject): number[] {
  if (b.detailing.type !== 'detailed') return [];
  const s = new Set<number>();
  for (const m of (b.detailing.meshDatas ?? []) as MD[]) if (m.properties.type === 'apartment' || m.properties.type === 'commercial') s.add(m.properties.floorIndex);
  return [...s].filter((f) => f >= 0).sort((a, b) => a - b);
}

export function extractFloor(b: BuildingObject, floor: number): FloorPlan | null {
  if (b.detailing.type !== 'detailed' || !b.detailing.meshDatas?.length) return null;
  const md = (b.detailing.meshDatas as MD[]).filter((m) => m.mesh?.positions?.length);
  const units: PlanUnit[] = [];
  const cores: Ring[] = [];
  const galleries: Ring[] = [];
  const outline: Ring[] = [];
  const blockTris: P[][] = [];
  for (const m of md) {
    const p = m.properties;
    if ((p.type === 'apartment' || p.type === 'commercial') && p.floorIndex === floor) {
      const tris = bottomTriangles(m.mesh.positions, m.mesh.indices);
      const rings = boundaryRings(tris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)));
      const ring = rings[0];
      if (ring) units.push({ key: `${p.blockIndex}:${p.unitIndex}`, blockIndex: p.blockIndex, unitIndex: p.unitIndex, type: p.unitTypeName ?? (p.type === 'commercial' ? 'Commercial' : 'Generic'), nia: p.netInternalArea, gfa: p.grossFloorArea, ring, rings, tris, fit: p.type === 'apartment' && !b.detailing.blocks?.[p.blockIndex]?.floorplanKey ? (b.detailing.blocks?.[p.blockIndex]?.teilung?.fields?.[p.unitIndex]?.fit ?? null) : null });
    } else if (p.type === 'gallery' && p.floorIndex === floor) {
      galleries.push(...boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)));
    } else if (p.type === 'staircase') {
      cores.push(...boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)));
    } else if (p.type === 'block-volume') {
      blockTris.push(...bottomTriangles(m.mesh.positions, m.mesh.indices));
    }
  }
  // one outline for all sections: shared end faces (Haustrennwand) are inner edges and drop out (Nutzer 11.11.2026)
  outline.push(...boundaryRings(blockTris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x))));
  if (!units.length && !outline.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of [...outline, ...units.map((u) => u.ring), ...cores])
    for (const [x, y] of r) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  return { floors: unitFloors(b).length, floor, units, cores, ...(galleries.length ? { galleries } : {}), outline, bounds: { minX, minY, maxX, maxY } };
}

// ---------------- room schema (stage 1) ----------------

export type RoomKind = 'living' | 'bed' | 'bath' | 'wc' | 'hall' | 'storage';
export interface Room {
  kind: RoomKind;
  label: string;
  ring: Ring;
  area: number;
  width: number;
  daylight: boolean;
  ok: boolean;
}
/** what fails, formatted (and translated) by the UI */
export type Issue = { kind: 'width' | 'area' | 'facade'; room?: string; value?: number };
export interface UnitSchema {
  rooms: Room[];
  issues: Issue[];
  through: boolean;
}

/** room programme per unit type: bedrooms (target m²) besides living/kitchen, extra WC from 3 bedrooms */
const PROGRAM: Record<string, { beds: number[]; wc: boolean }> = {
  Studio: { beds: [], wc: false },
  '1-bed': { beds: [13], wc: false },
  '2-bed': { beds: [13, 10.5], wc: false },
  '3-bed': { beds: [13, 10.5, 10.5], wc: true },
  '4-bed': { beds: [13, 10.5, 10.5, 10], wc: true }
};
export const MIN = { bedWidth: 2.6, livingWidth: 3.2, bed: 10, master: 12, bath: 4 };

type Side = 'facade' | 'core' | 'unit';

function classify(edgeMid: P, normal: P, units: PlanUnit[], self: PlanUnit, cores: Ring[]): Side {
  const probe: P = [edgeMid[0] + normal[0] * 0.8, edgeMid[1] + normal[1] * 0.8];
  if (cores.some((c) => pointInRing(probe, c))) return 'core';
  if (units.some((u) => u !== self && pointInRing(probe, u.ring))) return 'unit';
  return 'facade';
}

/** rectangle → frame along the longest facade edge; null for non-rectangular units (corner/L units) */
export function roomSchema(unit: PlanUnit, plan: FloorPlan): UnitSchema | null {
  const r = unit.ring;
  if (r.length !== 4) return null;
  const ccw = ringArea(r) > 0;
  const edges = r.map((a, i) => {
    const b = r[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d: P = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n: P = ccw ? [d[1], -d[0]] : [-d[1], d[0]]; // outward
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { a, b, len, d, n, side: classify(mid, n, plan.units, unit, plan.cores) };
  });
  // right angles only
  for (let i = 0; i < 4; i++) if (Math.abs(edges[i].d[0] * edges[(i + 1) % 4].d[0] + edges[i].d[1] * edges[(i + 1) % 4].d[1]) > 0.05) return null;

  const facades = edges.map((e, i) => ({ e, i })).filter((x) => x.e.side === 'facade');
  const front = (facades.length ? facades : edges.map((e, i) => ({ e, i }))).sort((x, y) => y.e.len - x.e.len)[0];
  const F = front.e;
  const back = edges[(front.i + 2) % 4];
  const W = F.len;
  const D = edges[(front.i + 1) % 4].len;
  // frame: origin at F.a, u along F, v inward (−outward normal)
  const o = F.a;
  const u = F.d;
  const v: P = [-F.n[0], -F.n[1]];
  const at = (s: number, t: number): P => [o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t];
  const rect = (s0: number, s1: number, t0: number, t1: number): Ring => [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)];

  const prog = PROGRAM[unit.type] ?? (unit.type === 'Commercial' ? null : PROGRAM['2-bed']);
  if (!prog) return null;
  const through = back.side === 'facade';
  const band = Math.min(2.6, Math.max(1.8, D * 0.3));
  const rooms: Room[] = [];
  const issues: Issue[] = [];
  const add = (kind: RoomKind, label: string, ring: Ring, width: number, daylight: boolean) => {
    const area = Math.abs(ringArea(ring));
    const min = kind === 'bed' ? (label === 'Bedroom' ? MIN.master : MIN.bed) : kind === 'bath' ? MIN.bath : 0;
    const minW = kind === 'bed' ? MIN.bedWidth : kind === 'living' ? MIN.livingWidth : 0;
    const ok = area + 0.05 >= min && width + 0.02 >= minW && (kind !== 'living' && kind !== 'bed' ? true : daylight);
    rooms.push({ kind, label, ring, area, width, daylight, ok });
  };

  // service band: entrance, bath (+ WC, storage); at the back, or in the middle of a through-unit
  const t0 = through ? (D - band) / 2 : D - band;
  const t1 = t0 + band;
  const bathW = Math.min(W * 0.45, prog.beds.length >= 2 ? 2.6 : 2.2);
  const wcW = prog.wc ? Math.min(1.3, W * 0.15) : 0;
  const storeW = W - bathW - wcW > 3.2 ? 1.1 : 0;
  let s = 0;
  add('bath', 'Bath', rect(s, s + bathW, t0, t1), Math.min(bathW, band), false);
  s += bathW;
  if (wcW) {
    add('wc', 'WC', rect(s, s + wcW, t0, t1), Math.min(wcW, band), false);
    s += wcW;
  }
  add('hall', 'Hall', rect(s, W - storeW, t0, t1), Math.min(W - storeW - s, band), false);
  if (storeW) add('storage', 'Storage', rect(W - storeW, W, t0, t1), storeW, false);

  // habitable rooms along the facade(s)
  const rows: [number, number][] = through ? [[0, t0], [t1, D]] : [[0, t0]];
  const beds = prog.beds;
  if (!beds.length) {
    add('living', 'Living/sleeping', rect(0, W, rows[0][0], rows[0][1]), W, true);
    if (through) add('living', 'Kitchen/dining', rect(0, W, rows[1][0], rows[1][1]), W, true);
  } else if (through) {
    // through-unit: living across the front row, bedrooms side by side in the back row
    add('living', 'Living/kitchen', rect(0, W, 0, t0), W, true);
    const depth = D - t1;
    const sum = beds.reduce((a, b) => a + b, 0);
    let x = 0;
    beds.forEach((a, i) => {
      const w = i === beds.length - 1 ? W - x : (W * a) / sum;
      add('bed', i === 0 ? 'Bedroom' : 'Child', rect(x, x + w, t1, D), Math.min(w, depth), true);
      x += w;
    });
  } else {
    // one-sided: living first, then bedrooms along the facade; widths from the target areas
    const depth = t0;
    const bedW = beds.map((a) => Math.max(MIN.bedWidth, a / Math.max(depth, 0.1)));
    const livingW = Math.max(MIN.livingWidth, W - bedW.reduce((a, b) => a + b, 0));
    const scale = W / (livingW + bedW.reduce((a, b) => a + b, 0));
    let x = 0;
    const lw = livingW * scale;
    add('living', 'Living/kitchen', rect(0, lw, 0, depth), Math.min(lw, depth), true);
    x = lw;
    bedW.forEach((bw, i) => {
      const w = i === bedW.length - 1 ? W - x : bw * scale;
      add('bed', i === 0 ? 'Bedroom' : 'Child', rect(x, x + w, 0, depth), Math.min(w, depth), true);
      x += w;
    });
  }
  for (const rm of rooms)
    if (!rm.ok) issues.push(rm.kind !== 'bath' && rm.width < (rm.kind === 'living' ? MIN.livingWidth : MIN.bedWidth) ? { kind: 'width', room: rm.label, value: rm.width } : { kind: 'area', room: rm.label, value: rm.area });
  if (!facades.length) issues.push({ kind: 'facade' });
  return { rooms, issues, through };
}
