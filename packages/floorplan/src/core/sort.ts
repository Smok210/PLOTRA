/** Locale-independent comparison of strings (UTF-16 code units) – never use localeCompare in generator code. */
export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numeric comparison; NaN is not allowed in decisions and sorts last. */
export function cmpNum(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (a === b) return 0;
  return Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : -1;
}

/** Ascending comparator by a key function (numbers numerically, strings by code units). */
export function byKey<T>(f: (t: T) => string | number): (a: T, b: T) => number {
  return (a, b) => {
    const ka = f(a);
    const kb = f(b);
    if (typeof ka === 'number' && typeof kb === 'number') return cmpNum(ka, kb);
    return cmpStr(String(ka), String(kb));
  };
}

/** Reverses a comparator (descending). */
export function desc<T>(cmp: (a: T, b: T) => number): (a: T, b: T) => number {
  return (a, b) => cmp(b, a);
}

/**
 * Stable sort IN PLACE by several comparators (first non-zero wins); returns the same array.
 * Array.prototype.sort is stable since ES2019.
 */
export function stableSortBy<T>(a: T[], ...cmp: ((x: T, y: T) => number)[]): T[] {
  return a.sort((x, y) => {
    for (const c of cmp) {
      const r = c(x, y);
      if (r !== 0) return r;
    }
    return 0;
  });
}

/** Sorted copy of Object.keys (module-contracts §0.5: iterate keys only after sort()). */
export function sortedKeys<T extends object>(o: T): (keyof T & string)[] {
  return (Object.keys(o) as (keyof T & string)[]).sort();
}
