/**
 * Memo tables of the unit engine. All keys are deterministic strings; a hit returns exactly what a recomputation
 * would return (inputs fully encoded in the key), so memoisation never changes results.
 */
export class Memo<T> {
  private readonly m = new Map<string, T>();
  hits = 0;
  get(key: string): T | undefined {
    const v = this.m.get(key);
    if (v !== undefined) this.hits++;
    return v;
  }
  set(key: string, v: T): void {
    this.m.set(key, v);
  }
  get size(): number {
    return this.m.size;
  }
}

/** Small LRU (insertion order of Map) for per-worker caches across calls (e.g. deriveUnit per cacheKey). */
export class Lru<T> {
  private readonly m = new Map<string, T>();
  constructor(private readonly cap: number) {}
  get(key: string): T | undefined {
    const v = this.m.get(key);
    if (v === undefined) return undefined;
    this.m.delete(key);
    this.m.set(key, v);
    return v;
  }
  set(key: string, v: T): void {
    if (this.m.has(key)) this.m.delete(key);
    this.m.set(key, v);
    while (this.m.size > this.cap) {
      const first = this.m.keys().next();
      if (first.done) break;
      this.m.delete(first.value);
    }
  }
  clear(): void {
    this.m.clear();
  }
}
