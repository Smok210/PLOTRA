// Außenwand des UG verschieben (Nutzer 13.12.2026: „die Außenwände des UG sollten sich verschieben lassen“). Die Außenwand des
// UG-Plans ist die Kontur der Tiefgarage (Parkobjekt mit `garage`): verschoben wird die Kante der Garage, der UG-Plan, die Stellplätze
// und die Rampe rechnen daraus neu. Die Nachbarkanten behalten ihre Richtung (die Ecken gleiten auf ihnen).
import type { BuildingObject, ParkingObject, Point2, PlotraObject } from '../types';
import { transformPoints } from '../util/geo';
import { toLocalPoint } from './complexes';

export interface GarageEdge {
  parkingId: string;
  /** Kante i → i+1 des Grundrisses (Parkobjekt, lokal) */
  index: number;
  /** Länge der Kante in m */
  length: number;
}

type P = { x: number; y: number };
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: P): number => Math.hypot(a.x, a.y);
const cross = (a: P, b: P): number => a.x * b.y - a.y * b.x;
const dot = (a: P, b: P): number => a.x * b.x + a.y * b.y;

const isGarage = (o: PlotraObject): o is PlotraObject & ParkingObject => o.type === 'parking' && !!(o as ParkingObject).properties?.garage && (o as ParkingObject).footprint?.type === 'polygon';

/** Punkt gebäudelokal → Parkobjekt lokal */
const toParking = (b: BuildingObject, o: ParkingObject, q: P): P => toLocalPoint(transformPoints([q], b.transformation)[0]!, o.transformation);

/**
 * Kante einer Tiefgarage unter der Wand a–b (gebäudelokal, Wandachse) – parallel, höchstens `tol` neben der Wandachse (Außenkante =
 * Achse + halbe Wandstärke), mit mindestens der halben Wandlänge Überdeckung; null, wenn die Wand keine Garagenkante ist
 */
export function garageEdgeAt(b: BuildingObject, objects: readonly PlotraObject[], a: P, bp: P, tol = 0.6): GarageEdge | null {
  const wl = len(sub(bp, a));
  if (wl < 0.3) return null;
  let best: (GarageEdge & { d: number }) | null = null;
  for (const o of objects) {
    if (!isGarage(o)) continue;
    const poly = o.footprint.polygon;
    const A = toParking(b, o, a), B = toParking(b, o, bp);
    const u = { x: (B.x - A.x) / wl, y: (B.y - A.y) / wl };
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const e = sub(q, p), el = len(e);
      if (el < 0.3) continue;
      const v = { x: e.x / el, y: e.y / el };
      if (Math.abs(cross(u, v)) > 0.03) continue;
      const d = Math.max(Math.abs(cross(v, sub(A, p))), Math.abs(cross(v, sub(B, p))));
      if (d > tol) continue;
      const ta = dot(sub(A, p), v), tb = dot(sub(B, p), v);
      const ov = Math.min(el, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb));
      if (ov < wl / 2) continue;
      if (!best || d < best.d) best = { parkingId: o.id, index: i, length: el, d };
    }
  }
  return best ? { parkingId: best.parkingId, index: best.index, length: best.length } : null;
}

const inPoly = (q: P, r: readonly P[]): boolean => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};

/** Schnitt der Geraden p + s·u mit q + t·v */
function lineX(p: P, u: P, q: P, v: P): P | null {
  const den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  const s = cross(sub(q, p), v) / den;
  return { x: p.x + u.x * s, y: p.y + u.y * s };
}

/**
 * Grundriss der Garage mit Kante `index` um `delta` m nach außen (negativ: nach innen); die Ecken gleiten auf den Nachbarkanten.
 * null, wenn das Ergebnis entartet (Kante verschwindet, Ecke kippt)
 */
export function movedGarageOutline(o: ParkingObject, index: number, delta: number): Point2[] | null {
  const poly = o.footprint.type === 'polygon' ? o.footprint.polygon : null;
  if (!poly || poly.length < 3) return null;
  const n = poly.length;
  const p = poly[index]!, q = poly[(index + 1) % n]!;
  const e = sub(q, p), el = len(e);
  if (el < 1e-6) return null;
  const v = { x: e.x / el, y: e.y / el };
  let nrm = { x: -v.y, y: v.x };
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  if (inPoly({ x: mid.x + nrm.x * 0.05, y: mid.y + nrm.y * 0.05 }, poly)) nrm = { x: -nrm.x, y: -nrm.y };
  const p1 = { x: p.x + nrm.x * delta, y: p.y + nrm.y * delta };
  const prev = poly[(index - 1 + n) % n]!, next = poly[(index + 2) % n]!;
  const a = lineX(p1, v, prev, sub(p, prev)) ?? p1;
  const b = lineX(p1, v, next, sub(q, next)) ?? { x: q.x + nrm.x * delta, y: q.y + nrm.y * delta };
  // Kante bleibt gleich gerichtet und nicht zu kurz
  if (dot(sub(b, a), v) < 0.5) return null;
  const out = poly.map((x) => ({ x: x.x, y: x.y }));
  out[index] = { x: +a.x.toFixed(3), y: +a.y.toFixed(3) };
  out[(index + 1) % n] = { x: +b.x.toFixed(3), y: +b.y.toFixed(3) };
  return out;
}
