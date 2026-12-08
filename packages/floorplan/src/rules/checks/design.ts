/**
 * Entwurfsregeln (category design): room minima (B-02), daylight depth (A-01), single-aspect units (A-05/D-04),
 * typology by depth (A-14), furnishability (B-05/06/07), storage (B-09), bedroom acoustics (D-05), area balance
 * (D-11), soft graph rules C-S1…C-S9 (score only). Never reported as "Rechtsverstoß".
 */
import { isGalleryRecess, ASPECT_DEVIATION_PREFIX, fmtNum, hwrApplianceM2, mm, resolveProjectOptions, roomAreaCapM2, roomTargetInputOf, roomTargetM2, storageBalance, storageNicheRoomIds, roomHardCap, hardCapApplies, roomHardPctDe } from '@/core';
import { areaMm2, maxRectDecomposition } from '@/geom';
import type { DetailedUnit, Door, ProfileView, Rect, ResolvedRoomPrior, Room, RoomType, RuleInput, UnitNodeType, Wall } from '@/model';
import { unitNicheM2 } from './options';
import type { CheckFn, RuleOutcome } from './types';
import {
  KITCHEN, SLEEPING, bboxOfRects, facingLength, fits, fm, fm2, innerWallMm, isHabitable, netDims, r4, roomCount,
  roomHasType, roomTypes, sortedRooms, sortedUnits, toMeter, windowsOfRoom,
} from './util';

const SKIP_SIZE: ReadonlySet<RoomType> = new Set(['FREISITZ', 'SCHACHT']);

const minArea: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (SKIP_SIZE.has(room.type)) continue;
    const spec = P.room(room.type);
    const min = spec.effMinArea;
    if (!(min > 0)) continue;
    const tol = P.mode === 'standard' && spec.toleranceArea !== undefined ? spec.toleranceArea : min;
    const a = room.areaNet;
    const base = { elementIds: [room.id], measured: r4(a), required: min, unit: 'm2' as const, idSuffix: room.id };
    if (a + 0.005 >= min) out.push({ status: 'pass', message_de: `${room.label_de}: ${fm2(a)} ≥ ${fm2(min)}.`, ...base });
    else if (a + 0.005 >= tol) out.push({ status: 'pass', message_de: `${room.label_de}: ${fm2(a)} unter dem Richtwert ${fm2(min)}, innerhalb der Toleranz ${fm2(tol)}.`, ...base });
    else out.push({ status: 'fail', message_de: `${room.label_de}: ${fm2(a)} < Mindestfläche ${fm2(min)}${P.mode !== 'standard' ? ` (Modus ${P.mode})` : ''}.`, ...base });
  }
  return out;
};

const minWidth: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (SKIP_SIZE.has(room.type)) continue;
    const min = P.room(room.type).effMinWidth;
    if (!(min > 0)) continue;
    const ok = room.minWidth + 10 >= mm(min); // 10 mm Rundungstoleranz
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: `${room.label_de}: lichte Breite ${fm(room.minWidth / 1000)} ${ok ? '≥' : '<'} ${fm(min)}${P.mode !== 'standard' ? ` (Modus ${P.mode})` : ''}.`,
      elementIds: [room.id], measured: toMeter(room.minWidth), required: min, unit: 'm', idSuffix: room.id,
    });
  }
  return out;
};

/** ANNAHME BKG-H: tolerance on rules.json maxAspect before B2-ASPECT reports (the zone search uses the same 10 %). */
export const ASPECT_TOLERANCE = 1.1;
/** B2-ASPECT: above this multiple of maxAspectHard a room stays a hard finding (Schlauch) [ANNAHME BKG-H]. */
export const ASPECT_SEVERE = 1.25;

/** Net bounding-box dimensions [short, long] of a room (axis rects minus one inner wall per dimension). */
function netBox(room: Room, iw: number): [number, number] {
  const bb = bboxOfRects(room.axisRects);
  if (!bb) return [0, 0];
  const a = Math.max(0, bb.x1 - bb.x0 - iw);
  const b = Math.max(0, bb.y1 - bb.y0 - iw);
  return a <= b ? [a, b] : [b, a];
}

/**
 * B2-ASPECT (review round 2, AP-4): proportion of the net bounding box. Above rules.json roomTypes.*.maxAspect (+10 %)
 * a WARNING (outcome capped), above maxAspectHard a weighted design deviation (warning, listed as Sonderlösung „Proportion“
 * by score/deviations – Büroregel, not Landesrecht; user 02.11.2026), above ASPECT_SEVERE × maxAspectHard HARD
 * (ZIMMER 1,9 · WOHNEN 2,0 · SCHLAFEN 1,7) – the hard
 * limit applies to rectangular, unmerged rooms only (same scope as gen/unit roomCost/zones: the bounding box of an L-room
 * or a merged room is no "Schlauch"; there it stays a warning) and is measured on the wall-centre (axis) bounding box
 * like gen/unit zones.ts `bboxAspect` – the more lenient of the two measures, so generator and report agree.
 */
const maxAspect: CheckFn = (ri, P) => {
  const iw = innerWallMm(P);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (SKIP_SIZE.has(room.type)) continue;
    const spec = P.room(room.type);
    const lim = spec.maxAspect !== null && spec.maxAspect !== undefined && spec.maxAspect > 0 ? spec.maxAspect : null;
    const hard = spec.maxAspectHard !== null && spec.maxAspectHard !== undefined && spec.maxAspectHard > 0 ? spec.maxAspectHard : null;
    if (lim === null && hard === null) continue;
    const [s, l] = netBox(room, iw);
    if (!(s > 0)) continue;
    const a = l / s;
    const dims = `${fm(s / 1000)} × ${fm(l / 1000)}`;
    const base = { elementIds: [room.id], measured: r4(a), unit: 'ratio' as const, idSuffix: room.id };
    const rectangular = room.axisRects.length === 1 && !room.tag.includes('+') && room.mergedTags.length <= 1;
    const bb = bboxOfRects(room.axisRects);
    const axisA = bb ? Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) / Math.max(1, Math.min(bb.x1 - bb.x0, bb.y1 - bb.y0)) : a;
    if (hard !== null && rectangular && axisA > hard * ASPECT_SEVERE + 1e-9) {
      out.push({ status: 'fail', message_de: `${room.label_de}: Seitenverhältnis ${fmtNum(axisA, 2)} im Achsmaß (lichte Maße ${dims}) > ${fmtNum(hard * ASPECT_SEVERE, 2)} – schlauchartiger Raum, nicht möblierbar.`, required: r4(hard * ASPECT_SEVERE), ...base, measured: r4(axisA) });
    } else if (hard !== null && rectangular && axisA > hard + 1e-9) {
      // Büroregel (gewichtet): listed as deviation „Proportion“ (score/deviations ASPECT_DEVIATION_PREFIX)
      out.push({ status: 'fail', message_de: `${ASPECT_DEVIATION_PREFIX}${room.label_de}: Seitenverhältnis ${fmtNum(axisA, 2)} im Achsmaß (lichte Maße ${dims}) > ${fmtNum(hard, 2)} – langer Raum, Abweichung (Sonderlösung).`, required: hard, severityCap: 'warning', ...base, measured: r4(axisA) });
    } else if ((lim !== null && a > lim * ASPECT_TOLERANCE + 1e-9) || (hard !== null && a > hard + 1e-9)) {
      const shown = lim ?? (hard as number);
      out.push({ status: 'fail', message_de: `${room.label_de}: Seitenverhältnis ${fmtNum(a, 2)} (${dims}) > ${fmtNum(shown, 2)}${lim !== null ? ' (+10 %)' : ''}${rectangular ? '' : ' (Umriss aus mehreren Teilen)'} – schlauchartiger Raum, schwer möblierbar.`, required: shown, severityCap: 'warning', ...base });
    } else {
      const shown = lim ?? (hard as number);
      out.push({ status: 'pass', message_de: `${room.label_de}: Seitenverhältnis ${fmtNum(a, 2)} (${dims}) ≤ ${fmtNum(shown, 2)}${lim !== null ? ' (+10 %)' : ''}.`, required: shown, ...base });
    }
  }
  return out;
};

/** Area-plausibility cap and target of a room (m²) with its source: data prior, storage option or core/roomCaps. */
/**
 * Wohnhalle (Nutzer 08.12.2026, Familie HALLE): der eigenständige Essbereich 'e' ist die Halle – Essplatz und Verteiler zu den
 * Zimmern – und erhält wie im Generator (engine/roomCost) 16 m² mehr Spanne (Swiss Dwellings v3: Hallen mit Essplatz 20–30 m²).
 */
const HALL_EXTRA_M2 = 16;
function areaCap(P: ProfileView, ri: RuleInput, u: DetailedUnit, room: Room, zi: number): { cap: number; target: number; prior: ResolvedRoomPrior | null; note: string } | null {
  const c = areaCapBase(P, ri, u, room, zi);
  if (!c || room.type !== 'ESSEN' || room.tag !== 'e') return c;
  return { ...c, cap: c.cap + HALL_EXTRA_M2, target: c.target + HALL_EXTRA_M2 / 2, note: c.note ? `${c.note}; Wohnhalle` : 'Wohnhalle' };
}
function areaCapBase(P: ProfileView, ri: RuleInput, u: DetailedUnit, room: Room, zi: number): { cap: number; target: number; prior: ResolvedRoomPrior | null; note: string } | null {
  const spec = P.room(room.type);
  if (spec.maxArea !== undefined) return null; // hard maximum: EV-WC-MAX (RFC 011, D3)
  const merged = room.mergedTags.length > 1 || room.tag.includes('+');
  // D1: a planned storage room / HWR may reach the storage target (rules.json storage.roomCapM2 / hwr.capM2)
  const storage = room.type === 'ABSTELL' ? P.tryGet('design.storage') : undefined;
  if (storage && resolveProjectOptions(ri.input.options).storage.enabled) {
    const cap = room.variant === 'HWR' ? storage.hwr.capM2 : storage.roomCapM2;
    return { cap, target: Math.min(cap, resolveProjectOptions(ri.input.options).storage.targetM2), prior: null, note: 'Abstellraum-Option' };
  }
  const prior = P.roomPrior?.(room.type, zi) ?? null;
  if (prior) {
    // merged rooms: + the caps of the merged parts (the WOHNEN group already contains ESSEN)
    // (parts without a prior, e.g. ESSEN in 'k+e': + 8 m² like core/roomCaps)
    let extraCap = 0;
    let extraTarget = 0;
    if (merged) for (const t of [...roomTypes(u, room)].sort()) {
      if (t === room.type || (room.type === 'WOHNEN' && t === 'ESSEN')) continue;
      const part = P.roomPrior?.(t as RoomType, zi);
      extraCap += part?.capM2 ?? 8;
      extraTarget += part?.targetM2 ?? 0;
    }
    return { cap: prior.capM2 + extraCap, target: prior.targetM2 + extraTarget, prior, note: P.data.priors?.provenance_de ?? 'Kalibrierung' };
  }
  const target = roomTargetM2(room.type, roomTargetInputOf(P, room.type, zi), zi);
  return { cap: roomAreaCapM2(room.type, target, spec.effMinArea, merged), target, prior: null, note: '' };
}

/**
 * B2-MAXAREA (review round 2, AP-3): plausible upper area per room – the DE-scaled data prior (ResolvedRoomPrior.capM2,
 * „Kalibrierung SD v3“) where the profile has one, else core/roomCaps (same bound as the zone search). Rooms with a
 * hard maxArea (WC) are checked by EV-WC-MAX; a planned storage room by the storage option caps (RFC 011, D1).
 */
const maxRoomArea: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const zi = roomCount(u.unitType);
    for (const room of sortedRooms(u)) {
      if (SKIP_SIZE.has(room.type)) continue;
      const c = areaCap(P, ri, u, room, zi);
      if (!c) continue;
      const a = room.areaNet;
      const ok = a <= c.cap + 0.005;
      const src = c.note ? ` (${c.note})` : '';
      const o: RuleOutcome = {
        status: ok ? 'pass' : 'fail',
        message_de: ok
          ? `${room.label_de}: ${fm2(a)} ≤ Plausibilitätsgrenze ${fm2(c.cap)}${src}.`
          : `${room.label_de}: ${fm2(a)} > Plausibilitätsgrenze ${fm2(c.cap)} (Richtwert ${fm2(c.target)})${src} – Flächenüberschuss in einem Raum; Wohnungstyp oder Trennwand anpassen.`,
        elementIds: [room.id], measured: r4(a), required: r4(c.cap), unit: 'm2', idSuffix: room.id,
      };
      if (c.prior) o.extraProvenance = [{ key: 'design.rooms', ref: c.prior.provenance_de, verified: false, source: 'base', level: 'score' }];
      out.push(o);
    }
  }
  return out;
};

/**
 * B2-MAXAREA-HART (NUTZER 05.11.2026): an Aufenthaltsraum (HARD_CAP_TYPES) never exceeds its plausibility cap
 * (B2-MAXAREA, per room type and room count) by more than ROOM_OVER_HARD_FACTOR – design-hard (G = 0): a 89-m²
 * Wohnküche must never be a variant, the surplus belongs to more rooms or another unit mix. Same numbers as the zone
 * search and the grammar engine.
 */
const maxRoomAreaHard: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  // Ecke dem Nachtraum (Dok. 69 §22): die Platte ragt über die Polygonecke – gemessen wird die Fläche im echten Umriss
  const outline = ri.plate.dayZonesLocal?.find((z) => z.cornerNight && z.outline)?.outline;
  for (const u of sortedUnits(ri)) {
    const zi = roomCount(u.unitType);
    for (const room of sortedRooms(u)) {
      if (SKIP_SIZE.has(room.type) || !hardCapApplies(room.type)) continue;
      const c = areaCap(P, ri, u, room, zi);
      if (!c) continue;
      const hard = roomHardCap(c.cap, room.type);
      const pct = roomHardPctDe(room.type);
      const a = outline ? Math.min(room.areaNet, areaInOutline(room.polygonNet.outer, outline)) : room.areaNet;
      const ok = a <= hard + 0.005;
      out.push({
        status: ok ? 'pass' : 'fail',
        message_de: ok
          ? `${room.label_de}: ${fm2(a)} ≤ Höchstfläche ${fm2(hard)} (Spanne bis ${fm2(c.cap)} + ${pct}).`
          : `${room.label_de}: ${fm2(a)} > Höchstfläche ${fm2(hard)} (Spanne bis ${fm2(c.cap)} + ${pct}) – unzulässig; Wohnungsmix oder Teilung ändern.`,
        elementIds: [room.id], measured: r4(a), required: r4(hard), unit: 'm2', idSuffix: room.id,
      });
    }
  }
  return out;
};

/** Außenwand beim Setzen auf den echten Umriss (host/windmill), mm */
const OUTLINE_WALL = 350;

/**
 * Fläche eines Raums (LOCAL, mm) innerhalb des echten Umrisses (Dok. 69 §22): geschnitten mit den schrägen Fassadenkanten, je um die
 * Außenwand nach innen versetzt (m²). Achsparallele Kanten (Trennwände, Kerbe, gerade Halbseiten) schneiden nicht.
 */
function areaInOutline(poly: readonly { x: number; y: number }[], ring: readonly { x: number; y: number }[]): number {
  const n = ring.length;
  const c = ring.reduce((m, v) => ({ x: m.x + v.x / n, y: m.y + v.y / n }), { x: 0, y: 0 });
  let pts = poly.map((v) => ({ x: v.x, y: v.y }));
  for (let i = 0; i < n && pts.length >= 3; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    if (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1) continue;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = -(b.y - a.y) / L;
    let ny = (b.x - a.x) / L;
    if (nx * (c.x - a.x) + ny * (c.y - a.y) < 0) { nx = -nx; ny = -ny; }
    const d = nx * a.x + ny * a.y + OUTLINE_WALL;
    const next: { x: number; y: number }[] = [];
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      const q = pts[(k + 1) % pts.length]!;
      const fp = nx * p.x + ny * p.y - d;
      const fq = nx * q.x + ny * q.y - d;
      if (fp >= 0) next.push(p);
      if ((fp >= 0) !== (fq >= 0)) {
        const t = fp / (fp - fq);
        next.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
    pts = next;
  }
  if (pts.length < 3) return 0;
  return Math.abs(pts.reduce((s, p, k) => s + p.x * pts[(k + 1) % pts.length]!.y - pts[(k + 1) % pts.length]!.x * p.y, 0)) / 2 / 1e6;
}

/** Door segment [lo, hi] along its wall and the wall coordinate; vertical = wall along y (from the door's wall). */
function doorSeg(d: Door, walls: ReadonlyMap<string, Wall>, rooms: readonly Room[]): { vertical: boolean; c: number; lo: number; hi: number } {
  const half = Math.ceil(d.clearWidth / 2);
  const w0 = walls.get(d.wallId);
  // the wall is used only if the door centre lies on it (within half a wall and its span)
  const onWall = (x: Wall) => x.a.x === x.b.x
    ? Math.abs(d.center.x - x.a.x) <= 200 && d.center.y >= Math.min(x.a.y, x.b.y) && d.center.y <= Math.max(x.a.y, x.b.y)
    : Math.abs(d.center.y - x.a.y) <= 200 && d.center.x >= Math.min(x.a.x, x.b.x) && d.center.x <= Math.max(x.a.x, x.b.x);
  const w = w0 && onWall(w0) ? w0 : undefined;
  let vertical: boolean;
  if (w) vertical = w.a.x === w.b.x;
  else {
    // fallback: the nearest axis edge of the adjacent rooms
    let bx = Number.POSITIVE_INFINITY;
    let by = Number.POSITIVE_INFINITY;
    for (const r of rooms) for (const q of r.axisRects) {
      if (d.center.y >= q.y0 && d.center.y <= q.y1) bx = Math.min(bx, Math.abs(q.x0 - d.center.x), Math.abs(q.x1 - d.center.x));
      if (d.center.x >= q.x0 && d.center.x <= q.x1) by = Math.min(by, Math.abs(q.y0 - d.center.y), Math.abs(q.y1 - d.center.y));
    }
    vertical = bx < by;
  }
  const c = w ? (vertical ? w.a.x : w.a.y) : vertical ? d.center.x : d.center.y;
  return vertical ? { vertical, c, lo: d.center.y - half, hi: d.center.y + half } : { vertical, c, lo: d.center.x - half, hi: d.center.x + half };
}

/** Clear depth (mm) in front of a door inside net rects ns: max perpendicular extent of a rect spanning the door. */
function depthAtDoor(ns: readonly Rect[], seg: ReturnType<typeof doorSeg>): { depth: number; rect: Rect | null } {
  const TOL = 200; // wall face within half a party/core wall of the axis
  let best = 0;
  let rect: Rect | null = null;
  for (const n of ns) {
    if (seg.vertical) {
      if (n.y0 > seg.lo + 1 || n.y1 < seg.hi - 1) continue;
      const near = Math.abs(n.x0 - seg.c) <= TOL || Math.abs(n.x1 - seg.c) <= TOL;
      if (near && n.x1 - n.x0 > best) { best = n.x1 - n.x0; rect = n; }
    } else {
      if (n.x0 > seg.lo + 1 || n.x1 < seg.hi - 1) continue;
      const near = Math.abs(n.y0 - seg.c) <= TOL || Math.abs(n.y1 - seg.c) <= TOL;
      if (near && n.y1 - n.y0 > best) { best = n.y1 - n.y0; rect = n; }
    }
  }
  return { depth: best, rect };
}

/**
 * EV-04 (review round 2): every door off the Diele/Flur has ≥ 0,90 m clear depth on the circulation side
 * (rules.json dimensions.circulationPathWidth). The path from the entrance (formerly a coarse rect-connectivity test
 * here) is EV-PASSAGE since RFC 014 (checks/circulation.ts, hard, measured on the free circulation polygon).
 */
const ev04: CheckFn = (ri) => {
  const PATH = 900;
  const CIRC: ReadonlySet<RoomType> = new Set(['DIELE', 'FLUR']);
  const out: RuleOutcome[] = [];
  const floorWalls = ri.floor.walls;
  for (const u of sortedUnits(ri)) {
    const circ = u.rooms.filter((r) => CIRC.has(r.type));
    if (!circ.length) continue;
    const walls = new Map<string, Wall>([...floorWalls, ...u.walls].map((w) => [w.id, w]));
    const nets = new Map<string, Rect[]>();
    for (const r of circ) {
      let ns: Rect[];
      try { ns = maxRectDecomposition(r.polygonNet); } catch { ns = []; }
      nets.set(r.id, ns);
    }
    const probs: string[] = [];
    const ids: string[] = [];
    let minDepth = Number.POSITIVE_INFINITY;
    for (const d of [...u.doors].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (d.kind !== 'interior') continue;
      const cRoom = circ.find((c) => d.between.includes(c.id));
      if (!cRoom) continue;
      const other = u.rooms.find((r) => d.between.includes(r.id) && r.id !== cRoom.id);
      if (other && CIRC.has(other.type)) continue;
      const seg = doorSeg(d, walls, u.rooms);
      const { depth } = depthAtDoor(nets.get(cRoom.id) ?? [], seg);
      minDepth = Math.min(minDepth, depth);
      if (depth < PATH) {
        probs.push(`Tür zu ${other?.label_de ?? '?'}: nur ${fm(depth / 1000)} Bewegungsfläche in ${cRoom.label_de}`);
        ids.push(d.id);
      }
    }
    if (!Number.isFinite(minDepth)) continue;
    out.push(probs.length
      ? { status: 'fail', message_de: `${probs.join('; ')} (Weg ≥ ${fm(PATH / 1000)}).`, elementIds: [u.id, ...ids], measured: toMeter(minDepth), required: PATH / 1000, unit: 'm', idSuffix: u.id }
      : { status: 'pass', message_de: `Alle Türen an Diele/Flur mit ≥ ${fm(PATH / 1000)} Bewegungsfläche.`, elementIds: [u.id], measured: toMeter(minDepth), required: PATH / 1000, unit: 'm', idSuffix: u.id });
  }
  return out;
};

/** Room depth perpendicular to its window facade(s): min over facades with windows. */
function roomDepth(u: DetailedUnit, room: Room): number | null {
  const bb = bboxOfRects(room.axisRects);
  if (!bb) return null;
  const ws = windowsOfRoom(u, room.id);
  if (!ws.length) return null;
  let best = Number.POSITIVE_INFINITY;
  for (const w of ws) {
    const dy = Math.min(Math.abs(w.center.y - bb.y0), Math.abs(w.center.y - bb.y1));
    const dx = Math.min(Math.abs(w.center.x - bb.x0), Math.abs(w.center.x - bb.x1));
    // window on a horizontal wall (y edge) ⇒ depth along y, else along x
    best = Math.min(best, dy <= dx ? bb.y1 - bb.y0 : bb.x1 - bb.x0);
  }
  return Number.isFinite(best) ? best : null;
}

const a01: CheckFn = (ri, P) => {
  const factor = P.get('design.daylightDepthFactor');
  const b = ri.input.building;
  const clearM = (b.storeyHeight - b.slabThickness) / 1000;
  const limM = factor * clearM;
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!isHabitable(u, room)) continue;
    const d = roomDepth(u, room);
    if (d === null) continue;
    const ok = d <= mm(limM);
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: `${room.label_de}: Raumtiefe ${fm(d / 1000)} ${ok ? '≤' : '>'} ${fmtNum(factor, 2)} × lichte Höhe ${fm(clearM)} = ${fm(limM)}.`,
      elementIds: [room.id], measured: toMeter(d), required: r4(limM), unit: 'm', idSuffix: room.id,
    });
  }
  return out;
};

function maxRoomsSingleAspect(typ: Record<string, unknown>): number {
  const d = typ['Dreispaenner'] as { middleUnit?: { maxRooms?: number } } | undefined;
  const v = typ['Vierspaenner'] as { singleAspectUnits?: { maxRooms?: number } } | undefined;
  return d?.middleUnit?.maxRooms ?? v?.singleAspectUnits?.maxRooms ?? 2;
}

/** RFC 022: extra rooms for a single-aspect unit not facing north. [ANNAHME BKG-H] */
export const SINGLE_ASPECT_NOT_NORTH_EXTRA = 1;

const d04: CheckFn = (ri, P) => {
  const max = maxRoomsSingleAspect(P.get('design.typologies'));
  const az = new Map(ri.floor.facades.map((f) => [f.id, f.outwardAzimuth]));
  return sortedUnits(ri).map((u): RuleOutcome => {
    const dirs = new Set<number>();
    for (const r of u.rooms) for (const fid of r.facadeIds) {
      const a = az.get(fid);
      if (a !== undefined) dirs.add(((Math.round(a / 90) % 4) + 4) % 4);
    }
    // RFC 023 (Nutzer 06.11.2026): the Zimmer of the 4-Zi middle has its window on the gallery – that side counts
    for (const w of u.windows) {
      const r = u.rooms.find((x) => x.id === w.roomId);
      if (w.onGallery && r && isGalleryRecess(u.patternId ?? '', r.tag)) dirs.add(((Math.round(w.azimuth / 90) % 4) + 4) % 4);
    }
    const rooms = roomCount(u.unitType);
    const single = dirs.size <= 1;
    if (!single) return { status: 'pass', message_de: `Wohnung mit ${dirs.size} Fassadenrichtungen.`, elementIds: [u.id], measured: dirs.size, unit: 'count', idSuffix: u.id };
    // RFC 022 (Nutzer 04.11.2026: „Einseitige Wohnungen sind in alle Richtungen außer Norden okay“): a single-aspect unit
    // facing east, south or west may have one room more (Giebelspänner south units) [ANNAHME BKG-H: + 1]
    const north = dirs.has(0);
    // within the general limit the outcome reads as before (no change for Drei-/Vierspänner middle units)
    const lim = rooms <= max || north || dirs.size === 0 ? max : max + SINGLE_ASPECT_NOT_NORTH_EXTRA;
    const ok = rooms <= lim;
    const dir = lim > max ? ' (nicht nach Norden)' : '';
    return {
      status: ok ? 'pass' : 'fail',
      message_de: ok ? `Einseitig orientierte Wohnung${dir} mit ${rooms} Zimmer(n) ≤ ${lim}.` : `Einseitig orientierte Wohnung${dir} mit ${rooms} Zimmern (zulässig ≤ ${lim}).`,
      elementIds: [u.id], measured: rooms, required: lim, unit: 'count', idSuffix: u.id,
    };
  });
};

interface DepthBand { min?: number; max?: number; types?: string[]; requires?: string; penalty?: boolean }

const a14: CheckFn = (ri, P) => {
  const typ = P.get('design.typologies');
  const bands = (Array.isArray(typ['depthBands']) ? typ['depthBands'] : []) as DepthBand[];
  const walls = P.tryGet('design.walls');
  const outer = walls ? mm(walls.outer) : 350;
  const arms = [...ri.plate.arms].sort((a, b) => (a.id < b.id ? -1 : 1));
  const depths: { id: string; depth: number }[] = arms.length
    ? arms.map((a) => ({ id: a.id, depth: a.depth + 2 * outer }))
    : [{ id: 'platte', depth: Math.min(ri.plate.bbox.x1 - ri.plate.bbox.x0, ri.plate.bbox.y1 - ri.plate.bbox.y0) }];
  return depths.map(({ id, depth }): RuleOutcome => {
    const d = depth / 1000;
    const band = bands.find((b) => (b.min === undefined || d > b.min - 1e-9) && (b.max === undefined || d <= b.max + 1e-9));
    const base = { elementIds: id === 'platte' ? [] : [id], measured: r4(d), unit: 'm' as const, idSuffix: id };
    if (!band) return { status: 'pass', message_de: `Gebäudetiefe ${fm(d)}: kein Tiefenband definiert.`, ...base };
    if (band.types?.length) return { status: 'pass', message_de: `Gebäudetiefe ${fm(d)}: ${band.types.join(', ')} geeignet.`, ...base, required: band.max ?? '' };
    if (band.penalty) return { status: 'fail', message_de: `Gebäudetiefe ${fm(d)} > ${fm(band.min ?? 18)}: für Wohnungsbau ungeeignet ohne Lichthof/Mittelzone (Hinweis).`, ...base, required: band.min ?? '' };
    return { status: 'fail', message_de: `Gebäudetiefe ${fm(d)}: nur mit Mittelzone, Lichthof oder Versatz (${band.requires ?? 'Sonderlösung'}).`, ...base, required: band.min ?? '' };
  });
};

const b05: CheckFn = (ri, P) => {
  const mods = P.get('design.wbsModule14');
  const iw = innerWallMm(P);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (room.type !== 'WOHNEN' && room.type !== 'WOHNKUECHE') continue;
    const probe = u.probes.find((p) => p.roomId === room.id && p.kind === 'wbsModule');
    const [W, D] = netDims(room, iw);
    const modOk = probe ? probe.pass : mods.some(([a, b]) => fits(W, D, mm(a), mm(b)));
    // review round 2: the unit's only living room must also take the sofa and a TV wall (real placements, probes.ts)
    const only = u.rooms.filter((r) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE').length === 1;
    const sofa = u.probes.find((p) => p.roomId === room.id && p.kind === 'sofa');
    const tv = u.probes.find((p) => p.roomId === room.id && p.kind === 'tvWall');
    const furn: string[] = [];
    if (only && sofa && !sofa.pass) furn.push('kein Sofa (2,20 × 0,90 m mit 1,20 m Bewegungsfläche) neben Küche und Essplatz stellbar');
    if (only && tv && !tv.pass) furn.push('keine Fernsehwand gegenüber dem Sofa (Sehabstand ≥ 3,00 m)');
    const ok = modOk && !furn.length;
    const parts = [modOk ? '' : `kein Wohnmodul (14 m², z. B. ${fm(mods[0]?.[0] ?? 0)} × ${fm(mods[0]?.[1] ?? 0)}) stellbar`, ...furn].filter(Boolean);
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: ok ? `${room.label_de}: Stellfläche Wohnmodul (14 m²) möglich${only && sofa ? ', Sofa und Fernsehwand stellbar' : ''}.` : `${room.label_de}: ${parts.join('; ')}.`,
      elementIds: [room.id], measured: `${fm(W / 1000)} × ${fm(D / 1000)}`, idSuffix: room.id,
    });
  }
  return out;
};

const b06: CheckFn = (ri, P) => {
  const bed = P.get('design.bed');
  const fc = P.get('design.furnitureClearance') as { bedSides?: Record<string, [number, number]> };
  const sides = fc.bedSides?.[P.mode] ?? fc.bedSides?.['standard'] ?? [0.9, 0.7];
  const [front, side] = sides;
  const iw = innerWallMm(P);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!roomHasType(u, room, SLEEPING)) continue;
    const probe = u.probes.find((p) => p.roomId === room.id && p.kind === 'bed');
    const [W, D] = netDims(room, iw);
    const double = room.type === 'SCHLAFEN';
    const [bw, bl] = double ? bed.doubleMin : bed.single;
    // double bed: access on both long sides + foot; single bed may stand against a wall (one side)
    const needW = mm(bw + (double ? 2 * side : side));
    const needL = mm(bl + front);
    const ok = probe ? probe.pass && probe.count > 0 : fits(W, D, needW, needL);
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: ok
        ? `${room.label_de}: ${double ? 'Doppelbett' : 'Einzelbett'} mit Bewegungsflächen stellbar${probe ? ` (${probe.count} Positionen)` : ''}.`
        : `${room.label_de}: ${double ? 'Doppelbett' : 'Einzelbett'} mit Bewegungsflächen (${fm(needW / 1000)} × ${fm(needL / 1000)}) nicht stellbar.`,
      elementIds: [room.id], measured: probe ? probe.count : `${fm(W / 1000)} × ${fm(D / 1000)}`, required: `${fm(needW / 1000)} × ${fm(needL / 1000)}`, idSuffix: room.id,
    });
  }
  return out;
};

const DINING_ROOMS: ReadonlySet<UnitNodeType> = new Set(['ESSEN', 'WOHNKUECHE']);

const b07: CheckFn = (ri, P) => {
  const rects = P.get('design.diningRectByRooms');
  const iw = innerWallMm(P);
  return sortedUnits(ri).map((u): RuleOutcome => {
    const rooms = roomCount(u.unitType);
    const dr = rects[String(rooms)] ?? rects[String(Math.min(7, Math.max(1, rooms)))];
    const probe = u.probes.find((p) => p.kind === 'dining');
    // the kitchen run is a real placement since review round 1 (module length, no door / French door in front)
    const run = u.probes.find((p) => p.kind === 'kitchenRun');
    if (!dr) return { status: 'pass', message_de: 'Kein Essplatzmaß für diese Zimmerzahl definiert.', elementIds: [u.id], idSuffix: u.id };
    let cands = u.rooms.filter((r) => roomHasType(u, r, DINING_ROOMS));
    if (!cands.length) cands = u.rooms.filter((r) => roomHasType(u, r, new Set<UnitNodeType>(['WOHNEN', ...KITCHEN])));
    const ok = probe ? probe.pass : cands.some((r) => {
      const [W, D] = netDims(r, iw);
      return fits(W, D, mm(dr[0]), mm(dr[1]));
    });
    const runOk = run ? run.pass : true;
    const parts = [ok ? `Essplatz ${fm(dr[0])} × ${fm(dr[1])} stellbar` : `kein Essplatz ${fm(dr[0])} × ${fm(dr[1])} für ${rooms} Zimmer stellbar`,
      run ? (runOk ? 'Küchenzeile in Modullänge stellbar' : 'Küchenzeile in Modullänge nicht stellbar (Türen/Fenstertüren freihalten)') : ''].filter(Boolean);
    const msg = parts.join('; ');
    return {
      status: ok && runOk ? 'pass' : 'fail',
      message_de: `${msg.charAt(0).toUpperCase()}${msg.slice(1)}.`,
      elementIds: [u.id, ...(probe ? [probe.roomId] : []), ...(run && run.roomId !== probe?.roomId ? [run.roomId] : [])], required: `${fm(dr[0])} × ${fm(dr[1])}`, idSuffix: u.id,
    };
  });
};

/** EV-18 / REF-08: free rect (design.diele.freeRect, 1,40 × 1,70 m) in the Diele at the entrance door. */
const ev18: CheckFn = (ri, P) => {
  const fr = P.tryGet('design.diele')?.freeRect ?? [1.4, 1.7];
  return sortedUnits(ri).flatMap((u): RuleOutcome[] => {
    const probe = u.probes.find((p) => p.kind === 'dieleFree');
    if (!probe) return [];
    return [{
      status: probe.pass ? 'pass' : 'fail',
      message_de: probe.pass ? `Freifläche ${fm(fr[0])} × ${fm(fr[1])} an der Wohnungstür vorhanden.` : `Keine Freifläche ${fm(fr[0])} × ${fm(fr[1])} in der Diele an der Wohnungstür.`,
      elementIds: [u.id, probe.roomId], required: `${fm(fr[0])} × ${fm(fr[1])}`, idSuffix: u.id,
    }];
  });
};

/**
 * B-09 (RFC 011, D1): storage area INSIDE the unit (Abstellraum, HWR and – with countNiches – niches/Einbauschränke at
 * Dielen-/Flurenden) ≥ max(ABSTELL.minArea, storage.minInUnitM2). With the storage option off only a note (info).
 */
const b09: CheckFn = (ri, P) => {
  const st = P.tryGet('design.storage');
  const opt = resolveProjectOptions(ri.input.options).storage;
  const min = Math.max(P.room('ABSTELL').effMinArea, st?.minInUnitM2 ?? 0);
  return sortedUnits(ri).map((u): RuleOutcome => {
    const a = u.rooms.filter((r) => r.type === 'ABSTELL');
    // Fixer round 2: the same balance as EV-STORAGE / s_storage (core.storageBalance): ABSTELL rooms classified as
    // niche count once (as niche), and niches only with countNiches
    const b = storageBalance(u.rooms, unitNicheM2(u), opt, st?.countFactors ?? { ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 }, storageNicheRoomIds(u.probes), hwrApplianceM2(st));
    const rooms = b.roomM2 + b.hwrM2;
    const niche = b.nicheM2;
    const area = b.inUnitM2;
    const ok = area + 1e-9 >= min;
    const what = niche > 0 ? ` (Abstellraum ${fm2(rooms)} + Nischen ${fm2(niche)})` : '';
    const o: RuleOutcome = {
      status: ok ? 'pass' : 'fail',
      message_de: ok
        ? `Abstellfläche in der Wohnung ${fm2(area)}${what} ≥ ${fm2(min)}.`
        : `Abstellfläche in der Wohnung ${fm2(area)}${what} < ${fm2(min)}${opt.enabled ? '' : ' (Option Abstellraum/HWR aus – nur Hinweis)'}.`,
      elementIds: a.length ? [u.id, ...a.map((r) => r.id)] : [u.id], measured: r4(area), required: min, unit: 'm2', idSuffix: u.id,
    };
    if (!opt.enabled) o.severityCap = 'info';
    return o;
  });
};

const d05: CheckFn = (ri) => {
  const MAX_GAP = 400; // Kern-/Trennwand zwischen den Achsrechtecken
  const lifts: { id: string; rect: Rect }[] = ri.floor.cores.filter((c) => c.liftRect).map((c) => ({ id: c.id, rect: c.liftRect as Rect }));
  const living: { unitId: string; roomId: string; rects: Rect[] }[] = [];
  for (const u of ri.floor.units) for (const r of u.rooms) if (r.type === 'WOHNEN' || r.type === 'WOHNKUECHE') living.push({ unitId: u.id, roomId: r.id, rects: r.axisRects });
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!roomHasType(u, room, SLEEPING)) continue;
    const conflicts: string[] = [];
    const ids: string[] = [room.id];
    for (const l of lifts) {
      const len = room.axisRects.reduce((a, r) => a + facingLength(r, l.rect, MAX_GAP), 0);
      if (len > 0) {
        conflicts.push(`Aufzugsschacht (${fm(len / 1000)})`);
        ids.push(l.id);
      }
    }
    for (const l of living) {
      if (l.unitId === u.id) continue;
      let len = 0;
      for (const r of room.axisRects) for (const q of l.rects) len += facingLength(r, q, MAX_GAP);
      if (len > 0) {
        conflicts.push(`Wohnraum der Nachbarwohnung (${fm(len / 1000)})`);
        ids.push(l.roomId);
      }
    }
    out.push(conflicts.length
      ? { status: 'fail', message_de: `${room.label_de} grenzt an ${conflicts.join(', ')}.`, elementIds: ids, idSuffix: room.id }
      : { status: 'pass', message_de: `${room.label_de}: keine lärmkritische Nachbarschaft.`, elementIds: [room.id], idSuffix: room.id });
  }
  return out;
};

const d11: CheckFn = (ri, P) => {
  const unit = P.get('design.unit');
  // Keil (Dok. 70): der Host setzt die rechtwinklig geplante Eckwohnung danach auf die größere echte Fläche (GenInput.nufHintM2)
  const nuf = Math.max(ri.plate.nufEstimate, ri.plate.input.nufHintM2 ?? 0);
  if (!(nuf > 0)) return [{ status: 'notCheckable', message_de: 'Keine NUF-Schätzung der Platte vorhanden.' }];
  let sum = 0;
  for (const u of ri.floor.units) {
    const band = unit.defaultTarget[String(roomCount(u.unitType))];
    sum += band ? band[0] : 0;
  }
  const lim = 0.95 * nuf;
  const ok = sum <= lim + 1e-9;
  return [{
    status: ok ? 'pass' : 'fail',
    message_de: `Summe Mindest-Wohnflächen ${fm2(sum)} ${ok ? '≤' : '>'} 95 % der NUF (${fm2(lim)}).`,
    measured: r4(sum), required: r4(lim), unit: 'm2',
  }];
};

const n1: CheckFn = (ri) => {
  const p = ri.plate;
  if (p.isRectilinear || !(p.approximationLoss > 0)) return [{ status: 'pass', message_de: 'Umriss ist rechtwinklig – keine Näherung nötig.' }];
  return [{ status: 'fail', message_de: `Schräge Umrisskanten rechtwinklig angenähert; Flächenverlust ${fm2(p.approximationLoss)}.`, measured: r4(p.approximationLoss), unit: 'm2' }];
};

const SHAPE_DE: Record<string, string> = { bar: 'Riegel', L: 'L-Form', T: 'T-Form', U: 'U-Form', point: 'Punkthaus', other: 'Sonderform' };

const platteForm: CheckFn = (ri) => {
  const sc = ri.plate.shapeClass;
  const ok = sc === 'bar' || sc === 'L' || sc === 'point';
  return [ok
    ? { status: 'pass', message_de: `Plattenform ${SHAPE_DE[sc] ?? sc}.`, measured: sc }
    : { status: 'fail', message_de: `Plattenform ${SHAPE_DE[sc] ?? sc}: in Teilbereiche (Riegel/L) teilen empfohlen.`, measured: sc }];
};

/**
 * RFC 017 (B-10): Freisitz depth ≥ design.freisitz.minDepth and floor area ≥ design.freisitz.minArea, for balconies (gross
 * rect) and loggias (net rect). A missing Freisitz is C-H9's finding. Under the option „Freisitz: Loggia“ a balcony is
 * reported as a failed design target (severity cap info).
 */
const evFreisitz: CheckFn = (ri, P) => {
  const fz = P.get('design.freisitz');
  const want = resolveProjectOptions(ri.input.options).freisitz;
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const fs = u.freisitz[0];
    if (!fs) continue;
    const name = fs.kind === 'balcony' ? 'Balkon' : fs.openSides.length >= 2 ? 'Eckloggia' : 'Loggia';
    const area = areaMm2(fs.rect) / 1e6;
    const depthOk = fs.depth >= mm(fz.minDepth);
    const areaOk = area >= fz.minArea;
    if (!depthOk || !areaOk) {
      out.push({
        status: 'fail',
        message_de: `${name}: Tiefe ${fm(fs.depth / 1000)} (≥ ${fm(fz.minDepth)}), Fläche ${fm2(area)} (≥ ${fm2(fz.minArea)}).`,
        elementIds: [fs.id], measured: depthOk ? r4(area) : toMeter(fs.depth), required: depthOk ? fz.minArea : fz.minDepth, unit: depthOk ? 'm2' : 'm', idSuffix: u.id,
      });
    } else if (want === 'loggia' && fs.kind === 'balcony') {
      out.push({ status: 'fail', message_de: `${name} statt Loggia (Option „Freisitz: Loggia“); Tiefe ${fm(fs.depth / 1000)}, Fläche ${fm2(area)}.`, elementIds: [fs.id], measured: 'Balkon', required: 'Loggia', idSuffix: u.id, severityCap: 'info' });
    } else {
      out.push({ status: 'pass', message_de: `${name}: Tiefe ${fm(fs.depth / 1000)} ≥ ${fm(fz.minDepth)}, Fläche ${fm2(area)} ≥ ${fm2(fz.minArea)}.`, elementIds: [fs.id], measured: toMeter(fs.depth), required: fz.minDepth, unit: 'm', idSuffix: u.id });
    }
  }
  return out;
};

/** C-S1 … C-S9 are soft graph rules; they enter the score (score/terms s_graph) and produce no findings. */
const scoreOnly: CheckFn = () => [];

export const DESIGN_CHECKS: Readonly<Record<string, CheckFn>> = {
  'B2-MINAREA': minArea,
  'B2-MINWIDTH': minWidth,
  'B2-ASPECT': maxAspect,
  'B2-MAXAREA': maxRoomArea,
  'B2-MAXAREA-HART': maxRoomAreaHard,
  'EV-04': ev04,
  'A-01': a01,
  'D-04': d04,
  'A-14': a14,
  'B-05': b05,
  'B-06': b06,
  'B-07': b07,
  'EV-18': ev18,
  'EV-FREISITZ': evFreisitz,
  'B-09': b09,
  'D-05': d05,
  'D-11': d11,
  N1: n1,
  'PLATTE-FORM': platteForm,
  'C-S1': scoreOnly,
  'C-S2': scoreOnly,
  'C-S3': scoreOnly,
  'C-S4': scoreOnly,
  'C-S5': scoreOnly,
  'C-S6': scoreOnly,
  'C-S7': scoreOnly,
  'C-S8': scoreOnly,
  'C-S9': scoreOnly,
};
