/**
 * Entwurfsregeln zu den Nutzeroptionen und Büroentscheidungen vom 30.10.2026 (RFC 011, D1–D4):
 *  - EV-STORAGE  Abstellfläche je Wohnung gegen das Projektziel (Option, Standard 5,0 m²) inkl. Nischen und Keller;
 *                separater Abstellraum/HWR, wenn die Option an ist; ≥ 1,0 m² in der WE bei Keller (DD RL III g, WFB BY)
 *  - EV-HWR      HWR: Geräteplatz Waschmaschine + Trockner mit Bewegungstiefe, Schachtnähe, Mindest-/Höchstfläche
 *  - EV-WC-MAX   harte Höchstfläche (roomTypes.<T>.maxArea, WC 3,8 m²) – Büroentscheidung D3
 *  - EV-BAD-170  Bad-Innenbreite ≥ 1,70 m (WBS-Qualitätsziel, keine deutsche Norm) – nur Hinweis
 *  - EV-KUECHE-ZONE / EV-KUECHE-GESCHLOSSEN  Küchenmodus (D4): Wohnküche mit abtrennbarer Nische bzw. geschlossene
 *                Küche mit Tür, Tageslicht und Mindestfläche
 * Severity policy: options only switch these DESIGN rules (RuleOutcome.severityCap), never law or funding rules.
 */
import { fmtNum, hwrApplianceM2, mm, nicheAreaM2, resolveProjectOptions, storageBalance, storageNicheRoomIds } from '@/core';
import type { DetailedUnit, Id, Opening, ProfileView, Rect, Room, RoomType, UnitNodeType } from '@/model';
import { ownShafts, rectGapL1 } from './graph';
import type { CheckFn, RuleOutcome } from './types';
import { bboxOf, fluchtNearMisses, partyWallLines } from '@/geom';
import {
  KITCHEN, bfs, fits, fm, fm2, hasAny, innerWallMm, netDims, r4, roomCount, roomHasType, roomTypes, sortedRooms, sortedUnits, toMeter,
  typesOf, unitAccess, windowsOfRoom,
} from './util';

// ---------------------------------------------------------------------------------------------------------------------
// D1 storage
// ---------------------------------------------------------------------------------------------------------------------

/** Niche area (m²) of a unit from its 'storageNiche' probes (core.nicheAreaM2, shared with score/s_storage). */
export function unitNicheM2(u: Pick<DetailedUnit, 'probes'>): number {
  return nicheAreaM2(u.probes);
}

const isHwr = (r: Room): boolean => r.type === 'ABSTELL' && r.variant === 'HWR';

/** Rooms with a water connection next to which an HWR may sit (shared wall). */
const WATER_ROOMS: ReadonlySet<RoomType> = new Set(['BAD', 'WC', 'KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
/** HWR at the shaft: axis-rect gap ≤ one wall (mm) [ANNAHME BKG-H]. */
export const HWR_AT_SHAFT_MM = 300;
/** Minimum length of the wall shared with a wet room (mm): one appliance width [ANNAHME BKG-H]. */
export const HWR_WALL_MIN_MM = 600;

/** Length (mm) of the wall shared by two rooms (touching wall-centre rects). */
export function sharedWallMm(a: Pick<Room, 'axisRects'>, b: Pick<Room, 'axisRects'>): number {
  let len = 0;
  for (const p of a.axisRects) for (const q of b.axisRects) {
    if (p.x1 === q.x0 || q.x1 === p.x0) len += Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
    else if (p.y1 === q.y0 || q.y1 === p.y0) len += Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0));
  }
  return len;
}

/** Kitchen types whose water connection is the kitchen run (sink), not the whole room. */
const RUN_ROOMS: ReadonlySet<RoomType> = new Set(['KUECHE', 'KOCHNISCHE', 'WOHNKUECHE']);
/** The kitchen run counts as "behind the wall" within this distance of the shared wall (run depth + wall, mm). */
export const HWR_RUN_REACH_MM = 700;

/** Shared wall pieces of a and b as degenerate rects (touching axis-rect edges, length > 0). */
function sharedWallPieces(a: Pick<Room, 'axisRects'>, b: Pick<Room, 'axisRects'>): Rect[] {
  const out: Rect[] = [];
  for (const p of a.axisRects) for (const q of b.axisRects) {
    if (p.x1 === q.x0 || q.x1 === p.x0) {
      const lo = Math.max(p.y0, q.y0);
      const hi = Math.min(p.y1, q.y1);
      const x = p.x1 === q.x0 ? p.x1 : p.x0;
      if (hi > lo) out.push({ x0: x, y0: lo, x1: x, y1: hi });
    } else if (p.y1 === q.y0 || q.y1 === p.y0) {
      const lo = Math.max(p.x0, q.x0);
      const hi = Math.min(p.x1, q.x1);
      const y = p.y1 === q.y0 ? p.y1 : p.y0;
      if (hi > lo) out.push({ x0: lo, y0: y, x1: hi, y1: y });
    }
  }
  return out;
}

/**
 * HWR „Wand an Wand“ with a room with water (Fixer round 2, review): Bad/WC – shared wall ≥ HWR_WALL_MIN_MM; a kitchen
 * or Wohnküche – the shared wall must carry the kitchen run (the sink side, kitchenRun probe within HWR_RUN_REACH_MM),
 * not the dining/sofa side of a Wohnküche whose run is metres away.
 */
export function hwrWetWall(u: Pick<DetailedUnit, 'rooms' | 'probes'>, hwr: Room): boolean {
  return u.rooms.some((o) => {
    if (o.id === hwr.id || !WATER_ROOMS.has(o.type)) return false;
    if (sharedWallMm(hwr, o) < HWR_WALL_MIN_MM) return false;
    if (!RUN_ROOMS.has(o.type)) return true;
    const run = u.probes.find((p) => p.kind === 'kitchenRun' && p.roomId === o.id && p.pass);
    if (!run) return false;
    const pieces = sharedWallPieces(hwr, o).filter((w) => Math.max(w.x1 - w.x0, w.y1 - w.y0) >= HWR_WALL_MIN_MM / 2);
    return pieces.some((w) => run.placements.some((pl) => rectGapL1(w, pl) <= HWR_RUN_REACH_MM));
  });
}

/** EV-STORAGE (RFC 011, D1): counted storage vs. the project target; separate room when the option is on. */
const evStorage: CheckFn = (ri, P) => {
  const rules = P.tryGet('design.storage');
  if (!rules) return [{ status: 'notCheckable', message_de: 'Regelwerk storage fehlt – Abstellbilanz nicht prüfbar.' }];
  const opt = resolveProjectOptions(ri.input.options).storage;
  const threshold = rules.warnBelowShare * opt.targetM2;
  return sortedUnits(ri).map((u): RuleOutcome => {
    // a separate room has a door and a usable size; doorless alcoves / narrow cupboards are niches (gen/detail/storage)
    const niches = storageNicheRoomIds(u.probes);
    const rooms = sortedRooms(u).filter((r) => r.type === 'ABSTELL' && !niches.has(r.id) && u.doors.some((d) => d.between.includes(r.id)));
    const appl = hwrApplianceM2(rules);
    const b = storageBalance(u.rooms, unitNicheM2(u), opt, rules.countFactors, niches, appl);
    const hwrFactor = rules.countFactors.HWR !== 1 ? ` × ${fmtNum(rules.countFactors.HWR, 2)}` : '';
    const parts = [
      b.roomM2 > 0 ? `Abstellraum ${fm2(b.roomM2)}` : '',
      b.hwrM2 > 0 ? `HWR ${fm2(b.hwrM2)} − Geräte ${fm2(appl)}${hwrFactor}` : '',
      b.nicheM2 > 0 ? `Nischen ${fm2(b.nicheM2)}` : '',
      b.cellarM2 > 0 ? `Keller ${fm2(b.cellarM2)}` : '',
    ].filter(Boolean);
    const sum = `${parts.length ? parts.join(' + ') : 'keine Abstellfläche'} = ${fm2(b.countedM2)}`;
    const probs: string[] = [];
    if (b.countedM2 + 1e-9 < threshold) probs.push(`gezählte Abstellfläche ${sum} < ${fm2(threshold)} (${fmtNum(rules.warnBelowShare * 100, 0)} % des Ziels ${fm2(opt.targetM2)})`);
    if (b.cellarM2 > 0 && b.inUnitM2 + 1e-9 < rules.minInUnitM2) probs.push(`in der Wohnung nur ${fm2(b.inUnitM2)} < ${fm2(rules.minInUnitM2)} Abstellfläche, obwohl der Rest im Keller liegt (DD RL III g, WFB 2023 BY)`);
    // option on: a separate ABSTELL/HWR room is planned when feasible – unless the cellar alone covers the target
    if (opt.enabled && !rooms.length && b.cellarM2 + 1e-9 < opt.targetM2) probs.push(niches.size ? 'kein separater Abstellraum/HWR mit Tür in der Wohnung (nur Nischen/Einbauschrank)' : 'kein separater Abstellraum/HWR in der Wohnung');
    const ids: Id[] = [u.id, ...rooms.map((r) => r.id)];
    const base = { elementIds: ids, measured: r4(b.countedM2), required: r4(threshold), unit: 'm2' as const, idSuffix: u.id };
    if (!probs.length) {
      return { status: 'pass', message_de: `Abstellfläche ${sum} ≥ ${fm2(threshold)} (Ziel ${fm2(opt.targetM2)}${opt.enabled ? '' : ', Option aus'}).`, ...base };
    }
    if (!opt.enabled) {
      const drawn = rooms.length ? ` Im Plan ${rooms.length === 1 ? 'liegt ein Abstellraum' : `liegen ${rooms.length} Abstellräume`} aus der Raumgraph-Vorlage, ohne Größenziel.` : '';
      return { status: 'fail', message_de: `Abstellraum/HWR nicht als Ziel geplant (Option aus): ${probs.join('; ')}.${drawn} Gesetzlich ist ein ausreichend großer Abstellraum je Wohnung verlangt, innerhalb oder außerhalb der Wohnung (LBO-ABSTELL).`, ...base, severityCap: 'info' };
    }
    return { status: 'fail', message_de: `${probs.join('; ')}.`, ...base };
  });
};

/** EV-HWR (RFC 011, D1): appliance space (WM + dryer, clear depth by mode), size, distance to the own shaft. */
const evHwr: CheckFn = (ri, P) => {
  const rules = P.tryGet('design.storage');
  if (!rules) return [{ status: 'notCheckable', message_de: 'Regelwerk storage fehlt – HWR nicht prüfbar.' }];
  const h = rules.hwr;
  const opt = resolveProjectOptions(ri.input.options).storage;
  const iw = innerWallMm(P);
  const clear = h.clearDepth[P.mode] ?? h.clearDepth.standard;
  const needW = mm(h.appliance[0] * h.appliances);
  const needD = mm(h.appliance[1] + clear);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const hwrs = sortedRooms(u).filter(isHwr);
    if (!hwrs.length) {
      if (opt.enabled && opt.hwr === 'prefer') {
        out.push({ status: 'fail', message_de: 'HWR bevorzugt (Option), aber kein HWR in der Wohnung geplant – Waschmaschinenplatz im Bad oder anderem Raum nachweisen (DD RL III f).', elementIds: [u.id], idSuffix: u.id });
      }
      continue;
    }
    const shafts = ownShafts(ri, u);
    for (const r of hwrs) {
      const probs: string[] = [];
      const probe = u.probes.find((p) => p.roomId === r.id && p.kind === 'washingMachine');
      const [W, D] = netDims(r, iw);
      const fit = probe ? probe.pass : fits(W, D, needW, needD);
      if (!fit) probs.push(`kein Platz für ${h.appliances} Geräte ${fm(h.appliance[0])} × ${fm(h.appliance[1])} mit ${fm(clear)} Bewegungstiefe${P.mode !== 'standard' ? ` (Modus ${P.mode})` : ''}`);
      if (r.areaNet + 0.005 < h.minArea) probs.push(`Fläche ${fm2(r.areaNet)} < ${fm2(h.minArea)}`);
      if (r.minWidth + 10 < mm(h.minWidth)) probs.push(`lichte Breite ${fm(r.minWidth / 1000)} < ${fm(h.minWidth)}`);
      if (r.areaNet > h.capM2 + 0.005) probs.push(`Fläche ${fm2(r.areaNet)} > ${fm2(h.capM2)} (Flächenüberschuss)`);
      let d = Number.POSITIVE_INFINITY;
      for (const q of r.axisRects) for (const s of shafts) d = Math.min(d, rectGapL1(q, s));
      // Fixer round 1: the HWR sits at the water supply – at the own shaft or sharing a wall with Bad/WC/Küche
      // (Fixer round 2: with a kitchen only the wall behind its kitchen run counts, hwrWetWall)
      const wetWall = hwrWetWall(u, r);
      if (!shafts.length) probs.push('kein eigener Schacht der Wohnung (Wasser/Abwasser)');
      else if (d > mm(h.shaftMaxDist)) probs.push(`Abstand zum Schacht ${fm(d / 1000)} > ${fm(h.shaftMaxDist)}`);
      else if (d > HWR_AT_SHAFT_MM && !wetWall) probs.push(`weder am Schacht (${fm(d / 1000)}) noch Wand an Wand mit Bad, WC oder Küche – Wasseranschluss nur über lange Leitung`);
      out.push(probs.length
        ? { status: 'fail', message_de: `${r.label_de}: ${probs.join('; ')}.`, elementIds: [r.id], measured: r4(r.areaNet), required: h.minArea, unit: 'm2', idSuffix: r.id }
        : { status: 'pass', message_de: `${r.label_de}: Waschmaschine und Trockner mit Bewegungsfläche stellbar, ${fm2(r.areaNet)}, ${Number.isFinite(d) ? `${fm(d / 1000)} vom Schacht` : 'am Schacht'}.`, elementIds: [r.id], measured: r4(r.areaNet), required: h.minArea, unit: 'm2', idSuffix: r.id });
    }
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// D3 WC / Bad
// ---------------------------------------------------------------------------------------------------------------------

/** EV-WC-MAX (RFC 011, D3): hard upper net area of every room type with roomTypes.<T>.maxArea (WC 3,8 m²). */
const evWcMax: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    const max = P.room(room.type).maxArea;
    if (max === undefined) continue;
    const ok = room.areaNet <= max + 0.005;
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: ok
        ? `${room.label_de}: ${fm2(room.areaNet)} ≤ Höchstfläche ${fm2(max)}.`
        : `${room.label_de}: ${fm2(room.areaNet)} > Höchstfläche ${fm2(max)} (Büroentscheidung: nie größer).`,
      elementIds: [room.id], measured: r4(room.areaNet), required: max, unit: 'm2', idSuffix: room.id,
    });
  }
  return out;
};

/** EV-BAD-170 (RFC 011, D3): inner width of a Bad ≥ qualityMinWidth (1,70 m WBS, CH) – quality target, info only. */
const evBad170: CheckFn = (ri, P) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    const q = P.room(room.type).qualityMinWidth;
    if (q === undefined || room.type !== 'BAD') continue;
    const ok = room.minWidth + 10 >= mm(q);
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: ok
        ? `${room.label_de}: Innenbreite ${fm(room.minWidth / 1000)} ≥ ${fm(q)} (Qualitätsziel).`
        : `${room.label_de}: Innenbreite ${fm(room.minWidth / 1000)} < ${fm(q)} – Qualitätsziel (WBS, Schweiz), keine deutsche Norm.`,
      elementIds: [room.id], measured: toMeter(room.minWidth), required: q, unit: 'm', idSuffix: room.id,
    });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// D4 kitchen modes
// ---------------------------------------------------------------------------------------------------------------------

const KITCHEN_TYPES: ReadonlySet<RoomType> = new Set(['KUECHE', 'KOCHNISCHE']);
const DAY_NEIGHBOURS: ReadonlySet<UnitNodeType> = new Set(['ESSEN', 'WOHNEN', 'WOHNKUECHE']);

interface KitchenSituation {
  /** own kitchen room (KUECHE/KOCHNISCHE) */
  own?: Room;
  /** room in which the kitchen is merged (Wohnküche, 'k+e+w') */
  merged?: Room;
  /** openings of the own kitchen room to the day rooms */
  openings: Opening[];
  open: boolean;
}

const kitchenBay = (r: Room) => r.bays?.find((b) => KITCHEN_TYPES.has(b.type) || b.tag === 'k');

/**
 * Kitchen of a unit: a room with a kitchen bay (Room.bays, RFC 011) is analysed as Wohnküche with niche; otherwise the
 * own KUECHE/KOCHNISCHE room (also 'k+e': the opening to Wohnen is the separation line); otherwise the room the
 * kitchen is merged into (Wohnküche without bay information).
 */
function kitchenOf(u: DetailedUnit): KitchenSituation | null {
  const withBay = sortedRooms(u).find((r) => roomHasType(u, r, KITCHEN) && kitchenBay(r));
  if (withBay) return { merged: withBay, openings: [], open: true };
  const own = sortedRooms(u).find((r) => KITCHEN_TYPES.has(r.type));
  if (own) {
    const openings = u.openings.filter((o) => o.between.includes(own.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
    return { own, openings, open: openings.length > 0 };
  }
  const merged = sortedRooms(u).find((r) => roomHasType(u, r, KITCHEN));
  return merged ? { merged, openings: [], open: true } : null;
}

const kitchenApplies = (u: DetailedUnit, P: ProfileView): boolean => roomCount(u.unitType) >= (P.tryGet('design.kitchen')?.kochnischeFromRoomsBelow ?? 2);

/** Length (mm) of the bay rect's sides that lie inside the rest of the merged room, per side (S, N, W, E). */
function bayInteriorSides(bay: Rect, room: Room): number[] {
  const STEP = 125;
  const inside = (x: number, y: number): boolean => room.axisRects.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1)
    && !(x > bay.x0 && x < bay.x1 && y > bay.y0 && y < bay.y1);
  const side = (len: number, at: (t: number) => [number, number]): number => {
    let n = 0;
    const steps = Math.max(1, Math.round(len / STEP));
    for (let i = 0; i < steps; i++) {
      const [x, y] = at(((i + 0.5) * len) / steps);
      if (inside(x, y)) n++;
    }
    return (n * len) / steps;
  };
  const w = bay.x1 - bay.x0;
  const h = bay.y1 - bay.y0;
  return [
    side(w, (t) => [bay.x0 + t, bay.y0 - 1]),
    side(w, (t) => [bay.x0 + t, bay.y1 + 1]),
    side(h, (t) => [bay.x0 - 1, bay.y0 + t]),
    side(h, (t) => [bay.x1 + 1, bay.y0 + t]),
  ];
}

const overlapArea = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** EV-KUECHE-ZONE (RFC 011, D4): a Wohnküche keeps a separable kitchen bay (Swiss reference). */
const evKuecheZone: CheckFn = (ri, P) => {
  const kr = P.tryGet('design.kitchen');
  if (!kr) return [{ status: 'notCheckable', message_de: 'Regelwerk kitchenModes fehlt – Küchennische nicht prüfbar.' }];
  const mode = resolveProjectOptions(ri.input.options).kitchenMode;
  const minOpen = Math.max(kr.bay.minOpening, P.tryGet('design.kitchenDiningMinOpening') ?? 0);
  const iw = innerWallMm(P);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    if (!kitchenApplies(u, P)) continue;
    const k = kitchenOf(u);
    if (!k) continue;
    if (mode === 'geschlossen' || (mode === 'auto' && !k.open)) continue; // EV-KUECHE-GESCHLOSSEN
    const probs: string[] = [];
    const notes: string[] = [];
    let ids: Id[] = [u.id];
    let measured: number | undefined;
    if (k.own && !k.open) {
      probs.push(`${k.own.label_de} ist eine geschlossene Küche, gewählt ist „Wohnküche (abtrennbar)“`);
      ids = [u.id, k.own.id];
    } else if (k.own) {
      // own kitchen room open to Essen/Wohnen: the opening is the separation line
      ids = [u.id, k.own.id];
      const dayOpenings = k.openings.filter((o) => {
        const other = u.rooms.find((r) => r.id !== k.own?.id && o.between.includes(r.id));
        return other ? hasAny(roomTypes(u, other), DAY_NEIGHBOURS) : false;
      });
      if (dayOpenings.length > 1) probs.push(`${dayOpenings.length} Öffnungen zur Ess-/Wohnzone – nicht mit einer Wand und Tür abtrennbar`);
      const w = dayOpenings.reduce((a, o) => a + o.width, 0);
      measured = toMeter(w);
      if (dayOpenings.length && w + 10 < mm(minOpen)) probs.push(`Öffnung ${fm(w / 1000)} < ${fm(minOpen)}`);
      if (w > mm(kr.bay.maxOpening) + 10) probs.push(`Öffnung ${fm(w / 1000)} > ${fm(kr.bay.maxOpening)} – zu breit zum Abtrennen`);
      if (k.own.areaNet + 0.005 < kr.bay.minArea) probs.push(`Küche ${fm2(k.own.areaNet)} < ${fm2(kr.bay.minArea)} nach dem Abtrennen`);
      const hasWindow = windowsOfRoom(u, k.own.id).length > 0;
      if (!hasWindow) (kr.bay.ownWindow === 'required' ? probs : notes).push('kein eigenes Fenster in der Küche');
      const run = u.probes.find((p) => p.kind === 'kitchenRun' && p.roomId === k.own?.id);
      if (kr.bay.runInBay && run && !run.pass) probs.push('Küchenzeile in Modullänge nicht in der Küche stellbar');
      // Essen reachable without passing through the kitchen
      const acc = unitAccess(ri, u);
      const kNodes = new Set([...acc.nodes.keys()].filter((id) => acc.nodes.get(id)?.room?.id === k.own?.id));
      const essen = [...acc.nodes.keys()].filter((id) => typesOf(acc, id).has('ESSEN') && !kNodes.has(id));
      if (essen.length) {
        const d = bfs(acc, [acc.root], (id) => !kNodes.has(id));
        if (!essen.some((id) => d.has(id))) probs.push('Essplatz nur durch die Küche erreichbar');
      }
    } else if (k.merged) {
      const room = k.merged;
      ids = [u.id, room.id];
      const bay = kitchenBay(room);
      if (!bay) {
        // D4: a Wohnküche is always planned as a separable zone – also in 'auto' (Fixer round 1: was notCheckable)
        probs.push(`${room.label_de}: Küche ohne abtrennbare Nische (keine Küchenzone mit eigener Wand-/Türlinie ausgewiesen)`);
      } else {
        const sides = bayInteriorSides(bay.rect, room);
        const open = sides.reduce((a, b) => a + b, 0);
        measured = toMeter(open);
        if (sides.filter((x) => x > 0).length > 1) probs.push('Küchennische öffnet sich über mehr als eine Seite – keine gerade Trennlinie');
        if (open + 10 < mm(minOpen)) probs.push(`Öffnung der Nische ${fm(open / 1000)} < ${fm(minOpen)}`);
        if (open > mm(kr.bay.maxOpening) + 10) probs.push(`Öffnung der Nische ${fm(open / 1000)} > ${fm(kr.bay.maxOpening)} – zu breit zum Abtrennen`);
        const net = (Math.max(0, bay.rect.x1 - bay.rect.x0 - iw) * Math.max(0, bay.rect.y1 - bay.rect.y0 - iw)) / 1e6;
        if (net + 0.005 < kr.bay.minArea) probs.push(`Küchennische ≈ ${fm2(net)} < ${fm2(kr.bay.minArea)} nach dem Abtrennen`);
        const reach = 300; // window centre on the bay's outer wall (half a wall + tolerance)
        const hasWindow = windowsOfRoom(u, room.id).some((w) => w.center.x >= bay.rect.x0 - reach && w.center.x <= bay.rect.x1 + reach && w.center.y >= bay.rect.y0 - reach && w.center.y <= bay.rect.y1 + reach);
        if (!hasWindow) (kr.bay.ownWindow === 'required' ? probs : notes).push('kein eigenes Fenster in der Küchennische');
        const run = u.probes.find((p) => p.kind === 'kitchenRun' && p.roomId === room.id);
        if (kr.bay.runInBay && run) {
          const inBay = run.pass && run.placements.some((pl) => overlapArea(pl, bay.rect) >= 0.5 * overlapArea(pl, pl));
          if (!inBay) probs.push('Küchenzeile nicht an den Wänden der Nische stellbar');
        }
      }
    }
    const tail = notes.length ? ` Hinweis: ${notes.join('; ')} (bevorzugt).` : '';
    const opt = { elementIds: ids, idSuffix: u.id, ...(measured !== undefined ? { measured, required: `${fm(minOpen)}–${fm(kr.bay.maxOpening)}`, unit: 'm' as const } : {}) };
    out.push(probs.length
      ? { status: 'fail', message_de: `${probs.join('; ')}.${tail}`, ...opt }
      : { status: 'pass', message_de: `Küche als abtrennbare Nische geplant (Öffnung ${fm(minOpen)}–${fm(kr.bay.maxOpening)}, ≥ ${fm2(kr.bay.minArea)}).${tail}`, ...opt });
  }
  return out;
};

/** EV-KUECHE-GESCHLOSSEN (RFC 011, D4): closed kitchen with door, daylight and minimum area. */
const evKuecheGeschlossen: CheckFn = (ri, P) => {
  const kr = P.tryGet('design.kitchen');
  if (!kr) return [{ status: 'notCheckable', message_de: 'Regelwerk kitchenModes fehlt – geschlossene Küche nicht prüfbar.' }];
  const mode = resolveProjectOptions(ri.input.options).kitchenMode;
  const doorTo = new Set<UnitNodeType>(kr.closed.doorTo);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    if (!kitchenApplies(u, P)) continue;
    const k = kitchenOf(u);
    if (!k) continue;
    if (mode === 'wohnkueche' || (mode === 'auto' && k.open)) continue; // EV-KUECHE-ZONE
    const probs: string[] = [];
    if (!k.own || k.open) {
      const r = k.own ?? k.merged;
      probs.push(`${r?.label_de ?? 'Küche'} ist offen bzw. mit dem Wohn-/Essraum zusammengelegt, gewählt ist „geschlossene Küche“`);
      out.push({ status: 'fail', message_de: `${probs.join('; ')}.`, elementIds: [u.id, ...(r ? [r.id] : [])], idSuffix: u.id });
      continue;
    }
    const own = k.own;
    const doors = u.doors.filter((d) => d.kind === 'interior' && d.between.includes(own.id));
    const okDoor = doors.some((d) => {
      const other = u.rooms.find((r) => r.id !== own.id && d.between.includes(r.id));
      return other ? hasAny(roomTypes(u, other), doorTo) : false;
    });
    if (!okDoor) probs.push(`keine Tür zu ${kr.closed.doorTo.join('/')}`);
    if (kr.closed.needsDaylight && !windowsOfRoom(u, own.id).length) probs.push('kein Fenster (Tageslicht)');
    if (own.areaNet + 0.005 < kr.closed.minArea) probs.push(`Fläche ${fm2(own.areaNet)} < ${fm2(kr.closed.minArea)}`);
    // Fixer round 2 (D4 „Küchenzeile in Modullänge“): a closed kitchen holds its kitchen run (probe, B-07)
    const run = u.probes.find((p) => p.kind === 'kitchenRun' && p.roomId === own.id);
    if (run && !run.pass) probs.push('Küchenzeile in Modullänge nicht stellbar (Türen/Fenster freihalten)');
    const base = { elementIds: [u.id, own.id], measured: r4(own.areaNet), required: kr.closed.minArea, unit: 'm2' as const, idSuffix: u.id };
    out.push(probs.length
      ? { status: 'fail', message_de: `${own.label_de}: ${probs.join('; ')}.`, ...base }
      : { status: 'pass', message_de: `${own.label_de}: geschlossene Küche mit Tür, Fenster und Küchenzeile, ${fm2(own.areaNet)}.`, ...base });
  }
  return out;
};

/**
 * EV-FLUCHT (Nutzer 03.11.2026: „4 R Wohnung sollte die Linien aufnehmen“): a wall of the unit that ends at a party wall
 * 6 cm – 1 m beside a wall of the neighbour is a step in the party wall instead of a continued line (geom/fluchten.ts).
 */
const evFlucht: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  const units = sortedUnits(ri);
  for (const u of units) {
    const own = u.rooms.flatMap((r) => r.axisRects);
    if (!own.length) continue;
    const lines = partyWallLines(own, units.filter((x) => x.id !== u.id).flatMap((x) => x.rooms.flatMap((r) => r.axisRects)));
    if (!lines.length) continue;
    const n = fluchtNearMisses(own, lines, bboxOf(own));
    out.push(n
      ? { status: 'fail', message_de: `${n} Wand${n === 1 ? '' : 'e'} an der Wohnungstrennwand knapp neben der Flucht der Nachbarwohnung (Versatz 6 cm – 1 m).`, elementIds: [u.id], measured: n, required: 0 }
      : { status: 'pass', message_de: 'Wände an der Wohnungstrennwand in der Flucht der Nachbarwohnung oder deutlich abgesetzt.', elementIds: [u.id], measured: 0, required: 0 });
  }
  return out;
};

export const OPTION_CHECKS: Readonly<Record<string, CheckFn>> = {
  'EV-STORAGE': evStorage,
  'EV-HWR': evHwr,
  'EV-WC-MAX': evWcMax,
  'EV-BAD-170': evBad170,
  'EV-KUECHE-ZONE': evKuecheZone,
  'EV-KUECHE-GESCHLOSSEN': evKuecheGeschlossen,
  'EV-FLUCHT': evFlucht,
};

/** for tests: kitchen classification and bay geometry */
export const __test = { kitchenOf, bayInteriorSides };
