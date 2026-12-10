/**
 * Rendering in Ebenen (Dok. 115 Stufe B): Umgebung („Platte“) und Neubau getrennt.
 *
 * Der Browser liefert zur selben Kamera das Capture (mit Neubauten), die Umgebung ohne Neubauten und die Bauteilkarte. Hier entstehen
 * daraus – alles in der Größe der Platte, also des späteren Ergebnisses –
 *  - die Silhouette der Neubauten (jedes Pixel der Bauteilkarte mit Kennfarbe),
 *  - der Schattenwurf (Capture deutlich dunkler als die Umgebung ohne Neubau, außerhalb der Silhouette),
 *  - die Bearbeitungsmaske (Silhouette ∪ Schatten, aufgeweitet) als verlustfreies Schwarz-Weiß-PNG fürs Modell,
 *  - das Grundbild: Platte, darauf die Neubauten aus dem Capture, der Schatten als Abdunklung der Platte,
 *  - die Gebäudeebene: Ergebnis mit der Bearbeitungsmaske ausgeschnitten (RGBA).
 * Masken je Bauteil (Nachbesserung, §4.4) kommen aus denselben Kennfarben.
 */
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import type { PartLegendEntry } from './renderParts.js';

export interface Raster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Bild in w×h dekodieren; `exact` = ohne Glättung (Kennfarben bleiben exakt) */
export async function raster(buf: Buffer | Image, width?: number, height?: number, exact = false): Promise<Raster> {
  const img = Buffer.isBuffer(buf) ? await loadImage(buf) : buf;
  const w = width ?? img.width;
  const h = height ?? img.height;
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = !exact;
  g.drawImage(img, 0, 0, w, h);
  return { data: g.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** Maske (1 = gesetzt) um r Pixel aufweiten (quadratisch, zwei Durchgänge) */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m;
  const tmp = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    // links → rechts und zurück: Abstand zum nächsten gesetzten Pixel der Zeile
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (m[y * w + x]) last = x;
      if (x - last <= r) tmp[y * w + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[y * w + x]) last = x;
      if (last - x <= r) tmp[y * w + x] = 1;
    }
  }
  const out = new Uint8Array(m.length);
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/** kleine Inseln (< minArea Pixel, 4er-Nachbarschaft) entfernen – Rauschen im Schattenvergleich */
export function dropSpecks(m: Uint8Array, w: number, h: number, minArea: number): Uint8Array {
  const out = new Uint8Array(m);
  const seen = new Uint8Array(m.length);
  const stack: number[] = [];
  const comp: number[] = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || seen[i]) continue;
    comp.length = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      comp.push(j);
      const x = j % w;
      const y = (j - x) / w;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) if (k >= 0 && m[k] && !seen[k]) (seen[k] = 1), stack.push(k);
    }
    if (comp.length < minArea) for (const j of comp) out[j] = 0;
  }
  return out;
}

const hex = (r: number, g: number, b: number) => `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;

export interface LayerMasks {
  width: number;
  height: number;
  /** Neubauten (Bauteilkarte ≠ schwarz) */
  silhouette: Uint8Array;
  /** Schattenwurf der Neubauten außerhalb der Silhouette */
  shadow: Uint8Array;
  /** Bearbeitungsmaske fürs Modell: Silhouette ∪ Schatten, aufgeweitet */
  edit: Uint8Array;
}

/**
 * Masken in der Zielgröße. Schatten: Capture mindestens 8 % und 6 Tonwerte dunkler als die Umgebung ohne Neubau – beide aus
 * derselben Kamera und demselben Renderer, also sonst deckungsgleich. Aufweitung 0,4 % der langen Seite (≥ 3 px) für die Fuge zum Boden.
 */
export async function layerMasks(o: { capture: Buffer; environment: Buffer; partMap: Buffer; width: number; height: number }): Promise<LayerMasks> {
  const { width: w, height: h } = o;
  const [cap, env, parts] = await Promise.all([raster(o.capture, w, h), raster(o.environment, w, h), raster(o.partMap, w, h, true)]);
  const silhouette = new Uint8Array(w * h);
  const shadowRaw = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    if (parts.data[i]! | parts.data[i + 1]! | parts.data[i + 2]!) silhouette[p] = 1;
    else {
      const a = lum(cap.data, i);
      const b = lum(env.data, i);
      if (b - a > 6 && a < b * 0.92) shadowRaw[p] = 1;
    }
  }
  const shadow = dropSpecks(shadowRaw, w, h, Math.max(16, Math.round((w * h) / 20000)));
  const both = new Uint8Array(w * h);
  for (let p = 0; p < both.length; p++) both[p] = silhouette[p]! | shadow[p]!;
  const edit = dilate(both, w, h, Math.max(3, Math.round(Math.max(w, h) * 0.004)));
  return { width: w, height: h, silhouette, shadow, edit };
}

/** Maske als deckendes Schwarz-Weiß-PNG (weiß = ändern), wie Nano Banana 3 sie verlangt */
export async function maskPng(m: Uint8Array, w: number, h: number): Promise<Buffer> {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let p = 0, i = 0; p < m.length; p++, i += 4) {
    const v = m[p] ? 255 : 0;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.encode('png');
}

/** Anteil gesetzter Pixel */
export const coverage = (m: Uint8Array) => {
  let n = 0;
  for (let p = 0; p < m.length; p++) n += m[p]!;
  return m.length ? n / m.length : 0;
};

/**
 * Grundbild für das Einsetzen: Platte; in der Silhouette die Neubauten aus dem Capture; im Schatten die Platte im selben Verhältnis
 * abgedunkelt wie das Capture gegenüber der Umgebung (Hinweis aufs Licht, das Modell zeichnet den Schatten dann neu). Deckend, JPEG-frei.
 */
export async function composeBase(o: { plate: Buffer; capture: Buffer; environment: Buffer; masks: LayerMasks }): Promise<Buffer> {
  const { width: w, height: h, silhouette, shadow } = o.masks;
  const [plate, cap, env] = await Promise.all([raster(o.plate, w, h), raster(o.capture, w, h), raster(o.environment, w, h)]);
  const out = new Uint8ClampedArray(plate.data);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    if (silhouette[p]) {
      out[i] = cap.data[i]!;
      out[i + 1] = cap.data[i + 1]!;
      out[i + 2] = cap.data[i + 2]!;
    } else if (shadow[p]) {
      const k = Math.max(0.35, Math.min(1, (lum(cap.data, i) + 1) / (lum(env.data, i) + 1)));
      out[i] = out[i]! * k;
      out[i + 1] = out[i + 1]! * k;
      out[i + 2] = out[i + 2]! * k;
    }
    out[i + 3] = 255;
  }
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  img.data.set(out);
  g.putImageData(img, 0, 0);
  return c.encode('png');
}

/** Gebäudeebene: Ergebnis innerhalb der Maske, sonst durchsichtig; Rand 1 px weich */
export async function cutLayer(result: Buffer, m: Uint8Array, w: number, h: number): Promise<Buffer> {
  const res = await raster(result, w, h);
  const inner = new Uint8Array(m.length);
  // Rand: Pixel in der Maske mit Nachbar außerhalb → halbe Deckkraft
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!m[p]) continue;
      const edge = (x > 0 && !m[p - 1]) || (x < w - 1 && !m[p + 1]) || (y > 0 && !m[p - w]) || (y < h - 1 && !m[p + w]);
      inner[p] = edge ? 128 : 255;
    }
  for (let p = 0, i = 3; p < m.length; p++, i += 4) res.data[i] = inner[p]!;
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  img.data.set(res.data);
  g.putImageData(img, 0, 0);
  return c.encode('png');
}

/** Maske der Pixel mit einer der Kennfarben (Bauteilkarte, ohne Glättung skaliert), aufgeweitet um r */
export async function entryMask(partMap: Buffer, colours: string[], w: number, h: number, r = 2): Promise<Uint8Array> {
  const parts = await raster(partMap, w, h, true);
  const want = new Set(colours.map((c) => c.toLowerCase()));
  const m = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) if (want.has(hex(parts.data[i]!, parts.data[i + 1]!, parts.data[i + 2]!))) m[p] = 1;
  return dilate(m, w, h, r);
}

/**
 * Eintrag der Bauteilkarte an einer Bildstelle (x, y in 0…1); trifft der Klick eine Fuge oder Kante, gewinnt der häufigste Eintrag im
 * Umkreis von 1 % der langen Seite. null außerhalb der Neubauten.
 */
export async function entryAt(partMap: Buffer, legend: PartLegendEntry[], x: number, y: number): Promise<PartLegendEntry | null> {
  const parts = await raster(partMap, undefined, undefined, true);
  const { width: w, height: h, data } = parts;
  const cx = Math.round(Math.min(1, Math.max(0, x)) * (w - 1));
  const cy = Math.round(Math.min(1, Math.max(0, y)) * (h - 1));
  const byColour = new Map(legend.map((e) => [e.colour.toLowerCase(), e]));
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.01));
  const count = new Map<PartLegendEntry, number>();
  for (let yy = Math.max(0, cy - r); yy <= Math.min(h - 1, cy + r); yy++)
    for (let xx = Math.max(0, cx - r); xx <= Math.min(w - 1, cx + r); xx++) {
      const i = (yy * w + xx) * 4;
      const e = byColour.get(hex(data[i]!, data[i + 1]!, data[i + 2]!));
      if (!e) continue;
      // Mitte zählt am meisten
      const wgt = xx === cx && yy === cy ? 1e6 : 1;
      count.set(e, (count.get(e) ?? 0) + wgt);
    }
  let best: PartLegendEntry | null = null;
  let n = 0;
  for (const [e, c] of count) if (c > n) (best = e), (n = c);
  return best;
}

/** Bildgröße der Platte für die gewünschte Ausgabe und das Seitenverhältnis (lange Seite 1K = 1024, 2K = 2048) */
export function layerSize(size: '1K' | '2K', aspect: string): { width: number; height: number } {
  const [a, b] = aspect.split(':').map(Number) as [number, number];
  const long = size === '1K' ? 1024 : 2048;
  return a >= b ? { width: long, height: Math.round((long * b) / a) } : { width: Math.round((long * a) / b), height: long };
}
