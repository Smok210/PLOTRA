import type { Rejection, RuleId, Stage, TraceStep } from '@/model';

/** Builds a TraceStep. `params` is omitted when not given (no undefined-only keys). */
export function trace(stage: Stage, code: string, message_de: string, refs: string[] = [], params?: TraceStep['params']): TraceStep {
  const t: TraceStep = { stage, code, message_de, refs: [...refs] };
  if (params !== undefined) t.params = { ...params };
  return t;
}

/** Builds a Rejection with count 1; undefined fields of `extra` are dropped. */
export function rejection(stage: Stage, key: string, ruleId: RuleId, message_de: string, extra?: Partial<Rejection>): Rejection {
  const r: Rejection = { stage, key, ruleId, message_de, count: 1 };
  if (extra) {
    for (const k of Object.keys(extra).sort() as (keyof Rejection)[]) {
      const v = extra[k];
      if (v !== undefined) (r as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return r;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Merges rejections with equal (stage, ruleId, message_de): counts are summed, the representative
 * (key, measured, required, …) is the member with the smallest key. Sorted by count desc, then key,
 * stage, ruleId, message_de (all code-unit order) – independent of input order.
 */
export function aggregateRejections(rs: Rejection[]): Rejection[] {
  const groups = new Map<string, Rejection>();
  for (const r of rs) {
    const g = JSON.stringify([r.stage, r.ruleId, r.message_de]);
    const cur = groups.get(g);
    if (!cur) {
      groups.set(g, { ...r });
    } else {
      const count = cur.count + r.count;
      if (cmpStr(r.key, cur.key) < 0) groups.set(g, { ...r, count });
      else cur.count = count;
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.count - a.count ||
      cmpStr(a.key, b.key) ||
      cmpStr(a.stage, b.stage) ||
      cmpStr(a.ruleId, b.ruleId) ||
      cmpStr(a.message_de, b.message_de),
  );
}
