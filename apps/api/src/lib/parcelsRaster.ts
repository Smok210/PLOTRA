// Bayern: parcels derived from the open ALKIS-Parzellarkarte (LDBV, CC BY 4.0, WMS layer by_alkis_parzellarkarte_farbe).
// Bavaria sells parcel vectors (FS-BY 56 000 €/year, ALKIS 1,80 € per parcel, 2026); the map image is open. So the image is
// turned back into polygons here:
//
// 1. The colour map is fetched in UTM 32 tiles (core 500 m + 100 m margin, 0.2 m per pixel). Parcel boundaries and building
//    outlines are thin black lines; areas are filled with the legend colours (buildings grey/red, actual use otherwise).
// 2. Pixels that are not dark are grouped into 4-connected regions (a 1-px line separates them even on diagonals).
// 3. Buildings are regions of their own because their outline is drawn as well. A building is merged into the yard (non-building,
//    non-traffic region) it shares clearly the most boundary with (at least twice the next one); otherwise it stays a parcel of its
//    own (it fills the parcel, or the image cannot tell which yard it belongs to). Slivers between a building outline and a parcel line are dropped.
// 4. Lines and text are absorbed by the neighbouring regions, the outlines are traced along pixel edges, simplified
//    (Douglas-Peucker 0.3 m) and converted to lon/lat. A parcel belongs to the tile whose core contains its centre.
//
// Limits: no Flurstücksnummer and no official area (the map shows house numbers only); the area is computed from the outline.
// A building that fills its own parcel and backs onto a neighbouring yard is merged into that yard; a large shared courtyard
// without parcel lines takes all buildings around it. Lines are drawn one pixel wide, so the outline is accurate
// to roughly ±0.2 m.

import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fromUtm, toUtm } from './lod2.js';
import type { Bbox, ParcelFeature } from './parcels.js';

export const BY_PARCEL_WMS = 'https://geoservices.bayern.de/od/wms/alkis/v1/parzellarkarte';
export const BY_PARCEL_LAYER = 'by_alkis_parzellarkarte_farbe';
export const BY_ATTRIBUTION = '© Bayerische Vermessungsverwaltung, CC BY 4.0 (Parzellarkarte, Umrisse daraus abgeleitet)';

/** tile layout in UTM 32 (m) */
export const TILE_CORE_M = 500;
export const TILE_MARGIN_M = 100;
export const TILE_RES_M = 0.2;
/** buildings below this size (m²) are always merged into the yard they touch most */
export const SMALL_BUILDING_M2 = 30;
/** version of the derivation; part of the disk cache path, raise it when the result changes */
export const BY_DERIVATION_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Legend colours (legende_alkis_parzellarkarte_farbe.png)            */
/* ------------------------------------------------------------------ */

interface ColourClass {
  rgb: [number, number, number];
  name: string;
  building?: boolean;
  traffic?: boolean;
  water?: boolean;
  /** public open space a building never belongs to */
  open?: boolean;
}

export const LEGEND: ColourClass[] = [
  { rgb: [0xb3, 0xb3, 0xb3], name: 'Wohngebäude', building: true },
  { rgb: [0xe6, 0xe6, 0xe6], name: 'Gebäude für Wirtschaft oder Gewerbe', building: true },
  { rgb: [0xf5, 0x85, 0x80], name: 'Gebäude für öffentliche Zwecke', building: true },
  { rgb: [0xfd, 0xe1, 0xe1], name: 'Wohnbaufläche, Fläche gemischter Nutzung' },
  { rgb: [0xf5, 0xf5, 0xf5], name: 'Industrie- und Gewerbefläche' },
  { rgb: [0xdc, 0xe6, 0xc2], name: 'Sport-, Freizeit- und Erholungsfläche' },
  { rgb: [0xff, 0xf8, 0xdc], name: 'Landwirtschaft' },
  { rgb: [0xf3, 0xf5, 0xcc], name: 'Landwirtschaft (Grünland)' },
  { rgb: [0xff, 0xff, 0xff], name: 'Straßenverkehr, Weg, Platz', traffic: true },
  { rgb: [0x96, 0xcf, 0xae], name: 'Wald' },
  // same colour for Gehölz and (not in the legend) pedestrian zones – buildings are not merged into it
  { rgb: [0xcf, 0xe8, 0xd9], name: 'Gehölz oder Fußgängerzone', open: true },
  { rgb: [0xaa, 0xdb, 0xf1], name: 'Fließgewässer', water: true },
  { rgb: [0xc0, 0xe8, 0xfa], name: 'Stehendes Gewässer', water: true },
  { rgb: [0xf8, 0xe5, 0xca], name: 'Sumpf' },
  { rgb: [0xf3, 0xe3, 0xca], name: 'Moor' },
  { rgb: [0xd2, 0xdd, 0xbb], name: 'Park, Campingplatz' }
];

const LINE = -1; // dark pixel (boundary line, outline, text)
const NONE = -2; // transparent (outside Bavaria / no data)

/** legend class of one pixel, LINE for dark pixels, NONE for transparent ones, LEGEND.length for unknown colours */
export function classify(r: number, g: number, b: number, a: number): number {
  if (a < 128) return NONE;
  if (Math.max(r, g, b) < 128) return LINE;
  let best = LEGEND.length;
  let bestD = 30;
  for (let i = 0; i < LEGEND.length; i++) {
    const [lr, lg, lb] = LEGEND[i].rgb;
    const d = Math.abs(r - lr) + Math.abs(g - lg) + Math.abs(b - lb);
    if (d < bestD) (bestD = d), (best = i);
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Vectorising one tile                                               */
/* ------------------------------------------------------------------ */

export interface RasterTile {
  rgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  /** UTM 32 of the image's upper left corner (m) */
  x0: number;
  yTop: number;
  /** metres per pixel */
  res: number;
}

export interface DerivedParcel {
  /** outer ring + holes per polygon, UTM 32 (m), closed */
  polygons: number[][][][];
  /** centre of the pixels (UTM 32) */
  centre: [number, number];
  areaM2: number;
  /** uses by share, largest first */
  uses: string[];
  /** the parcel reaches the image edge (cut off) */
  partial: boolean;
}

/**
 * Turn one colour-map image into parcels (UTM 32). `core` (pixel box [x0, y0, x1, y1]) cuts parcels that reach the image edge
 * to that box, so that neighbouring tiles contribute adjoining pieces of large parcels (streets, fields) instead of losing them.
 */
export function vectorizeTile(t: RasterTile, core?: [number, number, number, number]): DerivedParcel[] {
  const { width: W, height: H, res } = t;
  const N = W * H;
  const K = LEGEND.length + 1;
  const cls = new Int16Array(N);
  const seen = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    const key = ((t.rgba[i * 4] << 24) | (t.rgba[i * 4 + 1] << 16) | (t.rgba[i * 4 + 2] << 8) | t.rgba[i * 4 + 3]) >>> 0;
    let c = seen.get(key);
    if (c === undefined) seen.set(key, (c = classify(t.rgba[i * 4], t.rgba[i * 4 + 1], t.rgba[i * 4 + 2], t.rgba[i * 4 + 3])));
    cls[i] = c;
  }

  // 1. 4-connected regions of non-dark, non-transparent pixels
  const reg = new Int32Array(N).fill(-1);
  const regions: { px: number; hist: Int32Array; edge: boolean }[] = [];
  const stack = new Int32Array(N);
  for (let s0 = 0; s0 < N; s0++) {
    if (cls[s0] < 0 || reg[s0] >= 0) continue;
    const id = regions.length;
    const r = { px: 0, hist: new Int32Array(K), edge: false };
    regions.push(r);
    reg[s0] = id;
    let sp = 0;
    stack[sp++] = s0;
    while (sp) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p / W) | 0;
      r.px++;
      r.hist[cls[p]]++;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) r.edge = true;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) {
        if (q < 0) continue;
        const c = cls[q];
        if (c === NONE) r.edge = true; // end of the Bavarian data
        else if (c >= 0 && reg[q] < 0) (reg[q] = id), (stack[sp++] = q);
      }
    }
  }

  // tiny regions (letters, symbols, line artefacts) and slivers between a building outline and a parcel line (narrower than
  // 0.6 m: pixels per boundary pixel below 1.5) are treated like lines
  const minPx = Math.max(4, Math.round(1 / (res * res)));
  const boundaryPx = new Int32Array(regions.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const r = reg[p];
      if (r < 0) continue;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || reg[p - 1] !== r || reg[p + 1] !== r || reg[p - W] !== r || reg[p + W] !== r) boundaryPx[r]++;
    }
  const sliverPx = Math.max(1.5, 0.3 / res);
  regions.forEach((r, i) => {
    if (r.px >= minPx && !r.edge && r.px / Math.max(1, boundaryPx[i]) < sliverPx) r.px = 0;
  });
  for (let i = 0; i < N; i++) if (reg[i] >= 0 && regions[reg[i]].px < minPx) reg[i] = -1;

  const major = regions.map((r) => {
    let best = LEGEND.length;
    let n = 0;
    for (let c = 0; c < LEGEND.length; c++) if (r.hist[c] > n) (best = c), (n = r.hist[c]);
    return best;
  });
  const isBuilding = (r: number) => LEGEND[major[r]]?.building === true;
  const isTraffic = (r: number) => LEGEND[major[r]]?.traffic === true;
  const isWater = (r: number) => LEGEND[major[r]]?.water === true || LEGEND[major[r]]?.open === true;

  // 2. shared boundary length between regions across lines (pixels on both sides of a 1–2 px line)
  const shared = new Map<number, Map<number, number>>();
  const addShared = (a: number, b: number) => {
    if (a < 0 || b < 0 || a === b) return;
    for (const [u, v] of [[a, b], [b, a]]) {
      let m = shared.get(u);
      if (!m) shared.set(u, (m = new Map()));
      m.set(v, (m.get(v) ?? 0) + 1);
    }
  };
  for (let y = 1; y < H - 2; y++)
    for (let x = 1; x < W - 2; x++) {
      const p = y * W + x;
      if (reg[p] >= 0) continue;
      addShared(reg[p - 1], reg[p + 1] >= 0 ? reg[p + 1] : reg[p + 2]);
      addShared(reg[p - W], reg[p + W] >= 0 ? reg[p + W] : reg[p + 2 * W]);
    }

  // 3. merge each building into its yard (union-find): the adjoining open area (yard) with the longest common boundary, if that
  // is at least twice as long as the boundary with the next yard. A building between two yards of similar contact, or one that
  // only touches streets and other buildings, stays a parcel of its own – the image cannot tell which side it belongs to.
  const parent = regions.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const minSharedPx = Math.round(2 / res); // at least 2 m of common boundary
  for (let r = 0; r < regions.length; r++) {
    if (regions[r].px < minPx || !isBuilding(r)) continue;
    const yards = [...(shared.get(r) ?? [])].filter(([n, len]) => len >= minSharedPx && regions[n].px >= minPx && !isBuilding(n) && !isTraffic(n) && !isWater(n));
    yards.sort((a, b) => b[1] - a[1]);
    // small buildings (garages, sheds on the boundary) always go to the yard they touch most
    const small = regions[r].px * res * res < SMALL_BUILDING_M2;
    if (yards.length && (yards.length === 1 || small || yards[0][1] >= 2 * yards[1][1])) parent[find(r)] = find(yards[0][0]);
  }

  // 4. groups: absorb lines into neighbouring regions (a few passes from both sides)
  const grp = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++) if (reg[i] >= 0) grp[i] = find(reg[i]);
  for (let pass = 0; pass < 3; pass++) {
    const next = grp.slice();
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (grp[p] >= 0 || cls[p] === NONE) continue;
        let n = -1;
        if (x > 0 && grp[p - 1] >= 0) n = grp[p - 1];
        else if (y > 0 && grp[p - W] >= 0) n = grp[p - W];
        else if (x < W - 1 && grp[p + 1] >= 0) n = grp[p + 1];
        else if (y < H - 1 && grp[p + W] >= 0) n = grp[p + W];
        if (n >= 0) next[p] = n;
      }
    grp.set(next);
  }

  // parcels reaching the image edge are cut to the core box
  const edgeGroup = new Set<number>();
  regions.forEach((r, i) => r.px >= minPx && r.edge && edgeGroup.add(find(i)));
  if (core) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (grp[p] >= 0 && edgeGroup.has(grp[p]) && (x < core[0] || x >= core[2] || y < core[1] || y >= core[3])) grp[p] = -1;
      }
  }

  // group statistics: uses from the regions (lines excluded), size and centre from the final pixels
  const stats = new Map<number, { px: number; sx: number; sy: number; uses: Int32Array; buildingUses: Int32Array }>();
  regions.forEach((r, i) => {
    if (r.px < minPx) return;
    const g = find(i);
    let st = stats.get(g);
    if (!st) stats.set(g, (st = { px: 0, sx: 0, sy: 0, uses: new Int32Array(K), buildingUses: new Int32Array(K) }));
    if (isBuilding(i)) st.buildingUses[major[i]] += r.px;
    else for (let c = 0; c < LEGEND.length; c++) if (!LEGEND[c].building) st.uses[c] += r.hist[c];
  });
  for (let p = 0; p < N; p++) {
    const st = grp[p] >= 0 ? stats.get(grp[p]) : undefined;
    if (!st) continue;
    st.px++;
    st.sx += p % W;
    st.sy += (p / W) | 0;
  }

  // 5. outlines along pixel edges
  const rings = traceRings(grp, W, H);
  const out: DerivedParcel[] = [];
  const toUtmXY = (vx: number, vy: number) => [round2(t.x0 + vx * res), round2(t.yTop - vy * res)];
  for (const [g, st] of stats) {
    const own = rings.get(g);
    if (!own || !st.px) continue;
    const tol = 1.5; // pixels (0.3 m)
    const simplified = own.map((r) => simplifyRing(r, tol)).filter((r) => r.length >= 4);
    // outer rings have positive area in this orientation (see traceRings), holes negative
    const outers = simplified.filter((r) => ringArea(r) > 0);
    const holes = simplified.filter((r) => ringArea(r) < 0 && -ringArea(r) * res * res >= 1);
    if (!outers.length) continue;
    const polygons = outers.map((o) => [o, ...holes.filter((h) => pointInRing(h[0][0] + 0.5, h[0][1] + 0.5, o) || pointInRing(h[0][0], h[0][1], o))]);
    const areaM2 = polygons.reduce((s, [o, ...hs]) => s + ringArea(o) - hs.reduce((a, h) => a - ringArea(h), 0), 0) * res * res;
    if (areaM2 < 1) continue;
    out.push({
      polygons: polygons.map((poly) => poly.map((r) => r.map(([vx, vy]) => toUtmXY(vx, vy)))),
      centre: [t.x0 + (st.sx / st.px + 0.5) * res, t.yTop - (st.sy / st.px + 0.5) * res],
      areaM2: Math.round(areaM2 * 10) / 10,
      uses: usesOf(st.uses, st.buildingUses),
      partial: edgeGroup.has(g)
    });
  }
  return out;
}

function usesOf(uses: Int32Array, buildingUses: Int32Array): string[] {
  const total = uses.reduce((a, b) => a + b, 0);
  if (total > 0) {
    return [...uses]
      .map((k, c) => [c, k] as const)
      .filter(([, k]) => k > 0 && k / total >= 0.05)
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => LEGEND[c].name);
  }
  // parcel filled by its building: only a public building says something about the use
  let b = -1;
  for (let c = 0; c < buildingUses.length; c++) if (buildingUses[c] > (b >= 0 ? buildingUses[b] : 0)) b = c;
  if (b >= 0 && LEGEND[b]?.name === 'Gebäude für öffentliche Zwecke') return ['Fläche besonderer funktionaler Prägung'];
  return [];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Closed rings of every group along pixel edges (vertex grid (W+1)×(H+1), y down). Each pixel side between two groups is a
 * directed edge with its pixel on the left; at a vertex an edge leaves in one of four directions (0 = −x, 1 = +y, 2 = +x,
 * 3 = −y), and that direction identifies the pixel – so one bit per vertex and direction is enough to chain the rings.
 */
export function traceRings(grp: Int32Array, W: number, H: number): Map<number, number[][][]> {
  const VW = W + 1;
  const bits = new Uint8Array(VW * (H + 1));
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : grp[y * W + x]);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const g = grp[y * W + x];
      if (g < 0) continue;
      if (at(x, y - 1) !== g) bits[y * VW + x + 1] |= 1; // top side, leaving (x+1, y) towards −x
      if (at(x - 1, y) !== g) bits[y * VW + x] |= 2; // left side, leaving (x, y) towards +y
      if (at(x, y + 1) !== g) bits[(y + 1) * VW + x] |= 4; // bottom side, leaving (x, y+1) towards +x
      if (at(x + 1, y) !== g) bits[(y + 1) * VW + x + 1] |= 8; // right side, leaving (x+1, y+1) towards −y
    }
  const DX = [-1, 0, 1, 0];
  const DY = [0, 1, 0, -1];
  // pixel of an edge leaving vertex (vx, vy) in direction d
  const pixelOf = (vx: number, vy: number, d: number) => (d === 0 ? at(vx - 1, vy) : d === 1 ? at(vx, vy) : d === 2 ? at(vx, vy - 1) : at(vx - 1, vy - 1));
  const out = new Map<number, number[][][]>();
  for (let v = 0; v < bits.length; v++) {
    while (bits[v]) {
      const d0 = 31 - Math.clz32(bits[v] & -bits[v]);
      const vx0 = v % VW;
      const vy0 = (v / VW) | 0;
      const g = pixelOf(vx0, vy0, d0);
      const ring: number[][] = [[vx0, vy0]];
      let vx = vx0;
      let vy = vy0;
      let d = d0;
      for (let guard = 0; guard < 8_000_000; guard++) {
        bits[vy * VW + vx] &= ~(1 << d);
        vx += DX[d];
        vy += DY[d];
        if (vx === vx0 && vy === vy0) break;
        // next edge of the same group: turn left, straight on, turn right
        const here = bits[vy * VW + vx];
        let nd = -1;
        for (const c of [(d + 3) % 4, d, (d + 1) % 4]) if (here & (1 << c) && pixelOf(vx, vy, c) === g) { nd = c; break; }
        if (nd < 0) break;
        if (nd !== d) ring.push([vx, vy]);
        d = nd;
      }
      if (vx === vx0 && vy === vy0 && ring.length >= 3) {
        ring.push([vx0, vy0]);
        let list = out.get(g);
        if (!list) out.set(g, (list = []));
        list.push(ring);
      }
    }
  }
  return out;
}

/** area in pixel units, positive for outer rings of traceRings and negative for holes (their shoelace sign in y-down coordinates is the opposite) */
export function ringArea(r: number[][]): number {
  let a = 0;
  for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return -a / 2;
}

function pointInRing(x: number, y: number, r: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Douglas-Peucker on a closed ring (split at the vertex farthest from the first) */
export function simplifyRing(ring: number[][], tol: number): number[][] {
  const pts = ring.slice(0, -1);
  if (pts.length < 4) return ring;
  let far = 0;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > farD) (farD = d), (far = i);
  }
  const a = dp(pts.slice(0, far + 1), tol);
  const b = dp([...pts.slice(far), pts[0]], tol);
  const res = [...a.slice(0, -1), ...b.slice(0, -1)];
  return res.length >= 3 ? [...res, [...res[0]]] : ring;
}

function dp(pts: number[][], tol: number): number[][] {
  if (pts.length <= 2) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let idx = 0;
  let max = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
    if (d > max) (max = d), (idx = i);
  }
  if (max <= tol) return [pts[0], pts[pts.length - 1]];
  const left = dp(pts.slice(0, idx + 1), tol);
  return [...left.slice(0, -1), ...dp(pts.slice(idx), tol)];
}

/* ------------------------------------------------------------------ */
/* Tiles, fetching, caching                                           */
/* ------------------------------------------------------------------ */

export type FetchBuffer = (url: string) => Promise<Buffer>;

export function tileUrl(ix: number, iy: number): string {
  const x0 = ix * TILE_CORE_M - TILE_MARGIN_M;
  const y0 = iy * TILE_CORE_M - TILE_MARGIN_M;
  const size = TILE_CORE_M + 2 * TILE_MARGIN_M;
  const px = Math.round(size / TILE_RES_M);
  return (
    `${BY_PARCEL_WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${BY_PARCEL_LAYER}&STYLES=&CRS=EPSG:25832` +
    `&BBOX=${x0},${y0},${x0 + size},${y0 + size}&WIDTH=${px}&HEIGHT=${px}&FORMAT=image/png&TRANSPARENT=true`
  );
}

/** UTM 32 tiles (index) covering a lon/lat bbox */
export function tilesFor(bbox: Bbox): [number, number][] {
  const [w, s, e, n] = bbox;
  const pts = [toUtm(w, s, 32), toUtm(w, n, 32), toUtm(e, s, 32), toUtm(e, n, 32)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const out: [number, number][] = [];
  for (let ix = Math.floor(Math.min(...xs) / TILE_CORE_M); ix <= Math.floor(Math.max(...xs) / TILE_CORE_M); ix++)
    for (let iy = Math.floor(Math.min(...ys) / TILE_CORE_M); iy <= Math.floor(Math.max(...ys) / TILE_CORE_M); iy++) out.push([ix, iy]);
  return out;
}

/** Parcels of one tile from its image: only those whose centre lies in the tile's core, as lon/lat features. */
export async function tileParcels(ix: number, iy: number, png: Buffer): Promise<ParcelFeature[]> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const size = TILE_CORE_M + 2 * TILE_MARGIN_M;
  const res = size / img.width;
  const x0 = ix * TILE_CORE_M - TILE_MARGIN_M;
  const yTop = iy * TILE_CORE_M - TILE_MARGIN_M + size;
  const m = Math.round(TILE_MARGIN_M / res);
  const corePx: [number, number, number, number] = [m, m, img.width - m, img.height - m];
  const parcels = vectorizeTile({ rgba: g.getImageData(0, 0, img.width, img.height).data, width: img.width, height: img.height, x0, yTop, res }, corePx);
  const core = [ix * TILE_CORE_M, iy * TILE_CORE_M, (ix + 1) * TILE_CORE_M, (iy + 1) * TILE_CORE_M];
  // complete parcels belong to the tile whose core holds their centre; cut pieces are already inside this core
  return parcels
    .filter((p) => p.partial || (p.centre[0] >= core[0] && p.centre[0] < core[2] && p.centre[1] >= core[1] && p.centre[1] < core[3]))
    .map((p) => toFeature(p));
}

function toFeature(p: DerivedParcel): ParcelFeature {
  const id = `${Math.round(p.centre[0])}_${Math.round(p.centre[1])}`;
  const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
  return {
    type: 'Feature',
    id: `de-by:${id}`,
    geometry: {
      type: 'MultiPolygon',
      coordinates: p.polygons.map((poly) =>
        poly.map((ring) =>
          ring.map(([x, y]) => {
            const [lon, lat] = fromUtm(x, y, 32);
            return [r7(lon), r7(lat)];
          })
        )
      )
    },
    properties: {
      provider: 'de-by',
      parcelId: `BY-${id}`,
      label: 'Flurstück ohne Nummer (aus Parzellarkarte abgeleitet)',
      area: p.areaM2,
      landUse: p.uses.length ? p.uses.join(', ') : undefined,
      derived: true,
      ...(p.partial ? { partial: true } : {})
    }
  };
}

const tileCache = new Map<string, { at: number; features: Promise<ParcelFeature[]> }>();
/** derived tiles are kept for 30 days (the cadastre changes slowly; the first derivation of a tile takes a few seconds) */
const TILE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const TILE_CACHE_MAX = 400;
const TILE_CONCURRENCY = 6;

let diskCacheDir: string | null = null;
/** directory for derived tiles (JSON per tile); null keeps them in memory only */
export function setBavarianCacheDir(dir: string | null): void {
  diskCacheDir = dir;
}

function readDisk(key: string): ParcelFeature[] | null {
  if (!diskCacheDir) return null;
  try {
    const file = path.join(diskCacheDir, `v${BY_DERIVATION_VERSION}`, `${key}.json`);
    if (Date.now() - fs.statSync(file).mtimeMs > TILE_CACHE_MS) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as ParcelFeature[];
  } catch {
    return null;
  }
}

function writeDisk(key: string, features: ParcelFeature[]): void {
  if (!diskCacheDir) return;
  try {
    const dir = path.join(diskCacheDir, `v${BY_DERIVATION_VERSION}`);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `${key}.json.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(features));
    fs.renameSync(tmp, path.join(dir, `${key}.json`));
  } catch {
    /* cache only */
  }
}

const defaultFetchBuffer: FetchBuffer = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'plotra/0.1' } });
  if (!res.ok) throw new Error(`Parzellarkarte responded ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('image')) throw new Error('Parzellarkarte: no image');
  return Buffer.from(await res.arrayBuffer());
};

/** Derived Bavarian parcels touching the bbox (tiles cached for a day). */
export async function bavarianParcels(bbox: Bbox, fetchBuffer: FetchBuffer = defaultFetchBuffer): Promise<ParcelFeature[]> {
  const tiles = tilesFor(bbox);
  const results: ParcelFeature[][] = new Array(tiles.length);
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const i = next++;
      const [ix, iy] = tiles[i];
      const key = `${ix}_${iy}`;
      let hit = tileCache.get(key);
      if (!hit || Date.now() - hit.at > TILE_CACHE_MS) {
        const disk = readDisk(key);
        hit = {
          at: Date.now(),
          features: disk
            ? Promise.resolve(disk)
            : fetchBuffer(tileUrl(ix, iy))
                .then((png) => tileParcels(ix, iy, png))
                .then((f) => (writeDisk(key, f), f))
        };
        tileCache.set(key, hit);
        hit.features.catch(() => tileCache.delete(key));
        if (tileCache.size > TILE_CACHE_MAX) tileCache.delete(tileCache.keys().next().value as string);
      }
      results[i] = await hit.features;
    }
  };
  await Promise.all(Array.from({ length: Math.min(TILE_CONCURRENCY, tiles.length) }, worker));
  const [w, s, e, n] = bbox;
  const all = results.flat();
  const complete = all.filter((f) => !f.properties.partial).map((f) => ({ f, b: bboxOf(f) }));
  return all.filter((f) => {
    const b = bboxOf(f);
    if (b[2] < w || b[0] > e || b[3] < s || b[1] > n) return false;
    // a piece cut at one tile's edge can be a parcel that another tile holds completely
    if (!f.properties.partial) return true;
    const inside = samplePoints(f).filter(([x, y]) => complete.some((c) => c.b[0] <= x && c.b[2] >= x && c.b[1] <= y && c.b[3] >= y && inMulti(x, y, c.f.geometry.coordinates)));
    return inside.length < 0.5 * Math.max(1, samplePoints(f).length);
  });
}

function bboxOf(f: ParcelFeature): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of f.geometry.coordinates) for (const [x, y] of poly[0]) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  return [x0, y0, x1, y1];
}

function inLonLatRing(x: number, y: number, r: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inMulti = (x: number, y: number, polys: number[][][][]) => polys.some((p) => inLonLatRing(x, y, p[0]) && !p.slice(1).some((h) => inLonLatRing(x, y, h)));

/** up to 8 × 8 grid points inside the feature */
function samplePoints(f: ParcelFeature): number[][] {
  const [x0, y0, x1, y1] = bboxOf(f);
  const pts: number[][] = [];
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      const x = x0 + ((i + 0.5) / 8) * (x1 - x0);
      const y = y0 + ((j + 0.5) / 8) * (y1 - y0);
      if (inMulti(x, y, f.geometry.coordinates)) pts.push([x, y]);
    }
  return pts;
}
