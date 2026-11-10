/**
 * Küchenmodus (RFC 011, Büroentscheidung D4) in gen/unit. Owner: A5.
 *
 * The certified instances of the 2–5 Zi templates already contain every kitchen alternative (graph/expand: k
 * merged into e/w or its own node, edge k–e `open|door`, optional door d–k). gen/unit classifies each instance and
 * each pattern contract by its kitchen kind and filters / ranks them by `ProjectOptions.kitchenMode`:
 *
 *  - 'closed'         own KUECHE node ('k'), every edge to Essen/Wohnen is a door (geschlossene Küche);
 *  - 'bay'            own KUECHE node ('k') with an OPEN edge to Essen/Wohnen – the separable kitchen bay of a
 *                     Wohnküche (Swiss reference: bay beside Essen, own window, opening 1,20–2,50 m that could later
 *                     take a wall with a (sliding) door; gen/detail builds the wall stubs, see detail/walls.ts);
 *  - 'kitchenDining'  Küche + Essen merged ('k+e', type KUECHE) open to Wohnen (Essküche);
 *  - 'livingKitchen'  kitchen merged with Wohnen ('k+e+w', 'k+w'; WOHNKUECHE) – no bay geometry (Room.bays) yet;
 *  - 'none'           no kitchen node (cannot happen for valid templates).
 *
 * Filter (hard, as graph/expand `ExpandOptions.kitchenMode` would do): 'geschlossen' ⇒ only 'closed';
 * 'wohnkueche' ⇒ only 'bay' (a merged kitchen without bay geometry fails EV-KUECHE-ZONE); 'auto' ⇒ all, but closed
 * kitchens and separable bays rank first and the selection keeps both kinds (the variant ranking decides).
 * Units below `kitchenModes.kochnischeFromRoomsBelow` (1 Zi, Kochnische im Wohnraum) are never filtered.
 *
 * The KUECHE node is never merged in 'closed'/'bay', so the report, the score (EV-KUECHE-*, s_furn) and the realism
 * benchmark (KUECHE areas of closed kitchens against SD v3) see it as a room of its own.
 */
import type { DoorIntent, KitchenMode, ProfileView, RoomType, UnitPattern } from '@/model';
import { membersOfTag } from './engine/tags';

export type KitchenKind = 'closed' | 'bay' | 'kitchenDining' | 'livingKitchen' | 'none';

/** Day rooms a kitchen opens to (separation line of the bay). */
const DAY_PARTNER: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE']);

/** rules.json kitchenModes.kochnischeFromRoomsBelow (fallback 2: only 1 Zi has a Kochnische). */
export function kochnischeBelow(P: ProfileView | null): number {
  return P?.tryGet('design.kitchen')?.kochnischeFromRoomsBelow ?? 2;
}

interface KNode { id: string; type: string }
interface KEdge { a: string; b: string; kind: string }

/** Kitchen kind of a graph given as nodes (id, type) and access edges (kind 'door' | 'open' | …). */
export function kitchenKindOf(nodes: readonly KNode[], edges: readonly KEdge[]): KitchenKind {
  const k = nodes.find((n) => membersOfTag(n.id).includes('k'));
  if (!k) return 'none';
  const m = membersOfTag(k.id);
  if (m.length > 1) return m.includes('w') || k.type === 'WOHNKUECHE' || k.type === 'WOHNEN' ? 'livingKitchen' : 'kitchenDining';
  const typeOf = new Map(nodes.map((n) => [n.id, n.type]));
  const day = edges.filter((e) => (e.a === k.id || e.b === k.id) && DAY_PARTNER.has(typeOf.get(e.a === k.id ? e.b : e.a) ?? ''));
  return day.some((e) => e.kind === 'open') ? 'bay' : 'closed';
}

/** Kitchen kind of a pattern contract (tags + intents). */
export function contractKitchenKind(c: UnitPattern['contract']): KitchenKind {
  const edges = c.intents
    .filter((i: DoorIntent) => i.kind === 'door' || i.kind === 'open')
    .map((i) => ({ a: i.a, b: String(i.b), kind: i.kind }));
  return kitchenKindOf(c.tags.map((t) => ({ id: t.tag, type: t.type as RoomType })), edges);
}

/** true if the kitchen kind is allowed in this mode (hard filter, RFC 011 §2.3). */
export function kitchenAccepts(mode: KitchenMode, kind: KitchenKind, zimmer: number, below = 2): boolean {
  if (zimmer < below || kind === 'none') return true;
  if (mode === 'geschlossen') return kind === 'closed';
  if (mode === 'wohnkueche') return kind === 'bay';
  return true;
}

/**
 * Preference rank inside the accepted kinds (lower = earlier). 'auto': closed kitchen and separable bay first
 * (D4 – the kitchen stays a room or a separable zone), then Essküche, then the Wohnküche without bay geometry.
 */
export function kitchenRank(mode: KitchenMode, kind: KitchenKind, zimmer: number, below = 2): number {
  if (zimmer < below || mode !== 'auto') return 0;
  return kind === 'livingKitchen' ? 2 : kind === 'kitchenDining' ? 1 : 0;
}

/** Kinds the 'auto' selection tries to keep side by side (one derivation of each, if any is feasible). */
export const AUTO_KINDS: readonly KitchenKind[] = ['bay', 'closed'];

/**
 * Picks up to n items, first the best item of each wanted kind (in the order of `kinds`, only kinds present), then the
 * rest in the given order. `items` must be sorted best first; the result keeps that order.
 */
export function diverseByKind<T>(items: readonly T[], n: number, kindOf: (t: T) => KitchenKind, kinds: readonly KitchenKind[]): T[] {
  const chosen = new Set<number>();
  for (const k of kinds) {
    if (chosen.size >= n) break;
    const i = items.findIndex((x, j) => !chosen.has(j) && kindOf(x) === k);
    if (i >= 0) chosen.add(i);
  }
  for (let i = 0; i < items.length && chosen.size < n; i++) chosen.add(i);
  return [...chosen].sort((a, b) => a - b).map((i) => items[i] as T);
}

/**
 * Size of a kitchen in its own room (axis width across the band, m) – SD v3 kitchen priors (research/derived/
 * priors.json `kitchen`, CC BY 4.0 Archilyse AG): closed kitchens p50 short side 2,26–2,49 m (2–5 Zi), open bays
 * 2,19–2,43 m; KUECHE.minWidth 1,80 m (+ one inner wall). [FAKT Messung / ANNAHME Übertragung]
 */
export const KITCHEN_ALONG = { min: 2.0, pref: 2.375, max: 2.875 } as const;
