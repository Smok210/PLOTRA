/**
 * Furniture probes on the detailed unit (EV-07, EV-08, DIN 18011): bed positions, kitchen run, dining rect, sofa / TV
 * wall, free Diele rect at the entrance, turning circle (BF/R), washing machine (BY + BF).
 *
 * Review round 1: the probes are REAL placements – per room the objects are placed one after another with mutual
 * exclusion (kitchen run + work strip, then dining, then sofa), never in a door swing zone or in front of a French
 * door (design.furnitureClearance, 0,90 m), and the kitchen run has the module length (kitchenModulesByRooms ×
 * kitchenModuleWidth) on the wall nearest to the unit's shaft. Failures are real (s_furn, rule B-07 / EV-18).
 * TODO(module-contracts §4.7 probes.ts): a free 0,90-m circulation path between the placed objects is not checked yet.
 */
import type { DetailedUnit, FurnitureProbe, Mm, PatternFurniture, ProfileView, Rect, Room, StorageRules, Vec2 } from '@/model';
import { mm, passageCheck } from '@/core';
import { unitPassageQuery } from '@/rules';
import { areaMm2, maxRectDecomposition, pointInPolygon } from '@/geom';
import { zimmerOf } from './util';

/** Door swing / French door clearance (design.furnitureClearance.standard). */
const SWING: Mm = 900;
/** Reichweite eines Türflügels über die Rohbaubreite hinaus, ab Wandachse: halbe Wand (Außenwand 0,35 m) und Zarge */
const LEAF_REACH: Mm = 200;
/** Scan step for free rects (dining, Diele). */
const STEP: Mm = 125;
/** Sofa 2,20 × 0,90 m with 1,20 m in front (EV-08) – [along the wall, depth, front]. */
const SOFA: readonly [Mm, Mm, Mm] = [2200, 900, 1200];
/** Free dining positions tried (corner / wall positions first, joint with the sofa). */
const DINING_CANDIDATES = 60;

function netRects(r: Room): Rect[] {
  try {
    return [...maxRectDecomposition(r.polygonNet)].sort((a, b) => areaMm2(b) - areaMm2(a) || a.x0 - b.x0 || a.y0 - b.y0);
  } catch {
    return [];
  }
}

const overlaps = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (n: Rect, r: Rect): boolean => r.x0 >= n.x0 && r.y0 >= n.y0 && r.x1 <= n.x1 && r.y1 <= n.y1;
const gap = (a: Rect, b: Rect): number => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);

function hasTag(r: Room, t: string): boolean {
  return r.tag === t || r.mergedTags.includes(t) || r.tag.split('+').includes(t);
}

/** Clearance zone of an opening (door / French door) of width w centred at c on a wall: depth d on both sides. */
function openingZone(c: Vec2, w: Mm, d: Mm, rooms: readonly Room[]): Rect {
  const half = Math.ceil(w / 2);
  // wall direction: the centre lies on a vertical edge of a room axis rect ⇒ vertical wall
  const vertical = rooms.some((r) => r.axisRects.some((q) => (q.x0 === c.x || q.x1 === c.x) && c.y >= q.y0 && c.y <= q.y1));
  return vertical ? { x0: c.x - d, y0: c.y - half, x1: c.x + d, y1: c.y + half } : { x0: c.x - half, y0: c.y - d, x1: c.x + half, y1: c.y + d };
}

interface WallObj { obj: Rect; zone: Rect }

/** Wall-standing positions of an a × b object (a along the wall) with a free zone of depth `front` in front of it. */
function wallPositions(n: Rect, a: Mm, b: Mm, front: Mm): WallObj[] {
  const out: WallObj[] = [];
  const W = n.x1 - n.x0;
  const H = n.y1 - n.y0;
  // corners and centre first (preferred), then every 250 mm along the wall
  const along = (len: Mm, size: Mm, o: Mm): Mm[] => {
    const xs = [o, o + len - size, o + Math.floor((len - size) / 2 / STEP) * STEP];
    for (let t = o + 2 * STEP; t + size < o + len; t += 2 * STEP) xs.push(t);
    return [...new Set(xs)];
  };
  if (a <= W && b + front <= H) {
    for (const x0 of along(W, a, n.x0)) {
      out.push({ obj: { x0, y0: n.y0, x1: x0 + a, y1: n.y0 + b }, zone: { x0, y0: n.y0, x1: x0 + a, y1: n.y0 + b + front } });
      out.push({ obj: { x0, y0: n.y1 - b, x1: x0 + a, y1: n.y1 }, zone: { x0, y0: n.y1 - b - front, x1: x0 + a, y1: n.y1 } });
    }
  }
  if (a <= H && b + front <= W) {
    for (const y0 of along(H, a, n.y0)) {
      out.push({ obj: { x0: n.x0, y0, x1: n.x0 + b, y1: y0 + a }, zone: { x0: n.x0, y0, x1: n.x0 + b + front, y1: y0 + a } });
      out.push({ obj: { x0: n.x1 - b, y0, x1: n.x1, y1: y0 + a }, zone: { x0: n.x1 - b - front, y0, x1: n.x1, y1: y0 + a } });
    }
  }
  return out;
}

/** Free axis rect a × b (either orientation) inside one of the net rects, scanned on the 125 grid. */
function freeRects(ns: readonly Rect[], a: Mm, b: Mm, blocked: readonly Rect[], max = 4, accept: (r: Rect) => boolean = () => true): Rect[] {
  const out: Rect[] = [];
  for (const n of ns) {
    const dims: [Mm, Mm][] = a === b ? [[a, b]] : [[a, b], [b, a]];
    for (const [w, h] of dims) {
      for (let y = n.y0; y + h <= n.y1 && out.length < max; y += STEP) {
        for (let x = n.x0; x + w <= n.x1 && out.length < max; x += STEP) {
          const r = { x0: x, y0: y, x1: x + w, y1: y + h };
          if (blocked.some((q) => overlaps(q, r)) || !accept(r)) continue;
          out.push(r);
        }
      }
    }
    if (out.length >= max) break;
  }
  return out;
}

/** Corner and wall-centred positions of an a × b rect (either orientation) in the net rects, not blocked. */
function wallRects(ns: readonly Rect[], a: Mm, b: Mm, blocked: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const n of ns) {
    for (const [w, h] of (a === b ? [[a, b]] : [[a, b], [b, a]]) as [Mm, Mm][]) {
      if (w > n.x1 - n.x0 || h > n.y1 - n.y0) continue;
      const mx = n.x0 + Math.floor((n.x1 - n.x0 - w) / 2 / STEP) * STEP;
      const my = n.y0 + Math.floor((n.y1 - n.y0 - h) / 2 / STEP) * STEP;
      for (const x of [n.x0, n.x1 - w, mx]) for (const y of [n.y0, n.y1 - h, my]) {
        if (x === mx && y === my && mx !== n.x0 && my !== n.y0) continue; // room centre: never preferred
        const r = { x0: x, y0: y, x1: x + w, y1: y + h };
        if (!blocked.some((q) => overlaps(q, r)) && !out.some((q) => q.x0 === r.x0 && q.y0 === r.y0 && q.x1 === r.x1 && q.y1 === r.y1)) out.push(r);
      }
    }
  }
  return out;
}

/** Wall run along a wardrobe niche at most this long (one built-in cupboard run, mm) [ANNAHME BKG-H]. */
const NICHE_WALL_MAX: Mm = 2400;
/** At most this many end niches (Flurenden) and wall niches (Garderobe) per Diele/Flur [ANNAHME BKG-H]. */
const NICHE_ENDS_MAX = 2;
const NICHE_WALLS_MAX = 1;

/** true if the whole segment just outside side `side` of strip s (offset 5 mm) lies outside the room = a wall. */
function sideIsWall(room: Room, s: Rect, side: 'S' | 'N' | 'W' | 'E'): boolean {
  const o = 5;
  const len = side === 'S' || side === 'N' ? s.x1 - s.x0 : s.y1 - s.y0;
  const n = Math.max(2, Math.ceil(len / STEP) + 1);
  for (let i = 0; i < n; i++) {
    const t = Math.min(len - 1, Math.max(1, Math.round((i * len) / (n - 1))));
    const pt = side === 'S' ? { x: s.x0 + t, y: s.y0 - o } : side === 'N' ? { x: s.x0 + t, y: s.y1 + o } : side === 'W' ? { x: s.x0 - o, y: s.y0 + t } : { x: s.x1 + o, y: s.y0 + t };
    if (pointInPolygon(pt, room.polygonNet)) return false;
  }
  return true;
}

/**
 * Conservative path check of a set of niches: every net rect m of the room, cut back by the niches that intersect
 * it (a niche spanning m across is an end cut, one at a side of m takes a full-length band of its depth), keeps both
 * sides ≥ keepPath. A niche intersecting m without touching one of its sides is rejected (it would stand in the way).
 */
function nichesKeepPath(ns: readonly Rect[], niches: readonly Rect[], keep: Mm): boolean {
  for (const n of ns) {
    const m = { ...n };
    for (const s of niches) {
      const I = { x0: Math.max(m.x0, s.x0), y0: Math.max(m.y0, s.y0), x1: Math.min(m.x1, s.x1), y1: Math.min(m.y1, s.y1) };
      if (I.x1 <= I.x0 || I.y1 <= I.y0) continue;
      const fullX = I.x0 === m.x0 && I.x1 === m.x1;
      const fullY = I.y0 === m.y0 && I.y1 === m.y1;
      if (fullY && (I.x0 === m.x0 || I.x1 === m.x1)) {
        if (I.x0 === m.x0) m.x0 = I.x1; else m.x1 = I.x0;
      } else if (fullX && (I.y0 === m.y0 || I.y1 === m.y1)) {
        if (I.y0 === m.y0) m.y0 = I.y1; else m.y1 = I.y0;
      } else if (I.y0 === m.y0) m.y0 = I.y1;
      else if (I.y1 === m.y1) m.y1 = I.y0;
      else if (I.x0 === m.x0) m.x0 = I.x1;
      else if (I.x1 === m.x1) m.x1 = I.x0;
      else return false;
      if (m.x1 - m.x0 < keep || m.y1 - m.y0 < keep) return false;
    }
  }
  return true;
}

/**
 * D1 (Fixer round 2, rules.json storage.niche): built-in cupboards in a Diele/Flur – end niches across a corridor end
 * („Flurende“, depth minDepth … maxDepth, the full corridor width ≤ 2,50 m) and one wardrobe run along a long wall
 * (depth minDepth, ≤ 2,40 m). Every niche stands against a wall over its whole back, keeps out of door / French door
 * clearance zones and the free rect at the entrance, and leaves a walkway ≥ keepPathWidth through every part of the
 * room (nichesKeepPath). Placements are LOCAL rects; their area counts as niche storage (core.nicheAreaM2).
 */
function storageNicheRects(room: Room, ns: readonly Rect[], blocked: readonly Rect[], nr: StorageRules['niche'], passes: (niches: readonly Rect[]) => boolean = () => true, where: (r: Rect) => boolean = () => true): Rect[] {
  const minD = mm(nr.minDepth);
  const maxD = Math.max(minD, mm(nr.maxDepth));
  const minW = mm(nr.minWidth);
  const keep = mm(nr.keepPathWidth);
  const out: Rect[] = [];
  const free = (r: Rect) => where(r) && !blocked.some((q) => overlaps(q, r)) && !out.some((q) => overlaps(q, r));
  // the exact passage test (EV-PASSAGE) last: a niche in the junction of two net rects passes the conservative per-rect check but
  // pinches the way – rejected here, a shallower or other niche is tried instead of dropping it afterwards (dropBlockingNiches)
  const ok = (r: Rect) => free(r) && nichesKeepPath(ns, [...out, r], keep) && passes([...out, r]);
  const sides = ['S', 'N', 'W', 'E'] as const;
  const strip = (n: Rect, side: (typeof sides)[number], d: Mm, a: Mm, b: Mm): Rect =>
    side === 'S' ? { x0: a, y0: n.y0, x1: b, y1: n.y0 + d } : side === 'N' ? { x0: a, y0: n.y1 - d, x1: b, y1: n.y1 }
      : side === 'W' ? { x0: n.x0, y0: a, x1: n.x0 + d, y1: b } : { x0: n.x1 - d, y0: a, x1: n.x1, y1: b };
  // 1. end niches: across a short side of a net rect that is a wall over its whole width
  let ends = 0;
  for (const n of ns) {
    for (const side of sides) {
      if (ends >= NICHE_ENDS_MAX) break;
      const across = side === 'S' || side === 'N';
      const L = across ? n.x1 - n.x0 : n.y1 - n.y0;
      const depthAvail = across ? n.y1 - n.y0 : n.x1 - n.x0;
      if (L > depthAvail || L > 2500 || L < minW) continue;
      const lo = across ? n.x0 : n.y0;
      for (let d = Math.floor(maxD / 50) * 50; d >= minD; d -= 50) {
        const s = strip(n, side, d, lo, lo + L);
        if (!sideIsWall(room, s, side)) break;
        if (ok(s)) {
          out.push(s);
          ends++;
          break;
        }
      }
    }
  }
  // 2. wardrobe run along a long wall (depth minDepth), the longest free wall stretch, ≤ NICHE_WALL_MAX
  let walls = 0;
  for (const n of ns) {
    if (walls >= NICHE_WALLS_MAX) break;
    let best: Rect | null = null;
    for (const side of sides) {
      const along = side === 'S' || side === 'N';
      const lo0 = along ? n.x0 : n.y0;
      const hi0 = along ? n.x1 : n.y1;
      const depthAvail = along ? n.y1 - n.y0 : n.x1 - n.x0;
      if (hi0 - lo0 < depthAvail || depthAvail < minD + keep) continue;
      // free runs on the 125 grid: wall behind, not blocked
      let runStart: number | null = null;
      for (let t = lo0; t <= hi0; t += STEP) {
        const cell = t + STEP <= hi0 ? strip(n, side, minD, t, t + STEP) : null;
        const good = cell !== null && free(cell) && sideIsWall(room, cell, side);
        if (good && runStart === null) runStart = t;
        if (!good && runStart !== null) {
          const a = runStart;
          const b = Math.min(t, a + NICHE_WALL_MAX);
          if (b - a >= minW) {
            const s = strip(n, side, minD, a, b);
            if ((!best || areaMm2(s) > areaMm2(best)) && ok(s)) best = s;
          }
          runStart = null;
        }
      }
    }
    if (best) {
      out.push(best);
      walls++;
    }
  }
  return out;
}

/** Schrankmöbel (Nischen) in Diele/Flur nur so nah an der Zone vor der Wohnungstür (mm, Eingangsbereich) */
const ENTRY_NICHE_REACH: Mm = 1250;

/** depth of the keep-free zone on both sides of an open edge (passage width, RFC 014 EV-PASSAGE) */
const OPEN_ZONE = 900;

/** Removes storage-niche placements of walkable rooms until EV-PASSAGE holds (mutates `probes`). */
function dropBlockingNiches(u: DetailedUnit, probes: FurnitureProbe[]): void {
  const check = (): boolean => {
    const q = unitPassageQuery({ ...u, probes }, u.mode);
    return !q || passageCheck(q).ok;
  };
  if (check()) return;
  const cands: { p: FurnitureProbe; r: Rect }[] = [];
  for (const p of probes) if (p.kind === 'storageNiche') for (const r of p.placements) cands.push({ p, r });
  cands.sort((a, b) => areaMm2(b.r) - areaMm2(a.r) || a.r.x0 - b.r.x0 || a.r.y0 - b.r.y0);
  for (const c of cands) {
    c.p.placements = c.p.placements.filter((r) => r !== c.r);
    c.p.count = c.p.placements.length;
    if (check()) break;
  }
  for (let i = probes.length - 1; i >= 0; i--) {
    const p = probes[i] as FurnitureProbe;
    if (p.kind === 'storageNiche' && p.placements.length === 0 && cands.some((c) => c.p === p)) probes.splice(i, 1);
  }
}

/** Furniture probes of a detailed unit (LOCAL placements). `shafts` (LOCAL) steer the kitchen run towards the riser. */
/** Mitte der längsten gemeinsamen Kante zweier Räume (Achsrechtecke), null ohne Berührung */
function sharedMid(a: Room, b: Room): Vec2 | null {
  let best: { l: number; p: Vec2 } | null = null;
  for (const p of a.axisRects) for (const q of b.axisRects) {
    if (p.x1 === q.x0 || q.x1 === p.x0) {
      const lo = Math.max(p.y0, q.y0);
      const hi = Math.min(p.y1, q.y1);
      if (hi > lo && (!best || hi - lo > best.l)) best = { l: hi - lo, p: { x: p.x1 === q.x0 ? p.x1 : p.x0, y: (lo + hi) / 2 } };
    }
    if (p.y1 === q.y0 || q.y1 === p.y0) {
      const lo = Math.max(p.x0, q.x0);
      const hi = Math.min(p.x1, q.x1);
      if (hi > lo && (!best || hi - lo > best.l)) best = { l: hi - lo, p: { x: (lo + hi) / 2, y: p.y1 === q.y0 ? p.y1 : p.y0 } };
    }
  }
  return best?.p ?? null;
}

/** Abstand eines Rechtecks zu einem Punkt (0 innerhalb) */
const distTo = (r: Rect, p: Vec2): number => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));

export function runDetailProbes(u: DetailedUnit, P: ProfileView, shafts: readonly Rect[] = [], hints: readonly PatternFurniture[] = []): FurnitureProbe[] {
  const out: FurnitureProbe[] = [];
  const zi = zimmerOf(u.unitType);
  const bed = P.get('design.bed');
  const clr = P.tryGet('design.furnitureClearance') as { bedSides?: Record<string, [number, number]> } | undefined;
  const sideKey = u.mode === 'standard' ? 'standard' : u.mode;
  const sides = clr?.bedSides?.[sideKey] ?? clr?.bedSides?.['standard'] ?? [0.9, 0.7];
  const access = mm(sides[0]);
  const otherSide = mm(sides[1]);
  const moduleW = mm(P.tryGet('design.kitchenModuleWidth') ?? 0.6);
  const modules = (P.tryGet('design.kitchenModulesByRooms') ?? {})[String(zi)] ?? 4.5;
  const runLen = Math.round((modules * moduleW) / STEP) * STEP;
  const strip = mm(P.tryGet('design.kitchenWorkStripDepth') ?? 1.2);
  const runDepth = 600;
  const ownShafts = shafts.length ? shafts : [];

  // clearance zones of every door and French door of the unit (LOCAL)
  const doorZones = new Map<string, { id: string; r: Rect }[]>();
  const addZone = (roomId: string, id: string, r: Rect) => doorZones.set(roomId, [...(doorZones.get(roomId) ?? []), { id, r }]);
  for (const d of u.doors) {
    const z = openingZone(d.center, d.roughWidth, SWING, u.rooms);
    for (const rid of d.between) addZone(rid, d.id, z);
  }
  for (const w of u.windows) if (w.isFrenchDoor) addZone(w.roomId, w.id, openingZone(w.center, w.roughWidth, SWING, u.rooms));
  // RFC 014 (U3a): an open edge (Diele–Flur, Wohnflur) is a passage – nothing stands in front of it on either side
  for (const o of u.openings) {
    const vertical = o.seg.a.x === o.seg.b.x;
    const lo = vertical ? Math.min(o.seg.a.y, o.seg.b.y) : Math.min(o.seg.a.x, o.seg.b.x);
    const hi = vertical ? Math.max(o.seg.a.y, o.seg.b.y) : Math.max(o.seg.a.x, o.seg.b.x);
    const z: Rect = vertical ? { x0: o.seg.a.x - OPEN_ZONE, y0: lo, x1: o.seg.a.x + OPEN_ZONE, y1: hi } : { x0: lo, y0: o.seg.a.y - OPEN_ZONE, x1: hi, y1: o.seg.a.y + OPEN_ZONE };
    for (const rid of o.between) addZone(rid, o.id, z);
  }
  const entrance = u.doors.find((d) => d.kind === 'entrance');
  // Muster aus Plan (Dok. 131 Ebene 5): gemerkter Ort eines Möbels = Punkt an der Grenze zum Nachbarraum bzw. an der Wohnungstür
  const hintAt = (room: Room, kind: PatternFurniture['kind']): Vec2 | null => {
    const h = hints.find((x) => x.kind === kind && hasTag(room, x.tag));
    if (!h) return null;
    if (h.near === 'EINGANG') return entrance?.center ?? null;
    const nb = u.rooms.find((x) => x.id !== room.id && hasTag(x, h.near));
    return nb ? sharedMid(room, nb) : null;
  };

  for (const room of [...u.rooms].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const ns = netRects(room);
    if (!ns.length) continue;
    const blocked: Rect[] = (doorZones.get(room.id) ?? []).map((z) => z.r);
    const place = (a: Mm, b: Mm, front: Mm, rank?: (o: WallObj) => number): WallObj[] => {
      const c = ns.flatMap((n) => wallPositions(n, a, b, front).filter((p) => inside(n, p.zone)))
        .filter((p) => !blocked.some((q) => overlaps(q, p.zone)));
      return rank ? c.sort((x, y) => rank(x) - rank(y) || x.obj.x0 - y.obj.x0 || x.obj.y0 - y.obj.y0) : c;
    };

    if (room.type === 'SCHLAFEN' || room.type === 'ZIMMER' || room.type === 'SCHALTZIMMER') {
      const dbl = room.type === 'SCHLAFEN';
      const [bw, bl] = (dbl ? bed.double : bed.single).map((x) => mm(x)) as [Mm, Mm];
      // head against a wall; access zone at the foot and the sides (single bed: one long side at the wall)
      const hb = hintAt(room, 'bed');
      const pos = place(bw + (dbl ? access + otherSide : access), bl, otherSide, hb ? (o) => distTo(o.obj, hb) : undefined);
      const placements = pos.slice(0, 6).map((p) => p.obj);
      out.push({ roomId: room.id, kind: 'bed', placements, pass: placements.length > 0, count: pos.length });
    }

    const kitchen = hasTag(room, 'k') || room.type === 'KUECHE' || room.type === 'WOHNKUECHE' || room.type === 'KOCHNISCHE';
    if (kitchen) {
      const len = room.type === 'KOCHNISCHE' || zi <= 1 ? Math.min(runLen, 2700) : runLen;
      // the run stands on the wall nearest to the shaft (sink reach, C-H8)
      const shaftDist = (o: WallObj) => (ownShafts.length ? Math.min(...ownShafts.map((s) => gap(o.obj, s))) : 0);
      const hk = hintAt(room, 'kitchenRun');
      let pos = place(len, runDepth, strip, hk ? (o) => distTo(o.obj, hk) : shaftDist);
      let run: Rect[] = pos.length ? [pos[0]!.obj] : [];
      // Nutzer 24.11.2026 („Küche als Kochnische zwischen Bad und Fassade, da diese Fläche sonst schwer nutzbar ist“): hat die
      // Wohnküche eine Nische (kleines Teilrechteck, z. B. der Fortsatz am Ende des Flurbands einer Eckwohnung), steht die Küche dort
      // als Winkel – der übrige Raum bleibt für Essen und Wohnen
      if (room.type === 'WOHNKUECHE' && ns.length > 1) {
        // Nische = Teil eines kleineren Maximalrechtecks außerhalb des größten (die Maximalrechtecke überlappen sich)
        const main = ns[0]!;
        const niches = ns.slice(1).flatMap((n) => minusRect(n, main));
        for (const n of niches.sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))) {
          const W = n.x1 - n.x0;
          const H = n.y1 - n.y0;
          if (W < runDepth + strip || H < runDepth + strip || Math.max(W, H) > NICHE_MAX) continue;
          // Winkel an der Ecke der Nische, die am weitesten von der Öffnung zum Hauptraum liegt (Schenkel an zwei Wänden)
          const opts = nicheCorners(n, runDepth, len);
          const hit = opts.find((o) => !blocked.some((q) => overlaps(q, o.zone[0]) || overlaps(q, o.zone[1])) && o.legs.every((leg) => backOnWall(room, leg, n)));
          if (!hit) continue;
          run = hit.legs;
          pos = [{ obj: hit.legs[0], zone: hit.zone[0] }, { obj: hit.legs[1], zone: hit.zone[1] }] as typeof pos;
          break;
        }
      }
      if (!run.length) {
        // L-shaped run: two legs at a corner (each leg with the work strip in front)
        for (const n of ns) {
          const W = n.x1 - n.x0;
          const H = n.y1 - n.y0;
          const legA = Math.min(W, len - runDepth);
          const legB = len - legA + runDepth;
          if (legA < 1200 || legB > H || W < runDepth + strip || H < runDepth + strip) continue;
          const a: Rect = { x0: n.x0, y0: n.y0, x1: n.x0 + legA, y1: n.y0 + runDepth };
          const b: Rect = { x0: n.x0, y0: n.y0 + runDepth, x1: n.x0 + runDepth, y1: n.y0 + legB };
          const za: Rect = { ...a, y1: a.y1 + strip };
          const zb: Rect = { ...b, x1: b.x1 + strip };
          if (blocked.some((q) => overlaps(q, za) || overlaps(q, zb))) continue;
          run = [a, b];
          pos = [{ obj: a, zone: za }, { obj: b, zone: zb }];
          break;
        }
      }
      if (!run.length) {
        // two-row kitchen (rules.json KUECHE.minWidthTwoRow 2,40 m, Raumpilot Grundlagen S. 207): half the run on each of
        // two opposite walls with the work strip between them
        const twoRow = mm(P.room('KUECHE').minWidthTwoRow ?? 2.4);
        const half = Math.ceil(len / 2 / STEP) * STEP;
        for (const n of ns) {
          const W = n.x1 - n.x0;
          const H = n.y1 - n.y0;
          let a: Rect | null = null;
          let b: Rect | null = null;
          if (H >= twoRow && W >= half) {
            a = { x0: n.x0, y0: n.y0, x1: n.x0 + half, y1: n.y0 + runDepth };
            b = { x0: n.x0, y0: n.y1 - runDepth, x1: n.x0 + half, y1: n.y1 };
          } else if (W >= twoRow && H >= half) {
            a = { x0: n.x0, y0: n.y0, x1: n.x0 + runDepth, y1: n.y0 + half };
            b = { x0: n.x1 - runDepth, y0: n.y0, x1: n.x1, y1: n.y0 + half };
          }
          if (!a || !b) continue;
          const between: Rect = H >= twoRow && W >= half ? { x0: n.x0, y0: a.y1, x1: n.x0 + half, y1: b.y0 } : { x0: a.x1, y0: n.y0, x1: b.x0, y1: n.y0 + half };
          if (blocked.some((q) => overlaps(q, a) || overlaps(q, b))) continue;
          run = [a, b];
          pos = [{ obj: a, zone: between }, { obj: b, zone: between }];
          break;
        }
      }
      const pass = run.length > 0;
      out.push({ roomId: room.id, kind: 'kitchenRun', placements: run, pass, count: run.length ? 1 : 0 });
      if (pass) for (const p of pos.slice(0, run.length)) blocked.push(p.zone);
    }

    const dining = hasTag(room, 'e') || room.type === 'ESSEN' || room.type === 'WOHNKUECHE'
      || (room.type === 'WOHNEN' && !u.rooms.some((x) => x.id !== room.id && (hasTag(x, 'e') || x.type === 'ESSEN')));
    if (dining) {
      const d = (P.tryGet('design.diningRectByRooms') ?? {})[String(zi)] ?? [1.8, 2.7];
      const cands = [...wallRects(ns, mm(d[0]), mm(d[1]), blocked), ...freeRects(ns, mm(d[0]), mm(d[1]), blocked, DINING_CANDIDATES)];
      // review round 2: the dining rect stands in a corner / along a wall and leaves room for the sofa (joint
      // search in living rooms) – the first free rect of the scan used to block the middle of a Wohnküche
      const contact = (r: Rect) => ns.reduce((a, n) => a + Number(r.x0 === n.x0) + Number(r.x1 === n.x1) + Number(r.y0 === n.y0) + Number(r.y1 === n.y1), 0);
      const hd = hintAt(room, 'dining');
      // gemerkter Ort (Muster aus Plan): nächste Lage zuerst, dann Wand-/Eckkontakt
      const ranked = cands.map((r, i) => ({ r, i, c: contact(r), d: hd ? Math.round(distTo(r, hd) / STEP) : 0 })).sort((a, b) => a.d - b.d || b.c - a.c || a.i - b.i).map((x) => x.r);
      const living = room.type === 'WOHNEN' || room.type === 'WOHNKUECHE';
      let pick = ranked[0];
      if (living) {
        for (const r of ranked) {
          blocked.push(r);
          const ok = place(SOFA[0], SOFA[1], SOFA[2]).length > 0;
          blocked.pop();
          if (ok) { pick = r; break; }
        }
      }
      const fr = pick ? [pick] : [];
      out.push({ roomId: room.id, kind: 'dining', placements: fr, pass: fr.length > 0, count: fr.length });
      if (pick) blocked.push(pick);
    }

    if (room.type === 'WOHNEN' || room.type === 'WOHNKUECHE') {
      const hs = hintAt(room, 'sofa');
      const pos = place(SOFA[0], SOFA[1], SOFA[2], hs ? (o) => distTo(o.obj, hs) : undefined);
      const sofa = pos.length ? [pos[0]!.obj] : [];
      out.push({ roomId: room.id, kind: 'sofa', placements: sofa, pass: sofa.length > 0, count: pos.length });
      if (pos[0]) blocked.push(pos[0].zone);
      // TV wall opposite the sofa at ≥ 3 m viewing distance
      const n = ns[0] as Rect;
      const tvPass = sofa.length > 0 && Math.min(n.x1 - n.x0, n.y1 - n.y0) >= 3000;
      out.push({ roomId: room.id, kind: 'tvWall', placements: [], pass: tvPass, count: tvPass ? 1 : 0 });
    }

    if (room.type === 'DIELE') {
      const fr0 = P.tryGet('design.diele')?.freeRect ?? [1.4, 1.7];
      const turn = u.mode !== 'standard' ? (P.tryGet('design.turningArea') ?? {})[u.mode === 'R' ? 'R' : 'standard'] : undefined;
      const a = mm(Math.max(fr0[0], turn?.[0] ?? 0));
      const b = mm(Math.max(fr0[1], turn?.[1] ?? 0));
      // EV-18 / REF-08: the free rect lies at the entrance (touches the entrance door's clearance zone); the door
      // swing itself may sweep it
      const ez = entrance && entrance.between.includes(room.id) ? openingZone(entrance.center, entrance.roughWidth, SWING, u.rooms) : null;
      // movement areas may overlap door swings (DIN 18040-2): only the position at the entrance is required
      const fr = freeRects(ns, a, b, [], 1, (r) => !ez || gap(r, ez) === 0);
      out.push({ roomId: room.id, kind: 'dieleFree', placements: fr, pass: fr.length > 0, count: fr.length });
      blocked.push(...fr);
      if (ez) blocked.push(ez);
    }

    // D1 (Fixer round 2): niches / built-in cupboards at Diele and Flur ends (rules.json storage.niche)
    const nicheRules = P.tryGet('design.storage')?.niche;
    if (nicheRules && (nicheRules.where as readonly string[]).includes(room.type)) {
      const passOf = (pr: readonly FurnitureProbe[]) => { const q = unitPassageQuery({ ...u, probes: [...pr] }, u.mode); return !q || passageCheck(q).ok; };
      // only when the unit passes without this room's niches (else the test says nothing about them)
      const passes = passOf(out) ? (rs: readonly Rect[]) => passOf([...out, { roomId: room.id, kind: 'storageNiche', placements: [...rs], pass: true, count: rs.length }]) : undefined;
      // der Türflügel schlägt über die Zone SWING (0,90 m ab Wandachse) hinaus: Flügel (≈ Rohbaubreite) + halbe Wand, damit der
      // Nischenschrank nicht im Aufschlag steht (MOEBEL-TUER der Abstandsprüfung)
      const leaves = u.doors.filter((d) => d.swingInto === room.id && d.swing !== 'sliding').map((d) => openingZone(d.center, d.roughWidth, d.roughWidth + LEAF_REACH, u.rooms));
      // Schrankmöbel nur im Eingangsbereich (Nutzer 23.11.2026): eine Nische reicht bis höchstens ENTRY_NICHE_REACH an die Zone vor der
      // Wohnungstür heran; Räume ohne Wohnungstür (Flur) bekommen keine
      const ezN = entrance && entrance.between.includes(room.id) ? openingZone(entrance.center, entrance.roughWidth, SWING, u.rooms) : null;
      const nearEntry = (r: Rect) => !!ezN && gap(r, ezN) <= ENTRY_NICHE_REACH;
      const niches = storageNicheRects(room, ns, [...blocked, ...leaves], nicheRules, passes, nearEntry);
      if (niches.length) out.push({ roomId: room.id, kind: 'storageNiche', placements: niches, pass: true, count: niches.length });
    }

    if (u.mode !== 'standard' && room.type === 'BAD') {
      const t = (P.tryGet('design.turningArea') ?? {})[u.mode === 'R' ? 'R' : 'standard'] ?? [1.2, 1.2];
      const fr = freeRects(ns, mm(t[0]), mm(t[1]), [], 1);
      out.push({ roomId: room.id, kind: 'turningCircle', placements: fr, pass: fr.length > 0, count: fr.length });
    }
  }
  // RFC 014 (U3a) EV-PASSAGE: built-in niches of Diele/Flur never pinch the path from the entrance to a door – the
  // niches are dropped (largest first) until the free circulation polygon passes (same test as the report)
  dropBlockingNiches(u, out);
  const bf = P.tryGet('law.barrierFree');
  // Muster aus Plan (Nutzer 17.12.2026: Waschmaschine im Abstellraum): der Raum ist festgelegt, die Probe gilt in allen Modi
  const wmHint = hints.find((x) => x.kind === 'washingMachine');
  const wmRoom = wmHint ? u.rooms.find((x) => hasTag(x, wmHint.tag)) : undefined;
  if (wmRoom || (bf?.washingMachineSpace && u.mode !== 'standard')) {
    const host = wmRoom ?? u.rooms.find((x) => x.type === 'ABSTELL') ?? u.rooms.find((x) => x.type === 'BAD');
    if (host) {
      const ns = netRects(host);
      const fr = freeRects(ns, 600, 600, (doorZones.get(host.id) ?? []).map((z) => z.r), 1);
      const pass = fr.length > 0 && host.areaNet >= P.room(host.type).effMinArea + 0.36;
      out.push({ roomId: host.id, kind: 'washingMachine', placements: fr, pass, count: pass ? 1 : 0 });
    }
  }
  return out;
}


/** größte Kantenlänge einer Nische der Wohnküche, in der die Küche als Winkel steht (mm) */
const NICHE_MAX = 3600;

/**
 * Winkelküche in einer Nische (W × H): Schenkel A über die ganze Breite an einer Längswand, Schenkel B an einer Querwand bis zur
 * Zeilenlänge, je Ecke und Ausrichtung eine Lage; davor je 1,20 m Arbeitsfläche
 */
function nicheCorners(n: Rect, d: Mm, len: Mm): { legs: [Rect, Rect]; zone: [Rect, Rect] }[] {
  const strip = 1200;
  const out: { legs: [Rect, Rect]; zone: [Rect, Rect] }[] = [];
  for (const flip of [false, true]) {
    // im gedrehten Fall: A längs y, B längs x
    const W = flip ? n.y1 - n.y0 : n.x1 - n.x0;
    const H = flip ? n.x1 - n.x0 : n.y1 - n.y0;
    const LA = W;
    const LB = Math.min(H - d, Math.max(600, len - LA));
    if (LB < 600 || H < d + 600 || W < d + strip) continue;
    for (const sx of [0, 1]) for (const sy of [0, 1]) {
      // lokale Koordinaten u (längs A), v (quer)
      const a = { u0: 0, u1: LA, v0: sy ? H - d : 0, v1: sy ? H : d };
      const b = { u0: sx ? W - d : 0, u1: sx ? W : d, v0: sy ? H - d - LB : d, v1: sy ? H - d : d + LB };
      const za = { u0: sx ? 0 : d, u1: sx ? W - d : W, v0: sy ? a.v0 - strip : a.v1, v1: sy ? a.v0 : a.v1 + strip };
      const zb = { u0: sx ? b.u0 - strip : b.u1, u1: sx ? b.u0 : b.u1 + strip, v0: b.v0, v1: b.v1 };
      const toR = (q: { u0: number; u1: number; v0: number; v1: number }): Rect => flip
        ? { x0: n.x0 + q.v0, x1: n.x0 + q.v1, y0: n.y0 + q.u0, y1: n.y0 + q.u1 }
        : { x0: n.x0 + q.u0, x1: n.x0 + q.u1, y0: n.y0 + q.v0, y1: n.y0 + q.v1 };
      out.push({ legs: [toR(a), toR(b)], zone: [toR(za), toR(zb)] });
    }
  }
  return out;
}

/** Teil von `a` außerhalb von `b` (achsparallel, höchstens vier Stücke) */
function minusRect(a: Rect, b: Rect): Rect[] {
  if (!overlaps(a, b)) return [a];
  const out: Rect[] = [];
  if (a.y0 < b.y0) out.push({ ...a, y1: b.y0 });
  if (a.y1 > b.y1) out.push({ ...a, y0: b.y1 });
  const y0 = Math.max(a.y0, b.y0);
  const y1 = Math.min(a.y1, b.y1);
  if (a.x0 < b.x0) out.push({ x0: a.x0, x1: b.x0, y0, y1 });
  if (a.x1 > b.x1) out.push({ x0: b.x1, x1: a.x1, y0, y1 });
  return out.filter((r) => r.x1 - r.x0 > 0 && r.y1 - r.y0 > 0);
}

/** Schenkel steht mit dem Rücken an einer Wand: eine Kante auf dem Rand der Nische, dahinter liegt nicht mehr der Raum */
function backOnWall(room: Room, leg: Rect, n: Rect): boolean {
  const E = 80;
  const cx = (leg.x0 + leg.x1) / 2;
  const cy = (leg.y0 + leg.y1) / 2;
  const tests: Vec2[] = [];
  if (leg.y0 === n.y0) tests.push({ x: cx, y: leg.y0 - E });
  if (leg.y1 === n.y1) tests.push({ x: cx, y: leg.y1 + E });
  if (leg.x0 === n.x0) tests.push({ x: leg.x0 - E, y: cy });
  if (leg.x1 === n.x1) tests.push({ x: leg.x1 + E, y: cy });
  const long = Math.abs(leg.x1 - leg.x0) >= Math.abs(leg.y1 - leg.y0);
  // Rücken = eine Längskante des Schenkels
  return tests.some((p) => (long ? p.x === cx : p.y === cy) && !pointInPolygon(p, room.polygonNet));
}
