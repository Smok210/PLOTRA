/**
 * Refit-Benchmark (RFC 014 E2, WP-E11): reale Geschosse von Holdout-Standorten (Swiss Dwellings v3 / 3C-SD,
 * CC BY 4.0) als GenInput; der Generator plant denselben Umriss mit denselben Kernen und demselben Mix, verglichen wird
 * mit dem realen Plan. Reine Funktionen (Testcode, nicht im Bundle); der Lauf steht in refit.test.ts
 * (`npm run bench:refit`, nur mit BKG_REFIT=1).
 *
 * Datei: `research/derived/benchmark/refit-set.json` (Schema `bkgh-refit-set/1`, erzeugt von
 * `datapipeline/bkgh_data/refit.py`, `make refit`; intern, nie ausliefern).
 *
 * Kennzahlen je Fall und Land (Rang-1-Variante; Definitionen wie die Pipeline, damit real und erzeugt vergleichbar sind):
 *  - roomTypeL1: Σ_t |Anteil_gen(t) − Anteil_real(t)| der Netto-Flächenanteile je Raumtyp (0 = gleich, 2 = disjunkt);
 *    groupL1 dasselbe auf Gruppen (TAG, NACHT, NASS, VERKEHR, ABSTELL) – robust gegen Wohnküche ↔ Wohnen + Küche.
 *  - gedAccess: mittlere GED (graph/ged, exakt bis 12 Knoten) jeder erzeugten Wohnung (Vergleichsform mit eigener
 *    Küche, extract.normaliseKitchen) zur ähnlichsten realen Wohnung gleicher Zimmerzahl des Geschosses (sonst aller
 *    Wohnungen des Geschosses); gedSimilarity = 1 − GED / Größe des realen Graphen.
 *  - circShareDelta: Verkehrsflächenanteil (DIELE + FLUR) / Netto über das Geschoss, erzeugt − real.
 *  - facadeUseDelta: Anteil der Fassadenlänge an Aufenthaltsräumen (rules.json roomTypes.habitable), erzeugt − real;
 *    facadeL1 = Σ_t |Fassadenanteil_gen(t) − Fassadenanteil_real(t)|.
 *  - hardFindings: harte Befunde der Rang-1-Variante; sonderloesung: Rang 1 trägt `Variant.sonderloesung`.
 *  - Fehlschlag: Ausnahme, Vorprüfung nicht bestanden oder keine Variante.
 * Über alle Fälle: Zwei-Stichproben-KS der Raumflächen je Raumtyp (erzeugt gegen real, gepoolt), Fehlschlagrate,
 * Anteil Sonderlösungen (alle ausgewählten Varianten), Mediane je Formklasse.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenInput, GenResult, ProfileView, RulesJson, StateId, Variant } from '@/model';
import { type TypedGraph, type UnitGraphJson, gedSimilarity, nearestByGed } from '@/graph';
import { fundingOf } from '../fixtures/builders';
import { sampleUnit, wlHashOf } from './extract';
import { quantile } from './stats';

export const REFIT_SCHEMA = 'bkgh-refit-set/1' as const;
export const REFIT_REPORT_SCHEMA = 'bkgh-refit-report/1' as const;
export const REFIT_PATH = fileURLToPath(new URL('../../../research/derived/benchmark/refit-set.json', import.meta.url));
export const HOLDOUT_PATH = fileURLToPath(new URL('../../../research/derived/holdout.json', import.meta.url));

export const SHAPE_CLASSES = ['orthogonal-rechteckig', 'L/T/U', 'polygonal', 'spitzwinklig', 'gekrümmt', 'tief', 'Kopfbau'] as const;
export const RARE_CLASSES: ReadonlySet<string> = new Set(['polygonal', 'spitzwinklig', 'gekrümmt', 'tief', 'Kopfbau']);

/** Raumtyp → Gruppe für groupL1. */
export const ROOM_GROUP: Readonly<Record<string, string>> = {
  WOHNEN: 'TAG', ESSEN: 'TAG', WOHNKUECHE: 'TAG', KUECHE: 'TAG', KOCHNISCHE: 'TAG',
  SCHLAFEN: 'NACHT', ZIMMER: 'NACHT', SCHALTZIMMER: 'NACHT',
  BAD: 'NASS', WC: 'NASS',
  DIELE: 'VERKEHR', FLUR: 'VERKEHR',
  ABSTELL: 'ABSTELL',
};
const NOT_ROOM: ReadonlySet<string> = new Set(['FREISITZ', 'SCHACHT']);
const CIRC: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);

// --------------------------------------------------------------------------------------------- Datei

export interface RealUnit {
  zi: number;
  netM2: number;
  circShare: number | null;
  passes: boolean;
  /** Austauschformat bkgh-unit-graph/1 (wie unit-graphs-sdv3.jsonl) */
  graph: UnitGraphJson;
}

export interface RealPlan {
  nUnits: number;
  netM2: number;
  roomTypeShares: Record<string, number>;
  roomAreasM2: Record<string, number[]>;
  circShare: number | null;
  facadeUse: { byType: Record<string, number>; habitableShare: number | null; facadeLenM: number };
  units: RealUnit[];
}

export interface RefitSetCase {
  id: string;
  siteId: number;
  planId: number;
  floorId: number;
  buildingId: number;
  u: number;
  shapeClass: string;
  rare: boolean;
  geometry: Record<string, unknown>;
  input: GenInput;
  real: RealPlan;
}

export interface RefitSetFile {
  schema: typeof REFIT_SCHEMA;
  version: number;
  shippable: false;
  internalOnly: true;
  licence: string;
  attribution_de: string;
  holdout: { salt: string; share: number };
  quotas: Record<string, number>;
  counts: { cases: number; rare: number; byClass: Record<string, number>; sites: number; [k: string]: unknown };
  cases: RefitSetCase[];
  [k: string]: unknown;
}

export const refitAvailable = (): boolean => existsSync(REFIT_PATH);

export function loadRefitSet(path = REFIT_PATH): RefitSetFile {
  const doc = JSON.parse(readFileSync(path, 'utf8')) as RefitSetFile;
  if (doc.schema !== REFIT_SCHEMA) throw new Error(`${path}: Schema ${String(doc.schema)} ≠ ${REFIT_SCHEMA}`);
  return doc;
}

/**
 * Kernvorgabe des Laufs: 'fest' = reale Kerne als fixedCores (RFC 014 §7.3), 'frei' = ohne Vorgabe (der Generator setzt
 * die Kerne selbst). Beide zusammen trennen „Generator kann die Form nicht“ von „Generator kann den realen Kern nicht“.
 */
export type CoreMode = 'fest' | 'frei';
export const CORE_MODES: readonly CoreMode[] = ['fest', 'frei'];

/** GenInput eines Falls für ein Land (Förderung folgt dem Land, wie die Golden Floors). */
export function caseInput(c: RefitSetCase, state: StateId, cores: CoreMode = 'fest', raw = false): GenInput {
  const g: GenInput = { ...structuredClone(c.input), state, funding: fundingOf(state) };
  if (cores === 'frei') delete g.fixedCores;
  const outlineRaw = (c.geometry as { outlineRaw?: GenInput['outline'] }).outlineRaw;
  if (raw && outlineRaw) {
    g.outline = structuredClone(outlineRaw);
    delete g.facadeTags; // Kantenindizes gelten für den regularisierten Umriss
  }
  return g;
}

// --------------------------------------------------------------------------------------------- Statistik

/** Zwei-Stichproben-KS sup |F_a − F_b| (exakt, Sprungstellen beider Stichproben). null bei leerer Stichprobe. */
export function ksTwoSample(a: readonly number[], b: readonly number[]): number | null {
  if (!a.length || !b.length) return null;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  let i = 0;
  let j = 0;
  let d = 0;
  while (i < x.length && j < y.length) {
    const v = Math.min(x[i] as number, y[j] as number);
    while (i < x.length && (x[i] as number) <= v) i++;
    while (j < y.length && (y[j] as number) <= v) j++;
    d = Math.max(d, Math.abs(i / x.length - j / y.length));
  }
  return d;
}

/** Σ |p(k) − q(k)| über die Vereinigung der Schlüssel (fehlend = 0). */
export function l1(p: Readonly<Record<string, number>>, q: Readonly<Record<string, number>>): number {
  const keys = new Set([...Object.keys(p), ...Object.keys(q)]);
  let s = 0;
  for (const k of keys) s += Math.abs((p[k] ?? 0) - (q[k] ?? 0));
  return s;
}

/** Anteile je Gruppe (ROOM_GROUP; unbekannte Typen bleiben eigene Gruppe). */
export function groupShares(shares: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(shares)) {
    const g = ROOM_GROUP[k] ?? k;
    out[g] = (out[g] ?? 0) + v;
  }
  return out;
}

const r4 = (x: number | null | undefined): number | null => {
  if (x === null || x === undefined || !Number.isFinite(x)) return null;
  const v = Math.round(x * 1e4) / 1e4;
  return v === 0 ? 0 : v;
};

const median = (xs: readonly (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? r4(quantile(v, 0.5)) : null;
};

// --------------------------------------------------------------------------------------------- Messung

export interface GeneratedPlan {
  netM2: number;
  roomTypeShares: Record<string, number>;
  roomAreasM2: Record<string, number[]>;
  circShare: number | null;
  facadeUse: { byType: Record<string, number>; habitableShare: number | null };
}

/** Kennwerte einer erzeugten Variante (alle Wohnungen, ohne Freisitz und Schacht). */
export function measureVariant(v: Variant): GeneratedPlan {
  const rooms = v.floor.units.flatMap((u) => u.rooms).filter((r) => !NOT_ROOM.has(r.type));
  const net = rooms.reduce((s, r) => s + r.areaNet, 0);
  const areas: Record<string, number[]> = {};
  const byType: Record<string, number> = {};
  const facade: Record<string, number> = {};
  let fTotal = 0;
  let fHab = 0;
  let circ = 0;
  for (const r of rooms) {
    (areas[r.type] ??= []).push(r4(r.areaNet) as number);
    byType[r.type] = (byType[r.type] ?? 0) + r.areaNet;
    if (CIRC.has(r.type)) circ += r.areaNet;
    facade[r.type] = (facade[r.type] ?? 0) + r.facadeLength;
    fTotal += r.facadeLength;
    if (r.habitable) fHab += r.facadeLength;
  }
  const shares = Object.fromEntries(Object.keys(byType).sort().map((k) => [k, r4(net > 0 ? (byType[k] as number) / net : 0) as number]));
  const fShares = fTotal > 0 ? Object.fromEntries(Object.keys(facade).sort().map((k) => [k, r4((facade[k] as number) / fTotal) as number])) : {};
  for (const k of Object.keys(areas)) areas[k]!.sort((a, b) => a - b);
  return {
    netM2: r4(net) as number,
    roomTypeShares: shares,
    roomAreasM2: Object.fromEntries(Object.keys(areas).sort().map((k) => [k, areas[k] as number[]])),
    circShare: net > 0 ? r4(circ / net) : null,
    facadeUse: { byType: fShares, habitableShare: fTotal > 0 ? r4(fHab / fTotal) : null },
  };
}

const typedOf = (g: UnitGraphJson): TypedGraph => ({ nodes: g.nodes.map((n) => ({ id: n.id, type: n.type })), edges: g.edges.map((e) => ({ a: e.a, b: e.b, kind: e.kind })) });

/** Reale Zugangsgraphen eines Falls, geprüft (parseUnitGraph) und als TypedGraph. */
export function realGraphs(c: RefitSetCase): { zi: number; g: TypedGraph }[] {
  return c.real.units.map((u, i) => ({ zi: u.zi, g: typedOf(wlHashOf(u.graph, `${c.id} real[${i}]`).json) }));
}

/** GED jeder erzeugten Wohnung zur ähnlichsten realen Wohnung (gleiche Zimmerzahl bevorzugt). */
export function accessGed(
  c: RefitSetCase, state: StateId, v: Variant, P: ProfileView, rules: RulesJson, shaftMinAreaM2: number,
): { n: number; gedMean: number | null; similarityMean: number | null; exactShare: number | null } {
  const refs = realGraphs(c);
  if (!refs.length || !v.floor.units.length) return { n: 0, gedMean: null, similarityMean: null, exactShare: null };
  let sg = 0;
  let ss = 0;
  let ex = 0;
  let n = 0;
  for (const u of [...v.floor.units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const s = sampleUnit({ caseId: c.id, state }, v, 1, u, P, rules, shaftMinAreaM2);
    const same = refs.filter((r) => r.zi === s.zi);
    const pool = (same.length ? same : refs).map((r) => r.g);
    const best = nearestByGed(s.graphNorm, pool);
    if (!best) continue;
    n++;
    sg += best.ged;
    ss += gedSimilarity(best.ged, pool[best.index] as TypedGraph);
    if (best.exact) ex++;
  }
  return n ? { n, gedMean: r4(sg / n), similarityMean: r4(ss / n), exactShare: r4(ex / n) } : { n: 0, gedMean: null, similarityMean: null, exactShare: null };
}

export type FailureKind = 'error' | 'precheck' | 'noVariants';

export interface RefitCaseResult {
  /** Felder von model RefitResult (RFC 014 §19) … */
  caseId: string;
  roomTypeL1: number | null;
  gedAccess: number | null;
  circShareDelta: number | null;
  facadeUseDelta: number | null;
  hardFindings: number | null;
  /** … und Ergänzungen des Benchmarks */
  state: StateId;
  coreMode: CoreMode;
  shapeClass: string;
  rare: boolean;
  ok: boolean;
  failure: FailureKind | null;
  failureDetail: string | null;
  variants: number;
  groupL1: number | null;
  gedSimilarity: number | null;
  gedExactShare: number | null;
  gedUnits: number;
  circGen: number | null;
  circReal: number | null;
  facadeHabGen: number | null;
  facadeHabReal: number | null;
  facadeL1: number | null;
  sonderloesungTop1: boolean;
  sonderloesungVariants: number;
  fallbackUnitsTop1: number;
  unitsTop1: number;
  unitsReal: number;
  netGenM2: number | null;
  netRealM2: number;
}

/** Vergleich eines Generatorlaufs mit dem realen Plan (r = null: Ausnahme mit `err`). */
export function compareCase(
  c: RefitSetCase, state: StateId, r: GenResult | null, err: string | null, P: ProfileView, rules: RulesJson, shaftMinAreaM2: number,
  coreMode: CoreMode = 'fest',
): { result: RefitCaseResult; generated: GeneratedPlan | null } {
  const base: RefitCaseResult = {
    caseId: c.id, state, coreMode, shapeClass: c.shapeClass, rare: c.rare, ok: false, failure: null, failureDetail: null, variants: 0,
    roomTypeL1: null, groupL1: null, gedAccess: null, gedSimilarity: null, gedExactShare: null, gedUnits: 0,
    circShareDelta: null, circGen: null, circReal: r4(c.real.circShare), facadeUseDelta: null, facadeHabGen: null,
    facadeHabReal: r4(c.real.facadeUse.habitableShare), facadeL1: null, hardFindings: null, sonderloesungTop1: false,
    sonderloesungVariants: 0, fallbackUnitsTop1: 0, unitsTop1: 0, unitsReal: c.real.nUnits, netGenM2: null, netRealM2: c.real.netM2,
  };
  if (!r) return { result: { ...base, failure: 'error', failureDetail: err }, generated: null };
  base.variants = r.variants.length;
  base.sonderloesungVariants = r.variants.filter((v) => !!v.sonderloesung).length;
  if (!r.precheck.ok) return { result: { ...base, failure: 'precheck', failureDetail: r.precheck.fatal.map((f) => f.ruleId).join(', ') || null }, generated: null };
  const top = r.variants[0];
  if (!top) return { result: { ...base, failure: 'noVariants', failureDetail: null }, generated: null };
  const g = measureVariant(top);
  const ged = accessGed(c, state, top, P, rules, shaftMinAreaM2);
  const habG = g.facadeUse.habitableShare;
  const habR = c.real.facadeUse.habitableShare;
  return {
    result: {
      ...base,
      ok: true,
      roomTypeL1: r4(l1(g.roomTypeShares, c.real.roomTypeShares)),
      groupL1: r4(l1(groupShares(g.roomTypeShares), groupShares(c.real.roomTypeShares))),
      gedAccess: ged.gedMean,
      gedSimilarity: ged.similarityMean,
      gedExactShare: ged.exactShare,
      gedUnits: ged.n,
      circGen: g.circShare,
      circShareDelta: g.circShare !== null && c.real.circShare !== null ? r4(g.circShare - c.real.circShare) : null,
      facadeHabGen: habG,
      facadeUseDelta: habG !== null && habR !== null ? r4(habG - habR) : null,
      facadeL1: r4(l1(g.facadeUse.byType, c.real.facadeUse.byType)),
      hardFindings: top.report.hard.length,
      sonderloesungTop1: !!top.sonderloesung,
      fallbackUnitsTop1: top.floor.units.filter((u) => u.synthesizer === 'generic' || u.synthesizer === 'search').length,
      unitsTop1: top.floor.units.length,
      netGenM2: g.netM2,
    },
    generated: g,
  };
}

// --------------------------------------------------------------------------------------------- Zusammenfassung

export interface RefitSummary {
  cases: number;
  ok: number;
  failureRate: number | null;
  failures: Record<string, number>;
  sonderloesungShare: number | null;
  sonderloesungTop1Share: number | null;
  median: { roomTypeL1: number | null; groupL1: number | null; gedAccess: number | null; gedSimilarity: number | null; circGen: number | null; circReal: number | null; circShareDelta: number | null; facadeUseDelta: number | null; facadeL1: number | null; hardFindings: number | null };
  meanAbs: { circShareDelta: number | null; facadeUseDelta: number | null };
  fallbackShareTop1: number | null;
}

export function summarise(rs: readonly RefitCaseResult[]): RefitSummary {
  const ok = rs.filter((r) => r.ok);
  const failures: Record<string, number> = {};
  for (const r of rs) if (r.failure) failures[r.failure] = (failures[r.failure] ?? 0) + 1;
  const variants = rs.reduce((a, r) => a + r.variants, 0);
  const meanAbs = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? r4(v.reduce((a, x) => a + Math.abs(x), 0) / v.length) : null;
  };
  const units = ok.reduce((a, r) => a + r.unitsTop1, 0);
  return {
    cases: rs.length,
    ok: ok.length,
    failureRate: rs.length ? r4(1 - ok.length / rs.length) : null,
    failures: Object.fromEntries(Object.entries(failures).sort()),
    sonderloesungShare: variants ? r4(rs.reduce((a, r) => a + r.sonderloesungVariants, 0) / variants) : null,
    sonderloesungTop1Share: ok.length ? r4(ok.filter((r) => r.sonderloesungTop1).length / ok.length) : null,
    median: {
      roomTypeL1: median(ok.map((r) => r.roomTypeL1)),
      groupL1: median(ok.map((r) => r.groupL1)),
      gedAccess: median(ok.map((r) => r.gedAccess)),
      gedSimilarity: median(ok.map((r) => r.gedSimilarity)),
      circGen: median(ok.map((r) => r.circGen)),
      circReal: median(ok.map((r) => r.circReal)),
      circShareDelta: median(ok.map((r) => r.circShareDelta)),
      facadeUseDelta: median(ok.map((r) => r.facadeUseDelta)),
      facadeL1: median(ok.map((r) => r.facadeL1)),
      hardFindings: median(ok.map((r) => r.hardFindings)),
    },
    meanAbs: { circShareDelta: meanAbs(ok.map((r) => r.circShareDelta)), facadeUseDelta: meanAbs(ok.map((r) => r.facadeUseDelta)) },
    fallbackShareTop1: units ? r4(ok.reduce((a, r) => a + r.fallbackUnitsTop1, 0) / units) : null,
  };
}

/** Zwei-Stichproben-KS der Raumflächen je Raumtyp (gepoolt über die gelungenen Fälle). */
export function roomAreaKs(pairs: readonly { real: RealPlan; gen: GeneratedPlan }[]): Record<string, { ks: number | null; nGen: number; nReal: number }> {
  const gen: Record<string, number[]> = {};
  const real: Record<string, number[]> = {};
  for (const p of pairs) {
    for (const [k, v] of Object.entries(p.gen.roomAreasM2)) (gen[k] ??= []).push(...v);
    for (const [k, v] of Object.entries(p.real.roomAreasM2)) (real[k] ??= []).push(...v);
  }
  const keys = [...new Set([...Object.keys(gen), ...Object.keys(real)])].sort();
  return Object.fromEntries(keys.map((k) => [k, { ks: r4(ksTwoSample(gen[k] ?? [], real[k] ?? [])), nGen: gen[k]?.length ?? 0, nReal: real[k]?.length ?? 0 }]));
}

const fmt = (x: number | null | undefined, d = 3): string => (x === null || x === undefined ? '–' : x.toFixed(d).replace('.', ','));
const pct = (x: number | null | undefined): string => (x === null || x === undefined ? '–' : `${Math.round(x * 100)} %`);

export interface RefitReport {
  schema: typeof REFIT_REPORT_SCHEMA;
  set: { sha256: string; cases: number; rare: number; holdoutSalt: string };
  generator: { rulesVersion: string; goldenHashesSha256: string };
  /** Schlüssel der Zusammenfassungen: '<Land>|<Kernvorgabe>' (z. B. 'SN|fest') */
  runs: string[];
  outline: 'regularisiert' | 'roh';
  /** Referenzmodus (interne Referenzbibliothek geladen); fehlt in Berichten vor Integrator-Runde 1 */
  referenceMode?: boolean;
  summary: Record<string, RefitSummary>;
  byClass: Record<string, Record<string, RefitSummary>>;
  roomAreaKs: Record<string, Record<string, { ks: number | null; nGen: number; nReal: number }>>;
  cases: RefitCaseResult[];
}

/** Deutscher Kurzbericht (ohne Zeitstempel). */
export function renderRefit(doc: RefitReport): string {
  const L: string[] = [];
  L.push('# Refit-Benchmark (RFC 014 E2)', '');
  L.push(`Set: ${doc.set.cases} Geschosse von Holdout-Standorten (${doc.set.rare} seltene Formen), Holdout-Salz \`${doc.set.holdoutSalt}\`, `
    + `Datei-SHA-256 ${doc.set.sha256.slice(0, 12)}…; Regeln ${doc.generator.rulesVersion}. Quelle: Swiss Dwellings v3 / 3C-SD (CC BY 4.0), nur intern.`, '');
  L.push('Rang-1-Variante gegen den realen Plan. L1 = Σ |Δ Flächenanteil|; GED zur ähnlichsten realen Wohnung; Δ = erzeugt − real.', '');
  L.push(`Umriss: ${doc.outline}. Kernvorgabe „fest“ = reale Kerne (fixedCores), „frei“ = Generator setzt die Kerne.`
    + `${doc.referenceMode === undefined ? '' : ` Referenzmodus: ${doc.referenceMode ? 'an (interne Referenzbibliothek)' : 'aus'}.`}`, '');
  L.push('| Lauf | Fälle | Fehlschlag | L1 Typ | L1 Gruppe | GED | GED-Ähnl. | Verkehr erzeugt | Verkehr real | Δ Verkehr | Δ Fassade Aufenthalt | harte Befunde | Sonderlösungen | Fallback Rang 1 |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const s of doc.runs) {
    const m = doc.summary[s];
    if (!m) continue;
    L.push(`| ${s} | ${m.cases} | ${pct(m.failureRate)} | ${fmt(m.median.roomTypeL1)} | ${fmt(m.median.groupL1)} | ${fmt(m.median.gedAccess, 1)} | ${fmt(m.median.gedSimilarity, 2)} | ${pct(m.median.circGen)} | ${pct(m.median.circReal)} | ${fmt(m.median.circShareDelta)} | ${fmt(m.median.facadeUseDelta)} | ${fmt(m.median.hardFindings, 0)} | ${pct(m.sonderloesungShare)} | ${pct(m.fallbackShareTop1)} |`);
  }
  L.push('', '## Je Formklasse (Mediane)', '');
  L.push('| Lauf | Klasse | Fälle | Fehlschlag | L1 Gruppe | GED | Δ Verkehr | Δ Fassade |', '|---|---|---:|---:|---:|---:|---:|---:|');
  for (const s of doc.runs) {
    for (const k of SHAPE_CLASSES) {
      const m = doc.byClass[s]?.[k];
      if (!m) continue;
      L.push(`| ${s} | ${k} | ${m.cases} | ${pct(m.failureRate)} | ${fmt(m.median.groupL1)} | ${fmt(m.median.gedAccess, 1)} | ${fmt(m.median.circShareDelta)} | ${fmt(m.median.facadeUseDelta)} |`);
    }
  }
  L.push('', '## Raumflächen: Zwei-Stichproben-KS erzeugt gegen real (gepoolt)', '');
  L.push('| Lauf | Raumtyp | D_KS | n erzeugt | n real |', '|---|---|---:|---:|---:|');
  for (const s of doc.runs) {
    for (const [t, v] of Object.entries(doc.roomAreaKs[s] ?? {})) L.push(`| ${s} | ${t} | ${fmt(v.ks, 2)} | ${v.nGen} | ${v.nReal} |`);
  }
  const fails = doc.cases.filter((c) => !c.ok);
  if (fails.length) {
    L.push('', '## Fehlschläge', '');
    for (const f of fails) L.push(`- ${f.caseId} (${f.state}|${f.coreMode}, ${f.shapeClass}): ${f.failure}${f.failureDetail ? ` – ${f.failureDetail.split('\n')[0]}` : ''}`);
  }
  L.push('', 'Hinweis: Benchmark, kein Gate. Sonderlösungen werden erst mit WP-E8 befüllt (bis dahin 0 %).', '');
  return `${L.join('\n')}\n`;
}
