// Vergleiche bearbeiteter Varianten (Dok. 57 E4), rein und ohne Zustand:
//  - compareVariants: Server-Ergebnis gegen die Variante, die der Browser mitschickt (Räume, Flächen, Wohnungstypen, Zahl der Bauteile) –
//    Abweichungen werden protokolliert, maßgeblich ist das Server-Ergebnis.
//  - diffPlanRooms: Raumvergleich zweier Stände (vorher/nachher) für das Lernen – geteilt, verbunden, vergrößert/verkleinert, Raumart,
//    Wohnungstyp, Möbel. Grundlage sind die Modellräume (Kennung, Art, Wohnung, Fläche), die alle Bearbeitungswege nachführen.

import { fpModelToBuilding, type FpModel, type FpModelFurniture, type FpModelPt, type FpVariant, type PtM } from './floorPlanDto.js';

/* ---------------- Server gegen Browser ---------------- */

type UnitsLike = { units: readonly { index: number; unitType: string; woflvM2?: number; rooms: readonly { type: string; areaM2: number }[] }[] };
type ModelLike = { model?: unknown };

export interface VariantComparison {
  same: boolean;
  /** Abweichungen in Worten (höchstens `limit`), z. B. „Wohnung 2: Typ 3Zi ≠ 2Zi“ */
  diffs: string[];
  /** Zahl aller Abweichungen (auch über `limit` hinaus) */
  count: number;
}

const f2 = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);

/**
 * Vergleicht zwei Varianten nach Wohnungen (Index, Typ, Wohnfläche), Räumen je Wohnung (Art und Fläche, unabhängig von der
 * Reihenfolge) und der Zahl der Modellräume. Flächen mit Toleranz `tolM2` (Rundung auf Hundertstel in beiden Rechnungen).
 */
export function compareVariants(server: UnitsLike & ModelLike, client: UnitsLike & ModelLike, opts: { tolM2?: number; limit?: number } = {}): VariantComparison {
  const tol = opts.tolM2 ?? 0.05;
  const limit = opts.limit ?? 20;
  const diffs: string[] = [];
  let count = 0;
  const add = (s: string) => { count++; if (diffs.length < limit) diffs.push(s); };
  const byIndex = (v: UnitsLike) => new Map(v.units.map((u) => [u.index, u] as const));
  const S = byIndex(server), C = byIndex(client);
  for (const i of [...new Set([...S.keys(), ...C.keys()])].sort((a, b) => a - b)) {
    const s = S.get(i), c = C.get(i);
    if (!s || !c) { add(`Wohnung ${i}: ${s ? 'fehlt im Browser' : 'fehlt auf dem Server'}`); continue; }
    if (s.unitType !== c.unitType) add(`Wohnung ${i}: Typ ${s.unitType} (Server) ≠ ${c.unitType} (Browser)`);
    if (Math.abs((s.woflvM2 ?? 0) - (c.woflvM2 ?? 0)) > tol) add(`Wohnung ${i}: Wohnfläche ${f2(s.woflvM2 ?? 0)} ≠ ${f2(c.woflvM2 ?? 0)} m²`);
    if (s.rooms.length !== c.rooms.length) { add(`Wohnung ${i}: ${s.rooms.length} Räume (Server) ≠ ${c.rooms.length} (Browser)`); continue; }
    const key = (r: { type: string; areaM2: number }) => `${r.type}:${r.areaM2.toFixed(3)}`;
    const rs = [...s.rooms].sort((a, b) => key(a).localeCompare(key(b)));
    const rc = [...c.rooms].sort((a, b) => key(a).localeCompare(key(b)));
    for (let k = 0; k < rs.length; k++) {
      const a = rs[k]!, b = rc[k]!;
      if (a.type !== b.type || Math.abs(a.areaM2 - b.areaM2) > tol) add(`Wohnung ${i}: Raum ${a.type} ${f2(a.areaM2)} m² ≠ ${b.type} ${f2(b.areaM2)} m²`);
    }
  }
  // Modell: Zahl der Räume, Wände, Türen, Fenster und Möbel
  const parts = (v: ModelLike, k: string) => (Array.isArray(v.model) ? (v.model as Record<string, unknown>[]).reduce((n, p) => n + (Array.isArray(p?.[k]) ? (p[k] as unknown[]).length : 0), 0) : 0);
  for (const [k, de] of [['rooms', 'Räume'], ['walls', 'Wände'], ['doors', 'Türen'], ['windows', 'Fenster'], ['furniture', 'Möbel']] as const) {
    const a = parts(server, k), b = parts(client, k);
    if (a !== b) add(`Modell: ${a} ${de} (Server) ≠ ${b} (Browser)`);
  }
  return { same: count === 0, diffs, count };
}

/* ---------------- Raumvergleich zweier Stände ---------------- */

export interface PlanState {
  variant: Pick<FpVariant, 'units'>;
  parts: readonly FpModel[] | null;
}

export interface RoomRef {
  id: string;
  type: string;
  unitId: string | null;
  areaM2: number;
  /** Teilstück des Modells */
  part: number;
}

export interface FurnitureRef {
  id: string;
  type: string;
  roomId: string;
  /** Hauptmöbel der Gruppe (Stuhl am Tisch); fehlt = eigenständig */
  group?: string;
  w: number;
  d: number;
  rotation: number;
}

export interface PlanRoomDiff {
  /** Raum geteilt: aus `parent` (vorher) sind `created` (neu) entstanden; `parentAfter` = Rest des Raums nachher */
  split: { parent: RoomRef; parentAfter: RoomRef | null; created: RoomRef[] }[];
  /** Raum aufgegangen: `gone` (vorher) gibt es nicht mehr, seine Fläche liegt nachher in `into` */
  merged: { gone: RoomRef; into: RoomRef | null }[];
  /** Fläche geändert (ohne Räume, die geteilt wurden bzw. andere aufgenommen haben) */
  resized: { before: RoomRef; after: RoomRef; dA: number; rel: number }[];
  /** Raumart geändert */
  retyped: { before: RoomRef; after: RoomRef }[];
  /** Wohnungstyp geändert (Zimmerzahl) */
  unitRetyped: { index: number; from: string; to: string }[];
  furniture: {
    moved: { before: FurnitureRef; after: FurnitureRef; distM: number; dRot: number }[];
    removed: FurnitureRef[];
    added: FurnitureRef[];
    swapped: { before: FurnitureRef; after: FurnitureRef }[];
  };
}

/** Flächenänderung, ab der ein Raum als vergrößert bzw. verkleinert gilt (m²) */
export const RESIZE_MIN_M2 = 0.05;

function rooms(s: PlanState): Map<string, RoomRef> {
  const m = new Map<string, RoomRef>();
  (s.parts ?? []).forEach((p, part) => { for (const r of p.rooms) m.set(r.id, { id: r.id, type: r.type, unitId: r.unitId, areaM2: r.areaM2, part }); });
  return m;
}
function inRing(q: PtM, poly: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Modellraum eines Stands, in dessen Raumpolygon (Variante) der Modellpunkt `at` des Teilstücks `part` liegt */
function roomAt(s: PlanState, part: number, at: FpModelPt): string | null {
  const p = s.parts?.[part];
  if (!p) return null;
  const q = fpModelToBuilding(p.frame, at);
  const poly = s.variant.units.flatMap((u) => u.rooms).find((r) => r.polygon.length >= 3 && inRing(q, r.polygon))?.polygon;
  if (!poly) return null;
  const hits = p.rooms.filter((r) => inRing(fpModelToBuilding(p.frame, r.at), poly));
  return hits.length === 1 ? hits[0]!.id : null;
}
const atOf = (s: PlanState, id: string, part: number): FpModelPt | null => s.parts?.[part]?.rooms.find((r) => r.id === id)?.at ?? null;

function furniture(s: PlanState): Map<string, { f: FpModelFurniture; part: number }> {
  const m = new Map<string, { f: FpModelFurniture; part: number }>();
  (s.parts ?? []).forEach((p, part) => { for (const f of p.furniture) m.set(f.id, { f, part }); });
  return m;
}
const fref = (f: FpModelFurniture): FurnitureRef => ({ id: f.id, type: f.type, roomId: f.roomId, ...(f.group !== undefined ? { group: f.group } : {}), w: f.w, d: f.d, rotation: f.rotation });
const back = (p: FpModel, f: FpModelFurniture): FpModelPt | null => {
  const w = f.refWallId ? p.walls.find((x) => x.id === f.refWallId) : undefined;
  if (!w) return null;
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy) || 1;
  return [w.a[0] + (dx / l) * f.t - (dy / l) * f.offset, w.a[1] + (dy / l) * f.t + (dx / l) * f.offset];
};
const rotDiff = (a: number, b: number): number => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/** Raumvergleich zweier Stände desselben Plans (z. B. vorige und neue Fassung einer Bearbeitung) */
export function diffPlanRooms(before: PlanState, after: PlanState): PlanRoomDiff {
  const B = rooms(before), A = rooms(after);
  const out: PlanRoomDiff = { split: [], merged: [], resized: [], retyped: [], unitRetyped: [], furniture: { moved: [], removed: [], added: [], swapped: [] } };
  const busy = new Set<string>();
  // neu entstandene Räume: Elternraum = Raum vorher an ihrem Schildpunkt
  const bySplit = new Map<string, RoomRef[]>();
  for (const r of A.values()) {
    if (B.has(r.id)) continue;
    const at = atOf(after, r.id, r.part);
    const parent = at ? roomAt(before, r.part, at) : null;
    const key = parent ?? '';
    bySplit.set(key, [...(bySplit.get(key) ?? []), r]);
  }
  for (const [pid, created] of [...bySplit].sort((x, y) => x[0].localeCompare(y[0]))) {
    const parent = pid ? B.get(pid) : undefined;
    if (!parent) continue;
    out.split.push({ parent, parentAfter: A.get(pid) ?? null, created: created.sort((x, y) => x.id.localeCompare(y.id)) });
    busy.add(pid);
  }
  // verschwundene Räume: aufgenommen vom Raum nachher an ihrem Schildpunkt
  for (const r of [...B.values()].sort((x, y) => x.id.localeCompare(y.id))) {
    if (A.has(r.id)) continue;
    const at = atOf(before, r.id, r.part);
    const into = at ? roomAt(after, r.part, at) : null;
    const ref = into ? A.get(into) ?? null : null;
    out.merged.push({ gone: r, into: ref });
    if (ref) busy.add(ref.id);
  }
  for (const b of [...B.values()].sort((x, y) => x.id.localeCompare(y.id))) {
    const a = A.get(b.id);
    if (!a) continue;
    if (a.type !== b.type) out.retyped.push({ before: b, after: a });
    const dA = a.areaM2 - b.areaM2;
    if (!busy.has(b.id) && Math.abs(dA) >= RESIZE_MIN_M2) out.resized.push({ before: b, after: a, dA, rel: b.areaM2 > 0.5 ? dA / b.areaM2 : 0 });
  }
  const U = new Map(before.variant.units.map((u) => [u.index, u.unitType] as const));
  for (const u of after.variant.units) {
    const t0 = U.get(u.index);
    if (t0 !== undefined && t0 !== u.unitType) out.unitRetyped.push({ index: u.index, from: t0, to: u.unitType });
  }
  const FB = furniture(before), FA = furniture(after);
  for (const [id, { f: fb, part }] of [...FB].sort((x, y) => x[0].localeCompare(y[0]))) {
    const ha = FA.get(id);
    if (!ha) { out.furniture.removed.push(fref(fb)); continue; }
    const fa = ha.f;
    if (fa.type !== fb.type || Math.abs(fa.w - fb.w) > 1e-3 || Math.abs(fa.d - fb.d) > 1e-3) out.furniture.swapped.push({ before: fref(fb), after: fref(fa) });
    const p0 = before.parts?.[part], p1 = after.parts?.[ha.part];
    const q0 = p0 ? back(p0, fb) : null, q1 = p1 ? back(p1, fa) : null;
    const dist = q0 && q1 ? Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) : fa.t !== fb.t || fa.offset !== fb.offset || fa.refWallId !== fb.refWallId ? Infinity : 0;
    const dRot = rotDiff(fa.rotation, fb.rotation);
    if (dist > 1e-3 || dRot > 1e-3) out.furniture.moved.push({ before: fref(fb), after: fref(fa), distM: Number.isFinite(dist) ? Math.round(dist * 1000) / 1000 : -1, dRot: Math.round(dRot * 10) / 10 });
  }
  for (const [id, { f }] of [...FA].sort((x, y) => x[0].localeCompare(y[0]))) if (!FB.has(id)) out.furniture.added.push(fref(f));
  return out;
}
