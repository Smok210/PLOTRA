/**
 * Grundrissmaße der Nutzervorgaben 16.11.2026, gemeinsam für den Generator (gen/unit/zones.ts: Zonen-Suche) und die
 * Prüfregeln (rules/checks/grundriss.ts: EV-DIELE-MAX, EV-AUFENTHALT-STREIFEN) – ein Modul ohne Abhängigkeit in
 * eine der beiden Schichten.
 */
import type { BoxSide, Rect } from '@/model';

/** Nutzervorgabe: Diele (mit offen angeschlossenem Flur) höchstens so groß (m² netto); auch Entwurfsflag dieleMax des Generators */
export const DIELE_MAX_M2 = 12;
/** Mindestbreite (Achsmaß, mm) jedes Teils eines Aufenthaltsraums: 1,25 m Achse ≈ 1,15–1,20 m lichte Breite */
export const STREIFEN_MIN_MM = 1250;
/** Streifenfläche (m²), ab der ein Raum als Befund gilt (Rasterrundung, Wandversätze darunter zählen nicht) */
export const STREIFEN_MIN_AREA_M2 = 0.25;
/** Aufenthaltsräume, für die EV-AUFENTHALT-STREIFEN gilt */
export const STREIFEN_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
const CELL = 125;

/**
 * Fläche (mm²) der Teile einer Rechteckvereinigung, die kein achsparalleles Quadrat der Kantenlänge t innerhalb der Vereinigung
 * erreicht – die „Schläuche“ schmaler als t. Raster 125 mm (das Maß der Raumteilung); eine einzelne Fläche gilt nicht als
 * Schlauch, wenn sie selbst schmaler ist (dafür gilt die Mindestbreite B2-MINWIDTH).
 */
export function thinPartArea(rs: readonly Rect[], t: number = STREIFEN_MIN_MM): number {
  if (rs.length < 2) return 0;
  const x0 = Math.min(...rs.map((r) => r.x0));
  const y0 = Math.min(...rs.map((r) => r.y0));
  const nx = Math.round((Math.max(...rs.map((r) => r.x1)) - x0) / CELL);
  const ny = Math.round((Math.max(...rs.map((r) => r.y1)) - y0) / CELL);
  if (nx <= 0 || ny <= 0 || nx * ny > 40000) return 0;
  const k = Math.max(1, Math.round(t / CELL));
  const inside = new Uint8Array(nx * ny);
  for (const r of rs) {
    const a = Math.round((r.x0 - x0) / CELL), b = Math.round((r.x1 - x0) / CELL);
    const c = Math.round((r.y0 - y0) / CELL), d = Math.round((r.y1 - y0) / CELL);
    for (let j = c; j < d; j++) for (let i = a; i < b; i++) inside[j * nx + i] = 1;
  }
  // Summentabelle der Innenzellen, Differenzfeld der von einem k×k-Quadrat erreichten Zellen
  const W = nx + 1;
  const sum = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sum[(j + 1) * W + i + 1] = inside[j * nx + i]! + sum[j * W + i + 1]! + sum[(j + 1) * W + i]! - sum[j * W + i]!;
  const diff = new Int32Array(W * (ny + 1));
  for (let j = 0; j + k <= ny; j++) for (let i = 0; i + k <= nx; i++) {
    const s = sum[(j + k) * W + i + k]! - sum[j * W + i + k]! - sum[(j + k) * W + i]! + sum[j * W + i]!;
    if (s !== k * k) continue;
    diff[j * W + i]! += 1;
    diff[j * W + i + k]! -= 1;
    diff[(j + k) * W + i]! -= 1;
    diff[(j + k) * W + i + k]! += 1;
  }
  let thin = 0;
  const acc = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = diff[j * W + i]! + (i ? acc[j * W + i - 1]! : 0) + (j ? acc[(j - 1) * W + i]! : 0) - (i && j ? acc[(j - 1) * W + i - 1]! : 0);
    acc[j * W + i] = v;
    if (inside[j * nx + i] && v <= 0) thin++;
  }
  return thin * CELL * CELL;
}


/**
 * Netto-Streifenmessung (Nutzervorgabe 17.11.2026 „keine schmalen, langen Raumfortsätze in irgendeinem Raum“, Dok. 53 E0 Regel
 * STREIFEN): dieselbe Messung wie host/dtoChecks.ts narrowStrips auf dem ausgelieferten Plan – die morphologische Öffnung des
 * NETTO-Raums (lichte Maße) mit einem Quadrat der Kantenlänge minW − STREIFEN_NET_TOL_MM –, hier exakt auf der Rechteckvereinigung
 * der Achsmaße, deren Rand um den Wandanteil (`inset`, halbe Wandstärke je Randstrecke) eingerückt ist. Der Generator misst damit
 * so wie die Prüfregel: ein Dielenarm von 1,25 m Achsmaß zwischen zwei Innenwänden hat 1,15 m lichte Breite und ist ein Streifen.
 */
/** Mindestbreite (netto, mm) eines Raumteils, reiner Verkehrsraum FLUR (dtoChecks corridorMinM) */
export const FLUR_STREIFEN_MIN_MM = 1200;
/** Toleranz der Netto-Messung (dtoChecks: halbe Breite − 5 mm, also 10 mm auf die Breite) */
export const STREIFEN_NET_TOL_MM = 10;
/** Nebenräume: nur Fortsätze eines breiteren Kerns zählen (dass der ganze Raum schmaler ist, regeln die Mindestbreiten) */
export const STREIFEN_SERVICE_TYPES: ReadonlySet<string> = new Set(['BAD', 'WC', 'ABSTELL', 'HWR']);
/**
 * Abstellraum/HWR ab dieser Nettofläche (m²) braucht die volle Streifenbreite (Koordinator 17.11.2026, Mickten B1 k3: Abstell 8 m²
 * als 1 × 8-m-Schlauch); darunter ist er eine Abstellnische, für die nur die Mindestbreite gilt
 */
export const ABSTELL_NISCHE_MAX_M2 = 3;
/** Wandanteil (mm) einer Randstrecke eines Raums: Seite des Raums, Lage der Kante, Intervall [lo, hi] entlang der Kante */
export type StripInset = (side: BoxSide, c: number, lo: number, hi: number) => number;

/** Randstrecken der Vereinigung (Teile einer Rechteckseite, die an kein anderes Rechteck des Raums grenzen) */
function boundaryBands(rs: readonly Rect[], inset: StripInset): Rect[] {
  const out: Rect[] = [];
  for (const r of rs) {
    for (const s of ['S', 'N', 'W', 'E'] as BoxSide[]) {
      const hor = s === 'S' || s === 'N';
      const lo0 = hor ? r.x0 : r.y0;
      const hi0 = hor ? r.x1 : r.y1;
      const c = s === 'S' ? r.y0 : s === 'N' ? r.y1 : s === 'W' ? r.x0 : r.x1;
      const cov: [number, number][] = [];
      for (const q of rs) {
        if (q === r) continue;
        const touch = s === 'S' ? q.y1 === c : s === 'N' ? q.y0 === c : s === 'W' ? q.x1 === c : q.x0 === c;
        if (!touch) continue;
        const a = Math.max(lo0, hor ? q.x0 : q.y0);
        const b = Math.min(hi0, hor ? q.x1 : q.y1);
        if (b > a) cov.push([a, b]);
      }
      cov.sort((p, q) => p[0] - q[0]);
      let at = lo0;
      const free: [number, number][] = [];
      for (const [a, b] of cov) {
        if (a > at) free.push([at, a]);
        at = Math.max(at, b);
      }
      if (at < hi0) free.push([at, hi0]);
      for (const [a, b] of free) {
        const ins = inset(s, c, a, b);
        if (ins <= 0) continue;
        if (s === 'S') out.push({ x0: a, x1: b, y0: c, y1: c + ins });
        else if (s === 'N') out.push({ x0: a, x1: b, y0: c - ins, y1: c });
        else if (s === 'W') out.push({ x0: c, x1: c + ins, y0: a, y1: b });
        else out.push({ x0: c - ins, x1: c, y0: a, y1: b });
      }
    }
  }
  return out;
}

const uniqSorted = (xs: number[], lo: number, hi: number): number[] => [...new Set(xs.filter((x) => x >= lo && x <= hi))].sort((a, b) => a - b);
/** letzter Index i mit xs[i] < v (−1, wenn keiner) */
function lastBelow(xs: readonly number[], v: number): number {
  let a = 0;
  let b = xs.length - 1;
  let r = -1;
  while (a <= b) {
    const m = (a + b) >> 1;
    if ((xs[m] as number) < v) { r = m; a = m + 1; } else b = m - 1;
  }
  return r;
}

/**
 * Netto-Streifen eines Raums aus Achsrechtecken: `thin` = Fläche (mm²) des Nettoraums, die kein Quadrat der Kantenlänge
 * minW − STREIFEN_NET_TOL_MM innerhalb des Nettoraums erreicht; `core` = die erreichte Fläche (0: der ganze Raum ist schmaler).
 * Exakt auf einem komprimierten Gitter (Kanten e, e ± t).
 */
export function netStripArea(rs: readonly Rect[], inset: StripInset, minW: number = STREIFEN_MIN_MM): { thin: number; core: number } {
  if (!rs.length) return { thin: 0, core: 0 };
  const t = minW - STREIFEN_NET_TOL_MM;
  const bands = boundaryBands(rs, inset);
  if (rs.length === 1) {
    // ein Rechteck: Nettorechteck schmaler oder nicht
    const r = rs[0] as Rect;
    let x0 = r.x0, x1 = r.x1, y0 = r.y0, y1 = r.y1;
    for (const b of bands) {
      if (b.x0 === r.x0 && b.x1 < r.x1 && b.y0 === r.y0 && b.y1 === r.y1) x0 = Math.max(x0, b.x1);
      else if (b.x1 === r.x1 && b.x0 > r.x0 && b.y0 === r.y0 && b.y1 === r.y1) x1 = Math.min(x1, b.x0);
      else if (b.y0 === r.y0 && b.y1 < r.y1 && b.x0 === r.x0 && b.x1 === r.x1) y0 = Math.max(y0, b.y1);
      else if (b.y1 === r.y1 && b.y0 > r.y0 && b.x0 === r.x0 && b.x1 === r.x1) y1 = Math.min(y1, b.y0);
    }
    const a = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    return Math.min(x1 - x0, y1 - y0) < t ? { thin: a, core: 0 } : { thin: 0, core: a };
  }
  const bx0 = Math.min(...rs.map((r) => r.x0)), bx1 = Math.max(...rs.map((r) => r.x1));
  const by0 = Math.min(...rs.map((r) => r.y0)), by1 = Math.max(...rs.map((r) => r.y1));
  const ex = [...rs.flatMap((r) => [r.x0, r.x1]), ...bands.flatMap((r) => [r.x0, r.x1])];
  const ey = [...rs.flatMap((r) => [r.y0, r.y1]), ...bands.flatMap((r) => [r.y0, r.y1])];
  const xs = uniqSorted(ex.flatMap((e) => [e - t, e, e + t]), bx0, bx1);
  const ys = uniqSorted(ey.flatMap((e) => [e - t, e, e + t]), by0, by1);
  const nx = xs.length - 1, ny = ys.length - 1;
  if (nx <= 0 || ny <= 0) return { thin: 0, core: 0 };
  const inside = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    for (let i = 0; i < nx; i++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const inR = rs.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1);
      if (inR && !bands.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1)) inside[j * nx + i] = 1;
    }
  }
  const W = nx + 1;
  // Summentabelle der Außenzellen
  const out = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[(j + 1) * W + i + 1] = (inside[j * nx + i] ? 0 : 1) + out[j * W + i + 1]! + out[(j + 1) * W + i]! - out[j * W + i]!;
  const rectSum = (S: Int32Array, i0: number, i1: number, j0: number, j1: number): number => S[(j1 + 1) * W + i1 + 1]! - S[j0 * W + i1 + 1]! - S[(j1 + 1) * W + i0]! + S[j0 * W + i0]!;
  // zulässige linke untere Ecken eines t-Quadrats (je Zelle konstant)
  const feas = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) {
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    const j1 = lastBelow(ys, cy + t);
    for (let i = 0; i < nx; i++) {
      let f = 0;
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      if (inside[j * nx + i] && cx + t <= bx1 && cy + t <= by1) {
        const i1 = lastBelow(xs, cx + t);
        if (i1 < nx && j1 < ny && rectSum(out, i, i1, j, j1) === 0) f = 1;
      }
      feas[(j + 1) * W + i + 1] = f + feas[j * W + i + 1]! + feas[(j + 1) * W + i]! - feas[j * W + i]!;
    }
  }
  let thin = 0;
  let core = 0;
  for (let j = 0; j < ny; j++) {
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    // Zellen, die (cx − t, cx) × (cy − t, cy) schneiden: von der ersten mit oberer Kante > cy − t bis zur eigenen
    const j0 = Math.max(0, lastBelow(ys, cy - t + 1e-6));
    for (let i = 0; i < nx; i++) {
      if (!inside[j * nx + i]) continue;
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const i0 = Math.max(0, lastBelow(xs, cx - t + 1e-6));
      const a = ((xs[i + 1] as number) - (xs[i] as number)) * ((ys[j + 1] as number) - (ys[j] as number));
      if (rectSum(feas, Math.max(0, i0), i, j0, j) > 0) core += a;
      else thin += a;
    }
  }
  return { thin, core };
}
