// LoD2 context buildings for Saxony: GeoSN "3D-Stadtmodell LoD2 CityGML", open data
// (DL-DE/BY-2.0), 2 × 2 km tiles in ETRS89 / UTM 33 (EPSG:25833), served from the GeoSN GeoCloud share
// `lod2_33<E km>_<N km>_2_sn_citygml.zip` (E/N = even km of the lower-left corner).
// Tiles are cached on disk; buildings inside the project bounds are converted to the context-building format with an
// extra `lod2` block per part: wall/roof surfaces as flat [lon, lat, z, …] rings, z relative to the building's ground.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ContextBuilding } from './contextBuilder.js';

export const LOD2_ATTRIBUTION = '3D-Stadtmodell LoD2 © GeoSN, dl-de/by-2-0';
const SHARE = 'https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/AyJqXpJAZJXomCb';
/** rough coverage of Saxony [w, s, e, n] */
export const SAXONY: [number, number, number, number] = [11.87, 50.17, 15.04, 51.69];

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
  function?: string;
  /** storeys above ground from the cadastre (ALKIS, CityGML bldg:storeysAboveGround); null = not recorded */
  storeysAboveGround: number | null;
  parts: (ContextBuilding['parts'][number] & { lod2: Lod2Part })[];
};

/* ---------------- UTM 33 (GRS80) ⇄ WGS84 ---------------- */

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

/* ---------------- tiles ---------------- */

/** Tile names (lower-left km, even) covering the bounds. */
export function lod2Tiles(bounds: number[]): string[] {
  const [w, s, e, n] = bounds as [number, number, number, number];
  const corners = [toUtm33(w, s), toUtm33(e, s), toUtm33(w, n), toUtm33(e, n)];
  const xs = corners.map((c) => c[0] / 1000);
  const ys = corners.map((c) => c[1] / 1000);
  const ev = (v: number) => Math.floor(v / 2) * 2;
  const out: string[] = [];
  for (let x = ev(Math.min(...xs)); x <= ev(Math.max(...xs)); x += 2) for (let y = ev(Math.min(...ys)); y <= ev(Math.max(...ys)); y += 2) out.push(`${x}_${y}`);
  return out;
}

/** Minimal ZIP reader: the first entry whose name ends with `.gml` (deflate or stored). */
export function gmlFromZip(buf: Buffer): string {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.endsWith('.gml')) continue;
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(start, start + csize);
    return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
  }
  throw new Error('no .gml in zip');
}

async function tileGml(tile: string, cacheDir: string): Promise<string | null> {
  const file = path.join(cacheDir, `lod2_33${tile}_2_sn_citygml.zip`);
  let buf: Buffer;
  if (fs.existsSync(file)) buf = fs.readFileSync(file);
  else {
    const r = await fetch(`${SHARE}/lod2_33${tile}_2_sn_citygml.zip`, { headers: { 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': 'plotra/0.1' }, signal: AbortSignal.timeout(120_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`LoD2 tile ${tile}: HTTP ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, buf);
  }
  return gmlFromZip(buf);
}

/* ---------------- CityGML → context buildings ---------------- */

const SURF = /<bldg:(WallSurface|RoofSurface|GroundSurface|ClosureSurface)\b[\s\S]*?<\/bldg:\1>/g;
const EXTERIOR_POS = /<gml:exterior>[\s\S]*?<gml:posList[^>]*>([^<]*)<\/gml:posList>/g;

function ringsOf(xml: string): number[][] {
  const out: number[][] = [];
  for (const m of xml.matchAll(EXTERIOR_POS)) {
    const v = m[1].trim().split(/\s+/).map(Number);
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

/** Parse one tile's buildings whose ground lies inside the bounds (UTM box). */
/** highest recorded storey count of a building or its parts (null if none is recorded) */
export function storeysOf(body: string): number | null {
  const vals = [...body.matchAll(/<bldg:storeysAboveGround>\s*(\d+)\s*</g)].map((m) => Number(m[1])).filter((n) => n > 0);
  return vals.length ? Math.max(...vals) : null;
}

export function parseLod2Buildings(gml: string, bounds: number[]): Lod2ContextBuilding[] {
  const [w, s, e, n] = bounds as [number, number, number, number];
  const box = [toUtm33(w, s), toUtm33(e, s), toUtm33(w, n), toUtm33(e, n)];
  const minX = Math.min(...box.map((b) => b[0]));
  const maxX = Math.max(...box.map((b) => b[0]));
  const minY = Math.min(...box.map((b) => b[1]));
  const maxY = Math.max(...box.map((b) => b[1]));
  const out: Lod2ContextBuilding[] = [];
  const chunks = gml.split('<bldg:Building gml:id="').slice(1);
  for (const chunk of chunks) {
    const id = chunk.slice(0, chunk.indexOf('"'));
    const body = chunk.slice(0, chunk.indexOf('</bldg:Building>') + 1 || undefined);
    const env = body.match(/<gml:lowerCorner>([^<]+)<\/gml:lowerCorner>\s*<gml:upperCorner>([^<]+)<\/gml:upperCorner>/);
    if (!env) continue;
    const [lx, ly] = env[1].trim().split(/\s+/).map(Number);
    const [ux, uy] = env[2].trim().split(/\s+/).map(Number);
    const cx = (lx + ux) / 2;
    const cy = (ly + uy) / 2;
    if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
    // building parts (if any), else the building itself
    const partXml = body.split(/<bldg:BuildingPart\b/).slice(1);
    const units = partXml.length ? partXml : [body];
    const parts: Lod2ContextBuilding['parts'] = [];
    for (const u of units) {
      const ground = Number(u.match(/name="BodenHoehe">\s*<gen:value>([^<]+)/)?.[1] ?? body.match(/name="BodenHoehe">\s*<gen:value>([^<]+)/)?.[1] ?? NaN);
      const roofType = u.match(/<bldg:roofType>([^<]+)/)?.[1];
      const surfaces: Lod2Surface[] = [];
      const footprints: number[][][][] = [];
      let zMin = Infinity;
      let zMax = -Infinity;
      for (const sm of u.matchAll(SURF)) {
        const kind = sm[1];
        for (const ring of ringsOf(sm[0])) {
          for (let i = 2; i < ring.length; i += 3) {
            zMin = Math.min(zMin, ring[i]);
            zMax = Math.max(zMax, ring[i]);
          }
          if (kind === 'GroundSurface') {
            const r: number[][] = [];
            for (let i = 0; i + 2 < ring.length; i += 3) {
              const [lon, lat] = fromUtm33(ring[i], ring[i + 1]);
              r.push([r7(lon), r7(lat)]);
            }
            footprints.push([r]);
          } else surfaces.push({ t: kind === 'WallSurface' ? 'w' : kind === 'RoofSurface' ? 'r' : 'c', ring });
        }
      }
      if (!surfaces.length) continue;
      const base = Number.isFinite(ground) ? ground : zMin;
      for (const sf of surfaces) {
        const flat: number[] = [];
        // drop the closing vertex
        const pts = sf.ring.length / 3;
        const closed = pts > 1 && sf.ring[0] === sf.ring[sf.ring.length - 3] && sf.ring[1] === sf.ring[sf.ring.length - 2];
        for (let i = 0; i < (closed ? pts - 1 : pts); i++) {
          const [lon, lat] = fromUtm33(sf.ring[i * 3], sf.ring[i * 3 + 1]);
          flat.push(r7(lon), r7(lat), r2(sf.ring[i * 3 + 2] - base));
        }
        sf.ring = flat;
      }
      if (!footprints.length) continue;
      parts.push({ footprints, height: r2(Math.max(0, zMax - base)), lod2: { roofType, surfaces } });
    }
    if (!parts.length) continue;
    out.push({
      mapboxBuildingId: numericId(id),
      gmlId: id,
      source: 'lod2',
      function: body.match(/<bldg:function>([^<]+)/)?.[1],
      storeysAboveGround: storeysOf(body),
      parts,
      heightDelta: 0,
      elevation: 0,
    });
  }
  return out;
}

export const inSaxony = (bounds: number[]) => {
  const cx = (bounds[0] + bounds[2]) / 2;
  const cy = (bounds[1] + bounds[3]) / 2;
  return cx >= SAXONY[0] && cx <= SAXONY[2] && cy >= SAXONY[1] && cy <= SAXONY[3];
};

/** LoD2 buildings for the project bounds (null when outside Saxony or no tile is available). */
export async function computeLod2Buildings(bounds: number[], cacheDir: string): Promise<Lod2ContextBuilding[] | null> {
  if (bounds.length !== 4 || !inSaxony(bounds)) return null;
  const seen = new Set<string>();
  const out: Lod2ContextBuilding[] = [];
  let any = false;
  for (const tile of lod2Tiles(bounds)) {
    const gml = await tileGml(tile, cacheDir);
    if (!gml) continue;
    any = true;
    for (const b of parseLod2Buildings(gml, bounds)) {
      if (seen.has(b.gmlId)) continue;
      seen.add(b.gmlId);
      out.push(b);
    }
  }
  return any ? out : null;
}
