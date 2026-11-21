// Fassade aus dem Grundriss (3D, Darstellungsoption „Fassade“): Fenster, Fenstertüren, Wohnungs- und Hauseingänge, Balkone, Loggien
// und Laubengänge des wirksamen Grundrisses je Hausabschnitt (effectivePlans: berechnet oder bearbeitet) als Bauteile an den
// Baukörper, Geschoss für Geschoss.
//
// Ansatz (LOD 300 light): der Baukörper bleibt das geschlossene Volumen der Engine; die Bauteile sitzen außen an der Wandfläche
// (Glas wenige Millimeter davor, Rahmen und Fensterbank stehen vor). Das braucht keine Booleschen Operationen und bleibt auch bei
// schiefen Ecken und Wandartefakten stabil. Loggien zeigen eine dunkle Rückfläche in der Fassadenebene.
//
// Quelle je Abschnitt:
//  - Bauteilmodell (`variant.model`, Dok. 53), wenn lesbar und nicht im rechtwinkligen Rahmen einer schiefen Ecke – enthält auch
//    die Bearbeitungen des Grundriss-Editors;
//  - sonst die Listen der Variante (`windows`, `doors`, `units[].freisitze`), die der Server schon gebäudelokal liefert.
// Kerne (Hauseingang, Treppenhausfenster), Laubengänge und Umriss kommen immer aus der Variante.
//
// Geschosse wie die Engine (floorplan.ts): Geschoss f beginnt bei zOffset + (f = 0 ? 0 : EG-Höhe + (f − 1) · Regelhöhe); Geschosse
// mit Funktion „commercial“ (fehlt die Angabe: das EG) bekommen statt des Wohngrundrisses eine Schaufensterzone.
//
// Ausgabe: Dreiecke je Material in den lokalen Three-Koordinaten der Gebäudegruppe (x, z, −y) – SceneView baut daraus die Meshes.

import type { Block, MeshData } from '../types';
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModelWall, type FpVariant, type PtM } from '../workspace/floorPlanDto';

export type FacadeMaterial = 'glass' | 'frame' | 'sill' | 'slab' | 'railGlass' | 'rail' | 'door' | 'recess';
export const FACADE_MATERIALS: readonly FacadeMaterial[] = ['glass', 'frame', 'sill', 'slab', 'railGlass', 'rail', 'door', 'recess'];

/** Öffnung in der Außenwandfläche: a–b auf der Außenkante, n = Normale nach außen (gebäudelokal) */
export interface FacadeOpening {
  kind: 'window' | 'french' | 'glassDoor' | 'door';
  a: PtM;
  b: PtM;
  n: PtM;
  sill: number;
  height: number;
}
/** Balkon (kragt aus) bzw. Loggia (in den Baukörper eingeschnitten): Kante an der Fassade a–b, Tiefe nach außen bzw. innen */
export interface FacadeFreisitz {
  kind: 'balcony' | 'loggia';
  /** Balkon: Rückkante an der Wand; Loggia: offene Vorderkante in der Fassadenebene */
  a: PtM;
  b: PtM;
  n: PtM;
  depth: number;
}
/** Hauseingang am Treppenhaus (EG) und Treppenhausfenster darüber */
export interface FacadeCoreFace { a: PtM; b: PtM; n: PtM }
export interface FacadeLayout {
  outline: PtM[];
  openings: FacadeOpening[];
  freisitze: FacadeFreisitz[];
  cores: FacadeCoreFace[];
  /**
   * Laubengänge: `inside` = der Gang liegt im Volumen des Baukörpers (Engine: Galerie im Streifen) – dann wird er wie eine lange
   * Loggia gezeigt (dunkle Rückfläche, Deckenstirn, Geländer in der Fassadenebene); sonst als auskragende Platte mit Geländer
   */
  galleries: { ring: PtM[]; rails: [PtM, PtM][]; inside: boolean }[];
  /** Fassadenkanten des Umrisses mit Öffnungen (für die Schaufensterzone eines gewerblichen EG) */
  facadeEdges: { a: PtM; b: PtM; n: PtM }[];
  source: 'model' | 'variant';
}

const sub = (p: PtM, q: PtM): PtM => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p: PtM, q: PtM, s = 1): PtM => ({ x: p.x + q.x * s, y: p.y + q.y * s });
const len = (p: PtM): number => Math.hypot(p.x, p.y);
const unit = (p: PtM): PtM => {
  const l = len(p) || 1;
  return { x: p.x / l, y: p.y / l };
};
const dot = (p: PtM, q: PtM): number => p.x * q.x + p.y * q.y;
const mid = (p: PtM, q: PtM): PtM => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

/** Einheitsnormale der Strecke a–b, zur Seite von `dir` gewendet */
function perpTowards(a: PtM, b: PtM, dir: PtM): PtM {
  const u = unit(sub(b, a));
  const n = { x: -u.y, y: u.x };
  return dot(n, dir) >= 0 ? n : { x: -n.x, y: -n.y };
}

function inRing(q: PtM, r: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, c = r[j]!;
    if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function segDist(p: PtM, a: PtM, b: PtM): number {
  const d = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
  return len(sub(p, add(a, d, t)));
}
const ringDist = (p: PtM, r: readonly PtM[]): number => r.reduce((m, a, i) => Math.min(m, segDist(p, a, r[(i + 1) % r.length]!)), Infinity);

/** Normale der Strecke a–b nach außen (Probe gegen den Umriss); null, wenn beide Seiten gleich liegen */
function outwardNormal(a: PtM, b: PtM, outline: readonly PtM[], probe = 0.35): PtM | null {
  const u = unit(sub(b, a));
  const nl = { x: -u.y, y: u.x };
  const m = mid(a, b);
  const l = inRing(add(m, nl, probe), outline), r = inRing(add(m, nl, -probe), outline);
  if (l === r) return null;
  return l ? { x: -nl.x, y: -nl.y } : nl;
}

const FACADE_WALL_DTO: ReadonlySet<string> = new Set(['outer', 'gallery']);

/** Öffnungen, Freisitze, Kerne und Laubengänge einer Variante gebäudelokal */
export function facadeLayout(v: FpVariant): FacadeLayout {
  const outline = v.outline ?? [];
  const parts = parseFpModel(v);
  const useModel = !!parts && !parts.some((p) => p.skew?.rectified);
  const openings: FacadeOpening[] = [];
  const freisitze: FacadeFreisitz[] = [];
  /** Wände zwischen Wohnung und Laubengang (Außenkante) */
  const galleryWalls: [PtM, PtM][] = [];

  if (useModel) {
    for (const md of parts!) {
      const B = (p: [number, number]): PtM => fpModelToBuilding(md.frame, p);
      const walls = new Map(md.walls.map((w) => [w.id, w]));
      const isFacade = (w: FpModelWall | undefined): w is FpModelWall => !!w && w.thickness > 0 && (w.kind === 'aussen' || w.facade === 'galerie');
      const roomType = new Map(md.rooms.map((r) => [r.id, r.type]));
      /** Seite der Wand nach außen (+1 = links der Achse a→b): zum Laubengang, sonst die Seite ohne Raum, sonst Probe am Umriss */
      const sideOf = (w: FpModelWall, t: number): 1 | -1 | 0 => {
        const gl = roomType.get(w.roomLeft ?? '') === 'GALLERY', gr = roomType.get(w.roomRight ?? '') === 'GALLERY';
        if (gl !== gr) return gl ? 1 : -1;
        if (w.roomLeft === undefined && w.roomRight !== undefined) return 1;
        if (w.roomRight === undefined && w.roomLeft !== undefined) return -1;
        const pl = B(fpWallPoint(w, t, w.thickness / 2 + 0.35)), pr = B(fpWallPoint(w, t, -w.thickness / 2 - 0.35));
        const l = inRing(pl, outline), r = inRing(pr, outline);
        return l === r ? 0 : l ? -1 : 1;
      };
      const face = (w: FpModelWall, t: number, width: number): { a: PtM; b: PtM; n: PtM } | null => {
        const s = sideOf(w, t);
        if (!s) return null;
        const off = (s * w.thickness) / 2;
        const a = B(fpWallPoint(w, t - width / 2, off)), b = B(fpWallPoint(w, t + width / 2, off));
        // senkrecht zur Wand im Gebäude: bei schiefwinkligem Rahmen (schiefe Ecken) ist die umgerechnete Querrichtung nicht senkrecht
        // – die Bauteile würden sonst als Parallelogramme verdreht auf der Wand stehen
        const n = perpTowards(a, b, sub(B(fpWallPoint(w, t, off + s)), B(fpWallPoint(w, t, off))));
        return { a, b, n };
      };
      for (const w of md.walls) {
        if (w.facade !== 'galerie' || w.thickness <= 0) continue;
        const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        const fc = face(w, L / 2, L);
        if (fc) galleryWalls.push([fc.a, fc.b]);
      }
      for (const f of md.windows) {
        const w = walls.get(f.wallId);
        if (!isFacade(w)) continue;
        const fc = face(w, f.t, f.width);
        if (fc) openings.push({ kind: f.frenchDoor ? 'french' : 'window', ...fc, sill: f.frenchDoor ? 0 : f.sill, height: f.height });
      }
      for (const d of md.doors) {
        const w = walls.get(d.wallId);
        if (!isFacade(w) || (d.kind !== 'freisitz' && d.kind !== 'wohnungseingang')) continue;
        const fc = face(w, d.t, d.width);
        if (fc) openings.push({ kind: d.kind === 'freisitz' ? 'glassDoor' : 'door', ...fc, sill: 0, height: d.height > 1.8 ? d.height : 2.2 });
      }
      for (const bc of md.balconies) {
        const w = bc.facadeWallId ? walls.get(bc.facadeWallId) : undefined;
        if (!w || bc.width < 0.3 || bc.depth < 0.3) continue;
        // Rückkante (offset quer zur Wandachse); die Tiefe zeigt in Richtung des Versatzes, sonst nach außen
        const s = Math.abs(bc.offset) > 1e-3 ? Math.sign(bc.offset) : sideOf(w, bc.t) || 1;
        const back0 = B(fpWallPoint(w, bc.t - bc.width / 2, bc.offset)), back1 = B(fpWallPoint(w, bc.t + bc.width / 2, bc.offset));
        const n = perpTowards(back0, back1, sub(B(fpWallPoint(w, bc.t, bc.offset + s)), B(fpWallPoint(w, bc.t, bc.offset))));
        freisitze.push(bc.kind === 'balcony' ? { kind: 'balcony', a: back0, b: back1, n, depth: bc.depth } : { kind: 'loggia', a: add(back0, n, bc.depth), b: add(back1, n, bc.depth), n, depth: bc.depth });
      }
    }
  } else {
    // Listen der Variante: Öffnungen liegen auf der Wandachse; Stärke und Außenseite von der passenden Außenwand
    const facadeWalls = v.walls.filter((w) => FACADE_WALL_DTO.has(w.kind) && w.thicknessM > 0);
    for (const w of v.walls) if (w.kind === 'gallery') galleryWalls.push([w.a, w.b]);
    const wallOf = (a: PtM, b: PtM) => {
      const u = unit(sub(b, a)), m = mid(a, b);
      let best: { th: number; d: number } | null = null;
      for (const w of facadeWalls) {
        const wu = unit(sub(w.b, w.a));
        if (Math.abs(dot(u, wu)) < 0.995) continue;
        const d = segDist(m, w.a, w.b);
        if (d < 0.05 && (!best || d < best.d)) best = { th: w.thicknessM, d };
      }
      return best;
    };
    const face = (a: PtM, b: PtM) => {
      const w = wallOf(a, b);
      if (!w) return null;
      const n = outwardNormal(a, b, outline, w.th / 2 + 0.3);
      if (!n) return null;
      return { a: add(a, n, w.th / 2), b: add(b, n, w.th / 2), n };
    };
    for (const f of v.windows) {
      const fc = face(f.a, f.b);
      if (fc) openings.push({ kind: f.frenchDoor ? 'french' : 'window', ...fc, sill: f.frenchDoor ? 0 : f.sillM, height: f.heightM });
    }
    for (const d of v.doors) {
      if (d.kind === 'interior') continue;
      const fc = face(d.a, d.b);
      if (fc) openings.push({ kind: d.kind === 'freisitz' ? 'glassDoor' : 'door', ...fc, sill: 0, height: d.kind === 'freisitz' ? 2.2 : 2.1 });
    }
    for (const u of v.units) {
      for (const f of u.freisitze ?? []) {
        const r = f.polygon;
        if (r.length !== 4) continue;
        const c = r.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
        // Kante am Umriss: beim Balkon die Rückkante, bei der Loggia die offene Vorderkante
        let k = 0, best = Infinity;
        for (let i = 0; i < 4; i++) {
          const d = ringDist(mid(r[i]!, r[(i + 1) % 4]!), outline);
          if (d < best) { best = d; k = i; }
        }
        const a = r[k]!, b = r[(k + 1) % 4]!;
        const em = mid(a, b);
        const depth = len(sub(r[(k + 2) % 4]!, b));
        const toC = unit(sub(c, em));
        if (f.kind === 'balcony') freisitze.push({ kind: 'balcony', a, b, n: toC, depth });
        else freisitze.push({ kind: 'loggia', a, b, n: { x: -toC.x, y: -toC.y }, depth });
      }
    }
  }

  // Kerne: Kante von Podest bzw. Treppe am Umriss → Hauseingang (EG) und Treppenhausfenster (OG)
  const cores: FacadeCoreFace[] = [];
  for (const c of v.cores ?? []) {
    let best: { a: PtM; b: PtM; d: number; rank: number } | null = null;
    for (const [rank, ring] of [[0, c.landing], [1, c.stair]] as const) {
      if (!ring || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
        if (len(sub(b, a)) < 1.2) continue;
        const d = ringDist(mid(a, b), outline);
        if (d > 0.6) continue;
        if (!best || rank < best.rank || (rank === best.rank && d < best.d)) best = { a, b, d, rank };
      }
    }
    if (!best) continue;
    const n = outwardNormal(best.a, best.b, outline, best.d + 0.35);
    if (!n) continue;
    // auf die Außenkante schieben
    const push = Math.max(0, ringDist(mid(best.a, best.b), outline));
    cores.push({ a: add(best.a, n, push), b: add(best.b, n, push), n });
  }

  // Laubengänge: Geländer an den Kanten, die nicht an den Wohnungen liegen (ohne bekannte Galeriewand: nicht am Umriss)
  const galleries: FacadeLayout['galleries'] = [];
  for (const c of v.circulation ?? []) {
    if (c.kind !== 'GALLERY' || c.polygon.length < 3) continue;
    const ring = c.polygon;
    const rails: [PtM, PtM][] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (len(sub(b, a)) < 0.3) continue;
      const m = mid(a, b);
      const atUnits = galleryWalls.length ? galleryWalls.some(([p, q]) => segDist(m, p, q) < 0.5) : ringDist(m, outline) <= 0.3;
      if (!atUnits) rails.push([a, b]);
    }
    const c0 = ring.reduce((q, p) => ({ x: q.x + p.x / ring.length, y: q.y + p.y / ring.length }), { x: 0, y: 0 });
    galleries.push({ ring, rails, inside: inRing(c0, outline) });
  }

  // Fassadenkanten des Umrisses: Kanten, an denen Öffnungen liegen (Brandwände und Abschnittsfugen bleiben geschlossen)
  const facadeEdges: FacadeLayout['facadeEdges'] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    if (len(sub(b, a)) < 2) continue;
    const u = unit(sub(b, a));
    const hit = openings.some((o) => Math.abs(dot(unit(sub(o.b, o.a)), u)) > 0.99 && segDist(mid(o.a, o.b), a, b) < 0.6);
    if (!hit) continue;
    const n = outwardNormal(a, b, outline);
    if (n) facadeEdges.push({ a, b, n });
  }

  return { outline, openings, freisitze, cores, galleries, facadeEdges, source: useModel ? 'model' : 'variant' };
}

// ---------------- Geometrie ----------------

/** Dreiecke je Material, lokale Three-Koordinaten (x, z, −y) */
export type FacadeMeshes = Record<FacadeMaterial, number[]>;
export const emptyMeshes = (): FacadeMeshes => ({ glass: [], frame: [], sill: [], slab: [], railGlass: [], rail: [], door: [], recess: [] });

type V3 = [number, number, number];
const v3 = (p: PtM, z: number): V3 => [p.x, z, -p.y];

/** Quader über einem Grundriss-Viereck von z0 bis z1; Dreiecke nach außen gewendet */
function prism(out: number[], ring: readonly PtM[], z0: number, z1: number) {
  if (z1 - z0 < 1e-4) return;
  const bot = ring.map((p) => v3(p, z0)), top = ring.map((p) => v3(p, z1));
  const all = [...bot, ...top];
  const c: V3 = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k]!, 0) / all.length) as V3;
  const tri = (a: V3, b: V3, d: V3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const nx = u[1]! * w[2]! - u[2]! * w[1]!, ny = u[2]! * w[0]! - u[0]! * w[2]!, nz = u[0]! * w[1]! - u[1]! * w[0]!;
    const fx = (a[0] + b[0] + d[0]) / 3 - c[0], fy = (a[1] + b[1] + d[1]) / 3 - c[1], fz = (a[2] + b[2] + d[2]) / 3 - c[2];
    if (nx * fx + ny * fy + nz * fz >= 0) out.push(...a, ...b, ...d);
    else out.push(...a, ...d, ...b);
  };
  const quad = (a: V3, b: V3, cc: V3, d: V3) => {
    tri(a, b, cc);
    tri(a, cc, d);
  };
  const n = ring.length;
  for (let i = 1; i + 1 < n; i++) {
    tri(bot[0]!, bot[i]!, bot[i + 1]!);
    tri(top[0]!, top[i]!, top[i + 1]!);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(bot[i]!, bot[j]!, top[j]!, top[i]!);
  }
}

/** Quader an der Fassade: längs a + u·[s0, s1], quer n·[o0, o1], Höhe [z0, z1] */
function fbox(out: number[], a: PtM, u: PtM, n: PtM, s0: number, s1: number, o0: number, o1: number, z0: number, z1: number) {
  const p0 = add(a, u, s0), p1 = add(a, u, s1);
  prism(out, [add(p0, n, o0), add(p1, n, o0), add(p1, n, o1), add(p0, n, o1)], z0, z1);
}

/** Maße der Bauteile (m) */
const FRAME = 0.06;
const FRAME_OUT = 0.05;
const GLASS_OUT: [number, number] = [0.004, 0.016];
const RAIL_H = 1.0;

function opening(m: FacadeMeshes, o: FacadeOpening, z: number, floorH: number, guard: boolean) {
  const L = len(sub(o.b, o.a));
  if (L < 0.2) return;
  const u = unit(sub(o.b, o.a));
  const z0 = z + Math.max(0, o.sill);
  const z1 = Math.min(z + floorH - 0.12, z0 + Math.max(0.3, o.height));
  const door = o.kind === 'door';
  fbox(door ? m.door : m.glass, o.a, u, o.n, 0, L, GLASS_OUT[0], GLASS_OUT[1], z0, z1);
  // Rahmen: Leibungen, Sturz, unten Fensterbank bzw. Schwelle
  fbox(m.frame, o.a, u, o.n, -FRAME, 0, 0, FRAME_OUT, z0, z1 + FRAME);
  fbox(m.frame, o.a, u, o.n, L, L + FRAME, 0, FRAME_OUT, z0, z1 + FRAME);
  fbox(m.frame, o.a, u, o.n, 0, L, 0, FRAME_OUT, z1, z1 + FRAME);
  if (o.sill > 0.05) fbox(m.sill, o.a, u, o.n, -0.04, L + 0.04, 0, 0.09, z0 - 0.04, z0);
  else fbox(m.frame, o.a, u, o.n, 0, L, 0, 0.03, z0, z0 + 0.03);
  // Pfosten bei breiten Fenstern, Kämpfer bei hohen
  if (!door && L > 1.4) {
    const k = Math.max(2, Math.round(L / 1.1));
    for (let i = 1; i < k; i++) fbox(m.frame, o.a, u, o.n, (i * L) / k - 0.025, (i * L) / k + 0.025, 0, 0.035, z0, z1);
  }
  if (!door && o.kind === 'window' && z1 - z0 > 1.9) fbox(m.frame, o.a, u, o.n, 0, L, 0, 0.035, z1 - 0.45, z1 - 0.41);
  // französischer Balkon: Absturzsicherung vor der bodentiefen Öffnung
  if (guard) {
    fbox(m.railGlass, o.a, u, o.n, 0.02, L - 0.02, 0.07, 0.085, z + 0.08, z + RAIL_H - 0.04);
    fbox(m.rail, o.a, u, o.n, -0.02, L + 0.02, 0.06, 0.11, z + RAIL_H - 0.04, z + RAIL_H);
  }
}

/** Geländer längs a–b (Glas mit Handlauf) */
function railing(m: FacadeMeshes, a: PtM, b: PtM, inward: PtM, z: number) {
  const L = len(sub(b, a));
  if (L < 0.1) return;
  const u = unit(sub(b, a));
  fbox(m.railGlass, a, u, inward, 0, L, 0.03, 0.045, z + 0.06, z + RAIL_H - 0.04);
  fbox(m.rail, a, u, inward, 0, L, 0.015, 0.065, z + RAIL_H - 0.04, z + RAIL_H);
}

function freisitz(m: FacadeMeshes, f: FacadeFreisitz, z: number, floorH: number, ground: boolean) {
  const L = len(sub(f.b, f.a));
  if (L < 0.3) return;
  const u = unit(sub(f.b, f.a));
  if (f.kind === 'balcony') {
    const fa = add(f.a, f.n, f.depth), fb = add(f.b, f.n, f.depth);
    if (ground) {
      // Terrasse im EG: flache Platte
      prism(m.slab, [f.a, f.b, fb, fa], z, z + 0.08);
      return;
    }
    prism(m.slab, [f.a, f.b, fb, fa], z - 0.2, z + 0.02);
    const back = { x: -f.n.x, y: -f.n.y };
    railing(m, fb, fa, back, z + 0.02);
    // Seiten: Glas nach innen zur Mittellinie des Balkons
    railing(m, fa, f.a, u, z + 0.02);
    railing(m, f.b, fb, { x: -u.x, y: -u.y }, z + 0.02);
    return;
  }
  // Loggia: dunkle Rückfläche in der Fassadenebene (der Einschnitt im Schatten), Deckenstirn bleibt Wand; Brüstung als Glas
  fbox(m.recess, f.a, u, f.n, 0, L, 0.002, 0.008, z + (ground ? 0 : 0.02), z + floorH - 0.28);
  if (!ground) {
    fbox(m.slab, f.a, u, f.n, 0, L, 0, 0.04, z - 0.2, z + 0.02);
    railing(m, f.b, f.a, f.n, z + 0.02);
  }
}

/** Lage [von, bis] einer Öffnung längs der Kante a→b, null wenn nicht auf derselben Fassadenlinie */
function spanOn(o: { a: PtM; b: PtM }, a: PtM, b: PtM): [number, number] | null {
  const u = unit(sub(b, a));
  if (Math.abs(dot(unit(sub(o.b, o.a)), u)) < 0.99) return null;
  const nrm = { x: -u.y, y: u.x };
  if (Math.abs(dot(sub(mid(o.a, o.b), a), nrm)) > 0.3) return null;
  const s0 = dot(sub(o.a, a), u), s1 = dot(sub(o.b, a), u);
  return [Math.min(s0, s1), Math.max(s0, s1)];
}
const overlaps = (p: [number, number], q: [number, number], gap: number): boolean => p[1] + gap > q[0] && p[0] - gap < q[1];

/** Breite des Hauseingangs bzw. des Treppenhausfensters auf der Kernkante */
const coreOpening = (c: FacadeCoreFace, ground: boolean): [number, number] | null => {
  const L = len(sub(c.b, c.a));
  const w = ground ? Math.min(1.4, L - 0.4) : Math.min(1.2, L - 0.6);
  return w < 0.5 ? null : [L / 2 - w / 2, L / 2 + w / 2];
};

/** Hauseingang mit Vordach (EG) bzw. Treppenhausfenster (OG) */
function core(m: FacadeMeshes, c: FacadeCoreFace, z: number, floorH: number, ground: boolean) {
  const L = len(sub(c.b, c.a));
  const u = unit(sub(c.b, c.a));
  const mm = L / 2;
  if (ground) {
    const w = Math.min(1.4, L - 0.4);
    const h = Math.min(2.5, floorH - 0.5);
    opening(m, { kind: 'glassDoor', a: add(c.a, u, mm - w / 2), b: add(c.a, u, mm + w / 2), n: c.n, sill: 0, height: h }, z, floorH, false);
    // Seitenteil aus Glas
    if (L > 2.6) opening(m, { kind: 'window', a: add(c.a, u, mm + w / 2 + 0.12), b: add(c.a, u, Math.min(L - 0.3, mm + w / 2 + 0.7)), n: c.n, sill: 0.1, height: h - 0.1 }, z, floorH, false);
    // Vordach
    const cw = w + 0.9, dz = z + h + 0.25;
    fbox(m.slab, c.a, u, c.n, mm - cw / 2, mm + cw / 2, 0, 1.2, dz, dz + 0.14);
    return;
  }
  const w = Math.min(1.2, L - 0.6);
  if (w < 0.5) return;
  opening(m, { kind: 'window', a: add(c.a, u, mm - w / 2), b: add(c.a, u, mm + w / 2), n: c.n, sill: 1.0, height: Math.min(1.5, floorH - 1.3) }, z, floorH, false);
}

/** Schaufensterzone eines gewerblichen Geschosses: gleichmäßige Felder auf den Fassadenkanten, Hauseingänge ausgespart */
function storefront(m: FacadeMeshes, edges: FacadeLayout['facadeEdges'], cores: FacadeCoreFace[], z: number, floorH: number) {
  for (const e of edges) {
    const L = len(sub(e.b, e.a));
    const u = unit(sub(e.b, e.a));
    const k = Math.max(1, Math.round(L / 3.2));
    const bay = L / k;
    const busy = cores
      .filter((c) => Math.abs(dot(unit(sub(c.b, c.a)), u)) > 0.99 && segDist(mid(c.a, c.b), e.a, e.b) < 0.3)
      .map((c) => {
        const s0 = dot(sub(c.a, e.a), u), s1 = dot(sub(c.b, e.a), u);
        return [Math.min(s0, s1) - 0.3, Math.max(s0, s1) + 0.3] as const;
      });
    for (let i = 0; i < k; i++) {
      const s0 = i * bay + 0.3, s1 = (i + 1) * bay - 0.3;
      if (s1 - s0 < 0.8 || busy.some(([b0, b1]) => s1 > b0 && s0 < b1)) continue;
      opening(m, { kind: 'window', a: add(e.a, u, s0), b: add(e.a, u, s1), n: e.n, sill: 0.25, height: Math.max(1.8, floorH - 1.0) }, z, floorH, false);
    }
  }
}

export interface FacadeFloor { z: number; h: number; commercial: boolean }

/** Geschosse eines Abschnitts wie die Engine (floorplan.ts: z0, Funktion; fehlt sie, ist das EG gewerblich) */
export function blockFloors(bl: Pick<Block, 'numberOfFloors' | 'firstFloorHeight' | 'floorHeight' | 'zOffset' | 'floorFunctionIds'>): FacadeFloor[] {
  const out: FacadeFloor[] = [];
  const zOff = bl.zOffset ?? 0;
  for (let f = 0; f < bl.numberOfFloors; f++) {
    const z = zOff + (f === 0 ? 0 : bl.firstFloorHeight + (f - 1) * bl.floorHeight);
    const h = f === 0 ? bl.firstFloorHeight : bl.floorHeight;
    const fn = bl.floorFunctionIds?.[f] ?? (f === 0 ? 'commercial' : 'apartments');
    out.push({ z, h, commercial: fn === 'commercial' });
  }
  return out;
}

/** Bauteile eines Abschnitts über alle Geschosse */
export function facadeMeshes(layout: FacadeLayout, floors: readonly FacadeFloor[], into: FacadeMeshes = emptyMeshes()): FacadeMeshes {
  const m = into;
  // bodentiefe Fenster mit Balkon davor brauchen keine eigene Absturzsicherung
  const onBalcony = (o: FacadeOpening) =>
    layout.freisitze.some((f) => {
      const u = unit(sub(f.b, f.a));
      if (Math.abs(dot(unit(sub(o.b, o.a)), u)) < 0.99) return false;
      const c = mid(o.a, o.b);
      const s = dot(sub(c, f.a), u);
      const off = f.kind === 'balcony' ? Math.abs(dot(sub(c, f.a), f.n)) : Math.abs(dot(sub(c, add(f.a, f.n, -f.depth)), f.n));
      return s > -0.1 && s < len(sub(f.b, f.a)) + 0.1 && off < 0.4;
    });
  const guarded = layout.openings.map((o) => o.kind === 'french' && !onBalcony(o));
  // Kern und Grundriss teilen sich eine Fassadenlinie: im EG weichen Wohnungsöffnungen dem Hauseingang, in den OG entfällt das
  // Treppenhausfenster, wenn dort schon eine Öffnung des Grundrisses liegt (keine überlappenden Rahmen)
  const clash = (c: FacadeCoreFace, o: FacadeOpening, ground: boolean): boolean => {
    const span = spanOn(o, c.a, c.b), own = coreOpening(c, ground);
    return !!span && !!own && overlaps(span, own, 0.25);
  };
  const coreFree = layout.cores.map((c) => !layout.openings.some((o) => clash(c, o, false)));
  const blockedOnGround = layout.openings.map((o) => layout.cores.some((c) => clash(c, o, true)));
  floors.forEach((fl, i) => {
    const ground = i === 0;
    if (fl.commercial) {
      storefront(m, layout.facadeEdges, ground ? layout.cores : [], fl.z, fl.h);
    } else {
      layout.openings.forEach((o, k) => {
        if (!(ground && blockedOnGround[k])) opening(m, o, fl.z, fl.h, !ground && guarded[k]!);
      });
      for (const f of layout.freisitze) freisitz(m, f, fl.z, fl.h, ground);
    }
    layout.cores.forEach((c, k) => {
      if (ground || coreFree[k]) core(m, c, fl.z, fl.h, ground);
    });
    for (const g of layout.galleries) {
      if (fl.commercial) continue;
      if (g.inside) {
        for (const [a, b] of g.rails) {
          const n = outwardNormal(a, b, layout.outline);
          if (!n || ringDist(mid(a, b), layout.outline) > 0.3) continue;
          freisitz(m, { kind: 'loggia', a, b, n, depth: 0 }, fl.z, fl.h, ground);
        }
        continue;
      }
      if (!ground) {
        prism(m.slab, g.ring, fl.z - 0.22, fl.z + 0.02);
        const c = g.ring.reduce((s, p) => ({ x: s.x + p.x / g.ring.length, y: s.y + p.y / g.ring.length }), { x: 0, y: 0 });
        for (const [a, b] of g.rails) {
          const u = unit(sub(b, a));
          let n: PtM = { x: -u.y, y: u.x };
          if (dot(n, sub(c, mid(a, b))) < 0) n = { x: -n.x, y: -n.y };
          railing(m, a, b, n, fl.z + 0.02);
        }
      }
    }
  });
  return m;
}

/**
 * Außenkanten des 3D-Volumens eines Abschnitts (Randkanten der Bodenfläche der `block-volume`-Meshes, gebäudelokal). Der Baukörper
 * der Engine weicht an schiefen Ecken um einige Zentimeter vom Umriss des Grundrisses ab – ohne Ausrichtung steckten die Bauteile
 * dort im Volumen.
 */
export function volumeFaces(meshDatas: readonly MeshData[] | undefined, blockIndex: number): [PtM, PtM][] {
  const out: [PtM, PtM][] = [];
  for (const md of meshDatas ?? []) {
    if (md.properties?.type !== 'block-volume' || (md.properties.blockIndex ?? 0) !== blockIndex || !md.mesh) continue;
    const { positions: P, indices: I } = md.mesh;
    let z0 = Infinity;
    for (let i = 2; i < P.length; i += 3) z0 = Math.min(z0, P[i]!);
    const count = new Map<string, { a: number; b: number; n: number }>();
    for (let t = 0; t + 2 < I.length; t += 3) {
      const v = [I[t]!, I[t + 1]!, I[t + 2]!];
      if (!v.every((k) => Math.abs(P[k * 3 + 2]! - z0) < 1e-3)) continue;
      for (let e = 0; e < 3; e++) {
        const a = v[e]!, b = v[(e + 1) % 3]!;
        const ka = `${P[a * 3]!.toFixed(3)},${P[a * 3 + 1]!.toFixed(3)}`, kb = `${P[b * 3]!.toFixed(3)},${P[b * 3 + 1]!.toFixed(3)}`;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const c = count.get(key);
        if (c) c.n++;
        else count.set(key, { a, b, n: 1 });
      }
    }
    for (const { a, b, n } of count.values()) if (n === 1) out.push([{ x: P[a * 3]!, y: P[a * 3 + 1]! }, { x: P[b * 3]!, y: P[b * 3 + 1]! }]);
  }
  return out;
}

/** Versatz längs n bis zur nächsten parallelen Volumenfläche (±0,35 m), 0 ohne passende Fläche */
function faceShift(a: PtM, b: PtM, n: PtM, faces: readonly [PtM, PtM][]): number {
  const u = unit(sub(b, a)), m = mid(a, b);
  let best = 0, bestAbs = Infinity;
  for (const [p, q] of faces) {
    const fu = sub(q, p), fl = len(fu);
    if (fl < 0.2 || Math.abs(dot(unit(fu), u)) < 0.99) continue;
    const t = dot(sub(m, p), fu) / (fl * fl);
    if (t < -0.05 || t > 1.05) continue;
    const d = dot(sub(p, m), n);
    if (Math.abs(d) <= 0.35 && Math.abs(d) < bestAbs) { best = d; bestAbs = Math.abs(d); }
  }
  return best;
}

/** Bauteile auf die Außenflächen des Volumens schieben (Öffnungen, Freisitze, Kerne, Fassadenkanten) */
export function alignToVolume(l: FacadeLayout, faces: readonly [PtM, PtM][]): FacadeLayout {
  if (!faces.length) return l;
  const mv = <T extends { a: PtM; b: PtM; n: PtM }>(x: T): T => {
    const d = faceShift(x.a, x.b, x.n, faces);
    return d ? { ...x, a: add(x.a, x.n, d), b: add(x.b, x.n, d) } : x;
  };
  return { ...l, openings: l.openings.map(mv), freisitze: l.freisitze.map(mv), cores: l.cores.map(mv), facadeEdges: l.facadeEdges.map(mv) };
}

/** Fassade eines Gebäudes aus den wirksamen Plänen je Abschnitt; `meshDatas` = Volumen der Engine (Ausrichtung der Bauteile) */
/** `floorsOf(bi)`: Zahl der Geschosse mit Grundriss (Geschossstapel, Dok. 68: veränderte Geschosse haben keinen) */
export function buildingFacade(blocks: readonly Block[], plans: readonly { blockIndex: number; variant: FpVariant }[], meshDatas?: readonly MeshData[], floorsOf?: (blockIndex: number) => number | undefined): FacadeMeshes | null {
  const m = emptyMeshes();
  let any = false;
  for (const p of plans) {
    const bl = blocks[p.blockIndex];
    if (!bl || !p.variant.outline?.length) continue;
    const layout = alignToVolume(facadeLayout(p.variant), volumeFaces(meshDatas, p.blockIndex));
    if (!layout.openings.length && !layout.freisitze.length) continue;
    const floors = blockFloors(bl);
    const lim = floorsOf?.(p.blockIndex);
    facadeMeshes(layout, lim === undefined ? floors : floors.slice(0, lim), m);
    any = true;
  }
  return any ? m : null;
}
