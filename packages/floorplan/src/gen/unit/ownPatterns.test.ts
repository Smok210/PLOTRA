// Dok. 131 §17: eigene Muster des Büros gehen im Feld vor – knapp vor dem besten anderen Grundriss, das Lernen (Zuschlag) wirkt.
import { describe, expect, it } from 'vitest';
import type { DeriveResult, ProjectOptions, UnitDerivation, UnitPattern } from '@/model';
import { preferOwn, OWN_PRIOR_BASE } from './index';

const der = (id: string, patternId: string, cost: number, extra: Partial<UnitDerivation> = {}): UnitDerivation =>
  ({ id, cacheKey: 'k', patternId, instanceId: 'i', synthesizer: 'pattern', rooms: [], tree: null, cuts: [], intents: [], cost, costTerms: {}, repair: null, trace: [], ...extra }) as unknown as UnitDerivation;
const res = (ds: UnitDerivation[]): DeriveResult => ({ derivations: ds, rejections: [], stats: {} as DeriveResult['stats'] });
const pat = (id: string, prior: number) => ({ id, prior }) as unknown as UnitPattern;
const opts = (ids: string[]) => ({ customPatterns: ids.map((id) => pat(id, OWN_PRIOR_BASE)) }) as unknown as ProjectOptions;

describe('eigene Muster gehen vor (Dok. 131 §17)', () => {
  it('ein teureres eigenes Muster liegt knapp vor dem besten anderen Grundriss', () => {
    const r = preferOwn(res([der('a', 'Z3-2Zi-MITTE-a', 1.42), der('b', 'VS-2Zi-KOMPAKT-a', 2.61), der('c', 'MU-2Zi-x', 3.08)]), [pat('MU-2Zi-x', OWN_PRIOR_BASE)], opts(['MU-2Zi-x']));
    expect(r.derivations[0]!.patternId).toBe('MU-2Zi-x');
    expect(r.derivations[0]!.cost).toBeLessThan(1.42);
    expect(r.derivations[0]!.costTerms.ownPattern).toBeLessThan(0);
    expect(r.derivations[0]!.trace.some((t) => t.code === 'OWN_PATTERN')).toBe(true);
  });

  it('ein oft stark bearbeitetes Muster (höherer Zuschlag) fällt um die Differenz zurück', () => {
    const r = preferOwn(res([der('a', 'Z3-2Zi-MITTE-a', 1.42), der('c', 'MU-2Zi-x', 3.08)]), [pat('MU-2Zi-x', OWN_PRIOR_BASE + 0.25)], opts(['MU-2Zi-x']));
    expect(r.derivations[0]!.patternId).toBe('Z3-2Zi-MITTE-a');
    expect(r.derivations.find((d) => d.patternId === 'MU-2Zi-x')!.cost).toBeCloseTo(1.42 - 0.01 + 0.25, 2);
  });

  it('ohne eigene Muster oder ohne andere Grundrisse bleibt alles, wie es ist', () => {
    const a = res([der('a', 'Z3-2Zi-MITTE-a', 1.42)]);
    expect(preferOwn(a, [], opts([]))).toBe(a);
    const b = res([der('c', 'MU-2Zi-x', 3.08)]);
    expect(preferOwn(b, [pat('MU-2Zi-x', OWN_PRIOR_BASE)], opts(['MU-2Zi-x']))).toBe(b);
    // ein billigeres eigenes Muster wird nicht teurer
    const c = preferOwn(res([der('a', 'Z3-2Zi-MITTE-a', 1.42), der('c', 'MU-2Zi-x', 0.5)]), [pat('MU-2Zi-x', OWN_PRIOR_BASE)], opts(['MU-2Zi-x']));
    expect(c.derivations[0]!.cost).toBe(0.5);
  });

  it('vorläufige Grundrisse (Bad wartet auf eigenen Schacht) zählen nicht als bester anderer Grundriss', () => {
    const r = preferOwn(res([der('a:ownShaft', 'Z3-2Zi-MITTE-a', 0.2), der('b', 'VS-2Zi-KOMPAKT-a', 2.61), der('c', 'MU-2Zi-x', 3.08)]), [pat('MU-2Zi-x', OWN_PRIOR_BASE)], opts(['MU-2Zi-x']));
    expect(r.derivations.find((d) => d.patternId === 'MU-2Zi-x')!.cost).toBeCloseTo(2.6, 2);
  });
});
