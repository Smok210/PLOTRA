import { roundScore } from '@/core';

/**
 * Non-dominated items (all objectives maximised, values rounded to 1e-9). a dominates b ⇔ a ≥ b in every objective
 * and > in one. Equal vectors do not dominate each other. Output keeps the input order (stable, deterministic).
 */
export function paretoFront<T>(items: readonly T[], f: (t: T) => number[]): T[] {
  const vs = items.map((t) => f(t).map(roundScore));
  const dominates = (a: number[], b: number[]): boolean => {
    let strict = false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i] as number;
      const y = b[i] ?? Number.NEGATIVE_INFINITY;
      if (x < y) return false;
      if (x > y) strict = true;
    }
    return strict;
  };
  const out: T[] = [];
  for (let i = 0; i < items.length; i++) {
    const vi = vs[i] as number[];
    let dominated = false;
    for (let j = 0; j < items.length && !dominated; j++) if (j !== i && dominates(vs[j] as number[], vi)) dominated = true;
    if (!dominated) out.push(items[i] as T);
  }
  return out;
}
