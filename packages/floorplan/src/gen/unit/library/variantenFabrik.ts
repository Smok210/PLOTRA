import type { GRule, RoomType, UnitPattern } from '@/model';
import variantenJson from './varianten.json';

/**
 * Variantenfabrik der Standardbibliothek (Nutzer 05.12.2026: „statt 62 mehrere Hundert Grundrisse“).
 *
 * Each hand pattern is a guillotine grammar. Its splits fix the order of their children (e.g. Bad | Abstellraum,
 * Zimmer | Schlafen, Diele | Bad; a 'mirrorable' split allows the reversed order as well). The factory derives new
 * floor plans of the same typology by changing that order:
 *  - 'r<i>': children of the i-th rule, a fixed split, reversed (Raumfolge gespiegelt),
 *  - 's<i>.<j>': children j and j+1 of the i-th rule, a split of ≥ 3 children, swapped,
 *  - combinations of two such moves on different splits ('r2+s5.0').
 * Tags, contract and door intents stay those of the parent pattern – the variant binds to the same certified
 * template instance; the derivation checks whether the new order still meets the contract (doors, shaft, daylight,
 * room sizes). Variants are tried after their parent (prior + VARIANT_PRIOR) so that the shared work budget of a slot
 * reaches the hand patterns first.
 *
 * Which moves enter the library is decided offline on the derivability bench (variantenFabrik.build.test.ts,
 * `VARIANTEN_BUILD=1`): a variant is kept when it derives in at least one bench or corpus context and its layouts differ from
 * those of its parent and of the variants kept before it. The result is committed as varianten.json (parent id →
 * move codes); this module only rebuilds the kept variants from those codes (pure, no generator at load time).
 */

/** Prior offset of a variant behind its parent (patterns are tried in ascending prior). */
export const VARIANT_PRIOR = 0.5;

/** One move of the factory: reverse a fixed split or swap two neighbouring children. */
export type Move = { kind: 'r'; rule: number } | { kind: 's'; rule: number; at: number };

export function moveCode(m: Move): string {
  return m.kind === 'r' ? `r${m.rule}` : `s${m.rule}.${m.at}`;
}

export function parseCode(code: string): Move[] {
  return code.split('+').map((c) => {
    const r = /^r(\d+)$/.exec(c);
    if (r) return { kind: 'r', rule: Number(r[1]) } as Move;
    const s = /^s(\d+)\.(\d+)$/.exec(c);
    if (s) return { kind: 's', rule: Number(s[1]), at: Number(s[2]) } as Move;
    throw new Error(`Variantenfabrik: unbekannter Zug ${c}`);
  });
}

/** All single moves of a pattern (reversal of each fixed split, neighbour swaps in fixed or mirrorable splits of ≥ 3 children). */
export function singleMoves(p: UnitPattern): Move[] {
  const out: Move[] = [];
  p.rules.forEach((rule, i) => {
    const r = rule.rhs;
    if (r.kind !== 'split' || r.children.length < 2) return;
    // a mirrorable split already tries the reversed order – only its neighbour swaps are new
    if (r.order === 'fixed') out.push({ kind: 'r', rule: i });
    if (r.children.length >= 3) for (let j = 0; j + 1 < r.children.length; j++) out.push({ kind: 's', rule: i, at: j });
  });
  return out;
}

const ROOM_DE: Record<RoomType, string> = {
  WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', KOCHNISCHE: 'Kochnische',
  SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer', SCHALTZIMMER: 'Schaltzimmer', DIELE: 'Diele', FLUR: 'Flur',
  BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstellraum', FREISITZ: 'Loggia', SCHACHT: 'Schacht',
};

/** German name of the part a symbol expands to (its rooms, at most three, e.g. „Bad/Abstellraum“; „Kerbe“ for the notch). */
function partName(p: UnitPattern, sym: string, seen = new Set<string>()): string[] {
  if (seen.has(sym)) return [];
  seen.add(sym);
  const names: string[] = [];
  for (const r of p.rules.filter((x) => x.lhs === sym)) {
    const rhs = r.rhs;
    if (rhs.kind === 'room') names.push(ROOM_DE[rhs.type]);
    else if (rhs.kind === 'void') names.push('Kerbe');
    else if (rhs.kind === 'split') for (const c of rhs.children) names.push(...partName(p, c.sym, seen));
    else if (rhs.kind === 'anchor') for (const s of [rhs.sym, ...rhs.rest]) names.push(...partName(p, s, seen));
    else if (rhs.kind === 'choice') names.push(...partName(p, rhs.alts[0]!.sym, seen));
    if (names.length) break; // first alternative rule of a symbol names it
  }
  return [...new Set(names)];
}

function nameOf(p: UnitPattern, sym: string): string {
  const n = partName(p, sym);
  return n.length > 3 ? `${n.slice(0, 3).join('/')} …` : n.join('/') || sym;
}

/** German description of one move on the parent pattern („Bad/Abstellraum und Diele getauscht“). */
function describe(p: UnitPattern, m: Move): string {
  const r = p.rules[m.rule]!.rhs as Extract<GRule['rhs'], { kind: 'split' }>;
  if (m.kind === 'r') return r.children.length === 2
    ? `${nameOf(p, r.children[0]!.sym)} und ${nameOf(p, r.children[1]!.sym)} getauscht`
    : `Folge ${r.children.map((c) => nameOf(p, c.sym)).join(' | ')} umgekehrt`;
  return `${nameOf(p, r.children[m.at]!.sym)} und ${nameOf(p, r.children[m.at + 1]!.sym)} getauscht`;
}

/** The variant of `p` for a move code (rules copied, the children of the moved splits reordered). */
export function buildVariant(p: UnitPattern, code: string): UnitPattern {
  const moves = parseCode(code);
  const rules = p.rules.map((r) => ({ ...r }));
  for (const m of moves) {
    const r = rules[m.rule];
    if (!r || r.rhs.kind !== 'split' || (m.kind === 'r' && r.rhs.order !== 'fixed')) throw new Error(`Variantenfabrik: ${p.id} ${code} trifft keine passende Teilung`);
    const ch = [...r.rhs.children];
    if (m.kind === 'r') ch.reverse();
    else {
      if (m.at + 1 >= ch.length) throw new Error(`Variantenfabrik: ${p.id} ${code} außerhalb der Teilung`);
      [ch[m.at], ch[m.at + 1]] = [ch[m.at + 1]!, ch[m.at]!];
    }
    rules[m.rule] = { ...r, rhs: { ...r.rhs, children: ch }, why_de: `${r.why_de} – Variante: Reihenfolge geändert` };
  }
  const what = moves.map((m) => describe(p, m)).join('; ');
  return {
    ...p,
    id: variantId(p.id, code),
    label_de: `${p.label_de} – Variante: ${what}`,
    rules,
    prior: p.prior + VARIANT_PRIOR,
    source_de: `${p.source_de} · Variantenfabrik (${code}): ${what}`,
  };
}

/** Variant id: parent id, '-V', the move code with '+' → '_' and '.' → 'x' (ids stay [A-Za-z0-9_-]). */
export function variantId(parentId: string, code: string): string {
  return `${parentId}-V${code.replace(/\+/g, '_').replace(/\./g, 'x')}`;
}

/** Kept variants of the committed bench run (varianten.json), for the parents present in `base`. */
export function factoryVariants(base: readonly UnitPattern[]): UnitPattern[] {
  const kept = (variantenJson as { variants: Record<string, string[]> }).variants;
  const out: UnitPattern[] = [];
  for (const p of base) for (const code of kept[p.id] ?? []) out.push(buildVariant(p, code));
  return out;
}
