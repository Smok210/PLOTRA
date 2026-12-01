// Räume, die in der Variante ein gemeinsames Polygon haben (Nutzermeldung 22.11.: Diele und Flur der Stufe 2 bzw. an der Gebäudefuge
// als ein Polygon „Diele“, im Bauteilmodell aber zwei Räume mit einer offenen Raumgrenze dazwischen). Der Wandgraph fand für solche
// Räume keine passende Fläche (mismatch/shared): Löschen ringsum wurde abgelehnt, Verschieben verfälschte die Flächen.
//
// Abhilfe vor dem Nachrechnen (applyPlanOps, Browser und Server gleich): die Räume werden im Modell zu einem – dem größeren –
// zusammengeführt, die offenen Raumgrenzen im Inneren des gemeinsamen Polygons werden Nähte (teilen keine Fläche mehr). Alle Verweise (Wände, Türen, Öffnungen,
// Fenster, Möbel, Freisitze, Vorsatzschalen) zeigen danach auf den bleibenden Raum. Gespeicherte Operationen mit der alten Kennung
// werden über die Rückgabe umgeleitet. Das Zusammenführen gilt nur, wenn der Wandgraph die Räume danach mindestens so gut wiedergibt
// wie vorher (sonst bleibt das Teilstück unverändert).

import { parseFpModel, type FpModel, type FpUnit, type FpVariant, type PtM } from './floorPlanDto.js';
import { dtoRoomIndex, toBuilding } from './planGraph/sync.js';
import { graphMismatches } from './planGraphOps.js';
import { SEAM_SUFFIX } from './planGraph/faces.js';
import type { Pt } from './planGraph/geom.js';

/** offene Raumgrenze mindestens so weit im Inneren des Polygons (m), sonst ist sie dessen Rand */
const INNER_M = 0.03;

function segDist(p: PtM, a: PtM, b: PtM): number {
  const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
  return Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t);
}
function inside(p: PtM, poly: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Punkt liegt im Inneren des Polygons, nicht auf seinem Rand */
const strictlyInside = (p: PtM, poly: readonly PtM[]): boolean => inside(p, poly) && poly.every((a, i) => segDist(p, a, poly[(i + 1) % poly.length]!) > INNER_M);

/** Verweise von Raum `drop` auf `keep` umhängen und `drop` entfernen; offene Raumgrenzen `walls` entfernen */
function mergeInto(part: FpModel, keep: string, drop: string, walls: ReadonlySet<string>): void {
  const map = (id: string | null | undefined): string | null | undefined => (id === drop ? keep : id);
  // offene Grenzen bleiben als Naht stehen (Knoten für Wandketten wie bisher – gespeicherte Operationen rechnen unverändert), teilen
  // aber keine Fläche mehr (planGraph/faces.ts)
  for (const w of part.walls) if (walls.has(w.id)) { w.id = w.id + SEAM_SUFFIX; w.roomLeft = keep; w.roomRight = keep; }
  for (const w of part.walls) { if (w.roomLeft === drop) w.roomLeft = keep; if (w.roomRight === drop) w.roomRight = keep; }
  for (const d of part.doors) { d.rooms = [map(d.rooms[0]) ?? null, map(d.rooms[1]) ?? null]; d.swingInto = map(d.swingInto) ?? null; }
  for (const o of part.openings ?? []) o.rooms = [map(o.rooms[0]) ?? null, map(o.rooms[1]) ?? null];
  for (const f of part.windows) f.roomId = map(f.roomId) ?? null;
  for (const f of part.furniture) f.roomId = map(f.roomId) as string;
  for (const b of part.balconies) b.roomId = map(b.roomId) ?? null;
  for (const l of part.linings ?? []) l.roomId = map(l.roomId) ?? null;
  const k = part.rooms.find((r) => r.id === keep)!, d = part.rooms.find((r) => r.id === drop)!;
  k.areaM2 = Math.round((k.areaM2 + d.areaM2) * 1000) / 1000;
  k.wallIds = [...new Set([...k.wallIds, ...d.wallIds])].map((id) => (walls.has(id) ? id + SEAM_SUFFIX : id));
  part.rooms = part.rooms.filter((r) => r.id !== drop);
}

/**
 * Räume mit gemeinsamem Polygon der Variante je Teilstück zusammenführen (verändert `parts`, die Aufrufer arbeiten auf Kopien).
 * Ergebnis: alte Raumkennung → bleibende.
 */
export function mergeSharedRooms(parts: FpModel[], units: readonly FpUnit[]): Map<string, string> {
  const alias = new Map<string, string>();
  if (!units?.length) return alias;
  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi]!;
    const groups = new Map<string, { ui: number; ri: number; ids: string[] }>();
    for (const r of part.rooms) {
      if (!r.unitId) continue;
      const h = dtoRoomIndex(units, part.frame, r.at as Pt);
      if (!h) continue;
      const k = `${h.ui}:${h.ri}`;
      (groups.get(k) ?? groups.set(k, { ...h, ids: [] }).get(k)!).ids.push(r.id);
    }
    for (const g of groups.values()) {
      if (g.ids.length < 2) continue;
      const poly = units[g.ui]!.rooms[g.ri]!.polygon;
      const rooms = g.ids.map((id) => part.rooms.find((r) => r.id === id)!);
      if (new Set(rooms.map((r) => r.unitId)).size !== 1) continue;
      // offene Raumgrenzen im Inneren des Polygons
      const open = new Set(part.walls.filter((w) => (w.kind === 'virtuell' || !(w.thickness > 0)) && strictlyInside(toBuilding(part.frame, [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]), poly)).map((w) => w.id));
      if (!open.size) continue;
      const trial: FpModel = JSON.parse(JSON.stringify(part)) as FpModel;
      const keep = [...rooms].sort((a, b) => b.areaM2 - a.areaM2)[0]!.id;
      for (const r of rooms) if (r.id !== keep) mergeInto(trial, keep, r.id, open);
      // nur übernehmen, wenn der Graph die Räume danach mindestens so gut wiedergibt und der bleibende Raum passt
      const before = graphMismatches(part, units as FpUnit[]);
      const after = graphMismatches(trial, units as FpUnit[]);
      if (after.length > before.length || after.some((m) => m.roomId === keep)) continue;
      Object.assign(part, trial);
      for (const r of rooms) if (r.id !== keep) alias.set(r.id, keep);
    }
  }
  return alias;
}

const editCache = new WeakMap<object, FpModel[] | null>();
/**
 * Teilstücke, wie der Editor sie bearbeitet (wie applyPlanOps ohne Operationen): Räume mit gemeinsamem Polygon zusammengeführt. Für
 * die Oberfläche, solange noch keine Bearbeitung besteht – sonst wählte sie Räume, die es beim Nachrechnen nicht mehr gibt.
 */
export function editableParts(v: Pick<FpVariant, 'model' | 'units'>): FpModel[] | null {
  const key = (v.model ?? v) as object;
  if (editCache.has(key)) return editCache.get(key)!;
  const parsed = parseFpModel(v);
  let out: FpModel[] | null = parsed;
  if (parsed) {
    const parts = JSON.parse(JSON.stringify(parsed)) as FpModel[];
    out = mergeSharedRooms(parts, v.units).size ? parts : parsed;
  }
  editCache.set(key, out);
  return out;
}
