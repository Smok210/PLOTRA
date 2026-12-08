import { describe, expect, it } from 'vitest';
import type { FundingId, ParamKey, RuleMeta, StateId } from '@/model';
import { loadBundledData } from './loader';
import { profileView, resolveProfile, type ResolveOptions } from './profile';
import { effectiveSeverity, isRuleEnabled, levelToSeverity } from './severity';
import { RULE_METAS } from './catalog';

const D = loadBundledData();
const P = (o: Partial<ResolveOptions> & { state: StateId }) =>
  profileView(resolveProfile(D.rules, D.stateProfiles, { funding: o.state as FundingId, mode: 'standard', ...o }));
/** Profil mit einem als ungeprüft markierten Rechtswert (DIN 18040-2 ist seit 29.11.2026 am Normtext geprüft) */
const UNVERIFIED_DIN = (() => {
  const sp = structuredClone(D.stateProfiles);
  (sp.common as Record<string, { verified: boolean }>).din18040_2!.verified = false;
  return sp;
})();

const meta = (o: Partial<RuleMeta> & { paramKeys: ParamKey[] }): RuleMeta => ({
  id: 'LBO-FENSTER', title_de: 'Test', scope: 'unit', category: 'law', basis: 'statute', defaultSeverity: 'hard',
  refs: [], allowsBaseFallback: false, generationTier: 'posthoc', ...o,
});

describe('effectiveSeverity – the 7 cases of the severity policy', () => {
  const cases: { name: string; m: RuleMeta; o: Partial<ResolveOptions> & { state: StateId }; drop?: string; unverifiedDin?: boolean; expect: Partial<ReturnType<typeof effectiveSeverity>> }[] = [
    { name: '1 missing param without fallback ⇒ notCheckable/info', m: meta({ paramKeys: ['law.rescueWindow'] }), o: { state: 'BY' }, drop: 'rescueWindow', expect: { severity: 'info', notCheckable: true } },
    { name: '1b missing param with fallback ⇒ checkable', m: meta({ paramKeys: ['law.rescueWindow'], allowsBaseFallback: true }), o: { state: 'BY' }, drop: 'rescueWindow', expect: { severity: 'hard', notCheckable: false } },
    { name: '2 level warning lowers hard (BY Podest)', m: meta({ id: 'LBO-PODEST-VOR-TUER', paramKeys: ['law.landingBeforeDoor'] }), o: { state: 'BY' }, expect: { severity: 'warning', demoted: false } },
    { name: '2 level hard keeps hard (SN Podest)', m: meta({ id: 'LBO-PODEST-VOR-TUER', paramKeys: ['law.landingBeforeDoor'] }), o: { state: 'SN' }, expect: { severity: 'hard', demoted: false } },
    { name: '2 level info lowers to info', m: meta({ paramKeys: ['law.smokeDetectors'] }), o: { state: 'SN' }, expect: { severity: 'info' } },
    { name: '3 verified=false demotes hard to warning (DIN 18040-2 ungeprüft)', m: meta({ id: 'LBO-BARRIEREFREI', paramKeys: ['law.barrierFree', 'law.din18040'] }), o: { state: 'SN' }, unverifiedDin: true, expect: { severity: 'warning', demoted: true } },
    { name: '2+3 level warning of an unverified param: warning, not demoted', m: meta({ id: 'LBO-TREPPE-LAUF', paramKeys: ['law.stair.minFlightWidth', 'law.stair.geometry'] }), o: { state: 'BY' }, expect: { severity: 'warning', demoted: false } },
    { name: '3 design params do not demote design rules', m: meta({ id: 'C-H3', category: 'design', basis: 'designFact', paramKeys: ['design.rooms'] }), o: { state: 'SN' }, expect: { severity: 'hard', demoted: false } },
    { name: '4 justified hard_override project value ⇒ warning', m: meta({ id: 'LBO-LICHTE-HOEHE', paramKeys: ['law.clearHeight'] }), o: { state: 'SN', projectOverrides: { 'law.clearHeight': { height: 2.3 } }, overrideJustifications: { 'law.clearHeight': 'Bestand' } }, expect: { severity: 'warning' } },
    { name: '4b unjustified override is dropped ⇒ hard', m: meta({ id: 'LBO-LICHTE-HOEHE', paramKeys: ['law.clearHeight'] }), o: { state: 'SN', projectOverrides: { 'law.clearHeight': { height: 2.3 } } }, expect: { severity: 'hard' } },
    { name: '5 raising is always allowed', m: meta({ id: 'B-05', category: 'design', basis: 'designInference', defaultSeverity: 'warning', paramKeys: ['design.wbsModule14'] }), o: { state: 'SN', ruleOverrides: { 'B-05': { severity: 'hard' } } }, expect: { severity: 'hard', raisedByUser: true } },
    { name: '6 lowering statute without deviation is ignored', m: meta({ paramKeys: ['law.window.ratio'] }), o: { state: 'SN', ruleOverrides: { 'LBO-FENSTER': { severity: 'warning' } } }, expect: { severity: 'hard', raisedByUser: false } },
    { name: '6 lowering statute with deviation (SN § 67)', m: meta({ paramKeys: ['law.window.ratio'] }), o: { state: 'SN', ruleOverrides: { 'LBO-FENSTER': { severity: 'warning' } }, deviations: { 'LBO-FENSTER': { justification_de: 'Denkmalschutz' } } }, expect: { severity: 'warning' } },
    { name: '6 lowering a design rule needs no deviation', m: meta({ id: 'C-H8', category: 'design', basis: 'designInference', defaultSeverity: 'warning', paramKeys: ['design.shaftMaxDist'] }), o: { state: 'BY', ruleOverrides: { 'C-H8': { severity: 'info' } } }, expect: { severity: 'info' } },
  ];
  it.each(cases)('$name', (c) => {
    let view = c.unverifiedDin ? profileView(resolveProfile(D.rules, UNVERIFIED_DIN, { funding: c.o.state as FundingId, mode: 'standard', ...c.o })) : P(c.o);
    if (c.drop) {
      const sp = structuredClone(D.stateProfiles);
      const drop = c.drop;
      sp[c.o.state] = Object.fromEntries(Object.entries(sp[c.o.state] ?? {}).filter(([k]) => k !== drop));
      view = profileView(resolveProfile(D.rules, sp, { funding: c.o.state as FundingId, mode: 'standard', ...c.o }));
    }
    expect(effectiveSeverity(c.m, view)).toMatchObject(c.expect);
  });

  it('6 deviation carries the procedure reference of the state', () => {
    const o = { ruleOverrides: { 'LBO-FENSTER': { severity: 'warning' as const } }, deviations: { 'LBO-FENSTER': { justification_de: 'Denkmal' } } };
    const sn = effectiveSeverity(meta({ paramKeys: ['law.window.ratio'] }), P({ state: 'SN', ...o }));
    const by = effectiveSeverity(meta({ paramKeys: ['law.window.ratio'] }), P({ state: 'BY', ...o }));
    expect(sn.deviation).toMatchObject({ justification_de: 'Denkmal' });
    expect(sn.deviation?.procedureRef).toContain('§ 67 SächsBO');
    expect(by.deviation?.procedureRef).toBe('Art. 63 BayBO');
  });

  it('7 enabled=false only switches off design rules', () => {
    const v = P({ state: 'SN', ruleOverrides: { 'B-05': { enabled: false }, 'LBO-2RW': { enabled: false } } });
    const b05 = RULE_METAS.find((m) => m.id === 'B-05') as RuleMeta;
    const rw = RULE_METAS.find((m) => m.id === 'LBO-2RW') as RuleMeta;
    expect(isRuleEnabled(b05, v)).toBe(false);
    expect(isRuleEnabled(rw, v)).toBe(true);
  });

  it('levelToSeverity', () => {
    expect(levelToSeverity('hard_override')).toBe('hard');
    expect(levelToSeverity('score')).toBe('info');
    expect(levelToSeverity(undefined)).toBe('hard');
  });
});
