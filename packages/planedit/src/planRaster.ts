// Fassadenraster beim Verschieben von Fenstern (Nutzer 13.12.2026): ein übergeordnetes Raster (Feldmaß 2,50 / 3,125 / 3,75 m, je
// Fassadenseite wählbar) und ein untergeordnetes (31,25 bzw. 62,5 cm), das die Felder ohne Rest teilt. Fenstermitten rasten auf dem
// untergeordneten Raster ein; Feldgrenzen und Feldmitten liegen darauf. Das Raster liegt wie im Generator (windows.ts, fieldCentres)
// symmetrisch auf der Fassadenlinie: alle Außenwände des Abschnitts in derselben Flucht, bis zu ihren Außenkanten.
//
// Reine Funktionen; die Lage entsteht nur beim Erzeugen der Operation (window.move / window.add), gespeicherte Operationen bleiben
// unverändert nachrechenbar.

import type { FpModel, FpModelWindow } from './floorPlanDto.js';
import { clampWindowT, gridCenter, snapWindowT, windowPartner, windowRange, windowSlots } from './planOpening.js';

/** Raster einer Wand: übergeordnet (m, null = keins) und untergeordnet (m) */
export interface RasterSpec { major: number | null; minor: number }

/** Raster auf der Achse einer Wand (Lagen t ab ihrem Anfang a) */
export interface WallRaster {
  major: number | null;
  minor: number;
  /** Lage einer Feldgrenze (bzw. ohne übergeordnetes Raster einer Rasterlinie) */
  origin: number;
  /** Ausdehnung der Fassadenlinie auf dieser Achse (Außenkanten) */
  lo: number;
  hi: number;
}

const EPS = 1e-6;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const mod = (a: number, m: number): number => ((a % m) + m) % m;

/** Fassadenlinie und Raster einer Außenwand; null für unbekannte Wände */
export function wallRaster(part: FpModel, wallId: string, spec: RasterSpec): WallRaster | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !(spec.minor > 0.05)) return null;
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 0.1)) return null;
  const ex = dx / len, ey = dy / len;
  const t = (p: readonly [number, number] | readonly number[]): number => (p[0]! - w.a[0]) * ex + (p[1]! - w.a[1]) * ey;
  const off = (p: readonly [number, number] | readonly number[]): number => -(p[0]! - w.a[0]) * ey + (p[1]! - w.a[1]) * ex;
  // alle Wände derselben Art in derselben Flucht (parallel, Abstand der Achsen bis 5 cm)
  let lo = 0, hi = len;
  for (const o of part.walls) {
    if (o.kind !== w.kind) continue;
    const ox = o.b[0] - o.a[0], oy = o.b[1] - o.a[1];
    const ol = Math.hypot(ox, oy);
    if (!(ol > 0.1) || Math.abs(ox * ey - oy * ex) / ol > 0.02) continue;
    if (Math.abs(off(o.a)) > 0.05 || Math.abs(off(o.b)) > 0.05) continue;
    lo = Math.min(lo, t(o.a), t(o.b));
    hi = Math.max(hi, t(o.a), t(o.b));
  }
  // bis zu den Außenkanten (die Achsen enden an Ecken um die halbe Wandstärke innen)
  lo -= w.thickness / 2;
  hi += w.thickness / 2;
  let origin = lo;
  if (spec.major) {
    const n = Math.floor((hi - lo) / spec.major + 1e-6);
    origin = n >= 1 ? lo + (hi - lo - n * spec.major) / 2 : (lo + hi) / 2 - spec.major / 2;
  }
  // an den vorhandenen Fenstern ausrichten: Generator rundet Feldmitten auf 125 mm – liegen die Fenster bis 7 cm neben dem Raster,
  // gilt ihr häufigster Versatz (sonst stünde ein gezogenes Fenster eine Handbreit neben den übrigen)
  const shifts = new Map<number, number>();
  for (const f of part.windows) {
    if (f.wallId !== wallId) continue;
    let d = mod(f.t - origin, spec.minor);
    if (d > spec.minor / 2) d -= spec.minor;
    if (Math.abs(d) <= 0.07) { const k = Math.round(d * 1000) / 1000; shifts.set(k, (shifts.get(k) ?? 0) + 1); }
  }
  const best = [...shifts].sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]))[0];
  if (best) origin += best[0];
  return { major: spec.major, minor: spec.minor, origin: r3(origin), lo: r3(lo), hi: r3(hi) };
}

/** Linien des Rasters in [from, to]: untergeordnete, Feldgrenzen (`major`) und Feldmitten (`centre`) */
export function rasterLines(r: WallRaster, from: number, to: number): { t: number; kind: 'minor' | 'major' | 'centre' }[] {
  const out: { t: number; kind: 'minor' | 'major' | 'centre' }[] = [];
  const k0 = Math.ceil((from - r.origin) / r.minor - EPS), k1 = Math.floor((to - r.origin) / r.minor + EPS);
  if (k1 - k0 > 4000) return out;
  for (let k = k0; k <= k1; k++) {
    const t = r3(r.origin + k * r.minor);
    let kind: 'minor' | 'major' | 'centre' = 'minor';
    if (r.major) {
      const m = mod(t - r.origin, r.major);
      if (m < 0.002 || r.major - m < 0.002) kind = 'major';
      else if (Math.abs(m - r.major / 2) < 0.002) kind = 'centre';
    }
    out.push({ t, kind });
  }
  return out;
}

/** nächste Linie des untergeordneten Rasters */
export function snapToRaster(r: WallRaster, t: number): number {
  const o = mod(r.origin, r.minor);
  return r3(o + Math.round((t - o) / r.minor) * r.minor);
}

/**
 * Balkon bzw. Loggia verschieben (Nutzer 13.12.2026: „Raster eingeblendet … und die Kanten einrasten“): Mitte so, dass die näher am
 * Raster liegende Kante (t ± Breite/2) auf einer Rasterlinie liegt
 */
export function snapSpanRaster(r: WallRaster, t: number, width: number): number {
  const lo = t - width / 2, hi = t + width / 2;
  const d1 = snapToRaster(r, lo) - lo, d2 = snapToRaster(r, hi) - hi;
  return r3(t + (Math.abs(d1) <= Math.abs(d2) ? d1 : d2));
}

const ids = (part: FpModel, f: FpModelWindow): Set<string> => {
  const p = windowPartner(part, f);
  return new Set(p ? [f.id, p.id] : [f.id]);
};

/**
 * Mitte eines Fensters beim Ziehen auf dem Fassadenraster, möglichst nah an `t`: auf dem untergeordneten Raster, mit den Pfeilern der
 * Generatorregel (windowSlots), sonst mit denen des Editors; passt es auf dem Raster nirgends, wie bisher (snapWindowT). Feldmitten
 * ziehen bis zu einem halben Rasterschritt an.
 */
export function snapWindowRaster(part: FpModel, f: FpModelWindow, t: number, spec: RasterSpec, width = f.width): number | null {
  const r = wallRaster(part, f.wallId, spec);
  const range = windowRange(part, f);
  if (!r || !range) return snapWindowT(part, f, t, width);
  const ex = ids(part, f);
  const o = mod(r.origin, r.minor);
  // Pfeiler nach der Generatorregel bzw. die schmaleren des Editors: die Lage näher am Zeiger gewinnt, bei Gleichstand die strenge
  // (sonst hielte die strenge Regel ein Fenster in einem engen Raum an seiner Ausgangslage fest)
  let best: { c: number; slots: [number, number][] } | null = null;
  for (const relaxed of [false, true]) {
    const slots = windowSlots(part, f.wallId, ex, { within: range, relaxed });
    const c = gridCenter(slots, width, t, o, r.minor);
    if (c !== null && (!best || Math.abs(c - t) < Math.abs(best.c - t) - EPS)) best = { c, slots };
  }
  if (!best) return snapWindowT(part, f, t, width) ?? clampWindowT(part, f, t, width);
  let c = best.c;
  // Feldmitte in der Nähe bevorzugen
  if (r.major) {
    const fc = r3(r.origin + (Math.round((t - r.origin) / r.major - 0.5) + 0.5) * r.major);
    if (Math.abs(fc - t) <= r.minor / 2 + EPS && Math.abs(fc - c) > EPS && best.slots.some(([a, b]) => fc - width / 2 >= a - EPS && fc + width / 2 <= b + EPS)) c = fc;
  }
  return c;
}

/** Pfeiltaste auf dem Raster: nächste Rasterlage in Richtung `dir`; null, wenn es dort nicht weitergeht */
export function stepWindowRaster(part: FpModel, f: FpModelWindow, dir: 1 | -1, spec: RasterSpec): number | null {
  const r = wallRaster(part, f.wallId, spec);
  if (!r) return null;
  const k = dir > 0 ? Math.floor((f.t - r.origin) / r.minor + 1e-6) + 1 : Math.ceil((f.t - r.origin) / r.minor - 1e-6) - 1;
  for (let i = 0; i < 40; i++) {
    const want = r3(r.origin + (k + dir * i) * r.minor);
    const range = windowRange(part, f);
    if (!range || want < range[0] - 1 || want > range[1] + 1) return null;
    const c = gridCenter(windowSlots(part, f.wallId, ids(part, f), { within: range, relaxed: true }), f.width, want, mod(r.origin, r.minor), r.minor);
    if (c !== null && (c - f.t) * dir > 0.0005 && Math.abs(c - want) < EPS) return c;
  }
  return null;
}
