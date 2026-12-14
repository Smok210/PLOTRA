// Grundriss-Editor E2 (Dok. 57 §2): die Wand-Operationen des Editors auf dem Wandgraphen (lib/planGraph). Die Räume werden aus den
// Wänden abgeleitet statt je Operation per Polygonverknüpfung gepflegt.
//
//   wall.move   Kette parallel verschieben (Grenzen wie bisher: planWall.ts wallChain/wallMoveRange)
//   wall.remove Innenwand löschen (Räume verschmelzen)
//   wall.add    Raum mit einer Wand durch Punkt und Winkel teilen (Sehne der lichten Fläche, Enden T-Stoß)
//   wall.draw   freie Wand von a nach b, beliebiger Winkel, T-Anschluss oder freies Ende (E3-Werkzeuge setzen darauf auf)
//   wall.split  Wand teilen (w12 → w12.1, w12.2)
//   node.move   Knoten verschieben (Wände drehen bzw. strecken sich)
//
// Teilen/Verbinden von Räumen ergibt sich aus dem Flächenvergleich (planGraph/sync.ts), der Wohnungstyp wird nachgezählt.

import type { FpModel, FpModelDoor, FpModelPt, FpModelWall, FpUnit, PtM } from './floorPlanDto.js';
import type { PlanOpBody } from './planEditTypes.js';
import { followOutline } from './planGraph/outline.js';
import { addNode, wallAxis, wallEnds, wallsAt, hostOf, type WallGraph } from './planGraph/graph.js';
import { faceAt, graphAndFaces, keyholeRing } from './planGraph/faces.js';
import { addWall as gAddWall, moveChain, opFailure, moveNodes, slideOnHost, removeWall as gRemoveWall, splitWall, translateNodes, trimRange, trimWall, type TrimRange } from './planGraph/ops.js';
import { applyGraphEdit, dtoRoomIndex, type GraphEditResult } from './planGraph/sync.js';
import { dist, onSeg, pointInRing as pointInRingG, ringDist as ringDistG, segDist, sub, unit, type Pt } from './planGraph/geom.js';
import { faceMoves, moveWall as legacyMoveWall, shiftFace, wallChain, wallCollapses, wallMoveRange } from './planWall.js';
import { addWall as legacyAddWall, removeWall as legacyRemoveWall } from './planRoomEdit.js';
import { clearGraphFailure, lastGraphFailure, setGraphFailure } from './planGraph/sync.js';
import { matchRoom } from './planGraph/match.js';
import { WINDOW_WIDTHS } from './planOpening.js';
import { doorMinWidth } from './planAdjust.js';

/** Stärke einer eingefügten Innenwand (wie die Ausbauwände des Generators) */
export const NEW_WALL_M = 0.1;
/** Tür in einer eingefügten Wand: Rohbaumaß und lichte Maße nach DIN 18100 (wie die Innentüren des Generators) */
export const NEW_DOOR = { width: 0.885, height: 2.135, clearWidth: 0.81, clearHeight: 2.06 } as const;
const PIER_M = 0.115;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

type Origin = { origin?: 'generator' | 'nutzer'; parent?: string };
const isUserWall = (w: FpModelWall): boolean => (w as FpModelWall & Origin).origin === 'nutzer';

export type { TrimRange, TrimStop } from './planGraph/ops.js';

export interface GraphOpOut { units: FpUnit[]; touched: string[]; res: GraphEditResult }

/**
 * Rechnet das Teilstück über den Wandgraphen? Ja, wenn jeder Wohnraum allein in einer Fläche liegt. Ob die Fläche zum Raum passt
 * (lichte Fläche ohne Vorsatzschalen ≤ 1 dm² neben Modellfläche, Polygon der Variante oder Fläche zwischen den Wandkörpern,
 * planGraph/match.ts), prüft jede Operation für die Räume, die sie ändert. Altpläne (DTO 29), deren Teilungsfläche von den eigenen
 * Wänden abweicht, rechnen ebenfalls über den Graphen, solange die Wände die Ableitung bestätigen (Basisabweichung, höchstens
 * 60 dm² bzw. 20 %); weicht ein Raum weiter ab, rechnen die bisherigen Wand-Operationen dort mit Polygonen
 * (planWall.ts/planRoomEdit.ts), die neuen lehnen ab. Unveränderte Räume behalten ohnehin Polygon und Fläche des Generators.
 */
export function graphCapable(part: FpModel, units: readonly FpUnit[]): boolean {
  return !graphMismatches(part, units).some((m) => m.why !== 'area');
}

/** Räume, die der Graph nicht wiedergibt (leer = Graph fähig), mit Grund – für Tests und Diagnose */
export function graphMismatches(part: FpModel, units: readonly FpUnit[]): { roomId: string; why: 'noface' | 'shared' | 'area'; area?: number; ref?: number }[] {
  return roomChecks(part, units).filter((c): c is ReturnType<typeof graphMismatches>[number] => c.why !== 'base');
}

/**
 * Räume eines Altplans, deren Fläche des Generators nicht zu den eigenen Wänden passt, die der Graph aber trotzdem wiedergibt
 * (Basisabweichung, planGraph/match.ts): abgeleitete Fläche, Bezug (Polygon der Variante bzw. Modellfläche) und Differenz
 */
export function graphBaseDeviations(part: FpModel, units: readonly FpUnit[]): { roomId: string; area: number; ref: number; base: number }[] {
  return roomChecks(part, units).flatMap((c) => (c.why === 'base' ? [{ roomId: c.roomId, area: c.area!, ref: c.ref!, base: c.base! }] : []));
}

function roomChecks(part: FpModel, units: readonly FpUnit[]): { roomId: string; why: 'noface' | 'shared' | 'area' | 'base'; area?: number; ref?: number; base?: number }[] {
  const { faces } = graphAndFaces(part.walls as never);
  const seen = new Set<unknown>();
  const out: ReturnType<typeof roomChecks> = [];
  for (const r of part.rooms) {
    if (!r.unitId) continue;
    const f = faceAt(faces, r.at as Pt);
    if (!f) { out.push({ roomId: r.id, why: 'noface' }); continue; }
    if (seen.has(f)) { out.push({ roomId: r.id, why: 'shared' }); continue; }
    seen.add(f);
    const h = units.length ? dtoRoomIndex(units, part.frame, r.at as Pt) : null;
    const m = matchRoom(part, r, f, h ? units[h.ui]!.rooms[h.ri]!.polygon : null, 0.01);
    if (!m.ok) out.push({ roomId: r.id, why: 'area', area: m.area, ref: m.model });
    else if (m.by === 'base') out.push({ roomId: r.id, why: 'base', area: m.area, ref: m.dto ?? m.model, base: m.base! });
  }
  return out;
}

/** Wand verschieben (Kette bzw. mit `line` ganze Wandlinie, Versatz längs der linken Normalen der Wand) */
export function graphMoveWall(part: FpModel, units: FpUnit[], wallId: string, delta: number, line = false, collapse?: 'rotate' | 'remove'): GraphOpOut | null {
  const chain = wallChain(part, wallId, { line });
  if (!Number.isFinite(delta)) return setGraphFailure('invalid');
  if (!chain) return setGraphFailure(fixedReason(part, wallId));
  const [lo, hi] = wallMoveRange(part, chain);
  // über den Spielraum hinaus: nur auf eine Lage, an der eine angeschlossene Wand ganz entfällt (`collapse`: ihre Türen gedreht in die
  // Kette bzw. entfernt; Nutzer 9.12.2026)
  const gone = delta < lo - 1e-3 || delta > hi + 1e-3 ? (collapse ? wallCollapses(part, chain).find((c) => Math.abs(c.delta - delta) <= 2e-3) : undefined) : undefined;
  if (gone) delta = gone.delta;
  else if (delta < lo - 1e-3 || delta > hi + 1e-3) return setGraphFailure('range');
  const goneDoors = gone ? part.doors.filter((d) => gone.doors.includes(d.id)).map((d) => ({ ...d })) : [];
  if (Math.abs(delta) < 1e-6) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] } };
  // Wohnungsumrisse liegen auf der Achse von Trenn- und Kernwänden: sie folgen
  const trenn = chain.ax.w.kind === 'trenn' || chain.ax.w.kind === 'kern';
  const attempt = (dd: number) => {
    const outline = trenn ? (u: FpUnit) => (u.polygon.length >= 3 && faceMoves(u.polygon, part.frame, chain, 0) ? shiftFace(u.polygon, part.frame, chain, 0, dd) : u.polygon) : undefined;
    return applyGraphEdit(part, units, (g) => moveChain(g, chain.ids, chain.n, dd), { newRoomId: `${wallId}~r`, keepRooms: true, ...(outline ? { outline } : {}) });
  };
  const res = attempt(delta);
  // Verschieben teilt und verbindet keine Räume
  if (!res) return null;
  if (res.merged.length || res.split.length) return setGraphFailure('topology');
  if (gone && part.walls.some((w) => w.id === gone.wallId)) return setGraphFailure('range');
  if (gone && collapse === 'rotate') for (const d of goneDoors) rotateDoorInto(part, chain.ids, d);
  return { units: res.units, touched: res.touched, res };
}

/**
 * Tür einer entfallenen Wand um 90° gedreht in die Kette setzen (Nutzer 9.12.2026): auf das Kettenstück, das am Ort der entfallenen
 * Wand endet, mit Pfeiler neben der Ecke; dieselben Räume wie vorher, sonst die beiden Räume an der Kette. Ohne Platz entfällt sie.
 */
function rotateDoorInto(part: FpModel, chainIds: readonly string[], d: FpModelDoor): void {
  const pieces = part.walls.filter((w) => chainIds.includes(w.id));
  const old = d.rooms.filter((r): r is string => !!r);
  // Kettenstück, das beide Räume der Tür trennt (bzw. das längste mit einem davon)
  const score = (w: FpModelWall) => [w.roomLeft, w.roomRight].filter((r) => r && old.includes(r)).length * 100 + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  const host = [...pieces].sort((a, b) => score(b) - score(a))[0];
  if (!host) return;
  const len = Math.hypot(host.b[0] - host.a[0], host.b[1] - host.a[1]);
  const need = d.width + 2 * PIER_M + NEW_WALL_M;
  if (len < need) return;
  // Ende an der entfallenen Wand: das, an dem eine Querwand weiterläuft (Ecke), sonst das Ende näher der alten Tür
  const occupied = part.doors.filter((x) => x.wallId === host.id);
  const cands = [d.width / 2 + PIER_M + NEW_WALL_M / 2, len - d.width / 2 - PIER_M - NEW_WALL_M / 2, len / 2];
  const t = cands.find((c) => occupied.every((o) => Math.abs(o.t - c) >= (o.width + d.width) / 2 + PIER_M));
  if (t === undefined) return;
  const rooms: [string | null, string | null] = [host.roomLeft ?? null, host.roomRight ?? null];
  const swingInto = d.swingInto && rooms.includes(d.swingInto) ? d.swingInto : (rooms.find((r) => r && old.includes(r)) ?? rooms[0]);
  part.doors.push({ ...d, wallId: host.id, t: r4(t), rooms, swingInto: swingInto ?? null });
}

/** Grund, warum eine Wand fest ist (für Hinweise) */
function fixedReason(part: FpModel, wallId: string): string {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return 'invalid';
  if (w.kind === 'schacht') return 'fixed-core';
  if (w.kind === 'aussen' && isFirewall(part, w)) return 'fixed-firewall';
  if (w.kind === 'aussen' || w.kind === 'bruestung') return 'fixed-exterior';
  return 'range';
}

/**
 * löschbare Wand: Innenwand zwischen zwei Räumen derselben Wohnung, ein Wandrest mit demselben Raum auf beiden Seiten (frei stehend
 * bzw. einseitig angeschlossen, nachdem Nachbarwände gelöscht wurden – Löschen verschmilzt dann nichts) bzw. eine vom Nutzer
 * gezeichnete Innenwand
 */
export function isRemovableWall(part: FpModel, wallId: string): boolean {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || (w.kind !== 'innen' && w.kind !== 'trenn') || !(w.thickness > 0)) return false;
  if (w.kind === 'innen' && isUserWall(w)) return true;
  if (!w.roomLeft || !w.roomRight) return false;
  const rl = part.rooms.find((r) => r.id === w.roomLeft), rr = part.rooms.find((r) => r.id === w.roomRight);
  if (w.kind === 'innen') return !!rl && !!rr && !!rl.unitId && rl.unitId === rr.unitId;
  // UG (Nutzer 11.12.2026: „Wände im UG lassen sich nicht löschen“): Wand zwischen Nebenraum und Tiefgarage bzw. zwei Nebenräumen
  // verschiedener Gruppen – der Raum geht in der Garage bzw. im Nachbarn auf. Treppenraum und Schleuse behalten ihre Wände (Brandschutz).
  return w.kind === 'trenn' && !!rl && !!rr && UG_FREE.has(rl.type) && UG_FREE.has(rr.type) && (rl.type !== 'GARAGE' || rr.type !== 'GARAGE');
}
const UG_FREE = new Set(['GARAGE', 'NEBENRAUM', 'KELLERABTEIL', 'KELLER', 'FLUR', 'HAUSANSCHLUSS', 'TECHNIK', 'HEIZUNG', 'SONSTIGES', 'FAHRRAD', 'MUELL']);

/**
 * Nutzer 29.11.2026 (Kochnische offen zum Wohnen, beim Löschen wuchs das Bad): offene Grenze zweier Räume einer Wohnung (virtuelle Wand,
 * Wohnen | Kochnische, Wohnen | Essen). Beim Raum löschen bzw. Zusammenlegen fällt sie weg – die Räume werden ein Raum. Keine Wand im
 * Sinn von isRemovableWall (nicht anwählbar, nicht verschiebbar).
 */
export function isOpenBoundary(part: FpModel, wallId: string): boolean {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || w.kind !== 'virtuell' || !w.roomLeft || !w.roomRight || w.roomLeft === w.roomRight) return false;
  const rl = part.rooms.find((r) => r.id === w.roomLeft), rr = part.rooms.find((r) => r.id === w.roomRight);
  return !!rl && !!rr && !!rl.unitId && rl.unitId === rr.unitId;
}

/** Wandrest: Innenwand mit demselben Raum (einer Wohnung) auf beiden Seiten */
export function isWallRest(part: FpModel, wallId: string): boolean {
  const w = part.walls.find((x) => x.id === wallId);
  return !!w && w.kind === 'innen' && w.thickness > 0 && !!w.roomLeft && w.roomLeft === w.roomRight && !!part.rooms.find((r) => r.id === w.roomLeft)?.unitId;
}

/**
 * Wandreste nach dem Löschen (Vergleich mit dem Stand `prior` davor): Innenwände, die vorher verschiedene Räume trennten und jetzt
 * beidseitig an denselben Raum grenzen – die kollineare Fortsetzung bzw. die angestoßene Wand der gelöschten Wand. Nur solche, die
 * nichts tragen (keine Tür, kein Fenster, keine Öffnung); mit Tür bleiben sie stehen (löschbar über isRemovableWall).
 */
export function wallRests(part: FpModel, prior: FpModel): string[] {
  const carries = new Set([...part.doors, ...part.windows, ...(part.openings ?? [])].map((o) => o.wallId));
  return part.walls.filter((w) => {
    if (carries.has(w.id) || !isWallRest(part, w.id)) return false;
    const p = prior.walls.find((x) => x.id === w.id);
    return !!p && p.roomLeft !== p.roomRight;
  }).map((w) => w.id);
}

/** ein Weg, einen Raum zu löschen: Nachbar, der ihn aufnimmt, ganze Wände und Operationen (Gruppe „Raum löschen“) */
export interface RoomRemovalOption {
  into: string;
  /** ganz zu löschende Wände (wall.remove) */
  walls: string[];
  /** Operationen der Gruppe in Folge: Wandstücke kürzen bzw. teilen (wall.trim, wall.split), dann ganze Wände löschen (clean) */
  ops: PlanOpBody[];
  /** längste gemeinsame löschbare Grenze (m) */
  len: number;
  /** Nassraum als Ziel (nur, wenn kein anderer in Frage kommt) */
  avoided: boolean;
}

/**
 * Raum löschen (mit einem Nachbarraum derselben Wohnung verschmelzen): Nachbar, mit dem er die längste löschbare Wand teilt (bei
 * Gleichstand die größere gemeinsame Länge); alle löschbaren Wände zwischen beiden, die längste zuerst. Der größere Raum bleibt
 * (graphRemoveWall), mit ihm seine Art. Ohne solchen Nachbarn ein Grund (Kennung für reasons.ts). `avoid`: Raumarten, die nur zum Zug
 * kommen, wenn kein anderer Nachbar in Frage kommt (Raum versetzen: die Fläche eines Abstellraums soll nicht ans Bad gehen).
 *
 * `partial` (Raumleiste, Nutzerbefund Cotta 20.11.): auch Nachbarn, mit denen der Raum nur ein Stück einer Wand teilt (die Wand läuft
 * an einem Anschluss – Raute – an einem anderen Raum weiter). Das gemeinsame Stück entfällt über „Wand kürzen“ (wall.trim) bzw. in der
 * Mitte der Wand über Teilen und Kürzen; gewählt wird wie oben nach der längsten gemeinsamen Grenze. Dann kommen zusätzlich `ops`
 * (Operationen der Gruppe) und `options` (alle Nachbarn, der gewählte zuerst) zurück; ohne `partial` alles wie bisher.
 */
export function roomRemoval(part: FpModel, roomId: string, opts: { avoid?: ReadonlySet<string>; partial?: boolean } = {}): { into: string; walls: string[]; ops?: PlanOpBody[]; options?: RoomRemovalOption[] } | { reason: 'nounit' | 'noneighbor' } {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r?.unitId) return { reason: 'nounit' };
  const by = new Map<string, { id: string; len: number }[]>();
  // Räume beiderseits einer Wand nach den Flächen des Graphen (roomLeft/roomRight nennen je Seite nur einen: eine Wand, an die auf einer
  // Seite eine andere stößt, grenzt dort an zwei Räume – ihr Löschen verbände alle drei; Nutzerstand Cotta 19.11., Abstellraum versetzen)
  const { g, faces } = graphAndFaces(part.walls as never);
  const roomOfFace = new Map(part.rooms.map((x) => [faceAt(faces, x.at as Pt), x.id] as const));
  const roomAtPt = (p: Pt): string | null => { const f = faceAt(faces, p); return f ? roomOfFace.get(f) ?? null : null; };
  const sides = (w: FpModelWall): Set<string | null> => {
    const out = new Set<string | null>();
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 0)) return out;
    const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    for (let k = 1; k < 8; k++) for (const sg of [1, -1]) {
      const t = (len * k) / 8, o = sg * (w.thickness / 2 + 0.03);
      out.add(roomAtPt([w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o]));
    }
    return out;
  };
  const whole = new Set<string>();
  for (const w of part.walls) {
    const other = w.roomLeft === roomId ? w.roomRight : w.roomRight === roomId ? w.roomLeft : null;
    if (!other || other === roomId || !(isRemovableWall(part, w.id) || isOpenBoundary(part, w.id))) continue;
    if (part.rooms.find((x) => x.id === other)?.unitId !== r.unitId) continue;
    if ([...sides(w)].some((x) => x !== roomId && x !== other)) continue;
    by.set(other, [...(by.get(other) ?? []), { id: w.id, len: Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) }]);
    whole.add(w.id);
  }
  // Stücke von Wänden (zwischen Anschlüssen), die der Raum mit einem Nachbarn teilt
  const pieces = new Map<string, { ops: PlanOpBody[]; len: number }[]>();
  if (opts.partial) {
    const ids = new Set(part.walls.map((w) => w.id));
    for (const w of part.walls) {
      if (whole.has(w.id) || w.kind !== 'innen' || !(w.thickness > 0)) continue;
      const gw = g.walls.get(w.id);
      const tr = gw ? trimRange(g, w.id, 'b') : null;
      if (!gw || !tr) continue;
      const A = tr.keep, u = tr.dir, L = tr.len;
      const cuts = [0, ...tr.stops.filter((x) => x.kind === 'joint').map((x) => x.len), L];
      const segs: { s0: number; s1: number; other: string }[] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const s0 = cuts[i]!, s1 = cuts[i + 1]!;
        if (s1 - s0 < 0.05) continue;
        const m = (s0 + s1) / 2, o = w.thickness / 2 + 0.03;
        const at = (sg: number): Pt => [A[0] + u[0] * m - u[1] * o * sg, A[1] + u[1] * m + u[0] * o * sg];
        const l = roomAtPt(at(1)), rr = roomAtPt(at(-1));
        const other = l === roomId ? rr : rr === roomId ? l : null;
        if (!other || other === roomId) { segs.push({ s0, s1, other: '' }); continue; }
        segs.push({ s0, s1, other });
      }
      // zusammenhängende Stücke mit demselben Nachbarn
      const runs: { s0: number; s1: number; other: string }[] = [];
      for (const sg of segs) {
        const last = runs[runs.length - 1];
        if (last && last.other === sg.other && Math.abs(last.s1 - sg.s0) < 1e-6) last.s1 = sg.s1;
        else runs.push({ ...sg });
      }
      const best = new Map<string, { s0: number; s1: number }>();
      for (const x of runs) {
        if (!x.other || part.rooms.find((y) => y.id === x.other)?.unitId !== r.unitId) continue;
        if (x.s0 < 1e-6 && x.s1 > L - 1e-6) continue; // ganze Wand: oben (bzw. nicht löschbar)
        const b = best.get(x.other);
        if (!b || x.s1 - x.s0 > b.s1 - b.s0) best.set(x.other, x);
      }
      const r4l = (n: number) => Math.round(n * 10000) / 10000;
      for (const [other, x] of best) {
        let ops: PlanOpBody[];
        if (x.s0 < 1e-6) ops = [{ op: 'wall.trim', id: w.id, end: 'a', len: r4l(L - x.s1) }];
        else if (x.s1 > L - 1e-6) ops = [{ op: 'wall.trim', id: w.id, end: 'b', len: r4l(x.s0) }];
        else {
          // Mitte: an der hinteren Raute teilen, das vordere Teil bis zur vorderen kürzen (Lage t ab Modellpunkt a)
          if (ids.has(`${w.id}.1`) || ids.has(`${w.id}.2`)) continue;
          ops = [{ op: 'wall.split', id: w.id, t: r4l(x.s1 - gw.trimA) }, { op: 'wall.trim', id: `${w.id}.1`, end: 'b', len: r4l(x.s0) }];
        }
        pieces.set(other, [...(pieces.get(other) ?? []), { ops, len: x.s1 - x.s0 }]);
      }
    }
  }
  const options: RoomRemovalOption[] = [];
  for (const into of new Set([...by.keys(), ...pieces.keys()])) {
    const ws = by.get(into) ?? [], ps = pieces.get(into) ?? [];
    const lens = [...ws.map((x) => x.len), ...ps.map((x) => x.len)];
    const walls = [...ws].sort((a, b) => b.len - a.len || (a.id < b.id ? -1 : 1)).map((x) => x.id);
    const avoided = !!opts.avoid?.has(part.rooms.find((x) => x.id === into)?.type ?? '');
    // je Wand höchstens ein Stück (ein zweites Kürzen derselben Wand rechnete mit der alten Länge)
    const seen = new Set<string>();
    const trims = [...ps].sort((a, b) => b.len - a.len).filter((p) => { const id = (p.ops[0] as { id: string }).id; if (seen.has(id)) return false; seen.add(id); return true; });
    options.push({ into, walls, ops: [...trims.flatMap((p) => p.ops), ...walls.map((id): PlanOpBody => ({ op: 'wall.remove', id, clean: true }))], len: Math.max(...lens), avoided, sum: lens.reduce((s, x) => s + x, 0) } as RoomRemovalOption & { sum: number });
  }
  // Nutzer 29.11.2026: Kochnische bzw. Küche und Wohnen werden zusammen eine Wohnküche (der größere Raum behielte sonst „Wohnen“)
  const KITCHEN = new Set(['KOCHNISCHE', 'KUECHE']);
  const LIVING = new Set(['WOHNEN', 'ESSEN']);
  for (const o of options) {
    const t = part.rooms.find((x) => x.id === o.into)?.type ?? '';
    // beide vorher umbenennen: welcher Raum bleibt (der größere), ist dann gleich – und die Gruppe endet wie bisher mit dem Löschen
    if ((KITCHEN.has(r.type) && LIVING.has(t)) || (LIVING.has(r.type) && KITCHEN.has(t))) o.ops = [{ op: 'room.rename', id: roomId, type: 'WOHNKUECHE', label: 'Wohnküche' }, { op: 'room.rename', id: o.into, type: 'WOHNKUECHE', label: 'Wohnküche' }, ...o.ops];
  }
  const sumOf = (o: RoomRemovalOption) => (o as RoomRemovalOption & { sum: number }).sum;
  options.sort((a, b) => (a.avoided !== b.avoided ? (a.avoided ? 1 : -1) : Math.abs(a.len - b.len) > 1e-6 ? b.len - a.len : Math.abs(sumOf(a) - sumOf(b)) > 1e-6 ? sumOf(b) - sumOf(a) : 0));
  for (const o of options) delete (o as Partial<RoomRemovalOption & { sum: number }>).sum;
  const best = options[0];
  if (!best) return { reason: 'noneighbor' };
  if (!opts.partial) return { into: best.into, walls: best.walls };
  return { into: best.into, walls: best.walls, ops: best.ops, options };
}

/** Wand löschen: angrenzende Räume verschmelzen (der größere bleibt) */
export function graphRemoveWall(part: FpModel, units: FpUnit[], wallId: string): (GraphOpOut & { keptRoom: string | null; removedRoom: string | null }) | null {
  if (!isRemovableWall(part, wallId) && !isOpenBoundary(part, wallId)) return setGraphFailure('not-removable');
  const res = applyGraphEdit(part, units, (g) => gRemoveWall(g, wallId), { newRoomId: `${wallId}~r` });
  if (!res) return null;
  if (res.split.length) return setGraphFailure('topology');
  const m = res.merged[0];
  return { units: res.units, touched: res.touched, res, keptRoom: m?.keep ?? null, removedRoom: m?.drop ?? null };
}

/** Raum mit einer neuen Innenwand teilen (bisheriges „Wand einfügen“): Punkt und Richtung (Grad, Modellrahmen) */
export interface WallAddSpec { id: string; roomId: string; p: FpModelPt; angle: number; type?: string; label?: string; door?: boolean }

/** Sehne eines Rings auf der Geraden p + s·u, die p enthält: [s0, s1] */
function chordAt(L: readonly Pt[], p: Pt, u: Pt): [number, number] | null {
  const n: Pt = [-u[1], u[0]];
  const ss: number[] = [];
  for (let i = 0; i < L.length; i++) {
    const a = L[i]!, b = L[(i + 1) % L.length]!;
    const oa = (a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1], ob = (b[0] - p[0]) * n[0] + (b[1] - p[1]) * n[1];
    if (oa > 0 === ob > 0) continue;
    const k = oa / (oa - ob);
    const q: Pt = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    ss.push((q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1]);
  }
  ss.sort((x, y) => x - y);
  for (let i = 0; i + 1 < ss.length; i += 2) if (ss[i]! <= 1e-9 && ss[i + 1]! >= -1e-9) return [ss[i]!, ss[i + 1]!];
  return null;
}

/** Endpunkte der Teilungswand: Sehne der lichten Fläche des Raums durch p in Richtung angle */
export function wallAddLine(part: FpModel, spec: Pick<WallAddSpec, 'roomId' | 'p' | 'angle'>): { a: Pt; b: Pt } | null {
  const mr = part.rooms.find((r) => r.id === spec.roomId);
  if (!mr || !mr.unitId || !Number.isFinite(spec.angle) || !spec.p.every(Number.isFinite)) return null;
  const f = faceAt(graphAndFaces(part.walls as never).faces, mr.at as Pt);
  if (!f || !f.clear.length || !faceAt([f], spec.p as Pt)) return null;
  const rad = (spec.angle * Math.PI) / 180;
  const u: Pt = [Math.cos(rad), Math.sin(rad)];
  const ch = chordAt(keyholeRing(f), spec.p as Pt, u);
  if (!ch || ch[1] - ch[0] < 0.3) return null;
  const P = (s: number): Pt => [spec.p[0] + u[0] * s, spec.p[1] + u[1] * s];
  return { a: P(ch[0]), b: P(ch[1]) };
}

/** Raum mit einer Wand teilen; null, wenn die Wand den Raum nicht teilt */
export function graphAddWall(part: FpModel, units: FpUnit[], spec: WallAddSpec): (GraphOpOut & { newRoom: string }) | null {
  if (part.walls.some((w) => w.id === spec.id) || part.rooms.some((r) => r.id === `${spec.id}.r`) || part.doors.some((d) => d.id === `${spec.id}.d`)) return setGraphFailure('invalid');
  const line = wallAddLine(part, spec);
  if (!line) return setGraphFailure('nosplit');
  const mr = part.rooms.find((r) => r.id === spec.roomId)!;
  const out = graphDrawWall(part, units, { id: spec.id, a: line.a, b: line.b, door: spec.door, type: spec.type, label: spec.label, unitId: mr.unitId ?? undefined, strict: true });
  if (!out) return null;
  if (out.res.split.length !== 1 || out.res.split[0]!.from !== spec.roomId) return setGraphFailure('nosplit');
  return { ...out, newRoom: out.res.split[0]!.to };
}

export interface WallDrawSpec { id: string; a: Pt; b: Pt; thickness?: number; door?: boolean; type?: string; label?: string; unitId?: string; /** streng ableiten (bisherige Operation mit Rückfall) */ strict?: boolean }

/** freie Wand zeichnen (Herkunft Nutzer); teilt sie Räume, entstehen neue (`<id>.r`, `<id>.r2` …) */
export function graphDrawWall(part: FpModel, units: FpUnit[], spec: WallDrawSpec): GraphOpOut | null {
  if (part.walls.some((w) => w.id === spec.id) || part.doors.some((d) => d.id === `${spec.id}.d`)) return setGraphFailure('invalid');
  const th = spec.thickness ?? NEW_WALL_M;
  if (!(th > 0 && th <= 0.5) || ![...spec.a, ...spec.b].every(Number.isFinite)) return setGraphFailure('invalid');
  // nur im Baukörper (Enden in einem Raum bzw. auf einer Wand)
  if (!insideBuilding(part, spec.a) || !insideBuilding(part, spec.b)) return setGraphFailure('outside');
  // Wohnung: Raum an der Mitte
  const mid: Pt = [(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2];
  let unitId = spec.unitId;
  if (!unitId) {
    const f = faceAt(graphAndFaces(part.walls as never).faces, mid);
    unitId = (f ? part.rooms.find((r) => r.unitId && faceAt([f], r.at as Pt)) : undefined)?.unitId ?? undefined;
  }
  if (!unitId) return setGraphFailure('nounit');
  const res = applyGraphEdit(part, units, (g) => !!gAddWall(g, { id: spec.id, a: spec.a, b: spec.b, thickness: th, unitId }), { newRoomId: `${spec.id}.r`, newType: spec.type, newLabel: spec.label, tolerant: !spec.strict });
  if (!res) return null;
  if (spec.door) addDoorIn(part, spec.id, res.split[0]?.to ?? null);
  return { units: res.units, touched: res.touched, res };
}

/** Tür in eine neue Wand: nahe dem Ende weg von der Fassade, mit Pfeiler; bei kurzer Wand mittig (wie bisher) */
function addDoorIn(part: FpModel, wallId: string, swingInto: string | null): void {
  const wall = part.walls.find((w) => w.id === wallId);
  if (!wall) return;
  const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
  const hd = NEW_DOOR.width / 2;
  if (len < NEW_DOOR.width + 2 * PIER_M + 0.1) return;
  const facade = part.walls.filter((x) => x.kind === 'aussen' || x.kind === 'bruestung');
  const toFacade = (p: FpModelPt): number => facade.reduce((m, x) => Math.min(m, segDist(p as Pt, x.a as Pt, x.b as Pt)), Infinity);
  const nearStart = hd + Math.max(PIER_M + NEW_WALL_M, 0.3);
  const atB = toFacade(wall.b) > toFacade(wall.a) + 0.05;
  const t = len >= 2 ? r4(atB ? len - nearStart : nearStart) : r4(len / 2);
  const door: FpModelDoor = { id: `${wallId}.d`, wallId, t, ...NEW_DOOR, hinge: 'a', swing: 'in', swingInto: swingInto ?? wall.roomLeft ?? wall.roomRight ?? null, kind: 'innen', rooms: [wall.roomLeft ?? null, wall.roomRight ?? null] };
  part.doors.push(door);
}

/** Wand an Lage t (m ab a) teilen */
export function graphSplitWall(part: FpModel, units: FpUnit[], wallId: string, t: number): GraphOpOut | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !Number.isFinite(t)) return setGraphFailure('invalid');
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  if (t <= 0.05 || t >= len - 0.05) return setGraphFailure('split');
  // keine Öffnung zerschneiden
  const spans = [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((d) => d.wallId === wallId);
  if (spans.some((d) => Math.abs(d.t - t) < d.width / 2 + 0.01)) return setGraphFailure('opening');
  const P: Pt = [w.a[0] + ((w.b[0] - w.a[0]) * t) / len, w.a[1] + ((w.b[1] - w.a[1]) * t) / len];
  const res = applyGraphEdit(part, units, (g) => !!splitWall(g, wallId, P), { newRoomId: `${wallId}~r`, keepRooms: true, tolerant: true });
  if (!res) return null;
  if (res.merged.length || res.split.length) return setGraphFailure('topology');
  return { units: res.units, touched: res.touched, res };
}

/** Wandarten der Gebäudehülle (Außenwände samt Galeriewand, Brüstungen): ihre Knoten gleiten nur längs der Fassade (Ecken bleiben fest) */
const FACADE_KINDS: ReadonlySet<string> = new Set(['aussen', 'bruestung']);

/**
 * Brandwand bzw. Wand an der Gebäudefuge: Fassade ohne Fenster (`facade: 'nowindows'`, ab DTO 34: Giebel an einem Nachbarhaus,
 * Stoßspanne, halbierte Wand an der Fuge). Sie bleibt fest – ihr Knoten gleitet nicht. Die Wand zur Galerie ist nie eine. Rückfall
 * (Altpläne bzw. Wände ohne Angabe): Außenwand ohne Fenster, Tür und Freisitz.
 */
export function isFirewall(part: Pick<FpModel, 'windows' | 'doors' | 'balconies' | 'openings'>, w: Pick<FpModelWall, 'id' | 'kind' | 'facade'>): boolean {
  if (w.kind !== 'aussen') return false;
  if (w.facade === 'nowindows') return true;
  if (w.facade === 'galerie') return false;
  return ![...part.windows, ...part.doors, ...(part.openings ?? [])].some((o) => o.wallId === w.id) && !part.balconies.some((b) => b.facadeWallId === w.id);
}

/** Liegt p im Baukörper (in einer Fläche des Graphen oder im Körper einer Wand)? */
export function insideBuilding(part: FpModel, p: FpModelPt | Pt): boolean {
  const { faces } = graphAndFaces(part.walls as never);
  if (faceAt(faces, p as Pt)) return true;
  return part.walls.some((w) => w.thickness > 0 && segDist(p as Pt, w.a as Pt, w.b as Pt) <= w.thickness / 2 + 1e-3);
}

/**
 * Schneidet der Wandkörper a–b (halbe Stärke `half`) in eine Sperrfläche (Treppenlauf, Podest, Aufzug, Schacht)? Abgetastet längs der
 * Achse und der beiden Flächen (1 cm innen), mit 2 cm Spiel am Rand der Sperrfläche.
 */
export function keepOutHit(keepOut: readonly (readonly FpModelPt[])[] | undefined, a: Pt, b: Pt, half: number): boolean {
  if (!keepOut?.length) return false;
  const L = dist(a, b);
  if (!(L > 0)) return false;
  const u = unit(sub(b, a)), nrm: Pt = [-u[1], u[0]];
  const n = Math.max(2, Math.ceil(L / 0.05));
  const h = Math.max(0, half - 0.01);
  for (const poly of keepOut) {
    if (poly.length < 3) continue;
    const ring = poly as unknown as Pt[];
    for (let k = 0; k <= n; k++) {
      const t = (L * k) / n;
      for (const o of [0, h, -h]) {
        const q: Pt = [a[0] + u[0] * t + nrm[0] * o, a[1] + u[1] * t + nrm[1] * o];
        if (pointInRingG(q, ring) && ringDistG(q, ring) > 0.02) return true;
      }
    }
  }
  return false;
}

/** Ob und wie sich ein Knoten verschieben lässt: frei, längs der Fassade (`slide`: Punkt und Richtung) oder fest (Grund) */
export interface NodeLock { movable: boolean; reason?: 'fixed-core' | 'fixed-corner' | 'fixed-firewall'; slide?: { p: Pt; d: Pt } }
export function nodeLock(part: FpModel, g: WallGraph, nodeId: string): NodeLock {
  const ws = wallsAt(g, nodeId);
  // Kern- und Schachtknoten sind frei (Nutzer 28.11.2026: Treppenhauswand an einem Ende verzerren); Sperrflächen (Treppe, Aufzug)
  // prüft applyPlanOps (planEdit.ts), nicht die Knotensperre
  const fac = ws.filter((w) => FACADE_KINDS.has(w.kind));
  if (!fac.length) return { movable: true };
  const facadeOf = (id: string) => part.walls.find((x) => x.id === id)?.facade;
  if (fac.some((w) => isFirewall(part, { id: w.id, kind: w.kind, facade: facadeOf(w.id) }))) return { movable: false, reason: 'fixed-firewall' };
  // gerade durchlaufende Fassade (zwei Wände auf einer Geraden): der Knoten gleitet auf ihr; sonst Ecke des Baukörpers
  if (fac.length !== 2) return { movable: false, reason: 'fixed-corner' };
  const d0 = unit(sub(g.nodes.get(fac[0]!.a === nodeId ? fac[0]!.b : fac[0]!.a)!.p, g.nodes.get(nodeId)!.p));
  const d1 = unit(sub(g.nodes.get(fac[1]!.a === nodeId ? fac[1]!.b : fac[1]!.a)!.p, g.nodes.get(nodeId)!.p));
  if (Math.abs(d0[0] * d1[1] - d0[1] * d1[0]) > 1e-3 || d0[0] * d1[0] + d0[1] * d1[1] > 0) return { movable: false, reason: 'fixed-corner' };
  return { movable: true, slide: { p: g.nodes.get(nodeId)!.p, d: d0 } };
}

/**
 * Knoten am Ende der Wand `wallId` nahe p (Modellrahmen) nach `to` verschieben. Kern- und Schachtknoten, Ecken des Baukörpers und
 * Brandwände bleiben fest; ein Knoten an der Fassade gleitet längs der Fassade (`to` wird auf sie gelotet); kein Knoten verlässt den
 * Baukörper. Türen und Fenster, die über das neue Wandende ragen, führt applyPlanOps nach (planAdjust.ts) – abgelehnt wird nur, wenn
 * die Wand kürzer als die kleinste zulässige Breite einer ihrer Öffnungen würde.
 */
export function graphMoveNode(part: FpModel, units: FpUnit[], wallId: string, p: FpModelPt, to: FpModelPt): GraphOpOut | null {
  const { g: g0 } = graphAndFaces(part.walls as never);
  const gw = g0.walls.get(wallId);
  if (!gw || !to.every(Number.isFinite)) return setGraphFailure('invalid');
  const ends = [g0.nodes.get(gw.a)!, g0.nodes.get(gw.b)!];
  const n = ends.reduce((m, x) => (dist(x.p, p as Pt) < dist(m.p, p as Pt) ? x : m));
  if (dist(n.p, p as Pt) > 0.3) return setGraphFailure('invalid');
  return moveNodesCore(part, units, g0, [{ id: n.id, to: [to[0], to[1]] }]);
}

/**
 * Mehrere Knoten gemeinsam um `d` verschieben (`nodes.move`, Mehrfachauswahl von Wänden, Nutzer 28.11.2026): die Knoten nahe `pts`
 * (je ≤ 5 cm) wandern um denselben Versatz, die Wände dazwischen wandern mit, angeschlossene Wände drehen bzw. strecken sich – die
 * Verbindungen an den Knoten bleiben. Knoten an der Fassade gleiten nur längs der Fassade (Versatz auf sie gelotet); Ecken des
 * Baukörpers und Brandwände bleiben fest (dann abgelehnt). Prüfungen wie graphMoveNode.
 */
export function graphMoveNodes(part: FpModel, units: FpUnit[], pts: readonly FpModelPt[], d: FpModelPt): GraphOpOut | null {
  if (!pts.length || !d.every(Number.isFinite) || !pts.every((q) => q.every(Number.isFinite))) return setGraphFailure('invalid');
  const { g: g0 } = graphAndFaces(part.walls as never);
  const moves: { id: string; to: Pt }[] = [];
  for (const q of pts) {
    let best: string | null = null, bd = 0.05;
    for (const n of g0.nodes.values()) { const e = dist(n.p, q as Pt); if (e <= bd) { bd = e; best = n.id; } }
    if (!best) return setGraphFailure('invalid');
    if (moves.some((m) => m.id === best)) continue;
    const at = g0.nodes.get(best)!.p;
    moves.push({ id: best, to: [at[0] + d[0], at[1] + d[1]] });
  }
  return moveNodesCore(part, units, g0, moves);
}

/** Knoten verschieben (einer: node.move, mehrere: nodes.move) – gemeinsamer Kern mit allen Prüfungen */
function moveNodesCore(part: FpModel, units: FpUnit[], g0: WallGraph, moves0: readonly { id: string; to: Pt }[]): GraphOpOut | null {
  const moves: { id: string; to: Pt }[] = [];
  const asked = new Map(moves0.map((m) => [m.id, m.to] as const));
  for (const m of moves0) {
    const lock = nodeLock(part, g0, m.id);
    if (!lock.movable) return setGraphFailure(lock.reason!);
    // T-Knoten: zuerst auf die Trägerwand (sonst gälte das Ziel neben ihr als außerhalb)
    const onHost = slideOnHost(g0, m.id, m.to, asked);
    if (!onHost) return setGraphFailure('slide');
    let target: Pt = onHost;
    if (lock.slide) { const { p: q, d } = lock.slide; const s = (target[0] - q[0]) * d[0] + (target[1] - q[1]) * d[1]; target = [q[0] + d[0] * s, q[1] + d[1] * s]; }
    if (dist(g0.nodes.get(m.id)!.p, target) < 1e-6) continue;
    if (!insideBuilding(part, target)) return setGraphFailure('outside');
    moves.push({ id: m.id, to: target });
  }
  if (!moves.length) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] } };
  let blocked = false, keep = false;
  // Wohnungsumrisse folgen den Wänden (Trennwand-Knoten): Kanten behalten ihre Wandgerade, Ecken = Schnitte (planGraph/outline.ts)
  const before = part.walls.map((w) => ({ id: w.id, a: [w.a[0], w.a[1]] as FpModelPt, b: [w.b[0], w.b[1]] as FpModelPt, thickness: w.thickness }));
  const outline = (u: FpUnit): PtM[] => followOutline(u.polygon, part.frame, before, part.walls) as PtM[];
  const res = applyGraphEdit(part, units, (g) => {
    if (!moveNodes(g, new Map(moves.map((m) => [m.id, m.to])))) return false;
    const at = new Set<string>();
    for (const m of moves) if (g.nodes.has(m.id)) for (const w of wallsAt(g, m.id)) at.add(w.id);
    for (const id of at) {
      const w = g.walls.get(id)!;
      const e = wallEnds(g, w), w0 = part.walls.find((x) => x.id === w.id);
      // Treppenlauf, Podest, Aufzug und Schächte (Sperrflächen): keine Wand an einem Knoten schneidet neu hinein
      if (keepOutHit(part.keepOut, e.a, e.b, w.thickness / 2) && !(w0 && keepOutHit(part.keepOut, w0.a as Pt, w0.b as Pt, w0.thickness / 2))) { keep = true; return false; }
      if (!w0) continue;
      // Öffnungen in den Wänden am Knoten bleiben stehen (Lage t um die Verschiebung von a nachgeführt); ragen sie über das neue Ende,
      // führt applyPlanOps sie nach – die Wand muss nur noch die kleinste zulässige Breite fassen
      const len = dist(e.a, e.b);
      // kleinste Breite, auf die eine Öffnung beim Nachführen schrumpfen darf (Fenster: kleinste Okta-Breite; Türen: Katalog)
      for (const o of [...part.windows, ...part.doors]) {
        if (o.wallId !== w.id) continue;
        const min = 'kind' in o && o.kind !== 'freisitz' ? doorMinWidth(o) : Math.min(o.width, WINDOW_WIDTHS[0]);
        if (min > len) { blocked = true; return false; }
      }
      for (const o of part.openings ?? []) if (o.wallId === w.id && o.width > len) { blocked = true; return false; }
    }
    return true;
  }, { newRoomId: `n~r`, keepRooms: true, tolerant: true, outline });
  if (blocked) return setGraphFailure('opening');
  if (keep) return setGraphFailure('keepout');
  if (!res) return null;
  if (res.merged.length || res.split.length) return setGraphFailure('topology');
  // Wandöffnungen, die über das neue Wandende hinausstünden: in die Wand rücken (Türen und Fenster: applyPlanOps, planAdjust.ts)
  for (const o of part.openings ?? []) {
    const w = res.touched.includes(o.wallId) ? part.walls.find((x) => x.id === o.wallId) : undefined;
    if (!w) continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const lo = Math.min(o.width / 2 + PIER_M, len / 2), hi = Math.max(len - o.width / 2 - PIER_M, len / 2);
    if (o.t < lo || o.t > hi) o.t = r4(Math.max(lo, Math.min(hi, o.t)));
  }
  return { units: res.units, touched: res.touched, res };
}

/** Spielraum für „Wand kürzen“ an einem Ende (planGraph/ops.ts trimRange); null für Wände, die sich so nicht ändern lassen */
export function wallTrimRange(part: FpModel, wallId: string, end: 'a' | 'b'): TrimRange | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || w.kind !== 'innen' || !(w.thickness > 0)) return null;
  return trimRange(graphAndFaces(part.walls as never).g, wallId, end);
}

/**
 * Wand kürzen bzw. verlängern (`wall.trim`): Ende `end` längs der Achse, bis die Wand `len` lang ist (Knoten zu Knoten). Nur
 * Innenwände. Hebt das Kürzen die Grenze zweier Räume auf, verschmelzen sie (der größere bleibt, wie wall.remove); schließt das
 * Verlängern einen Raum ab, entsteht ein neuer. Türen und Wandöffnungen, deren Mitte auf dem entfallenden Stück liegt, entfallen
 * (`dropped`, für die Statuszeile); die übrigen führt applyPlanOps nach (planAdjust.ts) – abgelehnt wird, wenn die Wand kürzer
 * als die kleinste zulässige Breite einer verbleibenden Öffnung würde.
 */
export function graphTrimWall(part: FpModel, units: FpUnit[], wallId: string, end: 'a' | 'b', len: number): (GraphOpOut & { dropped: string[] }) | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !Number.isFinite(len) || (end !== 'a' && end !== 'b')) return setGraphFailure('invalid');
  if (w.kind !== 'innen' || !(w.thickness > 0)) return setGraphFailure(fixedReason(part, wallId));
  const { g: g0 } = graphAndFaces(part.walls as never);
  const gw = g0.walls.get(wallId);
  if (!gw) return setGraphFailure('invalid');
  const range = trimRange(g0, wallId, end)!;
  if (Math.abs(len - range.len) < 1e-4) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] }, dropped: [] };
  if (len < range.min - 1e-3 || len > range.max + 1e-3) return setGraphFailure('range');
  // Lage der Öffnungen im Graphen: Abstand vom stehen bleibenden Ende (Modellpunkt a liegt um trimA neben dem Knoten)
  const ax = { A: g0.nodes.get(gw.a)!.p, B: g0.nodes.get(gw.b)!.p };
  const fromKeep = (t: number): number => { const s = gw.trimA + t; return end === 'b' ? s : dist(ax.A, ax.B) - s; };
  const spans = [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((o) => o.wallId === wallId);
  const gone = new Set(spans.filter((o) => fromKeep(o.t) > len).map((o) => o.id));
  // verbleibende Öffnungen müssen in der kürzeren Wand wenigstens schmal Platz haben
  for (const o of spans) {
    if (gone.has(o.id)) continue;
    const min = 'kind' in o && (o as FpModelDoor).kind !== 'freisitz' && 'swing' in o ? doorMinWidth(o as FpModelDoor) : o.width;
    if (min > len) return setGraphFailure('opening');
  }
  let room = `${wallId}~t`;
  for (let k = 2; part.rooms.some((r) => r.id === room || r.id.startsWith(`${room}`)); k++) room = `${wallId}~t.${k}`;
  const res = applyGraphEdit(part, units, (g) => trimWall(g, wallId, end, len), { newRoomId: room, tolerant: true });
  if (!res) return null;
  // Öffnungen auf dem entfallenden Stück: entfallen (writeWalls hat t mit dem Ende a nachgeführt – sie liegen außerhalb der Wand)
  const dropped: string[] = [];
  if (gone.size) {
    part.doors = part.doors.filter((d) => !gone.has(d.id) || (dropped.push(d.id), false));
    part.windows = part.windows.filter((f) => !gone.has(f.id) || (dropped.push(f.id), false));
    if (part.openings) part.openings = part.openings.filter((o) => !gone.has(o.id) || (dropped.push(o.id), false));
  }
  return { units: res.units, touched: res.touched, res, dropped };
}

/**
 * Knoten eines Teilstücks (für die Oberfläche: Griffe an Wandenden) – mit Angabe, ob er sich verschieben lässt; `slide`: nur längs
 * dieser Richtung (Fassade), `lock`: Grund, warum er fest ist (Schlüssel für reasons.ts)
 */
export function graphNodes(part: FpModel): { p: Pt; walls: string[]; movable: boolean; tJoint: boolean; slide?: Pt; lock?: string }[] {
  const { g } = graphAndFaces(part.walls as never);
  return [...g.nodes.values()].map((n) => {
    const ws = wallsAt(g, n.id);
    const lk = nodeLock(part, g, n.id);
    return { p: n.p, walls: ws.map((w) => w.id), movable: lk.movable, tJoint: !!hostOf(g, n.id), ...(lk.slide ? { slide: lk.slide.d } : {}), ...(lk.reason ? { lock: lk.reason } : {}) };
  });
}

/** Lage eines Punktes auf einer Modellwand (für Tests und Oberfläche) */
export function tOnWall(w: Pick<FpModelWall, 'a' | 'b'>, p: Pt): number {
  return onSeg(w.a as Pt, w.b as Pt, p).t;
}

// ---- Weiche: Wandgraph oder bisherige Polygonrechnung (für applyPlanOps und die Vorschau der Oberfläche) ----

/**
 * Rückfall auf die bisherige Polygonrechnung, wenn der Graph die betroffenen Räume nicht ableiten kann (Lücken im Modell, Raum der
 * Variante anders geschnitten als die Fläche). Lehnt der Graph aus anderen Gründen ab (Raum verschwindet, Räume verschiedener
 * Wohnungen), gilt das.
 */
function fallback(move = false): boolean {
  const why = lastGraphFailure ?? '';
  // Polygon der Variante, das zwei Modellräume teilen (Gebäudefuge): Verschieben rechnet dort wie bisher mit Polygonen; Löschen und
  // Einfügen nicht – sie gäben dem anderen Raum dasselbe Polygon
  return why === '' || why === 'edit' || why.startsWith('edit:') || why === 'pinched' || why === 'nosplit' || why.startsWith('ambiguous:') || why.startsWith('mismatch:') || why.startsWith('absorb:') || (move && why.startsWith('shared:'));
}
/** Wand verschieben: über den Graphen, wo er das Teilstück wiedergibt (`capable`), sonst bzw. im Rückfall mit Polygonen */
export function wallMoveAny(part: FpModel, units: FpUnit[], wallId: string, delta: number, capable: boolean, line = false, collapse?: 'rotate' | 'remove'): { units: FpUnit[]; touched: string[]; res?: GraphEditResult } | null {
  clearGraphFailure();
  if (!capable) return legacyMoveWall(part, units, wallId, delta, line);
  return graphMoveWall(part, units, wallId, delta, line, collapse) ?? (fallback(true) ? legacyMoveWall(part, units, wallId, delta, line) : null);
}
export function wallRemoveAny(part: FpModel, units: FpUnit[], wallId: string, capable: boolean): { units: FpUnit[]; touched: string[]; removedRoom: string | null; res?: GraphEditResult } | null {
  clearGraphFailure();
  // vom Nutzer gezeichnete Wände (auch frei endende) und Wandreste kennt nur der Graph
  // offene Grenzen (Trennlinie ohne Wand) löscht nur der Graph – die alte Polygonrechnung kennt nur Wände mit Stärke
  if (!capable && !isUserWallId(part, wallId) && !isWallRest(part, wallId) && !isOpenBoundary(part, wallId)) return legacyRemoveWall(part, units, wallId);
  return graphRemoveWall(part, units, wallId) ?? (fallback() ? legacyRemoveWall(part, units, wallId) : null);
}
export function wallAddAny(part: FpModel, units: FpUnit[], spec: WallAddSpec, capable: boolean): { units: FpUnit[]; touched: string[]; newRoom: string; res?: GraphEditResult } | null {
  clearGraphFailure();
  if (!capable) return legacyAddWall(part, units, spec);
  return graphAddWall(part, units, spec) ?? (fallback() ? legacyAddWall(part, units, spec) : null);
}
const isUserWallId = (part: FpModel, id: string): boolean => { const w = part.walls.find((x) => x.id === id); return !!w && isUserWall(w); };

/** ließe sich die Wand so einfügen? (auf einer Kopie, wie applyPlanOps – Vorschau beim Platzieren) */
export function canAddWallAny(part: FpModel, units: FpUnit[], spec: WallAddSpec): boolean {
  // JSON-Kopie statt structuredClone: Pläne aus reaktivem Zustand sind Proxies
  const copy = JSON.parse(JSON.stringify(part)) as FpModel;
  return wallAddAny(copy, units, spec, graphCapable(part, units)) !== null;
}

/**
 * Treppenhaus als Ganzes verschieben (Nutzer 27.11.2026): alle Kernwände, die mit der Wand `wallId` zusammenhängen, wandern um
 * `delta` längs ihrer Normalen; Sperrflächen (Treppe, Podest, Aufzug, Schächte des Kerns) und die Zeichnung des Kerns wandern mit.
 * Wände der Wohnungen, die an den Kern stoßen, strecken bzw. kürzen sich; eine, die schräg dazu stünde, verhindert das Verschieben.
 */
export function graphMoveCore(part: FpModel, units: FpUnit[], wallId: string, delta: number): GraphOpOut | null {
  const r = graphMoveCoreOnce(part, units, wallId, delta);
  if (r || opFailure !== 'short') return r;
  // ein Reststück unter MIN_WALL_M (Kernwand knapp neben einer Wohnungswand, Nutzer 11.12.2026: „konnte ich es nur 50 cm oder mehr
  // verschieben“): der Kern rastet an der nächsten Lage ein, an der das Stück entfällt bzw. lang genug ist
  for (let k = 1; k <= 14; k++) {
    for (const s of [-1, 1]) {
      const d2 = Math.round((delta + s * k * 0.005) * 10000) / 10000;
      if (Math.abs(d2) < 1e-6 || Math.sign(d2) !== Math.sign(delta)) continue;
      const r2 = graphMoveCoreOnce(part, units, wallId, d2);
      if (r2) return r2;
    }
  }
  return null;
}

function graphMoveCoreOnce(part: FpModel, units: FpUnit[], wallId: string, delta: number): GraphOpOut | null {
  const w0 = part.walls.find((w) => w.id === wallId);
  if (!w0 || w0.kind !== 'kern' || !Number.isFinite(delta)) return setGraphFailure('invalid');
  if (Math.abs(delta) < 1e-6) return { units, touched: [], res: { units, touched: [], newRooms: [], merged: [], split: [] } };
  const ex = w0.b[0] - w0.a[0], ey = w0.b[1] - w0.a[1], L = Math.hypot(ex, ey);
  if (!(L > 0)) return setGraphFailure('invalid');
  const d: Pt = [(-ey / L) * delta, (ex / L) * delta];
  const { g: g0 } = graphAndFaces(part.walls as never);
  // Kern: zusammenhängende Kernwände
  const core = new Set<string>([wallId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const w of g0.walls.values()) {
      if (core.has(w.id) || w.kind !== 'kern') continue;
      const touches = [...core].some((id) => { const c = g0.walls.get(id)!; return [c.a, c.b].includes(w.a) || [c.a, c.b].includes(w.b) || hostOf(g0, w.a)?.id === id || hostOf(g0, w.b)?.id === id || hostOf(g0, c.a)?.id === w.id || hostOf(g0, c.b)?.id === w.id; });
      if (touches) { core.add(w.id); grew = true; }
    }
  }
  const nodes = new Set<string>();
  for (const id of core) { const w = g0.walls.get(id)!; nodes.add(w.a); nodes.add(w.b); }
  // Wände der Wohnungen an Kernknoten: gleichgerichtet zum Versatz strecken sie sich mit; quer dazu lösen sie sich vom Kernknoten
  // (eigener Knoten an derselben Stelle) und bleiben stehen – liegt ihr Ende dann auf einer verschobenen Kernwand, ist es ein T-Stoß
  // darauf; sonst verbindet ein Stück Kernwand das alte Ende mit der neuen Lage
  const dl = Math.hypot(d[0], d[1]);
  const across: { wallId: string; end: 'a' | 'b'; node: string }[] = [];
  for (const w of g0.walls.values()) {
    if (core.has(w.id) || (!nodes.has(w.a) && !nodes.has(w.b))) continue;
    const ax = wallAxis(g0, w);
    if (Math.abs((ax.d[0] * d[1] - ax.d[1] * d[0]) / dl) <= 0.05) continue;
    for (const end of ['a', 'b'] as const) if (nodes.has(w[end])) across.push({ wallId: w.id, end, node: w[end] });
  }
  // Umriss des Kerns (Modellrahmen) vor dem Verschieben
  const pts = [...nodes].map((id) => g0.nodes.get(id)!.p);
  const box: [number, number, number, number] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  const byTranslate = (g: WallGraph): boolean => {
    const loose: { node: string; from: string; wallId: string }[] = [];
    for (const x of across) {
      const n0 = g.nodes.get(x.node)!;
      const nn = addNode(g, [n0.p[0], n0.p[1]]);
      g.walls.get(x.wallId)![x.end] = nn.id;
      loose.push({ node: nn.id, from: x.node, wallId: x.wallId });
    }
    // Kernknoten an einer fremden Wand (Fassade an der Innenecke, Nutzer 27.11.2026): läuft die Kernwand dort längs des Versatzes,
    // bleibt ihr Ende an der Fassade (sie streckt bzw. kürzt sich); sonst gleitet es mit – und landet es dabei neben der fremden Wand,
    // endet die Kernwand an der nächsten Kernwand quer dazu (keine Lücke zwischen Kern und Fassade)
    const par = (w: { a: string; b: string }): boolean => { const ax = wallAxis(g, w as never); return Math.abs((ax.d[0] * d[1] - ax.d[1] * d[0]) / dl) <= 0.05; };
    const keep = new Set<string>(), slid: string[] = [];
    for (const nid of nodes) {
      const h = hostOf(g, nid);
      if (!h || core.has(h.id)) continue;
      const own = wallsAt(g, nid).filter((w) => core.has(w.id));
      if (own.length && own.every(par)) keep.add(nid);
      else slid.push(nid);
    }
    if (!translateNodes(g, new Set([...nodes].filter((n) => !keep.has(n))), d)) return false;
    for (const nid of slid) {
      if (!g.nodes.has(nid) || hostOf(g, nid)) continue;
      const own = wallsAt(g, nid).find((w) => core.has(w.id));
      if (!own) continue;
      const far = g.nodes.get(own.a === nid ? own.b : own.a)!.p, at = g.nodes.get(nid)!.p;
      const dir = [at[0] - far[0], at[1] - far[1]] as Pt, L2 = Math.hypot(dir[0], dir[1]);
      if (!(L2 > 0)) continue;
      let best: Pt | null = null, bd = 0.6;
      for (const c of core) {
        const cw = g.walls.get(c);
        if (!cw || cw.id === own.id || cw.a === nid || cw.b === nid) continue;
        const ca = g.nodes.get(cw.a)!.p, cb = g.nodes.get(cw.b)!.p;
        const ex = cb[0] - ca[0], ey = cb[1] - ca[1];
        const den = dir[0] * ey - dir[1] * ex;
        if (Math.abs(den) < 1e-9) continue;
        const tt = ((ca[0] - far[0]) * ey - (ca[1] - far[1]) * ex) / den;
        const q: Pt = [far[0] + dir[0] * tt, far[1] + dir[1] * tt];
        const u = ((q[0] - ca[0]) * ex + (q[1] - ca[1]) * ey) / (ex * ex + ey * ey);
        const off = Math.hypot(q[0] - at[0], q[1] - at[1]);
        if (u >= -0.01 && u <= 1.01 && off < bd) { bd = off; best = q; }
      }
      if (best) g.nodes.get(nid)!.p = [best[0], best[1]];
    }
    for (const l of loose) {
      if (!g.nodes.has(l.node)) continue; // verschweißt: liegt wieder auf einem Kernknoten
      if (hostOf(g, l.node) || wallsAt(g, l.node).length > 1) continue;
      // Verbindungsstück: Art und Stärke der Kernwand am alten Knoten, die längs des Versatzes läuft
      const like = [...core].map((id) => g.walls.get(id)!).find((c) => (c.a === l.from || c.b === l.from) && Math.abs((wallAxis(g, c).d[0] * d[1] - wallAxis(g, c).d[1] * d[0]) / dl) <= 0.05) ?? g.walls.get(wallId)!;
      let id = `${like.id}.k`;
      for (let k = 2; g.walls.has(id); k++) id = `${like.id}.k${k}`;
      g.walls.set(id, { id, a: l.node, b: l.from, thickness: like.thickness, kind: like.kind, tragend: like.tragend, origin: 'nutzer', trimA: 0, trimB: 0 });
    }
    return true;
  };
  // Vorder- und Rückwand des Kerns als Wandlinien verschieben (wie „Wand verschieben“, ohne Sperrflächen – die wandern mit); die
  // Seitenwände strecken bzw. kürzen sich, Anschlüsse der Wohnungen folgen wie dort. Erst die Wand in Bewegungsrichtung.
  const front = wallChain(part, wallId, { line: true });
  const off = (w: FpModelWall): number => ((w.a[0] - w0.a[0]) * -ey + (w.a[1] - w0.a[1]) * ex) / L;
  const par = [...core].map((id) => part.walls.find((w) => w.id === id)!).filter((w) => Math.abs(((w.b[0] - w.a[0]) * ey - (w.b[1] - w.a[1]) * ex) / (Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * L)) < 0.05 && Math.abs(off(w)) > 0.5);
  const backWall = par.sort((x, y) => Math.abs(off(y)) - Math.abs(off(x)))[0];
  const back = backWall ? wallChain(part, backWall.id, { line: true }) : null;
  const byChains = (g: WallGraph): boolean => {
    if (!front || !back) return false;
    const n: Pt = [front.n[0], front.n[1]];
    // Rückwand liegt auf der Seite -n bzw. +n der Vorderwand: Bewegung zur Vorderseite hin ⇒ Vorderwand zuerst
    const backSide = Math.sign(off(backWall!));
    const order = Math.sign(delta) === backSide ? [back, front] : [front, back];
    // die Kernwände halten sich beim einzelnen Verschieben gegenseitig fest (planGraph/ops.ts lockedFor) – hier wandert der ganze Kern:
    // für die Dauer des Schritts gelten sie als Trennwände, danach wieder als Kernwände
    const kinds = new Map([...core].map((id) => [id, g.walls.get(id)?.kind]));
    for (const id of core) { const w = g.walls.get(id); if (w) w.kind = 'trenn'; }
    let ok = true;
    for (const c of order) if (!moveChain(g, c.ids.filter((id) => g.walls.has(id)), n, delta)) { ok = false; break; }
    for (const w of g.walls.values()) { const k = kinds.get(w.id) ?? (w.parent ? kinds.get(w.parent) : undefined); if (k) w.kind = k; }
    return ok;
  };
  let res = applyGraphEdit(part, units, byChains, { newRoomId: `${wallId}~c`, keepRooms: true, tolerant: true });
  if (!res || res.merged.length || res.split.length) res = applyGraphEdit(part, units, byTranslate, { newRoomId: `${wallId}~c`, keepRooms: true, tolerant: true });
  if (!res) return null;
  if (res.merged.length || res.split.length) return setGraphFailure('topology');
  // Sperrflächen des Kerns mit, Versatz für die Zeichnung merken
  const inBox = (q: readonly FpModelPt[]): boolean => {
    const cx = q.reduce((s, p) => s + p[0], 0) / q.length, cy = q.reduce((s, p) => s + p[1], 0) / q.length;
    return cx >= box[0] - 0.3 && cx <= box[2] + 0.3 && cy >= box[1] - 0.3 && cy <= box[3] + 0.3;
  };
  if (part.keepOut) part.keepOut = part.keepOut.map((q) => (inBox(q) ? q.map((p) => [r4(p[0] + d[0]), r4(p[1] + d[1])] as FpModelPt) : q));
  part.coreMoves = [...(part.coreMoves ?? []), { box, d: [r4(d[0]), r4(d[1])] }];
  return { units: res.units, touched: [...new Set([...res.touched, ...core])], res };
}
