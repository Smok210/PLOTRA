import { describe, expect, it } from 'vitest';
import type { StateId } from '@/model';
import { allPass, fails, makeRuleInput, profileFor, room, run, unit0 } from '../ruleInput.testkit';
import { fundingCapFor } from './util';

const STATES: StateId[] = ['SN', 'BY'];

function setWoflv(ri: ReturnType<typeof makeRuleInput>, total: number, unitType: '3Zi' | '4Zi' = '4Zi', persons = 4) {
  const u = unit0(ri);
  u.unitType = unitType;
  u.persons = persons;
  for (const f of u.freisitz) f.areaWoFlV = 0;
  u.rooms.forEach((r, i) => { r.areaWoFlV = i === 0 ? total : 0; });
}

describe('fundingCapFor', () => {
  it('SN FRL gMW by persons, +10 per additional person', () => {
    const caps = profileFor(makeRuleInput('SN')).get('funding.caps');
    expect(fundingCapFor(caps, 3, 3)).toBe(75);
    expect(fundingCapFor(caps, 4, 4)).toBe(85);
    expect(fundingCapFor(caps, 5, 5)).toBe(95);
    expect(fundingCapFor(caps, 5, 6)).toBe(105);
  });
  it('BY WFB 2023 by rooms and persons, +15 per additional person', () => {
    const caps = profileFor(makeRuleInput('BY')).get('funding.caps');
    expect(fundingCapFor(caps, 1, 1)).toBe(40);
    expect(fundingCapFor(caps, 3, 4)).toBe(75);
    expect(fundingCapFor(caps, 4, 4)).toBe(90);
    expect(fundingCapFor(caps, 5, 5)).toBe(105);
    // WFB 2023 Nr. 12: the area is fixed by persons, more rooms are allowed ⇒ never 'no cap' for a person count
    expect(fundingCapFor(caps, 4, 3)).toBe(75);
    expect(fundingCapFor(caps, 2, 3)).toBe(75);
    expect(fundingCapFor(caps, 1, 2)).toBe(55);
    expect(fundingCapFor(caps, 5, 4)).toBe(90);
    expect(fundingCapFor(caps, 3, 5)).toBe(90);
  });
  it('free funding has no cap', () => {
    expect(fundingCapFor(null, 3, 3)).toBeNull();
  });
});

describe.each(STATES)('Förderung checks (%s)', (state) => {
  it('FOE-FLAECHE: free financing passes', () => {
    const ri = makeRuleInput(state, (g) => { g.funding = 'free'; });
    expect(run('FOE-FLAECHE', ri)[0]).toMatchObject({ status: 'pass', message_de: 'Freie Finanzierung: kein Förderdeckel.' });
  });

  it('FOE-FLAECHE: 88 m² 4Zi/4P – SN over the cap 85 (no tolerance, only the design band), BY ≤ 90', () => {
    const ri = makeRuleInput(state);
    setWoflv(ri, 88);
    const f = run('FOE-FLAECHE', ri).find((x) => x.elementIds[0] === unit0(ri).id)!;
    expect(f).toMatchObject({ status: state === 'SN' ? 'fail' : 'pass', severity: 'warning', required: state === 'SN' ? 85 : 90 });
    expect(f.message_de).toMatch(state === 'SN' ? /Entwurfsbands.*Förderstelle/ : /≤ Förderdeckel/);
  });

  it('FOE-RAUM-MIN and FOE-2WC only apply in BY (WFB 2023)', () => {
    const ri = makeRuleInput(state);
    room(ri, 'z1').areaNet = 8.5;
    unit0(ri).unitType = '4Zi';
    const rm = run('FOE-RAUM-MIN', ri);
    const wc = run('FOE-2WC', ri);
    if (state === 'SN') {
      expect(rm).toHaveLength(1);
      expect(allPass(rm)).toBe(true);
      expect(allPass(wc)).toBe(true);
    } else {
      expect(fails(rm).map((f) => f.elementIds[0])).toEqual([room(ri, 'z1').id]);
      expect(fails(rm)[0]).toMatchObject({ required: 10, severity: 'warning' });
      expect(fails(wc)).toHaveLength(1);
      expect(fails(wc)[0]?.message_de).toMatch(/ohne separates WC/);
    }
  });
});

describe('Förderung – Sachsen vs. Bayern', () => {
  it('FOE-FLAECHE: 100 m² 4Zi/4P – over the cap in SN (85) and BY (90)', () => {
    const st: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      setWoflv(ri, 100);
      st[state] = run('FOE-FLAECHE', ri).find((x) => x.elementIds[0] === unit0(ri).id)!.status;
    }
    expect(st).toEqual({ SN: 'fail', BY: 'fail' });
  });

  it('FOE-FLAECHE: BY minimum area 35 m²', () => {
    const ri = makeRuleInput('BY');
    setWoflv(ri, 30, '3Zi', 3);
    expect(fails(run('FOE-FLAECHE', ri)).find((x) => x.elementIds[0] === unit0(ri).id)?.message_de).toMatch(/Mindestfläche 35,00 m²/);
  });

  it('FOE-FLAECHE: BY counts the Freisitz on top of the cap, SN inside', () => {
    const w: Record<string, unknown> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      setWoflv(ri, 80);
      (unit0(ri).freisitz[0] as { areaWoFlV: number }).areaWoFlV = 6;
      w[state] = run('FOE-FLAECHE', ri).find((x) => x.elementIds[0] === unit0(ri).id)!.measured;
    }
    expect(w).toEqual({ SN: 86, BY: 80 });
  });
});

describe('review round 2: Gebietskulisse, Rollstuhlzuschlag, BF aller WE', () => {
  it('FOE-GEBIET / FOE-FLAECHE SN: municipality outside the FRL gMW Gebietskulisse ⇒ warning, caps not binding', () => {
    const out = makeRuleInput('SN', (g) => { g.municipality = 'Chemnitz'; });
    expect(run('FOE-GEBIET', out)[0]).toMatchObject({ status: 'fail', severity: 'warning', measured: 'Chemnitz' });
    setWoflv(out, 120);
    const f = run('FOE-FLAECHE', out).find((x) => x.elementIds[0] === unit0(out).id);
    expect(f?.status).toBe('pass');
    expect(f?.message_de).toContain('nicht bindend');
    const inside = makeRuleInput('SN', (g) => { g.municipality = 'Leipzig'; });
    expect(run('FOE-GEBIET', inside)[0]?.status).toBe('pass');
    setWoflv(inside, 120);
    expect(run('FOE-FLAECHE', inside).find((x) => x.elementIds[0] === unit0(inside).id)?.status).toBe('fail');
    // no municipality ⇒ not checkable (hint), BY ⇒ landesweit
    expect(run('FOE-GEBIET', makeRuleInput('SN'))[0]?.status).toBe('notCheckable');
    expect(run('FOE-GEBIET', makeRuleInput('BY', (g) => { g.municipality = 'Chemnitz'; }))[0]?.status).toBe('pass');
  });

  it('BY WFB 2023 mode R: wheelchair bonus +15 m² in every cap; SN only as marked assumption', () => {
    const by = makeRuleInput('BY', (g) => { g.mode = 'R'; });
    const capsBy = profileFor(by).get('funding.caps');
    expect(fundingCapFor(capsBy, 3, 3)).toBe(90);
    expect(fundingCapFor(capsBy, 4, 4)).toBe(105);
    expect(fundingCapFor(profileFor(makeRuleInput('BY')).get('funding.caps'), 3, 3)).toBe(75);
    setWoflv(by, 100, '4Zi', 4);
    expect(run('FOE-FLAECHE', by).find((x) => x.elementIds[0] === unit0(by).id)?.message_de).toContain('für R-Wohnungen');
    const sn = makeRuleInput('SN', (g) => { g.mode = 'R'; });
    expect(fundingCapFor(profileFor(sn).get('funding.caps'), 3, 3)).toBe(90);
    setWoflv(sn, 100, '4Zi', 4);
    expect(run('FOE-FLAECHE', sn).find((x) => x.elementIds[0] === unit0(sn).id)?.message_de).toContain('ANNAHME BKG-H');
  });

  it('FOE-BF-ALLE BY: every new unit barrier-free (DIN 18040-2)', () => {
    const std = makeRuleInput('BY');
    expect(run('FOE-BF-ALLE', std)[0]).toMatchObject({ status: 'fail', severity: 'warning' });
    const bf = makeRuleInput('BY', (g) => { g.mode = 'BF'; });
    for (const u of bf.floor.units) u.mode = 'BF';
    expect(run('FOE-BF-ALLE', bf)[0]?.status).toBe('pass');
    expect(run('FOE-BF-ALLE', makeRuleInput('SN'))[0]?.status).toBe('pass');
  });
});
