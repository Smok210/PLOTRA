/**
 * Grenze zeichnen und importieren (RFC 026 §7, Nutzer 06.11.2026 „Grenze zeichnen ist gut“): Ein gezeichneter oder
 * importierter Umriss ersetzt die Flurstücke als Baugrundstück. Umgebung (LoD2, Nachbarflurstücke) bleibt, Bestand
 * auf dem neuen Grundstück wird neu bestimmt, Straßenkanten werden aus den Verkehrsflurstücken neu erkannt.
 * Ohne Geodaten (z. B. Bayern ohne Kataster) entsteht ein leeres Grundstück an einem Ort (Sonne, Nordrichtung).
 */
import type { Parcel, SiteModel, StateId, ValueSource, XY } from '@/model';
import { crsForLon, lonLatToUtm, project, unproject, utmZoneOf } from './crs';
import { absArea, ccw, intersect, pointInRing, sumArea } from './metric';

const STREET_USE = /straßenverkehr|strassenverkehr|weg|platz|verkehrsbegleit/i;

/** Straßenkanten: Kantenmitte 1 m nach außen liegt in einem Verkehrsflurstück. */
export function detectStreetEdges(boundary: readonly XY[], around: readonly Parcel[], probeM = 1): number[] {
  const streets = around.filter((p) => STREET_USE.test(p.use ?? ''));
  const out: number[] = [];
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i] as XY, q = boundary[(i + 1) % boundary.length] as XY;
    const len = Math.hypot(q.x - a.x, q.y - a.y);
    if (len < 1) continue;
    const m = { x: (a.x + q.x) / 2 + ((q.y - a.y) / len) * probeM, y: (a.y + q.y) / 2 - ((q.x - a.x) / len) * probeM };
    if (streets.some((s) => pointInRing(m, s.ring))) out.push(i);
  }
  return out;
}

/** Ring bereinigen: doppelte und kollineare Punkte entfernen, gegen den Uhrzeigersinn. */
export function cleanRing(r: readonly XY[]): XY[] {
  const pts: XY[] = [];
  for (const p of r) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.05) pts.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
  }
  if (pts.length > 2 && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) <= 0.05) pts.pop();
  const out = pts.filter((p, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length]!, c = pts[(i + 1) % pts.length]!;
    return Math.abs((p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x)) > 1e-4;
  });
  return ccw(out);
}

/** Baugrundstück durch einen gezeichneten/importierten Umriss ersetzen. */
export function withBoundary(site: SiteModel, ring: readonly XY[], source: ValueSource): SiteModel {
  const boundary = cleanRing(ring);
  if (boundary.length < 3 || absArea(boundary) < 20) throw new Error('Grenze: mindestens drei Punkte und 20 m² nötig');
  const parcel: Parcel = { id: 'Gezeichnet', number: 'gezeichnet', ring: boundary, areaM2: Math.round(absArea(boundary)), source };
  // ursprüngliche Flurstücke werden zu Nachbarn (Anzeige, Straßenerkennung)
  const around = [...(site.parcelsAround ?? []), ...site.parcels.filter((p) => p.id !== 'Gezeichnet')];
  const buildings = site.buildings.map((b) => {
    const a = absArea(b.footprint);
    const onSite = a > 0 && sumArea(intersect(b.footprint, boundary)) / a > 0.5;
    return { ...b, onSite, demolish: onSite ? (b.onSite ? b.demolish : true) : false };
  });
  // Straßenkanten: aus Verkehrsflurstücken, dazu Kanten, die auf einer bisherigen Straßenkante liegen
  const prev = (site.streetEdges ?? []).map((i) => [site.boundary[i]!, site.boundary[(i + 1) % site.boundary.length]!] as const);
  const street = new Set(detectStreetEdges(boundary, around));
  boundary.forEach((a, i) => {
    const b = boundary[(i + 1) % boundary.length]!;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    for (const [p, q] of prev) {
      const l2 = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const cos = Math.abs(((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y)) / (len * l2));
      if (cos > 0.985 && distPS(m, p, q) < 1.5) street.add(i);
    }
  });
  return { ...site, parcels: [parcel], parcelsAround: around, boundary, streetEdges: [...street].sort((x, y) => x - y), buildings };
}

/** Leeres Grundstück ohne Geodaten: Rechteck 40 × 30 m am Ort (lon/lat), Land für das Baurecht. */
export function blankSite(state: StateId, lon: number, lat: number, name = 'Eigenes Grundstück', municipality?: string): SiteModel {
  const crs = crsForLon(lon);
  const o = project(lon, lat, crs);
  const origin = { x: Math.round(o.x), y: Math.round(o.y) };
  const ll = unproject(origin.x, origin.y, crs);
  const conv = lonLatToUtm(ll.lon, ll.lat, utmZoneOf(crs)).convergenceDeg;
  const boundary: XY[] = [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }];
  const src: ValueSource = { origin: 'annahme', label_de: 'Platzhalter – Grenze zeichnen oder importieren' };
  return {
    id: `blank:${lon.toFixed(5)},${lat.toFixed(5)}`, name, crs, origin, lonLat: ll, convergenceDeg: conv, state, municipality,
    parcels: [{ id: 'Gezeichnet', number: 'gezeichnet', ring: boundary, areaM2: 1200, source: src }],
    parcelsAround: [], boundary, streetEdges: [0], buildings: [], groundImages: [], sources: [],
  };
}

/**
 * Umriss aus GeoJSON (Polygon/MultiPolygon/Feature/FeatureCollection; WGS84 lon/lat oder UTM-Meter) bzw. aus einer
 * einfachen Koordinatenliste „x y“ je Zeile (UTM) in lokale Meter des Grundstücks.
 */
export function parseBoundary(text: string, site: Pick<SiteModel, 'crs' | 'origin'>): XY[] {
  const t = text.trim();
  let coords: number[][];
  if (/^0\s*\r?\n\s*SECTION/m.test(t) || /\nENTITIES\r?\n/.test(t)) {
    coords = dxfLargestClosed(t);
  } else if (t.startsWith('{')) {
    const j = JSON.parse(t) as Record<string, unknown>;
    const geoms: Record<string, unknown>[] = [];
    const visit = (g: Record<string, unknown> | null | undefined) => {
      if (!g) return;
      if (g.type === 'FeatureCollection') for (const f of (g.features as Record<string, unknown>[]) ?? []) visit(f);
      else if (g.type === 'Feature') visit(g.geometry as Record<string, unknown>);
      else geoms.push(g);
    };
    visit(j);
    const rings = geoms.flatMap((g) => (g.type === 'Polygon' ? [(g.coordinates as number[][][])[0]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]).map((p) => p[0]) : []))
      .filter((r): r is number[][] => !!r && r.length >= 3);
    rings.sort((a, b) => ringAbs(b) - ringAbs(a));
    coords = rings[0] ?? [];
  } else {
    coords = t.split(/\r?\n/).map((l) => l.trim().split(/[\s,;]+/).map(Number)).filter((c) => c.length >= 2 && c.every((v) => Number.isFinite(v)));
  }
  if (coords.length < 3) throw new Error('Kein Umriss gefunden (GeoJSON-Polygon oder Koordinatenliste erwartet)');
  // WGS84 nur, wenn die Punkte in der Nähe des Grundstücks liegen (sonst lokale Meter)
  const here = unproject(site.origin.x, site.origin.y, site.crs);
  const wgs = coords.every(([x, y]) => Math.abs(x! - here.lon) < 1 && Math.abs(y! - here.lat) < 1);
  // UTM (≥ 100 km Rechtswert) oder lokale Meter (kleine Werte, z. B. DXF aus dem Lageplan)
  const utm = !wgs && coords.every(([x]) => Math.abs(x!) > 100000);
  const pts = coords.map(([x, y]) => {
    const p = wgs ? project(x!, y!, site.crs) : utm ? { x: x!, y: y! } : { x: x! + site.origin.x, y: y! + site.origin.y };
    return { x: p.x - site.origin.x, y: p.y - site.origin.y };
  });
  return cleanRing(pts);
}

/** DXF (R12–R2018, ASCII): größte geschlossene LWPOLYLINE/POLYLINE (Grundstücksgrenze). */
function dxfLargestClosed(t: string): number[][] {
  const lines = t.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i]!.trim()), lines[i + 1]!.trim()]);
  const rings: number[][][] = [];
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i]!;
    if (c !== 0) continue;
    if (v === 'LWPOLYLINE') {
      const pts: number[][] = [];
      let closed = false, x: number | null = null;
      for (let j = i + 1; j < pairs.length && pairs[j]![0] !== 0; j++) {
        const [cc, vv] = pairs[j]!;
        if (cc === 70) closed = (Number(vv) & 1) === 1;
        if (cc === 10) x = Number(vv);
        if (cc === 20 && x != null) { pts.push([x, Number(vv)]); x = null; }
      }
      if (pts.length >= 3 && (closed || dist(pts[0]!, pts[pts.length - 1]!) < 0.01)) rings.push(pts);
    } else if (v === 'POLYLINE') {
      let closed = false;
      const pts: number[][] = [];
      let j = i + 1;
      for (; j < pairs.length && pairs[j]![0] !== 0; j++) if (pairs[j]![0] === 70) closed = (Number(pairs[j]![1]) & 1) === 1;
      while (j < pairs.length && pairs[j]![1] === 'VERTEX') {
        let x: number | null = null, y: number | null = null;
        for (j++; j < pairs.length && pairs[j]![0] !== 0; j++) {
          if (pairs[j]![0] === 10) x = Number(pairs[j]![1]);
          if (pairs[j]![0] === 20) y = Number(pairs[j]![1]);
        }
        if (x != null && y != null) pts.push([x, y]);
      }
      if (pts.length >= 3 && (closed || dist(pts[0]!, pts[pts.length - 1]!) < 0.01)) rings.push(pts);
    }
  }
  rings.sort((a, b) => ringAbs(b) - ringAbs(a));
  return rings[0] ?? [];
}
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

function ringAbs(r: number[][]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    s += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return Math.abs(s / 2);
}

function distPS(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
