// Amtliche Höhenmodelle (DGM1 Gelände, DOM1 Oberfläche) für den Projektausschnitt, Prototyp 29.11.2026.
// Die Länder geben 1-m-Raster als Kacheln (GeoTIFF in ZIP o. ä.) in ETRS89/UTM heraus. Die Kacheln werden einmal geholt
// und unter data/dgm zwischengespeichert, dann auf ein Lon/Lat-Raster über die Projektgrenzen (Pixelmitten, ≈ 1 m)
// umgerechnet. Das Gelände geht als Float32-Datei an die Szene (routes/terrain.ts), das DOM bleibt auf dem Server und
// liefert nur die Deckhöhen der Brücken (bridges.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fromArrayBuffer } from 'geotiff';
import type { AppConfig } from '../config.js';
import { bridgeDecks, fetchBridgeOsm, type BridgeDeck, type HeightGrid } from './bridges.js';
import { stateAt, statesNear } from './germanStates.js';
import { SOURCES, type DemSource } from './dgmSources.js';
import { fromUtm, toUtm, utmBox, zipDirectory, zipEntries, zipEntryData } from './lod2.js';

export type Bounds = [number, number, number, number];
export { SOURCES, type DemSource };

/** ein UTM-Raster: Höhen zeilenweise, Norden oben, Pixelmitten */
export interface UtmRaster {
  data: Float32Array;
  width: number;
  height: number;
  /** linke obere Ecke (Pixelkante) und Pixelgröße in m */
  x0: number;
  y0: number;
  res: number;
  nodata: number | null;
}

/**
 * Quellen für einen Ausschnitt: zuerst das Land am Mittelpunkt, dann Nachbarländer bis 3 km (Ausschnitte über eine Landesgrenze,
 * Mittelpunkt im Wasser – Flensburger Hafen, 17.12.2026: die Förde gehört zu keiner Landfläche, stateAt gab null).
 */
export const demSourcesFor = (b: Bounds): DemSource[] => {
  const c: [number, number] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const at = stateAt(c);
  const near = statesNear(c, 3000).near;
  const order = at ? [at, ...near.filter((s) => s !== at)] : near;
  return order.map((st) => SOURCES.find((s) => s.state === st)).filter((s): s is DemSource => !!s);
};
export const demSourceFor = (b: Bounds): DemSource | null => demSourcesFor(b)[0] ?? null;

const UA = 'plotra/0.1 (terrain model)';

/* ---------------- Kacheln holen und lesen ---------------- */

// Die GeoCloud bricht bei vielen gleichzeitigen Abrufen einzelne ab (Staging 29.11.: nur 1 von 4 DOM-Kacheln kam an):
// höchstens zwei Downloads zugleich, jeder bis zu dreimal mit Pause
const MAX_PARALLEL = 2;
let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

async function download(url: string): Promise<Buffer | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const buf = await slot(async () => {
      try {
        const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(300_000) });
        if (r.status === 404) return 'missing' as const;
        if (!r.ok) return null;
        return Buffer.from(await r.arrayBuffer());
      } catch {
        return null;
      }
    });
    if (buf === 'missing') return null;
    if (buf) return buf;
  }
  return null;
}

const isTiff = (b: Buffer) => b.length > 4 && ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d));
const isZip = (b: Buffer) => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;

/** Einträge eines ZIP-Archivs, deren Name passt (erster Treffer) */
function zipEntry(buf: Buffer, re: RegExp): Buffer | null {
  const tailOffset = Math.max(0, buf.length - 66_000);
  const { cdOffset, cdSize } = zipDirectory(buf.subarray(tailOffset), tailOffset);
  const e = zipEntries(buf.subarray(cdOffset, cdOffset + cdSize)).find((x) => re.test(x.name));
  return e ? zipEntryData(e, buf.subarray(e.local)) : null;
}

/** alle Einträge eines ZIP-Archivs, deren Name passt */
function zipEntriesMatching(buf: Buffer, re: RegExp): Buffer[] {
  const tailOffset = Math.max(0, buf.length - 66_000);
  const { cdOffset, cdSize } = zipDirectory(buf.subarray(tailOffset), tailOffset);
  return zipEntries(buf.subarray(cdOffset, cdOffset + cdSize))
    .filter((x) => re.test(x.name))
    .map((e) => zipEntryData(e, buf.subarray(e.local)));
}

/** erstes GeoTIFF eines ZIP-Archivs (oder die Datei selbst, wenn sie schon ein TIFF ist) */
export function tiffFromPayload(buf: Buffer): Buffer | null {
  if (isTiff(buf)) return buf;
  if (!isZip(buf)) return null;
  return zipEntry(buf, /\.tiff?$/i);
}

/**
 * XYZ-Text (Rechtswert Hochwert Höhe je Zeile, Pixelmitten, Trenner Leerzeichen/Tab/Komma/Semikolon) → UTM-Raster.
 * So geben Schleswig-Holstein, Berlin, Hamburg, Bremen u. a. ihr DGM1 heraus. Fehlende Punkte bleiben NaN.
 */
export function parseXyz(buf: Buffer): UtmRaster | null {
  const n0 = buf.length;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  let i = 0;
  const num = (): number => {
    while (i < n0) {
      const c = buf[i]!;
      if (c === 32 || c === 9 || c === 44 || c === 59) i++;
      else break;
    }
    const s = i;
    while (i < n0) {
      const c = buf[i]!;
      if ((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43 || c === 101 || c === 69) i++;
      else break;
    }
    return s === i ? NaN : Number(buf.toString('latin1', s, i));
  };
  while (i < n0) {
    const x = num();
    const y = num();
    const z = num();
    while (i < n0 && buf[i] !== 10) i++;
    i++;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      xs.push(x);
      ys.push(y);
      zs.push(z);
    }
  }
  if (xs.length < 4) return null;
  // Rechtswert mit Zonenkennung (Bremerhaven: 32466000.5) → ohne
  if (xs[0]! > 1e7) for (let k = 0; k < xs.length; k++) xs[k] = xs[k]! - Math.floor(xs[k]! / 1e6) * 1e6;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let k = 0; k < xs.length; k++) {
    if (xs[k]! < minX) minX = xs[k]!;
    if (xs[k]! > maxX) maxX = xs[k]!;
    if (ys[k]! < minY) minY = ys[k]!;
    if (ys[k]! > maxY) maxY = ys[k]!;
  }
  // Rasterweite: kleinster Abstand zweier aufeinanderfolgender Punkte in einer Achse (meist 1 m)
  let res = Infinity;
  for (let k = 1; k < Math.min(xs.length, 5000); k++) {
    const d = Math.max(Math.abs(xs[k]! - xs[k - 1]!), Math.abs(ys[k]! - ys[k - 1]!));
    if (d > 1e-6 && d < res) res = d;
  }
  if (!Number.isFinite(res)) return null;
  const width = Math.round((maxX - minX) / res) + 1;
  const height = Math.round((maxY - minY) / res) + 1;
  if (width * height > 25_000_000) return null;
  const data = new Float32Array(width * height).fill(NaN);
  for (let k = 0; k < xs.length; k++) {
    const c = Math.round((xs[k]! - minX) / res);
    const r = Math.round((maxY - ys[k]!) / res);
    data[r * width + c] = zs[k]!;
  }
  return { data, width, height, x0: minX - res / 2, y0: maxY + res / 2, res, nodata: null };
}

/** Kachel-Inhalt (TIFF, ZIP mit TIFF oder XYZ, XYZ-Text) → TIFF zum Ablegen oder fertiges Raster */
export function decodePayload(buf: Buffer): { tif: Buffer } | { raster: UtmRaster } | null {
  if (isTiff(buf)) return { tif: buf };
  if (isZip(buf)) {
    const tif = zipEntry(buf, /\.tiff?$/i);
    if (tif) return { tif };
    // alle XYZ-Einträge zusammen (Baden-Württemberg: vier 1-km-Dateien je 2-km-ZIP)
    const txts = zipEntriesMatching(buf, /\.(xyz|txt|asc)$/i);
    const r = txts.length ? parseXyz(txts.length === 1 ? txts[0]! : Buffer.concat(txts.flatMap((t) => [t, Buffer.from('\n')]))) : null;
    return r ? { raster: r } : null;
  }
  // Fehlerseiten (HTML/XML) sind keine Höhen
  const head = buf.toString('latin1', 0, Math.min(200, buf.length)).trimStart();
  if (head.startsWith('<')) return null;
  const r = parseXyz(buf);
  return r ? { raster: r } : null;
}

/** GeoTIFF → UTM-Raster (eine Bandebene, Float) */
export async function readTiff(buf: Buffer): Promise<UtmRaster | null> {
  const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const img = await tiff.getImage();
  const [ox, oy] = img.getOrigin();
  const [rx] = img.getResolution();
  const rast = (await img.readRasters({ interleave: true })) as unknown as ArrayLike<number>;
  const nd = img.getGDALNoData();
  const width = img.getWidth();
  const height = img.getHeight();
  const data = rast instanceof Float32Array ? rast : Float32Array.from(rast);
  return { data, width, height, x0: ox!, y0: oy!, res: Math.abs(rx!), nodata: nd };
}

/* Zwischenspeicher für Raster aus XYZ: 48 Byte Kopf (Kennung, Breite, Höhe, x0, y0, Pixelgröße), dann Float32 */
const R32 = 0x32335250; // "PR32"
function writeR32(file: string, r: UtmRaster) {
  const head = Buffer.alloc(48);
  head.writeUInt32LE(R32, 0);
  head.writeUInt32LE(r.width, 4);
  head.writeUInt32LE(r.height, 8);
  head.writeDoubleLE(r.x0, 16);
  head.writeDoubleLE(r.y0, 24);
  head.writeDoubleLE(r.res, 32);
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength)]));
}
function readR32(buf: Buffer): UtmRaster | null {
  if (buf.length < 48 || buf.readUInt32LE(0) !== R32) return null;
  const width = buf.readUInt32LE(4);
  const height = buf.readUInt32LE(8);
  const body = buf.subarray(48, 48 + width * height * 4);
  const data = new Float32Array(width * height);
  Buffer.from(data.buffer).set(body);
  return { data, width, height, x0: buf.readDoubleLE(16), y0: buf.readDoubleLE(24), res: buf.readDoubleLE(32), nodata: null };
}

/** Kachel aus dem Zwischenspeicher (data/dgm/<id>/<kind>_<E>_<N>.tif bzw. .r32) oder vom Landesdienst */
async function tile(cacheDir: string, src: DemSource, kind: 'dgm' | 'dom', e: number, n: number): Promise<UtmRaster | null> {
  const dir = path.join(cacheDir, src.id);
  const file = path.join(dir, `${kind}_${e}_${n}.tif`);
  const fileR = path.join(dir, `${kind}_${e}_${n}.r32`);
  const none = `${file}.none`;
  if (fs.existsSync(none)) return null;
  try {
    if (fs.existsSync(fileR)) return readR32(fs.readFileSync(fileR));
    if (fs.existsSync(file)) return await readTiff(fs.readFileSync(file));
  } catch {
    /* kaputte Datei: neu holen */
  }
  const getUrl = kind === 'dgm' ? src.dgmUrl : src.domUrl;
  if (!getUrl) return null;
  let url: Awaited<ReturnType<typeof getUrl>>;
  try {
    url = await getUrl(e, n, cacheDir);
  } catch {
    return null;
  }
  fs.mkdirSync(dir, { recursive: true });
  if (!url) {
    // nicht im Kachelverzeichnis (außerhalb des Landes / auf See): merken
    fs.writeFileSync(none, '');
    return null;
  }
  const raw = typeof url === 'string' ? await download(url) : await url.fetch().catch(() => null);
  if (!raw) return null; // Dienst gestört: nicht merken
  // Wartungs-/Fehlerseite statt Daten (Thüringen 17.12.): ebenfalls nicht merken
  if (raw.toString('latin1', 0, Math.min(200, raw.length)).trimStart().startsWith('<')) return null;
  const dec = decodePayload(raw);
  if (!dec) {
    fs.writeFileSync(none, '');
    return null;
  }
  try {
    if ('raster' in dec) {
      writeR32(fileR, dec.raster);
      return dec.raster;
    }
    fs.writeFileSync(file, dec.tif);
    return await readTiff(dec.tif);
  } catch {
    return null;
  }
}

/** Kacheln (linke untere Ecke in km) für einen UTM-Kasten */
export function tilesFor(box: [number, number, number, number], tileM: number, originKm: [number, number] = [0, 0]): [number, number][] {
  const out: [number, number][] = [];
  const k = tileM / 1000;
  const [ox, oy] = originKm;
  for (let x = Math.floor((box[0] - ox * 1000) / tileM) * k + ox; x * 1000 <= box[2]; x += k)
    for (let y = Math.floor((box[1] - oy * 1000) / tileM) * k + oy; y * 1000 <= box[3]; y += k) out.push([Math.round(x), Math.round(y)]);
  return out;
}

/** bilineare Höhe an UTM (x, y) aus mehreren Kacheln; NaN außerhalb oder bei NoData */
function utmSampler(tiles: UtmRaster[]) {
  return (x: number, y: number): number => {
    for (const t of tiles) {
      const fx = (x - t.x0) / t.res - 0.5;
      const fy = (t.y0 - y) / t.res - 0.5;
      if (fx < -0.5 || fy < -0.5 || fx > t.width - 0.5 || fy > t.height - 0.5) continue;
      const x0 = Math.max(0, Math.min(t.width - 2, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(t.height - 2, Math.floor(fy)));
      const tx = Math.max(0, Math.min(1, fx - x0));
      const ty = Math.max(0, Math.min(1, fy - y0));
      const H = (i: number, j: number) => {
        const v = t.data[j * t.width + i]!;
        return t.nodata != null && v === t.nodata ? NaN : v < -1000 ? NaN : v;
      };
      return (H(x0, y0) * (1 - tx) + H(x0 + 1, y0) * tx) * (1 - ty) + (H(x0, y0 + 1) * (1 - tx) + H(x0 + 1, y0 + 1) * tx) * ty;
    }
    return NaN;
  };
}

const M_LAT = (6378137 * Math.PI) / 180;

/** Rastergröße für die Projektgrenzen bei `res` m (höchstens maxPx je Seite) */
function gridSize(b: Bounds, res: number, maxPx = 2048) {
  const lat = (b[1] + b[3]) / 2;
  const wM = (b[2] - b[0]) * M_LAT * Math.cos((lat * Math.PI) / 180);
  const hM = (b[3] - b[1]) * M_LAT;
  const r = Math.max(res, wM / maxPx, hM / maxPx);
  return { width: Math.max(2, Math.round(wM / r)), height: Math.max(2, Math.round(hM / r)), res: r };
}

/** Höhen einer Quelle auf dem Lon/Lat-Raster der Projektgrenzen; NaN, wo die Quelle nichts hat. Füllt nur Pixel, die noch NaN sind. */
async function sampleInto(cacheDir: string, src: DemSource, kind: 'dgm' | 'dom', b: Bounds, data: Float32Array, width: number, height: number): Promise<boolean> {
  const box = utmBox(b, src.zone);
  const keys = tilesFor([box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2], src.tileM, src.tileOriginKm);
  if (keys.length > 16) return false;
  const tiles = (await Promise.all(keys.map(([e, n]) => tile(cacheDir, src, kind, e, n)))).filter((t): t is UtmRaster => !!t);
  if (!tiles.length) return false;
  const at = utmSampler(tiles);
  for (let j = 0; j < height; j++) {
    const lat = b[3] - ((j + 0.5) / height) * (b[3] - b[1]);
    for (let i = 0; i < width; i++) {
      const k = j * width + i;
      if (Number.isFinite(data[k]!)) continue;
      const lon = b[0] + ((i + 0.5) / width) * (b[2] - b[0]);
      const [x, y] = toUtm(lon, lat, src.zone);
      data[k] = at(x, y);
    }
  }
  return true;
}

/**
 * Höhenraster (Lon/Lat, Pixelmitten) über den Projektgrenzen aus den Kacheln einer Art. Mehrere Quellen: die erste zuerst, die
 * weiteren (Nachbarländer) füllen nur, was noch fehlt. Wasserflächen ohne Höhe (Hafenbecken, Seen) werden aus dem Ufer gefüllt.
 */
export async function heightGrid(cacheDir: string, srcs: DemSource | DemSource[], kind: 'dgm' | 'dom', b: Bounds, res = 1): Promise<HeightGrid | null> {
  const list = Array.isArray(srcs) ? srcs : [srcs];
  const { width, height } = gridSize(b, res);
  const data = new Float32Array(width * height).fill(NaN);
  let any = false;
  for (const src of list) {
    if (await sampleInto(cacheDir, src, kind, b, data, width, height)) any = true;
    let missing = 0;
    for (const v of data) if (!Number.isFinite(v)) missing++;
    if (!missing) break;
  }
  if (!any) return null;
  let missing = 0;
  for (const v of data) if (!Number.isFinite(v)) missing++;
  // fast nichts gedeckt (Ausschnitt fast ganz außerhalb der Länderdaten): lieber die groben Kacheln der Szene
  if (missing > width * height * 0.5) return null;
  if (missing) fillGaps(data, width, height);
  return { data, width, height, bounds: b };
}

/** Lücken (NaN) zeilen- und spaltenweise linear füllen, Ränder mit dem nächsten Wert */
function fillGaps(d: Float32Array, w: number, h: number) {
  const pass = (len: number, get: (k: number) => number, set: (k: number, v: number) => void) => {
    let last = -1;
    for (let k = 0; k < len; k++) {
      if (!Number.isFinite(get(k))) continue;
      if (last < 0) for (let q = 0; q < k; q++) set(q, get(k));
      else if (k - last > 1) for (let q = last + 1; q < k; q++) set(q, get(last) + ((get(k) - get(last)) * (q - last)) / (k - last));
      last = k;
    }
    if (last >= 0) for (let q = last + 1; q < len; q++) set(q, get(last));
  };
  for (let j = 0; j < h; j++) pass(w, (i) => d[j * w + i]!, (i, v) => (d[j * w + i] = v));
  for (let i = 0; i < w; i++) pass(h, (j) => d[j * w + i]!, (j, v) => (d[j * w + i] = v));
}

/* ---------------- Projekt: Gelände-Datei und Brückendecks ---------------- */

export interface DgmMeta {
  url: string;
  width: number;
  height: number;
  bounds: Bounds;
  min: number;
  max: number;
  resolutionM: number;
  source: { id: string; label: string; attribution: string; license: string };
}

const cacheDirOf = (cfg: AppConfig) => path.join(path.dirname(cfg.filesDir), 'dgm');
const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const info = (s: DemSource) => ({ id: s.id, label: s.label, attribution: s.attribution, license: s.license });

/** Gelände des Projektausschnitts als Float32-Datei (files/dgm/<hash>.f32 + .json) */
export async function projectDgm(cfg: AppConfig, b: Bounds): Promise<DgmMeta | null> {
  const srcs = demSourcesFor(b);
  const src = srcs[0];
  if (!src) return null;
  const rel = `dgm/${hash(`${src.id}|${b.map((v) => v.toFixed(7)).join(',')}`)}`;
  const abs = path.join(cfg.filesDir, rel);
  try {
    const meta = JSON.parse(fs.readFileSync(`${abs}.json`, 'utf8')) as DgmMeta;
    if (fs.existsSync(`${abs}.f32`)) return meta;
  } catch {
    /* noch nicht abgelegt */
  }
  const g = await heightGrid(cacheDirOf(cfg), srcs, 'dgm', b);
  if (!g) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const v of g.data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(`${abs}.f32`, Buffer.from(g.data.buffer, g.data.byteOffset, g.data.byteLength));
  const meta: DgmMeta = { url: `/api/files/${rel}.f32`, width: g.width, height: g.height, bounds: b, min, max, resolutionM: gridSize(b, 1).res, source: info(src) };
  fs.writeFileSync(`${abs}.json`, JSON.stringify(meta));
  return meta;
}

/** Brückendecks des Projektausschnitts (files/dgm/<hash>.bridges.json) */
export async function projectBridges(cfg: AppConfig, b: Bounds): Promise<{ decks: BridgeDeck[]; source: { dem: ReturnType<typeof info> | null; dom: string | null; osm: string } | null }> {
  const srcs = demSourcesFor(b);
  const src = srcs[0];
  if (!src) return { decks: [], source: null };
  const abs = path.join(cfg.filesDir, `dgm/${hash(`${src.id}|${b.map((v) => v.toFixed(7)).join(',')}`)}.bridges.json`);
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    /* neu berechnen */
  }
  const cache = cacheDirOf(cfg);
  // etwas Rand, damit Brücken an der Kante ihre Widerlager finden
  const pad = 0.0006;
  const bb: Bounds = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
  const [dgm, dom, osm] = await Promise.all([heightGrid(cache, srcs, 'dgm', bb), heightGrid(cache, src, 'dom', bb), fetchBridgeOsm(b)]);
  if (!dgm || !osm) return { decks: [], source: null };
  const decks = bridgeDecks(osm, dgm, dom, bb);
  const out = { decks, source: { dem: info(src), dom: dom ? src.domLabel ?? null : null, osm: '© OpenStreetMap-Mitwirkende, ODbL' } };
  // ohne DOM, obwohl das Land eins hat (Download gestört): ausliefern, aber nicht merken – beim nächsten Mal neu
  if (dom || !src.domUrl) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify(out));
  }
  return out;
}

export { fromUtm };
