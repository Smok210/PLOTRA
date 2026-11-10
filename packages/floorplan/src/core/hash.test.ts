import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fnv1a32, hash64Hex, hashHex, stableStringify } from './hash';

describe('stableStringify', () => {
  it('sorts keys recursively and matches JSON for plain data', () => {
    expect(stableStringify({ b: 1, a: { d: [1, 2], c: 'x' } })).toBe('{"a":{"c":"x","d":[1,2]},"b":1}');
    expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
  });
  it('normalises -0, omits undefined members, maps undefined array items to null', () => {
    expect(stableStringify({ x: -0, y: undefined, z: [undefined, 1] })).toBe('{"x":0,"z":[null,1]}');
  });
  it('rejects NaN, Infinity, Map, Set, cycles', () => {
    expect(() => stableStringify(NaN)).toThrow();
    expect(() => stableStringify({ a: Infinity })).toThrow();
    expect(() => stableStringify(new Map())).toThrow();
    expect(() => stableStringify(new Set())).toThrow();
    const cyc: Record<string, unknown> = {};
    cyc['self'] = cyc;
    expect(() => stableStringify(cyc)).toThrow();
  });
  it('allows shared (non-cyclic) references', () => {
    const shared = { a: 1 };
    expect(stableStringify([shared, shared])).toBe('[{"a":1},{"a":1}]');
  });
  it('property: round-trips through JSON.parse and ignores key insertion order', () => {
    const reverseKeys = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(reverseKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reverseKeys((v as Record<string, unknown>)[k])])) : v;
    const noNegZero = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(noNegZero) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noNegZero(x)])) : Object.is(v, -0) ? 0 : v;
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const s = stableStringify(v);
        expect(JSON.parse(s)).toEqual(noNegZero(v));
        expect(stableStringify(reverseKeys(v))).toBe(s);
      }),
    );
  });
});

describe('fnv1a32 / hashHex', () => {
  it('known FNV-1a vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });
  it('hashes UTF-8 bytes (umlauts, astral)', () => {
    // 'ä' = C3 A4
    let h = 0x811c9dc5;
    for (const b of [0xc3, 0xa4]) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    expect(fnv1a32('ä')).toBe(h);
    expect(fnv1a32('😀')).not.toBe(fnv1a32('😁'));
  });
  it('hashHex is 8 hex chars and order-independent for objects', () => {
    expect(hashHex({ a: 1, b: 2 })).toMatch(/^[0-9a-f]{8}$/);
    expect(hashHex({ a: 1, b: 2 })).toBe(hashHex({ b: 2, a: 1 }));
    expect(hash64Hex('x')).toMatch(/^[0-9a-f]{16}$/);
    expect(hash64Hex('x').slice(0, 8)).toBe(hashHex('x'));
  });
  it('collision probe: 50 000 distinct ids, no collision in 64 bit, ≤ 2 in 32 bit', () => {
    const s32 = new Set<string>();
    const s64 = new Set<string>();
    for (let i = 0; i < 50000; i++) {
      const v = { room: `r${i}`, x: i * 125 };
      s32.add(hashHex(v));
      s64.add(hash64Hex(v));
    }
    expect(s64.size).toBe(50000);
    expect(s32.size).toBeGreaterThanOrEqual(49998);
  });
});
