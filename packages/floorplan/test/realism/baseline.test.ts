/**
 * Realismus-Benchmark (datensaetze-integration §1.4, AP-10): Golden Floors G1–G6 × SN/BY mit `generateSync`,
 * Wohnungen der Top-3-Varianten gegen die SD-v3-Priors (`research/derived/priors.json`, `access-priors.json`).
 *
 * Läuft nur mit BKG_REALISM=1 (`npm run bench:realism`), damit `npm test` schnell und ohne Seiteneffekte bleibt.
 * Schreibt nach `app/out/realism/`:
 *  - `baseline.json` (Schema `bkgh-realism-baseline/1`, sortierte Schlüssel, 4 Nachkommastellen, ohne Zeitstempel),
 *  - `BASELINE.md` (deutscher Kurzbericht, ohne Zeitstempel),
 *  - `run-log.json` (Laufzeiten, Datum, Node-Version – absichtlich getrennt, damit die beiden anderen byte-gleich sind).
 * Der Generator wird nicht verändert; das Benchmark ist kein Gate (Ziele werden nur gemeldet).
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenResult, RoomType, WorkerInitData } from '@/model';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, GOLDEN_STATES } from '../golden/fixtures';
import { fallbackShare } from '../golden/invariants';
import { PIPELINE_READY } from '../integration/ready';
import { BASELINE_SCHEMA, type CaseRun, ROOM_TYPES, type StateContext, TARGETS, canonicalJson, makeNearest, stateBaseline } from './benchmark';
import { type UnitSample, sampleResult } from './extract';
import { loadReference, referenceAvailable } from './reference';
import { type BaselineDoc, renderReport } from './report';

const RUN = process.env.BKG_REALISM === '1';
/**
 * Phase C: BKG_REALISM_PREVIEW=1 misst die Konfiguration „Datenmuster (ungeprüft, Vorschau)“ (RFC 012,
 * `options.dataPatternsPreview = true`, Kandidaten zusätzlich zur Standardbibliothek). Ausgabe dann nach
 * `out/realism/preview/`, damit die Standard-Baseline (Handmuster + freigegebene Muster) unberührt bleibt.
 */
const PREVIEW = process.env.BKG_REALISM_PREVIEW === '1';
const TOP = 3;
const OUT = fileURLToPath(new URL(PREVIEW ? '../../out/realism/preview/' : '../../out/realism/', import.meta.url));
const GOLDEN_HASHES = fileURLToPath(new URL('../golden/hashes.json', import.meta.url));

const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

function stateContext(state: (typeof GOLDEN_STATES)[number], init: WorkerInitData): StateContext {
  const P = makeProfileView(state);
  const minArea: Record<string, number> = {};
  const maxAspect: Record<string, number | null> = {};
  for (const t of ROOM_TYPES) {
    const spec = P.room(t as RoomType);
    minArea[t] = spec.effMinArea;
    maxAspect[t] = spec.maxAspect ?? null;
  }
  const templateRooms: Record<string, string[]> = {};
  for (let z = 1; z <= 5; z++) {
    const tpl = init.rules.unitTemplates[`${z}Zi` as keyof typeof init.rules.unitTemplates];
    if (tpl) templateRooms[String(z)] = [...tpl.rooms];
  }
  return { state, minArea, maxAspect, defaultTarget: init.rules.unitSizes.defaultTarget, templateRooms };
}

function caseRun(caseId: string, state: string, r: GenResult): CaseRun {
  const top = r.variants.slice(0, TOP);
  const isFb = (s: string) => s === 'generic' || s === 'search';
  const unitsAll = r.variants.reduce((a, v) => a + v.floor.units.length, 0);
  const topUnits = top.flatMap((v) => v.floor.units);
  const counts = (xs: string[]) => Object.fromEntries([...new Set(xs)].sort().map((k) => [k, xs.filter((x) => x === k).length]));
  return {
    caseId,
    state,
    precheckOk: r.precheck.ok,
    variants: r.variants.length,
    unitsAll,
    // dieselbe Definition wie test/golden (fallbackShare); als Zählwert gespeichert
    fallbackUnitsAll: Math.round(fallbackShare(r.variants) * unitsAll),
    unitsTop: topUnits.length,
    fallbackUnitsTop: topUnits.filter((u) => isFb(u.synthesizer)).length,
    synthesizersTop: counts(topUnits.map((u) => u.synthesizer)),
    unitTypesTop: counts(topUnits.map((u) => u.unitType)),
    mixPctTop1: top[0] ? top[0].metrics.mixPct : null,
  };
}

describe.skipIf(!RUN || !PIPELINE_READY || !referenceAvailable())('Realismus-Benchmark (BKG_REALISM=1)', () => {
  it('Baseline G1–G6 × SN/BY gegen SD-v3-Priors', async () => {
    const t0 = performance.now();
    const { generateSync } = await import('@/gen/pipeline');
    const init: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
    const ref = loadReference();
    const shaftMin = ref.priors.wet.BAD.shaftMinAreaM2;
    const cases: CaseRun[] = [];
    const samples: UnitSample[] = [];
    const timings: { case: string; state: string; ms: number }[] = [];
    const profileHashes: Record<string, string> = {};
    for (const c of goldenMatrix()) {
      const t = performance.now();
      const input = PREVIEW ? { ...c.input, options: { ...c.input.options, dataPatternsPreview: true } } : c.input;
      const r = generateSync(input, init);
      timings.push({ case: c.id, state: c.state, ms: Math.round(performance.now() - t) });
      profileHashes[c.state] = r.profile.hash;
      cases.push(caseRun(c.id, c.state, r));
      samples.push(...sampleResult({ caseId: c.id, state: c.state }, r, TOP, makeProfileView(c.state), init.rules, shaftMin));
    }
    const tGen = performance.now();
    expect(samples.length, 'keine Wohnungen erzeugt').toBeGreaterThan(0);

    const nearest = makeNearest(ref);
    const states: BaselineDoc['states'] = {};
    for (const s of GOLDEN_STATES) {
      states[s] = stateBaseline(samples.filter((u) => u.state === s), cases.filter((c) => c.state === s), ref, stateContext(s, init), nearest);
    }
    const goldenBuf = readFileSync(GOLDEN_HASHES);
    const doc: BaselineDoc = {
      schema: BASELINE_SCHEMA,
      generator: { goldenHashesSha256: sha256(goldenBuf), rulesVersion: init.rules.meta.version, profileHashes },
      reference: {
        priorsSha256: ref.sha256.priors,
        accessPriorsSha256: ref.sha256.accessPriors,
        source: ref.priors.source,
        licence: ref.priors.licence,
        attribution_de: ref.priors.attribution_de,
        apartments: ref.priors.counts.apartments,
        sites: ref.priors.counts.sites,
      },
      settings: { topVariants: TOP, shaftMinAreaM2: shaftMin, atShaftThresholdM: ref.priors.wet.BAD.atShaftThresholdM, topPatterns: TARGETS.topPatterns },
      cases,
      states,
    };
    // verschiedene Graphen einmal je WL-Hash (wie erzeugt und Vergleichsform), Wohnungen ohne Graph-Kopie
    const graphs: Record<string, { zi: number; form: 'raw' | 'norm'; nodes: unknown; edges: unknown }> = {};
    for (const u of samples) {
      graphs[`raw:${u.wlHash}`] ??= { zi: u.zi, form: 'raw', ...u.graph };
      graphs[`norm:${u.wlHashNorm}`] ??= { zi: u.zi, form: 'norm', ...u.graphNorm };
    }
    const units = samples.map((u) => ({ ...u, graph: undefined, graphNorm: undefined }));
    const json = canonicalJson({ ...doc, targets: TARGETS, graphs, units });
    const md = PREVIEW
      ? renderReport(doc).replace(/^# (.*)$/m, '# $1 – Konfiguration „Datenmuster (ungeprüft, Vorschau)“')
      : renderReport(doc);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}baseline.json`, json);
    writeFileSync(`${OUT}BASELINE.md`, md);
    const log = {
      schema: 'bkgh-realism-runlog/1',
      startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(),
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      config: PREVIEW ? 'preview (dataPatternsPreview)' : 'default',
      msTotal: Math.round(performance.now() - t0),
      msGenerate: Math.round(tGen - t0),
      msCompare: Math.round(performance.now() - tGen),
      cases: timings,
      sha256: { 'baseline.json': sha256(json), 'BASELINE.md': sha256(md) },
    };
    writeFileSync(`${OUT}run-log.json`, `${JSON.stringify(log, null, 1)}\n`);
    console.info(`[realism] ${samples.length} Wohnungen, baseline.json ${sha256(json).slice(0, 12)}…, BASELINE.md ${sha256(md).slice(0, 12)}…, ${log.msTotal} ms → ${OUT}`);

    // Grundprüfungen (keine Realismus-Gates): Generator unverändert, Struktur vollständig
    expect(sha256(readFileSync(GOLDEN_HASHES)), 'Golden-Hashes dürfen sich durch das Benchmark nicht ändern').toBe(doc.generator.goldenHashesSha256);
    for (const s of GOLDEN_STATES) {
      const b = states[s]!;
      expect(b.units, `${s}: Wohnungen`).toBeGreaterThan(0);
      expect(b.rooms.length, `${s}: Raumtypen`).toBeGreaterThan(0);
      expect(b.graphs.byZi.length, `${s}: Graphen`).toBeGreaterThan(0);
    }
  }, 900_000);
});
