// Roof shapes of own buildings ("Roof" select: Flat / Gable / Truncated gable / Pulpet, roof pitch 5–60°,
// cap height, "Flip slope", "Ridge across the building"). The roof is visualisation only (tooltip: no floor
// area, not in the statistics) – but it counts for the Abstandsflächen (engine `roofAddition`).
// Geometry: the cross-section profile is swept along the centreline with mitred corners (see `roofTriangles`).
import * as THREE from 'three';
import { ROOF_DEFAULT_ANGLE, roofBays, roofChain, roofEndInsets, roofProfile } from '@plotra/engine';
import type { Point2, Roof } from '../types';
import { offsetPolyline } from '../util/geo';

/** defaults: gable/truncated 42°, monopitch 10°, cap height 3 m */
export const ROOF_DEFAULTS = { gableAngle: 42, monopitchAngle: 10, capHeight: 3, minAngle: 5, maxAngle: 60, minCap: 0.5, maxCap: 10 };

export function defaultRoof(type: Roof['type']): Roof {
  switch (type) {
    case 'flat':
      return { type: 'flat' };
    case 'gable':
      return { type: 'gable', angle: ROOF_DEFAULTS.gableAngle, rotated: false };
    case 'truncatedGable':
      return { type: 'truncatedGable', angle: ROOF_DEFAULTS.gableAngle, capHeight: ROOF_DEFAULTS.capHeight, rotated: false };
    case 'monopitch':
      return { type: 'monopitch', angle: ROOF_DEFAULTS.monopitchAngle, flipped: false };
    default:
      return { type, angle: ROOF_DEFAULT_ANGLE[type] };
  }
}

/** Dachformen mit Richtung (Pult, versetztes Pult, Shed): „Neigung umkehren“ */
export const roofFlippable = (type: Roof['type']): boolean => type === 'monopitch' || type === 'splitMonopitch' || type === 'sawtooth';

/** Cross-section profile (u across the extrusion, z up), closed, counter-clockwise, base at z = 0 – engine roofProfile.ts. */
function profile(roof: Roof, span: number, bays?: number): [number, number][] | null {
  return roofProfile(roof, span, bays);
}

type P3 = [number, number, number];

/** One triangle, wound so that its normal points to the side of `hint` (outwards); degenerate ones are dropped. */
function tri(out: number[], a: P3, b: P3, c: P3, hint: P3) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * nx + ny * ny + nz * nz < 1e-12) return;
  const flip = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0;
  out.push(...a, ...(flip ? c : b), ...(flip ? b : c));
}

/**
 * End face of a swept roof. Gable (no insets): vertical strips under each edge of the top outline – works for any profile
 * (butterfly, sawtooth, parallel). Hip ends: ladder between the left and right side of the outline (symmetric profiles).
 */
function capFace(out: number[], pts: P3[], prof: readonly [number, number][], hipped: boolean, hint: P3) {
  const { idx } = roofChain(prof);
  const c = idx.map((i) => pts[i]);
  if (!hipped) {
    for (let k = 0; k + 1 < c.length; k++) {
      const a = c[k], b = c[k + 1];
      const fa: P3 = [a[0], a[1], 0], fb: P3 = [b[0], b[1], 0];
      tri(out, fa, fb, b, hint);
      tri(out, fa, b, a, hint);
    }
    return;
  }
  let lo = 0, hi = c.length - 1;
  while (hi - lo >= 2) {
    const up: P3 = [hint[0], hint[1], 1];
    if (hi - lo === 2) {
      tri(out, c[lo], c[hi], c[lo + 1], up);
      break;
    }
    tri(out, c[lo], c[hi], c[hi - 1], up);
    tri(out, c[lo], c[hi - 1], c[lo + 1], up);
    lo++;
    hi--;
  }
}

const isClosed = (pts: Point2[]) => pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;

/**
 * Roof over a strip (centreline, width) as triangles `[x, y, z, …]` in building-local coordinates, z above the eaves.
 *
 * Ridge along the strip (default, and always for monopitch): the cross-section profile is swept along the whole
 * centreline, each profile point running on the centreline offset by its distance – corners are mitred exactly like
 * the facades, so the eaves sit on the wall heads, the roof faces of two wings meet in a hip/valley line and there is
 * no gap or overshoot at oblique corners. Open ends are closed by gable walls where `capStart` / `capEnd` are set
 * (a ring has none).
 *
 * `rotated` (gable / truncated): the ridge runs across the building – per centreline segment a roof whose profile
 * spans the segment length; the eaves lie on the segment's (mitred) end lines, the long facades get the gable walls.
 */
export function roofTriangles(centerIn: Point2[], widthIn: number | readonly number[], roof: Roof | undefined, capStart = true, capEnd = true): number[] | null {
  // Tiefe je Schenkel: Tiefe je Segment der Mittellinie (fehlende Einträge erben den letzten Wert)
  const wIn = (i: number): number => (typeof widthIn === 'number' ? widthIn : widthIn.length ? widthIn[Math.min(i, widthIn.length - 1)] : 0);
  if (!roof || roof.type === 'flat') return null;
  // drop zero-length segments; a ring keeps its repeated first point
  const center: Point2[] = [];
  const ws: number[] = [];
  centerIn.forEach((p, j) => {
    const q = center[center.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-6) {
      if (q) ws.push(wIn(j - 1));
      center.push(p);
    }
  });
  if (center.length < 2 || ws.some((w) => !(w > 0))) return null;
  const closed = isClosed(center);
  if (closed) center[center.length - 1] = { ...center[0] };
  const m = center.length - 1;
  const uniform = ws.every((w) => Math.abs(w - ws[0]) < 1e-9);
  const width = ws[0];
  const dirs = Array.from({ length: m }, (_, i) => {
    const l = Math.hypot(center[i + 1].x - center[i].x, center[i + 1].y - center[i].y);
    return { x: (center[i + 1].x - center[i].x) / l, y: (center[i + 1].y - center[i].y) / l, len: l };
  });
  const out: number[] = [];
  const rotated = (roof.type === 'gable' || roof.type === 'truncatedGable') && roof.rotated;

  if (rotated) {
    const left = offsetPolyline(center, uniform ? width / 2 : ws.map((w) => w / 2));
    const right = offsetPolyline(center, uniform ? -width / 2 : ws.map((w) => -w / 2));
    const mix = (a: Point2, b: Point2, t: number, z: number): P3 => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, z];
    for (let i = 0; i < m; i++) {
      const d = dirs[i];
      const prof = profile(roof, d.len);
      if (!prof) continue;
      // top outline from one eave to the other (u ascending)
      const chain = [prof[0], ...prof.slice(2).reverse(), prof[1]];
      const l = chain.map(([u, z]) => mix(left[i], left[i + 1], u / d.len + 0.5, z));
      const r = chain.map(([u, z]) => mix(right[i], right[i + 1], u / d.len + 0.5, z));
      for (let k = 0; k + 1 < chain.length; k++) {
        const dz = chain[k + 1][1] - chain[k][1];
        const du = chain[k + 1][0] - chain[k][0];
        const hint: P3 = [-d.x * dz, -d.y * dz, du];
        tri(out, l[k], r[k], r[k + 1], hint);
        tri(out, l[k], r[k + 1], l[k + 1], hint);
      }
      capFace(out, prof.map((_, k) => l[roofChain(prof).idx.indexOf(k)]), prof, false, [-d.y, d.x, 0]);
      capFace(out, prof.map((_, k) => r[roofChain(prof).idx.indexOf(k)]), prof, false, [d.y, -d.x, 0]);
    }
    return out.length ? out : null;
  }

  // Querschnitt je Segment mit dessen Tiefe (gleiche Dachneigung: der tiefere Schenkel hat den höheren First); jeder Profilpunkt
  // läuft auf der Versatzlinie mit seinem Abstand u je Segment, an Knicken auf dem Schnitt der beiden Versatzlinien
  // Shed/Parallel: gleiche Felderzahl auf allen Schenkeln (aus dem ersten), sonst passen die Querschnitte nicht aufeinander
  const bays = roofBays(roof, ws[0]);
  const raw = ws.map((w) => profile(roof, w, bays));
  // Krüppelwalm: wo die Kappe den First nicht erreicht, ist der Querschnitt ein Dreieck – auf vier Punkte ergänzen (doppelter First)
  const nMax = Math.max(...raw.map((p) => p?.length ?? 0));
  const profs = raw.map((p) => (p && p.length === 3 && nMax === 4 ? [p[0], p[1], p[2], p[2]] : p));
  const prof = profs[0];
  if (!prof || profs.some((p) => !p || p.length !== prof.length)) return null;
  const lines = prof.map(([u], k) => offsetPolyline(center, uniform ? u : profs.map((p) => p![k][0])));
  // Walm an freien Enden: Profilpunkte längs nach innen ziehen (Walm-, Zelt-, Krüppelwalm-, Fußwalm-, Mansardwalmdach)
  const hipStart = !closed && capStart ? roofEndInsets(roof, profs[0]!) : null;
  const hipEnd = !closed && capEnd ? roofEndInsets(roof, profs[m - 1]!) : null;
  const reach = (seg: number, both: boolean) => dirs[seg].len * (m === 1 && both ? 0.5 : 0.95);
  if (hipStart) {
    const lim = reach(0, !!hipEnd);
    lines.forEach((ln, k) => {
      const d = Math.min(hipStart[k], lim);
      if (d > 0) ln[0] = { x: ln[0].x + dirs[0].x * d, y: ln[0].y + dirs[0].y * d };
    });
  }
  if (hipEnd) {
    const lim = reach(m - 1, !!hipStart);
    lines.forEach((ln, k) => {
      const d = Math.min(hipEnd[k], lim);
      if (d > 0) ln[m] = { x: ln[m].x - dirs[m - 1].x * d, y: ln[m].y - dirs[m - 1].y * d };
    });
  }
  for (let k = 0; k < prof.length; k++) {
    const k1 = (k + 1) % prof.length;
    for (let i = 0; i < m; i++) {
      const [u0, z0] = profs[i]![k];
      const [u1, z1] = profs[i]![k1];
      if (z0 === 0 && z1 === 0) continue; // underside, hidden by the volume
      const d = dirs[i];
      const hint: P3 = [-d.y * (z1 - z0), d.x * (z1 - z0), -(u1 - u0)];
      const A: P3 = [lines[k][i].x, lines[k][i].y, z0];
      const B: P3 = [lines[k][i + 1].x, lines[k][i + 1].y, z0];
      const C: P3 = [lines[k1][i + 1].x, lines[k1][i + 1].y, z1];
      const D: P3 = [lines[k1][i].x, lines[k1][i].y, z1];
      tri(out, A, B, C, hint);
      tri(out, A, C, D, hint);
    }
  }
  const cap = (i: number, seg: number): P3[] => profs[seg]!.map(([, z], k) => [lines[k][i].x, lines[k][i].y, z]);
  // Knick zwischen verschieden tiefen Schenkeln: der Höhensprung der Firste wird mit Giebelflächen beider Querschnitte geschlossen
  for (let i = closed ? 0 : 1; i < m; i++) {
    const before = (i - 1 + m) % m;
    if (Math.abs(ws[before] - ws[i]) < 1e-9) continue;
    capFace(out, cap(i, before), profs[before]!, false, [dirs[before].x, dirs[before].y, 0]);
    capFace(out, cap(i, i), profs[i]!, false, [-dirs[i].x, -dirs[i].y, 0]);
  }
  if (!closed) {
    if (capStart) capFace(out, cap(0, 0), profs[0]!, !!hipStart, [-dirs[0].x, -dirs[0].y, 0]);
    if (capEnd) capFace(out, cap(m, m - 1), profs[m - 1]!, !!hipEnd, [dirs[m - 1].x, dirs[m - 1].y, 0]);
  }
  return out.length ? out : null;
}

/** Dachform ohne Dachgeschoss-Angaben (attic.ts): ein genutztes Dachgeschoss ändert die Form nicht, das Dach läuft durch */
export const roofShapeKey = (r: Roof | undefined): string => JSON.stringify(r ? { ...r, attic: undefined, atticWin: undefined } : null);

/**
 * Which ends of the sections' roofs need a gable wall: none where the neighbouring section continues the same roof at
 * the same eaves height in a straight line (the roof runs through), one everywhere else – free building ends, a change
 * of storeys or of the roof shape.
 */
export function roofCaps(blocks: { centerline: Point2[]; roof?: Roof; top: number }[]): { start: boolean; end: boolean }[] {
  const n = blocks.length;
  const all = blocks.flatMap((b) => b.centerline);
  const ring = isClosed(all);
  const runsOn = (a: (typeof blocks)[number], b: (typeof blocks)[number]) => {
    const pa = a.centerline;
    const pb = b.centerline;
    if (pa.length < 2 || pb.length < 2 || Math.abs(a.top - b.top) > 1e-3) return false;
    if (roofShapeKey(a.roof) !== roofShapeKey(b.roof)) return false;
    const e = pa[pa.length - 1];
    const e0 = pa[pa.length - 2];
    if (Math.hypot(e.x - pb[0].x, e.y - pb[0].y) > 0.05) return false;
    const d1 = { x: e.x - e0.x, y: e.y - e0.y };
    const d2 = { x: pb[1].x - pb[0].x, y: pb[1].y - pb[0].y };
    return (d1.x * d2.x + d1.y * d2.y) / ((Math.hypot(d1.x, d1.y) || 1) * (Math.hypot(d2.x, d2.y) || 1)) > 0.999;
  };
  return blocks.map((b, i) => {
    const prev = i > 0 ? blocks[i - 1] : ring && n > 1 ? blocks[n - 1] : undefined;
    const next = i < n - 1 ? blocks[i + 1] : ring && n > 1 ? blocks[0] : undefined;
    return { start: !(prev && runsOn(prev, b)), end: !(next && runsOn(b, next)) };
  });
}

/** `roofTriangles` at eaves height `top` as three geometry (x, z, −y). */
export function roofGeometry(center: Point2[], width: number | readonly number[], top: number, roof: Roof | undefined, capStart = true, capEnd = true): THREE.BufferGeometry | null {
  const t = roofTriangles(center, width, roof, capStart, capEnd);
  if (!t) return null;
  const pos = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    pos[i] = t[i];
    pos[i + 1] = top + t[i + 2];
    pos[i + 2] = -t[i + 1];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  // uv like the building boxes, so roofs can be merged with them (mergeGeometries needs equal attributes)
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}
