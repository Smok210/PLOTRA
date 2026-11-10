/**
 * Floor access graph (Geschoss-Erschließungsgraph, architektur-generator §5.1, A-03) and escape distances.
 *
 *  - floorGraphTemplate: abstract typology contract of a skeleton (star of degree k per core; Laubengang: a
 *    path of gallery nodes along which the units hang). No geometry: positions (0,0), no lengths.
 *  - buildFloorGraph: rebuilt from the detailed floor: OUTSIDE – STAIR (– LIFT) – LANDING/GALLERY/CORRIDOR –
 *    UNIT, with walking lengths in mm. A landing lies inside the stairwell (length 0 to the unit door); on a
 *    gallery/corridor the length is the L1 walk from the unit door to the nearest core it reaches.
 *  - escapeDistances: per unit the farthest habitable room: max L1 inside the room to its door + Dijkstra over
 *    door/opening points to the unit entrance + the floor graph walk to the stairwell (law.escape.maxDistance
 *    is checked by rules/; this module only measures).
 */
import { cmpStr, makeId } from '@/core';
import type {
  CirculationSpace, CoreLayout, DetailedFloor, DetailedUnit, Door, EscapeMeasurement, FloorGraph, GraphEdge, GraphNode,
  Id, Rect, Room, Typology, Vec2,
} from '@/model';
import { labelPoint } from './extract';

const ORIGIN: Vec2 = { x: 0, y: 0 };
export const OUTSIDE_ID = 'OUTSIDE';
export const stairNodeId = (coreId: Id): Id => `STAIR:${coreId}`;
export const liftNodeId = (coreId: Id): Id => `LIFT:${coreId}`;

// ---------------------------------------------------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Abstract floor graph of a typology: per core OUTSIDE–STAIR–LANDING–UNIT_i (star of degree slotsPerCore), or
 * with `galleryPath` STAIR–GALLERY_1–…–GALLERY_n with UNIT_i at GALLERY_i (Laubengang).
 */
export function floorGraphTemplate(typology: Typology, coreIds: Id[], slotsPerCore: Record<Id, number>, galleryPath: boolean): FloorGraph {
  const nodes: GraphNode[] = [{ id: OUTSIDE_ID, type: 'OUTSIDE', label_de: 'Außen', at: { ...ORIGIN } }];
  const edges: GraphEdge[] = [];
  const coreDegrees: Record<Id, number> = {};
  const edge = (a: Id, b: Id, kind: GraphEdge['kind']) => edges.push({ id: makeId('fe', a, b), a, b, kind, path: [] });
  for (const c of [...coreIds].sort(cmpStr)) {
    const n = Math.max(0, Math.floor(slotsPerCore[c] ?? 0));
    coreDegrees[c] = n;
    const stair = stairNodeId(c);
    nodes.push({ id: stair, type: 'STAIR', label_de: 'Treppenraum', at: { ...ORIGIN } });
    edge(OUTSIDE_ID, stair, 'door');
    if (galleryPath) {
      let prev = stair;
      for (let i = 0; i < n; i++) {
        const g = `GALLERY:${c}:${i}`;
        const u = `UNIT:${c}:${i}`;
        nodes.push({ id: g, type: 'GALLERY', label_de: 'Laubengang', at: { ...ORIGIN } });
        nodes.push({ id: u, type: 'UNIT', label_de: `Wohnung ${i + 1}`, at: { ...ORIGIN } });
        edge(prev, g, 'open');
        edge(g, u, 'entrance');
        prev = g;
      }
    } else {
      const l = `LANDING:${c}`;
      nodes.push({ id: l, type: 'LANDING', label_de: 'Podest', at: { ...ORIGIN } });
      edge(stair, l, 'open');
      for (let i = 0; i < n; i++) {
        const u = `UNIT:${c}:${i}`;
        nodes.push({ id: u, type: 'UNIT', label_de: `Wohnung ${i + 1}`, at: { ...ORIGIN } });
        edge(l, u, 'entrance');
      }
    }
  }
  nodes.sort((a, b) => cmpStr(a.id, b.id));
  edges.sort((a, b) => cmpStr(a.id, b.id));
  return { nodes, edges, typology, coreDegrees };
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------------------------------

function l1(a: Vec2, b: Vec2): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Nearest point of a rect to p (p itself if inside). */
function nearestOnRect(r: Rect, p: Vec2): Vec2 {
  return { x: Math.min(Math.max(p.x, r.x0), r.x1), y: Math.min(Math.max(p.y, r.y0), r.y1) };
}

function rectCentre(r: Rect): Vec2 {
  return { x: Math.round((r.x0 + r.x1) / 2), y: Math.round((r.y0 + r.y1) / 2) };
}

function touchesOrOverlaps(a: Rect, b: Rect): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

function entranceOf(u: DetailedUnit): Door | undefined {
  return u.doors.find((d) => d.id === u.entranceDoorId) ?? [...u.doors].filter((d) => d.kind === 'entrance').sort((a, b) => cmpStr(a.id, b.id))[0];
}

function coreRectOf(c: CoreLayout): Rect {
  return c.placement.rect;
}

/** Circulation space a unit entrance opens to: named in Door.between, else nearest by L1. */
function circulationOf(floor: DetailedFloor, door: Door): CirculationSpace | undefined {
  const circ = [...floor.circulation].sort((a, b) => cmpStr(a.id, b.id));
  const named = circ.find((c) => door.between.includes(c.id));
  if (named) return named;
  let best: CirculationSpace | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of circ) {
    const d = l1(door.center, nearestOnRect(c.rect, door.center));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** Cores reached from a circulation space: its own core plus every core whose footprint touches it. */
function coresOf(floor: DetailedFloor, c: CirculationSpace): CoreLayout[] {
  return [...floor.cores]
    .filter((k) => k.id === c.coreId || touchesOrOverlaps(coreRectOf(k), c.rect))
    .sort((a, b) => cmpStr(a.id, b.id));
}

// ---------------------------------------------------------------------------------------------------------------------
// Floor graph from geometry
// ---------------------------------------------------------------------------------------------------------------------

function typologyOf(floor: DetailedFloor, degrees: Record<Id, number>): Typology | 'mixed' {
  if (floor.circulation.some((c) => c.kind === 'GALLERY')) return 'Laubengang';
  if (floor.circulation.some((c) => c.kind === 'CORRIDOR')) return 'Mittelgang';
  const kinds = new Set<Typology>();
  for (const c of floor.cores) {
    const k = degrees[c.id] ?? 0;
    if (k <= 1) kinds.add('Einspaenner');
    else if (k === 2) kinds.add('Zweispaenner');
    else if (k === 3) kinds.add('Dreispaenner');
    else kinds.add(c.placement.position === 'centre' ? 'Punkthaus' : 'Vierspaenner');
  }
  if (kinds.size === 1) return [...kinds][0] as Typology;
  return kinds.size === 0 ? 'Einspaenner' : 'mixed';
}

/** Recomputes the floor access graph with walking lengths (mm) from the detailed floor. */
export function buildFloorGraph(floor: DetailedFloor): FloorGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const at = new Map<Id, Vec2>();
  const addNode = (n: GraphNode) => {
    nodes.push(n);
    at.set(n.id, n.at);
  };
  const addEdge = (a: Id, b: Id, kind: GraphEdge['kind'], length: number, path?: Vec2[]) =>
    edges.push({ id: makeId('fe', a, b), a, b, kind, length: Math.max(0, Math.round(length)), path: path ?? [at.get(a) as Vec2, at.get(b) as Vec2] });

  const cores = [...floor.cores].sort((a, b) => cmpStr(a.id, b.id));
  const firstStair = cores.find((c) => c.placement.baustein.kind !== 'liftOutside');
  const outsideAt = firstStair ? rectCentre(firstStair.stairRect) : { ...ORIGIN };
  addNode({ id: OUTSIDE_ID, type: 'OUTSIDE', label_de: 'Außen', at: outsideAt });
  // RFC 024: a lift tower without stair ('liftOutside') is no escape route – no STAIR node
  const hasStair = (c: CoreLayout) => c.placement.baustein.kind !== 'liftOutside';
  for (const c of cores) {
    if (hasStair(c)) {
      addNode({ id: stairNodeId(c.id), type: 'STAIR', label_de: 'Treppenraum', at: rectCentre(c.stairRect) });
      addEdge(OUTSIDE_ID, stairNodeId(c.id), 'door', 0);
    }
    if (c.liftRect) addNode({ id: liftNodeId(c.id), type: 'LIFT', label_de: 'Aufzug', at: rectCentre(c.liftRect) });
  }
  const circ = [...floor.circulation].sort((a, b) => cmpStr(a.id, b.id));
  for (const s of circ) {
    const label = s.kind === 'GALLERY' ? 'Laubengang' : s.kind === 'CORRIDOR' ? 'Flur' : 'Podest';
    addNode({ id: s.id, type: s.kind, label_de: label, at: rectCentre(s.rect) });
    for (const c of coresOf(floor, s)) {
      // landing inside the stairwell: 0; gallery/corridor: reaches the stairwell at the core footprint
      if (hasStair(c)) addEdge(stairNodeId(c.id), s.id, 'open', 0);
      if (c.liftRect) addEdge(liftNodeId(c.id), s.id, 'door', l1(rectCentre(c.liftRect), nearestOnRect(s.rect, rectCentre(c.liftRect))));
    }
  }
  const coreDegrees: Record<Id, number> = {};
  for (const c of cores) coreDegrees[c.id] = 0;
  const units = [...floor.units].sort((a, b) => cmpStr(a.id, b.id));
  units.forEach((u, i) => {
    const door = entranceOf(u);
    const uAt = door ? { ...door.center } : labelPoint(u.rooms.flatMap((r) => r.axisRects));
    addNode({ id: u.id, type: 'UNIT', label_de: `Wohnung ${i + 1}`, at: uAt });
    const s = door ? circulationOf(floor, door) : undefined;
    if (s) {
      const reach = coresOf(floor, s);
      let len = 0;
      let target: Vec2 | undefined;
      // RFC 024: the walk ends at a stair (a lift tower without stair is no escape route)
      const stairsReached = reach.filter(hasStair);
      if (s.kind !== 'LANDING' && stairsReached.length) {
        len = Number.POSITIVE_INFINITY;
        for (const c of stairsReached) {
          const p = nearestOnRect(coreRectOf(c), uAt);
          const d = l1(uAt, p);
          if (d < len) {
            len = d;
            target = p;
          }
        }
      }
      addEdge(u.id, s.id, 'entrance', len, target ? [uAt, target] : [uAt, at.get(s.id) as Vec2]);
      for (const c of reach) coreDegrees[c.id] = (coreDegrees[c.id] ?? 0) + 1;
    } else if (cores.length) {
      // no circulation space modelled: connect to the nearest stairwell directly
      let best = cores[0] as CoreLayout;
      let bestD = Number.POSITIVE_INFINITY;
      for (const c of cores) {
        const d = l1(uAt, nearestOnRect(coreRectOf(c), uAt));
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      addEdge(u.id, stairNodeId(best.id), 'entrance', bestD, [uAt, nearestOnRect(coreRectOf(best), uAt)]);
      coreDegrees[best.id] = (coreDegrees[best.id] ?? 0) + 1;
    }
  });
  nodes.sort((a, b) => cmpStr(a.id, b.id));
  edges.sort((a, b) => cmpStr(a.id, b.id));
  return { nodes, edges, typology: typologyOf(floor, coreDegrees), coreDegrees };
}

// ---------------------------------------------------------------------------------------------------------------------
// Escape distances
// ---------------------------------------------------------------------------------------------------------------------

interface Passage {
  id: Id;
  at: Vec2;
  rooms: Id[];
  entrance: boolean;
}

/** Simple deterministic Dijkstra on a small dense graph (n ≤ ~40). */
function dijkstra(n: number, w: (i: number, j: number) => number, sources: number[]): { dist: number[]; prev: number[] } {
  const dist = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  for (const s of sources) dist[s] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || (dist[i] as number) < (dist[u] as number))) u = i;
    if (u < 0 || !Number.isFinite(dist[u] as number)) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const c = w(u, v);
      if (!Number.isFinite(c)) continue;
      const nd = (dist[u] as number) + c;
      if (nd < (dist[v] as number)) {
        dist[v] = nd;
        prev[v] = u;
      }
    }
  }
  return { dist, prev };
}

function roomVertices(r: Room): Vec2[] {
  if (r.polygonNet?.outer?.length) return r.polygonNet.outer;
  return r.axisRects.flatMap((q) => [
    { x: q.x0, y: q.y0 }, { x: q.x1, y: q.y0 }, { x: q.x1, y: q.y1 }, { x: q.x0, y: q.y1 },
  ]);
}

/** Farthest room vertex from p under L1 (the L1-farthest point of a rectilinear room is a vertex). */
function farthest(r: Room, p: Vec2): { pt: Vec2; d: number } {
  let best = { pt: p, d: 0 };
  for (const v of roomVertices(r)) {
    const d = l1(v, p);
    if (d > best.d || (d === best.d && (v.x < best.pt.x || (v.x === best.pt.x && v.y < best.pt.y)))) best = { pt: v, d };
  }
  return best;
}

/** Floor part: Dijkstra over floor graph lengths from the unit node to the nearest STAIR node. */
function floorWalk(fg: FloorGraph, unitId: Id): { len: number; path: Vec2[] } {
  const ids = fg.nodes.map((n) => n.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const w = new Map<string, { len: number; path: Vec2[] }>();
  for (const e of fg.edges) {
    const len = e.length ?? 0;
    for (const [a, b, p] of [[e.a, e.b, e.path], [e.b, e.a, [...e.path].reverse()]] as const) {
      const k = `${idx.get(a)}|${idx.get(b)}`;
      const cur = w.get(k);
      if (!cur || len < cur.len) w.set(k, { len, path: p as Vec2[] });
    }
  }
  const src = idx.get(unitId);
  if (src === undefined) return { len: 0, path: [] };
  const { dist, prev } = dijkstra(n, (i, j) => w.get(`${i}|${j}`)?.len ?? Number.POSITIVE_INFINITY, [src]);
  let best = -1;
  for (let i = 0; i < n; i++) {
    if (fg.nodes[i]?.type !== 'STAIR') continue;
    if (best < 0 || (dist[i] as number) < (dist[best] as number)) best = i;
  }
  if (best < 0 || !Number.isFinite(dist[best] as number)) return { len: 0, path: [] };
  const chain: number[] = [];
  for (let v = best; v >= 0; v = prev[v] as number) chain.unshift(v);
  const path: Vec2[] = [];
  for (let i = 0; i + 1 < chain.length; i++) {
    const seg = w.get(`${chain[i]}|${chain[i + 1]}`);
    if (seg && seg.len > 0) path.push(...seg.path);
  }
  return { len: dist[best] as number, path };
}

/**
 * Escape distance per unit: farthest habitable room (max over rooms of [max L1 in the room to its passage +
 * walk over door/opening points to the entrance]) plus the floor walk to the stairwell. Units without a
 * reachable habitable room are omitted. Sorted by unit id.
 */
export function escapeDistances(floor: DetailedFloor, floorGraph: FloorGraph): EscapeMeasurement[] {
  const out: EscapeMeasurement[] = [];
  for (const u of [...floor.units].sort((a, b) => cmpStr(a.id, b.id))) {
    const roomIds = new Set(u.rooms.map((r) => r.id));
    const entrance = entranceOf(u);
    if (!entrance) continue;
    const passages: Passage[] = [];
    for (const d of [...u.doors].sort((a, b) => cmpStr(a.id, b.id))) {
      if (d.kind === 'freisitz') continue;
      const rooms = d.between.filter((x) => roomIds.has(x));
      if (!rooms.length) continue;
      passages.push({ id: d.id, at: d.center, rooms, entrance: d.id === entrance.id });
    }
    for (const o of [...u.openings].sort((a, b) => cmpStr(a.id, b.id))) {
      const rooms = o.between.filter((x) => roomIds.has(x));
      if (!rooms.length) continue;
      passages.push({ id: o.id, at: { x: Math.round((o.seg.a.x + o.seg.b.x) / 2), y: Math.round((o.seg.a.y + o.seg.b.y) / 2) }, rooms, entrance: false });
    }
    const srcs = passages.map((p, i) => (p.entrance ? i : -1)).filter((i) => i >= 0);
    if (!srcs.length) continue;
    const share = (i: number, j: number) => {
      const a = passages[i] as Passage;
      const b = passages[j] as Passage;
      return a.rooms.some((r) => b.rooms.includes(r));
    };
    const { dist, prev } = dijkstra(passages.length, (i, j) => (share(i, j) ? l1((passages[i] as Passage).at, (passages[j] as Passage).at) : Number.POSITIVE_INFINITY), srcs);
    const walk = floorWalk(floorGraph, u.id);
    let best: EscapeMeasurement | null = null;
    for (const r of [...u.rooms].sort((a, b) => cmpStr(a.id, b.id))) {
      if (!r.habitable) continue;
      let rb: { d: number; pt: Vec2; p: number } | null = null;
      passages.forEach((p, i) => {
        if (!p.rooms.includes(r.id) || !Number.isFinite(dist[i] as number)) return;
        const f = farthest(r, p.at);
        const d = f.d + (dist[i] as number);
        if (!rb || d < rb.d) rb = { d, pt: f.pt, p: i };
      });
      if (!rb) continue;
      const found = rb as { d: number; pt: Vec2; p: number };
      const total = Math.round(found.d + walk.len);
      if (best && total <= best.distance) continue;
      const path: Vec2[] = [{ ...found.pt }];
      for (let v = found.p; v >= 0; v = prev[v] as number) path.push({ ...(passages[v] as Passage).at });
      for (const p of walk.path) {
        const last = path[path.length - 1] as Vec2;
        if (last.x !== p.x || last.y !== p.y) path.push({ ...p });
      }
      best = { unitId: u.id, roomId: r.id, distance: total, path };
    }
    if (best) out.push(best);
  }
  return out;
}
