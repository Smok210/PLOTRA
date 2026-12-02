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
import { buildingBasement, centroidOf, footprintPolys, garageRooms, localOf, worldOf, type BasementRoom } from '@plotra/engine/basement';
import type { BuildingObject, ParkingObject, PlotraObject } from '../types';
import { pointInRing, ringArea, type P, type Ring } from './floorPlan';
import { plannedGarageLevels } from './parkingLayout';
import type { FpDraw, FpVariant } from './floorPlanDto';
import { CORE_STYLES, drawFromModel } from './planModelDraw';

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
  /**
   * Kernzeichnung der Nachbarhäuser aus deren generierten Grundrissen (Nutzer 02.12.2026: „Treppenräume immer noch ohne Stufen,
   * Aufzug“) – in den Koordinaten dieses Gebäudes; Kerne ohne Zeichnung bleiben schraffiert
   */
  otherCoreDraw: CoreDraw[];
  garages: BasementGarage[];
  rooms: BasementRoom[];
  /**
   * Kern aus dem generierten Grundriss (Treppenraum, Podest, Aufzug, Schächte, Türen) wie in den Obergeschossen (Nutzer 02.12.2026:
   * „Treppenräume generiert wie in den Obergeschossen“); leer ohne Detailgrundriss – dann zeigt das Blatt die Kerne schraffiert
   */
  coreDraw: CoreDraw[];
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
/** ein Zeichenelement des Kerns (Fläche oder Linie) mit seiner Art aus der Grundrisszeichnung (planModelDraw CORE_STYLES) */
export interface CoreDraw {
  kind: 'poly' | 'line';
  style: string;
  pts: Ring;
}
export interface BasementPlan {
  levels: BasementLevel[];
  units: number;
  cellars: { needed: number; placed: number; areaEach: number };
  bikes: { spaces: number; placed: number };
  technical: boolean;
  /** Schleusen zwischen den Treppenräumen in der Tiefgarage und der Garage (Raumgraph der Engine) */
  airlocks: { needed: number; placed: number };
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
export function basementPlan(
  b: BuildingObject,
  objects: readonly PlotraObject[],
  detailed: readonly { variant: FpVariant }[] = [],
  plansOf: (o: BuildingObject) => readonly { variant: FpVariant }[] = () => []
): BasementPlan | null {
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
      areaSpots: Math.max(0, Math.floor(area / Math.max(1, p.areaPerParkingSpot || 25))),
      areaOnly: !gl
    };
  });

  // Treppe, Aufzug, Schächte aus dem detaillierten Grundriss
  const stairs = detailed.flatMap((d) => d.variant.cores.map((c) => c.stair.map(toP)));
  const lifts = detailed.flatMap((d) => d.variant.cores.flatMap((c) => (c.lift ? [c.lift.map(toP)] : [])));
  const shafts = detailed.flatMap((d) => d.variant.shafts.map((s) => s.map(toP)));
  // Kernzeichnung des Grundrisses (wie DetailedPlanLayer: aus dem Bauteilmodell, sonst die Zeichnung des Dienstes); ohne Beschriftung
  const coreDraw: CoreDraw[] = coreDrawOf(detailed);
  // Nachbarhäuser derselben Tiefgarage: ihre Kernzeichnung (gebäudelokal) über Welt in dieses Gebäude; nur was in einem ihrer
  // Kerne liegt
  const otherCoreDraw: CoreDraw[] = [];
  if (bb.otherCores.length) {
    const oc = bb.otherCores;
    for (const o of objects) {
      if (o.type !== 'building' || o.id === b.id || o.detailing.type !== 'detailed') continue;
      let plans: readonly { variant: FpVariant }[];
      try {
        plans = plansOf(o as BuildingObject);
      } catch {
        plans = [];
      }
      if (!plans.length) continue;
      const w = worldOf(o as never);
      const loc0 = localOf(b);
      for (const c of coreDrawOf(plans)) {
        const pts = c.pts.map(([x, y]) => loc0(w({ x, y })));
        const m = centroidOf(pts);
        if (oc.some((r) => pointInRing(m, r))) otherCoreDraw.push({ ...c, pts });
      }
    }
  }

  // ---- Nebenräume im 1. UG (Engine) ----
  const ug1Rings = multiRings(safeUnion([...footprintPolys(bb.outline), ...gs.map((g) => [closeRing(g.outline)] as Polygon)]));
  const ownCores = bb.cores;
  const otherCores = bb.otherCores;
  const rooms: BasementRoom[] = bb.zone.rooms;
  const otherRooms: BasementRoom[] = gs
    .filter((g) => (g.o.properties as ParkingObject['properties']).garage)
    .flatMap((g) => garageRooms(g.o, objects as never).rooms.filter((r) => r.building !== b.id))
    .map(({ building: _b, ...r }) => ({ ...r, ring: ccw(r.ring.map(([x, y]) => loc({ x, y }))), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: d.at.map(([x, y]) => loc({ x, y })) as [P, P] })) } : {}) }));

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
      coreDraw: coreDraw.filter((c) => keep(c.pts)),
      lifts: lifts.filter(keep),
      shafts: shafts.filter(keep),
      otherCores: otherCores.filter(keep),
      otherCoreDraw: otherCoreDraw.filter((c) => keep(c.pts)),
      garages,
      rooms: lvl === 1 ? rooms : [],
      otherRooms: lvl === 1 ? otherRooms : [],
      generated: detailed.length > 0,
      gfa: Math.round(outline.reduce((s, r) => s + ringArea(r), 0) * 10) / 10,
      spots: garages.reduce((s, g) => s + g.spotsPerLevel, 0),
      bounds: boundsOf([...outline, ...bb.outline])
    });
  }
  return { levels, units, cellars: { ...bb.zone.cellars, areaEach: CELLAR_M2 }, bikes: bb.zone.bikes, technical: bb.zone.technical, airlocks: bb.zone.airlocks ?? { needed: 0, placed: 0 }, ...(bb.zone.highRise ? { highRise: bb.zone.highRise } : {}) };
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
  const out: BasementLevel = { level, outline: [], above: [], cores: [], stairs: [], coreDraw: [], lifts: [], shafts: [], otherCores: [], otherCoreDraw: [], garages: [], rooms: [], otherRooms: [], generated: parts.some((x) => x.lv.generated), gfa: 0, spots: 0, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  const seen = new Set<string>();
  for (const { b, lv } of parts) {
    const w = worldOf(b as never);
    const W = (r: Ring): Ring => r.map(([x, y]) => toP(w({ x, y })));
    out.outline.push(...lv.outline.map(W));
    out.above.push(...lv.above.map(W));
    out.cores.push(...lv.cores.map(W));
    out.stairs.push(...lv.stairs.map(W));
    out.coreDraw.push(...lv.coreDraw.map((c) => ({ ...c, pts: W(c.pts) })));
    out.lifts.push(...lv.lifts.map(W));
    out.shafts.push(...lv.shafts.map(W));
    out.rooms.push(...lv.rooms.map((r) => ({ ...r, ring: W(r.ring), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: W(d.at) as [P, P] })) } : {}) })));
    for (const g of lv.garages) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.garages.push({ ...g, outline: W(g.outline), spots: g.spots.map(W), aisles: g.aisles.map(W), ramp: g.ramp ? W(g.ramp) : null });
      out.spots += g.spots.length;
    }
    out.gfa = Math.max(out.gfa, lv.gfa);
  }
  out.bounds = boundsOf([...out.outline, ...out.above]);
  return out;
}

/** Kernzeichnung (Treppe, Podest, Aufzug, Schächte, Türen) der Grundrisse, gebäudelokal; ohne Beschriftung */
function coreDrawOf(detailed: readonly { variant: FpVariant }[]): CoreDraw[] {
  return detailed.flatMap(({ variant: v }) => {
    let items: FpDraw[];
    try {
      items = drawFromModel(v)?.core ?? (v.drawing ?? []).filter((x) => CORE_STYLES.has(x.s));
    } catch {
      items = [];
    }
    return items.filter((x) => x.k !== 'text' && x.s !== 'label' && x.p.length >= 2).map((x) => ({ kind: x.k === 'poly' ? 'poly' : 'line', style: x.s, pts: x.p.map(toP) }) as CoreDraw);
  });
}
