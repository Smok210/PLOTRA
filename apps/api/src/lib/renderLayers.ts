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
import { createCanvas, ImageData, loadImage, type Image } from '@napi-rs/canvas';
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

/* ---------------- Stufe C: Bäume als verschiebbare Ebenen ---------------- */

/** Baum im Capture (vom Browser): Kennzahl der Baumkarte, Besitzer, Fuß/Krone im Bild (0…1), Weltfuß (three), Höhe in m */
export interface RenderTree {
  key: number;
  id: string | null;
  kind: 'scenario' | 'context' | 'furniture' | 'street' | 'person' | 'car' | 'object';
  type?: string;
  foot: { x: number; y: number };
  top: { x: number; y: number };
  world: { x: number; y: number; z: number };
  height: number;
}

/** freigestellter Baum: Datei, Rahmen im Bild (0…1) */
export interface TreeLayer extends RenderTree {
  file: string;
  bbox: { x: number; y: number; w: number; h: number };
  /** Dok. 117: Maske der Fläche, die das Objekt samt Schatten im Bild belegt (zum Freiräumen beim Verschieben) */
  area?: string;
  /** false = neu gepflanzt, noch nicht im Bild */
  placed?: boolean;
}

/** Kennzahl je Pixel aus der Baumkarte (Baum k → rgb(k>>8, k&255, 200)), 0 = kein Baum */
export async function treeLabels(treeMap: Buffer, w: number, h: number): Promise<Int32Array> {
  const r = await raster(treeMap, w, h, true);
  const out = new Int32Array(w * h);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) if (r.data[i + 2] === 200) out[p] = (r.data[i]! << 8) | r.data[i + 1]!;
  return out;
}

/**
 * Bereich zum Entfernen der Bäume: Kronen großzügig aufgeweitet (die gerenderten Bäume sind größer und unregelmäßiger als die Modellkronen,
 * 2,5 % der langen Seite) plus Baumschatten (Bild dunkler als die Ansicht ohne Bäume, wie beim Gebäude).
 */
export async function treeRegion(o: { labels: Int32Array; capture: Buffer; withoutTrees: Buffer; width: number; height: number }): Promise<Uint8Array> {
  const { width: w, height: h, labels } = o;
  const [cap, bare] = await Promise.all([raster(o.capture, w, h), raster(o.withoutTrees, w, h)]);
  const crown = new Uint8Array(w * h);
  const shadow = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < crown.length; p++, i += 4) {
    if (labels[p]) crown[p] = 1;
    else {
      const a = lum(cap.data, i);
      const b = lum(bare.data, i);
      if (b - a > 6 && a < b * 0.92) shadow[p] = 1;
    }
  }
  const sh = dilate(dropSpecks(shadow, w, h, Math.max(8, Math.round((w * h) / 40000))), w, h, 3);
  const cr = dilate(crown, w, h, Math.max(4, Math.round(Math.max(w, h) * 0.025)));
  for (let p = 0; p < cr.length; p++) cr[p] = cr[p]! | sh[p]!;
  return cr;
}

/**
 * Bäume freistellen: Deckkraft aus dem Unterschied Ergebnis ↔ baumfreie Platte (nur im Bereich), je Pixel dem nächsten Baum der Karte
 * zugeordnet (Ausbreitung von den Kronen aus). Rückgabe je Baum: RGBA-PNG im eigenen Rahmen und der Rahmen (0…1).
 */
export async function cutTrees(o: {
  result: Buffer;
  cleared: Buffer;
  labels: Int32Array;
  region: Uint8Array;
  width: number;
  height: number;
}): Promise<Map<number, { png: Buffer; bbox: { x: number; y: number; w: number; h: number } }>> {
  const { width: w, height: h, labels, region } = o;
  const [res, clr] = await Promise.all([raster(o.result, w, h), raster(o.cleared, w, h)]);
  // nächster Baum je Pixel des Bereichs (Breitensuche von allen Kronenpixeln)
  const owner = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  let qh = 0;
  let qt = 0;
  for (let p = 0; p < owner.length; p++) if (labels[p]) (owner[p] = labels[p]!), (queue[qt++] = p);
  while (qh < qt) {
    const p = queue[qh++]!;
    const x = p % w;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p + w < owner.length ? p + w : -1]) {
      if (q < 0 || owner[q] || !region[q]) continue;
      owner[q] = owner[p]!;
      queue[qt++] = q;
    }
  }
  const alpha = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < alpha.length; p++, i += 4) {
    if (!region[p] || !owner[p]) continue;
    const d = (Math.abs(res.data[i]! - clr.data[i]!) + Math.abs(res.data[i + 1]! - clr.data[i + 1]!) + Math.abs(res.data[i + 2]! - clr.data[i + 2]!)) / 3;
    alpha[p] = Math.round(Math.max(0, Math.min(1, (d - 10) / 28)) * 255);
  }
  // Laub, das dem Boden dahinter ähnelt, ergibt Löcher: Kern schließen (Dilatation, dann Erosion) und voll decken; Splitter und
  // Streupixel außerhalb des Kerns (mehr als 2 px Abstand) fallen weg, der Rand bleibt weich
  {
    const r = Math.max(2, Math.round(Math.max(w, h) * 0.006));
    let core: Uint8Array = new Uint8Array(w * h);
    for (let p = 0; p < core.length; p++) core[p] = alpha[p]! >= 90 ? 1 : 0;
    core = dropSpecks(core, w, h, Math.max(12, Math.round(w * h * 0.00004)));
    const grown = dilate(core, w, h, r);
    const inv = new Uint8Array(w * h);
    for (let p = 0; p < inv.length; p++) inv[p] = grown[p] ? 0 : 1;
    const closedInv = dilate(inv, w, h, r);
    const near = dilate(core, w, h, 2);
    for (let p = 0; p < alpha.length; p++) {
      if (!closedInv[p] && region[p] && owner[p]) alpha[p] = Math.max(alpha[p]!, 235);
      else if (!near[p]) alpha[p] = 0;
    }
    // weicher Rand: 3×3-Mittel, nur dort, wo sich die Deckung ändert
    const src = alpha.slice();
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const a0 = src[p]!;
        if (a0 === src[p - 1] && a0 === src[p + 1] && a0 === src[p - w] && a0 === src[p + w]) continue;
        let sum = 0;
        for (let dy = -w; dy <= w; dy += w) sum += src[p + dy - 1]! + src[p + dy]! + src[p + dy + 1]!;
        alpha[p] = Math.round(sum / 9);
      }
  }
  const boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number }>();
  for (let p = 0; p < alpha.length; p++) {
    if (alpha[p]! < 40) continue;
    const k = owner[p]!;
    const x = p % w;
    const y = (p - x) / w;
    const b = boxes.get(k);
    if (!b) boxes.set(k, { x0: x, y0: y, x1: x, y1: y, n: 1 });
    else (b.x0 = Math.min(b.x0, x)), (b.y0 = Math.min(b.y0, y)), (b.x1 = Math.max(b.x1, x)), (b.y1 = Math.max(b.y1, y)), b.n++;
  }
  const out = new Map<number, { png: Buffer; bbox: { x: number; y: number; w: number; h: number } }>();
  for (const [k, b] of boxes) {
    if (b.n < 30) continue;
    const bw = b.x1 - b.x0 + 1;
    const bh = b.y1 - b.y0 + 1;
    const c = createCanvas(bw, bh);
    const g = c.getContext('2d');
    const img = g.createImageData(bw, bh);
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++) {
        const p = (b.y0 + y) * w + b.x0 + x;
        const j = (y * bw + x) * 4;
        if (owner[p] !== k) continue;
        img.data[j] = res.data[p * 4]!;
        img.data[j + 1] = res.data[p * 4 + 1]!;
        img.data[j + 2] = res.data[p * 4 + 2]!;
        img.data[j + 3] = alpha[p]!;
      }
    g.putImageData(img, 0, 0);
    out.set(k, { png: await c.encode('png'), bbox: { x: b.x0 / w, y: b.y0 / h, w: bw / w, h: bh / h } });
  }
  return out;
}

/** neuer Rahmen eines verschobenen Baums: Fuß an f2, Größe × s, der Fuß bleibt an derselben Stelle im Rahmen */
export function movedBox(t: Pick<TreeLayer, 'bbox' | 'foot'>, f2: { x: number; y: number }, s: number) {
  return { x: f2.x + (t.bbox.x - t.foot.x) * s, y: f2.y + (t.bbox.y - t.foot.y) * s, w: t.bbox.w * s, h: t.bbox.h * s };
}

/** Bild aus der baumfreien Platte und den Baumebenen an ihren (neuen) Stellen; hintere Bäume (Fuß weiter oben) zuerst */
export async function composeTrees(cleared: Buffer, layers: { png: Buffer; bbox: { x: number; y: number; w: number; h: number }; footY: number }[]): Promise<Buffer> {
  const base = await loadImage(cleared);
  const c = createCanvas(base.width, base.height);
  const g = c.getContext('2d');
  g.drawImage(base, 0, 0);
  for (const l of [...layers].sort((a, b) => a.footY - b.footY)) {
    const img = await loadImage(l.png);
    g.drawImage(img, l.bbox.x * base.width, l.bbox.y * base.height, l.bbox.w * base.width, l.bbox.h * base.height);
  }
  return c.encode('png');
}

/** Maske über Rahmen (0…1), nach unten um `below` × Höhe verlängert (Schatten), aufgeweitet um r */
export function boxesMask(boxes: { x: number; y: number; w: number; h: number }[], w: number, h: number, below = 0.3, r = 4): Uint8Array {
  const m = new Uint8Array(w * h);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x * w));
    const x1 = Math.min(w, Math.ceil((b.x + b.w) * w));
    const y0 = Math.max(0, Math.floor(b.y * h));
    const y1 = Math.min(h, Math.ceil((b.y + b.h * (1 + below)) * h));
    for (let y = y0; y < y1; y++) m.fill(1, y * w + x0, y * w + x1);
  }
  return dilate(m, w, h, r);
}

/* ---------------- Dok. 117 E2–E3: vollständige Objekte als Sprites ---------------- */

export type PixelBox = { x0: number; y0: number; x1: number; y1: number; n: number };

/** Rahmen (Pixel) und Pixelzahl je Kennzahl der Baumkarte */
export function labelBoxes(labels: Int32Array, w: number): Map<number, PixelBox> {
  const out = new Map<number, PixelBox>();
  for (let p = 0; p < labels.length; p++) {
    const k = labels[p]!;
    if (!k) continue;
    const x = p % w;
    const y = (p - x) / w;
    const b = out.get(k);
    if (!b) out.set(k, { x0: x, y0: y, x1: x, y1: y, n: 1 });
    else (b.x0 = Math.min(b.x0, x)), (b.y0 = Math.min(b.y0, y)), (b.x1 = Math.max(b.x1, x)), (b.y1 = Math.max(b.y1, y)), b.n++;
  }
  return out;
}

/** Rahmen um `f` (Anteil von Breite/Höhe) vergrößert, im Bild gehalten */
export function growBox(b: Omit<PixelBox, 'n'>, f: number, w: number, h: number): Omit<PixelBox, 'n'> {
  const dx = (b.x1 - b.x0 + 1) * f;
  const dy = (b.y1 - b.y0 + 1) * f;
  return { x0: Math.max(0, Math.floor(b.x0 - dx)), y0: Math.max(0, Math.floor(b.y0 - dy)), x1: Math.min(w - 1, Math.ceil(b.x1 + dx)), y1: Math.min(h - 1, Math.ceil(b.y1 + dy)) };
}

/** Bild in w×h mit rotem Kasten (Markierung für das Modell, Dok. 117: „clean image + red-box copy“) */
export async function markedImage(img: Buffer, b: Omit<PixelBox, 'n'>, w: number, h: number): Promise<Buffer> {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.drawImage(await loadImage(img), 0, 0, w, h);
  g.strokeStyle = '#ff0000';
  g.lineWidth = Math.max(3, Math.round(Math.max(w, h) * 0.004));
  g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  return c.encode('png');
}

/** Bild in w×h (deckend), z. B. das Ergebnis auf Arbeitsgröße */
export async function fitImage(img: Buffer, w: number, h: number): Promise<Buffer> {
  const c = createCanvas(w, h);
  c.getContext('2d').drawImage(await loadImage(img), 0, 0, w, h);
  return c.encode('png');
}

/**
 * Sprite des Modells (RGBA in voller Bildgröße) auf die Arbeitsgröße bringen: Alpha < 16 gilt als leer, nur Pixel im Rahmen `keep`
 * zählen (Streureste woanders fallen weg). Ohne `target` bleibt das Objekt, wo das Modell es hingesetzt hat (Freistellen). Mit `target`
 * (neu gepflanzt) wird es so skaliert und verschoben, dass sein unterster Punkt auf dem Fuß steht und es `heightPx` hoch ist – das
 * Modell trifft den Kasten nur ungefähr. Rückgabe: zugeschnittenes RGBA-PNG und Rahmen (0…1); null, wenn nichts Brauchbares kam.
 */
export async function fitSprite(o: {
  sprite: Buffer;
  width: number;
  height: number;
  keep: Omit<PixelBox, 'n'>;
  target?: { footX: number; footY: number; heightPx: number };
}): Promise<{ png: Buffer; bbox: { x: number; y: number; w: number; h: number } } | null> {
  const { width: w, height: h, keep } = o;
  const r = await raster(o.sprite, w, h);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      const inside = x >= keep.x0 && x <= keep.x1 && y >= keep.y0 && y <= keep.y1;
      if (r.data[i]! < 16 || !inside) {
        r.data[i] = 0;
        continue;
      }
      if (r.data[i]! >= 40) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y)), n++;
    }
  if (n < 40 || x1 < x0) return null;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const c = createCanvas(bw, bh);
  const g = c.getContext('2d');
  const img = g.createImageData(bw, bh);
  for (let y = 0; y < bh; y++) img.data.set(r.data.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1 + 1) * 4), y * bw * 4);
  g.putImageData(img, 0, 0);
  const png = await c.encode('png');
  if (!o.target) return { png, bbox: { x: x0 / w, y: y0 / h, w: bw / w, h: bh / h } };
  const s = o.target.heightPx / bh;
  const cx = (x0 + x1) / 2;
  return { png, bbox: { x: (o.target.footX - (cx - x0) * s) / w, y: (o.target.footY - bh * s) / h, w: (bw * s) / w, h: (bh * s) / h } };
}

/** Zuständigkeit je Pixel des Bereichs: nächster Baum der Karte (Breitensuche von den Kronen aus), 0 = keiner */
export function ownerRegions(labels: Int32Array, region: Uint8Array, w: number): Int32Array {
  const owner = new Int32Array(labels.length);
  const queue = new Int32Array(labels.length);
  let qh = 0;
  let qt = 0;
  for (let p = 0; p < owner.length; p++) if (labels[p]) (owner[p] = labels[p]!), (queue[qt++] = p);
  while (qh < qt) {
    const p = queue[qh++]!;
    const x = p % w;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p + w < owner.length ? p + w : -1]) {
      if (q < 0 || owner[q] || !region[q]) continue;
      owner[q] = owner[p]!;
      queue[qt++] = q;
    }
  }
  return owner;
}

/** Maske (1 Byte je Pixel) aus einem Masken-PNG (weiß = gesetzt) */
export async function readMask(png: Buffer, w: number, h: number): Promise<Uint8Array> {
  const r = await raster(png, w, h, true);
  const m = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < m.length; p++, i += 4) m[p] = r.data[i]! > 127 ? 1 : 0;
  return m;
}

/** Deckung eines Sprites an seinem Rahmen (0…1) als Maske (Alpha ≥ 40) */
export async function spriteMask(png: Buffer, bbox: { x: number; y: number; w: number; h: number }, w: number, h: number): Promise<Uint8Array> {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.drawImage(await loadImage(png), bbox.x * w, bbox.y * h, bbox.w * w, bbox.h * h);
  const d = g.getImageData(0, 0, w, h).data;
  const m = new Uint8Array(w * h);
  for (let p = 0; p < m.length; p++) m[p] = d[p * 4 + 3]! >= 40 ? 1 : 0;
  return m;
}

/**
 * Bodenfläche für den Schatten eines Objekts: Ellipse um den Fuß, breiter als das Objekt (die Sonnenrichtung wählt das Modell nach den
 * übrigen Schatten im Bild), schmale Objekte (Laternen) mindestens ein Viertel ihrer Höhe breit.
 */
export function shadowEllipse(m: Uint8Array, foot: { x: number; y: number }, bbox: { w: number; h: number }, w: number, h: number) {
  const bw = bbox.w * w;
  const bh = bbox.h * h;
  const rx = Math.max(bw * 0.9, bh * 0.25, 6);
  const ry = Math.max(bh * 0.14, 4);
  const cx = foot.x * w;
  const cy = foot.y * h + ry * 0.35;
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(h - 1, Math.ceil(cy + ry)); y++)
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(w - 1, Math.ceil(cx + rx)); x++)
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) m[y * w + x] = 1;
}

/** Verdecker aus der Bauteilkarte: jedes Pixel mit Kennfarbe gehört zu einem Neubau */
export async function occluderMask(partMap: Buffer, w: number, h: number): Promise<Uint8Array> {
  const r = await raster(partMap, w, h, true);
  const m = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < m.length; p++, i += 4) m[p] = r.data[i]! + r.data[i + 1]! + r.data[i + 2]! > 30 ? 1 : 0;
  return m;
}

export interface PlacedSprite {
  png: Buffer;
  bbox: { x: number; y: number; w: number; h: number };
  footY: number;
  /** Fuß hinter einem Neubau: Sprite dort abschneiden, wo der Neubau ist */
  behind?: boolean;
}

/**
 * Bild aus dem Ausgangsbild zusammensetzen (Dok. 117 E3): `clear` = Flächen, in denen die baumfreie Platte das Ausgangsbild ersetzt
 * (alte Plätze verschobener oder gelöschter Objekte), dann die Sprites nach Tiefe (Fuß weiter oben zuerst), hinter Neubauten
 * abgeschnitten. Unverschobene Objekte bleiben Pixel des Ausgangsbilds – samt ihrem echten Schatten.
 */
export async function composeSprites(o: { source: Buffer; cleared: Buffer; clear: Uint8Array; sprites: PlacedSprite[]; occluder?: Uint8Array; width: number; height: number }): Promise<Buffer> {
  const { width: w, height: h } = o;
  const [src, clr] = await Promise.all([raster(o.source, w, h), raster(o.cleared, w, h)]);
  // weiche Kante der freigeräumten Fläche (2 px), damit keine Naht bleibt
  const soft = dilate(o.clear, w, h, 2);
  const out = new Uint8ClampedArray(src.data);
  for (let p = 0; p < soft.length; p++) {
    if (!soft[p]) continue;
    const a = o.clear[p] ? 1 : 0.5;
    for (let c = 0; c < 3; c++) out[p * 4 + c] = Math.round(src.data[p * 4 + c]! * (1 - a) + clr.data[p * 4 + c]! * a);
  }
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  const base = g.createImageData(w, h);
  base.data.set(out);
  g.putImageData(base, 0, 0);
  for (const s of [...o.sprites].sort((a, b) => a.footY - b.footY)) {
    const img = await loadImage(s.png);
    if (!s.behind || !o.occluder) {
      g.drawImage(img, s.bbox.x * w, s.bbox.y * h, s.bbox.w * w, s.bbox.h * h);
      continue;
    }
    // hinter dem Neubau: Sprite auf eigener Fläche, Neubau-Pixel durchsichtig
    const lc = createCanvas(w, h);
    const lg = lc.getContext('2d');
    lg.drawImage(img, s.bbox.x * w, s.bbox.y * h, s.bbox.w * w, s.bbox.h * h);
    const d = lg.getImageData(0, 0, w, h);
    for (let p = 0; p < o.occluder.length; p++) if (o.occluder[p]) d.data[p * 4 + 3] = 0;
    lg.putImageData(d, 0, 0);
    g.drawImage(lc, 0, 0);
  }
  return c.encode('png');
}

/**
 * Geschosskarte (Dok. 117 E8) aus der Szene: Rot = Gebäudenummer + 1, Grün = Geschoss ab 1 (255 = Dach), Blau = 77 als Kennung;
 * alles andere schwarz (verdeckt). Exakt gelesen, ohne Glättung.
 */
export interface FloorMap {
  building: Uint8Array;
  storey: Uint8Array;
  /** Geschosszahl je Gebäude (höchstes sichtbares Geschoss) */
  floors: Map<number, number>;
}
export const ROOF_STOREY = 255;
export async function readFloorMap(png: Buffer, w: number, h: number): Promise<FloorMap> {
  const r = await raster(png, w, h, true);
  const building = new Uint8Array(w * h);
  const storey = new Uint8Array(w * h);
  const floors = new Map<number, number>();
  for (let p = 0; p < w * h; p++) {
    const d = r.data;
    if (Math.abs(d[p * 4 + 2]! - 77) > 2 || !d[p * 4]) continue;
    const b = d[p * 4]!;
    const s = d[p * 4 + 1]!;
    if (!s) continue;
    building[p] = b;
    storey[p] = s;
    if (s !== ROOF_STOREY && s > (floors.get(b) ?? 0)) floors.set(b, s);
  }
  return { building, storey, floors };
}

/** Pixel, die bei „gebaut bis Geschoss k“ noch fehlen: höhere Geschosse und das Dach unfertiger Gebäude */
export function unbuiltMask(f: FloorMap, k: number): Uint8Array {
  const m = new Uint8Array(f.storey.length);
  for (let p = 0; p < m.length; p++) {
    const s = f.storey[p]!;
    if (!s) continue;
    const n = f.floors.get(f.building[p]!) ?? 0;
    if (s === ROOF_STOREY ? k < n : s > k) m[p] = 1;
  }
  return m;
}

/** Rendering mit roten Linien an den Geschossgrenzen (Hilfsbild für den Schnitt) */
export async function storeyLines(image: Buffer, f: FloorMap, w: number, h: number): Promise<Buffer> {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.drawImage(await loadImage(image), 0, 0, w, h);
  const id = g.getImageData(0, 0, w, h);
  const t = Math.max(1, Math.round(h / 500));
  for (let y = t; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const s = f.storey[p]!;
      const above = f.storey[p - t * w]!;
      if (!s || s === ROOF_STOREY || f.building[p] !== f.building[p - t * w] || above === s || above === ROOF_STOREY || !above) continue;
      for (let d = 0; d < t; d++) id.data.set([230, 20, 20, 255], (p - d * w) * 4);
    }
  g.putImageData(id, 0, 0);
  return c.encode('png');
}

/** Bild `top` dort über `base` legen, wo die Maske gesetzt ist (harte Kante) */
export async function pasteMasked(base: Buffer, top: Buffer, m: Uint8Array, w: number, h: number): Promise<Buffer> {
  const a = await raster(base, w, h);
  const b = await raster(top, w, h);
  for (let p = 0; p < m.length; p++) if (m[p]) a.data.set(b.data.subarray(p * 4, p * 4 + 4), p * 4);
  const c = createCanvas(w, h);
  c.getContext('2d').putImageData(new ImageData(a.data, w, h) as never, 0, 0);
  return c.encode('jpeg', 92);
}

/**
 * Lesbare Materialkarte für den Einsetzschritt (Dok. 117 §10, Probe 11.12.: Nano Banana 3 zeigt die Kartenfarben nicht, die Grenze
 * zwischen zwei Fassadenmaterialien sitzt etwas genauer). Nur wenn ein Gebäude mindestens zwei Fassadenmaterialien hat (Wand/Akzent);
 * gleiche Materialien bekommen dieselbe Signalfarbe, Kleinteile (Fenster, Geländer …) bleiben schwarz.
 */
const SIGNAL = [
  ['#0000ff', 'blue'],
  ['#ff00ff', 'magenta'],
  ['#00ffff', 'cyan'],
  ['#ffff00', 'yellow'],
  ['#ff8000', 'orange'],
  ['#8000ff', 'violet'],
  ['#00ff00', 'green'],
  ['#ff0000', 'red'],
] as const;
const MAP_PARTS = new Set(['walls', 'trim', 'roof', 'awnings', 'terrace']);
export async function readableMaterialMap(
  partMap: Buffer,
  legend: readonly PartLegendEntry[],
  w: number,
  h: number,
  describe: (material: string) => string | null,
): Promise<{ png: Buffer; text: string } | null> {
  const facade = new Map<string, Set<string>>();
  for (const e of legend) if (e.part === 'walls' || e.part === 'trim') (facade.get(e.building) ?? facade.set(e.building, new Set()).get(e.building)!).add(e.material);
  if (![...facade.values()].some((s) => s.size >= 2)) return null;
  const colourOf = new Map<string, number>();
  const byHex = new Map<number, number>();
  for (const e of legend) {
    if (!MAP_PARTS.has(e.part) || !describe(e.material)) continue;
    if (!colourOf.has(e.material)) {
      if (colourOf.size >= SIGNAL.length) continue;
      colourOf.set(e.material, colourOf.size);
    }
    byHex.set(parseInt(e.colour.replace('#', ''), 16), colourOf.get(e.material)!);
  }
  const src = await raster(partMap, w, h, true);
  const out = new Uint8ClampedArray(w * h * 4);
  const rgb = SIGNAL.map(([c]) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
  for (let i = 0; i < out.length; i += 4) {
    const k = byHex.get((src.data[i]! << 16) | (src.data[i + 1]! << 8) | src.data[i + 2]!);
    const c = k === undefined ? [0, 0, 0] : rgb[k]!;
    out[i] = c[0]!;
    out[i + 1] = c[1]!;
    out[i + 2] = c[2]!;
    out[i + 3] = 255;
  }
  const cv = createCanvas(w, h);
  const g = cv.getContext('2d');
  const id = g.createImageData(w, h);
  id.data.set(out);
  g.putImageData(id, 0, 0);
  const text =
    'The third image is a material map of the same view, not a picture to reproduce: on the new buildings each flat colour marks one material – ' +
    [...colourOf.entries()].map(([m, k]) => `${SIGNAL[k]![1]}: ${describe(m)}`).join('; ') +
    '. Apply each material exactly within its area and keep the boundaries between materials where the map shows them. Black carries no instruction. Never show the map colours in the result.';
  return { png: await cv.encode('png'), text };
}
