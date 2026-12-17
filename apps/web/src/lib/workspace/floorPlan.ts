// Geschossplan aus der Wohnungsteilung der Engine (Redesign 2026-11-09, Schritt „Grundrisse“).
// 1. extractFloor: Wohnungen, Kerne und Umriss eines Geschosses als 2D-Polygone aus den meshDatas
//    (Unterseite der Prismen, Rand über Kantenzählung).
// 2. roomSchema: regelbasierte Raumzonierung je rechteckiger Wohnung (Stufe 1):
//    Aufenthaltsräume an der Fassade, Nasszone/Flur an der Kernseite, Raumprogramm nach Wohnungstyp,
//    Prüfung von Mindestbreiten und -flächen. Ohne Möblierung, ohne Fenster-Geometrie.
import type { BuildingObject } from '../types';
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { bottomTriangles, boundaryRings, pointInRing, ringArea, type P, type Ring } from '@plotra/engine/basement';
import { stackParts } from '@plotra/engine/stack';
import { fanMatches } from '@plotra/engine/fan';
import { officeFanFloors } from '@plotra/engine/officeFan';
import { staffelBlocks, staffelFanBuilding } from '@plotra/engine/staffel';
import { STAFFEL_BLOCK } from './groundBlock';
import { isVolumeKind } from '@plotra/engine/volumeRooms';

// Umrisse aus den meshDatas: dieselben Funktionen wie die Nebenraumzone der Engine (basement.ts)
export { bottomTriangles, boundaryRings, pointInRing, ringArea, type P, type Ring };

export type UnitFit = { ok: boolean; kind: 'dual' | 'head' | 'L' | 'Ll' | 'single' | 'corner' | 'Ecke' | 'gallery'; widthM: number; depthM: number; range: [number, number] | null };

export interface PlanUnit {
  key: string;
  blockIndex: number;
  unitIndex: number;
  type: string;
  nia: number;
  gfa: number;
  /** größte Randschleife (Beschriftung, Raumschema) */
  ring: Ring;
  /** alle Randschleifen der Wohnung (eine Wohnung kann aus mehreren Teilflächen bestehen) */
  rings: Ring[];
  /** Grundfläche exakt wie im 3D-Modell: die Dreiecke der Prismen-Unterseite */
  tris: P[][];
  /** Machbarkeit laut Engine (Ampel); null = keine Messung */
  fit: UnitFit | null;
}
export interface FloorPlan {
  floors: number;
  floor: number;
  units: PlanUnit[];
  cores: Ring[];
  /** Abschnitt je Kern (parallel zu cores); fehlt beim Windmühlen-Punkthaus */
  coreBlocks?: number[];
  /** Laubengang (Galerie) des Geschosses – Erschließungsfläche, keine Wohnung */
  galleries?: Ring[];
  outline: Ring[];
  /** Dachaufsicht unter diesem Geschoss (Geschossstapel): Umrisse der Teile, die direkt darunter enden – Dachterrasse der Staffel */
  roofs?: Ring[];
  /**
   * Abschnitte, die unter diesem Geschoss enden (niedrigere Hausteile): schlichte Dachaufsicht ohne Kerne und ohne Wohnungen
   * (Nutzer 17.12.2026: „Die Gebäude, die nicht so hoch sind … als einfache Dachaufsicht ohne Treppenkerne“)
   */
  lowerRoofs?: LowerRoof[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/** the subset of the engine's MeshData read here (web types keep these fields optional) */
interface MD {
  properties: { type: string; floorIndex: number; unitIndex: number; blockIndex: number; unitTypeName?: string | null; netInternalArea: number; grossFloorArea: number; stackPlan?: boolean };
  mesh: { positions: number[]; indices: number[] };
}

/**
 * Beschriftungspunkt einer Fläche: der Innenpunkt mit dem größten Abstand zum Rand (Rastersuche, dann verfeinert) –
 * bei L-Formen nicht der Schwerpunkt, der nahe an einer Wand oder außerhalb liegen kann (Nutzer 11.11.2026).
 */
/**
 * Teile eines Kerns zu einer Form vereinigen (Nutzer 30.11.2026): an schiefen Ecken (Knotenmodul, ab 12°) besteht der Eckkern aus
 * Rechteck und Keil, deren Ecken nicht genau auf einander liegen – die Ränder wurden einzeln gezeichnet, mit Teilungslinie.
 * Koordinaten auf 1 mm gerundet; Ringe, die sich nicht berühren, bleiben getrennt.
 */
export function mergeTouching(rs: Ring[]): Ring[] {
  if (rs.length < 2) return rs;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const polys: Polygon[] = rs.map((r) => [r.map(([x, y]) => [r3(x), r3(y)] as [number, number])]);
  try {
    const u = polygonClipping.union(polys[0]!, ...polys.slice(1));
    if (u.length >= rs.length) return rs;
    // Außenring ohne den wiederholten Schlusspunkt
    return u.map((pg) => pg[0]!.slice(0, -1).map(([x, y]) => [x, y] as P) as Ring);
  } catch {
    return rs;
  }
}

/**
 * Brücken zwischen Kacheln eines Felds, die sich nur fast berühren (verschiedene Rahmen an der schiefen Ecke): je Paar fast
 * gegenläufiger Kanten mit höchstens 0,6 m Abstand das Viereck aus der kürzeren Kante und ihrer Projektion auf die längere.
 */
export function seamBridges(rs: Ring[], maxGap = 0.6): Ring[] {
  const out: Ring[] = [];
  // gleicher Umlaufsinn: einander zugewandte Kanten laufen gegenläufig, Fassadenkanten in einer Flucht gleichläufig (keine Brücke)
  const ccw = (r: Ring) => (ringArea(r) < 0 ? [...r].reverse() : r);
  const edges = (r: Ring) => ccw(r).map((a, i, rr) => [a, rr[(i + 1) % rr.length]!] as [P, P]);
  for (let i = 0; i < rs.length; i++)
    for (let j = i + 1; j < rs.length; j++)
      for (const ea of edges(rs[i]!))
        for (const eb of edges(rs[j]!)) {
          const la = Math.hypot(ea[1][0] - ea[0][0], ea[1][1] - ea[0][1]);
          const lb = Math.hypot(eb[1][0] - eb[0][0], eb[1][1] - eb[0][1]);
          if (la < 0.3 || lb < 0.3) continue;
          const [s, l] = la <= lb ? [ea, eb] : [eb, ea];
          const ux = (l[1][0] - l[0][0]) / Math.max(la, lb), uy = (l[1][1] - l[0][1]) / Math.max(la, lb);
          const sx = (s[1][0] - s[0][0]) / Math.min(la, lb), sy = (s[1][1] - s[0][1]) / Math.min(la, lb);
          if (ux * sx + uy * sy > -Math.cos((12 * Math.PI) / 180)) continue;
          // Projektion der kürzeren Kante auf die Gerade der längeren, innerhalb der längeren
          const proj = (p: P): [P, number, number] => {
            const t = (p[0] - l[0][0]) * ux + (p[1] - l[0][1]) * uy;
            const q: P = [l[0][0] + ux * t, l[0][1] + uy * t];
            return [q, t, Math.hypot(p[0] - q[0], p[1] - q[1])];
          };
          const [q0, t0, d0] = proj(s[0]);
          const [q1, t1, d1] = proj(s[1]);
          const L = Math.max(la, lb);
          if (d0 > maxGap || d1 > maxGap || Math.max(d0, d1) < 1e-4) continue;
          if (Math.min(t0, t1) < -0.05 || Math.max(t0, t1) > L + 0.05) continue;
          out.push([s[0], s[1], q1, q0]);
        }
  return out;
}

export function labelPoint(r: Ring): P {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of r) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const edgeDist = (p: P) => {
    let d = Infinity;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
    return d;
  };
  let best: P = [(minX + maxX) / 2, (minY + maxY) / 2];
  let bd = -1;
  let step = Math.max(maxX - minX, maxY - minY) / 16;
  let cx = best[0], cy = best[1], span = Math.max(maxX - minX, maxY - minY) / 2;
  for (let round = 0; round < 3; round++) {
    for (let x = cx - span; x <= cx + span + 1e-9; x += step)
      for (let y = cy - span; y <= cy + span + 1e-9; y += step) {
        const p: P = [x, y];
        if (!pointInRing(p, r)) continue;
        const d = edgeDist(p);
        if (d > bd) {
          bd = d;
          best = p;
        }
      }
    cx = best[0];
    cy = best[1];
    span = step;
    step /= 4;
  }
  return best;
}

/**
 * Windmühle (Dok. 69 §13): Fächerteilung eines einfachen Vieleck-Punkthauses mit vier Wohnungen um den Mittelkern, für die der Server
 * Grundrisse rechnet – ein Block je Wohnung (Block i = Wohnung i der Teilung, Kern nur an Block 0). null, wenn das Gebäude keine
 * (oder eine veraltete) Windmühlen-Teilung hat.
 */
export function pinwheelFan(b: BuildingObject): NonNullable<Extract<BuildingObject['detailing'], { type: 'basic' }>['fan']> | null {
  const d = b.detailing;
  if (d.type !== 'basic' || (d.fan?.layout !== 'pinwheel' && d.fan?.layout !== 'cross') || b.footprint.type !== 'polygon') return null;
  if (!d.fan.units.length || !d.fan.units.every((u) => u.arm) || !fanMatches(d.fan, b.footprint.polygon)) return null;
  return d.fan;
}

/** Gebäude mit Wohnungsteilung, für das es Grundrisse gibt: detailliert oder Windmühlen-Punkthaus */
export function hasPlanDivision(b: BuildingObject): boolean {
  return b.detailing.type === 'detailed' || !!pinwheelFan(b) || volumeBuilding(b);
}

/** Büro-Punkthaus (Dok. 121, 16.12.2026): Fächerteilung mit Bürogeschossen; mit `floor` nur, wenn dieses Geschoss Büro ist */
export function officeFanBuilding(b: BuildingObject, floor?: number): boolean {
  if (!pinwheelFan(b) || b.detailing.type !== 'basic') return false;
  const fl = officeFanFloors(b.detailing.floors.map((f) => f.functionId));
  return floor === undefined ? fl.length > 0 : fl.includes(floor);
}

/** Parkhaus, Technik, Halle als ein Baukörper (Prüfauftrag „alle Typologien“, 16.12.2026): Grundriss aus dem Umriss (volumeRooms.ts) */
export function volumeBuilding(b: BuildingObject): boolean {
  const d = b.detailing;
  return d.type === 'basic' && b.footprint.type === 'polygon' && !!d.floors?.length && d.floors.every((f) => isVolumeKind(f.functionId));
}

/** Zahl der Grundriss-Blöcke (Abschnitte bzw. bei der Windmühle Wohnungen) */
export function planBlockCount(b: BuildingObject): number {
  if (b.detailing.type === 'detailed') return b.detailing.blocks.length;
  return pinwheelFan(b)?.units.length ?? 0;
}

/** number of apartment floors of a detailed building (0 when it has no unit division) */
export function unitFloors(b: BuildingObject): number[] {
  // Büro-Punkthaus (Dok. 121, 16.12.2026): Büroeinheiten in der Fächerteilung – deren Geschosse zeigt das Blatt als Büroplan
  if (pinwheelFan(b) && b.detailing.type === 'basic') return [...new Set([...b.detailing.floors.flatMap((f, i) => (f.functionId === 'apartments' ? [i] : [])), ...officeFanFloors(b.detailing.floors.map((f) => f.functionId))])].sort((x, y) => x - y);
  if (volumeBuilding(b) && b.detailing.type === 'basic') return b.detailing.floors.map((_, i) => i);
  if (b.detailing.type !== 'detailed') return [];
  const s = new Set<number>();
  // Bürogeschosse mit Zonenplan (Dok. 121 N3) zeigt das Blatt als Grundriss (officeFloorModel.ts)
  // Hotel/Wohnheim (16.12.2026, Browserprüfung: Geschosswahl fehlte): Zimmergeschosse (Module mit Flurrichtung) und Lobby-Erdgeschoss
  const lodging = (p: MD['properties']) => p.type === 'room' && ((p as { corridorDir?: number }).corridorDir !== undefined || (p as { unitTypeName?: string }).unitTypeName === 'Lobby');
  for (const m of (b.detailing.meshDatas ?? []) as MD[]) if (m.properties.type === 'apartment' || m.properties.type === 'commercial' || (m.properties.type === 'room' && (m.properties as { officeForm?: string }).officeForm) || lodging(m.properties)) s.add(m.properties.floorIndex);
  return [...s].filter((f) => f >= 0).sort((a, b) => a - b);
}

/** Geschoss eines Windmühlen-Punkthauses aus der Fächerteilung: Wohnung i = Block i (eine Wohnung je Block), Kern, Umriss */
function pinwheelFloor(b: BuildingObject, floor: number): FloorPlan | null {
  const fan = pinwheelFan(b);
  const floors = unitFloors(b);
  if (!fan || b.footprint.type !== 'polygon' || !floors.includes(floor)) return null;
  // Staffelgeschoss (Dok. 118): Umriss und Fächerteilung des Staffelgeschosses, Blöcke STAFFEL_BLOCK + Wohnung; ohne eigene Teilung kein Plan
  const sf = staffelFanBuilding(b as never);
  const onStaffel = !!sf && sf.floors.includes(floor);
  const sd = onStaffel && !sf!.skipped.length ? sf!.building : null;
  if (onStaffel && !sd) return null;
  const useFan = sd && sd.detailing.type === 'basic' && sd.detailing.fan ? sd.detailing.fan : fan;
  const poly = sd && sd.footprint.type === 'polygon' ? sd.footprint.polygon : b.footprint.polygon;
  const ring = (pts: { x: number; y: number }[]): Ring => pts.map((p) => [p.x, p.y] as P);
  const outline = [ring(poly)];
  const units: PlanUnit[] = useFan.units.map((u, i) => {
    const r = ring(u.polygon);
    const tris: P[][] = [];
    for (let k = 1; k + 1 < r.length; k++) tris.push([r[0], r[k], r[k + 1]]);
    const bi = sd ? STAFFEL_BLOCK + i : i;
    return { key: `${bi}:0`, blockIndex: bi, unitIndex: 0, type: u.unitType, nia: u.netArea, gfa: u.grossArea, ring: r, rings: [r], tris, fit: null };
  });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of outline[0]) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { floors: floors.length, floor, units, cores: [ring(fan.core)], outline, bounds: { minX, minY, maxX, maxY } };
}

/**
 * Abschnitte, deren Geschoss `floor` der Geschossstapel verändert (Staffel, Rücksprung, Auskragung), mit dem Umriss dieses Geschosses
 * (gebäudelokal). Dort gilt der Regelgrundriss nicht; die Teilung lässt sich in einem Regelgeschoss bearbeiten.
 */
export function stackChangedBlocks(b: BuildingObject, floor: number): Map<number, Ring> {
  const changed = new Map<number, Ring>();
  if (b.detailing.type !== 'detailed') return changed;
  const st = stackParts(b as never);
  if (st && !st.rotation) for (const q of st.parts) if (q.modified && q.blockIndex !== null && q.floorFrom <= floor && floor <= q.floorTo) changed.set(q.blockIndex, q.polygon.map((v) => [v.x, v.y] as P));
  return changed;
}

/**
 * Dachflächen direkt unter dem Geschoss `floor` (gebäudelokal): die Umrisse der Stapel-Teile, die im Geschoss darunter enden. Über
 * ihnen steht das zurückgesetzte Geschoss; was daneben frei bleibt, ist die Dachterrasse (Nutzer 12.12.2026: „Die Dachterrasse bzw.
 * Dachaufsicht sollte trotzdem zu sehen sein“). Leer ohne Stapel oder bei gedrehten Teilen.
 */
export function stackRoofsBelow(b: BuildingObject, floor: number, skipBlock?: (k: number) => boolean): Ring[] {
  if (b.detailing.type !== 'detailed') return [];
  const st = stackParts(b as never);
  if (!st || st.rotation) return [];
  return st.parts.filter((q) => q.floorTo === floor - 1 && q.polygon.length >= 3 && !(skipBlock && q.blockIndex !== null && skipBlock(q.blockIndex))).map((q) => q.polygon.map((v) => [v.x, v.y] as P));
}

/**
 * Dachfläche eines niedrigeren Hausteils: je Höhenstufe ein eigener Umriss (Abschnitte verschiedener Höhe, Staffelgeschosse), damit
 * die Dachaufsicht die Höhensprünge zeigt (Nutzer 17.12.2026). `top` = oberstes Geschoss darunter, `z` = Oberkante über Gelände (m).
 */
export interface LowerRoof {
  ring: Ring;
  top: number;
  z: number;
  /** Ort der Geschosszahl (römisch, wie im Lageplan): im sichtbaren Teil (ohne die höheren Stufen darüber); fehlt, wenn dort kein Platz ist */
  label?: P;
}

/**
 * Höhenstufen der niedrigeren Abschnitte: mit Geschossstapel die Stapel-Teile (Staffel, Rücksprung) je Abschnitt, sonst je
 * Abschnittshöhe ein Umriss aus den Blockvolumen. Aufsteigend nach Höhe (die höheren liegen beim Zeichnen oben).
 */
function lowerRoofLevels(b: BuildingObject, below: (k: number) => boolean, topOf: Map<number, number>, tris: Map<number, P[][]>): LowerRoof[] {
  const out: LowerRoof[] = [];
  const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
  const st = stackParts(b as never);
  if (st && !st.rotation) {
    // gleicher Umriss über mehrere Teile: nur der oberste
    const seen = new Map<string, LowerRoof>();
    for (const q of st.parts) {
      if (q.blockIndex === null || !below(q.blockIndex) || q.polygon.length < 3) continue;
      const ring = q.polygon.map((v) => [v.x, v.y] as P);
      const key = `${q.blockIndex}:${ring.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(';')}`;
      const prev = seen.get(key);
      if (!prev || prev.top < q.floorTo) seen.set(key, { ring, top: q.floorTo, z: q.z1 });
    }
    out.push(...seen.values());
  }
  if (!out.length) {
    // ohne Stapel: Abschnitte gleicher Höhe zu einem Umriss (gemeinsame Trennwände entfallen), verschiedene Höhen getrennt
    const byTop = new Map<number, P[][]>();
    for (const [k, ts] of tris) {
      const top = topOf.get(k) ?? 0;
      byTop.set(top, [...(byTop.get(top) ?? []), ...ts]);
    }
    for (const [top, ts] of byTop) {
      const bl = blocks.find((_, k) => topOf.get(k) === top) as { firstFloorHeight?: number; floorHeight?: number } | undefined;
      const z = (bl?.firstFloorHeight ?? 3) + (bl?.floorHeight ?? 3) * top;
      for (const ring of boundaryRings(ts)) out.push({ ring, top, z });
    }
  }
  out.sort((x, y) => x.z - y.z);
  // Geschosszahl in den sichtbaren Teil jeder Stufe (die höheren liegen darüber)
  out.forEach((r, i) => {
    let vis: Ring[] = [r.ring];
    const higher = out.slice(i + 1).filter((o) => o.z > r.z + 0.05).map((o) => [[...o.ring, o.ring[0]!]] as Polygon);
    if (higher.length) {
      try {
        vis = polygonClipping.difference([[...r.ring, r.ring[0]!]] as Polygon, ...higher).map((pg) => pg[0]!.slice(0, -1) as Ring);
      } catch { /* ganzer Umriss */ }
    }
    const big = vis.sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)))[0];
    if (big && Math.abs(ringArea(big)) >= 12) r.label = labelPoint(big);
  });
  return out;
}

/** Volumen, die adoptFloorplan in einem Abschnitt ersetzt: Wohnungen, Gewerbe und Treppenräume */
export const DIVISION_MESH_TYPES = new Set(['apartment', 'commercial', 'staircase']);

/**
 * `division`: Wohnungs- und Kernvolumen der Teilung je Abschnitt, bevor ein Grundriss sie ersetzt hat (store.divisionMeshes). Für
 * Abschnitte mit übernommenem Grundriss (floorplanKey) zeichnet der Plan dann die Teilung statt der Grundriss-Wohnungen – während
 * der Berechnung sollen alle Abschnitte gleich aussehen: übernommene Wohnungen sind Innenflächen, zwischen ihnen stünden sonst
 * Außen- und Trennwände, und der Kern der Teilung passte nicht zu ihnen (Nutzer 23.11.2026).
 */
export function extractFloor(b: BuildingObject, floor: number, division?: ReadonlyMap<number, readonly unknown[]> | null): FloorPlan | null {
  // Parkhaus, Technik, Halle (volumeRooms.ts): Umriss ohne Wohnungen; den Grundriss liefert officePlansOf
  if (volumeBuilding(b) && b.footprint.type === 'polygon' && b.detailing.type === 'basic') {
    if (floor < 0 || floor >= b.detailing.floors.length) return null;
    const ring = b.footprint.polygon.map((p) => [p.x, p.y] as [number, number]) as Ring;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return { floors: b.detailing.floors.length, floor, units: [], cores: [], outline: [ring], bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } };
  }
  // Büro-Punkthaus: Umriss und Kern; die Büroeinheiten liefert officePlansOf (officeFan.ts)
  if (officeFanBuilding(b, floor) && b.footprint.type === 'polygon' && b.detailing.type === 'basic') {
    const fan = pinwheelFan(b)!;
    const ring = b.footprint.polygon.map((p) => [p.x, p.y] as [number, number]) as Ring;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return { floors: b.detailing.floors.length, floor, units: [], cores: [fan.core.map((p) => [p.x, p.y] as [number, number]) as Ring], outline: [ring], bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } };
  }
  if (pinwheelFan(b)) return pinwheelFloor(b, floor);
  if (b.detailing.type !== 'detailed' || !b.detailing.meshDatas?.length) return null;
  const blocks = b.detailing.blocks;
  const swap = new Set([...(division?.keys() ?? [])].filter((k) => !!blocks?.[k]?.floorplanKey));
  const all = swap.size
    ? [...(b.detailing.meshDatas as MD[]).filter((m) => !(swap.has(m.properties.blockIndex) && DIVISION_MESH_TYPES.has(m.properties.type))), ...[...swap].flatMap((k) => division!.get(k) as MD[])]
    : (b.detailing.meshDatas as MD[]);
  const md = all.filter((m) => m.mesh?.positions?.length);
  const units: PlanUnit[] = [];
  const cores: Ring[] = [];
  const coreBlocks: number[] = [];
  const galleries: Ring[] = [];
  const outline: Ring[] = [];
  const blockTris: P[][] = [];
  // Geschossstapel (Staffel, Rücksprung …): in einem veränderten Geschoss gilt der Regelgrundriss des Abschnitts nicht – seine Wohnungen
  // und sein Laubengang entfallen (wie in den Kennzahlen, stackAdjustedMeshes), es bleiben die Wohnungen eines übernommenen
  // Staffelgrundrisses (stackPlan); der Umriss ist der des Geschosses (Browserprüfung 12.12.2026: Vorschau zeigte im Staffelgeschoss
  // die Regelwohnungen im vollen Umriss)
  const changed = stackChangedBlocks(b, floor);
  // oberstes Wohn-/Gewerbegeschoss je Abschnitt: Abschnitte, die darunter enden, zeigt der Plan nur als Dachaufsicht
  const topOf = new Map<number, number>();
  for (const m of md) {
    const p = m.properties;
    if ((p.type === 'apartment' || p.type === 'commercial') && p.floorIndex >= 0) topOf.set(p.blockIndex, Math.max(topOf.get(p.blockIndex) ?? -1, p.floorIndex));
  }
  const below = (k: number) => floor > 0 && topOf.has(k) && topOf.get(k)! < floor;
  const lowerTris = new Map<number, P[][]>();
  for (const m of md) {
    const p = m.properties;
    if (below(p.blockIndex)) {
      if (p.type === 'block-volume') lowerTris.set(p.blockIndex, [...(lowerTris.get(p.blockIndex) ?? []), ...bottomTriangles(m.mesh.positions, m.mesh.indices)]);
      continue;
    }
    if (changed.has(p.blockIndex) && !p.stackPlan && p.floorIndex === floor && (p.type === 'apartment' || p.type === 'commercial' || p.type === 'gallery')) continue;
    if (p.type === 'block-volume' && changed.has(p.blockIndex)) continue;
    if ((p.type === 'apartment' || p.type === 'commercial') && p.floorIndex === floor) {
      const tris = bottomTriangles(m.mesh.positions, m.mesh.indices);
      const rings = boundaryRings(tris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)));
      const ring = rings[0];
      if (ring) units.push({ key: `${p.blockIndex}:${p.unitIndex}`, blockIndex: p.blockIndex, unitIndex: p.unitIndex, type: p.unitTypeName ?? (p.type === 'commercial' ? 'Commercial' : 'Generic'), nia: p.netInternalArea, gfa: p.grossFloorArea, ring, rings, tris, fit: p.type === 'apartment' && (swap.has(p.blockIndex) || !b.detailing.blocks?.[p.blockIndex]?.floorplanKey) ? (b.detailing.blocks?.[p.blockIndex]?.teilung?.fields?.[p.unitIndex]?.fit ?? null) : null });
    } else if (p.type === 'gallery' && p.floorIndex === floor) {
      galleries.push(...boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)));
    } else if (p.type === 'staircase') {
      const rs = boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices));
      cores.push(...rs);
      coreBlocks.push(...rs.map(() => p.blockIndex));
    } else if (p.type === 'block-volume') {
      blockTris.push(...bottomTriangles(m.mesh.positions, m.mesh.indices));
    }
  }
  // Kernteile eines Abschnitts zu einer Form (Eckkern aus Rechteck und Keil, siehe mergeTouching)
  if (new Set(coreBlocks).size < coreBlocks.length) {
    const byBlock = new Map<number, Ring[]>();
    cores.forEach((r, i) => byBlock.set(coreBlocks[i]!, [...(byBlock.get(coreBlocks[i]!) ?? []), r]));
    cores.length = 0;
    coreBlocks.length = 0;
    for (const [k, rs] of byBlock) for (const r of mergeTouching(rs)) { cores.push(r); coreBlocks.push(k); }
  }
  // one outline for all sections: shared end faces (Haustrennwand) are inner edges and drop out (Nutzer 11.11.2026)
  outline.push(...boundaryRings(blockTris).sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x))));
  outline.push(...changed.values());
  // Vorschau des Staffelgeschosses, solange kein Grundriss übernommen ist: die Felder seiner eigenen Teilung (Engine staffelBlocks) als
  // Wohnungsumrisse, Abschnittsnummer STAFFEL_BLOCK + Abschnitt wie die späteren Grundrisse – die Teilung des Regelgeschosses lässt sich
  // an ihnen nicht bearbeiten. Ohne Felder (freie Suche um die Kerne) bleibt das Geschoss bis zur Berechnung leer.
  if (changed.size) {
    let sr: ReturnType<typeof staffelBlocks> = null;
    try { sr = staffelBlocks(b as never); } catch { sr = null; }
    for (const sb of sr?.blocks ?? []) {
      if (!sb.floors.includes(floor) || !changed.has(sb.blockIndex) || units.some((u) => u.blockIndex === sb.blockIndex)) continue;
      let t: typeof sb.teilung | undefined = sb.teilung;
      while (t && !t.fields.length && t.alt) t = t.alt;
      (t?.fields ?? []).forEach((f, i) => {
        const rs = f.rects.map((r) => r.map((v) => [v.x, v.y] as P)).filter((r) => r.length >= 3);
        if (!rs.length) return;
        // Umriss des Felds: Vereinigung seiner Kacheln, größte Teilfläche
        let rings: Ring[] = rs;
        // Kacheln in eigenen Rahmen (schiefe Ecke) berühren sich nicht genau: den Keil dazwischen schließen, sonst bleibt in der
        // L-Wohnung eine Trennlinie (Nutzer 17.12.2026)
        const all = [...rs, ...seamBridges(rs)];
        try { rings = polygonClipping.union(...(all.map((r) => [[...r, r[0]!]]) as [Polygon, ...Polygon[]])).map((pg) => pg[0]!.slice(0, -1) as Ring); } catch { /* Kacheln einzeln */ }
        rings.sort((x, y) => Math.abs(ringArea(y)) - Math.abs(ringArea(x)));
        const ring = rings[0]!;
        const tris = rs.flatMap((r) => r.slice(1, -1).map((_, k) => [r[0]!, r[k + 1]!, r[k + 2]!]));
        const gfa = rs.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
        units.push({ key: `${STAFFEL_BLOCK + sb.blockIndex}:${i}`, blockIndex: STAFFEL_BLOCK + sb.blockIndex, unitIndex: i, type: f.unitType, nia: Math.round(gfa * 0.82 * 10) / 10, gfa, ring, rings, tris, fit: null });
      });
    }
  }
  const lowerRoofs = lowerTris.size ? lowerRoofLevels(b, below, topOf, lowerTris) : [];
  if (!units.length && !outline.length && !lowerRoofs.length) return null;
  const roofs = stackRoofsBelow(b, floor, below);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of [...outline, ...roofs, ...lowerRoofs.map((r) => r.ring), ...units.map((u) => u.ring), ...cores])
    for (const [x, y] of r) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  return { floors: unitFloors(b).length, floor, units, cores, coreBlocks, ...(galleries.length ? { galleries } : {}), outline, ...(roofs.length ? { roofs } : {}), ...(lowerRoofs.length ? { lowerRoofs } : {}), bounds: { minX, minY, maxX, maxY } };
}

// ---------------- room schema (stage 1) ----------------

export type RoomKind = 'living' | 'bed' | 'bath' | 'wc' | 'hall' | 'storage';
export interface Room {
  kind: RoomKind;
  label: string;
  ring: Ring;
  area: number;
  width: number;
  daylight: boolean;
  ok: boolean;
}
/** what fails, formatted (and translated) by the UI */
export type Issue = { kind: 'width' | 'area' | 'facade'; room?: string; value?: number };
export interface UnitSchema {
  rooms: Room[];
  issues: Issue[];
  through: boolean;
}

/** room programme per unit type: bedrooms (target m²) besides living/kitchen, extra WC from 3 bedrooms */
const PROGRAM: Record<string, { beds: number[]; wc: boolean }> = {
  Studio: { beds: [], wc: false },
  '1-bed': { beds: [13], wc: false },
  '2-bed': { beds: [13, 10.5], wc: false },
  '3-bed': { beds: [13, 10.5, 10.5], wc: true },
  '4-bed': { beds: [13, 10.5, 10.5, 10], wc: true }
};
export const MIN = { bedWidth: 2.6, livingWidth: 3.2, bed: 10, master: 12, bath: 4 };

type Side = 'facade' | 'core' | 'unit';

function classify(edgeMid: P, normal: P, units: PlanUnit[], self: PlanUnit, cores: Ring[]): Side {
  const probe: P = [edgeMid[0] + normal[0] * 0.8, edgeMid[1] + normal[1] * 0.8];
  if (cores.some((c) => pointInRing(probe, c))) return 'core';
  if (units.some((u) => u !== self && pointInRing(probe, u.ring))) return 'unit';
  return 'facade';
}

/** rectangle → frame along the longest facade edge; null for non-rectangular units (corner/L units) */
export function roomSchema(unit: PlanUnit, plan: FloorPlan): UnitSchema | null {
  const r = unit.ring;
  if (r.length !== 4) return null;
  const ccw = ringArea(r) > 0;
  const edges = r.map((a, i) => {
    const b = r[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d: P = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n: P = ccw ? [d[1], -d[0]] : [-d[1], d[0]]; // outward
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { a, b, len, d, n, side: classify(mid, n, plan.units, unit, plan.cores) };
  });
  // right angles only
  for (let i = 0; i < 4; i++) if (Math.abs(edges[i].d[0] * edges[(i + 1) % 4].d[0] + edges[i].d[1] * edges[(i + 1) % 4].d[1]) > 0.05) return null;

  const facades = edges.map((e, i) => ({ e, i })).filter((x) => x.e.side === 'facade');
  const front = (facades.length ? facades : edges.map((e, i) => ({ e, i }))).sort((x, y) => y.e.len - x.e.len)[0];
  const F = front.e;
  const back = edges[(front.i + 2) % 4];
  const W = F.len;
  const D = edges[(front.i + 1) % 4].len;
  // frame: origin at F.a, u along F, v inward (−outward normal)
  const o = F.a;
  const u = F.d;
  const v: P = [-F.n[0], -F.n[1]];
  const at = (s: number, t: number): P => [o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t];
  const rect = (s0: number, s1: number, t0: number, t1: number): Ring => [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)];

  const prog = PROGRAM[unit.type] ?? (unit.type === 'Commercial' ? null : PROGRAM['2-bed']);
  if (!prog) return null;
  const through = back.side === 'facade';
  const band = Math.min(2.6, Math.max(1.8, D * 0.3));
  const rooms: Room[] = [];
  const issues: Issue[] = [];
  const add = (kind: RoomKind, label: string, ring: Ring, width: number, daylight: boolean) => {
    const area = Math.abs(ringArea(ring));
    const min = kind === 'bed' ? (label === 'Bedroom' ? MIN.master : MIN.bed) : kind === 'bath' ? MIN.bath : 0;
    const minW = kind === 'bed' ? MIN.bedWidth : kind === 'living' ? MIN.livingWidth : 0;
    const ok = area + 0.05 >= min && width + 0.02 >= minW && (kind !== 'living' && kind !== 'bed' ? true : daylight);
    rooms.push({ kind, label, ring, area, width, daylight, ok });
  };

  // service band: entrance, bath (+ WC, storage); at the back, or in the middle of a through-unit
  const t0 = through ? (D - band) / 2 : D - band;
  const t1 = t0 + band;
  const bathW = Math.min(W * 0.45, prog.beds.length >= 2 ? 2.6 : 2.2);
  const wcW = prog.wc ? Math.min(1.3, W * 0.15) : 0;
  const storeW = W - bathW - wcW > 3.2 ? 1.1 : 0;
  let s = 0;
  add('bath', 'Bath', rect(s, s + bathW, t0, t1), Math.min(bathW, band), false);
  s += bathW;
  if (wcW) {
    add('wc', 'WC', rect(s, s + wcW, t0, t1), Math.min(wcW, band), false);
    s += wcW;
  }
  add('hall', 'Hall', rect(s, W - storeW, t0, t1), Math.min(W - storeW - s, band), false);
  if (storeW) add('storage', 'Storage', rect(W - storeW, W, t0, t1), storeW, false);

  // habitable rooms along the facade(s)
  const rows: [number, number][] = through ? [[0, t0], [t1, D]] : [[0, t0]];
  const beds = prog.beds;
  if (!beds.length) {
    add('living', 'Living/sleeping', rect(0, W, rows[0][0], rows[0][1]), W, true);
    if (through) add('living', 'Kitchen/dining', rect(0, W, rows[1][0], rows[1][1]), W, true);
  } else if (through) {
    // through-unit: living across the front row, bedrooms side by side in the back row
    add('living', 'Living/kitchen', rect(0, W, 0, t0), W, true);
    const depth = D - t1;
    const sum = beds.reduce((a, b) => a + b, 0);
    let x = 0;
    beds.forEach((a, i) => {
      const w = i === beds.length - 1 ? W - x : (W * a) / sum;
      add('bed', i === 0 ? 'Bedroom' : 'Child', rect(x, x + w, t1, D), Math.min(w, depth), true);
      x += w;
    });
  } else {
    // one-sided: living first, then bedrooms along the facade; widths from the target areas
    const depth = t0;
    const bedW = beds.map((a) => Math.max(MIN.bedWidth, a / Math.max(depth, 0.1)));
    const livingW = Math.max(MIN.livingWidth, W - bedW.reduce((a, b) => a + b, 0));
    const scale = W / (livingW + bedW.reduce((a, b) => a + b, 0));
    let x = 0;
    const lw = livingW * scale;
    add('living', 'Living/kitchen', rect(0, lw, 0, depth), Math.min(lw, depth), true);
    x = lw;
    bedW.forEach((bw, i) => {
      const w = i === bedW.length - 1 ? W - x : bw * scale;
      add('bed', i === 0 ? 'Bedroom' : 'Child', rect(x, x + w, 0, depth), Math.min(w, depth), true);
      x += w;
    });
  }
  for (const rm of rooms)
    if (!rm.ok) issues.push(rm.kind !== 'bath' && rm.width < (rm.kind === 'living' ? MIN.livingWidth : MIN.bedWidth) ? { kind: 'width', room: rm.label, value: rm.width } : { kind: 'area', room: rm.label, value: rm.area });
  if (!facades.length) issues.push({ kind: 'facade' });
  return { rooms, issues, through };
}
