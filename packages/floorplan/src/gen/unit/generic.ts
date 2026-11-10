import type { CertifiedInstance, DoorIntent, GenBudget, GRule, ProfileView, ProjectOptions, Rejection, RoomType, SizeSpec, SlotContext, SymbolId, UnitDerivation, UnitPattern } from '@/model';
import { aggregateRejections, rejection, type Rng } from '@/core';
import { newRunEnv, runPattern, selectAndPolish } from './engine/derive';
import { frameOf, type FCtx } from './engine/frame';
import { unitParams } from './engine/params';
import { CIRC_TYPES, DAY_TYPES, NIGHT_TYPES, NON_LEAF_TYPES, isLiving } from './engine/tags';
import { S, anchor, choice, room, split } from './library/dsl';
import { KITCHEN_ALONG } from './kitchen';

interface GNode {
  id: string;
  type: RoomType;
}

interface Groups {
  day: GNode[];
  night: GNode[];
  circ: GNode[];
  serv: GNode[];
  all: GNode[];
}

const SERV_RANK: Partial<Record<RoomType, number>> = { BAD: 0, WC: 1, ABSTELL: 2 };

/** Groups the instance nodes into day chain (open-edge path order), night, circulation, service. */
export function groupInstance(inst: CertifiedInstance): Groups {
  const nodes: GNode[] = inst.nodes.filter((n) => n.type !== 'EXT' && !NON_LEAF_TYPES.has(n.type as RoomType)).map((n) => ({ id: n.id, type: n.type as RoomType }));
  const day = nodes.filter((n) => DAY_TYPES.has(n.type));
  const night = nodes.filter((n) => NIGHT_TYPES.has(n.type)).sort((a, b) => (a.type === 'SCHLAFEN' ? -1 : b.type === 'SCHLAFEN' ? 1 : a.id < b.id ? -1 : 1));
  const circ = nodes.filter((n) => CIRC_TYPES.has(n.type)).sort((a, b) => (a.type === 'DIELE' ? -1 : b.type === 'DIELE' ? 1 : a.id < b.id ? -1 : 1));
  const serv = nodes
    .filter((n) => !DAY_TYPES.has(n.type) && !NIGHT_TYPES.has(n.type) && !CIRC_TYPES.has(n.type))
    .sort((a, b) => (SERV_RANK[a.type] ?? 9) - (SERV_RANK[b.type] ?? 9) || (a.id < b.id ? -1 : 1));
  // day chain: follow open edges among day nodes (and the door of a closed kitchen to Essen/Wohnen, RFC 011 D4),
  // starting at an end that is not the living room
  const ids = new Set(day.map((n) => n.id));
  const adj = new Map<string, string[]>(day.map((n) => [n.id, []]));
  const kitchenDoor = (a: string, b: string) => a.split('+').includes('k') || b.split('+').includes('k');
  for (const e of inst.accessEdges) if ((e.kind === 'open' || (e.kind === 'door' && kitchenDoor(e.a, e.b))) && ids.has(e.a) && ids.has(e.b)) {
    adj.get(e.a)?.push(e.b);
    adj.get(e.b)?.push(e.a);
  }
  const ends = day.filter((n) => (adj.get(n.id)?.length ?? 0) <= 1).sort((a, b) => Number(isLiving(a.type)) - Number(isLiving(b.type)) || (a.id < b.id ? -1 : 1));
  const chain: GNode[] = [];
  const seen = new Set<string>();
  let cur = ends[0] ?? day[0];
  while (cur && !seen.has(cur.id)) {
    chain.push(cur);
    seen.add(cur.id);
    const nx = (adj.get(cur.id) ?? []).filter((i) => !seen.has(i)).sort()[0];
    cur = nx ? day.find((n) => n.id === nx) : undefined;
  }
  for (const n of day) if (!seen.has(n.id)) chain.push(n);
  return { day: chain, night, circ, serv, all: nodes };
}

function sizeOf(n: GNode, restLiving: boolean): SizeSpec {
  switch (n.type) {
    case 'WOHNEN':
    case 'WOHNKUECHE':
      return restLiving ? S.rest(3.4) : S.wohnen();
    case 'KUECHE':
      // own kitchen (D4): SD v3 kitchen width (kitchen.ts KITCHEN_ALONG)
      return n.id.includes('e') ? S.kuecheEssen() : { ...KITCHEN_ALONG };
    case 'ESSEN':
      return S.essen();
    case 'KOCHNISCHE':
      return S.kueche();
    case 'SCHLAFEN':
      return S.schlafen();
    case 'ZIMMER':
    case 'SCHALTZIMMER':
      return S.zimmer();
    case 'DIELE':
      return S.diele();
    case 'FLUR':
      return S.flur();
    case 'BAD':
      return S.bad();
    case 'WC':
      return S.wc();
    default:
      return S.abstell();
  }
}

/** Contract intents of an instance (entrance, doors/openings, shaft adjacency). */
export function instanceIntents(inst: CertifiedInstance): DoorIntent[] {
  const extIds = new Set(inst.nodes.filter((n) => n.type === 'EXT').map((n) => n.id));
  const out: DoorIntent[] = [];
  for (const e of inst.accessEdges) {
    if (extIds.has(e.a) || extIds.has(e.b)) out.push({ a: extIds.has(e.a) ? e.b : e.a, b: 'EXT', kind: 'entrance' });
    else out.push({ a: e.a, b: e.b, kind: e.kind === 'open' ? 'open' : 'door' });
  }
  for (const s of [...inst.shaftAdjacent].sort()) out.push({ a: s, b: 'SHAFT', kind: 'adjShaft' });
  return out;
}

class Gen {
  rules: GRule[] = [];
  private n = 0;
  private leaves = new Map<string, SymbolId>();
  sym(prefix: string): SymbolId {
    return `${prefix}${this.n++}`;
  }
  leaf(n: GNode): SymbolId {
    const hit = this.leaves.get(n.id);
    if (hit) return hit;
    const s = `R_${n.id}`;
    this.rules.push(room(s, n.type, n.id, 'GENERIC-Raumblatt'));
    this.leaves.set(n.id, s);
    return s;
  }
  /** Extra leaf symbol for a second piece of the same room (L-/T-shaped Diele). */
  piece(n: GNode, k: string): SymbolId {
    const s = `R_${n.id}_${k}`;
    if (!this.rules.some((r) => r.lhs === s)) this.rules.push(room(s, n.type, n.id, 'GENERIC-Raumteil'));
    return s;
  }
  /** Row of rooms along x; `restId` absorbs the remaining length (else the first night room, else the last room). */
  row(ns: readonly GNode[], order: 'fixed' | 'mirrorable', why: string, restId?: string): SymbolId {
    if (ns.length === 1) return this.leaf(ns[0] as GNode);
    let ri = restId ? ns.findIndex((n) => n.id === restId) : -1;
    if (ri < 0) ri = ns.findIndex((n) => isLiving(n.type));
    if (ri < 0) ri = ns.findIndex((n) => NIGHT_TYPES.has(n.type));
    if (ri < 0) ri = ns.findIndex((n) => n.type === 'ABSTELL');
    if (ri < 0) ri = ns.length - 1;
    const s = this.sym('ROW');
    this.rules.push(
      split(
        s,
        'along',
        order,
        ns.map((n, i) => [this.leaf(n), i === ri ? S.rest(Math.max(0.9, (sizeOf(n, false).min ?? 1) * 0.9)) : sizeOf(n, false)] as [SymbolId, SizeSpec]),
        why,
        ['GENERIC'],
      ),
    );
    return s;
  }
}

function minWidthSum(ns: readonly GNode[]): number {
  let s = 0;
  for (const n of ns) s += sizeOf(n, false).min ?? 1;
  return s;
}

/** Which access-graph neighbour serves a node: 'd' (Diele) or 'fl' (Flur). */
function servedBy(inst: CertifiedInstance, id: string, d: string, fl: string | undefined): 'd' | 'fl' | 'none' {
  for (const e of inst.accessEdges) {
    const o = e.a === id ? e.b : e.b === id ? e.a : null;
    if (o === fl && fl) return 'fl';
    if (o === d) return 'd';
  }
  return 'none';
}

/**
 * GENERIC zone grammar of a certified instance for one context (architektur-generator §4.12). Doors only on
 * instance edges ⇒ the result stays certified. Shapes (alternatives of the axiom):
 *  A  entry on a side (W/E): circulation band anchored at the entry (Diele, Flur), front row at the day facade
 *     (day chain, all habitable rooms if single-sided), back row (night rooms, wet rooms) – every room touches the
 *     circulation band;
 *  B  entry opposite the day side (N): back zone at the entry = corridor along the front row + Diele column to the
 *     entry with the wet rooms beside it (T-shaped Diele);
 *  C  static bands (front / circulation / back) as last resort.
 * Rows are ordered from the entry end when a Flur exists (Diele-rooms next to the Diele), else mirrorable.
 */
export function genericPattern(inst: CertifiedInstance, f: FCtx, orders?: { night?: string[]; serv?: string[]; fixed?: boolean }): UnitPattern | null {
  const g = groupInstance(inst);
  const pick = (ns: GNode[], ids?: string[]): GNode[] => (ids ? (ids.map((i) => ns.find((n) => n.id === i)).filter(Boolean) as GNode[]) : ns);
  const night = pick(g.night, orders?.night);
  const serv = pick(g.serv, orders?.serv);
  const gen = new Gen();
  const dual = f.facades.some((l) => l.side === 'S') && f.facades.some((l) => l.side === 'N' && !l.gallery);
  const entrySide = f.entry?.side ?? 'N';
  const d = g.circ.find((n) => n.type === 'DIELE') ?? g.circ[0];
  const fl = g.circ.find((n) => n.type === 'FLUR');
  const alts: [SymbolId, number][] = [];
  const W = f.W / 1000;
  const reverse = entrySide === 'E';
  const fromEntry = <T,>(xs: T[]): T[] => (reverse ? [...xs].reverse() : xs);
  const ordFl: 'fixed' | 'mirrorable' = orders?.fixed || fl ? 'fixed' : 'mirrorable';
  const by = (id: string) => (d ? servedBy(inst, id, d.id, fl?.id) : 'none');

  // ---------- row contents ----------
  const living = g.day.filter((n) => isLiving(n.type));
  const dayChain = [...living, ...g.day.filter((n) => !isLiving(n.type))];
  const dRooms = serv.filter((n) => by(n.id) === 'd');
  const flRooms = serv.filter((n) => by(n.id) !== 'd');
  let front: GNode[];
  let back: GNode[];
  if (dual) {
    front = [...dayChain];
    back = [...dRooms, ...night, ...flRooms];
    // overflow: wet/storage rooms served by the Flur (or any, without Flur) move to the far end of the front row
    const cap = W * 0.95;
    while (minWidthSum(back) > cap) {
      const mv = [...back].reverse().find((n) => !NIGHT_TYPES.has(n.type) && (!fl || by(n.id) !== 'd'));
      if (!mv) break;
      back = back.filter((n) => n !== mv);
      // wet rooms first (closer to the living end / Diele), storage last
      front = mv.type === 'ABSTELL' ? [...front, mv] : [...dayChain, mv, ...front.slice(dayChain.length)];
    }
  } else {
    front = [...dayChain, ...night];
    back = [...dRooms, ...flRooms];
  }
  const frontSym = (): SymbolId => (front.length ? gen.row(fromEntry(front), ordFl, 'Vorderzeile an der Tagfassade (C-H6, C-S9)') : '');
  const backSym = (): SymbolId => (back.length ? gen.row(fromEntry(back), ordFl, dual ? 'Rückzeile: Schlafräume, Nassräume (D-05)' : 'Rückzeile: Nassräume, Abstell') : '');
  const circBand = (): SymbolId => {
    if (!d) return '';
    if (!fl) return gen.leaf(d);
    const s = gen.sym('CIRC');
    gen.rules.push(split(s, 'along', 'fixed', fromEntry([[gen.leaf(d), { min: 1.6, pref: 2.4, max: 3.4 }], [gen.leaf(fl), S.rest(1.1)]] as [SymbolId, SizeSpec][]), 'Diele am Eingang, Flur (C-H1)', ['C-H1']));
    return s;
  };

  // ---------- A: band at a side entry ----------
  if ((entrySide === 'W' || entrySide === 'E') && d) {
    const fr = frontSym();
    const bk = backSym();
    const band = circBand();
    if (fr && bk) {
      const ra = gen.sym('RA');
      const rb = gen.sym('RB');
      for (const r of [ra, rb]) {
        gen.rules.push(split(r, 'along', 'fixed', [[fr, S.rest(0)]], 'Vorderzeile', ['C-S9'], { guard: "box.touches('S')", id: `${r}:front` }));
        gen.rules.push(split(r, 'along', 'fixed', [[bk, S.rest(0)]], 'Rückzeile', ['D-05'], { guard: "!box.touches('S')", id: `${r}:back` }));
      }
      const u = gen.sym('U');
      gen.rules.push(anchor(u, 'entry', band, S.rest(0), { min: 1.2, pref: 1.8, max: 3.0 }, [ra, rb], 'Verteilerband am Eingang (C-H1)', ['C-H1', 'A-12']));
      alts.push([u, 0]);
    }
  }
  // ---------- B: corridor + Diele column at an entry opposite the day side ----------
  if (entrySide === 'N' && d && front.length) {
    // the Diele column takes ~1,6 m of the back row: overflow wet/storage rooms move to the front row
    const nightBack = dual && back.some((n) => NIGHT_TYPES.has(n.type));
    let backB: GNode[] = nightBack ? back.filter((n) => NIGHT_TYPES.has(n.type)) : [...back];
    let frontB: GNode[] = nightBack ? [...front, ...back.filter((n) => !NIGHT_TYPES.has(n.type))] : [...front];
    while (backB.length > 1 && minWidthSum(backB) > W * 0.95 - 1.6) {
      const mv = [...backB].reverse().find((n) => !NIGHT_TYPES.has(n.type));
      if (!mv) break;
      backB = backB.filter((n) => n !== mv);
      frontB = [...frontB, mv];
    }
    const fr = frontB.length ? gen.row(fromEntry(frontB), ordFl, 'Vorderzeile an der Tagfassade (C-H6, C-S9)') : '';
    const u = gen.sym('U');
    const bz = gen.sym('BACKZ');
    const corr = fl ? gen.leaf(fl) : gen.piece(d, 'corr');
    const srow = gen.sym('SROW');
    // depth of the back zone from its contents: corridor + the deepest minimum of the rooms behind it
    let rowMin = 1.2;
    for (const n of backB) rowMin = Math.max(rowMin, (sizeOf(n, false).min ?? 1) + (NIGHT_TYPES.has(n.type) ? 0.6 : 0.2));
    const bzMin = (fl ? 1.1 : 1.5) + rowMin; // corridor: FLUR 0,90 / DIELE 1,40 net + wall
    const bzSpec: SizeSpec = { min: bzMin, pref: Math.max(3.4, bzMin + 0.6), max: Math.max(5.6, bzMin + 2.0) };
    gen.rules.push(anchor(u, 'entry', bz, S.rest(0), bzSpec, [fr], 'Rückwärtige Zone am Eingang (C-H1)', ['C-H1', 'C-H6']));
    gen.rules.push(split(bz, 'across', 'fixed', [[corr, { min: fl ? 1.1 : 1.5, pref: fl ? 1.3 : 1.5, max: 1.8 }], [srow, S.rest(1.2)]], 'Gang entlang der Vorderzeile, Nassräume dahinter', ['C-H1']));
    const col = gen.piece(d, 'col');
    const bkAll = backB.length ? gen.row(backB, 'mirrorable', 'Nassräume an der Diele') : '';
    if (backB.length >= 2) {
      // every split of the back row into a left and a right group (coupled, both orders: rest[0] is the larger piece)
      for (let k = 1; k < backB.length; k++) {
        const ga = gen.row(backB.slice(0, k), 'mirrorable', 'Räume links der Diele');
        const gb = gen.row(backB.slice(k), 'mirrorable', 'Räume rechts der Diele');
        gen.rules.push(anchor(srow, 'entry', col, { min: 1.2, pref: 1.6, max: 2.6 }, S.rest(0), [ga, gb], 'Diele bis zur Wohnungstür (C-H1)', ['C-H1'], { id: `${srow}:two${k}a` }));
        gen.rules.push(anchor(srow, 'entry', col, { min: 1.2, pref: 1.6, max: 2.6 }, S.rest(0), [gb, ga], 'Diele bis zur Wohnungstür (C-H1)', ['C-H1'], { id: `${srow}:two${k}b` }));
      }
    }
    if (bkAll) gen.rules.push(anchor(srow, 'entry', col, { min: 1.2, pref: 1.6, max: 2.6 }, S.rest(0), [bkAll], 'Diele bis zur Wohnungstür (C-H1)', ['C-H1'], { id: `${srow}:one` }));
    else gen.rules.push(split(srow, 'along', 'fixed', [[col, S.rest(0)]], 'Diele', ['C-H1'], { id: `${srow}:only` }));
    alts.push([u, dual ? 0.1 : 0]);
    // B': kitchen as a column of the back zone directly above the living room (open k+e–w), rest as above
    const kitchens = frontB.filter((n) => !isLiving(n.type) && DAY_TYPES.has(n.type));
    if (kitchens.length === 1 && living.length) {
      const kn = kitchens[0] as GNode;
      const frontK = frontB.filter((n) => n !== kn);
      const frK = gen.row(fromEntry(frontK), ordFl, 'Aufenthaltsräume an der Tagfassade (C-H6)');
      const u2 = gen.sym('U');
      const bz2 = gen.sym('BACKZ');
      gen.rules.push(anchor(u2, 'entry', bz2, S.rest(0), bzSpec, [frK], 'Rückwärtige Zone am Eingang mit Küche (C-H1, D-07)', ['C-H1', 'D-07']));
      gen.rules.push(split(bz2, 'along', 'mirrorable', [[gen.leaf(kn), sizeOf(kn, false)], [bz, S.rest(2.4)]], 'Küche über dem Wohnen, Diele daneben', ['D-07', 'C-H1']));
      alts.push([u2, dual ? 0.12 : 0.02]);
    }
  }
  // ---------- C: static bands ----------
  if (d && front.length) {
    const u = gen.sym('U');
    const band = circBand();
    const kids: [SymbolId, SizeSpec][] = [[frontSym(), S.habBand()], [band, { min: 1.2, pref: 1.6, max: 3.0 }]];
    if (back.length) kids.push([backSym(), S.rest(1.2)]);
    else kids[0] = [kids[0]![0], S.rest(3.0)];
    gen.rules.push(split(u, 'across', 'fixed', kids, 'Bänder: Vorderzeile – Verteiler – Rückzeile (A-12)', ['A-12']));
    alts.push([u, 0.2]);
  }
  if (!alts.length) return null;
  const axiom = 'AXIOM';
  gen.rules.push(choice(axiom, alts, 'GENERIC-Varianten'));
  const tags = inst.nodes.filter((n) => n.type !== 'EXT').map((n) => ({ tag: n.id, type: n.type as RoomType }));
  return {
    id: `GENERIC:${inst.id}`,
    label_de: `GENERIC-Zonengrammatik (${inst.mergePattern})`,
    family: 'GENERIC',
    unitTypes: [inst.unitType],
    typologies: [],
    slotKinds: [],
    modes: ['standard', 'BF', 'R'],
    requires: '',
    axiom,
    rules: gen.rules,
    contract: { template: inst.unitType, intents: instanceIntents(inst), tags },
    prior: 0.5,
    refs: ['architektur-generator §4.12'],
  };
}

function runGeneric(ctx: SlotContext, inst: CertifiedInstance, P: ProfileView, budget: GenBudget, synth: 'generic' | 'search', patterns: UnitPattern[], options?: ProjectOptions): UnitDerivation | Rejection {
  const f = frameOf(ctx, 'pattern');
  const env = newRunEnv(f, unitParams(P, options), P, budget);
  const cands = patterns.flatMap((pattern) => runPattern({ pattern, instanceId: inst.id, synthesizer: synth }, env));
  if (!cands.length) {
    const agg = aggregateRejections(env.rejections);
    const first = agg[0];
    const prefix = synth === 'generic' ? 'GENERIC' : 'SEARCH';
    if (first) return { ...first, stage: 'fallback', key: `${prefix}:${inst.id}` };
    return rejection('fallback', `${prefix}:${inst.id}`, 'C-H3', `${prefix === 'GENERIC' ? 'GENERIC-Fallback' : 'Such-Fallback'} ohne Ergebnis für ${inst.id}`);
  }
  const d = selectAndPolish(cands, 1, env, ctx)[0];
  if (!d) return rejection('fallback', `GENERIC:${inst.id}`, 'C-H3', `GENERIC-Fallback ohne Ergebnis für ${inst.id}`);
  return d;
}

/** Public contract: GENERIC zone grammar derivation of a certified instance (synthesizer 'generic'). */
export function genericDerive(ctx: SlotContext, inst: CertifiedInstance, P: ProfileView, budget: GenBudget, options?: ProjectOptions): UnitDerivation | Rejection {
  if (inst.unitType !== ctx.unitType) return rejection('fallback', `GENERIC:${inst.id}`, 'C-H9', `Instanz ${inst.id} passt nicht zum Wohnungstyp ${ctx.unitType}`);
  const p = genericPattern(inst, frameOf(ctx, 'pattern'));
  if (!p) return rejection('fallback', `GENERIC:${inst.id}`, 'C-H1', `GENERIC-Fallback: Instanz ${inst.id} ohne Diele oder ohne passende Zonenform`);
  return runGeneric(ctx, inst, P, budget, 'generic', [p], options);
}

/**
 * Phase-2 search fallback (simplified, architektur-generator §4.12 Nr. 2): deterministic random restarts over the
 * band orders of the GENERIC grammar (night rooms, wet rooms) with fixed (non-mirrored) orders, seeded from the
 * context. TODO(§4.12): simulated annealing over normalised Polish expressions with graph-guided moves.
 */
export function searchDeriveWith(ctx: SlotContext, inst: CertifiedInstance, P: ProfileView, budget: GenBudget, rng: Rng, restarts: number): UnitDerivation | Rejection {
  if (inst.unitType !== ctx.unitType) return rejection('fallback', `SEARCH:${inst.id}`, 'C-H9', `Instanz ${inst.id} passt nicht zum Wohnungstyp ${ctx.unitType}`);
  const f = frameOf(ctx, 'pattern');
  const g = groupInstance(inst);
  const pats: UnitPattern[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < restarts * 3 && pats.length < restarts; i++) {
    const night = rng.shuffle(g.night.map((n) => n.id));
    const serv = rng.shuffle(g.serv.map((n) => n.id));
    const key = `${night.join(',')}|${serv.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = genericPattern(inst, f, { night, serv, fixed: true });
    if (p) pats.push({ ...p, id: `SEARCH:${inst.id}:${pats.length}`, label_de: `Such-Fallback (${inst.mergePattern})` });
  }
  return runGeneric(ctx, inst, P, budget, 'search', pats);
}
