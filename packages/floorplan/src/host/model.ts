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
import type { Door, FacadeEdge, FloorPlan, Id, Rect, Room, Variant, Vec2, Wall, WallKind, Window } from '@/model';
import { furnishObjects, type FurnObject, type FurnType } from '@/export';
import { clipIntersection, clipUnion, maxRectDecomposition, offsetPolygon, polygonArea, rectsToPolygons } from '@/geom';
import type { PtM } from './adapter';
import { galleryFacades } from '@/gen/detail/detailFloor';

export type ModelPt = [number, number];
/**
 * Wandarten des Modells: außen, Wohnungstrennwand, Kern (Treppenhaus), innen, Schacht, Brüstung (Loggia, offene Seite des Laubengangs),
 * virtuell (Raumgrenze ohne Wand). Die Wand zwischen Wohnung und Laubengang ist ab DTO-Revision 35 eine Außenwand mit facade 'galerie'
 * (vorher Brüstung in Außenwandstärke).
 */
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
  /**
   * Fassade der Wand (ab DTO-Revision 34, nur Außenwände; die Wand zwischen Wohnung und Laubengang ist ab 35 eine): 'galerie' = an der Galerie
   * (Fenster dort mit Galeriebrüstung, keine Schlafraumfenster, C-H7), 'nowindows' = Fassade ohne Fenster (Brandwand an der
   * Grundstücksgrenze bzw. am Nachbarhaus). Fehlt = gewöhnliche Fassade bzw. keine Fassade; ältere Ergebnisse ohne.
   */
  facade?: ModelWallFacade;
}
export type ModelWallFacade = 'galerie' | 'nowindows';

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
/**
 * Vorsatzschale (Dok. 56 G3): Keil eines Nebenraums an einer schiefen Ecke (Stufen 1 und 2) – der Nebenraum bleibt rechtwinklig, der
 * schmale Keil zwischen ihm und der Wand der anderen Lage wird vor die Wand gesetzt. Fläche (Punkte im Rahmen wie die Wände) an der Wand
 * `wallId` im Raum `roomId`; in der Zeichnung die Wandfläche mit `art: 'vorsatz'` und `e` = id.
 */
export interface ModelLiningDTO {
  id: string;
  wallId: string | null;
  roomId: string | null;
  poly: ModelPt[];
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
  /** Vorsatzschalen (nur zurückgedrehte Pläne der Stufen 1 und 2, ab DTO-Revision 30) */
  linings?: ModelLiningDTO[];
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
/**
 * Wandart im Modell: die Wand zwischen Wohnung und Galerie (Generator 'gallery' mit Räumen auf beiden Seiten, trägt immer eine
 * Fassade) ist fachlich die Außenwand der Wohnung → 'aussen' (DTO 35); die Brüstung auf der offenen Seite bleibt 'bruestung'.
 */
const modelKind = (w: Wall, facade: ModelWallFacade | undefined): ModelWallKind => (w.kind === 'gallery' && facade ? 'aussen' : KIND[w.kind]);
const TRAGEND: ReadonlySet<WallKind> = new Set<WallKind>(['outer', 'party', 'core']);
const DOOR_KIND: Record<Door['kind'], ModelDoorKind> = { entrance: 'wohnungseingang', interior: 'innen', freisitz: 'freisitz' };

/**
 * Fassade je Wand wie im Generator (gen/detail/windows.ts placeWindows): Außenwände auf einer Fassade mit 'noWindows' → 'nowindows';
 * Wände an der Wohnungsseite einer Galerie (Pseudofassaden galleryFacades, wie detailFloor) → 'galerie' bzw. 'nowindows', wenn das
 * Galeriestück vor einer Stoßspanne liegt. Die echte Fassade hinter der Brüstung zählt nicht als Galerie (detailFloor plateFacades).
 * Zuordnung über die Lage: Wandachse auf der Fassadenlinie (± 1 cm), Wandmitte im Fassadenabschnitt.
 */
function wallFacades(floor: FloorPlan): (w: Wall) => ModelWallFacade | undefined {
  const tOuter = floor.walls.find((w) => w.kind === 'outer')?.thickness ?? 0;
  const pseudo = floor.circulation.some((c) => c.kind === 'GALLERY') ? galleryFacades(floor.circulation, floor.facades, tOuter) : [];
  const plate = floor.facades.map((f) => (f.tags.includes('gallery') ? { ...f, tags: f.tags.filter((t) => t !== 'gallery') } : f));
  const on = (f: FacadeEdge, w: Wall): boolean => {
    const ax = axisOf(f.seg);
    if (!ax) return false;
    if (Math.abs(across(ax, w.a)) > 10 || Math.abs(across(ax, w.b)) > 10) return false;
    const m = along(ax, { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 });
    return m > 1 && m < ax.len - 1;
  };
  const tag = (f: FacadeEdge): ModelWallFacade | undefined => (f.tags.includes('noWindows') ? 'nowindows' : f.tags.includes('gallery') ? 'galerie' : undefined);
  return (w) => {
    // nur Außenwände und die Wand zwischen Wohnung und Galerie (die Brüstung auf der offenen Seite hat eine Seite ohne Raum)
    const enclosing = w.kind === 'gallery' && w.sides[0] !== null && w.sides[1] !== null;
    if (w.kind !== 'outer' && !enclosing) return undefined;
    const g = pseudo.find((f) => on(f, w));
    if (g) return tag(g) ?? 'galerie';
    if (enclosing) return 'galerie';
    const f = plate.find((x) => on(x, w));
    return f ? tag(f) : undefined;
  };
}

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
  const facadeOf = wallFacades(floor);
  for (const w of wallsById.values()) {
    const ax = axisOf(w);
    if (ax) axes.push({ w, ax });
    const facade = facadeOf(w);
    walls.push({
      id: assign(w.id, 'w'), a: pt(w.a), b: pt(w.b), thickness: m(w.thickness), kind: modelKind(w, facade), tragend: TRAGEND.has(w.kind),
      ...opt('roomLeft', roomId(w.sides[0])), ...opt('roomRight', roomId(w.sides[1])), ...opt('unitId', wallUnit.get(w.id)), ...(facade ? { facade } : {}),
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
        // Stufe 3 (Nutzer 29.11.2026: Eckwohnungen im Editor nicht anpassbar, die rechtwinklige Struktur lag hinter der verzerrten
        // Zeichnung): die Wandenden des Modells sind im selben Durchlauf mit abgebildet worden (MODEL_PROBE_KEY) – das Modell folgt
        // ihnen wie in Stufe 1 und 2
        const probe = v.skewStage === 3 ? (v as { [MODEL_PROBE_KEY]?: unknown })[MODEL_PROBE_KEY] : undefined;
        const moved =
          (v.skewStage === 1 || v.skewStage === 2) && bv
            ? rectifyModel(md, bv as unknown as SkewedVariantLike, v as unknown as SkewedVariantLike)
            : bv && Array.isArray(probe) && Array.isArray(probe[i])
              ? rectifyModelByProbe(md, probe[i] as ProbeWall[], bv as unknown as SkewedVariantLike, v as unknown as SkewedVariantLike)
              : null;
        return moved ? { ...moved, skew: { ...sk, rectified: false } } : { ...md, skew: sk };
      }),
    };
  }).map((v) => {
    if (!(MODEL_PROBE_KEY in (v as object))) return v;
    const { [MODEL_PROBE_KEY]: _probe, ...rest } = v as Record<string, unknown>;
    return rest as typeof v;
  }).map((v) => {
    // Stufe 3: Kern mit schräger Rückwand – Grundfläche darunter (coreBaseFills)
    const dr = (v as { drawing?: unknown[] }).drawing;
    if (v.skewStage !== 3 || !v.model?.length || !Array.isArray(dr)) return v;
    const rooms = ((v as { units?: { rooms?: { polygon?: XY[] }[] }[] }).units ?? []).flatMap((u) => (u.rooms ?? []).map((r) => r.polygon ?? []));
    const parts = v.model.filter((p) => p.skew && !p.skew.rectified);
    const fills = parts.flatMap((p) => coreBaseFills(p, rooms));
    // Podest, Treppenauge und Schacht bis an die schräge Rückwand (Nutzer 12.12.2026: „Knicke aus Kernwand entfernen bzw. Podest“)
    const dr2 = parts.reduce((d, p) => alignToBackWall(p, d as DrawPiece[]), dr as unknown[]);
    return fills.length || dr2 !== dr ? { ...v, drawing: [...fills, ...dr2] } : v;
  }).map((v) => {
    // Vorsatzschalen der Zeichnung: Verweis auf ihr Bauteil im Modell (gleiche Reihenfolge, nur bei einem Modell je Variante)
    const lin = v.model?.length === 1 ? v.model[0]!.linings : undefined;
    const dr = (v as { drawing?: { art?: string; e?: string }[] }).drawing;
    if (!lin?.length || !Array.isArray(dr)) return v;
    let k = 0;
    return { ...v, drawing: dr.map((d) => (d.art === 'vorsatz' && lin[k] ? { ...d, e: lin[k++]!.id } : d)) };
  });
  return { ...(after as object), variants } as T;
}

type XY = { x: number; y: number };

/**
 * Stufe 3 und Knotenmodul (Zeichnung Punkt für Punkt abgebildet, Wände dabei geteilt): Schlüssel, unter dem die Wandenden des Modells
 * (gebäudelokal, je Teilstück in der Reihenfolge von `model[i].walls`) als {x, y}-Punkte durch das Rückdrehen laufen. Die Abbildung
 * behandelt sie wie jeden anderen Punkt der Variante (gleiche Lage A/B, Kern- und Fassadenregeln); markModelSkew entfernt den
 * Schlüssel wieder.
 */
export const MODEL_PROBE_KEY = 'modelProbe';
/**
 * Eine Wand der Probe: Liste mit einem Stück. Kernwände tragen Stärke und Art wie die Kernwände der Zeichnung (`kind: 'core'`) – das
 * Rückdrehen dreht sie starr mit ihrem Kern wie diese; die übrigen sind bloße Punktpaare (Punkt für Punkt abgebildet). Eine Kernwand
 * ohne Kern teilt das Rückdrehen in Stücke: es gelten Anfang des ersten und Ende des letzten.
 */
export type ProbeWall = { a: XY; b: XY; thicknessM?: number; kind?: string }[] | null;
/** Variante mit den Wandenden ihres Modells (rechtwinklig platziert) unter MODEL_PROBE_KEY; ohne Modell unverändert */
export function withModelProbe<T>(v: T): T {
  const mds = (v as { model?: FloorPlanModelDTO[] }).model;
  if (!Array.isArray(mds) || !mds.length) return v;
  const probe = mds.map((md) => md.walls.map((w): ProbeWall => {
    const a = modelToBuilding(md.frame, w.a), b = modelToBuilding(md.frame, w.b);
    return [w.kind === 'kern' ? { a, b, thicknessM: w.thickness, kind: 'core' } : { a, b }];
  }));
  return { ...(v as object), [MODEL_PROBE_KEY]: probe } as T;
}

/**
 * Modell einer Stufe-3-Variante in den Gebäuderahmen: Wände von ihren abgebildeten Enden (`probe`, gleiche Reihenfolge wie
 * `md.walls`), alles Übrige wie in Stufe 1 und 2 (rectifyModel: Türen und Fenster über ihre Mitte im Plan, Möbel über ihre
 * gezeichnete Fläche, Räume über ihr Polygon). Wandenden, die im rechtwinkligen Modell an einer anderen Wand lagen (T-Stoß, Ende auf
 * Achse oder Wandfläche), liegen danach auf derselben Linie der abgebildeten Wand – die Abbildung des Gelenks ist für verschiedene
 * Lagen nicht stetig, ohne das bliebe der Raum offen. null wie bei rectifyModel (Zuordnung oder Lochprüfung misslungen).
 */
export function rectifyModelByProbe(md: FloorPlanModelDTO, probe: readonly ProbeWall[], before: SkewedVariantLike, after: SkewedVariantLike, snapM = SNAP_T_M, cornerM = 0.005): FloorPlanModelDTO | null {
  if (probe.length !== md.walls.length || probe.some((p) => !Array.isArray(p) || !p.length || !isXY(p[0]!.a) || !isXY(p[p.length - 1]!.b))) return null;
  const old = segsOf(md);
  const cur = probe.map((p) => ({ a: { ...p![0]!.a }, b: { ...p![p!.length - 1]!.b } }));
  straightenLines(old, cur, md.walls.map((w) => w.kind));
  squareCoreWalls(old, cur, md.walls.map((w) => w.kind));
  // T-Stöße schließen (zweimal: eine Wand, die selbst an einer anderen endet, liegt danach richtig)
  for (let pass = 0; pass < 2; pass++) {
    old.forEach((w, i) => {
      const od = unit2(w.a, w.b);
      for (const end of ['a', 'b'] as const) {
        const e = w[end];
        let best = -1, bk = Infinity;
        old.forEach((y, j) => {
          if (j === i || Math.abs(cross2(od, unit2(y.a, y.b))) < 0.3) return;
          const d = segDist2(e, y.a, y.b);
          if (d > y.t / 2 + 0.005) return;
          // Ende an einem Ende der anderen Wand (Ecke): beide Enden bilden denselben Punkt ab, nichts zu tun
          // cornerM über 1 cm: Eckstoß bis halbe Wandstärke plus cornerM vom Ende (beide Wände rasteten sonst gegenseitig ein)
          if (Math.hypot(e.x - y.a.x, e.y - y.a.y) < 0.005 || Math.hypot(e.x - y.b.x, e.y - y.b.y) < 0.005) return;
          if (cornerM > 0.01) {
            const ct = y.t / 2 + cornerM;
            const mutual = (q: XY): boolean => Math.hypot(e.x - q.x, e.y - q.y) < ct && segDist2(q, w.a, w.b) <= w.t / 2 + cornerM;
            if (mutual(y.a) || mutual(y.b)) return;
          }
          const k = (y.virt ? 1 : 0) * 10 + Math.abs(d - y.t / 2);
          if (k < bk) { bk = k; best = j; }
        });
        if (best < 0) continue;
        const y = old[best]!, yn = cur[best]!, now = cur[i]!;
        const yd = unit2(y.a, y.b), ynd = unit2(yn.a, yn.b), nd = unit2(now.a, now.b);
        const off = cross2(yd, { x: e.x - y.a.x, y: e.y - y.a.y });
        const q = lineX2(now[end], nd, { x: yn.a.x - ynd.y * off, y: yn.a.y + ynd.x * off }, ynd);
        if (q && Math.hypot(q.x - now[end].x, q.y - now[end].y) <= snapM) now[end] = q;
      }
    });
  }
  const keep = md.walls.map((w, i) => (w.thickness > 0 ? i : -1)).filter((i) => i >= 0);
  const wallsBefore = keep.map((i) => ({ a: old[i]!.a, b: old[i]!.b, thicknessM: md.walls[i]!.thickness }));
  const wallsAfter = keep.map((i) => ({ a: cur[i]!.a, b: cur[i]!.b, thicknessM: md.walls[i]!.thickness }));
  // Trapezkern: das Rückdrehen stellt der Erschließung Keilflächen voran – zugeordnet wird das Ende der Liste
  const circ = after.circulation.slice(Math.max(0, after.circulation.length - before.circulation.length));
  return rectifyModel(md, { ...before, walls: wallsBefore }, { ...after, walls: wallsAfter, circulation: circ });
}
/**
 * Grundfläche eines Kerns, dessen Wände nicht alle rechtwinklig stehen (Stufe 3, Nutzer 12.12.2026: die Rückwand am Podest und am
 * Schacht darf schräg sein). Treppe und Podest drehen starr mit dem Kern, die schräge Rückwand nicht – zwischen beiden bliebe ein
 * weißer Keil, das Podest endete vor der Wand. Die konvexe Hülle der Kernwände (Achsen, mit anschließenden Schachtwänden) kommt als
 * Fläche `coreBase` unter die übrige Kernzeichnung; die Wände liegen darüber. Nur, wenn kein Raum einer Wohnung in die Hülle ragt.
 */
export function coreBaseFills(md: FloorPlanModelDTO, rooms: readonly (readonly XY[])[]): { s: 'coreBase'; k: 'poly'; p: XY[] }[] {
  const B = (q: ModelPt): XY => modelToBuilding(md.frame, q);
  const segs = md.walls.map((w) => ({ a: B(w.a), b: B(w.b), kind: w.kind }));
  const near = (p: XY, q: XY, d: number): boolean => Math.hypot(p.x - q.x, p.y - q.y) < d;
  const kern = segs.map((w, i) => (w.kind === 'kern' ? i : -1)).filter((i) => i >= 0);
  const parent = new Map<number, number>(kern.map((i) => [i, i]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i)!));
  for (const i of kern) for (const j of kern) {
    if (j <= i) continue;
    const x = segs[i]!, y = segs[j]!;
    if ([x.a, x.b].some((p) => [y.a, y.b].some((q) => near(p, q, 0.02)))) parent.set(find(i), find(j));
  }
  const groups = new Map<number, number[]>();
  for (const i of kern) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  const out: { s: 'coreBase'; k: 'poly'; p: XY[] }[] = [];
  for (const ids of groups.values()) {
    if (ids.length < 3) continue;
    const ends = ids.flatMap((i) => [segs[i]!.a, segs[i]!.b]);
    const shafts = segs.filter((w) => w.kind === 'schacht' && [w.a, w.b].some((p) => ends.some((q) => near(p, q, 0.5))));
    const pts = [...ends, ...shafts.flatMap((w) => [w.a, w.b])];
    // nur, wenn eine Wand des Kerns schräg steht
    const ang = (w: { a: XY; b: XY }): number => { const a = Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x); return ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2); };
    const ref = ids.reduce((m, i) => (Math.hypot(segs[i]!.b.x - segs[i]!.a.x, segs[i]!.b.y - segs[i]!.a.y) > Math.hypot(segs[m]!.b.x - segs[m]!.a.x, segs[m]!.b.y - segs[m]!.a.y) ? i : m));
    const dev = (w: { a: XY; b: XY }): number => { const d = Math.abs(ang(w) - ang(segs[ref]!)); return Math.min(d, Math.PI / 2 - d); };
    if (![...ids.map((i) => segs[i]!), ...shafts].some((w) => dev(w) > (0.2 * Math.PI) / 180)) continue;
    const hull = convexHull(pts);
    if (hull.length < 3) continue;
    // Tiefe eines Punkts in der Hülle (gegen den Uhrzeigersinn): kleinster Abstand zu den Kanten, negativ außerhalb
    const depth = (p: XY): number => Math.min(...hull.map((a, k) => { const b = hull[(k + 1) % hull.length]!; const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l; }));
    if (rooms.some((r) => r.some((p) => depth(p) > 0.2))) continue;
    out.push({ s: 'coreBase', k: 'poly', p: hull });
  }
  return out;
}
type DrawPiece = { s?: string; k?: string; e?: string; p?: XY[] };
/**
 * Kernflächen der Zeichnung (Podest, Treppe samt Zwischenpodest, Schacht) an die schräge Rückwand eines Kerns (Stufe 3): die Zeichnung
 * des Generators kommt aus dem rechtwinkligen Plan und endet an der alten Linie – zwischen ihr und der geraden Rückwand des Modells
 * blieb ein Keil mit Strich. Eine Kante, die fast parallel (unter 8°) bis 60 cm vor der Innenseite einer schrägen Kern- oder
 * Schachtwand liegt (ein Ende darf bis 30 cm in der Wand stecken), rückt auf diese; ihre Nachbarkanten werden dazu verlängert bzw. gekürzt.
 */
export function alignToBackWall(md: FloorPlanModelDTO, drawing: readonly DrawPiece[]): DrawPiece[] {
  const B = (q: ModelPt): XY => modelToBuilding(md.frame, q);
  const segs = md.walls.map((w) => ({ id: w.id, a: B(w.a), b: B(w.b), kind: w.kind, t: w.thickness }));
  const kern = segs.filter((w) => w.kind === 'kern');
  if (kern.length < 3) return drawing as DrawPiece[];
  const ang = (w: { a: XY; b: XY }): number => { const a = Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x); return ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2); };
  const len = (w: { a: XY; b: XY }): number => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const ref = kern.reduce((m, w) => (len(w) > len(m) ? w : m));
  const dev = (w: { a: XY; b: XY }): number => { const d = Math.abs(ang(w) - ang(ref)); return Math.min(d, Math.PI / 2 - d); };
  const skewed = segs.filter((w) => (w.kind === 'kern' || w.kind === 'schacht') && len(w) > 0.5 && dev(w) > (0.2 * Math.PI) / 180 && dev(w) < (15 * Math.PI) / 180);
  if (!skewed.length) return drawing as DrawPiece[];
  // Kernmitte: Mittel der Kernwand-Enden
  const ce = kern.flatMap((w) => [w.a, w.b]);
  const C = { x: ce.reduce((t, p) => t + p.x, 0) / ce.length, y: ce.reduce((t, p) => t + p.y, 0) / ce.length };
  const faces = skewed.map((w) => {
    const L = len(w), u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    let n = { x: -u.y, y: u.x };
    if ((C.x - w.a.x) * n.x + (C.y - w.a.y) * n.y < 0) n = { x: -n.x, y: -n.y };
    // gezeichnete Stärke (Schacht: wie die Zeichnung des Generators, sonst die des Bauteils)
    const pc = drawing.find((d) => d.s === 'wallCore' && d.e === w.id && d.p && d.p.length >= 4);
    const half = pc ? Math.min(...pc.p!.map((q, i) => Math.hypot(pc.p![(i + 1) % pc.p!.length]!.x - q.x, pc.p![(i + 1) % pc.p!.length]!.y - q.y)).filter((x) => x > 0.05)) / 2 : w.t / 2;
    return { o: { x: w.a.x + n.x * half, y: w.a.y + n.y * half }, u, n, L };
  });
  const lineX = (p: XY, d: XY, q: XY, e: XY): XY | null => {
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
    return { x: p.x + d.x * t, y: p.y + d.y * t };
  };
  let changed = false;
  const out = drawing.map((d) => {
    if (d.k !== 'poly' || (d.s !== 'core' && d.s !== 'shaft') || !d.p || d.p.length < 4) return d;
    let P = d.p.map((q) => ({ x: q.x, y: q.y }));
    let moved = false;
    for (const f of faces) {
      const n = P.length;
      for (let i = 0; i < n; i++) {
        const a = P[i]!, b = P[(i + 1) % n]!;
        const el = Math.hypot(b.x - a.x, b.y - a.y);
        if (el < 0.3) continue;
        const eu = { x: (b.x - a.x) / el, y: (b.y - a.y) / el };
        if (Math.abs(eu.x * f.u.y - eu.y * f.u.x) > 0.14) continue;
        const da = (a.x - f.o.x) * f.n.x + (a.y - f.o.y) * f.n.y, db = (b.x - f.o.x) * f.n.x + (b.y - f.o.y) * f.n.y;
        if (!(da > 0.01 || db > 0.01) || da > 0.6 || db > 0.6 || da < -0.3 || db < -0.3) continue;
        const sa = (a.x - f.o.x) * f.u.x + (a.y - f.o.y) * f.u.y, sb = (b.x - f.o.x) * f.u.x + (b.y - f.o.y) * f.u.y;
        if (Math.max(sa, sb) < -0.3 || Math.min(sa, sb) > f.L + 0.3) continue;
        const p0 = P[(i - 1 + n) % n]!, p3 = P[(i + 2) % n]!;
        const d0 = { x: a.x - p0.x, y: a.y - p0.y }, d3 = { x: b.x - p3.x, y: b.y - p3.y };
        if (Math.abs(d0.x * f.u.y - d0.y * f.u.x) < 0.5 * Math.hypot(d0.x, d0.y) || Math.abs(d3.x * f.u.y - d3.y * f.u.x) < 0.5 * Math.hypot(d3.x, d3.y)) continue;
        const na = lineX(p0, d0, f.o, f.u), nb = lineX(p3, d3, f.o, f.u);
        if (!na || !nb || Math.hypot(na.x - a.x, na.y - a.y) > 0.7 || Math.hypot(nb.x - b.x, nb.y - b.y) > 0.7) continue;
        P = P.map((q, k) => (k === i ? na : k === (i + 1) % n ? nb : q));
        moved = true;
      }
      // übrige Ecken knapp vor der Wand (Podest: schräge Kante von der Treppenecke zur Kernecke) rechtwinklig auf die Wand
      const dOf = (q: XY): number => (q.x - f.o.x) * f.n.x + (q.y - f.o.y) * f.n.y;
      const sOf = (q: XY): number => (q.x - f.o.x) * f.u.x + (q.y - f.o.y) * f.u.y;
      const near = P.filter((q) => dOf(q) > -0.3 && dOf(q) < 0.6 && sOf(q) > -0.3 && sOf(q) < f.L + 0.3);
      if (near.length >= 2 && near.some((q) => dOf(q) > 0.01)) {
        P = P.map((q) => (near.includes(q) ? { x: f.o.x + f.u.x * sOf(q), y: f.o.y + f.u.y * sOf(q) } : q));
        // doppelte Punkte entfernen
        P = P.filter((q, k) => Math.hypot(q.x - P[(k + 1) % P.length]!.x, q.y - P[(k + 1) % P.length]!.y) > 0.005);
        moved = true;
      }
    }
    if (!moved) return d;
    changed = true;
    return { ...d, p: P };
  });
  return changed ? out : (drawing as DrawPiece[]);
}
/** konvexe Hülle (gegen den Uhrzeigersinn) */
function convexHull(ps: readonly XY[]): XY[] {
  const p = [...ps].sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o: XY, a: XY, b: XY): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: XY[] = [], hi: XY[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 1e-9) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (hi.length >= 2 && cr(hi[hi.length - 2]!, hi[hi.length - 1]!, q) <= 1e-9) hi.pop(); hi.push(q); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)].map((q) => ({ x: q.x, y: q.y }));
}
/**
 * Durchlaufende Wandlinien wieder gerade (Stufe 3): fluchtende Wände, die sich im rechtwinkligen Modell einen Knoten teilen, knickt die
 * Gelenkabbildung dort um einige Grad, wenn ihre Enden in verschiedenen Lagen liegen (Haus 2 Neustadt: Dielenwand w36/w37 um 3°). Der
 * Editor kann eine solche Linie nicht verschieben (kein Spielraum am fast fluchtenden Anschluss). Die inneren Knoten der Linie rücken
 * auf die Gerade durch ihre beiden äußeren Enden – nur, solange keiner weiter als STRAIGHT_MAX_M wandert (ein echter Knick zwischen
 * Gelenk und zweitem Schenkel bleibt). Andere Wände an diesen Knoten gehen mit. Nur Innenwände.
 */
function straightenLines(old: readonly Seg2[], cur: { a: XY; b: XY }[], kinds: readonly ModelWallKind[]): void {
  const same = (p: XY, q: XY): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 0.005;
  const n = old.length;
  const parent = old.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const x = old[i]!, y = old[j]!;
    // Außenwände gehen starr mit ihrer Fassade. Kern-, Schacht- und Trennwände dürfen in einer Linie liegen – die Ecken eines Kerns
    // bleiben dabei fest (siehe unten)
    if (x.virt || y.virt || !STRAIGHT_KINDS.has(kinds[i]!) || !STRAIGHT_KINDS.has(kinds[j]!)) continue;
    const dx = unit2(x.a, x.b), dy = unit2(y.a, y.b);
    if (Math.abs(cross2(dx, dy)) > 1e-3) continue;
    if (!(same(x.a, y.a) || same(x.a, y.b) || same(x.b, y.a) || same(x.b, y.b))) continue;
    if (Math.abs(cross2(dx, { x: y.a.x - x.a.x, y: y.a.y - x.a.y })) > 0.005) continue;
    parent[find(i)] = find(j);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) if (!old[i]!.virt) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  const moves: { from: XY; to: XY }[] = [];
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const d = unit2(old[ids[0]!]!.a, old[ids[0]!]!.b);
    const ends = ids.flatMap((i) => (['a', 'b'] as const).map((e) => ({ i, e, s: d.x * old[i]![e].x + d.y * old[i]![e].y })));
    const lo = ends.reduce((m, x) => (x.s < m.s ? x : m)), hi = ends.reduce((m, x) => (x.s > m.s ? x : m));
    const A = cur[lo.i]![lo.e], Bq = cur[hi.i]![hi.e];
    const dn = unit2(A, Bq);
    const inner = ends.filter((x) => x.s > lo.s + 0.005 && x.s < hi.s - 0.005);
    const onLine = inner.map((x) => {
      const q = cur[x.i]![x.e];
      const t = (q.x - A.x) * dn.x + (q.y - A.y) * dn.y;
      return { x, to: { x: A.x + dn.x * t, y: A.y + dn.y * t }, from: old[x.i]![x.e] };
    });
    if (onLine.some((o) => { const q = cur[o.x.i]![o.x.e]; return Math.hypot(q.x - o.to.x, q.y - o.to.y) > STRAIGHT_MAX_M; })) continue;
    // Linie mit Kern-, Schacht- oder Trennwand (Nutzer 11.12.2026: „Vor- und Rücksprünge“, obere Kernwand am Eckkern knickte um 14 cm
    // am Anschluss der Schachtwand): eine Kernecke – dort endet eine quer stehende Kernwand – bleibt, wo der Kern sie hinlegt
    if (ids.some((i) => kinds[i] !== 'innen')) {
      const corner = (q: XY): boolean => old.some((w, k) => kinds[k] === 'kern' && !w.virt && Math.abs(cross2(d, unit2(w.a, w.b))) > 0.3 && (same(w.a, q) || same(w.b, q)));
      if (onLine.some((o) => corner(o.from) && Math.hypot(cur[o.x.i]![o.x.e].x - o.to.x, cur[o.x.i]![o.x.e].y - o.to.y) > 0.02)) continue;
    }
    for (const o of onLine) moves.push({ from: o.from, to: o.to });
  }
  if (!moves.length) return;
  for (let i = 0; i < n; i++) for (const e of ['a', 'b'] as const) {
    const m = moves.find((x) => same(x.from, old[i]![e]));
    if (m) cur[i]![e] = { ...m.to };
  }
}
/**
 * Kernwände rechtwinklig (Nutzer 12.12.2026: „Die Rückseite des Kerns am Treppenpodest und Schacht dürfen schräg sein, alle anderen
 * Wände der Kerne immer rechtwinklig“): eine Kernwand, die an einer Ecke mit einer starr gedrehten Kernwand hängt, aber selbst um
 * einige Zehntelgrad abweicht (ihr anderes Ende liegt an der schrägen Rückwand und folgt dem Gelenk), wird um diese Ecke exakt
 * rechtwinklig gestellt. Ihr freies Ende rutscht dabei auf der Wand, an der es endet (die Rückwand bleibt schräg); weiter als
 * SQUARE_MAX_M wandert es nie.
 */
function squareCoreWalls(old: readonly Seg2[], cur: { a: XY; b: XY }[], kinds: readonly ModelWallKind[]): void {
  const same = (p: XY, q: XY): boolean => Math.hypot(p.x - q.x, p.y - q.y) < 0.005;
  const ids = old.map((_, i) => i).filter((i) => kinds[i] === 'kern' && !old[i]!.virt);
  if (ids.length < 2) return;
  const ang = (s: { a: XY; b: XY }): number => Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
  const wrap = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x));
  // Drehung jeder Kernwand durch das Rückdrehen; zusammenhängende Kernwände (gemeinsame Ecken) bilden einen Kern
  const th = new Map(ids.map((i) => [i, wrap(ang(cur[i]!) - ang(old[i]!))]));
  const parent = new Map(ids.map((i) => [i, i]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i)!));
  for (const i of ids) for (const j of ids) {
    if (j <= i) continue;
    const x = old[i]!, y = old[j]!;
    if (same(x.a, y.a) || same(x.a, y.b) || same(x.b, y.a) || same(x.b, y.b)) parent.set(find(i), find(j));
  }
  const L = (i: number): number => Math.hypot(old[i]!.b.x - old[i]!.a.x, old[i]!.b.y - old[i]!.a.y);
  const MIN = (0.02 * Math.PI) / 180, MAX = (3 * Math.PI) / 180, EQ = (0.01 * Math.PI) / 180;
  const groups = new Map<number, number[]>();
  for (const i of ids) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  for (const g of groups.values()) {
    // Kerndrehung: die Drehung, die die größte Wandlänge gemeinsam hat (starr gedrehte Kernwände)
    let tc = 0, best = -1;
    for (const i of g) {
      const w = g.filter((j) => Math.abs(wrap(th.get(j)! - th.get(i)!)) < EQ).reduce((t, j) => t + L(j), 0);
      if (w > best) { best = w; tc = th.get(i)!; }
    }
    const rigidAt = (q: XY, not: number): boolean => g.some((j) => j !== not && Math.abs(wrap(th.get(j)! - tc)) < EQ && (same(old[j]!.a, q) || same(old[j]!.b, q)));
    for (const i of g) {
      const e = Math.abs(wrap(th.get(i)! - tc));
      if (e < MIN || e > MAX) continue;
      for (const end of ['a', 'b'] as const) {
        const other = end === 'a' ? 'b' : 'a';
        if (!rigidAt(old[i]![end], i) || rigidAt(old[i]![other], i)) continue;
        const od = unit2(old[i]![end], old[i]![other]);
        const td = { x: od.x * Math.cos(tc) - od.y * Math.sin(tc), y: od.x * Math.sin(tc) + od.y * Math.cos(tc) };
        const A = cur[i]![end];
        const freeOld = old[i]![other];
        const len = Math.hypot(cur[i]![other].x - A.x, cur[i]![other].y - A.y);
        // freies Ende: auf der Wand, an der es endet (nicht fluchtend), sonst auf gleicher Länge
        let q: XY | null = null;
        for (let k = 0; k < old.length && !q; k++) {
          if (k === i || old[k]!.virt || !(same(old[k]!.a, freeOld) || same(old[k]!.b, freeOld))) continue;
          const kd = unit2(cur[k]!.a, cur[k]!.b);
          if (Math.abs(cross2(kd, td)) < 0.3) continue;
          q = lineX2(A, td, cur[k]!.a, kd);
        }
        q ??= { x: A.x + td.x * len, y: A.y + td.y * len };
        const from = cur[i]![other];
        if (Math.hypot(q.x - from.x, q.y - from.y) > SQUARE_MAX_M) continue;
        for (let k = 0; k < old.length; k++) for (const ee of ['a', 'b'] as const) if (same(old[k]![ee], freeOld)) cur[k]![ee] = { ...q };
        break;
      }
    }
  }
}
const SQUARE_MAX_M = 0.25;

/** Wandarten, die straightenLines in eine Linie legt (Außenwände nie) */
const STRAIGHT_KINDS: ReadonlySet<ModelWallKind> = new Set<ModelWallKind>(['innen', 'kern', 'schacht', 'trenn']);
/** größte Verschiebung eines inneren Knotens beim Geraderichten einer Wandlinie (straightenLines) */
const STRAIGHT_MAX_M = 0.25;
/** größter Weg, um den ein T-Stoß nach dem Rückdrehen wieder an seine Wand rückt (Gelenk: bis etwa Tiefe · tan Δ) */
const SNAP_T_M = 1.5;
const isXY = (q: unknown): q is XY => !!q && typeof (q as XY).x === 'number' && typeof (q as XY).y === 'number';

/** die Teile einer platzierten Variante, an denen das Modell dem Rückdrehen folgt */
export interface SkewedVariantLike {
  walls: { a: XY; b: XY }[];
  doors: { a: XY; b: XY }[];
  windows: { a: XY; b: XY }[];
  drawing?: { s: string; k: string; p: XY[]; e?: string; art?: string }[];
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
  const clipped: { w: ModelWallDTO; oa: XY; ob: XY }[] = [];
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
    if (!hit) clipped.push({ w, oa, ob });
    else segOf.set(w.id, hit);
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
  // an der Gebäudefuge gekürzte Wände (clipModelAtParty): Teilstück einer Wand des Plans – parallel, innerhalb ihres Körpers. Sie gehen
  // starr mit dem nächstgelegenen Ende dieser Wand
  for (const { w, oa, ob } of clipped) {
    let hit: Seg | null = null;
    for (let i = 0; i < before.walls.length && !hit; i++) {
      if (used.has(i)) continue;
      const x = before.walls[i]!, y = after.walls[i]!;
      const ex = unit2(x.a, x.b), ew = unit2(oa, ob);
      if (Math.abs(cross2(ex, ew)) > 0.01) continue;
      const L = d2(x.a, x.b);
      const th = (x as { thicknessM?: number }).thicknessM ?? 0.5;
      const inBody = (q: XY): boolean => {
        const s = (q.x - x.a.x) * ex.x + (q.y - x.a.y) * ex.y, c = Math.abs(cross2(ex, { x: q.x - x.a.x, y: q.y - x.a.y }));
        return s > -TOL && s < L + TOL && c <= th / 2 + TOL;
      };
      if (!inBody(oa) || !inBody(ob)) continue;
      used.add(i);
      const near = (q: XY): XY => {
        // starr mit dem näheren Ende der Wand des Plans
        const fromA = d2(q, x.a) <= d2(q, x.b);
        const sg = fromA ? { oa: x.a, ob: x.b, na: y.a, nb: y.b } : { oa: x.b, ob: x.a, na: y.b, nb: y.a };
        return withSeg(sg, q);
      };
      hit = { oa, ob, na: near(oa), nb: near(ob) };
    }
    if (!hit) return null;
    segOf.set(w.id, hit);
  }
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
  closeVirtualEnds(md, walls);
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
  const edgeDist = (q: XY, ring: readonly XY[]): number => {
    let m = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) m = Math.min(m, segDist2(q, ring[j]!, ring[i]!));
    return m;
  };
  const deepPoint = (ring: readonly XY[], fallback: XY): XY => {
    let best = fallback, bd = -1;
    const n = ring.length;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        for (const t of [0.25, 0.5, 0.75]) {
          const q = { x: ring[i]!.x + (ring[j]!.x - ring[i]!.x) * t, y: ring[i]!.y + (ring[j]!.y - ring[i]!.y) * t };
          if (!inside(q, ring)) continue;
          const d = edgeDist(q, ring);
          if (d > bd) { bd = d; best = q; }
        }
    return best;
  };
  // Abstand zum nächsten Wandkörper (negativ: im Wandkörper). Der Raumpunkt im Wandkörper gilt als offener Raum (Fünfeck schief
  // 15.12.2026: schmale Diele am Knick, ihr Schwerpunkt lag nach dem Setzen in der Innenwand)
  // die Wände sind schon im Einheitsrahmen (gebäudelokal, m)
  const bodies = walls.filter((w) => w.thickness > 0).map((w) => ({ a: { x: w.a[0], y: w.a[1] }, b: { x: w.b[0], y: w.b[1] }, h: w.thickness / 2 }));
  const clear = (q: XY): number => bodies.reduce((m, w) => Math.min(m, segDist2(q, w.a, w.b) - w.h), Infinity);
  const clearPoint = (ring: readonly XY[], fallback: XY): XY => {
    const xs = ring.map((q) => q.x), ys = ring.map((q) => q.y);
    let best = fallback, bd = clear(fallback);
    for (let x = Math.min(...xs) + 0.05; x < Math.max(...xs); x += 0.1)
      for (let y = Math.min(...ys) + 0.05; y < Math.max(...ys); y += 0.1) {
        const q = { x, y };
        if (!inside(q, ring)) continue;
        const d = Math.min(clear(q), edgeDist(q, ring));
        if (d > bd) (bd = d), (best = q);
      }
    return best;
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
    if (!pr) {
      // ohne Raumumriss: der mitgeführte Punkt; liegt er in einem Wandkörper, der nächste freie Punkt daneben (Fünfeck schief: Diele
      // am Knick, ihr Punkt lag nach dem Setzen in der Innenwand)
      let q = freePoint(at);
      if (clear(q) <= 0.03) {
        let bq = q, bd = clear(q);
        for (let r0 = 0.1; r0 <= 0.6 && bd <= 0.05; r0 += 0.1)
          for (let k = 0; k < 16; k++) {
            const c = { x: q.x + r0 * Math.cos((k * Math.PI) / 8), y: q.y + r0 * Math.sin((k * Math.PI) / 8) };
            const d = clear(c);
            if (d > bd) (bd = d), (bq = c);
          }
        q = bq;
      }
      return { ...r, at: P(q) };
    }
    const cb = cen(pr.b), ca = cen(pr.a);
    const moved = { x: at.x + ca.x - cb.x, y: at.y + ca.y - cb.y };
    // Schwerpunkt eines L-förmigen Raums liegt in der Kerbe (Nutzer 12.12.2026: Diele um die Kernecke – der Punkt lag im Kern, das
    // Modell galt als offen): dann der Punkt im Raum mit dem größten Abstand zum Rand
    const q0 = inside(moved, pr.a) ? moved : inside(ca, pr.a) ? ca : deepPoint(pr.a, ca);
    let at1 = clear(q0) > 0.03 ? q0 : clearPoint(pr.a, q0);
    // liegt er weiterhin in einem Wandkörper: senkrecht heraus auf die Seite des Raumschwerpunkts (sonst die andere)
    if (clear(at1) <= 0.03) {
      const w = bodies.find((x) => segDist2(at1, x.a, x.b) < x.h + 0.03);
      if (w) {
        const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
        const n = { x: -(w.b.y - w.a.y) / L, y: (w.b.x - w.a.x) / L };
        const sd = (q: XY): number => (q.x - w.a.x) * n.x + (q.y - w.a.y) * n.y;
        const side = sd(ca) >= sd(at1) ? 1 : -1;
        for (const sg of [side, -side]) {
          const q = { x: at1.x + n.x * (sg * (w.h + 0.2) - sd(at1)), y: at1.y + n.y * (sg * (w.h + 0.2) - sd(at1)) };
          if (clear(q) > 0.05) { at1 = q; break; }
        }
      }
    }
    return { ...r, at: P(at1), areaM2: r3(r.areaM2 + pr.dA) };
  });

  const out: FloorPlanModelDTO = {
    frame: { o: { x: 0, y: 0 }, ox: { x: FRAME_BASE_MM / 1000, y: 0 }, oy: { x: 0, y: FRAME_BASE_MM / 1000 } },
    walls, doors, windows, ...(openings ? { openings } : {}), furniture, balconies, rooms,
  };
  // Wandenden, die in der rechtwinkligen Fassung an einer Wand lagen und nach dem Setzen knapp davor oder dahinter enden (Fünfeck Ø 34
  // 16.12.2026: virtuelle Wand Diele/Flur 1,5 cm vor der Außenwand – die Flächen liefen ineinander), längs ihrer Richtung wieder anlegen
  if (modelClosureIssues(out, md).length) reattachEnds(out, md);
  // zwei Raumpunkte in einer Fläche, daneben eine Fläche ohne Raum (Fünfeck Ø 34 16.12.2026: Punkt des Flurs lag nach dem Setzen in der
  // Diele, die Fläche zwischen den Trennwänden blieb leer): den Punkt in die leere Fläche
  if (modelClosureIssues(out, md).length) refillFaces(out);
  // Dok. 56 G3: das zurückgedrehte Modell muss geschlossen sein (Lochprüfung auf dem Modell). Sonst bleibt es im rechtwinkligen Rahmen
  // (nicht bearbeitbar, der Plan wird aus der Zeichnung gezeigt)
  if (modelClosureIssues(out, md).length) return null;
  // Vorsatzschalen: die Keile der Zeichnung als Bauteil – an der nächsten Wand, im Raum der Fläche, in der sie liegen
  const fi = faceIndex(out, 0.005);
  const faceRoom = new Map<number, string>();
  // nach reattachEnds/refillFaces gelten Wände und Raumpunkte von out
  for (const r of out.rooms) { const f = fi.find({ x: r.at[0], y: r.at[1] }); if (f >= 0 && !faceRoom.has(f)) faceRoom.set(f, r.id); }
  const linings: ModelLiningDTO[] = [];
  for (const d of after.drawing ?? []) {
    if (d.art !== 'vorsatz' || d.p.length < 3) continue;
    const c = cen(d.p);
    let wid: string | null = null, bd = Infinity;
    for (const w of out.walls) {
      if (!(w.thickness > 0)) continue;
      const dd = segDist2(c, { x: w.a[0], y: w.a[1] }, { x: w.b[0], y: w.b[1] }) - w.thickness / 2;
      if (dd < bd) { bd = dd; wid = w.id; }
    }
    const area = Math.abs(d.p.reduce((t, q, i) => t + q.x * d.p[(i + 1) % d.p.length]!.y - d.p[(i + 1) % d.p.length]!.x * q.y, 0)) / 2;
    // Raum: Fläche um den Schwerpunkt bzw. (schmaler Keil, Schwerpunkt im Wandkörper) um einen Punkt zwischen Schwerpunkt und Ecke
    let roomId: string | null = null;
    for (const q of [c, ...d.p.map((x) => ({ x: (x.x + c.x) / 2, y: (x.y + c.y) / 2 }))]) {
      const f = fi.find(q);
      if (f >= 0 && faceRoom.has(f)) { roomId = faceRoom.get(f)!; break; }
    }
    linings.push({ id: `v${linings.length + 1}`, wallId: wid, roomId, poly: d.p.map(P), areaM2: r3(area) });
  }
  // Flächen aus dem Modell (Fläche zwischen den Wandkörpern, ohne Vorsatzschalen): Ausgleichsräume ergeben sich aus den Wänden
  out.rooms = out.rooms.map((r) => {
    const f = fi.find({ x: r.at[0], y: r.at[1] });
    // Erschließung (Podest und Stichflur in einer Fläche) behält ihre Fläche
    if (f < 0 || r.unitId === null) return r;
    const lin = linings.filter((l) => l.roomId === r.id).reduce((t, l) => t + fi.overlapM2(f, l.poly.map(([x, y]) => ({ x, y }))), 0);
    return { ...r, areaM2: r3(fi.areaM2(f) - lin) };
  });
  if (linings.length) out.linings = linings;
  return out;
}

/** Rahmen umkehren: gebäudelokaler Punkt → lokaler Modellpunkt (m) */
function buildingToModel(frame: FloorPlanModelDTO['frame'], q: XY): ModelPt {
  const s = 1000 / FRAME_BASE_MM;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - vx * uy || 1;
  const dx = q.x - frame.o.x, dy = q.y - frame.o.y;
  return [r3((dx * vy - vx * dy) / det), r3((ux * dy - dx * uy) / det)];
}

/**
 * Bauteilmodell durch eine Abbildung des Gebäuderahmens schicken, die Linien längs und quer zur Achse gerade lässt (Gelenk-Scherung
 * engine mitreWarp, Nutzer 13.12.2026: an schrägen Fugen blieb das Modell rechteckig – die App zeichnete die Wände rechtwinklig, die
 * Räume schräg, Flügel eines Verbunds überlappten an der Fuge). Wände: Achsenpunkte; Türen, Fenster, Öffnungen: Mitte abgebildet und
 * auf die neue Achse gelegt; Möbel und Freisitze: Rückseitenmitte abgebildet, Drehung um die der Bezugswand (Möbel ohne Bezugswand bleiben); Räume: Punkt im Raum.
 * Der Rahmen bleibt (lokale Koordinaten werden neu berechnet). Nettoflächen bleiben (die Scherung erhält sie).
 */
export function warpModel(md: FloorPlanModelDTO, f: (p: PtM) => PtM): FloorPlanModelDTO {
  const fr = md.frame;
  const W = (q: ModelPt): ModelPt => buildingToModel(fr, f(modelToBuilding(fr, q)));
  const walls = new Map(md.walls.map((w) => [w.id, w]));
  const nw = new Map(md.walls.map((w) => [w.id, { ...w, a: W(w.a), b: W(w.b) }]));
  const axis = (w: { a: ModelPt; b: ModelPt }) => {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
    const l = Math.hypot(dx, dy) || 1;
    return { l, d: [dx / l, dy / l] as const, n: [-dy / l, dx / l] as const };
  };
  /** Lage t (m ab a) und Abstand off (links positiv) an der Wand id → neue Lage und Abstand, Drehung der Wand (Grad) */
  const along = (id: string | null, t: number, off: number): { t: number; offset: number; rot: number } | null => {
    const w0 = id ? walls.get(id) : undefined;
    const w1 = id ? nw.get(id) : undefined;
    if (!w0 || !w1) return null;
    const A0 = axis(w0);
    const A1 = axis(w1);
    const q = W([w0.a[0] + A0.d[0] * t + A0.n[0] * off, w0.a[1] + A0.d[1] * t + A0.n[1] * off]);
    const dx = q[0] - w1.a[0], dy = q[1] - w1.a[1];
    const rot = ((Math.atan2(A1.d[1], A1.d[0]) - Math.atan2(A0.d[1], A0.d[0])) * 180) / Math.PI;
    return { t: r3(dx * A1.d[0] + dy * A1.d[1]), offset: r3(dx * A1.n[0] + dy * A1.n[1]), rot };
  };
  const onWall = <T extends { wallId: string; t: number }>(o: T): T => {
    const a = along(o.wallId, o.t, 0);
    return a ? { ...o, t: a.t } : o;
  };
  const out: FloorPlanModelDTO = {
    ...md,
    walls: md.walls.map((w) => nw.get(w.id)!),
    doors: md.doors.map(onWall),
    windows: md.windows.map(onWall),
    ...(md.openings ? { openings: md.openings.map(onWall) } : {}),
    furniture: md.furniture.map((x) => {
      const a = along(x.refWallId, x.t, x.offset);
      return a ? { ...x, t: a.t, offset: a.offset, rotation: r3(x.rotation + a.rot) } : x;
    }),
    balconies: md.balconies.map((x) => {
      const a = along(x.facadeWallId, x.t, x.offset);
      return a ? { ...x, t: a.t, offset: a.offset } : x;
    }),
    rooms: md.rooms.map((r) => ({ ...r, at: W(r.at) })),
  };
  if (md.linings) out.linings = md.linings.map((l) => ({ ...l, poly: l.poly.map(W) }));
  return out;
}

/**
 * Eine Wand (Achse A–B, Stärke t, gebäudelokal) an den Gebäudefugen kürzen wie die Zeichnung (clipAtParty): längs der Fuge bleibt der
 * Teil diesseits (Achse in der Mitte des Rests, Stärke = Rest), quer zur Fuge endet die Achse auf ihr. Behalten wird (q − p)·n ≤ 0.
 */
export function clipWallAtParty(A0: XY, B0: XY, t0: number, cuts: readonly { p: XY; n: XY }[]): { a: XY; b: XY; t: number } {
  let A = A0, Bq = B0, t = t0;
  for (const c of cuts) {
    const f = (q: XY): number => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
    const fa = f(A), fb = f(Bq), h = t / 2;
    if (Math.max(fa, fb) + h <= 1e-4) continue; // ganz diesseits
    const e = unit2(A, Bq);
    if (Math.abs(e.x * c.n.x + e.y * c.n.y) < 0.2) {
      // längs der Fuge: Rest [f − h, min(f + h, 0)] je Ende
      const rest = (fq: number): [number, number] => [fq - h, Math.min(fq + h, 0)];
      const [la, ha] = rest(fa), [lb, hb] = rest(fb);
      if (ha - la < 0.005 || hb - lb < 0.005) continue; // (fast) ganz jenseits: unverändert lassen
      const sa = (la + ha) / 2 - fa, sb = (lb + hb) / 2 - fb;
      A = { x: A.x + c.n.x * sa, y: A.y + c.n.y * sa };
      Bq = { x: Bq.x + c.n.x * sb, y: Bq.y + c.n.y * sb };
      t = (ha - la + hb - lb) / 2;
    } else if (fa > 1e-4 && fb < 0) {
      A = { x: A.x + (Bq.x - A.x) * (fa / (fa - fb)), y: A.y + (Bq.y - A.y) * (fa / (fa - fb)) };
    } else if (fb > 1e-4 && fa < 0) {
      Bq = { x: Bq.x + (A.x - Bq.x) * (fb / (fb - fa)), y: Bq.y + (A.y - Bq.y) * (fb / (fb - fa)) };
    }
  }
  return { a: A, b: Bq, t };
}

/**
 * Haustrennwand (clipAtParty, Dok. 56 G3): die Zeichnung endet an der Gebäudefuge, Wände jenseits davon sind abgeschnitten. Das Modell
 * folgt: Wände längs der Fuge behalten nur den Teil diesseits (Stärke und Achse wie gezeichnet, Achse in der Mitte des Rests), Wände quer
 * zur Fuge enden auf ihr. Türen, Fenster, Öffnungen, Möbel und Balkone behalten ihre Lage (neu auf die geänderte Achse bezogen).
 * `cuts`: gebäudelokal, behalten wird (q − p)·n ≤ 0.
 */
export function clipModelAtParty(md: FloorPlanModelDTO, cuts: readonly { p: XY; n: XY }[]): FloorPlanModelDTO {
  const toB = (q: ModelPt): XY => modelToBuilding(md.frame, q);
  const changed = new Map<string, { a: XY; b: XY }>();
  const walls = md.walls.map((w) => {
    if (!(w.thickness > 0)) return w;
    const { a: A, b: Bq, t } = clipWallAtParty(toB(w.a), toB(w.b), w.thickness, cuts);
    const a = buildingToModel(md.frame, A), b = buildingToModel(md.frame, Bq), th = r3(t);
    if (a[0] === w.a[0] && a[1] === w.a[1] && b[0] === w.b[0] && b[1] === w.b[1] && th === w.thickness) return w;
    changed.set(w.id, { a: toB(w.a), b: toB(w.b) });
    return { ...w, a, b, thickness: th };
  });
  if (!changed.size) return md;
  const byId = new Map(walls.map((w) => [w.id, w]));
  /** Lage (t, offset) auf der alten Achse → auf der neuen */
  const re = (wallId: string | null, t: number, offset = 0): { t: number; offset: number } | null => {
    const old = wallId ? changed.get(wallId) : undefined;
    const nw = wallId ? byId.get(wallId) : undefined;
    if (!old || !nw) return null;
    const eo = unit2(old.a, old.b);
    const q = { x: old.a.x + eo.x * t - eo.y * offset, y: old.a.y + eo.y * t + eo.x * offset };
    const na = toB(nw.a), en = unit2(na, toB(nw.b));
    return { t: r3((q.x - na.x) * en.x + (q.y - na.y) * en.y), offset: r3((q.x - na.x) * -en.y + (q.y - na.y) * en.x) };
  };
  return {
    ...md,
    walls,
    doors: md.doors.map((d) => { const r = re(d.wallId, d.t); return r ? { ...d, t: r.t } : d; }),
    windows: md.windows.map((d) => { const r = re(d.wallId, d.t); return r ? { ...d, t: r.t } : d; }),
    ...(md.openings ? { openings: md.openings.map((d) => { const r = re(d.wallId, d.t); return r ? { ...d, t: r.t } : d; }) } : {}),
    furniture: md.furniture.map((f) => { const r = re(f.refWallId, f.t, f.offset); return r ? { ...f, ...r } : f; }),
    balconies: md.balconies.map((b) => { const r = re(b.facadeWallId, b.t, b.offset); return r ? { ...b, ...r } : b; }),
  };
}

// ── Geschlossenes Modell (Dok. 56 G3) ───────────────────────────────────────────────────────────────────────────────────────
type Seg2 = { a: XY; b: XY; t: number; virt: boolean };
const segDist2 = (q: XY, a: XY, b: XY): number => {
  const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ex + (q.y - a.y) * ey) / l2)) : 0;
  return Math.hypot(q.x - a.x - ex * t, q.y - a.y - ey * t);
};
const unit2 = (a: XY, b: XY): XY => {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};
const cross2 = (a: XY, b: XY): number => a.x * b.y - a.y * b.x;
/** Schnitt der Geraden p + s·d und q + t·e (null: parallel) */
const lineX2 = (p: XY, d: XY, q: XY, e: XY): XY | null => {
  const den = cross2(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const s = cross2({ x: q.x - p.x, y: q.y - p.y }, e) / den;
  return { x: p.x + d.x * s, y: p.y + d.y * s };
};
const segsOf = (md: FloorPlanModelDTO): Seg2[] => md.walls.map((w) => ({ a: modelToBuilding(md.frame, w.a), b: modelToBuilding(md.frame, w.b), t: w.thickness, virt: !(w.thickness > 0) }));

/**
 * Enden virtueller Wände nach dem Rückdrehen (rectifyModel) wieder an ihre Wand: im rechtwinkligen Modell (`ref`) liegt das Ende auf der
 * Achse oder Wandfläche einer quer laufenden Wand; danach liegt es auf dem Schnitt der eigenen (neuen) Geraden mit derselben Linie der
 * neuen Wand (Achse ± Versatz wie vorher). Schnitte weiter als 0,5 m vom bisherigen Ende bleiben unberücksichtigt.
 */
function closeVirtualEnds(ref: FloorPlanModelDTO, walls: ModelWallDTO[]): void {
  const old = segsOf(ref);
  const cur = (i: number): { a: XY; b: XY } => ({ a: { x: walls[i]!.a[0], y: walls[i]!.a[1] }, b: { x: walls[i]!.b[0], y: walls[i]!.b[1] } });
  walls.forEach((w, i) => {
    if (w.thickness > 0) return;
    const o = old[i]!;
    const od = unit2(o.a, o.b);
    const now = cur(i);
    const nd = unit2(now.a, now.b);
    const ends: Record<'a' | 'b', XY> = { a: now.a, b: now.b };
    for (const end of ['a', 'b'] as const) {
      const e = o[end];
      let best = -1, bk = Infinity;
      old.forEach((y, j) => {
        if (j === i || Math.abs(cross2(od, unit2(y.a, y.b))) < 0.3) return;
        const d = segDist2(e, y.a, y.b);
        if (d > y.t / 2 + 0.005) return;
        const k = (y.virt ? 1 : 0) * 10 + Math.abs(d - y.t / 2);
        if (k < bk) { bk = k; best = j; }
      });
      if (best < 0) continue;
      const y = old[best]!, yn = cur(best);
      const yd = unit2(y.a, y.b), ynd = unit2(yn.a, yn.b);
      const off = cross2(yd, { x: e.x - y.a.x, y: e.y - y.a.y });
      const q = lineX2(now[end], nd, { x: yn.a.x - ynd.y * off, y: yn.a.y + ynd.x * off }, ynd);
      if (q && Math.hypot(q.x - now[end].x, q.y - now[end].y) <= 0.5) ends[end] = q;
    }
    w.a = [r3(ends.a.x), r3(ends.a.y)];
    w.b = [r3(ends.b.x), r3(ends.b.y)];
  });
}

/**
 * Wandkörper (gebäudelokal, mm): Achse ± (Stärke/2 + tol), an den Enden um Stärke/2 + tol verlängert (Wände enden im Modell im
 * Achsschnitt; die Ecke zweier Wände ist erst mit dem verlängerten Kopf gefüllt); virtuelle Wände 2·tol breit
 */
function wallBodiesMm(md: FloorPlanModelDTO, tolM: number): { outer: Vec2[] }[] {
  const out: { outer: Vec2[] }[] = [];
  for (const s of segsOf(md)) {
    const L = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (L < 1e-6) continue;
    const e = unit2(s.a, s.b), n = { x: -e.y, y: e.x };
    const h = s.t / 2 + tolM;
    const p = (q: XY, k: number, m: number): Vec2 => ({ x: Math.round((q.x + e.x * k + n.x * m) * 1000), y: Math.round((q.y + e.y * k + n.y * m) * 1000) });
    out.push({ outer: [p(s.a, -h, -h), p(s.b, h, -h), p(s.b, h, h), p(s.a, -h, h)] });
  }
  return out;
}
const pipMm = (q: Vec2, ring: readonly Vec2[]): boolean => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
const ringAreaMm2 = (r: readonly Vec2[]): number => Math.abs(r.reduce((t, p, i) => t + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;

/**
 * Räume des Modells als Flächen zwischen den Wandkörpern (Dok. 56 G3): Vereinigung aller Wandkörper (Lücken bis 2·tol werden
 * überbrückt), jede Aussparung darin ist eine Fläche. Je Wohnungsraum die Fläche um seinen Punkt `at` (m², ohne die Toleranz) –
 * null, wenn der Punkt nicht in einer geschlossenen Fläche liegt (Loch zur Umgebung) oder in der Wand.
 */
export function modelRoomFaces(md: FloorPlanModelDTO, tolM = 0.005): Map<string, { face: number; areaM2: number } | null> {
  const fi = faceIndex(md, tolM);
  const out = new Map<string, { face: number; areaM2: number } | null>();
  for (const r of md.rooms) {
    const hi = fi.find(modelToBuilding(md.frame, r.at));
    out.set(r.id, hi < 0 ? null : { face: hi, areaM2: fi.areaM2(hi) });
  }
  return out;
}

/**
 * Umriss je Raum aus dem Modell: die Fläche zwischen den Wandkörpern um den Raumpunkt (gebäudelokal, m). Null, wenn der Punkt in
 * keiner geschlossenen Fläche liegt oder mehrere Räume dieselbe Fläche teilen.
 */
export function modelRoomRings(md: FloorPlanModelDTO, tolM = 0.005, prev?: (roomId: string, at: XY) => XY[] | null): Map<string, XY[] | null> {
  const q0 = new Map<string, XY>();
  const union = clipUnion(wallBodiesMm(md, tolM));
  const holes: Vec2[][] = union.flatMap((p) => p.holes ?? []);
  const areas = holes.map(ringAreaMm2);
  const hit = new Map<string, number>();
  const count = new Map<number, number>();
  for (const r of md.rooms) {
    const q = modelToBuilding(md.frame, r.at);
    const qm = { x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) };
    let hi = -1;
    holes.forEach((h, i) => { if (pipMm(qm, h) && (hi < 0 || areas[i]! < areas[hi]!)) hi = i; });
    hit.set(r.id, hi);
    q0.set(r.id, q);
    if (hi >= 0) count.set(hi, (count.get(hi) ?? 0) + 1);
  }
  const out = new Map<string, XY[] | null>();
  for (const r of md.rooms) {
    const hi = hit.get(r.id)!;
    if (hi < 0) { out.set(r.id, null); continue; }
    const grown = offsetPolygon({ outer: holes[hi]! }, Math.round(tolM * 1000));
    // mehrere Räume in einer Fläche (offener Übergang ohne Wand): der bisherige Umriss, auf die Fläche geschnitten
    if (count.get(hi) !== 1) {
      const old = prev?.(r.id, q0.get(r.id)!);
      if (!old || old.length < 3) { out.set(r.id, null); continue; }
      const pm = { outer: old.map((v) => ({ x: Math.round(v.x * 1000), y: Math.round(v.y * 1000) })) };
      const cut = grown.flatMap((g) => clipIntersection(g, pm)).reduce<Vec2[] | null>((b, g) => (!b || ringAreaMm2(g.outer) > ringAreaMm2(b) ? g.outer : b), null);
      out.set(r.id, cut && cut.length >= 3 ? cut.map((v) => ({ x: v.x / 1000, y: v.y / 1000 })) : null);
      continue;
    }
    const best = grown.reduce<Vec2[] | null>((b, g) => (!b || ringAreaMm2(g.outer) > ringAreaMm2(b) ? g.outer : b), null);
    out.set(r.id, best && best.length >= 3 ? best.map((v) => ({ x: v.x / 1000, y: v.y / 1000 })) : null);
  }
  return out;
}

/** Stärke der Kernwand im Bauteilmodell (Nutzer 12.12.2026: immer 25 cm, bei allen Typologien) */
export const MODEL_CORE_WALL_M = 0.25;

/**
 * Kernwände einfach und 25 cm stark (Nutzer 12.12.2026: „Kernwände immer nur 25 cm stark und ohne doppelte Wände. Bei allen
 * Typologien“). Liegt eine Kernwand Körper an Körper neben einer Außen- oder Trennwand (Kern am Rand des Abschnitts: der Abschnitt
 * bringt dort seine Randwand mit), bleibt eine der beiden: die Randwand wird zur Linie ohne Stärke, wenn Kernwände sie fast ganz
 * decken und keine Öffnung in ihr sitzt – sonst die Kernwand, wenn die Randwände sie decken. Das Modell muss geschlossen bleiben.
 */
export function singleCoreWalls(md: FloorPlanModelDTO): FloorPlanModelDTO {
  let cur: FloorPlanModelDTO = md.walls.some((w) => w.kind === 'kern' && w.thickness > 0 && Math.abs(w.thickness - MODEL_CORE_WALL_M) > 1e-6)
    ? { ...md, walls: md.walls.map((w) => (w.kind === 'kern' && w.thickness > 0 ? { ...w, thickness: MODEL_CORE_WALL_M } : w)) }
    : md;
  const base = modelClosureIssues(md).length;
  const used = new Set([...md.doors, ...md.windows, ...(md.openings ?? [])].map((o) => o.wallId));
  /** Länge von a, die b Körper an Körper deckt */
  /** Stück von a (Abstand vom Anfang, m), das b Körper an Körper deckt */
  const span = (a: ModelWallDTO, b: ModelWallDTO): [number, number] | null => {
    const vx = a.b[0] - a.a[0], vy = a.b[1] - a.a[1];
    const L = Math.hypot(vx, vy);
    if (L < 0.3) return null;
    const d = (p: ModelPt): [number, number] => [((p[0] - a.a[0]) * vy - (p[1] - a.a[1]) * vx) / L, ((p[0] - a.a[0]) * vx + (p[1] - a.a[1]) * vy) / L];
    const A = d(b.a), B = d(b.b);
    if (Math.abs(A[0] - B[0]) > 0.1 || Math.max(Math.abs(A[0]), Math.abs(B[0])) > (a.thickness + b.thickness) / 2 - 0.02) return null;
    const lo = Math.max(Math.min(A[1], B[1]), 0), hi = Math.min(Math.max(A[1], B[1]), L);
    return hi > lo ? [lo, hi] : null;
  };
  const cover = (a: ModelWallDTO, b: ModelWallDTO): number => {
    const sp = span(a, b);
    return sp ? sp[1] - sp[0] : 0;
  };
  /**
   * Randwand, die eine Kernwand nur auf einem Stück deckt (Nutzer 13.12.2026, Prüfstand gezeichneter Linien: Fugenabschnitt am
   * Knoten – die 10-cm-Fugenwand lief 2–2,8 m durch die 25-cm-Kernwand und stand bis 10 cm über sie hinaus): das gedeckte Stück wird
   * virtuell (Raumgrenze bleibt), die Reststücke bleiben Wand. Nur ohne Öffnungen in der Randwand.
   */
  const cutCovered = (w: ModelWallDTO, by: readonly ModelWallDTO[]): void => {
    const L = len(w);
    const iv = by.map((o) => span(w, o)).filter((x): x is [number, number] => !!x).sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const [lo, hi] of iv) {
      const last = merged[merged.length - 1];
      if (last && lo <= last[1] + 0.02) last[1] = Math.max(last[1], hi);
      else merged.push([lo, hi]);
    }
    if (!merged.length) return;
    const cuts: { lo: number; hi: number; covered: boolean }[] = [];
    let at = 0;
    for (const [lo, hi] of merged) {
      if (lo - at > 0.05) cuts.push({ lo: at, hi: lo, covered: false });
      cuts.push({ lo: Math.max(at, lo), hi, covered: true });
      at = hi;
    }
    if (L - at > 0.05) cuts.push({ lo: at, hi: L, covered: false });
    else cuts[cuts.length - 1]!.hi = L;
    if (cuts[0]!.lo > 0) cuts[0]!.lo = 0;
    let next = cur.walls.reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0);
    const P = (t: number): ModelPt => [r3(w.a[0] + ((w.b[0] - w.a[0]) * t) / L), r3(w.a[1] + ((w.b[1] - w.a[1]) * t) / L)];
    const pieces: ModelWallDTO[] = cuts.map((c, i) => ({
      ...w,
      id: i === 0 ? w.id : `w${++next}`,
      a: P(c.lo),
      b: P(c.hi),
      ...(c.covered ? { kind: 'virtuell' as const, thickness: 0 } : {}),
    }));
    const ids = pieces.map((x) => x.id);
    const out: FloorPlanModelDTO = {
      ...cur,
      walls: cur.walls.flatMap((x) => (x.id === w.id ? pieces : [x])),
      rooms: cur.rooms.map((r) => (r.wallIds.includes(w.id) ? { ...r, wallIds: [...r.wallIds.filter((x) => x !== w.id), ...ids] } : r)),
    };
    if (modelClosureIssues(out).length <= base) cur = out;
  };
  const len = (w: ModelWallDTO): number => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  const drop = (id: string): void => {
    const next: FloorPlanModelDTO = { ...cur, walls: cur.walls.map((w) => (w.id === id ? { ...w, kind: 'virtuell' as const, thickness: 0 } : w)) };
    if (modelClosureIssues(next).length <= base) cur = next;
  };
  for (const pass of ['rand', 'kern'] as const) {
    const kern = cur.walls.filter((w) => w.kind === 'kern' && w.thickness > 0);
    const rand = cur.walls.filter((w) => (w.kind === 'aussen' || w.kind === 'trenn') && w.thickness > 0);
    for (const w of pass === 'rand' ? rand : kern) {
      const others = (pass === 'rand' ? kern : rand.filter((o) => o.thickness >= 0.2)).filter((o) => cur.walls.some((x) => x.id === o.id && x.thickness > 0));
      const c = others.reduce((t, o) => t + cover(w, o), 0);
      if (pass === 'rand' && c > 0.3 && c < 0.8 * len(w) && !used.has(w.id)) {
        cutCovered(w, others);
        continue;
      }
      if (!(c > 0.3 && c >= 0.8 * len(w))) continue;
      if (!used.has(w.id)) { drop(w.id); continue; }
      if (pass !== 'kern') continue;
      // Kernwand mit Wohnungstür neben einer durchlaufenden Randwand: die Tür sitzt danach in der Randwand; die wird zur Kernwand,
      // sofern sie keine Fenster trägt (sonst ist sie Fassade und bleibt)
      const L = len(w) || 1;
      const home = <O extends { wallId: string; t: number; width: number }>(o: O): O | null => {
        if (o.wallId !== w.id) return o;
        const c0: ModelPt = [w.a[0] + ((w.b[0] - w.a[0]) * o.t) / L, w.a[1] + ((w.b[1] - w.a[1]) * o.t) / L];
        for (const r of others) {
          const rl = len(r) || 1;
          const t = ((c0[0] - r.a[0]) * (r.b[0] - r.a[0]) + (c0[1] - r.a[1]) * (r.b[1] - r.a[1])) / rl;
          const off = Math.abs((c0[0] - r.a[0]) * (r.b[1] - r.a[1]) - (c0[1] - r.a[1]) * (r.b[0] - r.a[0])) / rl;
          if (off < 0.4 && t - o.width / 2 > 0.05 && t + o.width / 2 < rl - 0.05) return { ...o, wallId: r.id, t: r3(t) };
        }
        return null;
      };
      const doors = cur.doors.map(home), windows = cur.windows.map(home);
      if ((cur.openings ?? []).some((o) => o.wallId === w.id) || !doors.every(Boolean) || !windows.every(Boolean)) continue;
      const next: FloorPlanModelDTO = { ...cur, doors: doors as typeof cur.doors, windows: windows as typeof cur.windows, walls: cur.walls.map((x) => (x.id === w.id ? { ...x, kind: 'virtuell' as const, thickness: 0 } : others.some((o) => o.id === x.id && !used.has(o.id) && cover(w, o) > 0.3) ? { ...x, kind: 'kern' as const, thickness: MODEL_CORE_WALL_M } : x)) };
      if (modelClosureIssues(next).length <= base) cur = next;
    }
  }
  return cur;
}

/** Flächen zwischen den Wandkörpern: Aussparungen der Vereinigung; find → Index der kleinsten Aussparung um den Punkt (−1: keine) */
function faceIndex(md: FloorPlanModelDTO, tolM: number): { find: (q: XY) => number; areaM2: (i: number) => number; overlapM2: (i: number, poly: readonly XY[]) => number } {
  const union = clipUnion(wallBodiesMm(md, tolM));
  const holes: Vec2[][] = union.flatMap((p) => p.holes ?? []);
  const areas = holes.map(ringAreaMm2);
  const cache = new Map<number, number>();
  const grownMemo = new Map<number, ReturnType<typeof offsetPolygon>>();
  const grownOf = (i: number) => {
    let g = grownMemo.get(i);
    if (!g) { g = offsetPolygon({ outer: holes[i]! }, Math.round(tolM * 1000)); grownMemo.set(i, g); }
    return g;
  };
  return {
    overlapM2: (i, poly) => {
      const pm = { outer: poly.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) };
      return grownOf(i).reduce((t, g) => t + clipIntersection(g, pm).reduce((u, x) => u + polygonArea(x), 0), 0) / 1e6;
    },
    find: (q) => {
      const qm = { x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) };
      let hi = -1;
      holes.forEach((h, i) => { if (pipMm(qm, h) && (hi < 0 || areas[i]! < areas[hi]!)) hi = i; });
      return hi;
    },
    areaM2: (i) => {
      const hit = cache.get(i);
      if (hit !== undefined) return hit;
      // Fläche ohne die Toleranz (Aussparung um tol vergrößert), ohne Inseln (freistehende Wandkörper in der Fläche)
      const grown = grownOf(i).reduce((t, p) => t + polygonArea(p), 0);
      const islands = union.filter((p) => p.outer[0] && pipMm(p.outer[0], holes[i]!)).reduce((t, p) => t + ringAreaMm2(p.outer), 0);
      const a = r3((grown - islands) / 1e6);
      cache.set(i, a);
      return a;
    },
  };
}

/**
 * Raumpunkte, die sich mit einem anderen Wohnungsraum eine Fläche teilen, in eine Fläche ohne Raumpunkt (höchstens 3 m entfernt, über
 * 1 m²) setzen – an ihre tiefste Stelle. `md` im Einheitsrahmen (m), Räume werden ersetzt.
 */
function refillFaces(md: FloorPlanModelDTO): void {
  const union = clipUnion(wallBodiesMm(md, 0.005));
  const holes: Vec2[][] = union.flatMap((p) => p.holes ?? []);
  if (!holes.length) return;
  const at = (r: (typeof md.rooms)[number]): Vec2 => { const q = modelToBuilding(md.frame, r.at); return { x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) }; };
  const faceOf = (q: Vec2): number => {
    let hi = -1;
    holes.forEach((h, i) => { if (pipMm(q, h) && (hi < 0 || ringAreaMm2(h) < ringAreaMm2(holes[hi]!))) hi = i; });
    return hi;
  };
  const unitRooms = md.rooms.filter((r) => r.unitId !== null && r.type !== 'SCHACHT');
  const used = new Map<number, string[]>();
  for (const r of md.rooms) { const f = faceOf(at(r)); if (f >= 0) used.set(f, [...(used.get(f) ?? []), r.id]); }
  const empty = holes.map((_, i) => i).filter((i) => !used.has(i) && ringAreaMm2(holes[i]!) > 1e6);
  if (!empty.length) return;
  const dSeg = (q: Vec2, a: Vec2, b: Vec2): number => segDist2({ x: q.x, y: q.y }, { x: a.x, y: a.y }, { x: b.x, y: b.y });
  const dRing = (q: Vec2, h: readonly Vec2[]): number => h.reduce((m, a, k) => Math.min(m, dSeg(q, a, h[(k + 1) % h.length]!)), Infinity);
  const deep = (h: readonly Vec2[]): Vec2 => {
    const xs = h.map((q) => q.x), ys = h.map((q) => q.y);
    let best = h[0]!, bd = -1;
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 100)
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += 100) {
        const q = { x, y };
        if (!pipMm(q, h)) continue;
        const d = dRing(q, h);
        if (d > bd) (bd = d), (best = q);
      }
    return best;
  };
  const rooms = [...md.rooms];
  for (const [, ids] of used) {
    const inFace = ids.filter((id) => unitRooms.some((r) => r.id === id));
    if (inFace.length < 2) continue;
    // der Raum, der der nächsten leeren Fläche am nächsten liegt, zieht um
    let pick: { id: string; f: number; d: number } | null = null;
    for (const id of inFace)
      for (const f of empty) {
        const d = dRing(at(rooms.find((r) => r.id === id)!), holes[f]!);
        if (d < 3000 && (!pick || d < pick.d)) pick = { id, f, d };
      }
    if (!pick) continue;
    const q = deep(holes[pick.f]!);
    const k = rooms.findIndex((r) => r.id === pick!.id);
    rooms[k] = { ...rooms[k]!, at: [q.x / 1000, q.y / 1000] as ModelPt };
    empty.splice(empty.indexOf(pick.f), 1);
    if (!empty.length) break;
  }
  md.rooms = rooms;
}

/** höchstens so weit (m) wird ein Wandende längs seiner Richtung an seine frühere Nachbarwand gelegt (reattachEnds) */
const REATTACH_M = 0.3;

/**
 * Wandenden wieder anlegen (rectifyModel): ein Ende, das in `ref` an Wand j lag (Abstand d0 ≤ halbe Stärke), jetzt aber mehr als 1 cm
 * davon entfernt ist, gleitet längs der eigenen Wandrichtung auf denselben Abstand d0 zu j – höchstens REATTACH_M weit und nur, wenn
 * es danach im Bereich von j liegt. Enden am selben Punkt gleiten mit. `md` im Einheitsrahmen (Meter).
 */
function reattachEnds(md: FloorPlanModelDTO, ref: FloorPlanModelDTO): void {
  if (ref.walls.length !== md.walls.length) return;
  const A = segsOf(ref);
  const B = segsOf(md);
  md.walls.forEach((w, i) => {
    for (const end of ['a', 'b'] as const) {
      let best: { s: number } | null = null;
      let attached = false;
      A.forEach((o, j) => {
        if (j === i) return;
        const d0 = segDist2(A[i]![end], o.a, o.b);
        if (d0 > o.t / 2 + 0.005) return;
        const E = B[i]![end];
        const other = end === 'a' ? B[i]!.b : B[i]!.a;
        const L = Math.hypot(E.x - other.x, E.y - other.y);
        if (L < 0.2) return;
        const u = { x: (E.x - other.x) / L, y: (E.y - other.y) / L };
        const J = B[j]!;
        const LJ = Math.hypot(J.b.x - J.a.x, J.b.y - J.a.y);
        if (LJ < 0.05) return;
        const n = { x: -(J.b.y - J.a.y) / LJ, y: (J.b.x - J.a.x) / LJ };
        const nu = n.x * u.x + n.y * u.y;
        if (Math.abs(nu) < 0.3) return;
        const f0 = n.x * (E.x - J.a.x) + n.y * (E.y - J.a.y);
        // Abweichung vom früheren Abstand (die Flächenbildung braucht die Enden auf der Achse bzw. Fläche wie vorher)
        if (Math.abs(segDist2(E, J.a, J.b) - d0) <= 0.01) { attached = true; return; }
        // gleicher Abstand d0 auf der Seite, auf der das Ende liegt (oder lag)
        const sideRef = Math.sign(n.x * (A[i]![end].x - A[j]!.a.x) + n.y * (A[i]![end].y - A[j]!.a.y)) || Math.sign(f0) || 1;
        const s = (sideRef * d0 - f0) / nu;
        if (Math.abs(s) > REATTACH_M) return;
        const Q = { x: E.x + u.x * s, y: E.y + u.y * s };
        const tq = ((Q.x - J.a.x) * (J.b.x - J.a.x) + (Q.y - J.a.y) * (J.b.y - J.a.y)) / (LJ * LJ);
        if (tq < -0.02 || tq > 1.02) return;
        if (!best || Math.abs(s) < Math.abs(best.s)) best = { s };
      });
      const bs = best as { s: number } | null;
      if (!bs || attached) continue;
      const E = B[i]![end];
      const other = end === 'a' ? B[i]!.b : B[i]!.a;
      const L = Math.hypot(E.x - other.x, E.y - other.y);
      const Q = { x: E.x + ((E.x - other.x) / L) * bs.s, y: E.y + ((E.y - other.y) / L) * bs.s };
      // Enden am selben Punkt (Ecke, Knick) gleiten mit
      md.walls.forEach((x, k) => {
        for (const e2 of ['a', 'b'] as const) {
          const P0 = B[k]![e2];
          if (Math.hypot(P0.x - E.x, P0.y - E.y) < 0.002) {
            (x as { a: ModelPt; b: ModelPt })[e2] = [Math.round(Q.x * 1e4) / 1e4, Math.round(Q.y * 1e4) / 1e4] as ModelPt;
            B[k]![e2] = Q;
          }
        }
      });
    }
  });
}

/**
 * Lochprüfung auf dem Modell (Dok. 56 G3, harte Regel für das zurückgedrehte Modell): jeder Wohnungsraum liegt in einer eigenen,
 * geschlossenen Fläche zwischen den Wandkörpern (Lücken > 1 cm wären Löcher), und jedes Wandende, das im Bezugsmodell `ref`
 * (rechtwinklige Fassung, gleiche Wände in gleicher Reihenfolge) an einer Wand lag, liegt dort weiter (Abstand ≤ 1 cm).
 * Ergebnis: Befunde (leer = geschlossen).
 */
export function modelClosureIssues(md: FloorPlanModelDTO, ref?: FloorPlanModelDTO): string[] {
  const issues: string[] = [];
  const faces = modelRoomFaces(md);
  const byFace = new Map<number, string[]>();
  for (const r of md.rooms) {
    const f = faces.get(r.id);
    if (!f) {
      if (r.unitId !== null && r.type !== 'SCHACHT') issues.push(`Raum ${r.id} (${r.type}) nicht geschlossen`);
      continue;
    }
    byFace.set(f.face, [...(byFace.get(f.face) ?? []), r.id]);
  }
  // Erschließungsflächen dürfen ineinander übergehen (Podest und Stichflur), ein Wohnungsraum teilt seine Fläche mit nichts
  const unitRoom = new Set(md.rooms.filter((r) => r.unitId !== null && r.type !== 'SCHACHT').map((r) => r.id));
  for (const ids of byFace.values()) if (ids.length > 1 && ids.some((x) => unitRoom.has(x))) issues.push(`Räume ${ids.join(', ')} ohne Wand dazwischen`);
  if (ref && ref.walls.length === md.walls.length) {
    const A = segsOf(ref), Bs = segsOf(md);
    A.forEach((w, i) => {
      // ein Ende gilt als verbunden, wenn es an mindestens einer seiner früheren Nachbarwände liegt (an einem Versatz zwischen zwei
      // fluchtenden Wänden verschiedener Lage liegt es nur noch an der Querwand)
      for (const end of ['a', 'b'] as const) {
        let had = false, gap = Infinity, near = '';
        A.forEach((o, j) => {
          if (j === i) return;
          const d0 = segDist2(w[end], o.a, o.b);
          if (d0 > o.t / 2 + 0.005) return;
          had = true;
          const g = segDist2(Bs[i]![end], Bs[j]!.a, Bs[j]!.b) - Math.max(d0, o.t / 2);
          if (g < gap) { gap = g; near = md.walls[j]!.id; }
        });
        if (had && gap > 0.01) issues.push(`Wand ${md.walls[i]!.id} (${md.walls[i]!.kind}) endet ${(gap * 100).toFixed(1)} cm neben Wand ${near}`);
      }
    });
  }
  return issues;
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
    ...(md.linings ? { linings: md.linings.map((l) => ({ ...l, id: p(l.id), wallId: pn(l.wallId), roomId: pn(l.roomId) })) } : {}),
  };
}
