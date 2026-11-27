// Geländehydrologie aus dem Höhenmodell (Planimetric-Ideen, Gelände/Blau-Grün): Senkenfüllung, D8-Fließrichtung,
// Fließakkumulation, TWI (topografischer Feuchteindex) und HAND (Höhe über der nächsten Tiefenlinie, Näherung für die
// Überflutungsgefährdung). Reine Rechnung auf einem Raster ohne DOM – getestet mit künstlichen Geländen (Tal, Rücken, Senke).
//
// Verfahren:
//  - Senken füllen: Priority-Flood mit ε (Barnes et al. 2014), Flächen erhalten dadurch ein kleines Gefälle zum Rand.
//  - D8: jede Zelle entwässert zur Nachbarzelle mit dem steilsten Gefälle (Randzellen ohne tieferen Nachbarn: Auslass).
//  - Akkumulation: Zellen in absteigender Höhe abarbeiten (die Reihenfolge liefert die Füllung gleich mit).
//  - TWI = ln(a / tan β), a = Einzugsfläche je Breiteneinheit (Zellen · Zellfläche / Zellbreite), β = Hangneigung.
//  - HAND: Tiefenlinien sind Zellen mit Einzugsfläche ≥ Schwelle; HAND = Höhe − Höhe der Tiefenlinienzelle, die über den
//    Fließweg erreicht wird (Rennó et al. 2008). Auslässe am Rand gelten als Tiefenlinie (deshalb mit Rand rechnen).
// Das sind Schätzungen aus einem 10–30-m-Höhenmodell: keine Hochwassergefahrenkarte, kein Bodengutachten.

/** Höhenraster: Zeile 0 im Norden, Zellmaße in Metern (x Ost, y Süd) */
export interface HeightRaster {
  w: number;
  h: number;
  /** Zellbreite / -höhe (m) */
  cx: number;
  cy: number;
  z: Float32Array | Float64Array;
}

/** Nachbarn: O, SO, S, SW, W, NW, N, NO (y nach Süden) */
export const DX = [1, 1, 0, -1, -1, -1, 0, 1] as const;
export const DY = [0, 1, 1, 1, 0, -1, -1, -1] as const;

/** Binärer Min-Heap über (Schlüssel, Index) */
class MinHeap {
  private k: Float64Array;
  private v: Int32Array;
  size = 0;
  constructor(cap: number) {
    this.k = new Float64Array(cap);
    this.v = new Int32Array(cap);
  }
  push(key: number, val: number) {
    let i = this.size++;
    const { k, v } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const { k, v } = this;
    const top = v[0];
    const n = --this.size;
    const key = k[n];
    const val = v[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && k[c + 1] < k[c]) c++;
      if (k[c] >= key) break;
      k[i] = k[c];
      v[i] = v[c];
      i = c;
    }
    k[i] = key;
    v[i] = val;
    return top;
  }
}

/**
 * Senken füllen (Priority-Flood + ε). Liefert die gefüllten Höhen und die Reihenfolge, in der die Zellen aus der Warteschlange
 * kamen – aufsteigend nach gefüllter Höhe, also jede Zelle nach der Zelle, in die sie entwässert.
 */
export function fillDepressions(r: HeightRaster, eps = 1e-3): { filled: Float64Array; order: Int32Array } {
  const { w, h, z } = r;
  const n = w * h;
  const filled = new Float64Array(n);
  const seen = new Uint8Array(n);
  const order = new Int32Array(n);
  const heap = new MinHeap(n);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      if (i && j && i < w - 1 && j < h - 1) continue;
      const k = j * w + i;
      filled[k] = z[k];
      seen[k] = 1;
      heap.push(filled[k], k);
    }
  let o = 0;
  while (heap.size) {
    const c = heap.pop();
    order[o++] = c;
    const ci = c % w;
    const cj = (c - ci) / w;
    for (let d = 0; d < 8; d++) {
      const i = ci + DX[d];
      const j = cj + DY[d];
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const k = j * w + i;
      if (seen[k]) continue;
      seen[k] = 1;
      filled[k] = Math.max(z[k], filled[c] + eps);
      heap.push(filled[k], k);
    }
  }
  return { filled, order };
}

/** D8-Fließrichtung (Index in DX/DY) auf dem gefüllten Gelände; −1 = Auslass am Rand */
export function flowDirections(r: HeightRaster, filled: Float64Array): Int8Array {
  const { w, h, cx, cy } = r;
  const dist = DX.map((dx, d) => Math.hypot(dx * cx, DY[d] * cy));
  const dir = new Int8Array(w * h).fill(-1);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      let best = 0;
      for (let d = 0; d < 8; d++) {
        const ii = i + DX[d];
        const jj = j + DY[d];
        if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue;
        const s = (filled[k] - filled[jj * w + ii]) / dist[d];
        if (s > best) {
          best = s;
          dir[k] = d;
        }
      }
    }
  return dir;
}

const downstream = (k: number, d: number, w: number) => k + DY[d] * w + DX[d];

/** Fließakkumulation in Zellen (einschließlich der Zelle selbst) */
export function flowAccumulation(r: HeightRaster, dir: Int8Array, order: Int32Array): Float32Array {
  const { w } = r;
  const acc = new Float32Array(dir.length).fill(1);
  for (let o = order.length - 1; o >= 0; o--) {
    const k = order[o];
    const d = dir[k];
    if (d >= 0) acc[downstream(k, d, w)] += acc[k];
  }
  return acc;
}

/** Hangneigung tan β aus zentralen Differenzen (am Rand einseitig) */
export function slopeTan(r: HeightRaster, z: ArrayLike<number> = r.z): Float32Array {
  const { w, h, cx, cy } = r;
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(w - 1, i + 1);
      const j0 = Math.max(0, j - 1);
      const j1 = Math.min(h - 1, j + 1);
      const gx = i1 > i0 ? (z[j * w + i1] - z[j * w + i0]) / ((i1 - i0) * cx) : 0;
      const gy = j1 > j0 ? (z[j1 * w + i] - z[j0 * w + i]) / ((j1 - j0) * cy) : 0;
      out[j * w + i] = Math.hypot(gx, gy);
    }
  return out;
}

/** Neigung in Fließrichtung (D8-Gefälle auf dem gefüllten Gelände); Auslässe: zentrale Differenzen */
export function downslopeTan(r: HeightRaster, filled: Float64Array, dir: Int8Array): Float32Array {
  const { w, cx, cy } = r;
  const dist = DX.map((dx, d) => Math.hypot(dx * cx, DY[d] * cy));
  const fallback = slopeTan(r, filled);
  const out = new Float32Array(dir.length);
  for (let k = 0; k < dir.length; k++) {
    const d = dir[k];
    out[k] = d >= 0 ? (filled[k] - filled[downstream(k, d, w)]) / dist[d] : fallback[k];
  }
  return out;
}

/** kleinste Neigung für den TWI (ebene Flächen sonst unendlich) */
export const MIN_TAN = 0.001;

/** TWI = ln(a / tan β) */
export function wetnessIndex(r: HeightRaster, acc: Float32Array, tan: Float32Array): Float32Array {
  const width = Math.sqrt(r.cx * r.cy);
  const area = r.cx * r.cy;
  const out = new Float32Array(acc.length);
  for (let k = 0; k < acc.length; k++) out[k] = Math.log((acc[k] * area) / width / Math.max(MIN_TAN, tan[k]));
  return out;
}

/**
 * HAND (m): Höhe über der Tiefenlinienzelle, in die der Fließweg mündet. `drain` sind die Tiefenlinien (Einzugsfläche ≥
 * Schwelle, ggf. ergänzt um bekannte Gewässer); Auslässe am Rand zählen als Tiefenlinie. Höhen aus dem ungefüllten Gelände,
 * deshalb in Senken auf 0 begrenzt.
 */
export function heightAboveDrainage(r: HeightRaster, dir: Int8Array, order: Int32Array, drain: Uint8Array): Float32Array {
  const { w, z } = r;
  const base = new Float64Array(dir.length);
  const out = new Float32Array(dir.length);
  for (let o = 0; o < order.length; o++) {
    const k = order[o];
    const d = dir[k];
    base[k] = drain[k] || d < 0 ? z[k] : base[downstream(k, d, w)];
    out[k] = Math.max(0, z[k] - base[k]);
  }
  return out;
}

export interface HydrologyOptions {
  /** Einzugsfläche, ab der eine Zelle Tiefenlinie ist (m²); Standard 3 ha */
  drainAreaM2?: number;
  /** zusätzliche Tiefenlinien (z. B. Gewässer), 1 = Gewässer */
  drainMask?: Uint8Array;
}
export interface Hydrology {
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Fließakkumulation in Zellen */
  acc: Float32Array;
  twi: Float32Array;
  hand: Float32Array;
  /** 1 = Tiefenlinie */
  drain: Uint8Array;
}

export const DEFAULT_DRAIN_AREA_M2 = 30_000;

/** alles in einem Lauf */
export function analyseHydrology(r: HeightRaster, opts: HydrologyOptions = {}): Hydrology {
  const { filled, order } = fillDepressions(r);
  const dir = flowDirections(r, filled);
  const acc = flowAccumulation(r, dir, order);
  const twi = wetnessIndex(r, acc, downslopeTan(r, filled, dir));
  const minCells = (opts.drainAreaM2 ?? DEFAULT_DRAIN_AREA_M2) / (r.cx * r.cy);
  const drain = new Uint8Array(acc.length);
  for (let k = 0; k < acc.length; k++) drain[k] = acc[k] >= minCells || opts.drainMask?.[k] ? 1 : 0;
  const hand = heightAboveDrainage(r, dir, order, drain);
  return { w: r.w, h: r.h, cx: r.cx, cy: r.cy, acc, twi, hand, drain };
}

/** Raster um den Faktor f vergröbern (Blockmittel); Randblöcke dürfen kleiner sein */
export function coarsen(z: ArrayLike<number>, w: number, h: number, f: number): { z: Float32Array; w: number; h: number } {
  if (f <= 1) return { z: Float32Array.from(z), w, h };
  const W = Math.ceil(w / f);
  const H = Math.ceil(h / f);
  const out = new Float32Array(W * H);
  for (let J = 0; J < H; J++)
    for (let I = 0; I < W; I++) {
      let s = 0;
      let n = 0;
      for (let j = J * f; j < Math.min(h, (J + 1) * f); j++)
        for (let i = I * f; i < Math.min(w, (I + 1) * f); i++) {
          s += z[j * w + i];
          n++;
        }
      out[J * W + I] = s / n;
    }
  return { z: out, w: W, h: H };
}

// ---------------------------------------------------------------- Klassen ----

/** HAND-Klassen (m): niedrig über der Tiefenlinie = hohe Überflutungsgefährdung */
export const HAND_LIMITS = [1, 3, 5] as const;
export type HandClass = 'high' | 'medium' | 'low' | 'minimal';
export const HAND_CLASSES: readonly HandClass[] = ['high', 'medium', 'low', 'minimal'];
export function handClass(v: number): HandClass {
  return v < HAND_LIMITS[0] ? 'high' : v < HAND_LIMITS[1] ? 'medium' : v < HAND_LIMITS[2] ? 'low' : 'minimal';
}

/** TWI-Klassen: trocken → nass */
export const TWI_LIMITS = [6, 8, 10, 12] as const;
export type TwiClass = 'dry' | 'fairlyDry' | 'moderate' | 'moist' | 'wet';
export const TWI_CLASSES: readonly TwiClass[] = ['dry', 'fairlyDry', 'moderate', 'moist', 'wet'];
export function twiClass(v: number): TwiClass {
  return v < TWI_LIMITS[0] ? 'dry' : v < TWI_LIMITS[1] ? 'fairlyDry' : v < TWI_LIMITS[2] ? 'moderate' : v < TWI_LIMITS[3] ? 'moist' : 'wet';
}
