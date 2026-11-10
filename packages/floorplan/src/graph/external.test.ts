import { describe, expect, it } from 'vitest';
import { stableStringify } from '@/core';
import { UNIT_TYPE_KEYS } from '@/model';
import { makeCertifiedInstance3Zi, makeProfileView, makeRulesJson } from '../../test/fixtures/builders';
import { certify, certifyInstances, defaultExpandOptions } from './certify';
import { CERT_VERDICT_SCHEMA, EXTERNAL_NOT_CHECKED, makeExternalCertifier } from './external';
import { type UnitGraphJson, stringifyUnitGraph, unitGraphFromInstance, unitGraphToInstance } from './io';
import { templateFor } from './templates';

const rules = makeRulesJson();
const P = makeProfileView('SN');
const C = makeExternalCertifier(rules, P);

function ok3(): UnitGraphJson {
  return unitGraphFromInstance(makeCertifiedInstance3Zi(), 'ext:3zi');
}
const edit = (g: UnitGraphJson, f: (g: UnitGraphJson) => void): UnitGraphJson => {
  const c = structuredClone(g);
  f(c);
  return c;
};

describe('makeExternalCertifier – verdicts', () => {
  it('every certified template instance passes and binds exactly to itself', () => {
    const inst = certifyInstances(rules, P, (t) => defaultExpandOptions(rules, P, t));
    for (const t of UNIT_TYPE_KEYS) {
      for (const c of inst[t]) {
        const v = C.certifyLine(stringifyUnitGraph(unitGraphFromInstance(c, c.id)), 1);
        expect(v.valid).toBe(true);
        expect(v.graphPass, `${c.id}: ${v.reasons_de.join('; ')}`).toBe(true);
        expect(v.binding?.status).toBe('exact');
        expect(v.binding?.instanceIds).toEqual([c.id]);
        expect(v.wlHash).toBe(c.wlHash);
      }
    }
    expect(C.instanceCounts()['3Zi']).toBe(inst['3Zi'].length);
  });

  it('documents the verdict shape (schema, not-checked geometry rules, profile hash)', () => {
    const v = C.certifyValue(ok3(), 7);
    expect(v).toMatchObject({
      schema: CERT_VERDICT_SCHEMA, line: 7, id: 'ext:3zi', valid: true, errors: [], unitType: '3Zi', graphPass: true,
      ruleIds: [], violations: [], reasons_de: [], notChecked: ['C-H6', 'C-H7', 'C-H8'], profileHash: P.data.hash,
    });
    expect(EXTERNAL_NOT_CHECKED).toEqual(['C-H6', 'C-H7', 'C-H8']);
  });

  it('uses exactly the app rule function (same violations as certify on the instance)', () => {
    const bad = edit(ok3(), (g) => g.edges.push({ a: 's', b: 'z1', kind: 'door' }));
    const v = C.certifyValue(bad);
    const ref = certify(unitGraphToInstance(bad), templateFor(rules, '3Zi'), P);
    expect(v.violations).toEqual(ref.violations);
    expect(v.graphPass).toBe(false);
    expect(v.reasons_de).toEqual(ref.violations.map((x) => `${x.ruleId}: ${x.detail_de}`));
  });

  it('negative cases: Wohnraum als Verteiler, entrance into living room, kitchen–bath door, missing WC', () => {
    // bedroom only via the living room (CH/Asia-typical „Wohnraum als Verteiler“) ⇒ C-H2 + C-H3
    const hub = edit(ok3(), (g) => {
      g.edges = g.edges.filter((e) => !(e.a === 'd' && e.b === 's'));
      g.edges.push({ a: 's', b: 'w', kind: 'door' });
    });
    expect(C.certifyValue(hub).ruleIds).toEqual(['C-H2', 'C-H3']);
    // entrance directly into the living room ⇒ C-H1
    const entry = edit(ok3(), (g) => {
      g.edges = g.edges.map((e) => (e.a === 'd' && e.b === 'ext' ? { a: 'ext', b: 'w', kind: 'entrance' as const } : e));
    });
    expect(C.certifyValue(entry).ruleIds).toContain('C-H1');
    // merged kitchen node: its member types count for C-H2 (KUECHE–BAD forbidden)
    const kb = edit(ok3(), (g) => g.edges.push({ a: 'b', b: 'k+e', kind: 'door' }));
    expect(C.certifyValue(kb).ruleIds).toContain('C-H2');
    // 4 Zi without WC and with only one bath ⇒ C-H9
    const inst4 = certifyInstances(rules, P, (t) => ({ ...defaultExpandOptions(rules, P, t), areaSurplus: 0 }))['4Zi'][0]!;
    const j4 = unitGraphFromInstance(inst4, 'x4');
    const wc = j4.nodes.find((n) => n.type === 'WC')!.id;
    const noWc = edit(j4, (g) => {
      g.nodes = g.nodes.filter((n) => n.id !== wc);
      g.edges = g.edges.filter((e) => e.a !== wc && e.b !== wc);
      g.shaftAdjacent = (g.shaftAdjacent ?? []).filter((x) => x !== wc);
    });
    const v4 = C.certifyValue(noWc);
    expect(v4.errors).toEqual([]);
    expect(v4.ruleIds).toContain('C-H9');
    expect(v4.binding?.status).toBe('none');
    expect(v4.binding?.nearest).not.toBeNull();
    expect(v4.binding?.nearest?.ged).toBeGreaterThan(0);
  });

  it('an open living kitchen only counts as WOHNEN for C-H2 when its members say so', () => {
    // WOHNKUECHE room with a bedroom door: forbidden only via the member type WOHNEN (rules.json forbidden pairs)
    const base: UnitGraphJson = {
      schema: 'bkgh-unit-graph/1', id: 'wk', unitType: '2Zi',
      nodes: [
        { id: 'ext', type: 'EXT' }, { id: 'd', type: 'DIELE' }, { id: 'kew', type: 'WOHNKUECHE', members: ['k', 'e', 'w'] },
        { id: 's', type: 'SCHLAFEN' }, { id: 'b', type: 'BAD' }, { id: 'f', type: 'FREISITZ' },
      ],
      edges: [
        { a: 'd', b: 'ext', kind: 'entrance' }, { a: 'd', b: 'kew', kind: 'door' }, { a: 'kew', b: 's', kind: 'door' },
        { a: 'b', b: 'd', kind: 'door' }, { a: 'f', b: 'kew', kind: 'door' },
      ],
    };
    const withMembers = C.certifyValue(base);
    expect(withMembers.ruleIds).toContain('C-H2');
    const noMembers = C.certifyValue(edit(base, (g) => delete (g.nodes[2] as { members?: string[] }).members));
    expect(noMembers.ruleIds).not.toContain('C-H2');
    expect(noMembers.ruleIds).toContain('C-H3'); // still caught: bedroom not via circulation
    expect(noMembers.wlHash).not.toBe(withMembers.wlHash);
  });

  it('rejects merged members that are not template nodes', () => {
    const v = C.certifyValue(edit(ok3(), (g) => (g.nodes.find((n) => n.id === 'k+e')!.members = ['k', 'xx'])));
    expect(v.valid).toBe(false);
    expect(v.errors).toEqual(['nodes[5].members: unbekannte Vorlagenknoten von 3Zi: xx']);
    expect(v.graphPass).toBe(false);
    expect(v.wlHash).toBeNull();
  });

  it('invalid input becomes an invalid verdict, never an exception', () => {
    const a = C.certifyLine('{"schema":', 3);
    expect(a).toMatchObject({ valid: false, id: '#3', line: 3, errors: ['$: kein gültiges JSON'], unitType: null, binding: null });
    const b = C.certifyLine(JSON.stringify({ ...ok3(), id: 'named', unitType: '3Zi', nodes: [] }), 4);
    expect(b.id).toBe('named');
    expect(b.unitType).toBe('3Zi');
    expect(b.valid).toBe(false);
    expect(C.certifyValue(42).id).toBe('#0');
  });

  it('is deterministic: identical bytes for identical input, independent of key and array order', () => {
    const bad = edit(ok3(), (g) => g.edges.push({ a: 's', b: 'w', kind: 'open' }));
    const shuffled: UnitGraphJson = { ...bad, nodes: [...bad.nodes].reverse(), edges: [...bad.edges].reverse() };
    const v1 = stableStringify(C.certifyValue(bad, 1));
    const v2 = stableStringify(makeExternalCertifier(rules, P).certifyValue(JSON.parse(JSON.stringify(shuffled)), 1));
    expect(v2).toBe(v1);
  });

  it('nearest search can be switched off', () => {
    const noNearest = makeExternalCertifier(rules, P, { nearest: false });
    const v = noNearest.certifyValue(edit(ok3(), (g) => (g.edges = g.edges.filter((e) => e.b !== 'f' && e.a !== 'f'))));
    expect(v.binding).toEqual({ status: 'none', instanceIds: [], nearest: null });
  });

  it('profile matters: BY mode R certifier reports its own profile hash', () => {
    const by = makeExternalCertifier(rules, makeProfileView('BY', 'R'));
    const v = by.certifyValue(ok3());
    expect(v.profileHash).toBe(makeProfileView('BY', 'R').data.hash);
    expect(v.profileHash).not.toBe(P.data.hash);
  });
});

describe('RFC 011 D1/D2 in the certification (Review Phase B, Fixer 1)', () => {
  it('D2: a door from Schlafen or Zimmer to the Freisitz does not make it a Durchgangszimmer', () => {
    for (const room of ['s', 'z1']) {
      const g = edit(ok3(), (x) => x.edges.push({ a: room, b: 'f', kind: 'door' }));
      const v = C.certifyValue(g);
      expect(v.violations.filter((x) => x.ruleId === 'C-H3'), room).toEqual([]);
    }
  });

  it('D1: ABSTELL is no required node any more (no C-H9 without Abstellraum)', () => {
    const g = edit(ok3(), (x) => {
      x.nodes = x.nodes.filter((n) => n.id !== 'a');
      x.edges = x.edges.filter((e) => e.a !== 'a' && e.b !== 'a');
    });
    const v = C.certifyValue(g);
    expect(v.reasons_de.join('; ')).not.toContain('Abstellraum');
    expect(v.ruleIds).not.toContain('C-H9');
  });

  it('C-H3 degree findings name the subject room first, the neighbours sorted after it', () => {
    // Zimmer z1 reachable from d and from w: subject 'z1' must be nodeIds[0] although 'd' < 'w' < 'z1'
    const g = edit(ok3(), (x) => x.edges.push({ a: 'w', b: 'z1', kind: 'door' }));
    const deg = C.certifyValue(g).violations.find((x) => x.ruleId === 'C-H3' && x.detail_de.includes('Türgrad'));
    expect(deg?.nodeIds[0]).toBe('z1');
    expect(deg?.nodeIds.slice(1)).toEqual([...(deg?.nodeIds.slice(1) ?? [])].sort());
  });

  it('option „Durchgangszimmer vermeiden“ off: individual rooms relaxed, Bad/WC stay hard, BY funding „muss“ stays hard', () => {
    const passZ = edit(ok3(), (x) => x.edges.push({ a: 'z1', b: 's', kind: 'door' }));
    expect(C.certifyValue(passZ).ruleIds).toContain('C-H3');
    const relaxed = makeExternalCertifier(rules, P, { avoidPassThrough: false });
    expect(relaxed.certifyValue(passZ).ruleIds).not.toContain('C-H3');
    // the Bad part stays hard
    const passB = edit(ok3(), (x) => x.edges.push({ a: 'b', b: 's', kind: 'door' }, { a: 'b', b: 'z1', kind: 'door' }));
    expect(relaxed.certifyValue(passB).ruleIds).toContain('C-H3');
    // BY: WFB 2023 requires no pass-through individual rooms (funding.noWalkThrough = 'muss')
    const PBY = makeProfileView('BY');
    if (PBY.tryGet('funding.noWalkThrough') === 'muss') {
      const byRelaxed = makeExternalCertifier(rules, PBY, { avoidPassThrough: false, nearest: false });
      expect(byRelaxed.certifyValue(passZ).ruleIds).toContain('C-H3');
    }
  });
});
