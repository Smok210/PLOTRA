// A line building drawn from / to an open end of an existing line building is joined with it
// into one building (the centrelines meet at the intersection of their end segments). Both ends on the same building
// close it into a ring (O); ends on two buildings join all three. The joined building keeps the id, width and
// detailing of the first existing building; detailed buildings are re-planned afterwards (store).
import type { Alignment, BuildingObject, PlotraObject, Point2 } from '../types';
import { offsetPolyline, transformPoints, rotationToRad } from '../util/geo';

/** how close (m) a drawn end point must be to an end of an existing building (centre or gable corner) */
export const JOIN_TOL = 0.6;

type P = Point2;
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: P, k: number): P => ({ x: a.x * k, y: a.y * k });
const len = (a: P) => Math.hypot(a.x, a.y);
const dist = (a: P, b: P) => len(sub(a, b));
const norm = (a: P): P => mul(a, 1 / (len(a) || 1));
const cross = (a: P, b: P) => a.x * b.y - a.y * b.x;
const dot = (a: P, b: P) => a.x * b.x + a.y * b.y;

export const isClosedLine = (pts: P[]) => pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.05;

/**
 * centreline of a drawn/stored line (alignment: the line is the left / right facade, or the centre); `width` je Seite möglich
 * (Tiefe je Schenkel: jede Seite rückt um ihre halbe Tiefe)
 */
export function centreline(points: P[], width: number | readonly number[], alignment: Alignment): P[] {
  const half = typeof width === 'number' ? width / 2 : width.map((w) => w / 2);
  const neg = typeof half === 'number' ? -half : half.map((h) => -h);
  if (alignment === 'left') return offsetPolyline(points, neg);
  if (alignment === 'right') return offsetPolyline(points, half);
  return points.map((p) => ({ ...p }));
}

/** Werte je Seite (Tiefe je Schenkel, Erschließung) */
export interface Side {
  w: number;
  lg: boolean | null;
}

/** Werte je Seite eines Linien-Footprints (fehlende Einträge: Standardtiefe, automatische Erschließung) */
export function footprintSides(fp: { points: P[]; width: number; widths?: number[]; laubengang?: (boolean | null)[] }): Side[] {
  return fp.points.slice(1).map((_, i) => ({ w: fp.widths?.[i] && fp.widths[i] > 0 ? fp.widths[i] : fp.width, lg: fp.laubengang?.[i] ?? null }));
}

/** world centreline of a line building */
export function worldCentreline(b: BuildingObject): P[] | null {
  if (b.footprint.type !== 'polyline') return null;
  const fp = b.footprint;
  return transformPoints(centreline(fp.points, fp.widths?.length ? footprintSides(fp).map((x) => x.w) : fp.width, fp.alignment ?? 'center'), b.transformation);
}

interface End {
  building: BuildingObject;
  line: P[];
  sides: Side[];
  atStart: boolean;
}

/**
 * Werte je Seite nach joinLines: gerade Fortsetzung (beide Endpunkte entfallen, a.length + b.length − 2 Punkte) → die beiden
 * Endseiten werden eine (Werte der Seite von `a`); sonst bleiben alle Seiten.
 */
export function joinSides(a: P[], b: P[], joined: P[], sa: Side[], sb: Side[]): Side[] {
  return joined.length === a.length + b.length - 2 ? [...sa, ...sb.slice(1)] : [...sa, ...sb];
}

/** open ends of the line buildings whose centre or gable corner lies within JOIN_TOL of `p` */
function endAt(p: P, objects: PlotraObject[], skip?: { id: string; atStart: boolean }): End | null {
  let best: End | null = null;
  let bestD = JOIN_TOL;
  for (const o of objects) {
    if (o.type !== 'building' || o.footprint.type !== 'polyline' || o.properties.isLocked || o.properties.isVisible === false) continue;
    const line = worldCentreline(o);
    if (!line || line.length < 2 || isClosedLine(line)) continue;
    const sides = footprintSides(o.footprint);
    for (const atStart of [true, false]) {
      if (skip && skip.id === o.id && skip.atStart === atStart) continue;
      const e = atStart ? line[0] : line[line.length - 1];
      const inner = atStart ? line[1] : line[line.length - 2];
      const d = norm(sub(e, inner));
      const n = { x: -d.y, y: d.x };
      // Giebelecken mit der Tiefe der Endseite
      const w = (atStart ? sides[0]?.w : sides[sides.length - 1]?.w) ?? o.footprint.width;
      for (const c of [e, add(e, mul(n, w / 2)), sub(e, mul(n, w / 2))]) {
        const dd = dist(c, p);
        if (dd < bestD) {
          bestD = dd;
          best = { building: o, line, sides, atStart };
        }
      }
    }
  }
  return best;
}

/**
 * Join line `a` (its last point is the joint) with line `b` (its first point is the joint). Straight continuation:
 * the two end points are dropped; otherwise both end segments are extended/trimmed to their intersection.
 * null if the lines do not meet sensibly (parallel but offset, turning back, intersection far away).
 */
export function joinLines(a: P[], b: P[], w: number): P[] | null {
  const pa = a[a.length - 2];
  const ea = a[a.length - 1];
  const eb = b[0];
  const pb = b[1];
  const dA = norm(sub(ea, pa));
  const dB = norm(sub(pb, eb));
  const s = cross(dA, dB);
  if (Math.abs(s) < 0.15) {
    if (dot(dA, dB) < 0 || Math.abs(cross(dA, sub(eb, ea))) > 0.5) return null;
    return [...a.slice(0, -1), ...b.slice(1)];
  }
  const t = cross(sub(eb, pa), dB) / s;
  const c = add(pa, mul(dA, t));
  if (dist(c, ea) > 1.5 * w || dist(c, eb) > 1.5 * w) return null;
  return [...a.slice(0, -1), c, ...b.slice(1)];
}

/** close an open line into a ring by joining its end with its start */
export function closeRing(line: P[], w: number): P[] | null {
  const n = line.length;
  if (n < 3) return null;
  const dA = norm(sub(line[n - 1], line[n - 2]));
  const dB = norm(sub(line[1], line[0]));
  if (Math.abs(cross(dA, dB)) < 0.15) {
    // end runs straight into the start: both end points drop, the ring closes on the second vertex
    if (dot(dA, dB) < 0 || Math.abs(cross(dA, sub(line[0], line[n - 1]))) > 0.5) return null;
    const ring = [...line.slice(1, n - 1), line[1]];
    return ring.length >= 4 ? ring : null;
  }
  const j = joinLines(line, line, w);
  if (!j) return null;
  // `j` = line without its last point + joint + line without its first point → keep one lap and close it
  const c = j[n - 1];
  const ring = [c, ...line.slice(1, n - 1), c];
  return ring.length >= 4 ? ring : null;
}

/** Werte je Seite nach closeRing (gleiche Fallunterscheidung wie dort) */
export function closeRingSides(line: P[], ring: P[], s: Side[]): Side[] {
  const n = line.length;
  // gerade: Ring über line[1 … n−2] zurück zu line[1] – erste und letzte Seite werden eine (Werte der letzten)
  if (ring.length === n - 1) return s.slice(1);
  return s.slice();
}

export interface JoinResult {
  /** the joined building (id of the first existing building) – footprint in its own local frame */
  building: BuildingObject;
  /** other buildings swallowed by the join */
  removeIds: string[];
  closed: boolean;
}

/**
 * Join a newly drawn line building (world points as drawn, with its alignment/width) with existing buildings whose
 * open ends it starts or ends on. Returns null if neither end touches an open end (and the line is not a ring).
 */
export function joinDrawnBuilding(drawn: { points: P[]; width: number; alignment: Alignment }, objects: PlotraObject[]): JoinResult | null {
  if (drawn.points.length < 2 || isClosedLine(drawn.points)) return null;
  const startEnd = endAt(drawn.points[0], objects);
  const endEnd = endAt(drawn.points[drawn.points.length - 1], objects, startEnd ? { id: startEnd.building.id, atStart: startEnd.atStart } : undefined);
  if (!startEnd && !endEnd) return null;
  const host = (startEnd ?? endEnd)!;
  const w = host.building.footprint.type === 'polyline' ? host.building.footprint.width : drawn.width;
  let line = centreline(drawn.points, drawn.width, drawn.alignment);
  // Werte je Seite mitführen (Tiefe je Schenkel und Erschließung der bestehenden Gebäude bleiben erhalten)
  // die neue Linie übernimmt wie bisher die Standardtiefe des Gastgebers
  let sides: Side[] = line.slice(1).map(() => ({ w, lg: null }));
  const orientedSides = (e: End) => (e.atStart ? [...e.sides].reverse() : e.sides);
  const removeIds: string[] = [];
  let closed = false;
  // orient the host so that its matched end comes last, then append the new line (its matched end first)
  const oriented = (e: End) => (e.atStart ? [...e.line].reverse() : e.line);
  if (startEnd) {
    const a = oriented(startEnd);
    const j = joinLines(a, line, w);
    if (!j) return null;
    sides = joinSides(a, line, j, orientedSides(startEnd), sides);
    line = j;
  }
  if (endEnd) {
    if (startEnd && endEnd.building.id === startEnd.building.id) {
      // both ends on the same building → ring
      const r = closeRing(line, w);
      if (!r) return null;
      sides = closeRingSides(line, r, sides);
      line = r;
      closed = true;
    } else if (startEnd) {
      // second building: its matched end must come first
      const other = endEnd.atStart ? endEnd.line : [...endEnd.line].reverse();
      const j = joinLines(line, other, w);
      if (!j) return null;
      sides = joinSides(line, other, j, sides, endEnd.atStart ? endEnd.sides : [...endEnd.sides].reverse());
      line = j;
      removeIds.push(endEnd.building.id);
    } else {
      // only the end touches: new line first, host appended reversed (its matched end first)
      const hostLine = endEnd.atStart ? endEnd.line : [...endEnd.line].reverse();
      const j = joinLines(line, hostLine, w);
      if (!j) return null;
      sides = joinSides(line, hostLine, j, sides, endEnd.atStart ? endEnd.sides : [...endEnd.sides].reverse());
      line = j;
    }
  }
  const hb = host.building;
  // back into the host's local frame (centre alignment: the centreline is the footprint line)
  const rad = rotationToRad(hb.transformation.rotation);
  const cos = Math.cos(-rad);
  const sin = Math.sin(-rad);
  const local = line.map((p) => {
    const q = sub(p, hb.transformation.position);
    return { x: +(q.x * cos - q.y * sin).toFixed(3), y: +(q.x * sin + q.y * cos).toFixed(3) };
  });
  const building: BuildingObject = JSON.parse(JSON.stringify(hb));
  building.footprint = { type: 'polyline', points: local, width: w, alignment: 'center' };
  // Tiefe je Schenkel / Erschließung je Seite nur, wenn eine Seite abweicht
  if (sides.length === local.length - 1) {
    if (sides.some((x) => Math.abs(x.w - w) > 1e-6)) building.footprint.widths = sides.map((x) => x.w);
    if (sides.some((x) => x.lg !== null)) building.footprint.laubengang = sides.map((x) => x.lg);
  }
  return { building, removeIds, closed };
}
