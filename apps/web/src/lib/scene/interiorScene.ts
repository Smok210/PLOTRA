/**
 * Innenansicht (Dok. 115 Stufe D, §6.2): ein Raum des Grundrisses als three.js-Szene in Weltkoordinaten – Wände mit Fenster-,
 * Tür- und Wandöffnungen, Boden und Decke je Raum, Möbel als einfache Körper aus dem Bauteilmodell. Die Kamera steht im Raum
 * (Augenhöhe, waagerecht, Zweipunktperspektive); der Blick nach draußen kommt aus der echten Szene (SceneView), mit derselben
 * Kamera aufgenommen und als Hintergrund hinter die Fenster gelegt.
 *
 * Kette: Modellpunkt (m, Planrahmen) → gebäudelokal (fpModelToBuilding) → Szenario (Drehung + Lage des Gebäudes) → Welt (toV3).
 */
import * as THREE from 'three';
import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type FpModelWall } from '../workspace/floorPlanDto';
import { faceAt, graphAndFaces } from '../planGraph/faces';
import { exactColour } from './renderPartsGl';

export interface InteriorTarget {
  buildingId: string;
  /** Anzeige: „Wohnen · 24 m² · Haus A, 2. OG“ */
  title: string;
  roomType: string;
  roomLabel: string;
  areaM2: number;
  part: FpModel;
  roomId: string;
  /** Höhe Fertigfußboden über Null (Welt-y) und Geschosshöhe (Rohbau zu Rohbau) */
  floorY: number;
  storeyH: number;
  floorIndex: number;
  transformation: { position: { x: number; y: number }; rotation: number };
  /** Abschnitt im Grundriss-Editor (Dok. 117: Möbel aus dem Bild zurück in den Plan) */
  blockIndex?: number;
}

/** Bauteile im Raum, für Material und Karte */
export type InteriorPart = 'floor' | 'walls' | 'ceiling' | 'window' | 'frame' | 'door' | 'furniture' | 'kitchen' | 'bath';

/** verschiebbares Möbel im Bild (gleiches Format wie die Bäume der Stufe C) */
export interface InteriorObject {
  key: number;
  id: string;
  kind: 'furniture';
  type: string;
  foot: { x: number; y: number };
  top: { x: number; y: number };
  world: { x: number; y: number; z: number };
  height: number;
}

export interface InteriorView {
  /** Standpunkt und Blickziel im Planrahmen */
  at: FpModelPt;
  look: FpModelPt;
  score: number;
  /** Standpunkt in der Tür (kleine Räume) */
  door?: boolean;
}

const EYE = 1.5;
const SLAB = 0.25;
const FRAME = 0.06;
const H_FOV = 80;

const rotRad = (deg: number) => (deg * Math.PI) / 180;

/** Modellpunkt → Welt (three: x, Höhe, −y) */
export function modelToWorld(t: InteriorTarget, p: FpModelPt, z: number): THREE.Vector3 {
  const b = fpModelToBuilding(t.part.frame, p);
  const r = rotRad(t.transformation.rotation);
  const x = t.transformation.position.x + b.x * Math.cos(r) - b.y * Math.sin(r);
  const y = t.transformation.position.y + b.x * Math.sin(r) + b.y * Math.cos(r);
  return new THREE.Vector3(x, z, -y);
}

/** Weltpunkt (x, z) → Modellpunkt des Planrahmens (Umkehrung von modelToWorld, ohne Höhe); Dok. 117: Möbel aus dem Bild in den Plan */
export function worldToModel(t: Pick<InteriorTarget, 'part' | 'transformation'>, w: { x: number; z: number }): FpModelPt {
  const r = rotRad(t.transformation.rotation);
  const px = w.x - t.transformation.position.x;
  const py = -w.z - t.transformation.position.y;
  const bx = px * Math.cos(r) + py * Math.sin(r);
  const by = -px * Math.sin(r) + py * Math.cos(r);
  const f = t.part.frame;
  const s = 1 / 100;
  const ux = (f.ox.x - f.o.x) * s, uy = (f.ox.y - f.o.y) * s;
  const vx = (f.oy.x - f.o.x) * s, vy = (f.oy.y - f.o.y) * s;
  const det = ux * vy - vx * uy || 1;
  const dx = bx - f.o.x, dy = by - f.o.y;
  return [(dx * vy - vx * dy) / det, (ux * dy - dx * uy) / det];
}

export const clearHeight = (storeyH: number) => Math.max(2.4, storeyH - SLAB);

/** Körper über einem Viereck des Planrahmens (Ecken gegen oder mit dem Uhrzeigersinn), von z0 bis z1 über Fußboden */
function prism(t: InteriorTarget, quad: FpModelPt[], z0: number, z1: number): THREE.BufferGeometry {
  const lo = quad.map((p) => modelToWorld(t, p, t.floorY + z0));
  const hi = quad.map((p) => modelToWorld(t, p, t.floorY + z1));
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  // Flächen beidseitig gezeichnet (DoubleSide): der Umlaufsinn ist gleich
  const q = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => (tri(a, b, c), tri(a, c, d));
  q(hi[0]!, hi[1]!, hi[2]!, hi[3]!);
  q(lo[0]!, lo[3]!, lo[2]!, lo[1]!);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    q(lo[i]!, lo[j]!, hi[j]!, hi[i]!);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Rechteck längs einer Wand: Strecke s0…s1 ab a, quer ±half (links positiv) */
function wallQuad(w: Pick<FpModelWall, 'a' | 'b'>, s0: number, s1: number, o0: number, o1: number): FpModelPt[] {
  return [fpWallPoint(w, s0, o0), fpWallPoint(w, s1, o0), fpWallPoint(w, s1, o1), fpWallPoint(w, s0, o1)];
}

/** Rechteck im Möbelrahmen: u längs der Drehrichtung (Mitte 0), v in den Raum (Rückseite 0) */
function furnQuad(back: FpModelPt, rotation: number, u0: number, u1: number, v0: number, v1: number): FpModelPt[] {
  const r = rotRad(rotation);
  const lx = Math.cos(r);
  const ly = Math.sin(r);
  const at = (u: number, v: number): FpModelPt => [back[0] + lx * u - ly * v, back[1] + ly * u + lx * v];
  return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
}

/** Körper eines Möbels: [u0, u1, v0, v1, z0, z1] relativ zu Breite w und Tiefe d */
type Box = [number, number, number, number, number, number];
const FURN_PART: Record<string, InteriorPart> = { kuechenzeile: 'kitchen', kochinsel: 'kitchen', wc: 'bath', waschtisch: 'bath', handwaschbecken: 'bath', dusche: 'bath', badewanne: 'bath' };
export function furnitureBoxes(type: string, w: number, d: number, H: number): Box[] {
  const hw = w / 2;
  const all = (z0: number, z1: number, inset = 0): Box => [-hw + inset, hw - inset, inset, d - inset, z0, z1];
  const legs = (z1: number, v0 = 0, v1 = d, s = 0.04): Box[] => [
    [-hw + 0.03, -hw + 0.03 + s, v0 + 0.03, v0 + 0.03 + s, 0, z1],
    [hw - 0.03 - s, hw - 0.03, v0 + 0.03, v0 + 0.03 + s, 0, z1],
    [-hw + 0.03, -hw + 0.03 + s, v1 - 0.03 - s, v1 - 0.03, 0, z1],
    [hw - 0.03 - s, hw - 0.03, v1 - 0.03 - s, v1 - 0.03, 0, z1],
  ];
  switch (type) {
    case 'bett-einzel':
    case 'bett-doppel':
      return [all(0.08, 0.3), all(0.3, 0.5, 0.03), [-hw, hw, 0, 0.06, 0, 0.95], [-hw + 0.08, -0.04, 0.1, 0.45, 0.5, 0.6], [0.04, hw - 0.08, 0.1, 0.45, 0.5, 0.6]];
    case 'kleiderschrank':
      return [all(0, Math.min(2.2, H - 0.05))];
    case 'einbauschrank':
      return [all(0, H)];
    case 'schreibtisch':
      return [all(0.71, 0.74), [-hw, -hw + 0.03, 0, d, 0, 0.71], [hw - 0.03, hw, 0, d, 0, 0.71]];
    case 'esstisch': {
      const v0 = Math.max(0, (d - 0.8) / 2);
      const v1 = Math.min(d, v0 + 0.8);
      return [[-hw, hw, v0, v1, 0.72, 0.75], ...legs(0.72, v0, v1, 0.05)];
    }
    case 'stuhl':
      return [all(0.43, 0.47), [-hw, hw, 0, 0.05, 0.47, 0.85], ...legs(0.43)];
    case 'sofa': {
      // Sitzkissen je Platz (Teilung wie im Plan, planFurniture.ts seatCount)
      const x0 = -hw + 0.14, x1 = hw - 0.14, n = Math.max(1, Math.round((x1 - x0) / 0.6)), g = 0.01;
      const cushions: Box[] = Array.from({ length: n }, (_, k) => [x0 + ((x1 - x0) * k) / n + g, x0 + ((x1 - x0) * (k + 1)) / n - g, 0.22, d, 0.42, 0.5]);
      return [all(0.1, 0.42), [-hw, hw, 0, 0.22, 0.42, 0.78], [-hw, -hw + 0.14, 0.22, d, 0.42, 0.6], [hw - 0.14, hw, 0.22, d, 0.42, 0.6], ...cushions, ...legs(0.1, 0, d, 0.04)];
    }
    case 'sessel':
      return [all(0.1, 0.42), [-hw, hw, 0, 0.22, 0.42, 0.78], [-hw, -hw + 0.14, 0.22, d, 0.42, 0.6], [hw - 0.14, hw, 0.22, d, 0.42, 0.6], ...legs(0.1, 0, d, 0.04)];
    case 'couchtisch':
      return [all(0.36, 0.4), all(0.06, 0.36, 0.06)];
    case 'ecksofa': {
      // L-Form: Bank an der Rückseite (0,90 m), Récamiere am Ende (+x)
      const b = Math.min(0.9, d), c = Math.min(0.9, hw);
      return [[-hw, hw, 0, b, 0.1, 0.42], [hw - c, hw, b, d, 0.1, 0.42], [-hw, hw, 0, 0.22, 0.42, 0.78], [hw - 0.22, hw, 0.22, d, 0.42, 0.78], [-hw, -hw + 0.14, 0.22, b, 0.42, 0.6]];
    }
    case 'sitzgruppe': {
      const sd = 0.85, ty0 = sd + 0.35, ty1 = ty0 + 0.55, cw = 0.75, tw = Math.min(1.2, w - 0.6), cx = Math.min(0.55, hw - cw / 2);
      const chair = (x: number): Box[] => [[x - cw / 2, x + cw / 2, d - cw, d, 0.1, 0.42], [x - cw / 2, x + cw / 2, d - 0.2, d, 0.42, 0.78]];
      return [[-hw, hw, 0, sd, 0.1, 0.42], [-hw, hw, 0, 0.22, 0.42, 0.78], [-tw / 2, tw / 2, ty0, ty1, 0.36, 0.4], [-tw / 2 + 0.06, tw / 2 - 0.06, ty0 + 0.06, ty1 - 0.06, 0.06, 0.36], ...chair(-cx), ...chair(cx)];
    }
    case 'bartresen': {
      const top = Math.min(0.6, d), n = Math.max(1, Math.floor(w / 0.6));
      const stools: Box[] = Array.from({ length: n }, (_, k) => { const x = -hw + (w * (k + 0.5)) / n, y = Math.min(d - 0.18, top + 0.3); return [x - 0.16, x + 0.16, y - 0.16, y + 0.16, 0.6, 0.75] as Box; });
      return [[-hw, hw, 0, top, 0.1, 1.05], [-hw, hw, 0, top + 0.05, 1.05, 1.1], ...stools, ...stools.map((b): Box => [b[0] + 0.13, b[1] - 0.13, b[2] + 0.13, b[3] - 0.13, 0, 0.6])];
    }
    case 'sideboard':
      return [all(0.15, 0.8), ...legs(0.15)];
    case 'kommode':
      return [all(0.1, 0.9), ...legs(0.1)];
    case 'regal':
      return [all(0, Math.min(2, H - 0.1))];
    case 'nachttisch':
      return [all(0.1, 0.5), ...legs(0.1)];
    case 'kuechenzeile':
      return H > 2.3 ? [all(0.1, 0.87), all(0.87, 0.91), [-hw, hw, 0, 0.35, 1.45, Math.min(2.2, H - 0.05)]] : [all(0.1, 0.87), all(0.87, 0.91)];
    case 'kochinsel':
      return [all(0.1, 0.87), all(0.87, 0.91)];
    case 'wc':
      return [[-hw + 0.02, hw - 0.02, 0, Math.min(d, 0.55), 0.22, 0.42], [-hw, hw, 0, 0.12, 0, 1.1]];
    case 'waschtisch':
    case 'handwaschbecken':
      return [[-hw, hw, 0, d, 0.62, 0.85], [-hw * 0.8, hw * 0.8, 0, 0.02, 1.1, 1.8]];
    case 'dusche':
      return [all(0, 0.04)];
    case 'badewanne':
      return [all(0, 0.58)];
    case 'waschmaschine':
      return [all(0, 0.85)];
    default:
      return [all(0, 0.75)];
  }
}

/** Raum (lichte Fläche) des Modellraums */
export function roomFace(part: FpModel, roomId: string) {
  const room = part.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  return faceAt(graphAndFaces(part.walls).faces, room.at);
}

const centroid = (ring: FpModelPt[]): FpModelPt => {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i]!;
    const [x1, y1] = ring[(i + 1) % ring.length]!;
    const k = x0 * y1 - x1 * y0;
    a += k;
    cx += (x0 + x1) * k;
    cy += (y0 + y1) * k;
  }
  if (Math.abs(a) < 1e-9) return ring[0]!;
  return [cx / (3 * a), cy / (3 * a)];
};

const inRing = (p: FpModelPt, ring: FpModelPt[]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/** Fenster des Raums mit Mitte im Planrahmen */
function roomWindows(part: FpModel, roomId: string, face: { wallIds: string[] } | null) {
  const walls = new Map(part.walls.map((w) => [w.id, w]));
  return part.windows
    .filter((w) => w.roomId === roomId || (!w.roomId && face?.wallIds.includes(w.wallId)))
    .map((w) => ({ w, at: fpWallPoint(walls.get(w.wallId)!, w.t) }))
    .filter((x) => !!walls.get(x.w.wallId));
}

/**
 * Standpunkte im Raum, beste zuerst: Ecken und Wandmitten, 0,5 m eingerückt, Blick zur gegenüberliegenden Seite. Bewertet werden
 * Fenster im Bildwinkel (Licht und Aussicht, nach Breite), Raumtiefe und freie Stellen (nicht in einem Möbel).
 */
export function interiorViews(part: FpModel, roomId: string): InteriorView[] {
  const face = roomFace(part, roomId);
  const ring = (face?.clear.length ? face.clear : face?.axis ?? []) as FpModelPt[];
  if (ring.length < 3) return [];
  const c = centroid(ring);
  const furn = part.furniture.filter((f) => f.roomId === roomId).map((f) => furnRect(part, f)).filter((r): r is FpModelPt[] => !!r);
  const wins = roomWindows(part, roomId, face);
  const cands: FpModelPt[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    cands.push(p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
  }
  const half = rotRad(H_FOV / 2);
  const out: InteriorView[] = [];
  // kleine Räume (Bad, WC, Abstell): Standpunkt in der Tür, 0,35 m vor der Wand, Blick in den Raum
  const small = (face?.area ?? 99) < 9;
  const walls = new Map(part.walls.map((w) => [w.id, w]));
  for (const d of part.doors) {
    if (!d.rooms.includes(roomId)) continue;
    const w = walls.get(d.wallId);
    if (!w) continue;
    const p = fpWallPoint(w, d.t);
    const away = [p[0] - c[0], p[1] - c[1]];
    const l = Math.hypot(away[0]!, away[1]!) || 1;
    const at: FpModelPt = [p[0] + (away[0]! / l) * 0.35, p[1] + (away[1]! / l) * 0.35];
    const look: FpModelPt = [c[0] - away[0]! / l, c[1] - away[1]! / l];
    out.push({ at, look, score: (small ? 10 : 0.5) + l, door: true });
  }
  for (const p0 of cands) {
    const dx = c[0] - p0[0];
    const dy = c[1] - p0[1];
    const l = Math.hypot(dx, dy);
    if (l < 0.8) continue;
    const at: FpModelPt = [p0[0] + (dx / l) * 0.5, p0[1] + (dy / l) * 0.5];
    if (!inRing(at, ring) || furn.some((r) => inRing(at, r))) continue;
    // Blick: über die Mitte hinaus auf die gegenüberliegende Seite
    const look: FpModelPt = [c[0] + dx / l, c[1] + dy / l];
    const dir = Math.atan2(look[1] - at[1], look[0] - at[0]);
    let score = l;
    for (const { w, at: wp } of wins) {
      const a = Math.atan2(wp[1] - at[1], wp[0] - at[0]);
      let da = Math.abs(a - dir);
      if (da > Math.PI) da = 2 * Math.PI - da;
      if (da < half * 0.9) score += 2 * w.width * (w.frenchDoor ? 1.3 : 1);
    }
    out.push({ at, look, score });
  }
  if (small) for (const v of out) if (!v.door) v.score *= 0.5;
  out.sort((a, b) => b.score - a.score);
  // nah beieinander liegende Standpunkte zusammenfassen
  const kept: InteriorView[] = [];
  for (const v of out) if (!kept.some((k) => Math.hypot(k.at[0] - v.at[0], k.at[1] - v.at[1]) < 0.9)) kept.push(v);
  return kept;
}

function furnRect(part: FpModel, f: FpModelFurniture): FpModelPt[] | null {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  if (!w) return null;
  return furnQuad(fpWallPoint(w, f.t, f.offset), f.rotation, -f.w / 2, f.w / 2, 0, f.d);
}

export interface InteriorBuild {
  scene: THREE.Scene;
  /** Gruppe je Möbel (userData.furnitureId, type) */
  furniture: THREE.Group[];
  glass: THREE.Mesh[];
  /** Bauteil je Mesh in userData.part */
  H: number;
}

const CLAY: Record<InteriorPart, string> = {
  floor: '#cbc4b8',
  walls: '#ecebe7',
  ceiling: '#f5f5f3',
  window: '#bcd3e0',
  frame: '#b9b9b6',
  door: '#d9d6cf',
  furniture: '#d6d1c8',
  kitchen: '#dcd8d0',
  bath: '#f0f0ee',
};

/** Szene des Geschosses (alle Wände und Räume des Teilstücks), Raum `roomId` im Blick */
export function buildInterior(t: InteriorTarget): InteriorBuild {
  const scene = new THREE.Scene();
  const H = clearHeight(t.storeyH);
  const part = t.part;
  const mats = new Map<InteriorPart, THREE.MeshStandardMaterial>();
  const mat = (p: InteriorPart) => {
    let m = mats.get(p);
    if (!m) mats.set(p, (m = new THREE.MeshStandardMaterial({ color: CLAY[p], roughness: 0.92, metalness: 0, side: THREE.DoubleSide })));
    return m;
  };
  const add = (g: THREE.BufferGeometry, p: InteriorPart, parent: THREE.Object3D = scene) => {
    const m = new THREE.Mesh(g, mat(p));
    m.userData.part = p;
    parent.add(m);
    return m;
  };
  const glass: THREE.Mesh[] = [];

  // Wände mit Öffnungen
  for (const w of part.walls) {
    if (w.kind === 'virtuell') continue;
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (L < 0.01) continue;
    const top = w.kind === 'bruestung' ? 1.0 : H;
    const half = w.thickness / 2;
    type Gap = { s0: number; s1: number; sill: number; head: number; win?: (typeof part.windows)[number]; door?: (typeof part.doors)[number] };
    const gaps: Gap[] = [];
    for (const d of part.doors) if (d.wallId === w.id) gaps.push({ s0: d.t - d.width / 2, s1: d.t + d.width / 2, sill: 0, head: Math.min(top, d.height), door: d });
    for (const o of part.openings ?? []) if (o.wallId === w.id) gaps.push({ s0: o.t - o.width / 2, s1: o.t + o.width / 2, sill: 0, head: top });
    for (const x of part.windows)
      if (x.wallId === w.id) {
        const sill = x.frenchDoor ? 0 : Math.max(0, x.sill);
        gaps.push({ s0: x.t - x.width / 2, s1: x.t + x.width / 2, sill, head: Math.min(top - 0.05, sill + x.height), win: x });
      }
    gaps.sort((a, b) => a.s0 - b.s0);
    let cur = 0;
    const solid = (s0: number, s1: number, z0: number, z1: number) => {
      if (s1 - s0 > 0.005 && z1 - z0 > 0.005) add(prism(t, wallQuad(w, Math.max(0, s0), Math.min(L, s1), -half, half), z0, z1), 'walls');
    };
    for (const g of gaps) {
      const s0 = Math.max(cur, g.s0);
      solid(cur, s0, 0, top);
      solid(s0, g.s1, 0, g.sill);
      solid(s0, g.s1, g.head, top);
      if (g.win) {
        // Rahmen innen bündig, Glas in Wandmitte, Pfosten ab 1,30 m Breite
        const f0 = -half * 0.2;
        const f1 = half * 0.2;
        add(prism(t, wallQuad(w, s0, s0 + FRAME, f0, f1), g.sill, g.head), 'frame');
        add(prism(t, wallQuad(w, g.s1 - FRAME, g.s1, f0, f1), g.sill, g.head), 'frame');
        add(prism(t, wallQuad(w, s0, g.s1, f0, f1), g.head - FRAME, g.head), 'frame');
        add(prism(t, wallQuad(w, s0, g.s1, f0, f1), g.sill, g.sill + FRAME), 'frame');
        if (g.s1 - s0 > 1.3) {
          const m = (s0 + g.s1) / 2;
          add(prism(t, wallQuad(w, m - FRAME / 2, m + FRAME / 2, f0, f1), g.sill, g.head), 'frame');
        }
        const gl = add(prism(t, wallQuad(w, s0 + FRAME, g.s1 - FRAME, -0.005, 0.005), g.sill + FRAME, g.head - FRAME), 'window');
        gl.userData.glass = true;
        glass.push(gl);
      } else if (g.door && (g.door.kind === 'wohnungseingang' || g.door.kind === 'treppenhaus')) {
        add(prism(t, wallQuad(w, s0 + 0.02, g.s1 - 0.02, -0.02, 0.02), 0, g.head - 0.02), 'door');
      }
      cur = Math.max(cur, g.s1);
    }
    solid(cur, L, 0, top);
  }

  // Boden und Decke je Raum (lichte Fläche)
  for (const f of graphAndFaces(part.walls).faces) {
    const ring = (f.clear.length ? f.clear : f.axis) as FpModelPt[];
    if (ring.length < 3) continue;
    const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
    const holes = (f.clear.length ? f.clearHoles : f.holeAxes).map((h) => (h as FpModelPt[]).map((p) => new THREE.Vector2(p[0], p[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const pts = [...contour, ...holes.flat()];
    for (const [z, part0] of [[0, 'floor'], [H, 'ceiling']] as const) {
      const pos: number[] = [];
      for (const tri of tris)
        for (const i of tri) {
          const v = modelToWorld(t, [pts[i]!.x, pts[i]!.y], t.floorY + z);
          pos.push(v.x, v.y, v.z);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      add(g, part0);
    }
  }

  // Möbel
  const furniture: THREE.Group[] = [];
  for (const f of part.furniture) {
    const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
    if (!w) continue;
    const back = fpWallPoint(w, f.t, f.offset);
    const grp = new THREE.Group();
    grp.userData.furnitureId = f.id;
    grp.userData.type = f.type;
    grp.userData.roomId = f.roomId;
    let zTop = 0;
    for (const [u0, u1, v0, v1, z0, z1] of furnitureBoxes(f.type, f.w, f.d, H)) {
      add(prism(t, furnQuad(back, f.rotation, u0, u1, v0, v1), z0, z1), FURN_PART[f.type] ?? 'furniture', grp);
      zTop = Math.max(zTop, z1);
    }
    grp.userData.height = Math.min(zTop, 1.2);
    grp.userData.center = furnQuad(back, f.rotation, 0, 0, f.d / 2, f.d / 2)[0];
    scene.add(grp);
    furniture.push(grp);
  }

  // Kanten zeichnen die Körper nach (hilft dem Modell bei der Geometrie)
  const edges: THREE.LineSegments[] = [];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.glass) return;
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 25), new THREE.LineBasicMaterial({ color: 0x8a8782 }));
    e.userData.edge = true;
    edges.push(e);
  });
  for (const e of edges) scene.add(e);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xe6e0d6, 2.4));
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.4, 1, 0.3).multiplyScalar(100);
  scene.add(sun);
  return { scene, furniture, glass, H };
}

/** Kamera an einem Standpunkt: Augenhöhe, waagerecht (senkrechte Kanten bleiben senkrecht) */
export function interiorCamera(t: InteriorTarget, v: InteriorView, aspect: number): THREE.PerspectiveCamera {
  const vFov = (2 * Math.atan(Math.tan(rotRad(H_FOV / 2)) / aspect) * 180) / Math.PI;
  const cam = new THREE.PerspectiveCamera(vFov, aspect, 0.05, 3000);
  cam.position.copy(modelToWorld(t, v.at, t.floorY + EYE));
  cam.lookAt(modelToWorld(t, v.look, t.floorY + EYE));
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  // Shift-Objektiv: Horizont bei 42 % von oben – mehr Boden und Möbel, weniger Decke, Senkrechte bleiben senkrecht
  cam.projectionMatrix.elements[9] = -0.16;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return cam;
}

/** Himmelsrichtung (0 = Nord, im Uhrzeigersinn) einer Blickrichtung in der Welt (Szenario: y = Nord) */
export function compassOf(dir: THREE.Vector3): number {
  // Welt (x, −y): Nord = −z
  const deg = (Math.atan2(dir.x, -dir.z) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
export const compassWord = (deg: number) => COMPASS[Math.round(deg / 45) % 8]!;

/** Kennfarbe eines Möbels in der Möbelkarte (wie die Baumkarte der Stufe C) */
export const objectColour = (k: number) => exactColour(`#${((((k >> 8) & 255) << 16) | ((k & 255) << 8) | 200).toString(16).padStart(6, '0')}`);
