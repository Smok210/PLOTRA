// Kleine Geometrie für die Standortanalyse: Entfernungen in Metern auf der Kugel, lokale Ebene um das Grundstück (für Flächen und
// Abstände zu Polygonrändern), Punkt-in-Polygon.
import type { LonLat } from './types.js';

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Luftlinie (m), Haversine */
export function haversine(a: LonLat, b: LonLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface XY {
  x: number;
  y: number;
}

/** lokale Ebene (m) um einen Bezugspunkt – für Entfernungen bis wenige km genau genug */
export function localFrame(ref: LonLat) {
  const kx = (Math.PI / 180) * R * Math.cos(rad(ref[1]));
  const ky = (Math.PI / 180) * R;
  return {
    to: ([lon, lat]: LonLat): XY => ({ x: (lon - ref[0]) * kx, y: (lat - ref[1]) * ky }),
    from: (p: XY): LonLat => [ref[0] + p.x / kx, ref[1] + p.y / ky],
  };
}

export function polygonArea(ring: XY[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]!.x + ring[i]!.x) * (ring[j]!.y - ring[i]!.y);
  return Math.abs(a / 2);
}

export function pointInRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** nächster Punkt auf einer Strecke */
function closestOnSegment(p: XY, a: XY, b: XY): XY {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** nächster Punkt auf einer Linie (Polylinie) und Abstand */
export function closestOnLine(p: XY, line: XY[]): { point: XY; distance: number } {
  let best = { point: line[0] ?? p, distance: Infinity };
  for (let i = 1; i < line.length; i++) {
    const c = closestOnSegment(p, line[i - 1]!, line[i]!);
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < best.distance) best = { point: c, distance: d };
  }
  if (line.length === 1) best = { point: line[0]!, distance: Math.hypot(line[0]!.x - p.x, line[0]!.y - p.y) };
  return best;
}
