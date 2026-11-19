// Wandgraph (Dok. 57 E2): kleine Vektorrechnung im Modellrahmen (Meter). Ohne Svelte/DOM, ohne Abhängigkeiten.

export type Pt = [number, number];

export const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
export const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
export const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Pt, b: Pt): number => a[0] * b[1] - a[1] * b[0];
export const len = (a: Pt): number => Math.hypot(a[0], a[1]);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unit = (a: Pt): Pt => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l] : [1, 0]; };
/** linke Normale */
export const left = (d: Pt): Pt => [-d[1], d[0]];
export const r4 = (n: number): number => Math.round(n * 10000) / 10000;
export const rp = (p: Pt): Pt => [r4(p[0]), r4(p[1])];

/** Schnitt der Geraden p + s·u mit q + r·v; null bei (fast) parallelen Geraden */
export function lineX(p: Pt, u: Pt, q: Pt, v: Pt, eps = 1e-9): Pt | null {
  const det = cross(u, v);
  if (Math.abs(det) < eps) return null;
  const s = cross(sub(q, p), v) / det;
  return [p[0] + u[0] * s, p[1] + u[1] * s];
}

/** Lage von p auf der Strecke a–b: t (m ab a), Abstand quer (links positiv) */
export function onSeg(a: Pt, b: Pt, p: Pt): { t: number; off: number; len: number } {
  const d = sub(b, a), l = len(d);
  if (!(l > 0)) return { t: 0, off: dist(a, p), len: 0 };
  const e: Pt = [d[0] / l, d[1] / l];
  const q = sub(p, a);
  return { t: dot(q, e), off: cross(e, q), len: l };
}

/** Abstand Punkt–Strecke */
export function segDist(p: Pt, a: Pt, b: Pt): number {
  const d = sub(b, a), l2 = dot(d, d);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0;
  return dist(p, [a[0] + d[0] * t, a[1] + d[1] * t]);
}

/** echter Schnitt zweier Strecken im Inneren beider (nicht an den Enden, Toleranz `tol` m); null sonst */
export function segX(a: Pt, b: Pt, c: Pt, d: Pt, tol: number): Pt | null {
  const u = sub(b, a), v = sub(d, c);
  const det = cross(u, v);
  if (Math.abs(det) < 1e-12) return null;
  const s = cross(sub(c, a), v) / det, r = cross(sub(c, a), u) / det;
  const lu = len(u), lv = len(v);
  if (s * lu <= tol || (1 - s) * lu <= tol || r * lv <= tol || (1 - r) * lv <= tol) return null;
  return [a[0] + u[0] * s, a[1] + u[1] * s];
}

/** vorzeichenbehaftete Fläche (gegen den Uhrzeigersinn positiv) */
export function signedArea(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; s += p[0] * q[1] - q[0] * p[1]; }
  return s / 2;
}

export function pointInRing(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function ringDist(p: Pt, r: readonly Pt[]): number {
  let m = Infinity;
  for (let i = 0; i < r.length; i++) m = Math.min(m, segDist(p, r[i]!, r[(i + 1) % r.length]!));
  return m;
}

/** Punkt sicher im Inneren eines Rings (Mitte der längsten waagrechten Sehne auf mehreren Höhen) */
export function interiorPoint(r: readonly Pt[], holes: readonly (readonly Pt[])[] = []): Pt {
  const ys = r.map((p) => p[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best: Pt | null = null, bestW = -1;
  for (let k = 1; k < 16; k++) {
    const y = y0 + ((y1 - y0) * k) / 16;
    const xs: number[] = [];
    for (const ring of [r, ...holes]) for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    xs.sort((x, z) => x - z);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1]! - xs[i]! > bestW) { bestW = xs[i + 1]! - xs[i]!; best = [(xs[i]! + xs[i + 1]!) / 2, y]; }
  }
  if (best) return best;
  const n = r.length || 1;
  return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n];
}
