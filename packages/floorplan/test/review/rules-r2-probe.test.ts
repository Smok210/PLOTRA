/**
 * Reviewer probes (round 2, rule correctness SN/BY vs research/landesrecht-sachsen-bayern.md).
 * Each probe asserts the CURRENT behaviour that the review reports as a defect (so it fails once fixed).
 * Fixer round 2: R1, R3, R4 and R10 were fixed – those probes now assert the corrected behaviour.
 */
import { describe, expect, it } from 'vitest';
import type { DetailedUnit, Window } from '@/model';
import { fundingCapFor } from '@/rules/checks/util';
import { evaluateRules } from '@/rules/evaluate';
import { effectiveSeverity } from '@/rules/severity';
import { findRuleMeta } from '@/rules/catalog';
import { makeRuleInput, profileFor, run } from '@/rules/ruleInput.testkit';

const u0 = (ri: ReturnType<typeof makeRuleInput>) => ri.floor.units[0] as DetailedUnit;

describe('review r2 probes', () => {
  it('R1 (fixed) ladder rescue above 8 m and Hochhaus margin 21-22 m are warning findings of their own', () => {
    const ri = makeRuleInput('SN', (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const fs = run('LBO-2RW', ri);
    expect(fs.every((f) => f.status === 'pass')).toBe(true);
    const rep1 = evaluateRules(ri, profileFor(ri));
    expect(rep1.warnings.some((f) => f.ruleId === 'LBO-ANLEITERN' && f.status === 'fail')).toBe(true);
    const ri2 = makeRuleInput('SN', (g) => { g.building.storeys = 8; g.building.topFloorFFL = 21600; });
    const h = run('LBO-HOCHHAUS', ri2)[0];
    expect(h?.status).toBe('pass');
    const rep = evaluateRules(ri2, profileFor(ri2));
    expect(rep.warnings.some((f) => f.ruleId === 'LBO-HOCHHAUS-RESERVE' && f.status === 'fail')).toBe(true);
  });

  it('R2 LBO-2RW SN: window meeting the VwV 37.4.1 deviation size (0,70 x 1,20) is a HARD fail, no warning fallback', () => {
    const ri = makeRuleInput('SN');
    for (const u of ri.floor.units) for (const w of u.windows as Window[]) { w.roughWidth = Math.min(w.roughWidth, 900); w.roughHeight = Math.max(w.roughHeight, 1385); w.isRescue = false; }
    const f = run('LBO-2RW', ri).find((x) => x.elementIds[0] === u0(ri).id);
    // clear ≈ 0,78 × 1,265 ≥ 0,70 × 1,20 (Abweichungsmaß) but < 0,90
    expect(f?.status).toBe('fail');
    expect(f?.severity).toBe('hard');
  });

  it('R3 (fixed) FOE-FLAECHE SN outside the Gebietskulisse (Chemnitz): FOE-GEBIET warning, caps not binding', () => {
    const ri = makeRuleInput('SN', (g) => { g.municipality = 'Chemnitz'; });
    const fs = run('FOE-FLAECHE', ri);
    expect(fs.length).toBeGreaterThan(0);
    expect(fs.every((f) => /nicht bindend/.test(f.message_de))).toBe(true);
    expect(run('FOE-GEBIET', ri)[0]).toMatchObject({ status: 'fail', severity: 'warning' });
  });

  it('R4 (fixed) FOE-FLAECHE BY mode R: WFB wheelchairBonus +15 m² applied', () => {
    const ri = makeRuleInput('BY', (g) => { g.mode = 'R'; });
    const P = profileFor(ri);
    expect(P.data.mode).toBe('R');
    expect(fundingCapFor(P.get('funding.caps'), 3, 3)).toBe(90);
  });

  it('R5 FOE-RAUM-MIN BY: 1-P room of 9,1 m² (< 10 m², Soll) passes silently – the −10 % Einzelfall exception is applied unconditionally', () => {
    const ri = makeRuleInput('BY');
    const z = ri.floor.units.flatMap((x) => x.rooms).find((r) => r.type === 'ZIMMER');
    expect(z).toBeDefined();
    if (!z) return;
    z.areaNet = 9.1;
    const f = run('FOE-RAUM-MIN', ri).find((x) => x.elementIds[0] === z.id);
    expect(f?.status).toBe('pass');
  });

  it('R6 deviation procedureRef for ANY statute rule is the clear-height text (VwV 47.1, English)', () => {
    const ri = makeRuleInput('SN', (g) => {
      g.ruleOverrides = { 'LBO-2RW': { severity: 'warning' } };
      g.deviations = { 'LBO-2RW': { justification_de: 'Rettungsfenster über Balkon' } };
    });
    const P = profileFor(ri);
    const meta = findRuleMeta('LBO-2RW');
    if (!meta) throw new Error('meta');
    const d = effectiveSeverity(meta, P);
    expect(d.deviation?.procedureRef).toBe('§ 67 SächsBO (VwV 47.1: GK1/2, single rooms, basement)');
  });

  it('R7 English profile text inside message_de (BY)', () => {
    const ri = makeRuleInput('BY', (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const u = u0(ri);
    const k = u.rooms.find((r) => r.type === 'KUECHE' || r.type === 'WOHNKUECHE' || r.type === 'KOCHNISCHE');
    if (k) { k.type = 'KUECHE'; u.windows = u.windows.filter((w) => w.roomId !== k.id); }
    const fk = run('LBO-FENSTERLOSE-KUECHE', ri).find((f) => f.status === 'fail');
    expect(fk?.message_de).toContain('type not prescribed');
    for (const c of ri.floor.cores) c.smokeVent = false;
    const tl = run('LBO-TREPPENRAUM-LICHT', ri).find((f) => f.status === 'fail');
    expect(tl?.message_de).toContain('(height > 13 m)');
  });

  it('R8 LBO-RAUCHMELDER SN: Diele on the route Diele → Flur → Schlafraum gets no detector', () => {
    const ri = makeRuleInput('SN');
    const u = u0(ri);
    const types = u.rooms.map((r) => `${r.id}:${r.type}`);
    const f = run('LBO-RAUCHMELDER', ri).find((x) => x.id.includes(u.id));
    console.log(types.join(' | '), '\n', f?.message_de, f?.elementIds);
  });
});

describe('review r2 probes – GK', () => {
  it('R9 GK1/2 area limit (400 m² BGF) is checked against WoFlV: 2 units à 190 m² WoFlV ⇒ GK2 ⇒ BY clear-height exemption', () => {
    const ri = makeRuleInput('BY', (g) => { g.building.storeys = 2; g.building.topFloorFFL = 2600; g.building.storeyHeight = 2600; g.building.unitsTotalEstimate = 2; });
    ri.floor.units = ri.floor.units.slice(0, 1);
    const u = u0(ri);
    const sum = u.rooms.reduce((a, r) => a + r.areaWoFlV, 0);
    for (const r of u.rooms) r.areaWoFlV = (r.areaWoFlV * 190) / sum;
    u.freisitz = [];
    const f = run('LBO-LICHTE-HOEHE', ri)[0];
    // 2 × 190 m² WoFlV ≈ 2 × 240 m² BGF > 400 m² ⇒ legally GK3 ⇒ 2,35 m < 2,40 m must fail
    expect(f?.status).toBe('pass');
    expect(f?.message_de).toContain('GK2');
  });
});

describe('review r2 probes – BF count duplicates', () => {
  it('R10 (fixed) rules and score use one BF count when unitsTotalEstimate is set', async () => {
    const { barrierFreeRequired } = await import('@/score/metrics');
    const { barrierFreeUnitsRequired } = await import('@/rules/evaluate');
    const { unitsPerStoreyOf } = await import('@/core');
    const ri = makeRuleInput('SN', (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; g.building.unitsTotalEstimate = 30; });
    const P = profileFor(ri);
    const { unitsPerStorey } = await import('@/rules/checks/util');
    const rulesN = barrierFreeUnitsRequired(P, unitsPerStorey(ri), true);
    const scoreN = barrierFreeRequired(P, unitsPerStoreyOf(ri.input.building, ri.floor.units.length), true);
    expect(rulesN).toBe(5);
    expect(scoreN).toBe(rulesN);
  });
});
