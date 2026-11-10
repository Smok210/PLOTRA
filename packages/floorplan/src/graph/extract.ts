/**
 * Graph extraction from detailed geometry (architektur-generator §4.15, S16; §5.2, §5.4).
 *
 *  - Access graph: nodes EXT (root, at the entrance door), rooms, Freisitz; edges from the real doors
 *    (entrance / interior / freisitz) and openings. Endpoints come from Door.between / Opening.between; when an
 *    id cannot be resolved the template tags of `accessEdge` are used.
 *  - Adjacency graph: rooms, Freisitz, SCHACHT and FACADE nodes; room–room edges for a shared wall
 *    ≥ design.adjacencyMinSharedWall (C-01, 0,90 m), room–shaft for any contact, room–facade per facade edge.
 *  - attachUnitGraphs: extraction + space syntax + fidelity + topology hash per unit. The fidelity invariant
 *    (realised ≡ certified on hard edges) is asserted: a violation is a programming error (InvariantError).
 */
import { InvariantError, cmpStr, makeId } from '@/core';
import { areaMm2, sharedLength } from '@/geom';
import type {
  AccessGraph, AdjacencyGraph, DetailedFloor, DetailedUnit, Door, GraphEdge, GraphNode, Id, ProfileView, Rect, Room,
  UnitGraphs, UnitNodeType, Vec2,
} from '@/model';
import { instanceWlHash } from './canon';
import { accessGraphToInstance } from './certify';
import { graphFidelity } from './fidelity';
import { spaceSyntax } from './syntax';

/** Default minimum shared wall for an adjacency edge (rules.json dimensions, C-01) when the profile lacks it. */
const DEFAULT_MIN_SHARED_WALL = 900;
/** Max distance between a room's axis rect side and a facade wall axis to count as facade contact. */
const FACADE_TOLERANCE = 1000;

export const EXT_NODE_ID = 'EXT';

/** Label point of a set of rects: area centroid, or the centre of the largest rect if the centroid is outside. */
export function labelPoint(rs: readonly Rect[]): Vec2 {
  if (!rs.length) return { x: 0, y: 0 };
  let a = 0;
  let x = 0;
  let y = 0;
  for (const r of rs) {
    const ar = areaMm2(r);
    a += ar;
    x += ((r.x0 + r.x1) / 2) * ar;
    y += ((r.y0 + r.y1) / 2) * ar;
  }
  const c = a > 0 ? { x: Math.round(x / a), y: Math.round(y / a) } : { x: rs[0]!.x0, y: rs[0]!.y0 };
  const inside = rs.some((r) => c.x >= r.x0 && c.x <= r.x1 && c.y >= r.y0 && c.y <= r.y1);
  if (inside) return c;
  const big = [...rs].sort((p, q) => areaMm2(q) - areaMm2(p) || p.y0 - q.y0 || p.x0 - q.x0)[0] as Rect;
  return { x: Math.round((big.x0 + big.x1) / 2), y: Math.round((big.y0 + big.y1) / 2) };
}

function minSharedWall(P: ProfileView): number {
  const v = P.tryGet('design.adjacencyMinSharedWall');
  return typeof v === 'number' ? Math.round(v * 1000) : DEFAULT_MIN_SHARED_WALL;
}

function mid(a: Vec2, b: Vec2): Vec2 {
  return { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
}

/** Facade contact length of a room's axis rects with a facade edge (axis-parallel facades only). */
function facadeContact(rects: readonly Rect[], seg: { a: Vec2; b: Vec2 }): number {
  let len = 0;
  if (seg.a.y === seg.b.y) {
    const Y = seg.a.y;
    const lo = Math.min(seg.a.x, seg.b.x);
    const hi = Math.max(seg.a.x, seg.b.x);
    for (const r of rects) {
      if (Math.min(Math.abs(r.y0 - Y), Math.abs(r.y1 - Y)) > FACADE_TOLERANCE) continue;
      len += Math.max(0, Math.min(hi, r.x1) - Math.max(lo, r.x0));
    }
  } else if (seg.a.x === seg.b.x) {
    const X = seg.a.x;
    const lo = Math.min(seg.a.y, seg.b.y);
    const hi = Math.max(seg.a.y, seg.b.y);
    for (const r of rects) {
      if (Math.min(Math.abs(r.x0 - X), Math.abs(r.x1 - X)) > FACADE_TOLERANCE) continue;
      len += Math.max(0, Math.min(hi, r.y1) - Math.max(lo, r.y0));
    }
  }
  return len;
}

/** Projected overlap of two rects across a gap (Freisitz in front of a room). */
function projectedOverlap(a: Rect, b: Rect): number {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return Math.max(0, Math.max(ox, oy));
}

/** Access graph and adjacency graph of one unit from its detailed geometry. */
export function extractUnitGraphs(u: DetailedUnit, floor: DetailedFloor, P: ProfileView): { access: AccessGraph; adjacency: AdjacencyGraph } {
  const rooms = [...u.rooms].sort((a, b) => cmpStr(a.id, b.id));
  const roomById = new Map<Id, Room>(rooms.map((r) => [r.id, r]));
  const roomByTag = new Map<string, Room>();
  for (const r of rooms) if (!roomByTag.has(r.tag)) roomByTag.set(r.tag, r);
  const at = new Map<Id, Vec2>();
  for (const r of rooms) at.set(r.id, labelPoint(r.axisRects));

  // Freisitz tags: door accessEdge → certified instance FREISITZ nodes → 'f'
  const cert = floor.instanceByUnit[u.id];
  const certFs = (cert?.nodes ?? []).filter((n) => n.type === 'FREISITZ').map((n) => n.id).sort(cmpStr);
  const fsList = [...u.freisitz].sort((a, b) => cmpStr(a.id, b.id));
  const fsById = new Map(fsList.map((f) => [f.id, f]));
  const fsTag = new Map<Id, string>();
  fsList.forEach((fs, i) => {
    const door = u.doors.find((d) => d.kind === 'freisitz' && d.between.includes(fs.id) && d.accessEdge);
    let tag: string | undefined;
    if (door?.accessEdge) {
      const room = roomById.get(door.between.find((x) => x !== fs.id) ?? '');
      tag = door.accessEdge.a === room?.tag ? door.accessEdge.b : door.accessEdge.b === room?.tag ? door.accessEdge.a : undefined;
    }
    fsTag.set(fs.id, tag ?? certFs[i] ?? (i === 0 ? 'f' : `f${i + 1}`));
    at.set(fs.id, labelPoint([fs.rect]));
  });

  const entrance = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
  const extAt: Vec2 = entrance ? { ...entrance.center } : { ...(u.polygon.outer[0] ?? { x: 0, y: 0 }) };
  at.set(EXT_NODE_ID, extAt);

  const extNode: GraphNode = { id: EXT_NODE_ID, type: 'EXT', tag: 'ext', label_de: 'Erschließung', zone: 'circulation', at: extAt };
  const nodes: GraphNode[] = [
    extNode,
    ...rooms.map((r): GraphNode => ({
      id: r.id, type: r.type, roomId: r.id, tag: r.tag, label_de: r.label_de, area: r.areaNet, zone: r.zone, at: at.get(r.id) as Vec2,
    })),
    ...fsList.map((fs): GraphNode => ({
      id: fs.id, type: 'FREISITZ', tag: fsTag.get(fs.id) as string, label_de: fs.kind === 'loggia' ? (fs.openSides.length >= 2 ? 'Eckloggia' : 'Loggia') : 'Balkon', area: fs.areaWoFlV, zone: 'outdoor', at: at.get(fs.id) as Vec2,
    })),
  ].sort((a, b) => cmpStr(a.id, b.id));

  const roomOfTag = (tag: string | undefined) => (tag === undefined ? undefined : roomByTag.get(tag)?.id);
  const resolveRoom = (d: Door, exclude?: Id): Id | undefined => {
    const r = d.between.find((x) => x !== exclude && roomById.has(x));
    return r;
  };
  const edges: GraphEdge[] = [];
  const addEdge = (id: Id, a: Id, b: Id, kind: GraphEdge['kind'], via: Vec2, extra: Partial<GraphEdge>) => {
    edges.push({ id, a, b, kind, path: [at.get(a) as Vec2, { ...via }, at.get(b) as Vec2], ...extra });
  };
  for (const d of [...u.doors].sort((x, y) => cmpStr(x.id, y.id))) {
    const id = makeId('ge', u.id, d.id);
    const extra: Partial<GraphEdge> = { doorId: d.id };
    if (d.wallId) extra.wallId = d.wallId;
    if (d.kind === 'entrance') {
      let r = resolveRoom(d);
      if (!r && d.accessEdge) r = roomOfTag(d.accessEdge.a === 'ext' || d.accessEdge.a === 'EXT' ? d.accessEdge.b : d.accessEdge.a);
      if (r) addEdge(id, EXT_NODE_ID, r, 'entrance', d.center, extra);
    } else if (d.kind === 'freisitz') {
      const fsId = d.between.find((x) => fsById.has(x));
      const r = resolveRoom(d) ?? (fsId ? fsById.get(fsId)?.attachedRoomId : undefined);
      const fs = fsId ?? fsList.find((f) => f.attachedRoomId === r)?.id;
      if (r && fs && roomById.has(r)) addEdge(id, r, fs, 'door', d.center, extra);
    } else {
      let a = d.between[0] !== undefined && roomById.has(d.between[0]) ? d.between[0] : undefined;
      let b = d.between[1] !== undefined && roomById.has(d.between[1]) ? d.between[1] : undefined;
      if ((!a || !b) && d.accessEdge) {
        a = a ?? roomOfTag(d.accessEdge.a);
        b = b ?? roomOfTag(d.accessEdge.b);
      }
      if (a && b && a !== b) addEdge(id, a, b, 'door', d.center, extra);
    }
  }
  for (const o of [...u.openings].sort((x, y) => cmpStr(x.id, y.id))) {
    let a = roomById.has(o.between[0]) ? o.between[0] : undefined;
    let b = roomById.has(o.between[1]) ? o.between[1] : undefined;
    if ((!a || !b) && o.accessEdge) {
      a = a ?? roomOfTag(o.accessEdge.a);
      b = b ?? roomOfTag(o.accessEdge.b);
    }
    if (!a || !b || a === b) continue;
    const extra: Partial<GraphEdge> = { openingId: o.id };
    if (o.wallId) extra.wallId = o.wallId;
    addEdge(makeId('ge', u.id, o.id), a, b, 'open', mid(o.seg.a, o.seg.b), extra);
  }
  edges.sort((x, y) => cmpStr(x.id, y.id));
  const access: AccessGraph = { nodes, edges, root: EXT_NODE_ID };

  // ---------- adjacency ----------
  const minShared = minSharedWall(P);
  const adjNodes: GraphNode[] = nodes.filter((n) => n.id !== EXT_NODE_ID).map((n) => ({ ...n, at: { ...n.at } }));
  const adjEdges: GraphEdge[] = [];
  const wallBetween = (a: Id, b: Id) =>
    [...u.walls].filter((w) => w.sides.includes(a) && w.sides.includes(b)).sort((x, y) => cmpStr(x.id, y.id))[0]?.id;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const ra = rooms[i] as Room;
      const rb = rooms[j] as Room;
      let len = 0;
      for (const x of ra.axisRects) for (const y of rb.axisRects) len += sharedLength(x, y);
      if (len < minShared) continue;
      const e: GraphEdge = { id: makeId('adj', u.id, ra.tag, rb.tag), a: ra.id, b: rb.id, kind: 'adj', sharedWall: len, path: [at.get(ra.id) as Vec2, at.get(rb.id) as Vec2] };
      const w = wallBetween(ra.id, rb.id);
      if (w) e.wallId = w;
      adjEdges.push(e);
    }
  }
  const shaftIds = new Set(u.shaftIds);
  for (const s of [...floor.shafts].sort((a, b) => cmpStr(a.id, b.id))) {
    const touching = rooms.filter((r) => r.axisRects.some((x) => sharedLength(x, s.rect) > 0));
    if (!shaftIds.has(s.id) && !touching.length) continue;
    const sid = `SCHACHT:${s.id}`;
    const sat = { x: Math.round((s.rect.x0 + s.rect.x1) / 2), y: Math.round((s.rect.y0 + s.rect.y1) / 2) };
    adjNodes.push({ id: sid, type: 'SCHACHT', label_de: 'Schacht', zone: 'core', at: sat });
    for (const r of touching) {
      let len = 0;
      for (const x of r.axisRects) len += sharedLength(x, s.rect);
      adjEdges.push({ id: makeId('adj', u.id, r.tag, s.id), a: r.id, b: sid, kind: 'adj', sharedWall: len, path: [at.get(r.id) as Vec2, sat] });
    }
  }
  const facades = [...floor.facades].sort((a, b) => cmpStr(a.id, b.id));
  for (const f of facades) {
    const touching = rooms.filter((r) => r.facadeIds.includes(f.id));
    if (!touching.length) continue;
    const fid = `FAC:${f.id}`;
    const fat = mid(f.seg.a, f.seg.b);
    adjNodes.push({ id: fid, type: 'FACADE', label_de: 'Fassade', at: fat });
    for (const r of touching) {
      let len = facadeContact(r.axisRects, f.seg);
      if (len <= 0) len = Math.round(r.facadeLength / Math.max(1, r.facadeIds.length));
      adjEdges.push({ id: makeId('fac', u.id, r.tag, f.id), a: r.id, b: fid, kind: 'facade', sharedWall: len, path: [at.get(r.id) as Vec2, fat] });
    }
  }
  for (const fs of fsList) {
    const r = roomById.get(fs.attachedRoomId);
    if (!r) continue;
    let len = 0;
    for (const x of r.axisRects) len = Math.max(len, projectedOverlap(x, fs.rect));
    adjEdges.push({ id: makeId('adj', u.id, r.tag, fs.id), a: r.id, b: fs.id, kind: 'adj', sharedWall: len, path: [at.get(r.id) as Vec2, at.get(fs.id) as Vec2] });
  }
  adjNodes.sort((a, b) => cmpStr(a.id, b.id));
  adjEdges.sort((a, b) => cmpStr(a.id, b.id));
  return { access, adjacency: { nodes: adjNodes, edges: adjEdges } };
}

/** Topology hash (WL) of a realised access graph – equals the instance wlHash when realised ≅ certified. */
export function topologyHashOf(access: AccessGraph, unitType: DetailedUnit['unitType']): string {
  return instanceWlHash(accessGraphToInstance(access, unitType));
}

/**
 * Graphs of every unit of a floor: extraction, space syntax, fidelity against `floor.instanceByUnit`, topology
 * hash. Throws InvariantError when a unit has no certified instance or its realised graph differs from it on
 * hard edges (architektur-generator §4.15: GED = 0 is an invariant, not a finding).
 */
export function attachUnitGraphs(floor: DetailedFloor, P: ProfileView): Record<Id, UnitGraphs> {
  const out: Record<Id, UnitGraphs> = {};
  for (const u of [...floor.units].sort((a, b) => cmpStr(a.id, b.id))) {
    const { access, adjacency } = extractUnitGraphs(u, floor, P);
    const cert = floor.instanceByUnit[u.id];
    if (!cert) throw new InvariantError(`Wohnung ${u.id}: keine zertifizierte Instanz (instanceByUnit)`);
    const syntax = spaceSyntax(
      access.nodes.map((n) => ({ id: n.id, type: n.type as UnitNodeType, ...(n.zone ? { zone: n.zone } : {}) })),
      access.edges,
      access.root,
    );
    const fidelity = graphFidelity(cert, access);
    if (!fidelity.equalToCertified) {
      throw new InvariantError(
        `Wohnung ${u.id}: realisierter Zugangsgraph weicht von Instanz ${cert.id} ab (fehlt: ${fidelity.missingEdges.join(', ') || '–'}; zusätzlich: ${fidelity.extraEdges.join(', ') || '–'})`,
      );
    }
    out[u.id] = { access, adjacency, syntax, fidelity, certifiedInstanceId: cert.id, topologyHash: topologyHashOf(access, u.unitType) };
  }
  return out;
}
