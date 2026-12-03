// Terrain analysis for the ground texture ("Terrain mode" Elevation / Slope).
// Source: open AWS Terrain Tiles (Terrarium encoding, height = R·256 + G + B/256 − 32768 m; Mapzen/Joerd, sources e.g.
// SRTM, national DEMs; no key, CORS-enabled). Mapbox's Terrain-DEM needs the Raster Tiles API, which the project
// token does not get (HTTP 429). Tiles are
// composed for the project's context bounds, then coloured by elevation or slope and laid semi-transparently
// over the base map. The ground itself stays flat (no 3D relief); this is a planning aid, not a survey.
import { latToY, lonToX } from './mapTiles';
import type { Point2 } from '../types';

import { palRgb } from '../palette.gen';
/** Geländefärbung: Höhen und Neigung direkt aus dem Höhenmodell; TWI, HAND, Oberflächenwärme und Blau-grünes Gerüst sind
 *  abgeleitete Analysen (scene/terrainAnalysis.ts, lib/analysis) */
export type TerrainMode = 'none' | 'elevation' | 'slope' | 'twi' | 'hand' | 'heat' | 'bluegreen';

export interface Dem {
  /** heights in m, row-major, north at the top */
  heights: Float32Array;
  width: number;
  height: number;
  /** ground metres per pixel (x, y) */
  mx: number;
  my: number;
  bounds: [number, number, number, number];
  min: number;
  max: number;
}

const DEM_TILE = 256;
const demUrl = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const demCache = new Map<string, Promise<Dem | null>>();

/** Heights for the bounds (cached per bounds). Zoom ≤ 15 (~3–5 m pixels; the underlying data is often 10–30 m).
 *  `maxPx`: höchstens so viele Pixel in der Breite (kleiner = gröberes Raster, z. B. für die Hydrologie mit Rand) */
export function loadDem(bounds: [number, number, number, number], maxPx = 1600): Promise<Dem | null> {
  const key = bounds.join(',') + (maxPx === 1600 ? '' : `|${maxPx}`);
  let p = demCache.get(key);
  if (!p) {
    p = composeDem(bounds, maxPx);
    demCache.set(key, p);
  }
  return p;
}

async function composeDem(bounds: [number, number, number, number], maxPx: number): Promise<Dem | null> {
  // zoom: ~1 px per 3–5 m for the context area, at most 15
  let z = 15;
  while (z > 10 && (lonToX(bounds[2], z) - lonToX(bounds[0], z)) * DEM_TILE > maxPx) z--;
  const x0 = lonToX(bounds[0], z);
  const x1 = lonToX(bounds[2], z);
  const y0 = latToY(bounds[3], z);
  const y1 = latToY(bounds[1], z);
  const tx0 = Math.floor(x0);
  const ty0 = Math.floor(y0);
  const nx = Math.floor(x1) - tx0 + 1;
  const ny = Math.floor(y1) - ty0 + 1;
  const full = document.createElement('canvas');
  full.width = nx * DEM_TILE;
  full.height = ny * DEM_TILE;
  const ctx = full.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false; // encoded values must not be interpolated
  const jobs: Promise<boolean>[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      jobs.push(
        loadImage(demUrl(z, tx0 + i, ty0 + j)).then((img) => {
          if (!img) return false;
          ctx.drawImage(img, i * DEM_TILE, j * DEM_TILE, DEM_TILE, DEM_TILE);
          return true;
        }),
      );
  if (!(await Promise.all(jobs)).some(Boolean)) return null;
  // crop to the bounds
  const cx = Math.round((x0 - tx0) * DEM_TILE);
  const cy = Math.round((y0 - ty0) * DEM_TILE);
  const width = Math.max(1, Math.round((x1 - x0) * DEM_TILE));
  const height = Math.max(1, Math.round((y1 - y0) * DEM_TILE));
  const px = ctx.getImageData(cx, cy, width, height).data;
  const heights = new Float32Array(width * height);
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < width * height; k++) {
    const h = px[k * 4] * 256 + px[k * 4 + 1] + px[k * 4 + 2] / 256 - 32768;
    heights[k] = h;
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const lat = (bounds[1] + bounds[3]) / 2;
  const mPerPx = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (DEM_TILE * Math.pow(2, z));
  return { heights, width, height, mx: mPerPx, my: mPerPx, bounds, min, max };
}

/** slope in % at pixel (i, j) from central differences */
export function slopeAt(d: Dem, i: number, j: number): number {
  const at = (x: number, y: number) => d.heights[Math.min(d.height - 1, Math.max(0, y)) * d.width + Math.min(d.width - 1, Math.max(0, x))];
  const dzdx = (at(i + 1, j) - at(i - 1, j)) / (2 * d.mx);
  const dzdy = (at(i, j + 1) - at(i, j - 1)) / (2 * d.my);
  return Math.hypot(dzdx, dzdy) * 100;
}

/** slope classes (%) with colours, flat → steep */
export const SLOPE_CLASSES: { max: number; color: [number, number, number]; label: string }[] = [
  { max: 2, color: palRgb('frost50'), label: '0–2 %' },
  { max: 5, color: palRgb('frost100'), label: '2–5 %' },
  { max: 10, color: palRgb('fog100'), label: '5–10 %' },
  { max: 15, color: palRgb('graphite50'), label: '10–15 %' },
  { max: Infinity, color: palRgb('graphite75'), label: '> 15 %' },
];

/** Höhenstufen (Datenfarben 02.12.2026): Salbei-Verlauf, tief hell → hoch dunkel, gleichmäßige Schritte */
const RAMP: [number, number, number][] = [
  palRgb('terrain1'),
  palRgb('terrain2'),
  palRgb('terrain3'),
  palRgb('terrain4'),
  palRgb('terrain5'),
];
export const elevationColor = (t: number): [number, number, number] => {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const k = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - k;
  return [0, 1, 2].map((c) => Math.round(RAMP[k][c] + (RAMP[k + 1][c] - RAMP[k][c]) * f)) as [number, number, number];
};
export const ELEVATION_RAMP_CSS = `linear-gradient(90deg, ${RAMP.map((c) => `rgb(${c.join(',')})`).join(', ')})`;

/** Lay the analysis over a base-map canvas (same bounds). Returns a new canvas. */
export function overlayTerrain(base: HTMLCanvasElement, d: Dem, mode: TerrainMode, alpha = 0.6): HTMLCanvasElement {
  // abgeleitete Analysen legt terrainAnalysis.ts (drawAnalysis) eigens darüber
  if (mode !== 'elevation' && mode !== 'slope') return base;
  const over = document.createElement('canvas');
  over.width = d.width;
  over.height = d.height;
  const octx = over.getContext('2d')!;
  const img = octx.createImageData(d.width, d.height);
  const span = Math.max(0.5, d.max - d.min);
  for (let j = 0; j < d.height; j++)
    for (let i = 0; i < d.width; i++) {
      const k = j * d.width + i;
      let c: [number, number, number];
      if (mode === 'elevation') c = elevationColor((d.heights[k] - d.min) / span);
      else {
        const s = slopeAt(d, i, j);
        c = (SLOPE_CLASSES.find((x) => s <= x.max) ?? SLOPE_CLASSES[SLOPE_CLASSES.length - 1]).color;
      }
      img.data[k * 4] = c[0];
      img.data[k * 4 + 1] = c[1];
      img.data[k * 4 + 2] = c[2];
      img.data[k * 4 + 3] = 255;
    }
  octx.putImageData(img, 0, 0);
  const out = document.createElement('canvas');
  out.width = base.width;
  out.height = base.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(base, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(over, 0, 0, out.width, out.height);
  ctx.globalAlpha = 1;
  return out;
}

export interface SiteTerrain {
  min: number;
  max: number;
  mean: number;
  meanSlope: number;
  maxSlope: number;
}

/**
 * Elevation and slope within a polygon (local metres). `toLonLat` converts local → [lon, lat].
 * Pixel centres inside the polygon are sampled.
 */
export function siteTerrain(d: Dem, poly: Point2[], toLonLat: (p: Point2) => [number, number]): SiteTerrain | null {
  if (poly.length < 3) return null;
  const ll = poly.map(toLonLat);
  const [w, s, e, n] = d.bounds;
  const lonAt = (i: number) => w + ((i + 0.5) / d.width) * (e - w);
  // y: mercator rows → latitude by linear interpolation is accurate enough over a few hundred metres
  const latAt = (j: number) => n - ((j + 0.5) / d.height) * (n - s);
  const minLon = Math.min(...ll.map((p) => p[0]));
  const maxLon = Math.max(...ll.map((p) => p[0]));
  const minLat = Math.min(...ll.map((p) => p[1]));
  const maxLat = Math.max(...ll.map((p) => p[1]));
  const inside = (x: number, y: number) => {
    let c = false;
    for (let a = 0, b = ll.length - 1; a < ll.length; b = a++) {
      const [xa, ya] = ll[a];
      const [xb, yb] = ll[b];
      if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) c = !c;
    }
    return c;
  };
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumS = 0;
  let maxS = 0;
  let n0 = 0;
  const i0 = Math.max(0, Math.floor(((minLon - w) / (e - w)) * d.width) - 1);
  const i1 = Math.min(d.width - 1, Math.ceil(((maxLon - w) / (e - w)) * d.width) + 1);
  const j0 = Math.max(0, Math.floor(((n - maxLat) / (n - s)) * d.height) - 1);
  const j1 = Math.min(d.height - 1, Math.ceil(((n - minLat) / (n - s)) * d.height) + 1);
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      if (!inside(lonAt(i), latAt(j))) continue;
      const h = d.heights[j * d.width + i];
      const sl = slopeAt(d, i, j);
      min = Math.min(min, h);
      max = Math.max(max, h);
      sum += h;
      sumS += sl;
      maxS = Math.max(maxS, sl);
      n0++;
    }
  if (!n0) return null;
  return { min, max, mean: sum / n0, meanSlope: sumS / n0, maxSlope: maxS };
}
