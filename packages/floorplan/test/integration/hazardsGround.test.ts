/**
 * Regelwerk Umweltfaktoren UMW-H3 (Dok. 49, Paket U3): Erdgeschoss am Hochwasser (HQ100) ohne Schlafräume. Synthetischer
 * Fall: Golden-Platte G3 (Laubengang 40 × 11 m, SN; Mix mit 1-Zimmer-Wohnungen) als Erdgeschoss-Plan (storeyFFL 0) im festgesetzten Überschwemmungsgebiet.
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const SLEEPING = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);

describe.skipIf(!PIPELINE_READY)('UMW-H3: keine Schlafräume im EG bei HQ100', () => {
  it('EG-Plan im Überschwemmungsgebiet: Varianten ohne Schlafraum, Befund bestanden, Hinweis im Profil', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const base = goldenCase('G3-LG-40x11', 'SN').input;
    const input: GenInput = {
      ...base,
      building: { ...base.building, storeyFFL: 0 },
      environment: { ...base.environment, hazards: { floodHQ100: true, floodDesignated: true } },
    };
    const r = generateSync(input, INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    for (const v of r.variants) {
      const sleeping = v.floor.units.flatMap((u) => u.rooms.filter((room) => SLEEPING.has(room.type)).map((room) => room.label_de));
      expect(sleeping, v.id).toEqual([]);
      const h3 = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed].filter((f) => f.ruleId === 'UMW-H3');
      expect(h3.map((f) => f.status)).toEqual(['pass']);
      expect([...v.report.warnings, ...v.report.info].some((f) => f.ruleId === 'UMW-H1')).toBe(true);
    }
    expect(r.rejections.some((x) => x.ruleId === 'UMW-H3')).toBe(true);
    expect(r.profile.warnings_de.some((w) => w.startsWith('UMW-H3'))).toBe(true);
  }, 240_000);
});
