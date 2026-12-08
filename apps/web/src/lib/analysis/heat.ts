// Oberflächenwärme · Schätzung (Planimetric-Ideen): Näherung aus der Landbedeckung (ESA WorldCover 10 m), keine
// Thermalaufnahme. Versiegelte und bebaute Flächen gelten als warm, Vegetation und Wasser als kühl; die Umgebung wirkt mit
// (Mittel über rund 30 m), weil sich Flächen gegenseitig aufheizen bzw. kühlen. Eigene geplante Gebäude und versiegelte
// Flächen werden als bebaut eingerechnet und heben den Wert. Reine Rechnung ohne DOM.

/** WorldCover-Klassencodes */
export const WC = { tree: 10, shrub: 20, grass: 30, crop: 40, built: 50, bare: 60, snow: 70, water: 80, wetland: 90, mangrove: 95, moss: 100 } as const;

/** relative Oberflächenwärme je Klasse an einem Sommertag (0 kühl … 1 heiß) – Erfahrungswerte, keine Messung */
export const HEAT_BY_CLASS: Readonly<Record<number, number>> = {
  [WC.built]: 1,
  [WC.bare]: 0.8,
  [WC.crop]: 0.5,
  [WC.grass]: 0.42,
  [WC.moss]: 0.4,
  [WC.shrub]: 0.3,
  [WC.wetland]: 0.15,
  [WC.tree]: 0.1,
  [WC.mangrove]: 0.1,
  [WC.water]: 0,
  [WC.snow]: 0
};
/** Wert für Zellen ohne Daten */
export const HEAT_UNKNOWN = 0.5;

export interface HeatInput {
  w: number;
  h: number;
  /** Zellmaße (m) */
  cx: number;
  cy: number;
  /** WorldCover-Klassen */
  landcover: Uint8Array;
  /** eigene Gebäude und versiegelte Flächen (1 = bebaut/versiegelt) */
  sealed?: Uint8Array | null;
  /** eigene Grünflächen (1 = begrünt) */
  green?: Uint8Array | null;
}
export interface HeatOptions {
  /** Radius der Umgebung (m) */
  radiusM?: number;
  /** Anteil der Umgebung am Wert (0 … 1) */
  neighbourhood?: number;
}

/** Kastenmittel mit Radius rx/ry Zellen (getrennt nach Zeilen und Spalten, Ränder mit verkürztem Fenster) */
export function boxBlur(v: Float32Array, w: number, h: number, rx: number, ry: number): Float32Array {
  const tmp = new Float32Array(v.length);
  const out = new Float32Array(v.length);
  for (let j = 0; j < h; j++) {
    let s = 0;
    let n = 0;
    for (let i = 0; i <= Math.min(w - 1, rx); i++) (s += v[j * w + i]), n++;
    for (let i = 0; i < w; i++) {
      tmp[j * w + i] = s / n;
      const add = i + rx + 1;
      const rem = i - rx;
      if (add < w) (s += v[j * w + add]), n++;
      if (rem >= 0) (s -= v[j * w + rem]), n--;
    }
  }
  for (let i = 0; i < w; i++) {
    let s = 0;
    let n = 0;
    for (let j = 0; j <= Math.min(h - 1, ry); j++) (s += tmp[j * w + i]), n++;
    for (let j = 0; j < h; j++) {
      out[j * w + i] = s / n;
      const add = j + ry + 1;
      const rem = j - ry;
      if (add < h) (s += tmp[add * w + i]), n++;
      if (rem >= 0) (s -= tmp[rem * w + i]), n--;
    }
  }
  return out;
}

/** Wärmewert je Zelle (0 … 1) */
export function surfaceHeat(inp: HeatInput, opts: HeatOptions = {}): Float32Array {
  const { w, h, cx, cy, landcover, sealed, green } = inp;
  const own = new Float32Array(w * h);
  for (let k = 0; k < own.length; k++) {
    if (sealed?.[k]) own[k] = HEAT_BY_CLASS[WC.built];
    else if (green?.[k]) own[k] = HEAT_BY_CLASS[WC.grass];
    else own[k] = HEAT_BY_CLASS[landcover[k]] ?? HEAT_UNKNOWN;
  }
  const r = opts.radiusM ?? 30;
  const a = opts.neighbourhood ?? 0.5;
  const blur = boxBlur(own, w, h, Math.max(1, Math.round(r / cx)), Math.max(1, Math.round(r / cy)));
  for (let k = 0; k < own.length; k++) own[k] = (1 - a) * own[k] + a * blur[k];
  return own;
}

/** Klassen heiß → kühl mit unteren Grenzen */
export type HeatClass = 'hot' | 'warm' | 'neutral' | 'cool' | 'cold';
export const HEAT_CLASSES: readonly HeatClass[] = ['hot', 'warm', 'neutral', 'cool', 'cold'];
export const HEAT_LIMITS: Readonly<Record<HeatClass, number>> = { hot: 0.78, warm: 0.6, neutral: 0.4, cool: 0.22, cold: -Infinity };
export function heatClass(v: number): HeatClass {
  return HEAT_CLASSES.find((c) => v >= HEAT_LIMITS[c]) ?? 'cold';
}

/** Anteile der Klassen in einer Maske (z. B. Grundstück) */
export function heatShares(heat: Float32Array, mask?: Uint8Array | null): Record<HeatClass, number> & { mean: number; n: number } {
  const counts: Record<HeatClass, number> = { hot: 0, warm: 0, neutral: 0, cool: 0, cold: 0 };
  let s = 0;
  let n = 0;
  for (let k = 0; k < heat.length; k++) {
    if (mask && !mask[k]) continue;
    counts[heatClass(heat[k])]++;
    s += heat[k];
    n++;
  }
  for (const c of HEAT_CLASSES) counts[c] = n ? counts[c] / n : 0;
  return { ...counts, mean: n ? s / n : NaN, n };
}
