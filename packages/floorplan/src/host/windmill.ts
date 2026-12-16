/**
 * Windmühle (Dok. 69 §13, Nutzerentscheidung 22.11.2026): Grundrisse für Vieleck-Punkthäuser mit vier Wohnungen um einen Mittelkern.
 *
 * Die Engine (fan.ts, layout 'pinwheel') teilt den Umriss so, dass die Trennwände die Kernseiten verlängern: Jede Wohnung (Arm) liegt
 * an einer ganzen Kernseite und ist innen rechtwinklig, nur die Fassade folgt dem Vieleck. Hier wird jeder Arm als eigene Wohnung
 * geplant – rechteckige Platte im Armrahmen (Kernseite unten, Trennwand links und unten, Fassade oben und rechts), Eingang in der Mitte
 * der Kernseite –, danach werden nur die Fassadenränder der Platte auf das Vieleck gesetzt (Randabbildung wie das Knotenmodul,
 * Dok. 70 §11): Innenwände bleiben gerade, die Räume an der Fassade nehmen die Schräge auf. Jede Variante wird danach geprüft.
 */
import type { FixedCore, GenInput, Polygon } from '@/model';
import { clipDifference, clipIntersection, clipUnion, offsetPolygon, polygonArea } from '@/geom';
import { ENGINE_UNIT_TO_ZI, blockToGenInput, type AdapterResult, type BlockFrame, type BlockGeometry, type ProjectSettings, type PtM } from './adapter';
import { modelClosureIssues, modelRoomRings, modelToBuilding, type FloorPlanModelDTO } from './model';
import { bendWarp, fanBend, type Bend } from './fanBend';
import { adjustAreas, checked, keepOpeningsOnWalls, dropOutside, fromFrame, knotModelToBuilding, placeWarped, splitModelWallsAt, unionClip, planMapOf, planPolygon, planToWorld, polyAreaM as polyAreaM0, profileOf, toFrame, withVariants, type EdgeWarp, type KnotCheck, type KnotProfile } from './keil';

type P = { x: number; y: number };

/** Arm der Windmühle (Engine FanUnit.arm), gebäudelokal */
export interface FanArmSpec {
  kind: 'fanArm';
  origin: PtM;
  ex: PtM;
  ey: PtM;
  /** Länge der Kernseite längs ex, Kerntiefe senkrecht dazu (m) */
  coreLen: number;
  coreDepth: number;
  /** Umriss der Wohnung (gebäudelokal, gegen den Uhrzeigersinn) */
  polygon: PtM[];
  /** Kern (gebäudelokal); nur am ersten Arm gesetzt – dort wird er gezeichnet */
  core?: PtM[];
  /** Aufteilung des Windmühlen-Kerns (Engine FanDivision.coreLayout, Dok. 69 §14); nur am ersten Arm */
  coreLayout?: { kind: 'A' | 'D'; stair: PtM[]; lift: PtM[]; liftDoor: [PtM, PtM]; treads: [PtM, PtM][] };
  /** Wohnungstür: Abschnitt [t0, t1] längs der Kernseite (Engine arm.entry); ohne: Mitte der Kernseite */
  entry?: [number, number];
  unitType: string;
  /**
   * Kreuzteilung (Dok. 69 §15): Ursprung in der Kernmitte, Kernviertel [0, coreLen] × [0, coreDepth] als Kerbe (L-Platte); Tür auf der
   * Kante y = coreDepth ('y', entry längs x) bzw. x = coreLen ('x', entry längs y)
   */
  corner?: true;
  entryEdge?: 'x' | 'y';
  /**
   * Plattenform der Kreuzteilung: 'L' (Standard), 'Lin' (L, Plattenecke höchstens 0,3 m über der Fassade), 'rect' (Rechteck über dem
   * Arm an der Türkante; der Streifen am Kern wird beim Setzen angehängt)
   */
  plateMode?: 'L' | 'Lin' | 'rect' | 'fit';
  /** Eck-Platte ('fit'): Anteil des Wegs von der L-Platte zu den geraden Halbseiten (Standard 1) */
  fitBlend?: number;
  /** mit eigenem Abstellraum/HWR planen (nur der letzte Versuch der Kette) */
  storage?: boolean;
  /** Plattenfläche als Anteil der echten Wohnung (Standard PLATE_AREA_F[0]) */
  plateAreaF?: number;
  /** Fünfspänner: Streifen vor einer Kernseite – bei x = coreLen eine Trennwand statt Fassade (Platte so breit wie der Streifen) */
  rightWall?: true;
  /**
   * Fünfspänner, Flanke neben dem Kern: Kernseite y = 0 für x ∈ [0, coreLen], Trennwände auf x = 0 (y ≥ 0) und y = 0 (x ≥ coreLen);
   * coreDepth ist hier die Kernbreite und keine Kante der Wohnung
   */
  flank?: true;
  /** Streifen mit abgeknickten Trennwänden: Plattenbreite zwischen Kernseite (0) und voller Breite an der Fassade (1) */
  stripWide?: number;
  /** aufgebogener Arm (fanArmBend): Ränder etwas innerhalb der Achsen suchen (Rauschen des Rahmens) */
  unbentPlate?: true;
  /** aufgebogener Arm: Fläche der echten Wohnung (m²), nach ihr wird die Platte bemessen */
  realAreaM2?: number;
  /** abgeknickte Trennwände (Fünfspänner): Abschnitte im Armrahmen – Trennwand, keine Fassade */
  partyLocal?: P[][];
  /**
   * Ersatz, wenn dieser Versuch keinen regelkonformen Grundriss liefert (Rückfallkette des Servers wie Teilung.alt): kleinere Platte,
   * danach ein Wohnungstyp kleiner
   */
  alt?: FanArmSpec;
}

export type FanArmFrame = BlockFrame & { fanArm: FanArmSpec; profile: KnotProfile; plate: { X: number; Y: number; x0?: number; y0?: number } };

const G = 0.125;
const fl = (v: number): number => Math.floor(v / G + 1e-9) * G;
/** Verlängerung an Trennwänden und am Kern (wie keil.ts EXT): Raumkante 0,10 m vor der Linie */
const EXT = 0.25;
/** Außenwand des Generators */
const WALL = 0.35;
/** Plattenflächen (Anteil der echten Wohnung) der Kette: zuerst groß, dann kleiner (weniger Stauchung an der Schräge) */
const PLATE_AREA_F = [0.95, 0.85] as const;
/** Wohnungstrennwand der Kreuzteilung gesamt (m): je Wohnung die Hälfte (Nutzer 22.11.2026: keine zwei versetzten Wände) */
/** kleinere Rechteck-Platte der Kreuzteilung (Anteil der Wohnungsfläche hinter der Türkante) */
const RECT_SMALL_F = 0.92;
/** größere Rechteck-Platte: die Polygonecke schneidet beim Setzen den Wohnraum an (Achteck Ø 26 m: Wohnküche 17,9 statt 20 m²) */
const RECT_BIG_F = 1.1;
const PARTY_WALL = 0.25;
/** Länge des kurzen Stücks, das an der Kernecke einer Rechteckplatte zur Kante an der Kernseite wird (fanArmWarp.pre) */
const JOG = 0.02;
/**
 * Treppenhauswand an der Kerbe (m), bündig mit der Raumkante der Wohnung (Kernlinie + 0,10). Nutzer 12.12.2026: Kernwände immer
 * 25 cm (vorher 0,35 = ganze Plattenwand EXT + 0,10).
 */
const CORE_WALL_T = 0.25;
/** Band der Plattenwände an der Kerbe, die die Treppenhauswand ersetzt (Kernlinie − EXT bis Raumkante) */
const CORE_BAND_T = 0.35;
/** Schachtwände des Aufzugs in der Zeichnung (coreDrawing): die einzigen Wandflächen ohne Bauteil im Modell */
const LIFT_WALLS = new WeakSet<object>();
/** Aufzug im Kern des Punkthauses: Schachtwand, Türbreite, Kabine (DIN EN 81-70 Typ 2: 1,10 × 1,40 m) */
const LIFT_WALL_T = 0.25;
const LIFT_DOOR_W = 0.9;
const LIFT_CAR_W = 1.1;
const LIFT_CAR_D = 1.4;
/** Achse der Treppenhauswand neben der Kernlinie (Wand von − 0,15 bis + 0,10) */
const CORE_AXIS = CORE_BAND_T - EXT - CORE_WALL_T / 2;
/** Wohnungstypen der Engine von klein nach groß (Kette: ein Typ kleiner, wenn der eigene nicht plant) */
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
/** Eingang: Stück in der Mitte der Kernseite (m) */
const ENTRY = 1.8;

/**
 * Eck-Platte der Kette: halber Weg von der L-Platte zu den Halbseiten. Ganz bis an die Halbseiten (1) wuchsen die Schlafräume nicht mehr, die
 * Plattenecke ragte am Zwölfeck aber so weit über die Facetten, dass die Außenwand beim Setzen Keile zeichnete (Messung 22.11.2026)
 */
const ECK_FIT_BLEND = 0.5;
/** zusätzliche Plattenanteile für den Streifen des Fünfspänners */
const STRIP_AREA_F = [0.75, 0.65] as const;
/** kleinste Tagzone an einer Polygonecke ohne eigene Eckfacette (nur ein Eckpunkt zwischen den Halbseiten), m */
const DAY_ZONE_MIN = 3;

/** kleinster Innenwinkel an einer Fassadenecke, ab dem die Ecke als flach gilt (Grad; Zwölfeck 150°, Achteck 135°) */
const FLAT_CORNER_DEG = 145;
/** Ecke dem Nachtraum (AnchoredField.cornerNight) setzen – vorerst aus, siehe fanArmGenInput */
const CORNER_NIGHT_ON = true;

/** Alle Ecken zwischen zwei Fassadenkanten der Wohnung sind flach (≥ FLAT_CORNER_DEG) – und es gibt mindestens eine */
export function flatCorner(a: FanArmSpec): boolean {
  const local = armLocal(a);
  const n = local.length;
  const ccw = local.reduce((s, q, i) => s + q.x * local[(i + 1) % n]!.y - local[(i + 1) % n]!.x * q.y, 0) > 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const p = local[(i - 1 + n) % n]!;
    const v = local[i]!;
    const q = local[(i + 1) % n]!;
    if (innerEdge(a, p, v) || innerEdge(a, v, q)) continue;
    const u = { x: p.x - v.x, y: p.y - v.y };
    const w = { x: q.x - v.x, y: q.y - v.y };
    const cr = (w.x * u.y - w.y * u.x) * (ccw ? 1 : -1);
    let ang = (Math.atan2(Math.abs(cr), u.x * w.x + u.y * w.y) * 180) / Math.PI;
    if (cr < 0) ang = 360 - ang;
    if (ang < FLAT_CORNER_DEG) return false;
    count++;
  }
  return count > 0;
}

/**
 * Tagzone der Platte (Dok. 69 §16 R3/R4): die Plattenecke, in der die Fassade die geraden Halbseiten verlässt – x ab dem Ende der Halbseite
 * an der Trennwand x = 0 (oberer Rand), y ab dem Ende der Halbseite an der Trennwand y = 0 (rechter Rand); mindestens DAY_ZONE_MIN je
 * Richtung. Null, wenn die Wohnung nur eine Fassadenkante hat (keine Ecke)
 */
export function fanArmDayZone(a: FanArmSpec, X: number, Y: number): { x0: number; y0: number } | null {
  const local = armLocal(a);
  const n = local.length;
  const fac: [P, P][] = [];
  for (let i = 0; i < n; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % n]!;
    if (!innerEdge(a, p, q)) fac.push([p, q]);
  }
  const e = 1e-3;
  const top = fac.find(([p, q]) => Math.abs(p.x) < e || Math.abs(q.x) < e);
  const right = fac.find(([p, q]) => Math.abs(p.y) < e || Math.abs(q.y) < e);
  if (!top || !right || top === right) return null;
  const xT = Math.abs(top[0].x) < e ? top[1].x : top[0].x;
  const yR = Math.abs(right[0].y) < e ? right[1].y : right[0].y;
  const x0 = fl(Math.max(0, Math.min(xT, X - DAY_ZONE_MIN)));
  const y0 = fl(Math.max(0, Math.min(yR, Y - DAY_ZONE_MIN)));
  return x0 < X && y0 < Y ? { x0, y0 } : null;
}

/**
 * Flächen der beim Setzen kleiner gewordenen Räume nachführen (adjustAreas führt nur gewachsene nach): an der Polygonecke schneidet der
 * echte Umriss die Plattenecke ab (Eck-Platte, Wohnraum über der Ecke) – Raumfläche, Wohnfläche und Kennzahl werden um den Verlust kleiner
 */
function shrinkAreas(before: Record<string, unknown>, after: Record<string, unknown>): void {
  type R = { areaM2: number; polygon: P[] };
  type U = { rooms: R[]; woflvM2?: number };
  const bu = (before.units as U[] | undefined) ?? [];
  const au = (after.units as U[] | undefined) ?? [];
  const ring = (ps: P[] | undefined): number => (ps && ps.length >= 3 ? Math.abs(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % ps.length]!.y - ps[(i + 1) % ps.length]!.x * q.y, 0)) / 2 : 0);
  let total = 0;
  au.forEach((u, i) => {
    const b = bu[i];
    if (!b) return;
    let loss = 0;
    u.rooms.forEach((r, j) => {
      const g = ring(b.rooms[j]?.polygon) - ring(r.polygon);
      if (g > 0.005) {
        r.areaM2 = Math.round((r.areaM2 - g) * 100) / 100;
        loss += g;
      }
    });
    if (typeof u.woflvM2 === 'number') u.woflvM2 = Math.round((u.woflvM2 - loss) * 100) / 100;
    total += loss;
  });
  const m = after.metrics as { wohnflaecheM2?: number } | undefined;
  if (m && typeof m.wohnflaecheM2 === 'number' && total > 0) after.metrics = { ...m, wohnflaecheM2: Math.round((m.wohnflaecheM2 - total) * 100) / 100 };
}

/** Armrahmen: Ursprung an der Kernecke, x längs der Kernseite, y vom Kern weg */
function armFrame(a: FanArmSpec): { origin: P; ex: P; ey: P } {
  return { origin: a.origin, ex: a.ex, ey: a.ey };
}

/** abgeknickte Trennwände: Knickdaten und der aufgebogene Arm (Platte und Ränder darauf); sonst null */
export function fanArmBend(a: FanArmSpec): { bend: Bend; plain: FanArmSpec } | null {
  if (!a.partyLocal?.length) return null;
  const bend = fanBend({ coreLen: a.coreLen, coreDepth: a.coreDepth, corner: a.corner, rightWall: a.rightWall, partyLocal: a.partyLocal, local: armLocal({ ...a, partyLocal: undefined }) });
  if (!bend) return null;
  const f = armFrame(a);
  const { partyLocal: _p, ...rest } = a;
  void _p;
  return { bend, plain: { ...rest, unbentPlate: true, realAreaM2: polyAreaM0(armLocal({ ...a, partyLocal: undefined })), polygon: bend.unbent.map((q) => fromFrame(f, q)) } };
}

/** Umriss der Wohnung im Armrahmen */
export function armLocal(a: FanArmSpec): P[] {
  const f = armFrame(a);
  return a.polygon.map((p) => toFrame(f, p));
}

/** Schnittpunkte eines Rings mit der Waagrechten y (x-Werte) bzw. der Senkrechten x (y-Werte) */
function scan(ring: P[], v: number, horizontal: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const [ua, ub, wa, wb] = horizontal ? [a.y, b.y, a.x, b.x] : [a.x, b.x, a.y, b.y];
    if ((ua <= v && ub > v) || (ub <= v && ua > v)) out.push(wa + ((v - ua) / (ub - ua)) * (wb - wa));
  }
  return out;
}

/** Normale nach innen der Kante, die den Rand an `base` bildet (Kante mit kleinstem Abstand), geprüft durch einen Punkt innen */
function inwardNormal(ring: P[], base: P, mitre = true): P {
  // auf einer Ecke: Gehrung (Winkelhalbierende, so lang, dass der Versatz auf beiden Kanten gleich ist); die Kantenmitten ohne Gehrung
  // (Kanten unter 4 cm – fast doppelte Ecken am Schnitt, Fünfeck Ø 30 m – riefen sich sonst endlos selbst auf)
  for (let i = 0; mitre && i < ring.length; i++) {
    const v = ring[i]!;
    if (Math.hypot(v.x - base.x, v.y - base.y) > 0.02) continue;
    const a = ring[(i - 1 + ring.length) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    const n1 = inwardNormal(ring, { x: (a.x + v.x) / 2, y: (a.y + v.y) / 2 }, false);
    const n2 = inwardNormal(ring, { x: (v.x + b.x) / 2, y: (v.y + b.y) / 2 }, false);
    const k = 1 + n1.x * n2.x + n1.y * n2.y;
    if (k > 0.2) return { x: (n1.x + n2.x) / k, y: (n1.y + n2.y) / k };
  }
  let best = { d: Infinity, n: { x: 0, y: 0 } };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((base.x - a.x) * dx + (base.y - a.y) * dy) / (l * l)));
    const d = Math.hypot(base.x - a.x - dx * t, base.y - a.y - dy * t);
    if (d < best.d - 1e-9) best = { d, n: { x: -dy / l, y: dx / l } };
  }
  const probe = { x: base.x + best.n.x * 0.05, y: base.y + best.n.y * 0.05 };
  return inside(probe, ring) ? best.n : { x: -best.n.x, y: -best.n.y };
}

function inside(q: P, ring: P[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** rechter Rand R(y) und oberer Rand T(x) der Wohnung im Armrahmen; außerhalb ihres Bereichs der nächste Wert */
function edges(local: P[], lo = 1e-4, left = false): { R: (y: number) => number; T: (x: number) => number; maxX: number; maxY: number } {
  const maxX = Math.max(...local.map((p) => p.x));
  const maxY = Math.max(...local.map((p) => p.y));
  const R = (y: number): number => {
    const yy = Math.max(lo, Math.min(maxY - lo, y));
    const xs = scan(local, yy, true);
    return xs.length ? Math.max(...xs) : maxX;
  };
  const T = (x: number): number => {
    const xx = Math.max(left ? Math.min(...local.map((p) => p.x)) + lo : lo, Math.min(maxX - lo, x));
    const ys = scan(local, xx, false);
    return ys.length ? Math.max(...ys) : maxY;
  };
  return { R, T, maxX, maxY };
}

/**
 * Platte: Seitenverhältnis des umschreibenden Rechtecks im Armrahmen, Fläche `plateAreaF` der echten Wohnung, Raster 0,125 m.
 * Messung 22.11.2026 (Achteck Ø 22/23 m, Zwölfeck Ø 22 m, echter Generator): flache Platten um 12 × 7 m planen; eingeschriebene, fast
 * quadratische (8 × 8 m) fanden für 3 Zi keinen Grundriss. Keine Regel passt allen Wohnungen – deshalb die Kette `alt`.
 */
export function fanArmPlate(a: FanArmSpec): { X: number; Y: number; x0: number; y0: number } {
  const local = armLocal(a);
  const { R, T, maxX, maxY } = edges(local, a.unbentPlate ? 0.02 : 1e-4);
  const f = a.plateAreaF ?? PLATE_AREA_F[0];
  // aufgebogener Arm: Fläche der echten Wohnung (der aufgebogene Umriss ist an zusammenlaufenden Trennwänden größer; die Platte danach
  // bemessen hieße zu große Räume, die der Fächer an der Ecke staucht – Bad, Schlafen unter der Mindestfläche)
  const polyAreaM = (q: P[]): number => (a.realAreaM2 ? a.realAreaM2 * (polyAreaM0(q) / polyAreaM0(local)) : polyAreaM0(q));
  if (a.corner && a.plateMode === 'rect') {
    // Rechteck über dem Arm an der Türkante: Tür auf x = coreLen → Platte rechts vom Kern (x ≥ coreLen), sonst über dem Kern (y ≥ coreDepth)
    const right = a.entryEdge === 'x';
    const clip = clipHalf(local, right ? { x: 1, y: 0 } : { x: 0, y: 1 }, right ? a.coreLen : a.coreDepth);
    const A = polyAreaM(clip);
    const w0 = right ? maxX - a.coreLen : maxX;
    const h0 = right ? maxY : maxY - a.coreDepth;
    const s = Math.min(1, Math.sqrt((f * A) / (w0 * h0)));
    return right
      ? { X: a.coreLen + fl(w0 * s), Y: fl(h0 * s), x0: a.coreLen, y0: 0 }
      : { X: fl(w0 * s), Y: a.coreDepth + fl(h0 * s), x0: 0, y0: a.coreDepth };
  }
  // Eck-Platte (Dok. 69 §16, Eck-Bandstruktur): die Plattenränder liegen auf den geraden Halbseiten an den Trennwänden (kein Wachsen der
  // Schlafräume dort beim Setzen); die Plattenecke jenseits der Polygonecke trägt den Wohnraum und entfällt beim Setzen (Reserve
  // AnchoredField.dayZoneLossM2)
  // L-Platte der Kreuzteilung: Rechteck ohne Kernviertel, Fläche f der echten Wohnung
  if (a.rightWall && !a.corner) {
    // Streifen des Fünfspänners: Breite fest (Trennwände links und rechts), die Tiefe nimmt die Fläche auf
    const A = polyAreaM(local);
    const Xs = a.partyLocal?.length ? Math.min(maxX, a.coreLen + 0.5 + (a.stripWide ?? 0) * Math.max(0, maxX - a.coreLen - 0.5)) : maxX;
    return { X: fl(Xs), Y: fl(Math.min(maxY, (f * A) / Xs)), x0: 0, y0: 0 };
  }
  const notch = a.corner ? a.coreLen * a.coreDepth : 0;
  const s = Math.min(1, Math.sqrt((f * polyAreaM(local) + notch) / (maxX * maxY)));
  const min = a.corner ? 2.5 : 0;
  let X = fl(Math.max(a.coreLen + min, maxX * s));
  let Y = fl(Math.max(a.corner ? a.coreDepth + min : 0, maxY * s));
  if (a.corner && a.plateMode === 'fit') {
    // zwischen der L-Platte (Anteil 0) und den Halbseiten (Anteil 1)
    const b = a.fitBlend ?? 1;
    return { X: fl(Math.max(X, X + b * (R(0.25) - X))), Y: fl(Math.max(Y, Y + b * (T(0.25) - Y))), x0: 0, y0: 0 };
  }
  if (a.corner && a.plateMode === 'Lin') {
    // Plattenecke höchstens 0,3 m über der Fassade (keine Stauchung der Eckräume an der Vielecksecke)
    for (let k = 0; k < 40 && (R(Y) < X - 0.3 || T(X) < Y - 0.3); k++) {
      if (R(Y) < X - 0.3) X = fl(X - G);
      if (T(X) < Y - 0.3) Y = fl(Y - G);
    }
  }
  return { X, Y, x0: 0, y0: 0 };
}

/** Polygon auf die Halbebene q · n ≥ c schneiden */
function clipHalf(ring: P[], n: P, c: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const fa = a.x * n.x + a.y * n.y - c;
    const fb = b.x * n.x + b.y * n.y - c;
    if (fa >= 0) out.push(a);
    if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function onSegL(q: P, a: P, b: P): boolean {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const L2 = ex * ex + ey * ey;
  if (L2 < 1e-9) return false;
  const t = ((q.x - a.x) * ex + (q.y - a.y) * ey) / L2;
  return t > -0.01 && t < 1.01 && Math.abs((q.x - a.x) * ey - (q.y - a.y) * ex) / Math.sqrt(L2) < 0.02;
}

/** Kante liegt auf einer Trennlinie (x = 0, y = 0) oder – Kreuzteilung – an der Kerbe des Kernviertels */
function innerEdge(a: FanArmSpec, p: P, q: P): boolean {
  const e = 1e-3;
  if ((Math.abs(p.x) < e && Math.abs(q.x) < e) || (Math.abs(p.y) < e && Math.abs(q.y) < e)) return true;
  if (a.rightWall && Math.abs(p.x - a.coreLen) < 0.01 && Math.abs(q.x - a.coreLen) < 0.01) return true;
  if (a.partyLocal?.some(([s0, s1]) => onSegL(p, s0!, s1!) && onSegL(q, s0!, s1!))) return true;
  if (!a.corner) return false;
  return (Math.abs(p.x - a.coreLen) < e && Math.abs(q.x - a.coreLen) < e && Math.max(p.y, q.y) <= a.coreDepth + e) || (Math.abs(p.y - a.coreDepth) < e && Math.abs(q.y - a.coreDepth) < e && Math.max(p.x, q.x) <= a.coreLen + e);
}

/**
 * Generator-Eingabe eines Arms: Rechteck x ∈ [−EXT, X], y ∈ [−EXT, Y] im Armrahmen; unten (Kernseite und Trennwand zum Nachbararm) und
 * links (Trennwand) ohne Fenster, oben und rechts Fassade. Der Kern liegt als externer Kern unter der Platte, Eingang in der Mitte der
 * Kernseite. Eine Wohnung des Typs aus der Teilung.
 */
export function fanArmGenInput(block: BlockGeometry, a: FanArmSpec, project: ProjectSettings): (Extract<AdapterResult, { ok: true }> & { frame: FanArmFrame }) | { ok: false; reason_de: string } {
  const { X, Y, x0: px0, y0: py0 } = fanArmPlate(fanArmBend(a)?.plain ?? a);
  const rectMode = !!a.corner && a.plateMode === 'rect';
  if (X < 5 || Y < 5) return { ok: false, reason_de: 'Wohnung der Windmühle zu klein für einen Grundriss' };
  const zi = ENGINE_UNIT_TO_ZI[a.unitType];
  if (!zi) return { ok: false, reason_de: 'Wohnungstyp unbekannt' };
  const end = { x: a.origin.x + a.ex.x * X, y: a.origin.y + a.ex.y * X };
  const base = blockToGenInput({ ...block, centerline: [a.origin, end], width: Y, fanArm: undefined, teilung: undefined, partyEnds: {}, partySpans: undefined, sideTags: undefined, widths: undefined } as BlockGeometry, project);
  if (!base.ok) return base;
  const f = armFrame(a);
  const { toPlan, frame } = planMapOf(f, -EXT, Y + 1);
  const nw = ['noWindows'];
  // Kreuzteilung: L-Platte (Kerbe am Kernviertel, Raumkante an der Kernlinie); sonst Rechteck
  const cx = a.coreLen - EXT;
  const cy = a.coreDepth - EXT;
  const ox = rectMode && px0 > 0 ? px0 - EXT : -EXT;
  const oy = rectMode && py0 > 0 ? py0 - EXT : -EXT;
  const { outline, facadeTags } = rectMode
    ? planPolygon([{ x: ox, y: oy }, { x: X, y: oy }, { x: X, y: Y }, { x: ox, y: Y }], [nw, null, null, nw], toPlan)
    : a.corner
      ? planPolygon([{ x: cx, y: -EXT }, { x: X, y: -EXT }, { x: X, y: Y }, { x: -EXT, y: Y }, { x: -EXT, y: cy }, { x: cx, y: cy }], [nw, null, null, nw, nw, nw], toPlan)
      : planPolygon([{ x: -EXT, y: -EXT }, { x: X, y: -EXT }, { x: X, y: Y }, { x: -EXT, y: Y }], [nw, a.rightWall ? nw : null, null, nw], toPlan);
  const rect = (p0: PtM, p1: PtM): Polygon => {
    const p = toPlan(p0);
    const q = toPlan(p1);
    return { outer: [{ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, { x: Math.min(p.x, q.x), y: Math.max(p.y, q.y) }] };
  };
  // Eingang: wo der Vorraum des Windmühlen-Kerns die Kernseite berührt (Dok. 69 §14), sonst in der Mitte der Kernseite
  const mid = a.coreLen / 2;
  const [e0, e1] = a.entry ?? [mid - ENTRY / 2, mid + ENTRY / 2];
  const clampT = (t: number, hi: number) => Math.max(0, Math.min(hi, t));
  const fixedCore: FixedCore = a.corner
    ? {
        id: 'windmuehle',
        polygon: rect({ x: 0, y: 0 }, { x: cx, y: cy }),
        kind: 'stair+lift',
        external:
          a.entryEdge === 'x'
            ? { a: toPlan({ x: cx, y: clampT(e0, cy) }), b: toPlan({ x: cx, y: clampT(e1, cy) }) }
            : { a: toPlan({ x: clampT(e0, cx), y: cy }), b: toPlan({ x: clampT(e1, cx), y: cy }) },
      }
    : {
        id: 'windmuehle',
        polygon: rect({ x: 0, y: -EXT - a.coreDepth }, { x: a.coreLen, y: -EXT }),
        kind: 'stair+lift',
        external: { a: toPlan({ x: e0, y: -EXT }), b: toPlan({ x: e1, y: -EXT }) },
      };
  // Planungshinweis Tagzone (Dok. 69 §16 R3/R4): die Polygonecke gehört dem Wohnraum, Schlafräume und Bad an die geraden Halbseiten –
  // Entwurfsvorgabe der Teilung (AnchoredField.dayZone), kein Umweltdatum
  const dz = a.corner ? fanArmDayZone(a, X, Y) : null;
  const dayZone = dz ? rect({ x: dz.x0, y: dz.y0 }, { x: X, y: Y }) : undefined;
  // Reserve: Teil der Zone (Plattenecke), der außerhalb der echten Wohnung liegt – er entfällt beim Setzen (Polygonecke schneidet ab)
  let dayZoneLossM2 = 0;
  if (dz) {
    let ring = armLocal(a);
    ring = clipHalf(ring, { x: 1, y: 0 }, dz.x0);
    ring = clipHalf(ring, { x: -1, y: 0 }, -X);
    ring = clipHalf(ring, { x: 0, y: 1 }, dz.y0);
    ring = clipHalf(ring, { x: 0, y: -1 }, -Y);
    dayZoneLossM2 = Math.round(Math.max(0, (X - dz.x0) * (Y - dz.y0) - (ring.length >= 3 ? polyAreaM0(ring) : 0)) * 10) / 10;
  }
  // Zuwachs der Raumtiefe an den geraden Halbseiten (echte Fassade jenseits des Plattenrands): oben T(x) − Y, rechts R(y) − X, je in der
  // Mitte der Halbseite außerhalb der Zone
  let facadeGrowthM = 0;
  if (dz) {
    const { R, T } = edges(armLocal(a));
    const gTop = dz.x0 > 0.5 ? T(dz.x0 / 2) - Y : 0;
    const gRight = dz.y0 > 0.5 ? R(dz.y0 / 2) - X : 0;
    facadeGrowthM = Math.round(Math.max(0, gTop, gRight) * 100) / 100;
  }
  // Ecke dem Nachtraum (Dok. 69 §22): flache Polygonecke (Zwölfeck) – Zimmer in die Ecke, Wohnküche neben das Bad
  // der Generator prüft die Räume dann gegen den echten Umriss (realOutline), nicht gegen die Platte
  const cornerNight = CORNER_NIGHT_ON && !!dz && flatCorner(a);
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: frame.ey.x * Math.cos(rot) - frame.ey.y * Math.sin(rot), y: frame.ey.x * Math.sin(rot) + frame.ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;
  const { facadeTags: _ft, partyWallSpans: _pw, environment: _env, fixedCores: _fc, anchoredDivision: _ad, ...rest } = base.input;
  void _ft;
  void _pw;
  void _env;
  void _fc;
  void _ad;
  const input: GenInput = {
    ...rest,
    outline,
    northDeg,
    facadeTags,
    fixedCores: [fixedCore],
    anchoredDivision: rectMode
      ? { fields: [{ rect: rect({ x: px0, y: py0 }, { x: X, y: Y }), unitType: zi, ...(dayZone ? { dayZone, dayZoneLossM2, facadeGrowthM, ...(cornerNight ? { cornerNight: true, realOutline: { outer: armLocal(a).map(toPlan) } } : {}) } : {}) }], tolMm: 625 }
      : a.corner
      ? {
          fields: [{
            rect: planPolygon([{ x: a.coreLen, y: 0 }, { x: X, y: 0 }, { x: X, y: Y }, { x: 0, y: Y }, { x: 0, y: a.coreDepth }, { x: a.coreLen, y: a.coreDepth }], [null, null, null, null, null, null], toPlan).outline,
            rects: [rect({ x: a.coreLen, y: 0 }, { x: X, y: a.coreDepth }), rect({ x: 0, y: a.coreDepth }, { x: X, y: Y })],
            unitType: zi,
            ...(dayZone ? { dayZone, dayZoneLossM2, facadeGrowthM, ...(cornerNight ? { cornerNight: true, realOutline: { outer: armLocal(a).map(toPlan) } } : {}) } : {}),
          }],
          tolMm: 625,
        }
      : { fields: [{ rect: rect({ x: 0, y: 0 }, { x: X, y: Y }), unitType: zi }], tolMm: 625 },
    pipeline: project.pipeline ?? 'v2',
    noFreeFallback: true,
    // D-11 gegen die echte Wohnung (nach dem Setzen), nicht gegen die Platte
    nufHintM2: Math.round((a.realAreaM2 ?? polyAreaM0(a.polygon)) * 0.8 * 10) / 10,
    // ohne eigenen Abstellraum/HWR (Nutzer 22.11.2026: „im Zweifel HWR löschen“): er nahm die Restfläche der Platte auf (9–11 m²), stand an
    // der Fassade neben der Ecke und ließ der Wohnküche nur den spitzen Rest
    // (letzter Versuch der Kette mit HWR, a.storage)
    ...(a.storage ? {} : { options: { ...(rest.options ?? {}), storage: { ...(rest.options?.storage ?? {}), enabled: false } } }),
  };
  const armF: FanArmFrame = { ...frame, fanArm: a, profile: profileOf(input), plate: { X, Y, x0: px0, y0: py0 } };
  return { ok: true, input, frame: armF, outlineM: a.polygon.map((p) => ({ x: p.x, y: p.y })), approximated: false };
}

/** Punkt auf einem Linienzug beim Anteil t (0…1) seiner Länge */
function along(chain: P[], t: number): P {
  const L = chain.reduce((acc, q, i) => (i ? acc + Math.hypot(q.x - chain[i - 1]!.x, q.y - chain[i - 1]!.y) : 0), 0);
  let rest = Math.max(0, Math.min(1, t)) * L;
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1]!;
    const b = chain[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (rest <= l || i === chain.length - 1) {
      const k = l > 1e-9 ? Math.min(1, rest / l) : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
    rest -= l;
  }
  return chain[chain.length - 1]!;
}

/** Anteile (0…1) der inneren Knoten eines Linienzugs an seiner Länge */
function knotsOf(chain: P[]): number[] {
  const seg = chain.slice(1).map((q, i) => Math.hypot(q.x - chain[i]!.x, q.y - chain[i]!.y));
  const L = seg.reduce((acc, x) => acc + x, 0);
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i + 1 < seg.length; i++) {
    acc += seg[i]!;
    if (L > 1e-9) out.push(acc / L);
  }
  return out;
}

/**
 * Randabbildung Platte → Wohnung (Armrahmen): Punkte im Band des rechten Plattenrands gehen auf den rechten Rand der Wohnung in
 * derselben Zeile (R(y)), Punkte im Band des oberen Rands auf den oberen Rand in derselben Spalte (T(x)) – jeweils um ihren Abstand zum
 * Plattenrand senkrecht zur Fassadenkante nach innen versetzt, damit die Außenwand auch an flach liegenden Kanten ihre Dicke behält;
 * alles andere bleibt (Innenwände gerade). Die Plattenecke (beide
 * Bänder) wird als Fläche zwischen den Enden beider Ränder und der Fassadenecke abgebildet (Coons-Fläche): so folgt die Außenwand auch
 * dort dem Vieleck, wo die Fassade um eine Ecke läuft.
 */
/** Streifen mit abgeknickten Trennwänden: Plattenspalte zur Spalte x der Wohnung im oberen Band (Umkehr von fanArmWarp.stretch) */
function stripColToPlate(a: FanArmSpec, X: number, Y: number, x: number): number {
  if (!(a.rightWall && a.partyLocal?.length)) return x;
  const band = WALL + 0.1;
  const x0 = X - band;
  const local = armLocal(a);
  const { R } = edges(local, 1e-4, true);
  const xs = scan(local, Math.max(1e-4, Y - band / 2), true);
  const L = Math.min(0, xs.length ? Math.min(...xs) : 0);
  const r = R(Y - band) - band;
  return r - L > 1e-6 ? ((x - L) * x0) / (r - L) : x;
}

export function fanArmWarp(a: FanArmSpec, X: number, Y: number, px0 = 0, py0 = 0): EdgeWarp {
  const local = armLocal(a);
  const { R, T } = edges(local, a.unbentPlate ? 0.02 : 1e-4, !!(a.rightWall && a.partyLocal?.length));
  // Rechteckplatte der Kreuzteilung: linker bzw. unterer Plattenrand auf den Rand der Wohnung (Trennwand x = 0 bzw. y = 0 jenseits des Kerns)
  const minX = (y: number): number => { const xs = scan(local, Math.max(1e-4, y), true); return xs.length ? Math.min(...xs) : 0; };
  const minY = (x: number): number => { const ys = scan(local, Math.max(1e-4, x), false); return ys.length ? Math.min(...ys) : 0; };
  // Sprung an der Kernecke: je Linie um ihren Abstand zum Plattenrand versetzt (parallele Wände und Raumkanten bleiben parallel);
  // ein Punkt bis JOG über der Sprungstelle landet auf ihr – das kurze Stück dazwischen wird zur Kante an der Kernseite
  // (Nutzer 12.12.2026: vorher sprang alles in der Zeile der Kernecke, Kanten über den Sprung liefen schräg durch den Kern)
  const pre = (p: P): P => {
    let q = p;
    if (px0 > 0 && q.x <= px0 + WALL + 0.1) {
      const k = a.coreDepth + (q.x - px0);
      if (q.y > k + 1e-4) q = { x: q.x + minX(a.coreDepth + 1) - px0, y: q.y <= k + JOG + 1e-4 ? k : q.y };
    }
    if (py0 > 0 && q.y <= py0 + WALL + 0.1) {
      const k = a.coreLen + (q.y - py0);
      if (q.x > k + 1e-4) q = { x: q.x <= k + JOG + 1e-4 ? k : q.x, y: q.y + minY(a.coreLen + 1) - py0 };
    }
    return q;
  };
  const band = WALL + 0.1;
  const x0 = X - band;
  const y0 = Y - band;
  // Streifen mit abgeknickten Trennwänden (Fünfspänner): jede Zeile der Platte wird von Trennwand zu Trennwand gezogen (links bis an
  // die nach außen laufende Trennwand, rechts bis an das Band des rechten Rands); das obere Band nimmt die Zeile y0. Innenwände
  // folgen dem Knick anteilig, die Fassadenecke rechts oben liegt an der Ecke der Wohnung (Fünfeck schief: vorher Sehne über 1 m).
  const leftOpen = !!(a.rightWall && a.partyLocal?.length);
  const Lr = (y: number): number => Math.min(0, minX(Math.max(0, Math.min(Y, y))));
  const Rr = (y: number): number => R(Math.max(0, Math.min(y0, y))) - band;
  const stretch = (x: number, y: number): number => { const l = Lr(y), r = Rr(y); return l + (x / x0) * (r - l); };
  // Ecke: Enden der Ränder A (rechts, Zeile y0) und B (oben, Spalte x0); dazwischen die Fassade – ihr äußerster Punkt Q (größtes x + y)
  const A = { x: R(y0), y: y0 };
  const B = leftOpen ? { x: Rr(y0), y: T(Rr(y0)) } : { x: x0, y: T(x0) };
  const between = local.filter((q) => q.y > A.y + 1e-6 && q.x > B.x + 1e-6);
  const Q = between.reduce((m, q) => (q.x + q.y > m.x + m.y ? q : m), A.x + A.y >= B.x + B.y ? { ...A } : { ...B });
  const chainAQ = [A, ...between.filter((q) => q !== Q && q.x + q.y < Q.x + Q.y + 1e-9 && (q.y < Q.y || Math.abs(q.y - Q.y) < 1e-9 && q.x > Q.x)).sort((p, q) => p.y - q.y), Q];
  const chainBQ = [B, ...between.filter((q) => q !== Q && !chainAQ.includes(q)).sort((p, q) => p.x - q.x), Q];
  // innere Ecke: Enden der Ränder um die Bandbreite nach innen (Mittel beider Kanten), passend zu den Bändern daneben
  const nA = inwardNormal(local, A);
  const nB = inwardNormal(local, B);
  const I = { x: (A.x + nA.x * band + B.x + nB.x * band) / 2, y: (A.y + nA.y * band + B.y + nB.y * band) / 2 };
  const coons = (u: number, v: number): P => {
    const L1 = along(chainAQ, v);
    const B1 = along(chainBQ, u);
    const L0 = { x: I.x + v * (B.x - I.x), y: I.y + v * (B.y - I.y) };
    const B0 = { x: I.x + u * (A.x - I.x), y: I.y + u * (A.y - I.y) };
    const bil = {
      x: (1 - u) * (1 - v) * I.x + u * (1 - v) * A.x + (1 - u) * v * B.x + u * v * Q.x,
      y: (1 - u) * (1 - v) * I.y + u * (1 - v) * A.y + (1 - u) * v * B.y + u * v * Q.y,
    };
    return { x: (1 - u) * L0.x + u * L1.x + (1 - v) * B0.x + v * B1.x - bil.x, y: (1 - u) * L0.y + u * L1.y + (1 - v) * B0.y + v * B1.y - bil.y };
  };
  const corner = (p: P): P | null => (p.x >= x0 && p.y >= y0 ? coons(Math.min(1, (p.x - x0) / band), Math.min(1, (p.y - y0) / band)) : null);
  // Außenwand und Fenster: senkrecht zur Fassadenkante versetzt (Wanddicke bleibt); Überstand über die Zeile 0 bzw. Spalte 0 bleibt
  const f = ((p0: P): P => {
    const p = pre(p0);
    const c = corner(p);
    if (c) return c;
    if (p.x >= x0) {
      const yc = Math.max(0, Math.min(Y, p.y));
      const base = { x: R(yc), y: yc };
      const n = inwardNormal(local, base);
      const d = X - p.x;
      return { x: base.x + n.x * d, y: base.y + n.y * d + (p.y - yc) };
    }
    if (p.y >= y0) {
      const xc = leftOpen ? stretch(p.x, p.y) : Math.max(0, Math.min(X, p.x));
      const base = { x: xc, y: T(xc) };
      const n = inwardNormal(local, base);
      const d = Y - p.y;
      return { x: base.x + n.x * d + (leftOpen ? 0 : p.x - xc), y: base.y + n.y * d };
    }
    return leftOpen ? { x: stretch(p.x, p.y), y: p.y } : p;
  }) as EdgeWarp;
  // Räume und Innenwände: zeilen- bzw. spaltenweise (Innenwände bleiben gerade bis an die Fassade)
  f.interior = (p0: P): P => {
    const p = pre(p0);
    const c = corner(p);
    if (c) return c;
    let x = leftOpen && p.x < x0 ? stretch(p.x, p.y) : p.x;
    let y = p.y;
    if (p.x >= x0) x = p.x + R(Math.max(0, Math.min(Y, p.y))) - X;
    if (p.y >= y0) y = p.y + T(leftOpen ? x : Math.max(0, x)) - Y;
    return { x, y };
  };
  // Wandstück der Fassade: ganz im Band des rechten oder des oberen Rands
  f.isEdge = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => q.x >= X - WALL - 0.01 || q.y >= Y - WALL - 0.01);
  const rows = [...new Set(local.map((p) => Math.round(p.y * 1000) / 1000))].filter((v) => v > 0 && v < y0);
  const cols = [...new Set(local.map((p) => Math.round(stripColToPlate(a, X, Y, p.x) * 1000) / 1000))].filter((v) => v > 0 && v < x0);
  // Knoten der Fassade in der Ecke als Teilungen der Plattenränder (Wände knicken dort mit)
  const cornerRows = knotsOf(chainAQ).map((t) => y0 + t * band);
  const cornerCols = knotsOf(chainBQ).map((t) => x0 + t * band);
  f.split = { rows: [...rows, y0, ...cornerRows], cols: [...cols, x0, ...cornerCols] };
  return f;
}

/**
 * Setzt den Grundriss eines Arms (DTO im IDENTITY_FRAME, Plan-m) auf die Wohnung: Randabbildung, Umriss = echte Wohnung, Möbel außerhalb
 * entfallen, Flächen der gewachsenen Räume nachgeführt; am ersten Arm wird der Kern gezeichnet. Varianten, die die Regeln nach dem
 * Setzen nicht halten, entfallen.
 */
export function placeFanArmDTO<T>(dto: T, frame: FanArmFrame, check?: KnotCheck, light?: WindowLight): T {
  const a = frame.fanArm;
  const f = armFrame(a);
  const toA = (q: P): P => toFrame(f, planToWorld(frame, q));
  const fromA = (p: P): P => fromFrame(f, p);
  const fb = fanArmBend(a);
  const warp0 = fanArmWarp(fb?.plain ?? a, frame.plate.X, frame.plate.Y, frame.plate.x0 ?? 0, frame.plate.y0 ?? 0);
  const warp = fb ? bendWarp(warp0, fb.bend) : warp0;
  const d = dto as unknown as { variants?: Record<string, unknown>[] };
  if (!Array.isArray(d.variants)) return dto;
  const pairs = d.variants.map((v00) => {
    const v0 = jogRings(v00, frame, toA) as Record<string, unknown>;
    const out = placeWarped(v0, toA, fromA, warp, [], false);
    // Faltung an der Vielecksecke (Platte ragt über die Ecke) aus den Raumumrissen schneiden
    for (const u of (out.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? []) for (const r of u.rooms ?? []) r.polygon = untangleRing(r.polygon);
    for (const it of (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? []) if (it.s === 'room' && it.k === 'poly') it.p = untangleRing(it.p);
    rigidWalls(v0, out, a, frame, warp);
    out.outline = a.polygon.map((p) => ({ x: p.x, y: p.y }));
    clipToArm(out, a);
    if (a.corner) coreWall(out, a);
    kinkToFacade(out, a);
    // Lücken an der Ecke füllen, danach den Wandknick erneut (die gefüllten Raumkanten treffen die Fassade sonst schräg)
    if (CORNER_NIGHT_ON && a.corner && flatCorner(a)) {
      fillCornerGaps(out, a);
      kinkToFacade(out, a);
    }
    trimWindowsAtWalls(out, a.polygon);
    splitWindows(out, a.polygon);
    if (light) growWindows(out, a.polygon, light);
    underlayFacadeWall(out, a);
    dropOutside(out, out.outline as P[]);
    if (a.core) (out.drawing as unknown[]).push(...coreDrawing(a));
    adjustAreas(v0, out);
    shrinkAreas(v0, out);
    if (CORNER_NIGHT_ON && a.corner && flatCorner(a)) recheckMaxArea(out);
    armModelToBuilding(v0, out, frame, warp);
    return { before: v0, after: out };
  });
  // Regelprüfung mit den gesetzten Raumumrissen; fällt eine Variante damit durch, zählen die Umrisse aus dem Bauteilmodell
  // (Fläche zwischen den Wänden, wie gezeichnet) – hält sie damit die Regeln, bleibt sie
  if (check)
    for (const pr of pairs) {
      if (!check(pr.before, pr.after).length) continue;
      const alt = { ...pr.after, units: ((pr.after.units as { rooms?: object[] }[] | undefined) ?? []).map((u) => ({ ...u, rooms: (u.rooms ?? []).map((r) => ({ ...r })) })) };
      roomsFollowModel(alt, 0);
      if (!check(pr.before, alt).length) pr.after = alt;
    }
  const res = checked(withVariants(dto, pairs.map((x) => x.after)), pairs, check, 'Wohnung der Windmühle');
  for (const v of ((res as unknown as { variants?: Record<string, unknown>[] }).variants ?? [])) roomsFollowModel(v);
  return res;
}

/**
 * Raumumrisse folgen dem Modell (Nutzer 12.12.2026: „verzogene Wände und damit falsche Raumgrenzen“): je Raum die Fläche zwischen
 * den Wandkörpern um seinen Raumpunkt. Läuft nach der Regelprüfung – die Auswahl der Grundrisse bleibt, wie sie war.
 */
// minKeep 0,7 (Sechseck Ø 22, 15.12.2026: das Zimmer reichte über seine schräge Innenwand bis zur Wohnküche – der Umriss zwischen den
// Wänden hatte 84 % der gesetzten Fläche und blieb bei 0,85 ungenutzt)
export function roomsFollowModel(out: Record<string, unknown>, minKeep = 0.7): void {
  const models = (out.model as FloorPlanModelDTO[] | undefined) ?? [];
  if (!models.length || models.some((m) => m.skew?.rectified)) return;
  const ringA = (r: P[]): number => Math.abs(r.reduce((t, q, k) => t + q.x * r[(k + 1) % r.length]!.y - r[(k + 1) % r.length]!.x * q.y, 0)) / 2;
  const unitRooms = ((out.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
  const roomAt = (at: P): { polygon: P[] } | null => {
    const hits = unitRooms.filter((r) => inside(at, r.polygon));
    return hits.length === 1 ? hits[0]! : null;
  };
  const fresh: { room: { polygon: P[] }; ring: P[] }[] = [];
  for (const md of models) {
    const rr = modelRoomRings(md, 0.005, (_id, at) => roomAt(at)?.polygon ?? null);
    for (const r of md.rooms) {
      const room = roomAt(modelToBuilding(md.frame, r.at));
      const ring = rr.get(r.id);
      // offener Übergang (mehrere Räume in einer Fläche): der geschnittene Umriss nur, wenn er den Raum im Wesentlichen behält
      if (room && ring && ringA(ring) > minKeep * ringA(room.polygon)) fresh.push({ room, ring });
    }
  }
  for (const x of fresh) x.room.polygon = x.ring.map((q) => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }));
}

/**
 * Rechteckplatte: Kanten von Räumen und Zeichnung im Band an der Trennwand, die über die Kernecke laufen, bekommen dort zwei Punkte
 * (Sprungstelle und JOG darüber) – beim Setzen wird daraus die Kante an der Kernseite statt einer Schräge durch den Kern.
 * Das Bauteilmodell bleibt unberührt (armModelToBuilding teilt seine Wände selbst).
 */
function jogRings(v: unknown, frame: FanArmFrame, toA: (q: P) => P): unknown {
  const { x0: px0 = 0, y0: py0 = 0 } = frame.plate;
  if (!(px0 > 0) && !(py0 > 0)) return v;
  const arm = frame.fanArm;
  const vert = px0 > 0;
  const edge = vert ? px0 : py0;
  const knot = vert ? arm.coreDepth : arm.coreLen;
  const lband = WALL + 0.1;
  const isPt = (o: unknown): o is P => !!o && typeof o === 'object' && typeof (o as P).x === 'number' && typeof (o as P).y === 'number' && Object.keys(o as object).length === 2;
  const ring = (pts: P[]): P[] => {
    const out: P[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      out.push(p);
      if (i === n - 1 && n < 3) break;
      const q = pts[(i + 1) % n]!;
      const A = toA(p);
      const B = toA(q);
      const at = (c: P): number => (vert ? c.x : c.y);
      const al = (c: P): number => (vert ? c.y : c.x);
      if (Math.abs(at(A) - at(B)) > 1e-3 || at(A) > edge + lband) continue;
      const k = knot + (at(A) - edge);
      const lo = Math.min(al(A), al(B));
      const hi = Math.max(al(A), al(B));
      if (lo >= k - 1e-3 || hi <= k + JOG + 1e-3) continue;
      const pt = (t: number): P => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      const ts = [k, k + JOG].map((c) => (c - al(A)) / (al(B) - al(A))).sort((x, y) => x - y);
      out.push(pt(ts[0]!), pt(ts[1]!));
    }
    return out;
  };
  const walk = (o: unknown, key: string): unknown => {
    if (key === 'model') return o;
    if (Array.isArray(o)) return o.length >= 2 && o.every(isPt) ? ring(o as P[]) : o.map((x) => walk(x, ''));
    if (o && typeof o === 'object') {
      const r: Record<string, unknown> = {};
      for (const [kk, x] of Object.entries(o)) r[kk] = walk(x, kk);
      return r;
    }
    return o;
  };
  return walk(v, '');
}

/**
 * Bauteilmodell der Wohnung in den Gebäuderahmen (Nutzer 11.12.2026: Grundriss-Editor auch für Punkthäuser – bisher blieb das Modell im
 * rechtwinkligen Plattenrahmen und sperrte den Editor als „Stufe 3“). Wie beim Knotenmodul (knotModelToBuilding): Fassaden- und
 * Trennwände laufen durch die Randabbildung, Innenwände durch die Innenabbildung (sie bleiben gerade wie in rigidWalls); ihre Enden an
 * der Fassade rasten danach auf die abgebildete Fassadenwand (T-Stoß). Gelingt die Zuordnung nicht, bleibt das Modell rechtwinklig.
 */
/** überdeckte Außenwände auf einer Linie zu einer Wand vereinen (nur Läufe mit Überdeckung; bleibt das Modell offen, unverändert) */
function mergeFoldedRuns(md: FloorPlanModelDTO, lo: (q: [number, number]) => P, back: (p: P) => [number, number], md0: FloorPlanModelDTO): FloorPlanModelDTO {
  const ws = md.walls
    .filter((w) => w.kind === 'aussen' && w.thickness > 0)
    .map((w) => {
      const A = lo(w.a), B = lo(w.b);
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      return { w, A, B, L };
    })
    .filter((g) => g.L > 1e-3);
  const used = new Set<string>();
  let out = md;
  for (const g of ws) {
    if (used.has(g.w.id)) continue;
    const D = { x: (g.B.x - g.A.x) / g.L, y: (g.B.y - g.A.y) / g.L };
    const off = (p: P): number => (p.x - g.A.x) * D.y - (p.y - g.A.y) * D.x;
    const t = (p: P): number => (p.x - g.A.x) * D.x + (p.y - g.A.y) * D.y;
    const grp = ws.filter((h) => !used.has(h.w.id) && Math.abs(off(h.A)) < 0.01 && Math.abs(off(h.B)) < 0.01 && Math.abs(h.w.thickness - g.w.thickness) < 1e-3);
    if (grp.length < 2) continue;
    const iv = grp.map((h) => ({ h, lo: Math.min(t(h.A), t(h.B)), hi: Math.max(t(h.A), t(h.B)) })).sort((a, b) => a.lo - b.lo);
    // Läufe: zusammenhängend (Lücke < 1 cm)
    const runs: (typeof iv)[] = [];
    for (const x of iv) {
      const r = runs[runs.length - 1];
      if (r && x.lo <= Math.max(...r.map((y) => y.hi)) + 0.01) r.push(x);
      else runs.push([x]);
    }
    for (const r of runs) {
      r.forEach((x) => used.add(x.h.w.id));
      if (r.length < 2) continue;
      let folded = false;
      for (let i = 0; i < r.length && !folded; i++) for (let j = i + 1; j < r.length; j++) if (Math.min(r[i]!.hi, r[j]!.hi) - Math.max(r[i]!.lo, r[j]!.lo) > 0.01) folded = true;
      if (!folded) continue;
      const t0 = Math.min(...r.map((x) => x.lo));
      const t1 = Math.max(...r.map((x) => x.hi));
      const keep = r[0]!.h.w;
      const ids = new Set(r.map((x) => x.h.w.id));
      const pa = { x: g.A.x + D.x * t0, y: g.A.y + D.y * t0 };
      const pb = { x: g.A.x + D.x * t1, y: g.A.y + D.y * t1 };
      const rehome = <O extends { wallId: string; t: number }>(o: O): O => {
        if (!ids.has(o.wallId)) return o;
        const x = r.find((y) => y.h.w.id === o.wallId)!.h;
        const L = x.L || 1;
        const c = { x: x.A.x + ((x.B.x - x.A.x) * o.t) / L, y: x.A.y + ((x.B.y - x.A.y) * o.t) / L };
        return { ...o, wallId: keep.id, t: Math.round((t(c) - t0) * 1000) / 1000 };
      };
      const next: FloorPlanModelDTO = {
        ...out,
        // die übrigen Stücke bleiben als Linie ohne Stärke auf der Achse (Reihenfolge der Wände wie im Bezugsmodell der Lochprüfung)
        walls: out.walls.map((w) => (w.id === keep.id ? { ...w, a: back(pa), b: back(pb) } : ids.has(w.id) ? { ...w, kind: 'virtuell' as const, thickness: 0 } : w)),
        doors: out.doors.map(rehome),
        windows: out.windows.map(rehome),
      };
      if (!modelClosureIssues(next, md0).length) out = next;
    }
  }
  return out;
}

function armModelToBuilding(v00: Record<string, unknown>, out: Record<string, unknown>, frame: FanArmFrame, warp: EdgeWarp): void {
  const f = armFrame(frame.fanArm);
  const toA = (q: P): P => toFrame(f, planToWorld(frame, q));
  const fromA = (p: P): P => fromFrame(f, p);
  if (!Array.isArray(v00.model)) return;
  // Fassadenwände an den Ecken des Vielecks teilen: dort knickt die Fassade, die Probe bildet nur Wandenden ab (sonst Sehne über die Ecke)
  const local = armLocal(frame.fanArm);
  // abgeknickte Trennwände: Platte und Ränder am aufgebogenen Umriss
  const fb = fanArmBend(frame.fanArm);
  const { R, T } = edges(fb ? armLocal(fb.plain) : local, fb ? 0.02 : 1e-4);
  const { X, Y } = frame.plate;
  const band = WALL + 0.15;
  // Ecken genau in der Abtastzeile: R knapp darüber und darunter (Fünfeck schief, Streifen: der Knick der Trennwand lag in der Zeile)
  const onR = (q: P): boolean => Math.min(Math.abs(q.x - R(q.y - 0.01)), Math.abs(q.x - R(q.y + 0.01))) < 0.03;
  const rows = local.filter((q) => q.y > 0.05 && q.y < Y - band && onR(q)).map((q) => q.y);
  const cols = local.filter((q) => Math.abs(q.y - T(q.x)) < 0.02).map((q) => stripColToPlate(frame.fanArm, X, Y, q.x)).filter((x) => x > 0.05 && x < X - band);
  const inRight = (a: P, b: P): boolean => Math.min(toA(a).x, toA(b).x) >= X - band;
  const inTop = (a: P, b: P): boolean => Math.min(toA(a).y, toA(b).y) >= Y - band;
  let mds = v00.model as FloorPlanModelDTO[];
  for (const r of rows) mds = mds.map((md) => splitModelWallsAt(md, r, (q) => toA(q).y, inRight));
  for (const c of cols) mds = mds.map((md) => splitModelWallsAt(md, c, (q) => toA(q).x, inTop));
  // Streifen mit abgeknickten Trennwänden: auch der linke Plattenrand folgt der Trennwand (fanArmWarp.leftOpen) – dort an ihren Knicken teilen
  if (frame.fanArm.rightWall && frame.fanArm.partyLocal?.length) {
    const minXAt = (y: number): number => { const xs = scan(local, Math.max(1e-4, y), true); return xs.length ? Math.min(...xs) : 0; };
    const onL = (q: P): boolean => Math.min(Math.abs(q.x - minXAt(q.y - 0.01)), Math.abs(q.x - minXAt(q.y + 0.01))) < 0.03;
    const rowsL = local.filter((q) => q.y > 0.05 && q.y < Y - band && q.x < -0.02 && onL(q)).map((q) => q.y);
    const lr = local.filter((q) => q.y > 0.05 && q.y < Y - band && Math.abs(q.x) < 0.02 && onL(q)).map((q) => q.y);
    const inLeft = (a: P, b: P): boolean => Math.max(toA(a).x, toA(b).x) <= band;
    for (const r of [...rowsL, ...lr]) mds = mds.map((md) => splitModelWallsAt(md, r, (q) => toA(q).y, inLeft));
    // Knickzeilen (Trennwand verlässt die Kernlinie): alle Wände, die sie kreuzen, dort teilen – darunter bleiben sie rechtwinklig zum
    // Kern, darüber folgen sie dem Knick (sonst trafen schräg gezogene Innenwände den Kern spitz, Fünfeck Ø 22)
    const kneeY = [...lr, ...local.filter((q) => q.y > 0.05 && q.y < Y - band && Math.abs(q.x - frame.fanArm.coreLen) < 0.02 && onR(q)).map((q) => q.y)];
    for (const r of [...new Set(kneeY.map((y) => Math.round(y * 1000) / 1000))]) {
      const cross = (a: P, b: P): boolean => { const ya = toA(a).y - r, yb = toA(b).y - r; return ya * yb < 0 && Math.min(Math.abs(ya), Math.abs(yb)) > 0.15; };
      mds = mds.map((md) => splitModelWallsAt(md, r, (q) => toA(q).y, cross));
    }
  }
  // am Knick und im Übergang dahinter teilen: dort dreht die Abbildung, eine Wand darüber würde sonst zur Sehne
  if (fb) {
    // an den Fächerkanten (Plattenkoordinaten) teilen; keine Splitter: ein Stück unter 15 cm ließe sein Ende knapp neben der
    // Nachbarwand, der T-Stoß zöge es dann auf deren Linie
    for (const [c, d] of warp.cuts ?? []) {
      const L = Math.hypot(d.x - c.x, d.y - c.y) || 1;
      const side = (q: P): number => { const p = toA(q); return ((d.x - c.x) * (p.y - c.y) - (d.y - c.y) * (p.x - c.x)) / L; };
      const along = (q: P): number => { const p = toA(q); return ((p.x - c.x) * (d.x - c.x) + (p.y - c.y) * (d.y - c.y)) / L; };
      const want = (a: P, b: P): boolean => {
        const sa = side(a), sb = side(b);
        if (Math.min(Math.abs(sa), Math.abs(sb)) < 0.15 || sa * sb >= 0) return false;
        const t = sa / (sa - sb);
        const at = along(a) + (along(b) - along(a)) * t;
        // Wandachsen liegen bis zur halben Wandstärke außerhalb des Umrisses: die Kanten um 0,4 m verlängert
        return at > -0.4 && at < L + 0.4;
      };
      mds = mds.map((md) => splitModelWallsAt(md, 0, side, want));
    }
  }
  // Rechteckplatte der Kreuzteilung (Nutzer 12.12.2026, Punkthaus Darmstadt: „Wände werden zu riesigen Flächen verzogen“): der Rand an
  // der Trennwand springt an der Kernecke um die Kernbreite (fanArmWarp.pre). Die Probe bildet nur Wandenden ab – eine Wand über den
  // Sprung wurde zur Sehne quer durch die Wohnung, das Modell fiel bei der Lochprüfung durch und blieb rechtwinklig neben dem Haus.
  // Wände im Band dort in drei Stücke teilen: am Kern, das kurze Stück über die Kernseite (wird beim Setzen zur Wand an der Kernseite)
  // und das Stück an der Trennwand. Die Sprungstelle liegt je Wand um ihren Abstand zum Plattenrand versetzt (parallele Wände bleiben
  // parallel).
  const { x0: px0 = 0, y0: py0 = 0 } = frame.plate;
  const arm = frame.fanArm;
  const lband = WALL + 0.1;
  if (px0 > 0 || py0 > 0) {
    const vert = px0 > 0; // Band am linken Rand (x ≈ px0), Sprung in y = coreDepth
    const at = (q: P): number => (vert ? toA(q).x : toA(q).y);
    const al = (q: P): number => (vert ? toA(q).y : toA(q).x);
    const edge = vert ? px0 : py0;
    const knot = vert ? arm.coreDepth : arm.coreLen;
    const offs = new Set<number>();
    for (const md of mds)
      for (const w of md.walls) {
        const a = modelToBuilding(md.frame, w.a);
        const b = modelToBuilding(md.frame, w.b);
        if (Math.abs(at(a) - at(b)) > 1e-3 || at(a) > edge + lband) continue;
        const k = knot + (at(a) - edge);
        if (Math.min(al(a), al(b)) < k - 0.05 && Math.max(al(a), al(b)) > k + JOG + 0.05) offs.add(Math.round((at(a) - edge) * 1000) / 1000);
      }
    for (const o of offs) {
      const only = (a: P, b: P): boolean => Math.abs(at(a) - edge - o) < 2e-3 && Math.abs(at(b) - edge - o) < 2e-3;
      for (const r of [knot + o, knot + o + JOG]) mds = mds.map((md) => splitModelWallsAt(md, r, al, only));
    }
    // Wand im Band, die zwischen dem Sprung der Plattenwand (kleinster Abstand) und ihrem eigenen endet (Kernwand bis 4,22 m, Sprung der
    // Außenwand bei 4,08 m, ihr eigener bei 4,25 m; Fünfeck schief 15.12.2026): sie lag auf dem Wandstück, das beim Setzen um die
    // Kernbreite springt, und blieb 3 m davor stehen. Das Ende kommt auf den Sprung der Plattenwand.
    if (offs.size) {
      const klo = knot + Math.min(...offs);
      mds = mds.map((md) => {
        const shift = new Map<string, number>();
        const walls = md.walls.map((w) => {
          const a = modelToBuilding(md.frame, w.a), b = modelToBuilding(md.frame, w.b);
          if (Math.abs(at(a) - at(b)) > 1e-3 || at(a) > edge + lband) return w;
          // am eigenen Sprung geteilte Wände (drei Stücke) bleiben
          if (offs.has(Math.round((at(a) - edge) * 1000) / 1000)) return w;
          const own = knot + (at(a) - edge);
          const la = al(a), lb = al(b);
          const cut = (le: number, lo2: number): boolean => lo2 < klo - 0.05 && le > klo + 0.005 && le < own + JOG + 0.05;
          const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
          if (cut(lb, la)) {
            const s1 = (klo - la) / (lb - la);
            return { ...w, b: [Math.round((w.a[0] + (w.b[0] - w.a[0]) * s1) * 1000) / 1000, Math.round((w.a[1] + (w.b[1] - w.a[1]) * s1) * 1000) / 1000] as [number, number] };
          }
          if (cut(la, lb)) {
            const s1 = (klo - lb) / (la - lb);
            shift.set(w.id, L * (1 - s1));
            return { ...w, a: [Math.round((w.b[0] + (w.a[0] - w.b[0]) * s1) * 1000) / 1000, Math.round((w.b[1] + (w.a[1] - w.b[1]) * s1) * 1000) / 1000] as [number, number] };
          }
          return w;
        });
        const keep = <O extends { wallId: string; t: number }>(q: O): O => (shift.has(q.wallId) ? { ...q, t: Math.round((q.t - shift.get(q.wallId)!) * 1000) / 1000 } : q);
        return { ...md, walls, doors: md.doors.map(keep), windows: md.windows.map(keep) };
      });
    }
  }
  const v0 = { ...v00, model: mds };
  const plainF = (fr: FloorPlanModelDTO['frame']): FloorPlanModelDTO['frame'] => ({ o: fromA(toA(fr.o)), ox: fromA(toA(fr.ox)), oy: fromA(toA(fr.oy)) });
  out.model = mds.map((md) => ({ ...md, frame: plainF(md.frame), skew: { rectified: true, bends: [] } }));
  const inner = warp.interior ?? warp;
  const plain = (q: P): P => fromA(toA(q));
  const full = (q: P): P => fromA(warp(toA(q)));
  // Innenwände, deren Ende nach dem Setzen außerhalb der Wohnung liegt (Knickabbildung, Fünfeck Ø 34: 0,83 m durch die Fassade), enden
  // am Umriss; der T-Stoß setzt sie danach auf die Achse der Wand dort
  const inPolyA = (q: P): boolean => { let c = false; for (let i = 0, j = local.length - 1; i < local.length; j = i++) { const u = local[i]!, v = local[j]!; if (u.y > q.y !== v.y > q.y && q.x < ((v.x - u.x) * (q.y - u.y)) / (v.y - u.y) + u.x) c = !c; } return c; };
  const clipIn = (pa: P, pb: P): P => {
    if (inPolyA(pb) || !inPolyA(pa)) return pb;
    let best = pb, bt = Infinity;
    for (let i = 0; i < local.length; i++) {
      const u = local[i]!, v = local[(i + 1) % local.length]!;
      const d = { x: pb.x - pa.x, y: pb.y - pa.y }, e = { x: v.x - u.x, y: v.y - u.y };
      const den = d.x * e.y - d.y * e.x;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((u.x - pa.x) * e.y - (u.y - pa.y) * e.x) / den, s2 = ((u.x - pa.x) * d.y - (u.y - pa.y) * d.x) / den;
      if (t > 0 && t <= 1 && s2 >= 0 && s2 <= 1 && t < bt) (bt = t), (best = { x: pa.x + d.x * t, y: pa.y + d.y * t });
    }
    return best;
  };
  const seg = (a: P, b: P, kind: string): [P, P] => {
    if (kind !== 'innen' && kind !== 'virtuell') return [full(a), full(b)];
    const m = fb ? warp : inner;
    const pa = m(toA(a)), pb = m(toA(b));
    return [fromA(clipIn(pb, pa)), fromA(clipIn(pa, pb))];
  };
  // Innenwände enden an der gestreckten Fassade bis gut 1,5 m vor ihr (Platte 0,95 der Wohnung): T-Stoß bis 4 m schließen
  knotModelToBuilding(v0, out, plain, full, false, seg, true, fb ? 0.6 : 4, fb ? 0.03 : undefined);
  // Fenster und Türen auf ihrer Wand halten (Nutzer 12.12.2026, Punkthaus: Fenster standen an den Ecken über die Fassade hinaus)
  keepOpeningsOnWalls(out);
  // Wände an der Trennlinie zur Nachbarwohnung: die Platte bringt dort eine Außenwand (0,35 m) mit, deren Achse nach dem Setzen schräg
  // neben der Trennlinie liegt – ihr Körper ragte in die Nachbarwohnung, beide zusammen standen gut 0,5 m breit und kreuzten sich
  // (Nutzer 12.12.2026: „Innenwände sind teilweise dicker als Außenwände“). Die Achse kommt auf die Trennlinie, Stärke PARTY_WALL: die
  // Wände beider Wohnungen liegen dann deckungsgleich. Anschließende Wände gehen mit; bleibt das Modell dabei nicht geschlossen,
  // wird nur die Stärke bis an die Trennlinie gekürzt.
  // Trenn- und Kernwände des Modells (Nutzer 12.12.2026). Die Platte bringt ringsum ihre Außenwand (0,35 m) mit; nach dem Setzen lag
  // deren Achse schräg neben der Trennlinie (beide Wohnungen zusammen gut 0,5 m breit, gekreuzt: „Innenwände dicker als Außenwände“),
  // an der Türseite des Kerns stand zusätzlich die Kernwand („doppelte Kernwände“), und die Hälften einer Kernseite – sie gehören zu
  // zwei Wohnungen – lagen verschieden („Versatz in der Kernwand“). Jetzt: Trennwand auf der Trennlinie mit PARTY_WALL (die Wände
  // beider Wohnungen deckungsgleich), je Kernseite eine Kernwand mit CORE_WALL_T auf der Linie der Zeichnung (coreWall), die zweite
  // Wand dort wird zur Linie ohne Stärke. Anschließende Wände gehen mit; ein Schritt, nach dem das Modell nicht geschlossen ist, entfällt.
  type Target = { id: string; onX: boolean; c: number; thickness: number; kind: FloorPlanModelDTO['walls'][number]['kind'] };
  out.model = ((out.model as FloorPlanModelDTO[] | undefined) ?? []).map((md0) => {
    const fr = md0.frame;
    const k = 1000 / 100000;
    const ux = (fr.ox.x - fr.o.x) * k, uy = (fr.ox.y - fr.o.y) * k, vx = (fr.oy.x - fr.o.x) * k, vy = (fr.oy.y - fr.o.y) * k;
    const det = ux * vy - vx * uy;
    if (Math.abs(det) < 1e-9) return md0;
    const lo = (q: [number, number]): P => toFrame(f, modelToBuilding(fr, q));
    const back = (p: P): [number, number] => {
      const w = fromFrame(f, p);
      const dx = w.x - fr.o.x, dy = w.y - fr.o.y;
      return [Math.round(((dx * vy - dy * vx) / det) * 1000) / 1000, Math.round(((dy * ux - dx * uy) / det) * 1000) / 1000];
    };
    // eine Wand auf ihre Linie (x = c bzw. y = c) setzen
    const snap = (md: FloorPlanModelDTO, tg: Target): FloorPlanModelDTO => {
      const pw = md.walls.find((w) => w.id === tg.id);
      if (!pw) return md;
      const A0 = lo(pw.a), B0 = lo(pw.b);
      const on = (p: P): P => (tg.onX ? { x: tg.c, y: p.y } : { x: p.x, y: tg.c });
      const move = (p: P, dir: P | null): P | null => {
        // am Ende der Wand: senkrecht auf die Linie (Ecke bleibt geschlossen)
        if (!dir) return on(p);
        // Wände längs der Linie (die zweite Wand der Kernseite) bleiben, wo sie sind
        if (Math.abs(tg.onX ? dir.x : dir.y) < 0.3) return null;
        for (const e of [A0, B0]) if (Math.hypot(p.x - e.x, p.y - e.y) < 0.2) return on(p);
        const lo0 = tg.onX ? Math.min(A0.y, B0.y) : Math.min(A0.x, B0.x);
        const hi0 = tg.onX ? Math.max(A0.y, B0.y) : Math.max(A0.x, B0.x);
        const al = tg.onX ? p.y : p.x;
        const off = tg.onX ? p.x : p.y;
        if (al < lo0 - 0.06 || al > hi0 + 0.06 || hi0 - lo0 < 1e-6) return null;
        const t = (al - (tg.onX ? A0.y : A0.x)) / ((tg.onX ? B0.y : B0.x) - (tg.onX ? A0.y : A0.x));
        const ax = (tg.onX ? A0.x : A0.y) + t * ((tg.onX ? B0.x : B0.y) - (tg.onX ? A0.x : A0.y));
        // anschließende Wände enden an der Seite der alten Wand (halbe Stärke neben der Achse); Wände längs der Linie bleiben
        if (Math.abs(off - ax) > pw.thickness / 2 + 0.05) return null;
        const dn = tg.onX ? dir.x : dir.y;
        if (Math.abs(dn) < 0.3) return null;
        const sft = (tg.c - off) / dn;
        return { x: p.x + dir.x * sft, y: p.y + dir.y * sft };
      };
      const shiftA = new Map<string, number>();
      const walls = md.walls.map((w) => {
        const A = lo(w.a), B = lo(w.b);
        const self = w.id === tg.id;
        const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        const dir = self ? null : { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
        const nA = move(A, dir), nB = move(B, dir);
        if (!nA && !nB && !self) return w;
        if (nA && dir) shiftA.set(w.id, -((nA.x - A.x) * dir.x + (nA.y - A.y) * dir.y));
        return { ...w, a: nA ? back(nA) : w.a, b: nB ? back(nB) : w.b, ...(self ? { thickness: tg.thickness, kind: tg.kind } : {}) };
      });
      // Öffnungen behalten ihre Lage: t zählt ab dem Wandanfang
      const keep = <O extends { wallId: string; t: number }>(o: O): O => {
        const d = shiftA.get(o.wallId);
        return d ? { ...o, t: Math.round((o.t + d) * 1000) / 1000 } : o;
      };
      const next: FloorPlanModelDTO = { ...md, walls, doors: md.doors.map(keep), windows: md.windows.map(keep) };
      return modelClosureIssues(next, md0).length ? md : next;
    };
    let md = md0;
    const geoOf = (m: FloorPlanModelDTO) => m.walls.map((w) => ({ w, A: lo(w.a), B: lo(w.b) }));
    // Flanke des Fünfspänners: die Trennwand auf x = 0 beginnt an der Kernecke
    const partyX = (g: { A: P; B: P }): boolean => Math.max(Math.abs(g.A.x), Math.abs(g.B.x)) < 0.3 && Math.min(g.A.y, g.B.y) > (arm.flank ? -0.3 : arm.coreDepth - 0.3);
    const partyY = (g: { A: P; B: P }): boolean => Math.max(Math.abs(g.A.y), Math.abs(g.B.y)) < 0.3 && Math.min(g.A.x, g.B.x) > arm.coreLen - 0.3;
    // Kernseite x = coreLen (y bis coreDepth) bzw. y = coreDepth (x bis coreLen)
    const coreX = (g: { A: P; B: P }): boolean => !arm.flank && Math.abs(g.A.x - arm.coreLen) < 0.3 && Math.abs(g.B.x - arm.coreLen) < 0.3 && Math.max(g.A.y, g.B.y) < arm.coreDepth + 0.3;
    const coreY = (g: { A: P; B: P }): boolean => (arm.flank ? Math.abs(g.A.y) < 0.3 && Math.abs(g.B.y) < 0.3 && Math.max(g.A.x, g.B.x) < arm.coreLen + 0.3 : Math.abs(g.A.y - arm.coreDepth) < 0.3 && Math.abs(g.B.y - arm.coreDepth) < 0.3 && Math.max(g.A.x, g.B.x) < arm.coreLen + 0.3);
    const len = (g: { A: P; B: P }): number => Math.hypot(g.B.x - g.A.x, g.B.y - g.A.y);
    // Flanke: die Plattenwand auf y = 0 läuft über Kernseite und Trennwand; an der Kernecke teilen
    if (arm.flank)
      md = splitModelWallsAt(md, arm.coreLen, (q) => toFrame(f, q).x, (a, b) => {
        const A = toFrame(f, a), B = toFrame(f, b);
        return Math.max(Math.abs(A.y), Math.abs(B.y)) < 0.3 && Math.min(Math.abs(A.x - arm.coreLen), Math.abs(B.x - arm.coreLen)) > 0.15;
      });
    // 1. Trennwände
    for (const g of geoOf(md).filter((x) => x.w.kind === 'aussen' && len(x) > 0.1 && (partyX(x) || partyY(x)))) {
      const next = snap(md, { id: g.w.id, onX: partyX(g), c: 0, thickness: PARTY_WALL, kind: 'aussen' });
      // nicht geschlossen: wenigstens die Stärke bis an die Trennlinie kürzen
      const d = partyX(g) ? Math.min(Math.abs(g.A.x), Math.abs(g.B.x)) : Math.min(Math.abs(g.A.y), Math.abs(g.B.y));
      md = next !== md ? next : { ...md, walls: md.walls.map((w) => (w.id === g.w.id ? { ...w, thickness: Math.round(Math.max(0.12, Math.min(w.thickness, 2 * d)) * 1000) / 1000 } : w)) };
    }
    // 2. Kernwände: je Kernseite bleibt die durchlaufende Wand der Platte (bei allen Wohnungen an derselben Stelle) als Kernwand;
    // die Kernwand der Türseite daneben wird zur Linie ohne Stärke, ihre Tür sitzt danach in der bleibenden Wand
    for (const vert of [true, false]) {
      const side = geoOf(md).filter((x) => x.w.thickness > 0 && len(x) > 0.1 && (x.w.kind === 'aussen' || x.w.kind === 'kern') && (vert ? coreX(x) : coreY(x)));
      const ring = side.filter((x) => x.w.kind === 'aussen');
      const keepers = ring.length ? ring : side;
      const twins = side.filter((x) => !keepers.includes(x));
      if (twins.length) {
        const ids = new Set(twins.map((x) => x.w.id));
        const along = (p: P): number => (vert ? p.y : p.x);
        const rehome = <O extends { wallId: string; t: number }>(o: O): O | null => {
          if (!ids.has(o.wallId)) return o;
          const tw = twins.find((x) => x.w.id === o.wallId)!;
          const L = len(tw) || 1;
          const c = { x: tw.A.x + ((tw.B.x - tw.A.x) * o.t) / L, y: tw.A.y + ((tw.B.y - tw.A.y) * o.t) / L };
          const kp = keepers.find((x) => along(c) > Math.min(along(x.A), along(x.B)) && along(c) < Math.max(along(x.A), along(x.B)));
          return kp ? { ...o, wallId: kp.w.id, t: Math.round(Math.abs(along(c) - along(kp.A)) * 1000) / 1000 } : null;
        };
        const doors = md.doors.map(rehome);
        const windows = md.windows.map(rehome);
        if (doors.every(Boolean) && windows.every(Boolean)) {
          const next: FloorPlanModelDTO = { ...md, doors: doors as typeof md.doors, windows: windows as typeof md.windows, walls: md.walls.map((w) => (ids.has(w.id) ? { ...w, kind: 'virtuell' as const, thickness: 0 } : w)) };
          if (!modelClosureIssues(next, md0).length) md = next;
        }
      }
      for (const g of keepers) {
        // Flanke: Kernwand mittig auf der Kernlinie wie die Trennwand, in die sie gerade übergeht (beide 25 cm, bündig)
        const tg: Target = { id: g.w.id, onX: vert, c: arm.flank ? 0 : (vert ? arm.coreLen : arm.coreDepth) + CORE_AXIS, thickness: CORE_WALL_T, kind: 'kern' };
        const next = snap(md, tg);
        md = next !== md ? next : { ...md, walls: md.walls.map((w) => (w.id === g.w.id ? { ...w, thickness: CORE_WALL_T, kind: 'kern' as const } : w)) };
      }
    }
    const used = new Set([...md.doors, ...md.windows].map((o) => o.wallId));
    // 3. Kernwand der Platte an der Trennlinie (Rechteckplatte): dort steht die Trennwand
    for (const g of geoOf(md).filter((x) => x.w.kind === 'kern' && x.w.thickness > 0 && !used.has(x.w.id) && (partyX(x) || partyY(x)))) {
      const next: FloorPlanModelDTO = { ...md, walls: md.walls.map((w) => (w.id === g.w.id ? { ...w, kind: 'virtuell' as const, thickness: 0 } : w)) };
      if (!modelClosureIssues(next, md0).length) md = next;
    }
    // 4. Fassadenwände (Nutzer 12.12.2026: „verzogene Außenwände, Versätze in den Wänden“): die gesetzte Platte bringt ihre Außenwand
    // schräg neben die Fassade (Sehne zwischen den abgebildeten Wandenden). Jede Außenwand längs einer Fassadenkante kommt mit ihrer
    // Achse auf die Parallele WALL / 2 hinter der Kante, Stärke WALL; anschließende Wände gehen in ihrer eigenen Richtung mit.
    const n = local.length;
    const facades: { p: P; q: P; Q: P; D: P }[] = [];
    for (let i = 0; i < n; i++) {
      const p = local[i]!, q = local[(i + 1) % n]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 0.2 || innerEdge(arm, p, q)) continue;
      const nr = inwardNormal(local, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, false);
      facades.push({ p, q, Q: { x: p.x + (nr.x * WALL) / 2, y: p.y + (nr.y * WALL) / 2 }, D: { x: (q.x - p.x) / L, y: (q.y - p.y) / L } });
    }
    const cross = (u: P, v: P): number => u.x * v.y - u.y * v.x;
    const snapLine = (md1: FloorPlanModelDTO, id: string, Q: P, D: P, thick = WALL): FloorPlanModelDTO => {
      const pw = md1.walls.find((w) => w.id === id);
      if (!pw) return md1;
      const A0 = lo(pw.a), B0 = lo(pw.b);
      const L0 = Math.hypot(B0.x - A0.x, B0.y - A0.y) || 1;
      const d0 = { x: (B0.x - A0.x) / L0, y: (B0.y - A0.y) / L0 };
      const on = (p: P): P => { const t = (p.x - Q.x) * D.x + (p.y - Q.y) * D.y; return { x: Q.x + D.x * t, y: Q.y + D.y * t }; };
      const slide = (p: P, dir: P): P | null => {
        const c = cross(dir, D);
        if (Math.abs(c) < 0.3) return null;
        const sft = cross({ x: Q.x - p.x, y: Q.y - p.y }, D) / c;
        return Math.abs(sft) > 2 ? null : { x: p.x + dir.x * sft, y: p.y + dir.y * sft };
      };
      const ends: (P | null)[] = [null, null];
      const shiftA = new Map<string, number>();
      const walls = md1.walls.map((w) => {
        if (w.id === id) return w;
        const A = lo(w.a), B = lo(w.b);
        const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        const dir = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
        const mv = (p: P): P | null => {
          const e = Math.hypot(p.x - A0.x, p.y - A0.y) < 0.2 ? 0 : Math.hypot(p.x - B0.x, p.y - B0.y) < 0.2 ? 1 : -1;
          const al = (p.x - A0.x) * d0.x + (p.y - A0.y) * d0.y;
          const off = Math.abs(cross({ x: p.x - A0.x, y: p.y - A0.y }, d0));
          if (e < 0 && (al < -0.06 || al > L0 + 0.06 || off > pw.thickness / 2 + 0.05)) return null;
          const np = slide(p, dir);
          if (np && e >= 0 && w.thickness > 0 && w.kind !== 'innen') ends[e] = np;
          return np;
        };
        const nA = mv(A), nB = mv(B);
        if (!nA && !nB) return w;
        if (nA) shiftA.set(w.id, -((nA.x - A.x) * dir.x + (nA.y - A.y) * dir.y));
        return { ...w, a: nA ? back(nA) : w.a, b: nB ? back(nB) : w.b };
      });
      const nA = ends[0] ?? on(A0), nB = ends[1] ?? on(B0);
      shiftA.set(id, -((nA.x - A0.x) * d0.x + (nA.y - A0.y) * d0.y));
      const walls2 = walls.map((w) => (w.id === id ? { ...w, a: back(nA), b: back(nB), thickness: thick } : w));
      const keep = <O extends { wallId: string; t: number }>(o: O): O => {
        const d = shiftA.get(o.wallId);
        return d ? { ...o, t: Math.round((o.t + d) * 1000) / 1000 } : o;
      };
      const next: FloorPlanModelDTO = { ...md1, walls: walls2, doors: md1.doors.map(keep), windows: md1.windows.map(keep) };
      return modelClosureIssues(next, md0).length ? md1 : next;
    };
    // 3b. abgeknickte Trennwände: Wand auf die echte Trennlinie (Achse darauf, Stärke PARTY_WALL)
    const bentSeg = (g: { A: P; B: P }): P[] | undefined =>
      arm.partyLocal?.find(([s0, s1]) => {
        const D = { x: s1!.x - s0!.x, y: s1!.y - s0!.y };
        const Ls = Math.hypot(D.x, D.y) || 1;
        const off = (p: P) => Math.abs(cross({ x: p.x - s0!.x, y: p.y - s0!.y }, D)) / Ls;
        const t = (p: P) => ((p.x - s0!.x) * D.x + (p.y - s0!.y) * D.y) / Ls;
        const dg = { x: g.B.x - g.A.x, y: g.B.y - g.A.y };
        const par = Math.abs(cross(dg, D)) / ((Math.hypot(dg.x, dg.y) || 1) * Ls) < 0.2;
        return par && off(g.A) < 0.45 && off(g.B) < 0.45 && Math.min(t(g.A), t(g.B)) > -0.6 && Math.max(t(g.A), t(g.B)) < Ls + 0.6;
      });
    for (const g of geoOf(md)) {
      if (g.w.kind !== 'aussen' || !(g.w.thickness > 0) || len(g) < 0.1) continue;
      const sg = bentSeg(g);
      if (!sg) continue;
      const Ls = Math.hypot(sg[1]!.x - sg[0]!.x, sg[1]!.y - sg[0]!.y) || 1;
      md = snapLine(md, g.w.id, sg[0]!, { x: (sg[1]!.x - sg[0]!.x) / Ls, y: (sg[1]!.y - sg[0]!.y) / Ls }, PARTY_WALL);
    }
    // Streifen: Wandenden bis 0,4 m neben dem Knick der Trennwand auf den Knick (Fünfeck schief: die Badwand endete knapp über dem Knick
    // und traf den schrägen Teil spitz, 64°)
    if (arm.rightWall && arm.partyLocal?.length && !fb)
      for (const [s0, s1] of arm.partyLocal) {
        const K = s0!.y <= s1!.y ? s0! : s1!;
        if (K.y < 0.3) continue;
        for (const g of geoOf(md)) {
          if (g.w.kind === 'aussen' || !(g.w.thickness > 0) || len(g) < 0.8) continue;
          const dA = Math.hypot(g.A.x - K.x, g.A.y - K.y), dB = Math.hypot(g.B.x - K.x, g.B.y - K.y);
          const E = dA <= dB ? g.A : g.B;
          const dE = Math.min(dA, dB);
          if (dE < 0.01 || dE > 0.4) continue;
          const shift = new Map<string, number>();
          const walls = md.walls.map((w) => {
            const A = lo(w.a), B = lo(w.b);
            const atA = Math.hypot(A.x - E.x, A.y - E.y) < 0.02, atB = Math.hypot(B.x - E.x, B.y - E.y) < 0.02;
            if (!atA && !atB) return w;
            if (atA) { const L = Math.hypot(B.x - A.x, B.y - A.y) || 1; shift.set(w.id, -((K.x - A.x) * (B.x - A.x) + (K.y - A.y) * (B.y - A.y)) / L); }
            return { ...w, a: atA ? back(K) : w.a, b: atB ? back(K) : w.b };
          });
          const keep = <O extends { wallId: string; t: number }>(o: O): O => (shift.has(o.wallId) ? { ...o, t: Math.round((o.t + shift.get(o.wallId)!) * 1000) / 1000 } : o);
          const next: FloorPlanModelDTO = { ...md, walls, doors: md.doors.map(keep), windows: md.windows.map(keep) };
          if (!modelClosureIssues(next, md0).length) md = next;
        }
      }
    for (const g of geoOf(md)) {
      if (g.w.kind !== 'aussen' || !(g.w.thickness > 0) || len(g) < 0.1 || partyX(g) || partyY(g) || bentSeg(g)) continue;
      const d = { x: (g.B.x - g.A.x) / len(g), y: (g.B.y - g.A.y) / len(g) };
      const mid = { x: (g.A.x + g.B.x) / 2, y: (g.A.y + g.B.y) / 2 };
      // die Fassadenkante, an der die Wand liegt: die nächste (größter Abstand ihrer Enden am kleinsten); auch eine Wand, die als
      // Sehne bis 1,5 m schräg neben der Kante steht (Nutzer 12.12.2026: Versatz in der Außenwand)
      const fit = facades
        .map((fa) => {
          const dist = (p: P): number => Math.abs(cross({ x: p.x - fa.p.x, y: p.y - fa.p.y }, fa.D));
          const t = (mid.x - fa.p.x) * fa.D.x + (mid.y - fa.p.y) * fa.D.y;
          const okT = t > -0.3 && t < Math.hypot(fa.q.x - fa.p.x, fa.q.y - fa.p.y) + 0.3;
          return { fa, far: okT && Math.abs(cross(d, fa.D)) < 0.5 ? Math.max(dist(g.A), dist(g.B)) : Infinity };
        })
        .sort((x, y) => x.far - y.far)[0];
      const fc = fit && fit.far < 1.5 ? fit.fa : undefined;
      if (fc) md = snapLine(md, g.w.id, fc.Q, fc.D);
    }
    // 5. Innenwände treffen die Fassade rechtwinklig (Dok. 69 §19: keine spitzen Raumecken): eine Innenwand, die schräg auf der
    // Fassade endet, knickt KINK vor ihr ab und läuft das letzte Stück senkrecht zur Fassade – als eigenes Wandstück im Modell,
    // damit Zeichnung und Raumumriss dieselbe Wand zeigen
    const KINK = 0.8;
    for (const fa of facades) {
      const eLen = Math.hypot(fa.q.x - fa.p.x, fa.q.y - fa.p.y);
      const hOf = (p: P): number => cross({ x: p.x - fa.Q.x, y: p.y - fa.Q.y }, fa.D);
      for (const g of geoOf(md)) {
        if (g.w.kind !== 'innen' || !(g.w.thickness > 0)) continue;
        for (const [E, O] of [[g.A, g.B], [g.B, g.A]] as [P, P][]) {
          const al = (E.x - fa.p.x) * fa.D.x + (E.y - fa.p.y) * fa.D.y;
          if (Math.abs(hOf(E)) > 0.03 || al < 0.2 || al > eLen - 0.2) continue;
          const L = len(g);
          const sinA = Math.abs(cross({ x: (O.x - E.x) / L, y: (O.y - E.y) / L }, fa.D));
          if (sinA > 0.94 || sinA < 0.5 || KINK / sinA > L - 0.4) continue;
          const col = Math.sign(hOf(O)) * KINK;
          const same = (p: P, q: P): boolean => {
            const a2 = toFrame(f, p), b2 = toFrame(f, q);
            return Math.hypot(a2.x - g.A.x, a2.y - g.A.y) < 2e-3 && Math.hypot(b2.x - g.B.x, b2.y - g.B.y) < 2e-3;
          };
          const cut = splitModelWallsAt(md, col, (p) => hOf(toFrame(f, p)), same);
          if (cut === md) continue;
          const piece = cut.walls.find((w) => {
            if (!(w.id === g.w.id || w.id.startsWith(`${g.w.id}k`))) return false;
            const A2 = lo(w.a), B2 = lo(w.b);
            return Math.hypot(A2.x - E.x, A2.y - E.y) < 2e-3 || Math.hypot(B2.x - E.x, B2.y - E.y) < 2e-3;
          });
          if (!piece || [...cut.doors, ...cut.windows].some((o) => o.wallId === piece.id)) continue;
          const atA = Math.hypot(lo(piece.a).x - E.x, lo(piece.a).y - E.y) < 2e-3;
          const K = lo(atA ? piece.b : piece.a);
          const tK = (K.x - fa.Q.x) * fa.D.x + (K.y - fa.Q.y) * fa.D.y;
          const foot = back({ x: fa.Q.x + fa.D.x * tK, y: fa.Q.y + fa.D.y * tK });
          const next: FloorPlanModelDTO = { ...cut, walls: cut.walls.map((w) => (w.id === piece.id ? { ...w, ...(atA ? { a: foot } : { b: foot }) } : w)) };
          if (!modelClosureIssues(next, md0).length) md = next;
          break;
        }
      }
    }
    // 6. gefaltete Fassadenwände (abgeknickte Trennwände: an der Spitze läuft die abgebildete Außenwand ein Stück zurück): Außenwände
    // auf derselben Linie, die sich überdecken, werden eine Wand über die ganze Länge; Öffnungen ziehen auf sie um
    md = mergeFoldedRuns(md, lo, back, md0);
    return md;
  });
  // kurze Innenwände zwischen zwei parallelen Wänden, die sie nach dem Setzen schräg treffen, rechtwinklig stellen (Fünfeck Ø 34
  // 16.12.2026: WC als Parallelogramm, 65° an Fassade und Diele)
  out.model = ((out.model as FloorPlanModelDTO[] | undefined) ?? []).map(squareBetweenParallels);
  // spitze Raumecken an der Vielecksecke (Sechseck 16.12.2026: Trennwand trifft die Ecke, 60° in beiden Wohnungen): kurze Wand
  // rechtwinklig auf die Fassade vor der Spitze
  out.model = ((out.model as FloorPlanModelDTO[] | undefined) ?? []).map((md) => chamferAcute(md, (out.outline as P[] | undefined) ?? frame.fanArm.polygon));
  // Räume und Zeichnung folgen dem Modell (eine Quelle): Raumumrisse = Flächen zwischen den Wandkörpern; Wandflächen der Zeichnung
  // ohne Bauteilverweis entfallen bis auf die Schachtwände des Aufzugs – das Web zeichnet die Wände aus dem Modell, die verzogenen
  // Flächen der gesetzten Platte lagen sonst versetzt daneben
  const models = (out.model as FloorPlanModelDTO[] | undefined) ?? [];
  if (!models.length || models.some((m) => m.skew?.rectified)) return;
  // Balkone: Rechteck an ihrer Fassadenwand (Nutzer 12.12.2026: Balkon als Dreieck über die Gebäudeecke) – ganz auf der Wand,
  // Seiten senkrecht zur Fassade, nach außen
  const outline = (out.outline as P[] | undefined) ?? [];
  const balconyRings: P[][] = [];
  out.model = models.map((md) => ({
    ...md,
    balconies: md.balconies.map((bc) => {
      const w = md.walls.find((x) => x.id === bc.facadeWallId);
      if (!w) return bc;
      const A = modelToBuilding(md.frame, w.a), B = modelToBuilding(md.frame, w.b);
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      if (L < 0.5) return bc;
      const d = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
      const width = Math.min(bc.width, L);
      const t = Math.max(width / 2, Math.min(L - width / 2, bc.t));
      const mk = (sgn: number): P[] => {
        const nl = { x: -d.y * sgn, y: d.x * sgn };
        const o = Math.abs(bc.offset);
        const at = (al: number, dp: number): P => ({ x: Math.round((A.x + d.x * al + nl.x * (o + dp)) * 1000) / 1000, y: Math.round((A.y + d.y * al + nl.y * (o + dp)) * 1000) / 1000 });
        return [at(t - width / 2, 0), at(t + width / 2, 0), at(t + width / 2, bc.depth), at(t - width / 2, bc.depth)];
      };
      const far = (r: P[]): P => ({ x: (r[2]!.x + r[3]!.x) / 2, y: (r[2]!.y + r[3]!.y) / 2 });
      const s0 = Math.sign(bc.offset) || 1;
      const sgn = outline.length >= 3 && inside(far(mk(s0)), outline) ? -s0 : s0;
      balconyRings.push(mk(sgn));
      return { ...bc, t: Math.round(t * 1000) / 1000, width: Math.round(width * 1000) / 1000, offset: Math.abs(bc.offset) * sgn };
    }),
  }));
  const fs = ((out.units as { freisitze?: { kind?: string; polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => u.freisitze ?? []).filter((x) => x.kind === 'balcony');
  if (fs.length === balconyRings.length) fs.forEach((x, i) => { x.polygon = balconyRings[i]!; });
  out.drawing = ((out.drawing as { s: string; k: string; p: P[]; e?: string }[] | undefined) ?? []).filter((it) => !(it.k === 'poly' && it.s.startsWith('wall') && !it.e && !LIFT_WALLS.has(it)));
  // Aufzugswände schließen an die Kernwände an (Nutzer 12.12.2026): die Schachtwand endet am lichten Schacht, die Kernwand des
  // Modells steht dahinter – jedes Wandende läuft bis auf die Achse der Wand, auf die es zeigt (höchstens LIFT_JOIN weit). Zeigt
  // das Ende auf die Kernwand einer Nachbarwohnung (nicht in diesem Modell), gilt der Abstand der übrigen Enden.
  const LIFT_JOIN = 0.6;
  const bodies = ((out.model as FloorPlanModelDTO[] | undefined) ?? []).flatMap((md) =>
    md.walls.filter((w) => w.thickness > 0 && (w.kind === 'kern' || w.kind === 'aussen')).map((w) => ({ A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) })),
  );
  const coreRing = (frame.fanArm.core ?? []) as P[];
  const ringSegs = coreRing.map((p0, i) => ({ A: p0, B: coreRing[(i + 1) % coreRing.length]! }));
  /** Weg von m in Richtung n bis zur nächsten etwa quer stehenden Strecke (höchstens max) */
  const reach = (m: P, n: P, segs: { A: P; B: P }[], max: number): number | null => {
    let best: number | null = null;
    for (const { A, B } of segs) {
      const d = { x: B.x - A.x, y: B.y - A.y };
      const den = n.x * d.y - n.y * d.x;
      const Lw = Math.hypot(d.x, d.y);
      if (Lw < 0.05 || Math.abs(den) < 0.7 * Lw) continue;
      const sx = A.x - m.x, sy = A.y - m.y;
      const sRay = (sx * d.y - sy * d.x) / den;
      const tW = (sx * n.y - sy * n.x) / den;
      if (sRay < -0.05 || sRay > max || tW < -0.2 / Lw || tW > 1 + 0.2 / Lw) continue;
      if (best == null || sRay < best) best = sRay;
    }
    return best;
  };
  const ends: { it: { p: P[] }; i: number; n: P; s: number | null; r: number | null }[] = [];
  for (const it of out.drawing as { s: string; k: string; p: P[] }[]) {
    if (!LIFT_WALLS.has(it) || it.p.length !== 4) continue;
    const c = { x: (it.p[0]!.x + it.p[2]!.x) / 2, y: (it.p[0]!.y + it.p[2]!.y) / 2 };
    for (let i = 0; i < 4; i++) {
      const p = it.p[i]!, q = it.p[(i + 1) % 4]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 0.02 || L > LIFT_WALL_T + 0.01) continue;
      const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      let n = { x: (q.y - p.y) / L, y: -(q.x - p.x) / L };
      if ((m.x - c.x) * n.x + (m.y - c.y) * n.y < 0) n = { x: -n.x, y: -n.y };
      ends.push({ it, i, n, s: reach(m, n, bodies, LIFT_JOIN), r: reach(m, n, ringSegs, 0.35) });
    }
  }
  // Abstand Kernumriss → Wandachse, wie er an den Enden mit eigener Kernwand gemessen ist (sonst halbe Kernwand hinter dem Umriss)
  const known = ends.filter((e) => e.s != null && e.r != null).map((e) => e.s! - e.r!).sort((x, y) => x - y);
  const behind = known.length ? known[known.length >> 1]! : 0.225;
  for (const e of ends) {
    const p = e.it.p[e.i]!, q = e.it.p[(e.i + 1) % 4]!;
    const s = e.s ?? (e.r != null ? e.r + behind : null);
    if (s == null || s < 0.005) continue;
    e.it.p[e.i] = { x: p.x + e.n.x * s, y: p.y + e.n.y * s };
    e.it.p[(e.i + 1) % 4] = { x: q.x + e.n.x * s, y: q.y + e.n.y * s };
  }
}

/** Spielraum der Rechtwinkelstellung (squareBetweenParallels): Abweichung von der Senkrechten in Grad, höchste Wandlänge (m) */
const SQUARE_MIN_DEG = 8;
const SQUARE_MAX_DEG = 35;
const SQUARE_MAX_LEN = 5;

/**
 * Innenwand, deren beide Enden stumpf (T-Stoß) an zwei zueinander parallelen Wänden liegen und diese schräg treffen (8°–35° neben
 * der Senkrechten): um ihre Mitte senkrecht zu den beiden stellen, die Enden bleiben im selben Abstand zu deren Achsen. Nur, wenn
 * keine weitere Wand an ihr endet, die Enden auf ihren Wänden bleiben, Öffnungen Platz behalten und das Modell geschlossen bleibt.
 */
function squareBetweenParallels(md0: FloorPlanModelDTO): FloorPlanModelDTO {
  const fr = md0.frame;
  const k = 1000 / 100000;
  const ux = (fr.ox.x - fr.o.x) * k, uy = (fr.ox.y - fr.o.y) * k, vx = (fr.oy.x - fr.o.x) * k, vy = (fr.oy.y - fr.o.y) * k;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-9) return md0;
  const back = (w: P): [number, number] => {
    const dx = w.x - fr.o.x, dy = w.y - fr.o.y;
    return [Math.round(((dx * vy - dy * vx) / det) * 1e4) / 1e4, Math.round(((dy * ux - dx * uy) / det) * 1e4) / 1e4];
  };
  const base = modelClosureIssues(md0).length;
  let md = md0;
  const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
  const dot = (a: P, b: P): number => a.x * b.x + a.y * b.y;
  const crs = (a: P, b: P): number => a.x * b.y - a.y * b.x;
  // zuerst Wände an der Fassade (sie geben die Richtung vor: WC zwischen Fassade und Diele, Fünfeck Ø 34), danach die übrigen
  for (const pass of [0, 1])
  for (let i = 0; i < md.walls.length; i++) {
    const w = md.walls[i]!;
    if (w.kind !== 'innen' || !(w.thickness > 0)) continue;
    const segs = md.walls.map((x) => ({ a: modelToBuilding(md.frame, x.a), b: modelToBuilding(md.frame, x.b), t: x.thickness }));
    const S = segs[i]!;
    const L = Math.hypot(S.b.x - S.a.x, S.b.y - S.a.y);
    if (L < 0.4 || L > SQUARE_MAX_LEN) continue;
    const e = { x: (S.b.x - S.a.x) / L, y: (S.b.y - S.a.y) / L };
    // Wand j, an deren Achse das Ende E stumpf anliegt (Fußpunkt im Inneren von j)
    const hostOf = (E: P): number => {
      let best = -1, bd = Infinity;
      segs.forEach((o, j) => {
        if (j === i || !(o.t > 0)) return;
        const Lj = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        if (Lj < 0.3) return;
        const dj = { x: (o.b.x - o.a.x) / Lj, y: (o.b.y - o.a.y) / Lj };
        const tq = dot(sub(E, o.a), dj);
        // T-Stoß im Inneren von j oder Ecke an einem Ende von j (das Ende von j geht dann mit)
        if (tq < -0.03 || tq > Lj + 0.03) return;
        const d = Math.abs(crs(dj, sub(E, o.a)));
        if (d <= o.t / 2 + S.t / 2 + 0.02 && d < bd) (bd = d), (best = j);
      });
      return best;
    };
    const ha = hostOf(S.a), hb = hostOf(S.b);
    if (ha < 0 || hb < 0 || ha === hb) continue;
    if ((md.walls[ha]!.kind === 'aussen' || md.walls[hb]!.kind === 'aussen') !== (pass === 0)) continue;
    const dirOf = (j: number): P => { const o = segs[j]!; const Lj = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y); return { x: (o.b.x - o.a.x) / Lj, y: (o.b.y - o.a.y) / Lj }; };
    const da = dirOf(ha), db = dirOf(hb);
    if (Math.abs(crs(da, db)) > Math.sin((4 * Math.PI) / 180)) continue;
    const dev = (Math.asin(Math.min(1, Math.abs(dot(e, da)))) * 180) / Math.PI;
    if (dev < SQUARE_MIN_DEG || dev > SQUARE_MAX_DEG) continue;
    // keine weitere Wand an dieser Wand (an ihren Enden oder auf ihr); virtuelle Wände (offener Übergang, Fünfeck Ø 34: Wohnküche/Diele)
    // an einem ihrer Enden gehen mit
    const near = (q: P, E: P): boolean => Math.hypot(q.x - E.x, q.y - E.y) < 0.02;
    const drag: { j: number; end: 'a' | 'b'; at: 'a' | 'b' }[] = [];
    const touches = segs.some((o, j) => j !== i && j !== ha && j !== hb && (['a', 'b'] as const).some((oe) => {
      const q = o[oe];
      const tq = dot(sub(q, S.a), e);
      if (!(tq > -0.03 && tq < L + 0.03 && Math.abs(crs(e, sub(q, S.a))) < S.t / 2 + 0.03)) return false;
      if (!(o.t > 0) && (near(q, S.a) || near(q, S.b))) { drag.push({ j, end: oe, at: near(q, S.a) ? 'a' : 'b' }); return false; }
      return true;
    }));
    if (touches) continue;
    const n = { x: -da.y, y: da.x };
    const m = { x: (S.a.x + S.b.x) / 2, y: (S.a.y + S.b.y) / 2 };
    const sg = dot(n, e) >= 0 ? 1 : -1;
    const nn = { x: n.x * sg, y: n.y * sg };
    // Ende auf der Geraden m + s·nn im alten Abstand zur Achse der Wand j
    const onHost = (j: number, E: P): P | null => {
      const o = segs[j]!;
      const dj = dirOf(j);
      const off = crs(dj, sub(E, o.a));
      const den = crs(dj, nn);
      if (Math.abs(den) < 1e-9) return null;
      const s0 = (off - crs(dj, sub(m, o.a))) / den;
      const Q = { x: m.x + nn.x * s0, y: m.y + nn.y * s0 };
      const Lj = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
      const tq = dot(sub(Q, o.a), dj);
      const t0 = dot(sub(E, o.a), dj);
      const atA = t0 < 0.05, atB = t0 > Lj - 0.05;
      if (!atA && !atB && (tq < 0.1 || tq > Lj - 0.1)) return null;
      if ((atA && tq > Lj - 0.4) || (atB && tq < 0.4) || Math.hypot(Q.x - E.x, Q.y - E.y) > 1.5) return null;
      // Öffnungen in der Wand j behalten ihren Platz
      const hostId = md.walls[j]!.id;
      const ops = [...md.doors, ...md.windows, ...(md.openings ?? [])].filter((x) => x.wallId === hostId);
      if (ops.some((x) => Math.abs(x.t - tq) < x.width / 2 + S.t / 2 + 0.05)) return null;
      if (atA || atB) hostEnds.push({ j, end: atA ? 'a' : 'b', q: { x: o.a.x + dj.x * tq, y: o.a.y + dj.y * tq } });
      return Q;
    };
    const hostEnds: { j: number; end: 'a' | 'b'; q: P }[] = [];
    const Na = onHost(ha, S.a), Nb = onHost(hb, S.b);
    if (!Na || !Nb) continue;
    const L2 = Math.hypot(Nb.x - Na.x, Nb.y - Na.y);
    if (L2 < 0.4) continue;
    const fit = <T extends { wallId: string; t: number; width: number }>(x: T): T | null => {
      if (x.wallId !== w.id) return x;
      const t = Math.max(x.width / 2 + 0.05, Math.min(L2 - x.width / 2 - 0.05, (x.t / L) * L2));
      return t - x.width / 2 < 0 || t + x.width / 2 > L2 ? null : { ...x, t: Math.round(t * 1000) / 1000 };
    };
    const doors = md.doors.map(fit), windows = md.windows.map(fit), openings = md.openings?.map(fit);
    if (doors.includes(null) || windows.includes(null) || openings?.includes(null)) continue;
    const next: FloorPlanModelDTO = {
      ...md,
      walls: md.walls.map((x, j) => {
        if (j === i) return { ...x, a: back(Na), b: back(Nb) };
        const dg = drag.filter((h) => h.j === j);
        if (dg.length) return dg.reduce((y, h) => ({ ...y, [h.end]: back(h.at === 'a' ? Na : Nb) }), x);
        const he = hostEnds.filter((h) => h.j === j);
        return he.length ? he.reduce((y, h) => ({ ...y, [h.end]: back(h.q) }), x) : x;
      }),
      doors: doors as FloorPlanModelDTO['doors'],
      windows: windows as FloorPlanModelDTO['windows'],
      ...(openings ? { openings: openings as NonNullable<FloorPlanModelDTO['openings']> } : {}),
    };
    if (modelClosureIssues(next).length <= base) md = next;
  }
  return md;
}

/** Abschluss spitzer Raumecken (chamferAcute): Ecken unter CHAMFER_DEG, Abstand der neuen Wand von der Spitze längs der Fassade (m) */
const CHAMFER_DEG = 65;
const CHAMFER_AT = 0.4;
const CHAMFER_T = 0.1;

/**
 * Raumecke unter CHAMFER_DEG zwischen zwei Wänden mit Stärke: eine Innenwand rechtwinklig auf die Kante an der Fassade (sonst die
 * längere), CHAMFER_AT vor der Spitze. Der Raum bekommt dort 90° und 180° − θ; der Zwickel bleibt Wandkörper bzw. kleiner Hohlraum.
 * Nur, wenn das Modell danach geschlossen bleibt.
 */
function chamferAcute(md0: FloorPlanModelDTO, outline: P[], cuts?: P[][]): FloorPlanModelDTO {
  const fr = md0.frame;
  const k = 1000 / 100000;
  const ux = (fr.ox.x - fr.o.x) * k, uy = (fr.ox.y - fr.o.y) * k, vx = (fr.oy.x - fr.o.x) * k, vy = (fr.oy.y - fr.o.y) * k;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-9) return md0;
  const back = (w: P): [number, number] => {
    const dx = w.x - fr.o.x, dy = w.y - fr.o.y;
    return [Math.round(((dx * vy - dy * vx) / det) * 1e4) / 1e4, Math.round(((dy * ux - dx * uy) / det) * 1e4) / 1e4];
  };
  const rings = modelRoomRings(md0, 0.005);
  const base = modelClosureIssues(md0).length;
  const segs = md0.walls.map((x) => ({ a: modelToBuilding(md0.frame, x.a), b: modelToBuilding(md0.frame, x.b), t: x.thickness }));
  const dSeg = (q: P, a: P, b: P): number => {
    const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2));
    return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
  };
  // Stärke der Wand an einer Raumkante (Mitte der Kante, halbe Stärke + 3 cm)
  const wallAt = (q: P): number => segs.reduce((m, o) => (o.t > 0 && Math.abs(dSeg(q, o.a, o.b) - o.t / 2) < 0.04 ? Math.max(m, o.t) : m), 0);
  const onOutline = (p: P, q: P): boolean => {
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return outline.length > 2 && outline.some((a, i) => dSeg(m, a, outline[(i + 1) % outline.length]!) < 0.4);
  };
  let md = md0;
  let n = 0;
  for (const r of md0.rooms) {
    const ring = rings.get(r.id);
    if (!ring || ring.length < 3 || r.unitId === null) continue;
    // Punkte unter 0,1 m Abstand zusammenfassen
    const ps: P[] = [];
    for (const q of ring) if (!ps.length || Math.hypot(q.x - ps[ps.length - 1]!.x, q.y - ps[ps.length - 1]!.y) >= 0.1) ps.push(q);
    while (ps.length > 3 && Math.hypot(ps[0]!.x - ps[ps.length - 1]!.x, ps[0]!.y - ps[ps.length - 1]!.y) < 0.1) ps.pop();
    const m = ps.length;
    const sgn = Math.sign(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % m]!.y - ps[(i + 1) % m]!.x * q.y, 0));
    for (let i = 0; i < m; i++) {
      const T = ps[i]!, A = ps[(i + m - 1) % m]!, B = ps[(i + 1) % m]!;
      const u0 = { x: A.x - T.x, y: A.y - T.y }, w0 = { x: B.x - T.x, y: B.y - T.y };
      const la = Math.hypot(u0.x, u0.y), lb = Math.hypot(w0.x, w0.y);
      const cr = (w0.x * u0.y - w0.y * u0.x) * sgn;
      if (cr <= 0) continue;
      const ang = (Math.atan2(cr, u0.x * w0.x + u0.y * w0.y) * 180) / Math.PI;
      if (ang >= CHAMFER_DEG || ang < 20) continue;
      const ta = wallAt({ x: T.x + u0.x * 0.5, y: T.y + u0.y * 0.5 }), tb = wallAt({ x: T.x + w0.x * 0.5, y: T.y + w0.y * 0.5 });
      if (!(ta > 0) !== !(tb > 0)) {
        // ohne Raumumrisse aus dem Modell (cuts gesetzt) bleibt die virtuelle Wand
        if (cuts) continue;
        // offener Übergang (virtuelle Wand) trifft eine Wand spitz (Fünfeck Ø 22: Diele/Wohnküche 53° an der Badwand): das Ende der
        // virtuellen Wand auf den Fußpunkt ihres anderen Endes an dieser Wand – sie steht dann rechtwinklig darauf
        const [rd, rl] = ta > 0 ? [u0, la] : [w0, lb];
        const d = { x: rd.x / rl, y: rd.y / rl };
        const vi = md.walls.findIndex((x) => !(x.thickness > 0) && [x.a, x.b].some((q) => { const p0 = modelToBuilding(md.frame, q); return Math.hypot(p0.x - T.x, p0.y - T.y) < 0.2; }));
        if (vi < 0) continue;
        const vw = md.walls[vi]!;
        const pa = modelToBuilding(md.frame, vw.a), pb = modelToBuilding(md.frame, vw.b);
        const atA = Math.hypot(pa.x - T.x, pa.y - T.y) < Math.hypot(pb.x - T.x, pb.y - T.y);
        const E = atA ? pa : pb, U = atA ? pb : pa;
        const sh = (U.x - E.x) * d.x + (U.y - E.y) * d.y;
        let next: FloorPlanModelDTO;
        if (sh >= 0.02 && sh <= Math.min(1, rl - 0.3)) {
          const E2 = { x: E.x + d.x * sh, y: E.y + d.y * sh };
          next = { ...md, walls: md.walls.map((x, j) => (j === vi ? { ...x, [atA ? 'a' : 'b']: back(E2) } : x)) };
        } else {
          // Fußpunkt jenseits der kurzen Wandkante (Fünfeck Ø 30: Diele 48°): die virtuelle Wand knickt – 0,3 m rechtwinklig von der Wand,
          // dann zu ihrem anderen Ende
          let nn = { x: -d.y, y: d.x };
          if (nn.x * (U.x - E.x) + nn.y * (U.y - E.y) < 0) nn = { x: -nn.x, y: -nn.y };
          const lv = Math.hypot(U.x - E.x, U.y - E.y);
          if (lv < 0.8) continue;
          const M = { x: E.x + nn.x * 0.3, y: E.y + nn.y * 0.3 };
          next = {
            ...md,
            walls: [...md.walls.map((x, j) => (j === vi ? { ...x, [atA ? 'a' : 'b']: back(M) } : x)), { ...vw, id: `${vw.id}v`, a: back(E), b: back(M) }],
          };
        }
        if (modelClosureIssues(next).length <= base) md = next;
        continue;
      }
      if (!(ta > 0) || !(tb > 0)) continue;
      // Kante, auf die die neue Wand rechtwinklig trifft: an der Fassade, sonst die längere
      const fa = onOutline(T, A), fb = onOutline(T, B);
      const useA = fa !== fb ? fa : la >= lb;
      const [e, le, tE, o, lo, tO] = useA ? [u0, la, ta, w0, lb, tb] : [w0, lb, tb, u0, la, ta];
      const ed = { x: e.x / le, y: e.y / le }, od = { x: o.x / lo, y: o.y / lo };
      const th = (ang * Math.PI) / 180;
      // Raumseite der neuen Wand: F auf e (Abstand c), K auf o (Abstand c / cos θ); an kurzen Kanten näher an die Spitze, höchstens bis
      // 0,15 m (Fünfeck Ø 30: Kante 0,40 m am Flur)
      const c = Math.min(CHAMFER_AT, le - 0.3 - CHAMFER_T, (lo - 0.15) * Math.cos(th));
      const lk = c / Math.cos(th);
      // beide Kanten reichen über die neue Wand hinaus (Fünfeck schief: kurze Kante 0,93 m an der Zimmerwand)
      if (c < 0.15) continue;
      // Achse CHAMFER_T / 2 zur Spitze hin, Enden bis auf die Achsen der Nachbarwände
      const s0 = c - CHAMFER_T / 2;
      const F = { x: T.x + ed.x * s0, y: T.y + ed.y * s0 };
      let nrm = { x: -ed.y, y: ed.x };
      if (nrm.x * od.x + nrm.y * od.y < 0) nrm = { x: -nrm.x, y: -nrm.y };
      const F2 = { x: F.x - nrm.x * (tE / 2), y: F.y - nrm.y * (tE / 2) };
      // Schnitt der Normalen durch F mit der Achse der Wand an o (Linie o, um tO/2 nach außen versetzt)
      let on = { x: -od.y, y: od.x };
      if (on.x * ed.x + on.y * ed.y > 0) on = { x: -on.x, y: -on.y };
      const P0 = { x: T.x + on.x * (tO / 2), y: T.y + on.y * (tO / 2) };
      const den = nrm.x * od.y - nrm.y * od.x;
      if (Math.abs(den) < 1e-6) continue;
      const sK = ((P0.x - F.x) * od.y - (P0.y - F.y) * od.x) / den;
      const K2 = { x: F.x + nrm.x * sK, y: F.y + nrm.y * sK };
      if (!(sK > 0.2)) continue;
      n++;
      const next: FloorPlanModelDTO = { ...md, walls: [...md.walls, { id: `wsp${n}`, a: back(F2), b: back(K2), thickness: CHAMFER_T, kind: 'innen', tragend: false }] };
      if (modelClosureIssues(next).length <= base) {
        md = next;
        // abgeschnittene Spitze des Raums (Raumseite der neuen Wand), etwas über die Ränder hinaus
        const g = 0.03;
        cuts?.push([{ x: T.x - (ed.x + od.x) * g * 3, y: T.y - (ed.y + od.y) * g * 3 }, { x: T.x + ed.x * c - nrm.x * g, y: T.y + ed.y * c - nrm.y * g }, { x: T.x + od.x * lk + nrm.x * g, y: T.y + od.y * lk + nrm.y * g }]);
      }
    }
  }
  return md;
}

/**
 * Spitze Raumecken einer ganzen Variante (alle Pläne, nicht nur Fächerarme): chamferAcute je Modell, die abgeschnittenen Spitzen
 * fallen aus den Raumumrissen der Zeichnung (der Raum, der die Spitze enthält; größter Rest, nur wenn er ≥ 95 % behält).
 */
export function chamferVariant<V extends { model?: FloorPlanModelDTO[]; units?: { rooms?: { polygon: P[] }[] }[] }>(v: V): V {
  if (!Array.isArray(v?.model) || !v.model.length || v.model.some((m) => m.skew?.rectified)) return v;
  const cuts: P[][] = [];
  const model = v.model.map((md) => chamferAcute(md, [], cuts));
  const mm = (r: P[]) => ({ outer: r.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) });
  // Flächen zwischen den Wänden (für spitze Ecken der Zeichnung, deren Modellfläche dort schon abgeschlossen ist)
  let faces: P[][] | null = null;
  const facesOf = (): P[][] => (faces ??= model.flatMap((md) => [...modelRoomRings(md, 0.005).values()].filter((x): x is P[] => !!x && x.length > 2)));
  const units = (v.units ?? []).map((u) => ({
    ...u,
    rooms: (u.rooms ?? []).map((r) => {
      let poly = tipsFollowModel(r.polygon, facesOf, mm);
      for (const tri of cuts) {
        const c = { x: (tri[0]!.x + tri[1]!.x + tri[2]!.x) / 3, y: (tri[0]!.y + tri[1]!.y + tri[2]!.y) / 3 };
        if (!inside(c, poly)) continue;
        const a0 = polygonArea(mm(poly));
        const rest = clipDifference(mm(poly), mm(tri)).reduce<{ outer: { x: number; y: number }[] } | null>((b, g) => (!b || polygonArea(g) > polygonArea(b) ? g : b), null);
        if (!rest || polygonArea(rest) < 0.95 * a0) continue;
        const np = rest.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
        if (minAngleNear(np, tri[0]!, 0.8) < CHAMFER_DEG) continue;
        poly = np;
      }
      return poly === r.polygon ? r : { ...r, polygon: poly };
    }),
  }));
  return { ...v, model, units };
}

/**
 * Kernwand in der Flucht einer Außenwand (Ende an Ende, parallel, 1,5–30 cm seitlich versetzt, keine Seite bündig – Bumerang
 * 16.12.2026: Kernaußenwand 18 cm hinter der Fassadenachse): Außenseite bündig mit der Fassade. Die Kernwand rückt quer zu sich,
 * Wände, die an ihren Enden anschließen, gehen mit. Nur, wenn das Modell geschlossen bleibt.
 */
export function flushCoreWalls(md0: FloorPlanModelDTO): FloorPlanModelDTO {
  const fr = md0.frame;
  const k = 1000 / 100000;
  const ux = (fr.ox.x - fr.o.x) * k, uy = (fr.ox.y - fr.o.y) * k, vx = (fr.oy.x - fr.o.x) * k, vy = (fr.oy.y - fr.o.y) * k;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-9) return md0;
  const back = (w: P): [number, number] => {
    const dx = w.x - fr.o.x, dy = w.y - fr.o.y;
    return [Math.round(((dx * vy - dy * vx) / det) * 1e4) / 1e4, Math.round(((dy * ux - dx * uy) / det) * 1e4) / 1e4];
  };
  let md = md0;
  const base = modelClosureIssues(md0).length;
  for (let i = 0; i < md.walls.length; i++) {
    const kw = md.walls[i]!;
    if (kw.kind !== 'kern' || !(kw.thickness > 0)) continue;
    const segs = md.walls.map((x) => ({ a: modelToBuilding(md.frame, x.a), b: modelToBuilding(md.frame, x.b), t: x.thickness, kind: x.kind }));
    const K = segs[i]!;
    const L = Math.hypot(K.b.x - K.a.x, K.b.y - K.a.y);
    if (L < 0.3) continue;
    const d = { x: (K.b.x - K.a.x) / L, y: (K.b.y - K.a.y) / L };
    const n = { x: -d.y, y: d.x };
    let shift: number | null = null;
    segs.forEach((o, j) => {
      if (j === i || o.kind !== 'aussen' || shift !== null) return;
      const Lo = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
      if (Lo < 0.3) return;
      const od = { x: (o.b.x - o.a.x) / Lo, y: (o.b.y - o.a.y) / Lo };
      if (Math.abs(d.x * od.y - d.y * od.x) > 0.02) return;
      // Ende an Ende: ein Ende der Außenwand liegt höchstens 0,35 m quer und 0,05 m längs vor einem Ende der Kernwand
      const near = [o.a, o.b].some((q) => [K.a, K.b].some((e) => Math.abs((q.x - e.x) * d.x + (q.y - e.y) * d.y) < 0.05 && Math.hypot(q.x - e.x, q.y - e.y) < 0.35));
      if (!near) return;
      const off = (o.a.x - K.a.x) * n.x + (o.a.y - K.a.y) * n.y;
      const ao = Math.abs(off);
      if (ao < 0.015 || ao > 0.3) return;
      const flush1 = Math.abs(off + kw.thickness / 2 - o.t / 2) < 0.015, flush2 = Math.abs(off - kw.thickness / 2 + o.t / 2) < 0.015;
      if (flush1 || flush2) return;
      // Außenseite: die Seite der Außenwand, die vom Kern weg liegt (Kernwand liegt innen) – beide Außenseiten bündig
      const sg = Math.sign(off);
      shift = off + sg * (kw.thickness / 2 - o.t / 2);
    });
    if (shift === null) continue;
    const sh = shift as number;
    const mv = (q: P): P => ({ x: q.x + n.x * sh, y: q.y + n.y * sh });
    const at = (q: P, e: P): boolean => Math.hypot(q.x - e.x, q.y - e.y) < 0.02;
    const next: FloorPlanModelDTO = {
      ...md,
      walls: md.walls.map((x, j) => {
        if (j === i) return { ...x, a: back(mv(K.a)), b: back(mv(K.b)) };
        const S = segs[j]!;
        const ma = at(S.a, K.a) || at(S.a, K.b), mb = at(S.b, K.a) || at(S.b, K.b);
        return ma || mb ? { ...x, ...(ma ? { a: back(mv(S.a)) } : {}), ...(mb ? { b: back(mv(S.b)) } : {}) } : x;
      }),
    };
    if (modelClosureIssues(next).length <= base) md = next;
  }
  return md;
}

/** kleinster Innenwinkel (Grad) eines Umrisses an Ecken bis r um T (Punkte unter 0,1 m zusammengefasst) */
function minAngleNear(poly: P[], T: P, r: number): number {
  const ps: P[] = [];
  for (const q of poly) if (!ps.length || Math.hypot(q.x - ps[ps.length - 1]!.x, q.y - ps[ps.length - 1]!.y) >= 0.1) ps.push(q);
  while (ps.length > 3 && Math.hypot(ps[0]!.x - ps[ps.length - 1]!.x, ps[0]!.y - ps[ps.length - 1]!.y) < 0.1) ps.pop();
  const m = ps.length;
  const sgn = Math.sign(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % m]!.y - ps[(i + 1) % m]!.x * q.y, 0));
  let min = 360;
  for (let i = 0; i < m; i++) {
    const o = ps[i]!;
    if (Math.hypot(o.x - T.x, o.y - T.y) > r) continue;
    const u0 = { x: ps[(i + m - 1) % m]!.x - o.x, y: ps[(i + m - 1) % m]!.y - o.y }, w0 = { x: ps[(i + 1) % m]!.x - o.x, y: ps[(i + 1) % m]!.y - o.y };
    const cr = (w0.x * u0.y - w0.y * u0.x) * sgn;
    const ang = Math.abs(cr) < 1e-12 ? (u0.x * w0.x + u0.y * w0.y > 0 ? 0 : 180) : cr < 0 ? 360 - (Math.atan2(-cr, u0.x * w0.x + u0.y * w0.y) * 180) / Math.PI : (Math.atan2(cr, u0.x * w0.x + u0.y * w0.y) * 180) / Math.PI;
    min = Math.min(min, ang);
  }
  return min;
}

/**
 * Spitze Ecke (unter CHAMFER_DEG) eines gezeichneten Raumumrisses, deren Fläche zwischen den Wänden dort schon abgeschlossen ist
 * (Bumerang 16.12.2026: Wandende 12 cm rechtwinklig zur Fassade, die Zeichnung lief bis in die Spitze): im Umkreis von 0,6 m um die
 * Ecke folgt der Umriss der Fläche. Nur, wenn er dabei höchstens 3 % verliert.
 */
function tipsFollowModel(poly0: P[], faces: () => P[][], mm: (r: P[]) => { outer: { x: number; y: number }[] }): P[] {
  let poly = poly0;
  if (!Array.isArray(poly) || poly.length < 3) return poly;
  const ps: P[] = [];
  for (const q of poly) if (!ps.length || Math.hypot(q.x - ps[ps.length - 1]!.x, q.y - ps[ps.length - 1]!.y) >= 0.1) ps.push(q);
  while (ps.length > 3 && Math.hypot(ps[0]!.x - ps[ps.length - 1]!.x, ps[0]!.y - ps[ps.length - 1]!.y) < 0.1) ps.pop();
  const m = ps.length;
  const sgn = Math.sign(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % m]!.y - ps[(i + 1) % m]!.x * q.y, 0));
  for (let i = 0; i < m; i++) {
    const T = ps[i]!, A = ps[(i + m - 1) % m]!, B = ps[(i + 1) % m]!;
    const u0 = { x: A.x - T.x, y: A.y - T.y }, w0 = { x: B.x - T.x, y: B.y - T.y };
    const la = Math.hypot(u0.x, u0.y), lb = Math.hypot(w0.x, w0.y);
    const cr = (w0.x * u0.y - w0.y * u0.x) * sgn;
    if (cr <= 0) continue;
    const ang = (Math.atan2(cr, u0.x * w0.x + u0.y * w0.y) * 180) / Math.PI;
    if (ang >= CHAMFER_DEG) continue;
    const bis = { x: u0.x / la + w0.x / lb, y: u0.y / la + w0.y / lb };
    const bl = Math.hypot(bis.x, bis.y) || 1;
    // Punkt im Raum auf der Winkelhalbierenden (näher an der Spitze liegt er oft im Wandkörper)
    const face = [0.5, 0.8, 1.2, 0.3].map((r) => ({ x: T.x + (bis.x / bl) * r, y: T.y + (bis.y / bl) * r })).map((q) => faces().find((f) => inside(q, f))).find((f) => !!f);
    if (!face) continue;
    // abgeschlossen ist die Fläche dort, wenn sie in 0,6 m Umkreis keine spitze Ecke hat
    const fm = face.length;
    const acuteNear = face.some((q, k) => {
      if (Math.hypot(q.x - T.x, q.y - T.y) > 0.6) return false;
      const a1 = face[(k + fm - 1) % fm]!, b1 = face[(k + 1) % fm]!;
      const p1 = { x: a1.x - q.x, y: a1.y - q.y }, p2 = { x: b1.x - q.x, y: b1.y - q.y };
      const l1 = Math.hypot(p1.x, p1.y), l2 = Math.hypot(p2.x, p2.y);
      if (l1 < 0.05 || l2 < 0.05) return false;
      return Math.acos(Math.max(-1, Math.min(1, (p1.x * p2.x + p1.y * p2.y) / (l1 * l2)))) < (CHAMFER_DEG * Math.PI) / 180;
    });
    if (acuteNear) continue;
    // die Spitze rechtwinklig zur längeren Kante abschneiden (0,25 m), wie das Wandende im Modell
    const [e, le, o, lo] = la >= lb ? [u0, la, w0, lb] : [w0, lb, u0, la];
    const th = (ang * Math.PI) / 180;
    const c = 0.25, lk = c / Math.cos(th);
    if (c > le - 0.2 || lk > lo - 0.2) continue;
    // Dreieck etwas über die beiden Kanten hinaus (sonst bleibt am Schnitt eine Nadel)
    const g = 0.02;
    const ed = { x: e.x / le, y: e.y / le }, od = { x: o.x / lo, y: o.y / lo };
    let ne = { x: -ed.y, y: ed.x };
    if (ne.x * od.x + ne.y * od.y < 0) ne = { x: -ne.x, y: -ne.y };
    let no = { x: -od.y, y: od.x };
    if (no.x * ed.x + no.y * ed.y < 0) no = { x: -no.x, y: -no.y };
    const tri = [{ x: T.x - (ed.x + od.x) * g * 2, y: T.y - (ed.y + od.y) * g * 2 }, { x: T.x + ed.x * c - ne.x * g, y: T.y + ed.y * c - ne.y * g }, { x: T.x + od.x * lk - no.x * g, y: T.y + od.y * lk - no.y * g }];
    let cur = clipDifference(mm(poly), mm(tri));
    const best = cur.reduce<{ outer: { x: number; y: number }[] } | null>((b, g) => (!b || polygonArea(g) > polygonArea(b) ? g : b), null);
    const a0 = polygonArea(mm(poly));
    if (!best || polygonArea(best) < 0.97 * a0) continue;
    const np = best.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
    // keine neue spitze Ecke um die Spitze (Fünfeck Ø 30: Nadel von 1° nach dem Schnitt)
    if (minAngleNear(np, T, 0.8) < CHAMFER_DEG) continue;
    poly = np;
  }
  return poly;
}

/**
 * Zeichnung und Wände auf die Wohnung schneiden: an der Fassade genau, an den Trennlinien (x = 0, y = 0 im Armrahmen, auch am Kern)
 * um EXT nach außen – die halbe Trennwand bleibt stehen. Die Wohnung ist konvex (Quadrant ∩ konvexer Umriss).
 */
function clipToArm(out: Record<string, unknown>, a: FanArmSpec): void {
  const f = armFrame(a);
  const local = armLocal(a);
  const ccw = local.reduce((s, q, i) => s + q.x * local[(i + 1) % local.length]!.y - local[(i + 1) % local.length]!.x * q.y, 0) > 0;
  const hs: { p: P; n: P }[] = [];
  const facadeHs: { p: P; n: P }[] = [];
  for (let i = 0; i < local.length; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % local.length]!;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    // äußere Normale
    const n = ccw ? { x: dy / l, y: -dx / l } : { x: -dy / l, y: dx / l };
    const party = innerEdge(a, p, q);
    const onAxis = (Math.abs(p.x) < 1e-3 && Math.abs(q.x) < 1e-3) || (Math.abs(p.y) < 1e-3 && Math.abs(q.y) < 1e-3);
    // Trennlinie zur Nachbarwohnung: je Seite die halbe Trennwand (zusammen PARTY_WALL), am Kern die Kerbe um EXT
    const bentParty = party && !onAxis && !!a.partyLocal?.some(([s0, s1]) => onSegL(p, s0!, s1!) && onSegL(q, s0!, s1!));
    const off = party ? ((onAxis && a.corner) || bentParty ? PARTY_WALL / 2 : EXT + 0.01) : 0.001;
    const pw = fromFrame(f, { x: p.x + n.x * off, y: p.y + n.y * off });
    const nw = { x: f.ex.x * n.x + f.ey.x * n.y, y: f.ex.y * n.x + f.ey.y * n.y };
    hs.push({ p: pw, n: nw });
    if (!party) facadeHs.push({ p: pw, n: nw });
  }
  // Kreuzteilung: die L-Wohnung ist nicht konvex – als Vereinigung zweier konvexer Teile schneiden (neben dem Kernviertel x ≥ coreLen,
  // darüber y ≥ coreDepth), je mit den Fassaden-Halbebenen und den Trennlinien um EXT nach außen
  const half = (pl: P, nl: P) => ({ p: fromFrame(f, pl), n: { x: f.ex.x * nl.x + f.ey.x * nl.y, y: f.ex.y * nl.x + f.ey.y * nl.y } });
  const regions = a.corner
    ? [
        // disjunkt: der untere Teil endet an der Kernlinie y = coreDepth − EXT (sonst doppelte Wände im Überlapp)
        [...facadeHs, half({ x: a.coreLen - EXT - 0.01, y: 0 }, { x: -1, y: 0 }), half({ x: 0, y: -PARTY_WALL / 2 }, { x: 0, y: -1 }), half({ x: 0, y: a.coreDepth - EXT - 0.01 }, { x: 0, y: 1 })],
        [...facadeHs, half({ x: -PARTY_WALL / 2, y: 0 }, { x: -1, y: 0 }), half({ x: 0, y: a.coreDepth - EXT - 0.01 }, { x: 0, y: -1 })],
      ]
    : [hs];
  const clipped = unionClip(out, regions);
  out.drawing = clipped.drawing;
  out.walls = clipped.walls;
}

/**
 * Treppenhauswand an der Kerbe (Kreuzteilung): die Plattenwände der Wohnung entlang des Kernviertels entfallen (der Eingangsseite gab der
 * Generator eine andere Wandart und Lage als der anderen Hälfte – zwei versetzte parallele Wände, Nutzer 22.11.2026); stattdessen eine
 * durchgehende Wand CORE_WALL_T von der Kernlinie − EXT bis an die Raumkante, offen an der Wohnungstür.
 */
function coreWall(out: Record<string, unknown>, a: FanArmSpec): void {
  const f = armFrame(a);
  const hw = a.coreLen;
  const hd = a.coreDepth;
  const T = CORE_WALL_T;
  const BT = CORE_BAND_T;
  // Band der ersetzten Plattenwände (by0 … by0 + BT); die Treppenhauswand selbst liegt an dessen Raumseite
  const by0 = hd - EXT;
  const bx0 = hw - EXT;
  // an der Türseite steht die Kernwand der Platte bis 0,25 m hinter der Kernlinie (Raumkante dort): auch sie wird ersetzt – sonst
  // zwei Wände nebeneinander (Nutzer 12.12.2026)
  const UP = 0.3;
  const inH = (q: P): boolean => q.y >= by0 - 0.06 && q.y <= hd + UP && q.x <= hw + UP;
  const inV = (q: P): boolean => q.x >= bx0 - 0.06 && q.x <= hw + UP && q.y <= hd + UP;
  // Rechteckplatte: ihre Wand an der Trennlinie läuft um die Kernecke (fanArmWarp.pre) – Stücke, die ganz an Kerbe und Trennlinie
  // liegen, entfallen mit (an der Trennlinie steht die Trennwand)
  const rect = a.plateMode === 'rect';
  const onParty = (q: P): boolean => rect && ((Math.abs(q.x) <= 0.4 && q.y >= hd - 0.4) || (Math.abs(q.y) <= 0.4 && q.x >= hw - 0.4));
  const inBand = (q: P): boolean => inH(q) || inV(q) || onParty(q);
  // alle Kernwände auf einer Linie (Nutzer 12.12.2026: „kein Versatz in der Kernwand“ – jede Kernseite teilen sich zwei Wohnungen):
  // Kernlinie − 0,15 bis Kernlinie + 0,10
  const y0 = by0 + BT - T;
  const x0 = bx0 + BT - T;
  const walls = new Set(['wallOuter', 'wallParty', 'wallCore']);
  const items = (out.drawing as { s: string; p: P[] }[] | undefined) ?? [];
  out.drawing = items.filter((it) => !(walls.has(it.s) && it.p.length && it.p.every((q) => inBand(toFrame(f, q)))));
  type Wl = { a: P; b: P; thicknessM: number; kind: string } & Record<string, unknown>;
  const wl = ((out.walls as Wl[] | undefined) ?? []).filter((w) => !(inBand(toFrame(f, w.a)) && inBand(toFrame(f, w.b))));
  // Türöffnung: Eingangstür der Wohnung (Rahmen), als Abschnitt auf einer der beiden Kerbkanten
  const ent = ((out.doors as { a: P; b: P; kind?: string }[] | undefined) ?? []).filter((d) => d.kind === 'entrance').map((d) => [toFrame(f, d.a), toFrame(f, d.b)] as const);
  const gapOn = (horiz: boolean): [number, number] | null => {
    for (const [p, q] of ent) {
      const onH = inH({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }) && Math.max(p.x, q.x) <= hw + UP;
      const onV = !onH && inV({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }) && Math.max(p.y, q.y) <= hd + UP;
      if (horiz && onH) return [Math.min(p.x, q.x), Math.max(p.x, q.x)];
      if (!horiz && onV) return [Math.min(p.y, q.y), Math.max(p.y, q.y)];
    }
    return null;
  };
  const add: { s: string; k: string; p: P[] }[] = [];
  const strip = (horiz: boolean, t0: number, t1: number) => {
    if (t1 - t0 < 0.02) return;
    const pts = horiz ? [{ x: t0, y: y0 }, { x: t1, y: y0 }, { x: t1, y: y0 + T }, { x: t0, y: y0 + T }] : [{ x: x0, y: t0 }, { x: x0 + T, y: t0 }, { x: x0 + T, y: t1 }, { x: x0, y: t1 }];
    add.push({ s: 'wallCore', k: 'poly', p: pts.map((q) => fromFrame(f, q)) });
    const m0 = horiz ? { x: t0, y: y0 + T / 2 } : { x: x0 + T / 2, y: t0 };
    const m1 = horiz ? { x: t1, y: y0 + T / 2 } : { x: x0 + T / 2, y: t1 };
    wl.push({ a: fromFrame(f, m0), b: fromFrame(f, m1), thicknessM: T, kind: 'core' });
  };
  // waagrechte Kerbkante y = hd (x von der Trennlinie bis zur Kernecke), senkrechte x = hw (y von der Trennlinie bis zur Ecke)
  for (const horiz of [true, false]) {
    const lo = -PARTY_WALL / 2;
    const hi = horiz ? x0 + T : y0 + T;
    const g = gapOn(horiz);
    if (g) {
      strip(horiz, lo, g[0]);
      strip(horiz, g[1], hi);
    } else strip(horiz, lo, hi);
  }
  out.drawing = [...(out.drawing as unknown[]), ...add];
  out.walls = wl;
}

/**
 * Innenwände starr setzen (Nutzer 22.11.2026: keine spitzen Winkel, keine Dreieckräume): eine Innenwand wird nicht mit der Randabbildung
 * verbogen (in der Plattenecke ergab das Keile), sondern als Rechteck ihrer Stärke auf ihrer eigenen Linie gesetzt. Ein Ende im Randband
 * der Platte wird längs der Wand bis an die Innenseite der Fassadenwand (bzw. an die halbe Trennwand) verlängert oder gekürzt; die
 * Richtung an der Fassade regelt danach der Wandknick.
 */
function rigidWalls(v0: Record<string, unknown>, out: Record<string, unknown>, a: FanArmSpec, frame: FanArmFrame, warp: EdgeWarp): void {
  const f = armFrame(a);
  const local = armLocal(a);
  const toA = (q: P): P => toFrame(f, planToWorld(frame, q));
  const { X, Y } = frame.plate;
  const band = WALL + 0.15;
  const inner = warp.interior ?? warp;
  /** erster Treffer des Strahls c + s·d mit dem Umriss der Wohnung: Abstand und Kante */
  const hit = (c: P, d: P): { s: number; i: number } | null => {
    let best: { s: number; i: number } | null = null;
    for (let i = 0; i < local.length; i++) {
      const p = local[i]!;
      const q = local[(i + 1) % local.length]!;
      const ex = q.x - p.x;
      const ey = q.y - p.y;
      const den = d.x * ey - d.y * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = p.x - c.x;
      const wy = p.y - c.y;
      const sv = (wx * ey - wy * ex) / den;
      const u = (wx * d.y - wy * d.x) / den;
      if (sv > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && (!best || sv < best.s)) best = { s: sv, i };
    }
    return best;
  };
  /** Ende e der Wand von o aus: im Randband längs der Wand an die Fassade (Innenseite) bzw. halbe Trennwand, sonst wie die Räume */
  const endAt = (o: P, e: P): P => {
    if (!(e.x >= X - band || e.y >= Y - band)) return inner(e);
    const L = Math.hypot(e.x - o.x, e.y - o.y);
    if (L < 1e-6) return inner(e);
    const d = { x: (e.x - o.x) / L, y: (e.y - o.y) / L };
    const h = hit(o, d);
    if (!h) return inner(e);
    const p = local[h.i]!;
    const q = local[(h.i + 1) % local.length]!;
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const el = Math.hypot(ex, ey) || 1;
    const cos = Math.abs((d.x * -ey + d.y * ex) / el) || 1;
    const back = (innerEdge(a, p, q) ? PARTY_WALL / 2 : WALL) / Math.max(0.2, cos);
    return { x: o.x + d.x * (h.s - back), y: o.y + d.y * (h.s - back) };
  };
  const quad = (c1: P, c2: P, t: number): P[] => {
    const L = Math.hypot(c2.x - c1.x, c2.y - c1.y) || 1;
    const n = { x: (-(c2.y - c1.y) / L) * (t / 2), y: ((c2.x - c1.x) / L) * (t / 2) };
    return [{ x: c1.x + n.x, y: c1.y + n.y }, { x: c2.x + n.x, y: c2.y + n.y }, { x: c2.x - n.x, y: c2.y - n.y }, { x: c1.x - n.x, y: c1.y - n.y }].map((q) => fromFrame(f, q));
  };
  const srcItems = (v0.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? [];
  const dst = (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? [];
  if (srcItems.length === dst.length) {
    srcItems.forEach((it, i) => {
      if (it.s !== 'wallInner' || it.k !== 'poly' || it.p.length !== 4) return;
      const q = it.p.map(toA);
      const l01 = Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y);
      const l12 = Math.hypot(q[2]!.x - q[1]!.x, q[2]!.y - q[1]!.y);
      // Kappen = kurze Kanten
      const [c1, c2, t] = l01 < l12
        ? [{ x: (q[0]!.x + q[1]!.x) / 2, y: (q[0]!.y + q[1]!.y) / 2 }, { x: (q[2]!.x + q[3]!.x) / 2, y: (q[2]!.y + q[3]!.y) / 2 }, l01]
        : [{ x: (q[1]!.x + q[2]!.x) / 2, y: (q[1]!.y + q[2]!.y) / 2 }, { x: (q[3]!.x + q[0]!.x) / 2, y: (q[3]!.y + q[0]!.y) / 2 }, l12];
      dst[i] = { ...dst[i]!, p: quad(endAt(c2, c1), endAt(c1, c2), t) };
    });
  }
  // Wandachsen der Innenwände ebenso
  type Wl = { a: P; b: P; kind: string } & Record<string, unknown>;
  const src = ((v0.walls as Wl[] | undefined) ?? []).filter((w) => w.kind === 'inner');
  const keep = ((out.walls as Wl[] | undefined) ?? []).filter((w) => w.kind !== 'inner');
  out.walls = [
    ...keep,
    ...src.map((w) => {
      const pa = toA(w.a);
      const pb = toA(w.b);
      return { ...w, a: fromFrame(f, endAt(pb, pa)), b: fromFrame(f, endAt(pa, pb)) };
    }),
  ];
}

/** Abweichung vom rechten Winkel, ab der eine Innenwand an der Fassade abknickt (Grad) */
const KINK_MIN_DEG = 8;
/** Knick so weit vor dem inneren Ende der Wand (m) */
const KINK_INSET = 1.0;
/** an einer Ecke des Umrisses: Abweichung vom rechten Winkel zur spitz getroffenen Kante, ab der die Wand abknickt (Grad) */
const CORNER_KINK_MIN_DEG = 15;
/** an einer Ecke: neues Wandende so weit hinter der Innenecke (m) */
const CORNER_KINK_LAND = 0.6;

/**
 * Wandknick (Nutzer 22.11.2026, Skizze Achteck: „Wand abknicken und rechtwinklig an die Fassade führen“): trifft eine Innenwand – bzw.
 * die Kante eines Raums längs einer Innenwand – eine Fassadenkante schräg, knickt sie KINK_INSET vor ihrem inneren Ende ab und läuft von
 * dort senkrecht zur Fassade. Der Knick liegt in gleichem Abstand zur Fassade für beide Räume und die Wand, so bleibt die Wandstärke.
 * Endet die Wand an einer Ecke des Umrisses, knickt sie kurz davor auf die spitz getroffene Kante (cornerKink, Dok. 69 §19).
 */
function kinkToFacade(out: Record<string, unknown>, a: FanArmSpec): void {
  const local = armLocal(a);
  const f = armFrame(a);
  // Fassadenkanten (Welt), mit Normale nach innen
  const facades: { p: P; q: P; n: P; dir: P; len: number }[] = [];
  for (let i = 0; i < local.length; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % local.length]!;
    if (innerEdge(a, p, q)) continue;
    const pw = fromFrame(f, p);
    const qw = fromFrame(f, q);
    const len = Math.hypot(qw.x - pw.x, qw.y - pw.y);
    if (len < 0.5) continue;
    const dir = { x: (qw.x - pw.x) / len, y: (qw.y - pw.y) / len };
    const mid = { x: (pw.x + qw.x) / 2, y: (pw.y + qw.y) / 2 };
    let n = { x: -dir.y, y: dir.x };
    if (!inside({ x: mid.x + n.x * 0.05, y: mid.y + n.y * 0.05 }, a.polygon)) n = { x: -n.x, y: -n.y };
    facades.push({ p: pw, q: qw, n, dir, len });
  }
  const vertices = a.polygon;
  const nearCorner = (v: P) => vertices.some((c) => Math.hypot(c.x - v.x, c.y - v.y) < 0.4 + 0.6);
  /** Fassade, an der v liegt (Abstand ≤ 0,6 m, Fußpunkt auf der Kante) */
  const facadeAt = (v: P) => {
    let best: { fc: (typeof facades)[number]; d: number } | null = null;
    for (const fc of facades) {
      const t = (v.x - fc.p.x) * fc.dir.x + (v.y - fc.p.y) * fc.dir.y;
      if (t < -0.05 || t > fc.len + 0.05) continue;
      const d = (v.x - fc.p.x) * fc.n.x + (v.y - fc.p.y) * fc.n.y;
      if (d >= -0.05 && d <= 0.6 && (!best || d < best.d)) best = { fc, d };
    }
    return best;
  };
  const dist = (v: P, fc: (typeof facades)[number]) => (v.x - fc.p.x) * fc.n.x + (v.y - fc.p.y) * fc.n.y;
  /** liegt v an der Fassadenkante fc (auch wenn eine Nachbarkante näher ist, z. B. in der Innenecke) */
  const onEdge = (v: P, fc: (typeof facades)[number]) => {
    const t = (v.x - fc.p.x) * fc.dir.x + (v.y - fc.p.y) * fc.dir.y;
    const d = dist(v, fc);
    return t >= -0.05 && t <= fc.len + 0.05 && d >= -0.05 && d <= 0.6;
  };
  /** umgelegte Zwickel (Knick, altes Ende, neues Ende): Möbel darin entfallen */
  const moved: [P, P, P][] = [];
  /** Kante auf der Innenlinie der Fassade fc (Abstand d) mit der Geraden durch v und w schneiden */
  const onLine = (fc: (typeof facades)[number], d: number, v: P, w: P): P | null => {
    const o = { x: fc.p.x + fc.n.x * d, y: fc.p.y + fc.n.y * d };
    const ex = w.x - v.x;
    const ey = w.y - v.y;
    const den = ex * fc.dir.y - ey * fc.dir.x;
    if (Math.abs(den) < 1e-9) return null;
    const s = ((o.x - v.x) * fc.dir.y - (o.y - v.y) * fc.dir.x) / den;
    return { x: v.x + ex * s, y: v.y + ey * s };
  };
  /**
   * Ende an einer Ecke des Umrisses (Dok. 69 §19): Steht die Wand dort auf der einen Fassadenkante senkrecht, schließt sie mit der anderen
   * einen spitzen Winkel ein (Zwölfeck: 60° in der Wohnküche). Sie knickt kurz vor der Ecke ab und läuft senkrecht auf die Kante, mit der
   * sie den spitzen Winkel bildet; der Raum auf der anderen Seite bekommt die Ecke (stumpf) und ein kurzes Stück dieser Kante.
   * Ergebnis: Knick K, neues Ende V2, Kante E, Innenecke C.
   */
  const cornerKink = (u: P, v: P): { K: P; V2: P; fc: (typeof facades)[number]; C: P } | null => {
    const c = vertices.find((q) => Math.hypot(q.x - v.x, q.y - v.y) < 0.4 + 0.6);
    if (!c) return null;
    const adj = facades.filter((fc) => Math.hypot(fc.p.x - c.x, fc.p.y - c.y) < 1e-3 || Math.hypot(fc.q.x - c.x, fc.q.y - c.y) < 1e-3);
    if (adj.length !== 2) return null;
    const ex = v.x - u.x;
    const ey = v.y - u.y;
    const el = Math.hypot(ex, ey) || 1;
    const devOf = (fc: (typeof facades)[number]) => (Math.asin(Math.min(1, Math.abs((ex * fc.dir.x + ey * fc.dir.y) / el))) * 180) / Math.PI;
    const [fc, other] = devOf(adj[0]!) >= devOf(adj[1]!) ? [adj[0]!, adj[1]!] : [adj[1]!, adj[0]!];
    const dev = devOf(fc);
    if (dev < CORNER_KINK_MIN_DEG) return null;
    // alle Linien der Wand (Raumkanten, Wandfläche, Achse) knicken in gleichem Abstand zur Kante und enden auf ihrer Innenseite (WALL)
    const dv = WALL;
    const du = dist(u, fc);
    // nur Linien, die von innen kommen (Wand bzw. Raumkante, nicht Stücke längs der Fassade)
    if (du < dv + 1.5) return null;
    // Knick so weit vor der Kante, dass das neue Ende CORNER_KINK_LAND hinter der Innenecke liegt (Winkel θ zur Kante: Abstand · tan θ)
    const theta = ((90 - dev) * Math.PI) / 180;
    const dk = Math.min(du - 0.3, dv + CORNER_KINK_LAND * Math.tan(theta));
    if (dk < dv + 0.3) return null;
    const dvLine = dist(v, fc);
    const s0 = (du - dk) / (du - dvLine);
    const K = { x: u.x + ex * s0, y: u.y + ey * s0 };
    const V2 = { x: K.x - fc.n.x * (dk - dv), y: K.y - fc.n.y * (dk - dv) };
    const t2 = (V2.x - fc.p.x) * fc.dir.x + (V2.y - fc.p.y) * fc.dir.y;
    if (t2 < 0.3 || t2 > fc.len - 0.3) return null;
    // Innenecke: Innenlinie von fc (Abstand dv) mit der Innenlinie der anderen Kante (Abstand von v zu ihr)
    const dOther = dist(v, other);
    const C = onLine(fc, dv, { x: other.p.x + other.n.x * dOther, y: other.p.y + other.n.y * dOther }, { x: other.q.x + other.n.x * dOther, y: other.q.y + other.n.y * dOther }) ?? v;
    moved.push([K, C, V2]);
    return { K, V2, fc, C };
  };
  /** neue Punkte für das Kantenende v (an der Fassade) der Kante u → v, oder null */
  const kinkEnd = (u: P, v: P): [P, P] | null => {
    const hit = facadeAt(v);
    if (hit && nearCorner(v)) {
      const ck = cornerKink(u, v);
      return ck ? [ck.K, ck.V2] : null;
    }
    if (!hit) return null;
    const fc = hit.fc;
    const du = dist(u, fc);
    const dv = hit.d;
    // Winkel der Kante zur Fassade
    const ex = v.x - u.x;
    const ey = v.y - u.y;
    const el = Math.hypot(ex, ey) || 1;
    const cos = Math.abs((ex * fc.dir.x + ey * fc.dir.y) / el);
    const dev = (Math.asin(Math.min(1, cos)) * 180) / Math.PI;
    if (dev < KINK_MIN_DEG) return null;
    // Knick in festem Abstand zur Fassade (für beide Raumkanten und die Wand gleich): KINK_INSET vor dem inneren Ende, mindestens 0,6 m vor der Fassade.
    // Kurze Kante (Raumkante endet an einem Nachbarraum, Dok. 69 §22): kurzer Knick vor der Fassade wie an einer Ecke (WALL + Landung · tan θ)
    const short = du < dv + 1.5;
    if (short && dev < CORNER_KINK_MIN_DEG) return null;
    const dk = short ? Math.min(du - 0.3, WALL + CORNER_KINK_LAND * Math.tan(((90 - dev) * Math.PI) / 180)) : Math.max(dv + 0.6, du - KINK_INSET);
    if (dk < dv + 0.3) return null;
    const s0 = (du - dk) / (du - dv);
    const K = { x: u.x + ex * s0, y: u.y + ey * s0 };
    // senkrecht zur Fassade bis auf den Abstand dv
    const V2 = { x: K.x - fc.n.x * (dk - dv), y: K.y - fc.n.y * (dk - dv) };
    const t2 = (V2.x - fc.p.x) * fc.dir.x + (V2.y - fc.p.y) * fc.dir.y;
    if (t2 < 0.3 || t2 > fc.len - 0.3) return null;
    moved.push([K, v, V2]);
    return [K, V2];
  };
  /** Polygon: Ecken an der Fassade, deren eine Nachbarkante von innen kommt und die andere längs derselben Fassadenkante läuft */
  const kinkPoly = (pts: P[]): P[] => {
    const n = pts.length;
    if (n < 3) return pts;
    const fcs = pts.map((q) => facadeAt(q)?.fc ?? null);
    const res: P[] = [];
    const added = new Set<P>();
    const cut: { K: P; C: P; V2: P }[] = [];
    for (let i = 0; i < n; i++) {
      const v = pts[i]!;
      const prev = pts[(i - 1 + n) % n]!;
      const next = pts[(i + 1) % n]!;
      const fv = fcs[i];
      const fp = fcs[(i - 1 + n) % n];
      const fn = fcs[(i + 1) % n];
      // Ende an einer Ecke des Umrisses (Dok. 69 §19): Nachbar innen und Nachbar an der Fassade (gleiche oder andere Kante)
      if (fv && nearCorner(v) && !fp !== !fn) {
        const [u, w] = fp ? [next, prev] : [prev, next];
        const ck = cornerKink(u, v);
        if (ck) {
          // Raum auf der Seite der anderen Kante (w weiter entfernt, nicht auf E): er bekommt die Innenecke dazu
          const onE = Math.hypot(w.x - v.x, w.y - v.y) <= 0.5 || Math.abs(dist(w, ck.fc)) <= 0.6;
          const seq = onE ? [ck.K, ck.V2] : [ck.K, ck.V2, ck.C];
          for (const q of seq) added.add(q);
          cut.push({ K: ck.K, C: ck.C, V2: ck.V2 });
          res.push(...(fp ? seq.reverse() : seq));
          continue;
        }
      }
      if (fv && !fp && (fn === fv || onEdge(next, fv))) {
        const k = kinkEnd(prev, v);
        if (k) {
          res.push(k[0], k[1]);
          continue;
        }
      }
      if (fv && (fp === fv || onEdge(prev, fv)) && !fn) {
        const k = kinkEnd(next, v);
        if (k) {
          res.push(k[1], k[0]);
          continue;
        }
      }
      res.push(v);
    }
    if (!cut.length) return res;
    // alte Punkte im umgelegten Zwickel (zwischen Innenecke und neuem Ende) entfallen
    const segD = (q: P, a: P, b: P) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2));
      return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
    };
    const inZw = (q: P, z: { K: P; C: P; V2: P }) => {
      const s = (a: P, b: P) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const s1 = s(z.K, z.C);
      const s2 = s(z.C, z.V2);
      const s3 = s(z.V2, z.K);
      return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0) || segD(q, z.C, z.V2) < 0.08 || segD(q, z.K, z.C) < 0.08;
    };
    return res.filter((q) => added.has(q) || !cut.some((z) => inZw(q, z)));
  };
  /** offener Linienzug: Ende an der Fassade (vorletzter Punkt innen) */
  const kinkLine = (pts: P[]): P[] => {
    if (pts.length < 2) return pts;
    let out2 = pts;
    const last = out2[out2.length - 1]!;
    const before = out2[out2.length - 2]!;
    if (facadeAt(last) && !facadeAt(before)) {
      const k = kinkEnd(before, last);
      if (k) out2 = [...out2.slice(0, -1), k[0], k[1]];
    }
    const first = out2[0]!;
    const second = out2[1]!;
    if (facadeAt(first) && !facadeAt(second)) {
      const k = kinkEnd(second, first);
      if (k) out2 = [k[1], k[0], ...out2.slice(1)];
    }
    return out2;
  };
  type Room = { polygon: P[]; areaM2?: number };
  for (const u of (out.units as { rooms?: Room[] }[] | undefined) ?? []) for (const r of u.rooms ?? []) r.polygon = kinkPoly(r.polygon);
  const items = (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? [];
  for (const it of items) {
    if (it.s !== 'wallInner' && it.s !== 'room') continue;
    it.p = it.k === 'poly' ? kinkPoly(it.p) : kinkLine(it.p);
  }
  // Wandachsen: Ende an der Fassade → zwei Stücke
  type Wl = { a: P; b: P; kind: string } & Record<string, unknown>;
  const wl: Wl[] = [];
  for (const w of (out.walls as Wl[] | undefined) ?? []) {
    if (w.kind !== 'inner') {
      wl.push(w);
      continue;
    }
    const kb = facadeAt(w.b) ? kinkEnd(w.a, w.b) : null;
    const ka = !kb && facadeAt(w.a) ? kinkEnd(w.b, w.a) : null;
    if (kb) wl.push({ ...w, b: kb[0] }, { ...w, a: kb[0], b: kb[1] });
    else if (ka) wl.push({ ...w, a: ka[1], b: ka[0] }, { ...w, a: ka[0] });
    else wl.push(w);
  }
  out.walls = wl;
  // Möbel, die im umgelegten Zwickel stehen (an der alten schrägen Wand), entfallen
  if (moved.length) {
    const inTri = (q: P, [A, B, C]: [P, P, P]) => {
      const s1 = (B.x - A.x) * (q.y - A.y) - (B.y - A.y) * (q.x - A.x);
      const s2 = (C.x - B.x) * (q.y - B.y) - (C.y - B.y) * (q.x - B.x);
      const s3 = (A.x - C.x) * (q.y - C.y) - (A.y - C.y) * (q.x - C.x);
      return (s1 >= -1e-6 && s2 >= -1e-6 && s3 >= -1e-6) || (s1 <= 1e-6 && s2 <= 1e-6 && s3 <= 1e-6);
    };
    const all = (out.drawing as { s: string; p: P[]; e?: string }[]) ?? [];
    const bad = new Set(all.filter((it) => it.s === 'furniture' && it.e && it.p.some((q) => moved.some((t) => inTri(q, t)))).map((it) => it.e));
    out.drawing = all.filter((it) => !(it.s === 'furniture' && it.e && bad.has(it.e)));
  }
}

/**
 * Faltung im Raumumriss auflösen (Dok. 69 §19): Ragt die Platte über eine Vielecksecke hinaus (Zwölfeck: Plattenecke jenseits der
 * mittleren Ecke), laufen die Innenkanten des rechten und des oberen Rands beide über diese Ecke – der Umriss kreuzt sich und bildet eine
 * Schleife im Raum. Kreuzen sich zwei Kanten, bleibt der größere der beiden Teilringe; danach werden kurze Reststücke (< 0,3 m) zwischen
 * zwei längeren Kanten auf den Schnittpunkt dieser Kanten zusammengezogen.
 */
export function untangleRing(pts0: P[]): P[] {
  let pts = pts0.slice();
  const area = (r: P[]) => Math.abs(r.reduce((s, q, i) => s + q.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * q.y, 0)) / 2;
  const cross = (a: P, b: P, c: P, d: P): P | null => {
    const r = { x: b.x - a.x, y: b.y - a.y };
    const s = { x: d.x - c.x, y: d.y - c.y };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
    return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6 ? { x: a.x + r.x * t, y: a.y + r.y * t } : null;
  };
  for (let guard = 0; guard < 20 && pts.length >= 4; guard++) {
    const n = pts.length;
    let found: { i: number; j: number; x: P } | null = null;
    for (let i = 0; i < n && !found; i++) {
      for (let j = i + 2; j < n && !found; j++) {
        if (i === 0 && j === n - 1) continue;
        const x = cross(pts[i]!, pts[(i + 1) % n]!, pts[j]!, pts[(j + 1) % n]!);
        if (x) found = { i, j, x };
      }
    }
    if (!found) break;
    const { i, j, x } = found;
    const inner = [x, ...pts.slice(i + 1, j + 1)];
    const outer = [...pts.slice(j + 1), ...pts.slice(0, i + 1), x];
    pts = area(inner) > area(outer) ? inner : outer;
  }
  // Spitzen (Rest einer Schleife längs der Fassade: Winkel < 20°, ein Schenkel < 0,4 m) entfallen
  for (let guard = 0; guard < 10 && pts.length > 3; guard++) {
    const n = pts.length;
    const k = pts.findIndex((b, i) => {
      const a = pts[(i - 1 + n) % n]!;
      const c = pts[(i + 1) % n]!;
      const u = { x: a.x - b.x, y: a.y - b.y };
      const w = { x: c.x - b.x, y: c.y - b.y };
      const lu = Math.hypot(u.x, u.y);
      const lw = Math.hypot(w.x, w.y);
      if (lu < 1e-9 || lw < 1e-9) return true;
      return Math.min(lu, lw) < 0.4 && (u.x * w.x + u.y * w.y) / (lu * lw) > Math.cos((20 * Math.PI) / 180);
    });
    if (k < 0) break;
    pts = pts.filter((_, i) => i !== k);
  }
  // kurze Reststücke zusammenziehen
  for (let guard = 0; guard < 10 && pts.length > 4; guard++) {
    const n = pts.length;
    const len = (k: number) => Math.hypot(pts[(k + 1) % n]!.x - pts[k]!.x, pts[(k + 1) % n]!.y - pts[k]!.y);
    let done = false;
    for (let k = 0; k < n && !done; k++) {
      if (len(k) >= 0.3 || len((k - 1 + n) % n) < 0.6 || len((k + 1) % n) < 0.6) continue;
      const a = pts[(k - 1 + n) % n]!;
      const b = pts[k]!;
      const c = pts[(k + 1) % n]!;
      const d = pts[(k + 2) % n]!;
      const r = { x: b.x - a.x, y: b.y - a.y };
      const s = { x: c.x - d.x, y: c.y - d.y };
      const den = r.x * s.y - r.y * s.x;
      // nur echte Ecken (Kanten nicht nahezu parallel), Schnittpunkt vor a → b und vor d → c
      if (Math.abs(den) < 0.3 * Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y)) continue;
      const t = ((d.x - a.x) * s.y - (d.y - a.y) * s.x) / den;
      if (t < 0.5) continue;
      const m = { x: a.x + r.x * t, y: a.y + r.y * t };
      if (Math.hypot(m.x - b.x, m.y - b.y) > 0.5 || Math.hypot(m.x - c.x, m.y - c.y) > 0.5) continue;
      const next = pts.slice();
      next[k] = m;
      next.splice((k + 1) % n, 1);
      pts = next;
      done = true;
    }
    if (!done) break;
  }
  return pts;
}

/**
 * Lücken an der Polygonecke füllen (Dok. 69 §22): Ragt die Platte über die Ecke, bildet die Randabbildung die Räume dort nicht bis an die
 * Fassade ab – zwischen Raum und Außenwand bleibt ein Dreieck ohne Raum (Zwölfeck: das Zimmer in der Ecke verlor rund 5 m²). Jede Lücke
 * innerhalb der Außenwand (über 0,3 m²) geht an den Raum, an dem sie am längsten anliegt.
 */
function fillCornerGaps(out: Record<string, unknown>, a: FanArmSpec): void {
  type R = { polygon: P[]; areaM2?: number };
  const rooms = ((out.units as { rooms?: R[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
  if (!rooms.length) return;
  const mm = (ps: P[]) => ({ outer: ps.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) });
  const m = (ps: { x: number; y: number }[]): P[] => ps.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
  const inner = offsetPolygon(mm(a.polygon), -Math.round(WALL * 1000))[0];
  if (!inner) return;
  // Räume samt halber Innenwand (Spalte zwischen Räumen sind keine Lücke)
  const covered = clipUnion(rooms.flatMap((r) => offsetPolygon(mm(r.polygon), 120)));
  let gaps = [inner];
  for (const c of covered) gaps = gaps.flatMap((g) => clipDifference(g, c));
  for (const g of gaps) {
    if (polygonArea(g) / 1e6 < 0.3) continue;
    const grown = offsetPolygon(g, 200)[0];
    if (!grown) continue;
    let best: { r: R; ov: number } | null = null;
    for (const r of rooms) {
      const ov = clipIntersection(grown, mm(r.polygon)).reduce((s2, x) => s2 + polygonArea(x), 0);
      if (ov > 0 && (!best || ov > best.ov)) best = { r, ov };
    }
    if (!best) continue;
    // Schließen: Raum und Lücke vereinigen, um die Fuge (Innenwand-Abstand) erweitert und wieder zurückgenommen, im Innenumriss
    const u = clipUnion([...offsetPolygon(mm(best.r.polygon), 150), ...offsetPolygon(g, 150)]);
    const back = u.flatMap((x) => offsetPolygon(x, -150)).flatMap((x) => clipIntersection(x, inner)).sort((p1, p2) => polygonArea(p2) - polygonArea(p1))[0];
    if (!back) continue;
    const before = Math.abs(best.r.polygon.reduce((s2, q, i) => s2 + q.x * best!.r.polygon[(i + 1) % best!.r.polygon.length]!.y - best!.r.polygon[(i + 1) % best!.r.polygon.length]!.x * q.y, 0)) / 2;
    best.r.polygon = m(back.outer);
    const after = polygonArea(back) / 1e6;
    if (typeof best.r.areaM2 === 'number' && after > before) best.r.areaM2 = Math.round((best.r.areaM2 + (after - before)) * 100) / 100;
  }
}

/**
 * Höchstfläche nach dem Setzen (Dok. 69 §22, Ecke dem Nachtraum): der Generator misst B2-MAXAREA-HART an der Platte; ragt die Platte über
 * die Polygonecke, ist der Raum dort größer als nach dem Setzen. Ein solcher Befund entfällt, wenn der gesetzte Raum die Höchstfläche hält;
 * bleibt kein harter Befund, ist die Variante konform.
 */
function recheckMaxArea(out: Record<string, unknown>): void {
  type F = { severity: string; title: string; message: string };
  const fs = (out.findings as F[] | undefined) ?? [];
  const rooms = ((out.units as { rooms?: { label?: string; areaM2?: number }[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
  const num = (t: string) => Number(t.replace(/\./g, '').replace(',', '.'));
  const kept = fs.filter((f) => {
    if (f.severity !== 'hard') return true;
    const m = /^(.+?): [\d.,]+ m² > Höchstfläche ([\d.,]+) m²/.exec(f.message);
    if (!m) return true;
    const r = rooms.find((x) => x.label === m[1]);
    return !(r && typeof r.areaM2 === 'number' && r.areaM2 <= num(m[2]!) + 0.005);
  });
  out.findings = kept;
  out.conform = !kept.some((f) => f.severity === 'hard');
}

/** Abstand der Fensterkante von der Wandfläche einer Innenwand an der Fassade (m) */
const WIN_WALL_CLEAR = 0.15;
/** kürzeste Fensterbreite, die nach dem Kürzen stehen bleibt (m) */
const WIN_MIN_PIECE = 0.5;

/**
 * Fenster an Innenwänden kürzen (Nutzer 23.11.2026: „Trennwand zwischen Wohnküche und Schlafen trifft noch auf Fenster“): Der Wandknick
 * (kinkToFacade) versetzt das Ende einer Innenwand an der Fassade; die Fenster der Platte bleiben, wo sie waren. Ein Fenster, das die
 * Wand an der Fassade (Achse ± halbe Stärke + WIN_WALL_CLEAR) überdeckt, wird dort geteilt; Stücke unter WIN_MIN_PIECE entfallen. Den
 * Verlust gleicht danach growWindows im jeweiligen Raum aus.
 */
function trimWindowsAtWalls(out: Record<string, unknown>, ring: P[]): void {
  type W = { a: P; b: P } & Record<string, unknown>;
  type Wl = { a: P; b: P; kind: string; thicknessM?: number };
  const ws = (out.windows as W[] | undefined) ?? [];
  const walls = ((out.walls as Wl[] | undefined) ?? []).filter((w) => w.kind === 'inner');
  if (!ws.length || !walls.length) return;
  const n = ring.length;
  // Wandenden an der Fassade: Fußpunkt auf der Fassadenkante, halbe Breite der Sperre
  const cuts: { e: number; t: number; h: number }[] = [];
  for (const w of walls) {
    for (const [p, q] of [[w.a, w.b], [w.b, w.a]] as const) {
      for (let e = 0; e < n; e++) {
        const r0 = ring[e]!;
        const r1 = ring[(e + 1) % n]!;
        const L = Math.hypot(r1.x - r0.x, r1.y - r0.y);
        if (L < 1e-6) continue;
        const u = { x: (r1.x - r0.x) / L, y: (r1.y - r0.y) / L };
        const t = (p.x - r0.x) * u.x + (p.y - r0.y) * u.y;
        const d = Math.abs((p.x - r0.x) * u.y - (p.y - r0.y) * u.x);
        if (d > 0.6 || t < -0.05 || t > L + 0.05) continue;
        // nur Wände, die von innen auf diese Kante zulaufen
        const dq = Math.abs((q.x - r0.x) * u.y - (q.y - r0.y) * u.x);
        if (dq < d + 0.3) continue;
        // schräg auftreffende Wand: die Sperre längs der Kante wächst mit 1/sin
        const wl = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const sin = Math.abs(((q.x - p.x) * u.y - (q.y - p.y) * u.x) / wl) || 1;
        cuts.push({ e, t, h: ((w.thicknessM ?? 0.1) / 2) / Math.max(0.3, sin) + WIN_WALL_CLEAR });
      }
    }
  }
  if (!cuts.length) return;
  const res: W[] = [];
  for (const win of ws) {
    let pieces: { lo: number; hi: number }[] | null = null;
    let edge = -1;
    let flip = false;
    for (let e = 0; e < n && edge < 0; e++) {
      const r0 = ring[e]!;
      const r1 = ring[(e + 1) % n]!;
      const L = Math.hypot(r1.x - r0.x, r1.y - r0.y);
      if (L < 1e-6) continue;
      const u = { x: (r1.x - r0.x) / L, y: (r1.y - r0.y) / L };
      const at = (v: P) => ({ t: (v.x - r0.x) * u.x + (v.y - r0.y) * u.y, d: Math.abs((v.x - r0.x) * u.y - (v.y - r0.y) * u.x) });
      const A = at(win.a);
      const B = at(win.b);
      if (A.d > 0.6 || B.d > 0.6 || Math.min(A.t, B.t) < -0.05 || Math.max(A.t, B.t) > L + 0.05) continue;
      edge = e;
      flip = A.t > B.t;
      pieces = [{ lo: Math.min(A.t, B.t), hi: Math.max(A.t, B.t) }];
    }
    if (edge < 0 || !pieces) {
      res.push(win);
      continue;
    }
    for (const c of cuts) {
      if (c.e !== edge) continue;
      pieces = pieces.flatMap((pc) => (c.t + c.h <= pc.lo || c.t - c.h >= pc.hi ? [pc] : [{ lo: pc.lo, hi: c.t - c.h }, { lo: c.t + c.h, hi: pc.hi }]));
    }
    pieces = pieces.filter((pc) => pc.hi - pc.lo >= WIN_MIN_PIECE - 1e-6);
    // Stücke auf der Linie des Fensters (a → b) abtragen
    const tA = (() => {
      const r0 = ring[edge]!;
      const r1 = ring[(edge + 1) % n]!;
      const L = Math.hypot(r1.x - r0.x, r1.y - r0.y);
      return (v: P) => ((v.x - r0.x) * (r1.x - r0.x) + (v.y - r0.y) * (r1.y - r0.y)) / L;
    })();
    const ta = tA(win.a);
    const tb = tA(win.b);
    const at = (t: number): P => {
      const k = (t - ta) / (tb - ta || 1);
      return { x: win.a.x + (win.b.x - win.a.x) * k, y: win.a.y + (win.b.y - win.a.y) * k };
    };
    for (const pc of pieces) res.push(flip ? { ...win, a: at(pc.hi), b: at(pc.lo) } : { ...win, a: at(pc.lo), b: at(pc.hi) });
  }
  out.windows = res;
}

/** Fenster, die über eine Ecke des Umrisses reichen, an der Ecke teilen (sonst Sehne quer durch die Ecke) */
function splitWindows(out: Record<string, unknown>, ring: P[]): void {
  type W = { a: P; b: P } & Record<string, unknown>;
  const ws = (out.windows as W[] | undefined) ?? [];
  const at = (q: P): { i: number; t: number } | null => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-12) continue;
      const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2;
      if (t < -1e-3 || t > 1 + 1e-3) continue;
      if (Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t) < WALL) return { i, t };
    }
    return null;
  };
  const proj = (r: { i: number; t: number }): P => {
    const a = ring[r.i]!;
    const b = ring[(r.i + 1) % ring.length]!;
    const t = Math.max(0, Math.min(1, r.t));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  const res: W[] = [];
  for (const w0 of ws) {
    const pa = at(w0.a);
    const pb = at(w0.b);
    if (!pa || !pb) {
      res.push(w0);
      continue;
    }
    // Enden auf die Fassade (die Fenster liegen in der Wandachse)
    const w = { ...w0, a: proj(pa), b: proj(pb) };
    if (pa.i === pb.i) {
      res.push(w);
      continue;
    }
    // Ecken zwischen a und b auf dem kürzeren Weg um den Ring
    const n = ring.length;
    const fwd = (pb.i - pa.i + n) % n;
    const steps = fwd <= n / 2 ? fwd : -((pa.i - pb.i + n) % n);
    const corners: P[] = [];
    for (let k = 1; k <= Math.abs(steps); k++) corners.push(ring[(pa.i + (steps > 0 ? k : 1 - k) + n) % n]!);
    const pts = [w.a, ...corners, w.b];
    for (let k = 0; k + 1 < pts.length; k++) if (Math.hypot(pts[k + 1]!.x - pts[k]!.x, pts[k + 1]!.y - pts[k]!.y) > 0.3) res.push({ ...w, a: pts[k]!, b: pts[k + 1]! });
  }
  out.windows = res;
}

/** Fensterregel für das Mitwachsen der Fenster beim Setzen: Anteil der Fensterfläche an der Raumfläche, nur Aufenthaltsräume */
export interface WindowLight {
  windowRatio: number;
  habitable(type: string): boolean;
}
/** Abstand eines gewachsenen Fensters zur Raumecke an der Fassade (Innenwand) und zu einer Ecke des Vielecks (Gehrung der Außenwand), m */
const WIN_ROOM_MARGIN = 0.25;
const WIN_CORNER_MARGIN = 0.4;
/** Pfeiler zwischen zwei Fenstern, m */
const WIN_PIER = 0.5;

/**
 * Fenster wachsen mit dem Raum (Dok. 69 §18): an den Halbseiten liegt die echte Fassade jenseits des Plattenrands, die Räume werden
 * beim Setzen größer, ihre Fenster bleiben so breit wie in der Platte – der Fensteranteil fällt unter die Regel. Fehlt einem
 * Aufenthaltsraum Fensterfläche, werden seine Fenster längs ihrer Fassadenkante breiter (Raster 12,5 cm): zuerst Brüstungsfenster, dann
 * Fenstertüren; innerhalb des Raums, mit Abstand zu Innenwänden, Vieleck-Ecken und Nachbarfenstern. Enden an einer Ecke (geteilte
 * Eckfenster) bleiben stehen. Reicht der Platz nicht, bleibt der Raum unter der Regel und die Prüfung nach dem Setzen verwirft ihn.
 */
function growWindows(out: Record<string, unknown>, ring: P[], light: WindowLight): void {
  type W = { a: P; b: P; heightM: number; frenchDoor?: boolean } & Record<string, unknown>;
  type R = { type?: string; polygon: P[] };
  const ws = ((out.windows as W[] | undefined) ?? []).map((w) => ({ ...w }));
  const rooms = ((out.units as { rooms: R[] }[] | undefined) ?? []).flatMap((u) => u.rooms);
  if (!ws.length || !rooms.length) return;
  const area = (ps: P[]): number => (ps.length >= 3 ? Math.abs(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % ps.length]!.y - ps[(i + 1) % ps.length]!.x * q.y, 0)) / 2 : 0);
  const distSeg = (q: P, a: P, b: P): number => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
  };
  const distRing = (q: P, ps: P[]): number => Math.min(...ps.map((v, i) => distSeg(q, v, ps[(i + 1) % ps.length]!)));
  // Raum eines Fensters wie in der Prüfung nach dem Setzen (knotCheck): nächster Raumrand zur Fenstermitte, höchstens 0,5 m
  const roomOf = (w: W): number => {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    let best = { d: 0.5, r: -1 };
    rooms.forEach((r, i) => { const d = distRing(mid, r.polygon); if (d < best.d) best = { d, r: i }; });
    return best.r;
  };
  // Fassadenkante eines Fensters: beide Enden auf derselben Kante; Lage längs der Kante in m
  const n = ring.length;
  const span = (w: W): { e: number; lo: number; hi: number; flip: boolean } | null => {
    for (let e = 0; e < n; e++) {
      const p = ring[e]!, q = ring[(e + 1) % n]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 1e-6) continue;
      const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
      const at = (v: P): { t: number; d: number } => ({ t: (v.x - p.x) * u.x + (v.y - p.y) * u.y, d: Math.abs((v.x - p.x) * u.y - (v.y - p.y) * u.x) });
      const ta = at(w.a), tb = at(w.b);
      if (ta.d > 0.05 || tb.d > 0.05 || Math.min(ta.t, tb.t) < -1e-3 || Math.max(ta.t, tb.t) > L + 1e-3) continue;
      return { e, lo: Math.min(ta.t, tb.t), hi: Math.max(ta.t, tb.t), flip: ta.t > tb.t };
    }
    return null;
  };
  const spans = ws.map(span);
  const owner = ws.map(roomOf);
  rooms.forEach((room, ri) => {
    if (!light.habitable(room.type ?? '')) return;
    const mine = ws.map((_, i) => i).filter((i) => owner[i] === ri);
    const need = light.windowRatio * area(room.polygon) + 0.005;
    let have = mine.reduce((t, i) => t + Math.hypot(ws[i]!.b.x - ws[i]!.a.x, ws[i]!.b.y - ws[i]!.a.y) * ws[i]!.heightM, 0);
    if (!mine.length || have >= need) return;
    const order = [...mine].sort((i, j) => Number(!!ws[i]!.frenchDoor) - Number(!!ws[j]!.frenchDoor) || spans[j]!?.hi - spans[j]!?.lo - (spans[i]!?.hi - spans[i]!?.lo) || i - j);
    for (const i of order) {
      if (have >= need) break;
      const w = ws[i]!;
      const sp = spans[i];
      if (!sp || !(w.heightM > 0)) continue;
      const p = ring[sp.e]!, q = ring[(sp.e + 1) % n]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
      // Ausdehnung des Raums an dieser Kante: seine Ecken an der Fassade
      const ts = room.polygon.filter((v) => Math.abs((v.x - p.x) * u.y - (v.y - p.y) * u.x) < 0.8).map((v) => (v.x - p.x) * u.x + (v.y - p.y) * u.y).filter((t) => t > -0.6 && t < L + 0.6);
      if (ts.length < 2) continue;
      let lo = Math.max(Math.min(...ts) + WIN_ROOM_MARGIN, WIN_CORNER_MARGIN);
      let hi = Math.min(Math.max(...ts) - WIN_ROOM_MARGIN, L - WIN_CORNER_MARGIN);
      // Nachbarfenster auf derselben Kante: Pfeiler; stoßen sie an (geteiltes Fenster), bleibt das Ende stehen
      spans.forEach((o, j) => {
        if (j === i || !o || o.e !== sp.e) return;
        if (o.hi <= sp.lo + 1e-6) lo = Math.max(lo, o.hi > sp.lo - 0.05 ? sp.lo : o.hi + WIN_PIER);
        if (o.lo >= sp.hi - 1e-6) hi = Math.min(hi, o.lo < sp.hi + 0.05 ? sp.hi : o.lo - WIN_PIER);
      });
      // Enden jenseits der Grenze (an einer Ecke geteilt, nah an der Innenwand) bleiben, wo sie sind
      const roomLo = Math.max(0, sp.lo - lo), roomHi = Math.max(0, hi - sp.hi);
      const want = Math.ceil(((need - have) / w.heightM) / G - 1e-9) * G;
      const grow = Math.min(want, Math.floor((roomLo + roomHi) / G + 1e-9) * G);
      if (grow < G - 1e-9) continue;
      let gl = Math.min(roomLo, grow / 2);
      const gh = Math.min(roomHi, grow - gl);
      gl = Math.min(roomLo, grow - gh);
      const nlo = sp.lo - gl, nhi = sp.hi + gh;
      const pt = (t: number): P => ({ x: p.x + u.x * t, y: p.y + u.y * t });
      w.a = pt(sp.flip ? nhi : nlo);
      w.b = pt(sp.flip ? nlo : nhi);
      spans[i] = { ...sp, lo: nlo, hi: nhi };
      have += (gl + gh) * w.heightM;
    }
  });
  out.windows = ws;
}

/**
 * Außenwand aus dem Umriss unter die abgebildete Zeichnung legen: je Fassadenkante ein Wandstreifen der Stärke WALL nach innen, an den
 * Ecken gegehrt, an den Fenstern offen. Er schließt Lücken, wo die abgebildete Plattenwand an langen Schrägen der Ecke nicht ganz an
 * der Fassade liegt; der Generatorplan selbst bleibt unverändert.
 */
function underlayFacadeWall(out: Record<string, unknown>, a: FanArmSpec): void {
  const f = armFrame(a);
  const local = armLocal(a);
  const n = local.length;
  const isFacade = (p: P, q: P) => !innerEdge(a, p, q);
  // innere Versatzpunkte je Ecke (Gehrung zwischen den angrenzenden Kanten; an Trennlinien senkrecht zur Fassade)
  const nrm = (p: P, q: P): P => {
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return inwardNormal(local, mid);
  };
  const offAt = (i: number): P => {
    const v = local[i]!;
    const prev = local[(i - 1 + n) % n]!;
    const next = local[(i + 1) % n]!;
    const fPrev = isFacade(prev, v);
    const fNext = isFacade(v, next);
    if (fPrev && fNext) {
      const n1 = nrm(prev, v);
      const n2 = nrm(v, next);
      const k = 1 + n1.x * n2.x + n1.y * n2.y;
      return k > 0.2 ? { x: v.x + (WALL * (n1.x + n2.x)) / k, y: v.y + (WALL * (n1.y + n2.y)) / k } : { x: v.x + WALL * n1.x, y: v.y + WALL * n1.y };
    }
    // Ecke an einer Trennlinie: auf der Trennlinie um die Wandstärke senkrecht zur Fassade nach innen
    const fac = fPrev ? [prev, v] : [v, next];
    const party = fPrev ? [v, next] : [prev, v];
    const nf = nrm(fac[0]!, fac[1]!);
    const d = { x: party[1]!.x - party[0]!.x, y: party[1]!.y - party[0]!.y };
    const l = Math.hypot(d.x, d.y) || 1;
    const u = { x: d.x / l, y: d.y / l };
    const dir = fPrev ? u : { x: -u.x, y: -u.y };
    const c = dir.x * nf.x + dir.y * nf.y;
    const t = c > 0.2 ? WALL / c : WALL;
    return { x: v.x + dir.x * t, y: v.y + dir.y * t };
  };
  const wins = ((out.windows as { a: P; b: P }[] | undefined) ?? []).map((w) => ({ a: toFrame(f, w.a), b: toFrame(f, w.b) }));
  const pieces: P[][] = [];
  for (let i = 0; i < n; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % n]!;
    if (!isFacade(p, q)) continue;
    const op = offAt(i);
    const oq = offAt((i + 1) % n);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1e-6) continue;
    // Fenster auf dieser Kante als Abschnitte [t0, t1]
    const gaps = wins
      .map((w) => {
        const ta = ((w.a.x - p.x) * dx + (w.a.y - p.y) * dy) / L2;
        const tb = ((w.b.x - p.x) * dx + (w.b.y - p.y) * dy) / L2;
        const da = Math.abs((w.a.x - p.x) * dy - (w.a.y - p.y) * dx) / Math.sqrt(L2);
        const db = Math.abs((w.b.x - p.x) * dy - (w.b.y - p.y) * dx) / Math.sqrt(L2);
        return da < 0.3 && db < 0.3 ? [Math.max(0, Math.min(ta, tb)), Math.min(1, Math.max(ta, tb))] : null;
      })
      .filter((g): g is number[] => !!g && g[1]! - g[0]! > 1e-3)
      .sort((g, h) => g[0]! - h[0]!);
    let t = 0;
    const lerp = (a: P, b: P, k: number): P => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    for (const g of [...gaps, [1, 1]]) {
      if (g[0]! - t > 1e-3) pieces.push([lerp(p, q, t), lerp(p, q, g[0]!), lerp(op, oq, g[0]!), lerp(op, oq, t)]);
      t = Math.max(t, g[1]!);
    }
  }
  // Fenstersymbole neu aus den Fenstern (wie drawModel windowPrims: Brüstungslinien an beiden Wandseiten, Rahmen 80 mm in der Achse mit
  // Glaslinie) – die abgebildeten Symbole knicken an Ecken des Vielecks
  const glyphs: { s: string; k: string; p: P[] }[] = [];
  for (const w of wins) {
    // Normale je Ende: auf der Kante die Kantennormale, auf einer Ecke die Gehrung (Fensterhälften über einer Ecke stoßen sauber)
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const nm = inwardNormal(local, mid);
    const nAt = (q: P): P => (local.some((v) => Math.hypot(v.x - q.x, v.y - q.y) < 0.02) ? inwardNormal(local, q) : nm);
    const off = (q: P, d: number): P => {
      const nn = nAt(q);
      return fromFrame(f, { x: q.x + nn.x * d, y: q.y + nn.y * d });
    };
    const h = WALL / 2;
    glyphs.push({ s: 'window', k: 'poly', p: [off(w.a, h - 0.04), off(w.b, h - 0.04), off(w.b, h + 0.04), off(w.a, h + 0.04)] });
    for (const d of [0, h, WALL]) glyphs.push({ s: 'window', k: 'line', p: [off(w.a, d), off(w.b, d)] });
  }
  // abgebildete Fassadenwände der Platte entfallen (ganz in Wandstärke an der Fassade): die Außenwand kommt allein aus dem Umriss
  const facadeEdges = local.map((p, i) => [p, local[(i + 1) % n]!] as const).filter(([p, q]) => isFacade(p, q));
  const distFacade = (q: P): number =>
    Math.min(
      ...facadeEdges.map(([a, b]) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
      }),
    );
  // auch in der Ecke gebogene Reste (einzelne Punkte bis 1,2 m innen; Trennwände reichen weiter hinein und bleiben)
  const onFacade = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => distFacade(toFrame(f, q)) <= 1.2);
  const drawing = ((out.drawing as { s: string; p: P[] }[] | undefined) ?? []).filter((it) => it.s !== 'window' && !(it.s === 'wallOuter' && onFacade(it.p)));
  out.drawing = [...pieces.map((pc) => ({ s: 'wallOuter', k: 'poly', p: pc.map((q) => fromFrame(f, q)) })), ...drawing, ...glyphs];
}

/** Zeichnung des Kerns (am ersten Arm): mit Aufteilung Treppe mit Stufen, Aufzugsschacht mit Kreuz und Tür; sonst der Kern als Fläche */
function coreDrawing(a: FanArmSpec): { s: string; k: string; p: P[] }[] {
  const c = a.coreLayout;
  const pts = (q: PtM[]) => q.map((p) => ({ x: p.x, y: p.y }));
  if (!c) return a.core ? [{ s: 'core', k: 'poly', p: pts(a.core) }] : [];
  const out: { s: string; k: string; p: P[] }[] = [{ s: 'core', k: 'poly', p: pts(c.stair) }];
  for (const [p, q] of c.treads) out.push({ s: 'core', k: 'line', p: pts([p, q]) });
  // Aufzug (Nutzer 12.12.2026: „nach korrektem Maß barrierefreier Aufzüge mit echten 25 cm Wandstärken“): Schachtwände 0,25 m an
  // jeder Seite, die nicht an der Kernwand liegt (dort ist die Kernwand die Schachtwand – keine doppelte Wand), Tür 0,90 m mittig im
  // lichten Schacht, Kabine 1,10 m breit und 1,40 m tief (DIN EN 81-70 Typ 2; Krankentrage 2,10 m) mit Kreuz
  const L = c.lift;
  if (L.length !== 4) return out;
  const T = LIFT_WALL_T;
  const ring = a.core ?? [];
  const distCore = (q: PtM): number => {
    let d = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const p0 = ring[i]!, p1 = ring[(i + 1) % ring.length]!;
      const vx = p1.x - p0.x, vy = p1.y - p0.y;
      const t = Math.max(0, Math.min(1, ((q.x - p0.x) * vx + (q.y - p0.y) * vy) / (vx * vx + vy * vy || 1)));
      d = Math.min(d, Math.hypot(q.x - p0.x - t * vx, q.y - p0.y - t * vy));
    }
    return d;
  };
  const mid = (p: PtM, q: PtM): PtM => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const dm = mid(c.liftDoor[0], c.liftDoor[1]);
  // Seiten des Schachts: i von Ecke i nach i + 1; Türseite ist die mit der Türmitte
  const sides = [0, 1, 2, 3].map((i) => ({ p: L[i]!, q: L[(i + 1) % 4]! }));
  let di = 0;
  sides.forEach((sd, i) => { if (Math.hypot(mid(sd.p, sd.q).x - dm.x, mid(sd.p, sd.q).y - dm.y) < Math.hypot(mid(sides[di]!.p, sides[di]!.q).x - dm.x, mid(sides[di]!.p, sides[di]!.q).y - dm.y)) di = i; });
  // Rahmen: u längs der Türseite, v von der Tür in den Schacht
  const o = sides[di]!.p;
  const W = Math.hypot(sides[di]!.q.x - o.x, sides[di]!.q.y - o.y) || 1;
  const back = sides[(di + 2) % 4]!;
  const D = Math.hypot(back.q.x - o.x, back.q.y - o.y) || 1;
  const u = { x: (sides[di]!.q.x - o.x) / W, y: (sides[di]!.q.y - o.y) / W };
  const v = { x: (back.q.x - o.x) / D, y: (back.q.y - o.y) / D };
  const at = (x: number, y: number): PtM => ({ x: o.x + u.x * x + v.x * y, y: o.y + u.y * x + v.y * y });
  const box = (x0: number, y0: number, x1: number, y1: number): PtM[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
  const own = (i: number): boolean => !ring.length || distCore(mid(sides[i]!.p, sides[i]!.q)) > 0.3;
  // lichter Schacht: Wand an der Türseite immer, sonst nur an freien Seiten (Seite di + 1 liegt bei x = W, di + 3 bei x = 0)
  const x0 = own((di + 3) % 4) ? T : 0, x1 = W - (own((di + 1) % 4) ? T : 0), y1 = D - (own((di + 2) % 4) ? T : 0);
  const cx = (x0 + x1) / 2;
  const dw = Math.min(LIFT_DOOR_W, x1 - x0 - 0.1) / 2;
  const wall = (pp: PtM[]) => { const it = { s: 'wallCore', k: 'poly', p: pts(pp) }; LIFT_WALLS.add(it); out.push(it); };
  wall(box(0, 0, cx - dw, T));
  wall(box(cx + dw, 0, W, T));
  if (x0 > 0) wall(box(0, 0, T, D));
  if (x1 < W) wall(box(W - T, 0, W, D));
  if (y1 < D) wall(box(0, D - T, W, D));
  out.push({ s: 'shaft', k: 'poly', p: pts(box(x0, T, x1, y1)) });
  // Kabine: 5 cm hinter der Tür, mittig
  const cw = Math.min(LIFT_CAR_W, x1 - x0 - 0.1) / 2;
  const cd = Math.min(y1 - T - 0.25 >= 2.1 ? 2.1 : LIFT_CAR_D, y1 - T - 0.1);
  const car = box(cx - cw, T + 0.05, cx + cw, T + 0.05 + cd);
  out.push({ s: 'shaft', k: 'poly', p: pts(car) });
  out.push({ s: 'shaft', k: 'line', p: pts([car[0]!, car[2]!]) }, { s: 'shaft', k: 'line', p: pts([car[1]!, car[3]!]) });
  out.push({ s: 'door', k: 'line', p: pts([at(cx - dw, T / 2), at(cx + dw, T / 2)]) });
  return out;
}

/** Arm erkennen */
export function fanArmOf(block: Pick<BlockGeometry, 'fanArm'>): FanArmSpec | null {
  return block.fanArm?.kind === 'fanArm' ? block.fanArm : null;
}

/** Engine-Gebäude mit Windmühlen-Teilung (detailing.fan.layout 'pinwheel') → ein Block je Arm */
export function fanArmBlocks(b: { detailing: { type: string; floors?: { height: number; functionId?: string }[]; fan?: { layout?: string; core: PtM[]; coreLayout?: FanArmSpec['coreLayout']; units: { polygon: PtM[]; unitType: string; arm?: { origin: PtM; ex: PtM; ey: PtM; coreLen: number; coreDepth: number; entry?: [number, number]; corner?: true; entryEdge?: 'x' | 'y'; entries?: { edge: 'x' | 'y'; t0: number; t1: number }[]; rightWall?: true; party?: [PtM, PtM][] } }[] } }; transformation?: { rotation?: number } }): BlockGeometry[] {
  const fan = b.detailing.type === 'basic' ? b.detailing.fan : undefined;
  if ((fan?.layout !== 'pinwheel' && fan?.layout !== 'cross') || !fan.units.every((u) => u.arm)) return [];
  const floors = b.detailing.floors ?? [];
  const n = Math.max(1, floors.length);
  const first = floors[0]?.height ?? 3;
  const typical = floors[1]?.height ?? first;
  return fan.units.map((u, i) => {
    const arm = u.arm!;
    const base: FanArmSpec = {
      kind: 'fanArm', origin: arm.origin, ex: arm.ex, ey: arm.ey, coreLen: arm.coreLen, coreDepth: arm.coreDepth, polygon: u.polygon, unitType: u.unitType,
      ...(arm.entry ? { entry: arm.entry } : {}),
      ...(arm.corner ? { corner: true as const, entryEdge: arm.entryEdge ?? 'y' } : {}),
      ...(arm.rightWall ? { rightWall: true as const } : {}),
      ...(fan.layout === 'cross' && !arm.corner && !arm.rightWall ? { flank: true as const } : {}),
      ...(arm.party?.length ? { partyLocal: arm.party.map((seg) => seg.map((q) => ({ x: (q.x - arm.origin.x) * arm.ex.x + (q.y - arm.origin.y) * arm.ex.y, y: (q.x - arm.origin.x) * arm.ey.x + (q.y - arm.origin.y) * arm.ey.y }))) } : {}),
      ...(i === 0 ? { core: fan.core, ...(fan.coreLayout ? { coreLayout: fan.coreLayout } : {}) } : {}),
    };
    // Kette: eigener Typ mit großer, dann kleiner Platte; danach ein Typ kleiner (Messung 22.11.2026)
    const k = TYPES.indexOf(u.unitType as (typeof TYPES)[number]);
    // ohne HWR (Nutzer 22.11.2026); nur wenn nichts plant, zuletzt mit HWR einen Typ kleiner (so plante das Zwölfeck vorher) – höchstens 16 Versuche (Server: FAN_MAX_ALT)
    // Kreuzteilung: mehrere Türlagen (arm.entries), je mit großer und kleiner Platte, danach ein Typ kleiner; zuletzt mit HWR
    const doors = arm.corner && arm.entries?.length ? arm.entries : [null];
    const typesTry = [u.unitType, ...(k > 0 ? [TYPES[k - 1]!] : [])];
    const door = (d: (typeof doors)[number]): Partial<FanArmSpec> => (d ? { entryEdge: d.edge, entry: [d.t0, d.t1] as [number, number] } : {});
    const small = typesTry[1];
    const fit = (t: string, d: (typeof doors)[number]): Partial<FanArmSpec> => ({ unitType: t, plateMode: 'fit' as const, fitBlend: ECK_FIT_BLEND, plateAreaF: PLATE_AREA_F[0], ...door(d) });
    const rectP = (t: string, f: number, d: (typeof doors)[number]): Partial<FanArmSpec> => ({ unitType: t, plateMode: 'rect' as const, plateAreaF: f, ...door(d) });
    const bigType = k >= 3;
    const tries: Partial<FanArmSpec>[] = arm.corner
      ? [
          // Kreuzteilung. Reihenfolge nach Messung 12.12.2026 (53 Formen, 96 Arme): die Eck-Platte (Wohnraum über der Polygonecke) trifft
          // im ersten Versuch (41 Arme, unter 1 s) oder fast nie – ein Fehlversuch kostet 3–12 s, die L-Platte ebenso (4 Treffer, 174 s
          // Fehlversuche). Die Rechteck-Platte an der Türkante kostet rund 1 s und traf 26-mal: sie kommt deshalb gleich nach der ersten
          // Eck-Platte, die teuren Platten zuletzt.
          // 3 und 4 Zi-Wohnungen (ab 5 Zimmern mit Küche): die Eck-Platte traf dort 1 von 33 Malen – erst nach den Rechteck-Platten
          ...(bigType ? [] : [fit(u.unitType, doors[0]!)]),
          // Rechteck-Platte (Quadrat 24 m mit 108 m² je Wohnung: in der L-Platte blieb mit der Tür an der Kernlängsseite ein Zimmer ohne
          // Fenster) – eigener Typ, dann ein Typ kleiner; die kleinere (Achteck/Sechseck Ø 26 m: die volle ragt über die schrägen Fassaden,
          // beim Setzen blieb die Wohnküche unter 20 m² bzw. ein Schlafzimmer abgeschnitten)
          ...doors.map((d) => rectP(u.unitType, 1, d)),
          ...doors.map((d) => rectP(u.unitType, RECT_SMALL_F, d)),
          ...doors.map((d) => rectP(u.unitType, RECT_BIG_F, d)),
          ...(small ? doors.map((d) => rectP(small, 1, d)) : []),
          ...(small ? doors.map((d) => rectP(small, RECT_SMALL_F, d)) : []),
          ...(bigType ? [fit(u.unitType, doors[0]!)] : []),
          // große L-Platte und die Eck-Platte an den übrigen Türlagen
          ...doors.map((d) => ({ unitType: u.unitType, plateAreaF: PLATE_AREA_F[0], ...door(d) })),
          ...doors.slice(1).map((d) => fit(u.unitType, d)),
          ...(small ? [fit(small, doors[0]!)] : []),
          { unitType: small ?? u.unitType, plateAreaF: PLATE_AREA_F[0], storage: true },
        ]
      : [
          // Windmühle: große, dann kleine Platte; danach ein Typ kleiner (Streifen des Fünfspänners: Fassade nur an der Stirn – flachere
          // Platten, die Wohnräume wachsen beim Setzen bis an die Fassade)
          ...typesTry.flatMap((t) => (arm.rightWall ? [...PLATE_AREA_F, ...STRIP_AREA_F] : PLATE_AREA_F).map((f) => ({ unitType: t, plateAreaF: f }))),
          // Streifen mit abgeknickten Trennwänden (Fünfeck: zur Fassade bis doppelt so breit wie am Kern): breitere Platte, die Räume
          // an der Fassade bekommen ihre Breite (Fünfeck schief/Ø 26/Ø 34: Kernbreite 7,5 m plante nie)
          ...(arm.rightWall && arm.party?.length ? typesTry.flatMap((t) => [...PLATE_AREA_F.map((f) => ({ unitType: t, plateAreaF: f, stripWide: 0.5 })), { unitType: t, plateAreaF: PLATE_AREA_F[0], stripWide: 1 }]) : []),
          { unitType: small ?? u.unitType, plateAreaF: PLATE_AREA_F[0], storage: true },
        ];
    const spec = tries.reduceRight<FanArmSpec | undefined>((next, t) => ({ ...base, ...t, ...(next ? { alt: next } : {}) }), undefined)!;
    const end = { x: arm.origin.x + arm.ex.x * arm.coreLen, y: arm.origin.y + arm.ex.y * arm.coreLen };
    return {
      centerline: [{ x: arm.origin.x, y: arm.origin.y }, end],
      width: 10,
      numberOfFloors: n,
      firstFloorHeight: first,
      floorHeight: typical,
      partyEnds: {},
      buildingRotationDeg: b.transformation?.rotation ?? 0,
      fanArm: spec,
    } as BlockGeometry;
  });
}
