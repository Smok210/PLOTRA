import { describe, expect, it } from 'vitest';
import type { FundingId, ParamKey, RuleMeta, StateId } from '@/model';
import { loadBundledData } from './loader';
import { profileView, resolveProfile, type ResolveOptions } from './profile';
import { ruleMeta } from './registry';
import { buildReport, findingHeadline_de, makeFinding } from './report';

const D = loadBundledData();
const P = (o: Partial<ResolveOptions> & { state: StateId }) =>
  profileView(resolveProfile(D.rules, D.stateProfiles, { funding: o.state as FundingId, mode: 'standard', ...o }));

describe('makeFinding / buildReport', () => {
  it('attaches severity, provenance and a deterministic id', () => {
    const f = makeFinding(ruleMeta('LBO-2RW'), P({ state: 'BY' }), { status: 'pass', message_de: 'ok', elementIds: ['unit:0'], measured: '0,88 × 1,26 m' });
    expect(f.id).toBe('finding:LBO-2RW:unit:0');
    expect(f.basis).toBe('statute');
    expect(f.severity).toBe('hard');
    expect(f.verified).toBe(true);
    expect(f.provenance.map((p) => p.key)).toEqual(['law.escape.routes', 'law.rescueWindow']);
    expect(f.provenance[1]?.ref).toContain('Art. 35 Abs. 4 BayBO');
    expect(f.refs).toEqual(['A-15']);
  });

  it('notCheckable when a parameter is missing', () => {
    const sp = structuredClone(D.stateProfiles);
    delete (sp.SN as Record<string, unknown>)['rescueWindow'];
    const v = profileView(resolveProfile(D.rules, sp, { state: 'SN', funding: 'SN', mode: 'standard' }));
    const f = makeFinding(ruleMeta('LBO-2RW'), v, { status: 'fail', message_de: 'x' });
    expect(f.status).toBe('notCheckable');
    expect(f.severity).toBe('info');
    expect(f.message_de).toMatch(/nicht prüfbar/);
  });

  it('partitions, counts and labels', () => {
    const v = P({ state: 'SN' });
    const fs = [
      makeFinding(ruleMeta('LBO-FENSTER'), v, { status: 'pass', message_de: 'ok', idSuffix: 'a' }),
      makeFinding(ruleMeta('C-H3'), v, { status: 'fail', message_de: 'Durchgangszimmer', idSuffix: 'b' }),
      makeFinding(ruleMeta('FOE-FLAECHE'), v, { status: 'fail', message_de: 'zu groß', idSuffix: 'c' }),
      makeFinding(ruleMeta('LBO-GK'), v, { status: 'pass', message_de: 'GK4', idSuffix: 'd' }),
    ];
    const rep = buildReport(fs, v);
    expect(rep.hard.map((f) => f.ruleId)).toEqual(['C-H3']);
    expect(rep.warnings.map((f) => f.ruleId)).toEqual(['FOE-FLAECHE']);
    expect(rep.passed.map((f) => f.ruleId)).toEqual(['LBO-FENSTER', 'LBO-GK']);
    expect(rep.countsByCategory.design.hard).toBe(1);
    expect(rep.countsByCategory.funding.warning).toBe(1);
    // design hard fail is no "Rechtsverstoß" ⇒ still plausibel
    expect(rep.conformLabel).toBe('plausibel');
    const withLaw = buildReport([...fs, makeFinding(ruleMeta('LBO-RETTUNGSWEG-35'), v, { status: 'fail', message_de: '40 m' })], v);
    expect(withLaw.conformLabel).toBe('keinLabel');
    // demoted statute fail (unverified DIN 18040-2 values) also prevents the label
    const dinMeta = { ...ruleMeta('LBO-BARRIEREFREI'), paramKeys: ['law.barrierFree', 'law.din18040'] as ParamKey[] };
    const sp = structuredClone(D.stateProfiles);
    (sp.common as Record<string, { verified: boolean }>).din18040_2!.verified = false;
    const vu = profileView(resolveProfile(D.rules, sp, { funding: 'SN' as FundingId, mode: 'standard', state: 'SN' }));
    const demoted = buildReport([makeFinding(dinMeta, vu, { status: 'fail', message_de: 'zu wenige BF-WE' })], vu);
    expect(demoted.warnings[0]?.demoted).toBe(true);
    expect(demoted.conformLabel).toBe('keinLabel');
    expect(demoted.unverifiedDependencies).toBe(1);
  });

  it('deviation ⇒ plausibelMitAbweichung, overrides are listed', () => {
    const v = P({
      state: 'SN', ruleOverrides: { 'LBO-FENSTER': { severity: 'info' } }, deviations: { 'LBO-FENSTER': { justification_de: 'Denkmal' } },
      projectOverrides: { 'law.clearHeight': { height: 2.3 } }, overrideJustifications: { 'law.clearHeight': 'Bestand' },
    });
    const rep = buildReport([makeFinding(ruleMeta('LBO-FENSTER'), v, { status: 'fail', message_de: 'zu wenig Fenster' })], v);
    expect(rep.info).toHaveLength(1);
    expect(rep.conformLabel).toBe('plausibelMitAbweichung');
    expect(rep.deviations).toEqual([{ ruleId: 'LBO-FENSTER', justification_de: 'Denkmal', procedureRef: expect.stringContaining('§ 67 SächsBO') }]);
    expect(rep.userOverrides.map((r) => r.key)).toEqual(['law.clearHeight']);
  });

  it('wording: "Verstoß" only for statute', () => {
    const v = P({ state: 'SN' });
    const law = makeFinding(ruleMeta('LBO-FENSTER'), v, { status: 'fail', message_de: 'x' });
    const des = makeFinding(ruleMeta('C-H3'), v, { status: 'fail', message_de: 'x' });
    expect(findingHeadline_de(law)).toMatch(/^Bauordnung · Verstoß/);
    expect(findingHeadline_de(des)).toMatch(/^Entwurfsregel · Abweichung vom Richtwert/);
    expect(findingHeadline_de(des)).not.toMatch(/Verstoß/);
  });

  it('ruleMeta resolves aliases and throws on unknown ids', () => {
    expect(ruleMeta('A-05').id).toBe('D-04');
    expect(() => ruleMeta('XYZ')).toThrow(RangeError);
    const m: RuleMeta = ruleMeta('LBO-PODEST-VOR-TUER');
    expect(m.defaultSeverity).toBe('hard');
  });
});
