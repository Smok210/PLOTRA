/**
 * Phase E Fixer 1: design deviations become an explicit Sonderlösung (U4), implausible variants are not proposed while
 * another exists, Sonderlösungen rank after regular variants, and „ungewöhnlich“ follows its definition.
 */
import { describe, expect, it } from 'vitest';
import type { Candidate, OrganisationClass, Variant } from '@/model';
import { makeVariantZ2, makeVariantZ2Plausible } from '../../test/fixtures/builders';
import { designDeviationList, hasSevereDeviation, sonderloesungOf, ROOM_DEVIATION_M2, UNIT_DEVIATION_M2 } from './deviations';
import { selectVariants } from './select';
import { isUngewoehnlich } from './profiles';

function cand(base: Variant, id: string, S: number, cls: OrganisationClass, mut?: (v: Variant) => Variant): Candidate {
  const { rank: _r, flags: _f, ...rest } = base;
  void _r; void _f;
  const dx = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 125;
  let v = {
    ...rest,
    id,
    organisationClass: cls,
    floor: {
      ...rest.floor,
      units: rest.floor.units.map((u) => ({ ...u, organisationClass: cls })),
      cores: rest.floor.cores.map((c, i) => (i === 0 ? { ...c, placement: { ...c.placement, rect: { ...c.placement.rect, x0: c.placement.rect.x0 + dx } } } : c)),
    },
    decisionPath: { ...rest.decisionPath, partitionId: id },
    score: { ...rest.score, S, S_geo: S, G: 1 },
  } as Variant;
  if (mut) v = mut(v);
  return { variant: v };
}

const bigSchlafen = (v: Variant): Variant => ({
  ...v,
  floor: { ...v.floor, units: v.floor.units.map((u) => ({ ...u, rooms: u.rooms.map((r) => (r.type === 'SCHLAFEN' ? { ...r, areaNet: 67.5 } : r)) })) },
});
const circ = (ratio: number) => (v: Variant): Variant => ({
  ...v,
  floor: { ...v.floor, units: v.floor.units.map((u) => ({ ...u, metrics: { ...u.metrics, circRatio: ratio } })) },
});
/** RFC 022: Diele/Flur grown so that they alone make `ratio` of the unit's NWF (the hard gate counts rooms only). */
const circRooms = (ratio: number) => (v: Variant): Variant => ({
  ...v,
  floor: {
    ...v.floor,
    units: v.floor.units.map((u) => {
      const isC = (t: string) => t === 'DIELE' || t === 'FLUR';
      const n = u.rooms.reduce((a, r) => a + r.areaNet, 0);
      const c = u.rooms.filter((r) => isC(r.type)).reduce((a, r) => a + r.areaNet, 0);
      const x = (ratio * (n - c)) / (1 - ratio);
      let done = false;
      const rooms = u.rooms.map((r) => {
        if (!isC(r.type)) return r;
        if (done) return { ...r, areaNet: 0 };
        done = true;
        return { ...r, areaNet: x };
      });
      return { ...u, rooms, metrics: { ...u.metrics, circRatio: ratio } };
    }),
  },
});

describe('design deviations → Sonderlösung (Fixer 1)', () => {
  it('lists every deviation with unit, rule and German reason; a plausible plan has none', () => {
    const v = makeVariantZ2();
    const devs = designDeviationList(v, new Set());
    expect(devs.length).toBeGreaterThan(0);
    for (const d of devs) {
      expect(d.unitId).toBeDefined();
      expect(d.begruendung_de.length).toBeGreaterThan(10);
      expect(['entwurf', 'buero']).toContain(d.klasse);
    }
    expect(devs.map((d) => d.ruleId)).toContain('ENTWURF-WOHNUNGSGROESSE');
    expect(sonderloesungOf(v, new Set())?.deviations.length).toBe(devs.length);
    expect(designDeviationList(makeVariantZ2Plausible(), new Set())).toEqual([]);
    expect(sonderloesungOf(makeVariantZ2Plausible(), new Set())).toBeUndefined();
  });

  it('a 67,5-m² Schlafen or a 26 % circulation share is severe; 20 % is a listed deviation only', () => {
    const p = makeVariantZ2Plausible();
    expect(hasSevereDeviation(p)).toBe(false);
    expect(hasSevereDeviation(bigSchlafen(p))).toBe(true);
    expect(hasSevereDeviation(circRooms(0.26)(p))).toBe(true);
    // RFC 022: a share above 22 % only through the path strip of a Wohnküche als Verteiler is not severe
    expect(hasSevereDeviation(circ(0.26)(p))).toBe(false);
    expect(hasSevereDeviation(circ(0.2)(p))).toBe(false);
    expect(designDeviationList(circ(0.2)(p), new Set()).map((d) => d.ruleId)).toContain('ENTWURF-ERSCHLIESSUNG');
  });

  it('selection: implausible variants are dropped while others exist, Sonderlösungen are flagged and weighed by S (RFC 019)', () => {
    const P = makeVariantZ2Plausible();
    const pool = [
      cand(P, 'v:huge', 0.99, 'zentral', bigSchlafen),
      cand(P, 'v:circ', 0.95, 'zentral', circ(0.2)),
      cand(P, 'v:ok1', 0.8, 'zentral'),
      cand(P, 'v:ok2', 0.79, 'linear'),
    ];
    const sel = selectVariants(pool, { n: 4, lambda: 0.35, exploration: false, paretoMax: 2, nicheCap: 4, allowSonderloesung: true });
    const ids = sel.map((v) => v.id);
    expect(ids).not.toContain('v:huge');
    // RFC 019: a Sonderlösung is weighed by S (its deviations lower its groups), no longer ranked after every regular one
    expect(ids).toContain('v:circ');
    // with „Sonderlösungen zulassen“ off it only fills the list, ranked last
    const off = selectVariants(pool, { n: 4, lambda: 0.35, exploration: false, paretoMax: 2, nicheCap: 4, allowSonderloesung: false }).map((v) => v.id);
    expect(off[off.length - 1]).toBe('v:circ');
    const c = sel.find((v) => v.id === 'v:circ')!;
    expect(c.sonderloesung?.deviations.some((d) => d.ruleId === 'ENTWURF-ERSCHLIESSUNG')).toBe(true);
    expect(sel.find((v) => v.id === 'v:ok1')!.sonderloesung).toBeUndefined();
    // golden-style guard: no regular variant has a room above its cap or a unit above its area cap
    for (const v of sel.filter((x) => !x.sonderloesung)) {
      for (const u of v.floor.units) {
        expect(u.rooms.reduce((a, r) => a + r.areaNet, 0)).toBeLessThanOrEqual(UNIT_DEVIATION_M2[u.unitType] ?? Infinity);
        for (const r of u.rooms) expect(r.areaNet).toBeLessThanOrEqual(ROOM_DEVIATION_M2[r.type] ?? Infinity);
      }
    }
    // exploration shows the implausible one (as a Sonderlösung)
    const ex = selectVariants(pool, { n: 4, lambda: 0.35, exploration: true, paretoMax: 2, nicheCap: 4, allowSonderloesung: true });
    expect(ex.find((v) => v.id === 'v:huge')?.sonderloesung).toBeDefined();
  });

  it('when every variant is a Sonderlösung the list is still filled and the Pareto front is kept', () => {
    const Z = makeVariantZ2();
    const pool = [cand(Z, 'v:a', 0.9, 'zentral'), cand(Z, 'v:b', 0.8, 'linear')];
    const sel = selectVariants(pool, { n: 2, lambda: 0.35, exploration: false, paretoMax: 2, nicheCap: 2 });
    expect(sel.length).toBe(2);
    expect(sel.every((v) => v.sonderloesung)).toBe(true);
    expect(sel.some((v) => v.flags.pareto)).toBe(true);
  });
});

describe('profile „ungewöhnlich“ strictly by definition (Fixer 1)', () => {
  const P = makeVariantZ2Plausible();
  it('same organisation class as rank 1, no Sonderlösung, no Vorbild ⇒ not „ungewöhnlich“', () => {
    const v = cand(P, 'v:x', 0.9, 'zentral').variant;
    expect(isUngewoehnlich(v, 'zentral', 'zentral', 0.9)).toBe(false);
    expect(isUngewoehnlich(v, 'wohnflur', 'zentral', 0.9)).toBe(true);
    expect(isUngewoehnlich(v, 'zentral', undefined, 0.9)).toBe(false);
    // outside 90 % of the best score: never
    expect(isUngewoehnlich(v, 'wohnflur', 'zentral', 1.2)).toBe(false);
  });

  it('a unit after a Swiss Vorbild is „ungewöhnlich“ (same class)', () => {
    const v = cand(P, 'v:r', 0.9, 'zentral').variant;
    const u0 = v.floor.units[0]!;
    const withRef = {
      ...v,
      floor: { ...v.floor, units: [{ ...u0, trace: [...(u0.trace ?? []), { stage: 'derive', code: 'REFERENCE_APPLIED', message_de: 'Vorbild', refs: [], source: { kind: 'reference', id: 'REF', label_de: 'Vorbild' } } as never] }, ...v.floor.units.slice(1)] },
    };
    expect(isUngewoehnlich(withRef, 'zentral', 'zentral', 0.9)).toBe(true);
  });

  it('selection: variants of the rank-1 class are not tagged „ungewöhnlich“; another class is', () => {
    const pool = [cand(P, 'v:z1', 0.9, 'zentral'), cand(P, 'v:z2', 0.89, 'zentral'), cand(P, 'v:z3', 0.88, 'zentral'), cand(P, 'v:w', 0.86, 'wohnflur')];
    const sel = selectVariants(pool, { n: 4, lambda: 0.35, exploration: false, paretoMax: 0, nicheCap: 4 });
    for (const v of sel) expect(v.profiles?.includes('ungewoehnlich') ?? false, v.id).toBe(v.organisationClass === 'wohnflur');
  });
});

describe('Wohnflur guarantee (Fixer 1, U3b)', () => {
  it('a feasible Wohnflur variant is proposed even below 90 % of the best score', () => {
    const P = makeVariantZ2Plausible();
    const pool = [cand(P, 'v:l1', 0.9, 'linear'), cand(P, 'v:l2', 0.89, 'linear'), cand(P, 'v:z1', 0.88, 'zentral'), cand(P, 'v:z2', 0.87, 'zentral'), cand(P, 'v:w', 0.5, 'wohnflur')];
    const sel = selectVariants(pool, { n: 3, lambda: 0.35, exploration: false, paretoMax: 0, nicheCap: 6 });
    expect(sel.map((v) => v.id)).toContain('v:w');
  });
});
