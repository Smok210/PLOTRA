// Tiefgarage mit dem letzten Gebäude darüber löschen (Nutzer 14.12.2026): wird ein Gebäude gelöscht und steht danach kein
// Gebäude mehr auf seiner Tiefgarage, ist die Garage verwaist und geht mit – ein Undo-Schritt. Garagen, über denen noch ein
// anderes Gebäude steht, und Garagen, die das gelöschte Gebäude gar nicht berührt, bleiben.
import type { PlotraObject, Point2 } from '../types';
import { footprintPolygon, pointInPolygon, transformPoints } from '../util/geo';

const isGarage = (o: PlotraObject): boolean => o.type === 'parking' && (o.properties as { type?: string } | undefined)?.type === 'underground-parking';

function worldRing(o: PlotraObject): Point2[] {
  if (!('footprint' in o) || !o.footprint || !o.transformation) return [];
  const ring = footprintPolygon(o.footprint);
  return ring.length >= 3 ? transformPoints(ring, o.transformation) : [];
}

function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o = (p: Point2, q: Point2, r: Point2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Überlappen sich die Umrisse (Ecke innen oder Kanten kreuzen sich)? */
export function ringsOverlap(a: Point2[], b: Point2[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  if (a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a))) return true;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) if (segmentsCross(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) return true;
  return false;
}

/** ids der Tiefgaragen, die durch das Löschen von `removed` ohne Gebäude darüber bleiben (gesperrte Garagen bleiben) */
export function orphanedGarages(objects: readonly PlotraObject[], removed: ReadonlySet<string>): string[] {
  const gone = objects.filter((o) => removed.has(o.id) && o.type === 'building').map(worldRing).filter((r) => r.length);
  if (!gone.length) return [];
  const staying = objects.filter((o) => !removed.has(o.id) && o.type === 'building').map(worldRing).filter((r) => r.length);
  return objects
    .filter((g) => isGarage(g) && !removed.has(g.id) && !g.properties?.isLocked)
    .filter((g) => {
      const ring = worldRing(g);
      return gone.some((b) => ringsOverlap(ring, b)) && !staying.some((b) => ringsOverlap(ring, b));
    })
    .map((g) => g.id);
}
