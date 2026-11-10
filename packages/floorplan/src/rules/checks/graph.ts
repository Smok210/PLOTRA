/**
 * Re-checks of the hard graph rules C-H1 … C-H9 on the REALISED access graph (double bookkeeping against the
 * certification in graph/certify, rules.json graphRules.hard). Node types of merged rooms ('k+e') come from
 * the unit template; forbidden pairs from rules.json unitTemplates (C-H2).
 */
import { ANKLEIDE_TAG } from '@/model';
import { isGalleryRecess, resolveProjectOptions } from '@/core';
import type { DetailedUnit, Id, Rect, RuleInput, UnitNodeType } from '@/model';
import type { CheckFn, RuleOutcome } from './types';
import {
  CIRCULATION, KITCHEN, bfs, fm, hasAny, r4, roomCount, roomHasType, sortedRooms, sortedUnits, templateForbidden, typesOf,
  unitAccess, unitHasType, type UnitAccess,
} from './util';

const SANITARY: ReadonlySet<UnitNodeType> = new Set(['BAD', 'WC']);
const PRIVATE: ReadonlySet<UnitNodeType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'BAD', 'WC']);
const BEDROOM: ReadonlySet<UnitNodeType> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);

const label = (acc: UnitAccess, id: Id): string => acc.nodes.get(id)?.room?.label_de ?? acc.nodes.get(id)?.node.label_de ?? id;
const isFreisitz = (acc: UnitAccess, id: Id): boolean => typesOf(acc, id).has('FREISITZ');

/** neighbours excluding Freisitz (balcony doors are not access relations of the dwelling). */
function inner(acc: UnitAccess, id: Id): Id[] {
  return (acc.adj.get(id) ?? []).filter((x) => !isFreisitz(acc, x));
}

function perUnit(ri: RuleInput, f: (u: DetailedUnit, acc: UnitAccess) => RuleOutcome): RuleOutcome[] {
  return sortedUnits(ri).map((u) => ({ idSuffix: u.id, ...f(u, unitAccess(ri, u)) }));
}

/** nodes reachable from the root passing only through DIELE/FLUR (inner path nodes ⊆ circulation). */
function cleanReach(acc: UnitAccess): Map<Id, number> {
  return bfs(acc, [acc.root], (id) => hasAny(typesOf(acc, id), CIRCULATION) && !hasAny(typesOf(acc, id), new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE'])));
}

/** day rooms that may distribute to a short Stichflur (Wohnflur, RFC 014 § 4.2) – same set as graph/check.ts */
const DAY_DISTRIBUTOR: ReadonlySet<UnitNodeType> = new Set<UnitNodeType>(['WOHNEN', 'ESSEN', 'WOHNKUECHE']);

/**
 * Wohnflur reach (RFC 014 § 4.2, WP-E4; Bürovorgabe „die Wohnküche darf als Verteiler dienen“): nodes reachable from
 * the entrance through Diele/Flur and at most ONE day room on the way – the same rule as the certification
 * (graph/check.ts reachWithOneDayRoom). Bedrooms reached like this are no Durchgangs- or gefangene Zimmer.
 */
function wohnflurReach(acc: UnitAccess): Set<Id> {
  const clean = (id: Id) => hasAny(typesOf(acc, id), CIRCULATION) && !hasAny(typesOf(acc, id), DAY_DISTRIBUTOR);
  const reached = new Set<Id>([acc.root]);
  const seen = new Set<string>([`${acc.root}|0`]);
  const q: [Id, number][] = [[acc.root, 0]];
  for (let i = 0; i < q.length; i++) {
    const [u, used] = q[i] as [Id, number];
    let next = used;
    if (u !== acc.root) {
      if (clean(u)) next = used;
      else if (hasAny(typesOf(acc, u), DAY_DISTRIBUTOR) && used === 0) next = 1;
      else continue;
    }
    for (const x of [...(acc.adj.get(u) ?? [])].sort()) {
      reached.add(x);
      if (!seen.has(`${x}|${next}`)) {
        seen.add(`${x}|${next}`);
        q.push([x, next]);
      }
    }
  }
  return reached;
}

/** RFC 023: rooms of the Wohnküche as one distributor zone (same set as graph/check.ts WOHNKUECHE_ZONE_TYPES). */
const WK_ZONE: ReadonlySet<UnitNodeType> = new Set<UnitNodeType>(['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE']);

/**
 * RFC 023 (Nutzer 05.11.2026, Laubengang tief: „von der Diele aus nur in die Wohnküche, das Bad vom verkürzten
 * Nachtflur“): every Diele opens only to the Wohnküche ⇒ the Wohnküche is the one distributor, rooms behind it in
 * circulation count as reached over Diele/Flur (same rule as graph/check.ts dieleOnlyToWohnkueche).
 */
function wkVerteiler(acc: UnitAccess): boolean {
  const dieles = [...acc.nodes.keys()].filter((id) => typesOf(acc, id).has('DIELE'));
  if (!dieles.length) return false;
  return dieles.every((d) => {
    const nb = (acc.adj.get(d) ?? []).filter((x) => x !== acc.root && !isFreisitz(acc, x));
    return nb.length > 0 && nb.every((x) => hasAny(typesOf(acc, x), WK_ZONE) && !hasAny(typesOf(acc, x), CIRCULATION));
  });
}

/** nodes reachable over circulation and one connected stretch of Wohnküche rooms (graph/check.ts reachThroughDayZone). */
function wkZoneReach(acc: UnitAccess): Set<Id> {
  const circ = (id: Id) => hasAny(typesOf(acc, id), CIRCULATION) && !hasAny(typesOf(acc, id), WK_ZONE);
  const reached = new Set<Id>([acc.root]);
  const seen = new Set<string>([`${acc.root}|0`]);
  const q: [Id, number][] = [[acc.root, 0]];
  for (let i = 0; i < q.length; i++) {
    const [u, st] = q[i] as [Id, number];
    let next = st;
    if (u !== acc.root) {
      if (circ(u)) next = st === 1 ? 2 : st;
      else if (hasAny(typesOf(acc, u), WK_ZONE) && st <= 1) next = 1;
      else continue;
    }
    for (const x of [...(acc.adj.get(u) ?? [])].sort()) {
      reached.add(x);
      if (!seen.has(`${x}|${next}`)) {
        seen.add(`${x}|${next}`);
        q.push([x, next]);
      }
    }
  }
  return reached;
}

const ch1: CheckFn = (ri) => perUnit(ri, (u, acc) => {
  if (roomCount(u.unitType) < 2) return { status: 'pass', message_de: 'Einzimmerwohnung: Dielenregel nicht anwendbar.', elementIds: [u.id] };
  const nbs = acc.adj.get(acc.root) ?? [];
  const bad = nbs.filter((n) => !hasAny(typesOf(acc, n), CIRCULATION));
  const diele = nbs.some((n) => typesOf(acc, n).has('DIELE'));
  if (!nbs.length) return { status: 'fail', message_de: 'Wohnung ohne Eingang im Zugangsgraphen.', elementIds: [u.id] };
  if (bad.length) return { status: 'fail', message_de: `Eingang führt direkt in ${bad.map((b) => label(acc, b)).join(', ')} statt in Diele/Flur.`, elementIds: [u.id, ...bad] };
  if (!diele) return { status: 'fail', message_de: 'Keine Diele unmittelbar hinter der Wohnungstür.', elementIds: [u.id] };
  return { status: 'pass', message_de: 'Wohnungstür führt in die Diele.', elementIds: [u.id] };
});

const ch2: CheckFn = (ri) => perUnit(ri, (u, acc) => {
  const forb = templateForbidden(u.unitType);
  const viol: string[] = [];
  const ids: Id[] = [];
  for (const e of [...acc.edges].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const ta = typesOf(acc, e.a);
    const tb = typesOf(acc, e.b);
    const hit = forb.find(([x, y]) => (ta.has(x) && tb.has(y)) || (ta.has(y) && tb.has(x)));
    // Nutzer 05.11.2026 (graph/variants 'arbeitszimmer'): a Zimmer may open to the Wohnküche / Essbereich (Arbeitszimmer
    // without a Flur of its own) – a door from a Wohnen without ESSEN/KUECHE stays forbidden
    const day = ta.has('ZIMMER') ? tb : ta;
    const arbeitszimmer = hit && [hit[0], hit[1]].sort().join('|') === 'WOHNEN|ZIMMER' && (day.has('WOHNKUECHE') || day.has('ESSEN'));
    if (hit && !arbeitszimmer) {
      viol.push(`${label(acc, e.a)}–${label(acc, e.b)} (${hit[0]}/${hit[1]})`);
      ids.push(e.a, e.b);
    }
  }
  return viol.length
    ? { status: 'fail', message_de: `Unzulässige Zugangsbeziehung: ${viol.join(', ')}.`, elementIds: [u.id, ...new Set(ids.filter((x) => x !== acc.root))], measured: viol.length, unit: 'count' }
    : { status: 'pass', message_de: 'Keine verbotenen Zugangsbeziehungen.', elementIds: [u.id] };
});

/**
 * C-H3 (RFC 011, D2): no pass-through rooms. Doors to the Freisitz never count (`inner()` drops FREISITZ neighbours:
 * a bedroom with a balcony door is not a Durchgangszimmer). Option „Durchgangszimmer vermeiden“
 * (ProjectOptions.avoidPassThrough, default on): off ⇒ the individual-room part is reported as info only, unless the
 * funding profile requires it (funding.noWalkThrough = 'muss', BY WFB 2023 Nr. 7.1); the Bad/WC part stays hard.
 * Wohnflur (RFC 014 § 4.2, WP-E4): a bedroom reached through Diele/Flur and one day room (Wohnküche as distributor to
 * a short Stichflur) is no „nur über einen anderen Raum erreichbar“ – the day room is the pass-through room, by design;
 * a Bad/WC only if another Bad/WC stays reachable over Diele/Flur alone (same rule as the certification).
 */
const ch3: CheckFn = (ri, P) => {
  const opts = resolveProjectOptions(ri.input.options);
  const fundingMuss = P.tryGet('funding.noWalkThrough') === 'muss';
  const relaxIndividual = !opts.avoidPassThrough && !fundingMuss;
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const acc = unitAccess(ri, u);
    const wk = wkVerteiler(acc);
    const reach: { has(id: Id): boolean } = wk ? wkZoneReach(acc) : cleanReach(acc);
    const wfReach = wk ? (reach as Set<Id>) : wohnflurReach(acc);
    const sanViol: string[] = [];
    const sanIds: Id[] = [];
    const indViol: string[] = [];
    const indIds: Id[] = [];
    const allViol: string[] = [];
    const allIds: Id[] = [];
    const cleanSanitary = [...acc.nodes.keys()].some((id) => hasAny(typesOf(acc, id), SANITARY) && reach.has(id));
    const otherCleanSanitary = (except: Id) => [...acc.nodes.keys()].some((id) => id !== except && hasAny(typesOf(acc, id), SANITARY) && reach.has(id));
    // RFC 021: an Ankleide (ABSTELL off the bedroom, extension node 'ak') belongs to its bedroom like an en-suite bath
    const ankleide = new Set(u.rooms.filter((r) => r.variant === 'ANKLEIDE' || r.tag === ANKLEIDE_TAG).map((r) => r.id));
    for (const id of [...acc.nodes.keys()].sort()) {
      if (ankleide.has(id)) continue;
      const types = typesOf(acc, id);
      if (!hasAny(types, PRIVATE) || hasAny(types, new Set(['WOHNEN', 'WOHNKUECHE', 'DIELE', 'FLUR']))) continue;
      const nbs = inner(acc, id);
      const isSanitary = hasAny(types, SANITARY) && !hasAny(types, BEDROOM);
      const ensuite = isSanitary && nbs.some((n) => hasAny(typesOf(acc, n), BEDROOM)) && cleanSanitary;
      // bedrooms: doors to (en-suite) sanitary rooms do not make them Durchgangszimmer
      const relevant = isSanitary ? nbs : nbs.filter((n) => !ankleide.has(n) && !(hasAny(typesOf(acc, n), SANITARY) && !hasAny(typesOf(acc, n), BEDROOM)));
      const [viol, ids] = isSanitary ? [sanViol, sanIds] : [indViol, indIds];
      let msg: string | null = null;
      if (relevant.length > 1 && !ensuite) msg = `${label(acc, id)} ist Durchgangsraum (${relevant.length} Zugänge)`;
      else if (!reach.has(id) && !ensuite && !(wfReach.has(id) && (!isSanitary || otherCleanSanitary(id)))) msg = `${label(acc, id)} nur über einen anderen Raum erreichbar`;
      if (msg) {
        viol.push(msg);
        ids.push(id);
        allViol.push(msg);
        allIds.push(id);
      }
    }
    const note = fundingMuss && !opts.avoidPassThrough ? ' Förderbedingung: keine Durchgangs-Individualräume (bleibt verbindlich, auch wenn die Option „Durchgangszimmer vermeiden“ aus ist).' : '';
    if (!relaxIndividual) {
      out.push(allViol.length
        ? { status: 'fail', message_de: `${allViol.join('; ')}.${note}`, elementIds: [u.id, ...allIds], measured: allIds.length, unit: 'count', idSuffix: u.id }
        : { status: 'pass', message_de: 'Keine Durchgangszimmer; Individual- und Sanitärräume über Diele/Flur erschlossen (Tür zum Freisitz zählt nicht).', elementIds: [u.id], idSuffix: u.id });
      continue;
    }
    // option off: the Bad/WC part stays hard, the individual rooms are only reported (info)
    out.push(sanViol.length
      ? { status: 'fail', message_de: `${sanViol.join('; ')}.`, elementIds: [u.id, ...sanIds], measured: sanIds.length, unit: 'count', idSuffix: u.id }
      : { status: 'pass', message_de: 'Bad/WC über Diele/Flur erschlossen (Option „Durchgangszimmer vermeiden“ aus).', elementIds: [u.id], idSuffix: u.id });
    if (indViol.length) {
      out.push({
        status: 'fail',
        message_de: `${indViol.join('; ')} – nur Hinweis, Option „Durchgangszimmer vermeiden“ ist aus.`,
        elementIds: [u.id, ...indIds], measured: indIds.length, unit: 'count', idSuffix: `${u.id}+individual`, severityCap: 'info',
      });
    }
  }
  return out;
};

const ch4: CheckFn = (ri) => perUnit(ri, (u, acc) => {
  const reach: { has(id: Id): boolean } = wkVerteiler(acc) ? wkZoneReach(acc) : cleanReach(acc);
  const ok = [...acc.nodes.keys()].some((id) => hasAny(typesOf(acc, id), SANITARY) && reach.has(id));
  return ok
    ? { status: 'pass', message_de: 'Bad/WC direkt von Diele oder Flur erreichbar.', elementIds: [u.id] }
    : { status: 'fail', message_de: 'Kein Bad/WC direkt von Diele oder Flur erreichbar.', elementIds: [u.id] };
});

function minDist(acc: UnitAccess, a: ReadonlySet<UnitNodeType>, b: ReadonlySet<UnitNodeType>): number {
  const from = [...acc.nodes.keys()].filter((id) => hasAny(typesOf(acc, id), a));
  const to = new Set([...acc.nodes.keys()].filter((id) => hasAny(typesOf(acc, id), b)));
  if (!from.length || !to.size) return Number.POSITIVE_INFINITY;
  const d = bfs(acc, from);
  let best = Number.POSITIVE_INFINITY;
  for (const id of to) best = Math.min(best, d.get(id) ?? Number.POSITIVE_INFINITY);
  return best;
}

const ch5: CheckFn = (ri) => perUnit(ri, (u, acc) => {
  if (roomCount(u.unitType) < 2) return { status: 'pass', message_de: 'Einzimmerwohnung: Küche–Essen–Wohnen nicht anwendbar.', elementIds: [u.id] };
  const K = KITCHEN;
  const E = new Set<UnitNodeType>(['ESSEN', 'WOHNKUECHE']);
  const W = new Set<UnitNodeType>(['WOHNEN', 'WOHNKUECHE']);
  const hasE = [...acc.nodes.keys()].some((id) => hasAny(typesOf(acc, id), E));
  // RFC 014 (U1): a closed kitchen reached from DIELE/FLUR (also as Essküche) is a normal solution
  const kitchens = [...acc.nodes.keys()].filter((id) => hasAny(typesOf(acc, id), K));
  const closedK = kitchens.some((id) => (acc.adj.get(id) ?? []).some((nb) => hasAny(typesOf(acc, nb), CIRCULATION)));
  const essInK = kitchens.some((id) => hasAny(typesOf(acc, id), E));
  const parts: string[] = [];
  if (hasE) {
    const ke = minDist(acc, K, E);
    const ew = minDist(acc, E, W);
    if (ke > 1 && !closedK) parts.push(`Küche–Essen Abstand ${Number.isFinite(ke) ? ke : '∞'}`);
    if (ew > 1 && !(closedK && essInK)) parts.push(`Essen–Wohnen Abstand ${Number.isFinite(ew) ? ew : '∞'}`);
  } else {
    const kw = minDist(acc, K, W);
    if (kw > 1 && !closedK) parts.push(`Küche–Wohnen Abstand ${Number.isFinite(kw) ? kw : '∞'}`);
  }
  return parts.length
    ? { status: 'fail', message_de: `Tagbereich nicht zusammenhängend: ${parts.join(', ')} (Soll ≤ 1).`, elementIds: [u.id] }
    : { status: 'pass', message_de: 'Küche, Essen und Wohnen unmittelbar verbunden.', elementIds: [u.id] };
});

/** C-H6 is the design-side cross reference of LBO-FENSTER / LBO-AUFENTHALT-FASSADE (enforced in construction and
 *  repair under the id C-H6). The posthoc verdict is issued ONCE under the statute ids – no double counting. */
const ch6: CheckFn = () => [];

const ch7: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const bedrooms = new Map(u.rooms.filter((r) => r.type === 'SCHLAFEN' || r.type === 'ZIMMER' || r.type === 'SCHALTZIMMER').map((r) => [r.id, r]));
    for (const w of [...u.windows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const room = bedrooms.get(w.roomId);
      // RFC 023 (Nutzer 06.11.2026): the Zimmer at the gallery of the 4-Zi middle is accepted in the schematic plan –
      // a recess of the gallery or of the room follows in the design development, where the gallery is deep enough
      if (w.onGallery && room && isGalleryRecess(u.patternId ?? '', room.tag)) {
        out.push({ status: 'pass', message_de: `${room.label_de} am Laubengang (schematisch; Aussparung oder Rücksprung in der weiteren Planung).`, elementIds: [room.id, w.id], idSuffix: w.id });
        continue;
      }
      if (w.onGallery && room) out.push({ status: 'fail', message_de: `${room.label_de} hat ein Fenster zum Laubengang.`, elementIds: [room.id, w.id], idSuffix: w.id });
    }
  }
  if (!out.length) out.push({ status: 'pass', message_de: 'Kein Schlafraumfenster zum Laubengang.' });
  return out;
};

/** Shafts of a unit (review round 2: its own shafts u.shaftIds, not any shaft of the floor). */
export function ownShafts(ri: RuleInput, u: DetailedUnit): Rect[] {
  const own = new Set(u.shaftIds);
  const rs = ri.floor.shafts.filter((s) => own.has(s.id)).map((s) => s.rect);
  // no (resolvable) own shaft id: every shaft of the floor incl. core shafts (units served by a core riser)
  return rs.length ? rs : [...ri.floor.shafts.map((s) => s.rect), ...ri.floor.cores.flatMap((c) => c.shafts)];
}

export const rectGapL1 = (a: Rect, b: Rect): number => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);

const ch8: CheckFn = (ri, P) => {
  const lim = P.get('design.shaftMaxDist');
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const shafts = ownShafts(ri, u);
    for (const room of sortedRooms(u)) {
    const wc = roomHasType(u, room, SANITARY);
    const sink = roomHasType(u, room, KITCHEN);
    if (!wc && !sink) continue;
    const limM = wc ? lim.WC : lim.sink;
    if (!shafts.length) {
      out.push({ status: 'fail', message_de: `${room.label_de}: kein eigener Installationsschacht der Wohnung.`, elementIds: [room.id], idSuffix: room.id });
      continue;
    }
    let d = Number.POSITIVE_INFINITY;
    for (const r of room.axisRects) for (const s of shafts) {
      const dx = Math.max(0, s.x0 - r.x1, r.x0 - s.x1);
      const dy = Math.max(0, s.y0 - r.y1, r.y0 - s.y1);
      d = Math.min(d, dx + dy);
    }
    const ok = d <= limM * 1000;
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: `${room.label_de}: Abstand zum Schacht ${fm(d / 1000)} ${ok ? '≤' : '>'} ${fm(limM)} (${wc ? 'WC' : 'Spüle'}).`,
      elementIds: [room.id], measured: r4(d / 1000), required: limM, unit: 'm', idSuffix: room.id,
    });
    }
  }
  if (!out.length) out.push({ status: 'pass', message_de: 'Keine Nassräume im Geschoss.' });
  return out;
};

/** Distance (mm, L1 between axis rects) up to which a wet room counts as „am Schacht“ – one wall in between. */
export const SHAFT_TOUCH_MM = 250;

/** EV-17 (review round 2, rules.json unitTemplates b–SCHACHT adj): a Bad or WC lies directly at the unit's own shaft. */
const ev17: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const shafts = ownShafts(ri, u);
    const wet = sortedRooms(u).filter((r) => r.type === 'BAD' || r.type === 'WC');
    if (!shafts.length || !wet.length) continue;
    let best = Number.POSITIVE_INFINITY;
    let bestRoom = wet[0] as (typeof wet)[number];
    for (const r of wet) for (const q of r.axisRects) for (const s of shafts) {
      const d = rectGapL1(q, s);
      if (d < best) { best = d; bestRoom = r; }
    }
    const ok = best <= SHAFT_TOUCH_MM;
    out.push(ok
      ? { status: 'pass', message_de: `${bestRoom.label_de} liegt direkt am Schacht der Wohnung.`, elementIds: [u.id, bestRoom.id], measured: r4(best / 1000), required: SHAFT_TOUCH_MM / 1000, unit: 'm', idSuffix: u.id }
      : { status: 'fail', message_de: `Kein Bad/WC direkt am Schacht der Wohnung (nächster Nassraum ${bestRoom.label_de} ${fm(best / 1000)} entfernt) – Fallleitung und Lüftung über Verzug.`, elementIds: [u.id, bestRoom.id], measured: r4(best / 1000), required: SHAFT_TOUCH_MM / 1000, unit: 'm', idSuffix: u.id });
  }
  return out;
};

const ch9: CheckFn = (ri, P) => {
  // RFC 011 (D1): the storage room is no longer part of the programme (project option, EV-STORAGE / B-09)
  const sepFrom = P.get('design.separateWcFromRooms');
  return sortedUnits(ri).map((u) => {
    const missing: string[] = [];
    if (!unitHasType(u, KITCHEN)) missing.push('Küche/Kochnische');
    if (!unitHasType(u, new Set(['BAD']))) missing.push('Bad');
    if (!u.freisitz.length && !u.rooms.some((r) => r.type === 'FREISITZ')) missing.push('Freisitz');
    if (roomCount(u.unitType) >= sepFrom && !unitHasType(u, new Set(['WC']))) missing.push(`separates WC (ab ${sepFrom} Zimmern)`);
    return missing.length
      ? { status: 'fail', message_de: `Raumprogramm unvollständig: ${missing.join(', ')}.`, elementIds: [u.id], measured: missing.length, unit: 'count', idSuffix: u.id }
      : { status: 'pass', message_de: 'Raumprogramm vollständig (Küche, Bad/WC, Freisitz).', elementIds: [u.id], idSuffix: u.id };
  });
};

export const GRAPH_CHECKS: Readonly<Record<string, CheckFn>> = {
  'C-H1': ch1,
  'C-H2': ch2,
  'C-H3': ch3,
  'C-H4': ch4,
  'C-H5': ch5,
  'C-H6': ch6,
  'C-H7': ch7,
  'C-H8': ch8,
  'C-H9': ch9,
  'EV-17': ev17,
};
