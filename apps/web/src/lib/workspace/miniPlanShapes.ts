// Gebäudeflächen für den Mini-Grundriss (Szenariokarten, Vergleich): aneinanderstoßende Baukörper und Hausabschnitte
// werden zu EINER Form verschnitten – keine Trennlinie zwischen ihnen (Nutzer 13.11.2026 „Baukörper in Thumbnails
// miteinander verschnitten statt Trennlinie"). Weltkoordinaten.
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import type { PlotraObject, Point2 } from '../types';
import { footprintDepths, footprintPolygon, offsetPolyline, transformPoints } from '../util/geo';

const ring = (pts: Point2[]): [number, number][] => pts.map((p) => [p.x, p.y]);
const area2 = (r: [number, number][]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0);

/** Grundfläche eines Gebäudes als Polygon mit Löchern (geschlossener Ring „O" → Außenkante mit Hof als Loch) */
export function buildingPolygon(o: PlotraObject): Polygon | null {
  if (o.type !== 'building' || !('footprint' in o) || !o.footprint) return null;
  const fp = o.footprint;
  if (fp.type === 'polyline') {
    const pts = fp.points ?? [];
    const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.05;
    if (closed) {
      const al = fp.alignment ?? 'center';
      // Tiefe je Schenkel: Versatz je Seite mit ihrer eigenen Tiefe
      const ds = footprintDepths(fp);
      const per = (f: (w: number) => number): number | number[] => (typeof ds === 'number' ? f(ds) : ds.map(f));
      const lD = (w: number): number => (al === 'center' ? w / 2 : al === 'left' ? 0 : w);
      const a = ring(transformPoints(offsetPolyline(pts, per(lD)).slice(0, -1), o.transformation));
      const c = ring(transformPoints(offsetPolyline(pts, per((w) => lD(w) - w)).slice(0, -1), o.transformation));
      if (a.length < 3 || c.length < 3) return null;
      return Math.abs(area2(a)) >= Math.abs(area2(c)) ? [a, c] : [c, a];
    }
  }
  const r = ring(transformPoints(footprintPolygon(fp), o.transformation));
  return r.length >= 3 ? [r] : null;
}

/** alle Gebäude vereinigt; Rückfall auf die Einzelflächen, falls die Verschneidung scheitert */
export function mergedBuildings(objects: PlotraObject[]): MultiPolygon {
  const polys = objects.map(buildingPolygon).filter((p): p is Polygon => !!p);
  if (polys.length === 0) return [];
  try {
    // auch ein einzelnes Gebäude durchlaufen lassen: bereinigt sich selbst überlappende Polylinien-Umrisse
    return polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return polys;
  }
}

/** SVG-Pfad (y nach unten) einer MultiPolygon-Fläche; Löcher über fill-rule="evenodd" */
export function multiPolygonPath(mp: MultiPolygon): string {
  return mp
    .flatMap((poly) => poly.map((r) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${(-y).toFixed(1)}`).join(' ') + 'Z'))
    .join(' ');
}

/** Begrenzung aller Gebäude und Flächen (Zonen, Parken, Grün) – gemeinsamer Ausschnitt, damit mehrere Mini-Pläne denselben
 *  Maßstab und Ausschnitt zeigen (Variantenübersicht, Dok. 74 §3.1). null ohne Geometrie. */
export interface PlanBounds { minX: number; minY: number; maxX: number; maxY: number }
export function planBounds(objects: PlotraObject[]): PlanBounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const poly of mergedBuildings(objects)) for (const [x, y] of poly[0] ?? []) add(x, y);
  for (const o of objects) {
    if (o.type === 'building' || !('footprint' in o) || !o.footprint) continue;
    for (const p of transformPoints(footprintPolygon(o.footprint), o.transformation)) add(p.x, p.y);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}
/** Vereinigung mehrerer Begrenzungen */
export function unionBounds(list: (PlanBounds | null)[]): PlanBounds | null {
  const b = list.filter((x): x is PlanBounds => !!x);
  if (!b.length) return null;
  return { minX: Math.min(...b.map((x) => x.minX)), minY: Math.min(...b.map((x) => x.minY)), maxX: Math.max(...b.map((x) => x.maxX)), maxY: Math.max(...b.map((x) => x.maxY)) };
}
