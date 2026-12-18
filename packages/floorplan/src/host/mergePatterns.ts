/**
 * Fast gleiche Muster zusammenführen (Dok. 131 §18 Vorschlag 6): Muster aus Plänen mit gleichem Aufbau (gleicher Wohnungstyp,
 * gleiche Räume, gleiche Teilungen – nur die Maße weichen ab) werden zu einem Muster, dessen Spannen alle Vorlagen umfassen:
 *   - je Größe (`size`): kleinstes Minimum, größtes Maximum (ohne Maximum bleibt es offen), Vorzugsmaß der ersten Vorlage,
 *     Wachsen/Schrumpfen das größere
 *   - Feldgrenzen (`requires`): Vereinigung der Breiten und Tiefen
 *   - alles andere (Türen, Absichten, Typologien) von der ersten Vorlage (die führende, z. B. die meistgenutzte)
 * Danach muss das neue Muster im eigenen Feld jeder Vorlage abgeleitet werden; sonst wird nichts zusammengeführt.
 */
import type { UnitPattern } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { hashHex, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary } from '@/gen/unit';
import { benchContextOfSpec, forPattern, type BenchVariant, type Spec } from '@/gen/unit/library/derivability';
import { initData } from './index';
import { GENERAL_PATTERN_PREFIX } from '@/gen/unit/engine/derive';
import { replayPlanPattern } from './planPatterns';

export interface MergeSource {
  pattern: UnitPattern;
  /** gespeicherte Anfrage des Musters (Skizze + Feld, wie Dok. 131 Stufe 2); ohne Feld wird die Vorlage nicht nachgeprüft */
  request?: unknown;
}

export interface MergeOutcome {
  ok: boolean;
  errors: string[];
  pattern: UnitPattern | null;
  /** je Vorlage: im eigenen Feld abgeleitet? */
  checks: { id: string; derived: boolean | null; reason_de: string | null }[];
  /** Feldspannen vorher (je Vorlage) und nachher, m */
  spans: { id: string; width: [number, number] | null; depth: [number, number] | null }[];
}

/** keine Maße: Zahlen, Kennung, Name, Herkunft, Feldgrenzen und Zuschlag fallen weg */
const SKIP = new Set(['id', 'label_de', 'source_de', 'requires', 'prior']);
function structure(v: unknown, key = ''): unknown {
  if (typeof v === 'number') return 0;
  if (Array.isArray(v)) return v.map((x) => structure(x));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      if (key === '' && SKIP.has(k)) continue;
      if (k === 'size') continue;
      o[k] = structure((v as Record<string, unknown>)[k], k);
    }
    return o;
  }
  return v;
}

/** gleicher Aufbau (für die Zusammenführung): gleiche Struktur ohne Maße */
export const sameStructure = (a: UnitPattern, b: UnitPattern): boolean =>
  JSON.stringify(structure(a)) === JSON.stringify(structure(b));

const SPAN = /ctx\.(width|depth)\s*>=\s*([\d.]+)\s*&&\s*ctx\.\1\s*<=\s*([\d.]+)/g;
function spansOf(requires: string | undefined): { width: [number, number] | null; depth: [number, number] | null } {
  const out: { width: [number, number] | null; depth: [number, number] | null } = { width: null, depth: null };
  for (const m of (requires ?? '').matchAll(SPAN)) out[m[1] as 'width' | 'depth'] = [Number(m[2]), Number(m[3])];
  return out;
}

type Size = { min?: number; pref?: number; max?: number; grow?: number; shrink?: number };
function mergeSize(all: Size[]): Size {
  const lead = all[0]!;
  const out: Size = { ...lead };
  const mins = all.map((s) => s.min).filter((x): x is number => typeof x === 'number');
  if (mins.length) out.min = Math.min(...mins);
  if (all.some((s) => typeof s.max !== 'number')) delete out.max;
  else out.max = Math.max(...all.map((s) => s.max as number));
  for (const k of ['grow', 'shrink'] as const) {
    const xs = all.map((s) => s[k]).filter((x): x is number => typeof x === 'number');
    if (xs.length) out[k] = Math.max(...xs);
  }
  return out;
}

/** Spannen aller Vorlagen in die erste übernehmen (gleicher Aufbau vorausgesetzt) */
function mergeTree(all: unknown[]): unknown {
  const lead = all[0];
  if (Array.isArray(lead)) return lead.map((_, i) => mergeTree(all.map((x) => (x as unknown[])[i])));
  if (lead && typeof lead === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(lead as Record<string, unknown>)) {
      if (k === 'size' && v && typeof v === 'object') o[k] = mergeSize(all.map((x) => (x as Record<string, Size>)[k]!));
      else o[k] = mergeTree(all.map((x) => (x as Record<string, unknown>)[k]));
    }
    return o;
  }
  return lead;
}

const fmt = (x: number) => x.toFixed(3);

export function mergePlanPatterns(
  sources: readonly MergeSource[],
  opts: { label_de?: string; state?: string } = {},
): MergeOutcome {
  const fail = (errors: string[], checks: MergeOutcome['checks'] = []): MergeOutcome => ({
    ok: false,
    errors,
    pattern: null,
    checks,
    spans: sources.map((s) => ({ id: s.pattern.id, ...spansOf(s.pattern.requires) })),
  });
  if (sources.length < 2) return fail(['Mindestens zwei Muster zum Zusammenführen.']);
  const lead = sources[0]!.pattern;
  const other = sources.find((s) => !sameStructure(lead, s.pattern));
  if (other)
    return fail([
      `${other.pattern.id} ist anders aufgebaut als ${lead.id} (Räume oder Teilungen) – nur Muster mit gleichem Aufbau lassen sich zusammenführen.`,
    ]);
  const body = mergeTree(sources.map((s) => s.pattern)) as UnitPattern;
  const spans = sources.map((s) => spansOf(s.pattern.requires));
  const union = (k: 'width' | 'depth'): [number, number] | null =>
    spans.every((x) => x[k])
      ? [Math.min(...spans.map((x) => x[k]![0])), Math.max(...spans.map((x) => x[k]![1]))]
      : null;
  const w = union('width');
  const d = union('depth');
  const requires = [
    w ? `ctx.width >= ${fmt(w[0])} && ctx.width <= ${fmt(w[1])}` : '',
    d ? `ctx.depth >= ${fmt(d[0])} && ctx.depth <= ${fmt(d[1])}` : '',
  ]
    .filter(Boolean)
    .join(' && ');
  const priors = sources.map((s) => s.pattern.prior).filter((x): x is number => typeof x === 'number');
  const merged0: UnitPattern = {
    ...body,
    requires,
    ...(priors.length ? { prior: Math.min(...priors) } : {}),
    label_de: opts.label_de ?? lead.label_de,
  };
  const { id: _id, source_de: _s, ...hashed } = merged0;
  void _id;
  void _s;
  const merged: UnitPattern = {
    ...merged0,
    id: `${GENERAL_PATTERN_PREFIX}${lead.contract.template}-${hashHex({ hashed, from: sources.map((s) => s.pattern.id).sort() }).slice(0, 8)}`,
    source_de: `Allgemeines Muster von PLOTRA (aus ${sources.length} fast gleichen Mustern zusammengeführt, vom Admin geprüft)`,
  };
  // Nachprüfung: im eigenen Feld jeder Vorlage
  const init = initData();
  const P = profileView(
    resolveProfile(init.rules, init.stateProfiles, {
      state: (opts.state ?? FALLBACK_STATE) as never,
      funding: 'free',
      mode: 'standard',
    }),
  );
  const options = { ...resolveProjectOptions(undefined), customPatterns: [merged] };
  const cert = certifyLibrary(activeLibrary(options), init.rules, P);
  const checks: MergeOutcome['checks'] = sources.map((s) => {
    const q = (s.request ?? null) as {
      after?: { unitType?: string };
      field?: { variant?: string; spec?: Spec; targetM2?: number };
    } | null;
    if (!q?.field?.spec || !q.field.variant || !q.after?.unitType)
      return { id: s.pattern.id, derived: null, reason_de: 'ohne Feld des Plans – nicht nachgeprüft' };
    try {
      const bc = benchContextOfSpec(
        q.after.unitType as never,
        q.field.variant as BenchVariant,
        q.field.spec,
        `merge|${s.pattern.id}`,
        undefined,
        { shaftVoids: false },
      );
      let ctx = forPattern(bc, merged);
      if (typeof q.field.targetM2 === 'number') {
        const t = Math.round(q.field.targetM2);
        ctx = { ...ctx, targetArea: t, areaBand: [t - 5, t + 5], cacheKey: `${ctx.cacheKey}|t${t}` };
      }
      const r = replayPlanPattern(merged, ctx, cert, P, null, options);
      return {
        id: s.pattern.id,
        derived: r.derived,
        reason_de: r.derived ? null : (r.reasons_de[0] ?? 'nicht abgeleitet'),
      };
    } catch (e) {
      return { id: s.pattern.id, derived: false, reason_de: e instanceof Error ? e.message : String(e) };
    }
  });
  const bad = checks.filter((c) => c.derived === false);
  if (bad.length)
    return fail(
      bad.map((c) => `Im Feld von ${c.id} nicht ableitbar: ${c.reason_de}`),
      checks,
    );
  return {
    ok: true,
    errors: [],
    pattern: merged,
    checks,
    spans: [...sources.map((s, i) => ({ id: s.pattern.id, ...spans[i]! })), { id: merged.id, width: w, depth: d }],
  };
}
