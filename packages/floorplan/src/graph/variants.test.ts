import { describe, expect, it } from 'vitest';
import { UNIT_TYPE_KEYS, type ExpandOptions, type UnitTemplate, type UnitTypeKey } from '@/model';
import { makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { certify, certifyInstances, defaultExpandOptions } from './certify';
import { certifyLibrary } from './contract';
import { expandTemplate } from './expand';
import { bfs, buildAdj } from './internal';
import { templateFor } from './templates';
import { applyVariant, ARBEITSZIMMER_ID, arbeitszimmerVariant, CODE_VARIANTS, expandWithVariants, variantIds } from './variants';

const rules = makeRulesJson();
const P = makeProfileView('SN');
const opts = (t: UnitTypeKey, o: Partial<ExpandOptions> = {}): ExpandOptions => ({ ...defaultExpandOptions(rules, P, t), ...o });
const variantsOf = (t: UnitTypeKey): string[] => Object.keys(templateFor(rules, t).variants ?? {}).sort();

describe('rules.json template variants (RFC 013)', () => {
  it('declares the approved variants', () => {
    expect(variantsOf('1Zi')).toEqual(['kueche']);
    // RFC 014: kueche-an-diele (U1, 2–4 Zi) and wohnflur (U3, 3–5 Zi), status vorlage
    expect(variantsOf('2Zi')).toEqual(['kueche-an-diele']);
    expect(variantsOf('3Zi')).toEqual(['gaeste-wc', 'kueche-an-diele', 'wohnflur']);
    expect(variantsOf('4Zi')).toEqual(['kueche-an-diele', 'ohne-flur', 'wc-am-flur', 'wohnen-am-flur', 'wohnflur', 'zimmer-an-diele']);
    expect(variantsOf('5Zi')).toEqual(['wohnflur']);
  });

  it('every variant: status matches its deviations, evidence share ≥ 15 % and consistent', () => {
    for (const t of UNIT_TYPE_KEYS) {
      for (const [id, v] of Object.entries(templateFor(rules, t).variants ?? {})) {
        expect(v.status === 'vorlage', `${t}/${id}`).toBe(v.deviations_de.length === 0);
        expect(v.evidence, `${t}/${id}: evidence`).toBeDefined();
        const e = v.evidence!;
        // RFC 014: a documented user decision (decision_de) admits a variant below the 15 % threshold of RFC 013
        if (!v.decision_de) expect(e.share, `${t}/${id}: share`).toBeGreaterThanOrEqual(0.15);
        expect(Math.abs(e.n / e.nTotal - e.share), `${t}/${id}: n/nTotal`).toBeLessThan(0.001);
        // forbidden pairs (C-H2) are never patched
        expect(Object.keys(v.patch).some((k) => k.toLowerCase().includes('forbidden')), `${t}/${id}`).toBe(false);
      }
    }
  });

  it('every variant expands to certified instances the base template does not produce', () => {
    for (const t of UNIT_TYPE_KEYS) {
      const tpl = templateFor(rules, t);
      const base = new Set(expandTemplate(tpl, opts(t), P).map((x) => x.wlHash));
      for (const id of variantsOf(t)) {
        const vt = applyVariant(tpl, id);
        expect(vt.variants).toBeUndefined();
        const xs = expandTemplate(vt, opts(t), P);
        const fresh = xs.filter((x) => !base.has(x.wlHash));
        expect(fresh.length, `${t}/${id}`).toBeGreaterThan(0);
        for (const x of xs) expect(certify(x, vt, P).ok, `${t}/${id} ${x.id}`).toBe(true);
      }
    }
  });

  it("'aus' (and absent) adds only 'Zimmer an der Wohnküche' (always allowed, Nutzer 24.11.2026); base instances stay a prefix", () => {
    for (const t of UNIT_TYPE_KEYS) {
      const tpl = templateFor(rules, t);
      const base = expandTemplate(tpl, opts(t), P);
      for (const o of [opts(t), opts(t, { templateVariants: 'aus' })]) {
        const all = expandWithVariants(tpl, o, P);
        expect(JSON.stringify(all.slice(0, base.length))).toBe(JSON.stringify(base));
        const extra = all.slice(base.length);
        expect(extra.every((g) => g.variant?.id === ARBEITSZIMMER_ID), t).toBe(true);
        expect(extra.length > 0, t).toBe(arbeitszimmerVariant(tpl) !== null);
      }
    }
    const a = certifyInstances(rules, P, (t) => opts(t, { areaSurplus: 0 }));
    const b = certifyInstances(rules, P, (t) => opts(t, { areaSurplus: 0, templateVariants: 'aus' }));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it("'vorlagen' adds only status 'vorlage', 'sonderloesungen' all; base instances stay a prefix", () => {
    for (const t of UNIT_TYPE_KEYS) {
      const tpl = templateFor(rules, t);
      const base = expandTemplate(tpl, opts(t), P);
      for (const mode of ['vorlagen', 'sonderloesungen'] as const) {
        const xs = expandWithVariants(tpl, opts(t, { templateVariants: mode }), P);
        expect(JSON.stringify(xs.slice(0, base.length))).toBe(JSON.stringify(base));
        const extra = xs.slice(base.length);
        expect(new Set(xs.map((x) => x.wlHash)).size).toBe(xs.length);
        for (const x of extra) {
          expect(x.variant).toBeDefined();
          expect(x.choices['variant']).toBe(x.variant!.id);
          expect(x.id).toBe(`${t}#${x.wlHash.slice(0, 8)}`);
          if (mode === 'vorlagen') expect(x.variant!.status).toBe('vorlage');
        }
        // Nutzer 05.11.2026: the code-level variant 'arbeitszimmer' (Zimmer an der Wohnküche) comes on top of rules.json
        const az = extra.some((x) => x.variant!.id === ARBEITSZIMMER_ID);
        if (az) expect(arbeitszimmerVariant(tpl)).not.toBeNull();
        // RFC 023: the code-level Laubengang-tief variants (CODE_VARIANTS) come on top as well
        const code = CODE_VARIANTS.filter((c) => c.template === tpl.key && extra.some((x) => x.variant!.id === c.id)).map((c) => c.id);
        expect(new Set(extra.map((x) => x.variant!.id))).toEqual(new Set([...variantIds(tpl, mode), ...(az ? [ARBEITSZIMMER_ID] : []), ...code]));
      }
    }
  });

  it('variant order: vorlage before sonderloesung, then id', () => {
    const tpl = templateFor(rules, '4Zi');
    expect(variantIds(tpl, 'aus')).toEqual([]);
    expect(variantIds(tpl, undefined)).toEqual([]);
    expect(variantIds(tpl, 'vorlagen')).toEqual(['kueche-an-diele', 'wohnflur']);
    expect(variantIds(tpl, 'sonderloesungen')).toEqual(['kueche-an-diele', 'wohnflur', 'ohne-flur', 'wc-am-flur', 'wohnen-am-flur', 'zimmer-an-diele']);
    expect(variantIds(templateFor(rules, '3Zi'), 'vorlagen')).toEqual(['gaeste-wc', 'kueche-an-diele', 'wohnflur']);
  });

  it('3 Zi gaeste-wc: WC at the Diele in depth 2, at the shaft', () => {
    const xs = expandWithVariants(templateFor(rules, '3Zi'), opts('3Zi', { areaSurplus: 0, templateVariants: 'vorlagen' }), P).filter((x) => x.variant?.id === 'gaeste-wc');
    expect(xs.length).toBeGreaterThan(0);
    for (const x of xs) {
      expect(x.nodes.filter((n) => n.type === 'WC').map((n) => n.id)).toEqual(['wc']);
      expect(x.accessEdges).toContainEqual({ a: 'd', b: 'wc', kind: 'door' });
      expect(x.shaftAdjacent).toContain('wc');
      expect(bfs(buildAdj(x.nodes.map((n) => n.id), x.accessEdges), 'ext').get('wc')).toBe(2);
    }
  });

  it('1 Zi kueche: separate KUECHE reached from Diele and/or Wohnen, no Kochnische', () => {
    const xs = expandWithVariants(templateFor(rules, '1Zi'), opts('1Zi', { areaSurplus: 0, templateVariants: 'vorlagen' }), P).filter((x) => x.variant);
    expect(xs.length).toBeGreaterThan(0);
    const via = new Set<string>();
    for (const x of xs) {
      expect(x.nodes.some((n) => n.type === 'KOCHNISCHE')).toBe(false);
      expect(x.nodes.find((n) => n.id === 'k')?.type).toBe('KUECHE');
      expect(x.shaftAdjacent).toContain('k');
      for (const e of x.accessEdges) if (e.b === 'k' || e.a === 'k') via.add(e.a === 'k' ? e.b : e.a);
    }
    expect(via).toEqual(new Set(['d', 'w']));
  });

  it('4 Zi Sonderlösungen realise their topology', () => {
    const tpl = templateFor(rules, '4Zi');
    const xs = expandWithVariants(tpl, opts('4Zi', { areaSurplus: 0, templateVariants: 'sonderloesungen' }), P).filter((x) => x.variant);
    const of = (id: string) => xs.filter((x) => x.variant!.id === id);
    const nb = (x: (typeof xs)[number], id: string) => x.accessEdges.filter((e) => e.a === id || e.b === id).map((e) => (e.a === id ? e.b : e.a));
    for (const x of of('ohne-flur')) expect(x.nodes.some((n) => n.type === 'FLUR')).toBe(false);
    for (const x of of('wc-am-flur')) expect(nb(x, 'wc')).toEqual(['fl']);
    for (const x of of('wohnen-am-flur')) {
      const w = x.nodes.find((n) => n.members.includes('w'))!;
      expect(nb(x, w.id)).toContain('fl');
      // only the kitchen of a merged Wohnküche may keep its door to the Diele (day ring d–k)
      if (!w.members.includes('k')) expect(nb(x, w.id)).not.toContain('d');
    }
    for (const x of of('zimmer-an-diele')) expect(['s', 'z1', 'z2'].some((r) => nb(x, r).includes('d'))).toBe(true);
    for (const id of variantsOf('4Zi')) {
      expect(of(id).length, id).toBeGreaterThan(0);
      if (tpl.variants![id]!.status !== 'sonderloesung') continue;
      for (const x of of(id)) expect(x.variant!.deviations_de.length).toBeGreaterThan(0);
    }
  });

  it('RFC 014 kueche-an-diele (U1): closed kitchen with a door to the Diele only, certified', () => {
    for (const t of ['2Zi', '3Zi', '4Zi'] as const) {
      const xs = expandWithVariants(templateFor(rules, t), opts(t, { areaSurplus: 0, templateVariants: 'vorlagen' }), P).filter((x) => x.variant?.id === 'kueche-an-diele');
      expect(xs.length, t).toBeGreaterThan(0);
      for (const x of xs) {
        const k = x.nodes.find((n) => n.members.includes('k'))!;
        expect(k.members, `${t} ${x.id}`).toEqual(['k']);
        const nb = x.accessEdges.filter((e) => e.a === k.id || e.b === k.id).map((e) => (e.a === k.id ? e.b : e.a));
        expect(nb, `${t} ${x.id}`).toEqual(['d']);
        expect(x.shaftAdjacent).toContain('k');
      }
    }
  });

  it('RFC 014 wohnflur (U3): Flur only behind a day room, bedrooms stay leaves; base template rejects it', () => {
    for (const t of ['3Zi', '4Zi', '5Zi'] as const) {
      const tpl = templateFor(rules, t);
      const vt = applyVariant(tpl, 'wohnflur');
      expect(vt.accessGraph.wohnflur).toBe(true);
      const xs = expandWithVariants(tpl, opts(t, { areaSurplus: 0, templateVariants: 'vorlagen' }), P).filter((x) => x.variant?.id === 'wohnflur');
      expect(xs.length, t).toBeGreaterThan(0);
      for (const x of xs) {
        const type = new Map(x.nodes.map((n) => [n.id, n.type] as const));
        const fl = x.nodes.find((n) => n.type === 'FLUR')!;
        const flNb = x.accessEdges.filter((e) => e.a === fl.id || e.b === fl.id).map((e) => type.get(e.a === fl.id ? e.b : e.a));
        expect(flNb.some((ty) => ty === 'WOHNEN' || ty === 'ESSEN' || ty === 'WOHNKUECHE'), `${t} ${x.id}`).toBe(true);
        expect(flNb, `${t} ${x.id}`).not.toContain('DIELE');
        for (const n of x.nodes.filter((m) => m.type === 'SCHLAFEN' || m.type === 'ZIMMER')) {
          const deg = x.accessEdges.filter((e) => (e.a === n.id || e.b === n.id) && type.get(e.a === n.id ? e.b : e.a) !== 'FREISITZ').length;
          expect(deg, `${t} ${x.id} ${n.id}`).toBe(1);
        }
        expect(certify(x, vt, P).ok, `${t} ${x.id}`).toBe(true);
        expect(certify(x, { ...tpl, variants: undefined }, P).violations.map((v) => v.ruleId), `${t} ${x.id}`).toContain('C-H3');
      }
    }
  });

  it('certifyLibrary: option off ≡ before; on ⇒ separate cache entry with variant instances', () => {
    const off = certifyLibrary([], rules, P);
    expect(certifyLibrary([], rules, P, { templateVariants: 'aus' })).toBe(off);
    const on = certifyLibrary([], rules, P, { templateVariants: 'vorlagen' });
    expect(on).not.toBe(off);
    expect(on.instancesByType['3Zi'].length).toBeGreaterThan(off.instancesByType['3Zi'].length);
    // RFC 014: 4 Zi has 'vorlage' variants (kueche-an-diele, wohnflur), never a Sonderlösung under 'vorlagen'
    expect(on.instancesByType['4Zi'].some((i) => i.variant?.status === 'sonderloesung')).toBe(false);
    expect(off.instancesByType['3Zi'].some((i) => i.variant && i.variant.id !== ARBEITSZIMMER_ID)).toBe(false);
  });
});

describe('applyVariant – patch errors are data errors', () => {
  const tpl3 = (): UnitTemplate => templateFor(rules, '3Zi');
  const withVariant = (patch: object): UnitTemplate => ({
    ...tpl3(),
    variants: { x: { label_de: 'x', status: 'vorlage', deviations_de: [], patch } },
  });
  it('rejects unknown variants and unfitting patches', () => {
    expect(() => applyVariant(tpl3(), 'fehlt')).toThrow(/Vorlagenvariante fehlt/);
    expect(() => applyVariant(withVariant({ removeEdges: [{ a: 'd', b: 'zz' }] }), 'x')).toThrow(/removeEdges/);
    expect(() => applyVariant(withVariant({ removeNodes: ['zz'] }), 'x')).toThrow(/removeNodes/);
    expect(() => applyVariant(withVariant({ removeNodes: ['e'] }), 'x')).toThrow(/verweist/);
    expect(() => applyVariant(withVariant({ removeNodes: ['ext'] }), 'x')).toThrow(/EXT/);
    expect(() => applyVariant(withVariant({ addNodes: [{ id: 'd', type: 'DIELE' }] }), 'x')).toThrow(/addNodes/);
    expect(() => applyVariant(withVariant({ addEdges: [{ a: 'd', b: 'zz', kind: 'door', required: true }] }), 'x')).toThrow(/addEdges/);
    expect(() => applyVariant(withVariant({ addEdges: [{ a: 'ext', b: 'd', kind: 'door', required: true }] }), 'x')).toThrow(/gibt es schon/);
  });
  it('removeNodes drops edges and endpoint alternatives', () => {
    const t = applyVariant(withVariant({ removeNodes: ['fl'] }), 'x');
    expect(t.accessGraph.nodes.some((n) => n.id === 'fl')).toBe(false);
    expect(t.accessGraph.edges.some((e) => e.a.split('|').includes('fl') || e.b === 'fl')).toBe(false);
    expect(t.accessGraph.edges).toContainEqual({ a: 'd', b: 's', kind: 'door', required: true });
  });
});
