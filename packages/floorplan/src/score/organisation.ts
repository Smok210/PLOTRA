/**
 * RFC 014 (E3) – organisation class of a unit's access topology (rules.json `organisation.classes`, precedence
 * wohnflur > zentral > linear > dezentral). Diversity of the proposals is measured by organisation (how the plan is
 * reached and distributed), not by wall shifts.
 *
 *  wohnflur  – a day room (WOHNEN, ESSEN, WOHNKUECHE) is an inner node on the path from the entrance to a FLUR or a
 *              bedroom (Wohnflur / Essdiele)
 *  zentral   – one circulation node (DIELE/FLUR) carries ≥ 75 % of the room doors (Zentraldiele, Halle)
 *  linear    – a DIELE→FLUR chain whose FLUR nodes carry ≥ 50 % of the room doors (Flurerschließung)
 *  dezentral – two or more circulation nodes carry ≥ 2 rooms each (day/night zoning, Schleuse)
 *  fallback  – one or no circulation node ⇒ zentral, otherwise dezentral
 *
 * Unit.organisationClass wins when graph/ has set it; otherwise the class is computed from the realised access graph.
 */
import type { AccessGraph, OrganisationClass, Unit } from '@/model';
import { ORGANISATION_CLASSES } from '@/model';

const DAY = new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE']);
const CIRC = new Set(['DIELE', 'FLUR']);
const BED = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const NOT_A_ROOM = new Set(['EXT', 'SCHACHT', 'FREISITZ', 'FACADE']);
const ACCESS = new Set(['door', 'open', 'entrance']);

/** rules.json `organisation.classes` thresholds. */
export const ORG_CENTRAL_SHARE = 0.75;
export const ORG_LINEAR_SHARE = 0.5;

export const ORG_PRECEDENCE: readonly OrganisationClass[] = ['wohnflur', 'zentral', 'linear', 'dezentral'];

type G = Pick<AccessGraph, 'nodes' | 'edges' | 'root'>;

/** Organisation class of an access graph (see file header). */
export function organisationClassOfGraph(g: G): OrganisationClass {
  const type = new Map(g.nodes.map((n) => [n.id, String(n.type)]));
  const adj = new Map<string, string[]>();
  for (const e of g.edges) {
    if (!ACCESS.has(String(e.kind))) continue;
    adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
  }
  for (const v of adj.values()) v.sort();
  const t = (id: string) => type.get(id) ?? (id === g.root ? 'EXT' : '');

  // wohnflur: FLUR / bedroom not reachable from the entrance without passing a day room
  const seen = new Set<string>([g.root]);
  const q = [g.root];
  for (let i = 0; i < q.length; i++) {
    const x = q[i] as string;
    if (x !== g.root && DAY.has(t(x))) continue; // a day room is reached, but not passed
    for (const y of adj.get(x) ?? []) {
      if (seen.has(y)) continue;
      seen.add(y);
      q.push(y);
    }
  }
  const reachableAtAll = new Set<string>([g.root]);
  const q2 = [g.root];
  for (let i = 0; i < q2.length; i++) for (const y of adj.get(q2[i] as string) ?? []) if (!reachableAtAll.has(y)) {
    reachableAtAll.add(y);
    q2.push(y);
  }
  const ids = [...type.keys()].sort();
  if (ids.some((id) => (t(id) === 'FLUR' || BED.has(t(id))) && reachableAtAll.has(id) && !seen.has(id))) return 'wohnflur';

  const rooms = ids.filter((id) => !NOT_A_ROOM.has(t(id)) && !CIRC.has(t(id)));
  const circ = ids.filter((id) => CIRC.has(t(id)));
  const doors = (c: string) => (adj.get(c) ?? []).filter((y) => rooms.includes(y)).length;
  const total = rooms.length;
  if (total > 0 && circ.some((c) => doors(c) >= ORG_CENTRAL_SHARE * total)) return 'zentral';
  const flure = circ.filter((c) => t(c) === 'FLUR');
  const chained = flure.some((f) => (adj.get(f) ?? []).some((y) => t(y) === 'DIELE' || y === g.root || t(y) === 'FLUR'));
  if (total > 0 && chained && flure.reduce((a, f) => a + doors(f), 0) >= ORG_LINEAR_SHARE * total) return 'linear';
  if (circ.filter((c) => doors(c) >= 2).length >= 2) return 'dezentral';
  return circ.length <= 1 ? 'zentral' : 'dezentral';
}

/** Organisation class of a unit: Unit.organisationClass (graph/) or computed from its access graph. */
export function organisationClassOf(u: Pick<Unit, 'organisationClass'> & { graphs?: Pick<Unit['graphs'], 'access'> }): OrganisationClass {
  if (u.organisationClass && ORGANISATION_CLASSES.includes(u.organisationClass)) return u.organisationClass;
  return u.graphs?.access ? organisationClassOfGraph(u.graphs.access) : 'zentral';
}

/** Floor class: most frequent unit class, ties by ORGANISATION_CLASSES order (model contract). */
export function floorOrganisationClass(classes: readonly OrganisationClass[]): OrganisationClass | undefined {
  if (!classes.length) return undefined;
  let best: OrganisationClass | undefined;
  let bestN = -1;
  for (const c of ORGANISATION_CLASSES) {
    const n = classes.filter((x) => x === c).length;
    if (n > bestN) {
      best = c;
      bestN = n;
    }
  }
  return best;
}
