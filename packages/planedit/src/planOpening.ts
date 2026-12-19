// Fenster und Türen im Grundriss-Editor (Dok. 52 §2.2): Operationen window.* sowie door.set und door.rehost, freie Lagen auf einer
// Wand und die zugehörigen schnellen Prüfungen (Pfeiler, Belichtung der Aufenthaltsräume).
//
// Reine Funktionen ohne Zustand und ohne DOM, wie planEdit.ts. Von dort aus eingehängt: applyPlanOps ruft applyOpeningOp,
// checkPlanEdit ruft checkOpenings, compactOps ruft mergeOpeningOps. Lagen t in m ab dem Anfang a der Wandachse.

import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelDoor, type FpModelPt, type FpModelWall, type FpModelWindow, type FpUnit, type PtM } from './floorPlanDto.js';
import type { PlanOp } from './planEditTypes.js';
import { dtoRoomAt, inRing } from './planWall.js';
import { facadeSill, isGalleryWall, sillAllowed, windowAllowed, windowWall } from './planFacade.js';
import { faceAt, faceContains, graphAndFaces, type Face } from './planGraph/faces.js';

/** kleinster Pfeiler zwischen zwei Öffnungen bzw. zu einer anstoßenden Wand (wie MIN_PIER_M in planEdit.ts) */
export const OPENING_PIER_M = 0.115;
/** Raster und Grenzen der Fensterbreite (Rohbaumaß) */
export const WINDOW_GRID_M = 0.25;
export const WINDOW_MIN_M = 0.5;
export const WINDOW_MAX_M = 4;
/** Breite eines neuen Fensters */
export const NEW_WINDOW_M = 1.0;
/** Brüstung eines neuen Fensters und Sturzhöhe (wie der Generator: 0,90 + 1,385 = 0 + 2,285 m) */
export const WINDOW_SILL_M = 0.9;
export const WINDOW_HEAD_M = 2.285;
/** größte Brüstung: darüber bliebe kein sinnvolles Fenster (lichte Höhe mindestens 0,5 m) */
export const WINDOW_MIN_HEIGHT_M = 0.5;
/** Türbreiten (Rohbaurichtmaße DIN 18100) und Abzug Rohbau → lichte Breite (Zarge) */
export const DOOR_WIDTHS = [0.76, 0.885, 1.01, 1.135] as const;
export const DOOR_FRAME_M = 0.075;
/**
 * Belichtung: Rohbaumaß der Fenster ≥ 1/8 der Netto-Grundfläche (§ 47 Abs. 2 MBO; gleich in allen Landesprofilen des Generators,
 * packages/floorplan/src/data/state-profiles.json, windowAreaRatio). Die Server-Prüfung rechnet mit dem Landesprofil des Standorts.
 */
export const WINDOW_RATIO = 0.125;
/** Aufenthaltsräume (rules.json habitable; die Küche zählt nicht, sie darf mit Lüftung fensterlos sein) */
export const HABITABLE = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER']);

export type OpeningOp = Extract<PlanOp, { op: 'window.move' | 'window.resize' | 'window.add' | 'window.remove' | 'window.set' | 'door.set' | 'door.rehost' }>;
const OPENING_OPS = new Set(['window.move', 'window.resize', 'window.add', 'window.remove', 'window.set', 'door.set', 'door.rehost']);
export const isOpeningOp = (op: PlanOp): op is OpeningOp => OPENING_OPS.has(op.op);

export type OpeningIssueCode = 'FENSTER-PFEILER' | 'FENSTER-AUSSERHALB' | 'RAUM-FENSTER' | 'RAUM-BELICHTUNG';

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const EPS = 1e-6;

interface Axis { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Axis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
const wallLen = (w: FpModelWall): number => axisOf(w).len;
const isSolid = (w: FpModelWall): boolean => w.thickness > 0 && w.kind !== 'virtuell' && w.kind !== 'schacht';

/** Fensterbreite aufs Raster und in die Grenzen */
export const snapWindowWidth = (w: number): number => r3(Math.min(WINDOW_MAX_M, Math.max(WINDOW_MIN_M, Math.round(w / WINDOW_GRID_M) * WINDOW_GRID_M)));
/** nächste Katalogbreite einer Tür */
export const snapDoorWidth = (w: number): number => DOOR_WIDTHS.reduce((b, x) => (Math.abs(x - w) < Math.abs(b - w) ? x : b), DOOR_WIDTHS[0] as number);

/** Anschluss einer anderen Wand: Lagebereich ihrer Stärke [lo, hi] und ihrer Achse `at` auf der Wand, die Wand und ihr anderes Ende */
export interface WallJoint { lo: number; hi: number; at: number; wall: FpModelWall; far: FpModelPt }

/** Anstoßende Wände mit Achslage (wallObstacles), nach `lo` sortiert */
export function wallJoints(part: FpModel, wallId: string): WallJoint[] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const ax = axisOf(w);
  if (!(ax.len > 0)) return [];
  const out: WallJoint[] = [];
  for (const o of part.walls) {
    if (o.id === w.id || !isSolid(o)) continue;
    const oa = axisOf(o);
    if (!(oa.len > 0)) continue;
    const sin = Math.abs(ax.ex * oa.ey - ax.ey * oa.ex);
    if (sin < 0.2) continue; // parallel bzw. Fortsetzung
    for (const [p, q] of [[o.a, o.b], [o.b, o.a]] as const) {
      const dx = p[0] - w.a[0], dy = p[1] - w.a[1];
      const t = dx * ax.ex + dy * ax.ey;
      const off = Math.abs(-dx * ax.ey + dy * ax.ex);
      if (off > w.thickness / 2 + 0.03 || t < -0.05 || t > ax.len + 0.05) continue;
      const h = o.thickness / 2 / sin;
      out.push({ lo: t - h, hi: t + h, at: t, wall: o, far: q });
    }
  }
  return out.sort((a, b) => a.lo - b.lo);
}

/**
 * Anstoßende Wände: andere (nicht parallele) Wände, deren Achsende auf der Wand liegt – als Lagebereich [t0, t1] ihrer Stärke.
 * An ihnen endet der Raum auf dieser Wand; Öffnungen dürfen nicht hinter sie rutschen.
 */
export function wallObstacles(part: FpModel, wallId: string): [number, number][] {
  return wallJoints(part, wallId).map((j): [number, number] => [j.lo, j.hi]);
}

/**
 * Kanten eingezogener Loggien auf der Wand (Fassadenwerkzeug): ihre Seitenwände in der Stärke der Fassadenwand, außerhalb der
 * Loggiabreite, als Lagebereich [t0, t1] mit Achse. Eine Öffnung liegt ganz in der Loggia (an ihrer Rückwand) oder ganz daneben –
 * nie über ihrer Kante (Nutzer 13.12.: Fenster und Loggia dürfen sich nicht überlagern).
 */
export function recessEdges(part: FpModel, wallId: string): { lo: number; hi: number; at: number }[] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const d = w.thickness;
  const out: { lo: number; hi: number; at: number }[] = [];
  for (const b of part.balconies ?? []) {
    if (b.kind !== 'loggia' || b.recess !== true || b.facadeWallId !== wallId) continue;
    const l0 = b.t - b.width / 2, l1 = b.t + b.width / 2;
    out.push({ lo: l0 - d, hi: l0, at: l0 - d / 2 }, { lo: l1, hi: l1 + d, at: l1 + d / 2 });
  }
  return out;
}

/** Öffnungen auf der Wand (Türen, Fenster, Wandöffnungen) außer `exclude`, als [Kennung, Mitte, Breite] */
function openingsOn(part: FpModel, wallId: string, exclude: ReadonlySet<string>): { id: string; t: number; width: number }[] {
  return [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((o) => o.wallId === wallId && !exclude.has(o.id)).map((o) => ({ id: o.id, t: o.t, width: o.width }));
}

/**
 * Freie Abschnitte der Wand für die Kanten einer Öffnung: [lo, hi] mit Pfeiler zu den Wandenden, zu anstoßenden Wänden und zu den
 * anderen Öffnungen; optional innerhalb `within`.
 */
export function freeSlots(part: FpModel, wallId: string, exclude: ReadonlySet<string>, within?: [number, number]): [number, number][] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const len = wallLen(w);
  const P = OPENING_PIER_M;
  let lo = P, hi = len - P;
  if (within) { lo = Math.max(lo, within[0]); hi = Math.min(hi, within[1]); }
  const blocked: [number, number][] = [
    ...wallObstacles(part, wallId).map(([a, b]): [number, number] => [a - P, b + P]),
    ...recessEdges(part, wallId).map((e): [number, number] => [e.lo - P, e.hi + P]),
    ...openingsOn(part, wallId, exclude).map((o): [number, number] => [o.t - o.width / 2 - P, o.t + o.width / 2 + P])
  ].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cur = lo;
  for (const [b0, b1] of blocked) {
    if (b0 > cur) out.push([cur, Math.min(b0, hi)]);
    cur = Math.max(cur, b1);
    if (cur >= hi) break;
  }
  if (cur < hi) out.push([cur, hi]);
  return out.filter(([a, b]) => b > a + EPS);
}

/** zulässige Mitte einer Öffnung der Breite `width`, möglichst nah an `t`; null, wenn sie nirgends passt */
export function clampOpeningT(part: FpModel, wallId: string, width: number, t: number, exclude: ReadonlySet<string>, within?: [number, number]): number | null {
  const h = width / 2;
  let best: number | null = null, bd = Infinity, seg: [number, number] = [0, 0];
  for (const [a, b] of freeSlots(part, wallId, exclude, within)) {
    if (b - a < width - EPS) continue;
    const c = Math.max(a + h, Math.min(b - h, t));
    if (Math.abs(c - t) < bd) { bd = Math.abs(c - t); best = c; seg = [a + h, b - h]; }
  }
  if (best === null) return null;
  // auf Millimeter runden, am Rand nach innen (wie clampDoorT)
  const r = r3(best);
  if (r > seg[1]) return Math.floor(seg[1] * 1000) / 1000;
  if (r < seg[0]) return Math.ceil(seg[0] * 1000) / 1000;
  return r;
}

/** Abschnitt der Wand zwischen den anstoßenden Wänden, in dem `t` liegt (ein Raum auf einer langen Außenwand) */
export function wallStretch(part: FpModel, wallId: string, t: number): [number, number] | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  let lo = 0, hi = wallLen(w);
  for (const [a, b] of wallObstacles(part, wallId)) {
    if (b <= t) lo = Math.max(lo, b);
    else if (a >= t) hi = Math.min(hi, a);
    else return null; // t liegt in einer anstoßenden Wand
  }
  return [lo, hi];
}

/** Freisitztür, die deckungsgleich mit einer Fenstertür sitzt (Balkonzugang): sie wandert mit dem Fenster */
export function windowPartner(part: FpModel, f: FpModelWindow): FpModelDoor | null {
  if (!f.frenchDoor) return null;
  return part.doors.find((d) => d.kind === 'freisitz' && d.wallId === f.wallId && Math.abs(d.t - f.t) < 0.02) ?? null;
}

/** Bereich, in dem ein Fenster liegen darf: Raumabschnitt der Wand, bei einer Balkontür zusätzlich die Breite des Freisitzes */
export function windowRange(part: FpModel, f: FpModelWindow): [number, number] | null {
  const s = wallStretch(part, f.wallId, f.t);
  if (!s) return null;
  if (!windowPartner(part, f)) return s;
  const b = (part.balconies ?? []).find((x) => x.facadeWallId === f.wallId && Math.abs(x.t - f.t) <= x.width / 2);
  return b ? [Math.max(s[0], b.t - b.width / 2), Math.min(s[1], b.t + b.width / 2)] : s;
}

const selfIds = (part: FpModel, f: FpModelWindow): Set<string> => {
  const p = windowPartner(part, f);
  return new Set(p ? [f.id, p.id] : [f.id]);
};
/** Mitte eines Fensters beim Ziehen bzw. bei neuer Breite: im Raumabschnitt, mit Pfeilern; null, wenn es dort nicht passt */
export function clampWindowT(part: FpModel, f: FpModelWindow, t: number, width = f.width): number | null {
  const range = windowRange(part, f);
  return range ? clampOpeningT(part, f.wallId, width, t, selfIds(part, f), range) : null;
}

/** Modellraum auf einer Seite der Wand bei Lage t (über die Raumpolygone der Variante), nur Räume einer Wohnung */
export function roomBeside(part: FpModel, units: readonly FpUnit[], wallId: string, t: number, side: 1 | -1): string | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const hit = dtoRoomAt(units, part.frame, fpWallPoint(w, t, side * (w.thickness / 2 + 0.15)));
  if (!hit) return null;
  const poly = units[hit.ui]!.rooms[hit.ri]!.polygon;
  return part.rooms.find((r) => r.unitId && inRing(fpModelToBuilding(part.frame, r.at), poly))?.id ?? null;
}
/** Raum an der Innenseite einer Außenwand bei Lage t */
export const roomOnWall = (part: FpModel, units: readonly FpUnit[], wallId: string, t: number): string | null =>
  roomBeside(part, units, wallId, t, 1) ?? roomBeside(part, units, wallId, t, -1);

/**
 * Lage für ein neues Fenster in einer Außenwand des Raums, möglichst nah an `near` (Modellrahmen; sonst Schildpunkt des Raums):
 * Wand, Mitte und Breite; null ohne Platz. Zuerst nach der Generatorregel (Okta-Breite ab `width`, Mitte auf dem Raster der Wand,
 * Pfeiler 0,36 m bzw. 0,49 m an Außenecken; nicht in Wänden ohne Öffnungen – Brandwand), sonst wie bisher (Raster 0,25 m bis
 * WINDOW_MIN_M, Pfeiler OPENING_PIER_M). Fassaden (planFacade.ts): nie in Wänden ohne Fenster, Schlafräume nicht zur Galerie; die
 * Wand zur Galerie trägt Fenster der übrigen Räume.
 */
export function placeNewWindow(part: FpModel, units: readonly FpUnit[], roomId: string, near?: FpModelPt | null, width = NEW_WINDOW_M): { wallId: string; t: number; width: number } | null {
  const room = part.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const q = near ?? room.at;
  let best: { wallId: string; t: number; width: number; d: number } | null = null;
  let rule: { wallId: string; t: number; width: number; d: number } | null = null;
  const okta = [...WINDOW_WIDTHS].filter((w) => w <= Math.max(width, WINDOW_WIDTHS[0]) + 0.05).sort((a, b) => b - a);
  for (const w of part.walls) {
    if (!windowAllowed(part, w, roomId)) continue;
    const ax = axisOf(w);
    if (!(ax.len > 0)) continue;
    const tq = Math.max(0, Math.min(ax.len, (q[0] - w.a[0]) * ax.ex + (q[1] - w.a[1]) * ax.ey));
    const open = [...part.windows, ...part.doors, ...(part.openings ?? [])].some((o) => o.wallId === w.id) || part.balconies.some((b) => b.facadeWallId === w.id);
    // Raumabschnitte der Wand zwischen den anstoßenden Wänden, die zu diesem Raum gehören
    const cuts = [0, ...wallObstacles(part, w.id).flat(), ax.len].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const s: [number, number] = [cuts[i]!, cuts[i + 1]!];
      if (s[1] - s[0] < WINDOW_MIN_M + 2 * OPENING_PIER_M || roomOnWall(part, units, w.id, (s[0] + s[1]) / 2) !== roomId) continue;
      const dist = (t: number): number => { const p = fpWallPoint(w, t); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
      // Generatorregel
      if (open) {
        const slots = windowSlots(part, w.id, new Set(), { within: s });
        found: for (const wd of okta) {
          for (const step of [WINDOW_AXIS_M, WINDOW_FINE_M]) {
            const t = gridCenter(slots, wd, tq, windowGridOrigin(part, w.id, step), step);
            if (t === null) continue;
            const d = dist(t);
            if (!rule || d < rule.d - EPS) rule = { wallId: w.id, t, width: wd, d };
            break found;
          }
        }
      }
      // bisher: Raster 0,25 m, Pfeiler des Editors
      for (let wd = snapWindowWidth(width); wd >= WINDOW_MIN_M - EPS; wd = r3(wd - WINDOW_GRID_M)) {
        const t = clampOpeningT(part, w.id, wd, tq, new Set(), s);
        if (t === null) continue;
        const d = dist(t);
        if (!best || d < best.d - EPS) best = { wallId: w.id, t, width: wd, d };
        break;
      }
    }
  }
  const pick = rule ?? best;
  return pick ? { wallId: pick.wallId, t: pick.t, width: pick.width } : null;
}

/** Innenwände, auf die eine Innentür umziehen darf: sie trennen einen der beiden Räume der Tür von einem anderen Raum */
export function rehostWalls(part: FpModel, d: FpModelDoor): FpModelWall[] {
  if (d.kind === 'wohnungseingang') return entranceWalls(part, d).map((x) => x.w);
  if (d.kind !== 'innen') return [];
  const rooms = new Set(d.rooms.filter((r): r is string => !!r));
  return part.walls.filter((w) => w.id !== d.wallId && w.kind === 'innen' && w.thickness > 0 && !!w.roomLeft && !!w.roomRight && w.roomLeft !== w.roomRight && (rooms.has(w.roomLeft) || rooms.has(w.roomRight)));
}

/**
 * Wohnungstür auf eine andere Wand (Nutzer 26.11.2026: Tür von der Treppenhauswand auf die senkrechte Wand, um das Flurende anders
 * zu nutzen): Wände, die den Raum hinter der Tür (Diele) vom Treppenhaus trennen – Kern- oder Trennwand an der Fläche der Diele,
 * auf der anderen Seite kein Raum einer Wohnung. Modellwände des Kerns führen keine Räume; die Seiten kommen aus dem Wandgraphen.
 * `span`: Strecke auf der Wand, an der die Diele liegt (Tür muss ganz darin stehen).
 */
interface EntranceWall { w: FpModelWall; span: [number, number]; unitRoom: string; other: string | null }
const ENTRANCE_KINDS: ReadonlySet<string> = new Set(['kern', 'trenn']);
const entranceCache = new WeakMap<FpModel, Map<string, EntranceWall[]>>();
export function entranceWalls(part: FpModel, d: FpModelDoor): EntranceWall[] {
  if (d.kind !== 'wohnungseingang') return [];
  let byDoor = entranceCache.get(part);
  const hit = byDoor?.get(`${d.id}|${d.wallId}|${d.t}`);
  if (hit) return hit;
  const unitRoom = d.rooms.find((r) => !!r && !!part.rooms.find((x) => x.id === r)?.unitId) ?? null;
  const room = unitRoom ? part.rooms.find((x) => x.id === unitRoom) : null;
  const out: EntranceWall[] = [];
  if (room) {
    const { faces } = graphAndFaces(part.walls as never);
    const face = faceAt(faces, room.at as never);
    const unitFaces: Face[] = part.rooms.filter((r) => r.unitId).map((r) => faceAt(faces, r.at as never)).filter((f): f is Face => !!f);
    const other = d.rooms.find((r) => r !== unitRoom) ?? null;
    // Treppenhaus-Seite: die Fläche des Podests (Modellraum), sonst jede Fläche ohne Wohnungsraum
    const otherRoom = other ? part.rooms.find((x) => x.id === other) : null;
    const otherFace = otherRoom ? faceAt(faces, otherRoom.at as never) : null;
    const stairSide = (q: never): boolean => (otherFace ? faceContains(otherFace, q) : !unitFaces.some((f) => faceContains(f, q)));
    if (face) {
      for (const w of part.walls) {
        if (w.id === d.wallId || !ENTRANCE_KINDS.has(w.kind) || !(w.thickness > 0)) continue;
        const ax = axisOf(w);
        if (!(ax.len > 0)) continue;
        const off = w.thickness / 2 + 0.1;
        const nx = -ax.ey, ny = ax.ex;
        // Abschnitte der Wand mit der Diele auf einer und ohne Wohnungsraum auf der anderen Seite (Raster 5 cm)
        let lo: number | null = null, best: [number, number] | null = null;
        const step = 0.05;
        for (let t = step / 2; t <= ax.len; t += step) {
          const P = [w.a[0] + ax.ex * t, w.a[1] + ax.ey * t];
          const L = [P[0]! + nx * off, P[1]! + ny * off] as never, R = [P[0]! - nx * off, P[1]! - ny * off] as never;
          const ok = (faceContains(face, L) && stairSide(R)) || (faceContains(face, R) && stairSide(L));
          if (ok) { if (lo === null) lo = t - step / 2; }
          else if (lo !== null) { const sp: [number, number] = [lo, t - step / 2]; if (!best || sp[1] - sp[0] > best[1] - best[0]) best = sp; lo = null; }
        }
        if (lo !== null) { const sp: [number, number] = [lo, ax.len]; if (!best || sp[1] - sp[0] > best[1] - best[0]) best = sp; }
        if (best && best[1] - best[0] >= d.width) out.push({ w, span: best, unitRoom: unitRoom!, other });
      }
    }
  }
  if (!byDoor) { byDoor = new Map(); entranceCache.set(part, byDoor); }
  byDoor.set(`${d.id}|${d.wallId}|${d.t}`, out);
  return out;
}

/**
 * Tür beim Ziehen auf eine andere Wand: nächste zulässige Wand im Abstand `reach` vom Zeiger `q` (Modellrahmen), mit gültiger
 * Lage; null, wenn keine in Reichweite ist oder die Tür dort nicht passt.
 */
export function rehostTarget(part: FpModel, d: FpModelDoor, q: FpModelPt, reach = 0.4): { wallId: string; t: number } | null {
  let best: { wallId: string; t: number; dist: number } | null = null;
  for (const w of rehostWalls(part, d)) {
    const ax = axisOf(w);
    if (!(ax.len > 0)) continue;
    const dx = q[0] - w.a[0], dy = q[1] - w.a[1];
    const t = dx * ax.ex + dy * ax.ey;
    if (t < 0 || t > ax.len) continue;
    const dist = Math.abs(-dx * ax.ey + dy * ax.ex) - w.thickness / 2;
    if (dist > reach || (best && dist >= best.dist)) continue;
    const span = d.kind === 'wohnungseingang' ? entranceWalls(part, d).find((x) => x.w.id === w.id)?.span : undefined;
    const tt = span ? Math.min(Math.max(t, span[0] + d.width / 2), span[1] - d.width / 2) : t;
    const c = clampOpeningT(part, w.id, d.width, tt, new Set([d.id]));
    if (c !== null && (!span || (c - d.width / 2 >= span[0] - 1e-6 && c + d.width / 2 <= span[1] + 1e-6))) best = { wallId: w.id, t: c, dist };
  }
  return best ? { wallId: best.wallId, t: best.t } : null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Tür frei auf eine Wand setzen (Nutzer 19.12.2026: „Türen sollten auch über Eck und über Wände hinaus verschoben werden können“):
// über eine anstoßende Wand hinweg in den nächsten Abschnitt derselben Wand oder um die Ecke auf eine andere Wand. Die Räume
// beiderseits kommen aus dem Wandgraphen (Wände sind an T-Stößen nicht geteilt, roomLeft/roomRight gelten für die ganze Wand).

interface RoomFace { id: string; unitId: string | null; face: Face }
const roomFaceCache = new WeakMap<readonly FpModelWall[], RoomFace[]>();
/** Flächen der Modellräume; `cache` nur für unveränderliche Teilstücke (Oberfläche), nicht in applyPlanOps */
function roomFacesOf(part: FpModel, cache: boolean): RoomFace[] {
  const hit = cache ? roomFaceCache.get(part.walls) : undefined;
  if (hit) return hit;
  const { faces } = graphAndFaces(part.walls as never);
  const out: RoomFace[] = [];
  for (const r of part.rooms) {
    const f = faceAt(faces, r.at as never);
    if (f) out.push({ id: r.id, unitId: r.unitId ?? null, face: f });
  }
  if (cache) roomFaceCache.set(part.walls, out);
  return out;
}

/** Wandarten, in denen eine Tür der Art sitzen darf */
const doorWallKinds = (d: FpModelDoor): ReadonlySet<string> | null => (d.kind === 'innen' ? new Set(['innen']) : d.kind === 'wohnungseingang' ? ENTRANCE_KINDS : null);
/** Wohnung der Tür (über ihre Räume) */
const doorUnit = (part: FpModel, d: FpModelDoor): string | null => {
  for (const r of d.rooms) { const u = r ? part.rooms.find((x) => x.id === r)?.unitId : null; if (u) return u; }
  return null;
};

/**
 * Darf die Tür mit Mitte `t` auf der Wand sitzen? Ganz in einem freien Abschnitt (Pfeiler zu den Wandenden und Öffnungen, keine
 * anstoßende Wand im Türblatt) und zwischen den richtigen Räumen: Innentür zwischen zwei Räumen ihrer Wohnung, Wohnungstür zwischen
 * einem Raum ihrer Wohnung und dem Treppenhaus. Ergebnis: Räume links und rechts der Wandachse, sonst null.
 */
export function doorHostAt(part: FpModel, d: FpModelDoor, wallId: string, t: number, cache = false): { rooms: [string | null, string | null] } | null {
  const w = part.walls.find((x) => x.id === wallId);
  const kinds = doorWallKinds(d);
  if (!w || !kinds || !kinds.has(w.kind) || !(w.thickness > 0)) return null;
  const ax = axisOf(w);
  if (!(ax.len > 0)) return null;
  const h = d.width / 2, P = OPENING_PIER_M;
  if (t - h < P - 1e-6 || t + h > ax.len - P + 1e-6) return null;
  // anstoßende Wände auch an den Wandenden (wie checkOpenings beim Umsetzen)
  for (const j of wallJoints(part, wallId)) if (t + h > j.lo + 1e-4 && t - h < j.hi - 1e-4) return null;
  for (const o of openingsOn(part, wallId, new Set([d.id]))) if (Math.abs(o.t - t) < (o.width + d.width) / 2 + P - 1e-6) return null;
  const unit = doorUnit(part, d);
  if (!unit) return null;
  const faces = roomFacesOf(part, cache);
  const off = w.thickness / 2 + 0.1;
  const nx = -ax.ey, ny = ax.ex;
  // Raum je Seite an Mitte und beiden Kanten: das Türblatt liegt ganz an einem Raum
  const side = (s: 1 | -1): string | null | undefined => {
    let id: string | null | undefined;
    for (const tt of [t, t - h + 0.05, t + h - 0.05]) {
      const q = [w.a[0] + ax.ex * tt + s * nx * off, w.a[1] + ax.ey * tt + s * ny * off] as never;
      const hit = faces.find((f) => faceContains(f.face, q))?.id ?? null;
      if (id === undefined) id = hit;
      else if (id !== hit) return undefined;
    }
    return id;
  };
  const L = side(1), R = side(-1);
  if (L === undefined || R === undefined) return null;
  const unitOf = (id: string | null): string | null => (id ? faces.find((f) => f.id === id)?.unitId ?? null : null);
  if (d.kind === 'innen') {
    if (!L || !R || L === R || unitOf(L) !== unit || unitOf(R) !== unit) return null;
  } else {
    const mine = (id: string | null) => unitOf(id) === unit;
    // Treppenhausseite: kein Raum einer Wohnung
    if (!((mine(L) && !unitOf(R)) || (mine(R) && !unitOf(L)))) return null;
  }
  return { rooms: [L, R] };
}

/**
 * Ziel beim Ziehen einer Tür über Ecken und Wände hinaus: die zulässige Lage (Wand, Mitte) nächst dem Zeiger `q` auf einer Wand
 * im Abstand `reach`, auch auf der eigenen Wand hinter einer anstoßenden Wand; null ohne Ziel.
 */
export function doorDragTarget(part: FpModel, d: FpModelDoor, q: FpModelPt, reach = 0.6): { wallId: string; t: number; dist: number } | null {
  const kinds = doorWallKinds(d);
  if (!kinds) return null;
  let best: { wallId: string; t: number; dist: number } | null = null;
  const h = d.width / 2;
  for (const w of part.walls) {
    if (!kinds.has(w.kind) || !(w.thickness > 0)) continue;
    const ax = axisOf(w);
    if (!(ax.len > d.width)) continue;
    const dx = q[0] - w.a[0], dy = q[1] - w.a[1];
    const tq = dx * ax.ex + dy * ax.ey;
    const off = Math.abs(-dx * ax.ey + dy * ax.ex);
    if (tq < -reach || tq > ax.len + reach || off > w.thickness / 2 + reach) continue;
    // freie Abschnitte der Wand (anstoßende Wände auch an den Enden, ohne Pfeiler, wie die Prüfung), Mitte so nah am Zeiger wie möglich
    const len = ax.len, P = OPENING_PIER_M;
    const cuts: [number, number][] = [
      ...wallJoints(part, w.id).map((j): [number, number] => [j.lo, j.hi]),
      ...openingsOn(part, w.id, new Set([d.id])).map((o): [number, number] => [o.t - o.width / 2 - P, o.t + o.width / 2 + P])
    ].sort((a, b) => a[0] - b[0]);
    let cur = P;
    const segs: [number, number][] = [];
    for (const [a, b] of cuts) { if (a > cur) segs.push([cur, Math.min(a, len - P)]); cur = Math.max(cur, b); }
    if (cur < len - P) segs.push([cur, len - P]);
    for (const [a, b] of segs) {
      if (b - a < d.width - 1e-6) continue;
      const t = r3(Math.max(a + h, Math.min(b - h, tq)));
      const tt = t - h < a - 1e-6 ? Math.ceil((a + h) * 1000) / 1000 : t + h > b + 1e-6 ? Math.floor((b - h) * 1000) / 1000 : t;
      const px = w.a[0] + ax.ex * tt, py = w.a[1] + ax.ey * tt;
      const dist = Math.hypot(q[0] - px, q[1] - py);
      if (dist > reach + w.thickness / 2 + h || (best && dist >= best.dist)) continue;
      if (w.id === d.wallId && Math.abs(tt - d.t) < 0.0005) continue;
      if (!doorHostAt(part, d, w.id, tt, true)) continue;
      best = { wallId: w.id, t: tt, dist };
    }
  }
  return best;
}

/** Pfeiler links (zum Anfang a) und rechts einer Öffnung: lichter Abstand zur nächsten Öffnung, anstoßenden Wand bzw. zum Wandende */
export function openingPiers(part: FpModel, wallId: string, t: number, width: number, exclude: ReadonlySet<string>): { left: number; right: number; lo: number; hi: number } | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const len = wallLen(w);
  const a = t - width / 2, b = t + width / 2;
  let lo = 0, hi = len;
  const blocks: [number, number][] = [...wallObstacles(part, wallId), ...openingsOn(part, wallId, exclude).map((o): [number, number] => [o.t - o.width / 2, o.t + o.width / 2])];
  for (const [x0, x1] of blocks) {
    if (x1 <= a + 1e-4) lo = Math.max(lo, x1);
    else if (x0 >= b - 1e-4) hi = Math.min(hi, x0);
  }
  return { left: r3(a - lo), right: r3(hi - b), lo, hi };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Fensterregel des Generators (packages/floorplan/src/gen/detail/windows.ts placeWindows): Mitten auf dem Fassaden-Achsraster,
// Okta-Rohbaubreiten, Pfeiler zu anstoßenden Wänden und zwischen Fenstern, an Außenecken der Eckpfeiler. Die Werte sind gespiegelt
// (der Generator läuft nur auf dem Server, @plotra/floorplan gehört nicht ins Web-Bündel); test/windowRule.test.ts prüft sie gegen
// die Quellen des Generators.

/** Fassaden-Achsraster (model/index.ts AXIS_GRID_MM; Fenstermitten auf Achsen und Zwischenachsen) */
export const WINDOW_AXIS_M = 0.625;
/** Feinraster (model/index.ts GRID_MM): Rückfall, wenn auf dem Achsraster kein Fenster passt */
export const WINDOW_FINE_M = 0.125;
/** Okta-Rohbaubreiten n·125 + 10 (rules/paramMap.ts design.window.roughWidths) */
export const WINDOW_WIDTHS = [0.885, 1.01, 1.135, 1.26, 1.51, 1.76, 2.01] as const;
/** Pfeiler zwischen Fenstern und zur Achse anstoßender Wände (design.windowPier) */
export const WINDOW_PIER_M = 0.36;
/** Pfeiler an einer Außenecke des Baukörpers (design.window.cornerMin); an Innenecken gilt WINDOW_PIER_M */
export const WINDOW_CORNER_M = 0.49;
/** kleinste Fenstertür (design.window.frenchDoorMin) */
export const FRENCH_DOOR_MIN_M = 0.885;
/** Zielwert Fensterfläche/Raumfläche der Aufenthaltsräume (rules.json dimensions.windowToFloorTarget) */
export const WINDOW_TARGET = 0.2;
/** höchstens so viele Fenster je Raum und Fassadenabschnitt (windows.ts MAX_WINDOWS_PER_CONTACT) */
export const WINDOWS_PER_STRETCH = 4;

/** kleinste Okta-Breite ≥ `need`, sonst die größte, die passt (windows.ts pickWidth); null, wenn keine passt */
export function pickWindowWidth(need: number, max: number, min = 0): number | null {
  const fit = WINDOW_WIDTHS.filter((w) => w <= max + EPS && w >= min - EPS);
  if (!fit.length) return null;
  return fit.find((w) => w >= need - EPS) ?? fit[fit.length - 1]!;
}

/**
 * Innenseite einer Außenwand: Seite der Normalen (links von a→b = 1). Aus den Raumseiten der Wand (roomLeft/roomRight), wenn sie eindeutig
 * sind: die Seite eines Wohnungsraums bzw. die Gegenseite eines Raums ohne Wohnung (Wand zur Galerie: auf einer Seite der Galerieraum).
 * Sonst die Seite, auf der der nächste Raum liegt – an der Galerie läge der schmale Galerieraum näher als der Wohnungsraum (Innenecke
 * statt Außenecke, Eckpfeiler 0,36 statt 0,49 m).
 */
export function wallInside(part: FpModel, w: FpModelWall): 1 | -1 {
  /** 1 = Wohnungsraum, -1 = Raum ohne Wohnung (Galerie, Podest), 0 = kein Raum */
  const sideOf = (id: string | undefined): number => { const r = id ? part.rooms.find((x) => x.id === id) : undefined; return r ? (r.unitId ? 1 : -1) : 0; };
  const s = sideOf(w.roomLeft) - sideOf(w.roomRight);
  if (s !== 0) return s > 0 ? 1 : -1;
  const ax = axisOf(w);
  let best = Infinity, side: 1 | -1 = 1;
  for (const r of part.rooms) {
    const dx = r.at[0] - w.a[0], dy = r.at[1] - w.a[1];
    const t = dx * ax.ex + dy * ax.ey;
    if (t < 0 || t > ax.len) continue;
    const off = -dx * ax.ey + dy * ax.ex;
    if (Math.abs(off) < best) { best = Math.abs(off); side = off >= 0 ? 1 : -1; }
  }
  return side;
}

/** Außenecke: anstoßende Fassadenwand am Ende der Wand, die zur Innenseite läuft (Generator: cornerMin; Innenecke: Pfeiler) */
function outerCorner(w: FpModelWall, j: WallJoint, side: 1 | -1): boolean {
  if (j.wall.kind !== 'aussen' && j.wall.kind !== 'bruestung') return false;
  const ax = axisOf(w);
  const reach = w.thickness + 0.01;
  if (j.at > reach && j.at < ax.len - reach) return false;
  const off = (-(j.far[0] - w.a[0]) * ax.ey + (j.far[1] - w.a[1]) * ax.ex) * side;
  return off > EPS;
}

/**
 * Freie Abschnitte einer Außenwand für die Kanten eines Fensters nach der Generatorregel: Pfeiler WINDOW_PIER_M zur Achse anstoßender
 * Wände (an Außenecken WINDOW_CORNER_M) und mindestens OPENING_PIER_M zu ihrer Fläche, WINDOW_PIER_M zu anderen Öffnungen. `relaxed`:
 * nur die Pfeiler des Editors (OPENING_PIER_M) – Rückfall, wenn nach der Regel nichts passt.
 */
export function windowSlots(part: FpModel, wallId: string, exclude: ReadonlySet<string>, opts: { within?: [number, number]; relaxed?: boolean } = {}): [number, number][] {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return [];
  const len = wallLen(w);
  const P = OPENING_PIER_M;
  const side = wallInside(part, w);
  let lo = P, hi = len - P;
  if (opts.within) { lo = Math.max(lo, opts.within[0]); hi = Math.min(hi, opts.within[1]); }
  const blocked: [number, number][] = [
    ...wallJoints(part, wallId).map((j): [number, number] => {
      const c = opts.relaxed ? 0 : outerCorner(w, j, side) ? WINDOW_CORNER_M : WINDOW_PIER_M;
      return [Math.min(j.at - c, j.lo - P), Math.max(j.at + c, j.hi + P)];
    }),
    ...recessEdges(part, wallId).map((e): [number, number] => { const c = opts.relaxed ? 0 : WINDOW_PIER_M; return [Math.min(e.at - c, e.lo - P), Math.max(e.at + c, e.hi + P)]; }),
    ...openingsOn(part, wallId, exclude).map((o): [number, number] => { const p = opts.relaxed ? P : WINDOW_PIER_M; return [o.t - o.width / 2 - p, o.t + o.width / 2 + p]; })
  ].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cur = lo;
  for (const [b0, b1] of blocked) {
    if (b0 > cur) out.push([cur, Math.min(b0, hi)]);
    cur = Math.max(cur, b1);
    if (cur >= hi) break;
  }
  if (cur < hi) out.push([cur, hi]);
  return out.filter(([a, b]) => b > a + EPS);
}

/**
 * Rasterursprung der Fenstermitten auf einer Wand (m ab a, in [0, step)): der häufigste Rest der vorhandenen Fenster (ihre Mitten
 * liegen auf dem Raster des Generators), sonst 0 (Raster ab dem Anfang der Wand)
 */
export function windowGridOrigin(part: FpModel, wallId: string, step: number, exclude: ReadonlySet<string> = new Set()): number {
  const count = new Map<number, number>();
  for (const f of part.windows) {
    if (f.wallId !== wallId || exclude.has(f.id)) continue;
    let r = r3(((f.t % step) + step) % step);
    if (r >= step - 0.0015) r = 0;
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  let best = 0, bc = 0;
  for (const [r, c] of [...count.entries()].sort((a, b) => a[0] - b[0])) if (c > bc) { bc = c; best = r; }
  return best;
}

/** Mitte auf dem Raster (origin + k·step), an der ein Fenster der Breite `width` in einen der Abschnitte passt, möglichst nah an `near` */
export function gridCenter(slots: readonly [number, number][], width: number, near: number, origin: number, step: number): number | null {
  let best: number | null = null;
  for (const [a, b] of slots) {
    const c0 = a + width / 2, c1 = b - width / 2;
    if (c1 < c0 - EPS) continue;
    const k0 = Math.ceil((c0 - origin) / step - 1e-6), k1 = Math.floor((c1 - origin) / step + 1e-6);
    if (k1 < k0) continue;
    const k = Math.max(k0, Math.min(k1, Math.round((near - origin) / step)));
    for (const kk of [k, k - 1, k + 1]) {
      if (kk < k0 || kk > k1) continue;
      const c = r3(origin + kk * step);
      if (best === null || Math.abs(c - near) < Math.abs(best - near) - EPS || (Math.abs(Math.abs(c - near) - Math.abs(best - near)) <= EPS && c < best)) best = c;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Bedienung nach der Generatorregel: Breite (Schmaler/Breiter, Maßeingabe) und Lage (Ziehen, Pfeiltasten) eines vorhandenen
// Fensters. Nur beim Erzeugen der Operation im Editor; applyOpeningOp und checkOpenings bleiben unverändert, damit gespeicherte
// Operationen mit Breiten bzw. Lagen außerhalb der Regel (0,25-m-Raster, Pfeiler 0,115 m) genau wie bisher nachgerechnet werden.

/**
 * Okta-Breiten, die ein Fenster im Editor annehmen kann: dieselbe Liste wie im Generator, bei Fenstertüren ab frenchDoorMin (der
 * Generator setzt auch die Balkontür mit pickWidth aus roughWidths, die Freisitztür übernimmt ihre Breite – nichts Breiteres)
 */
export const windowWidthChoices = (f: Pick<FpModelWindow, 'frenchDoor'>): number[] =>
  WINDOW_WIDTHS.filter((w) => !f.frenchDoor || w >= FRENCH_DOOR_MIN_M - EPS);

/** nächste Okta-Breite (Maßeingabe); bei Gleichstand die größere */
export function snapWindowWidthOkta(w: number, choices: readonly number[] = WINDOW_WIDTHS): number {
  let best = choices[0]!;
  for (const x of choices) if (Math.abs(x - w) < Math.abs(best - w) - EPS || (Math.abs(Math.abs(x - w) - Math.abs(best - w)) <= EPS && x > best)) best = x;
  return best;
}

/**
 * Schmaler/Breiter: nächste Okta-Breite echt kleiner bzw. größer als `w` – ein Fenster aus einem Altplan (keine Okta-Breite) springt
 * so auf die nächste Okta-Breite in der Richtung; null am Ende der Liste
 */
export function stepWindowWidthOkta(w: number, dir: 1 | -1, choices: readonly number[] = WINDOW_WIDTHS): number | null {
  const s = [...choices].sort((a, b) => a - b);
  return (dir > 0 ? s.find((x) => x > w + 0.0005) : [...s].reverse().find((x) => x < w - 0.0005)) ?? null;
}

/** Rasterursprung für ein vorhandenes Fenster: aus den anderen Fenstern der Wand, ohne sie aus seiner eigenen Lage */
function ownGridOrigin(part: FpModel, f: FpModelWindow, step: number, exclude: ReadonlySet<string>): number {
  const others = part.windows.some((x) => x.wallId === f.wallId && !exclude.has(x.id));
  return windowGridOrigin(part, f.wallId, step, others ? exclude : new Set());
}

/**
 * Mitte eines vorhandenen Fensters (Breite `width`) nach der Generatorregel, möglichst nah an `t`: auf dem Achsraster der Wand
 * (WINDOW_AXIS_M, Ursprung wie windowGridOrigin), mit Pfeilern WINDOW_PIER_M bzw. WINDOW_CORNER_M an Außenecken (windowSlots) im
 * Raumabschnitt bzw. über dem Freisitz (windowRange). Das Feinraster WINDOW_FINE_M nur, wenn auf dem Achsraster in Reichweite (eine
 * Achse um die nächste zulässige Lage) nichts passt. Passt das Fenster nach der Regel nirgends: wie bisher (clampWindowT).
 */
export function snapWindowT(part: FpModel, f: FpModelWindow, t: number, width = f.width): number | null {
  const range = windowRange(part, f);
  if (!range) return null;
  const ex = selfIds(part, f);
  const slots = windowSlots(part, f.wallId, ex, { within: range });
  // nächste zulässige Lage nach der Regel, ohne Raster
  const h = width / 2;
  let tc: number | null = null;
  for (const [a, b] of slots) {
    if (b - a < width - EPS) continue;
    const c = Math.max(a + h, Math.min(b - h, t));
    if (tc === null || Math.abs(c - t) < Math.abs(tc - t)) tc = c;
  }
  if (tc !== null) {
    const ax = gridCenter(slots, width, tc, ownGridOrigin(part, f, WINDOW_AXIS_M, ex), WINDOW_AXIS_M);
    if (ax !== null && Math.abs(ax - tc) <= WINDOW_AXIS_M + EPS) return ax;
    const fine = gridCenter(slots, width, tc, ownGridOrigin(part, f, WINDOW_FINE_M, ex), WINDOW_FINE_M);
    if (fine !== null) return fine;
    if (ax !== null) return ax;
  }
  return clampWindowT(part, f, t, width);
}

/**
 * Pfeiltaste: nächste Rasterlage in Richtung `dir` (Achsraster, mit `fine` das Feinraster); ein Fenster außerhalb des Rasters rückt
 * auf die nächste Rasterlage in der Richtung. Null, wenn es in der Richtung nicht weitergeht.
 */
export function stepWindowT(part: FpModel, f: FpModelWindow, dir: 1 | -1, fine = false): number | null {
  const step = fine ? WINDOW_FINE_M : WINDOW_AXIS_M;
  const ex = selfIds(part, f);
  const o = ownGridOrigin(part, f, step, ex);
  // nächste Rasterlinie echt hinter der heutigen Mitte
  const k = dir > 0 ? Math.floor((f.t - o) / step + 1e-6) + 1 : Math.ceil((f.t - o) / step - 1e-6) - 1;
  const want = r3(o + k * step);
  const t = fine ? fineSnap(part, f, want) : snapWindowT(part, f, want);
  return t !== null && (t - f.t) * dir > 0.0005 ? t : null;
}
/** Feinraster-Schritt: Lage auf dem Feinraster in den Abschnitten der Regel, sonst wie bisher */
function fineSnap(part: FpModel, f: FpModelWindow, t: number): number | null {
  const range = windowRange(part, f);
  if (!range) return null;
  const ex = selfIds(part, f);
  const c = gridCenter(windowSlots(part, f.wallId, ex, { within: range }), f.width, t, ownGridOrigin(part, f, WINDOW_FINE_M, ex), WINDOW_FINE_M);
  return c ?? clampWindowT(part, f, t);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Anwenden

/** Räume, deren Belichtung eine Fensteroperation verändert hat (je bearbeitetem Modell; für checkOpenings) */
const lightRooms = new WeakMap<readonly FpModel[], Set<string>>();
export const markLightRoom = (parts: readonly FpModel[], id: string | null | undefined): void => {
  if (!id) return;
  const s = lightRooms.get(parts) ?? new Set<string>();
  s.add(id);
  lightRooms.set(parts, s);
};
/** gemerkte Räume eines Modells (planEdit.ts: Zwischenstand) */
export const lightRoomsOf = (parts: readonly FpModel[]): string[] => [...(lightRooms.get(parts) ?? [])];

/**
 * Eine Fenster- bzw. Türoperation auf die (kopierten) Teilstücke anwenden; false, wenn ihr Bauteil fehlt oder sie nicht zulässig
 * ist (applyPlanOps zählt sie dann als übersprungen).
 */
export function applyOpeningOp(parts: FpModel[], units: readonly FpUnit[], op: OpeningOp, touchedWalls: Set<string>): boolean {
  const findWindow = (id: string) => {
    for (const part of parts) { const f = part.windows.find((x) => x.id === id); if (f) return { part, f }; }
    return null;
  };
  const findDoor = (id: string) => {
    for (const part of parts) { const d = part.doors.find((x) => x.id === id); if (d) return { part, d }; }
    return null;
  };
  const taken = (id: string) => parts.some((p) => [...p.walls, ...p.doors, ...p.windows, ...(p.openings ?? []), ...p.furniture, ...p.rooms].some((x) => x.id === id));
  const okWidth = (w: number) => Number.isFinite(w) && w >= WINDOW_MIN_M - EPS && w <= WINDOW_MAX_M + EPS;

  switch (op.op) {
    case 'window.move': {
      const hit = findWindow(op.id);
      if (!hit || !Number.isFinite(op.t)) return false;
      const { part, f } = hit;
      const partner = windowPartner(part, f);
      markLightRoom(parts, f.roomId);
      f.t = op.t;
      if (partner) partner.t = op.t;
      f.roomId = roomOnWall(part, units, f.wallId, f.t) ?? f.roomId;
      markLightRoom(parts, f.roomId);
      touchedWalls.add(f.wallId);
      return true;
    }
    case 'window.resize': {
      const hit = findWindow(op.id);
      if (!hit || !okWidth(op.width)) return false;
      const { part, f } = hit;
      const partner = windowPartner(part, f);
      f.width = op.width;
      if (op.t !== undefined && Number.isFinite(op.t)) f.t = op.t;
      if (partner) { partner.width = f.width; partner.clearWidth = r3(Math.max(0, f.width - DOOR_FRAME_M)); partner.t = f.t; }
      markLightRoom(parts, f.roomId);
      touchedWalls.add(f.wallId);
      return true;
    }
    case 'window.add': {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.wallId));
      const w = part?.walls.find((x) => x.id === op.wallId);
      if (!part || !w || !windowWall(w) || !okWidth(op.width) || !Number.isFinite(op.t) || taken(op.id)) return false;
      const roomId = roomOnWall(part, units, w.id, op.t);
      // an der Galerie keine Fenstertür, Brüstung mindestens die Galeriebrüstung (planFacade.ts)
      if (!roomId || (op.frenchDoor && isGalleryWall(w))) return false;
      const sill = op.frenchDoor ? 0 : facadeSill(w, Math.max(0, Math.min(WINDOW_HEAD_M - WINDOW_MIN_HEIGHT_M, op.sill ?? WINDOW_SILL_M)));
      part.windows.push({ id: op.id, wallId: w.id, t: op.t, width: op.width, height: r3(WINDOW_HEAD_M - sill), sill, roomId, frenchDoor: !!op.frenchDoor });
      markLightRoom(parts, roomId);
      touchedWalls.add(w.id);
      return true;
    }
    case 'window.remove': {
      const hit = findWindow(op.id);
      // eine Balkontür bleibt: ohne sie wäre der Freisitz nicht erreichbar
      if (!hit || windowPartner(hit.part, hit.f)) return false;
      hit.part.windows = hit.part.windows.filter((x) => x.id !== op.id);
      markLightRoom(parts, hit.f.roomId);
      touchedWalls.add(hit.f.wallId);
      return true;
    }
    case 'window.set': {
      const hit = findWindow(op.id);
      if (!hit) return false;
      const { part, f } = hit;
      const partner = windowPartner(part, f);
      const head = f.sill + f.height;
      let french = f.frenchDoor, sill = f.sill;
      if (op.frenchDoor !== undefined && op.frenchDoor !== f.frenchDoor) { french = op.frenchDoor; sill = french ? 0 : WINDOW_SILL_M; }
      if (op.sill !== undefined) {
        if (!Number.isFinite(op.sill) || op.sill < 0) return false;
        sill = op.sill;
        if (sill > 0.005) french = false;
      }
      if (french) sill = 0;
      // Balkontür bleibt bodentief; an der Galerie keine Fenstertür und Brüstung mindestens Galeriebrüstung (planFacade.ts)
      if (partner && (!french || sill > 0)) return false;
      const fw = part.walls.find((x) => x.id === f.wallId);
      if (fw && !sillAllowed(fw, sill, french)) return false;
      const height = r3(head - sill);
      if (height < WINDOW_MIN_HEIGHT_M - EPS) return false;
      f.frenchDoor = french;
      f.sill = r3(sill);
      f.height = height;
      markLightRoom(parts, f.roomId);
      return true;
    }
    case 'door.set': {
      const hit = findDoor(op.id);
      if (!hit) return false;
      const { part, d } = hit;
      if (op.swing !== undefined && d.kind !== 'innen') return false;
      if (op.width !== undefined) {
        if (d.kind !== 'innen' && d.kind !== 'wohnungseingang') return false;
        if (!DOOR_WIDTHS.some((x) => Math.abs(x - op.width!) < 0.002)) return false;
        if (Math.abs(op.width - d.width) > EPS) {
          // breiter: die Mitte rückt so wenig wie nötig, damit die Pfeiler bleiben
          const t = clampOpeningT(part, d.wallId, op.width, d.t, new Set([d.id])) ?? (op.width < d.width ? d.t : null);
          if (t === null) return false;
          d.t = t;
          d.width = op.width;
          d.clearWidth = r3(op.width - DOOR_FRAME_M);
          touchedWalls.add(d.wallId);
        }
      }
      if (op.swing !== undefined) d.swing = op.swing;
      return true;
    }
    case 'door.rehost': {
      const hit = findDoor(op.id);
      if (!hit || !Number.isFinite(op.t)) return false;
      const { part, d } = hit;
      if (d.kind === 'wohnungseingang') {
        const e = entranceWalls(part, d).find((x) => x.w.id === op.wallId);
        if (!e || op.t - d.width / 2 < e.span[0] - 1e-6 || op.t + d.width / 2 > e.span[1] + 1e-6 || clampOpeningT(part, e.w.id, d.width, op.t, new Set([d.id])) === null) return rehostFree(part, d, op.wallId, op.t, touchedWalls);
        touchedWalls.add(d.wallId);
        d.wallId = e.w.id;
        d.t = op.t;
        d.rooms = [e.unitRoom, e.other];
        d.swingInto = e.unitRoom;
        touchedWalls.add(e.w.id);
        return true;
      }
      const w = rehostWalls(part, d).find((x) => x.id === op.wallId);
      if (!w) return rehostFree(part, d, op.wallId, op.t, touchedWalls);
      const shared = d.rooms.find((r) => r === w.roomLeft || r === w.roomRight)!;
      const other = w.roomLeft === shared ? w.roomRight! : w.roomLeft!;
      touchedWalls.add(d.wallId);
      d.swingInto = d.swingInto === shared ? shared : other;
      d.wallId = w.id;
      d.t = op.t;
      d.rooms = [w.roomLeft ?? null, w.roomRight ?? null];
      touchedWalls.add(w.id);
      return true;
    }
  }
}

/** door.rehost nach der allgemeinen Regel (doorHostAt): auch auf der eigenen Wand hinter einer anstoßenden Wand und um Ecken */
function rehostFree(part: FpModel, d: FpModelDoor, wallId: string, t: number, touchedWalls: Set<string>): boolean {
  const host = doorHostAt(part, d, wallId, t);
  if (!host) return false;
  const [L, R] = host.rooms;
  const before = new Set(d.rooms.filter((r): r is string => !!r));
  let into: string | null;
  if (d.kind === 'wohnungseingang') {
    // in die Wohnung
    const unit = doorUnit(part, d);
    into = [L, R].find((r) => !!r && part.rooms.find((x) => x.id === r)?.unitId === unit) ?? null;
  } else if (d.swingInto && (d.swingInto === L || d.swingInto === R)) into = d.swingInto;
  else {
    // wie bisher: in den Raum, der nicht der gemeinsame (meist Diele/Flur) ist; sonst in den kleineren
    const shared = [L, R].find((r) => !!r && before.has(r));
    const area = (id: string | null) => (id ? part.rooms.find((x) => x.id === id)?.areaM2 ?? Infinity : Infinity);
    into = shared ? (shared === L ? R : L) : area(L) <= area(R) ? L : R;
  }
  touchedWalls.add(d.wallId);
  d.wallId = wallId;
  d.t = t;
  d.rooms = [L, R];
  if (into) d.swingInto = into;
  touchedWalls.add(wallId);
  return true;
}

/**
 * Zwei aufeinanderfolgende Operationen zusammenfassen (Ziehen = eine Operation): eine Operation ersetzt beide, null hebt beide auf,
 * undefined heißt „nicht zuständig“ (compactOps fährt fort).
 */
export function mergeOpeningOps(last: PlanOp, op: PlanOp): PlanOp | null | undefined {
  if (last.id !== op.id) return undefined;
  if (last.op === 'window.move' && op.op === 'window.move') return op;
  // nur auf dieselbe Wand: welche Wände erlaubt sind und wohin die Tür aufschlägt, hängt vom Stand nach dem ersten Umsetzen ab
  // (Review 18.11.: zusammengefasst wurde die Operation auf der Ausgangsfassung übersprungen, die Tür stand nach dem Neuladen woanders)
  if (last.op === 'door.rehost' && op.op === 'door.rehost') return op.wallId === last.wallId ? op : undefined;
  if (last.op === 'door.rehost' && op.op === 'door.move') return { ...last, t: op.t };
  if (last.op === 'window.resize' && op.op === 'window.resize') return op;
  // Einstellungen nur zusammenfassen, wenn die spätere dieselben Felder setzt (dann gilt sie allein); gemischte Folgen bleiben
  // getrennt: applyOpeningOp wertet frenchDoor vor sill aus, und eine Breitenänderung rückt die Mitte vom Zwischenstand aus (Review 18.11.)
  if (last.op === 'window.set' && op.op === 'window.set') return (op.frenchDoor !== undefined || last.frenchDoor === undefined) && (op.sill !== undefined || last.sill === undefined) ? op : undefined;
  if (last.op === 'door.set' && op.op === 'door.set') {
    if (last.width !== undefined || op.width !== undefined) return undefined;
    return op.swing !== undefined || last.swing === undefined ? op : undefined;
  }
  if (last.op === 'window.add') {
    if (op.op === 'window.move') return { ...last, t: op.t };
    if (op.op === 'window.resize') return { ...last, width: op.width, ...(op.t !== undefined ? { t: op.t } : {}) };
    if (op.op === 'window.remove') return null;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Prüfen

export interface OpeningIssue { id: string; code: OpeningIssueCode | 'TUER-PFEILER' | 'TUER-AUSSERHALB'; message_de: string }

/** Räume, die mit `id` über offene (virtuelle) Kanten einen Raum bilden (Wohnen + Essen offen) */
function openGroup(part: FpModel, id: string): Set<string> {
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const r = queue.pop()!;
    for (const w of part.walls) {
      if (w.kind !== 'virtuell') continue;
      const o = w.roomLeft === r ? w.roomRight : w.roomRight === r ? w.roomLeft : undefined;
      if (o && !seen.has(o)) { seen.add(o); queue.push(o); }
    }
  }
  return seen;
}

/** Belichtung eines Aufenthaltsraums (mit offen angeschlossenen Räumen): Fensterfläche (Rohbaumaß) und Grundfläche in m² */
export function roomDaylight(part: FpModel, roomId: string): { windowM2: number; areaM2: number; ratio: number } {
  const g = openGroup(part, roomId);
  const windowM2 = part.windows.filter((f) => f.roomId && g.has(f.roomId)).reduce((s, f) => s + f.width * f.height, 0);
  const areaM2 = part.rooms.filter((r) => g.has(r.id)).reduce((s, r) => s + r.areaM2, 0);
  return { windowM2: r3(windowM2), areaM2: r3(areaM2), ratio: areaM2 > 0 ? windowM2 / areaM2 : 0 };
}

/**
 * Schnelle Prüfungen für Fenster und Türen: Pfeiler der bewegten bzw. geänderten Öffnungen; Belichtung der Aufenthaltsräume, deren
 * Fenster, Typ oder Fläche sich geändert haben. Befunde, die `known` schon enthält (gleiche Kennung und Art), entfallen.
 */
export function checkOpenings(res: { parts: FpModel[] | null; newRooms: ReadonlySet<string>; touchedWalls: ReadonlySet<string> }, ops: readonly PlanOp[], known: readonly { id: string; code: string }[] = []): OpeningIssue[] {
  const parts = res.parts;
  if (!parts) return [];
  const out: OpeningIssue[] = [];
  const has = (id: string, code: string) => known.some((k) => k.id === id && k.code === code) || out.some((k) => k.id === id && k.code === code);
  const push = (i: OpeningIssue) => { if (!has(i.id, i.code)) out.push(i); };
  const windows = new Set(ops.filter((o) => o.op === 'window.move' || o.op === 'window.resize' || o.op === 'window.add').map((o) => o.id));
  const doors = new Set(ops.filter((o) => o.op === 'door.set' || o.op === 'door.rehost').map((o) => o.id));
  const wallOps = ops.some((o) => o.op.startsWith('wall.') || o.op === 'node.move' || o.op === 'nodes.move');
  const rooms = new Set<string>([...(lightRooms.get(parts) ?? []), ...res.newRooms]);
  for (const o of ops) if ((o.op === 'room.rename' || o.op === 'room.set') && o.type !== undefined) rooms.add(o.id);

  for (const part of parts) {
    if (wallOps) for (const w of part.walls) if (res.touchedWalls.has(w.id)) for (const r of [w.roomLeft, w.roomRight]) if (r) rooms.add(r);
    const opening = (id: string, wallId: string, t: number, width: number, exclude: Set<string>, door: boolean) => {
      const w = part.walls.find((x) => x.id === wallId);
      if (!w) return;
      const len = wallLen(w);
      const a = t - width / 2, b = t + width / 2;
      const out1 = a < OPENING_PIER_M - EPS || b > len - OPENING_PIER_M + EPS || wallObstacles(part, wallId).some(([x0, x1]) => b > x0 + EPS && a < x1 - EPS) || recessEdges(part, wallId).some((e) => b > e.lo - OPENING_PIER_M + EPS && a < e.hi + OPENING_PIER_M - EPS);
      if (out1) push({ id, code: door ? 'TUER-AUSSERHALB' : 'FENSTER-AUSSERHALB', message_de: door ? 'Die Tür sitzt zu nah am Wandende.' : 'Das Fenster sitzt zu nah am Wandende oder an einer Wand.' });
      if (openingsOn(part, wallId, exclude).some((o) => Math.abs(o.t - t) < (o.width + width) / 2 + OPENING_PIER_M - EPS)) {
        push({ id, code: door ? 'TUER-PFEILER' : 'FENSTER-PFEILER', message_de: door ? 'Zwischen Tür und nächster Öffnung bleibt kein Pfeiler.' : 'Zwischen Fenster und nächster Öffnung bleibt kein Pfeiler.' });
      }
    };
    // Fenster der bewegten Öffnungen; nach Wandänderungen alle (eine neue oder verschobene Wand kann vor einem Fenster enden)
    for (const f of part.windows) if (windows.has(f.id) || wallOps) opening(f.id, f.wallId, f.t, f.width, selfIds(part, f), false);
    for (const d of part.doors) if (doors.has(d.id)) opening(d.id, d.wallId, d.t, d.width, new Set([d.id]), true);

    const done = new Set<string>();
    for (const r of part.rooms) {
      if (!rooms.has(r.id) || done.has(r.id) || !r.unitId || !HABITABLE.has(r.type)) continue;
      for (const x of openGroup(part, r.id)) done.add(x);
      const dl = roomDaylight(part, r.id);
      if (dl.windowM2 <= EPS) push({ id: r.id, code: 'RAUM-FENSTER', message_de: 'Der Aufenthaltsraum hat kein Fenster.' });
      else if (dl.windowM2 < WINDOW_RATIO * dl.areaM2 - EPS) push({ id: r.id, code: 'RAUM-BELICHTUNG', message_de: 'Die Fensterfläche ist kleiner als ein Achtel der Raumfläche.' });
    }
  }
  return out;
}

/** Punkt einer Öffnung bzw. Wand im Gebäuderahmen (für Maße und Beschriftung) */
export const wallPointB = (part: FpModel, w: FpModelWall, t: number, off = 0): PtM => fpModelToBuilding(part.frame, fpWallPoint(w, t, off));
