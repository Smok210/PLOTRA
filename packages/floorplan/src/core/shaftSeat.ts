/**
 * Shaft seating (Fixer round 1 of the Phase-B review): shared by gen/floor (wet-led shaft plans), gen/unit (zone
 * search: "Bad am Schacht") and gen/pipeline (acceptance of moved shafts). Pure, integer mm.
 */

/** Rooms a shaft may be seated in / flush with (water): wet rooms, HWR, kitchen. */
export const SHAFT_HOST = (r: { type: string; tag: string }): boolean =>
  r.type === 'BAD' || r.type === 'WC' || r.type === 'KUECHE' || r.type === 'KOCHNISCHE' || r.tag === 'hwr' || r.tag.split('+').includes('k');
/** wet contact a moved shaft needs (mm): about its long side (1,25 m), i.e. flush with the wet room [ANNAHME BKG-H] */
export const SHAFT_WET_CONTACT_MM = 1000;

/**
 * Fixer round 1 (review Phase B): a shaft moved by SHAFT_PLAN_WET stands IN or flush with a wet room / HWR / kitchen,
 * never free in a Diele, Flur or living/bed room. A room whose rect contains the shaft must be such a host; otherwise,
 * measured on the shaft's four sides (rooms within 250 mm): the wet contact is ≥ SHAFT_WET_CONTACT_MM, no other room
 * wraps the shaft (contact on ≥ 2 sides), and the other rooms touch at most one long side in total. G5/BY 'wohnkueche' had a shaft standing in the Diele with a 0,275-m passage.
 */
export function shaftSeated(
  sh: { x0: number; y0: number; x1: number; y1: number },
  rooms: readonly { type: string; tag: string; rects: readonly { x0: number; y0: number; x1: number; y1: number }[] }[],
  /** 'flush' (moved shafts): wet contact ≥ SHAFT_WET_CONTACT_MM; 'touch' (zone search): ≥ the short side – in both
   *  cases no other room may wrap the shaft */
  mode: 'flush' | 'touch' = 'flush',
): boolean {
  const TOL = 250;
  const sides = [
    { lo: sh.x0, hi: sh.x1, hit: (q: (typeof rooms)[number]['rects'][number]) => q.y1 <= sh.y0 && sh.y0 - q.y1 <= TOL, along: 'x' as const },
    { lo: sh.x0, hi: sh.x1, hit: (q: (typeof rooms)[number]['rects'][number]) => q.y0 >= sh.y1 && q.y0 - sh.y1 <= TOL, along: 'x' as const },
    { lo: sh.y0, hi: sh.y1, hit: (q: (typeof rooms)[number]['rects'][number]) => q.x1 <= sh.x0 && sh.x0 - q.x1 <= TOL, along: 'y' as const },
    { lo: sh.y0, hi: sh.y1, hit: (q: (typeof rooms)[number]['rects'][number]) => q.x0 >= sh.x1 && q.x0 - sh.x1 <= TOL, along: 'y' as const },
  ];
  const long = Math.max(sh.x1 - sh.x0, sh.y1 - sh.y0);
  let wet = 0;
  let other = 0;
  for (const r of rooms) {
    if (r.type === 'SCHACHT') continue;
    // the shaft stands inside the room's rect (the room is carved around it): fine in a wet room, never elsewhere
    const inside = r.rects.some((q) => Math.min(q.x1, sh.x1) - Math.max(q.x0, sh.x0) > 0 && Math.min(q.y1, sh.y1) - Math.max(q.y0, sh.y0) > 0);
    if (inside) {
      if (!SHAFT_HOST(r)) return false;
      wet += long;
      continue;
    }
    let sidesTouched = 0;
    let len = 0;
    for (const sd of sides) {
      let l = 0;
      for (const q of r.rects) {
        if (!sd.hit(q)) continue;
        l += Math.max(0, Math.min(sd.hi, sd.along === 'x' ? q.x1 : q.y1) - Math.max(sd.lo, sd.along === 'x' ? q.x0 : q.y0));
      }
      if (l > 0) sidesTouched++;
      len += l;
    }
    if (!len) continue;
    if (SHAFT_HOST(r)) wet += len;
    else {
      if (sidesTouched >= 2) return false;
      other += len;
    }
  }
  const short = Math.min(sh.x1 - sh.x0, sh.y1 - sh.y0);
  return wet >= (mode === 'flush' ? Math.min(SHAFT_WET_CONTACT_MM, long) : short) && other <= long;
}

type R = { x0: number; y0: number; x1: number; y1: number };

/** Own shaft of a single Bad/WC: one stack (Fallleitung + Abluft) incl. Vorwand, across × along on the 125-mm grid [ANNAHME BKG-H]. */
export const OWN_SHAFT = Object.freeze({ across: 375, along: 750 });
/** Smallest clear width (mm) beside an own shaft: Bad 1,50 m (Bürovorgabe, hart), WC 1,20 m. */
export const OWN_SHAFT_MIN_CLEAR = Object.freeze({ BAD: 1500, WC: 1200 });
/** Smallest net area (mm²) of a Bad beside its own shaft – 3,8 m² (Bürovorgabe). */
export const OWN_SHAFT_BATH_MIN_NET = 3_800_000;
/** Distance (mm) an own shaft keeps from the rooms the bath has a door or opening to (one door width). */
export const OWN_SHAFT_DOOR_CLEAR = 900;
/** Inner wall (mm) for the net estimate on axis rects [ANNAHME BKG-H, ≈ T.inner]. */
export const OWN_SHAFT_WALL = 115;

const gap = (a: R, b: R) => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);

/** q minus the shaft r flush at one side of q: the full-length main rect plus the rest of the shaft strip (0–1 rects). */
export function bathMinusShaft(q: R, r: R): R[] {
  const out: R[] = [];
  const mk = (x0: number, y0: number, x1: number, y1: number): R => ({ x0, y0, x1, y1 });
  const alongY = r.y1 - r.y0 > r.x1 - r.x0;
  if (alongY && r.x0 === q.x0) {
    out.push(mk(r.x1, q.y0, q.x1, q.y1));
    if (r.y0 > q.y0) out.push(mk(q.x0, q.y0, r.x1, r.y0)); else if (r.y1 < q.y1) out.push(mk(q.x0, r.y1, r.x1, q.y1));
  } else if (alongY) {
    out.push(mk(q.x0, q.y0, r.x0, q.y1));
    if (r.y0 > q.y0) out.push(mk(r.x0, q.y0, q.x1, r.y0)); else if (r.y1 < q.y1) out.push(mk(r.x0, r.y1, q.x1, q.y1));
  } else if (r.y0 === q.y0) {
    out.push(mk(q.x0, r.y1, q.x1, q.y1));
    if (r.x0 > q.x0) out.push(mk(q.x0, q.y0, r.x0, r.y1)); else if (r.x1 < q.x1) out.push(mk(r.x1, q.y0, q.x1, r.y1));
  } else {
    out.push(mk(q.x0, q.y0, q.x1, r.y0));
    if (r.x0 > q.x0) out.push(mk(q.x0, r.y0, r.x0, q.y1)); else if (r.x1 < q.x1) out.push(mk(r.x1, r.y0, q.x1, q.y1));
  }
  return out;
}

/**
 * Nutzer 03.11.2026 („Bäder können alle ihre eigenen Schächte haben“): does the own shaft r, flush in a corner of the
 * single-rect wet room q, leave the room usable? Clear width beside it ≥ OWN_SHAFT_MIN_CLEAR (+ wall), a Bad keeps
 * 3,8 m² net, and the shaft keeps a door width from every room the wet room has a door or opening to (`avoid`).
 * Shared by gen/floor addOwnWetShafts (the floor gives the shaft) and the library bench (derivationQuality: a pattern
 * whose Bad misses the field's shafts is still derivable when this own shaft fits – a freestanding core, Nutzer 07.12.2026).
 */
export function ownShaftFits(q: R, r: R, type: 'BAD' | 'WC', avoid: readonly R[]): boolean {
  const main = bathMinusShaft(q, r)[0];
  if (!main) return false;
  // the shaft takes its own wall (half a wall on its two room sides) – measured: without it baths came out at 3,65–3,78 m²
  const net = (q.x1 - q.x0 - OWN_SHAFT_WALL) * (q.y1 - q.y0 - OWN_SHAFT_WALL) - (r.x1 - r.x0 + OWN_SHAFT_WALL) * (r.y1 - r.y0 + OWN_SHAFT_WALL);
  // the door stays backed by full room depth: the shaft keeps a door width from every room the bath opens to
  // (a shaft in the corner beside the bath door left the door on the shaft, golden doorBacked G4, 03.11.2026)
  if (avoid.some((a) => gap(r, a) < OWN_SHAFT_DOOR_CLEAR)) return false;
  return Math.min(main.x1 - main.x0, main.y1 - main.y0) >= OWN_SHAFT_MIN_CLEAR[type] + OWN_SHAFT_WALL && (type !== 'BAD' || net >= OWN_SHAFT_BATH_MIN_NET);
}

/**
 * Seat of an own shaft in the single-rect wet room q without the floor context (library bench): flush at a wall of q
 * that is no facade (`facade(side)`), at either end, the room keeping ≥ 0,60 m beside it; `ownShaftFits` must hold and
 * the shaft must not overlap `blocked` (voids of the slot). The first seat in the order W, E, S, N / low end first, or null.
 */
export function ownShaftSeat(q: R, type: 'BAD' | 'WC', facade: (side: 'W' | 'E' | 'S' | 'N') => boolean, avoid: readonly R[], blocked: readonly R[] = []): R | null {
  const { across, along } = OWN_SHAFT;
  for (const side of ['W', 'E', 'S', 'N'] as const) {
    if (facade(side)) continue;
    const len = side === 'W' || side === 'E' ? q.y1 - q.y0 : q.x1 - q.x0;
    const depth = side === 'W' || side === 'E' ? q.x1 - q.x0 : q.y1 - q.y0;
    if (len < along || depth < across + 600) continue;
    for (const atLo of [true, false]) {
      let r: R;
      if (side === 'W' || side === 'E') {
        const y0 = atLo ? q.y0 : q.y1 - along;
        r = side === 'W' ? { x0: q.x0, y0, x1: q.x0 + across, y1: y0 + along } : { x0: q.x1 - across, y0, x1: q.x1, y1: y0 + along };
      } else {
        const x0 = atLo ? q.x0 : q.x1 - along;
        r = side === 'S' ? { x0, y0: q.y0, x1: x0 + along, y1: q.y0 + across } : { x0, y0: q.y1 - across, x1: x0 + along, y1: q.y1 };
      }
      if (blocked.some((b) => Math.min(b.x1, r.x1) - Math.max(b.x0, r.x0) > 0 && Math.min(b.y1, r.y1) - Math.max(b.y0, r.y0) > 0)) continue;
      if (ownShaftFits(q, r, type, avoid)) return r;
    }
  }
  return null;
}
