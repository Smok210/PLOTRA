// Grundriss-Editor, Grundstufe (Dok. 52 E1): Bearbeitungen als Liste von Operationen auf dem Bauteilmodell einer Variante.
// Reine Funktionen ohne Zustand und ohne DOM: Operationen anwenden, Möbel an Wänden fangen und drehen, Türen auf ihrer Wand
// führen, schnelle Prüfungen. Die Ausgangsfassung (`base`) bleibt unverändert; angezeigt wird immer base + ops.
//
// Koordinaten: Das Modell rechnet je Teilstück in seinem Rahmen (`frame`, siehe floorPlanDto.ts), die Oberfläche in
// gebäudelokalen Metern. toModel/fpModelToBuilding rechnen um. Winkel in Grad gegen den Uhrzeigersinn im Modellrahmen.

import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpRoom, type FpUnit, type FpVariant, type PtM } from './floorPlanDto.js';

import type { PlanOp } from './planEditTypes.js';
import { mergeSharedRooms } from './planSharedRooms.js';
import { moveShaft, shaftsAfter } from './planShaft.js';
import { NEW_DOOR, graphCapable, graphDrawWall, graphMoveCore, graphMoveNode, graphMoveNodes, graphRemoveWall, graphSplitWall, graphTrimWall, wallAddAny, wallMoveAny, wallRemoveAny, wallRests } from './planGraphOps.js';
import { clearGraphFailure, lastGraphFailure, nextUnitType, setGraphFailure, type GraphEditResult } from './planGraph/sync.js';
import { opFailure, restoreOpFailure } from './planGraph/ops.js';
import { applyOpeningOp, checkOpenings, isOpeningOp, lightRoomsOf, markLightRoom, mergeOpeningOps, type OpeningIssueCode } from './planOpening.js';
import { applyBalconyOp, finishBalconies, isBalconyOp } from './planBalcony.js';
import { checkFacades, type FacadeIssueCode } from './planFacade.js';
import { adjustOpenings, openingState, slideDoors, turnDoors, type OpeningState, type PlanAdjustment as OpeningAdjustment } from './planAdjust.js';
import { carryFurniture, carryState, newHits, obstacles, type CarryState } from './planCarry.js';
import { clearDoorSwings, doorFit, doorTriggered, relocateBlocked, swingClear } from './planFit.js';
import { checkClearances, type ClearanceCode, type ClearanceFinding, type ClearanceMode, type CPt } from '@plotra/engine/clearances';
export type { PlanOp } from './planEditTypes.js';
/**
 * automatische Anpassung durch eine Wand-Operation: Türen, Fenster, Möbel (planAdjust.ts) bzw. 'wall': beim Löschen mit `clean`
 * entfernte Wandreste (change 'removed', id leer, Zahl in `count`)
 */
export type PlanAdjustment = OpeningAdjustment | (Omit<OpeningAdjustment, 'kind'> & { kind: 'wall' });

export interface PlanEditResult {
  /** Variante mit bearbeitetem Modell und umbenannten Räumen; `drawing` bleibt die der Ausgangsfassung */
  variant: FpVariant;
  /** bearbeitete Teilstücke des Modells (null: Variante ohne lesbares Modell – nichts bearbeitbar) */
  parts: FpModel[] | null;
  /** Wände, deren Öffnungen sich geändert haben: sie werden ganz aus dem Modell gezeichnet */
  touchedWalls: Set<string>;
  /** entfernte Möbel (Hauptobjekte, mit ihrer Gruppe) */
  removed: Set<string>;
  /** hinzugefügte und getauschte Möbel: gezeichnet aus dem Symbolkatalog (planFurniture.ts), nicht aus `drawing` */
  catalog: Set<string>;
  /** Räume, die durch Einfügen einer Wand neu entstanden sind */
  newRooms: Set<string>;
  /** Operationen, deren Bauteil es in der Ausgangsfassung nicht gibt */
  skipped: number;
  /** Nummern (Index in `ops`) der übersprungenen Operationen; nur mit Modell */
  skippedAt?: number[];
  /** Modell der Ausgangsfassung (nur lesen): Vergleich der Bewegungsflächen-Prüfung („durch die Bearbeitung entstanden“) */
  baseParts?: readonly FpModel[] | null;
  /**
   * Räume eines Altplans mit Basisabweichung (planGraph/sync.ts `based`): beim ersten Eingriff aus den Wänden neu berechnet. Je Raum
   * einmal: Modellraum, Differenz (abgeleitete minus bisherige Fläche, m²) und Nummer der Operation, die ihn neu berechnet hat
   */
  based?: { roomId: string; base: number; op: number }[];
  /**
   * automatische Anpassungen von Türen und Fenstern durch Wand-Operationen (planAdjust.ts): Tür verschoben bzw. schmaler, Fenster
   * verschoben, verkleinert oder ergänzt – je mit der Nummer der Operation
   */
  adjusted?: PlanAdjustment[];
}

export interface PlanIssue {
  id: string;
  code: 'MOEBEL-AUSSERHALB' | 'TUER-PFEILER' | 'TUER-AUSSERHALB' | 'RAUM-ZUGANG' | 'RAUM-DURCHGANG' | OpeningIssueCode | FacadeIssueCode | ClearanceCode;
  message_de: string;
  /** Hinweis (zwischen Mindest- und Empfehlungswert) statt Fehler; fehlt = Fehler */
  severity?: 'error' | 'hint';
  /** zweites Bauteil (Hindernis: Möbel, Wand, Tür) */
  other?: string;
  /** Bewegungsflächen (Dok. 58): Übersetzungsschlüssel und Werte */
  text?: string;
  params?: Record<string, string | number>;
}

/** Prüfmodus der Bewegungsflächen: Standard bzw. barrierefrei nach DIN 18040-2 (BF, R) */
/** clearanceMode: Prüfmodus der Bewegungsflächen; state: Landesrecht (SN/BY/MBO) für das Rettungsfenster, fehlt = MBO */
export interface PlanCheckOptions { clearanceMode?: ClearanceMode; state?: string | null }

/** kleinster Pfeiler zwischen zwei Öffnungen bzw. zum Wandende (wie die Prüfregel PFEILER des Generators) */
export const MIN_PIER_M = 0.115;
/** Abstand, in dem ein Möbel an eine Wandfläche gefangen wird */
export const SNAP_M = 0.3;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const normDeg = (d: number): number => r3(((d % 360) + 360) % 360);

/** gebäudelokaler Punkt → Modellrahmen des Teilstücks */
export function toModel(frame: FpModel['frame'], p: PtM): FpModelPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}

interface WallAxis { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): WallAxis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
/** Lage längs (ab a) und quer (links positiv) zur Achse */
const onAxis = (ax: WallAxis, p: FpModelPt): { t: number; offset: number } => {
  const dx = p[0] - ax.w.a[0], dy = p[1] - ax.w.a[1];
  return { t: dx * ax.ex + dy * ax.ey, offset: dx * -ax.ey + dy * ax.ex };
};

export const partOfFurniture = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.furniture.some((f) => f.id === id));
export const partOfDoor = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.doors.some((d) => d.id === id));
export const partOfRoom = (parts: readonly FpModel[], id: string): FpModel | undefined => parts.find((p) => p.rooms.some((r) => r.id === id));

/** Mitte der Rückseite eines Möbels im Modellrahmen; ohne Bezugswand null (nicht bearbeitbar) */
export function furnitureBack(part: FpModel, f: FpModelFurniture): FpModelPt | null {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  return w ? fpWallPoint(w, f.t, f.offset) : null;
}
/** Umriss eines Möbels (Länge w längs der Drehrichtung, Tiefe d quer dazu) als Ring im Modellrahmen */
export function furnitureRect(part: FpModel, f: FpModelFurniture): FpModelPt[] | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const rad = (f.rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad);
  const h = f.w / 2;
  return [
    [back[0] - lx * h, back[1] - ly * h],
    [back[0] + lx * h, back[1] + ly * h],
    [back[0] + lx * h - ly * f.d, back[1] + ly * h + lx * f.d],
    [back[0] - lx * h - ly * f.d, back[1] - ly * h + lx * f.d]
  ];
}

/** Möbel greifen nicht in Wandbänder: so tief dürfen sie hineinragen, bevor sie zurückgeschoben werden */
const COLLIDE_M = 0.001;
/** Wandarten, die beim Fangen und bei der Kollision zählen (virtuelle Kanten sind offen) */
const solid = (w: FpModelWall): boolean => w.kind !== 'virtuell' && w.thickness > 0;
/** Drehwinkel (Grad), bei dem die Tiefe eines Möbels in Richtung `n` zeigt (Rückseite an einer Fläche mit Normale n) */
const degFacing = (n: FpModelPt): number => (Math.atan2(-n[0], n[1]) * 180) / Math.PI;
/** kleinster Winkelabstand zweier Drehungen (Grad, 0–180) */
const angleDiff = (a: number, b: number): number => { const d = Math.abs((((a - b) % 360) + 540) % 360 - 180); return d; };

/** Wandband (Achse ± halbe Stärke, Enden um die halbe Stärke verlängert) im Modellrahmen */
function wallBandM(ax: WallAxis): FpModelPt[] {
  const e = ax.w.thickness / 2;
  return [[-e, -e], [ax.len + e, -e], [ax.len + e, e], [-e, e]].map(([t, o]) => fpWallPoint(ax.w, t!, o!));
}
/** Umriss aus Mitte, Drehung und Maßen (Länge längs der Drehrichtung) */
function rectAt(c: FpModelPt, rotation: number, w: number, d: number): FpModelPt[] {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad) * (w / 2), ly = Math.sin(rad) * (w / 2);
  const dx = -Math.sin(rad) * (d / 2), dy = Math.cos(rad) * (d / 2);
  return [[c[0] - lx - dx, c[1] - ly - dy], [c[0] + lx - dx, c[1] + ly - dy], [c[0] + lx + dx, c[1] + ly + dy], [c[0] - lx + dx, c[1] - ly + dy]];
}
/** Projektion eines Rings auf die Richtung u: [min, max] */
const proj = (r: readonly FpModelPt[], u: FpModelPt): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const p of r) { const s = p[0] * u[0] + p[1] * u[1]; lo = Math.min(lo, s); hi = Math.max(hi, s); }
  return [lo, hi];
};
/**
 * Kleinste Verschiebung, die das Rechteck `r` aus dem konvexen Band `band` herausschiebt (Trennachsen); null ohne Überdeckung.
 * Geschoben wird zur Seite, auf der `toward` (Mitte des Möbels vor dem Schieben) liegt, sonst wanderte es durch die Wand.
 */
function pushOut(r: readonly FpModelPt[], band: readonly FpModelPt[], toward: FpModelPt, only?: FpModelPt): FpModelPt | null {
  let best: FpModelPt | null = null, bestLen = Infinity;
  const axes: FpModelPt[] = only ? [only] : [];
  if (!only) for (const ring of [r, band]) for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > 1e-9) axes.push([-(q[1] - p[1]) / l, (q[0] - p[0]) / l]);
  }
  const bc: FpModelPt = [band.reduce((s, p) => s + p[0], 0) / band.length, band.reduce((s, p) => s + p[1], 0) / band.length];
  for (const u of axes) {
    const [r0, r1] = proj(r, u), [b0, b1] = proj(band, u);
    const ov = Math.min(r1, b1) - Math.max(r0, b0);
    if (ov <= COLLIDE_M) return null;
    // Richtung: weg vom Band, zur Seite der Mitte
    const side = (toward[0] - bc[0]) * u[0] + (toward[1] - bc[1]) * u[1];
    const move = side >= 0 ? b1 - r0 : b0 - r1;
    if (Math.abs(move) < bestLen) { bestLen = Math.abs(move); best = [u[0] * move, u[1] * move]; }
  }
  return best;
}

/**
 * Lage eines Möbels aus der Mitte seiner Rückseite (Modellrahmen) und seiner Drehung (E0, Dok. 56 §2):
 * - Fang: liegt eine Wandfläche näher als SNAP_M an der Lage, in der die Rückseite an ihr stünde, steht das Möbel mit der Rückseite
 *   an dieser Fläche – auch an der Wand vor ihm oder (mit `turn`, beim Ziehen) an einer Querwand; die Drehung folgt der Wand.
 *   Möbel dürfen dabei den Raum wechseln.
 * - Kollision: Wandbänder (Achse ± halbe Stärke) sind hart, das Möbel wird an die Wandfläche geklemmt statt hineinzurutschen; an der
 *   Wand nur längs der Wand. In Ecken fängt die Seite zusätzlich an der Querwand (zwei Wände).
 * - frei im Raum: bezogen auf die nächste parallele Wand dahinter bzw. die bisherige Bezugswand.
 */
export function placeFurniture(part: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number, opts: { turn?: boolean; rooms?: readonly (readonly PtM[])[]; faceSnap?: boolean } = {}): FurniturePlacement {
  const face = opts.faceSnap ?? true;
  const pl = placeAt(part, f, back, rotation, opts.turn ?? false, face);
  // Raumgrenze (E0): mit Raumpolygonen bleibt das Möbel ganz in einem Raum, und es wechselt den Raum nur durch eine Tür bzw.
  // Wandöffnung (der Weg seiner Mitte von der bisherigen Lage kreuzt keine Wand) – sonst gilt die letzte gültige Lage auf dem Weg
  // dorthin (wie eine harte Kante). Steht es schon vorher nicht ganz in einem Raum, gilt das Ziel ohne Grenze.
  const rooms = opts.rooms;
  if (!rooms?.length) return pl;
  const c0 = furnitureCenter(part, f);
  if (!c0 || !insideRoom(part, f, rooms)) return pl;
  const ok = (q: FurniturePlacement): boolean => { const c = furnitureCenter(part, { ...f, ...q }); return !!c && insideRoom(part, { ...f, ...q }, rooms) && !wallBetween(part, c0, c); };
  if (ok(pl)) return pl;
  // auf dem Weg der Mitte suchen (Rückseite je Schritt aus der Mitte und der gezogenen Drehung)
  const rad = (rotation * Math.PI) / 180, dx = -Math.sin(rad) * (f.d / 2), dy = Math.cos(rad) * (f.d / 2);
  const cT: FpModelPt = [back[0] + dx, back[1] + dy];
  // Gültig ist der Weg wegen des Fangs an Wandflächen nicht durchgehend: eine Halbierung landete oft kurz hinter dem Start, und das
  // Möbel sprang beim Weiterziehen zurück (Prüfdurchlauf editSweep 19.12.2026). Daher abtasten, die weiteste gültige Lage nehmen,
  // dahinter fein nachschärfen; nie eine Lage, die weiter vom Ziel liegt als die bisherige.
  const at = (k: number): FurniturePlacement => placeAt(part, f, [c0[0] + (cT[0] - c0[0]) * k - dx, c0[1] + (cT[1] - c0[1]) * k - dy], rotation, opts.turn ?? false, face);
  const stay: FurniturePlacement = { t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId, snapped: false };
  const N = 16;
  let best: FurniturePlacement | null = null, kBest = 0;
  for (let i = N - 1; i >= 1; i--) {
    const q = at(i / N);
    if (ok(q)) { best = q; kBest = i / N; break; }
  }
  let lo = kBest, hi = Math.min(1, kBest + 1 / N);
  for (let i = 0; i < 6; i++) {
    const k = (lo + hi) / 2;
    const q = at(k);
    if (ok(q)) { lo = k; best = q; } else hi = k;
  }
  if (!best) return stay;
  const cb = furnitureCenter(part, { ...f, ...best });
  if (!cb || Math.hypot(cb[0] - cT[0], cb[1] - cT[1]) > Math.hypot(c0[0] - cT[0], c0[1] - cT[1]) + 1e-6) return stay;
  return best;
}

/** Mitte eines Möbels im Modellrahmen */
function furnitureCenter(part: FpModel, f: FpModelFurniture): FpModelPt | null {
  const r = furnitureRect(part, f);
  return r ? [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2] : null;
}
/** kreuzt die Strecke p–q eine Wand (nicht virtuell) außerhalb ihrer Türen und Wandöffnungen? */
function wallBetween(part: FpModel, p: FpModelPt, q: FpModelPt): boolean {
  for (const w of part.walls) {
    if (!solid(w)) continue;
    const ax = axisOf(w);
    if (!(ax.len > 0)) continue;
    const a = onAxis(ax, p), b = onAxis(ax, q);
    if ((a.offset > 0) === (b.offset > 0) || Math.abs(b.offset - a.offset) < 1e-9) continue;
    const t = a.t + ((b.t - a.t) * a.offset) / (a.offset - b.offset);
    if (t < -w.thickness / 2 || t > ax.len + w.thickness / 2) continue;
    const gaps = [...part.doors, ...(part.openings ?? [])].filter((d) => d.wallId === w.id);
    if (!gaps.some((d) => Math.abs(t - d.t) <= d.width / 2)) return true;
  }
  return false;
}
export type FurniturePlacement = { t: number; offset: number; rotation: number; refWallId: string | null; snapped: boolean };

/** steht das Möbel ganz in einem Raum (Ecken im Raum der Mitte, 3 cm Spiel wie die Prüfung MOEBEL-AUSSERHALB)? */
export function insideRoom(part: FpModel, f: FpModelFurniture, rooms: readonly (readonly PtM[])[]): boolean {
  const rect = furnitureRect(part, f);
  if (!rect) return true;
  const ring = rect.map((p) => fpModelToBuilding(part.frame, p));
  const c = { x: ring.reduce((a, p) => a + p.x, 0) / 4, y: ring.reduce((a, p) => a + p.y, 0) / 4 };
  const poly = rooms.find((r) => r.length >= 3 && inRing(c, r));
  return !!poly && ring.every((b) => inRing(b, poly) || distToRing(b, poly) <= 0.03);
}

/**
 * Frei stehende Tische: an einer Querwand stehen sie mit der Stirnseite an der Wand und behalten ihre Drehung, statt sich mit der
 * Langseite an die Wand zu drehen (Nutzer 13.12.2026: „Tische drehen sich immer um 90° und spucken einen Fehler aus“ – die
 * Stuhlseite stand dann an der Wand).
 */
const END_TO_WALL = new Set(['esstisch', 'couchtisch']);

/** `faceSnap` false (E1: Fangart „Wandfläche“ aus bzw. Maßeingabe): kein Fang an Wandflächen, die Wandbänder bleiben hart */
function placeAt(part: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number, turnOk: boolean, faceSnap = true): FurniturePlacement {
  const opts = { turn: turnOk };
  let rad = (rotation * Math.PI) / 180;
  // Mitte des Möbels: bleibt beim Ausrichten an einer anderen Wand stehen
  let c: FpModelPt = [back[0] - Math.sin(rad) * (f.d / 2), back[1] + Math.cos(rad) * (f.d / 2)];
  const walls = part.walls.filter(solid).map(axisOf).filter((ax) => ax.len > 0);
  const bands = new Map(walls.map((ax) => [ax.w.id, wallBandM(ax)]));

  // Fang: Wandfläche hinter dem Möbel (gleiche Drehung), vor ihm (Drehung + 180°) bzw. quer (± 90°, nur beim Ziehen)
  let snap: { ax: WallAxis; side: 1 | -1; deg: number; score: number } | null = null;
  /** Tisch mit der Stirnseite an einer Querwand: neue Mitte und auf die Wand ausgerichtete Drehung */
  let endSnap: { c: FpModelPt; deg: number; score: number } | null = null;
  const endToWall = END_TO_WALL.has(f.type);
  for (const ax of faceSnap ? walls : []) {
    for (const side of [1, -1] as const) {
      const n: FpModelPt = [-ax.ey * side, ax.ex * side];
      const deg = degFacing(n);
      const turn = angleDiff(deg, rotation);
      // gleiche Drehung; umgedreht und quer nur beim Ziehen (Drehen und Pfeiltasten behalten die Drehung). Schiefe Wände: Drehung folgt der Wand, wenn sie höchstens 15° abweicht
      const k = Math.round(turn / 90);
      if (Math.abs(turn - k * 90) > 15 || (!opts.turn && k !== 0)) continue;
      const { t, offset } = onAxis(ax, c);
      if (endToWall && Math.abs(k) === 1) {
        // Stirnseite an der Wand: Abstand der Mitte = halbe Länge; die Tischkante muss mindestens 0,1 m an der Wand anliegen
        const gapE = offset * side - ax.w.thickness / 2 - f.w / 2;
        if (offset * side <= ax.w.thickness / 2 || Math.abs(gapE) > SNAP_M) continue;
        if (t < -f.d / 2 + 0.1 - ax.w.thickness / 2 || t > ax.len + f.d / 2 - 0.1 + ax.w.thickness / 2) continue;
        const footE = fpWallPoint(ax.w, Math.max(0, Math.min(ax.len, t)), side * ax.w.thickness / 2);
        if (walls.some((o) => o !== ax && crosses(o, c, footE))) continue;
        // Längsrichtung zeigt zur bzw. weg von der Wand: Drehung genau quer zur Wand
        const degE = normDeg(angleDiff(deg + 90, rotation) <= angleDiff(deg - 90, rotation) ? deg + 90 : deg - 90);
        const scoreE = Math.abs(gapE);
        if (!endSnap || scoreE < endSnap.score) endSnap = { c: fpWallPoint(ax.w, t, side * (ax.w.thickness / 2 + f.w / 2)), deg: degE, score: scoreE };
        continue;
      }
      if (offset * side <= ax.w.thickness / 2) continue; // Mitte liegt nicht vor dieser Fläche
      const gap = offset * side - ax.w.thickness / 2 - f.d / 2;
      if (Math.abs(gap) > SNAP_M) continue;
      // die Rückseite muss mindestens 0,1 m an der Wand anliegen
      if (t < -f.w / 2 + 0.1 - ax.w.thickness / 2 || t > ax.len + f.w / 2 - 0.1 + ax.w.thickness / 2) continue;
      // zwischen Mitte und Fläche darf keine andere Wand liegen (Fang durch eine Wand hindurch)
      const foot = fpWallPoint(ax.w, Math.max(0, Math.min(ax.len, t)), side * ax.w.thickness / 2);
      if (walls.some((o) => o !== ax && crosses(o, c, foot))) continue;
      const score = Math.abs(gap) + (k === 0 ? 0 : k === 2 ? 0.12 : 0.08);
      if (!snap || score < snap.score) snap = { ax, side, deg: k === 0 ? rotation : deg, score };
    }
  }
  // Stirnseite näher an ihrer Wand als die Rückseite an einer Wand: Lage wie frei im Raum (Wandbänder hart), Mitte an der Wand
  if (endSnap && (!snap || endSnap.score < snap.score)) {
    c = endSnap.c;
    rotation = endSnap.deg;
    rad = (rotation * Math.PI) / 180;
    snap = null;
  }
  if (snap) {
    const { ax, side } = snap;
    const rot = snap.deg;
    const u: FpModelPt = [ax.ex, ax.ey];
    let t = onAxis(ax, c).t;
    const at = (tt: number): FpModelPt => fpWallPoint(ax.w, tt, side * (ax.w.thickness / 2 + f.d / 2));
    const nd: FpModelPt = [-ax.ey * side, ax.ex * side];
    // liegt die Querwand quer zur Wand neben dem Möbel (Überdeckung in der Tiefe)? Sonst steht sie woanders im Grundriss
    // (anderer Raum, gleiche Höhe) und darf das Möbel nicht längs der Wand aufhalten oder wegschieben
    const beside = (band: readonly FpModelPt[], r: readonly FpModelPt[], min: number): boolean => {
      const [d0, d1] = proj(band, nd), [q0, q1] = proj(r, nd);
      return Math.min(d1, q1) - Math.max(d0, q0) >= min;
    };
    // längs der Wand aus Querwänden herausschieben, dann die Seite an die nächste Querwand fangen (Ecke)
    for (let i = 0; i < 3; i++) {
      let moved = false;
      for (const o of walls) {
        if (o === ax || Math.abs(o.ex * ax.ey - o.ey * ax.ex) < 0.5) continue;
        const r = rectAt(at(t), rot, f.w, f.d);
        if (!beside(bands.get(o.w.id)!, r, COLLIDE_M)) continue;
        const v = pushOut(r, bands.get(o.w.id)!, c, u);
        if (v) { t += v[0] * u[0] + v[1] * u[1]; moved = true; }
      }
      if (!moved) break;
    }
    let corner: number | null = null;
    const r = rectAt(at(t), rot, f.w, f.d);
    const [r0, r1] = proj(r, u);
    for (const o of walls) {
      if (o === ax || Math.abs(o.ex * ax.ey - o.ey * ax.ex) < 0.5) continue;
      const band = bands.get(o.w.id)!;
      if (!beside(band, r, 0.05)) continue; // liegt nicht neben dem Möbel
      const [b0, b1] = proj(band, u);
      const gapR = b0 - r1, gapL = r0 - b1;
      if (gapR >= -COLLIDE_M && gapR <= SNAP_M && (corner === null || Math.abs(gapR) < Math.abs(corner))) corner = gapR;
      if (gapL >= -COLLIDE_M && gapL <= SNAP_M && (corner === null || Math.abs(gapL) < Math.abs(corner))) corner = -gapL;
    }
    if (corner !== null) {
      const t2 = t + corner;
      const r2 = rectAt(at(t2), rot, f.w, f.d);
      if (!walls.some((o) => o !== ax && pushOut(r2, bands.get(o.w.id)!, c))) t = t2;
    }
    return { t: r3(t), offset: r3((side * ax.w.thickness) / 2), rotation: normDeg(rot), refWallId: ax.w.id, snapped: true };
  }

  // frei: aus allen Wandbändern herausschieben (kleinste Verschiebung, zur Seite der Mitte)
  const c0 = c;
  for (let i = 0; i < 4; i++) {
    let moved = false;
    for (const ax of walls) {
      const v = pushOut(rectAt(c, rotation, f.w, f.d), bands.get(ax.w.id)!, c0);
      if (v) { c = [c[0] + v[0], c[1] + v[1]]; moved = true; }
    }
    if (!moved) break;
  }
  const b: FpModelPt = [c[0] + Math.sin(rad) * (f.d / 2), c[1] - Math.cos(rad) * (f.d / 2)];
  // Bezug: nächste parallele Wand hinter dem Möbel, sonst die bisherige Bezugswand
  const lx = Math.cos(rad), ly = Math.sin(rad);
  let ref: WallAxis | undefined;
  let refDist = Infinity;
  for (const ax of walls) {
    if (Math.abs(lx * ax.ey - ly * ax.ex) > 0.02) continue;
    const { t, offset } = onAxis(ax, b);
    if (t < -f.w / 2 || t > ax.len + f.w / 2) continue;
    const sign = offset >= 0 ? 1 : -1;
    if (sign * (-ax.ey * -ly + ax.ex * lx) < 0.5) continue;
    if (Math.abs(offset) < refDist) { refDist = Math.abs(offset); ref = ax; }
  }
  ref ??= f.refWallId ? part.walls.filter((w) => w.id === f.refWallId).map(axisOf)[0] : undefined;
  if (!ref) return { t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId, snapped: false };
  const { t, offset } = onAxis(ref, b);
  return { t: r3(t), offset: r3(offset), rotation: normDeg(rotation), refWallId: ref.w.id, snapped: false };
}

/** schneidet die Strecke p–q die Achse der Wand (ohne die Wandenden)? Dann läge die Wand zwischen Möbel und Fläche */
function crosses(ax: WallAxis, p: FpModelPt, q: FpModelPt): boolean {
  const a = onAxis(ax, p), b = onAxis(ax, q);
  if ((a.offset > 0) === (b.offset > 0) || Math.abs(b.offset - a.offset) < 1e-9) return false;
  const t = a.t + ((b.t - a.t) * a.offset) / (a.offset - b.offset);
  return t > 0.02 && t < ax.len - 0.02;
}

/** Möbel um seine Mitte um `deltaDeg` drehen (Vielfache von 90°), danach wie beim Verschieben fangen */
export function rotateFurniture(part: FpModel, f: FpModelFurniture, deltaDeg: number, rooms?: readonly (readonly PtM[])[]): FurniturePlacement | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const r0 = (f.rotation * Math.PI) / 180, r1 = ((f.rotation + deltaDeg) * Math.PI) / 180;
  const c: FpModelPt = [back[0] - Math.sin(r0) * (f.d / 2), back[1] + Math.cos(r0) * (f.d / 2)];
  const nb: FpModelPt = [c[0] + Math.sin(r1) * (f.d / 2), c[1] - Math.cos(r1) * (f.d / 2)];
  return fitRotatedInRoom(part, f, placeFurniture(part, f, nb, f.rotation + deltaDeg), rooms);
}

/**
 * Gedrehtes Möbel ganz im Raum (Nutzer 19.12.2026: „Möbel drehen ebenso überprüfen“ – ein langer Einbauschrank bzw. eine Küchenzeile
 * ragte um die Mitte gedreht durch die Wand aus dem Raum): stand es vorher ganz in einem Raum und tut es gedreht nicht mehr, rückt es
 * mit derselben Drehung zum nächsten Platz, an dem es ganz im Raum steht (längs, quer und schräg, ohne durch eine Wand); null, wenn es
 * in dieser Drehung nirgends in der Nähe Platz hat. Ohne Raumpolygone bzw. außerhalb schon vorher: die Lage unverändert.
 */
export function fitRotatedInRoom(part: FpModel, f: FpModelFurniture, pl: FurniturePlacement, rooms?: readonly (readonly PtM[])[]): FurniturePlacement | null {
  if (!rooms?.length || !insideRoom(part, f, rooms)) return pl;
  const g = { ...f, ...pl };
  if (insideRoom(part, g, rooms)) return pl;
  const c = furnitureCenter(part, g);
  if (!c) return null;
  const r = (pl.rotation * Math.PI) / 180;
  const u: FpModelPt = [Math.cos(r), Math.sin(r)], n: FpModelPt = [-Math.sin(r), Math.cos(r)];
  const dirs: FpModelPt[] = [u, [-u[0], -u[1]], n, [-n[0], -n[1]]];
  for (const a of [1, -1]) for (const b of [1, -1]) { const x = a * u[0] + b * n[0], y = a * u[1] + b * n[1], l = Math.hypot(x, y); dirs.push([x / l, y / l]); }
  const maxS = Math.max(f.w, f.d) / 2 + 0.1;
  for (let s = 0.05; s <= maxS + 1e-9; s += 0.05) {
    for (const d of dirs) {
      const c1: FpModelPt = [c[0] + d[0] * s, c[1] + d[1] * s];
      if (wallBetween(part, c, c1)) continue;
      const q = placeAt(part, f, [c1[0] + Math.sin(r) * (f.d / 2), c1[1] - Math.cos(r) * (f.d / 2)], pl.rotation, false, true);
      if (Math.abs(((q.rotation - pl.rotation + 540) % 360) - 180) > 0.5) continue;
      // der Fang an einer Wandfläche bzw. das Wandband darf es nicht weiter tragen als bis kurz hinter den Versuchspunkt
      const cq = furnitureCenter(part, { ...f, ...q });
      if (!cq || Math.hypot(cq[0] - c1[0], cq[1] - c1[1]) > 0.2 || wallBetween(part, c, cq)) continue;
      if (insideRoom(part, { ...f, ...q }, rooms)) return q;
    }
  }
  return null;
}

/** zulässige Lage einer Tür auf ihrer Wand, möglichst nah an `t`: innerhalb der Wand, mit Pfeiler zu den anderen Öffnungen */
export function clampDoorT(part: FpModel, d: FpModelDoor, t: number): number {
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return d.t;
  const len = axisOf(w).len;
  const h = d.width / 2;
  const lo = h + MIN_PIER_M, hi = len - h - MIN_PIER_M;
  if (hi < lo) return d.t;
  // gesperrte Bereiche für die Türmitte: andere Öffnungen ± (eigene halbe Breite + Pfeiler)
  const blocked: [number, number][] = [];
  const others = [...part.doors.filter((x) => x.id !== d.id), ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === d.wallId);
  for (const o of others) {
    // deckungsgleiche Öffnung (Fenstertür zur Freisitztür) zählt nicht gegen sich selbst
    blocked.push([o.t - o.width / 2 - h - MIN_PIER_M, o.t + o.width / 2 + h + MIN_PIER_M]);
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const free: [number, number][] = [];
  let cur = lo;
  for (const [b0, b1] of blocked) {
    if (b0 > cur) free.push([cur, Math.min(b0, hi)]);
    cur = Math.max(cur, b1);
    if (cur >= hi) break;
  }
  if (cur < hi) free.push([cur, hi]);
  const ok = free.filter(([a, b]) => b >= a);
  if (!ok.length) return d.t;
  let best = d.t, bd = Infinity, seg: [number, number] = [d.t, d.t];
  for (const [a, b] of ok) {
    const c = Math.max(a, Math.min(b, t));
    if (Math.abs(c - t) < bd) { bd = Math.abs(c - t); best = c; seg = [a, b]; }
  }
  // auf Millimeter runden, am Rand aber nach innen – sonst fehlt dem Pfeiler ein halber Millimeter und die Prüfung schlägt an
  const r = r3(best);
  if (r > seg[1]) return Math.floor(seg[1] * 1000) / 1000;
  if (r < seg[0]) return Math.ceil(seg[0] * 1000) / 1000;
  return r;
}

/** Lage für eine neue Tür der Breite `width` auf der Wand, möglichst nah an `t`, mit Pfeilern; null, wenn kein Platz ist */
export function freeDoorT(part: FpModel, wallId: string, width: number, t: number): number | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const probe: FpModelDoor = { id: '', wallId, t, width, height: 0, clearWidth: 0, clearHeight: 0, hinge: 'a', swing: 'in', swingInto: null, kind: 'innen', rooms: [null, null] };
  const c = clampDoorT(part, probe, t);
  const len = axisOf(w).len, h = width / 2;
  if (c - h < MIN_PIER_M - 1e-6 || c + h > len - MIN_PIER_M + 1e-6) return null;
  const others = [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === wallId);
  return others.some((o) => Math.abs(o.t - c) < (o.width + width) / 2 + MIN_PIER_M - 1e-6) ? null : c;
}

function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function distToRing(p: PtM, ring: readonly PtM[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
}

/** Raum der Variante (units[].rooms), in dem der Punkt des Modellraums liegt: [Wohnungsindex im Array, Raumindex] */
export function dtoRoomOf(v: Pick<FpVariant, 'units'>, part: FpModel, modelRoomId: string): { ui: number; ri: number; room: FpRoom } | null {
  const mr = part.rooms.find((r) => r.id === modelRoomId);
  if (!mr) return null;
  const p = fpModelToBuilding(part.frame, mr.at);
  const hitUnit = (q: PtM): number => v.units.findIndex((u) => u.rooms.some((r) => r.polygon.length >= 3 && inRing(q, r.polygon)));
  // Nutzer 04.12.2026: ein Raum wählte manchmal den Raum einer anderen Wohnung – der Punkt eines Modellraums liegt nach einer
  // Bearbeitung oder an einer Wohnungstrennwand auch einmal in der Nachbarwohnung. Die Wohnung ergibt sich aus der Mehrheit der
  // Räume derselben Wohnung im Modell; nur in ihr wird gesucht (Raum mit dem Punkt, sonst der nächste bis 0,5 m)
  if (mr.unitId) {
    const votes = new Map<number, number>();
    for (const r of part.rooms) {
      if (r.unitId !== mr.unitId) continue;
      const ui = hitUnit(fpModelToBuilding(part.frame, r.at));
      if (ui >= 0) votes.set(ui, (votes.get(ui) ?? 0) + 1);
    }
    let ui = -1, n = 0;
    for (const [k, c] of votes) if (c > n) (ui = k), (n = c);
    if (ui >= 0) {
      const rooms = v.units[ui]!.rooms;
      for (let ri = 0; ri < rooms.length; ri++) if (rooms[ri]!.polygon.length >= 3 && inRing(p, rooms[ri]!.polygon)) return { ui, ri, room: rooms[ri]! };
      let best = -1, bd = 0.5;
      for (let ri = 0; ri < rooms.length; ri++) {
        if (rooms[ri]!.polygon.length < 3) continue;
        const dd = distToRing(p, rooms[ri]!.polygon);
        if (dd < bd) (bd = dd), (best = ri);
      }
      if (best >= 0) return { ui, ri: best, room: rooms[best]! };
    }
  }
  for (let ui = 0; ui < v.units.length; ui++) {
    const rooms = v.units[ui]!.rooms;
    for (let ri = 0; ri < rooms.length; ri++) if (rooms[ri]!.polygon.length >= 3 && inRing(p, rooms[ri]!.polygon)) return { ui, ri, room: rooms[ri]! };
  }
  return null;
}

/** Grenzen beim Nachrechnen auf dem Server (Dok. 57 E4); der Browser ruft ohne */
export interface ApplyPlanOpsOptions {
  /** Zeitpunkt (Date.now()), ab dem vor der nächsten Operation abgebrochen wird (PlanOpsTimeout) */
  deadline?: number;
}
/** Abbruch beim Nachrechnen: Zeitlimit überschritten, `done` Operationen waren angewendet */
export class PlanOpsTimeout extends Error {
  constructor(readonly done: number, readonly total: number) {
    super(`plan edit replay timed out after ${done} of ${total} operations`);
    this.name = 'PlanOpsTimeout';
  }
}

/** Gruppe „Raum versetzen“ bzw. „Räume tauschen“ (g<n>:roommove, g<n>:roomswap) */
const ROOM_DRAG_GROUP = /:(roommove|roomswap)$/;

/**
 * Zwischenstände (Nutzer 11.12.2026: „Räume zusammenlegen dauert 3–5 Sekunden … die Geschwindigkeit sollte an oberster Stelle stehen“):
 * jeder Schritt im Editor rechnet die ganze Bearbeitung ab der Ausgangsfassung nach (rund 4 ms je Operation), ein Zusammenlegen samt
 * Automatik ein gutes Dutzend Mal. Gemerkt wird je Ausgangsfassung der Endstand der letzten Aufrufe; beginnt eine neue Liste mit
 * derselben Folge (an einer Abschnittsgrenze), geht es dort weiter – gleiches Ergebnis, nur die neuen Operationen kosten.
 */
interface PlanCheckpoint {
  /** Wohnungen der Ausgangsfassung (Bezug): gemerkt wird je Modell, gilt nur mit denselben Wohnungen */
  baseUnits: unknown;
  keys: string[];
  parts: string;
  units: string;
  roomAlias: Map<string, string>;
  capable: boolean[];
  skipped: number;
  skippedAt: number[];
  touchedWalls: string[];
  removed: string[];
  catalog: string[];
  newRooms: string[];
  based: NonNullable<PlanEditResult['based']>;
  adjusted: PlanAdjustment[];
  graphFailure: string | null;
  opFailure: string | null;
  /** Räume mit geänderter Belichtung (planOpening.ts markLightRoom, für checkOpenings) */
  light: string[];
}
/** je Modell der Ausgangsfassung (bleibt beim Kopieren der Variante erhalten, anders als die Variante selbst) */
const CHECKPOINTS = new WeakMap<object, PlanCheckpoint[]>();
const memoKey = (base: FpVariant): object | null => (base.model && typeof base.model === 'object' ? (base.model as object) : null);
const CHECKPOINTS_PER_BASE = 6;
/** Schlüssel einer Operation (gemerkt: Operationen werden nie verändert, der Verlauf wächst – jedes applyPlanOps serialisierte sonst alle) */
const OP_KEYS = new WeakMap<PlanOp, string>();
const opKey = (o: PlanOp): string => { let k = OP_KEYS.get(o); if (k === undefined) OP_KEYS.set(o, (k = JSON.stringify(o))); return k; };
/** längster gemerkter Stand, dessen Operationen ein Anfang von `keys` sind und an einer Abschnittsgrenze enden */
function findCheckpoint(base: FpVariant, ops: readonly PlanOp[], keys: readonly string[]): PlanCheckpoint | null {
  let best: PlanCheckpoint | null = null;
  const mk = memoKey(base);
  for (const c of mk ? CHECKPOINTS.get(mk) ?? [] : []) {
    const n = c.keys.length;
    if (c.baseUnits !== base.units) continue;
    if (n > keys.length || (best && n <= best.keys.length)) continue;
    // die nächste Operation darf die Gruppe der letzten gemerkten nicht fortsetzen (sonst würde der Abschnitt anders abgestimmt)
    if (n < ops.length && n > 0 && ops[n]!.group !== undefined && ops[n]!.group === ops[n - 1]!.group) continue;
    let same = true;
    for (let k = 0; k < n && same; k++) same = c.keys[k] === keys[k];
    if (same) best = c;
  }
  return best;
}
function storeCheckpoint(base: FpVariant, c: PlanCheckpoint): void {
  const mk = memoKey(base);
  if (!mk) return;
  const list = (CHECKPOINTS.get(mk) ?? []).filter((x) => x.keys.length !== c.keys.length || x.keys.some((k, i) => k !== c.keys[i]));
  list.unshift(c);
  CHECKPOINTS.set(mk, list.slice(0, CHECKPOINTS_PER_BASE));
}
/** gemerkte Zwischenstände verwerfen (Tests: Laufzeit ohne Speicher messen) */
export function clearPlanCheckpoints(base: FpVariant): void { const mk = memoKey(base); if (mk) CHECKPOINTS.delete(mk); }

/** Operationen auf die Ausgangsfassung anwenden */
export function applyPlanOps(base: FpVariant, ops: readonly PlanOp[], opts: ApplyPlanOpsOptions = {}): PlanEditResult {
  const parsed = parseFpModel(base);
  if (!parsed) return { variant: base, parts: null, touchedWalls: new Set(), removed: new Set(), catalog: new Set(), newRooms: new Set(), skipped: ops.length };
  const keys = opts.deadline === undefined ? ops.map(opKey) : [];
  // mit Zeitlimit (Server, replayPlanEdit) immer ab der Ausgangsfassung und ohne Speicher
  const memo = opts.deadline === undefined;
  const ck = memo ? findCheckpoint(base, ops, keys) : null;
  const touchedWalls = new Set<string>(ck?.touchedWalls);
  const removed = new Set<string>(ck?.removed);
  const catalog = new Set<string>(ck?.catalog);
  const newRooms = new Set<string>(ck?.newRooms);
  // tiefe Kopie: Operationen ändern Wände, Türen, Räume, Freisitze an Ort und Stelle – die Ausgangsfassung (oft reaktiver Zustand) darf
  // dabei nie mitverändert werden (sonst Svelte state_unsafe_mutation und eine verfälschte eingefrorene Fassung)
  const parts: FpModel[] = JSON.parse(ck ? ck.parts : JSON.stringify(parsed)) as FpModel[];
  /** Wände der Ausgangsfassung (ein wall.remove mit clean auf eine davon, die schon mitgenommen ist, ist erledigt; unbekannte Kennungen bleiben Fehler) */
  const wasWall = new Set(parsed.flatMap((p) => p.walls.map((w) => w.id)));
  // Räume mit gemeinsamem Polygon der Variante (Diele und Flur) im Modell zu einem zusammenführen (planSharedRooms.ts)
  const roomAlias = ck ? new Map(ck.roomAlias) : mergeSharedRooms(parts, base.units);
  if (ck) for (const id of ck.light) markLightRoom(parts, id);
  let units = ck ? (JSON.parse(ck.units) as FpUnit[]) : base.units;
  let skipped = ck?.skipped ?? 0;
  const skippedAt: number[] = ck ? [...ck.skippedAt] : [];
  // Wandgraph je Teilstück, wenn er die Räume der Ausgangsfassung wiedergibt (sonst – Lücken im Modell, schiefe Ecken mit anders
  // geschnittenen Polygonen – rechnen die bisherigen Operationen wie bisher mit Polygonen; die neuen nur über den Graphen)
  const capable = new Map(parts.map((p, k) => [p, ck ? ck.capable[k] ?? false : graphCapable(p, base.units)] as const));
  const useGraph = (part: FpModel): boolean => capable.get(part) ?? false;
  /** Wände, die die laufende Wand-Operation geändert bzw. angelegt hat (Möbel nachführen) */
  let opWalls: { part: FpModel; ids: readonly string[] } | null = null;
  const based: NonNullable<PlanEditResult['based']> = ck ? ck.based.map((b) => ({ ...b })) : [];
  const adjusted: PlanAdjustment[] = ck ? ck.adjusted.map((a) => ({ ...a })) : [];
  if (ck && ck.keys.length === ops.length) {
    if (ck.graphFailure) setGraphFailure(ck.graphFailure); else clearGraphFailure();
    restoreOpFailure(ck.opFailure);
  }
  /** Räume, die die laufende Wand-Operation geteilt hat (alter und neuer Raum; Belichtung nachführen) */
  let opSplit: string[] = [];
  /** Öffnungen, die die laufende Wand-Operation mit ihrem Wandstück entfernt hat (wall.trim; gemeldet, wenn der Abschnitt bleibt) */
  let opDropped: PlanAdjustment[] = [];
  let opIndex = 0;
  /** Basisabweichung einer Wand-Operation über den Graphen vermerken (je Raum die erste) */
  const noteBased = (r: { res?: GraphEditResult }): void => {
    for (const b of r.res?.based ?? []) if (!based.some((x) => x.roomId === b.id)) based.push({ roomId: b.id, base: b.base, op: opIndex });
  };
  /**
   * laufender Abschnitt für das Nachführen: eine Operation bzw. eine Gruppe (gleiches Feld `group` in Folge – Rechteck, Wandzug,
   * Polygon). In einer Gruppe werden Türen, Fenster und Möbel erst nach ihrer letzten Operation gegen den Stand vor der Gruppe
   * abgestimmt (sonst hinge das Ergebnis von der Reihenfolge der Wände des Zugs ab: die erste Wand des Rechtecks teilt den Raum
   * noch nicht, die Fenstertür am Freisitz wanderte in den kleinen Raum). Ohne Gruppe wie bisher je Operation.
   */
  interface Run {
    /** Lage der Öffnungen und Teilstücke vor dem Abschnitt (nur mit Wand-Operation) */
    pre: Map<FpModel, OpeningState> | null;
    snap: FpModel[] | null;
    unitsBefore: FpUnit[];
    basedLen: number;
    /** Operationen des Abschnitts */
    idx: number[];
    /** geänderte Wände je Teilstück (Reihenfolge des ersten Auftretens) */
    walls: Map<FpModel, string[]>;
    split: string[];
    /** Wand verschoben bzw. Knoten bewegt (Möbel mitgeführt) */
    move: boolean;
    carried: number;
    dropped: PlanAdjustment[];
  }
  let run: Run | null = null;
  const inGroup = (k: number, g: string | undefined): boolean => g !== undefined && k >= 0 && k < ops.length && ops[k]!.group === g;
  const wallOp = (o: PlanOp): boolean => o.op.startsWith('wall.') || o.op === 'node.move' || o.op === 'nodes.move';
  for (let i = ck?.keys.length ?? 0; i < ops.length; i++) {
    const op = ops[i]!;
    opIndex = i;
    if (opts.deadline !== undefined && Date.now() > opts.deadline) throw new PlanOpsTimeout(i, ops.length);
    // Gruppen (Stühle am Tisch, Couchtisch am Sofa): bewegt eine Operation das Hauptmöbel, folgen die Glieder starr (E0)
    const poses = groupPoses(parts);
    opWalls = null;
    opSplit = [];
    opDropped = [];
    const first = !inGroup(i - 1, op.group), last = !inGroup(i + 1, op.group);
    if (first) {
      let j = i;
      while (inGroup(j + 1, op.group)) j++;
      // Wand-Operationen: Lage der Türen und Fenster vorher (nachgeführt wird nur, was die Operation verschlechtert)
      const walls = ops.slice(i, j + 1).some(wallOp);
      run = {
        pre: walls ? new Map<FpModel, OpeningState>(parts.map((p) => [p, openingState(p)])) : null,
        // Sicherung für die Ablehnung durch planAdjust (Zugangstür würde in einen anderen Raum führen)
        snap: walls ? parts.map((p) => JSON.parse(JSON.stringify(p)) as FpModel) : null,
        unitsBefore: units, basedLen: based.length, idx: [], walls: new Map(), split: [], move: false, carried: 0, dropped: []
      };
    }
    const r = run!;
    r.idx.push(i);
    // Möbel an verschobenen bzw. gedrehten Wänden: Lage vorher (planCarry.ts)
    const carryPre = op.op === 'wall.move' || op.op === 'node.move' || op.op === 'nodes.move' || op.op === 'core.move' ? new Map<FpModel, CarryState>(parts.map((p) => [p, carryState(p)])) : null;
    const sk = skipped;
    applyOne(op);
    if (skipped > sk) skippedAt.push(i);
    if (poses.size) followGroups(parts, poses);
    const ow = opWalls as { part: FpModel; ids: readonly string[] } | null;
    // Möbel folgen der Wand bzw. rücken an der kürzeren Nachbarwand nach (planCarry.ts) – vor den Türen, damit diese ihre neue Lage
    // frei von den mitgeführten Möbeln wählen (planFit.ts); eine Sammelzeile für die Statuszeile
    r.carried += ow && ow.ids.length && carryPre ? carryFurniture(ow.part, carryPre.get(ow.part)!, ow.ids) : 0;
    if (ow && ow.ids.length) {
      const list = r.walls.get(ow.part) ?? r.walls.set(ow.part, []).get(ow.part)!;
      for (const id of ow.ids) if (!list.includes(id)) list.push(id);
      if (carryPre) r.move = true;
    }
    for (const id of opSplit) if (!r.split.includes(id)) r.split.push(id);
    r.dropped.push(...opDropped);
    if (!last) continue;
    run = null;
    const rests = cleanRests(r);
    settleRun(r, i);
    if (r.dropped.length && !skippedAt.includes(i)) adjusted.push(...r.dropped);
    // (nicht, wenn planAdjust den Abschnitt zurückgenommen hat)
    if (rests && !skippedAt.includes(i)) adjusted.push({ op: i, kind: 'wall', id: '', change: 'removed', count: rests });
  }
  /**
   * Wandreste nach dem Löschen mit `clean` (planGraphOps.ts wallRests): nach der letzten Operation des Abschnitts gegen den Stand davor
   * (eine Gruppe „Raum löschen“ entfernt erst alle gemeinsamen Wände, dann die Reste); nur über den Wandgraphen, eine Sammelzeile
   */
  function cleanRests(r: Run): number {
    if (!r.snap || !r.idx.some((k) => { const o = ops[k]!; return o.op === 'wall.remove' && o.clean === true && !skippedAt.includes(k); })) return 0;
    let n = 0;
    // ein misslungenes Mitnehmen ist kein Grund für die Statuszeile: Kennung der Operationen bleibt
    const why = lastGraphFailure;
    parts.forEach((part, k) => {
      const prior = r.snap![k];
      if (!prior || !useGraph(part)) return;
      for (const id of wallRests(part, prior)) {
        if (!part.walls.some((w) => w.id === id)) continue;
        const res = graphRemoveWall(part, units, id);
        if (!res) continue;
        units = res.units;
        const ids = r.walls.get(part) ?? r.walls.set(part, []).get(part)!;
        for (const x of res.touched) { touchedWalls.add(x); if (!ids.includes(x)) ids.push(x); }
        touchedWalls.delete(id);
        n++;
      }
    });
    if (why) setGraphFailure(why); else clearGraphFailure();
    return n;
  }
  /** Türen, Fenster und Möbel nach dem Abschnitt `r` (letzte Operation `i`) abstimmen */
  function settleRun(r: Run, i: number): void {
    const { pre, snap } = r;
    const settle: { part: FpModel; ids: string[]; prior: FpModel | null; doorsMoved: string[] }[] = [];
    // Türen und Fenster an geänderten Wänden nachführen (planAdjust.ts)
    for (const [part, ids] of r.walls) {
      const prior = snap ? snap[parts.indexOf(part)] ?? null : null;
      let doorsMoved: string[] = [];
      if (pre) {
        const a = adjustOpenings({ part, parts, units, touched: ids, splitRooms: r.split, before: pre.get(part)!, op: i, doorFit: doorFit(part, prior) });
        if (a.blocked && snap) {
          // zurück auf den Stand vor dem Abschnitt (dieselben Objekte, andere Stellen halten Verweise darauf)
          parts.forEach((p, k) => {
            for (const key of Object.keys(p)) delete (p as unknown as Record<string, unknown>)[key];
            Object.assign(p, snap[k]);
          });
          units = r.unitsBefore;
          based.length = r.basedLen;
          for (const k of r.idx) if (!skippedAt.includes(k)) { skipped++; skippedAt.push(k); }
          skippedAt.sort((x, y) => x - y);
          setGraphFailure(`access:${a.blocked}`);
          return;
        }
        adjusted.push(...a.adjusted);
        for (const id of a.walls) touchedWalls.add(id);
        doorsMoved = a.adjusted.filter((x) => x.kind === 'door').map((x) => x.id);
      }
      settle.push({ part, ids, prior, doorsMoved });
    }
    if (r.carried) adjusted.push({ op: i, kind: 'furniture', id: '', change: 'moved', count: r.carried });
    for (const { part, ids, prior, doorsMoved } of settle) {
      // Möbel aus dem Aufschlag nachgeführter Türen und (wall.move, node.move) der Türen auf geänderten Wänden rücken (planFit.ts)
      const wallSet = new Set(ids);
      const doorIds = [...new Set([...doorsMoved, ...(r.move ? part.doors.filter((d) => wallSet.has(d.wallId)).map((d) => d.id) : [])])];
      let rearranged = doorIds.length ? clearDoorSwings(part, units, prior, doorIds) : 0;
      settleFurniture(part, units, wallSet);
      // was danach noch neu in einer Wand steht, im selben Raum umstellen (planFit.ts)
      if (r.move) rearranged += relocateBlocked(part, units, prior, ids);
      if (rearranged) adjusted.push({ op: i, kind: 'furniture', id: '', change: 'rearranged', count: rearranged });
      // Türen, die mit ihrer Wand mitgewandert sind und erst dadurch vor Möbeln aufschlagen (Rücken half nicht): längs der Wand zur
      // nächsten freien Lage (planAdjust.ts slideDoors) – zuletzt, gegen die endgültige Lage der Möbel
      if (r.move && prior) {
        const moved = new Set(doorsMoved);
        // Wände, deren Achse sich geändert hat (verschoben, gestreckt bzw. gekürzt)
        const changed = new Set(part.walls.filter((w) => { const w0 = prior.walls.find((x) => x.id === w.id); return !w0 || Math.hypot(w.a[0] - w0.a[0], w.a[1] - w0.a[1]) + Math.hypot(w.b[0] - w0.b[0], w.b[1] - w0.b[1]) > 1e-6; }).map((w) => w.id));
        const slide = part.doors.filter((d) => changed.has(d.wallId) && !moved.has(d.id)).map((d) => d.id);
        const slid = slideDoors(part, units, slide, doorTriggered(part, prior), doorFit(part, prior), i);
        adjusted.push(...slid);
        for (const s of slid) { const d = part.doors.find((x) => x.id === s.id); if (d) touchedWalls.add(d.wallId); }
        // hilft auch das nicht: Anschlag bzw. Aufschlag wechseln (planAdjust.ts turnDoors) – nachgeführte Türen nur an ihrer Lage,
        // Türen, deren Anschlag bzw. Aufschlag der Nutzer gesetzt hat, nie
        const fixed = new Set(ops.slice(0, i + 1).filter((o) => o.op === 'door.flip' || (o.op === 'door.set' && o.swing !== undefined)).map((o) => o.id));
        const swings = swingClear(part, prior);
        const turned = turnDoors(part, units, [...slide, ...moved], doorTriggered(part, prior), () => { const f = doorFit(part, prior); return (d) => swings(d) && f(d); }, i, moved, fixed);
        adjusted.push(...turned);
        for (const s of turned) { const d = part.doors.find((x) => x.id === s.id); if (d) touchedWalls.add(d.wallId); }
      }
    }
  }
  function applyOne(op0: PlanOp): void {
    clearGraphFailure();
    // Kennungen zusammengeführter Räume (gespeicherte Operationen von vorher) umleiten
    const op: PlanOp = !roomAlias.size ? op0
      : (op0.op === 'room.rename' || op0.op === 'room.set') && roomAlias.has(op0.id) ? { ...op0, id: roomAlias.get(op0.id)! }
      : op0.op === 'wall.add' && roomAlias.has(op0.roomId) ? { ...op0, roomId: roomAlias.get(op0.roomId)! } : op0;
    const before = units;
    applyOp(op);
    // Wohnungstyp nachzählen, wenn eine Wand-Operation Räume geteilt bzw. verbunden hat (auch über die Polygonrechnung)
    if (units !== before && op.op.startsWith('wall.')) {
      units = units.map((u) => {
        const u0 = before.find((x) => x.index === u.index);
        if (!u0 || u0 === u || u0.rooms.length === u.rooms.length) return u;
        const t = nextUnitType(u0, u.rooms);
        return t === u.unitType ? u : { ...u, unitType: t };
      });
    }
  }
  function applyOp(op: PlanOp): void {
    if (op.op === 'furniture.move') {
      const part = partOfFurniture(parts, op.id);
      const f = part?.furniture.find((x) => x.id === op.id);
      const ref = op.refWallId === undefined ? f?.refWallId : op.refWallId;
      if (!part || !f || (ref && !part.walls.some((w) => w.id === ref))) { skipped++; return; }
      f.t = op.t; f.offset = op.offset; f.rotation = op.rotation; f.refWallId = ref ?? null;
      // der Raum folgt der neuen Lage (Möbel dürfen den Raum wechseln; sonst unterschieden sich Hinzufügen + Verschieben und
      // Hinzufügen an der neuen Stelle, die compactOps daraus macht – Fuzz 18.11.)
      // ebenso beim Raum versetzen bzw. tauschen (apps/web planRoomDrag.ts): die Einrichtung wandert in den anderen Raum
      if (catalog.has(f.id) || ROOM_DRAG_GROUP.test(op.group ?? '')) f.roomId = roomAtFurniture(part, { units }, f) ?? f.roomId;
    } else if (op.op === 'furniture.remove') {
      const part = partOfFurniture(parts, op.id);
      if (!part) { skipped++; return; }
      const main = part.furniture.find((x) => x.id === op.id)!;
      // ein Glied (Stuhl) allein; das Hauptmöbel mit seiner Gruppe
      if (main.group !== undefined && main.group !== main.id) {
        removed.add(main.id);
        part.furniture = part.furniture.filter((x) => x.id !== main.id);
        return;
      }
      const key = main.id;
      removed.add(key);
      part.furniture = part.furniture.filter((x) => x.id !== key && x.group !== key);
    } else if (op.op === 'door.move') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      if (!part || !d) { skipped++; return; }
      d.t = op.t;
      touchedWalls.add(d.wallId);
    } else if (op.op === 'door.flip') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      if (!part || !d) { skipped++; return; }
      if (op.hinge) d.hinge = op.hinge;
      if (op.swingInto !== undefined) d.swingInto = op.swingInto;
    } else if (op.op === 'room.rename' || op.op === 'room.set') {
      const part = partOfRoom(parts, op.id);
      const hit = part ? dtoRoomOf({ units }, part, op.id) : null;
      if (!part || !hit) { skipped++; return; }
      units = units.map((u, ui) => {
        if (ui !== hit.ui) return u;
        const rooms = u.rooms.map((r, ri) => (ri !== hit.ri ? r : { ...r, ...(op.label !== undefined ? { label: op.label } : {}), ...(op.type !== undefined ? { type: op.type } : {}) }));
        // Wohnungstyp nachzählen, wenn ein Raum zum Zimmer wird bzw. keins mehr ist
        return { ...u, rooms, ...(op.type !== undefined ? { unitType: nextUnitType(u, rooms) } : {}) };
      });
      if (op.type !== undefined) part.rooms = part.rooms.map((r) => (r.id === op.id ? { ...r, type: op.type! } : r));
    } else if (op.op === 'wall.move') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      // Wandgraph; wo das Modell dort nicht geschlossen ist (Lücken an schiefen Ecken), die bisherige Polygonrechnung
      const r = part ? wallMoveAny(part, units, op.id, op.delta, useGraph(part), op.line === true, op.collapse) : null;
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
    } else if (op.op === 'shaft.move') {
      if (!parts.some((p) => moveShaft(p, op.p, op.d))) { skipped++; return; }
    } else if (op.op === 'core.move') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      if (part?.walls.find((w) => w.id === op.id)?.fixed) { skipped++; return; }
      const r = part && useGraph(part) ? graphMoveCore(part, units, op.id, op.delta) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
    } else if (op.op === 'wall.remove') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      // Gruppe „Raum löschen“/„Räume zusammenlegen“ (clean): grenzen zwei Räume über mehrere Wandstücke aneinander (L-Grenze, gestrichelte
      // offene Grenze und Wand in einer Flucht), nimmt das Löschen des ersten Stücks die übrigen mit – das Ziel ist erreicht, kein Fehler
      // (Nutzer 19.12.2026: „Räume zusammenlegen prüfen. Bei gestrichelter Trennung nicht möglich.“)
      if (!part && op.clean === true && wasWall.has(op.id)) return;
      const r = part ? wallRemoveAny(part, units, op.id, useGraph(part)) : null;
      // ebenso, wenn das Stück jetzt beiderseits am selben Raum liegt (Wandrest; ohne Tür nimmt ihn das Aufräumen am Ende des Abschnitts
      // mit, mit Tür bleibt er stehen)
      const wr = part?.walls.find((w) => w.id === op.id);
      if (!r && op.clean === true && wr?.roomLeft && wr.roomLeft === wr.roomRight) return;
      if (!r) { skipped++; return; }
      units = r.units;
      if (r.removedRoom) newRooms.delete(r.removedRoom);
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
      touchedWalls.delete(op.id);
    } else if (op.op === 'wall.add') {
      const part = partOfRoom(parts, op.roomId);
      const r = part ? wallAddAny(part, units, op, useGraph(part)) : null;
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
      newRooms.add(r.newRoom);
      opSplit = [op.roomId, r.newRoom];
    } else if (op.op === 'wall.draw') {
      // nur, wo der Graph die Räume des Teilstücks wiedergibt (schiefe Ecken mit anders geschnittenen Polygonen: erst mit E4)
      const part = parts.find((p) => p.rooms.length && graphPartHas(p, op.a, op.b));
      const r = part && useGraph(part) ? graphDrawWall(part, units, op) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
      for (const id of r.res.newRooms) newRooms.add(id);
      for (const m of r.res.merged) newRooms.delete(m.drop);
      opSplit = r.res.split.flatMap((x) => [x.from, x.to]);
    } else if (op.op === 'wall.split') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const r = part && useGraph(part) ? graphSplitWall(part, units, op.id, op.t) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
    } else if (op.op === 'node.move') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const r = part && useGraph(part) ? graphMoveNode(part, units, op.id, op.p, op.to) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
    } else if (op.op === 'nodes.move') {
      // Teilstück, in dem alle Punkte an Wandenden liegen
      const near = (p: FpModel, q: readonly number[]): boolean => p.walls.some((w) => Math.hypot(w.a[0] - q[0]!, w.a[1] - q[1]!) <= 0.4 || Math.hypot(w.b[0] - q[0]!, w.b[1] - q[1]!) <= 0.4);
      const part = parts.find((p) => op.pts.length > 0 && op.pts.every((q) => near(p, q)));
      const r = part && useGraph(part) ? graphMoveNodes(part, units, op.pts, op.d) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
    } else if (op.op === 'wall.trim') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const r = part && useGraph(part) ? graphTrimWall(part, units, op.id, op.end, op.len) : (part ? setGraphFailure('nograph') : null);
      if (!r) { skipped++; return; }
      units = r.units;
      for (const id of r.touched) touchedWalls.add(id);
      opWalls = { part: part!, ids: r.touched };
      noteBased(r);
      for (const id of r.res.newRooms) newRooms.add(id);
      for (const m of r.res.merged) newRooms.delete(m.drop);
      opSplit = r.res.split.flatMap((x) => [x.from, x.to]);
      // Türen auf dem entfallenden Stück: nie still (Statuszeile)
      for (const id of r.dropped) opDropped.push({ op: opIndex, kind: 'door', id, change: 'removed' });
    } else if (op.op === 'door.add') {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.wallId));
      const w = part?.walls.find((x) => x.id === op.wallId);
      if (!part || !w || w.kind !== 'innen' || !(w.thickness > 0) || parts.some((p) => p.doors.some((d) => d.id === op.id))) { skipped++; return; }
      const width = op.width ?? NEW_DOOR.width;
      const k = width / NEW_DOOR.width;
      part.doors.push({ id: op.id, wallId: w.id, t: op.t, width, height: NEW_DOOR.height, clearWidth: Math.round(NEW_DOOR.clearWidth * k * 1000) / 1000, clearHeight: NEW_DOOR.clearHeight, hinge: 'a', swing: 'in', swingInto: w.roomLeft ?? w.roomRight ?? null, kind: 'innen', rooms: [w.roomLeft ?? null, w.roomRight ?? null] });
      touchedWalls.add(w.id);
    } else if (op.op === 'door.remove') {
      const part = partOfDoor(parts, op.id);
      const d = part?.doors.find((x) => x.id === op.id);
      // nur Innentüren: Wohnungseingang und Freisitztür gehören zur Teilung bzw. Fassade
      if (!part || !d || d.kind !== 'innen') { skipped++; return; }
      part.doors = part.doors.filter((x) => x.id !== op.id);
      touchedWalls.add(d.wallId);
    } else if (op.op === 'furniture.add') {
      const part = op.refWallId ? parts.find((p) => p.walls.some((w) => w.id === op.refWallId)) : undefined;
      if (!part || parts.some((p) => p.furniture.some((f) => f.id === op.id)) || !(op.w > 0) || !(op.d > 0)) { skipped++; return; }
      const f: FpModelFurniture = { id: op.id, type: op.type, roomId: '', refWallId: op.refWallId, t: op.t, offset: op.offset, rotation: op.rotation, w: op.w, d: op.d };
      f.roomId = roomAtFurniture(part, { units }, f) ?? '';
      part.furniture.push(f);
      catalog.add(op.id);
    } else if (op.op === 'furniture.swap') {
      const part = partOfFurniture(parts, op.id);
      const f = part?.furniture.find((x) => x.id === op.id);
      const ref = op.refWallId === undefined ? f?.refWallId : op.refWallId;
      if (!part || !f || f.group !== undefined && f.group !== f.id || !(op.w > 0) || !(op.d > 0) || (ref && !part.walls.some((w) => w.id === ref))) { skipped++; return; }
      f.type = op.type; f.w = op.w; f.d = op.d; f.t = op.t; f.offset = op.offset; f.rotation = op.rotation; f.refWallId = ref ?? null;
      // der Raum folgt der neuen Lage wie bei furniture.move (Hinzufügen + Tauschen = Hinzufügen an der neuen Stelle, Fuzz 18.11.)
      if (catalog.has(f.id)) f.roomId = roomAtFurniture(part, { units }, f) ?? f.roomId;
      // die Gruppe (Stühle, Couchtisch) gehört zum alten Möbel
      part.furniture = part.furniture.filter((x) => x.id === f.id || x.group !== f.id);
      catalog.add(op.id);
    } else if (isOpeningOp(op)) {
      // Fenster und Türen (planOpening.ts)
      if (!applyOpeningOp(parts, units, op, touchedWalls)) skipped++;
    } else if (isBalconyOp(op)) {
      // Balkone und Loggien (planBalcony.ts)
      if (!applyBalconyOp(parts, op, touchedWalls)) skipped++;
    }
  }
  if (memo && ops.length && (!ck || ck.keys.length < ops.length)) {
    storeCheckpoint(base, {
      baseUnits: base.units, keys, parts: JSON.stringify(parts), units: JSON.stringify(units), roomAlias: new Map(roomAlias), capable: parts.map((p) => capable.get(p) ?? false), skipped, skippedAt: [...skippedAt],
      touchedWalls: [...touchedWalls], removed: [...removed], catalog: [...catalog], newRooms: [...newRooms], based: based.map((b) => ({ ...b })),
      adjusted: adjusted.map((a) => ({ ...a })), graphFailure: lastGraphFailure, opFailure, light: lightRoomsOf(parts)
    });
  }
  // Freisitze und Raumflächen den bearbeiteten Balkonen nachführen (nach dem Merkstand: der hält die Operationen, nicht den Abschluss)
  units = finishBalconies(parts, parsed, units);
  const v1 = withAreas(base, units, parts);
  const sh1 = Array.isArray(base.shafts) ? shaftsAfter(base.shafts, parsed, parts) : null;
  return { variant: sh1 && sh1 !== base.shafts ? { ...v1, shafts: sh1 } : v1, parts, touchedWalls, removed, catalog, newRooms, skipped, skippedAt, baseParts: parsed, ...(based.length ? { based } : {}), ...(adjusted.length ? { adjusted } : {}) };
}

/** liegt die Strecke a–b (Modellrahmen) im Bereich des Teilstücks (Mitte in einem Raum oder nahe einer Wand)? */
function graphPartHas(part: FpModel, a: readonly number[], b: readonly number[]): boolean {
  const m: FpModelPt = [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2];
  const xs = part.walls.flatMap((w) => [w.a[0], w.b[0]]), ys = part.walls.flatMap((w) => [w.a[1], w.b[1]]);
  return m[0] >= Math.min(...xs) && m[0] <= Math.max(...xs) && m[1] >= Math.min(...ys) && m[1] <= Math.max(...ys);
}

/** Lage (Rückseite, Drehung) der Hauptmöbel mit Gruppe und ihrer Glieder vor einer Operation */
type GroupPoses = Map<string, { back: FpModelPt; rotation: number; members: Map<string, FpModelPt | null> }>;
function groupPoses(parts: readonly FpModel[]): GroupPoses {
  const out: GroupPoses = new Map();
  for (const part of parts) {
    const members = part.furniture.filter((x) => x.group !== undefined && x.group !== x.id);
    if (!members.length) continue;
    for (const f of part.furniture) {
      if (f.group !== undefined && f.group !== f.id) continue;
      const own = members.filter((m) => m.group === f.id);
      const back = own.length ? furnitureBack(part, f) : null;
      if (back) out.set(f.id, { back, rotation: f.rotation, members: new Map(own.map((m) => [m.id, furnitureBack(part, m)])) });
    }
  }
  return out;
}
/**
 * Glieder folgen ihrem Hauptmöbel: hat sich dessen Lage geändert, werden sie um dieselbe Drehung und Verschiebung mitgeführt
 * (Bezugswand bleibt, Lage darauf neu). Glieder, die die Operation selbst bewegt hat, bleiben, wie sie sind.
 */
function followGroups(parts: readonly FpModel[], before: GroupPoses): void {
  for (const part of parts) {
    for (const f of part.furniture) {
      const was = before.get(f.id);
      if (!was) continue;
      const back = furnitureBack(part, f);
      if (!back) continue;
      const dDeg = f.rotation - was.rotation;
      if (Math.hypot(back[0] - was.back[0], back[1] - was.back[1]) < 1e-6 && Math.abs(dDeg) < 1e-9) continue;
      const rad = (dDeg * Math.PI) / 180, c = Math.cos(rad), sn = Math.sin(rad);
      for (const m of part.furniture) {
        if (m.group !== f.id || m.id === f.id) continue;
        const mb0 = was.members.get(m.id);
        const mb = furnitureBack(part, m);
        if (!mb0 || !mb || Math.hypot(mb[0] - mb0[0], mb[1] - mb0[1]) > 1e-6) continue;
        const vx = mb0[0] - was.back[0], vy = mb0[1] - was.back[1];
        const p: FpModelPt = [back[0] + c * vx - sn * vy, back[1] + sn * vx + c * vy];
        const ax = part.walls.filter((w) => w.id === m.refWallId).map(axisOf)[0];
        if (!ax) continue;
        const { t, offset } = onAxis(ax, p);
        m.t = r4(t); m.offset = r4(offset); m.rotation = normDeg(m.rotation + dDeg);
      }
    }
  }
}
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * Möbel nach einer Wand-Operation nachführen (Dok. 57 E3): Ragt ein Möbel bzw. ein Glied seiner Gruppe (Stühle am Esstisch, Couchtisch
 * am Sofa) in eine geänderte oder neue Wand, rückt die ganze Gruppe starr quer zu dieser Wand an ihre Fläche – zur Seite, auf der die
 * Mitte des Hauptmöbels steht (dort ist sein Raum). Das gilt nur, wenn die Gruppe danach in keine Wand ragt, ganz in dem Raum ihres
 * Hauptmöbels steht (3 cm Spiel wie MOEBEL-AUSSERHALB), keine Wand zwischen alter und neuer Lage liegt und sie dabei nicht neu in ein
 * anderes Möbel bzw. einen Türaufschlag gerät (wie planCarry.ts); sonst bleibt sie stehen
 * und die Prüfung meldet sie. Danach gehört jedes Möbel zu dem Raum, in dem seine Mitte steht.
 */
function settleFurniture(part: FpModel, units: readonly FpUnit[], touched: ReadonlySet<string>): void {
  const walls = part.walls.filter(solid).map(axisOf).filter((ax) => ax.len > 0);
  const tw = walls.filter((ax) => touched.has(ax.w.id));
  if (!tw.length) return;
  const bands = new Map(walls.map((ax) => [ax.w.id, wallBandM(ax)]));
  const polys = units.flatMap((u) => u.rooms.map((r) => r.polygon)).filter((p) => p.length >= 3);
  const centerOf = (r: readonly FpModelPt[]): FpModelPt => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
  const shifted = (r: readonly FpModelPt[], v: FpModelPt): FpModelPt[] => r.map((p) => [p[0] + v[0], p[1] + v[1]]);
  const overlaps = (r: readonly FpModelPt[], ax: WallAxis): boolean => pushOut(r, bands.get(ax.w.id)!, centerOf(r)) !== null;
  const polyAt = (p: FpModelPt): readonly PtM[] | undefined => { const b = fpModelToBuilding(part.frame, p); return polys.find((x) => inRing(b, x)); };
  /** Verschiebung, die die Rechtecke `R` starr aus den Wänden holt (zur Seite von `c0`), wenn sie danach ganz im Raum von c0 stehen */
  const settle = (R: readonly FpModelPt[][], c0: FpModelPt, group: string): FpModelPt | null => {
    const home = polyAt(c0);
    if (!home) return null;
    // vorher schon überdeckte, unveränderte Wände (Generator-Lagen bündig an einer Fläche) zählen nicht als Kollision
    const before = new Set(walls.filter((ax) => !touched.has(ax.w.id) && R.some((r) => overlaps(r, ax))).map((ax) => ax.w.id));
    const counts = (ax: WallAxis): boolean => touched.has(ax.w.id) || !before.has(ax.w.id);
    let v: FpModelPt = [0, 0];
    for (let i = 0; i < 4; i++) {
      let best: FpModelPt | null = null;
      for (const ax of walls) {
        if (!counts(ax)) continue;
        const n: FpModelPt = [-ax.ey, ax.ex];
        for (const r of R) {
          // nur Wände, in die das Möbel wirklich ragt (pushOut mit fester Richtung prüft nur diese Achse)
          if (!overlaps(shifted(r, v), ax)) continue;
          const pv = pushOut(shifted(r, v), bands.get(ax.w.id)!, [c0[0] + v[0], c0[1] + v[1]], n);
          if (pv && (!best || Math.hypot(pv[0], pv[1]) > Math.hypot(best[0], best[1]))) best = pv;
        }
      }
      if (!best) break;
      v = [v[0] + best[0], v[1] + best[1]];
    }
    if (Math.hypot(v[0], v[1]) < 1e-6) return null;
    const c1: FpModelPt = [c0[0] + v[0], c0[1] + v[1]];
    const R1 = R.map((r) => shifted(r, v));
    const ok = polyAt(c1) === home && !wallBetween(part, c0, c1)
      && R1.every((r) => walls.every((ax) => !counts(ax) || !overlaps(r, ax)))
      // nicht in ein anderes Möbel bzw. einen Türaufschlag (planCarry.ts: Möbel rücken nur, soweit frei)
      && !newHits(obstacles(part, (f) => furnitureRect(part, f), false), group, R, R1)
      && R1.every((r) => r.every((p) => { const b = fpModelToBuilding(part.frame, p); return inRing(b, home) || distToRing(b, home) <= 0.03; }));
    return ok ? v : null;
  };
  const moveBy = (m: FpModelFurniture, v: FpModelPt): void => {
    const ref = part.walls.find((w) => w.id === m.refWallId);
    const b = furnitureBack(part, m);
    if (!ref || !b) return;
    const { t, offset } = onAxis(axisOf(ref), [b[0] + v[0], b[1] + v[1]]);
    m.t = r4(t); m.offset = r4(offset);
  };
  for (const main of part.furniture) {
    if (main.group !== undefined && main.group !== main.id) continue;
    const members = [main, ...part.furniture.filter((m) => m.group === main.id && m.id !== main.id)];
    const rects = members.map((m) => furnitureRect(part, m));
    if (rects.some((r) => !r)) continue;
    const R = rects as FpModelPt[][];
    const hit = (r: readonly FpModelPt[]) => tw.some((ax) => overlaps(r, ax));
    if (!R.some(hit)) continue;
    // die ganze Gruppe zur Seite des Hauptmöbels; geht das nicht (sie stieße dort an), jedes betroffene Möbel einzeln zur Seite
    // seiner Mitte (z. B. Couchtisch hinter der neuen Wand: er gehört jetzt zum neuen Raum)
    const v = settle(R, centerOf(R[0]!), main.id);
    if (v) for (const m of members) moveBy(m, v);
    else members.forEach((m, i) => { if (!hit(R[i]!)) return; const vi = settle([R[i]!], centerOf(R[i]!), main.id); if (vi) moveBy(m, vi); });
    // Raum: der Raum, in dem die Mitte jetzt steht
    for (const m of members) m.roomId = roomAtFurniture(part, { units: units as FpUnit[] }, m) ?? m.roomId;
  }
}

/** Raum (Modell), in dem die Mitte eines Möbels steht */
export function roomAtFurniture(part: FpModel, v: Pick<FpVariant, 'units'>, f: FpModelFurniture): string | null {
  const rect = furnitureRect(part, f);
  if (!rect) return null;
  const c = fpModelToBuilding(part.frame, [rect.reduce((s, p) => s + p[0], 0) / 4, rect.reduce((s, p) => s + p[1], 0) / 4]);
  const poly = v.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && inRing(c, r.polygon))?.polygon;
  return poly ? (part.rooms.find((r) => inRing(fpModelToBuilding(part.frame, r.at), poly))?.id ?? null) : null;
}

/**
 * Wohnflächen nachführen: geänderte Raumflächen ändern die Wohnfläche der Wohnung um denselben Betrag (die Freisitzanteile bleiben),
 * die Kennzahlen der Variante folgen (Summe der Wohnflächen, Effizienz).
 */
function withAreas(base: FpVariant, units: FpUnit[], parts: FpModel[]): FpVariant {
  if (units === base.units) return { ...base, units, model: parts };
  // Räume voll, Freisitze mit ihrer angerechneten Fläche (ändert sich, wenn ein Balkon zur Loggia wird – planBalcony.ts)
  const sum = (u: FpUnit) => u.rooms.reduce((s, r) => s + r.areaM2, 0) + (u.freisitze ?? []).reduce((s, f) => s + f.areaM2, 0);
  const next = units.map((u) => {
    const u0 = base.units.find((x) => x.index === u.index);
    if (!u0 || u === u0) return u;
    const d = sum(u) - sum(u0);
    return Math.abs(d) < 0.005 ? u : { ...u, woflvM2: Math.round((u0.woflvM2 + d) * 100) / 100 };
  });
  const m = base.metrics;
  if (!m) return { ...base, units: next, model: parts };
  const wohn = Math.round((m.wohnflaecheM2 + next.reduce((s, u) => s + u.woflvM2, 0) - base.units.reduce((s, u) => s + u.woflvM2, 0)) * 100) / 100;
  return { ...base, units: next, model: parts, metrics: { ...m, wohnflaecheM2: wohn, effizienz: m.wohnflaecheM2 > 0 ? Math.round(m.effizienz * (wohn / m.wohnflaecheM2) * 10000) / 10000 : m.effizienz } };
}

/**
 * Räume, die von einer Wohnungstür aus über Innentüren, Wandöffnungen und virtuelle Wände erreichbar sind; null, wenn das Teilstück
 * keine Wohnungstür kennt (dann ist keine Aussage möglich).
 */
/** Individualräume: Zugang durch einen solchen Raum macht den dahinter liegenden zum „gefangenen“ Raum (RAUM-DURCHGANG) */
const PRIVATE_ROOM_TYPES = new Set(['SCHLAFEN', 'ZIMMER']);

/**
 * Räume einer Wohnung, die von der Wohnungstür aus erreichbar sind. `noPass`: Raumarten, die betreten, aber nicht durchquert werden
 * dürfen (für RAUM-DURCHGANG: ein Zimmer, das nur durch ein anderes Zimmer erreichbar ist).
 */
export function reachableRooms(part: FpModel, noPass?: ReadonlySet<string>): Set<string> | null {
  const adj = new Map<string, Set<string>>();
  const link = (a: string | null | undefined, b: string | null | undefined) => {
    if (!a || !b || a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const d of part.doors) if (d.kind === 'innen') link(d.rooms[0], d.rooms[1]);
  for (const o of part.openings ?? []) link(o.rooms[0], o.rooms[1]);
  for (const w of part.walls) if (w.kind === 'virtuell') link(w.roomLeft, w.roomRight);
  const unitRoom = new Set(part.rooms.filter((r) => r.unitId).map((r) => r.id));
  const start = part.doors.filter((d) => d.kind === 'wohnungseingang').flatMap((d) => d.rooms).filter((r): r is string => !!r && unitRoom.has(r));
  if (!start.length) return null;
  const seen = new Set(start);
  const queue = [...start];
  const blocked = noPass ? new Set(part.rooms.filter((r) => noPass.has(r.type)).map((r) => r.id)) : null;
  while (queue.length) {
    const cur = queue.pop()!;
    // Startraum (Diele) wird immer durchquert; ein gesperrter Raum ist erreichbar, führt aber nicht weiter
    if (blocked?.has(cur) && !start.includes(cur)) continue;
    for (const n of adj.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

/** Rechtecke überlappen (Trennachsen-Test), mit Spiel `gap` */
export function rectsOverlap(a: readonly FpModelPt[], b: readonly FpModelPt[], gap: number): boolean {
  for (const ring of [a, b]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const l = Math.hypot(nx, ny) || 1;
      const pr = (r: readonly FpModelPt[]) => r.map((v) => (v[0] * nx + v[1] * ny) / l);
      const pa = pr(a), pb = pr(b);
      if (Math.max(...pa) <= Math.min(...pb) + gap || Math.max(...pb) <= Math.min(...pa) + gap) return false;
    }
  }
  return true;
}

/** schnelle Prüfungen der bearbeiteten Variante: nur Bauteile, die eine Operation berührt hat */
export function checkPlanEdit(res: PlanEditResult, ops: readonly PlanOp[], opts: PlanCheckOptions = {}): PlanIssue[] {
  const parts = res.parts;
  if (!parts) return [];
  const out: PlanIssue[] = [];
  const movedFurn = new Set(ops.filter((o) => o.op === 'furniture.move' || o.op === 'furniture.add' || o.op === 'furniture.swap').map((o) => o.id));
  /** von Hand bewegte, hinzugefügte oder getauschte Möbel: alle Befunde der Bewegungsflächen */
  const ownFurn = new Set(movedFurn);
  /** Türen, deren Lage, Breite oder Aufschlag sich geändert hat: Möbel ihrer Räume nachprüfen */
  const doorOps = new Set(ops.flatMap((o) => (o.op.startsWith('door.') && 'id' in o ? [o.id] : [])));
  const movedDoor = new Set(ops.filter((o) => o.op === 'door.move' || o.op === 'door.add').map((o) => o.id));
  const removedFurn = new Set(ops.filter((o) => o.op === 'furniture.remove').map((o) => o.id));
  const wallOps = ops.some((o) => o.op.startsWith('wall.') || o.op === 'node.move' || o.op === 'nodes.move');
  // Räume, deren Zugang zu prüfen ist: neu entstandene und die an geänderten Wänden. Raumgrößen prüft der Editor nicht mehr
  // (Nutzerwunsch 18.11.: Fehler bei unterschrittenen Mindestabständen statt bei Raumgrößen, Dok. 58 §4)
  const accessRooms = new Set(res.newRooms);
  // Zugang neu prüfen: Tür entfernt, Raum geteilt oder Tür auf eine andere Wand gesetzt (Browsertest 18.11.: gefangener Raum blieb unbemerkt)
  const doorsGone = ops.some((o) => o.op === 'door.remove' || o.op === 'wall.add' || o.op === 'wall.draw' || o.op === 'door.rehost');
  // geänderte Wände: Möbel der anliegenden Räume bzw. mit der Wand als Bezug und Türen auf den Wänden mitprüfen
  if (wallOps || doorsGone) {
    for (const part of parts) {
      const rooms = new Set(part.walls.filter((w) => res.touchedWalls.has(w.id)).flatMap((w) => [w.roomLeft, w.roomRight]).filter((x): x is string => !!x));
      if (wallOps) {
        for (const f of part.furniture) if ((rooms.has(f.roomId) || (f.refWallId && res.touchedWalls.has(f.refWallId))) && !removedFurn.has(f.id) && (f.group === undefined || f.group === f.id)) movedFurn.add(f.id);
        for (const d of part.doors) if (res.touchedWalls.has(d.wallId) && d.kind !== 'freisitz') movedDoor.add(d.id);
      }
      if (doorsGone) for (const r of rooms) accessRooms.add(r);
    }
  }
  for (const part of parts) {
    // Erreichbarkeit je Wohnung von der Wohnungstür aus: über Innentüren, Wandöffnungen und offene (virtuelle) Kanten; die Balkontür
    // zählt nicht (Browsertest 17.11.: nach dem Entfernen der Dielentür galt der Wohnraum wegen seiner Balkontür als erreichbar)
    const reached = reachableRooms(part);
    let direct: Set<string> | null | undefined;
    for (const r of part.rooms) {
      if (!r.unitId) continue;
      if (!accessRooms.has(r.id)) continue;
      if (reached && !reached.has(r.id)) out.push({ id: r.id, code: 'RAUM-ZUGANG', message_de: 'Der Raum ist von der Wohnungstür aus nicht erreichbar.' });
      else if (reached && PRIVATE_ROOM_TYPES.has(r.type) && !(direct ??= reachableRooms(part, PRIVATE_ROOM_TYPES))?.has(r.id))
        out.push({ id: r.id, code: 'RAUM-DURCHGANG', message_de: 'Der Raum ist nur durch ein anderes Zimmer erreichbar (gefangener Raum).' });
    }
  }
  for (const part of parts) {
    for (const f of part.furniture) {
      if (!movedFurn.has(f.id)) continue;
      const rect = furnitureRect(part, f);
      if (!rect) continue;
      // Maßgeblich ist der Raum, in dem das Möbel jetzt steht (Mitte), nicht der, in dem es der Generator aufgestellt hat
      const ring = rect.map((p) => fpModelToBuilding(part.frame, p));
      const c = { x: ring.reduce((a, p) => a + p.x, 0) / ring.length, y: ring.reduce((a, p) => a + p.y, 0) / ring.length };
      const poly = res.variant.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && inRing(c, r.polygon))?.polygon;
      if (!poly) out.push({ id: f.id, code: 'MOEBEL-AUSSERHALB', message_de: 'Das Möbel steht außerhalb der Räume.' });
      else if (ring.some((b) => !inRing(b, poly) && distToRing(b, poly) > 0.03)) out.push({ id: f.id, code: 'MOEBEL-AUSSERHALB', message_de: 'Das Möbel ragt über die Raumgrenze.' });
    }
    for (const d of part.doors) {
      if (!movedDoor.has(d.id)) continue;
      const w = part.walls.find((x) => x.id === d.wallId);
      if (!w) continue;
      const len = axisOf(w).len;
      if (d.t - d.width / 2 < MIN_PIER_M - 1e-6 || d.t + d.width / 2 > len - MIN_PIER_M + 1e-6) out.push({ id: d.id, code: 'TUER-AUSSERHALB', message_de: 'Die Tür sitzt zu nah am Wandende.' });
      const others = [...part.doors.filter((x) => x.id !== d.id), ...part.windows, ...(part.openings ?? [])].filter((x) => x.wallId === d.wallId);
      if (others.some((o) => Math.abs(o.t - d.t) < (o.width + d.width) / 2 + MIN_PIER_M - 1e-6)) out.push({ id: d.id, code: 'TUER-PFEILER', message_de: 'Zwischen Tür und nächster Öffnung bleibt kein Pfeiler.' });
    }
  }
  // Bewegungsflächen und Mindestabstände (Dok. 58): Normwerte, Prüfung im Browser (@plotra/engine/clearances)
  out.push(...clearanceIssues(res, ownFurn, movedFurn, doorOps, opts.clearanceMode ?? 'standard'));
  // Fenster und Türen: Pfeiler und Belichtung (planOpening.ts)
  out.push(...checkOpenings(res, ops, out));
  // Fassaden: Schlafraumfenster zur Galerie, Rettungsfenster je Wohnung (planFacade.ts)
  out.push(...checkFacades(res, ops, { state: opts.state ?? null }, out));
  return out;
}

const issueOf = (f: ClearanceFinding): PlanIssue => ({ id: f.id, code: f.code, message_de: f.message_de, severity: f.severity, ...(f.other ? { other: f.other } : {}), text: f.text, params: f.params });
const ZONE_CODES: ReadonlySet<ClearanceCode> = new Set<ClearanceCode>(['MOEBEL-BEWEGUNG', 'MOEBEL-BEWEGUNG-EMPF']);
const findingKey = (f: ClearanceFinding): string => `${f.code}|${f.id}|${f.zone ?? ''}|${f.other ?? ''}`;

/**
 * Befunde der Bewegungsflächen einer Bearbeitung. Von Hand bewegte Möbel (`own`): alle ihre Befunde und die der Nachbarn, die sie
 * stören. Mittelbar berührte Möbel (Wand verschoben, Tür geändert): nur Befunde, die es in der Ausgangsfassung nicht gab – sonst
 * meldete jede Wandverschiebung die Abweichungen des Generators im ganzen Raum.
 */
function clearanceIssues(res: PlanEditResult, own: ReadonlySet<string>, touched: ReadonlySet<string>, doorOps: ReadonlySet<string>, mode: ClearanceMode): PlanIssue[] {
  const parts = res.parts!;
  const out: PlanIssue[] = [];
  for (const part of parts) {
    const ids = new Set(part.furniture.map((f) => f.id));
    const mine = new Set([...own].filter((id) => ids.has(id)));
    const indirect = new Set([...touched].filter((id) => ids.has(id) && !mine.has(id)));
    // Türen: Möbel der Räume beiderseits der geänderten Türen
    const doorRooms = new Set(part.doors.filter((d) => doorOps.has(d.id)).flatMap((d) => d.rooms).filter((r): r is string => !!r));
    for (const f of part.furniture) if (doorRooms.has(f.roomId) && !mine.has(f.id)) indirect.add(f.id);
    // barrierefrei: Wendefläche in den Räumen der bewegten Möbel
    const turnRooms = new Set(part.furniture.filter((f) => mine.has(f.id) || indirect.has(f.id)).map((f) => f.roomId));
    const roomPolys = mode === 'standard' ? undefined : modelRoomPolys(res.variant, part, turnRooms);
    if (mine.size) out.push(...checkClearances(part, { mode, subjects: mine, ...(roomPolys ? { roomPolys, turnRooms } : {}) }).map(issueOf));
    if (indirect.size) {
      const now = checkClearances(part, { mode, subjects: indirect, ...(roomPolys ? { roomPolys, turnRooms } : {}) });
      const basePart = res.baseParts?.find((p) => p.furniture.some((f) => indirect.has(f.id)));
      const base = basePart ? checkClearances(basePart, { mode, subjects: indirect, ...(roomPolys ? { roomPolys, turnRooms } : {}) }) : [];
      const known = new Set(base.map(findingKey));
      // Bewegungsfläche, die schon vorher zu knapp war: nur melden, wenn sie kürzer wird. Entfällt eine Wand, reicht die Fläche weiter
      // bis zum nächsten Hindernis (anderes `other`) – das ist kein neuer Befund (Nutzer 26.11.2026: Küche zur Wohnküche geöffnet,
      // „vor der Küchenzeile 1,45 m, empfohlen 1,50 m“)
      const zoneHave = new Map<string, number>();
      for (const f of base) if (ZONE_CODES.has(f.code) && f.zone && f.have !== undefined) zoneHave.set(`${f.id}|${f.zone}`, Math.min(zoneHave.get(`${f.id}|${f.zone}`) ?? Infinity, f.have));
      const notWorse = (f: ClearanceFinding): boolean => {
        if (!ZONE_CODES.has(f.code) || !f.zone || f.have === undefined) return false;
        const h0 = zoneHave.get(`${f.id}|${f.zone}`);
        return h0 !== undefined && f.have >= h0 - 0.005;
      };
      const have = new Set(out.map((i) => `${i.code}|${i.id}|${i.other ?? ''}`));
      for (const f of now) if (!known.has(findingKey(f)) && !notWorse(f) && !have.has(`${f.code}|${f.id}|${f.other ?? ''}`)) out.push(issueOf(f));
    }
  }
  // Fehler vor Hinweisen
  return out.sort((a, b) => (a.severity === 'hint' ? 1 : 0) - (b.severity === 'hint' ? 1 : 0));
}

/** Raumpolygone (DTO, gebäudelokal) der Modellräume im Modellrahmen – für die Wendefläche (nur barrierefrei) */
function modelRoomPolys(v: Pick<FpVariant, 'units'>, part: FpModel, ids: ReadonlySet<string>): Map<string, CPt[]> {
  const out = new Map<string, CPt[]>();
  for (const id of ids) {
    const hit = dtoRoomOf(v, part, id);
    if (hit) out.set(id, hit.room.polygon.map((p) => toModel(part.frame, p)));
  }
  return out;
}

/** aufeinanderfolgende Operationen desselben Bauteils und derselben Art zu einer zusammenfassen (Ziehen = eine Operation) */
export function compactOps(ops: readonly PlanOp[]): PlanOp[] {
  const out: PlanOp[] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    // verschiedene Rückgängig-Gruppen (Wandzug) nie zusammenfassen: sonst nähme Rückgängig nach dem Neuladen zu viel bzw. zu wenig zurück
    if (last && (last.group ?? null) !== (op.group ?? null)) { out.push(op); continue; }
    // Fenster und Türen (planOpening.ts): ersetzt bzw. hebt auf
    const merged = last ? mergeOpeningOps(last, op) : undefined;
    if (merged !== undefined) { out.pop(); if (merged) out.push(merged); continue; }
    // Wandversatz nur in derselben Richtung zusammenfassen: hin und zurück ist nicht dasselbe wie die Summe – gehaltene Anschlusswände
    // bleiben beim Hinschieben stehen und folgen danach nicht mehr (Fuzz 18.11.: nach dem Speichern sah der Plan anders aus)
    // (ganze Wandlinie und einzelnes Stück nie zusammen)
    if (last && last.op === 'core.move' && op.op === 'core.move' && last.id === op.id && Math.sign(last.delta) === Math.sign(op.delta)) {
      out[out.length - 1] = { ...last, delta: Math.round((last.delta + op.delta) * 10000) / 10000 };
      continue;
    }
    // mit entfallender Wand (collapse) nie zusammenfassen: die Lage gilt nur auf dem Stand davor
    if (last && last.op === 'wall.move' && op.op === 'wall.move' && last.id === op.id && !last.collapse && !op.collapse && Math.sign(last.delta) === Math.sign(op.delta) && (last.line === true) === (op.line === true)) {
      out[out.length - 1] = { ...last, delta: Math.round((last.delta + op.delta) * 10000) / 10000 };
    } else if (last && last.op === op.op && last.id === op.id && (op.op === 'furniture.move' || op.op === 'door.move' || op.op === 'furniture.swap')) out[out.length - 1] = op;
    // Hinzufügen und gleich danach Verschieben bzw. Tauschen: ein Hinzufügen in der neuen Lage
    else if (last && last.id === op.id && (last.op === 'furniture.add' || last.op === 'furniture.swap') && op.op === 'furniture.move') out[out.length - 1] = { ...last, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId === undefined ? last.refWallId ?? null : op.refWallId };
    else if (last && last.id === op.id && last.op === 'furniture.add' && op.op === 'furniture.swap') out[out.length - 1] = { ...last, type: op.type, w: op.w, d: op.d, t: op.t, offset: op.offset, rotation: op.rotation, refWallId: op.refWallId === undefined ? last.refWallId : op.refWallId };
    else if (last && last.id === op.id && last.op === 'door.add' && op.op === 'door.move') out[out.length - 1] = { ...last, t: op.t };
    // Hinzufügen und gleich wieder Entfernen hebt sich auf – nicht bei Wänden: Teilen und wieder Verbinden leitet den Raum aus den
    // Wänden ab, das Polygon des Generators (Keil an der 84°-Ecke) kommt nicht zurück (Fuzz 19.11.: gespeichert ≠ angezeigt)
    else if (last && last.id === op.id && ((last.op === 'furniture.add' && op.op === 'furniture.remove') || (last.op === 'door.add' && op.op === 'door.remove'))) out.pop();
    else out.push(op);
  }
  return out;
}
