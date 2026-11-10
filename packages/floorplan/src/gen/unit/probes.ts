import type { CostTerms, FurnitureProbe, Id, Mm, Mode, ProbeKind, ProfileView, Rect, RoomType, Segment } from '@/model';
import { roundScore } from '@/core';
import { containsRect, intersects } from '@/geom';
import { unitParams, type UnitParams } from './engine/params';
import { hasKitchen } from './engine/tags';

/** Room as seen by the furniture probes (frame neutral: works on rects of any frame; also used by gen/detail). */
export interface ProbeRoom {
  id: Id;
  type: RoomType;
  rects: Rect[];
  doorSegs: Segment[];
  windowSegs: Segment[];
}

interface Obj {
  /** size along the wall */
  a: Mm;
  /** depth from the wall */
  b: Mm;
  /** free zone in front of the object (depth) */
  front: Mm;
  /** free zone on both ends along the wall */
  sides: Mm;
  /** must not stand in front of windows (wardrobes, kitchen runs) */
  avoidWindows: boolean;
}

const DOOR_ZONE = 900;
const MAX_PLACEMENTS = 6;

function netRects(rs: readonly Rect[], wall: Mm): Rect[] {
  const h = Math.floor(wall / 2);
  return rs.map((r) => ({ x0: r.x0 + h, y0: r.y0 + h, x1: r.x1 - h, y1: r.y1 - h })).filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
}

/** Free zone in front of a door / window segment (both sides of the wall, depth d). */
function segZone(s: Segment, d: Mm): Rect {
  const x0 = Math.min(s.a.x, s.b.x);
  const x1 = Math.max(s.a.x, s.b.x);
  const y0 = Math.min(s.a.y, s.b.y);
  const y1 = Math.max(s.a.y, s.b.y);
  return x0 === x1 ? { x0: x0 - d, y0, x1: x0 + d, y1 } : { x0, y0: y0 - d, x1, y1: y0 + d };
}

/**
 * Wall-standing placements of an object in a net rect: back against each of the 4 walls, at both corners and
 * centred. The footprint includes the front zone and the side zones (clipped by walls). Returns the object rects.
 */
function place(n: Rect, o: Obj, blockers: readonly Rect[], windows: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  const W = n.x1 - n.x0;
  const H = n.y1 - n.y0;
  const tryAt = (obj: Rect, zone: Rect): void => {
    // object and its use zone (front and side clearances) must lie completely in the room
    if (!containsRect(n, obj) || !containsRect(n, zone)) return;
    const z = zone;
    for (const b of blockers) if (intersects(b, z)) return;
    if (o.avoidWindows) for (const w of windows) if (intersects(w, obj)) return;
    if (!out.some((r) => r.x0 === obj.x0 && r.y0 === obj.y0 && r.x1 === obj.x1 && r.y1 === obj.y1)) out.push(obj);
  };
  // back to S wall (y0), along x
  const alongX = (y0: Mm, dir: 1 | -1): void => {
    if (o.a > W || o.b + o.front > H) return;
    for (const x0 of [n.x0, n.x1 - o.a, n.x0 + Math.floor((W - o.a) / 2)]) {
      const obj = dir === 1 ? { x0, y0, x1: x0 + o.a, y1: y0 + o.b } : { x0, y0: y0 - o.b, x1: x0 + o.a, y1: y0 };
      const zone = dir === 1 ? { x0: x0 - o.sides, y0, x1: x0 + o.a + o.sides, y1: y0 + o.b + o.front } : { x0: x0 - o.sides, y0: y0 - o.b - o.front, x1: x0 + o.a + o.sides, y1: y0 };
      if (zone.y1 - zone.y0 > H) continue;
      tryAt(obj, zone);
    }
  };
  const alongY = (x0: Mm, dir: 1 | -1): void => {
    if (o.a > H || o.b + o.front > W) return;
    for (const y0 of [n.y0, n.y1 - o.a, n.y0 + Math.floor((H - o.a) / 2)]) {
      const obj = dir === 1 ? { x0, y0, x1: x0 + o.b, y1: y0 + o.a } : { x0: x0 - o.b, y0, x1: x0, y1: y0 + o.a };
      const zone = dir === 1 ? { x0, y0: y0 - o.sides, x1: x0 + o.b + o.front, y1: y0 + o.a + o.sides } : { x0: x0 - o.b - o.front, y0: y0 - o.sides, x1: x0, y1: y0 + o.a + o.sides };
      if (zone.x1 - zone.x0 > W) continue;
      tryAt(obj, zone);
    }
  };
  alongX(n.y0, 1);
  alongX(n.y1, -1);
  alongY(n.x0, 1);
  alongY(n.x1, -1);
  return out;
}

function placeAll(ns: readonly Rect[], o: Obj, blockers: readonly Rect[], windows: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const n of ns) for (const r of place(n, o, blockers, windows)) if (out.length < 64) out.push(r);
  return out;
}

/** Free rect (both orientations) inside one of the net rects. */
function freeRect(ns: readonly Rect[], a: Mm, b: Mm): Rect[] {
  const out: Rect[] = [];
  for (const n of ns) {
    for (const [w, h] of [
      [a, b],
      [b, a],
    ] as [Mm, Mm][]) {
      if (n.x1 - n.x0 >= w && n.y1 - n.y0 >= h) {
        out.push({ x0: n.x0, y0: n.y0, x1: n.x0 + w, y1: n.y0 + h });
        break;
      }
    }
    if (out.length) break;
  }
  return out;
}

function probe(roomId: Id, kind: ProbeKind, placements: Rect[], pass: boolean): FurnitureProbe {
  return { roomId, kind, placements: placements.slice(0, MAX_PLACEMENTS), pass, count: placements.length };
}

function areaOf(ns: readonly Rect[]): number {
  let a = 0;
  for (const n of ns) a += (n.x1 - n.x0) * (n.y1 - n.y0);
  return a;
}

/** Internal probe run with resolved parameters. */
export function runProbesP(rooms: readonly ProbeRoom[], unit: { zimmer: number; persons: number; mode: Mode }, pr: UnitParams): FurnitureProbe[] {
  const out: FurnitureProbe[] = [];
  const turning = pr.turning;
  let washingDone = false;
  const sorted = [...rooms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const r of sorted) {
    const ns = netRects(r.rects, pr.wall);
    if (!ns.length) continue;
    const doors = r.doorSegs.map((s) => segZone(s, DOOR_ZONE));
    const wins = r.windowSegs.map((s) => segZone(s, 200));
    const t = r.type;
    const tag = r.id.split(':').pop() ?? '';
    if (t === 'SCHLAFEN') {
      const sides = pr.bedSides[1];
      let beds = placeAll(ns, { a: pr.bedDouble[0], b: pr.bedDouble[1], front: pr.bedSides[0], sides, avoidWindows: false }, doors, wins);
      if (!beds.length) beds = placeAll(ns, { a: pr.bedDoubleMin[0], b: pr.bedDoubleMin[1], front: pr.bedSides[0], sides, avoidWindows: false }, doors, wins);
      const need = areaOf(ns) >= 12e6 ? 2 : 1;
      out.push(probe(r.id, 'bed', beds, beds.length >= need));
      const wr = placeAll(ns, { a: 1800, b: pr.wardrobeDepth, front: 800, sides: 0, avoidWindows: true }, doors, wins);
      out.push(probe(r.id, 'wardrobe', wr, wr.length > 0));
    } else if (t === 'ZIMMER' || t === 'SCHALTZIMMER') {
      const beds = placeAll(ns, { a: pr.bedSingle[1], b: pr.bedSingle[0], front: pr.bedSides[1], sides: 0, avoidWindows: false }, doors, wins);
      out.push(probe(r.id, 'bed', beds, beds.length >= 1));
      const wr = placeAll(ns, { a: 1000, b: pr.wardrobeDepth, front: 800, sides: 0, avoidWindows: true }, doors, wins);
      out.push(probe(r.id, 'wardrobe', wr, wr.length > 0));
    }
    if (t === 'WOHNEN' || t === 'WOHNKUECHE') {
      const sofa = placeAll(ns, { a: 2200, b: 900, front: 1500, sides: 0, avoidWindows: false }, doors, wins);
      out.push(probe(r.id, 'sofa', sofa, sofa.length > 0));
      const short = Math.max(...ns.map((n) => Math.min(n.x1 - n.x0, n.y1 - n.y0)));
      out.push(probe(r.id, 'tvWall', sofa.length ? sofa.slice(0, 1) : [], sofa.length > 0 && short >= 3000));
      let wbs: Rect[] = [];
      for (const [a, b] of pr.wbs) {
        wbs = freeRect(ns, a, b);
        if (wbs.length) break;
      }
      out.push(probe(r.id, 'wbsModule', wbs, wbs.length > 0 || !pr.wbs.length));
    }
    if (hasKitchen(tag, t)) {
      const modules = pr.kitchenModules[String(Math.min(7, Math.max(1, unit.zimmer)))] ?? 4.5;
      const L = Math.round((modules * pr.kitchenModuleW) / 125) * 125;
      const len = t === 'KOCHNISCHE' || (tag.includes('w') && unit.zimmer <= 1) ? Math.min(L, 2700) : L;
      let run = placeAll(ns, { a: len, b: 600, front: pr.workStrip, sides: 0, avoidWindows: true }, doors, wins);
      let lShape = false;
      if (!run.length) {
        // L-shaped run: two legs at a corner (each with work strip)
        for (const n of ns) {
          const w = n.x1 - n.x0;
          const h = n.y1 - n.y0;
          if (w >= 600 + pr.workStrip && h >= 600 + pr.workStrip && w + h - 600 >= len) {
            run = [{ x0: n.x0, y0: n.y0, x1: n.x0 + Math.min(w, len), y1: n.y0 + 600 }];
            lShape = true;
            break;
          }
        }
      }
      if (!run.length) {
        // two-row kitchen (Raumpilot Grundlagen S. 207, 03.11.2026): half the run on each of two opposite walls, the
        // room at least kitchenTwoRowW wide (2 × 0,60 m + 1,20 m between the rows)
        const half = Math.ceil(len / 2 / 125) * 125;
        for (const n of ns) {
          const w = n.x1 - n.x0;
          const h = n.y1 - n.y0;
          if (h >= pr.kitchenTwoRowW && w >= half) {
            run = [{ x0: n.x0, y0: n.y0, x1: n.x0 + half, y1: n.y0 + 600 }, { x0: n.x0, y0: n.y1 - 600, x1: n.x0 + half, y1: n.y1 }];
          } else if (w >= pr.kitchenTwoRowW && h >= half) {
            run = [{ x0: n.x0, y0: n.y0, x1: n.x0 + 600, y1: n.y0 + half }, { x0: n.x1 - 600, y0: n.y0, x1: n.x1, y1: n.y0 + half }];
          }
          if (run.length) {
            lShape = true;
            break;
          }
        }
      }
      out.push(probe(r.id, 'kitchenRun', run, run.length > 0));
      const strip = run.length && !lShape ? [run[0] as Rect] : run;
      out.push(probe(r.id, 'workStrip', strip, run.length > 0));
    }
    const withDining = t === 'ESSEN' || t === 'WOHNKUECHE' || (tag.split('+').includes('e') && (t === 'KUECHE' || t === 'WOHNEN'));
    if (withDining) {
      const d = pr.dining[String(Math.min(7, Math.max(1, unit.zimmer)))] ?? [1600, 1600];
      const fr = freeRect(ns, d[0], d[1]);
      out.push(probe(r.id, 'dining', fr, fr.length > 0));
    }
    if (t === 'DIELE') {
      const fr = freeRect(ns, pr.dieleFree[0], pr.dieleFree[1]);
      out.push(probe(r.id, 'dieleFree', fr, fr.length > 0));
      const g = placeAll(ns, { a: pr.garderobe[0], b: pr.garderobe[1], front: 900, sides: 0, avoidWindows: false }, doors, wins);
      out.push(probe(r.id, 'garderobe', g, g.length > 0));
    }
    if (turning && (t === 'DIELE' || t === 'BAD' || t === 'SCHLAFEN' || t === 'KUECHE' || t === 'WOHNEN' || t === 'WOHNKUECHE')) {
      const fr = freeRect(ns, turning[0], turning[1]);
      out.push(probe(r.id, 'turningCircle', fr, fr.length > 0));
    }
    if (pr.washingMachine && !washingDone && (t === 'BAD' || t === 'ABSTELL')) {
      const cands = sorted.filter((x) => x.type === 'BAD' || x.type === 'ABSTELL');
      let wm: Rect[] = [];
      for (const c of cands) {
        wm = placeAll(netRects(c.rects, pr.wall), { a: 600, b: 600, front: 900, sides: 0, avoidWindows: false }, c.doorSegs.map((s) => segZone(s, DOOR_ZONE)), []);
        if (wm.length) break;
      }
      out.push(probe(r.id, 'washingMachine', wm, wm.length > 0));
      washingDone = true;
    }
  }
  return out;
}

/** Public contract (module-contracts §4.7): furniture probes per DIN 18011 / Regelwerk B-05…B-07. */
export function runProbes(rooms: readonly ProbeRoom[], unit: { zimmer: number; persons: number; mode: Mode }, P: ProfileView): FurnitureProbe[] {
  return runProbesP(rooms, unit, unitParams(P));
}

/**
 * Cost of a failed probe. Nutzer 02.11.2026 („die Möblierung inkl. Mindestabstände gleich mitdenken“): bed, wardrobe,
 * sofa and dining place weigh several times what they did (0,6 / 0,15 / 0,2 / 0,3), so that a layout whose rooms
 * cannot be furnished loses against one that can; hard in BF/R mode (HARD_IN_BF).
 */
const WEIGHT: Record<ProbeKind, number> = {
  bed: 0.6,
  wardrobe: 0.15,
  kitchenRun: 0.5,
  workStrip: 0,
  dining: 0.3,
  sofa: 0.2,
  tvWall: 0.1,
  wbsModule: 0.3,
  dieleFree: 0.4,
  garderobe: 0.1,
  turningCircle: 0.8,
  washingMachine: 0.4,
  storageNiche: 0,
};

/** Probe kinds that are hard in BF/R mode (architektur-generator §4.11). */
export const HARD_IN_BF: ReadonlySet<ProbeKind> = new Set<ProbeKind>(['bed', 'turningCircle', 'dieleFree', 'washingMachine']);

/** Cost of failed probes (standard mode: cost only). */
export function furnitureCost(probes: readonly FurnitureProbe[]): { cost: number; terms: CostTerms } {
  const terms: CostTerms = {};
  for (const p of probes) {
    if (p.pass) continue;
    const k = `furn_${p.kind}`;
    terms[k] = (terms[k] ?? 0) + WEIGHT[p.kind];
  }
  let cost = 0;
  for (const k of Object.keys(terms).sort()) {
    terms[k] = roundScore(terms[k] as number);
    cost += terms[k] as number;
  }
  return { cost: roundScore(cost), terms };
}
