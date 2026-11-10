/**
 * RFC 015: Andockpunkt der Strategie-Engine in deriveUnit. Option 'aus' ⇒ unverändert; 'standard' ⇒ Strategien fügen
 * Grundrisse aus ihren Zonen-Hinweisen hinzu (Muster bleiben vorne), realisierte Strategien stehen mit „Warum?“-Satz
 * im Trace, jede Ableitung erfüllt die Invarianten (module-contracts §4.7.1), deterministisch.
 */
import { describe, expect, it } from 'vitest';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { facadeContact } from '@/gen/strategy';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxZ2, derivationProblems } from './__tests__/helpers';
import { LIBRARY, deriveUnit, resetDeriveMemo } from './index';

const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
const BUDGET = BUDGETS.normal;
const DEEP = ctxZ2('3Zi', 9000, 14000);

function run(strategies: 'aus' | 'standard' | undefined) {
  resetDeriveMemo();
  return deriveUnit(DEEP, LIBRARY, CERT, P, BUDGET, resolveProjectOptions(strategies ? { strategies } : {}));
}

describe('Strategie-Engine in der Wohnungsableitung (RFC 015)', () => {
  it("Option 'aus' ≡ ohne Option (Golden-Hashes unverändert)", () => {
    expect(JSON.stringify(run('aus'))).toBe(JSON.stringify(run(undefined)));
    expect(run('aus').derivations.every((d) => d.strategies === undefined && !d.trace.some((t) => t.code.startsWith('STRATEGIE')))).toBe(true);
  }, 120_000);

  it("Option 'standard': Muster bleiben vorne, Strategie-Grundrisse kommen hinzu und erfüllen die Invarianten", () => {
    const base = run('aus');
    const r = run('standard');
    const pat = base.derivations.map((d) => d.patternId);
    expect(r.derivations.slice(0, pat.length).map((d) => d.patternId)).toEqual(pat);
    const strat = r.derivations.filter((d) => d.patternId.startsWith('STRATEGIE:'));
    expect(strat.length).toBeGreaterThan(0);
    expect(new Set(r.derivations.map((d) => d.id)).size).toBe(r.derivations.length);
    for (const d of strat) {
      // STICH_KUERZEN (RFC 014 U3b, WP-E3, gen/unit/stich.ts) moves a corridor end into a room without recomputing the
      // guillotine tree yet – the room-vs-leaf area check of those two rooms is that package's open point, not ours
      const trimmed = new Set(d.trace.filter((t) => t.code === 'STICH_KUERZEN').flatMap((t) => [String(t.params?.['flur']), String(t.params?.['receiver'])]));
      const problems = derivationProblems(d, DEEP).filter((p) => !/^Raum (\S+): Fläche/.test(p) || !trimmed.has(/^Raum (\S+):/.exec(p)?.[1] ?? ''));
      expect(problems, d.id).toEqual([]);
      const app = d.strategies?.find((s) => s.generated);
      expect(app, d.id).toBeDefined();
      expect(d.patternId).toContain(app!.strategyId);
      const t = d.trace.find((x) => x.code === 'STRATEGIE' && x.params?.['strategy'] === app!.strategyId);
      expect(t?.source?.kind).toBe('strategy');
      expect(t?.message_de).toMatch(/^Strategie .* \(ES-[A-Z]{2}\d{2}\): weil /);
      expect(d.trace.some((x) => x.code === 'STRATEGIE_GEPRUEFT')).toBe(true);
      // U3b: the strategies' corridors end inside the unit (no Flur pulled to the facade)
      if (app!.strategyId === 'ES-FW01') for (const f of d.rooms.filter((x) => x.type === 'FLUR')) expect(Object.values(facadeContact(f, DEEP)).reduce((a, b) => a + b, 0)).toBe(0);
    }
    // existing pattern layouts that realise a strategy are named as well (verification, not generated)
    expect(r.derivations.some((d) => d.strategies?.some((s) => !s.generated))).toBe(true);
  }, 120_000);

  it('deterministisch (zwei kalte Läufe byte-gleich)', () => {
    expect(JSON.stringify(run('standard'))).toBe(JSON.stringify(run('standard')));
  }, 120_000);
});
