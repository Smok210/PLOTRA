import { describe, expect, it } from 'vitest';
import { hashHex } from '@/core';
import type { StateId } from '@/model';
import { RULE_METAS } from './catalog';
import { evaluateRules } from './evaluate';
import { RULES, ruleMeta } from './registry';
import { profileView, resolveProfileForInput } from './profile';
import { DATA, allFindings, makeRuleInput, profileFor } from './ruleInput.testkit';

const STATES: StateId[] = ['SN', 'BY'];

describe('registry', () => {
  it('covers the whole catalogue §5 with a check per rule', () => {
    expect(RULES.map((r) => r.id)).toEqual(RULE_METAS.map((m) => m.id));
    const ids = new Set(RULES.map((r) => r.id));
    for (const id of [
      'LBO-FENSTER', 'LBO-AUFENTHALT-FASSADE', 'LBO-KUECHE', 'LBO-BAD-WC', 'LBO-FENSTERLOSE-KUECHE', 'LBO-ABSTELL', 'LBO-LICHTE-HOEHE',
      'LBO-RETTUNGSWEG-35', 'LBO-2RW', 'LBO-TREPPE-LAUF', 'LBO-TREPPENRAUM-LICHT', 'LBO-PODEST-VOR-TUER', 'LBO-AUFZUG', 'LBO-WOHNUNGSTUER',
      'LBO-NOTW-FLUR', 'LBO-LAUBENGANG-STICH', 'LBO-LAUBENGANG-BRUESTUNG', 'LBO-BARRIEREFREI', 'LBO-HOCHHAUS', 'LBO-GK', 'LBO-TRENNWAND',
      'LBO-RAUCHMELDER', 'FOE-FLAECHE', 'FOE-RAUM-MIN', 'FOE-2WC', 'C-H1', 'C-H2', 'C-H3', 'C-H4', 'C-H5', 'C-H6', 'C-H7', 'C-H8', 'C-H9',
      'B2-MINAREA', 'B2-MINWIDTH', 'A-01', 'D-04', 'A-14', 'B-05', 'B-06', 'B-07', 'B-09', 'D-05', 'D-11',
      'C-S1', 'C-S2', 'C-S3', 'C-S4', 'C-S5', 'C-S6', 'C-S7', 'C-S8', 'C-S9', 'N1', 'PLATTE-FORM',
    ]) expect(ids.has(id), id).toBe(true);
    for (const r of RULES) {
      expect(r.category === 'law').toBe(r.basis === 'statute');
      expect(r.title_de.length).toBeGreaterThan(3);
    }
  });
});

describe.each(STATES)('evaluateRules (%s)', (state) => {
  it('is deterministic, ids are unique, every finding has provenance', () => {
    const ri = makeRuleInput(state);
    const P = profileFor(ri);
    const a = evaluateRules(ri, P);
    const b = evaluateRules(makeRuleInput(state), profileFor(makeRuleInput(state)));
    expect(hashHex(a)).toBe(hashHex(b));
    const fs = allFindings(a);
    expect(new Set(fs.map((f) => f.id)).size).toBe(fs.length);
    for (const f of fs) {
      expect(f.message_de.length).toBeGreaterThan(5);
      // one ParamRef per catalogue key, plus the data calibration on B2-MAXAREA findings that use a prior (AP-3)
      const extra = f.provenance.filter((p) => p.ref.startsWith('Kalibrierung')).length;
      expect(f.provenance.length - extra).toBe(ruleMeta(f.ruleId).paramKeys.length);
      if (extra) expect(f.ruleId).toBe('B2-MAXAREA');
    }
    expect(a.profileGaps).toEqual([]);
    // the fixture has no statute hard fails except the merged kitchen window ratio
    expect(a.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId)).toEqual(['LBO-FENSTER', 'LBO-FENSTER']);
    expect(a.conformLabel).toBe('keinLabel');
  });

  it('disabled design rules are skipped, law rules cannot be disabled', () => {
    const ri = makeRuleInput(state, (g) => { g.ruleOverrides = { 'B-05': { enabled: false }, 'LBO-GK': { enabled: false } }; });
    const fs = allFindings(evaluateRules(ri, profileFor(ri)));
    expect(fs.some((f) => f.ruleId === 'B-05')).toBe(false);
    expect(fs.some((f) => f.ruleId === 'LBO-GK')).toBe(true);
  });

  it('a missing profile value yields notCheckable instead of a silent pass', () => {
    const ri = makeRuleInput(state);
    const sp = structuredClone(DATA.stateProfiles);
    delete (sp[state] as Record<string, unknown>)['rescueWindow'];
    const P = profileView(resolveProfileForInput({ rules: DATA.rules, stateProfiles: sp }, ri.input));
    const rep = evaluateRules(ri, P);
    expect(rep.notCheckable.filter((f) => f.ruleId === 'LBO-2RW')).toHaveLength(1);
    expect(rep.passed.some((f) => f.ruleId === 'LBO-2RW')).toBe(false);
    expect(rep.profileGaps.map((g) => g.key)).toEqual(['law.rescueWindow']);
  });
});

describe('evaluateRules – state diff on the same floor', () => {
  it('rescue window size, landing severity and gallery dead end differ between SN and BY', () => {
    const out: Record<string, Record<string, string>> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      for (const w of ri.floor.units[0]!.windows) { w.roughWidth = 1010; w.roughHeight = 1385; }
      ri.floor.circulation.push({ id: 'circ:gallery:0', kind: 'GALLERY', rect: { x0: 350, y0: 12650, x1: 39650, y1: 14150 }, coreId: 'core:0' });
      // the 15 m limit only applies towards a Sicherheitstreppenraum (§ 36 Abs. 3 S. 5 SächsBO)
      (ri.floor.cores[0]!.placement.baustein as { kind: string }).kind = 'sicherheitstreppenraum';
      const fs = allFindings(evaluateRules(ri, profileFor(ri)));
      const get = (id: string) => fs.find((f) => f.id === id)!;
      out[state] = {
        rw: get('finding:LBO-2RW:unit:0').status,
        stich: `${get('finding:LBO-LAUBENGANG-STICH:circ:gallery:0').status}`,
        podestSeverity: get('finding:LBO-PODEST-VOR-TUER:unit:0').severity,
      };
    }
    expect(out).toEqual({
      SN: { rw: 'fail', stich: 'fail', podestSeverity: 'hard' },
      BY: { rw: 'pass', stich: 'pass', podestSeverity: 'warning' },
    });
  });
});
