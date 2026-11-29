/**
 * Die 14 Landesprofile vom 29.11.2026 (BW BE BB HB HH HE MV NI NW RP SL ST SH TH): Vollständigkeit wie der MBO-Block,
 * Fundstellen des eigenen Landes, eindeutige Erkennungsmuster und Stichproben der Werte, die die Vorprüfung trägt.
 */
import { describe, expect, it } from 'vitest';
import { barrierFreeCount, liftIsRequired, stateLaw, wheelchairCount } from '@/core';
import type { BarrierFreeRule, StateId } from '@/model';
import { setbackDepthM, setbackRuleFor } from '@/site';
import { loadBundledData } from './loader';
import { profileView, resolveProfile } from './profile';

const D = loadBundledData();
const SP = D.stateProfiles as unknown as Record<string, Record<string, { value: unknown; ref: string; url: string; verified: boolean; level?: string }>>;
const NEW: StateId[] = ['BW', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'ST', 'SH', 'TH'];
const OPTIONAL = new Set(['windowDeviation', 'setbackBigCity', 'elevatorRequiredAboveStoreys']);
const view = (state: StateId) => profileView(resolveProfile(D.rules, D.stateProfiles, { state, funding: 'free', mode: 'standard' }));
const bf = (state: StateId) => SP[state]!['barrierFreeRule']!.value as BarrierFreeRule;

describe.each(NEW)('Landesprofil %s', (state) => {
  const block = SP[state]!;
  it('hat alle Einträge des MBO-Blocks mit Fundstelle, Link und Prüfvermerk', () => {
    for (const k of Object.keys(SP['MBO']!)) expect(block[k], k).toBeDefined();
    for (const [k, e] of Object.entries(block)) {
      if (!OPTIONAL.has(k)) expect(Object.keys(SP['MBO']!), k).toContain(k);
      expect(typeof e.ref, k).toBe('string');
      expect(typeof e.verified, k).toBe('boolean');
    }
  });

  it('rechnet nach dem eigenen Profil, ohne Hinweis auf die MBO', () => {
    const p = resolveProfile(D.rules, D.stateProfiles, { state, funding: 'free', mode: 'standard' });
    expect(p.state).toBe(state);
    expect(p.gaps.filter((g) => g.key.startsWith('law.'))).toEqual([]);
    expect(p.warnings_de.some((w) => /kein Landesprofil/.test(w))).toBe(false);
    expect(stateLaw(state)).toMatchObject({ profile: state, fallback: false });
  });

  it('Erkennungsmuster trifft die eigenen Fundstellen und keine der anderen Profile', () => {
    const re = new RegExp(stateLaw(state).texts.refPattern);
    expect(re.test(String(block['setback']!.ref))).toBe(true);
    for (const other of [...NEW, 'SN', 'BY', 'MBO'] as StateId[]) {
      if (other === state) continue;
      const hits = Object.entries(SP[other]!).filter(([k]) => k !== 'legalBasis' && k !== 'lawTexts').filter(([, e]) => re.test(e.ref));
      expect(hits.map(([k]) => `${other}.${k}`), `Muster ${state}`).toEqual([]);
    }
  });

  it('der überwiegende Teil ist am amtlichen Text geprüft', () => {
    const entries = Object.values(block);
    expect(entries.filter((e) => e.verified).length / entries.length).toBeGreaterThan(0.95);
  });
});

describe('Stichproben der Landeswerte (Fundstellen in den Profilen)', () => {
  it('Abstandsflächen: 0,4 H; Mindestmaß 2,50 m in BW, HH, HE, sonst 3 m', () => {
    for (const s of NEW) expect(stateLaw(s).setback.factor, s).toBe(0.4);
    for (const s of ['BW', 'HH', 'HE'] as StateId[]) expect(stateLaw(s).setback.minM, s).toBe(2.5);
    for (const s of ['BE', 'NW', 'SH', 'ST', 'TH'] as StateId[]) expect(stateLaw(s).setback.minM, s).toBe(3);
  });

  it('MV: feste Abstandstiefe je Gebäudeklasse (§ 6 Abs. 5 LBauO M-V)', () => {
    const rule = setbackRuleFor('MV');
    expect(rule.depthByGK).toEqual({ GK3: 3, GK4: 4, GK5: 5 });
    expect([setbackDepthM(rule, 9.5), setbackDepthM(rule, 15), setbackDepthM(rule, 25)]).toEqual([3, 4, 5]);
    expect(setbackDepthM(setbackRuleFor('SH'), 25)).toBe(10);
  });

  it('nachgewiesen: offen bleibt nur das Hochhausrecht der Länder ohne eingeführte Richtlinie', () => {
    const open = NEW.flatMap((s) => Object.entries(SP[s]!).filter(([, e]) => !e.verified).map(([k]) => `${s}.${k}`));
    expect(open.sort()).toEqual(['BW.hochhaus', 'NI.hochhaus', 'RP.hochhaus', 'ST.hochhaus', 'TH.hochhaus']);
  });

  it('Aufzugspflicht: Geschosszahl in BE (> 4), MV (> 3), NW (> 3), RP (> 4); sonst Höhe', () => {
    const at = (s: StateId, storeys: number, ffl: number) => liftIsRequired(view(s), storeys, ffl);
    expect([at('BE', 5, 12000), at('BE', 4, 12000)]).toEqual([true, false]);
    expect([at('MV', 4, 9000), at('MV', 3, 9000)]).toEqual([true, false]);
    expect([at('NW', 4, 9000), at('RP', 5, 12000), at('RP', 4, 12000)]).toEqual([true, true, false]);
    expect([at('HB', 4, 10500), at('HB', 4, 10000)]).toEqual([true, false]); // § 39 Abs. 4 BremLBO: 10,25 m
    expect([at('SH', 6, 13500), at('SH', 5, 12000)]).toEqual([true, false]);
  });

  it('Zahl der barrierefreien Wohnungen nach Landesregel (19 Wohnungen, 5 Geschosse)', () => {
    const ups = [4, 4, 4, 4, 3];
    expect(barrierFreeCount(bf('HE'), ups, false)).toBe(4);   // 20 %
    expect(barrierFreeCount(bf('HH'), ups, true)).toBe(7);    // ⌈n/3⌉
    expect(barrierFreeCount(bf('TH'), ups, true)).toBe(8);    // zwei Geschosse
    expect(barrierFreeCount(bf('SL'), ups, true)).toBe(19);   // alle bei Aufzugspflicht
    expect(barrierFreeCount(bf('HB'), ups, true)).toBe(19);
    expect(barrierFreeCount(bf('NI'), ups, false)).toBe(19);  // ab 5 Wohnungen alle
    expect(barrierFreeCount(bf('BE'), ups, true)).toBe(10);   // Hälfte
    expect(barrierFreeCount(bf('NW'), ups, false, 'GK4')).toBe(19);
    expect(barrierFreeCount(bf('NW'), ups, false, 'GK2')).toBe(0);
    expect(barrierFreeCount(bf('SH'), ups, true)).toBe(4);
    expect(wheelchairCount(bf('NI'), 19)).toBe(2);
    expect(wheelchairCount(bf('RP'), 19)).toBe(3);
    expect(wheelchairCount(bf('HB'), 19)).toBe(1);
    expect(wheelchairCount(bf('SL'), 19, true)).toBe(2);
    expect(wheelchairCount(bf('SL'), 19, false)).toBe(0);
  });
});
