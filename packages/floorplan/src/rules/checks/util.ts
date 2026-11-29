/**
 * Shared helpers for the rule checks: unit/room queries on a DetailedFloor, access graph access, building
 * height and Gebäudeklasse, funding caps, simple rect geometry. Integer mm in, metres only for profile values.
 */
import { fmtNum, fundingCap, mm, unitsPerStoreyOf } from '@/core';
import type {
  AccessGraph, DetailedUnit, FundingCaps, GraphEdge, GraphNode, Id, ParamValueMap, PrecheckResult, ProfileView,
  Rect, Room, RoomType, RuleInput, RulesJson, UnitNodeType, UnitTypeKey, Window,
} from '@/model';
import rulesData from '@/data/rules.json';

// ---------------------------------------------------------------------------------------------------------------------
// formatting
// ---------------------------------------------------------------------------------------------------------------------

/** metres with 2 decimals and unit: 1.2 → "1,20 m" */
export const fm = (m: number, d = 2): string => `${fmtNum(m, d)} m`;
/** m² with 2 decimals: "14,25 m²" */
export const fm2 = (a: number, d = 2): string => `${fmtNum(a, d)} m²`;
/** mm → metres (number, 3 decimals) for Finding.measured/required */
export const toMeter = (x: number): number => Math.round(x) / 1000;
/** rounds to 4 decimals for measured/required values (stable JSON) */
export const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;

// ---------------------------------------------------------------------------------------------------------------------
// templates (bundled rules.json; node types of template tags and forbidden pairs)
// ---------------------------------------------------------------------------------------------------------------------

const TEMPLATES = (rulesData as unknown as RulesJson).unitTemplates;

/** template node id → node type for a unit type (e.g. '3Zi': {d:'DIELE', k:'KUECHE', …}). */
export function templateTagTypes(unitType: UnitTypeKey): Record<string, UnitNodeType> {
  const out: Record<string, UnitNodeType> = {};
  const t = TEMPLATES[unitType];
  if (!t) return out;
  for (const n of t.accessGraph.nodes) out[n.id] = n.type;
  return out;
}

/** forbidden access pairs of the unit type's template (C-H2). */
export function templateForbidden(unitType: UnitTypeKey): [UnitNodeType, UnitNodeType][] {
  return TEMPLATES[unitType]?.accessGraph.forbidden.map(([a, b]) => [a, b] as [UnitNodeType, UnitNodeType]) ?? [];
}

// ---------------------------------------------------------------------------------------------------------------------
// units and rooms
// ---------------------------------------------------------------------------------------------------------------------

export const HABITABLE_FALLBACK: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
export const SLEEPING: ReadonlySet<RoomType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
export const KITCHEN: ReadonlySet<UnitNodeType> = new Set(['KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
export const CIRCULATION: ReadonlySet<UnitNodeType> = new Set(['DIELE', 'FLUR']);

/** Zimmerzahl from the unit type key ('3Zi' → 3). */
export function roomCount(unitType: UnitTypeKey): number {
  return Number.parseInt(unitType, 10);
}

/** All node types a room realises: its own type plus the template types of merged tags ('k+e' → KUECHE, ESSEN). */
export function roomTypes(unit: DetailedUnit, room: Room): Set<UnitNodeType> {
  const tt = templateTagTypes(unit.unitType);
  const out = new Set<UnitNodeType>([room.type]);
  for (const tag of [room.tag, ...room.mergedTags]) {
    for (const part of tag.split('+')) {
      const t = tt[part];
      if (t) out.add(t);
    }
  }
  return out;
}

export function roomHasType(unit: DetailedUnit, room: Room, types: ReadonlySet<UnitNodeType>): boolean {
  for (const t of roomTypes(unit, room)) if (types.has(t)) return true;
  return false;
}

export function unitHasType(unit: DetailedUnit, types: ReadonlySet<UnitNodeType>): boolean {
  return unit.rooms.some((r) => roomHasType(unit, r, types));
}

/**
 * Habitable room (Aufenthaltsraum): room flag from detailing, a habitable type, or a merged room that contains a
 * habitable template node (e.g. 'k+e' = Küche mit Essplatz).
 */
export function isHabitable(unit: DetailedUnit, room: Room): boolean {
  if (room.habitable || HABITABLE_FALLBACK.has(room.type)) return true;
  for (const t of roomTypes(unit, room)) if (HABITABLE_FALLBACK.has(t as RoomType)) return true;
  return false;
}

export function windowsOfRoom(unit: DetailedUnit, roomId: Id): Window[] {
  return unit.windows.filter((w) => w.roomId === roomId);
}

/** Rohbaumaß-Fläche in m². */
export function windowAreaM2(w: Window): number {
  return (w.roughWidth * w.roughHeight) / 1e6;
}

export function sortedUnits(ri: RuleInput): DetailedUnit[] {
  return [...ri.floor.units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function sortedRooms(unit: DetailedUnit): Room[] {
  return [...unit.rooms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Sum of the unit's WoFlV (rooms + Freisitz unless excluded). */
export function unitWoflv(unit: DetailedUnit, includeFreisitz = true): number {
  let a = 0;
  for (const r of unit.rooms) if (r.type !== 'SCHACHT' && r.type !== 'FREISITZ') a += r.areaWoFlV;
  if (!includeFreisitz) return a;
  // Freisitz objects of gen/detail; FREISITZ rooms only if no Freisitz object exists (no double counting)
  if (unit.freisitz.length) for (const f of unit.freisitz) a += f.areaWoFlV;
  else for (const r of unit.rooms) if (r.type === 'FREISITZ') a += r.areaWoFlV;
  return a;
}

// ---------------------------------------------------------------------------------------------------------------------
// access graph
// ---------------------------------------------------------------------------------------------------------------------

export interface UnitAccess {
  root: Id;
  nodes: Map<Id, { node: GraphNode; types: Set<UnitNodeType>; room?: Room }>;
  adj: Map<Id, Id[]>;
  edges: GraphEdge[];
}

/** Access graph of a unit: from ri.unitGraphs (graph/extract) or, if absent, derived from doors/openings. */
export function unitAccess(ri: RuleInput, unit: DetailedUnit): UnitAccess {
  const g: AccessGraph | undefined = ri.unitGraphs[unit.id]?.access;
  const roomById = new Map(unit.rooms.map((r) => [r.id, r]));
  const nodes: UnitAccess['nodes'] = new Map();
  let edges: GraphEdge[];
  let root: Id;
  if (g) {
    root = g.root;
    for (const n of g.nodes) {
      const room = n.roomId ? roomById.get(n.roomId) : roomById.get(n.id);
      const types = room ? roomTypes(unit, room) : new Set<UnitNodeType>([n.type as UnitNodeType]);
      nodes.set(n.id, room ? { node: n, types, room } : { node: n, types });
    }
    edges = g.edges.filter((e) => e.kind === 'door' || e.kind === 'open' || e.kind === 'entrance');
  } else {
    root = 'EXT';
    nodes.set(root, { node: { id: root, type: 'EXT', at: { x: 0, y: 0 } }, types: new Set<UnitNodeType>(['EXT']) });
    for (const r of unit.rooms) nodes.set(r.id, { node: { id: r.id, type: r.type, roomId: r.id, tag: r.tag, at: { x: 0, y: 0 } }, types: roomTypes(unit, r), room: r });
    for (const f of unit.freisitz) nodes.set(f.id, { node: { id: f.id, type: 'FREISITZ', at: { x: 0, y: 0 } }, types: new Set<UnitNodeType>(['FREISITZ']) });
    edges = [];
    for (const d of unit.doors) {
      if (d.kind === 'entrance') {
        const inside = d.between.find((x) => roomById.has(x));
        if (inside) edges.push({ id: d.id, a: root, b: inside, kind: 'entrance', doorId: d.id, path: [] });
      } else if (nodes.has(d.between[0]) && nodes.has(d.between[1])) {
        edges.push({ id: d.id, a: d.between[0], b: d.between[1], kind: 'door', doorId: d.id, path: [] });
      }
    }
    for (const o of unit.openings) {
      if (nodes.has(o.between[0]) && nodes.has(o.between[1])) edges.push({ id: o.id, a: o.between[0], b: o.between[1], kind: 'open', openingId: o.id, path: [] });
    }
  }
  const adj: Map<Id, Id[]> = new Map();
  for (const id of nodes.keys()) adj.set(id, []);
  for (const e of edges) {
    if (!nodes.has(e.a) || !nodes.has(e.b) || e.a === e.b) continue;
    (adj.get(e.a) as Id[]).push(e.b);
    (adj.get(e.b) as Id[]).push(e.a);
  }
  for (const [k, v] of adj) adj.set(k, [...new Set(v)].sort());
  return { root, nodes, adj, edges };
}

export function typesOf(acc: UnitAccess, id: Id): Set<UnitNodeType> {
  return acc.nodes.get(id)?.types ?? new Set();
}

export function hasAny(types: Set<UnitNodeType>, wanted: ReadonlySet<UnitNodeType>): boolean {
  for (const t of types) if (wanted.has(t)) return true;
  return false;
}

/** BFS distances from `from` (optionally only passing THROUGH nodes accepted by `via`). */
export function bfs(acc: UnitAccess, from: Id[], via?: (id: Id) => boolean): Map<Id, number> {
  const dist = new Map<Id, number>();
  const queue: Id[] = [];
  for (const f of [...from].sort()) if (acc.nodes.has(f) && !dist.has(f)) {
    dist.set(f, 0);
    queue.push(f);
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i] as Id;
    const d = dist.get(cur) as number;
    if (d > 0 && via && !via(cur)) continue; // reached, but may not be passed through
    for (const nb of acc.adj.get(cur) ?? []) {
      if (dist.has(nb)) continue;
      dist.set(nb, d + 1);
      queue.push(nb);
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------------------------------------------------
// building
// ---------------------------------------------------------------------------------------------------------------------

/** FFB of the highest storey with Aufenthaltsräume (mm). */
export function topFFL(ri: RuleInput): number {
  const b = ri.input.building;
  return b.topFloorFFL ?? Math.max(0, b.storeys - 1) * b.storeyHeight;
}

/** FFB of the generated storey (rescue-window sill height above ground). */
export function storeyFFL(ri: RuleInput): number {
  return ri.input.building.storeyFFL ?? ri.floor.storeyFFL ?? topFFL(ri);
}

export function unitsPerStorey(ri: RuleInput): number[] {
  return unitsPerStoreyOf(ri.input.building, ri.floor.units.length);
}

export function liftPresent(ri: RuleInput): boolean {
  return ri.floor.cores.some((c) => c.liftRect !== undefined);
}

export type Gk = PrecheckResult['gk'];

/**
 * Gebäudeklasse per law.gk (§ 2 Abs. 3 SächsBO / Art. 2 Abs. 3 BayBO). `freestanding` is unknown to the
 * generator ⇒ small buildings are classified GK2 (stricter than GK1).
 */
export function gebaeudeklasse(P: ProfileView, topFFLmm: number, unitsTotal: number, totalUnitAreaM2: number, maxUnitAreaM2: number): Gk {
  const h = topFFLmm / 1000;
  if (h > P.get('law.hochhausAbove')) return 'Hochhaus';
  const gk = P.get('law.gk') as Record<string, Record<string, number | boolean | null> | undefined>;
  // Zahl; ausdrücklich null = keine Grenze (RP § 2 Abs. 2 LBauO: GK 2 ohne Flächengrenze, GK 4 ohne 400 m²); fehlt = MBO-Wert
  const num = (o: Record<string, number | boolean | null> | undefined, k: string): number | undefined => (typeof o?.[k] === 'number' ? (o[k] as number) : o && k in o && o[k] === null ? Infinity : undefined);
  const g2 = gk['GK2'];
  if (h <= (num(g2, 'maxHeight') ?? 7) && unitsTotal <= (num(g2, 'maxUnits') ?? 2) && totalUnitAreaM2 <= (num(g2, 'maxTotalUnitAreaBGF') ?? 400)) return 'GK2';
  if (h <= (num(gk['GK3'], 'maxHeight') ?? 7)) return 'GK3';
  if (h <= (num(gk['GK4'], 'maxHeight') ?? 13) && maxUnitAreaM2 <= (num(gk['GK4'], 'maxAreaPerUnitBGF') ?? 400)) return 'GK4';
  return 'GK5';
}

export function gkNumber(gk: Gk): number {
  return gk === 'Hochhaus' ? 6 : Number(gk.slice(2));
}

/** Gebäudeklasse of the RuleInput (recomputed – double bookkeeping against the precheck). */
export function gkOf(ri: RuleInput, P: ProfileView): Gk {
  const units = unitsPerStorey(ri).reduce((a, b) => a + b, 0);
  const areas = ri.floor.units.map((u) => unitWoflv(u, false));
  const maxA = areas.length ? Math.max(...areas) : 0;
  const perFloor = areas.reduce((a, b) => a + b, 0);
  return gebaeudeklasse(P, topFFL(ri), units, perFloor * Math.max(1, ri.input.building.storeys), maxA);
}

/** "GK 3-5" style applicability string → true if gk is inside. Unknown format ⇒ true. */
export function gkApplies(spec: unknown, gk: Gk): boolean {
  if (typeof spec !== 'string') return true;
  const m = /GK\s*(\d)\s*-\s*(\d)/.exec(spec);
  if (!m) return true;
  const n = gkNumber(gk);
  return n >= Number(m[1]) && n <= Number(m[2]);
}

// ---------------------------------------------------------------------------------------------------------------------
// funding
// ---------------------------------------------------------------------------------------------------------------------

/** Funding cap (m² WoFlV) for rooms/persons – core/fundingCap (shared with gen/floor and score). null = no cap. */
export function fundingCapFor(caps: FundingCaps | null, rooms: number, persons: number): number | null {
  return fundingCap(caps, rooms, persons);
}

// ---------------------------------------------------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------------------------------------------------

/** L1 gap between two rects (0 if touching/overlapping). */
export function rectGap(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
  const dy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return dx + dy;
}

/** Length over which two rects face each other across a gap ≤ maxGap (wall in between), 0 otherwise. */
export function facingLength(a: Rect, b: Rect, maxGap: number): number {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const gx = Math.max(b.x0 - a.x1, a.x0 - b.x1);
  const gy = Math.max(b.y0 - a.y1, a.y0 - b.y1);
  if (oy > 0 && gx >= 0 && gx <= maxGap) return oy;
  if (ox > 0 && gy >= 0 && gy <= maxGap) return ox;
  return 0;
}

export function bboxOfRects(rs: Rect[]): Rect | null {
  if (!rs.length) return null;
  return {
    x0: Math.min(...rs.map((r) => r.x0)), y0: Math.min(...rs.map((r) => r.y0)),
    x1: Math.max(...rs.map((r) => r.x1)), y1: Math.max(...rs.map((r) => r.y1)),
  };
}

export function largestRect(rs: Rect[]): Rect | null {
  let best: Rect | null = null;
  let bestA = -1;
  for (const r of rs) {
    const a = (r.x1 - r.x0) * (r.y1 - r.y0);
    if (a > bestA) {
      best = r;
      bestA = a;
    }
  }
  return best;
}

/** true if a w×d rectangle (mm) fits into W×D in either orientation. */
export function fits(W: number, D: number, w: number, d: number): boolean {
  return (W >= w && D >= d) || (W >= d && D >= w);
}

/** net clear dimensions of a room's largest axis rect (axis minus one inner wall thickness). */
export function netDims(room: Room, innerWall: number): [number, number] {
  const r = largestRect(room.axisRects);
  if (!r) return [0, 0];
  return [r.x1 - r.x0 - innerWall, r.y1 - r.y0 - innerWall];
}

export function innerWallMm(P: ProfileView): number {
  const w = P.tryGet('design.walls');
  return w ? mm(w.inner) : 100;
}

export type RescueWindow = ParamValueMap['law.rescueWindow'];
