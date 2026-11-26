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
import { ringCornerVariant } from './ringCorner';
import { adjustAreas, checked, dropOutside, fromFrame, placeWarped, unionClip, planMapOf, planPolygon, planToWorld, polyAreaM, profileOf, toFrame, withVariants, type EdgeWarp, type KnotCheck, type KnotProfile } from './keil';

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
  /** Ring, Eckzimmer (Nutzer 25.11.2026): die Platte rechnet je Fassadenecke eine Zimmerbreite ein, ein Schlafraum an der Fassade nimmt die
   * ganze Eckzone auf (zwei Fassaden) statt der Wohnküche */
  cornerRoom?: true;
  /** Ring, Durchblick (Nutzerskizze 26.11.2026): Wohnungstür um so viel (m) vom Türende der Treppenhauskante abgerückt */
  ringDoor?: number;
  /** Ring (Nutzer 24.11.2026): größte Wohnküche nach dem Setzen, m² – größer gilt der Grundriss in diesem Versuch als nicht passend */
  livingMaxM2?: number;
  /** Ring (Dok. 69 §23): rechte Seite ohne Fenster; Kanten ohne Fassade (Weltkoordinaten); Aufzug als Aussparung [0, w] × [0, d] */
  partyRight?: true;
  innerEdges?: [PtM, PtM][];
  liftNotch?: { w: number; d: number; x?: number };
  /** Ring: Treppenhauskante und Fassade als Ketten ab der Rahmenseite x = 0 (Weltkoordinaten) – Ring-Abbildung statt Randabbildung */
  ring?: { inner: PtM[]; facade: PtM[] };
  /** Ring, durchgesteckt (Nutzer 26.11.2026): Treppenhausseite = Fassade zum Laubengang am Innenhof (Fenster) */
  through?: true;
  /** Ring, durchgesteckt, Eckwohnung Variante A (Nutzer 26.11.2026): direkt konstruiert (host/ringCorner.ts) statt aus dem Generator */
  cornerA?: true;
  /** Treppenhaus des Rings (nur am ersten Arm): Kante, Luftraum, Treppenlauf mit Stufen, Aufzug */
  hall?: { edge: PtM[]; void: PtM[]; stair: PtM[][]; treads: [PtM, PtM][]; lift: PtM[]; court?: true };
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
const PARTY_WALL = 0.25;
/** Treppenhauswand an der Kerbe (m): bis an die Raumkante der Wohnung (Plattenwand EXT + 0,10) */
const CORE_WALL_T = 0.35;
/** Wohnungstypen der Engine von klein nach groß (Kette: ein Typ kleiner, wenn der eigene nicht plant) */
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
/** Eingang: Stück in der Mitte der Kernseite (m) */
const ENTRY = 1.8;

/**
 * Eck-Platte der Kette: halber Weg von der L-Platte zu den Halbseiten. Ganz bis an die Halbseiten (1) wuchsen die Schlafräume nicht mehr, die
 * Plattenecke ragte am Zwölfeck aber so weit über die Facetten, dass die Außenwand beim Setzen Keile zeichnete (Messung 22.11.2026)
 */
const ECK_FIT_BLEND = 0.5;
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

/** Umriss der Wohnung im Armrahmen */
function armLocal(a: FanArmSpec): P[] {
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
function inwardNormal(ring: P[], base: P): P {
  // auf einer Ecke: Gehrung (Winkelhalbierende, so lang, dass der Versatz auf beiden Kanten gleich ist)
  for (let i = 0; i < ring.length; i++) {
    const v = ring[i]!;
    if (Math.hypot(v.x - base.x, v.y - base.y) > 0.02) continue;
    const a = ring[(i - 1 + ring.length) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    const n1 = inwardNormal(ring, { x: (a.x + v.x) / 2, y: (a.y + v.y) / 2 });
    const n2 = inwardNormal(ring, { x: (v.x + b.x) / 2, y: (v.y + b.y) / 2 });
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
function edges(local: P[]): { R: (y: number) => number; T: (x: number) => number; maxX: number; maxY: number } {
  const maxX = Math.max(...local.map((p) => p.x));
  const maxY = Math.max(...local.map((p) => p.y));
  const R = (y: number): number => {
    const yy = Math.max(1e-4, Math.min(maxY - 1e-4, y));
    const xs = scan(local, yy, true);
    return xs.length ? Math.max(...xs) : maxX;
  };
  const T = (x: number): number => {
    const xx = Math.max(1e-4, Math.min(maxX - 1e-4, x));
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
  if (a.ring) {
    // Ring (Dok. 69 §23): Platte zur Fassade hin gewichtet (RING_FACADE_W), so tief wie Fläche / Breite – die Zimmer liegen vorn an der
    // Fassade (Bandstruktur „Eingang hinten“), hinten bleiben Diele und Bad in der unverzerrten Zone (ringZone), der Rest der
    // Treppenhauskante gehört der Wohnküche
    const { innerLen, facadeLen } = ringLens(a);
    const f0 = a.plateAreaF ?? PLATE_AREA_F[0];
    // höchstens so breit, dass die Platte RING_MIN_DEPTH tief bleibt (Zimmer 4 m + Flur + Bad hinten; flache Platten am Fünfeck fanden kein Bad)
    // (mit Aufzug: Aufzug und Vorraum zählen zur Fläche, sonst wird die Aufzugswohnung schmaler als ihre Nachbarn – Fünfeck 800, 24.11.2026)
    const liftArea = a.liftNotch?.x !== undefined ? 2 * a.liftNotch.w * a.liftNotch.d : 0;
    let w = Math.min(innerLen + RING_FACADE_W * (facadeLen - innerLen), Math.max((innerLen + facadeLen) / 2, (polyAreaM(local) * f0 + liftArea) / RING_MIN_DEPTH));
    // senkrechte Wände (Nutzer 24.11.2026): die Zimmer außerhalb der Eckzonen im Maßstab 1 – Platte so breit wie die Fassade ohne die
    // Eckzonen (plus deren schmale Plattenstücke); nicht breiter als oben
    {
      const zs = ringFacadeZones(ringChains(a), RING_ZONE_DEPTH);
      // Eckzimmer (Nutzer 25.11.2026): jede Ecke trägt ein ganzes Zimmer – die Platte rechnet dafür eine Zimmerbreite statt der schmalen
      // Zone ein (die Enden an schrägen Trennwänden bleiben)
      const zw = (z: { a: number; b: number; w: number }) => (a.cornerRoom && z.a > 1e-6 && z.b < facadeLen - 1e-6 ? Math.max(z.w, RING_CORNER_ROOM_W) : z.w);
      const straight = facadeLen - zs.reduce((t, z) => t + z.b - z.a, 0) + zs.reduce((t, z) => t + zw(z), 0);
      w = Math.min(w, Math.max(innerLen, straight));
    }
    // Tiefe mit dem Plattenanteil der Kette (0,95 / 0,85): flachere Platten plant der Generator mit einer Fassade leichter
    // Aufzugsaussparung (Dok. 69 §23): die Platte verliert sie zusätzlich zur Wohnungsfläche (der Streifen dahinter gehört zur Halle)
    const ln = a.liftNotch;
    const lost = ln?.x !== undefined ? ln.w * ln.d : 0;
    // Aufzugswohnung: die Aussparung kostet Tiefe – die Platte bleibt RING_MIN_DEPTH tief (sonst kein Bad hinter dem Querband,
    // Fünfeck 800 mit breiteren Eckzonen, 24.11.2026)
    if (lost > 0) w = Math.min(w, Math.max(innerLen, (polyAreaM(local) * f0 + lost) / RING_MIN_DEPTH));
    return { X: fl(w), Y: fl((polyAreaM(local) * f0 + lost) / w), x0: 0, y0: 0 };
  }
  const { R, T, maxX, maxY } = edges(local);
  const f = a.plateAreaF ?? PLATE_AREA_F[0];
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

/** Kante liegt auf einer Trennlinie (x = 0, y = 0) oder – Kreuzteilung – an der Kerbe des Kernviertels */
function innerEdge(a: FanArmSpec, p: P, q: P): boolean {
  const e = 1e-3;
  if ((Math.abs(p.x) < e && Math.abs(q.x) < e) || (Math.abs(p.y) < e && Math.abs(q.y) < e)) return true;
  // Ring (Dok. 69 §23): Trennwände und Treppenhauskante ausdrücklich (Weltkoordinaten → Armrahmen)
  if (a.innerEdges) {
    const f = armFrame(a);
    const onSeg = (v: P, s0: P, s1: P) => {
      const dx = s1.x - s0.x;
      const dy = s1.y - s0.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = ((v.x - s0.x) * dx + (v.y - s0.y) * dy) / l2;
      return t >= -1e-3 && t <= 1 + 1e-3 && Math.abs((v.x - s0.x) * dy - (v.y - s0.y) * dx) / Math.sqrt(l2) < 2e-3;
    };
    for (const [s0w, s1w] of a.innerEdges) {
      const s0 = toFrame(f, s0w);
      const s1 = toFrame(f, s1w);
      if (onSeg(p, s0, s1) && onSeg(q, s0, s1)) return true;
    }
  }
  if (!a.corner) return false;
  return (Math.abs(p.x - a.coreLen) < e && Math.abs(q.x - a.coreLen) < e && Math.max(p.y, q.y) <= a.coreDepth + e) || (Math.abs(p.y - a.coreDepth) < e && Math.abs(q.y - a.coreDepth) < e && Math.max(p.x, q.x) <= a.coreLen + e);
}

/**
 * Generator-Eingabe eines Arms: Rechteck x ∈ [−EXT, X], y ∈ [−EXT, Y] im Armrahmen; unten (Kernseite und Trennwand zum Nachbararm) und
 * links (Trennwand) ohne Fenster, oben und rechts Fassade. Der Kern liegt als externer Kern unter der Platte, Eingang in der Mitte der
 * Kernseite. Eine Wohnung des Typs aus der Teilung.
 */
export function fanArmGenInput(block: BlockGeometry, a: FanArmSpec, project: ProjectSettings): (Extract<AdapterResult, { ok: true }> & { frame: FanArmFrame }) | { ok: false; reason_de: string } {
  // Eckwohnung A: kleine, sicher planbare Platte – ihre Variante ist nur die Hülle für ringCornerVariant
  const { X, Y, x0: px0, y0: py0 } = a.cornerA ? { X: 7, Y: 6.5, x0: 0, y0: 0 } : fanArmPlate(a);
  const rectMode = !!a.corner && a.plateMode === 'rect';
  if (X < 5 || Y < 5) return { ok: false, reason_de: 'Wohnung der Windmühle zu klein für einen Grundriss' };
  // Eckwohnung A: der Generator liefert nur die Hülle der Ausgabe (kleinste Wohnung), den Grundriss konstruiert ringCornerVariant
  const zi = ENGINE_UNIT_TO_ZI[a.cornerA ? 'Studio' : a.unitType];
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
      : planPolygon([{ x: -EXT, y: -EXT }, { x: X, y: -EXT }, { x: X, y: Y }, { x: -EXT, y: Y }], [a.through ? (a.ringDoor !== undefined ? null : ['gallery']) : nw, a.partyRight ? nw : null, null, nw], toPlan);
  const rect = (p0: PtM, p1: PtM): Polygon => {
    const p = toPlan(p0);
    const q = toPlan(p1);
    return { outer: [{ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, { x: Math.min(p.x, q.x), y: Math.max(p.y, q.y) }] };
  };
  // Eingang: wo der Vorraum des Windmühlen-Kerns die Kernseite berührt (Dok. 69 §14), sonst in der Mitte der Kernseite
  // Ring: Maße längs der Treppenhauskante auf die Plattenbreite, quer auf die Plattentiefe umgerechnet
  const rsc = a.ring ? ringScale(a, X, Y) : null;
  const mid = a.coreLen / 2;
  // Ring: Tür am linken Ende der Treppenhauskante (hinter der Aufzugsaussparung); so plante der Generator am ehesten (Messung 23.11.2026)
  // in der unverzerrten Zone am Türende (ringZone) im Maßstab 1
  const zsx = rsc ? (ringZone(a, X) > 0 ? 1 : rsc.sx) : 1;
  const ringLo = rsc ? (a.liftNotch && a.liftNotch.x === undefined ? fl(a.liftNotch.w * zsx) : 0) + 0.3 : 0;
  // Durchblick (Nutzerskizze 26.11.2026): Tür um ringDoor weiter in die Zone – Nachttrakt am Plattenende, Diele geradeaus in die Wohnküche
  // (höchstens bis kurz vor das Ende der unverzerrten Zone; schmaler als ein Schlafzimmer → kein Versuch)
  const zEnd = rsc && a.ringDoor !== undefined ? ringZone(a, X) || ringLens(a).innerLen : 0;
  const rDoor = rsc && a.ringDoor !== undefined ? fl(Math.min(a.ringDoor, zEnd - 0.25 - RING_ENTRY - ringLo)) : 0;
  if (rsc && a.ringDoor !== undefined && rDoor < RING_VIEW_DOOR_MIN) return { ok: false, reason_de: 'Treppenhauskante zu kurz für Schlafzimmer und Diele an der Tür' };
  const [e0, e1] = rsc ? [ringLo + rDoor, ringLo + rDoor + RING_ENTRY] : a.entry ?? [mid - ENTRY / 2, mid + ENTRY / 2];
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
        polygon: rect({ x: 0, y: -EXT - a.coreDepth }, { x: rsc ? X : a.coreLen, y: -EXT }),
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
    dayZoneLossM2 = Math.round(Math.max(0, (X - dz.x0) * (Y - dz.y0) - (ring.length >= 3 ? polyAreaM(ring) : 0)) * 10) / 10;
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
    // Ring (Dok. 69 §23): die Seiten sind Trennwände zu den Nachbarwohnungen, keine fensterlosen Fassaden
    ...(a.ring && !rectMode && !a.corner ? { partyWallSpans: [1, 3].map((e) => ({ edgeIndex: e, a: outline.outer[e]!, b: outline.outer[(e + 1) % 4]! })) } : {}),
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
      : a.liftNotch
      ? (() => {
          // Ring (Dok. 69 §23): Aufzug als Aussparung am linken Türende – L-Feld wie die Kerbe der Kreuzteilung
          const w = fl(a.liftNotch.w * zsx);
          const d = fl(a.liftNotch.d * (rsc?.sy ?? 1));
          if (a.liftNotch.x !== undefined && rsc) {
            // Aufzug am Ende der geraden Treppenhauskante (hinter der Zone am Türende): Aussparung auf der Platte über die abgebildete Länge
            const { innerLen } = ringLens(a);
            const xa = ringZone(a, X);
            const inv = (sv: number): number => (xa <= 0 ? (sv / innerLen) * X : sv <= xa ? sv : xa + (sv - xa) * ((X - xa) / Math.max(1e-6, innerLen - xa)));
            const n0 = fl(inv(a.liftNotch.x));
            const n1 = Math.min(X, Math.ceil(inv(a.liftNotch.x + a.liftNotch.w) / G - 1e-9) * G);
            // hinter dem Aufzug kaum noch Treppenhauskante: das Feld dahinter fiele auf ein schmales Stück – Aussparung bis zum Plattenende
            const atEnd = n1 >= X - 0.5 || innerLen - (a.liftNotch.x + a.liftNotch.w) < RING_LIFT_TAIL;
            return {
              fields: [{
                rect: planPolygon(atEnd
                  ? [{ x: 0, y: 0 }, { x: n0, y: 0 }, { x: n0, y: d }, { x: X, y: d }, { x: X, y: Y }, { x: 0, y: Y }]
                  : [{ x: 0, y: 0 }, { x: n0, y: 0 }, { x: n0, y: d }, { x: n1, y: d }, { x: n1, y: 0 }, { x: X, y: 0 }, { x: X, y: Y }, { x: 0, y: Y }],
                  atEnd ? [null, null, null, null, null, null] : [null, null, null, null, null, null, null, null], toPlan).outline,
                rects: atEnd
                  ? [rect({ x: 0, y: 0 }, { x: n0, y: d }), rect({ x: 0, y: d }, { x: X, y: Y })]
                  : [rect({ x: 0, y: 0 }, { x: n0, y: d }), rect({ x: n1, y: 0 }, { x: X, y: d }), rect({ x: 0, y: d }, { x: X, y: Y })],
                unitType: zi,
                ...(a.through && a.ringDoor === undefined ? {} : { backEntry: ringReach(a, X) }),
              }],
              tolMm: 625,
            };
          }
          return {
            fields: [{
              rect: planPolygon([{ x: w, y: 0 }, { x: X, y: 0 }, { x: X, y: Y }, { x: 0, y: Y }, { x: 0, y: d }, { x: w, y: d }], [null, null, null, null, null, null], toPlan).outline,
              rects: [rect({ x: w, y: 0 }, { x: X, y: d }), rect({ x: 0, y: d }, { x: X, y: Y })],
              unitType: zi,
              ...(a.ring && (!a.through || a.ringDoor !== undefined) ? { backEntry: ringReach(a, X) } : {}),
            }],
            tolMm: 625,
          };
        })()
      : { fields: [{ rect: rect({ x: 0, y: 0 }, { x: X, y: Y }), unitType: zi, ...(a.ring && (!a.through || a.ringDoor !== undefined) ? { backEntry: ringReach(a, X) } : {}) }], tolMm: 625 },
    pipeline: project.pipeline ?? 'v2',
    noFreeFallback: true,
    // D-11 gegen die echte Wohnung (nach dem Setzen), nicht gegen die Platte
    nufHintM2: Math.round(polyAreaM(a.polygon) * 0.8 * 10) / 10,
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

/** Ketten des Rings im Armrahmen und ihre Längen */
function ringChains(a: FanArmSpec): { inner: P[]; facade: P[]; innerLen: number; facadeLen: number } {
  const f = armFrame(a);
  const inner = a.ring!.inner.map((q) => toFrame(f, q));
  const facade = a.ring!.facade.map((q) => toFrame(f, q));
  const len = (c: P[]) => c.slice(1).reduce((t, q, i) => t + Math.hypot(q.x - c[i]!.x, q.y - c[i]!.y), 0);
  return { inner, facade, innerLen: len(inner), facadeLen: len(facade) };
}

function ringLens(a: FanArmSpec): { innerLen: number; facadeLen: number } {
  const c = ringChains(a);
  return { innerLen: c.innerLen, facadeLen: c.facadeLen };
}

/** Umrechnung Ring → Platte: längs der Treppenhauskante (sx) und quer (sy, mittlere Tiefe der Wohnung) */
function ringScale(a: FanArmSpec, X: number, Y: number): { sx: number; sy: number } {
  const c = ringChains(a);
  const depth = polyAreaM(armLocal(a)) / ((c.innerLen + c.facadeLen) / 2);
  return { sx: X / (c.innerLen || 1), sy: Y / (depth || 1) };
}

/**
 * Unverzerrte Zone am Türende (Dok. 69 §23 Stufe 4): auf der Treppenhauskante x ∈ [0, xa] im Maßstab 1 (Aufzug, Stich, Bad, WC behalten
 * ihre Breite), der Rest der Platte linear auf den Rest der Kante. 0, wenn die Kante nicht kürzer als die Platte ist.
 */
function ringZone(a: FanArmSpec, X: number): number {
  const c = ringChains(a);
  if (c.innerLen >= X - 1e-6) return 0;
  // bis zum ersten Knick der Treppenhauskante (dahinter dreht die Kante, Bad und WC würden geknickt); flache Knicke zählen als gerade
  let straight = 0;
  for (let i = 1; i < c.inner.length; i++) {
    straight += Math.hypot(c.inner[i]!.x - c.inner[i - 1]!.x, c.inner[i]!.y - c.inner[i - 1]!.y);
    if (i + 1 >= c.inner.length) break;
    const u = { x: c.inner[i]!.x - c.inner[i - 1]!.x, y: c.inner[i]!.y - c.inner[i - 1]!.y };
    const w = { x: c.inner[i + 1]!.x - c.inner[i]!.x, y: c.inner[i + 1]!.y - c.inner[i]!.y };
    const turn = (Math.acos(Math.max(-1, Math.min(1, (u.x * w.x + u.y * w.y) / ((Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y)) || 1)))) * 180) / Math.PI;
    if (turn >= RING_FLAT_KNOT_DEG) break;
  }
  // Aufzug am Ende der geraden Kante: die Zone endet davor
  const liftAt = a.liftNotch?.x;
  // Aufzug am Ende der geraden Kante: er gehört zur Zone (Maßstab 1); sonst würde er auf den Rest der Platte gedehnt (Sechseck 906:
  // 2,1 m Aufzug auf 6,75 m Platte, kein Grundgerüst, 24.11.2026)
  if (liftAt !== undefined) return Math.max(0, fl(Math.min(c.innerLen - 0.3, liftAt + (a.liftNotch?.w ?? 0))));
  // Durchblick: die Zone reicht über Nachttrakt und Diele (Tür + 2 m)
  const zone = a.ringDoor !== undefined ? Math.max(RING_ZONE, a.ringDoor + 0.3 + RING_ENTRY + 2) : RING_ZONE;
  return Math.max(0, fl(Math.min(c.innerLen - 0.5, straight, liftAt ?? Infinity, (liftAt === undefined ? a.liftNotch?.w ?? 0 : 0) + zone)));
}
/** Reichweite der hinteren Räume für den Generator (AnchoredField.backEntry, m): die unverzerrte Zone, sonst Eingang hinten ohne Grenze */
function ringReach(a: FanArmSpec, X: number): number | true {
  const xa = ringZone(a, X);
  return xa > 0 ? xa : true;
}
/** Durchblick (Nutzerskizze 26.11.2026): Abstand der Wohnungstür vom Türende der Treppenhauskante (Schlafzimmer + Wand), m */
const RING_VIEW_DOOR = 3.5;
/** kleinster Abstand der Tür vom Türende (schmalstes Schlafzimmer 2,875 m + Wand), m */
const RING_VIEW_DOOR_MIN = 3.0;
/** durchgesteckt, schmale Wohnungen: Tür gleich hinter dem Schlafzimmer, m */
const RING_VIEW_DOOR_THROUGH = 3.0;
/** Durchblick mit zwei Schlafräumen am Nachtflur (4 Zi): Tür hinter beiden, m */
const RING_VIEW_DOOR_2 = 6.5;
/** Plattenbreite im Ring: Anteil des Wegs von der Treppenhauskante zur Fassade (0,5 = Mittel) */
const RING_FACADE_W = 0.7;
/** kleinste Plattentiefe im Ring, m */
const RING_MIN_DEPTH = 7.0;
/** Breite der unverzerrten Zone hinter Tür bzw. Aufzug: Tür 0,3 + Stich 1,5 + Bad 2,25 + WC 1,5 + Reserve ≈ 6,25 m */
const RING_ZONE = 6.25;
/** Knick der Treppenhauskante, der als gerade gilt (wie Engine FLAT_KNOT_DEG), Grad */
const RING_FLAT_KNOT_DEG = 25;
/** Türstück am Treppenhaus der Ring-Wohnung (schmaler als ENTRY: der Stich dahinter bleibt 1,375 m breit), m */
const RING_ENTRY = 1.125;
/** Eckzone: Breite als Anteil der Plattenlänge an der Ecke (je Seite), mindestens RING_KNOT_ZONE */
const RING_ZONE_PLATE_F = 0.2;
/** größte Wohnküche einer Ring-Wohnung im Versuch mit einem Zimmer mehr (Nutzer 24.11.2026), m² */
const RING_LIVING_MAX = 50;
/** Tiefe des starren hinteren Bands im Ring (Bad, WC, Diele), m */
const RING_BACK_BAND = 3.5;
/** Tiefe des starren vorderen Bands (Zimmer an der Fassade), m */
const RING_FRONT_BAND = 4;
/** Glättung der Fassadennormale (halbe Sehnenlänge), m */
const RING_NORMAL_SMOOTH = 1;
/** an den Trennwänden dreht die Fassadennormale auf deren Richtung, m */
const RING_PARTY_TURN = 1.5;
/** Plattenbreite einer Eckzone (die Spalten darin drehen um die Fassadenecke), m */
const RING_KNOT_ZONE = 0.25;
/** kürzeste Treppenhauskante hinter dem Aufzug, die noch ein Feld trägt, m */
const RING_LIFT_TAIL = 2;
/** Überblendung starr → Ring-Abbildung, m */
const RING_BLEND = 1.5;

/**
 * Tiefe der Zimmer an der Fassade (Ring): tiefster Raum an der Fassade bis RING_FRONT_MAX (die Wohnküche über die ganze Tiefe zählt nicht),
 * zwischen RING_FRONT_BAND und RING_FRONT_MAX
 */
function ringFrontDepth(v0: Record<string, unknown>, toA: (q: P) => P, Y: number): number {
  let dep = 0;
  for (const u of (v0.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? [])
    for (const r of u.rooms ?? []) {
      const ys = r.polygon.map((q) => toA(q).y);
      if (!ys.length || Math.max(...ys) < Y - 0.6) continue;
      const dd = Y - Math.min(...ys);
      if (dd <= RING_FRONT_MAX) dep = Math.max(dep, dd);
    }
  return Math.max(RING_FRONT_BAND, Math.min(RING_FRONT_MAX, dep + 0.2));
}
/** Spalten der Wände, die an die Fassade stoßen (Ring, Plattenmaß) */
function ringWallCols(v0: Record<string, unknown>, toA: (q: P) => P, Y: number): number[] {
  const out: number[] = [];
  for (const w of (v0.walls as { a: P; b: P; kind?: string }[] | undefined) ?? []) {
    const p = toA(w.a);
    const q = toA(w.b);
    if (Math.abs(p.x - q.x) > 0.02 || Math.max(p.y, q.y) < Y - 0.6 || Math.abs(p.y - q.y) < 0.5) continue;
    out.push((p.x + q.x) / 2);
  }
  return out;
}
/** Schlafräume an der Fassade (Ring, Plattenmaß): Spalten [x0, x1] */
function ringNightCols(v0: Record<string, unknown>, toA: (q: P) => P, Y: number): [number, number][] {
  const out: [number, number][] = [];
  for (const u of (v0.units as { rooms?: { type?: string; polygon: P[] }[] }[] | undefined) ?? [])
    for (const r of u.rooms ?? []) {
      if (r.type !== 'SCHLAFEN' && r.type !== 'ZIMMER') continue;
      const q = r.polygon.map(toA);
      if (!q.length || Math.max(...q.map((p) => p.y)) < Y - 0.6) continue;
      out.push([Math.min(...q.map((p) => p.x)), Math.max(...q.map((p) => p.x))]);
    }
  return out;
}
/** Plattenbreite eines Eckzimmers, m */
const RING_CORNER_ROOM_W = 3;
/** Eckzone im Raum: Abstand zu dessen Wänden, m; größte Verschiebung gegenüber der gleichmäßigen Teilung, m */
const RING_ZONE_ROOM_MARGIN = 0.4;
const RING_ZONE_SHIFT = 3.5;
/** größte Tiefe des starren vorderen Bands, m */
const RING_FRONT_MAX = 6.5;

/**
 * Eckzonen der Ring-Fassade (Dok. 69 §23, Nutzer 24.11.2026): Fassadenstücke, die je auf ein schmales Plattenstück fallen – die Enden an
 * schrägen Trennwänden und ±dEff·tan(θ/2) um jede konvexe Fassadenecke (dort laufen die Senkrechten beider Schenkel zusammen); w =
 * Plattenbreite der Zone
 */
function ringFacadeZones(c: { inner: P[]; facade: P[]; facadeLen: number }, dEff: number): { a: number; b: number; w: number }[] {
  const unit = (q: P): P => { const l = Math.hypot(q.x, q.y) || 1; return { x: q.x / l, y: q.y / l }; };
  const party0 = unit({ x: c.inner[0]!.x - c.facade[0]!.x, y: c.inner[0]!.y - c.facade[0]!.y });
  const party1 = unit({ x: c.inner[c.inner.length - 1]!.x - c.facade[c.facade.length - 1]!.x, y: c.inner[c.inner.length - 1]!.y - c.facade[c.facade.length - 1]!.y });
  const F = c.facadeLen || 1;
  const lean = (party: P, a0: P, a1: P): number => {
    // Neigung der Trennwand gegen die Fassadennormale, positiv = in die Wohnung hinein
    const t = unit({ x: a1.x - a0.x, y: a1.y - a0.y });
    const along = party.x * t.x + party.y * t.y;
    const nrm = Math.abs(party.x * -t.y + party.y * t.x);
    return nrm > 1e-6 ? along / nrm : 0;
  };
  const fn = c.facade.length;
  const s0 = Math.max(0, Math.min(0.3 * F, dEff * lean(party0, c.facade[0]!, c.facade[1]!)));
  const s1 = Math.max(0, Math.min(0.3 * F, dEff * lean(party1, c.facade[fn - 1]!, c.facade[fn - 2]!)));
  // Zonen der Fassade, die je auf ein schmales Plattenstück fallen: die Enden an schrägen Trennwänden (s0, s1) und um jede konvexe
  // Fassadenecke ±dEff·tan(θ/2) – dort laufen die Senkrechten beider Schenkel zusammen; das Eckzimmer bekommt das Stück um die Ecke,
  // seine Seitenwände stehen senkrecht auf den geraden Schenkeln (Nutzer 24.11.2026)
  const zones: { a: number; b: number; w: number }[] = [];
  if (s0 > 0.3) zones.push({ a: 0, b: s0, w: RING_PARTY_TURN });
  {
    const im = along(c.inner, 0.5);
    let acc = 0;
    for (let k = 1; k + 1 < fn; k++) {
      const p0 = c.facade[k - 1]!, p1 = c.facade[k]!, p2 = c.facade[k + 1]!;
      acc += Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const u = unit({ x: p1.x - p0.x, y: p1.y - p0.y });
      const w = unit({ x: p2.x - p1.x, y: p2.y - p1.y });
      let nIn = { x: -u.y, y: u.x };
      if (nIn.x * (im.x - p1.x) + nIn.y * (im.y - p1.y) < 0) nIn = { x: -nIn.x, y: -nIn.y };
      if (w.x * nIn.x + w.y * nIn.y <= 0.02) continue;
      const th = Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y)));
      // flache Knicke (Ellipse, Freiform) sind keine Ecken: dort glättet die Fassadennormale
      if ((th * 180) / Math.PI < RING_FLAT_KNOT_DEG) continue;
      const m = dEff * Math.tan(th / 2);
      zones.push({ a: Math.max(0, acc - m), b: Math.min(F, acc + m), w: Math.max(RING_KNOT_ZONE, RING_ZONE_PLATE_F * 2 * Math.min(m, acc, F - acc)) });
    }
  }
  if (s1 > 0.3) zones.push({ a: F - s1, b: F, w: RING_PARTY_TURN });
  zones.sort((p, q) => p.a - q.a);
  const zs: { a: number; b: number; w: number }[] = [];
  for (const z of zones) {
    const last = zs[zs.length - 1];
    if (last && z.a <= last.b) { last.b = Math.max(last.b, z.b); last.w = Math.max(last.w, z.w); } else zs.push({ ...z });
  }
  return zs;
}
/** Tiefe, bis zu der die Eckzonen der Plattenbreite zählen (vorderes Band + halbe Überblendung), m */
const RING_ZONE_DEPTH = 5.25;

/** Plattenspalte x → Länge auf der Treppenhauskante (mit unverzerrter Zone am Türende) */
function ringInnerS(x: number, X: number, innerLen: number, xa: number): number {
  if (xa <= 0) return (x / X) * innerLen;
  if (x <= xa) return x;
  if (x >= X) return innerLen + (x - X) * ((innerLen - xa) / (X - xa));
  return xa + (x - xa) * ((innerLen - xa) / (X - xa));
}

/** Länge auf einem Linienzug am Schnitt mit dem Strahl p + t·d (t > 0), null ohne Schnitt */
function rayChainS(p: P, d: P, chain: P[]): number | null {
  let acc = 0;
  let best: { t: number; s: number } | null = null;
  for (let k = 1; k < chain.length; k++) {
    const a = chain[k - 1]!;
    const b = chain[k]!;
    const e = { x: b.x - a.x, y: b.y - a.y };
    const l = Math.hypot(e.x, e.y);
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) > 1e-9) {
      const w = { x: a.x - p.x, y: a.y - p.y };
      const t = (w.x * e.y - w.y * e.x) / den;
      const u = (w.x * d.y - w.y * d.x) / den;
      if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && (!best || t < best.t)) best = { t, s: acc + Math.max(0, Math.min(1, u)) * l };
    }
    acc += l;
  }
  return best ? best.s : null;
}

/**
 * Fassadenlänge je Plattenspalte (Ring): in der Zone [0, xa] der Punkt senkrecht gegenüber der Treppenhauskante (monoton gehalten), danach
 * linear bis zum Ende; inv = Umkehrung für die Knicke der Fassade
 */
function ringFacadeS(c: { inner: P[]; facade: P[]; innerLen: number; facadeLen: number }, xa: number, X: number): { s: (x: number) => number; inv: (s: number) => number } {
  const F = c.facadeLen;
  if (xa <= 0) return { s: (x) => (x / X) * F, inv: (sv) => (sv / F) * X };
  const mid = along(c.facade, 0.5);
  const perpS = (x: number): number => {
    const t = Math.max(1e-4, Math.min(c.innerLen - 1e-4, x));
    const p = along(c.inner, t / c.innerLen);
    const q = along(c.inner, Math.min(1, (t + 0.01) / c.innerLen));
    const p0 = along(c.inner, Math.max(0, (t - 0.01) / c.innerLen));
    const d0 = { x: q.x - p0.x, y: q.y - p0.y };
    let n = { x: -d0.y, y: d0.x };
    if (n.x * (mid.x - p.x) + n.y * (mid.y - p.y) < 0) n = { x: -n.x, y: -n.y };
    return rayChainS(p, n, c.facade) ?? (x / X) * F;
  };
  // Stützstellen in der Zone (monoton steigend, höchstens bis kurz vor das Fassadenende)
  const N = 24;
  const xs: number[] = [];
  const ss: number[] = [];
  for (let k = 0; k <= N; k++) {
    const x = (xa * k) / N;
    const sv = Math.min(F - 1, Math.max(perpS(x), ss.length ? ss[ss.length - 1]! : 0));
    xs.push(x);
    ss.push(sv);
  }
  const sA = ss[N]!;
  const s = (x: number): number => {
    if (x <= 0) return ss[0]! + x;
    if (x >= X) return F + (x - X) * ((F - sA) / (X - xa));
    if (x >= xa) return sA + (x - xa) * ((F - sA) / (X - xa));
    const k = Math.min(N - 1, Math.floor((x / xa) * N));
    return ss[k]! + ((x - xs[k]!) / (xs[k + 1]! - xs[k]!)) * (ss[k + 1]! - ss[k]!);
  };
  const inv = (sv: number): number => {
    if (sv >= sA) return xa + (sv - sA) * ((X - xa) / (F - sA));
    for (let k = 0; k < N; k++) if (sv <= ss[k + 1]! + 1e-9) return ss[k + 1]! - ss[k]! > 1e-9 ? xs[k]! + ((sv - ss[k]!) / (ss[k + 1]! - ss[k]!)) * (xs[k + 1]! - xs[k]!) : xs[k]!;
    return xa;
  };
  return { s, inv };
}

/**
 * Ring-Abbildung (Dok. 69 §23): die Platte [0, X] × [0, Y] wird zwischen Treppenhauskante (y = 0) und Fassade (y = Y) aufgespannt – die
 * Spalte x verbindet den Punkt der Treppenhauskante beim Anteil x / X ihrer Länge mit dem Punkt der Fassade beim selben Anteil. So füllt
 * die Wohnung den Keil von der schmalen Seite am Treppenhaus bis zur breiten Fassade; die Trennwände (x = 0, x = X) sind die Ränder.
 */
function ringWarp(a: FanArmSpec, X: number, Y: number, frontBand = RING_FRONT_BAND, wallCols?: number[], nightCols?: [number, number][]): EdgeWarp {
  const c = ringChains(a);
  const xa = ringZone(a, X);
  const at = (chain: P[], L: number, u: number): P => {
    // jenseits der Enden geradlinig verlängert (halbe Trennwand)
    if (u <= 0) {
      const a0 = chain[0]!;
      const a1 = chain[1]!;
      const l = Math.hypot(a1.x - a0.x, a1.y - a0.y) || 1;
      return { x: a0.x + ((a1.x - a0.x) / l) * u * L, y: a0.y + ((a1.y - a0.y) / l) * u * L };
    }
    if (u >= 1) {
      const a0 = chain[chain.length - 2]!;
      const a1 = chain[chain.length - 1]!;
      const l = Math.hypot(a1.x - a0.x, a1.y - a0.y) || 1;
      return { x: a1.x + ((a1.x - a0.x) / l) * (u - 1) * L, y: a1.y + ((a1.y - a0.y) / l) * (u - 1) * L };
    }
    return along(chain, u);
  };
  // Fassadenseite beim Anteil x / X
  let sF = ringFacadeS(c, 0, X);
  // Stützstellen der Fassadenteilung (Ränder der Eckzonen): dort knickt die Abbildung, Raumkanten werden dort geteilt
  let zoneCols: number[] = [];
  // Eckzonen um konvexe Fassadenecken (Fassadenlänge a…b, Ecke sc)
  let cornerZones: { a: number; b: number; sc: number }[] = [];
  // hinteres Band (Diele, Bad, WC): starr senkrecht zur Treppenhauskante (Bad und WC bleiben Rechtecke, Nutzer 23.11.2026); darüber
  // linear zur Fassade
  const yb = xa > 0 ? Math.min(RING_BACK_BAND, 0.45 * Y) : 0;
  const mid = along(c.facade, 0.5);
  const normalAt = (sv: number): P => {
    const L = c.innerLen || 1;
    const p0 = at(c.inner, L, (sv - 0.05) / L);
    const p1 = at(c.inner, L, (sv + 0.05) / L);
    let n = { x: -(p1.y - p0.y), y: p1.x - p0.x };
    const l = Math.hypot(n.x, n.y) || 1;
    n = { x: n.x / l, y: n.y / l };
    const i = at(c.inner, L, sv / L);
    return n.x * (mid.x - i.x) + n.y * (mid.y - i.y) < 0 ? { x: -n.x, y: -n.y } : n;
  };
  // Richtung von der Fassade nach innen: Normale der Sehne ±RING_NORMAL_SMOOTH (glättet Vielecksecken), an den Rändern (≤ 2 m) zur
  // Trennwand gedreht (radiale Trennwände stehen schräg zur Fassade)
  const innerMid = along(c.inner, 0.5);
  const unit = (q: P): P => { const l = Math.hypot(q.x, q.y) || 1; return { x: q.x / l, y: q.y / l }; };
  const party0 = unit({ x: c.inner[0]!.x - c.facade[0]!.x, y: c.inner[0]!.y - c.facade[0]!.y });
  const party1 = unit({ x: c.inner[c.inner.length - 1]!.x - c.facade[c.facade.length - 1]!.x, y: c.inner[c.inner.length - 1]!.y - c.facade[c.facade.length - 1]!.y });
  // Fassadenteilung (Dok. 69 §23, Nutzer 24.11.2026 „kaum eine Wand trifft rechtwinklig“): die Spalten stehen bis RING_FRONT_BAND +
  // RING_BLEND/2 senkrecht zur Fassade; damit sie dort nicht über schräge Trennwände hinausragen, beginnen sie um den Überhang s0 / s1
  // vom Fassadenende – die Räume an den Trennwänden (Plattenrand bis RING_PARTY_TURN) nehmen den Keil auf
  {
    const F = c.facadeLen || 1;
    // Durchblick (Nutzerskizze 26.11.2026): die Ecke gehört der Wohnküche mit Loggia – die Eckzone nur so tief wie die Loggia, sonst nähme
    // sie dem Zimmer an der Trennwand den Schenkel
    const zones = ringFacadeZones(c, a.ringDoor !== undefined ? RING_LOGGIA_D + 0.5 : frontBand + RING_BLEND / 2);
    // überlappende Zonen zusammenlegen
    zones.sort((p, q) => p.a - q.a);
    const zs: { a: number; b: number; w: number }[] = [];
    for (const z of zones) {
      const last = zs[zs.length - 1];
      if (last && z.a <= last.b) { last.b = Math.max(last.b, z.b); last.w = Math.max(last.w, z.w); } else zs.push({ ...z });
    }
    // höchstens 60 % der Fassade in Zonen, mindestens 40 % der Platte außerhalb
    const zLen = zs.reduce((t, z) => t + z.b - z.a, 0);
    const zW = zs.reduce((t, z) => t + z.w, 0);
    const fz = Math.min(1, (0.6 * F) / (zLen || 1));
    const fw = Math.min(1, (0.6 * X) / (zW || 1));
    for (const z of zs) {
      const mid = (z.a + z.b) / 2;
      const half = ((z.b - z.a) / 2) * fz;
      z.a = z.a === 0 ? 0 : z.b === F ? F - 2 * half : mid - half;
      z.b = z.a + 2 * half;
      z.w *= fw;
    }
    // Zone am Türende (Nutzerskizze 26.11.2026, Diele bis tief in die Wohnung): dort liegt die Fassade senkrecht gegenüber der
    // Treppenhauskante – Spalten bleiben über die ganze Tiefe senkrecht (sonst kippt die Dielenwand zwischen den starren Bändern)
    const perp = xa > 0 ? ringFacadeS(c, xa, X) : null;
    const sA = perp ? perp.s(xa) : 0;
    const usePerp = a.ringDoor !== undefined && !!perp && perp.s(0) < 0.05 && zs.every((z) => z.a >= sA + 0.5) && sA < F - 2;
    const x00 = usePerp ? xa : 0;
    const s00 = usePerp ? sA : 0;
    const slope = (F - s00 - zs.reduce((t, z) => t + z.b - z.a, 0)) / (X - x00 - zs.reduce((t, z) => t + z.w, 0));
    // Stützstellen (x, s)
    const xs: number[] = usePerp ? [0, ...Array.from({ length: 12 }, (_, k) => (xa * (k + 1)) / 12)] : [0];
    const ss: number[] = usePerp ? xs.map((x) => perp!.s(x)) : [0];
    const restW = (i: number) => zs.slice(i + 1).reduce((t, z) => t + z.w, 0);
    for (let zi = 0; zi < zs.length; zi++) {
      const z = zs[zi]!;
      let x0 = xs[xs.length - 1]! + (z.a - ss[ss.length - 1]!) / slope;
      // Eckzone in einen Raum des Grundrisses legen (keine Zimmerwand läuft in die Ecke): nächster Raum an der Fassade, der die Zone trägt
      if (wallCols && z.a > 0 && z.b < F) {
        const cols = [0, ...wallCols.filter((x) => x > 0.2 && x < X - 0.2).sort((p, q) => p - q), X];
        const lo = xs[xs.length - 1]! + 0.3;
        // die Zone darf schmaler werden, damit sie ganz in einem Raum liegt (sonst läuft dessen Wand schräg in die Ecke); bevorzugt der
        // breiteste Raum in der Nähe (meist die Wohnküche)
        let best: { x: number; d: number; w: number; score: number } | null = null;
        for (let k = 0; k + 1 < cols.length; k++) {
          // nutzbar ab dem Ende der vorigen Zone (die Zone darf schmaler werden, wenn der Raum dahinter nur noch ein Stück frei hat)
          const usable = cols[k + 1]! - Math.max(cols[k]! + RING_ZONE_ROOM_MARGIN, lo) - RING_ZONE_ROOM_MARGIN;
          const w = Math.min(z.w, usable);
          if (w < RING_KNOT_ZONE - 1e-9) continue;
          const hi = X - restW(zi) - w - 0.3;
          const l = Math.max(lo, cols[k]! + RING_ZONE_ROOM_MARGIN);
          const r = Math.min(hi, cols[k + 1]! - RING_ZONE_ROOM_MARGIN - w);
          if (r < l) continue;
          const x = Math.max(l, Math.min(r, x0));
          const d = Math.abs(x - x0);
          // Ecke der Wohnküche (Nutzerskizze 26.11.2026, Loggia über Eck): ohne Eckzimmer nicht in einen Schlafraum
          const night = !a.cornerRoom && !!nightCols?.some(([r0, r1]) => r0 < cols[k + 1]! - 0.3 && r1 > cols[k]! + 0.3);
          const score = d - 1.5 * w + (night ? 10 : 0);
          if (d <= RING_ZONE_SHIFT && (!best || score < best.score)) best = { x, d, w, score };
        }
        // Eckzimmer: ein Schlafraum ganz in der Zone (seine Wände sind die Zonenränder, senkrecht auf den Schenkeln)
        if (a.cornerRoom && nightCols?.length) {
          let nb: { x: number; w: number; d: number } | null = null;
          for (const [r0, r1] of nightCols) {
            const w = r1 - r0;
            if (r0 < lo - 1e-6 || r1 > X - restW(zi) - 0.3 + 1e-6) continue;
            const d = Math.abs(r0 + w / 2 - (x0 + z.w / 2));
            if (d <= RING_ZONE_SHIFT && (!nb || d < nb.d)) nb = { x: r0, w, d };
          }
          if (nb) best = { x: nb.x, d: nb.d, w: nb.w, score: -1e9 };
        }
        if (best) {
          x0 = best.x;
          z.w = best.w;
        }
      }
      if (z.a > ss[ss.length - 1]! + 1e-9) { xs.push(x0); ss.push(z.a); }
      xs.push(xs[xs.length - 1]! + z.w);
      ss.push(z.b);
    }
    if (ss[ss.length - 1]! < F - 1e-9) { xs.push(X); ss.push(F); } else xs[xs.length - 1] = X;
    const sx = (x: number): number => {
      for (let k = 1; k < xs.length; k++) if (x <= xs[k]! + 1e-12) return ss[k - 1]! + ((x - xs[k - 1]!) / Math.max(1e-9, xs[k]! - xs[k - 1]!)) * (ss[k]! - ss[k - 1]!);
      return F;
    };
    const inv = (sv: number): number => {
      for (let k = 1; k < ss.length; k++) if (sv <= ss[k]! + 1e-12) return xs[k - 1]! + ((sv - ss[k - 1]!) / Math.max(1e-9, ss[k]! - ss[k - 1]!)) * (xs[k]! - xs[k - 1]!);
      return X;
    };
    sF = { s: (x) => (x <= 0 || x >= X ? (x / X) * F : sx(x)), inv };
    zoneCols = xs.slice(1, -1);
    cornerZones = zs.filter((z) => z.a > 1e-6 && z.b < F - 1e-6).map((z) => ({ a: z.a, b: z.b, sc: (z.a + z.b) / 2 }));
  }
  const facadeDir = (x: number): P => {
    const sv = sF.s(x);
    const F = c.facadeLen || 1;
    const hs = RING_NORMAL_SMOOTH;
    const q0 = at(c.facade, F, (sv - hs) / F);
    const q1 = at(c.facade, F, (sv + hs) / F);
    let n = unit({ x: -(q1.y - q0.y), y: q1.x - q0.x });
    const o = at(c.facade, F, sv / F);
    if (n.x * (innerMid.x - o.x) + n.y * (innerMid.y - o.y) < 0) n = { x: -n.x, y: -n.y };
    const t0 = Math.max(0, Math.min(1, x / RING_PARTY_TURN));
    const t1 = Math.max(0, Math.min(1, (X - x) / RING_PARTY_TURN));
    if (t0 < 1) n = unit({ x: party0.x + t0 * (n.x - party0.x), y: party0.y + t0 * (n.y - party0.y) });
    if (t1 < 1) n = unit({ x: party1.x + t1 * (n.x - party1.x), y: party1.y + t1 * (n.y - party1.y) });
    return n;
  };
  // Treppenhauspunkt je Spalte (Nutzer 24.11.2026: auch tiefe Wände rechtwinklig zur Außenwand): hinter der Zone am Türende der Fußpunkt
  // der Fassadensenkrechten auf der Treppenhauskante, längs der Kante monoton (wo sich Senkrechte an einer Ecke kreuzen, gemittelt)
  const sInAt = ((): ((x: number) => number) => {
    const Li = c.innerLen || 1;
    const N = 200;
    const vals: number[] = [];
    for (let k = 0; k <= N; k++) {
      const x = (X * k) / N;
      if (x <= xa || k === 0) { vals.push(ringInnerS(x, X, Li, xa)); continue; }
      if (k === N) { vals.push(Li); continue; }
      const o = at(c.facade, c.facadeLen, sF.s(x) / (c.facadeLen || 1));
      const n = facadeDir(x);
      const hit = rayChainS({ x: o.x - n.x * 0.01, y: o.y - n.y * 0.01 }, n, c.inner);
      vals.push(hit ?? ringInnerS(x, X, Li, xa));
    }
    // Pool Adjacent Violators: monoton steigend, nur hinter der Zone (die Zone am Türende bleibt im Maßstab 1)
    const k0 = vals.findIndex((_, k) => (X * k) / N > xa);
    const base = k0 > 0 ? vals[k0 - 1]! : 0;
    const head = k0 > 0 ? vals.slice(0, k0) : [];
    const blocks: { v: number; w: number }[] = [];
    for (const v0 of k0 > 0 ? vals.slice(k0) : vals) {
      const v = Math.max(base, v0);
      blocks.push({ v, w: 1 });
      while (blocks.length > 1 && blocks[blocks.length - 2]!.v > blocks[blocks.length - 1]!.v) {
        const b2 = blocks.pop()!;
        const b1 = blocks.pop()!;
        blocks.push({ v: (b1.v * b1.w + b2.v * b2.w) / (b1.w + b2.w), w: b1.w + b2.w });
      }
    }
    const mono: number[] = [...head];
    for (const b of blocks) for (let k = 0; k < b.w; k++) mono.push(Math.max(0, Math.min(Li, b.v)));
    return (x: number) => {
      if (x <= xa || x <= 0 || x >= X) return ringInnerS(x, X, Li, xa);
      const t = (x / X) * N;
      const k = Math.min(N - 1, Math.floor(t));
      return mono[k]! + (t - k) * (mono[k + 1]! - mono[k]!);
    };
  })();
  const f = ((p: P): P => {
    const sv = sInAt(p.x);
    const i = at(c.inner, c.innerLen, sv / (c.innerLen || 1));
    const o = at(c.facade, c.facadeLen, sF.s(p.x) / (c.facadeLen || 1));
    const v = p.y / Y;
    const lin = { x: i.x + v * (o.x - i.x), y: i.y + v * (o.y - i.y) };
    const ramp = (t: number) => (t <= 0 ? 1 : t >= 1 ? 0 : 1 - t * t * (3 - 2 * t));
    // vorderes Band (Zimmer, Dok. 69 §23 drei Schalen): starr senkrecht zur Fassade (geglättete Normale), an den Trennwänden in deren Richtung
    const d = Y - p.y;
    const wf = ramp((d - frontBand) / RING_BLEND);
    // hinteres Band (Diele, Bad, WC): starr senkrecht zur Treppenhauskante in der Zone am Türende
    // das vordere Band hat Vorrang (Wände der Zimmer ganz senkrecht zur Fassade, Nutzer 24.11.2026)
    const w = (yb > 0 ? ramp((p.x - xa) / RING_BLEND) * ramp((p.y - yb) / RING_BLEND) : 0) * (1 - wf);
    if (w <= 0 && wf <= 0) return lin;
    const k = w + wf > 1 ? 1 / (w + wf) : 1;
    let out = lin;
    if (w > 0) {
      // Bad, WC, Diele: Maßstab 1 an der Treppenhauskante (nicht der gemittelte Fußpunkt)
      const sb = ringInnerS(p.x, X, c.innerLen, xa);
      const ib = at(c.inner, c.innerLen, sb / (c.innerLen || 1));
      let n = normalAt(sb);
      // an der Trennwand x = 0 in deren Richtung (radiale Trennwände stehen schräg zur Treppenhauskante)
      const t0 = Math.max(0, Math.min(1, p.x / 1.5));
      if (t0 < 1) n = unit({ x: -party0.x + t0 * (n.x + party0.x), y: -party0.y + t0 * (n.y + party0.y) });
      const rig = { x: ib.x + n.x * p.y, y: ib.y + n.y * p.y };
      out = { x: out.x + k * w * (rig.x - lin.x), y: out.y + k * w * (rig.y - lin.y) };
    }
    if (wf > 0) {
      const nf = facadeDir(p.x);
      let rigF = { x: o.x + nf.x * d, y: o.y + nf.y * d };
      // Eckzone (Eckzimmer, Nutzer 25.11.2026): die Senkrechten beider Schenkel kreuzen sich innen – in der Zone läuft die Tiefe d parallel
      // zu beiden Schenkeln bis zum Gehrungspunkt; die Zonenränder bleiben senkrecht auf ihrem Schenkel
      {
        const sv = sF.s(p.x);
        const cz = cornerZones.find((z) => sv > z.a && sv < z.b);
        if (cz) {
          const F = c.facadeLen || 1;
          const cp = at(c.facade, F, cz.sc / F);
          const m = (cz.b - cz.a) / 2;
          const pA = at(c.facade, F, (cz.sc - m) / F);
          const pB = at(c.facade, F, (cz.sc + m) / F);
          const uA = unit({ x: pA.x - cp.x, y: pA.y - cp.y });
          const uB = unit({ x: pB.x - cp.x, y: pB.y - cp.y });
          const inward = (u: P): P => { const n = { x: -u.y, y: u.x }; return n.x * (innerMid.x - cp.x) + n.y * (innerMid.y - cp.y) < 0 ? { x: -n.x, y: -n.y } : n; };
          const alpha = Math.acos(Math.max(-1, Math.min(1, uA.x * uB.x + uA.y * uB.y)));
          const tH = Math.tan((Math.PI - alpha) / 2);
          const onA = sv < cz.sc;
          const u = onA ? uA : uB;
          const n = inward(u);
          const r = Math.abs(sv - cz.sc);
          const dT = Math.min(d * tH, 0.999 * m);
          const t = dT + (r / Math.max(1e-9, m)) * (m - dT);
          rigF = { x: cp.x + u.x * t + n.x * d, y: cp.y + u.y * t + n.y * d };
        }
      }
      out = { x: out.x + k * wf * (rigF.x - lin.x), y: out.y + k * wf * (rigF.y - lin.y) };
    }
    return out;
  }) as EdgeWarp;
  f.interior = f;
  f.isEdge = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => q.y >= Y - WALL - 0.01);
  // Knicke beider Ketten als Plattenspalten (Treppenhauskante über die Umkehrung der Zonenabbildung), dazu das Ende der Zone
  const sInv = (sv: number): number => (xa <= 0 ? (sv / (c.innerLen || 1)) * X : sv <= xa ? sv : xa + (sv - xa) * ((X - xa) / (c.innerLen - xa)));
  const cols = [...knotsOf(c.inner).map((t) => sInv(t * c.innerLen)), ...knotsOf(c.facade).map((t) => sF.inv(t * c.facadeLen)), ...(xa > 0 ? [xa] : []), ...zoneCols];
  // Zeilen alle 0,5 m (Nutzer 24.11.2026: keine Löcher): hinter dem Zimmerstreifen knicken die Spalten zum Treppenhaus; ungeteilte lange
  // Raumkanten schnitten sonst quer durch und falteten den Raum (abgefastes Rechteck: 2,4 m² Loch in der Wohnküche)
  const rows: number[] = [];
  for (let y = 0.5; y < Y - 0.05; y += 0.5) rows.push(Math.round(y * 1000) / 1000);
  f.split = { rows, cols: [...new Set(cols.map((x) => Math.round(x * 1000) / 1000))] };
  return f;
}

/**
 * Randabbildung Platte → Wohnung (Armrahmen): Punkte im Band des rechten Plattenrands gehen auf den rechten Rand der Wohnung in
 * derselben Zeile (R(y)), Punkte im Band des oberen Rands auf den oberen Rand in derselben Spalte (T(x)) – jeweils um ihren Abstand zum
 * Plattenrand senkrecht zur Fassadenkante nach innen versetzt, damit die Außenwand auch an flach liegenden Kanten ihre Dicke behält;
 * alles andere bleibt (Innenwände gerade). Die Plattenecke (beide
 * Bänder) wird als Fläche zwischen den Enden beider Ränder und der Fassadenecke abgebildet (Coons-Fläche): so folgt die Außenwand auch
 * dort dem Vieleck, wo die Fassade um eine Ecke läuft.
 */
export function fanArmWarp(a: FanArmSpec, X: number, Y: number, px0 = 0, py0 = 0): EdgeWarp {
  const local = armLocal(a);
  const { R, T } = edges(local);
  // Rechteckplatte der Kreuzteilung: linker bzw. unterer Plattenrand auf den Rand der Wohnung (Trennwand x = 0 bzw. y = 0 jenseits des Kerns)
  const minX = (y: number): number => { const xs = scan(local, Math.max(1e-4, y), true); return xs.length ? Math.min(...xs) : 0; };
  const minY = (x: number): number => { const ys = scan(local, Math.max(1e-4, x), false); return ys.length ? Math.min(...ys) : 0; };
  const pre = (p: P): P => {
    let q = p;
    if (px0 > 0 && q.x <= px0 + WALL + 0.1) q = { x: q.x + minX(q.y) - px0, y: q.y };
    if (py0 > 0 && q.y <= py0 + WALL + 0.1) q = { x: q.x, y: q.y + minY(q.x) - py0 };
    return q;
  };
  const band = WALL + 0.1;
  const x0 = X - band;
  const y0 = Y - band;
  // Ecke: Enden der Ränder A (rechts, Zeile y0) und B (oben, Spalte x0); dazwischen die Fassade – ihr äußerster Punkt Q (größtes x + y)
  const A = { x: R(y0), y: y0 };
  const B = { x: x0, y: T(x0) };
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
      const xc = Math.max(0, Math.min(X, p.x));
      const base = { x: xc, y: T(xc) };
      const n = inwardNormal(local, base);
      const d = Y - p.y;
      return { x: base.x + n.x * d + (p.x - xc), y: base.y + n.y * d };
    }
    return p;
  }) as EdgeWarp;
  // Räume und Innenwände: zeilen- bzw. spaltenweise (Innenwände bleiben gerade bis an die Fassade)
  f.interior = (p0: P): P => {
    const p = pre(p0);
    const c = corner(p);
    if (c) return c;
    let x = p.x;
    let y = p.y;
    if (p.x >= x0) x = p.x + R(Math.max(0, Math.min(Y, p.y))) - X;
    if (p.y >= y0) y = p.y + T(Math.max(0, x)) - Y;
    return { x, y };
  };
  // Wandstück der Fassade: ganz im Band des rechten oder des oberen Rands
  f.isEdge = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => q.x >= X - WALL - 0.01 || q.y >= Y - WALL - 0.01);
  const rows = [...new Set(local.map((p) => Math.round(p.y * 1000) / 1000))].filter((v) => v > 0 && v < y0);
  const cols = [...new Set(local.map((p) => Math.round(p.x * 1000) / 1000))].filter((v) => v > 0 && v < x0);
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
  const warp = a.ring ? ringWarp(a, frame.plate.X, frame.plate.Y) : fanArmWarp(a, frame.plate.X, frame.plate.Y, frame.plate.x0 ?? 0, frame.plate.y0 ?? 0);
  const d = dto as unknown as { variants?: Record<string, unknown>[] };
  if (!Array.isArray(d.variants)) return dto;
  if (a.cornerA) {
    const v0 = d.variants[0];
    const out = v0 ? ringCornerVariant(v0, a, ENGINE_UNIT_TO_ZI[a.unitType] ?? '4Zi') : null;
    if (!out) return { ...(dto as unknown as Record<string, unknown>), variants: [], notice_de: 'Wohnung der Windmühle: Eckwohnung A passt nicht – nächster Versuch' } as T;
    ringLoggia(out, a);
    if (a.core) (out.drawing as unknown[]).push(...coreDrawing(a));
    return withVariants(dto, [out]);
  }
  const pairs = d.variants.map((v0) => {
    // Ring: starres vorderes Band so tief wie die Zimmer an der Fassade (ihre Wände stehen ganz senkrecht zur Außenwand, Nutzer 24.11.2026)
    const fbD = a.ring ? ringFrontDepth(v0, toA, frame.plate.Y) : 0;
    const wD = a.ring ? ringWarp(a, frame.plate.X, frame.plate.Y, fbD, ringWallCols(v0, toA, frame.plate.Y), ringNightCols(v0, toA, frame.plate.Y)) : warp;
    const out = placeWarped(v0, toA, fromA, wD, [], false);
    // Faltung an der Vielecksecke (Platte ragt über die Ecke) aus den Raumumrissen schneiden
    for (const u of (out.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? []) for (const r of u.rooms ?? []) r.polygon = untangleRing(r.polygon);
    for (const it of (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? []) if (it.s === 'room' && it.k === 'poly') it.p = untangleRing(it.p);
    // Ring: Wände folgen derselben Abbildung wie die Räume (drei Schalen), gerade Ersatzwände liefen sonst diagonal durch die Räume
    if (!a.ring) rigidWalls(v0, out, a, frame, warp);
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
    if (a.ring) ringPartyWalls(out, a);
    if (a.ring) ringLoggia(out, a);
    dropOutside(out, out.outline as P[]);
    if (a.core) (out.drawing as unknown[]).push(...coreDrawing(a));
    adjustAreas(v0, out);
    shrinkAreas(v0, out);
    if (CORNER_NIGHT_ON && a.corner && flatCorner(a)) recheckMaxArea(out);
    if (a.ring && light) recheckWindows(out, light);
    return { before: v0, after: out };
  });
  // Ring (Nutzer 26.11.2026): Bäder niemals an der Außenfassade – am Laubengang bzw. Treppenhaus oder in der Mittelzone
  if (a.ring && pairs.length) {
    const fac = a.ring.facade;
    const segF = (q: P, p0: P, p1: P) => { const dx = p1.x - p0.x, dy = p1.y - p0.y; const t = Math.max(0, Math.min(1, ((q.x - p0.x) * dx + (q.y - p0.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(q.x - p0.x - dx * t, q.y - p0.y - dy * t); };
    const nearFac = (q: P) => fac.some((p0, i) => i + 1 < fac.length && segF(q, p0, fac[i + 1]!) < WALL + 0.15);
    const wetOk = ({ after }: { after: Record<string, unknown> }) =>
      ((after.units as { rooms?: { type?: string; label?: string; polygon: P[] }[] }[] | undefined) ?? []).every((u) =>
        (u.rooms ?? []).every((r) => {
          // Abstellräume (Nutzer 26.11.2026): nur in dunklen Mittelzonen – weder an der Fassade noch am Laubengang
          const store = r.type === 'ABSTELL' || r.type === 'HWR' || /^(Abstell|HWR|Dielennische)/.test(r.label ?? '');
          if (store) {
            const nearAny = (q: P) => nearFac(q) || (!!a.through && a.ring!.inner.some((p0, i) => i + 1 < a.ring!.inner.length && segF(q, p0, a.ring!.inner[i + 1]!) < 0.5));
            const onEdge = r.polygon.some((p0, i) => { const p1 = r.polygon[(i + 1) % r.polygon.length]!; return Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.5 && nearAny(p0) && nearAny(p1) && nearAny({ x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }); });
            return !onEdge;
          }
          if (!(r.type === 'BAD' || r.type === 'WC' || /^(Bad|WC)/.test(r.label ?? ''))) return true;
          // eine Raumkante längs der Fassade (beide Enden und die Mitte nahe der Fassade, länger als 0,5 m)
          const bad = r.polygon.some((p0, i) => { const p1 = r.polygon[(i + 1) % r.polygon.length]!; return Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.5 && nearFac(p0) && nearFac(p1) && nearFac({ x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }); });
          return !bad;
        }),
      );
    const kept = pairs.filter(wetOk);
    if (!kept.length) {
      const d0 = dto as unknown as Record<string, unknown>;
      return { ...d0, variants: [], notice_de: 'Wohnung der Windmühle: Bad an der Außenfassade bzw. Abstellraum an Fassade oder Laubengang – nächster Versuch' } as T;
    }
    pairs.splice(0, pairs.length, ...kept);
  }
  // durchgesteckt (Nutzer 26.11.2026, C-H7): kein Schlafraumfenster zum Laubengang – solche Varianten entfallen
  if (a.through && a.ring && pairs.length) {
    const inner = a.ring.inner;
    const segD = (q: P, p0: P, p1: P) => { const dx = p1.x - p0.x, dy = p1.y - p0.y; const t = Math.max(0, Math.min(1, ((q.x - p0.x) * dx + (q.y - p0.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(q.x - p0.x - dx * t, q.y - p0.y - dy * t); };
    const atGallery = (q: P) => inner.some((p0, i) => i + 1 < inner.length && segD(q, p0, inner[i + 1]!) < 0.6);
    const NIGHT = /^(Schlafen|Zimmer|Kind)/;
    const ok = ({ after }: { after: Record<string, unknown> }) => {
      const rooms = ((after.units as { rooms?: { label?: string; type?: string; polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
      for (const w of (after.windows as { a: P; b: P }[] | undefined) ?? []) {
        const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
        if (!atGallery(m)) continue;
        const r = rooms.reduce<{ d: number; r: (typeof rooms)[number] | null }>((best, r0) => { const d = Math.min(...r0.polygon.map((p0, i) => segD(m, p0, r0.polygon[(i + 1) % r0.polygon.length]!))); return d < best.d ? { d, r: r0 } : best; }, { d: 0.6, r: null }).r;
        if (r && (NIGHT.test(r.label ?? '') || r.type === 'SCHLAFEN' || r.type === 'ZIMMER')) return false;
      }
      return true;
    };
    const kept = pairs.filter(ok);
    if (!kept.length) {
      const d0 = dto as unknown as Record<string, unknown>;
      return { ...d0, variants: [], notice_de: 'Wohnung der Windmühle: Schlafraum mit Fenster zum Laubengang (C-H7) – nächster Versuch' } as T;
    }
    pairs.splice(0, pairs.length, ...kept);
  }
  // Ring: Wohnküche über der Grenze dieses Versuchs – die Kette versucht weiter (ohne Grenze)
  if (a.livingMaxM2 !== undefined && pairs.length) {
    const max = a.livingMaxM2;
    const kept = pairs.filter(({ after }) =>
      ((after.units as { rooms?: { type?: string; label?: string; polygon: P[] }[] }[] | undefined) ?? []).every((u) =>
        (u.rooms ?? []).every((r) => !(r.type === 'WOHNKUECHE' || r.type === 'WOHNEN' || /^Wohn/.test(r.label ?? '')) || polyAreaM(r.polygon) <= max),
      ),
    );
    if (!kept.length) {
      const d0 = dto as unknown as Record<string, unknown>;
      const big = pairs.map(({ after }) => Math.max(0, ...((after.units as { rooms?: { type?: string; label?: string; polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => (u.rooms ?? []).filter((r) => r.type === 'WOHNKUECHE' || r.type === 'WOHNEN' || /^Wohn/.test(r.label ?? '')).map((r) => polyAreaM(r.polygon)))));
      return { ...d0, variants: [], notice_de: `Wohnung der Windmühle: Wohnküche ${Math.round(Math.min(...big))} m² über ${max} m² – nächster Versuch` } as T;
    }
    return checked(withVariants(dto, kept.map((x) => x.after)), kept, check, 'Wohnung der Windmühle');
  }
  return checked(withVariants(dto, pairs.map((x) => x.after)), pairs, check, 'Wohnung der Windmühle');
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
    // Aussparung des Aufzugs am Ende der Treppenhauskante (Ring): nicht konvex – ihre Kanten schneiden nicht (dort plant die Platte nichts)
    const ln = a.liftNotch;
    const inNotch = (r: P) => ln?.x !== undefined && r.x >= ln.x - 1e-3 && r.x <= ln.x + ln.w + 1e-3 && r.y >= -1e-3 && r.y <= ln.d + 1e-3;
    if (inNotch(p) && inNotch(q) && !(Math.abs(p.y) < 1e-3 && Math.abs(q.y) < 1e-3)) continue;
    // Ring: die Treppenhauskante schneidet nicht – an ihren Ecken ist die Wohnung nicht konvex (Windmühle), die Halbebene einer Kante
    // schnitt sonst Wände jenseits der Ecke ab (Nutzer 24.11.2026: weiße, „zerschnittene“ Wände); dort plant die Platte ohnehin nichts
    if (a.ring && innerEdge(a, p, q) && !ringCutEdge(a, fromFrame(f, p), fromFrame(f, q))) continue;
    // äußere Normale
    const n = ccw ? { x: dy / l, y: -dx / l } : { x: -dy / l, y: dx / l };
    const party = innerEdge(a, p, q);
    const onAxis = (Math.abs(p.x) < 1e-3 && Math.abs(q.x) < 1e-3) || (Math.abs(p.y) < 1e-3 && Math.abs(q.y) < 1e-3);
    // Trennlinie zur Nachbarwohnung: je Seite die halbe Trennwand (zusammen PARTY_WALL), am Kern die Kerbe um EXT
    const off = party ? (onAxis && a.corner ? PARTY_WALL / 2 : EXT + 0.01) : 0.001;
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

/** Kante ist eine der beiden Trennwände des Rings (Treppenhausende ↔ Fassadenende) */
function ringCutEdge(a: FanArmSpec, p: P, q: P): boolean {
  const r = a.ring!;
  const same = (u: P, v: P) => Math.hypot(u.x - v.x, u.y - v.y) < 1e-3;
  const ends: [P, P][] = [[r.inner[0]!, r.facade[0]!], [r.inner[r.inner.length - 1]!, r.facade[r.facade.length - 1]!]];
  return ends.some(([g, fz]) => (same(p, g) && same(q, fz)) || (same(p, fz) && same(q, g)));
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
  const y0 = hd - EXT;
  const x0 = hw - EXT;
  const T = CORE_WALL_T;
  const inBand = (q: P): boolean => (Math.abs(q.y - (y0 + T / 2)) <= T / 2 + 0.06 && q.x <= hw + 0.2) || (Math.abs(q.x - (x0 + T / 2)) <= T / 2 + 0.06 && q.y <= hd + 0.2);
  const walls = new Set(['wallOuter', 'wallParty', 'wallCore']);
  const items = (out.drawing as { s: string; p: P[] }[] | undefined) ?? [];
  out.drawing = items.filter((it) => !(walls.has(it.s) && it.p.length && it.p.every((q) => inBand(toFrame(f, q)))));
  type Wl = { a: P; b: P; thicknessM: number; kind: string } & Record<string, unknown>;
  const wl = ((out.walls as Wl[] | undefined) ?? []).filter((w) => !(inBand(toFrame(f, w.a)) && inBand(toFrame(f, w.b))));
  // Türöffnung: Eingangstür der Wohnung (Rahmen), als Abschnitt auf einer der beiden Kerbkanten
  const ent = ((out.doors as { a: P; b: P; kind?: string }[] | undefined) ?? []).filter((d) => d.kind === 'entrance').map((d) => [toFrame(f, d.a), toFrame(f, d.b)] as const);
  const gapOn = (horiz: boolean): [number, number] | null => {
    for (const [p, q] of ent) {
      const onH = Math.abs((p.y + q.y) / 2 - (y0 + T / 2)) <= T / 2 + 0.1 && Math.max(p.x, q.x) <= hw + 0.2;
      const onV = Math.abs((p.x + q.x) / 2 - (x0 + T / 2)) <= T / 2 + 0.1 && Math.max(p.y, q.y) <= hd + 0.2;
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

/**
 * Fensterfläche nach dem Setzen (Ring, Dok. 69 §23): die Platte ist so breit wie das Mittel aus Treppenhauskante und Fassade, die echte
 * Fassade ist länger – der Generator misst LBO-FENSTER an der schmaleren Platte. Nach dem Mitwachsen der Fenster (growWindows) entfällt
 * ein solcher Befund, wenn der gesetzte Raum 1/8 seiner Fläche an Fenstern hat; bleibt kein harter Befund, ist die Variante konform.
 */
function recheckWindows(out: Record<string, unknown>, light: WindowLight): void {
  type F = { severity: string; title: string; message: string; ruleId?: string };
  type W = { a: P; b: P; heightM: number };
  type R = { type?: string; label?: string; polygon: P[] };
  const fs = (out.findings as F[] | undefined) ?? [];
  const ws = (out.windows as W[] | undefined) ?? [];
  const rooms = ((out.units as { rooms?: R[] }[] | undefined) ?? []).flatMap((u) => u.rooms ?? []);
  const area = (ps: P[]): number => (ps.length >= 3 ? Math.abs(ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % ps.length]!.y - ps[(i + 1) % ps.length]!.x * q.y, 0)) / 2 : 0);
  const distSeg = (q: P, a: P, b: P): number => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
  };
  const owner = ws.map((w) => {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    let best = { d: 0.5, r: -1 };
    rooms.forEach((r, i) => { const d = Math.min(...r.polygon.map((v, k) => distSeg(mid, v, r.polygon[(k + 1) % r.polygon.length]!))); if (d < best.d) best = { d, r: i }; });
    return best.r;
  });
  const lit = (r: R): boolean => {
    const i = rooms.indexOf(r);
    const have = ws.reduce((t, w, k) => t + (owner[k] === i ? Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) * w.heightM : 0), 0);
    return have + 0.005 >= light.windowRatio * area(r.polygon);
  };
  // der Generator führt den Plattenbefund als Warnung: entfällt, wenn der gesetzte Raum genug Fenster hat, sonst wieder hart
  const kept = fs.flatMap((f) => {
    const m = /^(.+?): Fensterfläche \(Rohbaumaß\)/.exec(f.message);
    if (!m) return [f];
    const r = rooms.find((x) => x.label === m[1]);
    return r && lit(r) ? [] : [{ ...f, severity: 'hard' }];
  });
  out.findings = kept;
  out.conform = !kept.some((f) => f.severity === 'hard');
}

/** größte Erhöhung eines Fensters (Sturz), wenn Breite und zweites Fenster den Fensteranteil nicht erreichen, m */
const WIN_RAISE_MAX = 0.25;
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
    // reicht das nicht: neues Fenster auf einer Fassadenkante des Raums ohne eigenes Fenster (Raum an einer Vielecksecke)
    if (have >= need) return;
    const proto = ws[mine[0]!]!;
    for (let e = 0; e < n && have < need; e++) {
      if (mine.some((i) => spans[i]?.e === e)) continue;
      const p = ring[e]!, q = ring[(e + 1) % n]!;
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 1.5) continue;
      const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
      const ts = room.polygon.filter((v) => Math.abs((v.x - p.x) * u.y - (v.y - p.y) * u.x) < 0.8).map((v) => (v.x - p.x) * u.x + (v.y - p.y) * u.y).filter((t) => t > -0.6 && t < L + 0.6);
      if (ts.length < 2) continue;
      let lo = Math.max(Math.min(...ts) + WIN_ROOM_MARGIN, WIN_CORNER_MARGIN);
      let hi = Math.min(Math.max(...ts) - WIN_ROOM_MARGIN, L - WIN_CORNER_MARGIN);
      for (const o of spans) {
        if (!o || o.e !== e) continue;
        if (o.hi <= (lo + hi) / 2) lo = Math.max(lo, o.hi + WIN_PIER);
        else hi = Math.min(hi, o.lo - WIN_PIER);
      }
      const width = Math.min(Math.floor((hi - lo) / G + 1e-9) * G, Math.max(0.875, Math.ceil(((need - have) / proto.heightM) / G - 1e-9) * G));
      if (width < 0.75 - 1e-9) continue;
      const c = (lo + hi) / 2;
      const pt = (t: number): P => ({ x: p.x + u.x * t, y: p.y + u.y * t });
      const nw: W = { ...proto, a: pt(c - width / 2), b: pt(c + width / 2), frenchDoor: false };
      ws.push(nw);
      spans.push({ e, lo: c - width / 2, hi: c + width / 2, flip: false });
      owner.push(ri);
      have += width * proto.heightM;
    }
    // zuletzt: Fenster des Raums höher (Sturz), höchstens WIN_RAISE_MAX
    if (have < need && have > 0) {
      const f = need / have;
      const mineNow = ws.map((_, i) => i).filter((i) => owner[i] === ri);
      if (mineNow.every((i) => ws[i]!.heightM * (f - 1) <= WIN_RAISE_MAX + 1e-9)) for (const i of mineNow) ws[i]!.heightM = Math.ceil(ws[i]!.heightM * f * 100 - 1e-9) / 100;
    }
  });
  out.windows = ws;
}

/** Loggia über Eck (Nutzerskizze 26.11.2026): Tiefe ab Außenkante Fassade, Längen am Schenkel zur Trennwand (größte zuerst), m */
const RING_LOGGIA_D = 2.0;
const RING_LOGGIA_A = [3.0, 2.75, 2.5, 2.25, 2.0] as const;
/** Brüstung (bleibt vom Außenwandstreifen), Wand zwischen Wohnküche und Loggia, m */
const RING_PARAPET = 0.12;
const RING_LOGGIA_WALL = 0.15;
/** Anteil der Loggia an der Wohnfläche (WoFlV § 4 Nr. 4: in der Regel ein Viertel) */
const LOGGIA_WOFLV = 0.25;

/**
 * Loggia an der Fassadenecke der Wohnküche (Nutzerskizze 26.11.2026: „Wohnküche mit Loggia über die Ecke am Fassadenknick – entspannt den
 * Winkel und bringt Licht in die tiefen Grundrisse“): ein in die Ecke eingeschnittener Freisitz, rechtwinklig zum Schenkel an der
 * Trennwand (wie das Zimmer dort); jenseits der Ecke läuft er bis an den anderen Schenkel. Nur wenn der Einschnitt ganz in der Wohnküche
 * liegt; die Wohnküche verliert die Fläche, bekommt eine Fenstertür zur Loggia.
 */
function ringLoggia(out: Record<string, unknown>, a: FanArmSpec): void {
  
  type R = { type?: string; label?: string; polygon: P[]; areaM2?: number };
  type U = { rooms?: R[]; freisitze?: { kind: 'loggia' | 'balcony'; polygon: P[]; areaM2: number }[]; woflvM2?: number };
  const u0 = ((out.units as U[] | undefined) ?? [])[0];
  const rooms = u0?.rooms ?? [];
  const liv = rooms.find((r) => r.type === 'WOHNKUECHE' || r.type === 'WOHNEN' || /^Wohn/.test(r.label ?? ''));
  if (!u0 || !liv || !a.ring) return;
  // Freisitze des Generators (Loggiaband der Platte) liegen nach dem Setzen teils außerhalb der Fassade – im Ring nur die Eckloggia
  if (u0.freisitze?.length) u0.freisitze = [];
  const mm = (ps: P[]) => ({ outer: ps.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) });
  // Umriss gegen den Uhrzeigersinn (sonst wächst er beim Einrücken)
  const ccw = (ps: P[]): P[] => (ps.reduce((t, q, i) => t + q.x * ps[(i + 1) % ps.length]!.y - ps[(i + 1) % ps.length]!.x * q.y, 0) < 0 ? [...ps].reverse() : ps);
  const outline = ccw(a.polygon);
  const m = (ps: { x: number; y: number }[]): P[] => ps.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
  const area = (ps: Polygon[]) => ps.reduce((t, x) => t + polygonArea(x), 0) / 1e6;
  const inPoly = (q: P, ps: P[]) => { let c = false; for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) { const p1 = ps[i]!, p2 = ps[j]!; if (p1.y > q.y !== p2.y > q.y && q.x < ((p2.x - p1.x) * (q.y - p1.y)) / (p2.y - p1.y) + p1.x) c = !c; } return c; };
  const unit = (q: P): P => { const l = Math.hypot(q.x, q.y) || 1; return { x: q.x / l, y: q.y / l }; };
  const fac = a.ring.facade;
  const cen = a.polygon.reduce((t, q) => ({ x: t.x + q.x / a.polygon.length, y: t.y + q.y / a.polygon.length }), { x: 0, y: 0 });
  // zuerst am Schenkel zur Trennwand (wie das Zimmer dort), sonst am anderen
  for (let k = 1; k + 1 < fac.length; k++) for (const dir of [1, -1]) {
    const C = fac[k]!;
    const Pn = fac[k + dir]!;
    const U1 = unit({ x: fac[k - dir]!.x - C.x, y: fac[k - dir]!.y - C.y });
    const U = unit({ x: Pn.x - C.x, y: Pn.y - C.y });
    const turn = 180 - (Math.acos(Math.max(-1, Math.min(1, U1.x * U.x + U1.y * U.y))) * 180) / Math.PI;
    if (turn < RING_FLAT_KNOT_DEG) continue;
    // nach innen: Probepunkt neben der Mitte des Schenkels im Umriss (der Schwerpunkt taugt bei Aufzugs-Wohnungen nicht)
    let V = { x: -U.y, y: U.x };
    const L2h = Math.hypot(Pn.x - C.x, Pn.y - C.y) / 2;
    if (!inPoly({ x: C.x + U.x * L2h + V.x * 0.5, y: C.y + U.y * L2h + V.y * 0.5 }, a.polygon)) V = { x: -V.x, y: -V.y };
    // konvexe Ecke, in der Wohnküche
    const bis = unit({ x: U.x + U1.x, y: U.y + U1.y });
    if (bis.x * (cen.x - C.x) + bis.y * (cen.y - C.y) <= 0 || !inPoly({ x: C.x + bis.x * 1.2, y: C.y + bis.y * 1.2 }, liv.polygon)) continue;
    const L2 = Math.hypot(Pn.x - C.x, Pn.y - C.y);
    const at = (uu: number, vv: number): P => ({ x: C.x + U.x * uu + V.x * vv, y: C.y + U.y * uu + V.y * vv });
    const rect = (u0_: number, u1: number, v0: number, v1: number) => mm([at(u0_, v0), at(u1, v0), at(u1, v1), at(u0_, v1)]);
    const shell = offsetPolygon(mm(outline), -Math.round(RING_PARAPET * 1000))[0];
    if (!shell) return;
    for (const A of RING_LOGGIA_A) {
      if (A > L2 - 0.6) continue;
      const D0 = RING_LOGGIA_D;
      const Rw = rect(-30, A + RING_LOGGIA_WALL, -1, D0 + RING_LOGGIA_WALL);
      // nur die Wohnküche im Einschnitt (samt Wand)
      // andere Räume (samt Wand) bleiben: der Einschnitt endet an ihnen
      const others = clipUnion(rooms.filter((r) => r !== liv).flatMap((r) => offsetPolygon(mm(r.polygon), 150)));
      const cutOthers = (ps: Polygon[]) => ps.flatMap((p0) => others.reduce<Polygon[]>((acc, o) => acc.flatMap((q) => clipDifference(q, o)), [p0]));
      const loggia = cutOthers(clipIntersection(rect(-30, A, -1, D0), shell)).sort((p, q) => polygonArea(q) - polygonArea(p))[0];
      const rest = clipDifference(mm(liv.polygon), Rw).sort((p, q) => polygonArea(q) - polygonArea(p))[0];
      if (!loggia || !rest || polygonArea(loggia) / 1e6 < 4) continue;
      // Wand Wohnküche/Loggia: der Streifen zwischen Einschnitt und Wohnküche, innerhalb der Außenwand
      const inner = offsetPolygon(mm(outline), -Math.round(WALL * 1000))[0];
      let wall = cutOthers(clipIntersection(clipDifference(Rw, rect(-30, A, -1, D0))[0] ?? Rw, offsetPolygon(inner ?? shell, 10)[0] ?? shell));
      // Fenstertür in der Wand parallel zum Schenkel (v = D0), mittig über dem Stück an der Wohnküche
      const band = wall.flatMap((w) => w.outer).map((q) => ({ u: ((q.x / 1000 - C.x) * U.x + (q.y / 1000 - C.y) * U.y), v: ((q.x / 1000 - C.x) * V.x + (q.y / 1000 - C.y) * V.y) })).filter((q) => q.v > D0 - 0.01);
      const uMin = Math.max(-30, Math.min(...band.map((q) => q.u)));
      const span = A - uMin;
      const dw = Math.min(1.75, span - 0.6);
      const doors: [P, P][] = [];
      if (dw >= 0.9) {
        const uc = (uMin + A) / 2;
        wall = wall.flatMap((w) => clipDifference(w, rect(uc - dw / 2, uc + dw / 2, D0 - 0.05, D0 + RING_LOGGIA_WALL + 0.05)));
        doors.push([at(uc - dw / 2, D0 + RING_LOGGIA_WALL / 2), at(uc + dw / 2, D0 + RING_LOGGIA_WALL / 2)]);
      } else if (D0 - WALL >= 1.3) {
        const vc = (WALL + D0) / 2;
        const w2 = Math.min(1.25, D0 - WALL - 0.3);
        wall = wall.flatMap((w) => clipDifference(w, rect(A - 0.05, A + RING_LOGGIA_WALL + 0.05, vc - w2 / 2, vc + w2 / 2)));
        doors.push([at(A + RING_LOGGIA_WALL / 2, vc - w2 / 2), at(A + RING_LOGGIA_WALL / 2, vc + w2 / 2)]);
      } else continue;
      // Außenwand im Einschnitt bis auf die Brüstung, Fenster und Möbel dort entfallen
      const cut = rect(-30, A, RING_PARAPET, D0);
      const cutP = m(cut.outer);
      const dr = (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? [];
      const keep: { s: string; k: string; p: P[] }[] = [];
      const mid = (ps: P[]) => ps.reduce((t, q) => ({ x: t.x + q.x / ps.length, y: t.y + q.y / ps.length }), { x: 0, y: 0 });
      const RwP = m(Rw.outer);
      for (const it of dr) {
        if (it.s === 'wallOuter' && it.k === 'poly' && it.p.length >= 3) {
          for (const pc of clipDifference(mm(it.p), cut)) if (polygonArea(pc) > 2000) keep.push({ ...it, p: m(pc.outer) });
          continue;
        }
        if ((it.s === 'window' || it.s === 'furniture') && it.p.length && inPoly(mid(it.p), it.s === 'window' ? cutP : RwP)) continue;
        keep.push(it);
      }
      for (const w of wall) if (polygonArea(w) > 2000) keep.push({ s: 'wallInner', k: 'poly', p: m(w.outer) });
      for (const [p, q] of doors) {
        const n = { x: (q.y - p.y) / (Math.hypot(q.x - p.x, q.y - p.y) || 1), y: -(q.x - p.x) / (Math.hypot(q.x - p.x, q.y - p.y) || 1) };
        for (const o of [-RING_LOGGIA_WALL / 2, 0, RING_LOGGIA_WALL / 2]) keep.push({ s: 'window', k: 'line', p: [{ x: p.x + n.x * o, y: p.y + n.y * o }, { x: q.x + n.x * o, y: q.y + n.y * o }] });
      }
      out.drawing = keep;
      const wins = (out.windows as { a: P; b: P; sillM: number; heightM: number; frenchDoor: boolean }[] | undefined) ?? [];
      out.windows = [...wins.filter((w) => !inPoly({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }, cutP)), ...doors.map(([p, q]) => ({ a: p, b: q, sillM: 0, heightM: 2.2, frenchDoor: true }))];
      // neue Listen: gleiche Wohnungen teilen sich das Ergebnis des Generators (Cache)
      const walls = [...((out.walls as { a: P; b: P; thicknessM: number; kind: string }[] | undefined) ?? [])];
      walls.push({ a: at(uMin, D0 + RING_LOGGIA_WALL / 2), b: at(A + RING_LOGGIA_WALL / 2, D0 + RING_LOGGIA_WALL / 2), thicknessM: RING_LOGGIA_WALL, kind: 'inner' }, { a: at(A + RING_LOGGIA_WALL / 2, D0 + RING_LOGGIA_WALL / 2), b: at(A + RING_LOGGIA_WALL / 2, WALL), thicknessM: RING_LOGGIA_WALL, kind: 'inner' });
      out.walls = walls;
      liv.polygon = m(rest.outer);
      const la = Math.round((polygonArea(loggia) / 1e6) * 100) / 100;
      u0.freisitze = [...(u0.freisitze ?? []), { kind: 'loggia', polygon: m(loggia.outer), areaM2: la }];
      if (typeof u0.woflvM2 === 'number') u0.woflvM2 = Math.round((u0.woflvM2 + LOGGIA_WOFLV * la) * 100) / 100;
      const mt = out.metrics as { wohnflaecheM2?: number } | undefined;
      if (mt && typeof mt.wohnflaecheM2 === 'number') out.metrics = { ...mt, wohnflaecheM2: Math.round((mt.wohnflaecheM2 + LOGGIA_WOFLV * la) * 100) / 100 };
      return;
    }
  }
}

/**
 * Ring (Dok. 69 §23): die Seiten der Platte sind Trennwände zu den Nachbarwohnungen. Die Ring-Abbildung verzieht ihre Wandstreifen zu
 * Keilen (breit an der Fassade, spitz am Treppenhaus) – sie werden durch gerade Streifen der halben Trennwand längs der echten Trennlinie
 * ersetzt (je Wohnung PARTY_WALL / 2, zusammen eine Trennwand).
 */
function ringPartyWalls(out: Record<string, unknown>, a: FanArmSpec): void {
  const r = a.ring!;
  const sides: [P, P][] = [[r.inner[0]!, r.facade[0]!], [r.inner[r.inner.length - 1]!, r.facade[r.facade.length - 1]!]];
  const c = a.polygon.reduce((m, q) => ({ x: m.x + q.x / a.polygon.length, y: m.y + q.y / a.polygon.length }), { x: 0, y: 0 });
  const distSeg = (q: P, s0: P, s1: P): number => {
    const dx = s1.x - s0.x, dy = s1.y - s0.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - s0.x) * dx + (q.y - s0.y) * dy) / l2)) : 0;
    return Math.hypot(q.x - s0.x - dx * t, q.y - s0.y - dy * t);
  };
  // Wandstücke an der Trennlinie: ganz im Band, oder keilförmig (alle Punkte bis 2 m, mindestens zwei auf der Linie, längs der Linie)
  const near = (ps: P[]): boolean =>
    sides.some(([s0, s1]) => {
      const ds = ps.map((q) => distSeg(q, s0, s1));
      if (ds.every((d) => d <= RING_PARTY_BAND)) return true;
      if (!ds.every((d) => d <= 2) || ds.filter((d) => d <= 0.2).length < 2) return false;
      const L = Math.hypot(s1.x - s0.x, s1.y - s0.y) || 1;
      const proj = ps.map((q) => ((q.x - s0.x) * (s1.x - s0.x) + (q.y - s0.y) * (s1.y - s0.y)) / L);
      return Math.max(...proj) - Math.min(...proj) >= 2;
    });
  const drawing = (out.drawing as { s: string; k: string; p: P[] }[] | undefined) ?? [];
  const kept = drawing.filter((d) => !(d.k === 'poly' && (d.s === 'wallOuter' || d.s === 'wallParty') && d.p.length >= 3 && near(d.p)));
  for (const [s0, s1] of sides) {
    const L = Math.hypot(s1.x - s0.x, s1.y - s0.y) || 1;
    let n = { x: -(s1.y - s0.y) / L, y: (s1.x - s0.x) / L };
    if (n.x * (c.x - s0.x) + n.y * (c.y - s0.y) < 0) n = { x: -n.x, y: -n.y };
    const t = PARTY_WALL / 2;
    kept.push({ s: 'wallParty', k: 'poly', p: [s0, s1, { x: s1.x + n.x * t, y: s1.y + n.y * t }, { x: s0.x + n.x * t, y: s0.y + n.y * t }] });
  }
  out.drawing = kept;
}
/** Band um die Trennlinie, in dem verzogene Wandstreifen der Plattenseite ersetzt werden, m */
const RING_PARTY_BAND = 0.7;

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
  // Ring (Dok. 69 §23): Treppenhauskante (Wand), Luftraum (gestrichelt mit Kreuz) bzw. offener Hof mit Laubengang, Treppenlauf mit Stufen, Aufzug im Ring
  if (a.hall) {
    const h = a.hall;
    const out: { s: string; k: string; p: P[] }[] = [];
    out.push({ s: 'core', k: 'line', p: [...h.void, h.void[0]!] });
    // Aufzug in der Halle (Ausweichfall): steht er im Luftraum, entfällt das Kreuz des Luftraums
    const lc = h.lift.length ? { x: h.lift.reduce((s, q) => s + q.x, 0) / h.lift.length, y: h.lift.reduce((s, q) => s + q.y, 0) / h.lift.length } : null;
    let liftInVoid = false;
    if (lc) for (let i = 0, j = h.void.length - 1; i < h.void.length; j = i++) {
      const a = h.void[i]!, b = h.void[j]!;
      if (a.y > lc.y !== b.y > lc.y && lc.x < ((b.x - a.x) * (lc.y - a.y)) / (b.y - a.y) + a.x) liftInVoid = !liftInVoid;
    }
    // offener Innenhof (Treppenhaus über dem Deckel): kein Luftraumkreuz, die Hofkante ist das Geländer des Laubengangs
    if (h.void.length >= 4 && !liftInVoid && !h.court) {
      const n = h.void.length;
      out.push({ s: 'core', k: 'line', p: [h.void[0]!, h.void[Math.floor(n / 2)]!] }, { s: 'core', k: 'line', p: [h.void[Math.floor(n / 4)]!, h.void[Math.floor((3 * n) / 4)]!] });
    }
    for (const st of h.stair) out.push({ s: 'core', k: 'poly', p: st });
    for (const [p, q] of h.treads) out.push({ s: 'core', k: 'line', p: [p, q] });
    if (h.lift.length) {
      out.push({ s: 'shaft', k: 'poly', p: h.lift });
      out.push({ s: 'shaft', k: 'line', p: [h.lift[0]!, h.lift[2]!] }, { s: 'shaft', k: 'line', p: [h.lift[1]!, h.lift[3]!] });
      // Tür an der Flurseite (Punkte 0–1), 0,9 m mittig
      const [p0, p1] = [h.lift[0]!, h.lift[1]!];
      const L = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
      const f = (t: number) => ({ x: p0.x + ((p1.x - p0.x) * t) / L, y: p0.y + ((p1.y - p0.y) * t) / L });
      out.push({ s: 'door', k: 'line', p: [f(L / 2 - 0.45), f(L / 2 + 0.45)] });
    }
    return out;
  }
  const c = a.coreLayout;
  const pts = (q: PtM[]) => q.map((p) => ({ x: p.x, y: p.y }));
  if (!c) return a.core ? [{ s: 'core', k: 'poly', p: pts(a.core) }] : [];
  const out: { s: string; k: string; p: P[] }[] = [{ s: 'core', k: 'poly', p: pts(c.stair) }];
  for (const [p, q] of c.treads) out.push({ s: 'core', k: 'line', p: pts([p, q]) });
  out.push({ s: 'shaft', k: 'poly', p: pts(c.lift) });
  out.push({ s: 'shaft', k: 'line', p: pts([c.lift[0]!, c.lift[2]!]) }, { s: 'shaft', k: 'line', p: pts([c.lift[1]!, c.lift[3]!]) });
  out.push({ s: 'door', k: 'line', p: pts(c.liftDoor) });
  return out;
}

/** Arm erkennen */
export function fanArmOf(block: Pick<BlockGeometry, 'fanArm'>): FanArmSpec | null {
  return block.fanArm?.kind === 'fanArm' ? block.fanArm : null;
}

/** Engine-Gebäude mit Windmühlen-Teilung (detailing.fan.layout 'pinwheel') → ein Block je Arm */
export function fanArmBlocks(b: { detailing: { type: string; floors?: { height: number; functionId?: string }[]; fan?: { layout?: string; core: PtM[]; coreLayout?: FanArmSpec['coreLayout']; hall?: { void: PtM[]; stair: PtM[][]; treads: [PtM, PtM][]; lift: PtM[]; court?: true }; units: { polygon: PtM[]; unitType: string; arm?: { origin: PtM; ex: PtM; ey: PtM; coreLen: number; coreDepth: number; entry?: [number, number]; corner?: true; entryEdge?: 'x' | 'y'; entries?: { edge: 'x' | 'y'; t0: number; t1: number }[]; partyRight?: true; innerEdges?: [PtM, PtM][]; liftNotch?: { w: number; d: number }; ring?: { inner: PtM[]; facade: PtM[] }; through?: true } }[] } }; transformation?: { rotation?: number } }): BlockGeometry[] {
  const fan = b.detailing.type === 'basic' ? b.detailing.fan : undefined;
  if ((fan?.layout !== 'pinwheel' && fan?.layout !== 'cross' && fan?.layout !== 'ring') || !fan.units.every((u) => u.arm)) return [];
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
      ...(arm.partyRight ? { partyRight: true as const } : {}),
      ...(arm.innerEdges ? { innerEdges: arm.innerEdges } : {}),
      ...(arm.liftNotch ? { liftNotch: arm.liftNotch } : {}),
      ...(arm.ring ? { ring: arm.ring } : {}),
      ...(arm.through ? { through: true as const } : {}),
      ...(i === 0 && fan.layout === 'ring' && fan.hall ? { hall: { edge: fan.core, ...fan.hall } } : {}),
      ...(i === 0 ? { core: fan.core, ...(fan.coreLayout ? { coreLayout: fan.coreLayout } : {}) } : {}),
    };
    // Kette: eigener Typ mit großer, dann kleiner Platte; danach ein Typ kleiner (Messung 22.11.2026)
    const k = TYPES.indexOf(u.unitType as (typeof TYPES)[number]);
    // ohne HWR (Nutzer 22.11.2026); nur wenn nichts plant, zuletzt mit HWR einen Typ kleiner (so plante das Zwölfeck vorher) – höchstens 9 Versuche (Server: FAN_MAX_ALT)
    // Kreuzteilung: mehrere Türlagen (arm.entries), je mit großer und kleiner Platte, danach ein Typ kleiner; zuletzt mit HWR
    const doors = arm.corner && arm.entries?.length ? arm.entries : [null];
    const typesTry = [u.unitType, ...(k > 0 ? [TYPES[k - 1]!] : [])];
    // Ring (Nutzer 24.11.2026): zuerst ein Zimmer mehr mit der Wohnküche höchstens RING_LIVING_MAX (das zusätzliche Zimmer darf
    // von der Wohnküche aus betreten werden), danach die Kette ohne Grenze
    const ringTries: Partial<FanArmSpec>[] = arm.ring && k >= 0 && k + 1 < TYPES.length
      ? PLATE_AREA_F.map((f) => ({ unitType: TYPES[k + 1]!, plateAreaF: f, livingMaxM2: RING_LIVING_MAX }))
      : [];
    // Ring, Eckzimmer (Nutzer 25.11.2026): je Typ zuerst mit Eckzimmer, dann ohne (kleine Wohnungen planen die breitere Platte schlechter)
    const ringCorner: Partial<FanArmSpec>[] = arm.ring ? PLATE_AREA_F.map((f) => ({ unitType: u.unitType, plateAreaF: f, cornerRoom: true as const })) : [];
    // Ring, Durchblick (Nutzerskizze 26.11.2026): zuerst die Tür an der Wohnküche – Nachttrakt am Türende, kurze Diele geradeaus in die
    // Wohnküche (ein Zimmer mehr mit Wohnküche höchstens RING_LIVING_MAX, dann der eigene Typ)
    // (nur bis 3 Zi: der Nachttrakt hat ein Schlafzimmer an der Diele, das zweite Zimmer liegt an der Wohnküche)
    // Tür hinter dem Nachttrakt: ein Schlafraum am Nachtflur (bis 3 Zi) bzw. zwei (4 Zi); das weitere Zimmer liegt an der Wohnküche
    const viewDoor: Record<string, number> = { '1-bed': RING_VIEW_DOOR, '2-bed': RING_VIEW_DOOR, '3-bed': RING_VIEW_DOOR_2 };
    // (durchgesteckt: zuerst ebenso – Bad, Diele, Küche am Laubengang –, danach die Laubengang-Grundrisse des Generators)
    const ringView: Partial<FanArmSpec>[] = arm.ring
      ? [...ringTries, ...PLATE_AREA_F.map((f) => ({ unitType: u.unitType, plateAreaF: f }))].filter((t) => viewDoor[t.unitType!] !== undefined).map((t) => ({ ...t, ringDoor: arm.through && viewDoor[t.unitType!] === RING_VIEW_DOOR ? RING_VIEW_DOOR_THROUGH : viewDoor[t.unitType!]!, ...(arm.through ? { storage: true as const } : {}) }))
      : [];
    // Ring, durchgesteckt, Ecke (Nutzer 26.11.2026, Variante A): zuerst die direkt konstruierte Eckwohnung
    const isCorner = !!arm.ring && arm.ring.facade.length === 3;
    const cornerA: Partial<FanArmSpec>[] = arm.through && isCorner ? [{ unitType: u.unitType, plateAreaF: PLATE_AREA_F[0], cornerA: true as const }] : [];
    const tries: Partial<FanArmSpec>[] = [
      ...cornerA,
      ...ringView,
      ...ringTries.map((t) => ({ ...t, cornerRoom: true as const })),
      ...ringTries,
      ...ringCorner,
      // Kreuzteilung: zuerst die Eck-Platte (Wohnraum über der Polygonecke), dann die große Platte; sonst große, dann kleine Platte
      ...typesTry.flatMap((t) => doors.flatMap((d) => (arm.corner ? [{ plateMode: 'fit' as const, fitBlend: ECK_FIT_BLEND, plateAreaF: PLATE_AREA_F[0] }, { plateAreaF: PLATE_AREA_F[0] }] : PLATE_AREA_F.map((f) => ({ plateAreaF: f }))).map((pl) => ({ unitType: t, ...pl, ...(d ? { entryEdge: d.edge, entry: [d.t0, d.t1] as [number, number] } : {}) })))),
      { unitType: k > 0 ? TYPES[k - 1]! : u.unitType, plateAreaF: PLATE_AREA_F[0], storage: true },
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
