// Server-side rendering of map layers: one GetMap/export request per layer for the
// project's terrain bbox (EPSG:3857), stored as PNG; 256-px thumbnails per catalogue layer with data/noData status.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AppConfig } from '../config.js';
import { fillServiceUrl, resolveUpstream, type CatalogLayer } from './layerCatalog.js';
import { fetchWfsImage } from './wfsLayer.js';

/** Browser-like UA: some providers (BfN) reject non-browser clients – likely why PLOTRA proxies them. */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export interface FetchedImage {
  buffer: Buffer;
  width: number;
  height: number;
  contentType: string;
  requestedWidth: number;
}

function isImage(buf: Buffer, contentType: string): boolean {
  if (buf.length < 8) return false;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8;
  return (png || jpg) && /image\//i.test(contentType || 'image/');
}

/**
 * Fetch a layer image for bbox/size. Providers cap the image size (e.g. BfS geoserver 2048), so like a
 * robust server we fall back 4096 → 2048 → 1024 while keeping the aspect ratio. Returns null on failure.
 */
export async function fetchLayerImage(
  layer: CatalogLayer,
  bbox: number[],
  width: number,
  height: number,
  cfg: AppConfig,
  timeoutMs = 30_000,
): Promise<FetchedImage | null> {
  if (cfg.offlineLayers) return null;
  // Vektordienst: Objekte holen und selbst zeichnen (wfsLayer.ts)
  if (layer.wfs) {
    const buf = await fetchWfsImage(layer.wfs, bbox, width, height, UA, timeoutMs);
    return buf ? { buffer: buf, width, height, contentType: 'image/png', requestedWidth: width } : null;
  }
  const sizes = [1, 0.5, 0.25];
  for (const f of sizes) {
    const w = Math.max(1, Math.round(width * f));
    const h = Math.max(1, Math.round(height * f));
    if (f < 1 && Math.max(w, h) < 512) break;
    const url = resolveUpstream(fillServiceUrl(layer.serviceUrl, bbox, w, h), cfg);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/png,image/*;q=0.9' }, signal: AbortSignal.timeout(timeoutMs) });
      const buf = Buffer.from(await r.arrayBuffer());
      const ct = r.headers.get('content-type') ?? '';
      if (r.ok && isImage(buf, ct)) return { buffer: buf, width: w, height: h, contentType: ct.split(';')[0] || 'image/png', requestedWidth: width };
    } catch {
      /* try next size */
    }
  }
  return null;
}

/* ---------------- minimal PNG decoder (alpha check only) ---------------- */

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Entfilterte Zeilen eines 8-Bit-PNG (grey/RGB/palette/grey-alpha/RGBA, nicht interlaced); null für alles andere. */
function pngRows(buf: Buffer): { w: number; h: number; bpp: number; ctype: number; trns: Buffer | null; rows: () => Generator<Buffer> } | null {
  if (!(buf[0] === 0x89 && buf[1] === 0x50)) return null;
  let off = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let ctype = 0;
  let interlace = 0;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      if (data.length < 13) return null;
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8]!;
      ctype = data[9]!;
      interlace = data[12]!;
    } else if (type === 'tRNS') trns = Buffer.from(data);
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || !w || !h) return null;
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype as 0 | 2 | 3 | 4 | 6];
  if (!bpp) return null;
  const stride = w * bpp;
  // Schutz vor übergroßen Bildern (Dekompression): höchstens 64 MB entpackt
  if ((stride + 1) * h > 64 * 1024 * 1024) return null;
  return {
    w,
    h,
    bpp,
    ctype,
    trns,
    rows: function* () {
      let raw: Buffer;
      try {
        raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * h + 1024 });
      } catch {
        return;
      }
      if (raw.length < (stride + 1) * h) return;
      let prev = Buffer.alloc(stride);
      for (let y = 0; y < h; y++) {
        const cur = Buffer.alloc(stride);
        const base = y * (stride + 1);
        const ft = raw[base]!;
        for (let x = 0; x < stride; x++) {
          const v = raw[base + 1 + x]!;
          const a = x >= bpp ? cur[x - bpp]! : 0;
          const b = prev[x]!;
          const c = x >= bpp ? prev[x - bpp]! : 0;
          cur[x] = (v + (ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : ft === 4 ? paeth(a, b, c) : 0)) & 0xff;
        }
        yield cur;
        prev = cur;
      }
    },
  };
}

/**
 * True when every pixel of a PNG is fully transparent (= "noData" preview status).
 * Supports 8-bit grey/RGB/palette/grey-alpha/RGBA; anything else (JPEG, 16 bit, interlaced) counts as data.
 */
export function isFullyTransparent(buf: Buffer): boolean {
  const png = pngRows(buf);
  if (!png) return false;
  const { w, ctype, trns } = png;
  // Without alpha channel or tRNS everything is opaque.
  if ((ctype === 0 || ctype === 2 || ctype === 3) && !trns) return false;
  let seen = 0;
  for (const cur of png.rows()) {
    seen++;
    for (let x = 0; x < w; x++) {
      let alpha = 255;
      if (ctype === 6) alpha = cur[x * 4 + 3]!;
      else if (ctype === 4) alpha = cur[x * 2 + 1]!;
      else if (ctype === 3) alpha = trns && cur[x]! < trns.length ? trns[cur[x]!]! : 255;
      else if (ctype === 0) alpha = trns && cur[x] === trns[1] ? 0 : 255;
      else if (ctype === 2) alpha = trns && cur[x * 3] === trns[1] && cur[x * 3 + 1] === trns[3] && cur[x * 3 + 2] === trns[5] ? 0 : 255;
      if (alpha !== 0) return false;
    }
  }
  return seen === png.h;
}

/** Breite und Höhe eines PNG aus dem IHDR; null, wenn es kein PNG ist. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || !(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * True, wenn ein PNG nichts zeigt: alle Pixel gleich (einfarbige Fläche, z. B. weißes Bild) oder alle durchsichtig. Für Legenden –
 * manche Dienste antworten auf GetLegendGraphic mit einem leeren Bild. Nicht lesbare PNG (16 Bit, interlaced) gelten als Inhalt.
 */
export function isBlankPng(buf: Buffer): boolean {
  const png = pngRows(buf);
  if (!png) return false;
  let first: Buffer | null = null;
  let seen = 0;
  for (const cur of png.rows()) {
    seen++;
    first ??= Buffer.from(cur.subarray(0, png.bpp));
    for (let x = 0; x < cur.length; x++) if (cur[x] !== first[x % png.bpp]) return isFullyTransparent(buf);
  }
  return seen === png.h;
}

/* ---------------- storage ---------------- */

export function writeLayerFile(cfg: AppConfig, rel: string, buf: Buffer): string {
  const abs = path.join(cfg.filesDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return `/api/files/${rel}`;
}

/** Map with a limited number of concurrent async jobs. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]!);
      }
    }),
  );
  return out;
}

/** WGS84 lon/lat → EPSG:3857 metres (as turf toMercator). */
export function toMercator(lon: number, lat: number): [number, number] {
  const R = 6378137;
  const x = (R * lon * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [x, y];
}

/** Image size: long side 4096 px, short side proportional. */
export function imageSizeFor(aspect: number): { width: number; height: number } {
  const EM = 4096;
  return aspect >= 1 ? { width: EM, height: Math.max(1, Math.round(EM / aspect)) } : { width: Math.max(1, Math.round(EM * aspect)), height: EM };
}

/** Mercator-y → geografische Breite (Grad) */
function latOfMercatorY(y: number): number {
  return ((2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180) / Math.PI;
}

/** kleinste Kantenlänge eines maßstabsgerecht geholten Bildes (px): darunter wird auch Flächenhaftes unscharf */
const MIN_LABELLED_PX = 512;

/**
 * Bildgröße für eine Ebene (Dok. 56 §1): Ebenen mit `pxPerMeter` werden maßstabsgerecht geholt, damit Linien und Beschriftung des
 * Kartenservers lesbar bleiben (lange Seite = Geländemeter × pxPerMeter, mindestens 512 px, höchstens die angefragte Größe);
 * alle anderen in der angefragten Größe.
 */
export function layerImageSize(layer: { pxPerMeter?: number; minScale?: number }, bbox: number[], width: number, height: number): { width: number; height: number } {
  if (bbox.length !== 4) return { width, height };
  if (layer.minScale) {
    // WMS-Maßstab = Mercator-Meter / (Pixel × 0,28 mm); darunter zeichnet der Dienst nichts
    const mercLong = Math.max(Math.abs(bbox[2]! - bbox[0]!), Math.abs(bbox[3]! - bbox[1]!));
    const maxPx = Math.max(128, Math.floor(mercLong / (0.00028 * layer.minScale)));
    const long = Math.max(width, height);
    if (maxPx < long) {
      const f = maxPx / long;
      width = Math.max(1, Math.round(width * f));
      height = Math.max(1, Math.round(height * f));
    }
  }
  if (!layer.pxPerMeter) return { width, height };
  const lat = latOfMercatorY((bbox[1]! + bbox[3]!) / 2);
  const k = Math.cos((lat * Math.PI) / 180);
  const groundLong = Math.max(Math.abs(bbox[2]! - bbox[0]!), Math.abs(bbox[3]! - bbox[1]!)) * k;
  const want = Math.max(MIN_LABELLED_PX, Math.round(groundLong * layer.pxPerMeter));
  const long = Math.max(width, height);
  if (want >= long) return { width, height };
  const f = want / long;
  return { width: Math.max(1, Math.round(width * f)), height: Math.max(1, Math.round(height * f)) };
}
