import { afterEach, describe, expect, it } from 'vitest';
import * as Comlink from 'comlink';
import type {
  Candidate, GenInput, GenProgress, GenResult, GeneratorWorkerApi, PreparedGeneration, SkeletonJob, Variant,
} from '@/model';
import { hashHex } from '@/core';
import { makeGenInput, makeRulesJson, makeStateProfiles, makeVariantZ2 } from '../../test/fixtures/builders';
import { createGeneratorWith, slimNotice, type OrchestratorDeps } from './orchestratorCore';
import { createPool } from './pool';
import { createMockGenerator, mockRescoreVariant } from './mock';

const INIT = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------------
// fakes: a worker API whose job results depend only on the job (like the real one), with scrambled latencies
// ---------------------------------------------------------------------------------------------------------------------

const SKELETON_KEYS = ['Z2|N|stair2', 'Z3|N|stair2', 'Z2|S|stair2', 'Z2Z2|N|stair2', 'Z3|S|stair2', 'Z2|N|stair2+lift', 'LG|N|x'];

function fakeApi(workerIndex: number, opts: { delay?: (job: SkeletonJob) => number; failKey?: string } = {}): GeneratorWorkerApi {
  const prepared = new Map<number, PreparedGeneration>();
  const cancelled = new Set<number>();
  return {
    async init() {
      return { libraryErrors: [] };
    },
    async prepare(input, token) {
      const prep = {
        token, input, inputHash: hashHex(input), budget: { safetyMs: 15_000 }, profile: { id: 'p', hash: 'h', gaps: [], warnings_de: [] },
        plate: {}, precheck: { ok: input.building.storeys < 10 }, rejections: [],
        skeletons: SKELETON_KEYS.map((key, i) => ({ id: `sk:${i}`, key })),
      } as unknown as PreparedGeneration;
      prepared.set(token, prep);
      return prep;
    },
    async setPrepared(prep) {
      prepared.set(prep.token, prep);
    },
    async solveSkeletonJob(job) {
      if (!prepared.has(job.token)) throw new Error(`worker ${workerIndex}: token ${job.token} nicht vorbereitet`);
      await sleep(opts.delay ? opts.delay(job) : (job.jobKey.length * 7 + workerIndex * 3) % 11);
      if (job.jobKey === opts.failKey) throw new Error('InvariantError: GED ≠ 0');
      const n = (job.jobKey.length % 3) + 1;
      const candidates = Array.from({ length: n }, (_, i) => ({ variant: { id: `var:${job.jobKey}:${i}`, resultHash: hashHex([job.jobKey, i]), score: { S: ((job.jobKey.length * 13 + i * 7) % 17) / 17 } } }) as unknown as Candidate);
      return { token: job.token, jobKey: job.jobKey, candidates, rejections: [], stats: { partitions: 1, safetyBrakeHit: cancelled.has(job.token) } };
    },
    async certifyLibrary() {
      return { profileHash: 'h', instancesByType: {}, bindings: [], coverage: [], errors: [] } as never;
    },
    async cancel(token) {
      cancelled.add(token);
    },
  };
}

/** Comlink endpoint pair in the same thread (stands in for a Worker). */
function channelFactory(apiFor: (i: number) => GeneratorWorkerApi): () => Worker {
  let i = 0;
  return () => {
    const ch = new MessageChannel();
    Comlink.expose(apiFor(i++), ch.port1 as unknown as Comlink.Endpoint);
    return ch.port2 as unknown as Worker;
  };
}

const fakeDeps: OrchestratorDeps = {
  jobKeys: (prep) => prep.skeletons.map((s) => `sk/${s.key}`),
  finalizeResult(prep, results, lib, o): GenResult {
    const sorted = [...results].sort((a, b) => (a.jobKey < b.jobKey ? -1 : a.jobKey > b.jobKey ? 1 : 0));
    const cands = sorted.flatMap((r) => r.candidates);
    const variants = cands
      .map((c) => c.variant as unknown as Variant)
      .sort((a, b) => b.score.S - a.score.S || (a.id < b.id ? -1 : 1))
      .slice(0, prep.input.nVariants)
      .map((v, i) => ({ ...v, rank: i + 1 }));
    return {
      token: o.token, done: o.done, variants, precheck: prep.precheck, rejections: sorted.flatMap((r) => r.rejections),
      profile: { id: 'p', hash: 'h', gaps: [], warnings_de: [] }, library: lib ? { coverage: lib.coverage, errors: lib.errors } : { coverage: [], errors: [] },
      stats: { elapsedMs: o.elapsedMs ?? 0, skeletons: prep.skeletons.length, partitions: 0, unitContexts: 0, cacheHits: 0, expansions: 0, repairNodes: 0, derivations: 0, fallbackDerivations: 0, candidates: cands.length, safetyBrakeHit: false, skippedSkeletons: o.skippedSkeletons ?? [] },
    };
  },
  generateSync: () => {
    throw new Error('not used');
  },
  newCaches: () => ({ derive: new Map(), library: new Map() }),
  rescore: (vs) => [...vs].reverse(),
};

const gens: { dispose(): void }[] = [];
afterEach(() => {
  for (const g of gens.splice(0)) g.dispose();
});

function poolGenerator(workers: number, apiOpts: Parameters<typeof fakeApi>[1] = {}) {
  const g = createGeneratorWith({ init: INIT, workers, workerFactory: channelFactory((i) => fakeApi(i, apiOpts)) }, async () => fakeDeps);
  gens.push(g);
  return g;
}

const input = (): GenInput => makeGenInput('G1-Z2-25x13', 'SN');

describe('pool', () => {
  it('calls methods on the addressed worker', async () => {
    const pool = createPool(2, channelFactory((i) => fakeApi(i)));
    try {
      expect(pool.size).toBe(2);
      const prep = await pool.call(1, 'prepare', input(), 5);
      expect(prep.token).toBe(5);
      expect(prep.skeletons).toHaveLength(SKELETON_KEYS.length);
      await expect(pool.call(0, 'solveSkeletonJob', { token: 5, jobKey: 'sk/x', skeletonId: 'sk:0', budget: prep.budget, safetyDeadline: 0 })).rejects.toThrow(/nicht vorbereitet/);
      expect(() => pool.call(2, 'cancel', 1)).toThrow(RangeError);
    } finally {
      pool.dispose();
    }
  });
});

describe('orchestrator (fake workers)', () => {
  it('1, 2 and 4 workers give identical results (merge in jobKey order)', async () => {
    const hashes: string[][] = [];
    for (const n of [1, 2, 4]) {
      const r = await poolGenerator(n).generate(input()).result;
      expect(r.done).toBe(true);
      hashes.push(r.variants.map((v) => v.resultHash));
    }
    expect(hashes[0]!.length).toBeGreaterThan(3);
    expect(hashes[1]).toEqual(hashes[0]);
    expect(hashes[2]).toEqual(hashes[0]);
  });

  it('concurrent: gleichzeitige Läufe teilen die Worker und liefern dasselbe wie einzeln (Performance 09.12.2026)', async () => {
    const solo = await poolGenerator(3).generate(input()).result;
    const other = makeGenInput('G1-Z2-25x13', 'BY');
    const soloOther = await poolGenerator(3).generate(other).result;
    const g = createGeneratorWith({ init: INIT, workers: 3, concurrent: true, workerFactory: channelFactory((i) => fakeApi(i)) }, async () => fakeDeps);
    gens.push(g);
    // mehr Läufe als MAX_ACTIVE_RUNS: die übrigen warten, keiner verliert seine Vorbereitung
    const hs = [g.generate(input()), g.generate(other), g.generate(input()), g.generate(other), g.generate(input()), g.generate(other)];
    const rs = await Promise.all(hs.map((h) => h.result));
    const [a, b, c] = rs;
    for (const [k, r] of rs.entries()) expect(r.variants.map((v) => v.resultHash)).toEqual((k % 2 ? soloOther : solo).variants.map((v) => v.resultHash));
    expect(a!.variants.map((v) => v.resultHash)).toEqual(solo.variants.map((v) => v.resultHash));
    expect(b!.variants.map((v) => v.resultHash)).toEqual(soloOther.variants.map((v) => v.resultHash));
    expect(c!.variants.map((v) => v.resultHash)).toEqual(solo.variants.map((v) => v.resultHash));
    // ein abgebrochener Lauf hält die anderen nicht auf
    const h1 = g.generate(input()), h2 = g.generate(other);
    h1.cancel();
    await expect(h1.result).rejects.toThrow(/abgebrochen/);
    expect((await h2.result).variants.map((v) => v.resultHash)).toEqual(soloOther.variants.map((v) => v.resultHash));
  });

  it('variants whose full report cannot be fetched carry a German notice (review round 2)', async () => {
    // the fake worker API has no fetchCandidates ⇒ every selected variant stays slim
    const r = await poolGenerator(2).generate(input()).result;
    expect(r.variants.length).toBeGreaterThan(0);
    expect(r.profile.warnings_de).toContain(slimNotice(r.variants.length));
  });

  it('streams progress and partial results, final last', async () => {
    const g = poolGenerator(1, { delay: () => 90 });
    const h = g.generate(input());
    const ps: GenProgress[] = [];
    h.onProgress((p) => ps.push(p));
    const r = await h.result;
    expect(ps[0]!.phase).toBe('prepare');
    expect(ps.at(-1)!.phase).toBe('final');
    expect(ps.at(-1)!.partial).toEqual(r);
    expect(ps.some((p) => p.phase === 'skeletons' && p.partial && !p.partial.done)).toBe(true);
    expect(ps.filter((p) => p.phase === 'skeletons').at(-1)!.jobsDone).toBe(SKELETON_KEYS.length);
    expect(ps.every((p) => p.token === h.token)).toBe(true);
  });

  it('cancel rejects with AbortError; a new generate supersedes the old token', async () => {
    const g = poolGenerator(2, { delay: () => 40 });
    const h1 = g.generate(input());
    const seen: GenProgress[] = [];
    h1.onProgress((p) => seen.push(p));
    await sleep(60);
    h1.cancel();
    await expect(h1.result).rejects.toMatchObject({ name: 'AbortError' });
    const n = seen.length;
    const h2 = g.generate(input());
    expect(h2.token).toBe(h1.token + 1);
    const r2 = await h2.result;
    expect(r2.token).toBe(h2.token);
    expect(seen.length).toBe(n); // no progress for the cancelled token after cancel
  });

  it('a failing job becomes an INTERNAL rejection; other skeletons survive', async () => {
    const err = console.error;
    console.error = () => undefined;
    try {
      const r = await poolGenerator(2, { failKey: `sk/${SKELETON_KEYS[1]}` }).generate(input()).result;
      expect(r.rejections.some((x) => x.ruleId === 'INTERNAL' && x.key === `sk/${SKELETON_KEYS[1]}`)).toBe(true);
      expect(r.stats.skippedSkeletons).toEqual([`sk/${SKELETON_KEYS[1]}`]);
      expect(r.variants.length).toBeGreaterThan(0);
    } finally {
      console.error = err;
    }
  });

  it('precheck failure returns immediately without jobs', async () => {
    const g6 = makeGenInput('G6-IMPOSSIBLE', 'SN');
    const r = await poolGenerator(2).generate(g6).result;
    expect(r.precheck.ok).toBe(false);
    expect(r.variants).toEqual([]);
  });

  it('a worker that fails to load (only an error event) rejects the run with a German message instead of hanging', async () => {
    const factory = () => {
      const ch = new MessageChannel();
      const w = ch.port2 as unknown as Worker;
      setTimeout(() => (w as unknown as EventTarget).dispatchEvent(new Event('error')), 5);
      return w;
    };
    const g = createGeneratorWith({ init: INIT, workers: 2, workerFactory: factory }, async () => fakeDeps);
    gens.push(g);
    await expect(g.generate(makeGenInput('G1-Z2-25x13', 'SN')).result).rejects.toThrow(/Rechen-Worker sind ausgefallen/);
  });

  it('a worker dying mid-job: its job is redistributed, the result equals the healthy pool', async () => {
    const input = makeGenInput('G1-Z2-25x13', 'SN');
    const ref = await poolGenerator(1).generate(input).result;
    let k = 0;
    const factory = () => {
      const i = k++;
      const ch = new MessageChannel();
      const port = ch.port2 as unknown as Worker;
      const api = fakeApi(i);
      if (i === 1) {
        api.solveSkeletonJob = () => {
          setTimeout(() => (port as unknown as EventTarget).dispatchEvent(new Event('error')), 1);
          return new Promise(() => undefined); // never answers
        };
      }
      Comlink.expose(api, ch.port1 as unknown as Comlink.Endpoint);
      return port;
    };
    const g = createGeneratorWith({ init: INIT, workers: 2, workerFactory: factory }, async () => fakeDeps);
    gens.push(g);
    const r = await g.generate(input).result;
    expect(r.variants.map((v) => v.id)).toEqual(ref.variants.map((v) => v.id));
    expect(r.stats.skippedSkeletons).toEqual([]);
  });

  it('pool.call on a dead worker rejects immediately', async () => {
    const ch = new MessageChannel();
    const pool = createPool(1, () => ch.port2 as unknown as Worker);
    (ch.port2 as unknown as EventTarget).dispatchEvent(new Event('error'));
    expect(pool.alive(0)).toBe(false);
    await expect(pool.call(0, 'init', INIT)).rejects.toThrow(/ausgefallen/);
    pool.dispose();
  });

  it('rescore runs on the main thread', async () => {
    const g = poolGenerator(1);
    const r = await g.generate(input()).result;
    const r2 = g.rescore(r, 'Wirtschaftlich');
    expect(r2.variants.map((v) => v.id)).toEqual([...r.variants].reverse().map((v) => v.id));
  });

  it('inline mode uses generateSync with token and caches', async () => {
    let calls = 0;
    const deps: OrchestratorDeps = {
      ...fakeDeps,
      generateSync: (inp, _init, o) => {
        calls++;
        expect(o?.caches).toBeDefined();
        // Fixer round 1: one brake per skeleton job (core.jobSafetyBrake), created when the job starts
        expect(o?.brakeFor?.('sk:x').hit()).toBe(false);
        return { ...fakeDeps.finalizeResult({ input: inp, skeletons: [], precheck: { ok: true } } as unknown as PreparedGeneration, [], null, { token: o?.token ?? 0, done: true }) };
      },
    };
    const g = createGeneratorWith({ init: INIT, inline: true }, async () => deps);
    gens.push(g);
    const h = g.generate(input());
    const r = await h.result;
    expect(calls).toBe(1);
    expect(r.token).toBe(h.token);
  });
});

describe('mock generator', () => {
  it('streams and resolves with the given variants', async () => {
    const v = makeVariantZ2();
    const v2 = { ...structuredClone(v), id: 'var:Z2:1', score: { ...v.score, S: v.score.S / 2 } };
    const g = createMockGenerator([v2, v], { stepMs: 1 });
    gens.push(g);
    const h = g.generate(input());
    const ps: GenProgress[] = [];
    h.onProgress((p) => ps.push(p));
    const r = await h.result;
    expect(r.variants.map((x) => x.id)).toEqual(['var:Z2:0', 'var:Z2:1']);
    expect(r.variants.map((x) => x.rank)).toEqual([1, 2]);
    expect(r.profile.warnings_de[0]).toMatch(/Demo-Modus/);
    expect(ps.at(-1)!.phase).toBe('final');
  });

  it('cancel rejects', async () => {
    const g = createMockGenerator([makeVariantZ2()], { stepMs: 50 });
    gens.push(g);
    const h = g.generate(input());
    h.cancel();
    await expect(h.result).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rescore recomputes S from the terms', () => {
    const v = makeVariantZ2();
    const same = mockRescoreVariant(v, 'Default');
    const ids = Object.keys(v.score.terms) as (keyof typeof v.score.terms)[];
    const wSum = ids.reduce((a, k) => a + v.score.weights[k], 0);
    const lin = ids.reduce((a, k) => a + v.score.weights[k] * v.score.terms[k], 0) / wSum;
    expect(same.score.S).toBeCloseTo(v.score.G * (0.85 + 0.15 * v.score.s_band) * lin, 9);
    const onlyEff = mockRescoreVariant(v, 'Wirtschaftlich', Object.fromEntries(Object.keys(v.score.terms).map((k) => [k, k === 's_eff' ? 1 : 0])));
    expect(onlyEff.score.weights.s_eff).toBe(1);
    expect(onlyEff.score.S).toBeCloseTo(v.score.G * (0.85 + 0.15 * v.score.s_band) * v.score.terms.s_eff, 9);
    expect(onlyEff.score.preset).toBe('Wirtschaftlich');
  });
});
