/**
 * Nebenraumzone im 1. Untergeschoss und die Stellplätze der Tiefgarage darunter – eine Quelle für UG-Plan, Kennzahlen,
 * Stellplatznachweis, 3D und Export (20.11.2026: der UG-Plan zeigte weniger Stellplätze als die Statistik, weil die
 * Kellerzone dort nur im Plan verdrängt wurde; Nutzerentscheidung: angleichen).
 *
 * - Ein Gebäude hat Untergeschosse, wenn eine geplante Tiefgarage (Parkobjekt „underground-parking“ bzw. Parkhaus unter
 *   Gelände) unter ihm liegt; Zahl der UG = Geschosse der Tiefgarage. Ohne Tiefgarage hat es ein UG, wenn der Keller an ist (`hasCellar`, Dok. 96).
 * - Nebenräume im 1. UG an den Kernen: Kellergang 1,20 m aus dem Kern entlang der Gebäudeachse, beidseits Räume über die
 *   halbe Gebäudetiefe – Hausanschlussraum, Technikraum, Fahrradraum, Kellerabteile 2,0 × 2,0 m an 1,0 m breiten
 *   Stichgängen (`cellarZone`, gebäudelokal aus den meshDatas).
 * - Tiefgarage (`garageLevels`): das 1. UG wird mit den Nebenräumen der Gebäude darüber als Hindernis geplant – wie Kerne:
 *   kein Stellplatz darauf, keiner, dessen Zufahrt hineinläuft, und steht ein Raum in einer Fahrgasse, wird die Gasse um
 *   ihn herumgeführt (Fahrring). Tiefere UG behalten das volle Layout. Stellplätze = 1. UG + (Ebenen − 1) × volles Layout.
 *
 * Rechtsgrundlage und Hausregeln (state-profiles.json storageRequirements, rules.json storage): Landesrecht (SächsBO § 48 (2),
 * BayBO Art. 46 (2), MBO) verlangt je Wohnung einen ausreichend großen Abstellraum, innerhalb oder außerhalb der Wohnung, ohne
 * m²-Angabe. Hausregel: Bürostandard 5,0 m² Abstellfläche je WE, davon ≥ 1,0 m² in der Wohnung (rules.json minInUnitM2) →
 * Kellerabteil 4,0 m². Fahrradraum 1 Platz je WE à 1,5 m² (ANNAHME: SN-VwV-Rückfall 1 je WE, Flächenansatz Dresden). Technik:
 * Hausanschlussraum ≥ 2,0 m breit (DIN 18012) und Technikraum max(10 m², 0,3 m² je WE) (ANNAHME).
 */
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { aisleDir, convexOverlap, fullAisleOf, garageLayout, garageRest, mainAngle, rampZones, reachableWith, spotsToWalls, trimDeadEnds, type GarageLayout, type GarageProps } from './garage.js';
import type { Block, Building, MeshData, Parking, Point2 } from './types.js';
import { HOCHHAUS_ABOVE_M } from './coreDepth.js';

export type P = [number, number];
export type Ring = P[];
type V = Point2;

// ---------------- Umrisse aus den meshDatas (auch vom Grundrissschritt der App genutzt) ----------------

const EPS = 0.02;

/** bottom face triangles (all three vertices at the mesh's lowest z) projected to XY */
export function bottomTriangles(positions: number[], indices: number[]): P[][] {
  let zmin = Infinity;
  for (let i = 2; i < positions.length; i += 3) zmin = Math.min(zmin, positions[i]);
  const out: P[][] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    if (tri.every((k) => Math.abs(positions[k * 3 + 2] - zmin) < EPS)) out.push(tri.map((k) => [positions[k * 3], positions[k * 3 + 1]] as P));
  }
  return out;
}

/** T-junction tolerance (m): the engine rounds to mm – a vertex this close to an edge lies on it */
const T_EPS = 0.004;
const mmKey = (p: P) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;

/**
 * Outer boundary loops of a triangle set, collinear points removed.
 * Directed edges: every triangle is turned counter-clockwise, an edge inside the set occurs once in each direction
 * and cancels – the diagonal of a box face as well as the seam between two touching boxes. Edges are split at
 * T-junctions first (an L-shaped unit has corners on the edge of the neighbouring box; Nutzer 11.11.2026: eine
 * Wohnung = ein Umriss). Undirected counting split the diagonals of thin boxes (wall bridges of 0,1–0,2 m) at nearby
 * corners as well, a real boundary edge then counted three times and vanished – the outline fell apart or jumped
 * diagonally (Nutzer 11.11.2026 „zerschnittene Wohnungen“). Where two parts only touch at a corner, the walk takes
 * the sharpest left turn, so every loop stays simple.
 */
export function boundaryRings(tris: P[][]): Ring[] {
  const verts = new Map<string, P>();
  for (const t of tris) for (const p of t) if (!verts.has(mmKey(p))) verts.set(mmKey(p), p);
  const vlist = [...verts.values()];
  const split = (a: P, b: P): P[] => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return [a, b];
    const inner: { t: number; p: P }[] = [];
    for (const p of vlist) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
      if (t <= 1e-6 || t >= 1 - 1e-6) continue;
      const qx = a[0] + t * dx, qy = a[1] + t * dy;
      if (Math.hypot(p[0] - qx, p[1] - qy) < T_EPS) inner.push({ t, p });
    }
    inner.sort((x, y) => x.t - y.t);
    return [a, ...inner.map((x) => x.p), b];
  };
  // net count per undirected segment: +1 for a→b (a < b by key), −1 for b→a
  const net = new Map<string, { a: P; b: P; n: number }>();
  for (const t0 of tris) {
    const area2 = (t0[1][0] - t0[0][0]) * (t0[2][1] - t0[0][1]) - (t0[1][1] - t0[0][1]) * (t0[2][0] - t0[0][0]);
    if (Math.abs(area2) < 1e-9) continue;
    const t = area2 > 0 ? t0 : [t0[0], t0[2], t0[1]];
    for (let i = 0; i < 3; i++) {
      const pts = split(t[i], t[(i + 1) % 3]);
      for (let j = 0; j + 1 < pts.length; j++) {
        const ka = mmKey(pts[j]);
        const kb = mmKey(pts[j + 1]);
        if (ka === kb) continue;
        const fwd = ka < kb;
        const k = fwd ? `${ka}|${kb}` : `${kb}|${ka}`;
        const e = net.get(k) ?? net.set(k, { a: verts.get(fwd ? ka : kb)!, b: verts.get(fwd ? kb : ka)!, n: 0 }).get(k)!;
        e.n += fwd ? 1 : -1;
      }
    }
  }
  // directed boundary edges (interior on the left)
  const out = new Map<string, P[]>();
  let left = 0;
  for (const { a, b, n } of net.values()) {
    if (n === 0) continue;
    const [p, q] = n > 0 ? [a, b] : [b, a];
    (out.get(mmKey(p)) ?? out.set(mmKey(p), []).get(mmKey(p))!).push(q);
    left++;
  }
  const rings: Ring[] = [];
  const take = (from: P, to: P) => {
    const l = out.get(mmKey(from))!;
    l.splice(l.indexOf(to), 1);
    left--;
  };
  let guard = 0;
  while (left > 0 && guard++ < 100000) {
    const startK = [...out.keys()].find((k) => out.get(k)!.length > 0);
    if (!startK) break;
    const start = verts.get(startK)!;
    let prev = start;
    let cur = out.get(startK)![0]!;
    take(prev, cur);
    const ring: P[] = [start];
    let steps = 0;
    while (mmKey(cur) !== startK && steps++ < 100000) {
      ring.push(cur);
      const cands = out.get(mmKey(cur)) ?? [];
      if (!cands.length) break;
      // sharpest left turn relative to the incoming direction
      const din = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]);
      let best = cands[0]!;
      let bestTurn = -Infinity;
      for (const c of cands) {
        let turn = Math.atan2(c[1] - cur[1], c[0] - cur[0]) - din;
        while (turn <= -Math.PI) turn += 2 * Math.PI;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        if (turn > bestTurn) {
          bestTurn = turn;
          best = c;
        }
      }
      take(cur, best);
      prev = cur;
      cur = best;
    }
    if (ring.length >= 3) rings.push(simplify(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

function simplify(r: Ring): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length];
    const b = r[i];
    const c = r[(i + 1) % r.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (len > 1e-9 && Math.abs(cross) / len > 1e-3) out.push(b);
  }
  return out;
}

export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInRing(p: P, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** the subset of MeshData read here */
type MD = Pick<MeshData, 'mesh'> & { properties: { type: string; floorIndex?: number; blockIndex?: number; unitIndex?: number } };

/**
 * Umriss (alle Abschnitte, außen gegen den Uhrzeigersinn, Höfe im Uhrzeigersinn), Kerne und Wohnungszahl eines Gebäudes
 * aus seinen meshDatas (gebäudelokal) – wie `extractFloor` der App für das unterste Wohngeschoss. Gemerkt je meshDatas-Liste.
 */
export interface BasementBase {
  outline: Ring[];
  cores: Ring[];
  units: number;
}
const baseMemo = new WeakMap<object, BasementBase | null>();
export function basementBase(meshes: readonly MeshData[] | undefined): BasementBase | null {
  if (!meshes) return null;
  if (baseMemo.has(meshes)) return baseMemo.get(meshes)!;
  const r = computeBase(meshes);
  baseMemo.set(meshes, r);
  return r;
}
function computeBase(meshes: readonly MeshData[]): BasementBase | null {
  const md = (meshes as unknown as MD[]).filter((m) => m.mesh?.positions?.length);
  if (!md.length) return null;
  const cores: Ring[] = [];
  const blockTris: P[][] = [];
  const seen = new Set<string>();
  for (const m of md) {
    const p = m.properties;
    if (p.type === 'apartment') seen.add(`${p.floorIndex}:${p.blockIndex}:${p.unitIndex}`);
    else if (p.type === 'staircase') cores.push(...boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)));
    else if (p.type === 'block-volume') blockTris.push(...bottomTriangles(m.mesh.positions, m.mesh.indices));
  }
  const outline = boundaryRings(blockTris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)));
  return outline.length ? { outline, cores, units: seen.size } : null;
}

// ---------------- Nebenräume an den Kernen ----------------

/** Kellerabteil (Hausregel): 2,0 × 2,0 m = 4,0 m² = Bürostandard 5,0 m² − 1,0 m² in der Wohnung */
export const CELLAR_W = 2.0;
export const CELLAR_M2 = CELLAR_W * CELLAR_W;
/** Kellergang aus dem Kern (Hauptgang) und Stichgang zwischen den Abteilen */
export const CORRIDOR_W = 1.2;
/** Stichgang zwischen den Abteilen: 1,2 m wie die Gänge zu den Schleusen (Nutzer 02.12.2026; vorher 1,0 m = Mindestmaß) */
export const AISLE_W = 1.2;
/** höchstens dieser Anteil der Stellplätze einer Ebene weicht für Kellerabteile (Nutzer 02.12.2026) */
export const CELLAR_SPOT_SHARE = 0.08;
/**
 * Kellerabteile je Treppenraum (Nutzer 03.12.2026: „möglichst jeder Treppenkern ein paar Nebenräume angrenzend … dafür würde ich
 * Stellplätze umverteilen“, „eine Formel, die Stellplätze und Nebenräume gleichmäßig verteilt“): der Bedarf eines Hauses N (ein Abteil
 * je Wohnung) verteilt sich gleich auf seine k Treppenräume in der Garage, T = ⌈N / k⌉ je Treppenraum. Für den Block eines
 * Treppenraums dürfen höchstens max(CORE_SPOTS_MIN, ⌊Plätze · CELLAR_SPOT_SHARE / Treppenräume⌋) Stellplätze weichen; ein Block hat
 * mindestens CORE_BLOCK_MIN Abteile (keine Kleinstflächen) oder den ganzen Bedarf.
 */
export const CORE_SPOTS_MIN = 4;
export const CORE_BLOCK_MIN = 4;
/** kleinste Raumbreite (Hausanschlussraum DIN 18012: 2,0 m bei beidseitiger Belegung) */
const ROOM_MIN_W = 2.0;
/**
 * Fahrradraum (Nutzer 02.12.2026): Plätze je WE nach Ortsrecht (Fahrradabstellplätze der Stellplatzregel, `bikesPerUnitOf`), ohne
 * Regel 2 je WE (übliche Satzungswerte: 2 je WE bzw. 1 je 30 m² Wohnfläche); Fläche je Platz mit Gang 2,0 m² (ANNAHME)
 */
export const BIKES_PER_UNIT = 2;
export const BIKE_M2 = 2.0;
/** Fahrradplätze je Wohnung: aus der Stellplatzherleitung am Parkobjekt (Ortsrecht), sonst BIKES_PER_UNIT */
export function bikesPerUnitOf(objects: readonly { type: string; properties?: unknown }[]): number {
  for (const o of objects) {
    if (o.type !== 'parking') continue;
    const d = (o.properties as { demand?: { bikes?: number; units?: number } } | undefined)?.demand;
    if (d?.bikes && d.units) return d.bikes / d.units;
  }
  return BIKES_PER_UNIT;
}
/** Hausanschlussraum (Mindestfläche) und Technikraum (ANNAHME) */
export const UTILITY_M2 = 6;
export const technicalM2 = (units: number) => Math.max(10, Math.round(0.3 * units));

export type BasementRoomKind = 'cellar' | 'cellarRoom' | 'corridor' | 'utility' | 'technical' | 'bike' | 'waste' | 'storage' | 'installation' | HighRiseRoomKind;

// ---------------- Hochhaus im Untergeschoss (Dok. 81 Phase F) ----------------
// SächsHHBauR 2019 / HHR BY / MHHR, Wortlaut gelesen 25.11.2026:
// - Nr. 4.2.8/4.2.9: Öffnungen von Vorräumen und Treppenräumen „zu Sicherheitsschleusen, die für Garagen erforderlich sind“ – der
//   Treppenraum erreicht die Tiefgarage nur über eine Sicherheitsschleuse (Garagenverordnung), je Hochhauskern eine.
// - Nr. 4.2.4: Treppenräume von Kellergeschossen dürfen mit denen der oberirdischen Geschosse nicht in Verbindung stehen; nur
//   innenliegende Sicherheitstreppenräume dürfen durchgehen. Weg A (außenliegender Sicherheitstreppenraum am offenen Gang) braucht
//   für das UG eine eigene Treppe – Hinweis, nicht geplant.
// - Nr. 6.3.1: automatische Feuerlöschanlage (Sprinkler) – nur Weg B (Weg A = Erleichterung Nr. 8.1): Sprinklerzentrale mit
//   Wasservorrat.
// - Nr. 6.3.2.2: nasse Steigleitung mit 0,45–0,80 MPa an drei Entnahmestellen – Druckerhöhungsanlage für das Löschwasser.
// - Nr. 6.6.1: Sicherheitsstromversorgung für Sicherheitsbeleuchtung, Löschanlagen, Druckbelüftung, Feuerwehraufzug …
// - Nr. 6.2: Druckbelüftung von Sicherheitstreppenraum und Vorräumen – nur Weg B (K1 hat keine).
// Flächen sind Annahmen des Vorentwurfs (keine Norm nennt sie); die Anzeige- und Bedieneinrichtungen der Feuerwehr (Nr. 2.3,
// 6.4.4) gehören an den Feuerwehreingang im Erdgeschoss.
export type HighRiseRoomKind = 'airlock' | 'sprinkler' | 'fireWater' | 'emergencyPower' | 'pressurisation';
/** Sicherheitsschleuse je Hochhauskern (ANNAHME: 2,0 × 2,5 m, zwei Türen in Gegenrichtung) */
export const AIRLOCK_M2 = 5;
export const AIRLOCK_W = 1.5;
/** Flächen der Technikräume (ANNAHME) */
export const HIGH_RISE_ROOM_M2: Readonly<Record<Exclude<HighRiseRoomKind, 'airlock'>, number>> = { sprinkler: 30, fireWater: 10, emergencyPower: 15, pressurisation: 10 };
export const HIGH_RISE_ROOM_LABEL: Readonly<Record<HighRiseRoomKind, string>> = {
  airlock: 'Safety airlock',
  sprinkler: 'Sprinkler control room',
  fireWater: 'Fire water booster',
  emergencyPower: 'Emergency power supply',
  pressurisation: 'Pressurisation plant',
};

export interface HighRiseBasement {
  /** Brandschutzweg: A ohne Sprinkler (Kern K1 am offenen Gang), B mit Sprinkler */
  route: 'A' | 'B' | 'C';
  /** Technikräume des Hochhauses: Soll und ob er im 1. UG liegt */
  rooms: { kind: Exclude<HighRiseRoomKind, 'airlock'>; area: number; placed: boolean }[];
  /** Sicherheitsschleusen zur Tiefgarage (je Hochhauskern) */
  airlocks: { needed: number; placed: number };
  /** Weg A und C: der Sicherheitstreppenraum am offenen Gang bzw. die beiden notwendigen Treppenräume dürfen nicht ins UG führen – eigene
   *  Kellertreppe nötig (Nr. 4.2.4) */
  separateStair: boolean;
}

/**
 * Hochhaus und Brandschutzweg eines Gebäudes aus seinen Abschnitten (wie der Grundrissgenerator: Laubengang und Mittelgang mit
 * Kern K1-M = Weg A, Mittelgang mit Treppenpaar = Weg C, sonst B); null unter der Hochhausgrenze. Gemischt ohne Sprinkler (A und C):
 * C, sobald ein Abschnitt zwei Treppenräume hat.
 */
export function highRiseOf(b: { detailing: { type: string; blocks?: readonly Block[] } }): { route: 'A' | 'B' | 'C' } | null {
  if (b.detailing.type !== 'detailed') return null;
  const hh = (b.detailing.blocks ?? []).filter((bl) => bl.numberOfFloors > 1 && bl.firstFloorHeight + (bl.numberOfFloors - 2) * bl.floorHeight > HOCHHAUS_ABOVE_M + 1e-9);
  if (!hh.length) return null;
  const isC = (bl: Block): boolean => bl.teilung?.access === 'mittelgang' && bl.teilung.hochhausRoute === 'C';
  const noSprinkler = hh.every((bl) => bl.teilung?.access === 'laubengang' || (bl.teilung?.access === 'mittelgang' && bl.teilung.hochhausRoute === 'A') || isC(bl));
  return { route: !noSprinkler ? 'B' : hh.some(isC) ? 'C' : 'A' };
}

const hhKinds = (route: 'A' | 'B' | 'C'): Exclude<HighRiseRoomKind, 'airlock'>[] => (route === 'B' ? ['sprinkler', 'fireWater', 'emergencyPower', 'pressurisation'] : ['fireWater', 'emergencyPower']);

function highRiseSummary(route: 'A' | 'B' | 'C', rooms: readonly BasementRoom[], cores: number): HighRiseBasement {
  return {
    route,
    rooms: hhKinds(route).map((kind) => ({ kind, area: HIGH_RISE_ROOM_M2[kind], placed: rooms.some((r) => r.kind === kind) })),
    airlocks: { needed: cores, placed: Math.min(cores, rooms.filter((r) => r.kind === 'airlock').length) },
    separateStair: route !== 'B',
  };
}
export interface BasementRoom {
  kind: BasementRoomKind;
  ring: Ring;
  area: number;
  /** englischer Quelltext (übersetzt in der Darstellung) */
  label: string;
  /** Kellerabteil: laufende Nummer */
  no?: number;
  /** Schleuse: Index des Treppenraums (Kern des Gebäudes), den sie mit der Garage verbindet */
  core?: number;
  /**
   * Türen (Nutzer 02.12.2026: „alle Abstellabteile müssen erreichbar sein“): Öffnung in der Raumkante (a → b), Ziel Garage,
   * Treppenraum der Schleuse oder Gang des Kellerraums. Die Kanten des Raumgraphen beruhen auf diesen Türen.
   */
  doors?: BasementDoor[];
}
export interface BasementDoor {
  at: [P, P];
  /** airlock: Tür in die Schleuse (Kellerraum, der von der Schleuse aus erschlossen ist) */
  to: 'garage' | 'core' | 'aisle' | 'airlock';
}
/** lichte Türbreite (m) */
export const DOOR_W = 0.9;

/**
 * Raumgraph des 1. UG je Gebäude (Nutzer 02.12.2026: „zwischen allen Treppenräumen und Tiefgarage eine Schleuse, fest im
 * Raumgraphen verankert“): Knoten Garage, Treppenräume und Räume, Kanten = Türen. Ein Treppenraum hat nie eine Tür zur Garage,
 * nur zu seiner Schleuse; die Schleuse hat die zweite Tür zur Garage. Kellerabteile öffnen in ihren Kellerraum.
 */
export interface BasementGraph {
  nodes: { id: string; kind: 'garage' | 'core' | BasementRoomKind; room?: number; core?: number }[];
  /** `at`: Lage der Tür (fehlt, wenn im Plan keine Wand frei war – der Weg ist dann nicht nachgewiesen) */
  edges: { a: string; b: string; kind: 'door'; at?: [P, P] }[];
}
/** Treppenräume ohne Weg über eine Schleuse zur Garage (leer = jeder Treppenraum ist angeschlossen) */
export function coresWithoutAirlock(g: BasementGraph): number[] {
  const kind = new Map(g.nodes.map((n) => [n.id, n.kind]));
  const nb = (id: string) => g.edges.flatMap((e) => (e.a === id ? [e.b] : e.b === id ? [e.a] : []));
  return g.nodes
    .filter((n) => n.kind === 'core')
    .filter((n) => nb(n.id).includes('garage') || !nb(n.id).some((x) => kind.get(x) === 'airlock' && nb(x).includes('garage')))
    .map((n) => n.core!);
}

export interface CellarZone {
  rooms: BasementRoom[];
  cellars: { needed: number; placed: number };
  bikes: { spaces: number; placed: number };
  technical: boolean;
  /** Dok. 81 Phase F: Hochhaus – Schleusen und Technikräume im 1. UG */
  highRise?: HighRiseBasement;
  /** Schleusen zwischen den Treppenräumen in der Tiefgarage und der Garage (Soll = Treppenräume in der Garage) */
  airlocks?: { needed: number; placed: number };
  /** Raumgraph des 1. UG (nur mit Tiefgarage) */
  graph?: BasementGraph;
}

const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
const segDistV = (p: V, a: V, b: V): number => {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const ccwV = (q: V[]): V[] => (ringArea(q.map((v) => [v.x, v.y] as P)) < 0 ? [...q].reverse() : q);
const toV = (p: P): V => ({ x: p[0], y: p[1] });
const toP = (v: V): P => [v.x, v.y];

/** kleinster Abstand vom Punkt p in Richtung d bis zu einer Kante der Ringe (Infinity = keine) */
function rayHit(p: P, d: P, rings: Ring[]): number {
  let best = Infinity;
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const t = (wx * ey - wy * ex) / den;
      const s = (wx * d[1] - wy * d[0]) / den;
      if (t > 1e-6 && s >= -1e-9 && s <= 1 + 1e-9) best = Math.min(best, t);
    }
  return best;
}
export const centroidOf = (r: Ring): P => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i];
    const [x1, y1] = r[(i + 1) % r.length];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  return a ? [cx / (3 * a), cy / (3 * a)] : r[0];
};

interface Cursor {
  dir: 1 | -1;
  side: 1 | -1;
  /** belegte Länge ab der Kernseite */
  o: number;
  /** Tiefe der Seite ab dem Kellergang */
  depth: number;
  alive: boolean;
}
interface CoreFrame {
  c: P;
  U: P;
  V: P;
  /** Kernseiten in U (relativ zu c) */
  u0: number;
  u1: number;
  cursors: Cursor[];
}
type Item = { kind: 'utility' | 'technical' | 'bike' | HighRiseRoomKind; area: number; label: string } | { kind: 'cellars'; n: number };

/** Rahmen eines Kerns: U entlang der Gebäudeachse (längere Ausdehnung durch den Kern), Seiten links/rechts des Kellergangs */
function coreFrame(core: Ring, outline: Ring[]): CoreFrame | null {
  const c = centroidOf(core);
  if (!outline.some((r) => ringArea(r) > 0 && pointInRing(c, r)) || outline.some((r) => ringArea(r) < 0 && pointInRing(c, r))) return null;
  let e: P = [1, 0];
  let el = 0;
  for (let i = 0; i < core.length; i++) {
    const a = core[i], b = core[(i + 1) % core.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > el) {
      el = l;
      e = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    }
  }
  const axes: P[] = [e, [-e[1], e[0]]];
  const ext = (d: P) => rayHit(c, d, outline) + rayHit(c, [-d[0], -d[1]], outline);
  const U = ext(axes[0]) >= ext(axes[1]) ? axes[0] : axes[1];
  const V: P = [-U[1], U[0]];
  const pu = core.map((p) => (p[0] - c[0]) * U[0] + (p[1] - c[1]) * U[1]);
  const up = rayHit(c, V, outline);
  const dn = rayHit(c, [-V[0], -V[1]], outline);
  const half = CORRIDOR_W / 2;
  const cursors: Cursor[] = [];
  for (const dir of [1, -1] as const)
    for (const side of [1, -1] as const) {
      const depth = (side === 1 ? up : dn) - half;
      if (Number.isFinite(depth) && depth >= ROOM_MIN_W) cursors.push({ dir, side, o: 0, depth, alive: true });
    }
  return { c, U, V, u0: Math.min(...pu), u1: Math.max(...pu), cursors };
}
/** Punkt (u, v) des Kernrahmens → gebäudelokal */
const at = (f: CoreFrame, u: number, v: number): P => [f.c[0] + f.U[0] * u + f.V[0] * v, f.c[1] + f.U[1] * u + f.V[1] * v];
/** Rechteck u ∈ [ua, ub], v ∈ [va, vb] */
const rectOf = (f: CoreFrame, ua: number, ub: number, va: number, vb: number): Ring => ccw([at(f, ua, va), at(f, ub, va), at(f, ub, vb), at(f, ua, vb)]);
/** Abschnitt der Seite: u-Bereich ab der Kernseite, v ab dem Kellergang */
function slice(f: CoreFrame, k: Cursor, o: number, w: number, d0: number, d1: number): Ring {
  const ua = k.dir === 1 ? f.u1 + o : f.u0 - o - w;
  const ub = k.dir === 1 ? f.u1 + o + w : f.u0 - o;
  const h = CORRIDOR_W / 2;
  const va = k.side === 1 ? h + d0 : -h - d1;
  const vb = k.side === 1 ? h + d1 : -h - d0;
  return rectOf(f, ua, ub, va, vb);
}

function fits(r: Ring, outline: Ring[], blocked: Ring[]): boolean {
  const pts = r.flatMap((p, i) => {
    const q = r[(i + 1) % r.length];
    return [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as P];
  });
  // Ecken dürfen auf dem Umriss liegen: 2 cm nach innen geprüft
  const c = centroidOf(r);
  const inner = pts.map((p) => {
    const dx = c[0] - p[0], dy = c[1] - p[1], l = Math.hypot(dx, dy) || 1;
    return [p[0] + (dx / l) * 0.02, p[1] + (dy / l) * 0.02] as P;
  });
  const inside = (p: P) => outline.some((o) => ringArea(o) > 0 && pointInRing(p, o)) && !outline.some((o) => ringArea(o) < 0 && pointInRing(p, o));
  if (!inner.every(inside)) return false;
  const rv = r.map(toV);
  return !blocked.some((x) => convexOverlap(rv, x.map(toV), 0.02));
}

/** legt die Posten an einem Kern ab; gibt die nicht untergebrachten zurück */
function placeAt(f: CoreFrame, items: Item[], outline: Ring[], blocked: Ring[], rooms: BasementRoom[], no: { n: number }): Item[] {
  const rest: Item[] = [];
  const next = () => f.cursors.filter((k) => k.alive).sort((a, b) => a.o - b.o)[0];
  for (const it0 of items) {
    let it: Item | null = it0;
    while (it) {
      const k = next();
      if (!k) {
        rest.push(it);
        break;
      }
      if (it.kind === 'cellars') {
        const rows = Math.floor(k.depth / CELLAR_W);
        if (rows < 1) {
          k.alive = false;
          continue;
        }
        const two = it.n > rows;
        const w = two ? 2 * CELLAR_W + AISLE_W : CELLAR_W + AISLE_W;
        const outer = slice(f, k, k.o, w, 0, k.depth);
        if (!fits(outer, outline, blocked)) {
          k.alive = false;
          continue;
        }
        const take = Math.min(it.n, two ? 2 * rows : rows);
        const cells: BasementRoom[] = [];
        // Spalte an der Kernseite, Stichgang, zweite Spalte; Reihen vom Kellergang nach außen
        const cols = two ? [0, CELLAR_W + AISLE_W] : [AISLE_W];
        let placed = 0;
        for (const co of cols)
          for (let r = 0; r < rows && placed < take; r++, placed++)
            cells.push({ kind: 'cellar', ring: slice(f, k, k.o + co, CELLAR_W, r * CELLAR_W, (r + 1) * CELLAR_W), area: CELLAR_M2, label: 'Cellar', no: ++no.n });
        rooms.push({ kind: 'cellarRoom', ring: outer, area: Math.abs(ringArea(outer)), label: 'Cellar compartments' }, ...cells);
        k.o += w;
        it = it.n > take ? { kind: 'cellars', n: it.n - take } : null;
      } else {
        const w = Math.max(ROOM_MIN_W, Math.ceil((it.area / k.depth) * 10) / 10);
        const r = slice(f, k, k.o, w, 0, k.depth);
        if (!fits(r, outline, blocked)) {
          k.alive = false;
          continue;
        }
        rooms.push({ kind: it.kind, ring: r, area: Math.abs(ringArea(r)), label: it.label });
        k.o += w;
        it = null;
      }
    }
  }
  return rest;
}

/** Kellergang je Richtung bis zum weitesten Raum */
function corridors(f: CoreFrame): BasementRoom[] {
  const out: BasementRoom[] = [];
  const h = CORRIDOR_W / 2;
  for (const dir of [1, -1] as const) {
    const len = Math.max(0, ...f.cursors.filter((k) => k.dir === dir).map((k) => k.o));
    if (len <= 0) continue;
    const r = dir === 1 ? rectOf(f, f.u1, f.u1 + len, -h, h) : rectOf(f, f.u0 - len, f.u0, -h, h);
    out.push({ kind: 'corridor', ring: r, area: Math.abs(ringArea(r)), label: 'Basement corridor' });
  }
  return out;
}

/**
 * Nebenräume im 1. UG an den Kernen (gebäudelokal): Hausanschluss und Technik am ersten Kern, Kellerabteile anteilig an
 * allen Kernen (Abstellraum je Wohnung ist Landesrecht, GK 3–5), was an einem Kern keinen Platz fand an den übrigen,
 * zuletzt der Fahrradraum (kann auch ebenerdig liegen).
 * @param blocked Flächen, die frei bleiben (Kerne, Kerne anderer Gebäude, Rampe mit ihren Zonen)
 */
export function cellarZone(outline: Ring[], cores: Ring[], units: number, blocked: Ring[], startAt?: number, cellarUnits: number = units, highRise: { route: 'A' | 'B' | 'C' } | null = null, opts: { bikes?: boolean; bikesPerUnit?: number } = {}): CellarZone {
  const frames = cores.map((c) => coreFrame(c, outline)).filter((f): f is CoreFrame => !!f);
  const rooms: BasementRoom[] = [];
  const needed = cellarUnits;
  const bikes = Math.ceil(units * (opts.bikesPerUnit ?? BIKES_PER_UNIT));
  const no = { n: 0 };
  if (!frames.length) return { rooms, cellars: { needed, placed: 0 }, bikes: { spaces: bikes, placed: 0 }, technical: false };
  const share = (i: number) => Math.floor(needed / frames.length) + (i < needed % frames.length ? 1 : 0);
  // gebündelt (startAt): alles der Reihe nach ab einem Kern, dann an den nächstgelegenen – lange zusammenhängende Streifen
  // statt vieler Stücke; sonst anteilig je Kern
  const start = startAt !== undefined && frames[startAt] ? frames[startAt]! : null;
  const order = start ? [...frames].sort((x, y) => Math.hypot(x.c[0] - start.c[0], x.c[1] - start.c[1]) - Math.hypot(y.c[0] - start.c[0], y.c[1] - start.c[1])) : frames;
  const placeAll = (items: Item[], from = 0) => {
    let rest = items;
    for (let k = 0; k < order.length && rest.length; k++) rest = placeAt(order[(from + k) % order.length]!, rest, outline, blocked, rooms, no);
    return rest;
  };
  // Hochhaus: die Sicherheitsschleuse liegt am Kern (erster Raum am Kellergang jedes Kerns), die Technik des Hochhauses folgt auf
  // Hausanschluss und Technik
  if (highRise) for (const f of frames) placeAt(f, [{ kind: 'airlock', area: AIRLOCK_M2, label: HIGH_RISE_ROOM_LABEL.airlock }], outline, blocked, rooms, no);
  let rest = placeAll([
    { kind: 'utility', area: UTILITY_M2, label: 'Utility connection room' }, { kind: 'technical', area: technicalM2(units), label: 'Plant room' },
    ...(highRise ? hhKinds(highRise.route).map((k): Item => ({ kind: k, area: HIGH_RISE_ROOM_M2[k], label: HIGH_RISE_ROOM_LABEL[k] })) : []),
  ]);
  if (start) rest.push({ kind: 'cellars', n: needed });
  else
    frames.forEach((f, i) => {
      if (share(i) > 0) rest.push(...placeAt(f, [{ kind: 'cellars', n: share(i) }], outline, blocked, rooms, no));
    });
  rest = placeAll(rest);
  // Fahrradraum nur mit Zufahrt (Tiefgarage); im reinen Keller ohne Rampe liegt er im Erdgeschoss (Dok. 96 §3)
  if (bikes > 0 && opts.bikes !== false) placeAll([{ kind: 'bike', area: bikes * BIKE_M2, label: 'Bicycle room' }], start ? 0 : frames.length - 1);
  for (const f of frames) rooms.push(...corridors(f));
  return {
    rooms,
    cellars: { needed, placed: no.n },
    bikes: { spaces: bikes, placed: rooms.some((r) => r.kind === 'bike') ? bikes : 0 },
    technical: rooms.some((r) => r.kind === 'technical'),
    ...(highRise ? { highRise: highRiseSummary(highRise.route, rooms, frames.length) } : {}),
  };
}

// ---------------- Gebäude über Tiefgaragen ----------------

type Placed = { transformation: { position: V; rotation: number } };

/** Tiefgarage im Sinne des UG: Parkobjekt mit Polygon, nicht ebenerdig/Hofdeck, sichtbar */
export function isUndergroundGarage(o: { type: string; properties?: unknown; footprint?: { type: string } }): o is Parking {
  const p = o.properties as { type?: string; isVisible?: boolean } | undefined;
  return o.type === 'parking' && p?.type !== 'ground-parking' && p?.type !== 'elevated-courtyard-parking' && p?.isVisible !== false && o.footprint?.type === 'polygon';
}

const rad = (deg: number | undefined) => ((deg ?? 0) * Math.PI) / 180;
/** Welt → objektlokal */
export function localOf(o: Placed): (p: V) => P {
  const r = -rad(o.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = o.transformation.position;
  return (p) => {
    const x = p.x - px, y = p.y - py;
    return [x * c - y * s, x * s + y * c];
  };
}
/** objektlokal → Welt */
export function worldOf(o: Placed): (p: V) => V {
  const r = rad(o.transformation.rotation);
  const c = Math.cos(r), s = Math.sin(r);
  const { x: px, y: py } = o.transformation.position;
  return (p) => ({ x: p.x * c - p.y * s + px, y: p.x * s + p.y * c + py });
}

const closeRing = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0][0], r[0][1]]];
const openRing = (r: [number, number][]): Ring => {
  const pts = r.map((p) => [p[0], p[1]] as P);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
};
const multiArea = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i === 0 ? 1 : -1) * Math.abs(ringArea(openRing(r))), 0), 0);
function safeIntersectionArea(a: Polygon[], b: Polygon): number {
  try {
    return multiArea(polygonClipping.intersection(a as MultiPolygon, b));
  } catch {
    return 0;
  }
}

/** Gebäudeumriss als Polygone mit Löchern (außen gegen, Höfe im Uhrzeigersinn) */
export function footprintPolys(outline: Ring[]): Polygon[] {
  const outer = outline.filter((r) => ringArea(r) > 0);
  const holes = outline.filter((r) => ringArea(r) < 0);
  return outer.map((o) => [closeRing(o), ...holes.filter((h) => pointInRing(h[0], o)).map((h) => closeRing([...h].reverse()))]);
}

export interface GarageUnder {
  o: Parking;
  /** Umriss gebäudelokal (gegen den Uhrzeigersinn) */
  outline: Ring;
  levels: number;
}

/** Tiefgaragen unter (bzw. am) Gebäude, gebäudelokal; `outline` = Gebäudeumriss aus `basementBase` */
export function garagesUnder(b: Placed, outline: Ring[], objects: readonly { type: string }[]): GarageUnder[] {
  const loc = localOf(b);
  const foot = footprintPolys(outline);
  const out: GarageUnder[] = [];
  for (const o of objects as { type: string; properties?: unknown; footprint?: { type: string } }[]) {
    if (!isUndergroundGarage(o) || o.footprint.type !== 'polygon') continue;
    const w = worldOf(o);
    const gl = ccw(o.footprint.polygon.map((p) => loc(w(p))));
    if (gl.length < 3) continue;
    if (safeIntersectionArea(foot, [closeRing(gl)]) < 1) continue;
    out.push({ o, outline: gl, levels: Math.max(1, Math.round(Number(o.properties.numberOfStoreys ?? 1))) });
  }
  return out;
}

export type MeshesOf = (b: Building) => readonly MeshData[] | undefined;
const storedMeshes: MeshesOf = (b) => (b.detailing.type === 'detailed' ? b.detailing.meshDatas : undefined);

/** gewählte Nebenraumzone je Gebäudeobjekt (die Wahl rechnet mehrere Garagenlayouts) */
const zoneMemo = new WeakMap<object, { key: string; zone: CellarZone }>();

export interface BuildingBasement {
  outline: Ring[];
  cores: Ring[];
  units: number;
  garages: GarageUnder[];
  /** Kerne anderer Gebäude in der gemeinsamen Tiefgarage (gebäudelokal) */
  otherCores: Ring[];
  /** Rampe mit Belegungs- und Rangierzonen (gebäudelokal) */
  rampBlock: Ring[];
  zone: CellarZone;
}

/**
 * UG-Grundlage eines Gebäudes: Tiefgaragen darunter und Nebenraumzone des 1. UG (gebäudelokal); null ohne Untergeschoss.
 * @param meshesOf meshDatas des Gebäudes (Vorgabe: die gespeicherten; der Server rechnet fehlende nach)
 */
export function buildingBasement(b: Building, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): BuildingBasement | null {
  if (b.type !== 'building' || b.detailing.type !== 'detailed') return null;
  const base = withPlanCores(b, basementBase(meshesOf(b)));
  if (!base) return null;
  const garages = garagesUnder(b, base.outline, objects);
  if (!garages.length) {
    // Keller ohne Tiefgarage (Dok. 96 §3): ein UG unter dem Gebäude mit Hausanschluss, Technik und Kellerabteilen nach Bedarf;
    // der Fahrradraum bleibt im Erdgeschoss (keine Rampe). „Keller aus“: kein Untergeschoss.
    if (!hasCellar(b)) return null;
    const zone = cellarZone(base.outline, base.cores, base.units, base.cores, undefined, cellarUnitsOf(b, base.units), null, { bikes: false });
    return { ...base, garages: [], otherCores: [], rampBlock: [], zone };
  }
  const loc = localOf(b);
  const toLoc = (o: Parking) => {
    const w = worldOf(o);
    return (q: V) => loc(w(q));
  };
  const otherCores = garages
    .flatMap((g) => garageCoresOf(g.o, objects, meshesOf).map((k) => k.map(loc)))
    .filter((k) => !base.cores.some((c) => pointInRing(centroidOf(k), c) || pointInRing(centroidOf(c), k) || Math.hypot(centroidOf(c)[0] - centroidOf(k)[0], centroidOf(c)[1] - centroidOf(k)[1]) < 0.5));
  const rampBlock = garages.flatMap((g) => {
    const p = g.o.properties;
    if (!p.garage?.ramp || p.garage.ramp.length !== 4) return [];
    const z = rampZones(p.garage.ramp, Math.max(p.aisleWidth ?? 6.5, 5.5));
    return [z.occupied, ...z.maneuvering].map((r) => r.map(toLoc(g.o)));
  });
  // Nebenräume: bei einer vom Generator geplanten Garage aus deren Restflächen (garageRooms), sonst an den Kernen
  const planned = garages.find((g) => g.o.properties.garage);
  let zone: CellarZone;
  if (planned) {
    const gr = garageRooms(planned.o, objects, meshesOf);
    const mine = gr.byBuilding.get(b.id);
    const inv = (q: V) => loc(q);
    const hr = highRiseOf(b);
    zone = mine
      ? { rooms: mine.rooms.map((r) => ({ ...r, ring: ccw(r.ring.map((q) => inv(toV(q)))), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: [inv(toV(d.at[0])), inv(toV(d.at[1]))] as [P, P] })) } : {}) })), cellars: mine.cellars, bikes: mine.bikes, technical: mine.technical, ...(mine.highRise ? { highRise: mine.highRise } : {}), ...(mine.airlocks ? { airlocks: mine.airlocks } : {}), ...(mine.graph ? { graph: { ...mine.graph, edges: mine.graph.edges.map((e) => (e.at ? { ...e, at: [inv(toV(e.at[0])), inv(toV(e.at[1]))] as [P, P] } : e)) } } : {}) }
      : { rooms: [], cellars: { needed: cellarUnitsOf(b, base.units), placed: 0 }, bikes: { spaces: Math.ceil(base.units * bikesPerUnitOf(objects)), placed: 0 }, technical: false, ...(hr ? { highRise: highRiseSummary(hr.route, [], base.cores.length) } : {}) };
  } else zone = cellarZone(base.outline, base.cores, base.units, [...base.cores, ...otherCores, ...rampBlock], undefined, cellarUnitsOf(b, base.units), highRiseOf(b), { bikesPerUnit: bikesPerUnitOf(objects) });
  return { ...base, garages, otherCores, rampBlock, zone };
}

/** Räume der Nebenraumzone, die Stellplatzfläche belegen (die Abteile liegen im Abteilraum) */
export const zoneObstacles = (z: CellarZone): BasementRoom[] => z.rooms.filter((r) => r.kind !== 'cellar');

/**
 * Keller am Gebäude (Dok. 96 §3, Nutzer 30.11.2026: „i. d. R. mit Keller und Tiefgarage … an/ausschalten“): `properties.cellar`;
 * ohne Angabe an. Aus: keine Kellerabteile; ohne Tiefgarage dann kein Untergeschoss – Hausanschluss, Technik, Fahrrad- und
 * Abstellräume plant das Erdgeschoss.
 */
export function hasCellar(b: { properties?: unknown }): boolean {
  return (b.properties as { cellar?: unknown } | undefined)?.cellar !== false;
}

/**
 * Wohnungen des Gebäudes, die ein Kellerabteil brauchen (Nutzer 20.11.2026): nur Wohnungen ohne Abstellraum im Grundriss.
 * Die Zahl steht am Gebäude (`properties.cellarUnits`, von der App aus den Detailgrundrissen gesetzt). Ohne Angabe gilt 0 –
 * der Grundrissgenerator plant den Abstellraum in der Wohnung; ob er überall gelingt, zeigt erst die Grundrissberechnung.
 */
export function cellarUnitsOf(b: { properties?: unknown }, units: number): number {
  if (!hasCellar(b)) return 0;
  const n = Number((b.properties as { cellarUnits?: unknown } | undefined)?.cellarUnits);
  return Number.isFinite(n) ? Math.max(0, Math.min(units, Math.round(n))) : 0;
}

// ---------------- Nebenräume der Garage: Restflächen zuerst ----------------
// Nutzer 20.11.2026: Vorrang haben Stellplätze und durchgehende Fahrgassen. Die Garage wird deshalb zuerst ohne Nebenräume
// geplant; Hausanschluss, Technik und Kellerabteile kommen dann in die Restflächen (hinter und neben den Kernen, in Ecken),
// nach der Nähe zum Kern. Ein Raum gilt nur, wenn danach noch jeder Stellplatz erreichbar ist. Reichen die Restflächen nicht,
// weichen die Stellplätze, die den Kernen am nächsten liegen (je Stellplatz zwei Abteile). Der Fahrradraum nimmt nur, was übrig
// bleibt – er kann auch ebenerdig liegen.

/** Müllraum (ANNAHME): 0,3 m² je Wohnung, mindestens 6 m² – Standplätze für 1.100-l-Behälter mit Bewegungsfläche */
export const wasteM2 = (units: number) => Math.max(6, Math.round(0.3 * units));
/** Sicherheitsschleuse: Restfläche höchstens so weit vom Kernumriss (m, nächste Ecke der Fläche) – sie grenzt an den Kern */
const AIRLOCK_REACH = 0.6;
/** Stellplatz, der einer Schleuse weicht: höchstens so weit (m) vom Mittelpunkt des Kerns (nächste Ecke) */
const AIRLOCK_SPOT_REACH = 7;
/** Fahrradraum: kleinste Tiefe (m) – ein Fahrrad mit Lenker, Zugang aus der Fahrgasse (ANNAHME) */
const BIKE_DEPTH = 2;
/** Müllraum im UG: höchstens so weit (m) vom Rampenfuß, sonst im Erdgeschoss (ANNAHME) */
const WASTE_REACH = 15;
/** kleinste Restfläche, die ein Raum wird */
const ROOM_MIN_M2 = 3;
/** Abstellraum aus Restfläche erst ab dieser Größe (Nutzer 03.12.2026: keine winzigen Zwischenflächen mit eigener Nutzung); kleinere
 * Reste sind Installationsfläche ohne Wand */
const STORAGE_MIN_M2 = 10;

export interface GarageRoom extends BasementRoom {
  /** Gebäude, dem der Raum zugeordnet ist */
  building: string;
}
export interface GarageRooms {
  rest: GarageLayout;
  first: GarageLayout;
  /** alle Nebenräume (Weltkoordinaten) */
  rooms: GarageRoom[];
  obstacles: V[][];
  displaced: number;
  /**
   * Rettungswege im 1. UG (MGarVO § 12, Nutzer 02.12.2026): Lauflänge (m) von jedem Stellplatz zur nächsten Tür einer Schleuse
   * (Treppenraum); `over` Stellplätze weiter als ESCAPE_MAX_M. Ohne Schleuse in der Garage: maxM = Infinity.
   */
  escape?: { maxM: number; over: number; limit: number };
  byBuilding: Map<string, { rooms: GarageRoom[]; cellars: { needed: number; placed: number }; bikes: { spaces: number; placed: number }; technical: boolean; highRise?: HighRiseBasement; airlocks?: { needed: number; placed: number }; graph?: BasementGraph }>;
}

const roomsMemo = new WeakMap<object, { key: string; value: GarageRooms }>();

/** Eigenschaften der Garage, mit denen Layout, Statistik und Plan rechnen (auch die gewählte Aufstellung) */
export const garagePropsOf = (pr: Parking['properties']) => ({ spotWidth: pr.spotWidth, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth, arrangement: pr.garage?.arrangement ?? null, land: pr.garage?.land ?? null, hint: pr.garage?.hint ?? null, maxSpotsPerRow: (pr as { maxSpotsPerRow?: number | null }).maxSpotsPerRow ?? null, spotAngle: pr.garage?.angle ?? null });

/** Kerben unter 0,05 m² (Ecke eines Nachbarplatzes, Schnittreste) aus einem Raumumriss nehmen – keine Zacken und Mini-Stufen */
function dropNotches(r: Ring): Ring {
  const out = [...r];
  // nur Ecken, deren Wegfall den Raum verkleinert (nach innen) – nie in Nachbarplätze hinein
  const sgn = Math.sign(r.reduce((s0, p, i) => { const q = r[(i + 1) % r.length]!; return s0 + p[0] * q[1] - q[0] * p[1]; }, 0)) || 1;
  for (let again = true; again && out.length > 4; ) {
    again = false;
    for (let i = 0; i < out.length && out.length > 4; i++) {
      const a = out[(i + out.length - 1) % out.length]!, b = out[i]!, c = out[(i + 1) % out.length]!;
      const cr = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * sgn;
      if (cr > 0 && cr / 2 < 0.05) {
        out.splice(i, 1);
        again = true;
        break;
      }
    }
  }
  return out;
}

/**
 * Nebenräume der Tiefgarage (Nutzer 20.11.2026): die Garage wird zuerst ohne Nebenräume geplant; was weder Stellplatz noch
 * Fahrfläche ist (garageRest), wird Raum – Hausanschluss und Technik nächst einem Kern, Müllraum nächst der Rampe,
 * Kellerabteile nächst den Kernen, Fahrradraum, der Rest Lager (zugänglich) bzw. Installationsfläche (nur über
 * Revisionsöffnungen). Reichen die Restflächen für Abteile, Hausanschluss oder Technik nicht, weichen die Stellplätze nächst
 * den Kernen (je Stellplatz zwei Abteile).
 */
export function garageRooms(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): GarageRooms {
  const pr = p.properties;
  const tw = worldOf(p);
  const outline = (p.footprint.type === 'polygon' ? p.footprint.polygon : []).map(tw);
  const cores = garageCoresOf(p, objects, meshesOf);
  const ramp = pr.garage?.ramp ? pr.garage.ramp.map(tw) : null;
  const props = garagePropsOf(pr);
  // Gebäude über dieser Garage: Einheiten und Kerne (Welt)
  // planN: die ersten planN Kerne sind Treppenräume aus dem Grundriss, die übrigen Kerne von Abschnitten ohne Grundriss (0: keine
  // Treppenräume aus dem Grundriss gespeichert, die Podestkanten gelten für alle Kerne)
  const houses: { id: string; units: number; cellars: number; cores: P[]; planN: number; hr: { route: 'A' | 'B' | 'C' } | null; landing: [V, V][] }[] = [];
  for (const b of objects as Building[]) {
    if (b.type !== 'building' || b.detailing.type !== 'detailed' || houses.some((h) => h.id === b.id)) continue; // der Generator reicht Gebäude doppelt herein
    const base = withPlanCores(b, basementBase(meshesOf(b)));
    if (!base || !garagesUnder(b, base.outline, objects).some((g) => g.o.id === p.id)) continue;
    const w = worldOf(b);
    houses.push({ id: b.id, units: base.units, cellars: cellarUnitsOf(b, base.units), cores: base.cores.map((c) => { const q = w(toV(centroidOf(c))); return [q.x, q.y] as P; }), planN: planCoresOf(b).length, hr: highRiseOf(b), landing: landingEdgesOf(b).map(([a, c]) => [w(toV(a)), w(toV(c))] as [V, V]) });
  }
  const landings = houses.flatMap((h) => h.landing);
  const key = JSON.stringify([outline, cores, ramp, props, houses, bikesPerUnitOf(objects as never)]);
  const memo = roomsMemo.get(p);
  if (memo?.key === key) return memo.value;

  const rest = garageLayout(outline, cores, ramp, props);
  // Schrägaufstellung fährt man in Einbahngassen (schmaler als die Gegenverkehrsgasse): die Erreichbarkeit rechnet mit deren Breite
  const oneWayR = !!rest.arrangement && rest.arrangement !== 'ring' && !rest.arrangement.startsWith('90');
  const bikeRate = bikesPerUnitOf(objects as never);
  const byBuilding: GarageRooms['byBuilding'] = new Map(houses.map((h) => [h.id, { rooms: [], cellars: { needed: h.cellars, placed: 0 }, bikes: { spaces: Math.ceil(h.units * bikeRate), placed: 0 }, technical: false }]));
  const done = (value: GarageRooms) => {
    roomsMemo.set(p, { key, value });
    return value;
  };
  const units = houses.reduce((s0, h) => s0 + h.units, 0);
  if (!units || outline.length < 3) return done({ rest, first: rest, rooms: [], obstacles: [], displaced: 0, byBuilding });

  // Kerne der Gebäude; ohne Kern in der Garage zählt der Abstand zum nächsten Garagenkern
  const anchors: { at: P; house: string }[] = houses.flatMap((h) => h.cores.map((c) => ({ at: c, house: h.id })));
  const near = (q: V) => {
    let best = anchors[0];
    let d = Infinity;
    for (const a of anchors) {
      const dd = Math.hypot(a.at[0] - q.x, a.at[1] - q.y);
      if (dd < d) { d = dd; best = a; }
    }
    return { d, house: best?.house ?? houses[0]!.id };
  };
  const mid = (q: V[]): V => ({ x: q.reduce((s0, v) => s0 + v.x, 0) / q.length, y: q.reduce((s0, v) => s0 + v.y, 0) / q.length });
  const rampMid = ramp && ramp.length === 4 ? mid([ramp[2], ramp[3]]) : null;
  // Rampe samt An- und Abfahrt (eine Gassenbreite je Ende): nie Zugang zu einem Raum (Nutzer 02.12.2026)
  const rampNoGo: V[][] = ramp && ramp.length === 4 ? [rampZones(ramp, Math.max(props.aisleWidth ?? 6.5, 5.5)).occupied] : [];


  // Restflächen im Rahmen der Reihen: lange Seite u, Tiefe v
  const ang = ((rest.frame ?? mainAngle(outline)) * Math.PI) / 180;
  const ux = { x: Math.cos(ang), y: Math.sin(ang) }, vy = { x: -Math.sin(ang), y: Math.cos(ang) };
  type Piece = { ring: V[]; access: boolean };
  const frameOf = (q: V[]) => {
    const us = q.map((v) => v.x * ux.x + v.y * ux.y), vs = q.map((v) => v.x * vy.x + v.y * vy.y);
    const box = { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
    const long = box.u1 - box.u0 >= box.v1 - box.v0;
    const L = long ? box.u1 - box.u0 : box.v1 - box.v0, D = long ? box.v1 - box.v0 : box.u1 - box.u0;
    const at = (s: number, t: number): V => {
      // s längs, t quer (vom Minimum gemessen)
      const uu = long ? box.u0 + s : box.u0 + t, vv = long ? box.v0 + t : box.v0 + s;
      return { x: ux.x * uu + vy.x * vv, y: ux.y * uu + vy.y * vv };
    };
    return { L, D, at };
  };
  const areaOf = (q: V[]) => Math.abs(ringArea(q.map((v) => [v.x, v.y] as P)));
  /** Fläche in Rechtecke im Raster der Reihen teilen (Raster aus ihren Eckkoordinaten, gierig die größten Rechtecke); an schrägen
   * Wänden folgen die Teile der Wand */
  const rectParts = (q: V[]): V[][] => {
    const U = (v: V) => v.x * ux.x + v.y * ux.y, W = (v: V) => v.x * vy.x + v.y * vy.y;
    const axis = (xs: number[]) => {
      const s0 = [...xs].sort((a, b) => a - b);
      const out = [s0[0]!];
      for (const x of s0) if (x - out[out.length - 1]! > 0.3) out.push(x);
      out[out.length - 1] = s0[s0.length - 1]!;
      return out;
    };
    // Rasterlinien nur aus achsparallelen Kanten (ab 0,5 m): schräge Wände und schräge Stellplatzkanten liegen in den Zellen
    const cu = [Math.min(...q.map(U)), Math.max(...q.map(U))], cv = [Math.min(...q.map(W)), Math.max(...q.map(W))];
    q.forEach((a, i) => {
      const b = q[(i + 1) % q.length]!;
      const du = U(b) - U(a), dv = W(b) - W(a);
      if (Math.abs(du) < 0.02 && Math.abs(dv) >= 0.5) cu.push((U(a) + U(b)) / 2);
      if (Math.abs(dv) < 0.02 && Math.abs(du) >= 0.5) cv.push((W(a) + W(b)) / 2);
    });
    const us = axis(cu), vs = axis(cv);
    const nu = us.length - 1, nv = vs.length - 1;
    if (nu < 1 || nv < 1 || nu * nv > 900) return [q];
    const box = (a0: number, a1: number, b0: number, b1: number): V[] => [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => ({ x: ux.x * a! + vy.x * b!, y: ux.y * a! + vy.y * b! }));
    const area: number[][] = [];
    for (let i = 0; i < nu; i++) { area.push([]); for (let j = 0; j < nv; j++) area[i]!.push(clip('intersection', q, box(us[i]!, us[i + 1]!, vs[j]!, vs[j + 1]!)).reduce((s0, x) => s0 + areaOf(x), 0)); }
    const taken = area.map((row) => row.map((a) => a < 0.05));
    const out: V[][] = [];
    for (;;) {
      let best: { i0: number; i1: number; j0: number; j1: number; score: number } | null = null;
      for (let i0 = 0; i0 < nu; i0++) for (let j0 = 0; j0 < nv; j0++) {
        if (taken[i0]![j0]) continue;
        let j1max = nv - 1;
        for (let i1 = i0; i1 < nu && !taken[i1]![j0]; i1++) {
          let a = 0;
          for (let j1 = j0; j1 <= j1max; j1++) {
            let free = true;
            for (let i = i0; i <= i1; i++) if (taken[i]![j1]) { free = false; break; }
            if (!free) { j1max = j1 - 1; break; }
            for (let i = i0; i <= i1; i++) a += area[i]![j1]!;
            const w = Math.min(us[i1 + 1]! - us[i0]!, vs[j1 + 1]! - vs[j0]!);
            const score = w >= 1.5 ? a : a * 0.1;
            if (!best || score > best.score) best = { i0, i1, j0, j1, score };
          }
        }
      }
      if (!best) break;
      for (let i = best.i0; i <= best.i1; i++) for (let j = best.j0; j <= best.j1; j++) taken[i]![j] = true;
      out.push(...clip('intersection', q, box(us[best.i0]!, us[best.i1 + 1]!, vs[best.j0]!, vs[best.j1 + 1]!)));
    }
    return out.length ? out : [q];
  };
  /** Begrenzungsrechtecke überlappen (Vorprüfung vor dem teuren Schnitt) */
  const bbHit = (a: V[], b: V[]) => {
    let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity, bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const v of a) { ax0 = Math.min(ax0, v.x); ax1 = Math.max(ax1, v.x); ay0 = Math.min(ay0, v.y); ay1 = Math.max(ay1, v.y); }
    for (const v of b) { bx0 = Math.min(bx0, v.x); bx1 = Math.max(bx1, v.x); by0 = Math.min(by0, v.y); by1 = Math.max(by1, v.y); }
    return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
  };
  const clip = (op: 'intersection' | 'difference', a: V[], b: V[]): V[][] => {
    try {
      const r = polygonClipping[op]([a.map((v) => [v.x, v.y] as P)], [b.map((v) => [v.x, v.y] as P)]) as MultiPolygon;
      return r.map((pg) => { const q = pg[0].map(toV); q.pop(); return q; }).filter((q) => q.length >= 3 && areaOf(q) > 0.05);
    } catch {
      return op === 'intersection' ? [] : [a];
    }
  };
  /** von der Restfläche einen Abschnitt der Länge s0…s1 längs abtrennen: [Abschnitt, Rest] */
  const slice = (pc: Piece, s0: number, s1: number): [V[][], V[][]] => {
    const f = frameOf(pc.ring);
    const band = [f.at(s0, -1), f.at(s1, -1), f.at(s1, f.D + 1), f.at(s0, f.D + 1)];
    return [clip('intersection', pc.ring, band), clip('difference', pc.ring, band)];
  };
  /** einen Raum von `m2` am Ende nächst `toward` abtrennen; die ganze Fläche, wenn sonst ein zu kleiner Rest bliebe */
  const carve = (pc: Piece, m2: number, toward: V, minLen = 0): { room: V[]; left: Piece[] } => {
    const f = frameOf(pc.ring);
    const area = areaOf(pc.ring);
    const len = Math.max(minLen, Math.ceil((m2 / Math.max(0.5, area / Math.max(f.L, 0.5))) * 2) / 2);
    if (area - m2 < ROOM_MIN_M2 || len >= f.L - 1) return { room: pc.ring, left: [] };
    const fromStart = Math.hypot(f.at(0, f.D / 2).x - toward.x, f.at(0, f.D / 2).y - toward.y) <= Math.hypot(f.at(f.L, f.D / 2).x - toward.x, f.at(f.L, f.D / 2).y - toward.y);
    // die Fläche ist nicht überall gleich tief: verlängern, bis der Raum seine Größe hat (Reste werden keinem Raum mehr zugeschlagen)
    let l = len;
    let [cut, left] = fromStart ? slice(pc, -1, l) : slice(pc, f.L - l, f.L + 1);
    while (cut.length && Math.max(...cut.map(areaOf)) < m2 && l < f.L - 1) {
      l += 0.5;
      [cut, left] = fromStart ? slice(pc, -1, l) : slice(pc, f.L - l, f.L + 1);
    }
    if (!cut.length || l >= f.L - 1) return { room: pc.ring, left: [] };
    const room = cut.sort((a, b) => areaOf(b) - areaOf(a))[0];
    scraps.push(...left.filter((q) => narrow(q)));
    return { room, left: left.filter((q) => !narrow(q)).map((q) => ({ ring: q, access: pc.access })) };
  };

  // Restflächen; kleine (unter 3 m²) und schmale (unter 1,5 m) werden keine eigenen Räume, sondern am Ende dem Nachbarraum
  // zugeschlagen – der UG-Plan hat so keine Löcher (Nutzer 20.11.2026)
  const rests = garageRest(outline, cores, ramp, props, rest, 0.5);
  const narrow = (q: V[]) => {
    const f = frameOf(q);
    return f.D < 1.5 - 1e-6 || areaOf(q) < ROOM_MIN_M2;
  };
  const scraps: V[][] = rests.filter((r) => narrow(r.ring)).map((r) => r.ring);
  let pool: Piece[] = rests.filter((r) => r.access && !narrow(r.ring)).map((r) => ({ ring: r.ring, access: true }));
  const closed: Piece[] = rests.filter((r) => !r.access && !narrow(r.ring)).map((r) => ({ ring: r.ring, access: false }));
  // Weg von der Mündung in die Garage (Nutzer 03.12.2026: die Rampe führt nie in einen ungeplanten Bereich): liegen vor der Mündung
  // Restflächen, bleibt ein Streifen in Rampenbreite geradeaus durch sie frei, bis er sie verlässt – dort wird kein Raum geplant
  if (ramp && ramp.length === 4) {
    const m0 = { x: (ramp[3]!.x + ramp[2]!.x) / 2, y: (ramp[3]!.y + ramp[2]!.y) / 2 }, p0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 };
    const L = Math.hypot(m0.x - p0.x, m0.y - p0.y) || 1, u = { x: (m0.x - p0.x) / L, y: (m0.y - p0.y) / L };
    const inRest = (q: V) => pool.some((pc) => pointInRing([q.x, q.y], pc.ring.map((v) => [v.x, v.y] as P)));
    let len = 0;
    while (len < 25 && inRest({ x: m0.x + u.x * (len + 0.5), y: m0.y + u.y * (len + 0.5) })) len += 0.5;
    if (len > 0) {
      const strip: V[] = [ramp[3]!, ramp[2]!, { x: ramp[2]!.x + u.x * (len + 0.5), y: ramp[2]!.y + u.y * (len + 0.5) }, { x: ramp[3]!.x + u.x * (len + 0.5), y: ramp[3]!.y + u.y * (len + 0.5) }];
      pool = pool.flatMap((pc) => clip('difference', pc.ring, strip).map((ring) => ({ ring, access: true })));
    }
  }
  const rooms: GarageRoom[] = [];
  let no = 0;
  const label: Record<string, string> = { utility: 'Utility connection room', technical: 'Plant room', waste: 'Waste room', cellar: 'Cellar', cellarRoom: 'Cellar compartments', bike: 'Bicycle room', storage: 'Storage room', installation: 'Installation space', ...HIGH_RISE_ROOM_LABEL };
  const emit = (kind: BasementRoomKind, q: V[], house: string, extra: Partial<BasementRoom> = {}) => {
    const ring = dropNotches(simplifyRing(q.map((v) => [v.x, v.y] as P)));
    rooms.push({ kind, ring, area: Math.round(Math.abs(ringArea(ring)) * 10) / 10, label: label[kind]!, building: house, ...extra });
  };
  /** grenzt die Fläche (mindestens 1 m Kante) an die Fahrfläche – nicht an Stellplatz, Kern, Raum oder andere Restfläche? */
  const touchesAisle = (q: V[]): boolean => {
    const others = [...pool.map((x) => x.ring), ...closed.map((x) => x.ring), ...rooms.map((r) => r.ring.map(toV))].filter((x) => x !== q).map((x) => x.map((v) => [v.x, v.y] as P));
    const Q = q.map((v) => [v.x, v.y] as P);
    const O = outline.map((v) => [v.x, v.y] as P);
    const block = [...cores, ...rampNoGo, ...rest.spots].map((k) => k.map((v) => [v.x, v.y] as P));
    const open = (p: P) => (!aisleReach || aisleReach(p) || scraps.some((x) => pointInRing(p, x.map((v) => [v.x, v.y] as P)))) && pointInRing(p, O) && !block.some((k) => pointInRing(p, k)) && !others.some((k) => pointInRing(p, k));
    for (let i = 0; i < Q.length; i++) {
      const a = Q[i]!, b = Q[(i + 1) % Q.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1) continue;
      let n: P = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (pointInRing([m[0] + n[0] * 0.05, m[1] + n[1] * 0.05], Q)) n = [-n[0], -n[1]];
      let run = 0;
      for (let c = 0.25; c < L; c += 0.25) {
        const p: P = [a[0] + ((b[0] - a[0]) / L) * c + n[0] * 0.3, a[1] + ((b[1] - a[1]) / L) * c + n[1] * 0.3];
        run = open(p) ? run + 0.25 : 0;
        if (run >= 1) return true;
      }
    }
    return false;
  };
  /** einen Raum aus der Restfläche nächst `toward` (die passende zuerst, sonst die größte); false, wenn keine da ist */
  const place = (kind: BasementRoomKind, m2: number, toward: (q: V[]) => number, house?: string, maxDist = Infinity): boolean => {
    // nur Flächen mit Zugang von der Fahrgasse (nie nur über die Rampe, Nutzer 02.12.2026)
    const fit = pool.filter((pc) => areaOf(pc.ring) >= m2 * 0.9 && toward(pc.ring) <= maxDist && touchesAisle(pc.ring));
    const list = (fit.length ? fit : []).sort((a, b) => toward(a.ring) - toward(b.ring));
    for (const pc of list) {
      const target = pc.ring.reduce((best, v) => (toward([v]) < toward([best]) ? v : best), pc.ring[0]);
      // mindestens 2,0 m breit (DIN 18012), keine schmalen Scheiben aus unregelmäßigen Flächen
      const { room, left } = carve(pc, m2, target, ROOM_MIN_W);
      // der Raum selbst muss an die Fahrgasse grenzen (nicht nur die Fläche, aus der er geschnitten ist)
      if (widthOf(room) < ROOM_MIN_W - 0.05 || !touchesAisle(room)) continue;
      pool = [...pool.filter((x) => x !== pc), ...left];
      emit(kind, room, house ?? near(mid(room)).house);
      return true;
    }
    return false;
  };
  /**
   * Sicherheitsschleuse (Dok. 81 Phase F): ein Rechteck AIRLOCK_W × AIRLOCK_M2/AIRLOCK_W in einer Ecke einer Restfläche, das an den
   * Kern grenzt (`toward` ≤ maxDist); geprüft werden die vier Ecken jeder nahen Restfläche in beiden Lagen
   */
  /** Stellplätze, die weichen (Räume oder freigehaltene Durchgänge) */
  const removed = new Set<number>();
  /** freigehaltene Zugänge der Schleusen zur Fahrgasse: darauf kommt weder Kellerblock noch Stellplatz */
  const accessKeep: V[][] = [];
  const placeAirlock = (toward: (q: V[]) => number, house: string, maxDist: number, core: number): boolean => {
    const w = AIRLOCK_W, d = AIRLOCK_M2 / AIRLOCK_W;
    const cands: { pc: Piece; room: V[]; v: number }[] = [];
    for (const pc of pool.filter((x) => toward(x.ring) <= maxDist && areaOf(x.ring) >= AIRLOCK_M2 * 0.9)) {
      const f = frameOf(pc.ring);
      for (const [a, b] of [[w, d], [d, w]] as const) {
        if (a > f.L + 0.01 || b > f.D + 0.01) continue;
        // an einer Podestkante: die Schleuse wandert längs der Fläche bis an die Kante (sonst nur die Ecken der Fläche)
        const steps = (m: number) => (landings.length ? [...Array(Math.max(0, Math.floor(m / 0.25)) + 1).keys()].map((k) => Math.min(m, k * 0.25)).concat(m) : [0, m]);
        for (const s0 of steps(f.L - a)) for (const t0 of steps(f.D - b)) {
          const q = [f.at(s0, t0), f.at(s0 + a, t0), f.at(s0 + a, t0 + b), f.at(s0, t0 + b)];
          if (!polygonInsideRing(q, pc.ring)) continue;
          const v = toward(q);
          if (v <= maxDist) cands.push({ pc, room: q, v });
        }
      }
    }
    if (!cands.length) return false;
    cands.sort((x, y) => x.v - y.v);
    // keine Schleuse, die eine Gassenverbindung schließt (gerade Drehlage 1: eine Schleuse in der Wendeschleife der Einbahngassen
    // kostete 16 Plätze): die nächste Lage, die keinen Platz hinter eine zu lange Sackgasse legt; sonst die nächste überhaupt
    let best: { pc: Piece; room: V[]; v: number } = cands[0]!;
    if (rest.lines?.length) {
      const spotsNow = rest.spots.filter((_, i) => !removed.has(i));
      const obs = rooms.map((r) => r.ring.map(toV));
      const keptWith = (extra: V[][]) => trimDeadEnds(outline, cores, ramp, props, { ...rest, spots: spotsNow }, [...obs, ...extra]).spots.length;
      const n0 = keptWith([]);
      const tried: V[] = [];
      for (const c of cands) {
        const m = mid(c.room);
        if (tried.some((t) => Math.hypot(t.x - m.x, t.y - m.y) < 1)) continue;
        if (tried.length >= 8) break;
        tried.push(m);
        if (keptWith([c.room]) >= n0) { best = c; break; }
      }
    }
    // Vorzone: ein freier Gang in Schleusenbreite von der Seite der Schleuse, die am kürzesten an die Fahrgasse kommt, bis dorthin
    // (mindestens 1,2 m) – kein anderer Raum verstellt so die Tür zur Garage (Nutzer 02.12.2026)
    const q = best.room, cq = mid(q);
    const PR = best.pc.ring.map((v) => [v.x, v.y] as P);
    const Ol = outline.map((v) => [v.x, v.y] as P);
    const blockR = [...cores, ...rampNoGo, ...rest.spots].map((k) => k.map((v) => [v.x, v.y] as P));
    // Fahrfläche heißt: keine Restfläche (auch keine schmale oder geschlossene), kein Raum, keine Rampe
    const otherR = [...rests.map((x) => x.ring), ...scraps].map((x) => x.map((v) => [v.x, v.y] as P));
    const aisleAt = (p: P) => (!aisleReach || aisleReach(p)) && pointInRing(p, Ol) && !blockR.some((k) => pointInRing(p, k)) && !otherR.some((k) => pointInRing(p, k)) && !rooms.some((r) => pointInRing(p, r.ring));
    let front: V[] | null = null, fd = Infinity;
    for (let i = 0; i < 4; i++) {
      const a = q[i]!, b = q[(i + 1) % 4]!;
      const m = mid([a, b]);
      const l = Math.hypot(m.x - cq.x, m.y - cq.y) || 1;
      const n = { x: (m.x - cq.x) / l, y: (m.y - cq.y) / l };
      let exit = -1;
      for (let t = 0.25; t <= 20; t += 0.25) {
        const p: P = [m.x + n.x * t, m.y + n.y * t];
        // durch Restflächen hindurch (auch fremde, noch nicht vergebene), nicht durch Räume
        if (rooms.some((r) => pointInRing(p, r.ring))) break;
        if (pointInRing(p, PR) || otherR.some((k) => pointInRing(p, k))) continue;
        if (aisleAt(p)) exit = t;
        break;
      }
      if (exit < 0 || exit >= fd) continue;
      fd = exit;
      const t = Math.max(1.2, exit);
      front = [a, b, { x: b.x + n.x * t, y: b.y + n.y * t }, { x: a.x + n.x * t, y: a.y + n.y * t }];
    }
    // kein gerader Weg: kürzester Weg durch die Restflächen bis zur Fahrfläche (Raster im Garagenrahmen), als Gang freigehalten
    const walkR = (p: P) => !rooms.some((r) => pointInRing(p, r.ring)) && !pointInRing(p, best!.room.map((v) => [v.x, v.y] as P)) && pointInRing(p, Ol);
    if (!front) front = accessPath(q, aisleAt, (p) => walkR(p) && !blockR.some((k) => pointInRing(p, k)));
    // auch das nicht: der Weg führt durch einen Stellplatz, der als Durchgang frei bleibt (Schleuse hinter einer Stellplatzreihe)
    if (!front) {
      const hard = [...cores, ...rampNoGo].map((k) => k.map((v) => [v.x, v.y] as P));
      const viaSpot = accessPath(q, aisleAt, (p) => walkR(p) && !hard.some((k) => pointInRing(p, k)));
      if (viaSpot) {
        front = viaSpot;
        rest.spots.forEach((sp, i) => { if (clip('intersection', sp, viaSpot).some((x) => areaOf(x) > 0.3)) removed.add(i); });
      }
    }
    let rest0 = clip('difference', best.pc.ring, best.room);
    if (front) {
      const f0 = front;
      accessKeep.push(f0);
      scraps.push(...rest0.flatMap((x) => clip('intersection', x, f0)));
      rest0 = rest0.flatMap((x) => clip('difference', x, f0));
      // der Gang schneidet auch die anderen Restflächen, durch die er läuft
      const cutP = (list: Piece[]) => list.flatMap((pc) => {
        if (pc === best!.pc || !clip('intersection', pc.ring, f0).length) return [pc];
        scraps.push(...clip('intersection', pc.ring, f0));
        const d = clip('difference', pc.ring, f0);
        scraps.push(...d.filter((x) => narrow(x)));
        return d.filter((x) => !narrow(x)).map((x) => ({ ring: x, access: pc.access }));
      });
      pool = cutP(pool);
      const cl = cutP(closed);
      closed.splice(0, closed.length, ...cl);
    }
    const left = rest0.filter((q) => !narrow(q)).map((q) => ({ ring: q, access: best!.pc.access }));
    scraps.push(...rest0.filter((q) => narrow(q)));
    pool = [...pool.filter((x) => x !== best!.pc), ...left];
    emit('airlock', best.room, house, { core });
    return true;
  };
  /**
   * Weg von einem Raum zur Fahrfläche: Breitensuche auf einem 0,4-m-Raster im Rahmen der Garage über begehbare Zellen (`walk`), bis eine
   * Zelle Fahrfläche ist (`goal`); als Gang 1,2 m breit (Vereinigung der Zellen). null ohne Weg.
   */
  const accessPath = (q: V[], goal: (p: P) => boolean, walk: (p: P) => boolean): V[] | null => {
    const G = 0.4, W = 1.2;
    const toF = (v: V) => ({ u: v.x * ux.x + v.y * ux.y, v: v.x * vy.x + v.y * vy.y });
    const toW = (u: number, v: number): P => [ux.x * u + vy.x * v, ux.y * u + vy.y * v];
    const fs = outline.map(toF);
    const u0 = Math.min(...fs.map((f) => f.u)), v0 = Math.min(...fs.map((f) => f.v));
    const nu = Math.ceil((Math.max(...fs.map((f) => f.u)) - u0) / G), nv = Math.ceil((Math.max(...fs.map((f) => f.v)) - v0) / G);
    const ctr = (i: number, j: number) => toW(u0 + (i + 0.5) * G, v0 + (j + 0.5) * G);
    const Q = q.map((v) => [v.x, v.y] as P);
    const qf = q.map(toF);
    const qi0 = Math.floor((Math.min(...qf.map((f) => f.u)) - u0) / G) - 1, qi1 = Math.ceil((Math.max(...qf.map((f) => f.u)) - u0) / G);
    const qj0 = Math.floor((Math.min(...qf.map((f) => f.v)) - v0) / G) - 1, qj1 = Math.ceil((Math.max(...qf.map((f) => f.v)) - v0) / G);
    const prev = new Map<number, number>();
    const id = (i: number, j: number) => i * (nv + 2) + j;
    const front0: [number, number][] = [];
    // Start nur mittig vor einer Seite (nicht an den Ecken): der Gang deckt dann die ganze Türbreite
    const frontOfSide = (c: P) => Q.some((a, k) => {
      const b = Q[(k + 1) % Q.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1.2) return false;
      const t = ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / L;
      if (t < 0.6 || t > L - 0.6 || segDist(toV(c), toV(a), toV(b)) > 0.7) return false;
      // vor der Seite ist die ganze Türbreite begehbar (nicht nur ein Spalt neben einem Kern)
      const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const sgn = (c[0] - a[0]) * -u[1] + (c[1] - a[1]) * u[0] >= 0 ? 1 : -1;
      const n: P = [-u[1] * sgn, u[0] * sgn];
      return [-0.45, 0, 0.45].every((dt) => [0.15, 0.5].every((k) => walk([a[0] + u[0] * (t + dt) + n[0] * k, a[1] + u[1] * (t + dt) + n[1] * k])));
    });
    for (let i = qi0; i <= qi1; i++) for (let j = qj0; j <= qj1; j++) {
      const c = ctr(i, j);
      if (pointInRing(c, Q) || !walk(c) || !frontOfSide(c)) continue;
      prev.set(id(i, j), -1);
      front0.push([i, j]);
    }
    let found: [number, number] | null = null;
    const queue = front0;
    for (let h = 0; h < queue.length && !found && h < 40000; h++) {
      const [i, j] = queue[h]!;
      if (goal(ctr(i, j))) { found = [i, j]; break; }
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (a < 0 || b < 0 || a > nu || b > nv || prev.has(id(a, b))) continue;
        const c = ctr(a, b);
        if (!walk(c)) continue;
        prev.set(id(a, b), id(i, j));
        queue.push([a, b]);
      }
    }
    if (!found) return null;
    const rects: Polygon[] = [];
    for (let k = id(found[0], found[1]); k >= 0; k = prev.get(k) ?? -1) {
      const i = Math.floor(k / (nv + 2)), j = k % (nv + 2);
      const cu = u0 + (i + 0.5) * G, cv = v0 + (j + 0.5) * G;
      rects.push([[toW(cu - W / 2, cv - W / 2), toW(cu + W / 2, cv - W / 2), toW(cu + W / 2, cv + W / 2), toW(cu - W / 2, cv + W / 2), toW(cu - W / 2, cv - W / 2)]]);
    }
    try {
      const u = polygonClipping.union(...(rects as [Polygon, ...Polygon[]])) as MultiPolygon;
      const ring = u.sort((a, b) => Math.abs(ringArea(b[0]! as Ring)) - Math.abs(ringArea(a[0]! as Ring)))[0]?.[0];
      return ring ? ring.slice(0, -1).map(toV) : null;
    } catch {
      return null;
    }
  };
  /** Fahrfläche (keine Restfläche, kein Stellplatz, Kern, Rampe), vom Rampenfuß aus erreichbar – Raster 0,4 m im Garagenrahmen */
  const aisleReach = (() => {
    const G = 0.4;
    const toF = (x: number, y: number) => ({ u: x * ux.x + y * ux.y, v: x * vy.x + y * vy.y });
    const toW = (u: number, v: number): P => [ux.x * u + vy.x * v, ux.y * u + vy.y * v];
    const Ol = outline.map((v) => [v.x, v.y] as P);
    const block = [...cores, ...rampNoGo, ...rest.spots, ...rests.map((r) => r.ring)].map((k) => k.map((v) => [v.x, v.y] as P));
    const cellOf = (p: P) => { const f = toF(p[0], p[1]); return [Math.floor(f.u / G), Math.floor(f.v / G)] as const; };
    const okMemo = new Map<string, boolean>();
    const ok1 = (i: number, j: number) => {
      const k = `${i},${j}`;
      let v = okMemo.get(k);
      if (v === undefined) { const c = toW((i + 0.5) * G, (j + 0.5) * G); v = pointInRing(c, Ol) && !block.some((b) => pointInRing(c, b)); okMemo.set(k, v); }
      return v;
    };
    // mindestens 1,2 m frei (3 × 3 Zellen): keine Fugen zwischen Restflächen und Außenwand
    const ok = (i: number, j: number) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!ok1(i + a, j + b)) return false; return true; };
    const seed = ramp && ramp.length === 4 ? rampFoot(ramp, Math.max(props.aisleWidth ?? 6.5, 5.5)) : null;
    if (!seed) return null;
    const [si, sj] = cellOf(seed);
    let start: [number, number] | null = null;
    for (let r = 0; r < 15 && !start; r++) for (let di = -r; di <= r && !start; di++) for (let dj = -r; dj <= r && !start; dj++) if (ok(si + di, sj + dj)) start = [si + di, sj + dj];
    if (!start) return null;
    const seen = new Set([`${start[0]},${start[1]}`]);
    const q: [number, number][] = [start];
    while (q.length && seen.size < 200000) {
      const [i, j] = q.pop()!;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        const k = `${a},${b}`;
        if (seen.has(k) || !ok(a, b)) continue;
        seen.add(k);
        q.push([a, b]);
      }
    }
    // erreichbar: die freien Zellen am Rand der gefluteten Fläche gehören dazu (Saum bis an Restflächen und Räume)
    return (p: P) => {
      const [i, j] = cellOf(p);
      if (seen.has(`${i},${j}`)) return true;
      if (!ok1(i, j)) return false;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (seen.has(`${i + a},${j + b}`)) return true;
      return false;
    };
  })();
  const toCore = (q: V[]) => Math.min(...q.map((v) => near(v).d));
  const Oring = outline.map((v) => [v.x, v.y] as P);
  /** liegt ein Teil der Fläche (Ecke bzw. Kante ab 1 m) an der Außenwand? */
  const onOuter = (q: V[]) => {
    const onO = (p: V) => Oring.some((_, i) => segDist(p, toV(Oring[i]!), toV(Oring[(i + 1) % Oring.length]!)) < 0.05);
    if (q.length === 1) return onO(q[0]!);
    return q.some((a, i) => { const b = q[(i + 1) % q.length]!; return Math.hypot(b.x - a.x, b.y - a.y) >= 1 && onO(mid([a, b])); });
  };
  const rampTop = ramp && ramp.length === 4 ? mid([ramp[0], ramp[1]]) : null;
  const toStreet = (q: V[]) => (onOuter(q) ? (rampTop ? Math.min(...q.map((v) => Math.hypot(v.x - rampTop.x, v.y - rampTop.y))) : toCore(q)) : 1000 + toCore(q));
  const toRamp = (q: V[]) => (rampMid ? Math.min(...q.map((v) => Math.hypot(v.x - rampMid.x, v.y - rampMid.y))) : toCore(q));
  // Bedarf in Modulen (4 m²) für den Fall, dass Stellplätze weichen müssen
  // Schleusen (Nutzer 02.12.2026, für Hochhäuser schon Dok. 81 Phase F): jeder Treppenraum, der in der Tiefgarage steht, erreicht
  // sie nur über eine Schleuse (Restfläche, die an den Kern grenzt); dann die Technikräume des Hochhauses nächst den Kernen; was
  // keinen Platz findet, bekommt Stellplätze (wie Hausanschluss und Technik, 4-m²-Felder)
  const hhNeed: { kind: HighRiseRoomKind; house: string; cells: number; at?: P; core?: number; segs?: [V, V][] }[] = [];
  /** Treppenräume je Gebäude, die in der Garage stehen (Index des Kerns im Gebäude) */
  const inGarage = new Map<string, number[]>();
  // zuerst alle Schleusen (sie müssen an ihrem Kern liegen), dann die Technikräume
  for (const h of houses) {
    h.cores.forEach((c, ci) => {
      // Umriss des Kerns in der Garage (Garagenkern an derselben Stelle); Abstand einer Fläche = kürzester Abstand ihrer Ecken zum Kernumriss
      const nearest = cores.map((k) => ({ k, d: Math.hypot(mid(k).x - c[0], mid(k).y - c[1]) })).sort((x, y) => x.d - y.d)[0];
      // nicht in der Garage (kein Garagenkern an dieser Stelle): keine Schleuse nötig – außer beim Hochhaus (Dok. 81, wie bisher)
      if (!(nearest && nearest.d < 1.5) && !h.hr) return;
      const ring = nearest?.k;
      inGarage.set(h.id, [...(inGarage.get(h.id) ?? []), ci]);
      const toRing = (q: V[]) => (ring ? Math.min(...q.map((v) => Math.min(...ring.map((_, i) => segDist(v, ring[i]!, ring[(i + 1) % ring.length]!))))) : Math.min(...q.map((v) => Math.hypot(v.x - c[0], v.y - c[1]))));
      // Podest des Treppenraums (Nutzer 02.12.2026: „Nebenräume und Schleusen nur vom Podest aus erschlossen“): liegen dessen freie
      // Kanten aus dem Grundriss vor, muss die Schleuse mit Türbreite an einer davon anliegen
      // Podestkanten dieses Treppenraums: innerhalb seines Umrisses bzw. höchstens 1 m davor (ohne Umriss: 4 m um die Kernmitte)
      const ringP = ring?.map((v) => [v.x, v.y] as P);
      // Kern eines Abschnitts ohne Grundriss (Nutzer 04.12.2026): wie ein Haus ohne Grundriss – die Schleuse liegt am Kernumriss
      const segs0 = h.landing.filter(([a, b]) => { const m = mid([a, b]); return ringP ? pointInRing([m.x, m.y], ringP) || toRing([a, b]) < 1 : Math.hypot(m.x - c[0], m.y - c[1]) < 4; });
      const fromPlan = !h.planN || ci < h.planN || segs0.length > 0;
      const segs = fromPlan ? segs0 : [];
      // Grundriss bekannt, aber dieser Treppenraum ohne freie Podestkante: keine Schleuse (sie wäre nicht erschlossen), gemeldet
      if (fromPlan && h.landing.length && !segs.length) return;
      const toThis = segs.length ? (q: V[]) => roomLandingFit(q, segs) : toRing;
      const at: P = segs.length ? (() => { const sg = [...segs].sort((x, y) => Math.hypot(y[1].x - y[0].x, y[1].y - y[0].y) - Math.hypot(x[1].x - x[0].x, x[1].y - x[0].y))[0]!; const m = mid(sg); return [m.x, m.y] as P; })() : c;
      // ein Stellplatzfeld (Stellplatzbreite × 2,0 m) genügt als Schleuse
      if (!placeAirlock(toThis, h.id, ring || segs.length ? AIRLOCK_REACH : 3, ci)) hhNeed.push({ kind: 'airlock', house: h.id, cells: 1, at, core: ci, ...(segs.length ? { segs } : {}) });
    });
  }
  // Kellerabteile in den Restflächen nächst den Kernen: Reihen 2,0 × 2,0 m längs der Fläche, ab 5 m Tiefe zwei Reihen mit
  // 1 m Gang dazwischen, ab 3 m eine Reihe mit Gang davor, darunter eine Reihe in voller Tiefe (Zugang von der Fahrgasse)
  const quota = new Map(houses.map((h) => [h.id, h.cellars]));
  let cellarsLeft = houses.reduce((s0, h) => s0 + h.cellars, 0);
  const cellarHouse = (q: V[]) => {
    const n = near(mid(q));
    const h = (quota.get(n.house) ?? 0) > 0 ? n.house : [...quota].sort((x, y) => y[1] - x[1])[0]![0];
    quota.set(h, (quota.get(h) ?? 0) - 1);
    cellarsLeft--;
    return h;
  };
  // erreichbare Fahrfläche (vom Rampenfuß) oder ein freigehaltener Gang
  const reachable = (p: P) => (aisleReach ? aisleReach(p) : true) || scraps.some((x) => pointInRing(p, x.map((v) => [v.x, v.y] as P)));
  // Kellerabteile je Treppenraum (CORE_SPOTS_MIN; Nutzer 03.12.2026, Praxis echter Tiefgaragen): je Treppenraum in der Garage ein Block
  // an einem Kellerflur, der vom Podest oder von der Schleuse ausgeht (Reihenfolge Treppenraum → Schleuse → Garage, Nebenräume nur
  // vom Treppenraum oder der Schleuse aus, keine Tür zur Garage): 1,2 m Mittelgang senkrecht zur Kante, Abteile 2 × 2 m beidseits
  // (sonst einseitig). Auf Restfläche oder weichenden Stellplätzen (höchstens das Kontingent je Treppenraum), nie auf Fahrgassen
  {
    const fullA = fullAisleOf(props);
    const frontOf = (sp: V[]): V[] => { const n = aisleDir(sp), a = fullA(sp); return [sp[0]!, sp[1]!, { x: sp[1]!.x + n.x * a, y: sp[1]!.y + n.y * a }, { x: sp[0]!.x + n.x * a, y: sp[0]!.y + n.y * a }]; };
    const ov = (a: V[], qs: readonly V[][]) => qs.reduce((s0, q) => s0 + (bbHit(a, q) ? clip('intersection', a, q).reduce((s1, x) => s1 + areaOf(x), 0) : 0), 0);
    const axes = [ux, vy, { x: -ux.x, y: -ux.y }, { x: -vy.x, y: -vy.y }];
    type Entry = { a: V; b: V; out: V; to: 'core' | 'airlock'; al?: V[] };
    const slots: { h: (typeof houses)[number]; ci: number; T: number; entries: Entry[] }[] = [];
    for (const h of houses) {
      const cis = inGarage.get(h.id) ?? [];
      if (!cis.length || !h.landing.length || (quota.get(h.id) ?? 0) <= 0) continue;
      const T = Math.ceil((quota.get(h.id) ?? 0) / cis.length);
      for (const ci of cis) {
        const c = h.cores[ci]!;
        const ring = cores.map((k) => ({ k, d: Math.hypot(mid(k).x - c[0], mid(k).y - c[1]) })).sort((x, y) => x.d - y.d)[0];
        if (!ring || ring.d >= 1.5) continue;
        const K = ring.k, KP = K.map((v) => [v.x, v.y] as P);
        const toK = (v: V) => Math.min(...K.map((w, i) => segDistV(v, w, K[(i + 1) % K.length]!)));
        const kc = mid(K);
        const al = rooms.find((r) => r.kind === 'airlock' && r.building === h.id && r.core === ci)?.ring.map(toV);
        const entries: Entry[] = [];
        // freie Podestkanten dieses Treppenraums (nicht die der Schleuse); nach außen = weg von der Kernmitte
        for (const [a, b] of h.landing) {
          const m = mid([a, b]);
          if (!(pointInRing([m.x, m.y], KP) || toK(a) < 1 || toK(b) < 1)) continue;
          if (Math.hypot(b.x - a.x, b.y - a.y) < DOOR_W + 0.2) continue;
          if (al && al.some((v, k) => segDistV(m, v, al[(k + 1) % al.length]!) < 0.6)) continue;
          const L = Math.hypot(b.x - a.x, b.y - a.y);
          let n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
          if (n.x * (m.x - kc.x) + n.y * (m.y - kc.y) < 0) n = { x: -n.x, y: -n.y };
          entries.push({ a, b, out: n, to: 'core' });
        }
        // Kanten der Schleuse, die nicht am Kern liegen: der Kellerflur geht von der Schleuse aus
        if (al) {
          const ac = mid(al);
          al.forEach((a, k) => {
            const b = al[(k + 1) % al.length]!;
            const L = Math.hypot(b.x - a.x, b.y - a.y);
            const m = mid([a, b]);
            if (L < DOOR_W + 0.2 || toK(m) < 0.3) return;
            let n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
            if (n.x * (m.x - ac.x) + n.y * (m.y - ac.y) < 0) n = { x: -n.x, y: -n.y };
            entries.push({ a, b, out: n, to: 'airlock', al });
          });
        }
        if (entries.length) slots.push({ h, ci, T, entries });
      }
    }
    const budget = Math.max(CORE_SPOTS_MIN, Math.floor((rest.spots.length * CELLAR_SPOT_SHARE) / Math.max(1, slots.length)));
    // zweiter Durchgang (Nutzer 04.12.2026: Keller fehlten, obwohl an anderen Kernen Platz war): was ein Treppenraum nicht
    // unterbringt, übernehmen die anderen Treppenräume desselben Hauses – zuerst die ohne Block, nur auf Restfläche
    const withBlock = new Set<(typeof slots)[number]>();
    for (const pass of [0, 1]) for (const sl of pass ? [...slots].sort((a, b) => +withBlock.has(a) - +withBlock.has(b)) : slots) {
      const want = pass ? quota.get(sl.h.id) ?? 0 : Math.min(sl.T, quota.get(sl.h.id) ?? 0);
      if (want <= 0) continue;
      const solid = [...cores, ...rooms.map((r) => r.ring.map(toV)), ...rampNoGo, ...(ramp && ramp.length === 4 ? [ramp] : []), ...accessKeep, ...(rest.drives ?? []), ...rest.spots.filter((_, i) => !removed.has(i)).map(frontOf)];
      let best: { q: V[]; cells: V[][]; score: number; hit: number[]; e: Entry } | null = null;
      for (const e of sl.entries) {
        const m = mid([e.a, e.b]);
        const ax = axes.map((u) => ({ u, d: u.x * e.out.x + u.y * e.out.y })).sort((x, y) => y.d - x.d)[0]!;
        if (ax.d < 0.95) continue;
        const n = ax.u, tt = { x: -n.y, y: n.x };
        // der Gang (1,2 m) liegt ganz an der Kante, sonst frei längs der Kante
        const Le = Math.abs((e.b.x - e.a.x) * tt.x + (e.b.y - e.a.y) * tt.y);
        const slack = Math.max(0, (Le - AISLE_W) / 2 - 0.05);
        for (const off of [...new Set([0, ...[...Array(Math.floor(slack / 0.25)).keys()].flatMap((k) => [(k + 1) * 0.25, -(k + 1) * 0.25]), slack, -slack])]) {
        const at = (s0: number, w0: number): V => ({ x: m.x + n.x * s0 + tt.x * (w0 + off), y: m.y + n.y * s0 + tt.y * (w0 + off) });
        // Lagen: zwei Reihen mittig zur Kante; eine Reihe links bzw. rechts des Gangs
        for (const [w0, rows] of [[-(CELLAR_W + AISLE_W / 2), [-(CELLAR_W + AISLE_W / 2), AISLE_W / 2]], [-AISLE_W / 2, [AISLE_W / 2]], [-(CELLAR_W + AISLE_W / 2), [-(CELLAR_W + AISLE_W / 2)]]] as const) {
          const W = rows.length * CELLAR_W + AISLE_W;
          for (let k = Math.ceil(want / rows.length); k >= 1; k--) {
            const len = k * CELLAR_W;
            // die Podestkante liegt im Kernumriss (Wand): der Block beginnt hinter der Wand, höchstens 0,6 m weiter
            let s0 = 0;
            while (s0 < 0.6 && ov([at(s0, w0), at(s0 + len, w0), at(s0 + len, w0 + W), at(s0, w0 + W)], cores) > 0.05) s0 += 0.05;
            const q = [at(s0, w0), at(s0 + len, w0), at(s0 + len, w0 + W), at(s0, w0 + W)];
            if (areaOf(q) - ov(q, [outline]) > 0.05 || ov(q, solid) > 0.05) continue;
            const hit = rest.spots.map((sp, i) => ({ sp, i })).filter(({ sp, i }) => !removed.has(i) && bbHit(q, sp) && clip('intersection', q, sp).some((x) => areaOf(x) > 0.3)).map((x) => x.i);
            // im zweiten Durchgang nur Restfläche: die Stellplätze hat der erste Durchgang je Treppenraum schon vergeben
            if (hit.length > (pass ? 0 : budget)) continue;
            const n0 = Math.min(rows.length * k, want);
            if (n0 < Math.min(CORE_BLOCK_MIN, want)) break;
            // vom Flur der Schleuse: die Schleuse behält eine freie Seite zur Garage (1,2 m davor weder Kern, Raum noch Block)
            if (e.al) {
              const ac = mid(e.al);
              const freeSide = e.al.some((a, j) => {
                const b = e.al![(j + 1) % e.al!.length]!;
                if (Math.hypot(b.x - a.x, b.y - a.y) < 1 || (Math.abs(a.x - e.a.x) + Math.abs(a.y - e.a.y) < 1e-6 && Math.abs(b.x - e.b.x) + Math.abs(b.y - e.b.y) < 1e-6)) return false;
                const mm = mid([a, b]);
                const L = Math.hypot(b.x - a.x, b.y - a.y);
                let nn = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
                if (nn.x * (mm.x - ac.x) + nn.y * (mm.y - ac.y) < 0) nn = { x: -nn.x, y: -nn.y };
                const strip = [a, b, { x: b.x + nn.x * 1.2, y: b.y + nn.y * 1.2 }, { x: a.x + nn.x * 1.2, y: a.y + nn.y * 1.2 }];
                return areaOf(strip) - ov(strip, [outline]) < 0.05 && ov(strip, [...cores, ...rooms.map((r) => r.ring.map(toV)), q]) < 0.05;
              });
              if (!freeSide) continue;
            }
            const cells: V[][] = [];
            for (let c = 0; c < k; c++) for (const r0 of rows) cells.push([at(s0 + c * CELLAR_W, r0), at(s0 + (c + 1) * CELLAR_W, r0), at(s0 + (c + 1) * CELLAR_W, r0 + CELLAR_W), at(s0 + c * CELLAR_W, r0 + CELLAR_W)]);
            // Abteile zählen, weichende Stellplätze kosten (sie werden an anderer Stelle ergänzt); vom Podest vor der Schleuse
            const score = n0 - 1.5 * hit.length + (e.to === 'core' ? 0.5 : 0);
            if (!best || score > best.score) best = { q, cells: cells.slice(0, n0), score, hit, e };
            break;
          }
        }
        }
      }
      if (!best) continue;
      for (const i of best.hit) removed.add(i);
      const blk = best.q;
      const cutB = (list: Piece[]) => list.flatMap((pc) => clip('difference', pc.ring, blk).filter((x) => areaOf(x) >= 0.05).map((ring) => ({ ring, access: pc.access })));
      pool = cutB(pool);
      closed.splice(0, closed.length, ...cutB(closed));
      withBlock.add(sl);
      emit('cellarRoom', blk, sl.h.id, { core: sl.ci });
      for (const c of best.cells) emit('cellar', c, sl.h.id, { no: ++no });
      quota.set(sl.h.id, (quota.get(sl.h.id) ?? 0) - best.cells.length);
      cellarsLeft -= best.cells.length;
    }
  }
  // Hausanschluss, Technik, Müll nach den Schleusen (deren Gang zur Fahrgasse ist dann schon frei, Nutzer 02.12.2026) und nach den
  // Kellerblöcken der Treppenräume (Nutzer 03.12.2026: jeder Treppenraum bekommt zuerst seine Kellerräume)
  // Hausanschlussraum an der Außenwand (DIN 18012: Leitungen kommen von der Straße), nächst der Einfahrt – sie liegt zur Straße;
  // ohne Fläche an der Außenwand nächst dem Kern
  let utility = place('utility', UTILITY_M2, toStreet) ? 0 : Math.ceil(UTILITY_M2 / CELLAR_M2);
  let technical = place('technical', technicalM2(units), toCore) ? 0 : Math.ceil(technicalM2(units) / CELLAR_M2);
  // Müllraum im UG nur nahe dem Rampenfuß (die Behälter müssen hinauf); sonst plant ihn das Erdgeschoss (groundFloorOf)
  if (rampMid) place('waste', wasteM2(units), toRamp, undefined, WASTE_REACH);
  for (const h of houses) {
    if (!h.hr) continue;
    const toHouse = (q: V[]) => Math.min(...h.cores.flatMap((c) => q.map((v) => Math.hypot(v.x - c[0], v.y - c[1]))));
    for (const k of hhKinds(h.hr.route)) if (!place(k, HIGH_RISE_ROOM_M2[k], toHouse, h.id)) hhNeed.push({ kind: k, house: h.id, cells: Math.ceil(HIGH_RISE_ROOM_M2[k] / CELLAR_M2) });
  }

  // Kellerabteile an der Fahrgasse (Restflächen, Stellplätze) nur noch für Häuser ohne Grundriss (keine Podestkanten bekannt)
  const viaGarageCellars = houses.some((h) => !h.landing.length && (quota.get(h.id) ?? 0) > 0);
  for (const pc of [...pool].sort((a, b) => toCore(a.ring) - toCore(b.ring))) {
    if (cellarsLeft <= 0 || !viaGarageCellars) break;
    if (!pool.includes(pc)) continue;
    const f = frameOf(pc.ring);
    if (f.D < CELLAR_W - 0.01 || f.L < CELLAR_W) continue;
    // Erschließung (Nutzer 02.12.2026: alle Abteile erreichbar): der Abteilblock liegt an der Längsseite, die an die Fahrgasse grenzt
    const hits = (t: number) => { const out: number[] = []; for (let s0 = 0.25; s0 < f.L; s0 += 0.5) if (reachable(toP(f.at(s0, t)))) out.push(s0); return out; };
    const h0 = hits(-0.3), h1 = hits(f.D + 0.3);
    // ohne Längsseite an der Fahrgasse: Zugang über eine Stirnseite – zwei Reihen mit Mittelgang, der Gang öffnet dorthin
    const two0 = f.D >= 2 * CELLAR_W + AISLE_W - 0.01;
    const midT = CELLAR_W + AISLE_W / 2;
    const endOpen = (s0: number) => [midT - 0.3, midT, midT + 0.3].every((t) => reachable(toP(f.at(s0, t))));
    const endOpenF = (s0: number) => [midT - 0.3, midT, midT + 0.3].every((t) => reachable(toP(f.at(s0, f.D - t))));
    const viaEnd = !h0.length && !h1.length && two0 ? ([[-0.3, false], [f.L + 0.3, false], [-0.3, true], [f.L + 0.3, true]] as const).find(([s0, fl]) => (fl ? endOpenF(s0) : endOpen(s0))) : undefined;
    if (!h0.length && !h1.length && !viaEnd) continue;
    const flip = viaEnd ? viaEnd[1] : h1.length > h0.length;
    const open = viaEnd ? [] : flip ? h1 : h0;
    const T = (t: number) => (flip ? f.D - t : t);
    const two = two0;
    const aisle = f.D >= CELLAR_W + AISLE_W - 0.01;
    const depth = aisle ? CELLAR_W : f.D;
    const len = Math.max(CELLAR_W, Math.ceil((CELLAR_M2 / depth) * 10) / 10);
    // höchstens zwei Abteilreihen mit Gang (5 m); was tiefer ist, bleibt für andere Räume
    const band = two ? 2 * CELLAR_W + AISLE_W : aisle ? CELLAR_W + AISLE_W : f.D;
    // Reihen (Abstand von der Fahrgassenseite): zwei Reihen – vorn mit einem freien Feld als Zugang zum Gang; eine Reihe mit Gang –
    // der Gang liegt an der Fahrgasse; eine Reihe ohne Gang – jedes Abteil öffnet zur Fahrgasse
    const rowsT = two ? [0, band - CELLAR_W] : aisle ? [AISLE_W] : [0];
    const startNear = viaEnd ? viaEnd[0] < 0 : toCore([f.at(0, f.D / 2)]) <= toCore([f.at(f.L, f.D / 2)]);
    const sOf = (k: number) => (startNear ? k * len : f.L - (k + 1) * len);
    const frontOpen = (k: number) => open.filter((x) => x >= sOf(k) && x <= sOf(k) + len).length >= 2;
    let gap = -1;
    // das Zugangsfeld liegt in der Fläche (bei L-förmigen Flächen sonst im ausgeschnittenen Teil – Kellerraum ohne Tür)
    const fieldIn = (k: number) => {
      const a = T(0), b = T(depth);
      return polygonInsideRing([f.at(sOf(k), Math.min(a, b)), f.at(sOf(k) + len, Math.min(a, b)), f.at(sOf(k) + len, Math.max(a, b)), f.at(sOf(k), Math.max(a, b))], pc.ring);
    };
    if (two && !viaEnd) for (let k = 0; (k + 1) * len <= f.L + 1e-6 && gap < 0; k++) if (frontOpen(k) && fieldIn(k)) gap = k;
    if (two && !viaEnd && gap < 0) continue;
    const cells: { q: V[]; s: number }[] = [];
    for (let k = 0; (k + 1) * len <= f.L + 1e-6; k++)
      for (const t0 of rowsT) {
        if (two && t0 === 0 && k === gap) continue;
        if (!aisle && !frontOpen(k)) continue;
        const a = T(t0), b = T(t0 + depth);
        const q = [f.at(sOf(k), Math.min(a, b)), f.at(sOf(k) + len, Math.min(a, b)), f.at(sOf(k) + len, Math.max(a, b)), f.at(sOf(k), Math.max(a, b))];
        if (polygonInsideRing(q, pc.ring)) cells.push({ q, s: k });
      }
    const take = cells.slice(0, cellarsLeft);
    if (!take.length) continue;
    // der Kellerraum ist das Rechteck der belegten Felder samt Gang und Zugang (Nutzer 02.12.2026: keine merkwürdigen Restflächen);
    // was daneben bleibt, geht zurück in die Restflächen bzw. wird Zwickel (Installationsfläche, ohne Wand)
    const used = (Math.max(gap, ...take.map((c) => c.s)) + 1) * len;
    // bliebe daneben nur ein Streifen unter 1,5 m, reicht der Kellerraum bis an den Rand der Fläche
    const full = f.L - used < 1.5;
    const s0 = startNear || full ? -1 : f.L - used, s1 = !startNear || full ? f.L + 1 : used;
    const tb = f.D - band < 1.5 ? f.D + 1 : band;
    const ta = T(-1), tc = T(tb);
    const cutOf = (x0: number, x1: number) => [f.at(x0, Math.min(ta, tc)), f.at(x1, Math.min(ta, tc)), f.at(x1, Math.max(ta, tc)), f.at(x0, Math.max(ta, tc))];
    let cut = cutOf(s0, s1);
    let part = clip('intersection', pc.ring, cut);
    // Kerbe an einer Stirnseite (Ecke eines Schrägplatzes): die Stirnseite bis 0,6 m zurücknehmen, solange alle Abteile bleiben –
    // der Kellerraum bleibt ein Rechteck (Nutzer 03.12.2026: Räume nie abtreppen)
    const corners = (q: V[][]) => (q.length ? simplifyRing([...q].sort((a, b) => areaOf(b) - areaOf(a))[0]!.map((v) => [v.x, v.y] as P)).length : 0);
    const lo = Math.min(...take.map((c) => sOf(c.s))), hi = Math.max(...take.map((c) => sOf(c.s) + len));
    for (let d = 0.05; corners(part) > 4 && d <= 0.6 + 1e-9; d += 0.05)
      for (const [x0, x1] of [[Math.max(s0, -0.01) + d, s1], [s0, Math.min(s1, f.L + 0.01) - d], [Math.max(s0, -0.01) + d, Math.min(s1, f.L + 0.01) - d]] as const) {
        // Abteile rücken mit, wenn die Stirnseite sie sonst anschnitte
        const sh = x0 > lo + 1e-6 ? x0 - lo : x1 < hi - 1e-6 ? x1 - hi : 0;
        // die andere Stirnseite rückt mit (höchstens bis an den Rand der Fläche)
        const xa = sh < 0 ? Math.min(x0, Math.max(lo + sh, -0.01)) : x0, xb = sh > 0 ? Math.max(x1, Math.min(hi + sh, f.L + 0.01)) : x1;
        if (xa > lo + sh + 1e-6 || xb < hi + sh - 1e-6) continue;
        const o0 = f.at(0, 0), o1 = f.at(sh, 0), dv = { x: o1.x - o0.x, y: o1.y - o0.y };
        const moved = take.map((c) => ({ ...c, q: c.q.map((v) => ({ x: v.x + dv.x, y: v.y + dv.y })) }));
        if (sh && !moved.every((c) => polygonInsideRing(c.q, pc.ring))) continue;
        const p2 = clip('intersection', pc.ring, cutOf(xa, xb));
        if (corners(p2) === 4) { cut = cutOf(xa, xb); part = p2; take.splice(0, take.length, ...moved); break; }
      }
    // Kerbe an einer Längsseite (Ecke eines Schrägplatzes): die Längsseite bis 0,6 m zurücknehmen, solange alle Abteile drin bleiben
    const tLo = Math.min(ta, tc), tHi = Math.max(ta, tc);
    const cutT = (u0: number, u1: number) => [f.at(s0, u0), f.at(s1, u0), f.at(s1, u1), f.at(s0, u1)];
    for (let d = 0.05; corners(part) > 4 && d <= 0.6 + 1e-9; d += 0.05)
      for (const [u0, u1] of [[Math.max(tLo, -0.01) + d, tHi], [tLo, Math.min(tHi, f.D + 0.01) - d]] as const) {
        const r = cutT(u0, u1);
        if (!take.every((c) => polygonInsideRing(c.q, r))) continue;
        const p2 = clip('intersection', pc.ring, r);
        if (corners(p2) === 4) { cut = r; part = p2; break; }
      }
    const enclosure = (part.length ? part : [pc.ring]).sort((a, b) => areaOf(b) - areaOf(a))[0]!;
    const left = clip('difference', pc.ring, enclosure);
    pool = [...pool.filter((x) => x !== pc), ...left.filter((q) => !narrow(q)).map((q) => ({ ring: q, access: true }))];
    scraps.push(...left.filter((q) => narrow(q)));
    emit('cellarRoom', enclosure, near(mid(enclosure)).house);
    for (const c of take) emit('cellar', c.q, cellarHouse(c.q), { no: ++no });
  }

  // Rest des Bedarfs: die Stellplätze nächst den Kernen weichen (je Stellplatz zwei Abteile hintereinander, schräge einer)
  // Schleusen gehören an ihren Kern (oben); eine Schleuse irgendwo auf einem Stellplatz erschlösse nichts – sie bleibt offen und wird gemeldet
  const hhCells = () => hhNeed.reduce((s0, x) => s0 + (x.kind === 'airlock' ? 0 : x.cells), 0);
  const need = () => utility + technical + hhCells() + cellarsLeft;
  /** Schleuse als Rechteck im Rahmen der Garage an den Kern gelegt, nur auf Restfläche und Stellplätzen (nie auf der Fahrgasse); die
   * Lage, die am wenigsten Stellplätze kostet */
  const airlockAtCore = (at: P, segs?: [V, V][]): { q: V[]; spots: number[] } | null => {
    const k = cores.map((c) => ({ c, d: Math.hypot(mid(c).x - at[0], mid(c).y - at[1]) })).sort((x, y) => x.d - y.d)[0]?.c;
    if (!k) return null;
    const kf = k.map((v) => ({ u: v.x * ux.x + v.y * ux.y, v: v.x * vy.x + v.y * vy.y }));
    const U0 = Math.min(...kf.map((f) => f.u)), U1 = Math.max(...kf.map((f) => f.u)), V0 = Math.min(...kf.map((f) => f.v)), V1 = Math.max(...kf.map((f) => f.v));
    const W = (u: number, v: number): V => ({ x: ux.x * u + vy.x * v, y: ux.y * u + vy.y * v });
    const rectW = (u0: number, v0: number, du: number, dv: number) => [W(u0, v0), W(u0 + du, v0), W(u0 + du, v0 + dv), W(u0, v0 + dv)];
    const cover = [...rests.map((r) => r.ring)];
    const blocked = [...cores, ...rampNoGo, ...rooms.map((r) => r.ring.map(toV))];
    const inter = (a: V[], b: V[]) => clip('intersection', a, b).reduce((s0, q) => s0 + areaOf(q), 0);
    const w = AIRLOCK_W, d = AIRLOCK_M2 / AIRLOCK_W;
    let best: { q: V[]; spots: number[] } | null = null;
    const cands: V[][] = [];
    for (const [du, dv] of [[w, d], [d, w]] as const) {
      for (let u = U0 - du; u <= U1 + 1e-6; u += 0.25) { cands.push(rectW(u, V1, du, dv)); cands.push(rectW(u, V0 - dv, du, dv)); }
      for (let v = V0 - dv; v <= V1 + 1e-6; v += 0.25) { cands.push(rectW(U1, v, du, dv)); cands.push(rectW(U0 - du, v, du, dv)); }
    }
    for (const q of cands) {
      if (!polygonInsideRing(q, outline) || blocked.some((b) => inter(q, b) > 0.05)) continue;
      const hit = rest.spots.map((sp, i) => ({ i, a: removed.has(i) ? 0 : inter(q, sp) })).filter((x) => x.a > 0.05);
      const covered = cover.reduce((s0, r) => s0 + inter(q, r), 0) + hit.reduce((s0, x) => s0 + x.a, 0) + [...removed].reduce((s0, i) => s0 + inter(q, rest.spots[i]!), 0);
      // höchstens ein Zwickel der Fahrgasse (Schrägaufstellung) wird mitbelegt
      if (covered < AIRLOCK_M2 * 0.85) continue;
      // am Podest (Tür in voller Breite an einer freien Podestkante)
      if (segs?.length && roomLandingFit(q, segs) > AIRLOCK_REACH) continue;
      if (!best || hit.length < best.spots.length) best = { q, spots: hit.map((x) => x.i) };
    }
    return best;
  };
  // Schleusen ohne Restfläche am Kern: der Stellplatz nächst ihrem Kern weicht (das hintere Feld des Stellplatzes)
  for (const a of hhNeed.filter((x) => x.kind === 'airlock' && x.at)) {
    let best = -1, bd = Infinity;
    rest.spots.forEach((sp, i) => {
      if (removed.has(i)) return;
      const d = Math.min(...sp.map((v) => Math.hypot(v.x - a.at![0], v.y - a.at![1])));
      if (d < bd) { bd = d; best = i; }
    });
    const sp = rest.spots[best];
    // nur ein Stellplatz unmittelbar am Kern (sonst bleibt die Schleuse offen und wird gemeldet)
    if (!sp || bd > AIRLOCK_SPOT_REACH) continue;
    // Schrägaufstellung (Nutzer 02.12.2026): keine gedrehte Schleuse im Stellplatz, sondern ein Rechteck im Rahmen der Garage am Kern;
    // die Stellplätze, die es berührt, entfallen (die Reihe wird am Kern gekürzt)
    if (!rectSpot(sp)) {
      const al = airlockAtCore(a.at!, a.segs);
      if (al) {
        for (const i of al.spots) removed.add(i);
        a.cells = 0;
        emit('airlock', al.q, a.house, { core: a.core });
        continue;
      }
    }
    let q = backCell(sp, CELLAR_W);
    // Podest bekannt: die Schleuse liegt an ihm – sonst das Rechteck am Kern, das an der Podestkante anliegt
    if (q && a.segs?.length && roomLandingFit(q, a.segs) > AIRLOCK_REACH) {
      const al = airlockAtCore(a.at!, a.segs);
      if (al) {
        for (const i of al.spots) removed.add(i);
        a.cells = 0;
        emit('airlock', al.q, a.house, { core: a.core });
        continue;
      }
      q = null;
    }
    if (!q) continue;
    removed.add(best);
    a.cells = 0;
    emit('airlock', q, a.house, { core: a.core });
  }
  const cellarSpots: V[][] = [];
  const touch = (a: V[], b: V[]) => a.filter((v) => b.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 0.1)).length >= 2;
  /** Nachbar in derselben Reihe: gemeinsame Seite längs der Fahrzeugachse (nicht Rücken an Rücken) */
  const sideTouch = (a: V[], b: V[]) => {
    const sh = a.filter((v) => b.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 0.1));
    if (sh.length < 2) return false;
    const e = { x: sh[1]!.x - sh[0]!.x, y: sh[1]!.y - sh[0]!.y }, ax = { x: a[3]!.x - a[0]!.x, y: a[3]!.y - a[0]!.y };
    return Math.abs(e.x * ax.y - e.y * ax.x) / ((Math.hypot(e.x, e.y) * Math.hypot(ax.x, ax.y)) || 1) < 0.1;
  };
  if (need() > 0) {
    const cand = rest.spots.map((sp, i) => ({ i, sp, n: near({ x: (sp[0].x + sp[2].x) / 2, y: (sp[0].y + sp[2].y) / 2 }) })).filter((o) => !removed.has(o.i));
    // Nachbar = gemeinsame Seite (zwei Ecken auf 10 cm gleich)
    // Stellplätze nächst den Kernen, aber zusammenhängend: ein Platz neben einem schon geräumten zählt 6 m näher – so entstehen
    // Blöcke statt einzelner Mini-Räume zwischen Stellplätzen (Nutzer 02.12.2026)
    const order: typeof cand = [];
    while (cand.length && order.length < rest.spots.length) {
      let bi = 0, bv = Infinity;
      cand.forEach((o, k) => {
        const v = o.n.d - (order.some((x) => touch(x.sp, o.sp)) || [...removed].some((i) => touch(rest.spots[i]!, o.sp)) ? 6 : 0);
        if (v < bv) { bv = v; bi = k; }
      });
      const o = cand.splice(bi, 1)[0]!;
      // auf Schrägstellplätzen keine Abteile oder Technik – gedrehte Mini-Räume zwischen den Stellplätzen (Nutzer 02.12.2026);
      // nur Schleusen, die an ihrem Kern liegen müssen (oben)
      // auch nicht auf Längsparkern (6 × 2 m): 2 m Tiefe reichen für kein Abteil, es blieben schmale Reste
      const lp = Math.hypot(o.sp[1].x - o.sp[0].x, o.sp[1].y - o.sp[0].y) > 1.8 * Math.hypot(o.sp[3].x - o.sp[0].x, o.sp[3].y - o.sp[0].y);
      if (lp || !backCell(o.sp, CELLAR_W) || !rectSpot(o.sp)) continue;
      order.push(o);
      if (order.length >= need() + 2) break;
    }
    // zusammenhängende Abteilstellplätze einer Reihe (gemeinsame Seite längs der Fahrzeugachse)
    const groupsOf = (ss: V[][]): V[][][] => {
      const gs: V[][][] = [];
      for (const sp of ss) {
        const hit = gs.filter((g) => g.some((x) => sideTouch(x, sp)));
        const merged = [sp, ...hit.flat()];
        for (const h of hit) gs.splice(gs.indexOf(h), 1);
        gs.push(merged);
      }
      return gs;
    };
    // je Gruppe aus k Stellplätzen: hinten k Abteile, vorn k − 1 (ein Stellplatz bleibt vorn offen als Zugang zum Gang)
    const capOf = (ss: V[][]) => groupsOf(ss).reduce((s0, g) => s0 + g.reduce((s1, sp) => s1 + spotCells(sp, g.length > 1).length, 0) - (g.length > 1 && g.some((sp) => spotCells(sp, true).length > 1) ? 1 : 0), 0);
    // Stellplätze für Kellerabteile höchstens CELLAR_SPOT_SHARE der Ebene (Nutzer 02.12.2026: ohne viele Stellplätze einzubüßen);
    // was dann fehlt, wird gemeldet (Abstellraum in der Wohnung)
    const maxCellarSpots = Math.floor(rest.spots.length * CELLAR_SPOT_SHARE);
    let cellarCap = 0;
    for (const o of order) {
      if (need() - Math.min(cellarsLeft, cellarCap) <= 0) break;
      const hn0 = hhNeed.find((x) => x.cells > 0 && x.kind !== 'airlock');
      if (!utility && !technical && !hn0) {
        if (!viaGarageCellars || cellarSpots.length >= maxCellarSpots) break;
        removed.add(o.i);
        cellarSpots.push(o.sp);
        cellarCap = capOf(cellarSpots);
        continue;
      }
      // ein Rechteck hinten im Stellplatz, längs der Fahrzeugachse (bei Schrägaufstellung kein Parallelogramm, Nutzer 02.12.2026);
      // davor bleibt der Platz frei – über ihn ist die Tür erreichbar
      const q = backCell(o.sp, CELLAR_W);
      if (!q) continue;
      removed.add(o.i);
      if (utility > 0) { utility--; emit('utility', q, o.n.house); }
      else if (technical > 0) { technical--; emit('technical', q, o.n.house); }
      else if (hn0) { hn0.cells--; emit(hn0.kind, q, hn0.house); }
    }
    // Abteile auf Stellplätzen (Nutzer 02.12.2026: Lager nicht offen in der Garage): je zusammenhängende Gruppe ein Kellerraum über
    // den ganzen Stellplätzen – Abteile hinten und vorn, dazwischen der Gang, Zugang über den Stellplatz nächst dem Kern
    for (const g of groupsOf(cellarSpots)) {
      const c = (sp: V[]) => ({ x: (sp[0].x + sp[2].x) / 2, y: (sp[0].y + sp[2].y) / 2 });
      const entry = [...g].sort((x, y) => near(c(x)).d - near(c(y)).d)[0]!;
      const two = g.length > 1;
      const cells = [...g]
        .sort((x, y) => Math.hypot(c(x).x - c(entry).x, c(x).y - c(entry).y) - Math.hypot(c(y).x - c(entry).x, c(y).y - c(entry).y))
        .flatMap((sp) => spotCells(sp, two && sp !== entry));
      for (const q of cells) {
        if (cellarsLeft <= 0) break;
        emit('cellar', q, cellarHouse(q), { no: ++no });
      }
      try {
        const u = polygonClipping.union(...(g.map((x) => [[...x, x[0]!].map((v) => [v.x, v.y] as P)]) as [Polygon, ...Polygon[]])) as MultiPolygon;
        for (const pg of u) {
          const ring = pg[0]!.slice(0, -1).map(toV);
          emit('cellarRoom', ring, near(mid(ring)).house);
        }
      } catch {
        /* Abteile bleiben einzeln */
      }
    }
  }
  // Stellplätze statt Restfläche (Nutzer 03.12.2026: „dafür könnten Stellplätze in den markierten Bereichen ergänzt werden“, keine
  // Kleinstflächen mit eigener Nutzung): wo eine Restfläche an der Fahrgasse tief genug ist, kommen senkrechte Plätze hinein – die
  // Front an der Gasse, die Gasse davor frei; nicht vor Schleusen und Räumen mit Tür zur Garage (1,2 m Abstand)
  const addedSpots: V[][] = [];
  const infillW = props.spotWidth ?? 2.5, infillD = props.spotDepth ?? 5, infillA = Math.max(props.aisleWidth ?? 6.5, 5.5);
  const U2 = (v: V, n: V) => v.x * n.x + v.y * n.y;
  const ovA = (a: V[], qs: readonly V[][]) => qs.reduce((s0, q) => s0 + (bbHit(a, q) ? clip('intersection', a, q).reduce((s1, x) => s1 + areaOf(x), 0) : 0), 0);
  /** aneinandergrenzende Flächen vereinen (sonst bleiben zwischen den neuen Plätzen schmale Streifen) */
  const unionRings = (qs: V[][]): V[][] => {
    try {
      const R = (q: readonly V[]): Polygon => [[...q.map((v) => [v.x, v.y] as P), [q[0]!.x, q[0]!.y] as P]];
      return qs.length > 1 ? (polygonClipping.union(...(qs.map(R) as [Polygon, ...Polygon[]])) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV)) : qs;
    } catch {
      return qs;
    }
  };
  /** senkrechte Plätze in einer Restfläche an der Fahrgasse: Front an der Gasse, die Gasse davor frei und vom Rampenfuß erreichbar */
  const infillPiece = (ring0: V[], keep: V[][], laneBlock: V[][]): V[][] => {
    let ring = ring0;
    const mine: V[][] = [];
    for (const n of [ux, vy, { x: -ux.x, y: -ux.y }, { x: -vy.x, y: -vy.y }]) {
      const tt = { x: -n.y, y: n.x };
      const f = Math.max(...ring.map((v) => U2(v, n)));
      const t0 = Math.min(...ring.map((v) => U2(v, tt))), t1 = Math.max(...ring.map((v) => U2(v, tt)));
      const P2 = (t: number, k: number): V => ({ x: tt.x * t + n.x * k, y: tt.y * t + n.y * k });
      const row: V[][] = [];
      for (let t = t0; t + infillW <= t1 + 1e-6; ) {
        const q = [P2(t, f), P2(t + infillW, f), P2(t + infillW, f - infillD), P2(t, f - infillD)];
        const lane = [P2(t, f + 0.05), P2(t + infillW, f + 0.05), P2(t + infillW, f + infillA), P2(t, f + infillA)];
        const okQ = polygonInsideRing(q, ring) && ovA(q, keep) < 0.05;
        const okL = okQ && [0.5, 2.5, infillA - 0.5].every((k) => [0.4, infillW / 2, infillW - 0.4].every((c) => (aisleReach ? aisleReach([P2(t + c, f + k).x, P2(t + c, f + k).y]) : false))) && ovA(lane, laneBlock) < 0.05;
        if (okL) { row.push(q); t += infillW; } else t += 0.25;
      }
      if (!row.length) continue;
      mine.push(...row);
      for (const q of row) ring = clip('difference', ring, q).sort((a, b) => areaOf(b) - areaOf(a))[0] ?? ring;
    }
    return mine;
  };
  {
    // Räume mit Tür zur Garage bzw. Schleusen: ihr Umriss um 1,2 m vergrößert (im Rahmen der Garage)
    const keepOff = rooms.filter((r) => r.kind !== 'cellar' && r.kind !== 'cellarRoom').map((r) => {
      const q = r.ring.map(toV);
      const us = q.map((v) => U2(v, ux)), vs = q.map((v) => U2(v, vy));
      const a0 = Math.min(...us) - 1.2, a1 = Math.max(...us) + 1.2, b0 = Math.min(...vs) - 1.2, b1 = Math.max(...vs) + 1.2;
      return [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => ({ x: ux.x * a! + vy.x * b!, y: ux.y * a! + vy.y * b! }));
    });
    pool = unionRings(pool.map((x) => x.ring)).map((ring) => ({ ring, access: true }));
    // umverteilt, nicht vermehrt: höchstens so viele Plätze, wie Kellerblöcke und Schleusen genommen haben (das 1. UG hat nie mehr
    // Plätze als das volle Layout der tieferen UG); die größten Flächen zuerst
    for (const pc of [...pool].sort((a, b) => areaOf(b.ring) - areaOf(a.ring))) {
      const room = removed.size - addedSpots.length;
      if (room <= 0) break;
      const mine = infillPiece(pc.ring, [...keepOff, ...accessKeep, ...rampNoGo], [...cores, ...rooms.map((r) => r.ring.map(toV)), ...accessKeep]).slice(0, room);
      if (!mine.length) continue;
      addedSpots.push(...mine);
      const left = mine.reduce<V[][]>((acc, q) => acc.flatMap((x) => clip('difference', x, q)), [pc.ring]);
      pool = [...pool.filter((x) => x !== pc), ...left.filter((q) => !narrow(q)).map((q) => ({ ring: q, access: true }))];
      scraps.push(...left.filter((q) => narrow(q)));
    }
    // nur Ergänzungen, die die Sackgassenprüfung besteht: ein Platz an einem Gassenende ohne Anschluss fiele dort weg und risse die
    // Plätze daneben mit (laubengang Drehlage 3: 9 ergänzt, 23 verloren) – was wegfiele, bleibt Restfläche
    if (addedSpots.length && rest.lines?.length) {
      const kept = rest.spots.filter((_, i) => !removed.has(i));
      const obs = rooms.map((r) => r.ring.map(toV));
      const after = (add: V[][]) => new Set(trimDeadEnds(outline, cores, ramp, props, { ...rest, spots: [...kept, ...add] }, obs).spots);
      const n0 = after([]).size;
      let add = [...addedSpots];
      for (let it = 0; it < 4 && add.length; it++) {
        const ok = after(add);
        const next = add.filter((q) => ok.has(q));
        if (next.length === add.length && kept.filter((q) => ok.has(q)).length >= n0) break;
        add = next.length === add.length ? [] : next;
      }
      if (add.length && kept.filter((q) => after(add).has(q)).length < n0) add = [];
      const drop = addedSpots.filter((q) => !add.includes(q));
      addedSpots.splice(0, addedSpots.length, ...add);
      // die Fläche entfallener Ergänzungen kehrt in die Restfläche zurück
      if (drop.length) pool = unionRings([...pool.map((x) => x.ring), ...drop]).map((ring) => ({ ring, access: true }));
    }
  }
  // Fahrradraum: aus den übrigen Restflächen nächst der Rampe (ohne Stellplätze zu verdrängen), nur Flächen mit Zugang von der
  // Fahrgasse (Nutzer 02.12.2026: alle Räume erreichbar)
  let bikeM2 = Math.ceil(units * bikeRate) * BIKE_M2;
  // höchstens ein Fahrradraum je Haus (Nutzer 03.12.2026: keine Kleinteiligkeit); was fehlt, plant das Erdgeschoss
  let bikeRooms = 0;
  while (bikeM2 >= BIKE_M2 && pool.length && bikeRooms < houses.length) {
    // möglichst ein zusammenhängender Raum: Flächen, die den Rest des Bedarfs (mindestens 10 m²) aufnehmen, nächst der Rampe;
    // sonst die größte
    // nur Flächen, die tief genug für Fahrräder sind (2,0 m, Zugang aus der Fahrgasse) – keine langen schmalen Streifen
    // keine zerklüfteten Flächen (Kerben von Schleusen und ihren Gängen): höchstens 6 Ecken über 15 cm
    const big = pool.filter((x) => areaOf(x.ring) >= Math.min(bikeM2, 10) && frameOf(x.ring).D >= BIKE_DEPTH - 1e-6 && cornersOf(x.ring) <= 6 && touchesAisle(x.ring));
    const order = [...big.filter((x) => areaOf(x.ring) >= bikeM2).sort((a, b) => toRamp(a.ring) - toRamp(b.ring)), ...big.filter((x) => areaOf(x.ring) < bikeM2).sort((a, b) => areaOf(b.ring) - areaOf(a.ring))];
    // nie mitten in der Garage (Nutzer 03.12.2026): ein Fahrradraum, der eine Gassenverbindung schließt (Plätze dahinter lägen an
    // einer zu langen Sackgasse), nimmt die nächste Fläche
    const spotsNow = rest.spots.filter((_, i) => !removed.has(i));
    const keptWith = (extra: V[]) => trimDeadEnds(outline, cores, ramp, props, { ...rest, spots: spotsNow }, [...rooms.map((r) => r.ring.map(toV)), extra]).spots.length;
    const base = rest.lines?.length ? keptWith([]) : spotsNow.length;
    let pick: { pc: (typeof pool)[number]; room: V[]; left: typeof pool } | null = null;
    for (const pc of order) {
      const target = pc.ring.reduce((best, v) => (toRamp([v]) < toRamp([best]) ? v : best), pc.ring[0]);
      const c = carve(pc, bikeM2, target);
      if (rest.lines?.length && keptWith(c.room) < base) continue;
      pick = { pc, ...c };
      break;
    }
    if (!pick) break;
    const { pc, room, left } = pick;
    pool = [...pool.filter((x) => x !== pc), ...left];
    emit('bike', room, near(mid(room)).house);
    bikeRooms++;
    bikeM2 -= areaOf(room);
  }
  // was übrig bleibt: Lager (zugänglich) bzw. Installationsfläche (nur über Revisionsöffnungen)
  // Schmale Streifen zwischen Plätzen und Außenwand (Nutzer 03.12.2026: „Restflächen sollten verschwinden, indem die Stellplätze
  // länger gezeichnet werden“): nach den nötigen Räumen (Schleusen, Technik, Keller, Fahrrad), vor den Füllräumen – nur
  // Rechteckplätze, nur bis an die Außenwand; die Restflächen verlieren, was die Plätze jetzt belegen
  // gezeichnete Form je Platz (gleiche Reihenfolge wie rest.spots); Erreichbarkeit und Sackgassen rechnen mit der Ursprungsform
  const spots1: V[][] = [...rest.spots];
  const drawn = new Map<V[], V[]>();
  const grownOf = (ss: V[][]) => ss.map((sp) => drawn.get(sp)).filter((x): x is V[] => !!x);
  {
    // nicht neben Räumen mit Wand (bis 2 m): der Streifen kann ihr Zugang sein
    const walledR = rooms.filter((r) => r.kind !== 'storage' && r.kind !== 'installation').map((r) => r.ring.map(toV));
    const nearRoom = (sp: V[]) => walledR.some((q) => sp.some((v) => q.some((w, k) => segDistV(v, w, q[(k + 1) % q.length]!) < 2)));
    const idx = rest.spots.map((_, i) => i).filter((i) => !removed.has(i) && !nearRoom(rest.spots[i]!));
    const blockers = [...cores, ...rooms.map((r) => r.ring.map(toV)), ...(rest.drives ?? []), ...rampNoGo, ...(ramp && ramp.length === 4 ? [ramp] : [])];
    const ext = spotsToWalls(idx.map((i) => rest.spots[i]!), ccwV(outline), blockers);
    const grown: V[][] = [];
    idx.forEach((i, k) => { if (ext[k] !== rest.spots[i] && ext[k]!.some((v, m) => Math.hypot(v.x - rest.spots[i]![m]!.x, v.y - rest.spots[i]![m]!.y) > 1e-6)) { spots1[i] = ext[k]!; drawn.set(rest.spots[i]!, ext[k]!); grown.push(ext[k]!); } });
    const cut = (qs: V[][]) => qs.flatMap((q) => grown.reduce<V[][]>((acc, g) => acc.flatMap((x) => clip('difference', x, g)), [q])).filter((q) => areaOf(q) >= 0.05);
    if (grown.length) {
      pool = pool.flatMap((pc) => cut([pc.ring]).map((q) => ({ ring: q, access: pc.access })));
      closed.splice(0, closed.length, ...closed.flatMap((pc) => cut([pc.ring]).map((q) => ({ ring: q, access: pc.access }))));
      scraps.splice(0, scraps.length, ...cut(scraps));
    }
  }
  // Zugang je Schleuse (Nutzer 03.12.2026: keine getreppten Flecken): ein gerader Gang in Kantenbreite von der Kante, die am
  // schnellsten eine Fahrgasse erreicht (bis 8 m); liegt die Schleuse schon an der Gasse, braucht sie keinen
  const airlockAccess: V[][] = [];
  {
    const fullA0 = fullAisleOf(props);
    const front0 = (sp: V[]): V[] => { const n = aisleDir(sp), a = fullA0(sp); return [sp[0]!, sp[1]!, { x: sp[1]!.x + n.x * a, y: sp[1]!.y + n.y * a }, { x: sp[0]!.x + n.x * a, y: sp[0]!.y + n.y * a }]; };
    const keptS = [...rest.spots.filter((_, i) => !removed.has(i)), ...addedSpots];
    const lanes = [...(rest.drives ?? []), ...keptS.map(front0)];
    const ov = (a: V[], qs: V[][]) => qs.reduce((s0, q) => s0 + clip('intersection', a, q).reduce((s1, x) => s1 + areaOf(x), 0), 0);
    for (const r of rooms.filter((x) => x.kind === 'airlock')) {
      const al = r.ring.map(toV);
      const c = mid(al);
      const solid = [...cores, ...keptS, ...grownOf(keptS), ...rampNoGo, ...(ramp && ramp.length === 4 ? [ramp] : []), ...rooms.filter((x) => x !== r).map((x) => x.ring.map(toV))];
      let best: { q: V[]; t: number } | null = null, direct = false;
      for (let i = 0; i < al.length && !direct; i++) {
        const a = al[i]!, b = al[(i + 1) % al.length]!;
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 1) continue;
        let n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
        if (n.x * ((a.x + b.x) / 2 - c.x) + n.y * ((a.y + b.y) / 2 - c.y) < 0) n = { x: -n.x, y: -n.y };
        const box = (t: number): V[] => [a, b, { x: b.x + n.x * t, y: b.y + n.y * t }, { x: a.x + n.x * t, y: a.y + n.y * t }];
        for (let t = 0.25; t <= 8 + 1e-6 && (!best || t < best.t); t += 0.25) {
          const q = box(t);
          if (ov(q, solid) > 0.05 || areaOf(q) - ov(q, [outline]) > 0.05) break;
          if (ov(q, lanes) > Math.min(0.25 * L, 0.5)) {
            if (t <= 0.25) direct = true;
            else best = { q, t };
            break;
          }
        }
      }
      if (!direct && best) airlockAccess.push(best.q);
    }
    if (airlockAccess.length) {
      const cutA = (q: V[]) => airlockAccess.reduce<V[][]>((acc, g) => acc.flatMap((x) => clip('difference', x, g)), [q]).filter((x) => areaOf(x) >= 0.05);
      pool = pool.flatMap((pc) => cutA(pc.ring).map((q) => ({ ring: q, access: pc.access })));
      closed.splice(0, closed.length, ...closed.flatMap((pc) => cutA(pc.ring).map((q) => ({ ring: q, access: pc.access }))));
      scraps.splice(0, scraps.length, ...scraps.flatMap(cutA));
    }
  }
  for (const pc of pool) if (areaOf(pc.ring) >= ROOM_MIN_M2) emit('storage', pc.ring, near(mid(pc.ring)).house); else scraps.push(pc.ring);
  for (const pc of closed) if (areaOf(pc.ring) >= ROOM_MIN_M2) emit('installation', pc.ring, near(mid(pc.ring)).house); else scraps.push(pc.ring);
  // Reste werden nicht mehr Nachbarräumen zugeschlagen (Nutzer 02.12.2026: daraus wurden getreppte Schleusen und Kellerräume):
  // sie bleiben Installationsfläche – im Plan weiß wie die Fahrgassen, ohne Wand
  for (const q of scraps) if (areaOf(q) >= 1) emit('installation', q, near(mid(q)).house);
  /** Fahrgassen, die aus Lücken entstehen (Weg zu Stellplätzen über bisher freie Fläche) */
  const extraDrives: V[][] = [];
  // Lückenlos (Nutzer 03.12.2026: „keine Restflächen, die einfach weiß bleiben“): was jetzt noch weder Stellplatz, Fahrfläche (Gassen
  // und die volle Gasse vor jedem ursprünglichen Stellplatz), Kern, Rampe noch Raum ist – meist der Rest eines Stellplatzes, der einem
  // Raum gewichen ist –, wird Abstellraum (an der Fahrgasse, mindestens 1,5 m breit) bzw. Installationsfläche
  try {
    const R = (q: readonly V[]): Polygon => [[...q.map((v) => [v.x, v.y] as P), [q[0]!.x, q[0]!.y] as P]];
    const fullA = fullAisleOf(props);
    const front = (sp: V[]): V[] => { const n = aisleDir(sp), a = fullA(sp); return [sp[0]!, sp[1]!, { x: sp[1]!.x + n.x * a, y: sp[1]!.y + n.y * a }, { x: sp[0]!.x + n.x * a, y: sp[0]!.y + n.y * a }]; };
    // Plätze, die entfallen, weil kein Weg zu ihnen führt: ihre Gasse ist danach keine Fahrfläche mehr (zweiter Durchgang)
    const dropped = new Set<number>();
    for (let pass = 0; pass < 2; pass++) {
    const nDropped = dropped.size;
    const kept = [...rest.spots.filter((_, i) => !removed.has(i)), ...addedSpots];
    const used: Polygon[] = [...airlockAccess.map(R), ...kept.map(R), ...grownOf(kept).map(R), ...rest.spots.filter((_, i) => !dropped.has(i)).map((sp) => R(front(sp))), ...(rest.drives ?? []).map(R), ...extraDrives.map(R), ...cores.map(R), ...rampNoGo.map(R), ...(ramp && ramp.length === 4 ? [R(ramp)] : []), ...rooms.map((r) => [[...r.ring, r.ring[0]!]] as Polygon)];
    // Weg von der Mündung bis zur ersten Gasse (auch die Gasse vor Stellplätzen) bleibt frei
    if (ramp && ramp.length === 4) {
      const m0 = { x: (ramp[3]!.x + ramp[2]!.x) / 2, y: (ramp[3]!.y + ramp[2]!.y) / 2 }, p0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 };
      const L = Math.hypot(m0.x - p0.x, m0.y - p0.y) || 1, u = { x: (m0.x - p0.x) / L, y: (m0.y - p0.y) / L };
      const strip = (len: number): V[] => [ramp[3]!, ramp[2]!, { x: ramp[2]!.x + u.x * len, y: ramp[2]!.y + u.y * len }, { x: ramp[3]!.x + u.x * len, y: ramp[3]!.y + u.y * len }];
      const lanes = [...(rest.drives ?? []), ...kept.map(front)];
      for (let len = 1; len <= 30; len += 1)
        if (lanes.some((d) => convexOverlap(strip(len), d, 0.3))) {
          used.push(R(strip(len + 0.5)));
          break;
        }
    }
    const gaps = (polygonClipping.difference(R(outline), ...used) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV)).filter((q) => areaOf(q) >= 1).sort((x, y) => areaOf(y) - areaOf(x));
    // eine Lücke wird nur Raum, wenn danach noch alle Stellplätze erreichbar sind (Durchfahrten zwischen den Gassen bleiben frei)
    const reachN = (extra: V[][]) => reachableWith(outline, cores, ramp, props, [...rooms.map((r) => r.ring.map(toV)), ...extra], kept, oneWayR).length;
    const base0 = gaps.length ? reachN([]) : 0;
    const fill = (q: V[]) => {
      if (areaOf(q) < 1) return;
      if (areaOf(q) >= STORAGE_MIN_M2 && widthOf(q) >= ROOM_MIN_W - 1e-6 && touchesAisle(q)) emit('storage', q, near(mid(q)).house);
      else emit('installation', q, near(mid(q)).house);
    };
    const piecesOf = (mp: MultiPolygon) => mp.map((pg) => pg[0]!.slice(0, -1).map(toV)).filter((x) => areaOf(x) >= 0.5);
    for (const q of gaps) {
      if (reachN([q]) >= base0) {
        fill(q);
        continue;
      }
      // Die Lücke ist der Weg zu Stellplätzen (Nutzer 03.12.2026: „Wie sollen die Stellplätze hier erreichbar sein?“): freie Fläche
      // ist keine Fahrgasse. Ein gerades Band im Raster der Reihen (Gassenbreite) wird gezeichnete Fahrgasse, der Rest Raum; geht
      // das nicht, entfallen die Plätze dahinter und alles wird Abstellraum
      const lw = Math.max(props.aisleWidth ?? 6.5, 5.5);
      const us = q.map((v) => v.x * ux.x + v.y * ux.y), vs = q.map((v) => v.x * vy.x + v.y * vy.y);
      const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
      const box = (a0: number, a1: number, b0: number, b1: number): V[] => [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => ({ x: ux.x * a! + vy.x * b!, y: ux.y * a! + vy.y * b! }));
      let lane: { band: V[]; rest: V[][]; area: number } | null = null;
      const tryBand = (band: V[]) => {
        const inside = piecesOf(polygonClipping.intersection(R(q), R(band)) as MultiPolygon);
        const area = inside.reduce((s0, x) => s0 + areaOf(x), 0);
        if (!inside.length || (lane && area >= lane.area)) return;
        const others = piecesOf(polygonClipping.difference(R(q), R(band)) as MultiPolygon);
        if (reachN(others) < base0) return;
        lane = { band, rest: others, area };
      };
      for (let a = u0; a <= u1 - Math.min(lw, u1 - u0) + 1e-6; a += 0.5) tryBand(box(a, Math.min(a + lw, u1 + 0.01), v0 - 0.01, v1 + 0.01));
      for (let b = v0; b <= v1 - Math.min(lw, v1 - v0) + 1e-6; b += 0.5) tryBand(box(u0 - 0.01, u1 + 0.01, b, Math.min(b + lw, v1 + 0.01)));
      const found = lane as { band: V[]; rest: V[][]; area: number } | null;
      if (found) {
        for (const x of piecesOf(polygonClipping.intersection(R(q), R(found.band)) as MultiPolygon)) extraDrives.push(x);
        for (const x of found.rest) fill(x);
        continue;
      }
      const ok = new Set(reachableWith(outline, cores, ramp, props, [...rooms.map((r) => r.ring.map(toV)), q], kept, oneWayR));
      rest.spots.forEach((sp, i) => { if (!removed.has(i) && !ok.has(sp)) { removed.add(i); dropped.add(i); fill(spots1[i]!); } });
      fill(q);
    }
    if (dropped.size === nDropped) break;
    }
  } catch {
    /* Schnitt fehlgeschlagen: Lücken bleiben */
  }

  // Felder eines Raums, der Stellplätze bekommen hat, zu einem Raum zusammenfassen (je Gebäude und Art)
  for (const h of houses) for (const k of ['airlock', ...hhKinds(h.hr?.route ?? 'A')] as HighRiseRoomKind[]) {
    const parts = rooms.filter((r) => r.building === h.id && r.kind === k);
    if (parts.length < 2 || k === 'airlock') continue;
    try {
      const u = polygonClipping.union(...(parts.map((r) => [r.ring]) as [Polygon, ...Polygon[]])) as MultiPolygon;
      if (u.length !== 1) continue;
      const ring = u[0]![0]!.slice(0, -1) as P[];
      const keep = parts[0]!;
      keep.ring = ring;
      keep.area = Math.round(Math.abs(ringArea(ring)) * 10) / 10;
      for (const r of parts.slice(1)) rooms.splice(rooms.indexOf(r), 1);
    } catch {
      /* Felder bleiben einzeln */
    }
  }
  // Füllräume (Abstellraum, Installation), die eine Gassenverbindung schließen, so dass Plätze hinter einer zu langen Sackgasse
  // entfielen, weichen – die Plätze zählen mehr (80 × 60 m: ein Abstellraum an der Rampenmündung kostete 19 Plätze)
  if (rooms.length) {
    const pre0: GarageLayout = { ...rest, spots: [...rest.spots.filter((_, i) => !removed.has(i)), ...addedSpots] };
    const kept0 = (rs: GarageRoom[]) => trimDeadEnds(outline, cores, ramp, props, pre0, rs.map((r) => r.ring.map(toV))).spots.length;
    let base = kept0(rooms);
    for (let it = 0; it < 4 && base < pre0.spots.length; it++) {
      let bi = -1, bn = base;
      rooms.forEach((r, i) => {
        if (r.kind !== 'storage' && r.kind !== 'installation') return;
        const n = kept0(rooms.filter((_, j) => j !== i));
        if (n > bn) { bn = n; bi = i; }
      });
      if (bi < 0) break;
      rooms.splice(bi, 1);
      base = bn;
    }
    // mehrere Füllräume zusammen schließen die Verbindung (Wendeschleife einer Einbahngasse, laubengang Drehlage 3: 16 Plätze),
    // einzeln weichen bringt nichts: alle heraus, dann nur die zurück, die keinen Platz kosten
    if (base < pre0.spots.length) {
      const isFill = (r: GarageRoom) => r.kind === 'storage' || r.kind === 'installation';
      const fills = rooms.filter(isFill).sort((a, b) => b.area - a.area);
      let keep = rooms.filter((r) => !isFill(r));
      const nAll = kept0(keep);
      if (nAll > base) {
        for (const r of fills) if (kept0([...keep, r]) >= nAll) keep = [...keep, r];
        rooms.splice(0, rooms.length, ...rooms.filter((r) => keep.includes(r)));
      }
    }
  }
  const obstacles = rooms.map((r) => r.ring.map(toV));
  // Nebenräume können eine Schleife schließen: Plätze, die dann hinter einer zu langen Sackgasse liegen, entfallen auch
  // Zugänge vor den Schleusen sind Fahr-/Gehfläche der Garage
  for (const q of airlockAccess) for (const x of clip('intersection', q, outline)) extraDrives.push(x);
  const restD: GarageLayout = extraDrives.length ? { ...rest, drives: [...(rest.drives ?? []), ...extraDrives] } : rest;
  const pre: GarageLayout = { ...restD, spots: [...rest.spots.filter((_, i) => !removed.has(i)), ...addedSpots] };
  let first: GarageLayout = obstacles.length ? trimDeadEnds(outline, cores, ramp, props, pre, obstacles) : pre;
  // ergänzte Plätze, die hier wegfallen, rissen andere mit: dann nur die bestehenden, die ergänzten, die übrig blieben, oder keine –
  // was die meisten Plätze behält (gerade Drehlage 1: 6 ergänzt, 16 verloren)
  if (first !== pre && addedSpots.length) {
    const base0 = rest.spots.filter((_, i) => !removed.has(i));
    const left = addedSpots.filter((q) => first.spots.includes(q));
    for (const add of [left, []]) {
      const alt = trimDeadEnds(outline, cores, ramp, props, { ...restD, spots: [...base0, ...add] }, obstacles);
      if (alt.spots.length > first.spots.length) first = alt;
    }
  }
  // hinter zu langen Sackgassen entfallene Plätze: ihre Fläche wird unten wie unerreichbare Abstellraum (keine Restfläche)
  const trimmed = first === pre ? [] : pre.spots.filter((sp) => !first.spots.includes(sp));
  // Pflicht (Nutzer 03.12.2026): jeder Stellplatz ist von der Rampe aus erreichbar. Was hinter Räumen eingeschlossen ist, entfällt
  // und wird Abstellraum – die Fläche bleibt belegt, die Statistik zählt nur nutzbare Plätze
  if (obstacles.length && ramp) {
    const ok = new Set(reachableWith(outline, cores, ramp, props, obstacles, first.spots, oneWayR));
    const unreachable = first.spots.filter((sp) => !ok.has(sp));
    const lost = unreachable.length < first.spots.length ? [...trimmed, ...unreachable] : trimmed;
    if (lost.length) {
      if (unreachable.length < first.spots.length) first = { ...first, spots: first.spots.filter((sp) => ok.has(sp)) };
      try {
        const u = polygonClipping.union(...(lost.map((x0) => drawn.get(x0) ?? x0).map((x) => [[...x, x[0]!].map((v) => [v.x, v.y] as P)]) as [Polygon, ...Polygon[]])) as MultiPolygon;
        for (const pg of u) {
          const ring = pg[0]!.slice(0, -1).map(toV);
          emit('storage', ring, near(mid(ring)).house);
          obstacles.push(ring);
        }
      } catch {
        /* Plätze entfallen ohne Raum */
      }
    }
  }
  // Füllräume (Nutzer 03.12.2026: „die Flächen für Nebenräume zu einer großen Fläche zusammenschließen, die dann geteilt wird“):
  // Abstellräume, Installationsflächen und eingeschlossene Restflächen werden je zusammenhängender Fläche vereint und neu in
  // Rechtecke im Raster der Reihen geteilt – keine getreppten Räume, keine weißen Flecken
  try {
    // auf Millimeter gerundet: fast gleiche Kanten brachen sonst die Polygonbibliothek ab („Unable to find segment … in SweepLine
    // tree“, Staging-Projekt 04.12.2026) – dann blieben alle Füllflächen zerstückelt
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    const R = (q: readonly V[]): Polygon => [[...q.map((v) => [r3(v.x), r3(v.y)] as P), [r3(q[0]!.x), r3(q[0]!.y)] as P]];
    const isFill = (r: GarageRoom) => r.kind === 'storage' || r.kind === 'installation';
    const fixed = rooms.filter((r) => !isFill(r));
    const fullA = fullAisleOf(props);
    const front = (sp: V[]): V[] => { const n = aisleDir(sp), a = fullA(sp); return [sp[0]!, sp[1]!, { x: sp[1]!.x + n.x * a, y: sp[1]!.y + n.y * a }, { x: sp[0]!.x + n.x * a, y: sp[0]!.y + n.y * a }]; };
    const lanesUsed: Polygon[] = [...first.spots.map(R), ...grownOf(first.spots).map(R), ...first.spots.map((sp) => R(front(sp))), ...(first.drives ?? []).map(R), ...cores.map(R), ...rampNoGo.map(R), ...(ramp && ramp.length === 4 ? [R(ramp)] : []), ...fixed.map((r) => [[...r.ring, r.ring[0]!]] as Polygon)];
    if (ramp && ramp.length === 4) {
      const m0 = { x: (ramp[3]!.x + ramp[2]!.x) / 2, y: (ramp[3]!.y + ramp[2]!.y) / 2 }, p0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 };
      const L = Math.hypot(m0.x - p0.x, m0.y - p0.y) || 1, u = { x: (m0.x - p0.x) / L, y: (m0.y - p0.y) / L };
      const strip = (len: number): V[] => [ramp[3]!, ramp[2]!, { x: ramp[2]!.x + u.x * len, y: ramp[2]!.y + u.y * len }, { x: ramp[3]!.x + u.x * len, y: ramp[3]!.y + u.y * len }];
      const lanes = [...(first.drives ?? []), ...first.spots.map(front)];
      for (let len = 1; len <= 30; len += 1) if (lanes.some((d) => convexOverlap(strip(len), d, 0.3))) { lanesUsed.push(R(strip(len + 0.5))); break; }
    }
    const regions = (polygonClipping.difference(R(outline), ...lanesUsed) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV)).filter((q) => areaOf(q) >= 0.2);
    const fillRings = rooms.filter(isFill).map((r) => r.ring.map(toV));
    const nAll = first.spots.length;
    const baseKept = trimDeadEnds(outline, cores, ramp, props, first, [...fixed.map((r) => r.ring.map(toV)), ...fillRings]).spots.length;
    const accepted: V[][] = [];
    const asDrive: V[][] = [];
    const extra = () => [...fixed.map((r) => r.ring.map(toV)), ...accepted];
    for (const g of regions.sort((a, b) => areaOf(b) - areaOf(a))) {
      // die Fläche als Ganzes; versperrt sie einen Weg, nur die Füllräume in ihr (wie bisher)
      const own = fillRings.flatMap((f) => clip('intersection', f, g));
      const othersFill = fillRings.flatMap((f) => clip('difference', f, g));
      const okWith = (qs: V[][]) => {
        const obs = [...extra(), ...qs, ...othersFill];
        return (!ramp || reachableWith(outline, cores, ramp, props, obs, first.spots, oneWayR).length >= nAll) && trimDeadEnds(outline, cores, ramp, props, first, obs).spots.length >= baseKept;
      };
      if (okWith([g])) {
        accepted.push(g);
        continue;
      }
      // sonst die Füllräume in ihr und von der freien Fläche die Rechtecke, die keinen Weg sperren (größte zuerst)
      let mine: V[][] = own;
      try {
        if (own.length) mine = (polygonClipping.union(...(own.map(R) as [Polygon, ...Polygon[]])) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV));
      } catch {
        /* einzeln */
      }
      let free: V[][] = [g];
      try {
        if (own.length) free = (polygonClipping.difference(R(g), ...own.map(R)) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV));
      } catch {
        free = [];
      }
      const take = [...mine];
      // was einen Weg sperren würde, ist Weg: Fahrfläche (Nutzer 03.12.2026, keine weißen Restflächen)
      for (const q of free.flatMap(rectParts).filter((x) => areaOf(x) >= 0.2).sort((a, b) => areaOf(b) - areaOf(a))) if (okWith([...take, q])) take.push(q); else asDrive.push(q);
      accepted.push(...take);
    }
    if (asDrive.length) first = { ...first, drives: [...(first.drives ?? []), ...asDrive] };
    if (accepted.length) {
      for (let i = rooms.length - 1; i >= 0; i--) if (isFill(rooms[i]!)) rooms.splice(i, 1);
      const parts = accepted.flatMap(rectParts);
      // zuerst die großen Teile (sie liegen eher an der Gasse), kleine Reste werden Installationsfläche
      const inst: V[][] = [];
      for (const q of parts.sort((a, b) => areaOf(b) - areaOf(a))) {
        if (areaOf(q) < 0.2) continue;
        if (areaOf(q) >= STORAGE_MIN_M2 && widthOf(q) >= ROOM_MIN_W - 1e-6 && touchesAisle(q)) emit('storage', q, near(mid(q)).house);
        else inst.push(q);
      }
      // Installationsflächen haben keine Wand (im Plan weiß): aneinandergrenzende werden eine Fläche
      if (inst.length) {
        let u: V[][] = inst;
        try {
          u = (polygonClipping.union(...(inst.map(R) as [Polygon, ...Polygon[]])) as MultiPolygon).map((pg) => pg[0]!.slice(0, -1).map(toV));
        } catch {
          /* einzeln */
        }
        for (const q of u) if (areaOf(q) >= 0.2) emit('installation', q, near(mid(q)).house);
      }
    }
  } catch {
    /* Füllräume bleiben, wie sie sind */
  }
  obstacles.splice(0, obstacles.length, ...rooms.map((r) => r.ring.map(toV)));
  // An- und Abfahrt der Rampe (Zone ohne Räume): was dort weder Platz, Kern noch Raum ist, ist Fahrfläche (keine weiße Restfläche)
  if (rampNoGo.length && ramp && ramp.length === 4) {
    try {
      const R = (q: readonly V[]): Polygon => [[...q.map((v) => [v.x, v.y] as P), [q[0]!.x, q[0]!.y] as P]];
      const inner = polygonClipping.intersection(R(rampNoGo[0]!), R(outline)) as MultiPolygon;
      const free = polygonClipping.difference(inner, R(ramp), ...first.spots.map(R), ...grownOf(first.spots).map(R), ...cores.map(R), ...(first.drives ?? []).map(R), ...obstacles.map(R)) as MultiPolygon;
      const add = free.map((pg) => pg[0]!.slice(0, -1).map(toV)).filter((q) => areaOf(q) >= 0.5);
      if (add.length) first = { ...first, drives: [...(first.drives ?? []), ...add] };
    } catch {
      /* Zone bleibt ungezeichnet */
    }
  }
  // gezeichnet: die an der Außenwand verlängerten Plätze
  if (drawn.size) first = { ...first, spots: first.spots.map((sp) => drawn.get(sp) ?? sp) };
  placeDoors(rooms, outline, cores, first.spots, rampNoGo, ramp && ramp.length === 4 ? rampFoot(ramp, Math.max(props.aisleWidth ?? 6.5, 5.5)) : null, landings);
  const escape = escapeRoutes(rooms, outline, cores, first.spots);
  for (const r of rooms) {
    const e = byBuilding.get(r.building);
    if (!e) continue;
    e.rooms.push(r);
    if (r.kind === 'cellar') e.cellars.placed++;
    if (r.kind === 'technical') e.technical = true;
    if (r.kind === 'bike') e.bikes.placed = Math.min(e.bikes.spaces, e.bikes.placed + Math.floor(r.area / BIKE_M2));
  }
  for (const h of houses) {
    const e = byBuilding.get(h.id);
    if (!e) continue;
    if (h.hr) e.highRise = highRiseSummary(h.hr.route, e.rooms, h.cores.length);
    const need = inGarage.get(h.id) ?? [];
    e.graph = graphOf(e.rooms, need);
    e.airlocks = { needed: need.length, placed: need.length - coresWithoutAirlock(e.graph).length };
  }
  return done({ rest: restToWalls(outline, cores, ramp, props, rest), first, rooms, obstacles, displaced: rest.spots.length - first.spots.length, byBuilding, escape });
}

/** Rettungsweg in Mittel- und Großgaragen: höchstens 30 m bis zu einem Treppenraum (MGarVO § 12 Abs. 2) */
export const ESCAPE_MAX_M = 30;

/**
 * Lauflängen zu den Schleusentüren (Dijkstra auf 0,5-m-Raster, 8 Nachbarn): begehbar ist die Garage ohne Kerne und Räume mit Wand
 * (auch zwischen den Fahrzeugen); gemessen bis zur Mitte jedes Stellplatzes.
 */
function escapeRoutes(rooms: readonly BasementRoom[], outline: V[], cores: V[][], spots: V[][]): { maxM: number; over: number; limit: number } {
  const G = 0.5;
  const O: Ring = outline.map((v) => [v.x, v.y]);
  const K: Ring[] = cores.map((k) => k.map((v) => [v.x, v.y] as P));
  const walled = rooms.filter((r) => r.kind !== 'storage' && r.kind !== 'installation');
  const xs = outline.map((v) => v.x), ys = outline.map((v) => v.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const nx = Math.ceil((Math.max(...xs) - x0) / G) + 1, ny = Math.ceil((Math.max(...ys) - y0) / G) + 1;
  const walk = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const c: P = [x0 + (i + 0.5) * G, y0 + (j + 0.5) * G];
      walk[i * ny + j] = pointInRing(c, O) && !K.some((k) => pointInRing(c, k)) && !walled.some((r) => pointInRing(c, r.ring)) ? 1 : 0;
    }
  const dist = new Float64Array(nx * ny).fill(Infinity);
  const heap: [number, number][] = [];
  const push = (d: number, k: number) => {
    heap.push([d, k]);
    for (let i = heap.length - 1; i > 0; ) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[p], heap[i]] = [heap[i]!, heap[p]!]; i = p; }
  };
  const pop = () => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l; if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i]!, heap[m]!]; i = m; }
    }
    return top;
  };
  const cellOf = (p: P) => [Math.floor((p[0] - x0) / G), Math.floor((p[1] - y0) / G)] as const;
  // Ausgänge: vor jeder Garagentür einer Schleuse
  for (const r of rooms) {
    if (r.kind !== 'airlock') continue;
    for (const d of r.doors ?? []) {
      if (d.to !== 'garage') continue;
      const [a, b] = d.at;
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      for (const k of [0.4, -0.4]) {
        const q: P = [m[0] - ((b[1] - a[1]) / L) * k, m[1] + ((b[0] - a[0]) / L) * k];
        if (pointInRing(q, r.ring)) continue;
        const [i, j] = cellOf(q);
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        dist[i * ny + j] = 0;
        push(0, i * ny + j);
      }
    }
  }
  if (!heap.length) return { maxM: spots.length ? Infinity : 0, over: spots.length, limit: ESCAPE_MAX_M };
  const steps: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (heap.length) {
    const [d, k] = pop();
    if (d > dist[k]!) continue;
    const i = Math.floor(k / ny), j = k % ny;
    for (const [di, dj, c] of steps) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const kk = a * ny + b;
      if (!walk[kk] || (di && dj && (!walk[a * ny + j] || !walk[i * ny + b]))) continue;
      const nd = d + c * G;
      if (nd < dist[kk]!) { dist[kk] = nd; push(nd, kk); }
    }
  }
  let maxM = 0, over = 0;
  for (const sp of spots) {
    const c: P = [sp.reduce((s0, v) => s0 + v.x, 0) / sp.length, sp.reduce((s0, v) => s0 + v.y, 0) / sp.length];
    const [i, j] = cellOf(c);
    const d = i >= 0 && j >= 0 && i < nx && j < ny ? dist[i * ny + j]! : Infinity;
    maxM = Math.max(maxM, d);
    if (d > ESCAPE_MAX_M) over++;
  }
  return { maxM: Math.round(maxM * 10) / 10, over, limit: ESCAPE_MAX_M };
}

/**
 * Türen der Garagennebenräume (Nutzer 02.12.2026): je Raum eine Öffnung in einer Kante, vor der die Garage frei ist (kein Raum,
 * Kern oder Stellplatz auf 0,3 und 1,2 m); Kellerabteile öffnen in den Gang ihres Kellerraums, sonst direkt zur Garage; der
 * Kellerraum hat eine Tür vom Gang zur Garage; die Schleuse eine zu ihrem Treppenraum (Kante nächst dem Kern) und eine zur Garage.
 * Lager- und Installationsflächen (Restflächen, im Plan ohne Wand) bleiben ohne Tür.
 */
function placeDoors(rooms: BasementRoom[], outline: V[], cores: V[][], spots: V[][], rampNoGo: V[][], seed: P | null, landings: [V, V][] = []): void {
  const O: Ring = outline.map((v) => [v.x, v.y]);
  const K: Ring[] = cores.map((k) => k.map((v) => [v.x, v.y] as P));
  // Rampe mit An- und Abfahrt: keine Tür öffnet dorthin (Nutzer 02.12.2026)
  const Rz: Ring[] = rampNoGo.map((k) => k.map((v) => [v.x, v.y] as P));
  const S: Ring[] = spots.map((k) => k.map((v) => [v.x, v.y] as P));
  // Lager und Installationsflächen sind Restflächen ohne Wand (im Plan weiß wie die Fahrgassen): Türen dürfen auf sie öffnen
  const walled = rooms.filter((r) => r.kind !== 'storage' && r.kind !== 'installation');
  const free0 = (q: P) => pointInRing(q, O) && !K.some((k) => pointInRing(q, k)) && !Rz.some((k) => pointInRing(q, k)) && !S.some((k) => pointInRing(q, k)) && !walled.some((r) => pointInRing(q, r.ring));
  // Fahrfläche, die vom Rampenfuß aus erreichbar ist (Raster 0,5 m, ohne Rampe): eine Tür muss dorthin öffnen – nicht in eine
  // Nische, die nur über die Rampe erreichbar ist (Nutzer 02.12.2026)
  const G = 0.5;
  const key = (q: P) => `${Math.floor(q[0] / G)},${Math.floor(q[1] / G)}`;
  let reach: Set<string> | null = null;
  if (seed) {
    const xs = outline.map((v) => v.x), ys = outline.map((v) => v.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), nx = Math.ceil((Math.max(...xs) - x0) / G) + 1, ny = Math.ceil((Math.max(...ys) - y0) / G) + 1;
    const ix = (x: number) => Math.floor(x / G), iy = (y: number) => Math.floor(y / G);
    const ok = new Map<string, boolean>();
    const cell = (i: number, j: number) => {
      const k = `${i},${j}`;
      let v = ok.get(k);
      if (v === undefined) { v = free0([(i + 0.5) * G, (j + 0.5) * G]); ok.set(k, v); }
      return v;
    };
    // Startzelle: die freie Zelle nächst dem Rampenfuß
    let start: [number, number] | null = null;
    for (let r = 0; r < 12 && !start; r++)
      for (let di = -r; di <= r && !start; di++) for (let dj = -r; dj <= r && !start; dj++) if (cell(ix(seed[0]) + di, iy(seed[1]) + dj)) start = [ix(seed[0]) + di, iy(seed[1]) + dj];
    if (start) {
      reach = new Set([`${start[0]},${start[1]}`]);
      const q: [number, number][] = [start];
      const i0 = ix(x0) - 1, i1 = ix(x0) + nx + 1, j0 = iy(y0) - 1, j1 = iy(y0) + ny + 1;
      while (q.length) {
        const [i, j] = q.pop()!;
        for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
          if (a < i0 || a > i1 || b < j0 || b > j1 || reach.has(`${a},${b}`) || !cell(a, b)) continue;
          reach.add(`${a},${b}`);
          q.push([a, b]);
        }
      }
    }
  }
  const free = (q: P) => free0(q) && (!reach || reach.has(key(q)) || [[G, 0], [-G, 0], [0, G], [0, -G]].some(([dx, dy]) => reach!.has(key([q[0] + dx!, q[1] + dy!]))));
  const cellars = rooms.filter((r) => r.kind === 'cellar');
  const inCellar = (q: P) => cellars.some((c) => pointInRing(q, c.ring));
  type Cand = { at: [P, P]; o1: P; o2: P; i1: P; mid: P; off: number };
  const cands = (r: BasementRoom): Cand[] => {
    const out: Cand[] = [];
    const ring = r.ring;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < DOOR_W + 0.2) continue;
      const d: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      let n: P = [d[1], -d[0]];
      const m0: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (pointInRing([m0[0] + n[0] * 0.05, m0[1] + n[1] * 0.05], ring)) n = [-n[0], -n[1]];
      const at = (c: number, k: number): P => [a[0] + d[0] * c + n[0] * k, a[1] + d[1] * c + n[1] * k];
      const lo = 0.1 + DOOR_W / 2, hi = L - 0.1 - DOOR_W / 2;
      for (let c = lo; c <= hi + 1e-6; c += 0.1)
        out.push({ at: [at(c - DOOR_W / 2, 0), at(c + DOOR_W / 2, 0)], o1: at(c, 0.3), o2: at(c, 1.2), i1: at(c, -0.3), mid: at(c, 0), off: Math.abs(c - L / 2) });
    }
    return out;
  };
  const best = (cs: Cand[], ok: (c: Cand) => boolean, score: (c: Cand) => number = (c) => c.off) => cs.filter(ok).sort((x, y) => score(x) - score(y))[0];
  const garageDoor = (r: BasementRoom, extra: (c: Cand) => boolean = () => true) => {
    const cs = cands(r);
    return best(cs, (c) => free(c.o1) && free(c.o2) && extra(c)) ?? best(cs, (c) => free(c.o1) && extra(c));
  };
  /** Tür zum Treppenraum: nur an einer freien Podestkante (Türbreite liegt ganz an der Kante) */
  const landingDoor = (r: BasementRoom): Cand | undefined => {
    if (!landings.length) return undefined;
    const fit = (c: Cand) => landingFit([toV(c.at[0]), toV(c.mid), toV(c.at[1])], landings, true);
    return best(cands(r), (c) => fit(c) <= AIRLOCK_REACH, (c) => fit(c) + c.off * 0.01);
  };
  const add = (r: BasementRoom, c: Cand | undefined, to: BasementDoor['to']) => {
    if (c) r.doors = [...(r.doors ?? []), { at: c.at, to }];
  };
  for (const r of rooms) delete r.doors;
  const encl = rooms.filter((r) => r.kind === 'cellarRoom');
  const airlocks = rooms.filter((r) => r.kind === 'airlock');
  const viaAisle = new Set<BasementRoom>();
  for (const c of cellars) {
    const e = encl.find((x) => pointInRing(centroidOf(c.ring), x.ring));
    const aisle = e ? best(cands(c), (x) => pointInRing(x.o1, e.ring) && !inCellar(x.o1)) : undefined;
    if (aisle) { add(c, aisle, 'aisle'); viaAisle.add(e!); continue; }
    // ohne Gang (eine Reihe in voller Tiefe, Abteil auf einem Stellplatz): Tür durch die Wand des Kellerraums zur Garage
    const g = garageDoor(c, (x) => !e || !pointInRing(x.o1, e.ring));
    if (g) add(c, g, 'garage');
  }
  for (const r of rooms) {
    // Lager und Installationsfläche: Restflächen ohne Wand (im Plan weiß), ohne Tür
    if (r.kind === 'cellar' || r.kind === 'installation' || r.kind === 'storage') continue;
    if (r.kind === 'cellarRoom') {
      // am Podest: Zugang vom Treppenraum statt von der Garage
      const ld = viaAisle.has(r) ? landingDoor(r) : undefined;
      if (ld && !inCellar(ld.i1)) { add(r, ld, 'core'); continue; }
      // Block eines Treppenraums (Nutzer 03.12.2026: Treppenraum → Schleuse → Garage, Nebenräume nur vom Treppenraum oder der
      // Schleuse aus): ohne Podestkante die Tür in die Schleuse, nie zur Garage
      if (r.core !== undefined) {
        const c = best(cands(r), (x) => airlocks.some((a) => pointInRing(x.o1, a.ring)) && !inCellar(x.i1));
        if (c) add(r, c, 'airlock');
        continue;
      }
      if (viaAisle.has(r)) add(r, garageDoor(r, (x) => !inCellar(x.i1)), 'garage');
      continue;
    }
    // Podest in der Nähe bekannt: Tür zum Treppenraum nur dort – sonst keine (die Schleuse bleibt ohne Kerntür und fällt auf)
    const landingNear = landings.some(([a, b]) => Math.min(...r.ring.map((q) => segDist(toV(q), a, b))) < 3);
    // ein Kern ohne eigene Podestkante (Abschnitt ohne Grundriss, Nutzer 04.12.2026) öffnet am Kernumriss – auch wenn das Podest
    // eines Nachbarkerns in der Nähe liegt
    const kA = r.kind === 'airlock' && r.core !== undefined ? nearestCore(r.ring, K) : null;
    const ownLanding = !!kA && landings.some(([a, b]) => { const m: P = [(a.x + b.x) / 2, (a.y + b.y) / 2]; return pointInRing(m, kA) || kA.some((q, k) => segDist(toV(m), toV(q), toV(kA[(k + 1) % kA.length]!)) < 0.5); });
    const ringDoor = !!kA && !ownLanding;
    if (r.kind === 'airlock' && !ringDoor && landingDoor(r)) add(r, landingDoor(r), 'core');
    else if (r.kind === 'airlock' && (!landingNear || ringDoor)) {
      const k = r.core !== undefined ? nearestCore(r.ring, K) : null;
      if (k) {
        const dk = (q: P) => Math.min(...k.map((_, i) => segDist(toV(q), toV(k[i]!), toV(k[(i + 1) % k.length]!))));
        const c = best(cands(r), (x) => dk(x.mid) <= 1.3, (x) => dk(x.mid) + x.off * 0.01);
        add(r, c, 'core');
      }
    }
    if (r.kind !== 'airlock') {
      const ld = landingDoor(r);
      if (ld) add(r, ld, 'core');
      // Fahrradraum am Podest: nur vom Treppenraum (die Räder kommen über den Aufzug bzw. die Treppe)
      if (ld && r.kind === 'bike') continue;
    }
    add(r, garageDoor(r, (x) => !(r.doors ?? []).some((d) => Math.hypot(d.at[0][0] + d.at[1][0] - 2 * x.mid[0], d.at[0][1] + d.at[1][1] - 2 * x.mid[1]) < 2 * DOOR_W)), 'garage');
  }
}

/**
 * Freie Kanten der Podeste aus dem Grundriss (gebäudelokal, `properties.landingEdges`, Nutzer 02.12.2026): dort – und nur dort –
 * öffnen Schleusen und Nebenräume zum Treppenraum. Fehlt die Angabe (Grundriss nicht generiert), gilt der Kernumriss.
 */
export function planCoresOf(b: { properties?: unknown }): P[][] {
  const e = (b.properties as { planCores?: unknown } | undefined)?.planCores;
  return Array.isArray(e) ? (e.filter((x) => Array.isArray(x) && x.length >= 3) as P[][]) : [];
}

/**
 * Treppenräume aus dem Grundriss (Nutzer 02.12.2026: Kern im Grundriss-Editor verschoben, die Garage kannte die alte Lage):
 * `properties.planCores` (gebäudelokal, Podest, Treppe und Aufzug samt Wand) ersetzen die Kerne aus dem Baukörper
 */
function withPlanCores(b: { properties?: unknown }, base: BasementBase | null): BasementBase | null {
  const pc = planCoresOf(b);
  return base && pc.length ? { ...base, cores: [...pc, ...unmatchedCores(base.cores, pc)] } : base;
}

/**
 * Kerne aus der Generierung, die kein Treppenraum aus dem Grundriss ersetzt (Nutzer 04.12.2026: ein Abschnitt ohne Grundriss
 * verlor in der Tiefgarage sein Treppenhaus samt Schleuse und Kellern): jeder Treppenraum ersetzt den nächstgelegenen Kern
 * (paarweise, kürzeste Abstände zuerst) – auch wenn er im Grundriss weit verlegt ist; die übrigen Kerne bleiben
 */
function unmatchedCores<T>(gen: readonly T[], plan: readonly P[][], at: (k: T) => P = (k) => centroidOf(k as unknown as P[])): T[] {
  const pairs: { i: number; j: number; d: number }[] = [];
  gen.forEach((k, i) => {
    const a = at(k);
    plan.forEach((r, j) => { const c = centroidOf(r); pairs.push({ i, j, d: Math.hypot(a[0] - c[0], a[1] - c[1]) }); });
  });
  const gi = new Set<number>(), pj = new Set<number>();
  for (const x of pairs.sort((u, v) => u.d - v.d)) {
    if (gi.has(x.i) || pj.has(x.j)) continue;
    gi.add(x.i);
    pj.add(x.j);
  }
  return gen.filter((_, i) => !gi.has(i));
}

/**
 * Kerne der Tiefgarage (Welt): die bei der Generierung festgelegten, ersetzt durch die Treppenräume aus den Grundrissen der Häuser
 * darüber – ein Garagenkern entfällt, wenn ein Treppenraum des Grundrisses ihn überdeckt oder nahe (4 m) an seiner Stelle liegt
 */
export function garageCoresOf(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): V[][] {
  const tw = worldOf(p);
  let cores = (p.properties.garage?.cores ?? []).map((k) => k.map(tw));
  const O = (p.footprint.type === 'polygon' ? p.footprint.polygon : []).map(tw).map((v) => [v.x, v.y] as P);
  for (const b of objects as Building[]) {
    if (b.type !== 'building') continue;
    const pc = planCoresOf(b);
    if (!pc.length) continue;
    const w = worldOf(b);
    // Nutzer 03.12.2026 („Treppenkerne an ganz anderen Stellen“): hat das Haus Treppenräume aus dem Grundriss, gelten nur diese –
    // jeder bei der Generierung festgelegte Kern unter dem Haus entfällt, auch wenn der Grundriss ihn weiter als 4 m verlegt hat
    let foot: P[][] = [];
    try {
      foot = (basementBase(meshesOf(b))?.outline ?? []).map((r) => r.map((q) => { const v = w(toV(q)); return [v.x, v.y] as P; }));
    } catch {
      foot = [];
    }
    // Kerne unter dem Haus: nur die, die ein Treppenraum des Grundrisses ersetzt, entfallen (ein Abschnitt ohne Grundriss behält seinen)
    const kc0 = (k: V[]) => centroidOf(k.map((v) => [v.x, v.y] as P));
    if (foot.length) {
      const under = cores.filter((k) => foot.some((r) => pointInRing(kc0(k), r)));
      const pcW = pc.map((r) => r.map((q) => { const v = w(toV(q)); return [v.x, v.y] as P; }));
      const stay = new Set(unmatchedCores(under, pcW, kc0));
      cores = cores.filter((k) => !under.includes(k) || stay.has(k));
    }
    for (const r of pc) {
      const R = r.map((q) => w(toV(q)));
      const RP = R.map((v) => [v.x, v.y] as P), c = centroidOf(RP);
      if (!pointInRing(c, O)) continue;
      cores = cores.filter((k) => {
        const kc = centroidOf(k.map((v) => [v.x, v.y] as P));
        return !(pointInRing(kc, RP) || Math.hypot(kc[0] - c[0], kc[1] - c[1]) < 4);
      });
      cores.push(R);
    }
  }
  return cores;
}

export function landingEdgesOf(b: { properties?: unknown }): [P, P][] {
  const e = (b.properties as { landingEdges?: unknown } | undefined)?.landingEdges;
  return Array.isArray(e) ? (e.filter((x) => Array.isArray(x) && x.length === 2) as [P, P][]) : [];
}

/**
 * Passt in eine Wand der Fläche eine Tür (0,9 m, 10 cm vom Eck) an eine Podestkante? Derselbe Maßstab wie bei der Türwahl
 * (placeDoors) – kleinster Wert über die Türlagen; 0 = bündig
 */
export function roomLandingFit(q: readonly V[], segs: readonly [V, V][]): number {
  // Vorprüfung: Abstand zum ganzen Umriss ist nie größer als zur Tür – liegt schon er über der Reichweite, ist die Fläche raus
  const coarse = landingFit(q, segs);
  if (coarse > AIRLOCK_REACH) return coarse;
  // nur Kanten nahe einer Podestkante
  let bestV = Infinity;
  for (let i = 0; i < q.length; i++) {
    const a = q[i]!, b = q[(i + 1) % q.length]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < DOOR_W + 0.2 || !segs.some(([s0, s1]) => segDist({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s0, s1) < L / 2 + AIRLOCK_REACH)) continue;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    for (let c = 0.1 + DOOR_W / 2; c <= L - 0.1 - DOOR_W / 2 + 1e-6; c += 0.1) {
      const at = (t: number): V => ({ x: a.x + d.x * t, y: a.y + d.y * t });
      const v = landingFit([at(c - DOOR_W / 2), at(c), at(c + DOOR_W / 2)], segs, true);
      if (v < bestV) bestV = v;
    }
  }
  return bestV;
}

/**
 * Wie gut liegt eine Fläche (bzw. mit `points` eine Punktfolge) mit Türbreite an einer Podestkante: kleinster Wert über die Kanten
 * und Lagen der Tür längs der Kante von max(Abstand der Türmitte und beider Türkanten zum Umriss der Fläche); 0 = bündig
 */
export function landingFit(q: readonly V[], segs: readonly [V, V][], points = false): number {
  const dist = (p: V) => points ? Math.min(...q.map((v) => Math.hypot(v.x - p.x, v.y - p.y)), ...q.slice(1).map((v, i) => segDist(p, q[i]!, v))) : Math.min(...q.map((_, i) => segDist(p, q[i]!, q[(i + 1) % q.length]!)));
  let bestV = Infinity;
  for (const [a, b] of segs) {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < DOOR_W - 1e-6) continue;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    for (let t = DOOR_W / 2; t <= L - DOOR_W / 2 + 1e-6; t += 0.2) {
      const P0 = { x: a.x + d.x * (t - DOOR_W / 2), y: a.y + d.y * (t - DOOR_W / 2) }, P1 = { x: a.x + d.x * t, y: a.y + d.y * t }, P2 = { x: a.x + d.x * (t + DOOR_W / 2), y: a.y + d.y * (t + DOOR_W / 2) };
      const v = Math.max(dist(P0), dist(P1), dist(P2));
      if (v < bestV) bestV = v;
    }
  }
  return bestV;
}

/**
 * Rechteck hinten im Stellplatz (Ecken 0,1 vorn, 2,3 hinten), längs der Fahrzeugachse, `depth` tief; bei Schrägaufstellung innerhalb
 * des Parallelogramms. null, wenn es nicht hineinpasst.
 */
export function backCell(sp: readonly V[], depth: number): V[] | null {
  return spotStrip(sp, 0, depth);
}

/** Maße eines Stellplatzes: Breite quer und Tiefe längs der Fahrzeugachse */
function spotDims(sp: readonly V[]): { w: number; len: number } | null {
  const ax = { x: sp[3]!.x - sp[0]!.x, y: sp[3]!.y - sp[0]!.y };
  const l = Math.hypot(ax.x, ax.y);
  if (l < 1e-6) return null;
  const a = { x: ax.x / l, y: ax.y / l }, n = { x: -a.y, y: a.x };
  const T = (v: V) => v.x * a.x + v.y * a.y, N = (v: V) => v.x * n.x + v.y * n.y;
  return { w: Math.abs(N(sp[1]!) - N(sp[0]!)), len: Math.min(T(sp[2]!), T(sp[3]!)) - Math.max(T(sp[0]!), T(sp[1]!)) };
}

/** Streifen eines Stellplatzes von `t0` bis `t1` (von hinten gemessen), längs der Fahrzeugachse; null, wenn er nicht hineinpasst */
export function spotStrip(sp: readonly V[], t0: number, t1: number): V[] | null {
  const ax = { x: sp[3]!.x - sp[0]!.x, y: sp[3]!.y - sp[0]!.y };
  const l = Math.hypot(ax.x, ax.y);
  if (l < 1e-6) return null;
  const a = { x: ax.x / l, y: ax.y / l }, n = { x: -a.y, y: a.x };
  const T = (v: V) => v.x * a.x + v.y * a.y, N = (v: V) => v.x * n.x + v.y * n.y;
  const n0 = Math.min(N(sp[0]!), N(sp[1]!)), n1 = Math.max(N(sp[0]!), N(sp[1]!));
  const tb = Math.min(T(sp[2]!), T(sp[3]!)), tf = Math.max(T(sp[0]!), T(sp[1]!));
  // Längsparker (6 m breit) geben kein Abteil her
  if (tb - tf < t1 - 1e-6 || n1 - n0 < CELLAR_W - 1e-6 || n1 - n0 > 2 * CELLAR_W) return null;
  const at = (t: number, k: number): V => ({ x: a.x * t + n.x * k, y: a.y * t + n.y * k });
  return [at(tb - t1, n0), at(tb - t1, n1), at(tb - t0, n1), at(tb - t0, n0)];
}

/**
 * Abteile auf einem Stellplatz (Nutzer 02.12.2026: „viele Stellplätze durch ineffiziente Kellerräume ersetzt“): hinten ein Abteil
 * der Regelgröße quer über die Stellplatzbreite, davor der Gang (1,2 m), vorn ein zweites Abteil bis an die Fahrgasse. Ohne zweite
 * Reihe (zu kurz) nur das hintere.
 */
export function spotCells(sp: readonly V[], front: boolean): V[][] {
  const dm = spotDims(sp);
  if (!dm) return [];
  const dc = Math.max(1.5, Math.ceil((CELLAR_M2 / dm.w) * 20) / 20);
  const back = spotStrip(sp, 0, dc);
  if (!back) return [];
  const fr = front && dm.len >= 2 * dc + AISLE_W - 1e-6 ? spotStrip(sp, dc + AISLE_W, dm.len) : null;
  return fr ? [back, fr] : [back];
}

/** Ecken einer Fläche ohne kurze Versätze (Kanten unter 15 cm) */
function cornersOf(q: readonly V[]): number {
  return q.filter((a, i) => { const b = q[(i + 1) % q.length]!; return Math.hypot(b.x - a.x, b.y - a.y) > 0.15; }).length;
}

/** kleinste Breite einer Fläche (je Kante der größte Abstand der Ecken; das Minimum über die Kanten) */
function widthOf(q: readonly V[]): number {
  return Math.min(...q.map((a, i) => {
    const b = q[(i + 1) % q.length]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.15) return Infinity;
    return Math.max(...q.map((p) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / L));
  }));
}

/** rechtwinkliger Stellplatz (Senkrechtaufstellung) */
const rectSpot = (sp: readonly V[]): boolean => {
  const u = { x: sp[1]!.x - sp[0]!.x, y: sp[1]!.y - sp[0]!.y }, w = { x: sp[3]!.x - sp[0]!.x, y: sp[3]!.y - sp[0]!.y };
  return Math.abs(u.x * w.x + u.y * w.y) / ((Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y)) || 1) < 0.05;
};

/** doppelte und (bis 2 cm) kollineare Ecken entfernen – die Schnitte der Restflächen erzeugen sie */
function simplifyRing(r: Ring): Ring {
  let q = r;
  for (let changed = true; changed && q.length > 3; ) {
    changed = false;
    for (let i = 0; i < q.length && q.length > 3; i++) {
      const a = q[(i + q.length - 1) % q.length]!, b = q[i]!, c = q[(i + 1) % q.length]!;
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const h = L > 1e-9 ? Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / L : 0;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02 || h < 0.02) { q = q.filter((_, j) => j !== i); changed = true; break; }
    }
  }
  return q;
}

/** Punkt auf der Fahrfläche vor dem unteren Ende der Rampe (Ecken 2,3), jenseits der Abfahrt */
function rampFoot(ramp: V[], aisle: number): P {
  const a = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, b = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return [b.x + ((b.x - a.x) / l) * (aisle + 0.5), b.y + ((b.y - a.y) / l) * (aisle + 0.5)];
}

/** Garagenkern, der dem Raum am nächsten liegt */
function nearestCore(ring: Ring, K: Ring[]): Ring | null {
  const c = centroidOf(ring);
  let best: Ring | null = null, bd = Infinity;
  for (const k of K) {
    const d = Math.min(...k.map((_, i) => segDist(toV(c), toV(k[i]!), toV(k[(i + 1) % k.length]!))));
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}

/** Raumgraph aus den Räumen eines Gebäudes und seinen Treppenräumen in der Garage (BasementGraph) */
function graphOf(rooms: readonly BasementRoom[], cores: readonly number[]): BasementGraph {
  const nodes: BasementGraph['nodes'] = [{ id: 'garage', kind: 'garage' }, ...cores.map((ci) => ({ id: `core:${ci}`, kind: 'core' as const, core: ci }))];
  const edges: BasementGraph['edges'] = [];
  const encl = rooms.map((r, i) => ({ r, i })).filter((x) => x.r.kind === 'cellarRoom');
  const door = (r: BasementRoom, to: BasementDoor['to']) => r.doors?.find((d) => d.to === to)?.at;
  const edge = (a: string, b: string, at: [P, P] | undefined) => edges.push({ a, b, kind: 'door', ...(at ? { at } : {}) });
  rooms.forEach((r, i) => {
    const id = `room:${i}`;
    nodes.push({ id, kind: r.kind, room: i });
    if (r.kind === 'airlock') {
      // Schleuse: eine Tür zu ihrem Treppenraum, eine zur Garage
      if (r.core !== undefined && cores.includes(r.core)) edge(`core:${r.core}`, id, door(r, 'core'));
      edge(id, 'garage', door(r, 'garage'));
    } else if (r.kind === 'cellar') {
      const c = centroidOf(r.ring);
      const e = encl.find((x) => pointInRing(c, x.r.ring));
      const g = door(r, 'garage');
      edge(id, e && !g ? `room:${e.i}` : 'garage', g ?? door(r, 'aisle'));
    } else if (r.kind === 'cellarRoom') {
      // Kellerflur vom Podest bzw. von der Schleuse des Treppenraums
      const kd = door(r, 'core'), ad = door(r, 'airlock');
      if (kd && r.core !== undefined && cores.includes(r.core)) edge(`core:${r.core}`, id, kd);
      else if (ad) {
        const ai = rooms.findIndex((x) => x.kind === 'airlock' && x.core === r.core);
        if (ai >= 0) edge(`room:${ai}`, id, ad);
      } else if (door(r, 'garage')) edge(id, 'garage', door(r, 'garage'));
    } else if (r.kind !== 'installation' && r.kind !== 'storage') edge(id, 'garage', door(r, 'garage'));
  });
  return { nodes, edges };
}

function segDist(p: V, a: V, b: V): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** liegt das Viereck q (bis auf 2 cm) in der Fläche? */
function polygonInsideRing(q: V[], ring: V[]): boolean {
  const r: Ring = ring.map((v) => [v.x, v.y]);
  const c = { x: q.reduce((s0, v) => s0 + v.x, 0) / q.length, y: q.reduce((s0, v) => s0 + v.y, 0) / q.length };
  return q.every((v) => {
    const l = Math.hypot(c.x - v.x, c.y - v.y) || 1;
    return pointInRing([v.x + ((c.x - v.x) / l) * 0.03, v.y + ((c.y - v.y) / l) * 0.03], r);
  });
}

/** tiefere UG (Nutzer 03.12.2026): Plätze bis an die Außenwand gezeichnet wie im 1. UG – Anzahl und Lage bleiben */
function restToWalls(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, rest: GarageLayout): GarageLayout {
  if (!rest.spots.length || outline.length < 3) return rest;
  const rz = ramp && ramp.length === 4 ? [ramp, rampZones(ramp, Math.max(props.aisleWidth ?? 6.5, 5.5)).occupied] : [];
  const ext = spotsToWalls(rest.spots, ccwV(outline), [...cores, ...(rest.drives ?? []), ...rz]);
  return ext.every((s0, i) => s0 === rest.spots[i]) ? rest : { ...rest, spots: ext };
}

export interface GarageLevels {
  /** Layout des 1. UG ohne die Nebenraumzone der Gebäude darüber (Weltkoordinaten) */
  first: GarageLayout;
  /** Layout der tieferen UG (Weltkoordinaten) */
  rest: GarageLayout;
  levels: number;
  /** Stellplätze aller Ebenen */
  spots: number;
  /** Plätze, die im 1. UG gegenüber dem vollen Layout entfallen */
  displaced: number;
  /** Nebenräume im 1. UG (Weltkoordinaten, konvexe Rechtecke) */
  obstacles: V[][];
}

/**
 * Die Tiefgarage eines vom Generator geplanten Parkobjekts je Ebene: das 1. UG mit der Nebenraumzone der Gebäude darüber
 * als Hindernis, tiefere UG voll. Ohne Gebäude mit Untergeschoss darüber sind beide Layouts gleich. null ohne Garagenplanung.
 */
export function garageLevels(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): GarageLevels | null {
  const pr = p.properties;
  if (p.footprint.type !== 'polygon' || !pr.garage || pr.type === 'ground-parking') return null;
  const tw = worldOf(p);
  const outline = p.footprint.polygon.map(tw);
  const cores = garageCoresOf(p, objects, meshesOf);
  const ramp = pr.garage.ramp ? pr.garage.ramp.map(tw) : null;
  const props = garagePropsOf(pr);
  const levels = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
  const gr = isUndergroundGarage(p) ? garageRooms(p, objects, meshesOf) : null;
  const rest = gr ? gr.rest : restToWalls(outline, cores, ramp, props, garageLayout(outline, cores, ramp, props));
  const first = gr ? gr.first : rest;
  const obstacles: V[][] = gr ? gr.obstacles : [];
  return { first, rest, levels, spots: first.spots.length + rest.spots.length * (levels - 1), displaced: rest.spots.length - first.spots.length, obstacles };
}
