import type { RoomType } from '@/model';

/**
 * Tag convention of gen/unit (pattern contracts, GENERIC, RoomRect.tag):
 *  - tags are template node ids of rules.json unitTemplates ('d', 'fl', 'w', 'e', 'k', 's', 'z1', 'b', 'wc', 'a', 'f') and the
 *    extension nodes of graph/expand ('hwr', 'b2' en suite, 'ak' Ankleide – RFC 011/021);
 *  - merged nodes (mayMergeWith / inside) are written as their member ids joined by '+' in chain order
 *    Küche – Essen – Wohnen ('k+e', 'e+w', 'k+e+w'; 1Zi: Kochnische inside Wohnen = 'k+w') – identical to
 *    graph/expand (A3), so that contracts bind (graph/contract);
 *  - the type of a merged node: k+e → KUECHE, e+w → WOHNEN, k+e+w → WOHNKUECHE, k+w → WOHNEN.
 * Patterns MUST use this convention (checked by the library test); GENERIC uses the instance node types directly.
 */
const SINGLE: Readonly<Record<string, RoomType>> = {
  d: 'DIELE',
  fl: 'FLUR',
  w: 'WOHNEN',
  e: 'ESSEN',
  k: 'KUECHE',
  s: 'SCHLAFEN',
  b: 'BAD',
  b2: 'BAD',
  wc: 'WC',
  a: 'ABSTELL',
  hwr: 'ABSTELL',
  /** RFC 021: Ankleide extension node (ABSTELL with a door from the bedroom) */
  ak: 'ABSTELL',
  f: 'FREISITZ',
};

/** Room type of a tag by the convention above; null for unknown tags. */
export function typeOfTag(tag: string): RoomType | null {
  if (tag.includes('+')) {
    const parts = new Set(tag.split('+'));
    if (parts.has('k') && parts.has('e') && parts.has('w')) return 'WOHNKUECHE';
    if (parts.has('k') && parts.has('e')) return 'KUECHE';
    if (parts.has('w')) return 'WOHNEN';
    return null;
  }
  if (/^z\d+$/.test(tag)) return 'ZIMMER';
  if (/^sz\d*$/.test(tag)) return 'SCHALTZIMMER';
  return SINGLE[tag] ?? null;
}

/** Member template ids of a (possibly merged) tag. */
export function membersOfTag(tag: string): string[] {
  return tag.split('+');
}

export const NIGHT_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
export const DAY_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE']);
export const CIRC_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR']);
export const WET_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['BAD', 'WC']);
/** Rooms realised outside the slot rectangle (detailing): never a leaf of the guillotine tree. */
export const NON_LEAF_TYPES: ReadonlySet<RoomType> = new Set<RoomType>(['FREISITZ', 'SCHACHT']);

/** Living-type room (C-S9: wants the best facade). */
export function isLiving(t: RoomType): boolean {
  return t === 'WOHNEN' || t === 'WOHNKUECHE';
}

/** Kitchen function present (needs a kitchen run / sink near a shaft). */
export function hasKitchen(tag: string, t: RoomType): boolean {
  return t === 'KUECHE' || t === 'WOHNKUECHE' || t === 'KOCHNISCHE' || membersOfTag(tag).includes('k');
}
