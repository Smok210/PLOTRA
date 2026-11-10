/**
 * Synthetic data-pattern candidates for tests (Phase C Fixer 2). The shipped research/derived/pattern-candidates.json
 * may hold no candidate at all (mining_version 4: the only former candidate fell below P1 after the tolerant twin
 * merge), so every test of the data-pattern path – loading, review sheet, preview option end to end – runs on this
 * fixture instead of the bundled file.
 *
 * The candidates are NOT mined from any dataset: they are renamed copies of authored hand patterns (own designs from
 * the rule set) with slightly changed sizes, wrapped in the bkgh-pattern-candidates/1 envelope with made-up but
 * guardrail-conform counts (n ≥ 10 from ≥ 3 sites). Licence 'proprietary-own', source 'own'. Nothing here is shipped.
 *
 * Import note: only the hand-pattern module is imported (not library/index.ts or data.ts), so a test can mock the
 * bundled candidates file with this fixture (vi.mock) without a circular import. Lives in gen/unit (own module, no
 * barrel needed); never imported by app code.
 */
import type { GRule, SizeSpec, UnitPattern } from '@/model';
import { LG_1ZI_A, LG_2ZI_A, Z3_2ZI_EINSEITIG_A } from '../library/einseitig';

export const SYNTH_PREFIX = 'MN-SYNTH-';
export const SYNTH_ATTRIBUTION_DE = 'Synthetische Testkandidaten (BKG-H, eigene Handmuster umbenannt) – keine Datensatz-Ableitung, nicht ausgeliefert';

const q = (p10: number, p20: number, p50: number, p80: number, p90: number) => ({ p10, p20, p50, p80, p90 });

/** Copy of a hand pattern as a candidate: new id, prior 0, optional size change of one split child. */
function clonePattern(base: UnitPattern, id: string, tweak?: { lhs: string; sym: string; size: SizeSpec }): Record<string, unknown> {
  const p = structuredClone(base) as UnitPattern & { mining?: unknown };
  delete p.mining;
  p.id = id;
  p.label_de = `${base.label_de} (synthetischer Testkandidat)`;
  p.prior = 0;
  p.source_de = `Synthetischer Testkandidat (Kopie von ${base.id}), Cluster SYNTH-${id.slice(SYNTH_PREFIX.length)}, n = 12, 4 Sites`;
  if (tweak) {
    const r = p.rules.find((x: GRule) => x.lhs === tweak.lhs && x.rhs.kind === 'split');
    if (!r || r.rhs.kind !== 'split') throw new Error(`syntheticCandidates: keine Teilung ${tweak.lhs} in ${base.id}`);
    const c = r.rhs.children.find((k) => k.sym === tweak.sym);
    if (!c) throw new Error(`syntheticCandidates: kein Kind ${tweak.sym} in ${base.id}/${tweak.lhs}`);
    c.size = tweak.size;
  }
  return JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
}

function candidate(pattern: Record<string, unknown>, template: string, extra: { widthM: ReturnType<typeof q>; depthM: ReturnType<typeof q>; netAreaM2: ReturnType<typeof q>; facadeConfig: string; entrySide: 'N' | 'W' | 'S' | 'E' }) {
  const id = String(pattern['id']);
  return {
    id,
    clusterId: `SYNTH-${id.slice(SYNTH_PREFIX.length)}`,
    level: 'A',
    priorityClass: template,
    classes: [template],
    n: 12,
    nDistinct: 12,
    sites: 4,
    maxSiteShare: 0.33,
    shareOfZi: 0.02,
    entrySide: extra.entrySide,
    facadeConfig: extra.facadeConfig,
    slicing: 'SYNTH',
    wlHash: 'synth',
    binding: { contractFrom: 'exact' as const, instanceId: `${template}#synth`, template, profile: 'SN', membersBoundShare: 1, boundN: 12, boundSites: 4 },
    appCheck: { ok: true, guardError: null, patternErrors: [] },
    stats: {
      widthM: extra.widthM,
      depthM: extra.depthM,
      netAreaM2: extra.netAreaM2,
      wetAtShaftShare: { b: 0.8 },
      notchShare: 0,
      kitchenOpenShare: 0.5,
      bedroomFreisitzDoorShare: 0,
    },
    pattern,
  };
}

/** The synthetic candidates file (fresh object per call). */
export function syntheticCandidatesFile(): { candidates: ReturnType<typeof candidate>[]; [k: string]: unknown } {
  // bedroom bounded to 3,125–3,625 m (the hand patterns let it grow): other geometry than the hand copy
  const bed: SizeSpec = { min: 3.125, pref: 3.375, max: 3.625 };
  const z3 = clonePattern(Z3_2ZI_EINSEITIG_A, `${SYNTH_PREFIX}2Zi-EINSEITIG-a`, { lhs: 'FRONT', sym: 'SL', size: bed });
  const lg = clonePattern(LG_2ZI_A, `${SYNTH_PREFIX}2Zi-LG-a`, { lhs: 'FRONT', sym: 'SL', size: bed });
  // exact copy of the 1-Zi gallery pattern (selected on G1, the middle unit): exercises the preview end to end
  const lg1 = clonePattern(LG_1ZI_A, `${SYNTH_PREFIX}1Zi-LG-a`);
  return {
    schema: 'bkgh-pattern-candidates/1',
    licence: 'proprietary-own',
    source: 'own',
    shippable: true,
    tdmIntermediate: false,
    prelim: false,
    attribution_de: SYNTH_ATTRIBUTION_DE,
    counts: { candidates: 3 },
    candidates: [
      candidate(z3, '2Zi', { widthM: q(7.5, 7.75, 8.25, 8.75, 9.0), depthM: q(6.0, 6.25, 6.75, 7.25, 7.5), netAreaM2: q(52, 54, 57, 61, 63), facadeConfig: 'single', entrySide: 'N' }),
      candidate(lg, '2Zi', { widthM: q(6.0, 6.25, 6.75, 7.25, 7.5), depthM: q(7.5, 7.75, 8.25, 8.75, 9.0), netAreaM2: q(48, 50, 53, 57, 59), facadeConfig: 'gallery', entrySide: 'N' }),
      candidate(lg1, '1Zi', { widthM: q(4.5, 4.75, 5.0, 5.5, 5.75), depthM: q(7.5, 7.75, 8.25, 8.75, 9.0), netAreaM2: q(34, 36, 38, 41, 43), facadeConfig: 'gallery', entrySide: 'N' }),
    ],
  };
}
