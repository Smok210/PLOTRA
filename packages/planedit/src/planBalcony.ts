// Balkone und Loggien bearbeiten (Fassadenwerkzeug, Nutzer 13.12.2026): Balkon längs seiner Fassadenwand verschieben und einen Balkon
// in die Wohnung ziehen – er wird zur Loggia (Einschnitt in den Raum dahinter) und umgekehrt.
//
// Modell: ein Balkon bleibt `balconies[]` an seiner Fassadenwand. Die eingezogene Loggia trägt `recess: true`: Lage `t` und Breite
// längs der Fassadenwand, Tiefe von der Außenkante der Wand nach innen. Die Fenstertür (und ihre Freisitztür) bleiben im Modell auf
// der Fassadenwand – gezeichnet werden sie an der Rückwand der Loggia (planModelDraw.ts, facade3d.ts).
//
// Flächen (finishBalconies, nach allen Operationen): die Loggia nimmt dem Raum dahinter Breite × Tiefe samt neuer Seitenwände;
// der Freisitz der Wohnung (units[].freisitze: Polygon, Art, angerechnete Fläche) folgt dem Modell. Daraus ergeben sich Wohnfläche
// (WoFlV: Raum voll, Freisitz mit seinem Anteil) und BGF Regel-/Sonderfall (DIN 277: Loggia und Balkon nicht allseitig umschlossen).
//
// Reine Funktionen wie planOpening.ts.

import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelBalcony, type FpModelPt, type FpModelWall, type FpModelWindow, type FpUnit, type PtM } from './floorPlanDto.js';
import type { PlanOp } from './planEditTypes.js';
import { clampOpeningT, markLightRoom, OPENING_PIER_M, recessEdges, wallInside, wallJoints, wallStretch, windowPartner } from './planOpening.js';
import { dtoRoomAt, fromRing, robustClip } from './planWall.js';
import polygonClipping from 'polygon-clipping';

export type BalconyOp = Extract<PlanOp, { op: 'balcony.move' | 'balcony.set' }>;
export const isBalconyOp = (op: PlanOp): op is BalconyOp => op.op === 'balcony.move' || op.op === 'balcony.set';

/** Tiefe einer Loggia (m): kleinste nutzbare, Vorgabe, größte beim automatischen Einziehen (von Hand: bis kurz vor die Gegenwand) */
export const LOGGIA_MIN_DEPTH_M = 1.25;
export const LOGGIA_DEPTH_M = 1.75;
export const LOGGIA_MAX_DEPTH_M = 2.5;
/** von Hand: zwischen Rückwand der Loggia und Gegenwand des Raums bleibt mindestens ein Durchgang (m) */
export const LOGGIA_HAND_CLEAR_M = 0.6;
/** kleinste Breite einer Loggia (m) */
export const LOGGIA_MIN_WIDTH_M = 1.5;
/**
 * Teil-Loggia (Nutzer 13.12.2026: „in den Baukörper einschneidend, aber gleichzeitig über ihn hinaustretend“): kleinster Einschnitt mit
 * Auskragung, größte Auskragung (m). Freisitz insgesamt mindestens LOGGIA_MIN_DEPTH_M tief
 */
export const LOGGIA_MIN_RECESS_M = 0.5;
export const LOGGIA_MAX_PROJECT_M = 2.5;
/** Auskragung einer eingezogenen Loggia vor die Außenkante (m) */
export const loggiaProject = (b: Pick<FpModelBalcony, 'project'>): number => Math.max(0, b.project ?? 0);
/** Tiefe des Einschnitts zulässig? (mit Auskragung genügt ein flacher Einschnitt, der Freisitz insgesamt muss nutzbar bleiben) */
const recessOk = (depth: number, project: number): boolean =>
  depth >= (project > 0.005 ? LOGGIA_MIN_RECESS_M : LOGGIA_MIN_DEPTH_M) - EPS && depth + project >= LOGGIA_MIN_DEPTH_M - EPS;
/**
 * Raum hinter der Loggia: bleibt mindestens so tief (m) – beim Einziehen über die ganze Raumbreite und hinter einer seitlichen Loggia
 * (Nutzer 13.12.2026: „Die verbleibenden Flächen rund um die Loggia sollten alle noch gut nutzbar und zu möblieren sein“; wie der
 * Generator, floorplan loggiaCut REST_DEPTH)
 */
export const LOGGIA_ROOM_REST_M = 2.4;
/** seitliche Loggia: daneben bleibt an der Fassade mindestens so viel Raum (m), sonst nimmt sie die ganze Raumbreite (Generator BESIDE_MIN) */
export const LOGGIA_BESIDE_MIN_M = 2.5;
/** Anteil des Freisitzes an der Wohnfläche, wenn der Plan keinen erkennen lässt (WoFlV § 4 Nr. 4: in der Regel ein Viertel) */
export const FREISITZ_SHARE = 0.25;
/** Fangweite beim Einrasten an den Raumseiten (m) */
export const LOGGIA_SNAP_M = 0.6;

const EPS = 1e-6;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const wallLen = (w: Pick<FpModelWall, 'a' | 'b'>): number => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

/** in die Wohnung eingezogene Loggia (aus einem Balkon entstanden) */
export const isRecess = (b: FpModelBalcony): boolean => b.kind === 'loggia' && b.recess === true;
/** Balkon bzw. eingezogene Loggia, die das Fassadenwerkzeug bearbeiten kann (nicht die Loggien des Generators) */
export const balconyEditable = (b: FpModelBalcony): boolean => !!b.facadeWallId && (b.kind === 'balcony' || isRecess(b));

export function findBalcony(parts: readonly FpModel[], id: string): { part: FpModel; b: FpModelBalcony; w: FpModelWall } | null {
  for (const part of parts) {
    const b = part.balconies.find((x) => x.id === id);
    const w = b?.facadeWallId ? part.walls.find((x) => x.id === b.facadeWallId) : undefined;
    if (b && w) return { part, b, w };
  }
  return null;
}

/** Fenster (Fenstertüren) hinter dem Freisitz: auf seiner Wand, Mitte innerhalb seiner Breite */
export const balconyWindows = (part: FpModel, b: FpModelBalcony): FpModelWindow[] =>
  part.windows.filter((f) => f.wallId === b.facadeWallId && Math.abs(f.t - b.t) <= b.width / 2 + EPS && (f.frenchDoor || isRecess(b)));

/** Seite der Wand nach außen (+1 = links der Achse a→b) */
export const wallOutside = (part: FpModel, w: FpModelWall): 1 | -1 => (wallInside(part, w) === 1 ? -1 : 1);

/** Anteil der Freisitzfläche an der Wohnfläche, wie ihn der Plan führt (angerechnete Fläche / Grundfläche), sonst ein Viertel */
export function freisitzShare(b: Pick<FpModelBalcony, 'areaM2' | 'width' | 'depth'>): number {
  const g = b.width * b.depth;
  const s = g > 0.5 ? b.areaM2 / g : 0;
  return s >= 0.2 && s <= 0.55 ? s : FREISITZ_SHARE;
}

/** Raumabschnitt der Fassadenwand hinter dem Freisitz (zwischen den Flächen der anstoßenden Innenwände) */
export function roomStretch(part: FpModel, b: FpModelBalcony): [number, number] | null {
  const f = balconyWindows(part, b)[0];
  return wallStretch(part, b.facadeWallId!, f ? f.t : b.t);
}
/**
 * Bereich, den eine eingezogene Loggia einnehmen darf: der Raumabschnitt, an Raumseiten mit dünnerer Wand als die Außenwand um den
 * Unterschied eingerückt. Die Seitenwand einer Loggia ist Außenwand und nie nur so dick wie eine Innenwand (Nutzer 14.12.2026: „Bei
 * Loggien darf die Seitenwand niemals nur 12,5 cm dick sein“) – bündig an einer Innenwand steht deshalb eine eigene Seitenwand in
 * Außenwandstärke, die die Innenwand einschließt.
 */
export function balconyStretch(part: FpModel, b: FpModelBalcony): [number, number] | null {
  const s = roomStretch(part, b);
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!s || !w) return s;
  const th = loggiaWall(w);
  const joints = wallJoints(part, w.id);
  // Breite der anstoßenden Wand längs der Fassade an der Raumseite (keine = Gebäudeecke bzw. Wandende: volle Stärke)
  const at = (x: number, lo: boolean): number => {
    const j = joints.find((k) => Math.abs((lo ? k.hi : k.lo) - x) < 0.02);
    return j ? Math.max(0, th - (j.hi - j.lo)) : 0;
  };
  const a = at(s[0], true), c = at(s[1], false);
  return [r3(s[0] + (a > 0.011 ? a : 0)), r3(s[1] - (c > 0.011 ? c : 0))];
}

/** andere Freisitze auf derselben Wand überlappen den Bereich [lo, hi]? */
const clash = (part: FpModel, b: FpModelBalcony, t: number, width = b.width): boolean =>
  part.balconies.some((o) => o.id !== b.id && o.facadeWallId === b.facadeWallId && Math.abs(o.t - t) < (o.width + width) / 2 - 0.01);

/**
 * Zulässige Mitte des Freisitzes beim Verschieben, möglichst nah an `t`: die Fenstertür bleibt in ihrem Raum (Pfeiler zu Wänden und
 * Öffnungen), der Balkon auf seiner Wand, die Loggia in ihrem Raumabschnitt; null, wenn es nicht geht.
 */
export function clampBalconyT(part: FpModel, b: FpModelBalcony, t: number): number | null {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w || !Number.isFinite(t)) return null;
  const L = wallLen(w);
  let lo = b.width / 2, hi = L - b.width / 2;
  const wins = balconyWindows(part, b);
  if (isRecess(b)) {
    const s = balconyStretch(part, b);
    if (!s) return null;
    lo = Math.max(lo, s[0] + b.width / 2);
    hi = Math.min(hi, s[1] - b.width / 2);
  }
  if (hi < lo - EPS) { lo = hi = Math.max(0, Math.min(L, b.t)); }
  let d = Math.max(lo, Math.min(hi, t)) - b.t;
  if (!isRecess(b)) {
    // jede Fenstertür in ihrem Raumabschnitt halten: der kleinste erreichbare Versatz gilt für alle
    for (const f of wins) {
      const p = windowPartner(part, f);
      const s = wallStretch(part, f.wallId, f.t);
      if (!s) return null;
      const c = clampOpeningT(part, f.wallId, f.width, f.t + d, new Set(p ? [f.id, p.id] : [f.id]), s);
      if (c === null) return null;
      const df = c - f.t;
      if (Math.abs(df) < Math.abs(d)) d = df;
    }
  }
  const out = r3(b.t + d);
  return clash(part, b, out) ? null : out;
}

/** Lage und Breite, an denen ein Balkon als Loggia einrastet */
export interface LoggiaSnap { t: number; width: number; depth: number; /** Teil-Loggia: Auskragung vor die Fassade (m), 0 = reine Loggia */ project: number; /** woran: linke bzw. rechte Raumseite, ganzer Raum, frei im Raum */ at: 'a' | 'b' | 'full' | 'free' }

/**
 * Passende Stellen für eine Loggia hinter dem Freisitz (Balkon nach innen ziehen): im Raumabschnitt seiner Fenstertür, so bemessen,
 * dass die Restflächen nutzbar und möblierbar bleiben (Nutzer 13.12.2026):
 *  - über die ganze Raumbreite, wenn neben einer seitlichen Loggia weniger als LOGGIA_BESIDE_MIN_M blieben – dahinter bleiben
 *    LOGGIA_ROOM_REST_M Raum (sonst wird die Loggia flacher, nie unter LOGGIA_MIN_DEPTH_M);
 *  - sonst bündig an einer Raumseite (dort ersetzt die Raumwand eine Seitenwand): daneben ≥ LOGGIA_BESIDE_MIN_M, dahinter wieder
 *    ≥ LOGGIA_ROOM_REST_M.
 * Breite mindestens 1,50 m und so breit, dass die Fenstertüren mit Pfeilern hineinpassen. Leer, wenn der Raum zu klein ist oder die
 * Wand keine gewöhnliche Fassade.
 */
export function loggiaSnaps(part: FpModel, b: FpModelBalcony, depth?: number): LoggiaSnap[] {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w || w.kind !== 'aussen' || w.facade === 'galerie' || !balconyEditable(b)) return [];
  const s = balconyStretch(part, b);
  if (!s) return [];
  const room = s[1] - s[0];
  const minW = Math.max(LOGGIA_MIN_WIDTH_M, ...balconyWindows(part, b).map((f) => f.width + 2 * OPENING_PIER_M));
  if (room < minW - EPS) return [];
  const want = Math.max(LOGGIA_MIN_DEPTH_M, Math.min(LOGGIA_MAX_DEPTH_M, depth ?? Math.max(b.depth, LOGGIA_DEPTH_M)));
  // Tiefe ab Außenkante, die hinter der Loggia LOGGIA_ROOM_REST_M Raum lässt (ohne Raumtiefe: keine Grenze)
  const rd = loggiaRoomDepth(part, { ...b, t: (s[0] + s[1]) / 2, width: room });
  const fit = rd === null ? Infinity : rd + w.thickness - LOGGIA_ROOM_REST_M - loggiaWall(w);
  const D = r3(Math.floor(Math.min(want, fit) / LOGGIA_GRID_M + 1e-6) * LOGGIA_GRID_M);
  // flacher Raum (Nutzer 13.12.2026, Leipziger Str.: Balkon ließ sich nicht einziehen): so weit einschneiden, wie der Raum hergibt,
  // der Rest kragt als Teil-Loggia aus – die Freisitztiefe bleibt
  let P = 0;
  if (D < LOGGIA_MIN_DEPTH_M - EPS) {
    if (D < LOGGIA_MIN_RECESS_M - EPS) return [];
    P = r3(Math.min(LOGGIA_MAX_PROJECT_M, Math.max(want, LOGGIA_MIN_DEPTH_M) - D));
  }
  const W = r3(Math.max(minW, Math.min(b.width, room)));
  const out: LoggiaSnap[] = [];
  if (W > room - LOGGIA_BESIDE_MIN_M + EPS) out.push({ t: r3((s[0] + s[1]) / 2), width: r3(room), depth: D, project: P, at: 'full' });
  else {
    out.push({ t: r3(s[0] + W / 2), width: W, depth: D, project: P, at: 'a' });
    out.push({ t: r3(s[1] - W / 2), width: W, depth: D, project: P, at: 'b' });
  }
  return out.filter((c) => !clash(part, b, c.t, c.width));
}

/**
 * Stelle, an der die Loggia beim Ziehen an die Lage `t` einrastet: die nächste Raumseite in Fangweite; frei im Raum nur, wenn auf
 * beiden Seiten nutzbare Fassadenstücke (≥ LOGGIA_BESIDE_MIN_M) bleiben – sonst die nächste Raumseite.
 */
export function snapLoggia(part: FpModel, b: FpModelBalcony, t: number, depth?: number): LoggiaSnap | null {
  const snaps = loggiaSnaps(part, b, depth);
  if (!snaps.length) return null;
  const near = snaps.reduce((m, c) => (Math.abs(c.t - t) < Math.abs(m.t - t) ? c : m), snaps[0]!);
  if (near.at === 'full' || Math.abs(near.t - t) <= LOGGIA_SNAP_M) return near;
  const s = balconyStretch(part, b)!;
  const lo = s[0] + LOGGIA_BESIDE_MIN_M + near.width / 2, hi = s[1] - LOGGIA_BESIDE_MIN_M - near.width / 2;
  if (hi < lo - EPS) return near;
  const free = r3(Math.max(lo, Math.min(hi, t)));
  return clash(part, b, free, near.width) ? near : { ...near, t: free, at: 'free' };
}

/** Raster, auf dem die Wände der Loggia beim Ziehen einrasten (Ausbauraster wie planWall WALL_GRID_M) */
export const LOGGIA_GRID_M = 0.0625;
/** Fangweite einer Seitenwand der Loggia an der Raumseite (dort entfällt sie, die Raumwand übernimmt) */
const LOGGIA_SIDE_SNAP_M = 0.2;

// ---- schräge Loggia (Nutzer 13.12.2026: „Loggien Eckpunkte sollten sich auch ziehen lassen, um sie schräg zu machen“) ----
/** Punkt in Wandkoordinaten: t längs der Fassadenwand, d Tiefe nach innen ab Außenkante (m) */
export type LoggiaPt = [number, number];
/** kleinste Breite der Rückwand einer schrägen Loggia (m) */
export const LOGGIA_MIN_BACK_M = 1;
/** Fangweite der Ecke an der rechtwinkligen Lage (m) */
const LOGGIA_CORNER_SNAP_M = 0.12;
const NO_SKEW: [number, number, number, number] = [0, 0, 0, 0];
/** Versatz der hinteren Ecken (0, wenn rechtwinklig) */
export const loggiaSkew = (b: Pick<FpModelBalcony, 'skew'>): [number, number, number, number] => b.skew ?? NO_SKEW;
export const isSkewed = (b: Pick<FpModelBalcony, 'skew'>): boolean => loggiaSkew(b).some((x) => Math.abs(x) > 1e-4);
/** Einschnitt der Loggia in Wandkoordinaten: vorn a, vorn b (in der Außenkante), hinten b, hinten a */
export function loggiaQuad(b: Pick<FpModelBalcony, 't' | 'width' | 'depth' | 'skew'>): LoggiaPt[] {
  const [ta, da, tb, db] = loggiaSkew(b);
  const t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
  return [[t0, 0], [t1, 0], [t1 + tb, b.depth + db], [t0 + ta, b.depth + da]];
}
/** Tiefe an den hinteren Ecken: flachste und tiefste (m ab Außenkante) */
export const loggiaDepthRange = (b: Pick<FpModelBalcony, 'depth' | 'skew'>): [number, number] => {
  const [, da, , db] = loggiaSkew(b);
  return [b.depth + Math.min(da, db), b.depth + Math.max(da, db)];
};
/** mittlere Tiefe des Einschnitts (m) */
export const loggiaMeanDepth = (b: Pick<FpModelBalcony, 'depth' | 'skew'>): number => { const [, da, , db] = loggiaSkew(b); return b.depth + (da + db) / 2; };
const ringArea = (r: readonly LoggiaPt[]): number => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;
/**
 * Ring (gegen den Uhrzeigersinn in t/d) nach außen versetzen: Kante i (von Ecke i zu i+1) um `dist[i]`, die Ecken als Schnitt der
 * versetzten Nachbarkanten (Gehrung wie bei Wänden)
 */
export function offsetRing(r: readonly LoggiaPt[], dist: readonly number[]): LoggiaPt[] {
  const n = r.length;
  const lines = r.map((p, i) => {
    const q = r[(i + 1) % n]!;
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
    const nx = dy / l, ny = -dx / l, k = dist[i] ?? 0;
    return { p: [p[0] + nx * k, p[1] + ny * k] as LoggiaPt, d: [dx / l, dy / l] as LoggiaPt, nx, ny, k };
  });
  return r.map((p, i) => {
    const A = lines[(i + n - 1) % n]!, B = lines[i]!;
    const den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(den) < 1e-9) return [p[0] + B.nx * B.k, p[1] + B.ny * B.k];
    const s = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / den;
    return [A.p[0] + A.d[0] * s, A.p[1] + A.d[1] * s];
  });
}
/** Bodenfläche der Loggia (m², Einschnitt samt Auskragung) */
export function loggiaFloorArea(b: Pick<FpModelBalcony, 't' | 'width' | 'depth' | 'skew' | 'project'>): number {
  return ringArea(loggiaQuad(b)) + b.width * loggiaProject(b);
}
/**
 * Schräge zulässig? Hintere Ecken mindestens LOGGIA_MIN_RECESS_M tief und höchstens bis kurz vor die Gegenwand, im Raumabschnitt,
 * Rückwand mindestens LOGGIA_MIN_BACK_M breit, Umriss konvex; der Freisitz im Mittel nutzbar tief
 */
export function loggiaSkewOk(part: FpModel, b: FpModelBalcony, c: { t: number; width: number; depth: number; project: number; skew?: [number, number, number, number] }): boolean {
  if (!c.skew || c.skew.every((x) => Math.abs(x) < 1e-4)) return true;
  const s = balconyStretch(part, { ...b, t: c.t, width: c.width });
  if (!s) return false;
  const q = loggiaQuad({ ...c, skew: c.skew });
  const [lo, hi] = loggiaDepthRange({ depth: c.depth, skew: c.skew });
  if (lo < LOGGIA_MIN_RECESS_M - EPS || hi > Math.max(loggiaMaxDepth(part, { ...b, t: c.t, width: c.width }), c.depth) + 0.011) return false;
  if (loggiaMeanDepth({ depth: c.depth, skew: c.skew }) + c.project < LOGGIA_MIN_DEPTH_M - EPS) return false;
  // hinten über den Raumabschnitt hinaus nur, wenn die Ecke auf der Fläche einer schrägen Raumwand liegt (wallFaceSnap), nicht dahinter
  // (auf der raumseitigen Fläche: 2 cm zur Loggia hin liegt keine Wand)
  const onFace = (c: LoggiaPt, over: number, dir: 1 | -1): boolean => {
    if (over <= 0.011) return true;
    if (over > 1) return false;
    const f = wallFaceSnap(part, b, c);
    return !!f && Math.hypot(f[0] - c[0], f[1] - c[1]) < 0.005 && !inWallTd(part, b, [c[0] + dir * 0.02, c[1]]);
  };
  if (!onFace(q[3]!, s[0] - q[3]![0], 1) || !onFace(q[2]!, q[2]![0] - s[1], -1) || q[2]![0] - q[3]![0] < LOGGIA_MIN_BACK_M - EPS) return false;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, m = q[(i + 1) % 4]!, z = q[(i + 2) % 4]!;
    if ((m[0] - a[0]) * (z[1] - m[1]) - (m[1] - a[1]) * (z[0] - m[0]) < 1e-6) return false;
  }
  return true;
}
/** Ergebnis eines Zugs mit der Schräge der Loggia (bleibt sie gültig?); null, wenn nicht */
function keepSkew<T extends { t: number; width: number; depth: number; project: number }>(part: FpModel, b: FpModelBalcony, r: T | null): T | null {
  return r && loggiaSkewOk(part, b, { ...r, skew: b.skew }) ? r : null;
}
/**
 * hintere Ecke `a` bzw. `b` der Loggia ziehen (`along` längs der Fassadenwand, `inward` nach innen, m): die Loggia wird schräg.
 * Rastet auf dem Ausbauraster und zurück in die rechtwinklige Lage ein; null, wenn es nicht geht (loggiaSkewOk)
 */
export function loggiaCorner(part: FpModel, b: FpModelBalcony, corner: 'a' | 'b', along: number, inward: number): { t: number; width: number; depth: number; project: number; skew: [number, number, number, number] | null } | null {
  if (!isRecess(b) || !Number.isFinite(along) || !Number.isFinite(inward)) return null;
  const grid = (x: number) => Math.round(x / LOGGIA_GRID_M) * LOGGIA_GRID_M;
  const k = corner === 'a' ? 0 : 2;
  const sk0 = loggiaSkew(b);
  const t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
  const base = corner === 'a' ? t0 : t1;
  const make = (dt: number, dd: number) => {
    const sk = [...sk0] as [number, number, number, number];
    sk[k] = r3(dt); sk[k + 1] = r3(dd);
    const skew = sk.every((x) => Math.abs(x) < 1e-4) ? null : sk;
    const out = { t: b.t, width: b.width, depth: b.depth, project: loggiaProject(b), skew };
    return loggiaSkewOk(part, b, { ...out, skew: skew ?? undefined }) ? out : null;
  };
  const rawT = sk0[k]! + along, rawD = sk0[k + 1]! + inward;
  // an Wandkanten einrasten (Nutzer 14.12.2026: „an der Ecke nicht genau auf die Wandkante verzerren“): schräge Wände treffen
  // das Raster nie genau, die Ecke gleitet deshalb auf der nächsten Wandfläche bzw. rastet in deren Ecke
  // zurück in die rechtwinklige Lage geht vor
  const home = Math.abs(rawT) < LOGGIA_CORNER_SNAP_M && Math.abs(rawD) < LOGGIA_CORNER_SNAP_M;
  const hit = home ? null : wallFaceSnap(part, b, [base + rawT, b.depth + rawD]);
  if (hit) {
    // Millimeterreste an der Raumseite bzw. in der Flucht der Rückwand glätten
    let dt = hit[0] - base, dd = hit[1] - b.depth;
    if (Math.abs(dt) < 0.011) dt = 0;
    if (Math.abs(dd) < 0.011) dd = 0;
    const r = make(dt, dd);
    if (r) return r;
  }
  let dt = grid(rawT), dd = grid(rawD);
  if (Math.abs(dt) < LOGGIA_CORNER_SNAP_M) dt = 0;
  if (Math.abs(dd) < LOGGIA_CORNER_SNAP_M) dd = 0;
  // an der Raumseite einrasten (Ecke in der Flucht der Raumwand)
  const s = balconyStretch(part, b);
  if (s) for (const e of s) if (Math.abs(base + dt - e) < LOGGIA_SIDE_SNAP_M) dt = Math.abs(e - base) < 0.011 ? 0 : e - base;
  return make(dt, dd);
}

/** Wandkoordinaten der Loggia (t längs der Fassadenwand, d ab Außenkante nach innen) → Modellrahmen */
function tdToModel(part: FpModel, w: FpModelWall, [t, d]: LoggiaPt): FpModelPt {
  const out = wallOutside(part, w);
  return fpWallPoint(w, t, (out * w.thickness) / 2 - out * d);
}
/** liegt der Punkt (Wandkoordinaten der Loggia) in einer Wand des Abschnitts außer der Fassadenwand? */
function inWallTd(part: FpModel, b: FpModelBalcony, p: LoggiaPt): boolean {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w) return false;
  const m = tdToModel(part, w, p);
  return part.walls.some((o) => {
    if (o.id === w.id) return false;
    const l = wallLen(o);
    if (!(l > 0)) return false;
    const ux = (o.b[0] - o.a[0]) / l, uy = (o.b[1] - o.a[1]) / l;
    const x = m[0] - o.a[0], y = m[1] - o.a[1];
    const s = x * ux + y * uy;
    return s > 0 && s < l && Math.abs(x * -uy + y * ux) < o.thickness / 2 - 1e-3;
  });
}
/** Fangweite einer Wandfläche bzw. ihrer Ecke für die hintere Loggia-Ecke (m) */
const LOGGIA_FACE_SNAP_M = 0.15;
const LOGGIA_FACE_CORNER_SNAP_M = 0.2;
/**
 * Punkt `p` (Wandkoordinaten der Loggia: t längs der Fassadenwand, d ab Außenkante nach innen) auf die nächste Wandfläche des
 * Abschnitts ziehen: Schnitt zweier Flächen (Wandecke) vor einer einzelnen Fläche; null, wenn keine nah genug ist
 */
export function wallFaceSnap(part: FpModel, b: FpModelBalcony, p: LoggiaPt): LoggiaPt | null {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w) return null;
  const len = wallLen(w);
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
  const out = wallOutside(part, w), face = (out * w.thickness) / 2;
  const td = (q: FpModelPt): LoggiaPt => {
    const x = q[0] - w.a[0], y = q[1] - w.a[1];
    return [x * ex + y * ey, (face - (x * -ey + y * ex)) / out];
  };
  type Line = { p: LoggiaPt; d: LoggiaPt; l: number; dist: number; s: number };
  const lines: Line[] = [];
  for (const o of part.walls) {
    if (o.id === w.id) continue;
    const ol = wallLen(o);
    if (!(ol > 0.05)) continue;
    const nx = -(o.b[1] - o.a[1]) / ol, ny = (o.b[0] - o.a[0]) / ol;
    // dünnere Wand als die Außenwand: die Fläche zur Loggia hin um den Unterschied vorgerückt – die Seitenwand der Loggia
    // (Außenwandstärke) schließt die Innenwand dann genau ein und bleibt nie bei deren Stärke (Nutzer 14.12.2026)
    const extra = Math.max(0, loggiaWall(w) - o.thickness);
    // Seite der Loggia (ihre Mitte) gegenüber der Wandachse, in Modellkoordinaten über die Normale (nx, ny)
    const mid = tdToModel(part, w, [b.t, b.depth / 2]);
    const side = Math.sign((mid[0] - o.a[0]) * nx + (mid[1] - o.a[1]) * ny) || 1;
    for (const sg of [-1, 1]) {
      const h = sg * (o.thickness / 2 + (sg === side ? extra : 0));
      const A = td([o.a[0] + nx * h, o.a[1] + ny * h]), B = td([o.b[0] + nx * h, o.b[1] + ny * h]);
      const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1;
      const d: LoggiaPt = [dx / l, dy / l];
      const s = (p[0] - A[0]) * d[0] + (p[1] - A[1]) * d[1];
      // Fläche reicht bis über die Wandachse der Anschlusswand hinaus: etwas Spiel an den Enden
      if (s < -0.3 || s > l + 0.3) continue;
      const dist = Math.abs((p[0] - A[0]) * d[1] - (p[1] - A[1]) * d[0]);
      if (dist < LOGGIA_FACE_CORNER_SNAP_M + 0.05) lines.push({ p: A, d, l, dist, s });
    }
  }
  if (!lines.length) return null;
  let best: { q: LoggiaPt; e: number } | null = null;
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i]!, B = lines[j]!;
    const den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(den) < 0.1) continue;
    const u = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / den;
    const q: LoggiaPt = [A.p[0] + A.d[0] * u, A.p[1] + A.d[1] * u];
    const e = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (e < LOGGIA_FACE_CORNER_SNAP_M && (!best || e < best.e)) best = { q, e };
  }
  if (best) return best.q;
  const L = lines.filter((x) => x.dist < LOGGIA_FACE_SNAP_M && x.s >= -0.05 && x.s <= x.l + 0.05).sort((a, c) => a.dist - c.dist)[0];
  return L ? [L.p[0] + L.d[0] * L.s, L.p[1] + L.d[1] * L.s] : null;
}

/**
 * Lichte Tiefe des Raums hinter der Loggia (m ab Innenkante der Fassadenwand bis zur nächsten gleichgerichteten Wand des Raums
 * im Bereich der Loggia); null ohne Raum.
 */
export function loggiaRoomDepth(part: FpModel, b: FpModelBalcony): number | null {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  const room = b.roomId ? part.rooms.find((r) => r.id === b.roomId) : undefined;
  if (!w || !room) return null;
  const len = wallLen(w);
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
  const inS = -wallOutside(part, w);
  let best: number | null = null;
  const t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
  for (const id of room.wallIds) {
    const o = part.walls.find((x) => x.id === id);
    if (!o || o.id === w.id) continue;
    const ol = wallLen(o);
    if (!(ol > 0) || Math.abs(((o.b[0] - o.a[0]) * ey - (o.b[1] - o.a[1]) * ex) / ol) > 0.02) continue;
    const acr = (p: FpModelPt) => inS * (-(p[0] - w.a[0]) * ey + (p[1] - w.a[1]) * ex);
    const alo = (p: FpModelPt) => (p[0] - w.a[0]) * ex + (p[1] - w.a[1]) * ey;
    const d = acr(o.a);
    if (d <= w.thickness / 2 + 0.3) continue;
    const s0 = Math.min(alo(o.a), alo(o.b)), s1 = Math.max(alo(o.a), alo(o.b));
    if (s1 <= t0 + 0.05 || s0 >= t1 - 0.05) continue;
    const clear = d - o.thickness / 2 - w.thickness / 2;
    if (best === null || clear < best) best = clear;
  }
  return best === null ? null : r3(best);
}

/** größte Tiefe einer Loggia von Hand (m ab Außenkante): bis LOGGIA_HAND_CLEAR_M vor die Gegenwand des Raums; ohne Raumtiefe 6 m */
export function loggiaMaxDepth(part: FpModel, b: FpModelBalcony): number {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  const rd = loggiaRoomDepth(part, b);
  if (!w || rd === null) return 6;
  return r3(Math.max(LOGGIA_MIN_DEPTH_M, rd + w.thickness - loggiaWall(w) - LOGGIA_HAND_CLEAR_M));
}

/**
 * Loggia wie einen Raum an ihren Wänden ändern (Nutzer 13.12.2026: „Die Loggia sollte sich mit ihren Wänden und Fenstern genauso
 * bearbeiten lassen wie andere Räume auch“): Rückwand (`back`) um `delta` nach innen bzw. außen → Tiefe; Seitenwand `a` bzw. `b`
 * um `delta` längs der Fassadenwand → Breite und Lage. Rastet auf dem Ausbauraster und an den Raumseiten ein; von Hand so groß
 * wie gewünscht (Nutzer 13.12.2026): Breite ≥ 1,50 m und ≥ Fenstertür samt Pfeilern bis zur ganzen Breite des Raumabschnitts, Tiefe
 * ≥ 1,25 m bis kurz vor die Gegenwand (loggiaMaxDepth). Null, wenn es nicht geht.
 */
export function loggiaResize(part: FpModel, b: FpModelBalcony, edge: 'back' | 'a' | 'b' | 'front', delta: number, /** Seitenkante einrasten (Fassadenraster), sonst 6,25-cm-Raster */ snapEdge?: (t: number) => number): { t: number; width: number; depth: number; project: number } | null {
  if (!isRecess(b) || !Number.isFinite(delta)) return null;
  const s = balconyStretch(part, b);
  if (!s) return null;
  const grid = (x: number) => Math.round(x / LOGGIA_GRID_M) * LOGGIA_GRID_M;
  const project = loggiaProject(b);
  if (edge === 'back') {
    // von Hand so tief wie gewünscht (Nutzer 13.12.2026): bis kurz vor die Gegenwand des Raums
    const hi = Math.max(loggiaMaxDepth(part, b), b.depth);
    const lo = project > 0.005 ? Math.max(LOGGIA_MIN_RECESS_M, LOGGIA_MIN_DEPTH_M - project) : LOGGIA_MIN_DEPTH_M;
    const depth = r3(Math.max(lo, Math.min(hi, grid(b.depth + delta))));
    return keepSkew(part, b, { t: b.t, width: b.width, depth, project });
  }
  if (edge === 'front') {
    // Vorderkante nach außen (delta > 0) → Auskragung wie ein Balkon; ganz zurück → reine Loggia
    let p = r3(Math.max(0, Math.min(LOGGIA_MAX_PROJECT_M, grid(project + delta))));
    if (p < LOGGIA_GRID_M) p = 0;
    if (!recessOk(b.depth, p)) p = r3(Math.max(p, LOGGIA_MIN_DEPTH_M - b.depth));
    if (!recessOk(b.depth, p)) return null;
    return keepSkew(part, b, { t: b.t, width: b.width, depth: b.depth, project: p });
  }
  let t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
  // die Fenstertüren passen mit ihren Pfeilern hinein
  const minW = Math.max(LOGGIA_MIN_WIDTH_M, ...balconyWindows(part, b).map((f) => f.width + 2 * OPENING_PIER_M));
  if (edge === 'a') {
    t0 = (snapEdge ?? grid)(t0 + delta);
    if (Math.abs(t0 - s[0]) <= LOGGIA_SIDE_SNAP_M || t0 < s[0]) t0 = s[0];
    t0 = Math.min(t0, t1 - minW);
  } else {
    t1 = (snapEdge ?? grid)(t1 + delta);
    if (Math.abs(t1 - s[1]) <= LOGGIA_SIDE_SNAP_M || t1 > s[1]) t1 = s[1];
    t1 = Math.max(t1, t0 + minW);
  }
  if (t0 < s[0] - 0.011 || t1 > s[1] + 0.011) return null;
  t0 = Math.max(t0, s[0]); t1 = Math.min(t1, s[1]);
  const width = r3(t1 - t0), t = r3((t0 + t1) / 2);
  if (clash(part, b, t, width)) return null;
  return keepSkew(part, b, { t, width, depth: b.depth, project });
}

/**
 * Loggia in der Tiefe verschieben (Nutzer 13.12.2026: „Loggien sollten sich auch in der Tiefe verschieben lassen“): Einschnitt und
 * Auskragung wandern gemeinsam (`inward` > 0 nach innen), die Freisitztiefe bleibt. Nach außen entsteht eine Teil-Loggia; null, wenn der
 * Einschnitt zu flach (dann wird es ein Balkon) bzw. zu tief würde
 */
export function loggiaShift(part: FpModel, b: FpModelBalcony, inward: number): { t: number; width: number; depth: number; project: number } | null {
  if (!isRecess(b) || !Number.isFinite(inward)) return null;
  const grid = (x: number) => Math.round(x / LOGGIA_GRID_M) * LOGGIA_GRID_M;
  const total = b.depth + loggiaProject(b);
  let depth = r3(Math.min(total, grid(b.depth + inward)));
  const hi = Math.max(loggiaMaxDepth(part, b), b.depth);
  if (depth > hi) depth = r3(hi);
  if (depth < LOGGIA_MIN_RECESS_M - EPS) return null;
  const project = r3(Math.max(0, total - depth));
  if (project > LOGGIA_MAX_PROJECT_M + EPS || !recessOk(depth, project)) return null;
  return keepSkew(part, b, { t: b.t, width: b.width, depth, project });
}

/** Seiten a, b der Loggia mit eigener Wand (nicht bündig an einer Raumseite) */
export function loggiaSides(part: FpModel, b: FpModelBalcony): [boolean, boolean] {
  const s = roomStretch(part, b);
  if (!s) return [true, true];
  return [b.t - b.width / 2 > s[0] + 0.05, b.t + b.width / 2 < s[1] - 0.05];
}
/** Zahl der neuen Seitenwände einer Loggia: Seiten, die nicht an einer Raumseite liegen */
export function loggiaSideWalls(part: FpModel, b: FpModelBalcony): number {
  const [a, c] = loggiaSides(part, b);
  return (a ? 1 : 0) + (c ? 1 : 0);
}
/** Stärke, die die Seitenwände a/b dem Raum nehmen (m): eigene Wand bis zur Außenwandstärke, an einer Innenwand nur der Zuschlag */
export function loggiaSideLoss(part: FpModel, b: FpModelBalcony): [number, number] {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  const T = w ? loggiaWall(w) : 0;
  const s = roomStretch(part, b);
  const [sa, sb] = loggiaSides(part, b);
  if (!s) return [sa ? T : 0, sb ? T : 0];
  return [sa ? r3(Math.min(T, b.t - b.width / 2 - s[0])) : 0, sb ? r3(Math.min(T, s[1] - b.t - b.width / 2)) : 0];
}
/** Stärke der Wände um die Loggia (m): wie die Fassadenwand (Außenwand gegen Außenluft) */
export const loggiaWall = (w: Pick<FpModelWall, 'thickness'>): number => w.thickness;
/** Fläche, die die Loggia dem Raum dahinter nimmt (m²): Breite samt neuer Seitenwände × Tiefe ab Außenkante */
export function loggiaRoomLoss(part: FpModel, b: FpModelBalcony): number {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w || !isRecess(b)) return 0;
  // Tiefe ab Außenkante; die Rückwand steht dahinter, die Fassadenwand davor entfällt: dem Raum fehlt genau die Tiefe
  const [la, lb] = loggiaSideLoss(part, b);
  if (!isSkewed(b)) return r2((b.width + la + lb) * b.depth);
  // schräg: Einschnitt samt Seitenwänden (Gehrung), ohne Rückwand
  return r2(Math.abs(ringArea(offsetRing(loggiaQuad(b), [0, lb, 0, la]))));
}

/** Umriss des Freisitzes gebäudelokal (vier Ecken): Balkon vor der Wand, Loggia von der Außenkante nach innen */
export function balconyPolygon(part: FpModel, b: FpModelBalcony): PtM[] | null {
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  if (!w) return null;
  const out = wallOutside(part, w);
  let o0: number, o1: number;
  if (isRecess(b)) {
    const face = (out * w.thickness) / 2, pr = loggiaProject(b);
    const P = ([t, d]: LoggiaPt) => fpModelToBuilding(part.frame, fpWallPoint(w, t, face - out * d));
    const [fa, fb, bb, ba] = loggiaQuad(b);
    // vorn die Auskragung (rechtwinklig), hinten der Einschnitt (ggf. schräg)
    if (pr <= 0.005) return [P(fa!), P(fb!), P(bb!), P(ba!)];
    const front = [P([fa![0], -pr]), P([fb![0], -pr])];
    return isSkewed(b) ? [...front, P(fb!), P(bb!), P(ba!), P(fa!)] : [...front, P(bb!), P(ba!)];
  } else { o0 = b.offset; o1 = b.offset + (Math.abs(b.offset) > 1e-3 ? Math.sign(b.offset) : out) * b.depth; }
  const B = (t: number, off: number) => fpModelToBuilding(part.frame, fpWallPoint(w, t, off));
  return [B(b.t - b.width / 2, o0), B(b.t + b.width / 2, o0), B(b.t + b.width / 2, o1), B(b.t - b.width / 2, o1)];
}

/** Balkon verschieben bzw. Balkon ↔ Loggia; false, wenn die Operation nicht passt */
export function applyBalconyOp(parts: FpModel[], op: BalconyOp, touchedWalls: Set<string>): boolean {
  const hit = findBalcony(parts, op.id);
  if (!hit || !balconyEditable(hit.b)) return false;
  const { part, b, w } = hit;
  const shift = (t: number) => {
    const d = t - b.t;
    for (const f of balconyWindows(part, b)) {
      const p = windowPartner(part, f);
      f.t = r3(f.t + d);
      if (p) p.t = f.t;
    }
    b.t = t;
  };
  if (op.op === 'balcony.move') {
    const t = clampBalconyT(part, b, op.t);
    if (t === null || Math.abs(t - op.t) > 0.011) return false;
    shift(t);
  } else if (op.kind === 'loggia') {
    if (w.kind !== 'aussen' || w.facade === 'galerie') return false;
    const s = balconyStretch(part, b);
    if (!s) return false;
    let width = r3(op.width ?? b.width), t = op.t ?? b.t;
    const depth = r3(op.depth ?? Math.max(b.depth, LOGGIA_DEPTH_M));
    // bündig an der Raumseite (auch ältere Bearbeitungen, die noch an der Innenwand endeten): vor die eigene Seitenwand rücken
    const rs = roomStretch(part, b);
    if (rs) {
      let t0 = t - width / 2, t1 = t + width / 2;
      if (t0 < s[0] && t0 > rs[0] - 0.011) t0 = s[0];
      if (t1 > s[1] && t1 < rs[1] + 0.011) t1 = s[1];
      width = r3(t1 - t0); t = r3((t0 + t1) / 2);
    }
    const project = r3(Math.max(0, op.project ?? (isRecess(b) ? loggiaProject(b) : 0)));
    if (!(width >= LOGGIA_MIN_WIDTH_M - EPS) || !recessOk(depth, project) || project > LOGGIA_MAX_PROJECT_M + EPS || depth > loggiaMaxDepth(part, { ...b, t, width }) + 0.011) return false;
    if (t - width / 2 < s[0] - 0.011 || t + width / 2 > s[1] + 0.011 || clash(part, b, t, width)) return false;
    // schräge Loggia: Versatz der hinteren Ecken (fehlt = bleibt, null = rechtwinklig)
    const sk = op.skew === null ? undefined : op.skew ?? (isRecess(b) ? b.skew : undefined);
    const skew = sk && sk.some((x) => Math.abs(x) > 1e-4) ? (sk.map(r3) as [number, number, number, number]) : undefined;
    if (skew && (!skew.every(Number.isFinite) || !loggiaSkewOk(part, b, { t, width, depth, project, skew }))) return false;
    // die Fenstertür muss hinter der Loggia liegen: sonst bliebe sie ohne Freisitz
    const wins = balconyWindows(part, b);
    if (!b.was) b.was = { width: b.width, depth: b.depth, offset: b.offset, areaM2: b.areaM2 };
    const share = freisitzShare(b.was);
    // Fenstertüren in die Loggia holen (Mitte der Loggia, wenn sie sonst daneben lägen)
    // (mit Pfeiler zu den Seitenwänden der Loggia)
    for (const f of wins) {
      const room = width / 2 - f.width / 2 - OPENING_PIER_M;
      if (Math.abs(f.t - t) <= room + EPS) continue;
      const p = windowPartner(part, f);
      f.t = room >= 0 ? r3(Math.max(t - room, Math.min(t + room, f.t))) : r3(t);
      if (p) p.t = f.t;
    }
    b.kind = 'loggia'; b.recess = true; b.t = r3(t); b.width = width; b.depth = depth; b.offset = 0;
    if (project > 0.005) b.project = project; else delete b.project;
    if (skew) b.skew = skew; else delete b.skew;
    b.areaM2 = r2(loggiaFloorArea(b) * share);
  } else {
    if (!isRecess(b) || !b.was) return false;
    const was = b.was;
    const L = wallLen(w);
    const t = r3(Math.max(was.width / 2, Math.min(L - was.width / 2, op.t ?? b.t)));
    if (clash(part, { ...b, kind: 'balcony' }, t, was.width)) return false;
    // Fenstertüren bleiben, wo sie sind; der Balkon muss sie überdecken
    const wins = balconyWindows(part, b);
    const lo = Math.min(...wins.map((f) => f.t - f.width / 2), t), hi = Math.max(...wins.map((f) => f.t + f.width / 2), t);
    const tc = r3(Math.max(hi - was.width / 2, Math.min(lo + was.width / 2, t)));
    b.kind = 'balcony'; delete b.recess; delete b.was; delete b.project; delete b.skew;
    b.t = wins.length && hi - lo <= was.width ? tc : t; b.width = was.width; b.depth = was.depth; b.offset = was.offset; b.areaM2 = was.areaM2;
  }
  clearRecessEdges(parts, part, w.id);
  touchedWalls.add(w.id);
  markLightRoom(parts, b.roomId);
  return true;
}

/**
 * Fenster, die über der Kante einer eingezogenen Loggia lägen (recessEdges), rücken auf die nächste freie Lage in ihrem Raumabschnitt –
 * ganz in die Loggia oder ganz daneben; passt es nirgends, entfällt das Fenster (eine Balkontür bleibt in der Loggia).
 */
export function clearRecessEdges(parts: FpModel[], part: FpModel, wallId: string): void {
  const edges = recessEdges(part, wallId);
  if (!edges.length) return;
  const P = OPENING_PIER_M;
  const over = (f: FpModelWindow) => edges.some((e) => f.t + f.width / 2 > e.lo - P + EPS && f.t - f.width / 2 < e.hi + P - EPS);
  // 1. Balkontüren bleiben am Freisitz: über einer Kante rücken sie ganz in ihre Loggia
  for (const f of part.windows) {
    const p = windowPartner(part, f);
    if (f.wallId !== wallId || !p || !over(f)) continue;
    const b = part.balconies.find((x) => isRecess(x) && x.facadeWallId === wallId && Math.abs(x.t - f.t) <= x.width / 2 + EPS);
    if (!b) continue;
    const room = b.width / 2 - f.width / 2 - P;
    f.t = p.t = room >= 0 ? r3(Math.max(b.t - room, Math.min(b.t + room, f.t))) : r3(b.t);
    markLightRoom(parts, f.roomId);
  }
  // 2. übrige Fenster über einer Kante oder ohne Pfeiler zu einer anderen Öffnung: nächste freie Lage im Raumabschnitt, sonst entfällt es
  const openings = () => [...part.doors, ...part.windows, ...(part.openings ?? [])].filter((o) => o.wallId === wallId);
  for (const f of [...part.windows]) {
    if (f.wallId !== wallId || windowPartner(part, f)) continue;
    const tight = openings().some((o) => o.id !== f.id && Math.abs(o.t - f.t) < (o.width + f.width) / 2 + P - EPS);
    if (!over(f) && !tight) continue;
    const s = wallStretch(part, wallId, f.t);
    const t = s ? clampOpeningT(part, wallId, f.width, f.t, new Set([f.id]), s) : null;
    if (t !== null) f.t = t;
    else part.windows = part.windows.filter((x) => x.id !== f.id);
    markLightRoom(parts, f.roomId);
  }
}

const centroid = (r: readonly PtM[]): PtM => r.reduce((s, p) => ({ x: s.x + p.x / r.length, y: s.y + p.y / r.length }), { x: 0, y: 0 });
const same = (a: FpModelBalcony, b: FpModelBalcony): boolean =>
  a.kind === b.kind && !!a.recess === !!b.recess && Math.abs(a.t - b.t) < 1e-4 && Math.abs(a.width - b.width) < 1e-4 && Math.abs(a.depth - b.depth) < 1e-4 && Math.abs(loggiaProject(a) - loggiaProject(b)) < 1e-4 && loggiaSkew(a).every((x, i) => Math.abs(x - loggiaSkew(b)[i]!) < 1e-4) && a.facadeWallId === b.facadeWallId;

/**
 * Flächen und Freisitze der Wohnungen den bearbeiteten Balkonen nachführen (nach allen Operationen, auf dem Ergebnis):
 *  - Freisitz der Wohnung (units[].freisitze): Polygon, Art und angerechnete Fläche des verschobenen bzw. umgewandelten Freisitzes;
 *  - eingezogene Loggia: Raumfläche (Modell und Wohnung) um die Fläche der Loggia samt Seitenwänden kleiner.
 * Ohne geänderten Freisitz dieselben `units`. Verändert `parts` (Raumflächen des Modells).
 */
export function finishBalconies(parts: FpModel[], baseParts: readonly FpModel[], units: FpUnit[]): FpUnit[] {
  let out = units;
  const own = () => { if (out === units) out = units.map((u) => ({ ...u, rooms: u.rooms.map((r) => ({ ...r })), freisitze: (u.freisitze ?? []).map((f) => ({ ...f })) })); return out; };
  parts.forEach((part, pi) => {
    const base = baseParts[pi];
    for (const b of part.balconies) {
      const b0 = base?.balconies.find((x) => x.id === b.id);
      if (!b0 || same(b, b0)) continue;
      const poly = balconyPolygon(part, b), poly0 = base ? balconyPolygon(base, b0) : null;
      const room = b.roomId ? part.rooms.find((r) => r.id === b.roomId) : undefined;
      if (!poly || !poly0) continue;
      // Wohnung: über den Raum des Freisitzes, sonst über die Lage des bisherigen Freisitzes
      const c0 = centroid(poly0);
      let ui = room ? dtoRoomAt(units, part.frame, room.at)?.ui ?? -1 : -1;
      let fi = -1, best = Infinity;
      const scan = (k: number) => (units[k]!.freisitze ?? []).forEach((f, i) => {
        if (f.polygon.length < 3) return;
        const c = centroid(f.polygon), d = Math.hypot(c.x - c0.x, c.y - c0.y);
        if (d < best) { best = d; fi = i; ui = k; }
      });
      if (ui >= 0) scan(ui);
      if (fi < 0 || best > 1.5) { best = Infinity; fi = -1; units.forEach((_, k) => scan(k)); }
      if (fi >= 0 && best <= 1.5) {
        const u = own()[ui]!;
        u.freisitze[fi] = { kind: b.kind, polygon: poly, areaM2: r2(b.areaM2), ...(isRecess(b) && isSkewed(b) ? { slanted: true as const } : {}) };
      }
      // Raumfläche hinter der Loggia
      const loss = loggiaRoomLoss(part, b) - (base ? loggiaRoomLoss(base, b0) : 0);
      if (room && Math.abs(loss) > 0.004) {
        const hit = dtoRoomAt(units, part.frame, room.at);
        room.areaM2 = r3(Math.max(0, room.areaM2 - loss));
        if (hit) {
          const r = own()[hit.ui]!.rooms[hit.ri]!;
          r.areaM2 = r2(Math.max(0, r.areaM2 - loss));
        }
      }
      // Raumgrenze hinter der Loggia (Nutzer 13.12.2026: „Die Raumgrenzen sollten sich … anpassen“): Umriss ohne Loggia samt Wänden
      if (room && isRecess(b)) {
        const hit = dtoRoomAt(units, part.frame, room.at);
        const cut = roomBehindFreisitz(part, units, b);
        if (hit && cut) {
          own()[hit.ui]!.rooms[hit.ri]!.polygon = cut;
          // Bezugspunkt des Raums in der Loggia: hinter die Loggia setzen, sonst fände ihn dtoRoomAt nicht mehr
          const w = part.walls.find((x) => x.id === b.facadeWallId);
          if (w && dtoRoomAt(out, part.frame, room.at)?.ri !== hit.ri) {
            const o = wallOutside(part, w);
            const at = fpWallPoint(w, b.t, (o * w.thickness) / 2 - o * (loggiaDepthRange(b)[1] + loggiaWall(w) + 0.6));
            const h2 = dtoRoomAt(out, part.frame, at);
            if (h2 && h2.ui === hit.ui && h2.ri === hit.ri) room.at = [r3(at[0]), r3(at[1])];
          }
        }
      }
    }
  });
  return out;
}

/** Anstoßende Innenwände im Bereich der Loggia (sie verböten den Einschnitt): keine, weil die Loggia im Raumabschnitt bleibt */
export const loggiaJoints = (part: FpModel, b: FpModelBalcony): number =>
  wallJoints(part, b.facadeWallId ?? '').filter((j) => j.at > b.t - b.width / 2 + 0.05 && j.at < b.t + b.width / 2 - 0.05).length;

/**
 * Umriss des Raums hinter dem Freisitz (gebäudelokal) zum Neu-Einrichten (Nutzer 13.12.2026: „Möbel hinter der Loggia auch umstellen“):
 * Raumpolygon der Variante, bei einer Loggia ohne ihre Fläche samt Seiten- und Rückwand. Null ohne Raum.
 */
export function roomBehindFreisitz(part: FpModel, units: readonly FpUnit[], b: FpModelBalcony): PtM[] | null {
  const room = b.roomId ? part.rooms.find((r) => r.id === b.roomId) : undefined;
  const w = part.walls.find((x) => x.id === b.facadeWallId);
  const hit = room ? dtoRoomAt(units, part.frame, room.at) : null;
  const poly = hit ? units[hit.ui]?.rooms[hit.ri]?.polygon : undefined;
  if (!room || !w || !poly || poly.length < 3) return null;
  if (!isRecess(b)) return poly.map((p) => ({ ...p }));
  const out = wallOutside(part, w), T = loggiaWall(w);
  const face = (out * w.thickness) / 2;
  // Einschnitt samt Seiten- und Rückwand (bei schräger Loggia auf Gehrung), vorn bis vor die Außenkante
  const cut = offsetRing(loggiaQuad(b), [0.05, T, T, T]).map(([t, d]) => fpModelToBuilding(part.frame, fpWallPoint(w, t, face - out * d)));
  const res = robustClip((ring) => polygonClipping.difference([ring(poly)], [ring(cut)]));
  const rings = res.map((pg) => fromRing(pg[0]!)).filter((r) => r.length >= 3);
  const area = (r: readonly PtM[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
  return rings.sort((a, c) => area(c) - area(a))[0] ?? null;
}
