/**
 * S15 – Wände aus Raumgrenzen (architektur-generator §4.14). Room rects are in wall-axis coordinates (facade sides at
 * the inner face of the outer wall). Every room-rect side is cut into elementary pieces; each piece is classified by
 * what lies on its two sides (room of the same unit / foreign unit / shaft / core / circulation / outside) and
 * collinear pieces of the same kind and sides are merged. Outer walls come from the facade edges.
 */
import type { FloorAssembly, Id, Mm, ProfileView, Rect, RoomType, Vec2, Wall, WallKind } from '@/model';
import { makeId } from '@/core';
import { applyD4Rect } from '@/geom';
import { bayOpeningWidths, facadeContacts, isKitchenBayPair, roomForTag, wallThicknesses, PARAPET_THICKNESS_MM } from './util';

/** Unit id of the i-th placed slot of an assembly (stable within a floor). */
export function unitIdOf(i: number): Id {
  return makeId('unit', i);
}

/** Room id of a tag inside a unit. */
export function roomIdOf(unitId: Id, tag: string): Id {
  return makeId('room', unitId, tag);
}

type Space =
  | { k: 'room'; unitId: Id; roomId: Id; tag: string; type: RoomType }
  | { k: 'shaft'; id: Id }
  | { k: 'core'; id: Id }
  | { k: 'circ'; id: Id; coreId: Id; kind: 'GALLERY' | 'CORRIDOR' | 'LANDING' }
  | { k: 'outside' };

interface Edge { orient: 'h' | 'v'; coord: Mm; lo: Mm; hi: Mm; side: 'low' | 'high'; space: Space }

interface Piece { orient: 'h' | 'v'; coord: Mm; lo: Mm; hi: Mm; low: Space; high: Space }

function inside(p: Vec2, r: Rect): boolean {
  return p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;
}

/** Wall tag of the wall between Treppenraum and notwendigem Flur (RFC 022). */
export const STAIR_CORRIDOR_TAG = 'core|stair-corridor';

/** Thickness of the gallery parapet (Brüstung) on the open side of a Laubengang (mm). */
export const PARAPET_THICKNESS: Mm = PARAPET_THICKNESS_MM;
/** Id prefix of the outer walls between a loggia leaf and the rooms of its unit (RFC 017; gen/detail rooms.ts insets them). */
export const LOGGIA_WALL_PREFIX = 'wall:outer:loggia';
/** Id prefix of the parapets on the open sides of a loggia (RFC 017). */
export const LOGGIA_PARAPET_PREFIX = 'wall:parapet:loggia';
/** Height of the gallery parapet (law.laubengang / DIN 18065 Absturzsicherung ≥ 0,90 m; drawn 1,00 m). */
export const PARAPET_HEIGHT: Mm = 1000;

/** true for the open-side parapet of a gallery (not an enclosing wall). */
export function isParapet(w: Pick<Wall, 'id'>): boolean {
  return w.id.startsWith('wall:parapet:');
}

/** Walls of a floor assembly: floor walls (outer, party, core, gallery) and per-unit walls (inner, shaft). */
export function buildWalls(asm: FloorAssembly, P: ProfileView): { floorWalls: Wall[]; unitWalls: Record<Id, Wall[]> } {
  const T = wallThicknesses(P);
  const tolFacade = T.outer;
  const rooms: { space: Extract<Space, { k: 'room' }>; rect: Rect }[] = [];
  const openPairs = new Set<string>();
  /** open kitchen edges (RFC 011, D4): wall with one opening ≤ kitchenModes.bay.maxOpening instead of no wall */
  const bayPairs = new Set<string>();
  asm.placed.forEach((p, i) => {
    const unitId = unitIdOf(i);
    for (const rr of p.roomsLocal) {
      const space = { k: 'room' as const, unitId, roomId: roomIdOf(unitId, rr.tag), tag: rr.tag, type: rr.type };
      for (const r of rr.rects) rooms.push({ space, rect: r });
    }
    for (const it of p.derivation.intents) {
      if (it.kind !== 'open') continue;
      const a = roomForTag(p.roomsLocal, it.a);
      const b = roomForTag(p.roomsLocal, it.b);
      if (!a || !b || a === b) continue;
      const ka = roomIdOf(unitId, a.tag);
      const kb = roomIdOf(unitId, b.tag);
      (isKitchenBayPair(a, b) ? bayPairs : openPairs).add(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`);
    }
  });

  // obstacles (LOCAL)
  const shafts = asm.shaftPlan.shafts.map((s) => ({ id: s.id, rect: s.rect }));
  const cores: { id: Id; rect: Rect }[] = [];
  for (const c of asm.skeleton.cores) {
    for (const s of c.baustein.shafts) shafts.push({ id: makeId('shaft', c.id, shafts.length), rect: applyD4Rect(c.transform, s) });
    cores.push({ id: c.id, rect: c.rect });
  }
  const circ = asm.skeleton.circulation;
  const hhCoreIds = new Set(asm.skeleton.cores.filter((c) => !!c.baustein.hochhaus).map((c) => c.id));
  // Weg A (K1-G): die Galerie ist der offene Gang vor dem Kern – die Wand Kern | Galerie trägt Treppenraum-, Fahrschacht- und Vorraumtür
  const hhGang = asm.skeleton.cores.some((c) => c.baustein.hochhaus?.lobbies.some((l) => l.open));

  const classify = (p: Vec2): Space => {
    for (const r of rooms) if (inside(p, r.rect)) return r.space;
    for (const s of shafts) if (inside(p, s.rect)) return { k: 'shaft', id: s.id };
    for (const c of circ) if (inside(p, c.rect)) return { k: 'circ', id: c.id, coreId: c.coreId, kind: c.kind };
    for (const c of cores) if (inside(p, c.rect)) return { k: 'core', id: c.id };
    return { k: 'outside' };
  };

  // 1. room edges grouped by line
  const groups = new Map<string, Edge[]>();
  const push = (e: Edge) => {
    const key = `${e.orient}:${e.coord}`;
    const arr = groups.get(key) ?? [];
    arr.push(e);
    groups.set(key, arr);
  };
  for (const { space, rect: r } of rooms) {
    push({ orient: 'h', coord: r.y0, lo: r.x0, hi: r.x1, side: 'high', space });
    push({ orient: 'h', coord: r.y1, lo: r.x0, hi: r.x1, side: 'low', space });
    push({ orient: 'v', coord: r.x0, lo: r.y0, hi: r.y1, side: 'high', space });
    push({ orient: 'v', coord: r.x1, lo: r.y0, hi: r.y1, side: 'low', space });
  }
  // RFC 022: corridor edges too (after the rooms, so a room keeps its side) – the wall between Treppenraum and
  // notwendigem Flur has no room on either side
  for (const c of circ) {
    // Dok. 78 G3: auch der Flurstreifen eines Hochhauskerns (Wand Vorräume | Flur mit den Flurtüren)
    if (c.kind !== 'CORRIDOR' && !(c.kind === 'LANDING' && hhCoreIds.has(c.coreId))) continue;
    const space = { k: 'circ' as const, id: c.id, coreId: c.coreId, kind: c.kind };
    const r = c.rect;
    push({ orient: 'h', coord: r.y0, lo: r.x0, hi: r.x1, side: 'high', space });
    push({ orient: 'h', coord: r.y1, lo: r.x0, hi: r.x1, side: 'low', space });
    push({ orient: 'v', coord: r.x0, lo: r.y0, hi: r.y1, side: 'high', space });
    push({ orient: 'v', coord: r.x1, lo: r.y0, hi: r.y1, side: 'low', space });
  }
  const keys = [...groups.keys()].sort((a, b) => {
    const [oa, ca] = a.split(':');
    const [ob, cb] = b.split(':');
    return oa === ob ? Number(ca) - Number(cb) : (oa as string) < (ob as string) ? -1 : 1;
  });

  // 2. elementary pieces
  const pieces: Piece[] = [];
  for (const key of keys) {
    const es = groups.get(key) as Edge[];
    const e0 = es[0] as Edge;
    const bps = [...new Set(es.flatMap((e) => [e.lo, e.hi]))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < bps.length; i++) {
      const lo = bps[i] as Mm;
      const hi = bps[i + 1] as Mm;
      let low: Space | null = null;
      let high: Space | null = null;
      for (const e of es) {
        if (e.lo > lo || e.hi < hi) continue;
        if (e.side === 'low') low ??= e.space;
        else high ??= e.space;
      }
      if (!low && !high) continue;
      const mid = (lo + hi) / 2;
      if (!low) low = classify(e0.orient === 'h' ? { x: mid, y: e0.coord - 1 } : { x: e0.coord - 1, y: mid });
      if (!high) high = classify(e0.orient === 'h' ? { x: mid, y: e0.coord + 1 } : { x: e0.coord + 1, y: mid });
      pieces.push({ orient: e0.orient, coord: e0.coord, lo, hi, low, high });
    }
  }

  // 3. classify pieces → (owner, kind, sides); merge collinear runs
  interface Run { owner: Id | null; kind: WallKind; sides: [Id | null, Id | null]; tags: string; orient: 'h' | 'v'; coord: Mm; lo: Mm; hi: Mm; key: string }
  const runs: Run[] = [];
  /** true if the piece is a room side facing a facade (the room lies on the low/high side of the line). */
  const nearFacade = (pc: Piece, roomIsLow: boolean): boolean => {
    const probe: Rect = pc.orient === 'h'
      ? { x0: pc.lo, x1: pc.hi, y0: roomIsLow ? pc.coord - 1 : pc.coord, y1: roomIsLow ? pc.coord : pc.coord + 1 }
      : { y0: pc.lo, y1: pc.hi, x0: roomIsLow ? pc.coord - 1 : pc.coord, x1: roomIsLow ? pc.coord : pc.coord + 1 };
    return facadeContacts(probe, asm.plate.facades, tolFacade).length > 0;
  };
  const innerRun = (pc: Piece, low: Extract<Space, { k: 'room' }>, high: Extract<Space, { k: 'room' }>): void => {
    // sides: horizontal a→b (+x): left = high; vertical a→b (+y): left = low
    const sides: [Id | null, Id | null] = pc.orient === 'h' ? [high.roomId, low.roomId] : [low.roomId, high.roomId];
    const tags = [low.tag, high.tag].sort().join('|');
    runs.push({ orient: pc.orient, coord: pc.coord, lo: pc.lo, hi: pc.hi, owner: low.unitId, kind: 'inner', sides, tags, key: `u|${low.unitId}|inner|${sides.join(',')}` });
  };
  const bayPieces = new Map<string, Piece[]>();
  for (const pc of pieces) {
    const { low, high } = pc;
    // sides: horizontal a→b (+x): left = high; vertical a→b (+y): left = low
    const order = <T>(lowV: T, highV: T): [T, T] => (pc.orient === 'h' ? [highV, lowV] : [lowV, highV]);
    const base = { orient: pc.orient, coord: pc.coord, lo: pc.lo, hi: pc.hi };
    if (low.k === 'room' && high.k === 'room') {
      if (low.roomId === high.roomId) continue;
      if (low.unitId === high.unitId) {
        // RFC 017: the wall between a loggia leaf and a room of its unit is an outer wall (thermal envelope)
        if (low.type === 'FREISITZ' || high.type === 'FREISITZ') {
          // the wall's sides name the Freisitz (makeId('fs', unitId), as gen/detail freisitz.ts) instead of the leaf's room id
          const fsId = makeId('fs', low.unitId);
          const sides = order<Id | null>(low.type === 'FREISITZ' ? fsId : low.roomId, high.type === 'FREISITZ' ? fsId : high.roomId);
          runs.push({ ...base, owner: null, kind: 'outer', sides, tags: `loggia|${fsId}`, key: `f|loggia|${sides.join(',')}` });
          continue;
        }
        const pk = low.roomId < high.roomId ? `${low.roomId}|${high.roomId}` : `${high.roomId}|${low.roomId}`;
        if (openPairs.has(pk)) continue;
        if (bayPairs.has(pk)) {
          bayPieces.set(pk, [...(bayPieces.get(pk) ?? []), pc]);
          continue;
        }
        innerRun(pc, low, high);
      } else {
        const sides = order<Id | null>(low.unitId, high.unitId);
        runs.push({ ...base, owner: null, kind: 'party', sides, tags: 'party', key: `f|party|${sides.join(',')}` });
      }
      continue;
    }
    // RFC 022 (Nutzer 04.11.2026: „Tür zwischen Treppenhaus und notwendigem Flur“): wall between the Treppenraum
    // (landing or core) and a CORRIDOR; gen/detail places the stairwell door in it
    const stairSide = (x: Space) => x.k === 'core' || (x.k === 'circ' && x.kind === 'LANDING');
    const corrSide = (x: Space) => x.k === 'circ' && x.kind === 'CORRIDOR';
    // Dok. 78 G3: Hochhauskern – sein Flurstreifen (Podest) ist Teil des notwendigen Flurs: keine Wand zum Flur; die Wand zwischen
    // Kern (Vorräume) und Flur trägt die Flurtüren der Vorräume (detailFloor)
    const hhLanding = (x: Space) => x.k === 'circ' && ((x.kind === 'LANDING' && hhCoreIds.has(x.coreId)) || (hhGang && x.kind === 'GALLERY'));
    const hhCore = (x: Space) => x.k === 'core' && hhCoreIds.has(x.id);
    if ((hhLanding(low) && corrSide(high)) || (hhLanding(high) && corrSide(low))) continue;
    if ((hhCore(low) && (hhLanding(high) || corrSide(high))) || (hhCore(high) && (hhLanding(low) || corrSide(low)))) {
      const idOf = (x: Space) => (x.k === 'circ' ? (x.kind === 'LANDING' ? `${x.coreId}:flur` : x.id) : x.k === 'core' ? x.id : '');
      const sides = order<Id | null>(idOf(low), idOf(high));
      runs.push({ ...base, owner: null, kind: 'core', sides, tags: 'core|hh-flur', key: `f|core|hh|${sides.join(',')}` });
      continue;
    }
    if ((stairSide(low) && corrSide(high)) || (stairSide(high) && corrSide(low))) {
      const idOf = (x: Space) => (x.k === 'circ' ? (x.kind === 'LANDING' ? x.coreId : x.id) : x.k === 'core' ? x.id : '');
      const sides = order<Id | null>(idOf(low), idOf(high));
      runs.push({ ...base, owner: null, kind: 'core', sides, tags: STAIR_CORRIDOR_TAG, key: `f|core|stair|${sides.join(',')}` });
      continue;
    }
    const room = low.k === 'room' ? low : high.k === 'room' ? high : null;
    const other = room === low ? high : low;
    if (!room) continue;
    const roomIsLow = room === low;
    switch (other.k) {
      case 'shaft': {
        const sides = roomIsLow ? order<Id | null>(room.roomId, other.id) : order<Id | null>(other.id, room.roomId);
        runs.push({ ...base, owner: room.unitId, kind: 'shaft', sides, tags: `${room.tag}|shaft`, key: `u|${room.unitId}|shaft|${sides.join(',')}` });
        break;
      }
      case 'core':
      case 'circ': {
        const kind: WallKind = other.k === 'circ' && other.kind === 'GALLERY' ? 'gallery' : 'core';
        const oid = other.k === 'circ' ? (other.kind === 'LANDING' ? other.coreId : other.id) : other.id;
        const sides = roomIsLow ? order<Id | null>(room.unitId, oid) : order<Id | null>(oid, room.unitId);
        runs.push({ ...base, owner: null, kind, sides, tags: `${kind}|${oid}`, key: `f|${kind}|${sides.join(',')}` });
        break;
      }
      case 'outside': {
        if (nearFacade(pc, roomIsLow)) break; // covered by the outer wall of the facade
        const sides = roomIsLow ? order<Id | null>(room.unitId, null) : order<Id | null>(null, room.unitId);
        runs.push({ ...base, owner: null, kind: 'party', sides, tags: 'party', key: `f|party|${sides.join(',')}` });
        break;
      }
      default:
        break;
    }
  }
  // separable kitchen bays (D4): the longest straight stretch of the shared boundary gets one opening of
  // bay.maxOpening − 0,25 m at its end away from the facade (dining side; the kitchen run keeps the facade-side
  // wall), everything else stays wall; a stretch ≤ bay.maxOpening stays open as a whole
  const bw = bayOpeningWidths(P);
  const facadeDist = (p: Vec2): number => {
    let d = Number.POSITIVE_INFINITY;
    for (const f of asm.plate.facades) {
      const s = f.seg;
      const cx = Math.max(Math.min(s.a.x, s.b.x), Math.min(p.x, Math.max(s.a.x, s.b.x)));
      const cy = Math.max(Math.min(s.a.y, s.b.y), Math.min(p.y, Math.max(s.a.y, s.b.y)));
      d = Math.min(d, Math.abs(p.x - cx) + Math.abs(p.y - cy));
    }
    return d;
  };
  for (const pk of [...bayPieces.keys()].sort()) {
    const ps = [...(bayPieces.get(pk) as Piece[])].sort((a, b) => (a.orient === b.orient ? 0 : a.orient === 'h' ? -1 : 1) || a.coord - b.coord || a.lo - b.lo);
    // contiguous stretches on one line
    const segs: { orient: 'h' | 'v'; coord: Mm; lo: Mm; hi: Mm }[] = [];
    for (const pc of ps) {
      const last = segs[segs.length - 1];
      if (last && last.orient === pc.orient && last.coord === pc.coord && last.hi === pc.lo) last.hi = pc.hi;
      else segs.push({ orient: pc.orient, coord: pc.coord, lo: pc.lo, hi: pc.hi });
    }
    let best = segs[0];
    for (const sg of segs) if (best && sg.hi - sg.lo > best.hi - best.lo) best = sg;
    if (!best) continue;
    const len = best.hi - best.lo;
    let gap: [Mm, Mm] = [best.lo, best.hi];
    if (len > bw.max) {
      const w = len - bw.open < bw.stubMin ? len - bw.stubMin : bw.open;
      const at = (t: Mm): Vec2 => (best.orient === 'h' ? { x: t, y: best.coord } : { x: best.coord, y: t });
      gap = facadeDist(at(best.lo)) > facadeDist(at(best.hi)) ? [best.lo, best.lo + w] : [best.hi - w, best.hi];
    }
    const sel = best;
    for (const pc of ps) {
      const parts: [Mm, Mm][] = pc.orient === sel.orient && pc.coord === sel.coord && pc.lo < gap[1] && pc.hi > gap[0]
        ? [[pc.lo, Math.max(pc.lo, gap[0])], [Math.min(pc.hi, gap[1]), pc.hi]]
        : [[pc.lo, pc.hi]];
      for (const [lo, hi] of parts) {
        if (hi - lo <= 0) continue;
        innerRun({ ...pc, lo, hi }, pc.low as Extract<Space, { k: 'room' }>, pc.high as Extract<Space, { k: 'room' }>);
      }
    }
  }
  runs.sort((a, b) => (a.orient === b.orient ? 0 : a.orient === 'h' ? -1 : 1) || a.coord - b.coord || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || a.lo - b.lo);
  const merged: Run[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.key === r.key && last.orient === r.orient && last.coord === r.coord && last.hi === r.lo) last.hi = r.hi;
    else merged.push({ ...r, sides: [...r.sides] as [Id | null, Id | null] });
  }

  // 4. walls
  const floorWalls: Wall[] = [];
  // outer walls; facade stretches in front of a Laubengang gallery are its OPEN side: a parapet (Brüstung ≥ 0,90 m,
  // kind 'gallery', id 'wall:parapet:…') instead of an enclosing outer wall (architektur-generator §2/§4.3, review r1)
  const galleries = asm.skeleton.circulation.filter((c) => c.kind === 'GALLERY');
  // RFC 017: loggia leaves on a facade – their facade stretch is an open side with a parapet instead of an outer wall
  const loggias = rooms.filter((r) => r.space.type === 'FREISITZ').map((r) => ({ id: makeId('fs', r.space.unitId), rect: r.rect }));
  for (const f of asm.plate.facades) {
    const h = f.seg.a.y === f.seg.b.y;
    const line = h ? f.seg.a.y : f.seg.a.x;
    const lo = h ? Math.min(f.seg.a.x, f.seg.b.x) : Math.min(f.seg.a.y, f.seg.b.y);
    const hi = h ? Math.max(f.seg.a.x, f.seg.b.x) : Math.max(f.seg.a.y, f.seg.b.y);
    const open: [Mm, Mm, Id, WallKind][] = [];
    for (const g of galleries) {
      const r = g.rect;
      const near = h ? Math.min(Math.abs(r.y0 - line), Math.abs(r.y1 - line)) : Math.min(Math.abs(r.x0 - line), Math.abs(r.x1 - line));
      if (near > T.outer) continue;
      const a = Math.max(lo, h ? r.x0 : r.y0);
      const b = Math.min(hi, h ? r.x1 : r.y1);
      if (b - a >= 1000) open.push([a, b, g.id, 'gallery']);
    }
    // RFC 023 (Nutzer 06.11.2026: „Die massive Fassade zwischen Treppe und Laubengang sollte entfallen“): where a stair
    // tower stands in front of the gallery (core rect crosses the facade line), the stretch is open – no wall at all
    for (const c of asm.skeleton.cores) {
      const r = c.rect;
      const crosses = h ? r.y0 < line - T.outer && r.y1 > line + T.outer : r.x0 < line - T.outer && r.x1 > line + T.outer;
      if (!crosses) continue;
      const a = Math.max(lo, h ? r.x0 : r.y0);
      const b = Math.min(hi, h ? r.x1 : r.y1);
      if (b - a > 0) open.push([a, b, c.id, 'core']);
    }
    for (const g of loggias) {
      const r = g.rect;
      const near = h ? Math.min(Math.abs(r.y0 - line), Math.abs(r.y1 - line)) : Math.min(Math.abs(r.x0 - line), Math.abs(r.x1 - line));
      if (near > T.outer) continue;
      const a = Math.max(lo, h ? r.x0 : r.y0);
      const b = Math.min(hi, h ? r.x1 : r.y1);
      if (b - a > 0) open.push([a, b, g.id, 'parapet']);
    }
    open.sort((x, y) => x[0] - y[0]);
    const pieces: { lo: Mm; hi: Mm; gallery: Id | null; kind: WallKind }[] = [];
    let cur = lo;
    for (const [a, b, gid, kind] of open) {
      if (a > cur) pieces.push({ lo: cur, hi: a, gallery: null, kind: 'outer' });
      if (b > Math.max(a, cur)) pieces.push({ lo: Math.max(a, cur), hi: b, gallery: gid, kind });
      cur = Math.max(cur, b);
    }
    if (cur < hi) pieces.push({ lo: cur, hi, gallery: null, kind: 'outer' });
    // Nutzer 17.12.2026: „In den Laubengang-Mustern sollten die komischen Wandstummel und Fenster am Laubengang entfallen. Der Laubengang
    // ist eine einfache Aufsicht einer Dachfläche wie ein Balkon oder eine Dachterrasse.“ Die offene Seite läuft deshalb als eine
    // Brüstung durch: (a) das Reststück bis zur Gebäudeecke (Wanddicke, sonst ein Außenwandstummel) und (b) die Strecke vor dem
    // Treppenpodest zwischen zwei Galeriestücken (sonst eine Außenwand mit Fenster mitten im Laubengang) gehören zur Galerie.
    if (galleries.length) {
      const gal = (p: (typeof pieces)[number] | undefined) => !!p && p.kind === 'gallery';
      const coreFront = (a: Mm, b: Mm) => asm.skeleton.cores.some((c) => {
        const r = c.rect;
        const near = h ? Math.min(Math.abs(r.y0 - line), Math.abs(r.y1 - line)) : Math.min(Math.abs(r.x0 - line), Math.abs(r.x1 - line));
        return near <= T.outer && Math.min(b, h ? r.x1 : r.y1) - Math.max(a, h ? r.x0 : r.y0) >= (b - a) - T.outer;
      });
      pieces.forEach((p, i) => {
        if (p.kind !== 'outer') return;
        const prev = pieces[i - 1], next = pieces[i + 1];
        const stub = p.hi - p.lo <= T.outer + 5 && ((i === 0 && gal(next)) || (i === pieces.length - 1 && gal(prev)));
        const landing = gal(prev) && gal(next) && coreFront(p.lo, p.hi);
        if (stub || landing) Object.assign(p, { kind: 'gallery' as WallKind, gallery: (gal(prev) ? prev! : next!).gallery });
      });
      // aneinanderstoßende Galeriestücke zu einer Brüstung
      for (let i = pieces.length - 1; i > 0; i--) {
        const p = pieces[i]!, q = pieces[i - 1]!;
        if (p.kind === 'gallery' && q.kind === 'gallery' && Math.abs(q.hi - p.lo) < 1) {
          q.hi = p.hi;
          pieces.splice(i, 1);
        }
      }
    }
    const forward = h ? f.seg.a.x <= f.seg.b.x : f.seg.a.y <= f.seg.b.y;
    const pt = (t: Mm): Vec2 => (h ? { x: t, y: line } : { x: line, y: t });
    let nOuter = 0;
    let nPar = 0;
    for (const pc of forward ? pieces : [...pieces].reverse()) {
      const a = pt(forward ? pc.lo : pc.hi);
      const b = pt(forward ? pc.hi : pc.lo);
      if (pc.kind === 'core') continue; // open towards the stair tower
      if (pc.gallery === null) {
        const id = nOuter === 0 ? `wall:outer:${f.id}` : `wall:outer:${f.id}:${nOuter}`;
        nOuter++;
        floorWalls.push({ id, a, b, thickness: T.outer, kind: 'outer', sides: [null, null], openingIds: [] });
      } else if (pc.kind === 'parapet') {
        floorWalls.push({ id: `${LOGGIA_PARAPET_PREFIX}:${f.id}:${nPar++}`, a, b, thickness: PARAPET_THICKNESS, kind: 'parapet', sides: [null, pc.gallery], openingIds: [] });
      } else {
        floorWalls.push({ id: `wall:parapet:${f.id}:${nPar++}`, a, b, thickness: PARAPET_THICKNESS, kind: 'gallery', sides: [null, pc.gallery], openingIds: [] });
      }
    }
  }
  const unitWalls: Record<Id, Wall[]> = {};
  asm.placed.forEach((_, i) => (unitWalls[unitIdOf(i)] = []));
  const counters = new Map<string, number>();
  const next = (k: string) => {
    const n = counters.get(k) ?? 0;
    counters.set(k, n + 1);
    return n;
  };
  for (const r of merged) {
    const a: Vec2 = r.orient === 'h' ? { x: r.lo, y: r.coord } : { x: r.coord, y: r.lo };
    const b: Vec2 = r.orient === 'h' ? { x: r.hi, y: r.coord } : { x: r.coord, y: r.hi };
    if (r.owner !== null) {
      const [ta, tb] = r.tags.split('|') as [string, string];
      const w: Wall = { id: makeId('wall', r.owner, ta, tb, next(`u:${r.owner}`)), a, b, thickness: T[r.kind], kind: r.kind, sides: r.sides, openingIds: [] };
      (unitWalls[r.owner] as Wall[]).push(w);
    } else {
      const sub = r.kind === 'party' ? 'party' : r.tags.startsWith('loggia|') ? 'outer:loggia' : `${r.kind}:${r.tags.split('|')[1] ?? ''}`;
      floorWalls.push({ id: makeId('wall', sub, next(`f:${sub}`)), a, b, thickness: T[r.kind], kind: r.kind, sides: r.sides, openingIds: [] });
    }
  }
  return { floorWalls, unitWalls };
}
