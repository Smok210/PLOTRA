// Wandgraph (Dok. 57 E2): eine Graph-Operation auf ein Teilstück des Bauteilmodells und die Raumpolygone der Variante übertragen.
//
// Ablauf: Graph aus den Modellwänden aufbauen (G0), Kopie verändern (G1), Flächen beider ableiten und vergleichen:
// - Räume, deren Fläche gleich bleibt, bleiben unberührt (ihr Polygon der Variante bleibt das des Generators);
// - jeder geänderte Raum geht in die neue Fläche, mit der er sich am meisten überdeckt (Nachfolger);
// - mehrere Räume in einer Fläche: verbunden, der größere bleibt (Kennung, Typ, Name);
// - eine geänderte Fläche ohne Raum, die einen alten Raum überdeckt: Teilung, neuer Raum (Typ aus der Operation, sonst Vorschlag:
//   Zimmer bzw. Schlafen mit Fenster, Abstellraum unter 4 m²);
// - Raum verschwindet, Fläche ohne lichte Weite, Räume verschiedener Wohnungen in einer Fläche: Operation nicht möglich (null).
// Danach: Modellwände schreiben (Lagen von Türen, Fenstern, Möbeln nachführen), Verweise auf Räume (Wandseiten, Türen, Fenster,
// Möbel) für die geänderten Räume neu bestimmen, Raumpolygone und Flächen der Variante setzen, Wohnungstyp nachzählen.
//
// Nur Typen aus dem Web; keine Svelte-/DOM-Abhängigkeit.

import polygonClipping from 'polygon-clipping';
import type { FpModel, FpModelPt, FpModelWall, FpUnit, FpUnitType, PtM } from '../floorPlanDto.js';
import { dist, dot, onSeg, pointInRing, r4, ringDist, signedArea, sub, unit, type Pt } from './geom.js';
import { cloneGraph, wallEnds, type GWall, type WallGraph } from './graph.js';
import { deriveFaces, faceContains, faceSeed, graphAndFaces, type Face } from './faces.js';
import { BASE_SLACK_M2, BASE_SLACK_REL, matchRoom, minusLinings } from './match.js';
import { clearOpFailure, opFailure } from './ops.js';
import { furnitureFrame, frameToModel } from '@plotra/engine/clearances';

// ---- Rahmen ----
export function toBuilding(frame: FpModel['frame'], p: Pt): PtM {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  return { x: frame.o.x + ux * p[0] + vx * p[1], y: frame.o.y + uy * p[0] + vy * p[1] };
}
export function toModelPt(frame: FpModel['frame'], p: PtM): Pt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}
/** Ring gebäudelokal, auf Millimeter (wie die Polygone des Generators); doppelte, gerade durchlaufende und Spitzen ohne Breite entfallen */
export function ringB(frame: FpModel['frame'], r: readonly Pt[]): PtM[] {
  let pts: PtM[] = [];
  // doppelte Punkte zuerst (auch der Schlusspunkt): sonst fiele eine Ecke neben ihrem Doppel als „gerade durchlaufend“ weg
  for (const p of r) {
    const q = toBuilding(frame, p);
    const m = { x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 };
    if (!pts.length || Math.hypot(m.x - pts[pts.length - 1]!.x, m.y - pts[pts.length - 1]!.y) >= 0.0005) pts.push(m);
  }
  while (pts.length > 3 && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) < 0.0005) pts.pop();
  // Ecken, die der Ring zweimal durchläuft (Steg eines Schlüssellochs, keyholeRing: Anfang am äußeren Ring und am Loch), bleiben –
  // liegt der Steg in der Flucht einer Kante (Wandrest frei im Raum, Steg längs seiner Fläche), fiele seine Rückkehr sonst als
  // „gerade durchlaufend“ weg und der Ring überschlüge sich (Fuzz 19.11.)
  const key = (p: PtM): string => `${p.x},${p.y}`;
  const count = new Map<string, number>();
  for (const p of pts) count.set(key(p), (count.get(key(p)) ?? 0) + 1);
  const bridge = (p: PtM): boolean => (count.get(key(p)) ?? 0) > 1;
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    const out: PtM[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = out.length ? out[out.length - 1]! : pts[pts.length - 1]!, p = pts[i]!, b = pts[(i + 1) % pts.length]!;
      if (bridge(p)) { out.push(p); continue; }
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const off = l > 1e-9 ? Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l : 0;
      const back = (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y) < 0;
      if (Math.hypot(p.x - a.x, p.y - a.y) < 0.0005 || off < (back ? 0.003 : 0.0006)) { changed = true; continue; }
      out.push(p);
    }
    if (out.length < 3) break;
    pts = out;
  }
  return pts;
}
const inPoly = (p: PtM, poly: readonly PtM[]): boolean => pointInRing([p.x, p.y], poly.map((q) => [q.x, q.y] as Pt));
const areaB = (poly: readonly PtM[]): number => Math.abs(signedArea(poly.map((q) => [q.x, q.y] as Pt)));

/** Raum der Variante, in dem ein Modellpunkt liegt */
export function dtoRoomIndex(units: readonly FpUnit[], frame: FpModel['frame'], at: Pt): { ui: number; ri: number } | null {
  const p = toBuilding(frame, at);
  // das kleinste Polygon, das den Punkt enthält: im UG umschließt das Polygon der Garage die Nebenräume in ihr (ohne Löcher) – der
  // Nebenraum fand sonst die Garage, und „Wand löschen“ scheiterte (Nutzer 13.12.2026: „Wände im UG sollten sich löschen lassen“)
  let best: { ui: number; ri: number } | null = null, bestA = Infinity;
  for (let ui = 0; ui < units.length; ui++) {
    const rooms = units[ui]!.rooms;
    for (let ri = 0; ri < rooms.length; ri++) {
      if (rooms[ri]!.polygon.length < 3 || !inPoly(p, rooms[ri]!.polygon)) continue;
      const a = areaB(rooms[ri]!.polygon);
      if (a < bestA) { bestA = a; best = { ui, ri }; }
    }
  }
  return best;
}

// ---- Wohnräume und Wohnungstyp ----
/** feste Einbauten, die bei einer Teilung bei ihrem Raum bleiben */
const FIXTURES: ReadonlySet<string> = new Set(['kuechenzeile', 'kochinsel', 'wc', 'waschtisch', 'handwaschbecken', 'dusche', 'badewanne']);
/** Raumarten, die als Zimmer zählen (Wohnungstyp „n-Zi“), ab 6 m² */
const LIVING: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'SCHLAFEN', 'ZIMMER', 'KIND', 'ARBEITEN']);
const LIVING_MIN_M2 = 6;
export const livingCount = (rooms: readonly { type: string; areaM2: number }[]): number => rooms.filter((r) => LIVING.has(r.type) && r.areaM2 >= LIVING_MIN_M2).length;
/** Wohnungstyp nach einer Änderung: alter Typ um die Änderung der Zimmerzahl versetzt (1–5) */
export function nextUnitType(u0: FpUnit, rooms: readonly { type: string; areaM2: number }[]): FpUnitType {
  const n0 = Number.parseInt(u0.unitType, 10) || 1;
  const n = Math.max(1, Math.min(5, n0 + livingCount(rooms) - livingCount(u0.rooms)));
  return `${n}Zi` as FpUnitType;
}

// ---- Vorschläge für neue Räume ----
export const SMALL_ROOM_M2 = 4;
export const DEFAULT_ROOM_LABEL: Record<string, string> = { NEBENRAUM: 'Nebenraum', ZIMMER: 'Zimmer', ABSTELL: 'Abstellraum', SCHLAFEN: 'Schlafen', KUECHE: 'Küche', BAD: 'Bad', WC: 'WC', HWR: 'HWR', FLUR: 'Flur', DIELE: 'Diele', ESSEN: 'Essen', WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche' };

/** Raumarten des Untergeschosses, aus denen neue Räume Nebenräume werden */
const UG_SOURCE: ReadonlySet<string> = new Set(['GARAGE', 'NEBENRAUM', 'KELLER', 'KELLERABTEIL', 'FAHRRAD', 'MUELL', 'TECHNIK', 'HEIZUNG', 'SONSTIGES', 'HAUSANSCHLUSS', 'SCHLEUSE']);

// ---- Ergebnis ----
export interface GraphEditOptions {
  /** Kennung des ersten neuen Raums (weitere: `<id>2`, `<id>3` …) */
  newRoomId: string;
  /** Art und Name eines neuen Raums (sonst Vorschlag) */
  newType?: string;
  newLabel?: string;
  /** Wohnungsumrisse nachführen (Trennwand verschoben); bekommt Wohnung und gibt neuen Umriss */
  outline?: (u: FpUnit) => PtM[];
  /** Wände, an denen sich Lagen nicht verschieben (Türen, Fenster, Möbel wandern mit der Wand) – Standard: alle stehen still */
  carry?: ReadonlySet<string>;
  /** Räume dürfen weder geteilt noch verbunden werden (Verschieben): sonst nicht möglich */
  keepRooms?: boolean;
  /**
   * Abweichung der abgeleiteten von der bisherigen Raumfläche, bis zu der abgeleitet wird: streng (1 dm², Standard – die bisherigen
   * Operationen fallen sonst auf die Polygonrechnung zurück) bzw. etwas weiter (neue Operationen ohne Rückfall: 2 dm²)
   */
  tolerant?: boolean;
}
export interface GraphEditResult {
  units: FpUnit[];
  /** geänderte und neue Wände */
  touched: string[];
  newRooms: string[];
  /** verbundene Räume: entfallen → bleibt */
  merged: { keep: string; drop: string }[];
  /** geteilte Räume: alter Raum → neuer Raum */
  split: { from: string; to: string }[];
  /**
   * geänderte Räume eines Altplans mit Basisabweichung (planGraph/match.ts): ihre Fläche des Generators passte nicht zu den Wänden,
   * sie rechnen trotzdem über den Graphen und haben jetzt Fläche und Polygon aus den Wänden (ohne Streifen, die unbeteiligte
   * Polygone der Variante belegen); `base` = abgeleitete minus bisherige Fläche vor der Operation (m²)
   */
  based?: { id: string; base: number }[];
}

/** abgeleitete Fläche passt zum Raum (Modellfläche bzw. Polygon der Variante), wenn sie so wenig abweicht */
const MATCH_M2 = 0.01;
/** neue Operationen (ohne Rückfall): bis 2 dm² (Rundung der Generator-Flächen) */
const TOLERANT_M2 = 0.02;
/** Basisabweichung: Überdeckung eines unbeteiligten Polygons der Variante, ab der der Raum den Streifen abgibt */
const BASE_OVERLAP_M2 = 0.005;
const closeB = (r: readonly PtM[]): [number, number][] => [...r, r[0]!].map((q) => [q.x, q.y] as [number, number]);
/**
 * dieselbe Fläche: gleiche Fläche (±1 dm²·10⁻²), gleich viele Löcher, jede Ecke höchstens 1 mm neben dem Rand der anderen (eine
 * zusätzliche Ecke auf einer Kante – Teilungspunkt, Stoß zweier Wandkörper – ändert die Fläche nicht)
 */
function sameFace(a: Face, b: Face): boolean {
  if (Math.abs(a.area - b.area) > 1e-3 || Math.abs(a.axisArea - b.axisArea) > 1e-3) return false;
  const ra = a.clear.length ? a.clear : a.axis, rb = b.clear.length ? b.clear : b.axis;
  if (a.clearHoles.length !== b.clearHoles.length) return false;
  const near = (x: readonly Pt[], y: readonly Pt[]) => x.every((p) => ringDist(p, y) <= SAME_M);
  return near(ra, rb) && near(rb, ra) && a.clearHoles.every((h, i) => near(h, b.clearHoles[i]!) && near(b.clearHoles[i]!, h));
}
const SAME_M = 0.001;

type MP = [number, number][][][];
const asPoly = (f: Face): [number, number][][] => [f.clear, ...f.clearHoles].map((r) => [...r, r[0]!].map((p) => [p[0], p[1]] as [number, number]));
const mpArea = (mp: MP): number => mp.reduce((s, pg) => s + pg.reduce((t, r, i) => t + (i === 0 ? 1 : -1) * Math.abs(signedArea(r as Pt[])), 0), 0);
const bbox = (r: readonly Pt[]): [number, number, number, number] => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
function overlap(a: Face, b: Face): number {
  if (!a.clear.length || !b.clear.length) return 0;
  const A = bbox(a.clear), B = bbox(b.clear);
  if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) return 0;
  try { return mpArea(polygonClipping.intersection(asPoly(a) as never, asPoly(b) as never) as MP); } catch { return 0; }
}

/**
 * Graph-Operation anwenden. `part` und `units` werden nicht verändert, wenn null zurückkommt; sonst ist `part` verändert (Aufrufer
 * arbeitet auf einer Kopie) und die neuen Wohnungen kommen zurück.
 */
/** Grund, warum die letzte Graph-Operation nicht möglich war (Hinweis für die Oberfläche und Tests) */
export let lastGraphFailure: string | null = null;
const fail = (why: string): null => { lastGraphFailure = why; return null; };
/** Grund zurücksetzen (vor einer Operation, die vielleicht gar nicht bis zur Ableitung kommt) */
export function clearGraphFailure(): void { lastGraphFailure = null; clearOpFailure(); }
/** Grund setzen (Prüfungen vor der Ableitung, planGraphOps.ts); gibt null zurück */
const UG_MERGE = new Set(['GARAGE', 'NEBENRAUM', 'KELLERABTEIL', 'KELLER', 'FLUR', 'HAUSANSCHLUSS', 'TECHNIK', 'FAHRRAD', 'MUELL']);
export function setGraphFailure(why: string): null { lastGraphFailure = why; return null; }

export function applyGraphEdit(part: FpModel, units: FpUnit[], edit: (g: WallGraph) => boolean, opts: GraphEditOptions): GraphEditResult | null {
  const { g: g0, faces: F0 } = graphAndFaces(part.walls as never);
  const g1 = cloneGraph(g0);
  lastGraphFailure = null;
  clearOpFailure();
  if (!edit(g1)) return fail(opFailure ? `edit:${opFailure}` : 'edit');
  const F1 = deriveFaces(g1);
  // gleiche Flächen vorher/nachher (Ecken bis 1 mm): Räume darin bleiben unberührt
  const same0 = new Set<Face>(), same1 = new Set<Face>();
  const sameOf = new Map<Face, Face>();
  for (const f1 of F1) for (const f0 of F0) if (!same0.has(f0) && sameFace(f0, f1)) { same0.add(f0); same1.add(f1); sameOf.set(f1, f0); break; }
  const changedF1 = F1.filter((f) => !same1.has(f));
  // eingeschnürte Fläche (zwei Teile, nur über einen Wandkopf verbunden): nicht eindeutig ableitbar
  for (const f of changedF1) if (f.pinched) return fail('pinched');

  // Räume und ihre Fläche vorher
  const faceOf0 = new Map<string, Face | null>();
  for (const r of part.rooms) {
    let best: Face | null = null;
    for (const f of F0) if (faceContains(f, r.at as Pt) && (!best || f.axisArea < best.axisArea)) best = f;
    faceOf0.set(r.id, best);
  }
  const roomsIn = new Map<Face, string[]>();
  for (const [id, f] of faceOf0) if (f) roomsIn.set(f, [...(roomsIn.get(f) ?? []), id]);
  const involved = part.rooms.filter((r) => { const f = faceOf0.get(r.id); return !!f && !same0.has(f); });
  for (const r of involved) {
    // Fläche schon vorher nicht eindeutig (Lücke im Modell): hier keine Ableitung möglich
    if (r.unitId && (roomsIn.get(faceOf0.get(r.id)!)?.length ?? 0) > 1) return fail(`ambiguous:${r.id}`);
  }
  const unitInvolved = involved.filter((r) => !!r.unitId);
  // die abgeleitete Fläche muss zum bisherigen Raum passen (Polygon der Variante bzw. Modellfläche) – sonst fehlt im Modell eine
  // Wand oder der Raum ist anders geschnitten (Treppenraum, Keil), und die Ableitung würde ihn verfälschen
  // Altplan (Basisabweichung): die Wände bestätigen die Ableitung, die Fläche des Generators weicht als Ausgangsfehler ab – der Raum
  // rechnet über den Graphen; erst eine weitere Abweichung (Fläche läuft durch eine fehlende Wand aus) lehnt ab
  const based: { id: string; base: number }[] = [];
  /** Räume mit Basisabweichung: Polygon der Variante ohne den Streifen, den unbeteiligte Polygone belegen (siehe unten) */
  const clipped = new Map<Face, PtM[]>();
  for (const r of unitInvolved) {
    const h = units.length ? dtoRoomIndex(units, part.frame, r.at as Pt) : null;
    const m = matchRoom(part, r, faceOf0.get(r.id)!, h ? units[h.ui]!.rooms[h.ri]!.polygon : null, opts.tolerant ? TOLERANT_M2 : MATCH_M2);
    if (!m.ok) return fail(`mismatch:${r.id}:${m.area.toFixed(2)}/${r.areaM2.toFixed(2)}`);
    if (m.by === 'base') based.push({ id: r.id, base: r4(m.base!) });
  }
  // Nachfolger: Paare (Raum, neue Fläche) nach Überdeckung absteigend; jede Fläche und jeder Raum einmal (der Raum, der eine Fläche
  // am meisten überdeckt, setzt sich in ihr fort); übrige Räume gehen in der Fläche auf, die sie am meisten überdecken (verbunden)
  const ov = new Map<string, Map<Face, number>>();
  const pairs: { id: string; f: Face; a: number }[] = [];
  // Räume ohne Wohnung (Treppenhaus, Podest) nur für die Nachfolge: ändert die Operation ihre Fläche (Kernwand verschoben, 22.11.),
  // setzen sie sich in ihrer Fläche fort – die wird kein neuer Raum einer Wohnung und kein Nachfolger eines Wohnraums
  const commonInvolved = involved.filter((r) => !r.unitId);
  for (const r of [...unitInvolved, ...commonInvolved]) {
    const f0 = faceOf0.get(r.id)!;
    const m = new Map<Face, number>();
    for (const f of changedF1) { const a = overlap(f0, f); if (a > 1e-4) { m.set(f, a); if (a >= 0.05) pairs.push({ id: r.id, f, a }); } }
    ov.set(r.id, m);
  }
  // Eine Teilung trennt die festen Einbauten (Küchenzeile, Kochinsel, Sanitärobjekte) nicht von ihrem Raum: die Teilfläche mit
  // ihnen setzt den Raum fort (sonst stünde nach einer Teilung die Küche im neuen „Schlafen“), erst danach entscheidet die Fläche
  const fixtures = new Map<string, Pt[]>();
  for (const f of part.furniture) {
    if (!f.roomId || !FIXTURES.has(f.type)) continue;
    const fr = furnitureFrame(part as never, f as never);
    if (!fr) continue;
    const c = frameToModel(fr, 0, fr.d / 2);
    (fixtures.get(f.roomId) ?? fixtures.set(f.roomId, []).get(f.roomId)!).push([c[0], c[1]]);
  }
  // nur für reine Teilstücke (Fläche überdeckt genau einen der beteiligten Räume): beim Verschieben einer Wand liegt ein Einbau
  // vorübergehend im Streifen des Nachbarn – dort gilt weiter die größte Überdeckung (Verbinden: siehe unten)
  const sources = new Map<Face, number>();
  for (const p of pairs) sources.set(p.f, (sources.get(p.f) ?? 0) + 1);
  const inFace = (id: string, f: Face): number => (fixtures.get(id) ?? []).filter((c) => faceContains(f, c)).length;
  const holds = (id: string, f: Face): number => (sources.get(f) === 1 ? inFace(id, f) : 0);
  pairs.sort((x, y) => holds(y.id, y.f) - holds(x.id, x.f) || y.a - x.a);
  const roomOfFace = new Map<Face, string>();
  const succ = new Map<string, Face>();
  for (const p of pairs) {
    if (succ.has(p.id) || roomOfFace.has(p.f)) continue;
    if (!p.f.clear.length) return fail(`noclear:${p.id}`);
    succ.set(p.id, p.f);
    roomOfFace.set(p.f, p.id);
  }
  const common = new Map<Face, string>();
  for (const r of commonInvolved) { const f = succ.get(r.id); if (f) { common.set(f, r.id); roomOfFace.delete(f); } }
  const roomById = new Map(part.rooms.map((r) => [r.id, r]));
  const merged: GraphEditResult['merged'] = [];
  const swapped = new Set<string>();
  for (const r of unitInvolved) {
    if (succ.has(r.id) || swapped.has(r.id)) continue;
    let best: Face | null = null, ba = 0;
    for (const [f, a] of ov.get(r.id)!) if (a > ba) { ba = a; best = f; }
    if (!best || ba < 0.05 || !roomOfFace.has(best)) return fail(`vanish:${r.id}`); // Raum verschwindet
    const keep = roomOfFace.get(best)!;
    // UG: Nebenraum geht in der Tiefgarage bzw. in einem Nebenraum der anderen Gruppe auf (Nutzer 11.12.2026, isRemovableWall)
    if (roomById.get(keep)!.unitId !== r.unitId && !(UG_MERGE.has(roomById.get(keep)!.type) && UG_MERGE.has(r.type))) return fail(`units:${r.id}`);
    // Verbinden: der Raum mit den Einbauten (Küche, Sanitär) setzt sich fort, nicht der größere ohne sie
    const prev = merged.find((m) => m.keep === keep);
    if (!prev && ov.get(r.id)!.get(best)! >= 0.5 * faceOf0.get(r.id)!.area && inFace(r.id, best) > 0 && inFace(keep, best) === 0) {
      roomOfFace.set(best, r.id);
      succ.delete(keep);
      succ.set(r.id, best);
      merged.push({ keep: r.id, drop: keep });
      swapped.add(keep);
      continue;
    }
    merged.push({ keep, drop: r.id });
  }
  // neue Räume: geänderte Flächen ohne Raum, die einen geänderten Raum überdecken
  const split: GraphEditResult['split'] = [];
  const newFaces: { f: Face; from: string; id: string }[] = [];
  let k = 0;
  for (const f of changedF1) {
    if (roomOfFace.has(f) || common.has(f)) continue;
    let src: string | null = null, sa = 0;
    for (const r of unitInvolved) { const a = ov.get(r.id)!.get(f) ?? 0; if (a > sa) { sa = a; src = r.id; } }
    if (!src || sa < 0.05) continue;
    if (f.area < 0.3) return fail(`sliver:${src}`); // Splitter
    const id = k === 0 ? opts.newRoomId : `${opts.newRoomId}${k + 1}`;
    k++;
    if (roomById.has(id)) return fail(`dupid:${id}`);
    newFaces.push({ f, from: src, id });
    roomOfFace.set(f, id);
    split.push({ from: src, to: id });
  }

  // eine Fläche ohne Raum (Lücke im Modell, Nebenfläche ohne Schild) darf nicht in einem Raum aufgehen
  const seeded = new Set(roomsIn.keys());
  // ein beteiligter Raum, dessen Polygon der Variante über eine unveränderte Fläche ohne Raum reicht (Nische hinter einer gekürzten
  // Wand mit schmalem Spalt): seine Graphfläche gäbe nur einen Teil wieder, das Neuaufbauen verlöre die Nische – Rückfall auf die
  // Polygonrechnung (Nutzermeldung 22.11.)
  if (units.length) {
    const own = new Set(unitInvolved.map((r) => { const h = dtoRoomIndex(units, part.frame, r.at as Pt); return h ? `${h.ui}:${h.ri}` : ''; }));
    for (const f0 of F0) {
      if (seeded.has(f0) || !same0.has(f0) || f0.area < 0.05 || !f0.clear.length) continue;
      const h = dtoRoomIndex(units, part.frame, faceSeed(f0));
      if (h && own.has(`${h.ui}:${h.ri}`)) return fail(`mismatch:${units[h.ui]!.rooms[h.ri]!.label}:multiface`); // wie mismatch: Rückfall auf Polygone (planGraphOps.ts fallback)
    }
  }
  for (const f0 of F0) {
    if (seeded.has(f0) || same0.has(f0) || f0.area < 0.05) continue;
    // Ausnahme: die Fläche gehört schon zum Polygon genau des Raums, in dem sie aufgeht (Nische hinter einer gekürzten Wand, deren
    // Spalt zur Nachbarwand schmaler ist als die Wand dick – Nutzermeldung 22.11.): dann ist sie keine Lücke, der Raum bekommt nur
    // seine eigene Fläche zurück
    const seedDto = units.length && f0.clear.length ? dtoRoomIndex(units, part.frame, faceSeed(f0)) : null;
    // verwaiste Nische (in keinem Polygon der Variante, ringsum nur Innen- bzw. Trennwände, mindestens eine Innenwand): keine Lücke
    // im Modell (die liegen an Außen- und Kernwänden), sie darf in einem Raum der Wohnung aufgehen
    const kinds = f0.wallIds.map((id) => g0.walls.get(id)?.kind);
    const orphan = !seedDto && f0.clear.length > 0 && kinds.length > 0 && kinds.every((k) => k === 'innen' || k === 'trenn' || k === 'virtuell') && kinds.includes('innen');
    const ownPoly = (id: string): boolean => {
      const rm = roomById.get(id);
      if (orphan) return !!rm?.unitId;
      const h = seedDto && rm ? dtoRoomIndex(units, part.frame, rm.at as Pt) : null;
      return !!h && h.ui === seedDto!.ui && h.ri === seedDto!.ri;
    };
    let absorbed = false;
    for (const f of roomOfFace.keys()) {
      if (overlap(f0, f) <= 0.05) continue;
      if (!ownPoly(roomOfFace.get(f)!)) return fail(`absorb:${roomOfFace.get(f)}`);
      absorbed = true;
    }
    if (absorbed) continue;
    // … und sich nicht ändern, wenn sie zu einem Polygon der Variante gehört (Raum, dessen Fläche des Generators über mehrere Flächen
    // des Graphen reicht – Diele der Stufe 2 ohne trennende Wand): sonst bliebe das Polygon stehen, während ein Nachbar in die Fläche
    // wächst (Fuzz 19.11.: Wand um ihre Stärke verschoben – der Nachbar bekommt das alte Band, das Polygon der Diele behält das neue)
    const h = units.length && f0.clear.length ? dtoRoomIndex(units, part.frame, faceSeed(f0)) : null;
    if (h) return fail(`absorb:${units[h.ui]!.rooms[h.ri]!.label}`);
  }
  if (opts.keepRooms && (merged.length || split.length)) return fail(`topology:${[...merged.map((m) => `${m.drop}>${m.keep}`), ...split.map((x) => `${x.from}<${x.to}`)].join(',')}`);

  // ---- Variante: Zuordnung Modellraum → Raum der Variante, bevor sich Saatpunkte ändern ----
  const dtoOf = new Map<string, { ui: number; ri: number }>();
  for (const r of unitInvolved) { const h = dtoRoomIndex(units, part.frame, r.at as Pt); if (h) dtoOf.set(r.id, h); }
  // jeder geänderte Raum braucht sein Polygon in der Variante (sonst ginge Fläche verloren); zwei Räume teilen eins nur, wenn sie zu
  // derselben Wohnung gehören (Diele und Flur des Generators an einer offenen Grenze, ein Polygon „Diele“ in der Variante – Nutzer
  // 13.12.2026: Kernwände ließen sich nicht verschieben): das Polygon wird dann die Vereinigung ihrer Flächen
  const used = new Map<string, string>();
  /** Polygone der Variante, die mehrere Räume des Modells wiedergeben: Schlüssel → unbeteiligte Räume (deren Fläche bleibt) */
  const sharedDto = new Map<string, string[]>();
  if (units.length) {
    for (const r of unitInvolved) {
      const h = dtoOf.get(r.id);
      if (!h) return fail(`nodto:${r.id}`);
      const k = `${h.ui}:${h.ri}`;
      if (used.has(k)) {
        if (used.get(k) !== r.unitId) return fail(`shared:${r.id}`);
        if (!sharedDto.has(k)) sharedDto.set(k, []);
        continue;
      }
      used.set(k, r.unitId!);
    }
    // ein Polygon der Variante, das auch ein unbeteiligter Raum nutzt (Gebäudefuge: Diele und Flur in einem Polygon): nur derselben
    // Wohnung – seine Fläche geht unverändert in die Vereinigung ein; sonst verlöre der andere Raum seine Fläche
    for (const r of part.rooms) {
      if (!r.unitId || unitInvolved.includes(r)) continue;
      const h = dtoRoomIndex(units, part.frame, r.at as Pt);
      const k = h ? `${h.ui}:${h.ri}` : '';
      if (!h || !used.has(k)) continue;
      if (used.get(k) !== r.unitId) return fail(`shared:${r.id}`);
      sharedDto.set(k, [...(sharedDto.get(k) ?? []), r.id]);
    }
    // Basisabweichung: die Fläche des Generators hält die Teilung, nicht die Wände (z. B. Grenze an einer virtuellen Wand anders
    // gezogen, Nachbarpolygon nach einer Polygonrechnung versetzt). Der Raum aus den Wänden überließe sonst einen Streifen doppelt:
    // er gibt ab, was unbeteiligte Polygone der Variante schon belegen – deren Fläche bleibt, Polygon und Fläche passen zusammen.
    // Wäre das mehr als die Basisabweichung zulässt, stimmen Variante und Wände nicht überein: Rückfall wie bisher
    if (based.length) {
      const others = units.flatMap((u, ui) => u.rooms.flatMap((x, ri) => (used.has(`${ui}:${ri}`) || x.polygon.length < 3 ? [] : [[closeB(x.polygon)]])));
      for (const [f, id] of roomOfFace) {
        const poly = ringB(part.frame, minusLinings(part, f).ring);
        if (poly.length < 3) continue;
        const a0 = areaB(poly);
        let mp: MP;
        try { mp = polygonClipping.difference([closeB(poly)] as never, ...(others as never[])) as MP; } catch { continue; }
        let best: [number, number][] | null = null, ba = 0;
        for (const pg of mp) { const a = Math.abs(signedArea(pg[0] as Pt[])); if (a > ba) { ba = a; best = pg[0]!; } }
        if (!best || a0 - ba <= BASE_OVERLAP_M2) continue;
        if (a0 - ba > Math.max(BASE_SLACK_M2, a0 * BASE_SLACK_REL)) return fail(`mismatch:${id}:overlap`);
        const ring = best.slice(0, -1).map(([x, y]) => ({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }));
        clipped.set(f, signedArea(ring.map((q) => [q.x, q.y] as Pt)) >= 0 ? ring : ring.reverse());
        // die abgegebene Fläche ist Teil der Basisabweichung: vermerkt wird nur, was die Fläche tatsächlich springt – gibt der Raum den
        // ganzen Streifen ab, bleibt seine Fläche die des Generators und der Vermerk folgt erst, wenn der Streifen frei wird (Fuzz 19.11.:
        // Diele vermerkt, ohne zu springen; als der Nachbar den Streifen räumte, sprang sie unvermerkt um 10 dm²)
        const b = based.find((x) => x.id === id);
        if (b) b.base = r4(b.base - (a0 - ba));
      }
    }
    for (let i = based.length - 1; i >= 0; i--) if (Math.abs(based[i]!.base) <= BASE_OVERLAP_M2) based.splice(i, 1);
  }

  // ---- Wände schreiben ----
  const touched = writeWalls(part, g0, g1, opts.carry);

  // ---- Räume im Modell ----
  for (const { keep, drop } of merged) renameRoomRefs(part, drop, keep);
  const dropped = new Set(merged.map((m) => m.drop));
  const geo = new Map<string, { ring: Pt[]; area: number; f: Face; poly: PtM[] }>();
  for (const [f, id] of roomOfFace) {
    // Fläche aus dem ausgegebenen Polygon (auf Millimeter, bereinigt): Fläche und Polygon passen immer zusammen
    const ml = minusLinings(part, f);
    const poly = clipped.get(f) ?? ringB(part.frame, ml.ring);
    geo.set(id, { ring: ml.ring, area: areaB(poly), f, poly });
  }
  const hasWindowIn = (f: Face): boolean => part.windows.some((w) => { const x = part.walls.find((y) => y.id === w.wallId); if (!x) return false; const p = wallPt(x, w.t, 0); return [1, -1].some((s) => faceContains(f, wallPt(x, w.t, s * (x.thickness / 2 + 0.05)))) && !!p; });
  const typeFor = (nf: { f: Face; from: string }): string => {
    if (opts.newType) return opts.newType;
    // Untergeschoss: aus der Garage oder einem Nebenraum abgetrennt wird ein Nebenraum, kein Wohnraum (Nutzer 13.12.2026)
    if (UG_SOURCE.has(roomById.get(nf.from)?.type ?? '')) return 'NEBENRAUM';
    const a = geo.get(roomOfFace.get(nf.f)!)!.area;
    if (a < SMALL_ROOM_M2) return 'ABSTELL';
    const src = roomById.get(nf.from)!;
    const unitRooms = part.rooms.filter((r) => r.unitId === src.unitId);
    if (hasWindowIn(nf.f) && a >= 8 && !unitRooms.some((r) => r.type === 'SCHLAFEN')) return 'SCHLAFEN';
    return 'ZIMMER';
  };
  const newTypes = new Map(newFaces.map((nf) => [nf.id, typeFor(nf)]));
  part.rooms = part.rooms.filter((r) => !dropped.has(r.id)).map((r) => {
    const g = geo.get(r.id);
    if (!g) return r;
    // Schildpunkt bleibt, solange er sicher im neuen Polygon liegt – nicht auf dessen Rand (eine verlängerte offene Grenze, Stärke 0,
    // kann genau durch ihn laufen; Fuzz 19.11.: der Raum fand sein Polygon nicht mehr)
    const atB = toBuilding(part.frame, r.at as Pt);
    const keepAt = faceContains(g.f, r.at as Pt) && pointInRing(r.at as Pt, g.f.clear) && inPoly(atB, g.poly) && ringDist([atB.x, atB.y], g.poly.map((q) => [q.x, q.y] as Pt)) > 0.01;
    const at = keepAt ? r.at : rp(faceSeed(g.f));
    return { ...r, at, areaM2: r3(g.area), wallIds: g.f.wallIds.filter((id) => part.walls.some((w) => w.id === id)) };
  });
  // Räume ohne Wohnung: Schildpunkt in ihrer neuen Fläche; die Fläche ändert sich um die Änderung der Graphfläche (das Podest des
  // Generators ist nur ein Teil des Treppenhauses)
  if (common.size) {
    const byId = new Map([...common].map(([f, id]) => [id, f] as const));
    const faceArea = (f: Face): number => areaB(ringB(part.frame, minusLinings(part, f).ring));
    part.rooms = part.rooms.map((r) => {
      const f = byId.get(r.id), f0 = faceOf0.get(r.id);
      if (!f || !f0) return r;
      const at = faceContains(f, r.at as Pt) ? r.at : rp(faceSeed(f));
      return { ...r, at, areaM2: r3(Math.max(0, r.areaM2 + faceArea(f) - faceArea(f0))), wallIds: f.wallIds.filter((id) => part.walls.some((w) => w.id === id)) };
    });
  }
  for (const nf of newFaces) {
    const src = roomById.get(nf.from)!;
    const g = geo.get(nf.id)!;
    part.rooms.push({ id: nf.id, type: newTypes.get(nf.id)!, unitId: src.unitId, wallIds: g.f.wallIds.filter((id) => part.walls.some((w) => w.id === id)), at: rp(faceSeed(nf.f)), areaM2: r3(g.area) });
  }
  // Verweise der geänderten Räume neu bestimmen (Lage in den neuen Flächen)
  const ids = new Set<string>([...roomOfFace.values(), ...dropped, ...unitInvolved.map((r) => r.id)]);
  // unveränderte Flächen mit ihrem (einzigen) Raum: eine Wandseite, die an einen geänderten und einen unveränderten Raum grenzt (Wand
  // gekürzt bzw. geteilt, Raute dazwischen), zählt beide (sonst nennte sie nur den geänderten – die Wand gälte als Wandrest)
  const stay = new Map<Face, string>();
  for (const [f1, f0] of sameOf) { const rs = roomsIn.get(f0); if (rs?.length === 1 && !dropped.has(rs[0]!)) stay.set(f1, rs[0]!); }
  rehomeRefs(part, ids, roomOfFace, changedF1, new Set(touched), stay);

  // ---- Variante ----
  let next = units;
  if (units.length) {
    const unitsTouched = new Set<number>();
    const rooms = units.map((u) => u.rooms.slice() as (FpUnit['rooms'][number] | null)[]);
    /** geteilte Polygone: Flächen der beteiligten Räume, vereinigt nach der Schleife */
    const pieces = new Map<string, { poly: PtM[]; area: number }[]>();
    for (const [f, id] of roomOfFace) {
      const g = geo.get(id)!;
      const poly = g.poly;
      const areaM2 = Math.round(g.area * 100) / 100;
      const h = dtoOf.get(id);
      if (h && sharedDto.has(`${h.ui}:${h.ri}`)) {
        const k = `${h.ui}:${h.ri}`;
        pieces.set(k, [...(pieces.get(k) ?? []), { poly, area: g.area }]);
        unitsTouched.add(h.ui);
        continue;
      }
      if (h) {
        const r0 = units[h.ui]!.rooms[h.ri]!;
        rooms[h.ui]![h.ri] = { ...r0, polygon: poly, areaM2 };
        unitsTouched.add(h.ui);
        continue;
      }
      const nf = newFaces.find((x) => x.f === f);
      const hs = nf ? dtoOf.get(nf.from) : undefined;
      if (nf && hs) {
        const type = newTypes.get(nf.id)!;
        rooms[hs.ui]!.push({ type, label: opts.newLabel || DEFAULT_ROOM_LABEL[type] || type, areaM2, polygon: poly });
        unitsTouched.add(hs.ui);
      }
    }
    // geteilte Polygone: Vereinigung der neuen Flächen und der unveränderten der unbeteiligten Räume, Fläche als Summe
    for (const [k, ps] of pieces) {
      const [ui, ri] = k.split(':').map(Number) as [number, number];
      const all = [...ps];
      for (const id of sharedDto.get(k) ?? []) {
        const r = part.rooms.find((x) => x.id === id);
        let best: Face | null = null;
        for (const f of F1) if (r && faceContains(f, r.at as Pt) && (!best || f.axisArea < best.axisArea)) best = f;
        if (best) { const poly = ringB(part.frame, minusLinings(part, best).ring); all.push({ poly, area: areaB(poly) }); }
      }
      let poly = all[0]!.poly;
      try {
        const mp = polygonClipping.union(...(all.map((x) => [closeB(x.poly)]) as never as [never])) as MP;
        let ba = 0;
        for (const pg of mp) {
          const a = Math.abs(signedArea(pg[0] as Pt[]));
          if (a <= ba) continue;
          ba = a;
          const ring = pg[0]!.slice(0, -1).map(([x, y]) => ({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }));
          poly = signedArea(ring.map((q) => [q.x, q.y] as Pt)) >= 0 ? ring : ring.reverse();
        }
      } catch { /* erste Fläche */ }
      const r0 = units[ui]!.rooms[ri]!;
      rooms[ui]![ri] = { ...r0, polygon: poly, areaM2: Math.round(all.reduce((a, x) => a + x.area, 0) * 100) / 100 };
    }
    for (const { keep, drop } of merged) {
      const hd = dtoOf.get(drop), hk = dtoOf.get(keep);
      if (hd) { rooms[hd.ui]![hd.ri] = null; unitsTouched.add(hd.ui); }
      if (hd && hk) {
        // Küche mit Wohnen bzw. Essen zusammengelegt: Name wie im Generator (offene Küche), Raumart die des Wohnraums
        const rk = units[hk.ui]!.rooms[hk.ri]!, rd = units[hd.ui]!.rooms[hd.ri]!;
        const types = new Set([rk.type, rd.type]);
        if (types.has('KUECHE') && (types.has('WOHNEN') || types.has('ESSEN') || types.has('WOHNKUECHE'))) {
          const label = types.has('ESSEN') || /essen/i.test(rk.label) ? 'Wohnen/Kochen/Essen' : 'Wohnen/Kochen';
          const cur = rooms[hk.ui]![hk.ri]!;
          const type = rk.type === 'KUECHE' ? (rd.type === 'ESSEN' ? 'WOHNEN' : rd.type) : rk.type;
          rooms[hk.ui]![hk.ri] = { ...cur, label, type };
          part.rooms = part.rooms.map((r) => (r.id === keep ? { ...r, type } : r));
        }
      }
    }
    next = units.map((u, ui) => {
      const outline = opts.outline ? opts.outline(u) : u.polygon;
      if (!unitsTouched.has(ui) && outline === u.polygon) return u;
      const rs = rooms[ui]!.filter((r): r is FpUnit['rooms'][number] => !!r);
      return { ...u, rooms: rs, polygon: outline, unitType: nextUnitType(u, rs) };
    });
  }
  return { units: next, touched, newRooms: newFaces.map((n) => n.id), merged, split, ...(based.length ? { based } : {}) };
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const rp = (p: Pt): FpModelPt => [r4(p[0]), r4(p[1])];
function wallPt(w: Pick<FpModelWall, 'a' | 'b'>, t: number, off: number): Pt {
  const d = unit(sub(w.b as Pt, w.a as Pt));
  return [w.a[0] + d[0] * t - d[1] * off, w.a[1] + d[1] * t + d[0] * off];
}

/** Möbel, deren Rückseite höchstens so weit von der Wandfläche entfernt ist, stehen an der Wand (wandern mit ihr) */
const FACE_M = 0.02;

/**
 * Modellwände aus G1 schreiben: neue anlegen, entfernte löschen (mit ihren Türen und Öffnungen; Möbel beziehen sich auf eine andere
 * Wand), geänderte neu setzen. Lagen auf einer geänderten Wand: bleibt die Richtung, stehen Türen, Fenster, Öffnungen und frei
 * stehende Möbel still (t wird um die Verschiebung von a nachgeführt); Möbel an der Wandfläche wandern mit (bzw. alles auf Wänden
 * in `carry`). Dreht sich die Wand, bleibt t ab a.
 */
function writeWalls(part: FpModel, g0: WallGraph, g1: WallGraph, carry?: ReadonlySet<string>): string[] {
  const touched: string[] = [];
  const byId = new Map(part.walls.map((w) => [w.id, w]));
  // entfernte Wände (auch geteilte: ihre Lagen gehen an die Teile)
  const children = new Map<string, GWall[]>();
  for (const w of g1.walls.values()) if (w.parent && !g0.walls.has(w.id)) children.set(w.parent, [...(children.get(w.parent) ?? []), w]);
  const out: FpModelWall[] = [];
  const backs = new Map<string, Pt>();
  for (const w of part.walls) {
    if (g1.walls.has(w.id) || !g0.walls.has(w.id)) { out.push(w); continue; }
    const kids = children.get(w.id);
    if (kids) {
      // Teilung: Lagen nach t auf die Teile
      const first = kids.find((x) => x.id.endsWith('.1')) ?? kids[0]!;
      const e1 = wallEnds(g1, first);
      const tSplit = dist(w.a as Pt, e1.b);
      const second = kids.find((x) => x !== first);
      const move = (getT: () => number, set: (wallId: string, t: number) => void) => { const t = getT(); if (t <= tSplit || !second) set(first.id, t); else set(second.id, t - tSplit); };
      for (const d of part.doors) if (d.wallId === w.id) move(() => d.t, (id, t) => { d.wallId = id; d.t = r4(t); });
      for (const f of part.windows) if (f.wallId === w.id) move(() => f.t, (id, t) => { f.wallId = id; f.t = r4(t); });
      for (const o of part.openings ?? []) if (o.wallId === w.id) move(() => o.t, (id, t) => { o.wallId = id; o.t = r4(t); });
      for (const f of part.furniture) if (f.refWallId === w.id) move(() => f.t, (id, t) => { f.refWallId = id; f.t = r4(t); });
      for (const b of part.balconies) if (b.facadeWallId === w.id) move(() => b.t, (id, t) => { b.facadeWallId = id; b.t = r4(t); });
      for (const l of part.linings ?? []) if (l.wallId === w.id) l.wallId = first.id;
      for (const r of part.rooms) if (r.wallIds.includes(w.id)) r.wallIds = [...r.wallIds.filter((x) => x !== w.id), ...kids.map((x) => x.id)];
      continue;
    }
    // entfernt
    for (const f of part.furniture) if (f.refWallId === w.id) backs.set(f.id, wallPt(w, f.t, f.offset));
    part.doors = part.doors.filter((d) => d.wallId !== w.id);
    part.windows = part.windows.filter((d) => d.wallId !== w.id);
    if (part.openings) part.openings = part.openings.filter((o) => o.wallId !== w.id);
    for (const r of part.rooms) if (r.wallIds.includes(w.id)) r.wallIds = r.wallIds.filter((x) => x !== w.id);
  }
  part.walls = out;
  // geänderte und neue Wände
  for (const gw of g1.walls.values()) {
    const e = wallEnds(g1, gw);
    const old = byId.get(gw.id);
    if (old && g0.walls.has(gw.id)) {
      if (dist(old.a as Pt, e.a) < 1e-6 && dist(old.b as Pt, e.b) < 1e-6) continue;
      // im Graphen unverändert (Modellpunkte, die der Aufbau neben die Knotenachse gelegt hat, bleiben wie sie sind)
      const e0 = wallEnds(g0, g0.walls.get(gw.id)!);
      if (dist(e0.a, e.a) < 1e-9 && dist(e0.b, e.b) < 1e-9) continue;
      const d0 = unit(sub(old.b as Pt, old.a as Pt)), d1 = unit(sub(e.b, e.a));
      const same = Math.abs(d0[0] * d1[1] - d0[1] * d1[0]) < 1e-6 && dot(d0, d1) > 0;
      const s = same ? dot(sub(e.a, old.a as Pt), d0) : 0;
      const moveWith = carry?.has(gw.id) ?? false;
      const oldW = { a: old.a, b: old.b };
      if (same && !moveWith && Math.abs(s) > 1e-9) {
        for (const d of part.doors) if (d.wallId === gw.id) d.t = r4(d.t - s);
        for (const f of part.windows) if (f.wallId === gw.id) f.t = r4(f.t - s);
        for (const o of part.openings ?? []) if (o.wallId === gw.id) o.t = r4(o.t - s);
        for (const b of part.balconies) if (b.facadeWallId === gw.id) b.t = r4(b.t - s);
      }
      // Vorsatzschalen (Keile vor der Wandfläche) gehören zur Wand: sie gehen mit ihr – längs bleiben sie stehen wie die Öffnungen,
      // quer folgen sie der Fläche; dreht sich die Wand, starr mit ihr. Sonst blieben sie an der alten Stelle im Raum stehen und
      // schnitten ihn als Schlitz ein bzw. ganz durch (minusLinings: nur das größte Stück bliebe – Fläche ginge verloren)
      for (const l of part.linings ?? []) {
        if (l.wallId !== gw.id) continue;
        if (same) {
          const dl = sub(e.a, old.a as Pt), along = dot(dl, d0);
          l.poly = l.poly.map((q) => rp([q[0] + dl[0] - d0[0] * along, q[1] + dl[1] - d0[1] * along]));
        } else {
          l.poly = l.poly.map((q) => {
            const v = sub(q as Pt, old.a as Pt), t = dot(v, d0), o = d0[0] * v[1] - d0[1] * v[0];
            return rp([e.a[0] + d1[0] * t - d1[1] * o, e.a[1] + d1[1] * t + d1[0] * o]);
          });
        }
      }
      old.a = rp(e.a);
      old.b = rp(e.b);
      for (const f of part.furniture) {
        if (f.refWallId !== gw.id) continue;
        const atFace = Math.abs(Math.abs(f.offset) - old.thickness / 2) <= FACE_M || Math.abs(f.offset) <= old.thickness / 2;
        if (atFace || moveWith) { if (same && !moveWith) f.t = r4(f.t - s); continue; }
        // frei im Raum: bleibt stehen
        const B = wallPt(oldW, f.t, f.offset);
        const l = onSeg(old.a as Pt, old.b as Pt, B);
        f.t = r4(l.t); f.offset = r4(l.off);
      }
      touched.push(gw.id);
      continue;
    }
    const nw: FpModelWall = { id: gw.id, a: rp(e.a), b: rp(e.b), thickness: gw.thickness, kind: gw.kind, tragend: gw.tragend, ...(gw.unitId ? { unitId: gw.unitId } : {}) };
    (nw as FpModelWall & { origin?: string; parent?: string }).origin = gw.origin;
    if (gw.parent) (nw as FpModelWall & { parent?: string }).parent = gw.parent;
    const src = gw.parent ? byId.get(gw.parent) : undefined;
    // Teilstück einer geteilten Wand: Räume, Wohnung und Fassade (Galerie, ohne Fenster) wie die Ausgangswand
    if (src) { if (src.roomLeft) nw.roomLeft = src.roomLeft; if (src.roomRight) nw.roomRight = src.roomRight; if (src.unitId) nw.unitId = src.unitId; if (src.facade) nw.facade = src.facade; }
    part.walls.push(nw);
    touched.push(gw.id);
  }
  // Möbel entfernter Wände: an die nächste gleichgerichtete Wand
  for (const [fid, back] of backs) {
    const f = part.furniture.find((x) => x.id === fid)!;
    const re = rehomeFurniture(part, back, f.rotation, f.w);
    if (re) { f.refWallId = re.refWallId; f.t = re.t; f.offset = re.offset; } else f.refWallId = null;
  }
  return touched;
}

/** Verweise auf einen Raum umhängen (Wände, Türen, Öffnungen, Fenster, Möbel, Freisitze, Vorsatzschalen) */
function renameRoomRefs(part: FpModel, from: string, to: string): void {
  const m = (x: string | null | undefined) => (x === from ? to : x);
  for (const w of part.walls) { if (w.roomLeft === from) w.roomLeft = to; if (w.roomRight === from) w.roomRight = to; }
  for (const d of part.doors) { d.rooms = [m(d.rooms[0]) ?? null, m(d.rooms[1]) ?? null]; d.swingInto = m(d.swingInto) ?? null; }
  for (const o of part.openings ?? []) o.rooms = [m(o.rooms[0]) ?? null, m(o.rooms[1]) ?? null];
  for (const f of part.windows) f.roomId = m(f.roomId) ?? null;
  for (const f of part.furniture) if (f.roomId === from) f.roomId = to;
  for (const b of part.balconies) b.roomId = m(b.roomId) ?? null;
  for (const l of part.linings ?? []) l.roomId = m(l.roomId) ?? null;
}

/** Möbel auf eine andere Wand umrechnen, ohne dass es sich bewegt: die nächste gleichgerichtete Wand, sonst die nächste */
function rehomeFurniture(part: FpModel, back: Pt, rotation: number, w: number): { refWallId: string; t: number; offset: number } | null {
  const rad = (rotation * Math.PI) / 180;
  const lx = Math.cos(rad), ly = Math.sin(rad);
  let best: { x: FpModelWall; dist: number; par: boolean } | null = null;
  for (const x of part.walls) {
    if (x.kind === 'virtuell' || dist(x.a as Pt, x.b as Pt) <= 0) continue;
    const d = unit(sub(x.b as Pt, x.a as Pt));
    const par = Math.abs(lx * d[1] - ly * d[0]) < 0.02;
    const l = onSeg(x.a as Pt, x.b as Pt, back);
    const along = l.t < -w / 2 ? -w / 2 - l.t : l.t > l.len + w / 2 ? l.t - l.len - w / 2 : 0;
    const dd = Math.hypot(Math.abs(l.off), along);
    if (!best || (par && !best.par) || (par === best.par && dd < best.dist)) best = { x, dist: dd, par };
  }
  if (!best) return null;
  const l = onSeg(best.x.a as Pt, best.x.b as Pt, back);
  return { refWallId: best.x.id, t: r4(l.t), offset: r4(l.off) };
}

/**
 * Verweise auf die geänderten Räume (`ids`) neu bestimmen: Wandseiten (Mehrheit von Proben längs der Wand), Türen und Öffnungen
 * (beide Seiten an ihrer Lage), Fenster (Innenseite), Möbel (Mitte), Freisitze.
 */
function rehomeRefs(part: FpModel, ids: ReadonlySet<string>, roomOfFace: ReadonlyMap<Face, string>, faces: readonly Face[], touched: ReadonlySet<string>, stay: ReadonlyMap<Face, string> = new Map()): void {
  const roomAt = (p: Pt): string | null => {
    let best: Face | null = null;
    for (const f of faces) if (roomOfFace.has(f) && faceContains(f, p) && (!best || f.axisArea < best.axisArea)) best = f;
    return best ? roomOfFace.get(best)! : null;
  };
  /** Raum an p auch in unveränderten Flächen (nur für die Wandseiten) */
  const roomAtAny = (p: Pt): string | null => {
    const r = roomAt(p);
    if (r) return r;
    let best: Face | null = null;
    for (const f of stay.keys()) if (faceContains(f, p) && (!best || f.axisArea < best.axisArea)) best = f;
    return best ? stay.get(best)! : null;
  };
  const sides = (w: FpModelWall, t: number, e: number): [string | null, string | null] => [roomAt(wallPt(w, t, w.thickness / 2 + e)), roomAt(wallPt(w, t, -(w.thickness / 2 + e)))];
  for (const w of part.walls) {
    const len = dist(w.a as Pt, w.b as Pt);
    if (!(len > 0)) continue;
    for (const [side, sgn] of [['roomLeft', 1], ['roomRight', -1]] as const) {
      const cur = w[side];
      // nur Seiten an geänderten Räumen, und neue bzw. geänderte Wände ohne Verweis (außer Trennwänden: sie tragen keine)
      if (cur !== undefined ? !ids.has(cur) : !touched.has(w.id) || (w.kind !== 'innen' && w.kind !== 'virtuell')) continue;
      const votes = new Map<string, number>();
      for (let k = 1; k < 8; k++) { const r = roomAtAny(wallPt(w, (len * k) / 8, sgn * (w.thickness / 2 + 0.03))); if (r) votes.set(r, (votes.get(r) ?? 0) + 1); }
      let best: string | undefined, bv = 0;
      for (const [r, v] of votes) if (v > bv) { bv = v; best = r; }
      if (best) w[side] = best;
      else if (cur !== undefined && !part.rooms.some((r) => r.id === cur)) delete w[side];
    }
  }
  const wall = (id: string) => part.walls.find((x) => x.id === id);
  for (const d of part.doors) {
    if (!d.rooms.some((r) => r && ids.has(r)) && !(d.swingInto && ids.has(d.swingInto))) continue;
    const w = wall(d.wallId);
    if (!w) continue;
    const [l, r] = sides(w, d.t, 0.1);
    const fresh = [l, r].filter((x): x is string => !!x);
    const used = new Set<string>();
    d.rooms = d.rooms.map((x) => {
      if (!x || !ids.has(x)) { if (x) used.add(x); return x; }
      const pick = fresh.find((y) => !used.has(y) && (y === x || ids.has(y))) ?? null;
      if (pick) used.add(pick);
      return pick;
    }) as [string | null, string | null];
    if (d.swingInto && ids.has(d.swingInto) && !d.rooms.includes(d.swingInto)) d.swingInto = d.rooms.find((x) => x && ids.has(x)) ?? d.rooms[0] ?? null;
  }
  for (const o of part.openings ?? []) {
    if (!o.rooms.some((r) => r && ids.has(r))) continue;
    const w = wall(o.wallId);
    if (!w) continue;
    const [l, r] = sides(w, o.t, 0.1);
    const fresh = [l, r].filter((x): x is string => !!x);
    const used = new Set<string>();
    o.rooms = o.rooms.map((x) => {
      if (!x || !ids.has(x)) { if (x) used.add(x); return x; }
      const pick = fresh.find((y) => !used.has(y) && (y === x || ids.has(y))) ?? null;
      if (pick) used.add(pick);
      return pick;
    }) as [string | null, string | null];
  }
  for (const f of part.windows) {
    if (!f.roomId || !ids.has(f.roomId)) continue;
    const w = wall(f.wallId);
    if (!w) continue;
    const [l, r] = sides(w, f.t, 0.05);
    f.roomId = l ?? r ?? f.roomId;
  }
  for (const f of part.furniture) {
    if (!ids.has(f.roomId)) continue;
    const w = f.refWallId ? wall(f.refWallId) : undefined;
    if (!w) continue;
    const back = wallPt(w, f.t, f.offset);
    const rad = (f.rotation * Math.PI) / 180;
    const r = roomAt([back[0] - Math.sin(rad) * (f.d / 2), back[1] + Math.cos(rad) * (f.d / 2)]);
    if (r) f.roomId = r;
  }
  for (const b of part.balconies) {
    if (!b.roomId || !ids.has(b.roomId)) continue;
    const w = b.facadeWallId ? wall(b.facadeWallId) : undefined;
    if (!w) continue;
    const [l, r] = sides(w, b.t, 0.05);
    b.roomId = l ?? r ?? b.roomId;
  }
  for (const l of part.linings ?? []) {
    if (!l.roomId || !ids.has(l.roomId)) continue;
    const c: Pt = [l.poly.reduce((s, p) => s + p[0], 0) / l.poly.length, l.poly.reduce((s, p) => s + p[1], 0) / l.poly.length];
    l.roomId = roomAt(c) ?? l.roomId;
  }
}

