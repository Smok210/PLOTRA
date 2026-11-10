/**
 * Situationserkennung S6+ (design/strategie-engine.md §4): Merkmalsvektor eines Wohnungs-Slots im Vokabular des
 * Katalogs (`features`), berechnet aus dem kanonischen SlotContext und – wenn vorhanden – einem Polygon-Slot
 * (`SlotGeometry`, §3 M-D1). Dieselben Definitionen wie datapipeline/bkgh_data/situations.py (polygon.ts, Paritätstest).
 *
 * Kein Rückgriff auf Daten einzelner Pläne. Merkmale sind quantisiert (§11: Längen 125 mm, Winkel 0,5°, Gewichte
 * 0,01, Flächen 0,1 m²), damit Bedingungen nicht an Fließkommaresten hängen. `null` = nicht bestimmbar (die Klausel
 * wird „unbekannt“, die Strategie höchstens „eingeschränkt“).
 *
 * Auch der Referenzmodus (RFC 014 §6.1, WP-E9) nutzt diese Merkmale als Abstandsvektor.
 */
import type { BoxSide, FundingId, KitchenMode, Mode, Polygon, Rect, SlotContext, Typology, Vec2 } from '@/model';
import { hashHex } from '@/core';
import { clipDifference, rectToPolygon } from '@/geom';
import type { FeatureValue } from './condition';
import {
  SITUATION_BINS, SITUATION_GEOMETRY, binLabel, buildingShape, dominantAngle, exposedSides, facadePattern, geometryClass, lageOf, orientPoly,
  outlineForm, outlineShape, polyArea, ringXY, curveRuns, type GeometryClass, type Lage, type OutlineShape, type PolyM, type Pt,
} from './polygon';

/** Polygon-Slot (§3, M-D1): wahrer Umriss der Wohnungsfläche im kanonischen Slotrahmen (mm, Wandachse). */
export interface SlotGeometry {
  outline: Polygon;
  /** Fassadenkanten des Umrisses: Kante i = outline.outer[i] → outer[i+1], mit Orientierungsgewicht */
  facadeEdges: { edge: number; weight: number; gallery?: boolean }[];
  /** Gebäudeumriss im selben Rahmen (optional: Gebäudeform, Gebäudetiefe) */
  building?: Polygon;
  /** Eingang (Punkt auf dem Umriss, optional; sonst ctx.entry) */
  entrance?: Vec2;
}

/** Environment of the recognition (profile, options, floor role) – all optional (null features if absent). */
export interface SituationEnv {
  funding?: FundingId;
  noWalkThrough?: 'muss' | 'soll' | null;
  mode?: Mode;
  kitchenMode?: KitchenMode;
  floorRole?: 'regular' | 'ground' | 'top' | null;
  geometry?: SlotGeometry;
}

export type ResidualTag = 'keil' | 'spitze' | 'bogen' | 'gelenk' | 'rest';
/** Restpolygon (§3): Teil des Polygon-Slots außerhalb des Rasterkerns (box − voids). */
export interface ResidualZone {
  id: string;
  polygon: Polygon;
  tag: ResidualTag;
  /** facade edge indices of SlotGeometry.outline touching the residual */
  facadeEdges: number[];
  /** best orientation weight of those facade edges (0 without facade) */
  facadeWeight: number;
  minAngleDeg: number;
  /** estimate of the largest inscribed width (2 · area / perimeter, mm) */
  inscribedWidthMm: number;
  areaMm2: number;
  /** box side the residual is attached to (shared edge with the kernel), null if none */
  side: BoxSide | null;
}

export interface SituationCorner {
  kind: 'acute' | 'obtuse' | 'reflex_obtuse' | 'reflex_acute' | 'right' | 'reflex_right';
  angleDeg: number;
  at: Vec2;
  atFacade: boolean;
}

export interface SlotSituation {
  slotId: string;
  family: { geometryClass: GeometryClass; lage: Lage };
  /** 'Umrissklasse|Lage' like the taxonomy */
  familyKey: string;
  tags: string[];
  features: Readonly<Record<string, FeatureValue>>;
  corners: SituationCorner[];
  residuals: ResidualZone[];
  /** exposed (facade/gallery) sides of the box with length (m) and best orientation weight */
  sides: { side: BoxSide; lengthM: number; weight: number; gallery: boolean }[];
  mainSide: BoxSide | null;
  /** best convex corner of two exposed perpendicular sides (EK01) */
  bestCorner: { sides: [BoxSide, BoxSide]; weight: number } | null;
  /** quantised hash of the features (cacheKey part) */
  hash: string;
}

const SIDE_K: Record<BoxSide, number> = { E: 0, N: 1, W: 2, S: 3 };
const K_SIDE: BoxSide[] = ['E', 'N', 'W', 'S'];
const OPP: Record<BoxSide, BoxSide> = { S: 'N', N: 'S', W: 'E', E: 'W' };
const PERP: Record<BoxSide, BoxSide[]> = { S: ['W', 'E'], N: ['W', 'E'], W: ['S', 'N'], E: ['S', 'N'] };

const ACCESS_DE: Record<Typology, string> = {
  Einspaenner: 'Einspänner', Zweispaenner: 'Zweispänner', Dreispaenner: 'Dreispänner', Vierspaenner: 'Vierspänner',
  Punkthaus: 'Punkthaus', Laubengang: 'Laubengang', Mittelgang: 'Mittelgang',
};

/** quantisation (§11) */
const qM = (v: number) => Math.round(v * 8) / 8;
const qDeg = (v: number) => Math.round(v * 2) / 2;
const q01 = (v: number) => Math.round(v * 100) / 100;
const qM2 = (v: number) => Math.round(v * 10) / 10;

function toM(p: Polygon): PolyM {
  return { outer: p.outer.map((v) => [v.x / 1000, v.y / 1000] as Pt), holes: (p.holes ?? []).map((h) => h.map((v) => [v.x / 1000, v.y / 1000] as Pt)) };
}

/** Rasterkern des Slots: box − voids (Polygone, mm). */
export function kernelPolygons(box: Rect, voids: readonly Rect[]): Polygon[] {
  let ps: Polygon[] = [rectToPolygon(box)];
  for (const v of voids) ps = ps.flatMap((p) => clipDifference(p, rectToPolygon(v)));
  return ps;
}

function sideSeg(box: Rect, s: BoxSide, lo: number, hi: number): [Vec2, Vec2] {
  if (s === 'S') return [{ x: lo, y: box.y0 }, { x: hi, y: box.y0 }];
  if (s === 'N') return [{ x: lo, y: box.y1 }, { x: hi, y: box.y1 }];
  if (s === 'W') return [{ x: box.x0, y: lo }, { x: box.x0, y: hi }];
  return [{ x: box.x1, y: lo }, { x: box.x1, y: hi }];
}

function distPtSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Window need of the habitable rooms along the facade (m): LBO 1/8 of the room area at 1,30 m window height plus a pier. [ANNAHME BKG-H] */
function windowNeedM(rooms: number, targetArea: number): number {
  const n = Math.max(1, rooms);
  const roomArea = (0.75 * targetArea) / n;
  return n * (Math.max(0.885, roomArea / 8 / 1.3) + 0.49);
}

/**
 * Exposed intervals per box side: union of the FACADE labels (incl. gallery-tagged ones) and GALLERY labels – gen/floor
 * emits both for a facade behind a gallery, so lengths are taken from the union (no double counting).
 */
export function exposedIntervals(ctx: Pick<SlotContext, 'labels' | 'galleryFacadeSide'>, galleryOnly = false): Record<BoxSide, [number, number][]> {
  const raw: Record<BoxSide, [number, number][]> = { S: [], N: [], W: [], E: [] };
  for (const l of ctx.labels) {
    if (!l.side || (l.kind !== 'FACADE' && l.kind !== 'GALLERY')) continue;
    const g = l.kind === 'GALLERY' || (l.tags ?? []).includes('gallery') || ctx.galleryFacadeSide === l.side;
    if (galleryOnly && !g) continue;
    if (l.interval.hi > l.interval.lo) raw[l.side].push([l.interval.lo, l.interval.hi]);
  }
  for (const k of Object.keys(raw) as BoxSide[]) {
    const xs = raw[k].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out: [number, number][] = [];
    for (const iv of xs) {
      const last = out[out.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else out.push([iv[0], iv[1]]);
    }
    raw[k] = out;
  }
  return raw;
}

/** Exposed box sides: length (mm, union), gallery length, best orientation weight and sectors of the FACADE labels. */
function sideExposure(ctx: SlotContext): { len: Record<BoxSide, number>; weight: Record<BoxSide, number>; gallery: Record<BoxSide, number>; sector: Record<BoxSide, string[]> } {
  const all = exposedIntervals(ctx);
  const gal = exposedIntervals(ctx, true);
  const sum = (xs: [number, number][]) => xs.reduce((a, [lo, hi]) => a + (hi - lo), 0);
  const len: Record<BoxSide, number> = { S: sum(all.S), N: sum(all.N), W: sum(all.W), E: sum(all.E) };
  const gallery: Record<BoxSide, number> = { S: sum(gal.S), N: sum(gal.N), W: sum(gal.W), E: sum(gal.E) };
  const weight: Record<BoxSide, number> = { S: 0, N: 0, W: 0, E: 0 };
  const sector: Record<BoxSide, string[]> = { S: [], N: [], W: [], E: [] };
  for (const l of ctx.labels) {
    if (!l.side || l.kind !== 'FACADE') continue;
    weight[l.side] = Math.max(weight[l.side], l.weight ?? 0);
    if (l.sector) sector[l.side].push(l.sector);
  }
  return { len, weight, gallery, sector };
}

/**
 * Residuals of a polygon slot: SlotGeometry.outline − box (the rectilinear kernel box − voids is the search domain). Tags: 'spitze' (acute corner < 45°), 'keil'
 * (acute corner < 80° or triangle), 'bogen' (curved edge run), 'rest' otherwise. Ids are stable (sorted by area desc,
 * then position).
 */
export function residualZones(ctx: Pick<SlotContext, 'box' | 'voids'>, g: SlotGeometry): ResidualZone[] {
  // the residual lies outside the box (voids inside the box are notches/shafts of others, not residual area)
  const rest: Polygon[] = clipDifference(g.outline, rectToPolygon(ctx.box));
  const outer = g.outline.outer;
  const out: ResidualZone[] = [];
  for (const p of rest) {
    const a = polyArea(toM(p)) * 1e6;
    if (a < 0.05e6) continue; // < 0,05 m² – raster rest
    const pm = toM(p);
    const o = orientPoly(pm);
    const xy = ringXY(o.outer, SITUATION_GEOMETRY.simplify_m / 2);
    let minAng = 180;
    let per = 0;
    for (let i = 0; i < xy.length; i++) {
      const pr = xy[(i - 1 + xy.length) % xy.length] as Pt;
      const c = xy[i] as Pt;
      const nx = xy[(i + 1) % xy.length] as Pt;
      const v1 = [pr[0] - c[0], pr[1] - c[1]];
      const v2 = [nx[0] - c[0], nx[1] - c[1]];
      const ang = (Math.acos(Math.max(-1, Math.min(1, ((v1[0] as number) * (v2[0] as number) + (v1[1] as number) * (v2[1] as number)) / (Math.hypot(v1[0] as number, v1[1] as number) * Math.hypot(v2[0] as number, v2[1] as number) || 1)))) * 180) / Math.PI;
      minAng = Math.min(minAng, ang);
      per += Math.hypot(nx[0] - c[0], nx[1] - c[1]);
    }
    const curved = curveRuns(ringXY(o.outer, SITUATION_GEOMETRY.simplify_fine_m), true).length >= SITUATION_GEOMETRY.curve_min_len_m / 2;
    // facade edges of the outline touching this residual (an edge point within 10 mm of the residual boundary)
    const fe: number[] = [];
    let fw = 0;
    for (const f of g.facadeEdges) {
      const A = outer[f.edge] as Vec2;
      const B = outer[(f.edge + 1) % outer.length] as Vec2;
      const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const ring = p.outer;
      let touch = false;
      for (let i = 0; i < ring.length && !touch; i++) {
        const P0 = ring[i] as Vec2;
        const P1 = ring[(i + 1) % ring.length] as Vec2;
        if (Math.min(distPtSeg(P0, A, B), distPtSeg(P1, A, B)) <= 10 && distPtSeg(mid, A, B) <= 10) {
          // the residual edge lies on the facade edge
          const pm2 = { x: (P0.x + P1.x) / 2, y: (P0.y + P1.y) / 2 };
          if (distPtSeg(pm2, A, B) <= 10) touch = true;
        }
      }
      if (touch) {
        fe.push(f.edge);
        if (!f.gallery) fw = Math.max(fw, f.weight);
      }
    }
    // side of the box the residual hangs on
    let side: BoxSide | null = null;
    let best = 0;
    for (const s of K_SIDE) {
      const [A, B] = sideSeg(ctx.box, s, s === 'S' || s === 'N' ? ctx.box.x0 : ctx.box.y0, s === 'S' || s === 'N' ? ctx.box.x1 : ctx.box.y1);
      let on = 0;
      for (let i = 0; i < p.outer.length; i++) {
        const P0 = p.outer[i] as Vec2;
        const P1 = p.outer[(i + 1) % p.outer.length] as Vec2;
        if (distPtSeg(P0, A, B) <= 5 && distPtSeg(P1, A, B) <= 5) on += Math.hypot(P1.x - P0.x, P1.y - P0.y);
      }
      if (on > best + 1) {
        best = on;
        side = s;
      }
    }
    const tag: ResidualTag = curved ? 'bogen' : minAng < 45 ? 'spitze' : minAng < SITUATION_GEOMETRY.acute_max_deg || xy.length === 3 ? 'keil' : 'rest';
    out.push({ id: '', polygon: p, tag, facadeEdges: fe.sort((x, y) => x - y), facadeWeight: fw, minAngleDeg: qDeg(minAng), inscribedWidthMm: Math.round((2 * a) / Math.max(1, per * 1000) / 125) * 125, areaMm2: Math.round(a), side });
  }
  out.sort((x, y) => y.areaMm2 - x.areaMm2 || (x.polygon.outer[0]?.x ?? 0) - (y.polygon.outer[0]?.x ?? 0) || (x.polygon.outer[0]?.y ?? 0) - (y.polygon.outer[0]?.y ?? 0));
  out.forEach((r, i) => (r.id = `rest${i + 1}`));
  return out;
}

/** Geometry features of an outline (m) with its facade edges (indices) – angles, kinks, curves, grids. */
function outlineFeatures(outline: Polygon, facadeEdges: SlotGeometry['facadeEdges'] | null, entry: Vec2 | null): { f: Record<string, FeatureValue>; corners: SituationCorner[]; shape: OutlineShape; gcls: GeometryClass } {
  const pm = toM(outline);
  const o = orientPoly(pm);
  const theta = dominantAngle([o.outer, ...o.holes]);
  const s = outlineShape(pm, theta);
  const outer = outline.outer;
  const facSegs: [Vec2, Vec2, number, number][] = facadeEdges
    ? facadeEdges.map((e) => [outer[e.edge] as Vec2, outer[(e.edge + 1) % outer.length] as Vec2, e.weight, e.edge])
    : outer.map((a, i) => [a, outer[(i + 1) % outer.length] as Vec2, 0, i]);
  const nearFacade = (x: number, y: number, tolM: number) => facSegs.some(([A, B]) => distPtSeg({ x: x * 1000, y: y * 1000 }, A, B) <= tolM * 1000);
  const corners: SituationCorner[] = s.specials.filter((c) => c.ring === 0).map((c) => ({ kind: c.kind, angleDeg: qDeg(c.angleDeg), at: { x: Math.round(c.x * 1000), y: Math.round(c.y * 1000) }, atFacade: nearFacade(c.x, c.y, 0.8) }));
  const fac = corners.filter((c) => c.atFacade);
  const curvesFac = s.curveMids.filter((m) => nearFacade(m[0], m[1], 1.5)).length;
  const gcls = geometryClass(s, curvesFac > 0);
  // oblique facade length (> oblique_facade_deg off the grid θ), local grids of the facade edges ≥ 1,5 m
  let oblique = 0;
  const grids: number[] = [];
  for (const [A, B] of facSegs) {
    const L = Math.hypot(B.x - A.x, B.y - A.y) / 1000;
    const ang = ((Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI + 360) % 90;
    const dev = Math.abs(((ang - theta + 45 + 90 * 4) % 90) - 45);
    if (dev > SITUATION_GEOMETRY.oblique_facade_deg) oblique += L;
    if (L >= 1.5 && !grids.some((g) => Math.abs(((ang - g + 45 + 360) % 90) - 45) <= SITUATION_GEOMETRY.skew_tol_deg)) grids.push(ang);
  }
  const obtuse = fac.filter((c) => c.kind === 'obtuse');
  const kink = obtuse.length ? Math.max(...obtuse.map((c) => 180 - c.angleDeg)) : 0;
  // kink position along the unit: 'rand' if the kink lies within 1/3 of the outline's extent from an end
  let kinkPos: FeatureValue = null;
  if (obtuse.length) {
    const c = obtuse.reduce((a, b) => (180 - b.angleDeg > 180 - a.angleDeg ? b : a));
    const xs = outer.map((v) => v.x);
    const ys = outer.map((v) => v.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const t = w >= h ? (c.at.x - Math.min(...xs)) / Math.max(1, w) : (c.at.y - Math.min(...ys)) / Math.max(1, h);
    kinkPos = t <= 1 / 3 || t >= 2 / 3 ? 'rand' : 'mitte';
  }
  // curve radius: arc length / turning angle of the fine ring's curved runs
  let radius: FeatureValue = null;
  let curveSide: FeatureValue = null;
  if (s.curvedLenM >= SITUATION_GEOMETRY.curve_min_len_m) {
    const fine = ringXY(o.outer, SITUATION_GEOMETRY.simplify_fine_m);
    const cr = curveRuns(fine, true);
    let turn = 0;
    for (let i = 0; i < fine.length; i++) {
      if (!cr.mask[i]) continue;
      const p = fine[(i - 1 + fine.length) % fine.length] as Pt;
      const c = fine[i] as Pt;
      const n = fine[(i + 1) % fine.length] as Pt;
      const a1 = Math.atan2(c[1] - p[1], c[0] - p[0]);
      const a2 = Math.atan2(n[1] - c[1], n[0] - c[0]);
      let d = a2 - a1;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      turn += Math.abs(d);
    }
    radius = turn > 0 ? qM(cr.length / turn) : null;
    const mid = s.curveMids[0];
    if (mid && entry) curveSide = Math.hypot(mid[0] * 1000 - entry.x, mid[1] * 1000 - entry.y) <= 3000 ? 'zugang' : 'frei';
  }
  const f: Record<string, FeatureValue> = {
    geometry_class: gcls,
    rect_share: q01(s.rectShare),
    mrr_fill: s.mrrFill === null ? null : q01(s.mrrFill),
    mrr_aspect: s.mrrShortM > 0 ? q01(s.mrrLongM / s.mrrShortM) : null,
    n_acute_facade: fac.filter((c) => c.kind === 'acute').length,
    min_facade_angle_deg: qDeg(Math.min(...fac.filter((c) => c.angleDeg < 180).map((c) => c.angleDeg), s.nRight > 0 || !fac.length ? 90 : 180)),
    n_obtuse_facade: obtuse.length,
    kink_deflection_deg: qDeg(kink),
    n_reflex_obl_facade: fac.filter((c) => c.kind === 'reflex_obtuse' || c.kind === 'reflex_acute').length,
    n_curves_facade: curvesFac,
    curved_len_m: qM(s.curvedLenM),
    curve_radius_m: radius,
    oblique_facade_m: qM(oblique),
    n_local_grids: Math.max(1, grids.length),
    kink_pos: kinkPos,
    curve_side: curveSide,
  };
  return { f, corners, shape: s, gcls };
}

/**
 * Situation of a slot (S6+). `ctx` should be the canonical context (deriveUnit input); the result depends only on
 * (ctx without slotId/toFloor, env) and is deterministic.
 */
export function slotSituation(ctx: SlotContext, env: SituationEnv = {}): SlotSituation {
  const box = ctx.box;
  const Wm = (box.x1 - box.x0) / 1000;
  const Dm = (box.y1 - box.y0) / 1000;
  const ex = sideExposure(ctx);
  const facM = K_SIDE.map((s) => ex.len[s] / 1000);
  const on = exposedSides(facM, [Wm, Dm]);
  const onSides = on.map((k) => K_SIDE[k] as BoxSide);
  const pattern = facadePattern(on);
  const lage = lageOf(pattern);
  let main: number | null = null;
  for (let k = 0; k < 4; k++) if ((facM[k] as number) > 0 && (main === null || (facM[k] as number) > (facM[main] as number))) main = k;
  const mainSide = main === null ? null : (K_SIDE[main] as BoxSide);
  const depth = main === null ? null : main === 1 || main === 3 ? Dm : Wm;
  const frontage = main === null ? null : (facM[main] as number);
  // orientation
  const w = (s: BoxSide) => ex.weight[s];
  const dayW = onSides.length ? Math.max(...onSides.map(w)) : 0;
  let pairW: number | null = null;
  let pairAngle = 0;
  for (const a of onSides) for (const b of onSides) {
    if (a === b) continue;
    pairAngle = Math.max(pairAngle, OPP[a] === b ? 180 : 90);
    if (OPP[a] === b) pairW = Math.max(pairW ?? 0, Math.min(w(a), w(b)));
  }
  let bestCorner: SlotSituation['bestCorner'] = null;
  for (const a of onSides) for (const b of PERP[a] ?? []) {
    if (!onSides.includes(b) || SIDE_K[a] > SIDE_K[b]) continue;
    const cw = (w(a) + w(b)) / 2;
    if (!bestCorner || cw > bestCorner.weight + 1e-9) bestCorner = { sides: [a, b], weight: cw };
  }
  const northOnly = onSides.length > 0 && onSides.every((s) => ex.sector[s].length > 0 && ex.sector[s].every((x) => x === 'N'));
  // entrance → nearest exposed facade (pipeline: distance of the entrance point to the exposed boundary)
  const e = ctx.entry;
  const [eA, eB] = sideSeg(box, e.side, e.interval.lo, e.interval.hi);
  const ePt = env.geometry?.entrance ?? { x: (eA.x + eB.x) / 2, y: (eA.y + eB.y) / 2 };
  let entDist: number | null = null;
  for (const l of ctx.labels) {
    if (!l.side || (l.kind !== 'FACADE' && l.kind !== 'GALLERY')) continue;
    const [A, B] = sideSeg(box, l.side, l.interval.lo, l.interval.hi);
    const d = distPtSeg(ePt, A, B);
    entDist = entDist === null ? d : Math.min(entDist, d);
  }
  // shafts inside the slot (SHAFT labels with a rect)
  let shaftCentral = false;
  let shaftAtFacade = false;
  for (const l of ctx.labels) {
    if (l.kind !== 'SHAFT') continue;
    const r = l.rect;
    if (!r) {
      if (l.side && onSides.includes(l.side)) shaftAtFacade = true;
      continue;
    }
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    const dist: Record<BoxSide, number> = { S: cy - box.y0, N: box.y1 - cy, W: cx - box.x0, E: box.x1 - cx };
    const dFac = onSides.length ? Math.min(...onSides.map((s) => dist[s])) : Infinity;
    if (dFac <= 1500) shaftAtFacade = true;
    if (Math.min(dist.S, dist.N, dist.W, dist.E) >= 3000) shaftCentral = true;
  }
  const interiorVoid = ctx.voids.some((v) => v.x0 > box.x0 && v.x1 < box.x1 && v.y0 > box.y0 && v.y1 < box.y1);
  const interiorShaft = ctx.labels.some((l) => l.kind === 'SHAFT' && l.rect && l.side === null && l.rect.x0 > box.x0 && l.rect.x1 < box.x1 && l.rect.y0 > box.y0 && l.rect.y1 < box.y1);
  // outline features: polygon slot if given, else the rectilinear kernel (box − voids)
  const g = env.geometry;
  const kernel = kernelPolygons(box, ctx.voids);
  const outline = g?.outline ?? kernel[0] ?? rectToPolygon(box);
  let facEdges: SlotGeometry['facadeEdges'] | null = g?.facadeEdges ?? null;
  if (!g) {
    // rectilinear kernel: facade edges = kernel edges lying on exposed box sides
    facEdges = [];
    const o = outline.outer;
    for (let i = 0; i < o.length; i++) {
      const A = o[i] as Vec2;
      const B = o[(i + 1) % o.length] as Vec2;
      for (const s of onSides) {
        const [S0, S1] = sideSeg(box, s, s === 'S' || s === 'N' ? box.x0 : box.y0, s === 'S' || s === 'N' ? box.x1 : box.y1);
        if (distPtSeg(A, S0, S1) <= 1 && distPtSeg(B, S0, S1) <= 1) facEdges.push({ edge: i, weight: w(s) });
      }
    }
  }
  const of = outlineFeatures(outline, facEdges, ePt);
  const surplus = onSides.reduce((a, s) => a + (ex.len[s] - ex.gallery[s]) / 1000, 0) - windowNeedM(ctx.rooms, ctx.targetArea);
  const funding = env.funding === undefined ? null : env.funding === 'free' ? 'none' : env.funding;
  const features: Record<string, FeatureValue> = {
    ...of.f,
    lage,
    n_facade_sides: onSides.length,
    facade_pair_angle_deg: pairAngle,
    depth_m: depth === null ? null : qM(depth),
    frontage_m: frontage === null ? null : qM(frontage),
    bldg_depth_m: lage === 'durchgesteckt' || lage === 'dreiseitig' || lage === 'allseitig' ? (depth === null ? null : qM(depth)) : null,
    zimmer_de: ctx.rooms,
    net_area_target_m2: qM2(ctx.targetArea),
    access_typology: ACCESS_DE[ctx.typology] ?? ctx.typology,
    facade_gallery_m: qM(K_SIDE.reduce((a, s) => a + ex.gallery[s], 0) / 1000),
    is_access_terminal: null,
    entrance_facade_dist_m: entDist === null ? null : qM(entDist / 1000),
    reflex_corner_facade: g ? of.corners.some((c) => c.atFacade && (c.kind === 'reflex_right' || c.kind === 'reflex_obtuse')) : ctx.voids.length || ctx.kind === 'corner' || ctx.kind === 'L' ? null : false,
    skew_party_deg: g ? null : 0,
    day_facade_weight: q01(dayW),
    min_pair_weight: pairW === null ? 0 : q01(pairW),
    best_corner_weight: bestCorner ? q01(bestCorner.weight) : 0,
    north_only: northOnly,
    facade_surplus_m: qM(surplus),
    shaft_central: shaftCentral,
    shaft_at_facade: shaftAtFacade,
    core_nonortho_m: 0,
    bldg_form: g?.building ? (() => {
      const bm = toM(g.building);
      const bo = orientPoly(bm);
      const bs = outlineShape(bm, dominantAngle([bo.outer, ...bo.holes]));
      return buildingShape(bs, geometryClass(bs));
    })() : null,
    obstacle_inside: interiorVoid || interiorShaft,
    head_slot: ctx.kind === 'head' || onSides.length >= 3,
    floor_role: env.floorRole ?? null,
    funding,
    no_walk_through: env.noWalkThrough === undefined ? null : env.noWalkThrough ?? '–',
    kitchen_mode: env.kitchenMode ?? null,
    bf_required: env.mode === undefined ? null : env.mode !== 'standard' || env.funding === 'BY',
  };
  const tags = situationTags(features, of.shape, of.gcls);
  const familyKey = `${of.gcls}|${lage}`;
  return {
    slotId: ctx.slotId,
    family: { geometryClass: of.gcls, lage },
    familyKey,
    tags,
    features,
    corners: of.corners,
    residuals: g ? residualZones(ctx, g) : [],
    sides: onSides.map((s) => ({ side: s, lengthM: qM(ex.len[s] / 1000), weight: w(s), gallery: ex.gallery[s] > 0 })),
    mainSide,
    bestCorner,
    hash: hashHex([familyKey, features]).slice(0, 16),
  };
}

/** Untersituationen (Etiketten) wie situations.tags – nur die aus Slotmerkmalen bestimmbaren. */
function situationTags(f: Readonly<Record<string, FeatureValue>>, s: OutlineShape, g: GeometryClass): string[] {
  const t: string[] = [];
  const n = (k: string) => (typeof f[k] === 'number' ? (f[k] as number) : 0);
  if (n('n_acute_facade') > 0) t.push('geo:spitzer Winkel an Fassade');
  if (n('n_obtuse_facade') > 0) t.push('geo:stumpfer Fassadenknick');
  if (n('n_reflex_obl_facade') > 0) t.push('geo:schräger Rücksprung an Fassade');
  if (n('oblique_facade_m') >= 2) t.push('geo:schräge Fassade');
  if (n('n_curves_facade') > 0) t.push('geo:gekrümmte Fassade');
  t.push(`form:${outlineForm(s, g)}`);
  const db = binLabel(f['depth_m'] as number | null, SITUATION_BINS.depth_m, SITUATION_BINS.depthLabels);
  if (db) t.push(`tiefe:${db}`);
  const fb = binLabel(f['frontage_m'] as number | null, SITUATION_BINS.frontage_m, SITUATION_BINS.frontLabels);
  if (fb) t.push(`front:${fb}`);
  if (f['north_only'] === true) t.push('orient:nur Nord');
  if (typeof f['access_typology'] === 'string') t.push(`zugang:${f['access_typology']}`);
  if (n('facade_gallery_m') >= 2) t.push('zugang:Fassade am Laubengang');
  if (f['shaft_central'] === true) t.push('schacht:zentral');
  if (f['shaft_at_facade'] === true) t.push('schacht:an Fassade');
  if (typeof f['zimmer_de'] === 'number') t.push(`zi:${Math.min(5, f['zimmer_de'] as number)}`);
  return [...new Set(t)].sort();
}
