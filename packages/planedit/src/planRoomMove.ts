// Grundriss-Editor: Raum per Ziehen tauschen bzw. versetzen (Nutzerwunsch 20.11.: „Fläche des Abstellraums gedrückt halten und an das
// Stirnende des Flurs bzw. an das Bad verschieben; der Raum passt sich den Fluchten an und übernimmt annähernd seine Größe“).
//
//   tauschen   zwei Räume derselben Wohnung tauschen Art und Name (room.set); die Wände bleiben. Einrichtung: Sache der Oberfläche
//              (apps/web planRoomMove.ts, explizite furniture-Operationen)
//   versetzen  im Zielraum derselben Wohnung wird ein Rechteck gleicher Art und annähernd gleicher Fläche (±10 %) an einer rechten Ecke
//              der lichten Fläche herausgeschnitten (wall.draw wie das Rechteckwerkzeug, Tür in der längsten neuen Wand); die bisherige
//              Fläche geht an den Nachbarn (roomRemoval, wall.remove mit `clean`)
//
// Alles rein und deterministisch aus Teilstück und Wohnungen: dieselbe Funktion liefert der Oberfläche die Vorschau und dem Fuzz die
// Kandidaten; der Server rechnet nur die erzeugten Operationen nach (keine neue Operation).
//
// Ablauf der Operationen beim Versetzen (eine Gruppe `g<n>:roommove`, ein Rückgängig-Schritt):
//   0. door.remove Tür zwischen Ziel und Quelle, vor der das Rechteck liegt (Quelle am Stirnende des Flurs: dorthin rückt der Raum)
//   1. wall.draw  freie Kanten des Rechtecks (an bestehenden Wänden liegende Kanten entfallen), neuer Raum mit Art und Name der Quelle
//   2. room.set   Quelle bekommt Art und Name des Nachbarn, in den sie aufgeht – so trägt der verbundene Raum dessen Art, gleich welcher
//                 der beiden Räume nach der Flächenregel des Wandgraphen (planGraph/sync.ts) seine Kennung behält
//   3. wall.remove alle löschbaren Wände zwischen Quelle und Nachbar (`clean`: Wandreste gehen nach der Gruppe mit)

import polygonClipping, { type Polygon } from 'polygon-clipping';
import type { FpModel, FpModelWall, FpUnit, FpModelPt } from './floorPlanDto.js';
import type { PlanOp } from './planEditTypes.js';
import { faceAt, graphAndFaces, keyholeRing, type Face } from './planGraph/faces.js';
import { dist, dot, cross, sub, unit, add, mul, segDist, type Pt } from './planGraph/geom.js';
import { graphCapable, roomRemoval, NEW_WALL_M } from './planGraphOps.js';
import { dtoRoomOf } from './planEdit.js';
import { HABITABLE } from './planOpening.js';

// ---- Hausregeln (Mindestmaße je Raumart, lichte Fläche m² bzw. lichte Breite m) ----
// angelehnt an die Raumgrößen des Generators (packages/floorplan core/roomCaps.ts) und die Bewegungsflächen; keine Landesregel
const MIN_AREA: Record<string, number> = { WOHNEN: 14, WOHNKUECHE: 14, ESSEN: 6, KUECHE: 4, SCHLAFEN: 8, ZIMMER: 6, BAD: 2.5, WC: 1, DIELE: 1.5, FLUR: 1.5, ABSTELL: 0.5, HWR: 1 };
const MIN_WIDTH: Record<string, number> = { WOHNEN: 3, WOHNKUECHE: 3, ESSEN: 2.1, KUECHE: 1.5, SCHLAFEN: 2.4, ZIMMER: 2.1, BAD: 1.2, WC: 0.9, DIELE: 1, FLUR: 0.9, ABSTELL: 0.6, HWR: 0.9 };
export const roomMinArea = (type: string): number => MIN_AREA[type] ?? 1;
export const roomMinWidth = (type: string): number => MIN_WIDTH[type] ?? 0.8;
/** Sanitärräume: am Ziel Nähe zum Schacht bzw. zu einem bisherigen Nassraum (sonst Hinweis) */
export const WET_TYPES: ReadonlySet<string> = new Set(['BAD', 'WC']);
/** Raumarten, in die die Wohnungstür führen darf (Tausch mit dem Raum an der Wohnungstür) */
const ENTRANCE_TYPES: ReadonlySet<string> = new Set(['DIELE', 'FLUR', 'WOHNEN', 'WOHNKUECHE', 'ESSEN']);
/** Fläche des versetzten Raums: höchstens so weit von der bisherigen entfernt */
export const ROOM_MOVE_AREA_TOL = 0.1;
/** schmalster Reststreifen neben dem Rechteck (Durchgang); schmaler: das Rechteck reicht bis an die Wand */
export const ROOM_MOVE_REST_M = 0.9;
/** Raster der freien Rechteckkanten (wie Wand verschieben) */
const GRID_M = 0.0625;
/** Pfeiler neben einer Tür (wie planEdit MIN_PIER_M) */
const PIER_M = 0.115;
/** kürzeste neue Wand, die eine Tür aufnimmt (addDoorIn: Rohbaumaß 0,885 + 2 Pfeiler + 0,1) */
const DOOR_WALL_M = 0.885 + 2 * PIER_M + 0.1;

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const rp = (p: Pt): FpModelPt => [r4(p[0]), r4(p[1])];

/** Hinweis zu einem Kandidaten: Sanitärraum fern vom Schacht bzw. von den bisherigen Nassräumen */
export type RoomMoveNote = 'shaft';
/** Grund, warum es keine Lage zum Versetzen gibt ('blocked': die bisherige Fläche kann nicht im Nachbarn aufgehen; 'nospot': keine Lage ohne neue Fehler an Möbeln – beide setzt die Oberfläche nach dem Nachrechnen, apps/web planRoomDrag.ts) */
export type RoomMoveReason = 'nounit' | 'nograph' | 'noneighbor' | 'entrance' | 'blocked' | 'nospot';

export interface RoomSwapCandidate {
  kind: 'swap';
  /** Zielraum (Modellkennung) */
  target: string;
  notes: RoomMoveNote[];
}
export interface RoomMoveCandidate {
  kind: 'move';
  target: string;
  /** Rechteck der lichten Fläche des neuen Raums (Modellrahmen, gegen den Uhrzeigersinn) */
  rect: FpModelPt[];
  /** lichte Fläche m² */
  area: number;
  /** lichte Seitenlängen (m): längs der Ecke `a`, quer `b` */
  a: number;
  b: number;
  /** neue Wände (Achsen, Modellrahmen); die erste mit Tür */
  walls: { a: FpModelPt; b: FpModelPt; door: boolean }[];
  /** Türen zwischen Ziel und Quelle, vor denen das Rechteck liegt (entfallen: die Quelle geht im Nachbarn auf) */
  dropDoors: string[];
  /** Raum der Wohnung, an den das Rechteck außer dem Ziel am längsten grenzt (Beschriftung „neben …“), sonst null */
  next: string | null;
  /**
   * Möbelkonflikte nach dem Nachrechnen (setzt die Oberfläche, apps/web planRoomDrag.ts roomDragPlan): Möbel des Ziels (Hauptmöbel), das
   * danach keinen Platz findet (noroom), vor der neuen Tür steht (door), in die neue Wand ragt (wall) bzw. zu wenig Bewegungsfläche hat
   * (clearance). Fehlt bzw. leer = freie Lage
   */
  conflict?: RoomMoveConflict[];
  notes: RoomMoveNote[];
}
export interface RoomMoveConflict { id: string; type: string; why: 'noroom' | 'door' | 'wall' | 'clearance' }
export type RoomMoveCand = RoomSwapCandidate | RoomMoveCandidate;
export interface RoomMoveCandidates {
  /** gezogener Raum */
  source: string;
  /** Nachbar, in dem die bisherige Fläche aufgeht, und die Wände dorthin (nur, wenn Versetzen möglich ist) */
  removal: { into: string; walls: string[] } | null;
  candidates: RoomMoveCand[];
  /** warum es keine Kandidaten zum Versetzen gibt (Tauschen kann trotzdem gehen) */
  reason?: RoomMoveReason;
}

// ---- Geometrie ----

/** Abstand vom Punkt o längs d bis zum Rand des Rings (∞, wenn kein Schnitt) */
function rayDist(ring: readonly Pt[], o: Pt, d: Pt): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const e = sub(q, p);
    const den = cross(d, e);
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(p, o);
    const s = cross(w, e) / den, t = cross(w, d) / den;
    if (s > 1e-6 && t >= -1e-9 && t <= 1 + 1e-9) best = Math.min(best, s);
  }
  return best;
}
const ringArea = (r: readonly Pt[]): number => { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
const polyArea = (mp: Polygon[]): number => mp.reduce((s, pg) => s + pg.reduce((t, ring, k) => t + (k ? -1 : 1) * Math.abs(ringArea(ring.slice(0, -1) as Pt[])), 0), 0);
const closed = (r: readonly Pt[]): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0]![0], r[0]![1]]];
/** Anteil des Rechtecks in der lichten Fläche */
function insideShare(rect: readonly Pt[], f: Face): number {
  try {
    const clear: Polygon = [closed(f.clear), ...f.clearHoles.map((h) => closed(h))];
    return polyArea(polygonClipping.intersection([closed(rect)], clear)) / Math.abs(ringArea(rect));
  } catch { return 0; }
}
/** Abstand zweier Ringe (0 bei Berührung bzw. Überdeckung der Kanten) */
function ringsGap(a: readonly Pt[], b: readonly Pt[]): number {
  let m = Infinity;
  for (const p of a) for (let i = 0; i < b.length; i++) m = Math.min(m, segDist(p, b[i]!, b[(i + 1) % b.length]!));
  for (const p of b) for (let i = 0; i < a.length; i++) m = Math.min(m, segDist(p, a[i]!, a[(i + 1) % a.length]!));
  return m;
}
/** lichte Breite × Länge eines Rings: Rechteck um den Ring längs seiner längsten Kante */
function ringDims(r: readonly Pt[]): { w: number; l: number } {
  let best = { w: 0, l: 0, e: -1 };
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const e = dist(p, q);
    if (e <= best.e) continue;
    const u = unit(sub(q, p)), n: Pt = [-u[1], u[0]];
    const su = r.map((x) => dot(sub(x, p), u)), sn = r.map((x) => dot(sub(x, p), n));
    const d1 = Math.max(...su) - Math.min(...su), d2 = Math.max(...sn) - Math.min(...sn);
    best = { w: Math.min(d1, d2), l: Math.max(d1, d2), e };
  }
  return { w: best.w, l: best.l };
}
/** Punkt der Wand an Lage t (m ab a), seitlich versetzt (links positiv) */
const wallPt = (w: FpModelWall, t: number, off = 0): Pt => {
  const d = unit(sub(w.b as Pt, w.a as Pt));
  return [w.a[0] + d[0] * t - d[1] * off, w.a[1] + d[1] * t + d[0] * off];
};
const solid = (w: FpModelWall): boolean => w.kind !== 'virtuell' && w.thickness > 0;

// ---- Kandidaten ----

/**
 * Ziele für den Raum `roomId`: Tausch mit jedem anderen Raum derselben Wohnung, der die Mindestanforderungen beider Arten erfüllt, und
 * Lagen zum Versetzen (Rechteck an rechten Ecken der lichten Fläche der anderen Räume). Reihenfolge: je Zielraum (Reihenfolge des Modells)
 * erst der Tausch, dann die Lagen nach Ecke. Ungültige Lagen (Mindestmaße, Restraum zu klein, verdeckte Türen bzw. alle Fenster, andere
 * Wohnung, Kern) kommen nicht vor.
 */
export function roomMoveCandidates(part: FpModel, units: readonly FpUnit[], roomId: string): RoomMoveCandidates {
  const S = part.rooms.find((r) => r.id === roomId);
  if (!S?.unitId) return { source: roomId, removal: null, candidates: [], reason: 'nounit' };
  const { faces } = graphAndFaces(part.walls as never);
  const faceOf = (id: string): Face | null => { const r = part.rooms.find((x) => x.id === id); const f = r ? faceAt(faces, r.at as Pt) : null; return f && f.clear.length >= 3 ? f : null; };
  const fS = faceOf(S.id);
  const label = (id: string, type: string): string => dtoRoomOf({ units: units as FpUnit[] }, part, id)?.room.label ?? type;
  const others = part.rooms.filter((r) => r.id !== S.id && r.unitId === S.unitId);
  const out: RoomMoveCand[] = [];
  const dimsOf = (f: Face | null) => (f ? ringDims(f.clear) : { w: 0, l: 0 });
  const dS = dimsOf(fS);
  // Nassräume der Wohnung (Lage vor dem Ziehen) und Schächte: Sanitärraum am Ziel in ihrer Nähe?
  const shafts = part.walls.filter((w) => w.kind === 'schacht');
  const wetFaces = part.rooms.filter((r) => r.unitId === S.unitId && WET_TYPES.has(r.type)).map((r) => faceOf(r.id)).filter((f): f is Face => !!f);
  const nearWet = (ring: readonly Pt[]): boolean => (shafts.length
    ? shafts.some((w) => Math.min(...ring.map((p) => segDist(p, w.a as Pt, w.b as Pt))) <= 1.5)
    : wetFaces.some((f) => ringsGap(ring, f.clear) <= 0.3));
  const windowsOf = (id: string) => part.windows.filter((w) => w.roomId === id);
  // Räume an der Wohnungstür: bleiben Verkehrs- bzw. Wohnraum; versetzen lässt sich ein solcher Raum nicht
  const entrance = new Set(part.doors.filter((d) => d.kind === 'wohnungseingang').flatMap((d) => d.rooms).filter((x): x is string => !!x));

  // Tauschen: beide Räume erfüllen danach die Mindestanforderungen der anderen Art
  const fits = (type: string, f: Face | null, hasWindow: boolean): boolean => {
    if (!f) return false;
    const d = ringDims(f.clear);
    return f.area >= roomMinArea(type) - 1e-6 && d.w >= roomMinWidth(type) - 1e-6 && (!HABITABLE.has(type) || hasWindow);
  };
  for (const T of others) {
    const fT = faceOf(T.id);
    if (T.type === S.type && label(T.id, T.type) === label(S.id, S.type)) continue;
    if (!fits(S.type, fT, windowsOf(T.id).length > 0) || !fits(T.type, fS, windowsOf(S.id).length > 0)) continue;
    if ((entrance.has(T.id) && !ENTRANCE_TYPES.has(S.type)) || (entrance.has(S.id) && !ENTRANCE_TYPES.has(T.type))) continue;
    const notes: RoomMoveNote[] = [];
    // Sanitärraum an einer neuen Stelle: in der Nähe des Schachts bzw. eines bisherigen Nassraums (der getauschte zählt)
    if ((WET_TYPES.has(S.type) && !WET_TYPES.has(T.type) && !nearWet(fT!.clear)) || (WET_TYPES.has(T.type) && !WET_TYPES.has(S.type) && !nearWet(fS!.clear))) notes.push('shaft');
    out.push({ kind: 'swap', target: T.id, notes });
  }

  // Versetzen: nur über den Wandgraphen, mit einem Nachbarn, der die bisherige Fläche aufnimmt
  let reason: RoomMoveReason | undefined;
  // die bisherige Fläche geht an den Nachbarn mit der längsten löschbaren Wand – an einen Sanitärraum nur, wenn es keinen anderen gibt
  const rem = roomRemoval(part, S.id, { avoid: WET_TYPES });
  const removal = 'into' in rem ? rem : null;
  if (entrance.has(S.id)) reason = 'entrance';
  else if (!graphCapable(part, units)) reason = 'nograph';
  else if (!removal) reason = 'noneighbor';
  else if (fS) {
    const A0 = S.areaM2 > 0 ? S.areaM2 : fS.area;
    const removed = new Set(removal.walls);
    for (const T of others) {
      const fT = faceOf(T.id);
      if (!fT || fT.clearHoles.length || fT.pinched) continue;
      for (const c of moveSpots(part, S, T, fT, A0, dS, removed, windowsOf(T.id).length > 0)) {
        const notes: RoomMoveNote[] = WET_TYPES.has(S.type) && !nearWet(c.rect as Pt[]) ? ['shaft'] : [];
        // gleiche Lage über eine andere Ecke: nur einmal
        if (out.some((o) => o.kind === 'move' && o.target === T.id && o.rect.every((p, i) => dist(p as Pt, c.rect[i] as Pt) < 0.05 || c.rect.some((q) => dist(q as Pt, p as Pt) < 0.05)))) continue;
        out.push({ ...c, notes });
      }
    }
  }
  return { source: S.id, removal, candidates: out, ...(reason ? { reason } : {}) };
}

/** Lagen im Zielraum T: an jeder rechten, konvexen Ecke der lichten Fläche ein Rechteck nach den Maßen der Quelle */
function moveSpots(part: FpModel, S: FpModel['rooms'][number], T: FpModel['rooms'][number], fT: Face, A0: number, dS: { w: number; l: number }, removed: ReadonlySet<string>, tWindows: boolean): Omit<RoomMoveCandidate, 'notes'>[] {
  const ring = fT.clear as Pt[];
  const n = ring.length;
  const out: Omit<RoomMoveCandidate, 'notes'>[] = [];
  const walls = part.walls.filter(solid);
  const minW = roomMinWidth(S.type);
  const habS = HABITABLE.has(S.type);
  // Wände am Rand von T (Türen, Fenster, Fluchten)
  const near = (p: Pt, maxD: number) => walls.filter((w) => segDist(p, w.a as Pt, w.b as Pt) <= maxD);
  for (let i = 0; i < n; i++) {
    const p0 = ring[(i - 1 + n) % n]!, c = ring[i]!, p2 = ring[(i + 1) % n]!;
    const din = unit(sub(c, p0)), dout = unit(sub(p2, c));
    // rechte, konvexe Ecke (Ring gegen den Uhrzeigersinn: Linksdrehung)
    if (!(cross(din, dout) > 0.999)) continue;
    const u = dout, v = mul(din, -1);
    const at = (s: number, t: number): Pt => add(c, add(mul(u, s), mul(v, t)));
    // Wände an den beiden Kanten der Ecke (für die Wandachsen der neuen Wände)
    const wallAlong = (dir: Pt, off: Pt): FpModelWall | null => {
      const m = add(c, add(mul(dir, 0.3), mul(off, -0.01)));
      return near(m, 0.6).filter((w) => Math.abs(cross(unit(sub(w.b as Pt, w.a as Pt)), dir)) < 0.02).sort((x, y) => segDist(m, x.a as Pt, x.b as Pt) - x.thickness / 2 - (segDist(m, y.a as Pt, y.b as Pt) - y.thickness / 2))[0] ?? null;
    };
    const wU = wallAlong(u, v), wV = wallAlong(v, u);
    if (!wU || !wV) continue;
    // keine Ecke an einer Wand, die beim Versetzen wegfällt (Wand zwischen Quelle und Nachbar)
    if (removed.has(wU.id) || removed.has(wV.id)) continue;
    // freie Weite längs u (bei Tiefe t) bzw. längs v (bei Breite s)
    const reachU = (t: number): number => Math.min(...[0.02, t / 2, t - 0.02].map((x) => rayDist(ring, at(1e-4, x), u) + 1e-4));
    const reachV = (s: number): number => Math.min(...[0.02, s / 2, s - 0.02].map((x) => rayDist(ring, at(x, 1e-4), v) + 1e-4));
    // Fluchten: Wandflächen und -achsen der Wände quer zur jeweiligen Richtung in der Nähe
    const flU = flLines(walls, c, u, v), flV = flLines(walls, c, v, u);
    // Maßvorschläge (a längs u, b längs v): Quelle hochkant und quer, dazu ganz über die Kante (Stirnseite)
    // Seitenverhältnisse: das der Quelle, 1 : 1,5 und quadratisch (je beide Lagen)
    const sizes: [number, number][] = [];
    const ratios = [...new Set([dS.w > 0 ? dS.l / dS.w : 1, 1.5, 1].map((x) => Math.round(Math.max(1, x) * 100) / 100))];
    for (const q of ratios) {
      const lo = Math.sqrt(A0 / q), hi = Math.sqrt(A0 * q);
      sizes.push([lo, hi]);
      if (q > 1) sizes.push([hi, lo]);
    }
    const fullV = reachV(Math.min(dS.w || 1, 1)), fullU = reachU(Math.min(dS.w || 1, 1));
    if (Number.isFinite(fullV)) sizes.push([A0 / fullV, fullV]);
    if (Number.isFinite(fullU)) sizes.push([fullU, A0 / fullU]);
    // je Ecke höchstens eine Lage an der Ecke und eine über die ganze Kante (Stirnseite): die mit der Fläche und dem Seitenverhältnis
    // der Quelle am nächsten, an Fluchten bevorzugt
    const best = new Map<string, { score: number; c: Omit<RoomMoveCandidate, 'notes'> }>();
    const ratioS = dS.w > 0 ? Math.log(dS.l / dS.w) : 0;
    for (const [a0, b0] of sizes) {
      const cand = fitRect(a0, b0, A0, reachU, reachV, flU, flV);
      if (!cand) continue;
      const { a, b, spanU, spanV, aligned } = cand;
      if (spanU && spanV) continue; // ganzer Raum: das wäre ein Tausch
      // die Seiten an der Ecke liegen ganz an Wänden (Kanten der lichten Fläche), die Gegenseite einer Stirnseite ebenso
      if (a > dist(c, p2) + 1e-3 || b > dist(c, p0) + 1e-3) continue;
      const even = (f: (x: number) => number, len: number, want: number): boolean => [0.02, len / 2, len - 0.02].every((x) => Math.abs(f(x) - want) < 2e-3);
      if (spanV && !even((x) => rayDist(ring, at(x, 1e-4), v) + 1e-4, a, b)) continue;
      if (spanU && !even((x) => rayDist(ring, at(1e-4, x), u) + 1e-4, b, a)) continue;
      if (a < minW - 1e-6 || b < minW - 1e-6) continue;
      // kein schmaler Schlauch: Seitenverhältnis höchstens 1 : 3 (bzw. wie die Quelle)
      if (Math.max(a, b) / Math.min(a, b) > Math.max(3, 1.25 * Math.exp(ratioS)) + 1e-9) continue;
      const area = a * b;
      if (Math.abs(area - A0) > ROOM_MOVE_AREA_TOL * A0 + 1e-6) continue;
      const rect: Pt[] = [at(0, 0), at(a, 0), at(a, b), at(0, b)];
      // Rechteck in T (Ring gegen den Uhrzeigersinn: u × v > 0)
      const rr = cross(u, v) > 0 ? rect : [rect[0]!, rect[3]!, rect[2]!, rect[1]!];
      if (insideShare(rr, fT) < 0.995) continue;
      // Restraum: Fläche und Durchgang
      const wallBand = (spanV ? 0 : a + NEW_WALL_M) * NEW_WALL_M + (spanU ? 0 : b + NEW_WALL_M) * NEW_WALL_M;
      const rest = fT.area - area - wallBand;
      if (rest < Math.max(roomMinArea(T.type), 1) - 1e-6) continue;
      // Türen und Fenster am Rand von T: Türen samt Pfeiler und Aufschlagfläche frei; Fenster nach Bedarf
      const cover = coverage(part, T.id, S.id, rr);
      if (cover.door) continue;
      if (habS && !cover.window) continue;
      if (!habS && cover.window) continue;
      if (HABITABLE.has(T.type) && tWindows && cover.allWindows) continue;
      // neue Wände (Achsen): quer zu u bei s = a + ½ Stärke, quer zu v bei t = b + ½ Stärke; Enden auf den Achsen der Eckwände
      const h = NEW_WALL_M / 2;
      const ws: { a: Pt; b: Pt }[] = [];
      const farV = spanV ? b + farThick(walls, at(a + h, b + 1e-3), v) : b + h;
      const farU = spanU ? a + farThick(walls, at(a + 1e-3, b + h), u) : a + h;
      if (!spanU) ws.push({ a: at(a + h, -wU.thickness / 2), b: at(a + h, farV) });
      if (!spanV) ws.push({ a: at(-wV.thickness / 2, b + h), b: at(spanU ? farU : a + h, b + h) });
      // Tür in die längste neue Wand (wie das Rechteckwerkzeug); ohne Platz für eine Tür kein Zugang
      let di = -1;
      ws.forEach((w, k) => { if (dist(w.a, w.b) >= DOOR_WALL_M && (di < 0 || dist(w.a, w.b) > dist(ws[di]!.a, ws[di]!.b) + 1e-9)) di = k; });
      if (di < 0) continue;
      const doorFirst = [ws[di]!, ...ws.filter((_, k) => k !== di)];
      const score = Math.abs(area - A0) / A0 + 0.3 * Math.abs(Math.log(Math.max(a, b) / Math.min(a, b)) - ratioS) - 0.05 * aligned;
      const key = spanU || spanV ? 'span' : 'corner';
      const prev = best.get(key);
      if (prev && prev.score <= score + 1e-9) continue;
      best.set(key, {
        score, c: {
          kind: 'move', target: T.id, rect: rr.map(rp), area: Math.round(area * 100) / 100, a: r4(a), b: r4(b),
          walls: doorFirst.map((w, k) => ({ a: rp(w.a), b: rp(w.b), door: k === 0 })), dropDoors: cover.drop, next: neighbourOf(part, S, T.id, rr)
        }
      });
    }
    for (const key of ['corner', 'span']) { const x = best.get(key); if (x) out.push(x.c); }
  }
  return out;
}

/** Raum der Wohnung (nicht T, nicht die Quelle), an den das Rechteck am längsten grenzt: Proben 0,3 m außerhalb seiner Seiten */
function neighbourOf(part: FpModel, S: FpModel['rooms'][number], tId: string, rect: readonly Pt[]): string | null {
  const { faces } = graphAndFaces(part.walls as never);
  const rooms = part.rooms.filter((r) => r.unitId === S.unitId && r.id !== tId && r.id !== S.id).map((r) => ({ id: r.id, f: faceAt(faces, r.at as Pt) }));
  const count = new Map<string, number>();
  const cx = rect.reduce((a, p) => a + p[0], 0) / rect.length, cy = rect.reduce((a, p) => a + p[1], 0) / rect.length;
  for (let i = 0; i < rect.length; i++) {
    const p = rect[i]!, q = rect[(i + 1) % rect.length]!;
    const d = unit(sub(q, p));
    let n: Pt = [-d[1], d[0]];
    const m = mul(add(p, q), 0.5);
    if (dot(n, sub(m, [cx, cy])) < 0) n = mul(n, -1);
    for (let k = 1; k < 10; k++) {
      const x = add(add(p, mul(sub(q, p), k / 10)), mul(n, 0.3));
      const hit = rooms.find((r) => r.f && faceAt([r.f], x));
      if (hit) count.set(hit.id, (count.get(hit.id) ?? 0) + dist(p, q) / 10);
    }
  }
  let best: string | null = null, bl = 0.25;
  for (const [id, l] of count) if (l > bl + 1e-9 || (Math.abs(l - bl) <= 1e-9 && best !== null && id < best)) { best = id; bl = l; }
  return best;
}

/** halbe Stärke (Achse) der Wand gegenüber: vom Punkt p längs d bis zur nächsten Wandachse, minus dem Weg bis zur Fläche */
function farThick(walls: readonly FpModelWall[], p: Pt, d: Pt): number {
  let best = 0, bd = Infinity;
  for (const w of walls) {
    const wd = unit(sub(w.b as Pt, w.a as Pt));
    if (Math.abs(cross(wd, d)) < 0.98) continue;
    const den = cross(d, wd);
    const s = cross(sub(w.a as Pt, p), wd) / den;
    if (s < -1e-6 || s > 1) continue;
    const q = add(p, mul(d, s));
    if (segDist(q, w.a as Pt, w.b as Pt) > 1e-3) continue;
    if (s < bd) { bd = s; best = w.thickness / 2; }
  }
  return best;
}

/** Fluchten längs `dir` von der Ecke c aus: Flächen und Achsen von Wänden quer zu `dir` (gleichgerichtet zu `other`) im Umkreis */
function flLines(walls: readonly FpModelWall[], c: Pt, dir: Pt, other: Pt): number[] {
  const o: number[] = [];
  for (const w of walls) {
    const wd = unit(sub(w.b as Pt, w.a as Pt));
    if (Math.abs(cross(wd, other)) > 0.02 || Math.min(dist(c, w.a as Pt), dist(c, w.b as Pt), segDist(c, w.a as Pt, w.b as Pt)) > 8) continue;
    const s = dot(sub(w.a as Pt, c), dir);
    // neue Achse auf ihrer Achse, lichte Kante bündig mit ihrer näheren Fläche bzw. neue Wand bündig mit ihrer ferneren
    o.push(s - NEW_WALL_M / 2, s - w.thickness / 2, s + w.thickness / 2 - NEW_WALL_M);
  }
  return [...new Set(o.filter((x) => x > 0.3).map(r4))].sort((x, y) => x - y);
}

/**
 * Seitenlängen a (längs u) und b (längs v) für die Wunschmaße a0 × b0 und die Fläche A0: an Fluchten bzw. am Raster; reicht der Rest
 * bis zur Wand gegenüber nicht für einen Durchgang, geht das Rechteck bis dorthin (Stirnseite) und die andere Seite gleicht die Fläche aus
 */
function fitRect(a0: number, b0: number, A0: number, reachU: (t: number) => number, reachV: (s: number) => number, flU: readonly number[], flV: readonly number[]): { a: number; b: number; spanU: boolean; spanV: boolean; aligned: number } | null {
  let aligned = 0;
  const snap = (x: number, fl: readonly number[]): number => {
    const f = fl.filter((y) => Math.abs(y - x) <= 0.08 * x).sort((p, q) => Math.abs(p - x) - Math.abs(q - x))[0];
    if (f !== undefined) aligned++;
    return f ?? Math.max(GRID_M, Math.round(x / GRID_M) * GRID_M);
  };
  let b = b0, spanV = false;
  // erst die Tiefe b (quer), dann die Länge a für die Fläche
  const RV = reachV(Math.max(0.1, a0));
  if (!Number.isFinite(RV)) return null;
  if (b >= RV - ROOM_MOVE_REST_M - NEW_WALL_M) { b = RV; spanV = true; } else b = snap(b, flV);
  if (!spanV && RV - b - NEW_WALL_M < ROOM_MOVE_REST_M) { b = RV; spanV = true; }
  let a = A0 / b, spanU = false;
  const RU = reachU(b);
  if (!Number.isFinite(RU)) return null;
  if (a >= RU - ROOM_MOVE_REST_M - NEW_WALL_M) { a = RU; spanU = true; } else a = snap(a, flU);
  if (!spanU && RU - a - NEW_WALL_M < ROOM_MOVE_REST_M) { a = RU; spanU = true; }
  // die Tiefe kann längs a schmaler werden (Versprung): neu messen
  if (spanV) { const rv = reachV(a); if (rv < b - 1e-3) return null; }
  return { a, b, spanU, spanV, aligned: aligned + (spanU ? 1 : 0) + (spanV ? 1 : 0) };
}

/**
 * Was das Rechteck am Rand von T verdeckt: Türen (samt Pfeiler und Aufschlagfläche auf der Seite von T), Fenster (eines, alle)
 */
function coverage(part: FpModel, tId: string, sId: string, rect: readonly Pt[]): { door: boolean; drop: string[]; window: boolean; allWindows: boolean } {
  const inflate = (r: readonly Pt[], k: number): Pt[] => {
    const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cy = r.reduce((s, p) => s + p[1], 0) / r.length;
    return r.map((p) => { const d = unit(sub(p, [cx, cy])); return add(p, mul(d, k * Math.SQRT2)); });
  };
  const touches = (seg: [Pt, Pt], r: readonly Pt[], tol: number): boolean => {
    // Strecke berührt das Rechteck (Abstand ≤ tol) auf einer Länge > 5 cm
    const L = dist(seg[0], seg[1]);
    let n = 0;
    for (let k = 0; k <= 20; k++) {
      const p = add(seg[0], mul(sub(seg[1], seg[0]), k / 20));
      if (ringsGap([p], r) <= tol || pointIn(p, r)) n++;
    }
    return (n / 21) * L > 0.05;
  };
  let door = false;
  const drop: string[] = [];
  for (const d of part.doors) {
    if (!d.rooms.includes(tId) && d.swingInto !== tId) continue;
    const w = part.walls.find((x) => x.id === d.wallId);
    if (!w) continue;
    const h = w.thickness / 2;
    for (const sg of [1, -1]) {
      const span: [Pt, Pt] = [wallPt(w, d.t - d.width / 2 - PIER_M, sg * h), wallPt(w, d.t + d.width / 2 + PIER_M, sg * h)];
      const swing: Pt[] = [wallPt(w, d.t - d.width / 2, sg * h), wallPt(w, d.t + d.width / 2, sg * h), wallPt(w, d.t + d.width / 2, sg * (h + d.width)), wallPt(w, d.t - d.width / 2, sg * (h + d.width))];
      if (touches(span, rect, 0.03) || swing.some((p) => pointIn(p, inflate(rect, -0.01))) || rect.some((p) => pointIn(p, swing))) {
        // Tür zur Quelle (Stirnende, an dem sie bisher lag): entfällt; jede andere bleibt frei
        if (d.kind === 'innen' && d.rooms.includes(sId) && touches([wallPt(w, d.t - d.width / 2, sg * h), wallPt(w, d.t + d.width / 2, sg * h)], rect, 0.03)) { if (!drop.includes(d.id)) drop.push(d.id); }
        else door = true;
      }
    }
  }
  const wins = part.windows.filter((f) => f.roomId === tId);
  let covered = 0;
  for (const f of wins) {
    const w = part.walls.find((x) => x.id === f.wallId);
    if (!w) continue;
    const h = w.thickness / 2;
    if ([1, -1].some((sg) => touches([wallPt(w, f.t - f.width / 2, sg * h), wallPt(w, f.t + f.width / 2, sg * h)], rect, 0.03))) covered++;
  }
  return { door, drop: door ? [] : drop.sort(), window: covered > 0, allWindows: wins.length > 0 && covered === wins.length };
}
function pointIn(p: Pt, r: readonly Pt[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// ---- Operationen ----

/**
 * Operationen zu einem Kandidaten (ohne Gruppe; die Oberfläche hängt `group` an). `ids(k)`: Kennung der k-ten neuen Wand. Tausch:
 * room.set für beide Räume (Art und Name aus der Wohnung). Versetzen: wall.draw (neuer Raum mit Art und Name der Quelle, Tür in der
 * ersten), room.set der Quelle auf den Nachbarn, wall.remove mit `clean` zum Nachbarn.
 */
export function roomMoveOps(part: FpModel, units: readonly FpUnit[], plan: Pick<RoomMoveCandidates, 'source' | 'removal'>, cand: RoomMoveCand, ids: (k: number) => string): PlanOp[] {
  const S = part.rooms.find((r) => r.id === plan.source);
  const T = part.rooms.find((r) => r.id === cand.target);
  if (!S || !T) return [];
  const label = (r: { id: string; type: string }): string => dtoRoomOf({ units: units as FpUnit[] }, part, r.id)?.room.label ?? r.type;
  if (cand.kind === 'swap') {
    return [
      { op: 'room.set', id: S.id, type: T.type, label: label(T) },
      { op: 'room.set', id: T.id, type: S.type, label: label(S) }
    ];
  }
  if (!plan.removal) return [];
  const N = part.rooms.find((r) => r.id === plan.removal!.into);
  if (!N) return [];
  const ops: PlanOp[] = cand.dropDoors.map((id): PlanOp => ({ op: 'door.remove', id }));
  ops.push(...cand.walls.map((w, k): PlanOp => ({ op: 'wall.draw', id: ids(k), a: w.a, b: w.b, type: S.type, label: label(S), ...(w.door ? { door: true } : {}) })));
  ops.push({ op: 'room.set', id: S.id, type: N.type, label: label(N) });
  for (const id of plan.removal.walls) ops.push({ op: 'wall.remove', id, clean: true });
  return ops;
}
