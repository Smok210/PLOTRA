import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Rejection } from '@/model';
import { makeId } from './ids';
import { safetyBrake, workCounter } from './budget';
import { BUDGETS, resolveBudget } from './budgets';
import { InvariantError, ProfileMissingError, RulesSchemaError, invariant } from './errors';
import { aggregateRejections, rejection, trace } from './trace';
import { byKey, cmpStr, desc, sortedKeys, stableSortBy } from './sort';
import { fmtM, fmtM2, fmtNum, fmtPct } from './format';

describe('ids', () => {
  it('joins parts deterministically', () => {
    expect(makeId('room', 'u2', 's')).toBe('room:u2:s');
    expect(makeId('x', 0, -0, 3)).toBe('x:0:0:3');
    expect(() => makeId('')).toThrow();
    expect(() => makeId('a', Infinity)).toThrow();
  });
});

describe('budget', () => {
  it('workCounter refuses beyond the limit without consuming', () => {
    const w = workCounter(3);
    expect([w.spend(), w.spend(), w.spend()]).toEqual([true, true, true]);
    expect(w.exhausted).toBe(true);
    expect(w.spend()).toBe(false);
    expect(w.used).toBe(3);
    const v = workCounter(10);
    expect(v.spend(7)).toBe(true);
    expect(v.spend(4)).toBe(false);
    expect(v.exhausted).toBe(true);
    expect(v.used).toBe(7);
    expect(() => workCounter(-1)).toThrow();
  });
  it('safetyBrake is sticky and uses the injected clock', () => {
    let t = 0;
    const b = safetyBrake(100, () => t);
    expect(b.hit()).toBe(false);
    t = 100;
    expect(b.hit()).toBe(true);
    t = 0;
    expect(b.hit()).toBe(true);
    expect(b.wasHit).toBe(true);
  });
  it('safetyBrake default clock works', () => {
    expect(safetyBrake(Number.POSITIVE_INFINITY).hit()).toBe(false);
    expect(safetyBrake(-1).hit()).toBe(true);
  });
});

describe('budgets', () => {
  it('defaults per effort (module-contracts §4.2)', () => {
    expect(BUDGETS.normal).toEqual({ maxSkeletons: 12, maxPartitionsPerSkeleton: 6, maxExpansionsPerContext: 20_000, maxRepairNodes: 4_096, maxPolishSweeps: 60, derivationsPerContext: 3, floorBeam: 6, safetyMs: 15_000 });
    expect(BUDGETS.fast.maxSkeletons).toBe(6);
    expect(BUDGETS.thorough.safetyMs).toBe(60_000);
    expect(Object.isFrozen(BUDGETS.normal)).toBe(true);
  });
  it('resolveBudget applies defined overrides and validates', () => {
    const b = resolveBudget('fast', { floorBeam: 9, maxSkeletons: undefined });
    expect(b.floorBeam).toBe(9);
    expect(b.maxSkeletons).toBe(6);
    expect(BUDGETS.fast.floorBeam).toBe(4);
    expect(() => resolveBudget('normal', { floorBeam: 0 })).toThrow(InvariantError);
    expect(() => resolveBudget('normal', { floorBeam: 1.5 })).toThrow(InvariantError);
  });
});

describe('errors', () => {
  it('carry data and names', () => {
    const e = new ProfileMissingError('law.rescueWindow');
    expect(e.key).toBe('law.rescueWindow');
    expect(e.name).toBe('ProfileMissingError');
    expect(e).toBeInstanceOf(Error);
    const r = new RulesSchemaError('roomTypes.BAD', 'minArea fehlt');
    expect(r.path).toBe('roomTypes.BAD');
    expect(r.message).toContain('minArea');
    expect(() => invariant(false, 'kaputt')).toThrow(InvariantError);
    expect(() => invariant(1, () => 'nie')).not.toThrow();
  });
});

describe('trace / rejection', () => {
  it('trace omits undefined params', () => {
    const t = trace('skeleton', 'X', 'Text', ['A-14']);
    expect(t).toEqual({ stage: 'skeleton', code: 'X', message_de: 'Text', refs: ['A-14'] });
    expect('params' in t).toBe(false);
    expect(trace('plate', 'Y', 'T', [], { d: 1 }).params).toEqual({ d: 1 });
  });
  it('rejection drops undefined extras', () => {
    const r = rejection('derive', 'k', 'LBO-FENSTER', 'zu klein', { measured: 1, required: undefined });
    expect(r).toEqual({ stage: 'derive', key: 'k', ruleId: 'LBO-FENSTER', message_de: 'zu klein', count: 1, measured: 1 });
  });
  it('aggregateRejections sums counts, keeps smallest key, sorts count desc then key', () => {
    const rs: Rejection[] = [
      rejection('derive', 'b', 'R1', 'm1'),
      rejection('derive', 'a', 'R1', 'm1', { measured: 5 }),
      rejection('derive', 'c', 'R2', 'm2'),
      { ...rejection('derive', 'z', 'R3', 'm3'), count: 2 },
      rejection('repair', 'a', 'R1', 'm1'),
    ];
    const out = aggregateRejections(rs);
    expect(out.map((r) => [r.key, r.ruleId, r.stage, r.count])).toEqual([
      ['a', 'R1', 'derive', 2],
      ['z', 'R3', 'derive', 2],
      ['a', 'R1', 'repair', 1],
      ['c', 'R2', 'derive', 1],
    ]);
    expect(out[0]?.measured).toBe(5);
    expect(rs[1]?.count).toBe(1); // input not mutated
  });
  it('property: aggregateRejections is order independent and preserves the total count', () => {
    const arb = fc.array(
      fc.record({ key: fc.constantFrom('a', 'b', 'c'), ruleId: fc.constantFrom('R1', 'R2'), msg: fc.constantFrom('x', 'y'), count: fc.integer({ min: 1, max: 5 }) }),
      { maxLength: 30 },
    );
    fc.assert(
      fc.property(arb, fc.integer(), (items, seed) => {
        const rs = items.map((i) => ({ ...rejection('derive', i.key, i.ruleId, i.msg), count: i.count }));
        const shuffled = [...rs].sort((p, q) => ((p.key.charCodeAt(0) * 31 + seed) % 7) - ((q.key.charCodeAt(0) * 31 + seed) % 7));
        expect(aggregateRejections(shuffled)).toEqual(aggregateRejections(rs));
        expect(aggregateRejections(rs).reduce((s, r) => s + r.count, 0)).toBe(rs.reduce((s, r) => s + r.count, 0));
      }),
    );
  });
});

describe('sort', () => {
  it('byKey compares numbers numerically and strings by code units', () => {
    expect([10, 9, 100].sort(byKey((x) => x))).toEqual([9, 10, 100]);
    expect(['b', 'B', 'ä', 'a'].sort(byKey((x) => x))).toEqual(['B', 'a', 'b', 'ä']);
    expect(cmpStr('a', 'a')).toBe(0);
  });
  it('stableSortBy is stable, in place and multi-key', () => {
    const a = [
      { k: 1, id: 'c' },
      { k: 0, id: 'b' },
      { k: 1, id: 'a' },
      { k: 0, id: 'a' },
    ];
    const res = stableSortBy(a, byKey((x) => x.k));
    expect(res).toBe(a);
    expect(a.map((x) => x.id)).toEqual(['b', 'a', 'c', 'a']);
    stableSortBy(a, desc(byKey((x) => x.k)), byKey((x) => x.id));
    expect(a.map((x) => `${x.k}${x.id}`)).toEqual(['1a', '1c', '0a', '0b']);
  });
  it('sortedKeys', () => {
    expect(sortedKeys({ b: 1, a: 2, C: 3 })).toEqual(['C', 'a', 'b']);
  });
});

describe('format (de-DE)', () => {
  it('formats metres, areas and percentages with decimal comma', () => {
    expect(fmtM(12300)).toBe('12,30 m');
    expect(fmtM(12345, 3)).toBe('12,345 m');
    expect(fmtM2(14.25)).toBe('14,25 m²');
    expect(fmtM2(1234.5)).toBe('1.234,50 m²');
    expect(fmtPct(0.125)).toBe('12,5 %');
    expect(fmtNum(-0.001, 2)).toBe('0,00');
    expect(fmtNum(2, 0)).toBe('2');
  });
});
