import type { DoorIntent, GRule, RoomType, RulesJson, UnitPattern, UnitTypeKey } from '@/model';
import rulesData from '@/data/rules.json';
import { KITCHEN_ALONG } from '../kitchen';
import { S, choice, room, split } from './dsl';

/**
 * Küchenvarianten der Muster (RFC 011, D4): every pattern with a kitchen merged into Essen ('k+e', leaf KE beside
 * Wohnen W) or into Wohnen ('k+e+w', leaf WK) gets two variants with the kitchen as a room of its own ('k', KUECHE)
 * beside Wohnen/Essen ('e+w'):
 *  - '-kn' Küchennische (Wohnküche, abtrennbar): open edge k–e+w; gen/detail closes the shared wall down to an
 *    opening of ≤ kitchenModes.bay.maxOpening (wall stubs), so the bay could later take a wall with a door;
 *  - '-kg' geschlossene Küche: door k–e+w (closed kitchen reached from Wohnen/Essen, 25 % of the Swiss closed
 *    kitchens, research/derived/priors.json kitchen.closedDoorTo).
 * Swiss reference (SD v3, CC BY 4.0 Archilyse AG, BERICHT-priors §14.4): the kitchen sits at the facade beside the
 * dining zone, own window, kitchen run along its long wall (module length), width ≈ 2,2–2,4 m (KITCHEN_ALONG).
 * The variants bind to the certified instances 'k|e+w' of graph/expand (open or door edge k–e+w); no new
 * template, no new tag. Own designs derived from the rule set – no copied plans.
 */

type Kind = 'bay' | 'closed';
const SUFFIX: Record<Kind, string> = { bay: 'kn', closed: 'kg' };
const LABEL: Record<Kind, string> = { bay: 'abtrennbare Küchennische neben Essen (D4)', closed: 'geschlossene Küche mit Tür zum Wohnen/Essen (D4)' };

const roomOf = (r: GRule) => (r.rhs.kind === 'room' ? r.rhs : null);
const TEMPLATES = (rulesData as unknown as RulesJson).unitTemplates;

/** 'e' may merge with 'w' in the template (rules.json unitTemplates; not in 5 Zi, where Essen is a room of its own). */
function essenMergesWohnen(t: UnitTypeKey): boolean {
  return TEMPLATES[t]?.accessGraph.nodes.some((n) => n.id === 'e' && n.mayMergeWith === 'w') ?? false;
}

/** Contract with the kitchen as its own node 'k' beside 'e+w' (tags renamed, k–e+w edge open or door). */
function contractVariant(c: UnitPattern['contract'], merged: 'k+e' | 'k+e+w', kind: Kind): UnitPattern['contract'] {
  const edge: DoorIntent = { a: 'k', b: 'e+w', kind: kind === 'bay' ? 'open' : 'door' };
  // k+e|w: 'k+e' → 'k', 'w' → 'e+w'; k+e+w: the Wohnküche becomes 'e+w' (the kitchen node 'k' is added)
  const ren = (t: string): string => (merged === 'k+e' ? (t === 'k+e' ? 'k' : t === 'w' ? 'e+w' : t) : t === 'k+e+w' ? 'e+w' : t);
  const tags: { tag: string; type: RoomType }[] = [];
  for (const t of c.tags) {
    if (t.tag === 'k+e+w') tags.push({ tag: 'e+w', type: 'WOHNEN' }, { tag: 'k', type: 'KUECHE' });
    else tags.push({ tag: ren(t.tag), type: t.tag === 'w' ? 'WOHNEN' : t.type });
  }
  const intents: DoorIntent[] = [];
  for (const i of c.intents) {
    const a = ren(i.a);
    const b = i.b === 'EXT' || i.b === 'SHAFT' ? i.b : ren(String(i.b));
    // the former open edge k+e–w is the kitchen edge
    if ((a === 'k' && b === 'e+w') || (a === 'e+w' && b === 'k')) continue;
    // the kitchen (sink) keeps the shaft adjacency of the merged room
    intents.push(i.kind === 'adjShaft' && i.a === merged ? { ...i, a: 'k' } : { ...i, a, b });
  }
  intents.push(edge);
  return { template: c.template, tags, intents };
}

/**
 * Kitchen column of a variant (symbol `sym` = the column in the day band, KITCHEN_ALONG wide):
 *  - 'A' (preferred): the kitchen at the facade, 2,75–4,25 m deep (SD v3: closed kitchens p50 3,1–3,9 × 2,1–2,5 m,
 *    open bays 3,3–3,6 × 2,2–2,4 m), the rest of the column behind it joins Wohnen/Essen ('e+w', L-shaped – the
 *    Essplatz/Durchgangszone in front of the kitchen);
 *  - 'F': the kitchen over the whole band depth (shallow bands).
 */
function kitchenColumn(sym: string, kind: Kind): GRule[] {
  const why = kind === 'bay' ? 'Küchennische an der Fassade, offen zum Essen (abtrennbar, D4)' : 'Küche an der Fassade mit Tür zum Wohnen/Essen (D4)';
  return [
    choice(sym, [[`${sym}A`, 0], [`${sym}F`, 0.05]], 'Küche an der Fassade mit Essplatzzone dahinter oder über die Bandtiefe'),
    split(`${sym}A`, 'across', 'fixed', [[`${sym}K`, { min: 2.75, pref: 3.5, max: 4.25 }], [`${sym}R`, S.rest(1.25)]], 'Küche an der Fassade, Essplatz-/Durchgangszone dahinter (Schweizer Referenz, D4)', ['D-07']),
    // one kitchen leaf for both alternatives (a second 'k' leaf would make the kitchen a "piece" without room checks)
    split(`${sym}F`, 'across', 'fixed', [[`${sym}K`, S.rest(0)]], 'Küche über die Bandtiefe', ['D-07']),
    room(`${sym}K`, 'KUECHE', 'k', why, ['D-07']),
    room(`${sym}R`, 'WOHNEN', 'e+w', 'Wohnen/Essen: Zone hinter der Küche (L-förmig)', ['C-S9']),
  ];
}

/**
 * Kitchen variant of a pattern, or null if the pattern has no merged kitchen leaf that can be split (the kitchen of
 * a full-depth day stripe – Z2-3Zi-DURCH – would become a 13-m² room: no variant).
 */
export function kitchenVariant(p: UnitPattern, kind: Kind): UnitPattern | null {
  const ke = p.rules.find((r) => roomOf(r)?.tag === 'k+e');
  const wk = p.rules.find((r) => roomOf(r)?.tag === 'k+e+w');
  if ((!ke && !wk) || !essenMergesWohnen(p.contract.template)) return null;
  const merged = ke ? 'k+e' : 'k+e+w';
  const rules: GRule[] = [];
  if (ke) {
    const keSym = ke.lhs;
    const wRule = p.rules.find((r) => roomOf(r)?.tag === 'w');
    if (!wRule) return null;
    // the kitchen leaf must sit in 'along' splits next to Wohnen (day band), never across a full-depth stripe
    if (p.rules.some((r) => r.rhs.kind === 'split' && r.rhs.axis === 'across' && r.rhs.children.some((c) => c.sym === keSym))) return null;
    for (const r of p.rules) {
      if (r === ke) rules.push(...kitchenColumn(keSym, kind));
      else if (r === wRule) rules.push(room(r.lhs, 'WOHNEN', 'e+w', 'Wohnen/Essen an der Tagseite (C-S9)', ['C-S9']));
      else if (r.rhs.kind === 'split' && r.rhs.children.some((c) => c.sym === keSym)) {
        rules.push({ ...r, rhs: { ...r.rhs, children: r.rhs.children.map((c) => (c.sym === keSym ? { sym: c.sym, size: { ...KITCHEN_ALONG } } : c)) } });
      } else rules.push(r);
    }
  } else if (wk) {
    const s = wk.lhs;
    for (const r of p.rules) {
      // a second Wohnküche leaf (Wohnküche zum Giebel hin tiefer, Z3-3Zi-ENDE-a) becomes part of Wohnen/Essen
      if (r !== wk && roomOf(r)?.tag === 'k+e+w') {
        rules.push(room(r.lhs, 'WOHNEN', 'e+w', 'Wohnen/Essen (Teil des Wohnraums)', ['C-S9']));
        continue;
      }
      if (r !== wk) {
        rules.push(r);
        continue;
      }
      rules.push(
        split(s, 'along', 'mirrorable', [[`${s}W`, S.rest(3.125)], [`${s}K`, { ...KITCHEN_ALONG }]], kind === 'bay'
          ? 'Wohnküche mit abtrennbarer Küchennische an der Fassade (D4, Schweizer Referenz)'
          : 'Wohnen/Essen und geschlossene Küche an der Fassade (D4)', ['C-S9', 'D-07']),
        room(`${s}W`, 'WOHNEN', 'e+w', 'Wohnen/Essen (C-S9)', ['C-S9']),
        ...kitchenColumn(`${s}K`, kind),
      );
    }
  }
  return {
    ...p,
    id: `${p.id}-${SUFFIX[kind]}`,
    label_de: `${p.label_de}; ${LABEL[kind]}`,
    rules,
    contract: contractVariant(p.contract, merged, kind),
    refs: [...p.refs, 'D-07'].filter((x, i, a) => a.indexOf(x) === i),
    source_de: `${p.source_de ?? 'BKG-H Entwurfsmuster'}; Küchenvariante nach Büroentscheidung D4 (RFC 011)`,
  };
}

/**
 * Patterns whose front band has no room for an extra kitchen column in any reference slot (library test
 * 'Ableitbarkeit'): LG-3Zi-a (Wohnküche + two bedrooms along a 9-m gallery front) and PH-3Zi-ECK-a (corner Wohnküche
 * beside two bedrooms) and PH-4Zi-ECK-b (Wohnküche at the side facade: the 'along' kitchen column would lose the
 * window). Their units get the kitchen of their own from the zone search / GENERIC. TODO(D4): Laubengang
 * pattern with the kitchen at the gallery (Swiss Laubengang type) and a corner pattern with the bay at the corner.
 */
// EK-3Zi-L_INNEN-a (Nutzer 18.12.2026: „Wohnküche immer so groß wie möglich“, „Küche und Wohnen zusammenlegen“): eine Wohnküche über die
// ganze Tiefe, keine eigene Küche
// EK-3Zi-SPALTE-a: the Wohnküche is the distributor of the Wohnflur variant (RFC 018 §4.6) – a kitchen of its own would cut it
const NO_VARIANT: ReadonlySet<string> = new Set(['LG-3Zi-a', 'PH-3Zi-ECK-a', 'PH-4Zi-ECK-b', 'EK-3Zi-SPALTE-a', 'EK-3Zi-MITTE-a', 'EK-2Zi-SUED-a', 'EK-3Zi-STREIFEN-a', 'EK-3Zi-MITTE-b', 'Z2-3Zi-KERBE-a', 'Z2-3Zi-KERBE-b', 'Z2-3Zi-KERBE-c', 'Z2-3Zi-KERBE-d', 'Z3-4Zi-ENDE-a-LO', 'Z2-5Zi-ENDE-c-LO', 'Z2-3Zi-DURCH-a-LO', 'Z3-2Zi-MITTE-a-LO', 'LG-2Zi-TIEF-a', 'LG-2Zi-TIEF-a-LO', 'LG-4Zi-TIEF-ENDE-a', 'Z2-2Zi-STREIFEN_TIEF-a', 'Z3-3Zi-FLACH-e', 'EK-3Zi-L_INNEN-a', 'EK-3Zi-L_STAFFEL-a']);

/** Both kitchen variants of every pattern that has one. */
export function kitchenVariants(lib: readonly UnitPattern[]): UnitPattern[] {
  const out: UnitPattern[] = [];
  for (const p of lib) for (const k of ['bay', 'closed'] as const) {
    if (NO_VARIANT.has(p.id)) continue;
    const v = kitchenVariant(p, k);
    if (v) out.push(v);
  }
  return out;
}
