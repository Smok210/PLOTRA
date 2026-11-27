// Bäume aus dem amtlichen Luftbild (RGB, orthophoto.ts) – Ergänzung, wo kein Laserscan-nDOM vorliegt (canopyTrees.ts).
// Verfahren auf einem Raster von ≈ 0,5 m:
//  1. Vegetation: Excess-Green-Index auf Farbanteilen ExG = (2G − R − B) / (R + G + B) über einer Schwelle; sehr dunkle Pixel
//     (Schlagschatten ohne Farbe) zählen nicht.
//  2. Baum statt Rasen: Kronen sind im Luftbild unruhig (Licht und Schatten der Blätter), Rasen ist glatt → Standardabweichung der
//     Helligkeit im 2,5-m-Fenster über einer Schwelle.
//  3. Gebäudeumrisse ausmaskiert (maskFootprints, + 0,5 m), Öffnen (entfernt Ränder und schmale Streifen) und Schließen um 1 m
//     (Lücken in der Krone, Kronenteile im Schatten).
//  4. Abstandstransformation der Maske = „Kronenradius“ je Pixel; lokale Höchstwerte = Kronenmitten, Kronendurchmesser = 2 × Radius.
//     Zusammengewachsene Kronen trennt der Sattel der Abstandstransformation; geschlossene Bestände (Radius über 6 m) werden mit
//     einem Raster von Kronen belegt. Höhe aus dem Kronendurchmesser (Faustformel); Mitten, die in einer größeren Krone liegen,
//     entfallen (Nicht-Maximum-Unterdrückung).
// Grenzen: Unbelaubte Befliegungen (viele Länder fliegen im Frühjahr) zeigen Laubbäume kaum grün – dann findet das Verfahren
// vor allem Nadelbäume, Hecken und unruhigen Rasen. Rasen mit Schlagschatten kann als Krone gelten.
// Ein Regler „Empfindlichkeit“ (0…1, Standard 0,5) senkt Vegetations- und Unruheschwelle und die kleinste Krone.
import type { AppConfig } from '../config.js';
import { maskFootprints, type CanopyTree, type HeightGrid } from './canopyTrees.js';
import type { ContextBuilding } from './contextBuilder.js';
import { merc, orthoRgbForDetection, unmerc, type Bounds, type FetchFn, type OrthoService } from './orthophoto.js';

/** RGB-Raster mit Lage (wie HeightGrid, aber Farbe statt Höhe) */
export interface RgbGrid {
  /** RGBA, Zeile für Zeile */
  rgba: Uint8ClampedArray | Uint8Array;
  w: number;
  h: number;
  /** Bodenmaß eines Pixels (m) */
  px: number;
  toLonLat: (x: number, y: number) => [number, number];
  toPixel: (lon: number, lat: number) => [number, number];
}

export interface OrthoParams {
  /** Schwelle des Excess-Green-Index */
  exg: number;
  /** Mindest-Standardabweichung der Helligkeit (0…255) im Fenster */
  sigma: number;
  /** kleinster Kronenradius (m) */
  minRadius: number;
}

/** Empfindlichkeit 0…1 → Schwellen; 0,5 ist der Standard */
export function orthoParams(sensitivity = 0.5): OrthoParams {
  const s = Math.min(1, Math.max(0, Number.isFinite(sensitivity) ? sensitivity : 0.5));
  return { exg: 0.11 - 0.08 * s, sigma: 13 - 9 * s, minRadius: 1.6 - 0.8 * s };
}

/** größter Kronenradius (m): darüber gilt die Fläche als geschlossener Bestand */
const MAX_RADIUS = 6;

/** Höhe aus dem Kronendurchmesser (Faustformel für Stadtbäume: 6 m Krone ≈ 10 m, 10 m ≈ 15,5 m), 4–30 m */
export function heightFromCrown(d: number): number {
  return Math.round(Math.min(30, Math.max(4, 1.4 * d + 1.5)) * 10) / 10;
}

/** Summen-Tabelle für Fenster-Mittelwerte */
function integral(src: Float32Array, w: number, h: number): Float64Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x]!;
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1]! + row;
    }
  }
  return I;
}

/** Baum-Maske (1 = Krone) aus dem Farbbild */
export function treeMask(g: RgbGrid, p: OrthoParams): Uint8Array {
  const { w, h, rgba } = g;
  const n = w * h;
  const lum = new Float32Array(n);
  const lum2 = new Float32Array(n);
  const veg = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]!, gr = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, a = rgba[i * 4 + 3]!;
    const sum = r + gr + b;
    const l = sum / 3;
    lum[i] = l;
    lum2[i] = l * l;
    if (a < 128 || sum < 45) continue;
    if ((2 * gr - r - b) / sum >= p.exg) veg[i] = 1;
  }
  // Unruhe: Standardabweichung der Helligkeit im Fenster von ≈ 2,5 m
  const rw = Math.max(1, Math.round(1.25 / g.px));
  const I1 = integral(lum, w, h);
  const I2 = integral(lum2, w, h);
  const mask = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rw), y1 = Math.min(h, y + rw + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!veg[i]) continue;
      const x0 = Math.max(0, x - rw), x1 = Math.min(w, x + rw + 1);
      const cnt = (x1 - x0) * (y1 - y0);
      const at = (I: Float64Array) => I[y1 * (w + 1) + x1]! - I[y0 * (w + 1) + x1]! - I[y1 * (w + 1) + x0]! + I[y0 * (w + 1) + x0]!;
      const m = at(I1) / cnt;
      const sd = Math.sqrt(Math.max(0, at(I2) / cnt - m * m));
      if (sd >= p.sigma) mask[i] = 1;
    }
  }
  return mask;
}

/** Erosion (op 0) bzw. Dilatation (op 1) mit quadratischem Element, getrennt in Zeilen und Spalten */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  const pass = (a: Uint8Array, b: Uint8Array, horizontal: boolean) => {
    const len = horizontal ? w : h;
    const lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      for (let k = 0; k < len; k++) {
        let v = dilate ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const kk = k + d;
          // außerhalb des Bildes: wie Hintergrund
          const u = kk < 0 || kk >= len ? 0 : a[horizontal ? l * w + kk : kk * w + l]!;
          if (dilate ? u : !u) {
            v = dilate ? 1 : 0;
            break;
          }
        }
        b[horizontal ? l * w + k : k * w + l] = v;
      }
    }
  };
  pass(src, tmp, true);
  pass(tmp, out, false);
  return out;
}

/** Abstand jedes Maskenpixels zum nächsten Hintergrundpixel (m), Chamfer 3-4 */
export function distanceTransform(mask: Uint8Array, w: number, h: number, px: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? INF : 0;
  const get = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]!);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i]!, get(x - 1, y) + 3, get(x, y - 1) + 3, get(x - 1, y - 1) + 4, get(x + 1, y - 1) + 4);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i]!, get(x + 1, y) + 3, get(x, y + 1) + 3, get(x + 1, y + 1) + 4, get(x - 1, y + 1) + 4);
    }
  }
  // Chamfer-Einheiten → Meter; der Rand liegt eine halbe Pixelbreite außerhalb der Pixelmitte
  for (let i = 0; i < d.length; i++) if (d[i]) d[i] = (d[i]! / 3) * px - px / 2;
  return d;
}

/** Bäume im Farbbild; Gebäudeumrisse werden ausmaskiert, nur Bäume innerhalb `b` */
export function detectOrthoTrees(g: RgbGrid, b: Bounds, buildings: ContextBuilding[], sensitivity = 0.5): CanopyTree[] {
  const p = orthoParams(sensitivity);
  const { w, h, px } = g;
  let mask = treeMask(g, p);
  if (buildings.length) {
    const hg: HeightGrid = { data: Float32Array.from(mask), w, h, px, toLonLat: g.toLonLat, toPixel: g.toPixel };
    maskFootprints(hg, buildings, 0.5);
    mask = Uint8Array.from(hg.data);
  }
  const r = Math.max(1, Math.round(0.6 / px));
  mask = morph(morph(mask, w, h, r, false), w, h, r, true);
  const rc = Math.max(1, Math.round(1 / px));
  mask = morph(morph(mask, w, h, rc, true), w, h, rc, false);
  const dt = distanceTransform(mask, w, h, px);
  const cap = new Float32Array(dt.length);
  for (let i = 0; i < dt.length; i++) cap[i] = Math.min(dt[i]!, MAX_RADIUS);
  // geschlossene Bestände: Raster von Kandidaten im Abstand des halben Höchstradius
  const step = Math.max(1, Math.round((0.5 * MAX_RADIUS) / px));
  const cands: CanopyTree[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = cap[y * w + x]!;
      if (v < p.minRadius) continue;
      if (v >= MAX_RADIUS) {
        if (x % step || y % step) continue;
      } else {
        // lokales Maximum im Kreis von 0,8 × Radius (Gleichstand erlaubt, die Unterdrückung räumt auf)
        const rw = Math.max(1, Math.round((0.8 * v) / px));
        let isMax = true;
        for (let dy = -rw; dy <= rw && isMax; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -rw; dx <= rw; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w || dx * dx + dy * dy > rw * rw) continue;
            if (cap[yy * w + xx]! > v) {
              isMax = false;
              break;
            }
          }
        }
        if (!isMax) continue;
      }
      const [lon, lat] = g.toLonLat(x, y);
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      const crown = Math.round(Math.min(2 * v + px, 2 * MAX_RADIUS + px) * 10) / 10;
      cands.push({ position: [lon, lat], height: heightFromCrown(crown), crownDiameter: crown });
    }
  }
  return suppressCrowns(cands);
}

/** größte Krone zuerst; eine Mitte näher als 0,42 × Summe der Durchmesser (Berührung: 0,5) gehört zur schon gewählten Krone */
export function suppressCrowns(trees: CanopyTree[]): CanopyTree[] {
  const CELL = 8;
  const kx = (p: [number, number]) => Math.floor((p[0] * 111320 * Math.cos((p[1] * Math.PI) / 180)) / CELL);
  const ky = (p: [number, number]) => Math.floor((p[1] * 110540) / CELL);
  const grid = new Map<string, CanopyTree[]>();
  const out: CanopyTree[] = [];
  for (const t of [...trees].sort((a, c) => c.crownDiameter - a.crownDiameter)) {
    const x = kx(t.position);
    const y = ky(t.position);
    let ok = true;
    for (let dx = -2; dx <= 2 && ok; dx++) {
      for (let dy = -2; dy <= 2 && ok; dy++) {
        for (const o of grid.get(`${x + dx}:${y + dy}`) ?? []) {
          const d = Math.hypot((o.position[0] - t.position[0]) * 111320 * Math.cos((t.position[1] * Math.PI) / 180), (o.position[1] - t.position[1]) * 110540);
          if (d < Math.max(1.5, 0.42 * (o.crownDiameter + t.crownDiameter))) {
            ok = false;
            break;
          }
        }
      }
    }
    if (!ok) continue;
    out.push(t);
    const k = `${x}:${y}`;
    grid.set(k, [...(grid.get(k) ?? []), t]);
  }
  return out;
}

/** Farbraster des Dienstes (Mercator-Rechteck) als RgbGrid */
export function rgbGridOf(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, b: Bounds): RgbGrid {
  const [mx0, my0] = merc(b[0], b[1]);
  const [mx1, my1] = merc(b[2], b[3]);
  const rx = (mx1 - mx0) / width;
  const ry = (my1 - my0) / height;
  const k = Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180);
  return {
    rgba,
    w: width,
    h: height,
    px: ((rx + ry) / 2) * k,
    toLonLat: (x, y) => unmerc(mx0 + (x + 0.5) * rx, my1 - (y + 0.5) * ry),
    toPixel: (lon, lat) => {
      const [mx, my] = merc(lon, lat);
      return [(mx - mx0) / rx - 0.5, (my1 - my) / ry - 0.5];
    },
  };
}

/** Bäume aus dem besten Luftbild für den Ausschnitt (leer ohne Dienst / offline / bei Fehlern) */
export async function orthoTrees(
  cfg: AppConfig,
  b: Bounds,
  buildings: ContextBuilding[],
  sensitivity = 0.5,
  fetchFn: FetchFn = fetch,
): Promise<{ trees: CanopyTree[]; service: OrthoService | null }> {
  // wie canopyTrees: Kontextausschnitte sind einige hundert Meter, größere Flächen dauerten zu lange
  const span = Math.hypot((b[2] - b[0]) * 111320 * Math.cos((b[1] * Math.PI) / 180), (b[3] - b[1]) * 110540);
  if (b.length !== 4 || span > 6000) return { trees: [], service: null };
  try {
    const got = await orthoRgbForDetection(cfg, b, 0.5, fetchFn);
    if (!got) return { trees: [], service: null };
    const { raster } = got;
    return { trees: detectOrthoTrees(rgbGridOf(raster.rgba, raster.width, raster.height, b), b, buildings, sensitivity), service: got.service };
  } catch {
    return { trees: [], service: null };
  }
}
