// Kartenebenen aus Vektordiensten (WFS), 22.11.2026: Viele Länder und Kreise bieten Bebauungspläne, Denkmäler und
// Überschwemmungsgebiete nur als WFS an. Der Server holt die Objekte im Projektausschnitt und zeichnet sie selbst zu einem
// PNG in der gewünschten Größe – in PLOTRA-Farben und gestochen scharf. Im Browser läuft das Bild durch denselben Weg wie ein
// WMS-Bild (Textur auf dem Gelände). Unterstützt: GeoJSON und GML 2/3 (Polygone, Linien, Punkte; Löcher per even-odd).
import { createCanvas, loadImage } from '@napi-rs/canvas';

export interface WfsStyle {
  /** Flächenfarbe (#rrggbb); ohne = keine Füllung */
  fill?: string;
  /** Deckkraft der Fläche 0…1 (Standard 0,35) */
  fillOpacity?: number;
  /** Linienfarbe (#rrggbb) */
  line?: string;
  /** Linienbreite in Metern (wird in Pixel umgerechnet, mindestens 1,5 px) */
  lineM?: number;
  /** Schraffur statt Fläche (diagonal, in Flächenfarbe) */
  hatch?: boolean;
}

export interface WfsSpec {
  base: string;
  typeNames: string;
  version: '2.0.0' | '1.1.0' | '1.0.0';
  /** Ausgabeformat; Standard application/json, sonst GML (z. B. 'text/xml; subtype=gml/3.2.1') */
  outputFormat?: string;
  /** CRS der BBOX-Abfrage und der Antwort */
  crs: 'EPSG:4326' | 'EPSG:3857' | 'EPSG:25832' | 'EPSG:25833';
  /** Achsreihenfolge der Antwort bei EPSG:4326 (WFS 1.1/2.0 liefern meist lat,lon) */
  latLon?: boolean;
  style: WfsStyle;
  /** höchstens so viele Objekte (Standard 2000) */
  max?: number;
  /** ArcGIS-FeatureServer/-MapServer-Ebene statt WFS: `base` ist die Ebene (…/FeatureServer/0), abgefragt wird `query` als GeoJSON (crs EPSG:4326) */
  arcgis?: boolean;
  /** ArcGIS: Bedingung der Abfrage (Standard 1=1) */
  where?: string;
  /**
   * Kartendienst (WMS), der nur UTM kennt: `base` ist der WMS, das Bild wird im UTM-Rechteck um den Ausschnitt geholt und
   * auf den Mercator-Ausschnitt umgerechnet (affin – über wenige Kilometer genau genug). `crs` nennt die Zone.
   */
  raster?: { layers: string };
}

/* ---------------- Koordinaten ---------------- */

const R = 6378137;
const mercToLonLat = (x: number, y: number): [number, number] => [(x / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI)];
const lonLatToMerc = (lon: number, lat: number): [number, number] => [(R * lon * Math.PI) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];

// ETRS89 / UTM (GRS80) – genügt für Zone 32 und 33
const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
function lonLatToUtm(lon: number, lat: number, zone: number): [number, number] {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const lam0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const N = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = EP2 * Math.cos(phi) ** 2;
  const Aa = Math.cos(phi) * (lam - lam0);
  const M = A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) - ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = K0 * N * (Aa + ((1 - T + C) * Aa ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5) / 120) + 500000;
  const y = K0 * (M + N * Math.tan(phi) * (Aa ** 2 / 2 + ((5 - T + 9 * C + 4 * C * C) * Aa ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6) / 720));
  return [x, y];
}
function utmToLonLat(x: number, y: number, zone: number): [number, number] {
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const M = y / K0;
  const mu = M / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const phi1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(phi1) ** 2);
  const T1 = Math.tan(phi1) ** 2;
  const C1 = EP2 * Math.cos(phi1) ** 2;
  const R1 = (A * (1 - E2)) / (1 - E2 * Math.sin(phi1) ** 2) ** 1.5;
  const D = (x - 500000) / (N1 * K0);
  const lat = phi1 - ((N1 * Math.tan(phi1)) / R1) * (D * D / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const lon = (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) / Math.cos(phi1);
  return [((((zone - 1) * 6 - 180 + 3) * Math.PI) / 180 + lon) * (180 / Math.PI), (lat * 180) / Math.PI];
}

/** Antwort-Koordinate (Paar in Achsreihenfolge des Dienstes) → Mercator */
function toMerc(spec: WfsSpec, a: number, b: number): [number, number] {
  switch (spec.crs) {
    case 'EPSG:3857':
      return [a, b];
    case 'EPSG:4326':
      return spec.latLon ? lonLatToMerc(b, a) : lonLatToMerc(a, b);
    case 'EPSG:25832':
      return lonLatToMerc(...utmToLonLat(a, b, 32));
    case 'EPSG:25833':
      return lonLatToMerc(...utmToLonLat(a, b, 33));
  }
}

/** BBOX-Parameter im CRS des Dienstes (mit etwas Rand, damit Linien am Rand nicht abreißen) */
export function wfsBbox(spec: WfsSpec, bbox3857: number[]): string {
  const [x0, y0, x1, y1] = bbox3857 as [number, number, number, number];
  const m = 0.02 * Math.max(x1 - x0, y1 - y0);
  const corners: [number, number][] = [[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]].map(([x, y]) => mercToLonLat(x!, y!));
  let pts: [number, number][];
  if (spec.crs === 'EPSG:3857') return `${x0 - m},${y0 - m},${x1 + m},${y1 + m},EPSG:3857`;
  if (spec.crs === 'EPSG:4326') pts = corners;
  else pts = corners.map(([lon, lat]) => lonLatToUtm(lon, lat, spec.crs === 'EPSG:25832' ? 32 : 33));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (spec.crs === 'EPSG:4326') {
    // WFS 1.0: lon,lat; 1.1/2.0 mit urn/EPSG:4326: lat,lon
    return spec.version === '1.0.0' ? `${minX},${minY},${maxX},${maxY}` : `${minY},${minX},${maxY},${maxX},urn:ogc:def:crs:EPSG::4326`;
  }
  return `${minX},${minY},${maxX},${maxY},${spec.crs.replace('EPSG:', 'urn:ogc:def:crs:EPSG::')}`;
}

export function wfsUrl(spec: WfsSpec, bbox3857: number[]): string {
  if (spec.arcgis) {
    const [x0, y0, x1, y1] = bbox3857 as [number, number, number, number];
    const m = 0.02 * Math.max(x1 - x0, y1 - y0);
    const q = new URLSearchParams({ where: spec.where ?? '1=1', geometry: `${x0 - m},${y0 - m},${x1 + m},${y1 + m}`, geometryType: 'esriGeometryEnvelope', inSR: '3857', spatialRel: 'esriSpatialRelIntersects', outFields: '', returnGeometry: 'true', outSR: '4326', resultRecordCount: String(spec.max ?? 2000), f: 'geojson' });
    return `${spec.base}/query?${q.toString()}`;
  }
  const p = new URLSearchParams({ service: 'WFS', request: 'GetFeature', version: spec.version });
  p.set(spec.version === '2.0.0' ? 'typeNames' : 'typeName', spec.typeNames);
  p.set(spec.version === '2.0.0' ? 'count' : 'maxFeatures', String(spec.max ?? 2000));
  p.set('bbox', wfsBbox(spec, bbox3857));
  if (spec.crs !== 'EPSG:4326' || spec.version !== '1.0.0') p.set('srsName', spec.crs === 'EPSG:4326' ? 'urn:ogc:def:crs:EPSG::4326' : spec.crs);
  if (spec.outputFormat !== '') p.set('outputFormat', spec.outputFormat ?? 'application/json');
  return `${spec.base}${spec.base.includes('?') ? '&' : '?'}${p.toString()}`;
}

/* ---------------- Antwort lesen ---------------- */

/** ein Objekt: Liste von Ringen bzw. Linien (Mercator) und Punkte; Flächen werden even-odd gefüllt */
export interface Shape {
  polys: [number, number][][][];
  lines: [number, number][][];
  points: [number, number][];
}

function fromGeoJson(spec: WfsSpec, json: { features?: { geometry?: { type: string; coordinates: unknown } | null }[] }): Shape[] {
  const out: Shape[] = [];
  const ring = (r: number[][]) => r.map((c) => toMerc(spec, c[0]!, c[1]!));
  const add = (g: { type: string; coordinates: unknown; geometries?: unknown[] }, s: Shape) => {
    const c = g.coordinates as never;
    if (g.type === 'Polygon') s.polys.push((c as number[][][]).map(ring));
    else if (g.type === 'MultiPolygon') for (const p of c as number[][][][]) s.polys.push(p.map(ring));
    else if (g.type === 'LineString') s.lines.push(ring(c));
    else if (g.type === 'MultiLineString') for (const l of c as number[][][]) s.lines.push(ring(l));
    else if (g.type === 'Point') s.points.push(toMerc(spec, (c as number[])[0]!, (c as number[])[1]!));
    else if (g.type === 'MultiPoint') for (const p of c as number[][]) s.points.push(toMerc(spec, p[0]!, p[1]!));
    else if (g.type === 'GeometryCollection') for (const sub of g.geometries ?? []) add(sub as never, s);
  };
  for (const f of json.features ?? []) {
    if (!f.geometry) continue;
    const s: Shape = { polys: [], lines: [], points: [] };
    add(f.geometry as never, s);
    out.push(s);
  }
  return out;
}

/** GML 2/3: je featureMember die Ringe (posList/coordinates) einsammeln; Polygone an exterior/interior bzw. outer/innerBoundaryIs */
function fromGml(spec: WfsSpec, xml: string): Shape[] {
  const out: Shape[] = [];
  const members = xml.split(/<(?:[\w-]+:)?(?:featureMember|member|featureMembers)[\s>]/).slice(1);
  const nums = (t: string, dim: number): [number, number][] => {
    const v = t.trim().split(/[\s,]+/).map(Number);
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < v.length; i += dim) pts.push(toMerc(spec, v[i]!, v[i + 1]!));
    return pts;
  };
  const coordsOf = (frag: string): [number, number][][] => {
    const res: [number, number][][] = [];
    for (const m of frag.matchAll(/<(?:\w+:)?posList([^>]*)>([^<]+)</g)) res.push(nums(m[2]!, Number(/srsDimension="(\d)"/.exec(m[1]!)?.[1] ?? 2)));
    for (const m of frag.matchAll(/<(?:\w+:)?coordinates[^>]*>([^<]+)</g)) {
      const pts = m[1]!.trim().split(/\s+/).map((p) => p.split(',').map(Number));
      res.push(pts.map((p) => toMerc(spec, p[0]!, p[1]!)));
    }
    return res;
  };
  for (const mem of members) {
    const s: Shape = { polys: [], lines: [], points: [] };
    for (const poly of mem.matchAll(/<(?:\w+:)?(Polygon|PolygonPatch)[\s>][\s\S]*?<\/(?:\w+:)?\1>/g)) s.polys.push(coordsOf(poly[0]));
    if (!s.polys.length) {
      for (const ls of mem.matchAll(/<(?:\w+:)?(LineString|LineStringSegment)[\s>][\s\S]*?<\/(?:\w+:)?\1>/g)) s.lines.push(...coordsOf(ls[0]));
      for (const pt of mem.matchAll(/<(?:\w+:)?Point[\s>][\s\S]*?<\/(?:\w+:)?Point>/g)) {
        const m = /<(?:\w+:)?(?:pos|coordinates)[^>]*>([^<]+)</.exec(pt[0]);
        if (m) {
          const v = m[1]!.trim().split(/[\s,]+/).map(Number);
          s.points.push(toMerc(spec, v[0]!, v[1]!));
        }
      }
    }
    if (s.polys.length || s.lines.length || s.points.length) out.push(s);
  }
  return out;
}

export function parseWfs(spec: WfsSpec, body: string): Shape[] {
  const t = body.trimStart();
  if (t.startsWith('{')) return fromGeoJson(spec, JSON.parse(t));
  if (t.startsWith('<')) {
    if (/ExceptionReport|ServiceException/.test(t.slice(0, 600))) throw new Error('WFS exception');
    return fromGml(spec, t);
  }
  throw new Error('unknown WFS response');
}

/* ---------------- zeichnen ---------------- */

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Objekte als PNG (bbox in Mercator); ohne Objekte ein durchsichtiges Bild (Vorschau erkennt daran „keine Daten“) */
export function renderShapes(shapes: Shape[], style: WfsStyle, bbox3857: number[], width: number, height: number): Buffer {
  const [x0, y0, x1, y1] = bbox3857 as [number, number, number, number];
  const sx = width / (x1 - x0);
  const sy = height / (y1 - y0);
  const px = ([x, y]: [number, number]): [number, number] => [(x - x0) * sx, (y1 - y) * sy];
  // Mercator-Meter → Bodenmeter am Breitengrad der Mitte
  const k = Math.cos((mercToLonLat(0, (y0 + y1) / 2)[1] * Math.PI) / 180);
  const pxPerM = sx / k;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  let pattern: ReturnType<typeof ctx.createPattern> | null = null;
  if (style.hatch && style.fill) {
    const t = createCanvas(24, 24);
    const c = t.getContext('2d');
    c.strokeStyle = rgba(style.fill, 0.9);
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, 24);
    c.lineTo(24, 0);
    c.moveTo(-12, 12);
    c.lineTo(12, -12);
    c.moveTo(12, 36);
    c.lineTo(36, 12);
    c.stroke();
    pattern = ctx.createPattern(t as never, 'repeat');
  }
  const lineW = Math.max(1.5, (style.lineM ?? 0.6) * pxPerM);
  let drawn = 0;
  for (const s of shapes) {
    for (const poly of s.polys) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach((p, i) => {
          const [a, b] = px(p);
          if (i === 0) ctx.moveTo(a, b);
          else ctx.lineTo(a, b);
        });
        ctx.closePath();
      }
      if (style.fill) {
        ctx.fillStyle = pattern ?? rgba(style.fill, style.fillOpacity ?? 0.35);
        ctx.fill('evenodd');
      }
      if (style.line) {
        ctx.strokeStyle = rgba(style.line, 1);
        ctx.lineWidth = lineW;
        ctx.stroke();
      }
      drawn++;
    }
    for (const line of s.lines) {
      ctx.beginPath();
      line.forEach((p, i) => {
        const [a, b] = px(p);
        if (i === 0) ctx.moveTo(a, b);
        else ctx.lineTo(a, b);
      });
      ctx.strokeStyle = rgba(style.line ?? style.fill ?? '#000000', 1);
      ctx.lineWidth = lineW;
      ctx.stroke();
      drawn++;
    }
    for (const p of s.points) {
      const [a, b] = px(p);
      const r = Math.max(4, 2.5 * pxPerM);
      ctx.beginPath();
      ctx.arc(a, b, r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(style.fill ?? style.line ?? '#000000', 0.9);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, r * 0.3);
      ctx.stroke();
      drawn++;
    }
  }
  void drawn;
  return canvas.toBuffer('image/png');
}

/** UTM-Rechteck um den Mercator-Ausschnitt und die Abbildung Quellbild → Zielbild (setTransform a, b, c, d, e, f) */
export function utmWarp(zone: 32 | 33, bbox3857: number[], width: number, height: number): { utm: [number, number, number, number]; sw: number; sh: number; m: [number, number, number, number, number, number] } {
  const [x0, y0, x1, y1] = bbox3857 as [number, number, number, number];
  const toUtm = (x: number, y: number) => lonLatToUtm(...mercToLonLat(x, y), zone);
  const c = [toUtm(x0, y1), toUtm(x1, y1), toUtm(x0, y0), toUtm(x1, y0)];
  const ux0 = Math.min(...c.map((p) => p[0])), ux1 = Math.max(...c.map((p) => p[0]));
  const uy0 = Math.min(...c.map((p) => p[1])), uy1 = Math.max(...c.map((p) => p[1]));
  const sw = Math.min(4096, Math.max(16, Math.round(width)));
  const sh = Math.min(4096, Math.max(16, Math.round((sw * (uy1 - uy0)) / (ux1 - ux0))));
  const px = (p: [number, number]): [number, number] => [((p[0] - ux0) / (ux1 - ux0)) * sw, ((uy1 - p[1]) / (uy1 - uy0)) * sh];
  const s0 = px(c[0]!), s1 = px(c[1]!), s2 = px(c[2]!);
  // Quelle = s0 + u·dx + v·dy; gesucht ist die Umkehrung
  const u = [(s1[0] - s0[0]) / width, (s1[1] - s0[1]) / width], v = [(s2[0] - s0[0]) / height, (s2[1] - s0[1]) / height];
  const det = u[0]! * v[1]! - v[0]! * u[1]!;
  const a = v[1]! / det, cc = -v[0]! / det, b = -u[1]! / det, d = u[0]! / det;
  return { utm: [ux0, uy0, ux1, uy1], sw, sh, m: [a, b, cc, d, -(a * s0[0] + cc * s0[1]), -(b * s0[0] + d * s0[1])] };
}

async function fetchUtmRaster(spec: WfsSpec, bbox3857: number[], width: number, height: number, ua: string, timeoutMs: number): Promise<Buffer | null> {
  const w = utmWarp(spec.crs === 'EPSG:25833' ? 33 : 32, bbox3857, width, height);
  const q = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetMap', LAYERS: spec.raster!.layers, STYLES: '', SRS: spec.crs, BBOX: w.utm.map((n) => n.toFixed(2)).join(','), WIDTH: String(w.sw), HEIGHT: String(w.sh), FORMAT: 'image/png', TRANSPARENT: 'TRUE' });
  const r = await fetch(`${spec.base}${spec.base.includes('?') ? '&' : '?'}${q.toString()}`, { headers: { 'User-Agent': ua, Accept: 'image/png' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok || !/image\/png/i.test(r.headers.get('content-type') ?? '')) return null;
  const img = await loadImage(Buffer.from(await r.arrayBuffer()));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(...w.m);
  ctx.drawImage(img, 0, 0, w.sw, w.sh);
  return canvas.toBuffer('image/png');
}

/** WFS abrufen und zeichnen; null bei Fehler oder ohne Objekte */
export async function fetchWfsImage(spec: WfsSpec, bbox3857: number[], width: number, height: number, ua: string, timeoutMs = 30_000): Promise<Buffer | null> {
  try {
    if (spec.raster) return await fetchUtmRaster(spec, bbox3857, width, height, ua, timeoutMs);
    const r = await fetch(wfsUrl(spec, bbox3857), { headers: { 'User-Agent': ua, Accept: 'application/json, application/geo+json, text/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const shapes = parseWfs(spec, await r.text());
    return renderShapes(shapes, spec.style, bbox3857, width, height);
  } catch {
    return null;
  }
}
