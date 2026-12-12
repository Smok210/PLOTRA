// Gebäudeverbund (Dok. 69): Gebäude mit gleicher `properties.complexId` entstehen bei der Zerlegung verzweigter Polygone
// (T, X, Y) und beim Solitär. Hier die reinen Hilfen der App: Teile finden, gemeinsam verschieben und drehen, den Umriss
// aller Teile zu einem Polygon vereinigen (Umriss des Verbunds bearbeiten → Engine zerlegt neu).
import polygonClipping from 'polygon-clipping';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { mitreWarp } from '@plotra/engine/mitre';
import { footprintPolygon, transformPoints } from '../util/geo';
import { basicFloors } from './factory';
import { simplifyRing } from './parcels.svelte';

/** complexId eines Objekts (nur Gebäude), sonst null */
export function complexIdOf(o: PlotraObject | null | undefined): string | null {
  if (!o || o.type !== 'building') return null;
  const cid = (o.properties as { complexId?: unknown } | undefined)?.complexId;
  return typeof cid === 'string' && cid ? cid : null;
}

/** alle Gebäude des Verbunds `cid` in Reihenfolge der Objektliste */
export function partsOfComplex(objects: PlotraObject[], cid: string | null): BuildingObject[] {
  if (!cid) return [];
  return objects.filter((o): o is BuildingObject => o.type === 'building' && complexIdOf(o) === cid);
}

/** Teile des Verbunds, zu dem `id` gehört; leer, wenn das Gebäude allein steht (kein Verbund oder nur ein Teil übrig) */
export function complexPartsOf(objects: PlotraObject[], id: string | null): BuildingObject[] {
  if (!id) return [];
  const parts = partsOfComplex(objects, complexIdOf(objects.find((o) => o.id === id)));
  return parts.length > 1 ? parts : [];
}

/** Drehung eines Punkts um `c` um `deg` Grad (gegen den Uhrzeigersinn) */
export function rotatePointAbout(p: Point2, c: Point2, deg: number): Point2 {
  const r = (deg * Math.PI) / 180;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
}

/** Objekte `ids` um (dx, dy) verschoben; gesperrte bleiben stehen. Neue Liste, andere Objekte unverändert (gleiche Referenz). */
export function moveObjects(objects: PlotraObject[], ids: Iterable<string>, dx: number, dy: number): PlotraObject[] {
  const set = new Set(ids);
  return objects.map((o) => {
    if (!set.has(o.id) || o.properties?.isLocked) return o;
    const p = o.transformation.position;
    return { ...o, transformation: { ...o.transformation, position: { ...p, x: p.x + dx, y: p.y + dy } } } as PlotraObject;
  });
}

/** Objekte `ids` gemeinsam um `pivot` gedreht (Lage und Drehwinkel jedes Teils); gesperrte bleiben stehen. */
export function rotateObjects(objects: PlotraObject[], ids: Iterable<string>, pivot: Point2, deg: number): PlotraObject[] {
  const set = new Set(ids);
  return objects.map((o) => {
    if (!set.has(o.id) || o.properties?.isLocked) return o;
    const p = o.transformation.position;
    const q = rotatePointAbout(p, pivot, deg);
    const rot = +((o.transformation.rotation ?? 0) + deg).toFixed(3);
    return { ...o, transformation: { ...o.transformation, position: { ...p, x: q.x, y: q.y }, rotation: rot } } as PlotraObject;
  });
}

/**
 * Umriss eines Verbundteils in seinen lokalen Koordinaten: Footprint-Polygon, an Fugen (`joints`, Dok. 69) mit der Gehrung
 * der Engine (mitre.ts). Ohne Gehrung bliebe am schräg anstoßenden Ende eine Kerbe bzw. ein Überstand.
 */
export function partOutline(b: BuildingObject): Point2[] {
  const fp = b.footprint;
  const P = footprintPolygon(fp);
  if (fp.type !== 'polyline' || (!fp.joints && !fp.gableMitre) || P.length < 4) return P;
  // Fuge vor schrägem Giebel (gableMitre: freier Giebel schräg wie gezeichnet, Engine polygonLine.ts)
  const start = fp.joints?.start ?? fp.gableMitre?.start;
  const end = fp.joints?.end ?? fp.gableMitre?.end;
  const pts = fp.points;
  const n = pts.length;
  if (n < 2 || (!start && !end)) return P;
  if (n === 2) return P.map(mitreWarp(pts[0], pts[1], { start, end }));
  // polylineToPolygon: [linke Versätze 0…n−1, rechte Versätze n−1…0] – Kappen am Anfang (0, 2n−1) und am Ende (n−1, n)
  const ws = start ? mitreWarp(pts[0], pts[1], { start }) : null;
  const we = end ? mitreWarp(pts[n - 2], pts[n - 1], { end }) : null;
  return P.map((p, i) => (ws && (i === 0 || i === 2 * n - 1) ? ws(p) : we && (i === n - 1 || i === n) ? we(p) : p));
}

/** Welt-Umriss eines Gebäudes (Umriss mit Transformation) */
export function worldOutline(b: BuildingObject): Point2[] {
  return transformPoints(partOutline(b), b.transformation);
}

const ringArea = (q: Point2[]) => q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0) / 2;

/** Mitte (Flächenschwerpunkt) aller Teile – Drehpunkt ohne eigenen Klick */
export function complexCenter(parts: BuildingObject[]): Point2 | null {
  let ax = 0;
  let ay = 0;
  let aw = 0;
  for (const b of parts) {
    const P = worldOutline(b);
    const a = Math.abs(ringArea(P));
    if (!P.length || a < 1e-9) continue;
    ax += (P.reduce((s, p) => s + p.x, 0) / P.length) * a;
    ay += (P.reduce((s, p) => s + p.y, 0) / P.length) * a;
    aw += a;
  }
  return aw > 0 ? { x: ax / aw, y: ay / aw } : null;
}

export type UnionResult = { ok: true; ring: Point2[] } | { ok: false; reason: 'empty' | 'apart' | 'hole' };

/**
 * Vereinigung der Umrisse aller Teile (Welt-Koordinaten) zu einem Polygon. Fugen zwischen den Teilen liegen auf
 * gemeinsamen Kanten; gegen Rundungsreste werden die Punkte auf 1 cm gerastet. Bleibt trotzdem eine Haarfuge, werden die
 * Teile um 2 cm aufgeweitet vereinigt und das Ergebnis um 2 cm zurückgenommen (schließt die Fuge, Außenkanten bleiben).
 * Zerfällt die Vereinigung in mehrere Stücke ('apart') oder bleibt ein Innenhof ('hole'), gibt es kein einzelnes Polygon.
 */
export function unionOfParts(parts: BuildingObject[]): UnionResult {
  const rings = parts.map(worldOutline).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 1e-6);
  if (!rings.length) return { ok: false, reason: 'empty' };
  const snap = (v: number) => Math.round(v * 100) / 100;
  const geoms = rings.map((r) => [[...r, r[0]].map((p) => [snap(p.x), snap(p.y)] as [number, number])]);
  let result = polygonClipping.union(geoms[0] as never, ...(geoms.slice(1) as never[]));
  if (result.length > 1) {
    // Teile, die sich nur fast berühren (Rundung der Fugen): leicht aufgeweitet vereinigen und die Fugenlücke so schließen
    const grown = rings.map((r) => [[...grow(r, 0.02), grow(r, 0.02)[0]].map((p) => [p.x, p.y] as [number, number])]);
    const merged = polygonClipping.union(grown[0] as never, ...(grown.slice(1) as never[]));
    if (merged.length === 1) result = [[shrinkRing(merged[0][0], 0.02), ...merged[0].slice(1)]];
  }
  if (result.length !== 1) return { ok: false, reason: 'apart' };
  const poly = result[0];
  if (poly.length > 1 && poly.slice(1).some((h) => Math.abs(ringArea(h.map(([x, y]) => ({ x, y })))) > 0.5)) return { ok: false, reason: 'hole' };
  const ring = poly[0].map(([x, y]) => ({ x, y }));
  if (ring.length > 1 && Math.hypot(ring[0].x - ring[ring.length - 1].x, ring[0].y - ring[ring.length - 1].y) < 1e-9) ring.pop();
  const simple = simplifyRing(ring, 0.03);
  if (simple.length < 3) return { ok: false, reason: 'empty' };
  // gegen den Uhrzeigersinn wie die gezeichneten Polygone
  return { ok: true, ring: ringArea(simple) < 0 ? simple.reverse() : simple };
}

/**
 * Vereinigung mit Hof (Nutzer 11.12.2026: übereinander gezeichnete Baukörper zu einem verschmelzen – ein Riegel schließt eine U-Form):
 * Ein Polygon-Gebäude kann keinen Hof tragen. Der Ring wird mit einem geraden Schnitt durch den Hof in zwei hoffreie Teile zerlegt –
 * der Schnitt mit der kürzesten Länge im Baukörper (Richtungen in 7,5°-Schritten). Die Teile bilden einen Verbund (Fuge am Schnitt).
 * null: mehr als ein Hof oder kein Schnitt ergibt genau zwei Teile ohne Hof.
 */
export function cutCourtyard(parts: BuildingObject[]): Point2[][] | null {
  const rings = parts.map(worldOutline).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 1e-6);
  if (!rings.length) return null;
  const snap = (v: number) => Math.round(v * 100) / 100;
  const geoms = rings.map((r) => [[...r, r[0]].map((p) => [snap(p.x), snap(p.y)] as [number, number])]);
  let u = polygonClipping.union(geoms[0] as never, ...(geoms.slice(1) as never[]));
  if (u.length > 1) {
    const grown = rings.map((r) => [[...grow(r, 0.02), grow(r, 0.02)[0]].map((p) => [p.x, p.y] as [number, number])]);
    u = polygonClipping.union(grown[0] as never, ...(grown.slice(1) as never[]));
  }
  if (u.length !== 1) return null;
  const holes = u[0].slice(1).filter((h) => Math.abs(ringArea(h.map(([x, y]) => ({ x, y })))) > 0.5);
  if (holes.length !== 1) return null;
  const hole = holes[0].map(([x, y]) => ({ x, y }));
  const c = hole.reduce((m, q) => ({ x: m.x + q.x / hole.length, y: m.y + q.y / hole.length }), { x: 0, y: 0 });
  const outer = u[0][0].map(([x, y]) => ({ x, y }));
  const R = 4 * Math.max(...outer.map((q) => Math.hypot(q.x - c.x, q.y - c.y))) + 10;
  let best: { pieces: Point2[][]; cost: number } | null = null;
  for (let k = 0; k < 24; k++) {
    const th = (k * Math.PI) / 24;
    const d = { x: Math.cos(th), y: Math.sin(th) };
    const n = { x: -d.y, y: d.x };
    const half = (sg: number) => [[[c.x - d.x * R, c.y - d.y * R], [c.x + d.x * R, c.y + d.y * R], [c.x + d.x * R + n.x * R * sg, c.y + d.y * R + n.y * R * sg], [c.x - d.x * R + n.x * R * sg, c.y - d.y * R + n.y * R * sg], [c.x - d.x * R, c.y - d.y * R]]];
    let a, b;
    try {
      a = polygonClipping.intersection(u as never, half(1) as never);
      b = polygonClipping.intersection(u as never, half(-1) as never);
    } catch {
      continue;
    }
    if (a.length !== 1 || b.length !== 1 || a[0].length !== 1 || b[0].length !== 1) continue;
    const pa = a[0][0].map(([x, y]) => ({ x, y }));
    const pb = b[0][0].map(([x, y]) => ({ x, y }));
    // Schnittlänge im Baukörper = Umfang beider Teile − Umfang des Rings mit Hof (die Schnittkanten zählen in jedem Teil einmal)
    const per = (q: Point2[]) => q.reduce((s, p, i) => s + Math.hypot(q[(i + 1) % q.length].x - p.x, q[(i + 1) % q.length].y - p.y), 0);
    const cost = (per(pa) + per(pb) - per(outer) - per(hole)) / 2;
    // kein Splitter: jedes Teil mindestens 15 % der Fläche
    const area = Math.abs(ringArea(pa)) + Math.abs(ringArea(pb));
    if (Math.min(Math.abs(ringArea(pa)), Math.abs(ringArea(pb))) < 0.15 * area) continue;
    if (!best || cost < best.cost - 1e-6) best = { pieces: [pa, pb], cost };
  }
  if (!best) return null;
  return best.pieces.map((q) => {
    const r = q.length > 1 && Math.hypot(q[0].x - q[q.length - 1].x, q[0].y - q[q.length - 1].y) < 1e-9 ? q.slice(0, -1) : q;
    const sr = simplifyRing(r, 0.03);
    return ringArea(sr) < 0 ? sr.reverse() : sr;
  });
}

/** Gebäude aus einem Welt-Umriss nach dem Muster des Hauptteils (Transformation, Eigenschaften), Geschosse vom höchsten Teil */
export function partFromRing(parts: BuildingObject[], ring: Point2[], id: string, complexId: string): BuildingObject {
  const host = parts.find((p) => p.id === complexId) ?? parts[0];
  const tallest = parts.reduce((a, b) => (floorsOf(b).length > floorsOf(a).length ? b : a));
  const hd = host.detailing;
  const roof = hd.type !== 'detailed' ? hd.roof : hd.blocks[0]?.roof;
  const tr = { position: { ...host.transformation.position }, rotation: host.transformation.rotation ?? 0 };
  const b: BuildingObject = {
    ...host,
    id,
    footprint: { type: 'polygon', polygon: ring.map((p) => toLocalPoint(p, tr)) },
    detailing: { type: 'basic', floors: floorsOf(tallest), niaToGfaRatio: hd.type === 'basic' ? hd.niaToGfaRatio : 0.8, ...(roof ? { roof } : {}) },
    transformation: { ...host.transformation, position: { ...host.transformation.position } },
    properties: { ...host.properties, complexId }
  };
  delete (b.properties as Record<string, unknown>).plainVolume;
  return b;
}

/** Ring um `d` nach außen versetzt (Gehrung an den Ecken; für kleine d bei Gebäudeumrissen ausreichend) */
export function grow(ring: Point2[], d: number): Point2[] {
  const ccw = ringArea(ring) > 0;
  const s = ccw ? 1 : -1;
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i - 1 + n) % n];
    const b = ring[(i + 1) % n];
    const n1 = norm(a, p, s);
    const n2 = norm(p, b, s);
    const mx = n1.x + n2.x;
    const my = n1.y + n2.y;
    const l = Math.hypot(mx, my) || 1;
    const cos = (mx / l) * n1.x + (my / l) * n1.y;
    const k = d / Math.max(0.3, cos);
    return { x: p.x + (mx / l) * k, y: p.y + (my / l) * k };
  });
}
function norm(a: Point2, b: Point2, s: number): Point2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  // Außennormale eines Rings gegen den Uhrzeigersinn: rechts der Laufrichtung
  return { x: (s * dy) / l, y: (-s * dx) / l };
}
function shrinkRing(ring: [number, number][], d: number): [number, number][] {
  const pts = ring.map(([x, y]) => ({ x, y }));
  if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop();
  const out = grow(pts, -d);
  return [...out, out[0]].map((p) => [p.x, p.y]);
}

/** Welt-Punkt in die lokalen Koordinaten einer Transformation */
export function toLocalPoint(p: Point2, tr: { position: Point2; rotation: number }): Point2 {
  const r = (-(tr.rotation ?? 0) * Math.PI) / 180;
  const x = p.x - tr.position.x;
  const y = p.y - tr.position.y;
  return { x: +(x * Math.cos(r) - y * Math.sin(r)).toFixed(3), y: +(x * Math.sin(r) + y * Math.cos(r)).toFixed(3) };
}

/** Geschosse eines Teils als einfache Geschossliste (Höhen und Nutzungen bleiben, so weit bekannt) */
function floorsOf(b: BuildingObject): { height: number; functionId: string }[] {
  const d = b.detailing;
  if (d.type === 'basic' && d.floors.length) return d.floors.map((f) => ({ ...f }));
  if (d.type === 'detailed' && d.blocks.length) {
    const top = d.blocks.reduce((a, x) => (x.numberOfFloors > a.numberOfFloors ? x : a));
    return basicFloors(top.numberOfFloors).map((f, i) => ({
      height: i === 0 ? top.firstFloorHeight || f.height : top.floorHeight || f.height,
      functionId: top.floorFunctionIds?.[i] ?? f.functionId
    }));
  }
  if (d.type === 'volume') return basicFloors(Math.max(1, Math.round(d.height / 3)));
  return basicFloors(5);
}

/**
 * Die Teile eines Verbunds zu einem Polygon-Gebäude vereinigen (Umriss des Verbunds bearbeiten). Das Ergebnis trägt die id
 * und die complexId des Hauptteils (id = complexId, sonst das erste Teil) und dessen Transformation; Geschosse vom
 * höchsten Teil. Die Engine zerlegt es beim Neuberechnen wieder in Teile desselben Verbunds.
 */
export function mergeComplex(parts: BuildingObject[]): { ok: true; building: BuildingObject } | { ok: false; reason: 'empty' | 'apart' | 'hole' } {
  if (!parts.length) return { ok: false, reason: 'empty' };
  const u = unionOfParts(parts);
  if (!u.ok) return u;
  const cid = complexIdOf(parts[0]);
  const host = parts.find((p) => p.id === cid) ?? parts[0];
  const tallest = parts.reduce((a, b) => (floorsOf(b).length > floorsOf(a).length ? b : a));
  const hd = host.detailing;
  const roof = hd.type !== 'detailed' ? hd.roof : hd.blocks[0]?.roof;
  const tr = { position: { ...host.transformation.position }, rotation: host.transformation.rotation ?? 0 };
  const building: BuildingObject = {
    ...host,
    footprint: { type: 'polygon', polygon: u.ring.map((p) => toLocalPoint(p, tr)) },
    detailing: { type: 'basic', floors: floorsOf(tallest), niaToGfaRatio: hd.type === 'basic' ? hd.niaToGfaRatio : 0.8, ...(roof ? { roof } : {}) },
    transformation: { ...host.transformation, position: { ...host.transformation.position } },
    properties: { ...host.properties, complexId: cid ?? host.id }
  };
  // Zerlegungsreste der Teile gelten nicht für den vereinigten Umriss
  delete (building.properties as Record<string, unknown>).plainVolume;
  return { ok: true, building };
}

/** Objektliste mit dem vereinigten Gebäude an der Stelle des ersten Teils, die übrigen Teile entfernt */
export function replaceParts(objects: PlotraObject[], parts: BuildingObject[], merged: BuildingObject): PlotraObject[] {
  const ids = new Set(parts.map((p) => p.id));
  let placed = false;
  const out: PlotraObject[] = [];
  for (const o of objects) {
    if (!ids.has(o.id)) out.push(o);
    else if (!placed) {
      out.push(merged);
      placed = true;
    }
  }
  return out;
}
