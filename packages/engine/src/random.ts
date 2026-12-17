/** Deterministic PRNG utilities (mulberry32 + FNV-1a). */

export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Rng {
  next(): number;
  int(maxExclusive: number): number;
  uuid(): string;
  /** unabhängige Kopie mit demselben Zustand (Dok. 126: Vergleichslauf ohne Staffel zieht dieselben Zahlen) */
  fork?(): Rng;
}

export function createRng(seed: number): Rng {
  return rngFromState((seed >>> 0) || 0x9e3779b9);
}

function rngFromState(state: number): Rng {
  let a = state;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const hex = (n: number) => {
    let s = '';
    for (let i = 0; i < n; i++) s += Math.floor(next() * 16).toString(16);
    return s;
  };
  return {
    next,
    int: (m: number) => Math.floor(next() * m),
    uuid: () => `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(next() * 4)]}${hex(3)}-${hex(12)}`,
    fork: () => rngFromState(a),
  };
}
