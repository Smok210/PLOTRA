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
import { lanesFromDrives } from './garageMarks';
import { plannedGarageLevels } from './parkingLayout';
import type { FpDraw, FpVariant } from './floorPlanDto';
import { CORE_STYLES, drawFromModel } from './planModelDraw';
import { coreAxis, offsetConvex, oneSkewSide } from './groundFloorPlan';

export { BIKE_M2, BIKES_PER_UNIT, CELLAR_M2, CELLAR_W, CORRIDOR_W, AISLE_W, UTILITY_M2, technicalM2, type BasementRoom, type BasementRoomKind, type HighRiseBasement } from '@plotra/engine/basement';
import { CELLAR_M2 } from '@plotra/engine/basement';
import { garageTick } from '../engine/garageJobs.svelte';
import { rampBendOf } from './garageRamp';
import { alignRampPart } from './rampCover';
import { plansWithCoreMoves } from './coreMoves';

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
  /** Stützen (Stützenraster, Dok. 116 Stufe D) */
  columns?: Ring[];
  /** Mittellinien der Fahrgassen (Fahrpfeile, garageMarks.ts) */
  lanes?: [P, P][];
  /** Nummern der barrierefreien Plätze in `spots` (Dok. 116 Stufe F) */
  accessible?: number[];
  /** Abfangungen (Dok. 116 Stufe E): Trennwände darüber ohne Stützenachse, nur 1. UG */
  transfer?: { walls: number; unsupported: number; lengthM: number; segs: Ring[] };
  /** schmale Restflächen vor der Fassadenflucht (Garagenboden, blass wie die Stellplätze; Nutzer 09.12.2026), nur 1. UG */
  rests?: Ring[];
  ramp: Ring | null;
  /** Bogen einer gebogenen Rampe (Einfahrt bis zum geraden Stück `ramp`), null bei gerader Rampe */
  bend?: Ring | null;
  levels: number;
  /** Stellplätze dieses Geschosses laut Engine (Layout bzw. Fläche/Stellplatz) */
  spotsPerLevel: number;
  /** ohne geplantes Layout (nur nach Fläche bemessen) */
  areaOnly: boolean;
  /** Rettungswege im 1. UG (Lauflänge zur nächsten Schleuse; über `limit` m gemeldet) */
  escape?: { maxM: number; over: number; limit: number };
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
  /** Nebenraumbedarf (Technik/HA, Keller, Fahrräder) und Fläche der Nebenräume des Hauses (Nutzer 08.12.2026) */
  demand?: import('@plotra/engine/basement').AncillaryDemand;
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
const bbCache = new WeakMap<object, { objects: readonly PlotraObject[]; meshes: unknown; tick: number; v: ReturnType<typeof buildingBasement> }>();
function basementOf(b: BuildingObject, objects: readonly PlotraObject[]) {
  if (b.detailing.type !== 'detailed') return null;
  const meshes = b.detailing.meshDatas;
  // Garagenergebnis aus dem Hintergrund eingetroffen (garageJobs.svelte.ts): neu ableiten
  const tick = garageTick();
  const c = bbCache.get(b);
  if (c && c.objects === objects && c.meshes === meshes && c.tick === tick) return c.v;
  const v = buildingBasement(b as never, objects as never);
  bbCache.set(b, { objects, meshes, tick, v });
  return v;
}

/**
 * Tiefgarage, der die im UG-Grundriss des Gebäudes bearbeiteten Stellplätze zugerechnet werden (Parken-Panel): die erste unter dem
 * Gebäude; null ohne Tiefgarage
 */
export function garageIdUnder(b: BuildingObject, objects: readonly PlotraObject[]): string | null {
  const bb = basementOf(b, objects);
  return (bb?.garages[0]?.o as { id?: string } | undefined)?.id ?? null;
}

/** Umrisse der Tiefgaragen unter dem Gebäude (gebäudelokal) – für den gemeinsamen Blattrahmen (sheetFrame.ts) */
export function basementFrameRings(b: BuildingObject, objects: readonly PlotraObject[]): Ring[] {
  const bb = basementOf(b, objects);
  return bb ? [...bb.garages.map((g) => g.outline), ...bb.outline] : [];
}

/**
 * Rampen der Tiefgaragen unter dem Gebäude (gebäudelokal) – für das EG-Blatt (Nutzer 05.12.2026: „Rampendarstellung im EG fehlt“).
 * Punkte 0–1: Einfahrt an der Straße (EG-Niveau), 2–3: Mündung im 1. UG.
 */
export function garageRampsOf(b: BuildingObject, objects: readonly PlotraObject[]): Ring[] {
  const bb = basementOf(b, objects);
  if (!bb) return [];
  const loc = localOf(b);
  const out: Ring[] = [];
  const seen = new Set<string>();
  for (const g of bb.garages) {
    const r = (g.o.properties as ParkingObject['properties']).garage?.ramp;
    if (!r || r.length !== 4 || seen.has(g.o.id)) continue;
    seen.add(g.o.id);
    const w = worldOf(g.o);
    out.push(alignRampPart({ ramp: r.map((q) => loc(w(q))), bend: null }, bb.outline).ramp);
  }
  return out;
}

/** Rampen wie garageRampsOf, mit dem Bogen einer gebogenen Rampe (gebäudelokal; Bogen: Einfahrt bend[0]/bend[last]) */
export function garageRampPartsOf(b: BuildingObject, objects: readonly PlotraObject[]): { ramp: Ring; bend: Ring | null }[] {
  const bb = basementOf(b, objects);
  if (!bb) return [];
  const loc = localOf(b);
  const out: { ramp: Ring; bend: Ring | null }[] = [];
  const seen = new Set<string>();
  for (const g of bb.garages) {
    const gp = (g.o.properties as ParkingObject['properties']).garage;
    const r = gp?.ramp;
    if (!r || r.length !== 4 || seen.has(g.o.id)) continue;
    seen.add(g.o.id);
    const w = worldOf(g.o);
    // parallel zur Außenwand des Hauses (Garage oft leicht schräg zum Haus, Nutzer 16.12.2026)
    out.push(alignRampPart({ ramp: r.map((q) => loc(w(q))), bend: rampBendOf(gp)?.map((q) => loc(w(q))) ?? null }, bb.outline));
  }
  return out;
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
  // Kern im Regelgeschoss verschoben: Podest und Treppe an der neuen Lage (coreMoves.ts)
  detailed = plansWithCoreMoves(detailed);
  const plansOf0 = plansOf;
  plansOf = (o) => plansWithCoreMoves(plansOf0(o));
  // Podeste aus den Grundrissen (dieses Gebäude und die Nachbarhäuser derselben Tiefgarage)
  const b0 = b;
  objects = withLandings(objects, (o) => (o.id === b0.id ? detailed : plansOf(o)));
  // das übergebene Gebäude bleibt maßgeblich (es kann vom gleichnamigen in `objects` abweichen); nur seine Podestkanten kommen dazu
  const pcp = planCoreProps(detailed);
  if (pcp) b = { ...b0, properties: { ...b0.properties, ...pcp } } as BuildingObject;
  const bb = basementOf(b, objects);
  if (!bb) return null;
  const gs = bb.garages;
  // Keller ohne Tiefgarage (Dok. 96): ein UG unter dem Gebäude
  const nLevels = Math.max(1, ...gs.map((g) => g.levels));
  const loc = localOf(b);
  const units = bb.units;
  const inGarage = (p: P, lvl: number) => gs.some((g) => g.levels >= lvl && pointInRing(p, g.outline));
  const locRing = (r: V[]): Ring => r.map((q) => loc(q));
  /** Gassenachsen gebäudelokal: Mittellinien der Reihen, sonst aus den Fahrflächen (Aufstellung „Netz“) */
  const lanesOf = (l: { lines?: { a: V; b: V }[]; drives?: V[][]; frame?: number } | undefined): [P, P][] => {
    if (!l) return [];
    if (l.lines?.length) return l.lines.map((x) => [loc(x.a), loc(x.b)] as [P, P]);
    return lanesFromDrives((l.drives ?? []).map((r) => r.map((q) => [q.x, q.y] as P)), l.frame ?? 0).map(([a, b]) => [loc({ x: a[0], y: a[1] }), loc({ x: b[0], y: b[1] })] as [P, P]);
  };

  // Tiefgaragen der Engine (gebäudelokal): 1. UG ohne die Nebenraumzone, tiefere Ebenen voll
  const layouts = gs.map((g) => {
    const p = g.o.properties as ParkingObject['properties'];
    const gl = p.garage ? plannedGarageLevels(g.o as unknown as PlotraObject, objects) : null;
    const area = Math.abs(ringArea(g.outline));
    return {
      g,
      gl,
      first: (gl?.first.spots ?? []).map(locRing),
      rests: p.garage ? (garageRooms(g.o as never, objects as never).rests ?? []).map((r) => ccw(r.map(([x, y]) => loc({ x, y })))) : [],
      rest: (gl?.rest.spots ?? []).map(locRing),
      firstCols: (gl?.first.columns ?? []).map(locRing),
      transfer: (() => {
        const tr = p.garage ? garageRooms(g.o as never, objects as never).transfer : undefined;
        return tr ? { walls: tr.walls, unsupported: tr.unsupported, lengthM: tr.lengthM, segs: tr.segs.map((s) => locRing(s)) } : undefined;
      })(),
      restCols: (gl?.rest.columns ?? []).map(locRing),
      firstLanes: lanesOf(gl?.first),
      restLanes: lanesOf(gl?.rest),
      aisles: (gl?.rest.perimeterLines ?? []).map(locRing),
      ...(() => {
        if (!p.garage?.ramp || p.garage.ramp.length !== 4) return { ramp: p.garage?.ramp ? p.garage.ramp.map((q) => loc(worldOf(g.o)(q))) : null, bend: rampBendOf(p.garage)?.map((q) => loc(worldOf(g.o)(q))) ?? null };
        // wie im EG parallel zur Außenwand (garageRampPartsOf)
        return alignRampPart({ ramp: p.garage.ramp.map((q) => loc(worldOf(g.o)(q))), bend: rampBendOf(p.garage)?.map((q) => loc(worldOf(g.o)(q))) ?? null }, bb.outline);
      })(),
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

  // Nachbarhäuser über derselben Tiefgarage (Nutzer 10.12.2026: „Nebenräume der Nachbarhäuser ergänzen“): ihr UG-Umriss und ihre
  // Nebenräume außerhalb der Garage gehören ins 1. UG dieses Hauses – gebäudelokal über Welt
  const gIds = new Set(gs.map((g) => g.o.id));
  const mates = gIds.size
    ? (objects.filter((o) => o.type === 'building' && o.id !== b.id && o.properties?.isVisible !== false) as BuildingObject[]).flatMap((o) => {
        const ob = basementOf(o, objects);
        if (!ob || !ob.garages.some((g) => gIds.has(g.o.id))) return [];
        const w = worldOf(o as never);
        const toB = (r: readonly (readonly [number, number])[]): Ring => ccw(r.map(([x, y]) => loc(w({ x, y }))));
        return [{ outline: ob.outline.map(toB), rooms: ob.zone.rooms.map((r) => ({ ...r, ring: toB(r.ring), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: d.at.map(([x, y]) => loc(w({ x, y }))) as [P, P] })) } : {}) })) }];
      })
    : [];

  // ---- Nebenräume im 1. UG (Engine) ----
  const ug1Own = multiRings(safeUnion([...footprintPolys(bb.outline), ...gs.map((g) => [closeRing(g.outline)] as Polygon)]));
  const ug1Rings = mates.length ? multiRings(safeUnion([...footprintPolys(bb.outline), ...mates.flatMap((m) => footprintPolys(m.outline)), ...gs.map((g) => [closeRing(g.outline)] as Polygon)])) : ug1Own;
  const ownCores = bb.cores;
  const otherCores = bb.otherCores;
  const rooms: BasementRoom[] = bb.zone.rooms;
  const otherRooms: BasementRoom[] = gs
    .filter((g) => (g.o.properties as ParkingObject['properties']).garage)
    .flatMap((g) => garageRooms(g.o, objects as never).rooms.filter((r) => r.building !== b.id))
    .map(({ building: _b, ...r }) => ({ ...r, ring: ccw(r.ring.map(([x, y]) => loc({ x, y }))), ...(r.doors ? { doors: r.doors.map((d) => ({ ...d, at: d.at.map(([x, y]) => loc({ x, y })) as [P, P] })) } : {}) }));
  // Räume der Nachbarhäuser, die die Garage nicht kennt (außerhalb ihres Umrisses): aus deren eigenem UG
  for (const m of mates) for (const r of m.rooms) if (!otherRooms.some((x) => pointInRing(centroidOf(r.ring), x.ring)) && !rooms.some((x) => pointInRing(centroidOf(r.ring), x.ring))) otherRooms.push(r as BasementRoom);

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
        ...(lvl === 1 && (l.g.o.properties as ParkingObject['properties']).garage ? escapeOf(l.g.o, objects) : {}),
        aisles: l.aisles,
        columns: lvl === 1 ? l.firstCols : l.restCols,
        lanes: lvl === 1 ? l.firstLanes : l.restLanes,
        ...(lvl === 1 && l.gl?.first.accessible?.length ? { accessible: l.gl.first.accessible } : {}),
        ...(lvl === 1 && l.transfer ? { transfer: l.transfer } : {}),
        ...(lvl === 1 && l.rests.length ? { rests: l.rests } : {}),
        ramp: l.ramp,
        ...(l.bend ? { bend: l.bend } : {}),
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
      // BGF dieses Hauses: ohne die UG-Flächen der Nachbarhäuser (die zeichnet das 1. UG nur mit)
      gfa: Math.round((lvl === 1 ? ug1Own : outline).reduce((s, r) => s + ringArea(r), 0) * 10) / 10,
      spots: garages.reduce((s, g) => s + g.spotsPerLevel, 0),
      bounds: boundsOf([...outline, ...bb.outline])
    });
  }
  return { levels, units, cellars: { ...bb.zone.cellars, areaEach: CELLAR_M2 }, bikes: bb.zone.bikes, technical: bb.zone.technical, airlocks: bb.zone.airlocks ?? { needed: 0, placed: 0 }, ...(bb.zone.demand ? { demand: bb.zone.demand } : {}), ...(bb.zone.highRise ? { highRise: bb.zone.highRise } : {}) };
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
    .map((b) => ({ b, lv: basementPlan(b, objects, plansOf(b), plansOf)?.levels.find((l) => l.level === level) ?? null }))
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
      out.garages.push({ ...g, outline: W(g.outline), spots: g.spots.map(W), aisles: g.aisles.map(W), ...(g.columns ? { columns: g.columns.map(W) } : {}), ...(g.transfer ? { transfer: { ...g.transfer, segs: g.transfer.segs.map(W) } } : {}), ramp: g.ramp ? W(g.ramp) : null, ...(g.bend ? { bend: W(g.bend) } : {}) });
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
    let model: ReturnType<typeof drawFromModel> = null;
    try {
      model = drawFromModel(v);
      items = model?.core ?? (v.drawing ?? []).filter((x) => CORE_STYLES.has(x.s));
    } catch {
      items = [];
    }
    // Treppenhauswände (Nutzer 02.12.2026): die Wandflächen des Kerns aus der Zeichnung. Schiefe Ecke (Stufe 3): Kern- und Schachtwände
    // wie im Regelgeschoss aus dem Modell – die Zeichnung des Generators lag dort um einige Grad verdreht neben der geraden Rückwand
    // (Nutzer 12.12.2026: „Knicke aus Kernwand entfernen“)
    const own = (v as { skewStage?: number }).skewStage === 3 && model ? model.walls.filter((w) => w.kind === 'kern' || w.kind === 'schacht') : [];
    const ownIds = new Set(own.map((w) => w.id));
    const walls: FpDraw[] = [
      ...(v.drawing ?? []).filter((x) => x.s === 'wallCore' && x.k === 'poly' && !(x.e && ownIds.has(x.e))),
      ...own.map((w) => ({ s: 'wallCore', k: 'poly', p: w.ring }) as FpDraw),
    ];
    return [...items, ...walls].filter((x) => x.k !== 'text' && x.s !== 'label' && x.p.length >= 2).map((x) => ({ kind: x.k === 'poly' ? 'poly' : 'line', style: x.s, pts: x.p.map(toP) }) as CoreDraw);
  });
}

/** kürzeste Kante eines Podests, über die eine Tür (0,9 m) passt, mit 10 cm Rand */
const LANDING_MIN_EDGE = 1.1;

/**
 * Freie Kanten der Podeste (Nutzer 02.12.2026: „Nebenräume und Schleusen nur vom Podest aus erschlossen“), gebäudelokal: Teilstücke
 * des Podestumrisses, vor denen weder Treppenlauf noch Aufzug, Schacht oder ein anderes Kernteil liegt. Podest aus `cores[].landing`
 * des Grundrisses, sonst die Kernfläche des Raums vom Typ LANDING.
 */
export function landingEdges(detailed: readonly { variant: FpVariant }[]): [P, P][] {
  return landingEdges0(detailed);
}
function landingEdges0(detailed: readonly { variant: FpVariant }[]): [P, P][] {
  const out: [P, P][] = [];
  for (const { variant: v } of detailed) {
    const ring = (q: readonly { x: number; y: number }[]): Ring => q.map((p) => [p.x, p.y] as P);
    let landings: Ring[] = (v.cores ?? []).filter((c) => c.landing?.length >= 3).map((c) => ring(c.landing));
    const corePolys = (v.drawing ?? []).filter((d) => d.k === 'poly' && (d.s === 'core' || d.s === 'shaft'));
    if (!landings.length) {
      const ids = new Set<string>();
      try {
        const m = typeof v.model === 'string' ? JSON.parse(v.model) : v.model;
        for (const part of (Array.isArray(m) ? m : Object.values(m ?? {})) as { rooms?: { id: string; type: string }[] }[]) for (const r of part.rooms ?? []) if (r.type === 'LANDING') ids.add(r.id);
      } catch {
        /* ohne Modell kein Podest */
      }
      landings = corePolys.filter((d) => d.e && ids.has(d.e)).map((d) => ring(d.p));
    }
    const blockers: Ring[] = [...(v.cores ?? []).flatMap((c) => [c.stair, ...(c.lift ? [c.lift] : [])]).filter((q) => q?.length >= 3).map(ring), ...corePolys.map((d) => ring(d.p))];
    for (const L of landings) {
      const ccwL = ringArea(L) >= 0;
      const inL = (q: P) => pointInRing(q, L);
      const free = (q: P) => !inL(q) && !blockers.some((r) => r !== L && pointInRing(q, r) && !sameRing(r, L));
      for (let i = 0; i < L.length; i++) {
        const a = L[i]!, b = L[(i + 1) % L.length]!;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < LANDING_MIN_EDGE) continue;
        const d: P = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        // außen: rechts der Kante bei gegen den Uhrzeigersinn laufendem Umriss
        const n: P = ccwL ? [d[1], -d[0]] : [-d[1], d[0]];
        let start = -1;
        const flush = (end: number) => { if (start >= 0 && end - start >= LANDING_MIN_EDGE) out.push([[a[0] + d[0] * start, a[1] + d[1] * start], [a[0] + d[0] * end, a[1] + d[1] * end]]); start = -1; };
        for (let t = 0.05; t <= len - 0.05 + 1e-9; t += 0.1) {
          const ok = free([a[0] + d[0] * t + n[0] * 0.2, a[1] + d[1] * t + n[1] * 0.2]);
          if (ok && start < 0) start = Math.max(0, t - 0.05);
          if (!ok) flush(t - 0.05);
        }
        flush(len);
      }
    }
  }
  return out;
}

/** Wandstärke um den Treppenraum (m): Podest, Treppe und Aufzug sind lichte Flächen */
const CORE_WALL = 0.25;

/**
 * Treppenräume des Grundrisses (gebäudelokal, Nutzer 02.12.2026): Podest, Treppe und Aufzug je Kern vereinigt und um die Wand
 * erweitert – ohne Flure, Laubengänge und andere Erschließungsflächen. Aus `cores[]`, sonst aus den Kernflächen um das Podest
 * (Raum LANDING) der Zeichnung.
 */
export function planCoreRings(detailed: readonly { variant: FpVariant }[]): Ring[] {
  const out: Ring[] = [];
  for (const { variant: v } of detailed) {
    const ring = (q: readonly { x: number; y: number }[]): Ring => q.map((p) => [p.x, p.y] as P);
    // Treppenhaus wie in den Obergeschossen (Nutzer 11.12.2026: „Die Treppenhäuser in allen Geschossen exakt gleich in ihrer
    // Geometrie. Im Untergeschoss die Treppenhäuser nicht eingerückt, sondern die Nebenraumwände in der gleichen Flucht“): aus den
    // Kernwänden des Regelgeschosses, samt Schacht neben dem Aufzug, den Podest, Treppe und Aufzug allein nicht erfassen. Der Umriss
    // liegt wie bisher eine Wandstärke vor der Wandachse – die UG-Zeichnung (coresOnAxis) rückt ihn um CORE_WALL auf die Achse
    const cs = (v.cores ?? []).filter((c) => c.landing?.length >= 3 && c.stair?.length >= 3);
    const viaAxis = cs.map((c) => {
      const a = coreAxis(v, c);
      if (!a || a.ring.length < 3) return null;
      const g = offsetConvex(a.ring, CORE_WALL);
      // (Kern mit schräger Rückwand wie im Regelgeschoss, Nutzer 12.12.2026 – sonst das Rechteck im Raster)
      const r = oneSkewSide(a.ring) ? g : gridRect(g, [[closeRing(g)]]);
      // Gegenprobe: Podest, Treppe und Aufzug liegen im Umriss
      const inner = [c.landing, c.stair, ...(c.lift?.length ? [c.lift] : [])].flatMap((q) => ring(q));
      return inner.every((p) => pointInRing(p, r) || r.some((q, i) => segDist(p, q, r[(i + 1) % r.length]!) < 0.05)) ? r : null;
    });
    if (cs.length && viaAxis.every((r) => r)) {
      for (const r of viaAxis) out.push(r!.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as P));
      continue;
    }
    let groups: Ring[][] = (v.cores ?? []).filter((c) => c.landing?.length >= 3 && c.stair?.length >= 3).map((c) => [ring(c.landing), ring(c.stair), ...(c.lift?.length ? [ring(c.lift)] : [])]);
    if (!groups.length) {
      const types = new Map<string, string>();
      try {
        const m = typeof v.model === 'string' ? JSON.parse(v.model) : v.model;
        for (const part of (Array.isArray(m) ? m : Object.values(m ?? {})) as { rooms?: { id: string; type: string }[] }[]) for (const r of part.rooms ?? []) types.set(r.id, r.type);
      } catch {
        /* ohne Modell */
      }
      // Kernflächen ohne Raumbezug (Treppe, Aufzug) und Podeste; Flure, Laubengänge u. ä. gehören nicht zum Treppenraum
      const polys = (v.drawing ?? []).filter((d) => d.k === 'poly' && (d.s === 'core' || d.s === 'shaft') && (!d.e || types.get(d.e) === 'LANDING')).map((d) => ring(d.p));
      const near = (a: Ring, b: Ring) => a.some((p) => b.some((q, i) => { const r = b[(i + 1) % b.length]!; const dx = r[0] - q[0], dy = r[1] - q[1], l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / l)) : 0; return Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dy * t) < 0.3; }));
      const left = [...polys];
      const landingsIdx = (v.drawing ?? []).filter((d) => d.k === 'poly' && (d.s === 'core' || d.s === 'shaft') && (!d.e || types.get(d.e) === 'LANDING'));
      // je Podest eine Gruppe: das Podest und alles, was (über Nachbarn) an ihm hängt
      for (let i = 0; i < landingsIdx.length; i++) {
        if (!landingsIdx[i]!.e) continue;
        const seed = polys[i]!;
        if (!left.includes(seed)) continue;
        const g = [seed];
        left.splice(left.indexOf(seed), 1);
        for (let grew = true; grew; ) {
          grew = false;
          for (const q of [...left]) if (g.some((x) => near(x, q) || near(q, x))) { g.push(q); left.splice(left.indexOf(q), 1); grew = true; }
        }
        groups.push(g);
      }
    }
    for (const g of groups) {
      // Wand (Nutzer 05.12.2026: „Treppenkerne mit merkwürdiger Verbreiterung“): erst die Flächen vereinigen, dann jede Außenkante als
      // Band der Wandstärke, an beiden Enden um die Wandstärke verlängert – das schließt die Ecken. Früher lag an jeder Ecke ein
      // achsparalleles Quadrat: bei gedrehten Häusern ragten die Quadrate als Zacken heraus
      const t = CORE_WALL;
      let base: MultiPolygon;
      try {
        base = polygonClipping.union(...(g.map((r) => [closeRing(r)]) as [Polygon, ...Polygon[]])) as MultiPolygon;
      } catch {
        base = g.map((r) => [closeRing(r)]);
      }
      const parts: Polygon[] = [...base];
      for (const pg of base)
        for (const ring of pg) {
          const r = ring.slice(0, -1) as P[];
          r.forEach((a, i) => {
            const b = r[(i + 1) % r.length]!;
            const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (L < 1e-6) return;
            const u: P = [((b[0] - a[0]) / L) * t, ((b[1] - a[1]) / L) * t];
            const n: P = [-u[1], u[0]];
            const a0: P = [a[0] - u[0], a[1] - u[1]], b0: P = [b[0] + u[0], b[1] + u[1]];
            parts.push([closeRing([[a0[0] + n[0], a0[1] + n[1]], [b0[0] + n[0], b0[1] + n[1]], [b0[0] - n[0], b0[1] - n[1]], [a0[0] - n[0], a0[1] - n[1]]])]);
          });
        }
      try {
        const u = polygonClipping.union(...(parts as [Polygon, ...Polygon[]])) as MultiPolygon;
        // ein Rechteck im Raster des Hauses (Nutzer 07.12.2026 (3): „warum haben die Treppenkerne alle eine merkwürdige Geometrie statt
        // eines einfachen Rechtecks?“): das umschließende Rechteck von Podest, Treppe und Aufzug samt Wand, ausgerichtet an der längsten
        // Kante der lichten Flächen – Schleusen, Räume und Stellplätze halten sich an dieses Rechteck
        const pts = u.flatMap((pg) => pg[0]!.slice(0, -1) as P[]);
        out.push(gridRect(pts, base).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as P));
      } catch {
        /* ohne Umriss */
      }
    }
  }
  return out;
}

/** umschließendes Rechteck von `pts` (gegen den Uhrzeigersinn), ausgerichtet an der längsten Kante von `ref` */
function gridRect(pts: readonly P[], ref: MultiPolygon): Ring {
  let ang = 0, best = -1;
  for (const pg of ref)
    for (const ring of pg)
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]!, b = ring[i + 1]!;
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L > best + 1e-6) { best = L; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
      }
  const c = Math.cos(ang), s = Math.sin(ang);
  const us = pts.map((p) => p[0] * c + p[1] * s), vs = pts.map((p) => -p[0] * s + p[1] * c);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  return ([[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as P[]).map(([u, v]) => [u * c - v * s, u * s + v * c] as P);
}

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const s = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - dx * s, p[1] - a[1] - dy * s);
}

const sameRing = (a: Ring, b: Ring) => a.length === b.length && a.every((p, i) => Math.hypot(p[0] - b[i]![0], p[1] - b[i]![1]) < 1e-6);

/** Podestkanten und Treppenräume eines Gebäudes aus seinen Grundrissen (gerundet auf mm), wie sie am Gebäude gespeichert werden */
export interface PlanCoreProps {
  landingEdges: [P, P][];
  planCores: Ring[];
}
export function planCoreProps(plans: readonly { variant: FpVariant }[]): PlanCoreProps | null {
  const r = (x: number) => Math.round(x * 1000) / 1000;
  const landingEdges = landingEdges0(plans).map(([a, b]) => [[r(a[0]), r(a[1])], [r(b[0]), r(b[1])]] as [P, P]);
  const planCores = planCoreRings(plans);
  return landingEdges.length || planCores.length ? { landingEdges, planCores } : null;
}

const landingMemo = new WeakMap<readonly PlotraObject[], { sig: string; out: readonly PlotraObject[] }>();
/** Gebäude mit den freien Podestkanten ihrer Grundrisse (`properties.landingEdges`) – die Engine erschließt daran Schleusen und Räume */
export function withLandings(objects: readonly PlotraObject[], plansOf: (o: BuildingObject) => readonly { variant: FpVariant }[]): readonly PlotraObject[] {
  const edges = new Map<string, PlanCoreProps>();
  for (const o of objects) {
    if (o.type !== 'building' || o.detailing.type !== 'detailed') continue;
    let plans: readonly { variant: FpVariant }[] = [];
    try {
      plans = plansOf(o as BuildingObject);
    } catch {
      plans = [];
    }
    const pc = planCoreProps(plans);
    if (pc) edges.set(o.id, pc);
  }
  if (!edges.size) return objects;
  const sig = JSON.stringify([...edges]);
  const m = landingMemo.get(objects);
  if (m?.sig === sig) return m.out;
  const out = objects.map((o) => (edges.has(o.id) ? ({ ...o, properties: { ...o.properties, ...edges.get(o.id) } } as PlotraObject) : o));
  landingMemo.set(objects, { sig, out });
  return out;
}

/** Rettungswege der Garage im 1. UG (Engine garageRooms) */
function escapeOf(o: unknown, objects: readonly PlotraObject[]): { escape?: { maxM: number; over: number; limit: number } } {
  try {
    const e = garageRooms(o as never, objects as never).escape;
    return e ? { escape: e } : {};
  } catch {
    return {};
  }
}

/** Folgen eines im Grundriss-Editor verschobenen Treppenraums für das 1. UG (Nutzer 02.12.2026) */
export interface CoreMoveImpact {
  /** Stellplätze aller Ebenen: bearbeitet minus berechneter Grundriss */
  spots: number;
  airlocks: { needed: number; placed: number };
  /** Stellplätze über der Rettungsweglänge (bearbeitet) */
  escapeOver: number;
}
/**
 * UG mit dem bearbeiteten und mit dem berechneten Grundriss dieses Gebäudes (Treppenräume und Podeste aus dem jeweiligen Plan);
 * null ohne Tiefgarage
 */
export function coreMoveImpact(
  b: BuildingObject,
  objects: readonly PlotraObject[],
  edited: readonly { variant: FpVariant }[],
  computed: readonly { variant: FpVariant }[],
  plansOf: (o: BuildingObject) => readonly { variant: FpVariant }[]
): CoreMoveImpact | null {
  const run = (det: readonly { variant: FpVariant }[]) => {
    const bp = basementPlan(b, objects, det, plansOf);
    if (!bp || !bp.levels[0]?.garages.length) return null;
    return { spots: bp.levels.reduce((n, l) => n + l.spots, 0), airlocks: bp.airlocks, escapeOver: bp.levels[0].garages.reduce((n, g) => n + (g.escape?.over ?? 0), 0) };
  };
  const a = run(computed), e = run(edited);
  if (!a || !e) return null;
  return { spots: e.spots - a.spots, airlocks: e.airlocks, escapeOver: e.escapeOver };
}
