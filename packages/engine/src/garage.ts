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
import { garageRuleOf, minAisleByRule, rampSectionOf, spotSpec, type GarageSizeLevel } from './garageRules.js';
import { garageNet, garageNetIn, layoutValue } from './garageNet.js';
import { COLUMN_GRID_DEFAULT, placeColumns, type ColumnGrid } from './garageColumns.js';
import { add, cross, dist, distToPolygonBoundary, dot, ensureCCW, mul, norm, polygonArea, polygonDistance, polygonInside, pointInPolygon, rayCast, rotate, sub, type V } from './geometry.js';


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
 * Rahmen eines Garagenumrisses (Grad): die Richtung, in der die meisten Wandmeter liegen (modulo 90°, auf 1° gebündelt), davon die
 * längste Kante. Nutzer 07.12.2026 (2): die Garage folgt genau den Außenwänden, auch einer schrägen Hüllkante oder einem leicht
 * gedrehten Baukörper – deren lange Kante darf den Rahmen der Reihen nicht drehen, wenn die übrigen Wände im Gebäuderaster liegen.
 */
export function garageFrame(p: V[]): number {
  const cls: { ang: number; sum: number; best: number; dir: number }[] = [];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]!;
    const l = dist(a, b);
    if (l < 0.5) return;
    const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const m = ((ang % 90) + 90) % 90;
    const c = cls.find((x) => Math.min(Math.abs(x.ang - m), 90 - Math.abs(x.ang - m)) < 1);
    if (!c) cls.push({ ang: m, sum: l, best: l, dir: ang });
    else {
      c.sum += l;
      if (l > c.best) { c.best = l; c.dir = ang; }
    }
  });
  if (!cls.length) return mainAngle(p);
  return cls.reduce((x, y) => (y.sum > x.sum ? y : x)).dir;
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
  /** Maßstufe, aus der Breite, Tiefe und Gasse stammen (basement.ts garagePropsOf) – nur zur Anzeige und für den Merkschlüssel */
  sizeLevel?: GarageSizeLevel | 'custom' | null;
  /**
   * Breite nach Lage (Dok. 116): ein Platz mit Wand, Kern oder Rampe näher als `gap` an einer Längsseite braucht `one`, an beiden
   * `both` (fitSpotWidths); fehlt = keine Prüfung
   */
  edgeWidths?: { one: number; both: number; gap: number; end?: number } | null;
  /**
   * zweite, breitere Fahrgasse (m), die mitgerechnet wird (Maßstufe Empfehlung: 6,00 und 6,50 m) – es gilt die mit mehr Plätzen, bei
   * Gleichstand die breitere. Der Generator ist über die Gassenbreite nicht monoton (60×45: mit 6,00 m bleibt ein 3-m-Streifen leer).
   */
  aisleWider?: number | null;
  /**
   * weitere Paare Platzbreite/Gasse (m), die mitgerechnet werden – es gilt das mit den meisten Plätzen, bei Gleichstand das spätere
   * (Maßstufe Mindestmaß: Zeilen der Landestabelle, Dok. 116 Stufe C; Empfehlung: Gasse 6,50 neben 6,00)
   */
  sizeVariants?: { spotWidth: number; aisleWidth: number }[] | null;
  /** Stützenraster (Dok. 116 Stufe D, Kurzspann); fehlt = ohne Stützen */
  columns?: ColumnGrid | null;
  /** intern: das Gassennetz nicht gegen die Reihenmuster antreten lassen (Rasterprüfung, Suchläufe) */
  noNet?: boolean;
}

/**
 * Eigenschaften der Garage aus den Parken-Eigenschaften (Dok. 116): die Maßstufe (leer = 'standard') bestimmt Breite, Tiefe und Gasse
 * nach Land; 'custom' nimmt die eingegebenen Werte. Dazu die Breiten für begrenzte Plätze (fitSpotWidths).
 */
export function garageSizeProps(pr: { spotWidth?: number; spotDepth?: number; aisleWidth?: number; garage?: { land?: string | null; sizeLevel?: GarageSizeLevel | 'custom' | null; columns?: 'short' | 'none' | null } | null }): Pick<GarageProps, 'spotWidth' | 'spotDepth' | 'aisleWidth' | 'sizeLevel' | 'edgeWidths' | 'aisleWider' | 'sizeVariants' | 'columns'> {
  const level = pr.garage?.sizeLevel ?? 'standard';
  const s = spotSpec(pr.garage?.land ?? null, level, { spotWidth: pr.spotWidth, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth });
  const sizeVariants = s.variants.map((v) => ({ spotWidth: v.free, aisleWidth: v.aisle }));
  return { spotWidth: s.free, spotDepth: s.depth, aisleWidth: s.aisle, sizeLevel: level, edgeWidths: { one: s.oneSide, both: s.bothSides, gap: s.obstacleDistance, end: s.end }, ...(sizeVariants.length ? { sizeVariants } : {}), columns: (pr.garage?.columns ?? 'short') === 'short' ? COLUMN_GRID_DEFAULT : null };
}

export interface GarageLayout {
  /** spot rectangles: [front-start, front-end, back-end, back-start] */
  spots: V[][];
  /** Stützenquerschnitte (Stützenraster, Dok. 116 Stufe D) */
  columns?: V[][];
  /** Nummern der barrierefreien Plätze in `spots` (Dok. 116 Stufe F, nur 1. UG) */
  accessible?: number[];
  /** gewähltes Paar Platzbreite/Gasse, wenn es von den Eigenschaften abweicht (sizeVariants) */
  sizes?: { spotWidth: number; aisleWidth: number };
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
  /** Schleppkurve hinter der Rampenmündung (Fahrzeugkörper), die frei von Stellplätzen gehalten wurde – zur Darstellung */
  rampTurn?: V[][];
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
/**
 * Bemessungsfahrzeug für die Schleppkurve (Nutzer 09.12.2026: „Wenderadien vor der Rampe bedenken“; Vorbild Spacio: Fahrzeugkörper
 * entlang Gerade–Bogen–Gerade abfahren statt eines pauschalen Radius). Pkw 4,70 × 1,80 m, Radstand 2,70 m, Überhang vorn 0,90 m,
 * Wendekreis 11,50 m (EAR / M-GarVO-Kommentar: Wendekreis ≤ 11,5 m; Spacio: L 4,7, B 1,8)
 */
export const DESIGN_CAR = { L: 4.7, W: 1.8, wb: 2.7, fo: 0.9, turn: 11.5 };
/** Radius der Hinterachsmitte bei vollem Lenkeinschlag (wie Spacio: √(Ro² − (Radstand + Überhang)²) − B/2) */
export const RAMP_TURN_R = Math.sqrt((DESIGN_CAR.turn / 2) ** 2 - (DESIGN_CAR.wb + DESIGN_CAR.fo) ** 2) - DESIGN_CAR.W / 2;

/**
 * Fahrzeugkörper (Rechtecke, Abstand `mg` rundum) eines Pkw, der aus der Rampenmündung fährt, `s0` m geradeaus und dann mit vollem
 * Einschlag um 90° nach `sg` (+1: Richtung ramp[0]→ramp[1], −1: Gegenrichtung) abbiegt und 2 m weiterfährt – alle 0,5 m Weg.
 * Der erste Körper steht mit der Front an der Mündung.
 */
export function rampTurnBodies(ramp: V[], sg: 1 | -1, s0: number, mg = 0.3): V[][] {
  if (ramp.length !== 4) return [];
  const { L, W, wb, fo } = DESIGN_CAR;
  const ro = Math.max(0.3, L - wb - fo), R = RAMP_TURN_R;
  const e0 = mul(add(ramp[0], ramp[1]), 0.5), e1 = mul(add(ramp[2], ramp[3]), 0.5);
  const u = norm(sub(e1, e0)), ws = mul(norm(sub(ramp[1], ramp[0])), sg);
  const body = (p: V, h: V): V[] => {
    const n = { x: -h.y, y: h.x }, b = -ro - mg, f = wb + fo + mg, c = W / 2 + mg;
    return [add(add(p, mul(h, b)), mul(n, c)), add(add(p, mul(h, f)), mul(n, c)), add(add(p, mul(h, f)), mul(n, -c)), add(add(p, mul(h, b)), mul(n, -c))];
  };
  const out: V[][] = [];
  // gerade: Hinterachse von „Front an der Mündung“ bis s0 hinter der Mündung
  const a0 = -(wb + fo);
  for (let s = a0; s < s0; s += 0.5) out.push(body(add(e1, mul(u, s)), u));
  const P0 = add(e1, mul(u, s0)), C = add(P0, mul(ws, R));
  const steps = Math.max(2, Math.ceil(((Math.PI / 2) * R) / 0.5));
  for (let k = 0; k <= steps; k++) {
    const th = (k / steps) * (Math.PI / 2);
    const p = add(C, add(mul(ws, -R * Math.cos(th)), mul(u, R * Math.sin(th))));
    out.push(body(p, norm(add(mul(u, Math.cos(th)), mul(ws, Math.sin(th))))));
  }
  const P1 = add(C, mul(u, R));
  for (let s = 0.5; s <= 2 + 1e-9; s += 0.5) out.push(body(add(P1, mul(ws, s)), ws));
  return out;
}

/**
 * Wendefläche vor der Rampe: ein Pkw kommt aus der Mündung nach links oder rechts um die Ecke – die Kurve darf an der Mündung oder
 * bis 30 m weiter beginnen (rampTurnStarts). `free` prüft einen Punkt (Ecken und Kantenmitten jedes Fahrzeugkörpers mit 0,3 m Abstand)
 */
export function rampTurnFree(ramp: V[], aisle: number, free: (p: V) => boolean): boolean {
  if (ramp.length !== 4) return true;
  const pts = (q: V[]) => q.flatMap((p, i) => [p, mul(add(p, q[(i + 1) % 4]!), 0.5)]);
  const a0 = -(DESIGN_CAR.wb + DESIGN_CAR.fo);
  for (const sg of [1, -1] as const)
    for (const s0 of rampTurnStarts(aisle)) {
      const bs = rampTurnBodies(ramp, sg, s0);
      // die Gerade bis s0: stößt sie an, stößt auch jeder spätere Kurvenbeginn an
      const nStraight = Math.ceil((s0 - a0) / 0.5 - 1e-9);
      if (!bs.slice(0, nStraight).every((q) => pts(q).every(free))) break;
      if (bs.slice(nStraight).every((q) => pts(q).every(free))) return true;
    }
  return false;
}

/**
 * Schleppkurve hinter der Rampe frei räumen (Nutzer 10.12.2026: „ein Auto kam fast nie um die Kurve, ohne mit einem Stellplatz oder
 * Nebenraum zu kollidieren“; Vorbild Spacio: Stellplätze unter der überstrichenen Fläche entfallen). Aus Richtung (links/rechts) und
 * Kurvenbeginn (an der Mündung bis zwei Gassen weiter) gilt die Lage, deren Fahrzeugkörper in Umriss bzw. Rampe bleiben, keinen Kern
 * und keinen Raum berühren und die wenigsten geparkten Fahrzeuge treffen; diese Plätze entfallen. Geht keine Lage ohne Raum, gilt die
 * mit den wenigsten berührten Räumen.
 */
/**
 * überstrichene Fläche der Fahrzeugkörper als Vieleck. Die rund 60 sich überlappenden Rechtecke ließen polygon-clipping an Rundungsfehlern
 * scheitern („Unable to pop() SweepEvent“): je drei aufeinanderfolgende Körper werden zur konvexen Hülle (Abstand 0,5 m Weg – die
 * Hülle deckt kaum mehr), auf Millimeter gerundet und dann vereinigt; scheitert auch das, auf Zentimeter. null: nicht vereinigbar
 */
export function rampSweep(bodies: V[][]): [number, number][][][] | null {
  if (!bodies.length) return null;
  for (const grid of [1000, 100]) {
    const r = (v: number) => Math.round(v * grid) / grid;
    const parts: [number, number][][][] = [];
    for (let i = 0; i < bodies.length; i += 2) {
      const h = hullOf(bodies.slice(i, i + 3).flat()).map((p) => [r(p.x), r(p.y)] as [number, number]);
      if (h.length >= 3) parts.push([[...h, h[0]!]]);
    }
    try {
      let acc: [number, number][][][] = [parts[0]!];
      for (let i = 1; i < parts.length; i++) acc = polygonClipping.union(acc, parts[i]!);
      return acc;
    } catch {
      /* gröber runden */
    }
  }
  return null;
}

/** Ziele je Ausgang, zu denen ein gerader bzw. rechtwinkliger Anschluss probiert wird (Nutzer 10.12.2026: keine Treppenwege) */
const LINK_TRIES = 60;
/** Kurvenbeginn hinter der Mündung (m): an der Mündung, halbe und ganze Gasse, dann je Meter bis 30 m (eine Gasse kann erst hinter einem Kern abzweigen) */
export function rampTurnStarts(aisle: number): number[] {
  const out = [0, aisle / 2, aisle];
  for (let s = Math.ceil(aisle + 0.5); s <= 30; s++) out.push(s);
  return out;
}

export function rampTurnClear(ramp: V[], outline: V[], cores: V[][], rooms: V[][], spots: V[][], aisle: number, soft: V[][] = []): { spots: V[][]; bodies: V[][] | null } {
  if (ramp.length !== 4) return { spots, bodies: null };
  const pts = (q: V[]) => q.flatMap((p, i) => { const b = q[(i + 1) % q.length]!, k = Math.max(1, Math.ceil(dist(p, b) / 0.5)); return Array.from({ length: k }, (_, t) => add(p, mul(sub(b, p), t / k))); });
  const inside = (p: V) => pointInPolygon(p, outline) || pointInPolygon(p, ramp);
  const touches = (q: V[], r: V[]) => pts(q).some((p) => pointInPolygon(p, r)) || r.some((p) => pointInPolygon(p, q));
  // geparktes Fahrzeug: 1,80 m breit mittig, 4,70 m lang an der Rückwand des Platzes
  const { L, W } = DESIGN_CAR;
  const cars = spots.map((s) => {
    const u = norm(sub(s[1]!, s[0]!)), h = norm(sub(s[3]!, s[0]!)), wS = dist(s[0]!, s[1]!), dS = Math.abs(dot(sub(s[3]!, s[0]!), { x: -u.y, y: u.x }));
    const off = (wS - W) / 2, back = Math.max(0, dS - L) / Math.max(1e-6, Math.abs(dot(h, { x: -u.y, y: u.x })));
    const a = add(add(s[0]!, mul(u, off)), mul(h, back)), b = add(a, mul(u, W)), lh = L / Math.max(0.3, Math.abs(dot(h, { x: -u.y, y: u.x })));
    return [a, b, add(b, mul(h, lh)), add(a, mul(h, lh))];
  });
  let best: { bodies: V[][]; hit: Set<number>; cost: number } | null = null;
  for (const s0 of rampTurnStarts(aisle))
    for (const sg of [1, -1] as const) {
      const bodies = rampTurnBodies(ramp, sg, s0, 0.3);
      if (!bodies.length || !bodies.every((q) => pts(q).every(inside)) || bodies.some((q) => cores.some((K) => convexOverlap(q, K, 0.02)))) continue;
      const roomHits = rooms.filter((r) => bodies.some((q) => touches(q, r))).length;
      const hit = new Set<number>();
      cars.forEach((c, i) => { if (bodies.some((q) => convexOverlap(q, c, 0.02))) hit.add(i); });
      // Nebenräume (`soft`) geben nach: je 12 m² überstrichener Fläche wie ein Stellplatz
      let softM2 = 0;
      const hitSoft = soft.filter((r) => bodies.some((q) => touches(q, r)));
      const sw = hitSoft.length ? rampSweep(bodies) : null;
      for (const r of hitSoft) {
        try {
          const ov = polygonClipping.intersection([r.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000] as [number, number])], sw!);
          for (const pg of ov) softM2 += Math.abs(polygonArea(pg[0]!.map(([x, y]) => ({ x, y }))));
        } catch { softM2 += 50; }
      }
      const cost = roomHits * 1000 + hit.size + softM2 / 12 + s0 * 0.02;
      if (!best || cost < best.cost) best = { bodies, hit, cost };
    }
  if (!best) return { spots, bodies: null };
  const b = best;
  return { spots: spots.filter((_, i) => !b.hit.has(i)), bodies: b.bodies };
}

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

/**
 * Zellen außerhalb des Umrisses (1) – je Umriss einmal gerechnet (Performance 09.12.2026: die Erreichbarkeitsprüfung baut das Raster
 * für dieselbe Garage tausendfach; nur Kerne, Nebenräume und Stellplätze ändern sich)
 */
const outsideMemo: { key: string; grid: Uint8Array }[] = [];
function outsideRaster(P: V[], x0: number, y0: number, nx: number, ny: number, at: (i: number, j: number) => V): Uint8Array {
  let key = `${x0},${y0},${nx},${ny}`;
  for (const p of P) key += `;${p.x},${p.y}`;
  const hit = outsideMemo.find((e) => e.key === key);
  if (hit) return hit.grid;
  const grid = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!pointIn(at(i, j), P)) grid[j * nx + i] = 1;
  outsideMemo.push({ key, grid });
  if (outsideMemo.length > 8) outsideMemo.shift();
  return grid;
}

/** Rasterzellen je Vieleck und Raster (makeReach.mark), gemerkt (Performance 09.12.2026) */
const polyCells = new Map<string, Int32Array>();
let polyCellsN = 0;
/** höchstens so viele Zellen insgesamt (≈ 32 MB) */
const POLY_CELLS_MAX = 8_000_000;

/** Raster der Stellplätze (1) je Platzmenge und Raster gemerkt (Performance 09.12.2026) */
const spotMemo: { key: string; grid: Uint8Array }[] = [];
function spotMask(spots: V[][], x0: number, y0: number, nx: number, ny: number, fill: (g: Uint8Array) => void): Uint8Array {
  let key = `${x0},${y0},${nx},${ny}`;
  for (const s of spots) { key += '|'; for (const p of s) key += `${p.x},${p.y};`; }
  const hit = spotMemo.find((e) => e.key === key);
  if (hit) return hit.grid;
  const grid = new Uint8Array(nx * ny);
  fill(grid);
  spotMemo.push({ key, grid });
  if (spotMemo.length > 16) spotMemo.shift();
  return grid;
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
   * obere Schranke für filter(spots).length ohne Raster der Durchfahrten: Plätze, deren Gasse (dieselben Prüfpunkte wie filter) frei von
   * Stellplätzen und festen Hindernissen ist (Performance 11.12.2026)
   */
  freeCount: (spots: V[][], aisleOf: (s: V[]) => number) => number;
  /**
   * wie `filter`, nimmt aber Stellplätze heraus, die die einzige Zufahrt zu anderen versperren, wenn dadurch mehr Plätze erreichbar
   * bleiben (Neustadt 848a, 06.12.2026: eine Reihe vor der Rampenmündung machte die ganze Garage unerreichbar)
   */
  filterOpen: (spots: V[][], aisleOf: (s: V[]) => number) => V[][];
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
/** so viele Raster je Erreichbarkeitsprüfung gemerkt (tidyRows fragt dieselben Platzmengen in mehreren Runden ab) */
const BUILDS_KEEP = 4;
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
  // Zellen eines Vielecks je Raster gemerkt (Performance 09.12.2026): dieselben Kerne, Zonenrechtecke und Rampen kommen bei jeder
  // Zonenvariante wieder; gesetzt wird wie zuvor jede Zelle, deren Mitte im Vieleck liegt
  const rkey = `${x0},${y0},${nx},${ny}|`;
  /** Felder der Breitensuche in deadEnds/open, je Raster einmal angelegt */
  let oSeen: Int32Array | null = null, oVal: Int32Array | null = null, oPar: Int32Array | null = null, oGen = 0;
  const mark = (grid: Uint8Array, poly: V[], v: number) => {
    let key = rkey;
    for (const p of poly) key += `${p.x},${p.y};`;
    let cells = polyCells.get(key);
    if (!cells) {
      const i0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.x)) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(...poly.map((p) => p.x)) - x0) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(...poly.map((p) => p.y)) - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((Math.max(...poly.map((p) => p.y)) - y0) / CELL));
      const out: number[] = [];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointIn(at(i, j), poly)) out.push(j * nx + i);
      cells = Int32Array.from(out);
      polyCells.set(key, cells);
      polyCellsN += cells.length;
      // nach Zellenzahl begrenzt (große Zonen und Umrisse haben 10⁵ Zellen: 4000 Einträge fraßen Gigabytes, Kellertest 10.12.2026)
      while (polyCells.size > 1 && (polyCells.size > 4000 || polyCellsN > POLY_CELLS_MAX)) {
        const k0 = polyCells.keys().next().value!;
        polyCellsN -= polyCells.get(k0)!.length;
        polyCells.delete(k0);
      }
    }
    for (let m = 0; m < cells.length; m++) grid[cells[m]!] = v;
  };
  // fest: außerhalb des Umrisses und auf Kernen/Nebenräumen (das Umrissraster hängt nur vom Umriss ab: gemerkt, Performance 09.12.2026)
  const fixed = Uint8Array.from(outsideRaster(P, x0, y0, nx, ny, at));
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
  /** Chamfer-Abstand 3-4 (Zellen × 3) zur nächsten belegten Zelle; Zellen am Rand des Rasters liegen außerhalb des Umrisses */
  // ganzzahlig (Int32 statt Float32, Performance 11.12.2026): die Werte sind Summen von 3 und 4 – Ergebnis gleich
  const chamfer = (occ: Uint8Array): Int32Array => {
    const D = new Int32Array(nx * ny);
    for (let k = 0; k < D.length; k++) D[k] = occ[k] ? 0 : 1e6;
    for (let j = 1; j < ny; j++)
      for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) {
        let v = D[k]!;
        if (v === 0) continue;
        const a = D[k - 1]! + 3, b = D[k - nx]! + 3, c = D[k - nx - 1]! + 4, d = D[k - nx + 1]! + 4;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (d < v) v = d;
        D[k] = v;
      }
    for (let j = ny - 2; j >= 0; j--)
      for (let i = nx - 2, k = j * nx + nx - 2; i >= 1; i--, k--) {
        let v = D[k]!;
        if (v === 0) continue;
        const a = D[k + 1]! + 3, b = D[k + nx]! + 3, c = D[k + nx + 1]! + 4, d = D[k + nx - 1]! + 4;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (d < v) v = d;
        D[k] = v;
      }
    return D;
  };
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
  // die letzten Ergebnisse gemerkt: filter und deadEnds fragen dieselbe Platzmenge nacheinander ab
  const builds: { key: string; spots: V[][]; r: { occ: Uint8Array; comp: Int32Array; main: number } }[] = [];
  const build = (spots: V[][]) => {
    let h = 0;
    for (const s of spots) for (const p of s) h = (h * 31 + Math.round(p.x * 997) * 7 + Math.round(p.y * 991)) | 0;
    const key = `${spots.length}:${h}`;
    const hit = builds.find((b) => b.key === key && b.spots.length === spots.length && b.spots.every((s, i) => s === spots[i] || (s.length === spots[i]!.length && s.every((p, j) => p.x === spots[i]![j]!.x && p.y === spots[i]![j]!.y))));
    if (hit) return hit.r;
    const r = build0(spots);
    builds.push({ key, spots, r });
    if (builds.length > BUILDS_KEEP) builds.shift();
    return r;
  };
  const build0 = (spots: V[][]) => {
    // Stellplätze als Maske, je Platzmenge und Raster einmal (Performance 09.12.2026); mark setzt nur 1, die Reihenfolge ist egal
    const sm = spotMask(spots, x0, y0, nx, ny, (g) => { for (const s of spots) mark(g, s, 1); });
    // Performance 11.12.2026: Belegung, Abstandsfeld (Chamfer 3-4, Zellen × 3) und Fahrbarkeit in drei statt sechs Durchläufen –
    // Rechnung und Ergebnis wie chamfer() und die Einzelschleifen zuvor. Der Rand des Rasters liegt außerhalb des Umrisses (belegt)
    const N = nx * ny;
    const occ = new Uint8Array(N);
    const D = new Int32Array(N);
    for (let k = 0; k < N; k++) { const o = fixed[k]! | sm[k]!; occ[k] = o; D[k] = o ? 0 : 1e6; }
    for (let j = 1; j < ny; j++)
      for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) {
        let v = D[k]!;
        if (v === 0) continue;
        const a = D[k - 1]! + 3, b = D[k - nx]! + 3, c = D[k - nx - 1]! + 4, d = D[k - nx + 1]! + 4;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (d < v) v = d;
        D[k] = v;
      }
    // befahrbar: Mittelpunkt einer Durchfahrt der vollen Breite (Abstand zu Hindernissen mindestens die halbe Breite); auch die Spur
    // hinter der Mündung braucht eine Durchfahrt (mindestens einspurig) – sonst galt ein 1-m-Spalt zwischen Spur und Gasse als
    // Anschluss (Prüfstand 30.11.2026). Im Rückwärtslauf ist D[k] nach dem Besuch endgültig
    const drive = new Uint8Array(N);
    const T1 = R - LANE_TOL, T2 = RL - REACH_TOL;
    for (let j = ny - 2; j >= 0; j--)
      for (let i = nx - 2, k = j * nx + nx - 2; i >= 1; i--, k--) {
        let v = D[k]!;
        if (v === 0) continue;
        const a = D[k + 1]! + 3, b = D[k + nx]! + 3, c = D[k + nx + 1]! + 4, d = D[k + nx - 1]! + 4;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (d < v) v = d;
        D[k] = v;
        if (v / 3 >= T1 || (rampCells[k] && v / 3 >= T2)) drive[k] = 1;
      }
    // Zellen, die der Rückwärtslauf nicht besucht (Randspalten, letzte Zeile)
    const edge = (k: number) => { if (!occ[k] && (D[k]! / 3 >= T1 || (rampCells[k] && D[k]! / 3 >= T2))) drive[k] = 1; };
    for (let j = 0; j < ny; j++) { edge(j * nx); edge(j * nx + nx - 1); }
    for (let i = 1; i < nx - 1; i++) edge((ny - 1) * nx + i);
    const comp = new Int32Array(N).fill(-1);
    const sizes: number[] = [];
    const hasRamp: boolean[] = [];
    const stack = new Int32Array(N);
    for (let k0 = 0; k0 < N; k0++) {
      if (!drive[k0] || comp[k0]! >= 0) continue;
      const id = sizes.length;
      let n = 0, ramp = false, sp = 0;
      comp[k0] = id;
      stack[sp++] = k0;
      while (sp) {
        const k = stack[--sp]!;
        n++;
        if (rampCells[k]) ramp = true;
        const i = k % nx;
        // Nachbarn ohne Array je Zelle, Reihenfolge wie zuvor: −x, +x, −y, +y
        if (i > 0 && drive[k - 1] && comp[k - 1]! < 0) { comp[k - 1] = id; stack[sp++] = k - 1; }
        if (i < nx - 1 && drive[k + 1] && comp[k + 1]! < 0) { comp[k + 1] = id; stack[sp++] = k + 1; }
        if (k - nx >= 0 && drive[k - nx] && comp[k - nx]! < 0) { comp[k - nx] = id; stack[sp++] = k - nx; }
        if (k + nx < N && drive[k + nx] && comp[k + nx]! < 0) { comp[k + nx] = id; stack[sp++] = k + nx; }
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
    // Fahrflächen als Maske je Raster gemerkt (wie spotMask; mark setzt nur 1)
    const dm = spotMask(drives, x0, y0, nx, ny, (gr) => { for (const d of drives) mark(gr, d, 1); });
    for (let k = 0; k < lane.length; k++) if (dm[k]) lane[k] = 1;
    const ok = (k: number) => k >= 0 && main >= 0 && comp[k] === main && lane[k] === 1;
    let aisles = 0;
    const deadSpots = new Set<number>();
    const links: V[][] = [];
    const far = new Set<number>();
    let longest = 0;
    const fronts = spots.map((s) => add(mul(add(s[0], s[1]), 0.5), mul(aisleDir(s), 0.3)));
    /** Rahmen der Gassen (Grad) für die Anschlüsse über freie Fläche */
    const frameDeg = lines.length ? (Math.atan2(lines[0]!.b.y - lines[0]!.a.y, lines[0]!.b.x - lines[0]!.a.x) * 180) / Math.PI : 0;
    const geo = lines.map((l) => {
      const u = norm(sub(l.b, l.a));
      return { ...l, u, n: { x: -u.y, y: u.x }, L: dist(l.a, l.b) };
    });
    /**
     * Bänder der Gassen je Zellmitte als Bitmaske, beim ersten Besuch gerechnet (Performance 09.12.2026): inOther fragt dieselben Zellen
     * für jede Gasse und jeden Ausgang ab. Gleiche Bedingung wie zuvor; bei mehr als 30 Gassen wie bisher je Aufruf
     */
    const bandBits = geo.length <= 30 ? new Int32Array(nx * ny).fill(-1) : null;
    const bandsAt = (k: number, c: V): number => {
      let m = bandBits![k]!;
      if (m >= 0) return m;
      m = 0;
      for (let gi = 0; gi < geo.length; gi++) {
        const g = geo[gi]!;
        const al = dot(sub(c, g.a), g.u);
        if (al >= -0.5 && al <= g.L + 0.5 && Math.abs(dot(sub(c, g.a), g.n)) <= g.h) m |= 1 << gi;
      }
      bandBits![k] = m;
      return m;
    };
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
      /** `skip`: Zellen der eigenen Gasse, durch die der Weg nicht zurückführen darf */
      const open = (e: V, uo: V | null, skip?: (c: V) => boolean) => {
        const k0 = idx(e);
        if (k0 < 0) return false;
        // Breitensuche über Fahrflächen; über freie Fläche (voller Breite, im Hauptbereich) höchstens LINK_MAX weit – ein kurzer
        // Anschluss schließt die Schleife (Nutzer 30.11.2026: „möglichst als Rundweg … zurück zur Rampe“) und wird Fahrfläche
        // besucht/Abstand/Vorgänger als Felder mit Generationszähler statt Maps (Performance 11.12.2026), sonst wie zuvor
        if (!oSeen) { oSeen = new Int32Array(nx * ny); oVal = new Int32Array(nx * ny); oPar = new Int32Array(nx * ny); }
        const gen = ++oGen, seenA = oSeen, valA = oVal!, parA = oPar!;
        seenA[k0] = gen; valA[k0] = 0; parA[k0] = -1;
        let nFree = 1;
        let tries = 0;
        const q0 = [k0];
        for (let qi = 0; qi < q0.length && nFree < 20000; qi++) {
          const k = q0[qi]!;
          // Zellmitte nur, wenn sie gebraucht wird (Performance 11.12.2026)
          if (rampCells[k] || (bandBits ? ((bandBits[k]! >= 0 ? bandBits[k]! : bandsAt(k, at(k % nx, Math.floor(k / nx)))) & ~(1 << li)) !== 0 : inOther(at(k % nx, Math.floor(k / nx))))) {
            // Weg über freie Fläche als Anschluss merken
            const cells: number[] = [];
            for (let x = k; x !== -1; x = parA[x]!) if (!lane[x]) cells.push(x);
            if (cells.length) {
              // Mittellinie des Weges ± halbe Spur (+ halbe Zelle): die ganze Durchfahrt bleibt frei von Nebenräumen – je gerades
              // Stück ein Rechteck (ein Hüllrechteck um einen abknickenden Weg deckte Stellplätze zu)
              // im Rahmen der Gassen (lokal), so lassen sich an den Anschlüssen Plätze anordnen (fillDriveRows); so breit wie die geprüfte
              // Durchfahrt (sie überdeckt keinen Stellplatz)
              const ps = cells.map((x) => rotate(at(x % nx, Math.floor(x / nx)), -frameDeg));
              const pad = laneHalf - LANE_TOL * CELL;
              // quer zum Stück nur so weit, wie jeder Wegpunkt Abstand hat (Schnitt der Streifen), längs ± pad
              const box = (q: V[]) => {
                const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
                const sx = Math.max(...xs) - Math.min(...xs), sy = Math.max(...ys) - Math.min(...ys);
                const [xa, xb] = sx <= sy ? [Math.max(...xs) - pad, Math.min(...xs) + pad] : [Math.min(...xs) - pad, Math.max(...xs) + pad];
                const [ya, yb] = sx <= sy ? [Math.min(...ys) - pad, Math.max(...ys) + pad] : [Math.max(...ys) - pad, Math.min(...ys) + pad];
                const rect = (a: number, b: number, c: number, d: number) => [{ x: a, y: c }, { x: b, y: c }, { x: b, y: d }, { x: a, y: d }].map((p) => rotate(p, frameDeg));
                // an einem Kern (Zellraster) bis 1 m nachgeben: die Durchfahrt reicht nicht in den Kern
                const hit = (q: V[]) => solids.some((c) => convexOverlap(q, c, 0.06));
                if (!hit(rect(xa, xb, ya, yb))) return rect(xa, xb, ya, yb);
                const sx0 = Math.sign(xb - xa), sy0 = Math.sign(yb - ya);
                for (let t = 0.1; t <= 1 + 1e-9; t += 0.1)
                  for (const [a, b, c, d] of [[xa + sx0 * t, xb, ya, yb], [xa, xb - sx0 * t, ya, yb], [xa, xb, ya + sy0 * t, yb], [xa, xb, ya, yb - sy0 * t]] as const)
                    if (!hit(rect(a, b, c, d))) return rect(a, b, c, d);
                return rect(xa, xb, ya, yb);
              };
              // Nutzer 10.12.2026: Anschlüsse nur rechtwinklig oder parallel zu den Gassen (Außenkante), nie als Treppe schräg durch die
              // freie Fläche – gerade, sonst mit einem Knick (L), sonst mit zwei Knicken (Z); jedes Stück frei von Kernen, die Mittellinie
              // in der befahrbaren Fläche. Geht keiner, ist der Ausgang kein Anschluss
              // in den Achsen der eigenen Gasse, sonst im Rahmen der ersten Gasse (zwei Bereiche mit eigenem Winkel)
              const tryIn = (deg: number): V[][] | null => {
                const wp = cells.map((x) => rotate(at(x % nx, Math.floor(x / nx)), -deg));
                const sP = wp[wp.length - 1]!, tP = wp[0]!;
                const rectOf = (p: V, q: V, pd = pad): V[] => {
                  const xa = Math.min(p.x, q.x) - pd, xb = Math.max(p.x, q.x) + pd, ya = Math.min(p.y, q.y) - pd, yb = Math.max(p.y, q.y) + pd;
                  return [{ x: xa, y: ya }, { x: xb, y: ya }, { x: xb, y: yb }, { x: xa, y: yb }].map((v) => rotate(v, deg));
                };
                const okSeg = (p: V, q: V): V[] | null => {
                  const L0 = Math.hypot(q.x - p.x, q.y - p.y), n0 = Math.max(1, Math.ceil(L0 / CELL));
                  for (let t = 0; t <= n0; t++) {
                    const k = idx(rotate({ x: p.x + ((q.x - p.x) * t) / n0, y: p.y + ((q.y - p.y) * t) / n0 }, deg));
                    if (k < 0 || main < 0 || comp[k] !== main) return null;
                  }
                  // an einem Kern bis 1 m schmaler (wie bisher: die Durchfahrt reicht nicht in den Kern)
                  for (let pd = pad; pd >= pad - 1 - 1e-9; pd -= 0.25) {
                    const r = rectOf(p, q, pd);
                    if (!solids.some((c) => convexOverlap(r, c, 0.06))) return r;
                  }
                  return null;
                };
                const route = (pts: V[]): V[][] | null => {
                  const out: V[][] = [];
                  for (let i = 0; i + 1 < pts.length; i++) {
                    const p = pts[i]!, q = pts[i + 1]!;
                    if (Math.hypot(q.x - p.x, q.y - p.y) < 0.05) continue;
                    const r = okSeg(p, q);
                    if (!r) return null;
                    out.push(r);
                  }
                  return out.length ? out : [rectOf(sP, tP)];
                };
                const cands: V[][] = [];
                if (Math.abs(tP.y - sP.y) <= pad) cands.push([sP, { x: tP.x, y: sP.y }]);
                if (Math.abs(tP.x - sP.x) <= pad) cands.push([sP, { x: sP.x, y: tP.y }]);
                cands.push([sP, { x: tP.x, y: sP.y }, tP], [sP, { x: sP.x, y: tP.y }, tP]);
                for (let f = 0.1; f < 0.95; f += 0.1) {
                  const mx = sP.x + (tP.x - sP.x) * f, my = sP.y + (tP.y - sP.y) * f;
                  cands.push([sP, { x: mx, y: sP.y }, { x: mx, y: tP.y }, tP], [sP, { x: sP.x, y: my }, { x: tP.x, y: my }, tP]);
                }
                for (const c of cands) { const r = route(c); if (r) return r; }
                return null;
              };
              const ownDeg = (Math.atan2(u.y, u.x) * 180) / Math.PI;
              const parts = tryIn(ownDeg) ?? (Math.abs(((ownDeg - frameDeg) % 90 + 90) % 90) > 0.5 ? tryIn(frameDeg) : null);
              // kein gerader Weg zu diesem Ziel: weitersuchen (ein anderes Ziel derselben Gasse kann gerade erreichbar sein), höchstens
              // LINK_TRIES Ziele je Ausgang
              if (!parts) { if (++tries > LINK_TRIES) return false; continue; }
              // kein Anschluss über den Rampenkörper (er wäre eine Gasse, die die Rampe quert)
              if (zones && parts.some((l) => convexOverlap(l, zones.body, 0.05))) return false;
              links.push(...parts);
            }
            return true;
          }
          const i = k % nx;
          for (let dq = 0; dq < 4; dq++) { const q = dq === 0 ? (i > 0 ? k - 1 : -1) : dq === 1 ? (i < nx - 1 ? k + 1 : -1) : dq === 2 ? k - nx : k + nx;
            if (q < 0 || q >= comp.length || seenA[q] === gen) continue;
            const inLane = ok(q);
            const viaFree = !inLane && main >= 0 && comp[q] === main;
            if (!inLane && !viaFree) continue;
            const f = valA[k]! + (viaFree ? 1 : 0);
            if (f > LINK_MAX / CELL) continue;
            // nicht zurück in die eigene Gasse (dot(sub(cq, e), ·) ausgeschrieben, ohne Hilfsobjekte – gleiche Rechnung)
            if (uo) {
              const dx = x0 + ((q % nx) + 0.5) * CELL - e.x, dy = y0 + (Math.floor(q / nx) + 0.5) * CELL - e.y;
              if (dx * uo.x + dy * uo.y < -1 && Math.abs(dx * n.x + dy * n.y) <= h + 0.5) continue;
            } else if (skip!(at(q % nx, Math.floor(q / nx)))) continue;
            seenA[q] = gen; valA[q] = f; parA[q] = k; nFree++;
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
          // Anschlüsse von der Seite (Quergasse, Einmündung einer anderen Gasse – Neustadt 848a, 06.12.2026: eine Gasse mit
          // Einmündung in der Mitte, aber geschlossenen Enden galt ganz als Sackgasse): Fahrfläche gleich neben der Gasse, die
          // anderswohin führt
          const opens: number[] = [];
          if (o0) opens.push(s0);
          if (o1) opens.push(s1);
          const inOwn = (c: V) => {
            const al = dot(sub(c, a), u);
            return al >= s0 - 0.5 && al <= s1 + 0.5 && Math.abs(dot(sub(c, a), n)) <= h - 0.1;
          };
          for (const sg of [1, -1]) {
            let r0 = -1;
            for (let tt = t; tt <= t1 + 1; tt++) {
              const kl = tt <= t1 ? idx(add(add(a, mul(u, tt * CELL)), mul(n, sg * (h + 0.4)))) : -1;
              // Fahrfläche oder freie befahrbare Fläche (Lücke in der Reihe) – wohin sie führt, prüft `open`
              const lat = kl >= 0 && (ok(kl) || (main >= 0 && comp[kl] === main));
              if (lat && r0 < 0) r0 = tt;
              if (!lat && r0 >= 0) {
                const tm = Math.round((r0 + tt - 1) / 2);
                if ((tt - r0) * CELL >= 2 && tm * CELL > s0 + 1 && tm * CELL < s1 - 1 && open(add(add(a, mul(u, tm * CELL)), mul(n, sg * (h + 0.4))), null, inOwn)) opens.push(tm * CELL);
                r0 = -1;
              }
            }
          }
          const lo = opens.length ? Math.min(...opens) : Infinity, hi = opens.length ? Math.max(...opens) : -Infinity;
          if (!(lo <= s0 + 1 && hi >= s1 - 1)) {
            // Sackgasse: bis DEAD_END_MAX_M ab dem Anschluss zulässig (Nutzer 30.11.2026); Plätze weiter hinten zählen als
            // Sackgassenplätze und werden aus dem Layout genommen (`far`). Ohne jeden Anschluss: alle Plätze. Zwischen zwei
            // Anschlüssen liegt ein Platz am Rundweg
            let any = false;
            fronts.forEach((f, i) => {
              const al = dot(sub(f, a), u), pe = Math.abs(dot(sub(f, a), n));
              if (!(al >= s0 - 1.5 && al <= s1 + 1.5 && pe <= h + 0.5)) return;
              if (al >= lo && al <= hi) return;
              any = true;
              if (!opens.length || Math.min(...opens.map((o) => Math.abs(al - o))) > DEAD_END_MAX_M) { deadSpots.add(i); far.add(i); }
            });
            if (any) {
              aisles++;
              longest = Math.max(longest, opens.length ? Math.max(lo - s0, s1 - hi) : s1 - s0);
            }
          }
        }
        t = t1 + 1;
      }
    }
    return { aisles, spots: deadSpots.size, links, far, longest };
  };
  let D0: Int32Array | null = null;
  /**
   * Plätze auf den günstigsten Wegen von der Rampe zu den unerreichten Plätzen `lost`: Wege nur, wo ohne Stellplätze eine Durchfahrt
   * voller Breite wäre; eine Zelle, an der Stellplätze die Durchfahrt verengen, kostet viel – der Weg folgt den Gassen und quert
   * so wenige Plätze wie möglich
   */
  const blockersOf = (spots: V[][], lost: V[][], aisleOf: (s: V[]) => number): Set<V[]> => {
    D0 ??= chamfer(fixed);
    const owner = new Int32Array(nx * ny).fill(-1);
    const occS = new Uint8Array(nx * ny);
    spots.forEach((s, si) => {
      const i0 = Math.max(0, Math.floor((Math.min(...s.map((p) => p.x)) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(...s.map((p) => p.x)) - x0) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(...s.map((p) => p.y)) - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((Math.max(...s.map((p) => p.y)) - y0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointIn(at(i, j), s)) { owner[j * nx + i] = si; occS[j * nx + i] = 1; }
    });
    const DS = chamfer(occS);
    const lim = R - LANE_TOL;
    const pass = (k: number) => !fixed[k] && (D0![k]! / 3 >= lim || (rampCells[k] === 1 && D0![k]! / 3 >= RL - REACH_TOL));
    const PEN = 30;
    const cost = (k: number) => (DS[k]! / 3 < lim ? 1 + PEN : 1);
    // Dial: Kosten 1 oder 1 + PEN
    const dist0 = new Int32Array(nx * ny).fill(-1);
    const par = new Int32Array(nx * ny).fill(-1);
    const B = PEN + 2;
    const buckets: number[][] = Array.from({ length: B }, () => []);
    let pending = 0;
    for (let k = 0; k < rampCells.length; k++) if (rampCells[k] && pass(k)) { dist0[k] = 0; buckets[0]!.push(k); pending++; }
    const done = new Uint8Array(nx * ny);
    for (let d = 0; pending > 0; d++) {
      const bk = buckets[d % B]!;
      while (bk.length) {
        const k = bk.pop()!;
        pending--;
        if (done[k] || dist0[k] !== d) continue;
        done[k] = 1;
        const i = k % nx;
        for (let dq = 0; dq < 4; dq++) { const q = dq === 0 ? (i > 0 ? k - 1 : -1) : dq === 1 ? (i < nx - 1 ? k + 1 : -1) : dq === 2 ? k - nx : k + nx;
          if (q < 0 || q >= dist0.length || done[q] || !pass(q)) continue;
          const nd = d + cost(q);
          if (dist0[q] < 0 || nd < dist0[q]) { dist0[q] = nd; par[q] = k; buckets[nd % B]!.push(q); pending++; }
        }
      }
    }
    const out = new Set<V[]>();
    const rc = Math.ceil(lim);
    const seen = new Uint8Array(nx * ny);
    for (const s of lost) {
      const n = aisleDir(s);
      const k0 = idx(add(mul(add(s[0], s[1]), 0.5), mul(n, aisleOf(s) / 2)));
      if (k0 < 0 || dist0[k0] < 0) continue;
      for (let k = k0; k >= 0 && !seen[k]; k = par[k]) {
        seen[k] = 1;
        if (DS[k]! / 3 >= lim) continue;
        const i = k % nx, j = (k - i) / nx;
        for (let jj = Math.max(0, j - rc); jj <= Math.min(ny - 1, j + rc); jj++)
          for (let ii = Math.max(0, i - rc); ii <= Math.min(nx - 1, i + rc); ii++) {
            const o = owner[jj * nx + ii]!;
            if (o >= 0 && spots[o] !== s && (ii - i) ** 2 + (jj - j) ** 2 <= lim * lim) out.add(spots[o]!);
          }
      }
    }
    return out;
  };
  const filterOpen = (spots0: V[][], aisleOf: (s: V[]) => number): V[][] => {
    let best = filter(spots0, aisleOf);
    if ((!zones && !access.length)) return best;
    let spots = spots0;
    // erst, wenn mehr als vereinzelte Plätze fehlen (einzelne scheitern meist an der eigenen Gassentiefe)
    for (let round = 0; round < 3 && spots.length - best.length >= Math.max(3, 0.05 * spots.length); round++) {
      const keptSet = new Set(best);
      const blockers = blockersOf(spots, spots.filter((s) => !keptSet.has(s)), aisleOf);
      if (!blockers.size) break;
      const next = spots.filter((s) => !blockers.has(s));
      const k = filter(next, aisleOf);
      if (k.length <= best.length) break;
      best = k;
      spots = next;
    }
    return best;
  };
  const freeCount = (spots: V[][], aisleOf: (s: V[]) => number): number => {
    const sm = spotMask(spots, x0, y0, nx, ny, (g) => { for (const s of spots) mark(g, s, 1); });
    const free = (p: V) => { const k = idx(p); return k >= 0 && !fixed[k] && !sm[k]; };
    let n = 0;
    for (const s of spots) {
      const nn = aisleDir(s);
      const depth = aisleOf(s);
      let ok = true;
      for (const t of [0.15, 0.5, 0.85]) {
        const f = add(s[0], mul(sub(s[1], s[0]), t));
        for (const q of [0.35, depth / 2, depth - 0.35]) if (!free(add(f, mul(nn, q)))) { ok = false; break; }
        if (!ok) break;
      }
      if (ok) n++;
    }
    return n;
  };
  return { filter, filterOpen, deadEnds, freeCount };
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
 * garageDeadEnds(…, l, obstacles).far und reachableWith(…, obstacles, spots).length in einem Zug (Performance 09.12.2026, Zonenplan des
 * 1. UG): bei gleicher Durchfahrtsbreite rechnen beide auf demselben Erreichbarkeitsraster – es wird nur einmal aufgebaut. Ergebnisse
 * genau wie die beiden Einzelaufrufe.
 */
export function garageFarReach(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, l: GarageLayout, obstacles: V[][], spots: V[][]): { far: number; reachable: number } {
  const g = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, g.a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.map((o) => ensureCCW(o))];
  const oneWay = !!l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90');
  const rTwo = makeReach(P, solids, zones, g.twoWay / 2);
  const rDead = oneWay && g.oneWay !== g.twoWay ? makeReach(P, solids, zones, g.oneWay / 2) : rTwo;
  const far = rDead.deadEnds(l.spots, l.lines ?? [], l.drives ?? []).far.size;
  return { far, reachable: rTwo.filter(spots, aisleDepth(props)).length };
}

/**
 * Plätze hinter DEAD_END_MAX_M entfernen, nachdem Hindernisse dazugekommen sind (1. UG mit Nebenräumen, 30.11.2026: ein Kellerraum
 * schloss eine Schleife – die Gasse dahinter wurde zur langen Sackgasse)
 */
export function trimDeadEnds(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, l: GarageLayout, obstacles: V[][] = []): GarageLayout {
  if (!l.spots.length) return l;
  const g = gp(props);
  const P = ensureCCW(outline);
  const zones = ramp && ramp.length === 4 ? rampZones(ramp, g.a) : null;
  const solids = [...cores.map((c) => grow(ensureCCW(c), 0.3)), ...obstacles.map((o) => ensureCCW(o))];
  const oneWay = !!l.arrangement && l.arrangement !== 'ring' && !l.arrangement.startsWith('90');
  const reach = makeReach(P, solids, zones, (oneWay ? g.oneWay : g.twoWay) / 2);
  let spots = l.spots;
  for (let i = 0; i < 3; i++) {
    const d = reach.deadEnds(spots, l.lines ?? [], l.drives ?? []);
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


/** Schlüssel der Aufstellung „Gassennetz“ (garageNet.ts) */
export const NET_ARRANGEMENT = 'netz';
/** „Automatisch“ nimmt das Gassennetz höchstens mit so vielen Plätzen weniger als das beste Reihenmuster (aufgeräumter, aber kein spürbarer Verlust) */
export const NET_MAX_LOSS = 2;

/**
 * Fahrfläche (Rechteck) an der Rampe kürzen: ragt sie über die Mündung in den Rampenkörper (Gassennetz, Prüfstand 30.11.: einige cm),
 * endet sie an der Rampe; null, wenn kaum etwas bleibt
 */
function trimAtRamp(d: V[], ramp: V[]): V[] | null {
  if (d.length !== 4 || !convexOverlap(d, ramp, 0.045)) return d;
  const e0 = sub(d[1]!, d[0]!), e1 = sub(d[2]!, d[1]!);
  const u = norm(Math.hypot(e0.x, e0.y) >= Math.hypot(e1.x, e1.y) ? e0 : e1), v = { x: -u.y, y: u.x };
  const iv = (ps: V[], ax: V): [number, number] => { const ts = ps.map((p) => dot(p, ax)); return [Math.min(...ts), Math.max(...ts)]; };
  const [a0, a1] = iv(d, u), [s0, s1] = iv(d, v), [r0, r1] = iv(ramp, u);
  // das Ende, an dem die Rampe liegt, rückt an ihre Kante; das längere Reststück bleibt
  // 4 cm bleiben in der Rampe (Anschluss für Fahrprüfung und Sackgassen; die Rampenprüfung duldet 5 cm)
  const lo = r1 < a1 ? [Math.max(a0, r1 - 0.04), a1] as const : null, hi = r0 > a0 ? [a0, Math.min(a1, r0 + 0.04)] as const : null;
  const at = (tu: number, tv: number): V => ({ x: u.x * tu + v.x * tv, y: u.y * tu + v.y * tv });
  const box = (b0: number, b1: number, c0: number, c1: number) => ({ q: [at(b0, c0), at(b1, c0), at(b1, c1), at(b0, c1)], area: (b1 - b0) * (c1 - c0), len: b1 - b0 });
  const opts = [lo, hi].filter((x): x is readonly [number, number] => !!x).map(([b0, b1]) => box(b0, b1, s0, s1));
  // streift die Rampe die Fahrfläche nur seitlich (≤ 0,30 m), wird sie schmaler statt kürzer
  const [w0, w1] = iv(ramp, v);
  if (w1 < s1 && w1 - s0 <= 0.3) opts.push(box(a0, a1, w1, s1));
  if (w0 > s0 && s1 - w0 <= 0.3) opts.push(box(a0, a1, s0, w0));
  const best = opts.sort((x, y) => y.area - x.area)[0];
  return best && best.len >= 1 ? best.q : null;
}

/** Gassennetz als GarageLayout: Plätze, Gassen und Quergassen als Fahrflächen, Rampe bleibt */
function netGarageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][]): GarageLayout {
  const g = gp(props);
  const n = garageNetIn(ensureCCW(outline), [...cores, ...obstacles], ramp, { spotWidth: g.w, spotDepth: g.d, aisleWidth: g.a, ...(props.edgeWidths?.end ? { endWidth: props.edgeWidths.end } : {}) });
  const zones = ramp ? rampZones(ramp, g.a) : null;
  if (!n) return { spots: [], perimeterLines: [], rampZones: zones, arrangement: NET_ARRANGEMENT };
  return {
    spots: n.spots,
    perimeterLines: [],
    drives: ramp && ramp.length === 4 ? [...n.aisles, ...n.cross].map((d) => trimAtRamp(d, ramp)).filter((d): d is V[] => !!d) : [...n.aisles, ...n.cross],
    rampZones: zones,
    arrangement: NET_ARRANGEMENT,
    frame: n.angle,
    ...(ramp ? { rampLinked: !!n.ramp } : {}),
  };
}


/**
 * layout of one garage level (all in one frame): the better of the ring layout (`garageLayoutRing`) and the grid layout –
 * wall rows plus double rows over the whole inner area in two directions and several shifts, every spot checked for a
 * drivable way from the ramp (`makeReach`). Next to a core the aisle may narrow to the legal minimum for the spot width.
 * @param obstacles further convex rectangles on this level, treated like cores – the cellar zone of the 1st basement
 */
export function garageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][] = []): GarageLayout {
  // dieselbe Garage wird beim Planen mehrfach gerechnet (Rampensuche, Größenwahl, Nebenraumzone, Statistik): Ergebnis merken
  const r3 = (q: V[]) => q.map((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000)]);
  const key = JSON.stringify([r3(outline), cores.map(r3), ramp ? r3(ramp) : null, props.spotWidth, props.spotDepth, props.aisleWidth, props.arrangement ?? null, props.land ?? null, !!props.noSplit, !!props.linkFirst, (props.access ?? []).map(r3), obstacles.map(r3), props.hint ?? null, props.maxSpotsPerRow ?? null, props.grid ?? null, props.spotAngle ?? null, props.edgeWidths ?? null, props.sizeVariants ?? null, props.columns ?? null, props.aisleWider ?? null, !!props.noNet]);
  const hit = layoutMemo.get(key);
  if (hit) return hit;
  // weitere Paare Platzbreite/Gasse mitrechnen (Maßstufen, Dok. 116): das mit den meisten Plätzen gilt, bei Gleichstand das spätere
  // (breitere Gasse bzw. breiterer Platz); nicht in internen Suchläufen
  const variants = [
    ...(props.aisleWider && props.aisleWider > (props.aisleWidth ?? 6.5) + 0.01 ? [{ spotWidth: props.spotWidth ?? 2.5, aisleWidth: props.aisleWider }] : []),
    ...(props.sizeVariants ?? []),
  ];
  if (variants.length && !props.noSplit && !props.grid && !props.access?.length) {
    let res = garageLayout(outline, cores, ramp, { ...props, aisleWider: null, sizeVariants: null }, obstacles);
    for (const v of variants) {
      const b = garageLayout(outline, cores, ramp, { ...props, ...v, aisleWider: null, sizeVariants: null }, obstacles);
      if (b.spots.length >= res.spots.length) res = { ...b, sizes: v };
    }
    if (layoutMemo.size >= 400) layoutMemo.delete(layoutMemo.keys().next().value!);
    layoutMemo.set(key, res);
    return res;
  }
  // Aufstellung „Gassennetz“ (Konzept 114, Nutzer 10.12.2026): Raster, Gassen und Rampe aus garageNet.ts
  const walls = (l: GarageLayout): V[][] => [...cores, ...obstacles, ...(l.rampZones ? [l.rampZones.body] : ramp ? [ramp] : [])];
  // Breite nach Lage und Stützenraster (Dok. 116 Stufe B/D): nur im Ergebnis, nicht in internen Teil- und Suchläufen (die Teile landen
  // im Ergebnis und werden dort geprüft; Stützen würden sonst doppelt gesetzt; Rechenzeit)
  const topLevel = !props.noSplit && !props.grid && !props.access?.length;
  const fit0 = (l: GarageLayout): GarageLayout => (props.edgeWidths && topLevel ? { ...l, spots: fitSpotWidths(l.spots, ensureCCW(outline), walls(l), props.edgeWidths) } : l);
  const fit = (l: GarageLayout): GarageLayout => {
    const f = fit0(l);
    if (!props.columns || !props.edgeWidths || !topLevel || !f.spots.length) return f;
    const P = ensureCCW(outline), W = walls(f);
    const c = placeColumns(f.spots, (sp) => spotSideGaps(sp, P, W), props.edgeWidths, props.spotWidth ?? 2.5, props.columns);
    return { ...f, spots: c.spots, columns: c.columns };
  };
  if (props.arrangement === NET_ARRANGEMENT) {
    const res = fit(netGarageLayout(outline, cores, ramp, props, obstacles));
    if (layoutMemo.size >= 400) layoutMemo.delete(layoutMemo.keys().next().value!);
    layoutMemo.set(key, res);
    return res;
  }
  const res0 = computeGarageLayout(outline, cores, ramp, props, obstacles);
  // ein Stellplatzwinkel je Geschoss; bis an die Wand verlängert werden die Plätze erst nach den Nebenräumen (basement.ts)
  const one = oneOrientation(res0.spots);
  // Nutzer 07.12.2026 (Durchsicht Neustadt 848/a): Reststreifen hinter Reihen an der Außenwand verschwinden (tiefere Plätze, breitere
  // Gasse); vereinzelte Plätze neben Kernen entfallen (schlecht anfahrbar) – ihre Fläche wird Nebenraum
  const blockers = [...cores, ...obstacles, ...(res0.rampZones ? [res0.rampZones.body, res0.rampZones.occupied] : ramp ? [ramp] : [])];
  const absorbed = absorbWallGaps(one, ensureCCW(outline), blockers);
  let res: GarageLayout = fit({ ...res0, spots: dropStraySpots(absorbed, [...cores, ...obstacles]) });
  // „Automatisch“ (Nutzer 10.12.2026): das Gassennetz tritt gegen die Reihenmuster an und gilt nur, wenn es nach derselben Bewertung
  // (Plätze, Fahrfläche) besser ist, höchstens NET_MAX_LOSS Plätze verliert und an die Rampe anschließt; nicht in Teilbereichen und internen Suchläufen
  if (!props.arrangement && !props.noNet && !props.noSplit && !props.grid && !props.access?.length && !props.maxSpotsPerRow && (props.spotAngle == null || props.spotAngle === 90)) {
    const net = fit(netGarageLayout(outline, cores, ramp, props, obstacles));
    if (net.spots.length >= res.spots.length - NET_MAX_LOSS && net.rampLinked !== false && layoutValue(net.spots.length, net.drives ?? []) > layoutValue(res.spots.length, res.drives ?? [])) res = net;
  }
  if (layoutMemo.size >= 400) layoutMemo.delete(layoutMemo.keys().next().value!);
  layoutMemo.set(key, res);
  return res;
}
const layoutMemo = new Map<string, GarageLayout>();

/** Abstand (m) der Messstrahlen an der Längsseite vom Platzende – die Wand hinter dem Platz zählt nicht als seitliche Begrenzung */
const SIDE_PROBE_END = 0.3;

/**
 * Seitlicher Abstand der Längsseiten eines Platzes zu Wand, Kern, Rampe oder Raum (m, je Seite links = Ecken 0–3, rechts = 1–2): kürzester
 * von neun Strahlen quer zur Seite. Andere Plätze und Fahrgassen zählen nicht – sie begrenzen nicht (GaVO § 4).
 */
export function spotSideGaps(sp: V[], P: V[], walls: V[][]): [number, number] {
  const f = sub(sp[1]!, sp[0]!), s = sub(sp[3]!, sp[0]!);
  const len = Math.hypot(s.x, s.y);
  if (len < 1e-6) return [Infinity, Infinity];
  const u = mul(s, 1 / len);
  // Normale der Seite nach außen: weg vom anderen Längsrand
  let nL = { x: -u.y, y: u.x };
  if (dot(nL, f) > 0) nL = mul(nL, -1);
  const nR = mul(nL, -1);
  const gap = (a: V, n: V): number => {
    let g = Infinity;
    const t0 = Math.min(SIDE_PROBE_END, len / 4) / len;
    for (let i = 0; i <= 8; i++) {
      const q = add(add(a, mul(u, (t0 + ((1 - 2 * t0) * i) / 8) * len)), mul(n, -0.005));
      g = Math.min(g, rayCast(q, n, P) - 0.005);
      for (const w of walls) {
        if (w.length < 3) continue;
        if (pointInPolygon(q, w)) return 0;
        g = Math.min(g, rayCast(q, n, w) - 0.005);
      }
    }
    return Math.max(0, g);
  };
  return [gap(sp[0]!, nL), gap(sp[1]!, nR)];
}

/**
 * Breite nach Lage (Dok. 116, Nutzer 10.12.2026): ein Platz, an dessen Längsseite eine Wand, ein Kern oder die Rampe näher als
 * `edge.gap` (Garagenverordnung 0,10 m) steht, braucht die Breite für begrenzte Plätze (`one`, an beiden Seiten `both`). Reicht seine
 * Breite nicht, wächst er bis an das Bauteil (der Spalt kommt dazu); reicht auch das nicht, entfällt er – sein Nachbar ist dann frei.
 * Längsparker bleiben, wie sie sind.
 */
export function fitSpotWidths(spots: V[][], P: V[], walls: V[][], edge: { one: number; both: number; gap: number }, out?: { widened: number; dropped: number }): V[][] {
  const res: V[][] = [];
  for (const sp of spots) {
    if (sp.length !== 4) { res.push(sp); continue; }
    const f = sub(sp[1]!, sp[0]!), s = sub(sp[3]!, sp[0]!);
    const fl = Math.hypot(f.x, f.y), sl = Math.hypot(s.x, s.y);
    if (sl < 1e-6 || fl > 1.8 * sl) { res.push(sp); continue; }
    const u = mul(s, 1 / sl), fh = mul(f, 1 / fl);
    const sinA = Math.abs(cross(fh, u));
    const w = fl * sinA;
    const [gl, gr] = spotSideGaps(sp, P, walls);
    const bl = gl < edge.gap - 1e-6, br = gr < edge.gap - 1e-6;
    const need = bl && br ? edge.both : bl || br ? edge.one : 0;
    if (!need || w >= need - 0.01) { res.push(sp); continue; }
    const grow = (bl ? gl : 0) + (br ? gr : 0);
    if (w + grow < need - 0.01) { if (out) out.dropped++; continue; }
    // bis an das Bauteil verbreitern: längs der Front, so bleibt die Front auf der Gassenkante
    const dl = bl ? mul(fh, -gl / sinA) : { x: 0, y: 0 }, dr = br ? mul(fh, gr / sinA) : { x: 0, y: 0 };
    res.push([add(sp[0]!, dl), add(sp[1]!, dr), add(sp[2]!, dr), add(sp[3]!, dl)]);
    if (out) out.widened++;
  }
  return res;
}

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

/** Stellplatz höchstens so tief (m), wenn er einen Reststreifen bis zur Außenwand aufnimmt (Nutzer 07.12.2026: „Stellplätze tiefer“) */
export const SPOT_DEPTH_MAX = 6.0;
/** Reststreifen zwischen Reihe und Außenwand bis zu dieser Breite (m) verschwinden; breitere Streifen taugen als Nebenraum */
export const WALL_GAP_ABSORB = 3.5;

/**
 * Keine Reststreifen zwischen Reihe und Außenwand (Nutzer 07.12.2026: „Stellplätze tiefer und/oder Fahrgassen breiter“): eine Reihe
 * senkrechter Plätze, hinter der bis WALL_GAP_ABSORB nichts als freie Fläche bis zu einer parallelen Außenwand liegt, rückt an die
 * Wand – die Plätze werden bis SPOT_DEPTH_MAX tiefer, um den Rest rückt die ganze Reihe (die Gasse davor wird breiter). Eine Reihe
 * rückt nur ganz (alle Plätze gleich weit), sonst bleibt sie, wie sie ist.
 */
function absorbWallGaps(spots: V[][], P: V[], blockers: V[][]): V[][] {
  if (spots.length < 2) return spots;
  type Cand = { i: number; back: V; gap: number; depth: number; key: string };
  const cands: Cand[] = [];
  spots.forEach((sp, i) => {
    if (sp.length !== 4) return;
    const f = sub(sp[1]!, sp[0]!), d = sub(sp[3]!, sp[0]!);
    const w = Math.hypot(f.x, f.y), depth = Math.hypot(d.x, d.y);
    // nur senkrechte Rechteckplätze (keine Längsparker, keine Schrägplätze)
    if (Math.abs(dot(norm(f), norm(d))) > 0.02 || w > 1.8 * depth) return;
    const back = norm(d);
    const others = [...blockers, ...spots.filter((_, j) => j !== i)];
    const probe = [sp[2]!, sp[3]!, mul(add(sp[2]!, sp[3]!), 0.5)].map((q) => add(q, mul(back, 0.01)));
    const gaps = probe.map((q) => rayCast(q, back, P));
    const gap = Math.min(...gaps);
    if (!(gap > 0.05 && gap <= WALL_GAP_ABSORB) || Math.max(...gaps) - gap > 0.1) return;
    // dazwischen nichts (Kern, Rampe, Raum, anderer Platz)
    for (const q of [...probe, add(sp[3]!, mul(sub(sp[2]!, sp[3]!), 0.25)), add(sp[3]!, mul(sub(sp[2]!, sp[3]!), 0.75))])
      if (others.some((k) => k.length >= 3 && (rayCast(q, back, k) < gap + 0.01 || pointInPolygon(q, k)))) return;
    const ang = Math.round((Math.atan2(back.y, back.x) * 180) / Math.PI);
    cands.push({ i, back, gap, depth, key: `${ang}:${Math.round(dot(back, sp[3]!) * 5)}` });
  });
  // Reihen: gleiche Richtung, Rückseiten auf einer Linie
  const rows = new Map<string, Cand[]>();
  for (const c of cands) rows.set(c.key, [...(rows.get(c.key) ?? []), c]);
  const out = spots.map((sp) => sp);
  for (const row of rows.values()) {
    const gap = Math.min(...row.map((c) => c.gap));
    if (Math.max(...row.map((c) => c.gap)) - gap > 0.1) continue;
    // alle Plätze der Reihe (gleiche Richtung, Rückseite auf der Linie) müssen mitrücken
    const c0 = row[0]!;
    const line = dot(c0.back, spots[c0.i]![3]!);
    const all = spots.filter((sp) => sp.length === 4 && Math.abs(dot(norm(sub(sp[3]!, sp[0]!)), c0.back) - 1) < 1e-3 && Math.abs(dot(c0.back, sp[3]!) - line) < 0.1);
    if (all.length !== row.length) continue;
    const moved: { i: number; q: V[] }[] = [];
    let ok = true;
    for (const c of row) {
      const sp = spots[c.i]!;
      const grow = Math.max(0, Math.min(gap, SPOT_DEPTH_MAX - c.depth));
      const shift = gap - grow;
      const q = [add(sp[0]!, mul(c.back, shift)), add(sp[1]!, mul(c.back, shift)), add(sp[2]!, mul(c.back, gap)), add(sp[3]!, mul(c.back, gap))];
      if (!polygonInside(q, P, 0.02) || blockers.some((k) => k.length >= 3 && convexOverlap(q, k, 0.02))) { ok = false; break; }
      moved.push({ i: c.i, q });
    }
    if (!ok) continue;
    const rest = out.filter((_, j) => !moved.some((m) => m.i === j));
    if (moved.some((m) => rest.some((o) => convexOverlap(m.q, o, 0.02)))) continue;
    for (const m of moved) out[m.i] = m.q;
  }
  return out;
}

/** vereinzelt: höchstens so viele Plätze nebeneinander … */
const STRAY_GROUP = 2;
/** … und höchstens so weit (m) von einem Kern */
const STRAY_CORE_M = 3;

/**
 * Schlecht anfahrbare Plätze (Nutzer 07.12.2026: „die Stellplätze oben am Kern sind schlecht erschlossen und sollten entfallen“): eine
 * Gruppe von höchstens STRAY_GROUP Plätzen nebeneinander (gemeinsame Längsseite), die höchstens STRAY_CORE_M neben einem Kern
 * liegt, entfällt – ihre Fläche nimmt ein Nebenraum auf. Nur, wenn danach noch mindestens zehn Plätze bleiben (kleine Garagen
 * behalten jeden Platz).
 */
function dropStraySpots(spots: V[][], cores: V[][]): V[][] {
  if (spots.length < 12 || !cores.length) return spots;
  const touch = (a: V[], b: V[]) => a.filter((p) => b.some((q) => dist(p, q) < 0.15)).length >= 2;
  const grp = spots.map((_, i) => i);
  const find = (i: number): number => (grp[i] === i ? i : (grp[i] = find(grp[i]!)));
  spots.forEach((a, i) => spots.forEach((b, j) => { if (j > i && touch(a, b)) grp[find(i)] = find(j); }));
  const size = new Map<number, number>();
  spots.forEach((_, i) => size.set(find(i), (size.get(find(i)) ?? 0) + 1));
  const near = (s: V[]) => cores.some((c) => c.length >= 3 && polygonDistance(s, c) <= STRAY_CORE_M);
  const kept = spots.filter((s, i) => (size.get(find(i)) ?? 0) > STRAY_GROUP || !near(s));
  return kept.length >= 10 ? kept : spots;
}

/** `minSide`: seitlich wächst ein Platz nur, wenn er danach mindestens so breit ist (Breite an der Wand, fitSpotWidths) */
export function spotsToWalls(spots: V[][], P: V[], blockers: V[][], minSide = 0): V[][] {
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
    const push = (ia: number, ib: number, d: V, even = false, gapMax = WALL_GAP_MAX) => {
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
      if (!hs.every((h) => h > 0.02 && h <= Math.max(WALL_GAP_SLANT, gapMax)) || Math.min(...hs) > gapMax) return;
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
      // seitlich (even): nur, wenn der Platz danach die Breite für einen Platz an der Wand hat
      if (even && dist(cand[0]!, cand[1]!) < minSide - 0.01) return;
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
    // (seitlich bis knapp unter eine Platzbreite – Nutzer 08.12.2026: kein Reststück am Ende einer Reihe, in das kein Platz mehr passt)
    const wMax = Math.max(WALL_GAP_MAX, dist(sp[0]!, sp[1]!) - 0.11);
    push(0, 3, side, true, wMax);
    push(1, 2, mul(side, -1), true, wMax);
  });
  return out;
}

/**
 * Fahrgassen bis an die Außenwand verbreitern (Nutzer 08.12.2026: „keine Reststreifen zwischen Stellplätzen/Gassen und Wand – Gassen
 * breiter machen“): liegt zwischen einer Längsseite der Gasse und der Außenwand überall nur ein Streifen (frei, ohne
 * Kern, Raum, Platz oder Rampe dazwischen), rückt die Seite parallel bis an die Wand (an schrägen Wänden bis zum nächsten Punkt); bis
 * WALL_GAP_SLANT (3 m) – breiter ist es eine Zone
 */
/** Wendebucht am Gassenende neben dem letzten Platz: höchstens so lang (m, eine Platzbreite und Spiel) und so tief (m) */
const BAY_MAX_L = 3.0;
const BAY_MAX_D = 5.6;
export function drivesToWalls(drives: V[][], P: V[], blockers: V[][]): V[][] {
  const out = drives.map((d) => [...d]);
  const extra: V[][] = [];
  const STEP = 0.25;
  out.forEach((dr) => {
    if (dr.length !== 4) return;
    const c = mul(dr.reduce((a, p) => add(a, p), { x: 0, y: 0 }), 0.25);
    for (let i = 0; i < 4; i++) {
      const ia = i, ib = (i + 1) % 4;
      const a = dr[ia]!, b = dr[ib]!;
      const L = dist(a, b);
      if (L < 1) continue;
      const t = norm(sub(b, a));
      let d = { x: -t.y, y: t.x };
      if (dot(d, sub(mul(add(a, b), 0.5), c)) < 0) d = mul(d, -1);
      const hit = (q: V) => {
        const w = rayCast(q, d, P);
        // (ein Hindernis, das bündig an der Seite beginnt, trifft der Strahl nicht von außen: Punkt knapp davor prüfen)
        const q1 = add(q, mul(d, 0.05));
        return blockers.some((k) => k.length >= 3 && (rayCast(q, d, k) < w - 1e-6 || pointInPolygon(q1, k))) ? Infinity : w;
      };
      const n = Math.max(2, Math.ceil(L / STEP));
      const xs = Array.from({ length: n + 1 }, (_, k) => Math.min(L - 0.1, Math.max(0.1, (L * k) / n)));
      const hs = xs.map((x) => hit(add(a, mul(t, x))));
      const okH = (h: number) => h > 0.05 && h <= WALL_GAP_SLANT;
      // am Ende der Gasse auch tiefer: das Reststück neben dem letzten Platz einer Reihe (dort ist kein Platz anfahrbar) wird Wendebucht
      const bay = (h: number) => h > 0.05 && h <= BAY_MAX_D;
      // die ganze Seite: sie rückt parallel an die Wand
      if (hs.every(okH)) {
        const e = Math.min(...hs);
        const cand = dr.map((p, k) => (k === ia || k === ib ? add(p, mul(d, e)) : p));
        if (polygonInside(cand, P, 0.02) && !blockers.some((q) => q.length >= 3 && convexOverlap(cand, q, 0.02))) {
          dr[ia] = cand[ia]!;
          dr[ib] = cand[ib]!;
          continue;
        }
      }
      // sonst je Abschnitt, in dem nur ein Streifen bis zur Wand liegt, ein Stück Gasse dazu (die Gasse wird dort breiter)
      for (let k0 = 0; k0 <= n; ) {
        if (!okH(hs[k0]!)) {
          // Wendebucht: von einem Ende der Seite höchstens BAY_MAX_L lang
          let k1 = k0;
          while (k1 + 1 <= n && bay(hs[k1 + 1]!)) k1++;
          const atEnd = k0 === 0 || k1 === n;
          if (atEnd && bay(hs[k0]!) && xs[k1]! - xs[k0]! >= 1.0 && xs[k1]! - xs[k0]! <= BAY_MAX_L) {
            const e = Math.min(...hs.slice(k0, k1 + 1));
            const p0 = add(a, mul(t, k0 === 0 ? 0 : xs[k0]! + 0.05)), p1 = add(a, mul(t, k1 === n ? L : xs[k1]! - 0.05));
            const cand = [p0, p1, add(p1, mul(d, e)), add(p0, mul(d, e))];
            if (polygonInside(cand, P, 0.05) && !blockers.some((q) => q.length >= 3 && convexOverlap(cand, q, 0.02))) { extra.push(cand); k0 = k1 + 1; continue; }
          }
          k0++;
          continue;
        }
        let k1 = k0;
        while (k1 + 1 <= n && okH(hs[k1 + 1]!)) k1++;
        let lo = k0, hi = k1;
        for (let guard = 0; guard < 8 && xs[hi]! - xs[lo]! >= 1.0; guard++) {
          const run = hs.slice(lo, hi + 1);
          const e = Math.min(...run);
          const p0 = add(a, mul(t, xs[lo]!)), p1 = add(a, mul(t, xs[hi]!));
          const cand = [p0, p1, add(p1, mul(d, e)), add(p0, mul(d, e))];
          if (polygonInside(cand, P, 0.02) && !blockers.some((q) => q.length >= 3 && convexOverlap(cand, q, 0.02))) { extra.push(cand); break; }
          lo++;
          hi--;
        }
        k0 = k1 + 1;
      }
    }
  });
  return [...out, ...extra];
}

/** Vorrang senkrechter Aufstellung (Nutzer 05.12.2026): ein Schrägwinkel gewinnt erst mit 15 % mehr Plätzen */
const ANGLE90_BONUS = 0.15;

function computeGarageLayout(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, obstacles: V[][]): GarageLayout {
  const ctx = rowContext(outline, cores, ramp, props, obstacles);
  const want = props.arrangement ? GARAGE_ARRANGEMENTS.find((x) => x.key === props.arrangement) : undefined;
  if (want) {
    const r0 = closeLoops(ctx, arrangementBest(ctx, want));
    const t = tidyRows(ctx, want);
    const r = t && scoreOf(t) >= TIDY_SHARE * scoreOf(r0) ? t : r0;
    const linkedW = linkedOf(ctx, r.drives, r.spots);
    return clearAisles(ctx, { spots: trimFar(r.spots, r.dead.far), perimeterLines: [], rampZones: ctx.zones, arrangement: want.key, frame: r.frame, grid: { frame: r.frame, phase: r.opt.phase ?? 0, pitch: r.spec.pitch }, drives: [...r.drives, ...(r.dead.links ?? [])], lines: r.lines, deadEnds: r.dead.aisles, deadEndSpots: 0, coresInAisles: r.coreHits, ...(linkedW !== undefined ? { rampLinked: linkedW } : {}) });
  }
  // Automatisch: jede Aufstellung grob, die drei besten fein (Quergassen, Endreihen, Reihen an Kernen); das Ringlayout als
  // Rückfall für verwinkelte Umrisse. Bei fast gleicher Zahl gelten längs vor quer und senkrecht vor schräg (durchgehende
  // Fahrgassen längs der langen Seite, Gegenverkehr ohne Einbahnregelung – Nutzer 20.11.2026).
  // Nutzer 05.12.2026: 90° bevorzugt – ein Schrägwinkel nur, wenn er deutlich mehr Plätze bringt (Schrägplätze lagen verstreut)
  const weight = (k: GarageArrangement, n: number) => n * (1 + (k.dir === 'long' ? 0.03 : 0) + (k.angle === 90 ? ANGLE90_BONUS : 0));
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
  const linkPen = (r: RowResult) => (linkedOf(ctx, r.drives, r.spots) === false ? CORE_IN_AISLE : 0);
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
  // Nutzer 07.12.2026 (2): aufgeräumte 90°-Reihen (durchgehende Gassen, ganze Quergassen) vor dem freien Muster, solange sie fast so
  // viele Plätze bringen – dann ohne Teilung in Bereiche
  let tidy: { k: GarageArrangement; r: RowResult } | null = null;
  for (const k of allowed.filter((x) => x.angle === 90)) {
    const t = tidyRows(ctx, k);
    if (t && t.spots.length && (!tidy || weight(k, scoreOf(t)) > weight(tidy.k, scoreOf(tidy.r)))) tidy = { k, r: t };
  }
  if (tidy && (!best || scoreOf(tidy.r) >= TIDY_SHARE * scoreOf(best.r))) {
    const r = tidy.r;
    const linkedT = linkedOf(ctx, r.drives, r.spots);
    return settleDeadEnds(ctx, clearAisles(ctx, { spots: trimFar(r.spots, r.dead.far), perimeterLines: [], rampZones: ctx.zones, arrangement: tidy.k.key, frame: r.frame, grid: { frame: r.frame, phase: r.opt.phase ?? 0, pitch: r.spec.pitch }, drives: [...r.drives, ...(r.dead.links ?? [])], lines: r.lines, deadEnds: r.dead.aisles, deadEndSpots: 0, coresInAisles: r.coreHits, ...(linkedT !== undefined ? { rampLinked: linkedT } : {}) }));
  }
  // das Ringlayout führt Fahrringe um die Kerne – Kerne stünden in Fahrgassen; nur als Rückfall ohne jedes Reihenmuster
  if (!best) {
    const ring = garageLayoutRing(outline, cores, ramp, props, obstacles);
    return { spots: ctx.reach.filter(ring.spots, ctx.depthOf), perimeterLines: ring.perimeterLines, rampZones: ctx.zones, arrangement: 'ring' };
  }
  best = { k: best.k, r: closeLoops(ctx, best.r) };
  const linked = linkedOf(ctx, best.r.drives, best.r.spots);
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
  const w90 = (l: GarageLayout, angle: number) => layoutScore(l) * (angle === 90 ? 1 + ANGLE90_BONUS : 1);
  let splitAngle: number = best.k.angle;
  for (const angle of angles) {
    const c0 = splitLayout(outline, cores, ramp, { ...props, spotAngle: angle }, obstacles, ctx, single);
    if (c0 === single) continue;
    const c = clearAisles(ctx, c0);
    if (w90(c, angle) > w90(split, splitAngle)) {
      split = c;
      splitAngle = angle;
    }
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
/**
 * Anschluss der Rampe im Layout der ganzen Garage: eine Gasse trifft den Mündungsstreifen – oder die Mündung führt in freie
 * Fahrfläche, von der aus Plätze erreichbar sind (die Erreichbarkeit prüft eine Durchfahrt voller Breite ab der Rampenspur), und kein
 * Platz liegt im Mündungsstreifen. Wie bei den zwei Bereichen (splitLayout); sonst galt eine Aufstellung, deren Gassen knapp neben
 * der Mündung beginnen, als nicht angeschlossen und unterlag jeder Teilung (Neustadt 848a, 06.12.2026)
 */
function linkedOf(ctx: RowContext, drives: readonly V[][], spots: readonly V[][]): boolean | undefined {
  const strict = rampLinked(ctx.zones, drives, ctx.a);
  if (strict !== false || ctx.access.length) return strict;
  const ms = mouthStrip(ctx.zones!, ctx.a);
  return spots.length > 0 && !spots.some((q) => convexOverlap(q, ms, 0.05));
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
  const ang = garageFrame(P);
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
      const kept = reach.filterOpen([...la.spots, ...lb.spots], ctx.depthOf);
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
// Nutzer 07.12.2026 (2): „ordentliche 90°-Reihen“ – automatisch nur senkrechte Aufstellung; Schrägaufstellung nur mit gewähltem Winkel
const anglesOf = (props: GarageProps): GarageArrangement[] => {
  const own = GARAGE_ARRANGEMENTS.filter((k) => k.angle === (props.spotAngle ?? 90));
  return own.length ? own : GARAGE_ARRANGEMENTS.filter((k) => k.angle === 90);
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
  const base = garageFrame(P);
  const diff = (x: number, y: number) => { const t = (((x - y) % 180) + 180) % 180; return Math.min(t, 180 - t); };
  const edges = P.map((p, i) => ({ p, q: P[(i + 1) % P.length] })).map(({ p, q }) => ({ len: dist(p, q), ang: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI })).filter((e) => e.len >= 8).sort((x, y) => y.len - x.len);
  const pick = (list: number[]) => {
    const out: number[] = [];
    for (const x of list) if (!out.some((y) => diff(x, y) < 1)) out.push(x);
    return out.slice(0, 3);
  };
  const frames: Record<GarageDir, number[]> = {
    // Nutzer 07.12.2026 (2): eine nur leicht schräge Wand (schräger Baukörper, Hüllkante) gibt keinen eigenen Rahmen – die Reihen
    // bleiben im Raster der Gebäude
    long: pick([base, ...edges.filter((e) => diff(e.ang, base) <= 30 && !(diff(e.ang, base) > 1 && diff(e.ang, base) < 15)).map((e) => e.ang)]),
    cross: pick([base + 90, ...edges.filter((e) => diff(e.ang, base) >= 60 && !(diff(e.ang, base) > 75 && diff(e.ang, base) < 89)).map((e) => e.ang)]),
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
  /** Quergasse auch an Kernen, die eine innere Reihe beenden (Länge, 0 = keine) */
  coreTrim?: number;
  /**
   * Lage des Stellplatzrasters längs der Reihen (lokales x, m): alle Reihen eines Rahmens stehen auf demselben Raster x = phase + k·pitch –
   * gegenüberliegende Reihen und Reihen hintereinander fluchten (Nutzer 02.12.2026: „Stellplätze nicht versetzt zueinander“). Fehlt
   * sie, wird nur gezählt (jede Reihe frei, für die Musterwahl).
   */
  phase?: number;
  /**
   * Quergassen quer durch alle Reihen (lokale x-Bänder, Gassenbreite): Nutzer 07.12.2026 (2) – durchgehende Gassen statt Sackgassen;
   * an der Rampenmündung verbindet eine Quergasse alle Gassen des Musters mit der Rampe
   */
  cuts?: Iv[];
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
  // Nutzer 07.12.2026 (2): auch mitten im Abschnitt endet eine Gasse an der Rampenwand wie an einem Kern – die Gasse zerfällt in zwei
  // Stücke beiderseits der Rampe (Rampe im Hof quer zu den Gassen); Stücke ohne Anschluss fallen über die Erreichbarkeit weg
  if (aisleEnds) return;
  into.add(RAMP_HIT);
}

/** Kerne, die das lokale Rechteck berühren */
function coresIn(coreB: LB[], xa: number, xb: number, ya: number, yb: number, into: Set<number>, aisleEnds = false): void {
  // genau (schräg stehende Kerne): erst Hüllrechteck, dann Trennachsen
  coreB.forEach((c, i) => {
    if (!(c.x1 > xa + 0.05 && c.x0 < xb - 0.05 && c.y1 > ya + 0.05 && c.y0 < yb - 0.05 && convexOverlap(c.poly, rectL(xa, xb, ya, yb), 0.05))) return;
    // Gasse längs des Musters: ein Kern beendet die Gasse wie eine Wand (Nutzerskizze 30.11.2026) – auch mitten im Abschnitt: die
    // Gasse zerfällt dort in zwei Abschnitte, der Kern liegt an deren Enden (Neustadt 848a, 06.12.2026: sieben verstreute Kerne
    // ließen sonst fast kein Muster zu); Abschnitte ohne Anschluss fallen über die Erreichbarkeit weg
    if (aisleEnds) return;
    into.add(i);
  });
}
/** Kerne mitten in der Gasse xa…xb (nicht an ihren Enden): sie teilen die Gasse in Abschnitte */
function coreCuts(coreB: LB[], xa: number, xb: number, ya: number, yb: number): number {
  let n = 0;
  for (const c of coreB) if (c.x1 > xa + 0.05 && c.x0 < xb - 0.05 && c.y1 > ya + 0.05 && c.y0 < yb - 0.05 && c.x0 > xa + 0.5 && c.x1 < xb - 0.5 && convexOverlap(c.poly, rectL(xa, xb, ya, yb), 0.05)) n++;
  return n;
}
/** Stücke einer Gasse xa…xb (Band ya…yb) ohne die Kerne und die Rampe darin */
function aisleParts(coreB: LB[], rampB: RampLB | null, xa: number, xb: number, ya: number, yb: number): [number, number][] {
  const cuts: [number, number][] = [];
  for (const c of coreB) if (c.x1 > xa + 0.05 && c.x0 < xb - 0.05 && c.y1 > ya + 0.05 && c.y0 < yb - 0.05 && convexOverlap(c.poly, rectL(xa, xb, ya, yb), 0.05)) cuts.push([c.x0, c.x1]);
  if (rampTouches(rampB, xa, xb, ya, yb)) cuts.push([rampB.x0, rampB.x1]);
  let parts: [number, number][] = [[xa, xb]];
  for (const [c0, c1] of cuts) parts = parts.flatMap(([p0, p1]) => [[p0, Math.min(p1, c0)], [Math.max(p0, c1), p1]] as [number, number][]).filter(([p0, p1]) => p1 - p0 >= 0.5);
  return parts;
}

/**
 * eine Reihe im Band ya…yb mit der Gasse ab…ab (lokal): Stücke zwischen Kernen und Rampe, an der Wand gekürzt (innere Reihe:
 * Quergasse), Stellplätze und Quergassen. `sign` gibt bei Schrägaufstellung die Fahrtrichtung der Gasse an.
 */
function rowFill(ctx: RowContext, ang: number, sp: RowSpec, ya: number, yb: number, up: boolean, ab: Iv, wall: boolean, trimLo: number, trimHi: number, sign: number, out: { spots: V[][]; drives: V[][] } | null, hits: Set<number>, phase?: number, coreTrim = 0, cuts: Iv[] = []): number {
  const { PL, rowB, aisleB, coreB, rampB } = frameLocal(ctx, ang);
  const blocks = (list: LB[], y0: number, y1: number): Iv[] => list.filter((b) => b.y1 > y0 + 0.05 && b.y0 < y1 - 0.05).map((b) => [b.x0, b.x1] as Iv);
  const pieces = cutPieces(ivIntersect(bandOf(ctx, ang, PL, ya, yb), bandOf(ctx, ang, PL, ab[0], ab[1])), [...blocks(rowB, ya, yb), ...blocks(aisleB, ab[0], ab[1]), ...cuts].sort((p, q) => p[0] - q[0]));
  const ai = ab[1] - ab[0];
  const delta = sign * sp.slant;
  let n = 0;
  for (const p0 of pieces) {
    const p = { ...p0 };
    if (!wall) {
      // innere Reihe: an der Wand eine Quergasse (und ggf. Platz für eine Endreihe) frei lassen; kein Kern in der Quergasse
      // Quergasse, in der ein Kern stünde, entfällt (die Gasse endet dort; Sackgassen prüft deadEnds) – sie verwarf sonst das ganze
      // Muster (Neustadt 848a, 06.12.2026)
      const cross = (q0: number, q1: number): boolean => {
        const h = new Set<number>();
        coresIn(coreB, q0, q1, ya - ai, yb + ai, h);
        if (h.size) return false;
        for (const x of h) hits.add(x);
        rampIn(rampB, q0, q1, ya - ai, yb + ai, hits);
        out?.drives.push(rectL(q0, q1, ya - ai, yb + ai));
        return true;
      };
      if (p.wa && trimLo > 0) { p.a += trimLo; cross(p.a - ctx.a, p.a); }
      if (p.wb && trimHi > 0) { p.b -= trimHi; cross(p.b, p.b + ctx.a); }
      // `coreTrim`: auch am Kern, der die Reihe beendet, eine Quergasse – sie verbindet die Gassen beiderseits der Reihe, der Kern
      // liegt an ihrem Rand (Rundweg statt langer Sackgasse, wo eine Quergasse an der Wand durch einen Kern versperrt ist)
      if (coreTrim > 0) {
        const y0c = Math.min(ya, ab[0]), y1c = Math.max(yb, ab[1]);
        const coreAt = (x: number, lo: boolean) => coreB.some((c) => Math.abs((lo ? c.x1 : c.x0) - x) < 0.15 && c.y1 > y0c + 0.05 && c.y0 < y1c - 0.05);
        if (!p.wa && coreAt(p.a, true) && p.b - p.a > coreTrim + sp.pitch) { p.a += coreTrim; if (!cross(p.a - ctx.a, p.a)) p.a -= coreTrim; }
        if (!p.wb && coreAt(p.b, false) && p.b - p.a > coreTrim + sp.pitch) { p.b -= coreTrim; if (!cross(p.b, p.b + ctx.a)) p.b += coreTrim; }
      }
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
    // Quergassen nur durch die Reihen zwischen zwei Gassen – die Randreihen an der Wand bleiben ganz
    n += rowFill(ctx, ang, sp, e.y0, e.y1, e.t === 'U', [a.y0, a.y1], !!e.wall, o.trimLo, o.trimHi, sign, out, hits, o.phase ?? (out ? 0 : undefined), o.coreTrim ?? 0, e.wall ? [] : (o.cuts ?? []));
  });
  // Quergassen: Fahrfläche über die ganze Tiefe des Musters, wo das Band im Umriss liegt (Kerne darin teilen sie)
  if (out && o.cuts?.length && o.elems.length) {
    const ae = o.elems.filter((e) => e.t === 'A');
    const yLo = Math.min(...ae.map((e) => e.y0)), yHi = Math.max(...ae.map((e) => e.y1));
    const sw = PL.map((p) => ({ x: p.y, y: p.x }));
    for (const [c0, c1] of o.cuts)
      for (const [ya, yb] of bandIv(sw, c0, c1)) {
        const lo = Math.max(ya, yLo), hi = Math.min(yb, yHi);
        if (hi - lo < ctx.a) continue;
        const ys: number[] = [lo, hi];
        // Kerne und die Rampe teilen die Quergasse (keine Fahrgasse unter der Rampe – Prüfstand „Rampe×Gasse“)
        const obs = rampB ? [...coreB, rampB] : coreB;
        for (const c of obs) if (c.x1 > c0 + 0.05 && c.x0 < c1 - 0.05 && c.y1 > lo && c.y0 < hi) ys.push(Math.max(lo, c.y0), Math.min(hi, c.y1));
        ys.sort((p, q) => p - q);
        for (let i = 0; i + 1 < ys.length; i++) {
          const m = (ys[i]! + ys[i + 1]!) / 2;
          if (ys[i + 1]! - ys[i]! < 0.5) continue;
          if (obs.some((c) => c.x1 > c0 + 0.05 && c.x0 < c1 - 0.05 && c.y0 < m && c.y1 > m)) continue;
          out.drives.push(rectL(c0, c1, ys[i]!, ys[i + 1]!));
        }
      }
  }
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
function bestPattern(ctx: RowContext, ang: number, sp: RowSpec, bonus = true, trim = ctx.a): { value: number; opt: PatternOpt } | null {
  // je Rahmen und Aufstellung gemerkt: Vorauswahl, grobe Stufe und Teilung fragen dasselbe Muster ab (22.11.2026)
  const mk = `${ang}|${sp.angle}|${bonus ? 1 : 0}|${trim}`;
  if (ctx.patterns.has(mk)) return ctx.patterns.get(mk)!;
  const r = bestPattern0(ctx, ang, sp, bonus, trim);
  ctx.patterns.set(mk, r);
  return r;
}
function bestPattern0(ctx: RowContext, ang: number, sp: RowSpec, bonus = true, trim = ctx.a): { value: number; opt: PatternOpt } | null {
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
      const n = rowFill(ctx, ang, sp, ya, yb, up, up ? [yb, yb + sp.aisle] : [ya - sp.aisle, ya], wall, trim, trim, 1, null, hits);
      v = n - CORE_IN_AISLE * hits.size;
      memoRow.set(key, v);
    }
    return v;
  };
  const memoAisle = new Map<number, number>();
  const aisleVal = (p: number, k: number) => {
    const mk = p * 64 + k;
    let mv = memoAisle.get(mk);
    if (mv === undefined) memoAisle.set(mk, (mv = aisleVal0(p, k)));
    return mv;
  };
  const aisleVal0 = (p: number, k: number) => {
    const hits = new Set<number>();
    let link = 0, cuts = 0;
    for (const [xa, xb] of scanline(PL, Y(p + k / 2))) {
      cuts += coreCuts(coreB, xa, xb, Y(p), Y(p + k));
      rampIn(rampB, xa, xb, Y(p), Y(p + k), hits, true);
      if (bonus && mouthB && mouthB.x1 > xa + 0.3 && mouthB.x0 < xb - 0.3 && mouthB.y1 > Y(p) + 0.3 && mouthB.y0 < Y(p + k) - 0.3 && convexOverlap(mouthB.poly, rectL(xa, xb, Y(p), Y(p + k)), 0.3)) link = MOUTH_LINK_BONUS;
    }
    return -CORE_IN_AISLE * hits.size - CORE_CUT * cuts + link;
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
  return { value: val[bestK], opt: { elems, trimLo: trim, trimHi: trim } };
}

/**
 * größte Länge einer Sackgasse ab dem Anschluss (m). Keine Garagenverordnung der Länder begrenzt sie; die EAR 05 (FGSV) empfiehlt
 * höchstens 15 m, wo Sackgassen nicht vermeidbar sind (Nutzer 30.11.2026: „Sackgassen … nur in einer gewissen Länge“)
 */
export const DEAD_END_MAX_M = 15;
/** größte Länge eines Anschlusses über freie Fläche, der eine Gasse zum Rundweg schließt (m) */
/**
 * größte Länge eines Anschlusses über freie Fläche, der eine Gasse zum Rundweg schließt oder seitlich einmündet (m). 10 m bis
 * 06.12.2026; der Weg ist eine geprüfte Durchfahrt voller Breite und wird Fahrfläche (Neustadt 848a: der Weg von der Rampe in die
 * Gassen war länger, alle Gassen galten als Sackgassen)
 */
const LINK_MAX = 20;
/** Gewicht eines Stellplatzes an einer Sackgasse: Layouts ohne Sackgassen gehen vor, solange sie nicht deutlich weniger Plätze bringen */
const DEAD_END_WEIGHT = 1;
/** ein Kern in einer Fahrgasse wiegt schwerer als jede Platzzahl: solche Muster gelten nur, wenn es kein anderes gibt */
const CORE_IN_AISLE = 1000;
/** Kern mitten in einer Gasse (teilt sie, Musterwahl): kostet etwa die Plätze, die an den kürzeren Abschnitten wegfallen */
const CORE_CUT = 3;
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

/**
 * Quergasse an der Rampenmündung (Nutzer 07.12.2026 (2): durchgehende Gassen): liegt die Rampe längs der Gassen (sie beendet eine
 * Gasse), verbindet eine Quergasse quer durch alle Reihen direkt hinter dem Auslauf bzw. dem Rangierbereich die Gassen des Musters
 */
function mouthCuts(ctx: RowContext, ang: number): Iv[][] {
  const { rampB, mouthB } = frameLocal(ctx, ang);
  if (!rampB || !mouthB || !rampB.parallel) return [];
  const fwd = (mouthB.x0 + mouthB.x1) / 2 > (rampB.x0 + rampB.x1) / 2;
  const e = fwd ? rampB.x1 : rampB.x0;
  return [0, ctx.a].map((o) => [fwd ? [e + o, e + o + ctx.a] : [e - o - ctx.a, e - o]] as Iv[]);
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
    for (const cuts of [[], ...mouthCuts(ctx, c.ang)]) {
      const opt = withPhase(ctx, c.ang, sp, { ...c.b!.opt, cuts });
      const r = rowPattern(ctx, c.ang, sp, opt, false);
      const kept = reach.filterOpen(r.spots, ctx.depthOf);
      const cand: RowResult = { n: kept.length, frame: c.ang, spec: sp, opt, spots: kept, drives: r.drives, lines: r.lines, dead: reach.deadEnds(kept, r.lines, r.drives), coreHits: r.coreHits };
      if (!best.spots.length || scoreOf(cand) > scoreOf(best)) best = cand;
    }
  }
  return best;
}
/** fein: Quergassen mit oder ohne Endreihe an jeder Querwand, dann Reihen an Wänden und Kernen nachfüllen */
function arrangementFine(ctx: RowContext, c: RowResult): RowResult {
  let best: RowResult = c;
  const ext = ctx.a + ctx.d;
  const cutList = [c.opt.cuts ?? [], ...[[], ...mouthCuts(ctx, c.frame)].filter((x) => JSON.stringify(x) !== JSON.stringify(c.opt.cuts ?? []))];
  for (const trimLo of [ctx.a, ext])
    for (const trimHi of [ctx.a, ext])
    for (const coreTrim of [0, ctx.a])
    for (const cuts of cutList) {
      const opt = withPhase(ctx, c.frame, c.spec, { ...c.opt, trimLo, trimHi, coreTrim, cuts });
      const r = rowPattern(ctx, c.frame, c.spec, opt, false);
      // Reihen an den Wänden nur bei senkrechter Aufstellung und auf demselben Raster (keine senkrechten Plätze zwischen schrägen)
      const walls = c.spec.angle === 90 ? fillWallRows(ctx, r.spots, r.drives, { frame: c.frame, phase: opt.phase ?? 0 }) : r.spots;
      const filled = fillParallel(ctx, walls, r.drives);
      const reach = reachOf(ctx, c.spec);
      const kept = reach.filterOpen(filled, ctx.depthOf);
      let cand: RowResult = { n: kept.length, frame: c.frame, spec: c.spec, opt, spots: kept, drives: r.drives, lines: r.lines, dead: reach.deadEnds(kept, r.lines, r.drives), coreHits: r.coreHits };
      // Anschlüsse über freie Fläche (Weg von der Rampe in die Gassen) werden Fahrfläche: Plätze an ihren Rändern
      if (c.spec.angle === 90 && cand.dead.links?.length) {
        const drives2 = [...r.drives, ...cand.dead.links];
        // für die Anordnung auf die Gassenbreite vor senkrechten Plätzen verbreitert (die Fronttiefe prüft die Erreichbarkeit)
        const wide = cand.dead.links.map((q) => {
          const u = norm(sub(q[1]!, q[0]!)), v = norm(sub(q[3]!, q[0]!));
          const du = Math.max(0, (ctx.fa - dist(q[0]!, q[1]!)) / 2), dv = Math.max(0, (ctx.fa - dist(q[0]!, q[3]!)) / 2);
          return [add(q[0]!, add(mul(u, -du), mul(v, -dv))), add(q[1]!, add(mul(u, du), mul(v, -dv))), add(q[2]!, add(mul(u, du), mul(v, dv))), add(q[3]!, add(mul(u, -du), mul(v, dv)))];
        });
        const more = fillDriveRows(ctx, kept, [...r.drives, ...wide], { frame: c.frame, phase: opt.phase ?? 0 });
        if (more.length > kept.length) {
          const kept2 = reach.filterOpen(more, ctx.depthOf);
          const c2: RowResult = { ...cand, n: kept2.length, spots: kept2, drives: drives2, dead: reach.deadEnds(kept2, r.lines, drives2) };
          if (scoreOf(c2) > scoreOf(cand)) cand = c2;
        }
      }
      if (scoreOf(cand) > scoreOf(best)) best = cand;
    }
  return best;
}
/**
 * Rundwege schließen (Neustadt 848a, 06.12.2026): bleiben Plätze an Sackgassen über DEAD_END_MAX_M, eine Quergasse quer durch die
 * Reihen zur Nachbargasse – an den Enden des gemeinsamen Stücks oder bei den Sackgassenplätzen, frei von Kernen und Rampe. Gilt, wenn
 * danach mehr Plätze bleiben (die Plätze in der neuen Quergasse entfallen).
 */
function closeLoops(ctx: RowContext, r0: RowResult): RowResult {
  const reach = reachOf(ctx, r0.spec);
  const solids = [...ctx.solids, ...(ctx.zones ? [ctx.zones.body] : []), ...ctx.access];
  let r = r0;
  for (let it = 0; it < 4 && (r.dead.far?.size ?? 0) > 0; it++) {
    const L = r.lines.map((l) => { const u = norm(sub(l.b, l.a)); return { ...l, u, n: { x: -u.y, y: u.x }, len: dist(l.a, l.b) }; });
    const far = r.spots.filter((_, i) => r.dead.far!.has(i)).map((s) => mul(add(s[0], s[1]), 0.5));
    const cands: V[][] = [];
    for (const g of L)
      for (const o of L) {
        if (g === o || Math.abs(cross(g.u, o.u)) > 0.01) continue;
        const off = dot(sub(o.a, g.a), g.n);
        // Nachbargasse auf der +n-Seite, dazwischen höchstens eine Doppelreihe
        if (off <= 0.5 || off > 2 * ctx.d + g.h + o.h + 0.6) continue;
        const oa = dot(sub(o.a, g.a), g.u), ob = dot(sub(o.b, g.a), g.u);
        const lo = Math.max(0, Math.min(oa, ob)), hi = Math.min(g.len, Math.max(oa, ob));
        if (hi - lo < ctx.a) continue;
        const near = far.filter((f) => { const pe = dot(sub(f, g.a), g.n); return pe > -g.h - 1 && pe < off + o.h + 1; }).map((f) => dot(sub(f, g.a), g.u));
        if (!near.length) continue;
        const ts = new Set([lo, hi - ctx.a, Math.min(...near) - ctx.a / 2, Math.max(...near) - ctx.a / 2].map((t) => Math.round(Math.min(hi - ctx.a, Math.max(lo, t)) * 4) / 4));
        for (const t of ts) {
          const p = (x: number, y: number) => add(g.a, add(mul(g.u, x), mul(g.n, y)));
          const rect = [p(t, 0), p(t + ctx.a, 0), p(t + ctx.a, off), p(t, off)];
          if (polygonInside(rect, ctx.P, 0.05) && !solids.some((q) => convexOverlap(rect, q, 0.05))) cands.push(rect);
        }
      }
    let best = r;
    for (const rect of cands.slice(0, 16)) {
      const spots = r.spots.filter((q) => !convexOverlap(q, rect, 0.05));
      const kept = reach.filter(spots, ctx.depthOf);
      const drives = [...r.drives, rect];
      const cand: RowResult = { ...r, n: kept.length, spots: kept, drives, dead: reach.deadEnds(kept, r.lines, drives) };
      if (scoreOf(cand) > scoreOf(best) + 0.5) best = cand;
    }
    if (best === r) break;
    r = best;
  }
  return r;
}
/**
 * Aufgeräumte 90°-Reihen (Nutzer 07.12.2026 (2): „ordentliche 90°-Reihen, durchgehende Gassen, keine einzelnen Längsparker“): das
 * Querschnittsmuster (Gassen, Doppel- und Randreihen) über die ganze Länge, alle Plätze auf einem Raster; die Reihen laufen bis an
 * die Wand. Verbunden wird über ganze Quergassen quer durch alle Reihen (auf dem Raster, drei Plätze breit), gierig gewählt nach
 * den erreichbaren Plätzen (ohne Sackgassen über DEAD_END_MAX_M). Keine Einzelplätze, kein Freiräumen einzelner Plätze.
 */
const TIDY_MAX_CUTS = 4;
/** aufgeräumte Reihen gelten, solange sie mindestens diesen Anteil der Plätze des freien Musters bringen */
const TIDY_SHARE = 0.8;
function tidyRows(ctx: RowContext, k: GarageArrangement): RowResult | null {
  if (k.angle !== 90) return null;
  const sp = specOf(ctx, 90);
  const reach = ctx.reach;
  const cands: { ang: number; opt: PatternOpt; value: number }[] = [];
  for (const ang of ctx.frames[k.dir]) {
    for (const bonus of ctx.zones ? [true, false] : [true])
      for (const trim of [0, ctx.a]) {
        const b = bestPattern(ctx, ang, sp, bonus, trim);
        if (b) cands.push({ ang, opt: b.opt, value: b.value - (trim ? 0 : 1e-3) });
      }
    for (const u of uniformPatterns(ctx, ang, sp)) cands.push({ ang, opt: u.b.opt, value: u.b.value });
  }
  const seen = new Set<string>();
  const uniq = cands.sort((x, y) => y.value - x.value).filter((c) => {
    const key = `${c.ang}|${JSON.stringify(c.opt.elems.map((e) => [e.t, e.y0.toFixed(2)]))}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  let best: RowResult | null = null;
  const m = Math.ceil(ctx.a / sp.pitch - 1e-6) * sp.pitch;
  for (const c of uniq.slice(0, 6)) {
    const base = withPhase(ctx, c.ang, sp, { ...c.opt, trimLo: 0, trimHi: 0, coreTrim: 0, cuts: [] });
    const phase = base.phase ?? 0;
    const { PL } = frameLocal(ctx, c.ang);
    const x0 = Math.min(...PL.map((p) => p.x)), x1 = Math.max(...PL.map((p) => p.x));
    // Muster ohne Erreichbarkeit (billig) und mit (teuer): die Wertung ist höchstens die Zahl der Plätze des Musters – damit lassen
    // sich Quergassen überspringen, die nicht gewinnen können, ohne das Ergebnis zu ändern
    const rawCuts = (cuts: Iv[]) => { const opt = { ...base, cuts }; return { opt, r: rowPattern(ctx, c.ang, sp, opt, false) }; };
    // Sackgassen erst, wenn die Wertung sie braucht (Performance 11.12.2026): Plätze minus Kernabzug ist eine obere Schranke der Wertung;
    // reicht sie nicht, bleibt der Vergleich ohnehin falsch. Gebraucht, wird der Wert genau wie zuvor gerechnet
    const finish = ({ opt, r }: ReturnType<typeof rawCuts>): RowResult => {
      const kept = reach.filter(r.spots, ctx.depthOf);
      let dead: ReturnType<Reach['deadEnds']> | undefined;
      return { n: kept.length, frame: c.ang, spec: sp, opt, spots: kept, drives: r.drives, lines: r.lines, get dead() { return (dead ??= reach.deadEnds(kept, r.lines, r.drives)); }, coreHits: r.coreHits };
    };
    const beats = (r: RowResult, thr: number) => r.spots.length - CORE_IN_AISLE * r.coreHits > thr && scoreOf(r) > thr;
    const evalCuts = (cuts: Iv[]): RowResult => finish(rawCuts(cuts));
    // Lagen der Quergassen: auf dem Raster über die ganze Länge, dazu die Mündung der Rampe
    const pos: Iv[] = [];
    for (let q = Math.ceil((x0 - phase) / sp.pitch) - 1; phase + q * sp.pitch < x1; q++) pos.push([phase + q * sp.pitch, phase + q * sp.pitch + m]);
    for (const mc of mouthCuts(ctx, c.ang)) pos.push(...mc);
    let cur = evalCuts([]);
    const apart = (cuts: Iv[], p: Iv) => !cuts.some((q) => q[1] > p[0] - 2 * ctx.d && q[0] < p[1] + 2 * ctx.d);
    for (let round = 0; round < TIDY_MAX_CUTS; round++) {
      let next: RowResult | null = null;
      const cuts = cur.opt.cuts ?? [];
      const singles: { p: Iv; raw: ReturnType<typeof rawCuts>; bound: number; r: RowResult | null; i: number }[] = [];
      for (const p of pos) {
        if (!apart(cuts, p)) continue;
        const raw = rawCuts([...cuts, p]);
        // Schranke der Wertung: höchstens die Plätze mit freier Gasse, abzüglich Kernen in Gassen (Performance 11.12.2026; die Auswahl
        // bleibt gleich – übersprungen wird nur, was nicht gewinnen kann)
        const bound = Math.min(raw.r.spots.length, reach.freeCount(raw.r.spots, ctx.depthOf)) - CORE_IN_AISLE * raw.r.coreHits;
        const one: (typeof singles)[number] = { p, raw, bound, r: null, i: singles.length };
        singles.push(one);
        if (bound <= scoreOf(next ?? cur) + 0.5) continue;
        one.r = finish(raw);
        if (beats(one.r, scoreOf(next ?? cur) + 0.5)) next = one.r;
      }
      // keine einzelne Quergasse hilft: je zwei (ein Rundweg braucht oft beide Enden)
      if (!next && cuts.length + 2 <= TIDY_MAX_CUTS) {
        // die acht besten Einzelnen: übersprungene nur auswerten, solange ihre Schranke noch unter die acht reichen kann
        const byBound = [...singles].sort((x, y) => y.bound - x.bound);
        for (const one of byBound) {
          const known = singles.filter((x) => x.r).map((x) => scoreOf(x.r!)).sort((x, y) => y - x);
          if (known.length >= 8 && one.bound < known[7]!) break;
          if (!one.r) one.r = finish(one.raw);
        }
        const top = singles.filter((x): x is typeof x & { r: RowResult } => !!x.r).sort((x, y) => scoreOf(y.r) - scoreOf(x.r) || x.i - y.i).slice(0, 8);
        for (let i = 0; i < top.length; i++)
          for (let j = i + 1; j < top.length; j++) {
            if (!apart([top[i]!.p], top[j]!.p)) continue;
            const r = evalCuts([...cuts, top[i]!.p, top[j]!.p]);
            if (beats(r, scoreOf(next ?? cur) + 0.5)) next = r;
          }
      }
      if (!next) break;
      cur = next;
    }
    // Endreihen an den Wänden im Raster vor den Quergassen und Gassenenden (ganze Reihen, keine Einzelplätze)
    {
      const r = rowPattern(ctx, c.ang, sp, cur.opt, false);
      const more = fillWallRows(ctx, r.spots, r.drives, { frame: c.ang, phase }, true);
      if (more.length > r.spots.length) {
        const kept = reach.filter(more, ctx.depthOf);
        const c2: RowResult = { ...cur, n: kept.length, spots: kept, dead: reach.deadEnds(kept, r.lines, r.drives) };
        if (scoreOf(c2) > scoreOf(cur)) cur = c2;
      }
    }
    if (!best || scoreOf(cur) > scoreOf(best)) best = cur;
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
  const list = GARAGE_ARRANGEMENTS.map((k) => {
    const l = garageLayout(outline, cores, ramp, { ...props, arrangement: k.key });
    return { ...k, spots: l.spots.length, deadEnds: l.deadEnds ?? 0, coresInAisles: l.coresInAisles ?? 0, aisle: k.angle === 90 ? g.a : g.angledAisle(k.angle) };
  });
  // Gassennetz (senkrecht, Gegenverkehr) zur Wahl; „Automatisch“ bleibt bei den Reihenmustern
  const net = garageLayout(outline, cores, ramp, { ...props, arrangement: NET_ARRANGEMENT });
  return [...list, { key: NET_ARRANGEMENT, angle: 90 as GarageAngle, dir: 'long' as GarageDir, spots: net.spots.length, deadEnds: 0, coresInAisles: 0, aisle: g.a }];
}

/**
 * zweiter Durchgang: senkrechte Reihen an den Wänden (Rücken an der Wand), wo davor eine freie, kernfreie Gasse liegt – Endreihen
 * an den Querwänden und Reihen in Randzipfeln. Fahrflächen bleiben frei.
 */
function fillWallRows(ctx: RowContext, spots0: V[][], drives: V[][], grid: { frame: number; phase: number }, tidy = false): V[][] {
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
    // aufgeräumt: nur Wände im Raster (keine schrägen Plätze an einer schrägen Wand)
    if (tidy && !onGrid && Math.abs(Math.abs(fx.y) - 1) >= 1e-3) continue;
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
      if (!hit(lane, coreBoxes) && (!tidy || j > i))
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

/** senkrechte Plätze an den Rändern der Fahrflächen (Gassenenden, Quergassen), Front an der Fahrfläche */
function fillDriveRows(ctx: RowContext, spots0: V[][], drives: V[][], grid: { frame: number; phase: number }): V[][] {
  const { P, w, d } = ctx;
  const spots = [...spots0];
  const boxes: LB[] = [...spots.map(lbOf), ...spots.map((s) => lbOf(frontAisle(s, ctx.depthOf(s)))), ...drives.map(lbOf), ...ctx.solids.map(lbOf), ...(ctx.zones ? [ctx.zones.occupied, ...ctx.zones.maneuvering, ctx.zones.body] : []).map(lbOf), ...ctx.access.map(lbOf)];
  const hit = (q: V[]) => {
    const b = lbOf(q);
    for (const o of boxes) if (o.x1 > b.x0 + 0.05 && o.x0 < b.x1 - 0.05 && o.y1 > b.y0 + 0.05 && o.y0 < b.y1 - 0.05 && convexOverlap(q, o.poly, 0.05)) return true;
    return false;
  };
  // die volle Gasse vor dem Platz frei von Kernen und Rampe (die Anschlüsse sind schmaler als die Gasse)
  const hard = [...ctx.solids, ...(ctx.zones ? [ctx.zones.body, ctx.zones.occupied] : [])];
  const blocked = (s: V[]) => { const f = frontAisle(s, ctx.a); return hard.some((o) => convexOverlap(f, o, 0.05)); };
  for (const dr of drives) {
    if (dr.length !== 4) continue;
    const D = ensureCCW(dr);
    for (let i = 0; i < 4; i++) {
      const a = D[i]!, b = D[(i + 1) % 4]!;
      const len = dist(a, b);
      if (len < w) continue;
      const u = norm(sub(b, a));
      const out = { x: u.y, y: -u.x };
      // Tiefe der Fahrfläche quer zur Kante: mindestens die Gassenbreite
      if (dist(D[(i + 2) % 4]!, b) < ctx.fa - 0.05) continue;
      const fx = rotate(u, -grid.frame);
      const onGrid = Math.abs(Math.abs(fx.x) - 1) < 1e-3;
      let t0 = 0;
      if (onGrid) {
        const ax = rotate(a, -grid.frame).x;
        const x0 = fx.x > 0 ? ax : ax - w;
        const sgn = fx.x > 0 ? 1 : -1;
        t0 = ((((grid.phase - x0) * sgn) % w) + w) % w;
      }
      // höchstens maxRow Plätze am Stück: Lücken am Raster wie in den Reihen (rowFill), abseits des Rasters keine Ergänzung
      if (Number.isFinite(ctx.maxRow) && !onGrid) continue;
      const M = ctx.maxRow + 1;
      const gap = (t: number) => {
        if (!Number.isFinite(ctx.maxRow)) return false;
        const p = rotate(add(a, mul(u, t)), -grid.frame).x;
        const k = Math.round((Math.min(p, p + fx.x * w) - grid.phase) / w);
        return ((k % M) + M) % M === ctx.maxRow;
      };
      for (let t = t0; t + w <= len + 1e-6; ) {
        const p0 = add(a, mul(u, t)), p1 = add(a, mul(u, t + w));
        const s = [p1, p0, add(p0, mul(out, d)), add(p1, mul(out, d))];
        if (!gap(t) && polygonInside(s, P, 0.05) && !hit(s) && !blocked(s)) {
          spots.push(s);
          boxes.push(lbOf(s));
          t += w;
        } else t += onGrid ? w : 0.25;
      }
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
  /** Bogen einer gebogenen Rampe (rampBent), sonst fehlt er */
  bend?: V[] | null;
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
export function rampAt(outline: V[], i: number, t: number, width: number, frame?: V): V[] {
  const P = ensureCCW(outline);
  const a = P[i % P.length];
  const b = P[(i + 1) % P.length];
  let u = norm(sub(b, a));
  let inward = { x: -u.y, y: u.x };
  let p = add(a, mul(sub(b, a), t));
  // schräge Kante in einem rechtwinkligen Umriss (Nutzer 05.12.2026): die Rampe läuft im Rahmen der Gebäude (Achse am nächsten zur
  // Kantennormalen), ihr Portal berührt die Kante mit der vorderen Ecke – sonst trifft die Mündung schräg auf die Fahrgassen
  if (frame) {
    const f = norm(frame), g = { x: -f.y, y: f.x };
    const ax = [f, g, mul(f, -1), mul(g, -1)].sort((x, y) => dot(y, inward) - dot(x, inward))[0]!;
    const c = dot(ax, inward);
    if (c < 0.9995 && c > 0.7) {
      const u2 = { x: ax.y, y: -ax.x };
      // so weit nach innen, dass beide Portalecken innen liegen
      const off = Math.max(...[-1, 1].map((k) => -dot(mul(u2, (k * width) / 2), inward))) / c;
      p = add(p, mul(ax, Math.max(0, off) + 0.02));
      u = u2;
      inward = ax;
    }
  }
  const r0 = add(p, mul(u, -width / 2));
  const r1 = add(p, mul(u, width / 2));
  const q = [r0, r1, add(r1, mul(inward, RAMP_LENGTH)), add(r0, mul(inward, RAMP_LENGTH))];
  // nicht auf den Nachbarwänden (Nutzer 13.12.2026: „die Außenwand nicht überdecken, sondern innenseitig daran anschließen“): liegt
  // eine Seite näher als die Wandstärke an der Kontur, rückt die Rampe quer zu sich davon weg
  for (let k = 0; k < 3; k++) {
    const lo = rampSideGap(P, q, -1), hi = rampSideGap(P, q, 1);
    const need = RAMP_WALL_INSET - 0.02;
    const sh = lo < need && hi > need + (need - lo) ? need - lo : hi < need && lo > need + (need - hi) ? -(need - hi) : 0;
    if (Math.abs(sh) < 0.005) break;
    for (let i = 0; i < 4; i++) q[i] = add(q[i]!, mul(u, sh));
  }
  // Rampe im Rahmen der Gebäude an einer schiefen Wand: das Portal folgt dem Wandwinkel (Nutzer 13.12.2026) – beide Portalecken längs
  // der Rampe bis an die Wandflucht, kein Keil zwischen Tor und Wand
  if (dot(inward, { x: -norm(sub(b, a)).y, y: norm(sub(b, a)).x }) < 0.9995) {
    const ue = norm(sub(b, a));
    const back = mul(inward, -1);
    const den = cross(back, ue);
    if (Math.abs(den) > 1e-6) for (const i of [0, 1]) {
      const t = cross(sub(a, q[i]!), ue) / den;
      if (Math.abs(t) < width) q[i] = add(q[i]!, mul(back, t));
    }
  }
  return q;
}

/**
 * kleinster Abstand einer Rampenseite zur Garagenkontur (m): `side` −1 = Seite r0–r3, +1 = Seite r1–r2; die ersten Meter am Portal zählen
 * nicht (dort durchstößt die Rampe die Wand), dazu die halbe Mündung auf dieser Seite
 */
export function rampSideGap(outline: V[], ramp: V[], side: -1 | 1): number {
  const [r0, r1, r2, r3] = ramp as [V, V, V, V];
  const [a, b] = side < 0 ? [r0, r3] : [r1, r2];
  const m = mul(add(r2, r3), 0.5);
  const L = dist(a, b) || 1;
  let g = Infinity;
  for (let k = 0; k <= 20; k++) {
    const t = k / 20;
    if (t * L < RAMP_WALL_INSET + 0.1) continue;
    g = Math.min(g, distToPolygonBoundary(add(a, mul(sub(b, a), t)), outline));
  }
  for (let k = 0; k <= 4; k++) g = Math.min(g, distToPolygonBoundary(add(b, mul(sub(m, b), k / 4)), outline));
  return g;
}

/**
 * Innenradius einer gebogenen Rampe (m): EAR 05 Abschnitt 4.5 – Wendel- und Kurvenrampen mit Innenradius ab 5,00 m (darunter fährt ein
 * Pkw nicht ohne Rangieren durch); dazu Fahrbahn ≥ 3,50 m bei gewendelten Rampen (M-GarVO § 4 Abs. 3), hier die Rampenbreite.
 */
export const RAMP_BEND_INNER_R = 5;

/** gebogene Rampe: `bend` = Bogen von der Einfahrt an der Wand (bend[0]/bend[last]) bis zum geraden Stück `ramp` (Viereck wie rampAt) */
export interface BentRamp { ramp: V[]; bend: V[]; turn: 1 | -1; arc: number; /** 'mouth': Bogen am unteren Ende (gerades Stück an der Wand davor) */ at?: 'portal' | 'mouth' }

/**
 * Rampe mit 90°-Bogen (Nutzer 13.12.2026: „Rampen, die z. B. 90 Grad gebogen in die Garage führen“): Einfahrt an Kante i bei t, quer zur
 * Wand, der Bogen dreht zur Seite `turn` (+1 zum Kantenende), danach gerade bis zur Mündung; Länge der Mittellinie zusammen RAMP_LENGTH.
 * `bend` als Ring: Einfahrt r0, Bogen auf der r0-Seite, Bogenende r0/r1 des geraden Stücks, Bogen auf der r1-Seite zurück zu r1.
 */
export interface BendSpec {
  /** Bogenwinkel in Grad (30–180) */ angle: number;
  /** Innenradius (m, ≥ RAMP_BEND_INNER_R) */ radius: number;
  /**
   * Lage des Bogens: 'portal' = gleich hinter der Einfahrt, danach gerade; 'mouth' = gerade an der Wand entlang, der Bogen führt unten um
   * die Ecke in die Fahrgasse (Nutzer 13.12.2026: Vorgabe)
   */
  at?: 'portal' | 'mouth';
}
/** gerades Stück hinter einem Bogen am unteren Ende (m): die Mündung zeigt in Gassenrichtung */
export const RAMP_MOUTH_TAIL = 2;
export const BEND_DEFAULT: BendSpec = { angle: 90, radius: RAMP_BEND_INNER_R };

export function rampBent(outline: V[], i: number, t: number, width: number, turn: 1 | -1, segs = 12, spec: BendSpec = BEND_DEFAULT): BentRamp {
  const P = ensureCCW(outline);
  const a = P[i % P.length]!, b = P[(i + 1) % P.length]!;
  const u = norm(sub(b, a));
  return rampBentAt(add(a, mul(sub(b, a), t)), u, width, turn, spec, segs);
}

/**
 * gebogene Rampe mit Einfahrtsmitte p, Einfahrt längs u (r0 → r1), Fahrtrichtung d0 = links von u; turn +1: Bogenmittelpunkt rechts der
 * Fahrtrichtung (auf der Seite von u). spec.at 'mouth': erst gerade, dann der Bogen, dahinter RAMP_MOUTH_TAIL bis zur Mündung.
 * Der Ring `bend` reicht von der Einfahrt bis zum Anfang von `ramp` (Seite r0 hin, Seite r1 zurück).
 */
export function rampBentAt(p: V, u: V, width: number, turn: 1 | -1, spec: BendSpec = BEND_DEFAULT, segs = 12): BentRamp {
  const n = { x: -u.y, y: u.x };
  const ang = (Math.max(30, Math.min(180, spec.angle)) * Math.PI) / 180;
  const Rc = Math.max(RAMP_BEND_INNER_R, spec.radius) + width / 2;
  const arc = ang * Rc;
  const mouth = spec.at === 'mouth';
  const pre = mouth ? Math.max(0.5, RAMP_LENGTH - arc - RAMP_MOUTH_TAIL) : 0;
  const tail = mouth ? RAMP_MOUTH_TAIL : Math.max(2, RAMP_LENGTH - arc);
  const ut = mul(u, turn);
  const A = add(p, mul(n, pre));
  const C = add(A, mul(ut, Rc));
  const rad = (th: number) => add(mul(ut, -Math.cos(th)), mul(n, Math.sin(th)));
  const r0R = Rc + (turn * width) / 2, r1R = Rc - (turn * width) / 2;
  const side0: V[] = [], side1: V[] = [];
  if (mouth) {
    side0.push(add(p, mul(u, -width / 2)));
    side1.push(add(p, mul(u, width / 2)));
  }
  const steps = Math.max(4, Math.round((segs * ang) / (Math.PI / 2)));
  for (let k = 0; k <= steps; k++) {
    const th = (k / steps) * ang;
    side0.push(add(C, mul(rad(th), r0R)));
    side1.push(add(C, mul(rad(th), r1R)));
  }
  // Fahrtrichtung am Bogenende: Tangente bei ang
  const d = add(mul(ut, Math.sin(ang)), mul(n, Math.cos(ang)));
  const q0 = side0[side0.length - 1]!, q1 = side1[side1.length - 1]!;
  const ramp = [q0, q1, add(q1, mul(d, tail)), add(q0, mul(d, tail))];
  return { ramp, bend: [...side0, ...side1.reverse()], turn, arc, at: mouth ? 'mouth' : 'portal' };
}

/**
 * Bogen am unteren Ende einer geraden Rampe (Nutzer 13.12.2026: „wenn die Rampe parallel am Gebäude vorbeiführt … um die Ecke führen,
 * damit die Rampe direkt in die Fahrbahn mündet“): Portal und Richtung der geraden Rampe bleiben, der Bogen dreht zur Seite `turn`
 */
export function rampMouthBent(straight: V[], turn: 1 | -1, spec: BendSpec = BEND_DEFAULT): BentRamp {
  const [r0, r1, r2, r3] = straight as [V, V, V, V];
  const p = mul(add(r0, r1), 0.5);
  const d0 = norm(sub(mul(add(r2, r3), 0.5), p));
  const u = { x: d0.y, y: -d0.x };
  return rampBentAt(p, u, dist(r0, r1), turn, { ...spec, at: 'mouth' });
}

/** Bogenwinkel (Grad), mit dem die Mündung einer Rampe in Richtung d0 nach dem Bogen zur Seite `turn` auf einer Gassenachse liegt */
export function bendAngleToFrame(d0: V, turn: 1 | -1, frameDeg: number): number {
  const phi = (Math.atan2(d0.y, d0.x) * 180) / Math.PI;
  let best = 90, bd = Infinity;
  for (let k = -8; k <= 8; k++) {
    // turn +1 dreht im Uhrzeigersinn (Mittelpunkt rechts)
    const a = turn * (phi - frameDeg - k * 90);
    if (a >= 45 && a <= 135 && Math.abs(a - 90) < bd) { bd = Math.abs(a - 90); best = a; }
  }
  return Math.round(best);
}

/**
 * Form eines gespeicherten Bogens (Ring aus rampBentAt): Einfahrtsmitte, Richtung, Breite, Drehrichtung, Winkel (Grad), Innenradius und
 * Lage (Bogen an der Einfahrt oder unten) – aus der Mittellinie: ein langes erstes Stück ist das gerade Stück vor dem Bogen
 */
export function bendShape(bend: V[]): { p: V; u: V; width: number; turn: 1 | -1; spec: BendSpec; centre: V; rc: number; arcStart: V; arcIndex: number; midIndex: number } | null {
  const n = bend.length / 2;
  if (n < 3 || bend.length % 2) return null;
  const mid = (k: number) => mul(add(bend[k]!, bend[bend.length - 1 - k]!), 0.5);
  const l0 = dist(mid(0), mid(1)), l1 = dist(mid(1), mid(2));
  const j = n >= 5 && l0 > 1.5 * l1 + 0.2 ? 1 : 0;
  const p = mid(0), A = mid(j), m = mid(j + Math.floor((n - 1 - j) / 2)), e = mid(n - 1);
  const width = dist(bend[0]!, bend[bend.length - 1]!);
  const u = norm(sub(bend[bend.length - 1]!, bend[0]!));
  // Umkreismittelpunkt
  const d = 2 * (A.x * (m.y - e.y) + m.x * (e.y - A.y) + e.x * (A.y - m.y));
  if (Math.abs(d) < 1e-9) return null;
  const sq = (q: V) => q.x * q.x + q.y * q.y;
  const C = { x: (sq(A) * (m.y - e.y) + sq(m) * (e.y - A.y) + sq(e) * (A.y - m.y)) / d, y: (sq(A) * (e.x - m.x) + sq(m) * (A.x - e.x) + sq(e) * (m.x - A.x)) / d };
  const rc = dist(C, A);
  const turn: 1 | -1 = dot(sub(C, A), u) >= 0 ? 1 : -1;
  const a0 = sub(A, C), a1 = sub(e, C);
  let ang = Math.acos(Math.max(-1, Math.min(1, dot(a0, a1) / (rc * dist(C, e) || 1))));
  // über 90° hinaus: die Bogenmitte liegt jenseits der Sehne
  const half = Math.acos(Math.max(-1, Math.min(1, dot(a0, sub(m, C)) / (rc * dist(C, m) || 1))));
  if (half > ang / 2 + 0.3) ang = 2 * half;
  const spec: BendSpec = { angle: Math.round((ang * 180) / Math.PI), radius: Math.round((rc - width / 2) * 100) / 100, ...(j ? { at: 'mouth' as const } : {}) };
  return { p, u, width, turn, spec, centre: C, rc, arcStart: A, arcIndex: j, midIndex: j + Math.floor((n - 1 - j) / 2) };
}

/** konvexe Stücke eines Bogens aus rampBent (je Bogenschritt ein Viereck) – für die Prüfung gegen Kerne */
export function bendPieces(bend: V[]): V[][] {
  const n = bend.length / 2;
  const out: V[][] = [];
  for (let k = 0; k + 1 < n; k++) out.push([bend[k]!, bend[k + 1]!, bend[bend.length - 2 - k]!, bend[bend.length - 1 - k]!]);
  return out;
}

/** warum eine gebogene Rampe hier nicht geht (null = zulässig): Bogen innen an den Wänden, frei von Kernen; gerades Stück wie rampProblem */
export function rampBentProblem(outline: V[], cores: V[][], r: BentRamp, width: number): 'outside' | 'core' | null {
  const P = ensureCCW(outline);
  if (!polygonInside(r.bend, P, 0.05) || !polygonInside(r.ramp, P, 0.05)) return 'outside';
  // Bogen: alle Punkte ab dem zweiten Schritt um die Wandstärke von der Kontur (die Einfahrt selbst durchstößt die Wand)
  const n = r.bend.length / 2;
  const far = r.bend.filter((_, k) => (k >= 1 && k < n) || (k >= n && k < r.bend.length - 1));
  if (far.some((q) => distToPolygonBoundary(q, P) < RAMP_WALL_INSET - 0.05)) return 'outside';
  if (Math.min(rampSideGap(P, r.ramp, -1), rampSideGap(P, r.ramp, 1)) < RAMP_WALL_INSET - 0.05) return 'outside';
  if (cores.some((c) => bendPieces(r.bend).some((q) => convexOverlap(q, grow(ensureCCW(c), 0.3))))) return 'core';
  const z = rampZones(r.ramp, width);
  if (cores.some((c) => convexOverlap(r.ramp, grow(ensureCCW(c), 0.3)) || z.maneuvering.some((q) => convexOverlap(q, c)))) return 'core';
  return null;
}

/**
 * gebogene Rampe am Zeiger `p` ziehen: an der Kante mit dem nächsten Bogen, Drehrichtung zur Zeigerseite (beide geprüft, die nähere
 * zulässige gilt); Einfahrt mit 0,1 m Abstand zu den Kantenenden
 */
export function rampBentFollow(outline: V[], cores: V[][], p: V, width: number, streetEdges: StreetEdge[] = [], spec: BendSpec = BEND_DEFAULT, buildings: V[][] = [], drives: V[][] = [], aisle = 6.5): (BentRamp & { problem: 'outside' | 'core' | 'street' | null; aisle?: 0 | 1 | 2 }) | null {
  const P = ensureCCW(outline);
  if (spec.at === 'mouth') {
    // Bogen unten: die gerade Längsrampe folgt dem Zeiger (Zeiger etwa in ihrer Mitte), der Bogen dreht dahinter von der Wand weg
    const fr = rampFollow(P, cores, p, width, streetEdges, buildings);
    if (!fr) return null;
    const frame = garageFrame(P);
    const d0 = norm(sub(mul(add(fr.ramp[2]!, fr.ramp[3]!), 0.5), mul(add(fr.ramp[0]!, fr.ramp[1]!), 0.5)));
    const ts = ([1, -1] as const).map((turn) => rampMouthBent(fr.ramp, turn, { ...spec, angle: spec.angle || bendAngleToFrame(d0, turn, frame) }));
    const street = (r: BentRamp) => !streetEdges.length || rampOnStreet([r.bend[0]!, r.bend[r.bend.length - 1]!, r.ramp[2]!, r.ramp[3]!], streetEdges);
    const prob = (r: BentRamp) => rampBentProblem(P, cores, r, width) ?? (street(r) ? null : 'street');
    // Drehrichtung: zulässig, dann Mündung in eine Gasse (längs vor quer)
    const ok = ts.filter((r) => !prob(r)).sort((x, y) => mouthAisle(y.ramp, drives, aisle) - mouthAisle(x.ramp, drives, aisle))[0];
    return ok ? { ...ok, problem: fr.problem === 'street' ? 'street' : null, aisle: mouthAisle(ok.ramp, drives, aisle) } : { ...ts[0]!, problem: prob(ts[0]!) };
  }
  const cs: { r: BentRamp; d: number }[] = [];
  const centre = (r: BentRamp) => { const all = [...r.bend, ...r.ramp]; return mul(all.reduce((s0, q) => add(s0, q), { x: 0, y: 0 }), 1 / all.length); };
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!, b = P[(i + 1) % P.length]!;
    const len = dist(a, b);
    if (len < width + 0.2) continue;
    const u = norm(sub(b, a));
    const lo = (width / 2 + 0.1) / len;
    for (const turn of [1, -1] as const) {
      // Zeiger etwa im Bogen: Einfahrt um den halben Bogen gegen die Drehrichtung versetzt
      const s0 = dot(sub(p, a), u) - turn * (Math.max(RAMP_BEND_INNER_R, spec.radius) + width / 2) * 0.5;
      const r = rampBent(P, i, Math.max(lo, Math.min(1 - lo, s0 / len)), width, turn, 12, spec);
      cs.push({ r, d: dist(centre(r), p) });
    }
  }
  if (!cs.length) return null;
  cs.sort((x, y) => x.d - y.d);
  const street = (r: BentRamp) => !streetEdges.length || rampOnStreet([r.bend[0]!, r.bend[r.bend.length - 1]!, r.ramp[2]!, r.ramp[3]!], streetEdges);
  const prob = (r: BentRamp) => rampBentProblem(P, cores, r, width) ?? (street(r) ? null : 'street');
  const near = cs[0]!;
  const okAll = cs.filter((c) => c.d <= near.d + 1.5 && !prob(c.r));
  const ok = okAll.sort((x, y) => mouthAisle(y.r.ramp, drives, aisle) - mouthAisle(x.r.ramp, drives, aisle) || x.d - y.d)[0];
  const c = ok ?? near;
  return { ...c.r, problem: ok ? null : prob(near.r), aisle: mouthAisle(c.r.ramp, drives, aisle) };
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

/**
 * Rampe von Hand legen (Nutzer 11.12.2026: „Mache die Rampe beweglich, sodass sie auch selber platziert werden kann im Editor“): die Lage
 * an der Garagenkante, deren Rampenmitte dem Zeiger `p` am nächsten liegt – quer zur Kante (Portal an der Wand, Rampe nach innen) oder
 * längs an der Wand (Portal am einen Ende). Nahe der Wand wird es so eine Längsrampe, weiter innen eine Querrampe. `problem`: warum die
 * Lage nicht geht (Kern, außerhalb, Straße) – dann bleibt die Rampe, wo sie war. `under`: Anteil unter Gebäuden (0…1), nur als Hinweis.
 */
export function rampFollow(
  outline: V[],
  cores: V[][],
  p: V,
  width: number,
  streetEdges: StreetEdge[] = [],
  buildings: V[][] = []
): { ramp: V[]; problem: 'outside' | 'core' | 'street' | null; parallel: boolean; under: number } | null {
  const P = ensureCCW(outline);
  const mainRad = (garageFrame(P) * Math.PI) / 180;
  const mainDir = { x: Math.cos(mainRad), y: Math.sin(mainRad) };
  type C = { ramp: V[]; parallel: boolean; d: number };
  const cs: C[] = [];
  const centre = (r: V[]) => mul(r.reduce((s, q) => add(s, q), { x: 0, y: 0 }), 1 / r.length);
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!, b = P[(i + 1) % P.length]!;
    const len = dist(a, b);
    if (len < width + 0.2) continue;
    const u = norm(sub(b, a)), inward = { x: -u.y, y: u.x };
    const s = Math.max(0, Math.min(len, dot(sub(p, a), u)));
    // quer: Portal an der Kante
    const lo = (width / 2 + 0.1) / len;
    // quer zur Wand, auch an einer schiefen Wand (Nutzer 13.12.2026: „Die Rampe sollte sich auch dem Winkel der Außenwand anpassen
    // können“); daneben die Lage im Rahmen der Gebäude, die gilt, wenn sie dem Zeiger näher liegt
    const t0 = Math.max(lo, Math.min(1 - lo, s / len));
    const qe = rampAt(P, i, t0, width);
    cs.push({ ramp: qe, parallel: false, d: dist(centre(qe), p) - 1e-3 });
    const q = rampAt(P, i, t0, width, mainDir);
    cs.push({ ramp: q, parallel: false, d: dist(centre(q), p) });
    // längs: Mitte bei s, beide Richtungen (das Portal liegt am Ende zur nächsten Straßenecke, sonst am Kantenanfang)
    if (len >= RAMP_LENGTH + 0.2) {
      const m = Math.max(RAMP_LENGTH / 2 + 0.02, Math.min(len - RAMP_LENGTH / 2 - 0.02, s));
      for (const dir of [1, -1] as const) {
        const p0 = add(add(a, mul(u, m - (dir * RAMP_LENGTH) / 2)), mul(inward, RAMP_WALL_INSET));
        const r1 = add(p0, mul(inward, width));
        const r = [p0, r1, add(r1, mul(u, dir * RAMP_LENGTH)), add(p0, mul(u, dir * RAMP_LENGTH))];
        cs.push({ ramp: r, parallel: true, d: dist(centre(r), p) + (dir > 0 ? 0 : 1e-3) });
      }
    }
  }
  if (!cs.length) return null;
  const onStreet = (c: C): boolean => {
    if (!streetEdges.length) return true;
    if (rampOnStreet(c.ramp, streetEdges)) return true;
    // Längsrampe an der Straßenwand: das Portal liegt an der Straße, die Rampe längs der Wand
    return c.parallel && streetEdges.some((e) => distSeg(c.ramp[0]!, e[0], e[1]) < 0.5 && distSeg(c.ramp[3]!, e[0], e[1]) < 0.5);
  };
  const problemOf = (c: C): 'outside' | 'core' | 'street' | null => rampProblem(P, cores, c.ramp, width, c.parallel ? 0.3 : 1, c.parallel) ?? (onStreet(c) ? null : 'street');
  cs.sort((x, y) => x.d - y.d);
  // die nächste Lage; liegt dicht dahinter (bis 1 m) eine zulässige, gilt diese (Längsrampe in beide Richtungen, Ecken)
  const near = cs[0]!;
  const ok = cs.find((c) => c.d <= near.d + 1 && !problemOf(c));
  const c = ok ?? near;
  let under = 0;
  if (buildings.length) {
    const ra = Math.abs(polygonArea(c.ramp)) || 1;
    for (const b of buildings) {
      if (b.length < 3) continue;
      try {
        under += polygonClipping.intersection([toRing(ensureCCW(c.ramp))] as never, [toRing(ensureCCW(b))] as never).reduce((s0, pg) => s0 + pg.reduce((a0, r, k) => a0 + (k ? -1 : 1) * Math.abs(polygonArea(fromRing(r))), 0), 0) / ra;
      } catch {
        /* ohne Anteil */
      }
    }
  }
  return { ramp: c.ramp, problem: ok ? null : problemOf(near), parallel: c.parallel, under: Math.min(1, under) };
}

/** why a ramp is not possible here (null = valid): inside the garage, 1 m clear of the cores, its zones clear of them */
export function rampProblem(outline: V[], cores: V[][], ramp: V[], width: number, clearance = 1, parallel = false): 'outside' | 'core' | null {
  const P = ensureCCW(outline);
  if (!polygonInside(ramp, P, 0.05)) return 'outside';
  // Seiten und Mündung innen an der Außenwand, nicht auf ihr (Nutzer 13.12.2026)
  if (Math.min(rampSideGap(P, ramp, -1), rampSideGap(P, ramp, 1)) < RAMP_WALL_INSET - 0.05) return 'outside';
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

function rampCandidates(P: V[], cores: V[][], streetEdges: StreetEdge[], width: number, maxPerEdge = 8, minW = RAMP_ONE_LANE): { ramp: V[]; street: boolean; half: number; t: number; corner: boolean; along: boolean; parallel?: boolean; fromCorner?: boolean; narrower?: V[][] }[] {
  const n = P.length;
  /** halbe Breite der Straße an der Garagenkante a–b (0 = keine Straße, z. B. Nachbargrundstück) */
  const streetHalf = (a: V, b: V): number => {
    let h = 0;
    for (const e of streetEdges) {
      const [s, t] = e;
      // bis 3 m: zwischen schrägem Straßenrand und rechtwinkligem Umriss bleibt ein Vorplatz (Neustadt 848a, 07.12.2026: Hofzufahrt
      // in der Lücke zwischen den Baukörpern, die Garagenwand 2 m hinter der Grenze)
      if ((distSeg(mul(add(a, b), 0.5), s, t) < 3 || dist(s, a) + dist(t, b) < 1 || dist(s, b) + dist(t, a) < 1) && Math.abs(dot(norm(sub(b, a)), norm(sub(t, s)))) > 0.98) {
        const hh = e.length === 3 ? e[2] : 5;
        h = h ? Math.min(h, hh) : hh;
      }
    }
    return h;
  };
  const out: { ramp: V[]; street: boolean; half: number; t: number; corner: boolean; along: boolean; parallel?: boolean; fromCorner?: boolean; narrower?: V[][] }[] = [];
  /** breiteste Längsrampe von `minW` bis zum Kern (höchstens RAMP_FILL_M über die Gasse hinaus), null wenn schon `minW` nicht passt */
  const widest = (mk: (wd: number) => V[] | null): { ramp: V[]; narrower: V[][] } | null => {
    const ok: V[][] = [];
    for (let wd = minW; wd <= Math.max(minW, width) + RAMP_FILL_M + 1e-9; wd += 0.1) {
      const r = mk(wd);
      if (!r) break;
      // eine Breite mit Konflikt (Kern, Splitter) überspringen – eine breitere kann genau in den Streifen passen
      if (rampProblem(P, cores, r, width, 0.3, true)) continue;
      ok.push(r);
    }
    // die schmaleren Breiten bleiben als Rückfall (bestRamp: die breiteste, die ganz neben oder ganz unter dem Gebäude liegt)
    return ok.length ? { ramp: ok.at(-1)!, narrower: ok.slice(0, -1).reverse() } : null;
  };
  const mainRad = (garageFrame(P) * Math.PI) / 180;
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
        const ramp = rampAt(P, i, t, wd, mainDir);
        if (rampProblem(P, cores, ramp, wd, 0.3)) continue;
        out.push({ ramp, street, half, t, corner: true, along });
        cornerFound = true;
      }
      if (cornerFound) break;
    }
    for (const t of ts) {
      const ramp = rampAt(P, i, t, width, mainDir);
      if (rampProblem(P, cores, ramp, width)) continue;
      out.push({ ramp, street, half, t, corner: false, along });
    }
    // Längsrampe an der Straßenwand (Nutzerskizze 30.11.2026): parallel zur Wand im Randstreifen, Portal an der Straße, Mündung
    // längs der Wand eine Gassenbreite vor der Ecke – die Spur dahinter führt in die Quergasse an der Nachbarwand (Ecke des Rings).
    // Breite (Nutzerskizze 08.12.2026): mindestens der Querschnitt nach der Verordnung (`minW`: Fahrbahnen, Gehweg, Borde), dann bis
    // an den Kern (Abstand 0,3 m) – die Rampe füllt den Streifen zwischen Wand und Kern, kein Splitter daneben
    if (street) {
      for (const dir of [1, -1] as const) {
        const w = widest((wd) => rampAlong(P, i, dir, wd, width));
        if (w) out.push({ ramp: w.ramp, narrower: w.narrower, street, half, t: dir > 0 ? 1 : 0, corner: false, along, parallel: true });
      }
    }
    // Längsrampe mit dem Portal in der Ecke (Nutzer 07.12.2026 (3): „von der Straße hinab in eine Fahrgasse“): sie liegt an der Wand i,
    // ihr oberes Ende an der Nachbarwand zur Straße – die Autos kommen geradeaus von der Straße, die Mündung liegt im Garageninneren
    for (const dir of [1, -1] as const) {
      const j = dir > 0 ? (i + 1) % n : (i + n - 1) % n;
      const hj = streetHalf(P[j]!, P[(j + 1) % n]!);
      if (!hj) continue;
      for (let k = 0; k <= 12; k++) {
        if (!rampFromCorner(P, i, dir, minW, 0.02 + k * 0.25)) break;
        const w = widest((wd) => rampFromCorner(P, i, dir, wd, 0.02 + k * 0.25));
        if (!w) continue;
        out.push({ ramp: w.ramp, narrower: w.narrower, street: true, half: hj, t: dir > 0 ? 1 : 0, corner: true, along, parallel: true, fromCorner: true });
        break;
      }
    }
  }
  return out;
}

/**
 * Längsrampe an der Kante i mit dem Portal (ramp[0]–ramp[1]) `off` m vor der Ecke in Richtung `dir` (+1 zum Kantenende) – dort liegt
 * die Straßenwand; die Mündung (ramp[2]–ramp[3]) RAMP_LENGTH weiter innen. null, wenn die Kante zu kurz ist.
 */
export function rampFromCorner(outline: V[], i: number, dir: 1 | -1, wd: number, off: number): V[] | null {
  const P = ensureCCW(outline);
  const a = P[i % P.length]!, b = P[(i + 1) % P.length]!;
  const len = dist(a, b);
  if (len < RAMP_LENGTH + off + 1) return null;
  const u = norm(sub(b, a));
  const inward = { x: -u.y, y: u.x };
  const d = mul(u, -dir);
  const s0 = dir > 0 ? len - off : off;
  const p0 = add(add(a, mul(u, s0)), mul(inward, RAMP_WALL_INSET));
  const r0 = p0, r1 = add(p0, mul(inward, wd));
  return [r0, r1, add(r1, mul(d, RAMP_LENGTH)), add(r0, mul(d, RAMP_LENGTH))];
}

/**
 * Abstand einer Längsrampe von der Garagenkontur (Außenkante): die Außenwand des UG (übliche Stärke bis 0,40 m) plus 2 cm. Die Rampe
 * schließt innen an die Wand an, statt sie zu überdecken (Nutzer 13.12.2026). Vorher 2 cm: die Rampenkante lag in der Wand.
 */
export const RAMP_WALL_INSET = 0.42;
/** einspurige Rampe ohne Angabe von Land und Fläche: Fahrbahn 2,75 m (GarVO) mit Borden, m */
export const RAMP_ONE_LANE = 3.5;
/** Streifen für die offene Rampe neben den Gebäuden: so viel Fläche (m²) über die Rampe hinaus, sonst bleibt die Garage im Block */
const BAND_EXTRA_M2 = 40;
/** eine Längsrampe wächst bis an den Kern, höchstens so weit (m) über die Gassenbreite hinaus – ein Rest daneben taugt nicht als Raum */
const RAMP_FILL_M = 2;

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
  const p0 = add(add(a, mul(u, s0)), mul(inward, RAMP_WALL_INSET));
  const r0 = p0, r1 = add(p0, mul(inward, wd));
  return [r0, r1, add(r1, mul(d, RAMP_LENGTH)), add(r0, mul(d, RAMP_LENGTH))];
}

/** the ramp position with the most spots per level (street edges first); null if there is none */
/**
 * Rampenlage mit den meisten Plätzen. Zufahrt nur aus dem Straßenraum (Nutzer 20.11.2026: nie über ein Nachbargrundstück):
 * sind Straßenkanten bekannt, liegt die Rampe nur an einer Kante zur Straße – bevorzugt an der schmalsten (Nebenstraße); gibt es
 * dort keine Lage, gibt es keine Rampe (null, 0 Plätze), und die Größenwahl vergrößert die Garage bis an die Straße.
 */
/** Bogen einer gespeicherten Rampe, solange er an das gerade Stück anschließt (sonst null: eine neu gelegte gerade Rampe lässt ihn stehen) */
export function storedBend(g: { ramp?: V[] | null; rampBend?: V[] | null } | null | undefined): V[] | null {
  const r = g?.ramp, b = g?.rampBend;
  if (!r || r.length !== 4 || !b || b.length < 6 || b.length % 2) return null;
  const n = b.length / 2;
  return dist(b[n - 1]!, r[0]!) < 0.02 && dist(b[n]!, r[1]!) < 0.02 ? b : null;
}
/** Hindernisse einer gespeicherten gebogenen Rampe für garageLayout (Bogenstücke) */
export const bendObstacles = (g: { ramp?: V[] | null; rampBend?: V[] | null } | null | undefined): V[][] => { const b = storedBend(g); return b ? bendPieces(b) : []; };

/**
 * Mündung einer Rampe in eine Fahrgasse (Nutzer 13.12.2026: „Bogen mündet jetzt in Stellplätzen. Genau das sollte die bogenförmige Rampe
 * vermeiden“): 2: die Verlängerung hinter der Mündung liegt in einer Gasse und läuft längs mit ihr; 1: sie trifft eine Gasse quer
 * (T-Anschluss); 0: keine Gasse vor der Mündung. `drives` = Fahrgassen einer Aufstellung (GarageLayout.drives).
 */
export function mouthAisle(ramp: V[], drives: V[][], aisle: number): 0 | 1 | 2 {
  if (ramp.length !== 4 || !drives.length) return 0;
  const m0 = mul(add(ramp[0]!, ramp[1]!), 0.5), m1 = mul(add(ramp[2]!, ramp[3]!), 0.5);
  const d = norm(sub(m1, m0));
  let best: 0 | 1 | 2 = 0;
  for (const q of drives) {
    if (q.length < 3) continue;
    // Gassenachse = längste Kante
    let ax = { x: 1, y: 0 }, L = 0;
    for (let i = 0; i < q.length; i++) { const e = sub(q[(i + 1) % q.length]!, q[i]!); const l = Math.hypot(e.x, e.y); if (l > L) { L = l; ax = mul(e, 1 / l); } }
    const par = Math.abs(dot(ax, d)) > 0.94;
    // Verlängerung hinter der Mündung (halbe Rampenbreite, eine halbe Gasse tief) überdeckt die Gasse
    const c0 = add(m1, mul(sub(ramp[3]!, m1), 0.5)), c1 = add(m1, mul(sub(ramp[2]!, m1), 0.5));
    const ext = [c0, c1, add(c1, mul(d, aisle / 2)), add(c0, mul(d, aisle / 2))];
    if (!convexOverlap(ext, q)) continue;
    best = Math.max(best, par ? 2 : 1) as 0 | 1 | 2;
    if (best === 2) break;
  }
  return best;
}

/** Anteil (0…1) einer Rampe mit Bogen unter Gebäuden – Stichproben über Bogen und gerades Stück */
export function rampUnderShare(r: { ramp: V[]; bend?: V[] | null }, buildings: V[][]): number {
  const bs = buildings.filter((b) => b.length >= 3);
  if (!bs.length) return 0;
  const pts: V[] = [];
  const strip = (a: V, b: V, c: V, e: V) => { for (const f of [0.25, 0.5, 0.75]) for (const g of [0.2, 0.5, 0.8]) pts.push(add(add(a, mul(sub(b, a), g)), mul(sub(add(e, mul(sub(c, e), g)), add(a, mul(sub(b, a), g))), f))); };
  if (r.bend) for (const q of bendPieces(r.bend)) strip(q[0]!, q[1]!, q[2]!, q[3]!);
  strip(r.ramp[0]!, r.ramp[3]!, r.ramp[2]!, r.ramp[1]!);
  return pts.filter((x) => bs.some((b) => polygonInside([x], b, 0))).length / pts.length;
}

/** Vorrang des Bogens unten vor dem Bogen an der Einfahrt (Nutzer 13.12.2026) */
export const BENT_GAIN = 1.05;

/**
 * gebogene Rampe für den Generator (Nutzer 13.12.2026: „Wann wird sie vom Generator ausgespuckt?“): Einfahrt an einer Straßenkante,
 * 90° mit Innenradius 5 m, beide Drehrichtungen, sechs Lagen je Kante. `fast`: Schätzung aus der groben Aufstellung (Plätze unter Bogen und
 * Rampe fallen weg); sonst bekommen die zwei besten das volle Layout mit dem Bogen als Hindernis.
 */
function bestBentRamp(P: V[], cores: V[][], streetEdges: StreetEdge[], props: GarageProps, fast: boolean, buildings: V[][]): { ramp: V[]; bend: V[]; spots: number; at?: 'portal' | 'mouth' } | null {
  const { a } = gp(props);
  const width = rampSectionOf(props.land, Math.abs(polygonArea(P))).width;
  const cs: BentRamp[] = [];
  for (let i = 0; i < P.length; i++) {
    const A = P[i]!, B = P[(i + 1) % P.length]!;
    const len = dist(A, B);
    if (len < width + 2 * (RAMP_BEND_INNER_R + width)) continue;
    for (let k = 1; k <= 6; k++)
      for (const turn of [1, -1] as const) {
        const r = rampBent(P, i, k / 7, width, turn);
        if (rampBentProblem(P, cores, r, a)) continue;
        if (streetEdges.length && !rampOnStreet([r.bend[0]!, r.bend[r.bend.length - 1]!, r.ramp[2]!, r.ramp[3]!], streetEdges)) continue;
        // Einfahrt nicht im Haus über der Garage (wie portalBlocked der geraden Rampe): davor liegt die Zufahrt im Freien
        const e0 = mul(add(r.bend[0]!, r.bend[r.bend.length - 1]!), 0.5);
        const out = add(e0, mul(norm(sub(e0, mul(add(r.bend[1]!, r.bend[r.bend.length - 2]!), 0.5))), 2));
        if (buildings.some((b) => b.length >= 3 && polygonInside([out], b, 0))) continue;
        cs.push(r);
      }
  }
  // Bogen unten (Vorgabe, Nutzer 13.12.2026): jede Längsrampe an der Wand, deren Bogen von der Wand weg in Gassenrichtung dreht – der
  // Winkel so, dass die Mündung auf einer Achse der Aufstellung liegt (rechtwinklig 90°, an schiefen Wänden entsprechend)
  const frame = garageFrame(P);
  const portalFree = (r: BentRamp) => {
    const e0 = mul(add(r.bend[0]!, r.bend[r.bend.length - 1]!), 0.5);
    const out = add(e0, mul(norm(sub(e0, mul(add(r.bend[1]!, r.bend[r.bend.length - 2]!), 0.5))), 2));
    return !buildings.some((b) => b.length >= 3 && polygonInside([out], b, 0));
  };
  for (const c of rampCandidates(P, cores, streetEdges, a, 8, width)) {
    if (!c.parallel || (streetEdges.length && !c.street)) continue;
    const d0 = norm(sub(mul(add(c.ramp[2]!, c.ramp[3]!), 0.5), mul(add(c.ramp[0]!, c.ramp[1]!), 0.5)));
    for (const turn of [1, -1] as const) {
      const r = rampMouthBent(c.ramp, turn, { angle: bendAngleToFrame(d0, turn, frame), radius: RAMP_BEND_INNER_R });
      if (rampBentProblem(P, cores, r, a) || !portalFree(r)) continue;
      cs.push(r);
    }
  }
  if (!cs.length) return null;
  const base = coarseLayout(P, cores, props);
  // Wertung: Bogen unten +5 %; Mündung längs in eine Gasse der Aufstellung +5 %, quer (T) ±0, keine Gasse −30 %; neben dem Gebäude vor
  // darunter (Nutzer 13.12.2026: „wenn möglich immer neben dem Gebäude“) −15 %
  const weight = (r: BentRamp, drives: V[][]) => (r.at === 'mouth' ? BENT_GAIN : 1) * [0.7, 1, 1.05][mouthAisle(r.ramp, drives, a)]! * (rampUnderShare(r, buildings) > 0.02 ? 0.85 : 1);
  const est = cs.map((r) => {
    const z = rampZones(r.ramp, a);
    const zs = [...bendPieces(r.bend), z.body, z.occupied, ...z.maneuvering];
    const n = base.spots.length - base.spots.filter((q) => zs.some((x) => convexOverlap(q, x))).length;
    return { r, n, w: n * weight(r, base.drives) };
  }).sort((x, y) => y.w - x.w);
  if (fast) return { ramp: est[0]!.r.ramp, bend: est[0]!.r.bend, spots: Math.max(0, est[0]!.n), at: est[0]!.r.at };
  let best: { ramp: V[]; bend: V[]; spots: number; w: number; at?: 'portal' | 'mouth' } | null = null;
  // die zwei besten und immer der beste Bogen unten
  const top = [...est.slice(0, 2), ...[...est].sort((x, y) => y.n - x.n).slice(0, 2), ...est.filter((x) => x.r.at === 'mouth').slice(0, 1)].filter((x, i, all) => all.indexOf(x) === i);
  for (const { r } of top) {
    const l = garageLayout(P, cores, r.ramp, props, bendPieces(r.bend));
    // die Mündung muss in eine Gasse der endgültigen Aufstellung führen, kein Stellplatz davor
    if (l.rampLinked === false || !mouthAisle(r.ramp, l.drives ?? [], a)) continue;
    if (l.spots.some((q) => bendPieces(r.bend).some((x) => convexOverlap(q, x)))) continue;
    const w = l.spots.length * weight(r, l.drives ?? []);
    if (!best || w > best.w) best = { ramp: r.ramp, bend: r.bend, spots: l.spots.length, w, at: r.at };
  }
  return best && { ramp: best.ramp, bend: best.bend, spots: best.spots, at: best.at };
}

/**
 * Rampenlage mit den meisten Plätzen, gerade oder gebogen: gebogen, wenn keine gerade Lage sauber passt (keine, nur halb unter dem
 * Gebäude, ohne Wendefläche oder ohne Anschluss an eine Fahrgasse) oder die gebogene über 5 % mehr Plätze bringt
 */
export function bestRamp(outline: V[], cores: V[][], streetEdges: StreetEdge[], props: GarageProps, maxPerEdge = 8, fast = false, buildings: V[][] = []): { ramp: V[] | null; spots: number; cls?: number; bend?: V[] } {
  const s0 = bestStraightRamp(outline, cores, streetEdges, props, maxPerEdge, fast, buildings);
  const clean = !!s0.ramp && (s0.cls ?? 0) < 4;
  // Rechenzeit: in der Größenwahl (fast) nur ohne saubere gerade Lage
  if (fast && clean) return s0;
  const b = bestBentRamp(ensureCCW(outline), cores, streetEdges, { ...props, aisleWider: null, sizeVariants: null }, fast, buildings);
  if (!b) return s0;
  // eine saubere gerade Rampe geht vor (Nutzer 13.12.2026: „eine gerade Rampe … sollte bevorzugt werden, gebogene Rampen eher für
  // andere Situationen“): gebogen nur, wenn keine gerade Lage sauber passt, oder mit über 10 % mehr Plätzen; unter dem Gebäude mit über 20 %
  const under = rampUnderShare(b, buildings) > 0.02;
  const need = !clean ? s0.spots * 0.9 : s0.spots * (under ? 1.2 : 1.1) + 1e-9;
  if (!s0.ramp || b.spots >= need) return { ramp: b.ramp, bend: b.bend, spots: b.spots, cls: 0 };
  return s0;
}

function bestStraightRamp(outline: V[], cores: V[][], streetEdges: StreetEdge[], props: GarageProps, maxPerEdge = 8, fast = false, buildings: V[][] = []): { ramp: V[] | null; spots: number; cls?: number } {
  // Rampensuche mit der schmaleren Gasse allein (Rechenzeit); die breitere rechnet erst das Layout der gewählten Rampe mit
  props = { ...props, aisleWider: null, sizeVariants: null };
  const P = ensureCCW(outline);
  const { a } = gp(props);
  // Querschnitt der Rampe nach Land und Garagenklasse (eine Ebene zählt; Großgarage: zwei Fahrbahnen und Gehweg)
  const cands = rampCandidates(P, cores, streetEdges, a, maxPerEdge, rampSectionOf(props.land, Math.abs(polygonArea(P))).width);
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
      // Plätze hinter einer zu langen Sackgasse (EAR, DEAD_END_MAX_M) wiegen schwer: lieber eine Lage mit kurzen Wegen
      // (nur für Lagen, die sonst gewönnen – die Prüfung der Sackgassen ist teuer)
      let sc = layoutScore(l);
      if (l.deadEnds && sc >= bestScore - 1e-9) sc -= garageDeadEnds(P, cores, c.ramp, props, l).far * 5;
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
  // halb unter der Außenwand. Rangfolge: quer daneben, quer im Gebäude, längs daneben, längs im Gebäude (eine spätere Klasse gewinnt nur
  // mit über 10 % mehr Stellplätzen, Nutzer 07.12.2026); in jeder Klasse zählt eine Lage nur, wenn ihre Mündung an eine Fahrgasse anschließt.
  const inB = (p: V) => buildings.some((b) => b.length >= 3 && polygonInside([p], b, 0));
  /**
   * Schnitt längs der Rampe (Nutzer 03.12.2026: „Geometrie direkt 3D planen“): Portal im Gebäude = Rampe mit Tor (Klasse im Gebäude);
   * Portal außerhalb = offene Rampe – sie darf erst unter ein Gebäude, wenn sie dort die Durchfahrtshöhe unter der Decke des
   * Erdgeschosses erreicht hat (RAMP_HEADROOM_DROP). null = unzulässig (läuft vorher unter die Außenwand).
   */
  let bUnion: MultiPoly | null = null;
  const unionOf = (qs: V[][]): MultiPoly => {
    const rs = qs.filter((b) => b.length >= 3).map((b) => [toRing(ensureCCW(b))]);
    if (!rs.length) return [];
    try {
      return polygonClipping.union(rs[0] as never, ...(rs.slice(1) as never[])) as MultiPoly;
    } catch {
      return rs as MultiPoly;
    }
  };
  let lastShare = 0;
  const sectionOf = (r: V[]): 'out' | 'in' | 'part' | null => {
    lastShare = 0;
    if (!buildings.length || r.length !== 4) return 'out';
    // Anteil der Rampe unter Gebäuden (Raster 0,5 m längs, fünf Punkte quer) – wie die Prüfung des Plans (Nutzer 07.12.2026: ganz im
    // Gebäude mit Tor oder ganz daneben, nie halb unter der Außenwand – auch nicht am Ende)
    const ra = Math.abs(polygonArea(r)) || 1;
    const under = (bUnion ??= unionOf(buildings)).reduce((s1, bp) => s1 + safeClip('intersection', [toRing(r)], [bp]).reduce((s0, pg) => s0 + pg.reduce((a0, q, i) => a0 + (i ? -1 : 1) * Math.abs(polygonArea(fromRing(q))), 0), 0), 0);
    const f = under / ra;
    lastShare = f;
    if (f >= 0.9) return 'in';
    // streift die Rampe die Außenwand nur (bis 2 %), liegt sie daneben (Nutzer 10.12.2026: 9 % unter der Hausecke war schon „halb unter
    // dem Gebäude“)
    if (f <= 0.02) return 'out';
    // zum Teil unter dem Gebäude – am Portal oder am tiefen Ende: nur als letzte Wahl (Klasse 4), ohne andere Lage bliebe die Garage ohne Rampe
    return 'part';
  };
  // Portal an der Straße (Nutzer 07.12.2026 (3): „die Rampe muss von der Straße hinab in eine Fahrgasse führen“): vor dem Portal (oberes
  // Ende, ramp[0]–ramp[1]) liegt die Zufahrt – außerhalb der Garage oder im Freien, nie im Haus über dem UG; sonst endet die Rampe im
  // Erdgeschoss mitten im Gebäude
  const portalBlocked = (r: V[]): boolean => {
    if (r.length !== 4) return false;
    const e0 = mul(add(r[0]!, r[1]!), 0.5), e1 = mul(add(r[2]!, r[3]!), 0.5);
    const u = norm(sub(e1, e0));
    const w = norm(sub(r[1]!, r[0]!)), half = dist(r[0]!, r[1]!) / 2 - 0.2;
    return [-half, 0, half].some((t) => {
      const p = add(add(e0, mul(u, -2)), mul(w, t));
      return polygonInside([p], P, 0) && (!buildings.length || inB(p));
    });
  };
  const coreHouses = buildings.filter((b) => b.length >= 3 && cores.some((K) => K.length && polygonInside([{ x: K.reduce((t, v) => t + v.x, 0) / K.length, y: K.reduce((t, v) => t + v.y, 0) / K.length }], b, 0)));
  const mouthInBand = (r: V[]): boolean => {
    if (!coreHouses.length || r.length !== 4) return false;
    const e0 = mul(add(r[0]!, r[1]!), 0.5), e1 = mul(add(r[2]!, r[3]!), 0.5);
    const u = norm(sub(e1, e0)), w = norm(sub(r[1]!, r[0]!)), half = Math.max(dist(r[0]!, r[1]!), a) / 2 - 0.3;
    return [0.5, 3, 5.5].some((k) => [-half, 0, half].some((t) => { const q = add(add(e1, mul(u, k)), mul(w, t)); return polygonInside([q], P, 0) && coreHouses.some((b) => polygonInside([q], b, 0)); }));
  };
  // Wenderadius vor der Rampe (Nutzer 09.12.2026: „auch Wenderadien vor der Rampe bedenken“): aus der Mündung muss ein Pkw nach links
  // oder rechts abbiegen können – Schleppkurve des Bemessungsfahrzeugs (rampTurnBodies) frei von Kernen, Außenwand und Band (Häuser mit
  // Kern), Beginn an der Mündung oder bis zwei Gassen weiter; auf der Rampe selbst ist frei
  const turnOk = (r: V[]): boolean => rampTurnFree(r, a, (q) => polygonInside([q], r, 0) || (polygonInside([q], P, 0) && !cores.some((K) => K.length >= 3 && polygonInside([q], K, 0)) && !coreHouses.some((b) => polygonInside([q], b, 0))));
  const turnHard = (r: V[]): boolean => rampTurnFree(r, a, (q) => polygonInside([q], r, 0) || (polygonInside([q], P, 0) && !cores.some((K) => K.length >= 3 && polygonInside([q], K, 0))));
  const classOf = (c: Cand): number => {
    if (portalBlocked(c.ramp)) return -1;
    const sec = sectionOf(c.ramp);
    if (!sec) return -1;
    // Längsrampe aus der Ecke: ganz im Gebäude oder ganz daneben, nie zum Teil darunter
    if (c.fromCorner && lastShare > 0.02 && lastShare < 0.9) return -1;
    if (sec === 'part') return 4;
    // Nebenraumband (Nutzer 09.12.2026: Nebenräume unter den Häusern mit Kern, „beachte die Rampenlage“): mündet die Rampe unter ein
    // Haus mit Treppenkern, zerschneidet ihre Abfahrt das Band; ebenso ohne Wendefläche – nur, wenn keine saubere Lage geht (Klassen 5–8)
    // Klassen 9–12 (Nutzer 10.12.2026, Garage 6afc34: Mündung 1,5 m vor der Wand): auch durch das Band käme kein Pkw um die Kurve – nur
    // Kerne und Außenwand zählen; solche Lagen erst nach denen, deren Kurve nur das Band schneidet
    if (!turnHard(c.ramp)) return (c.parallel ? 2 : 0) + (sec === 'in' ? 1 : 0) + 9;
    return (c.parallel ? 2 : 0) + (sec === 'in' ? 1 : 0) + (mouthInBand(c.ramp) || !turnOk(c.ramp) ? 5 : 0);
  };
  // Längsrampe: die breiteste Lage, deren Klasse zulässig ist – füllt die breite Rampe den Streifen nur, indem sie halb unter die
  // Außenwand gerät, wird sie schrittweise schmaler (bis zum Querschnitt nach der Verordnung)
  if (buildings.length)
    for (const c of cands) {
      if (!c.narrower?.length || classOf(c) >= 0) continue;
      const r = c.narrower.find((q) => classOf({ ...c, ramp: q }) >= 0);
      if (r) c.ramp = r;
    }
  // halb unter dem Gebäude (Klasse 4, Nutzer 11.12.2026: „die Rampe liegt halb unter dem Gebäude, was nicht funktioniert“): quer zur
  // Fahrtrichtung verschieben, bis sie ganz daneben oder ganz im Gebäude (mit Tor) liegt – in der Garage, Portal weiter frei
  if (buildings.length)
    for (const c of cands) {
      const k0 = classOf(c);
      if (k0 !== 4 && !(k0 < 0 && c.fromCorner)) continue;
      const r = c.ramp;
      if (r.length !== 4) continue;
      const w = norm(sub(r[1]!, r[0]!));
      let moved: V[] | null = null;
      for (let s = 0.5; s <= 12 && !moved; s += 0.5)
        for (const sg of [1, -1]) {
          const q = r.map((p) => add(p, mul(w, s * sg)));
          if (!polygonInside(q, P, 0.05)) continue;
          // verschoben nie in einen Kern (Nutzer 11.12.2026: „die Rampe … durchquert ein Treppenhaus“)
          if (rampProblem(P, cores, q, a, c.parallel ? 0.3 : 1, !!c.parallel)) continue;
          const k = classOf({ ...c, ramp: q });
          if (k >= 0 && k !== 4) { moved = q; break; }
        }
      if (moved) c.ramp = moved;
    }
  const classed = buildings.length || cands.some((c) => c.parallel) ? cands.map((c) => ({ c, k: classOf(c) })) : null;
  const byClass = (group: Cand[]): { ramp: V[] | null; spots: number; cls?: number } => {
    if (!classed) return pick(group);
    let fallback: { ramp: V[] | null; spots: number; cls: number } | null = null;
    let best: { ramp: V[] | null; spots: number; cls: number } | null = null;
    // saubere Klassen, dann die mit Mündung im Band, dann ohne mögliche Kurve, zuletzt teilweise unter dem Gebäude (Klasse 4) – die
    // späteren nur ohne frühere
    for (const k of [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 4]) {
      if ((k >= 4) && best) break;
      const g = group.filter((c) => classed.find((x) => x.c === c)!.k === k);
      if (!g.length) continue;
      const r = pick(g);
      if (r.ramp && r.linked !== false && r.spots > 0) {
        // Nutzer 07.12.2026: eine spätere Klasse (z. B. Längsrampe ganz im Gebäude mit Tor) schlägt die frühere nur, wenn sie
        // deutlich mehr Stellplätze bringt (über 10 %)
        if (!best || r.spots > best.spots * 1.1) best = { ramp: r.ramp, spots: r.spots, cls: k };
        continue;
      }
      if (r.ramp && (!fallback || r.spots > fallback.spots)) fallback = { ramp: r.ramp, spots: r.spots, cls: k };
    }
    return best ?? fallback ?? { ramp: null, spots: 0 };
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
  // eine saubere Lage an der breiteren Straße geht vor einer halb unter dem Gebäude an der Nebenstraße (Nutzer 11.12.2026)
  if (rMinor.cls === 4 && rAll.ramp && rAll.cls !== undefined && rAll.cls !== 4) return rAll;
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
  const { ramp, spots: perLevel, bend } = bestRamp(P, cores, streetEdges, props);
  if (perLevel <= 0) return null;
  const wanted = Math.ceil(required / perLevel);
  const limit = Math.max(1, Math.floor(maxLevels));
  const levels = Math.max(1, Math.min(limit, wanted));
  return { polygon: P, ramp, ...(bend ? { bend } : {}), cores, spotsPerLevel: perLevel, levels, spots: perLevel * levels, limited: wanted > limit };
}

/**
 * Rechtwinkliger Garagenumriss im Gebäuderahmen (Nutzer 05.12.2026): Raster aus den Fluchten der Gebäudekanten und den Seiten
 * des Rechtecks [x0,x1]×[y0,y1]; eine Zelle gehört dazu, wenn sie ganz im Grundstück liegt oder unter einem Gebäude. So laufen
 * die Garagenwände in den Außenwandfluchten weiter, der Hof liegt mit darunter, und am schrägen Grundstücksrand springt die Wand
 * rechtwinklig zurück statt schräg zu laufen. `loose`: ohne die Zellbedingung (die Seite rückt bis an die Straße).
 */
/** konvexe Hülle (monotone chain, CCW) */
function hullOf(pts: V[]): V[] {
  const P = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const half = (src: V[]) => {
    const h: V[] = [];
    for (const p of src) {
      while (h.length >= 2 && cross(sub(h[h.length - 1]!, h[h.length - 2]!), sub(p, h[h.length - 2]!)) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(P), ...half([...P].reverse())];
}

/** konvexes Vieleck `p` auf die Halbebene dot(q − a, n) ≤ g beschneiden (Sutherland–Hodgman) */
function clipHalf(p: V[], a: V, n: V, g: number): V[] {
  const f = (q: V) => dot(sub(q, a), n) - g;
  const out: V[] = [];
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length]!;
    const fq = f(q), fr = f(r);
    if (fq <= 0) out.push(q);
    if ((fq < 0 && fr > 0) || (fq > 0 && fr < 0)) out.push(add(q, mul(sub(r, q), fq / (fq - fr))));
  });
  return out;
}

function orthoCells(partsLoc: V[][], zl: V[], x0: number, x1: number, y0: number, y1: number, loose = false): V[][] {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const axis = (vals: number[], lo: number, hi: number) => {
    const out = [...new Set([lo, hi, ...vals.filter((v) => v > lo + 0.3 && v < hi - 0.3)].map(r2))].sort((a, b) => a - b);
    return out.filter((v, i) => i === 0 || v - out[i - 1]! > 0.3);
  };
  const xs = axis(partsLoc.flat().map((p) => p.x), x0, x1);
  const ys = axis(partsLoc.flat().map((p) => p.y), y0, y1);
  const R = (ax: number, ay: number, bx: number, by: number): V[] => [{ x: ax, y: ay }, { x: bx, y: ay }, { x: bx, y: by }, { x: ax, y: by }];
  if (loose) return [R(x0, y0, x1, y1)];
  const all = partsLoc.flat();
  const bx0 = Math.min(...all.map((p) => p.x)), bx1 = Math.max(...all.map((p) => p.x));
  const by0 = Math.min(...all.map((p) => p.y)), by1 = Math.max(...all.map((p) => p.y));
  const hull = hullOf(all);
  const cells: V[][] = [];
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      const c = R(xs[i]!, ys[j]!, xs[i + 1]!, ys[j + 1]!);
      const m = { x: (xs[i]! + xs[i + 1]!) / 2, y: (ys[j]! + ys[j + 1]!) / 2 };
      if (partsLoc.some((q) => pointInPolygon(m, q))) cells.push(c);
      // Nutzer 07.12.2026: die Garagenwände folgen den Außenwänden der Baukörper – neben den Gebäuden nur der Hof zwischen ihnen
      // (Hülle der Baukörper); über den Gebäuderahmen hinaus nur, wenn die Garage dafür wächst (x0…y1 größer als der Rahmen)
      else if (polygonInside(c, zl, 0.3) && (pointInPolygon(m, hull) || m.x < bx0 || m.x > bx1 || m.y < by0 || m.y > by1)) cells.push(c);
    }
  return cells.length ? cells : [R(x0, y0, x1, y1)];
}

/** größtes Stück von `a` ∩ `b` (einfache Vielecke) als Vieleck; null ohne Schnitt */
function clipTo(a: V[], b: V[]): V[] | null {
  const ring = (r: V[]) => [[...r, r[0]!].map((q) => [Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000] as [number, number])];
  try {
    const m = polygonClipping.intersection(ring(a), ring(b));
    let best: V[] | null = null;
    for (const pg of m) {
      const r = pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
      if (r.length >= 3 && (!best || Math.abs(polygonArea(r)) > Math.abs(polygonArea(best)))) best = r;
    }
    return best ? ensureCCW(best) : null;
  } catch {
    return null;
  }
}

/** Netz-Planung kürzt erst, wenn der Block mindestens so viele Plätze mehr gibt als verlangt */
const NET_TRIM_MIN = 3;
/** Anteile des Blocks, auf die probeweise gekürzt wird (klein → groß; es gilt der kleinste, der den Bedarf deckt) */
const NET_TRIM_STEPS = [0.45, 0.6, 0.75, 0.9];

/**
 * Tiefgarage aus dem Gassennetz (Konzept 114, Nutzer 10.12. und 12.12.2026): erst Platzraster, Gassen und Kerne (garageNet), dann die
 * Rampe an einer Straße, zuletzt der Umriss als Hülle. Geplant wird zuerst im Block der Häuser (ihre Hülle samt Hof – die Außenwände
 * der Garage folgen denen der Obergeschosse, Nutzer 07.12.2026) und nur, wenn der Bedarf dort nicht unterkommt, im ganzen Grundstück.
 * Der Umriss ist die konvexe Hülle aus Netz, Rampe und Häusern im Grundstück; darin legt garageLayout das Netz („netz“) wie später
 * die App. Gibt der Block deutlich mehr Plätze als verlangt, wird er nach Bedarf gekürzt (cutBack) – nur die Hausteile im Zuschnitt
 * liegen dann auf der Garage. null ohne Rampe an einer Straße oder ohne Plätze – dann gilt die bisherige Planung (planGarageSized).
 */
export function planGarageNet(zone: V[], buildingParts: V[][], cores: V[][], streetEdges: StreetEdge[], required: number, maxLevels: number, props: GarageProps): GaragePlan | null {
  if (required <= 0 || !streetEdges.length || !buildingParts.length) return null;
  const Z = ensureCCW(zone);
  const g = gp(props);
  const netProps = { spotWidth: g.w, spotDepth: g.d, aisleWidth: g.a, ...(props.edgeWidths?.end ? { endWidth: props.edgeWidths.end } : {}) };
  const streets = streetEdges.map((e) => [e[0], e[1]] as [V, V]);
  const block = clipTo(hullOf(buildingParts.flat()), Z);
  /** `clip`: Ausschnitt, auf den die Garage gekürzt ist – nur die Hausteile darin liegen auf der Garage */
  const tryIn = (area: V[], clip?: V[]): GaragePlan | null => {
    // Raster an den Häusern ausgerichtet (Prüfstand Neustadt 12.12.2026: am Grundstück ausgerichtet standen die Plätze schräg zu den
    // Treppenhäusern, in verstreuten Gruppen); ohne Häuser am Grundstück
    const n = garageNet(area, cores, buildingParts.length ? buildingParts : [Z], netProps, { streets, buildings: buildingParts });
    if (!n?.ramp || !n.spots.length) return null;
    const houses = clip ? buildingParts.map((q) => clipTo(q, clip)).filter((q): q is V[] => !!q) : buildingParts;
    const polygon = clipTo(hullOf([...n.spots, ...n.aisles, ...n.cross, n.ramp, ...houses].flat()), Z);
    if (!polygon) return null;
    const inside = cores.filter((k) => polygonInside(k, polygon) || k.some((q) => pointInPolygon(q, polygon)));
    const layout = garageLayout(polygon, inside, n.ramp, { ...props, arrangement: NET_ARRANGEMENT, spotAngle: null });
    const per = layout.spots.length;
    if (!per || layout.rampLinked === false) return null;
    const levels = Math.min(Math.max(1, maxLevels), Math.max(1, Math.ceil(required / per)));
    return { polygon, ramp: n.ramp, cores: inside, spotsPerLevel: per, levels, spots: per * levels, limited: per * levels < required, hint: NET_ARRANGEMENT };
  };
  /**
   * Nach Bedarf kürzen (Nutzer 12.12.2026): der Block wird längs oder quer zu seiner längsten Kante von einem Ende her beschnitten;
   * es gilt der kleinste Zuschnitt, der den Bedarf auf einer Ebene noch deckt.
   */
  const cutBack = (full: GaragePlan, area: V[]): GaragePlan => {
    if (full.levels > 1 || full.spotsPerLevel < required + NET_TRIM_MIN) return full;
    let e = 0;
    for (let i = 1; i < area.length; i++) if (dist(area[i]!, area[(i + 1) % area.length]!) > dist(area[e]!, area[(e + 1) % area.length]!)) e = i;
    const u = norm(sub(area[(e + 1) % area.length]!, area[e]!)), v = { x: -u.y, y: u.x };
    const ext = (ax: V) => { const t = area.map((q) => dot(q, ax)); return [Math.min(...t), Math.max(...t)] as const; };
    const [u0, u1] = ext(u), [v0, v1] = ext(v);
    const box = (a0: number, a1: number, b0: number, b1: number): V[] => [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => ({ x: u.x * a! + v.x * b!, y: u.y * a! + v.y * b! }));
    let best = full;
    for (const f of NET_TRIM_STEPS) {
      const du = (u1 - u0) * f, dv = (v1 - v0) * f;
      for (const clip of [box(u0 - 1, u0 + du, v0 - 1, v1 + 1), box(u1 - du, u1 + 1, v0 - 1, v1 + 1), box(u0 - 1, u1 + 1, v0 - 1, v0 + dv), box(u0 - 1, u1 + 1, v1 - dv, v1 + 1)]) {
        const part = clipTo(area, clip);
        if (!part || Math.abs(polygonArea(part)) < 200) continue;
        const c = tryIn(part, clip);
        if (c && c.levels === 1 && !c.limited && Math.abs(polygonArea(c.polygon)) < Math.abs(polygonArea(best.polygon)) - 1) best = c;
      }
    }
    return best;
  };
  const a = block && Math.abs(polygonArea(block)) > 200 ? tryIn(block) : null;
  if (a && a.levels === 1 && !a.limited) return cutBack(a, block!);
  const b = tryIn(Z);
  if (!a) return b;
  if (!b) return a;
  // weniger Ebenen gewinnen, sonst die kleinere Garage
  return b.levels < a.levels || (b.limited ? 0 : 1) > (a.limited ? 0 : 1) ? b : a;
}

/**
 * Garage sized to the demand: it starts from the rectangle around the buildings (in the zone's main direction,
 * courtyard included). Too many spots → the rectangle is cut back along its long side (the street end stays); too few →
 * it grows on all sides beyond the buildings, never beyond the zone (plot). The fewest levels that can meet the demand
 * are used, and for them the smallest garage that still meets it (bisection on the size).
 */
/**
 * Mindestabstand Hauskante–Grenze, ab dem die Garage zu dieser Seite wächst: eine Platzreihe mit eigener Gasse (Platztiefe + gesetzliche
 * Gasse) – unter der Hauskante liegt das Nebenraumband, ein schmalerer Streifen wäre von dort nicht anfahrbar (fx-eg-ug, 10.12.2026)
 */
const sideMinRoom = (props: GarageProps) => gp(props).d + gp(props).legal90;
/** Mindestabstand, wenn die Garage sonst eine Ebene mehr bräuchte (ein 2. UG ist unverhältnismäßig teuer, Nutzer 10.12.2026) */
const SIDE_MIN_ROOM_LOOSE = 7.5;

export function planGarageSized(
  zone: V[],
  buildingParts: V[][],
  cores: V[][],
  streetEdges: StreetEdge[],
  required: number,
  maxLevels: number,
  props: GarageProps,
  growAll = false,
): GaragePlan | null {
  if (required <= 0) return null;
  const Z = ensureCCW(zone);
  const pts = buildingParts.flat();
  if (!pts.length) return planGarage(Z, cores, streetEdges, required, maxLevels, props);
  // Rahmen der Gebäude (Nutzer 05.12.2026: die Garage folgt den Außenwänden der Obergeschosse): Richtung der längsten
  // Gebäudekante, nicht des Grundstücks – ein schräges Grundstück gibt sonst schräge Garagenwände
  const ang = mainAngle([...buildingParts].sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0]!);
  const partsLoc = buildingParts.map((q) => q.map((p) => rotate(p, -ang)));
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
  const growable = growAll ? SIDES : SIDES.filter((sd) => !street[sd]);
  const { a: aisleW } = gp(props);
  /** Seiten, die bis an die Grenze wachsen dürfen (angeschnitten); die übrigen nur so weit, wie die Garage ein Rechteck bleibt */
  let clipSides: ReadonlySet<Side> | 'all' = new Set<Side>();
  // Block der Baukörper im Rahmen: Hülle der Gebäudeecken (CCW), Kanten mit Außennormale und Seite des Rahmens
  const hullL = ensureCCW(hullOf(loc));
  const hullEdges = hullL.map((a, i) => {
    const b = hullL[(i + 1) % hullL.length]!;
    const d = norm(sub(b, a));
    const n = { x: d.y, y: -d.x };
    const side: Side = Math.abs(n.x) >= Math.abs(n.y) ? (n.x < 0 ? '-x' : '+x') : n.y < 0 ? '-y' : '+y';
    return { a, b, n, side };
  });
  /**
   * Block um `s` gewachsen: jede Hüllkante rückt parallel nach außen, so weit der neue Streifen ganz im Grundstück liegt (Seiten in
   * clipSides voll, an der Grenze beschnitten), Kanten zur Straße bleiben; danach auf das Rechteck [x0,x1]×[y0,y1] beschnitten
   * (Rückschnitt der Längsseite)
   */
  /** Abstand je Hüllkante bis zur Grenze: so tief, wie der Streifen davor ganz im Grundstück liegt */
  const spotD = gp(props).d;
  let minRoom = sideMinRoom(props);
  const roomMemo = new Map<number, number>();
  const sideRoom = (e: (typeof hullEdges)[number]): number => {
    const k = hullEdges.indexOf(e);
    const hit = roomMemo.get(k);
    if (hit !== undefined) return hit;
    const fit = (q: V[]) => polygonInside(q, zl, 0.05);
    const band = (g: number): V[] => [e.a, e.b, add(e.b, mul(e.n, g)), add(e.a, mul(e.n, g))];
    let r = 0;
    if (fit(band(0.05))) {
      let lo = 0.05, hi = Math.max(zx1 - zx0, zy1 - zy0);
      for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (fit(band(m))) lo = m; else hi = m; }
      r = lo;
    }
    roomMemo.set(k, r);
    return r;
  };
  const blockAt = (s: number, x0: number, x1: number, y0: number, y1: number): V[] => {
    const fit = (q: V[]) => polygonInside(q, zl, 0.05);
    const growOf = (e: (typeof hullEdges)[number]): number => {
      if (s <= 0) return 0;
      if (growable.length && !growable.includes(e.side)) return 0;
      if (clipSides === 'all' || clipSides.has(e.side)) return s;
      // Nutzer 10.12.2026: wachsen nur zu Seiten mit genug Platz bis zur Grenze – ein schmaler Streifen von wenigen Metern lohnt Geometrie
      // und Erdbau nicht (dann bleibt die Wand an der Hauskante, die Garage wächst zur anderen Seite); und nie um weniger als eine
      // Platztiefe
      const room = sideRoom(e);
      if (room < minRoom || s < spotD) return 0;
      return Math.min(s, room);
    };
    const big = Math.max(zx1 - zx0, zy1 - zy0) + 10;
    let p: V[] = [{ x: zx0 - big, y: zy0 - big }, { x: zx1 + big, y: zy0 - big }, { x: zx1 + big, y: zy1 + big }, { x: zx0 - big, y: zy1 + big }];
    for (const e of hullEdges) p = clipHalf(p, e.a, e.n, growOf(e));
    p = clipHalf(p, { x: x0, y: 0 }, { x: -1, y: 0 }, 0);
    p = clipHalf(p, { x: x1, y: 0 }, { x: 1, y: 0 }, 0);
    p = clipHalf(p, { x: 0, y: y0 }, { x: 0, y: -1 }, 0);
    p = clipHalf(p, { x: 0, y: y1 }, { x: 0, y: 1 }, 0);
    return p.length >= 3 ? p : hullL;
  };
  /** s ≥ 0: building rectangle grown by s (nur über Seiten ohne Straße); s < 0: cut back by −s along the long side */
  const extent = (s: number, forceBand = false): V[] | null => {
    let x0 = bx0, x1 = bx1, y0 = by0, y1 = by1;
    if (s < 0) {
      if (longX) {
        if (keepStart) x1 = Math.max(x0 + minLen, x1 + s);
        else x0 = Math.min(x1 - minLen, x0 - s);
      } else if (keepStart) y1 = Math.max(y0 + minLen, y1 + s);
      else y0 = Math.min(y1 - minLen, y0 - s);
    }
    // Nutzer 07.12.2026 (2): die Außenwände der Garage sind die der Obergeschosse – genau die Gebäudekanten (auch schräge, kein
    // rechtwinkliges Abtreppen); offene Stellen des Blocks (Hof) schließen gerade Wände zwischen Gebäudeecken (konvexe Hülle). Wächst
    // die Garage, rücken die Hüllkanten parallel nach außen, je Seite nur so weit, wie der neue Streifen ganz im Grundstück liegt (die
    // Wandfluchten laufen weiter, Seiten zur Straße bleiben); zurückgeschnitten wird quer zur Längsseite
    const base = s >= 0 ? blockAt(s, -Infinity, Infinity, -Infinity, Infinity) : blockAt(0, x0, x1, y0, y1);
    x0 = Math.min(...base.map((p) => p.x));
    x1 = Math.max(...base.map((p) => p.x));
    y0 = Math.min(...base.map((p) => p.y));
    y1 = Math.max(...base.map((p) => p.y));
    const parts: V[][] = [base];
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
          // Nutzer 05.12.2026: nur so breit und lang, wie die offene Rampe mit Gasse braucht – nicht die ganze Seite entlang
          const w = aisleW + 3;
          const reach = RAMP_LENGTH + aisleW + 2;
          let bx = [x0, x1], by = [y0, y1];
          // 0,5 m in den Block hinein: an einer leicht schrägen Gebäudekante blieben sonst Block und Streifen getrennt
          if (sd === '-x') bx = [Math.min(x0, bx0 - w), bx0 + 0.5];
          if (sd === '+x') bx = [bx1 - 0.5, Math.max(x1, bx1 + w)];
          if (sd === '-y') by = [Math.min(y0, by0 - w), by0 + 0.5];
          if (sd === '+y') by = [by1 - 0.5, Math.max(y1, by1 + w)];
          // Länge ab der Straßenkante im Streifen (schräge Straße: nicht ab der äußersten Ecke der Zone)
          const inX = streetLoc.filter((q) => q.x >= bx[0]! - 0.5 && q.x <= bx[1]! + 0.5), inY = streetLoc.filter((q) => q.y >= by[0]! - 0.5 && q.y <= by[1]! + 0.5);
          const sx0 = inY.length ? Math.max(...inY.map((q) => q.x)) : zx0, sx1 = inY.length ? Math.min(...inY.map((q) => q.x)) : zx1;
          const sy0 = inX.length ? Math.max(...inX.map((q) => q.y)) : zy0, sy1 = inX.length ? Math.min(...inX.map((q) => q.y)) : zy1;
          if (toward === '-x') bx = [zx0 - 1, Math.min(x1, Math.max(sx0 + reach, x0 + aisleW + 1))];
          if (toward === '+x') bx = [Math.max(x0, Math.min(sx1 - reach, x1 - aisleW - 1)), zx1 + 1];
          if (toward === '-y') by = [zy0 - 1, Math.min(y1, Math.max(sy0 + reach, y0 + aisleW + 1))];
          if (toward === '+y') by = [Math.max(y0, Math.min(sy1 - reach, y1 - aisleW - 1)), zy1 + 1];
          parts.push([{ x: bx[0]!, y: by[0]! }, { x: bx[1]!, y: by[0]! }, { x: bx[1]!, y: by[1]! }, { x: bx[0]!, y: by[1]! }]);
        } else if (!forceBand) {
          if (m.x < x0) x0 = zx0 - 1;
          else if (m.x > x1) x1 = zx1 + 1;
          if (m.y < y0) y0 = zy0 - 1;
          else if (m.y > y1) y1 = zy1 + 1;
          parts.splice(0, parts.length, ...orthoCells(partsLoc, zl, x0, x1, y0, y1, true));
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
  // kein Rückschnitt unter die Gebäude (Nutzer 07.12.2026: die Außenwände der Garage sind die der Obergeschosse)
  const sMin = 0;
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
    // Nutzer 05.12.2026: keine schrägen, an der Grenze beschnittenen Garagenwände mehr – die Garage bleibt rechtwinklig im
    // Rahmen der Gebäude (Zellen ganz im Grundstück, orthoCells); fehlen Plätze, kommt eine Ebene dazu
    const full = Math.min(limit, levelsOf(spotsWith(new Set<Side>())));
    const opts: ReadonlySet<Side>[] = [new Set<Side>()];
    let pick: ReadonlySet<Side> | 'all' = new Set<Side>();
    let best = -1;
    for (const c of opts) {
      const n = spotsWith(c);
      // die erste Stufe (keine, dann eine Seite), die ohne mehr Ebenen auskommt; unter den Einzelseiten die mit den meisten Plätzen
      if (levelsOf(n) > full) continue;
      if (c.size === 0) { pick = c; break; }
      if (n > best) { best = n; pick = c; }
    }
    clipSides = pick;
    // schmalere Seitenstreifen nur, wenn die Garage damit eine Ebene spart oder sonst den Bedarf nicht deckt
    if (full > 1) {
      const strict = minRoom;
      const nStrict = spotsWith(pick);
      minRoom = SIDE_MIN_ROOM_LOOSE;
      const nLoose = spotsWith(pick);
      clipSides = pick;
      const saves = Math.min(limit, levelsOf(nLoose)) < full;
      const short = nStrict * full < required && nLoose > nStrict;
      if (!saves && !short) minRoom = strict;
    }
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
  // der Streifen zur Straße zählt nur, wenn die Rampe darin liegt (Nutzer 07.12.2026: über den Block hinaus nur Rampe und Zufahrt)
  // und der Streifen ist kaum größer als die Rampe darin (Prüfung ug.beyondBlock: über den Block hinaus nur Rampe und eine Zugabe)
  const inBand = (ramp: V[] | null, P: V[] | null, PB?: V[] | null): boolean => {
    if (!ramp) return false;
    if (!P) return true;
    const c = mul(ramp.reduce((q, p) => add(q, p), { x: 0, y: 0 }), 1 / ramp.length);
    if (polygonInside([c], P, 0)) return false;
    if (!PB) return true;
    const areaM = (m: MultiPoly) => m.reduce((s0, pg) => s0 + pg.reduce((a0, q, i) => a0 + (i ? -1 : 1) * Math.abs(polygonArea(fromRing(q))), 0), 0);
    const extra = areaM(safeClip('difference', [toRing(PB)], [[toRing(P)]]) as MultiPoly);
    const rampOut = areaM(safeClip('difference', [toRing(ramp)], [[toRing(P)]]) as MultiPoly);
    return extra - rampOut <= BAND_EXTRA_M2;
  };
  let full = Pmax ? bestRamp(Pmax, coresIn(Pmax), streetEdges, fullProps, 8, false, buildingParts).spots : 0;
  // die offene Rampe neben den Gebäuden (Streifen über eine Seite ohne Straße) zählt für die Ebenenzahl mit
  if (growable.length) {
    const PB = extent(sMax, true);
    const rb = PB ? bestRamp(PB, coresIn(PB), streetEdges, fullProps, 8, false, buildingParts) : null;
    // ohne Rampe im Block zählt der Streifen auch, wenn er größer ist als die Zugabe (sonst gäbe es gar keine Garage)
    if (rb && (inBand(rb.ramp, Pmax, PB) || (full <= 0 && inBand(rb.ramp, Pmax)))) full = Math.max(full, rb.spots);
  }
  // Steht das Gebäude von der Straße zurück (Solitär mitten im Grundstück, 13 m Abstand), erreicht unter ihm und über die übrigen
  // Seiten keine Rampe die Straße – dann darf die Garage auch zur Straße wachsen, sonst gäbe es gar keine (Test solitaer, 12.12.2026)
  if (full <= 0) return growAll ? null : planGarageSized(zone, buildingParts, cores, streetEdges, required, maxLevels, props, true);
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
    if (((r.cls ?? 0) > 0 || r.spots * levels < required) && growable.length) {
      const PB = extent(Math.max(s, 0), true);
      if (PB && Math.abs(polygonArea(PB)) > Math.abs(polygonArea(P)) + 1) {
        const rb = bestRamp(PB, coresIn(PB), streetEdges, fullProps, 8, false, buildingParts);
        // oder wenn erst der Streifen den Bedarf deckt (er zählte schon für die Ebenenzahl)
        if (rb.ramp && (inBand(rb.ramp, P, PB) || (!r.ramp && inBand(rb.ramp, P))) && ((rb.cls === 0 && rb.spots * levels >= Math.min(required, r.spots * levels)) || (r.spots * levels < required && rb.spots > r.spots))) {
          r = rb;
          PP = PB;
        }
      }
    }
    if (r.spots * levels >= required || s >= sMax) {
      const wanted = Math.ceil(required / Math.max(1, r.spots));
      return { polygon: PP, ramp: r.ramp, ...(r.bend ? { bend: r.bend } : {}), cores: coresIn(PP), spotsPerLevel: r.spots, levels, spots: r.spots * levels, limited: wanted > limit, hint };
    }
    s = Math.min(sMax, s + 2);
  }
  // reicht es nach sechs Schritten noch nicht: die größte Garage (früher: gar keine – 22.11.2026)
  if (Pmax) {
    const cs = coresIn(Pmax);
    const r = bestRamp(Pmax, cs, streetEdges, fullProps, 8, false, buildingParts);
    if (r.spots > 0) return { polygon: Pmax, ramp: r.ramp, ...(r.bend ? { bend: r.bend } : {}), cores: cs, spotsPerLevel: r.spots, levels, spots: r.spots * levels, limited: Math.ceil(required / r.spots) > limit, hint };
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
  const ang = layout.frame ?? garageFrame(P);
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
