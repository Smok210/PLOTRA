/**
 * Sonnenstunden auf Fassaden (RFC 026, vereinfacht und prüfbar):
 * Messpunkte je Fassadenfeld (Breite ≈ 2,5 m, je Geschoss in Brüstungshöhe + 1 m), Sonnenstand im 15-min-Raster
 * des Tages, Verschattung durch Prismen (LoD2-Grundfläche × Höhe, eigene Baukörper). Eine Stunde zählt, wenn die
 * Sonne über dem Horizont steht, die Fassade beleuchtet (Normale · Sonne > 0) und kein Prisma den Strahl schneidet.
 * ANNAHME: Gebäude als Prismen (Dächer flach), Gelände eben. Rein, deterministisch.
 */
import type { XY } from '@/model';
import { sunPosition, sunVector } from './sun';

export interface Prism { ring: XY[]; z0: number; h: number }
export interface FacadeSample {
  /** Fassadenfeld: Mitte, Außennormale, Breite, Unterkante, Höhe */
  p: XY;
  n: XY;
  w: number;
  z0: number;
  h: number;
  hours: number;
}

/** Strahl (Ursprung o, Richtung d mit Horizontal-Länge 1) gegen Prisma: getroffen? */
function blocked(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, pr: Prism, maxT: number): boolean {
  const r = pr.ring;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XY, b = r[(i + 1) % r.length] as XY;
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
    const u = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
    if (t <= 0.05 || t > maxT || u < 0 || u > 1) continue;
    const z = o.z + d.z * t;
    if (z >= pr.z0 && z <= pr.z0 + pr.h) return true;
  }
  return false;
}

/** Fassadenfelder eines Baukörpers (CCW-Grundriss, Geschosse). */
export function facadeSamples(ring: readonly XY[], storeys: number, storeyH: number, cell = 2.5): FacadeSample[] {
  const out: FacadeSample[] = [];
  let area = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i]!, b = ring[(i + 1) % ring.length]!; area += a.x * b.y - b.x * a.y; }
  const sgn = area >= 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const n = { x: uy * sgn, y: -ux * sgn };
    const k = Math.max(1, Math.round(len / cell));
    const w = len / k;
    for (let j = 0; j < k; j++) for (let s = 0; s < storeys; s++) {
      const t = (j + 0.5) * w;
      out.push({ p: { x: a.x + ux * t + n.x * 0.05, y: a.y + uy * t + n.y * 0.05 }, n, w, z0: s * storeyH, h: storeyH, hours: 0 });
    }
  }
  return out;
}

/** Sonnenstunden für einen Tag (UTC-Mitternacht des Datums, Ortszeit spielt keine Rolle – ganzer Tag). */
export function sunHours(samples: FacadeSample[], occluders: readonly Prism[], dayUtcMs: number, lon: number, lat: number, convergenceDeg: number, stepMin = 15, rangeM = 200): FacadeSample[] {
  const dirs: { x: number; y: number; z: number }[] = [];
  for (let m = 0; m < 1440; m += stepMin) {
    const p = sunPosition(dayUtcMs + m * 60000, lon, lat);
    if (p.elevationDeg <= 1) continue;
    const v = sunVector(p, convergenceDeg);
    const hor = Math.hypot(v.x, v.y) || 1e-9;
    dirs.push({ x: v.x / hor, y: v.y / hor, z: v.z / hor });
  }
  const step = stepMin / 60;
  const bbs = occluders.map((o) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of o.ring) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    return { o, x0, y0, x1, y1 };
  });
  for (const s of samples) {
    const near = bbs.filter((b) => b.x1 > s.p.x - rangeM && b.x0 < s.p.x + rangeM && b.y1 > s.p.y - rangeM && b.y0 < s.p.y + rangeM);
    const o = { x: s.p.x, y: s.p.y, z: s.z0 + Math.min(1.0, s.h / 2) };
    let h = 0;
    for (const d of dirs) {
      if (d.x * s.n.x + d.y * s.n.y <= 0) continue;
      if (!near.some((b) => blocked(o, d, b.o, rangeM * 1.5))) h += step;
    }
    s.hours = Math.round(h * 4) / 4;
  }
  return samples;
}
