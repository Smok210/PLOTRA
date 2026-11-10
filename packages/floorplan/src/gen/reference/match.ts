/**
 * RFC 014 U4 § 6.1 step 2 (DE normalisation) – maps the rooms of an adapted reference unit onto a CERTIFIED access-
 * graph instance of the slot's unit type (the pipeline demands GED = 0 between the realised and the certified graph):
 * every instance room gets a reference room of a compatible type (seed), the remaining reference rooms are absorbed
 * by an adjacent instance room (kitchen into a Wohnküche, a second Flur into the Diele, a closet into the Diele, a
 * second WC into the bath …). Doors and openings are re-derived from the instance (its access edges), not copied –
 * the reference doors only rank the instances (agreement). Feasibility is checked on the cell grid (shared walls
 * for doors/openings, contact with the entry for the unit door); the final word has the exact evaluation in
 * gen/unit (deriveFixedLayout).
 */
import type { CertifiedInstance, Mm, RoomType } from '@/model';
import type { Grouped } from './adapt';
import { contacts, pairKey } from './adapt';

export type RoomClass = 'L' | 'K' | 'E' | 'N' | 'C' | 'W' | 'S';

export function classOf(t: RoomType | null): RoomClass | null {
  switch (t) {
    case 'WOHNEN':
    case 'WOHNKUECHE':
      return 'L';
    case 'KUECHE':
    case 'KOCHNISCHE':
      return 'K';
    case 'ESSEN':
      return 'E';
    case 'SCHLAFEN':
    case 'ZIMMER':
    case 'SCHALTZIMMER':
      return 'N';
    case 'DIELE':
    case 'FLUR':
      return 'C';
    case 'BAD':
    case 'WC':
      return 'W';
    case 'ABSTELL':
      return 'S';
    default:
      return null;
  }
}

interface INode {
  id: string;
  type: RoomType;
  cls: RoomClass;
  members: string[];
  entrance: boolean;
}

export interface InstanceInfo {
  inst: CertifiedInstance;
  /** matching signature: room nodes and their door/open edges (instances that differ only in the Freisitz share it) */
  sig: string;
  nodes: INode[];
  /** door / open edges between room nodes */
  edges: { a: string; b: string; kind: 'door' | 'open' }[];
  count: Record<RoomClass, number>;
}

const INFO = new WeakMap<CertifiedInstance, InstanceInfo>();
const EMPTY: Record<RoomClass, number> = { L: 0, K: 0, E: 0, N: 0, C: 0, W: 0, S: 0 };

export function instanceInfo(inst: CertifiedInstance): InstanceInfo {
  const hit = INFO.get(inst);
  if (hit) return hit;
  const ext = new Set(inst.nodes.filter((n) => n.type === 'EXT').map((n) => n.id));
  const entr = new Set<string>();
  for (const e of inst.accessEdges) {
    if (ext.has(e.a)) entr.add(e.b);
    if (ext.has(e.b)) entr.add(e.a);
  }
  const nodes: INode[] = [];
  for (const n of inst.nodes) {
    if (n.type === 'EXT' || n.type === 'FREISITZ' || n.type === 'SCHACHT') continue;
    const cls = classOf(n.type);
    if (!cls) continue;
    nodes.push({ id: n.id, type: n.type, cls, members: n.members.length ? n.members : n.id.split('+'), entrance: entr.has(n.id) });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges = inst.accessEdges
    .filter((e) => ids.has(e.a) && ids.has(e.b))
    .map((e) => ({ a: e.a, b: e.b, kind: e.kind === 'open' ? ('open' as const) : ('door' as const) }));
  const count = { ...EMPTY };
  for (const n of nodes) count[n.cls]++;
  const sig = `${nodes.map((n) => `${n.id}:${n.type}:${n.entrance ? 1 : 0}`).sort().join(',')}|${edges.map((e) => `${e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`}:${e.kind}`).sort().join(',')}`;
  const info = { inst, sig, nodes, edges, count };
  INFO.set(inst, info);
  return info;
}

export interface RefRoomView {
  /** group id on the grid ('r<k>') */
  id: string;
  type: RoomType | null;
  cls: RoomClass | null;
  area: number;
}

/** Seed compatibility: may reference room `r` realise instance node `n`? */
function seedOk(n: INode, r: RefRoomView, wcFromStore = false): boolean {
  if (r.cls === null) return false;
  // DE programme completion: a reference closet of WC size becomes the separate WC the DE template asks for
  if (wcFromStore && n.type === 'WC' && r.type === 'ABSTELL') return r.area >= 1.3e6 && r.area <= 4.5e6;
  switch (n.cls) {
    case 'L':
      // a Wohnküche of the reference only realises a node that contains the kitchen
      return r.type === 'WOHNEN' || (r.type === 'WOHNKUECHE' && n.members.includes('k'));
    case 'K':
      return r.cls === 'K';
    case 'E':
      return r.type === 'ESSEN';
    case 'N':
      return r.cls === 'N';
    case 'C':
      return r.cls === 'C';
    case 'W':
      return r.cls === 'W' && (n.type === 'BAD' ? r.area >= 2e6 : r.area <= 6e6);
    case 'S':
      return r.cls === 'S';
  }
}

/** May instance node `n` (holding seed rooms) absorb the leftover reference room `r`? Lower rank = preferred. */
function absorbRank(n: INode, r: RefRoomView): number | null {
  switch (r.cls) {
    case 'K':
      if (n.members.includes('k')) return 0;
      if (n.cls === 'L' && (n.members.includes('e') || n.type === 'WOHNKUECHE')) return 1;
      return null;
    case 'E':
      if (n.members.includes('e')) return 0;
      if (n.cls === 'L' || n.cls === 'K') return 1;
      return null;
    case 'L':
      return n.cls === 'L' ? 0 : null;
    case 'C':
      return n.cls === 'C' ? 0 : null;
    case 'S':
      return n.cls === 'C' ? 0 : n.cls === 'N' ? 1 : n.cls === 'S' ? 0 : null;
    case 'W':
      return n.cls === 'W' ? 0 : n.cls === 'S' ? 1 : null;
    case 'N':
      return null;
    default:
      // untyped piece: any dry room
      return n.cls === 'W' ? null : n.cls === 'C' ? 0 : 1;
  }
}

export interface MatchResult {
  /** instance tag per grid cell ('' = void) */
  cells: string[][];
  /** fraction of instance door/open edges that coincide with a reference door (0..1) */
  agreement: number;
  /** share of the unit area absorbed into rooms of another class */
  absorbed: number;
  /** a reference circulation room was split into Diele + Flur (DE template with both) */
  split: boolean;
}

export interface MatchEnv {
  rooms: RefRoomView[];
  /** grid with reference groups ('r<k>') */
  grid: Grouped;
  /** shared wall length between reference groups (pairKey) */
  pair: Map<string, Mm>;
  /** contact of each reference group with the entry line (± tolerance) */
  entry: Map<string, Mm>;
  /** the entry line (canonical frame) */
  entryLine: { side: 'S' | 'N' | 'W' | 'E'; lo: Mm; hi: Mm; c: Mm };
  /** reference doors as pairKey of group ids */
  doors: Set<string>;
  /** minimum shared wall for a door / an opening and contact with the entry (mm) */
  minDoor: Mm;
  minOpen: Mm;
  minEntry: Mm;
  /** failure reasons per instance (German, for the rejection message) */
  why?: Map<string, number>;
}

/** Tolerance around the entry interval for the contact of the entrance room (the repair can move cuts that far). */
const ENTRY_TOL = 1500;

/**
 * Contact of each grid group with the entry line (canonical frame): the cell edges lying on the entry line – the box
 * edge or, where a notch (void) covers the box edge, the void boundary – within the entry interval ± ENTRY_TOL.
 */
export function entryContacts(g: Grouped, entry: { side: 'S' | 'N' | 'W' | 'E'; lo: Mm; hi: Mm; c: Mm }, tol: Mm = ENTRY_TOL): Map<string, Mm> {
  const out = new Map<string, Mm>();
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const lo = entry.lo - tol;
  const hi = entry.hi + tol;
  const add = (id: string, a: Mm, b: Mm) => {
    const len = Math.min(b, hi) - Math.max(a, lo);
    if (!id || len <= 0) return;
    out.set(id, (out.get(id) ?? 0) + len);
  };
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    const id = (g.cells[j] as string[])[i] as string;
    if (!id) continue;
    const x0 = g.xs[i] as number;
    const x1 = g.xs[i + 1] as number;
    const y0 = g.ys[j] as number;
    const y1 = g.ys[j + 1] as number;
    if (entry.side === 'S' && y0 === entry.c) add(id, x0, x1);
    else if (entry.side === 'N' && y1 === entry.c) add(id, x0, x1);
    else if (entry.side === 'W' && x0 === entry.c) add(id, y0, y1);
    else if (entry.side === 'E' && x1 === entry.c) add(id, y0, y1);
  }
  return out;
}

/**
 * True if the class counts of the instance fit the reference (seeds exist, leftovers can be absorbed). One instance
 * circulation room more than the reference has is allowed: the largest reference Diele is split into Diele + Flur.
 */
export function countsCompatible(info: InstanceInfo, ref: Record<RoomClass, number>): boolean {
  const c = info.count;
  if (c.N !== ref.N) return false;
  if (c.L > ref.L || c.E > ref.E || c.K > ref.K) return false;
  // one WC more than the reference has may come from a reference closet (seedOk wcFromStore)
  const wcFromStore = Math.max(0, c.W - ref.W);
  if (wcFromStore > 1 || c.S + wcFromStore > ref.S) return false;
  if (c.C > ref.C + 1 || ref.C === 0) return false;
  // leftover kitchen needs a node that takes it
  if (ref.K > c.K && !info.nodes.some((n) => n.members.includes('k') || (n.cls === 'L' && n.type === 'WOHNKUECHE'))) return false;
  return true;
}

export function refCounts(rooms: readonly RefRoomView[]): Record<RoomClass, number> {
  const c = { ...EMPTY };
  for (const r of rooms) if (r.cls) c[r.cls]++;
  return c;
}

const ORDER: Record<RoomClass, number> = { C: 0, L: 1, K: 2, E: 3, W: 4, N: 5, S: 6 };
const MAX_STEPS = 4000;
/** smallest reference circulation room that may be split into Diele + Flur (mm²) */
const SPLIT_MIN_AREA = 6e6;

const DIRS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Connected (4-neighbourhood) check of the cells carrying `tag`. */
function connectedTag(cells: readonly string[][], tag: string): boolean {
  const H = cells.length;
  const Wn = cells[0]?.length ?? 0;
  let start: [number, number] | null = null;
  let total = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) if ((cells[j] as string[])[i] === tag) {
    total++;
    start ??= [i, j];
  }
  if (!start) return false;
  const seen = new Set<number>([start[1] * Wn + start[0]]);
  const st = [start];
  while (st.length) {
    const [x, y] = st.pop() as [number, number];
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= Wn || ny >= H || seen.has(ny * Wn + nx) || (cells[ny] as string[])[nx] !== tag) continue;
      seen.add(ny * Wn + nx);
      st.push([nx, ny]);
    }
  }
  return seen.size === total;
}

/**
 * Splits the cells of the reference circulation room into the Diele (`dTag`, at the entry and at the rooms the
 * instance connects to the Diele) and the Flur (`fTag`, at the rooms the instance connects to the Flur): multi-source
 * breadth-first growth, Diele sources first, deterministic cell order. Cells not reached stay Diele.
 */
function splitCirculation(cells: string[][], g: Grouped, gid: string, dTag: string, fTag: string, info: InstanceInfo, entry: MatchEnv['entryLine'], mode: 'paths' | 'contact' | 'entry'): void {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const own: [number, number][] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) if ((g.cells[j] as string[])[i] === gid) own.push([i, j]);
  const needs = (tag: string, hub: string) => info.edges.some((e) => (e.a === hub && e.b === tag) || (e.b === hub && e.a === tag));
  const label = new Map<number, string>();
  const targets: [number, number][] = [];
  const fReserved = new Set<number>();
  const qd: [number, number][] = [];
  const qf: [number, number][] = [];
  for (const [i, j] of own) {
    const x0 = g.xs[i] as number;
    const x1 = g.xs[i + 1] as number;
    const y0 = g.ys[j] as number;
    const y1 = g.ys[j + 1] as number;
    const onEntry = entry.side === 'S' ? y0 === entry.c && x1 > entry.lo && x0 < entry.hi
      : entry.side === 'N' ? y1 === entry.c && x1 > entry.lo && x0 < entry.hi
        : entry.side === 'W' ? x0 === entry.c && y1 > entry.lo && y0 < entry.hi
          : x1 === entry.c && y1 > entry.lo && y0 < entry.hi;
    let toD = onEntry;
    let toF = false;
    for (const [dx, dy] of mode === 'entry' ? [] : DIRS) {
      const t = (cells[j + dy] as string[] | undefined)?.[i + dx];
      if (!t || t === dTag || (g.cells[j + dy] as string[] | undefined)?.[i + dx] === gid) continue;
      if (needs(t, dTag)) toD = true;
      if (needs(t, fTag)) toF = true;
    }
    if (mode === 'paths') {
      if (onEntry) qd.push([i, j]);
      if (toD && !onEntry) targets.push([i, j]);
      if (toF && !toD && !onEntry) fReserved.add(j * Wn + i);
      continue;
    }
    if (toD && !(toF && !onEntry)) {
      label.set(j * Wn + i, dTag);
      qd.push([i, j]);
    } else if (toF) {
      label.set(j * Wn + i, fTag);
      qf.push([i, j]);
    }
  }
  if (mode === 'paths') {
    // Diele = entry cells + the cheapest cell paths (inside the circulation room) to every room that needs the Diele;
    // cells beside rooms that need the Flur (and not the Diele) are avoided, so that the Flur keeps its contacts
    const ownSetP = new Set(own.map(([i, j]) => j * Wn + i));
    const parent = new Map<number, number>();
    const cost = new Map<number, number>();
    const open: { k: number; d: number }[] = qd.map(([i, j]) => ({ k: j * Wn + i, d: 0 }));
    for (const o of open) cost.set(o.k, 0);
    const queue: number[] = [];
    while (open.length) {
      open.sort((a, b) => a.d - b.d || a.k - b.k);
      const { k, d } = open.shift() as { k: number; d: number };
      if (d > (cost.get(k) ?? Number.POSITIVE_INFINITY)) continue;
      queue.push(k);
      const x = k % Wn;
      const y = (k - x) / Wn;
      for (const [dx, dy] of DIRS) {
        const nk = (y + dy) * Wn + (x + dx);
        if (x + dx < 0 || y + dy < 0 || x + dx >= Wn || y + dy >= H || !ownSetP.has(nk)) continue;
        const nd = d + (fReserved.has(nk) ? 20 : 1);
        if (nd < (cost.get(nk) ?? Number.POSITIVE_INFINITY)) {
          cost.set(nk, nd);
          parent.set(nk, k);
          open.push({ k: nk, d: nd });
        }
      }
    }
    for (const k of qd.map(([i, j]) => j * Wn + i)) label.set(k, dTag);
    for (const [i, j] of targets) {
      let k: number | undefined = j * Wn + i;
      while (k !== undefined && !label.has(k)) {
        label.set(k, dTag);
        k = parent.get(k);
      }
    }
    for (const [i, j] of own) if (!label.has(j * Wn + i)) label.set(j * Wn + i, fTag);
    if (![...label.values()].includes(fTag)) {
      const far = queue.length ? (queue[queue.length - 1] as number) : -1;
      if (far >= 0) label.set(far, fTag);
    }
    for (const [i, j] of own) (cells[j] as string[])[i] = label.get(j * Wn + i) ?? dTag;
    return;
  }
  if (!qf.length) {
    // no room needs the Flur by contact: the cells farthest from the entry become the Flur
    const far = [...own].sort((a, b) => {
      const da = Math.abs(a[0] - (qd[0]?.[0] ?? 0)) + Math.abs(a[1] - (qd[0]?.[1] ?? 0));
      const db = Math.abs(b[0] - (qd[0]?.[0] ?? 0)) + Math.abs(b[1] - (qd[0]?.[1] ?? 0));
      return db - da || a[1] - b[1] || a[0] - b[0];
    })[0];
    if (far && !label.has(far[1] * Wn + far[0])) {
      label.set(far[1] * Wn + far[0], fTag);
      qf.push(far);
    }
  }
  const ownSet = new Set(own.map(([i, j]) => j * Wn + i));
  let frontier: [number, number][][] = [qd, qf];
  while (frontier[0]!.length || frontier[1]!.length) {
    const next: [number, number][][] = [[], []];
    for (let s = 0; s < 2; s++) {
      const tag = s === 0 ? dTag : fTag;
      for (const [x, y] of frontier[s] as [number, number][]) for (const [dx, dy] of DIRS) {
        const k = (y + dy) * Wn + (x + dx);
        if (x + dx < 0 || y + dy < 0 || x + dx >= Wn || y + dy >= H || !ownSet.has(k) || label.has(k)) continue;
        label.set(k, tag);
        (next[s] as [number, number][]).push([x + dx, y + dy]);
      }
    }
    frontier = next;
  }
  for (const [i, j] of own) (cells[j] as string[])[i] = label.get(j * Wn + i) ?? dTag;
}

/** Final feasibility of a tagged grid: shared walls of all instance edges, entrance contact, connected rooms. */
function checkTagged(cells: string[][], g: Grouped, info: InstanceInfo, env: MatchEnv): string {
  const tagged: Grouped = { xs: g.xs, ys: g.ys, cells };
  const c = contacts(tagged);
  for (const e of info.edges) if ((c.pair.get(pairKey(e.a, e.b)) ?? 0) < (e.kind === 'open' ? env.minOpen : env.minDoor)) return `${e.kind === 'open' ? 'Öffnung' : 'Tür'} ${e.a}–${e.b} ohne gemeinsame Wand`;
  const ent = entryContacts(tagged, env.entryLine, 0);
  const need = Math.min(env.minEntry, env.entryLine.hi - env.entryLine.lo);
  for (const n of info.nodes) {
    if (n.entrance && (ent.get(n.id) ?? 0) < need) return `Wohnungstür: ${n.id} nicht an der Erschließung`;
    if (!connectedTag(cells, n.id)) return `Raum ${n.id} zerfällt`;
  }
  return '';
}

/**
 * Seed assignment (backtracking) + absorption (+ Diele/Flur split) for one instance, checked on the tagged grid.
 * Null when the reference cannot realise the instance.
 */
export function matchInstance(info: InstanceInfo, env: MatchEnv): MatchResult | null {
  const fail = (why: string): null => {
    if (env.why) env.why.set(why, (env.why.get(why) ?? 0) + 1);
    return null;
  };
  const nodes = [...info.nodes].sort((a, b) => Number(b.entrance) - Number(a.entrance) || ORDER[a.cls] - ORDER[b.cls] || (a.type === 'SCHLAFEN' ? -1 : 0) - (b.type === 'SCHLAFEN' ? -1 : 0) || (a.id < b.id ? -1 : 1));
  const rooms = [...env.rooms].sort((a, b) => b.area - a.area || (a.id < b.id ? -1 : 1));
  const refC = rooms.filter((r) => r.cls === 'C').length;
  const instC = info.count.C;
  const splitWanted = instC === refC + 1;
  const wcFromStore = info.count.W === rooms.filter((r) => r.cls === 'W').length + 1;
  const seed = new Map<string, RefRoomView>();
  const useCount = new Map<string, number>();
  let splitGid: string | null = null;
  let steps = 0;
  const shared = (a: string, b: string) => (a === b ? Number.POSITIVE_INFINITY : env.pair.get(pairKey(a, b)) ?? 0);
  const edgeOk = (n: INode, r: RefRoomView): boolean => {
    if (n.entrance && (env.entry.get(r.id) ?? 0) < env.minEntry * 0.5) return false;
    for (const e of info.edges) {
      const o = e.a === n.id ? e.b : e.b === n.id ? e.a : null;
      if (!o) continue;
      const ro = seed.get(o);
      if (!ro) continue;
      // seeds may still grow by absorption: half the final requirement
      if (shared(r.id, ro.id) < 0.5 * (e.kind === 'open' ? env.minOpen : env.minDoor)) return false;
    }
    return true;
  };
  let deepest = 0;
  const rec = (k: number): boolean => {
    if (++steps > MAX_STEPS) return false;
    if (k === nodes.length) return !splitWanted || splitGid !== null;
    deepest = Math.max(deepest, k);
    const n = nodes[k] as INode;
    for (const r of rooms) {
      const uses = useCount.get(r.id) ?? 0;
      // the split room serves two circulation nodes (Diele + Flur)
      const canSplit = splitWanted && n.cls === 'C' && r.cls === 'C' && uses === 1 && splitGid === null && r.area >= SPLIT_MIN_AREA;
      if ((uses > 0 && !canSplit) || !seedOk(n, r, wcFromStore) || !edgeOk(n, r)) continue;
      seed.set(n.id, r);
      useCount.set(r.id, uses + 1);
      if (canSplit) splitGid = r.id;
      if (rec(k + 1)) return true;
      if (canSplit) splitGid = null;
      seed.delete(n.id);
      useCount.set(r.id, uses);
    }
    return false;
  };
  if (!rec(0)) {
    const n = nodes[deepest];
    return fail(n ? `kein Vorbildraum für ${n.id} (${n.type}${n.entrance ? ', Eingang' : ''}) mit passender Nachbarschaft` : 'keine Zuordnung der Räume');
  }
  // tags of the split room: the entrance node is the Diele, the other circulation node seeded there the Flur
  let dTag = '';
  let fTag = '';
  if (splitGid) {
    const both = info.nodes.filter((n) => seed.get(n.id)?.id === splitGid).sort((a, b) => Number(b.entrance) - Number(a.entrance) || (a.type === 'DIELE' ? -1 : 1));
    dTag = both[0]?.id ?? '';
    fTag = both[1]?.id ?? '';
  }
  // absorption of the leftovers (largest first), each into an adjacent node room of a compatible rank
  const tagOf = new Map<string, string>();
  for (const [nid, r] of seed) if (r.id !== splitGid || nid === dTag) tagOf.set(r.id, nid);
  const nodeById = new Map(info.nodes.map((n) => [n.id, n]));
  const used = new Set([...seed.values()].map((r) => r.id));
  let left = rooms.filter((r) => !used.has(r.id));
  let absorbedArea = 0;
  const total = env.rooms.reduce((s, r) => s + r.area, 0);
  for (let pass = 0; pass < 4 && left.length; pass++) {
    const still: RefRoomView[] = [];
    for (const r of left) {
      let best: { tag: string; rank: number; len: number } | null = null;
      for (const [gid, tag] of [...tagOf.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        const len = shared(r.id, gid);
        if (len < 250) continue;
        const n = nodeById.get(tag);
        if (!n) continue;
        const rank = absorbRank(n, r);
        if (rank === null) continue;
        if (!best || rank < best.rank || (rank === best.rank && len > best.len)) best = { tag, rank, len };
      }
      if (!best) still.push(r);
      else {
        tagOf.set(r.id, best.tag);
        if (classOf(nodeById.get(best.tag)?.type ?? null) !== r.cls) absorbedArea += r.area;
      }
    }
    if (still.length === left.length) break;
    left = still;
  }
  if (left.length) return fail(`Vorbildräume ohne Zuordnung (${left.map((r) => r.type ?? '?').join(', ')})`);
  // tagged grid (+ split), then the final feasibility on it
  const g = env.grid;
  const base = g.cells.map((row) => row.map((id) => (id ? (tagOf.get(id) ?? '') : '')));
  // the split of a reference Diele: first by the rooms the Diele/Flur must reach, then purely by distance to the entry
  let cells: string[][] | null = null;
  let reason = '';
  for (const mode of splitGid ? (['paths', 'contact', 'entry'] as const) : (['contact'] as const)) {
    const cand = base.map((row) => [...row]);
    if (splitGid) splitCirculation(cand, g, splitGid, dTag, fTag, info, env.entryLine, mode);
    const why = checkTagged(cand, g, info, env);
    if (!why) {
      cells = cand;
      break;
    }
    reason ||= why;
  }
  if (!cells) return fail(reason);
  // agreement with the reference doors (on reference groups; the split room counts for both of its tags)
  const members = new Map<string, string[]>();
  for (const [gid, tag] of tagOf) members.set(tag, [...(members.get(tag) ?? []), gid]);
  if (splitGid && fTag) members.set(fTag, [...(members.get(fTag) ?? []), splitGid]);
  let agree = 0;
  for (const e of info.edges) {
    let hit = e.kind === 'open';
    for (const x of members.get(e.a) ?? []) for (const y of members.get(e.b) ?? []) if (x === y || env.doors.has(pairKey(x, y))) hit = true;
    if (hit) agree++;
  }
  return { cells, agreement: info.edges.length ? agree / info.edges.length : 1, absorbed: total > 0 ? absorbedArea / total : 0, split: splitGid !== null };
}

/** longest corridor of cells the entrance repair may add to the entrance room (mm) */
const ENTRANCE_REPAIR_MAX = 3000;
/** clear contact of the entrance room with the entry interval the repair aims at (mm) */
const ENTRANCE_MIN = 1000;

/**
 * Entrance repair (C-H1): when the reference entrance room (`gid`) does not reach the entry interval of the slot after
 * the stretch (notch at the core, other door position), the shortest cell path from the entry to that room is added
 * to it (≤ ENTRANCE_REPAIR_MAX). Returns the repaired length (0 = nothing to do, −1 = not repairable).
 */
export function repairEntrance(g: Grouped, entry: MatchEnv['entryLine'], gid: string): number {
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const starts: [number, number][] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    const id = (g.cells[j] as string[])[i] as string;
    if (!id) continue;
    const x0 = g.xs[i] as number;
    const x1 = g.xs[i + 1] as number;
    const y0 = g.ys[j] as number;
    const y1 = g.ys[j + 1] as number;
    const on = entry.side === 'S' ? y0 === entry.c && Math.min(x1, entry.hi) - Math.max(x0, entry.lo) > 0
      : entry.side === 'N' ? y1 === entry.c && Math.min(x1, entry.hi) - Math.max(x0, entry.lo) > 0
        : entry.side === 'W' ? x0 === entry.c && Math.min(y1, entry.hi) - Math.max(y0, entry.lo) > 0
          : x1 === entry.c && Math.min(y1, entry.hi) - Math.max(y0, entry.lo) > 0;
    if (!on) continue;
    if (id === gid) return widenEntrance(g, entry, gid);
    starts.push([i, j]);
  }
  if (!starts.length) return -1;
  // Dijkstra over cell centres (cost = distance between centres), deterministic tie order
  const cx = (i: number) => ((g.xs[i] as number) + (g.xs[i + 1] as number)) / 2;
  const cy = (j: number) => ((g.ys[j] as number) + (g.ys[j + 1] as number)) / 2;
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const open: { k: number; d: number }[] = [];
  for (const [i, j] of starts) {
    dist.set(j * Wn + i, 0);
    open.push({ k: j * Wn + i, d: 0 });
  }
  let hit = -1;
  while (open.length) {
    open.sort((a, b) => a.d - b.d || a.k - b.k);
    const { k, d } = open.shift() as { k: number; d: number };
    if (d > (dist.get(k) ?? Number.POSITIVE_INFINITY)) continue;
    const i = k % Wn;
    const j = (k - i) / Wn;
    if ((g.cells[j] as string[])[i] === gid) {
      hit = k;
      break;
    }
    if (d > ENTRANCE_REPAIR_MAX) break;
    for (const [dx, dy] of DIRS) {
      const ni = i + dx;
      const nj = j + dy;
      if (ni < 0 || nj < 0 || ni >= Wn || nj >= H || !(g.cells[nj] as string[])[ni]) continue;
      const nk = nj * Wn + ni;
      const nd = d + Math.abs(cx(ni) - cx(i)) + Math.abs(cy(nj) - cy(j));
      if (nd < (dist.get(nk) ?? Number.POSITIVE_INFINITY)) {
        dist.set(nk, nd);
        prev.set(nk, k);
        open.push({ k: nk, d: nd });
      }
    }
  }
  if (hit < 0) return -1;
  let k = prev.get(hit);
  let len = 0;
  while (k !== undefined) {
    const i = k % Wn;
    const j = (k - i) / Wn;
    (g.cells[j] as string[])[i] = gid;
    len += Math.max((g.xs[i + 1] as number) - (g.xs[i] as number), (g.ys[j + 1] as number) - (g.ys[j] as number));
    k = prev.get(k);
  }
  return len + widenEntrance(g, entry, gid);
}

/** Widens the contact of the entrance room with the entry interval to the door width (neighbour cells on the line). */
function widenEntrance(g: Grouped, entry: MatchEnv['entryLine'], gid: string): number {
  const need = Math.min(ENTRANCE_MIN, entry.hi - entry.lo);
  const H = g.ys.length - 1;
  const Wn = g.xs.length - 1;
  const line: { i: number; j: number; lo: number; hi: number }[] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < Wn; i++) {
    if (!(g.cells[j] as string[])[i]) continue;
    const x0 = g.xs[i] as number;
    const x1 = g.xs[i + 1] as number;
    const y0 = g.ys[j] as number;
    const y1 = g.ys[j + 1] as number;
    const horiz = entry.side === 'S' || entry.side === 'N';
    const on = entry.side === 'S' ? y0 === entry.c : entry.side === 'N' ? y1 === entry.c : entry.side === 'W' ? x0 === entry.c : x1 === entry.c;
    if (!on) continue;
    const lo = Math.max(horiz ? x0 : y0, entry.lo);
    const hi = Math.min(horiz ? x1 : y1, entry.hi);
    if (hi > lo) line.push({ i, j, lo, hi });
  }
  line.sort((a, b) => a.lo - b.lo);
  let added = 0;
  for (let round = 0; round < line.length; round++) {
    const have = line.filter((c) => (g.cells[c.j] as string[])[c.i] === gid).reduce((s, c) => s + c.hi - c.lo, 0);
    if (have >= need) break;
    const idx = line.findIndex((c, n) => (g.cells[c.j] as string[])[c.i] !== gid
      && ((n > 0 && (g.cells[(line[n - 1] as typeof c).j] as string[])[(line[n - 1] as typeof c).i] === gid)
        || (n + 1 < line.length && (g.cells[(line[n + 1] as typeof c).j] as string[])[(line[n + 1] as typeof c).i] === gid)));
    if (idx < 0) break;
    const c = line[idx] as (typeof line)[number];
    (g.cells[c.j] as string[])[c.i] = gid;
    added += c.hi - c.lo;
  }
  return added;
}

export { contacts };
