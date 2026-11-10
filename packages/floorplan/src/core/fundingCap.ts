/**
 * Funding cap lookup (m² WoFlV) shared by gen/floor (target bands), score (s_band) and rules (FOE-FLAECHE), so that
 * the three never disagree. Order:
 *  1. byRoomsPersons (BY WFB 2023 Nr. 12: area fixed by PERSONS, "mehr Zimmer zulässig"): entries for the person
 *     count – the one with the largest room count ≤ rooms, else the one with the fewest rooms; above the largest
 *     person count of the table: that row + perExtraPerson per additional person;
 *  2. byPersons (SN FRL gMW), extrapolated with perExtraPerson above the largest entry;
 *  3. byRooms.
 * null only if no table yields a value (never while a person-based cap exists).
 */
import type { FundingCaps } from '@/model';

/**
 * FundingCaps plus fields the profile transform attaches at runtime (review round 2; model change proposed in
 * design/rfc/009-fixer-r2-profile-supplements.md). The cap tables already contain the wheelchair bonus when set.
 */
export interface FundingCapsExt extends FundingCaps {
  /** m² added to every cap entry for R-WE (BY WFB 2023 wheelchairBonus; SN cc as assumption) */
  wheelchairBonus?: number;
  /** true if the bonus is an own assumption (SN FRL gMW Nr. 2 cc „im erforderlichen Umfang“) */
  wheelchairBonusAssumed?: boolean;
  /** SN FRL gMW: Gebietskulisse (municipalities eligible for the funding) */
  eligibleMunicipalities?: string[];
  /** BY WFB 2023: every new unit barrier-free (DIN 18040-2) */
  barrierFreeAllUnitsNewBuild?: boolean;
}

function rpEntries(caps: FundingCaps): { r: number; p: number; cap: number }[] {
  return Object.keys(caps.byRoomsPersons).sort().flatMap((k) => {
    const [r, p] = k.split('-').map(Number);
    const cap = caps.byRoomsPersons[k];
    return Number.isFinite(r) && Number.isFinite(p) && typeof cap === 'number' ? [{ r: r as number, p: p as number, cap }] : [];
  });
}

function rowFor(entries: { r: number; cap: number }[], rooms: number): number | null {
  if (!entries.length) return null;
  const le = entries.filter((e) => e.r <= rooms).sort((a, b) => b.r - a.r || b.cap - a.cap);
  if (le[0]) return le[0].cap;
  return [...entries].sort((a, b) => a.r - b.r || a.cap - b.cap)[0]?.cap ?? null;
}

export function fundingCap(caps: FundingCaps | null | undefined, rooms: number, persons: number): number | null {
  if (!caps) return null;
  const exact = caps.byRoomsPersons[`${rooms}-${persons}`];
  if (typeof exact === 'number') return exact;
  const rp = rpEntries(caps);
  if (rp.length) {
    const same = rowFor(rp.filter((e) => e.p === persons), rooms);
    if (same !== null) return same;
    const maxP = Math.max(...rp.map((e) => e.p));
    if (persons > maxP) {
      const base = rowFor(rp.filter((e) => e.p === maxP), rooms);
      if (base !== null) return base + caps.perExtraPerson * (persons - maxP);
    }
    // persons below/between table rows: next larger person count (conservative upper bound of the table)
    const larger = rp.filter((e) => e.p > persons).map((e) => e.p).sort((a, b) => a - b)[0];
    if (larger !== undefined) {
      const v = rowFor(rp.filter((e) => e.p === larger), rooms);
      if (v !== null) return v;
    }
  }
  const bp = caps.byPersons[String(persons)];
  if (typeof bp === 'number') return bp;
  const keys = Object.keys(caps.byPersons).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const top = keys[keys.length - 1];
  if (top !== undefined && persons > top) return (caps.byPersons[String(top)] as number) + caps.perExtraPerson * (persons - top);
  const br = caps.byRooms[String(rooms)];
  if (typeof br === 'number') return br;
  return null;
}
