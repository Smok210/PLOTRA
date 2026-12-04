// Ansicht „Schichten“ auf dem Gelände (Form C, Nutzer 04.12.2026): jede Ebene liegt auf dem überhöhten Relief. Hier die
// Rechnung ohne Svelte – Höhe aus dem Raster, Projektion einzelner Punkte, Verzerren fertiger SVG-Pfade, Hangschattierung,
// Schnittkante (Schürze) und Dreiecks-Abbildungen für Kartenbilder. Gezeichnet wird in LayersStack.svelte.
import type { Flat } from './siteMapTypes';
import type { ReliefGrid } from './siteMapTerrain';

export type Pt = [number, number];
/** Planpunkt in SVG-Planmetern (X Ost, Y = −Nord) → Bildpunkt */
export type Project = (X: number, Y: number) => Pt;

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Höhe (m) an einem Punkt in lokalen Metern (x Ost, y Nord), bilinear aus dem Raster, am Rand festgehalten */
export function heightSampler(g: ReliefGrid): (x: number, y: number) => number {
  const [ax, ay] = g.ex;
  const [bx, by] = g.ey;
  const det = ax * by - bx * ay || 1;
  return (x, y) => {
    const dx = x - g.o[0];
    const dy = y - g.o[1];
    const gi = Math.max(0, Math.min(g.w - 1.001, (dx * by - bx * dy) / det));
    const gj = Math.max(0, Math.min(g.h - 1.001, (ax * dy - dx * ay) / det));
    const i = Math.floor(gi);
    const j = Math.floor(gj);
    const u = gi - i;
    const v = gj - j;
    const z = g.z;
    const k = j * g.w + i;
    return (z[k] * (1 - u) + z[k + 1] * u) * (1 - v) + (z[k + g.w] * (1 - u) + z[k + g.w + 1] * u) * v;
  };
}

/** kleinste und größte Höhe in einem Ring (Raster im Rahmen des Rings, nur Punkte innerhalb) */
export function heightRange(h: (x: number, y: number) => number, ring: Flat, step = 25): { min: number; max: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    y0 = Math.min(y0, ring[i + 1]);
    y1 = Math.max(y1, ring[i + 1]);
  }
  let min = Infinity;
  let max = -Infinity;
  for (let y = y0; y <= y1; y += step)
    for (let x = x0; x <= x1; x += step) {
      if (!inRing(x, y, ring)) continue;
      const z = h(x, y);
      if (z < min) min = z;
      if (z > max) max = z;
    }
  // Ring ebenfalls (schmale Flächen ohne Rasterpunkt)
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const z = h(ring[i], ring[i + 1]);
    if (z < min) min = z;
    if (z > max) max = z;
  }
  return Number.isFinite(min) ? { min, max } : { min: 0, max: 0 };
}

export function inRing(x: number, y: number, r: Flat): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i + 1 < r.length; j = i, i += 2) {
    const xi = r[i];
    const yi = r[i + 1];
    const xj = r[j];
    const yj = r[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Fertigen SVG-Pfad in Planmetern (nur M/L/Z, wie flatPath) Punkt für Punkt abbilden; lange Strecken werden alle `maxSeg`
 * Meter unterteilt, damit sie dem Relief folgen.
 */
export function warpPath(d: string, P: Project, maxSeg = 20): string {
  if (!d) return '';
  let out = '';
  let px = 0;
  let py = 0;
  const re = /([MLZ])([^MLZ]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const c = m[1];
    if (c === 'Z') {
      out += 'Z';
      continue;
    }
    const n = m[2].trim().split(/[\s,]+/).map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) {
      const x = n[i];
      const y = n[i + 1];
      if (c === 'L' || i > 0) {
        const L = Math.hypot(x - px, y - py);
        const k = Math.min(64, Math.floor(L / maxSeg));
        for (let s = 1; s <= k; s++) {
          const t = s / (k + 1);
          const q = P(px + (x - px) * t, py + (y - py) * t);
          out += `L${r1(q[0])} ${r1(q[1])}`;
        }
        const q = P(x, y);
        out += `L${r1(q[0])} ${r1(q[1])}`;
      } else {
        const q = P(x, y);
        out += `M${r1(q[0])} ${r1(q[1])}`;
      }
      px = x;
      py = y;
    }
  }
  return out;
}

/** Ring (lokale Meter, Nord oben) gleichmäßig unterteilen: höchstens `maxSeg` Meter je Strecke */
export function densify(ring: Flat, maxSeg: number, closed = true): Flat {
  const out: number[] = [];
  const n = ring.length / 2;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const ax = ring[2 * i];
    const ay = ring[2 * i + 1];
    const bx = ring[2 * ((i + 1) % n)];
    const by = ring[2 * ((i + 1) % n) + 1];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / maxSeg));
    for (let s = 0; s < k; s++) out.push(ax + ((bx - ax) * s) / k, ay + ((by - ay) * s) / k);
  }
  if (!closed && n) out.push(ring[2 * n - 2], ring[2 * n - 1]);
  return out;
}

export function signedArea(r: Flat): number {
  let a = 0;
  for (let i = 0, j = r.length - 2; i + 1 < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
}

/**
 * Schnittkante (Schürze) unter dem Rand einer Ebene: zwischen Geländeoberkante (`top`) und einer ebenen Unterkante
 * (`bottom`) – nur die zum Betrachter (Südost) gewandten Strecken; die übrigen verdeckt die Ebene selbst.
 * `ring` in lokalen Metern (Nord oben), bereits unterteilt.
 */
export function skirtPath(ring: Flat, top: (x: number, y: number) => Pt, bottom: (x: number, y: number) => Pt): { fill: string; edge: string } {
  const ccw = signedArea(ring) > 0;
  const n = ring.length / 2;
  let d = '';
  /** Unterkante als Linienzug (aufeinanderfolgende Strecken ohne neues M) */
  let edge = '';
  let lastB = -1;
  for (let i = 0; i < n; i++) {
    const ax = ring[2 * i];
    const ay = ring[2 * i + 1];
    const bx = ring[2 * ((i + 1) % n)];
    const by = ring[2 * ((i + 1) % n) + 1];
    // Außennormale: bei Gegenuhrzeigersinn rechts der Laufrichtung
    let nx = by - ay;
    let ny = -(bx - ax);
    if (!ccw) {
      nx = -nx;
      ny = -ny;
    }
    // Blick von Südost: Ost (+x) und Süd (−y) zeigen nach vorn
    if (nx - ny <= 0) continue;
    const a = top(ax, ay);
    const b = top(bx, by);
    const c = bottom(bx, by);
    const e = bottom(ax, ay);
    d += `M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}L${r1(c[0])} ${r1(c[1])}L${r1(e[0])} ${r1(e[1])}Z`;
    edge += lastB === i ? `L${r1(c[0])} ${r1(c[1])}` : `M${r1(e[0])} ${r1(e[1])}L${r1(c[0])} ${r1(c[1])}`;
    lastB = (i + 1) % n;
  }
  return { fill: d, edge };
}

/**
 * Hangschattierung als Pfade je Stufe (Licht aus Westnordwest, schräg von oben – im Stapel von links oben): `dark[k]`
 * Schatten in Stufe k (0 = leicht), `light[k]` Lichtseiten. Zellen nur im Rahmen des Rings, beschnitten wird beim Zeichnen.
 * `z` liefert die überhöhte Höhe (m) in lokalen Metern.
 */
export function hillshade(
  ring: Flat,
  z: (x: number, y: number) => number,
  P3: (x: number, y: number, z: number) => Pt,
  cell: number
): { dark: string[]; light: string[] } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    y0 = Math.min(y0, ring[i + 1]);
    y1 = Math.max(y1, ring[i + 1]);
  }
  const L = [-0.75, 0.3, 0.9];
  const ll = Math.hypot(L[0], L[1], L[2]);
  const flat = L[2] / ll;
  const dark = ['', '', '', ''];
  const light = ['', ''];
  const nx = Math.ceil((x1 - x0) / cell);
  const ny = Math.ceil((y1 - y0) / cell);
  // Höhen an den Zellecken einmal rechnen
  const H = new Float32Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) H[j * (nx + 1) + i] = z(x0 + i * cell, y0 + j * cell);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const xa = x0 + i * cell;
      const ya = y0 + j * cell;
      const za = H[j * (nx + 1) + i];
      const zb = H[j * (nx + 1) + i + 1];
      const zc = H[(j + 1) * (nx + 1) + i + 1];
      const zd = H[(j + 1) * (nx + 1) + i];
      // nahe am Ring? (Zellmitte bis eine Zelle außerhalb reicht, der Beschnitt erledigt den Rest)
      if (!inRing(xa + cell / 2, ya + cell / 2, ring) && !inRing(xa, ya, ring) && !inRing(xa + cell, ya + cell, ring)) continue;
      const gx = (zb + zc - za - zd) / (2 * cell);
      const gy = (zd + zc - za - zb) / (2 * cell);
      const nl = Math.hypot(gx, gy, 1);
      const shade = (-gx * L[0] - gy * L[1] + L[2]) / (nl * ll);
      const diff = shade - flat;
      let k = -1;
      let tgt: string[] | null = null;
      if (diff < -0.02) {
        tgt = dark;
        k = diff < -0.3 ? 3 : diff < -0.16 ? 2 : diff < -0.07 ? 1 : 0;
      } else if (diff > 0.04) {
        tgt = light;
        k = diff > 0.12 ? 1 : 0;
      }
      if (!tgt) continue;
      const a = P3(xa, ya, za);
      const b = P3(xa + cell, ya, zb);
      const c = P3(xa + cell, ya + cell, zc);
      const e = P3(xa, ya + cell, zd);
      tgt[k] += `M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}L${r1(c[0])} ${r1(c[1])}L${r1(e[0])} ${r1(e[1])}Z`;
    }
  return { dark, light };
}

/** affine Abbildung (SVG-matrix a b c d e f), die drei Punkte p[i] auf q[i] legt */
export function affineFrom(p: [Pt, Pt, Pt], q: [Pt, Pt, Pt]): [number, number, number, number, number, number] | null {
  const [[x1, y1], [x2, y2], [x3, y3]] = p;
  const det = x1 * (y2 - y3) - x2 * (y1 - y3) + x3 * (y1 - y2);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (v1: number, v2: number, v3: number): [number, number, number] => [
    (v1 * (y2 - y3) - v2 * (y1 - y3) + v3 * (y1 - y2)) / det,
    (x1 * (v2 - v3) - x2 * (v1 - v3) + x3 * (v1 - v2)) / det,
    (x1 * (y2 * v3 - y3 * v2) - x2 * (y1 * v3 - y3 * v1) + x3 * (y1 * v2 - y2 * v1)) / det
  ];
  const [a, c, e] = solve(q[0][0], q[1][0], q[2][0]);
  const [b, d, f] = solve(q[0][1], q[1][1], q[2][1]);
  return [a, b, c, d, e, f];
}

/** Dreieck um `grow` Bildpunkte aufweiten (gegen Haarfugen zwischen Nachbarkacheln) */
export function growTri(t: [Pt, Pt, Pt], grow: number): [Pt, Pt, Pt] {
  const cx = (t[0][0] + t[1][0] + t[2][0]) / 3;
  const cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
  return t.map(([x, y]) => {
    const l = Math.hypot(x - cx, y - cy) || 1;
    return [x + ((x - cx) / l) * grow, y + ((y - cy) / l) * grow] as Pt;
  }) as [Pt, Pt, Pt];
}
