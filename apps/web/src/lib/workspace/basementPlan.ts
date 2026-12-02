// Untergeschosse im Schritt „Grundrisse“ (Nutzer 20.11.2026: „Bei den Grundrissen sollten sich auch die Untergeschosse
// darstellen lassen.“). Vereinfachter, regelbasierter UG-Plan – nur Anzeige, kein Generatorergebnis:
//
// - Ein Gebäude hat Untergeschosse, wenn eine geplante Tiefgarage (Parkobjekt „underground-parking“ bzw. Parkhaus unter
//   Gelände) unter ihm liegt; Zahl der UG = Geschosse der Tiefgarage. Ohne Tiefgarage ein UG, solange der Keller an ist
//   (Gebäudeschalter `properties.cellar`, Vorgabe an – Dok. 96).
// - Umriss je UG: 1. UG = Gebäudeumriss ∪ Tiefgarage(n), tiefere UG = die Tiefgaragen mit so vielen Ebenen.
// - Kerne (Treppenhaus/Aufzug aus den meshDatas, Treppe/Aufzug/Schächte aus dem detaillierten Grundriss) laufen an derselben
//   Lage durch; in tieferen UG nur, soweit sie in der Tiefgarage stehen.
// - Nebenräume im 1. UG an den Kernen (Kellergang, Hausanschluss-, Technik-, Fahrradraum, Kellerabteile) und die
//   Tiefgarage je Ebene kommen aus der Engine (@plotra/engine/basement: buildingBasement, garageLevels): das 1. UG ist
//   dort schon ohne die Nebenraumzone aller Gebäude darüber geplant – dieselbe Zahl wie Kennzahlen, Stellplatznachweis,
//   3D und Server (Nutzerentscheidung 20.11.2026: angleichen). Regeln und Rechtsgrundlage siehe basement.ts der Engine.
//   BGF der UG zählt nicht zur Wohnfläche (WoFlV: Kellerräume außer Ansatz).
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { buildingBasement, centroidOf, footprintPolys, garagePropsOf, garageRooms, localOf, worldOf, type BasementRoom } from '@plotra/engine/basement';
import { garageRest, type GarageLayout } from '@plotra/engine/garage';
import type { BuildingObject, ParkingObject, PlotraObject } from '../types';
import { pointInRing, ringArea, type P, type Ring } from './floorPlan';
import { plannedGarageLevels } from './parkingLayout';
import type { FpVariant } from './floorPlanDto';

export { BIKE_M2, BIKES_PER_UNIT, CELLAR_M2, CELLAR_W, CORRIDOR_W, AISLE_W, UTILITY_M2, technicalM2, type BasementRoom, type BasementRoomKind, type HighRiseBasement } from '@plotra/engine/basement';
import { CELLAR_M2 } from '@plotra/engine/basement';

export interface BasementGarage {
  id: string;
  name: string;
  outline: Ring;
  /** Stellplätze dieses Geschosses (im 1. UG ohne die Nebenraumzone, wie gezählt) */
  spots: Ring[];
  /** Stellplätze, die im 1. UG gegenüber den tieferen Ebenen der Nebenraumzone weichen */
  displaced: number;
  /** Fahrgassen-Leitlinien (Innenring der Randreihe) */
  aisles: Ring[];
  ramp: Ring | null;
  /**
   * Zufahrt vor der Rampenmündung (Nutzer 02.12.2026: „Zufahrt der Rampe klar erkenntlich“): die von Stellplätzen freizuhaltende
   * Fahrfläche in Verlängerung der Rampe (Belegungs- und Rangierzone der Engine, garage.ts rampZones), gebäudelokal
   */
  approach: Ring[];
  /** Restflächen dieser Ebene (nur tiefere Ebenen, siehe BasementLevel.rest) */
  rest: Ring[];
  levels: number;
  /** Stellplätze dieses Geschosses laut Engine (Layout bzw. Fläche/Stellplatz) */
  spotsPerLevel: number;
  /** ohne geplantes Layout (nur nach Fläche bemessen) */
  areaOnly: boolean;
}
export interface BasementLevel {
  /** 1 = 1. UG */
  level: number;
  /** Umriss (äußere Ringe gegen den Uhrzeigersinn, Löcher im Uhrzeigersinn) */
  outline: Ring[];
  /** Gebäudeumriss darüber (gestrichelt) */
  above: Ring[];
  cores: Ring[];
  stairs: Ring[];
  lifts: Ring[];
  shafts: Ring[];
  /** Kerne anderer Gebäude in der gemeinsamen Tiefgarage */
  otherCores: Ring[];
  garages: BasementGarage[];
  rooms: BasementRoom[];
  /**
   * Restflächen der tieferen Ebenen (weder Stellplatz noch Fahrfläche, Engine garageRest) – im 1. UG sind sie Räume der Engine
   * (Lager, Installationsfläche); das Blatt zeichnet beide schraffiert (Nutzer 02.12.2026)
   */
  rest: Ring[];
  /**
   * Räume der Nachbarhäuser in derselben Tiefgarage (nur 1. UG, nur Darstellung – Kennzahlen zählen `rooms`): sonst bliebe dort im
   * Plan des einen Hauses weiße Fläche, während das 2. UG an derselben Stelle Restfläche zeigt
   */
  otherRooms: BasementRoom[];
  /** Grundrisse des Gebäudes sind generiert: Nebenräume mit Wänden und Kellerabteilen, sonst als einfache Flächen */
  generated: boolean;
  /** BGF des Geschosses (m²) – nicht Teil der Wohnfläche */
  gfa: number;
  spots: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}
export interface BasementPlan {
  levels: BasementLevel[];
  units: number;
  cellars: { needed: number; placed: number; areaEach: number };
  bikes: { spaces: number; placed: number };
  technical: boolean;
  /** Dok. 81 Phase F: Hochhaus – Sicherheitsschleusen und Technikräume im 1. UG */
  highRise?: import('@plotra/engine/basement').HighRiseBasement;
}

type V = { x: number; y: number };
const toP = (p: V): P => [p.x, p.y];

const closeRing = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0][0], r[0][1]]];
const openRing = (r: [number, number][]): Ring => {
  const pts = r.map((p) => [p[0], p[1]] as P);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
};
const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? [...r].reverse() : r);
const multiRings = (m: MultiPolygon): Ring[] => m.flatMap((pg) => pg.map((r, i) => (i === 0 ? ccw(openRing(r)) : [...ccw(openRing(r))].reverse())));
function safeUnion(polys: Polygon[]): MultiPolygon {
  if (!polys.length) return [];
  try {
    return polygonClipping.union(polys[0], ...polys.slice(1));
  } catch {
    return polys.map((p) => p);
  }
}

/** UG-Grundlage der Engine (gemerkt je Gebäude, Objektliste und meshDatas) */
const bbCache = new WeakMap<object, { objects: readonly PlotraObject[]; meshes: unknown; v: ReturnType<typeof buildingBasement> }>();
function basementOf(b: BuildingObject, objects: readonly PlotraObject[]) {
  if (b.detailing.type !== 'detailed') return null;
  const meshes = b.detailing.meshDatas;
  const c = bbCache.get(b);
  if (c && c.objects === objects && c.meshes === meshes) return c.v;
  const v = buildingBasement(b as never, objects as never);
  bbCache.set(b, { objects, meshes, v });
  return v;
}

/** Restflächen einer Ebene der Tiefgarage (Welt), gemerkt je Layout */
const restCache = new WeakMap<GarageLayout, [number, number][][]>();
function restOf(o: ParkingObject, layout: GarageLayout): [number, number][][] {
  const c = restCache.get(layout);
  if (c) return c;
  const pr = o.properties;
  const tw = worldOf(o as never);
  const outline = (o.footprint.type === 'polygon' ? o.footprint.polygon : []).map(tw);
  const cores = (pr.garage?.cores ?? []).map((k) => k.map(tw));
  const ramp = pr.garage?.ramp ? pr.garage.ramp.map(tw) : null;
  let v: [number, number][][] = [];
  try {
    v = garageRest(outline, cores, ramp, garagePropsOf(pr as never), layout, 1).map((r) => r.ring.map((q) => [q.x, q.y] as [number, number]));
  } catch {
    v = [];
  }
  restCache.set(layout, v);
  return v;
}
/** Zufahrt vor der Rampenmündung (Welt): Belegungszone hinter der Mündung und die Rangierzone davor */
function approachOf(layout: GarageLayout | undefined): V[][] {
  const z = layout?.rampZones;
  if (!z || z.body.length !== 4) return [];
  const [r0, r1, r2, r3] = z.body;
  const b = { x: (r2.x + r3.x) / 2, y: (r2.y + r3.y) / 2 };
  const a = { x: (r0.x + r1.x) / 2, y: (r0.y + r1.y) / 2 };
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  // Teil der Belegungszone hinter der Mündung (die Zone reicht eine Gassenbreite über beide Enden der Rampe)
  const occ = z.occupied;
  const beyond = (q: V) => (q.x - b.x) * u.x + (q.y - b.y) * u.y > -1e-6;
  const head = occ.filter(beyond);
  const out: V[][] = [];
  if (head.length === 2) {
    const n = { x: -u.y, y: u.x };
    const w = Math.hypot(r1.x - r0.x, r1.y - r0.y) / 2;
    const s = (k: number) => ({ x: b.x + n.x * k, y: b.y + n.y * k });
    const far = head.map((q) => (q.x - b.x) * u.x + (q.y - b.y) * u.y);
    const d = Math.max(...far);
    out.push([s(-w), s(w), { x: s(w).x + u.x * d, y: s(w).y + u.y * d }, { x: s(-w).x + u.x * d, y: s(-w).y + u.y * d }]);
  }
  const m = z.maneuvering.find((q) => q.every(beyond));
  if (m) out.push(m);
  return out;
}

/** Umrisse der Tiefgaragen unter dem Gebäude (gebäudelokal) – für den gemeinsamen Blattrahmen (sheetFrame.ts) */
export function basementFrameRings(b: BuildingObject, objects: readonly PlotraObject[]): Ring[] {
  const bb = basementOf(b, objects);
  return bb ? [...bb.garages.map((g) => g.outline), ...bb.outline] : [];
}

/** Zahl der Untergeschosse eines Gebäudes (0 = keins) */
export function basementLevels(b: BuildingObject, objects: readonly PlotraObject[]): number {
  const bb = basementOf(b, objects);
  return bb ? Math.max(1, ...bb.garages.map((g) => g.levels)) : 0;
}

const boundsOf = (rings: Ring[]) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings)
    for (const [x, y] of r) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  return { minX, minY, maxX, maxY };
};

/**
 * Vereinfachter UG-Plan eines Gebäudes (gebäudelokale Koordinaten wie extractFloor); null ohne Untergeschoss.
 * @param detailed detaillierte Grundrisse der Abschnitte (Treppe, Aufzug, Schächte); leer = nur die Kerne der Engine
 */
export function basementPlan(b: BuildingObject, objects: readonly PlotraObject[], detailed: readonly { variant: FpVariant }[] = []): BasementPlan | null {
  if (b.detailing.type !== 'detailed') return null;
  const bb = basementOf(b, objects);
  if (!bb) return null;
  const gs = bb.garages;
  // Keller ohne Tiefgarage (Dok. 96): ein UG unter dem Gebäude
  const nLevels = Math.max(1, ...gs.map((g) => g.levels));
  const loc = localOf(b);
  const units = bb.units;
  const inGarage = (p: P, lvl: number) => gs.some((g) => g.levels >= lvl && pointInRing(p, g.outline));
  const locRing = (r: V[]): Ring => r.map((q) => loc(q));

  // Tiefgaragen der Engine (gebäudelokal): 1. UG ohne die Nebenraumzone, tiefere Ebenen voll
  const layouts = gs.map((g) => {
    const p = g.o.properties as ParkingObject['properties'];
    const gl = p.garage ? plannedGarageLevels(g.o as unknown as PlotraObject, objects) : null;
    const area = Math.abs(ringArea(g.outline));
    return {
      g,
      gl,
      first: (gl?.first.spots ?? []).map(locRing),
      rest: (gl?.rest.spots ?? []).map(locRing),
      aisles: (gl?.rest.perimeterLines ?? []).map(locRing),
      ramp: p.garage?.ramp ? p.garage.ramp.map((q) => loc(worldOf(g.o)(q))) : null,
      approach: approachOf(gl?.rest).map(locRing),
      restDeep: gl ? restOf(g.o as unknown as ParkingObject, gl.rest).map((r) => locRing(r.map(([x, y]) => ({ x, y })))) : [],
      areaSpots: Math.max(0, Math.floor(area / Math.max(1, p.areaPerParkingSpot || 25))),
      areaOnly: !gl
    };
  });

  // Treppe, Aufzug, Schächte aus dem detaillierten Grundriss
  const stairs = detailed.flatMap((d) => d.variant.cores.map((c) => c.stair.map(toP)));
  const lifts = detailed.flatMap((d) => d.variant.cores.flatMap((c) => (c.lift ? [c.lift.map(toP)] : [])));
  const shafts = detailed.flatMap((d) => d.variant.shafts.map((s) => s.map(toP)));

  // ---- Nebenräume im 1. UG (Engine) ----
  const ug1Rings = multiRings(safeUnion([...footprintPolys(bb.outline), ...gs.map((g) => [closeRing(g.outline)] as Polygon)]));
  const ownCores = bb.cores;
  const otherCores = bb.otherCores;
  const rooms: BasementRoom[] = bb.zone.rooms;
  const otherRooms: BasementRoom[] = gs
    .filter((g) => (g.o.properties as ParkingObject['properties']).garage)
    .flatMap((g) => garageRooms(g.o, objects as never).rooms.filter((r) => r.building !== b.id))
    .map(({ building: _b, ...r }) => ({ ...r, ring: ccw(r.ring.map(([x, y]) => loc({ x, y }))) }));

  const levels: BasementLevel[] = [];
  for (let lvl = 1; lvl <= nLevels; lvl++) {
    const lgs = layouts.filter((l) => l.g.levels >= lvl);
    const outline = lvl === 1 ? ug1Rings : multiRings(safeUnion(lgs.map((l) => [closeRing(l.g.outline)] as Polygon)));
    const keep = (r: Ring) => lvl === 1 || inGarage(centroidOf(r), lvl);
    const garages: BasementGarage[] = lgs.map((l) => {
      const spots = lvl === 1 ? l.first : l.rest;
      return {
        id: l.g.o.id,
        name: l.g.o.properties.name,
        outline: l.g.outline,
        spots,
        displaced: lvl === 1 && l.gl ? Math.max(0, l.gl.displaced) : 0,
        aisles: l.aisles,
        ramp: l.ramp,
        approach: l.ramp ? l.approach : [],
        rest: lvl === 1 ? [] : l.restDeep,
        levels: l.g.levels,
        spotsPerLevel: l.areaOnly ? l.areaSpots : spots.length,
        areaOnly: l.areaOnly
      };
    });
    levels.push({
      level: lvl,
      outline,
      above: bb.outline,
      cores: ownCores.filter(keep),
      stairs: stairs.filter(keep),
      lifts: lifts.filter(keep),
      shafts: shafts.filter(keep),
      otherCores: otherCores.filter(keep),
      garages,
      rooms: lvl === 1 ? rooms : [],
      rest: garages.flatMap((g) => g.rest),
      otherRooms: lvl === 1 ? otherRooms : [],
      generated: detailed.length > 0,
      gfa: Math.round(outline.reduce((s, r) => s + ringArea(r), 0) * 10) / 10,
      spots: garages.reduce((s, g) => s + g.spotsPerLevel, 0),
      bounds: boundsOf([...outline, ...bb.outline])
    });
  }
  return { levels, units, cellars: { ...bb.zone.cellars, areaEach: CELLAR_M2 }, bikes: bb.zone.bikes, technical: bb.zone.technical, ...(bb.zone.highRise ? { highRise: bb.zone.highRise } : {}) };
}

/**
 * UG-Übersicht aller Häuser (Nutzer 20.11.2026: „UG erscheint nur bei Haus 1 oder 2, nicht bei Alle Häuser“): die UG-Pläne der
 * Häuser in Weltkoordinaten zusammengeführt – jede Tiefgarage einmal, Räume, Kerne und Umrisse aller Häuser. Wie die Übersicht
 * der Obergeschosse genordet in echter Lage (Blatt: x, −y).
 */
export function basementOverview(
  buildings: readonly BuildingObject[],
  objects: readonly PlotraObject[],
  level: number,
  plansOf: (b: BuildingObject) => readonly { variant: FpVariant }[] = () => []
): BasementLevel | null {
  const parts = buildings
    .map((b) => ({ b, lv: basementPlan(b, objects, plansOf(b))?.levels.find((l) => l.level === level) ?? null }))
    .filter((x): x is { b: BuildingObject; lv: BasementLevel } => !!x.lv);
  if (!parts.length) return null;
  const out: BasementLevel = { level, outline: [], above: [], cores: [], stairs: [], lifts: [], shafts: [], otherCores: [], garages: [], rooms: [], rest: [], otherRooms: [], generated: parts.some((x) => x.lv.generated), gfa: 0, spots: 0, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  const seen = new Set<string>();
  for (const { b, lv } of parts) {
    const w = worldOf(b as never);
    const W = (r: Ring): Ring => r.map(([x, y]) => toP(w({ x, y })));
    out.outline.push(...lv.outline.map(W));
    out.above.push(...lv.above.map(W));
    out.cores.push(...lv.cores.map(W));
    out.stairs.push(...lv.stairs.map(W));
    out.lifts.push(...lv.lifts.map(W));
    out.shafts.push(...lv.shafts.map(W));
    out.rooms.push(...lv.rooms.map((r) => ({ ...r, ring: W(r.ring) })));
    for (const g of lv.garages) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      const rest = g.rest.map(W);
      out.garages.push({ ...g, outline: W(g.outline), spots: g.spots.map(W), aisles: g.aisles.map(W), ramp: g.ramp ? W(g.ramp) : null, approach: g.approach.map(W), rest });
      out.rest.push(...rest);
      out.spots += g.spots.length;
    }
    out.gfa = Math.max(out.gfa, lv.gfa);
  }
  out.bounds = boundsOf([...out.outline, ...out.above]);
  return out;
}
