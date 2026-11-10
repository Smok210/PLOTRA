import { describe, expect, it } from 'vitest';
import type { CertifiedInstance, KitchenMode, UnitDerivation } from '@/model';
import { BUDGETS, resolveProjectOptions, stableStringify } from '@/core';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxZ2, derivationProblems, referenceContexts } from './__tests__/helpers';
import { unitParams } from './engine/params';
import { LIBRARY, deriveUnit, zoneDerive } from './index';
import { contractKitchenKind, diverseByKind, kitchenAccepts, kitchenKindOf, kitchenRank, type KitchenKind } from './kitchen';

/** RFC 011, Büroentscheidung D4: kitchen mode in gen/unit (patterns, GENERIC, zone search). */
const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
const instById = new Map<string, CertifiedInstance>(Object.values(CERT.instancesByType).flat().map((i) => [i.id, i]));
const kindOfDerivation = (d: UnitDerivation): KitchenKind => {
  const inst = instById.get(d.instanceId);
  return inst ? kitchenKindOf(inst.nodes, inst.accessEdges) : 'none';
};
const fellBack = (d: UnitDerivation) => d.trace.some((t) => t.code === 'KITCHEN_MODE_FALLBACK');

describe('Küchenart (D4)', () => {
  it('klassifiziert die zertifizierten Instanzen: geschlossen, Nische, Essküche, Wohnküche', () => {
    const kinds = new Set(CERT.instancesByType['3Zi'].map((i) => kitchenKindOf(i.nodes, i.accessEdges)));
    expect([...kinds].sort()).toEqual(['bay', 'closed', 'kitchenDining', 'livingKitchen']);
    for (const i of CERT.instancesByType['3Zi']) {
      const kind = kitchenKindOf(i.nodes, i.accessEdges);
      const kEdges = i.accessEdges.filter((e) => (e.a === 'k' || e.b === 'k') && ['e', 'e+w', 'w'].includes(e.a === 'k' ? e.b : e.a));
      if (kind === 'closed') expect(kEdges.every((e) => e.kind === 'door')).toBe(true);
      if (kind === 'bay') expect(kEdges.some((e) => e.kind === 'open')).toBe(true);
      if (kind === 'livingKitchen') expect(i.nodes.some((n) => n.id === 'k+e+w')).toBe(true);
    }
  });

  it('Filter und Rang: geschlossen ⇒ nur eigene Küche mit Tür, Wohnküche ⇒ nur abtrennbare Nische, 1 Zi frei', () => {
    const all: KitchenKind[] = ['closed', 'bay', 'kitchenDining', 'livingKitchen'];
    expect(all.filter((k) => kitchenAccepts('geschlossen', k, 3))).toEqual(['closed']);
    expect(all.filter((k) => kitchenAccepts('wohnkueche', k, 3))).toEqual(['bay']);
    expect(all.filter((k) => kitchenAccepts('auto', k, 3))).toEqual(all);
    for (const m of ['geschlossen', 'wohnkueche'] as const) expect(all.every((k) => kitchenAccepts(m, k, 1))).toBe(true);
    expect(all.map((k) => kitchenRank('auto', k, 3))).toEqual([0, 0, 1, 2]);
    expect(all.map((k) => kitchenRank('geschlossen', k, 3))).toEqual([0, 0, 0, 0]);
    expect(diverseByKind(['a', 'b', 'c', 'd'], 2, (x) => (x === 'c' ? 'closed' : 'bay'), ['bay', 'closed'])).toEqual(['a', 'c']);
  });

  it('Küchenvarianten der Muster: -kn offen (Nische), -kg Tür, eigener KUECHE-Knoten neben Wohnen/Essen', () => {
    const kn = LIBRARY.filter((p) => p.id.endsWith('-kn'));
    const kg = LIBRARY.filter((p) => p.id.endsWith('-kg'));
    expect(kn.length).toBeGreaterThanOrEqual(8);
    expect(kg.map((p) => p.id.slice(0, -3)).sort()).toEqual(kn.map((p) => p.id.slice(0, -3)).sort());
    for (const p of kn) expect(contractKitchenKind(p.contract), p.id).toBe('bay');
    for (const p of kg) expect(contractKitchenKind(p.contract), p.id).toBe('closed');
    for (const p of [...kn, ...kg]) {
      expect(p.contract.tags).toContainEqual({ tag: 'k', type: 'KUECHE' });
      expect(p.contract.tags).toContainEqual({ tag: 'e+w', type: 'WOHNEN' });
      expect(p.contract.intents.some((i) => i.kind === 'adjShaft' && i.a === 'k')).toBe(true);
      // bound to the certified instance with the kitchen of its own (graph/expand)
      const b = CERT.bindings.find((x) => x.patternId === p.id);
      expect(b?.ok, p.id).toBe(true);
      expect(kitchenKindOf(instById.get(b?.instanceId ?? '')?.nodes ?? [], instById.get(b?.instanceId ?? '')?.accessEdges ?? [])).toBe(contractKitchenKind(p.contract));
    }
    expect(contractKitchenKind(LIBRARY.find((p) => p.id === 'Z2-3Zi-DIELE_MZ-a')!.contract)).toBe('kitchenDining');
    expect(contractKitchenKind(LIBRARY.find((p) => p.id === 'LG-2Zi-a')!.contract)).toBe('livingKitchen');
  });

  const derivationsFor = (mode: KitchenMode) => {
    const opts = resolveProjectOptions({ kitchenMode: mode });
    return referenceContexts().filter((c) => c.rooms >= 2).map((c) => ({ c, r: deriveUnit(c, [...LIBRARY], CERT, P, BUDGETS.normal, opts) }));
  };

  it("'geschlossen': jede Ableitung hat eine geschlossene Küche (oder weicht mit Trace aus, wenn sie nicht passt)", () => {
    let closed = 0;
    for (const { c, r } of derivationsFor('geschlossen')) for (const d of r.derivations) {
      expect(derivationProblems(d, c)).toEqual([]);
      const kind = kindOfDerivation(d);
      if (!fellBack(d)) expect(kind, d.patternId).toBe('closed');
      if (kind === 'closed') {
        closed++;
        expect(d.rooms.find((x) => x.tag === 'k')?.type).toBe('KUECHE');
        expect(d.intents.some((i) => (i.a === 'k' || i.b === 'k') && i.kind === 'door')).toBe(true);
      }
    }
    expect(closed).toBeGreaterThan(10);
  });

  it("'wohnkueche': abtrennbare Küchennische als eigener KUECHE-Raum mit offener Kante zu Wohnen/Essen", () => {
    let bays = 0;
    for (const { c, r } of derivationsFor('wohnkueche')) for (const d of r.derivations) {
      expect(derivationProblems(d, c)).toEqual([]);
      const kind = kindOfDerivation(d);
      if (!fellBack(d)) expect(kind, d.patternId).toBe('bay');
      if (kind === 'bay') {
        bays++;
        expect(d.intents.some((i) => i.a === 'k' && ['e', 'e+w'].includes(String(i.b)) && i.kind === 'open')).toBe(true);
      }
    }
    expect(bays).toBeGreaterThan(10);
  });

  it("'auto': beide Küchenarten über die Varianten (Ranking entscheidet), deterministisch", () => {
    const res = derivationsFor('auto');
    const kinds = new Set(res.flatMap(({ r }) => r.derivations.map(kindOfDerivation)));
    expect(kinds.has('bay')).toBe(true);
    expect(kinds.has('closed')).toBe(true);
    // a context that fits a kitchen of its own offers both kinds side by side
    expect(res.some(({ r }) => new Set(r.derivations.map(kindOfDerivation)).size >= 2 && r.derivations.some((d) => kindOfDerivation(d) === 'closed') && r.derivations.some((d) => kindOfDerivation(d) === 'bay'))).toBe(true);
    const again = derivationsFor('auto');
    expect(stableStringify(again.map((x) => x.r))).toBe(stableStringify(res.map((x) => x.r)));
  });

  it('Zonen-Suche: geschlossene Küche an der Fassade (Tageslicht), Küchen der Ableitungen im Median ≤ Obergrenze', () => {
    const opts = resolveProjectOptions({ kitchenMode: 'geschlossen' });
    const params = unitParams(P, opts);
    const ctx = ctxZ2('3Zi');
    const z = zoneDerive(ctx, CERT, P, BUDGETS.normal, undefined, opts);
    expect(z.derivations.length).toBeGreaterThan(0);
    for (const d of z.derivations) {
      expect(kindOfDerivation(d)).toBe('closed');
      const k = d.rooms.find((x) => x.tag === 'k')!;
      // Z2 context: day facade S (y = 0), night facade N (y = D)
      expect(k.rects.some((q) => q.y0 === 0 || q.y1 === ctx.box.y1)).toBe(true);
      expect(derivationProblems(d, ctx)).toEqual([]);
    }
    const areas = derivationsFor('geschlossen').flatMap(({ r }) => r.derivations)
      .map((d) => d.rooms.find((x) => x.tag === 'k'))
      .filter((k) => k !== undefined)
      .map((k) => k.rects.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0))
      .sort((a, b) => a - b);
    expect(areas.length).toBeGreaterThan(5);
    expect(areas[Math.floor(areas.length / 2)]).toBeLessThanOrEqual(params.room('KUECHE', 3).capA);
  });
});
