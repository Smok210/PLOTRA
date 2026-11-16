import { describe, expect, it } from 'vitest';
import type { GenInput, Room } from '@/model';
import { RULE_METAS } from './catalog';
import { CHECKS } from './checks';
import {
  HAZARD_RULES, groundSleepingConcern, hazardMassFindings, isGroundStorey, planServesGround, requiredGroundFloorM, sleepingPlaces,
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

  it('UMW-H3: Plan im EG (EG-Plan oder Regelgeschoss für alle Geschosse) am Hochwasser; bekannte Wassertiefe + Freibord hebt es im EG-Plan auf', () => {
    const base = makeRuleInput('SN', ground).input;
    expect(groundSleepingConcern(base)).toBe(false);
    const eg = { ...base, environment: { hazards: { ...flood } } };
    expect(groundSleepingConcern(eg)).toBe(true);
    const hi = { ...eg, building: { ...eg.building, storeyFFL: 1300 }, environment: { hazards: { floodHQextrem: true, floodDepthM: 0.6 } } };
    expect(requiredGroundFloorM(hi.environment.hazards)).toBe(1.1);
    expect(groundSleepingConcern(hi)).toBe(false);
    // Regelgeschoss ohne eigenes storeyFFL gilt im Host für alle Geschosse, auch das EG (Fußboden auf Gelände)
    const regel = { ...eg, building: { ...eg.building, storeyFFL: undefined } };
    expect(planServesGround(regel)).toBe(true);
    expect(groundSleepingConcern(regel)).toBe(true);
    expect(groundSleepingConcern({ ...regel, environment: { hazards: { floodHQextrem: true, floodDepthM: 0.6 } } })).toBe(true);
    // reiner Obergeschoss-Plan (eigenes storeyFFL)
    const og = { ...eg, building: { ...eg.building, storeyFFL: 2 * eg.building.storeyHeight } };
    expect(planServesGround(og)).toBe(false);
    expect(groundSleepingConcern(og)).toBe(false);
  });

  it('Schlafplätze: Schlafräume, ohne Schlafraum der größte Wohnraum (1-Zimmer-Wohnung)', () => {
    const room = (id: string, type: string, areaNet = 10) => ({ id, type, areaNet }) as unknown as Room;
    expect(sleepingPlaces({ rooms: [room('w', 'WOHNEN', 25), room('s', 'SCHLAFEN'), room('z', 'ZIMMER'), room('b', 'BAD')] }).map((r) => r.id)).toEqual(['s', 'z']);
    expect(sleepingPlaces({ rooms: [room('k', 'KOCHNISCHE', 6), room('w', 'WOHNEN', 24), room('b', 'BAD')] }).map((r) => r.id)).toEqual(['w']);
    expect(sleepingPlaces({ rooms: [room('b', 'BAD')] })).toEqual([]);
  });

  it('Bericht UMW-H3: Regelgeschoss für alle Geschosse = Sammelwarnung, EG-Plan = Warnung je Schlafplatz, Obergeschoss = Hinweis', () => {
    const regel = run('UMW-H3', makeRuleInput('SN', (g) => { g.environment = { hazards: { ...flood } }; }));
    expect(regel).toHaveLength(1);
    expect(regel[0]!.severity).toBe('warning');
    expect(regel[0]!.message_de).toMatch(/gilt für alle Geschosse, auch für das EG \(kein eigener EG-Plan\).*Schlafplätze.*orientierend/);
    expect(regel[0]!.elementIds.length).toBeGreaterThan(0);
    const eg = run('UMW-H3', makeRuleInput('SN', (g) => { ground(g); g.environment = { hazards: { ...flood } }; }));
    const fails = eg.filter((f) => f.status === 'fail');
    expect(fails.length).toBe(regel[0]!.elementIds.length);
    expect(fails.every((f) => f.severity === 'warning' && /im Erdgeschoss am Hochwasser/.test(f.message_de))).toBe(true);
    expect(eg.some((f) => f.status === 'pass')).toBe(false);
    const og = run('UMW-H3', makeRuleInput('SN', (g) => { g.building.storeyFFL = 2 * g.building.storeyHeight; g.environment = { hazards: { ...flood } }; }));
    expect(og.map((f) => f.severity)).toEqual(['info']);
    expect(og[0]!.message_de).toMatch(/Obergeschoss/);
    // ohne Gefahrendaten keine Befunde
    expect(run('UMW-H3', makeRuleInput('SN', ground))).toEqual([]);
  });

  it('Bericht UMW-H3: eine 1-Zimmer-Wohnung im EG gilt nicht als „ohne Schlafräume“', () => {
    const ri = makeRuleInput('SN', (g) => { ground(g); g.environment = { hazards: { ...flood } }; });
    // alle Schlafräume entfernen: übrig bleiben Wohnungen, in denen im Wohnraum geschlafen wird
    for (const u of ri.floor.units) u.rooms = u.rooms.filter((r) => !['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER'].includes(r.type));
    const out = run('UMW-H3', ri);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((f) => f.status === 'fail' && f.severity === 'warning')).toBe(true);
    expect(out[0]!.message_de).toMatch(/Wohn-\/Schlafraum der 1-Zimmer-Wohnung/);
  });

  it('Bericht UMW-H1/H2/H4/R1/S1 nach Angaben, ohne Angaben leer', () => {
    const ri = (h: object) => makeRuleInput('SN', (g) => { g.environment = { hazards: h }; });
    expect(run('UMW-H1', ri({ floodHQ100: true, floodDesignated: true }))[0]!.message_de).toMatch(/§ 78 Abs\. 5 WHG/);
    expect(run('UMW-H1', ri({ floodHQ100: true, floodDesignated: true }))[0]!.severity).toBe('warning');
    // Gefahrenfläche HQ100 ohne Festsetzung gehört zu UMW-H2 (Konzept 3.3): offen = Warnung, laut Landesdienst nicht festgesetzt = Hinweis
    expect(run('UMW-H1', ri({ floodHQ100: true }))).toEqual([]);
    expect(run('UMW-H1', ri({ floodHQ100: true, floodDesignated: false }))).toEqual([]);
    const open = run('UMW-H2', ri({ floodHQ100: true }));
    expect(open[0]!.severity).toBe('warning');
    expect(open[0]!.message_de).toMatch(/Festsetzung .* prüfen/);
    const notDes = run('UMW-H2', ri({ floodHQ100: true, floodHQextrem: true, floodDesignated: false }));
    expect(notDes).toHaveLength(1);
    expect(notDes[0]!.severity).toBe('info');
    expect(notDes[0]!.message_de).toMatch(/laut Landesdienst kein festgesetztes/);
    expect(run('UMW-H2', ri({ floodHQ100: true, floodHQextrem: true, floodDesignated: true }))).toEqual([]);
    expect(run('UMW-H2', ri({ floodHQextrem: true }))[0]!.message_de).toMatch(/§ 78b WHG/);
    expect(run('UMW-H2', ri({ floodHQextrem: true }))[0]!.severity).toBe('info');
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
    // Gefahrenfläche HQ100 ohne Festsetzung: gelb (H2), nicht rot
    expect(hazardMassFindings(false, { floodHQ100: true })[0]!).toMatchObject({ ampel: 'gelb', message_de: expect.stringMatching(/Festsetzung .* prüfen/) });
    expect(hazardMassFindings(false, { floodHQ100: true, floodDesignated: false })[0]!).toMatchObject({ ampel: 'gelb', message_de: expect.stringMatching(/laut Landesdienst nicht festgesetzt/) });
    expect(hazardMassFindings(false, { heavyRainDepthM: 0.35 }).map((f) => f.ruleId)).toEqual(['MASS-STARKREGEN']);
    expect(hazardMassFindings(false, { radon: { precautionArea: true } })[0]!.ruleId).toBe('MASS-RADON');
    expect(hazardMassFindings(false, { seveso: { distanceM: 120 } })[0]!.ampel).toBe('rot');
    expect(hazardMassFindings(false, { seveso: { distanceM: 800 } })[0]!.ampel).toBe('gelb');
    expect(hazardMassFindings(false, { seveso: { distanceM: 2664 } })).toEqual([]);
  });
});
