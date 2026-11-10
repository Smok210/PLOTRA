import { fnv1a32 } from './hash';

/** Deterministic PRNG (mulberry32). The only randomness allowed in the generator (module-contracts §0.5). */
export interface Rng {
  readonly seed: number;
  /** uniform in [0, 1) */
  next(): number;
  /** integer in [lo, hiExcl) */
  int(lo: number, hiExcl: number): number;
  /** float in [lo, hi) */
  uniform(lo: number, hi: number): number;
  pick<T>(a: readonly T[]): T;
  /** in place, Fisher–Yates; returns `a` */
  shuffle<T>(a: T[]): T[];
  /** independent stream = mulberry32(deriveSeed(seed, key)) */
  fork(key: string): Rng;
}

/** mulberry32 (Tommy Ettinger), seed taken as uint32. */
export function mulberry32(seed: number): Rng {
  const s0 = seed >>> 0;
  let a = s0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    seed: s0,
    next,
    int(lo: number, hiExcl: number): number {
      if (!Number.isInteger(lo) || !Number.isInteger(hiExcl) || hiExcl <= lo) {
        throw new RangeError(`Rng.int: leerer Bereich [${lo}, ${hiExcl})`);
      }
      return lo + Math.floor(next() * (hiExcl - lo));
    },
    uniform(lo: number, hi: number): number {
      return lo + next() * (hi - lo);
    },
    pick<T>(a: readonly T[]): T {
      if (a.length === 0) throw new RangeError('Rng.pick: leeres Array');
      return a[Math.floor(next() * a.length)] as T;
    },
    shuffle<T>(a: T[]): T[] {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = a[i] as T;
        a[i] = a[j] as T;
        a[j] = tmp;
      }
      return a;
    },
    fork(key: string): Rng {
      return mulberry32(deriveSeed(s0, key));
    },
  };
  return rng;
}

/** splitmix32 finaliser (bijective mix of a uint32). */
function splitmix32(h: number): number {
  let z = (h + 0x9e3779b9) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  z ^= z >>> 16;
  return z >>> 0;
}

/**
 * Derives a uint32 seed from parts: splitmix32(FNV-1a(type-tagged parts joined by U+001F)).
 * Numbers and strings are tagged, so deriveSeed(1) ≠ deriveSeed('1').
 */
export function deriveSeed(...parts: (number | string)[]): number {
  const enc = parts.map((p) => {
    if (typeof p === 'number') {
      if (!Number.isFinite(p)) throw new RangeError(`deriveSeed: nicht endliche Zahl (${p})`);
      return 'n' + (p === 0 ? '0' : String(p));
    }
    return 's' + p;
  });
  return splitmix32(fnv1a32(enc.join('\u001f')));
}
