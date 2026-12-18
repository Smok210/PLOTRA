/**
 * S6 – Slot-Kontexte, typisierte Randlabels und Kanonisierung (architektur-generator §4.7).
 *
 * Slot-local frame: translation of the slot bbox to the origin (toFloor = {d4: 0, tx: bbox.x0, ty: bbox.y0}).
 * Labels: every boundary piece of the unit area is classified by what lies on the other side – FACADE (with
 * azimuth, sector, tags, weight, sun hours, best), PARTY (neighbour slot), CORE_STAIR / CORE_LIFT, LANDING,
 * GALLERY (+ FACADE tagged 'gallery'), plus ENTRY, interior SHAFT and VOID rects.
 * Canonical D4 frame: ENTRY on S first, then the day side preferably on N, then the lexicographically smallest
 * quantised encoding (label intervals, sectors and tags included; ids and neighbour ids excluded) ⇒ mirrored halves
 * share a cacheKey. seed = deriveSeed(globalSeed, cacheKey) – never the job seed.
 *
 * Besonnung (Dok. 49, UMW-B5): GenInput.environment.facadeSun wird je Umrisskante schon in S1 (plate.ts, FacadeEdge.sunHours/
 * sunMeasured/vscPct) eingelesen – dort entstehen die Kanten, von denen hier die Labels übernommen werden; EV-13 bleibt dort
 * der Rückfall je Kante. Hier kommen nur die Label-Felder (sunExtra) und deren Anteil am Cache-Schlüssel hinzu.
 */
import {
  type BoxSide, type BoundaryLabel, type CorePlacement, type FacadeEdge, type Id, type Interval, type LabelKind, type Mm, type ParamKey,
  type PlateContext, type Rect, type Sector8, type ShaftPlan, type Skeleton, type SkewSlotCtx, type SlotContext, type SlotPartition,
  type TrackedProfileView, type Transform2, type Typology, type Vec2,
} from '@/model';
import { cmpStr, deriveSeed, hashHex, liftIsRequired, makeId, resolveProjectOptions, stableStringify, unitsPerStoreyOf, wheelchairPerFloor } from '@/core';
import {
  applyD4Point, applyD4Rect, applyD4Side, canonicalD4, composeT, intersection, invertT, translate,
} from '@/geom';
import { facadeInnerLine, wallHalfOf } from './plate';
import { NOISE_RANK, inWestSector, noiseClassOf } from '@/rules';
import { galleryWidth, isNorthish, roomsOf, subtractRects, unitBand } from './util';

/** Version of the context encoding; bump when the key layout changes. */
export const CONTEXT_KEY_VERSION = 'ctx-v1';

/**
 * Profile keys the unit derivation depends on (read through the tracked view so that P.subsetHash() changes
 * exactly when one of them changes, e.g. SN → BY roomMin).
 */
export const CONTEXT_PARAM_KEYS: readonly ParamKey[] = [
  'design.rooms', 'design.doorClear', 'design.doorReveal', 'design.turningArea', 'design.furnitureClearance', 'design.bed',
  'design.wbsModule14', 'design.wbsModuleFreeWall', 'design.kitchenModulesByRooms', 'design.kitchenModuleWidth',
  'design.kitchenWorkStripDepth', 'design.diningRectByRooms', 'design.kitchenDiningMinOpening', 'design.kitchenDiningMaxCentroidDist',
  'design.sanitaryCountByRooms', 'design.separateWcFromRooms', 'design.shaftMaxDist', 'design.grid', 'design.adjacencyMinSharedWall',
  'design.windowToFloorTarget', 'design.windowHeight', 'design.windowPier', 'design.walls', 'design.window', 'design.diele',
  'design.daylightDepthFactor', 'design.freisitz', 'law.window.ratio', 'law.clearHeight', 'funding.roomMin', 'funding.secondWcFromRooms',
];

const SIDE_RANK: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };

/**
 * Mirror class of a sector: E/W, NE/NW and SE/SW carry identical orientation weight and sun hours (EV-13, D-04), so
 * mirrored halves (e.g. the W and E gable units of a Zweispänner) share a cacheKey. canonicalizeContext() writes the
 * class representative (sector + central azimuth) into FACADE labels so that the canonical context depends only on
 * the key – a memo hit is then bit-identical to a recomputation (architektur-generator §7.3).
 */
const SECTOR_CLASS: Record<Sector8, { sector: Sector8; azimuth: number }> = {
  N: { sector: 'N', azimuth: 0 }, S: { sector: 'S', azimuth: 180 },
  E: { sector: 'E', azimuth: 90 }, W: { sector: 'E', azimuth: 90 },
  NE: { sector: 'NE', azimuth: 45 }, NW: { sector: 'NE', azimuth: 45 },
  SE: { sector: 'SE', azimuth: 135 }, SW: { sector: 'SE', azimuth: 135 },
};
const ENTRY_RANK: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };
const DAY_RANK: Record<BoxSide, number> = { N: 0, W: 1, E: 2, S: 3 };

interface Neighbour {
  rect: Rect;
  kind: LabelKind;
  neighbourSlotId?: Id;
  acousticWeight?: number;
}

interface Piece {
  side: BoxSide;
  line: Mm;
  lo: Mm;
  hi: Mm;
}

/** Werte der Sonnenrechnung einer Fassade für ihr Label (UMW-B5–B8); ohne Sonnenrechnung nichts (Label wie bisher) */
function sunExtra(f: Pick<FacadeEdge, 'sunMeasured' | 'vscPct' | 'outwardAzimuth'>): Pick<BoundaryLabel, 'sunMeasured' | 'vscPct' | 'westFacing'> {
  if (!f.sunMeasured) return {};
  // UMW-B8 hängt am absoluten Azimut; die Spiegelklasse im Schlüssel (SECTOR_CLASS) fasst W mit E zusammen, daher eigenes Kennzeichen
  return { sunMeasured: true, ...(typeof f.vscPct === 'number' ? { vscPct: f.vscPct } : {}), ...(inWestSector(f.outwardAzimuth) ? { westFacing: true as const } : {}) };
}

function q(x: number): number {
  return Math.round(x / 125);
}

/** Boundary pieces of a union of disjoint rects (internal edges removed). */
function boundaryPieces(rs: readonly Rect[]): Piece[] {
  const out: Piece[] = [];
  for (const r of rs) {
    const sides: Piece[] = [
      { side: 'S', line: r.y0, lo: r.x0, hi: r.x1 },
      { side: 'N', line: r.y1, lo: r.x0, hi: r.x1 },
      { side: 'W', line: r.x0, lo: r.y0, hi: r.y1 },
      { side: 'E', line: r.x1, lo: r.y0, hi: r.y1 },
    ];
    for (const p of sides) {
      let ivs: Interval[] = [{ lo: p.lo, hi: p.hi }];
      for (const o of rs) {
        if (o === r) continue;
        const c = touchInterval(p, o);
        if (c) ivs = subtract(ivs, c);
      }
      for (const iv of ivs) out.push({ side: p.side, line: p.line, lo: iv.lo, hi: iv.hi });
    }
  }
  return out;
}

/** Part of piece p touched from the outside by rect o (o lies beyond the side). */
function touchInterval(p: Piece, o: Rect): Interval | null {
  let ok = false;
  let lo = 0;
  let hi = 0;
  switch (p.side) {
    case 'S':
      ok = o.y1 === p.line;
      lo = Math.max(p.lo, o.x0);
      hi = Math.min(p.hi, o.x1);
      break;
    case 'N':
      ok = o.y0 === p.line;
      lo = Math.max(p.lo, o.x0);
      hi = Math.min(p.hi, o.x1);
      break;
    case 'W':
      ok = o.x1 === p.line;
      lo = Math.max(p.lo, o.y0);
      hi = Math.min(p.hi, o.y1);
      break;
    case 'E':
      ok = o.x0 === p.line;
      lo = Math.max(p.lo, o.y0);
      hi = Math.min(p.hi, o.y1);
      break;
  }
  return ok && hi > lo ? { lo, hi } : null;
}

function subtract(ivs: Interval[], c: Interval): Interval[] {
  const out: Interval[] = [];
  for (const iv of ivs) {
    if (c.hi <= iv.lo || c.lo >= iv.hi) {
      out.push(iv);
      continue;
    }
    if (c.lo > iv.lo) out.push({ lo: iv.lo, hi: c.lo });
    if (c.hi < iv.hi) out.push({ lo: c.hi, hi: iv.hi });
  }
  return out;
}

function coreNeighbours(c: CorePlacement): Neighbour[] {
  const stair = applyD4Rect(c.transform, c.baustein.stair);
  const lift = c.baustein.lift ? applyD4Rect(c.transform, c.baustein.lift) : null;
  const out: Neighbour[] = [{ rect: stair, kind: 'CORE_STAIR', acousticWeight: 1.5 }];
  if (lift) out.push({ rect: lift, kind: 'CORE_LIFT', acousticWeight: 2.0 });
  // Dok. 81 Phase D: zweiter Aufzug des Hochhauskerns ebenfalls als Aufzug (Schlafraum nicht an einen Aufzugsschacht)
  const lift2 = c.baustein.hochhaus?.lift2 ? applyD4Rect(c.transform, c.baustein.hochhaus.lift2) : null;
  if (lift2) out.push({ rect: lift2, kind: 'CORE_LIFT', acousticWeight: 2.0 });
  // remaining core walls (core minus landing, stair, lift) count as stair core
  for (const r of subtractRects(c.rect, [c.landing, ...(c.landingExt ? [c.landingExt] : []), stair, ...(lift ? [lift] : []), ...(lift2 ? [lift2] : [])])) out.push({ rect: r, kind: 'CORE_STAIR', acousticWeight: 1.5 });
  return out;
}

/** Interval of a side label after applying a D4 transform (along-coordinate of the side line). */
function mapSideInterval(t: Transform2, box: Rect, side: BoxSide, iv: Interval): { side: BoxSide; interval: Interval } {
  const pt = (s: number) => {
    switch (side) {
      case 'S':
        return { x: s, y: box.y0 };
      case 'N':
        return { x: s, y: box.y1 };
      case 'W':
        return { x: box.x0, y: s };
      case 'E':
        return { x: box.x1, y: s };
    }
  };
  const a = applyD4Point(t, pt(iv.lo));
  const b = applyD4Point(t, pt(iv.hi));
  const ns = applyD4Side(t.d4, side);
  const horizontal = ns === 'S' || ns === 'N';
  const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
  const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  return { side: ns, interval: { lo, hi } };
}

function mapLabel(t: Transform2, box: Rect, l: BoundaryLabel): BoundaryLabel {
  const out: BoundaryLabel = { ...l };
  if (l.rect) out.rect = applyD4Rect(t, l.rect);
  if (l.side === null) {
    const r = out.rect;
    out.interval = r ? { lo: r.x0, hi: r.x1 } : { ...l.interval };
  } else {
    const m = mapSideInterval(t, box, l.side, l.interval);
    out.side = m.side;
    out.interval = m.interval;
  }
  if (l.tags) out.tags = [...l.tags];
  return out;
}

function sortLabels(ls: BoundaryLabel[]): BoundaryLabel[] {
  const rank = (s: BoxSide | null) => (s === null ? -1 : SIDE_RANK[s]);
  return ls.sort((a, b) => cmpStr(a.kind, b.kind) || rank(a.side) - rank(b.side) || a.interval.lo - b.interval.lo || a.interval.hi - b.interval.hi || cmpStr(a.id, b.id));
}

type CtxCore = Pick<SlotContext, 'unitType' | 'persons' | 'rooms' | 'mode' | 'kind' | 'typology' | 'box' | 'voids' | 'labels' | 'entry' | 'daySide' | 'nightSide' | 'galleryFacadeSide' | 'facadeAxisGrid' | 'targetArea' | 'areaBand' | 'skew' | 'dayZone' | 'dayZoneLossMm2' | 'facadeGrowthMm' | 'cornerNight' | 'realOutline' | 'staffel'>;

/** Rand um den Slot, auf den die Anker-Bereiche eines schiefen Eckgelenks begrenzt werden (mm) */
const SKEW_CLAMP = 20_000;
/** kleinste Überdeckung Slot ∩ Gelenk, ab der der Slot im Gelenk liegt (mm²) */
const SKEW_MIN_OVERLAP = 1_000_000;

/** Schiefes Eckgelenk im Slot-Rahmen (gen/unit/skewJoint.ts); undefined, wenn der Slot nicht im Gelenk liegt */
function slotSkew(plate: PlateContext, rects: readonly Rect[], dx: number, dy: number, box: Rect): SkewSlotCtx | undefined {
  for (const j of plate.skewJointsLocal ?? []) {
    let ov = 0;
    for (const r of rects) {
      const i = intersection(r, j.joint);
      if (i) ov += (i.x1 - i.x0) * (i.y1 - i.y0);
    }
    if (ov < SKEW_MIN_OVERLAP) continue;
    const cl = (r: Rect): Rect => {
      const t = translate(r, dx, dy);
      const c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      const xl = box.x0 - SKEW_CLAMP;
      const xh = box.x1 + SKEW_CLAMP;
      const yl = box.y0 - SKEW_CLAMP;
      const yh = box.y1 + SKEW_CLAMP;
      return { x0: c(t.x0, xl, xh), y0: c(t.y0, yl, yh), x1: c(t.x1, xl, xh), y1: c(t.y1, yl, yh) };
    };
    return { joint: translate(j.joint, dx, dy), a: j.a.map(cl), b: j.b.map(cl), facA: cl(j.facA), facB: cl(j.facB), cores: j.cores.map(cl), coreFrames: [...j.coreFrames], pi: translate(j.pi, dx, dy), tan: Math.round(j.tan * 1e4) / 1e4, shrink: j.shrink };
  }
  return undefined;
}

/** kleinste Überdeckung Slot ∩ Tagzone, ab der die Tagzone für den Slot gilt (mm²) */
const DAY_ZONE_MIN_OVERLAP = 1_000_000;

/** Planungshinweis Tagzone im Slot-Rahmen (PlateContext.dayZonesLocal ∩ Slot-Rahmen); undefined ohne Zone im Slot */
function slotDayZone(plate: PlateContext, rects: readonly Rect[], dx: number, dy: number, box: Rect): { rect: Rect; lossMm2: number; growthMm: number; cornerNight?: boolean; outline?: Vec2[] } | undefined {
  for (const { rect: z, lossMm2, growthMm, cornerNight, outline } of plate.dayZonesLocal ?? []) {
    let ov = 0;
    for (const r of rects) {
      const i = intersection(r, z);
      if (i) ov += (i.x1 - i.x0) * (i.y1 - i.y0);
    }
    if (ov < DAY_ZONE_MIN_OVERLAP) continue;
    const i = intersection(translate(z, dx, dy), box);
    if (i) return { rect: i, lossMm2, growthMm, ...(cornerNight ? { cornerNight } : {}), ...(outline ? { outline: outline.map((v) => ({ x: v.x + dx, y: v.y + dy })) } : {}) };
  }
  return undefined;
}

/** Tag- und Nachtseite aus der Tagzone: Fassaden mit Fenstern; Tag = längster Kontakt mit der Zone, Nacht = die andere (längste); null ohne zwei solche Seiten */
function zoneDayNight(facs: readonly BoundaryLabel[], z: Rect, box: Rect): { day: BoxSide; night: BoxSide } | null {
  const win = facs.filter((l) => l.side !== null && !(l.tags ?? []).includes('noWindows'));
  const touch = (l: BoundaryLabel): number => {
    const s = l.side as BoxSide;
    const on = s === 'S' ? z.y0 <= box.y0 : s === 'N' ? z.y1 >= box.y1 : s === 'W' ? z.x0 <= box.x0 : z.x1 >= box.x1;
    if (!on) return 0;
    const [a, b] = s === 'S' || s === 'N' ? [z.x0, z.x1] : [z.y0, z.y1];
    return Math.max(0, Math.min(b, l.interval.hi) - Math.max(a, l.interval.lo));
  };
  const bySide = new Map<BoxSide, { touch: number; len: number }>();
  for (const l of win) {
    const s = l.side as BoxSide;
    const m = bySide.get(s) ?? { touch: 0, len: 0 };
    m.touch += touch(l);
    m.len += l.interval.hi - l.interval.lo;
    bySide.set(s, m);
  }
  const sides = [...bySide.entries()].sort((a, b) => b[1].touch - a[1].touch || b[1].len - a[1].len || SIDE_RANK[a[0]] - SIDE_RANK[b[0]]);
  if (sides.length < 2 || (sides[0] as [BoxSide, { touch: number }])[1].touch <= 0) return null;
  return { day: (sides[0] as [BoxSide, unknown])[0], night: (sides[1] as [BoxSide, unknown])[0] };
}

/** Quantised D4 encoding of a context under transform t (architektur-generator §4.7). */
function encodeContext(c: CtxCore, t: Transform2): string {
  const rr = (r: Rect) => {
    const y = applyD4Rect(t, r);
    return [q(y.x0), q(y.y0), q(y.x1), q(y.y1)];
  };
  const side = (s: BoxSide | undefined | null) => (s ? applyD4Side(t.d4, s) : '-');
  const labels = c.labels
    .map((l) => {
      const m = mapLabel(t, c.box, l);
      return JSON.stringify([
        l.kind, m.side ?? '-', q(m.interval.lo), q(m.interval.hi), m.rect ? rr(l.rect as Rect) : null, l.sector ? SECTOR_CLASS[l.sector].sector : '', (l.tags ?? []).join('+') + (l.noise ? `~${l.noise}` : '') + (l.noiseNight ? `~n${l.noiseNight}` : ''),
        l.weight ?? null, l.sunHours ?? null, l.best ?? null, l.acousticWeight ?? null,
        // Sonnenrechnung (UMW-B5–B8): nur mit Werten angehängt, damit Schlüssel ohne Umweltdaten unverändert bleiben
        // (westFacing: B8 hängt am absoluten Azimut, der wegen SECTOR_CLASS sonst nicht im Schlüssel steht; drehinvariant)
        ...(l.sunMeasured ? ['sun', l.vscPct ?? null, l.westFacing === true] : []),
      ]);
    })
    .sort(cmpStr);
  const grid = c.facadeAxisGrid
    .map((g) => {
      const ps = g.positions.map((p) => mapSideInterval(t, c.box, g.side, { lo: p, hi: p }).interval.lo).map(q).sort((a, b) => a - b);
      return JSON.stringify([applyD4Side(t.d4, g.side), ps]);
    })
    .sort(cmpStr);
  const e = mapSideInterval(t, c.box, c.entry.side, c.entry.interval);
  return `${ENTRY_RANK[e.side]}${DAY_RANK[applyD4Side(t.d4, c.daySide)]}|` + stableStringify({
    t: [c.unitType, c.persons, c.rooms, c.mode, c.kind, c.typology],
    area: [c.targetArea, c.areaBand[0], c.areaBand[1]],
    box: rr(c.box),
    voids: c.voids.map(rr).map((x) => x.join(',')).sort(cmpStr),
    entry: [e.side, q(e.interval.lo), q(e.interval.hi)],
    sides: [side(c.daySide), side(c.nightSide), side(c.galleryFacadeSide ?? null)],
    labels,
    grid,
    // schiefes Eckgelenk: nur angehängt, wenn vorhanden (Schlüssel ohne Gelenk unverändert)
    // Planungshinweis Tagzone: nur angehängt, wenn vorhanden (Schlüssel ohne Hinweis unverändert)
    ...(c.dayZone ? { dayZone: rr(c.dayZone), ...(c.dayZoneLossMm2 ? { dayZoneLoss: q(c.dayZoneLossMm2 / 1000) } : {}), ...(c.facadeGrowthMm ? { facadeGrowth: q(c.facadeGrowthMm) } : {}), ...(c.cornerNight ? { cornerNight: 1 } : {}), ...(c.realOutline ? { realOutline: c.realOutline.map((v) => applyD4Point(t, v)).map((v) => `${Math.round(v.x / 10)},${Math.round(v.y / 10)}`).join(';') } : {}) } : {}),
    ...(c.staffel ? { staffel: 1 } : {}),
    ...(c.skew ? { skew: [rr(c.skew.joint), c.skew.a.map(rr).map((x) => x.join(',')).sort(cmpStr), c.skew.b.map(rr).map((x) => x.join(',')).sort(cmpStr), rr(c.skew.facA), rr(c.skew.facB), c.skew.cores.map(rr).map((x) => x.join(',')).sort(cmpStr), c.skew.coreFrames.join(''), rr(c.skew.pi), c.skew.tan, c.skew.shrink] } : {}),
  });
}

/** Slots, die im Modus R geplant werden: die k größten (Fläche, dann Id), k nach wheelchairPerFloor; leer außer im Modus BF */
function rSlotIds(part: SlotPartition, plate: PlateContext, P: TrackedProfileView): Set<Id> {
  if (P.mode !== 'BF' || resolveProjectOptions(plate.input.options).wheelchairUnits !== true) return new Set();
  const rule = P.tryGet('law.barrierFree');
  const b = plate.input.building;
  const topFFL = b.topFloorFFL ?? Math.max(0, b.storeys - 1) * b.storeyHeight;
  const k = wheelchairPerFloor(rule, unitsPerStoreyOf(b, part.slots.length), liftIsRequired(P, b.storeys, topFFL));
  if (k <= 0) return new Set();
  const area = (s: SlotPartition['slots'][number]) => s.rects.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
  return new Set([...part.slots].sort((x, y) => area(y) - area(x) || cmpStr(x.id, y.id)).slice(0, k).map((s) => s.id));
}

/** S6: slot contexts of a partition. */
export function buildSlotContexts(part: SlotPartition, sk: Skeleton, sp: ShaftPlan, plate: PlateContext, P: TrackedProfileView, globalSeed: number): SlotContext[] {
  // read every parameter first so that subsetHash() is identical for all contexts of this call
  for (const k of CONTEXT_PARAM_KEYS) P.tryGet(k);
  // rollstuhlgerechte Wohnungen nach Landesrecht (NI, RP, SL, HB, BE): im Modus BF plant das Regelgeschoss die nötige Zahl
  // in den größten Slots im Modus R mit (nur gelesen im Modus BF, damit Standardpläne denselben Schlüssel behalten)
  const rSlots = rSlotIds(part, plate, P);
  const mix = plate.input.mix;
  const bands = new Map(part.slots.map((s) => [s.id, unitBand(s.unitType, P, mix)] as const));
  const half = wallHalfOf(P);
  const subset = P.subsetHash();

  const coreN = sk.cores.flatMap(coreNeighbours);
  const circN: Neighbour[] = sk.circulation.map((c) => ({ rect: c.rect, kind: c.kind === 'GALLERY' ? 'GALLERY' : 'LANDING' }));

  return part.slots.map((slot) => {
    const bb = slot.bbox;
    const dx = -bb.x0;
    const dy = -bb.y0;
    const loc = (r: Rect) => translate(r, dx, dy);
    const box = loc(bb);
    const neighbours: Neighbour[] = [
      ...part.slots.filter((o) => o.id !== slot.id).flatMap((o) => o.rects.map((r) => ({ rect: r, kind: 'PARTY' as const, neighbourSlotId: o.id, acousticWeight: 1.0 }))),
      ...coreN,
      ...circN,
    ];
    const labels: BoundaryLabel[] = [];
    let galleryFacadeSide: BoxSide | undefined;
    const toLocalIv = (p: Piece, lo: Mm, hi: Mm): Interval => (p.side === 'S' || p.side === 'N' ? { lo: lo + dx, hi: hi + dx } : { lo: lo + dy, hi: hi + dy });
    let n = 0;
    const lineOf = new Map<BoundaryLabel, number>();
    for (const p of boundaryPieces(slot.rects)) {
      const first = labels.length;
      let rest: Interval[] = [{ lo: p.lo, hi: p.hi }];
      for (const nb of neighbours) {
        const c = touchInterval(p, nb.rect);
        if (!c) continue;
        rest = subtract(rest, c);
        const l: BoundaryLabel = { id: makeId('lbl', nb.kind, n++), kind: nb.kind, side: p.side, interval: toLocalIv(p, c.lo, c.hi) };
        if (nb.neighbourSlotId) l.neighbourSlotId = nb.neighbourSlotId;
        if (nb.acousticWeight !== undefined) l.acousticWeight = nb.acousticWeight;
        labels.push(l);
        if (nb.kind === 'GALLERY') {
          // RFC 023: the end unit of a shortened gallery (full depth) touches the gallery only at its end face – that
          // face is the entrance, not a gallery facade (C-H7 applies to the long side only)
          if (c.hi - c.lo > galleryWidth(P)) galleryFacadeSide = p.side;
          // the outline facade behind the gallery: windows with raised sill allowed (C-H7: no bedroom windows)
          const fac = plate.facades.find((f) => {
            const li = facadeInnerLine(f, half);
            const horizontal = p.side === 'S' || p.side === 'N';
            if (li.horizontal !== horizontal) return false;
            const far = horizontal ? (p.side === 'N' ? nb.rect.y1 : nb.rect.y0) : p.side === 'E' ? nb.rect.x1 : nb.rect.x0;
            return Math.abs(li.at - far) <= 1 && Math.min(li.hi, c.hi) > Math.max(li.lo, c.lo);
          });
          if (fac) {
            labels.push({
              id: makeId('lbl', 'FACADE', n++), kind: 'FACADE', side: p.side, interval: toLocalIv(p, c.lo, c.hi), facadeId: fac.id,
              azimuth: fac.outwardAzimuth, sector: fac.sector, tags: [...new Set([...fac.tags, 'gallery' as const])].sort(cmpStr),
              ...(fac.noise ? { noise: fac.noise } : {}),
              ...(fac.noiseNight ? { noiseNight: fac.noiseNight } : {}),
              weight: fac.orientationWeight, sunHours: fac.sunHours, ...sunExtra(fac), best: false,
            });
          }
        }
      }
      // facades
      for (const f of plate.facades) {
        if (!rest.length) break;
        const li = facadeInnerLine(f, half);
        const horizontal = p.side === 'S' || p.side === 'N';
        if (li.horizontal !== horizontal || Math.abs(li.at - p.line) > 1) continue;
        const d = { x: f.seg.b.x - f.seg.a.x, y: f.seg.b.y - f.seg.a.y };
        const dirOk = p.side === 'S' ? d.x > 0 : p.side === 'N' ? d.x < 0 : p.side === 'W' ? d.y < 0 : d.y > 0;
        if (!dirOk) continue;
        const next: Interval[] = [];
        for (const iv of rest) {
          const lo = Math.max(iv.lo, li.lo);
          const hi = Math.min(iv.hi, li.hi);
          if (hi <= lo) {
            next.push(iv);
            continue;
          }
          // RFC 023: the input tag 'gallery' marks the whole plate edge; a facade piece the unit touches directly (no
          // GALLERY space in between – the end unit beyond the end of a shortened gallery) is an ordinary facade
          labels.push({
            id: makeId('lbl', 'FACADE', n++), kind: 'FACADE', side: p.side, interval: toLocalIv(p, lo, hi), facadeId: f.id,
            azimuth: f.outwardAzimuth, sector: f.sector, tags: f.tags.filter((t) => t !== 'gallery'), ...(f.noise ? { noise: f.noise } : {}), ...(f.noiseNight ? { noiseNight: f.noiseNight } : {}),
            weight: f.orientationWeight, sunHours: f.sunHours, ...sunExtra(f), best: false,
          });
          next.push(...subtract([iv], { lo, hi }));
        }
        rest = next;
      }
      // anything else: blind wall (treated like a party wall without neighbour)
      for (const iv of rest) labels.push({ id: makeId('lbl', 'PARTY', n++), kind: 'PARTY', side: p.side, interval: toLocalIv(p, iv.lo, iv.hi), acousticWeight: 1.0 });
      for (let i = first; i < labels.length; i++) lineOf.set(labels[i] as BoundaryLabel, p.line);
    }
    mergeCollinear(labels, lineOf);
    // entry
    labels.push({ id: makeId('lbl', 'ENTRY', n++), kind: 'ENTRY', side: slot.entry.side, interval: { ...slot.entry.interval } });
    // voids (box minus unit area) and shafts inside the unit
    const voids: Rect[] = subtractRects(bb, slot.rects).map(loc);
    for (const v of voids) labels.push({ id: makeId('lbl', 'VOID', n++), kind: 'VOID', side: null, interval: { lo: v.x0, hi: v.x1 }, rect: { ...v } });
    for (const sh of sp.shafts) {
      for (const r of slot.rects) {
        const ix = intersection(sh.rect, r);
        if (!ix) continue;
        const li = loc(ix);
        // Nutzer 03.11.2026 („Finde eine Lösung, mit der solche Stellen erst gar nicht mehr entstehen. Schächte nicht mehr
        // darstellen“): a shaft is a position hint for the wet rooms (C-H8 reach, cost terms), no void – carving it left
        // slivers beside it (thin room legs, wall stubs); the shafts are placed in the walls later
        labels.push({ id: makeId('lbl', 'SHAFT', n++), kind: 'SHAFT', side: null, interval: { lo: li.x0, hi: li.x1 }, rect: { ...li } });
      }
    }
    // Nutzer 18.12.2026 (Neustadt Abschnitt 2, HWR am Flurende: „Aber die Nachbarwohnung hat doch genau an der Stelle ein Bad mit
    // Schacht“): a shaft of a neighbouring unit right behind a party wall of the slot – a SHAFT label on that side without a rect
    // (no shaft of the slot; the HWR counts as at a shaft there, gen/unit/zones evaluate)
    for (const sh of sp.shafts) {
      if (slot.rects.some((r) => intersection(sh.rect, r))) continue;
      for (const p of boundaryPieces(slot.rects)) {
        const horiz = p.side === 'S' || p.side === 'N';
        const gap = p.side === 'S' ? p.line - sh.rect.y1 : p.side === 'N' ? sh.rect.y0 - p.line : p.side === 'W' ? p.line - sh.rect.x1 : sh.rect.x0 - p.line;
        if (gap < -1 || gap > 2 * half + 50) continue;
        const lo = Math.max(p.lo, horiz ? sh.rect.x0 : sh.rect.y0);
        const hi = Math.min(p.hi, horiz ? sh.rect.x1 : sh.rect.y1);
        if (hi - lo < 100) continue;
        labels.push({ id: makeId('lbl', 'SHAFT', n++), kind: 'SHAFT', side: p.side, interval: toLocalIv(p, lo, hi) });
      }
    }
    // best facade (argmax weight · sunHours, A-10 tie-break W before E, then length), never the gallery side. Laubengang
    // (Prüfung 15.11.2026, Blockrand 80 × 60 m bei 11,5 m): auch nie eine Brandwand (Tag noWindows) – am Nordflügel hat der Garten
    // 0 Sonnenstunden, die fensterlose Stirnwand am Stoß zum Nachbarabschnitt wurde Tagseite der Endwohnung, der Rahmen drehte, die
    // Laubengangmuster (Eingang im Norden des Rahmens) fielen aus und die Suche legte das Schlafen an Galerie und Brandwand.
    // Nur am Laubengang: bei Spännern trägt die Brandwand als Tagseite die Rahmenwahl einiger Eckwohnungen (Eck-Matrix 84°, 13 m:
    // ohne sie kein Plan) – dort bleibt es beim Bisherigen.
    const blindDay = (l: BoundaryLabel): boolean => galleryFacadeSide !== undefined && (l.tags ?? []).includes('noWindows');
    // Paket G2 (Dok. 56 §1.2): eine Stoßspanne (Teilstück der Längsseite an einem Nachbarabschnitt, FacadeEdge.cut + noWindows) ist nie
    // Tag- oder Nachtseite – auch bei Spännern; die Seite bleibt über ihr offenes Reststück wählbar
    const partySpan = (l: BoundaryLabel): boolean => {
      if (!(l.tags ?? []).includes('noWindows')) return false;
      const f = plate.facades.find((x) => x.id === l.facadeId);
      return !!f?.cut;
    };
    const facs = labels.filter((l) => l.kind === 'FACADE' && !(l.tags ?? []).includes('gallery') && !blindDay(l) && !partySpan(l));
    const val = (l: BoundaryLabel) => (l.weight ?? 0) * (l.sunHours ?? 0);
    const tieRank = (l: BoundaryLabel) => (l.sector === 'W' || l.sector === 'SW' ? 0 : 1);
    const lenOf = (l: BoundaryLabel) => l.interval.hi - l.interval.lo;
    const bestL = [...facs].sort((a, b) => val(b) - val(a) || tieRank(a) - tieRank(b) || lenOf(b) - lenOf(a) || cmpStr(a.id, b.id))[0];
    if (bestL) for (const l of facs) if (l.facadeId === bestL.facadeId && l.side === bestL.side) l.best = true;
    // Lärm (Nutzer 14.11.2026, Regel UMW-L2): liegt eine Seite am Lärm (mäßig, laut oder sehr laut) und eine andere
    // ruhig, gehen die Wohnräume zur lauteren Seite und die Schlafräume zur ruhigen – vor der Besonnung. Lauteste Stufe
    // zuerst, dann die längste Fassade (nur mit Tags: 'noisy' = laut, 'quiet' = ruhig wie bisher)
    const rankOf = (l: BoundaryLabel) => {
      const c = noiseClassOf(l.tags, l.noise);
      return c === null ? -1 : NOISE_RANK[c];
    };
    // UMW-L9 (Lärmkarten, Dok. 49 U1): für Wohnräume zählt Lden – unter den lärmbelasteten Seiten wird die mit dem höchsten Lden
    // Tagseite (La enthält die Nachtregel und überschätzt Seiten mit viel Nachtverkehr für den Tag). Nur, wenn alle Kandidaten einen
    // Lden der Lärmkarte haben; sonst wie bisher lauteste Stufe, dann die längste Fassade
    const denOf = (l: BoundaryLabel) => plate.facades.find((f) => f.id === l.facadeId)?.noiseDenDbA;
    const noisyCands = facs.filter((l) => rankOf(l) > 0);
    const byDen = noisyCands.length > 1 && noisyCands.every((l) => denOf(l) !== undefined);
    const noisyL = [...noisyCands].sort((a, b) => (byDen ? denOf(b)! - denOf(a)! : 0) || rankOf(b) - rankOf(a) || lenOf(b) - lenOf(a) || cmpStr(a.id, b.id))[0];
    const quietOther = !!noisyL && facs.some((l) => rankOf(l) === 0 && l.side !== noisyL.side);
    // Planungshinweis Tagzone (AnchoredField.dayZone, Dok. 69 §16): Tagseite ist die Fassade mit Fenstern, die die Zone am längsten
    // berührt, Nachtseite die andere Fassade mit Fenstern – nie eine fensterlose Trennwand. Kein Umweltdatum: Sonnenstunden, Lärm und
    // Ausrichtung der Fassaden bleiben unverändert (sie tragen die Befunde UMW-*), nur die Rahmenwahl der Ableitung folgt der Zone
    const dayZone = slotDayZone(plate, slot.rects, dx, dy, box);
    const zoneSides = dayZone ? zoneDayNight(facs, dayZone.rect, box) : null;
    const daySide: BoxSide = zoneSides ? zoneSides.day : quietOther && noisyL!.side ? noisyL!.side : bestL?.side ?? opposite(slot.entry.side);
    // night side: quiet, not noisy/gallery, east preferred (A-10), never the day side if another facade exists
    const nightScore = (l: BoundaryLabel) => {
      const tags = l.tags ?? [];
      let v = 0;
      if (tags.includes('quiet')) v += 2;
      if (tags.includes('noisy')) v -= 2;
      // UMW-L1: mäßig belastete Fassade (Lärmpegelbereich III, nur mit Lärmangabe) zwischen ruhig und laut
      if (l.noise === 'moderate') v -= 1;
      if (l.noise === 'very_loud') v -= 1;
      if (tags.includes('gallery')) v -= 3;
      if (l.sector === 'E' || l.sector === 'NE') v += 0.3;
      if (l.sector && isNorthish(l.sector)) v += 0.1;
      return v + lenOf(l) / 1e6;
    };
    const nightL = [...facs].filter((l) => l.side !== daySide).sort((a, b) => nightScore(b) - nightScore(a) || cmpStr(a.id, b.id))[0];
    const nightSide: BoxSide = zoneSides ? zoneSides.night : nightL?.side ?? daySide;
    // facade axis grid per facade side
    const facadeAxisGrid: SlotContext['facadeAxisGrid'] = [];
    const allFac = labels.filter((l) => l.kind === 'FACADE');
    for (const s of ['S', 'W', 'N', 'E'] as const) {
      const ls = allFac.filter((l) => l.side === s);
      if (!ls.length) continue;
      const axis = s === 'S' || s === 'N' ? 'x' : 'y';
      const gridKey = slot.armId === null
        ? `point:${axis}`
        : sk.typologyByArm[slot.armId] !== undefined && armAxis(plate, slot.armId) === axis ? slot.armId : `${slot.armId}:cross`;
      const ps = sp.facadeAxisGrid[gridKey] ?? [];
      const off = axis === 'x' ? dx : dy;
      const positions = ps.map((p) => p + off).filter((p) => ls.some((l) => p >= l.interval.lo && p <= l.interval.hi)).sort((a, b) => a - b);
      facadeAxisGrid.push({ side: s, positions });
    }
    const ub = bands.get(slot.id) as ReturnType<typeof unitBand>;
    const typology: Typology = slot.typology ?? (slot.armId !== null ? sk.typologyByArm[slot.armId] : sk.typologyByArm['point']) ?? 'Punkthaus';
    sortLabels(labels);
    const core: CtxCore = {
      unitType: slot.unitType,
      persons: ub.persons,
      rooms: roomsOf(slot.unitType),
      mode: rSlots.has(slot.id) ? 'R' : P.mode,
      kind: slot.kind,
      typology,
      box,
      voids: voids.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1),
      labels,
      entry: { side: slot.entry.side, interval: { ...slot.entry.interval }, from: slot.entry.from },
      daySide,
      nightSide,
      ...(galleryFacadeSide ? { galleryFacadeSide } : {}),
      facadeAxisGrid,
      targetArea: slot.targetArea,
      areaBand: [slot.areaBand[0], slot.areaBand[1]],
    };
    const skew = slotSkew(plate, slot.rects, dx, dy, box);
    if (skew) core.skew = skew;
    if (plate.input.staffelFloor) core.staffel = true;
    if (dayZone) {
      core.dayZone = dayZone.rect;
      if (dayZone.lossMm2 > 0) core.dayZoneLossMm2 = dayZone.lossMm2;
      if (dayZone.growthMm > 0) core.facadeGrowthMm = dayZone.growthMm;
      if (dayZone.cornerNight) core.cornerNight = true;
      if (dayZone.outline) core.realOutline = dayZone.outline;
    }
    const canon = canonicalD4(box, (t) => encodeContext(core, t));
    // canonical label ids: numbered per kind in the canonical label order ⇒ equal ids in contexts sharing a key
    const pairs = labels.map((l) => ({ l, m: mapLabel(canon.t, box, l) }));
    const rank = (sd: BoxSide | null) => (sd === null ? -1 : SIDE_RANK[sd]);
    pairs.sort((a, b) => cmpStr(a.m.kind, b.m.kind) || rank(a.m.side) - rank(b.m.side) || a.m.interval.lo - b.m.interval.lo || a.m.interval.hi - b.m.interval.hi || cmpStr(a.l.id, b.l.id));
    const perKind = new Map<LabelKind, number>();
    for (const pr of pairs) {
      const k = perKind.get(pr.l.kind) ?? 0;
      perKind.set(pr.l.kind, k + 1);
      pr.l.id = makeId('lbl', pr.l.kind, k);
    }
    sortLabels(labels);
    const cacheKey = `ctx:${hashHex([CONTEXT_KEY_VERSION, canon.key, subset])}`;
    return {
      slotId: slot.id,
      ...core,
      toFloor: { d4: 0, tx: bb.x0, ty: bb.y0 },
      cacheKey,
      toCanonical: canon.t,
      seed: deriveSeed(globalSeed, cacheKey),
    };
  });
}

/** Merges contiguous boundary labels of equal kind/attributes on the same line (pieces of adjacent rects). */
function mergeCollinear(labels: BoundaryLabel[], lineOf: Map<BoundaryLabel, number>): void {
  const attr = (l: BoundaryLabel) => JSON.stringify([l.kind, l.side, lineOf.get(l), l.facadeId ?? '', l.neighbourSlotId ?? '', (l.tags ?? []).join('+'), l.acousticWeight ?? null]);
  const groups = new Map<string, BoundaryLabel[]>();
  for (const l of labels) {
    if (!lineOf.has(l)) continue;
    const k = attr(l);
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  const drop = new Set<BoundaryLabel>();
  for (const g of groups.values()) {
    g.sort((a, b) => a.interval.lo - b.interval.lo);
    let cur = g[0] as BoundaryLabel;
    for (let i = 1; i < g.length; i++) {
      const l = g[i] as BoundaryLabel;
      if (l.interval.lo === cur.interval.hi) {
        cur.interval = { lo: cur.interval.lo, hi: l.interval.hi };
        drop.add(l);
      } else cur = l;
    }
  }
  for (let i = labels.length - 1; i >= 0; i--) if (drop.has(labels[i] as BoundaryLabel)) labels.splice(i, 1);
}

function opposite(s: BoxSide): BoxSide {
  return s === 'S' ? 'N' : s === 'N' ? 'S' : s === 'W' ? 'E' : 'W';
}

function armAxis(plate: PlateContext, armId: Id): 'x' | 'y' {
  const parts = armId.split('+');
  const arm = plate.arms.find((a) => a.id === parts[0]);
  const rs = [arm?.rect, ...parts.slice(1).map((j) => plate.joints.find((x) => x.id === j)?.rect)].filter((r): r is Rect => !!r);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rs) {
    x0 = Math.min(x0, r.x0);
    y0 = Math.min(y0, r.y0);
    x1 = Math.max(x1, r.x1);
    y1 = Math.max(y1, r.y1);
  }
  return x1 - x0 >= y1 - y0 ? 'x' : 'y';
}

/** The context in its canonical frame (toCanonical applied; toFloor maps canonical → floor). */
export function canonicalizeContext(ctx: SlotContext): SlotContext {
  const t = ctx.toCanonical;
  const box = applyD4Rect(t, ctx.box);
  const labels = sortLabels(
    ctx.labels.map((l) => {
      const m = mapLabel(t, ctx.box, l);
      if (l.sector) {
        const c = SECTOR_CLASS[l.sector];
        m.sector = c.sector;
        m.azimuth = c.azimuth;
      }
      return m;
    }),
  );
  const e = mapSideInterval(t, ctx.box, ctx.entry.side, ctx.entry.interval);
  const facadeAxisGrid = ctx.facadeAxisGrid
    .map((g) => ({
      side: applyD4Side(t.d4, g.side),
      positions: g.positions.map((p) => mapSideInterval(t, ctx.box, g.side, { lo: p, hi: p }).interval.lo).sort((a, b) => a - b),
    }))
    .sort((a, b) => SIDE_RANK[a.side] - SIDE_RANK[b.side]);
  const out: SlotContext = {
    ...ctx,
    box,
    voids: ctx.voids.map((v) => applyD4Rect(t, v)).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1),
    labels,
    entry: { side: e.side, interval: e.interval, from: ctx.entry.from },
    daySide: applyD4Side(t.d4, ctx.daySide),
    nightSide: applyD4Side(t.d4, ctx.nightSide),
    facadeAxisGrid,
    toFloor: composeT(ctx.toFloor, invertT(t)),
    toCanonical: { d4: 0, tx: 0, ty: 0 },
  };
  if (ctx.galleryFacadeSide) out.galleryFacadeSide = applyD4Side(t.d4, ctx.galleryFacadeSide);
  else delete out.galleryFacadeSide;
  if (ctx.dayZone) out.dayZone = applyD4Rect(t, ctx.dayZone);
  if (ctx.realOutline) out.realOutline = ctx.realOutline.map((v) => applyD4Point(t, v));
  if (ctx.skew) out.skew = { ...ctx.skew, joint: applyD4Rect(t, ctx.skew.joint), a: ctx.skew.a.map((r) => applyD4Rect(t, r)), b: ctx.skew.b.map((r) => applyD4Rect(t, r)), facA: applyD4Rect(t, ctx.skew.facA), facB: applyD4Rect(t, ctx.skew.facB), cores: ctx.skew.cores.map((r) => applyD4Rect(t, r)), pi: applyD4Rect(t, ctx.skew.pi) };
  return out;
}
