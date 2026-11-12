/** TEMP profiler (remove before commit). Accumulates wall time + call counts per label when PLOTRA_PROF is set. */
const ON = typeof process !== 'undefined' && !!process.env.PLOTRA_PROF;
const acc = new Map<string, { ms: number; n: number }>();
let depth = 0;

export function prof<T>(label: string, fn: () => T): T {
  if (!ON) return fn();
  // only count top-level time per label at depth where it's the outermost of that label to avoid double counting nested same-label
  const t0 = performance.now();
  depth++;
  try {
    return fn();
  } finally {
    depth--;
    const dt = performance.now() - t0;
    const e = acc.get(label) ?? { ms: 0, n: 0 };
    e.ms += dt;
    e.n++;
    acc.set(label, e);
  }
}

export function profCount(label: string, k = 1): void {
  if (!ON) return;
  const e = acc.get(label) ?? { ms: 0, n: 0 };
  e.n += k;
  acc.set(label, e);
}

export function profReport(): void {
  if (!ON) return;
  const rows = [...acc.entries()].sort((a, b) => b[1].ms - a[1].ms);
  // eslint-disable-next-line no-console
  console.log('\n[PROF] label                         ms        n       us/call');
  for (const [k, v] of rows) {
    // eslint-disable-next-line no-console
    console.log(`[PROF] ${k.padEnd(28)} ${v.ms.toFixed(0).padStart(9)} ${String(v.n).padStart(9)} ${((v.ms * 1000) / Math.max(1, v.n)).toFixed(1).padStart(10)}`);
  }
  acc.clear();
}
