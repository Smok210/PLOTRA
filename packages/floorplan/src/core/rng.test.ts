import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { deriveSeed, mulberry32 } from './rng';

/** Independent reference implementation (original mulberry32 by Tommy Ettinger). */
function refMulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('mulberry32', () => {
  it('golden sequence for seed 42', () => {
    const r = mulberry32(42);
    const seq = Array.from({ length: 5 }, () => r.next());
    expect(seq.slice(0, 3)).toEqual([0.6011037519201636, 0.44829055899754167, 0.8524657934904099]);
    const ref = refMulberry32(42);
    expect(seq).toEqual(Array.from({ length: 5 }, () => ref()));
  });
  it('is deterministic and seed-sensitive', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const c = mulberry32(8);
    const xa = Array.from({ length: 20 }, () => a.next());
    expect(xa).toEqual(Array.from({ length: 20 }, () => b.next()));
    expect(xa).not.toEqual(Array.from({ length: 20 }, () => c.next()));
    expect(mulberry32(-1).seed).toBe(0xffffffff);
  });
  it('int/uniform/pick ranges', () => {
    const r = mulberry32(1);
    for (let i = 0; i < 1000; i++) {
      const k = r.int(3, 9);
      expect(Number.isInteger(k) && k >= 3 && k < 9).toBe(true);
      const u = r.uniform(-2, 5);
      expect(u >= -2 && u < 5).toBe(true);
    }
    expect(() => r.int(5, 5)).toThrow(RangeError);
    expect(() => r.pick([])).toThrow(RangeError);
    expect(['a', 'b', 'c']).toContain(r.pick(['a', 'b', 'c']));
  });
  it('int covers the whole range roughly uniformly', () => {
    const r = mulberry32(123);
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) counts[r.int(0, 4)]!++;
    for (const n of counts) expect(n).toBeGreaterThan(850);
  });
  it('shuffle is an in-place permutation', () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 50 }), fc.integer(), (arr, seed) => {
        const copy = [...arr];
        const res = mulberry32(seed).shuffle(copy);
        expect(res).toBe(copy);
        expect([...res].sort((a, b) => a - b)).toEqual([...arr].sort((a, b) => a - b));
      }),
    );
  });
  it('fork(key) = mulberry32(deriveSeed(seed, key)) and does not advance the parent', () => {
    const r = mulberry32(99);
    const f = r.fork('ctx');
    expect(f.seed).toBe(deriveSeed(99, 'ctx'));
    expect(r.next()).toBe(mulberry32(99).next());
  });
});

describe('deriveSeed', () => {
  it('returns uint32 and is stable', () => {
    const s = deriveSeed(20261030, 'ctx:abc');
    expect(s).toBe(deriveSeed(20261030, 'ctx:abc'));
    expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
  });
  it('distinguishes types, order and boundaries', () => {
    expect(deriveSeed(1)).not.toBe(deriveSeed('1'));
    expect(deriveSeed('a', 'b')).not.toBe(deriveSeed('b', 'a'));
    expect(deriveSeed('ab', 'c')).not.toBe(deriveSeed('a', 'bc'));
    expect(deriveSeed(0)).toBe(deriveSeed(-0));
    expect(() => deriveSeed(NaN)).toThrow(RangeError);
  });
  it('few collisions over 20 000 keys', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 20000; i++) seen.add(deriveSeed(42, `k${i}`));
    expect(seen.size).toBeGreaterThan(19990);
  });
});
