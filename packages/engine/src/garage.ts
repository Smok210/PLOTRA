/**
 * Parking for generated buildings, planned from the demand (without it, no surface spots are created and the
 * underground parking is sized only by area).
 *
 * - Surface parking: the free land of the zone (minus the buildings with a clearance) is split into simple pieces; each
 *   gets the surface parking layout (parking.ts). Pieces with the most spots are used until the demand is met; the last one is
 *   cut back along its long axis to what is needed.
 * - Underground garage: wall rows + perimeter aisle + double rows in the inner
 *   island, cores cut out with an aisle around them, ramp with clearance zones (details below). The same layout on every
 *   level; levels = demand / spots per level, limited.
 *
 * All coordinates in the zone frame.
 */
import polygonClipping from 'polygon-clipping';
import { PARKING_ANGLES, parkingLayout, type ParkingProps } from './parking.js';
import { garageRuleOf, minAisleByRule } from './garageRules.js';
import { add, cross, dist, distToPolygonBoundary, dot, ensureCCW, mul, norm, polygonArea, polygonDistance, polygonInside, rayCast, rotate, sub, type V } from './geometry.js';


type Ring = [number, number][];
const toRing = (p: V[]): Ring => p.map((q) => [q.x, q.y] as [number, number]);
type MultiPoly = [Ring, ...Ring[]][];

/**
 * polygon-clipping with a safety net. The library throws ("Unable to find segment … in SweepLine tree") when points
 * of the operands almost coincide – e.g. the edge bands of `insetRings` on a zone whose edges are a few mm from being
 * collinear. One such throw aborted the whole generation ("Fehler" toast, 19.11.2026). Retry with the coordinates
 * snapped to 1 mm, then 1 cm; for a difference then cut by cut, leaving out a cut that still fails. If nothing works
 * the result is empty (no parking there) instead of an exception.
 */
function safeClip(op: 'difference' | 'intersection', subject: unknown, clips: unknown[]): MultiPoly {
  const run = (sub: unknown, cl: unknown[]) => (polygonClipping[op] as (a: unknown, ...b: unknown[]) => unknown)(sub, ...cl) as MultiPoly;
  const snap = (g: unknown, q: number): unknown => (Array.isArray(g) ? (typeof g[0] === 'number' ? [Math.round((g[0] as number) / q) * q, Math.round((g[1] as number) / q) * q] : g.map((x) => snap(x, q))) : g);
  try {
    return run(subject, clips);
  } catch {
    /* retry below */
  }
  for (const q of [1e-3, 1e-2]) {
    try {
      return run(snap(subject, q), clips.map((c) => snap(c, q)));
    } catch {
      /* next grid */
    }
  }
  if (op === 'difference' && clips.length > 1) {
    let cur: unknown = snap(subject, 1e-3);
    for (const c of clips) {
      for (const q of [1e-3, 1e-2, 5e-2]) {
        try {
          cur = run(snap(cur, q), [snap(c, q)]);
          break;
        } catch {
          /* coarser grid, else this cut is left out */
        }
      }
    }
    return cur as MultiPoly;
  }
  return [];
}

const fromRing = (r: Ring): V[] => {
  const pts = r.map(([x, y]) => ({ x, y }));
  if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts.pop();
  return pts;
};

/** a parallelogram/rectangle part grown by `c` along both of its axes */
/** beliebiges Polygon um `c` erweitert: Vereinigung mit den verbreiterten Kanten (Ecken eckig statt rund) */
function buffered(q: V[], c: number): [Ring, ...Ring[]][] {
  if (q.length < 3) return [];
  const pieces: [Ring][] = [[toRing(ensureCCW(q))]];
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    const L = dist(a, b);
    if (L < 1e-6) continue;
    const u = norm(sub(b, a));
    const n = { x: -u.y, y: u.x };
    const a0 = add(a, mul(u, -c));
    const b0 = add(b, mul(u, c));
    pieces.push([toRing([add(a0, mul(n, -c)), add(b0, mul(n, -c)), add(b0, mul(n, c)), add(a0, mul(n, c))])]);
  }
  const [first, ...rest] = pieces;
  try {
    return polygonClipping.union(first as never, ...(rest as never[])) as unknown as [Ring, ...Ring[]][];
  } catch {
    // Rundungsfall: wenigstens der Umriss selbst bleibt frei
    return [first as unknown as [Ring, ...Ring[]]];
  }
}

/**
 * Rechteck bzw. Polygon um c vergrößern. Treppenkerne aus dem Grundriss haben mehr als vier Ecken (Nische, Podest): die wurden
 * früher wie ein Rechteck aus den ersten vier Ecken behandelt und lagen dann bis zu 3 m neben dem echten Kern (Kerne in Fahrgassen).
 * Nicht-Rechtecke: konvexe Hülle, jede Kante um c nach außen.
 */
function grow(q: V[], c: number): V[] {
  if (q.length !== 4) {
    const pts = [...q].sort((a, b) => a.x - b.x || a.y - b.y);
    const half = (src: V[]) => {
      const h: V[] = [];
      for (const p of src) {
        while (h.length >= 2 && cross(sub(h[h.length - 1]!, h[h.length - 2]!), sub(p, h[h.length - 2]!)) <= 1e-12) h.pop();
        h.push(p);
      }
      h.pop();
      return h;
    };
    const hull = [...half(pts), ...half([...pts].reverse())]; // CCW
    if (hull.length < 3) return q;
    const n = hull.length;
    const nrm = hull.map((p, i) => { const e = norm(sub(hull[(i + 1) % n]!, p)); return { x: e.y, y: -e.x }; });
    return hull.map((p, i) => {
      const a = nrm[(i - 1 + n) % n]!, b = nrm[i]!;
      const m = add(a, b), k = 1 + dot(a, b);
      return k < 1e-6 ? add(p, mul(b, c)) : add(p, mul(m, c / k));
    });
  }
  const u = norm(sub(q[1], q[0]));
  const w = norm(sub(q[3], q[0]));
  return [
    add(add(q[0], mul(u, -c)), mul(w, -c)),
    add(add(q[1], mul(u, c)), mul(w, -c)),
    add(add(q[2], mul(u, c)), mul(w, c)),
    add(add(q[3], mul(u, -c)), mul(w, c)),
  ];
}

/** main direction of a polygon: its longest edge (degrees) */
export function mainAngle(p: V[]): number {
  let best = 0;
  let ang = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const l = dist(a, b);
    if (l > best) {
      best = l;
      ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI; // degrees (geometry.rotate)
    }
  });
  return ang;
}

/**
 * split polygons with holes into simple pieces: bands across the main direction at the holes' extents – inside a band a
 * hole spans the whole band, so the band falls apart into hole-free parts (repeated a few times for nested cases)
 */
function simplePieces(poly: [Ring, ...Ring[]][], angle: number, depth = 0): V[][] {
  const out: V[][] = [];
  for (const pg of poly) {
    const [outer, ...holes] = pg;
    if (!holes.length || depth > 3) {
      const p = fromRing(outer);
      if (p.length >= 3 && Math.abs(polygonArea(p)) > 1) out.push(p);
      continue;
    }
    const local = (r: Ring) => r.map(([x, y]) => rotate({ x, y }, -angle));
    const ol = local(outer);
    const xs = [Math.min(...ol.map((p) => p.x)), Math.max(...ol.map((p) => p.x))];
    const cuts = new Set<number>(xs);
    for (const h of holes) for (const p of local(h)) cuts.add(Math.round(p.x * 100) / 100);
    const sorted = [...cuts].sort((a, b) => a - b);
    const yMin = Math.min(...ol.map((p) => p.y)) - 1;
    const yMax = Math.max(...ol.map((p) => p.y)) + 1;
    for (let i = 0; i + 1 < sorted.length; i++) {
      if (sorted[i + 1] - sorted[i] < 0.5) continue;
      const band = [
        { x: sorted[i], y: yMin },
        { x: sorted[i + 1], y: yMin },
        { x: sorted[i + 1], y: yMax },
        { x: sorted[i], y: yMax },
      ].map((p) => rotate(p, angle));
      const parts = safeClip('intersection', pg, [[toRing(band)]]) as [Ring, ...Ring[]][];
      out.push(...simplePieces(parts, angle, depth + 1));
    }
  }
  return out;
}

export interface SurfacePlan {
  polygons: V[][];
  spots: number;
}

/** surface parking on the free land of the zone */
export function planSurfaceParking(zone: V[], buildingParts: V[][], required: number, props: ParkingProps, clearance = 3, keepFree: V[][] = [], standing: V[][] = []): SurfacePlan {
  if (required <= 0) return { polygons: [], spots: 0 };
  // keepFree: Flächen ohne Abstand freizuhalten (Schutzbereiche von Bestandsbäumen, DIN 18920)
  // standing: stehen bleibende Bestandsgebäude (beliebige Umrisse) mit demselben Abstand wie die geplanten Gebäude
  const blocked = [...buildingParts.map((q) => [toRing(grow(q, clearance))]), ...keepFree.map((q) => [toRing(q)]), ...standing.flatMap((q) => buffered(q, clearance))];
  let free = [[toRing(zone)]] as unknown as [Ring, ...Ring[]][];
  if (blocked.length) free = safeClip('difference', free, blocked) as [Ring, ...Ring[]][];
  const angle = mainAngle(zone);
  const pieces = simplePieces(free, angle)
    .map((p) => ({ p, n: parkingLayout(p, props).spotCount }))
    .filter((x) => x.n >= 4)
    .sort((a, b) => b.n - a.n);
  const polygons: V[][] = [];
  let spots = 0;
  for (const { p, n } of pieces) {
    if (spots >= required) break;
    const need = required - spots;
    if (n > need * 1.1 + 4) {
      // cut the piece back along its long axis to the smallest part that still holds the demand
      const cut = trimTo(p, need, props);
      polygons.push(cut.p);
      spots += cut.n;
    } else {
      polygons.push(p);
      spots += n;
    }
  }
  return { polygons, spots };
}

function trimTo(p: V[], need: number, props: ParkingProps): { p: V[]; n: number } {
  const angle = mainAngle(p);
  const l = p.map((q) => rotate(q, -angle));
  const x0 = Math.min(...l.map((q) => q.x));
  const x1 = Math.max(...l.map((q) => q.x));
  const y0 = Math.min(...l.map((q) => q.y)) - 1;
  const y1 = Math.max(...l.map((q) => q.y)) + 1;
  const part = (f: number) => {
    const x = x0 + (x1 - x0) * f;
    const rect = [{ x: x0 - 1, y: y0 }, { x, y: y0 }, { x, y: y1 }, { x: x0 - 1, y: y1 }].map((q) => rotate(q, angle));
    const r = safeClip('intersection', [toRing(p)], [[toRing(rect)]]) as [Ring, ...Ring[]][];
    const best = r.map((pg) => fromRing(pg[0])).sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0];
    return best ? { p: best, n: parkingLayout(best, props).spotCount } : { p, n: 0 };
  };
  let lo = 0.05;
  let hi = 1;
  let best = { p, n: parkingLayout(p, props).spotCount };
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    const r = part(mid);
    if (r.n >= need) {
      best = r;
      hi = mid;
    } else lo = mid;
  }
  return best;
}


// ------------------------------------------------------------------------------------------------------------------
// Underground garage:
//  · perimeter: a row of 90° spots along every wall, their fronts on the outline inset by the spot depth; in front of
//    them the perimeter drive aisle (outline inset by depth + aisle)
//  · inner island (outline inset by depth + aisle): double rows back to back along axes every 2·depth + aisle,
//    parallel to the island's long side – the spots face the aisles between the axes
//  · building cores are cut out of the island grown by the aisle width (an aisle all round every core); wall spots
//    whose access aisle runs into a core are dropped
//  · ramp: aisle-wide, 1:7 × 3 m long, from a wall edge into the garage; its body, the occupied zone (axis extended by
//    the aisle width at both ends) and the manoeuvring zones before both ends stay free of spots. The ramp position is
//    chosen among street edges first, by the most spots per level ("least-spaces" choice for connections).
// Only spots that pass all checks are returned, so drawing and counting use the same geometry.
// ------------------------------------------------------------------------------------------------------------------

/** ramp gradient 1:7 (default `parkingRampInclination`), storey height 3 m */
export const RAMP_SLOPE = 7;
export const GARAGE_LEVEL_HEIGHT = 3;
export const RAMP_LENGTH = RAMP_SLOPE * GARAGE_LEVEL_HEIGHT;
/** Tiefe der Rampe, ab der sie unter ein Gebäude darf: lichte Durchfahrtshöhe 2,2 m (GarVO) + Decke/Unterzug 0,4 m */
export const RAMP_HEADROOM_DROP = 2.6;

export interface GarageProps {
  spotWidth?: number;
  spotDepth?: number;
  aisleWidth?: number;
  /** gewählte Aufstellung (GARAGE_ARRANGEMENTS, z. B. '60-long'); leer = automatisch die mit den meisten Plätzen */
  arrangement?: string | null;
  /** Land der Garagenverordnung (garageRules.ts, z. B. 'SN'); leer = Muster-Garagenverordnung */
  land?: string | null;
  /** intern: keine Teilung in zwei Bereiche prüfen (Rampensuche, Teilbereiche) */
  noSplit?: boolean;
  /** intern: Zufahrtsflächen eines Teilbereichs (Quergasse zum Nachbarbereich) – frei von Plätzen, Ausgangspunkt wie die Rampe */
  access?: V[][];
  /** intern: Teilbereich mit Rampe – Aufstellungen mit Anschluss an die Mündung auch außerhalb der Vorauswahl suchen */
  linkFirst?: boolean;
  /** intern: Aufstellung, die sicher in die volle Suche kommt (Gewinner der Größenwahl) – ändert nur die Rechenzeit */
  hint?: string | null;
  /**
   * höchstens so viele Stellplätze am Stück in einer Reihe, danach eine Lücke von einer Stellplatzbreite (wie beim ebenerdigen
   * Parken, Nutzer 02.12.2026: „gleiche Parameter wie im Parken-Tool“); leer = ohne Grenze
   */
  maxSpotsPerRow?: number | null;
  /**
   * Stellplatzwinkel wie beim ebenerdigen Parken (90, 75, 60, 45): „Automatisch“ wählt nur unter den Aufstellungen dieses Winkels
   * (Fahrgassen längs oder quer); leer = alle Winkel
   */
  spotAngle?: number | null;
  /** intern: Raster der Stellplätze aus der ganzen Garage (Rahmen in Grad, Lage) – Teilbereiche übernehmen es (splitLayout) */
  grid?: { frame: number; phase: number; pitch?: number } | null;
}

export interface GarageLayout {
  /** spot rectangles: [front-start, front-end, back-end, back-start] */
  spots: V[][];
  /** inner island(s) and perimeter line – for drawing the aisles */
  perimeterLines: V[][];
  /**
   * Bandlayout: Randstreifen zwischen Grenze und eingerückten Kernen – für Fahrzeuge nicht erreichbar, Platz für Keller und
   * Nebenräume (basement.ts). Fehlt bei den übrigen Layouts.
   */
  strips?: V[][];
  rampZones: RampZones | null;
  /** angewandte Aufstellung ('90-long' …, 'ring' für das Ringlayout) */
  arrangement?: string;
  /** Richtung der Reihen (Grad) */
  frame?: number;
  /** Fahrgassen und Quergassen des Reihenmusters – bleiben frei von Nebenräumen */
  drives?: V[][];
  /** Fahrgassen, die nur an einem Ende anschließen (Sackgassen), und die Stellplätze daran */
  deadEnds?: number;
  deadEndSpots?: number;
  /** Kerne in Fahr- oder Quergassen (nur, wenn kein Muster ohne geht) */
  coresInAisles?: number;
  /**
   * Rampe mündet in eine Fahrgasse (Nutzer 30.11.2026): die Verlängerung der Rampe um eine Gassenbreite hinter der Mündung trifft
   * eine Fahrfläche. false = die Mündung führt in einen Restraum oder eine Engstelle; fehlt ohne Rampe bzw. beim Ringlayout.
   */
  rampLinked?: boolean;
  /** Mittellinien der Fahrgassen mit Stellplätzen (Sackgassenprüfung) */
  lines?: AisleLine[];
  /** Raster der Stellplätze (Rahmen in Grad, Lage längs der Reihen) – fehlt beim Ringlayout */
  grid?: { frame: number; phase: number; pitch?: number };
}

export interface RampZones {
  body: V[];
  occupied: V[];
  maneuvering: V[][];
}

/**
 * Maße der Garage mit den Mindestmaßen der Garagenverordnung (Nutzer 20.11.2026: „Garagenverordnung studieren“): Fahrgasse vor
 * senkrechten Plätzen nach der Tabelle des Landes zur Stellplatzbreite (M-GarVO: 2,50 m → 5,50 m; BY/NW 6,00 m), vor
 * schrägen Plätzen nach der Zeile des Winkels – fehlt sie (M-GarVO und die meisten Länder kennen nur 90° und 45°), gilt die
 * 90°-Zeile. Fahrgassen ohne Stellplätze: einspurig `aisleOther` (2,75–3,00 m), mit Gegenverkehr `aisleOtherTwoWay` (5,00 m).
 */
/**
 * Längsparker (Nutzer 02.12.2026): Maße wie beim Parken-Tool (parking.ts PARALLEL), 6 m lang, 2 m tief, an einer Einbahngasse von
 * 3,50 m – nur punktuell ergänzend (fillParallel), keine eigene Aufstellung
 */
export const GARAGE_PARALLEL = { length: 6, depth: 2, aisle: 3.5 };
const gp = (p: GarageProps) => {
  const law = garageRuleOf(p.land).geometry;
  const w = p.spotWidth ?? 2.5;
  const legal90 = minAisleByRule(law, w, 90) ?? 5.5;
  return {
    w,
    d: p.spotDepth ?? 5,
    a: Math.max(p.aisleWidth ?? 6.5, legal90),
    legal90,
    oneWay: Math.max(law.aisleOther ?? 2.75, 2.75),
    twoWay: Math.max(law.aisleOtherTwoWay ?? 5.0, 5.0),
    /** Einbahn-Fahrgasse vor schrägen Plätzen: Tabellenwert des ebenerdigen Parkens, mindestens das Maß der Verordnung */
    angledAisle: (angle: number) => angle === 0 ? Math.max(GARAGE_PARALLEL.aisle, law.aisleOther ?? 2.75) : Math.max(ANGLED.find((x) => x.angle === angle)?.aisle ?? 0, minAisleByRule(law, w, angle) ?? legal90),
  };
};

/** convex polygons overlap by more than `tol` (separating axis test) */
export function convexOverlap(a: V[], b: V[], tol = 0.05): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]);
      const l = Math.hypot(e.x, e.y);
      if (l < 1e-9) continue;
      const n = { x: -e.y / l, y: e.x / l };
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of a) { const t = dot(p, n); a0 = Math.min(a0, t); a1 = Math.max(a1, t); }
      for (const p of b) { const t = dot(p, n); b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
      if (a1 <= b0 + tol || b1 <= a0 + tol) return false;
    }
  }
  return true;
}

/**
 * robust inward offset with sharp corners: the polygon minus a 2·d wide band along every edge, each band extended by d
 * past both ends (that closes the wedge at reflex corners, so they stay sharp); outer rings CCW
 */
export function insetRings(poly: V[], dist0: number): V[][] {
  const P = ensureCCW(poly);
  const n = P.length;
  const cuts: Ring[][] = [];
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const b = P[(i + 1) % n];
    if (dist(a, b) < 1e-6) continue;
    const u = norm(sub(b, a));
    const w = { x: -u.y * dist0, y: u.x * dist0 };
    const a0 = sub(a, mul(u, dist0));
    const b0 = add(b, mul(u, dist0));
    cuts.push([toRing([sub(a0, w), sub(b0, w), add(b0, w), add(a0, w)])]);
  }
  const res = safeClip('difference', [toRing(P)], cuts) as [Ring, ...Ring[]][];
  return res.map((pg) => ensureCCW(fromRing(pg[0]))).filter((p) => p.length >= 3 && Math.abs(polygonArea(p)) > 1);
}

/** the zones around a ramp [wall-start, wall-end, inner-end, inner-start] (`clearanceZones`) */
export function rampZones(ramp: V[], aisle: number): RampZones {
  const a = mul(add(ramp[0], ramp[1]), 0.5);
  const b = mul(add(ramp[2], ramp[3]), 0.5);
  const w = dist(ramp[0], ramp[1]);
  const u = norm(sub(b, a));
  const rect = (p: V, q: V, width: number): V[] => {
    const n = { x: -u.y * (width / 2), y: u.x * (width / 2) };
    return [sub(p, n), sub(q, n), add(q, n), add(p, n)];
  };
  return {
    body: ramp,
    occupied: rect(sub(a, mul(u, aisle)), add(b, mul(u, aisle)), w),
    maneuvering: [rect(sub(a, mul(u, 2 * aisle)), sub(a, mul(u, aisle)), w + aisle), rect(add(b, mul(u, aisle)), add(b, mul(u, 2 * aisle)), w + aisle)],
  };
}

/** spots along a line a→b, the spot extending to the side `side` (unit vector) by `depth` – centred on the line */
function rowSpots(a: V, b: V, side: V, w: number, depth: number): V[][] {
  const len = dist(a, b);
  const n = Math.floor(len / w + 1e-6);
  if (n < 1) return [];
  const u = norm(sub(b, a));
  const s0 = add(a, mul(u, (len - n * w) / 2));
  const out: V[][] = [];
  for (let k = 0; k < n; k++) {
    const p0 = add(s0, mul(u, k * w));
    const p1 = add(p0, mul(u, w));
    out.push([p0, p1, add(p1, mul(side, depth)), add(p0, mul(side, depth))]);
  }
  return out;
}

/** unit vector from the front edge of a spot (spot[0]→spot[1]) into the aisle – perpendicular to the front, also for angled spots */
export function aisleDir(spot: V[]): V {
  const u = norm(sub(spot[1], spot[0]));
  const n = { x: -u.y, y: u.x };
  return dot(n, sub(spot[3], spot[0])) > 0 ? mul(n, -1) : n;
}

/** the aisle strip in front of a spot (its front edge is spot[0]→spot[1]) */
function frontAisle(spot: V[], aisle: number): V[] {
  const n = aisleDir(spot);
  return [spot[0], spot[1], add(spot[1], mul(n, aisle)), add(spot[0], mul(n, aisle))];
}

/** intervals where the horizontal line y = c lies inside the polygon */
function scanline(poly: V[], c: number): [number, number][] {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    if ((p.y > c) !== (q.y > c)) xs.push(p.x + ((c - p.y) / (q.y - p.y)) * (q.x - p.x));
  }
  xs.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

/**
 * split a concave island into convex parts (`innerZones`: cut at every reflex corner along the shorter extension
 * of its edges; the cut becomes an aisle-wide drive aisle between the parts)
 */
export function convexParts(poly: V[], aisle: number, depth = 0): V[][] {
  const P = ensureCCW(poly);
  const n = P.length;
  // the cut continues one edge of the reflex corner; the aisle strip lies beside it on the far side, so the part along
  // that edge keeps a straight side
  let cut: { v: V; dir: V; side: V; len: number } | null = null;
  for (let i = 0; i < n && depth < 12; i++) {
    const a = P[(i - 1 + n) % n];
    const v = P[i];
    const b = P[(i + 1) % n];
    const e0 = norm(sub(v, a));
    const e1 = norm(sub(b, v));
    if (cross(e0, e1) > -Math.sin((25 * Math.PI) / 180)) continue; // not (clearly) reflex
    for (const [dir, edge] of [[e0, e0], [mul(e1, -1), e1]] as [V, V][]) {
      const len = rayCast(add(v, mul(dir, 1e-6)), dir, P);
      const side = { x: edge.y, y: -edge.x }; // right of the followed edge (its own part lies left)
      if (Number.isFinite(len) && len > 0.1 && (!cut || len < cut.len)) cut = { v, dir, side, len };
    }
  }
  if (!cut) return [P];
  const end = add(cut.v, mul(cut.dir, cut.len + 0.5));
  const strip = [cut.v, end, add(end, mul(cut.side, aisle)), add(cut.v, mul(cut.side, aisle))];
  const res = safeClip('difference', [toRing(P)], [[toRing(strip)]]) as [Ring, ...Ring[]][];
  const parts = res.map((pg) => fromRing(pg[0])).filter((p) => p.length >= 3 && Math.abs(polygonArea(p)) > 4);
  if (parts.length === 1 && Math.abs(Math.abs(polygonArea(parts[0])) - Math.abs(polygonArea(P))) < 1) return parts; // no progress
  return parts.flatMap((p) => convexParts(p, aisle, depth + 1));
}

/**
 * layout of one garage level (all in one frame)
 * @param obstacles further convex rectangles on this level, treated like cores (no spot on them, no access aisle into
 *   them, a drive ring where one stands in an aisle) – the cellar zone of the 1st basement (basement.ts)
 */
// ------------------------------------------------------------------------------------------------------------------
// Erreichbarkeit (20.11.2026): Raster der Garage, befahrbar ist, was mindestens eine halbe Fahrspur von Wänden, Kernen,
// Nebenräumen und Stellplätzen entfernt ist. Ein Stellplatz zählt nur, wenn die Fahrgasse vor ihm von der Rampe aus
// befahrbar erreicht wird (ohne Rampe: vom größten zusammenhängenden Fahrbereich). Damit ersetzt eine Prüfung die pauschalen
// Fahrringe um jeden Kern.
// ------------------------------------------------------------------------------------------------------------------
const CELL = 0.25;

function pointIn(p: V, poly: V[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Mittellinie einer Fahrgasse mit Stellplätzen (Reihenmuster), halbe Breite h */
export interface AisleLine {
  a: V;
  b: V;
  h: number;
}

interface Reach {
  /**
   * die Stellplätze, vor denen die Fahrgasse in voller Tiefe frei ist (`aisleOf`: nötige Tiefe je Stellplatz) und von der Rampe
   * aus durchgehend befahrbar erreicht wird
   */
  filter: (spots: V[][], aisleOf: (s: V[]) => number) => V[][];
  /**
   * Sackgassen (Nutzer 20.11.2026: „bestenfalls ohne Sackgassen“): Abschnitte einer Fahrgasse, die nur an einem Ende (oder gar
   * nicht) an eine andere Fahrfläche oder die Rampe anschließen; dazu die Stellplätze an ihnen
   */
  /**
   * `spots`/`far`: Plätze an Sackgassen weiter als DEAD_END_MAX_M vom Anschluss (bzw. an Gassen ohne Anschluss); `longest`: längste
   * Sackgasse (m)
   */
  deadEnds: (spots: V[][], lines: AisleLine[], drives: V[][]) => { aisles: number; spots: number; links: V[][]; far: Set<number>; longest: number };
}

/**
 * @param laneHalf halbe Breite einer Durchfahrt: mit Gegenverkehr 2,50 m (Fahrgasse ohne Stellplätze 5,00 m, GarVO), einspurig
 *   bei Schrägaufstellung 1,50 m (3,00 m, strengstes Landesmaß)
 */
function makeReach(P: V[], solids: V[][], zones: RampZones | null, laneHalf = 2.5, access: V[][] = []): Reach {
  const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
  const x0 = Math.min(...xs) - CELL, y0 = Math.min(...ys) - CELL;
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL) + 2;
  const ny = Math.ceil((Math.max(...ys) - y0) / CELL) + 2;
  const at = (i: number, j: number): V => ({ x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL });
  const idx = (p: V) => {
    const i = Math.floor((p.x - x0) / CELL), j = Math.floor((p.y - y0) / CELL);
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
  };
  const mark = (grid: Uint8Array, poly: V[], v: number) => {
    const i0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.x)) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(...poly.map((p) => p.x)) - x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.y)) - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((Math.max(...poly.map((p) => p.y)) - y0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointIn(at(i, j), poly)) grid[j * nx + i] = v;
  };
  // fest: außerhalb des Umrisses und auf Kernen/Nebenräumen
  const fixed = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!pointIn(at(i, j), P)) fixed[j * nx + i] = 1;
  for (const c of solids) mark(fixed, c, 1);
  // Rampe: ihre Spur (Rampenkörper mit Verlängerung um die Gassenbreite) ist immer befahrbar und Ausgangspunkt der Erreichbarkeit.
  // Die Manövrierzonen nicht pauschal (Nutzer 30.11.2026, Prüfstand): sonst galt eine Mündung in einen 2,7 m schmalen Streifen
  // zwischen Schrägreihe und Wand als Anschluss – von der Spur muss eine Durchfahrt voller Breite in die Fahrgasse führen
  // Den Rampenkörper verlässt man nur an der Mündung (Prüfstand 30.11.2026: seitlich aus der Rampe galt eine abgeschnittene Reihe
  // an der Straßenwand als erreichbar): er ist Hindernis; befahrbar ist die Spur hinter der Mündung (ramp[2]–ramp[3]), eine
  // Gassenbreite lang
  const rampCells = new Uint8Array(nx * ny);
  if (zones) {
    const r = zones.body;
    mark(fixed, r, 1);
    const a = mul(add(r[0]!, r[1]!), 0.5), b = mul(add(r[2]!, r[3]!), 0.5);
    const u = norm(sub(b, a));
    const ext = dist(zones.occupied[0]!, zones.occupied[1]!) - dist(a, b);
    const len = Math.max(CELL * 2, ext / 2);
    mark(rampCells, [r[3]!, r[2]!, add(r[2]!, mul(u, len)), add(r[3]!, mul(u, len))], 1);
  }
  for (const z of access) if (z.length >= 3) mark(rampCells, z, 1);
  const R = laneHalf / CELL;
  /**
   * Toleranz der Rasterprüfung in Zellen. Auf der Rampenspur eine Viertelzelle (6 cm) – sonst galten 2,50 m als einspurige
   * Durchfahrt (GarVO 2,75 m) und Engstellen zwischen Rampenspur und Gasse als Anschluss (Prüfstand 30.11.2026). Für die Gasse
   * mit Gegenverkehr 20 cm (Staging-Garage 50635d: mit 6 cm fielen 9 Plätze an einer 6,30 m breiten Gasse weg)
   */
  const REACH_TOL = 0.25;
  // Gegenverkehr (≥ 5,00 m) mit 20 cm Toleranz; die Einbahngasse (2,75 m) bleibt bei 6 cm, sonst gälten Spalte unter 2,60 m als
  // Durchfahrt (Prüfstand: 437 unerreichbare Plätze)
  const LANE_TOL = laneHalf >= 2.5 ? 0.2 / CELL : REACH_TOL;
  /** halbe Breite einer einspurigen Durchfahrt (2,75 m, GarVO) in Zellen – Mindestmaß auf der Rampenspur */
  const RL = Math.min(R, 1.375 / CELL);

  /** befahrbarer Bereich bei diesen Stellplätzen: belegt, befahrbar, Zusammenhang, Hauptbereich (mit Rampe) */
  const build = (spots: V[][]) => {
    const occ = Uint8Array.from(fixed);
    for (const s of spots) mark(occ, s, 1);
    // Abstand zum nächsten Hindernis (Chamfer 3-4, in Zellen × 3)
    const D = new Float32Array(nx * ny).fill(1e6);
    for (let k = 0; k < occ.length; k++) if (occ[k]) D[k] = 0;
    const relax = (k: number, i: number, j: number, di: number, dj: number, c: number) => {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) { if (D[k] > c) D[k] = c; return; } // Rand des Rasters = außen
      const v = D[jj * nx + ii] + c;
      if (v < D[k]) D[k] = v;
    };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; relax(k, i, j, -1, 0, 3); relax(k, i, j, 0, -1, 3); relax(k, i, j, -1, -1, 4); relax(k, i, j, 1, -1, 4); }
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; relax(k, i, j, 1, 0, 3); relax(k, i, j, 0, 1, 3); relax(k, i, j, 1, 1, 4); relax(k, i, j, -1, 1, 4); }
    // befahrbar: Mittelpunkt einer Durchfahrt der vollen Breite (Abstand zu Hindernissen mindestens die halbe Breite)
    const drive = new Uint8Array(nx * ny);
    // auch die Spur hinter der Mündung braucht eine Durchfahrt (mindestens einspurig) – sonst galt ein 1-m-Spalt zwischen Spur und
    // Gasse als Anschluss (Prüfstand 30.11.2026)
    for (let k = 0; k < drive.length; k++) drive[k] = !occ[k] && (D[k] / 3 >= R - LANE_TOL || (rampCells[k] && D[k] / 3 >= RL - REACH_TOL)) ? 1 : 0;
    const comp = new Int32Array(nx * ny).fill(-1);
    const sizes: number[] = [];
    const hasRamp: boolean[] = [];
    const stack: number[] = [];
    for (let k0 = 0; k0 < drive.length; k0++) {
      if (!drive[k0] || comp[k0] >= 0) continue;
      const id = sizes.length;
      let n = 0, ramp = false;
      comp[k0] = id;
      stack.push(k0);
      while (stack.length) {
        const k = stack.pop()!;
        n++;
        if (rampCells[k]) ramp = true;
        const i = k % nx;
        for (const q of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (q >= 0 && q < drive.length && drive[q] && comp[q] < 0) { comp[q] = id; stack.push(q); }
      }
      sizes.push(n);
      hasRamp.push(ramp);
    }
    const withRamp = sizes.map((_, i) => i).filter((i) => hasRamp[i]);
    // ohne Rampe (Teilbereich, Grobstufe) der größte Bereich; mit Rampe nur Bereiche, die ihre Spur enthalten – sonst ist nichts
    // erreichbar (30.11.2026: eine Mündung in eine geschlossene Tasche galt über den größten Bereich als angeschlossen)
    const hasLane = zones !== null || access.length > 0;
    const pool = withRamp.length || hasLane ? withRamp : sizes.map((_, i) => i);
    const main = pool.length ? pool.reduce((a, b) => (sizes[b] > sizes[a] ? b : a)) : -1;
    return { occ, comp, main };
  };

  const filter = (spots0: V[][], aisleOf: (s: V[]) => number): V[][] => {
    let spots = spots0;
    for (let pass = 0; pass < 3 && spots.length; pass++) {
      const { occ, comp, main } = build(spots);
      if (main < 0) return [];
      const reached = (p: V) => {
        const k = idx(p);
        if (k < 0) return false;
        const i = k % nx, j = (k - i) / nx;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < nx && jj < ny && comp[jj * nx + ii] === main) return true;
        }
        return false;
      };
      const free = (p: V) => {
        const k = idx(p);
        return k >= 0 && !occ[k];
      };
      const kept = spots.filter((s) => {
        const n = aisleDir(s);
        const depth = aisleOf(s);
        // die Fahrgasse vor dem Stellplatz: in voller (gesetzlicher) Tiefe frei von Stellplätzen, Kernen, Räumen und Wänden …
        for (const t of [0.15, 0.5, 0.85]) {
          const f = add(s[0], mul(sub(s[1], s[0]), t));
          for (const q of [0.35, depth / 2, depth - 0.35]) if (!free(add(f, mul(n, q)))) return false;
        }
        // … und ihre Mitte liegt im durchgehend befahrbaren Bereich (Durchfahrten in voller Breite bis zur Rampe)
        return reached(add(mul(add(s[0], s[1]), 0.5), mul(n, depth / 2)));
      });
      if (kept.length === spots.length) return kept;
      spots = kept;
    }
    return spots;
  };

  const deadEnds = (spots: V[][], lines: AisleLine[], drives: V[][]) => {
    if (!lines.length) return { aisles: 0, spots: 0, links: [], far: new Set<number>(), longest: 0 };
    const { comp, main } = build(spots);
    // nur über Fahrflächen (Gassen, Quergassen, Rampe): freie Restflächen werden Nebenräume und sind keine Durchfahrt
    const lane = Uint8Array.from(rampCells);
    for (const d of drives) mark(lane, d, 1);
    const ok = (k: number) => k >= 0 && main >= 0 && comp[k] === main && lane[k] === 1;
    let aisles = 0;
    const deadSpots = new Set<number>();
    const links: V[][] = [];
    const far = new Set<number>();
    let longest = 0;
    const fronts = spots.map((s) => add(mul(add(s[0], s[1]), 0.5), mul(aisleDir(s), 0.3)));
    const geo = lines.map((l) => {
      const u = norm(sub(l.b, l.a));
      return { ...l, u, n: { x: -u.y, y: u.x }, L: dist(l.a, l.b) };
    });
    for (let li = 0; li < geo.length; li++) {
      const { a, h, u, n, L } = geo[li]!;
      if (L < 2) continue;
      const steps = Math.floor(L / CELL);
      const on: boolean[] = [];
      for (let t = 0; t <= steps; t++) on.push(ok(idx(add(a, mul(u, t * CELL)))));
      /** in einer anderen Fahrgasse (ihr Band) */
      const inOther = (c: V) =>
        geo.some((g, gi) => {
          if (gi === li) return false;
          const al = dot(sub(c, g.a), g.u);
          return al >= -0.5 && al <= g.L + 0.5 && Math.abs(dot(sub(c, g.a), g.n)) <= g.h;
        });
      /**
       * Ausgang am Ende e in Richtung uo: führt die Fahrfläche von dort (ohne durch die eigene Gasse zurückzufahren) in eine
       * andere Fahrgasse oder auf die Rampe? Eine Quergasse, die nirgendwohin führt, ist kein Anschluss.
       */
      const open = (e: V, uo: V) => {
        const k0 = idx(e);
        if (k0 < 0) return false;
        // Breitensuche über Fahrflächen; über freie Fläche (voller Breite, im Hauptbereich) höchstens LINK_MAX weit – ein kurzer
        // Anschluss schließt die Schleife (Nutzer 30.11.2026: „möglichst als Rundweg … zurück zur Rampe“) und wird Fahrfläche
        const free = new Map<number, number>([[k0, 0]]);
        const parent = new Map<number, number>();
        const q0 = [k0];
        for (let qi = 0; qi < q0.length && free.size < 20000; qi++) {
          const k = q0[qi]!;
          const c = at(k % nx, Math.floor(k / nx));
          if (rampCells[k] || inOther(c)) {
            // Weg über freie Fläche als Anschluss merken
            const cells: number[] = [];
            for (let x: number | undefined = k; x !== undefined; x = parent.get(x)) if (!lane[x]) cells.push(x);
            if (cells.length) {
              // Mittellinie des Weges ± halbe Spur (+ halbe Zelle): die ganze Durchfahrt bleibt frei von Nebenräumen
              const ps = cells.map((x) => at(x % nx, Math.floor(x / nx)));
              const pad = laneHalf + CELL / 2;
              const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
              const link = [{ x: Math.min(...xs) - pad, y: Math.min(...ys) - pad }, { x: Math.max(...xs) + pad, y: Math.min(...ys) - pad }, { x: Math.max(...xs) + pad, y: Math.max(...ys) + pad }, { x: Math.min(...xs) - pad, y: Math.max(...ys) + pad }];
              // kein Anschluss über den Rampenkörper (er wäre eine Gasse, die die Rampe quert)
              if (zones && convexOverlap(link, zones.body, 0.05)) return false;
              links.push(link);
            }
            return true;
          }
          const i = k % nx;
          for (const q of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
            if (q < 0 || q >= comp.length || free.has(q)) continue;
            const inLane = ok(q);
            const viaFree = !inLane && main >= 0 && comp[q] === main;
            if (!inLane && !viaFree) continue;
            const f = free.get(k)! + (viaFree ? 1 : 0);
            if (f > LINK_MAX / CELL) continue;
            const cq = at(q % nx, Math.floor(q / nx));
            // nicht zurück in die eigene Gasse
            if (dot(sub(cq, e), uo) < -1 && Math.abs(dot(sub(cq, e), n)) <= h + 0.5) continue;
            free.set(q, f);
            parent.set(q, k);
            q0.push(q);
          }
        }
        return false;
      };
      for (let t = 0; t <= steps; ) {
        if (!on[t]) { t++; continue; }
        let t1 = t;
        while (t1 + 1 <= steps && on[t1 + 1]) t1++;
        const s0 = t * CELL, s1 = t1 * CELL;
        if (s1 - s0 >= 2) {
          const o0 = open(add(a, mul(u, s0)), mul(u, -1)), o1 = open(add(a, mul(u, s1)), u);
          const ends = Number(o0) + Number(o1);
          if (ends < 2) {
            // Sackgasse: bis DEAD_END_MAX_M ab dem Anschluss zulässig (Nutzer 30.11.2026); Plätze weiter hinten zählen als
            // Sackgassenplätze und werden aus dem Layout genommen (`far`). Ohne jeden Anschluss: alle Plätze
            const from = ends === 0 ? null : o0 ? s0 : s1;
            let any = false;
            fronts.forEach((f, i) => {
              const al = dot(sub(f, a), u), pe = Math.abs(dot(sub(f, a), n));
              if (!(al >= s0 - 1.5 && al <= s1 + 1.5 && pe <= h + 0.5)) return;
              any = true;
              if (from === null || Math.abs(al - from) > DEAD_END_MAX_M) { deadSpots.add(i); far.add(i); }
            });
            if (any) {
              aisles++;
              longest = Math.max(longest, s1 - s0);
            }
          }
        }
        t = t1 + 1;
      }
    }
    return { aisles, spots: deadSpots.size, links, far, longest };
  };
  return { filter, deadEnds };
}

/**
 * Bleiben alle Stellplätze eines Layouts erreichbar, wenn zusätzliche Hindernisse (Nebenräume) dazukommen? Liefert die
 * erreichbaren. Für die Nebenraumzone (basement.ts): Räume dürfen nur dorthin, wo sie keine Fahrgasse unterbrechen.
 */
export function reachableWith(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, extra: V[][], spots: V[][], oneWay = false): V[][] {
  const g = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, g.a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...extra.map((o) => ensureCCW(o))];
  return makeReach(P, solids, zones, (oneWay ? g.oneWay : g.twoWay) / 2).filter(spots, aisleDepth(props));
}

/**
 * Sackgassen eines fertigen Layouts (Prüfung, Nutzer 30.11.2026): Zahl der Sackgassen, längste (m) und Plätze, die weiter als
 * DEAD_END_MAX_M hinter dem letzten Anschluss liegen (müssen 0 sein).
 */
export function garageDeadEnds(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, l: GarageLayout, obstacles: V[][] = []): { aisles: number; longest: number; far: number } {
  const g = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, g.a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.map((o) => ensureCCW(o))];
  const oneWay = !!l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90');
  const d = makeReach(P, solids, zones, (oneWay ? g.oneWay : g.twoWay) / 2).deadEnds(l.spots, l.lines ?? [], l.drives ?? []);
  return { aisles: d.aisles, longest: d.longest, far: d.far.size };
}

/**
 * Plätze hinter DEAD_END_MAX_M entfernen, nachdem Hindernisse dazugekommen sind (1. UG mit Nebenräumen, 30.11.2026: ein Kellerraum
 * schloss eine Schleife – die Gasse dahinter wurde zur langen Sackgasse)
 */
export function trimDeadEnds(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, l: GarageLayout, obstacles: V[][] = []): GarageLayout {
  if (!l.lines?.length) return l;
  const g = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, g.a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.map((o) => ensureCCW(o))];
  const oneWay = !!l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90');
  const reach = makeReach(P, solids, zones, (oneWay ? g.oneWay : g.twoWay) / 2);
  let spots = l.spots;
  for (let i = 0; i < 3; i++) {
    const d = reach.deadEnds(spots, l.lines, l.drives ?? []);
    if (!d.far.size) break;
    spots = trimFar(spots, d.far);
  }
  return spots === l.spots ? l : { ...l, spots };
}

/** nötige Fahrgassentiefe je Stellplatz nach der Garagenverordnung: aus seiner Form (senkrecht: Mindestmaß zur Breite; schräg: nach Winkel) */
function aisleDepth(props: GarageProps): (s: V[]) => number {
  const g = gp(props);
  const fa = g.legal90;
  return (s) => {
    const u = norm(sub(s[1], s[0]));
    const side = sub(s[3], s[0]);
    const along = Math.abs(dot(u, side));
    const deep = Math.abs(cross(u, side));
    // Längsparker (GARAGE_PARALLEL): Front länger als die Tiefe – die Einbahngasse daneben genügt
    if (along < 0.05 && dist(s[0], s[1]) > 1.8 * deep) return g.angledAisle(0);
    if (along < 0.05) return fa;
    const ang = (Math.atan2(deep, along) * 180) / Math.PI;
    const near = ANGLED.find((x) => Math.abs(x.angle - ang) < 6);
    return near ? g.angledAisle(near.angle) : fa;
  };
}

/** Schrägaufstellung wie beim ebenerdigen Parken (parking.ts PARKING_ANGLES): Tiefe der Reihe und Einbahn-Fahrgasse je Winkel */
const ANGLED = PARKING_ANGLES.filter((x) => x.spotAngle < 90 && x.spotAngle >= 45).map((x) => ({ angle: x.spotAngle, depth: x.spotDepth, aisle: x.minAisleWidth }));

/**
 * layout of one garage level (all in one frame): the better of the ring layout (`garageLayoutRing`) and the grid layout –
 * wall rows plus double rows over the whole inner area in two directions and several shifts, every spot checked for a
 * drivable way from the ramp (`makeReach`). Next to a core the aisle may narrow to the legal minimum for the spot width.
 * @param obstacles further convex rectangles on this level, treated like cores – the cellar zone of the 1st basement
 */
export function garageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][] = []): GarageLayout {
  // dieselbe Garage wird beim Planen mehrfach gerechnet (Rampensuche, Größenwahl, Nebenraumzone, Statistik): Ergebnis merken
  const r3 = (q: V[]) => q.map((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000)]);
  const key = JSON.stringify([r3(outline), cores.map(r3), ramp ? r3(ramp) : null, props.spotWidth, props.spotDepth, props.aisleWidth, props.arrangement ?? null, props.land ?? null, !!props.noSplit, !!props.linkFirst, (props.access ?? []).map(r3), obstacles.map(r3), props.hint ?? null, props.maxSpotsPerRow ?? null, props.grid ?? null, props.spotAngle ?? null]);
  const hit = layoutMemo.get(key);
  if (hit) return hit;
  const res0 = computeGarageLayout(outline, cores, ramp, props, obstacles);
  // ein Stellplatzwinkel je Geschoss; bis an die Wand verlängert werden die Plätze erst nach den Nebenräumen (basement.ts)
  const res = { ...res0, spots: oneOrientation(res0.spots) };
  if (layoutMemo.size >= 400) layoutMemo.delete(layoutMemo.keys().next().value!);
  layoutMemo.set(key, res);
  return res;
}
const layoutMemo = new Map<string, GarageLayout>();

/**
 * Streifen zwischen Stellplatz und Außenwand, der dem Stellplatz zugeschlagen wird: an der schmalsten Stelle höchstens WALL_GAP_MAX
 * (breitere Streifen taugen als Abstellraum), an schrägen Wänden an der breitesten höchstens WALL_GAP_SLANT
 */
export const WALL_GAP_MAX = 2.0;
export const WALL_GAP_SLANT = 3.0;

/**
 * Keine schmalen Reststreifen zwischen Außenwand und Stellplätzen (Nutzer 03.12.2026): liegt hinter oder neben einem Stellplatz bis
 * WALL_GAP_MAX freie Fläche bis zur Außenwand, reicht der Stellplatz bis an die Wand – an schrägen Wänden folgt seine Kante der Wand.
 * Die Front (Zufahrt) bleibt, wo sie ist; seitlich wächst der Platz nur, wenn die Wand die ganze Seite begleitet.
 */
/**
 * Ein Stellplatzwinkel je Geschoss (Nutzer 03.12.2026: „nur den Winkel der Stellplätze – 90° können längs und quer angeordnet
 * werden“): es bleiben die Plätze des Winkels mit den meisten Plätzen, gleich in welcher Richtung; Längsparker als punktuelle
 * Ergänzung neben den Gassen (Nutzer 02.12.2026) bleiben.
 */
function oneOrientation(spots: V[][]): V[][] {
  if (spots.length < 2) return spots;
  const kind = (sp: V[]): string => {
    const f = sub(sp[1]!, sp[0]!), d = sub(sp[3]!, sp[0]!);
    const c = Math.abs(dot(norm(f), norm(d)));
    if (c < 0.05 && Math.hypot(f.x, f.y) > 1.8 * Math.hypot(d.x, d.y)) return 'L';
    return String(Math.round((Math.acos(Math.min(1, c)) * 180) / Math.PI / 5) * 5);
  };
  const ks = spots.map(kind);
  const n = new Map<string, number>();
  for (const k of ks) if (k !== 'L') n.set(k, (n.get(k) ?? 0) + 1);
  const best = [...n.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  return best ? spots.filter((_, i) => ks[i] === best || ks[i] === 'L') : spots;
}

export function spotsToWalls(spots: V[][], P: V[], blockers: V[][]): V[][] {
  const inPoly = (p: V, q: V[]) => {
    let r = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const u = q[i]!, v = q[j]!;
      if (u.y > p.y !== v.y > p.y && p.x < ((v.x - u.x) * (p.y - u.y)) / (v.y - u.y) + u.x) r = !r;
    }
    return r;
  };
  const out = spots.map((sp) => [...sp]);
  out.forEach((sp, k) => {
    if (sp.length !== 4) return;
    // Längsparker (6 × 2 m) bleiben, wie sie sind
    const f0 = dist(sp[0]!, sp[1]!), d0 = dist(sp[0]!, sp[3]!);
    if (Math.abs(dot(norm(sub(sp[1]!, sp[0]!)), norm(sub(sp[3]!, sp[0]!)))) < 0.05 && f0 > 1.8 * d0) return;
    const others = [...blockers, ...out.filter((_, j) => j !== k)];
    const free = (p: V) => inPoly(p, P) && !others.some((q) => inPoly(p, q));
    /** Kante a–b (Ecken ia, ib) in Richtung d bis an die Wand schieben, wenn der Abstand überall ≤ WALL_GAP_MAX ist */
    const push = (ia: number, ib: number, d: V, even = false) => {
      const a = sp[ia]!, b = sp[ib]!;
      // bis an die Außenwand, einen Kern oder die Rampe (was zuerst kommt)
      // nur bis an die Außenwand (Nutzer 03.12.2026: „Restschtreifen zwischen Außenwand und Stellplätzen“); liegt davor etwas anderes
      // (Kern, Raum, Gasse, Platz), bleibt der Platz, wie er ist
      const hit = (q: V) => {
        const w = rayCast(q, d, P);
        return others.some((k) => k.length >= 3 && rayCast(q, d, k) < w - 1e-6) ? Infinity : w;
      };
      const ha = hit(a), hb = hit(b), hm = hit(mul(add(a, b), 0.5));
      const hs = [ha, hb, hm];
      if (!hs.every((h) => h > 0.02 && h <= WALL_GAP_SLANT) || Math.min(...hs) > WALL_GAP_MAX) return;
      // dazwischen nichts als freie Fläche (kein Kern, Raum, Platz, keine Rampe)
      for (const t of [0.15, 0.5, 0.85]) {
        const q = add(a, mul(sub(b, a), t));
        const h = hit(q);
        if (!(h <= WALL_GAP_SLANT) || !free(add(q, mul(d, h / 2)))) return;
      }
      // schräg nur an der Außenwand (Trapez); an Kernen, Räumen, Gassen parallel – sonst Zacken in den Nachbarflächen
      const wall = Math.abs(ha - rayCast(a, d, P)) < 1e-6 && Math.abs(hb - rayCast(b, d, P)) < 1e-6;
      const flat = even || !wall;
      const ea = flat ? Math.min(ha, hb) : ha, eb = flat ? Math.min(ha, hb) : hb;
      const na = add(a, mul(d, ea)), nb = add(b, mul(d, eb));
      const cand = sp.map((p, i) => (i === ia ? na : i === ib ? nb : p));
      // streifende Strahlen an Kernecken: das verlängerte Rechteck darf nichts schneiden
      if (!polygonInside(cand, P, 0.02) || others.some((q) => q.length >= 3 && convexOverlap(cand, q, 0.02))) return;
      sp[ia] = na;
      sp[ib] = nb;
    };
    const back = norm(sub(sp[3]!, sp[0]!));
    // nur senkrechte Plätze (Rechtecke): ein längs seiner Achse verlängerter Schrägplatz hinterließ Zacken in den Nachbarflächen
    if (Math.abs(dot(norm(sub(sp[1]!, sp[0]!)), back)) >= 0.02) return;
    push(3, 2, back);
    const side = norm(sub(sp[0]!, sp[1]!));
    // seitlich: die Front verschiebt sich mit (Breite wächst), Rückseite ebenso
    // seitlich nur senkrechte Plätze und parallel (beide Ecken gleich weit): ein schief verlängerter Schrägplatz gälte sonst als
    // Platz anderen Winkels mit anderer Gassentiefe (Prüfstand 03.12.2026: 18 Plätze hinter Sackgassen)
    push(0, 3, side, true);
    push(1, 2, mul(side, -1), true);
  });
  return out;
}

function computeGarageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][]): GarageLayout {
  const ctx = rowContext(outline, cores, ramp, props, obstacles);
  const want = props.arrangement ? GARAGE_ARRANGEMENTS.find((x) => x.key === props.arrangement) : undefined;
  if (want) {
    const r0 = arrangementBest(ctx, want);
    const r = r0;
    const linkedW = rampLinked(ctx.zones, r.drives, ctx.a);
    return clearAisles(ctx, { spots: trimFar(r.spots, r.dead.far), perimeterLines: [], rampZones: ctx.zones, arrangement: want.key, frame: r.frame, grid: { frame: r.frame, phase: r.opt.phase ?? 0, pitch: r.spec.pitch }, drives: [...r.drives, ...(r.dead.links ?? [])], lines: r.lines, deadEnds: r.dead.aisles, deadEndSpots: 0, coresInAisles: r.coreHits, ...(linkedW !== undefined ? { rampLinked: linkedW } : {}) });
  }
  // Automatisch: jede Aufstellung grob, die drei besten fein (Quergassen, Endreihen, Reihen an Kernen); das Ringlayout als
  // Rückfall für verwinkelte Umrisse. Bei fast gleicher Zahl gelten längs vor quer und senkrecht vor schräg (durchgehende
  // Fahrgassen längs der langen Seite, Gegenverkehr ohne Einbahnregelung – Nutzer 20.11.2026).
  const weight = (k: GarageArrangement, n: number) => n * (1 + (k.dir === 'long' ? 0.03 : 0) + (k.angle === 90 ? 0.02 : 0));
  // Vorauswahl (22.11.2026): die Musterzahl je Aufstellung (ohne Erreichbarkeit) ist billig; die volle grobe Stufe nur für die vier
  // besten und die angedeutete (`hint`: Gewinner der Größenwahl bzw. der letzten Planung)
  const patternOf = (k: GarageArrangement) => Math.max(0, ...ctx.frames[k.dir].map((ang) => bestPattern(ctx, ang, specOf(ctx, k.angle))?.value ?? 0));
  // nur die Aufstellungen des gewählten Stellplatzwinkels (Nutzer 02.12.2026: dieselben Parameter wie das Parken-Tool)
  const allowed = anglesOf(props);
  const ranked = allowed.map((k) => ({ k, v: weight(k, patternOf(k)) })).sort((x, y) => y.v - x.v);
  const pool = ranked.filter((x, i) => i < 4 || x.k.key === props.hint).map((x) => x.k);
  const coarse = pool.map((k) => ({ k, r: arrangementCoarse(ctx, k) })).sort((x, y) => weight(y.k, scoreOf(y.r)) - weight(x.k, scoreOf(x.r)));
  let best: { k: GarageArrangement; r: RowResult } | null = null;
  // Anschluss der Rampe an eine Fahrgasse wiegt wie ein Kern in der Gasse (Nutzer 30.11.2026)
  // weitersuchen nach einer Aufstellung mit Anschluss: in der ganzen Garage immer, im Teilbereich nur auf Anfrage (splitLayout
  // vergleicht beide Fassungen im Ganzen – dort kann die Mündung auch über freie Fläche angeschlossen sein, Staging-Garage 9b23cf)
  const linkWanted = !props.access?.length || !!props.linkFirst;
  const linkPen = (r: RowResult) => (rampLinked(ctx.zones, r.drives, ctx.a) === false ? CORE_IN_AISLE : 0);
  for (const [i, c] of coarse.entries()) {
    // die drei besten; danach nur noch, solange keine an die Rampenmündung anschließt (30.11.2026, Staging-Garage b13864: der
    // Bereich mit der Rampe wählte eine Aufstellung ohne Anschluss – in der ganzen Garage war dann kein Platz erreichbar)
    if (i >= 3 && (!linkWanted || !best || !linkPen(best.r))) break;
    if (!c.r.spots.length) continue;
    const rf = arrangementFine(ctx, c.r);
    const r = rf;
    if (!best || weight(c.k, scoreOf(r) - linkPen(r)) > weight(best.k, scoreOf(best.r) - linkPen(best.r))) best = { k: c.k, r };
  }
  // noch ohne Anschluss: auch die Aufstellungen außerhalb der Vorauswahl
  if (linkWanted && best && linkPen(best.r) && !props.arrangement)
    for (const k of allowed.filter((x) => !pool.includes(x))) {
      const c = arrangementCoarse(ctx, k);
      if (!c.spots.length) continue;
      const rf = arrangementFine(ctx, c);
      const r = rf;
      if (weight(k, scoreOf(r) - linkPen(r)) > weight(best.k, scoreOf(best.r) - linkPen(best.r))) best = { k, r };
    }
  // das Ringlayout führt Fahrringe um die Kerne – Kerne stünden in Fahrgassen; nur als Rückfall ohne jedes Reihenmuster
  if (!best) {
    const ring = garageLayoutRing(outline, cores, ramp, props, obstacles);
    return { spots: ctx.reach.filter(ring.spots, ctx.depthOf), perimeterLines: ring.perimeterLines, rampZones: ctx.zones, arrangement: 'ring' };
  }
  const linked = rampLinked(ctx.zones, best.r.drives, ctx.a);
  const single: GarageLayout = { spots: trimFar(best.r.spots, best.r.dead.far), perimeterLines: [], rampZones: ctx.zones, arrangement: best.k.key, frame: best.r.frame, grid: { frame: best.r.frame, phase: best.r.opt.phase ?? 0, pitch: best.r.spec.pitch }, drives: [...best.r.drives, ...(best.r.dead.links ?? [])], lines: best.r.lines, deadEnds: best.r.dead.aisles, deadEndSpots: 0, coresInAisles: best.r.coreHits, ...(linked !== undefined ? { rampLinked: linked } : {}) };
  if (props.noSplit) return settleDeadEnds(ctx, clearAisles(ctx, single));
  // Teilung in zwei Bereiche nur, wenn sie mit einer Ausrichtung mehr Plätze bringt (Nutzer 03.12.2026)
  // beide Bereiche mit dem Winkel der ganzen Garage (ein Stellplatzwinkel je Geschoss)
  // ohne vorgegebenen Winkel: jeder Winkel einmal für beide Bereiche, der mit den meisten Plätzen gilt (80 × 60 m mit zehn Kernen:
  // 90° 17, 75° 64 Plätze)
  const angles = props.spotAngle ? [props.spotAngle] : [...new Set(allowed.map((k) => k.angle))];
  // Gassen frei von Kernen (Nutzer 03.12.2026): jede Variante erst geprüft, dann verglichen
  const single1 = clearAisles(ctx, single);
  let split = single1;
  for (const angle of angles) {
    const c0 = splitLayout(outline, cores, ramp, { ...props, spotAngle: angle }, obstacles, ctx, single);
    if (c0 === single) continue;
    const c = clearAisles(ctx, c0);
    if (layoutScore(c) > layoutScore(split)) split = c;
  }
  return settleDeadEnds(ctx, split);
}

/** Plätze an Sackgassen hinter DEAD_END_MAX_M (bzw. an Gassen ohne Anschluss) entfallen – die Sackgasse endet dort */
const trimFar = (spots: V[][], far: ReadonlySet<number> | undefined): V[][] => (far?.size ? spots.filter((_, i) => !far.has(i)) : spots);
/** nachkürzen, bis kein Platz mehr hinter DEAD_END_MAX_M liegt (nach dem Kürzen kann sich die Lage der Anschlüsse verschieben) */
/**
 * Fahrgassen frei von Kernen (Nutzer 03.12.2026: „Stellplätze nicht durch eine ausreichend breite Fahrgasse erschlossen“, „Einbahnverkehr
 * ist in Ordnung, solange die Fahrgassen durchgängig sind und nicht durch Kerne versperrt“): ein Platz, in dessen Gasse (volle Tiefe)
 * ein Kern oder Nebenraum ragt, entfällt; bei Schrägplätzen (Einbahngasse) muss die Gasse der ganzen Reihe samt Anschluss an beiden
 * Enden (eine Gassenbreite) frei sein, sonst entfällt die Reihe.
 */
function clearAisles(ctx: RowContext, l: GarageLayout): GarageLayout {
  const solids = ctx.solids;
  if (!solids.length || !l.spots.length) return l;
  const hits = (q: V[]) => solids.some((k) => convexOverlap(q, k, 0.1));
  const bad = new Set<V[]>();
  for (const s of l.spots) if (hits(frontAisle(s, ctx.depthOf(s)))) bad.add(s);
  // Reihen schräger Plätze: gleiche Gassenrichtung, Fronten auf einer Linie
  const angled = l.spots.filter((s) => !bad.has(s) && ctx.depthOf(s) < ctx.fa - 1e-6 && dist(s[0], s[1]) < 1.8 * Math.abs(cross(norm(sub(s[1], s[0])), sub(s[3], s[0]))));
  const rows = new Map<string, V[][]>();
  for (const s of angled) {
    const n = aisleDir(s);
    const key = `${Math.round(Math.atan2(n.y, n.x) * 100)}:${Math.round(dot(n, s[0]) * 5)}`;
    rows.set(key, [...(rows.get(key) ?? []), s]);
  }
  for (const row of rows.values()) {
    const n = aisleDir(row[0]!), u = { x: -n.y, y: n.x };
    // zusammenhängende Abschnitte der Reihe (Lücken bis eine Gassenbreite)
    const order = [...row].sort((x, y) => Math.min(dot(u, x[0]), dot(u, x[1])) - Math.min(dot(u, y[0]), dot(u, y[1])));
    let part: V[][] = [];
    const flush = () => {
      if (!part.length) return;
      const t0 = Math.min(...part.flatMap((s) => [dot(u, s[0]), dot(u, s[1])])) - ctx.a, t1 = Math.max(...part.flatMap((s) => [dot(u, s[0]), dot(u, s[1])])) + ctx.a;
      const d0 = dot(n, part[0]![0]), dep = ctx.depthOf(part[0]!);
      const at = (t: number, k: number): V => add(mul(u, t), mul(n, k));
      const lane = [at(t0, d0 + 0.05), at(t1, d0 + 0.05), at(t1, d0 + dep), at(t0, d0 + dep)];
      if (hits(lane)) for (const s of part) bad.add(s);
      part = [];
    };
    let last = -Infinity;
    for (const s of order) {
      const lo = Math.min(dot(u, s[0]), dot(u, s[1]));
      if (lo - last > ctx.a) flush();
      part.push(s);
      last = Math.max(last, dot(u, s[0]), dot(u, s[1]));
    }
    flush();
  }
  if (!bad.size) return l;
  const kept = l.spots.filter((s) => !bad.has(s));
  return { ...l, spots: kept };
}

function settleDeadEnds(ctx: RowContext, l: GarageLayout): GarageLayout {
  if (!l.lines?.length) return l;
  const oneWay = !!l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90');
  const reach = oneWay ? ctx.reach1 : ctx.reach;
  let spots = l.spots;
  for (let i = 0; i < 3; i++) {
    const d = reach.deadEnds(spots, l.lines, l.drives ?? []);
    if (!d.far.size) break;
    spots = trimFar(spots, d.far);
  }
  return spots === l.spots ? l : { ...l, spots };
}

/** Bewertung eines fertigen Layouts wie bei der Wahl der Aufstellung */
const layoutScore = (l: GarageLayout) => l.spots.length - DEAD_END_WEIGHT * (l.deadEndSpots ?? 0) - CORE_IN_AISLE * (l.coresInAisles ?? 0) - (l.rampLinked === false ? CORE_IN_AISLE : 0);
/** Gesamtwertung eines Layouts (Plätze, Sackgassen, Kerne in Gassen, Anschluss der Rampe) – für die Rampensuche */
export const garageLayoutScore = layoutScore;

/** Mündet die Rampe in eine Fahrfläche? Streifen von der Mündung (ramp[2]–ramp[3]) eine Gassenbreite weit in Fahrtrichtung */
export function rampLinked(zones: RampZones | null, drives: readonly V[][], aisle: number): boolean | undefined {
  if (!zones) return undefined;
  const strip = mouthStrip(zones, aisle);
  return drives.some((d) => convexOverlap(strip, d, 0.3));
}
/** Streifen hinter der Mündung (ramp[2]–ramp[3]) eine Gassenbreite lang, etwas schmaler als die Rampe */
export function mouthStrip(zones: RampZones, aisle: number): V[] {
  const r = zones.body;
  const a = mul(add(r[0]!, r[1]!), 0.5), b = mul(add(r[2]!, r[3]!), 0.5);
  const u = norm(sub(b, a));
  const half = mul(norm(sub(r[3]!, r[2]!)), dist(r[2]!, r[3]!) / 2 - 0.2);
  const m = add(b, mul(u, 0.2));
  const e = add(b, mul(u, aisle));
  return [sub(m, half), add(m, half), add(e, half), sub(e, half)];
}

/**
 * Zwei Bereiche mit eigener Aufstellung (Nutzerbefund 20.11.2026: Süden ohne Stellplätze, weil durchgehende Reihen die Kerne
 * des U-förmigen Hauses in den Gassen hätten): Schnitt quer zur langen Seite, dazwischen eine Quergasse in voller Breite; jeder
 * Bereich wählt seine Aufstellung selbst, geprüft wird das Ganze (Erreichbarkeit von der Rampe, Sackgassen). Nur, wenn die
 * Garage mit einer Aufstellung schlecht genutzt ist (unter 1 Platz je 40 m²).
 */
function splitLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][], ctx: RowContext, single: GarageLayout): GarageLayout {
  const P = ctx.P;
  const area = Math.abs(polygonArea(P));
  if (single.spots.length * 40 >= area) return single;
  const ang = mainAngle(P);
  const loc = P.map((p) => rotate(p, -ang));
  const x0 = Math.min(...loc.map((p) => p.x)), x1 = Math.max(...loc.map((p) => p.x));
  const y0 = Math.min(...loc.map((p) => p.y)) - 1, y1 = Math.max(...loc.map((p) => p.y)) + 1;
  const L = x1 - x0;
  const a = ctx.a;
  const band = (xa: number, xb: number): V[] => [{ x: xa, y: y0 }, { x: xb, y: y0 }, { x: xb, y: y1 }, { x: xa, y: y1 }].map((p) => rotate(p, ang));
  const part = (xa: number, xb: number): V[] | null => {
    const r = safeClip('intersection', [toRing(P)], [[toRing(band(xa, xb))]]);
    const big = r.map((pg) => fromRing(pg[0])).sort((m, n) => Math.abs(polygonArea(n)) - Math.abs(polygonArea(m)))[0];
    return big && Math.abs(polygonArea(big)) > 100 ? ensureCCW(cleanRing(big)) : null;
  };
  // Zuordnung über den Mittelpunkt (30.11.2026): mit „irgendeine Ecke im Bereich“ kippte eine Rampe, deren Ecke genau auf der
  // Schnittkante lag, schon bei 0,4 mm Verschiebung in den anderen Bereich (Staging-Garage 496ab0: 31 statt 17 Plätze)
  const inPart = (q: V[], poly: V[]) => polygonInside([mul(q.reduce((acc, p) => add(acc, p), { x: 0, y: 0 }), 1 / q.length)], poly, 0.01);
  // Kerne: jeder Bereich, in den der Kern hineinragt (Nutzer 02.12.2026: mit eigenem Winkel je Bereich lag sonst eine Gasse vor einem
  // Kern des Nachbarbereichs)
  const coreIn = (k: V[], Q: V[]) => inPart(k, Q) || safeClip('intersection', [toRing(Q)], [[toRing(k)]]).some((pg) => Math.abs(polygonArea(fromRing(pg[0]))) > 0.05);
  // jeder Bereich wählt seinen Winkel selbst (Nutzer 02.12.2026: „Winkel können je Abschnitt variieren“), außer ein Winkel ist
  // vorgegeben (props.spotAngle); Reihen gleichen Rahmens und Winkels stehen auf dem Raster der ganzen Garage (nicht versetzt)
  const sub = { ...props, arrangement: null, grid: single.grid ?? null, noSplit: true };
  let best = single;
  // Schnittlagen alle 2 m im mittleren Bereich; Lagen, deren Quergasse einen Kern oder die Rampe träfe, entfallen vorab. Jede Lage
  // wird erst grob gezählt (Musterzahl je Bereich); nur die zwei besten bekommen das volle Layout
  // (22.11.2026: vorher je Lage zwei volle Layouts – bei 100 m Länge 50 Stück, der größte Teil der Generierungszeit)
  type CutCand = { A: V[]; B: V[]; cutRing: V[][]; est: number };
  const cuts: CutCand[] = [];
  for (let xc = x0 + 0.25 * L; xc <= x0 + 0.75 * L; xc += 2) {
    const cut = band(xc - a / 2, xc + a / 2);
    // kein Kern und nicht die Rampe in der Quergasse
    if (cores.some((c) => convexOverlap(c, cut)) || (ramp && convexOverlap(ramp, cut))) continue;
    // jeder Bereich reicht bis über die Quergasse; sie bleibt frei und ist seine Zufahrt
    const A = part(x0 - 1, xc + a / 2), B = part(xc - a / 2, x1 + 1);
    if (!A || !B) continue;
    const cutRing = safeClip('intersection', [toRing(P)], [[toRing(cut)]]).map((pg) => fromRing(pg[0]));
    const quick = (Q: V[]) => {
      const c = rowContext(Q, cores.filter((k) => coreIn(k, Q)), ramp && inPart(ramp, Q) ? ramp : null, { ...sub, access: cutRing }, obstacles.filter((o) => inPart(o, Q)));
      // nur die Musterzahl je Rahmen (ohne Erreichbarkeit und gleichmäßige Raster) – genügt zum Ordnen der Lagen
      let n = 0;
      for (const k of anglesOf(props)) {
        const sp = specOf(c, k.angle);
        for (const ang of c.frames[k.dir]) n = Math.max(n, bestPattern(c, ang, sp)?.value ?? 0);
      }
      return n;
    };
    cuts.push({ A, B, cutRing, est: quick(A) + quick(B) });
  }
  cuts.sort((m, n) => n.est - m.est);
  for (const { A, B, cutRing } of cuts.slice(0, 2)) {
    const lay = (Q: V[], linkFirst = false) => garageLayout(Q, cores.filter((c) => coreIn(c, Q)), ramp && inPart(ramp, Q) ? ramp : null, { ...sub, access: cutRing, linkFirst }, obstacles.filter((o) => inPart(o, Q)));
    const variants: [GarageLayout, GarageLayout][] = [[lay(A), lay(B)]];
    // Bereich mit Rampe ohne Anschluss an die Mündung: zusätzlich die beste Aufstellung mit Anschluss (Staging-Garage b13864)
    const [a0, b0] = variants[0]!;
    if (a0.rampLinked === false) variants.push([lay(A, true), b0]);
    if (b0.rampLinked === false) variants.push([a0, lay(B, true)]);
    for (const [la, lb] of variants) {
      const oneWay = [la, lb].some((l) => l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90'));
      const reach = oneWay ? ctx.reach1 : ctx.reach;
      const kept = reach.filter([...la.spots, ...lb.spots], ctx.depthOf);
      const drives = [...(la.drives ?? []), ...(lb.drives ?? []), ...cutRing];
      const lines = [...(la.lines ?? []), ...(lb.lines ?? [])];
      const dead = reach.deadEnds(kept, lines, drives);
      const cand: GarageLayout = {
        spots: trimFar(kept, dead.far),
        perimeterLines: [],
        rampZones: ctx.zones,
        arrangement: `${la.arrangement}+${lb.arrangement}`,
        frame: Math.abs(polygonArea(A)) >= Math.abs(polygonArea(B)) ? la.frame : lb.frame,
        ...(single.grid ? { grid: single.grid } : {}),
        drives: [...drives, ...dead.links],
        lines,
        deadEnds: dead.aisles,
        deadEndSpots: 0,
        // mit den Verbindungsgassen (dead.links), die Sackgassen schließen – auch zur Mündung (Staging-Garage b13864)
        // angeschlossen auch, wenn die Mündung in freie Fahrfläche führt und von ihr aus Plätze erreichbar sind (kein Platz im
        // Mündungsstreifen): die Gassen der Teilbereiche enden sonst knapp davor (Staging-Garage b13864: 10 statt 46 Plätze)
        ...(ctx.zones ? { rampLinked: rampLinked(ctx.zones, [...drives, ...dead.links], ctx.a)! || (kept.length > 0 && !kept.some((q) => convexOverlap(q, mouthStrip(ctx.zones!, ctx.a), 0.05))) } : {}),
        coresInAisles: (la.coresInAisles ?? 0) + (lb.coresInAisles ?? 0),
      };
      // gilt, sobald es mehr bringt als eine Aufstellung (verteilt die Plätze auf die ganze Garage)
      if (layoutScore(cand) > layoutScore(best) + (best === single ? 0 : 0.5)) best = cand;
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------------------------
// Aufstellungen (Nutzer 20.11.2026, Dok. 63): Stellplätze senkrecht oder schräg (75°, 60°, 45°), Fahrgassen längs oder quer
// zur langen Seite. Je Aufstellung wird ein Reihenmuster quer zu den Gassen verschoben und gedreht – Randreihe, Gasse,
// Doppelreihen, Gasse, Randreihe; jede Richtung einer langen (bzw. kurzen) Kante ist ein eigener Rahmen, so passen die
// Reihen auch an schiefe Grenzen. Was das Muster nicht füllt, bleibt am Rand als Streifen (Nebenräume, basement.ts). Innere
// Reihen enden vor einer Quergasse an der Wand; dahinter können Endreihen an der Querwand stehen. Ein zweiter Durchgang
// setzt Reihen an Wänden und Kernen, wo noch eine freie Gasse davor liegt. Gültig ist nur, was von der Rampe aus erreichbar ist
// (makeReach). Schräge Reihen: Einbahngassen, abwechselnde Fahrtrichtung (Schleife über die Quergassen).
// ------------------------------------------------------------------------------------------------------------------
export type GarageAngle = 90 | 75 | 60 | 45;
export type GarageDir = 'long' | 'cross';
export interface GarageArrangement {
  key: string;
  angle: GarageAngle;
  dir: GarageDir;
}
export const GARAGE_ARRANGEMENTS: GarageArrangement[] = ([90, 75, 60, 45] as const).flatMap((angle) => (['long', 'cross'] as const).map((dir) => ({ key: `${angle}-${dir}`, angle, dir })));
/** Aufstellungen, unter denen „Automatisch“ wählt: die des Stellplatzwinkels (props.spotAngle), sonst alle */
const anglesOf = (props: GarageProps): GarageArrangement[] => {
  const own = GARAGE_ARRANGEMENTS.filter((k) => k.angle === props.spotAngle);
  return own.length ? own : GARAGE_ARRANGEMENTS;
};

interface RowSpec {
  angle: number;
  depth: number;
  aisle: number;
  pitch: number;
  slant: number;
}
interface LB {
  poly: V[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
const lbOf = (poly: V[]): LB => ({ poly, x0: Math.min(...poly.map((p) => p.x)), x1: Math.max(...poly.map((p) => p.x)), y0: Math.min(...poly.map((p) => p.y)), y1: Math.max(...poly.map((p) => p.y)) });
type Iv = [number, number];

function ivIntersect(a: Iv[], b: Iv[]): Iv[] {
  const out: Iv[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]), hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) out.push([lo, hi]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}
/** x-Intervalle, in denen das Band ya…yb ganz im Polygon liegt (Abtastung an den Bandkanten und allen Ecken dazwischen) */
/** bandIv je Rahmen gemerkt – das Reihenmuster fragt dieselben Bänder für jede Aufstellung und Lage wieder ab (22.11.2026) */
function bandOf(ctx: RowContext, ang: number, PL: V[], ya: number, yb: number): Iv[] {
  let m = ctx.bands.get(ang);
  if (!m) ctx.bands.set(ang, (m = new Map()));
  const key = Math.round(ya * 1000) * 1e7 + Math.round(yb * 1000);
  let iv = m.get(key);
  if (!iv) m.set(key, (iv = bandIv(PL, ya, yb)));
  return iv;
}
function bandIv(PL: V[], ya: number, yb: number): Iv[] {
  const ys = [ya + 1e-3, yb - 1e-3];
  for (const p of PL) if (p.y > ya + 1e-3 && p.y < yb - 1e-3) ys.push(p.y);
  let iv = scanline(PL, ys[0]);
  for (let i = 1; i < ys.length && iv.length; i++) iv = ivIntersect(iv, scanline(PL, ys[i]));
  return iv;
}
interface Piece {
  a: number;
  b: number;
  wa: boolean;
  wb: boolean;
}
function cutPieces(iv: Iv[], blocks: Iv[]): Piece[] {
  let ps: Piece[] = iv.map(([a, b]) => ({ a, b, wa: true, wb: true }));
  for (const [c0, c1] of blocks) {
    const next: Piece[] = [];
    for (const p of ps) {
      if (c1 <= p.a || c0 >= p.b) { next.push(p); continue; }
      if (c0 > p.a) next.push({ a: p.a, b: c0, wa: p.wa, wb: false });
      if (c1 < p.b) next.push({ a: c1, b: p.b, wa: false, wb: p.wb });
    }
    ps = next;
  }
  return ps;
}

interface RowContext {
  P: V[];
  w: number;
  d: number;
  a: number;
  fa: number;
  solids: V[][];
  zones: RampZones | null;
  /** Erreichbarkeit mit Durchfahrten für Gegenverkehr (senkrechte Aufstellung, Ringlayout) */
  reach: Reach;
  /** … und einspurig (Schrägaufstellung mit Einbahngassen) */
  reach1: Reach;
  depthOf: (s: V[]) => number;
  angledAisle: (angle: number) => number;
  /** Rahmen (Grad) je Richtung */
  frames: Record<GarageDir, number[]>;
  /** Zufahrtsflächen eines Teilbereichs (splitLayout) */
  access: V[][];
  /** Kerne (Treppenhäuser, Aufzüge) – die ersten `coreCount` der Sperrflächen */
  coreCount: number;
  local: Map<number, { PL: V[]; rowB: LB[]; aisleB: LB[]; coreB: LB[]; rampB: (LB & { parallel: boolean }) | null; mouthB: LB | null }>;
  bands: Map<number, Map<number, Iv[]>>;
  patterns: Map<string, { value: number; opt: PatternOpt } | null>;
  /** höchstens so viele Plätze am Stück je Reihe (Infinity = ohne Grenze) */
  maxRow: number;
  /** vorgegebenes Raster (Teilbereich der ganzen Garage) */
  grid: { frame: number; phase: number; pitch?: number } | null;
}
function rowContext(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][]): RowContext {
  const g = gp(props);
  const { w, d, a } = g;
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.filter((o) => o.length >= 3).map((o) => ensureCCW(o))];
  const fa = g.legal90;
  // Rahmen: die Richtung jeder langen Kante (längs) und jeder kurzen (quer), dazu die Hauptrichtung und ihre Senkrechte
  const base = mainAngle(P);
  const diff = (x: number, y: number) => { const t = (((x - y) % 180) + 180) % 180; return Math.min(t, 180 - t); };
  const edges = P.map((p, i) => ({ p, q: P[(i + 1) % P.length] })).map(({ p, q }) => ({ len: dist(p, q), ang: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI })).filter((e) => e.len >= 8).sort((x, y) => y.len - x.len);
  const pick = (list: number[]) => {
    const out: number[] = [];
    for (const x of list) if (!out.some((y) => diff(x, y) < 1)) out.push(x);
    return out.slice(0, 3);
  };
  const frames: Record<GarageDir, number[]> = {
    long: pick([base, ...edges.filter((e) => diff(e.ang, base) <= 30).map((e) => e.ang)]),
    cross: pick([base + 90, ...edges.filter((e) => diff(e.ang, base) >= 60).map((e) => e.ang)]),
  };
  // Erreichbarkeit erst bei Bedarf aufbauen (die einspurige nur bei Schrägaufstellung) – 22.11.2026
  let reach: Reach | null = null;
  let reach1: Reach | null = null;
  return { P, w, d, a, fa, solids, zones, get reach() { return (reach ??= makeReach(P, solids, zones, g.twoWay / 2, props.access ?? [])); }, get reach1() { return (reach1 ??= makeReach(P, solids, zones, g.oneWay / 2, props.access ?? [])); }, access: props.access ?? [], depthOf: aisleDepth(props), angledAisle: g.angledAisle, frames, coreCount: cores.length, local: new Map(), bands: new Map(), patterns: new Map(), maxRow: props.maxSpotsPerRow && props.maxSpotsPerRow >= 1 ? Math.floor(props.maxSpotsPerRow) : Infinity, grid: props.grid ?? null };
}
function frameLocal(ctx: RowContext, ang: number) {
  let l = ctx.local.get(ang);
  if (!l) {
    const r = (q: V[]) => q.map((p) => rotate(p, -ang));
    const ramp = [...(ctx.zones ? [ctx.zones.occupied, ...ctx.zones.maneuvering, ctx.zones.body] : []), ...ctx.access];
    // Rampenkörper im Rahmen: eine Fahrgasse darf ihn nicht queren (Nutzer 30.11.2026); liegt die Rampe in Verlängerung der Gasse
    // (parallel, nicht breiter als die Gasse), endet die Gasse an ihr
    const body = ctx.zones ? r(ctx.zones.body) : null;
    const rampB = body ? { ...lbOf(body), parallel: Math.abs(norm(sub(add(body[2]!, body[3]!), add(body[0]!, body[1]!))).x) > 0.9 } : null;
    // Spur hinter der Mündung (eine Gassenbreite): eine Gasse, die sie trifft, schließt die Rampe an (Nutzer 30.11.2026)
    const ms = ctx.zones ? mouthStrip(ctx.zones, ctx.a) : null;
    const mouthB = ms ? lbOf(r(ms)) : null;
    l = { PL: r(ctx.P), rowB: [...ctx.solids, ...ramp].map((q) => lbOf(r(q))), aisleB: [...ctx.solids, ...(ctx.zones ? [ctx.zones.body] : [])].map((q) => lbOf(r(q))), coreB: ctx.solids.slice(0, ctx.coreCount).map((q) => lbOf(r(q))), rampB, mouthB };
    ctx.local.set(ang, l);
  }
  return l;
}
function specOf(ctx: RowContext, angle: number): RowSpec {
  if (angle === 90) return { angle, depth: ctx.d, aisle: ctx.a, pitch: ctx.w, slant: 0 };
  const x = ANGLED.find((q) => q.angle === angle)!;
  const rad = (angle * Math.PI) / 180;
  return { angle, depth: x.depth, aisle: ctx.angledAisle(angle), pitch: ctx.w / Math.sin(rad), slant: x.depth / Math.tan(rad) };
}

/** Element des Reihenmusters quer zu den Gassen: Gasse, Reihe mit Front nach oben (U) bzw. unten (D); `wall`: Randreihe außerhalb der äußeren Gassen */
interface Elem {
  t: 'A' | 'U' | 'D';
  y0: number;
  y1: number;
  wall?: boolean;
}
interface PatternOpt {
  elems: Elem[];
  trimLo: number;
  trimHi: number;
  /**
   * Lage des Stellplatzrasters längs der Reihen (lokales x, m): alle Reihen eines Rahmens stehen auf demselben Raster x = phase + k·pitch –
   * gegenüberliegende Reihen und Reihen hintereinander fluchten (Nutzer 02.12.2026: „Stellplätze nicht versetzt zueinander“). Fehlt
   * sie, wird nur gezählt (jede Reihe frei, für die Musterwahl).
   */
  phase?: number;
}
const rectL = (xa: number, xb: number, ya: number, yb: number): V[] => [{ x: xa, y: ya }, { x: xb, y: ya }, { x: xb, y: yb }, { x: xa, y: yb }];

/** Gasse, die die Spur hinter der Rampenmündung trifft: Bonus in der Musterwahl (einmal je Gasse; wiegt wie ein Kern in der Gasse) */
const MOUTH_LINK_BONUS = 25;
/** Kennung der Rampe in den Treffern einer Gasse (wiegt wie ein Kern in der Gasse) */
const RAMP_HIT = -1;
type RampLB = LB & { parallel: boolean };
/** Rampe in Verlängerung einer Gasse (ya…yb): parallel und quer ganz in der Gasse – die Gasse endet an ihr, statt sie zu queren */
const rampEndsAisle = (rb: RampLB, ya: number, yb: number) => rb.parallel && rb.y0 >= ya - 0.3 && rb.y1 <= yb + 0.3;
/** Rampe am Ende des Gassenabschnitts xa…xb (zur Wand hin): die Gasse endet an ihr wie an einer Wand */
const rampAtEnd = (rb: RampLB, xa: number, xb: number) => rb.x0 <= xa + 0.5 || rb.x1 >= xb - 0.5;
const rampTouches = (rb: RampLB | null, xa: number, xb: number, ya: number, yb: number): rb is RampLB =>
  !!rb && rb.x1 > xa + 0.05 && rb.x0 < xb - 0.05 && rb.y1 > ya + 0.05 && rb.y0 < yb - 0.05 && convexOverlap(rb.poly, rectL(xa, xb, ya, yb), 0.05);
/**
 * Gasse ya…yb über xa…xb quert den Rampenkörper (Nutzer 30.11.2026: „Die Fahrgasse darf nicht von einer Rampe gequert / blockiert
 * werden“). `aisleEnds` (Gassen längs des Musters): liegt die Rampe am Ende des Abschnitts oder in seiner Verlängerung, endet die
 * Gasse an ihr (wird gekürzt) – das ist kein Queren.
 */
function rampIn(rb: RampLB | null, xa: number, xb: number, ya: number, yb: number, into: Set<number>, aisleEnds = false): void {
  if (!rampTouches(rb, xa, xb, ya, yb)) return;
  if (aisleEnds && (rampEndsAisle(rb, ya, yb) || rampAtEnd(rb, xa, xb))) return;
  into.add(RAMP_HIT);
}

/** Kerne, die das lokale Rechteck berühren */
function coresIn(coreB: LB[], xa: number, xb: number, ya: number, yb: number, into: Set<number>, aisleEnds = false): void {
  // genau (schräg stehende Kerne): erst Hüllrechteck, dann Trennachsen
  coreB.forEach((c, i) => {
    if (!(c.x1 > xa + 0.05 && c.x0 < xb - 0.05 && c.y1 > ya + 0.05 && c.y0 < yb - 0.05 && convexOverlap(c.poly, rectL(xa, xb, ya, yb), 0.05))) return;
    // Gasse längs des Musters: ein Kern am Ende des Abschnitts (zur Wand hin) beendet die Gasse wie eine Wand (Nutzerskizze 30.11.2026)
    if (aisleEnds && (c.x0 <= xa + 0.5 || c.x1 >= xb - 0.5)) return;
    into.add(i);
  });
}
/** Stücke einer Gasse xa…xb (Band ya…yb) ohne die Kerne und die Rampe an ihren Enden */
function aisleParts(coreB: LB[], rampB: RampLB | null, xa: number, xb: number, ya: number, yb: number): [number, number][] {
  const cuts: [number, number][] = [];
  for (const c of coreB) if (c.x1 > xa + 0.05 && c.x0 < xb - 0.05 && c.y1 > ya + 0.05 && c.y0 < yb - 0.05 && (c.x0 <= xa + 0.5 || c.x1 >= xb - 0.5) && convexOverlap(c.poly, rectL(xa, xb, ya, yb), 0.05)) cuts.push([c.x0, c.x1]);
  if (rampTouches(rampB, xa, xb, ya, yb) && (rampEndsAisle(rampB, ya, yb) || rampAtEnd(rampB, xa, xb))) cuts.push([rampB.x0, rampB.x1]);
  let parts: [number, number][] = [[xa, xb]];
  for (const [c0, c1] of cuts) parts = parts.flatMap(([p0, p1]) => [[p0, Math.min(p1, c0)], [Math.max(p0, c1), p1]] as [number, number][]).filter(([p0, p1]) => p1 - p0 >= 0.5);
  return parts;
}

/**
 * eine Reihe im Band ya…yb mit der Gasse ab…ab (lokal): Stücke zwischen Kernen und Rampe, an der Wand gekürzt (innere Reihe:
 * Quergasse), Stellplätze und Quergassen. `sign` gibt bei Schrägaufstellung die Fahrtrichtung der Gasse an.
 */
function rowFill(ctx: RowContext, ang: number, sp: RowSpec, ya: number, yb: number, up: boolean, ab: Iv, wall: boolean, trimLo: number, trimHi: number, sign: number, out: { spots: V[][]; drives: V[][] } | null, hits: Set<number>, phase?: number): number {
  const { PL, rowB, aisleB, coreB, rampB } = frameLocal(ctx, ang);
  const blocks = (list: LB[], y0: number, y1: number): Iv[] => list.filter((b) => b.y1 > y0 + 0.05 && b.y0 < y1 - 0.05).map((b) => [b.x0, b.x1] as Iv);
  const pieces = cutPieces(ivIntersect(bandOf(ctx, ang, PL, ya, yb), bandOf(ctx, ang, PL, ab[0], ab[1])), [...blocks(rowB, ya, yb), ...blocks(aisleB, ab[0], ab[1])].sort((p, q) => p[0] - q[0]));
  const ai = ab[1] - ab[0];
  const delta = sign * sp.slant;
  let n = 0;
  for (const p0 of pieces) {
    const p = { ...p0 };
    if (!wall) {
      // innere Reihe: an der Wand eine Quergasse (und ggf. Platz für eine Endreihe) frei lassen; kein Kern in der Quergasse
      if (p.wa) { p.a += trimLo; coresIn(coreB, p.a - ctx.a, p.a, ya - ai, yb + ai, hits); rampIn(rampB, p.a - ctx.a, p.a, ya - ai, yb + ai, hits); out?.drives.push(rectL(p.a - ctx.a, p.a, ya - ai, yb + ai)); }
      if (p.wb) { p.b -= trimHi; coresIn(coreB, p.b, p.b + ctx.a, ya - ai, yb + ai, hits); rampIn(rampB, p.b, p.b + ctx.a, ya - ai, yb + ai, hits); out?.drives.push(rectL(p.b, p.b + ctx.a, ya - ai, yb + ai)); }
    }
    const L = p.b - p.a;
    if (phase === undefined) {
      // nur zählen (Musterwahl): die Reihe frei im Stück, Lücken nach je maxRow Plätzen
      const m = Math.floor((L - sp.slant) / sp.pitch + 1e-6);
      if (m >= 1) n += Number.isFinite(ctx.maxRow) ? m - Math.floor(m / (ctx.maxRow + 1)) : m;
      continue;
    }
    // Plätze auf dem gemeinsamen Raster x = phase + k·pitch (Rahmen lokal); Front und Rücken (schräg) ganz im Stück
    const lo = p.a + (delta < 0 ? sp.slant : 0), hi = p.b - sp.pitch - (delta > 0 ? sp.slant : 0);
    const k0 = Math.ceil((lo - phase) / sp.pitch - 1e-6), k1 = Math.floor((hi - phase) / sp.pitch + 1e-6);
    const yf = up ? yb : ya, yk = up ? ya : yb;
    for (let k = k0; k <= k1; k++) {
      // Lücke nach je maxRow Plätzen – am Raster, so fluchten die Lücken aller Reihen
      if (Number.isFinite(ctx.maxRow) && ((k % (ctx.maxRow + 1)) + ctx.maxRow + 1) % (ctx.maxRow + 1) === ctx.maxRow) continue;
      n++;
      if (!out) continue;
      const x = phase + k * sp.pitch;
      out.spots.push([{ x, y: yf }, { x: x + sp.pitch, y: yf }, { x: x + sp.pitch + delta, y: yk }, { x: x + delta, y: yk }]);
    }
  }
  return n;
}

/** ein Reihenmuster im Rahmen `ang`: Stellplätze, Fahrflächen, Gassenmittellinien (Welt) und Kerne in Gassen */
function rowPattern(ctx: RowContext, ang: number, sp: RowSpec, o: PatternOpt, countOnly: boolean): { n: number; spots: V[][]; drives: V[][]; lines: AisleLine[]; coreHits: number } {
  const { PL, coreB, rampB } = frameLocal(ctx, ang);
  const hits = new Set<number>();
  const out = countOnly ? null : { spots: [] as V[][], drives: [] as V[][] };
  const aisleIdx = new Map<Elem, number>();
  o.elems.filter((e) => e.t === 'A').forEach((e, i) => aisleIdx.set(e, i));
  let n = 0;
  o.elems.forEach((e, i) => {
    if (e.t === 'A') return;
    const a = e.t === 'U' ? o.elems[i + 1] : o.elems[i - 1];
    if (!a || a.t !== 'A') return;
    const sign = (aisleIdx.get(a) ?? 0) % 2 === 0 ? 1 : -1;
    n += rowFill(ctx, ang, sp, e.y0, e.y1, e.t === 'U', [a.y0, a.y1], !!e.wall, o.trimLo, o.trimHi, sign, out, hits, o.phase ?? (out ? 0 : undefined));
  });
  const lines: AisleLine[] = [];
  for (const e of o.elems) {
    if (e.t !== 'A') continue;
    for (const [xa0, xb0] of scanline(PL, (e.y0 + e.y1) / 2)) {
      coresIn(coreB, xa0, xb0, e.y0, e.y1, hits, true);
      rampIn(rampB, xa0, xb0, e.y0, e.y1, hits, true);
      if (countOnly) continue;
      // Rampe bzw. Kern am Ende des Abschnitts oder Rampe in Verlängerung der Gasse: die Gasse endet dort wie an einer Wand
      for (const [xa, xb] of aisleParts(coreB, rampB, xa0, xb0, e.y0, e.y1)) {
        out!.drives.push(rectL(xa, xb, e.y0, e.y1));
        lines.push({ a: rotate({ x: xa, y: (e.y0 + e.y1) / 2 }, ang), b: rotate({ x: xb, y: (e.y0 + e.y1) / 2 }, ang), h: (e.y1 - e.y0) / 2 });
      }
    }
  }
  const toW = (q: V[]) => q.map((p) => rotate(p, ang));
  return { n, spots: out ? out.spots.map(toW) : [], drives: out ? out.drives.map(toW) : [], lines, coreHits: hits.size };
}

/**
 * bestes Reihenmuster quer zu den Gassen (dynamische Programmierung im 0,25-m-Raster): Randreihe, Gassen (Mindestbreite, bis
 * 1 m breiter), Doppelreihen und freie Streifen (Nebenräume) in beliebiger Folge. Gewertet werden die Stellplätze; eine Gasse
 * oder Quergasse, in der ein Kern steht, wiegt schwerer als jede Platzzahl (Nutzer 20.11.2026).
 */
function bestPattern(ctx: RowContext, ang: number, sp: RowSpec, bonus = true): { value: number; opt: PatternOpt } | null {
  // je Rahmen und Aufstellung gemerkt: Vorauswahl, grobe Stufe und Teilung fragen dasselbe Muster ab (22.11.2026)
  const mk = `${ang}|${sp.angle}|${bonus ? 1 : 0}`;
  if (ctx.patterns.has(mk)) return ctx.patterns.get(mk)!;
  const r = bestPattern0(ctx, ang, sp, bonus);
  ctx.patterns.set(mk, r);
  return r;
}
function bestPattern0(ctx: RowContext, ang: number, sp: RowSpec, bonus = true): { value: number; opt: PatternOpt } | null {
  const { PL, coreB, rampB, mouthB } = frameLocal(ctx, ang);
  const step = 0.25;
  const y0 = Math.min(...PL.map((p) => p.y));
  const N = Math.floor((Math.max(...PL.map((p) => p.y)) - y0) / step + 1e-6);
  const nd = Math.ceil(sp.depth / step - 1e-6), na = Math.ceil(sp.aisle / step - 1e-6);
  const widths = [na, na + 2, na + 4];
  const Y = (p: number) => y0 + p * step;
  const memoRow = new Map<number, number>();
  // Reihe ab p: up/down, Randreihe/innere; die Gasse davor mit Mindestbreite
  const rowVal = (p: number, up: boolean, wall: boolean) => {
    const key = p * 4 + (up ? 2 : 0) + (wall ? 1 : 0);
    let v = memoRow.get(key);
    if (v === undefined) {
      const ya = Y(p), yb = Y(p + nd);
      const hits = new Set<number>();
      const n = rowFill(ctx, ang, sp, ya, yb, up, up ? [yb, yb + sp.aisle] : [ya - sp.aisle, ya], wall, ctx.a, ctx.a, 1, null, hits);
      v = n - CORE_IN_AISLE * hits.size;
      memoRow.set(key, v);
    }
    return v;
  };
  const aisleVal = (p: number, k: number) => {
    const hits = new Set<number>();
    let link = 0;
    for (const [xa, xb] of scanline(PL, Y(p + k / 2))) {
      coresIn(coreB, xa, xb, Y(p), Y(p + k), hits, true);
      rampIn(rampB, xa, xb, Y(p), Y(p + k), hits, true);
      if (bonus && mouthB && mouthB.x1 > xa + 0.3 && mouthB.x0 < xb - 0.3 && mouthB.y1 > Y(p) + 0.3 && mouthB.y0 < Y(p + k) - 0.3 && convexOverlap(mouthB.poly, rectL(xa, xb, Y(p), Y(p + k)), 0.3)) link = MOUTH_LINK_BONUS;
    }
    return -CORE_IN_AISLE * hits.size + link;
  };
  // Zustände: 0 vor der ersten Gasse, 1 nach Randreihe (Gasse muss folgen), 2 nach Gasse, 3 Rücken frei (nach innerer D-Reihe
  // oder Streifen nach Gasse), 4 nach innerer U-Reihe (Gasse muss folgen), 5 abgeschlossen (nach Randreihe D)
  const S = 6;
  const val = new Float64Array((N + 1) * S).fill(-Infinity);
  const from = new Int32Array((N + 1) * S).fill(-1);
  const what = new Array<Elem | null>((N + 1) * S).fill(null);
  val[0] = 0;
  const go = (p: number, s: number, q: number, t: number, v: number, e: Elem | null) => {
    if (q > N) return;
    const k = q * S + t;
    const nv = val[p * S + s] + v;
    if (nv > val[k] + 1e-9) { val[k] = nv; from[k] = p * S + s; what[k] = e; }
  };
  for (let p = 0; p <= N; p++)
    for (let s = 0; s < S; s++) {
      if (val[p * S + s] === -Infinity) continue;
      const strip = (t: number) => go(p, s, p + 1, t, 0, null);
      const aisle = (t: number) => { for (const k of widths) go(p, s, p + k, t, aisleVal(p, k), { t: 'A', y0: Y(p), y1: Y(p + k) }); };
      const row = (up: boolean, wall: boolean, t: number) => go(p, s, p + nd, t, rowVal(p, up, wall), { t: up ? 'U' : 'D', y0: Y(p), y1: Y(p + nd), wall });
      if (s === 0) { strip(0); row(true, true, 1); aisle(2); }
      else if (s === 1 || s === 4) aisle(2);
      else if (s === 2) { row(false, false, 3); row(false, true, 5); strip(3); }
      else if (s === 3) { strip(3); row(true, false, 4); }
      else if (s === 5) strip(5);
    }
  let bestK = -1;
  for (let p = 0; p <= N; p++) for (const s of [2, 3, 5]) { const k = p * S + s; if (val[k] > -Infinity && (bestK < 0 || val[k] > val[bestK])) bestK = k; }
  if (bestK < 0) return null;
  const elems: Elem[] = [];
  for (let k = bestK; k > 0 && from[k] >= 0; k = from[k]) if (what[k]) elems.push(what[k]!);
  elems.reverse();
  return { value: val[bestK], opt: { elems, trimLo: ctx.a, trimHi: ctx.a } };
}

/**
 * größte Länge einer Sackgasse ab dem Anschluss (m). Keine Garagenverordnung der Länder begrenzt sie; die EAR 05 (FGSV) empfiehlt
 * höchstens 15 m, wo Sackgassen nicht vermeidbar sind (Nutzer 30.11.2026: „Sackgassen … nur in einer gewissen Länge“)
 */
export const DEAD_END_MAX_M = 15;
/** größte Länge eines Anschlusses über freie Fläche, der eine Gasse zum Rundweg schließt (m) */
const LINK_MAX = 10;
/** Gewicht eines Stellplatzes an einer Sackgasse: Layouts ohne Sackgassen gehen vor, solange sie nicht deutlich weniger Plätze bringen */
const DEAD_END_WEIGHT = 1;
/** ein Kern in einer Fahrgasse wiegt schwerer als jede Platzzahl: solche Muster gelten nur, wenn es kein anderes gibt */
const CORE_IN_AISLE = 1000;
// Einbahngassen (Schrägaufstellung) können nicht gewendet werden: ein Platz an einer solchen Sackgasse zählt nicht
const scoreOf = (r: { spots: V[][]; dead: { spots: number }; coreHits: number; spec?: RowSpec }) =>
  r.spots.length - (r.spec && r.spec.angle < 90 ? 1 : DEAD_END_WEIGHT) * r.dead.spots - CORE_IN_AISLE * r.coreHits;
const reachOf = (ctx: RowContext, sp: RowSpec) => (sp.angle === 90 ? ctx.reach : ctx.reach1);

interface RowResult {
  n: number;
  frame: number;
  spec: RowSpec;
  opt: PatternOpt;
  spots: V[][];
  drives: V[][];
  lines: AisleLine[];
  /** Fahrgassen, die nur an einem Ende anschließen, und die Stellplätze daran; `links`: kurze Anschlüsse über freie Fläche */
  dead: { aisles: number; spots: number; links?: V[][]; far?: Set<number>; longest?: number };
  /** Kerne in Fahr- oder Quergassen */
  coreHits: number;
}
/** gleichmäßige Raster: Randreihe, Gasse, Doppelreihen, Gasse, Randreihe, quer verschoben – grob gezählt */
function uniformPatterns(ctx: RowContext, ang: number, sp: RowSpec): { ang: number; b: { value: number; opt: PatternOpt } }[] {
  const { PL } = frameLocal(ctx, ang);
  const yMin = Math.min(...PL.map((p) => p.y));
  const H = Math.max(...PL.map((p) => p.y)) - yMin;
  const per = 2 * sp.depth + sp.aisle;
  const out: { ang: number; b: { value: number; opt: PatternOpt } }[] = [];
  for (const wlo of [true, false])
    for (const whi of [true, false]) {
      const fixed = (wlo ? sp.depth : 0) + (whi ? sp.depth : 0) + sp.aisle;
      if (H < fixed - 1e-6) continue;
      const kmax = Math.floor((H - fixed) / per + 1e-6);
      for (const kk of new Set([kmax, Math.max(0, kmax - 1)])) {
        const L = H - fixed - kk * per;
        const stepS = Math.max(0.5, L / 12);
        for (let s0 = 0; s0 <= L + 1e-6; s0 += stepS) {
          const elems: Elem[] = [];
          let y = yMin + s0;
          if (wlo) { elems.push({ t: 'U', y0: y, y1: y + sp.depth, wall: true }); y += sp.depth; }
          elems.push({ t: 'A', y0: y, y1: y + sp.aisle }); y += sp.aisle;
          for (let j = 0; j < kk; j++) {
            elems.push({ t: 'D', y0: y, y1: y + sp.depth }); y += sp.depth;
            elems.push({ t: 'U', y0: y, y1: y + sp.depth }); y += sp.depth;
            elems.push({ t: 'A', y0: y, y1: y + sp.aisle }); y += sp.aisle;
          }
          if (whi) elems.push({ t: 'D', y0: y, y1: y + sp.depth, wall: true });
          const opt = { elems, trimLo: ctx.a, trimHi: ctx.a };
          const q = rowPattern(ctx, ang, sp, opt, true);
          out.push({ ang, b: { value: q.n - CORE_IN_AISLE * q.coreHits, opt } });
        }
      }
    }
  return out.sort((x, y) => y.b.value - x.b.value).slice(0, 6);
}

/**
 * Lage des Stellplatzrasters für ein Muster (Nutzer 02.12.2026: Stellplätze nicht versetzt): vorgegeben (Teilbereich, gleicher
 * Rahmen) oder die Lage mit den meisten Plätzen unter acht Lagen je Stellplatzbreite (nur gezählt)
 */
function withPhase(ctx: RowContext, ang: number, sp: RowSpec, opt: PatternOpt): PatternOpt {
  // das Raster der ganzen Garage gilt für Reihen desselben Rahmens und derselben Teilung (ein Bereich mit anderem Winkel hat sein eigenes)
  if (ctx.grid && Math.abs((ctx.grid.pitch ?? sp.pitch) - sp.pitch) < 1e-6) {
    const t = (((ang - ctx.grid.frame) % 360) + 360) % 360;
    if (t < 0.01 || t > 359.99) return { ...opt, phase: ctx.grid.phase };
    if (Math.abs(t - 180) < 0.01) return { ...opt, phase: -ctx.grid.phase };
  }
  // Lagen relativ zum Umriss (lokal kleinstes x) – unabhängig von der Weltlage der Garage
  const x0 = Math.min(...frameLocal(ctx, ang).PL.map((p) => p.x));
  let best = { phase: x0, v: -Infinity };
  for (let j = 0; j < 8; j++) {
    const phase = x0 + (j * sp.pitch) / 8;
    const q = rowPattern(ctx, ang, sp, { ...opt, phase }, true);
    const v = q.n - CORE_IN_AISLE * q.coreHits;
    if (v > best.v + 1e-9) best = { phase, v };
  }
  return { ...opt, phase: best.phase };
}

/** je Rahmen das beste Reihenmuster (bestPattern), mit Erreichbarkeit und Sackgassenprüfung; das beste gilt */
function arrangementCoarse(ctx: RowContext, k: GarageArrangement): RowResult {
  const sp = specOf(ctx, k.angle);
  const reach = reachOf(ctx, sp);
  let best: RowResult = { n: 0, frame: ctx.frames[k.dir][0] ?? 0, spec: sp, opt: { elems: [], trimLo: ctx.a, trimHi: ctx.a }, spots: [], drives: [], lines: [], dead: { aisles: 0, spots: 0 }, coreHits: 0 };
  const cands: { ang: number; b: { value: number; opt: PatternOpt } }[] = [];
  for (const ang of ctx.frames[k.dir]) {
    const b = bestPattern(ctx, ang, sp);
    if (b) cands.push({ ang, b });
    // dasselbe Muster ohne Mündungsbonus (30.11.2026): Bonus und Erreichbarkeit messen den Anschluss leicht verschieden; an der
    // Grenze wählte der Bonus ein Muster, dessen Plätze dann alle unerreichbar waren (Staging-Garage 496ab0: 17 statt 31)
    const nb = ctx.zones ? bestPattern(ctx, ang, sp, false) : null;
    if (nb && (!b || JSON.stringify(nb.opt.elems) !== JSON.stringify(b.opt.elems))) cands.push({ ang, b: nb });
    cands.push(...uniformPatterns(ctx, ang, sp));
  }
  cands.sort((x, y) => y.b.value - x.b.value);
  // die besten acht (frei optimiert und gleichmäßige Raster) mit Erreichbarkeit: das Muster muss an die Rampe angebunden sein
  let tried = 0;
  for (const c of cands) {
    if (tried++ >= 8 || (best.spots.length && c.b.value <= scoreOf(best))) break;
    const opt = withPhase(ctx, c.ang, sp, c.b!.opt);
    const r = rowPattern(ctx, c.ang, sp, opt, false);
    const kept = reach.filter(r.spots, ctx.depthOf);
    const cand: RowResult = { n: kept.length, frame: c.ang, spec: sp, opt, spots: kept, drives: r.drives, lines: r.lines, dead: reach.deadEnds(kept, r.lines, r.drives), coreHits: r.coreHits };
    if (!best.spots.length || scoreOf(cand) > scoreOf(best)) best = cand;
  }
  return best;
}
/** fein: Quergassen mit oder ohne Endreihe an jeder Querwand, dann Reihen an Wänden und Kernen nachfüllen */
function arrangementFine(ctx: RowContext, c: RowResult): RowResult {
  let best: RowResult = c;
  const ext = ctx.a + ctx.d;
  for (const trimLo of [ctx.a, ext])
    for (const trimHi of [ctx.a, ext]) {
      const opt = withPhase(ctx, c.frame, c.spec, { ...c.opt, trimLo, trimHi });
      const r = rowPattern(ctx, c.frame, c.spec, opt, false);
      // Reihen an den Wänden nur bei senkrechter Aufstellung und auf demselben Raster (keine senkrechten Plätze zwischen schrägen)
      const walls = c.spec.angle === 90 ? fillWallRows(ctx, r.spots, r.drives, { frame: c.frame, phase: opt.phase ?? 0 }) : r.spots;
      const filled = fillParallel(ctx, walls, r.drives);
      const reach = reachOf(ctx, c.spec);
      const kept = reach.filter(filled, ctx.depthOf);
      const cand: RowResult = { n: kept.length, frame: c.frame, spec: c.spec, opt, spots: kept, drives: r.drives, lines: r.lines, dead: reach.deadEnds(kept, r.lines, r.drives), coreHits: r.coreHits };
      if (scoreOf(cand) > scoreOf(best)) best = cand;
    }
  return best;
}
function arrangementBest(ctx: RowContext, k: GarageArrangement): RowResult {
  const c = arrangementCoarse(ctx, k);
  return c.spots.length > 0 ? arrangementFine(ctx, c) : c;
}

/** Aufstellungen mit ihrer Stellplatzzahl je Ebene (für die Auswahl in der App) */
export function garageArrangements(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps): { key: string; angle: GarageAngle; dir: GarageDir; spots: number; deadEnds: number; coresInAisles: number; aisle: number }[] {
  const g = gp(props);
  return GARAGE_ARRANGEMENTS.map((k) => {
    const l = garageLayout(outline, cores, ramp, { ...props, arrangement: k.key });
    return { ...k, spots: l.spots.length, deadEnds: l.deadEnds ?? 0, coresInAisles: l.coresInAisles ?? 0, aisle: k.angle === 90 ? g.a : g.angledAisle(k.angle) };
  });
}

/**
 * zweiter Durchgang: senkrechte Reihen an den Wänden (Rücken an der Wand), wo davor eine freie, kernfreie Gasse liegt – Endreihen
 * an den Querwänden und Reihen in Randzipfeln. Fahrflächen bleiben frei.
 */
function fillWallRows(ctx: RowContext, spots0: V[][], drives: V[][], grid: { frame: number; phase: number }): V[][] {
  const { P, w, d } = ctx;
  const spots = [...spots0];
  const boxes: LB[] = [...spots.map(lbOf), ...spots.map((s) => lbOf(frontAisle(s, ctx.depthOf(s)))), ...drives.map(lbOf), ...ctx.solids.map(lbOf), ...(ctx.zones ? [ctx.zones.occupied, ...ctx.zones.maneuvering, ctx.zones.body] : []).map(lbOf), ...ctx.access.map(lbOf)];
  const aisleBoxes: LB[] = [...spots.map(lbOf), ...ctx.solids.map(lbOf), ...(ctx.zones ? [ctx.zones.body] : []).map(lbOf)];
  const hit = (q: V[], list: LB[]) => {
    const b = lbOf(q);
    for (const o of list) if (o.x1 > b.x0 && o.x0 < b.x1 && o.y1 > b.y0 && o.y0 < b.y1 && convexOverlap(q, o.poly)) return true;
    return false;
  };
  const lines: { a: V; b: V; inward: V }[] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const u = norm(sub(b, a));
    lines.push({ a, b, inward: { x: -u.y, y: u.x } });
  }
  // keine Reihen an den Kernen: deren Zufahrt führte zwischen Kernen hindurch (Nutzer 20.11.2026); dort liegen Nebenräume
  const coreBoxes = ctx.solids.slice(0, ctx.coreCount).map(lbOf);
  for (const { a, b, inward } of lines) {
    const len = dist(a, b);
    if (len < w) continue;
    const u = norm(sub(b, a));
    // erst die Plätze der Linie sammeln, dann je zusammenhängender Reihe prüfen
    const got: { t: number; s: V[]; f: V[] }[] = [];
    const lineBoxes: LB[] = [];
    // Wand längs der Reihen: Plätze auf dem Raster der Reihen (lokal x = phase + k·w), sonst frei in 0,25-m-Schritten
    const fx = rotate(u, -grid.frame);
    const onGrid = Math.abs(Math.abs(fx.x) - 1) < 1e-3;
    let t0 = 0;
    if (onGrid) {
      const ax = rotate(a, -grid.frame).x;
      // lokales x des Platzanfangs (kleinere Kante) auf dem Raster: fx.x = 1 → x = ax + t, fx.x = −1 → x = ax − t − w
      const x0 = fx.x > 0 ? ax : ax - w;
      const sgn = fx.x > 0 ? 1 : -1;
      t0 = ((((grid.phase - x0) * sgn) % w) + w) % w;
    }
    const stepMiss = onGrid ? w : 0.25;
    for (let t = t0; t + w <= len + 1e-6; ) {
      const p0 = add(a, mul(u, t)), p1 = add(a, mul(u, t + w));
      // Rücken an der Linie, Front nach innen
      const s = [add(p0, mul(inward, d)), add(p1, mul(inward, d)), p1, p0];
      const f = [s[0], s[1], add(s[1], mul(inward, ctx.a)), add(s[0], mul(inward, ctx.a))];
      if (polygonInside(s, P, 0.05) && polygonInside(f, P, 0.05) && !hit(s, boxes) && !hit(s, lineBoxes) && !hit(f, aisleBoxes)) {
        got.push({ t, s, f });
        lineBoxes.push(lbOf(s));
        t += w;
      } else t += stepMiss;
    }
    // die Gasse vor einer Reihe samt Anschluss an beiden Enden (eine Gassenbreite weiter) muss kernfrei sein – sonst führte
    // die Zufahrt an einem Treppenkern vorbei durch die Gasse (Nutzer 20.11.2026)
    for (let i = 0; i < got.length; ) {
      let j = i;
      while (j + 1 < got.length && got[j + 1].t - got[j].t < w + 0.01) j++;
      const t0 = got[i].t - ctx.a, t1 = got[j].t + w + ctx.a;
      const q0 = add(a, mul(u, t0)), q1 = add(a, mul(u, t1));
      const lane = [add(q0, mul(inward, d)), add(q1, mul(inward, d)), add(q1, mul(inward, d + ctx.a)), add(q0, mul(inward, d + ctx.a))];
      if (!hit(lane, coreBoxes))
        for (let k = i; k <= j; k++) {
          const { s, f } = got[k];
          spots.push(s);
          const bs = lbOf(s);
          boxes.push(bs, lbOf(f));
          aisleBoxes.push(bs);
        }
      i = j + 1;
    }
  }
  return spots;
}

/**
 * Längsparker als Ergänzung (Nutzer 02.12.2026: „eher punktuell ergänzend statt als flächendeckende Lösung“): längs einer Fahrgasse,
 * wo neben ihr ein Rest von mindestens 6 × 2 m frei bleibt – an Reihenenden, Wänden, Kernen. Die Gasse bleibt in voller Breite,
 * Plätze, deren Zufahrt, Kerne und Rampe bleiben frei; die Erreichbarkeit prüft danach makeReach wie bei allen Plätzen.
 */
function fillParallel(ctx: RowContext, spots0: V[][], drives: V[][]): V[][] {
  const { P } = ctx;
  const { length: len0, depth: dep } = GARAGE_PARALLEL;
  if (!drives.length) return spots0;
  const spots = [...spots0];
  const blocked: LB[] = [...spots.map(lbOf), ...spots.map((s) => lbOf(frontAisle(s, ctx.depthOf(s)))), ...drives.map(lbOf), ...ctx.solids.map(lbOf), ...(ctx.zones ? [ctx.zones.occupied, ...ctx.zones.maneuvering, ctx.zones.body] : []).map(lbOf), ...ctx.access.map(lbOf)];
  const hit = (q: V[]) => {
    const b = lbOf(q);
    for (const o of blocked) if (o.x1 > b.x0 + 0.05 && o.x0 < b.x1 - 0.05 && o.y1 > b.y0 + 0.05 && o.y0 < b.y1 - 0.05 && convexOverlap(q, o.poly, 0.05)) return true;
    return false;
  };
  for (const d of drives) {
    const D = ensureCCW(d);
    for (let i = 0; i < D.length; i++) {
      const a = D[i]!, b = D[(i + 1) % D.length]!;
      const L = dist(a, b);
      if (L < len0) continue;
      const u = norm(sub(b, a));
      // nach außen (Gasse links der Kante, gegen den Uhrzeigersinn): rechts
      const out = { x: u.y, y: -u.x };
      for (let t = 0; t + len0 <= L + 1e-6; ) {
        const p0 = add(a, mul(u, t)), p1 = add(a, mul(u, t + len0));
        // Front an der Gasse (Punkte 0–1), Rücken außen
        const s = [p1, p0, add(p0, mul(out, dep)), add(p1, mul(out, dep))];
        if (polygonInside(s, P, 0.05) && !hit(s)) {
          spots.push(s);
          blocked.push(lbOf(s));
          t += len0;
        } else t += 0.5;
      }
    }
  }
  return spots;
}

/** the ring layout (until 20.11.2026 the only one): perimeter rows, inner island in convex parts, a drive ring round every core in an aisle */
export function garageLayoutRing(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][] = []): GarageLayout {
  const { w, d, a } = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, a) : null;
  const rampBlock = zones ? [zones.occupied, ...zones.maneuvering] : [];
  const solids = obstacles.length ? [...cores, ...obstacles.filter((o) => o.length === 4)] : cores;
  const coreSolid = solids.map((c, i) => (i < cores.length ? grow(ensureCCW(c), 0.3) : ensureCCW(c)));
  const coreRing = solids.map((c) => grow(ensureCCW(c), a));
  const spots: V[][] = [];
  /** a spot is free of the cores, of the ring around cores standing in an aisle and of the ramp zones, and its access aisle runs into neither a core nor the ramp */
  const ok = (s: V[], rings: V[][]) => {
    if (coreSolid.some((c) => convexOverlap(s, c)) || rings.some((c) => convexOverlap(s, c)) || rampBlock.some((z) => convexOverlap(s, z))) return false;
    const f = frontAisle(s, a);
    return !coreSolid.some((c) => convexOverlap(f, c)) && !(zones && convexOverlap(f, zones.body));
  };

  // cores standing in the perimeter aisle: the aisle is led round them on the inner side – they get a drive ring that
  // blocks the inner island (cores grown by the aisle width); wall spots only lose their place where the core
  // stands right in front of them (access check)
  const perimeterLines = insetRings(P, d);
  const islands = insetRings(P, d + a);
  const inRegion = (p: V, rings: V[][]) => rings.some((r) => polygonInside([p], r, 0));
  const inPerimeterAisle = (c: V[]) => {
    const pts = [...c, mul(c.reduce((s0, p) => add(s0, p), { x: 0, y: 0 }), 1 / c.length)];
    return pts.some((p) => inRegion(p, perimeterLines) && !inRegion(p, islands));
  };
  const baseRings = coreRing.filter((_, i) => inPerimeterAisle(solids[i]));

  // perimeter rows: fronts on the outline inset by the spot depth, spots outwards to the wall
  const perimeter: V[][] = [];
  for (const ring of perimeterLines) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (dist(p, q) < w) continue;
      const u = norm(sub(q, p));
      const out = { x: u.y, y: -u.x }; // CCW ring → right side is outside
      for (const s of rowSpots(p, q, out, w, d)) {
        if (!polygonInside(s, P, 0.05)) continue;
        if (perimeter.some((o) => convexOverlap(s, o))) continue;
        if (!ok(s, [])) continue;
        perimeter.push(s);
      }
    }
  }
  spots.push(...perimeter);

  // inner island, split into convex parts with drive aisles between them: double rows back to back. The row grid is
  // shifted and turned for the most spots, so cores come to stand in the spot bands; a core that still stands in an
  // aisle gets a drive ring around it.
  const g = 2 * d + a;
  const STEPS = 8;
  for (const piece of islands.flatMap((p) => convexParts(p, a))) {
    let best: V[][] = [];
    const base = mainAngle(piece);
    for (const ang of [base, base + 90]) {
      const loc = piece.map((p) => rotate(p, -ang));
      const y0 = Math.min(...loc.map((p) => p.y));
      const y1 = Math.max(...loc.map((p) => p.y));
      const x0 = Math.min(...loc.map((p) => p.x)) - 1;
      const x1 = Math.max(...loc.map((p) => p.x)) + 1;
      const coresLoc = coreSolid.map((c) => c.map((p) => rotate(p, -ang)));
      for (let k = 0; k < STEPS; k++) {
        const first = y0 + d + 0.01 + (k * g) / STEPS;
        const axes: number[] = [];
        for (let c = first - g; c <= y1 + d; c += g) axes.push(c);
        // aisle bands of this grid inside the piece; cores in them get a ring
        const bands = axes.flatMap((c) => [[c + d, c + d + a], [c - d - a, c - d]] as [number, number][]).map(([b0, b1]) => [Math.max(b0, y0), Math.min(b1, y1)] as [number, number]).filter(([b0, b1]) => b1 - b0 > 0.1);
        const rings = [...baseRings];
        coresLoc.forEach((c, i) => {
          const cx0 = Math.min(...c.map((p) => p.x));
          const cx1 = Math.max(...c.map((p) => p.x));
          if (cx1 < x0 || cx0 > x1) return;
          const cy0 = Math.min(...c.map((p) => p.y));
          const cy1 = Math.max(...c.map((p) => p.y));
          if (bands.some(([b0, b1]) => cy1 > b0 && cy0 < b1) && !rings.includes(coreRing[i])) rings.push(coreRing[i]);
        });
        const got: V[][] = [];
        for (const c of axes) {
          if (c < y0 - 0.01 || c > y1 + 0.01) continue;
          for (const [xa, xb] of scanline(loc, c)) {
            for (const side of [-1, 1]) {
              // back at the axis, front towards the aisle
              for (const sl of rowSpots({ x: xa, y: c }, { x: xb, y: c }, { x: 0, y: side }, w, d)) {
                const s = [sl[3], sl[2], sl[1], sl[0]].map((p) => rotate(p, ang));
                if (!polygonInside(s, piece, 0.05)) continue;
                if (!ok(s, rings)) continue;
                got.push(s);
              }
            }
          }
        }
        if (got.length > best.length) best = got;
      }
    }
    spots.push(...best);
  }
  return { spots, perimeterLines, rampZones: zones };
}

export interface GaragePlan {
  polygon: V[];
  ramp: V[] | null;
  cores: V[][];
  spotsPerLevel: number;
  levels: number;
  spots: number;
  /** demand not met because of the level limit */
  limited: boolean;
  /** Aufstellung, die die Größenwahl grob gewonnen hat (GarageProps.hint der späteren Layouts) */
  hint?: string | null;
}

/** beginnt die Rampe (Einfahrtskante ramp[0]–ramp[1]) an einer Straßenkante? Ohne bekannte Straßen: ja */
export function rampOnStreet(ramp: V[], streetEdges: StreetEdge[]): boolean {
  if (!streetEdges.length) return true;
  const m = mul(add(ramp[0], ramp[1]), 0.5);
  // Längsrampe: das Portal steht quer zur Straßenwand, ein Ende liegt auf ihr
  return streetEdges.some((e) => distSeg(m, e[0], e[1]) < 1.5 || distSeg(ramp[0], e[0], e[1]) < 0.3 || distSeg(ramp[1], e[0], e[1]) < 0.3);
}

/** the ramp at position t (0…1) along edge i of the CCW outline: aisle-wide, RAMP_LENGTH long, inwards */
export function rampAt(outline: V[], i: number, t: number, width: number): V[] {
  const P = ensureCCW(outline);
  const a = P[i % P.length];
  const b = P[(i + 1) % P.length];
  const u = norm(sub(b, a));
  const inward = { x: -u.y, y: u.x };
  const p = add(a, mul(sub(b, a), t));
  const r0 = add(p, mul(u, -width / 2));
  const r1 = add(p, mul(u, width / 2));
  return [r0, r1, add(r1, mul(inward, RAMP_LENGTH)), add(r0, mul(inward, RAMP_LENGTH))];
}

/** the ramp at the outline point nearest to p (kept a little away from the corners) – for dragging it by hand */
export function rampNear(outline: V[], p: V, width: number): V[] | null {
  const P = ensureCCW(outline);
  let best: { i: number; t: number; d: number } | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const len = dist(a, b);
    if (len < width + 0.2) continue;
    const ab = sub(b, a);
    const lo = (width / 2 + 0.1) / len;
    const t = Math.max(lo, Math.min(1 - lo, dot(sub(p, a), ab) / (len * len)));
    const d = dist(p, add(a, mul(ab, t)));
    if (!best || d < best.d) best = { i, t, d };
  }
  return best ? rampAt(P, best.i, best.t, width) : null;
}

/** why a ramp is not possible here (null = valid): inside the garage, 1 m clear of the cores, its zones clear of them */
export function rampProblem(outline: V[], cores: V[][], ramp: V[], width: number, clearance = 1, parallel = false): 'outside' | 'core' | null {
  const P = ensureCCW(outline);
  if (!polygonInside(ramp, P, 0.05)) return 'outside';
  if (cores.some((c) => convexOverlap(ramp, grow(ensureCCW(c), clearance)))) return 'core';
  // the ramp must not end at (or start next to) a core: its occupied and manoeuvring zones stay clear of them. Längsrampe an der Wand:
  // vor dem Portal wird auf Straßenniveau rangiert, hinter der Mündung liegt die Quergasse – nur Körper und Spur zählen
  const z = rampZones(ramp, width);
  if (cores.some((c) => (parallel ? [z.occupied] : [z.occupied, ...z.maneuvering]).some((q) => convexOverlap(q, c)))) return 'core';
  return null;
}

/** ramp candidates along all edges (several positions per edge) */
/** Straßenkante: Strecke a–b, optional mit halber Straßenbreite (schmal = Nebenstraße) */
export type StreetEdge = [V, V] | [V, V, number];

function rampCandidates(P: V[], cores: V[][], streetEdges: StreetEdge[], width: number, maxPerEdge = 8): { ramp: V[]; street: boolean; half: number; t: number; corner: boolean; along: boolean; parallel?: boolean }[] {
  const n = P.length;
  /** halbe Breite der Straße an der Garagenkante a–b (0 = keine Straße, z. B. Nachbargrundstück) */
  const streetHalf = (a: V, b: V): number => {
    let h = 0;
    for (const e of streetEdges) {
      const [s, t] = e;
      if ((distSeg(mul(add(a, b), 0.5), s, t) < 1.5 || dist(s, a) + dist(t, b) < 1 || dist(s, b) + dist(t, a) < 1) && Math.abs(dot(norm(sub(b, a)), norm(sub(t, s)))) > 0.98) {
        const hh = e.length === 3 ? e[2] : 5;
        h = h ? Math.min(h, hh) : hh;
      }
    }
    return h;
  };
  const out: { ramp: V[]; street: boolean; half: number; t: number; corner: boolean; along: boolean; parallel?: boolean }[] = [];
  const mainRad = (mainAngle(P) * Math.PI) / 180;
  const mainDir = { x: Math.cos(mainRad), y: Math.sin(mainRad) };
  for (let i = 0; i < n; i++) {
    const a = P[i];
    const b = P[(i + 1) % n];
    const len = dist(a, b);
    if (len < width + 2) continue;
    const half = streetHalf(a, b);
    const street = half > 0;
    const m = Math.max(1, Math.min(maxPerEdge, Math.floor(len / 6)));
    const ts = new Set<number>([0.5]);
    for (let k = 0; k <= m; k++) ts.add((width / 2 + 1 + ((len - width - 2) * k) / m) / len);
    // die Rampe läuft längs der langen Seite (parallel zu den Fahrgassen), wenn sie an einer kurzen Wand beginnt
    const along = Math.abs(dot(norm(sub(b, a)), mainDir)) < 0.5;
    // Ecklage: die Rampe liegt bündig an der Nachbarwand, also im Randbereich parallel zur Grenze (Nutzer 20.11.2026). Dort
    // genügt ein kleiner Abstand zum Kern; passt die volle Breite nicht, eine zweispurige Rampe von 6,0 m.
    let cornerFound = false;
    for (const wd of width > 6 ? [width, 6] : [width]) {
      for (const t of [(wd / 2 + 0.02) / len, 1 - (wd / 2 + 0.02) / len]) {
        const ramp = rampAt(P, i, t, wd);
        if (rampProblem(P, cores, ramp, wd, 0.3)) continue;
        out.push({ ramp, street, half, t, corner: true, along });
        cornerFound = true;
      }
      if (cornerFound) break;
    }
    for (const t of ts) {
      const ramp = rampAt(P, i, t, width);
      if (rampProblem(P, cores, ramp, width)) continue;
      out.push({ ramp, street, half, t, corner: false, along });
    }
    // Längsrampe an der Straßenwand (Nutzerskizze 30.11.2026): parallel zur Wand im Randstreifen, Portal an der Straße, Mündung
    // längs der Wand eine Gassenbreite vor der Ecke – die Spur dahinter führt in die Quergasse an der Nachbarwand (Ecke des Rings).
    // Einspurig (RAMP_ONE_LANE) bleibt sie im Streifen der Wandreihe und schneidet die Gasse daneben nicht an
    if (street) {
      for (const wd of [RAMP_ONE_LANE, width]) {
        for (const dir of [1, -1] as const) {
          const ramp = rampAlong(P, i, dir, wd, width);
          if (!ramp || rampProblem(P, cores, ramp, width, 0.3, true)) continue;
          out.push({ ramp, street, half, t: dir > 0 ? 1 : 0, corner: false, along, parallel: true });
        }
      }
    }
  }
  return out;
}

/** einspurige Rampe (mit Ampelregelung): Fahrbahn 2,75 m (GarVO) mit Borden, m */
export const RAMP_ONE_LANE = 3.5;

/**
 * Längsrampe an der Kante i (Nutzerskizze 30.11.2026): Rechteck längs der Wand, `wd` breit, RAMP_LENGTH lang; die Mündung (ramp[2]–
 * ramp[3]) liegt eine Gassenbreite (`aisle`) vor der Ecke in Richtung `dir` (+1 zum Kantenende), das Portal (ramp[0]–ramp[1], quer zur
 * Wand) am anderen Ende. null, wenn die Kante zu kurz ist.
 */
export function rampAlong(outline: V[], i: number, dir: 1 | -1, wd: number, aisle: number): V[] | null {
  const P = ensureCCW(outline);
  const a = P[i % P.length]!, b = P[(i + 1) % P.length]!;
  const len = dist(a, b);
  if (len < RAMP_LENGTH + aisle + 1) return null;
  const u = norm(sub(b, a));
  const inward = { x: -u.y, y: u.x };
  const d = mul(u, dir);
  // Mündung bei s1, Portal bei s0 (längs der Kante ab a). 2 cm Abstand zur Wand und zur rechnerischen Mündungslage (30.11.2026,
  // Staging-Garage 496ab0): eine Rampenkante genau auf der Wandlinie ergab Grenzfälle in den Schnitten – 17 statt 31 Plätze
  const EPS = 0.02;
  const s1 = dir > 0 ? len - aisle - EPS : aisle + EPS;
  const s0 = s1 - dir * RAMP_LENGTH;
  const p0 = add(add(a, mul(u, s0)), mul(inward, EPS));
  const r0 = p0, r1 = add(p0, mul(inward, wd));
  return [r0, r1, add(r1, mul(d, RAMP_LENGTH)), add(r0, mul(d, RAMP_LENGTH))];
}

/** the ramp position with the most spots per level (street edges first); null if there is none */
/**
 * Rampenlage mit den meisten Plätzen. Zufahrt nur aus dem Straßenraum (Nutzer 20.11.2026: nie über ein Nachbargrundstück):
 * sind Straßenkanten bekannt, liegt die Rampe nur an einer Kante zur Straße – bevorzugt an der schmalsten (Nebenstraße); gibt es
 * dort keine Lage, gibt es keine Rampe (null, 0 Plätze), und die Größenwahl vergrößert die Garage bis an die Straße.
 */
export function bestRamp(outline: V[], cores: V[][], streetEdges: StreetEdge[], props: GarageProps, maxPerEdge = 8, fast = false, buildings: V[][] = []): { ramp: V[] | null; spots: number; cls?: number } {
  const P = ensureCCW(outline);
  const { a } = gp(props);
  const cands = rampCandidates(P, cores, streetEdges, a, maxPerEdge);
  const onStreet = cands.filter((c) => c.street);
  if (streetEdges.length && !onStreet.length) return { ramp: null, spots: 0 };
  // Rampe nach dem Layout (22.11.2026, wie Spacio „where it costs the fewest parking spaces“): erst die Aufstellung ohne Rampe,
  // dann kostet jede Rampenlage nur einen Abzug – die Plätze, die sie mit ihren Belegungs- und Rangierzonen überdeckt. Früher lief
  // für jede Lage die ganze Aufstellungssuche (Rampen × Aufstellungen); das kostete bei großen Zonen eine Minute auf dem Server.
  // `fast` (Größenwahl): nur die grobe Aufstellung und der Abzug; sonst bekommen die zwei günstigsten Lagen das volle Layout.
  const base = fast ? coarseLayout(P, cores, props) : garageLayout(P, cores, null, { ...props, noSplit: true });
  const drives = base.drives ?? [];
  type Cand = (typeof cands)[number];
  const estimate = (c: Cand): { n: number; linked: boolean } => {
    const z = rampZones(c.ramp, a);
    const zs = [z.body, z.occupied, ...z.maneuvering];
    const lost = base.spots.filter((s) => zs.some((q) => convexOverlap(s, q))).length;
    // Lagen, deren Rangierzone eine Fahrgasse der Aufstellung erreicht, gehen vor; die übrigen zählen ohne Abzug (das volle Layout
    // richtet die Gassen an der Rampe aus – ein pauschaler Abzug ließ die Größenwahl die Garage viel zu groß planen)
    const linked = !drives.length || z.maneuvering.some((m) => drives.some((d) => convexOverlap(m, d)));
    return { n: base.spots.length - lost, linked };
  };
  // je Gruppe: Ecklagen (Randbereich) vor Lagen längs der Fahrgassen vor den übrigen – eine Rampe quer von der langen Wand
  // zerschneidet die Gassen (Nutzer 20.11.2026)
  const pick = (group: Cand[]): { ramp: V[] | null; spots: number; linked?: boolean } => {
    // Ecklagen und Längsrampen an der Wand (Nutzerskizze 30.11.2026) vor Lagen längs der Fahrgassen vor den übrigen
    const pool = group.some((c) => c.corner || c.parallel) ? group.filter((c) => c.corner || c.parallel) : group.some((c) => c.along) ? group.filter((c) => c.along) : group;
    const ranked = pool.map((c) => ({ c, ...estimate(c), dt: Math.abs(c.t - 0.5) })).sort((x, y) => Number(y.linked) - Number(x.linked) || y.n - x.n || x.dt - y.dt);
    if (!ranked.length) return { ramp: null, spots: 0 };
    if (fast) return { ramp: ranked[0].c.ramp, spots: Math.max(0, ranked[0].n), linked: ranked[0].linked };
    let ramp: V[] | null = null;
    let spots = 0;
    let linked = false;
    let bestT = Infinity;
    // Gesamtwertung statt reiner Platzzahl (Nutzer 30.11.2026): Rampe ohne Anschluss an eine Fahrgasse, Kerne in Gassen und
    // Sackgassen zählen wie bei der Wahl der Aufstellung; vier Lagen statt zwei
    let bestScore = -Infinity;
    // die vier besten nach der Schätzung und immer die zwei besten Längsrampen (die Schätzung kennt deren Wirkung auf die Gassen nicht)
    const full = [...ranked.filter((x) => !x.c.parallel).slice(0, 4), ...ranked.filter((x) => x.c.parallel).slice(0, 2)];
    for (const { c, dt } of full) {
      // bewertet mit dem endgültigen Layout (mit Teilung in zwei Bereiche), wie es Plan und Statistik verwenden (30.11.2026: die
      // Wertung ohne Teilung wählte bei Staging-Garage 496ab0 eine Lage mit am Ende 7 statt 31 Plätzen)
      const l = garageLayout(P, cores, c.ramp, props);
      const sc = layoutScore(l);
      if (sc > bestScore + 1e-9 || (Math.abs(sc - bestScore) <= 1e-9 && dt < bestT)) {
        bestScore = sc;
        spots = l.spots.length;
        ramp = c.ramp;
        bestT = dt;
        linked = l.rampLinked !== false;
      }
    }
    return { ramp, spots, linked };
  };
  // Lage zu den Gebäuden (Nutzer 03.12.2026): die Rampe läuft quer zur Straße, ganz im Gebäude (mit Tor) oder ganz daneben – nie
  // halb unter der Außenwand. Rangfolge: quer daneben, quer im Gebäude, längs daneben, längs im Gebäude (Längsrampen nur, wenn keine
  // Querrampe geht); in jeder Klasse zählt eine Lage nur, wenn ihre Mündung an eine Fahrgasse anschließt.
  const inB = (p: V) => buildings.some((b) => b.length >= 3 && polygonInside([p], b, 0));
  /**
   * Schnitt längs der Rampe (Nutzer 03.12.2026: „Geometrie direkt 3D planen“): Portal im Gebäude = Rampe mit Tor (Klasse im Gebäude);
   * Portal außerhalb = offene Rampe – sie darf erst unter ein Gebäude, wenn sie dort die Durchfahrtshöhe unter der Decke des
   * Erdgeschosses erreicht hat (RAMP_HEADROOM_DROP). null = unzulässig (läuft vorher unter die Außenwand).
   */
  const sectionOf = (r: V[]): 'out' | 'in' | null => {
    if (!buildings.length || r.length !== 4) return 'out';
    const e0 = mul(add(r[0]!, r[1]!), 0.5), e1 = mul(add(r[2]!, r[3]!), 0.5);
    const L = dist(e0, e1);
    const u = norm(sub(e1, e0)), w = norm(sub(r[1]!, r[0]!)), half = dist(r[0]!, r[1]!) / 2 - 0.1;
    const across = (sAt: number) => [-half, 0, half].map((t) => add(add(e0, mul(u, sAt)), mul(w, t)));
    if (across(0.3).some(inB)) return 'in';
    for (let sAt = 0.3; sAt <= L; sAt += 0.5) {
      if (across(sAt).some(inB)) return (sAt / L) * GARAGE_LEVEL_HEIGHT >= RAMP_HEADROOM_DROP ? 'out' : null;
    }
    return 'out';
  };
  const classOf = (c: Cand): number => {
    const sec = sectionOf(c.ramp);
    if (!sec) return -1;
    return (c.parallel ? 2 : 0) + (sec === 'in' ? 1 : 0);
  };
  const classed = buildings.length || cands.some((c) => c.parallel) ? cands.map((c) => ({ c, k: classOf(c) })) : null;
  const byClass = (group: Cand[]): { ramp: V[] | null; spots: number; cls?: number } => {
    if (!classed) return pick(group);
    let fallback: { ramp: V[] | null; spots: number; cls: number } | null = null;
    for (let k = 0; k < 4; k++) {
      const g = group.filter((c) => classed.find((x) => x.c === c)!.k === k);
      if (!g.length) continue;
      const r = pick(g);
      if (r.ramp && r.linked !== false && r.spots > 0) return { ramp: r.ramp, spots: r.spots, cls: k };
      if (r.ramp && (!fallback || r.spots > fallback.spots)) fallback = { ramp: r.ramp, spots: r.spots, cls: k };
    }
    return fallback ?? { ramp: null, spots: 0 };
  };
  if (!onStreet.length) {
    const r = byClass(cands);
    return r.ramp ? r : { ramp: null, spots: fast ? base.spots.length : garageLayout(P, cores, null, props).spots.length };
  }
  // Nebenstraße bevorzugt: die schmalste Straße (halbe Breite bis 2 m über der schmalsten); eine breitere Straße nur, wenn sie
  // deutlich mehr Plätze bringt (über 10 %)
  const minHalf = Math.min(...onStreet.map((c) => c.half));
  const minor = onStreet.filter((c) => c.half <= minHalf + 2);
  const rMinor = byClass(minor);
  if (minor.length === onStreet.length) return rMinor;
  const rAll = byClass(onStreet);
  return rAll.spots > rMinor.spots * 1.1 ? rAll : rMinor;
}

/** grobe Aufstellung ohne Rampe (beste Aufstellung ohne Feinstufe) – für die Größenwahl; gemerkt wie garageLayout */
function coarseLayout(outline: V[], cores: V[][], props: GarageProps): { spots: V[][]; drives: V[][]; key: string | null } {
  const r3 = (q: V[]) => q.map((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000)]);
  const key = JSON.stringify([r3(outline), cores.map(r3), props.spotWidth, props.spotDepth, props.aisleWidth, props.arrangement ?? null, props.land ?? null, props.maxSpotsPerRow ?? null, props.spotAngle ?? null]);
  const hit = coarseMemo.get(key);
  if (hit) return hit;
  const ctx = rowContext(outline, cores, null, props, []);
  const want = props.arrangement ? GARAGE_ARRANGEMENTS.filter((x) => x.key === props.arrangement) : anglesOf(props);
  let best: RowResult | null = null;
  let bestKey: string | null = null;
  for (const k of want) {
    const r = arrangementCoarse(ctx, k);
    if (!best || scoreOf(r) > scoreOf(best)) {
      best = r;
      bestKey = k.key;
    }
  }
  const res = { spots: best?.spots ?? [], drives: best?.drives ?? [], key: bestKey };
  if (coarseMemo.size >= 200) coarseMemo.delete(coarseMemo.keys().next().value!);
  coarseMemo.set(key, res);
  return res;
}
const coarseMemo = new Map<string, { spots: V[][]; drives: V[][]; key: string | null }>();

function distSeg(p: V, a: V, b: V): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-9)));
  return dist(p, add(a, mul(ab, t)));
}

/** underground garage under the zone: ramp position with the most spots (street edges first), levels from the demand */
export function planGarage(zone: V[], cores: V[][], streetEdges: StreetEdge[], required: number, maxLevels: number, props: GarageProps): GaragePlan | null {
  if (required <= 0) return null;
  const P = ensureCCW(zone);
  const { ramp, spots: perLevel } = bestRamp(P, cores, streetEdges, props);
  if (perLevel <= 0) return null;
  const wanted = Math.ceil(required / perLevel);
  const limit = Math.max(1, Math.floor(maxLevels));
  const levels = Math.max(1, Math.min(limit, wanted));
  return { polygon: P, ramp, cores, spotsPerLevel: perLevel, levels, spots: perLevel * levels, limited: wanted > limit };
}

/**
 * Garage sized to the demand: it starts from the rectangle around the buildings (in the zone's main direction,
 * courtyard included). Too many spots → the rectangle is cut back along its long side (the street end stays); too few →
 * it grows on all sides beyond the buildings, never beyond the zone (plot). The fewest levels that can meet the demand
 * are used, and for them the smallest garage that still meets it (bisection on the size).
 */
export function planGarageSized(
  zone: V[],
  buildingParts: V[][],
  cores: V[][],
  streetEdges: StreetEdge[],
  required: number,
  maxLevels: number,
  props: GarageProps,
): GaragePlan | null {
  if (required <= 0) return null;
  const Z = ensureCCW(zone);
  const pts = buildingParts.flat();
  if (!pts.length) return planGarage(Z, cores, streetEdges, required, maxLevels, props);
  const ang = mainAngle(Z);
  const loc = pts.map((p) => rotate(p, -ang));
  const bx0 = Math.min(...loc.map((p) => p.x));
  const bx1 = Math.max(...loc.map((p) => p.x));
  const by0 = Math.min(...loc.map((p) => p.y));
  const by1 = Math.max(...loc.map((p) => p.y));
  const zl = Z.map((p) => rotate(p, -ang));
  const grow0 = Math.max(Math.max(...zl.map((p) => p.x)) - bx0, bx1 - Math.min(...zl.map((p) => p.x)), Math.max(...zl.map((p) => p.y)) - by0, by1 - Math.min(...zl.map((p) => p.y)), 0);
  const longX = bx1 - bx0 >= by1 - by0;
  const longLen = longX ? bx1 - bx0 : by1 - by0;
  // which end of the long side to keep when cutting back: the one nearer a street (else the start)
  const streetPts = streetEdges.flatMap(([a, b]) => [a, b, mul(add(a, b), 0.5)]).map((p) => rotate(p, -ang));
  const endDist = (v: number) => (streetPts.length ? Math.min(...streetPts.map((p) => Math.abs((longX ? p.x : p.y) - v))) : 0);
  const keepStart = !streetPts.length || endDist(longX ? bx0 : by0) <= endDist(longX ? bx1 : by1);
  const minLen = RAMP_LENGTH + 2;
  // Straßenkanten im Rahmen der Zone, als Punktfolge (alle 1 m)
  const streetLoc: V[] = streetEdges.flatMap(([a, b]) => {
    const n = Math.max(1, Math.ceil(dist(a, b)));
    return Array.from({ length: n + 1 }, (_, k) => rotate(add(a, mul(sub(b, a), k / n)), -ang));
  });
  const zx0 = Math.min(...zl.map((p) => p.x)), zx1 = Math.max(...zl.map((p) => p.x)), zy0 = Math.min(...zl.map((p) => p.y)), zy1 = Math.max(...zl.map((p) => p.y));
  // Seiten des Gebäuderechtecks zur Straße (Nutzer 03.12.2026): dort bleibt die Garage unter den Gebäuden (Außenwände bis ins UG);
  // wachsen darf sie nur über die übrigen Seiten (Abstandsflächen zum Nachbarn), bei Leipziger Str. 1 nach Norden
  const zExt = { '-x': zx0, '+x': zx1, '-y': zy0, '+y': zy1 } as const;
  type Side = keyof typeof zExt;
  const SIDES: Side[] = ['-x', '+x', '-y', '+y'];
  const coord = (q: V, sd: Side) => (sd[1] === 'x' ? q.x : q.y);
  // Zonenrand je Meter; eine Seite liegt zur Straße, wenn der Rand an ihr überwiegend Straße ist (Ecken zählen nicht)
  const zoneLoc: V[] = Z.flatMap((a, i) => {
    const b = Z[(i + 1) % Z.length]!;
    const n = Math.max(1, Math.ceil(dist(a, b)));
    return Array.from({ length: n }, (_, k) => rotate(add(a, mul(sub(b, a), k / n)), -ang));
  });
  const streetSide = (sd: Side): boolean => {
    const near = zoneLoc.filter((q) => Math.abs(coord(q, sd) - zExt[sd]) < 3);
    const st = near.filter((q) => streetLoc.some((r) => Math.abs(r.x - q.x) + Math.abs(r.y - q.y) < 1.5));
    return near.length > 0 && st.length > near.length / 2;
  };
  const street = Object.fromEntries(SIDES.map((sd) => [sd, streetSide(sd)])) as Record<Side, boolean>;
  const growable = SIDES.filter((sd) => !street[sd]);
  const { a: aisleW } = gp(props);
  /** Seiten, die bis an die Grenze wachsen dürfen (angeschnitten); die übrigen nur so weit, wie die Garage ein Rechteck bleibt */
  let clipSides: ReadonlySet<Side> | 'all' = new Set<Side>();
  /** s ≥ 0: building rectangle grown by s (nur über Seiten ohne Straße); s < 0: cut back by −s along the long side */
  const extent = (s: number, forceBand = false): V[] | null => {
    let x0 = bx0, x1 = bx1, y0 = by0, y1 = by1;
    const grows = (sd: Side) => !growable.length || growable.includes(sd);
    if (s >= 0) {
      // Nutzer 04.12.2026: Außenwände laufen bis ins UG durch, die Garage bleibt möglichst ein Rechteck – je Seite nur so weit
      // wachsen, wie der neue Streifen ganz im Grundstück liegt (kein Anschnitt an der Grenze, keine geknickten Ränder); nur die
      // Seiten in clipSides wachsen voll und werden an der Grenze beschnitten
      const fit = (q: V[]) => polygonInside(q, zl, 0.05);
      const grow = (sd: Side, mk: (g: number) => V[]): number => {
        if (clipSides === 'all' || clipSides.has(sd)) return s;
        if (!fit(mk(0.05))) return 0;
        if (fit(mk(s))) return s;
        let lo = 0.05, hi = s;
        for (let i = 0; i < 12; i++) {
          const m = (lo + hi) / 2;
          if (fit(mk(m))) lo = m;
          else hi = m;
        }
        return lo < 0.5 ? 0 : lo;
      };
      const R = (ax: number, ay: number, bx: number, by: number): V[] => [{ x: ax, y: ay }, { x: bx, y: ay }, { x: bx, y: by }, { x: ax, y: by }];
      if (grows('-y')) y0 -= grow('-y', (g) => R(x0, y0 - g, x1, y0));
      if (grows('+y')) y1 += grow('+y', (g) => R(x0, y1, x1, y1 + g));
      if (grows('-x')) x0 -= grow('-x', (g) => R(x0 - g, y0, x0, y1));
      if (grows('+x')) x1 += grow('+x', (g) => R(x1, y0, x1 + g, y1));
    } else if (longX) {
      if (keepStart) x1 = Math.max(x0 + minLen, x1 + s);
      else x0 = Math.min(x1 - minLen, x0 - s);
    } else if (keepStart) y1 = Math.max(y0 + minLen, y1 + s);
    else y0 = Math.min(y1 - minLen, y0 - s);
    const parts: V[][] = [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]];
    // Zufahrt aus dem Straßenraum (Nutzer 20.11.2026): berührt die Garage keine Straße, führt ein Streifen auf einer Seite ohne
    // Straße (neben den Gebäuden, mindestens eine Gassenbreite) bis an die Straße – dort liegt die offene Rampe quer zur Straße
    // (Nutzer 03.12.2026). Nur ohne solche Seite rückt die ganze Seite an die Straße (früheres Verhalten).
    if (streetLoc.length) {
      const touch = streetLoc.some((q) => q.x >= x0 - 0.5 && q.x <= x1 + 0.5 && q.y >= y0 - 0.5 && q.y <= y1 + 0.5);
      if (!touch || forceBand) {
        const gap = (q: V) => Math.max(x0 - q.x, q.x - x1, 0) + Math.max(y0 - q.y, q.y - y1, 0);
        const m = streetLoc.reduce((b, q) => (gap(q) < gap(b) ? q : b), streetLoc[0]!);
        // erzwungen (Rampe neben den Gebäuden statt durchs Haus): zur Straßenseite, neben der eine Seite ohne Straße wachsen darf
        const toward: Side | null = forceBand
          ? (SIDES.find((sd) => street[sd] && growable.some((g) => g[1] !== sd[1])) ?? null)
          : m.x < x0 ? '-x' : m.x > x1 ? '+x' : m.y < y0 ? '-y' : m.y > y1 ? '+y' : null;
        const lateral = growable.filter((sd) => toward && sd[1] !== toward[1]);
        if (toward && lateral.length) {
          // die Seite, deren Streifen am kürzesten zur Straße führt (bei Gleichstand die mit mehr Platz bis zur Grenze)
          const room = (sd: Side) => Math.abs(zExt[sd] - (sd === '-x' ? x0 : sd === '+x' ? x1 : sd === '-y' ? y0 : y1));
          const sd = [...lateral].sort((p, q) => room(q) - room(p))[0]!;
          // breit genug für eine Rampenlage an der Straßenkante (Gassenbreite + 2 m, rampCandidates)
          const w = Math.max(aisleW + 3, s);
          let bx = [x0, x1], by = [y0, y1];
          if (sd === '-x') bx = [Math.min(x0, bx0 - w), bx0];
          if (sd === '+x') bx = [bx1, Math.max(x1, bx1 + w)];
          if (sd === '-y') by = [Math.min(y0, by0 - w), by0];
          if (sd === '+y') by = [by1, Math.max(y1, by1 + w)];
          if (toward === '-x') bx = [zx0 - 1, bx[1]!];
          if (toward === '+x') bx = [bx[0]!, zx1 + 1];
          if (toward === '-y') by = [zy0 - 1, by[1]!];
          if (toward === '+y') by = [by[0]!, zy1 + 1];
          parts.push([{ x: bx[0]!, y: by[0]! }, { x: bx[1]!, y: by[0]! }, { x: bx[1]!, y: by[1]! }, { x: bx[0]!, y: by[1]! }]);
        } else if (!forceBand) {
          if (m.x < x0) x0 = zx0 - 1;
          else if (m.x > x1) x1 = zx1 + 1;
          if (m.y < y0) y0 = zy0 - 1;
          else if (m.y > y1) y1 = zy1 + 1;
          parts[0] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
        }
      }
    }
    let shape: [Ring, ...Ring[]][];
    try {
      const rs = parts.map((q) => [toRing(q.map((p) => rotate(p, ang)))] as [Ring]);
      shape = polygonClipping.union(rs[0]!, ...rs.slice(1)) as [Ring, ...Ring[]][];
    } catch {
      shape = [[toRing(parts[0]!.map((p) => rotate(p, ang)))]];
    }
    const res = safeClip('intersection', [toRing(Z)], [shape]) as [Ring, ...Ring[]][];
    const big = res.map((pg) => fromRing(pg[0])).sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0];
    return big && Math.abs(polygonArea(big)) > 50 ? ensureCCW(cleanRing(big)) : null;
  };
  const coresIn = (P: V[]) => cores.filter((c) => c.some((p) => polygonInside([p], P, 0.01)));
  const sMin = -Math.max(0, longLen - minLen);
  const sMax = grow0 + 1;
  const limit = Math.max(1, Math.floor(maxLevels));
  // rechteckig bleiben, wenn die größte rechteckige Garage den Bedarf ohne zusätzliche Ebene fasst (ein zweites UG kostet mehr als
  // ein schräger Rand); sonst nur die eine Seite bis an die Grenze, die dafür reicht; erst dann alle (früheres Verhalten)
  {
    const levelsOf = (k: number) => (k > 0 ? Math.ceil(required / k) : Infinity);
    const spotsWith = (c: ReadonlySet<Side> | 'all') => {
      clipSides = c;
      const P = extent(sMax);
      return P ? bestRamp(P, coresIn(P), streetEdges, props, 8, true, buildingParts).spots : 0;
    };
    const full = Math.min(limit, levelsOf(spotsWith('all')));
    const opts: ReadonlySet<Side>[] = [new Set<Side>(), ...growable.map((sd) => new Set<Side>([sd]))];
    let pick: ReadonlySet<Side> | 'all' = 'all';
    let best = -1;
    for (const c of opts) {
      const n = spotsWith(c);
      // die erste Stufe (keine, dann eine Seite), die ohne mehr Ebenen auskommt; unter den Einzelseiten die mit den meisten Plätzen
      if (levelsOf(n) > full) continue;
      if (c.size === 0) { pick = c; break; }
      if (n > best) { best = n; pick = c; }
    }
    clipSides = pick;
  }
  // capacity of the largest garage with the full ramp search (the quick estimate may fall short and cost a level)
  const Pmax = extent(sMax);
  // Größenwahl grob: Rampe nach dem Layout über alle Aufstellungen ohne Feinstufe (nur eine Aufstellung schätzte mittlere Größen
  // bis zur Hälfte zu niedrig – die Garage wurde viel zu groß). Der Gewinner auf der größten Fläche kommt sicher in die volle Suche.
  const hint = !props.arrangement && Pmax ? coarseLayout(Pmax, coresIn(Pmax), props).key : null;
  const fullProps = hint ? { ...props, hint } : props;
  // die grobe Zählung (ohne Feinstufe) liegt eher unter dem vollen Layout – die Garage wird so eher etwas größer als nötig, nie zu
  // klein; hochrechnen ging schief, weil die volle Zahl mit der Größe springt (22.11.2026)
  const quick = (s: number) => {
    const P = extent(s);
    return P ? bestRamp(P, coresIn(P), streetEdges, props, 8, true, buildingParts).spots : 0;
  };
  const full = Pmax ? bestRamp(Pmax, coresIn(Pmax), streetEdges, fullProps, 8, false, buildingParts).spots : 0;
  if (full <= 0) return null;
  let levels = limit;
  for (let L = 1; L <= limit; L++)
    if (full * L >= required) {
      levels = L;
      break;
    }
  const need = Math.ceil(required / levels);
  let s = sMax;
  // Nutzer 20.11.2026: lieber das ganze Grundstück im 1. UG als ein 2. UG auf kleinerer Fläche – verkleinert wird nur,
  // wenn eine Ebene reicht; braucht es mehrere, bleibt jede so groß wie möglich
  if (full >= need && levels === 1) {
    // smallest size that still holds the demand
    let lo = sMin;
    let hi = sMax;
    if (quick(lo) >= need) hi = lo;
    else
      for (let i = 0; i < 12 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        if (quick(mid) >= need) hi = mid;
        else lo = mid;
      }
    s = hi;
  }
  // final layout with the full ramp search; if the finer ramp choice falls short, grow a little
  for (let k = 0; k < 6; k++) {
    const P = extent(s)!;
    const cs = coresIn(P);
    let r = bestRamp(P, cs, streetEdges, fullProps, 8, false, buildingParts);
    let PP = P;
    // Rampe durchs Haus (Tor) oder längs: lieber eine offene Querrampe neben den Gebäuden in einem Streifen über eine Seite ohne
    // Straße (Nutzer 03.12.2026, Leipziger Str. 1: nach Norden), wenn die Plätze damit reichen
    if ((r.cls ?? 0) > 0 && growable.length) {
      const PB = extent(Math.max(s, 0), true);
      if (PB && Math.abs(polygonArea(PB)) > Math.abs(polygonArea(P)) + 1) {
        const rb = bestRamp(PB, coresIn(PB), streetEdges, fullProps, 8, false, buildingParts);
        if (rb.ramp && rb.cls === 0 && rb.spots * levels >= Math.min(required, r.spots * levels)) {
          r = rb;
          PP = PB;
        }
      }
    }
    if (r.spots * levels >= required || s >= sMax) {
      const wanted = Math.ceil(required / Math.max(1, r.spots));
      return { polygon: PP, ramp: r.ramp, cores: coresIn(PP), spotsPerLevel: r.spots, levels, spots: r.spots * levels, limited: wanted > limit, hint };
    }
    s = Math.min(sMax, s + 2);
  }
  // reicht es nach sechs Schritten noch nicht: die größte Garage (früher: gar keine – 22.11.2026)
  if (Pmax) {
    const cs = coresIn(Pmax);
    const r = bestRamp(Pmax, cs, streetEdges, fullProps, 8, false, buildingParts);
    if (r.spots > 0) return { polygon: Pmax, ramp: r.ramp, cores: cs, spotsPerLevel: r.spots, levels, spots: r.spots * levels, limited: Math.ceil(required / r.spots) > limit, hint };
  }
  return null;
}

/**
 * Ring bereinigen, ohne Ecken zu verlieren: erst fast doppelte Punkte zusammenfassen (einer bleibt), dann Punkte auf einer
 * Geraden einzeln entfernen. (dropCollinear prüft alle Punkte gleichzeitig und verliert bei zwei fast gleichen Ecken beide.)
 */
function cleanRing(p0: V[]): V[] {
  let p = p0.filter((q, i) => dist(q, p0[(i + 1) % p0.length]) > 0.02);
  for (let changed = true; changed && p.length > 3; ) {
    changed = false;
    for (let i = 0; i < p.length && p.length > 3; i++) {
      const a = p[(i - 1 + p.length) % p.length], q = p[i], b = p[(i + 1) % p.length];
      if (Math.abs(cross(sub(q, a), sub(b, q))) <= 1e-3 * dist(a, q) * dist(q, b) + 1e-9) {
        p = p.filter((_, k) => k !== i);
        changed = true;
        i--;
      }
    }
  }
  return p.length >= 3 ? p : p0;
}


// ------------------------------------------------------------------------------------------------------------------
// Restflächen (Nutzer 20.11.2026, Dok. 63): was weder Stellplatz noch Fahrfläche ist – Fahrgassen, Quergassen und die
// Gasse vor jedem Stellplatz in voller Tiefe, Rampe mit Zonen, Kerne. Im Raster der Reihen in Rechtecke zerlegt (größtes
// zuerst, mindestens 1,5 m breit), genau auf Umriss und Sperrflächen zugeschnitten. Eine Restfläche ist zugänglich, wenn sie
// an eine Fahrfläche, einen Kern oder eine zugängliche Restfläche grenzt. Keine Restfläche nimmt einem Stellplatz die Zufahrt.
// ------------------------------------------------------------------------------------------------------------------
export interface GarageRestArea {
  ring: V[];
  area: number;
  /** über eine Fahrfläche, einen Kern oder eine Nachbarfläche erreichbar */
  access: boolean;
}

/** die volle Fahrgasse vor einem Stellplatz (senkrecht: eingestellte Breite; schräg: Einbahngasse des Winkels) */
export function fullAisleOf(props: GarageProps): (s: V[]) => number {
  const { a } = gp(props);
  const depthOf = aisleDepth(props);
  return (s) => {
    const u = norm(sub(s[1], s[0]));
    // senkrechte Plätze: die volle Gasse; Längsparker (Front länger als tief) und schräge: ihre Gasse
    return Math.abs(dot(u, sub(s[3], s[0]))) < 0.05 && dist(s[0], s[1]) < 1.8 * dist(s[0], s[3]) ? a : depthOf(s);
  };
}

export function garageRest(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, layout: GarageLayout, minArea = 3): GarageRestArea[] {
  const P = ensureCCW(outline);
  if (P.length < 3) return [];
  const ang = layout.frame ?? mainAngle(P);
  const full = fullAisleOf(props);
  const zones = layout.rampZones;
  const fronts = layout.spots.map((s) => frontAisle(s, full(s)));
  const coreList = cores.map((c) => ensureCCW(c));
  const drive = [...(layout.drives ?? []), ...fronts, ...(zones ? [zones.body, zones.occupied, ...zones.maneuvering] : [])];
  const blockers = [...layout.spots, ...drive, ...coreList];
  const loc = (q: V[]) => q.map((p) => rotate(p, -ang));
  const PL = loc(P);
  const x0 = Math.min(...PL.map((p) => p.x)), y0 = Math.min(...PL.map((p) => p.y));
  const nx = Math.ceil((Math.max(...PL.map((p) => p.x)) - x0) / CELL) + 1;
  const ny = Math.ceil((Math.max(...PL.map((p) => p.y)) - y0) / CELL) + 1;
  const at = (i: number, j: number): V => ({ x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL });
  const free = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (pointIn(at(i, j), PL)) free[j * nx + i] = 1;
  for (const b of blockers) {
    const q = loc(b);
    // Zellen, die die Sperrfläche auch nur berühren (Mittelpunkt bis eine halbe Zelle außerhalb)
    const g = q.length >= 3 ? q : [];
    if (!g.length) continue;
    const i0 = Math.max(0, Math.floor((Math.min(...g.map((p) => p.x)) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(...g.map((p) => p.x)) - x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(...g.map((p) => p.y)) - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((Math.max(...g.map((p) => p.y)) - y0) / CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        if (free[k] && pointIn(at(i, j), g)) free[k] = 0;
      }
  }
  // größte Rechtecke freier Zellen (Histogramm je Zeile), mindestens 3 × 3 Zellen
  const rects: { i0: number; i1: number; j0: number; j1: number }[] = [];
  // mindestens 2 × 2 Zellen (1 m); kleinere und schmale Reste schlägt basement.ts dem Nachbarraum zu
  const MIN = 2;
  for (let iter = 0; iter < 500; iter++) {
    const h = new Int32Array(nx);
    let best: { i0: number; i1: number; j0: number; j1: number } | null = null;
    let bestA = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) h[i] = free[j * nx + i] ? h[i] + 1 : 0;
      const st: number[] = [];
      for (let i = 0; i <= nx; i++) {
        const cur = i < nx ? h[i] : 0;
        while (st.length && h[st[st.length - 1]] >= cur) {
          const top = st.pop()!;
          const H = h[top];
          const left = st.length ? st[st.length - 1] + 1 : 0;
          const W = i - left;
          if (H >= MIN && W >= MIN && H * W > bestA) {
            bestA = H * W;
            best = { i0: left, i1: i - 1, j0: j - H + 1, j1: j };
          }
        }
        st.push(i);
      }
    }
    if (!best || bestA * CELL * CELL < Math.min(minArea, 1)) break;
    for (let j = best.j0; j <= best.j1; j++) for (let i = best.i0; i <= best.i1; i++) free[j * nx + i] = 0;
    rects.push(best);
  }
  // genau zuschneiden: Rechteck ∩ Umriss − Sperrflächen
  const bb = blockers.map(lbOf);
  const out: GarageRestArea[] = [];
  for (const r of rects) {
    const rl: V[] = [{ x: x0 + r.i0 * CELL, y: y0 + r.j0 * CELL }, { x: x0 + (r.i1 + 1) * CELL, y: y0 + r.j0 * CELL }, { x: x0 + (r.i1 + 1) * CELL, y: y0 + (r.j1 + 1) * CELL }, { x: x0 + r.i0 * CELL, y: y0 + (r.j1 + 1) * CELL }];
    const rw = rl.map((p) => rotate(p, ang));
    const b = lbOf(rw);
    const cut = bb.filter((o) => o.x1 > b.x0 && o.x0 < b.x1 && o.y1 > b.y0 && o.y0 < b.y1).map((o) => [toRing(o.poly)]);
    let res = safeClip('intersection', [toRing(P)], [[toRing(rw)]]);
    if (cut.length) res = safeClip('difference', res, cut);
    for (const pg of res) {
      const ring = cleanRing(fromRing(pg[0]));
      const area = Math.abs(polygonArea(ring));
      if (ring.length >= 3 && area >= minArea) out.push({ ring: ensureCCW(ring), area, access: false });
    }
  }
  // keine Restfläche darf eine Zufahrt sperren (bei Layouts ohne Fahrflächen, z. B. dem Ringlayout)
  const oneWay = !!layout.arrangement && layout.arrangement !== 'ring' && !layout.arrangement.startsWith('90');
  // Maßstab ist die Erreichbarkeit ohne Restflächen (22.11.2026): bei geteilten Garagen erreicht die Prüfung von der Rampe aus nicht
  // jeden Platz der Teilbereiche – gegen alle Plätze gemessen fiel jede Fläche durch (keine Nebenräume, über hundert Prüfungen)
  const spotsN = reachableWith(P, cores, ramp, props, [], layout.spots, oneWay).length;
  const ok = (list: GarageRestArea[]) => reachableWith(P, cores, ramp, props, list.map((x) => x.ring), layout.spots, oneWay).length >= spotsN;
  let kept: GarageRestArea[] = [];
  const tryAdd = (chunk: GarageRestArea[]) => {
    if (!chunk.length) return;
    if (ok([...kept, ...chunk])) kept.push(...chunk);
    else if (chunk.length > 1) {
      tryAdd(chunk.slice(0, chunk.length >> 1));
      tryAdd(chunk.slice(chunk.length >> 1));
    }
  };
  const reached = reachableWith(P, cores, ramp, props, out.map((x) => x.ring), layout.spots, oneWay);
  if (reached.length >= spotsN) kept = out;
  else {
    // verdächtig sind nur Restflächen nahe einem Platz, der mit allen Flächen nicht mehr erreicht wird (22.11.2026: die Halbierung über
    // alle Flächen kostete bei großen Garagen über hundert Erreichbarkeitsprüfungen); die übrigen bleiben, wenn es ohne die
    // verdächtigen geht – sonst wie bisher über alle
    const lost = layout.spots.filter((sp) => !reached.includes(sp));
    const g = gp(props);
    const radius = g.d + g.a + 3;
    const suspect = out.filter((r) => lost.some((sp) => polygonDistance(r.ring, sp) < radius));
    const safe = out.filter((r) => !suspect.includes(r));
    if (suspect.length < out.length && ok(safe)) {
      kept = [...safe];
      tryAdd(suspect);
    } else tryAdd(out);
  }
  // Zugang: an Fahrfläche oder Kern, sonst über eine zugängliche Nachbarfläche
  const near = (q: V[], list: V[][], tol: number) => {
    const b = lbOf(q);
    return list.some((o) => {
      const c = lbOf(o);
      return c.x1 > b.x0 - tol && c.x0 < b.x1 + tol && c.y1 > b.y0 - tol && c.y0 < b.y1 + tol && polygonDistance(q, o) <= tol;
    });
  };
  for (const x of kept) x.access = near(x.ring, coreList, 0.8) || near(x.ring, drive, 0.8);
  for (let changed = true; changed; ) {
    changed = false;
    for (const x of kept)
      if (!x.access && near(x.ring, kept.filter((y) => y.access).map((y) => y.ring), 0.6)) {
        x.access = true;
        changed = true;
      }
  }
  return kept;
}
