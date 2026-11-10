// RFC 014 (Phase E) in score/: mix policy (U2), s_circ_waste (U3b), organisation classes and novelty (E3), profiles
// (E4), Sonderlösungen in the selection.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Candidate, DetailedUnit, Door, OrganisationClass, Room, ScoreTermId, SonderloesungInfo, Variant } from '@/model';
import { mulberry32 } from '@/core';
import { makeGenInput, makePlate25x13, makeProfileView, makeDetailedFloorZ2, makeVariantZ2, makeVariantZ2Plausible } from '../../test/fixtures/builders';
import {
  MIX_POLICY, NOVELTY_RULES, OPT_MIX_STRICT, OPT_SONDERLOESUNGEN, PASSAGE_CLEAR_WIDTH, PROFILE_RULES, STICH_MAX_OVERSHOOT, STICH_MIN_WINDOW_WIDTH, circWaste,
  circWasteParams, computeMetrics, mixPolicyOf, organisationClassOfGraph, rescore, selectVariants, signature, terms, weightedJaccard,
} from './index';
import { makeRulesJson } from '../../test/fixtures/builders';

interface RulesFile {
  mixPolicy: { default: unknown; strict: unknown };
  circulation: { passage: { clearWidth: unknown }; stich: { maxOvershoot: number; minWindowWidth: number }; waste: { share: number } };
  variantProfiles: {
    flaecheneffizient: { criteria: { rankBy: unknown; topShare: number } };
    gutOrganisiert: { criteria: { min: unknown; graphParts: unknown } };
    ungewoehnlich: { criteria: { minRelScore: number; anyOf: string[] } };
  };
  organisation: { novelty: { lambdaOrganisation: number; minDistinctClasses: number; withinRelScore: number } };
  scoring: { terms: { id: string; formula: string }[] };
}
const RULES = JSON.parse(readFileSync(resolve(__dirname, '../data/rules.json'), 'utf8')) as RulesFile;

describe('constants mirror rules.json 1.3.0 (score/ must not import rules/)', () => {
  it('mixPolicy, circulation, variantProfiles, organisation.novelty', () => {
    expect(MIX_POLICY.default).toEqual(RULES.mixPolicy.default);
    expect(MIX_POLICY.strict).toEqual(RULES.mixPolicy.strict);
    expect(mixPolicyOf(true, makeRulesJson())).toEqual(RULES.mixPolicy.strict);
    expect(PASSAGE_CLEAR_WIDTH).toEqual(RULES.circulation.passage.clearWidth);
    expect(STICH_MAX_OVERSHOOT).toBe(RULES.circulation.stich.maxOvershoot);
    expect(STICH_MIN_WINDOW_WIDTH).toBe(RULES.circulation.stich.minWindowWidth);
    expect(terms.CIRC_WASTE_SHARE).toBe(RULES.circulation.waste.share);
    expect(PROFILE_RULES.flaecheneffizient.rankBy).toEqual(RULES.variantProfiles.flaecheneffizient.criteria.rankBy);
    expect(PROFILE_RULES.flaecheneffizient.topShare).toBe(RULES.variantProfiles.flaecheneffizient.criteria.topShare);
    expect(PROFILE_RULES.gutOrganisiert.min).toEqual(RULES.variantProfiles.gutOrganisiert.criteria.min);
    expect(PROFILE_RULES.gutOrganisiert.graphParts).toEqual(RULES.variantProfiles.gutOrganisiert.criteria.graphParts);
    expect(PROFILE_RULES.ungewoehnlich.minRelScore).toBe(RULES.variantProfiles.ungewoehnlich.criteria.minRelScore);
    expect(RULES.variantProfiles.ungewoehnlich.criteria.anyOf).toContain(`s_novelty>=${PROFILE_RULES.ungewoehnlich.minNovelty}`);
    expect(NOVELTY_RULES.lambdaOrganisation).toBe(RULES.organisation.novelty.lambdaOrganisation);
    expect(NOVELTY_RULES.minDistinctClasses).toBe(RULES.organisation.novelty.minDistinctClasses);
    expect(NOVELTY_RULES.withinRelScore).toBe(RULES.organisation.novelty.withinRelScore);
    // s_circ break points of the rules.json formula
    const f = RULES.scoring.terms.find((t) => t.id === 's_circ')!.formula;
    expect(f).toContain(`clamp((${terms.S_CIRC_ZERO}-c)/${terms.S_CIRC_ZERO - terms.S_CIRC_FULL},0,1)`);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// s_circ_waste
// ---------------------------------------------------------------------------------------------------------------------

function room(id: string, type: Room['type'], rects: Room['axisRects'], zone: Room['zone'] = 'circulation'): Room {
  const a = rects.reduce((s, q) => s + ((q.x1 - q.x0) * (q.y1 - q.y0)) / 1e6, 0);
  return {
    id, unitId: 'unit:t', tag: id, type, mergedTags: [id], axisRects: rects, polygonNet: { outer: [], holes: [] } as unknown as Room['polygonNet'],
    areaNet: a, areaWoFlV: a, minWidth: 0, habitable: type !== 'DIELE' && type !== 'FLUR', zone, facadeLength: 0, facadeIds: [], label_de: type,
  };
}
function door(id: string, between: [string, string], x: number, y: number, wallId: string, kind: Door['kind'] = 'interior'): Door {
  return { id, wallId, between, center: { x, y }, clearWidth: 800, roughWidth: 885, hinge: 'a', swing: 'in', swingInto: between[1], kind, accessEdge: null };
}

/** Diele 2 × 2 m with the entrance at the south, Flur 1,25 m wide to the east, two bedroom doors near its start. */
function stichUnit(flurEnd: number, withWindow = false): Pick<DetailedUnit, 'rooms' | 'doors' | 'openings' | 'windows' | 'probes' | 'entranceDoorId'> {
  return {
    rooms: [
      room('d', 'DIELE', [{ x0: 0, y0: 0, x1: 2000, y1: 2000 }]),
      room('fl', 'FLUR', [{ x0: 2000, y0: 0, x1: flurEnd, y1: 1250 }]),
      room('z1', 'ZIMMER', [{ x0: 2000, y0: 1250, x1: 3500, y1: 5000 }], 'night'),
      room('z2', 'ZIMMER', [{ x0: 3500, y0: 1250, x1: 5000, y1: 5000 }], 'night'),
    ],
    doors: [
      door('e', ['d', 'EXT:t'], 1000, 0, 'w:south', 'entrance'),
      door('d:z1', ['fl', 'z1'], 2750, 1250, 'w:north'),
      door('d:z2', ['fl', 'z2'], 4000, 1250, 'w:north'),
    ],
    openings: [{ id: 'o', wallId: null, between: ['d', 'fl'], seg: { a: { x: 2000, y: 0 }, b: { x: 2000, y: 1250 } }, width: 1250, accessEdge: null }],
    windows: withWindow ? [{ id: 'win', wallId: 'w:east', roomId: 'fl', roughWidth: 1010, roughHeight: 1385, azimuth: 90, sill: 0, isRescue: false, isFrenchDoor: false, onGallery: false, center: { x: flurEnd, y: 625 } }] : [],
    probes: [],
    entranceDoorId: 'e',
  };
}
const WALLS = [
  { id: 'w:south', a: { x: 0, y: 0 }, b: { x: 20000, y: 0 } },
  { id: 'w:north', a: { x: 2000, y: 1250 }, b: { x: 20000, y: 1250 } },
];

describe('s_circ_waste (RFC 014 U3b, EV-FLUR-STICH)', () => {
  const P = makeProfileView('SN');
  const params = circWasteParams(P);

  it('a Flur pulled 5 m past the last door is a dead end; the shortened Stichflur has (almost) no waste', () => {
    const long = circWaste(stichUnit(10000), WALLS, params);
    const short = circWaste(stichUnit(4750), WALLS, params);
    expect(long.deadEndRoomIds).toEqual(['fl']);
    expect(long.deadEndM2).toBeGreaterThan(5);
    expect(long.wasteM2).toBeGreaterThan(2 * 5); // dead end counts as overshoot and as area outside the corridor
    expect(short.deadEndM2).toBe(0);
    expect(short.wasteM2).toBeLessThan(0.5);
    expect(terms.sCircWaste(long.wasteM2, 80)).toBe(0);
    expect(terms.sCircWaste(short.wasteM2, 80)).toBeGreaterThan(0.75);
  });

  it('a window at the corridor end is a purpose: no dead end, but the area still counts as outside the corridor', () => {
    const w = circWaste(stichUnit(10000, true), WALLS, params);
    expect(w.deadEndM2).toBe(0);
    expect(w.outsideM2).toBeGreaterThan(5);
  });

  it('review r0-3: a window elsewhere in the Diele does not excuse the Flur dead end', () => {
    const u = stichUnit(10000);
    u.windows = [{ id: 'win', wallId: 'w:west', roomId: 'd', roughWidth: 1010, roughHeight: 1385, azimuth: 270, sill: 0, isRescue: false, isFrenchDoor: false, onGallery: false, center: { x: 0, y: 1000 } }];
    const w = circWaste(u, WALLS, params);
    expect(w.deadEndRoomIds).toEqual(['fl']);
    expect(w.deadEndM2).toBeGreaterThan(5);
  });

  it('review r0-3: an open alcove of the Diele („Dielennische (offen)“) is circulation and its end a dead end', () => {
    const u = stichUnit(4750);
    u.rooms = [...u.rooms, { ...room('a', 'ABSTELL', [{ x0: 4750, y0: 0, x1: 10000, y1: 1250 }]), label_de: 'Dielennische (offen)' }];
    u.openings = [...u.openings, { id: 'o2', wallId: null, between: ['fl', 'a'], seg: { a: { x: 4750, y: 0 }, b: { x: 4750, y: 1250 } }, width: 1250, accessEdge: null }];
    u.probes = [{ roomId: 'a', kind: 'storageNiche', placements: [], pass: true, count: 0 }];
    const w = circWaste(u, WALLS, params);
    expect(w.deadEndRoomIds).toEqual(['a']);
    expect(w.deadEndM2).toBeGreaterThan(5);
    // a closed Abstellraum of the same size is no circulation
    u.rooms = u.rooms.map((r) => (r.id === 'a' ? { ...r, label_de: 'Abstellraum' } : r));
    expect(circWaste(u, WALLS, params).deadEndM2).toBe(0);
  });

  it('is deterministic and BF uses the 1,25-m strip at least (passage 1,20 m)', () => {
    expect(circWaste(stichUnit(10000), WALLS, params)).toEqual(circWaste(stichUnit(10000), WALLS, params));
    expect(circWasteParams(makeProfileView('SN', 'BF')).stripWidth).toBe(1250);
    expect(params.stripWidth).toBe(1250);
    expect(params.maxOvershoot).toBe(300);
    expect(params.minWindowWidth).toBe(900);
  });

  it('computeMetrics writes s_circ_waste per unit and the resolved options into reportOnly', () => {
    const v = makeVariantZ2();
    const ug = Object.fromEntries(v.floor.units.map((u) => [u.id, u.graphs]));
    const mi = { input: makeGenInput('G1-Z2-25x13', 'SN'), plate: makePlate25x13(), floor: makeDetailedFloorZ2(), unitGraphs: ug, floorGraph: v.floor.floorGraph, escape: [], pairTerms: {} };
    const m = computeMetrics(mi, makeProfileView('SN'));
    for (const u of Object.values(m.units)) {
      expect(u.terms.s_circ_waste).toBeGreaterThanOrEqual(0);
      expect(u.terms.s_circ_waste).toBeLessThanOrEqual(1);
    }
    expect(m.floor.reportOnly[OPT_MIX_STRICT]).toBe(0);
    expect(m.floor.reportOnly[OPT_SONDERLOESUNGEN]).toBe(0);
    const strict = computeMetrics({ ...mi, input: { ...mi.input, options: { mixStrict: true, templateVariants: 'sonderloesungen' } } }, makeProfileView('SN'));
    expect(strict.floor.reportOnly[OPT_MIX_STRICT]).toBe(1);
    expect(strict.floor.reportOnly[OPT_SONDERLOESUNGEN]).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// organisation classes
// ---------------------------------------------------------------------------------------------------------------------

function graph(types: Record<string, string>, edges: [string, string, string?][]) {
  return {
    root: 'EXT',
    nodes: [{ id: 'EXT', type: 'EXT' }, ...Object.entries(types).map(([id, type]) => ({ id, type }))] as never,
    edges: edges.map(([a, b, kind]) => ({ id: `${a}-${b}`, a, b, kind: kind ?? 'door', path: [] })) as never,
  };
}

describe('organisation class (RFC 014 E3)', () => {
  it('linear: Diele → Flur chain serves most rooms', () => {
    const g = graph({ d: 'DIELE', fl: 'FLUR', s: 'SCHLAFEN', z1: 'ZIMMER', z2: 'ZIMMER', b: 'BAD', w: 'WOHNEN', wc: 'WC' },
      [['EXT', 'd', 'entrance'], ['d', 'fl', 'open'], ['fl', 's'], ['fl', 'z1'], ['fl', 'z2'], ['fl', 'b'], ['d', 'w'], ['d', 'wc']]);
    expect(organisationClassOfGraph(g)).toBe('linear');
  });
  it('zentral: one Diele serves ≥ 75 % of the rooms', () => {
    const g = graph({ d: 'DIELE', s: 'SCHLAFEN', z: 'ZIMMER', b: 'BAD', w: 'WOHNEN' }, [['EXT', 'd', 'entrance'], ['d', 's'], ['d', 'z'], ['d', 'b'], ['d', 'w']]);
    expect(organisationClassOfGraph(g)).toBe('zentral');
  });
  it('wohnflur: the Flur is reached only through the living room (U3b) – the critique plan G5 was linear', () => {
    const g = graph({ d: 'DIELE', w: 'WOHNKUECHE', fl: 'FLUR', s: 'SCHLAFEN', z: 'ZIMMER', b: 'BAD', wc: 'WC' },
      [['EXT', 'd', 'entrance'], ['d', 'w', 'open'], ['d', 'wc'], ['w', 'fl'], ['fl', 's'], ['fl', 'z'], ['fl', 'b']]);
    expect(organisationClassOfGraph(g)).toBe('wohnflur');
  });
  it('dezentral: two circulation nodes with ≥ 2 rooms each, no Flur chain', () => {
    const g = graph({ d: 'DIELE', d2: 'DIELE', w: 'WOHNEN', k: 'KUECHE', s: 'SCHLAFEN', z: 'ZIMMER' },
      [['EXT', 'd', 'entrance'], ['d', 'w'], ['d', 'k'], ['d', 'd2', 'door'], ['d2', 's'], ['d2', 'z']]);
    expect(organisationClassOfGraph(g)).toBe('dezentral');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// selection: organisation diversity, novelty, profiles, Sonderlösungen, mix policy
// ---------------------------------------------------------------------------------------------------------------------

function shiftCore(cores: Variant['floor']['cores'], id: string): Variant['floor']['cores'] {
  const dx = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 125;
  return cores.map((c, i) => (i === 0 ? { ...c, placement: { ...c.placement, rect: { ...c.placement.rect, x0: c.placement.rect.x0 + dx } } } : c));
}

function cand(id: string, S: number, cls: OrganisationClass, extra: { t?: Partial<Record<ScoreTermId, number>>; sonder?: SonderloesungInfo; reportOnly?: Record<string, number> } = {}): Candidate {
  const base = makeVariantZ2Plausible();
  const { rank: _r, flags: _f, ...rest } = base;
  void _r; void _f;
  return {
    variant: {
      ...rest,
      id,
      organisationClass: cls,
      metrics: { ...rest.metrics, reportOnly: { ...rest.metrics.reportOnly, ...(extra.reportOnly ?? {}) } },
      floor: { ...rest.floor, units: rest.floor.units.map((u) => ({ ...u, organisationClass: cls })), cores: shiftCore(rest.floor.cores, id) },
      decisionPath: { ...rest.decisionPath, partitionId: id },
      score: { ...rest.score, S, S_geo: S, G: 1, terms: { ...rest.score.terms, s_eff: 0.5, s_circ: 0.5, s_circ_waste: 0.5, ...(extra.t ?? {}) } },
      ...(extra.sonder ? { sonderloesung: extra.sonder } : {}),
    },
  };
}

const SONDER: SonderloesungInfo = {
  label_de: 'Wohnen am Flurende', D: 0.2,
  deviations: [{ ruleId: 'C4-NACHTFLUR', klasse: 'buero', measured: 'nein', target: 'ja', delta: 0, sourceId: 'wohnen-am-flur', begruendung_de: 'kein Nachtflur' }],
};

describe('selection (RFC 014 E3/E4)', () => {
  const o = { n: 3, lambda: 0.35, exploration: false, paretoMax: 0, nicheCap: 6 };
  const pool = [
    cand('v:l1', 0.9, 'linear'), cand('v:l2', 0.895, 'linear'), cand('v:l3', 0.89, 'linear'), cand('v:l4', 0.885, 'linear'),
    cand('v:z', 0.84, 'zentral'), cand('v:w', 0.83, 'wohnflur'), cand('v:d', 0.5, 'dezentral'),
  ];

  it('signature: organisation tokens, topology instead of instance ids; party-wall tokens weigh half', () => {
    const s = signature(pool[0]!);
    expect(s).toContain('org:linear');
    expect(s.some((x) => x.startsWith('org0:linear'))).toBe(true);
    expect(s.some((x) => x.startsWith('topo0:'))).toBe(true);
    expect(s.some((x) => x.startsWith('inst'))).toBe(false);
    expect(weightedJaccard(new Set(['a', 'pw:x:1']), new Set(['a', 'pw:x:2']))).toBeCloseTo(1 / 2, 9);
    expect(weightedJaccard(new Set(['a', 'b']), new Set(['a', 'c']))).toBeCloseTo(1 / 3, 9);
  });

  it('shows min(3, available) organisation classes within 90 % of the best score – not four linear plans', () => {
    const sel = selectVariants(pool, o);
    expect(new Set(sel.map((v) => v.organisationClass))).toEqual(new Set(['linear', 'zentral', 'wohnflur']));
    expect(sel.map((v) => v.id)).not.toContain('v:d'); // 0,5 < 0,9 · 0,9
    for (let i = 1; i < sel.length; i++) expect(sel[i - 1]!.score.S).toBeGreaterThanOrEqual(sel[i]!.score.S);
  });

  it('s_novelty and profiles are set on the selected set; deterministic and order-independent', () => {
    const sel = selectVariants(pool, o);
    const by = Object.fromEntries(sel.map((v) => [v.id, v]));
    expect(by['v:w']!.score.terms.s_novelty).toBe(1);
    expect(by['v:w']!.profiles).toContain('ungewoehnlich');
    expect(by['v:l1']!.profiles).not.toContain('ungewoehnlich'); // the only linear one is new as well – but see below
    const ref = JSON.stringify(sel);
    const rng = mulberry32(3);
    for (let k = 0; k < 5; k++) expect(JSON.stringify(selectVariants(rng.shuffle([...pool]), o))).toBe(ref);
  });

  it('profile „flächeneffizient“ and „gut organisiert“ are tagged and at least one variant per profile is proposed', () => {
    const eff = cand('v:eff', 0.7, 'linear', { t: { s_eff: 1, s_circ: 1, s_circ_waste: 1 } });
    const sel = selectVariants([...pool, eff], o);
    expect(sel.map((v) => v.id)).toContain('v:eff');
    expect(sel.find((v) => v.id === 'v:eff')!.profiles).toContain('flaecheneffizient');
    const org = cand('v:org', 0.86, 'zentral', { t: { s_graph: 0.9, s_circ_waste: 1 } });
    const units = org.variant.floor.units.map((u) => ({ ...u, metrics: { ...u.metrics, graphParts: { ...u.metrics.graphParts, 'C-S2': 1, 'C-S6': 1 } } }));
    const org2: Candidate = { variant: { ...org.variant, floor: { ...org.variant.floor, units } } };
    const sel2 = selectVariants([...pool, org2], o);
    expect(sel2.find((v) => v.id === 'v:org')?.profiles).toContain('gutOrganisiert');
  });

  it('„Sonderlösungen zulassen“: a Sonderlösung is only proposed when the option was on (reportOnly) or explicitly allowed', () => {
    const off = cand('v:s', 0.95, 'zentral', { sonder: SONDER, reportOnly: { [OPT_SONDERLOESUNGEN]: 0 } });
    const offPool = [...pool.map((c) => ({ variant: { ...c.variant, metrics: { ...c.variant.metrics, reportOnly: { ...c.variant.metrics.reportOnly, [OPT_SONDERLOESUNGEN]: 0 } } } })), off];
    expect(selectVariants(offPool, o).map((v) => v.id)).not.toContain('v:s');
    const on = selectVariants(offPool, { ...o, allowSonderloesung: true });
    const s = on.find((v) => v.id === 'v:s')!;
    expect(s).toBeDefined();
    expect(s.sonderloesung).toEqual(SONDER);
    expect(s.profiles).toContain('ungewoehnlich');
    expect(s.profiles).not.toContain('flaecheneffizient');
  });

  it('mix strict is read from the candidates (reportOnly) and kept by rescore', () => {
    const v1 = makeVariantZ2();
    const strict = { ...v1, metrics: { ...v1.metrics, reportOnly: { ...v1.metrics.reportOnly, [OPT_MIX_STRICT]: 1 } } };
    const r1 = rescore([v1], makeRulesJson(), 'Default');
    const r2 = rescore([strict], makeRulesJson(), 'Default');
    // RFC 020: fixture mixPct 50; the mix part of programm is 0,3 (default) or 0,5 (strict), the unit size the rest
    const sc = r1[0]!.score;
    const size = sc.groupTerms!['s_wohnungsgroesse']!;
    expect(sc.groups!.programm).toBeCloseTo(0.7 * size + 0.3 * 0.5, 8);
    expect(r2[0]!.score.groups!.programm).toBeCloseTo(0.5 * size + 0.5 * 0.5, 8);
    expect(r1[0]!.organisationClass).toBeDefined();
    expect(r1[0]!.profiles).toBeDefined();
  });
});
