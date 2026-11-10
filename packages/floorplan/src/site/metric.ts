/**
 * Polygone in lokalen Metern (RFC 026). Boolesche Operationen über geom (Clipper2, ganzzahlige mm).
 */
import type { Polygon, XY } from '@/model';
import { clipDifference, clipIntersection, clipUnion, offsetPolygon } from '@/geom';

export function ringArea(r: readonly XY[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XY, b = r[(i + 1) % r.length] as XY;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
export const absArea = (r: readonly XY[]): number => Math.abs(ringArea(r));

export function ccw(r: readonly XY[]): XY[] {
  return ringArea(r) < 0 ? [...r].reverse() : [...r];
}

export function centroid(r: readonly XY[]): XY {
  const a = ringArea(r);
  if (Math.abs(a) < 1e-9) {
    const n = r.length || 1;
    return { x: r.reduce((s, p) => s + p.x, 0) / n, y: r.reduce((s, p) => s + p.y, 0) / n };
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i] as XY, q = r[(i + 1) % r.length] as XY;
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export function bbox(rs: readonly (readonly XY[])[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rs) for (const p of r) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function pointInRing(p: XY, r: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i] as XY, b = r[j] as XY;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const toMm = (r: readonly XY[]): Polygon => {
  const outer = r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) }));
  return { outer: ringAreaMm(outer) < 0 ? outer.reverse() : outer };
};
function ringAreaMm(r: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}
const fromMm = (ps: Polygon[]): XY[][] => ps.map((p) => p.outer.map((v) => ({ x: v.x / 1000, y: v.y / 1000 })));

/** Vereinigung (nur Außenringe; Löcher entfallen – für Grundstücke und Abstandsflächen ausreichend). */
export function union(rs: readonly (readonly XY[])[]): XY[][] {
  if (!rs.length) return [];
  return fromMm(clipUnion(rs.map(toMm)));
}
export function intersect(a: readonly XY[], b: readonly XY[]): XY[][] {
  return fromMm(clipIntersection(toMm(a), toMm(b)));
}
export function subtract(a: readonly XY[], bs: readonly (readonly XY[])[]): XY[][] {
  let cur: XY[][] = [[...a]];
  for (const b of bs) cur = cur.flatMap((c) => fromMm(clipDifference(toMm(c), toMm(b))));
  return cur;
}
export function offset(r: readonly XY[], dM: number): XY[][] {
  return fromMm(offsetPolygon(toMm(r), Math.round(dM * 1000)));
}
export const sumArea = (rs: readonly (readonly XY[])[]): number => rs.reduce((s, r) => s + absArea(r), 0);

/** Rechteck aus Mittelpunkt, Achswinkel (Grad, gegen Uhrzeigersinn ab x), Länge (entlang Achse) und Tiefe. */
export function orientedRect(c: XY, axisDeg: number, length: number, depth: number): XY[] {
  const a = (axisDeg * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a), vx = -uy, vy = ux;
  const hl = length / 2, hd = depth / 2;
  return [
    { x: c.x - ux * hl - vx * hd, y: c.y - uy * hl - vy * hd },
    { x: c.x + ux * hl - vx * hd, y: c.y + uy * hl - vy * hd },
    { x: c.x + ux * hl + vx * hd, y: c.y + uy * hl + vy * hd },
    { x: c.x - ux * hl + vx * hd, y: c.y - uy * hl + vy * hd },
  ];
}

/** Längste Kante eines Rings: Index und Winkel (Grad). */
export function longestEdge(r: readonly XY[]): { i: number; deg: number; len: number } {
  let best = { i: 0, deg: 0, len: -1 };
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XY, b = r[(i + 1) % r.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > best.len) best = { i, deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, len };
  }
  return best;
}

export function rotate(p: XY, deg: number, about: XY = { x: 0, y: 0 }): XY {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = p.x - about.x, dy = p.y - about.y;
  return { x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c };
}
