// Individual trees detected from a vegetation / canopy height raster (free sources only):
//  - regional laser-scan nDOM (normalised surface model = surface − terrain, 0.5 m): NRW (WCS, dl-de/zero-2-0),
//  - worldwide fallback: Meta / WRI "High Resolution Canopy Height Maps" v1 (≈ 1 m, CC BY 4.0, AWS Open Data,
//    one Cloud-Optimised GeoTIFF per z9 quadkey in Web Mercator, uint8 metres).
// Method: building footprints masked out (nDOM also contains roofs), light smoothing, local maxima with a
// height-dependent window = tree tops, crown diameter from 8 rays (stop at half the top height or when rising
// into a neighbouring crown), flat tops (roofs, walls) rejected, non-maximum suppression between close tops.
import { fromArrayBuffer, fromUrl } from 'geotiff';
import type { ContextBuilding } from './contextBuilder.js';

type Bounds = [number, number, number, number];
export interface CanopyTree {
  position: [number, number];
  height: number;
  crownDiameter: number;
}

/** height raster on a regular grid; `toLonLat` maps pixel centres (fractional pixel coords) */
export interface HeightGrid {
  data: Float32Array;
  w: number;
  h: number;
  /** ground size of one pixel [m] */
  px: number;
  toLonLat: (x: number, y: number) => [number, number];
  toPixel: (lon: number, lat: number) => [number, number];
}

const UA = 'plotra/1.0 (context trees)';
const MIN_HEIGHT = 3;
const MAX_HEIGHT = 50;

/* ---------------- projections ---------------- */

const R = 6378137;
const D = Math.PI / 180;
const merc = (lon: number, lat: number): [number, number] => [R * lon * D, R * Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2))];
const unmerc = (x: number, y: number): [number, number] => [x / R / D, Math.atan(Math.sinh(y / R)) / D];

// UTM (GRS80 ≈ WGS84 at this precision), zone 32 for ETRS89 / UTM32 (EPSG:25832)
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;
function utmForward(lon: number, lat: number, zone = 32): [number, number] {
  const l0 = (zone * 6 - 183) * D;
  const p = lat * D;
  const N = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const T = Math.tan(p) ** 2;
  const C = EP2 * Math.cos(p) ** 2;
  const a = Math.cos(p) * (lon * D - l0);
  const M = A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * p - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * E2 ** 3) / 3072) * Math.sin(6 * p));
  const x = K0 * N * (a + ((1 - T + C) * a ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * EP2) * a ** 5) / 120) + 500000;
  const y = K0 * (M + N * Math.tan(p) * (a ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * a ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * EP2) * a ** 6) / 720));
  return [x, y];
}
function utmInverse(x: number, y: number, zone = 32): [number, number] {
  const l0 = (zone * 6 - 183) * D;
  const M = y / K0;
  const mu = M / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(p1) ** 2);
  const T1 = Math.tan(p1) ** 2;
  const C1 = EP2 * Math.cos(p1) ** 2;
  const R1 = (A * (1 - E2)) / (1 - E2 * Math.sin(p1) ** 2) ** 1.5;
  const d = (x - 500000) / (N1 * K0);
  const lat = p1 - ((N1 * Math.tan(p1)) / R1) * (d ** 2 / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * EP2) * d ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * EP2 - 3 * C1 ** 2) * d ** 6) / 720);
  const lon = l0 + (d - ((1 + 2 * T1 + C1) * d ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * EP2 + 24 * T1 ** 2) * d ** 5) / 120) / Math.cos(p1);
  return [lon / D, lat / D];
}
export const _utm = { utmForward, utmInverse };

/* ---------------- sources ---------------- */

interface CanopySource {
  id: 'lidar' | 'canopy';
  label: string;
  /** rough WGS84 coverage; the service decides the rest */
  coverage: Bounds;
  load: (b: Bounds, fetchFn: typeof fetch) => Promise<HeightGrid[]>;
}

/** WCS 2.0 GetCoverage in EPSG:25832, split into ≤ 2 km requests (NRW limit: 4000 × 4000 px at 0.5 m) */
const wcsUtm32 = (endpoint: string, coverageId: string, res: number) => async (b: Bounds, fetchFn: typeof fetch): Promise<HeightGrid[]> => {
  const corners = [utmForward(b[0], b[1]), utmForward(b[2], b[1]), utmForward(b[0], b[3]), utmForward(b[2], b[3])];
  const x0 = Math.floor(Math.min(...corners.map((c) => c[0])));
  const x1 = Math.ceil(Math.max(...corners.map((c) => c[0])));
  const y0 = Math.floor(Math.min(...corners.map((c) => c[1])));
  const y1 = Math.ceil(Math.max(...corners.map((c) => c[1])));
  const STEP = 1900;
  const jobs: Promise<HeightGrid | null>[] = [];
  for (let tx = x0; tx < x1; tx += STEP) {
    for (let ty = y0; ty < y1; ty += STEP) {
      const ex = Math.min(tx + STEP, x1);
      const ey = Math.min(ty + STEP, y1);
      jobs.push(
        (async () => {
          const url = `${endpoint}?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=${coverageId}&FORMAT=image/tiff&SUBSET=x(${tx},${ex})&SUBSET=y(${ty},${ey})`;
          const r = await fetchFn(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45_000) });
          if (!r.ok || !(r.headers.get('content-type') ?? '').includes('tiff')) return null;
          const img = await (await fromArrayBuffer(await r.arrayBuffer())).getImage();
          const [band] = (await img.readRasters()) as unknown as Float32Array[];
          const [bx0, , , by1] = img.getBoundingBox();
          const rx = (ex - tx) / img.getWidth() || res;
          const ry = (ey - ty) / img.getHeight() || res;
          const nd = img.getGDALNoData();
          const data = Float32Array.from(band!, (v) => (Number.isFinite(v) && v !== nd && v > 0 ? v : 0));
          return {
            data,
            w: img.getWidth(),
            h: img.getHeight(),
            px: (rx + ry) / 2,
            toLonLat: (x: number, y: number) => utmInverse(bx0! + (x + 0.5) * rx, by1! - (y + 0.5) * ry),
            toPixel: (lon: number, lat: number): [number, number] => {
              const [ux, uy] = utmForward(lon, lat);
              return [(ux - bx0!) / rx - 0.5, (by1! - uy) / ry - 0.5];
            },
          };
        })().catch(() => null),
      );
    }
  }
  return (await Promise.all(jobs)).filter((g): g is HeightGrid => !!g);
};

const META_CHM = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm';
const quadkey = (x: number, y: number, z: number) => {
  let q = '';
  for (let i = z; i > 0; i--) q += String((x & (1 << (i - 1)) ? 1 : 0) + (y & (1 << (i - 1)) ? 2 : 0));
  return q;
};
const tx = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const ty = (lat: number, z: number) => {
  const r = lat * D;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

async function metaChm(b: Bounds): Promise<HeightGrid[]> {
  const Z = 9;
  const jobs: Promise<HeightGrid | null>[] = [];
  for (let x = tx(b[0], Z); x <= tx(b[2], Z); x++) {
    for (let y = ty(b[3], Z); y <= ty(b[1], Z); y++) {
      jobs.push(
        (async () => {
          const tiff = await fromUrl(`${META_CHM}/${quadkey(x, y, Z)}.tif`, { headers: { 'User-Agent': UA } } as never);
          const img = await tiff.getImage();
          const [gx0, , , gy1] = img.getBoundingBox();
          const [rx, ryNeg] = img.getResolution();
          const ry = Math.abs(ryNeg!);
          const [mx0, my0] = merc(b[0], b[1]);
          const [mx1, my1] = merc(b[2], b[3]);
          const win = [
            Math.max(0, Math.floor((mx0 - gx0!) / rx!)),
            Math.max(0, Math.floor((gy1! - my1) / ry)),
            Math.min(img.getWidth(), Math.ceil((mx1 - gx0!) / rx!)),
            Math.min(img.getHeight(), Math.ceil((gy1! - my0) / ry)),
          ] as [number, number, number, number];
          if (win[2] <= win[0] || win[3] <= win[1]) return null;
          const [band] = (await img.readRasters({ window: win })) as unknown as Uint8Array[];
          const ox = gx0! + win[0] * rx!;
          const oy = gy1! - win[1] * ry;
          const lat0 = (b[1] + b[3]) / 2;
          return {
            // 255 = no data
            data: Float32Array.from(band!, (v) => (v >= 255 ? 0 : v)),
            w: win[2] - win[0],
            h: win[3] - win[1],
            px: rx! * Math.cos(lat0 * D),
            toLonLat: (px: number, py: number) => unmerc(ox + (px + 0.5) * rx!, oy - (py + 0.5) * ry),
            toPixel: (lon: number, lat: number): [number, number] => {
              const [mx, my] = merc(lon, lat);
              return [(mx - ox) / rx! - 0.5, (oy - my) / ry - 0.5];
            },
          };
        })().catch(() => null),
      );
    }
  }
  return (await Promise.all(jobs)).filter((g): g is HeightGrid => !!g);
}

export const CANOPY_SOURCES: CanopySource[] = [
  {
    id: 'lidar',
    label: 'Geobasis NRW – nDOM 0.5 m (laser scan, dl-de/zero-2-0)',
    coverage: [5.86, 50.32, 9.47, 52.54],
    load: wcsUtm32('https://www.wcs.nrw.de/geobasis/wcs_nw_ndom', 'nw_ndom', 0.5),
  },
  {
    id: 'canopy',
    label: 'Meta & WRI – High Resolution Canopy Height Maps (CC BY 4.0)',
    coverage: [-180, -60, 180, 75],
    load: (b) => metaChm(b),
  },
];

/* ---------------- detection ---------------- */

export function maskFootprints(g: HeightGrid, buildings: ContextBuilding[], bufferM: number) {
  const mask = new Uint8Array(g.w * g.h);
  for (const bd of buildings) {
    for (const part of bd.parts) {
      for (const poly of part.footprints) {
        const ring = (poly[0] ?? []).map(([lon, lat]) => g.toPixel(lon!, lat!));
        if (ring.length < 3) continue;
        const ys = ring.map((p) => p[1]);
        const yA = Math.max(0, Math.floor(Math.min(...ys)));
        const yB = Math.min(g.h - 1, Math.ceil(Math.max(...ys)));
        for (let y = yA; y <= yB; y++) {
          const xs: number[] = [];
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i]!;
            const [xj, yj] = ring[j]!;
            if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
          }
          xs.sort((a, c) => a - c);
          for (let k = 0; k + 1 < xs.length; k += 2) {
            for (let x = Math.max(0, Math.ceil(xs[k]!)); x <= Math.min(g.w - 1, Math.floor(xs[k + 1]!)); x++) mask[y * g.w + x] = 1;
          }
        }
      }
    }
  }
  // dilate by the buffer (roof overhangs, footprint offsets)
  const r = Math.round(bufferM / g.px);
  if (r > 0) {
    const src = mask.slice();
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        if (!src[y * g.w + x]) continue;
        for (let dy = -r; dy <= r; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= g.h) continue;
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < g.w) mask[yy * g.w + xx] = 1;
          }
        }
      }
    }
  }
  for (let i = 0; i < mask.length; i++) if (mask[i]) g.data[i] = 0;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  if (r < 1) return src.slice();
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++, n++) s += src[y * w + k]!;
      tmp[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++, n++) s += tmp[k * w + x]!;
      out[y * w + x] = s / n;
    }
  }
  return out;
}

const RAYS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);

/** tree tops in one height grid (pixel coordinates are converted to lon/lat) */
/** detection parameters: laser scans are sharp (0.5 m), the canopy map is smooth and quantised to whole metres */
export interface DetectOptions {
  blurM: number;
  /** how many of 8 directions must fall off by > 0.25 m within `probeM` */
  drops: number;
  probeM: number;
}
export const LIDAR_OPTS: DetectOptions = { blurM: 0.6, drops: 7, probeM: 2.5 };
export const MAP_OPTS: DetectOptions = { blurM: 1.5, drops: 6, probeM: 3 };

export function detectTrees(g: HeightGrid, b: Bounds, o: DetectOptions = LIDAR_OPTS): CanopyTree[] {
  const { w, h, px } = g;
  const s = boxBlur(g.data, w, h, Math.round(o.blurM / px));
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : s[y * w + x]!);
  const tops: CanopyTree[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const v = s[y * w + x]!;
      if (v < MIN_HEIGHT || v > MAX_HEIGHT) continue;
      // window grows with height: small trees close together, large crowns further apart
      const rw = Math.max(1, Math.round(Math.min(4, Math.max(1.5, 1 + 0.12 * v)) / px));
      let isMax = true;
      for (let dy = -rw; dy <= rw && isMax; dy++) {
        for (let dx = -rw; dx <= rw; dx++) {
          if ((!dx && !dy) || dx * dx + dy * dy > rw * rw) continue;
          const u = at(x + dx, y + dy);
          // ties: only the first pixel of a plateau (in scan order) counts
          if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) {
            isMax = false;
            break;
          }
        }
      }
      if (!isMax) continue;
      // crown: 8 rays until half the top height, a rise into a neighbour crown, or 10 m
      const lens: number[] = [];
      let drops = 0;
      const probe = Math.max(1, Math.round(o.probeM / px));
      for (const [cx, cy] of RAYS) {
        let prev = v;
        let len = 0;
        for (let k = 1; k * px <= 10; k++) {
          const u = at(Math.round(x + cx * k), Math.round(y + cy * k));
          if (u < v * 0.5 || u > prev + 0.4) break;
          prev = Math.min(prev, u);
          len = k * px;
        }
        lens.push(len);
        if (at(Math.round(x + cx * probe), Math.round(y + cy * probe)) < v - 0.25) drops++;
      }
      // flat tops (roofs, walls, noise walls) do not fall off in (nearly) all directions
      if (drops < o.drops) continue;
      const crown = 2 * (lens.reduce((a, c) => a + c, 0) / lens.length);
      // lamp posts, signs and noise have (almost) no crown
      if (crown < 2.5) continue;
      // height: unsmoothed maximum around the top
      let raw = v;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) raw = Math.max(raw, g.data[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))]!);
      const [lon, lat] = g.toLonLat(x, y);
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      // merged neighbouring crowns would otherwise give very wide, flat trees: crown ≤ 1.1 × height
      tops.push({ position: [lon, lat], height: Math.round(Math.min(raw, MAX_HEIGHT) * 10) / 10, crownDiameter: Math.round(Math.min(Math.max(crown, 2), 20, Math.max(3, 1.1 * raw)) * 10) / 10 });
    }
  }
  return tops;
}

const metres = (a: [number, number], c: [number, number]) => Math.hypot((a[0] - c[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - c[1]) * 110540);

/** tallest first; drop tops that sit inside the crown of an already accepted tree */
export function suppress(trees: CanopyTree[]): CanopyTree[] {
  const CELL = 10;
  const cellOf = (p: [number, number]) => [Math.floor((p[0] * 111320 * Math.cos((p[1] * Math.PI) / 180)) / CELL), Math.floor((p[1] * 110540) / CELL)] as const;
  const grid = new Map<string, CanopyTree[]>();
  const out: CanopyTree[] = [];
  for (const t of [...trees].sort((a, c) => c.height - a.height)) {
    const [kx, ky] = cellOf(t.position);
    let ok = true;
    for (let dx = -2; dx <= 2 && ok; dx++) {
      for (let dy = -2; dy <= 2 && ok; dy++) {
        for (const o of grid.get(`${kx + dx}:${ky + dy}`) ?? []) {
          if (metres(o.position, t.position) < Math.max(2, 0.35 * (o.crownDiameter + t.crownDiameter))) {
            ok = false;
            break;
          }
        }
      }
    }
    if (!ok) continue;
    out.push(t);
    const k = `${kx}:${ky}`;
    grid.set(k, [...(grid.get(k) ?? []), t]);
  }
  return out;
}

/** trees of the best available canopy source for the bounds (regional laser scan first, then worldwide map) */
export async function canopyTrees(b: Bounds, buildings: ContextBuilding[], fetchFn: typeof fetch = fetch, sources = CANOPY_SOURCES): Promise<{ trees: CanopyTree[]; source: CanopySource | null }> {
  // bigger areas would take minutes; context areas are a few hundred metres
  if (metres([b[0], b[1]], [b[2], b[3]]) > 6000) return { trees: [], source: null };
  for (const src of sources) {
    const c = src.coverage;
    if (b[0] < c[0] || b[2] > c[2] || b[1] < c[1] || b[3] > c[3]) continue;
    try {
      const grids = await src.load(b, fetchFn);
      if (!grids.length) continue;
      const raw = grids.flatMap((g) => {
        maskFootprints(g, buildings, src.id === 'lidar' ? 1.5 : 1);
        return detectTrees(g, b, src.id === 'lidar' ? LIDAR_OPTS : MAP_OPTS);
      });
      const trees = suppress(raw);
      if (trees.length) return { trees, source: src };
      // a working source with no trees is a valid answer (e.g. dense city centre)
      if (grids.some((g) => g.data.some((v) => v > 0))) return { trees: [], source: src };
    } catch {
      /* try the next source */
    }
  }
  return { trees: [], source: null };
}
