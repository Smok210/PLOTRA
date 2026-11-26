// Straßenkanten von Grundstück und Baufeld (Nutzer 26.11.2026): je Kante automatisch aus Kataster und Straßenachsen
// (`streetHalfWidthsAuto`) oder von Hand übersteuert (`streetEdges`: null = automatisch, 0 = Nachbargrundstück, > 0 = Straße
// mit dieser halben Breite). Wirksam für die Abstandsflächen ist `streetHalfWidths` = Übersteuerung vor Automatik.

import type { Point2 } from '../types';

/** wirksame halbe Straßenbreite je Kante */
export function mergeStreetEdges(auto: readonly number[] | undefined, manual: readonly (number | null)[] | undefined, n: number): number[] {
  const a = auto?.length === n ? auto : [];
  const m = manual?.length === n ? manual : [];
  return Array.from({ length: n }, (_, i) => {
    const v = m[i];
    return typeof v === 'number' && v >= 0 ? v : (a[i] ?? 0);
  });
}

/** Himmelsrichtung, in die die Kante nach außen zeigt (8 Richtungen), und ihre Länge; Ring in Weltmetern, y = Norden */
export function edgeFacing(ring: readonly Point2[], i: number): { dir: 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW'; length: number } {
  const a = ring[i];
  const b = ring[(i + 1) % ring.length];
  let area = 0;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % ring.length];
    area += p.x * q.y - q.x * p.y;
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // außen: bei Gegenuhrzeigersinn rechts der Laufrichtung
  const nx = area > 0 ? dy : -dy;
  const ny = area > 0 ? -dx : dx;
  const deg = ((Math.atan2(nx, ny) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
  return { dir: dirs[Math.round(deg / 45) % 8], length: Math.hypot(dx, dy) };
}
