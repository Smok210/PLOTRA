import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { analysePlate } from './plate';
import { precheck } from './precheck';

function run(id: Parameters<typeof makeGenInput>[0], state: 'SN' | 'BY' = 'SN', patch: Partial<ReturnType<typeof makeGenInput>> = {}) {
  const input = { ...makeGenInput(id, state), ...patch };
  const P = makeProfileView(state);
  return precheck(analysePlate(input, P), input, P);
}

describe('precheck', () => {
  it('G1 SN: ok, GK4, no lift, FOE-FLAECHE warning for the 1-core Zweispänner and Dreispänner suggested', () => {
    const r = run('G1-Z2-25x13');
    expect(r.ok).toBe(true);
    expect(r.gk).toBe('GK4');
    expect(r.liftRequired).toBe(false);
    const foe = r.warnings.filter((f) => f.ruleId === 'FOE-FLAECHE');
    expect(foe).toHaveLength(1);
    expect(foe[0]!.severity).toBe('warning');
    expect(foe[0]!.category).toBe('funding');
    expect(foe[0]!.measured as number).toBeGreaterThan(105);
    expect(foe[0]!.measured as number).toBeLessThan(125);
    expect(foe[0]!.message_de).toContain('Zweispaenner');
    expect(foe[0]!.provenance.map((p) => p.key)).toContain('funding.caps');
    expect(r.suggestedTypologies).toContain('Dreispaenner');
    const z2 = r.estimates.filter((e) => e.typology === 'Zweispaenner');
    expect(z2[0]).toMatchObject({ unitsPerFloor: 2, capsExceeded: true });
    // RFC 017 (E3): with the office lift (default „ab 4 Geschossen“) two Aufzugskerne leave units narrower than
    // design.unit.minWidth – the 2-core estimate disappears; law only (null) keeps it
    expect(z2).toHaveLength(1);
    const z2Law = run('G1-Z2-25x13', 'SN', { options: { liftFromStoreys: null } }).estimates.filter((e) => e.typology === 'Zweispaenner');
    expect(z2Law[1]).toMatchObject({ unitsPerFloor: 4, capsExceeded: false });
    expect(r.info.map((f) => f.ruleId)).toContain('LBO-GK');
  });

  it('RFC 017 (E3): G1 with 5 storeys gets an office lift (default „ab 4 Geschossen“), not an Aufzugspflicht', () => {
    const r = run('G1-Z2-25x13');
    expect(r.liftRequired).toBe(false);
    expect(r.liftPlanned).toBe(true);
    const f = r.info.find((x) => x.ruleId === 'BUERO-AUFZUG');
    expect(f?.message_de).toContain('ab 4 Geschossen');
    expect(f?.category).toBe('design');
    expect(r.info.map((x) => x.ruleId)).not.toContain('LBO-AUFZUG');
    // nur nach Gesetz bzw. weniger Geschosse: kein Aufzug
    expect(run('G1-Z2-25x13', 'SN', { options: { liftFromStoreys: null } }).liftPlanned).toBe(false);
    const b3 = { ...makeGenInput('G1-Z2-25x13').building, storeys: 3, topFloorFFL: 6000 };
    const r3 = run('G1-Z2-25x13', 'BY', { building: b3 });
    expect(r3.liftPlanned).toBe(false);
    expect(r3.info.map((x) => x.ruleId)).not.toContain('BUERO-AUFZUG');
  });

  it('G1 free financing: no cap warning', () => {
    const input = makeGenInput('G1-Z2-25x13', 'SN', 'free');
    const P = makeProfileView('SN', 'standard', 'free');
    const r = precheck(analysePlate(input, P), input, P);
    expect(r.warnings.filter((f) => f.ruleId === 'FOE-FLAECHE')).toEqual([]);
    expect(r.suggestedTypologies).toEqual([]);
  });

  it('G5: FFB 15 m ⇒ GK5 and lift required', () => {
    const r = run('G5-PH-22x22', 'BY');
    expect(r.ok).toBe(true);
    expect(r.gk).toBe('GK5');
    expect(r.liftRequired).toBe(true);
    expect(r.estimates.map((e) => e.typology)).toEqual(['Punkthaus']);
    expect(r.info.map((f) => f.ruleId)).toContain('LBO-AUFZUG');
  });

  it('G6: Hochhaus fatal with provenance, plus depth > 18 m hint (A-14)', () => {
    for (const st of ['SN', 'BY'] as const) {
      const r = run('G6-IMPOSSIBLE', st);
      expect(r.ok).toBe(false);
      expect(r.gk).toBe('Hochhaus');
      const hh = r.fatal.find((f) => f.ruleId === 'LBO-HOCHHAUS')!;
      expect(hh.severity).toBe('hard');
      expect(hh.basis).toBe('statute');
      expect(hh.measured).toBe(27);
      expect(hh.required).toBe(22);
      expect(hh.provenance[0]!.ref).toContain(st === 'SN' ? 'SächsBO' : 'BayBO');
      expect([...r.info, ...r.warnings].some((f) => f.ruleId === 'A-14' && (f.measured as number) > 18)).toBe(true);
    }
  });

  it('D-11: units cannot fit the plate ⇒ fatal', () => {
    const input = {
      ...makeGenInput('G1-Z2-25x13', 'SN', 'free'),
      outline: { outer: [{ x: 0, y: 0 }, { x: 16000, y: 0 }, { x: 16000, y: 10500 }, { x: 0, y: 10500 }] },
      mix: [{ unitType: '5Zi' as const, share: 1, areaRange: [130, 140] as [number, number] }],
    };
    const P = makeProfileView('SN', 'standard', 'free');
    const r = precheck(analysePlate(input, P), input, P);
    expect(r.ok).toBe(false);
    expect(r.fatal.map((f) => f.ruleId)).toContain('D-11');
  });

  it('no typology fits ⇒ fatal', () => {
    // RFC 023: the Laubengang fits every depth – a Punkthaus restriction on a bar leaves no typology
    const r = run('G1-Z2-25x13', 'SN', { typologies: ['Punkthaus'] });
    expect(r.ok).toBe(false);
    expect(r.fatal.map((f) => f.ruleId)).toContain('A-14');
  });

  it('clear height below law.clearHeight ⇒ warning', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const r = run('G1-Z2-25x13', 'SN', { building: { ...base.building, storeyHeight: 2500, slabThickness: 250 } });
    expect(r.warnings.map((f) => f.ruleId)).toContain('LBO-LICHTE-HOEHE');
  });
});
