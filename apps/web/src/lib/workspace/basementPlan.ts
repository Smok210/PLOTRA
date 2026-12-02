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
   * Schema-Treppenraum (Wände, zweiläufige Treppe mit Stufen, Aufzug) für Kerne ohne Zeichnung aus einem Grundriss (Nutzer
   * 02.12.2026: „Treppen, Aufzüge und Treppenhauswände fehlen immer noch“) – etwa Nachbarhäuser, deren Grundrisse noch nicht
   * generiert sind; das Blatt zeigt es, sobald dieses Gebäude generiert ist
   */
  coreSchematic: CoreDraw[];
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
        ...(lvl === 1 && (l.g.o.properties as ParkingObject['properties']).garage ? escapeOf(l.g.o, objects) : {}),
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
      coreSchematic: [...ownCores, ...otherCores].filter(keep).filter((r) => ![...coreDraw, ...otherCoreDraw].some((c) => c.style !== 'wallCore' && pointInRing(centroidOf(c.pts), r))).flatMap(schematicCore),
      garages,
      rooms: lvl === 1 ? alignCoreDoors(rooms, coreDraw) : [],
      otherRooms: lvl === 1 ? alignCoreDoors(otherRooms, otherCoreDraw) : [],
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
  const out: BasementLevel = { level, outline: [], above: [], cores: [], stairs: [], coreDraw: [], lifts: [], shafts: [], otherCores: [], otherCoreDraw: [], coreSchematic: [], garages: [], rooms: [], otherRooms: [], generated: parts.some((x) => x.lv.generated), gfa: 0, spots: 0, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  const seen = new Set<string>();
  for (const { b, lv } of parts) {
    const w = worldOf(b as never);
    const W = (r: Ring): Ring => r.map(([x, y]) => toP(w({ x, y })));
    out.outline.push(...lv.outline.map(W));
    out.above.push(...lv.above.map(W));
    out.cores.push(...lv.cores.map(W));
    out.stairs.push(...lv.stairs.map(W));
    out.coreDraw.push(...lv.coreDraw.map((c) => ({ ...c, pts: W(c.pts) })));
    out.coreSchematic.push(...lv.coreSchematic.map((c) => ({ ...c, pts: W(c.pts) })));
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
    // Treppenhauswände (Nutzer 02.12.2026): die Wandflächen des Kerns aus der Zeichnung
    const walls = (v.drawing ?? []).filter((x) => x.s === 'wallCore' && x.k === 'poly');
    return [...items, ...walls].filter((x) => x.k !== 'text' && x.s !== 'label' && x.p.length >= 2).map((x) => ({ kind: x.k === 'poly' ? 'poly' : 'line', style: x.s, pts: x.p.map(toP) }) as CoreDraw);
  });
}

/** Wandstärke, Podesttiefe, Auftritt und Aufzugsschacht des Schema-Treppenraums (m) */
const SC_WALL = 0.25, SC_LANDING = 1.25, SC_TREAD = 0.27, SC_LIFT = 2.1;

/**
 * Schema-Treppenraum in einem Kern (Rahmen längs der längsten Kante): Wände ringsum, ab 6,5 m Innenlänge ein Aufzugsschacht an
 * einer Stirnseite, daneben eine zweiläufige Treppe mit Podesten an beiden Enden, Stufenlinien und Treppenauge; schmale Kerne
 * einläufig
 */
export function schematicCore(ring: Ring): CoreDraw[] {
  if (ring.length < 3) return [];
  let e0 = 0, el = 0;
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > el) { el = l; e0 = i; } });
  const A = ring[e0]!, B = ring[(e0 + 1) % ring.length]!;
  const u: P = [(B[0] - A[0]) / el, (B[1] - A[1]) / el], v: P = [-u[1], u[0]];
  const U = ring.map((q) => q[0] * u[0] + q[1] * u[1]), Vv = ring.map((q) => q[0] * v[0] + q[1] * v[1]);
  const u0 = Math.min(...U), u1 = Math.max(...U), v0 = Math.min(...Vv), v1 = Math.max(...Vv);
  const at = (a: number, b: number): P => [u[0] * a + v[0] * b, u[1] * a + v[1] * b];
  const rect = (a0: number, b0: number, a1: number, b1: number): Ring => [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)];
  const line = (a0: number, b0: number, a1: number, b1: number): CoreDraw => ({ kind: 'line', style: 'core', pts: [at(a0, b0), at(a1, b1)] });
  const t = SC_WALL;
  if (u1 - u0 < 2 * t + 1 || v1 - v0 < 2 * t + 1) return [];
  const out: CoreDraw[] = [
    { kind: 'poly', style: 'core', pts: rect(u0, v0, u1, v1) },
    { kind: 'poly', style: 'wallCore', pts: rect(u0, v0, u1, v0 + t) },
    { kind: 'poly', style: 'wallCore', pts: rect(u0, v1 - t, u1, v1) },
    { kind: 'poly', style: 'wallCore', pts: rect(u0, v0 + t, u0 + t, v1 - t) },
    { kind: 'poly', style: 'wallCore', pts: rect(u1 - t, v0 + t, u1, v1 - t) }
  ];
  const a0 = u0 + t, a1 = u1 - t, b0 = v0 + t, b1 = v1 - t;
  const lift = (x0: number, y0: number, x1: number, y1: number) => out.push({ kind: 'poly', style: 'shaft', pts: rect(x0, y0, x1, y1) }, line(x0, y0, x1, y1), line(x0, y1, x1, y0));
  /** Treppenläufe im Rechteck [s0, s1] × [c0, c1]: Podest am Anfang, bei zwei Läufen auch am Ende; Stufen, Lauflinie, Auge */
  const flights = (s0: number, s1: number, c0: number, c1: number) => {
    const runs = c1 - c0 >= 2.1 ? 2 : 1;
    const r0 = s0 + SC_LANDING, r1 = s1 - (runs === 2 ? SC_LANDING : 0);
    if (r1 - r0 < 4 * SC_TREAD) return;
    const w = (c1 - c0 - (runs === 2 ? 0.1 : 0)) / runs;
    for (let k = 0; k < runs; k++) {
      const d0 = c0 + k * (w + 0.1), d1 = d0 + w;
      for (let x = r0; x <= r1 + 1e-6; x += SC_TREAD) out.push(line(x, d0, x, d1));
      out.push(line(r0, (d0 + d1) / 2, r1, (d0 + d1) / 2));
    }
    if (runs === 2) out.push(line(r0, c0 + w, r1, c0 + w), line(r0, c0 + w + 0.1, r1, c0 + w + 0.1));
  };
  if (a1 - a0 >= 6.5 && b1 - b0 >= 1.8) {
    // langer Kern: Aufzug an der Stirnseite, Trennwand, die Treppe auf der übrigen Länge
    const lw = Math.min(SC_LIFT, b1 - b0);
    lift(a0, b0, a0 + SC_LIFT, b0 + lw);
    out.push({ kind: 'poly', style: 'wallCore', pts: rect(a0 + SC_LIFT, b0, a0 + SC_LIFT + 0.2, b0 + lw) });
    flights(a0 + SC_LIFT + 0.2, a1, b0, b1);
  } else if (b1 - b0 >= SC_LIFT + 0.2 + 2.1 && a1 - a0 >= SC_LIFT + SC_LANDING + 4 * SC_TREAD) {
    // kompakter Kern (etwa 5 × 5 m): Aufzug in einer Ecke, die Treppe daneben auf der übrigen Breite
    lift(a0, b1 - SC_LIFT, a0 + SC_LIFT, b1);
    out.push({ kind: 'poly', style: 'wallCore', pts: rect(a0, b1 - SC_LIFT - 0.2, a0 + SC_LIFT, b1 - SC_LIFT) });
    flights(a0, a1, b0, b1 - SC_LIFT - 0.2);
  } else flights(a0, a1, b0, b1);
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

/**
 * Tür der Schleuse zum Treppenraum an die Türöffnung der Kernzeichnung (Nutzer 02.12.2026): liegt eine Öffnung (`gap`) des Grundrisses
 * auf der Wand, in der die Tür sitzt, wandert die Tür dorthin (Mitte auf die Öffnung, innerhalb der Kante); sonst bleibt sie.
 */
export function alignCoreDoors(rooms: readonly BasementRoom[], draw: readonly CoreDraw[]): BasementRoom[] {
  const gaps = draw.filter((x) => x.style === 'gap' && x.pts.length >= 2).map((x) => centroidOf(x.pts));
  if (!gaps.length) return rooms as BasementRoom[];
  const seg = (p: P, a: P, b: P) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return { d: Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t), t };
  };
  return rooms.map((r) => {
    if (r.kind !== 'airlock' || !r.doors?.some((d) => d.to === 'core')) return r;
    const doors = r.doors.map((d) => {
      if (d.to !== 'core') return d;
      const m: P = [(d.at[0][0] + d.at[1][0]) / 2, (d.at[0][1] + d.at[1][1]) / 2];
      const w = Math.hypot(d.at[1][0] - d.at[0][0], d.at[1][1] - d.at[0][1]);
      const k = r.ring.findIndex((a, i) => seg(m, a, r.ring[(i + 1) % r.ring.length]!).d < 0.02);
      if (k < 0) return d;
      const a = r.ring[k]!, b = r.ring[(k + 1) % r.ring.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const g = gaps.map((c) => ({ c, ...seg(c, a, b) })).filter((x) => x.d < 0.35).sort((x, y) => x.d - y.d)[0];
      if (!g || L < w + 0.2) return d;
      const c = Math.max(0.1 + w / 2, Math.min(L - 0.1 - w / 2, g.t * L));
      const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      return { ...d, at: [[a[0] + u[0] * (c - w / 2), a[1] + u[1] * (c - w / 2)], [a[0] + u[0] * (c + w / 2), a[1] + u[1] * (c + w / 2)]] as [P, P] };
    });
    return { ...r, doors };
  });
}
