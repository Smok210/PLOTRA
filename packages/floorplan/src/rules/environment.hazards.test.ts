import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult } from '@/model';
import { RULE_METAS } from './catalog';
import { CHECKS } from './checks';
import {
  HAZARD_RULES, hazardGroundInput, hazardMassFindings, isGroundStorey, noSleepingRequired, requiredGroundFloorM, withoutSleeping,
} from './environment.hazards';
import { makeRuleInput, run } from './ruleInput.testkit';

const flood = { floodHQ100: true, floodDesignated: true } as const;
const ground = (g: GenInput) => { g.building.storeyFFL = 0; };

describe('Regelwerk Umweltfaktoren: Standortgefahren (UMW-H/R/S, Paket U3)', () => {
  it('jede Regel hat Id, Begründung, Quelle und Wirkung und steht mit Prüfung im Katalog', () => {
    for (const r of HAZARD_RULES) {
      expect(r.id).toMatch(/^UMW-[HRS]\d$/);
      expect(r.begruendung_de.length).toBeGreaterThan(20);
      expect(r.quellen.length).toBeGreaterThan(0);
      expect(RULE_METAS.some((m) => m.id === r.id), r.id).toBe(true);
      expect(CHECKS[r.id], r.id).toBeTypeOf('function');
    }
  });

  it('Erdgeschoss-Plan: eingeschossig oder Fertigfußboden unter halber Geschosshöhe; Regelgeschoss sonst', () => {
    const ri = makeRuleInput('SN');
    expect(isGroundStorey(ri.input)).toBe(false);
    ri.input.building.storeyFFL = 1200;
    expect(isGroundStorey(ri.input)).toBe(true);
    ri.input.building.storeyFFL = ri.input.building.storeyHeight;
    expect(isGroundStorey(ri.input)).toBe(false);
  });

  it('UMW-H3: nur im EG-Plan am Hochwasser greift „keine Schlafräume“; bekannte Wassertiefe + Freibord hebt es auf', () => {
    const base = makeRuleInput('SN', ground).input;
    expect(noSleepingRequired(base)).toBe(false);
    const eg = { ...base, environment: { hazards: { ...flood } } };
    expect(noSleepingRequired(eg)).toBe(true);
    const hi = { ...eg, building: { ...eg.building, storeyFFL: 1300 }, environment: { hazards: { floodHQextrem: true, floodDepthM: 0.6 } } };
    expect(requiredGroundFloorM(hi.environment.hazards)).toBe(1.1);
    expect(noSleepingRequired(hi)).toBe(false);
    const regel = { ...eg, building: { ...eg.building, storeyFFL: undefined } };
    expect(noSleepingRequired(regel)).toBe(false);
    expect(hazardGroundInput(regel)).toBeNull();
    const h = hazardGroundInput(eg)!;
    expect(h.input.mix).toEqual([{ unitType: '1Zi', share: 1 }]);
    expect(h.input.options?.mixStrict).toBe(true);
    // verankerte Teilung legt die Typen fest: keine Einschränkung (Bericht meldet)
    expect(hazardGroundInput({ ...eg, anchoredDivision: { fields: [] } as unknown as GenInput['anchoredDivision'] })).toBeNull();
  });

  it('withoutSleeping: Varianten mit Schlafraum entfallen', () => {
    const v = (types: string[]) => ({ floor: { units: [{ rooms: types.map((type) => ({ type })) }] } });
    const r = { variants: [v(['WOHNEN', 'BAD']), v(['WOHNEN', 'SCHLAFEN']), v(['ZIMMER'])] } as unknown as GenResult;
    expect(withoutSleeping(r).variants).toHaveLength(1);
  });

  it('Bericht UMW-H3: Regelgeschoss = Hinweis für EG/UG; EG-Plan = Warnung je Schlafraum', () => {
    const regel = run('UMW-H3', makeRuleInput('SN', (g) => { g.environment = { hazards: { ...flood } }; }));
    expect(regel).toHaveLength(1);
    expect(regel[0]!.severity).toBe('info');
    expect(regel[0]!.message_de).toMatch(/im EG keine Schlafräume.*orientierend/);
    const eg = run('UMW-H3', makeRuleInput('SN', (g) => { ground(g); g.environment = { hazards: { ...flood } }; }));
    const fails = eg.filter((f) => f.status === 'fail');
    expect(fails.length).toBeGreaterThan(0);
    expect(fails.every((f) => f.severity === 'warning')).toBe(true);
    // ohne Gefahrendaten keine Befunde
    expect(run('UMW-H3', makeRuleInput('SN', ground))).toEqual([]);
  });

  it('Bericht UMW-H1/H2/H4/R1/S1 nach Angaben, ohne Angaben leer', () => {
    const ri = (h: object) => makeRuleInput('SN', (g) => { g.environment = { hazards: h }; });
    expect(run('UMW-H1', ri({ floodHQ100: true, floodDesignated: true }))[0]!.message_de).toMatch(/§ 78 Abs\. 5 WHG/);
    expect(run('UMW-H1', ri({ floodHQ100: true }))[0]!.message_de).toMatch(/Festsetzung .* prüfen/);
    expect(run('UMW-H2', ri({ floodHQ100: true, floodHQextrem: true }))).toEqual([]);
    expect(run('UMW-H2', ri({ floodHQextrem: true }))[0]!.message_de).toMatch(/§ 78b WHG/);
    expect(run('UMW-H4', ri({ heavyRainDepthM: 0.1 }))).toEqual([]);
    expect(run('UMW-H4', ri({ heavyRainDepthM: 0.6 }))[0]!.message_de).toMatch(/höheren Seite/);
    expect(run('UMW-R1', ri({ radon: { potential: 68.7, precautionArea: false } }))[0]!.message_de).toMatch(/Erhöhtes Radonpotenzial/);
    expect(run('UMW-R1', ri({ radon: { potential: 12, precautionArea: false } }))).toEqual([]);
    expect(run('UMW-R1', ri({ radon: { precautionArea: true } }))[0]!.message_de).toMatch(/Radonvorsorgegebiet/);
    expect(run('UMW-S1', ri({ seveso: { distanceM: 150 } }))[0]!.severity).toBe('warning');
    expect(run('UMW-S1', ri({ seveso: { distanceM: 900 } }))[0]!.severity).toBe('info');
    expect(run('UMW-S1', ri({ seveso: { distanceM: 2664 } }))[0]!.status).toBe('pass');
    expect(run('UMW-S1', ri({ seveso: { distanceM: 900, guidanceDistanceM: 500 } }))[0]!.status).toBe('pass');
    for (const id of ['UMW-H1', 'UMW-H2', 'UMW-H3', 'UMW-H4', 'UMW-R1', 'UMW-S1']) expect(run(id, makeRuleInput('SN')), id).toEqual([]);
  });

  it('Massenbefunde: H1 rot, H2 gelb, ohne Daten wie bisher (law.floodZone gelb), Starkregen, Radon, Störfall', () => {
    expect(hazardMassFindings(true, undefined)).toEqual([{ ruleId: 'MASS-HOCHWASSER', ampel: 'gelb', message_de: 'Überschwemmungsgefährdetes Gebiet: EG-Höhe und Tiefgarage prüfen.' }]);
    expect(hazardMassFindings(undefined, undefined)).toEqual([]);
    const h1 = hazardMassFindings(false, { floodHQ100: true, floodDesignated: true, floodDepthM: 1.2 });
    expect(h1[0]!.ampel).toBe('rot');
    expect(h1[0]!.message_de).toMatch(/§ 78 Abs\. 5 WHG.*1,70 m über Gelände/);
    expect(hazardMassFindings(false, { floodHQextrem: true })[0]!.ampel).toBe('gelb');
    expect(hazardMassFindings(false, { heavyRainDepthM: 0.35 }).map((f) => f.ruleId)).toEqual(['MASS-STARKREGEN']);
    expect(hazardMassFindings(false, { radon: { precautionArea: true } })[0]!.ruleId).toBe('MASS-RADON');
    expect(hazardMassFindings(false, { seveso: { distanceM: 120 } })[0]!.ampel).toBe('rot');
    expect(hazardMassFindings(false, { seveso: { distanceM: 800 } })[0]!.ampel).toBe('gelb');
    expect(hazardMassFindings(false, { seveso: { distanceM: 2664 } })).toEqual([]);
  });
});
