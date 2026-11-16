/**
 * Regelwerk Umweltfaktoren UMW-H3 (Dok. 49, Paket U3): Erdgeschoss am Hochwasser (HQ100). Synthetischer Fall: Golden-Platte G3
 * (Laubengang 40 × 11 m, SN) als Erdgeschoss-Plan (storeyFFL 0) im festgesetzten Überschwemmungsgebiet. Die Gefahrenwerte
 * ändern den Grundriss nicht (Umweltwerte dürfen höchstens umsortieren); der Bericht meldet jeden Schlafplatz im EG als
 * Warnung – auch den Wohn-/Schlafraum einer 1-Zimmer-Wohnung – und nie „bestanden“.
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const SLEEPING = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);

/** Grundriss einer Variante ohne Bericht: Wohnungen mit Typ und Räumen (Typ, Fläche) */
const planOf = (r: GenResult) => r.variants.map((v) => v.floor.units.map((u) => [u.unitType, u.rooms.map((x) => [x.type, x.areaNet])]));

describe.skipIf(!PIPELINE_READY)('UMW-H3: Schlafplätze im EG bei HQ100', () => {
  it('EG-Plan im Überschwemmungsgebiet: Grundriss unverändert, Warnung je Schlafplatz, UMW-H1 im Bericht', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const base = goldenCase('G3-LG-40x11', 'SN').input;
    const eg: GenInput = { ...base, building: { ...base.building, storeyFFL: 0 } };
    const plain = generateSync(eg, INIT);
    const flood = generateSync({ ...eg, environment: { ...eg.environment, hazards: { floodHQ100: true, floodDesignated: true } } }, INIT);
    expect(flood.variants.length).toBeGreaterThan(0);
    expect(planOf(flood)).toEqual(planOf(plain));
    for (const v of flood.variants) {
      const places = v.floor.units.flatMap((u) => {
        const s = u.rooms.filter((room) => SLEEPING.has(room.type));
        return s.length ? s : u.rooms.filter((room) => room.type === 'WOHNEN' || room.type === 'WOHNKUECHE').slice(0, 1);
      });
      const h3 = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed].filter((f) => f.ruleId === 'UMW-H3');
      expect(h3.length, v.id).toBe(places.length);
      expect(h3.every((f) => f.status === 'fail' && f.severity === 'warning'), v.id).toBe(true);
      expect(v.report.warnings.some((f) => f.ruleId === 'UMW-H1'), v.id).toBe(true);
    }
  }, 240_000);
});
