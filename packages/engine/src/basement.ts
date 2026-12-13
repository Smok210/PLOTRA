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
import { ACCESSIBLE_W, placeAccessible, accessibleCount, partyWalls, transferWalls, type TransferReport } from './garageColumns.js';
import { aisleDir, bendObstacles, convexOverlap, drivesToWalls, GARAGE_PARALLEL, rampSweep, rampTurnBodies, rampTurnClear, rampTurnStarts, fullAisleOf, garageDeadEnds, garageFarReach, trimDeadEnds, garageFrame, garageLayout, garageSizeProps, spotSideGaps, rampZones, reachableWith, spotsToWalls, type GarageLayout, type GarageProps } from './garage.js';
import type { Block, Building, Footprint, MeshData, Parking, Point2 } from './types.js';
import { HOCHHAUS_ABOVE_M } from './coreDepth.js';
import { offsetPolyline, pointInPolygon, polygonInside, rotate } from './geometry.js';
import { footprintOutline } from './stack.js';
import { cellArea, cellAt, cellMid, cellsPolygon, clipOp, Cls, mpOf, neighbours, outerRings, planZones, rectBlocks, ZONE_MIN_M2 } from './garageZone.js';

export type P = [number, number];
export type Ring = P[];
type V = Point2;

// ---------------- Umrisse aus den meshDatas (auch vom Grundrissschritt der App genutzt) ----------------

/** kleinster Bandrest neben der Abfahrt, der Nebenraum bleibt, m² */
const CUT_REST_M2 = 50;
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

/** Umrisse der Wohnungen im untersten Wohngeschoss (gebäudelokal) – für die Trennwände über der Garage (Dok. 116 Stufe E) */
export function lowestUnitRings(meshes: readonly MeshData[] | undefined): Ring[] {
  if (!meshes) return [];
  const md = (meshes as unknown as MD[]).filter((m) => m.mesh?.positions?.length && m.properties.type === 'apartment');
  if (!md.length) return [];
  const f0 = Math.min(...md.map((m) => m.properties.floorIndex ?? 0));
  const by = new Map<string, P[][]>();
  for (const m of md) {
    if ((m.properties.floorIndex ?? 0) !== f0) continue;
    const k = `${m.properties.blockIndex}:${m.properties.unitIndex}`;
    let l = by.get(k);
    if (!l) by.set(k, (l = []));
    l.push(...bottomTriangles(m.mesh.positions, m.mesh.indices));
  }
  return [...by.values()].map((tr) => boundaryRings(tr).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)))[0]).filter((r): r is Ring => !!r && r.length >= 3);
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

export type BasementRoomKind = 'cellar' | 'cellarRoom' | 'corridor' | 'utility' | 'technical' | 'bike' | 'waste' | 'storage' | 'installation' | 'ancillary' | HighRiseRoomKind;
/** Bedarf an Nebenraumfläche eines Hauses (m²) und die Fläche seiner Nebenräume in der Tiefgarage (Nutzer 08.12.2026: gemeldet, nicht geplant) */
export interface AncillaryDemand {
  /** Technik und Hausanschluss (beim Hochhaus mit Sprinkler, Löschwasser, Sicherheitsstrom, Druckbelüftung) */
  technicalM2: number;
  /** Kellerabteile je 2 × 2 m */
  cellarM2: number;
  /** Fahrradplätze */
  bikeM2: number;
  needM2: number;
  /** Fläche der Nebenräume des Hauses */
  areaM2: number;
}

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
  /** Nebenraumbedarf gegen Fläche der Nebenräume (nur mit Tiefgarage) */
  demand?: AncillaryDemand;
}

const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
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
    // Die Verschneidung scheitert an deckungsgleichen Kanten (Garagenwand = Außenwand des Hauses, auf 1 mm gerundet). Ein Fehler
    // hieße sonst „keine Garage unter dem Haus“ – das Haus verlöre Tiefgarage und Schleusen. Mit einem Versatz weit unter der
    // Rundung noch einmal.
    for (const e of [1.3e-4, -2.1e-4, 5.7e-4]) {
      try {
        return multiArea(polygonClipping.intersection(a as MultiPolygon, b.map((r) => r.map(([x, y]) => [x + e, y + e * 0.61] as [number, number])) as Polygon));
      } catch {
        /* nächster Versatz */
      }
    }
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
      ? { rooms: mine.rooms.map((r) => ({ ...r, ring: ccw(r.ring.map((q) => inv(toV(q)))), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: [inv(toV(d.at[0])), inv(toV(d.at[1]))] as [P, P] })) } : {}) })), cellars: mine.cellars, bikes: mine.bikes, technical: mine.technical, ...(mine.highRise ? { highRise: mine.highRise } : {}), ...(mine.airlocks ? { airlocks: mine.airlocks } : {}), ...(mine.demand ? { demand: mine.demand } : {}), ...(mine.graph ? { graph: { ...mine.graph, edges: mine.graph.edges.map((e) => (e.at ? { ...e, at: [inv(toV(e.at[0])), inv(toV(e.at[1]))] as [P, P] } : e)) } } : {}) }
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
/** Abstand (m) der Anschläge zweier Türen derselben Schleuse: die Türblätter (je ein Kreis mit Türbreite) treffen sich nicht */
const SWING_GAP = 2 * DOOR_W + 0.05;
/** Abstand (m) der Tür zur Garage von der Tür zum Treppenraum in der Sicherheitsschleuse, Türmitte zu Türmitte (Garagenverordnungen
 *  der Länder nach M-GarVO, z. B. § 13 BbgGStV: „mindestens 3 m“; Nutzer 09.12.2026) */
export const AIRLOCK_DOOR_DIST = 3.0;
/** Breite (m) der Schleuse als Streifen an der ganzen Kante des Treppenkerns (Nutzer 09.12.2026) */
export const AIRLOCK_STRIP_W = 1.5;
/** kleinster Nebenraum (m²): kleinere Reste bleiben Garagenboden (Nutzer 09.12.2026: nicht jede Restfläche füllen) */
const ANC_MIN_M2 = 10;
/** Zone außerhalb der Häuser bleibt Nebenraum bis zu diesem Abstand (m) von einem Kern */
const BAND_CORE_M = 3.2;
/** schmaler als dies (m) ist eine Zone außerhalb der Gebäude Restfläche (Garagenboden) */
const BAND_MIN_M = 3.0;
/** so viele Stellplätze nebeneinander unter einem Gebäude weichen dem Band (Nutzer 09.12.2026) */
const BAND_STRAY = 4;
/** … wenn einer davon so nah (m) an einem Kern liegt */
const BAND_STRAY_CORE_M = 6;
/** … und keiner näher (m) an Rampe und Abfahrt */
const BAND_RAMP_M = 8;
/** Müllraum im UG: höchstens so weit (m) vom Rampenfuß, sonst im Erdgeschoss (ANNAHME) */
const WASTE_REACH = 15;
/** kleinste Restfläche, die ein Raum wird */
const ROOM_MIN_M2 = 3;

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
  /** Zonen des 1. UG (Weltkoordinaten): Nebenraumzone je zusammenhängender Fläche, Fahrfläche, Abfahrt der Rampe – für Zeichnung und Prüfung */
  zones?: { zones: V[][]; floor: V[][]; mouth: V[] | null; reach?: V[][] };
  /** Zonenstücke ohne Zugang (m² je Stück), die Garagenboden blieben – weder Gang noch Schleuse oder Podest erreichte sie */
  orphanZones?: number[];
  /** schmale Restflächen vor der Fassadenflucht (Garagenboden; im Plan blass wie die Stellplätze, Nutzer 09.12.2026) */
  rests?: [number, number][][];
  /** Abfangungen: Trennwände der Häuser darüber ohne Stützenachse (Dok. 116 Stufe E), nur mit Stützenraster */
  transfer?: TransferReport;
  byBuilding: Map<string, { rooms: GarageRoom[]; cellars: { needed: number; placed: number }; bikes: { spaces: number; placed: number }; technical: boolean; highRise?: HighRiseBasement; airlocks?: { needed: number; placed: number }; graph?: BasementGraph; demand?: AncillaryDemand }>;
}

const roomsMemo = new WeakMap<object, { key: string; value: GarageRooms }>();
/**
 * Dieselbe Garage über Aufrufe hinweg (Performance 09.12.2026): beim Speichern kommen die Objekte jedes Mal neu eingelesen an, der
 * Merkspeicher je Objekt griff dann nie. Der Schlüssel ist derselbe Inhaltsschlüssel wie oben (Umriss, Kerne, Rampe, Eigenschaften,
 * Häuser darüber, Fahrradschlüssel) – ändert sich etwas anderes im Projekt, rechnet die Garage nicht neu.
 */
const roomsByKey = new Map<string, GarageRooms>();
const ROOMS_KEEP = 24;

/**
 * Garagenrechnung außerhalb des Aufrufers (Nutzer 11.12.2026: „Alles laggt extrem“ – 6–18 s im Hauptthread des Browsers): fehlt das
 * Ergebnis im Merkspeicher, fragt die Engine zuerst den Haken. Liefert er einen Platzhalter, gilt der als vorläufig (isPendingGarage) und
 * wird nicht gemerkt; das fertige Ergebnis legt der Aufrufer mit primeGarageRooms unter demselben Schlüssel ab. Ohne Haken (Server,
 * Tests, Worker) rechnet die Engine wie bisher selbst.
 */
export type GarageRoomsMiss = (key: string, p: Parking, objects: readonly { type: string }[]) => GarageRooms | null;
let roomsMiss: GarageRoomsMiss | null = null;
export function setGarageRoomsMiss(h: GarageRoomsMiss | null): void {
  roomsMiss = h;
}
/** fertiges Ergebnis (z. B. aus einem Worker) unter seinem Schlüssel merken */
export function primeGarageRooms(key: string, value: GarageRooms): void {
  roomsByKey.delete(key);
  roomsByKey.set(key, value);
  while (roomsByKey.size > ROOMS_KEEP) roomsByKey.delete(roomsByKey.keys().next().value!);
}
const pendingRooms = new WeakSet<object>();
/** vorläufiges Ergebnis (Platzhalter, während die Garage anderswo rechnet) */
export const isPendingGarage = (v: object | null | undefined): boolean => !!v && pendingRooms.has(v);
/** leeres Ergebnis (Platzhalter) */
export function emptyGarageRooms(): GarageRooms {
  const empty: GarageLayout = { spots: [], perimeterLines: [], rampZones: null };
  return { rest: empty, first: empty, rooms: [], obstacles: [], displaced: 0, byBuilding: new Map() };
}

/** Eigenschaften der Garage, mit denen Layout, Statistik und Plan rechnen (auch die gewählte Aufstellung) */
export const garagePropsOf = (pr: Parking['properties']): GarageProps => ({ ...garageSizeProps(pr), arrangement: pr.garage?.arrangement ?? null, land: pr.garage?.land ?? null, hint: pr.garage?.hint ?? null, maxSpotsPerRow: (pr as { maxSpotsPerRow?: number | null }).maxSpotsPerRow ?? null, spotAngle: pr.garage?.angle ?? null });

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
  // Runde für Runde statt rekursiv (Performance 11.12.2026: die Rekursion hielt alle Runden samt Rastern zugleich im Speicher – in Fall 11
  // des Korpus 13 Runden, ~2 GB, die Speicherbereinigung fraß zwei Drittel der Zeit). Eine Runde gibt Plätze ab (`take`), die nächste
  // plant mit ihnen neu; danach wird rückwärts entschieden wie zuvor in der Rekursion: die Runde übernimmt das Ergebnis der tieferen,
  // wenn es besser ist (acceptDeeper), sonst bleibt ihr eigenes
  const chain: { value: GarageRooms; out: RoomsStep }[] = [];
  let giveUp: V[][] = [];
  for (;;) {
    const out: RoomsStep = {};
    const value = garageRoomsWith(p, objects, meshesOf, giveUp, out);
    chain.push({ value, out });
    if (!out.take) break;
    giveUp = [...giveUp, ...out.take];
  }
  let fin = chain[chain.length - 1]!.value;
  for (let i = chain.length - 2; i >= 0; i--) {
    const c = chain[i]!;
    if (!acceptDeeper(c.out.ctx!, c.value, fin)) fin = c.value;
  }
  // wie done() der ersten Runde: das Ergebnis ohne abgegebene Plätze gemerkt
  const k0 = chain[0]!.out.key;
  if (chain.length > 1 && k0 !== undefined) {
    roomsMemo.set(p, { key: k0, value: fin });
    roomsByKey.set(k0, fin);
    while (roomsByKey.size > ROOMS_KEEP) roomsByKey.delete(roomsByKey.keys().next().value!);
  }
  return fin;
}

/** Fortsetzung einer Runde von garageRoomsWith: abzugebende Plätze, Schlüssel der ersten Runde und was acceptDeeper braucht */
interface RoomsStep {
  take?: V[][];
  key?: string;
  ctx?: { houses: string[]; outline: V[]; cores: V[][]; ramp: V[] | null; props: GarageProps };
}

/** übernimmt eine Runde das Ergebnis `next` der tieferen statt ihres eigenen `result`? (Regel unverändert aus der Rekursion) */
function acceptDeeper(c: NonNullable<RoomsStep['ctx']>, result: GarageRooms, next: GarageRooms): boolean {
  const byBuilding = result.byBuilding;
  const unmet = (r: GarageRooms) => c.houses.reduce((s0, id) => { const d = r.byBuilding.get(id)?.demand; return s0 + (d ? Math.max(0, d.needM2 - d.areaM2) : 0); }, 0);
  // nur, wenn ein Haus dadurch mehr Fläche bekommt (sonst bleiben die Plätze)
  const gain = c.houses.some((id) => (next.byBuilding.get(id)?.demand?.areaM2 ?? 0) > (byBuilding.get(id)?.demand?.areaM2 ?? 0) + 1 && (byBuilding.get(id)?.demand?.areaM2 ?? 0) < (byBuilding.get(id)?.demand?.needM2 ?? 0));
  const worse = c.houses.some((id) => (next.byBuilding.get(id)?.airlocks?.placed ?? 0) < (byBuilding.get(id)?.airlocks?.placed ?? 0))
    // … und der ungedeckte Bedarf aller Häuser sinkt (09.12.2026: ein Haus gewann, das andere fiel dabei auf 0 m²)
    || unmet(next) >= unmet(result) - 1;
  // … und keine Sackgasse wird zu lang (Prüfstand: Plätze hinter DEAD_END_MAX_M)
  const far = (r: GarageRooms) => garageDeadEnds(c.outline, c.cores, c.ramp, c.props, r.first, r.obstacles).far;
  return gain && !worse && far(next) <= far(result);
}

/**
 * `giveUp`: Stellplätze (Welt), die der Zone weichen, weil ein Haus seinen Bedarf an Nebenräumen sonst nicht deckt (intern). Sollen
 * weitere weichen, steht das in `out` (garageRooms rechnet die nächste Runde)
 */
function garageRoomsWith(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf, giveUp: V[][], out: RoomsStep): GarageRooms {
  const pr = p.properties;
  const tw = worldOf(p);
  const outline = (p.footprint.type === 'polygon' ? p.footprint.polygon : []).map(tw);
  const cores = garageCoresOf(p, objects, meshesOf);
  const ramp = pr.garage?.ramp ? pr.garage.ramp.map(tw) : null;
  // gebogene Rampe: der Bogen ist ein Hindernis der Aufstellung (Nutzer 13.12.2026)
  const bendObs = bendObstacles({ ramp, rampBend: pr.garage?.rampBend ? pr.garage.rampBend.map(tw) : null });
  const props = garagePropsOf(pr);
  // Gebäude über dieser Garage: Einheiten und Kerne (Welt)
  // planN: die ersten planN Kerne sind Treppenräume aus dem Grundriss, die übrigen Kerne von Abschnitten ohne Grundriss (0: keine
  // Treppenräume aus dem Grundriss gespeichert, die Podestkanten gelten für alle Kerne)
  const houses: { id: string; units: number; cellars: number; cores: P[]; planN: number; hr: { route: 'A' | 'B' | 'C' } | null; landing: [V, V][]; foot: V[] }[] = [];
  for (const b of objects as Building[]) {
    if (b.type !== 'building' || b.detailing.type !== 'detailed' || houses.some((h) => h.id === b.id)) continue; // der Generator reicht Gebäude doppelt herein
    const base = withPlanCores(b, basementBase(meshesOf(b)));
    if (!base || !garagesUnder(b, base.outline, objects).some((g) => g.o.id === p.id)) continue;
    const w = worldOf(b);
    houses.push({ id: b.id, units: base.units, cellars: cellarUnitsOf(b, base.units), cores: base.cores.map((c) => { const q = w(toV(centroidOf(c))); return [q.x, q.y] as P; }), planN: planCoresOf(b).length, hr: highRiseOf(b), landing: landingEdgesOf(b).map(([a, c]) => [w(toV(a)), w(toV(c))] as [V, V]), foot: base.outline[0]!.map((q) => w(toV(q))) });
  }
  // Grundflächen aller Gebäude über der Garage (Nebenraumband, siehe unten)
  const gx = outline.map((v) => v.x), gy = outline.map((v) => v.y);
  const feetP: P[][] = [];
  const bldsB: { fp: Footprint; w: (p: V) => V }[] = [];
  // jedes Gebäude einmal (wie `houses` oben: der Generator reicht Gebäude doppelt herein). Sonst unterschied sich der Schlüssel von dem
  // der Statistik, die dieselbe Garage ohne Doppelte abfragt, und die Nebenraumplanung lief ein zweites Mal (Messung 13.12.2026: 2 s)
  const feetIds = new Set<string>();
  for (const b of objects as Building[]) {
    if (b.type !== 'building' || !b.footprint) continue;
    if (b.id !== undefined) { if (feetIds.has(b.id)) continue; feetIds.add(b.id); }
    const w = worldOf(b);
    const f = footprintOutline(b.footprint).map((q) => w(q));
    if (f.length < 3 || Math.max(...f.map((v) => v.x)) < Math.min(...gx) || Math.min(...f.map((v) => v.x)) > Math.max(...gx) || Math.max(...f.map((v) => v.y)) < Math.min(...gy) || Math.min(...f.map((v) => v.y)) > Math.max(...gy)) continue;
    feetP.push(f.map((v) => [v.x, v.y] as P));
    bldsB.push({ fp: b.footprint, w });
  }
  // Geschosse und Stellplatzbedarf bestimmen, wie viele Plätze im 1. UG bleiben müssen (minFirst unten) – gehören in den Schlüssel
  const key = JSON.stringify([outline, cores, ramp, bendObs, props, houses, feetP, bikesPerUnitOf(objects as never), pr.numberOfStoreys ?? 1, pr.requiredSpots ?? null]);
  const memo = roomsMemo.get(p);
  if (!giveUp.length && memo?.key === key) return memo.value;
  const known = giveUp.length ? undefined : roomsByKey.get(key);
  if (known) {
    roomsByKey.delete(key);
    roomsByKey.set(key, known); // zuletzt benutzt nach hinten
    roomsMemo.set(p, { key, value: known });
    return known;
  }
  if (!giveUp.length && roomsMiss && meshesOf === storedMeshes) {
    const ph = roomsMiss(key, p, objects);
    if (ph) {
      pendingRooms.add(ph);
      return ph;
    }
  }

  const rest = garageLayout(outline, cores, ramp, props, bendObs);
  // 1. UG: Stellplätze um das Nebenraumband (bandOf) geplant – keiner liegt unter dem Band; reicht die Zahl nicht, bleibt das volle Layout
  let bandM = bandOf(outline, cores, bldsB, ramp, Math.max(props.aisleWidth ?? 6.5, 5.5));
  let lay1 = rest;
  let Q1: V[] | null = null;
  /** Schleppkurve, der das Nebenraumband nachgab (zum Weglassen angeschnittener Räume an der Kurve) */
  let bandSweep: MultiPolygon | null = null;
  if (bandM.length) {
    const lvB = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
    const minB = pr.requiredSpots != null ? Math.max(0, Math.ceil(pr.requiredSpots - rest.spots.length * (lvB - 1))) : Math.ceil(rest.spots.length * (1 - CELLAR_SPOT_SHARE));
    // Stellplätze im Garagenumriss ohne das Band (das Stück mit der Rampe, ohne Rampe das größte)
    let searchLane: ((bm: MultiPolygon, fr: number | null) => MultiPolygon | null) | null = null;
    let shareOf: ((bm: MultiPolygon, fr: number | null) => number) | null = null;
    try {
      const R3b = (x: number) => Math.round(x * 1000) / 1000;
      const mpb = (r: readonly V[]): MultiPolygon => [[closeRing(ccw(r.map((v) => [R3b(v.x), R3b(v.y)] as P)))]];
      const yardOf = () => polygonClipping.difference(mpb(outline), bandM).map((pg) => ccwV(simplifyRing(openRing(pg[0]!)).map(toV)));
      const aG = Math.abs(ringArea(outline.map(toP)));
      const areaV = (q: V[]) => Math.abs(ringArea(q.map(toP)));
      // Hofstück der Rampe: das mit der Mündung (die Rampe selbst darf über den Umriss hinaus reichen)
      const mouthPt = ramp && ramp.length === 4 ? (() => { const m = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 }, b0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, L0 = Math.hypot(m.x - b0.x, m.y - b0.y) || 1; return { x: m.x + ((m.x - b0.x) / L0) * 0.5, y: m.y + ((m.y - b0.y) / L0) * 0.5 }; })() : null;
      const rampPiece = (ys: V[][]) => (mouthPt ? ys.find((q) => pointInRing([mouthPt.x, mouthPt.y], q.map(toP))) : undefined);
      let yard = yardOf();
      // trennt das Band die Rampe vom größten Hofstück (Rampe unter einem Haus, Ringbau), führt eine Gasse in Gassenbreite von der
      // Mündung durch das Band (Rampenrichtung oder quer, die kürzeste)
      if (ramp && ramp.length === 4) {
        const e0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, e1 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
        const L = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1, u = { x: (e1.x - e0.x) / L, y: (e1.y - e0.y) / L }, nn = { x: -u.y, y: u.x };
        const hw0 = Math.max(Math.hypot(ramp[1]!.x - ramp[0]!.x, ramp[1]!.y - ramp[0]!.y), Math.max(props.aisleWidth ?? 6.5, 5.5)) / 2;
        // befahrbar verbunden: der Hof, um knapp eine halbe Gasse erodiert, hängt in einem Stück an der Mündung – in den Achsen der Rampe
        // und im Raster der Belegung (die Fahrprüfung misst im Raster; schräg dazu ist ein Durchgang schmaler)
        const hA = 0.45 * Math.max(props.aisleWidth ?? 6.5, 5.5);
        const probe = { x: e1.x + u.x * (hA + 0.3), y: e1.y + u.y * (hA + 0.3) };
        const axesOf = (fr: number | null): [V, V][] => (fr == null ? [[u, nn]] : [[u, nn], [rotate({ x: 1, y: 0 }, fr), rotate({ x: 0, y: 1 }, fr)]]);
        const reachShare = (bm: MultiPolygon, fr: number | null): number => {
          const yd = polygonClipping.difference(mpb(outline), bm, ...cores.map(mpb));
          let worst = 1;
          for (const [du, dv] of axesOf(fr)) {
            // etwas mehr als die halbe Gasse: ein Durchgang genau an der Grenze bleibt sonst als Faden ohne Breite verbunden
            const er = erodeAx(yd, hA + 0.25, du, dv);
            let tot = 0, hit = 0;
            for (const pg of er) {
              const a = Math.abs(ringArea(openRing(pg[0]!)));
              tot += a;
              if (pointInRing([probe.x, probe.y], openRing(pg[0]!)) || segDistMin(probe, openRing(pg[0]!).map(toV)) < hA) hit += a;
            }
            worst = Math.min(worst, tot > 0 ? hit / tot : 1);
          }
          return worst;
        };
        const rwM = Math.hypot(ramp[3]!.x - ramp[2]!.x, ramp[3]!.y - ramp[2]!.y);
        // schräg zum Raster braucht das Auto (Quadrat im Raster) mehr Breite; `off` verschiebt die Gasse quer (bündig mit einer Rampenkante)
        const hwOf = (d: V, fr: number | null) => {
          if (fr == null) return hw0;
          const gu = rotate({ x: 1, y: 0 }, fr), gv = rotate({ x: 0, y: 1 }, fr);
          return Math.max(hw0, hA * (Math.abs(d.x * gu.x + d.y * gu.y) + Math.abs(d.x * gv.x + d.y * gv.y)) + 0.3);
        };
        const laneAt = (d: V, k: number, hw: number, off: number): V[] => {
          const t = { x: -d.y, y: d.x };
          const c = { x: e1.x + t.x * off, y: e1.y + t.y * off };
          return [{ x: c.x + t.x * hw, y: c.y + t.y * hw }, { x: c.x - t.x * hw, y: c.y - t.y * hw }, { x: c.x - t.x * hw + d.x * k, y: c.y - t.y * hw + d.y * k }, { x: c.x + t.x * hw + d.x * k, y: c.y + t.y * hw + d.y * k }];
        };
        // Reste, die der Schnitt an der Gasse übrig lässt (unter CUT_REST_M2), werden Garagenboden statt eines verwinkelten Raums
        const cut = (bm: MultiPolygon, lane: V[]) => {
          const big = mpb(lane.map((v, i) => { const c = lane.reduce((a, w) => ({ x: a.x + w.x / 4, y: a.y + w.y / 4 }), { x: 0, y: 0 }), d = Math.hypot(v.x - c.x, v.y - c.y) || 1; void i; return { x: v.x + ((v.x - c.x) / d) * 0.2, y: v.y + ((v.y - c.y) / d) * 0.2 }; }));
          return polygonClipping.difference(bm, mpb(lane)).filter((pg) => {
            const a = Math.abs(ringArea(openRing(pg[0]!)));
            if (a <= 4) return false;
            if (!polygonClipping.intersection([pg], big).length) return true;
            const net = a - cores.reduce((t, K) => t + polygonClipping.intersection([pg], mpb(K)).reduce((u2, q) => u2 + Math.abs(ringArea(openRing(q[0]!))), 0), 0);
            return net >= CUT_REST_M2;
          });
        };
        const hitsCore = (ln: V[]) => cores.some((K) => polygonClipping.intersection(mpb(K), mpb(ln)).some((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 0.05));
        // geradeaus zuerst (dort liegt die Wendefläche der Rampe; mittig oder bündig mit einer Rampenkante), dann quer; nie durch einen Kern
        const laneSearch = (bm0: MultiPolygon, fr: number | null): MultiPolygon | null => {
          for (const d of [u, nn, { x: -nn.x, y: -nn.y }]) {
            const hw = hwOf(d, fr), sh = d === u ? Math.max(0, hw - rwM / 2) : 0;
            for (const off of sh > 0.05 ? [0, sh, -sh] : [0])
              for (let k = 6; k <= 40; k += 3) {
                const ln = laneAt(d, k, hw, off);
                if (hitsCore(ln)) break;
                const b2 = cut(bm0, ln);
                if (reachShare(b2, fr) >= 0.85) return b2;
              }
          }
          return null;
        };
        // vor der Mündung bleibt immer eine Abfahrt in Gassenbreite frei (2 × Gasse lang), mittig wie bündig mit einer Rampenkante
        // (Prüfung ug.rampMouth: Gassenbreite über der Mündung in einer der drei Lagen), mit Spiel für ein schräg zum Raster fahrendes Auto
        {
          const wA = Math.max(rwM, props.aisleWidth ?? 6.5), hw2 = wA / 2 + Math.max(0, wA - rwM) / 2 + 0.9;
          const k0 = 2 * Math.max(props.aisleWidth ?? 6.5, 5.5);
          bandM = cut(bandM, laneAt(u, k0, hw2, 0));
          // Schleppkurve hinter der Abfahrt (Nutzer 09.12.2026: „Wenderadien vor der Rampe bedenken“, Vorbild Spacio): ein Pkw muss aus der
          // Mündung um 90° abbiegen können – die Richtung und der Kurvenbeginn, die am wenigsten Band kosten, ohne Kern und Außenwand;
          // was der Fahrzeugkörper überstreicht, wird Garagenboden statt Nebenraum
          try {
            const inOl = (q: V) => pointInRing([q.x, q.y], outline.map(toP)) || pointInRing([q.x, q.y], ramp.map(toP));
            let best: { mp: MultiPolygon; cost: number } | null = null;
            for (const s0 of rampTurnStarts(props.aisleWidth ?? 6.5))
              for (const sg of [1, -1] as const) {
                const bs = rampTurnBodies(ramp, sg, s0, 0.3);
                if (!bs.length || !bs.every((q) => q.every(inOl)) || bs.some((q) => cores.some((K) => convexOverlap(q, K, 0.02)))) continue;
                const mp = rampSweep(bs);
                if (!mp) continue;
                const cost = polygonClipping.intersection(bandM, mp).reduce((t, pg) => t + Math.abs(ringArea(openRing(pg[0]!))), 0);
                if (!best || cost + 0.3 * s0 < best.cost - 0.01) best = { mp, cost: cost + 0.3 * s0 };
              }
            if (best) bandSweep = best.mp;
            if (best && best.cost > 0.5) {
              bandM = polygonClipping.difference(bandM, best.mp).filter((pg) => {
                const a2 = Math.abs(ringArea(openRing(pg[0]!)));
                if (a2 <= 4) return false;
                // Stücke an der Schleppkurve unter SWEEP_DROP_M2 (ohne Kerne) werden ganz Garagenboden statt angeschnittener Räume (Nutzer
                // 10.12.2026: „bei dem U einfach die Nebenräume an der Rampe weg“)
                const touch = openRing(pg[0]!).some((v) => best!.mp.some((q) => segDistMin(toV(v), openRing(q[0]!).map(toV)) < 0.2));
                if (!touch) return true;
                const net = a2 - cores.reduce((t, K) => t + polygonClipping.intersection([pg], mpb(K)).reduce((u2, q) => u2 + Math.abs(ringArea(openRing(q[0]!))), 0), 0);
                return net >= Math.max(CUT_REST_M2, SWEEP_DROP_M2);
              });
            }
          } catch {
            /* Schnitt gescheitert: Band wie bisher */
          }
        }
        if (reachShare(bandM, null) < 0.85) bandM = laneSearch(bandM, null) ?? bandM;
        yard = yardOf();
        searchLane = laneSearch;
        shareOf = reachShare;
      }
      const layQ = (): { l: GarageLayout; Q: V[] } | null => {
        const Q = (ramp && ramp.length === 4 ? rampPiece(yard) : null) ?? [...yard].sort((a, b) => areaV(b) - areaV(a))[0];
        if (!Q) return null;
        const inQ = (K: V[]) => K.every((v) => pointInRing([v.x, v.y], Q.map(toP)) || segDistMin(v, Q) < 0.05);
        return { l: garageLayout(Q, cores.filter(inQ), ramp, props, bendObs), Q };
      };
      const okL = (l: GarageLayout) => l.spots.length >= 0.6 * Math.min(minB, rest.spots.length);
      let r1 = layQ();
      // zweiter Gang im Raster der Belegung: ist die Mündung dort nicht in Fahrzeugbreite mit dem Hof verbunden, wird die Abfahrt
      // verbreitert/verlängert und der Hof neu belegt
      if (r1 && okL(r1.l) && searchLane && shareOf && r1.l.frame != null && shareOf(bandM, r1.l.frame) < 0.85) {
        const b2 = searchLane(bandM, r1.l.frame);
        if (b2) {
          const keep = bandM;
          bandM = b2;
          yard = yardOf();
          const r2 = layQ();
          if (r2 && okL(r2.l)) r1 = r2;
          else { bandM = keep; yard = yardOf(); }
        }
      }
      // Stellplätze zwischen den Kernen (Nutzer 09.12.2026, Skizze U-Hof: „zwischen den Kernen können auch Stellplätze liegen“): an der
      // Hofseite des Bands (Streifen von der Kerntiefe eine Platztiefe nach außen, nicht an Kernen und Rampe) senkrechte Plätze mit der
      // Front zum Hof, wo davor eine Gasse frei ist; der Rest des Streifens bleibt Nebenraum
      // nur wo das Band mehr als die Hälfte der Plätze kostet (enge Höfe); ein Hof mit gedecktem, ruhigem Raster bleibt
      if (r1 && okL(r1.l) && bandM.length && r1.l.spots.length < 0.5 * rest.spots.length) {
        try {
          const sw = props.spotWidth ?? 2.5, sd = props.spotDepth ?? 5, aisleP = props.aisleWidth ?? 6.5;
          const rnd = (m: MultiPolygon): MultiPolygon => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R3b(x), R3b(y)] as P)));
          let pocket = polygonClipping.intersection(rnd(bandM), rnd(bandOf(outline, cores, bldsB, ramp, Math.max(aisleP, 5.5), sd + 0.1)));
          // an den Kernen geteilt: je Lücke zwischen zwei Kernen ein Stück mit eigener Richtung
          const kAx = (K: V[]) => { const L0 = Math.hypot(K[1]!.x - K[0]!.x, K[1]!.y - K[0]!.y) || 1, e0 = { x: (K[1]!.x - K[0]!.x) / L0, y: (K[1]!.y - K[0]!.y) / L0 }; return [e0, { x: -e0.y, y: e0.x }] as const; };
          pocket = rnd(polygonClipping.difference(pocket, ...cores.map((K) => { const [e0, e1] = kAx(K); return rnd(dilateAx(mpb(K), 0.3, e0, e1)); })));
          const keepOut = cores.map((K) => mpb(K));
          if (ramp && ramp.length === 4) keepOut.push(mpb(ramp));
          const kOut = (q: V[]) => keepOut.some((k) => polygonClipping.intersection(mpb(q), k).some((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 0.01));
          const near = (q: V[], m: V[]) => q.some((v) => segDistMin(v, m) < 0.5) || m.some((v) => segDistMin(v, q) < 0.5);
          const lay = r1.l.spots;
          const inBandP = (p: V) => inMP(p, bandM);
          const insideG = (p: V) => pointInRing([p.x, p.y], outline.map(toP));
          const add: V[][] = [], lanes: V[][] = [];
          for (const pg of pocket) {
            const ring = openRing(pg[0]!).map(toV);
            if (Math.abs(ringArea(ring.map(toP))) < sw * sd * 0.9) continue;
            // Richtung: die längste Kante mit Hof davor (Front)
            let best: { a: V; b: V; n: V; L: number } | null = null;
            for (let k = 0; k < ring.length; k++) {
              const a = ring[k]!, b = ring[(k + 1) % ring.length]!, L = Math.hypot(b.x - a.x, b.y - a.y);
              if (L < sw) continue;
              let n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
              const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
              if (pointInRing([m.x + n.x * 0.2, m.y + n.y * 0.2], ring.map(toP))) n = { x: -n.x, y: -n.y };
              const out = { x: m.x + n.x * 0.5, y: m.y + n.y * 0.5 };
              if (inBandP(out) || !insideG(out)) continue;
              if (!best || L > best.L) best = { a, b, n, L };
            }
            if (!best) continue;
            const t = { x: (best.b.x - best.a.x) / best.L, y: (best.b.y - best.a.y) / best.L }, n = best.n;
            for (let x = 0; x + sw <= best.L + 1e-6; x += sw) {
              const f0 = { x: best.a.x + t.x * x, y: best.a.y + t.y * x }, f1 = { x: f0.x + t.x * sw, y: f0.y + t.y * sw };
              const sp = [f0, f1, { x: f1.x - n.x * sd, y: f1.y - n.y * sd }, { x: f0.x - n.x * sd, y: f0.y - n.y * sd }];
              // ganz im Streifen, nicht an Kern/Rampe
              if (polygonClipping.intersection(mpb(sp), [pg]).reduce((u2, q) => u2 + Math.abs(ringArea(openRing(q[0]!))), 0) < sw * sd - 0.05 || kOut(sp)) continue;
              // Gasse davor frei: im Umriss, nicht im Band, kein Platz, Kern oder Rampe
              const lane = [f0, f1, { x: f1.x + n.x * aisleP, y: f1.y + n.y * aisleP }, { x: f0.x + n.x * aisleP, y: f0.y + n.y * aisleP }];
              const probes = [0.1, 0.5, 0.9].flatMap((u) => [0.5, aisleP / 2, aisleP - 0.3].map((w) => ({ x: f0.x + t.x * sw * u + n.x * w, y: f0.y + t.y * sw * u + n.y * w })));
              if (!probes.every((p0) => insideG(p0) && !inBandP(p0) && segDistMin(p0, outline) > 0.2)) continue;
              if (kOut(lane) || add.some((o) => polygonClipping.intersection(mpb(o), mpb(lane)).some((q) => Math.abs(ringArea(openRing(q[0]!))) > 0.05))) continue;
              void near;
              add.push(sp);
              lanes.push(lane);
            }
          }
          // gegenüber jeder Streifengasse eine Hofreihe mit der Front zur Gasse; die übrigen Hofplätze bleiben, wo sie keiner Gasse im
          // Weg stehen; gilt, wenn unterm Strich mehr Plätze bleiben
          if (add.length >= 2) {
            const ov = (a0: V[], b0: V[]) => polygonClipping.intersection(mpb(a0), mpb(b0)).some((q) => Math.abs(ringArea(openRing(q[0]!))) > 0.05);
            const Qp = r1.Q.map(toP);
            const inQ2 = (q: V[]) => q.every((v) => pointInRing([v.x, v.y], Qp) || segDistMin(v, r1!.Q) < 0.05);
            const mirror: V[][] = [];
            for (const ln of lanes) {
              const g0 = ln[3]!, g1 = ln[2]!, f0 = ln[0]!, Lw = Math.hypot(g0.x - f0.x, g0.y - f0.y) || 1, n = { x: (g0.x - f0.x) / Lw, y: (g0.y - f0.y) / Lw };
              const c = [g0, g1, { x: g1.x + n.x * sd, y: g1.y + n.y * sd }, { x: g0.x + n.x * sd, y: g0.y + n.y * sd }];
              if (!inQ2(c) || kOut(c) || [...c, { x: (g0.x + g1.x) / 2 + n.x * sd / 2, y: (g0.y + g1.y) / 2 + n.y * sd / 2 }].some(inBandP)) continue;
              if (lanes.some((l2) => ov(c, l2)) || [...add, ...mirror].some((o) => ov(c, o))) continue;
              mirror.push(c);
            }
            // nur zusammenhängende Reihen (ab drei Plätzen nebeneinander), keine verstreuten Einzelplätze
            const adj = (a0: V[], b0: V[]) => a0.filter((v) => b0.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 0.05)).length >= 2;
            const par = mirror.map((_, k) => k);
            const fd = (k: number): number => (par[k] === k ? k : (par[k] = fd(par[k]!)));
            for (let a1 = 0; a1 < mirror.length; a1++) for (let b1 = a1 + 1; b1 < mirror.length; b1++) if (adj(mirror[a1]!, mirror[b1]!)) par[fd(a1)] = fd(b1);
            const cnt = new Map<number, number>();
            mirror.forEach((_, k) => cnt.set(fd(k), (cnt.get(fd(k)) ?? 0) + 1));
            const rows = mirror.filter((_, k) => (cnt.get(fd(k)) ?? 0) >= 3);
            mirror.length = 0; mirror.push(...rows);
            const court0 = lay.filter((o) => !lanes.some((l2) => ov(o, l2)) && !mirror.some((m2) => ov(o, m2)));
            // angeschnittene Hofgruppen: unter drei Plätzen keine Reihe mehr (vereinzelte Plätze)
            const grp = (xs: V[][]) => { const pr = xs.map((_, k) => k); const f2 = (k: number): number => (pr[k] === k ? k : (pr[k] = f2(pr[k]!))); for (let a1 = 0; a1 < xs.length; a1++) for (let b1 = a1 + 1; b1 < xs.length; b1++) if (adj(xs[a1]!, xs[b1]!)) pr[f2(a1)] = f2(b1); const c2 = new Map<number, number>(); xs.forEach((_, k) => c2.set(f2(k), (c2.get(f2(k)) ?? 0) + 1)); return xs.filter((_, k) => (c2.get(f2(k)) ?? 0) >= 3); };
            const court = court0.length === lay.length ? court0 : grp(court0);
            if (add.length + mirror.length + court.length > lay.length + 1) {
              bandM = polygonClipping.difference(rnd(bandM), ...add.map(mpb)).filter((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 4);
              yard = yardOf();
              r1 = { ...r1, l: { ...r1.l, spots: [...court, ...mirror, ...add] } };
            }
          }
        } catch { /* Streifen unmöglich: Band bleibt */ }
      }
      // das Band hat Vorrang (Nutzer 09.12.2026); nur ein offensichtlich missglückter Hof (unter 60 %) fällt zurück
      if (r1 && okL(r1.l)) {
        // freie Hoffläche in Reihen belegen (fillGaps)
        const coresQ1 = cores.filter((K) => K.every((v) => pointInRing([v.x, v.y], r1!.Q.map(toP)) || segDistMin(v, r1!.Q) < 0.05));
        const filled = fillGaps(r1.Q, coresQ1, ramp, r1.l.spots, props, bandM);
        // Nutzer 10.12.2026 (6b0f49e467: Band 26 statt 44 Plätze): das Band unter den Gebäuden gilt nur, wenn es nach dem Belegen des
        // Hofs höchstens 15 % der Plätze kostet – sonst die Belegung der ganzen Garage, die Räume legen sich um die Plätze (überzählige
        // Plätze gibt sie danach wie immer an die Räume ab)
        if (Math.max(filled.length, r1.l.spots.length) >= 0.85 * rest.spots.length) {
          lay1 = filled.length > r1.l.spots.length ? { ...r1.l, spots: filled } : r1.l;
          Q1 = r1.Q;
        }
      }
    } catch {
      // Rückfall: volles Layout
    }
  }
  const bandMP: MultiPolygon = lay1 === rest ? [] : bandM;
  const bikeRate = bikesPerUnitOf(objects as never);
  const byBuilding: GarageRooms['byBuilding'] = new Map(houses.map((h) => [h.id, { rooms: [], cellars: { needed: h.cellars, placed: 0 }, bikes: { spaces: Math.ceil(h.units * bikeRate), placed: 0 }, technical: false }]));
  const done = (value: GarageRooms) => {
    if (!giveUp.length) {
      roomsMemo.set(p, { key, value });
      roomsByKey.set(key, value);
      while (roomsByKey.size > ROOMS_KEEP) roomsByKey.delete(roomsByKey.keys().next().value!);
    }
    return value;
  };
  const units = houses.reduce((s0, h) => s0 + h.units, 0);
  if (!units || outline.length < 3) {
    // ohne Nebenräume ebenso: die Schleppkurve hinter der Rampe bleibt frei von Stellplätzen (rampTurnClear)
    const t = ramp && ramp.length === 4 && outline.length >= 3 ? rampTurnClear(ramp, outline, cores, [], rest.spots, props.aisleWidth ?? 6.5) : null;
    const first0: GarageLayout = t?.bodies ? { ...rest, spots: t.spots, rampTurn: t.bodies } : rest;
    return done({ rest, first: first0, rooms: [], obstacles: [], displaced: 0, byBuilding });
  }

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
  // ---------------------------------------------------------------------------------------------------------------------------
  // Zonenweise (Nutzerskizze 08.12.2026): Umriss, Kerne und Rampe stehen fest; Fahrgassen und Stellplätze liegen in der Mitte; alles
  // Übrige ist EINE Nebenraumzone je zusammenhängender Fläche (planZones). Erst danach wird sie geteilt: Schleuse an jedem
  // Treppenraum (Treppe → Schleuse → Garage), dann Rechteckblöcke im Raster der Reihen, Kellergänge für Blöcke ohne Zugang, Nutzungen
  // nach Bedarf (Kellerabteile, Fahrrad, Technik, Hausanschluss, Müll), der Rest Abstellräume. Keine Restflächen, keine Löcher.
  // ---------------------------------------------------------------------------------------------------------------------------
  const aisleW = Math.max(props.aisleWidth ?? 6.5, 5.5);
  const frame = lay1.frame ?? rest.frame ?? garageFrame(outline);
  const P0 = ccwV(outline);
  const rz = ramp && ramp.length === 4 ? rampZones(ramp, aisleW) : null;
  let spots0 = spotsToWalls(lay1.spots, Q1 ? ccwV(Q1) : P0, [...cores, ...(lay1.drives ?? []), ...(lay1.columns ?? []), ...(ramp && rz ? [ramp, rz.occupied] : [])], props.edgeWidths?.one ?? 0);
  const spotsAll = spots0.length;
  if (giveUp.length) spots0 = spots0.filter((s0) => !giveUp.some((q) => Math.hypot(mid(q).x - mid(s0).x, mid(q).y - mid(s0).y) < 0.5));
  // Band schärfen (Nutzer 09.12.2026: „einfach die Treppenhäuser miteinander verbinden“): kleine Gruppen von Stellplätzen unter einem
  // Gebäude nahe einem Kern (höchstens BAND_STRAY Plätze nebeneinander) weichen dem Nebenraumband – solange die geforderte Zahl bleibt
  if (feetP.length && !bandMP.length) {
    const under = (sp: V[]) => { const m0 = mid(sp); return feetP.some((f) => pointInRing([m0.x, m0.y], f)); };
    const near = (sp: V[]) => cores.some((K) => sp.some((v) => segDistMin(v, K) < BAND_STRAY_CORE_M) || K.some((v) => segDistMin(v, sp) < BAND_STRAY_CORE_M));
    const n0 = spots0.length;
    const par = spots0.map((_, i) => i);
    const find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i]!)));
    const touch = (x: V[], y: V[]) => x.filter((v) => y.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 0.15)).length >= 2;
    for (let i = 0; i < n0; i++) for (let j = i + 1; j < n0; j++) if (touch(spots0[i]!, spots0[j]!)) par[find(i)] = find(j);
    const groups = new Map<number, number[]>();
    for (let i = 0; i < n0; i++) { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); }
    const lv = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
    const minF = pr.requiredSpots != null ? Math.max(0, Math.ceil(pr.requiredSpots - rest.spots.length * (lv - 1))) : Math.ceil(spotsAll * (1 - CELLAR_SPOT_SHARE));
    const drop = new Set<number>();
    const rampNear = ramp && rz ? [...ramp, ...rz.occupied] : null;
    for (const gi of groups.values()) {
      if (gi.length > BAND_STRAY || !gi.every((i) => under(spots0[i]!)) || !gi.some((i) => near(spots0[i]!))) continue;
      // nicht an der Rampe: dort bleibt Fahrfläche (die Zone würde die Zufahrt einschnüren)
      if (rampNear && gi.some((i) => spots0[i]!.some((v) => segDistMin(v, rampNear) < BAND_RAMP_M) || rampNear.some((v) => segDistMin(v, spots0[i]!) < BAND_RAMP_M))) continue;
      if (n0 - drop.size - gi.length < minF) continue;
      for (const i of gi) drop.add(i);
    }
    if (drop.size) spots0 = spots0.filter((_, i) => !drop.has(i));
  }
  const zoneOf0 = (sp: V[][]) => planZones({ outline, cores, ramp, spots: sp, drives: lay1.drives ?? [], frame, fullAisle: fullAisleOf(props), aisle: props.aisleWidth ?? 6.5, farOf: (obs) => { const fr = garageFarReach(outline, cores, ramp, props, { ...lay1, spots: sp }, obs, sp); return fr.far + sp.length - fr.reachable; } });
  // Stellplätze, die dem Fahrweg von der Rampe zu den übrigen Plätzen im Weg stehen, weichen (Nutzer 08.12.2026: „ein Auto muss
  // ungehindert von der Rampe bis zu jedem Stellplatz fahren“)
  const zoneOf = (sp: V[][]) => {
    let z = zoneOf0(sp);
    for (let it = 0; it < 4 && z.blockers.length; it++) {
      const drop = new Set(z.blockers);
      spots0 = sp = sp.filter((_, i) => !drop.has(i));
      z = zoneOf0(sp);
    }
    return z;
  };
  const zp = zoneOf(spots0);
  const g = zp.grid, cls = g.cls, nCells = cls.length;
  // Nebenraum einfach halten (Nutzer 09.12.2026: „Nebenraumgeometrie so einfach wie möglich, Vor- und Rücksprünge vermeiden, einfach
  // die Treppenhäuser miteinander verbinden“; „übrige schmale Restflächen blass wie die Stellplätze zeichnen statt sie zu Nebenräumen
  // zu machen“): Zone, die in einer Richtung schmaler als BAND_MIN_M ist, bleibt Garagenboden – außer unter einem Gebäude (dort sitzen
  // die Wände der Tiefgarage unter den Außenwänden der Obergeschosse) und bis BAND_CORE_M an einem Kern (Schleuse)
  const hasBand = bandMP.length > 0;
  const inBand = (p: V) => (hasBand ? inMP(p, bandMP) : feetP.some((f) => pointInRing([p.x, p.y], f)));
  const leftK: number[] = [];
  {
    const nv0 = g.nv, nu0 = g.nu;
    const runU = new Float64Array(nCells), runV = new Float64Array(nCells);
    // Läufe nur über Zone außerhalb der Gebäude: ein Streifen neben dem Band zählt für sich (er ist eine Kerbe vor der Fassadenflucht)
    const outZ = new Uint8Array(nCells);
    for (let k = 0; k < nCells; k++) if (cls[k] === Cls.Zone && !inBand(cellMid(g, k))) outZ[k] = 1;
    // Läufe der Zone längs v (je Zeile i) und längs u (je Spalte j)
    for (let i = 0; i < nu0; i++) {
      let j0 = 0;
      while (j0 < nv0) {
        if (!outZ[i * nv0 + j0]) { j0++; continue; }
        let j1 = j0, len = 0;
        while (j1 < nv0 && outZ[i * nv0 + j1]) { len += g.vs[j1 + 1]! - g.vs[j1]!; j1++; }
        for (let j = j0; j < j1; j++) runV[i * nv0 + j] = len;
        j0 = j1;
      }
    }
    for (let j = 0; j < nv0; j++) {
      let i0 = 0;
      while (i0 < nu0) {
        if (!outZ[i0 * nv0 + j]) { i0++; continue; }
        let i1 = i0, len = 0;
        while (i1 < nu0 && outZ[i1 * nv0 + j]) { len += g.us[i1 + 1]! - g.us[i1]!; i1++; }
        for (let i = i0; i < i1; i++) runU[i * nv0 + j] = len;
        i0 = i1;
      }
    }
    for (let k = 0; k < nCells; k++) {
      // mit Band: alle Zone außerhalb ist Garagenboden (die Schleusen liegen im Band)
      // auch mit Band bleibt breite Zone (mindestens BAND_MIN_M in beiden Richtungen, etwa ein Flügel ohne Kern) Nebenraum
      if (!outZ[k] || Math.min(runU[k]!, runV[k]!) >= BAND_MIN_M) continue;
      const c = cellMid(g, k);
      if (!hasBand && cores.some((K) => segDistMin(c, K) < BAND_CORE_M)) continue;
      leftK.push(k);
    }
    for (const k of leftK) cls[k] = Cls.Drive;
  }
  const leftSet = new Set(leftK);
  /** Restflächen außerhalb der Nebenräume (Garagenboden, blass gezeichnet) */
  const rests: Ring[] = [];
  const isFloorC = (c: number) => c === Cls.Need || c === Cls.Drive;
  const clsAt = (p: V): number => { const k = cellAt(g, p); return k < 0 ? Cls.Out : cls[k]!; };
  const removedSpots = new Set<number>();
  const floorPt = (p: V) => { const k = cellAt(g, p); return k >= 0 && (isFloorC(cls[k]!) || (cls[k] === Cls.Spot && removedSpots.has(g.spot[k]!))); };
  const inMouth = (p: V) => !!zp.mouth && pointInRing([p.x, p.y], zp.mouth.map((v) => [v.x, v.y] as P));

  const rooms: GarageRoom[] = [];
  let no = 0;
  const label: Record<string, string> = { utility: 'Utility connection room', technical: 'Plant room', waste: 'Waste room', cellar: 'Cellar', cellarRoom: 'Cellar compartments', bike: 'Bicycle room', storage: 'Storage room', installation: 'Installation space', corridor: 'Basement corridor', ancillary: 'Ancillary room', ...HIGH_RISE_ROOM_LABEL };
  const emit = (kind: BasementRoomKind, q: V[], house: string, extra: Partial<BasementRoom> = {}): GarageRoom => {
    const ring = dropNotches(simplifyRing(q.map((v) => [v.x, v.y] as P)));
    const r: GarageRoom = { kind, ring: ccw(ring), area: Math.round(Math.abs(ringArea(ring)) * 10) / 10, label: label[kind]!, building: house, ...extra };
    rooms.push(r);
    return r;
  };

  // ---- Treppenräume in der Garage und ihre Podestkanten ----
  type Slot = { h: (typeof houses)[number]; ci: number; K: V[]; segs: [V, V][] };
  const slots: Slot[] = [];
  const inGarage = new Map<string, number[]>();
  for (const h of houses)
    h.cores.forEach((c, ci) => {
      const nearest = cores.map((k) => ({ k, d: Math.hypot(mid(k).x - c[0], mid(k).y - c[1]) })).sort((x, y) => x.d - y.d)[0];
      if (!nearest || nearest.d >= 1.5) return;
      inGarage.set(h.id, [...(inGarage.get(h.id) ?? []), ci]);
      const ring = nearest.k, ringP = ring.map((v) => [v.x, v.y] as P);
      const toRing = (q: V[]) => Math.min(...q.map((v) => Math.min(...ring.map((_, i) => segDist(v, ring[i]!, ring[(i + 1) % ring.length]!)))));
      const segs0 = h.landing.filter(([a, b]) => { const m = mid([a, b]); return pointInRing([m.x, m.y], ringP) || toRing([a, b]) < 1; });
      const fromPlan = !h.planN || ci < h.planN || segs0.length > 0;
      const segs = fromPlan ? segs0 : [];
      // Grundriss bekannt, aber dieser Treppenraum ohne freie Podestkante: keine Schleuse (sie wäre nicht erschlossen), gemeldet
      if (fromPlan && h.landing.length && !segs.length) return;
      slots.push({ h, ci, K: ccwV(ring), segs });
    });

  // ---- Schleusen: Rechteck an der Kernwand (am Podest), ganz in der Zone, mit einer Seite an der Fahrfläche; geht es nicht, weicht
  // höchstens ein Stellplatz davor als Gehweg (Praxis: ein Platz der Reihe bleibt frei) ----
  const airlocks: { q: V[]; slot: Slot }[] = [];
  /** Gehwege der Schleusen durch die Zone (bleiben Garagenboden) */
  const walkK = new Set<number>();
  const alOf = new Int32Array(nCells).fill(-1);
  /** Ring als P[] je Polygon gemerkt (Performance 09.12.2026; die Polygone werden nach dem Anlegen nicht verändert) */
  const ringP = new WeakMap<V[], P[]>();
  const inQ = (p: V, q: V[]) => {
    let r = ringP.get(q);
    if (!r) { r = q.map((v) => [v.x, v.y] as P); ringP.set(q, r); }
    return pointInRing([p.x, p.y], r);
  };
  /** Zonenpunkt (genau an Kernen, Rampe und schrägen Wänden), nicht in einer Schleuse */
  const zoneish = (p: V, ck: number) => (ck === Cls.Zone || ((ck === Cls.Core || ck === Cls.Ramp || ck === Cls.Out) && inQ(p, P0) && !cores.some((kk) => inQ(p, kk)) && !(ramp && inQ(p, ramp)))) && !airlocks.some((o) => inQ(p, o.q));
  const du = rotate({ x: 1, y: 0 }, frame), dv = rotate({ x: 0, y: 1 }, frame);
  const offAt = (p: V, a: number, b: number): V => ({ x: p.x + du.x * a + dv.x * b, y: p.y + du.y * a + dv.y * b });
  /**
   * Gehweg von der Schleuse zur Fahrfläche (Nutzer 03.12.2026: Treppe → Schleuse → Garage): Wegkosten (m) je Zelle bis zur
   * Fahrfläche über Zonenzellen mit 1,5 m lichter Breite, Abbiegen kostet 0,6 m; mit `spots` auch über Stellplätze (je Platz 15 m
   * Aufschlag, er weicht). Rückgabe: Kosten je Zelle und der Weg (Zellen) von einer Zelle bis auf die Fahrfläche.
   */
  /** Zustand der Zellklassen als Schlüssel (Performance 09.12.2026: Ergebnisse je Zustand merken) */
  const clsKey = (): string => {
    let key = '';
    for (let t = 0; t < cls.length; t += 8192) key += String.fromCharCode(...cls.subarray(t, t + 8192));
    return key;
  };
  const walkMemo = new Map<string, ReturnType<typeof walkField0>>();
  const walkField = (spotsOk: boolean) => {
    const key = (spotsOk ? '1' : '0') + clsKey();
    let r = walkMemo.get(key);
    if (!r) { r = walkField0(spotsOk); walkMemo.set(key, r); }
    return r;
  };
  /**
   * Geometrie der Wegsuche, einmal je Raster (Performance 09.12.2026): Mündung je Zellmitte, die neun Nachbarzellen (±0,7 m) und die
   * Schrittlängen zu den vier Nachbarn hängen nicht vom Planungsstand ab. Dieselben Ausdrücke wie zuvor in walkField0.
   */
  let walkGeo: { mouth: Uint8Array; nb9: Int32Array; step: Float64Array } | null = null;
  const walkGeoOf = () => {
    if (walkGeo) return walkGeo;
    const mouth = new Uint8Array(nCells), nb9 = new Int32Array(nCells * 9), step = new Float64Array(nCells * 4).fill(NaN);
    const offs = [-0.7, 0, 0.7];
    for (let k = 0; k < nCells; k++) {
      const m = cellMid(g, k);
      mouth[k] = inMouth(m) ? 1 : 0;
      let o = 0;
      for (const x of offs) for (const y of offs) nb9[k * 9 + o++] = cellAt(g, offAt(m, x, y));
      const i = Math.floor(k / g.nv), j = k % g.nv;
      const to = (q: number, d2: number) => { const mm = cellMid(g, q); step[k * 4 + d2] = Math.hypot(mm.x - m.x, mm.y - m.y); };
      if (i + 1 < g.nu) to(k + g.nv, 0);
      if (i > 0) to(k - g.nv, 1);
      if (j + 1 < g.nv) to(k + 1, 2);
      if (j > 0) to(k - 1, 3);
    }
    return (walkGeo = { mouth, nb9, step });
  };
  const walkField0 = (spotsOk: boolean) => {
    const { mouth, nb9, step } = walkGeoOf();
    const base = new Uint8Array(nCells);
    for (let k = 0; k < nCells; k++) {
      const c0 = cls[k]!;
      base[k] = isFloorC(c0) ? (mouth[k] ? 0 : 1) : c0 === Cls.Zone ? 2 : c0 === Cls.Spot && spotsOk ? 3 : 0;
    }
    const ok = new Uint8Array(nCells);
    for (let k = 0; k < nCells; k++) {
      if (!base[k]) continue;
      let all = true;
      for (let o = 0; o < 9; o++) { const kk = nb9[k * 9 + o]!; if (!(kk >= 0 && base[kk]! > 0)) { all = false; break; } }
      if (all) ok[k] = base[k]!;
    }
    // Dijkstra über (Zelle, Richtung)
    const S = nCells * 4, dist = new Float64Array(S).fill(Infinity), pred = new Int32Array(S).fill(-1);
    // Binärhaufen wie zuvor (gleiche Vergleiche, gleiche Tauschfolge), ohne Hilfsfelder je Tausch (Performance 09.12.2026)
    const heap: number[] = [];
    const push = (st: number) => {
      heap.push(st);
      for (let i = heap.length - 1; i > 0; ) { const pi = (i - 1) >> 1; const hp = heap[pi]!, hi = heap[i]!; if (dist[hp]! <= dist[hi]!) break; heap[pi] = hi; heap[i] = hp; i = pi; }
    };
    const pop = () => {
      const top = heap[0]!, last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        const n = heap.length;
        for (let i = 0; ; ) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < n && dist[heap[l]!]! < dist[heap[m]!]!) m = l; if (r < n && dist[heap[r]!]! < dist[heap[m]!]!) m = r; if (m === i) break; const hm = heap[m]!; heap[m] = heap[i]!; heap[i] = hm; i = m; }
      }
      return top;
    };
    for (let k = 0; k < nCells; k++) if (ok[k] === 1) for (let d = 0; d < 4; d++) { dist[k * 4 + d] = 0; push(k * 4 + d); }
    while (heap.length) {
      const st = pop(), k = st >> 2, d = st & 3, dk = dist[st]!;
      if (dk > AIRLOCK_PATH_M + 15) break;
      const i = Math.floor(k / g.nv), j = k % g.nv;
      // Nachbarn in derselben Reihenfolge wie zuvor (+u, −u, +v, −v), Schrittlänge aus walkGeoOf
      for (let d2 = 0; d2 < 4; d2++) {
        const m = d2 === 0 ? (i + 1 < g.nu ? k + g.nv : -1) : d2 === 1 ? (i > 0 ? k - g.nv : -1) : d2 === 2 ? (j + 1 < g.nv ? k + 1 : -1) : j > 0 ? k - 1 : -1;
        if (m < 0) continue;
        if (ok[m]! < 2) continue;
        const cost = dk + step[k * 4 + d2]! + (d2 !== d && ok[k] !== 1 ? 0.6 : 0) + (ok[m] === 3 && !(ok[k] === 3 && g.spot[k] === g.spot[m]) ? 15 : 0);
        const s2 = m * 4 + d2;
        if (cost < dist[s2]! - 1e-9) { dist[s2] = cost; pred[s2] = st; push(s2); }
      }
    }
    const costAt = (k: number) => Math.min(dist[k * 4]!, dist[k * 4 + 1]!, dist[k * 4 + 2]!, dist[k * 4 + 3]!);
    // Weg je Startzelle gemerkt (Performance 09.12.2026: dieselbe Zelle wird für viele Tür- und Schleusenlagen abgefragt)
    const paths = new Map<number, number[]>();
    const pathFrom = (k: number): number[] => {
      const hit = paths.get(k);
      if (hit) return hit;
      let st = [0, 1, 2, 3].map((d) => k * 4 + d).sort((x, y) => dist[x]! - dist[y]!)[0]!;
      const out: number[] = [];
      for (let guard = 0; st >= 0 && guard < 100000; guard++) { out.push(st >> 2); if (dist[st] === 0) break; st = pred[st]!; }
      paths.set(k, out);
      return out;
    };
    return { ok, costAt, pathFrom };
  };
  /** Zellen eines Gehwegs (1,5 m breit) entlang der Zellmitten `path` und vom Türpunkt `o` bis zur ersten Zelle */
  const walkOffs = [-0.7, -0.35, 0, 0.35, 0.7];
  /** Zellen des Gehwegs entlang eines Wegs (Reihenfolge wie beim Markieren), je Weg gemerkt (Performance 09.12.2026) */
  const pathMarks = new WeakMap<number[], number[]>();
  const marksOf = (path: number[]): number[] => {
    let r = pathMarks.get(path);
    if (!r) {
      const out = new Set<number>();
      for (const k of path) { const p = cellMid(g, k); for (const x of walkOffs) for (const y of walkOffs) { const kk = cellAt(g, offAt(p, x, y)); if (kk >= 0) out.add(kk); } }
      r = [...out];
      pathMarks.set(path, r);
    }
    return r;
  };
  const walkCells = (path: number[], o: V, s: V): number[] => {
    const out = new Set<number>(marksOf(path));
    const offs = walkOffs;
    const mark = (p: V) => { for (const x of offs) for (const y of offs) { const kk = cellAt(g, offAt(p, x, y)); if (kk >= 0) out.add(kk); } };
    const L = Math.hypot(s.x - o.x, s.y - o.y);
    for (let t = 0; t <= L; t += 0.25) mark({ x: o.x + ((s.x - o.x) * t) / L, y: o.y + ((s.y - o.y) * t) / L });
    return [...out];
  };
  type ALc = { q: V[]; removed: number[]; path: number[]; score: number; flush?: boolean };
  // Gasse vor jedem Stellplatz (Rechteck vor der Einfahrt): eine Schleuse auf Garagenboden (Rückfall) darf nicht hinein
  const laneOfSpot = spots0.map((s) => {
    const a = fullAisleOf(props)(s);
    const f = { x: s[0]!.x - s[3]!.x, y: s[0]!.y - s[3]!.y };
    const L = Math.hypot(f.x, f.y) || 1;
    const n = { x: (f.x / L) * a, y: (f.y / L) * a };
    return [s[0]!, s[1]!, { x: s[1]!.x + n.x, y: s[1]!.y + n.y }, { x: s[0]!.x + n.x, y: s[0]!.y + n.y }];
  });
  /**
   * Schleuse an einer freien Podestkante. `floorOk` (Rückfall, Nutzer 08.12.2026: „jeder Kern behält seine Schleuse“): ist keine Zone
   * mehr frei, darf sie auf Garagenboden außerhalb der Gassen vor den Plätzen stehen und bis `maxSpots` Plätze verdrängen; dann alle
   * Lagen nach Güte (der Fahrzeugtest entscheidet danach)
   */
  /**
   * Lagen je Zustand gemerkt (Performance 09.12.2026): airlockAt hängt nur von den Zellklassen, den gesetzten Schleusen, dem Treppenraum
   * und den Argumenten ab; placeAll fragt nach dem Zurücksetzen dieselben Zustände erneut ab
   */
  const alMemo = new Map<string, ALc[]>();
  const airlockAt = (sl: Slot, maxSpots: number, strict = true, floorOk = false, want?: (q: V[]) => boolean, direct = false): ALc[] => {
    if (want) return airlockAt0(sl, maxSpots, strict, floorOk, want, direct);
    let key = `${slots.indexOf(sl)},${maxSpots},${strict},${floorOk},${direct}|`;
    for (const o of airlocks) key += `${slots.indexOf(o.slot)}:${o.q.map((v) => `${v.x},${v.y}`).join(';')}|`;
    key += clsKey();
    let r = alMemo.get(key);
    if (!r) { r = airlockAt0(sl, maxSpots, strict, floorOk, want, direct); alMemo.set(key, r); }
    return r;
  };
  /**
   * Kandidaten der Schleuse je Treppenraum mit ihren Abtastpunkten und deren Rasterzellen (Performance 09.12.2026): sie hängen nur von
   * der Geometrie des Kerns und vom Raster ab, nicht vom Planungsstand – airlockAt fragt denselben Kern oft ab. Reihenfolge und
   * Rechenausdrücke wie in der Schleife zuvor, die Abtastung zeilenweise in derselben Folge (x außen, y innen).
   */
  interface ALcand { a: V; t: V; L: number; wA: number; d: number; ar: number; s: number; q: V[]; c0: number; c1: number; w0: V; w1: V; ps: V[]; ks: Int32Array; strip: boolean }
  const alCands = new WeakMap<Slot, ALcand[]>();
  const candsOf = (sl: Slot): ALcand[] => {
    const hit = alCands.get(sl);
    if (hit) return hit;
    const K = sl.K, c = mid(K);
    const out: ALcand[] = [];
    for (let i = 0; i < K.length; i++) {
      const a = K[i]!, b = K[(i + 1) % K.length]!;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1.6) continue;
      const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      let n = { x: t.y, y: -t.x };
      const m = mid([a, b]);
      if (n.x * (m.x - c.x) + n.y * (m.y - c.y) < 0) n = { x: -n.x, y: -n.y };
      // Streifen von AIRLOCK_STRIP_W an der ganzen Kante (Nutzer 09.12.2026: „am einfachsten ein 1,5 m breiter Streifen an der seitlichen
      // Kante des Treppenkerns … über die gesamte Tiefe“): Tür vom Podest an einem Ende, Garagentür am anderen – zuerst geprüft
      const jobs: [number, number, number, boolean][] = [];
      if (L >= 2.2) jobs.push([L, AIRLOCK_STRIP_W, 0, true]);
      for (const wA of [2.5, 2.0, 1.6]) {
        // bündig an einer Kernecke (Nutzer 09.12.2026: „Schleusen immer in der Verlängerung der Kernwand“ – keine Versätze in der
        // tragenden Struktur) als Rückfall, mit Tiefen in 5-cm-Schritten: die Vorderkante trifft die Kante des Nebenraums; die übrigen
        // Lagen nur als letzter Rückfall (Güte: Zuschlag), in groben Tiefen
        // (mindestens 2,8 m tief: die Türen liegen 3 m auseinander – gegenüber erst ab 3 m Tiefe, über Eck ab etwa 2,8 m)
        const flushS: number[] = L >= wA - 1e-6 ? [0, L - wA] : [];
        for (let d = 2.8; d <= 4.5 + 1e-6; d += 0.05) for (const s0 of flushS) jobs.push([wA, Math.round(d * 100) / 100, s0, false]);
        for (const d of [3.0, 3.25, 3.5, 3.75, 4.0, 4.5])
          for (let s0 = -(wA - DOOR_W - 0.2); s0 <= L - DOOR_W - 0.2 + 1e-6; s0 += 0.25) if (!flushS.some((x) => Math.abs(x - s0) < 1e-6)) jobs.push([wA, d, s0, false]);
      }
      for (const [wA, d, s, strip] of jobs) {
          const ar = wA * d;
          if (!strip && (ar < 4.8 || ar > 9)) continue;
          {
            const q0 = { x: a.x + t.x * s, y: a.y + t.y * s }, q1 = { x: a.x + t.x * (s + wA), y: a.y + t.y * (s + wA) };
            const q = [q0, q1, { x: q1.x + n.x * d, y: q1.y + n.y * d }, { x: q0.x + n.x * d, y: q0.y + n.y * d }];
            const c0 = Math.max(0, s), c1 = Math.min(L, s + wA);
            const w0 = { x: a.x + t.x * c0, y: a.y + t.y * c0 }, w1 = { x: a.x + t.x * c1, y: a.y + t.y * c1 };
            const ps: V[] = [];
            const kk: number[] = [];
            for (let x = 0.04; x <= wA - 0.04 + 1e-9; x += Math.max(0.2, (wA - 0.08) / Math.ceil((wA - 0.08) / 0.25))) {
              for (let y = 0.08; y <= d - 0.04 + 1e-9; y += Math.max(0.2, (d - 0.12) / Math.ceil((d - 0.12) / 0.25))) {
                const p = { x: q0.x + t.x * x + n.x * y, y: q0.y + t.y * x + n.y * y };
                ps.push(p);
                kk.push(cellAt(g, p));
              }
            }
            out.push({ a, t, L, wA, d, ar, s, q, c0, c1, w0, w1, ps, ks: Int32Array.from(kk), strip });
          }
      }
    }
    alCands.set(sl, out);
    return out;
  };
  /**
   * Länge (m) schmaler Zonenstreifen außen an den drei freien Seiten der Schleuse: Zone direkt an der Wand, aber schon nach höchstens
   * 1,2 m Fahrfläche, Stellplatz oder Außenwand – ein Streifen, der als Kerbe im Nebenraum stehen bliebe
   */
  const sliverOf = (q: V[]): number => {
    const ce = mid(q);
    let m = 0;
    for (let e = 1; e < 4; e++) {
      const pa = q[e]!, pb = q[(e + 1) % 4]!;
      const Le = Math.hypot(pb.x - pa.x, pb.y - pa.y), te = { x: (pb.x - pa.x) / Le, y: (pb.y - pa.y) / Le };
      const me = mid([pa, pb]);
      let ne = { x: te.y, y: -te.x };
      if (ne.x * (me.x - ce.x) + ne.y * (me.y - ce.y) < 0) ne = { x: -ne.x, y: -ne.y };
      const n = Math.max(1, Math.round((Le - 0.2) / 0.25));
      for (let i = 0; i <= n; i++) {
        const u = 0.1 + ((Le - 0.2) * i) / n;
        const at = (k: number): V => ({ x: pa.x + te.x * u + ne.x * k, y: pa.y + te.y * u + ne.y * k });
        const zn = (p: V) => { const k = cellAt(g, p); return k >= 0 && zoneish(p, cls[k]!); };
        if (zn(at(0.15)) && (!zn(at(0.7)) || !zn(at(1.2)))) m += (Le - 0.2) / (n + 1);
      }
    }
    return m;
  };
  /**
   * Teilt die Schleuse die Zone? Zonenzellen bis 1,5 m um die Schleuse, nach dem Setzen (samt NECK_M Hals: ein schmalerer Durchgang
   * neben der Schleuse fällt beim Begradigen der Nebenräume weg, das Stück dahinter mit ihm) in mehr Stücke ab ZONE_MIN_M2 zerfallen
   * als vorher
   */
  const NECK_M = 0.9;
  const splitsZone = (q: V[], path: readonly number[] = []): boolean => {
    const nu = g.us.length - 1, nv = g.vs.length - 1;
    const loc = q.map((v) => rotate(v, -g.frame));
    const x0 = Math.min(...loc.map((v) => v.x)), x1 = Math.max(...loc.map((v) => v.x)), y0 = Math.min(...loc.map((v) => v.y)), y1 = Math.max(...loc.map((v) => v.y));
    // Zellmarken als Felder mit Generationszähler, über die Aufrufe wiederverwendet (Performance 11.12.2026: Map/Set und ein Nachbar-Array
    // je Zelle kosteten in Fall 11 des Korpus ~10 % der Kellerplanung); Reihenfolge und Ergebnis wie zuvor
    const NC = nu * nv;
    if (szMark.length < NC) { szMark = new Int32Array(NC); szBlock = new Int32Array(NC); }
    const genB = ++szGen;
    let nBlocked = 0;
    const seeds: number[] = [];
    for (let i = 0; i < nu; i++) {
      if (g.us[i + 1]! < x0 - 1.6 || g.us[i]! > x1 + 1.6) continue;
      for (let j = 0; j < nv; j++) {
        if (g.vs[j + 1]! < y0 - 1.6 || g.vs[j]! > y1 + 1.6) continue;
        const k = i * nv + j;
        if (cls[k] !== Cls.Zone) continue;
        const m = cellMid(g, k), dq = inQ(m, q) ? 0 : segDistMin(m, q);
        if (dq < NECK_M) { if (szBlock[k] !== genB) { szBlock[k] = genB; nBlocked++; } }
        else if (dq < 1.5) seeds.push(k);
      }
    }
    // der Gehweg der Schleuse (Garagenboden durch die Zone) trennt ebenso
    for (const k of path) if (cls[k] === Cls.Zone && szBlock[k] !== genB) { szBlock[k] = genB; nBlocked++; }
    if (!seeds.length || !nBlocked) return false;
    const st: number[] = [];
    const comps = (block: boolean): number => {
      const gen = ++szGen;
      let n = 0;
      for (const s0 of seeds) {
        if (szMark[s0] === gen) continue;
        st.length = 0;
        st.push(s0);
        szMark[s0] = gen;
        let area = 0;
        while (st.length) {
          const k = st.pop()!;
          const i = Math.floor(k / nv), j = k % nv;
          area += (g.us[i + 1]! - g.us[i]!) * (g.vs[j + 1]! - g.vs[j]!);
          // Nachbarn in derselben Reihenfolge wie zuvor: −u, +u, −v, +v
          for (let d = 0; d < 4; d++) {
            const m = d === 0 ? (i > 0 ? k - nv : -1) : d === 1 ? (i < nu - 1 ? k + nv : -1) : d === 2 ? (j > 0 ? k - 1 : -1) : j < nv - 1 ? k + 1 : -1;
            if (m >= 0 && szMark[m] !== gen && cls[m] === Cls.Zone && !(block && szBlock[m] === genB)) { szMark[m] = gen; st.push(m); }
          }
        }
        if (area >= ZONE_MIN_M2) n++;
      }
      return n;
    };
    return comps(true) > comps(false);
  };
  /** Anteil der Vorderkante (gegenüber dem Kern), vor der noch Zone liegt: die Schleuse wäre in den Nebenraum eingerückt */
  const frontInZone = (q: V[]): number => {
    const pa = q[2]!, pb = q[3]!, ce = mid(q);
    const Le = Math.hypot(pb.x - pa.x, pb.y - pa.y), te = { x: (pb.x - pa.x) / Le, y: (pb.y - pa.y) / Le };
    let ne = { x: te.y, y: -te.x };
    const me = mid([pa, pb]);
    if (ne.x * (me.x - ce.x) + ne.y * (me.y - ce.y) < 0) ne = { x: -ne.x, y: -ne.y };
    let n = 0, z = 0;
    for (let u = 0.1; u <= Le - 0.1 + 1e-6; u += 0.2) {
      const p = { x: pa.x + te.x * u + ne.x * 0.15, y: pa.y + te.y * u + ne.y * 0.15 }, k = cellAt(g, p);
      n++;
      if (k >= 0 && zoneish(p, cls[k]!)) z++;
    }
    return n ? z / n : 0;
  };
  const airlockAt0 = (sl: Slot, maxSpots: number, strict = true, floorOk = false, want?: (q: V[]) => boolean, direct = false): ALc[] => {
    const wf = walkField(maxSpots > 0);
    const pool: ALc[] = [];
    const all: ALc[] = [];
    for (const cd of candsOf(sl)) {
          const { a, t, L, wA, ar, s, q, c0, c1, w0, w1, ps, ks, strip } = cd;
          {
            if (want && !want(q)) continue;
            // die Wand der Schleuse am Kern deckt ein Stück freier Podestkante in Türbreite (samt 10 cm zum Eck): dort liegt die Tür
            // zum Treppenraum in der Kernwand (Prüfung ug.airlockPath); nur wo keine Podestkante so weit reicht, genügt die Nähe
            if (sl.segs.length ? (strict ? landingRun(sl.segs, a, t, c0, c1) < DOOR_W + 0.2 : landingFit([w0, w1], sl.segs, true) > AIRLOCK_REACH) : c1 - c0 < DOOR_W + 0.2) continue;
            // Inneres abtasten (Raster 0,25 m, 8 cm von der Kernwand; Punkte und Zellen aus candsOf)
            const removed = new Set<number>();
            const floorP: V[] = [];
            let nS = 0;
            let bad = false;
            // (seitlich und vorn bis 4 cm an den Rand: auch ein schmaler Überstand in die Gasse vor einem Stellplatz zählt)
            for (let m = 0; m < ks.length; m++) {
              const p = ps[m]!;
              const k = ks[m]!;
              const ck = k < 0 ? Cls.Out : cls[k]!;
              nS++;
              if (ck === Cls.Spot && maxSpots > 0) { removed.add(g.spot[k]!); continue; }
              if (zoneish(p, ck)) continue;
              if (floorOk && isFloorC(ck) && !inMouth(p)) { floorP.push(p); continue; }
              bad = true;
              break;
            }
            if (bad || removed.size > maxSpots) continue;
            // genau gegen die Stellplätze (das Raster der Zellen weicht bis zu einigen Zentimetern ab): kein Überstand über 1 cm in einen
            // bleibenden Platz
            if (spots0.some((sp, si) => !removed.has(si) && convexOverlap(q, sp, 0.01))) continue;
            // Rückfall: die Schleuse steht vor einer Reihe und verdrängt deren nächsten Platz (nicht frei im Garagenboden)
            if (floorOk && !removed.size) continue;
            if (floorP.length && floorP.some((p) => laneOfSpot.some((ln, si) => !removed.has(si) && inQ(p, ln)))) continue;
            // Tür zur Garage: eine der drei übrigen Seiten mit Türbreite vor Fahrfläche (0,3 und 1,2 m davor), nicht in der Abfahrt;
            // sonst ein Gehweg (1,5 m) durch die Zone bis auf die Fahrfläche
            const fl = (p: V) => { const k = cellAt(g, p); return k >= 0 && (isFloorC(cls[k]!) || (cls[k] === Cls.Spot && removed.has(g.spot[k]!))) && !inQ(p, q) && !inMouth(p); };
            // Türen der Schleuse ohne Kollision (Nutzer 09.12.2026: „Türen an den falschen Stellen“): die Garagentür bevorzugt gegenüber
            // der Kernwand (Durchgangsschleuse, Seite 2 zuerst); an einer Seitenwand nur mit mindestens AIRLOCK_DOOR_GAP Abstand zur
            // Kernwand – dort schlägt die Tür zum Treppenraum auf, die Blätter träfen sich sonst in der Ecke
            let door: { len: number; path: number[]; rem: number[]; side: boolean } | null = null;
            const ce = mid(q);
            // Lage der Tür zum Treppenraum auf der Kernwand (x ab q0, Türmitte): am Podest bzw. im Stück an der Kernwand
            let xMin = Infinity, xMax = -Infinity;
            if (sl.segs.length && strict) {
              const uu = (v: V) => (v.x - a.x) * t.x + (v.y - a.y) * t.y, off = (v: V) => Math.abs((v.x - a.x) * t.y - (v.y - a.y) * t.x);
              for (const [p0, p1] of sl.segs) {
                if (off(p0) > 0.3 || off(p1) > 0.3) continue;
                const lo = Math.max(Math.min(uu(p0), uu(p1)), c0) + 0.1 + DOOR_W / 2, hi = Math.min(Math.max(uu(p0), uu(p1)), c1) - 0.1 - DOOR_W / 2;
                if (hi >= lo - 1e-6) { xMin = Math.min(xMin, lo - s); xMax = Math.max(xMax, hi - s); }
              }
            }
            if (xMin > xMax) { xMin = c0 + 0.1 + DOOR_W / 2 - s; xMax = c1 - 0.1 - DOOR_W / 2 - s; }
            // Garagentür in einer Seitenwand: die Türblätter (Kreis um den Anschlag, je am Ende fern der anderen Tür) treffen sich nicht –
            // die Kerntür rückt dazu so weit wie möglich von dieser Seite weg
            // – und die Türmitten liegen mindestens AIRLOCK_DOOR_DIST auseinander (gegenüber: die Tiefe der Schleuse)
            const sideOk = (e: number, dist: number) => {
              const dx = e === 1 ? wA - xMin + DOOR_W / 2 : xMax + DOOR_W / 2, dy = dist + DOOR_W / 2;
              const mx = e === 1 ? wA - xMin : xMax;
              return dx * dx + dy * dy >= SWING_GAP * SWING_GAP && mx * mx + dist * dist >= AIRLOCK_DOOR_DIST * AIRLOCK_DOOR_DIST - 1e-6;
            };
            const depth = Math.hypot(q[3]!.x - q[0]!.x, q[3]!.y - q[0]!.y);
            // (am Streifen zuerst die Enden: Tür vom Podest am einen, Garagentür am anderen Ende)
            for (const e of strip ? [1, 3, 2] : [2, 1, 3]) {
              if (door && door.len === 0) break;
              const pa = q[e]!, pb = q[(e + 1) % 4]!;
              const Le = Math.hypot(pb.x - pa.x, pb.y - pa.y), te = { x: (pb.x - pa.x) / Le, y: (pb.y - pa.y) / Le };
              const me = mid([pa, pb]);
              let ne = { x: te.y, y: -te.x };
              if (ne.x * (me.x - ce.x) + ne.y * (me.y - ce.y) < 0) ne = { x: -ne.x, y: -ne.y };
              const axial = Math.max(...[du, dv].map((u) => Math.abs(u.x * ne.x + u.y * ne.y))) > 0.95;
              // Abstand der Tür zur Kernwand: Seite 1 läuft von der Kernwand weg, Seite 3 auf sie zu
              if (e === 2 && depth < AIRLOCK_DOOR_DIST - 1e-6) continue;
              for (let cc = 0.1 + DOOR_W / 2; cc <= Le - 0.1 - DOOR_W / 2 + 1e-6; cc += 0.1) {
                if (e !== 2 && !sideOk(e, e === 1 ? cc : Le - cc)) continue;
                const at = (u: number, k: number): V => ({ x: pa.x + te.x * u + ne.x * k, y: pa.y + te.y * u + ne.y * k });
                if ([at(cc - DOOR_W / 2, 0.3), at(cc, 0.3), at(cc + DOOR_W / 2, 0.3), at(cc, 1.2)].every(fl)) { door = { len: 0, path: [], rem: [], side: e !== 2 }; break; }
                if (!axial) continue;
                const sp = at(cc, 0.95), ks = cellAt(g, sp);
                if (ks < 0 || wf.ok[ks]! < 1 || ![at(cc - DOOR_W / 2, 0.3), at(cc, 0.3), at(cc + DOOR_W / 2, 0.3)].every((p) => { const kk = cellAt(g, p); return fl(p) || (kk >= 0 && zoneish(p, cls[kk]!)); })) continue;
                const len = wf.costAt(ks) + 0.95;
                if (len > AIRLOCK_PATH_M + 15 || (door && len >= door.len)) continue;
                const path = wf.pathFrom(ks);
                const cells = walkCells(path, at(cc, 0.75), sp).filter((kk) => !inQ(cellMid(g, kk), q));
                const rem = [...new Set(cells.filter((kk) => cls[kk] === Cls.Spot).map((kk) => g.spot[kk]!))].filter((si) => !removed.has(si));
                if (rem.length + removed.size > maxSpots) continue;
                const walk = path.reduce((s0, kk, ii) => s0 + (ii ? Math.hypot(cellMid(g, kk).x - cellMid(g, path[ii - 1]!).x, cellMid(g, kk).y - cellMid(g, path[ii - 1]!).y) : 0), 0) + 0.95;
                if (walk > AIRLOCK_PATH_M) continue;
                door = { len: walk, path: cells, rem, side: e !== 2 };
              }
            }
            // der Streifen verbindet Treppenraum und Garage unmittelbar (kein Gehweg durch den Nebenraum: er trennte ihn, und die
            // Garagentür ging verloren – 09.12.2026: ohne Garagentür 9 → 14 im Prüfkorpus)
            if (!door || ((direct || strip) && door.len > 0)) continue;
            // Güte (Nutzer 09.12.2026: „wilde Geometrie“, „in der Verlängerung der Kernwand“): bündig an einer Kernecke; sonst ein
            // Zuschlag knapp unter einem weichenden Stellplatz (mehr als ein Gehweg), über die Kernecke hinaus mehr; die Garagentür liegt gegenüber dem Kern, und neben der Schleuse bleibt kein schmaler Streifen Zone stehen
            // (zwischen Schleuse und Fahrfläche bzw. Stellplatz; er würde eine Kerbe im Nebenraum)
            const over = Math.max(0, -s) + Math.max(0, s + wA - L), flush = over < 1e-6 && Math.min(Math.abs(s), Math.abs(s + wA - L)) <= 0.02;
            const score = (removed.size + door.rem.length) * 100 + (strip ? 0 : Math.abs(ar - 7.5) + (wA === 2.5 ? 0 : 0.3) + 60) + door.len * 2 + (over > 1e-6 ? 90 + 2 * over : !flush ? 80 : 0) + (door.side === !strip ? 1 : 0) + sliverOf(q) * 1.5 + frontInZone(q) * 40;
            // Garagenboden unter der Schleuse wiegt schwerer als ein weichender Platz (der Fahrweg bleibt breit; Nutzer: „der erste von drei
            // Stellplätzen entfällt“)
            const cand = { q, flush, removed: [...removed, ...door.rem], path: door.path, score: score + (nS ? (floorP.length / nS) * ar * 50 : 0) };
            if (floorOk) all.push(cand);
            else pool.push({ ...cand, score });
          }
    }
    // keine Lage, die die Zone teilt (Nutzer 09.12.2026: ein Nebenraum verlor sein Stück hinter der Schleuse – ohne Tür entfiel es):
    // nach Güte geprüft, bis keine teilende Lage mehr besser sein kann
    // mehr als der Zuschlag für eine Lage abseits der Kernecke: lieber ein Versatz als ein verlorenes Stück Nebenraum
    const SPLIT = 50;
    const pick = (list: ALc[], n: number): ALc[] => {
      const srt = list.map((c, i) => ({ c, i })).sort((x, y) => x.c.score - y.c.score || x.i - y.i).map((x) => x.c);
      const out: ALc[] = [];
      for (let i = 0; i < srt.length; i++) {
        const c = srt[i]!;
        if (i < n) out.push(splitsZone(c.q, c.path) ? { ...c, score: c.score + SPLIT } : c);
        else out.push(c);
      }
      return out.sort((x, y) => x.score - y.score);
    };
    if (floorOk) return pick(all, 10);
    if (!pool.length) return [];
    const srt = pool.map((c, i) => ({ c, i })).sort((x, y) => x.c.score - y.c.score || x.i - y.i).map((x) => x.c);
    let best: ALc | null = null;
    for (const c of srt) {
      if (best && c.score >= best.score - 1e-9) break;
      const adj = splitsZone(c.q, c.path) ? { ...c, score: c.score + SPLIT } : c;
      if (!best || adj.score < best.score - 1e-9) best = adj;
    }
    return best ? [best] : [];
  };
  // zuerst Tür in der Kernwand an freier Podestkante (ohne, dann mit Stellplatzverlust), erst dann nahe am Podest; zuletzt (Nutzer
  // 08.12.2026, Kern 3 in Neustadt: „Kern 3 bekommt eine Schleuse unten und der erste von drei Stellplätzen darunter entfällt“) an einer
  // freien Podestkante auch auf Garagenboden neben den Gassen, bis zu drei Plätze weichen – solange das Fahrzeug jeden übrigen Platz
  // erreicht. Kein Treppenraum bleibt ohne Schleuse, solange ein Platz ihr weichen kann.
  const placeAirlock = (sl: Slot, al: ALc, floorOk: boolean): boolean => {
    const snap = { cls: cls.slice(), alOf: alOf.slice(), walk: new Set(walkK), rem: new Set(removedSpots) };
    {
      const idx = airlocks.length;
      airlocks.push({ q: al.q, slot: sl });
      for (const si of al.removed) removedSpots.add(si);
      // Gehweg der Schleuse: Garagenboden
      for (const k of al.path) if (cls[k] === Cls.Zone || (cls[k] === Cls.Spot && al.removed.includes(g.spot[k]!))) { cls[k] = Cls.Drive; walkK.add(k); }
      const QP = al.q.map((v) => [v.x, v.y] as P);
      for (let k = 0; k < nCells; k++) {
        const c0 = cls[k]!;
        if (c0 !== Cls.Zone && c0 !== Cls.Spot) continue;
        const i = Math.floor(k / g.nv), j = k % g.nv;
        const corners = [[g.us[i]!, g.vs[j]!], [g.us[i + 1]!, g.vs[j]!], [g.us[i + 1]!, g.vs[j + 1]!], [g.us[i]!, g.vs[j + 1]!]].map(([x, y]) => rotate({ x: x!, y: y! }, frame));
        if (c0 === Cls.Spot && !al.removed.includes(g.spot[k]!)) continue;
        if (corners.every((p) => pointInRing([p.x, p.y], QP) || segDistMin(p, al.q) < 0.02)) { cls[k] = Cls.Airlock; alOf[k] = idx; }
        // der Rest des Platzes vor einer Schleuse auf dem Rückfall ist ihr Gehweg zur Gasse (Garagenboden), sonst Zone
        else if (c0 === Cls.Spot) {
          if (floorOk) { cls[k] = Cls.Drive; walkK.add(k); }
          else cls[k] = Cls.Zone;
        }
      }
      if (floorOk) {
        for (let k = 0; k < nCells; k++) {
          if (!isFloorC(cls[k]!) || walkK.has(k)) continue;
          const i = Math.floor(k / g.nv), j = k % g.nv;
          const corners = [[g.us[i]!, g.vs[j]!], [g.us[i + 1]!, g.vs[j]!], [g.us[i + 1]!, g.vs[j + 1]!], [g.us[i]!, g.vs[j + 1]!]].map(([x, y]) => rotate({ x: x!, y: y! }, frame));
          if (inQ(cellMid(g, k), al.q) && corners.filter((p) => pointInRing([p.x, p.y], QP) || segDistMin(p, al.q) < 0.02).length >= 2) { cls[k] = Cls.Airlock; alOf[k] = idx; }
        }
        if (!zp.reachOk(removedSpots)) {
          cls.set(snap.cls);
          alOf.set(snap.alOf);
          walkK.clear(); for (const k of snap.walk) walkK.add(k);
          removedSpots.clear(); for (const k of snap.rem) removedSpots.add(k);
          airlocks.pop();
          return false;
        }
      }
    }
    return true;
  };
  // (vorweg je Treppenraum eine Lage mit Tür direkt zur Fahrfläche: ein Gehweg durch die Zone hinterließe einen Gang aus Garagenboden,
  // der die Front des Nebenraums einkerbt – erst wenn keine solche Lage frei ist, gilt der Gehweg)
  const passOf = new Map<Slot, number>();
  const placeAll = (groups: Slot[][]) => {
    for (const grp of groups)
      for (const pass of [-1, 0, 1, 2, 3, 4])
        for (const sl of grp) {
          if (airlocks.some((x) => x.slot === sl)) continue;
          const floorOk = pass >= 3;
          // (der erste Durchgang nur bündig an der Kernecke: eine versetzte Lage mit direkter Tür verdrängte sonst eine bündige mit Gehweg)
          const cands = pass < 0 ? airlockAt(sl, 0, true, false, undefined, true).filter((c) => c.flush) : airlockAt(sl, pass < 2 ? pass : pass === 2 ? 1 : 3, pass !== 2 && pass !== 4, floorOk);
          for (const al of cands.slice(0, floorOk ? 40 : 1)) if (placeAirlock(sl, al, floorOk)) { passOf.set(sl, pass); break; }
        }
  };
  {
    // Rückfall-Schleusen (Platz weicht, sein Rest wird Gehweg) zuerst: ihr Gehweg kann anderen Treppenräumen eine Tür direkt zur
    // Fahrfläche geben, wo sonst ein langer Gehweg durch die Zone nötig wäre – die bessere Planung gilt (mehr Schleusen, weniger
    // weichende Plätze, kürzere Gehwege)
    const snap = { cls: cls.slice(), alOf: alOf.slice(), walk: new Set(walkK), rem: new Set(removedSpots) };
    const restore = () => {
      cls.set(snap.cls);
      alOf.set(snap.alOf);
      walkK.clear(); for (const k of snap.walk) walkK.add(k);
      removedSpots.clear(); for (const k of snap.rem) removedSpots.add(k);
      airlocks.length = 0;
      passOf.clear();
    };
    const score = () => [airlocks.length, -removedSpots.size, -walkK.size] as const;
    const better = (x: readonly number[], y: readonly number[]) => x[0]! !== y[0]! ? x[0]! > y[0]! : x[1]! !== y[1]! ? x[1]! > y[1]! : x[2]! > y[2]!;
    placeAll([slots]);
    const late = slots.filter((sl) => (passOf.get(sl) ?? -1) >= 3);
    if (late.length && slots.some((sl) => (passOf.get(sl) ?? -1) === 0 || (passOf.get(sl) ?? -1) === 1)) {
      const s1 = score();
      restore();
      placeAll([late, slots.filter((sl) => !late.includes(sl))]);
      if (!better(score(), s1)) { restore(); placeAll([slots]); }
    }
  }
  // Zellen weichender Stellplätze, die weder unter der Schleuse noch im Gehweg liegen: Zone (keine leere Restfläche)
  for (let k = 0; k < nCells; k++) if (cls[k] === Cls.Spot && removedSpots.has(g.spot[k]!)) cls[k] = Cls.Zone;
  const spots = spots0.filter((_, i) => !removedSpots.has(i));

  // ---- Nebenräume (Nutzer 08.12.2026 abends: „die Nebenräume nicht in Funktionen unterteilen – außer der Schleuse bleibt alles ein
  // großer Raum“): jedes zusammenhängende Stück der Zone ist EIN Nebenraum, erschlossen über die Schleuse bzw. das Podest des
  // Treppenraums; nur die Schleuse hat eine Tür zur Garage. Der Bedarf (Kellerabteile 2 × 2 m, Fahrradplätze, Technik und
  // Hausanschluss) wird je Haus der Fläche gegenübergestellt, nicht als einzelne Räume geplant.
  // ---------------------------------------------------------------------------------------------------------------------------
  const nv = g.nv;
  const cwU = (k: number) => g.us[Math.floor(k / nv) + 1]! - g.us[Math.floor(k / nv)]!;
  const cwV = (k: number) => g.vs[(k % nv) + 1]! - g.vs[k % nv]!;
  // Podest: Zonenzellen an der Kernwand längs einer freien Podestkante (ohne Grundriss die ganze Kernwand)
  const landSegs: [V, V][] = slots.flatMap((sl) => (sl.segs.length ? sl.segs : sl.K.map((a, i) => [a, sl.K[(i + 1) % sl.K.length]!] as [V, V])));
  const landAdj = (k: number) => cls[k] === Cls.Zone && neighbours(g, k).some(([m]) => cls[m] === Cls.Core) && landSegs.some(([a, b]) => segDist(cellMid(g, k), a, b) < 0.6);
  // Schlitze im Garagenboden zwischen der Zone und Kern, Wand oder Rampe (schmaler als 1 m, nicht im Gehweg oder vor der Tür einer
  // Schleuse, nicht in der Abfahrt) gehören zur Zone: die Front zur Fahrfläche bleibt gerade
  {
    // Lauf des Bodens durch die Zelle; ein Schlitz endet beiderseits an Zone, Kern, Wand oder Rampe (nicht an einem Stellplatz: der Streifen
    // neben dem Ende einer Reihe bleibt Boden, die Front der Zone läuft gerade weiter)
    const floorRun = (k: number, du: number): number => {
      let w = du ? cwU(k) : cwV(k);
      for (const sg of [1, -1]) {
        let m = k;
        for (;;) {
          const i = Math.floor(m / nv), j = m % nv;
          const i2 = i + (du ? sg : 0), j2 = j + (du ? 0 : sg);
          if (i2 < 0 || i2 >= g.nu || j2 < 0 || j2 >= nv) break;
          m = i2 * nv + j2;
          if (!isFloorC(cls[m]!)) { if (cls[m] === Cls.Spot) return Infinity; break; }
          w += du ? cwU(m) : cwV(m);
        }
      }
      return w;
    };
    const nearAirlock = (k: number) => neighbours(g, k).some(([m]) => cls[m] === Cls.Airlock || neighbours(g, m).some(([m2]) => cls[m2] === Cls.Airlock || neighbours(g, m2).some(([m3]) => cls[m3] === Cls.Airlock)));
    for (let it = 0; it < 12; it++) {
      const add: number[] = [];
      for (let k = 0; k < nCells; k++) {
        if (cls[k] !== Cls.Drive || walkK.has(k) || leftSet.has(k) || nearAirlock(k)) continue;
        if (Math.min(floorRun(k, 1), floorRun(k, 0)) >= 1.0) continue;
        if (!neighbours(g, k).some(([m]) => cls[m] === Cls.Zone) || inMouth(cellMid(g, k))) continue;
        add.push(k);
      }
      if (!add.length) break;
      for (const k of add) cls[k] = Cls.Zone;
      // kein Schlitz schließt eine Gasse (Fahrzeugtest je Platz)
      if (!zp.reachOk(removedSpots)) { for (const k of add) cls[k] = Cls.Drive; break; }
    }
  }
  // ---- Zonenstücke ohne Zugang (weder Schleuse noch Podest daneben) blieben leerer Boden (Nutzer: keine leeren Flächen). Zuerst ein
  // Gang (1,5 m) durch Boden neben den Gassen zum nächsten erschlossenen Zonenstück, zur Schleuse oder zum Podest – solange das
  // Fahrzeug jeden Platz erreicht; was so nicht angebunden wird, bleibt Boden und wird gemeldet (orphanZones) ----
  const cellArea0 = (k: number) => cwU(k) * cwV(k);
  const accessLen = (cc: number[]): number => {
    let best = 0;
    const acc = new Map<string, number>();
    for (const k of cc)
      for (const [m, l] of neighbours(g, k)) {
        if (cls[m] === Cls.Airlock && alOf[m]! >= 0) { const h = airlocks[alOf[m]!]!.slot.h.id; acc.set(h, (acc.get(h) ?? 0) + l); }
        else if (cls[m] === Cls.Core && landAdj(k)) { const h = near(cellMid(g, k)).house; acc.set(h, (acc.get(h) ?? 0) + l); }
      }
    for (const v of acc.values()) best = Math.max(best, v);
    return best;
  };
  {
    const tried = new Set<number>();
    for (let round = 0; round < 12; round++) {
      const comp = new Int32Array(nCells).fill(-1);
      const list: number[][] = [];
      for (let k0 = 0; k0 < nCells; k0++) {
        if (cls[k0] !== Cls.Zone || comp[k0]! >= 0) continue;
        const cc = [k0];
        comp[k0] = list.length;
        for (let t = 0; t < cc.length; t++) for (const [m] of neighbours(g, cc[t]!)) if (cls[m] === Cls.Zone && comp[m]! < 0) { comp[m] = list.length; cc.push(m); }
        list.push(cc);
      }
      const ok = list.map((cc) => accessLen(cc) >= DOOR_W + 0.2);
      const oi = list.findIndex((cc, i) => !ok[i] && !tried.has(Math.min(...cc)) && cc.reduce((s0, k) => s0 + cellArea0(k), 0) >= ZONE_MIN_M2);
      if (oi < 0) break;
      tried.add(Math.min(...list[oi]!));
      // Dijkstra vom Stück über Boden neben dem Fahrweg (nie durch ihn) bis an ein erschlossenes Stück, eine Schleuse oder ein Podest
      const dist = new Float64Array(nCells).fill(Infinity), prev = new Int32Array(nCells).fill(-1);
      const open: number[] = [];
      for (const k of list[oi]!) { dist[k] = 0; open.push(k); }
      const isGoal = (k: number) => (cls[k] === Cls.Zone && comp[k]! >= 0 && ok[comp[k]!]) || neighbours(g, k).some(([m]) => cls[m] === Cls.Airlock && alOf[m]! >= 0) || (neighbours(g, k).some(([m]) => cls[m] === Cls.Core) && landSegs.some(([a, b]) => segDist(cellMid(g, k), a, b) < 0.6));
      let goal = -1;
      while (open.length) {
        let bi = 0;
        for (let i = 1; i < open.length; i++) if (dist[open[i]!]! < dist[open[bi]!]!) bi = i;
        const k = open.splice(bi, 1)[0]!;
        if (dist[k]! > 15) break;
        if (comp[k] !== oi && isGoal(k)) { goal = k; break; }
        for (const [m] of neighbours(g, k)) {
          const c0 = cls[m]!;
          const w = c0 === Cls.Zone ? 0.1 : c0 === Cls.Drive && !walkK.has(m) && !inMouth(cellMid(g, m)) ? 1 : Infinity;
          if (w === Infinity) continue;
          const nd = dist[k]! + w * Math.hypot(cellMid(g, m).x - cellMid(g, k).x, cellMid(g, m).y - cellMid(g, k).y);
          if (nd < dist[m]! - 1e-9) { if (dist[m] === Infinity) open.push(m); dist[m] = nd; prev[m] = k; }
        }
      }
      if (goal < 0) continue;
      const path: number[] = [];
      for (let k = goal; k >= 0 && dist[k]! > 0; k = prev[k]!) path.push(k);
      // Gang 1,5 m breit längs des Wegs (nur Boden wird Zone)
      const pts = path.map((k) => cellMid(g, k));
      const add: number[] = [];
      for (let k = 0; k < nCells; k++) {
        if (!isFloorC(cls[k]!) || walkK.has(k) || leftSet.has(k)) continue;
        const m = rotate(cellMid(g, k), -frame);
        if (pts.some((q) => { const r = rotate(q, -frame); return Math.abs(r.x - m.x) <= 0.76 && Math.abs(r.y - m.y) <= 0.76; })) add.push(k);
      }
      const prevC = add.map((k) => cls[k]!);
      for (const k of add) cls[k] = Cls.Zone;
      if (!zp.reachOk(removedSpots)) add.forEach((k, i) => (cls[k] = prevC[i]!));
    }
  }
  // ---- Zonenstücke, die auch kein Gang anbindet (Rückfall, Nutzer 08.12.2026: keine leeren Flächen): zuerst Stellplätze, wenn sie
  // hineinpassen und das Fahrzeug jeden davon erreicht (die Gasse vor ihm ist Boden im Fahrweg); sonst eine Schleuse am nächsten
  // Treppenraum in das Stück ----
  {
    const reachR = zp.reach.map((q) => q.map((v) => [v.x, v.y] as P));
    const inReach = (p: V) => reachR.some((r) => pointInRing([p.x, p.y], r));
    const sw = props.spotWidth ?? 2.5, sd = props.spotDepth ?? 5, aw = props.aisleWidth ?? 6.5;
    const tried2 = new Set<number>();
    for (let round = 0; round < 24; round++) {
      const comp = new Int32Array(nCells).fill(-1);
      const list: number[][] = [];
      for (let k0 = 0; k0 < nCells; k0++) {
        if (cls[k0] !== Cls.Zone || comp[k0]! >= 0) continue;
        const cc = [k0];
        comp[k0] = list.length;
        for (let t = 0; t < cc.length; t++) for (const [m] of neighbours(g, cc[t]!)) if (cls[m] === Cls.Zone && comp[m]! < 0) { comp[m] = list.length; cc.push(m); }
        list.push(cc);
      }
      const oi = list.findIndex((cc) => !tried2.has(Math.min(...cc)) && accessLen(cc) < DOOR_W + 0.2 && cc.reduce((s0, k) => s0 + cellArea0(k), 0) >= ZONE_MIN_M2);
      if (oi < 0) break;
      const cc = list[oi]!;
      tried2.add(Math.min(...cc));
      const inPiece = new Set(cc);
      // (1) Stellplätze: je Rechteck des Stücks eine Reihe, Einfahrt zu einer Seite, deren Gasse (Gassenbreite) Boden im Fahrweg ist; die
      // Plätze füllen das Rechteck (breiter bzw. bis WALL_GAP_MAX tiefer)
      const free = new Uint8Array(nCells);
      for (const k of cc) free[k] = 1;
      const blocks = rectBlocks(g, free, new Uint8Array(nCells)).sort((a, b) => b.cells.length - a.cells.length);
      let filled = false;
      for (const bl of blocks) {
        if (filled) break;
        const u0 = g.us[bl.i0]!, u1 = g.us[bl.i1 + 1]!, v0 = g.vs[bl.j0]!, v1 = g.vs[bl.j1 + 1]!;
        for (const side of [0, 1, 2, 3]) {
          const alongU = side < 2;
          const W = alongU ? u1 - u0 : v1 - v0, H = alongU ? v1 - v0 : u1 - u0;
          if (H < sd - 0.05 || H > sd + 2 + 1e-6 || W < SPOT_MIN_W) continue;
          const nS = Math.max(1, Math.floor((W + 0.05) / sw));
          const wE = W / nS;
          // lokale Koordinaten (u, v) → Welt; Einfahrt (Ecken 0–1) an der Seite `side`
          const W2 = (u: number, v: number) => rotate({ x: u, y: v }, frame);
          const cand: V[][] = [];
          for (let k = 0; k < nS; k++) {
            const a0 = (alongU ? u0 : v0) + wE * k, a1 = a0 + wE;
            const q = side === 0 ? [W2(a0, v0), W2(a1, v0), W2(a1, v1), W2(a0, v1)] : side === 1 ? [W2(a1, v1), W2(a0, v1), W2(a0, v0), W2(a1, v0)] : side === 2 ? [W2(u0, a1), W2(u0, a0), W2(u1, a0), W2(u1, a1)] : [W2(u1, a0), W2(u1, a1), W2(u0, a1), W2(u0, a0)];
            cand.push(q);
          }
          // je Platz: die Gasse vor der Einfahrt ist Boden (nicht in der Abfahrt) und das Fahrzeug kommt vor sie
          const ok = cand.every((q) => {
            const f = { x: q[0]!.x - q[3]!.x, y: q[0]!.y - q[3]!.y }, L = Math.hypot(f.x, f.y) || 1, nn = { x: f.x / L, y: f.y / L };
            const at = (t: number, d: number): V => ({ x: q[0]!.x + (q[1]!.x - q[0]!.x) * t + nn.x * d, y: q[0]!.y + (q[1]!.y - q[0]!.y) * t + nn.y * d });
            for (const t of [0.1, 0.5, 0.9]) for (const d of [0.3, aw / 2, aw - 0.3]) { const p = at(t, d); if (!floorPt(p) || inMouth(p)) return false; }
            // die Mitte des Fahrzeugs (Prüfstand: 2 × 1,3 m) kommt bis 3 m vor die Einfahrt
            const vr = 1.3;
            const clear = (c0: V) => [-vr, 0, vr].every((x) => [-vr, 0, vr].every((y) => { const p = offAt(c0, x, y); return floorPt(p) || inMouth(p); }));
            return [1, 1.5, 2, 2.5, 3].some((d) => { const c0 = at(0.5, d); return inReach(c0) && clear(c0); });
          });
          if (!ok) continue;
          for (const q of cand) {
            const si = spots0.length + spots.length;
            spots.push(q);
            for (const k of cc) if (inQ(cellMid(g, k), q)) { cls[k] = Cls.Spot; g.spot[k] = si; }
          }
          filled = true;
          break;
        }
      }
      if (filled) continue;
      // (2) Schleuse am nächsten Treppenraum, ganz im Stück (Treppe → Schleuse → Garage, das Stück ist dann über sie erschlossen)
      const cm = cc.reduce((a, k) => { const m = cellMid(g, k); return { x: a.x + m.x / cc.length, y: a.y + m.y / cc.length }; }, { x: 0, y: 0 });
      const near3 = [...slots].sort((a, b) => Math.hypot(mid(a.K).x - cm.x, mid(a.K).y - cm.y) - Math.hypot(mid(b.K).x - cm.x, mid(b.K).y - cm.y)).slice(0, 3);
      const want = (q: V[]) => inPiece.has(cellAt(g, mid(q)));
      let placed = false;
      for (const sl of near3) {
        for (const strict of [true, false]) {
          const al = airlockAt(sl, 0, strict, false, want, true)[0];
          if (al && placeAirlock(sl, al, false)) { placed = true; break; }
        }
        if (placed) break;
      }
    }
  }
  const orphanZones: number[] = [];
  const minusQ = [...cores, ...(ramp ? [ramp] : []), ...spots, ...airlocks.map((a) => a.q)];
  const zoneM2ByHouse = new Map<string, number>();
  {
    const seen = new Uint8Array(nCells);
    for (let k0 = 0; k0 < nCells; k0++) {
      if (cls[k0] !== Cls.Zone || seen[k0]) continue;
      const cc = [k0];
      seen[k0] = 1;
      for (let t = 0; t < cc.length; t++) for (const [m] of neighbours(g, cc[t]!)) if (cls[m] === Cls.Zone && !seen[m]) { seen[m] = 1; cc.push(m); }
      // Zugang: Kante zu einer Schleuse oder zum Podest (je Haus die Kantenlänge)
      const acc = new Map<string, number>();
      for (const k of cc)
        for (const [m, l] of neighbours(g, k)) {
          if (cls[m] === Cls.Airlock && alOf[m]! >= 0) { const h = airlocks[alOf[m]!]!.slot.h.id; acc.set(h, (acc.get(h) ?? 0) + l); }
          else if (cls[m] === Cls.Core && landAdj(k)) { const h = near(cellMid(g, k)).house; acc.set(h, (acc.get(h) ?? 0) + l); }
        }
      const house = [...acc].sort((x, y) => y[1] - x[1])[0]?.[0];
      if (!house || acc.get(house)! < DOOR_W + 0.2) {
        // ohne Schleuse und ohne Podest: kein Raum (er wäre nicht erschlossen) – Garagenboden, gemeldet
        for (const k of cc) cls[k] = Cls.Drive;
        const a0 = cc.reduce((s0, k) => s0 + cellArea0(k), 0);
        if (a0 >= ZONE_MIN_M2) orphanZones.push(Math.round(a0 * 10) / 10);
        continue;
      }
      // Saumzellen an Wand, Kern und Rampe dazu: der Raum reicht genau bis an sie
      const ex = new Set<number>();
      for (const k of cc) for (const [m] of neighbours(g, k)) { const c0 = cls[m]!; if (c0 === Cls.Out || c0 === Cls.Core || c0 === Cls.Ramp) ex.add(m); }
      const q = cellsPolygon(g, [...cc, ...ex], outline, minusQ);
      if (!q || polygonAreaV(q) < ZONE_MIN_M2) continue;
      emit('ancillary', q, house);
      zoneM2ByHouse.set(house, (zoneM2ByHouse.get(house) ?? 0) + polygonAreaV(q));
    }
  }
  airlocks.forEach((a) => emit('airlock', a.q, a.slot.h.id, { core: a.slot.ci }));
  // Front gerade (Prüfung ug.roomInDrive): eine einspringende Ecke eines Nebenraums, deren Nische Garagenboden ist, entsteht, wo das
  // Raster der Zone nicht genau auf Schleuse, Stellplatz oder Gehweg trifft – der schmale Streifen (bis 1 m) neben der Stufe wird Boden
  {
    const solidsP = [...cores, ...(ramp ? [ramp] : []), ...spots].map((q) => q.map(toP));
    // (`self`: der Raum vor dem Bereinigen zählt nicht – seine Nische ist Boden, sobald er dort schrumpft)
    const floorAt = (p: P, self?: GarageRoom): 'floor' | 'fixed' | 'spot' => (!pointInRing(p, P0.map(toP)) || rooms.some((r) => r !== self && pointInRing(p, r.ring)) || solidsP.slice(0, cores.length + (ramp ? 1 : 0)).some((q) => pointInRing(p, q)) ? 'fixed' : solidsP.some((q) => pointInRing(p, q)) ? 'spot' : 'floor');
    // Spitzen (Splitter, wo das Raster schräg auf eine Schleuse trifft): Ecken, an denen der Umriss fast umkehrt, entfallen
    const despike = (r0: Ring): Ring => {
      const out = [...r0];
      for (let again = true; again && out.length > 4; ) {
        again = false;
        for (let i = 0; i < out.length && out.length > 4; i++) {
          const a = out[(i + out.length - 1) % out.length]!, v = out[i]!, b = out[(i + 1) % out.length]!;
          const ua: P = [a[0] - v[0], a[1] - v[1]], ub: P = [b[0] - v[0], b[1] - v[1]];
          const la = Math.hypot(ua[0], ua[1]), lb = Math.hypot(ub[0], ub[1]);
          if (la < 1e-6 || lb < 1e-6 || (ua[0] * ub[0] + ua[1] * ub[1]) / (la * lb) > Math.cos((20 * Math.PI) / 180)) { out.splice(i, 1); again = true; break; }
        }
      }
      return out;
    };
    // Öffnen (erodieren, dann dilatieren mit einem Quadrat im Rahmen der Reihen): Teile schmaler als 2 × OPEN_M fallen weg. Genaue
    // Minkowski-Summe (Kanten als Parallelogramme): ein Quadrat aus wenigen Verschiebungen ließe an dünnen Stellen einen Kamm stehen
    const OPEN_M = 0.25, CLOSE_M = 0.1;
    const R3 = (x: number) => Math.round(x * 1000) / 1000;
    const shiftMP = (m: MultiPolygon, o: V): MultiPolygon => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R3(x + o.x), R3(y + o.y)] as [number, number])));
    const ringMP = (r0: Ring): MultiPolygon => [[closeRing(r0.map(([x, y]) => [R3(x), R3(y)] as P))]];
    /** Minkowski-Summe mit der Strecke 0..d */
    const dilSeg = (m: MultiPolygon, d: V): MultiPolygon => {
      const quads: Polygon[] = [];
      for (const pg of m) for (const ring of pg) for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]!, b = ring[i + 1]!;
        if (Math.abs((b[0] - a[0]) * d.y - (b[1] - a[1]) * d.x) < 1e-9) continue;
        quads.push([[[a[0], a[1]], [b[0], b[1]], [R3(b[0] + d.x), R3(b[1] + d.y)], [R3(a[0] + d.x), R3(a[1] + d.y)], [a[0], a[1]]]]);
      }
      return polygonClipping.union(m, shiftMP(m, d), ...quads);
    };
    /** Minkowski-Summe mit dem Quadrat [−h, h]² im Rahmen */
    const dilSq = (m: MultiPolygon, h: number): MultiPolygon => {
      if (!m.length) return m;
      const m0 = shiftMP(m, { x: -h * (du.x + dv.x), y: -h * (du.y + dv.y) });
      return dilSeg(dilSeg(m0, { x: 2 * h * du.x, y: 2 * h * du.y }), { x: 2 * h * dv.x, y: 2 * h * dv.y });
    };
    /** Erosion: das Komplement (im umgebenden Rechteck) dilatiert und abgezogen */
    const eroSq = (m: MultiPolygon, h: number): MultiPolygon => {
      if (!m.length) return m;
      const xs = m.flatMap((pg) => pg[0]!.map((q) => q[0])), ys = m.flatMap((pg) => pg[0]!.map((q) => q[1]));
      const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1, y0 = Math.min(...ys) - 1, y1 = Math.max(...ys) + 1;
      const box: Polygon = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
      return polygonClipping.difference(m, dilSq(polygonClipping.difference(box, m), h));
    };
    /** Teile nach dem Öffnen (ein Hals schmaler als 2 × OPEN_M trennt zwei Räume) */
    const open1 = (r0: Ring): Ring[] => {
      try {
        const rr = ringMP(r0);
        const er = eroSq(rr, OPEN_M);
        if (!er.length) return [r0];
        const op2 = polygonClipping.intersection(dilSq(er, OPEN_M), rr);
        const out = op2.map((pg) => simplifyRing(openRing(pg[0]!))).filter((x) => Math.abs(ringArea(x)) >= ZONE_MIN_M2);
        return out.length ? out : [r0];
      } catch {
        return [r0];
      }
    };
    // Schließen (dilatieren, dann erodieren): Schlitze schmaler als 2 × CLOSE_M werden Raum – ohne Kern, Rampe, Stellplatz und andere
    // Räume, im Umriss
    const close1 = (r0: Ring, self: GarageRoom): Ring => {
      try {
        const outl = ringMP(P0.map(toP));
        let res = polygonClipping.intersection(eroSq(dilSq(ringMP(r0), CLOSE_M), CLOSE_M), outl);
        // Fugen bis 2 × CLOSE_M zwischen dem Raum und Wand, Kern, Rampe, Stellplatz oder Nachbarraum: zum Raum (kein Spalt am Kern)
        const xs = r0.map((q) => q[0]), ys = r0.map((q) => q[1]);
        const bx0 = Math.min(...xs) - 1, bx1 = Math.max(...xs) + 1, by0 = Math.min(...ys) - 1, by1 = Math.max(...ys) + 1;
        const nearBox = (q: Ring) => q.some(([x, y]) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1);
        const block = [...solidsP, ...rooms.filter((x) => x !== self).map((x) => x.ring)].filter(nearBox).map((q) => ringMP(q)[0]!);
        const box: Polygon = [[[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1], [bx0, by0]]];
        const wall = polygonClipping.difference(box, outl);
        const solid = polygonClipping.union(wall, ...block);
        if (solid.length) {
          const gap = polygonClipping.difference(polygonClipping.intersection(dilSq(ringMP(r0), CLOSE_M), dilSq(solid, CLOSE_M)), solid);
          if (gap.length) res = polygonClipping.union(res, gap);
          res = polygonClipping.difference(res, solid);
        }
        const best = [...res].sort((x, y) => Math.abs(ringArea(openRing(y[0]!))) - Math.abs(ringArea(openRing(x[0]!))))[0];
        if (!best || best.length > 1) return r0;
        const out = simplifyRing(openRing(best[0]!));
        return Math.abs(ringArea(out)) >= Math.abs(ringArea(r0)) - 0.05 ? out : r0;
      } catch {
        return r0;
      }
    };
    const cleaned: GarageRoom[] = [];
    for (const r0 of rooms) {
      if (r0.kind !== 'ancillary') { cleaned.push(r0); continue; }
      for (const piece of open1(r0.ring)) {
        const r: GarageRoom = { ...r0, ring: ccw(despike(close1(piece, r0))) };
        for (let it = 0; it < 30; it++) {
          const nc = notchCorners(r.ring, (p) => floorAt(p, r0));
          let done1 = false;
          for (const { a, v, b } of nc) {
            const la = Math.hypot(a[0] - v[0], a[1] - v[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
            const da: P = [(a[0] - v[0]) / la, (a[1] - v[1]) / la], db: P = [(b[0] - v[0]) / lb, (b[1] - v[1]) / lb];
            // Streifen der Dicke t längs der Verlängerung des anderen Schenkels in den Raum, so lang, wie der Raum dort reicht
            let best: { cut: Ring; area: number } | null = null;
            for (const [t, dt, dl] of [[la, da, db], [lb, db, da]] as [number, P, P][]) {
              // (Nutzer 09.12.2026: Nebenräume „müssen nicht jede Restfläche füllen“ – lieber größere Stellplätze und Gassen als kleinteilige,
              // verwinkelte Räume: Kerben bis 3 m Tiefe und 20 m² werden begradigt)
              if (t > 3.0 + 1e-6) continue;
              const inRoom = (x: number) => pointInRing([v[0] - dl[0] * x + dt[0] * t * 0.5, v[1] - dl[1] * x + dt[1] * t * 0.5], r.ring);
              let L = 0;
              const Lmax = Math.min(30, 10 / Math.max(t, 0.1));
              while (L < Lmax && inRoom(L + 0.05)) L += 0.05;
              if (L >= Lmax || L < 0.05) continue;
              L += 0.02;
              const cut: Ring = [v, [v[0] - dl[0] * L, v[1] - dl[1] * L], [v[0] - dl[0] * L + dt[0] * t, v[1] - dl[1] * L + dt[1] * t], [v[0] + dt[0] * t, v[1] + dt[1] * t]];
              if (L * t <= 20 && (!best || L * t < best.area)) best = { cut, area: L * t };
            }
            if (!best) continue;
            let u: MultiPolygon;
            try {
              u = polygonClipping.difference([closeRing(r.ring.map(([x, y]) => [R3(x), R3(y)] as P))] as Polygon, [closeRing(ccw(best.cut).map(([x, y]) => [R3(x), R3(y)] as P))] as Polygon);
            } catch {
              continue;
            }
            // ein Schnitt, der den Raum teilt (Hals zum Zugang an Schleuse oder Podest), unterbleibt – das abgetrennte Stück wäre ohne Tür
            if (u.filter((pg) => Math.abs(ringArea(openRing(pg[0]!))) >= ZONE_MIN_M2).length > 1) continue;
            const big = u.map((pg) => openRing(pg[0]!)).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)))[0];
            if (!big || Math.abs(ringArea(big)) < Math.abs(ringArea(r.ring)) - best.area - 2) continue;
            // auch kein Schnitt, der einen Hals schmaler 2 × OPEN_M hinterlässt (Nutzer 09.12.2026: hinter einer Schleuse verlor der
            // Nebenraum 73 m²) – beim Öffnen am Ende fiele das Stück dahinter weg
            if (open1(big).length > 1) continue;
            r.ring = ccw(despike(simplifyRing(big)));
            done1 = true;
            break;
          }
          if (!done1) break;
        }
        // Kamm aus den Schnitten (Zähne schmaler als 2 × OPEN_M) wieder öffnen: der größte Teil bleibt
        const fin = open1(r.ring).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)))[0];
        if (fin) r.ring = ccw(despike(fin));
        r.area = Math.round(Math.abs(ringArea(r.ring)) * 10) / 10;
        // kein Zwickel: schmaler als 1,5 m (kleinste Breite der Hülle) ist kein Raum – die Fläche bleibt Garagenboden
        const wMin = Math.min(...r.ring.map((a, i) => {
          const b = r.ring[(i + 1) % r.ring.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return Math.max(...r.ring.map((q) => Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / L));
        }));
        if (wMin < 1.5) continue;
        // kein Restzwickel (Nutzer 09.12.2026): unter ANC_MIN_M2, oder klein und verwinkelt (weniger als 70 % seiner konvexen Hülle)
        if (r.area < ANC_MIN_M2 || (r.area < 40 && r.area < 0.7 * Math.abs(ringArea(hullOf(r.ring))))) continue;
        cleaned.push(r);
      }
    }
    // Nebenräume an der Fassadenflucht (Nutzer 09.12.2026: „einfach die Treppenhäuser miteinander verbinden“, Wände unter den
    // Außenwänden der Obergeschosse): außerhalb der Gebäude bleibt nur, was mindestens BAND_MIN_M breit ist; der Rest ist Garagenboden
    // und wird blass gezeichnet (`rests`)
    if (hasBand) {
      // Nebenräume = das Band ohne Kerne und Schleusen (je zusammenhängendes Stück ein Raum, dem Haus darüber zugeordnet)
      try {
        const keepR = cleaned.filter((r) => r.kind !== 'ancillary');
        const tmpl = cleaned.filter((r) => r.kind === 'ancillary');
        let bm = bandMP;
        // außerhalb des Bands bleibt alles Garagenboden (keine Räume im Hof: gerade Front, Nutzer 09.12.2026)
        // Schleusen reichen vom Kern bis an die Garagenfläche (Nutzer 09.12.2026: Rechteck an der Längsseite des Kerns im Band; die
        // Garagentür liegt an der Bandkante, nicht in einem Nebenraum)
        const exitT = (p: V, d: V): number => {
          let t0 = Infinity;
          for (const pg of bm) for (const ring of pg) for (let i = 0; i + 1 < ring.length; i++) {
            const a = ring[i]!, b = ring[i + 1]!, ex = b[0] - a[0], ey = b[1] - a[1], den = d.x * ey - d.y * ex;
            if (Math.abs(den) < 1e-9) continue;
            const t = ((a[0] - p.x) * ey - (a[1] - p.y) * ex) / den, w = ((a[0] - p.x) * d.y - (a[1] - p.y) * d.x) / den;
            if (t > 1e-6 && w >= 0 && w <= 1) t0 = Math.min(t0, t);
          }
          return t0;
        };
        for (let ri = 0; ri < keepR.length; ri++) {
          const r = keepR[ri]!;
          if (r.kind !== 'airlock' || r.ring.length !== 4) continue;
          const qv = r.ring.map(toV), K = cores.reduce((bk, k) => (Math.min(...qv.map((v) => segDistMin(v, k))) < Math.min(...qv.map((v) => segDistMin(v, bk))) ? k : bk), cores[0]!);
          let ei = 0, bestD = Infinity;
          for (let i = 0; i < 4; i++) { const a = qv[i]!, b = qv[(i + 1) % 4]!, dd = segDistMin({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, K); if (dd < bestD) { bestD = dd; ei = i; } }
          if (bestD > 0.2) continue;
          const c0 = qv[ei]!, c1 = qv[(ei + 1) % 4]!, f0 = qv[(ei + 2) % 4]!, f1 = qv[(ei + 3) % 4]!;
          const Le = Math.hypot(c1.x - c0.x, c1.y - c0.y) || 1, e = { x: (c1.x - c0.x) / Le, y: (c1.y - c0.y) / Le };
          const cm = { x: (c0.x + c1.x) / 2, y: (c0.y + c1.y) / 2 }, fm = { x: (f0.x + f1.x) / 2, y: (f0.y + f1.y) / 2 };
          const Ld = Math.hypot(fm.x - cm.x, fm.y - cm.y) || 1, d = { x: (fm.x - cm.x) / Ld, y: (fm.y - cm.y) / Ld };
          // liegt die Schleuse schon im Band und mit einer Seite an der Garagenfläche, bleibt sie; steht sie im Hof (außerhalb des Bands),
          // wandert sie an die Längsseite des Kerns ins Band
          const qmp = ringMP(ccw(r.ring));
          const inBandA = polygonClipping.intersection(qmp, bm).reduce((n0, pg) => n0 + Math.abs(ringArea(openRing(pg[0]!))), 0);
          const share = inBandA / Math.max(1e-6, Math.abs(ringArea(r.ring)));
          const sgnQ = Math.sign(ringArea(r.ring)) || 1;
          const floorEdge = qv.some((a0, i) => {
            const b0 = qv[(i + 1) % 4]!, L0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, n0 = { x: ((b0.y - a0.y) / L0) * sgnQ, y: (-(b0.x - a0.x) / L0) * sgnQ };
            const m0 = { x: (a0.x + b0.x) / 2 + n0.x * 0.4, y: (a0.y + b0.y) / 2 + n0.y * 0.4 };
            return !inMP(m0, bm) && pointInRing([m0.x, m0.y], P0.map(toP)) && floorPt(m0);
          });
          if (share > 0.5 && floorEdge) continue;
          void share;
          // drei Lagen: vom Kern weg verlängert (d) oder an der Kernwand entlang über die Kernecke hinaus (±e); die kürzeste, die auf
          // Garagenfläche endet (nicht an der Außenwand, nicht in einem Kern)
          const lerp = (a: V, b: V, k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
          const opts: { a: V; b: V; dir: V; make: (t: number) => V[]; pen?: number }[] = [
            { a: f0, b: f1, dir: d, make: (t) => [c0, c1, { x: f0.x + d.x * t, y: f0.y + d.y * t }, { x: f1.x + d.x * t, y: f1.y + d.y * t }] },
            { a: c1, b: f0, dir: e, make: (t) => [c0, { x: c1.x + e.x * t, y: c1.y + e.y * t }, { x: f0.x + e.x * t, y: f0.y + e.y * t }, f1] },
            { a: f1, b: c0, dir: { x: -e.x, y: -e.y }, make: (t) => [{ x: c0.x - e.x * t, y: c0.y - e.y * t }, c1, f0, { x: f1.x - e.x * t, y: f1.y - e.y * t }] },
          ];
          // schmale Lagen quer zum Kern (Prüfung ug.airlockSize: 4,5–14 m²): AIRLOCK_W + 0,3 breit an beiden Enden der Kernkante
          if (Le > AIRLOCK_W + 0.6) {
            const Wn = AIRLOCK_W + 0.3;
            for (const s0 of [0, Le - Wn]) {
              const a0 = { x: c0.x + e.x * s0, y: c0.y + e.y * s0 }, a1 = { x: a0.x + e.x * Wn, y: a0.y + e.y * Wn };
              const b1 = { x: a1.x + d.x * Ld, y: a1.y + d.y * Ld }, b0 = { x: a0.x + d.x * Ld, y: a0.y + d.y * Ld };
              opts.push({ a: b1, b: b0, dir: d, pen: 0.5, make: (t) => [a0, a1, { x: b1.x + d.x * t, y: b1.y + d.y * t }, { x: b0.x + d.x * t, y: b0.y + d.y * t }] });
            }
          }
          // schmale Lagen an der Kernwand entlang (die Schleuse liegt quer am Kern, die Garage seitlich): AIRLOCK_W + 0,3 breit an der Kernwand
          if (Ld > AIRLOCK_W + 0.6) {
            const Wn = AIRLOCK_W + 0.3;
            for (const sg of [1, -1]) {
              const es = { x: e.x * sg, y: e.y * sg };
              const a0 = sg > 0 ? c1 : c0, b0 = sg > 0 ? c0 : c1;
              const a1 = { x: a0.x + d.x * Wn, y: a0.y + d.y * Wn }, b1 = { x: b0.x + d.x * Wn, y: b0.y + d.y * Wn };
              opts.push({ a: a0, b: a1, dir: es, pen: 0.5, make: (t) => (sg > 0 ? [b0, { x: a0.x + es.x * t, y: a0.y + es.y * t }, { x: a1.x + es.x * t, y: a1.y + es.y * t }, b1] : [{ x: a0.x + es.x * t, y: a0.y + es.y * t }, b0, b1, { x: a1.x + es.x * t, y: a1.y + es.y * t }]) });
            }
          }
          // Rückfall: liegt die Schleuse auf der falschen Seite des Kerns (zur Außenwand), ein neues Rechteck an einer anderen Podestkante,
          // quer zum Kern bis auf die Garagenfläche
          const kc0 = { x: K.reduce((a0, v) => a0 + v.x, 0) / K.length, y: K.reduce((a0, v) => a0 + v.y, 0) / K.length };
          const sl = slots.find((x) => Math.hypot(x.K.reduce((a0, v) => a0 + v.x, 0) / x.K.length - kc0.x, x.K.reduce((a0, v) => a0 + v.y, 0) / x.K.length - kc0.y) < 0.05);
          for (const [sa, sb] of sl?.segs ?? []) {
            const Ls = Math.hypot(sb.x - sa.x, sb.y - sa.y);
            if (Ls < DOOR_W + 0.2) continue;
            const es = { x: (sb.x - sa.x) / Ls, y: (sb.y - sa.y) / Ls };
            let ns = { x: -es.y, y: es.x };
            const sm = { x: (sa.x + sb.x) / 2, y: (sa.y + sb.y) / 2 };
            if ((sm.x - kc0.x) * ns.x + (sm.y - kc0.y) * ns.y < 0) ns = { x: -ns.x, y: -ns.y };
            // an der Kernwand entlang (Streifen AIRLOCK_W breit vor der Podestkante) bis zur Bandkante
            for (const sgn of [1, -1]) {
              const ee = { x: es.x * sgn, y: es.y * sgn };
              const a1 = sgn > 0 ? sb : sa, a0 = sgn > 0 ? sa : sb;
              const w1 = { x: a1.x + ns.x * AIRLOCK_W, y: a1.y + ns.y * AIRLOCK_W }, w0 = { x: a0.x + ns.x * AIRLOCK_W, y: a0.y + ns.y * AIRLOCK_W };
              opts.push({ a: a1, b: w1, dir: ee, pen: 1, make: (t) => [a0, { x: a1.x + ee.x * t, y: a1.y + ee.y * t }, { x: w1.x + ee.x * t, y: w1.y + ee.y * t }, w0] });
            }
            const W = Math.min(Ls, Math.max(AIRLOCK_W, 2.0));
            for (const s0 of [0, (Ls - W) / 2, Ls - W]) {
              const b0 = { x: sa.x + es.x * s0, y: sa.y + es.y * s0 }, b1 = { x: b0.x + es.x * W, y: b0.y + es.y * W };
              opts.push({ a: b1, b: b0, dir: ns, pen: 3, make: (t) => [b0, b1, { x: b1.x + ns.x * t, y: b1.y + ns.y * t }, { x: b0.x + ns.x * t, y: b0.y + ns.y * t }] });
            }
          }
          let pick: { t: number; q: V[]; rm: number[] } | null = null;
          for (const o of opts) {
            const probes = [0.5, 0.1, 0.9].map((k) => { const p0 = lerp(o.a, o.b, k); return { x: p0.x - o.dir.x * 0.05, y: p0.y - o.dir.y * 0.05 }; });
            if (!inMP(probes[0]!, bm) && !(o.pen === undefined && probes.every((p0) => !inMP(p0, bm)) && polygonClipping.intersection(ringMP(ccw(r.ring)), bm).length > 0)) continue;
            // über Nähte zwischen Bandstücken hinweg bis auf Fläche außerhalb des Bands
            const exitFull = (p0: V, dd: V): number => {
              let acc = 0, q0 = p0;
              for (let n = 0; n < 6; n++) {
                const tt = exitT(q0, dd);
                if (!Number.isFinite(tt)) return Infinity;
                acc += tt;
                const nx2 = { x: q0.x + dd.x * (tt + 0.03), y: q0.y + dd.y * (tt + 0.03) };
                if (!inMP(nx2, bm)) return acc;
                acc += 0.03; q0 = nx2;
              }
              return Infinity;
            };
            // liegt die Kante schon an der Bandkante (t ≈ 0), bleibt die Lage – nur der Platz davor weicht
            const t = Math.max(0, Math.max(...probes.map((p0) => (inMP(p0, bm) ? exitFull(p0, o.dir) : 0))) - 0.05);
            // quer zum Kern (d) gilt bis 1 m länger als die Lagen an der Kernwand entlang (gerade Front)
            const tw0 = (o.dir === d ? t - 1 : t) + (o.pen ?? 0);
            if (t > 9 || (pick && tw0 >= pick.t)) continue;
            // dahinter liegt befahrbare Garagenfläche: 0,4 m und 2,5 m weiter innen, nicht im Band, nicht an der Außenwand
            const mo = lerp(o.a, o.b, 0.5);
            // vor der Garagentür Fahrfläche; liegt dort ein Stellplatz, weicht er (Gehweg zur Gasse, Nutzer 08.12.2026: „der erste von drei
            // Stellplätzen darunter entfällt“) – das kostet wie 6 m Schleuse
            const rm = new Set<number>();
            const floorAt = (k: number) => {
              const b0 = { x: mo.x + o.dir.x * (t + k), y: mo.y + o.dir.y * (t + k) };
              if (!pointInRing([b0.x, b0.y], P0.map(toP)) || segDistMin(b0, P0) < 0.3 || inMP(b0, bm) || cores.some((kk) => pointInRing([b0.x, b0.y], kk.map(toP)))) return false;
              const kc = cellAt(g, b0);
              // Zone außerhalb des Bands ist Garagenboden (sie wird kein Raum)
              if (floorPt(b0) || (kc >= 0 && cls[kc] === Cls.Zone)) return true;
              if (kc >= 0 && cls[kc] === Cls.Spot && g.spot[kc]! >= 0) { rm.add(g.spot[kc]!); return true; }
              return false;
            };
            if (!floorAt(0.4) || !floorAt(1.3) || !floorAt(2.5)) continue;
            const tw = tw0 + 6 * rm.size;
            if (pick && tw >= pick.t) continue;
            const q = o.make(t), nq = q.map(toP);
            if (Math.abs(ringArea(nq)) > 14) continue;
            const hits = (k: V[]) => polygonClipping.intersection(ringMP(ccw(nq)), ringMP(ccw(k.map(toP)))).some((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 0.05);
            if (cores.some(hits) || (ramp && hits(ramp))) continue;
            pick = { t: tw, q, rm: [...rm] };
          }
          // letzter Rückfall (Podest nur zur Außenwand): die Schleuse läuft an der Kernwand entlang über die Kernecke hinaus und dort
          // in Gangbreite quer bis auf die Garagenfläche (ein Winkel statt einer Schleuse ohne Garagentür)
          if (!pick) {
            const Wl = AIRLOCK_W;
            for (const sg of [1, -1]) {
              const es = { x: e.x * sg, y: e.y * sg };
              const ext = Math.max(...K.map((v) => (v.x - cm.x) * es.x + (v.y - cm.y) * es.y));
              const o = ext - Le / 2 + Wl;
              if (o > 7.5) continue;
              const r1 = sg > 0 ? [c0, { x: c1.x + es.x * o, y: c1.y + es.y * o }, { x: f0.x + es.x * o, y: f0.y + es.y * o }, f1] : [{ x: c0.x + es.x * o, y: c0.y + es.y * o }, c1, f0, { x: f1.x + es.x * o, y: f1.y + es.y * o }];
              // Gang: zwischen ext und ext + Wl längs der Kernwand, von der fernen Kante der Schleuse gegen d bis auf Garagenfläche
              const dn = { x: -d.x, y: -d.y };
              const fl = Math.max(...[f0, f1].map((v) => (v.x - cm.x) * d.x + (v.y - cm.y) * d.y));
              const at = (u: number, w: number): V => ({ x: cm.x + es.x * u + d.x * w, y: cm.y + es.y * u + d.y * w });
              const ps = [ext + 0.1, ext + Wl / 2, ext + Wl - 0.1].map((u) => at(u, fl - 0.3));
              if (!ps.every((p0) => inMP(p0, bm))) continue;
              let t = 0;
              for (const p0 of ps) { let acc = 0, q0 = p0, ok = false; for (let n = 0; n < 6; n++) { const tt = exitT(q0, dn); if (!Number.isFinite(tt)) break; acc += tt; const nx2 = { x: q0.x + dn.x * (tt + 0.03), y: q0.y + dn.y * (tt + 0.03) }; if (!inMP(nx2, bm)) { ok = true; break; } acc += 0.03; q0 = nx2; } if (!ok) { t = Infinity; break; } t = Math.max(t, acc); }
              t += 0.25;
              if (!(t > 0.5) || t > 16) continue;
              const mo = at(ext + Wl / 2, fl - t);
              const rm = new Set<number>();
              const floorAt = (k: number) => {
                const b0 = { x: mo.x + dn.x * k, y: mo.y + dn.y * k };
                if (!pointInRing([b0.x, b0.y], P0.map(toP)) || segDistMin(b0, P0) < 0.3 || inMP(b0, bm) || cores.some((kk) => pointInRing([b0.x, b0.y], kk.map(toP)))) return false;
                const kc = cellAt(g, b0);
                if (floorPt(b0) || (kc >= 0 && cls[kc] === Cls.Zone)) return true;
                if (kc >= 0 && cls[kc] === Cls.Spot && g.spot[kc]! >= 0) { rm.add(g.spot[kc]!); return true; }
                return false;
              };
              if (!floorAt(0.4) || !floorAt(1.3) || !floorAt(2.5)) continue;
              const r2 = [at(ext, fl), at(ext + Wl, fl), at(ext + Wl, fl - t), at(ext, fl - t)];
              const u = polygonClipping.union(ringMP(ccw(r1.map(toP))), ringMP(ccw(r2.map(toP))));
              if (u.length !== 1) continue;
              const ring0 = openRing(u[0]![0]!);
              const hits = (k: V[]) => polygonClipping.intersection([u[0]!], ringMP(ccw(k.map(toP)))).some((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 0.05);
              if (cores.some(hits) || (ramp && hits(ramp))) continue;
              if (Math.abs(ringArea(ring0)) > 14) continue;
              const tw = t + o + 6 * rm.size + 4;
              if (pick && tw >= pick.t) continue;
              pick = { t: tw, q: simplifyRing(ring0).map(toV), rm: [...rm] };
            }
          }
          if (!pick) continue;
          for (const si of pick.rm) {
            const sp = spots0[si];
            const at = sp ? spots.indexOf(sp) : -1;
            if (at >= 0) spots.splice(at, 1);
            removedSpots.add(si);
          }
          const nq: P[] = pick.q.map(toP);
          const ring = ccw(nq);
          keepR[ri] = { ...r, ring, area: Math.round(Math.abs(ringArea(ring)) * 10) / 10 };
        }
        const cut = [...cores.map((K) => K.map(toP)), ...keepR.map((r) => r.ring)];
        if (cut.length) bm = polygonClipping.difference(bm, ...cut.map((r) => ringMP(ccw(r))));
        const inner = (q: P[]): V => {
          for (let i = 0; i < q.length; i++) {
            const a = q[i]!, b = q[(i + 1) % q.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (L < 0.5) continue;
            const m = { x: (a[0] + b[0]) / 2 - ((b[1] - a[1]) / L) * 0.3, y: (a[1] + b[1]) / 2 + ((b[0] - a[0]) / L) * 0.3 };
            if (pointInRing([m.x, m.y], q)) return m;
          }
          return toV(q[0]!);
        };
        const next: GarageRoom[] = [...keepR];
        // Stücke mit Loch (Hof eines U- oder Ringbaus) an einer Geraden durch das Loch teilen (ein Raum = ein Ring)
        const noHoles = (m: MultiPolygon, depth = 0): MultiPolygon => m.flatMap((pg) => {
          if (pg.length < 2 || depth > 8) return [pg];
          const h = openRing(pg[1]!), cx = h.reduce((a, v) => a + v[0], 0) / h.length, cy = h.reduce((a, v) => a + v[1], 0) / h.length, B = 1e4;
          // Schnitt quer zum Band: die Kantenrichtung des Lochs (Kern) mit dem kürzesten Weg zum Außenrand
          const outerR = openRing(pg[0]!).map(toV);
          const rayLen = (d: V) => {
            let t0 = Infinity;
            for (let i = 0; i < outerR.length; i++) {
              const a = outerR[i]!, b = outerR[(i + 1) % outerR.length]!, ex = b.x - a.x, ey = b.y - a.y, den = d.x * ey - d.y * ex;
              if (Math.abs(den) < 1e-9) continue;
              const t = ((a.x - cx) * ey - (a.y - cy) * ex) / den, u = ((a.x - cx) * d.y - (a.y - cy) * d.x) / den;
              if (t > 1e-6 && u >= 0 && u <= 1) t0 = Math.min(t0, t);
            }
            return t0;
          };
          let dir = { x: 1, y: 0 }, bestL = Infinity;
          for (let i = 0; i < Math.min(h.length, 4); i++) {
            const a = h[i]!, b = h[(i + 1) % h.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (L < 0.3) continue;
            const d = { x: (b[0] - a[0]) / L, y: (b[1] - a[1]) / L };
            const len = Math.min(rayLen(d), rayLen({ x: -d.x, y: -d.y }));
            if (len < bestL) { bestL = len; dir = d; }
          }
          const nx = -dir.y, ny = dir.x;
          const P4 = (sg: number): MultiPolygon => [[[[cx - dir.x * B, cy - dir.y * B], [cx + dir.x * B, cy + dir.y * B], [cx + dir.x * B + nx * B * sg, cy + dir.y * B + ny * B * sg], [cx - dir.x * B + nx * B * sg, cy - dir.y * B + ny * B * sg], [cx - dir.x * B, cy - dir.y * B]].map(([x, y]) => [R3(x!), R3(y!)] as P)]];
          const lo = P4(1), hi = P4(-1);
          return noHoles([...polygonClipping.intersection([pg], lo), ...polygonClipping.intersection([pg], hi)], depth + 1);
        });
        bm = noHoles(bm);
        for (const pg of bm) {
          const q = ccw(despike(simplifyRing(openRing(pg[0]!))));
          const a = Math.round(Math.abs(ringArea(q)) * 10) / 10;
          if (a < ANC_MIN_M2) { rests.push(q); continue; }
          const m = inner(q);
          const h = houses.find((x) => pointInRing([m.x, m.y], x.foot.map(toP))) ?? houses.reduce((bh, x) => (Math.min(...x.cores.map((c) => Math.hypot(c[0] - m.x, c[1] - m.y))) < Math.min(...bh.cores.map((c) => Math.hypot(c[0] - m.x, c[1] - m.y))) ? x : bh), houses[0]!);
          const t = tmpl.find((r) => r.building === h.id) ?? tmpl[0];
          next.push({ ...(t ?? { kind: 'ancillary', label: label.ancillary! }), building: h.id, ring: q, area: a, doors: undefined } as GarageRoom);
        }
        cleaned.splice(0, cleaned.length, ...next);
        // Garagenboden, den weder Stellplatz noch Gasse noch Fahrweg braucht (Hof neben der Rampe, Zwickel an der Außenwand): blasse
        // Restfläche wie die Stellplätze (Nutzer 09.12.2026), keine leere Fläche
        try {
          const used: MultiPolygon[] = [bandMP, ...cores.map((K) => ringMP(ccw(K.map(toP)))), ...next.map((r) => ringMP(ccw(r.ring))), ...spots.map((sp) => ringMP(ccw(sp.map(toP))))];
          for (const sp of spots) { const si = spots0.indexOf(sp); const ln = si >= 0 ? laneOfSpot[si] : undefined; if (ln) used.push(ringMP(ccw(ln.map(toP)))); }
          for (const dv of lay1.drives ?? []) if (dv.length >= 3) used.push(ringMP(ccw(dv.map(toP))));
          if (ramp) used.push(ringMP(ccw(ramp.map(toP))));
          if (rz) for (const z of [rz.occupied, ...rz.maneuvering]) used.push(ringMP(ccw(z.map(toP))));
          const left = polygonClipping.difference(ringMP(P0.map(toP)), ...used);
          // Fahrweg zwischen Gassen (an zwei oder mehr Gassen oder an der Mündung) bleibt Fahrfläche; Restfläche ist nur eine Ecke an
          // höchstens einer Gasse
          const lanesQ = spots.map((sp) => { const si = spots0.indexOf(sp); return si >= 0 ? laneOfSpot[si] : undefined; }).filter((x): x is V[] => !!x);
          const mouthZ = rz ? [rz.occupied, ...rz.maneuvering] : [];
          for (const pg of left) {
            const q = openRing(pg[0]!);
            if (Math.abs(ringArea(q)) < 4) continue;
            const qv2 = q.map(toV);
            const near = (z: V[]) => qv2.some((v) => segDistMin(v, z) < 0.1) || z.some((v) => segDistMin(v, qv2) < 0.1);
            if (mouthZ.some(near)) continue;
            // Gassen derselben Reihe zählen einmal (benachbarte Gassen berühren sich)
            const hit = lanesQ.filter(near);
            const par = hit.map((_, i) => i);
            const fd = (i: number): number => (par[i] === i ? i : (par[i] = fd(par[i]!)));
            for (let i = 0; i < hit.length; i++) for (let j = i + 1; j < hit.length; j++) if (hit[i]!.some((v) => segDistMin(v, hit[j]!) < 0.1)) par[fd(i)] = fd(j);
            const groups = new Set(hit.map((_, i) => fd(i))).size;
            if (groups <= 1) rests.push(ccw(simplifyRing(q)));
          }
        } catch { /* ohne Restflächen */ }
      } catch {
        // Rückfall: die bereinigten Räume bleiben
      }
    } else if (feetP.length) {
      try {
        const outl = ringMP(P0.map(toP));
        const feetMP = feetP.map((f) => ringMP(ccw(f))[0]!);
        const bandMP = polygonClipping.intersection(polygonClipping.union(feetMP[0]!, ...feetMP.slice(1)), outl);
        const next: GarageRoom[] = [];
        for (const r of cleaned) {
          if (r.kind !== 'ancillary') { next.push(r); continue; }
          const rm = ringMP(r.ring);
          const inside = polygonClipping.intersection(rm, bandMP);
          const outside = polygonClipping.difference(rm, bandMP);
          const wide = outside.length && outside.reduce((n, pg) => n + Math.abs(ringArea(openRing(pg[0]!))), 0) > 0.5 ? polygonClipping.intersection(dilSq(eroSq(outside, BAND_MIN_M / 2), BAND_MIN_M / 2), outside) : [];
          let keep = inside.length && wide.length ? polygonClipping.union(inside, wide) : inside.length ? inside : wide;
          // dünne Spalten (unter 1 m, etwa zwischen Fassadenflucht und Außenwand oder neben der Schleuse) und Splitter unter 4 m² bleiben beim
          // Raum: keine Nische
          const thin = polygonClipping.difference(rm, keep).filter((pg) => { const q = openRing(pg[0]!), a = Math.abs(ringArea(q)); const per = q.reduce((n, v, i) => n + Math.hypot(q[(i + 1) % q.length]![0] - v[0], q[(i + 1) % q.length]![1] - v[1]), 0); return a < 4 || (2 * a) / (per || 1) < 0.5; });
          if (thin.length && keep.length) keep = polygonClipping.union(keep, thin);
          for (const pg of polygonClipping.difference(rm, keep)) { const q = openRing(pg[0]!); if (Math.abs(ringArea(q)) >= 0.5) rests.push(ccw(simplifyRing(q))); }
          for (const pg of keep) {
            const q = ccw(despike(simplifyRing(openRing(pg[0]!))));
            const a = Math.round(Math.abs(ringArea(q)) * 10) / 10;
            // ein Stück ohne Schleuse und ohne Kern daneben wäre eine Insel ohne Zugang: Garagenboden
            const qa = q.map(toV);
            // (unter 40 m² nur an einer Schleuse: an der Kernwand allein läge die Tür abseits des Podests)
            const linked = cleaned.some((x) => x.kind === 'airlock' && x.ring.some((v) => segDistMin(toV(v), qa) < 0.15)) || (a >= 40 && cores.some((K) => qa.some((v) => segDistMin(v, K) < 0.15) || K.some((v) => segDistMin(v, qa) < 0.15)));
            if (a >= ANC_MIN_M2 && linked) next.push({ ...r, ring: q, area: a });
            else rests.push(q);
          }
        }
        // kleine Restflächen in einer einspringenden Ecke eines Raums füllen sie auf (gerade Front statt Nische)
        const reflex = (q: Ring) => { const sg = Math.sign(ringArea(q)) || 1; let n = 0; for (let i = 0; i < q.length; i++) { const o = q[(i + q.length - 1) % q.length]!, v = q[i]!, w = q[(i + 1) % q.length]!; if (sg * ((v[0] - o[0]) * (w[1] - v[1]) - (v[1] - o[1]) * (w[0] - v[0])) < -1e-3) n++; } return n; };
        for (let k = rests.length - 1; k >= 0; k--) {
          const q = rests[k]!;
          if (Math.abs(ringArea(q)) > 8) continue;
          for (let m = 0; m < next.length; m++) {
            const r = next[m]!;
            if (r.kind !== 'ancillary') continue;
            const u = polygonClipping.union(ringMP(r.ring), ringMP(q));
            if (u.length !== 1 || u[0]!.length !== 1) continue;
            const uq = ccw(despike(simplifyRing(openRing(u[0]![0]!))));
            if (reflex(uq) >= reflex(r.ring)) continue;
            next[m] = { ...r, ring: uq, area: Math.round(Math.abs(ringArea(uq)) * 10) / 10 };
            rests.splice(k, 1);
            break;
          }
        }
        cleaned.splice(0, cleaned.length, ...next);
      } catch {
        // Rückfall: die bereinigten Räume bleiben
      }
    }
    rooms.splice(0, rooms.length, ...cleaned);
  }
  // ---- Schleppkurve hinter der Rampe (Nutzer 10.12.2026: „ein Auto kam fast nie um die Kurve, ohne mit einem Stellplatz oder Nebenraum
  // zu kollidieren“; Vorbild Spacio): die Lage mit den wenigsten getroffenen Plätzen und am wenigsten Nebenraum, nie durch Kern oder
  // Schleuse. Nebenräume geben der überstrichenen Fläche nach (vor den Türen, die an die beschnittenen Räume kommen), Stellplätze darin
  // entfallen – ihre Fläche ist Fahrfläche
  let spotsT = spots;
  let turnBodies: V[][] | null = null;
  if (ramp && ramp.length === 4) {
    const ringV = (r: GarageRoom) => r.ring.map(toV);
    const soft = rooms.filter((r) => r.kind !== 'airlock');
    const t = rampTurnClear(ramp, outline, cores, rooms.filter((r) => r.kind === 'airlock').map(ringV), spots, props.aisleWidth ?? 6.5, soft.map(ringV));
    spotsT = t.spots;
    turnBodies = t.bodies;
    if (t.bodies) {
      try {
        const sweep = rampSweep(t.bodies);
        if (!sweep) throw new Error('Schleppkurve nicht vereinigbar');
        const next: GarageRoom[] = [];
        for (const r of rooms) {
          if (r.kind === 'airlock') { next.push(r); continue; }
          // ein kleiner Nebenraum an der Kurve (überlappt oder angrenzend – auch an der Kurve, der das Band schon nachgab) entfällt ganz
          // (Garagenboden) statt angeschnitten zu werden; nur große Räume weichen mit einer Kerbe
          const rv = r.ring.map(toV);
          const near = [sweep, ...(bandSweep ? [bandSweep] : [])].some((m) => m.some((pg) => { const q = openRing(pg[0]!).map(toV); return rv.some((v) => segDistMin(v, q) < 0.3) || q.some((v) => segDistMin(v, rv) < 0.3); }));
          if (near && r.area <= SWEEP_DROP_M2) continue;
          if (!polygonClipping.intersection([closeRing(r.ring)], sweep).some((pg) => Math.abs(ringArea(openRing(pg[0]!))) > 0.05)) { next.push(r); continue; }
          for (const pg of polygonClipping.difference([closeRing(r.ring)], sweep)) {
            const ring = ccw(simplifyRing(openRing(pg[0]!)));
            const area = Math.abs(ringArea(ring));
            // Zwickel unter 4 m² werden Garagenboden
            if (ring.length >= 3 && area >= 4) next.push({ ...r, ring, area: Math.round(area * 10) / 10, doors: [] });
          }
        }
        rooms.splice(0, rooms.length, ...next);
      } catch {
        /* Schnitt gescheitert: Räume wie geplant */
      }
    }
  }
  // Räume als Hindernis der Fahrprüfung, ohne Rampe, Abfahrt und Schleppkurve: ein Raum, der dort anliegt, verdeckte sonst den Start der
  // Prüfung, und alles galt als unerreichbar
  const reachClear: MultiPolygon = (() => {
    if (!ramp || ramp.length !== 4) return [];
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
    try {
      const z = rampZones(ramp, props.aisleWidth ?? 6.5);
      const sw0 = turnBodies ? rampSweep(turnBodies) : null;
      return polygonClipping.union(mq(z.occupied), ...z.maneuvering.map(mq), ...(sw0 ? [sw0] : []));
    } catch {
      return [];
    }
  })();
  // Garagenboden nach einer Raumänderung (Nutzer 10.12.2026: „Löcher im Grundriss“): kein Bodenstück darf von der Fahrfläche abgeschnitten
  // werden, und jede Schleuse behält Anschluss an sie (Fahrfläche = das Stück an der Rampenmündung, sonst das größte)
  // Achsen der Garage (längste Umrisskante) für Erosion/Dilatation; ein Durchgang unter 1 m zählt nicht als Anschluss
  const fAx = (() => {
    let bl = 0, du = { x: 1, y: 0 };
    outline.forEach((a, k) => { const b = outline[(k + 1) % outline.length]!; const l = Math.hypot(b.x - a.x, b.y - a.y); if (l > bl) { bl = l; du = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; } });
    return { du, dv: { x: -du.y, y: du.x } };
  })();
  const floorParts = (rs: GarageRoom[]): { fl: MultiPolygon; main: MultiPolygon } => {
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    const rnd = (m: MultiPolygon): MultiPolygon => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R4(x), R4(y)] as P)));
    const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
    const fl = polygonClipping.difference(mq(outline), ...rs.map((r) => mq(r.ring.map(toV))), ...cores.map(mq), ...(ramp && ramp.length === 4 ? [mq(ramp)] : []));
    const er = rnd(erodeAx(fl, 0.5, fAx.du, fAx.dv));
    const areaPg = (pg: P[][]) => pg.reduce((u, r, i) => u + (i ? -1 : 1) * Math.abs(ringArea(openRing(r))), 0);
    let k = -1;
    if (ramp && ramp.length === 4) {
      const e0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, e1 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
      const L = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1;
      for (const t of [1.5, 3, 5]) {
        const pm = { x: e1.x + ((e1.x - e0.x) / L) * t, y: e1.y + ((e1.y - e0.y) / L) * t };
        k = er.findIndex((pg) => inMP(pm, [pg]));
        if (k >= 0) break;
      }
    }
    if (k < 0 && er.length) k = er.reduce((bb, pg, j) => (areaPg(pg) > areaPg(er[bb]!) ? j : bb), 0);
    const main = k >= 0 ? polygonClipping.intersection(rnd(dilateAx([er[k]!], 0.5, fAx.du, fAx.dv)), fl) : fl;
    return { fl, main };
  };
  const floorState = (rs: GarageRoom[]): { holes: number; air: number } => {
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
    const areaM = (m: MultiPolygon) => m.reduce((t, pg) => t + pg.reduce((u, r, i) => u + (i ? -1 : 1) * Math.abs(ringArea(openRing(r))), 0), 0);
    try {
      const { fl, main } = floorParts(rs);
      const holes = Math.max(0, areaM(fl) - areaM(main));
      const air = rs.filter((r) => r.kind === 'airlock').filter((r) => {
        const pad = mq(hullV(r.ring.flatMap((v) => [-1.0, 1.0].flatMap((dx) => [-1.0, 1.0].map((dy) => ({ x: v[0] + dx, y: v[1] + dy }))))));
        return areaM(polygonClipping.intersection(pad, main)) > 1;
      }).length;
      return { holes, air };
    } catch {
      return { holes: 0, air: 0 };
    }
  };
  const floorOk = (next: GarageRoom[]): boolean => {
    const a = floorState(rooms), b = floorState(next);
    return b.holes <= a.holes + 1 && b.air >= a.air;
  };
  const reachObs = (rs: V[][]): V[][] => {
    if (!reachClear.length) return rs;
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    return rs.flatMap((q) => {
      try {
        return polygonClipping.difference([[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]], reachClear).filter((pg) => pg.length === 1).map((pg) => openRing(pg[0]!).map(toV));
      } catch {
        return [q];
      }
    });
  };
  // ---- Restfläche an der Rampe (Nutzer 10.12.2026: „ungenutzte Fläche an der Rampe zu Nebenräumen und Stellplätzen erweitern“): freier
  // Boden bis 15 m um die Rampe, der weder Kurve, Abfahrt, Platz noch Gasse vor einem Platz ist, wird dem Nebenraum zugeschlagen, an den er
  // grenzt – nur, wenn danach kein Platz seine Zufahrt verliert
  if (ramp && ramp.length === 4 && rooms.some((r) => r.kind !== 'airlock')) {
    try {
      const R4 = (x: number) => Math.round(x * 1000) / 1000;
      const mpq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
      const aisle = props.aisleWidth ?? 6.5;
      const laneOf = (q: V[]): V[] => { const n = aisleDir(q); return [q[0]!, q[1]!, { x: q[1]!.x + n.x * aisle, y: q[1]!.y + n.y * aisle }, { x: q[0]!.x + n.x * aisle, y: q[0]!.y + n.y * aisle }]; };
      const e0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, e1 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
      const Lr = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1, u = { x: (e1.x - e0.x) / Lr, y: (e1.y - e0.y) / Lr }, wv = { x: -u.y, y: u.x };
      const hw = Math.max(Math.hypot(ramp[1]!.x - ramp[0]!.x, ramp[1]!.y - ramp[0]!.y), aisle) / 2 + 0.9, k = 2 * aisle;
      const mouthLane = [{ x: e1.x + wv.x * hw, y: e1.y + wv.y * hw }, { x: e1.x + u.x * k + wv.x * hw, y: e1.y + u.y * k + wv.y * hw }, { x: e1.x + u.x * k - wv.x * hw, y: e1.y + u.y * k - wv.y * hw }, { x: e1.x - wv.x * hw, y: e1.y - wv.y * hw }];
      // mit Schleppkurve hält sie die Abfahrt frei, sonst der gerade Streifen vor der Mündung
      const sw = turnBodies ? rampSweep(turnBodies) : null;
      const clips: MultiPolygon[] = [...cores, ramp, ...(sw ? [] : [mouthLane]), ...spotsT, ...spotsT.map(laneOf)].map(mpq);
      if (sw) clips.push(sw);
      // Rampe, Abfahrt und Wendefläche davor bleiben frei (die Fahrprüfung nimmt sie aus den Räumen heraus)
      if (reachClear.length) clips.push(reachClear);
      // gerade Wände statt der Kurve folgen (Nutzer 10.12.2026): ein Nebenraum wächst über eine seiner Kanten als Rechteck in die freie
      // Fläche, so tief, wie nichts im Weg ist; er bleibt so rechtwinklig wie vorher
      const areaMP = (m: MultiPolygon) => m.reduce((t, pg) => t + pg.reduce((u, r, i) => u + (i ? -1 : 1) * Math.abs(ringArea(openRing(r))), 0), 0);
      // vor jeder Schleuse bleibt Garagenboden für ihre Tür (1,5 m rundum)
      const airPads = rooms.filter((r) => r.kind === 'airlock').map((r) => mpq(hullV(r.ring.flatMap((v) => [-1.5, 1.5].flatMap((dx) => [-1.5, 1.5].map((dy) => ({ x: v[0] + dx, y: v[1] + dy })))))));
      // Rechteck-Vorprüfung (Performance 11.12.2026): getrennte Umgebungsrechtecke schneiden sich nicht – der Schnitt entfällt, Ergebnis gleich
      const hits = (m: MultiPolygon, c: MultiPolygon) => { const a = mpBox(m), b = mpBox(c); return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]) && areaMP(polygonClipping.intersection(m, c)) > 0.05; };
      const outlineMP = mpq(outline);
      const blocked = (q: V[], skip: number): boolean => {
        const m = mpq(q);
        for (const c of airPads) if (hits(m, c)) return true;
        if (areaMP(polygonClipping.difference(m, outlineMP)) > 0.05) return true;
        for (const c of clips) if (hits(m, c)) return true;
        return rooms.some((r, j) => j !== skip && hits(m, mpq(r.ring.map(toV))));
      };
      const blockers = (rs: GarageRoom[]) => reachObs(rs.map((r) => r.ring.map(toV)));
      let base = reachableWith(outline, cores, ramp, props, blockers(rooms), spotsT).length;
      for (let pass = 0; pass < 3; pass++) {
        let grew = false;
        for (let i = 0; i < rooms.length; i++) {
          const r = rooms[i]!;
          if (r.kind === 'airlock') continue;
          const rv = ccw(r.ring.map((v) => [v[0], v[1]] as P)).map(toV);
          // an der Rampe wächst ein Raum in jede freie Fläche; sonst (Nutzer 10.12.2026: „ruhige Kante statt verwinkelter Wandverläufe“)
          // nur in Kerben und Taschen, so dass sein Umriss nicht mehr Ecken bekommt, und höchstens 8 m tief
          const nearRamp = rv.some((v) => segDistMin(v, ramp) < 15);
          const maxD = nearRamp ? 15 : 8;
          const cands: { q: V[]; a: number }[] = [];
          for (let k = 0; k < rv.length; k++) {
            let bestQ: V[] | null = null, bestA = 0;
            const pa = rv[k]!, pb = rv[(k + 1) % rv.length]!;
            const L = Math.hypot(pb.x - pa.x, pb.y - pa.y);
            if (L < 2) continue;
            const n = { x: (pb.y - pa.y) / L, y: -(pb.x - pa.x) / L };
            // Tiefe je Meter der Kante (2 cm abgesetzt, damit der Raum selbst nicht als Hindernis zählt), dann das größte Rechteck über
            // einem Stück der Kante (Histogramm) – so wächst der Raum auch, wenn nur ein Teil der Kante frei ist
            const at = (t: number, d: number): V => ({ x: pa.x + (pb.x - pa.x) * (t / L) + n.x * d, y: pa.y + (pb.y - pa.y) * (t / L) + n.y * d });
            const cells = Math.max(1, Math.round(L));
            const cw = L / cells;
            const depth: number[] = [];
            for (let c = 0; c < cells; c++) {
              const col = (d: number) => [at(c * cw, 0.02), at((c + 1) * cw, 0.02), at((c + 1) * cw, d), at(c * cw, d)];
              if (blocked(col(1.5), -1)) { depth.push(0); continue; }
              let lo = 1.5, hi = maxD;
              if (!blocked(col(hi), -1)) lo = hi;
              else for (let it = 0; it < 7; it++) { const m = (lo + hi) / 2; if (blocked(col(m), -1)) hi = m; else lo = m; }
              depth.push(Math.floor(lo * 10) / 10);
            }
            for (let c0 = 0; c0 < cells; c0++) {
              let d = Infinity;
              for (let c1 = c0; c1 < cells; c1++) {
                d = Math.min(d, depth[c1]!);
                if (d < 1.5) break;
                const w = (c1 - c0 + 1) * cw;
                if (w < 2 || w * d <= bestA) continue;
                const q = [at(c0 * cw, 0), at((c1 + 1) * cw, 0), at((c1 + 1) * cw, d), at(c0 * cw, d)];
                if (blocked([at(c0 * cw, 0.02), at((c1 + 1) * cw, 0.02), q[2]!, q[3]!], -1)) continue;
                bestA = w * d;
                bestQ = q;
              }
            }
            if (bestQ && bestA >= 6) cands.push({ q: bestQ, a: bestA });
          }
          cands.sort((x, y) => y.a - x.a);
          for (const cd of cands) {
            const un = polygonClipping.union(mpq(rv), mpq(cd.q));
            if (un.length !== 1 || un[0]!.length !== 1) continue;
            const nr = ccw(simplifyRing(openRing(un[0]![0]!)));
            if (!nearRamp && cornersOf(nr) > cornersOf(ccw(r.ring))) continue;
            const next = rooms.slice();
            next[i] = { ...r, ring: nr, area: Math.round(Math.abs(ringArea(nr)) * 10) / 10, doors: [] };
            if (!floorOk(next)) continue;
            const got = reachableWith(outline, cores, ramp, props, blockers(next), spotsT).length;
            if (got < base) continue;
            rooms.splice(0, rooms.length, ...next);
            base = got;
            grew = true;
            break;
          }
        }
        if (!grew) break;
      }
      // freie Ecken an der Außenwand neben der Rampe, an die kein Raum mit einer ganzen Kante grenzt: als Rechteck von der Wand aus ein
      // eigener Nebenraum (oder dem Raum zugeschlagen, an den er stößt)
      const O = ccwV(outline);
      for (let pass = 0; pass < 4; pass++) {
        let bestQ: V[] | null = null, bestA = 0;
        for (let k = 0; k < O.length; k++) {
          const pa = O[k]!, pb = O[(k + 1) % O.length]!;
          const L = Math.hypot(pb.x - pa.x, pb.y - pa.y);
          if (L < 2 || segDistMin(pa, ramp) > 15 && segDistMin(pb, ramp) > 15) continue;
          const n = { x: -(pb.y - pa.y) / L, y: (pb.x - pa.x) / L };
          const at = (t: number, d: number): V => ({ x: pa.x + (pb.x - pa.x) * (t / L) + n.x * d, y: pa.y + (pb.y - pa.y) * (t / L) + n.y * d });
          const cells = Math.max(1, Math.round(L));
          const cw = L / cells;
          const depth: number[] = [];
          for (let c = 0; c < cells; c++) {
            const col = (d: number) => [at(c * cw, 0.02), at((c + 1) * cw, 0.02), at((c + 1) * cw, d), at(c * cw, d)];
            if (blocked(col(2), -1)) { depth.push(0); continue; }
            let lo = 2, hi = 12;
            if (!blocked(col(hi), -1)) lo = hi;
            else for (let it = 0; it < 7; it++) { const m = (lo + hi) / 2; if (blocked(col(m), -1)) hi = m; else lo = m; }
            depth.push(Math.floor(lo * 10) / 10);
          }
          for (let c0 = 0; c0 < cells; c0++) {
            let d = Infinity;
            for (let c1 = c0; c1 < cells; c1++) {
              d = Math.min(d, depth[c1]!);
              if (d < 2) break;
              const w = (c1 - c0 + 1) * cw;
              if (w < 2.5 || w * d <= bestA) continue;
              const q = [at(c0 * cw, 0), at((c1 + 1) * cw, 0), at((c1 + 1) * cw, d), at(c0 * cw, d)];
              if (blocked([at(c0 * cw, 0.02), at((c1 + 1) * cw, 0.02), q[2]!, q[3]!], -1)) continue;
              bestA = w * d;
              bestQ = q;
            }
          }
        }
        if (!bestQ || bestA < 8) break;
        const Q = bestQ;
        const qr = ccw(Q.map((v) => [v.x, v.y] as P));
        const next = rooms.slice();
        // grenzt das Rechteck an einen Nebenraum, wird es ihm zugeschlagen (ein Vieleck), sonst ein eigener Raum
        let merged = false;
        for (let i = 0; i < next.length && !merged; i++) {
          const r = next[i]!;
          if (r.kind === 'airlock') continue;
          const rv = r.ring.map(toV);
          // berührt es den Raum nur an einer Ecke, schließt ein Steg (Hülle der nahen Ecken) die Lücke, wenn er frei ist
          const nearV = rv.filter((v) => segDistMin(v, Q) < 5);
          const bridge = nearV.length ? hullV([...Q, ...nearV]) : null;
          const parts = [mpq(rv), mpq(Q), ...(bridge && !blocked(bridge, i) ? [mpq(bridge)] : [])];
          const un = polygonClipping.union(parts[0]!, ...parts.slice(1));
          if (un.length !== 1 || un[0]!.length !== 1) continue;
          const nr = ccw(simplifyRing(openRing(un[0]![0]!)));
          if (Math.abs(ringArea(nr)) < r.area + bestA - 0.5) continue;
          next[i] = { ...r, ring: nr, area: Math.round(Math.abs(ringArea(nr)) * 10) / 10, doors: [] };
          merged = true;
        }
        if (!merged) {
          const near = rooms.filter((r) => r.kind !== 'airlock').sort((x, y) => Math.min(...x.ring.map((v) => segDistMin(toV(v), Q))) - Math.min(...y.ring.map((v) => segDistMin(toV(v), Q))))[0];
          if (!near) break;
          next.push({ kind: 'ancillary', label: label.ancillary!, building: near.building, ring: qr, area: Math.round(bestA * 10) / 10, doors: [] } as GarageRoom);
        }
        if (!floorOk(next)) break;
        const got = reachableWith(outline, cores, ramp, props, blockers(next), spotsT).length;
        if (got < base) break;
        rooms.splice(0, rooms.length, ...next);
        base = got;
      }
    } catch {
      /* Restfläche bleibt Garagenboden */
    }
  }
  // ---- Raumkanten begradigen (Nutzer 10.12.2026: „ruhige Kante, keine verwinkelten Wandverläufe“): je Nebenraum in seinen Achsen
  // Kerben bis 3 m Breite schließen (wo frei: keine Plätze, Gassen, Kerne, Rampe, Kurve, Schleusentür, andere Räume) und dünne Zacken
  // bis 2 m abschneiden (die werden Garagenboden); übernommen nur mit weniger Ecken und ohne Platz, der seine Zufahrt verliert
  if (rooms.some((r) => r.kind !== 'airlock')) {
    try {
      const R4 = (x: number) => Math.round(x * 1000) / 1000;
      const rnd = (m: MultiPolygon): MultiPolygon => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R4(x), R4(y)] as P)));
      const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
      const aisle = props.aisleWidth ?? 6.5;
      const laneOf = (q: V[]): V[] => { const n = aisleDir(q); return [q[0]!, q[1]!, { x: q[1]!.x + n.x * aisle, y: q[1]!.y + n.y * aisle }, { x: q[0]!.x + n.x * aisle, y: q[0]!.y + n.y * aisle }]; };
      const airPads = rooms.filter((r) => r.kind === 'airlock').map((r) => mq(hullV(r.ring.flatMap((v) => [-1.5, 1.5].flatMap((dx) => [-1.5, 1.5].map((dy) => ({ x: v[0] + dx, y: v[1] + dy })))))));
      const fixed: MultiPolygon[] = [...spotsT.map(mq), ...spotsT.map((q) => mq(laneOf(q))), ...cores.map(mq), ...(ramp && ramp.length === 4 ? [mq(ramp)] : []), ...airPads, ...(reachClear.length ? [rnd(reachClear)] : [])];
      const forbid = polygonClipping.union(fixed[0] ?? [], ...fixed.slice(1));
      const blk = (rs: GarageRoom[]) => reachObs(rs.map((r) => r.ring.map(toV)));
      let base = reachableWith(outline, cores, ramp, props, blk(rooms), spotsT).length;
      const O = mq(outline);
      for (let i = 0; i < rooms.length; i++) {
        const r = rooms[i]!;
        if (r.kind === 'airlock' || r.kind === 'cellar') continue;
        const ring = ccw(r.ring);
        // Achsen des Raums: seine längste Kante
        let bi = 0, bl = 0;
        ring.forEach((a, k) => { const b = ring[(k + 1) % ring.length]!; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > bl) { bl = l; bi = k; } });
        const a0 = ring[bi]!, b0 = ring[(bi + 1) % ring.length]!;
        const du = { x: (b0[0] - a0[0]) / bl, y: (b0[1] - a0[1]) / bl }, dv = { x: -du.y, y: du.x };
        const me: MultiPolygon = [[closeRing(ring.map(([x, y]) => [R4(x), R4(y)] as P))]];
        const others = rooms.filter((_, j) => j !== i).map((x) => mq(x.ring.map(toV)));
        // schließen: dilatieren und erodieren (Kerben bis 3 m), nur in freier Fläche
        let m = rnd(erodeAx(rnd(dilateAx(me, 1.5, du, dv)), 1.5, du, dv));
        m = polygonClipping.intersection(m, O);
        const add = polygonClipping.difference(m, me, forbid, ...others);
        m = polygonClipping.union(me, add);
        // öffnen: erodieren und dilatieren (Zacken bis 2 m)
        const op = polygonClipping.intersection(rnd(dilateAx(rnd(erodeAx(m, 1.0, du, dv)), 1.0, du, dv)), m);
        if (op.length) m = op;
        // das größte Stück, ohne Löcher
        const pg = [...m].sort((x, y) => Math.abs(ringArea(openRing(y[0]!))) - Math.abs(ringArea(openRing(x[0]!))))[0];
        if (!pg) continue;
        const nr = ccw(simplifyRing(openRing(pg[0]!)));
        const na = Math.abs(ringArea(nr));
        if (cornersOf(nr) >= cornersOf(ring) || na < 0.8 * r.area || na < 4) continue;
        const next = rooms.slice();
        next[i] = { ...r, ring: nr, area: Math.round(na * 10) / 10, doors: [] };
        if (!floorOk(next)) continue;
        const got = reachableWith(outline, cores, ramp, props, blk(next), spotsT).length;
        if (got < base) continue;
        rooms.splice(0, rooms.length, ...next);
        base = got;
      }
    } catch {
      /* Räume wie geschnitten */
    }
  }
  // ---- Schleuse bis zur Garage (Nutzer 10.12.2026: „Schleuse bis zur Garage verlängern statt die Einschnitte in der Nebenraumspange um
  // den Garagenboden bis zur Schleuse zu führen“ – sonst Vor- und Rücksprünge): liegt vor der Garagenseite einer Schleuse keine breite
  // Fahrfläche, sondern nur ein Gehweg durch die Nebenräume, wächst die Schleuse in ihrer Tiefe bis an die Fahrfläche; die Nebenräume
  // geben ihr nach, der alte Gehweg fällt unten (Taschen) den Räumen zu
  if (rooms.some((r) => r.kind === 'airlock') && rooms.some((r) => r.kind !== 'airlock')) {
    try {
      const R4 = (x: number) => Math.round(x * 1000) / 1000;
      const rnd = (m: MultiPolygon): MultiPolygon => m.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R4(x), R4(y)] as P)));
      const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
      const areaM = (m: MultiPolygon) => m.reduce((t, pg) => t + pg.reduce((u, r, i) => u + (i ? -1 : 1) * Math.abs(ringArea(openRing(r))), 0), 0);
      const aisle = props.aisleWidth ?? 6.5;
      const laneOf = (q: V[]): V[] => { const n = aisleDir(q); return [q[0]!, q[1]!, { x: q[1]!.x + n.x * aisle, y: q[1]!.y + n.y * aisle }, { x: q[0]!.x + n.x * aisle, y: q[0]!.y + n.y * aisle }]; };
      const hard: MultiPolygon[] = [...spotsT.map(mq), ...spotsT.map((q) => mq(laneOf(q))), ...cores.map(mq), ...(ramp && ramp.length === 4 ? [mq(ramp)] : []), ...(reachClear.length ? [rnd(reachClear)] : [])];
      const hardU = polygonClipping.union(hard[0] ?? [], ...hard.slice(1));
      const O = mq(outline);
      // breite Fahrfläche: Boden ohne Gehwege und Einschnitte unter 4 m
      const wide = (rs: GarageRoom[]): MultiPolygon => {
        const fl = polygonClipping.difference(O, ...rs.map((r) => mq(r.ring.map(toV))), ...cores.map(mq), ...(ramp && ramp.length === 4 ? [mq(ramp)] : []));
        return polygonClipping.intersection(rnd(dilateAx(rnd(erodeAx(fl, 2.0, fAx.du, fAx.dv)), 2.0, fAx.du, fAx.dv)), fl);
      };
      const blkR = (rs: GarageRoom[]) => reachObs(rs.map((r) => r.ring.map(toV)));
      let base = reachableWith(outline, cores, ramp, props, blkR(rooms), spotsT).length;
      for (let ai = 0; ai < rooms.length; ai++) {
        const al = rooms[ai]!;
        if (al.kind !== 'airlock') continue;
        const q = ccw(al.ring).map(toV);
        if (q.length !== 4) continue;
        // Rückseite: die Kante am Kern
        let bk = -1, bd = Infinity;
        for (let k = 0; k < 4; k++) {
          const a = q[k]!, b = q[(k + 1) % 4]!, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const d = Math.min(...cores.map((K) => segDistMin(m, K)));
          if (d < bd) { bd = d; bk = k; }
        }
        if (bk < 0 || bd > 0.3) continue;
        // die drei freien Seiten (gegenüber dem Kern zuerst): Kante c rückt um e nach außen
        const sides = [(bk + 2) % 4, (bk + 1) % 4, (bk + 3) % 4].map((c) => {
          const p0 = q[c]!, p1 = q[(c + 1) % 4]!, L = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          return { c, L, n: { x: (p1.y - p0.y) / (L || 1), y: -(p1.x - p0.x) / (L || 1) } };
        }).filter((sd) => sd.L >= 0.9);
        const at = (sd: (typeof sides)[number], e: number) => q.map((v, k) => (k === sd.c || k === (sd.c + 1) % 4 ? { x: v.x + sd.n.x * e, y: v.y + sd.n.y * e } : v));
        const touches = (sd: (typeof sides)[number], e: number, wd: MultiPolygon) => {
          const r = at(sd, e), p0 = r[sd.c]!, p1 = r[(sd.c + 1) % 4]!;
          const fr = mq([p0, p1, { x: p1.x + sd.n.x * 0.4, y: p1.y + sd.n.y * 0.4 }, { x: p0.x + sd.n.x * 0.4, y: p0.y + sd.n.y * 0.4 }]);
          return areaM(polygonClipping.intersection(fr, wd)) >= 0.7 * sd.L * 0.4;
        };
        const wd0 = wide(rooms);
        if (sides.some((sd) => touches(sd, 0, wd0))) continue;
        const others = rooms.filter((r, j) => j !== ai && r.kind === 'airlock').map((r) => mq(r.ring.map(toV)));
        const othersU = others.length ? polygonClipping.union(others[0]!, ...others.slice(1)) : [];
        let done = false;
        const stopped = new Set<number>();
        for (let e = 0.5; e <= 12 && !done; e += 0.5) for (const sd of sides) {
          if (done || stopped.has(sd.c)) continue;
          const ring = at(sd, e);
          const ext = mq(ring);
          if (areaM(polygonClipping.difference(ext, O)) > 0.05 || areaM(polygonClipping.intersection(ext, hardU)) > 0.05 || (othersU.length && areaM(polygonClipping.intersection(ext, othersU)) > 0.05)) { stopped.add(sd.c); continue; }
          // erst wenn die Seite an breiter Fahrfläche liegt, die Räume nachgeben lassen
          if (!touches(sd, e, wd0)) continue;
          // Räume geben nach (je das größte Stück)
          const gr = ccw(ring.map(toP));
          const grown: GarageRoom = { ...al, ring: gr, area: Math.round(Math.abs(ringArea(gr)) * 10) / 10, doors: [] };
          const next = rooms.map((r, j) => {
            if (j === ai) return grown;
            if (r.kind === 'airlock') return r;
            const rest = polygonClipping.difference(mq(r.ring.map(toV)), ext);
            const a0 = Math.abs(ringArea(ccw(r.ring)));
            const pc = rest.map((pg) => ({ pg, a: Math.abs(ringArea(openRing(pg[0]!))) })).sort((x, y) => y.a - x.a);
            if (!pc.length || pc[0]!.a < 4) return null;
            if (a0 - pc[0]!.a < 0.05) return r;
            const nr = ccw(simplifyRing(openRing(pc[0]!.pg[0]!)));
            return { ...r, ring: nr, area: Math.round(Math.abs(ringArea(nr)) * 10) / 10, doors: [] };
          }).filter((r): r is GarageRoom => !!r);
          const got = reachableWith(outline, cores, ramp, props, blkR(next), spotsT).length;
          if (got < base) { stopped.add(sd.c); continue; }
          const meI = next.findIndex((r) => r === grown);
          rooms.splice(0, rooms.length, ...next);
          if (meI >= 0) ai = meI;
          base = got;
          done = true;
        }
      }
    } catch {
      /* Schleusen wie gesetzt */
    }
  }
  // ---- Taschen (Nutzer 10.12.2026: „Löcher im Grundriss“): Garagenboden, der nicht mindestens 1 m breit an der Fahrfläche hängt, wird
  // dem Nebenraum zugeschlagen, an den er grenzt – nicht, wenn eine Schleuse dadurch ihren Anschluss verliert
  if (rooms.some((r) => r.kind !== 'airlock')) {
    try {
      const { fl, main } = floorParts(rooms);
      const pockets = polygonClipping.difference(fl, main);
      for (const pg of pockets) {
        const ring = openRing(pg[0]!);
        if (pg.length > 1 || Math.abs(ringArea(ring)) < 0.5) continue;
        for (let i = 0; i < rooms.length; i++) {
          const r = rooms[i]!;
          if (r.kind === 'airlock' || r.kind === 'cellar') continue;
          const un = polygonClipping.union([[closeRing(ccw(r.ring))]], [[closeRing(ccw(ring))]]);
          if (un.length !== 1 || un[0]!.length !== 1) continue;
          const nr = ccw(simplifyRing(openRing(un[0]![0]!)));
          const next = rooms.slice();
          next[i] = { ...r, ring: nr, area: Math.round(Math.abs(ringArea(nr)) * 10) / 10, doors: [] };
          if (floorState(next).air < floorState(rooms).air) continue;
          rooms.splice(0, rooms.length, ...next);
          break;
        }
      }
    } catch {
      /* Taschen bleiben Boden */
    }
  }
  // ---- Gasse durch einen Raum (Nutzer 10.12.2026, 6b12b39065: 37 Plätze geplant, 25 gebaut): verbaut ein Nebenraum das Ende einer
  // Gasse, so dass Plätze nur ohne Räume erreichbar wären, gibt er die Verlängerung der Gasse frei – so kurz wie möglich, statt dass die
  // Plätze entfallen
  if (spotsT.length && rooms.some((r) => r.kind !== 'airlock')) {
    try {
      const R4 = (x: number) => Math.round(x * 1000) / 1000;
      const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
      const aisle = props.aisleWidth ?? 6.5;
      const isPar = (q: V[]) => Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y) > 4;
      const reachSet = (rs: GarageRoom[]) => {
        const obs = reachObs(rs.map((r) => r.ring.map(toV)));
        const two = new Set(reachableWith(outline, cores, ramp, props, obs, spotsT));
        const one = spotsT.some(isPar) ? new Set(reachableWith(outline, cores, ramp, props, obs, spotsT, true)) : two;
        return (q: V[]) => (isPar(q) ? one : two).has(q);
      };
      const free = reachSet([]);
      for (let pass = 0; pass < 3; pass++) {
        const cur = reachSet(rooms);
        const bad = spotsT.filter((q) => free(q) && !cur(q));
        if (!bad.length) break;
        // Gassenstreifen vor den Plätzen, längs der Reihe um E nach beiden Seiten verlängert
        const strip = (E: number): MultiPolygon => {
          const parts = bad.map((q) => {
            const n = aisleDir(q), f0 = q[0]!, f1 = q[1]!, L = Math.hypot(f1.x - f0.x, f1.y - f0.y) || 1, t = { x: (f1.x - f0.x) / L, y: (f1.y - f0.y) / L };
            const a0 = { x: f0.x - t.x * E, y: f0.y - t.y * E }, a1 = { x: f1.x + t.x * E, y: f1.y + t.y * E };
            return mq([a0, a1, { x: a1.x + n.x * aisle, y: a1.y + n.y * aisle }, { x: a0.x + n.x * aisle, y: a0.y + n.y * aisle }]);
          });
          return polygonClipping.union(parts[0]!, ...parts.slice(1));
        };
        let best: { next: GarageRoom[]; fixed: number; cut: number } | null = null;
        for (const E of [3, 6.5, 10, 15, 25]) {
          const S = strip(E);
          const next = rooms.slice();
          let cut = 0;
          for (let i = 0; i < next.length; i++) {
            const r = next[i]!;
            if (r.kind === 'airlock' || r.kind === 'cellar') continue;
            const me = mq(r.ring.map(toV));
            const rest = polygonClipping.difference(me, S);
            const a0 = Math.abs(ringArea(ccw(r.ring)));
            const pieces = rest.map((pg) => ({ pg, a: Math.abs(ringArea(openRing(pg[0]!))) })).sort((x, y) => y.a - x.a);
            const a1 = pieces[0]?.a ?? 0;
            if (a0 - a1 < 0.5) continue;
            cut += a0 - a1;
            if (!pieces.length || a1 < 4) { next.splice(i, 1); i--; continue; }
            const nr = ccw(simplifyRing(openRing(pieces[0]!.pg[0]!)));
            next[i] = { ...r, ring: nr, area: Math.round(Math.abs(ringArea(nr)) * 10) / 10, doors: [] };
          }
          if (!cut) continue;
          if (floorState(next).air < floorState(rooms).air) continue;
          const got = reachSet(next);
          const fixed = bad.filter(got).length - spotsT.filter((q) => cur(q) && !got(q)).length;
          if (fixed > 0 && (!best || fixed > best.fixed)) best = { next, fixed, cut };
          if (best && best.fixed >= bad.length) break;
        }
        if (!best) break;
        rooms.splice(0, rooms.length, ...best.next);
      }
    } catch {
      /* Räume wie geschnitten, Plätze entfallen unten */
    }
  }
  // ---- Türen: Schleuse zum Treppenraum und zur Garage, jeder Nebenraum zu jeder Schleuse, an die er grenzt, sonst zum Podest ----
  // Zone, die das Bereinigen keinem Raum mehr gab (Zwickel, Kerben), ist Garagenboden: dort darf eine Garagentür liegen
  const zoneLeft = (p: V) => { const k = cellAt(g, p); return k >= 0 && cls[k] === Cls.Zone && !rooms.some((r) => pointInRing([p.x, p.y], r.ring)); };
  const doorOpts = { cores, slots: slots.map((s0) => ({ K: s0.K, segs: s0.segs, ci: s0.ci, house: s0.h.id })), floorPt: (p: V) => (floorPt(p) || zoneLeft(p)) && !inMouth(p) };
  zoneDoors(rooms, doorOpts);
  // ein Nebenraum ohne Tür (zu kurze Kante an Schleuse und Podest) ist nicht erschlossen: er entfällt (Garagenfläche, gemeldet)
  for (let i = rooms.length - 1; i >= 0; i--) if (rooms[i]!.kind !== 'airlock' && !rooms[i]!.doors?.length) rooms.splice(i, 1);
  let obstacles = rooms.map((r) => r.ring.map(toV));
  // Gassen bis an die Außenwand (kein Reststreifen zwischen Gasse und Wand)
  // Nutzer 10.12.2026: ein Platz, dessen Zufahrt ein Nebenraum verbaut („auf der Rückseite der anderen Stellplätze nicht erreichbar“),
  // entfällt – die Plätze wurden vor dem Zuschnitt der Räume gesetzt. Geprüft an der Gasse vor dem Platz (die Fahrprüfung mit Räumen
  // als Hindernis kippt, wenn ein Raum an der Mündung liegt)
  if (rooms.length && spotsT.length) {
    // die Gasse vor dem Platz (Fahrzeuglänge tief, ohne die äußeren 0,3 m) liegt zu einem guten Teil in einem Nebenraum
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    const mpq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
    const roomMP = rooms.map((r) => mpq(r.ring.map(toV)));
    const blockedFront = (q: V[]): boolean => {
      const n = aisleDir(q), f0 = q[0]!, f1 = q[1]!, L = Math.hypot(f1.x - f0.x, f1.y - f0.y) || 1, t = { x: (f1.x - f0.x) / L, y: (f1.y - f0.y) / L };
      const a0 = { x: f0.x + t.x * 0.3, y: f0.y + t.y * 0.3 }, a1 = { x: f1.x - t.x * 0.3, y: f1.y - t.y * 0.3 }, D = 4.7;
      const lane = mpq([a0, a1, { x: a1.x + n.x * D, y: a1.y + n.y * D }, { x: a0.x + n.x * D, y: a0.y + n.y * D }]);
      const area = (L - 0.6) * D;
      try {
        const hit = roomMP.reduce((t0, m) => t0 + polygonClipping.intersection(lane, m).reduce((u, pg) => u + pg.reduce((w, r, i) => w + (i ? -1 : 1) * Math.abs(ringArea(openRing(r))), 0), 0), 0);
        return hit > 0.25 * area;
      } catch {
        return false;
      }
    };
    // und erreichbar: mit den Räumen als Hindernis (ohne Mündung und Kurve), soweit ohne Räume erreichbar (die Fahrprüfung des Rasters
    // bleibt sonst maßgebend); Längsparker einspurig
    const isPar = (q: V[]) => Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y) > 4;
    const reach = (obs: V[][]) => {
      const two = new Set(reachableWith(outline, cores, ramp, props, obs, spotsT));
      const one = spotsT.some(isPar) ? new Set(reachableWith(outline, cores, ramp, props, obs, spotsT, true)) : two;
      return (q: V[]) => (isPar(q) ? one : two).has(q);
    };
    const withR = reach(reachObs(obstacles)), without = reach([]);
    const ok = spotsT.filter((q) => !blockedFront(q) && (withR(q) || !without(q)));
    if (ok.length < spotsT.length) spotsT = ok;
  }
  // Nutzer 10.12.2026 (fx-eg-ug): freier Garagenboden, der nach den Räumen übrig bleibt, wird in Reihen belegt – Räume, Rampe, Abfahrt
  // und Kurve sind gesperrt, erreichbar mit den Räumen als Hindernis
  if (spotsT.length) {
    try {
      const R4 = (x: number) => Math.round(x * 1000) / 1000;
      const mq = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]];
      const roomsMP = rooms.length ? polygonClipping.union(mq(rooms[0]!.ring.map(toV)), ...rooms.slice(1).map((r) => mq(r.ring.map(toV)))) : [];
      const lock = reachClear.length ? polygonClipping.union(roomsMP, reachClear) : roomsMP;
      const more = fillGaps(outline, cores, ramp, spotsT, props, lock, reachObs(obstacles));
      if (more.length > spotsT.length) spotsT = more;
    } catch {
      /* Plätze wie gesetzt */
    }
  }
  // Breite nach Lage (Dok. 116): ein Raum an der Längsseite begrenzt den Platz wie eine Wand – der Raum gibt den fehlenden Streifen ab
  if (props.edgeWidths && spotsT.length && rooms.length) {
    spotsT = widenAtRooms(spotsT, rooms, P0, [...cores, ...(lay1.columns ?? []), ...(ramp ? [ramp] : [])], props.edgeWidths, fullAisleOf(props)(spotsT[0]!));
    obstacles = rooms.map((r) => r.ring.map(toV)); // die Räume haben Streifen abgegeben
  }
  // Stützen (Dok. 116 Stufe D) sind feste Bauteile: ein nachträglich gesetzter Platz auf einer Stütze entfällt
  if (lay1.columns?.length) spotsT = spotsT.filter((q) => !lay1.columns!.some((c) => convexOverlap(q, c, 0.01)));
  // Plätze hinter einer zu langen Sackgasse (> DEAD_END_MAX_M) entfallen – Räume können eine Schleife geschlossen haben (Prüfstand 60×90:
  // 6 von 123). Nur als kleine Korrektur (höchstens 10 % der Plätze): schließen die Räume einen ganzen Rundweg, kostete es sonst die halbe
  // Garage (UG-Prüfstand 80×60: 64 von 78) – dort bleibt der Plan wie er ist
  if (spotsT.length) {
    const tr = trimDeadEnds(outline, cores, ramp, props, { ...lay1, spots: spotsT }, obstacles).spots;
    if (spotsT.length - tr.length <= Math.max(2, 0.1 * spotsT.length)) spotsT = tr;
  }
  // barrierefreie Plätze (Dok. 116 Stufe F) im 1. UG nächst den Kernen, aus je zwei Nachbarplätzen
  let accessible: number[] = [];
  if (props.edgeWidths && spotsT.length >= 2 && cores.length) {
    const nLv = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
    const walls = [...cores, ...(lay1.columns ?? []), ...obstacles, ...(ramp ? [ramp] : [])];
    const pa = placeAccessible(spotsT, accessibleCount(spotsT.length + rest.spots.length * (nLv - 1)), cores.map((c) => ({ x: c.reduce((s0, v) => s0 + v.x, 0) / c.length, y: c.reduce((s0, v) => s0 + v.y, 0) / c.length })), (sp) => spotSideGaps(sp, P0, walls), ACCESSIBLE_W, props.edgeWidths.gap);
    spotsT = pa.spots;
    accessible = pa.accessible;
  }
  const first: GarageLayout = { ...lay1, spots: spotsT, ...(accessible.length ? { accessible } : {}), ...(turnBodies ? { rampTurn: turnBodies } : {}), ...(lay1.drives ? { drives: drivesToWalls(lay1.drives, P0, [...cores, ...(ramp ? [ramp] : []), ...spotsT, ...obstacles]) } : {}) };
  const escape = escapeRoutes(rooms, outline, cores, first.spots);
  // Abfangungen (Dok. 116 Stufe E): Trennwände der Häuser darüber gegen die Stützenachsen
  let transfer: TransferReport | undefined;
  if (lay1.columns?.length) {
    const walls: [V, V][] = [];
    for (const b of objects as Building[]) {
      if (b.type !== 'building' || b.detailing.type !== 'detailed') continue;
      const w = worldOf(b);
      const units = lowestUnitRings(meshesOf(b)).map((r) => r.map(([x, y]) => w({ x, y })));
      walls.push(...partyWalls(units));
    }
    if (walls.length) transfer = transferWalls(walls, lay1.columns, (m) => pointInPolygon(m, outline));
  }
  for (const r of rooms) byBuilding.get(r.building)?.rooms.push(r);
  // Bedarf gegen Fläche je Haus: Technik und Hausanschluss zuerst, dann Kellerabteile (2 × 2 m), dann Fahrradplätze – so viel, wie die
  // Nebenräume des Hauses fassen (gezählt, nicht als Räume geplant)
  for (const h of houses) {
    const e = byBuilding.get(h.id);
    if (!e) continue;
    const area = e.rooms.filter((r) => r.kind === 'ancillary').reduce((s0, r) => s0 + r.area, 0);
    // Hochhaus (Dok. 81 Phase F): Sprinkler, Löschwasser, Sicherheitsstrom, Druckbelüftung gehören zur Technik und kommen zuerst
    const hrK = h.hr ? hhKinds(h.hr.route) : [];
    const hrM2 = hrK.reduce((s0, k) => s0 + HIGH_RISE_ROOM_M2[k], 0);
    const techM2 = technicalM2(h.units) + UTILITY_M2 + hrM2;
    const cellarM2 = h.cellars * CELLAR_M2, bikeM2 = e.bikes.spaces * BIKE_M2;
    let hrLeft = area;
    const hrPlaced = hrK.map((k) => { hrLeft -= HIGH_RISE_ROOM_M2[k]; return hrLeft >= -1e-9; });
    let left = area - techM2;
    e.technical = area > 0 && left >= 0;
    left = Math.max(0, left);
    e.cellars.placed = Math.min(h.cellars, Math.floor(left / CELLAR_M2 + 1e-9));
    left -= e.cellars.placed * CELLAR_M2;
    e.bikes.placed = Math.min(e.bikes.spaces, Math.floor(left / BIKE_M2 + 1e-9));
    e.demand = { technicalM2: techM2, cellarM2, bikeM2, needM2: techM2 + cellarM2 + bikeM2, areaM2: Math.round(area * 10) / 10 };
    if (h.hr) { const hs = highRiseSummary(h.hr.route, e.rooms, h.cores.length); e.highRise = { ...hs, rooms: hs.rooms.map((r, i) => ({ ...r, placed: hrPlaced[i] ?? false })) }; }
    const need = inGarage.get(h.id) ?? [];
    e.graph = graphOf(e.rooms, need);
    e.airlocks = { needed: need.length, placed: need.length - coresWithoutAirlock(e.graph).length };
  }
  const result: GarageRooms = { rest: restToWalls(outline, cores, ramp, props, rest), first, rooms, obstacles, displaced: rest.spots.length - first.spots.length, byBuilding, escape, zones: { zones: zp.zones, floor: zp.floor, mouth: zp.mouth, reach: zp.reach }, ...(orphanZones.length ? { orphanZones } : {}), ...(rests.length ? { rests } : {}), ...(transfer ? { transfer } : {}) };
  // Bedarf vor Stellplätzen (Nutzer 08.12.2026: „Stellplätze nur Richtung Mindestzahl reduzieren, wenn wirklich kein Platz für
  // Nebenräume mehr ist“): deckt die Fläche eines Hauses seinen Bedarf nicht, weichen Stellplätze an seiner Zone (bzw. seinen
  // Schleusen), nächst seinen Kernen zuerst – bis der Bedarf gedeckt ist oder die Plätze die geforderte Zahl erreichen. Ungenutzte Zone
  // und tote Gassen sind zu diesem Zeitpunkt schon Nebenraum (planZones, Zonenstücke ohne Zugang): erst dann weichen Plätze.
  const levelsN = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
  const minFirst = pr.requiredSpots != null ? Math.max(0, Math.ceil(pr.requiredSpots - rest.spots.length * (levelsN - 1))) : Math.ceil(spotsAll * (1 - CELLAR_SPOT_SHARE));
  // mit Band liegen die Nebenräume fest (das Band unter den Gebäuden): weichende Stellplätze brächten keine Fläche
  if (!hasBand && giveUp.length < 60 && first.spots.length > minFirst) {
    // je Platz wird etwa der Platz und die halbe Gasse davor Zone
    const spotM2 = (props.spotWidth ?? 2.5) * (props.spotDepth ?? 5);
    const take: V[][] = [];
    let room = first.spots.length - minFirst;
    for (const h of houses) {
      const d = byBuilding.get(h.id)?.demand;
      if (!d || d.areaM2 >= d.needM2 - 1e-6 || room <= 0) continue;
      const mine = rooms.filter((r) => r.building === h.id).map((r) => r.ring.map(toV));
      const touches = (sp: V[]) => mine.some((q) => sp.some((v) => segDistMin(v, q) < 0.3) || q.some((v) => segDistMin(v, sp) < 0.3));
      const coreD = (sp: V[]) => Math.min(...h.cores.map((c) => Math.hypot(mid(sp).x - c[0], mid(sp).y - c[1])));
      const free = first.spots.filter((sp) => !take.includes(sp));
      const adj = free.filter(touches);
      const pool = (adj.length ? adj : free).sort((x, y) => coreD(x) - coreD(y));
      const n = Math.min(room, pool.length, Math.max(1, Math.ceil((d.needM2 - d.areaM2) / (spotM2 + ((props.spotWidth ?? 2.5) * (props.aisleWidth ?? 6.5)) / 2))));
      for (const sp of pool.slice(0, n)) take.push(sp);
      room -= n;
    }
    if (take.length) {
      // die nächste Runde rechnet garageRooms (ohne done: gemerkt wird dort das entschiedene Ergebnis)
      out.take = take;
      out.key = key;
      out.ctx = { houses: houses.map((h) => h.id), outline, cores, ramp, props };
      return result;
    }
  }
  return done(result);
}

/** schmalster Stellplatz in einem Zonenstück (m, GarVO: 2,30 m, an einer Wand 2,40 m) */
const SPOT_MIN_W = 2.4;
/** Kellergang längs der Front eines Zonenbands (m, Nutzer 08.12.2026: 1,2 m, wo Fahrräder durchgehen 1,5 m) */
const CORR_W = 1.5;
/** Streifen der Zone quer zum Band etwa so lang (m) – die Bausteine der Räume */
const PIECE_L = 2.5;
/** Abstellräume aus Streifen desselben Rechtecks bis zu dieser Größe zusammengelegt (m²) */
const STORE_M2 = 30;
/** Abstell- und Installationsraum höchstens so groß (m², Nutzer 07.12.2026) */
const ROOM_MAX_M2 = 60;
/** Zone höchstens so tief (m) hinter einem Zugang; tiefer erschließt ein Kellergang */
const DEEP_M = 7;
/** Abstellraum darunter (m²) geht im Nachbarraum auf (Prüfung ug.tiny) */
const STORAGE_TINY_M2 = 4;
/** Gehweg von der Schleuse zur Fahrfläche höchstens so lang (m) */
const AIRLOCK_PATH_M = 25;

const polygonAreaV = (q: readonly V[]) => Math.abs(ringArea(q.map((v) => [v.x, v.y] as P)));
/**
 * Fahrflächen wie die Prüfung ug.emptyArea: vor jedem Platz die Gasse (Gassenbreite, Einfahrt Ecken 0–1), eine Platzbreite über das
 * Ende hinaus; vor jeder Rampe Anfahrt, Wendefläche und Abfahrt (6 m)
 */
export function trafficRings(spots: readonly (readonly P[])[], ramps: readonly (readonly P[])[], a: number): Ring[] {
  const need: Ring[] = [];
  for (const s of spots) {
    if (s.length !== 4) continue;
    const u: P = [s[1]![0] - s[0]![0], s[1]![1] - s[0]![1]];
    const lu = Math.hypot(u[0], u[1]) || 1;
    let n: P = [-u[1] / lu, u[0] / lu];
    if (n[0] * (s[3]![0] - s[0]![0]) + n[1] * (s[3]![1] - s[0]![1]) > 0) n = [-n[0], -n[1]];
    need.push([s[0]!, s[1]!, [s[1]![0] + n[0] * a, s[1]![1] + n[1] * a], [s[0]![0] + n[0] * a, s[0]![1] + n[1] * a]]);
  }
  const nSpot = need.length;
  for (let k = 0; k < nSpot; k++) {
    const [p0, p1, p2, p3] = need[k]! as [P, P, P, P];
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, t: P = [(p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L];
    need.push([[p0[0] - t[0] * L, p0[1] - t[1] * L], [p1[0] + t[0] * L, p1[1] + t[1] * L], [p2[0] + t[0] * L, p2[1] + t[1] * L], [p3[0] - t[0] * L, p3[1] - t[1] * L]]);
  }
  for (const r of ramps) {
    if (r.length !== 4) continue;
    const m0: P = [(r[2]![0] + r[3]![0]) / 2, (r[2]![1] + r[3]![1]) / 2], p0: P = [(r[0]![0] + r[1]![0]) / 2, (r[0]![1] + r[1]![1]) / 2];
    const L = Math.hypot(m0[0] - p0[0], m0[1] - p0[1]) || 1, u: P = [(m0[0] - p0[0]) / L, (m0[1] - p0[1]) / L];
    need.push([r[3]!, r[2]!, [r[2]![0] + u[0] * a, r[2]![1] + u[1] * a], [r[3]![0] + u[0] * a, r[3]![1] + u[1] * a]]);
    const w = (Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1]) + a) / 2, n: P = [-u[1] * w, u[0] * w];
    const at = (k: number, sg: number): P => [m0[0] + u[0] * k + n[0] * sg, m0[1] + u[1] * k + n[1] * sg];
    need.push([at(a, -1), at(2 * a, -1), at(2 * a, 1), at(a, 1)]);
    const rw = Math.hypot(r[3]![0] - r[2]![0], r[3]![1] - r[2]![1]), wa = Math.max(rw, a), na: P = [-u[1], u[0]];
    const at2 = (k: number, t: number): P => [m0[0] + u[0] * k + na[0] * t, m0[1] + u[1] * k + na[1] * t];
    for (const sh of [-(wa - rw) / 2, 0, (wa - rw) / 2]) need.push([at2(0, sh - wa / 2), at2(0, sh + wa / 2), at2(6, sh + wa / 2), at2(6, sh - wa / 2)]);
  }
  return need;
}

/** einspringende Ecken eines Rings (Kanten ab 0,3 m) */
function reflexOf(ring: readonly P[]): { a: P; v: P; b: P }[] {
  const n = ring.length, sgn = Math.sign(ringArea(ring as P[])) || 1, out: { a: P; v: P; b: P }[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!, v = ring[i]!, b = ring[(i + 1) % n]!;
    const la = Math.hypot(v[0] - a[0], v[1] - a[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
    if (la < 0.3 || lb < 0.3) continue;
    const cr = (v[0] - a[0]) * (b[1] - v[1]) - (v[1] - a[1]) * (b[0] - v[0]);
    if (cr * sgn < -1e-6 * la * lb) out.push({ a, v, b });
  }
  return out;
}
/** Ecken eines Raums ohne die Versätze bis 15 cm (Prüfung „keine Zwickel“: höchstens 8 außer bei Abstellräumen) */
const cornersOf = (ring: readonly P[]) => ring.filter((a, i) => Math.hypot(ring[(i + 1) % ring.length]![0] - a[0], ring[(i + 1) % ring.length]![1] - a[1]) > 0.15).length;
/** darf der Raum diese Form annehmen (nicht mehr als 8 Ecken, außer er hatte schon mehr bzw. ist Abstell-/Installationsraum)? */
const shapeOk = (r: { kind: BasementRoomKind; ring: readonly P[] }, ring: readonly P[]) =>
  r.kind === 'storage' || r.kind === 'installation' || (cornersOf(ring) <= Math.max(8, cornersOf(r.ring)) && hullWidth(ring) >= Math.min(1.5, hullWidth(r.ring)) - 1e-3);
/** kleinste Breite der Hülle: über die Kanten die größte Entfernung eines Punkts von ihrer Geraden, davon das Minimum */

/**
 * Nebenraumband im 1. UG (Nutzer 09.12.2026: „Verbinde einfach die Eckpunkte der Treppenkerne miteinander und folge damit den
 * Wandverläufen der Obergeschosse“): je Gebäude ein Streifen längs der Außenfassade (der zur nächsten Garagenwand gewandten Seite der
 * Mittellinie), so tief, dass die Innenkanten aller Kerne des Hauses darin liegen – die Innenkante verbindet die Kerneckpunkte parallel
 * zur Fassade, auch über Ecken (Gehrung wie die Obergeschosse). Geschnitten mit Garage, ohne Rampe und Abfahrt. Äußere Ringe (Welt, CCW).
 */
function bandOf(outline: V[], cores: V[][], blds: { fp: Footprint; w: (p: V) => V }[], ramp: V[] | null, aisle: number, innerDepth?: number): MultiPolygon {
  if (!blds.length || !cores.length) return [];
  const R3 = (x: number) => Math.round(x * 1000) / 1000;
  const mp = (r: readonly P[]): MultiPolygon => [[closeRing(ccw([...r]).map(([x, y]) => [R3(x), R3(y)] as P))]];
  const mpV = (r: readonly V[]) => mp(r.map((v) => [v.x, v.y] as P));
  const G = mpV(outline);
  const seg = outline.map((a, i) => [a, outline[(i + 1) % outline.length]!] as [V, V]);
  const ray = (p: V, n: V): number => {
    let best = Infinity;
    for (const [a, b] of seg) {
      const ex = b.x - a.x, ey = b.y - a.y, den = n.x * ey - n.y * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den, u = ((a.x - p.x) * n.y - (a.y - p.y) * n.x) / den;
      if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.min(best, t);
    }
    return best;
  };
  const cen = (K: V[]): V => ({ x: K.reduce((a, v) => a + v.x, 0) / K.length, y: K.reduce((a, v) => a + v.y, 0) / K.length });
  const pieces: MultiPolygon[] = [];
  for (const { fp, w } of blds) {
    const F = footprintOutline(fp).map(w);
    const ks = cores.filter((K) => { const c = cen(K); return pointInRing([c.x, c.y], F.map((v) => [v.x, v.y] as P)); });
    if (!ks.length) continue;
    if (fp.type !== 'polyline' || fp.points.length < 2) { if (innerDepth === undefined) pieces.push(polygonClipping.intersection(mpV(F), G)); continue; }
    const pts = fp.points.map((q) => w(q));
    const nS = pts.length - 1;
    const ws = Array.from({ length: nS }, (_, i) => (fp.widths?.[i] && fp.widths[i]! > 0 ? fp.widths[i]! : fp.width));
    const al = fp.alignment ?? 'center';
    const lOff = ws.map((x) => (al === 'center' ? x / 2 : al === 'left' ? 0 : x)), rOff = ws.map((x) => (al === 'center' ? -x / 2 : al === 'left' ? -x : 0));
    // Lage eines Punkts zur Mittellinie: nächstes Segment, Abstand links positiv
    const sd = (v: V): { i: number; d: number; n: V } => {
      let best = { i: 0, d: 0, n: { x: 0, y: 0 }, e: Infinity };
      for (let i = 0; i < nS; i++) {
        const a = pts[i]!, b = pts[i + 1]!, L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const t = Math.max(0, Math.min(1, ((v.x - a.x) * (b.x - a.x) + (v.y - a.y) * (b.y - a.y)) / (L * L)));
        const e = Math.hypot(v.x - (a.x + (b.x - a.x) * t), v.y - (a.y + (b.y - a.y) * t));
        const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
        if (e < best.e) best = { i, d: (v.x - a.x) * n.x + (v.y - a.y) * n.y, n, e };
      }
      return best;
    };
    // Außenseite: die Seite, auf der die Kerne näher an der Garagenwand liegen
    let toL = 0, toR = 0;
    for (const K of ks) {
      const c = cen(K), q = sd(c);
      const dl = ray(c, q.n), dr = ray(c, { x: -q.n.x, y: -q.n.y });
      if (dl <= dr) toL++; else toR++;
    }
    const left = toL >= toR;
    let D = 0;
    for (const K of ks) for (const v of K) { const q = sd(v); D = Math.max(D, left ? lOff[q.i]! - q.d : q.d - rOff[q.i]!); }
    const outer0 = left ? lOff : rOff, inner = outer0.map((o, i) => (left ? Math.max(rOff[i]!, o - D) : Math.min(lOff[i]!, o + D)));
    // innerDepth: nur der Streifen an der Hofseite des Bands (von der Kerntiefe innerDepth nach außen)
    const outer = innerDepth === undefined ? outer0 : inner.map((o, i) => (left ? Math.min(outer0[i]!, o + innerDepth) : Math.max(outer0[i]!, o - innerDepth)));
    const closedL = pts.length > 3 && Math.hypot(pts[0]!.x - pts[nS]!.x, pts[0]!.y - pts[nS]!.y) < 1e-3;
    try {
      if (closedL) {
        // geschlossene Mittellinie (Ringbau): Fläche zwischen den beiden Versatzringen
        const A = offsetPolyline(pts, outer), B = offsetPolyline(pts, inner);
        const FA = offsetPolyline(pts, lOff), FB = offsetPolyline(pts, rOff);
        const strip = polygonClipping.xor(mpV(A), mpV(B)), foot = polygonClipping.xor(mpV(FA), mpV(FB));
        pieces.push(polygonClipping.intersection(strip, foot, G));
      } else {
        const ring = [...offsetPolyline(pts, outer), ...offsetPolyline(pts, inner).reverse()];
        pieces.push(polygonClipping.intersection(mpV(ring), mpV(F), G));
      }
    } catch { /* Ring ungültig: Haus ohne Band */ }
  }
  if (!pieces.length) return [];
  let band = polygonClipping.union(pieces[0]!, ...pieces.slice(1));
  if (ramp && ramp.length === 4) {
    const rz = rampZones(ramp, aisle);
    band = polygonClipping.difference(band, mpV(ramp), mpV(rz.occupied), ...rz.maneuvering.map(mpV));
  }
  return band.filter((pg) => Math.abs(ringArea(openRing(pg[0]!))) - pg.slice(1).reduce((n, h) => n + Math.abs(ringArea(openRing(h))), 0) > 4);
}
/** Dilatation einer Fläche mit dem Quadrat [−h, h]² in den Achsen du/dv (Minkowski-Summe) */
/** Nebenräume bzw. Bandstücke bis zu dieser Größe, an die die Schleppkurve der Rampe stößt, entfallen ganz (Nutzer 10.12.2026) */
const SWEEP_DROP_M2 = 150;

/**
 * Hofmitte belegen (Nutzer 10.12.2026): in den U-Höfen blieb zwischen den Reihen beider Seiten eine 15–20 m breite Fahrfläche leer –
 * eine Mittelreihe braucht senkrecht 18 m (Gasse, Platz, Gasse), längs 15 m. Freie Fahrfläche (Hof ohne Stellplätze, ohne die Gasse vor
 * jedem Platz, ohne Kerne, Rampe und Abfahrt) wird in Reihen belegt – je Richtung der vorhandenen Reihen, senkrecht wo die Tiefe reicht,
 * sonst Längsparker; jede Reihe mit freier Gasse vor den Plätzen und mindestens drei Plätzen. Bleibt danach ein vorher erreichbarer Platz
 * unerreichbar, entfallen die zuletzt gesetzten Reihen; neue Plätze ohne Zufahrt entfallen.
 */
function fillGaps(Q: V[], cores: V[][], ramp: V[] | null, spots: V[][], props: GarageProps, band: MultiPolygon = [], obs: V[][] = []): V[][] {
  const sw = props.spotWidth ?? 2.5, sd = props.spotDepth ?? 5, aisle = props.aisleWidth ?? 6.5;
  const R = (x: number) => Math.round(x * 1000) / 1000;
  const mp = (q: V[]): MultiPolygon => [[closeRing(ccw(q.map((v) => [R(v.x), R(v.y)] as P)))]];
  const lane = (s: V[], d: number): V[] => { const n = aisleDir(s); return [s[0]!, s[1]!, { x: s[1]!.x + n.x * d, y: s[1]!.y + n.y * d }, { x: s[0]!.x + n.x * d, y: s[0]!.y + n.y * d }]; };
  const inQ = (p: V) => pointInRing([p.x, p.y], Q.map(toP));
  const solid: V[][] = [...cores, ...(ramp && ramp.length === 4 ? [ramp] : [])];
  let F: MultiPolygon;
  try {
    const clips: MultiPolygon[] = [...spots.map(mp), ...spots.map((s) => mp(lane(s, aisle))), ...cores.map((K) => mp(K))];
    if (ramp && ramp.length === 4) {
      // Rampe und Abfahrt (zwei Gassen lang, Gassenbreite + Spiel)
      const e0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, e1 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
      const L = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1, u = { x: (e1.x - e0.x) / L, y: (e1.y - e0.y) / L }, w = { x: -u.y, y: u.x };
      const hw = Math.max(Math.hypot(ramp[1]!.x - ramp[0]!.x, ramp[1]!.y - ramp[0]!.y), aisle) / 2 + 0.9, k = 2 * aisle;
      clips.push(mp(ramp), mp([{ x: e1.x + w.x * hw, y: e1.y + w.y * hw }, { x: e1.x + u.x * k + w.x * hw, y: e1.y + u.y * k + w.y * hw }, { x: e1.x + u.x * k - w.x * hw, y: e1.y + u.y * k - w.y * hw }, { x: e1.x - w.x * hw, y: e1.y - w.y * hw }]));
    }
    // das Nebenraumband bleibt den Räumen
    if (band.length) clips.push(band.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R(x), R(y)] as P))));
    F = polygonClipping.difference(mp(Q), ...clips);
  } catch {
    return spots;
  }
  if (!F.length) return spots;
  // Richtungen der vorhandenen Reihen (Front), häufigste zuerst
  const dirs = new Map<number, number>();
  for (const s of spots) { const d = Math.round(((Math.atan2(s[1]!.y - s[0]!.y, s[1]!.x - s[0]!.x) * 180) / Math.PI + 360) % 180); dirs.set(d, (dirs.get(d) ?? 0) + 1); }
  const angs = [...dirs].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([d]) => d);
  const C = 0.25;
  /** ein Punkt ist Fahrfläche: im Hof, auf keinem Platz, Kern oder der Rampe */
  // Ringe mit Umgebungsrechteck (Performance 11.12.2026): außerhalb des Rechtecks liefert pointInRing immer false – Ergebnis gleich
  type BR = { r: P[]; x0: number; y0: number; x1: number; y1: number };
  const boxed = (q: V[]): BR => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const v of q) { if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.y < y0) y0 = v.y; if (v.y > y1) y1 = v.y; } return { r: q.map(toP), x0, y0, x1, y1 }; };
  const inB = (p: V, b: BR) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && pointInRing([p.x, p.y], b.r);
  const boxOf = new WeakMap<V[], BR>();
  const boxedM = (q: V[]) => { let b = boxOf.get(q); if (!b) { b = boxed(q); boxOf.set(q, b); } return b; };
  const QB = boxed(Q), spotsB = spots.map(boxed), solidB = solid.map(boxed);
  const drivable = (p: V, extra: V[][]) => inB(p, QB) && !spotsB.some((b) => inB(p, b)) && !extra.some((s) => inB(p, boxedM(s))) && !solidB.some((b) => inB(p, b));
  let bestRows: V[][][] = [];
  for (const deg of angs) {
    const th = (deg * Math.PI) / 180, t = { x: Math.cos(th), y: Math.sin(th) }, n = { x: -t.y, y: t.x };
    const toW = (x: number, y: number): V => ({ x: t.x * x + n.x * y, y: t.y * x + n.y * y });
    const pts = F.flatMap((pg) => pg[0]!.map(([x, y]) => ({ x: x * t.x + y * t.y, y: x * n.x + y * n.y })));
    const x0 = Math.min(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y));
    const nx = Math.ceil((Math.max(...pts.map((p) => p.x)) - x0) / C) + 1, ny = Math.ceil((Math.max(...pts.map((p) => p.y)) - y0) / C) + 1;
    if (nx * ny > 400000) continue;
    const ok = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inMP(toW(x0 + (i + 0.5) * C, y0 + (j + 0.5) * C), F)) ok[j * nx + i] = 1;
    const rows: V[][][] = [];
    const placed: V[][] = [];
    for (let iter = 0; iter < 8; iter++) {
      let best: { row: V[][]; lanes: V[][]; perp: boolean } | null = null;
      for (const perp of [true, false]) {
        const d = perp ? sd : GARAGE_PARALLEL.depth, w = perp ? sw : GARAGE_PARALLEL.length, need = perp ? aisle : GARAGE_PARALLEL.aisle;
        const dj = Math.ceil(d / C - 1e-6);
        for (let j0 = 0; j0 + dj <= ny; j0++) {
          const colOk = (i: number) => { for (let j = j0; j < j0 + dj; j++) if (!ok[j * nx + i]) return false; return true; };
          // je Reihe ein zusammenhängendes Stück (das längste mit gültigen Plätzen)
          let row: V[][] = [], lanes: V[][] = [];
          for (let i = 0; i < nx; ) {
            if (!colOk(i)) { i++; continue; }
            let i1 = i;
            while (i1 < nx && colOk(i1)) i1++;
            const len = (i1 - i) * C, k = Math.floor(len / w + 1e-6), xs = x0 + i * C + (len - k * w) / 2;
            const ya = y0 + j0 * C, yb = ya + d;
            const run: V[][] = [], runL: V[][] = [];
            for (let m = 0; m < k; m++) {
              const xa = xs + m * w, xb = xa + w;
              // Front zur Seite mit freier Gasse (unten: Gasse Richtung −n, oben: +n)
              for (const lo of [true, false]) {
                const sp = lo ? [toW(xa, ya), toW(xb, ya), toW(xb, yb), toW(xa, yb)] : [toW(xb, yb), toW(xa, yb), toW(xa, ya), toW(xb, ya)];
                const ln = lane(sp, need);
                const probes = [0.1, 0.5, 0.9].flatMap((uu) => [0.4, need / 2, need - 0.3].map((vv) => { const f0 = sp[0]!, f1 = sp[1]!, nn = aisleDir(sp); return { x: f0.x + (f1.x - f0.x) * uu + nn.x * vv, y: f0.y + (f1.y - f0.y) * uu + nn.y * vv }; }));
                if (probes.every((p0) => drivable(p0, [...placed, ...run]) && segDistMin(p0, Q) > 0.2)) { run.push(sp); runL.push(ln); break; }
              }
            }
            if (run.length > row.length) { row = run; lanes = runL; }
            i = i1;
          }
          // zusammenhängend: mindestens drei Plätze
          if (row.length >= 3 && (!best || row.length > best.row.length || (row.length === best.row.length && perp && !best.perp))) best = { row, lanes, perp };
        }
      }
      if (!best) break;
      rows.push(best.row);
      placed.push(...best.row);
      // Plätze und ihre Gassen sind nicht mehr frei
      for (const q of [...best.row, ...best.lanes]) {
        const lq = q.map((p) => ({ x: p.x * t.x + p.y * t.y, y: p.x * n.x + p.y * n.y }));
        const i0 = Math.max(0, Math.floor((Math.min(...lq.map((p) => p.x)) - x0) / C) - 1), i1 = Math.min(nx - 1, Math.ceil((Math.max(...lq.map((p) => p.x)) - x0) / C) + 1);
        const j0 = Math.max(0, Math.floor((Math.min(...lq.map((p) => p.y)) - y0) / C) - 1), j1 = Math.min(ny - 1, Math.ceil((Math.max(...lq.map((p) => p.y)) - y0) / C) + 1);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (pointInRing([x0 + (i + 0.5) * C, y0 + (j + 0.5) * C], lq.map(toP))) ok[j * nx + i] = 0;
      }
    }
    if (rows.flat().length > bestRows.flat().length) bestRows = rows;
  }
  if (!bestRows.length) return spots;
  // Erreichbarkeit, Reihe für Reihe: eine Reihe bleibt, wenn kein vorher erreichbarer Platz verloren geht und mindestens drei ihrer
  // Plätze erreichbar sind (eine Reihe quer über der Hauptgasse fiele so heraus, die übrigen nicht)
  const coresQ = cores.filter((K) => K.some(inQ));
  // Längsparker liegen an einer Einbahngasse (3,50 m): ihre Zufahrt gilt einspurig, alle übrigen Plätze mit Gegenverkehr
  const isPar = (q: V[]) => Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y) > 1.8 * Math.hypot(q[3]!.x - q[0]!.x, q[3]!.y - q[0]!.y);
  const reachSet = (xs: V[][]) => {
    const two = new Set(reachableWith(Q, coresQ, ramp, props, obs, xs));
    const one = new Set(reachableWith(Q, coresQ, ramp, props, obs, xs, true));
    return new Set(xs.filter((q) => (isPar(q) ? one.has(q) : two.has(q))));
  };
  let cur = spots;
  let had = reachSet(cur);
  for (const row of bestRows) {
    const next = [...cur, ...row];
    const r = reachSet(next);
    if ([...had].some((s0) => !r.has(s0))) continue;
    const got = row.filter((s0) => r.has(s0));
    if (got.length < 3) continue;
    cur = [...cur, ...got];
    had = reachSet(cur);
  }
  return cur;
}

function dilateAx(m: MultiPolygon, h: number, du: V, dv: V): MultiPolygon {
  if (!m.length) return m;
  const R3 = (x: number) => Math.round(x * 1000) / 1000;
  const shift = (q: MultiPolygon, o: V): MultiPolygon => q.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R3(x + o.x), R3(y + o.y)] as [number, number])));
  const dilSeg = (q: MultiPolygon, d: V): MultiPolygon => {
    const quads: MultiPolygon = [];
    for (const pg of q) for (const ring of pg) for (let i = 0; i + 1 < ring.length; i++) {
      const a = ring[i]!, b = ring[i + 1]!;
      if (Math.abs((b[0] - a[0]) * d.y - (b[1] - a[1]) * d.x) < 1e-9) continue;
      quads.push([[[a[0], a[1]], [b[0], b[1]], [R3(b[0] + d.x), R3(b[1] + d.y)], [R3(a[0] + d.x), R3(a[1] + d.y)], [a[0], a[1]]]]);
    }
    return polygonClipping.union(q, shift(q, d), ...quads);
  };
  return dilSeg(dilSeg(shift(m, { x: -h * (du.x + dv.x), y: -h * (du.y + dv.y) }), { x: 2 * h * du.x, y: 2 * h * du.y }), { x: 2 * h * dv.x, y: 2 * h * dv.y });
}
/** Erosion einer Fläche mit dem Quadrat [−h, h]² in den Achsen du/dv (exakte Minkowski-Summe des Komplements) */
function erodeAx(m: MultiPolygon, h: number, du: V, dv: V): MultiPolygon {
  if (!m.length) return m;
  const R3 = (x: number) => Math.round(x * 1000) / 1000;
  const shift = (q: MultiPolygon, o: V): MultiPolygon => q.map((pg) => pg.map((ring) => ring.map(([x, y]) => [R3(x + o.x), R3(y + o.y)] as [number, number])));
  const dilSeg = (q: MultiPolygon, d: V): MultiPolygon => {
    const quads: MultiPolygon = [];
    for (const pg of q) for (const ring of pg) for (let i = 0; i + 1 < ring.length; i++) {
      const a = ring[i]!, b = ring[i + 1]!;
      if (Math.abs((b[0] - a[0]) * d.y - (b[1] - a[1]) * d.x) < 1e-9) continue;
      quads.push([[[a[0], a[1]], [b[0], b[1]], [R3(b[0] + d.x), R3(b[1] + d.y)], [R3(a[0] + d.x), R3(a[1] + d.y)], [a[0], a[1]]]]);
    }
    return polygonClipping.union(q, shift(q, d), ...quads);
  };
  const xs = m.flatMap((pg) => pg[0]!.map((q) => q[0])), ys = m.flatMap((pg) => pg[0]!.map((q) => q[1]));
  const x0 = Math.min(...xs) - 2 * h - 1, x1 = Math.max(...xs) + 2 * h + 1, y0 = Math.min(...ys) - 2 * h - 1, y1 = Math.max(...ys) + 2 * h + 1;
  const comp = polygonClipping.difference([[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]], m);
  const d0 = shift(comp, { x: -h * (du.x + dv.x), y: -h * (du.y + dv.y) });
  return polygonClipping.difference(m, dilSeg(dilSeg(d0, { x: 2 * h * du.x, y: 2 * h * du.y }), { x: 2 * h * dv.x, y: 2 * h * dv.y }));
}
/** Punkt in einer MultiPolygon-Fläche (äußerer Ring ja, Loch nein) */
/** Umgebungsrechteck [x0, y0, x1, y1] eines MultiPolygons (gemerkt) */
const mpBoxes = new WeakMap<MultiPolygon, [number, number, number, number]>();
const mpBox = (m: MultiPolygon): [number, number, number, number] => {
  let b = mpBoxes.get(m);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const pg of m) for (const [x, y] of pg[0]!) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
    mpBoxes.set(m, b);
  }
  return b;
};
/** Zellmarken für splitsZone (wiederverwendet, Generationszähler) */
let szMark = new Int32Array(0), szBlock = new Int32Array(0), szGen = 0;
/** geöffnete Ringe und Umgebungsrechteck je MultiPolygon (inMP, Performance 11.12.2026: openRing je Punkt kostete ~5 %) */
const mpRings = new WeakMap<MultiPolygon, { o: Ring; h: Ring[]; x0: number; x1: number; y0: number; y1: number }[]>();
const inMP = (p: V, m: MultiPolygon): boolean => {
  let rs = mpRings.get(m);
  if (!rs) {
    rs = m.map((pg) => {
      const o = openRing(pg[0]!);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of o) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { o, h: pg.slice(1).map((h) => openRing(h)), x0, x1, y0, y1 };
    });
    mpRings.set(m, rs);
  }
  // außerhalb des Umgebungsrechtecks liefert pointInRing immer false (gerade Zahl Schnitte) – die Vorprüfung ändert nichts
  const q: P = [p.x, p.y];
  for (const e of rs) if (p.x >= e.x0 && p.x <= e.x1 && p.y >= e.y0 && p.y <= e.y1 && pointInRing(q, e.o) && !e.h.some((h) => pointInRing(q, h))) return true;
  return false;
};

/** konvexe Hülle eines Rings (Monotone Chain) */
function hullOf(ring: readonly P[]): P[] {
  const pts = [...ring].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cr = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P[] = [], hi: P[] = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]!; while (hi.length >= 2 && cr(hi[hi.length - 2]!, hi[hi.length - 1]!, p) <= 0) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}
function hullWidth(ring: readonly P[]): number {
  return Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return Math.max(...ring.map((q) => Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / L));
  }));
}

/** Länge der freien Podestkante auf der Kernwand a + t·[c0, c1] (Kanten bis 0,3 m an der Wand, auf sie projiziert) */
function landingRun(segs: readonly [V, V][], a: V, t: V, c0: number, c1: number): number {
  const u = (v: V) => (v.x - a.x) * t.x + (v.y - a.y) * t.y, off = (v: V) => Math.abs((v.x - a.x) * t.y - (v.y - a.y) * t.x);
  let best = 0;
  for (const [p, r] of segs) {
    if (off(p) > 0.3 || off(r) > 0.3) continue;
    best = Math.max(best, Math.min(Math.max(u(p), u(r)), c1) - Math.max(Math.min(u(p), u(r)), c0));
  }
  return best;
}
const segDistMin = (p: V, q: readonly V[]) => Math.min(...q.map((a, i) => segDist(p, a, q[(i + 1) % q.length]!)));

/**
 * Kellerabteile (2,0 × 2,0 m) in einem Raum der Zone: ein gerader Kellergang (1,2 m) im Raster der Reihen, der an einem Zugang
 * beginnt (Tür am Gangende oder seitlich in den Gang), Abteile beidseits des Gangs, so viele wie möglich (höchstens `max`).
 * `access(p)`: liegt der Punkt knapp vor der Wand auf einem Zugang (Schleuse, Podest, Gang, Fahrfläche)?
 */
function cellarLayout(poly: readonly V[], frame: number, max: number, access: (p: V) => boolean): V[][] {
  if (max <= 0) return [];
  const rad = (frame * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
  const toL = (p: V): V => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c });
  const toW = (u: number, v: number): V => ({ x: u * c - v * s, y: u * s + v * c });
  const Q = poly.map(toL);
  const QP = Q.map((v) => [v.x, v.y] as P);
  const u0 = Math.min(...Q.map((p) => p.x)), u1 = Math.max(...Q.map((p) => p.x)), v0 = Math.min(...Q.map((p) => p.y)), v1 = Math.max(...Q.map((p) => p.y));
  // Zugangspunkte (lokal, 0,3 m vor der Wand) mit ihrer Länge
  const acc: { p: V; L: number }[] = [];
  const sgn = Math.sign(ringArea(QP)) || 1;
  Q.forEach((a, i) => {
    const b = Q[(i + 1) % Q.length]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.3) return;
    const n = { x: ((b.y - a.y) / L) * sgn, y: (-(b.x - a.x) / L) * sgn };
    const k = Math.max(1, Math.round(L / 0.1));
    for (let j = 0; j < k; j++) {
      const t = (j + 0.5) / k;
      const p = { x: a.x + (b.x - a.x) * t + n.x * 0.3, y: a.y + (b.y - a.y) * t + n.y * 0.3 };
      if (access(toW(p.x, p.y))) acc.push({ p, L: L / k });
    }
  });
  if (acc.reduce((s0, x) => s0 + x.L, 0) < DOOR_W) return [];
  const inside = (u: number, v: number) => pointInRing([u, v], QP);
  const W = CELLAR_W, A = AISLE_W, e = 0.03;
  let best: V[][] = [];
  for (const alongU of [true, false]) {
    // x: längs des Gangs, y: quer
    const X = (x: number, y: number): [number, number] => (alongU ? [x, y] : [y, x]);
    const inXY = (x: number, y: number) => inside(...X(x, y));
    const rectXY = (xa: number, xb: number, ya: number, yb: number) => [[xa + e, ya + e], [xb - e, ya + e], [xb - e, yb - e], [xa + e, yb - e], [(xa + xb) / 2, (ya + yb) / 2]].every(([x, y]) => inXY(x!, y!));
    const toWr = (xa: number, xb: number, ya: number, yb: number) => { const [ua, va] = X(xa, ya), [ub, vb] = X(xb, yb); return [toW(Math.min(ua, ub), Math.min(va, vb)), toW(Math.max(ua, ub), Math.min(va, vb)), toW(Math.max(ua, ub), Math.max(va, vb)), toW(Math.min(ua, ub), Math.max(va, vb))]; };
    const x0 = alongU ? u0 : v0, x1 = alongU ? u1 : v1, y0 = alongU ? v0 : u0, y1 = alongU ? v1 : u1;
    const ax = acc.map((a) => { const [x, y] = alongU ? [a.p.x, a.p.y] : [a.p.y, a.p.x]; return { x, y, L: a.L }; });
    for (let yc = y0 + A / 2; yc <= y1 - A / 2 + 1e-6; yc += 0.1) {
      // Läufe des Gangs im Raum
      const ok: boolean[] = [];
      const xs: number[] = [];
      for (let x = x0 + 0.05; x <= x1 - 0.05 + 1e-9; x += 0.1) { xs.push(x); ok.push([yc - A / 2 + e, yc, yc + A / 2 - e].every((y) => inXY(x, y))); }
      for (let i = 0; i < xs.length; ) {
        if (!ok[i]) { i++; continue; }
        let j = i;
        while (j + 1 < xs.length && ok[j + 1]) j++;
        const a = xs[i]! - 0.05, b = xs[j]! + 0.05;
        i = j + 1;
        // Zugang: am Gangende (quer im Gang) oder seitlich an der Gangkante
        const endLen = ax.filter((p) => Math.abs(p.y - yc) <= A / 2 - 0.05 && (Math.abs(p.x - a + 0.3) < 0.2 || Math.abs(p.x - b - 0.3) < 0.2)).reduce((s0, p) => s0 + p.L, 0);
        const sideLen = ax.filter((p) => p.x > a && p.x < b && (Math.abs(p.y - (yc - A / 2 - 0.3)) < 0.06 || Math.abs(p.y - (yc + A / 2 + 0.3)) < 0.06)).reduce((s0, p) => s0 + p.L, 0);
        if (endLen < Math.min(A, DOOR_W) - 0.05 && sideLen < DOOR_W) continue;
        if (b - a < W) continue;
        for (const fromEnd of [false, true]) {
          const out: V[][] = [];
          const n = Math.floor((b - a) / W + 1e-6);
          for (let m = 0; m < n && out.length < max; m++) {
            const xa = fromEnd ? b - (m + 1) * W : a + m * W, xb = xa + W;
            for (const [ya, yb] of [[yc + A / 2, yc + A / 2 + W], [yc - A / 2 - W, yc - A / 2]] as const) {
              if (out.length >= max) break;
              // seitliche Tür in den Gang bleibt frei
              if (ax.some((p) => p.x > xa + 0.05 && p.x < xb - 0.05 && (Math.abs(p.y - ya + 0.3) < 0.06 || Math.abs(p.y - yb - 0.3) < 0.06))) continue;
              if (rectXY(xa, xb, ya, yb)) out.push(toWr(xa, xb, ya, yb));
            }
          }
          if (out.length > best.length) best = out;
        }
        if (best.length >= max) return best.slice(0, max);
      }
    }
  }
  return best.slice(0, max);
}

/**
 * Türen der Räume der Zone (Nutzer 02./07.12.2026: jeder Raum hat eine Tür; Treppe → Schleuse → Garage): je Raum eine Öffnung in
 * einer Kante, davor Fahrfläche (0,3 und 1,2 m), eine Schleuse, ein Kellergang oder die Podestkante des Treppenraums. Schleusen: eine
 * Tür zum Treppenraum (am Podest), eine zur Garage. Abteile öffnen in den Gang ihres Kellerraums.
 */
function zoneDoors(rooms: GarageRoom[], o: { cores: V[][]; slots: { K: V[]; segs: [V, V][]; ci: number; house: string }[]; floorPt: (p: V) => boolean }): void {
  type Cand = { at: [P, P]; o1: V; o2: V; e0: V; e1: V; i1: V; mid: V; off: number; far: V[] };
  const cands = (ring: Ring): Cand[] => {
    const out: Cand[] = [];
    const sgn = Math.sign(ringArea(ring)) || 1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < DOOR_W + 0.2) continue;
      const d = { x: (b[0] - a[0]) / L, y: (b[1] - a[1]) / L };
      const n = { x: d.y * sgn, y: -d.x * sgn };
      const at = (cc: number, k: number): V => ({ x: a[0] + d.x * cc + n.x * k, y: a[1] + d.y * cc + n.y * k });
      for (let cc = 0.1 + DOOR_W / 2; cc <= L - 0.1 - DOOR_W / 2 + 1e-6; cc += 0.1)
        out.push({ at: [toP(at(cc - DOOR_W / 2, 0)), toP(at(cc + DOOR_W / 2, 0))], o1: at(cc, 0.3), o2: at(cc, 1.2), e0: at(cc - DOOR_W / 2 + 0.05, 0.3), e1: at(cc + DOOR_W / 2 - 0.05, 0.3), i1: at(cc, -0.3), mid: at(cc, 0), off: Math.abs(cc - L / 2), far: [at(cc, 0.6), at(cc - DOOR_W / 2 + 0.05, 0.6), at(cc + DOOR_W / 2 - 0.05, 0.6)] });
    }
    return out;
  };
  const inR = (p: V, r: Ring) => pointInRing([p.x, p.y], r);
  const cellars = rooms.filter((r) => r.kind === 'cellar');
  const inCellar = (p: V) => cellars.some((c) => inR(p, c.ring));
  const inRoom = (p: V) => rooms.some((r) => r.kind !== 'cellar' && inR(p, r.ring));
  const best = (cs: Cand[], ok: (c: Cand) => boolean) => cs.filter(ok).sort((x, y) => x.off - y.off)[0];
  const add = (r: BasementRoom, c: Cand | undefined, to: BasementDoor['to']) => {
    if (c) r.doors = [...(r.doors ?? []), { at: c.at, to }];
    return !!c;
  };
  const toFloor = (c: Cand) => [c.o1, c.o2, c.e0, c.e1].every(o.floorPt) && !inRoom(c.o1) && !inRoom(c.o2);
  const toKind = (kind: BasementRoomKind) => (c: Cand) => rooms.some((x) => x.kind === kind && inR(c.o1, x.ring) && inR(c.e0, x.ring) && inR(c.e1, x.ring));
  const toCore = (sl: { K: V[]; segs: [V, V][] }) => (c: Cand) => {
    const pts = [toV(c.at[0]), c.mid, toV(c.at[1])];
    // die Türmitte liegt am Podest (bis AIRLOCK_REACH)
    return sl.segs.length ? landingFit(pts, sl.segs, true) <= AIRLOCK_REACH && sl.segs.some(([a, b]) => segDist(c.mid, a, b) <= AIRLOCK_REACH) : pts.every((p) => segDistMin(p, sl.K) < 0.3);
  };
  // nur Türen nahe einem Kern prüfen (die Prüfung am Podest ist teuer)
  const anyCore = (c: Cand) => o.slots.some((sl) => segDistMin(c.mid, sl.K) < 0.5 && toCore(sl)(c));
  // Türblätter (Nutzer 09.12.2026: in der Schleuse treffen sich keine Türblätter): das Blatt schlägt am Anschlag at[0] in den Raum
  // (Darstellung im Kellerplan); als Kreis mit Türbreite um den Anschlag gerechnet. Anschläge zweier Türen je am fernen Ende.
  const ends = (c: Cand): [V, V] => [toV(c.at[0]), toV(c.at[1])];
  /** Anschläge (0 = at[0], 1 = at[1]) zweier Türen mit größtem Abstand, wenn die Blätter frei sind */
  const hinges = (c: Cand, k: Cand): [number, number] | null => {
    let bestH: [number, number] | null = null, bd = -1;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const p = ends(c)[i]!, q = ends(k)[j]!, dd = Math.hypot(p.x - q.x, p.y - q.y);
      if (dd > bd) { bd = dd; bestH = [i, j]; }
    }
    return bd >= SWING_GAP - 1e-6 ? bestH : null;
  };
  const hinged = (c: Cand, h: number): Cand => (h ? { ...c, at: [c.at[1], c.at[0]] } : c);
  /** Anschläge der Türen je Schleuse (die Türen der Nebenräume öffnen nicht im Schlag ihrer Blätter) */
  const swings = new Map<BasementRoom, V[]>();
  for (const r of rooms) delete r.doors;
  // Schleusen zuerst: die Türen der Nebenräume in eine Schleuse richten sich nach deren Türen
  for (const r of [...rooms.filter((x) => x.kind === 'airlock'), ...rooms.filter((x) => x.kind !== 'airlock')]) {
    const cs = cands(r.ring);
    const free = (c: Cand) => !inCellar(c.i1);
    if (r.kind === 'airlock') {
      const sl = o.slots.find((x) => x.ci === r.core && x.house === r.building);
      // am Podest (Nutzer 02.12.2026), möglichst bündig an der Wand des Treppenraums (Prüfung ug.airlockPath: Tür in der Kernwand)
      const atWall = (c: Cand) => o.cores.some((K) => [toV(c.at[0]), c.mid, toV(c.at[1])].every((p) => segDistMin(p, K) < 0.25));
      const coreAll = sl ? cs.filter((c) => toCore(sl)(c) && atWall(c)) : [];
      // keine Tür bündig am Podest in der Kernwand (das Podest ragt über den Garagenumriss, die Schleuse erreicht nur sein Ende): dann
      // in der Kernwand so nah wie möglich am Podest – nicht um die Ecke durch die Außenwand (Fixtures Hochhaus, Drehlage 3, 12.12.2026)
      const nearL = (c: Cand) => (sl ? Math.min(...sl.segs.map(([a, b]) => segDist(c.mid, a, b))) : Infinity);
      const wallNear = !coreAll.length && sl?.segs.length ? cs.filter((c) => atWall(c) && nearL(c) <= AIRLOCK_REACH).sort((x, y) => nearL(x) - nearL(y)) : [];
      const coreCs = coreAll.length ? coreAll.sort((x, y) => x.off - y.off) : wallNear.length ? wallNear : (sl ? cs.filter(toCore(sl)) : []).sort((x, y) => x.off - y.off);
      const garageOk = (c: Cand) => toFloor(c) && !(sl && toCore(sl)(c)) && !atWall(c);
      const garCs = cs.filter(garageOk).sort((x, y) => x.off - y.off);
      // Tür zum Treppenraum und Garagentür als Paar ohne Kollision der Türblätter (Nutzer 09.12.2026), die Garagentür bevorzugt in
      // der Wand gegenüber (Durchgangsschleuse), dann beide Türen möglichst mittig
      const dir = (c: Cand) => { const a = toV(c.at[0]), b = toV(c.at[1]), L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; };
      const opp = (c: Cand, k: Cand) => Math.abs(dir(c).x * dir(k).x + dir(c).y * dir(k).y) > 0.95;
      const strip = Math.min(...r.ring.map((p, i) => { const q2 = r.ring[(i + 1) % r.ring.length]!; return Math.hypot(q2[0] - p[0], q2[1] - p[1]); })) <= AIRLOCK_STRIP_W + 0.05;
      let pair: [Cand, Cand] | null = null, pairCost = Infinity;
      for (const k of coreCs)
        for (const c of garCs) {
          // Türmitten mindestens AIRLOCK_DOOR_DIST auseinander (Garagenverordnung); ohne solches Paar zählt nur die Kollision
          const far = Math.hypot(c.mid.x - k.mid.x, c.mid.y - k.mid.y) >= AIRLOCK_DOOR_DIST - 0.02;
          // am Streifen (Nutzer 09.12.2026) die Garagentür an der Stirnseite, nicht gegenüber in der Längswand
          const cost = (far ? 0 : 1000) + (opp(c, k) === strip ? 10 : 0) + k.off + c.off;
          if (cost >= pairCost) continue;
          const h = hinges(k, c);
          if (!h) continue;
          pair = [hinged(k, h[0]), hinged(c, h[1])]; pairCost = cost;
        }
      const cd = pair ? pair[0] : coreCs[0];
      const gd = pair ? pair[1] : garCs[0];
      add(r, cd, 'core');
      add(r, gd, 'garage');
      swings.set(r, [...(cd ? [toV(cd.at[0])] : []), ...(gd ? [toV(gd.at[0])] : [])]);
      continue;
    }
    if (r.kind === 'cellar') {
      const e = rooms.find((x) => x.kind === 'cellarRoom' && inR(toV(centroidOf(r.ring)), x.ring));
      if (e) add(r, best(cs, (c) => inR(c.o1, e.ring) && !inCellar(c.o1)), 'aisle');
      continue;
    }
    // ein Kellergang führt hinaus (Podest, Schleuse, Garage) – nur ohne solchen Ausgang in den nächsten Gang; die Räume am Gang
    // öffnen selbst in ihn
    // Nutzer 08.12.2026: alle Nebenräume über Treppenraum bzw. Schleuse erschlossen – keine Tür zur Garage (die hat nur die Schleuse)
    // Nebenraum (eine Zone, ein Raum): eine Tür in jede Schleuse, an die er grenzt; sonst zum Podest
    if (r.kind === 'ancillary') {
      let n = 0;
      // bündig an der Schleuse; an einer gedrehten Schleuse (Raster der Zone) auch über eine Fuge bis 0,3 m
      const into = (a: BasementRoom, c: Cand) => free(c) && ((inR(c.o1, a.ring) && inR(c.e0, a.ring) && inR(c.e1, a.ring)) || (c.far.every((p) => inR(p, a.ring)) && !inRoom(c.o1)));
      // die Tür schlägt nicht in die Türen der Schleuse (Nutzer 09.12.2026); geht das an keiner Schleuse, dann zum Podest, erst zuletzt
      // trotzdem in die Schleuse (der Raum bliebe sonst ohne Tür)
      const clearOf = (a: BasementRoom) => (c: Cand) => !(swings.get(a) ?? []).some((h) => [...ends(c), c.mid].some((p) => Math.hypot(p.x - h.x, p.y - h.y) < DOOR_W + 0.05));
      const als = rooms.filter((x) => x.kind === 'airlock');
      for (const a of als) if (add(r, best(cs, (c) => into(a, c) && clearOf(a)(c)), 'airlock')) n++;
      if (!n && add(r, best(cs, (c) => free(c) && anyCore(c)), 'core')) n++;
      if (!n) for (const a of als) if (add(r, best(cs, (c) => into(a, c)), 'airlock')) n++;
      continue;
    }
    const order: [(c: Cand) => boolean, BasementDoor['to']][] = r.kind === 'corridor'
      ? [[toKind('airlock'), 'airlock'], [anyCore, 'core'], [toKind('corridor'), 'aisle']]
      : r.kind === 'cellarRoom'
        ? [[toKind('corridor'), 'aisle'], [toKind('airlock'), 'airlock'], [anyCore, 'core']]
        : [[toKind('airlock'), 'airlock'], [toKind('corridor'), 'aisle'], [anyCore, 'core']];
    for (const [ok, to] of order) {
      if (add(r, best(cs, (c) => free(c) && ok(c)), to)) break;
    }
  }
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
 * Freie Kanten der Podeste aus dem Grundriss (gebäudelokal, `properties.landingEdges`, Nutzer 02.12.2026): dort – und nur dort –
 * öffnen Schleusen und Nebenräume zum Treppenraum. Fehlt die Angabe (Grundriss nicht generiert), gilt der Kernumriss.
 */
export function planCoresOf(b: { properties?: unknown }): P[][] {
  const e = (b.properties as { planCores?: unknown } | undefined)?.planCores;
  // je Treppenraum ein Rechteck (Nutzer 07.12.2026 (3): „einfaches Rechteck statt merkwürdiger Geometrie“) – auch für früher
  // gespeicherte, gezackte Umrisse
  // Ausnahme: Kern mit einer schrägen Seite (Rückwand am Podest bzw. Schacht einer schiefen Ecke, Nutzer 12.12.2026: „dürfen schräg
  // sein“) bleibt wie im Regelgeschoss – das Rechteck an der längsten (schrägen) Kante stand im UG verdreht
  return Array.isArray(e) ? (e.filter((x) => Array.isArray(x) && x.length >= 3) as P[][]).map((r) => (oneSkewSide(r) ? r.map((p) => [p[0], p[1]] as P) : coreRect(r))) : [];
}

/** Viereck mit zwei benachbarten rechten Ecken, die beiden anderen bis 12° schief: Kern mit einer schrägen Seite */
export function oneSkewSide(ring: readonly P[]): boolean {
  if (ring.length !== 4) return false;
  const ang = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const dev = ring.map((p, i) => {
    const q = ring[(i + 1) % 4]!, r = ring[(i + 2) % 4]!;
    const d = Math.abs(ang(p, q) - ang(q, r)) % Math.PI;
    return Math.abs(d - Math.PI / 2);
  });
  const ok = (Math.PI * 1.5) / 180, max = (Math.PI * 12) / 180;
  return dev.some((d, i) => d < ok && dev[(i + 1) % 4]! < ok && dev[(i + 2) % 4]! < max && dev[(i + 3) % 4]! < max);
}

/** umschließendes Rechteck eines Kernumrisses (gegen den Uhrzeigersinn), ausgerichtet an seiner längsten Kante */
export function coreRect(r: readonly P[]): P[] {
  let ang = 0, best = -1;
  r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > best + 1e-6) { best = L; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  });
  const c = Math.cos(ang), s = Math.sin(ang);
  const us = r.map((p) => p[0] * c + p[1] * s), vs = r.map((p) => -p[0] * s + p[1] * c);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const rd = (x: number) => Math.round(x * 1000) / 1000;
  return ([[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as P[]).map(([u, v]) => [rd(u * c - v * s), rd(u * s + v * c)] as P);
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
 * Lage für die Rampe einer Tiefgarage (Welt): Umriss, Kerne wie im UG-Plan (Treppenräume aus den Grundrissen, garageCoresOf) und die
 * Umrisse der Gebäude über der Garage – Rampe von Hand ziehen und Rampe neu wählen rechnen damit, nicht mit den Kernen der
 * Generierung (Nutzer 11.12.2026: „Die Rampe ist so gelegt worden, dass sie ein Treppenhaus durchquert“).
 */
export function garageRampSite(p: Parking, objects: readonly { type: string }[], meshesOf: MeshesOf = storedMeshes): { outline: V[]; cores: V[][]; buildings: V[][] } | null {
  if (p.footprint.type !== 'polygon' || !p.properties.garage) return null;
  const tw = worldOf(p);
  const outline = p.footprint.polygon.map(tw);
  const buildings: V[][] = [];
  for (const b of objects as Building[]) {
    if (b.type !== 'building') continue;
    try {
      const base = basementBase(meshesOf(b));
      const w = worldOf(b);
      for (const r of base?.outline ?? []) if (ringArea(r) > 0) buildings.push(r.map((q) => w(toV(q))));
    } catch {
      /* ohne Umriss */
    }
  }
  return { outline, cores: garageCoresOf(p, objects, meshesOf), buildings };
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
  const raw = Array.isArray(e) ? (e.filter((x) => Array.isArray(x) && x.length === 2) as [P, P][]) : [];
  // auf die Wand des Kernrechtecks (planCoresOf) gelegt: die Podestkante liegt innen, die Schleuse schließt außen am Rechteck an
  const rects = planCoresOf(b);
  return rects.length ? raw.map((x) => snapToRect(x, rects)) : raw;
}

/** Kante auf die nächste parallele Seite (bis 1,5 m) eines der Rechtecke projiziert, auf die Seite begrenzt */
function snapToRect([a, b]: [P, P], rects: readonly P[][]): [P, P] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let best: [P, P] | null = null, bd = 1.5;
  for (const r of rects)
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length]!;
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 1e-6) return;
      const s: P = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      if (Math.abs(s[0] * t[0] + s[1] * t[1]) < 0.98) return;
      const d = Math.abs((m[0] - p[0]) * s[1] - (m[1] - p[1]) * s[0]);
      if (d >= bd) return;
      const proj = (x: P): P => { const k = Math.max(0, Math.min(l, (x[0] - p[0]) * s[0] + (x[1] - p[1]) * s[1])); return [p[0] + s[0] * k, p[1] + s[1] * k]; };
      bd = d;
      best = [proj(a), proj(b)];
    });
  return best ?? [a, b];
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

/** was 0,4 m vor einer Raumkante liegt: Garagenboden, Festes (Außenwand, Kern, anderer Raum) oder Stellplatz bzw. Rampe */
export type FloorAt = (p: P) => 'floor' | 'fixed' | 'spot';
/**
 * Seiten eines Raums (Nutzer 07.12.2026: „Fahrradraum steht mitten in der Fahrgasse“): die Kanten (ab 1 m) im Rahmen `frame` (rad)
 * nach ihrer Außennormalen vier Seiten zugeordnet (0: +u, 1: +v, 2: −u, 3: −v); je Seite die Kantenlänge `len` und die Länge `open`,
 * vor der Garagenboden liegt; `fixed` die Länge aller Kanten an Außenwand, Kern oder Raum
 */
export function openSides(ring: readonly P[], frame: number, at: FloorAt): { open: number[]; len: number[]; fixed: number; perimeter: number } {
  const open = [0, 0, 0, 0], len = [0, 0, 0, 0];
  let fixed = 0, perimeter = 0;
  const sgn = Math.sign(ring.reduce((s0, p, i) => { const q = ring[(i + 1) % ring.length]!; return s0 + p[0] * q[1] - q[0] * p[1]; }, 0)) || 1;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) return;
    // Außennormale (gegen den Uhrzeigersinn: rechts der Kante)
    const n: P = [((b[1] - a[1]) / L) * sgn, (-(b[0] - a[0]) / L) * sgn];
    const side = ((Math.round((Math.atan2(n[1], n[0]) - frame) / (Math.PI / 2)) % 4) + 4) % 4;
    perimeter += L;
    if (L >= 1) len[side] += L;
    const k = Math.max(1, Math.round(L / 0.25));
    for (let j = 0; j < k; j++) {
      const c = ((j + 0.5) / k) * L;
      const v = at([a[0] + ((b[0] - a[0]) / L) * c + n[0] * 0.4, a[1] + ((b[1] - a[1]) / L) * c + n[1] * 0.4]);
      if (v === 'floor' && L >= 1) open[side] += L / k;
      if (v === 'fixed') fixed += L / k;
    }
  });
  return { open, len, fixed, perimeter };
}
/** eine Seite ist offen (man fährt an ihr vorbei), wenn vor mindestens AISLE_OPEN_M und 40 % ihrer Länge Garagenboden liegt */
const AISLE_OPEN_M = 1.5;
/** ein Raum steht an Wand, Kern oder Raum, wenn mindestens dieser Anteil seines Umfangs daran liegt */
const ANCHOR_SHARE = 0.25;
/**
 * Raum in der Fahrgasse (Nutzer 07.12.2026: „Fahrradraum steht mitten in der Fahrgasse“): an zwei oder mehr Seiten Garagenboden und
 * kaum an Außenwand, Kern oder Raum gelehnt (Stellplätze zählen nicht – sie halten keinen Raum) – er steht als Insel bzw. Halbinsel in
 * der Fahrfläche
 */
export function blocksAisle(s: { open: readonly number[]; len: readonly number[]; fixed: number; perimeter: number }): boolean {
  const nOpen = s.open.filter((o, i) => o >= AISLE_OPEN_M && o >= 0.4 * s.len[i]!).length;
  return nOpen >= 2 && s.fixed < ANCHOR_SHARE * s.perimeter;
}

/** einspringende Ecken eines Raums (Kanten ab 0,3 m), deren Nische Garagenboden ist – die Front zur Fahrfläche ist dann nicht gerade */
export function notchCorners(ring: readonly P[], at: FloorAt): { a: P; v: P; b: P }[] {
  const n = ring.length;
  const sgn = Math.sign(ringArea(ring as P[])) || 1;
  const out: { a: P; v: P; b: P }[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!, v = ring[i]!, b = ring[(i + 1) % n]!;
    const la = Math.hypot(v[0] - a[0], v[1] - a[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
    if (la < 0.3 || lb < 0.3) continue;
    const cr = (v[0] - a[0]) * (b[1] - v[1]) - (v[1] - a[1]) * (b[0] - v[0]);
    if (cr * sgn >= -1e-6 * la * lb) continue;
    // Punkt in der Nische, 0,25 m von der Ecke weg vom Raum
    const pr: P = [v[0] + ((b[0] - v[0]) / lb - (v[0] - a[0]) / la) * 0.25, v[1] + ((b[1] - v[1]) / lb - (v[1] - a[1]) / la) * 0.25];
    if (!pointInRing(pr, ring as P[]) && at(pr) === 'floor') out.push({ a, v, b });
  }
  return out;
}
/**
 * Restflächen des Garagenbodens (Nutzer 08.12.2026, Neustadt 848/a: „Restflächen hinter den Treppenkernen füllen“): Raster `G` im
 * Rahmen `frame`; gebraucht sind die Fahrflächen (`traffic`: Gassen vor den Plätzen, An- und Abfahrt der Rampe) und die Vorplätze der
 * Türen (`door`, 1,5 m). Freier Boden, der zwei Fahrflächen verbindet, bleibt Fahrfläche; in einem Bereich an nur einer Fahrfläche
 * bleibt je Türvorplatz der kürzeste Weg zu ihr (1,5 m breit, Weg der Schleuse) – der Rest ist Restfläche. Rückgabe: Restflächen als
 * Zusammenhangskomponenten (Zellmitten, Fläche m²).
 */
export function floorLeftovers(o: { bbox: readonly P[]; frame: number; floor: (p: P) => boolean; traffic: (p: P) => boolean; door: (p: P) => boolean; G?: number; pathR?: number; route?: number }): { cells: P[]; ij: [number, number][]; area: number }[] {
  const G = o.G ?? 0.5, R = o.pathR ?? 1;
  const cf = Math.cos(o.frame), sf = Math.sin(o.frame);
  const toF = (p: P): P => [p[0] * cf + p[1] * sf, -p[0] * sf + p[1] * cf];
  const toW = (u: number, v: number): P => [u * cf - v * sf, u * sf + v * cf];
  const fs = o.bbox.map(toF);
  const u0 = Math.min(...fs.map((p) => p[0])) - G, v0 = Math.min(...fs.map((p) => p[1])) - G;
  const nu = Math.ceil((Math.max(...fs.map((p) => p[0])) - u0) / G) + 2, nv = Math.ceil((Math.max(...fs.map((p) => p[1])) - v0) / G) + 2;
  if (nu * nv > 600_000) return [];
  const at = (k: number): P => toW(u0 + (Math.floor(k / nv) + 0.5) * G, v0 + ((k % nv) + 0.5) * G);
  // 0 belegt, 1 Fahrfläche, 2 frei, 3 Türvorplatz
  const cls = new Uint8Array(nu * nv);
  for (let k = 0; k < cls.length; k++) {
    const p = at(k);
    cls[k] = !o.floor(p) ? 0 : o.traffic(p) ? 1 : o.door(p) ? 3 : 2;
  }
  const nb = (k: number): number[] => {
    const i = Math.floor(k / nv), j = k % nv, out: number[] = [];
    if (i > 0) out.push(k - nv);
    if (i < nu - 1) out.push(k + nv);
    if (j > 0) out.push(k - 1);
    if (j < nv - 1) out.push(k + 1);
    return out;
  };
  // Fahrflächen zusammenhängend nummeriert
  const tid = new Int32Array(nu * nv).fill(-1);
  let nt = 0;
  for (let k = 0; k < cls.length; k++) {
    if (cls[k] !== 1 || tid[k] >= 0) continue;
    const st = [k];
    tid[k] = nt;
    while (st.length) for (const m of nb(st.pop()!)) if (cls[m] === 1 && tid[m] < 0) { tid[m] = nt; st.push(m); }
    nt++;
  }
  const keep = new Uint8Array(nu * nv);
  const seen = new Uint8Array(nu * nv);
  for (let k = 0; k < cls.length; k++) {
    if ((cls[k] !== 2 && cls[k] !== 3) || seen[k]) continue;
    // Bereich aus freiem Boden und Türvorplätzen
    const reg: number[] = [];
    const st = [k];
    seen[k] = 1;
    const T = new Set<number>();
    while (st.length) {
      const c = st.pop()!;
      reg.push(c);
      for (const m of nb(c)) {
        if (cls[m] === 1) T.add(tid[m]!);
        if ((cls[m] === 2 || cls[m] === 3) && !seen[m]) { seen[m] = 1; st.push(m); }
      }
    }
    if (T.size >= 2) { for (const c of reg) keep[c] = 1; continue; }
    for (const c of reg) if (cls[c] === 3) keep[c] = 1;
    if (T.size === 0) continue;
    // Durchfahrt (`route` Zellen Abstand zu Hindernissen, also gut zwei Zellen breiter): ein breiter Teil des Bereichs, der die
    // Fahrfläche an zwei getrennten Stellen (mindestens 3 m auseinander) berührt, ist eine Schleife der Fahrfläche – er bleibt
    if (o.route) {
      const rt: number = o.route;
      const inR = new Set(reg);
      const pass = (m: number) => inR.has(m) || cls[m] === 1;
      const dist = new Map<number, number>();
      const q0: number[] = [];
      for (const c of reg) {
        const i = Math.floor(c / nv), j = c % nv;
        let edge = false;
        for (let di = -1; di <= 1 && !edge; di++) for (let dj = -1; dj <= 1 && !edge; dj++) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nu || jj >= nv || !pass(ii * nv + jj)) edge = true;
        }
        if (edge) { dist.set(c, 1); q0.push(c); }
      }
      for (let h = 0; h < q0.length; h++) {
        const c = q0[h]!, i = Math.floor(c / nv), j = c % nv, d = dist.get(c)!;
        for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
          const m = (i + di) * nv + (j + dj);
          if (i + di < 0 || j + dj < 0 || i + di >= nu || j + dj >= nv || !inR.has(m) || dist.has(m)) continue;
          dist.set(m, d + 1);
          q0.push(m);
        }
      }
      const wide = reg.filter((c) => (dist.get(c) ?? Infinity) > rt);
      const wset = new Set(wide), wseen = new Set<number>();
      for (const w0 of wide) {
        if (wseen.has(w0)) continue;
        const comp: number[] = [w0];
        wseen.add(w0);
        for (let h = 0; h < comp.length; h++) for (const m of nb(comp[h]!)) if (wset.has(m) && !wseen.has(m)) { wseen.add(m); comp.push(m); }
        // Berührstellen mit der Fahrfläche (innerhalb von route Zellen), zusammenhängend gruppiert
        const near = comp.filter((c) => (dist.get(c) ?? 0) <= rt + 1 && (() => {
          const i = Math.floor(c / nv), j = c % nv;
          for (let di = -rt - 1; di <= rt + 1; di++) for (let dj = -rt - 1; dj <= rt + 1; dj++) {
            const ii = i + di, jj = j + dj;
            if (ii >= 0 && jj >= 0 && ii < nu && jj < nv && cls[ii * nv + jj] === 1) return true;
          }
          return false;
        })());
        const nset = new Set(near), groups: number[][] = [], gseen = new Set<number>();
        for (const c of near) {
          if (gseen.has(c)) continue;
          const g = [c];
          gseen.add(c);
          for (let h = 0; h < g.length; h++) {
            const i = Math.floor(g[h]! / nv), j = g[h]! % nv;
            for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const m = (i + di) * nv + (j + dj); if (nset.has(m) && !gseen.has(m)) { gseen.add(m); g.push(m); } }
          }
          groups.push(g);
        }
        const gap = (a: number[], b: number[]) => Math.min(...a.map((x) => Math.min(...b.map((y) => Math.hypot(Math.floor(x / nv) - Math.floor(y / nv), (x % nv) - (y % nv)) * G))));
        if (!groups.some((a, i) => groups.some((b, k) => k > i && gap(a, b) >= 3))) continue;
        // die Durchfahrt in voller Breite
        for (const c of comp) {
          const i = Math.floor(c / nv), j = c % nv;
          for (let di = -rt; di <= rt; di++) for (let dj = -rt; dj <= rt; dj++) {
            const m = (i + di) * nv + (j + dj);
            if (inR.has(m)) keep[m] = 1;
          }
        }
      }
    }
    // Wege: Breitensuche von der Fahrfläche aus durch den Bereich, von jedem Türvorplatz zurück
    const inReg = new Set(reg);
    const prev = new Map<number, number>();
    const q: number[] = [];
    for (const c of reg) if (nb(c).some((m) => cls[m] === 1)) { prev.set(c, -1); q.push(c); }
    for (let h = 0; h < q.length; h++) for (const m of nb(q[h]!)) if (inReg.has(m) && !prev.has(m)) { prev.set(m, q[h]!); q.push(m); }
    for (const c of reg) {
      if (cls[c] !== 3 || !prev.has(c)) continue;
      for (let x = c; x >= 0; x = prev.get(x)!) {
        const i = Math.floor(x / nv), j = x % nv;
        for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) {
          const y = (i + di) * nv + (j + dj);
          if (i + di >= 0 && i + di < nu && j + dj >= 0 && j + dj < nv && inReg.has(y)) keep[y] = 1;
        }
      }
    }
  }
  const out: { cells: P[]; ij: [number, number][]; area: number }[] = [];
  const done = new Uint8Array(nu * nv);
  for (let k = 0; k < cls.length; k++) {
    if (cls[k] !== 2 || keep[k] || done[k]) continue;
    const st = [k], cells: P[] = [], ij: [number, number][] = [];
    done[k] = 1;
    while (st.length) {
      const c = st.pop()!;
      cells.push(at(c));
      ij.push([Math.floor(c / nv), c % nv]);
      for (const m of nb(c)) if (cls[m] === 2 && !keep[m] && !done[m]) { done[m] = 1; st.push(m); }
    }
    out.push({ cells, ij, area: cells.length * G * G });
  }
  return out;
}
export const notchesToFloor = (ring: readonly P[], at: FloorAt): number => notchCorners(ring, at).length;

/** Länge der gemeinsamen Kanten zweier Ringe (kollinear bis 2 cm) */
function sharedLen(a: readonly P[], b: readonly P[]): number {
  let L = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!, q = a[(i + 1) % a.length]!;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 1e-6) continue;
    const d: P = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    for (let j = 0; j < b.length; j++) {
      const r = b[j]!, s = b[(j + 1) % b.length]!;
      const off = (x: P) => Math.abs((x[0] - p[0]) * d[1] - (x[1] - p[1]) * d[0]);
      if (off(r) > 0.02 || off(s) > 0.02) continue;
      const t0 = (r[0] - p[0]) * d[0] + (r[1] - p[1]) * d[1], t1 = (s[0] - p[0]) * d[0] + (s[1] - p[1]) * d[1];
      L += Math.max(0, Math.min(l, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)));
    }
  }
  return L;
}

/** doppelte und (bis 2 cm) kollineare Ecken entfernen – die Schnitte der Restflächen erzeugen sie */
/** konvexe Hülle (monotone chain, CCW) */
function hullV(pts: V[]): V[] {
  const P0 = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (P0.length < 3) return P0;
  const cr = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (src: V[]) => { const h: V[] = []; for (const p of src) { while (h.length >= 2 && cr(h[h.length - 2]!, h[h.length - 1]!, p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(P0), ...half([...P0].reverse())];
}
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
      else if (kd && coreNear(kd) !== undefined) edge(`core:${coreNear(kd)}`, id, kd);
      else if (ad) {
        // die Schleuse, in die die Tür öffnet (je Kern bzw. die angrenzende)
        const dm: P = [(ad[0][0] + ad[1][0]) / 2, (ad[0][1] + ad[1][1]) / 2], dl = Math.hypot(ad[1][0] - ad[0][0], ad[1][1] - ad[0][1]) || 1;
        const side = [0.3, -0.3].map((k): P => [dm[0] - ((ad[1][1] - ad[0][1]) / dl) * k, dm[1] + ((ad[1][0] - ad[0][0]) / dl) * k]);
        const ai0 = rooms.findIndex((x) => x.kind === 'airlock' && side.some((q) => pointInRing(q, x.ring)));
        const ai = ai0 >= 0 ? ai0 : rooms.findIndex((x) => x.kind === 'airlock' && x.core === r.core);
        if (ai >= 0) edge(`room:${ai}`, id, ad);
      } else if (door(r, 'garage')) edge(id, 'garage', door(r, 'garage'));
      else if (door(r, 'aisle')) via(r, i, 'aisle');
    } else if (r.kind === 'corridor' || ((r.kind === 'storage' || r.kind === 'utility' || r.kind === 'technical' || r.kind === 'waste' || r.kind === 'bike' || r.kind === 'ancillary') && !door(r, 'garage') && (door(r, 'aisle') || door(r, 'airlock') || door(r, 'core')))) {
      // Kellergang und Räume, die in einen Gang oder eine Schleuse öffnen: Kante zum Raum hinter der Tür, der Gang auch zur Garage
      if (door(r, 'garage')) edge(id, 'garage', door(r, 'garage'));
      const kd = door(r, 'core'), kc = kd ? (r.core !== undefined && cores.includes(r.core) ? r.core : coreNear(kd)) : undefined;
      if (kd && kc !== undefined) edge(`core:${kc}`, id, kd);
      via(r, i, 'aisle');
      via(r, i, 'airlock');
    } else if (r.kind !== 'installation' && r.kind !== 'storage') edge(id, 'garage', door(r, 'garage'));
  });
  return { nodes, edges };
  /** Treppenraum an einer Tür zum Podest: der Kern der nächsten Schleuse (die Räume kennen die Kernumrisse nicht) */
  function coreNear(at: [P, P]): number | undefined {
    const m: P = [(at[0][0] + at[1][0]) / 2, (at[0][1] + at[1][1]) / 2];
    let best: number | undefined, bd = Infinity;
    for (const x of rooms) {
      if (x.kind !== 'airlock' || x.core === undefined || !cores.includes(x.core)) continue;
      const d = Math.min(...x.ring.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1])));
      if (d < bd) { bd = d; best = x.core; }
    }
    return best;
  }
  /** Kante durch die Tür `to` des Raums i zum Raum dahinter (Gang, Kellerraum, Schleuse) */
  function via(r: BasementRoom, i: number, to: BasementDoor['to']): void {
    for (const d of r.doors ?? []) {
      if (d.to !== to) continue;
      const [a, b] = d.at;
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const n: P = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      for (const k of [0.3, -0.3]) {
        const q: P = [m[0] + n[0] * k, m[1] + n[1] * k];
        if (pointInRing(q, r.ring)) continue;
        const j = rooms.findIndex((x, jj) => jj !== i && x.kind !== 'cellar' && pointInRing(q, x.ring));
        // dahinter ein Gang bzw. eine Schleuse des Nachbarhauses (gemeinsame Gänge): sie führen zur Garage
        if (j < 0) {
          if (!edges.some((e) => e.a === `room:${i}` && e.b === 'garage')) edge(`room:${i}`, 'garage', d.at);
          continue;
        }
        if (!edges.some((e) => (e.a === `room:${i}` && e.b === `room:${j}`) || (e.a === `room:${j}` && e.b === `room:${i}`))) edge(`room:${j}`, `room:${i}`, d.at);
      }
    }
  }
}

function segDist(p: V, a: V, b: V): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/**
 * Breite nach Lage im 1. UG (Dok. 116, Nutzer 10.12.2026): steht an einer Längsseite eines Platzes ein Raum (oder Wand, Kern, Rampe)
 * näher als `edge.gap`, braucht der Platz die Breite für begrenzte Plätze. Fehlt sie, wächst er zuerst in den Spalt, dann in den Raum
 * hinein (der Raum verliert den Streifen); an Wand, Kern oder Rampe allein entfällt er (wie fitSpotWidths). Räume werden verändert.
 */
function widenAtRooms(spots: V[][], rooms: GarageRoom[], P: V[], hard: V[][], edge: { one: number; both: number; gap: number }, aisle = 6): V[][] {
  const roomV = () => rooms.map((r) => r.ring.map(toV));
  const out: V[][] = [];
  for (let k = 0; k < spots.length; k++) {
    const sp = spots[k]!;
    if (sp.length !== 4) { out.push(sp); continue; }
    const f = { x: sp[1]!.x - sp[0]!.x, y: sp[1]!.y - sp[0]!.y }, s = { x: sp[3]!.x - sp[0]!.x, y: sp[3]!.y - sp[0]!.y };
    const fl = Math.hypot(f.x, f.y), sl = Math.hypot(s.x, s.y);
    if (sl < 1e-6 || fl > 1.8 * sl) { out.push(sp); continue; }
    const sinA = Math.abs(f.x * s.y - f.y * s.x) / (fl * sl), w = fl * sinA;
    const rv = roomV();
    const [gl, gr] = spotSideGaps(sp, P, [...hard, ...rv]);
    const bl = gl < edge.gap - 1e-6, br = gr < edge.gap - 1e-6;
    const need = bl && br ? edge.both : bl || br ? edge.one : 0;
    if (!need || w >= need - 0.01) { out.push(sp); continue; }
    // Seite, an der ein Raum (nicht Wand/Kern/Rampe) die Begrenzung ist: dort darf der Platz über den Spalt hinaus wachsen
    const [hl, hr] = spotSideGaps(sp, P, hard);
    const softL = bl && hl > gl + 1e-6, softR = br && hr > gr + 1e-6;
    let dl = bl ? gl : 0, dr = br ? gr : 0;
    let miss = need - w - dl - dr;
    if (miss > 0.01 && softL) { dl += miss; miss = 0; }
    if (miss > 0.01 && softR) { dr += miss; miss = 0; }
    if (miss > 0.01) continue;
    const fh = { x: f.x / fl, y: f.y / fl };
    const ml = { x: (-fh.x * dl) / sinA, y: (-fh.y * dl) / sinA }, mr = { x: (fh.x * dr) / sinA, y: (fh.y * dr) / sinA };
    const q = [{ x: sp[0]!.x + ml.x, y: sp[0]!.y + ml.y }, { x: sp[1]!.x + mr.x, y: sp[1]!.y + mr.y }, { x: sp[2]!.x + mr.x, y: sp[2]!.y + mr.y }, { x: sp[3]!.x + ml.x, y: sp[3]!.y + ml.y }];
    // nicht in Nachbarplätze, Kerne, Rampe oder über die Außenwand
    if (!polygonInside(q, P, 0.02) || hard.some((h) => h.length >= 3 && convexOverlap(q, h, 0.02)) || [...out, ...spots.slice(k + 1)].some((o) => o.length >= 3 && convexOverlap(q, o, 0.02))) continue;
    // Räume geben den Streifen ab
    const R4 = (x: number) => Math.round(x * 1000) / 1000;
    // … samt der Gasse vor dem Platz (die halbe Gassenbreite reicht nicht: der Raum darf nicht in die Zufahrt ragen)
    const n = aisleDir(q);
    const qf = [q[0]!, q[1]!, { x: q[1]!.x + n.x * aisle, y: q[1]!.y + n.y * aisle }, { x: q[0]!.x + n.x * aisle, y: q[0]!.y + n.y * aisle }];
    const qm = polygonClipping.union([[closeRing(ccw(q.map((v) => [R4(v.x), R4(v.y)] as P)))]] as MultiPolygon, [[closeRing(ccw(qf.map((v) => [R4(v.x), R4(v.y)] as P)))]] as MultiPolygon);
    for (const r of rooms) {
      const rq = r.ring.map(toV);
      if (!convexOverlap(q, rq, 0.005) && !convexOverlap(qf, rq, 0.005) && !rq.some((v) => pointInPolygon(v, q))) continue;
      try {
        const d = polygonClipping.difference([[closeRing(ccw(r.ring.map((p) => [R4(p[0]), R4(p[1])] as P)))]] as MultiPolygon, qm);
        const best = d.map((pg) => openRing(pg[0]! as [number, number][])).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
        if (best && best.length >= 3) { r.ring = best; r.area = Math.abs(ringArea(best)); }
      } catch {
        /* Raum bleibt */
      }
    }
    out.push(q);
  }
  return out;
}

/** tiefere UG (Nutzer 03.12.2026): Plätze bis an die Außenwand gezeichnet wie im 1. UG – Anzahl und Lage bleiben */
function restToWalls(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, rest: GarageLayout): GarageLayout {
  if (!rest.spots.length || outline.length < 3) return rest;
  const rz = ramp && ramp.length === 4 ? [ramp, rampZones(ramp, Math.max(props.aisleWidth ?? 6.5, 5.5)).occupied] : [];
  const ext = spotsToWalls(rest.spots, ccwV(outline), [...cores, ...(rest.drives ?? []), ...(rest.columns ?? []), ...rz], props.edgeWidths?.one ?? 0);
  const drives = rest.drives ? drivesToWalls(rest.drives, ccwV(outline), [...cores, ...(ramp ? [ramp] : []), ...ext]) : undefined;
  return ext.every((s0, i) => s0 === rest.spots[i]) && (!drives || (drives.length === rest.drives!.length && drives.every((d, i) => d.every((p, k) => p === rest.drives![i]![k])))) ? rest : { ...rest, spots: ext, ...(drives ? { drives } : {}) };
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
  const bendObs = bendObstacles({ ramp, rampBend: pr.garage.rampBend ? pr.garage.rampBend.map(tw) : null });
  const props = garagePropsOf(pr);
  const levels = Math.max(1, Math.round(Number(pr.numberOfStoreys ?? 1)));
  const gr = isUndergroundGarage(p) ? garageRooms(p, objects, meshesOf) : null;
  const rest = gr ? gr.rest : restToWalls(outline, cores, ramp, props, garageLayout(outline, cores, ramp, props, bendObs));
  const first = gr ? gr.first : rest;
  const obstacles: V[][] = gr ? gr.obstacles : [];
  const res = { first, rest, levels, spots: first.spots.length + rest.spots.length * (levels - 1), displaced: rest.spots.length - first.spots.length, obstacles };
  if (gr && pendingRooms.has(gr)) pendingRooms.add(res);
  return res;
}
