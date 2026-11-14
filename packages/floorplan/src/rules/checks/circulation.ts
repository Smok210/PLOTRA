/**
 * RFC 014 § 3 (U3, Phase E) – circulation rules of the report:
 *  - EV-PASSAGE (hard, Entwurfsminimum): clear passage width (0,90 m; BF/R 1,20 m) along every circulation path from
 *    the Wohnungstür to each room door, measured on the FREE circulation polygon (net polygons of Diele/Flur and the
 *    pass-through day room of a Wohnflur, door/opening gaps between them, minus built-in niches and the Garderobe) with
 *    the same raster test as the generator (core/passage).
 *  - EV-FLUR-STICH (hard, Büro): a FLUR ends at its last door – the end beyond the far jamb of the last door or opening
 *    is at most circulation.stich.maxOvershoot (0,30 m) unless it has a purpose (window ≥ 0,90 m at the corridor end
 *    or a storage niche ≥ 0,60 × 0,60 m there). Applies „sinngemäß“ to the elongated pieces of a DIELE (Phase E review
 *    r0-3); a niche excuses at most its own length (≤ 1,5 m²). An open alcove of the Diele (core isOpenBay) counts as
 *    circulation in s_circ_waste and the circulation share instead.
 * Never reported as "Rechtsverstoß" (category design).
 */
import { GARDEROBE_REACH_MM, fmtNum, isCirculationRoom, mm, passageBottleneck, passageCheck, placementsAreaM2, STORAGE_NICHE_MAX_AREA_M2, type PassageZone } from '@/core';
import { maxRectDecomposition, swingSector, swingsCollide, type SwingSector } from '@/geom';
import type { CirculationRules, DetailedUnit, Door, Mode, Rect, Room, RoomType, RulesJson } from '@/model';
import rulesData from '@/data/rules.json';
import type { CheckFn, RuleOutcome } from './types';
import { fm, sortedUnits, toMeter } from './util';

const CIRCULATION = (rulesData as unknown as RulesJson).circulation as CirculationRules | undefined;
const CIRC: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR']);
const DAY: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE']);
/** dock depth in front of a door (rules.json circulation.passage: „0,30 m vor der Tür“) + half a party wall */
const DOCK = 300 + 175;
/** a door lies on a wall of a net rect when its centre is within this distance of the rect side (half a wall + tol.) */
const ON_WALL = 200;
/** EV-FLUR-STICH: net pieces narrower than this are slivers, not corridor (mm) [ANNAHME BKG-H] */
const STICH_MIN_PIECE_MM = 600;
/** EV-FLUR-STICH: tolerance of one 125-mm grid step on maxOvershoot (generator cuts on the grid) */
const GRID_TOL_MM = 125;

function passageParams(mode: Mode): { clear: number; raster: number } {
  const c = CIRCULATION?.passage;
  return {
    clear: mm(c?.clearWidth[mode] ?? (mode === 'standard' ? 0.9 : 1.2)),
    raster: Math.max(5, mm(c?.raster ?? 0.025)),
  };
}

function netRects(r: Room): Rect[] {
  try {
    return maxRectDecomposition(r.polygonNet);
  } catch {
    return [];
  }
}

/** Door segment along its wall: vertical (wall along y) or horizontal, wall coordinate c, [lo, hi] (clear width). */
function doorLine(d: Door, rects: readonly Rect[]): { vertical: boolean; c: number; lo: number; hi: number } {
  const half = Math.ceil(d.clearWidth / 2);
  // the wall orientation from the nearest net-rect side of the adjacent rooms
  let bx = Number.POSITIVE_INFINITY;
  let by = Number.POSITIVE_INFINITY;
  for (const q of rects) {
    if (d.center.y >= q.y0 && d.center.y <= q.y1)
      bx = Math.min(bx, Math.abs(q.x0 - d.center.x), Math.abs(q.x1 - d.center.x));
    if (d.center.x >= q.x0 && d.center.x <= q.x1)
      by = Math.min(by, Math.abs(q.y0 - d.center.y), Math.abs(q.y1 - d.center.y));
  }
  const vertical = bx < by;
  return vertical
    ? { vertical, c: d.center.x, lo: d.center.y - half, hi: d.center.y + half }
    : { vertical, c: d.center.y, lo: d.center.x - half, hi: d.center.x + half };
}

function zoneOf(l: { vertical: boolean; c: number; lo: number; hi: number }, depth: number): Rect {
  return l.vertical
    ? { x0: l.c - depth, y0: l.lo, x1: l.c + depth, y1: l.hi }
    : { x0: l.lo, y0: l.c - depth, x1: l.hi, y1: l.c + depth };
}

/** Rooms walkable for EV-PASSAGE: Diele/Flur and a day room that is the only access of a FLUR (Wohnflur). */
function walkRooms(u: DetailedUnit): Set<string> {
  const byId = new Map(u.rooms.map((r) => [r.id, r]));
  const neigh = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!neigh.has(a)) neigh.set(a, new Set());
    if (!neigh.has(b)) neigh.set(b, new Set());
    neigh.get(a)!.add(b);
    neigh.get(b)!.add(a);
  };
  for (const d of u.doors) if (d.kind === 'interior') link(d.between[0], d.between[1]);
  for (const o of u.openings) link(o.between[0], o.between[1]);
  const walk = new Set(u.rooms.filter((r) => CIRC.has(r.type)).map((r) => r.id));
  const circ = new Set(walk);
  for (const r of u.rooms) {
    if (!DAY.has(r.type)) continue;
    for (const n of neigh.get(r.id) ?? []) {
      const fl = byId.get(n);
      if (!fl || fl.type !== 'FLUR') continue;
      if (![...(neigh.get(n) ?? [])].some((x) => circ.has(x))) walk.add(r.id);
    }
  }
  return walk;
}

/** EV-PASSAGE query of a detailed unit (net polygons, LOCAL frame); null = nothing to check. */
export function unitPassageQuery(
  u: DetailedUnit,
  mode: Mode,
): { free: Rect[]; blocked: Rect[]; starts: Rect[]; targets: PassageZone[]; clear: number; raster: number } | null {
  const walk = walkRooms(u);
  if (!walk.size) return null;
  const { clear, raster } = passageParams(mode);
  const nets = new Map<string, Rect[]>();
  for (const r of u.rooms) nets.set(r.id, netRects(r));
  const allRects = [...nets.values()].flat();
  const free: Rect[] = [];
  for (const id of [...walk].sort()) free.push(...(nets.get(id) ?? []));
  // gaps of doors and openings between two walkable rooms (the door clear width is EV-DOOR's business: bridged with
  // at least the passage width so that only the circulation polygon is measured)
  for (const d of [...u.doors].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (d.kind !== 'interior' || !walk.has(d.between[0]) || !walk.has(d.between[1])) continue;
    const l = doorLine(d, allRects);
    const w = Math.max(clear, l.hi - l.lo);
    const mid = (l.lo + l.hi) / 2;
    free.push(zoneOf({ ...l, lo: Math.floor(mid - w / 2), hi: Math.ceil(mid + w / 2) }, ON_WALL));
  }
  for (const o of u.openings) {
    if (!walk.has(o.between[0]) || !walk.has(o.between[1])) continue;
    const vertical = o.seg.a.x === o.seg.b.x;
    const l = vertical
      ? { vertical, c: o.seg.a.x, lo: Math.min(o.seg.a.y, o.seg.b.y), hi: Math.max(o.seg.a.y, o.seg.b.y) }
      : { vertical, c: o.seg.a.y, lo: Math.min(o.seg.a.x, o.seg.b.x), hi: Math.max(o.seg.a.x, o.seg.b.x) };
    free.push(zoneOf(l, ON_WALL));
  }
  // fixed installations in the way: built-in niches / cupboards of Diele and Flur, the kitchen run of a Wohnflur room
  const blocked: Rect[] = [];
  for (const p of u.probes) {
    if (!walk.has(p.roomId) || !p.pass) continue;
    if (p.kind === 'storageNiche' || p.kind === 'kitchenRun') blocked.push(...p.placements);
  }
  const entrance = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
  if (!entrance || !entrance.between.some((x) => walk.has(x))) return null;
  const starts = [zoneOf(doorLine(entrance, allRects), DOCK)];
  const label = new Map(u.rooms.map((r) => [r.id, r.label_de]));
  const targets: PassageZone[] = [];
  for (const d of [...u.doors].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (d.kind !== 'interior') continue;
    const inA = walk.has(d.between[0]);
    const inB = walk.has(d.between[1]);
    if (inA === inB) continue;
    const other = inA ? d.between[1] : d.between[0];
    targets.push({ id: `${d.id}|${label.get(other) ?? other}`, zone: zoneOf(doorLine(d, allRects), DOCK) });
  }
  return { free, blocked, starts, targets, clear, raster };
}

const evPassage: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const q = unitPassageQuery(u, P.mode);
    if (!q || !q.targets.length) continue;
    const res = passageCheck(q);
    const req = q.clear / 1000;
    if (res.ok) {
      out.push({
        status: 'pass',
        message_de: `Durchgang ≥ ${fm(req)} vom Eingang zu allen Türen an Diele/Flur.`,
        elementIds: [u.id],
        measured: req,
        required: req,
        unit: 'm',
        idSuffix: u.id,
      });
      continue;
    }
    const width = passageBottleneck(
      { free: q.free, blocked: q.blocked, raster: q.raster, starts: q.starts, targets: q.targets },
      q.clear,
    );
    const names = res.unreachable.map((x) => x.split('|')[1] ?? x);
    const doors = res.unreachable.map((x) => x.split('|')[0] as string);
    out.push({
      status: 'fail',
      message_de: res.noStart
        ? `Durchgang an der Wohnungstür schmaler als ${fm(req)} (lichte Breite am Engpass ${fmtNum(width / 1000, 2)} m).`
        : `Kein Durchgang ${fm(req)} zu ${names.join(', ')} – lichte Breite am Engpass ${fmtNum(width / 1000, 2)} m (z. B. Einbauten wie WC/Abstellraum schnüren den Weg ein).`,
      elementIds: [u.id, ...doors],
      measured: toMeter(width),
      required: req,
      unit: 'm',
      idSuffix: u.id,
    });
  }
  return out;
};

interface Feature {
  lo: number;
  hi: number;
}

/**
 * Overshoot of each corridor room (FLUR, DIELE) beyond its last door / opening (mm), per
 * end of each elongated piece, and whether the end has a purpose (window, storage niche ≤ 1,5 m² that covers the
 * overshoot up to maxOvershoot). Exported for tests and the score (s_circ_waste).
 */
export function flurOvershoots(u: DetailedUnit): { roomId: string; overshoot: number; purpose: boolean; end: Rect }[] {
  const out: { roomId: string; overshoot: number; purpose: boolean; end: Rect }[] = [];
  const nets = new Map(u.rooms.map((r) => [r.id, netRects(r)]));
  const allRects = [...nets.values()].flat();
  const nw = CIRCULATION?.stich;
  const winMin = mm(nw?.minWindowWidth ?? 0.9);
  const nicheMin = mm(nw?.minNicheDepth ?? 0.6);
  const max = mm(nw?.maxOvershoot ?? 0.3);
  for (const room of [...u.rooms].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    // FLUR and DIELE (an open alcove of the Diele is circulation in s_circ_waste and the circulation share, but no
    // corridor end of its own – G3/SN: the hard finding removed every partition with the bath at the shaft)
    if (room.type !== 'FLUR' && room.type !== 'DIELE') continue;
    const ns = nets.get(room.id) ?? [];
    const doors = u.doors.filter((d) => d.between.includes(room.id)).map((d) => doorLine(d, allRects));
    const opens = u.openings
      .filter((o) => o.between.includes(room.id))
      .map((o) => {
        const vertical = o.seg.a.x === o.seg.b.x;
        return vertical
          ? { vertical, c: o.seg.a.x, lo: Math.min(o.seg.a.y, o.seg.b.y), hi: Math.max(o.seg.a.y, o.seg.b.y) }
          : { vertical, c: o.seg.a.y, lo: Math.min(o.seg.a.x, o.seg.b.x), hi: Math.max(o.seg.a.x, o.seg.b.x) };
      });
    const lines = [...doors, ...opens];
    for (const n of ns) {
      const horiz = n.x1 - n.x0 >= n.y1 - n.y0;
      const [a0, a1] = horiz ? [n.x0, n.x1] : [n.y0, n.y1];
      const [b0, b1] = horiz ? [n.y0, n.y1] : [n.x0, n.x1];
      const feats: Feature[] = [];
      for (const l of lines) {
        // door on a long side: wall coordinate at b0/b1, interval along the axis
        const along = horiz ? !l.vertical : l.vertical;
        if (along && (Math.abs(l.c - b0) <= ON_WALL || Math.abs(l.c - b1) <= ON_WALL)) {
          const lo = Math.max(a0, l.lo);
          const hi = Math.min(a1, l.hi);
          if (hi > lo) feats.push({ lo, hi });
        } else if (!along && Math.min(l.hi, b1) - Math.max(l.lo, b0) > 0) {
          if (Math.abs(l.c - a0) <= ON_WALL) feats.push({ lo: a0, hi: a0 });
          else if (Math.abs(l.c - a1) <= ON_WALL) feats.push({ lo: a1, hi: a1 });
        }
      }
      // joins to the other pieces of the same corridor count as features (the corridor continues there)
      for (const m of ns) {
        if (m === n) continue;
        const touch = horiz
          ? m.y0 <= n.y1 && m.y1 >= n.y0 && m.x1 > n.x0 && m.x0 < n.x1
          : m.x0 <= n.x1 && m.x1 >= n.x0 && m.y1 > n.y0 && m.y0 < n.y1;
        if (!touch) continue;
        const lo = Math.max(a0, horiz ? m.x0 : m.y0);
        const hi = Math.min(a1, horiz ? m.x1 : m.y1);
        if (hi >= lo) feats.push({ lo, hi });
      }
      // only elongated corridor pieces with doors; never a sliver of the maximal-rect decomposition (a 0,125-m strip
      // along a wall jog of a Diele is no corridor end – G4/SN, Phase E review r0-3)
      if (!feats.length || a1 - a0 < 2 * (b1 - b0) || b1 - b0 < STICH_MIN_PIECE_MM) continue;
      const first = Math.min(...feats.map((f) => f.lo));
      const last = Math.max(...feats.map((f) => f.hi));
      for (const [ov, end] of [
        [first - a0, horiz ? { x0: a0, y0: b0, x1: first, y1: b1 } : { x0: b0, y0: a0, x1: b1, y1: first }],
        [a1 - last, horiz ? { x0: last, y0: b0, x1: a1, y1: b1 } : { x0: b0, y0: last, x1: b1, y1: a1 }],
      ] as [number, Rect][]) {
        if (ov <= 0) continue;
        const win = u.windows.some(
          (w) =>
            w.roomId === room.id &&
            w.roughWidth >= winMin &&
            w.center.x >= end.x0 - ON_WALL &&
            w.center.x <= end.x1 + ON_WALL &&
            w.center.y >= end.y0 - ON_WALL &&
            w.center.y <= end.y1 + ON_WALL,
        );
        // a niche is a purpose for its own length only (review r0-3: a 5,5-m² open corridor end is no niche)
        const niche = u.probes.some(
          (p) =>
            p.roomId === room.id &&
            p.kind === 'storageNiche' &&
            p.pass &&
            placementsAreaM2(p.placements) <= STORAGE_NICHE_MAX_AREA_M2 + 0.005 &&
            p.placements.some(
              (q) =>
                Math.min(q.x1, end.x1) - Math.max(q.x0, end.x0) > 0 &&
                Math.min(q.y1, end.y1) - Math.max(q.y0, end.y0) > 0 &&
                Math.min(q.x1 - q.x0, q.y1 - q.y0) >= nicheMin &&
                ov <= (horiz ? q.x1 - q.x0 : q.y1 - q.y0) + max,
            ),
        );
        // Garderobe (Nutzer 04.11.2026): a Diele end within reach of the entrance door is the wardrobe wall, no dead end
        const ent = u.doors.find((d) => d.kind === 'entrance');
        const garderobe = room.type === 'DIELE' && !!ent && Math.max(
          Math.max(0, end.x0 - ent.center.x, ent.center.x - end.x1),
          Math.max(0, end.y0 - ent.center.y, ent.center.y - end.y1),
        ) <= GARDEROBE_REACH_MM;
        out.push({ roomId: room.id, overshoot: ov, purpose: win || niche || garderobe, end });
      }
    }
  }
  return out;
}

const evFlurStich: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  const max = mm(CIRCULATION?.stich.maxOvershoot ?? 0.3);
  for (const u of sortedUnits(ri)) {
    if (!u.rooms.some(isCirculationRoom)) continue;
    const ov = flurOvershoots(u);
    // one 125-mm grid step of tolerance: the generator snaps its cuts to the grid (STICH_KUERZEN)
    const bad = ov.filter((o) => o.overshoot > max + GRID_TOL_MM && !o.purpose);
    const worst = ov.reduce((m, o) => Math.max(m, o.purpose ? 0 : o.overshoot), 0);
    const worstId = bad.reduce<{ roomId: string; overshoot: number } | null>((m, o) => (!m || o.overshoot > m.overshoot ? o : m), null)?.roomId;
    const worstType = u.rooms.find((r) => r.id === worstId)?.type;
    const what = worstType === 'DIELE' ? 'Diele' : 'Flur';
    out.push(
      bad.length
        ? {
            status: 'fail',
            message_de: `${what} läuft ${fm(worst / 1000)} über die letzte Tür hinaus ohne Zweck (kein Fenster, keine Abstellnische am Ende; zulässig ≤ ${fm(max / 1000)}) – Fläche dem Raum am Ende zuschlagen (STICH_KUERZEN).`,
            elementIds: [u.id, ...[...new Set(bad.map((b) => b.roomId))]],
            measured: toMeter(worst),
            required: max / 1000,
            unit: 'm',
            idSuffix: u.id,
          }
        : {
            status: 'pass',
            message_de: `Flur und Diele enden an der letzten Tür (Überstand ≤ ${fm(max / 1000)} oder mit Zweck).`,
            elementIds: [u.id],
            measured: toMeter(worst),
            required: max / 1000,
            unit: 'm',
            idSuffix: u.id,
          },
    );
  }
  return out;
};

/**
 * EV-TUER-AUFSCHLAG (Nutzer 14.11.2026, hard): keine zwei Türflügel einer Wohnung schlagen in dieselbe Fläche (Wohnungstür, Bad-
 * und Abstelltür in einer kleinen Diele) – dieselbe Viertelkreis-Geometrie wie die Zeichnung (geom/swing).
 */
const evTuerAufschlag: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  const floorWalls = ri.floor.walls ?? [];
  for (const u of sortedUnits(ri)) {
    const wallById = new Map([...floorWalls, ...(u.walls ?? [])].map((w) => [w.id, w]));
    const rectsOf = new Map(u.rooms.map((r) => [r.id, r.axisRects]));
    const secs = u.doors.map((d) => swingSector(d, wallById.get(d.wallId), rectsOf.get(d.swingInto))).filter((x): x is SwingSector => !!x);
    const pairs: [string, string][] = [];
    for (let i = 0; i < secs.length; i++) for (let j = i + 1; j < secs.length; j++) if (swingsCollide(secs[i]!, secs[j]!)) pairs.push([secs[i]!.doorId, secs[j]!.doorId]);
    out.push(
      pairs.length
        ? { status: 'fail', message_de: `${pairs.length} Paar(e) Türflügel schlagen in dieselbe Fläche – Anschlag wechseln, Tür verschieben oder Schiebetür.`, elementIds: [u.id, ...new Set(pairs.flat())], measured: pairs.length, required: 0, unit: '', idSuffix: u.id }
        : { status: 'pass', message_de: 'Türflügel schlagen nicht ineinander.', elementIds: [u.id], measured: 0, required: 0, unit: '', idSuffix: u.id },
    );
  }
  return out;
};

export const CIRCULATION_CHECKS: Readonly<Record<string, CheckFn>> = {
  'EV-TUER-AUFSCHLAG': evTuerAufschlag,
  'EV-PASSAGE': evPassage,
  'EV-FLUR-STICH': evFlurStich,
};
