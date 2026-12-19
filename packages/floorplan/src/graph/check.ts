/**
 * Combinatorial certification of a unit access graph against the hard graph rules (architektur-generator §4.8,
 * §5.2; Regelwerk C2; RFC 011 D1/D2): C-H1, C-H2, C-H3 (incl. en-suite exception, Freisitz doors not counted),
 * C-H4, C-H5, C-H9 (without Abstellraum) and the depth bounds of
 * the template. Pure function on the graph – geometry rules (C-H6/7/8) are checked on the floor by rules/.
 *
 * Internal module: `certify` is re-exported by certify.ts (split only to avoid an import cycle with expand.ts).
 */
import { ANKLEIDE_TAG } from '@/model';
import { cmpStr, fmtNum } from '@/core';
import type { CertificationResult, GraphInstance, GraphRuleViolation, ProfileView, UnitNodeType, UnitTemplate } from '@/model';
import {
  BEDROOM_TYPES, CIRC_TYPES, KITCHEN_TYPES, LEAF_TYPES, SANITARY_TYPES, bfs, buildAdj, roomsOfKey, zoneOfType,
} from './internal';

/** Default for `design.separateWcFromRooms` when the profile lacks it (Regelwerk C-H9). */
const DEFAULT_SEPARATE_WC_FROM_ROOMS = 4;

const TYPE_DE: Readonly<Record<string, string>> = {
  EXT: 'Eingang', DIELE: 'Diele', FLUR: 'Flur', WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen',
  KUECHE: 'Küche', KOCHNISCHE: 'Kochnische', SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer', SCHALTZIMMER: 'Schaltzimmer',
  BAD: 'Bad', WC: 'WC', ABSTELL: 'Abstellraum', FREISITZ: 'Freisitz', SCHACHT: 'Schacht',
};
export function typeDe(t: string): string {
  return TYPE_DE[t] ?? t;
}

/**
 * nodeIds are sorted, except with `subjectFirst`: then the first id is the room the finding is about and only the
 * rest is sorted (C-H3 degree findings: [Raum, Nachbarn …]; consumers such as the datapipeline read the subject
 * from nodeIds[0]).
 */
function v(ruleId: string, nodeIds: string[], detail_de: string, magnitude = 1, subjectFirst = false): GraphRuleViolation {
  const ids = subjectFirst && nodeIds.length > 1 ? [nodeIds[0] as string, ...nodeIds.slice(1).sort(cmpStr)] : [...nodeIds].sort(cmpStr);
  return { ruleId, nodeIds: ids, detail_de, magnitude };
}

/**
 * Options of the certification (RFC 011 §2.4, ExpandOptions.avoidPassThrough). `avoidPassThrough: false` relaxes
 * C-H3 for individual rooms (SCHLAFEN/ZIMMER/SCHALTZIMMER), unless the funding profile requires it
 * (`funding.noWalkThrough` = 'muss', BY WFB 2023 Nr. 7.1); the Bad/WC part of C-H3 always stays hard.
 */
export interface CertifyOptions {
  avoidPassThrough?: boolean;
}

/** True if C-H3 is relaxed for individual rooms under these options and this profile (D2). */
export function passThroughRelaxed(P: ProfileView, opts: CertifyOptions = {}): boolean {
  return opts.avoidPassThrough === false && P.tryGet('funding.noWalkThrough') !== 'muss';
}

/** Number of separate WCs required from this Zimmerzahl on (design, BY funding: the stricter one). */
export function separateWcFrom(P: ProfileView): number {
  const design = P.tryGet('design.separateWcFromRooms');
  const funding = P.tryGet('funding.secondWcFromRooms');
  const a = typeof design === 'number' ? design : DEFAULT_SEPARATE_WC_FROM_ROOMS;
  const b = typeof funding === 'number' ? funding : Number.POSITIVE_INFINITY;
  return Math.min(a, b);
}

/** Certifies a concrete graph against the hard graph rules of `tpl`. Violations are sorted (ruleId, nodes). */
export function certify(g: GraphInstance, tpl: UnitTemplate, P: ProfileView, opts: CertifyOptions = {}): CertificationResult {
  const out: GraphRuleViolation[] = [];
  const tplType = new Map<string, UnitNodeType>(tpl.accessGraph.nodes.map((n) => [n.id, n.type]));
  const ids = g.nodes.map((n) => n.id).sort(cmpStr);
  const type = new Map<string, string>(g.nodes.map((n) => [n.id, n.type]));
  const memberTypes = new Map<string, Set<string>>();
  for (const n of g.nodes) {
    const s = new Set<string>([n.type]);
    for (const m of n.members) {
      const t = tplType.get(m);
      if (t && n.members.length > 1) s.add(t);
    }
    memberTypes.set(n.id, s);
  }
  const has = (id: string, t: string) => (memberTypes.get(id) as Set<string>).has(t);
  const adj = buildAdj(ids, g.accessEdges);
  const rooms = roomsOfKey(tpl.key);
  const roots = ids.filter((id) => type.get(id) === 'EXT');
  const root = roots[0];
  if (!root) {
    out.push(v('C-H1', [], 'Kein Eingangsknoten (EXT) im Zugangsgraph.'));
    return { ok: false, violations: out };
  }
  const depth = bfs(adj, root);

  // C-H1: entrance via the Diele
  if (rooms >= 2) {
    const bad = (adj.get(root) ?? []).filter((n) => !CIRC_TYPES.has(type.get(n) as string));
    if (bad.length) out.push(v('C-H1', bad, `Eingang führt direkt in ${bad.map((n) => typeDe(type.get(n) as string)).join(', ')} statt in die Diele.`, bad.length));
    const dieles = ids.filter((id) => type.get(id) === 'DIELE');
    if (!dieles.length) out.push(v('C-H1', [], 'Ab 2 Zimmern ist eine Diele erforderlich.'));
    for (const d of dieles) {
      const dd = depth.get(d);
      if (dd !== 1) out.push(v('C-H1', [d], `Diele liegt in Tiefe ${dd ?? '∞'} statt 1.`, dd === undefined ? 1 : Math.abs(dd - 1)));
    }
  }
  if ((adj.get(root) ?? []).length === 0) out.push(v('C-H1', [root], 'Der Eingang ist mit keinem Raum verbunden.'));

  // C-H2: forbidden access edges (member types of merged nodes count)
  const seenPair = new Set<string>();
  for (const e of g.accessEdges) {
    if (!memberTypes.has(e.a) || !memberTypes.has(e.b)) {
      out.push(v('C-H2', [e.a, e.b].filter((x) => memberTypes.has(x)), `Kante ${e.a}–${e.b} verweist auf einen unbekannten Knoten.`));
      continue;
    }
    for (const [x, y] of tpl.accessGraph.forbidden) {
      if ((has(e.a, x) && has(e.b, y)) || (has(e.a, y) && has(e.b, x))) {
        // Nutzer 05.11.2026 (Arbeitszimmer an der Wohnküche, expand.ts templateEdges): in a Wohnflur instance the Zimmer
        // may open to the Essbereich of the Wohnküche (merged node with ESSEN) – not to a Wohnen of its own
        const pair = [x, y].sort(cmpStr).join('|');
        const day = has(e.a, 'ZIMMER') ? e.b : e.a;
        if (tpl.accessGraph.wohnflur === true && pair === 'WOHNEN|ZIMMER' && has(day, 'ESSEN')) continue;
        const key = [e.a, e.b].sort(cmpStr).join('|') + `|${x}|${y}`;
        if (seenPair.has(key)) continue;
        seenPair.add(key);
        out.push(v('C-H2', [e.a, e.b], `Verbotene Zugangskante ${typeDe(x)}–${typeDe(y)}.`));
      }
    }
  }

  // C-H3: no pass-through rooms; bedrooms and wet rooms are leaves reachable via circulation only.
  // RFC 011 (D2): doors to the Freisitz never count (a bedroom with a balcony door is no Durchgangszimmer);
  // option „Durchgangszimmer vermeiden“ off ⇒ individual rooms are not checked here (rules/ reports them as info).
  const relaxIndividual = passThroughRelaxed(P, opts);
  const circReach = bfs(adj, root, (id) => CIRC_TYPES.has(type.get(id) as string));
  const isEnsuite = (id: string) => {
    if (type.get(id) !== 'BAD') return false;
    const nb = adj.get(id) ?? [];
    return nb.length === 1 && BEDROOM_TYPES.has(type.get(nb[0] as string) as string);
  };
  // RFC 021: the Ankleide (extension node 'ak', ABSTELL) belongs to its bedroom like an en-suite bath – no pass-through
  // door of the bedroom, no circulation access of its own
  const isAnkleide = (id: string) => (id === ANKLEIDE_TAG || id.split('+').includes(ANKLEIDE_TAG)) && type.get(id) === 'ABSTELL'
    && (adj.get(id) ?? []).length === 1 && BEDROOM_TYPES.has(type.get((adj.get(id) ?? [])[0] as string) as string);
  let sanReach: { has(id: string): boolean } = circReach;
  const sanitaryViaCirc = (except?: string) =>
    ids.some((id) => id !== except && SANITARY_TYPES.has(type.get(id) as string) && sanReach.has(id));
  // RFC 014 (U3): Wohnflur – one day room (WOHNEN/ESSEN/WOHNKUECHE) may lie on the path to bedrooms (and to a Bad/WC
  // if another Bad/WC stays reachable via circulation only); the rooms themselves stay leaves (degree check below).
  const wohnflur = tpl.accessGraph.wohnflur === true;
  // Nutzer 05.11.2026 (Laubengang tief: „von der Diele aus nur in die Wohnküche, das Bad vom verkürzten Nachtflur“):
  // a Diele that opens ONLY to the Wohnküche (Küche, Essen, Wohnen) makes the whole Wohnküche the one distributor, and
  // the Bad off the Nachtflur behind it counts as reached over circulation (C-H3/C-H4)
  const wkVerteiler = wohnflur && dieleOnlyToWohnkueche(ids, adj, (id) => type.get(id) as string);
  const isCirc = (id: string) => CIRC_TYPES.has(type.get(id) as string);
  const wfReach = wkVerteiler
    ? reachThroughDayZone(adj, root, isCirc, (id) => WOHNKUECHE_ZONE_TYPES.has(type.get(id) as string))
    : wohnflur ? reachWithOneDayRoom(adj, root, isCirc, (id) => DAY_DISTRIBUTOR_TYPES.has(type.get(id) as string)) : circReach;
  if (wkVerteiler) sanReach = wfReach;
  for (const n of ids) {
    const t = type.get(n) as string;
    if (!LEAF_TYPES.has(t)) continue;
    if (relaxIndividual && BEDROOM_TYPES.has(t)) continue;
    if (isEnsuite(n)) {
      if (!sanitaryViaCirc(n)) out.push(v('C-H3', [n], 'En-suite-Bad ohne zweites Bad/WC, das über Diele oder Flur erreichbar ist.'));
      continue;
    }
    if (isAnkleide(n)) continue;
    const nb = (adj.get(n) ?? []).filter((x) => !isEnsuite(x) && !isAnkleide(x) && type.get(x) !== 'FREISITZ');
    if (nb.length !== 1) {
      out.push(v('C-H3', [n, ...nb], `${typeDe(t)} ist Durchgangsraum (Türgrad ${nb.length} statt 1).`, Math.abs(nb.length - 1), true));
    }
    const viaWohnflur = wohnflur && wfReach.has(n) && (BEDROOM_TYPES.has(t) || sanitaryViaCirc(n));
    if (!sanReach.has(n) && !viaWohnflur) {
      out.push(v('C-H3', [n], `${typeDe(t)} ist nicht nur über Diele oder Flur erreichbar.`));
    }
  }

  // C-H4: at least one bath/WC via circulation only
  if (!sanitaryViaCirc()) out.push(v('C-H4', [], 'Kein Bad oder WC ist nur über Verkehrsfläche erreichbar.'));

  // C-H5: kitchen–dining–living within one step (merged = 0)
  if (rooms >= 2) {
    const holder = (t: string) => ids.find((id) => has(id, t));
    const k = holder('KUECHE') ?? holder('WOHNKUECHE');
    const e = holder('ESSEN') ?? holder('WOHNKUECHE');
    const w = holder('WOHNEN') ?? holder('WOHNKUECHE');
    const dist = (a: string | undefined, b: string | undefined) => (a === undefined || b === undefined ? 0 : (bfs(adj, a).get(b) ?? Number.POSITIVE_INFINITY));
    const dke = dist(k, e);
    const dew = dist(e, w);
    // RFC 014 (U1): a closed kitchen reached from DIELE/FLUR (also as Essküche) is a normal solution
    const closedK = k !== undefined && (adj.get(k) ?? []).some((nb) => CIRC_TYPES.has(type.get(nb) as string));
    if (dke > 1 && !closedK) out.push(v('C-H5', [k as string, e as string], `Küche–Essen ${Number.isFinite(dke) ? dke : '∞'} Schritte statt ≤ 1.`, Number.isFinite(dke) ? dke - 1 : 9));
    if (dew > 1 && !(closedK && e === k)) out.push(v('C-H5', [e as string, w as string], `Essen–Wohnen ${Number.isFinite(dew) ? dew : '∞'} Schritte statt ≤ 1.`, Number.isFinite(dew) ? dew - 1 : 9));
  }

  // C-H9: required nodes
  {
    const anyMember = (set: ReadonlySet<string>) => ids.some((id) => [...(memberTypes.get(id) as Set<string>)].some((t) => set.has(t)));
    const count = (t: string) => ids.filter((id) => type.get(id) === t).length;
    const tplHas = (t: string) => tpl.accessGraph.nodes.some((n) => n.type === t);
    if (!anyMember(KITCHEN_TYPES)) out.push(v('C-H9', [], 'Pflichtknoten Küche/Kochnische fehlt.'));
    if (count('BAD') === 0) out.push(v('C-H9', [], 'Pflichtknoten Bad fehlt.'));
    const from = separateWcFrom(P);
    if (rooms >= from && count('WC') === 0 && count('BAD') < 2) {
      out.push(v('C-H9', [], `Ab ${fmtNum(from, 0)} Zimmern ist ein separates WC erforderlich.`));
    }
    // RFC 011 (D1): ABSTELL is no required node any more (storage is checked by EV-STORAGE on the floor)
    if (tplHas('FREISITZ')) {
      const fs = ids.filter((id) => type.get(id) === 'FREISITZ');
      if (!fs.length) out.push(v('C-H9', [], 'Pflichtknoten Freisitz fehlt.'));
      for (const f of fs) {
        const toDay = (adj.get(f) ?? []).some((nb) => zoneOfType(type.get(nb) as string, P) === 'day');
        if (!toDay) out.push(v('C-H9', [f], 'Freisitz ist nicht vom Tagbereich aus zugänglich.'));
      }
    }
  }

  // depth bounds of the template
  {
    const ag = tpl.accessGraph;
    for (const n of ids) {
      if (n === root) continue;
      // RFC 021: die Ankleide gehört zum Schlafzimmer (eine Tür nur von dort) – geprüft wird dessen Tiefe, nicht ihre eigene
      // (Nutzer 19.12.2026, 4 Zi im Staffel-L: Diele → Flur → Schlafen → Ankleide lag mit Tiefe 4 über der Grenze 3)
      if (isAnkleide(n)) continue;
      const t = type.get(n) as UnitNodeType;
      const d = depth.get(n);
      if (d === undefined) {
        out.push(v('DEPTH', [n], `${typeDe(t)} ist vom Eingang aus nicht erreichbar.`, 9));
        continue;
      }
      const maxT = ag.maxDepthByType[t];
      const minT = ag.minDepthByType?.[t];
      if (d > ag.maxDepth) out.push(v('DEPTH', [n], `${typeDe(t)} liegt in Tiefe ${d} > ${ag.maxDepth} (Wohnung).`, d - ag.maxDepth));
      else if (maxT !== undefined && d > maxT) out.push(v('DEPTH', [n], `${typeDe(t)} liegt in Tiefe ${d} > ${maxT}.`, d - maxT));
      if (minT !== undefined && d < minT) out.push(v('DEPTH', [n], `${typeDe(t)} liegt in Tiefe ${d} < ${minT}.`, minT - d));
    }
  }

  out.sort((a, b) => cmpStr(a.ruleId, b.ruleId) || cmpStr(a.nodeIds.join(','), b.nodeIds.join(',')) || cmpStr(a.detail_de, b.detail_de));
  return { ok: out.length === 0, violations: out };
}

/** RFC 014 (U3): day rooms that may distribute in a Wohnflur template. */
const DAY_DISTRIBUTOR_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE']);
/** RFC 023: rooms of the Wohnküche as one distributor zone (Küche open to Essen/Wohnen). */
const WOHNKUECHE_ZONE_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE']);

/** RFC 023: every Diele opens only to rooms of the Wohnküche (besides the entrance and other circulation-free rooms none). */
export function dieleOnlyToWohnkueche(ids: readonly string[], adj: ReadonlyMap<string, readonly string[]>, typeOf: (id: string) => string): boolean {
  const dieles = ids.filter((id) => typeOf(id) === 'DIELE');
  if (!dieles.length) return false;
  return dieles.every((d) => {
    const nb = (adj.get(d) ?? []).filter((x) => typeOf(x) !== 'EXT' && typeOf(x) !== 'FREISITZ');
    return nb.length > 0 && nb.every((x) => WOHNKUECHE_ZONE_TYPES.has(typeOf(x)));
  });
}

/**
 * RFC 023: nodes reachable from `root` over circulation and ONE connected stretch of Wohnküche rooms (state 0 = before,
 * 1 = inside the Wohnküche, 2 = behind it in circulation); deterministic BFS.
 */
function reachThroughDayZone(adj: ReadonlyMap<string, readonly string[]>, root: string, circ: (id: string) => boolean, day: (id: string) => boolean): Set<string> {
  const reached = new Set<string>([root]);
  const seen = new Set<string>([`${root}|0`]);
  const q: [string, number][] = [[root, 0]];
  for (let i = 0; i < q.length; i++) {
    const [u, st] = q[i] as [string, number];
    let next = st;
    if (u !== root) {
      if (circ(u)) next = st === 1 ? 2 : st;
      else if (day(u) && st <= 1) next = 1;
      else continue;
    }
    for (const x of adj.get(u) ?? []) {
      reached.add(x);
      const key = `${x}|${next}`;
      if (!seen.has(key)) {
        seen.add(key);
        q.push([x, next]);
      }
    }
  }
  return reached;
}

/**
 * Nodes reachable from `root` over inner nodes that are circulation (`circ`) or at most ONE day room (`day`);
 * deterministic BFS over (node, dayUsed) states.
 */
function reachWithOneDayRoom(adj: ReadonlyMap<string, readonly string[]>, root: string, circ: (id: string) => boolean, day: (id: string) => boolean): Set<string> {
  const reached = new Set<string>([root]);
  const seen = new Set<string>([`${root}|0`]);
  const q: [string, number][] = [[root, 0]];
  for (let i = 0; i < q.length; i++) {
    const [u, used] = q[i] as [string, number];
    let next = used;
    if (u !== root) {
      if (circ(u)) next = used;
      else if (day(u) && used === 0) next = 1;
      else continue;
    }
    for (const x of adj.get(u) ?? []) {
      reached.add(x);
      const key = `${x}|${next}`;
      if (!seen.has(key)) {
        seen.add(key);
        q.push([x, next]);
      }
    }
  }
  return reached;
}
