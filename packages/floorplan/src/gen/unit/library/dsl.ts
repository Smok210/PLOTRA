import type { AnchorTarget, GAxis, GRule, GuardSrc, RoomType, SizeSpec, SymbolId } from '@/model';

/** Small authoring helpers for grammar rules (plain data, see model.ts §8). */

export function room(lhs: SymbolId, type: RoomType, tag: string, why_de = 'Raumblatt', refs: string[] = []): GRule {
  return { id: `${lhs}:room`, lhs, rhs: { kind: 'room', type, tag }, refs, why_de };
}

export function split(
  lhs: SymbolId,
  axis: GAxis,
  order: 'fixed' | 'mirrorable',
  children: [SymbolId, SizeSpec][],
  why_de: string,
  refs: string[] = [],
  extra: { guard?: GuardSrc; cost?: number; id?: string } = {},
): GRule {
  const r: GRule = { id: extra.id ?? `${lhs}:split`, lhs, rhs: { kind: 'split', axis, order, children: children.map(([sym, size]) => ({ sym, size })) }, refs, why_de };
  if (extra.guard) r.guard = extra.guard;
  if (extra.cost !== undefined) r.cost = extra.cost;
  return r;
}

export function anchor(
  lhs: SymbolId,
  to: AnchorTarget,
  sym: SymbolId,
  w: SizeSpec,
  h: SizeSpec,
  rest: SymbolId[],
  why_de: string,
  refs: string[] = [],
  extra: { guard?: GuardSrc; cost?: number; id?: string } = {},
): GRule {
  const r: GRule = { id: extra.id ?? `${lhs}:anchor`, lhs, rhs: { kind: 'anchor', to, sym, w, h, rest }, refs, why_de };
  if (extra.guard) r.guard = extra.guard;
  if (extra.cost !== undefined) r.cost = extra.cost;
  return r;
}

export function choice(lhs: SymbolId, alts: [SymbolId, number][], why_de: string, refs: string[] = []): GRule {
  return { id: `${lhs}:choice`, lhs, rhs: { kind: 'choice', alts: alts.map(([sym, prior]) => ({ sym, prior })) }, refs, why_de };
}

export function voidRule(lhs: SymbolId): GRule {
  return { id: `${lhs}:void`, lhs, rhs: { kind: 'void' }, refs: [], why_de: 'Kerbe/Schacht' };
}

// ---------- typical size specs (metres) ----------
/**
 * RFC 017 (NUTZER 04.11.2026 „alle Loggien gleich tief“): one fixed loggia depth for every loggia pattern (the extent
 * perpendicular to the open facade, B-10 depth); min = max locks it against repair and polish (tree.ts lock), the
 * living room behind takes the rest. 2,25 m: reference depth p50 2,14 m (RFC 017 § 10), on the 125 mm grid.
 */
export const LOGGIA_DEPTH_M = 2.25;
export const LOGGIA_DEPTH_FIXED: SizeSpec = { min: LOGGIA_DEPTH_M, pref: LOGGIA_DEPTH_M, max: LOGGIA_DEPTH_M };

export const S = {
  rest: (min = 0): SizeSpec => ({ min, rest: true }),
  wohnen: (): SizeSpec => ({ min: 3.125, pref: 4.375, grow: 2 }),
  kueche: (): SizeSpec => ({ min: 2.0, pref: 2.8, max: 3.8 }),
  kuecheEssen: (): SizeSpec => ({ min: 2.625, pref: 3.375, max: 4.625 }),
  essen: (): SizeSpec => ({ min: 2.4, pref: 3.0, max: 3.8 }),
  schlafen: (): SizeSpec => ({ min: 2.875, pref: 3.625, grow: 1 }),
  zimmer: (): SizeSpec => ({ min: 2.5, pref: 3.0, grow: 1 }),
  diele: (): SizeSpec => ({ min: 1.625, pref: 2.0, max: 3.25 }),
  flur: (): SizeSpec => ({ min: 1.125, pref: 1.25, max: 1.625 }),
  bad: (): SizeSpec => ({ min: 1.875, pref: 2.375, max: 3.25 }),
  wc: (): SizeSpec => ({ min: 1.375, pref: 1.5, max: 2.0 }),
  abstell: (): SizeSpec => ({ min: 0.75, pref: 1.25, max: 2.25 }),
  dayBand: (): SizeSpec => ({ min: 3.6, pref: 4.8, max: 6.4 }),
  midBand: (): SizeSpec => ({ min: 1.6, pref: 2.4, max: 3.4 }),
  nightBand: (): SizeSpec => ({ min: 3.4, rest: true }),
  habBand: (): SizeSpec => ({ min: 3.6, pref: 5.0, max: 6.8 }),
  backBand: (): SizeSpec => ({ min: 1.6, rest: true }),
};

/**
 * Circulation zone with the Diele at the entry and wet/storage rooms that all touch it:
 *  - 'hub'  : Diele anchored at the entry across the zone depth, one room on each side (exactly 2 rooms);
 *  - 'stack': Diele (rest) and the rooms stacked in one column next to it (depth sizes `stack`);
 *  - 'row'  : for a single room: Diele (rest) and the room side by side.
 */
export function circZone(lhs: SymbolId, d: SymbolId, rooms: { sym: SymbolId; along: SizeSpec; stack: SizeSpec }[], why_de: string): GRule[] {
  const out: GRule[] = [];
  if (rooms.length === 1) {
    const r0 = rooms[0] as { sym: SymbolId; along: SizeSpec };
    out.push(split(lhs, 'along', 'mirrorable', [[d, S.rest(1.4)], [r0.sym, r0.along]], why_de, ['C-H1'], { id: `${lhs}:row` }));
    return out;
  }
  if (rooms.length === 2) {
    const a = rooms[0] as { sym: SymbolId };
    const b = rooms[1] as { sym: SymbolId };
    out.push(anchor(lhs, 'entry', d, { min: 1.4, pref: 1.8, max: 2.8 }, S.rest(0), [`${lhs}_L0`, `${lhs}_L1`], `${why_de} (Diele am Eingang, beidseitig erschlossen)`, ['C-H1', 'D-01'], { id: `${lhs}:hub` }));
    out.push(choice(`${lhs}_L0`, [[a.sym, 0], [b.sym, 0]], 'Raum links/rechts der Diele'));
    out.push(choice(`${lhs}_L1`, [[b.sym, 0], [a.sym, 0]], 'Raum links/rechts der Diele'));
  }
  out.push(
    split(lhs, 'along', 'mirrorable', [[d, S.rest(1.4)], [`${lhs}_ST`, { min: 1.2, pref: 2.2, max: 3.2 }]], `${why_de} (Nassräume gestapelt an der Diele)`, ['C-H1', 'C-H8'], { id: `${lhs}:stack` }),
    split(`${lhs}_ST`, 'across', 'mirrorable', rooms.map((r, i) => [r.sym, i === rooms.length - 1 ? { ...r.stack, rest: true } : r.stack] as [SymbolId, SizeSpec]), 'Stapel an der Diele', ['C-H8']),
  );
  return out;
}

export const STACK = {
  bad: { min: 1.9, pref: 2.2, max: 3.0 } as SizeSpec,
  wc: { min: 1.3, pref: 1.5, max: 2.0 } as SizeSpec,
  abstell: { min: 0.8, pref: 1.0, max: 1.8 } as SizeSpec,
};
