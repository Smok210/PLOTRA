/**
 * RFC 014 U4 § 6.1 step 1 – retrieval: the k most similar reference units for a slot by weighted situation-feature
 * distance (rules.json referenceMode.featureWeights) and the D4 orientation that fits the slot best (entrance side,
 * facade sides, entrance position, shafts, day side). Pure and deterministic: stable sort by (distance, id).
 */
import type { BoxSide, D4, Mm, Rect, ReferenceModeRules, SlotContext, Typology, Vec2 } from '@/model';
import { applyD4Point, applyD4Side, d4ToOrigin } from '@/geom';
import type { RefUnit, ReferenceLibrary } from './library';
import { orientUnit } from './adapt';

export const SIDES: readonly BoxSide[] = ['S', 'E', 'N', 'W'];
const SIDE_INDEX: Record<BoxSide, 0 | 1 | 2 | 3> = { S: 0, E: 1, N: 2, W: 3 };

/** Slot view of the retrieval (canonical frame of the context). */
export interface SlotView {
  box: Rect;
  W: Mm;
  D: Mm;
  /** facade length per side S, E, N, W (non-gallery facades) */
  facade: [Mm, Mm, Mm, Mm];
  entrySide: BoxSide;
  /** entry centre along its side as a fraction of the side length (from the low coordinate) */
  entryPos: number;
  shafts: Vec2[];
  daySide: BoxSide;
  targetM2: number;
  zimmer: number;
  lage: string;
  nFacadeSides: number;
  typology: Typology;
  /** distance of the entry centre to the nearest facade (m) */
  entranceFacadeDistM: number;
  /** entry centre on the entry line (notch-aware) */
  entryPoint: Vec2;
  voids: Rect[];
}

/**
 * Entry line of the canonical context: the box edge, or – where a notch (void) covers the box edge at the entry –
 * the void boundary (as gen/unit engine/frame resolveSideCoord).
 */
export function entryLine(ctx: SlotContext): { side: 'S' | 'N' | 'W' | 'E'; lo: number; hi: number; c: number } {
  const { side, interval } = ctx.entry;
  const box = ctx.box;
  const mid = (interval.lo + interval.hi) / 2;
  let c = side === 'S' ? box.y0 : side === 'N' ? box.y1 : side === 'W' ? box.x0 : box.x1;
  for (const v of ctx.voids) {
    if (side === 'S' && v.y0 === box.y0 && v.x0 <= mid && mid <= v.x1) c = v.y1;
    else if (side === 'N' && v.y1 === box.y1 && v.x0 <= mid && mid <= v.x1) c = v.y0;
    else if (side === 'W' && v.x0 === box.x0 && v.y0 <= mid && mid <= v.y1) c = v.x1;
    else if (side === 'E' && v.x1 === box.x1 && v.y0 <= mid && mid <= v.y1) c = v.x0;
  }
  return { side, lo: interval.lo, hi: interval.hi, c };
}

/** Labels of the canonical context (side labels on the box edge, interior rects). */
export function slotView(ctx: SlotContext): SlotView {
  const box = ctx.box;
  const W = box.x1 - box.x0;
  const D = box.y1 - box.y0;
  const facade: [Mm, Mm, Mm, Mm] = [0, 0, 0, 0];
  const facadePts: Vec2[] = [];
  for (const l of ctx.labels) {
    if (l.kind !== 'FACADE' || !l.side || (l.tags ?? []).includes('gallery')) continue;
    facade[SIDE_INDEX[l.side]] += l.interval.hi - l.interval.lo;
    const mid = (l.interval.lo + l.interval.hi) / 2;
    facadePts.push(sidePoint(box, l.side, mid));
  }
  const shafts: Vec2[] = ctx.labels.filter((l) => l.kind === 'SHAFT' && l.rect).map((l) => {
    const r = l.rect as Rect;
    return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  });
  const e = ctx.entry;
  const len = e.side === 'S' || e.side === 'N' ? W : D;
  const lo = e.side === 'S' || e.side === 'N' ? box.x0 : box.y0;
  const entryMid = (e.interval.lo + e.interval.hi) / 2;
  const ep = sidePoint(box, e.side, entryMid);
  let efd = Number.POSITIVE_INFINITY;
  for (const p of facadePts) efd = Math.min(efd, Math.hypot(p.x - ep.x, p.y - ep.y));
  const on = SIDES.filter((s) => facade[SIDE_INDEX[s]] >= 1500);
  return {
    box,
    W,
    D,
    facade,
    entrySide: e.side,
    entryPos: len > 0 ? (entryMid - lo) / len : 0.5,
    shafts,
    daySide: ctx.daySide,
    targetM2: ctx.targetArea,
    zimmer: ctx.rooms,
    lage: lageOf(on),
    nFacadeSides: on.length,
    typology: ctx.typology,
    entranceFacadeDistM: Number.isFinite(efd) ? efd / 1000 : 0,
    entryPoint: (() => {
      const el = entryLine(ctx);
      const m = (el.lo + el.hi) / 2;
      return el.side === 'S' || el.side === 'N' ? { x: m, y: el.c } : { x: el.c, y: m };
    })(),
    voids: ctx.voids.map((v) => ({ ...v })),
  };
}

function sidePoint(box: Rect, side: BoxSide, along: Mm): Vec2 {
  if (side === 'S') return { x: along, y: box.y0 };
  if (side === 'N') return { x: along, y: box.y1 };
  if (side === 'W') return { x: box.x0, y: along };
  return { x: box.x1, y: along };
}

/** Situation class of the facade sides (as situations.py LAGE). */
export function lageOf(on: readonly BoxSide[]): string {
  if (on.length === 0) return 'innen';
  if (on.length === 1) return 'einseitig';
  if (on.length === 3) return 'dreiseitig';
  if (on.length >= 4) return 'allseitig';
  const s = new Set(on);
  return (s.has('S') && s.has('N')) || (s.has('E') && s.has('W')) ? 'durchgesteckt' : 'Ecke';
}

const TYPOLOGY_DE: Record<Typology, string> = {
  Einspaenner: 'Einspänner', Zweispaenner: 'Zweispänner', Dreispaenner: 'Dreispänner', Vierspaenner: 'Vierspänner',
  Punkthaus: 'Punkthaus', Laubengang: 'Laubengang', Mittelgang: 'Mittelgang',
};

/** One D4 orientation of a reference unit in the slot (reference bbox → origin box of the transformed size). */
export interface Orientation {
  d4: D4;
  /** reference size after the transform (mm) */
  W: Mm;
  D: Mm;
  /** reference facade length per slot side S, E, N, W after the transform */
  facade: [Mm, Mm, Mm, Mm];
  entrance: Vec2;
  /** orientation mismatch (dimensionless, 0 = perfect) */
  cost: number;
  parts: { dims: number; facade: number; entry: number; shaft: number; day: number };
}

function frac(v: number, len: number): number {
  return len > 0 ? Math.min(1, v / len) : 0;
}

/** Slot-independent data of one D4 orientation of a reference unit (cached per unit). */
interface StaticOrientation {
  d4: D4;
  entrySide: BoxSide;
  W: Mm;
  D: Mm;
  facade: [Mm, Mm, Mm, Mm];
  entrance: Vec2;
  /** shaft centres in the oriented frame */
  shafts: Vec2[];
  /** bboxes of the living rooms in the oriented frame */
  living: Rect[];
}

const STATIC = new WeakMap<RefUnit, StaticOrientation[]>();

function staticOrientations(u: RefUnit): StaticOrientation[] {
  const hit = STATIC.get(u);
  if (hit) return hit;
  const out: StaticOrientation[] = [];
  const box: Rect = { x0: 0, y0: 0, x1: u.W, y1: u.D };
  for (let k = 0; k < 8; k++) {
    const d4 = k as D4;
    const t = d4ToOrigin(box, d4);
    const swap = k % 2 === 1;
    const facade: [Mm, Mm, Mm, Mm] = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) facade[SIDE_INDEX[applyD4Side(d4, SIDES[i] as BoxSide)]] += u.facade[i] as number;
    const shafts = u.shafts.map((r) => {
      let x = 0;
      let y = 0;
      for (const p of r) {
        x += p.x;
        y += p.y;
      }
      return applyD4Point(t, { x: x / r.length, y: y / r.length });
    });
    const living = u.rooms.filter((r) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE').map((r) => {
      const a = applyD4Point(t, { x: r.bbox.x0, y: r.bbox.y0 });
      const b2 = applyD4Point(t, { x: r.bbox.x1, y: r.bbox.y1 });
      return { x0: Math.min(a.x, b2.x), y0: Math.min(a.y, b2.y), x1: Math.max(a.x, b2.x), y1: Math.max(a.y, b2.y) };
    });
    out.push({ d4, entrySide: applyD4Side(d4, 'S'), W: swap ? u.D : u.W, D: swap ? u.W : u.D, facade, entrance: applyD4Point(t, u.entrance), shafts, living });
  }
  STATIC.set(u, out);
  return out;
}

/** The orientations of `u` whose entrance side is the slot's entry side, best first (cost, d4). */
export function orientations(u: RefUnit, s: SlotView): Orientation[] {
  const out: Orientation[] = [];
  for (const so of staticOrientations(u)) {
    if (so.entrySide !== s.entrySide) continue;
    const { d4, W, D, facade, entrance } = so;
    const dims = Math.abs(W / Math.max(1, s.W) - 1) + Math.abs(D / Math.max(1, s.D) - 1);
    let fac = 0;
    for (let i = 0; i < 4; i++) {
      const lenR = i % 2 === 0 ? W : D;
      const lenS = i % 2 === 0 ? s.W : s.D;
      fac += Math.abs(frac(facade[i] as number, lenR) - frac(s.facade[i] as number, lenS));
    }
    fac /= 2;
    const horiz = s.entrySide === 'S' || s.entrySide === 'N';
    const pos = horiz ? entrance.x / Math.max(1, W) : entrance.y / Math.max(1, D);
    const entry = Math.abs(pos - s.entryPos);
    let shaft = 0;
    if (s.shafts.length && so.shafts.length) {
      const diag = Math.hypot(s.W, s.D);
      for (const p of s.shafts) {
        let best = Number.POSITIVE_INFINITY;
        for (const c of so.shafts) best = Math.min(best, Math.hypot(s.box.x0 + (c.x * s.W) / Math.max(1, W) - p.x, s.box.y0 + (c.y * s.D) / Math.max(1, D) - p.y));
        shaft += best / diag;
      }
      shaft /= s.shafts.length;
    } else if (s.shafts.length) shaft = 0.5;
    // day side: the reference living room touches the slot day side with facade there
    let day = 0.5;
    if ((facade[SIDE_INDEX[s.daySide]] as number) > 0) {
      for (const bb of so.living) {
        const touch = s.daySide === 'S' ? bb.y0 <= 200 : s.daySide === 'N' ? bb.y1 >= D - 200 : s.daySide === 'W' ? bb.x0 <= 200 : bb.x1 >= W - 200;
        if (touch) day = 0;
      }
    }
    const cost = dims + fac + 0.5 * entry + 0.5 * shaft + 0.3 * day;
    out.push({ d4, W, D, facade: [...facade] as [Mm, Mm, Mm, Mm], entrance: { ...entrance }, cost, parts: { dims, facade: fac, entry, shaft, day } });
  }
  return out.sort((a, b) => a.cost - b.cost || a.d4 - b.d4);
}

export interface Retrieved {
  unit: RefUnit;
  orientation: Orientation;
  distance: number;
  /** 1 / (1 + distance) */
  similarity: number;
}

const DEFAULT_WEIGHTS: Record<string, number> = {
  net_area_target_m2: 1, depth_m: 1, frontage_m: 1, lage: 0.8, n_facade_sides: 0.6, entrance_facade_dist_m: 0.6,
  access_typology: 0.5, geometry_class: 0.5, shaft_position: 0.4, facade_pair_angle_deg: 0.3, day_facade_weight: 0.3,
};
/** weight of the orientation facade/entry mismatch in the distance (not a situation feature of the taxonomy) */
const ORIENT_WEIGHT = 1;

/**
 * k nearest reference units of the slot (same room count, net area within ± netAreaDelta, overall stretch within
 * the adaptation limits), stably sorted by (distance, id).
 */
export function retrieve(lib: ReferenceLibrary, s: SlotView, rules: ReferenceModeRules | undefined, k: number): Retrieved[] {
  const w = { ...DEFAULT_WEIGHTS, ...(rules?.featureWeights ?? {}) };
  const filter = (rules?.['filter'] ?? {}) as { netAreaDelta?: number };
  const areaDelta = typeof filter.netAreaDelta === 'number' ? filter.netAreaDelta : 0.25;
  const maxStretch = rules?.adaptation?.maxStretch ?? 0.15;
  const maxAreaDelta = rules?.adaptation?.maxAreaDelta ?? 0.15;
  const pool = lib.byZimmer.get(s.zimmer) ?? [];
  const typ = TYPOLOGY_DE[s.typology];
  const slotDepth = s.daySide === 'S' || s.daySide === 'N' ? s.D : s.W;
  const slotFront = s.daySide === 'S' || s.daySide === 'N' ? s.W : s.D;
  const wsum = Object.values(w).reduce((a, b) => a + b, 0) + ORIENT_WEIGHT;
  const out: Retrieved[] = [];
  for (const u of pool) {
    if (s.targetM2 > 0 && Math.abs(u.netAreaM2 - s.targetM2) / s.targetM2 > areaDelta) continue;
    const o = orientations(u, s)[0];
    if (!o) continue;
    const sx = s.W / Math.max(1, o.W);
    const sy = s.D / Math.max(1, o.D);
    // band stretch: rigid service bands keep their size, so the overall factor may exceed maxStretch a little
    if (Math.abs(sx - 1) > 2 * maxStretch || Math.abs(sy - 1) > 2 * maxStretch) continue;
    if (Math.abs(sx * sy - 1) > 2 * maxAreaDelta) continue;
    const f = u.features;
    const depth = s.daySide === 'S' || s.daySide === 'N' ? o.D : o.W;
    const front = s.daySide === 'S' || s.daySide === 'N' ? o.W : o.D;
    let d = 0;
    d += (w['net_area_target_m2'] ?? 0) * Math.min(2, Math.abs(u.netAreaM2 - s.targetM2) / Math.max(1, 0.15 * s.targetM2));
    d += (w['depth_m'] ?? 0) * Math.min(2, Math.abs(depth - slotDepth) / 2000);
    d += (w['frontage_m'] ?? 0) * Math.min(2, Math.abs(front - slotFront) / 2000);
    d += (w['lage'] ?? 0) * (f['lage'] === s.lage ? 0 : 1);
    d += (w['n_facade_sides'] ?? 0) * Math.min(1, Math.abs(Number(f['nfs'] ?? 0) - s.nFacadeSides) / 2);
    d += (w['entrance_facade_dist_m'] ?? 0) * Math.min(1, Math.abs(Number(f['efd'] ?? 0) - s.entranceFacadeDistM) / 3);
    d += (w['access_typology'] ?? 0) * (f['acc'] === typ ? 0 : 1);
    d += (w['geometry_class'] ?? 0) * (f['gcl'] === 'orthogonal' ? 0 : 1);
    d += (w['shaft_position'] ?? 0) * Math.min(1, 2 * o.parts.shaft);
    d += (w['day_facade_weight'] ?? 0) * o.parts.day * 2;
    d += (w['facade_pair_angle_deg'] ?? 0) * 0;
    d += ORIENT_WEIGHT * Math.min(2, o.parts.facade + 0.5 * o.parts.entry);
    const distance = Math.round((d / wsum) * 1e6) / 1e6;
    out.push({ unit: u, orientation: o, distance, similarity: Math.round((1 / (1 + 4 * distance)) * 1e4) / 1e4 });
  }
  const byDist = (a: Retrieved, b: Retrieved) => a.distance - b.distance || (a.unit.id < b.unit.id ? -1 : a.unit.id > b.unit.id ? 1 : 0);
  out.sort(byDist);
  // second stage: outline occupancy and entrance position for the best RERANK candidates, both orientations
  const head = out.slice(0, RERANK).map((x) => {
    let best: { o: Orientation; extra: number } | null = null;
    for (const o of orientations(x.unit, s)) {
      const extra = OCC_WEIGHT * occupancyMismatch(x.unit, o, s) + ENTRANCE_WEIGHT * entranceOffset(o, s) + WET_WEIGHT * wetOffset(x.unit, o, s);
      if (!best || extra < best.extra - 1e-12) best = { o, extra };
    }
    const distance = Math.round((x.distance + (best ? best.extra : 1) / (wsum + OCC_WEIGHT + ENTRANCE_WEIGHT + WET_WEIGHT)) * 1e6) / 1e6;
    return { unit: x.unit, orientation: best ? best.o : x.orientation, distance, similarity: Math.round((1 / (1 + 4 * distance)) * 1e4) / 1e4 };
  });
  head.sort(byDist);
  return head.slice(0, Math.max(0, k));
}

/** candidates re-ranked by occupancy/entrance (second stage) */
const RERANK = 24;
const OCC_WEIGHT = 3;
const ENTRANCE_WEIGHT = 1.5;
const OCC_N = 10;
const WET_WEIGHT = 2;
/** C-H8 reach of a bath to the shaft (design.shaftMaxDist.WC, mm) – beyond it the layout fails the exact evaluation */
const WET_REACH = 4000;

/**
 * Bath/WC position against the slot shafts (C-H8 is hard in the evaluation): for every wet room of the reference
 * (scaled into the slot) the gap to the nearest slot shaft beyond 1 m, relative to WET_REACH; ≥ 1 when a wet room
 * would lie beyond the reach. 0 when the slot has no shaft (the shaft plan follows the bath).
 */
export function wetOffset(u: RefUnit, o: Orientation, s: SlotView): number {
  if (!s.shafts.length) return 0;
  const t = d4ToOrigin({ x0: 0, y0: 0, x1: u.W, y1: u.D }, o.d4);
  let worst = 0;
  for (const r of u.rooms) {
    if (r.type !== 'BAD' && r.type !== 'WC') continue;
    const a = applyD4Point(t, { x: r.bbox.x0, y: r.bbox.y0 });
    const b = applyD4Point(t, { x: r.bbox.x1, y: r.bbox.y1 });
    const sx = s.W / Math.max(1, o.W);
    const sy = s.D / Math.max(1, o.D);
    const bb = { x0: s.box.x0 + Math.min(a.x, b.x) * sx, y0: s.box.y0 + Math.min(a.y, b.y) * sy, x1: s.box.x0 + Math.max(a.x, b.x) * sx, y1: s.box.y0 + Math.max(a.y, b.y) * sy };
    let gap = Number.POSITIVE_INFINITY;
    for (const p of s.shafts) gap = Math.min(gap, Math.max(0, bb.x0 - p.x, p.x - bb.x1) + Math.max(0, bb.y0 - p.y, p.y - bb.y1));
    worst = Math.max(worst, Math.max(0, gap - 1000) / WET_REACH);
  }
  return Math.min(2, worst);
}

function inRingR(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i] as Vec2;
    const b = ring[j] as Vec2;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Share of OCC_N × OCC_N sample points where the slot (box minus voids) and the uniformly scaled reference outline
 * (rooms + shafts) disagree – L-shapes, notches at the core, oblique or curved outlines.
 */
export function occupancyMismatch(u: RefUnit, o: Orientation, s: SlotView): number {
  const ou = orientUnit(u, o);
  const parts = [...ou.rooms.map((r) => ({ ring: r.ring, bbox: r.bbox })), ...ou.shafts];
  let bad = 0;
  for (let j = 0; j < OCC_N; j++) for (let i = 0; i < OCC_N; i++) {
    const x = s.box.x0 + ((i + 0.5) / OCC_N) * s.W;
    const y = s.box.y0 + ((j + 0.5) / OCC_N) * s.D;
    const inSlot = !s.voids.some((v) => x > v.x0 && x < v.x1 && y > v.y0 && y < v.y1);
    const p = { x: ((x - s.box.x0) * o.W) / Math.max(1, s.W), y: ((y - s.box.y0) * o.D) / Math.max(1, s.D) };
    const inRef = parts.some((q) => p.x >= q.bbox.x0 && p.x <= q.bbox.x1 && p.y >= q.bbox.y0 && p.y <= q.bbox.y1 && inRingR(p, q.ring));
    if (inSlot !== inRef) bad++;
  }
  return bad / (OCC_N * OCC_N);
}

/** Distance between the scaled reference entrance and the slot entry point, relative to the slot diagonal. */
export function entranceOffset(o: Orientation, s: SlotView): number {
  const ex = s.box.x0 + (o.entrance.x * s.W) / Math.max(1, o.W);
  const ey = s.box.y0 + (o.entrance.y * s.D) / Math.max(1, o.D);
  return Math.hypot(ex - s.entryPoint.x, ey - s.entryPoint.y) / Math.max(1, Math.hypot(s.W, s.D));
}
