// Solar: Modulbelegung als echte Geometrie (Dok. 129 §6, 17.12.2026). Jede Dachfläche bekommt einzelne Module:
//   - Flachdach aufgeständert: Reihen parallel zur längsten Dachkante. Ost-West: Modulpaare dachförmig (hohe Kanten in der Mitte),
//     0,30 m Wartungsgang je Paar. Süd: Reihen mit Abstand gegen Eigenverschattung (Sonnenhöhe 17°, 21. Dezember mittags ≈ 15–17°).
//     Ausrichtung wählt die Gebäudeachse, deren Modulrichtung Ost/West bzw. Süd am nächsten kommt.
//   - Geneigt: hochkant in der Dachebene, 2 cm Fuge, 12 cm über der Eindeckung.
//   Randabstand zu jeder Dachkante, Kernüberfahrten (holes) mit Randabstand frei. Das Raster wird in 3 × 3 Lagen verschoben,
//   die Lage mit den meisten Modulen gilt.
import type { RoofFace, SolarRacking } from './solar';

export interface PvModule {
  id: string;
  /** englischer Quelltext für t() */
  label: string;
  /** Nennleistung (Wp) */
  wp: number;
  /** lange und kurze Seite (m) */
  long: number;
  short: number;
}

/** gängige Module 2026 (Datenblätter TOPCon/Rückseitenkontakt, 108 bzw. 132 Halbzellen) */
export const PV_MODULES: readonly PvModule[] = [
  { id: 'standard', label: 'Standard', wp: 450, long: 1.76, short: 1.13 },
  { id: 'efficient', label: 'High efficiency', wp: 485, long: 1.76, short: 1.13 },
  { id: 'large', label: 'Large format', wp: 610, long: 2.38, short: 1.13 }
];
export const moduleById = (id: string | undefined): PvModule => PV_MODULES.find((m) => m.id === id) ?? PV_MODULES[0]!;

/** Neigung aufgeständerter Module je System: Vorgabe und erlaubter Bereich (Grad) */
export const RACK_TILT: Record<SolarRacking, { def: number; min: number; max: number }> = {
  'east-west': { def: 10, min: 5, max: 15 },
  south: { def: 15, min: 10, max: 35 }
};
/** Sonnenhöhe für den Reihenabstand Süd (Grad) */
const ROW_SUN = 17;
/** Wartungsgang zwischen Ost-West-Paaren (m) */
const EW_GAP = 0.3;
/** Fuge zwischen Modulen (m) */
const JOINT = 0.02;
/** Höhe der Unterkante über dem Flachdach bzw. über der geneigten Eindeckung (m) */
const RACK_LIFT = 0.15;
const PITCH_LIFT = 0.12;

export interface PlacedModule {
  /** Mitte in Weltlage (x Ost, y Nord, z über Gelände) */
  x: number;
  y: number;
  z: number;
  /** Richtung der Modulbreite (Einheitsvektor, waagerecht) */
  a: [number, number, number];
  /** Richtung der Modulhöhe die Neigung hinauf (Einheitsvektor) */
  s: [number, number, number];
  /** Maß entlang a und s (m) */
  w: number;
  h: number;
  /** Ausrichtung (Grad von Nord im Uhrzeigersinn) */
  azimuth: number;
  /** Neigung (Grad) */
  tilt: number;
}

export interface LayoutOptions {
  module: PvModule;
  racking: SolarRacking;
  /** Neigung aufgeständerter Module auf dem Flachdach */
  tilt: number;
  margin: number;
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** Azimut (von Nord im Uhrzeigersinn) einer waagerechten Richtung */
const azOf = (dx: number, dy: number) => ((((Math.atan2(dx, dy) * 180) / Math.PI) % 360) + 360) % 360;
const azDev = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

function normalOf(tris: readonly number[]): V3 {
  let n: V3 = [0, 0, 0];
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const p: V3 = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
    let c = cross(sub([tris[i + 3]!, tris[i + 4]!, tris[i + 5]!], p), sub([tris[i + 6]!, tris[i + 7]!, tris[i + 8]!], p));
    if (c[2] < 0) c = [-c[0], -c[1], -c[2]];
    n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]];
  }
  return norm(n[2] === 0 && n[0] === 0 && n[1] === 0 ? [0, 0, 1] : n);
}

/** Randkanten der Dreiecke (Kanten, die nur ein Dreieck hat), in Weltlage */
export function boundaryEdges(tris: readonly number[]): [V3, V3][] {
  const key = (x: number, y: number, z: number) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
  const count = new Map<string, { a: V3; b: V3; n: number }>();
  for (let i = 0; i + 8 < tris.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      const a: V3 = [tris[i + k * 3]!, tris[i + k * 3 + 1]!, tris[i + k * 3 + 2]!];
      const b: V3 = [tris[i + j * 3]!, tris[i + j * 3 + 1]!, tris[i + j * 3 + 2]!];
      const ka = key(...a), kb = key(...b);
      const k2 = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = count.get(k2);
      if (e) e.n++;
      else count.set(k2, { a, b, n: 1 });
    }
  }
  return [...count.values()].filter((e) => e.n === 1).map((e) => [e.a, e.b]);
}

/** Achse des Modulrasters auf dem Flachdach: Richtung der Reihen (waagerecht) und Blickrichtung der Module */
export function rackFrame(f: Pick<RoofFace, 'tris'>, racking: SolarRacking): { row: [number, number]; facing: [number, number]; azimuth: number } {
  const edges = boundaryEdges(f.tris);
  let best: [number, number] = [1, 0];
  let len = 0;
  for (const [a, b] of edges) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > len) {
      len = l;
      best = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    }
  }
  // Kandidaten: Reihen längs oder quer zur längsten Kante; Blick jeweils senkrecht zur Reihe (beide Seiten)
  const cands: { row: [number, number]; facing: [number, number] }[] = [];
  for (const row of [best, [-best[1], best[0]] as [number, number]]) {
    cands.push({ row, facing: [row[1], -row[0]] }, { row, facing: [-row[1], row[0]] });
  }
  const want = racking === 'south' ? [180] : [90, 270];
  const score = (c: { facing: [number, number] }) => Math.min(...want.map((w) => azDev(azOf(c.facing[0], c.facing[1]), w)));
  const pick = cands.reduce((a, b) => (score(b) < score(a) - 1e-6 ? b : a));
  // Ost-West: die nach Osten weisende Seite nennt die Ausrichtung (0–180°)
  let az = azOf(pick.facing[0], pick.facing[1]);
  if (racking === 'east-west' && az >= 180) {
    az -= 180;
    pick.facing = [-pick.facing[0], -pick.facing[1]];
  }
  return { ...pick, azimuth: Math.round(az) };
}

interface Plane {
  o: V3;
  e1: V3;
  e2: V3;
  n: V3;
}

const to2 = (pl: Plane, p: V3): [number, number] => {
  const d = sub(p, pl.o);
  return [dot(d, pl.e1), dot(d, pl.e2)];
};

/** Abstand Punkt–Strecke (2D) */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function inTri(px: number, py: number, t: number[]): boolean {
  const [ax, ay, bx, by, cx, cy] = t as [number, number, number, number, number, number];
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const pos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(neg && pos);
}

function inPoly(px: number, py: number, poly: readonly number[]): boolean {
  let c = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[i * 2]!, ay = poly[i * 2 + 1]!, bx = poly[j * 2]!, by = poly[j * 2 + 1]!;
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}

/**
 * Module einer Dachfläche. Rechnet in der Ebene der Fläche (e1 waagerecht längs der Reihe, e2 senkrecht dazu in der Ebene) und gibt
 * die Module in Weltlage zurück.
 */
export function layoutFace(f: RoofFace, o: LayoutOptions): PlacedModule[] {
  if (f.kind === 'terrace' || f.tris.length < 9) return [];
  const m = o.module;
  const n = normalOf(f.tris);
  const flat = f.kind === 'flat';
  let pl: Plane;
  let facing: [number, number] = [0, -1];
  let rackAz = 180;
  if (flat) {
    const fr = rackFrame(f, o.racking);
    facing = fr.facing;
    rackAz = fr.azimuth;
    pl = { o: [f.tris[0]!, f.tris[1]!, f.tris[2]!], e1: [fr.row[0], fr.row[1], 0], e2: [fr.facing[0], fr.facing[1], 0], n: [0, 0, 1] };
  } else {
    const hl = Math.hypot(n[0], n[1]) || 1;
    const e1: V3 = [-n[1] / hl, n[0] / hl, 0];
    const e2 = norm(cross(n, e1));
    pl = { o: [f.tris[0]!, f.tris[1]!, f.tris[2]!], e1, e2: e2[2] < 0 ? [-e2[0], -e2[1], -e2[2]] : e2, n };
  }
  // Dreiecke und Randkanten in der Ebene
  const tri2: number[][] = [];
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (let i = 0; i + 8 < f.tris.length; i += 9) {
    const t: number[] = [];
    for (let k = 0; k < 3; k++) {
      const [u, v] = to2(pl, [f.tris[i + k * 3]!, f.tris[i + k * 3 + 1]!, f.tris[i + k * 3 + 2]!]);
      t.push(u, v);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    tri2.push(t);
  }
  const edges = boundaryEdges(f.tris).map(([a, b]) => [...to2(pl, a), ...to2(pl, b)] as [number, number, number, number]);
  const holes = (f.holes ?? []).map((h) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < h.length; i += 2) out.push(...to2(pl, [h[i]!, h[i + 1]!, f.z]));
    return out;
  });
  const margin = Math.max(0, o.margin);
  const inside = (u: number, v: number) => tri2.some((t) => inTri(u, v, t));
  const clearOfEdges = (u: number, v: number) => edges.every((e) => segDist(u, v, e[0], e[1], e[2], e[3]) >= margin - 1e-6);
  const clearOfHoles = (u0: number, v0: number, u1: number, v1: number) =>
    holes.every((h) => {
      const corners: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      if (corners.some(([u, v]) => inPoly(u, v, h))) return false;
      const k = h.length / 2;
      for (let i = 0; i < k; i++) {
        const hu = h[i * 2]!, hv = h[i * 2 + 1]!;
        if (hu > u0 - margin && hu < u1 + margin && hv > v0 - margin && hv < v1 + margin) return false;
        const j = (i + 1) % k;
        for (const [u, v] of corners) if (segDist(u, v, hu, hv, h[j * 2]!, h[j * 2 + 1]!) < margin - 1e-6) return false;
      }
      return true;
    });
  // kein Knick der Kontur darf in ein Modul ragen (konkave Ecken)
  const verts = edges.map((e) => [e[0], e[1]] as [number, number]);
  const fits = (u0: number, v0: number, u1: number, v1: number) => {
    const c: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [(u0 + u1) / 2, (v0 + v1) / 2]];
    if (!c.every(([u, v]) => inside(u, v) && clearOfEdges(u, v))) return false;
    if (verts.some(([u, v]) => u > u0 - margin + 1e-6 && u < u1 + margin - 1e-6 && v > v0 - margin + 1e-6 && v < v1 + margin - 1e-6)) return false;
    return holes.length ? clearOfHoles(u0, v0, u1, v1) : true;
  };

  const t = (o.tilt * Math.PI) / 180;
  // Zellen: Breite längs e1, Tiefe längs e2; je Zelle ein oder zwei Module
  type Cell = { du: number; dv: number; mods: { v0: number; v1: number; face: 1 | -1 }[] };
  let cell: Cell;
  if (!flat) {
    cell = { du: m.short + JOINT, dv: m.long + JOINT, mods: [{ v0: 0, v1: m.long, face: 1 }] };
  } else if (o.racking === 'south') {
    const d = m.short * Math.cos(t);
    const pitch = d + (m.short * Math.sin(t)) / Math.tan((ROW_SUN * Math.PI) / 180);
    cell = { du: m.long + JOINT, dv: Math.max(d + 0.1, pitch), mods: [{ v0: 0, v1: d, face: 1 }] };
  } else {
    const d = m.short * Math.cos(t);
    cell = { du: m.long + JOINT, dv: 2 * d + EW_GAP, mods: [{ v0: 0, v1: d, face: -1 }, { v0: d, v1: 2 * d, face: 1 }] };
  }
  const span = (cell.mods[cell.mods.length - 1]!.v1 - cell.mods[0]!.v0);
  const w = cell.du - JOINT;

  let best: { u: number; v0: number; v1: number; face: 1 | -1 }[] = [];
  for (let a = 0; a < 3; a++)
    for (let b = 0; b < 3; b++) {
      const offU = minU + (cell.du * a) / 3;
      const offV = minV + (cell.dv * b) / 3;
      const got: typeof best = [];
      for (let v = offV; v + span <= maxV + 1e-6; v += cell.dv) {
        for (let u = offU; u + w <= maxU + 1e-6; u += cell.du) {
          // Ost-West: das Paar gilt nur ganz (sonst kippt die Unterkonstruktion); Fallback ein Modul je Seite
          if (cell.mods.length === 2 && fits(u, v, u + w, v + span)) {
            for (const md of cell.mods) got.push({ u, v0: v + md.v0, v1: v + md.v1, face: md.face });
            continue;
          }
          for (const md of cell.mods) if (fits(u, v + md.v0, u + w, v + md.v1)) got.push({ u, v0: v + md.v0, v1: v + md.v1, face: md.face });
        }
      }
      if (got.length > best.length) best = got;
    }

  // zurück in die Welt
  const out: PlacedModule[] = [];
  for (const g of best) {
    const uc = g.u + w / 2;
    const vc = (g.v0 + g.v1) / 2;
    const base: V3 = [pl.o[0] + pl.e1[0] * uc + pl.e2[0] * vc, pl.o[1] + pl.e1[1] * uc + pl.e2[1] * vc, pl.o[2] + pl.e1[2] * uc + pl.e2[2] * vc];
    if (!flat) {
      out.push({
        x: base[0] + n[0] * PITCH_LIFT,
        y: base[1] + n[1] * PITCH_LIFT,
        z: base[2] + n[2] * PITCH_LIFT,
        a: pl.e1,
        s: pl.e2,
        w,
        h: m.long,
        azimuth: f.azimuth,
        tilt: f.tilt
      });
      continue;
    }
    // aufgeständert: Blickrichtung ±facing; die Neigung steigt von der Blickseite weg
    const fx = facing[0] * g.face, fy = facing[1] * g.face;
    const s: V3 = [-fx * Math.cos(t), -fy * Math.cos(t), Math.sin(t)];
    const az = g.face === 1 ? rackAz : (rackAz + 180) % 360;
    out.push({
      x: base[0],
      y: base[1],
      z: f.z + RACK_LIFT + (m.short * Math.sin(t)) / 2,
      a: pl.e1,
      s,
      w,
      h: m.short,
      azimuth: o.racking === 'south' ? rackAz : az,
      tilt: o.tilt
    });
  }
  return out;
}
