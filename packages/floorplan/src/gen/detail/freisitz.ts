/**
 * S15 – Freisitz (architektur-generator §4.14): balcony in front of WOHNEN/ESSEN on the day facade, depth
 * design.freisitz.targetDepth (≥ minDepth), area ≥ design.freisitz.minArea, WoFlV share law.woflv.balconyTerraceDefault.
 * RFC 017: a unit whose derivation carries a FREISITZ leaf (loggia inside the outline) gets the loggia from that leaf
 * (`loggiaFromLeaf`) instead of a balcony; the walls between the loggia and the rooms are outer walls, the facade
 * stretches of the loggia are open sides with a parapet (walls.ts). The rooms beside the loggia get pseudo facades on
 * the loggia walls (`loggiaFacades`) so that windows.ts places their windows (and the French door) there.
 */
import type { BoxSide, DetailedUnit, FacadeEdge, Freisitz, Id, Mm, ProfileView, Rect, Room, RoomRect, Wall } from '@/model';
import { GRID_MM } from '@/model';
import { ceilTo, floorTo, m2, makeId, mm } from '@/core';
import { areaMm2 } from '@/geom';
import { FREISITZ_L11_FACTOR, FREISITZ_NOISE_FACTOR, FREISITZ_WIND_FACTOR, L11_FREISITZ_LDEN_DB, noiseClassOf } from '@/rules';
import { netRect } from './rooms';
import { facadeContacts, roomForTag, wallThicknesses, type FacadeContact } from './util';

/** Preferred balcony width (3 axes of 1,25 m). */
const PREF_WIDTH: Mm = 3750;
/** Deepest balcony accepted for narrow facades (ANNAHME BKG-H). */
const MAX_DEPTH: Mm = 3000;
/** Sun hours of a window into a loggia relative to the open facade (ANNAHME BKG-H: shaded by the loggia). */
const LOGGIA_SUN_FACTOR = 0.7;

const LIVING_ORDER: readonly Room['type'][] = ['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE'];
const SIDE_ORDER: readonly BoxSide[] = ['S', 'W', 'N', 'E'];

export interface FreisitzOptions {
  /** template tag of the room the Freisitz is attached to (from the access-graph edge to 'f'); default: living room */
  attachTag?: string;
  /** axis rects of the other units (LOCAL): a balcony must not stand in front of one (inner corner of an L) */
  neighbours?: readonly Rect[];
  /** Anteil an der Wohnfläche (Projektoption freisitzShare); ohne: law.woflv.balconyTerraceDefault */
  share?: number;
}

/**
 * Nutzer 03.11.2026: „Keine Balkone in der Innenecke, wenn er an eine andere Wohnung angrenzt.“ The balcony plus this
 * clearance sideways and outwards must not reach another unit (in an inner corner the other arm lies in front of the
 * facade) [ANNAHME BKG-H: 1,0 m].
 */
export const FREISITZ_NEIGHBOUR_CLEAR: Mm = 1000;
/** sun hours of a north-facing facade (N 0 h, NE/NW 2 h – gen/floor/util SUN_HOURS) */
const FREISITZ_NORTH_SUN_MAX_H = 2;

/** Balcony rect (outside the facade `side`) with the clearance sideways and outwards – not into the building. */
function clearZone(r: Rect, side: 'S' | 'N' | 'W' | 'E', c: Mm): Rect {
  switch (side) {
    case 'S': return { x0: r.x0 - c, x1: r.x1 + c, y0: r.y0 - c, y1: r.y1 };
    case 'N': return { x0: r.x0 - c, x1: r.x1 + c, y0: r.y0, y1: r.y1 + c };
    case 'W': return { x0: r.x0 - c, x1: r.x1, y0: r.y0 - c, y1: r.y1 + c };
    case 'E': return { x0: r.x0, x1: r.x1 + c, y0: r.y0 - c, y1: r.y1 + c };
  }
}

const overlaps = (a: Rect, b: Rect) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);

/** The room a Freisitz is attached to: the contract tag, else the first living room. */
export function attachRoom(u: Pick<DetailedUnit, 'rooms'>, tag: string | undefined): Room | undefined {
  if (tag) {
    const r = roomForTag(u.rooms, tag);
    if (r) return r;
  }
  for (const t of LIVING_ORDER) {
    const r = u.rooms.find((x) => x.type === t);
    if (r) return r;
  }
  return undefined;
}

function contactValue(c: FacadeContact): number {
  const f = c.facade;
  let v = f.orientationWeight * (1 + f.sunHours);
  // UMW-L3: Freisitz nicht an der lauten Fassade – Faktor je Lärmstufe (laut × 0,5 wie bisher, sehr laut × 0,25)
  const cls = noiseClassOf(f.tags, f.noise);
  v *= cls ? FREISITZ_NOISE_FACTOR[cls] : f.tags.includes('street') ? FREISITZ_NOISE_FACTOR.loud : 1;
  // UMW-L11 (Lärmkarten, Dok. 49 U1): kein Balkon an Fassaden über 65 dB(A) Lden – nur, wenn der Wohnraum keine andere hat
  if (typeof f.noiseDenDbA === 'number' && f.noiseDenDbA > L11_FREISITZ_LDEN_DB) v *= FREISITZ_L11_FACTOR;
  // UMW-W1: Fassade zur Hauptwindrichtung (nur mit GenInput.environment.windFromDeg)
  if (f.windExposed) v *= FREISITZ_WIND_FACTOR;
  return v;
}

/** German label of a Freisitz: Balkon, Loggia or Eckloggia (two open sides). */
export function freisitzLabel(fs: Pick<Freisitz, 'kind' | 'openSides'>): string {
  return fs.kind === 'balcony' ? 'Balkon' : fs.openSides.length >= 2 ? 'Eckloggia' : 'Loggia';
}

/** At most one Freisitz per unit (LOCAL rect outside the outer face). Empty if no facade contact is wide enough. */
export function placeFreisitz(u: DetailedUnit, facades: readonly FacadeEdge[], P: ProfileView, opts: FreisitzOptions = {}): Freisitz[] {
  const room = attachRoom(u, opts.attachTag);
  if (!room) return [];
  const T = wallThicknesses(P);
  const fz = P.get('design.freisitz');
  const pier = mm(P.get('design.windowPier'));
  const share = opts.share ?? P.get('law.woflv').balconyTerraceDefault;
  const usable = facades.filter((f) => !f.tags.includes('gallery') && !f.tags.includes('noWindows'));
  const contacts: FacadeContact[] = [];
  for (const r of room.axisRects) contacts.push(...facadeContacts(r, usable, T.outer));
  contacts.sort((a, b) => contactValue(b) - contactValue(a) || (b.hi - b.lo) - (a.hi - a.lo) || (a.facade.id < b.facade.id ? -1 : a.facade.id > b.facade.id ? 1 : 0) || a.lo - b.lo);
  const targetDepth: Mm = Math.max(mm(fz.minDepth), ceilTo(mm(fz.targetDepth), GRID_MM));
  const minArea = fz.minArea * 1e6;
  const half = Math.round(T.outer / 2);
  // pass 1: target depth, piers kept free; pass 2 (narrow living-room facade): no piers, deeper up to MAX_DEPTH.
  // Nutzer 05.11.2026 (Skizze G9: „Der Freisitz orientiert sich nach Osten bzw. Westen“): while the room has a facade
  // not facing north, a north contact comes only after both passes on the others (pass 3 = pass 2 for north)
  const north = (c: FacadeContact) => c.facade.sunHours <= FREISITZ_NORTH_SUN_MAX_H;
  const anyOther = contacts.some((c) => !north(c));
  for (const pass of [1, 2, 3] as const) {
    for (const c of contacts) {
      if (anyOther && (pass === 3) !== north(c)) continue;
      if (!anyOther && pass === 3) continue;
      const margin = pass === 1 ? pier : 0;
      const avail = floorTo(c.hi - c.lo - 2 * margin, GRID_MM);
      if (avail <= 0) continue;
      let depth = targetDepth;
      let minW = ceilTo(Math.ceil(minArea / depth), GRID_MM);
      if (avail < minW) {
        if (pass === 1) continue;
        depth = ceilTo(Math.ceil(minArea / avail), GRID_MM);
        if (depth > MAX_DEPTH) continue;
        minW = avail;
      }
      const wPref = Math.max(minW, Math.min(Math.max(minW, PREF_WIDTH), avail));
      const centre = (c.lo + c.hi) / 2;
      const nb = opts.neighbours ?? [];
      // Eckwohnung (Prüfstand 12.11.2026, Ecke 96°/northDeg 180: GED ≠ 0 „f-k+e+w“ – der Balkon fand vor dem Nachbarn keinen
      // Platz): is the preferred width blocked by a neighbour, the balcony gets narrower down to the area minimum
      // (width steps of GRID_MM; the preferred width is tried first – nothing changes where it fits)
      let rect: Rect | undefined;
      let w = wPref;
      for (; w >= minW && !rect; w -= GRID_MM) {
        const clamp = (x: Mm): Mm => {
          let lo = x;
          if (lo < c.lo + margin) lo = ceilTo(c.lo + margin, GRID_MM);
          if (lo + w > c.hi - margin) lo = floorTo(c.hi - margin - w, GRID_MM);
          return lo < c.lo ? c.lo : lo;
        };
        const rectAt = (lo: Mm): Rect => {
          const hi = lo + w;
          switch (c.side) {
            case 'S': return { x0: lo, x1: hi, y0: c.line - half - depth, y1: c.line - half };
            case 'N': return { x0: lo, x1: hi, y0: c.line + half, y1: c.line + half + depth };
            case 'W': return { y0: lo, y1: hi, x0: c.line - half - depth, x1: c.line - half };
            case 'E': return { y0: lo, y1: hi, x0: c.line + half, x1: c.line + half + depth };
          }
        };
        // centred first, then pushed to either end of the contact (away from a neighbour in front of the facade)
        const tries = [...new Set([clamp(floorTo(Math.round(centre - w / 2), GRID_MM)), clamp(c.lo), clamp(c.hi - w)])];
        rect = tries.map(rectAt).find((r) => !nb.some((q) => overlaps(clearZone(r, c.side, FREISITZ_NEIGHBOUR_CLEAR), q)));
      }
      if (!rect) continue;
      return [{ id: makeId('fs', u.id), unitId: u.id, kind: 'balcony', rect, depth, openSides: [c.side], areaWoFlV: m2(areaMm2(rect) * share), attachedRoomId: room.id }];
    }
  }
  return [];
}

/** Open sides of a loggia leaf (axis rect): the sides on a usable facade (no gallery, no noWindows), with their length. */
export function loggiaOpenSides(axis: Rect, facades: readonly FacadeEdge[], tolOuter: Mm): { side: BoxSide; len: Mm; facade: FacadeEdge }[] {
  const usable = facades.filter((f) => !f.tags.includes('gallery') && !f.tags.includes('noWindows'));
  const by = new Map<BoxSide, { len: Mm; facade: FacadeEdge }>();
  for (const c of facadeContacts(axis, usable, tolOuter)) {
    const cur = by.get(c.side);
    const len = c.hi - c.lo;
    if (!cur) by.set(c.side, { len, facade: c.facade });
    else {
      cur.len += len;
      if (len > cur.len - len) cur.facade = c.facade;
    }
  }
  return SIDE_ORDER.filter((s) => by.has(s)).map((s) => ({ side: s, ...(by.get(s) as { len: Mm; facade: FacadeEdge }) }));
}

/**
 * RFC 017: the loggia of a unit from its FREISITZ leaf (LOCAL axis rect). `rect` is the net rect (inner face of the
 * loggia walls, walls.ts 'wall:outer:loggia…'; parapets on the open sides do not inset). Depth = net extent
 * perpendicular to the longest open side; WoFlV share as for balconies.
 */
export function loggiaFromLeaf(unitId: Id, leaf: RoomRect, walls: readonly Wall[], facades: readonly FacadeEdge[], P: ProfileView, attachedRoomId: Id, shareOpt?: number): Freisitz {
  const T = wallThicknesses(P);
  const axis = leaf.rects[0] as Rect;
  const rect = netRect(axis, walls);
  const share = shareOpt ?? P.get('law.woflv').balconyTerraceDefault;
  const open = loggiaOpenSides(axis, facades, T.outer);
  const longest = [...open].sort((a, b) => b.len - a.len || SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side))[0];
  const depth = !longest || longest.side === 'S' || longest.side === 'N' ? rect.y1 - rect.y0 : rect.x1 - rect.x0;
  return {
    id: makeId('fs', unitId),
    unitId,
    kind: 'loggia',
    rect,
    depth,
    openSides: open.map((o) => o.side),
    axisRect: { ...axis },
    areaWoFlV: m2(areaMm2(rect) * share),
    attachedRoomId,
  };
}

/**
 * RFC 017: pseudo facade edges on the loggia walls (the sides of the loggia leaf that face rooms), so that
 * windows.ts places the windows and the French door of the neighbouring rooms there. The seg lies on the wall axis
 * (= the leaf edge, where walls.ts puts the loggia wall); orientation and sun from the longest open side.
 */
export function loggiaFacades(fs: Pick<Freisitz, 'id'>, leaf: RoomRect, facades: readonly FacadeEdge[], tolOuter: Mm): FacadeEdge[] {
  const axis = leaf.rects[0] as Rect;
  const open = loggiaOpenSides(axis, facades, tolOuter);
  const base = [...open].sort((a, b) => b.len - a.len || SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side))[0]?.facade;
  if (!base) return [];
  const openSet = new Set(open.map((o) => o.side));
  const out: FacadeEdge[] = [];
  for (const side of SIDE_ORDER) {
    if (openSet.has(side)) continue;
    const seg = side === 'S' ? { a: { x: axis.x0, y: axis.y0 }, b: { x: axis.x1, y: axis.y0 } }
      : side === 'N' ? { a: { x: axis.x0, y: axis.y1 }, b: { x: axis.x1, y: axis.y1 } }
        : side === 'W' ? { a: { x: axis.x0, y: axis.y0 }, b: { x: axis.x0, y: axis.y1 } }
          : { a: { x: axis.x1, y: axis.y0 }, b: { x: axis.x1, y: axis.y1 } };
    out.push({
      ...base,
      id: makeId('logfac', fs.id, side),
      seg,
      tags: [],
      sunHours: Math.round(base.sunHours * LOGGIA_SUN_FACTOR * 100) / 100,
      kind: 'facade',
      approximated: false,
    });
  }
  return out;
}
