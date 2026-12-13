// Fassade bearbeiten (Fassadenwerkzeug, Ansicht „Fenster und Balkone“): die Fassadenseiten eines Gebäudes als Abwicklung aus dem
// Bauteilmodell der Grundrisse. Je Seite die Außenwände einer Ebene mit ihren Fenstern, Türen und Freisitzen, in Koordinaten der
// Ansicht (u nach rechts von außen gesehen, m). Die Bearbeitung selbst läuft über die Planoperationen (window.*, balcony.*), damit
// Grundriss, 3D und Kennzahlen aus derselben Quelle folgen.
import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelBalcony, type FpModelWall, type FpModelWindow, type FpUnit, type PtM } from './floorPlanDto';
import { snapWindowRaster, type RasterSpec } from '@plotra/planedit/planRaster';
import { balconyEditable, isRecess, wallOutside, clampBalconyT, snapLoggia, LOGGIA_DEPTH_M } from '@plotra/planedit/planBalcony';
import { WINDOW_WIDTHS, clampWindowT, placeNewWindow, roomOnWall, snapWindowT, wallJoints, windowPartner } from './planOpening';
import type { PlanOp } from './planEditTypes';

export interface EditBlock { blockIndex: number; parts: FpModel[]; units: readonly FpUnit[] }

interface Ref { blockIndex: number; partIndex: number }
export interface EditWall extends Ref {
  wall: FpModelWall;
  /** Lage der Wandenden in der Ansicht (u0 < u1) */
  u0: number;
  u1: number;
  /** u je Meter Wandlage t (Vorzeichen: Wandachse läuft in der Ansicht nach rechts oder links) */
  k: number;
  /** u bei t = 0 */
  uA: number;
  /** Wand zum Laubengang */
  gallery: boolean;
  /** Achsen der anstoßenden Innenwände (Raumgrenzen) */
  joints: number[];
}
export interface EditWindow extends Ref { id: string; wallId: string; u: number; t: number; width: number; sill: number; height: number; french: boolean; /** Tür zum Freisitz */ door: boolean; /** liegt hinter einer eingezogenen Loggia */ recessed: boolean }
export interface EditDoor extends Ref { id: string; u: number; width: number; height: number; entrance: boolean; recessed: boolean }
export interface EditBalcony extends Ref { id: string; wallId: string; u: number; t: number; width: number; depth: number; /** Teil-Loggia: Auskragung vor die Fassade (m) */ project: number; loggia: boolean; recess: boolean; editable: boolean }
export interface EditSide {
  key: string;
  /** Außennormale und Richtung nach rechts (gebäudelokal) */
  n: PtM;
  e: PtM;
  /** Abstand der Außenflucht vom Ursprung längs n und Lage von u = 0 längs e (gebäudelokal, m) */
  d: number;
  origin: number;
  width: number;
  walls: EditWall[];
  windows: EditWindow[];
  doors: EditDoor[];
  balconies: EditBalcony[];
  /** Abschnitte der Seite */
  blocks: number[];
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const isFacade = (w: FpModelWall): boolean => w.thickness > 0 && (w.kind === 'aussen' || w.facade === 'galerie');

/** Abschnitt lässt sich in der Ansicht bearbeiten: Bauteilmodell vorhanden und nicht als zurückgedrehte Zeichnung (schiefe Ecke) */
export const editableParts = (parts: readonly FpModel[] | null | undefined): parts is FpModel[] => !!parts?.length && !parts.some((p) => p.skew?.rectified);

/**
 * Fassadenseiten: Außenwände gleicher Richtung in einer Ebene (± 1,5 m, damit Vor- und Rücksprünge einer Seite beisammen bleiben),
 * die längste zuerst. Wände ohne erkennbare Außenseite bleiben weg.
 */
export function facadeSides(blocks: readonly EditBlock[]): EditSide[] {
  interface Raw { ref: Ref; w: FpModelWall; a: PtM; b: PtM; n: PtM; d: number; part: FpModel }
  const raw: Raw[] = [];
  for (const bl of blocks) {
    bl.parts.forEach((part, partIndex) => {
      for (const w of part.walls) {
        if (!isFacade(w)) continue;
        const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        if (!(L > 0.3)) continue;
        const s = wallOutside(part, w);
        const off = (s * w.thickness) / 2;
        const B = (t: number, o: number): PtM => fpModelToBuilding(part.frame, fpWallPoint(w, t, o));
        const a = B(0, off), b = B(L, off);
        const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1;
        const m0 = B(L / 2, off), m1 = B(L / 2, off + s);
        let n: PtM = { x: -ey / len, y: ex / len };
        if (n.x * (m1.x - m0.x) + n.y * (m1.y - m0.y) < 0) n = { x: -n.x, y: -n.y };
        raw.push({ ref: { blockIndex: bl.blockIndex, partIndex }, w, a, b, n, d: a.x * n.x + a.y * n.y, part });
      }
    });
  }
  const groups: { n: PtM; d: number; len: number; items: Raw[] }[] = [];
  for (const r of raw.sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))) {
    const g = groups.find((x) => x.n.x * r.n.x + x.n.y * r.n.y > 0.985 && Math.abs(x.d - (r.a.x * x.n.x + r.a.y * x.n.y)) < 1.5);
    const len = Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y);
    if (g) { g.items.push(r); g.len += len; }
    else groups.push({ n: r.n, d: r.d, len, items: [r] });
  }
  const sides: EditSide[] = [];
  for (const g of groups.sort((p, q) => q.len - p.len)) {
    const e: PtM = { x: -g.n.y, y: g.n.x };
    const U = (p: PtM): number => p.x * e.x + p.y * e.y;
    const min = Math.min(...g.items.flatMap((r) => [U(r.a), U(r.b)]));
    const side: EditSide = { key: '', n: g.n, e, d: g.d, origin: min, width: 0, walls: [], windows: [], doors: [], balconies: [], blocks: [] };
    for (const r of g.items) {
      const L = Math.hypot(r.w.b[0] - r.w.a[0], r.w.b[1] - r.w.a[1]);
      const uA = U(r.a) - min, uB = U(r.b) - min, k = (uB - uA) / L;
      const u = (t: number): number => r3(uA + k * t);
      const recess = r.part.balconies.filter((b) => isRecess(b) && b.facadeWallId === r.w.id);
      const behind = (t: number): boolean => recess.some((b) => Math.abs(b.t - t) <= b.width / 2);
      side.walls.push({ ...r.ref, wall: r.w, u0: r3(Math.min(uA, uB)), u1: r3(Math.max(uA, uB)), k, uA, gallery: r.w.facade === 'galerie', joints: wallJoints(r.part, r.w.id).filter((j) => j.at > 0.3 && j.at < L - 0.3).map((j) => u(j.at)) });
      if (!side.blocks.includes(r.ref.blockIndex)) side.blocks.push(r.ref.blockIndex);
      for (const f of r.part.windows) {
        if (f.wallId !== r.w.id) continue;
        side.windows.push({ ...r.ref, id: f.id, wallId: f.wallId, u: u(f.t), t: f.t, width: f.width, sill: f.frenchDoor ? 0 : f.sill, height: f.height, french: f.frenchDoor, door: !!windowPartner(r.part, f), recessed: behind(f.t) });
      }
      for (const d of r.part.doors) {
        if (d.wallId !== r.w.id || (d.kind !== 'freisitz' && d.kind !== 'wohnungseingang')) continue;
        if (d.kind === 'freisitz' && r.part.windows.some((f) => f.wallId === d.wallId && Math.abs(f.t - d.t) < 0.02)) continue;
        side.doors.push({ ...r.ref, id: d.id, u: u(d.t), width: d.width, height: d.height > 1.8 ? d.height : 2.2, entrance: d.kind === 'wohnungseingang', recessed: behind(d.t) });
      }
      for (const b of r.part.balconies) {
        if (b.facadeWallId !== r.w.id || b.width < 0.3) continue;
        side.balconies.push({ ...r.ref, id: b.id, wallId: r.w.id, u: u(b.t), t: b.t, width: b.width, depth: b.depth, project: isRecess(b) ? Math.max(0, b.project ?? 0) : 0, loggia: b.kind === 'loggia', recess: isRecess(b), editable: balconyEditable(b) });
      }
    }
    side.width = r3(Math.max(...side.walls.map((w) => w.u1)));
    side.walls.sort((p, q) => p.u0 - q.u0);
    side.blocks.sort((p, q) => p - q);
    side.key = `${Math.round((Math.atan2(g.n.y, g.n.x) * 180) / Math.PI)}:${Math.round(g.d * 2)}`;
    sides.push(side);
  }
  return sides;
}

/** Wand der Seite unter der Lage u (bei Überdeckung die schmalste) und die Lage t auf ihrer Achse */
export function wallAt(side: EditSide, u: number): { wall: EditWall; t: number } | null {
  const hit = side.walls.filter((w) => u >= w.u0 && u <= w.u1).sort((p, q) => p.u1 - p.u0 - (q.u1 - q.u0))[0];
  return hit ? { wall: hit, t: (u - hit.uA) / hit.k } : null;
}

const partOf = (blocks: readonly EditBlock[], r: Ref): FpModel | null => blocks.find((b) => b.blockIndex === r.blockIndex)?.parts[r.partIndex] ?? null;
const wallOf = (side: EditSide, r: Ref, wallId: string): EditWall | undefined => side.walls.find((w) => w.blockIndex === r.blockIndex && w.partIndex === r.partIndex && w.wall.id === wallId);

/** Fenster um `du` (m in der Ansicht) ziehen: Operation auf dem Achsraster der Wand, sonst so weit es geht; null ohne Änderung */
export function dragWindow(blocks: readonly EditBlock[], side: EditSide, f: EditWindow, du: number, raster?: (part: FpModel, wallId: string) => RasterSpec): PlanOp | null {
  const part = partOf(blocks, f), w = wallOf(side, f, f.wallId);
  const mf = part?.windows.find((x) => x.id === f.id);
  if (!part || !w || !mf) return null;
  const want = mf.t + du / w.k;
  // auf dem Fassadenraster der Seite (Nutzer 13.12.2026), ohne Raster nach der Generatorregel
  const t = (raster ? snapWindowRaster(part, mf, want, raster(part, mf.wallId)) : snapWindowT(part, mf, want)) ?? clampWindowT(part, mf, want);
  return t === null || Math.abs(t - mf.t) < 0.001 ? null : { op: 'window.move', id: f.id, t };
}

/** Breite des Fensters ändern, Mitte möglichst halten; null, wenn die Breite dort nicht passt */
export function resizeWindow(blocks: readonly EditBlock[], f: EditWindow, width: number): PlanOp | null {
  const part = partOf(blocks, f);
  const mf = part?.windows.find((x) => x.id === f.id);
  if (!part || !mf || Math.abs(width - mf.width) < 0.001) return null;
  const t = clampWindowT(part, mf, mf.t, width);
  return t === null ? null : { op: 'window.resize', id: f.id, width, ...(Math.abs(t - mf.t) > 0.001 ? { t } : {}) };
}

/** übliche Fensterbreite eines Abschnitts (häufigste Katalogbreite der Brüstungsfenster), sonst 1,135 m */
export function usualWindowWidth(parts: readonly FpModel[]): number {
  const n = new Map<number, number>();
  for (const p of parts) for (const f of p.windows) if (!f.frenchDoor && (WINDOW_WIDTHS as readonly number[]).includes(f.width)) n.set(f.width, (n.get(f.width) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1.135;
}

/** Stelle für ein neues Fenster unter der Lage u: auf der Wand dieser Seite, im Raum dahinter; null ohne Platz */
export function newWindowAt(blocks: readonly EditBlock[], side: EditSide, u: number, raster?: (part: FpModel, wallId: string) => RasterSpec): { blockIndex: number; wallId: string; t: number; width: number; u: number } | null {
  const hit = wallAt(side, u);
  if (!hit) return null;
  const bl = blocks.find((b) => b.blockIndex === hit.wall.blockIndex), part = bl?.parts[hit.wall.partIndex];
  if (!bl || !part) return null;
  const roomId = roomOnWall(part, bl.units, hit.wall.wall.id, hit.t);
  if (!roomId) return null;
  const spot = placeNewWindow(part, bl.units, roomId, fpWallPoint(hit.wall.wall, hit.t), usualWindowWidth(bl.parts));
  if (!spot || spot.wallId !== hit.wall.wall.id) return null;
  if (raster) {
    // neues Fenster auf das Raster: nächste Rasterlage am Zeiger, wo es passt
    const probe: FpModelWindow = { id: '\u0000neu', wallId: spot.wallId, t: spot.t, width: spot.width, height: 1.3, sill: 0.9, roomId, frenchDoor: false };
    const t = snapWindowRaster({ ...part, windows: [...part.windows, probe] }, probe, hit.t, raster(part, spot.wallId));
    if (t !== null) spot.t = t;
  }
  return { blockIndex: bl.blockIndex, ...spot, u: r3(hit.wall.uA + hit.wall.k * spot.t) };
}

/** Tiefe (m ab Außenkante nach innen), ab der ein gezogener Balkon zur Loggia wird bzw. vor der Fassade wieder zum Balkon */
export const LOGGIA_PULL_IN_M = 0.5;
export const LOGGIA_PULL_OUT_M = 0.4;

/**
 * Freisitz ziehen: `du` längs der Fassade, `inward` = Lage des Zeigers quer zur Fassade (m, positiv in die Wohnung). Ein Balkon, der
 * in die Wohnung gezogen wird, rastet an passender Stelle als Loggia ein; eine Loggia, die vor die Fassade gezogen wird, wird wieder
 * zum Balkon; sonst verschiebt sich der Freisitz längs der Wand. `snap` nennt, woran die Loggia eingerastet ist.
 */
export function dragBalcony(blocks: readonly EditBlock[], side: EditSide, b: EditBalcony, du: number, inward: number | null): { op: PlanOp | null; snap?: 'a' | 'b' | 'full' | 'free'; blocked?: boolean } {
  const part = partOf(blocks, b), w = wallOf(side, b, b.wallId);
  const mb: FpModelBalcony | undefined = part?.balconies.find((x) => x.id === b.id);
  if (!part || !w || !mb || !b.editable) return { op: null };
  const want = mb.t + du / w.k;
  if (inward !== null && !b.recess && inward > LOGGIA_PULL_IN_M) {
    const s = snapLoggia(part, mb, want, Math.max(mb.depth, LOGGIA_DEPTH_M));
    if (!s) return { op: null, blocked: true };
    return { op: { op: 'balcony.set', id: b.id, kind: 'loggia', t: s.t, width: s.width, depth: s.depth, project: s.project }, snap: s.at };
  }
  if (inward !== null && b.recess && inward < -LOGGIA_PULL_OUT_M) return { op: { op: 'balcony.set', id: b.id, kind: 'balcony', t: r3(want) } };
  const t = clampBalconyT(part, mb, want);
  return { op: t === null || Math.abs(t - mb.t) < 0.001 ? null : { op: 'balcony.move', id: b.id, t } };
}

export type { FpModelWindow };
export type { RasterSpec };
