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
