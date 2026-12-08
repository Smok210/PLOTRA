import { DEFAULT_PROJECT_OPTIONS } from '@/model';
import { describe, expect, it } from 'vitest';
import type { SlotContext, UnitPattern } from '@/model';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { benchMatrix, benchVariantsOf, derivationQuality, derivePatternOnly, forPattern } from './derivability';
import { FACTORY_PARENTS, GENERATED_LIBRARY, HAND_LIBRARY, LIBRARY } from './index';
import { buildVariant, parseCode, singleMoves, VARIANT_PRIOR, variantId } from './variantenFabrik';
import variantenJson from './varianten.json';
import nachweisJson from '../__tests__/fixtures/nachweisfelder.json';

/** Variantenfabrik (library/variantenFabrik.ts): committed bench result varianten.json → variants of the standard library. */
const KEPT = (variantenJson as { variants: Record<string, string[]> }).variants;
const VARIANTS = HAND_LIBRARY.filter((p) => /-V[rs]/.test(p.id));
const P = makeProfileView('SN');
const NACHWEIS = nachweisJson as unknown as { proofs: Record<string, string>; contexts: Record<string, SlotContext> };

describe('Variantenfabrik', () => {
  it('jede Variante aus varianten.json steht in der Standardbibliothek, ohne eigene Küchenvarianten', () => {
    const n = Object.values(KEPT).reduce((s, c) => s + c.length, 0);
    expect(VARIANTS.length).toBe(n);
    for (const [id, codes] of Object.entries(KEPT)) {
      expect(FACTORY_PARENTS.some((p) => p.id === id), id).toBe(true);
      for (const c of codes) expect(LIBRARY.some((p) => p.id === variantId(id, c)), `${id} ${c}`).toBe(true);
    }
    expect(HAND_LIBRARY.some((p) => /-V[rs].*-k[gn]$/.test(p.id))).toBe(false);
    expect(new Set(HAND_LIBRARY.map((p) => p.id)).size).toBe(HAND_LIBRARY.length);
  });

  it('Varianten behalten Vertrag und Räume ihres Musters, ändern nur die Reihenfolge, stehen hinter ihm (prior)', () => {
    for (const v of VARIANTS) {
      const parentId = v.id.replace(/-V[^-]+$/, '');
      const parent = FACTORY_PARENTS.find((p) => p.id === parentId) as UnitPattern;
      expect(v.contract).toEqual(parent.contract);
      expect(v.prior).toBe(parent.prior + VARIANT_PRIOR);
      expect(v.rules.length).toBe(parent.rules.length);
      expect(v.label_de.startsWith(`${parent.label_de} – Variante: `)).toBe(true);
      const changed = v.rules.filter((r, i) => JSON.stringify(r.rhs) !== JSON.stringify(parent.rules[i]!.rhs));
      expect(changed.length, v.id).toBeGreaterThan(0);
      expect(changed.length, v.id).toBeLessThanOrEqual(2);
    }
  });

  it('alle Varianten binden an eine zertifizierte Vorlageninstanz', () => {
    const cert = certifyLibrary(LIBRARY, makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
    const bad = VARIANTS.filter((v) => !cert.bindings.find((b) => b.patternId === v.id)?.ok).map((v) => v.id);
    expect(bad).toEqual([]);
  });

  it('Züge: Umkehr nur fester Teilungen, unbekannte Züge werden abgewiesen', () => {
    for (const p of FACTORY_PARENTS) for (const m of singleMoves(p)) {
      const r = p.rules[m.rule]!.rhs;
      expect(r.kind).toBe('split');
      if (m.kind === 'r' && r.kind === 'split') expect(r.order).toBe('fixed');
    }
    expect(() => parseCode('x3')).toThrow();
    expect(() => buildVariant(FACTORY_PARENTS[0]!, 'r999')).toThrow();
  });

  it('jede Variante und jedes Baukasten-Muster leitet in seinem Nachweisfeld ab (Prüffeld oder Feld eines echten Abschnitts)', () => {
    // GENERATED_LIBRARY: auch die Baukasten-Muster mit Zimmer an der Wohnküche (WOHNFLUR_LIBRARY)
    const cert = certifyLibrary(GENERATED_LIBRARY, makeRulesJson(), P, { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
    const proofs = NACHWEIS.proofs;
    const ids = GENERATED_LIBRARY.filter((p) => /-V[rs]/.test(p.id) || p.id.startsWith('ZB-')).map((p) => p.id);
    expect(Object.keys(proofs).sort()).toEqual([...ids].sort());
    const failed: string[] = [];
    for (const id of ids) {
      const p = GENERATED_LIBRARY.find((x) => x.id === id) as UnitPattern;
      const key = proofs[id]!;
      let ctx: SlotContext | undefined;
      if (key.startsWith('K:')) ctx = NACHWEIS.contexts[key];
      else for (const v of benchVariantsOf(p)) {
        const bc = benchMatrix(p.contract.template, v).find((c) => c.id === key);
        if (bc) { ctx = forPattern(bc, p); break; }
      }
      const run = ctx ? derivePatternOnly(ctx, p, cert, P) : null;
      if (!run?.derivations.some((d) => derivationQuality(d, ctx!, P).ok)) failed.push(`${id} @ ${key}`);
    }
    expect(failed).toEqual([]);
  }, 600_000);
});
