/**
 * Knotenmodul „Kern im Keil“ (Dok. 70 §7, Nutzerskizze 21.11.2026): stumpfe Ecken mit 100–150° Innenwinkel.
 *
 * Die Flügel werden senkrecht geschnitten: Schnitt B durch die Innenecke Pi, Schnitt A' um `s` vor ihr in Flügel A. Dazwischen liegt
 * der Keil mit einem kompakten, polygonalen Treppenhaus an der Innenecke und der Eckwohnung an der Außenecke:
 *  - Block aus Treppe und Aufzug starr und rechtwinklig zu Flügel B, mit einer Ecke an Pi und einer Seite auf Schnitt B; Aufzug zur
 *    Seite von Flügel A, Podest (1,75 m) unter dem Block zur Außenecke;
 *  - den stumpfen Winkel nehmen die nicht parallelen Teile auf: der Schacht hinter dem Aufzug (Dreieck an der Innenfassade A) und die
 *    Verlängerung des Podests bis an Schnitt A' (Türen der Fugenwohnung A); die Fugenwohnung B hat ihre Tür in Schnitt B am Podest;
 *  - unter dem Podest teilt eine Wand senkrecht zu Flügel A: links greift die Fugenwohnung A mit einem Fuß unter das Treppenhaus,
 *    rechts liegt die Eckwohnung (rechtwinklig zu Flügel B unter dem Podest, Eingang vom Podest, Fassaden B und A).
 * An den Keil schließt je Flügel ein Fugenabschnitt mit einer durchgesteckten Wohnung ohne eigenen Kern an.
 *
 * Rahmen A (m): Ursprung Ao (Schnitt durch Pi an der Außenfassade A), x längs Flügel A zur Ecke, y zur Innenseite; Pi = (0, w),
 * Po = (a, 0) mit a = w · tan(θ/2) (θ = Drehung), Bo = Po + a · (cos θ, sin θ). Rahmen B: Ursprung Bo, x längs −dB (zum Keil), y zur
 * Innenseite von B; Pi = (0, w), der Block liegt bei x ∈ [0, KEIL_CORE_W], y ∈ [w − coreD + Podest, w].
 */
import { add, cross, dist, dot, ensureCCW, insetPolygon, mul, norm, perp, round, sub, type V } from './geometry.js';
import { sharedCoreDepth } from './coreDepth.js';
import { PLAN } from './defaults.js';
import { pushPrism } from './adoptFloorplan.js';
import { TEILUNG_REVISION, TEILUNG_SCHEMA, type PlanBlockResult, type Teilung, type TeilungCore } from './floorplan.js';
import { UNIT_SIZES, type UnitType } from './typologies.js';
import type { BlockPlanConfig, LineData, Mesh, MeshData, MeshProperties, MeshType } from './types.js';
import { hasDwellings } from './uses.js';

/** Drehung (Grad) ab der eine Ecke ein Knoten wird: Innenwinkel ≤ 150° (darunter Gelenk bzw. flacher Knick) */
export const KNOT_MIN_TURN_DEG = 30;
/** Drehung (Grad) bis zu der eine Ecke ein Knoten wird: Innenwinkel ≥ 100° (darüber rechtwinkliges oder schiefes Eckmodul) */
export const KNOT_MAX_TURN_DEG = 80;
/** Typologie des Keils und der Fugenabschnitte (kein Eintrag in den Familien – eigene Teilung, knot.ts) */
export const KEIL_ID = 'KN_keil';
export const FUGE_ID = 'KN_fuge';
/** Länge eines Fugenabschnitts (eine durchgesteckte Wohnung, m; Messung 21.11.2026 bei 13 m Tiefe: 7,0 m plant 2 und 3 Zi) */
export const FUGE_LEN = 7.0;
/** zulässige Längen eines Fugenabschnitts, wenn der Lauf dahinter mit FUGE_LEN nicht teilbar ist (6,5 m: 2 Zi, bis 9 m: 4 Zi) */
export const FUGE_LENS = [7.0, 7.25, 6.75, 7.5, 6.5, 7.75, 8.0, 8.5, 9.0] as const;
/** Fugenabschnitt A (mit Fuß unter dem Treppenhaus): bevorzugte Längen – Rechteck + Fuß ergeben so eine 3-Zi-Wohnung, der Lauf davor
 *  nimmt den Platz (Messung 21.11.2026: 6,0 m mit 3 Zi plant bei 100–150°, kürzer nur sprunghaft) */
export const FUGE_A_LENS = [6.0, 6.25, 6.5] as const;
/** Breite des Blocks aus Treppe und Aufzug (Generator 'stairQuer+lift') */
export const KEIL_CORE_W = 5.125;
/** Tiefe des Podests (frei 1,50 m + Kernwand) wie der Querkern des Generators */
export const KEIL_LANDING = 1.75;
/** Anlage der Fugenwohnung A am Podest für die Wohnungstür (im Plan senkrecht, im Keil in der Seite des Blocks) */
export const KEIL_DOOR_A = 1.25;
/** die Türzeilen der Fugenwohnung A liegen im Plan so viel unter der Podestecke: die Diele reicht dann an der Wand zur Eckwohnung
 *  unter die Ecke (stumpfer statt spitzer Winkel am Eingang, Nutzer 21.11.2026) */
export const KEIL_DOOR_DROP = 0.6;
/** Eckwohnung ab dieser Fläche (Achsmaß) 2 Zi – darunter 1 Zi; der Block rutscht zur Eckwohnung, bis sie diese Fläche erreicht
 *  (D-11: mit 60 m² liegt die NUF unter der Summe der Mindestflächen für 2 Zi; 62,8 m² bei 120° plant) */
export const KEIL_E_2ZI = 62.5;
/** Eckwohnung: ab dieser Fläche 2 Zi (ohne Abstellraum, D-11 aus; Messung 21.11.2026: 51 m² bei 140° – Schlafen zu klein), darunter 1 Zi */
export const KEIL_E_2ZI_MIN = 52;
/** niedrigste Podestecke P2 über Fassade A (Fuß der Fugenwohnung A) */
const KEIL_FOOT_MIN_Y = 3.5;
/** Anteil des Fußes, um den die Fugenwohnung A länger geplant wird (Fläche / Tiefe); Messung 21.11.2026: mit 0,35 werden Bad und
 *  Zimmer an der Seite des Blocks zu schmal, mit 0,25 halten alle Winkel 100–150° */
export const KEIL_FOOT_PLAN_F = 0.25;
/** L-Platte der Fugenwohnung A ab dieser waagrechten Länge des Podestendes (m, wie host/keil.ts L_DOOR_MIN) */
export const KEIL_L_DOOR_MIN = 1.2;
/** L-Platte der Fugenwohnung A (Versuch 21.11.2026, Dok. 70 §13): plant, aber mit langer Diele bzw. Mittelflur – vorerst aus */
export const KEIL_L_PLATE = false;
/** kleinste Fläche der Eckwohnung (Achsmaß) */
export const KEIL_E_MIN = 40;
/** längste Verlängerung des Keils in Flügel A */
export const KEIL_S_MAX = 9;

const GRID = 0.125;
/** aufeinanderfolgende gleiche Punkte entfernen (geschlossener Ring) */
const dedupe = (pts: V[]): V[] => pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-6; });
const up = (v: number): number => Math.ceil(v / GRID - 1e-9) * GRID;

/** Geometrie eines Keils (Rahmen A, Rahmen B und gebäude-lokale Meter) */
export interface KeilGeom {
  /** Knick der Mittellinie */
  K: V;
  dA: V;
  dB: V;
  /** Normale von Flügel A zur Innenseite (Rahmen-A-y) */
  nA: V;
  /** Ursprung des Rahmens A (Ao) */
  origin: V;
  /** Rahmen B (gebäude-lokal): Ursprung Bo, Achsen */
  originB: V;
  exB: V;
  eyB: V;
  w: number;
  /** Drehung (rad) */
  theta: number;
  /** Abstand Pi bzw. Po vom Knick längs der Schenkel (w/2 · tan θ/2) */
  t: number;
  /** Po.x im Rahmen A (= 2t) */
  a: number;
  /** Verlängerung in Flügel A (Schnitt A' bei x = −s) */
  s: number;
  coreD: number;
  /** Verschiebung des Blocks längs Schnitt B von der Innenecke weg (zur Eckwohnung), solange sie 2 Zi bleibt */
  slide: number;
  /** Rahmen A: Ecken des Blocks (Pis = verschobene Innenecke, P1 an der Seite von Flügel A, P2s, P3s Unterkante Block) und des
   *  Podests (P2, P3) */
  Pis: V;
  P1: V;
  P2s: V;
  P3s: V;
  P2: V;
  P3: V;
  /**
   * Fugenwohnung A im Keil: unter der Seite des Blocks (P2 → P1) und links der Senkrechten durch P1 bis zur Innenfassade; Wand zur
   * Eckwohnung bei footX = P2.x. Die Tür liegt in der Seite des Blocks am Podestende (P2 → P2s).
   */
  footX: number;
  /** Polygone im Rahmen A: Keil, Schacht (zwischen Innenecke, Block und der Senkrechten durch P1), Fuß, Eckwohnung */
  keil: V[];
  shaft: V[];
  foot: V[];
  E: V[];
  /** Eckwohnung im Rahmen B */
  EB: V[];
}

/** Punkt des Rahmens A in gebäude-lokalen Metern */
export function keilPt(g: Pick<KeilGeom, 'origin' | 'dA' | 'nA'>, p: V): V {
  return add(g.origin, add(mul(g.dA, p.x), mul(g.nA, p.y)));
}

/** Kerntiefe (Querkern mit Podest, Achsmaß) wie der Generator für Geschosshöhe und Aufzug */
export function keilCoreDepth(floors: number, firstFloorHeight: number, floorHeight: number): number {
  const topFloorFFL = floors <= 1 ? 0 : firstFloorHeight + (floors - 2) * floorHeight;
  return up(sharedCoreDepth('quer', floorHeight, topFloorFFL > PLAN.stretcherLiftAboveM) + 0.15);
}

/** Drehung (Grad, ohne Vorzeichen) zwischen zwei Richtungen */
export function turnDeg(dIn: V, dOut: V): number {
  return (Math.acos(Math.max(-1, Math.min(1, dot(dIn, dOut)))) * 180) / Math.PI;
}

/** Knotenecke: Drehung zwischen KNOT_MIN_TURN_DEG und KNOT_MAX_TURN_DEG */
export function isKnotTurn(deg: number): boolean {
  return deg >= KNOT_MIN_TURN_DEG - 1e-6 && deg <= KNOT_MAX_TURN_DEG + 1e-6;
}

/** halbe Schenkellänge des Keils am Knick (w/2 · tan θ/2) */
export function keilHalf(w: number, turnRad: number): number {
  return (w / 2) * Math.tan(turnRad / 2);
}

/** kleinste Verlängerung, ab der gesucht wird (Schnitt A' liegt dann an oder links der Ecke P1 des verschobenen Blocks) */
function minExtension(theta: number): number {
  void theta;
  return 0;
}

/**
 * Geometrie bei gegebener Verlängerung `s` (≥ der kleinsten, sonst null); null auch, wenn die Eckwohnung zu klein bleibt.
 */
export function keilGeomAt(K: V, dA: V, dB: V, w: number, s: number, coreD: number, strict = true, slideFixed?: number): KeilGeom | null {
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(dA, dB))));
  const sg = cross(dA, dB) > 0 ? 1 : -1;
  const nA = mul(perp(dA), sg);
  const t = keilHalf(w, theta);
  const a = 2 * t;
  const origin = sub(sub(K, mul(nA, w / 2)), mul(dA, t));
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  // Rahmen A: Richtung und Innennormale von Flügel B
  const dBa: V = { x: c, y: sn };
  const nBa: V = { x: -sn, y: c };
  const Pi: V = { x: 0, y: w };
  const Po: V = { x: a, y: 0 };
  const Bo: V = { x: a + a * c, y: a * sn };
  const at = (p: V, d: V, k: number): V => ({ x: p.x + d.x * k, y: p.y + d.y * k });
  const Ds = coreD - KEIL_LANDING;
  const keil: V[] = s > 1e-6 ? [{ x: -s, y: 0 }, Po, Bo, Pi, { x: -s, y: w }] : [{ x: 0, y: 0 }, Po, Bo, Pi];
  // Block an der Innenecke, um `sl` längs Schnitt B zur Eckwohnung verschoben
  const blockAt = (sl: number) => {
    const Pis = at(Pi, nBa, -sl);
    const P1 = at(Pis, dBa, -KEIL_CORE_W);
    const P2 = at(P1, nBa, -coreD);
    const P3 = at(Pis, nBa, -coreD);
    const E: V[] = [{ x: P2.x, y: 0 }, Po, Bo, P3, P2];
    return { Pis, P1, P2, P3, P2s: at(P1, nBa, -Ds), P3s: at(Pis, nBa, -Ds), E };
  };
  // so weit verschieben, wie die Eckwohnung 2 Zi bleibt (KEIL_E_2ZI); ist sie schon unverschoben kleiner, bleibt der Block an der Ecke
  // slideFixed (Staffelgeschoss, Dok. 119): der Block steht, wo ihn das Regelgeschoss hingestellt hat
  let slide = slideFixed ?? 0;
  while (slideFixed === undefined && polyArea(blockAt(slide + GRID).E) >= KEIL_E_2ZI && blockAt(slide + GRID).P2.y >= KEIL_FOOT_MIN_Y && slide < w) slide += GRID;
  const { Pis, P1, P2, P3, P2s, P3s, E } = blockAt(slide);
  if (P1.x < -s + 0.25 - 1e-6 || P2.y < KEIL_FOOT_MIN_Y) return null;
  const footX = P2.x;
  if (footX < -s + 1.0) return null;
  const top: V = { x: P1.x, y: w };
  const shaft: V[] = dedupe([top, Pi, Pis, P1]);
  const foot: V[] = dedupe([{ x: -s, y: 0 }, { x: footX, y: 0 }, P2, P1, top, { x: -s, y: w }]);
  if (strict && polyArea(E) < KEIL_E_MIN) return null;
  // Rahmen B
  const toB = (p: V): V => ({ x: -((p.x - Bo.x) * dBa.x + (p.y - Bo.y) * dBa.y), y: (p.x - Bo.x) * nBa.x + (p.y - Bo.y) * nBa.y });
  const nB = mul(perp(dB), sg);
  const originB = add(origin, add(mul(dA, Bo.x), mul(nA, Bo.y)));
  return {
    K, dA, dB, nA, origin, originB, exB: mul(dB, -1), eyB: nB, w, theta, t, a, s, coreD,
    slide, Pis, P1, P2s, P3s, P2, P3, footX, keil, shaft, foot, E, EB: E.map(toB),
  };
}

/** kleinste Verlängerung (Raster 0,125 m), mit der Kern und Eckwohnung passen; null bis KEIL_S_MAX */
export function keilExtension(dA: V, dB: V, w: number, coreD: number): number | null {
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(dA, dB))));
  for (let s = minExtension(theta); s <= KEIL_S_MAX + 1e-9; s += GRID) if (keilGeomAt({ x: 0, y: 0 }, dA, dB, w, s, coreD)) return Math.round(s / GRID) * GRID;
  return null;
}

/**
 * Geometrie aus der Mittellinie eines Keil-Blocks [Pa, K, Pb] (Pa = K − (t + s) · dA, Pb = K + t · dB) – die Verlängerung ergibt sich
 * aus der Länge des ersten Schenkels.
 */
export function keilGeom(cl: readonly V[], w: number, coreD: number): KeilGeom | null {
  if (cl.length !== 3) return null;
  const [Pa, K, Pb] = cl as [V, V, V];
  const dA = norm(sub(K, Pa));
  const dB = norm(sub(Pb, K));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(dA, dB))));
  const t = keilHalf(w, theta);
  const lenA = Math.hypot(K.x - Pa.x, K.y - Pa.y);
  const s = Math.max(0, Math.round((lenA - t) / GRID) * GRID);
  return keilGeomAt(K, dA, dB, w, s, coreD, false);
}

/** Polygonfläche (Betrag) */
export function polyArea(p: readonly V[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i]!;
    const q = p[(i + 1) % p.length]!;
    a += u.x * q.y - q.x * u.y;
  }
  return Math.abs(a) / 2;
}

/** Wohnungstyp nach Nettofläche (Spanne des Typs, sonst nächster Nennwert) */
export function unitTypeForArea(net: number): UnitType {
  const types = Object.keys(UNIT_SIZES) as UnitType[];
  const inside = types.filter((t) => net >= UNIT_SIZES[t].min && net <= UNIT_SIZES[t].max);
  if (inside.length) return inside.sort((a, b) => Math.abs(UNIT_SIZES[a].nominal - net) - Math.abs(UNIT_SIZES[b].nominal - net))[0]!;
  return types.sort((a, b) => Math.abs(UNIT_SIZES[a].nominal - net) - Math.abs(UNIT_SIZES[b].nominal - net))[0]!;
}

/** Eckwohnung im Keil: 2 Zi (Messung Dok. 70: der Generator plant die Eckwohnung um den Eckkern als 2 Zi, größere Typen nicht) */
export const KEIL_UNIT: UnitType = '1-bed';

/** Wohnungstyp der Eckwohnung: 2 Zi, bei kleiner Eckwohnung (flache Winkel, unter 60 m² Achsmaß – D-11 scheitert bei 53–56 m²) 1 Zi */
export function keilUnitType(g: Pick<KeilGeom, 'E'>): UnitType {
  return polyArea(g.E) < KEIL_E_2ZI_MIN - 1e-6 ? 'Studio' : KEIL_UNIT;
}

export interface KnotPlanInput {
  role: 'keil' | 'fuge';
  centerline: V[];
  width: number;
  /** Keil: eigene Geometrie; Fugenabschnitt: der anschließende Keil und die Seite (A: Fuge vor dem Keil, B: dahinter) */
  keil: KeilGeom;
  side?: 'A' | 'B';
  keilIndex?: number;
  numberOfFloors: number;
  firstFloorHeight: number;
  floorHeight: number;
  floorFunctionIds: string[];
  buildingId: string;
  blockIndex: number;
  cfg: BlockPlanConfig;
  zOffset?: number;
}

const ptsOf = (g: KeilGeom, pts: readonly V[]): V[] => ensureCCW(pts.map((p) => { const q = keilPt(g, p); return { x: round(q.x), y: round(q.y) }; }));

/** Teilung des Keils: Treppenhaus (Block) + Eckwohnung, mit der Geometrie für den Grundrissgenerator (host/keil.ts KeilSpec) */
export function keilTeilung(g: KeilGeom): Teilung {
  const block = [g.P2s, g.P3s, g.Pis, g.P1];
  const core: TeilungCore = { id: 'kk', rect: ptsOf(g, block), kind: 'stair+lift' };
  const r = (n: number) => round(n, 4);
  const fr = (p: V): V => ({ x: r(p.x), y: r(p.y) });
  return {
    schema: TEILUNG_SCHEMA,
    revision: TEILUNG_REVISION,
    cores: [core],
    fields: [{ id: 'f0', coreId: core.id, unitType: keilUnitType(g), rects: [ptsOf(g, g.E)], nominalAreaM2: UNIT_SIZES[keilUnitType(g)].nominal }],
    typologyId: KEIL_ID,
    variantId: '1',
    knot: {
      kind: 'keil',
      origin: fr(g.origin),
      ex: fr(g.dA),
      ey: fr(g.nA),
      originB: fr(g.originB),
      exB: fr(g.exB),
      eyB: fr(g.eyB),
      w: g.w,
      theta: g.theta,
      a: g.a,
      s: g.s,
      coreD: g.coreD,
      coreW: KEIL_CORE_W,
      landing: KEIL_LANDING,
      keil: g.keil.map(fr),
      // Keil ohne den Fuß der Fugenwohnung A (Umriss der Zeichnung)
      net: dedupe([{ x: g.footX, y: 0 }, g.keil[1]!, g.keil[2]!, { x: 0, y: g.w }, { x: g.P1.x, y: g.w }, g.P1, g.P2]).map(fr),
      slide: g.slide,
      shaft: g.shaft.map(fr),
      P1: fr(g.P1),
      P2: fr(g.P2),
      P2s: fr(g.P2s),
      E: g.E.map(fr),
      EB: g.EB.map(fr),
      unitType: keilUnitType(g),
    },
  };
}

/**
 * Anlage am Treppenhaus für den Fugenabschnitt (gebäude-lokal): A = Podest-Verlängerung an Schnitt A' (über dem Übergang des Fußes),
 * B = Podest an Schnitt B
 */
export function keilContact(g: KeilGeom, side: 'A' | 'B'): { a: V; b: V } {
  // A: im Plan senkrecht am Ende in Höhe der Podestecke (host/keil.ts fugeWarp legt sie in die Seite des Blocks)
  if (side === 'A') return { a: keilPt(g, { x: -g.s, y: g.P2.y - KEIL_DOOR_DROP }), b: keilPt(g, { x: -g.s, y: g.P2.y - KEIL_DOOR_DROP + KEIL_DOOR_A }) };
  return { a: keilPt(g, g.P3), b: keilPt(g, g.P3s) };
}

/**
 * Teilung eines Fugenabschnitts: eine durchgesteckte Wohnung, erschlossen vom Treppenhaus im Keil (externalCores). Fugenabschnitt A:
 * mit dem Fuß unter dem Treppenhaus (Kachel 2) und seiner Lage im Rahmen A (`knot`, host/keil.ts placeFugeDTO).
 */
export function fugeTeilung(cl: readonly V[], w: number, g: KeilGeom, side: 'A' | 'B', keilIndex: number): Teilung {
  const [p0, p1] = cl as [V, V];
  const d = norm(sub(p1, p0));
  const n = perp(d);
  const rect = ensureCCW([add(p0, mul(n, -w / 2)), add(p1, mul(n, -w / 2)), add(p1, mul(n, w / 2)), add(p0, mul(n, w / 2))].map((q) => ({ x: round(q.x), y: round(q.y) })));
  const withFoot = side === 'A' && g.foot.length > 0;
  // Fugenwohnung A: der Grundriss wird um ein Viertel des Fußes (Fläche / Tiefe) länger geplant und am Ende auf Fuß und Treppenhaus abgebildet
  const footA = withFoot ? polyArea(g.foot) : 0;
  // L-Platte (host/keil.ts fugeLPlate): der Generator plant den Fuß selbst – wenn das Podestende waagrecht lang genug für den Eingang ist
  const lPlate = KEIL_L_PLATE && withFoot && g.P2.x - g.P2s.x >= KEIL_L_DOOR_MIN;
  const planExt = lPlate ? 0 : Math.floor((KEIL_FOOT_PLAN_F * footA) / w / GRID) * GRID;
  // Typ nach der geplanten Fläche: mit L-Platte Rechteck + Fuß (Nutzer 21.11.2026: 4 Zi statt 3 Zi), höchstens 4 Zi
  // Fugenwohnung A mit Fuß: nach der ganzen Fläche, höchstens 3 Zi (4 Zi findet der Generator in der Platte bis 7,7 m nicht, Dok. 70 §14)
  const net = withFoot ? ((dist(p0, p1) - 0.35) * (w - 0.7) + footA) * 0.85 : (dist(p0, p1) + planExt - 0.35) * (w - 0.7) * 0.85;
  const type0 = unitTypeForArea(net);
  const cap: UnitType = withFoot && !lPlate ? '2-bed' : '3-bed';
  const order: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
  const type: UnitType = order.indexOf(type0) > order.indexOf(cap) ? cap : type0;
  const kt = keilTeilung(g);
  const c = keilContact(g, side);
  const ext: TeilungCore = { ...kt.cores[0]!, id: `kk@${keilIndex}`, external: { a: { x: round(c.a.x), y: round(c.a.y) }, b: { x: round(c.b.x), y: round(c.b.y) } } };
  const r = (v: number) => round(v, 4);
  const fr2 = (p: V): V => ({ x: r(p.x), y: r(p.y) });
  return {
    schema: TEILUNG_SCHEMA,
    revision: TEILUNG_REVISION,
    cores: [],
    externalCores: [ext],
    fields: [{ id: 'f0', coreId: ext.id, unitType: type, rects: withFoot ? [rect, ptsOf(g, g.foot)] : [rect], nominalAreaM2: UNIT_SIZES[type].nominal }],
    typologyId: FUGE_ID,
    variantId: '1',
    ...(withFoot
      ? { knot: { kind: 'fuge', origin: { x: r(g.origin.x), y: r(g.origin.y) }, ex: { x: r(g.dA.x), y: r(g.dA.y) }, ey: { x: r(g.nA.x), y: r(g.nA.y) }, s: g.s, footX: r(g.footX), P2: fr2(g.P2), P2s: fr2(g.P2s), P1: fr2(g.P1), planExt, footArea: r(footA), ...(lPlate ? { lPlate: true } : {}), w: g.w } }
      : {}),
  };
}

function propsOf(p: Partial<MeshProperties> & { type: MeshType; buildingId: string; blockIndex: number }): MeshProperties {
  return {
    type: p.type,
    grossFloorArea: round(p.grossFloorArea ?? 0, 3),
    grossInternalArea: round(p.grossInternalArea ?? 0, 3),
    netInternalArea: round(p.netInternalArea ?? 0, 3),
    footprintArea: round(p.footprintArea ?? 0, 3),
    facadeArea: round(p.facadeArea ?? 0, 3),
    numberOfFloors: p.numberOfFloors ?? 0,
    floorIndex: p.floorIndex ?? -1,
    unitIndex: p.unitIndex ?? -1,
    unitTypeName: p.unitTypeName ?? null,
    buildingId: p.buildingId,
    blockIndex: p.blockIndex,
  };
}

/**
 * Keil bzw. Fugenabschnitt eines Knotens als Block (statt planBlock): Volumen, Geschossflächen, Wohnung(en) und Kern als Prismen über
 * dem echten Umriss, Kennzahlen aus den Flächen, Teilung für den Grundrissgenerator.
 */
export function planKnotBlock(input: KnotPlanInput): PlanBlockResult {
  const g = input.keil;
  const floors = Math.max(0, Math.round(input.numberOfFloors));
  const zOff = input.zOffset ?? 0;
  const t = input.cfg.outerWallThickness;
  const H = floors <= 0 ? 0 : input.firstFloorHeight + (floors - 1) * input.floorHeight;
  const base = { buildingId: input.buildingId, blockIndex: input.blockIndex, numberOfFloors: floors };
  let outline: V[];
  let unitPoly: V[];
  let corePoly: V[] | null = null;
  let flurPolys: V[][] = [];
  /** Fugenabschnitt A: Fuß unter dem Treppenhaus (Fläche im Keil, Wohnung dieses Abschnitts) */
  let extraUnit: V[] | null = null;
  let teilung: Teilung;
  if (input.role === 'keil') {
    outline = ptsOf(g, g.keil);
    unitPoly = ptsOf(g, g.E);
    // Treppenhaus: Block mit Podest, Schacht hinter dem Aufzug, Podest-Verlängerung (der Fuß gehört zur Fugenwohnung A)
    corePoly = ptsOf(g, [g.P2, g.P3, g.Pis, g.P1]);
    flurPolys = [g.shaft].filter((p) => p.length >= 3).map((p) => ptsOf(g, p));
    teilung = keilTeilung(g);
  } else {
    teilung = fugeTeilung(input.centerline, input.width, g, input.side ?? 'A', input.keilIndex ?? 0);
    outline = teilung.fields[0]!.rects[0]!.map((p) => ({ ...p }));
    unitPoly = outline;
    extraUnit = teilung.fields[0]!.rects[1] ?? null;
  }
  const area = (p: readonly V[]) => polyArea(p);
  const floorGFA = area(outline);
  const giaPoly = insetPolygon(outline, t)?.polygon ?? outline;
  const floorGIA = area(giaPoly);
  const unitNet = Math.max(0, (area(insetPolygon(unitPoly, t / 2)?.polygon ?? unitPoly) + (extraUnit ? area(extraUnit) : 0)) * 0.92);
  const type = teilung.fields[0]!.unitType;
  const meshDatas: MeshData[] = [];
  const floorMeshes: MeshData[] = [];
  const units: PlanBlockResult['units'] = [];
  const slabLines: number[][] = [];
  const ring = (p: readonly V[], z: number) => [...p, p[0]!].flatMap((q) => [round(q.x), round(q.y), round(z)]);
  let nia = 0;
  let aptNia = 0;
  for (let f = 0; f < floors; f++) {
    const z0 = zOff + (f === 0 ? 0 : input.firstFloorHeight + (f - 1) * input.floorHeight);
    const z1 = z0 + (f === 0 ? input.firstFloorHeight : input.floorHeight);
    const fn = input.floorFunctionIds[f] ?? (f === 0 ? 'commercial' : 'apartments');
    const mk = (poly: readonly V[], a: number, b: number): Mesh => {
      const m: Mesh = { positions: [], indices: [] };
      pushPrism(m, poly, a, b);
      return m;
    };
    if (!hasDwellings(fn)) {
      floorMeshes.push({ properties: propsOf({ ...base, type: 'commercial', netInternalArea: floorGIA, grossInternalArea: floorGIA, floorIndex: f, unitIndex: 0, unitTypeName: 'Commercial' }), mesh: mk(giaPoly, z0, z1 - 0.3) });
      nia += floorGIA;
    } else {
      const um = mk(unitPoly, z0, z1 - 0.3);
      if (extraUnit) pushPrism(um, extraUnit, z0, z1 - 0.3);
      floorMeshes.push({ properties: propsOf({ ...base, type: 'apartment', netInternalArea: unitNet, grossInternalArea: unitNet, floorIndex: f, unitIndex: 0, unitTypeName: type }), mesh: um });
      units.push({ type, area: unitNet, floor: f });
      nia += unitNet;
      aptNia += unitNet;
    }
    floorMeshes.push({ properties: propsOf({ ...base, type: 'GFA', grossFloorArea: floorGFA, footprintArea: f === 0 ? floorGFA : 0, floorIndex: f }), mesh: mk(outline, z0, z1) });
    floorMeshes.push({ properties: propsOf({ ...base, type: 'GIA', grossInternalArea: floorGIA, floorIndex: f }), mesh: mk(giaPoly, z0, z1) });
    floorMeshes.push({ properties: propsOf({ ...base, type: 'NIA', netInternalArea: !hasDwellings(fn) ? floorGIA : unitNet, floorIndex: f }), mesh: mk(unitPoly, z0, z0 + 0.05) });
    if (f < floors - 1) slabLines.push(ring(outline, z1));
  }
  const vol: Mesh = { positions: [], indices: [] };
  pushPrism(vol, outline, zOff, zOff + H);
  let perim = 0;
  for (let i = 0; i < outline.length; i++) perim += dist(outline[i]!, outline[(i + 1) % outline.length]!);
  meshDatas.push({ properties: propsOf({ ...base, type: 'block-volume', grossFloorArea: floorGFA * floors, grossInternalArea: floorGIA * floors, netInternalArea: nia, footprintArea: floorGFA, facadeArea: perim * H }), mesh: vol });
  if (corePoly && floors > 0) {
    for (const poly of [corePoly, ...flurPolys]) {
      const m: Mesh = { positions: [], indices: [] };
      pushPrism(m, poly, zOff, zOff + H);
      const a = area(poly);
      meshDatas.push({ properties: propsOf({ ...base, type: 'staircase', grossInternalArea: a * floors, footprintArea: a }), mesh: m });
    }
  }
  meshDatas.push(...floorMeshes);
  const lineDatas: LineData[] = [];
  if (floors > 0) {
    lineDatas.push({ properties: { type: 'floor-slab', wallThickness: 0, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared: false, polylines: slabLines });
    lineDatas.push({ properties: { type: 'block-outline', wallThickness: 0, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared: false, polylines: [ring(outline, zOff), ring(outline, zOff + H)] });
    if (corePoly) lineDatas.push({ properties: { type: 'shaft-wall', wallThickness: input.cfg.shaftWallThickness, buildingId: input.buildingId, blockIndex: input.blockIndex }, shared: false, polylines: [ring(corePoly, zOff + H)] });
  }
  return {
    meshDatas,
    lineDatas,
    floorGFA,
    gfa: floorGFA * floors,
    gia: floorGIA * floors,
    nia,
    apartmentNia: aptNia,
    units,
    height: H,
    layout: { cores: [], tiles: [] },
    cornerViolations: 0,
    teilung,
  };
}

/** Keil, an den ein Fugenabschnitt mit Anfang bzw. Ende stößt (Index in `blocks`) */
export function keilNeighbour(blocks: readonly { centerline: readonly V[]; typologyId: string }[], i: number): { index: number; side: 'A' | 'B' } | null {
  const cl = blocks[i]!.centerline;
  const a = cl[0]!;
  const b = cl[cl.length - 1]!;
  for (let j = 0; j < blocks.length; j++) {
    const o = blocks[j]!;
    if (j === i || o.typologyId !== KEIL_ID || o.centerline.length !== 3) continue;
    if (dist(b, o.centerline[0]!) < 0.05) return { index: j, side: 'A' };
    if (dist(a, o.centerline[2]!) < 0.05) return { index: j, side: 'B' };
  }
  return null;
}
