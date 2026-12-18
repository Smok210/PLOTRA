// Assistent bearbeitet Grundrisse (Dok. 113, K1/K2): reine, deterministische Bausteine für die Werkzeuge des Assistenten (apps/api
// lib/agent/planTools.ts) und die Beschriftung im Plan-Blatt (apps/web).
//
//   describePlan     Grundriss als kompakter Text für das Sprachmodell: Wohnungen W1…, Räume, Wände, Türen, Fenster (und Möbel) mit ihren
//                    Kennungen aus dem Bauteilmodell (r5, w28, d3, f1, m7 – stabil über Bearbeitungen), Himmelsrichtungen statt
//                    Koordinaten, Spielräume der Wände, Befunde
//   planActions      Befehle in Nutzersprache (Räume tauschen, Raum vergrößern, Wand verschieben, zusammenlegen, teilen …) → dieselben
//                    Operationen wie die Oberfläche; jeder Befehl ein Rückgängig-Schritt (Gruppe g<n>:ai[:art])
//   summarizeChange  Vorher/Nachher in Zeilen: Raumflächen, Wohnungen, Befunde
//   planRefMarks     Lage der Kurznamen im Plan (Modellrahmen) für die Beschriftung im Plan-Blatt
//
// Himmelsrichtungen: Modellrahmen → gebäudelokal (frame) → Welt (Drehung des Gebäudes in Grad, gegen den Uhrzeigersinn; x = Ost, y = Nord).

import { fpModelToBuilding, type FpModel, type FpModelPt, type FpModelWall, type FpUnit, type FpVariant } from './floorPlanDto.js';
import { applyPlanOps, checkPlanEdit, dtoRoomOf, freeDoorT, partOfRoom, type PlanIssue } from './planEdit.js';
import type { PlanOp } from './planEditTypes.js';
import { graphAndFaces, faceAt } from './planGraph/faces.js';
import { roomRemoval, isRemovableWall } from './planGraphOps.js';
import { isEditableWall, wallChain, wallMoveRange } from './planWall.js';
import { wallPushPlan, roomWalls } from './planRoomPush.js';
import { roomMinArea, WET_TYPES } from './planRoomMove.js';
import { roomDragPlan, roomDragStep } from './planRoomDrag.js';
import { withModelAreas } from './planAreas.js';
import { withEditedMetrics } from './planMetrics.js';
import { diffPlanRooms } from './compare.js';
import { autoFinish } from './planComplete.js';
import { DEFAULT_ROOM_LABEL } from './planRoomEdit.js';

type Pt = [number, number];

// ---------------------------------------------------------------------------------------------------------------- Richtungen

export const COMPASS8 = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'] as const;
export type Compass = (typeof COMPASS8)[number];
const COMPASS_DE: Record<Compass, string> = { E: 'O', NE: 'NO', N: 'N', NW: 'NW', W: 'W', SW: 'SW', S: 'S', SE: 'SO' };

/** lineare Abbildung Modellrahmen → gebäudelokal (1 m Modell → Vektor im Gebäude) */
function frameAxes(frame: FpModel['frame']): { u: Pt; v: Pt } {
  const s = 1 / 100;
  return { u: [(frame.ox.x - frame.o.x) * s, (frame.ox.y - frame.o.y) * s], v: [(frame.oy.x - frame.o.x) * s, (frame.oy.y - frame.o.y) * s] };
}
/** Richtung im Modellrahmen → Welt (Ost, Nord), nicht normiert */
export function modelDirToWorld(frame: FpModel['frame'], rotationDeg: number, d: Pt): Pt {
  const { u, v } = frameAxes(frame);
  const bx = u[0] * d[0] + v[0] * d[1], by = u[1] * d[0] + v[1] * d[1];
  const r = (rotationDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [bx * c - by * s, bx * s + by * c];
}
/** Welt-Richtung (Ost, Nord) → Modellrahmen, normiert */
export function worldDirToModel(frame: FpModel['frame'], rotationDeg: number, w: Pt): Pt {
  const r = (-rotationDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const bx = w[0] * c - w[1] * s, by = w[0] * s + w[1] * c;
  const { u, v } = frameAxes(frame);
  const det = u[0] * v[1] - v[0] * u[1];
  if (Math.abs(det) < 1e-12) return [0, 0];
  const x = (bx * v[1] - v[0] * by) / det, y = (u[0] * by - bx * u[1]) / det;
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}
export function compassOf(w: Pt): Compass {
  return COMPASS8[Math.round(((Math.atan2(w[1], w[0]) * 180) / Math.PI + 360) / 45) % 8]!;
}
const COMPASS_ALIASES: Record<string, Compass> = {
  e: 'E', east: 'E', o: 'E', ost: 'E', osten: 'E', n: 'N', north: 'N', nord: 'N', norden: 'N', w: 'W', west: 'W', westen: 'W', s: 'S', south: 'S', sued: 'S', süd: 'S', sueden: 'S', süden: 'S',
  ne: 'NE', no: 'NE', northeast: 'NE', nordost: 'NE', nordosten: 'NE', nw: 'NW', northwest: 'NW', nordwest: 'NW', nordwesten: 'NW', se: 'SE', so: 'SE', southeast: 'SE', suedost: 'SE', südost: 'SE', südosten: 'SE', sw: 'SW', southwest: 'SW', suedwest: 'SW', südwest: 'SW', südwesten: 'SW',
};
export function parseCompass(s: string | undefined | null): Compass | null {
  if (!s) return null;
  // „nach Süden“, „towards the north“, „Richtung Nordost“
  const t = s.trim().toLowerCase().replace(/^(nach|richtung|in richtung|gen|towards?|to)\s+(the\s+|den\s+|dem\s+)?/, '');
  return COMPASS_ALIASES[t.replace(/[-\s]/g, '')] ?? null;
}
const compassVec = (c: Compass): Pt => { const a = (COMPASS8.indexOf(c) * 45 * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; };
/** Verlauf einer Linie (Richtung modulo 180°) */
function runOf(w: Pt): string {
  const a = ((Math.round(((Math.atan2(w[1], w[0]) * 180) / Math.PI + 360) / 45) % 4) + 4) % 4;
  return ['E–W', 'NE–SW', 'N–S', 'NW–SE'][a]!;
}

// ---------------------------------------------------------------------------------------------------------------- Geometrie

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r1 = (n: number): number => Math.round(n * 10) / 10;
const f2 = (n: number): string => r2(n).toFixed(2);
const sub = (a: readonly number[], b: readonly number[]): Pt => [a[0]! - b[0]!, a[1]! - b[1]!];
const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
const len = (a: Pt): number => Math.hypot(a[0], a[1]);
const wallLen = (w: Pick<FpModelWall, 'a' | 'b'>): number => len(sub(w.b, w.a));
/** linke Normale der Wand a→b (Richtung positiver Verschiebung von wall.move) */
const leftNormal = (w: Pick<FpModelWall, 'a' | 'b'>): Pt => { const d = sub(w.b, w.a); const l = len(d) || 1; return [-d[1] / l, d[0] / l]; };
const mid = (w: Pick<FpModelWall, 'a' | 'b'>): Pt => [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];

/** lichte Fläche eines Raums (Fläche des Wandgraphen) */
function roomFace(part: FpModel, roomId: string) {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r) return null;
  try {
    return faceAt(graphAndFaces(part.walls as never).faces, r.at as never);
  } catch {
    return null;
  }
}
/** lichte Breite × Länge eines Rings: Rechteck um den Ring längs seiner längsten Kante */
function ringDims(r: readonly Pt[]): { w: number; l: number } {
  let best = { w: 0, l: 0, e: -1 };
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const e = len(sub(q, p));
    if (e <= best.e) continue;
    const d = sub(q, p), u: Pt = [d[0] / e, d[1] / e], n: Pt = [-u[1], u[0]];
    const su = r.map((x) => dot(sub(x, p), u)), sn = r.map((x) => dot(sub(x, p), n));
    const d1 = Math.max(...su) - Math.min(...su), d2 = Math.max(...sn) - Math.min(...sn);
    best = { w: Math.min(d1, d2), l: Math.max(d1, d2), e };
  }
  return { w: best.w, l: best.l };
}
/** Seite des Punkts zur Wand: >0 links */
const sideOf = (w: Pick<FpModelWall, 'a' | 'b'>, p: readonly number[]): number => { const d = sub(w.b, w.a), q = sub(p, w.a); return d[0] * q[1] - d[1] * q[0]; };
/** Räume links und rechts einer Wand: aus den Raumverweisen der Wand, sonst aus den Wandlisten der Räume (Trenn-, Kern-, Außenwände) */
function sidesOf(part: FpModel, w: FpModelWall): { left: string | null; right: string | null } {
  let left = w.roomLeft ?? null, right = w.roomRight ?? null;
  if (left && right) return { left, right };
  for (const r of part.rooms) {
    if (!r.wallIds.includes(w.id) || r.id === left || r.id === right) continue;
    if (sideOf(w, r.at) > 0) left ??= r.id;
    else right ??= r.id;
  }
  return { left, right };
}

// ---------------------------------------------------------------------------------------------------------------- Zustand

/** bearbeiteter Stand eines Abschnitts: Ausgangsfassung (mit Modellflächen) + Operationen */
export interface PlanState {
  base: FpVariant;
  ops: PlanOp[];
  variant: FpVariant;
  parts: FpModel[];
  skipped: number;
}

/** Ausgangsfassung mit Raumflächen aus dem Modell (wie Editor und Server) */
export const agentBase = (base: FpVariant): FpVariant => withModelAreas(base);

/** Stand nach den Operationen (Ausgangsfassung aus agentBase); null ohne lesbares Bauteilmodell */
export function planStateOf(base: FpVariant, ops: readonly PlanOp[]): PlanState | null {
  const res = applyPlanOps(base, ops);
  if (!res.parts) return null;
  return { base, ops: [...ops], variant: withEditedMetrics(res.variant, base), parts: res.parts, skipped: res.skipped };
}

/** Wohnungskennung für das Modell: u3 → W3 */
/**
 * Raumnummer wie im Plan-Blatt (Nutzer 10.12.2026: „R 2.1, 2.2“): Wohnung . laufende Nummer des Raums in der Wohnung (Reihenfolge der
 * Räume der Variante); Räume ohne Wohnung (Treppenhaus) ohne Nummer
 */
export function roomNumber(v: Pick<FpVariant, 'units'>, part: FpModel, roomId: string): string | null {
  const hit = dtoRoomOf(v, part, roomId);
  if (!hit) return null;
  const u = v.units[hit.ui];
  return u ? `${u.no ?? u.index}.${hit.ri + 1}` : null;
}
export const unitRef = (unitId: string | null | undefined): string | null => (unitId ? `W${unitId.replace(/^u/i, '')}` : null);
const unitIdOf = (ref: string): string => `u${ref.replace(/^w/i, '')}`;

const allRooms = (parts: readonly FpModel[]) => parts.flatMap((p) => p.rooms.map((r) => ({ part: p, room: r })));
const labelOf = (s: Pick<PlanState, 'variant'>, part: FpModel, roomId: string): string => {
  const hit = dtoRoomOf(s.variant, part, roomId);
  return hit?.room.label || part.rooms.find((r) => r.id === roomId)?.type || roomId;
};
const areaOf = (s: Pick<PlanState, 'variant'>, part: FpModel, roomId: string): number => {
  const hit = dtoRoomOf(s.variant, part, roomId);
  return hit?.room.areaM2 ?? part.rooms.find((r) => r.id === roomId)?.areaM2 ?? 0;
};

// ---------------------------------------------------------------------------------------------------------------- Beschreibung

export interface DescribeOptions {
  /** Drehung des Gebäudes in Grad (Szenario), für Himmelsrichtungen */
  rotationDeg?: number;
  furniture?: boolean;
  /** Koordinaten (Modellrahmen, m) von Raumpunkten und Wandenden – für freie Operationen (wall.draw, node.move) */
  geometry?: boolean;
  /** Befunde der Live-Prüfung (checkPlanEdit) */
  issues?: readonly PlanIssue[];
  /** Landesrecht für die Live-Prüfung (Rettungsfenster) */
  state?: string | null;
}

export interface PlanDescription {
  axes: string;
  units: { ref: string; type: string; livingAreaM2: number; persons?: number; rooms: string[] }[];
  /** Räume ohne Wohnung (Treppenhaus, Flur, Laubengang) */
  common: string[];
  walls: string[];
  doors: string[];
  windows: string[];
  furniture?: string[];
  issues: string[];
  totals: { units: number; livingAreaM2: number; mix: Record<string, number> };
}

const KIND_EN: Record<string, string> = { innen: 'inner wall', trenn: 'party wall (between apartments)', kern: 'core wall', aussen: 'outer wall', bruestung: 'parapet', schacht: 'shaft wall', virtuell: 'open boundary (no wall)' };

/** Grundriss als Text für das Modell */
export function describePlan(s: PlanState, opts: DescribeOptions = {}): PlanDescription {
  const rot = opts.rotationDeg ?? 0;
  const p0 = s.parts[0]!;
  const cx = compassOf(modelDirToWorld(p0.frame, rot, [1, 0])), cy = compassOf(modelDirToWorld(p0.frame, rot, [0, 1]));
  const compassAt = (part: FpModel, d: Pt): Compass => compassOf(modelDirToWorld(part.frame, rot, d));
  const units = new Map<string, PlanDescription['units'][number]>();
  const common: string[] = [];
  const name = (part: FpModel, id: string | null | undefined): string => (id ? `${id} ${labelOf(s, part, id)}` : 'outside');
  for (const part of s.parts) {
    for (const r of part.rooms) {
      const label = labelOf(s, part, r.id);
      const area = areaOf(s, part, r.id);
      const face = roomFace(part, r.id);
      const dims = face ? ringDims(face.clear as Pt[]) : null;
      const facades = new Set<Compass>();
      const own = new Set([...r.wallIds, ...(face?.wallIds ?? []), ...part.windows.filter((f) => f.roomId === r.id).map((f) => f.wallId)]);
      for (const w of part.walls) {
        if ((w.kind !== 'aussen' && w.kind !== 'bruestung') || !(own.has(w.id) || w.roomLeft === r.id || w.roomRight === r.id)) continue;
        const n = leftNormal(w);
        facades.add(compassAt(part, sideOf(w, r.at) > 0 ? [-n[0], -n[1]] : n));
      }
      const wins = part.windows.filter((f) => f.roomId === r.id).map((f) => {
        const w = part.walls.find((x) => x.id === f.wallId);
        return w ? `${f.id}${f.frenchDoor ? '(door)' : ''}` : f.id;
      });
      const doors = part.doors.filter((d) => d.rooms.includes(r.id)).map((d) => {
        const other = d.rooms[0] === r.id ? d.rooms[1] : d.rooms[0];
        return `${d.id}→${other ?? 'outside'}`;
      });
      const nb = new Set<string>();
      for (const w of part.walls) {
        if (w.kind === 'aussen' || w.kind === 'bruestung') continue;
        const sd = sidesOf(part, w);
        if (sd.left === r.id && sd.right) nb.add(sd.right);
        if (sd.right === r.id && sd.left) nb.add(sd.left);
      }
      nb.delete(r.id);
      const bits = [
        `${r.id} ${label} [${r.type}] ${f2(area)} m²`,
        (() => { const no = roomNumber(s.variant, part, r.id); return no ? `number R ${no}` : null; })(),
        dims && dims.w > 0 ? `clear ${f2(dims.w)}×${f2(dims.l)} m` : null,
        facades.size ? `facade ${[...facades].join('/')}` : 'interior (no facade)',
        wins.length ? `windows ${wins.join(', ')}` : null,
        doors.length ? `doors ${doors.join(', ')}` : null,
        nb.size ? `next to ${[...nb].map((id) => name(part, id)).join(', ')}` : null,
        opts.geometry ? `at (${f2(r.at[0])}, ${f2(r.at[1])})` : null,
      ].filter(Boolean);
      const line = bits.join(' · ');
      const ref = unitRef(r.unitId);
      if (!ref) { common.push(line); continue; }
      let u = units.get(ref);
      if (!u) {
        const hit = dtoRoomOf(s.variant, part, r.id);
        const du = hit ? s.variant.units[hit.ui] : undefined;
        u = { ref, type: du?.unitType ?? '?', livingAreaM2: r1((du as { woflvM2?: number } | undefined)?.woflvM2 ?? 0), ...(du?.persons ? { persons: du.persons } : {}), rooms: [] };
        units.set(ref, u);
      }
      u.rooms.push(line);
    }
  }
  const walls: string[] = [];
  const doors: string[] = [];
  const windows: string[] = [];
  const furniture: string[] = [];
  for (const part of s.parts) {
    for (const w of part.walls) {
      const editable = isEditableWall(w);
      if (!editable && w.kind !== 'virtuell') continue;
      const d = sub(w.b, w.a);
      const sd = sidesOf(part, w);
      const between = `${name(part, sd.left)} | ${name(part, sd.right)}`;
      let move = 'fixed';
      if (editable) {
        const chain = wallChain(part, w.id);
        if (chain) {
          const [lo, hi] = wallMoveRange(part, chain);
          const n = leftNormal(w);
          const clamp = (x: number) => (Number.isFinite(x) ? f2(x) : '∞');
          move = `move ${clamp(lo)}…+${clamp(hi)} m (+ = towards ${compassAt(part, n)})`;
        }
      }
      const removable = w.kind === 'virtuell' ? '' : isRemovableWall(part, w.id) ? ' · removable' : '';
      walls.push([
        `${w.id} ${KIND_EN[w.kind] ?? w.kind} ${f2(wallLen(w))} m`,
        between,
        `runs ${runOf(modelDirToWorld(part.frame, rot, d))}`,
        move + removable,
        opts.geometry ? `a(${f2(w.a[0])}, ${f2(w.a[1])}) b(${f2(w.b[0])}, ${f2(w.b[1])})` : null,
      ].filter(Boolean).join(' · '));
    }
    for (const d of part.doors) {
      const kind = d.kind === 'innen' ? '' : ` ${d.kind}`;
      doors.push(`${d.id}${kind} ${name(part, d.rooms[0])} ↔ ${name(part, d.rooms[1])} · ${f2(d.width)} m · ${d.swing === 'sliding' ? 'sliding' : `swing ${d.swing}${d.swingInto ? ` into ${d.swingInto}` : ''}`} · on ${d.wallId} at t=${f2(d.t)}`);
    }
    for (const f of part.windows) {
      const w = part.walls.find((x) => x.id === f.wallId);
      let face = '';
      if (w) {
        const n = leftNormal(w);
        const at = part.rooms.find((r) => r.id === f.roomId)?.at;
        face = ` · facade ${compassAt(part, at && sideOf(w, at) > 0 ? [-n[0], -n[1]] : n)}`;
      }
      windows.push(`${f.id}${f.frenchDoor ? ' French door' : ''} ${name(part, f.roomId)} · ${f2(f.width)} m wide · sill ${f2(f.sill)}${face} · on ${f.wallId} at t=${f2(f.t)}`);
    }
    if (opts.furniture) {
      for (const f of part.furniture) {
        if (f.group !== undefined && f.group !== f.id) continue;
        const members = part.furniture.filter((x) => x.group === f.id && x.id !== f.id).length;
        furniture.push(`${f.id} ${f.type} ${f2(f.w)}×${f2(f.d)} m in ${f.roomId}${members ? ` (+${members} attached)` : ''} · wall ${f.refWallId ?? '–'} t=${f2(f.t)} rot ${f.rotation}°`);
      }
    }
  }
  const issues = (opts.issues ?? checkPlanEdit(applyPlanOps(s.base, s.ops), s.ops, { state: opts.state ?? null }))
    .slice(0, 25)
    .map((i) => `${i.severity === 'hint' ? 'hint' : 'error'} ${i.code} ${i.id}${i.other ? `/${i.other}` : ''}: ${i.message_de}`);
  const mix: Record<string, number> = {};
  let living = 0;
  for (const u of s.variant.units) { mix[u.unitType] = (mix[u.unitType] ?? 0) + 1; living += (u as { woflvM2?: number }).woflvM2 ?? 0; }
  return {
    axes: `Model frame in metres: +x points ${cx}, +y points ${cy}. Wall "move" ranges are metres along the wall's left normal; t = metres from the wall's start point a.`,
    units: [...units.values()].sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1))),
    common,
    walls,
    doors,
    windows,
    ...(opts.furniture ? { furniture } : {}),
    issues,
    totals: { units: s.variant.units.length, livingAreaM2: r1(living), mix },
  };
}

// ---------------------------------------------------------------------------------------------------------------- Verweise

export class PlanRefError extends Error {}

const TYPE_ALIASES: Record<string, string> = {
  bad: 'BAD', bathroom: 'BAD', bath: 'BAD', badezimmer: 'BAD', wc: 'WC', toilet: 'WC', gästewc: 'WC', kueche: 'KUECHE', küche: 'KUECHE', kitchen: 'KUECHE',
  wohnen: 'WOHNEN', wohnzimmer: 'WOHNEN', living: 'WOHNEN', livingroom: 'WOHNEN', wohnkueche: 'WOHNKUECHE', wohnküche: 'WOHNKUECHE', essen: 'ESSEN', dining: 'ESSEN',
  schlafen: 'SCHLAFEN', schlafzimmer: 'SCHLAFEN', bedroom: 'SCHLAFEN', zimmer: 'ZIMMER', kinderzimmer: 'ZIMMER', room: 'ZIMMER', arbeitszimmer: 'ZIMMER',
  diele: 'DIELE', hall: 'DIELE', entrance: 'DIELE', flur: 'FLUR', corridor: 'FLUR', abstell: 'ABSTELL', abstellraum: 'ABSTELL', storage: 'ABSTELL', hwr: 'HWR', utility: 'HWR', hauswirtschaftsraum: 'HWR',
};
/** Raumart aus einem Wort (Code, deutsch, englisch); null wenn unbekannt */
export function roomTypeOf(word: string | undefined | null): string | null {
  if (!word) return null;
  const w = word.trim();
  if (/^[A-Z_]{2,}$/.test(w)) return w;
  return TYPE_ALIASES[w.toLowerCase().replace(/[\s/-]/g, '')] ?? null;
}

/** Raum aus einem Verweis: Modellkennung (r5) oder Wohnung + Art bzw. Name (W2.Bad, W2 Zimmer#2) */
export function resolveRoom(s: PlanState, ref: string): { part: FpModel; id: string } {
  const r = ref.trim();
  const direct = allRooms(s.parts).find((x) => x.room.id === r);
  if (direct) return { part: direct.part, id: r };
  const no = /^R\s*(\d+)\s*\.\s*(\d+)$/i.exec(r);
  if (no) {
    const hit = allRooms(s.parts).find((x) => roomNumber(s.variant, x.part, x.room.id) === `${no[1]}.${no[2]}`);
    if (!hit) throw new PlanRefError(`Room "${ref}" not found – room numbers are R <apartment>.<n> as listed in the floor plan description.`);
    return { part: hit.part, id: hit.room.id };
  }
  const m = /^(W\d+)\s*[.:\s]\s*(.+?)(?:\s*#\s*(\d+))?$/i.exec(r);
  if (!m) throw new PlanRefError(`Room "${ref}" not found. Use a room id from the floor plan description (e.g. r5) or apartment + room (e.g. W2.Bad).`);
  const unit = unitIdOf(m[1]!);
  const want = m[2]!.trim();
  const type = roomTypeOf(want);
  const inUnit = allRooms(s.parts).filter((x) => x.room.unitId === unit);
  if (!inUnit.length) throw new PlanRefError(`Apartment ${m[1]} not found in this section.`);
  let hits = inUnit.filter((x) => labelOf(s, x.part, x.room.id).toLowerCase() === want.toLowerCase());
  if (!hits.length && type) hits = inUnit.filter((x) => x.room.type === type);
  if (!hits.length) hits = inUnit.filter((x) => labelOf(s, x.part, x.room.id).toLowerCase().startsWith(want.toLowerCase()));
  const list = inUnit.map((x) => `${x.room.id} ${labelOf(s, x.part, x.room.id)}`).join(', ');
  if (!hits.length) throw new PlanRefError(`No room "${want}" in ${m[1]}. Rooms there: ${list}.`);
  const k = m[3] ? Number(m[3]) - 1 : hits.length === 1 ? 0 : -1;
  if (k < 0 || k >= hits.length) throw new PlanRefError(`"${ref}" is ambiguous: ${hits.map((x) => `${x.room.id} ${labelOf(s, x.part, x.room.id)} ${f2(areaOf(s, x.part, x.room.id))} m²`).join(', ')}. Use the room id.`);
  return { part: hits[k]!.part, id: hits[k]!.room.id };
}

/**
 * Wand aus einem Verweis. Die Kennungen (w28) sieht der Nutzer nicht (Nutzer 10.12.2026: „Wände gar nicht sichtbar beschriften, der
 * KI-Assistent soll anhand von Beschreibungen selbst erkennen, welche Wand gemeint ist“) – daher auch:
 *   – die beiden Räume, die sie trennt: „r1|r4“, „W2.Bad|W2.Küche“, „R 2.1|R 2.3“,
 *   – Raum und Außenseite: „W2.Wohnen|outside“ (auch außen/Fassade),
 *   – Raum und Himmelsrichtung: „W2.Wohnen N“, „R 2.1 Süd“, „north wall of W2.Bad“ (Wand des Raums auf dieser Seite).
 */
export function resolveWall(s: PlanState, ref: string, rot = 0): { part: FpModel; wall: FpModelWall } {
  const r = ref.trim();
  for (const part of s.parts) { const w = part.walls.find((x) => x.id === r); if (w) return { part, wall: w }; }
  const pick = (part: FpModel, list: FpModelWall[]): FpModelWall | null => [...list].sort((x, y) => Number(isEditableWall(y)) - Number(isEditableWall(x)) || wallLen(y) - wallLen(x))[0] ?? null;
  const m = /^(.+?)\s*\|\s*(.+)$/.exec(r);
  if (m) {
    const a = resolveRoom(s, m[1]!);
    if (/^(outside|outdoor|exterior|facade|façade|au(ss|ß)en|fassade|draußen|street|stra(ss|ß)e)$/i.test(m[2]!.trim())) {
      const w = pick(a.part, roomWalls(a.part, a.id).filter((x) => x.kind === 'aussen' || x.kind === 'bruestung'));
      if (!w) throw new PlanRefError(`${a.id} has no outer wall.`);
      return { part: a.part, wall: w };
    }
    const b = resolveRoom(s, m[2]!);
    if (a.part !== b.part) throw new PlanRefError(`${a.id} and ${b.id} lie in different parts of the plan – they share no wall.`);
    const between = a.part.walls.filter((w) => { const sd = sidesOf(a.part, w); return (sd.left === a.id && sd.right === b.id) || (sd.left === b.id && sd.right === a.id); });
    if (!between.length) throw new PlanRefError(`${a.id} and ${b.id} share no wall.`);
    return { part: a.part, wall: pick(a.part, between)! };
  }
  // Raum + Himmelsrichtung, in beliebiger Reihenfolge („W2.Wohnen N“, „north wall of W2.Wohnen“, „Nordwand R 2.1“)
  const words = r.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const dir = parseCompass(words[i]!.replace(/(wand|wall|seite|side)$/i, ''));
    if (!dir) continue;
    const roomRef = words.filter((_, k) => k !== i).filter((x) => !/^(wall|wand|seite|side|of|von|vom|des|der|die|im|in|the|room|raum)$/i.test(x)).join(' ');
    if (!roomRef) continue;
    let R: { part: FpModel; id: string };
    try { R = resolveRoom(s, roomRef); } catch { continue; }
    const at = R.part.rooms.find((x) => x.id === R.id)!.at;
    const want = worldDirToModel(R.part.frame, rot, compassVec(dir));
    const hits = roomWalls(R.part, R.id).filter((w) => { const n = leftNormal(w); const out: Pt = sideOf(w, at) > 0 ? [-n[0], -n[1]] : n; return dot(out, want) > 0.7; });
    const w = pick(R.part, hits);
    if (!w) throw new PlanRefError(`${R.id} has no wall on its ${dir} side.`);
    return { part: R.part, wall: w };
  }
  throw new PlanRefError(`Wall "${ref}" not found. Describe it by the two rooms it separates (W2.Bad|W2.Küche, r1|r4), a room and outside (W2.Wohnen|outside) or a room and its side (W2.Wohnen N); wall ids (w28) work too.`);
}

// ---------------------------------------------------------------------------------------------------------------- Befehle

/** Raumverweis: Modellkennung oder Wohnung + Art/Name; mit forUnits auch nur die Art/der Name */
export type RoomRefStr = string;
export type PlanAction =
  | { do: 'swap_rooms'; a: RoomRefStr; b: RoomRefStr; force?: boolean }
  | { do: 'move_room'; room: RoomRefStr; into?: RoomRefStr; option?: number }
  | { do: 'resize_room'; room: RoomRefStr; area?: number; by?: number; side?: string }
  | { do: 'move_wall'; wall: string; delta?: number; distance?: number; towards?: string; push?: boolean; line?: boolean }
  | { do: 'merge_rooms'; rooms: RoomRefStr[]; type?: string; label?: string }
  | { do: 'remove_room'; room: RoomRefStr; into?: RoomRefStr }
  | { do: 'split_room'; room: RoomRefStr; direction?: string; share?: number; newArea?: number; side?: string; at?: [number, number]; type?: string; label?: string; door?: boolean }
  | { do: 'set_room'; room: RoomRefStr; type?: string; label?: string }
  | { do: 'add_door'; between: [RoomRefStr, RoomRefStr]; width?: number }
  | { do: 'add_window'; room: RoomRefStr; facade?: string; width?: number; frenchDoor?: boolean }
  | { do: 'op'; op: Record<string, unknown> };
export type PlanActionWithScope = PlanAction & { forUnits?: string[] | string };

export interface ActionOutcome {
  index: number;
  /** Befehl, ggf. für eine Wohnung aus forUnits */
  action: string;
  ok: boolean;
  note: string;
  ops: number;
  /** Auswahl, wenn der Befehl ohne Angabe mehrdeutig ist (Raum versetzen) */
  options?: string[];
}

export interface PlanActionsInput {
  /** Ausgangsfassung (agentBase) */
  base: FpVariant;
  /** bisherige Operationen */
  prior: readonly PlanOp[];
  rotationDeg?: number;
  /** Kennungen, die im Abschnitt schon vergeben sind (Wände, Türen, …): neue Kennungen meiden sie */
  taken?: (id: string) => boolean;
  /** jeden Befehl wie im Editor vervollständigen (Tür, Belichtung, Einrichtung, Möbel ordnen; planComplete.ts autoFinish); Vorgabe an */
  auto?: boolean;
}

const GROUP_N = /^g(\d+)/;
/** nächste Gruppennummer nach den Operationen */
const nextGroup = (ops: readonly PlanOp[]): number => 1 + Math.max(0, ...ops.map((o) => Number(GROUP_N.exec(o.group ?? '')?.[1] ?? 0)));
/** Gruppe eines Befehls des Assistenten */
export const aiGroup = (n: number, kind?: string): string => (kind ? `g${n}:ai:${kind}` : `g${n}:ai`);
export const isAiGroup = (g: string | undefined): boolean => /^g\d+:ai(?::|$)/.test(g ?? '');

/** alle Kennungen eines Stands (für neue, freie Kennungen) */
function idsOf(parts: readonly FpModel[]): Set<string> {
  const out = new Set<string>();
  for (const p of parts) for (const list of [p.walls, p.doors, p.windows, p.openings ?? [], p.furniture, p.rooms, p.balconies] as { id: string }[][]) for (const x of list) out.add(x.id);
  return out;
}

/** Wohnungen eines Abschnitts, auf die ein Befehl mit forUnits wirkt */
function scopeUnits(s: PlanState, scope: string[] | string): string[] {
  const all = [...new Set(allRooms(s.parts).map((x) => x.room.unitId).filter((u): u is string => !!u))].map((u) => unitRef(u)!).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  if (Array.isArray(scope)) return scope.map((x) => x.trim().toUpperCase());
  const sc = scope.trim();
  if (/^all$/i.test(sc)) return all;
  const like = /^(?:like|sameAs)\s*:\s*(W\d+)$/i.exec(sc);
  if (like) {
    const sig = (ref: string): string => {
      const uid = unitIdOf(ref);
      const rooms = allRooms(s.parts).filter((x) => x.room.unitId === uid);
      const hit = rooms[0] ? dtoRoomOf(s.variant, rooms[0].part, rooms[0].room.id) : null;
      const t = hit ? s.variant.units[hit.ui]?.unitType : '?';
      return `${t}|${rooms.map((x) => x.room.type).sort().join(',')}`;
    };
    const want = sig(like[1]!.toUpperCase());
    return all.filter((u) => sig(u) === want);
  }
  const t = /^type\s*:\s*(\d)\s*(?:zi|rooms?)?$/i.exec(sc) ?? /^(\d)\s*-?\s*(?:zi|zimmer|rooms?)$/i.exec(sc);
  if (t) {
    const want = `${t[1]}Zi`;
    return all.filter((u) => {
      const r = allRooms(s.parts).find((x) => x.room.unitId === unitIdOf(u));
      const hit = r ? dtoRoomOf(s.variant, r.part, r.room.id) : null;
      return hit ? s.variant.units[hit.ui]?.unitType === want : false;
    });
  }
  return sc.split(/[,\s]+/).filter(Boolean).map((x) => x.toUpperCase());
}

/** Raumverweis in einer Wohnung (forUnits): Kennungen bleiben, sonst W<n>.<Verweis> */
const inUnit = (unit: string, ref: string): string => (/^W\d+\s*[.:\s]/i.test(ref) || /^r[\w.~-]*$/.test(ref) ? ref : `${unit}.${ref}`);
function expand(a: PlanActionWithScope, s: PlanState): { unit: string | null; action: PlanAction }[] {
  if (!a.forUnits) return [{ unit: null, action: a }];
  const { forUnits, ...rest } = a;
  return scopeUnits(s, forUnits).map((u) => {
    const x = JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
    for (const k of ['room', 'a', 'b', 'into']) if (typeof x[k] === 'string') x[k] = inUnit(u, x[k] as string);
    if (Array.isArray(x.rooms)) x.rooms = (x.rooms as string[]).map((r) => inUnit(u, r));
    if (Array.isArray(x.between)) x.between = (x.between as string[]).map((r) => inUnit(u, r));
    return { unit: u, action: x as PlanAction };
  });
}

interface StepOut { ops: PlanOp[]; kind?: string; note: string; options?: string[] }

/**
 * Befehle nacheinander in Operationen übersetzen; jeder Befehl wirkt auf den Stand nach den vorigen. Greift ein Befehl nicht (Operationen
 * würden übersprungen) bzw. ist er unklar, bleibt er ohne Wirkung und sein Ergebnis sagt warum – die übrigen laufen weiter.
 */
export function planActions(input: PlanActionsInput, actions: readonly PlanActionWithScope[]): { ops: PlanOp[]; outcomes: ActionOutcome[] } {
  const base = input.base;
  const rot = input.rotationDeg ?? 0;
  const acc: PlanOp[] = [];
  const outcomes: ActionOutcome[] = [];
  let seq = 0;
  actions.forEach((raw, index) => {
    const s0 = planStateOf(base, [...input.prior, ...acc]);
    if (!s0) { outcomes.push({ index, action: raw.do, ok: false, note: 'This floor plan has no component model and cannot be edited – the building needs new floor plans.', ops: 0 }); return; }
    let jobs: { unit: string | null; action: PlanAction }[];
    try {
      jobs = expand(raw, s0);
    } catch (e) {
      outcomes.push({ index, action: raw.do, ok: false, note: (e as Error).message, ops: 0 });
      return;
    }
    if (!jobs.length) outcomes.push({ index, action: raw.do, ok: false, note: `forUnits matched no apartment.`, ops: 0 });
    for (const job of jobs) {
      const label = job.unit ? `${raw.do} (${job.unit})` : raw.do;
      const s = planStateOf(base, [...input.prior, ...acc])!;
      const ids = idsOf(s.parts);
      const newId = (prefix: string): string => {
        let id = '';
        do { id = `ai${prefix}${nextGroup([...input.prior, ...acc])}x${++seq}`; } while (ids.has(id) || ids.has(`${id}.r`) || ids.has(`${id}.d`) || input.taken?.(id));
        ids.add(id);
        return id;
      };
      let out: StepOut;
      try {
        out = step(s, job.action, { rot, newId, priorAll: [...input.prior, ...acc] });
      } catch (e) {
        outcomes.push({ index, action: label, ok: false, note: e instanceof PlanRefError ? e.message : `Failed: ${(e as Error).message}`, ops: 0 });
        continue;
      }
      if (!out.ops.length) { outcomes.push({ index, action: label, ok: false, note: out.note, ops: 0, ...(out.options ? { options: out.options } : {}) }); continue; }
      const g = aiGroup(nextGroup([...input.prior, ...acc]), out.kind);
      const grouped = out.ops.map((o) => ({ ...o, group: g }) as PlanOp);
      const before = applyPlanOps(base, [...input.prior, ...acc]).skipped;
      const after = applyPlanOps(base, [...input.prior, ...acc, ...grouped]);
      if (after.skipped > before) {
        outcomes.push({ index, action: label, ok: false, note: `Not possible on this plan (${after.skipped - before} of ${grouped.length} steps do not apply). ${out.note}`.trim(), ops: 0 });
        continue;
      }
      // Automatik wie im Editor (Nutzerziel 10.12.2026): berührte Räume vervollständigen, im selben Schritt
      let auto: PlanOp[] = [];
      if (input.auto !== false) {
        try {
          auto = autoFinish(base, [...input.prior, ...acc], grouped, { newId: (prefix) => newId(prefix), labelOf: (t) => DEFAULT_ROOM_LABEL[t] ?? t, retypeNew: true }).map((o) => ({ ...o, group: g }) as PlanOp);
          if (auto.length && applyPlanOps(base, [...input.prior, ...acc, ...grouped, ...auto]).skipped > after.skipped) auto = [];
        } catch { auto = []; }
      }
      acc.push(...grouped, ...auto);
      outcomes.push({ index, action: label, ok: true, note: auto.length ? `${out.note} Completed automatically: ${autoNote(auto)}.`.trim() : out.note, ops: grouped.length + auto.length });
    }
  });
  return { ops: acc, outcomes };
}

/** kurze Beschreibung der automatisch ergänzten Operationen (für den Bericht des Assistenten) */
function autoNote(ops: readonly PlanOp[]): string {
  const n = (k: string) => ops.filter((o) => o.op === k).length;
  const parts: string[] = [];
  if (n('room.rename')) parts.push(`${n('room.rename')} room type(s) set`);
  if (n('door.add')) parts.push(`${n('door.add')} door(s) added`);
  if (n('window.add') + n('window.resize')) parts.push(`${n('window.add')} window(s) added, ${n('window.resize')} widened`);
  if (n('furniture.add')) parts.push(`${n('furniture.add')} piece(s) of furniture placed`);
  if (n('furniture.remove')) parts.push(`${n('furniture.remove')} unfitting piece(s) removed`);
  if (n('furniture.move')) parts.push(`${n('furniture.move')} piece(s) rearranged`);
  return parts.join(', ');
}

interface StepCtx { rot: number; newId: (prefix: string) => string; priorAll: PlanOp[] }

function direction(part: FpModel, rot: number, s: string | undefined, from: Pt, st?: PlanState): Pt | null {
  if (!s) return null;
  const c = parseCompass(s);
  if (c) return worldDirToModel(part.frame, rot, compassVec(c));
  if (st) {
    try {
      const r = resolveRoom(st, s);
      const at = r.part.rooms.find((x) => x.id === r.id)!.at;
      const d = sub(at, from);
      const l = len(d);
      return l > 1e-6 ? [d[0] / l, d[1] / l] : null;
    } catch { /* kein Raum */ }
  }
  return null;
}

function step(s: PlanState, a: PlanAction, c: StepCtx): StepOut {
  switch (a.do) {
    case 'set_room': {
      const r = resolveRoom(s, a.room);
      const type = a.type ? roomTypeOf(a.type) ?? a.type.toUpperCase() : undefined;
      if (!type && !a.label) return { ops: [], note: 'set_room needs type or label.' };
      return { ops: [{ op: 'room.set', id: r.id, ...(type ? { type } : {}), ...(a.label ? { label: a.label } : {}) }], note: `${r.id} is now ${a.label ?? type}.` };
    }
    case 'swap_rooms': {
      const A = resolveRoom(s, a.a), B = resolveRoom(s, a.b);
      if (A.part !== B.part) return { ops: [], note: `${A.id} and ${B.id} lie in different parts of the plan.` };
      const ua = A.part.rooms.find((r) => r.id === A.id)!.unitId, ub = B.part.rooms.find((r) => r.id === B.id)!.unitId;
      if (!ua || ua !== ub) return { ops: [], note: 'Only rooms of the same apartment can be swapped.' };
      const plan = roomDragPlan(s.base, c.priorAll, A.part, s.variant.units, A.id);
      const cand = plan.candidates.find((x) => x.kind === 'swap' && x.target === B.id);
      const la = labelOf(s, A.part, A.id), lb = labelOf(s, B.part, B.id);
      if (!cand) {
        if (!a.force) return { ops: [], note: `${la} (${A.id}) and ${lb} (${B.id}) cannot swap: one of them would miss the minimum size or width of the other's room type (${A.id} ${f2(areaOf(s, A.part, A.id))} m², ${B.id} ${f2(areaOf(s, B.part, B.id))} m²). Resize first, or pass force: true to swap anyway.` };
        return { ops: [{ op: 'room.set', id: A.id, type: B.part.rooms.find((r) => r.id === B.id)!.type, label: lb }, { op: 'room.set', id: B.id, type: A.part.rooms.find((r) => r.id === A.id)!.type, label: la }], kind: 'roomswap', note: `Swapped ${la} and ${lb} without checking minimum sizes; furniture stays.` };
      }
      const st = roomDragStep(s.base, c.priorAll, A.part, s.variant.units, plan, cand, (kind) => c.newId(kind === 'wall' ? 'w' : 'm'));
      const far = cand.notes.includes('shaft') ? ' The wet room is now away from the existing pipes (shaft) – mention it.' : '';
      return { ops: st.ops, kind: 'roomswap', note: `Swapped ${la} (${A.id}) and ${lb} (${B.id}); furniture moved along${st.left ? `, ${st.left} pieces stayed at their old place` : ''}.${far}` };
    }
    case 'move_room': {
      const R = resolveRoom(s, a.room);
      const plan = roomDragPlan(s.base, c.priorAll, R.part, s.variant.units, R.id);
      let cands = plan.candidates.filter((x) => x.kind === 'move') as Extract<(typeof plan.candidates)[number], { kind: 'move' }>[];
      if (a.into) { const T = resolveRoom(s, a.into); cands = cands.filter((x) => x.target === T.id); }
      const describe = (x: (typeof cands)[number], k: number): string => {
        const ctr = x.rect.reduce<Pt>((p, q) => [p[0] + q[0] / x.rect.length, p[1] + q[1] / x.rect.length], [0, 0]);
        const tf = roomFace(R.part, x.target);
        const tc = tf ? (tf.clear as Pt[]).reduce<Pt>((p, q, _i, arr) => [p[0] + q[0] / arr.length, p[1] + q[1] / arr.length], [0, 0]) : ctr;
        const where = compassOf(modelDirToWorld(R.part.frame, c.rot, sub(ctr, tc)));
        return `option ${k}: into ${x.target} ${labelOf(s, R.part, x.target)}, ${where} corner, ${f2(x.area)} m² (${f2(x.a)}×${f2(x.b)} m)${x.next ? `, next to ${x.next} ${labelOf(s, R.part, x.next)}` : ''}${x.conflict?.length ? `, furniture conflict (${x.conflict.map((q) => q.type).join(', ')})` : ''}${x.notes.includes('shaft') ? ', away from the shaft' : ''}`;
      };
      if (!cands.length) {
        const why: Record<string, string> = { nounit: 'the room belongs to no apartment', nograph: 'the plan cannot be recalculated from its walls', noneighbor: 'its area cannot go to a neighbour', entrance: 'it holds the apartment entrance', blocked: 'its area cannot go to a neighbour', nospot: 'there is no free spot without new furniture problems' };
        return { ops: [], note: `${labelOf(s, R.part, R.id)} (${R.id}) cannot be moved${a.into ? ' into that room' : ''}: ${why[plan.reason ?? ''] ?? 'no valid spot'}.` };
      }
      if (a.option === undefined && cands.length > 1) return { ops: [], note: `Several spots are possible – choose one with option (ask the user if their wish does not decide it).`, options: cands.slice(0, 12).map(describe) };
      const k = a.option ?? 0;
      const cand = cands[k];
      if (!cand) return { ops: [], note: `option ${k} does not exist (0…${cands.length - 1}).`, options: cands.slice(0, 12).map(describe) };
      const st = roomDragStep(s.base, c.priorAll, R.part, s.variant.units, plan, cand, (kind) => c.newId(kind === 'wall' ? 'w' : 'm'));
      return { ops: st.ops, kind: 'roommove', note: `Moved ${labelOf(s, R.part, R.id)}: ${describe(cand, k).replace(/^option \d+: /, '')}. Its old area went to ${plan.removal?.into ?? 'the neighbour'}. New room ids follow from the new walls – read the plan again before referring to it.${st.left ? ` ${st.left} pieces of furniture stayed.` : ''}` };
    }
    case 'move_wall': {
      const { part, wall } = resolveWall(s, a.wall, c.rot);
      if (!isEditableWall(wall)) return { ops: [], note: `${wall.id} is a ${KIND_EN[wall.kind] ?? wall.kind} and cannot be moved.` };
      let delta = a.delta;
      if (delta === undefined) {
        if (a.distance === undefined || !a.towards) return { ops: [], note: 'move_wall needs delta, or distance with towards (compass direction or a room).' };
        const dir = direction(part, c.rot, a.towards, mid(wall), s);
        if (!dir) return { ops: [], note: `Unknown direction "${a.towards}".` };
        const n = leftNormal(wall);
        const k = dot(dir, n);
        if (Math.abs(k) < 0.2) return { ops: [], note: `${wall.id} runs ${a.towards}-wards – it can only move across its length.` };
        delta = Math.sign(k) * Math.abs(a.distance);
      }
      if (wall.kind === 'kern') return { ops: [{ op: 'core.move', id: wall.id, delta }], note: `Moved the stair core by ${f2(delta)} m.` };
      let ops: PlanOp[];
      let done = delta;
      if (a.push === false) ops = [{ op: 'wall.move', id: wall.id, delta, ...(a.line ? { line: true } : {}) }];
      else { const p = wallPushPlan(s.base, c.priorAll, wall.id, delta, { line: a.line }); ops = p.ops; done = p.delta; }
      if (!ops.length) {
        const chain = wallChain(part, wall.id, { line: a.line });
        const range = chain ? wallMoveRange(part, chain) : null;
        return { ops: [], note: `${wall.id} cannot move that way${range ? ` (free range ${f2(range[0])}…+${f2(range[1])} m)` : ''}.` };
      }
      const pushed = ops.length > 1 ? ` (pushed ${ops.length - 1} wall(s) ahead along)` : '';
      return { ops, note: Math.abs(done - delta) > 0.01 ? `Moved ${wall.id} by ${f2(done)} m – only that much is possible (asked ${f2(delta)} m)${pushed}.` : `Moved ${wall.id} by ${f2(done)} m${pushed}.` };
    }
    case 'resize_room':
      return resizeRoom(s, a, c);
    case 'merge_rooms': {
      if (a.rooms.length < 2) return { ops: [], note: 'merge_rooms needs at least two rooms.' };
      const ids = a.rooms.map((x) => resolveRoom(s, x).id);
      let accOps: PlanOp[] = [];
      for (let guard = 0; guard < ids.length + 2; guard++) {
        const st = planStateOf(s.base, [...c.priorAll, ...accOps]);
        if (!st) break;
        const alive = ids.filter((id) => partOfRoom(st.parts, id));
        if (alive.length <= 1) break;
        let next: PlanOp[] | null = null;
        for (const x of alive) {
          const part = partOfRoom(st.parts, x)!;
          const rm = roomRemoval(part, x, { partial: true });
          if (!('into' in rm)) continue;
          const options = rm.options ?? [{ into: rm.into, ops: rm.ops ?? rm.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true })) }];
          const o = options.find((q) => q.into !== x && alive.includes(q.into));
          if (o) { next = o.ops.map((q) => ({ ...q }) as PlanOp); break; }
        }
        if (!next) break;
        accOps = [...accOps, ...next];
      }
      if (!accOps.length) return { ops: [], note: 'These rooms share no removable wall (only neighbouring rooms of the same apartment can be joined).' };
      const st = planStateOf(s.base, [...c.priorAll, ...accOps]);
      const keep = st ? ids.find((id) => partOfRoom(st.parts, id)) : undefined;
      const type = a.type ? roomTypeOf(a.type) ?? a.type.toUpperCase() : undefined;
      if (keep && (type || a.label)) accOps.push({ op: 'room.set', id: keep, ...(type ? { type } : {}), ...(a.label ? { label: a.label } : {}) });
      const left = st ? ids.filter((id) => partOfRoom(st.parts, id)).length - 1 : 0;
      return { ops: accOps, kind: 'merge', note: `Joined into ${keep ?? 'one room'}${left > 0 ? `; ${left} room(s) share no wall with the others and stay separate` : ''}.` };
    }
    case 'remove_room': {
      const R = resolveRoom(s, a.room);
      const rm = roomRemoval(R.part, R.id, { partial: true, avoid: WET_TYPES });
      if (!('into' in rm)) return { ops: [], note: rm.reason === 'nounit' ? 'Rooms outside apartments cannot be removed.' : `${R.id} shares no removable wall with a neighbour.` };
      let ops: PlanOp[] = (rm.ops ?? rm.walls.map((id): PlanOp => ({ op: 'wall.remove', id, clean: true }))) as PlanOp[];
      let into = rm.into;
      if (a.into) {
        const T = resolveRoom(s, a.into);
        const o = rm.options?.find((x) => x.into === T.id);
        if (!o && rm.into !== T.id) return { ops: [], note: `${R.id} cannot go into ${T.id}; possible: ${(rm.options ?? [{ into: rm.into }]).map((x) => x.into).join(', ')}.` };
        if (o) { ops = o.ops as PlanOp[]; into = o.into; }
      }
      const fin = planStateOf(s.base, [...c.priorAll, ...ops]);
      const keep = fin ? [R.id, into].find((id) => partOfRoom(fin.parts, id)) : undefined;
      const kp = fin && keep ? partOfRoom(fin.parts, keep)! : null;
      return { ops: ops.map((x) => ({ ...x })), kind: 'room', note: `Removed ${labelOf(s, R.part, R.id)} (${R.id}) by joining it with ${into} ${labelOf(s, R.part, into)}; the joined room is ${keep ?? '?'}${fin && kp && keep ? ` ${labelOf(fin, kp, keep)} ${f2(areaOf(fin, kp, keep))} m²` : ''} (the larger room keeps its id; type follows the room that absorbs).` };
    }
    case 'split_room':
      return splitRoom(s, a, c);
    case 'add_door': {
      const A = resolveRoom(s, a.between[0]), B = resolveRoom(s, a.between[1]);
      if (A.part !== B.part) return { ops: [], note: 'The rooms lie in different parts of the plan.' };
      const width = a.width ?? 0.885;
      const walls = A.part.walls.filter((w) => { if (!(w.thickness > 0 && (w.kind === 'innen' || w.kind === 'trenn'))) return false; const sd = sidesOf(A.part, w); return (sd.left === A.id && sd.right === B.id) || (sd.left === B.id && sd.right === A.id); }).sort((x, y) => wallLen(y) - wallLen(x));
      for (const w of walls) {
        const t = freeDoorT(A.part, w.id, width, wallLen(w) / 2);
        if (t !== null) return { ops: [{ op: 'door.add', id: c.newId('d'), wallId: w.id, t, width }], note: `Door ${f2(width)} m between ${A.id} and ${B.id} on ${w.id}.` };
      }
      return { ops: [], note: walls.length ? 'No room for a door on the shared wall.' : `${A.id} and ${B.id} share no inner wall.` };
    }
    case 'add_window': {
      const R = resolveRoom(s, a.room);
      const width = a.width ?? 1.26;
      const want = parseCompass(a.facade);
      const rr = R.part.rooms.find((r) => r.id === R.id)!;
      const own = new Set([...rr.wallIds, ...(roomFace(R.part, R.id)?.wallIds ?? [])]);
      const cands = R.part.walls.filter((w) => w.kind === 'aussen' && (own.has(w.id) || w.roomLeft === R.id || w.roomRight === R.id)).map((w) => {
        const n = leftNormal(w);
        return { w, face: compassOf(modelDirToWorld(R.part.frame, c.rot, sideOf(w, rr.at) > 0 ? [-n[0], -n[1]] : n)) };
      }).filter((x) => !want || x.face === want).sort((x, y) => wallLen(y.w) - wallLen(x.w));
      if (!cands.length) return { ops: [], note: `${R.id} has no outer wall${want ? ` facing ${want}` : ''}.` };
      const w = cands[0]!.w;
      return { ops: [{ op: 'window.add', id: c.newId('f'), wallId: w.id, t: wallLen(w) / 2, width, ...(a.frenchDoor ? { frenchDoor: true } : {}) }], note: `Window ${f2(width)} m in ${R.id} on ${w.id} (${cands[0]!.face}).` };
    }
    case 'op': {
      const op = { ...a.op } as Record<string, unknown>;
      const NEW: Record<string, string> = { 'wall.add': 'w', 'wall.draw': 'w', 'door.add': 'd', 'window.add': 'f', 'furniture.add': 'm' };
      if (typeof op.op !== 'string') return { ops: [], note: 'op needs a field "op".' };
      if (NEW[op.op] && !op.id) op.id = c.newId(NEW[op.op]!);
      delete op.group;
      return { ops: [op as PlanOp], note: `Applied ${op.op}${op.id ? ` (${op.id})` : ''}.` };
    }
  }
}

/** Raum auf eine Zielfläche bringen: eine seiner Wände (bzw. die der gewünschten Seite) verschieben, Nachbarwände schieben mit */
function resizeRoom(s: PlanState, a: Extract<PlanAction, { do: 'resize_room' }>, c: StepCtx): StepOut {
  const R = resolveRoom(s, a.room);
  const area0 = areaOf(s, R.part, R.id);
  const target = a.area ?? (a.by !== undefined ? area0 + a.by : undefined);
  if (target === undefined || !(target > 0)) return { ops: [], note: 'resize_room needs area (target m²) or by (m² more/less).' };
  const need = target - area0;
  if (Math.abs(need) < 0.05) return { ops: [], note: `${R.id} already has ${f2(area0)} m².` };
  const at = R.part.rooms.find((r) => r.id === R.id)!.at;
  const sideDir = parseCompass(a.side);
  let walls = roomWalls(R.part, R.id).filter((w) => isEditableWall(w) && w.kind !== 'kern' && wallChain(R.part, w.id));
  if (a.side && !sideDir) {
    try { const { wall } = resolveWall(s, a.side, c.rot); walls = walls.filter((w) => w.id === wall.id); } catch { /* keine Wand */ }
  }
  if (sideDir) {
    const dir = worldDirToModel(R.part.frame, c.rot, compassVec(sideDir));
    walls = walls.filter((w) => { const n = leftNormal(w); const out: Pt = sideOf(w, at) > 0 ? [-n[0], -n[1]] : n; return dot(out, dir) > 0.7; });
  }
  if (!walls.length) return { ops: [], note: `${R.id} has no movable wall${a.side ? ` on side ${a.side}` : ''} (outer, core and shaft walls stay).` };
  const unit = R.part.rooms.find((r) => r.id === R.id)!.unitId;
  let best: { ops: PlanOp[]; area: number; score: number; wall: string; hurt: string[] } | null = null;
  for (const w of walls) {
    const grow = sideOf(w, at) > 0 ? -1 : 1; // Raum links → nach rechts (negativ) wird er größer
    const l = Math.max(0.5, wallLen(w));
    let d = (need / l) * grow;
    let ops: PlanOp[] = [];
    let area = area0;
    for (let it = 0; it < 4; it++) {
      const p = wallPushPlan(s.base, c.priorAll, w.id, d);
      if (!p.ops.length) break;
      const st = planStateOf(s.base, [...c.priorAll, ...p.ops]);
      const part = st ? partOfRoom(st.parts, R.id) : null;
      if (!st || !part) break;
      const got = areaOf(st, part, R.id);
      ops = p.ops; area = got;
      const dA = got - area0;
      if (Math.abs(got - target) < 0.1 || Math.abs(dA) < 1e-3 || Math.abs(p.delta) < Math.abs(d) - 1e-3) break;
      d = d * (need / dA);
    }
    if (!ops.length) continue;
    // Nachbarn unter ihre Mindestfläche: schlecht; Nassräume verkleinern: eher meiden
    const st = planStateOf(s.base, [...c.priorAll, ...ops]);
    const hurt: string[] = [];
    let penalty = 0;
    if (st) {
      for (const p of st.parts) for (const r of p.rooms) {
        if (r.id === R.id || r.unitId !== unit) continue;
        const before = partOfRoom(s.parts, r.id);
        const a0 = before ? areaOf(s, before, r.id) : 0, a1 = areaOf(st, p, r.id);
        if (a1 < a0 - 0.05) {
          if (a1 < roomMinArea(r.type)) { penalty += 10; hurt.push(`${r.id} below minimum`); }
          if (WET_TYPES.has(r.type)) penalty += 1;
        }
      }
    }
    const score = Math.abs(area - target) + penalty;
    if (!best || score < best.score) best = { ops, area, score, wall: w.id, hurt };
  }
  if (!best) return { ops: [], note: `${R.id} cannot change size: no wall of it can move (blocked by the neighbours' minimum widths).` };
  const short = Math.abs(best.area - target) > 0.25 ? ` – the target ${f2(target)} m² is not reachable this way` : '';
  return { ops: best.ops, note: `${labelOf(s, R.part, R.id)} (${R.id}) ${f2(area0)} → ${f2(best.area)} m² by moving ${best.wall}${best.ops.length > 1 ? ` (and ${best.ops.length - 1} wall(s) ahead)` : ''}${short}${best.hurt.length ? `; warning: ${best.hurt.join(', ')}` : ''}.` };
}

/** Raum mit einer neuen Wand teilen */
function splitRoom(s: PlanState, a: Extract<PlanAction, { do: 'split_room' }>, c: StepCtx): StepOut {
  const R = resolveRoom(s, a.room);
  const face = roomFace(R.part, R.id);
  if (!face) return { ops: [], note: `${R.id} cannot be split (no closed outline).` };
  const ring = face.clear as Pt[];
  const area0 = areaOf(s, R.part, R.id);
  // Richtung der neuen Wand: Himmelsrichtung ihres Verlaufs (N-S …) bzw. quer zur längeren Seite
  let along: Pt;
  const runs = a.direction ? /^(n|s|north|south|nord|süd)\W*(s|n|south|north|süd|nord)$/i.test(a.direction.replace(/\s/g, '')) ? 'N' : /^(e|w|o|east|west|ost)\W*(w|e|o|west|east|ost)$/i.test(a.direction.replace(/\s/g, '')) ? 'E' : parseCompass(a.direction) : null;
  if (runs) along = worldDirToModel(R.part.frame, c.rot, compassVec(runs as Compass));
  else {
    // quer zur längsten Kante: die Wand läuft parallel zur kürzeren Seite
    let e = 0, dir: Pt = [1, 0];
    for (let i = 0; i < ring.length; i++) { const d = sub(ring[(i + 1) % ring.length]!, ring[i]!); const l = len(d); if (l > e) { e = l; dir = [d[0] / l, d[1] / l]; } }
    along = [-dir[1], dir[0]];
  }
  const perp: Pt = [-along[1], along[0]];
  const pr = ring.map((p) => dot(p, perp));
  const lo = Math.min(...pr), hi = Math.max(...pr);
  const cen = ring.reduce<Pt>((p, q) => [p[0] + q[0] / ring.length, p[1] + q[1] / ring.length], [0, 0]);
  const sideC = parseCompass(a.side);
  const sideVec = sideC ? worldDirToModel(R.part.frame, c.rot, compassVec(sideC)) : perp;
  const toward = dot(sideVec, perp) >= 0 ? 1 : -1; // neuer Raum auf dieser Seite längs perp
  let p: Pt;
  if (a.at) p = a.at;
  else {
    const share = Math.min(0.9, Math.max(0.1, a.newArea !== undefined ? a.newArea / Math.max(area0, 0.1) : a.share ?? 0.5));
    const pos = toward > 0 ? hi - share * (hi - lo) : lo + share * (hi - lo);
    const k = pos - dot(cen, perp);
    p = [cen[0] + perp[0] * k, cen[1] + perp[1] * k];
  }
  const angle = Math.round(((Math.atan2(along[1], along[0]) * 180) / Math.PI) * 100) / 100;
  const id = c.newId('w');
  const type = a.type ? roomTypeOf(a.type) ?? a.type.toUpperCase() : undefined;
  const add: PlanOp = { op: 'wall.add', id, roomId: R.id, p: [r2(p[0]), r2(p[1])], angle, ...(type ? { type } : {}), ...(a.label ? { label: a.label } : {}), door: a.door ?? true };
  const st = planStateOf(s.base, [...c.priorAll, add]);
  const part = st ? partOfRoom(st.parts, R.id) : null;
  if (!st || !part || !partOfRoom(st.parts, `${id}.r`)) return { ops: [], note: `${R.id} cannot be split there (the new wall would not divide it, or a part would be too small).` };
  const ops: PlanOp[] = [add];
  // neuer Raum soll auf der gewünschten Seite liegen: sonst Art und Name tauschen
  const newR = part.rooms.find((r) => r.id === `${id}.r`)!, oldR = part.rooms.find((r) => r.id === R.id)!;
  if ((a.side || a.newArea !== undefined) && dot(sub(newR.at, oldR.at), perp) * toward < 0) {
    const nt = newR.type, nl = labelOf(st, part, newR.id), ot = oldR.type, ol = labelOf(st, part, oldR.id);
    ops.push({ op: 'room.set', id: newR.id, type: ot, label: ol }, { op: 'room.set', id: oldR.id, type: nt, label: nl });
  }
  const fin = planStateOf(s.base, [...c.priorAll, ...ops]);
  const pf = fin ? partOfRoom(fin.parts, R.id) : null;
  const desc = fin && pf ? `${R.id} ${labelOf(fin, pf, R.id)} ${f2(areaOf(fin, pf, R.id))} m² and ${id}.r ${labelOf(fin, pf, `${id}.r`)} ${f2(areaOf(fin, pf, `${id}.r`))} m²` : '';
  return { ops, note: `Split ${R.id} with new wall ${id}${add.door ? ' (with door)' : ''}: ${desc}.` };
}

// ---------------------------------------------------------------------------------------------------------------- Vorher/Nachher

export interface ChangeSummary {
  lines: string[];
  newIssues: string[];
  resolvedIssues: string[];
  units: { ref: string; before: number; after: number; typeBefore: string; typeAfter: string }[];
}

/** Änderungen zwischen zwei Ständen in Zeilen (Raumflächen, Wohnungen, Befunde) */
export function summarizeChange(before: PlanState, after: PlanState, opts: { state?: string | null } = {}): ChangeSummary {
  const d = diffPlanRooms({ variant: before.variant, parts: before.parts }, { variant: after.variant, parts: after.parts });
  const lab = (st: PlanState, id: string): string => { const p = partOfRoom(st.parts, id); return p ? labelOf(st, p, id) : id; };
  const ur = (u: string | null): string => (u ? `${unitRef(u)} ` : '');
  const lines: string[] = [];
  for (const x of d.split) lines.push(`split: ${ur(x.parent.unitId)}${x.parent.id} ${lab(before, x.parent.id)} ${f2(x.parent.areaM2)} m² → ${[x.parentAfter, ...x.created].filter(Boolean).map((r) => `${r!.id} ${lab(after, r!.id)} ${f2(r!.areaM2)} m²`).join(' + ')}`);
  for (const x of d.merged) lines.push(`joined: ${ur(x.gone.unitId)}${x.gone.id} ${lab(before, x.gone.id)} went into ${x.into ? `${x.into.id} ${lab(after, x.into.id)} (now ${f2(x.into.areaM2)} m²)` : 'a neighbour'}`);
  for (const x of d.resized) lines.push(`${ur(x.after.unitId)}${x.after.id} ${lab(after, x.after.id)}: ${f2(x.before.areaM2)} → ${f2(x.after.areaM2)} m²`);
  for (const x of d.retyped) lines.push(`${ur(x.after.unitId)}${x.after.id}: ${lab(before, x.before.id)} → ${lab(after, x.after.id)}`);
  // Umbenennungen bei gleicher Art (diffPlanRooms vergleicht nur Flächen und Arten)
  const retyped = new Set(d.retyped.map((x) => x.after.id));
  for (const part of after.parts) for (const r of part.rooms) {
    if (retyped.has(r.id)) continue;
    const pb = partOfRoom(before.parts, r.id);
    if (!pb) continue;
    const lb = labelOf(before, pb, r.id), la = labelOf(after, part, r.id);
    if (lb !== la) lines.push(`${ur(r.unitId ?? null)}${r.id}: ${lb} → ${la}`);
  }
  for (const x of d.unitRetyped) lines.push(`apartment ${x.index}: ${x.from} → ${x.to}`);
  const fm = d.furniture;
  const fn = fm.moved.length + fm.removed.length + fm.added.length + fm.swapped.length;
  if (fn) lines.push(`furniture: ${fm.moved.length} moved, ${fm.added.length} added, ${fm.removed.length} removed, ${fm.swapped.length} swapped`);
  const units: ChangeSummary['units'] = [];
  for (let i = 0; i < Math.max(before.variant.units.length, after.variant.units.length); i++) {
    const b = before.variant.units[i] as (FpUnit & { woflvM2?: number }) | undefined, a = after.variant.units[i] as (FpUnit & { woflvM2?: number }) | undefined;
    if (!b || !a) continue;
    const ab = b.woflvM2 ?? 0, aa = a.woflvM2 ?? 0;
    if (Math.abs(ab - aa) >= 0.05 || b.unitType !== a.unitType) units.push({ ref: `W${a.index}`, before: r1(ab), after: r1(aa), typeBefore: b.unitType, typeAfter: a.unitType });
  }
  const key = (i: PlanIssue) => `${i.code}|${i.id}`;
  const text = (i: PlanIssue) => `${i.severity === 'hint' ? 'hint' : 'error'} ${i.code} ${i.id}: ${i.message_de}`;
  const ib = checkPlanEdit(applyPlanOps(before.base, before.ops), before.ops, { state: opts.state ?? null });
  const ia = checkPlanEdit(applyPlanOps(after.base, after.ops), after.ops, { state: opts.state ?? null });
  const kb = new Set(ib.map(key)), ka = new Set(ia.map(key));
  return { lines, newIssues: ia.filter((i) => !kb.has(key(i))).map(text), resolvedIssues: ib.filter((i) => !ka.has(key(i))).map(text), units };
}

// ---------------------------------------------------------------------------------------------------------------- Beschriftung

export interface PlanRefMark {
  kind: 'room' | 'wall' | 'door' | 'window' | 'unit';
  id: string;
  text: string;
  /** gebäudelokal */
  at: { x: number; y: number };
}

/** Kurznamen im Plan (allWalls: auch Außen- und feste Wände): Raum am Schildpunkt, Wand in der Mitte, Tür und Fenster an ihrer Lage, Wohnung am größten Raum */
export function planRefMarks(parts: readonly FpModel[], opts: { allWalls?: boolean } = {}): PlanRefMark[] {
  const out: PlanRefMark[] = [];
  const unitsDone = new Set<string>();
  for (const part of parts) {
    const at = (p: FpModelPt) => fpModelToBuilding(part.frame, p);
    for (const r of part.rooms) out.push({ kind: 'room', id: r.id, text: r.id, at: at(r.at) });
    for (const r of [...part.rooms].sort((x, y) => y.areaM2 - x.areaM2)) {
      if (!r.unitId || unitsDone.has(r.unitId)) continue;
      unitsDone.add(r.unitId);
      out.push({ kind: 'unit', id: r.unitId, text: unitRef(r.unitId)!, at: at([r.at[0], r.at[1] + 0.6]) });
    }
    // alle Wände nur auf Wunsch (Auswahl einer Außenwand); sonst die bearbeitbaren
    for (const w of part.walls) if (opts.allWalls || isEditableWall(w) || w.kind === 'virtuell') out.push({ kind: 'wall', id: w.id, text: w.id, at: at(mid(w)) });
    const onWall = (wallId: string, t: number): FpModelPt | null => {
      const w = part.walls.find((x) => x.id === wallId);
      if (!w) return null;
      const d = sub(w.b, w.a), l = len(d) || 1;
      return [w.a[0] + (d[0] / l) * t, w.a[1] + (d[1] / l) * t];
    };
    for (const d of part.doors) { const p = onWall(d.wallId, d.t); if (p) out.push({ kind: 'door', id: d.id, text: d.id, at: at(p) }); }
    for (const f of part.windows) { const p = onWall(f.wallId, f.t); if (p) out.push({ kind: 'window', id: f.id, text: f.id, at: at(p) }); }
  }
  return out;
}

export { COMPASS_DE };

// ---------------------------------------------------------------------------------------------------------------- Ein Aufruf (Rechenprozess)

export interface AgentRunInput {
  /** Ausgangsfassung, wie gespeichert (roh) */
  base: FpVariant;
  /** gespeicherte Operationen */
  ops: PlanOp[];
  /** Befehle; fehlt = nur lesen */
  actions?: PlanActionWithScope[];
  rotationDeg?: number;
  /** Landesrecht (Rettungsfenster der Live-Prüfung) */
  state?: string | null;
  /** Beschreibung des Stands nach den Befehlen mitliefern */
  describe?: boolean;
  furniture?: boolean;
  geometry?: boolean;
  /** Geometrie für das Planbild mitliefern (Teilstücke, Wohnungen, Umriss) */
  render?: boolean;
  /** die Fassung nach den Befehlen mitliefern (Muster aus dem Plan, Dok. 131 §7) */
  variant?: boolean;
}
export interface AgentRunOutput {
  ok: boolean;
  /** ohne lesbares Bauteilmodell */
  reason?: string;
  newOps: PlanOp[];
  outcomes: ActionOutcome[];
  summary?: ChangeSummary;
  description?: PlanDescription;
  /** Operationen der gespeicherten Bearbeitung, die schon jetzt nicht greifen */
  skippedBefore: number;
  render?: { parts: FpModel[]; units: FpUnit[]; outline: { x: number; y: number }[]; before?: { parts: FpModel[]; units: FpUnit[] } };
  /** Fassung nach den Befehlen (nur mit `variant`) */
  variant?: FpVariant;
}

/**
 * Lesen bzw. Bearbeiten in einem Aufruf (im Rechenprozess der API, packages/planedit dist): Stand vorher, Befehle, Stand nachher,
 * Vorher/Nachher und Beschreibung. Reine Daten hinein und heraus.
 */
export function agentPlanRun(inp: AgentRunInput): AgentRunOutput {
  const base = agentBase(inp.base);
  const before = planStateOf(base, inp.ops);
  if (!before) return { ok: false, reason: 'This floor plan has no component model (older result) and cannot be read in detail or edited – calculate the floor plans again.', newOps: [], outcomes: [], skippedBefore: inp.ops.length };
  let newOps: PlanOp[] = [];
  let outcomes: ActionOutcome[] = [];
  if (inp.actions?.length) ({ ops: newOps, outcomes } = planActions({ base, prior: inp.ops, rotationDeg: inp.rotationDeg }, inp.actions));
  const after = newOps.length ? planStateOf(base, [...inp.ops, ...newOps])! : before;
  const out: AgentRunOutput = { ok: true, newOps, outcomes, skippedBefore: before.skipped };
  if (newOps.length) out.summary = summarizeChange(before, after, { state: inp.state });
  if (inp.describe) out.description = describePlan(after, { rotationDeg: inp.rotationDeg, furniture: inp.furniture, geometry: inp.geometry, state: inp.state });
  if (inp.render) {
    out.render = { parts: after.parts, units: after.variant.units, outline: (inp.base.outline ?? []) as { x: number; y: number }[] };
    if (newOps.length) out.render.before = { parts: before.parts, units: before.variant.units };
  }
  if (inp.variant) out.variant = after.variant;
  return out;
}
