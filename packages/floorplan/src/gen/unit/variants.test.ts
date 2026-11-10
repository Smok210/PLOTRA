/**
 * RFC 013: template variants in gen/unit. Option on ⇒ the zone search realises variant instances, but only for slots
 * the base instances cannot fill (last fallback); the layout names the variant (trace TEMPLATE_VARIANT).
 */
import { describe, expect, it } from 'vitest';
import type { CertifiedInstance, LibraryCertification, SlotContext, UnitTypeKey } from '@/model';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxZ2, ctxZ3, derivationProblems } from './__tests__/helpers';
import { deriveUnit, resetDeriveMemo } from './index';

const P = makeProfileView('SN');
const RULES = makeRulesJson();
const ON = resolveProjectOptions({ templateVariants: 'sonderloesungen' });
const CERT_ON = certifyLibrary([], RULES, P, { templateVariants: 'sonderloesungen' });
const BUDGET = BUDGETS.normal;

/** certification of the option „on“ without the base instances of `t` (so that no regular layout exists) */
function onlyVariants(t: UnitTypeKey): LibraryCertification {
  const xs = CERT_ON.instancesByType[t].filter((i) => i.variant);
  return { ...CERT_ON, instancesByType: { ...CERT_ON.instancesByType, [t]: xs } };
}

function variantLayouts(ctx: SlotContext): { ids: string[]; inst: CertifiedInstance[] } {
  resetDeriveMemo();
  const cert = onlyVariants(ctx.unitType);
  const r = deriveUnit(ctx, [], cert, P, BUDGET, ON);
  const byId = new Map(cert.instancesByType[ctx.unitType].map((i) => [i.id, i]));
  for (const d of r.derivations) {
    expect(derivationProblems(d, ctx), d.id).toEqual([]);
    const t = d.trace.find((s) => s.code === 'TEMPLATE_VARIANT');
    expect(t, d.id).toBeDefined();
    expect(byId.get(d.instanceId)?.variant?.id).toBe(t!.params?.['variant']);
  }
  return { ids: r.derivations.map((d) => byId.get(d.instanceId)!.variant!.id), inst: r.derivations.map((d) => byId.get(d.instanceId)!) };
}

describe('Vorlagenvarianten in der Ableitung (RFC 013)', () => {
// BEKANNTE LÜCKE (Merge 05.11.2026, harte Höchstfläche × wip/erschliessung-g1, auf main grün; Nutzer „Als Lücken nach main“):
  // it.fails meldet sich, sobald der Fall wieder erfüllt ist – dann zurück auf it()
  it.fails('3 Zi mit Gäste-WC: Zonen-Suche realisiert die Variante, wenn keine Standardinstanz passt', () => {
    const { ids, inst } = variantLayouts(ctxZ2('3Zi', 10800, 12300, 'standard', true));
    expect(ids.length).toBeGreaterThan(0);
    // RFC 014: the 3 Zi 'vorlage' variants kueche-an-diele and wohnflur may also be realised
    expect(ids).toContain('gaeste-wc');
    for (const id of ids) expect(['gaeste-wc', 'kueche-an-diele', 'wohnflur']).toContain(id);
    for (const i of inst) if (i.variant?.id === 'gaeste-wc') expect(i.nodes.some((n) => n.type === 'WC')).toBe(true);
  }, 120_000);

  it('1 Zi mit separater Küche', () => {
    const { ids } = variantLayouts(ctxZ3('1Zi', 6000, 9000));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids)).toEqual(new Set(['kueche']));
  }, 120_000);

// BEKANNTE LÜCKE (Merge 05.11.2026, harte Höchstfläche × wip/erschliessung-g1, auf main grün; Nutzer „Als Lücken nach main“):
  // it.fails meldet sich, sobald der Fall wieder erfüllt ist – dann zurück auf it()
  it.fails('4 Zi: Sonderlösungen mit ausgewiesenen Abweichungen', () => {
    const ids = new Set<string>();
    for (const ctx of [ctxZ2('4Zi', 10800, 12300, 'standard', true), ctxZ2('4Zi', 12000, 12300, 'standard', true), ctxZ3('4Zi', 10000, 12300)]) {
      resetDeriveMemo();
      const r = deriveUnit(ctx, [], onlyVariants('4Zi'), P, BUDGET, ON);
      for (const d of r.derivations) {
        const t = d.trace.find((s) => s.code === 'TEMPLATE_VARIANT')!;
        // RFC 014: 4 Zi also has the 'vorlage' variants kueche-an-diele and wohnflur (no deviations)
        if (t.params?.['status'] === 'vorlage') continue;
        expect(t.params?.['status']).toBe('sonderloesung');
        expect(t.message_de).toMatch(/Sonderlösung, Abweichungen: /);
        ids.add(String(t.params?.['variant']));
      }
    }
    console.info(`[RFC 013] 4 Zi realisierte Varianten: ${[...ids].sort().join(', ')}`);
    expect(ids.size).toBeGreaterThan(0);
  }, 120_000);

  it('Standardinstanzen vorhanden ⇒ keine Variantensuche (Ergebnis wie ohne Option)', () => {
    resetDeriveMemo();
    const ctx = ctxZ2('3Zi');
    const on = deriveUnit(ctx, [], CERT_ON, P, BUDGET, ON);
    expect(on.derivations.length).toBeGreaterThan(0);
    expect(on.derivations.some((d) => d.trace.some((t) => t.code === 'TEMPLATE_VARIANT'))).toBe(false);
    resetDeriveMemo();
    const off = deriveUnit(ctx, [], certifyLibrary([], RULES, P), P, BUDGET, resolveProjectOptions(undefined));
    expect(on.derivations.map((d) => [d.instanceId, d.rooms])).toEqual(off.derivations.map((d) => [d.instanceId, d.rooms]));
  }, 120_000);
});
