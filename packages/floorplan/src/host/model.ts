/**
 * Bauteilmodell im DTO (Dok. 53, Etappe E2): das interne Modell des Generators (Wände mit Mittelachse und Stärke, Türen und
 * Fenster auf ihrer Wand, Möbel und Balkone an Wand bzw. Fassade, Räume aus Wänden) zusätzlich zur Zeichnung ausgeliefert.
 * Grundlage für das Rückdrehen je Bauteil (E3), das Zeichnen aus dem Modell (E4) und den Editor (Dok. 52).
 *
 * Koordinaten: lokaler, achsparalleler Rahmen des Plans (LOCAL des Generators) in Metern, als Zahlenpaare [x, y] – bewusst
 * keine {x, y}-Objekte, damit die generischen Abbildungen des DTO (placeDTO, skewDTO) das Modell nicht Punkt für Punkt
 * verzerren. Die Lage im Gebäude steht in `frame`: Bilder der lokalen Punkte (0, 0), (100 m, 0) und (0, 100 m) als {x, y} –
 * placeDTO bildet sie mit ab, der Rahmen ist danach die affine Abbildung lokal → gebäudelokal (siehe modelToBuilding).
 * An schiefen Ecken (Knickdaten) liegt das Modell wie die Zeichnung im Gebäuderahmen (`skew.rectified: false`, Einheitsrahmen):
 * in Stufe 4 dreht skewModel.ts das Modell selbst zurück (E3), in den Stufen 1 und 2 folgt es dem zurückgedrehten Plan
 * (rectifyModel, E5). Nur in Stufe 3 (Übergang) bleibt es im rechtwinkligen Rahmen (`skew.rectified: true`).
 *
 * E3 (skewModel.ts) leitet Knoten, Raumzyklen und Lage A/B je Wand beim Rückdrehen aus dem Modell ab: kollineare Wände bilden
 * eine durchlaufende Linie, Wandenden werden als Schnitt mit der vorrangigen Linie gelöst (außen > Trenn > Kern > innen), jede
 * Raumkante liegt auf einer Linie (Achse ± halbe Stärke). Im DTO stehen weiterhin Koordinaten, keine Knoten-IDs.
 *
 * IDs sind kurz, stabil und deterministisch (Reihenfolge des Generators): Wände w…, Türen d…, Fenster f…, Öffnungen o…, Möbel m…, Balkone/
 * Loggien b…, Räume r…, Wohnungen u<index> (wie units[].index). Interne Kennungen (Mustertags) werden nicht ausgeliefert.
 */
import type { Door, FloorPlan, Id, Rect, Room, Variant, Vec2, Wall, WallKind, Window } from '@/model';
import { furnishObjects, type FurnObject, type FurnType } from '@/export';
import { maxRectDecomposition, rectsToPolygons } from '@/geom';
import type { PtM } from './adapter';

export type ModelPt = [number, number];
/** Wandarten des Modells: außen, Wohnungstrennwand, Kern (Treppenhaus), innen, Schacht, Brüstung (Loggia, Laubengang), virtuell (Raumgrenze ohne Wand) */
export type ModelWallKind = 'aussen' | 'trenn' | 'kern' | 'innen' | 'schacht' | 'bruestung' | 'virtuell';
export interface ModelWallDTO {
  id: string;
  /** Mittelachse (lokal, m) */
  a: ModelPt;
  b: ModelPt;
  /** Wandstärke (m); 0 bei virtuellen Wänden */
  thickness: number;
  kind: ModelWallKind;
  tragend: boolean;
  /**
   * Raum links/rechts der Achse a → b (Raum-ID; fehlt = außen bzw. nicht im Modell; Außenwände: fehlt, siehe rooms[].wallIds).
   * Felder ohne Wert entfallen (DTO-Größe).
   */
  roomLeft?: string;
  roomRight?: string;
  /** Wohnung der Innenwand (u<index>); fehlt bei Wänden des Geschosses */
  unitId?: string;
}

/** optionale Felder nur mit Wert */
const opt = <K extends string>(k: K, v: string | null | undefined): { [P in K]?: string } => (v ? ({ [k]: v } as { [P in K]?: string }) : {});
/** DIN 18100: Rohbaurichtmaße der Türöffnung */
export const DIN18100_WIDTHS_MM: readonly number[] = [635, 760, 885, 1010, 1135, 1260];
export const DIN18100_HEIGHTS_MM: readonly number[] = [1885, 2010, 2135];
/** Standardhöhe: 2135 (lichte Höhe ≥ 2,05 m) */
export const DOOR_HEIGHT_MM = 2135;
/** Rohbaumaß − lichtes Maß (wie roughDoorWidth: Rohbau = n·125 + 10 ≥ licht + 75) */
export const DOOR_REVEAL_MM = 75;
export type ModelDoorKind = 'wohnungseingang' | 'innen' | 'freisitz' | 'treppenhaus';
export interface ModelDoorDTO {
  id: string;
  wallId: string;
  /** Lage der Türmitte längs der Achse a → b (m ab a) */
  t: number;
  /** Rohbaurichtmaß (m), DIN 18100; Freisitztüren: Fenstertür n·125 + 10 */
  width: number;
  height: number;
  /** lichte Maße (m) = Rohbau − 0,075 */
  clearWidth: number;
  clearHeight: number;
  /** Angel zum Achsende a oder b */
  hinge: 'a' | 'b';
  swing: 'in' | 'out' | 'sliding';
  /** Raum, in den der Flügel schlägt (null: Treppenhaus/außen) */
  swingInto: string | null;
  kind: ModelDoorKind;
  /** verbundene Räume (null: außerhalb des Modells) */
  rooms: [string | null, string | null];
}
export interface ModelWindowDTO {
  id: string;
  wallId: string;
  t: number;
  /** Rohbaumaße (m) */
  width: number;
  height: number;
  /** Brüstungshöhe (m) */
  sill: number;
  roomId: string | null;
  frenchDoor: boolean;
}
/** Wandöffnung ohne Tür (Durchgang, offene Küche): die Wand ist auf dieser Strecke nicht gebaut (Dok. 53 E5) */
export interface ModelOpeningDTO {
  id: string;
  wallId: string;
  /** Mitte längs der Achse a → b (m ab a) und Breite (m) */
  t: number;
  width: number;
  /** verbundene Räume (null: außerhalb des Modells) */
  rooms: [string | null, string | null];
}
export interface ModelFurnitureDTO {
  id: string;
  /** Katalog-ID */
  type: FurnType;
  roomId: string;
  /** Bezugswand (parallel zur Rückseite, hinter dem Objekt) */
  refWallId: string | null;
  /** Mitte der Rückseite: Lage längs der Achse (m ab a) und Abstand von der Achse (m, links von a → b positiv) */
  t: number;
  offset: number;
  /** Richtung der Objektlänge (Grad, lokal, gegen den Uhrzeigersinn); Wandwinkel + k·90°. Die Tiefe zeigt 90° weiter (in den Raum) */
  rotation: number;
  /** Länge längs der Rückseite und Tiefe (m) */
  w: number;
  d: number;
  /** Zeichenelement der Gruppe (Stühle am Essplatz, Couchtisch, Schreibtischstuhl): ID des Hauptobjekts; fehlt = eigene ID */
  group?: string;
}
export interface ModelBalconyDTO {
  id: string;
  kind: 'balcony' | 'loggia';
  /** Fassadenwand, an der der Freisitz hängt */
  facadeWallId: string | null;
  /** Mitte längs der Achse (m ab a), Abstand der wandseitigen Kante von der Achse (m, links positiv) */
  t: number;
  offset: number;
  /** Breite längs der Fassade, Tiefe senkrecht dazu (m) */
  width: number;
  depth: number;
  unitId: string;
  roomId: string | null;
  areaM2: number;
}
export interface ModelRoomDTO {
  id: string;
  /** Raumtyp des Generators bzw. Erschließung (LANDING, CORRIDOR, GALLERY) */
  type: string;
  unitId: string | null;
  /** begrenzende Wände (Achse oder Innenseite auf der Raumgrenze), inkl. virtueller Wände */
  wallIds: string[];
  /** Punkt im Raum (lokal, m): Raum = Fläche zwischen den Wandkörpern um diesen Punkt */
  at: ModelPt;
  /** Nettofläche (m²) */
  areaM2: number;
}
export interface ModelSkewDTO {
  /**
   * true: Zeichnung zurückgedreht, Modell im rechtwinkligen Rahmen (Stufen 1–3). false: Modell selbst zurückgedreht (Stufe 4,
   * Dok. 53 E3 skewModel) – Koordinaten gebäudelokal, `frame` ist der Einheitsrahmen, Wände je Lage gedreht.
   */
  rectified: boolean;
  /** Knicke (gebäudelokal): echte Innenecke P, Drehung (Grad, gegen den Uhrzeigersinn) */
  bends: { P: PtM; deltaDeg: number }[];
  /** Stufe des Ausgleichs (Dok. 53 E1/E3, wie FloorPlanVariantDTO.skewStage; 4 = Bauteilmodell) */
  stage?: 1 | 2 | 3 | 4;
}
export interface FloorPlanModelDTO {
  /** Bilder der lokalen Punkte (0, 0), (100 m, 0), (0, 100 m) im Ausgaberahmen (nach placeDTO: gebäudelokal) */
  frame: { o: PtM; ox: PtM; oy: PtM };
  skew?: ModelSkewDTO;
  walls: ModelWallDTO[];
  doors: ModelDoorDTO[];
  windows: ModelWindowDTO[];
  /** Wandöffnungen ohne Tür; ältere Ergebnisse (vor DTO-Revision 28) ohne */
  openings?: ModelOpeningDTO[];
  furniture: ModelFurnitureDTO[];
  balconies: ModelBalconyDTO[];
  rooms: ModelRoomDTO[];
}

/** Basis der Rahmenpunkte (mm): lang, damit die Rundung auf mm die Drehung kaum verfälscht */
const FRAME_BASE_MM = 100_000;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const m = (mm: number): number => r3(mm / 1000);
const pt = (p: Vec2): ModelPt => [m(p.x), m(p.y)];

/** lokaler Modellpunkt (m) → Ausgaberahmen über `frame` */
export function modelToBuilding(frame: FloorPlanModelDTO['frame'], p: ModelPt): PtM {
  const s = 1000 / FRAME_BASE_MM;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  return { x: frame.o.x + ux * p[0] + vx * p[1], y: frame.o.y + uy * p[0] + vy * p[1] };
}

const KIND: Record<WallKind, ModelWallKind> = { outer: 'aussen', party: 'trenn', core: 'kern', inner: 'innen', shaft: 'schacht', gallery: 'bruestung', parapet: 'bruestung' };
const TRAGEND: ReadonlySet<WallKind> = new Set<WallKind>(['outer', 'party', 'core']);
const DOOR_KIND: Record<Door['kind'], ModelDoorKind> = { entrance: 'wohnungseingang', interior: 'innen', freisitz: 'freisitz' };

interface Axis { a: Vec2; e: Vec2; n: Vec2; len: number }
function axisOf(w: { a: Vec2; b: Vec2 }): Axis | null {
  const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const e = { x: dx / len, y: dy / len };
  return { a: w.a, e, n: { x: -e.y, y: e.x }, len };
}
const along = (ax: Axis, p: Vec2): number => (p.x - ax.a.x) * ax.e.x + (p.y - ax.a.y) * ax.e.y;
const across = (ax: Axis, p: Vec2): number => (p.x - ax.a.x) * ax.n.x + (p.y - ax.a.y) * ax.n.y;
const inRect = (r: Rect, p: Vec2): boolean => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;

/** Rückseite eines Rechtecks (LOCAL): Mitte der Rückseite, Richtung der Länge (Grad), Länge, Tiefe, Blickrichtung (Rückseite → Front) */
function backOf(r: Rect, side: 'S' | 'N' | 'W' | 'E'): { mid: Vec2; rot: number; len: number; depth: number; v: Vec2 } {
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  switch (side) {
    case 'S': return { mid: { x: cx, y: r.y0 }, rot: 0, len: w, depth: h, v: { x: 0, y: 1 } };
    case 'E': return { mid: { x: r.x1, y: cy }, rot: 90, len: h, depth: w, v: { x: -1, y: 0 } };
    case 'N': return { mid: { x: cx, y: r.y1 }, rot: 180, len: w, depth: h, v: { x: 0, y: -1 } };
    case 'W': return { mid: { x: r.x0, y: cy }, rot: 270, len: h, depth: w, v: { x: 1, y: 0 } };
  }
}

/** Center of the largest rect inside a room's net polygon (interior point) */
function interiorPoint(r: Room): Vec2 {
  try {
    const rs = [...maxRectDecomposition(r.polygonNet)].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0) || a.x0 - b.x0 || a.y0 - b.y0);
    const q = rs[0];
    if (q) return { x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2 };
  } catch {
    /* fall through */
  }
  const p = r.polygonNet.outer;
  return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
}

/** Wände, deren Achse oder Innenseite (Achse ± Stärke/2) auf einer Kante der Rechtecke liegt (mit Überdeckung > 1 cm) */
function boundingWalls(rects: readonly Rect[], walls: readonly { w: Wall; ax: Axis }[]): Set<Id> {
  const out = new Set<Id>();
  for (const r of rects) {
    const edges: [Vec2, Vec2][] = [
      [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }],
      [{ x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }],
      [{ x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }],
      [{ x: r.x0, y: r.y1 }, { x: r.x0, y: r.y0 }],
    ];
    for (const { w, ax } of walls) {
      if (out.has(w.id)) continue;
      for (const [p, q] of edges) {
        const dp = across(ax, p), dq = across(ax, q);
        if (Math.abs(dp - dq) > 1) continue; // nicht parallel
        const d = Math.abs(dp);
        if (!(d <= 2 || Math.abs(d - w.thickness / 2) <= 2)) continue;
        const lo = Math.max(0, Math.min(along(ax, p), along(ax, q)));
        const hi = Math.min(ax.len, Math.max(along(ax, p), along(ax, q)));
        if (hi - lo > 10) {
          out.add(w.id);
          break;
        }
      }
    }
  }
  return out;
}

export interface BuiltModel { model: FloorPlanModelDTO; ids: Map<Id, string> }

/**
 * Bauteilmodell einer Variante. `tf` bildet LOCAL (mm) in den Ausgaberahmen ab (dieselbe Abbildung wie die übrigen
 * DTO-Punkte); `ids` ordnet interne Kennungen (Wände, Türen, Fenster, Möbelgruppen, Freisitze, Räume) den Modell-IDs zu –
 * für den elementId-Verweis der Zeichenprimitive.
 */
export function buildModel(v: Variant, tf: (p: Vec2) => PtM): BuiltModel {
  const floor: FloorPlan = v.floor;
  const ids = new Map<Id, string>();
  const counters: Record<string, number> = {};
  const assign = (internal: Id, prefix: string): string => {
    const hit = ids.get(internal);
    if (hit) return hit;
    counters[prefix] = (counters[prefix] ?? 0) + 1;
    const id = `${prefix}${counters[prefix]}`;
    ids.set(internal, id);
    return id;
  };
  const unitOf = new Map<Id, string>();
  floor.units.forEach((u, i) => unitOf.set(u.id, `u${i + 1}`));

  // Räume (Wohnungen, dann Erschließung) zuerst: Wände verweisen auf sie
  const roomRects = new Map<Id, Rect[]>();
  const roomList: { id: Id; type: string; unitId: string | null; at: Vec2; area: number; rects: Rect[] }[] = [];
  for (const u of floor.units) {
    for (const r of u.rooms) {
      assign(r.id, 'r');
      roomRects.set(r.id, r.axisRects);
      roomList.push({ id: r.id, type: r.type, unitId: unitOf.get(u.id) ?? null, at: interiorPoint(r), area: r.areaNet, rects: r.axisRects });
    }
  }
  for (const c of floor.circulation) {
    assign(c.id, 'r');
    roomRects.set(c.id, [c.rect]);
    roomList.push({ id: c.id, type: c.kind, unitId: null, at: { x: (c.rect.x0 + c.rect.x1) / 2, y: (c.rect.y0 + c.rect.y1) / 2 }, area: ((c.rect.x1 - c.rect.x0) * (c.rect.y1 - c.rect.y0)) / 1e6, rects: [c.rect] });
  }
  const roomId = (x: Id | null | undefined): string | null => (x ? (ids.get(x) && roomRects.has(x) ? ids.get(x)! : null) : null);

  // Wände: Geschoss, dann Wohnungen (wie FloorPlanVariantDTO.walls), dann virtuelle Grenzen (Öffnungen ohne Wand)
  const wallsById = new Map<Id, Wall>();
  const wallUnit = new Map<Id, string>();
  for (const w of floor.walls) wallsById.set(w.id, w);
  for (const u of floor.units) for (const w of u.walls) {
    wallsById.set(w.id, w);
    wallUnit.set(w.id, unitOf.get(u.id)!);
  }
  const walls: ModelWallDTO[] = [];
  const axes: { w: Wall; ax: Axis }[] = [];
  for (const w of wallsById.values()) {
    const ax = axisOf(w);
    if (ax) axes.push({ w, ax });
    walls.push({
      id: assign(w.id, 'w'), a: pt(w.a), b: pt(w.b), thickness: m(w.thickness), kind: KIND[w.kind], tragend: TRAGEND.has(w.kind),
      ...opt('roomLeft', roomId(w.sides[0])), ...opt('roomRight', roomId(w.sides[1])), ...opt('unitId', wallUnit.get(w.id)),
    });
  }
  // virtuelle Wände: Abschnitte der Achsgrenze eines Wohnungsraums ohne Wand (Diele ↔ Flur offen, Küche ↔ Wohnen ohne Wand) –
  // damit ist jeder Raum von Wänden umschlossen. Eine Grenze zwischen zwei Räumen ist eine Wand (für beide Räume dieselbe).
  const virtualOf = new Map<Id, Id[]>();
  const virtualByKey = new Map<string, Id>();
  const roomAt = (p: Vec2): Id | null => {
    for (const [rid, rs] of roomRects) if (rs.some((r) => inRect(r, p))) return rid;
    return null;
  };
  for (const u of floor.units) {
    for (const room of u.rooms) {
      if (room.type === 'SCHACHT') continue;
      let rings: Vec2[][] = [];
      try {
        rings = rectsToPolygons(room.axisRects).flatMap((p) => [p.outer, ...(p.holes ?? [])]);
      } catch {
        continue;
      }
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
          const ax = axisOf({ a: p, b: q });
          if (!ax) continue;
          // überdeckte Abschnitte (Parameter längs der Kante) durch parallele Wände auf Achse oder Innenseite
          const cov: [number, number][] = [];
          for (const { w, ax: wa } of axes) {
            if (Math.abs(wa.e.x * ax.n.x + wa.e.y * ax.n.y) > 1e-6) continue;
            const d = Math.abs(across(wa, p));
            if (!(d <= 2 || Math.abs(d - w.thickness / 2) <= 2)) continue;
            const s0 = along(ax, w.a), s1 = along(ax, w.b);
            const lo = Math.max(0, Math.min(s0, s1)), hi = Math.min(ax.len, Math.max(s0, s1));
            if (hi > lo) cov.push([lo, hi]);
          }
          cov.sort((x, y) => x[0] - y[0]);
          const gaps: [number, number][] = [];
          let cur = 0;
          for (const [lo, hi] of cov) {
            if (lo > cur + 10) gaps.push([cur, lo]);
            cur = Math.max(cur, hi);
          }
          if (ax.len > cur + 10) gaps.push([cur, ax.len]);
          for (const [lo, hi] of gaps) {
            const a = { x: Math.round(p.x + ax.e.x * lo), y: Math.round(p.y + ax.e.y * lo) };
            const b = { x: Math.round(p.x + ax.e.x * hi), y: Math.round(p.y + ax.e.y * hi) };
            // a → b in Kantenrichtung: Ring gegen den Uhrzeigersinn, der Raum liegt links
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const left = roomAt({ x: mid.x + ax.n.x * 50, y: mid.y + ax.n.y * 50 });
            const right = roomAt({ x: mid.x - ax.n.x * 50, y: mid.y - ax.n.y * 50 });
            const key = [`${a.x},${a.y}`, `${b.x},${b.y}`].sort().join('|');
            let vid = virtualByKey.get(key);
            if (!vid) {
              vid = `virt:${room.id}:${virtualByKey.size}`;
              virtualByKey.set(key, vid);
              const w: Wall = { id: vid, a, b, thickness: 0, kind: 'inner', sides: [left, right], openingIds: [] };
              axes.push({ w, ax: axisOf(w)! });
              walls.push({ id: assign(vid, 'w'), a: pt(a), b: pt(b), thickness: 0, kind: 'virtuell', tragend: false, ...opt('roomLeft', roomId(left)), ...opt('roomRight', roomId(right)), ...opt('unitId', unitOf.get(u.id)) });
            }
            for (const rid of [left, right, room.id]) if (rid && !(virtualOf.get(rid) ?? []).includes(vid)) virtualOf.set(rid, [...(virtualOf.get(rid) ?? []), vid]);
          }
        }
      }
    }
  }

  const rooms: ModelRoomDTO[] = roomList.map((r) => {
    const set = boundingWalls(r.rects, axes);
    for (const { w } of axes) if (w.sides[0] === r.id || w.sides[1] === r.id) set.add(w.id);
    for (const vid of virtualOf.get(r.id) ?? []) set.add(vid);
    const wallIds = [...set].map((x) => ids.get(x)!).filter(Boolean).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return { id: ids.get(r.id)!, type: r.type, unitId: r.unitId, wallIds, at: pt(r.at), areaM2: r3(r.area) };
  });

  const onWall = (wallId: Id, c: Vec2): { wallId: string; t: number } | null => {
    const w = wallsById.get(wallId);
    const ax = w && axisOf(w);
    if (!w || !ax) return null;
    return { wallId: ids.get(w.id)!, t: m(along(ax, c)) };
  };

  const doors: ModelDoorDTO[] = [];
  const pushDoor = (d: Door, kind: ModelDoorKind): void => {
    const ow = onWall(d.wallId, d.center);
    if (!ow) return;
    doors.push({
      id: assign(d.id, 'd'), ...ow, width: m(d.roughWidth), height: m(DOOR_HEIGHT_MM), clearWidth: m(d.roughWidth - DOOR_REVEAL_MM), clearHeight: m(DOOR_HEIGHT_MM - DOOR_REVEAL_MM),
      hinge: d.hinge, swing: d.swing, swingInto: roomId(d.swingInto), kind, rooms: [roomId(d.between[0]), roomId(d.between[1])],
    });
  };
  for (const u of floor.units) for (const d of u.doors) pushDoor(d, DOOR_KIND[d.kind]);
  for (const d of floor.circulationDoors ?? []) pushDoor(d, 'treppenhaus');

  const windows: ModelWindowDTO[] = [];
  const pushWindow = (w: Window): void => {
    const ow = onWall(w.wallId, w.center);
    if (!ow) return;
    windows.push({ id: assign(w.id, 'f'), ...ow, width: m(w.roughWidth), height: m(w.roughHeight), sill: m(w.sill), roomId: roomId(w.roomId), frenchDoor: w.isFrenchDoor });
  };
  for (const u of floor.units) for (const w of u.windows) pushWindow(w);
  for (const c of floor.cores) if (c.window) pushWindow(c.window);

  // Wandöffnungen ohne Tür (nur mit Wand; Öffnungen ohne Wand sind virtuelle Raumgrenzen)
  const openings: ModelOpeningDTO[] = [];
  for (const u of floor.units) {
    for (const o of u.openings) {
      const w = o.wallId ? wallsById.get(o.wallId) : undefined;
      const ax = w && axisOf(w);
      if (!w || !ax) continue;
      const ta = along(ax, o.seg.a), tb = along(ax, o.seg.b);
      if (!(Math.abs(tb - ta) > 0)) continue;
      openings.push({ id: assign(o.id, 'o'), wallId: ids.get(w.id)!, t: m((ta + tb) / 2), width: m(Math.abs(tb - ta)), rooms: [roomId(o.between[0]), roomId(o.between[1])] });
    }
  }

  // Möbel: Bezugswand = parallele Wand hinter der Rückseite (bevorzugt eine Wand des Raums, die die Rückseite überdeckt)
  const furniture: ModelFurnitureDTO[] = [];
  const roomWalls = new Map<Id, Set<string>>();
  for (const r of rooms) roomWalls.set(r.id, new Set(r.wallIds));
  const axesById = new Map<string, { w: Wall; ax: Axis }>();
  for (const x of axes) axesById.set(ids.get(x.w.id)!, x);
  for (const u of floor.units) {
    for (const o of furnishObjects(u, floor) as FurnObject[]) {
      const rid = ids.get(o.roomId);
      if (!rid) continue;
      const b = backOf(o.rect, o.side);
      const own = roomWalls.get(rid) ?? new Set<string>();
      let best: { id: string; ax: Axis; score: number } | null = null;
      for (const [id, { w, ax }] of axesById) {
        if (w.thickness <= 0) continue;
        if (Math.abs(ax.e.x * b.v.x + ax.e.y * b.v.y) > 1e-6) continue; // Wand parallel zur Rückseite
        const dist = across(ax, b.mid);
        // Wand hinter dem Objekt: von der Wand zur Rückseite in Blickrichtung
        const behind = dist * (ax.n.x * b.v.x + ax.n.y * b.v.y) >= -1;
        const t = along(ax, b.mid);
        const overlap = t >= -1 && t <= ax.len + 1;
        const score = (behind ? 0 : 1e9) + (overlap ? 0 : 1e8) + (own.has(id) ? 0 : 1e7) + Math.abs(dist);
        if (!best || score < best.score) best = { id, ax, score };
      }
      const rot = b.rot;
      const fid = assign(`furn:${o.id}`, 'm');
      if (!ids.has(o.group)) ids.set(o.group, fid);
      furniture.push({
        id: fid, type: o.type, roomId: rid, refWallId: best?.id ?? null,
        t: best ? m(along(best.ax, b.mid)) : 0, offset: best ? m(across(best.ax, b.mid)) : 0,
        rotation: rot, w: m(b.len), d: m(b.depth), ...(ids.get(o.group) !== fid ? { group: ids.get(o.group)! } : {}),
      });
    }
  }

  // Balkone/Loggien: Fassadenwand = parallele Wand an der Seite gegenüber der offenen Seite
  const balconies: ModelBalconyDTO[] = [];
  for (const u of floor.units) {
    for (const f of u.freisitz) {
      const open = f.openSides[0] ?? 'N';
      const side = ({ S: 'N', N: 'S', W: 'E', E: 'W' } as const)[open];
      const b = backOf(f.rect, side);
      let best: { id: string; ax: Axis; score: number } | null = null;
      for (const [id, { w, ax }] of axesById) {
        if (w.thickness <= 0 || w.kind === 'parapet' || w.kind === 'gallery') continue;
        if (Math.abs(ax.e.x * b.v.x + ax.e.y * b.v.y) > 1e-6) continue;
        const dist = Math.abs(across(ax, b.mid));
        if (dist > w.thickness + 2) continue;
        const t = along(ax, b.mid);
        const overlap = t >= -1 && t <= ax.len + 1;
        const score = (overlap ? 0 : 1e8) + (w.kind === 'outer' ? 0 : 1e4) + dist;
        if (!best || score < best.score) best = { id, ax, score };
      }
      balconies.push({
        id: assign(f.id, 'b'), kind: f.kind, facadeWallId: best?.id ?? null,
        t: best ? m(along(best.ax, b.mid)) : 0, offset: best ? m(across(best.ax, b.mid)) : 0,
        width: m(b.len), depth: m(b.depth), unitId: unitOf.get(u.id)!, roomId: roomId(f.attachedRoomId), areaM2: r3(f.areaWoFlV),
      });
    }
  }

  const frame = { o: tf({ x: 0, y: 0 }), ox: tf({ x: FRAME_BASE_MM, y: 0 }), oy: tf({ x: 0, y: FRAME_BASE_MM }) };
  return { model: { frame, walls, doors, windows, openings, furniture, balconies, rooms }, ids };
}

/**
 * Nach dem Rückdrehen einer schiefen Ecke (placeDTO mit Knickdaten): Rahmen aus dem rechtwinklig platzierten Plan (`before`,
 * gleiche Varianten-Schlüssel) übernehmen – skewDTO hat die Rahmenpunkte Punkt für Punkt abgebildet – und `skew` setzen.
 */
export function markModelSkew<T>(after: T, before: T, bends: readonly { P: PtM; delta: number }[]): T {
  type V = { key?: string; model?: FloorPlanModelDTO[]; skewStage?: 1 | 2 | 3 | 4 };
  const a = after as unknown as { variants?: V[] };
  const b = before as unknown as { variants?: V[] };
  if (!Array.isArray(a.variants) || !Array.isArray(b.variants)) return after;
  const byKey = new Map<string, V>();
  for (const v of b.variants) if (v.key) byKey.set(v.key, v);
  const skew: ModelSkewDTO = { rectified: true, bends: bends.map((x) => ({ P: { x: x.P.x, y: x.P.y }, deltaDeg: Math.round(((x.delta * 180) / Math.PI) * 1000) / 1000 })) };
  const variants = a.variants.map((v) => {
    if (!v.model) return v;
    const pre = v.key ? byKey.get(v.key)?.model : undefined;
    const sk: ModelSkewDTO = v.skewStage ? { ...skew, stage: v.skewStage } : skew;
    // Stufe 4 (skewModel): das Modell ist selbst zurückgedreht und liegt im Gebäuderahmen
    if (v.skewStage === 4) return { ...v, model: v.model.map((p) => ({ ...p, skew: { ...sk, rectified: false } })) };
    const bv = v.key ? byKey.get(v.key) : undefined;
    return {
      ...v,
      model: v.model.map((p, i) => {
        const md = { ...p, frame: pre?.[i]?.frame ?? p.frame };
        // Stufen 1 und 2 (Dok. 53 E5): das Modell folgt dem zurückgedrehten Plan in den Gebäuderahmen – Wände, Türen und Fenster
        // sind dort eins zu eins zugeordnet. Gelingt die Zuordnung nicht (Stufe 3: geknickte, geteilte Wände), bleibt das Modell
        // im rechtwinkligen Rahmen
        const moved = (v.skewStage === 1 || v.skewStage === 2) && bv ? rectifyModel(md, bv as unknown as SkewedVariantLike, v as unknown as SkewedVariantLike) : null;
        return moved ? { ...moved, skew: { ...sk, rectified: false } } : { ...md, skew: sk };
      }),
    };
  });
  return { ...(after as object), variants } as T;
}

type XY = { x: number; y: number };
/** die Teile einer platzierten Variante, an denen das Modell dem Rückdrehen folgt */
export interface SkewedVariantLike {
  walls: { a: XY; b: XY }[];
  doors: { a: XY; b: XY }[];
  windows: { a: XY; b: XY }[];
  drawing?: { s: string; k: string; p: XY[]; e?: string }[];
  units: { rooms: { polygon: XY[]; areaM2: number }[] }[];
  circulation: { polygon: XY[] }[];
}

/**
 * Modell eines rechtwinklig platzierten Plans (`before`) in den Gebäuderahmen des zurückgedrehten Plans (`after`) überführen
 * (Stufen 1 und 2: Bauteile starr je Lage). Wände, Türen und Fenster des Modells stehen in beiden Plänen in derselben Reihenfolge;
 * zugeordnet wird über die Lage im rechtwinkligen Plan. Möbel folgen ihrer gezeichneten Fläche, Balkone ihrer Fassadenwand, Räume
 * ihrem Polygon. Ergebnis im Einheitsrahmen (Koordinaten gebäudelokal, m); null, wenn eine Wand, Tür oder ein Fenster nicht
 * eindeutig zugeordnet werden kann.
 */
export function rectifyModel(md: FloorPlanModelDTO, before: SkewedVariantLike, after: SkewedVariantLike): FloorPlanModelDTO | null {
  if (before.walls.length !== after.walls.length || before.doors.length !== after.doors.length || before.windows.length !== after.windows.length) return null;
  const B = (q: ModelPt): XY => modelToBuilding(md.frame, q);
  const d2 = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (o: { a: XY; b: XY }): XY => ({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 });
  const P = (q: XY): ModelPt => [r3(q.x), r3(q.y)];
  const TOL = 0.012;
  // gespiegelter Rahmen: links und rechts der Wandachse tauschen
  const fr = md.frame;
  const mirrored = (fr.ox.x - fr.o.x) * (fr.oy.y - fr.o.y) - (fr.ox.y - fr.o.y) * (fr.oy.x - fr.o.x) < 0;

  // Wände: Strecke alt → Strecke neu
  type Seg = { oa: XY; ob: XY; na: XY; nb: XY };
  const segOf = new Map<string, Seg>();
  const used = new Set<number>();
  for (const w of md.walls) {
    if (!(w.thickness > 0)) continue;
    const oa = B(w.a), ob = B(w.b);
    let hit: Seg | null = null;
    for (let i = 0; i < before.walls.length && !hit; i++) {
      if (used.has(i)) continue;
      const x = before.walls[i]!, y = after.walls[i]!;
      if (d2(x.a, oa) < TOL && d2(x.b, ob) < TOL) { hit = { oa, ob, na: y.a, nb: y.b }; used.add(i); }
      else if (d2(x.a, ob) < TOL && d2(x.b, oa) < TOL) { hit = { oa, ob, na: y.b, nb: y.a }; used.add(i); }
    }
    if (!hit) return null;
    segOf.set(w.id, hit);
  }
  /** Punkt starr mit einer Wand: Lage längs (ab a) und quer zur alten Achse auf die neue Achse übertragen */
  const withSeg = (sg: Seg, q: XY): XY => {
    const lo = d2(sg.oa, sg.ob) || 1, ln = d2(sg.na, sg.nb) || 1;
    const eo = { x: (sg.ob.x - sg.oa.x) / lo, y: (sg.ob.y - sg.oa.y) / lo };
    const en = { x: (sg.nb.x - sg.na.x) / ln, y: (sg.nb.y - sg.na.y) / ln };
    const s = (q.x - sg.oa.x) * eo.x + (q.y - sg.oa.y) * eo.y;
    const c = (q.x - sg.oa.x) * -eo.y + (q.y - sg.oa.y) * eo.x;
    return { x: sg.na.x + en.x * s - en.y * c, y: sg.na.y + en.y * s + en.x * c };
  };
  const segs = [...segOf.values()];
  const distToSeg = (q: XY, a: XY, b: XY): number => {
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / l2)) : 0;
    return Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t);
  };
  /** freier Punkt (Ende einer virtuellen Wand): Wandknoten an derselben Stelle, sonst starr mit der nächsten Wand */
  const freePoint = (q: XY): XY => {
    for (const sg of segs) {
      if (d2(sg.oa, q) < 0.02) return sg.na;
      if (d2(sg.ob, q) < 0.02) return sg.nb;
    }
    let best: Seg | null = null, bd = Infinity;
    for (const sg of segs) { const dd = distToSeg(q, sg.oa, sg.ob); if (dd < bd) { bd = dd; best = sg; } }
    return best ? withSeg(best, q) : q;
  };
  const walls = md.walls.map((w) => {
    const sg = segOf.get(w.id);
    const a = sg ? sg.na : freePoint(B(w.a)), b = sg ? sg.nb : freePoint(B(w.b));
    const { roomLeft, roomRight, ...rest } = w;
    const L = mirrored ? roomRight : roomLeft, R = mirrored ? roomLeft : roomRight;
    return { ...rest, a: P(a), b: P(b), ...opt('roomLeft', L), ...opt('roomRight', R) };
  });
  const newWall = new Map(walls.map((w) => [w.id, w]));
  const oldWall = new Map(md.walls.map((w) => [w.id, w]));
  /** Lage längs (ab a) und quer (links positiv) zur neuen Achse einer Wand */
  const onNew = (wallId: string, q: XY): { t: number; offset: number } | null => {
    const w = newWall.get(wallId);
    if (!w) return null;
    const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const ex = (w.b[0] - w.a[0]) / l, ey = (w.b[1] - w.a[1]) / l;
    return { t: r3((q.x - w.a[0]) * ex + (q.y - w.a[1]) * ey), offset: r3((q.x - w.a[0]) * -ey + (q.y - w.a[1]) * ex) };
  };
  const oldAt = (wallId: string, t: number, offset = 0): XY | null => {
    const w = oldWall.get(wallId);
    if (!w) return null;
    const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const ex = (w.b[0] - w.a[0]) / l, ey = (w.b[1] - w.a[1]) / l;
    return B([w.a[0] + ex * t - ey * offset, w.a[1] + ey * t + ex * offset]);
  };
  /** Punkt mit seiner Wand in den neuen Rahmen: starr mit der Wandstrecke, virtuelle Wände über ihre Enden */
  const withWall = (wallId: string, q: XY): XY => {
    const sg = segOf.get(wallId);
    return sg ? withSeg(sg, q) : freePoint(q);
  };

  // Türen und Fenster: Mitte der Öffnung im Plan vor und nach dem Rückdrehen
  let fail = false;
  const opening = <T extends { wallId: string; t: number }>(o: T, bs: { a: XY; b: XY }[], as: { a: XY; b: XY }[], taken: Set<number>): T => {
    const c = oldAt(o.wallId, o.t);
    if (!c) { fail = true; return o; }
    let j = -1;
    for (let i = 0; i < bs.length; i++) if (!taken.has(i) && d2(mid(bs[i]!), c) < 0.03) { j = i; break; }
    // deckungsgleiche Öffnung (Fenstertür zur Freisitztür) bzw. Öffnung, die der Plan nicht führt: starr mit der Wand
    const cn = j >= 0 ? mid(as[j]!) : withWall(o.wallId, c);
    if (j >= 0) taken.add(j);
    const on = onNew(o.wallId, cn);
    if (!on) { fail = true; return o; }
    return { ...o, t: on.t };
  };
  const tDoors = new Set<number>(), tWin = new Set<number>();
  const doors = md.doors.map((x) => opening(x, before.doors, after.doors, tDoors));
  const windows = md.windows.map((x) => opening(x, before.windows, after.windows, tWin));
  if (fail) return null;
  const openings = md.openings?.map((o) => {
    const lo = oldAt(o.wallId, o.t - o.width / 2), hi = oldAt(o.wallId, o.t + o.width / 2);
    const a = lo && onNew(o.wallId, withWall(o.wallId, lo)), b = hi && onNew(o.wallId, withWall(o.wallId, hi));
    return a && b ? { ...o, t: r3((a.t + b.t) / 2), width: r3(Math.abs(b.t - a.t)) } : o;
  });

  // Möbel: starre Abbildung der gezeichneten Fläche des Hauptobjekts (Gruppe: Stühle, Couchtisch mit ihm)
  type Rigid = { c: number; s: number; tx: number; ty: number };
  const rigidOf = new Map<string, Rigid>();
  const firstPoly = (v: SkewedVariantLike, e: string) => v.drawing?.find((x) => x.s === 'furniture' && x.e === e && x.p.length >= 2);
  for (const f of md.furniture) {
    const key = f.group ?? f.id;
    if (rigidOf.has(key)) continue;
    const b0 = firstPoly(before, key), a0 = firstPoly(after, key);
    if (!b0 || !a0 || b0.p.length !== a0.p.length) continue;
    const th = Math.atan2(a0.p[1]!.y - a0.p[0]!.y, a0.p[1]!.x - a0.p[0]!.x) - Math.atan2(b0.p[1]!.y - b0.p[0]!.y, b0.p[1]!.x - b0.p[0]!.x);
    const c = Math.cos(th), s = Math.sin(th);
    rigidOf.set(key, { c, s, tx: a0.p[0]!.x - (c * b0.p[0]!.x - s * b0.p[0]!.y), ty: a0.p[0]!.y - (s * b0.p[0]!.x + c * b0.p[0]!.y) });
  }
  const o0 = B([0, 0]);
  const furniture = md.furniture.flatMap((f) => {
    const rg = rigidOf.get(f.group ?? f.id);
    // Richtung der Länge im Gebäuderahmen (vor dem Rückdrehen)
    const rad = (f.rotation * Math.PI) / 180;
    const x1 = B([Math.cos(rad), Math.sin(rad)]);
    const dir = { x: x1.x - o0.x, y: x1.y - o0.y };
    const back = f.refWallId ? oldAt(f.refWallId, f.t, f.offset) : null;
    if (rg) {
      const rot = (Math.atan2(rg.s * dir.x + rg.c * dir.y, rg.c * dir.x - rg.s * dir.y) * 180) / Math.PI;
      const bn = back ? { x: rg.c * back.x - rg.s * back.y + rg.tx, y: rg.s * back.x + rg.c * back.y + rg.ty } : null;
      const on = bn && f.refWallId ? onNew(f.refWallId, bn) : null;
      return [{ ...f, ...(on ? { t: on.t, offset: on.offset } : {}), rotation: r3(((rot % 360) + 360) % 360) }];
    }
    // nicht mehr gezeichnet (nach dem Rückdrehen entfallen): auch nicht im Modell
    if (after.drawing && !firstPoly(after, f.group ?? f.id) && firstPoly(before, f.group ?? f.id)) return [];
    // ohne gezeichnete Fläche: starr mit der Bezugswand
    const sg = f.refWallId ? segOf.get(f.refWallId) : undefined;
    if (!sg || !back) return [f];
    const bn = withSeg(sg, back);
    const tip = withSeg(sg, { x: back.x + dir.x, y: back.y + dir.y });
    const on = onNew(f.refWallId!, bn);
    const rot = (Math.atan2(tip.y - bn.y, tip.x - bn.x) * 180) / Math.PI;
    return [{ ...f, ...(on ? { t: on.t, offset: on.offset } : {}), rotation: r3(((rot % 360) + 360) % 360) }];
  });

  // Balkone: starr mit der Fassadenwand
  const balconies = md.balconies.map((b) => {
    const edge = b.facadeWallId ? oldAt(b.facadeWallId, b.t, b.offset) : null;
    const on = edge && b.facadeWallId ? onNew(b.facadeWallId, withWall(b.facadeWallId, edge)) : null;
    return on ? { ...b, t: on.t, offset: on.offset } : b;
  });

  // Räume: Punkt im Raum mit dem Raumpolygon (Schwerpunkt), Fläche um die Änderung des Polygons
  const inside = (q: XY, ring: readonly XY[]): boolean => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!, b = ring[j]!;
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const cen = (r: readonly XY[]): XY => r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });
  const pairs: { b: XY[]; a: XY[]; dA: number }[] = [];
  before.units.forEach((u, ui) => u.rooms.forEach((r, ri) => {
    const ar = after.units[ui]?.rooms[ri];
    if (ar) pairs.push({ b: r.polygon, a: ar.polygon, dA: ar.areaM2 - r.areaM2 });
  }));
  before.circulation.forEach((c, i) => { const ac = after.circulation[i]; if (ac) pairs.push({ b: c.polygon, a: ac.polygon, dA: 0 }); });
  const rooms = md.rooms.map((r) => {
    const at = B(r.at);
    const pr = pairs.find((x) => x.b.length >= 3 && inside(at, x.b));
    if (!pr) return { ...r, at: P(freePoint(at)) };
    const cb = cen(pr.b), ca = cen(pr.a);
    const moved = { x: at.x + ca.x - cb.x, y: at.y + ca.y - cb.y };
    return { ...r, at: P(inside(moved, pr.a) ? moved : ca), areaM2: r3(r.areaM2 + pr.dA) };
  });

  return {
    frame: { o: { x: 0, y: 0 }, ox: { x: FRAME_BASE_MM / 1000, y: 0 }, oy: { x: 0, y: FRAME_BASE_MM / 1000 } },
    walls, doors, windows, ...(openings ? { openings } : {}), furniture, balconies, rooms,
  };
}

/** IDs eines Teilstücks eindeutig machen (combinePlans): Präfix für alle Modell-IDs, Wohnungen neu nummeriert */
export function prefixModel(md: FloorPlanModelDTO, prefix: string, unitMap: (u: string) => string): FloorPlanModelDTO {
  const p = (x: string): string => `${prefix}${x}`;
  const pn = (x: string | null): string | null => (x === null ? null : p(x));
  const un = (x: string | null): string | null => (x === null ? null : unitMap(x));
  return {
    ...md,
    walls: md.walls.map((w) => ({ ...w, id: p(w.id), ...opt('roomLeft', pn(w.roomLeft ?? null)), ...opt('roomRight', pn(w.roomRight ?? null)), ...opt('unitId', un(w.unitId ?? null)) })),
    doors: md.doors.map((d) => ({ ...d, id: p(d.id), wallId: p(d.wallId), swingInto: pn(d.swingInto), rooms: [pn(d.rooms[0]), pn(d.rooms[1])] })),
    windows: md.windows.map((w) => ({ ...w, id: p(w.id), wallId: p(w.wallId), roomId: pn(w.roomId) })),
    ...(md.openings ? { openings: md.openings.map((o) => ({ ...o, id: p(o.id), wallId: p(o.wallId), rooms: [pn(o.rooms[0]), pn(o.rooms[1])] as [string | null, string | null] })) } : {}),
    furniture: md.furniture.map((f) => ({ ...f, id: p(f.id), roomId: p(f.roomId), refWallId: pn(f.refWallId), ...(f.group ? { group: p(f.group) } : {}) })),
    balconies: md.balconies.map((b) => ({ ...b, id: p(b.id), facadeWallId: pn(b.facadeWallId), unitId: unitMap(b.unitId), roomId: pn(b.roomId) })),
    rooms: md.rooms.map((r) => ({ ...r, id: p(r.id), unitId: un(r.unitId), wallIds: r.wallIds.map(p) })),
  };
}
