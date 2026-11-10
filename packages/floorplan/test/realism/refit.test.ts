/**
 * Refit-Benchmark (RFC 014 E2, WP-E11). Schnelle Prüfungen laufen in `npm test` (Kennzahlfunktionen und – falls
 * vorhanden – Form der Datei `research/derived/benchmark/refit-set.json`); der Generatorlauf über alle Fälle nur mit
 * BKG_REFIT=1 (`npm run bench:refit`).
 *
 * Umgebungsvariablen des Laufs: BKG_REFIT_STATES (Standard „SN,BY“), BKG_REFIT_CORES (Standard „fest,frei“:
 * reale Kerne als fixedCores bzw. ohne Vorgabe), BKG_REFIT_LIMIT (erste n Fälle), BKG_REFIT_ONLY (Komma-Liste von
 * Fall-Ids oder Formklassen), BKG_REFIT_RAW=1 (roher statt regularisierter Umriss). Ausgabe nach `app/out/refit/`:
 * `refit-report.json` (Schema `bkgh-refit-report/1`, sortiert, ohne Zeitstempel), `REFIT.md`, `run-log.json`.
 * Kein Gate: Ziele werden nur gemeldet; der Lauf schlägt nur fehl, wenn gar kein Fall gelingt.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenResult, StateId, WorkerInitData } from '@/model';
import { parseUnitGraph } from '@/graph';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { canonicalJson } from './benchmark';
import {
  CORE_MODES, type CoreMode, type GeneratedPlan, HOLDOUT_PATH, REFIT_PATH, REFIT_REPORT_SCHEMA, type RefitCaseResult, type RefitReport, RARE_CLASSES, type RealPlan,
  SHAPE_CLASSES, caseInput, compareCase, groupShares, ksTwoSample, l1, loadRefitSet, refitAvailable, renderRefit, roomAreaKs, summarise,
} from './refit';

const RUN = process.env.BKG_REFIT === '1';
/** BKG_REFIT_REF=1: internal reference library loaded (Referenzmodus on, default of the test build); otherwise the
 *  run has no library (≡ option off). BKG_REFIT_OUT: sub-directory of app/out/refit/ for the report files. */
const REF = process.env.BKG_REFIT_REF === '1';
const REF_FILE = fileURLToPath(new URL('../../src/data/internal/reference-library.json', import.meta.url));
const OUT = fileURLToPath(new URL(`../../out/refit/${process.env.BKG_REFIT_OUT ? `${process.env.BKG_REFIT_OUT}/` : ''}`, import.meta.url));
const GOLDEN_HASHES = fileURLToPath(new URL('../golden/hashes.json', import.meta.url));
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

describe('Refit: Kennzahlfunktionen', () => {
  it('Zwei-Stichproben-KS exakt', () => {
    expect(ksTwoSample([1, 2, 3], [1, 2, 3])).toBe(0);
    expect(ksTwoSample([1, 2], [3, 4])).toBe(1);
    expect(ksTwoSample([1, 2, 3, 4], [3, 4, 5, 6])).toBeCloseTo(0.5, 12);
    expect(ksTwoSample([], [1])).toBeNull();
    // Bindungen: beide Stichproben springen am selben Wert
    expect(ksTwoSample([1, 1, 2], [1, 2, 2])).toBeCloseTo(1 / 3, 12);
  });

  it('L1 der Anteile und Gruppen', () => {
    expect(l1({ a: 0.5, b: 0.5 }, { a: 0.5, b: 0.5 })).toBe(0);
    expect(l1({ a: 1 }, { b: 1 })).toBe(2);
    const g = groupShares({ WOHNKUECHE: 0.4, SCHLAFEN: 0.3, DIELE: 0.1, FLUR: 0.05, BAD: 0.15 });
    expect(g.TAG).toBeCloseTo(0.4, 12);
    expect(g.VERKEHR).toBeCloseTo(0.15, 12);
    // Wohnküche gegen Wohnen + Küche: auf Typen verschieden, auf Gruppen gleich
    expect(l1({ WOHNKUECHE: 1 }, { WOHNEN: 0.7, KUECHE: 0.3 })).toBe(2);
    expect(l1(groupShares({ WOHNKUECHE: 1 }), groupShares({ WOHNEN: 0.7, KUECHE: 0.3 }))).toBeCloseTo(0, 12);
  });

  it('Zusammenfassung zählt Fehlschläge, Sonderlösungen und Mediane', () => {
    const r = (o: Partial<RefitCaseResult>): RefitCaseResult => ({
      caseId: 'x', state: 'SN', coreMode: 'fest', shapeClass: 'tief', rare: true, ok: true, failure: null, failureDetail: null, variants: 2,
      roomTypeL1: 0.2, groupL1: 0.1, gedAccess: 2, gedSimilarity: 0.8, gedExactShare: 1, gedUnits: 2, circShareDelta: 0.02,
      circGen: 0.14, circReal: 0.12, facadeUseDelta: -0.1, facadeHabGen: 0.7, facadeHabReal: 0.8, facadeL1: 0.3, hardFindings: 0,
      sonderloesungTop1: false, sonderloesungVariants: 0, fallbackUnitsTop1: 1, unitsTop1: 2, unitsReal: 2, netGenM2: 150, netRealM2: 160, ...o,
    });
    const s = summarise([r({}), r({ gedAccess: 4, sonderloesungVariants: 1, sonderloesungTop1: true }), r({ ok: false, failure: 'precheck', variants: 0 })]);
    expect(s.cases).toBe(3);
    expect(s.ok).toBe(2);
    expect(s.failureRate).toBeCloseTo(1 / 3, 4);
    expect(s.failures).toEqual({ precheck: 1 });
    expect(s.median.gedAccess).toBe(3);
    expect(s.sonderloesungShare).toBe(0.25);
    expect(s.sonderloesungTop1Share).toBe(0.5);
    expect(s.fallbackShareTop1).toBe(0.5);
    const real: RealPlan = { nUnits: 1, netM2: 10, roomTypeShares: {}, roomAreasM2: { BAD: [4, 5] }, circShare: 0.1, facadeUse: { byType: {}, habitableShare: 1, facadeLenM: 5 }, units: [] };
    const gen: GeneratedPlan = { netM2: 10, roomTypeShares: {}, roomAreasM2: { BAD: [4, 5], FLUR: [3] }, circShare: 0.1, facadeUse: { byType: {}, habitableShare: 1 } };
    const ks = roomAreaKs([{ real, gen }]);
    expect(ks.BAD).toEqual({ ks: 0, nGen: 2, nReal: 2 });
    expect(ks.FLUR).toEqual({ ks: null, nGen: 1, nReal: 0 });
  });
});

describe.skipIf(!refitAvailable())('Refit-Set (research/derived/benchmark/refit-set.json)', () => {
  it('50 Holdout-Geschosse, ≥ 20 seltene Formen, gültige Eingaben und reale Kennwerte', () => {
    const set = loadRefitSet();
    expect(set.shippable).toBe(false);
    expect(set.internalOnly).toBe(true);
    expect(set.licence).toBe('CC-BY-4.0');
    expect(set.cases).toHaveLength(50);
    const rare = set.cases.filter((c) => RARE_CLASSES.has(c.shapeClass));
    expect(rare.length).toBeGreaterThanOrEqual(20);
    expect(set.counts.rare).toBe(rare.length);
    expect(new Set(set.cases.map((c) => c.id)).size).toBe(50);
    if (existsSync(HOLDOUT_PATH)) {
      const hold = JSON.parse(readFileSync(HOLDOUT_PATH, 'utf8')) as { salt: string; holdoutSiteIds: number[] };
      expect(set.holdout.salt).toBe(hold.salt);
      const ids = new Set(hold.holdoutSiteIds);
      for (const c of set.cases) expect(ids.has(c.siteId), `${c.id}: Standort ${c.siteId} nicht im Holdout`).toBe(true);
    }
    for (const c of set.cases) {
      expect((SHAPE_CLASSES as readonly string[]).includes(c.shapeClass), c.id).toBe(true);
      const o = c.input.outline.outer;
      expect(o.length, c.id).toBeGreaterThanOrEqual(3);
      for (const p of o) expect(Number.isInteger(p.x) && Number.isInteger(p.y), `${c.id}: mm-Ganzzahlen`).toBe(true);
      // CCW
      const a2 = o.reduce((s, p, i) => s + p.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * p.y, 0);
      expect(a2, `${c.id}: Umriss gegen den Uhrzeigersinn`).toBeGreaterThan(0);
      const mix = c.input.mix.reduce((s, m) => s + m.share, 0);
      expect(mix, `${c.id}: Mix`).toBeCloseTo(1, 6);
      for (const k of c.input.fixedCores ?? []) expect(['stair', 'stair+lift']).toContain(k.kind);
      for (const t of c.input.facadeTags ?? []) expect(t.edgeIndex).toBeLessThan(o.length);
      expect(c.real.units.length, `${c.id}: reale Wohnungen`).toBeGreaterThan(0);
      for (const u of c.real.units) expect(parseUnitGraph(u.graph).ok, `${c.id}: realer Zugangsgraph`).toBe(true);
      const sh = Object.values(c.real.roomTypeShares).reduce((s, x) => s + x, 0);
      expect(sh, `${c.id}: Flächenanteile`).toBeCloseTo(1, 2);
    }
  });
});

describe.skipIf(!RUN || !PIPELINE_READY || !refitAvailable())('Refit-Benchmark (BKG_REFIT=1)', () => {
  it('Generator gegen reale Holdout-Geschosse', async () => {
    const t0 = performance.now();
    const { generateSync } = await import('@/gen/pipeline');
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(REF && existsSync(REF_FILE) ? R.decodeReferenceLibrary(JSON.parse(readFileSync(REF_FILE, 'utf8'))) : null);
    const init: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
    const setBuf = readFileSync(REFIT_PATH);
    const set = loadRefitSet();
    const states = (process.env.BKG_REFIT_STATES ?? 'SN,BY').split(',').map((s) => s.trim()).filter(Boolean) as StateId[];
    const only = (process.env.BKG_REFIT_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    let cases = only.length ? set.cases.filter((c) => only.includes(c.id) || only.includes(c.shapeClass)) : set.cases;
    const limit = Number.parseInt(process.env.BKG_REFIT_LIMIT ?? '', 10);
    if (Number.isFinite(limit) && limit > 0) cases = cases.slice(0, limit);
    const modes = (process.env.BKG_REFIT_CORES ?? 'fest,frei').split(',').map((s) => s.trim()).filter((m): m is CoreMode => (CORE_MODES as readonly string[]).includes(m));
    const raw = process.env.BKG_REFIT_RAW === '1';
    const shaftMin = 0.3;
    const results: RefitCaseResult[] = [];
    const pairs: Record<string, { real: RealPlan; gen: GeneratedPlan }[]> = {};
    const timings: { case: string; run: string; ms: number }[] = [];
    const runs: string[] = [];
    for (const s of states) {
      const P = makeProfileView(s);
      for (const m of modes) {
        const run = `${s}|${m}`;
        runs.push(run);
        for (const c of cases) {
          const t = performance.now();
          let r: GenResult | null = null;
          let err: string | null = null;
          try {
            r = generateSync(caseInput(c, s, m, raw), init);
          } catch (e) {
            err = e instanceof Error ? e.message : String(e);
          }
          timings.push({ case: c.id, run, ms: Math.round(performance.now() - t) });
          const { result, generated } = compareCase(c, s, r, err, P, init.rules, shaftMin, m);
          results.push(result);
          if (generated) (pairs[run] ??= []).push({ real: c.real, gen: generated });
          console.info(`[refit] ${run} ${c.id}: ${result.ok ? `L1 ${result.groupL1} GED ${result.gedAccess} ΔVF ${result.circShareDelta}` : `FEHLSCHLAG ${result.failure}`} (${timings[timings.length - 1]!.ms} ms)`);
        }
      }
    }
    const summary: RefitReport['summary'] = {};
    const byClass: RefitReport['byClass'] = {};
    const ks: RefitReport['roomAreaKs'] = {};
    for (const run of runs) {
      const rs = results.filter((r) => `${r.state}|${r.coreMode}` === run);
      summary[run] = summarise(rs);
      byClass[run] = Object.fromEntries(SHAPE_CLASSES.filter((k) => rs.some((r) => r.shapeClass === k)).map((k) => [k, summarise(rs.filter((r) => r.shapeClass === k))]));
      ks[run] = roomAreaKs(pairs[run] ?? []);
    }
    const doc: RefitReport = {
      schema: REFIT_REPORT_SCHEMA,
      set: { sha256: sha256(setBuf), cases: cases.length, rare: cases.filter((c) => c.rare).length, holdoutSalt: set.holdout.salt },
      generator: { rulesVersion: init.rules.meta.version, goldenHashesSha256: sha256(readFileSync(GOLDEN_HASHES)) },
      runs,
      outline: raw ? 'roh' : 'regularisiert',
      referenceMode: REF && existsSync(REF_FILE),
      summary,
      byClass,
      roomAreaKs: ks,
      cases: results,
    };
    const json = canonicalJson(doc);
    const md = renderRefit(doc);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}refit-report.json`, json);
    writeFileSync(`${OUT}REFIT.md`, md);
    const log = {
      schema: 'bkgh-refit-runlog/1',
      startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(),
      node: process.version,
      msTotal: Math.round(performance.now() - t0),
      cases: timings,
      sha256: { 'refit-report.json': sha256(json), 'REFIT.md': sha256(md) },
    };
    writeFileSync(`${OUT}run-log.json`, `${JSON.stringify(log, null, 1)}\n`);
    console.info(`[refit] ${results.length} Läufe, ${results.filter((r) => r.ok).length} gelungen, ${log.msTotal} ms → ${OUT}`);
    R.setReferenceLibrary(null);
    expect(results.some((r) => r.ok), 'kein Fall gelungen').toBe(true);
  }, 7_200_000);
});
