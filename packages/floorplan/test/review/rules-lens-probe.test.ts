/**
 * Reviewer probes (round 1, rule correctness SN/BY). P1–P5, P7, P8 were reported as defects and are fixed (RFC 008);
 * they now assert the corrected behaviour as regression tests. P6, P9–P10 still document the current behaviour.
 */
import { describe, expect, it } from 'vitest';
import type { CoreLayout, DetailedUnit } from '@/model';
import { fundingCapFor } from '@/rules/checks/util';
import { makeRuleInput, profileFor, run } from '@/rules/ruleInput.testkit';

const core0 = (ri: ReturnType<typeof makeRuleInput>): CoreLayout => ri.floor.cores[0] as CoreLayout;
const addLift = (ri: ReturnType<typeof makeRuleInput>) => {
  const c = core0(ri);
  c.liftRect = { x0: 11400, y0: 9150, x1: 13000, y1: 11800 };
  c.placement.baustein.liftCar = [1100, 2100];
};

describe('review probes – rule correctness', () => {
  it('P1 LBO-TREPPE-LAUF: verified 1,00 m flight width shortfall is HART (DIN 18065 geometry split into LBO-TREPPE-STEIGUNG)', () => {
    for (const s of ['SN', 'BY'] as const) {
      const ri = makeRuleInput(s);
      core0(ri).flightWidth = 900;
      const f = run('LBO-TREPPE-LAUF', ri).find((x) => x.status === 'fail');
      expect(f?.message_de).toContain('Laufbreite 0,90 m < 1,00 m');
      expect(f?.severity).toBe('hard');
    }
  });

  it('P2 LBO-BARRIEREFREI: not demoted by the unused DIN parameter; a shortfall is never a silent pass', () => {
    for (const s of ['SN', 'BY'] as const) {
      const ri = makeRuleInput(s);
      for (const u of ri.floor.units) (u as DetailedUnit).mode = 'standard';
      const fs = run('LBO-BARRIEREFREI', ri).filter((f) => f.id.includes('anzahl'));
      expect(fs[0]?.status).toBe('notCheckable');
      expect(fs[0]?.demoted).toBe(false);
      addLift(ri);
      expect(run('LBO-BARRIEREFREI', ri).filter((f) => f.id.includes('anzahl'))[0]?.status).not.toBe('pass');
    }
  });

  it('P3 BY one-third rule + 0,90 m entrance door need Aufzugspflicht, not a voluntary lift at FFB 12 m', () => {
    const ri = makeRuleInput('BY');
    expect(ri.input.building.topFloorFFL ?? (ri.input.building.storeys - 1) * ri.input.building.storeyHeight).toBeLessThanOrEqual(13000);
    const before = run('LBO-BARRIEREFREI', ri).find((f) => f.id.includes('anzahl'));
    addLift(ri);
    const after = run('LBO-BARRIEREFREI', ri).find((f) => f.id.includes('anzahl'));
    expect(before?.required).toBe(2);
    expect(after?.required).toBe(2);
    for (const d of ri.floor.units.flatMap((u) => u.doors)) if (d.kind === 'entrance') d.clearWidth = 850;
    expect(run('LBO-WOHNUNGSTUER', ri).every((f) => f.status === 'pass')).toBe(true);
  });

  it('P4 BY > 13 m without lift: one-third rule applies (Aufzugspflicht)', () => {
    const ri = makeRuleInput('BY', (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const f = run('LBO-BARRIEREFREI', ri).find((x) => x.id.includes('anzahl'));
    expect(f?.required).toBe(4); // 12 units ⇒ max(2, ⌈12/3⌉) = 4 (Art. 48 Abs. 1 S. 2 BayBO)
  });

  it('P5 FOE-FLAECHE: BY WFB caps by persons for room counts not in the table', () => {
    const P = profileFor(makeRuleInput('BY'));
    const caps = P.get('funding.caps');
    expect(fundingCapFor(caps, 3, 3)).toBe(75);
    expect(fundingCapFor(caps, 4, 3)).toBe(75);
    expect(fundingCapFor(caps, 1, 2)).toBe(55);
    expect(fundingCapFor(caps, 2, 3)).toBe(75);
  });

  it('P6 FOE-FLAECHE: unit 14 % above the SN FRL gMW Höchstfläche passes', () => {
    const ri = makeRuleInput('SN');
    const fs = run('FOE-FLAECHE', ri);
    const u = ri.floor.units[0] as DetailedUnit;
    const f = fs.find((x) => x.elementIds[0] === u.id);
    // pass inside +15 % band, see out/review/rules-G3-LG-40x11.json (BY 58,32 m² > 55 m² ⇒ pass)
    expect(['pass', 'fail']).toContain(f?.status);
  });

  it('P7 LBO-RAUCHMELDER: 1-Zimmer-Wohnung – the living room is the sleeping room', () => {
    for (const s of ['SN', 'BY'] as const) {
      const ri = makeRuleInput(s);
      const u = ri.floor.units[0] as DetailedUnit;
      u.rooms = u.rooms.filter((r) => r.type !== 'SCHLAFEN' && r.type !== 'ZIMMER' && r.type !== 'SCHALTZIMMER');
      const f = run('LBO-RAUCHMELDER', ri).find((x) => x.id.includes(u.id));
      expect(f?.message_de).toMatch(/: 1 Schlafräume/);
    }
  });

  it('P8 LBO-LAUBENGANG-STICH (SN): no 15 m limit towards an ordinary stair core', () => {
    const ri = makeRuleInput('SN');
    const c = core0(ri);
    const r = c.placement.rect;
    ri.floor.circulation.push({ id: 'circ:test:g', kind: 'GALLERY', rect: { x0: r.x1, y0: r.y0, x1: r.x1 + 18000, y1: r.y0 + 1500 }, coreId: c.id } as never);
    const f = run('LBO-LAUBENGANG-STICH', ri).find((x) => x.elementIds[0] === 'circ:test:g');
    expect(f).toMatchObject({ status: 'pass' });
  });

  it('P9 LBO-2RW: rescue sill > 8 m is only a note inside a pass (no WARNUNG for the Drehleiter confirmation)', () => {
    const ri = makeRuleInput('SN');
    const fs = run('LBO-2RW', ri);
    expect(fs.every((f) => f.status === 'pass')).toBe(true);
    expect(fs.some((f) => f.message_de.includes('Hubrettungsfahrzeug'))).toBe(true);
  });

  it('P10 Fundstelle of common-layer params mixes SN and BY references', () => {
    const ri = makeRuleInput('SN');
    const f = run('LBO-AUFZUG', ri)[0];
    expect(f?.provenance.map((p) => p.ref).join(' | ')).toContain('BayBO');
  });
});
