// Raster in geografischen Grenzen (Zeile 0 im Norden, Zellmitten linear zwischen den Grenzen) – gemeinsames Gitter der
// Geländehydrologie (Web-Mercator-Kacheln) und der Landbedeckung (WorldCover, 1/12000°). Über wenige Kilometer ist die
// lineare Breitenzuordnung der Mercator-Zeilen genau genug (wie siteTerrain in scene/terrain.ts).
export type LonLat = [number, number];
export type GeoBounds = [number, number, number, number];

export interface GeoGrid {
  w: number;
  h: number;
  /** [W, S, O, N] */
  bounds: GeoBounds;
}

const M_PER_DEG = 111_320;

/** Zellmaße in Metern (x Ost, y Nord–Süd) */
export function cellSizeM(g: GeoGrid): { cx: number; cy: number } {
  const lat = (g.bounds[1] + g.bounds[3]) / 2;
  return {
    cx: ((g.bounds[2] - g.bounds[0]) / g.w) * M_PER_DEG * Math.cos((lat * Math.PI) / 180),
    cy: ((g.bounds[3] - g.bounds[1]) / g.h) * M_PER_DEG
  };
}

/** Zellmitte (i, j) → [lon, lat]; i, j dürfen gebrochen sein */
export function cellLonLat(g: GeoGrid, i: number, j: number): LonLat {
  const [w, s, e, n] = g.bounds;
  return [w + ((i + 0.5) / g.w) * (e - w), n - ((j + 0.5) / g.h) * (n - s)];
}

/** [lon, lat] → gebrochene Zellkoordinaten (Zellmitte = ganze Zahl) */
export function lonLatCell(g: GeoGrid, lon: number, lat: number): [number, number] {
  const [w, s, e, n] = g.bounds;
  return [((lon - w) / (e - w)) * g.w - 0.5, ((n - lat) / (n - s)) * g.h - 0.5];
}

/** bilinear abtasten; außerhalb NaN */
export function sampleBilinear(g: GeoGrid, data: ArrayLike<number>, lon: number, lat: number): number {
  const [x, y] = lonLatCell(g, lon, lat);
  if (x < -0.5 || y < -0.5 || x > g.w - 0.5 || y > g.h - 0.5) return NaN;
  const x0 = Math.max(0, Math.min(g.w - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(g.h - 1, Math.floor(y)));
  const x1 = Math.min(g.w - 1, x0 + 1);
  const y1 = Math.min(g.h - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const a = data[y0 * g.w + x0] * (1 - fx) + data[y0 * g.w + x1] * fx;
  const b = data[y1 * g.w + x0] * (1 - fx) + data[y1 * g.w + x1] * fx;
  return a * (1 - fy) + b * fy;
}

/** nächste Zelle; außerhalb −1 */
export function nearestCell(g: GeoGrid, lon: number, lat: number): number {
  const [x, y] = lonLatCell(g, lon, lat);
  const i = Math.round(x);
  const j = Math.round(y);
  return i < 0 || j < 0 || i >= g.w || j >= g.h ? -1 : j * g.w + i;
}

/** Werte eines Rasters auf ein anderes Gitter übertragen (bilinear; außerhalb `fill`) */
export function resample(from: GeoGrid, data: ArrayLike<number>, to: GeoGrid, fill = NaN): Float32Array {
  const out = new Float32Array(to.w * to.h);
  for (let j = 0; j < to.h; j++)
    for (let i = 0; i < to.w; i++) {
      const [lon, lat] = cellLonLat(to, i, j);
      const v = sampleBilinear(from, data, lon, lat);
      out[j * to.w + i] = Number.isNaN(v) ? fill : v;
    }
  return out;
}

/**
 * Flächen (Ringe in [lon, lat], gerade-ungerade-Regel über alle Ringe) ins Raster schreiben: jede Zelle, deren Mitte innen
 * liegt, erhält `value`. Zeilenweise Schnittpunkte – auch bei Ringen mit vielen Punkten schnell.
 */
export function rasterizePolygon(g: GeoGrid, rings: LonLat[][], out: Uint8Array, value: number): void {
  const pts = rings.map((r) => r.map(([lon, lat]) => lonLatCell(g, lon, lat)));
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const r of pts) for (const p of r) (yMin = Math.min(yMin, p[1])), (yMax = Math.max(yMax, p[1]));
  const j0 = Math.max(0, Math.ceil(yMin));
  const j1 = Math.min(g.h - 1, Math.floor(yMax));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    xs.length = 0;
    for (const r of pts)
      for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        const [xa, ya] = r[a];
        const [xb, yb] = r[b];
        if (ya > j !== yb > j) xs.push(xa + ((j - ya) * (xb - xa)) / (yb - ya));
      }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(xs[k]));
      const i1 = Math.min(g.w - 1, Math.floor(xs[k + 1]));
      for (let i = i0; i <= i1; i++) out[j * g.w + i] = value;
    }
  }
}

/** Linie mit Breite (m) ins Raster schreiben (mindestens eine Zelle breit) */
export function rasterizeLine(g: GeoGrid, line: LonLat[], widthM: number, out: Uint8Array, value: number): void {
  const { cx, cy } = cellSizeM(g);
  const step = Math.min(cx, cy) / 2;
  const rx = Math.max(0, Math.floor(widthM / 2 / cx));
  const ry = Math.max(0, Math.floor(widthM / 2 / cy));
  for (let s = 1; s < line.length; s++) {
    const [ax, ay] = lonLatCell(g, ...line[s - 1]);
    const [bx, by] = lonLatCell(g, ...line[s]);
    const len = Math.hypot((bx - ax) * cx, (by - ay) * cy);
    const n = Math.max(1, Math.ceil(len / step));
    for (let t = 0; t <= n; t++) {
      const x = Math.round(ax + ((bx - ax) * t) / n);
      const y = Math.round(ay + ((by - ay) * t) / n);
      for (let dy = -ry; dy <= ry; dy++)
        for (let dx = -rx; dx <= rx; dx++) {
          const i = x + dx;
          const j = y + dy;
          if (i >= 0 && j >= 0 && i < g.w && j < g.h) out[j * g.w + i] = value;
        }
    }
  }
}

/** Zusammenhängende Gebiete (8er-Nachbarschaft) einer Maske: Kennung je Zelle (0 = keins) und Zellen je Gebiet */
export function components(mask: Uint8Array, w: number, h: number): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(w * h);
  const sizes = [0];
  const stack: number[] = [];
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k] || label[k]) continue;
    const id = sizes.length;
    let n = 0;
    label[k] = id;
    stack.push(k);
    while (stack.length) {
      const c = stack.pop()!;
      n++;
      const ci = c % w;
      const cj = (c - ci) / w;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= w || j >= h) continue;
          const q = j * w + i;
          if (mask[q] && !label[q]) {
            label[q] = id;
            stack.push(q);
          }
        }
    }
    sizes.push(n);
  }
  return { label, sizes };
}
