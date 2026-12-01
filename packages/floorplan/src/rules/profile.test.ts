import { describe, expect, it } from 'vitest';
import { ProfileMissingError } from '@/core';
import type { FundingId, StateId } from '@/model';
import { loadBundledData } from './loader';
import { PARAM_KEYS, PARAM_MAP } from './paramMap';
import { profileView, resolveProfile, type ResolveOptions } from './profile';

const D = loadBundledData();
const res = (o: Partial<ResolveOptions> & { state: StateId }) =>
  resolveProfile(D.rules, D.stateProfiles, { funding: o.state as FundingId, mode: 'standard', ...o });

describe('resolveProfile against the real JSON', () => {
  it('resolves every ParamKey for SN and BY without gaps or warnings', () => {
    for (const state of ['SN', 'BY'] as StateId[]) {
      const d = res({ state });
      expect(d.gaps).toEqual([]);
      expect(d.warnings_de).toEqual([]);
      expect(Object.keys(d.params).sort()).toEqual([...PARAM_KEYS]);
      expect(d.id.startsWith(`${state}|${state}|standard|`)).toBe(true);
    }
  });

  it('state differences come from the profile (§6.4)', () => {
    const sn = profileView(res({ state: 'SN' }));
    const by = profileView(res({ state: 'BY' }));
    expect(sn.get('law.rescueWindow')).toMatchObject({ minClearWidth: 0.9, minClearHeight: 1.2 });
    expect(by.get('law.rescueWindow')).toMatchObject({ minClearWidth: 0.6, minClearHeight: 1.0 });
    expect(sn.prov('law.rescueWindow').ref).toContain('§ 37 Abs. 4 SächsBO');
    expect(by.prov('law.rescueWindow').ref).toContain('Art. 35 Abs. 4 BayBO');
    expect(sn.prov('law.landingBeforeDoor').level).toBe('hard');
    expect(by.prov('law.landingBeforeDoor').level).toBe('warning');
    expect(sn.get('law.openWalkwayDeadEnd15m')).toBe(true);
    expect(by.get('law.openWalkwayDeadEnd15m')).toBe(false);
    expect(sn.get('law.barrierFree').oneThirdIfElevator).toBe(false);
    expect(by.get('law.barrierFree').oneThirdIfElevator).toBe(true);
    expect(by.get('law.barrierFree').washingMachineSpace).toBe(true);
    expect(sn.get('law.windowlessKitchen').requires).toContain('Lüftungsanlage');
    expect(by.get('law.windowlessKitchen').requires).toContain('wirksame Lüftung');
    expect(sn.get('law.deviationProcedure')).toContain('§ 67 SächsBO');
    expect(sn.prov('law.deviationProcedure').ref).toContain('§ 67 SächsBO');
    expect(by.prov('law.deviationProcedure').ref).toBe('Art. 63 BayBO');
    expect(sn.get('law.window.deviation')).not.toBeNull();
    expect(by.get('law.window.deviation')).toBeNull(); // BY fehlt ⇒ Basis-Fallback null
  });

  it('common values and picks', () => {
    const p = profileView(res({ state: 'SN' }));
    expect(p.get('law.window.ratio')).toBe(0.125);
    expect(p.get('law.escape.maxDistance')).toBe(35);
    expect(p.get('law.stair.minFlightWidth')).toBe(1);
    expect(p.mm('law.escape.maxDistance')).toBe(35000);
    expect(p.mm('law.rescueWindow', (v: { minClearWidth: number }) => v.minClearWidth)).toBe(900);
    expect(p.prov('law.stair.geometry').verified).toBe(false);
    expect(p.get('law.smokeDetectors')).toMatchObject({ perSleepingRoom: 1, rooms: 'every room intended for sleeping' });
    expect(p.get('law.escape.singleRouteException')).toEqual({ applies: false });
  });

  it('funding caps per profile', () => {
    const sn = profileView(res({ state: 'SN' })).get('funding.caps');
    expect(sn).toMatchObject({ profile: 'SN', byPersons: { '1': 45, '2': 60, '3': 75, '4': 85 }, perExtraPerson: 10 });
    const by = profileView(res({ state: 'BY' })).get('funding.caps');
    expect(by).toMatchObject({ profile: 'BY', minArea: 35, perExtraPerson: 15, freisitzOnTopOfCap: true });
    expect(by?.byRoomsPersons).toMatchObject({ '1-1': 40, '2-2': 55, '3-3': 75, '3-4': 75, '4-4': 90 });
    expect(profileView(res({ state: 'SN', funding: 'free' })).get('funding.caps')).toBeNull();
    const be = profileView(res({ state: 'SN', funding: 'BE2026' }));
    expect(be.get('funding.caps')?.byRooms).toMatchObject({ '3': 72.5 });
    expect(be.prov('funding.caps').source).toBe('base');
    expect(profileView(res({ state: 'BY' })).get('funding.secondWcFromRooms')).toBe(4);
    expect(profileView(res({ state: 'SN' })).get('funding.secondWcFromRooms')).toBeNull();
    expect(profileView(res({ state: 'BY' })).get('funding.roomMin')).toEqual({ onePerson: 10, twoPersons: 14, tolerance: 0.1 });
    expect(profileView(res({ state: 'SN' })).get('funding.roomMin')).toBeNull();
  });

  it('design values are Regelwerk / assumptions (verified=false, level score)', () => {
    const p = profileView(res({ state: 'SN' }));
    const r = p.prov('design.doorClear');
    expect(r.source).toBe('base');
    expect(r.verified).toBe(false);
    expect(r.level).toBe('score');
    expect(p.prov('design.windowHeight').ref).toBe('ANNAHME BKG-H');
    expect(p.get('design.unit').minWidth).toBe(4.5);
    expect(p.get('design.gallery')).toEqual({ width: 1.5, widthMinWithTurning: 1.2, turningEvery: 15 });
  });

  it('room() applies the mode', () => {
    const std = profileView(res({ state: 'SN' }));
    const bf = profileView(res({ state: 'SN', mode: 'BF' }));
    expect(std.room('BAD').effMinWidth).toBe(1.5); // RFC 011 D3: 1,70 m nur Qualitätsziel (qualityMinWidth)
    expect(bf.room('BAD').effMinWidth).toBe(2.1);
    expect(bf.room('BAD').effMinArea).toBe(4.5);
    expect(bf.room('SCHLAFEN').effMinWidth).toBe(3.9);
    expect(bf.prov('design.rooms').source).toBe('mode');
    expect(std.data.hash).not.toBe(bf.data.hash);
  });

  it('hash is stable and depends only on values', () => {
    const a = res({ state: 'SN' });
    const b = res({ state: 'SN' });
    expect(a.hash).toBe(b.hash);
    expect(a.id).toBe(b.id);
    expect(res({ state: 'BY' }).hash).not.toBe(a.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('records gaps for missing values and makes get() throw', () => {
    const sp = structuredClone(D.stateProfiles);
    delete (sp.BY as Record<string, unknown>)['rescueWindow'];
    const d = resolveProfile(D.rules, sp, { state: 'BY', funding: 'BY', mode: 'standard' });
    const gap = d.gaps.find((g) => g.key === 'law.rescueWindow');
    expect(gap?.usedByRules).toContain('LBO-2RW');
    expect(gap?.message_de).toBe('Profilwert fehlt – Regel nicht prüfbar');
    const p = profileView(d);
    expect(p.has('law.rescueWindow')).toBe(false);
    expect(p.tryGet('law.rescueWindow')).toBeUndefined();
    expect(() => p.get('law.rescueWindow')).toThrow(ProfileMissingError);
    expect(p.refs(['law.rescueWindow'])[0]).toMatchObject({ source: 'missing', verified: false });
  });

  it('unknown profile keys and type mismatches go to warnings_de', () => {
    const sp = structuredClone(D.stateProfiles);
    (sp.SN as Record<string, unknown>)['neuerSchluessel'] = { value: 1, ref: 'x', verified: true };
    (sp.common as Record<string, unknown>)['hochhausAbove'] = { value: 'zweiundzwanzig', ref: 'x', verified: true, level: 'hard' };
    const d = resolveProfile(D.rules, sp, { state: 'SN', funding: 'SN', mode: 'standard' });
    expect(d.warnings_de.some((w) => w.includes('SN.neuerSchluessel'))).toBe(true);
    expect(d.warnings_de.some((w) => w.includes('law.hochhausAbove'))).toBe(true);
    expect(d.gaps.map((g) => g.key)).toContain('law.hochhausAbove');
  });

  it('project overrides: hard_override needs justification, hard law only tightened', () => {
    const noJust = res({ state: 'SN', projectOverrides: { 'law.clearHeight': { height: 2.3 } } });
    expect(profileView(noJust).get('law.clearHeight').height).toBe(2.4);
    expect(noJust.warnings_de.join(' ')).toMatch(/ohne Begründung verworfen/);

    const just = res({ state: 'SN', projectOverrides: { 'law.clearHeight': { height: 2.3 } }, overrideJustifications: { 'law.clearHeight': 'Bestand, Aufstockung' } });
    const p = profileView(just);
    expect(p.get('law.clearHeight').height).toBe(2.3);
    expect(p.prov('law.clearHeight').source).toBe('project');
    expect(p.prov('law.clearHeight').chain[1]?.source).toBe('state');
    expect(p.refs(['law.clearHeight'])[0]).toMatchObject({ overriddenByUser: true, justification: 'Bestand, Aufstockung' });

    const relax = res({ state: 'SN', projectOverrides: { 'law.escape.maxDistance': 40 } });
    expect(profileView(relax).get('law.escape.maxDistance')).toBe(35);
    expect(relax.warnings_de.join(' ')).toMatch(/Abweichung/);

    const tighten = res({ state: 'SN', projectOverrides: { 'law.escape.maxDistance': 30, 'law.window.ratio': 0.15 } });
    expect(profileView(tighten).get('law.escape.maxDistance')).toBe(30);
    expect(profileView(tighten).get('law.window.ratio')).toBe(0.15);

    const designOv = res({ state: 'BY', projectOverrides: { 'design.daylightDepthFactor': 2.0 } });
    expect(profileView(designOv).get('design.daylightDepthFactor')).toBe(2.0);
  });

  it('rule overrides: OVERRIDE_REJECTED for lowering statute rules without deviation and disabling law rules', () => {
    const d = res({ state: 'SN', ruleOverrides: { 'LBO-FENSTER': { severity: 'warning' }, 'LBO-2RW': { enabled: false }, 'B-05': { enabled: false } } });
    expect(d.warnings_de.filter((w) => w.startsWith('OVERRIDE_REJECTED'))).toHaveLength(2);
    const ok = res({ state: 'SN', ruleOverrides: { 'LBO-FENSTER': { severity: 'warning' } }, deviations: { 'LBO-FENSTER': { justification_de: 'Denkmal' } } });
    expect(ok.warnings_de).toEqual([]);
    expect(ok.deviations['LBO-FENSTER']?.justification_de).toBe('Denkmal');
    const empty = res({ state: 'SN', deviations: { 'LBO-FENSTER': { justification_de: '  ' } } });
    expect(empty.deviations).toEqual({});
    expect(empty.warnings_de.join(' ')).toMatch(/ohne Begründung/);
  });

  it('track() records reads and hashes the read subset', () => {
    const sn = profileView(res({ state: 'SN' })).track('slotContext');
    const by = profileView(res({ state: 'BY' })).track('slotContext');
    for (const v of [sn, by]) {
      v.get('law.window.ratio');
      v.room('BAD');
      v.tryGet('design.walls');
      v.mm('law.stair.minFlightWidth');
    }
    expect(sn.stage).toBe('slotContext');
    expect(sn.reads()).toEqual(['design.rooms', 'design.walls', 'law.stair.minFlightWidth', 'law.window.ratio']);
    // the values read are identical in SN and BY ⇒ identical subset hash (cache can be shared)
    expect(sn.subsetHash()).toBe(by.subsetHash());
    sn.get('law.rescueWindow');
    by.get('law.rescueWindow');
    expect(sn.subsetHash()).not.toBe(by.subsetHash());
    const nested = sn.track('derive');
    nested.get('law.corridor');
    expect(nested.reads()).toEqual(['law.corridor']);
    expect(sn.reads()).toContain('law.corridor');
  });

  it('every mapping is consistent', () => {
    for (const k of PARAM_KEYS) {
      expect(PARAM_MAP[k].key).toBe(k);
      expect(PARAM_MAP[k].sources.length).toBeGreaterThan(0);
      expect(k.startsWith(PARAM_MAP[k].category)).toBe(true);
    }
  });
});
