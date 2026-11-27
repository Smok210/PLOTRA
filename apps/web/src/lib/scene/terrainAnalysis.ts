// Abgeleitete Geländeanalysen als Bodenfärbung (Planimetric-Ideen, Gelände/Blau-Grün): TWI und HAND aus dem Höhenmodell,
// Oberflächenwärme aus der Landbedeckung, Blau-grünes Gerüst aus beidem plus OSM-Flächen. Laden, Zusammensetzen und Zeichnen
// liegen hier; die Rechnungen selbst sind reine Module in lib/analysis (getestet).
//
// Wo gerechnet wird: im Browser. Das Höhenmodell (AWS Terrarium) lädt die App ohnehin für Relief/Höhen/Neigung – die CSP lässt
// s3.amazonaws.com zu –, die Hydrologie braucht nur ein grobes Raster (≈ 10–15 m) mit Rand um die Projektgrenzen und ist in
// unter einer Sekunde gerechnet; so entsteht keine Serverlast und eigene geplante Gebäude fließen ohne Rundweg ein. Die
// Landbedeckung (ESA WorldCover, eigener S3-Speicher außerhalb der CSP) und OSM-Flächen holt der Server
// (GET /api/environment/landcover/:projectId) und gibt sie als kompaktes Raster weiter.
import { environmentApi } from '../api/endpoints';
import { BG, OSM_BIT, blueGreenFramework, type BlueGreenCategory } from '../analysis/blueGreen';
import { BLUE_GREEN_COLORS, HAND_COLORS, HEAT_COLORS, TWI_COLORS, hexRgb } from '../analysis/colors';
import { cellLonLat, cellSizeM, rasterizeLine, rasterizePolygon, resample, type GeoBounds, type GeoGrid, type LonLat } from '../analysis/geoGrid';
import { HEAT_CLASSES, heatClass, heatShares, surfaceHeat, type HeatClass } from '../analysis/heat';
import { analyseHydrology, coarsen, handClass, twiClass, type Hydrology } from '../analysis/hydrology';
import { PAL } from '../palette.gen';
import { loadDem } from './terrain';

export type AnalysisMode = 'twi' | 'hand' | 'heat' | 'bluegreen';
export const ANALYSIS_MODES: readonly AnalysisMode[] = ['twi', 'hand', 'heat', 'bluegreen'];
export const isAnalysisMode = (m: string): m is AnalysisMode => (ANALYSIS_MODES as readonly string[]).includes(m);

/** Antwort GET /api/environment/landcover/:projectId (wie LandcoverResponse des Servers) */
export interface LandcoverResponse {
  enabled: boolean;
  landcover: { w: number; h: number; bounds: GeoBounds; data: string } | null;
  features: { kind: 'water' | 'waterway' | 'wetland' | 'wood' | 'green' | 'protected'; rings?: LonLat[][]; line?: LonLat[]; widthM?: number; name?: string }[] | null;
  sources: { id: string; name: string; attribution: string; ok: boolean }[];
}

const M_PER_DEG = 111_320;
const mPerDegLon = (lat: number) => M_PER_DEG * Math.cos((lat * Math.PI) / 180);

// ------------------------------------------------------------ Hydrologie ----

export interface HydroGrid extends GeoGrid {
  hyd: Hydrology;
}

/** Grenzen um `m` Meter erweitern */
export function expandBounds(b: GeoBounds, m: number): GeoBounds {
  const lat = (b[1] + b[3]) / 2;
  const dx = m / mPerDegLon(lat);
  const dy = m / M_PER_DEG;
  return [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
}

const hydroCache = new Map<string, Promise<HydroGrid | null>>();

/**
 * TWI/HAND für die Grenzen: Höhenmodell mit Rand (halbe Ausdehnung, 400–1500 m – Einzugsgebiete enden nicht an der
 * Projektgrenze, Randzellen gelten als Auslass), auf ≈ 10–15 m vergröbert (die Quelle hat meist 10–30 m).
 */
export function loadHydrology(b: GeoBounds): Promise<HydroGrid | null> {
  const key = b.join(',');
  let p = hydroCache.get(key);
  if (!p) {
    p = computeHydrology(b).catch(() => null);
    hydroCache.set(key, p);
    void p.then((r) => (r ? undefined : hydroCache.delete(key)));
  }
  return p;
}

async function computeHydrology(b: GeoBounds): Promise<HydroGrid | null> {
  const lat = (b[1] + b[3]) / 2;
  const ext = Math.max((b[2] - b[0]) * mPerDegLon(lat), (b[3] - b[1]) * M_PER_DEG);
  const margin = Math.min(1500, Math.max(400, ext / 2));
  const eb = expandBounds(b, margin);
  const extent = ext + 2 * margin;
  const target = Math.max(10, extent / 500);
  const dem = await loadDem(eb, Math.ceil(extent / (target / 2)));
  if (!dem) return null;
  const f = Math.max(1, Math.round(target / dem.mx));
  const wC = Math.floor(dem.width / f) * f;
  const hC = Math.floor(dem.height / f) * f;
  if (wC < 3 * f || hC < 3 * f) return null;
  const crop = new Float32Array(wC * hC);
  for (let j = 0; j < hC; j++) crop.set(dem.heights.subarray(j * dem.width, j * dem.width + wC), j * wC);
  const c = coarsen(crop, wC, hC, f);
  const [w0, s0, e0, n0] = dem.bounds;
  const bounds: GeoBounds = [w0, n0 - ((n0 - s0) * hC) / dem.height, w0 + ((e0 - w0) * wC) / dem.width, n0];
  const hyd = analyseHydrology({ w: c.w, h: c.h, cx: dem.mx * f, cy: dem.my * f, z: c.z });
  return { w: c.w, h: c.h, bounds, hyd };
}

// ------------------------------------------------------- Landbedeckung ----

export interface Landcover extends GeoGrid {
  cx: number;
  cy: number;
  classes: Uint8Array;
  /** OSM-Bits je Zelle (OSM_BIT) */
  osm: Uint8Array;
  hasOsm: boolean;
  sources: LandcoverResponse['sources'];
}
export type LandcoverResult = { ok: true; data: Landcover } | { ok: false; reason: 'disabled' | 'nodata' | 'failed' };

const lcCache = new Map<string, Promise<LandcoverResult>>();

function decodeBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const OSM_KIND_BIT: Record<string, number> = { water: OSM_BIT.water, waterway: OSM_BIT.water, wetland: OSM_BIT.wetland, wood: OSM_BIT.wood, green: OSM_BIT.green, protected: OSM_BIT.protected };

/** Landbedeckung und OSM-Flächen des Projekts (je Projekt und Grenzen zwischengespeichert; Fehler werden nicht gehalten) */
export function loadLandcover(projectId: string, b: GeoBounds): Promise<LandcoverResult> {
  const key = `${projectId}|${b.join(',')}`;
  let p = lcCache.get(key);
  if (!p) {
    p = environmentApi.landcover(projectId).then(
      (r): LandcoverResult => {
        if (!r.enabled) return { ok: false, reason: 'disabled' };
        if (!r.landcover) return { ok: false, reason: 'nodata' };
        const g: GeoGrid = { w: r.landcover.w, h: r.landcover.h, bounds: r.landcover.bounds };
        const classes = decodeBase64(r.landcover.data);
        if (classes.length !== g.w * g.h) return { ok: false, reason: 'failed' };
        const osm = new Uint8Array(g.w * g.h);
        for (const f of r.features ?? []) {
          const bit = OSM_KIND_BIT[f.kind];
          if (!bit) continue;
          const tmp = new Uint8Array(osm.length);
          if (f.rings) for (const ring of f.rings) rasterizePolygon(g, [ring], tmp, 1);
          if (f.line) rasterizeLine(g, f.line, f.widthM ?? 2, tmp, 1);
          for (let k = 0; k < osm.length; k++) if (tmp[k]) osm[k] |= bit;
        }
        return { ok: true, data: { ...g, ...cellSizeM(g), classes, osm, hasOsm: !!r.features, sources: r.sources } };
      },
      (): LandcoverResult => ({ ok: false, reason: 'failed' })
    );
    lcCache.set(key, p);
    void p.then((r) => (r.ok ? undefined : lcCache.delete(key)));
  }
  return p;
}

// --------------------------------------------------------------- Ebene ----

export interface AnalysisLine {
  pts: LonLat[];
  color: string;
  widthM: number;
}
export interface AnalysisPoint {
  at: LonLat;
  color: string;
  radiusM: number;
}
export interface BlueGreenItem {
  kind: 'protect' | 'ecoPark' | 'corridor' | 'pocketPark';
  at: LonLat;
  /** Fläche (m²) bzw. Länge (m) beim Korridor */
  size: number;
  /** liegt auf oder am Grundstück (≤ 50 m) */
  nearSite: boolean;
}
export type AnalysisSummary =
  | { mode: 'hand'; shareHigh: number; shareMedium: number; min: number }
  | { mode: 'twi'; shareWet: number; mean: number }
  | { mode: 'heat'; shares: Record<HeatClass, number>; mean: number; ownBuildings: number }
  | { mode: 'bluegreen'; items: BlueGreenItem[]; hasHydro: boolean; hasOsm: boolean };

export interface AnalysisLayer {
  mode: AnalysisMode;
  grid: GeoGrid;
  /** RGBA je Zelle */
  image: Uint8ClampedArray;
  /** kategorisch (ohne Glättung zeichnen) */
  categorical: boolean;
  lines: AnalysisLine[];
  points: AnalysisPoint[];
  /** Werte auf dem Grundstück bzw. Vorschläge; null ohne Grundstück (HAND/TWI/Wärme) */
  summary: AnalysisSummary | null;
  sources: { name: string; attribution: string }[];
}
export type AnalysisResult = { ok: true; layer: AnalysisLayer } | { ok: false; reason: 'disabled' | 'nodata' | 'failed' };

export interface AnalysisInput {
  bounds: GeoBounds;
  projectId: string;
  /** eigene Gebäude (Umrisse in lon/lat) */
  planned: LonLat[][];
  /** Grundstück (lon/lat) */
  site: LonLat[] | null;
}

const TERRARIUM_SOURCE = { name: 'AWS Terrain Tiles (Terrarium)', attribution: 'Mapzen/Joerd, SRTM, nationale Höhenmodelle' };

function maskOf(g: GeoGrid, rings: LonLat[][]): Uint8Array {
  const m = new Uint8Array(g.w * g.h);
  for (const r of rings) if (r.length >= 3) rasterizePolygon(g, [r], m, 1);
  return m;
}

function paint(n: number, color: (k: number) => string | null, alpha = 255): Uint8ClampedArray {
  const img = new Uint8ClampedArray(n * 4);
  const memo = new Map<string, [number, number, number]>();
  for (let k = 0; k < n; k++) {
    const c = color(k);
    if (!c) continue;
    let rgb = memo.get(c);
    if (!rgb) memo.set(c, (rgb = hexRgb(c)));
    img[k * 4] = rgb[0];
    img[k * 4 + 1] = rgb[1];
    img[k * 4 + 2] = rgb[2];
    img[k * 4 + 3] = alpha;
  }
  return img;
}

function siteMaskFor(g: GeoGrid, site: LonLat[] | null): Uint8Array | null {
  if (!site || site.length < 3) return null;
  const m = maskOf(g, [site]);
  return m.some(Boolean) ? m : null;
}

/** Analyse für den Modus rechnen (Höhenmodell und Landbedeckung sind zwischengespeichert; nur die Rechnung läuft neu) */
export async function computeAnalysis(mode: AnalysisMode, inp: AnalysisInput): Promise<AnalysisResult> {
  if (mode === 'twi' || mode === 'hand') {
    const hg = await loadHydrology(inp.bounds);
    if (!hg) return { ok: false, reason: 'nodata' };
    const { hyd } = hg;
    const n = hg.w * hg.h;
    const image = mode === 'hand' ? paint(n, (k) => HAND_COLORS[handClass(hyd.hand[k])]) : paint(n, (k) => TWI_COLORS[twiClass(hyd.twi[k])]);
    const site = siteMaskFor(hg, inp.site);
    let summary: AnalysisSummary | null = null;
    if (site) {
      let cnt = 0;
      let a = 0;
      let b = 0;
      let min = Infinity;
      let sum = 0;
      for (let k = 0; k < n; k++) {
        if (!site[k]) continue;
        cnt++;
        if (mode === 'hand') {
          const c = handClass(hyd.hand[k]);
          if (c === 'high') a++;
          else if (c === 'medium') b++;
          min = Math.min(min, hyd.hand[k]);
        } else {
          const c = twiClass(hyd.twi[k]);
          if (c === 'moist' || c === 'wet') a++;
          sum += hyd.twi[k];
        }
      }
      summary = mode === 'hand' ? { mode, shareHigh: a / cnt, shareMedium: b / cnt, min } : { mode, shareWet: a / cnt, mean: sum / cnt };
    }
    return { ok: true, layer: { mode, grid: hg, image, categorical: false, lines: [], points: [], summary, sources: [TERRARIUM_SOURCE] } };
  }

  const lr = await loadLandcover(inp.projectId, inp.bounds);
  if (!lr.ok) return lr;
  const lc = lr.data;
  const n = lc.w * lc.h;
  const sealed = maskOf(lc, inp.planned);
  const heat = surfaceHeat({ w: lc.w, h: lc.h, cx: lc.cx, cy: lc.cy, landcover: lc.classes, sealed });
  const sources = lr.data.sources.filter((s) => s.ok).map((s) => ({ name: s.name, attribution: s.attribution }));
  const site = siteMaskFor(lc, inp.site);
  if (mode === 'heat') {
    const image = paint(n, (k) => (lc.classes[k] || sealed[k] ? HEAT_COLORS[heatClass(heat[k])] : null));
    const s = site ? heatShares(heat, site) : null;
    const summary: AnalysisSummary | null = s && s.n ? { mode, shares: Object.fromEntries(HEAT_CLASSES.map((c) => [c, s[c]])) as Record<HeatClass, number>, mean: s.mean, ownBuildings: inp.planned.length } : null;
    return { ok: true, layer: { mode, grid: lc, image, categorical: false, lines: [], points: [], summary, sources } };
  }

  // Blau-grünes Gerüst: HAND/TWI auf das Landbedeckungsgitter übertragen (ohne Höhenmodell: nur Landbedeckung und OSM)
  const hg = await loadHydrology(inp.bounds);
  const hand = hg ? resample(hg, hg.hyd.hand, lc) : null;
  const twi = hg ? resample(hg, hg.hyd.twi, lc) : null;
  const bg = blueGreenFramework({ w: lc.w, h: lc.h, cx: lc.cx, cy: lc.cy, landcover: lc.classes, osm: lc.osm, hand, twi, built: sealed, heat });
  const CAT: Record<number, BlueGreenCategory> = { [BG.water]: 'water', [BG.protect]: 'protect', [BG.green]: 'green', [BG.ecoPark]: 'ecoPark', [BG.pocketPark]: 'pocketPark' };
  const image = paint(n, (k) => (bg.category[k] ? BLUE_GREEN_COLORS[CAT[bg.category[k]]] : null));
  const ll = (i: number, j: number) => cellLonLat(lc, i, j);
  // Nähe zum Grundstück: Zelle im Grundstück oder höchstens 50 m entfernt
  const near = (i: number, j: number) => {
    if (!site) return false;
    const ri = Math.ceil(50 / lc.cx);
    const rj = Math.ceil(50 / lc.cy);
    for (let jj = Math.max(0, Math.round(j) - rj); jj <= Math.min(lc.h - 1, Math.round(j) + rj); jj++)
      for (let ii = Math.max(0, Math.round(i) - ri); ii <= Math.min(lc.w - 1, Math.round(i) + ri); ii++) if (site[jj * lc.w + ii]) return true;
    return false;
  };
  const items: BlueGreenItem[] = [
    ...bg.protectedLand.map((p) => ({ kind: 'protect' as const, at: ll(p.i, p.j), size: p.areaM2, nearSite: near(p.i, p.j) })),
    ...bg.ecoParks.map((p) => ({ kind: 'ecoPark' as const, at: ll(p.i, p.j), size: p.areaM2, nearSite: near(p.i, p.j) })),
    ...bg.corridors.map((c) => {
      const mid = c.path[Math.floor(c.path.length / 2)];
      return { kind: 'corridor' as const, at: ll(mid[0], mid[1]), size: c.lengthM, nearSite: c.path.some(([i, j]) => !!site?.[j * lc.w + i]) };
    }),
    ...bg.pocketParks.map((p) => ({ kind: 'pocketPark' as const, at: ll(p.i, p.j), size: p.areaM2, nearSite: near(p.i, p.j) }))
  ];
  const lines: AnalysisLine[] = bg.corridors.map((c) => ({ pts: c.path.map(([i, j]) => ll(i, j)), color: BLUE_GREEN_COLORS.corridor, widthM: 12 }));
  const points: AnalysisPoint[] = bg.pocketParks.map((p) => ({ at: ll(p.i, p.j), color: BLUE_GREEN_COLORS.pocketPark, radiusM: Math.max(12, Math.sqrt(p.areaM2 / Math.PI)) }));
  if (hg) sources.push(TERRARIUM_SOURCE);
  return {
    ok: true,
    layer: { mode, grid: lc, image, categorical: true, lines, points, summary: { mode, items, hasHydro: !!hg, hasOsm: lc.hasOsm }, sources }
  };
}

/** Ebene über ein Bodenbild (gleiche Grenzen `b`) legen; liefert ein neues Bild */
export function drawAnalysis(base: HTMLCanvasElement, b: GeoBounds, layer: AnalysisLayer, alpha = 0.62): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = base.width;
  out.height = base.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(base, 0, 0);
  const g = layer.grid;
  const tmp = document.createElement('canvas');
  tmp.width = g.w;
  tmp.height = g.h;
  const tctx = tmp.getContext('2d')!;
  const img = tctx.createImageData(g.w, g.h);
  img.data.set(layer.image);
  tctx.putImageData(img, 0, 0);
  const W = out.width;
  const H = out.height;
  const px = (lon: number) => ((lon - b[0]) / (b[2] - b[0])) * W;
  const py = (lat: number) => ((b[3] - lat) / (b[3] - b[1])) * H;
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = !layer.categorical;
  ctx.drawImage(tmp, px(g.bounds[0]), py(g.bounds[3]), px(g.bounds[2]) - px(g.bounds[0]), py(g.bounds[1]) - py(g.bounds[3]));
  const ppm = W / ((b[2] - b[0]) * mPerDegLon((b[1] + b[3]) / 2));
  ctx.globalAlpha = 0.92;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const l of layer.lines) {
    if (l.pts.length < 2) continue;
    ctx.beginPath();
    l.pts.forEach(([lon, lat], i) => (i ? ctx.lineTo(px(lon), py(lat)) : ctx.moveTo(px(lon), py(lat))));
    const lw = Math.max(3, l.widthM * ppm);
    ctx.setLineDash([lw * 1.6, lw * 1.1]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = l.color;
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const p of layer.points) {
    ctx.beginPath();
    ctx.arc(px(p.at[0]), py(p.at[1]), Math.max(4, p.radiusM * ppm), 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2 * ppm);
    ctx.strokeStyle = PAL.white;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return out;
}
