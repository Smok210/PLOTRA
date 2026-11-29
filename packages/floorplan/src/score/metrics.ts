/**
 * S18 – Kennzahlen (architektur-generator §4.17, Regelwerk E3/E4/E6): WoFlV, NUF, Verkehrsfläche, Fassade, Licht,
 * Sonne, Möblierung, Akustik, Schacht, Graph-Teile, Förderband – per unit and per floor. Pure function of the
 * detailed floor, the extracted graphs and the profile; no dependency on rules/ or gen/ (module-contracts §0.2).
 */
import type {
  DetailedFloor, DetailedUnit, FloorMetrics, FundingCaps, Id, KitchenRules, M2, MetricsInput, Mm, PrecheckResult, ProfileView,
  ProjectOptions, Rect, ResolvedRoomPrior, Room, RoomType, ScoreTermId, StorageRules, UnitGraphs, UnitMetrics, UnitTypeKey, Vec2,
} from '@/model';
import { barrierFreeCount, liftIsRequired, fundingCap, isCirculationRoom, hwrApplianceM2, mm, placementsAreaM2, resolveProjectOptions, roundScore, storageBalance, storageNicheRoomIds, unitsPerStoreyOf, type StorageBalanceM2 } from '@/core';
import { areaMm2, aspect as rectAspect, maxRectDecomposition, minSide, polygonArea, rectsUnionArea, sharedLength } from '@/geom';
import { kitchenChecks } from './kitchen';
import { circWaste, DEFAULT_CIRC_WASTE_PARAMS, type CircWasteParams } from './circWaste';
import { ERSCHL_COST_KEY, erschliessungKosten } from './erschliessung';
import { FASSADE_KEY, TRAGWERK_KEY, partyWallJogs } from './groups';
import { EG_COST_PER_CORE, matrixFigures } from './matrix';
import { optionFlags, HAS_GALLERY } from './policy';
import {
  ACOUSTIC_WEIGHTS, DEFAULT_HWR_APPLIANCE_M2, DEFAULT_STORAGE_FACTORS, aspectBand, aspectScore, bathQuality, clamp01, inSector, integrationOrderScore,
  ringBonus, sAcoustic, sArModule, sAspect, sBand, sCirc, sCircWaste, sFurn, sGraph, sLight, sOrient, sShaft, sSize, sStorage, sSun, sWalls,
  type AspectSample, type DepthRoom, type ShaftPoint, type ShaftPointKind, type SizeSample,
} from './terms';

const BED: ReadonlySet<RoomType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const CIRC: ReadonlySet<RoomType> = new Set(['DIELE', 'FLUR']);
const DAY_WET: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE', 'KUECHE', 'ESSEN', 'KOCHNISCHE', 'BAD', 'WC']);
const WET_POINT: ReadonlySet<RoomType> = new Set(['BAD', 'WC', 'KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
const KITCHEN: ReadonlySet<RoomType> = new Set(['KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
const LIVING: ReadonlySet<RoomType> = new Set(['WOHNEN', 'WOHNKUECHE']);
const SANITARY: ReadonlySet<RoomType> = new Set(['BAD', 'WC']);
const PATH_STRIP: Mm = 900;

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

function zimmerOf(t: UnitTypeKey): number {
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function rectDist(a: Rect, b: Rect): Mm {
  const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
  const dy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return dx + dy;
}

function largestNetRect(r: Room): Rect | null {
  let best: Rect | null = null;
  try {
    for (const x of maxRectDecomposition(r.polygonNet)) if (!best || areaMm2(x) > areaMm2(best)) best = x;
  } catch {
    best = null;
  }
  if (!best) for (const x of r.axisRects) if (!best || areaMm2(x) > areaMm2(best)) best = x;
  return best;
}

function centroid(r: Room): Vec2 {
  let a = 0;
  let x = 0;
  let y = 0;
  for (const q of r.axisRects) {
    const ar = areaMm2(q);
    a += ar;
    x += ((q.x0 + q.x1) / 2) * ar;
    y += ((q.y0 + q.y1) / 2) * ar;
  }
  return a > 0 ? { x: x / a, y: y / a } : { x: 0, y: 0 };
}

function angDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(d, 360 - d);
}

/** Funding cap (m² WoFlV) for rooms/persons – core/fundingCap (shared with gen/floor and rules). */
export function capFor(caps: FundingCaps | null | undefined, rooms: number, persons: number): M2 | null {
  return fundingCap(caps, rooms, persons);
}

/**
 * Barrier-free units required – core/barrierFree (the same implementation as rules LBO-BARRIEREFREI, review round 2):
 * SN § 50: units of one storey · BY Art. 48 Abs. 1 S. 2: max(storey, ⌈n/3⌉) in buildings that must have lifts.
 * `unitsPerStorey` = units of every storey (core/unitsPerStoreyOf).
 */
export function barrierFreeRequired(P: ProfileView, unitsPerStorey: readonly number[], liftIsRequired: boolean, gk?: string): number {
  return barrierFreeCount(P.tryGet('law.barrierFree'), unitsPerStorey, liftIsRequired, gk);
}

function gkOf(topFFL: Mm, P: ProfileView, totalUnits: number, maxUnitArea: M2): PrecheckResult['gk'] {
  const hoch = P.tryGet('law.hochhausAbove');
  if (hoch !== undefined && topFFL > mm(hoch)) return 'Hochhaus';
  const gk = (P.tryGet('law.gk') ?? {}) as Record<string, { maxHeight?: number | null; maxUnits?: number | null; maxTotalUnitAreaBGF?: number | null; maxAreaPerUnitBGF?: number | null } | undefined>;
  // null = keine Grenze (RP § 2 Abs. 2 LBauO), fehlt = MBO-Wert
  const lim = (v: number | null | undefined, d: number): number => (v === null ? Infinity : v ?? d);
  const h3 = mm(gk['GK3']?.maxHeight ?? 7);
  const h4 = mm(gk['GK4']?.maxHeight ?? 13);
  if (topFFL <= h3) return totalUnits <= (gk['GK2']?.maxUnits ?? 2) ? 'GK2' : 'GK3';
  if (topFFL <= h4 && maxUnitArea <= lim(gk['GK4']?.maxAreaPerUnitBGF, 400)) return 'GK4';
  return 'GK5';
}

function graphParts(u: DetailedUnit, g: UnitGraphs | undefined, circRatio: number, sLightV: number, sArV: number): Record<string, number> {
  const zi = zimmerOf(u.unitType);
  const parts: Record<string, number> = {};
  const roomsById = new Map(u.rooms.map((r) => [r.id, r]));
  // C-S5 (geometry part always available)
  const circLimit = zi >= 4 ? 0.15 : 0.12;
  const circRooms = u.rooms.filter((r) => CIRC.has(r.type));
  const checks5: boolean[] = [circRatio <= circLimit, circRooms.length <= Math.ceil(zi / 3)];
  parts['geomLight'] = clamp01(0.5 * sLightV + 0.5 * sArV);
  if (!g) {
    parts['C-S5'] = clamp01(checks5.filter(Boolean).length / checks5.length);
    for (const k of ['C-S1', 'C-S2', 'C-S3', 'C-S4', 'C-S6']) parts[k] = 0.5;
    parts['C-S8'] = 1;
    return parts;
  }
  const typeOf = (id: Id): string => g.access.nodes.find((n) => n.id === id)?.type ?? '';
  const zoneOf = (id: Id): string => g.access.nodes.find((n) => n.id === id)?.zone ?? roomsById.get(id)?.zone ?? '';
  const deg = new Map<Id, number>();
  const adj = new Map<Id, Id[]>();
  for (const e of g.access.edges) {
    deg.set(e.a, (deg.get(e.a) ?? 0) + 1);
    deg.set(e.b, (deg.get(e.b) ?? 0) + 1);
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  parts['C-S1'] = integrationOrderScore(g.syntax.integrationSpearman);
  const cross = g.access.edges.filter((e) => {
    const za = zoneOf(e.a);
    const zb = zoneOf(e.b);
    return (za === 'day' && zb === 'night') || (za === 'night' && zb === 'day');
  }).length;
  parts['C-S2'] = clamp01(0.5 * (cross === 0 ? 1 : 0) + 0.5 * clamp01(g.syntax.modularityQ / 0.3));
  const perNode = g.syntax.perNode;
  let argmax: Id | null = null;
  for (const id of Object.keys(perNode).sort()) {
    if (id === g.access.root) continue;
    if (argmax === null || (perNode[id]?.CV ?? 0) > (perNode[argmax]?.CV ?? 0)) argmax = id;
  }
  const bedIds = u.rooms.filter((r) => BED.has(r.type)).map((r) => r.id);
  parts['C-S3'] = clamp01(0.5 * (argmax !== null && CIRC.has(typeOf(argmax) as RoomType) ? 1 : 0) + 0.5 * (bedIds.every((id) => (perNode[id]?.CV ?? 0) < 1) ? 1 : 0));
  parts['C-S4'] = ringBonus(zi, g.syntax.cyclomaticDay, g.syntax.cyclomaticNight);
  const diele = circRooms.find((r) => r.type === 'DIELE');
  checks5.push(diele ? (deg.get(diele.id) ?? 0) >= 3 : false);
  parts['C-S5'] = clamp01(checks5.filter(Boolean).length / checks5.length);
  // C-S6: bedroom → BAD access distance ≤ 2 and walk ≤ 8 m (centroid L1 approximation)
  const baths = u.rooms.filter((r) => r.type === 'BAD');
  const s6: number[] = [];
  for (const id of bedIds) {
    const dist = new Map<Id, number>([[id, 0]]);
    const q: Id[] = [id];
    while (q.length) {
      const x = q.shift() as Id;
      for (const y of [...(adj.get(x) ?? [])].sort()) if (!dist.has(y)) {
        dist.set(y, (dist.get(x) as number) + 1);
        q.push(y);
      }
    }
    const bed = roomsById.get(id) as Room;
    const ok = baths.some((b) => (dist.get(b.id) ?? 99) <= 2 && (Math.abs(centroid(b).x - centroid(bed).x) + Math.abs(centroid(b).y - centroid(bed).y)) <= 8000);
    s6.push(ok ? 1 : 0);
  }
  parts['C-S6'] = s6.length ? clamp01(s6.reduce((a, b) => a + b, 0) / s6.length) : 1;
  parts['C-S8'] = clamp01(g.fidelity.compat);
  return parts;
}

/** Score context shared by all units of a floor (resolved once in computeMetrics). */
interface UnitCtx {
  head: Mm; caps: FundingCaps | null; tol: number; northSector: [number, number];
  options: ProjectOptions; storageRules: StorageRules | undefined; kitchenRules: KitchenRules | undefined;
  /** RFC 014 (U3b): s_circ_waste raster parameters of the profile mode */
  waste: CircWasteParams;
}

/**
 * rules.json 1.3.0 `circulation.passage.clearWidth` (m) per mode – mirrored (score/ must not import rules/; ProfileView
 * has no key for the section yet), compared with src/data/rules.json in a test.
 */
export const PASSAGE_CLEAR_WIDTH: Readonly<Record<'standard' | 'BF' | 'R', number>> = Object.freeze({ standard: 0.9, BF: 1.2, R: 1.2 });
/** rules.json 1.3.0 `circulation.stich.maxOvershoot` (m). */
export const STICH_MAX_OVERSHOOT = 0.3;
/** rules.json 1.3.0 `circulation.stich.minWindowWidth` (m). */
export const STICH_MIN_WINDOW_WIDTH = 0.9;
/** ANNAHME BKG-H: a corridor of one grid module (1,25 m) is never waste – the strip is at least this wide (m). */
export const WASTE_STRIP_MIN = 1.25;

/** s_circ_waste parameters from the profile (turning areas, Diele free rect and Garderobe) and the mode. */
export function circWasteParams(P: ProfileView): CircWasteParams {
  const mode = P.mode;
  const ta = P.tryGet('design.turningArea') ?? {};
  const turning = (mode === 'R' ? ta['R'] : ta['standard']) ?? [1.2, 1.2];
  const diele = P.tryGet('design.diele');
  const free = diele?.freeRect ?? ta['entranceDoorWBS'] ?? [1.4, 1.7];
  const gard = diele?.garderobe ?? [0.6, 1.2];
  const clear = PASSAGE_CLEAR_WIDTH[mode] ?? PASSAGE_CLEAR_WIDTH.standard;
  return {
    ...DEFAULT_CIRC_WASTE_PARAMS,
    stripWidth: mm(Math.max(clear, WASTE_STRIP_MIN)),
    turning: [mm(turning[0]), mm(turning[1])],
    entranceFree: [mm(free[0]), mm(free[1])],
    garderobeM2: gard[0] * gard[1],
    maxOvershoot: mm(STICH_MAX_OVERSHOOT),
    minWindowWidth: mm(STICH_MIN_WINDOW_WIDTH),
  };
}

/**
 * DE-scaled room prior (RFC 010/011): ProfileView.roomPrior when the profile implements it, otherwise the plain data
 * in ResolvedProfileData.priors (exact Zi, then Zi clamped to the range present for the type). null without priors.
 */
export function roomPriorOf(P: ProfileView, type: RoomType, zi: number): ResolvedRoomPrior | null {
  if (typeof P.roomPrior === 'function') return P.roomPrior(type, zi);
  const rooms = P.data?.priors?.rooms;
  if (!rooms?.length) return null;
  const ofType = rooms.filter((r) => r.type === type);
  if (!ofType.length) return null;
  const exact = ofType.find((r) => r.zi === zi);
  if (exact) return exact;
  const zs = ofType.map((r) => r.zi);
  const z = Math.min(Math.max(zi, Math.min(...zs)), Math.max(...zs));
  return ofType.find((r) => r.zi === z) ?? null;
}

/**
 * Size target of a storage room when the storage option is on (D1): the generator plans ABSTELL/HWR towards
 * min(cap, target − counted cellar), so s_size must not pull it back to the smaller Swiss median (≈ 2 m²).
 * ANNAHME BKG-H (RFC 011 §6 A5 room target, without the niche estimate).
 */
function storageRoomTarget(r: Room, ctx: UnitCtx): number {
  const o = ctx.options.storage;
  if (!o.enabled) return 0;
  const f = ctx.storageRules?.countFactors ?? DEFAULT_STORAGE_FACTORS;
  const rest = Math.max(0, o.targetM2 - f.cellar * o.cellarM2);
  if (r.variant === 'HWR') {
    // Fixer round 2 (D1): the HWR counts with its area minus the appliances (core.storageBalance)
    const h = ctx.storageRules?.hwr;
    const appl = ctx.storageRules ? hwrApplianceM2(ctx.storageRules) : DEFAULT_HWR_APPLIANCE_M2;
    return Math.min(h?.capM2 ?? 8, Math.max(h?.minArea ?? 2.5, rest / Math.max(0.1, f.HWR) + appl));
  }
  return Math.min(ctx.storageRules?.roomCapM2 ?? 6, rest);
}

function unitMetrics(u: DetailedUnit, mi: MetricsInput, P: ProfileView, ctx: UnitCtx): UnitMetrics {
  const floor = mi.floor;
  const g = mi.unitGraphs[u.id];
  const zi = zimmerOf(u.unitType);
  const rooms = u.rooms.filter((r) => r.type !== 'SCHACHT');
  const nwf = r4(rooms.reduce((a, r) => a + r.areaNet, 0));
  const fsArea = u.freisitz.reduce((a, f) => a + f.areaWoFlV, 0);
  const fs0 = u.freisitz[0];
  const woflv = r4(rooms.reduce((a, r) => a + r.areaWoFlV, 0) + fsArea);

  // circulation: Diele/Flur/open alcoves of the Diele (core isCirculationRoom) + 0,9-m path strips through day rooms
  // with ≥ 2 passages (EV-03)
  let circ = rooms.filter(isCirculationRoom).reduce((a, r) => a + r.areaNet, 0);
  for (const r of rooms) {
    if (r.zone !== 'day') continue;
    const pts: Vec2[] = [
      ...u.doors.filter((d) => d.kind !== 'freisitz' && d.between.includes(r.id)).map((d) => d.center),
      ...u.openings.filter((o) => o.between.includes(r.id)).map((o) => ({ x: (o.seg.a.x + o.seg.b.x) / 2, y: (o.seg.a.y + o.seg.b.y) / 2 })),
    ];
    if (pts.length < 2) continue;
    let len = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i] as Vec2;
      const b = pts[j] as Vec2;
      len = Math.max(len, Math.abs(a.x - b.x) + Math.abs(a.y - b.y));
    }
    circ += Math.min(0.3 * r.areaNet, (PATH_STRIP * len) / 1e6);
  }
  const circRatio = nwf > 0 ? roundScore(circ / nwf) : 0;

  const facadeLength = rooms.reduce((a, r) => a + r.facadeLength, 0);
  const facadePerNWF = nwf > 0 ? roundScore(facadeLength / 1000 / nwf) : 0;
  const facadeById = new Map(floor.facades.map((f) => [f.id, f]));
  const azimuths = new Set<number>();
  for (const r of rooms) {
    if (!(r.habitable || r.zone === 'day')) continue;
    for (const id of r.facadeIds) {
      const f = facadeById.get(id);
      if (f) azimuths.add(f.outwardAzimuth);
    }
  }
  for (const w of u.windows) azimuths.add(w.azimuth);
  const az = [...azimuths].sort((a, b) => a - b);
  let aspectDeltaDeg = 0;
  for (let i = 0; i < az.length; i++) for (let j = i + 1; j < az.length; j++) aspectDeltaDeg = Math.max(aspectDeltaDeg, angDiff(az[i] as number, az[j] as number));

  const living = rooms.filter((r) => LIVING.has(r.type) || r.mergedTags.includes('w'));
  const sunOf = (rs: readonly Room[]) => Math.max(0, ...rs.flatMap((r) => r.facadeIds.map((id) => facadeById.get(id)?.sunHours ?? 0)));
  const sunHoursLiving = living.length ? sunOf(living) : sunOf(rooms.filter((r) => r.zone === 'day'));

  const specOf = (t: RoomType) => {
    try {
      return P.room(t);
    } catch {
      return null;
    }
  };
  const bedPositions: Record<Id, number> = {};
  for (const p of u.probes) if (p.kind === 'bed') bedPositions[p.roomId] = p.count;
  for (const r of rooms) if (BED.has(r.type) && bedPositions[r.id] === undefined) bedPositions[r.id] = 0;

  // shafts
  const own = floor.shafts.filter((s) => u.shaftIds.includes(s.id)).map((s) => ({ id: s.id, rect: s.rect }));
  const shafts = own.length ? own : [
    ...floor.shafts.map((s) => ({ id: s.id, rect: s.rect })),
    ...floor.cores.flatMap((c) => c.shafts.map((r, i) => ({ id: `${c.id}:shaft:${i}`, rect: r }))),
  ];
  const shaftDistances: Record<Id, Mm> = {};
  const nearestShaft: Record<Id, Id | null> = {};
  const isHwr = (r: Room) => r.type === 'ABSTELL' && r.variant === 'HWR';
  for (const r of rooms) {
    if (!WET_POINT.has(r.type) && !r.mergedTags.includes('k') && !isHwr(r)) continue;
    let best = Number.POSITIVE_INFINITY;
    let bestId: Id | null = null;
    for (const s of shafts) for (const x of r.axisRects) {
      const d = rectDist(x, s.rect);
      if (d < best || (d === best && bestId !== null && s.id < bestId)) {
        best = d;
        bestId = s.id;
      }
    }
    if (bestId !== null) {
      shaftDistances[r.id] = best;
      nearestShaft[r.id] = bestId;
    }
  }
  const bathShafts = new Set(rooms.filter((r) => r.type === 'BAD' && (shaftDistances[r.id] ?? 1e9) <= 250).map((r) => nearestShaft[r.id]));
  const kitchenShare = rooms.some((r) => (KITCHEN.has(r.type) || r.mergedTags.includes('k')) && (shaftDistances[r.id] ?? 1e9) <= 250 && bathShafts.has(nearestShaft[r.id] ?? null));

  const windowAreaRatio: Record<Id, number> = {};
  for (const r of rooms) {
    const ws = u.windows.filter((w) => w.roomId === r.id);
    if (!ws.length || !(r.areaNet > 0)) continue;
    windowAreaRatio[r.id] = roundScore(ws.reduce((a, w) => a + (w.roughWidth * w.roughHeight) / 1e6, 0) / r.areaNet);
  }
  const maxEscapeDistance = Math.max(0, ...mi.escape.filter((e) => e.unitId === u.id).map((e) => e.distance));

  // band
  const dt = P.tryGet('design.unit')?.defaultTarget?.[String(zi)];
  const cap = capFor(ctx.caps, zi, u.persons);
  const lo = ctx.caps?.minArea ?? dt?.[0] ?? null;
  const hi = cap ?? dt?.[1] ?? null;
  const woflvForCap = ctx.caps?.freisitzOnTopOfCap ? woflv - fsArea : woflv;
  const band = sBand(woflvForCap, ctx.caps ? (ctx.caps.minArea ?? null) : lo, hi, ctx.tol);

  // terms
  const habitable = rooms.filter((r) => r.habitable);
  const depthRooms: DepthRoom[] = habitable.map((r) => {
    const W = r.facadeLength / 1000;
    return { area: r.areaNet, W, L: W > 0 ? r.areaNet / W : 0, H: ctx.head / 1000 };
  });
  const light = sLight(depthRooms, facadePerNWF);
  const bedCounts = rooms.filter((r) => BED.has(r.type)).map((r) => bedPositions[r.id] ?? 0);
  // every real probe failure counts (review round 1: the Diele free rect and the kitchen run were silent)
  const livingPass = u.probes.filter((p) => p.kind === 'kitchenRun' || p.kind === 'dining' || p.kind === 'sofa' || p.kind === 'tvWall' || p.kind === 'dieleFree').map((p) => p.pass);
  // D4: kitchen-zone checks (closed kitchen daylight/area, separable bay of a Wohnküche) join the living part
  for (const c of kitchenChecks(u, ctx.options.kitchenMode, ctx.kitchenRules)) livingPass.push(c.pass);
  // D3: bath width quality 1,50 → 1,70 m (clear width = short side of the largest net rect)
  const badSpec = specOf('BAD');
  const bathQ = rooms.filter((r) => r.type === 'BAD').map((r) => {
    const nr = largestNetRect(r);
    const w = (nr ? minSide(nr) : r.minWidth) / 1000;
    const lo = badSpec ? (badSpec.effMinWidth ?? badSpec.minWidth) : 1.5;
    return bathQuality(w, lo, badSpec?.qualityMinWidth);
  });

  // acoustic (EV-16)
  let conflict = 0;
  let perimeter = 0;
  const foreign = floor.units.filter((x) => x.id !== u.id).flatMap((x) => x.rooms);
  const coreRects = floor.cores.flatMap((c) => [
    { r: c.stairRect, w: ACOUSTIC_WEIGHTS.stair },
    { r: c.landing, w: ACOUSTIC_WEIGHTS.stair },
    ...(c.liftRect ? [{ r: c.liftRect, w: ACOUSTIC_WEIGHTS.lift }] : []),
  ]);
  const ownWet = rooms.filter((r) => r.type === 'BAD' || r.type === 'WC');
  for (const b of rooms.filter((r) => BED.has(r.type))) {
    for (const x of b.axisRects) {
      for (const f of foreign) for (const y of f.axisRects) {
        const l = sharedLength(x, y);
        if (!l) continue;
        perimeter += l;
        if (DAY_WET.has(f.type)) conflict += ACOUSTIC_WEIGHTS.foreignDayWet * l;
      }
      for (const c of coreRects) {
        const l = sharedLength(x, c.r);
        perimeter += l;
        conflict += c.w * l;
      }
      for (const wroom of ownWet) for (const y of wroom.axisRects) conflict += ACOUSTIC_WEIGHTS.ownWc * sharedLength(x, y);
    }
  }

  // room proportions (s_ar_module, EV-06) + WBS module. NOTE: s_aspect is NOT a room proportion – it is the angle
  // between the main facade orientations (Durchwohnen, aspectDeltaDeg). Room proportions are measured on the
  // largest net rect AND on the bounding box of all axis rects (multi-rect strips, review round 1), for habitable
  // rooms and for baths / WCs.
  const wbs = P.tryGet('design.wbsModule14') ?? [];
  const bboxAspect = (r: Room): number => {
    const xs0 = Math.min(...r.axisRects.map((q) => q.x0));
    const xs1 = Math.max(...r.axisRects.map((q) => q.x1));
    const ys0 = Math.min(...r.axisRects.map((q) => q.y0));
    const ys1 = Math.max(...r.axisRects.map((q) => q.y1));
    return r.axisRects.length ? Math.max(xs1 - xs0, ys1 - ys0) / Math.max(1, Math.min(xs1 - xs0, ys1 - ys0)) : 1;
  };
  // AP-6: band per type from rules.json maxAspect (soft) / maxAspectHard (hard) and the SD v3 quantiles. An L-shaped
  // living room (several axis rects filling < 85 % of their bbox) is measured on its bbox only – its legs are no
  // hose (datensaetze-integration §1.3: "WOHNEN mit L-Form gesondert").
  const lShaped = (r: Room): boolean => {
    if (r.axisRects.length < 2) return false;
    const xs0 = Math.min(...r.axisRects.map((q) => q.x0));
    const xs1 = Math.max(...r.axisRects.map((q) => q.x1));
    const ys0 = Math.min(...r.axisRects.map((q) => q.y0));
    const ys1 = Math.max(...r.axisRects.map((q) => q.y1));
    const box = (xs1 - xs0) * (ys1 - ys0);
    return box > 0 && r.axisRects.reduce((a, q) => a + areaMm2(q), 0) < 0.85 * box;
  };
  const aspects: AspectSample[] = [...habitable, ...rooms.filter((r) => SANITARY.has(r.type))].map((r) => {
    const nr = largestNetRect(r);
    const a = LIVING.has(r.type) && lShaped(r) ? bboxAspect(r) : Math.max(nr ? rectAspect(nr) : 1, bboxAspect(r));
    return { aspect: a, band: aspectBand(r.type, specOf(r.type)) };
  });
  const moduleFits = rooms.filter((r) => BED.has(r.type)).map((r) => {
    const nr = largestNetRect(r);
    if (!nr) return false;
    const W = nr.x1 - nr.x0;
    const H = nr.y1 - nr.y0;
    return wbs.some(([a, b]) => (W >= mm(a) && H >= mm(b)) || (W >= mm(b) && H >= mm(a)));
  });
  const sAr = aspects.length ? clamp01(aspects.reduce<number>((a, x) => a + (typeof x === 'number' ? aspectScore(x) : aspectScore(x.aspect, x.band)), 0) / aspects.length) : 1;

  // walls
  const interiorLen = u.walls.filter((w) => w.kind === 'inner' || w.kind === 'shaft').reduce((a, w) => a + Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y), 0) / 1000;
  const over6 = rooms.filter((r) => r.polygonNet.outer.length > 6).length;

  // orientation
  let dayWin = 0;
  let northWin = 0;
  const dayIds = new Set(rooms.filter((r) => r.zone === 'day').map((r) => r.id));
  for (const w of u.windows) {
    if (!dayIds.has(w.roomId)) continue;
    const a = w.roughWidth * w.roughHeight;
    dayWin += a;
    if (inSector(w.azimuth, ctx.northSector)) northWin += a;
  }

  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const kindOf = (r: Room | undefined): ShaftPointKind => (!r ? 'sanitary' : SANITARY.has(r.type) ? 'sanitary' : isHwr(r) ? 'hwr' : 'kitchen');
  const shaftPoints: ShaftPoint[] = Object.keys(shaftDistances).sort().map((k) => ({ d: (shaftDistances[k] as number) / 1000, kind: kindOf(roomById.get(k)) }));
  const sShaftV = sShaft(shaftPoints, kitchenShare);

  // s_size (RFC 010 §4): rooms with a DE-scaled prior; never below the mode's minimum area (BF/R baths are larger)
  const sizeSamples: SizeSample[] = [];
  for (const r of rooms) {
    const pr = roomPriorOf(P, r.type, zi);
    if (!pr || !(r.areaNet > 0)) continue;
    let target = Math.max(pr.targetM2, specOf(r.type)?.effMinArea ?? 0);
    if (r.type === 'ABSTELL') target = Math.max(target, storageRoomTarget(r, ctx));
    sizeSamples.push({ area: r.areaNet, target, sigmaLn: pr.sigmaLn });
  }

  // D1 storage balance (absent when the option is off ⇒ s_storage neutral 1)
  let storage: StorageBalanceM2 | undefined;
  if (ctx.options.storage.enabled) {
    const nicheM2 = u.probes.filter((p) => p.kind === 'storageNiche' && p.pass).reduce((a, p) => a + placementsAreaM2(p.placements), 0);
    storage = storageBalance(rooms, nicheM2, ctx.options.storage, ctx.storageRules?.countFactors ?? DEFAULT_STORAGE_FACTORS, storageNicheRoomIds(u.probes), ctx.storageRules ? hwrApplianceM2(ctx.storageRules) : DEFAULT_HWR_APPLIANCE_M2);
  }
  const parts = graphParts(u, g, circRatio, light.s, sAr);
  // RFC 014 (U3b): dead ends beyond the last door and circulation outside the required corridor
  const waste = circWaste(u, [...u.walls, ...floor.walls], ctx.waste);
  const terms: Partial<Record<ScoreTermId, number>> = {
    s_circ: sCirc(circRatio, zi),
    s_circ_waste: sCircWaste(waste.wasteM2, nwf),
    s_light: light.s,
    s_sun: sSun(sunHoursLiving),
    s_furn: sFurn(bedCounts, livingPass, bathQ),
    s_aspect: sAspect(aspectDeltaDeg),
    s_acoustic: sAcoustic(conflict, perimeter),
    s_ar_module: sArModule(aspects, moduleFits),
    s_shaft: sShaftV,
    s_graph: sGraph(parts),
    s_walls: sWalls(interiorLen, nwf, over6),
    s_orient: sOrient(dayWin > 0 ? northWin / dayWin : 0),
    s_size: sSize(sizeSamples),
    s_storage: sStorage(storage),
  };
  return {
    woflv,
    nuf: nwf,
    circulationArea: r4(circ),
    circRatio,
    facadeLength,
    facadePerNWF,
    aspectDeltaDeg,
    sunHoursLiving,
    bedPositions,
    shaftDistances,
    windowAreaRatio,
    maxEscapeDistance,
    // deviation is signed: > 0 above the band (cap or Regelwerk upper value), < 0 below (score.sSize uses the sign)
    band: { cap, inBand: band.inBand, s_band: band.s_band, deviation: hi !== null && woflvForCap > hi ? band.deviation : -band.deviation },
    terms,
    graphParts: parts,
    ...(storage ? { storage } : {}),
    // RFC 017
    ...(fs0 ? { freisitzKind: fs0.kind === 'balcony' ? 'balkon' : fs0.openSides.length >= 2 ? 'eckloggia' : 'loggia' } : {}),
  };
}

/** Per-unit and floor metrics (FloorMetrics incl. E6 report-only figures). Deterministic. */
export function computeMetrics(mi: MetricsInput, P: ProfileView): { floor: FloorMetrics; units: Record<Id, UnitMetrics> } {
  const floor: DetailedFloor = mi.floor;
  const b = mi.input.building;
  const win = P.tryGet('design.window');
  const head = mm(win?.head ?? 2.285);
  const caps = P.tryGet('funding.caps') ?? null;
  const tol = P.tryGet('funding.bandTolerance') ?? 0.15;
  const orient = P.tryGet('design.orientation');
  const northSector = (orient?.northSector ?? [315, 45]) as [number, number];
  const options = resolveProjectOptions(mi.input.options);
  const storageRules = P.tryGet('design.storage');
  const kitchenRules = P.tryGet('design.kitchen');
  const waste = circWasteParams(P);
  const units: Record<Id, UnitMetrics> = {};
  for (const u of [...floor.units].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
    units[u.id] = unitMetrics(u, mi, P, { head, caps, tol, northSector, options, storageRules, kitchenRules, waste });
  }
  const list = floor.units.map((u) => units[u.id] as UnitMetrics);
  const bgfMm2 = polygonArea(floor.outline);
  const innerMm2 = polygonArea(mi.plate.innerLocal);
  let wallsMm2 = 0;
  // the gallery parapet (open side of a Laubengang, 'wall:parapet:…') is no wall of the NGF balance
  for (const w of floor.walls) if (w.kind !== 'outer' && w.kind !== 'parapet' && !w.id.startsWith('wall:parapet:')) wallsMm2 += (Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y)) * w.thickness;
  for (const u of floor.units) for (const w of u.walls) wallsMm2 += (Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y)) * w.thickness;
  // Nutzer 06.11.2026 (offene Erschließung günstiger): an open gallery inside the outline is BGF(S) by DIN 277 (not
  // enclosed on all sides); the efficiency figures refer to BGF(R)/NGF(R), the gallery weighs through its cost (s_erschl)
  const openMm2 = rectsUnionArea(floor.circulation.filter((c) => c.kind === 'GALLERY').map((c) => c.rect));
  const ngf = r4(Math.max(0, innerMm2 - wallsMm2 - openMm2) / 1e6);
  /** BGF(R) (DIN 277): outline minus open galleries */
  const bgf = r4(Math.max(0, bgfMm2 - openMm2) / 1e6);
  const nuf = r4(list.reduce((a, m) => a + m.nuf, 0));
  const wfTotal = r4(list.reduce((a, m) => a + m.woflv, 0));
  const eff = bgf > 0 ? roundScore(wfTotal / bgf) : 0;
  const aVF = r4(rectsUnionArea([...floor.cores.map((c) => c.placement.rect), ...floor.circulation.map((c) => c.rect)]) / 1e6);
  const mixCounts: Partial<Record<UnitTypeKey, number>> = {};
  for (const u of floor.units) mixCounts[u.unitType] = (mixCounts[u.unitType] ?? 0) + 1;
  const totalUnits = floor.units.length;
  const shareSum = mi.input.mix.reduce((a, m) => a + Math.max(0, m.share), 0);
  const types = new Set<UnitTypeKey>([...mi.input.mix.map((m) => m.unitType), ...(Object.keys(mixCounts) as UnitTypeKey[])]);
  let diff = 0;
  for (const t of [...types].sort()) {
    const p = shareSum > 0 ? mi.input.mix.filter((m) => m.unitType === t).reduce((a, m) => a + Math.max(0, m.share), 0) / shareSum : 0;
    const q = totalUnits > 0 ? (mixCounts[t] ?? 0) / totalUnits : 0;
    diff += Math.abs(p - q);
  }
  const mixPct = roundScore(100 * (1 - 0.5 * diff));
  const uniqueUnits = new Set(floor.units.map((u) => `${u.unitType}|${u.derivationId}`)).size;
  const maxEsc = mm(P.tryGet('law.escape.maxDistance') ?? 35);
  const escape = floor.units.map((u) => {
    const d = (units[u.id] as UnitMetrics).maxEscapeDistance;
    return { unitId: u.id, maxDistance: d, status: (d <= maxEsc ? 'ok' : 'fail') as 'ok' | 'fail' };
  });
  const topFFL = b.topFloorFFL ?? Math.max(0, b.storeys - 1) * b.storeyHeight;
  const liftRequired = liftIsRequired(P, b.storeys, topFFL);
  const n = b.unitsTotalEstimate ?? totalUnits * Math.max(1, b.storeys);
  const maxUnitArea = Math.max(0, ...list.map((m) => m.woflv));
  const facadeAreaMm2 = floor.facades.reduce((a, f) => a + Math.abs(f.seg.b.x - f.seg.a.x) + Math.abs(f.seg.b.y - f.seg.a.y), 0) * b.storeyHeight;
  const windowMm2 = floor.units.reduce((a, u) => a + u.windows.reduce((s, w) => s + w.roughWidth * w.roughHeight, 0), 0);
  const reportOnly: Record<string, number> = {
    WF_BGF: eff,
    /** BGF(S) (DIN 277): open galleries inside the outline (m²) */
    BGF_S: r4(openMm2 / 1e6),
    [HAS_GALLERY]: floor.circulation.some((c) => c.kind === 'GALLERY') ? 1 : 0,
    NGF_BGF: bgf > 0 ? roundScore(ngf / bgf) : 0,
    aVF_gF: bgf > 0 ? roundScore(aVF / bgf) : 0,
    facade_gF: bgfMm2 > 0 ? roundScore(facadeAreaMm2 / bgfMm2) : 0,
    window_gF: bgfMm2 > 0 ? roundScore(windowMm2 / bgfMm2) : 0,
    // RFC 018 §3 (Raumpilot Grundlagen S. 332–333, Nutzer 03.11.2026): Wohnfläche je m² allgemeiner Verkehrsfläche
    // (Raumpilot: Zweispänner ≈ 13, Vierspänner ≈ 20, Außengang ≈ 5–7, Diagramm). Schweizer Daten (floor-priors, Kern
    // p50 je 2 WE): Spänner 15,7 m², Laubengang 37,3 m² ⇒ ≈ 9,5 bzw. ≈ 4 bei 75-m²-Wohnungen – nur Kennzahl, kein Ranking
    wfPerAVF: aVF > 0 ? roundScore(wfTotal / aVF) : 0,
    // Nutzer 03.11.2026 (Eckkern + Laubengang statt zweitem Treppenhaus): Erschließungsbilanz je Geschoss in € je m² WF
    // RFC 020: plus the EG surcharge per core (Eingang, Windfang, Briefkästen), spread over the storeys
    [ERSCHL_COST_KEY]: wfTotal > 0 ? Math.round((erschliessungKosten(floor, { escapeBuilt: options.secondEscape === 'baulich' }) + (EG_COST_PER_CORE * floor.cores.length) / Math.max(1, b.storeys)) / wfTotal) : 0,
    // RFC 019: Fassadenlänge je m² WF (Kostenproxy) and Versätze der Wohnungstrennwände (Tragwerksregelmäßigkeit)
    [FASSADE_KEY]: wfTotal > 0 ? roundScore(floor.facades.reduce((a, f) => a + Math.abs(f.seg.b.x - f.seg.a.x) + Math.abs(f.seg.b.y - f.seg.a.y), 0) / 1000 / wfTotal) : 0,
    [TRAGWERK_KEY]: partyWallJogs(floor.walls),
    // RFC 020: measured figures of the sharpened matrix (Verkehrsfläche gesamt, Belichtung, Nassräume, Schächte, …)
    ...matrixFigures(floor, units, { wfTotal, aVF, ngf, bgf, storeys: b.storeys, mixGiven: mi.input.mix.some((x) => x.share > 0) }),
    effFlag: eff < 0.56 ? 1 : 0,
    ngfFlag: bgf > 0 && ngf / bgf < 0.83 ? 1 : 0,
    // RFC 014: resolved options that score/select must also see in rescore (mix policy, Sonderlösungen)
    ...optionFlags(options),
  };
  const floorMetrics: FloorMetrics = {
    bgf,
    ngf,
    nuf,
    wfTotal,
    eff,
    aVF,
    aVF_gF: bgf > 0 ? roundScore(aVF / bgf) : 0,
    mixPct,
    mixCounts,
    uniqueUnits,
    totalUnits,
    escape,
    liftRequired,
    gk: gkOf(topFFL, P, n, maxUnitArea),
    barrierFreeUnitsRequired: barrierFreeRequired(P, unitsPerStoreyOf(b, totalUnits), liftRequired, gkOf(topFFL, P, n, maxUnitArea)),
    reportOnly,
  };
  return { floor: floorMetrics, units };
}
