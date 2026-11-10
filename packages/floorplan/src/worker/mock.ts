/**
 * Mock generator for the UI (module-contracts §4.10, §4.12) – serves the given variants (e.g. makeVariantZ2() from
 * the test builders) with realistic streaming. No generator code, no score module: re-scoring recomputes S from the
 * stored terms with the formula of architektur-generator §4.17. Demo only, never a production fallback.
 */
import type { GenInput, GenProgress, GenResult, PrecheckResult, ScoringPresetId, ScoreTermId, Variant, Weights } from '@/model';
import { roundScore } from '@/core';
import type { Generator } from './orchestratorCore';
import { GenerationAbortedError } from './orchestratorCore';

const MOCK_NOTE_DE = 'Demo-Modus: feste Beispielvarianten, keine echte Generierung.';

function mockPrecheck(): PrecheckResult {
  return { ok: true, fatal: [], warnings: [], info: [], suggestedTypologies: [], estimates: [], gk: 'GK4', liftRequired: false };
}

function sortAndRank(vs: Variant[]): Variant[] {
  const sorted = [...vs].sort((a, b) => roundScore(b.score.S) - roundScore(a.score.S) || b.score.S_geo - a.score.S_geo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted.map((v, i) => ({ ...v, rank: i + 1 }));
}

/** Re-scores one variant with new weights: S = G · (0,85 + 0,15 · s_band) · Σ wᵢ·sᵢ (weights normalised to 1). */
export function mockRescoreVariant(v: Variant, preset: ScoringPresetId, override?: Partial<Record<ScoreTermId, number>>): Variant {
  const w = { ...v.score.weights, ...(override ?? {}) } as Weights;
  const ids = Object.keys(v.score.terms).sort() as ScoreTermId[];
  const sum = ids.reduce((a, k) => a + Math.max(0, w[k] ?? 0), 0);
  const weights = {} as Weights;
  for (const k of ids) weights[k] = sum > 0 ? Math.max(0, w[k] ?? 0) / sum : 0;
  const lin = ids.reduce((a, k) => a + weights[k] * (v.score.terms[k] ?? 0), 0);
  const geo = ids.reduce((a, k) => a * Math.pow(Math.max(v.score.terms[k] ?? 0, 0.05), weights[k]), 1);
  const S = roundScore(v.score.G * (0.85 + 0.15 * v.score.s_band) * lin);
  return { ...v, score: { ...v.score, S, S_geo: roundScore(geo), weights, preset } };
}

function resultOf(token: number, variants: Variant[], input: GenInput, done: boolean): GenResult {
  const n = Math.max(1, Math.trunc(input.nVariants));
  const vs = sortAndRank(variants).slice(0, n);
  return {
    token,
    done,
    variants: vs,
    precheck: mockPrecheck(),
    rejections: [],
    profile: { id: `${input.state}|${input.funding}|${input.mode}|demo`, hash: vs[0]?.profileHash ?? '00000000', gaps: [], warnings_de: [MOCK_NOTE_DE] },
    library: { coverage: [], errors: [] },
    stats: {
      elapsedMs: 0, skeletons: vs.length, partitions: vs.length, unitContexts: 0, cacheHits: 0, expansions: 0, repairNodes: 0,
      derivations: 0, fallbackDerivations: 0, candidates: vs.length, safetyBrakeHit: false, skippedSkeletons: [],
    },
  };
}

export function createMockGenerator(variants: Variant[], o: { stepMs?: number } = {}): Generator {
  const stepMs = o.stepMs ?? 60;
  const base = variants.map((v) => structuredClone(v));
  let tokens = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const wait = (ms: number) =>
    new Promise<void>((res) => {
      const t = setTimeout(() => {
        timers.delete(t);
        res();
      }, ms);
      timers.add(t);
    });
  return {
    generate(input) {
      const token = ++tokens;
      const listeners = new Set<(p: GenProgress) => void>();
      let cancelled = false;
      const emit = (p: GenProgress) => {
        if (cancelled) return;
        for (const l of [...listeners]) {
          try {
            l(p);
          } catch {
            /* ignore listener errors */
          }
        }
      };
      let rejectFn!: (e: unknown) => void;
      const result = new Promise<GenResult>((resolve, reject) => {
        rejectFn = reject;
        void (async () => {
          await wait(0);
          emit({ token, phase: 'prepare', jobsDone: 0, jobsTotal: base.length });
          for (let i = 1; i <= base.length; i++) {
            await wait(stepMs);
            if (cancelled) return;
            emit({ token, phase: 'skeletons', jobsDone: i, jobsTotal: base.length, partial: resultOf(token, base.slice(0, i), input, false) });
          }
          if (cancelled) return;
          const final = resultOf(token, base, input, true);
          emit({ token, phase: 'final', jobsDone: base.length, jobsTotal: base.length, partial: final });
          resolve(final);
        })();
      });
      result.catch(() => undefined);
      return {
        token,
        result,
        onProgress(cb) {
          listeners.add(cb);
          return () => {
            listeners.delete(cb);
          };
        },
        cancel() {
          if (cancelled) return;
          cancelled = true;
          rejectFn(new GenerationAbortedError());
        },
      };
    },
    rescore(result, preset, override) {
      return { ...result, variants: sortAndRank(result.variants.map((v) => mockRescoreVariant(v, preset, override))) };
    },
    dispose() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
