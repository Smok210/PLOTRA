import type { Footprint, Point2 } from '../types';

const R = 6378137; // WGS84 Äquatorradius (m)
const DEG = Math.PI / 180;

/** WGS84 → lokale Meter (x Ost, y Nord) relativ zu ref [lon, lat] (equirektangulär, genau genug für ≤ 2 km). */
export function lonLatToLocal(lon: number, lat: number, ref: [number, number]): Point2 {
  const x = (lon - ref[0]) * DEG * R * Math.cos(ref[1] * DEG);
  const y = (lat - ref[1]) * DEG * R;
  return { x, y };
}

export function localToLonLat(p: Point2, ref: [number, number]): [number, number] {
  const lon = ref[0] + p.x / (R * Math.cos(ref[1] * DEG)) / DEG;
  const lat = ref[1] + p.y / R / DEG;
  return [lon, lat];
}

/** Bounding-Box-Zentrum [lon, lat]. */
export function boundsCenter(b: [number, number, number, number]): [number, number] {
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

/** Quadrat mit Kantenlänge sizeM um Zentrum → [minLon, minLat, maxLon, maxLat]. */
export function squareBounds(center: [number, number], sizeM: number): [number, number, number, number] {
  const h = sizeM / 2;
  const [minLon, minLat] = localToLonLat({ x: -h, y: -h }, center);
  const [maxLon, maxLat] = localToLonLat({ x: h, y: h }, center);
  return [minLon, minLat, maxLon, maxLat];
}

export function boundsSizeMeters(b: [number, number, number, number]): { w: number; h: number } {
  const c = boundsCenter(b);
  const a = lonLatToLocal(b[0], b[1], c);
  const d = lonLatToLocal(b[2], b[3], c);
  return { w: Math.abs(d.x - a.x), h: Math.abs(d.y - a.y) };
}

/** Web-Mercator Meter pro Pixel (512er Kacheln, Mapbox GL). */
export function metersPerPixel(lat: number, zoom: number): number {
  return (Math.cos(lat * DEG) * 2 * Math.PI * R) / (512 * Math.pow(2, zoom));
}

export function polygonArea(poly: Point2[]): number {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

export function polygonPerimeter(poly: Point2[], closed = true): number {
  let l = 0;
  const n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    l += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return l;
}

export function polylineLength(pts: Point2[]): number {
  return polygonPerimeter(pts, false);
}

export function centroid(poly: Point2[]): Point2 {
  if (!poly.length) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

export function pointInPolygon(pt: Point2, poly: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

export function rotatePoint(p: Point2, rad: number): Point2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/**
 * Rotation der Transformation in GRAD (Konvention von @plotra/engine: `rotate(p, deg)`),
 * gegen den Uhrzeigersinn um die z-Achse. In der Praxis meist 0.
 */
export function rotationToRad(r: number | undefined): number {
  return r ? r * DEG : 0;
}

export function transformPoints(pts: Point2[], t: { position: Point2; rotation: number }): Point2[] {
  const rad = rotationToRad(t.rotation);
  return pts.map((p) => {
    const r = rotatePoint(p, rad);
    return { x: r.x + t.position.x, y: r.y + t.position.y };
  });
}

/** Normalen-Offset einer Polylinie (für Gebäude mit Polyline-Footprint). */
export function offsetPolyline(pts: Point2[], d: number): Point2[] {
  const out: Point2[] = [];
  // closed ring (last point = first): the seam is mitred like every other corner
  const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[i - 1] ?? (closed ? pts[pts.length - 2] : undefined);
    const cur = pts[i];
    const next = pts[i + 1] ?? (closed ? pts[1] : undefined);
    const n1 = prev ? normal(prev, cur) : null;
    const n2 = next ? normal(cur, next) : null;
    let nx: number;
    let ny: number;
    if (n1 && n2) {
      nx = n1.x + n2.x;
      ny = n1.y + n2.y;
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      const cos = nx * n1.x + ny * n1.y;
      const miter = 1 / Math.max(0.3, cos);
      out.push({ x: cur.x + nx * d * miter, y: cur.y + ny * d * miter });
    } else {
      const n = (n1 ?? n2)!;
      out.push({ x: cur.x + n.x * d, y: cur.y + n.y * d });
    }
  }
  return out;
}

function normal(a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  // Linksnormale
  return { x: -dy / l, y: dx / l };
}

/**
 * Polyline (Mittellinie bzw. Kante je alignment) + Breite → Polygon.
 * alignment "left": Linie ist linke Kante, Gebäude liegt rechts davon (und umgekehrt).
 */
export function polylineToPolygon(points: Point2[], width: number, alignment: 'left' | 'center' | 'right' = 'center'): Point2[] {
  if (points.length < 2) return [];
  let leftD: number;
  let rightD: number;
  if (alignment === 'center') {
    leftD = width / 2;
    rightD = -width / 2;
  } else if (alignment === 'left') {
    leftD = 0;
    rightD = -width;
  } else {
    leftD = width;
    rightD = 0;
  }
  const l = offsetPolyline(points, leftD);
  const r = offsetPolyline(points, rightD);
  return [...l, ...r.reverse()];
}

/** Footprint → Polygon in lokalen Koordinaten des Objekts (ohne Transformation). */
export function footprintPolygon(fp: Footprint | undefined): Point2[] {
  if (!fp) return [];
  if (fp.type === 'polygon') return fp.polygon ?? [];
  return polylineToPolygon(fp.points ?? [], fp.width ?? 0, fp.alignment ?? 'center');
}

/** Ist das Polygon im Uhrzeigersinn? */
export function isClockwise(poly: Point2[]): boolean {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += (b.x - a.x) * (b.y + a.y);
  }
  return s > 0;
}

/** Parst "lat, lon" bzw. "lon, lat" Eingaben der Adresssuche. */
export function parseCoordinates(q: string): [number, number] | null {
  const m = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = parseFloat(m[1]);
  const b = parseFloat(m[2]);
  // Konvention Google Maps: "lat, lon"
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return [b, a];
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return [a, b];
  return null;
}
