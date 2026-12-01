// Öffnungen nach Wand-Operationen nachführen (Nutzerwunsch 19.11.: „Beim Verschieben einer Wand sollten sich Türen mitverschieben …
// Fensterposition sicher verändern statt Fehler zu erzeugen“). Teil der Anwendung der Operation (applyPlanOps), damit Browser und
// Server-Nachrechnung (Dok. 57 E4) dasselbe ergeben – nicht der Oberfläche.
//
// Nach einer Wand-Operation (wall.move/remove/add/draw, node.move) gelten als betroffen: geänderte bzw. neue Wände und die Wände, auf
// denen ein Ende einer solchen Wand liegt (T-Stoß). Eine Tür bzw. ein Fenster darauf wird nur angepasst, wenn die Operation die Lage
// verschlechtert hat (Fehlbetrag an Pfeilern bzw. Überdeckung größer als vorher) – Abweichungen der Ausgangsfassung bleiben.
//
//   Türen   auf derselben Wand zur nächsten Lage mit Pfeilern (MIN_PIER_M zu Wandenden, anstoßenden Wänden, anderen Öffnungen), die
//           dieselben Räume verbindet; sonst die nächstkleinere Katalogbreite bis zur lichten Mindestbreite (innen 0,80 m, Eingang
//           0,90 m wie design.doorClear des Generators; nie unter die bisherige lichte Breite, soweit sie bis 0,90 m reicht).
//           In dieser Reihenfolge zählt zuerst die nächste Lage, an der die Tür frei von Möbeln ist (planFit.ts doorFit), dann die
//           nächste gültige. Anschlag und Aufschlag bleiben. Sonst bleibt sie (Befund wie bisher).
//   Fenster nach der Generatorregel (planOpening.ts windowSlots) im Abschnitt seines Raums, ohne über andere Öffnungen zu springen:
//           (a) auf dem Achsraster (sonst Feinraster 125 mm) verschieben, Breite behalten; (b) nächstkleinere Okta-Breite auf dem Raster;
//           dann dasselbe nur mit den Pfeilern des Editors, dann im Nachbarabschnitt (Raum derselben Wohnung). Passt es nirgends und
//           steht eine Wand darin, entfällt es. Eine Fenstertür am Freisitz bleibt in der Breite des Freisitzes (ihre Freisitztür wandert
//           mit) und entfällt nie.
//   mitgewanderte Türen (slideDoors, nach dem Abstimmen der Möbel): Tür auf einer verschobenen bzw. gestreckten Wand, die nicht
//           nachgeführt wurde und erst durch die Operation vor Möbeln aufschlägt (vorher kein Konflikt an ihr), rückt in ihrer Breite
//           längs der Wand zur nächsten freien Lage mit Pfeilern, die dieselben Räume verbindet; sonst bleibt sie.
//   Anschlag/Aufschlag (turnDoors, Auftrag 19.11.: Aufschlag lag über der Bewegungsfläche eines Möbels gegenüber, Verschieben half
//           nicht): hat eine solche Tür (auch eine nachgeführte) danach noch neu einen Konflikt mit Möbeln, in dieser Reihenfolge an
//           ihrer Lage (1) Anschlag wechseln, (2) in den anderen Raum aufschlagen, (3) beides; dann (4) dieselben Varianten an der
//           nächsten freien Lage längs der Wand (nur mitgewanderte Türen). Gilt nur, wenn die Variante keinen neuen Konflikt mit Möbeln,
//           anderen Aufschlägen oder Wänden hat (planFit.ts doorFit, swingClear). Richtung nach der Generatorregel (reverseInto):
//           Wohnungseingang, Treppenhaus, Freisitz und Schiebetüren nie; Bad/WC nur aus dem Raum hinaus, nie hinein.
//   Belichtung (c) Räume, die die Operation geteilt hat, und Räume angepasster Fenster: fällt ein Aufenthaltsraum dadurch unter 1/8
//           (bzw. hat kein Fenster), bekommt er auf seinem Fassadenabschnitt Fenster nach der Regel – Ziel WINDOW_TARGET, mindestens 1/8.
//           Fehlt nach einem ergänzten Fenster bei erreichtem 1/8 weniger als LIGHT_SLACK der Zielfläche, kein weiteres; das Fenster
//           wird dann eine Okta-Stufe breiter, falls es auf seinem Raster Platz hat.

import type { FpModel, FpModelDoor, FpModelPt, FpModelWall, FpModelWindow, FpUnit } from './floorPlanDto.js';
import {
  DOOR_FRAME_M, DOOR_WIDTHS, FRENCH_DOOR_MIN_M, HABITABLE, OPENING_PIER_M, WINDOWS_PER_STRETCH, WINDOW_AXIS_M, WINDOW_CORNER_M, WINDOW_FINE_M,
  WINDOW_HEAD_M, WINDOW_PIER_M, WINDOW_RATIO, WINDOW_SILL_M, WINDOW_TARGET, WINDOW_WIDTHS, freeSlots, gridCenter, markLightRoom, pickWindowWidth,
  roomBeside, roomDaylight, roomOnWall, wallInside, wallJoints, windowGridOrigin, windowPartner, windowSlots, type WallJoint
} from './planOpening.js';
import { facadeSill, windowAllowed } from './planFacade.js';

/** automatische Anpassung einer Öffnung durch eine Wand-Operation (für den Hinweis in der Statuszeile) */
export interface PlanAdjustment {
  /** Nummer der Operation in `ops` */
  op: number;
  /**
   * 'furniture': Sammelzeile für die Möbel, die der Wand gefolgt sind (planCarry.ts, change 'moved') bzw. die für eine Tür oder aus
   * einer Wand umgestellt wurden (planFit.ts, change 'rearranged'); id leer, Zahl in `count`
   */
  kind: 'door' | 'window' | 'furniture';
  id: string;
  /** 'flipped': Anschlag gewechselt (hinge), 'reversed': schlägt in den anderen Raum auf (swingInto) – nur Türen, turnDoors */
  change: 'moved' | 'resized' | 'added' | 'removed' | 'rearranged' | 'flipped' | 'reversed';
  /** Zahl der mitgeführten bzw. umgestellten Möbel (nur 'furniture') */
  count?: number;
  /** Verschiebung der Mitte längs der Wand (m) */
  delta?: number;
  /** Rohbaubreite vorher bzw. nachher (m) */
  from?: number;
  to?: number;
  /** Raum (bei 'added': der Raum, der das Fenster bekommt) */
  roomId?: string;
}

/** lichte Mindestbreite: Wohnungseingang 0,90 m, Innentür 0,80 m (Generator design.doorClear, gleich DIN 18040-2) */
const DOOR_CLEAR_MIN = { entrance: 0.9, interior: 0.8 } as const;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const EPS = 1e-6;
/** Raster der Suche nach einer Türlage frei von Möbeln (m) */
const FIT_STEP_M = 0.05;
/** Verschlechterung, ab der nachgeführt wird (m) */
const WORSE_M = 1e-4;
/**
 * Belichtungsergänzung: ist 1/8 erreicht und fehlt zum Zielwert WINDOW_TARGET weniger als dieser Anteil der Zielfläche, kommt kein
 * weiteres Fenster hinzu (sonst setzte die Ergänzung für wenige cm² ein zweites); das zuletzt ergänzte wird stattdessen eine
 * Okta-Stufe breiter, falls Platz ist. Der Generator (floorplan gen/detail/windows.ts) kennt diese Toleranz nicht.
 */
const LIGHT_SLACK = 0.1;

const lenOf = (w: Pick<FpModelWall, 'a' | 'b'>): number => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

/** Lage vor der Operation: Fehlbeträge der Türen und Fenster, Belichtung der Aufenthaltsräume */
export interface OpeningState {
  deficit: Map<string, number>;
  light: Map<string, number>;
  /** Raum der Fenster */
  room: Map<string, string | null>;
  /** Räume und Aufschlag der Türen */
  door: Map<string, { rooms: [string | null, string | null]; swingInto: string | null }>;
  /** Wandachsen (Enden a, b) */
  walls: Map<string, [FpModelPt, FpModelPt]>;
}

/** Zustand eines Teilstücks vor einer Wand-Operation festhalten */
export function openingState(part: FpModel): OpeningState {
  const deficit = new Map<string, number>();
  const joints = jointCache(part);
  for (const d of part.doors) deficit.set(d.id, doorDeficit(part, d, joints));
  for (const f of part.windows) deficit.set(f.id, windowDeficit(part, f, joints));
  const light = new Map<string, number>();
  for (const r of part.rooms) if (r.unitId && HABITABLE.has(r.type)) light.set(r.id, roomDaylight(part, r.id).ratio);
  return { deficit, light, room: new Map(part.windows.map((f) => [f.id, f.roomId])), door: new Map(part.doors.map((d) => [d.id, { rooms: [d.rooms[0], d.rooms[1]], swingInto: d.swingInto }])), walls: new Map(part.walls.map((w) => [w.id, [[w.a[0], w.a[1]], [w.b[0], w.b[1]]]])) };
}

type Joints = (wallId: string) => WallJoint[];
function jointCache(part: FpModel): Joints {
  const m = new Map<string, WallJoint[]>();
  return (id) => m.get(id) ?? m.set(id, wallJoints(part, id)).get(id)!;
}

/** Öffnungen auf der Wand außer `exclude` */
const others = (part: FpModel, wallId: string, exclude: ReadonlySet<string>) =>
  [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((o) => o.wallId === wallId && !exclude.has(o.id));

/** Fehlbetrag einer Tür (m): Pfeiler MIN_PIER_M zu den Wandenden, zur Fläche anstoßender Wände und zu anderen Öffnungen */
function doorDeficit(part: FpModel, d: FpModelDoor, joints: Joints): number {
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return 0;
  const P = OPENING_PIER_M, len = lenOf(w);
  const a = d.t - d.width / 2, b = d.t + d.width / 2;
  let def = Math.max(0, P - a, b - (len - P));
  for (const j of joints(w.id)) if (b > j.lo - P && a < j.hi + P) def = Math.max(def, Math.min(b - (j.lo - P), j.hi + P - a));
  for (const o of others(part, d.wallId, new Set([d.id]))) {
    const gap = Math.abs(o.t - d.t) - (o.width + d.width) / 2;
    if (gap < P) def = Math.max(def, P - gap);
  }
  return def;
}

/** Fehlbetrag eines Fensters (m) nach der Generatorregel (windowSlots) */
function windowDeficit(part: FpModel, f: FpModelWindow, joints: Joints): number {
  const w = part.walls.find((x) => x.id === f.wallId);
  if (!w) return 0;
  const P = OPENING_PIER_M, len = lenOf(w);
  const a = f.t - f.width / 2, b = f.t + f.width / 2;
  let def = Math.max(0, P - a, b - (len - P));
  const side = wallInside(part, w);
  for (const j of joints(w.id)) {
    const c = cornerPier(w, j, side, len);
    const lo = Math.min(j.at - c, j.lo - P), hi = Math.max(j.at + c, j.hi + P);
    if (b > lo && a < hi) def = Math.max(def, Math.min(b - lo, hi - a));
  }
  const partner = windowPartner(part, f);
  for (const o of others(part, f.wallId, new Set(partner ? [f.id, partner.id] : [f.id]))) {
    const gap = Math.abs(o.t - f.t) - (o.width + f.width) / 2;
    if (gap < WINDOW_PIER_M) def = Math.max(def, WINDOW_PIER_M - gap);
  }
  return def;
}
/** Pfeiler zur Achse einer anstoßenden Wand: Außenecke WINDOW_CORNER_M, sonst WINDOW_PIER_M (wie windowSlots) */
function cornerPier(w: FpModelWall, j: WallJoint, side: 1 | -1, len: number): number {
  if (j.wall.kind !== 'aussen' && j.wall.kind !== 'bruestung') return WINDOW_PIER_M;
  const reach = w.thickness + 0.01;
  if (j.at > reach && j.at < len - reach) return WINDOW_PIER_M;
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
  const off = (-(j.far[0] - w.a[0]) * ey + (j.far[1] - w.a[1]) * ex) * side;
  return off > EPS ? WINDOW_CORNER_M : WINDOW_PIER_M;
}

export interface AdjustInput {
  part: FpModel;
  /** Teilstücke (für Kennungen und die Belichtungsprüfung) */
  parts: readonly FpModel[];
  units: readonly FpUnit[];
  /** geänderte bzw. neue Wände der Operation */
  touched: readonly string[];
  /** Räume, die die Operation geteilt hat (alter und neuer Raum) */
  splitRooms: readonly string[];
  before: OpeningState;
  op: number;
  /**
   * Prüfer für die Lage einer Tür (planFit.ts doorFit): true, wenn die Tür dort frei von Möbeln ist. Ohne Prüfer gilt die nächste
   * gültige Lage wie bisher.
   */
  doorFit?: (d: FpModelDoor) => boolean;
}

/**
 * Türen und Fenster nach einer Wand-Operation nachführen (siehe oben). Verändert `part`; gibt die Anpassungen und die Wände zurück,
 * deren Öffnungen sich geändert haben.
 */
export function adjustOpenings(inp: AdjustInput): { adjusted: PlanAdjustment[]; walls: Set<string>; blocked?: string } {
  const { part, units, before } = inp;
  const adjusted: PlanAdjustment[] = [];
  const walls = new Set<string>();
  // betroffene Wände: geänderte und die, auf denen ein Ende einer geänderten Wand liegt
  const affected = new Set<string>();
  for (const id of inp.touched) {
    const tw = part.walls.find((x) => x.id === id);
    if (!tw) continue;
    affected.add(id);
    for (const p of [tw.a, tw.b]) {
      for (const w of part.walls) {
        if (w.id === id || !(w.thickness > 0) || w.kind === 'virtuell') continue;
        const len = lenOf(w);
        if (!(len > 0)) continue;
        const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
        const dx = p[0] - w.a[0], dy = p[1] - w.a[1];
        const t = dx * ex + dy * ey, off = Math.abs(-dx * ey + dy * ex);
        if (off <= w.thickness / 2 + 0.03 && t >= -0.05 && t <= len + 0.05) affected.add(w.id);
      }
    }
  }
  if (!affected.size) return { adjusted, walls };
  let blocked: string | undefined;
  const worse = (id: string, now: number): boolean => now > (before.deficit.get(id) ?? 0) + WORSE_M;

  // ---- Türen ----
  // betroffen: Lage verschlechtert, oder die Wand ist über die Tür gewandert (sie führte jetzt in einen anderen Raum – außer in einen
  // Teil des Raums, den die Operation geteilt hat)
  const dj = jointCache(part);
  const roomIds = new Set(part.rooms.map((r) => r.id));
  const split = new Set(inp.splitRooms);
  const prior = (d: FpModelDoor) => { const b = before.door.get(d.id); return b && b.rooms.every((r) => !r || roomIds.has(r)) ? b : null; };
  const moved = (d: FpModelDoor): boolean => {
    const b = prior(d);
    if (!b) return false;
    const was = new Set(b.rooms.filter(Boolean)), now = new Set(d.rooms.filter(Boolean));
    const gone = [...was].filter((r) => !now.has(r)), came = [...now].filter((r) => !was.has(r));
    return gone.length + came.length > 0 && ![...gone, ...came].every((r) => split.has(r!));
  };
  // ist eine geänderte Wand mit einem Ende über die Tür gewandert (Fläche überdeckt die Türbreite jetzt oder unterwegs)? Nur dann
  // hat die Operation den Zugang verlegt – nicht, wenn nur die Raumzuordnung neu gerechnet wurde (Tür lag schon vorher schief)
  const crossed = (d: FpModelDoor): boolean => {
    const h = part.walls.find((x) => x.id === d.wallId);
    if (!h) return false;
    const len = lenOf(h);
    if (!(len > 0)) return false;
    const ex = (h.b[0] - h.a[0]) / len, ey = (h.b[1] - h.a[1]) / len;
    const at = (p: FpModelPt): { t: number; off: number } => { const dx = p[0] - h.a[0], dy = p[1] - h.a[1]; return { t: dx * ex + dy * ey, off: Math.abs(-dx * ey + dy * ex) }; };
    const d0 = d.t - d.width / 2, d1 = d.t + d.width / 2;
    for (const id of inp.touched) {
      const w = part.walls.find((x) => x.id === id);
      const was = before.walls.get(id);
      if (!w || !was || id === h.id) continue;
      const wl = lenOf(w);
      if (!(wl > 0)) continue;
      const sin = Math.abs(ex * (w.b[1] - w.a[1]) / wl - ey * (w.b[0] - w.a[0]) / wl);
      if (sin < 0.2) continue;
      const face = w.thickness / 2 / sin;
      for (const k of [0, 1] as const) {
        const now = at(k ? w.b : w.a), pre = at(was[k]);
        if (now.off > h.thickness / 2 + 0.03 && pre.off > h.thickness / 2 + 0.03) continue;
        const lo = Math.min(now.t, pre.t) - face, hi = Math.max(now.t, pre.t) + face;
        if (hi > d0 + EPS && lo < d1 - EPS) return true;
      }
    }
    return false;
  };
  const doors = part.doors.filter((d) => affected.has(d.wallId) && d.kind !== 'freisitz' && (worse(d.id, doorDeficit(part, d, dj)) || moved(d))).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const d of doors) {
    const b = prior(d);
    let want = b && moved(d) ? b.rooms : d.rooms;
    // Prüfling mit dem Aufschlag, den die Tür nach dem Nachführen hat
    const fit = inp.doorFit ? (want === d.rooms || !b ? inp.doorFit : (x: FpModelDoor) => inp.doorFit!({ ...x, rooms: [b.rooms[0], b.rooms[1]], swingInto: b.swingInto })) : undefined;
    let r = placeDoor(part, units, d, want, fit);
    // die bisherigen Räume bieten keinen Platz mehr: Innentür wenigstens aus der Wand heraus, zu den Räumen an ihrer jetzigen Lage.
    // Wohnungs- und Treppenhaustüren nie (sonst führte der Zugang still in einen anderen Raum, z. B. den Abstellraum): Befund bleibt
    const access = d.kind === 'wohnungseingang' || d.kind === 'treppenhaus';
    if (!r && !access && want !== d.rooms && worse(d.id, doorDeficit(part, d, dj))) { want = d.rooms; r = placeDoor(part, units, d, want, inp.doorFit); }
    // Zugangstür, über die eine Wand gewandert ist (sie führte in einen anderen Raum bzw. die Wand stünde in ihr) und die nicht
    // ausweichen kann: Operation ablehnen. wall.move begrenzt den Bereich vorher (planWall.ts wallMoveRange), node.move nicht.
    if (!r && access && crossed(d)) blocked ??= d.id;
    if (!r) continue;
    const t0 = d.t, w0 = d.width;
    d.t = r.t;
    if (Math.abs(r.width - w0) > EPS) { d.width = r.width; d.clearWidth = r3(r.width - DOOR_FRAME_M); }
    // dieselben Räume wie vorher, Aufschlag in denselben Raum
    if (want !== d.rooms && b) { d.rooms = [b.rooms[0], b.rooms[1]]; d.swingInto = b.swingInto; }
    walls.add(d.wallId);
    if (Math.abs(r.width - w0) > EPS) adjusted.push({ op: inp.op, kind: 'door', id: d.id, change: 'resized', from: w0, to: r.width, delta: r3(d.t - t0) });
    else if (Math.abs(d.t - t0) > EPS) adjusted.push({ op: inp.op, kind: 'door', id: d.id, change: 'moved', delta: r3(d.t - t0) });
  }

  // ---- Fenster ----
  const lightRooms = new Set<string>(inp.splitRooms);
  // betroffen sind die Fenster, die die Wand-Operation verschlechtert hat – nicht die, die erst ein nachgeführtes Fenster bedrängt
  const wj = jointCache(part);
  const wins = part.windows.filter((f) => affected.has(f.wallId) && worse(f.id, windowDeficit(part, f, wj))).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const f of wins) {
    const room0 = before.room.has(f.id) ? before.room.get(f.id)! : f.roomId;
    const r = placeWindow(part, units, f, room0);
    const partner = windowPartner(part, f);
    if (!r) {
      // steht eine Wand im Fenster und passt es im Raum nirgends: entfällt (Fenstertür am Freisitz bleibt: Zugang zum Freisitz)
      if (partner || !overlapsWall(part, f)) continue;
      part.windows = part.windows.filter((x) => x !== f);
      walls.add(f.wallId);
      for (const x of [room0, f.roomId]) if (x) { lightRooms.add(x); markLightRoom(inp.parts, x); }
      adjusted.push({ op: inp.op, kind: 'window', id: f.id, change: 'removed', from: f.width, ...(room0 ? { roomId: room0 } : {}) });
      continue;
    }
    const t0 = f.t, w0 = f.width, roomNow = f.roomId;
    f.t = r.t;
    f.width = r.width;
    if (partner) { partner.t = f.t; partner.width = f.width; partner.clearWidth = r3(Math.max(0, f.width - DOOR_FRAME_M)); }
    if (f.roomId) f.roomId = roomOnWall(part, units, f.wallId, f.t) ?? f.roomId;
    // Freisitztür: Raum wie die Fenstertür
    if (partner && f.roomId && roomNow && partner.rooms.includes(roomNow) && roomNow !== f.roomId) {
      partner.rooms = partner.rooms.map((x) => (x === roomNow ? f.roomId : x)) as [string | null, string | null];
      if (partner.swingInto === roomNow) partner.swingInto = f.roomId;
    }
    walls.add(f.wallId);
    for (const x of [room0, roomNow, f.roomId]) if (x) { lightRooms.add(x); markLightRoom(inp.parts, x); }
    if (Math.abs(r.width - w0) > EPS) adjusted.push({ op: inp.op, kind: 'window', id: f.id, change: 'resized', from: w0, to: r.width, delta: r3(f.t - t0) });
    else adjusted.push({ op: inp.op, kind: 'window', id: f.id, change: 'moved', delta: r3(f.t - t0) });
  }

  // ---- Belichtung ----
  for (const id of [...lightRooms].sort()) {
    const room = part.rooms.find((r) => r.id === id);
    if (!room?.unitId || !HABITABLE.has(room.type)) continue;
    const dl = roomDaylight(part, id);
    if (dl.windowM2 >= WINDOW_RATIO * dl.areaM2 - EPS) continue;
    // nur, was die Operation verschlechtert hat (neuer Raum bzw. vorher ausreichend belichtet)
    const was = before.light.get(id);
    if (was !== undefined && was < WINDOW_RATIO - EPS) continue;
    for (const f of addWindows(part, inp.parts, units, id)) {
      walls.add(f.wallId);
      markLightRoom(inp.parts, id);
      adjusted.push({ op: inp.op, kind: 'window', id: f.id, change: 'added', to: f.width, roomId: id });
    }
  }
  return { adjusted, walls, ...(blocked ? { blocked } : {}) };
}

/**
 * kleinste zulässige Rohbaubreite einer Tür (Katalog DIN 18100): lichte Mindestbreite 0,80 m (innen) bzw. 0,90 m (Eingang), aber nie
 * schmaler als die bisherige lichte Breite, soweit diese bis 0,90 m reicht – eine breitere Tür hat der Generator bewusst gewählt
 * (barrierefrei R: design.doorClear.interiorR). Das Modell trägt keinen Barrierefrei-Modus der Wohnung (der Modus des Editors ist
 * nur Prüfoption), daher gilt die Breite der Tür vor der Operation als Vorgabe.
 */
function minDoorWidth(d: FpModelDoor): number {
  const base = d.kind === 'innen' ? DOOR_CLEAR_MIN.interior : DOOR_CLEAR_MIN.entrance;
  const own = d.clearWidth && d.clearWidth > 0 ? d.clearWidth : d.width - DOOR_FRAME_M;
  const clear = Math.max(base, Math.min(own, DOOR_CLEAR_MIN.entrance));
  return DOOR_WIDTHS.find((w) => w - DOOR_FRAME_M >= clear - EPS) ?? DOOR_WIDTHS[DOOR_WIDTHS.length - 1]!;
}
/** kleinste Breite, auf die eine Tür beim Nachführen schrumpfen darf (für die Vorprüfung von node.move) */
export const doorMinWidth = (d: FpModelDoor): number => Math.min(d.width, minDoorWidth(d));

/**
 * nächste gültige Lage einer Tür auf ihrer Wand, die dieselben Räume verbindet: zuerst in ihrer Breite mit Pfeilern auch zu anstoßenden
 * Wänden (freeSlots), dann nur mit den Pfeilern der Prüfung (Wandenden, andere Öffnungen; anstoßende Wände nicht überdeckt), dann mit
 * den nächstkleineren Katalogbreiten; null, wenn es keine gibt. Mit `fit` (planFit.ts) gilt in derselben Reihenfolge die nächste Lage,
 * an der die Tür frei von Möbeln ist (Raster FIT_STEP_M); gibt es keine, die nächste gültige.
 */
function placeDoor(part: FpModel, units: readonly FpUnit[], d: FpModelDoor, rooms: readonly (string | null)[], fit?: (d: FpModelDoor) => boolean, only?: 'free'): { t: number; width: number } | null {
  const want = new Set(rooms.filter((r): r is string => !!r));
  const sameRooms = (t: number): boolean => {
    for (const s of [1, -1] as const) {
      const r = roomBeside(part, units, d.wallId, t, s);
      if (r && !want.has(r)) return false;
    }
    return true;
  };
  const strict = freeSlots(part, d.wallId, new Set([d.id]));
  const lenient = doorSlots(part, d.wallId, new Set([d.id]));
  const min = minDoorWidth(d);
  // nur frei von Möbeln (mitgewanderte Tür, slideDoors): in ihrer Breite, sonst keine
  const widths = only ? [d.width] : [d.width, ...[...DOOR_WIDTHS].filter((w) => w < d.width - EPS && w >= min - EPS).sort((a, b) => b - a)];
  let first: { t: number; width: number } | null = null;
  const tried = new Set<string>();
  for (const width of widths) {
    for (const slots of [strict, lenient]) {
      const h = width / 2;
      let best: number | null = null;
      const more: number[] = [];
      for (const [a, b] of slots) {
        if (b - a < width - EPS) continue;
        const lo = Math.ceil((a + h) * 1000) / 1000, hi = Math.floor((b - h) * 1000) / 1000;
        if (hi < lo) continue;
        const c = Math.max(lo, Math.min(hi, r3(d.t)));
        if (fit) {
          more.push(c, lo, hi);
          for (let k = 1; c - k * FIT_STEP_M >= lo - EPS || c + k * FIT_STEP_M <= hi + EPS; k++) more.push(r3(c - k * FIT_STEP_M), r3(c + k * FIT_STEP_M));
        }
        if (!sameRooms(c)) continue;
        if (best === null || Math.abs(c - d.t) < Math.abs(best - d.t) - EPS) best = c;
      }
      if (best !== null) first ??= { t: best, width };
      if (!fit) { if (first) return first; continue; }
      // Lagen frei von Möbeln: nächste zuerst
      const pool = [...slots].filter(([a, b]) => b - a >= width - EPS).map(([a, b]): [number, number] => [Math.ceil((a + h) * 1000) / 1000, Math.floor((b - h) * 1000) / 1000]);
      const ts = [...new Set(more)].filter((t) => pool.some(([lo, hi]) => t >= lo - EPS && t <= hi + EPS)).sort((x, y) => Math.abs(x - d.t) - Math.abs(y - d.t) || x - y);
      for (const t of ts) {
        const key = `${width}|${t}`;
        if (tried.has(key)) continue;
        tried.add(key);
        if (!sameRooms(t)) continue;
        const clearWidth = Math.abs(width - d.width) > EPS ? r3(width - DOOR_FRAME_M) : d.clearWidth;
        if (fit({ ...d, t, width, clearWidth })) return { t, width };
      }
    }
  }
  return only ? null : first;
}

/**
 * Türen, die nur mit ihrer Wand mitgewandert sind (die Operation hat die Wand verschoben bzw. gestreckt, nachgeführt wurde die Tür
 * nicht), und an denen erst die Bewegung der Wand einen Konflikt mit Möbeln ausgelöst hat (`triggered`, planFit.ts doorTriggered:
 * vorher keiner an dieser Tür): längs der Wand zur nächsten Lage in ihrer Breite, an der sie frei von Möbeln ist (`fit`, planFit.ts doorFit) und
 * dieselben Räume verbindet – mit Pfeilern wie beim Nachführen (placeDoor). Gibt es keine, bleibt sie (Befund wie bisher).
 * Anschlag, Aufschlag und Breite bleiben. Verändert `part`; gibt die Anpassungen zurück.
 */
export function slideDoors(part: FpModel, units: readonly FpUnit[], doorIds: readonly string[], triggered: (d: FpModelDoor) => boolean, fit: (d: FpModelDoor) => boolean, op: number): PlanAdjustment[] {
  const out: PlanAdjustment[] = [];
  for (const id of [...doorIds].sort()) {
    const d = part.doors.find((x) => x.id === id);
    if (!d || d.kind === 'freisitz' || !triggered(d)) continue;
    const r = placeDoor(part, units, d, d.rooms, fit, 'free');
    if (!r || Math.abs(r.t - d.t) <= EPS) continue;
    const t0 = d.t;
    d.t = r.t;
    out.push({ op, kind: 'door', id: d.id, change: 'moved', delta: r3(d.t - t0) });
  }
  return out;
}

/** Nassräume (Generator WET_TYPES): ihre Türen schlagen im Standard in den Raum oder nach außen, barrierefrei nur nach außen */
const WET_ROOMS: ReadonlySet<string> = new Set(['BAD', 'WC']);

/**
 * Raum, in den eine Tür statt bisher aufschlagen darf (Generator gen/detail/doors.ts resolveSwing und export/furnish.ts normDoors);
 * null = Richtung fest. Nur Innentüren mit Flügel zwischen zwei Räumen: die Wohnungseingangstür schlägt in die Wohnung, Treppenhaus-
 * und Freisitztüren bleiben, Schiebetüren haben keinen Aufschlag. Bad und WC: nach außen ja (Generator normDoors: Notfall, Stellflächen
 * im Bad), hinein nie – eine nach außen schlagende Tür hat der Generator so gewählt (barrierefrei Pflicht, sonst normDoors).
 */
export function reverseInto(part: FpModel, d: FpModelDoor): string | null {
  if (d.kind !== 'innen' || d.swing === 'sliding' || !d.swingInto) return null;
  const [r0, r1] = d.rooms;
  if (!r0 || !r1 || r0 === r1 || (d.swingInto !== r0 && d.swingInto !== r1)) return null;
  const other = d.swingInto === r0 ? r1 : r0;
  const type = (id: string): string | undefined => part.rooms.find((r) => r.id === id)?.type;
  if (!type(other) || !type(d.swingInto)) return null;
  return WET_ROOMS.has(type(other)!) ? null : other;
}

/**
 * Türen, an denen die Wand-Operation einen Konflikt mit Möbeln ausgelöst hat (`triggered`, planFit.ts doorTriggered) und die auch nach
 * dem Rücken der Möbel und längs der Wand (slideDoors) nicht frei sind: Anschlag und Aufschlag wechseln (siehe oben). `fit` liefert je
 * Tür einen frischen Prüfer (planFit.ts doorFit und swingClear); `stay`: nur an der Lage (nachgeführte Türen, planAdjust hat die Lage
 * schon gewählt); `fixed`: Türen, deren Anschlag bzw. Aufschlag der Nutzer gesetzt hat (bleiben). Verändert `part`.
 */
export function turnDoors(part: FpModel, units: readonly FpUnit[], doorIds: readonly string[], triggered: (d: FpModelDoor) => boolean, fit: () => (d: FpModelDoor) => boolean, op: number, stay: ReadonlySet<string>, fixed: ReadonlySet<string>): PlanAdjustment[] {
  const out: PlanAdjustment[] = [];
  for (const id of [...doorIds].sort()) {
    const d = part.doors.find((x) => x.id === id);
    if (!d || d.kind === 'freisitz' || d.swing === 'sliding' || fixed.has(d.id) || !triggered(d)) continue;
    const other = reverseInto(part, d);
    const flip: FpModelDoor['hinge'] = d.hinge === 'a' ? 'b' : 'a';
    const vs: Pick<FpModelDoor, 'hinge' | 'swingInto'>[] = [{ hinge: flip, swingInto: d.swingInto }];
    if (other) vs.push({ hinge: d.hinge, swingInto: other }, { hinge: flip, swingInto: other });
    let hit: { t: number; hinge: FpModelDoor['hinge']; swingInto: string | null } | null = null;
    const here = fit();
    for (const v of vs) if (here({ ...d, ...v })) { hit = { t: d.t, ...v }; break; }
    if (!hit && !stay.has(d.id)) {
      for (const v of vs) {
        const r = placeDoor(part, units, { ...d, ...v }, d.rooms, fit(), 'free');
        if (r) { hit = { t: r.t, ...v }; break; }
      }
    }
    if (!hit) continue;
    const t0 = d.t;
    if (Math.abs(hit.t - t0) > EPS) out.push({ op, kind: 'door', id: d.id, change: 'moved', delta: r3(hit.t - t0) });
    if (hit.hinge !== d.hinge) out.push({ op, kind: 'door', id: d.id, change: 'flipped' });
    if (hit.swingInto !== d.swingInto) out.push({ op, kind: 'door', id: d.id, change: 'reversed', ...(hit.swingInto ? { roomId: hit.swingInto } : {}) });
    d.t = hit.t;
    d.hinge = hit.hinge;
    d.swingInto = hit.swingInto;
  }
  return out;
}

/** freie Abschnitte für die Kanten einer Tür wie die Prüfung (TUER-AUSSERHALB/-PFEILER): Pfeiler zu Wandenden und Öffnungen, anstoßende Wände nicht überdeckt */
function doorSlots(part: FpModel, wallId: string, exclude: ReadonlySet<string>): [number, number][] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const P = OPENING_PIER_M, len = lenOf(w);
  const blocked: [number, number][] = [
    ...wallJoints(part, wallId).map((j): [number, number] => [j.lo, j.hi]),
    ...others(part, wallId, exclude).map((o): [number, number] => [o.t - o.width / 2 - P, o.t + o.width / 2 + P])
  ].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cur = P;
  const hi = len - P;
  for (const [b0, b1] of blocked) {
    if (b0 > cur) out.push([cur, Math.min(b0, hi)]);
    cur = Math.max(cur, b1);
    if (cur >= hi) break;
  }
  if (cur < hi) out.push([cur, hi]);
  return out.filter(([a, b]) => b > a + EPS);
}

/** steht eine Wand im Fenster bzw. ragt es über das Wandende (nicht nur ein zu schmaler Pfeiler)? */
function overlapsWall(part: FpModel, f: FpModelWindow): boolean {
  const w = part.walls.find((x) => x.id === f.wallId);
  if (!w) return false;
  const a = f.t - f.width / 2, b = f.t + f.width / 2;
  return a < -EPS || b > lenOf(w) + EPS || wallJoints(part, w.id).some((j) => b > j.lo + EPS && a < j.hi - EPS);
}

/** Raumabschnitte der Wand zwischen den anstoßenden Wänden: [lo, hi] (Flächen der anstoßenden Wände) */
function stretches(part: FpModel, w: FpModelWall): [number, number][] {
  const len = lenOf(w);
  const out: [number, number][] = [];
  let cur = 0;
  for (const j of wallJoints(part, w.id)) {
    if (j.lo > cur) out.push([cur, Math.min(j.lo, len)]);
    cur = Math.max(cur, j.hi);
  }
  if (cur < len) out.push([cur, len]);
  return out.filter(([a, b]) => b > a + EPS);
}

/**
 * Lage und Breite eines Fensters nach der Generatorregel (siehe oben); null, wenn es nirgends passt. Gesucht wird im Abschnitt des
 * Raums, zu dem das Fenster vor der Operation gehörte (`room0`), danach im Nachbarabschnitt, den es überdeckt, wenn dort ein Raum
 * derselben Wohnung liegt – nie über andere Öffnungen hinweg.
 */
function placeWindow(part: FpModel, units: readonly FpUnit[], f: FpModelWindow, room0: string | null): { t: number; width: number } | null {
  const w = part.walls.find((x) => x.id === f.wallId);
  if (!w) return null;
  const a = f.t - f.width / 2, b = f.t + f.width / 2;
  const ov = (s: [number, number]): number => Math.min(b, s[1]) - Math.max(a, s[0]);
  const facing = (s: [number, number]): string | null => roomOnWall(part, units, w.id, Math.max(s[0] + 0.2, Math.min(s[1] - 0.2, f.t)));
  const unitOf = (id: string | null): string | null => (id ? part.rooms.find((r) => r.id === id)?.unitId ?? null : null);
  const near = stretches(part, w).filter((s) => ov(s) > -0.5).sort((x, y) => ov(y) - ov(x) || x[0] - y[0]);
  const own = room0 ? near.filter((s) => facing(s) === room0) : near.filter((s) => f.t >= s[0] && f.t <= s[1]);
  const unit0 = unitOf(room0);
  const next = near.filter((s) => !own.includes(s) && !!unit0 && unitOf(facing(s)) === unit0);
  const order = [...(own.length ? own : room0 ? [] : near.slice(0, 1)), ...next].slice(0, 2);
  // Nachbaröffnungen begrenzen: das Fenster springt nicht über andere Fenster bzw. Türen
  const partner = windowPartner(part, f);
  const exclude = new Set(partner ? [f.id, partner.id] : [f.id]);
  const rest = others(part, w.id, exclude);
  const L = Math.max(-Infinity, ...rest.filter((o) => o.t < f.t).map((o) => o.t + o.width / 2));
  const R = Math.min(Infinity, ...rest.filter((o) => o.t >= f.t).map((o) => o.t - o.width / 2));
  // Fenstertür am Freisitz: in der Breite des Freisitzes
  const balcony = partner ? (part.balconies ?? []).find((x) => x.facadeWallId === f.wallId && Math.abs(x.t - f.t) <= x.width / 2 + 0.01) : undefined;
  const min = f.frenchDoor ? FRENCH_DOOR_MIN_M : WINDOW_WIDTHS[0];
  const widths = [f.width, ...[...WINDOW_WIDTHS].filter((x) => x < f.width - EPS && x >= min - EPS).sort((x, y) => y - x)];
  // erst der eigene Abschnitt (nach der Regel, dann mit den Pfeilern des Editors), dann der Nachbarabschnitt
  for (const s of order) {
    let within: [number, number] = [Math.max(s[0], L), Math.min(s[1], R)];
    if (balcony) within = [Math.max(within[0], balcony.t - balcony.width / 2), Math.min(within[1], balcony.t + balcony.width / 2)];
    if (within[1] - within[0] < min - EPS) continue;
    for (const relaxed of [false, true]) {
      const slots = windowSlots(part, w.id, exclude, { within, relaxed });
      // Breite vor Raster: die eigene Breite auf dem Achs-, dann auf dem Feinraster, erst danach schmaler (mehr Licht vor Achse)
      for (const width of widths) {
        for (const step of [WINDOW_AXIS_M, WINDOW_FINE_M]) {
          const c = gridCenter(slots, width, f.t, windowGridOrigin(part, w.id, step, exclude), step);
          if (c !== null) return { t: c, width };
        }
      }
    }
  }
  return null;
}

/** Wand mit Fenstern bzw. Freisitz: keine Brandwand bzw. Fassade ohne Fenster (planGraphOps.ts isFirewall) */
const hasOpenings = (part: FpModel, w: FpModelWall): boolean =>
  [...part.windows, ...part.doors, ...(part.openings ?? [])].some((o) => o.wallId === w.id) || part.balconies.some((b) => b.facadeWallId === w.id);

/**
 * Fenster für einen Aufenthaltsraum ergänzen (Generator placeWindows): auf seinen Fassadenabschnitten (Außenwände mit Öffnungen –
 * nie Brandwände), längster Abschnitt zuerst, Mitten auf dem Achsraster nahe der Abschnittsmitte, Okta-Breite nach Bedarf bis zum
 * Zielwert; reicht das nicht für 1/8, auch auf dem Feinraster. Brüstung wie die übrigen Fenster der Wand (sonst 0,90 m).
 */
function addWindows(part: FpModel, parts: readonly FpModel[], units: readonly FpUnit[], roomId: string): FpModelWindow[] {
  const added: FpModelWindow[] = [];
  const dl = roomDaylight(part, roomId);
  const goal = WINDOW_TARGET * dl.areaM2, law = WINDOW_RATIO * dl.areaM2;
  let achieved = dl.windowM2;
  const runs: { w: FpModelWall; s: [number, number] }[] = [];
  for (const w of part.walls) {
    // Fensterwand (Außenwand bzw. Wand zur Galerie, nie ohne Fenster), Schlafraum nicht zur Galerie (planFacade.ts)
    if (!windowAllowed(part, w, roomId) || !hasOpenings(part, w)) continue;
    for (const s of stretches(part, w)) {
      if (s[1] - s[0] < WINDOW_WIDTHS[0] + 2 * WINDOW_PIER_M) continue;
      if (roomOnWall(part, units, w.id, (s[0] + s[1]) / 2) !== roomId) continue;
      runs.push({ w, s });
    }
  }
  runs.sort((x, y) => (y.s[1] - y.s[0]) - (x.s[1] - x.s[0]) || (x.w.id < y.w.id ? -1 : x.w.id > y.w.id ? 1 : 0) || x.s[0] - y.s[0]);
  const taken = new Set(parts.flatMap((p) => [...p.walls, ...p.doors, ...p.windows, ...(p.openings ?? []), ...p.furniture, ...p.rooms].map((x) => x.id)));
  const nextId = (): string => { for (let k = 1; ; k++) { const id = k === 1 ? `${roomId}~f` : `${roomId}~f${k}`; if (!taken.has(id)) { taken.add(id); return id; } } };
  // fast am Ziel: 1/8 erreicht, zum Zielwert fehlt weniger als LIGHT_SLACK der Zielfläche (nur nach einem ergänzten Fenster)
  const close = (): boolean => added.length > 0 && achieved >= law - EPS && goal - achieved < LIGHT_SLACK * goal;
  /** Lage, Raster und Pfeilerregel der ergänzten Fenster (für die Verbreiterung) */
  const how = new Map<FpModelWindow, { s: [number, number]; step: number; origin: number; relaxed: boolean }>();
  // Achsraster bis zum Zielwert; Feinraster bis 1/8; zuletzt mit den Pfeilern des Editors bis 1/8 (gesetzlich)
  for (const [step, target, relaxed] of [[WINDOW_AXIS_M, goal, false], [WINDOW_FINE_M, law, false], [WINDOW_FINE_M, law, true]] as const) {
    for (const { w, s } of runs) {
      if (achieved >= target - EPS || close()) break;
      const plain = part.windows.filter((x) => x.wallId === w.id && !x.frenchDoor);
      const sill = facadeSill(w, plain.length ? mode(plain.map((x) => x.sill)) : WINDOW_SILL_M);
      const head = plain.length ? mode(plain.map((x) => r3(x.sill + x.height))) : WINDOW_HEAD_M;
      const h = r3(head - sill);
      if (!(h > 0)) continue;
      const mid = (s[0] + s[1]) / 2;
      const origin = windowGridOrigin(part, w.id, WINDOW_AXIS_M) % step;
      let count = part.windows.filter((x) => x.wallId === w.id && x.t >= s[0] && x.t <= s[1]).length;
      while (achieved < target - EPS && !close() && count < WINDOWS_PER_STRETCH) {
        const slots = windowSlots(part, w.id, new Set(), { within: s, relaxed });
        // Lagen auf dem Raster, nächste zur Abschnittsmitte zuerst; Breite nach Bedarf (pickWidth), höchstens was dort passt
        let best: { t: number; width: number } | null = null;
        for (const [a, b] of slots) {
          for (let k = Math.ceil((a + WINDOW_WIDTHS[0] / 2 - origin) / step - 1e-6); origin + k * step <= b - WINDOW_WIDTHS[0] / 2 + 1e-6; k++) {
            const c = r3(origin + k * step);
            const width = pickWindowWidth((target - achieved) / h, 2 * Math.min(c - a, b - c));
            if (width === null) continue;
            if (!best || Math.abs(c - mid) < Math.abs(best.t - mid) - EPS) best = { t: c, width };
          }
        }
        if (!best) break;
        const f: FpModelWindow = { id: nextId(), wallId: w.id, t: best.t, width: best.width, height: h, sill, roomId, frenchDoor: false };
        part.windows.push(f);
        added.push(f);
        how.set(f, { s, step, origin, relaxed });
        achieved += f.width * f.height;
        count++;
      }
    }
  }
  // fast am Ziel: das zuletzt ergänzte Fenster eine Okta-Stufe breiter, falls es auf seinem Raster im Abschnitt Platz hat (nächste
  // Lage zur bisherigen zuerst)
  const last = added[added.length - 1];
  const wider = last ? WINDOW_WIDTHS.find((x) => x > last.width + EPS) : undefined;
  if (last && wider !== undefined && achieved < goal - EPS && close()) {
    const m = how.get(last)!;
    let best: number | null = null;
    for (const [a, b] of windowSlots(part, last.wallId, new Set([last.id]), { within: m.s, relaxed: m.relaxed })) {
      for (let k = Math.ceil((a + wider / 2 - m.origin) / m.step - 1e-6); m.origin + k * m.step <= b - wider / 2 + 1e-6; k++) {
        const c = r3(m.origin + k * m.step);
        if (best === null || Math.abs(c - last.t) < Math.abs(best - last.t) - EPS) best = c;
      }
    }
    if (best !== null) { last.t = best; last.width = wider; }
  }
  return added;
}

/** häufigster Wert (bei Gleichstand der kleinste) */
function mode(xs: readonly number[]): number {
  const c = new Map<number, number>();
  for (const x of xs) c.set(r3(x), (c.get(r3(x)) ?? 0) + 1);
  let best = xs[0]!, bc = 0;
  for (const [x, n] of [...c.entries()].sort((a, b) => a[0] - b[0])) if (n > bc) { bc = n; best = x; }
  return best;
}
