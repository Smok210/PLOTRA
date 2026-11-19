/** Small geo helpers: WGS84 ↔ local metres relative to a reference point (equirectangular, fine at parcel scale). */

export type LonLat = [number, number];
export interface Point2 {
  x: number;
  y: number;
}

// same spherical equirectangular projection as the web client (lonLatToLocal, R = 6 378 137 m), so server-made
// geometry (initial zone from a picked parcel) lines up exactly with what the client draws
const M_PER_DEG = (6378137 * Math.PI) / 180;
const M_PER_DEG_LAT = M_PER_DEG;
const M_PER_DEG_LON_EQ = M_PER_DEG;

export function toLocal([lon, lat]: LonLat, ref: LonLat): Point2 {
  const x = (lon - ref[0]) * M_PER_DEG_LON_EQ * Math.cos((ref[1] * Math.PI) / 180);
  const y = (lat - ref[1]) * M_PER_DEG_LAT;
  return { x: round(x), y: round(y) };
}

/** Umkehrung von toLocal: lokale Meter (x Ost, y Nord) um ref → [lon, lat] (gleiche Projektion wie der Browser) */
export function fromLocal(p: Point2, ref: LonLat): LonLat {
  return [ref[0] + p.x / (M_PER_DEG_LON_EQ * Math.cos((ref[1] * Math.PI) / 180)), ref[1] + p.y / M_PER_DEG_LAT];
}

export function boundsCenter(b: number[]): LonLat {
  return [round((b[0]! + b[2]!) / 2, 7), round((b[1]! + b[3]!) / 2, 7)];
}

export function round(v: number, d = 3): number {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

export function validBounds(b: unknown): b is [number, number, number, number] {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  const [a, c, d, e] = b as number[];
  return a! >= -180 && d! <= 180 && c! >= -90 && e! <= 90 && a! < d! && c! < e!;
}

/** größte erlaubte Kantenlänge des Projektgebiets (die Oberfläche bietet höchstens 800 m an) */
export const MAX_CONTEXT_M = 2000;

/** Kantenlängen eines lon/lat-Rechtecks in Metern (Näherung) */
export function boundsSizeM(b: [number, number, number, number]): { w: number; h: number } {
  const lat = ((b[1] + b[3]) / 2) * (Math.PI / 180);
  return { w: (b[2] - b[0]) * 111_320 * Math.cos(lat), h: (b[3] - b[1]) * 110_574 };
}

/** gültig und nicht größer als MAX_CONTEXT_M je Kante (Schutz vor teuren Kachel-/Datenabrufen) */
export function validContextBounds(b: unknown): b is [number, number, number, number] {
  if (!validBounds(b)) return false;
  const { w, h } = boundsSizeM(b);
  return w <= MAX_CONTEXT_M && h <= MAX_CONTEXT_M;
}

/** Extract the outer ring of the first polygon of a GeoJSON Polygon / MultiPolygon / Feature. */
export function outerRing(geometry: unknown): LonLat[] | null {
  const g = geometry as { type?: string; coordinates?: unknown; geometry?: unknown } | null;
  if (!g || typeof g !== 'object') return null;
  if (g.type === 'Feature') return outerRing(g.geometry);
  if (g.type === 'Polygon') return ((g.coordinates as LonLat[][]) ?? [])[0] ?? null;
  if (g.type === 'MultiPolygon') return ((g.coordinates as LonLat[][][]) ?? [])[0]?.[0] ?? null;
  return null;
}

export function polygonArea(pts: Point2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

export function centroid(pts: Point2[]): Point2 {
  const n = pts.length || 1;
  return { x: round(pts.reduce((s, p) => s + p.x, 0) / n), y: round(pts.reduce((s, p) => s + p.y, 0) / n) };
}
