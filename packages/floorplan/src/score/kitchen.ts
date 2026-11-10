/**
 * Kitchen quality checks (RFC 011, D4) for the score. The kitchen mode itself is a hard filter in graph/expand and
 * EV-KUECHE-ZONE / EV-KUECHE-GESCHLOSSEN are design warnings (factor Q, score.ts); RFC 011 §2.3 keeps the kitchen
 * out of a separate term. These checks give the score a continuous signal inside s_furn (living/kitchen part,
 * 0,35): a closed kitchen needs daylight and its minimum area; a Wohnküche must stay a separable bay (Swiss
 * reference: bay next to Essen, own window, opening 1,20–2,50 m that could later take a wall with a (sliding) door,
 * bay ≥ 6 m² after closing). Pure, deterministic, no dependency on rules/.
 */
import type { DetailedUnit, KitchenMode, KitchenRules, Rect, Room, RoomType, UnitTypeKey } from '@/model';
import { areaMm2, sharedLength } from '@/geom';

/** Fallback when rules.json `kitchenModes` is missing (same values as rules.json 1.1.0). */
export const DEFAULT_KITCHEN_RULES: Pick<KitchenRules, 'bay' | 'closed' | 'kochnischeFromRoomsBelow'> = {
  bay: { minOpening: 1.2, maxOpening: 2.5, minArea: 6.0, ownWindow: 'preferred', runInBay: true },
  closed: { needsDaylight: true, minArea: 6.0, doorTo: ['DIELE', 'FLUR', 'ESSEN', 'WOHNEN'] },
  kochnischeFromRoomsBelow: 2,
};

const KITCHEN_TYPES: ReadonlySet<RoomType> = new Set(['KUECHE', 'KOCHNISCHE']);

export type KitchenCheckId = 'closedDaylight' | 'closedArea' | 'bayOpening' | 'bayArea' | 'bayWindow' | 'baySeparable' | 'modeMatch';
export interface KitchenCheck { roomId: string; id: KitchenCheckId; pass: boolean }

function zimmerOf(t: UnitTypeKey): number {
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const sameRect = (a: Rect, b: Rect) => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
const contains = (q: Rect, r: Rect) => q.x0 <= r.x0 && q.y0 <= r.y0 && q.x1 >= r.x1 && q.y1 >= r.y1;

/**
 * Length (mm) of the bay outline across which the merged room continues, i.e. the opening that a wall with a door
 * would close: shared edges with the room's other axis rects plus the bay sides lying inside a rect that contains it.
 */
export function bayOpeningLength(bay: Rect, roomRects: readonly Rect[]): number {
  let len = 0;
  for (const q of roomRects) {
    if (sameRect(q, bay)) continue;
    if (contains(q, bay)) {
      if (bay.x0 > q.x0) len += bay.y1 - bay.y0;
      if (bay.x1 < q.x1) len += bay.y1 - bay.y0;
      if (bay.y0 > q.y0) len += bay.x1 - bay.x0;
      if (bay.y1 < q.y1) len += bay.x1 - bay.x0;
      continue;
    }
    len += sharedLength(bay, q);
  }
  return len;
}

const onRect = (p: { x: number; y: number }, r: Rect, tol = 1) => p.x >= r.x0 - tol && p.x <= r.x1 + tol && p.y >= r.y0 - tol && p.y <= r.y1 + tol;

/** The kitchen bay of a merged room (Room.bays, tag 'k' or a kitchen type), null if the generator gave none. */
function bayOf(r: Room): Rect | null {
  const b = (r.bays ?? []).find((x) => x.tag === 'k' || KITCHEN_TYPES.has(x.type));
  return b ? b.rect : null;
}

/** Phase C Fixer 2: from this room count on, 'auto' scores a merged kitchen without a separable bay as a failed check. */
export const AUTO_BAY_FROM_ROOMS = 3;

/**
 * Kitchen checks of one unit (D4). 1 Zi below `kochnischeFromRoomsBelow` (Kochnische im Wohnraum) ⇒ none.
 * - kitchen room of its own (KUECHE/KOCHNISCHE, nothing merged) with door(s) and no opening ⇒ closed kitchen:
 *   daylight (window), area ≥ closed.minArea;
 * - kitchen room of its own with an opening ⇒ open bay: opening width within [bay.minOpening, bay.maxOpening],
 *   area ≥ bay.minArea, own window;
 * - kitchen merged with Essen/Wohnen ('k' in mergedTags, WOHNKUECHE) ⇒ the same bay checks on Room.bays ('k');
 *   without bay geometry it fails 'baySeparable' in mode 'wohnkueche' and is neutral in 'auto';
 * - mode ≠ 'auto' ⇒ 'modeMatch' (open kitchen in mode 'geschlossen' or closed kitchen in mode 'wohnkueche').
 */
export function kitchenChecks(u: DetailedUnit, mode: KitchenMode, rules?: Partial<Pick<KitchenRules, 'bay' | 'closed' | 'kochnischeFromRoomsBelow'>> | null): KitchenCheck[] {
  const bayR = { ...DEFAULT_KITCHEN_RULES.bay, ...(rules?.bay ?? {}) };
  const closedR = { ...DEFAULT_KITCHEN_RULES.closed, ...(rules?.closed ?? {}) };
  const below = rules?.kochnischeFromRoomsBelow ?? DEFAULT_KITCHEN_RULES.kochnischeFromRoomsBelow;
  if (zimmerOf(u.unitType) < below) return [];
  const out: KitchenCheck[] = [];
  const minOpen = Math.round(bayR.minOpening * 1000);
  const maxOpen = Math.round(bayR.maxOpening * 1000);
  const hasWindowIn = (r: Room, rect?: Rect) => u.windows.some((w) => w.roomId === r.id && (!rect || onRect(w.center, rect)));
  for (const r of [...u.rooms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const kitchenType = KITCHEN_TYPES.has(r.type);
    const carriesK = kitchenType || r.type === 'WOHNKUECHE' || r.mergedTags.includes('k');
    if (!carriesK) continue;
    const add = (id: KitchenCheckId, pass: boolean) => out.push({ roomId: r.id, id, pass });
    const bay = bayOf(r);
    // a kitchen room of its own: kitchen type and no other template node merged into it
    const pure = kitchenType && !bay && r.mergedTags.every((t) => t === 'k');
    if (pure) {
      const openings = u.openings.filter((o) => o.between.includes(r.id));
      const doors = u.doors.filter((d) => d.kind === 'interior' && d.between.includes(r.id));
      if (!openings.length && doors.length) {
        if (closedR.needsDaylight) add('closedDaylight', hasWindowIn(r));
        add('closedArea', r.areaNet + 1e-9 >= closedR.minArea);
        if (mode === 'wohnkueche') add('modeMatch', false);
        continue;
      }
      if (!openings.length) continue; // no connection info (not detailed): neutral
      // open kitchen room = the bay itself; its opening is what a wall with a door would close
      const w = Math.max(...openings.map((o) => o.width));
      add('bayOpening', w >= minOpen && w <= maxOpen);
      add('bayArea', r.areaNet + 1e-9 >= bayR.minArea);
      add('bayWindow', hasWindowIn(r));
      if (mode === 'geschlossen') add('modeMatch', false);
      continue;
    }
    // kitchen merged with Essen/Wohnen (k+e, k+e+w, WOHNKUECHE): separable only through its bay geometry
    if (mode === 'geschlossen') add('modeMatch', false);
    if (!bay) {
      // Phase C Fixer 2 (D4 'auto'): a 3-Zi-or-larger unit with a merged kitchen without a separable bay counts as a
      // failed living check too (score malus via s_furn) – 'auto' kept choosing the merged Wohnküche on whole plates
      if (mode === 'wohnkueche' || (mode === 'auto' && zimmerOf(u.unitType) >= AUTO_BAY_FROM_ROOMS)) add('baySeparable', false);
      continue;
    }
    const open = bayOpeningLength(bay, r.axisRects);
    add('bayOpening', open >= minOpen && open <= maxOpen);
    add('bayArea', areaMm2(bay) / 1e6 + 1e-9 >= bayR.minArea);
    add('bayWindow', hasWindowIn(r, bay));
  }
  return out;
}
