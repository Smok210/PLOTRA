import type { BoxSide, D4, FacadeTag, LabelKind, Mm, Mode, NoiseClass, Rect, SlotContext, SlotKind, Transform2, Typology, UnitTypeKey, Vec2 } from '@/model';
import { noiseClassOf } from '@/rules';
import { GRID_MM } from '@/model';
import { applyD4Linear, applyD4Point, applyD4Rect, applyD4Side, composeT, d4ToOrigin, invertT, intersection, areaMm2 } from '@/geom';
import { alignHintsOf, mapHints, type AlignHint } from './align';
import { mapSkew, type SkewFrame } from '../skewJoint';

/**
 * A boundary label of the slot resolved to an actual line piece in a working frame.
 * `side` is the outward direction of the unit edge; the edge lies on the line `c` (y for S/N, x for W/E) –
 * for notch edges this is the void boundary, not the box edge.
 */
export interface FLabel {
  id: string;
  kind: LabelKind;
  side: BoxSide | null;
  c: Mm;
  lo: Mm;
  hi: Mm;
  rect?: Rect;
  tags: FacadeTag[];
  /** Lärmklasse (UMW-L1): Stufe der Eingabe, sonst aus den Tags noisy/quiet; null = keine Lärmangabe */
  noise: NoiseClass | null;
  /** Nachtstufe (UMW-L9, Lärmkarten): nur mit Lnight in der Eingabe; Schlafräume werten sie statt `noise` */
  noiseNight?: NoiseClass;
  weight: number;
  sunHours: number;
  /** Sonnenstunden aus der Sonnenrechnung (UMW-B5); ohne: EV-13-Näherung, dann keine Kosten UMW-B6–B8 */
  sunMeasured?: boolean;
  /** VSC in % (UMW-B7), nur mit Sonnenrechnung */
  vscPct?: number;
  /** Außennormale im West-Sektor (UMW-B8, BoundaryLabel.westFacing), nur mit Sonnenrechnung */
  westFacing?: boolean;
  best: boolean;
  acoustic: number;
  gallery: boolean;
}

/**
 * Working frame of the unit engine.
 *  - 'canon'  : the canonical frame of the context's cacheKey (ctx.toCanonical applied). Public engine functions
 *               that take a SlotContext interpret geometry in this frame; UnitDerivation is returned in it.
 *  - 'pattern': the canonical frame turned/mirrored so that the day side (C-S9) is S (y = 0) and the entry lies
 *               preferably on W. Grammar axes: along = x (parallel to the day facade), across = y (depth, from
 *               the day facade). Guards are evaluated in this frame.
 */
export interface FCtx {
  src: SlotContext;
  kindOfFrame: 'canon' | 'pattern';
  /** this frame → canonical frame */
  toCanon: Transform2;
  box: Rect;
  voids: Rect[];
  W: Mm;
  D: Mm;
  labels: FLabel[];
  facades: FLabel[];
  entry: FLabel | null;
  shafts: Rect[];
  /** shafts of neighbouring units right behind a party wall (thin strips on the box side; Nutzer 18.12.2026) */
  nearShafts: Rect[];
  acoustic: FLabel[];
  daySide: BoxSide;
  nightSide: BoxSide;
  /** coordinates ≡ phase (mod 125) lie on the canonical 125 mm grid */
  phase: { x: Mm; y: Mm };
  /** facade axis grid positions per frame axis */
  axisPos: { x: Mm[]; y: Mm[] };
  unitType: UnitTypeKey;
  rooms: number;
  persons: number;
  mode: Mode;
  kind: SlotKind;
  typology: Typology;
  targetArea: number;
  /** wall lines of the neighbours at the shared walls (align.ts), empty without hints */
  align: AlignHint[];
  /** schiefes Eckgelenk im Arbeitsrahmen (gen/unit/skewJoint.ts); fehlt außerhalb von Gelenken */
  skew?: SkewFrame;
  /** Planungshinweis Tagzone im Rahmen (SlotContext.dayZone) */
  dayZone?: Rect;
  dayZoneLossMm2?: number;
  facadeGrowthMm?: number;
  cornerNight?: boolean;
  realOutline?: Vec2[];
}

const CACHE = new WeakMap<SlotContext, Map<string, FCtx>>();
const SIDE_RANK: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };

function mod(a: number, m: number): number {
  return ((a % m) + m) % m;
}

/** Line coordinate of a side label piece: the box edge, or the void boundary when a notch covers the box edge there. */
export function resolveSideCoord(side: BoxSide, lo: Mm, hi: Mm, box: Rect, voids: readonly Rect[]): Mm {
  const mid = (lo + hi) / 2;
  for (const v of voids) {
    if (side === 'S' && v.y0 === box.y0 && v.x0 <= mid && mid <= v.x1 && v.x0 < hi && v.x1 > lo) return v.y1;
    if (side === 'N' && v.y1 === box.y1 && v.x0 <= mid && mid <= v.x1 && v.x0 < hi && v.x1 > lo) return v.y0;
    if (side === 'W' && v.x0 === box.x0 && v.y0 <= mid && mid <= v.y1 && v.y0 < hi && v.y1 > lo) return v.x1;
    if (side === 'E' && v.x1 === box.x1 && v.y0 <= mid && mid <= v.y1 && v.y0 < hi && v.y1 > lo) return v.x0;
  }
  return side === 'S' ? box.y0 : side === 'N' ? box.y1 : side === 'W' ? box.x0 : box.x1;
}

function segPoints(side: BoxSide, c: Mm, lo: Mm, hi: Mm): [Vec2, Vec2] {
  return side === 'S' || side === 'N' ? [{ x: lo, y: c }, { x: hi, y: c }] : [{ x: c, y: lo }, { x: c, y: hi }];
}

function mapSeg(t: Transform2, side: BoxSide, c: Mm, lo: Mm, hi: Mm): { side: BoxSide; c: Mm; lo: Mm; hi: Mm } {
  const [a, b] = segPoints(side, c, lo, hi);
  const pa = applyD4Point(t, a);
  const pb = applyD4Point(t, b);
  const ns = applyD4Side(t.d4, side);
  if (ns === 'S' || ns === 'N') return { side: ns, c: pa.y, lo: Math.min(pa.x, pb.x), hi: Math.max(pa.x, pb.x) };
  return { side: ns, c: pa.x, lo: Math.min(pa.y, pb.y), hi: Math.max(pa.y, pb.y) };
}

interface RawFrame {
  box: Rect;
  voids: Rect[];
  labels: FLabel[];
  entry: FLabel | null;
  daySide: BoxSide;
  nightSide: BoxSide;
  axis: { side: BoxSide; pos: Mm[] }[];
}

/** Context data mapped by t (source slot-local frame → target frame). */
function mapContext(ctx: SlotContext, t: Transform2): RawFrame {
  const labels: FLabel[] = [];
  for (const l of ctx.labels) {
    const base = {
      id: l.id,
      kind: l.kind,
      tags: [...(l.tags ?? [])],
      noise: l.kind === 'FACADE' ? noiseClassOf(l.tags, l.noise) : null,
      ...(l.kind === 'FACADE' && l.noiseNight ? { noiseNight: l.noiseNight } : {}),
      weight: l.weight ?? 0,
      sunHours: l.sunHours ?? 0,
      ...(l.sunMeasured ? { sunMeasured: true } : {}),
      ...(typeof l.vscPct === 'number' ? { vscPct: l.vscPct } : {}),
      ...(l.westFacing ? { westFacing: true } : {}),
      best: l.best === true,
      acoustic: l.acousticWeight ?? (l.kind === 'CORE_LIFT' ? 2 : l.kind === 'CORE_STAIR' ? 1.5 : 0),
      gallery: l.kind === 'GALLERY' || (l.tags ?? []).includes('gallery'),
    };
    if (l.side === null) {
      if (!l.rect) continue;
      const r = applyD4Rect(t, l.rect);
      labels.push({ ...base, side: null, c: Number.NaN, lo: r.x0, hi: r.x1, rect: r });
    } else {
      const c = resolveSideCoord(l.side, l.interval.lo, l.interval.hi, ctx.box, ctx.voids);
      const m = mapSeg(t, l.side, c, l.interval.lo, l.interval.hi);
      labels.push({ ...base, ...m });
    }
  }
  const e = ctx.entry;
  const ec = resolveSideCoord(e.side, e.interval.lo, e.interval.hi, ctx.box, ctx.voids);
  const em = mapSeg(t, e.side, ec, e.interval.lo, e.interval.hi);
  const entry: FLabel = { id: 'entry', kind: 'ENTRY', ...em, tags: [], noise: null, weight: 0, sunHours: 0, best: false, acoustic: 0, gallery: false };
  const axis: { side: BoxSide; pos: Mm[] }[] = [];
  for (const g of ctx.facadeAxisGrid) {
    const c = g.side === 'S' ? ctx.box.y0 : g.side === 'N' ? ctx.box.y1 : g.side === 'W' ? ctx.box.x0 : ctx.box.x1;
    const ns = applyD4Side(t.d4, g.side);
    const pos = g.positions.map((p) => {
      const q = applyD4Point(t, g.side === 'S' || g.side === 'N' ? { x: p, y: c } : { x: c, y: p });
      return ns === 'S' || ns === 'N' ? q.x : q.y;
    });
    axis.push({ side: ns, pos });
  }
  return {
    box: applyD4Rect(t, ctx.box),
    voids: ctx.voids.map((v) => applyD4Rect(t, v)),
    labels,
    entry,
    daySide: applyD4Side(t.d4, ctx.daySide),
    nightSide: applyD4Side(t.d4, ctx.nightSide),
    axis,
  };
}

/** Pattern transform (canonical → pattern): day side to S, entry preferably on W, then in the low-x half. */
function patternTransform(canon: RawFrame): Transform2 {
  let best: { t: Transform2; key: string } | null = null;
  for (let k = 0; k < 8; k++) {
    const d4 = k as D4;
    if (applyD4Side(d4, canon.daySide) !== 'S') continue;
    const t = d4ToOrigin(canon.box, d4);
    const box = applyD4Rect(t, canon.box);
    let entryKey = '9';
    if (canon.entry && canon.entry.side) {
      const m = mapSeg(t, canon.entry.side, canon.entry.c, canon.entry.lo, canon.entry.hi);
      const center = (m.lo + m.hi) / 2;
      const half = m.side === 'S' || m.side === 'N' ? (box.x0 + box.x1) / 2 : (box.y0 + box.y1) / 2;
      entryKey = `${SIDE_RANK[m.side] === 1 ? 0 : SIDE_RANK[m.side] === 0 ? 1 : SIDE_RANK[m.side] === 2 ? 2 : 3}${center <= half ? 0 : 1}`;
    }
    const key = `${entryKey}|${k}`;
    if (!best || key < best.key) best = { t, key };
  }
  return best ? best.t : d4ToOrigin(canon.box, 0);
}

function build(ctx: SlotContext, kindOfFrame: 'canon' | 'pattern'): FCtx {
  const t1 = ctx.toCanonical;
  let t = t1;
  let toCanon: Transform2 = { d4: 0, tx: 0, ty: 0 };
  if (kindOfFrame === 'pattern') {
    const t2 = patternTransform(mapContext(ctx, t1));
    t = composeT(t2, t1);
    toCanon = invertT(t2);
  }
  const raw = mapContext(ctx, t);
  const phaseOf = (dir: Vec2): Mm => {
    const lin = applyD4Linear(toCanon.d4, dir);
    const sigma = lin.x !== 0 ? lin.x : lin.y;
    const tt = lin.x !== 0 ? toCanon.tx : toCanon.ty;
    return mod(-sigma * tt, GRID_MM);
  };
  const xs = new Set<Mm>();
  const ys = new Set<Mm>();
  for (const a of raw.axis) for (const p of a.pos) (a.side === 'S' || a.side === 'N' ? xs : ys).add(p);
  const facades = raw.labels.filter((l) => l.kind === 'FACADE' && l.side !== null);
  const shafts = raw.labels.filter((l) => l.kind === 'SHAFT' && l.rect).map((l) => l.rect as Rect);
  const nearShafts = raw.labels.filter((l) => l.kind === 'SHAFT' && !l.rect && l.side !== null)
    .map((l): Rect => (l.side === 'S' || l.side === 'N' ? { x0: l.lo, y0: l.c, x1: l.hi, y1: l.c } : { x0: l.c, y0: l.lo, x1: l.c, y1: l.hi }));
  const acoustic = raw.labels.filter((l) => l.acoustic > 0 && l.side !== null);
  return {
    src: ctx,
    kindOfFrame,
    toCanon,
    box: raw.box,
    voids: raw.voids,
    W: raw.box.x1 - raw.box.x0,
    D: raw.box.y1 - raw.box.y0,
    labels: raw.labels,
    facades,
    entry: raw.entry,
    shafts,
    nearShafts,
    acoustic,
    daySide: raw.daySide,
    nightSide: raw.nightSide,
    phase: { x: phaseOf({ x: 1, y: 0 }), y: phaseOf({ x: 0, y: 1 }) },
    axisPos: { x: [...xs].sort((a, b) => a - b), y: [...ys].sort((a, b) => a - b) },
    unitType: ctx.unitType,
    rooms: ctx.rooms,
    persons: ctx.persons,
    mode: ctx.mode,
    kind: ctx.kind,
    typology: ctx.typology,
    targetArea: ctx.targetArea,
    align: mapHints(t, alignHintsOf(ctx)),
    ...(ctx.skew ? { skew: mapSkew(t, ctx.skew) } : {}),
    ...(ctx.dayZone ? { dayZone: applyD4Rect(t, ctx.dayZone), ...(ctx.dayZoneLossMm2 ? { dayZoneLossMm2: ctx.dayZoneLossMm2 } : {}), ...(ctx.facadeGrowthMm ? { facadeGrowthMm: ctx.facadeGrowthMm } : {}), ...(ctx.cornerNight ? { cornerNight: true } : {}), ...(ctx.realOutline ? { realOutline: ctx.realOutline.map((v) => applyD4Point(t, v)) } : {}) } : {}),
  };
}

/** Working frame of a context (cached per context object). */
export function frameOf(ctx: SlotContext, kindOfFrame: 'canon' | 'pattern'): FCtx {
  let m = CACHE.get(ctx);
  if (!m) {
    m = new Map();
    CACHE.set(ctx, m);
  }
  const hit = m.get(kindOfFrame);
  if (hit) return hit;
  const f = build(ctx, kindOfFrame);
  m.set(kindOfFrame, f);
  return f;
}

/** Length of r's edge lying on the line piece of label l (0 if r does not touch it). */
export function contactLen(r: Rect, l: FLabel): Mm {
  if (l.side === null) return 0;
  let on = false;
  let lo = 0;
  let hi = 0;
  switch (l.side) {
    case 'S':
      on = r.y0 === l.c;
      lo = r.x0;
      hi = r.x1;
      break;
    case 'N':
      on = r.y1 === l.c;
      lo = r.x0;
      hi = r.x1;
      break;
    case 'W':
      on = r.x0 === l.c;
      lo = r.y0;
      hi = r.y1;
      break;
    case 'E':
      on = r.x1 === l.c;
      lo = r.y0;
      hi = r.y1;
      break;
  }
  if (!on) return 0;
  return Math.max(0, Math.min(hi, l.hi) - Math.max(lo, l.lo));
}

/** Contact of r with a fixed rectangle f (shared edge length; if they overlap: the longer side of the overlap). */
export function rectContact(r: Rect, f: Rect): Mm {
  const ov = intersection(r, f);
  if (ov) return Math.max(ov.x1 - ov.x0, ov.y1 - ov.y0);
  if (r.x1 === f.x0 || f.x1 === r.x0) return Math.max(0, Math.min(r.y1, f.y1) - Math.max(r.y0, f.y0));
  if (r.y1 === f.y0 || f.y1 === r.y0) return Math.max(0, Math.min(r.x1, f.x1) - Math.max(r.x0, f.x0));
  return 0;
}

/** Facade contact of r (optionally only facades without the 'gallery' tag – C-H7). */
export function facadeContact(r: Rect, f: FCtx, nonGallery: boolean): Mm {
  let s = 0;
  for (const l of f.facades) if (!(nonGallery && l.gallery)) s += contactLen(r, l);
  return s;
}

/** Area of r covered by voids (mm²). */
export function voidArea(r: Rect, voids: readonly Rect[]): number {
  let a = 0;
  for (const v of voids) {
    const i = intersection(r, v);
    if (i) a += areaMm2(i);
  }
  return a;
}

/** Applies a D4 transform to a frame side. */
export function mapSide(t: Transform2, s: BoxSide): BoxSide {
  return applyD4Side(t.d4, s);
}

/**
 * Contact of r with a line piece before void carving: like contactLen, but r may extend beyond the line across a
 * void strip (notch in front of the entry) – the carved room piece will then lie on the line.
 */
export function looseContact(r: Rect, l: FLabel, voids: readonly Rect[]): Mm {
  const c = contactLen(r, l);
  if (c > 0 || l.side === null) return c;
  const vertical = l.side === 'W' || l.side === 'E';
  const lo = Math.max(vertical ? r.y0 : r.x0, l.lo);
  const hi = Math.min(vertical ? r.y1 : r.x1, l.hi);
  if (hi <= lo) return 0;
  let strip: Rect | null = null;
  if (l.side === 'W' && r.x0 < l.c && l.c < r.x1) strip = { x0: r.x0, y0: lo, x1: l.c, y1: hi };
  if (l.side === 'E' && r.x0 < l.c && l.c < r.x1) strip = { x0: l.c, y0: lo, x1: r.x1, y1: hi };
  if (l.side === 'S' && r.y0 < l.c && l.c < r.y1) strip = { x0: lo, y0: r.y0, x1: hi, y1: l.c };
  if (l.side === 'N' && r.y0 < l.c && l.c < r.y1) strip = { x0: lo, y0: l.c, x1: hi, y1: r.y1 };
  if (!strip) return 0;
  return voidArea(strip, voids) >= (strip.x1 - strip.x0) * (strip.y1 - strip.y0) ? hi - lo : 0;
}
