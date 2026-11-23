// Straßenansicht (Dok. 76 §21): ein Standpunkt auf Augenhöhe in der Straße vor dem Gebäude, Blick auf das Gebäude. Steht an der
// nächsten Straßenkante der Zonen (Straßenhalbbreite, wie Straße/Hof der Fassade) auf dem gegenüberliegenden Gehweg; ohne
// Straßenkante 25 m vor der längsten Seite des Gebäudes.

import type { Point2 } from '../types';

type Seg = readonly [Point2, Point2] | readonly [Point2, Point2, number];

function closest(p: Point2, a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** Standpunkt und Blickziel; `ring` = Umriss des Gebäudes in Weltkoordinaten */
export function streetViewpoint(ring: readonly Point2[], streets: readonly Seg[]): { at: Point2; look: Point2 } {
  const c = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, y: s.y + p.y / ring.length }), { x: 0, y: 0 });
  let best: { at: Point2; d: number } | null = null;
  for (const sg of streets) {
    const [a, b] = sg, half = sg[2] ?? 6;
    const q = closest(c, a, b);
    const d = Math.hypot(q.x - c.x, q.y - c.y);
    if (d < 1e-6 || d > 150 || (best && d >= best.d)) continue;
    // weg vom Gebäude: auf den gegenüberliegenden Gehweg (2 m vor der Gegenseite)
    const ux = (q.x - c.x) / d, uy = (q.y - c.y) / d;
    const off = Math.max(2, 2 * half - 2);
    best = { at: { x: q.x + ux * off, y: q.y + uy * off }, d };
  }
  if (best) return { at: best.at, look: c };
  // ohne Straße: 25 m vor der längsten Seite, nach außen
  let L = 0, at = { x: c.x, y: c.y - 25 };
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l <= L) return;
    L = l;
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    let nx = -(q.y - p.y) / l, ny = (q.x - p.x) / l;
    if ((m.x - c.x) * nx + (m.y - c.y) * ny < 0) { nx = -nx; ny = -ny; }
    at = { x: m.x + nx * 25, y: m.y + ny * 25 };
  });
  return { at, look: c };
}
