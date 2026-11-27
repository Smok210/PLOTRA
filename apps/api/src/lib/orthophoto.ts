// Amtliche Luftbilder (Digitale Orthophotos, DOP) als Bodenbild und als Grundlage der Baumerkennung (orthoTrees.ts).
// Die Content-Security-Policy der App lässt externe Bilder nur von Mapbox/Google zu – deshalb holt die API das Bild beim
// Landesdienst (WMS 1.3.0 GetMap in EPSG:3857, bei basemap.at XYZ-Kacheln), setzt es aus Teilbildern ≤ 2048 px zusammen und
// legt es als JPEG unter files/ortho/ ab (gleiche Ablage wie die Kartenebenen, layerImages.ts).
//
// Verzeichnis: alle 16 Länder mit offenem DOP-WMS (Stand 27.11.2026 per GetCapabilities und GetMap geprüft, siehe `verified`),
// dazu Niederlande (PDOK), Schweiz (swisstopo SWISSIMAGE), Österreich (basemap.at Orthofoto) und Frankreich (IGN BD ORTHO).
// Abdeckung: in Deutschland nach Bundesland (germanStates.ts, mit Grenzpuffer → an Landesgrenzen mehrere Kandidaten), sonst grob
// nach Rechteck. Ob ein Dienst den Ort wirklich zeigt, entscheidet das Bild: überwiegend leer (weiß, schwarz, durchsichtig) →
// nächster Kandidat.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import type { AppConfig } from '../config.js';
import { mapLimit } from './layerImages.js';
import { statesNear, type StateCode } from './germanStates.js';

export type Bounds = [number, number, number, number];

export interface OrthoService {
  id: string;
  /** Anzeige, z. B. „Berlin – TrueDOP 2024 (20 cm)“ */
  label: string;
  country: 'DE' | 'NL' | 'CH' | 'AT' | 'FR';
  /** Bundesland (nur DE) */
  state?: StateCode;
  /** grobe Abdeckung WGS84 [W, S, O, N] (Ausland; in DE gilt das Land) */
  coverage: Bounds;
  /** Bodenauflösung (m) */
  resolutionM: number;
  kind: 'wms' | 'xyz';
  /** WMS: Dienst-URL ohne Parameter; XYZ: Vorlage mit {z}/{x}/{y} */
  url: string;
  layers?: string;
  format?: 'image/jpeg' | 'image/png';
  /** XYZ: höchste Zoomstufe */
  maxZoom?: number;
  /** Quellenvermerk wie vom Anbieter verlangt */
  attribution: string;
  license: string;
  /** Datum der Live-Prüfung (GetCapabilities + GetMap) oder null, wenn der Dienst bei der Prüfung nicht antwortete */
  verified: string | null;
}

const DE: Bounds = [5.8, 47.2, 15.1, 55.1];
const CHECKED = '2026-11-27';

export const ORTHO_SERVICES: OrthoService[] = [
  { id: 'de-be', state: 'BE', label: 'Berlin – TrueDOP 2024 (20 cm)', url: 'https://gdi.berlin.de/services/wms/truedop_2024', layers: 'truedop_2024', attribution: '© Geoportal Berlin / TrueDOP 2024', license: 'dl-de/zero-2-0', ...de() },
  { id: 'de-bb', state: 'BB', label: 'Brandenburg – DOP20 (20 cm)', url: 'https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', layers: 'bebb_dop20c', attribution: '© GeoBasis-DE/LGB', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-bw', state: 'BW', label: 'Baden-Württemberg – DOP20 (20 cm)', url: 'https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LGL-BW_ATKIS_DOP_20_C', layers: 'IMAGES_DOP_20_RGB', attribution: '© LGL-BW (2026), www.lgl-bw.de', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-by', state: 'BY', label: 'Bayern – DOP20 (20 cm)', url: 'https://geoservices.bayern.de/od/wms/dop/v1/dop20', layers: 'by_dop20c', attribution: '© Bayerische Vermessungsverwaltung', license: 'CC BY 4.0', ...de() },
  { id: 'de-hb', state: 'HB', label: 'Bremen – DOP20 2023 (20 cm)', url: 'https://geodienste.bremen.de/wms_dop20_2023', layers: 'DOP20_2023_HB,DOP20_2023_BHV', attribution: '© Landesamt GeoInformation Bremen', license: 'CC BY 4.0', ...de() },
  { id: 'de-he', state: 'HE', label: 'Hessen – DOP20 (20 cm)', url: 'https://www.gds-srv.hessen.de/cgi-bin/lika-services/ogc-free-images.ows', layers: 'he_dop20_rgb', attribution: '© HVBG', license: 'dl-de/zero-2-0 (HVGG § 24)', ...de() },
  { id: 'de-hh', state: 'HH', label: 'Hamburg – DOP belaubt (20 cm)', url: 'https://geodienste.hamburg.de/wms_dop_zeitreihe_belaubt', layers: 'dop_zeitreihe_belaubt', attribution: '© Freie und Hansestadt Hamburg, LGV', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-mv', state: 'MV', label: 'Mecklenburg-Vorpommern – DOP (20 cm)', url: 'https://www.geodaten-mv.de/dienste/adv_dop', layers: 'mv_dop', attribution: '© GeoBasis-DE/M-V', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-ni', state: 'NI', label: 'Niedersachsen – DOP20 (20 cm)', url: 'https://opendata.lgln.niedersachsen.de/doorman/noauth/wms_ni_dop', layers: 'ni_dop20', attribution: '© LGLN', license: 'CC BY 4.0', ...de(), verified: null },
  { id: 'de-nw', state: 'NW', label: 'Nordrhein-Westfalen – DOP (10/20 cm)', url: 'https://www.wms.nrw.de/geobasis/wms_nw_dop', layers: 'nw_dop_rgb', attribution: '© Geobasis NRW', license: 'dl-de/zero-2-0', ...de(), resolutionM: 0.1 },
  { id: 'de-rp', state: 'RP', label: 'Rheinland-Pfalz – DOP20 (20 cm)', url: 'https://geo4.service24.rlp.de/wms/rp_dop20.fcgi', layers: 'rp_dop20', attribution: '© GeoBasis-DE / LVermGeoRP (2026), www.lvermgeo.rlp.de', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-sh', state: 'SH', label: 'Schleswig-Holstein – DOP20 (20 cm)', url: 'https://service.gdi-sh.de/WMS_SH_DOP20col_OpenGBD', layers: 'sh_dop20_rgb', attribution: '© GeoBasis-DE/LVermGeo SH', license: 'CC BY 4.0', ...de() },
  { id: 'de-sl', state: 'SL', label: 'Saarland – DOP20 (20 cm)', url: 'https://geoportal.saarland.de/freewms/dop2023', layers: 'sl_dop20_rgb', attribution: '© GeoBasis DE/LVGL-SL (2026)', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-sn', state: 'SN', label: 'Sachsen – DOP20 (20 cm)', url: 'https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', layers: 'sn_dop_020', attribution: '© GeoSN', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-st', state: 'ST', label: 'Sachsen-Anhalt – DOP20 (20 cm)', url: 'https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_DOP_WMS_OpenData/guest', layers: 'lsa_lvermgeo_dop20_2', attribution: '© GeoBasis-DE / LVermGeo ST', license: 'dl-de/by-2-0', ...de() },
  { id: 'de-th', state: 'TH', label: 'Thüringen – DOP20 (20 cm)', url: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP', layers: 'th_dop', attribution: '© GDI-Th', license: 'CC BY 4.0', ...de() },
  // Nachbarländer
  { id: 'nl-pdok', country: 'NL', label: 'Nederland – PDOK Luchtfoto actueel (8 cm)', coverage: [3.2, 50.7, 7.3, 53.6], resolutionM: 0.08, kind: 'wms', url: 'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0', layers: 'Actueel_orthoHR', format: 'image/jpeg', attribution: '© Beeldmateriaal Nederland / PDOK', license: 'CC BY 4.0', verified: CHECKED },
  { id: 'ch-swisstopo', country: 'CH', label: 'Schweiz – swisstopo SWISSIMAGE (10 cm)', coverage: [5.9, 45.8, 10.5, 47.85], resolutionM: 0.1, kind: 'wms', url: 'https://wms.geo.admin.ch/', layers: 'ch.swisstopo.swissimage', format: 'image/jpeg', attribution: '© swisstopo', license: 'Open Government Data (swisstopo)', verified: CHECKED },
  { id: 'at-basemap', country: 'AT', label: 'Österreich – basemap.at Orthofoto (30 cm)', coverage: [9.5, 46.35, 17.2, 49.05], resolutionM: 0.3, kind: 'xyz', url: 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg', maxZoom: 19, attribution: '© basemap.at', license: 'CC BY 4.0', verified: CHECKED },
  { id: 'fr-ign', country: 'FR', label: 'France – IGN BD ORTHO (20 cm)', coverage: [-5.2, 41.3, 9.6, 51.1], resolutionM: 0.2, kind: 'wms', url: 'https://data.geopf.fr/wms-r/wms', layers: 'ORTHOIMAGERY.ORTHOPHOTOS', format: 'image/jpeg', attribution: '© IGN – BD ORTHO', license: 'Licence Ouverte Etalab 2.0', verified: CHECKED },
];

function de() {
  return { country: 'DE' as const, coverage: DE, resolutionM: 0.2, kind: 'wms' as const, format: 'image/jpeg' as const, verified: CHECKED as string | null };
}

/** öffentliche Beschreibung eines Dienstes (ohne URL-Details) */
export interface OrthoServiceInfo {
  id: string;
  label: string;
  attribution: string;
  license: string;
  resolutionM: number;
}
export const serviceInfo = (s: OrthoService): OrthoServiceInfo => ({ id: s.id, label: s.label, attribution: s.attribution, license: s.license, resolutionM: s.resolutionM });

/**
 * Kandidaten für einen Ausschnitt, beste zuerst: in Deutschland das Land der Mitte, dann Nachbarländer im Grenzpuffer; außerhalb
 * Deutschlands die Auslandsdienste, deren Rechteck die Mitte enthält. Nahe der Staatsgrenze kommen beide Gruppen vor.
 */
export function orthoServicesFor(b: Bounds, services: OrthoService[] = ORTHO_SERVICES): OrthoService[] {
  if (b.length !== 4 || !b.every(Number.isFinite)) return [];
  const c: [number, number] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const { near } = statesNear(c, 1500);
  const out: OrthoService[] = [];
  for (const code of near) for (const s of services) if (s.state === code && !out.includes(s)) out.push(s);
  for (const s of services) {
    if (s.country === 'DE') continue;
    const v = s.coverage;
    if (c[0] >= v[0] && c[0] <= v[2] && c[1] >= v[1] && c[1] <= v[3]) out.push(s);
  }
  return out;
}

/* ---------------- Abruf ---------------- */

const R = 6378137;
const D = Math.PI / 180;
export const merc = (lon: number, lat: number): [number, number] => [R * lon * D, R * Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2))];
export const unmerc = (x: number, y: number): [number, number] => [x / R / D, Math.atan(Math.sinh(y / R)) / D];

const UA = 'Mozilla/5.0 (compatible; plotra/1.0; orthophoto)';
/** höchste Kantenlänge eines Einzelabrufs: viele Dienste begrenzen GetMap auf 2048–5000 px */
const PART = 2048;

export type FetchFn = typeof fetch;

/** Bildgröße für einen Ausschnitt bei gewünschter Bodenauflösung, lange Seite höchstens `maxPx` */
export function imageSize(b: Bounds, groundRes: number, maxPx: number): { width: number; height: number; mercRes: number } {
  const [x0, y0] = merc(b[0], b[1]);
  const [x1, y1] = merc(b[2], b[3]);
  const k = Math.cos(((b[1] + b[3]) / 2) * D);
  // Mercator-Meter je Pixel, damit ein Pixel `groundRes` Bodenmeter misst
  let mercRes = groundRes / k;
  const long = Math.max(x1 - x0, y1 - y0);
  if (long / mercRes > maxPx) mercRes = long / maxPx;
  return { width: Math.max(1, Math.round((x1 - x0) / mercRes)), height: Math.max(1, Math.round((y1 - y0) / mercRes)), mercRes };
}

async function fetchImage(url: string, fetchFn: FetchFn, timeoutMs: number): Promise<Image | null> {
  try {
    const r = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'image/jpeg,image/png,image/*;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok || !/^image\//i.test(r.headers.get('content-type') ?? '')) return null;
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch {
    return null;
  }
}

export function getMapUrl(s: OrthoService, bbox3857: [number, number, number, number], width: number, height: number): string {
  const q = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: s.layers ?? '',
    STYLES: '',
    CRS: 'EPSG:3857',
    BBOX: bbox3857.map((v) => v.toFixed(2)).join(','),
    WIDTH: String(width),
    HEIGHT: String(height),
    FORMAT: s.format ?? 'image/jpeg',
  });
  if ((s.format ?? 'image/jpeg') === 'image/png') q.set('TRANSPARENT', 'TRUE');
  return `${s.url}${s.url.includes('?') ? '&' : '?'}${q}`;
}

export interface OrthoRaster {
  /** RGBA, Zeile für Zeile von Norden */
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  /** Ausschnitt WGS84 */
  bounds: Bounds;
}

/**
 * Luftbild eines Dienstes für den Ausschnitt in der gewünschten Größe (Mercator-Rechteck, Norden oben). Große Bilder werden in
 * Teilen ≤ 2048 px geholt und zusammengesetzt. null, wenn ein Teil fehlt.
 */
export async function fetchOrthoRaster(s: OrthoService, b: Bounds, width: number, height: number, fetchFn: FetchFn = fetch, timeoutMs = 45_000): Promise<OrthoRaster | null> {
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  const [mx0, my0] = merc(b[0], b[1]);
  const [mx1, my1] = merc(b[2], b[3]);
  const rx = (mx1 - mx0) / width;
  const ry = (my1 - my0) / height;
  const jobs: (() => Promise<boolean>)[] = [];
  if (s.kind === 'wms') {
    for (let py = 0; py < height; py += PART) {
      for (let px = 0; px < width; px += PART) {
        const w = Math.min(PART, width - px);
        const h = Math.min(PART, height - py);
        const bb: [number, number, number, number] = [mx0 + px * rx, my1 - (py + h) * ry, mx0 + (px + w) * rx, my1 - py * ry];
        jobs.push(() =>
          fetchImage(getMapUrl(s, bb, w, h), fetchFn, timeoutMs).then((img) => {
            if (!img) return false;
            g.drawImage(img, px, py, w, h);
            return true;
          }),
        );
      }
    }
  } else {
    // XYZ-Kacheln (256 px): Zoom so, dass eine Kachel mindestens so fein ist wie das Zielbild
    const world = 2 * Math.PI * R;
    let z = Math.ceil(Math.log2(world / (256 * Math.min(rx, ry))));
    z = Math.max(1, Math.min(s.maxZoom ?? 19, z));
    const tile = world / 2 ** z;
    const tx0 = Math.floor((mx0 + world / 2) / tile);
    const tx1 = Math.floor((mx1 + world / 2 - 1e-6) / tile);
    const ty0 = Math.floor((world / 2 - my1) / tile);
    const ty1 = Math.floor((world / 2 - my0 - 1e-6) / tile);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 400) return null;
    for (let x = tx0; x <= tx1; x++) {
      for (let y = ty0; y <= ty1; y++) {
        const url = s.url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
        const dx = (x * tile - world / 2 - mx0) / rx;
        const dy = (my1 - (world / 2 - y * tile)) / ry;
        jobs.push(() =>
          fetchImage(url, fetchFn, timeoutMs).then((img) => {
            if (!img) return false;
            g.drawImage(img, dx, dy, tile / rx + 0.5, tile / ry + 0.5);
            return true;
          }),
        );
      }
    }
  }
  // höchstens 4 WMS-Abrufe bzw. 8 Kacheln gleichzeitig (Landesdienste drosseln), ein fehlgeschlagener Teil wird einmal wiederholt
  const ok = await mapLimit(jobs, s.kind === 'xyz' ? 8 : 4, async (job) => (await job()) || (await job()));
  if (!ok.length || ok.some((v) => !v)) return null;
  return { rgba: g.getImageData(0, 0, width, height).data, width, height, bounds: b };
}

/** Anteil leerer Pixel (durchsichtig, reinweiß, reinschwarz) – außerhalb der Abdeckung liefern Dienste solche Flächen */
export function emptyShare(rgba: Uint8ClampedArray | Uint8Array): number {
  let empty = 0;
  let n = 0;
  // jedes 7. Pixel genügt
  for (let i = 0; i < rgba.length; i += 28) {
    n++;
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!, a = rgba[i + 3]!;
    if (a < 16 || (r > 250 && g > 250 && b > 250) || (r < 4 && g < 4 && b < 4)) empty++;
  }
  return n ? empty / n : 1;
}

/** erster Kandidat, der den Ausschnitt überwiegend zeigt */
export async function bestOrthoRaster(b: Bounds, width: number, height: number, fetchFn: FetchFn = fetch, services = orthoServicesFor(b)): Promise<{ raster: OrthoRaster; service: OrthoService } | null> {
  for (const s of services) {
    const raster = await fetchOrthoRaster(s, b, width, height, fetchFn);
    if (raster && emptyShare(raster.rgba) < 0.5) return { raster, service: s };
  }
  return null;
}

/* ---------------- Ablage ---------------- */

const key = (...parts: (string | number)[]) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);

export interface OrthoImage {
  /** /api/files/… */
  url: string;
  width: number;
  height: number;
  bounds: Bounds;
  service: OrthoServiceInfo;
}

/** Luftbild als JPEG für den Boden der Szene, je Dienst und Ausschnitt einmal geholt (files/ortho/<hash>.jpg + .json) */
export async function orthoImage(cfg: AppConfig, b: Bounds, opts: { maxPx?: number; serviceId?: string; fetchFn?: FetchFn } = {}): Promise<OrthoImage | null> {
  if (cfg.offlineLayers) return null;
  const all = orthoServicesFor(b);
  const services = opts.serviceId ? all.filter((s) => s.id === opts.serviceId) : all;
  for (const s of services) {
    const { width, height } = imageSize(b, s.resolutionM, opts.maxPx ?? 4096);
    const rel = `ortho/${key(s.id, b.map((v) => v.toFixed(7)).join(','), width, height)}`;
    const abs = path.join(cfg.filesDir, rel);
    try {
      const meta = JSON.parse(fs.readFileSync(`${abs}.json`, 'utf8')) as OrthoImage | { empty: true };
      if ('empty' in meta) continue;
      if (fs.existsSync(`${abs}.jpg`)) return meta;
    } catch {
      /* noch nicht abgelegt */
    }
    const raster = await fetchOrthoRaster(s, b, width, height, opts.fetchFn ?? fetch);
    if (!raster) continue; // Dienst gestört: nicht merken, beim nächsten Mal neu versuchen
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (emptyShare(raster.rgba) >= 0.5) {
      fs.writeFileSync(`${abs}.json`, JSON.stringify({ empty: true }));
      continue;
    }
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(width, height);
    img.data.set(raster.rgba);
    ctx.putImageData(img, 0, 0);
    fs.writeFileSync(`${abs}.jpg`, await canvas.encode('jpeg', 86));
    const meta: OrthoImage = { url: `/api/files/${rel}.jpg`, width, height, bounds: b, service: serviceInfo(s) };
    fs.writeFileSync(`${abs}.json`, JSON.stringify(meta));
    return meta;
  }
  return null;
}

/** RGB-Raster (≈ 0,5 m) für die Baumerkennung, auf der Platte zwischengespeichert (files/ortho-rgb/<hash>.png) */
export async function orthoRgbForDetection(cfg: AppConfig, b: Bounds, groundRes = 0.5, fetchFn: FetchFn = fetch): Promise<{ raster: OrthoRaster; service: OrthoService } | null> {
  if (cfg.offlineLayers) return null;
  for (const s of orthoServicesFor(b)) {
    const { width, height } = imageSize(b, groundRes, 4096);
    const abs = path.join(cfg.filesDir, 'ortho-rgb', `${key(s.id, b.map((v) => v.toFixed(7)).join(','), width, height)}.png`);
    try {
      if (fs.existsSync(abs)) {
        const img = await loadImage(fs.readFileSync(abs));
        const c = createCanvas(width, height);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, width, height);
        return { raster: { rgba: g.getImageData(0, 0, width, height).data, width, height, bounds: b }, service: s };
      }
    } catch {
      /* neu holen */
    }
    const raster = await fetchOrthoRaster(s, b, width, height, fetchFn);
    if (!raster || emptyShare(raster.rgba) >= 0.5) continue;
    try {
      const c = createCanvas(width, height);
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(width, height);
      img.data.set(raster.rgba);
      ctx.putImageData(img, 0, 0);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, await c.encode('png'));
    } catch {
      /* Ablage ist nur Zwischenspeicher */
    }
    return { raster, service: s };
  }
  return null;
}
