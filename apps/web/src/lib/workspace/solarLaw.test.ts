import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOLAR_LAW, solarDutyOf, solarLawOf, type SolarLaw } from './solarLaw';

const LANDS = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const;

describe('Solarpflicht je Land', () => {
  it('alle 16 Länder, gleiche Regeln wie die Landesprofile des Generators', () => {
    const sp = JSON.parse(readFileSync(new URL('../../../../../packages/floorplan/src/data/state-profiles.json', import.meta.url), 'utf8')) as Record<string, Record<string, { value?: Pick<SolarLaw, 'residential' | 'scopes' | 'suitable'>; verified?: boolean } | undefined>>;
    for (const l of LANDS) {
      const p = sp[l]?.['solar'];
      expect(p, l).toBeTruthy();
      const law = SOLAR_LAW[l];
      expect(law.residential, l).toBe(p!.value!.residential);
      expect(law.exact, l).toBe(p!.verified);
      expect(law.suitable, l).toEqual(p!.value!.suitable);
      expect(law.scopes.map((s) => ({ ...s, share: s.share === null ? null : Math.round(s.share * 1000) / 1000 })), l).toEqual(
        p!.value!.scopes.map((s) => ({ ...s, share: s.share === null ? null : Math.round(s.share * 1000) / 1000 }))
      );
    }
  });

  it('verbindlich: Wohnen in BW, BE, HB, HH, NI, NW, SH; Bayern nur Soll; RP/SL nur Gewerbe', () => {
    const day = new Date('2026-12-17');
    for (const l of ['BW', 'BE', 'HB', 'HH', 'NI', 'NW', 'SH']) expect(solarDutyOf(l, day)?.scopeFor(true), l).toBeTruthy();
    expect(solarDutyOf('BY', day)?.scopeFor(true)).toBeNull();
    expect(solarDutyOf('BY', day)?.scopeFor(false)?.share).toBeCloseTo(1 / 3, 3);
    expect(solarDutyOf('RP', day)?.scopeFor(true)).toBeNull();
    expect(solarDutyOf('RP', day)?.scopeFor(false)?.share).toBe(0.6);
    expect(solarDutyOf('SL', day)?.scopeFor(false)?.basis).toBe('net');
    for (const l of ['BB', 'HE', 'MV', 'SN', 'ST', 'TH']) expect(solarDutyOf(l, day), l).toBeNull();
    expect(solarDutyOf(null)).toBeNull();
    expect(solarLawOf('XX').residential).toBe('none');
  });

  it('Stichtag: SH-Wohngebäude erst ab 29.03.2026', () => {
    expect(solarDutyOf('SH', new Date('2026-01-10'))?.scopeFor(true)).toBeNull();
    expect(solarDutyOf('SH', new Date('2026-01-10'))?.scopeFor(false)?.share).toBeNull();
    expect(solarDutyOf('SH', new Date('2026-04-01'))?.scopeFor(true)?.basis).toBe('suitable');
  });
});
