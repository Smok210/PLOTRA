// LoD2 context buildings, Germany-wide from the open 3D building models (CityGML, AdV LoD2-DE profile) of the states.
// Which state serves which tiles is defined in lod2Providers.ts; this module holds what all of them share:
// UTM 32/33 ⇄ WGS84, the tile cache (each tile stored once as gzipped CityGML), a streaming reader that cuts the
// CityGML into single buildings (tiles reach 160 MB) and the conversion into the context-building format with an
// extra `lod2` block per part: wall/roof surfaces as flat [lon, lat, z, …] rings, z relative to the building's ground.
//
// The state files differ only in details the parser absorbs: ground height as `BodenHoehe` (SN), `HoeheGrund` (BY),
// `H_DGM` (city model Dresden) or not at all (lowest point of the ground surface), envelopes per building or only per
// file, `lod2Solid` as xlinks to the boundary surfaces (skipped: the surfaces themselves carry the geometry),
// `bldg:storeysAboveGround` only in some.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ContextBuilding } from './contextBuilder.js';

import { Readable } from 'node:stream';

export interface Lod2Surface {
  /** 'w' wall, 'r' roof, 'c' closure */
  t: 'w' | 'r' | 'c';
  /** exterior ring as [lon, lat, z, …] (not closed), z relative to the building ground */
  ring: number[];
}
export interface Lod2Part {
  roofType?: string;
  surfaces: Lod2Surface[];
}

export type Lod2ContextBuilding = ContextBuilding & {
  source: 'lod2';
  gmlId: string;
  /** state whose model the building comes from (e.g. 'SN') */
  state?: string;
  /** city model the building comes from instead of the state's (e.g. 'DD'); missing for state models */
  city?: string;
  /** municipality key (AGS, `Gemeindeschluessel`) where the file records it */
  ags?: string;
  /** newest date the building records (creationDate, Grundrissaktualitaet, LetzteAenderung) */
  date?: string;
  function?: string;
  /** storeys above ground from the cadastre (ALKIS, CityGML bldg:storeysAboveGround); null = not recorded */
  storeysAboveGround: number | null;
  /** Stand der Teile-Auslese: 2 = Teile ohne GroundSurface übernommen, gemeinsame Bodenhöhe (01.12.2026); fehlt = älter */
  partsRev?: number;
  parts: (ContextBuilding['parts'][number] & { lod2: Lod2Part })[];
};

/* ---------------- UTM 32/33 (GRS80) ⇄ WGS84 ---------------- */

const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const LON0 = (15 * Math.PI) / 180;

export const toUtm33 = (lon: number, lat: number): [number, number] => toUtm(lon, lat, 33);

/** ETRS89 / UTM zone 32 or 33 (EPSG:25832 / 25833) */
export function toUtm(lon: number, lat: number, zone: 32 | 33): [number, number] {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180 - (zone === 33 ? LON0 : (9 * Math.PI) / 180);
  const N = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = EP2 * Math.cos(phi) ** 2;
  const Aa = Math.cos(phi) * lam;
  const M =
    A *
    ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = K0 * N * (Aa + ((1 - T + C) * Aa ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5) / 120) + 500000;
  const y = K0 * (M + N * Math.tan(phi) * ((Aa * Aa) / 2 + ((5 - T + 9 * C + 4 * C * C) * Aa ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6) / 720));
  return [x, y];
}

export const fromUtm33 = (x: number, y: number): [number, number] => fromUtm(x, y, 33);

/** ETRS89 / UTM zone 32 or 33 → lon/lat */
export function fromUtm(x: number, y: number, zone: 32 | 33): [number, number] {
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const M = y / K0;
  const mu = M / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(phi1) ** 2);
  const T1 = Math.tan(phi1) ** 2;
  const C1 = EP2 * Math.cos(phi1) ** 2;
  const R1 = (A * (1 - E2)) / (1 - E2 * Math.sin(phi1) ** 2) ** 1.5;
  const D = (x - 500000) / (N1 * K0);
  const lat =
    phi1 -
    ((N1 * Math.tan(phi1)) / R1) *
      ((D * D) / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const lon = (zone === 33 ? LON0 : (9 * Math.PI) / 180) + (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) / Math.cos(phi1);
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

/* ---------------- tile grids ---------------- */

/**
 * Lower-left corners (km) of the grid tiles covering the bounds. `sizeKm` 1 or 2; `originKm` shifts the grid
 * (Baden-Württemberg: 2 km tiles on odd eastings → origin 1).
 */
export function gridTiles(bounds: number[], zone: 32 | 33, sizeKm: number, originKm: [number, number] = [0, 0]): [number, number][] {
  const [w, s, e, n] = bounds as [number, number, number, number];
  const corners = [toUtm(w, s, zone), toUtm(e, s, zone), toUtm(w, n, zone), toUtm(e, n, zone)];
  const xs = corners.map((c) => c[0] / 1000);
  const ys = corners.map((c) => c[1] / 1000);
  const snap = (v: number, o: number) => Math.floor((v - o) / sizeKm) * sizeKm + o;
  const out: [number, number][] = [];
  for (let x = snap(Math.min(...xs), originKm[0]); x <= snap(Math.max(...xs), originKm[0]); x += sizeKm)
    for (let y = snap(Math.min(...ys), originKm[1]); y <= snap(Math.max(...ys), originKm[1]); y += sizeKm) out.push([x, y]);
  return out;
}

/** Saxony's tile names (UTM 33, 2 km, even km), kept for callers and tests of the original module. */
export function lod2Tiles(bounds: number[]): string[] {
  return gridTiles(bounds, 33, 2).map(([x, y]) => `${x}_${y}`);
}

/* ---------------- ZIP ---------------- */

export interface ZipEntry {
  name: string;
  method: number;
  csize: number;
  size: number;
  /** offset of the local file header */
  local: number;
}

/** Central directory of a ZIP archive, given its end (the last ≤ 66 kB) and a reader for the directory bytes. */
export function zipDirectory(tail: Buffer, tailOffset: number): { cdOffset: number; cdSize: number } {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) !== 0x06054b50) continue;
    let cdSize = tail.readUInt32LE(i + 12);
    let cdOffset = tail.readUInt32LE(i + 16);
    // ZIP64: the end-of-central-directory locator precedes the record
    if ((cdOffset === 0xffffffff || cdSize === 0xffffffff) && i >= 20 && tail.readUInt32LE(i - 20) === 0x07064b50) {
      const rec = Number(tail.readBigUInt64LE(i - 12)) - tailOffset;
      if (rec >= 0 && tail.readUInt32LE(rec) === 0x06064b50) {
        cdSize = Number(tail.readBigUInt64LE(rec + 40));
        cdOffset = Number(tail.readBigUInt64LE(rec + 48));
      }
    }
    return { cdOffset, cdSize };
  }
  throw new Error('not a zip file');
}

export function zipEntries(cd: Buffer): ZipEntry[] {
  const out: ZipEntry[] = [];
  let p = 0;
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    let csize = cd.readUInt32LE(p + 20);
    let size = cd.readUInt32LE(p + 24);
    let local = cd.readUInt32LE(p + 42);
    // ZIP64 extra field (id 1): the 0xffffffff values follow in the order size, csize, offset
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.readUInt16LE(x);
      const len = cd.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (size === 0xffffffff) (size = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (csize === 0xffffffff) (csize = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (local === 0xffffffff) local = Number(cd.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    out.push({ name: cd.toString('utf8', p + 46, p + 46 + nameLen), method: cd.readUInt16LE(p + 10), csize, size, local });
    p = xEnd + commentLen;
  }
  return out;
}

/** Data of one entry, given the bytes starting at its local header. */
export function zipEntryData(e: ZipEntry, fromLocal: Buffer): Buffer {
  if (fromLocal.readUInt32LE(0) !== 0x04034b50) throw new Error('bad zip entry');
  const start = 30 + fromLocal.readUInt16LE(26) + fromLocal.readUInt16LE(28);
  const data = fromLocal.subarray(start, start + e.csize);
  return e.method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
}

const isCityGmlName = (name: string) => /\.(gml|xml)$/i.test(name) && !/(^|\/)__MACOSX\//.test(name) && !/meta/i.test(name.split('/').pop() ?? '');

/** All CityGML entries (`.gml`/`.xml`) of an in-memory ZIP archive. */
export function gmlEntriesFromZip(buf: Buffer): Buffer[] {
  const tailOffset = Math.max(0, buf.length - 66_000);
  const { cdOffset, cdSize } = zipDirectory(buf.subarray(tailOffset), tailOffset);
  return zipEntries(buf.subarray(cdOffset, cdOffset + cdSize))
    .filter((e) => isCityGmlName(e.name))
    .map((e) => zipEntryData(e, buf.subarray(e.local)));
}

/** The first CityGML entry of a ZIP archive as text. */
export function gmlFromZip(buf: Buffer): string {
  const first = gmlEntriesFromZip(buf)[0];
  if (!first) throw new Error('no .gml in zip');
  return first.toString('utf8');
}

/* ---------------- downloads ---------------- */

export const LOD2_USER_AGENT = 'plotra/0.1 (LoD2 context buildings)';

export async function httpGet(url: string, init: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<Response> {
  return fetch(url, { headers: { 'User-Agent': LOD2_USER_AGENT, ...init.headers }, signal: AbortSignal.timeout(init.timeoutMs ?? 300_000) });
}

/** true for bytes that start a CityGML document (several services answer missing tiles with HTTP 200 and an HTML page) */
export function looksLikeCityGml(head: Buffer | string): boolean {
  const s = (typeof head === 'string' ? head : head.toString('utf8', 0, Math.min(head.length, 4096))).replace(/^﻿/, '').trimStart();
  return s.startsWith('<') && !/^<(!doctype\s+)?html/i.test(s) && /CityModel|<\?xml/.test(s);
}

/** What a provider hands back for a tile: CityGML documents in memory, or one CityGML document as a stream. */
export type Lod2Payload = ({ gml: Buffer[] } | { stream: Readable }) & {
  /** small facts about the tile kept next to it as `<key>.meta.json` (e.g. GeoSN's data-currency table) */
  meta?: Record<string, string>;
};

/**
 * Download a ZIP tile and pick its CityGML entries; null if the service has no such tile. Entries matching `metaFiles`
 * (small text files such as GeoSN's `*_akt.csv`) come back as `meta`.
 */
export async function fetchZipTile(url: string, headers?: Record<string, string>, metaFiles?: RegExp): Promise<Lod2Payload | null> {
  const r = await httpGet(url, { headers });
  if (r.status === 404 || r.status === 410) return null;
  if (!r.ok) throw new Error(`LoD2 ${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) {
    // maintenance or error pages come with HTTP 200: not cached as "missing", asked again next time
    throw new Error(`LoD2 ${url}: no zip (${r.headers.get('content-type') ?? '?'}, ${buf.length} B)`);
  }
  const gml = gmlEntriesFromZip(buf);
  if (!gml.length) return null;
  return metaFiles ? { gml, meta: textEntriesFromZip(buf, metaFiles) } : { gml };
}

/** small text entries of an in-memory ZIP whose file name matches `pattern` (name → text) */
export function textEntriesFromZip(buf: Buffer, pattern: RegExp): Record<string, string> {
  const tailOffset = Math.max(0, buf.length - 66_000);
  const { cdOffset, cdSize } = zipDirectory(buf.subarray(tailOffset), tailOffset);
  const out: Record<string, string> = {};
  for (const e of zipEntries(buf.subarray(cdOffset, cdOffset + cdSize))) {
    const name = e.name.split('/').pop() ?? e.name;
    if (pattern.test(name) && e.csize < 1_000_000) out[name] = zipEntryData(e, buf.subarray(e.local)).toString('utf8');
  }
  return out;
}

/** Stream a plain CityGML tile; null if the service has no such tile. */
export async function fetchGmlTile(url: string, headers?: Record<string, string>): Promise<Lod2Payload | null> {
  const r = await httpGet(url, { headers });
  if (r.status === 404 || r.status === 410) return null;
  if (!r.ok || !r.body) throw new Error(`LoD2 ${url}: HTTP ${r.status}`);
  return { stream: Readable.fromWeb(r.body as import('node:stream/web').ReadableStream) };
}

/* ---------------- tile cache ---------------- */

/** missing tiles are asked again after this time */
const MISSING_TTL_MS = 14 * 24 * 3600 * 1000;
const inflight = new Map<string, Promise<string | null>>();

/**
 * Cached tile file (gzipped CityGML; several documents are simply concatenated) or null when the service has no tile.
 * Downloads once; parallel requests for the same tile share the download. With `maxAgeMs` an older file is fetched
 * again; if that fails (or the tile is gone) the old file stays and is asked again after another `maxAgeMs`.
 */
export function cachedTile(
  cacheDir: string,
  key: string,
  download: () => Promise<Lod2Payload | null>,
  opts: { maxAgeMs?: number } = {},
): Promise<string | null> {
  const file = path.join(cacheDir, `${key}.gml.gz`);
  const none = path.join(cacheDir, `${key}.none`);
  const have = fs.existsSync(file);
  if (have && !(opts.maxAgeMs && Date.now() - fs.statSync(file).mtimeMs > opts.maxAgeMs)) return Promise.resolve(file);
  if (!have && fs.existsSync(none) && Date.now() - fs.statSync(none).mtimeMs < MISSING_TTL_MS) return Promise.resolve(null);
  const running = inflight.get(file);
  if (running) return running;
  const keepOld = () => {
    const now = new Date();
    fs.utimesSync(file, now, now);
    return file;
  };
  const job = (async () => {
    let payload: Lod2Payload | null;
    try {
      payload = await download();
    } catch (e) {
      if (have) return keepOld();
      throw e;
    }
    fs.mkdirSync(cacheDir, { recursive: true });
    if (!payload) {
      if (have) return keepOld();
      fs.writeFileSync(none, '');
      return null;
    }
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      const ok = await writeGz(payload, tmp);
      if (!ok) {
        if (have) return keepOld();
        fs.writeFileSync(none, '');
        return null;
      }
      fs.renameSync(tmp, file);
      if (payload.meta) fs.writeFileSync(path.join(cacheDir, `${key}.meta.json`), JSON.stringify(payload.meta));
      return file;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  })().finally(() => inflight.delete(file));
  inflight.set(file, job);
  return job;
}

/** facts stored with a cached tile (see Lod2Payload.meta) */
export function tileMeta(file: string): Record<string, string> | null {
  const f = file.replace(/\.gml\.gz$/, '.meta.json');
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, string>;
  } catch {
    return null;
  }
}

/**
 * Data currency of a cached tile from the dates its buildings record: `data` = 90th percentile of each building's
 * newest date (robust against a few odd records), `footprint` = median footprint date (Grundrissaktualitaet: the
 * cadastre snapshot most footprints come from; a few later corrections don't move it).
 */
export async function tileDates(file: string): Promise<{ data?: string; footprint?: string; buildings: number }> {
  const dates: string[] = [];
  const footprints: string[] = [];
  let buildings = 0;
  for await (const block of buildingBlocks(tileText(file))) {
    buildings++;
    const d = buildingDate(block);
    if (d) dates.push(d);
    let f: string | undefined;
    for (const m of block.matchAll(FOOTPRINT_ATTR)) if (!f || m[1]! > f) f = m[1]!;
    if (f) footprints.push(f);
  }
  dates.sort();
  footprints.sort();
  const q = (v: string[], p: number) => (v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))] : undefined);
  return { data: q(dates, 0.9), footprint: q(footprints, 0.5), buildings };
}

/** gzip the payload into `file`; false when it isn't CityGML (nothing useful written) */
async function writeGz(payload: Lod2Payload, file: string): Promise<boolean> {
  if ('gml' in payload) {
    const docs = payload.gml.filter((b) => looksLikeCityGml(b));
    if (!docs.length) return false;
    fs.writeFileSync(file, zlib.gzipSync(Buffer.concat(docs.flatMap((d) => [d, Buffer.from('\n')])), { level: 6 }));
    return true;
  }
  const out = fs.createWriteStream(file);
  const gz = zlib.createGzip({ level: 6 });
  gz.pipe(out);
  let checked = false;
  try {
    for await (const chunk of payload.stream as AsyncIterable<Buffer>) {
      if (!checked) {
        checked = true;
        if (!looksLikeCityGml(chunk)) {
          payload.stream.destroy();
          gz.end();
          await new Promise<void>((r) => out.on('close', () => r()));
          return false;
        }
      }
      if (!gz.write(chunk)) await new Promise<void>((r) => gz.once("drain", () => r()));
    }
  } catch (e) {
    gz.destroy();
    out.destroy();
    throw e;
  }
  gz.end();
  await new Promise<void>((res, rej) => {
    out.on('close', () => res());
    out.on('error', rej);
  });
  return checked;
}

/* ---------------- CityGML → buildings ---------------- */

const BUILDING_OPEN = /<(?:[A-Za-z0-9_.-]+:)?Building[\s>]/g;
const BUILDING_CLOSE = /<\/(?:[A-Za-z0-9_.-]+:)?Building>/g;

/** Cut CityGML text (any chunking) into single `<bldg:Building>…</bldg:Building>` blocks. */
export async function* buildingBlocks(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let buf = '';
  for await (const chunk of chunks) {
    buf += chunk;
    let pos = 0;
    for (;;) {
      BUILDING_OPEN.lastIndex = pos;
      const open = BUILDING_OPEN.exec(buf);
      if (!open) {
        pos = Math.max(pos, buf.length - 64);
        break;
      }
      BUILDING_CLOSE.lastIndex = open.index;
      const close = BUILDING_CLOSE.exec(buf);
      if (!close) {
        pos = open.index;
        break;
      }
      yield buf.slice(open.index, close.index + close[0].length);
      pos = close.index + close[0].length;
    }
    buf = buf.slice(pos);
  }
}

/** Text chunks of a cached (gzipped) tile file. */
export function tileText(file: string): AsyncIterable<string> {
  const s = fs.createReadStream(file).pipe(zlib.createGunzip());
  s.setEncoding('utf8');
  return s as AsyncIterable<string>;
}

const SURF = /<bldg:(WallSurface|RoofSurface|GroundSurface|ClosureSurface)\b[\s\S]*?<\/bldg:\1>/g;
const EXTERIOR_POS = /<gml:exterior>[\s\S]*?<gml:posList[^>]*>([^<]*)<\/gml:posList>/g;
const GROUND_ATTR = /name="(?:BodenHoehe|HoeheGrund|H_DGM|hoehe_gelaende)"[^>]*>\s*<gen:value>\s*([-\d.]+)/;
const AGS_ATTR = /name="(?:Gemeindeschluessel|amtlicher_gemeindeschluessel)"[^>]*>\s*<gen:value>\s*(\d+)/;
const DATE_ATTR = /(?:<core:creationDate>|name="(?:Grundrissaktualitaet|LetzteAenderung)"[^>]*>\s*<gen:value>)\s*(\d{4}-\d{2}-\d{2})/g;
const FOOTPRINT_ATTR = /name="Grundrissaktualitaet"[^>]*>\s*<gen:value>\s*(\d{4}-\d{2}-\d{2})/g;

/** newest date a building block records (modelling date, footprint date, last change); undefined if none */
export function buildingDate(body: string): string | undefined {
  let best: string | undefined;
  for (const m of body.matchAll(DATE_ATTR)) if (!best || m[1]! > best) best = m[1]!;
  return best;
}

function ringsOf(xml: string): number[][] {
  const out: number[][] = [];
  for (const m of xml.matchAll(EXTERIOR_POS)) {
    const v = m[1]!.trim().split(/\s+/).map(Number);
    if (v.length >= 9) out.push(v);
  }
  return out;
}

/** numeric id from the GML id (stable, fits the numeric `mapboxBuildingId`) */
export function numericId(gmlId: string): number {
  let h = 2166136261;
  for (let i = 0; i < gmlId.length; i++) h = Math.imul(h ^ gmlId.charCodeAt(i), 16777619);
  return 1e12 + (h >>> 0);
}

const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** highest recorded storey count of a building or its parts (null if none is recorded) */
export function storeysOf(body: string): number | null {
  const vals = [...body.matchAll(/<bldg:storeysAboveGround>\s*(\d+)\s*</g)].map((m) => Number(m[1])).filter((n) => n > 0);
  return vals.length ? Math.max(...vals) : null;
}

/** Projected UTM box of lon/lat bounds. */
export function utmBox(bounds: number[], zone: 32 | 33): [number, number, number, number] {
  const [w, s, e, n] = bounds as [number, number, number, number];
  const c = [toUtm(w, s, zone), toUtm(e, s, zone), toUtm(w, n, zone), toUtm(e, n, zone)];
  return [Math.min(...c.map((b) => b[0])), Math.min(...c.map((b) => b[1])), Math.max(...c.map((b) => b[0])), Math.max(...c.map((b) => b[1]))];
}

/** Centre (UTM) of a building block: its own envelope, else the first coordinate list (files with one envelope per tile). */
function blockCentre(body: string, zone: 32 | 33): [number, number] | null {
  if (body.includes('geometry3DLoD2')) {
    // INSPIRE BU-core3d in EPSG:7423: lat lon h
    const pl = body.match(/<gml:posList[^>]*>\s*([-\d.]+)\s+([-\d.]+)/);
    return pl ? toUtm(Number(pl[2]), Number(pl[1]), zone) : null;
  }
  const head = body.slice(0, 2000);
  const env = head.match(/<gml:Envelope[^>]*>\s*<gml:lowerCorner>([^<]+)<\/gml:lowerCorner>\s*<gml:upperCorner>([^<]+)<\/gml:upperCorner>/);
  if (env) {
    const [lx, ly] = env[1]!.trim().split(/\s+/).map(Number);
    const [ux, uy] = env[2]!.trim().split(/\s+/).map(Number);
    if ([lx, ly, ux, uy].every(Number.isFinite)) return [(lx! + ux!) / 2, (ly! + uy!) / 2];
  }
  const pl = body.match(/<gml:posList[^>]*>([^<]*)</);
  if (!pl) return null;
  const v = pl[1]!.trim().split(/\s+/).map(Number);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < v.length; i += 3) {
    minX = Math.min(minX, v[i]!); maxX = Math.max(maxX, v[i]!);
    minY = Math.min(minY, v[i + 1]!); maxY = Math.max(maxY, v[i + 1]!);
  }
  return Number.isFinite(minX) ? [(minX + maxX) / 2, (minY + maxY) / 2] : null;
}

/** aktueller Stand der Teile-Auslese (siehe Lod2ContextBuilding.partsRev) */
export const LOD2_PARTS_REV = 2;

/** konvexe Hülle (Andrew), gegen den Uhrzeigersinn, ohne doppelten Endpunkt */
function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...new Map(pts.map((q) => [q[0].toFixed(3) + ',' + q[1].toFixed(3), q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** One `<bldg:Building>` block → context building (null when it has no usable LoD2 surfaces). */
export function parseLod2Building(body: string, zone: 32 | 33 = 33): Lod2ContextBuilding | null {
  const id = body.match(/gml:id="([^"]+)"/)?.[1];
  if (!id) return null;
  if (body.includes('geometry3DLoD2')) return parseInspireBuilding(body, id);
  // building parts (if any) plus the building's own surfaces before the first part
  const pieces = body.split(/<bldg:BuildingPart\b/);
  const units = pieces.length > 1 ? pieces : [body];
  const parts: Lod2ContextBuilding['parts'] = [];
  // Bodenhöhe des ganzen Gebäudes (Nutzer 01.12.2026): alle Teile stehen darauf; Teile ohne eigene GroundSurface – Turmhelme,
  // in Sachsen auch manche Teile am Boden – werden daran ausgerichtet statt verworfen (Garnisonkirche: Turm fehlte)
  let buildingGround = Infinity;
  for (const u of units) for (const sm of u.matchAll(SURF)) if (sm[1] === 'GroundSurface') for (const ring of ringsOf(sm[0])) for (let i = 2; i < ring.length; i += 3) buildingGround = Math.min(buildingGround, ring[i]!);
  for (const u of units) {
    const groundAttr = Number(u.match(GROUND_ATTR)?.[1] ?? body.match(GROUND_ATTR)?.[1] ?? NaN);
    const roofType = u.match(/<bldg:roofType[^>]*>([^<]+)/)?.[1];
    const surfaces: Lod2Surface[] = [];
    const footprints: number[][][][] = [];
    let zMin = Infinity;
    let zMax = -Infinity;
    let groundMin = Infinity;
    for (const sm of u.matchAll(SURF)) {
      const kind = sm[1];
      for (const ring of ringsOf(sm[0])) {
        for (let i = 2; i < ring.length; i += 3) {
          zMin = Math.min(zMin, ring[i]!);
          zMax = Math.max(zMax, ring[i]!);
          if (kind === 'GroundSurface') groundMin = Math.min(groundMin, ring[i]!);
        }
        if (kind === 'GroundSurface') {
          const r: number[][] = [];
          for (let i = 0; i + 2 < ring.length; i += 3) {
            const [lon, lat] = fromUtm(ring[i]!, ring[i + 1]!, zone);
            r.push([r7(lon), r7(lat)]);
          }
          footprints.push([r]);
        } else surfaces.push({ t: kind === 'WallSurface' ? 'w' : kind === 'RoofSurface' ? 'r' : 'c', ring });
      }
    }
    if (!surfaces.length) continue;
    // ohne GroundSurface: Grundriss aus den untersten Eckpunkten (konvexe Hülle), Höhe ab dem Boden des Gebäudes
    const noGround = !footprints.length;
    if (noGround) {
      const low: [number, number][] = [];
      for (const sf of surfaces) for (let i = 0; i + 2 < sf.ring.length; i += 3) if (sf.ring[i + 2]! <= zMin + 0.5) low.push([sf.ring[i]!, sf.ring[i + 1]!]);
      const hull = convexHull(low);
      if (hull.length < 3) continue;
      const r = hull.map(([x, y]) => {
        const [lon, lat] = fromUtm(x, y, zone);
        return [r7(lon), r7(lat)];
      });
      r.push([...r[0]!]);
      footprints.push([r]);
    }
    // gemeinsame Bodenhöhe aller Teile: aufgesetzte Teile (GroundSurface auf dem Dach, z. B. Turmgeschosse) bleiben oben, statt
    // auf den Boden zu rutschen (Nutzer 01.12.2026: „schräges Gebäude, das im Boden versinkt“ vor der Garnisonkirche)
    const base = Number.isFinite(groundAttr) ? groundAttr : Number.isFinite(buildingGround) ? buildingGround : Number.isFinite(groundMin) ? groundMin : zMin;
    for (const sf of surfaces) {
      const flat: number[] = [];
      // drop the closing vertex
      const pts = sf.ring.length / 3;
      const closed = pts > 1 && sf.ring[0] === sf.ring[sf.ring.length - 3] && sf.ring[1] === sf.ring[sf.ring.length - 2];
      for (let i = 0; i < (closed ? pts - 1 : pts); i++) {
        const [lon, lat] = fromUtm(sf.ring[i * 3]!, sf.ring[i * 3 + 1]!, zone);
        flat.push(r7(lon), r7(lat), r2(sf.ring[i * 3 + 2]! - base));
      }
      sf.ring = flat;
    }
    parts.push({ footprints, height: r2(Math.max(0, zMax - base)), lod2: { roofType, surfaces } });
  }
  if (!parts.length) return null;
  return {
    mapboxBuildingId: numericId(id),
    gmlId: id,
    source: 'lod2',
    function: body.match(/<bldg:function[^>]*>([^<]+)/)?.[1],
    ags: body.match(AGS_ATTR)?.[1],
    date: buildingDate(body),
    storeysAboveGround: storeysOf(body),
    parts,
    heightDelta: 0,
    elevation: 0,
    partsRev: LOD2_PARTS_REV,
  };
}

/** Buildings of CityGML text chunks whose centre lies inside the bounds. */
export async function lod2BuildingsFrom(chunks: AsyncIterable<string>, bounds: number[], zone: 32 | 33): Promise<Lod2ContextBuilding[]> {
  const [minX, minY, maxX, maxY] = utmBox(bounds, zone);
  const out: Lod2ContextBuilding[] = [];
  for await (const block of buildingBlocks(chunks)) {
    const c = blockCentre(block, zone);
    if (!c || c[0] < minX || c[0] > maxX || c[1] < minY || c[1] > maxY) continue;
    const b = parseLod2Building(block, zone);
    if (b) out.push(b);
  }
  return out;
}

/** Synchronous variant for a whole CityGML document in memory (tests, small files). */
export function parseLod2Buildings(gml: string, bounds: number[], zone: 32 | 33 = 33): Lod2ContextBuilding[] {
  const [minX, minY, maxX, maxY] = utmBox(bounds, zone);
  const out: Lod2ContextBuilding[] = [];
  BUILDING_OPEN.lastIndex = 0;
  let pos = 0;
  for (;;) {
    BUILDING_OPEN.lastIndex = pos;
    const open = BUILDING_OPEN.exec(gml);
    if (!open) break;
    BUILDING_CLOSE.lastIndex = open.index;
    const close = BUILDING_CLOSE.exec(gml);
    if (!close) break;
    const block = gml.slice(open.index, close.index + close[0].length);
    pos = close.index + close[0].length;
    const c = blockCentre(block, zone);
    if (!c || c[0] < minX || c[0] > maxX || c[1] < minY || c[1] > maxY) continue;
    const b = parseLod2Building(block, zone);
    if (b) out.push(b);
  }
  return out;
}

/* ---------------- INSPIRE Buildings 3D (BU-core3d) ---------------- */

/**
 * INSPIRE `bu-core3d:Building` with `geometry3DLoD2` as one MultiSurface in EPSG:7423 (lat lon h; Hessen, Saarland WFS).
 * The polygons carry no wall/roof/ground semantics: steep ones (normal within ~10° of horizontal) are walls, horizontal
 * ones at the lowest level are the ground (footprint), the rest roof.
 */
export function parseInspireBuilding(body: string, id = body.match(/gml:id="([^"]+)"/)?.[1] ?? ''): Lod2ContextBuilding | null {
  const rings: number[][] = [];
  for (const m of body.matchAll(EXTERIOR_POS)) {
    const v = m[1]!.trim().split(/\s+/).map(Number);
    if (v.length >= 9 && v.every(Number.isFinite)) rings.push(v);
  }
  if (!rings.length) return null;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const r of rings) for (let i = 2; i < r.length; i += 3) (zMin = Math.min(zMin, r[i]!)), (zMax = Math.max(zMax, r[i]!));
  const lat0 = rings[0]![0]!;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  const surfaces: Lod2Surface[] = [];
  const footprints: number[][][][] = [];
  const roofs: number[][][][] = [];
  for (const r of rings) {
    // Newell normal in local metres
    let nx = 0, ny = 0, nz = 0, zr = -Infinity;
    const n = r.length / 3;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ya, xa, za] = [r[i * 3]! * ky, r[i * 3 + 1]! * kx, r[i * 3 + 2]!];
      const [yb, xb, zb] = [r[j * 3]! * ky, r[j * 3 + 1]! * kx, r[j * 3 + 2]!];
      nx += (ya - yb) * (za + zb);
      ny += (za - zb) * (xa + xb);
      nz += (xa - xb) * (ya + yb);
      zr = Math.max(zr, za);
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    const vertical = Math.abs(nz / len) < 0.17;
    const ground = !vertical && zr - zMin < 0.3 && Math.abs(nz / len) > 0.98;
    const closed = n > 1 && r[0] === r[r.length - 3] && r[1] === r[r.length - 2];
    const flat: number[] = [];
    const poly: number[][] = [];
    for (let i = 0; i < (closed ? n - 1 : n); i++) {
      flat.push(r7(r[i * 3 + 1]!), r7(r[i * 3]!), r2(r[i * 3 + 2]! - zMin));
      poly.push([r7(r[i * 3 + 1]!), r7(r[i * 3]!)]);
    }
    if (ground) footprints.push([[...poly, poly[0]!]]);
    else {
      surfaces.push({ t: vertical ? 'w' : 'r', ring: flat });
      if (!vertical) roofs.push([[...poly, poly[0]!]]);
    }
  }
  if (!surfaces.length) return null;
  const use = body.match(/CurrentUseValue\/([A-Za-z]+)/)?.[1];
  return {
    mapboxBuildingId: numericId(id),
    gmlId: id,
    source: 'lod2',
    function: use,
    storeysAboveGround: null,
    // without a ground polygon the roof faces stand in for the footprint (same outline seen from above)
    parts: [{ footprints: footprints.length ? footprints : roofs, height: r2(zMax - zMin), lod2: { surfaces } }],
    heightDelta: 0,
    elevation: 0,
    partsRev: LOD2_PARTS_REV,
  };
}
