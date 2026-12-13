/**
 * Prüfung bearbeiteter Grundrisse auf dem Server (Dok. 52 §2.3 und §4.4 Nr. 3, Etappe E3).
 *
 * Gesetzliche Regeln dürfen auch im Browser laufen, eigene Regeln (Hausregeln, Mindestmaße des Katalogs) nur hier. Geprüft wird die
 * bearbeitete Variante, wie das Web sie aus Ausgangsfassung + Operationen berechnet (`units`, `model`), zusammen mit der eingefrorenen
 * Ausgangsfassung vom Server (für Umriss und Zeichnung, die eine Bearbeitung nicht ändert, und für den Vergleich „durch Bearbeitung
 * entstanden“).
 *
 * Regeln:
 *  - Prüfregeln des Generators auf dem DTO (`checkPlanDTO`: TUER, WAND, STREIFEN, RECHTWINKLIG, TRAPEZ, LOCH, PFEILER) – Hausregeln.
 *    STREIFEN nur noch in Diele und Flur (Erschließung); in Aufenthaltsräumen gelten die Bewegungsflächen.
 *  - Bewegungsflächen und Mindestabstände der Möbel (Dok. 58, MOEBEL-*): Normwerte aus @plotra/engine/clearances (dieselbe Prüfung
 *    läuft im Editor live), dazu PLOTRA-eigene Annahmen nur hier (MOEBEL-COUCHTISCH). Prüfmodus Standard oder barrierefrei (BF/R).
 *  - Raumgrößen (B2-MINAREA/B2-MINWIDTH) prüft die Bearbeitung nicht mehr (Nutzerwunsch 18.11.2026: Fehler bei unterschrittenen
 *    Mindestabständen statt bei Raumgrößen); im Generator gelten sie weiter.
 *  - Küche oder Kochnische, Bad mit Wanne oder Dusche und Toilette je Wohnung (Landesprofil `kitchenRequired`/`bathRequired`) – Gesetz.
 *
 * Kennzahlen: Wohnfläche je Wohnung wie im Generator (WoFlV: Nettoflächen der Räume ohne Schacht, Freisitze mit ihrem schon
 * angerechneten Anteil, Vorgabe 25 %). Mit Ausgangsfassung wird nur die Änderung der Raumflächen auf die Wohnfläche der Ausgangsfassung
 * gerechnet – so bleiben unbearbeitete Wohnungen auf den Hundertstel gleich (Rundung und Höhenfaktor des Generators bleiben erhalten).
 * Dieselbe Regel rechnet das Web (apps/web/src/lib/workspace/planMetrics.ts) für 3D und Kennzahlen.
 *
 * Score und Note werden nicht neu berechnet und nichts aus dem Score wird ausgeliefert.
 */
import { z } from 'zod';
import { HttpError, zodMessage } from './errors.js';
import { canonicalJson, PLAN_EDIT_LIMITS, validateOps, type PlanOp } from './planEdits.js';
import { checkClearances, convexDist, furnitureFrame, frameRect, type ClearanceMode, type CPart, type CPt } from '@plotra/engine/clearances';

export type Pt = { x: number; y: number };
type MPt = [number, number];

/* ---------------- Schnittstelle zu @plotra/floorplan (nur die Prüfteile) ---------------- */

export interface DtoViolationLike { rule: string; code: string; where: string; detail: string; at?: Pt }
interface RoomTypeRule { minArea?: number | null; toleranceArea?: number | null; minWidth?: number | null }
type ProfileEntry = { value?: unknown; ref?: unknown } | undefined;
export interface PlanCheckModule {
  checkPlanDTO(v: unknown, opts?: Record<string, unknown>): DtoViolationLike[];
  narrowStrips(ring: readonly Pt[], minW: number, minAreaM2?: number): { pieces: { areaM2: number; at: Pt }[]; coreAreaM2: number };
  initData(): { rules: { roomTypes: Record<string, RoomTypeRule> }; stateProfiles: unknown };
  stateLaw(state: string): { profile: string; texts: { shortName: string } };
}

/* ---------------- Eingabe ---------------- */

const fin = z.number().refine((n) => Number.isFinite(n), 'must be a finite number');
const pt = z.object({ x: fin, y: fin });
const ring = z.array(pt).max(5000);
const mpt = z.tuple([fin, fin]);
const sid = z.string().max(PLAN_EDIT_LIMITS.idLength);
const roomSchema = z.object({ type: z.string().max(40), label: z.string().max(200), areaM2: fin, polygon: ring });
const unitSchema = z.object({
  index: z.number().int(),
  unitType: z.string().max(20),
  woflvM2: fin.optional().default(0),
  polygon: ring,
  rooms: z.array(roomSchema).max(200),
  freisitze: z.array(z.object({ kind: z.string().max(20), polygon: ring, areaM2: fin })).max(50).optional().default([]),
});
const modelSchema = z.object({
  frame: z.object({ o: pt, ox: pt, oy: pt }),
  walls: z.array(z.object({ id: sid, a: mpt, b: mpt, thickness: fin }).passthrough()).max(5000),
  doors: z.array(z.object({ id: sid, wallId: sid, t: fin, width: fin }).passthrough()).max(2000),
  windows: z.array(z.object({ id: sid, wallId: sid, t: fin, width: fin }).passthrough()).max(2000),
  openings: z.array(z.object({ id: sid, wallId: sid, t: fin, width: fin }).passthrough()).max(2000).optional(),
  furniture: z.array(z.object({ id: sid, type: z.string().max(40), roomId: sid }).passthrough()).max(5000),
  rooms: z.array(z.object({ id: sid, type: z.string().max(40), at: mpt }).passthrough()).max(1000),
}).passthrough();
const bodySchema = z.object({
  /** bearbeitete Variante, wie der Browser sie rechnet: nur noch zum Vergleich (Dok. 57 E4), maßgeblich ist die Nachrechnung des Servers */
  variant: z.object({ units: z.array(unitSchema).max(200), model: z.array(modelSchema).min(1).max(20), outline: ring.optional() }).optional(),
  /** Operationen des geprüften Stands (fehlt = die gespeicherten) */
  ops: z.unknown().optional(),
  state: z.string().min(2).max(10).optional(),
  /** Prüfmodus der Bewegungsflächen: barrierefrei nach DIN 18040-2; fehlt = Standard */
  clearanceMode: z.enum(['standard', 'BF', 'R']).optional(),
});

export type CheckUnit = z.infer<typeof unitSchema>;
export type CheckModel = z.infer<typeof modelSchema>;
export interface CheckVariant {
  units: CheckUnit[];
  model: CheckModel[];
  outline?: Pt[];
  drawing?: unknown[];
  walls?: unknown[];
  doors?: unknown[];
  windows?: unknown[];
  shafts?: unknown[];
  metrics?: { bgfM2?: number; wohnflaecheM2?: number; wohnungen?: number };
  [k: string]: unknown;
}

/** Rumpf von POST …/plan-edits/…/check prüfen (400 mit verständlicher Meldung) */
export function parseCheckBody(body: unknown, states: readonly string[]): { variant: { units: CheckUnit[]; model: CheckModel[]; outline?: Pt[] } | null; ops: { ops: PlanOp[]; json: string } | null; state: string; clearanceMode: ClearanceMode } {
  // Größe wie bei der Ausgangsfassung (höchstens 2 MB, begrenzte Tiefe); bricht früh ab
  const raw = (body ?? {}) as { variant?: unknown };
  canonicalJson(raw.variant ?? null, { maxChars: PLAN_EDIT_LIMITS.baseBytes, maxDepth: PLAN_EDIT_LIMITS.baseDepth, what: 'variant' });
  const r = bodySchema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, zodMessage(r.error));
  const state = r.data.state ?? 'SN';
  if (!states.includes(state)) throw new HttpError(400, `state: must be one of ${states.join(', ')}`);
  const ops = r.data.ops === undefined || r.data.ops === null ? null : validateOps(r.data.ops);
  return { variant: r.data.variant ?? null, ops, state, clearanceMode: r.data.clearanceMode ?? 'standard' };
}

/* ---------------- Befunde ---------------- */

export interface PlanFinding {
  code: string;
  /** Regel: Prüfregel des Generators (TUER …), Bewegungsflächen (MOEBEL-…) oder Fundstelle des Landesrechts (LBO-KUECHE …) */
  rule: string;
  /** law = Landesrecht; norm = Norm/Fachliteratur (Bewegungsflächen, Dok. 58); design = Hausregel */
  category: 'law' | 'norm' | 'design';
  severity: 'error' | 'warning';
  message_de: string;
  /** Bauteile und Räume des Modells (Ids wie in `model`), erstes = Hauptbauteil */
  ids: string[];
  /** Nummer der Wohnung (units[].index), falls der Befund zu einer Wohnung gehört */
  unit?: number;
  /** Lage, gebäudelokal in m */
  at?: Pt;
  /** Fundstelle (Gesetz bzw. Norm/Fachbuch der Bewegungsflächen) */
  ref?: string;
  /** nur mit Ausgangsfassung: der Befund ist durch die Bearbeitung entstanden (gibt es in der Ausgangsfassung nicht) */
  fromEdit?: boolean;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const de = (n: number, d = 2): string => n.toFixed(d).replace('.', ',');
const centroid = (pts: readonly Pt[]): Pt => pts.reduce((s, q) => ({ x: s.x + q.x / pts.length, y: s.y + q.y / pts.length }), { x: 0, y: 0 });
function inRing(q: Pt, poly: readonly Pt[]): boolean {
  let k = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const A = poly[i]!, C = poly[j]!;
    if (A.y > q.y !== C.y > q.y && q.x < ((C.x - A.x) * (q.y - A.y)) / (C.y - A.y) + A.x) k = !k;
  }
  return k;
}
/** gebäudelokal → lokaler Modellpunkt (Umkehrung von modelPoint) */
export function toModelPoint(frame: CheckModel['frame'], p: Pt): MPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}
/** lokaler Modellpunkt → gebäudelokal (wie modelToBuilding im Generator: Rahmenbasis 100 m) */
export function modelPoint(frame: CheckModel['frame'], p: MPt): Pt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  return { x: frame.o.x + ux * p[0] + vx * p[1], y: frame.o.y + uy * p[0] + vy * p[1] };
}

const ROOM_NAMES: Record<string, string> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', KOCHNISCHE: 'Kochnische', SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer',
  DIELE: 'Diele', FLUR: 'Flur', BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstellraum', SCHALTZIMMER: 'Schaltzimmer', HWR: 'Hauswirtschaftsraum',
};
const KITCHEN_ROOMS = new Set(['KUECHE', 'WOHNKUECHE', 'KOCHNISCHE']);

/** Räume des Modells mit Lage und Wohnung (Nummer der DTO-Wohnung, deren Umriss den Raumpunkt enthält) */
interface ModelRoomRef { id: string; type: string; p: Pt; unit: number | null }
function modelRooms(v: { units: CheckUnit[]; model: CheckModel[] }): ModelRoomRef[] {
  const out: ModelRoomRef[] = [];
  for (const part of v.model) {
    for (const r of part.rooms) {
      const p = modelPoint(part.frame, r.at as MPt);
      const u = v.units.find((x) => x.polygon.length >= 3 && inRing(p, x.polygon)) ?? v.units.find((x) => x.rooms.some((y) => y.polygon.length >= 3 && inRing(p, y.polygon)));
      out.push({ id: r.id, type: r.type, p, unit: u?.index ?? null });
    }
  }
  return out;
}
const idsInPolygon = (rooms: readonly ModelRoomRef[], poly: readonly Pt[]): string[] => (poly.length >= 3 ? rooms.filter((r) => inRing(r.p, poly)).map((r) => r.id) : []);

/** Fundstelle eines Landesprofils, auf das Land gekürzt („§ 48 Abs. 1 SächsBO; Art. 46 Abs. 1 BayBO“ → Teil des Landes) */
function lawRef(mod: PlanCheckModule, state: string, key: string): string {
  const law = mod.stateLaw(state);
  const sp = (mod.initData().stateProfiles ?? {}) as Record<string, Record<string, ProfileEntry> | undefined>;
  const e = sp[law.profile]?.[key] ?? sp['common']?.[key];
  const ref = typeof e?.ref === 'string' ? e.ref : '';
  const short = law.texts.shortName;
  return ref.split(';').map((s) => s.trim()).find((s) => short && s.includes(short)) ?? ref;
}

/** Küche oder Kochnische, Bad mit Wanne oder Dusche und Toilette je Wohnung (Landesrecht, § 48 MBO und Landesbauordnungen) */
function checkUnitLaw(mod: PlanCheckModule, v: { units: CheckUnit[]; model: CheckModel[] }, rooms: readonly ModelRoomRef[], state: string): PlanFinding[] {
  const roomUnit = new Map(rooms.map((r) => [r.id, r.unit]));
  const roomType = new Map(rooms.map((r) => [r.id, r.type]));
  // je Wohnung: Möbelarten, auch mit Raumart („BAD:dusche“) – Wanne/Dusche zählen nur im Bad, das WC nur in Bad oder WC
  // (Browsertest 17.11.: nach dem Löschen der Badwand standen Dusche und WC im Wohnraum, die Regel war trotzdem erfüllt)
  const furn = new Map<number, Set<string>>();
  for (const part of v.model) {
    for (const f of part.furniture) {
      const u = roomUnit.get(f.roomId);
      if (u === null || u === undefined) continue;
      if (!furn.has(u)) furn.set(u, new Set());
      furn.get(u)!.add(f.type);
      furn.get(u)!.add(`${roomType.get(f.roomId) ?? ''}:${f.type}`);
    }
  }
  const out: PlanFinding[] = [];
  const kitchenRef = lawRef(mod, state, 'kitchenRequired');
  const bathRef = lawRef(mod, state, 'bathRequired');
  for (const u of v.units) {
    const types = new Set(u.rooms.map((r) => r.type));
    const items = furn.get(u.index);
    const ids = rooms.filter((r) => r.unit === u.index).map((r) => r.id);
    const at = u.polygon.length >= 3 ? centroid(u.polygon) : undefined;
    const base = { category: 'law' as const, severity: 'error' as const, unit: u.index, ...(at ? { at } : {}) };
    // mit Möbeln: maßgeblich sind Küchenzeile, Wanne/Dusche und WC; ohne Möbel (ältere Modelle) die Raumarten
    const kitchen = [...types].some((x) => KITCHEN_ROOMS.has(x)) || !!items?.has('kuechenzeile');
    const bath = items ? items.has('BAD:dusche') || items.has('BAD:badewanne') : types.has('BAD');
    const toilet = items ? items.has('BAD:wc') || items.has('WC:wc') : types.has('BAD') || types.has('WC');
    const pick = (pref: (r: ModelRoomRef) => boolean) => { const own = rooms.filter((r) => r.unit === u.index && pref(r)).map((r) => r.id); return own.length ? [...own, ...ids.filter((x) => !own.includes(x))] : ids; };
    if (!kitchen) out.push({ ...base, code: 'LBO-KUECHE', rule: 'LBO-KUECHE', ids: pick((r) => r.type === 'WOHNEN' || KITCHEN_ROOMS.has(r.type)), ...(kitchenRef ? { ref: kitchenRef } : {}), message_de: `Wohnung ${u.index} hat keine Küche oder Kochnische.` });
    if (!bath) out.push({ ...base, code: 'LBO-BAD', rule: 'LBO-BAD', ids: pick((r) => r.type === 'BAD'), ...(bathRef ? { ref: bathRef } : {}), message_de: `Wohnung ${u.index} hat kein Bad mit Badewanne oder Dusche.` });
    if (!toilet) out.push({ ...base, code: 'LBO-WC', rule: 'LBO-WC', ids: pick((r) => r.type === 'BAD' || r.type === 'WC'), ...(bathRef ? { ref: bathRef } : {}), message_de: `Wohnung ${u.index} hat keine Toilette.` });
  }
  return out;
}

/** Prüfregeln des Generators → Befunde (Hausregeln); Ids aus Lage bzw. Bauteil */
const DTO_TEXT: Record<string, (v: DtoViolationLike) => string> = {
  TUER: (v) => `Türaufschlag nicht regelgerecht gezeichnet (${v.detail}).`,
  WAND: (v) => `Wand nicht parallel oder senkrecht zur Fassade (${v.detail}).`,
  STREIFEN: (v) => `Raumteil schmaler als die Mindestbreite (${v.detail}).`,
  RECHTWINKLIG: (v) => `Möbel oder Freisitz nicht rechtwinklig ausgerichtet (${v.detail}).`,
  TRAPEZ: (v) => `Raum nicht rechtwinklig (${v.detail}).`,
  LOCH: (v) => `Lücke im Grundriss: Fläche, die weder Raum noch Wand ist (${v.detail.replace(/^Loch /, '')}).`,
  PFEILER: (v) =>
    v.code === 'WANDENDE' ? 'Eine Öffnung ragt über das Wandende hinaus.'
      : v.code === 'UEBERLAPPT' ? 'Zwei Öffnungen in derselben Wand überlappen sich.'
        : `Zwischen zwei Öffnungen bleibt weniger als 11,5 cm Wand (${(/Pfeiler ([\d.]+) m/.exec(v.detail)?.[1] ?? '').replace('.', ',')} m).`,
};
const ERROR_RULES = new Set(['LOCH', 'PFEILER']);
/** Raumarten, in denen die Mindestbreite (STREIFEN) als Erschließung weiter gilt; sonst sichern die Bewegungsflächen die Nutzung */
const STRIP_ROOMS = new Set(['DIELE', 'FLUR']);
function dtoFindings(mod: PlanCheckModule, v: CheckVariant, rooms: readonly ModelRoomRef[]): PlanFinding[] {
  const openings = new Set(v.model.flatMap((p) => [...p.doors, ...p.windows, ...(p.openings ?? [])].map((o) => o.id)));
  const walls = new Set(v.model.flatMap((p) => p.walls.map((w) => w.id)));
  const allRooms = v.units.flatMap((u) => u.rooms.map((r) => ({ u: u.index, r })));
  const stripRoom = (x: DtoViolationLike): boolean => !!x.at && allRooms.some((y) => STRIP_ROOMS.has(y.r.type) && y.r.polygon.length >= 3 && inRing(x.at!, y.r.polygon));
  return mod.checkPlanDTO(v).filter((x) => x.rule !== 'STREIFEN' || stripRoom(x)).map((x) => {
    const unitM = /^W(\d+)\b/.exec(x.where);
    let ids: string[] = [];
    if (x.rule === 'PFEILER') {
      const w = x.where.split(' ')[0] ?? '';
      ids = [...(x.detail.match(/[A-Za-z0-9._:-]+/g) ?? []).filter((t) => openings.has(t)), ...(walls.has(w) ? [w] : [])];
    } else if (x.at) {
      const hit = allRooms.find((y) => y.r.polygon.length >= 3 && inRing(x.at!, y.r.polygon));
      ids = hit ? idsInPolygon(rooms, hit.r.polygon) : [];
    }
    const unit = unitM ? Number(unitM[1]) : undefined;
    return {
      code: `${x.rule}-${x.code}`, rule: x.rule, category: 'design' as const, severity: ERROR_RULES.has(x.rule) ? ('error' as const) : ('warning' as const),
      message_de: (DTO_TEXT[x.rule] ?? ((y: DtoViolationLike) => y.detail))(x), ids: [...new Set(ids)], ...(unit !== undefined ? { unit } : {}), ...(x.at ? { at: { x: r2(x.at.x), y: r2(x.at.y) } } : {}),
    };
  });
}

/** Couchtisch vor dem Sofa: PLOTRA-Annahme wie der Generator (furnish.ts, 0,40 m), ohne Literaturquelle – nur auf dem Server */
const COFFEE_GAP_M = 0.4;
const HABITABLE_TURN = new Set(['WOHNEN', 'WOHNKUECHE', 'KUECHE', 'KOCHNISCHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER']);

/**
 * Bewegungsflächen und Mindestabstände der Möbel (Dok. 58): Normwerte wie im Editor (@plotra/engine/clearances), dazu die
 * PLOTRA-Annahme Couchtisch ↔ Sofa. Fehler → error, Hinweis → warning; Bauteile = [Möbel, Hindernis].
 */
function clearanceFindings(v: { units: CheckUnit[]; model: CheckModel[] }, rooms: readonly ModelRoomRef[], mode: ClearanceMode): PlanFinding[] {
  const unitOf = new Map(rooms.map((r) => [r.id, r.unit]));
  const out: PlanFinding[] = [];
  for (const m of v.model) {
    const part = m as unknown as CPart;
    if (!Array.isArray(part.furniture) || !Array.isArray(part.walls)) continue;
    const furnRoom = new Map(part.furniture.map((f) => [f.id, f.roomId ?? '']));
    const atOf = (id: string): Pt | undefined => {
      const f = part.furniture.find((x) => x.id === id);
      const fr = f ? furnitureFrame(part, f) : null;
      if (fr) { const c = frameRect(fr).reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]); const b = modelPoint(m.frame, c as MPt); return { x: r2(b.x), y: r2(b.y) }; }
      const r = rooms.find((x) => x.id === id);
      return r ? { x: r2(r.p.x), y: r2(r.p.y) } : undefined;
    };
    // barrierefrei: Raumpolygone im Modellrahmen für die Wendefläche
    let roomPolys: Map<string, CPt[]> | undefined;
    if (mode !== 'standard') {
      roomPolys = new Map();
      for (const r of m.rooms) {
        if (!HABITABLE_TURN.has(r.type)) continue;
        const p = modelPoint(m.frame, r.at as MPt);
        const poly = v.units.flatMap((u) => u.rooms).find((x) => x.polygon.length >= 3 && inRing(p, x.polygon))?.polygon;
        if (poly) roomPolys.set(r.id, poly.map((q) => toModelPoint(m.frame, q) as CPt));
      }
    }
    for (const f of checkClearances(part, { mode, ...(roomPolys ? { roomPolys } : {}) })) {
      const unit = unitOf.get(furnRoom.get(f.id) ?? f.id) ?? undefined;
      const at = atOf(f.id);
      out.push({
        code: f.code, rule: f.code, category: 'norm', severity: f.severity === 'error' ? 'error' : 'warning', message_de: f.message_de,
        ids: [f.id, ...(f.other ? [f.other] : [])], ...(unit !== null && unit !== undefined ? { unit } : {}), ...(at ? { at } : {}), ...(f.src ? { ref: f.src } : {}),
      });
    }
    // PLOTRA-Annahme: Couchtisch mindestens 0,40 m vor dem Sofa seiner Gruppe
    for (const c of part.furniture) {
      if (c.type !== 'couchtisch' || !c.group || c.group === c.id) continue;
      const s = part.furniture.find((x) => x.id === c.group && x.type === 'sofa');
      const fc = furnitureFrame(part, c), fs = s ? furnitureFrame(part, s) : null;
      if (!s || !fc || !fs) continue;
      const gap = convexDist(frameRect(fc), frameRect(fs));
      if (COFFEE_GAP_M - gap > 0.005) {
        const unit = unitOf.get(c.roomId ?? '') ?? undefined;
        const at = atOf(c.id);
        out.push({
          code: 'MOEBEL-COUCHTISCH', rule: 'MOEBEL-COUCHTISCH', category: 'design', severity: 'warning', ids: [c.id, s.id], ...(unit !== null && unit !== undefined ? { unit } : {}), ...(at ? { at } : {}),
          message_de: `Zwischen Sofa und Couchtisch bleiben ${de(gap)} m, PLOTRA rechnet mit ${de(COFFEE_GAP_M)} m.`,
        });
      }
    }
  }
  return out;
}

/** alle Regeln auf einer Variante (ohne Vergleich) */
export function checkVariant(mod: PlanCheckModule, v: CheckVariant, state: string, clearanceMode: ClearanceMode = 'standard'): PlanFinding[] {
  const rooms = modelRooms(v);
  const order = { error: 0, warning: 1 } as const;
  const cat = { law: 0, norm: 1, design: 2 } as const;
  return [...checkUnitLaw(mod, v, rooms, state), ...clearanceFindings(v, rooms, clearanceMode), ...dtoFindings(mod, v, rooms)]
    .sort((a, b) => cat[a.category] - cat[b.category] || order[a.severity] - order[b.severity] || (a.unit ?? 0) - (b.unit ?? 0));
}

/** Vergleichsschlüssel eines Befunds: Regel, Wohnung, Bauteile; ohne Bauteile die Lage auf 0,5 m */
const findingKey = (f: PlanFinding): string =>
  `${f.code}|${f.unit ?? ''}|${f.ids.length ? [...f.ids].sort().join(',') : f.at ? `${Math.round(f.at.x * 2)},${Math.round(f.at.y * 2)}` : ''}`;

/* ---------------- Kennzahlen ---------------- */

const NOT_COUNTED = new Set(['SCHACHT', 'FREISITZ']);
/** Nettofläche der Räume einer Wohnung, die nach WoFlV voll zählen (ohne Schacht und Freisitz) */
const roomSum = (u: Pick<CheckUnit, 'rooms'>): number => u.rooms.reduce((s, r) => s + (NOT_COUNTED.has(r.type) ? 0 : r.areaM2), 0);

/**
 * Wohnfläche (WoFlV) einer Wohnung: mit Ausgangsfassung deren Wohnfläche plus die Änderung der Raumflächen, sonst Räume + Freisitze
 * (Freisitze tragen im DTO schon ihren angerechneten Anteil, Vorgabe 25 %).
 */
const fsSum = (u: { freisitze?: { areaM2: number }[] }): number => (u.freisitze ?? []).reduce((s, f) => s + f.areaM2, 0);
export function unitWoflv(u: Pick<CheckUnit, 'rooms' | 'freisitze'>, base?: (Pick<CheckUnit, 'rooms' | 'woflvM2'> & { freisitze?: { areaM2: number }[] }) | null): number {
  if (base && base.woflvM2 > 0) return r2(base.woflvM2 + roomSum(u) - roomSum(base) + fsSum(u) - fsSum(base));
  return r2(roomSum(u) + (u.freisitze ?? []).reduce((s, f) => s + f.areaM2, 0));
}

export interface PlanMetrics {
  units: { index: number; unitType: string; woflvM2: number; deltaM2: number | null }[];
  wohnflaecheM2: number;
  wohnungen: number;
  mix: Record<string, number>;
  /** Wohnfläche / BGF der Ausgangsfassung (BGF ändert sich durch Bearbeitungen nicht); null ohne BGF */
  effizienz: number | null;
}

/** Kennzahlen der bearbeiteten Variante (Wohnfläche je Wohnung und gesamt, Zahl der Wohnungen, Mix) */
export function planMetrics(v: { units: CheckUnit[] }, base?: CheckVariant | null): PlanMetrics {
  const byIndex = new Map((base?.units ?? []).map((u) => [u.index, u]));
  const units = v.units.map((u) => {
    const b = byIndex.get(u.index) ?? null;
    const woflvM2 = unitWoflv(u, b);
    return { index: u.index, unitType: u.unitType, woflvM2, deltaM2: b ? r2(woflvM2 - (b.woflvM2 || unitWoflv(b))) : null };
  });
  const mix: Record<string, number> = {};
  for (const u of v.units) mix[u.unitType] = (mix[u.unitType] ?? 0) + 1;
  const wohnflaecheM2 = r2(units.reduce((s, u) => s + u.woflvM2, 0));
  const bgf = base?.metrics?.bgfM2;
  return { units, wohnflaecheM2, wohnungen: v.units.length, mix, effizienz: typeof bgf === 'number' && bgf > 0 ? r2(wohnflaecheM2 / bgf) : null };
}

/* ---------------- Gesamtprüfung ---------------- */

export interface PlanCheckResult {
  findings: PlanFinding[];
  metrics: PlanMetrics;
  /** Ausgangsfassung zum Vergleich; null ohne gespeicherte Ausgangsfassung */
  base: { wohnflaecheM2: number; wohnungen: number; findings: number } | null;
  /** Abweichung der Wohnfläche gegenüber der Ausgangsfassung (m²); null ohne Ausgangsfassung */
  deltaWohnflaecheM2: number | null;
}

const BASE_CACHE = new Map<string, PlanFinding[]>();
const BASE_CACHE_MAX = 50;

/**
 * Bearbeitete Variante prüfen. Mit Ausgangsfassung gelten deren Umriss, Zeichnung und Wände (die Bearbeitung ändert nur Räume und
 * Modell); Befunde, die es dort nicht gibt, sind „durch Bearbeitung entstanden“. `baseKey` (Hash der Ausgangsfassung) puffert deren Prüfung.
 */
export function checkEditedPlan(mod: PlanCheckModule, edited: { units: CheckUnit[]; model: CheckModel[]; outline?: Pt[] }, stored: CheckVariant | null, state: string, baseKey?: string, clearanceMode: ClearanceMode = 'standard'): PlanCheckResult {
  // fehlende Listen (ältere oder gekürzte Fassungen) als leer: die Regeln, die sie lesen, finden dann nichts
  const base: CheckVariant | null = stored
    ? { ...stored, outline: stored.outline ?? [], drawing: stored.drawing ?? [], walls: stored.walls ?? [], doors: stored.doors ?? [], windows: stored.windows ?? [], shafts: stored.shafts ?? [], units: stored.units.map((u) => ({ ...u, freisitze: u.freisitze ?? [] })) }
    : null;
  const v: CheckVariant = base
    ? { ...base, units: edited.units, model: edited.model }
    // ohne Ausgangsfassung: ohne Zeichnung und Wände (die Regeln, die sie lesen, fallen weg)
    : { outline: edited.outline ?? [], drawing: [], walls: [], doors: [], windows: [], shafts: [], units: edited.units, model: edited.model };
  let findings: PlanFinding[];
  let baseFindings: PlanFinding[] | null = null;
  try {
    findings = checkVariant(mod, v, state, clearanceMode);
    if (base) {
      const key = baseKey ? `${baseKey}|${state}|${clearanceMode}` : null;
      baseFindings = (key ? BASE_CACHE.get(key) : undefined) ?? checkVariant(mod, base, state, clearanceMode);
      if (key && !BASE_CACHE.has(key)) {
        if (BASE_CACHE.size >= BASE_CACHE_MAX) BASE_CACHE.delete(BASE_CACHE.keys().next().value!);
        BASE_CACHE.set(key, baseFindings);
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'The floor plan could not be checked (damaged geometry)');
  }
  if (baseFindings) {
    const known = new Map<string, number>();
    for (const f of baseFindings) known.set(findingKey(f), (known.get(findingKey(f)) ?? 0) + 1);
    findings = findings.map((f) => {
      const k = findingKey(f);
      const n = known.get(k) ?? 0;
      if (n > 0) known.set(k, n - 1);
      return { ...f, fromEdit: n === 0 };
    });
  }
  const metrics = planMetrics(v, base);
  const bm = base ? planMetrics(base, base) : null;
  return {
    findings,
    metrics,
    base: bm && baseFindings ? { wohnflaecheM2: bm.wohnflaecheM2, wohnungen: bm.wohnungen, findings: baseFindings.length } : null,
    deltaWohnflaecheM2: bm ? r2(metrics.wohnflaecheM2 - bm.wohnflaecheM2) : null,
  };
}
