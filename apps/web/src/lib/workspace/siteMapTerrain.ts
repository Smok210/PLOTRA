// Standort-Tool (Dok. 59), Ansicht „Schichten“: Inhalte für die Ebenen „Gelände und Wasser“ und „Planungsrecht“, die der
// Plan (plan.sqlite) nicht mitbringt. Reine Rechnung ohne DOM, getestet in siteMapTerrain.test.ts; Laden und Zwischenspeichern
// in siteMapContext.svelte.ts.
//
// Gelände: Höhenlinien aus dem Höhenmodell, das die App schon für die Geländeanalyse lädt (scene/terrain.ts loadDem: offene
// AWS Terrain Tiles, Terrarium). Das Raster wird auf ≈ 10 m gemittelt (die Quelldaten sind meist 10–30 m, feiner liest es sich
// nur als Rauschen), mit Marching Squares in Linien zerlegt, leicht geglättet und vereinfacht. Abstand nach Höhenunterschied.
// Planungsrecht: die Kartenbilder der Ebenengruppe „planning“ (Bebauungspläne, FNP, Regionalplan), die der Server für das
// Projekt schon abgelegt hat (layerPreload), als Maske – gezeichnet in einem Ton der Karte, nicht in den Farben des Dienstes.
// Koordinaten: lokale Meter relativ zu `origin` wie der Plan (api lib/site/geo.ts localFrame, gleicher Erdradius).
import type { Flat } from './siteMapTypes';
import type { LonLat } from './siteAnalysis.svelte';
import { simplifyFlat } from './siteMapDraw';

/** Erdradius wie api/src/lib/site/geo.ts – sonst lägen Höhenlinien und Kartenbilder um Meter neben dem Plan */
const R = 6371008.8;
const DEG = Math.PI / 180;
/** Web-Mercator (EPSG:3857) */
const RM = 6378137;

export function lonLatToLocal(lon: number, lat: number, origin: LonLat): [number, number] {
  return [(lon - origin[0]) * DEG * R * Math.cos(origin[1] * DEG), (lat - origin[1]) * DEG * R];
}
export function localToLonLat(x: number, y: number, origin: LonLat): LonLat {
  return [origin[0] + x / (DEG * R * Math.cos(origin[1] * DEG)), origin[1] + y / (DEG * R)];
}
export function mercatorToLonLat(x: number, y: number): LonLat {
  return [x / RM / DEG, (2 * Math.atan(Math.exp(y / RM)) - Math.PI / 2) / DEG];
}
export function lonLatToMercator(lon: number, lat: number): [number, number] {
  return [lon * DEG * RM, Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) * RM];
}

/** Rechteck (lokale Meter) eines Kartenbilds mit bbox in EPSG:3857 [x0, y0, x1, y1] */
export function rectFromMercator(bbox: number[], origin: LonLat): { x0: number; y0: number; x1: number; y1: number } | null {
  if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) return null;
  const a = mercatorToLonLat(bbox[0], bbox[1]);
  const b = mercatorToLonLat(bbox[2], bbox[3]);
  const p = lonLatToLocal(a[0], a[1], origin);
  const q = lonLatToLocal(b[0], b[1], origin);
  const r = { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) };
  return r.x1 - r.x0 > 1 && r.y1 - r.y0 > 1 ? r : null;
}

/** Ausschnitt (WGS84 [W, S, E, N]) für das Höhenmodell um origin, halbe Kantenlänge in m */
export function demBounds(origin: LonLat, half: number): [number, number, number, number] {
  const sw = localToLonLat(-half, -half, origin);
  const ne = localToLonLat(half, half, origin);
  return [sw[0], sw[1], ne[0], ne[1]];
}

/** Höhenlinienabstand nach Höhenunterschied: höchstens gut ein Dutzend Linien; Hauptlinie (kräftig) jede fünfte */
export function contourInterval(range: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 20, 50]) if (range / s <= 14) return s;
  return 100;
}

/* ---------------- Marching Squares ---------------- */

/** Kantenschnitte je Zelle (Ecken: oben links 8, oben rechts 4, unten rechts 2, unten links 1); T/R/B/L = Kante */
type E = 'T' | 'R' | 'B' | 'L';
const CASES: Record<number, [E, E][]> = {
  1: [['L', 'B']],
  2: [['B', 'R']],
  3: [['L', 'R']],
  4: [['T', 'R']],
  6: [['T', 'B']],
  7: [['L', 'T']],
  8: [['L', 'T']],
  9: [['T', 'B']],
  11: [['T', 'R']],
  12: [['L', 'R']],
  13: [['B', 'R']],
  14: [['L', 'B']]
};

/**
 * Höhenlinien eines Rasters (zeilenweise, Norden oben) für eine Höhe als Polylinien in Rasterkoordinaten (Spalte, Zeile).
 * Ungültige Werte (NaN) unterbrechen die Linie. Sattelzellen entscheidet der Mittelwert der Zelle.
 */
export function marchingSquares(grid: ArrayLike<number>, w: number, h: number, level: number): Flat[] {
  const lv = level + 1e-7;
  const pts = new Map<number, [number, number]>();
  const segs: [number, number][] = [];
  const at = (i: number, j: number) => grid[j * w + i];
  // Kantennummern: waagerecht (i,j)–(i+1,j) = 2·(j·w+i), senkrecht (i,j)–(i,j+1) = 2·(j·w+i)+1
  const edge = (i: number, j: number, e: E): number => {
    const id = e === 'T' ? 2 * (j * w + i) : e === 'B' ? 2 * ((j + 1) * w + i) : e === 'L' ? 2 * (j * w + i) + 1 : 2 * (j * w + i + 1) + 1;
    if (!pts.has(id)) {
      const [ax, ay, bx, by] = e === 'T' ? [i, j, i + 1, j] : e === 'B' ? [i, j + 1, i + 1, j + 1] : e === 'L' ? [i, j, i, j + 1] : [i + 1, j, i + 1, j + 1];
      const va = at(ax, ay);
      const vb = at(bx, by);
      const f = vb === va ? 0.5 : Math.min(1, Math.max(0, (lv - va) / (vb - va)));
      pts.set(id, [ax + (bx - ax) * f, ay + (by - ay) * f]);
    }
    return id;
  };
  for (let j = 0; j + 1 < h; j++)
    for (let i = 0; i + 1 < w; i++) {
      const tl = at(i, j);
      const tr = at(i + 1, j);
      const br = at(i + 1, j + 1);
      const bl = at(i, j + 1);
      if (!(Number.isFinite(tl) && Number.isFinite(tr) && Number.isFinite(br) && Number.isFinite(bl))) continue;
      const c = (tl > lv ? 8 : 0) | (tr > lv ? 4 : 0) | (br > lv ? 2 : 0) | (bl > lv ? 1 : 0);
      if (c === 0 || c === 15) continue;
      let pairs = CASES[c];
      if (c === 5 || c === 10) {
        const up = (tl + tr + br + bl) / 4 > lv;
        // Sattel: die beiden Ecken der anderen Seite werden abgetrennt
        const cutTlBr: [E, E][] = [
          ['L', 'T'],
          ['B', 'R']
        ];
        const cutTrBl: [E, E][] = [
          ['T', 'R'],
          ['L', 'B']
        ];
        pairs = c === 5 ? (up ? cutTlBr : cutTrBl) : up ? cutTrBl : cutTlBr;
      }
      for (const [a, b] of pairs) segs.push([edge(i, j, a), edge(i, j, b)]);
    }
  // Segmente zu Linien verbinden: jede Kante gehört zu höchstens zwei Segmenten
  const byEdge = new Map<number, number[]>();
  segs.forEach(([a, b], k) => {
    for (const e of [a, b]) {
      const l = byEdge.get(e);
      if (l) l.push(k);
      else byEdge.set(e, [k]);
    }
  });
  const used = new Uint8Array(segs.length);
  const out: Flat[] = [];
  const walk = (start: number) => {
    const line: number[] = [start];
    let cur = start;
    for (;;) {
      const next = (byEdge.get(cur) ?? []).find((k) => !used[k]);
      if (next === undefined) break;
      used[next] = 1;
      const [a, b] = segs[next];
      cur = a === cur ? b : a;
      line.push(cur);
    }
    return line;
  };
  // zuerst offene Linien (Enden mit nur einem Segment), dann geschlossene
  const starts = [...byEdge.entries()].filter(([, l]) => l.length === 1).map(([e]) => e);
  for (const s of [...starts, ...byEdge.keys()]) {
    if ((byEdge.get(s) ?? []).every((k) => used[k])) continue;
    const line = walk(s);
    if (line.length < 2) continue;
    const f: number[] = [];
    for (const e of line) {
      const p = pts.get(e)!;
      f.push(p[0], p[1]);
    }
    out.push(f);
  }
  return out;
}

/* ---------------- Höhenmodell → Höhenlinien ---------------- */

export interface DemLike {
  heights: ArrayLike<number>;
  width: number;
  height: number;
  /** Meter je Bildpunkt */
  mx: number;
  /** WGS84 [W, S, E, N] */
  bounds: [number, number, number, number];
}

export interface TerrainContours {
  contours: { pts: Flat; z: number }[];
  /** Höhenunterschied im Umkreis `radius` (m) */
  range: number;
  min: number;
  max: number;
  interval: number;
  /**
   * Höhenraster (Zellmitten, Lücken mit dem Minimum gefüllt) für das Relief der Ansicht „Schichten“: Zelle (i, j) liegt bei
   * o + ex·i + ey·j (lokale Meter). Fehlt bei älteren Zwischenständen.
   */
  grid?: ReliefGrid;
}

export interface ReliefGrid {
  w: number;
  h: number;
  z: Float32Array;
  o: [number, number];
  ex: [number, number];
  ey: [number, number];
}

/** gleitende Glättung einer offenen Linie (Chaikin, Enden bleiben) */
function chaikinOpen(f: Flat): Flat {
  const n = f.length / 2;
  if (n < 3) return f;
  const out: number[] = [f[0], f[1]];
  for (let i = 0; i + 1 < n; i++) {
    const ax = f[2 * i];
    const ay = f[2 * i + 1];
    const bx = f[2 * i + 2];
    const by = f[2 * i + 3];
    out.push(0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by, 0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by);
  }
  out.push(f[2 * n - 2], f[2 * n - 1]);
  return out;
}

const lineLength = (f: Flat) => {
  let s = 0;
  for (let i = 2; i + 1 < f.length; i += 2) s += Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
  return s;
};

/**
 * Höhenlinien in lokalen Metern aus einem Höhenmodell (Bildpunkte gleichmäßig in Web-Mercator, Norden oben).
 * `radius`: nur dieser Umkreis um origin zählt für Höhenunterschied und Linien (die Ebene wird ohnehin auf die
 * 10-Minuten-Fläche beschnitten). Ohne nennenswertes Relief (< 0,5 m) gibt es keine Linien.
 */
export function demContours(dem: DemLike, origin: LonLat, radius = 1200, cellM = 10): TerrainContours | null {
  const { width: w0, height: h0 } = dem;
  if (w0 < 2 || h0 < 2) return null;
  const f = Math.max(1, Math.round(cellM / Math.max(0.5, dem.mx)));
  const w = Math.floor(w0 / f);
  const h = Math.floor(h0 / f);
  if (w < 2 || h < 2) return null;
  // Rasterpunkte (Zellmitte) → lokale Meter
  const [mx0, my1] = lonLatToMercator(dem.bounds[0], dem.bounds[3]);
  const [mx1, my0] = lonLatToMercator(dem.bounds[2], dem.bounds[1]);
  const toLocal = (gi: number, gj: number): [number, number] => {
    const mx = mx0 + ((gi * f + f / 2) / w0) * (mx1 - mx0);
    const my = my1 - ((gj * f + f / 2) / h0) * (my1 - my0);
    const ll = mercatorToLonLat(mx, my);
    return lonLatToLocal(ll[0], ll[1], origin);
  };
  const grid = new Float32Array(w * h);
  let min = Infinity;
  let max = -Infinity;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let y = j * f; y < (j + 1) * f; y++)
        for (let x = i * f; x < (i + 1) * f; x++) {
          const v = dem.heights[y * w0 + x];
          // Terrarium: Lücken als −32768 bzw. unplausible Werte
          if (Number.isFinite(v) && v > -500 && v < 9000) {
            s += v;
            n++;
          }
        }
      const v = n ? s / n : NaN;
      grid[j * w + i] = v;
      if (!Number.isFinite(v)) continue;
      const p = toLocal(i, j);
      if (p[0] * p[0] + p[1] * p[1] <= radius * radius) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  const o = toLocal(0, 0);
  const ex = toLocal(1, 0);
  const ey = toLocal(0, 1);
  let gmin = Infinity;
  for (const v of grid) if (Number.isFinite(v) && v < gmin) gmin = v;
  const filled = Float32Array.from(grid, (v) => (Number.isFinite(v) ? v : gmin));
  const reliefGrid: ReliefGrid | undefined = Number.isFinite(gmin)
    ? { w, h, z: filled, o, ex: [ex[0] - o[0], ex[1] - o[1]], ey: [ey[0] - o[0], ey[1] - o[1]] }
    : undefined;
  if (!Number.isFinite(min) || max - min < 0.5) return min <= max ? { contours: [], range: Math.max(0, max - min), min, max, interval: 0, grid: reliefGrid } : null;
  const interval = contourInterval(max - min);
  const contours: { pts: Flat; z: number }[] = [];
  // affine Näherung Raster → lokal reicht auf 2–3 km (Mercator-Stauchung < 0,1 %), aus drei Eckpunkten bestimmt (o, ex, ey oben)
  const map = (gi: number, gj: number): [number, number] => [o[0] + (ex[0] - o[0]) * gi + (ey[0] - o[0]) * gj, o[1] + (ex[1] - o[1]) * gi + (ey[1] - o[1]) * gj];
  for (let z = Math.ceil(min / interval) * interval; z <= max; z += interval) {
    for (const line of marchingSquares(grid, w, h, z)) {
      const loc: number[] = [];
      for (let k = 0; k + 1 < line.length; k += 2) {
        const p = map(line[k], line[k + 1]);
        loc.push(Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10);
      }
      const pts = simplifyFlat(chaikinOpen(chaikinOpen(loc)), cellM * 0.25);
      // Splitter unter drei Zellen Länge lesen sich als Rauschen
      if (pts.length >= 4 && lineLength(pts) >= cellM * 3) contours.push({ pts, z: Math.round(z * 10) / 10 });
    }
  }
  return { contours, range: max - min, min, max, interval, grid: reliefGrid };
}

/* ---------------- Kartenbilder → Maske ---------------- */

/**
 * Maske aus einem Kartenbild (RGBA): Weiß (mit `keepColor` die Farben des Dienstes), Deckkraft wie im Bild; fast durchsichtige Bildpunkte (Kantenglättung, Rauschen)
 * entfallen. Ergibt den Anteil gedeckter Bildpunkte – 0 heißt: an diesem Ort zeigt der Dienst nichts.
 */
export function rasterToMask(px: Uint8ClampedArray, minAlpha = 24, keepColor = false): number {
  let n = 0;
  const total = px.length / 4;
  for (let k = 0; k < px.length; k += 4) {
    const a = px[k + 3];
    // weiße Flächen (Hintergrund mancher Dienste ohne Transparenz) zählen nicht als Inhalt
    const white = px[k] > 245 && px[k + 1] > 245 && px[k + 2] > 245;
    const keep = a >= minAlpha && !white;
    if (!keepColor) {
      px[k] = 255;
      px[k + 1] = 255;
      px[k + 2] = 255;
    }
    px[k + 3] = keep ? a : 0;
    if (keep) n++;
  }
  return total ? n / total : 0;
}
