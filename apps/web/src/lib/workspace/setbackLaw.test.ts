import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isLawDefault, setbackLawOf } from './setbackLaw';

describe('Abstandsflächen je Bundesland (Dok. 74 §12)', () => {
  it('BW und HH: mindestens 2,5 m, sonst 3 m', () => {
    expect(setbackLawOf('BW')).toMatchObject({ factor: 0.4, minDepth: 2.5, exact: true });
    expect(setbackLawOf('HH').minDepth).toBe(2.5);
    expect(setbackLawOf('SN')).toMatchObject({ factor: 0.4, minDepth: 3, exact: true });
    expect(setbackLawOf('NI').factor).toBe(0.4);
  });
  it('alle 16 Länder, gleiche Werte wie die Landesprofile des Generators; MV als Näherung', () => {
    const sp = JSON.parse(readFileSync(new URL('../../../../../packages/floorplan/src/data/state-profiles.json', import.meta.url), 'utf8')) as Record<string, Record<string, { value?: { factor?: number; min?: number } } | undefined>>;
    for (const l of ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH']) {
      const p = { ...sp['common']?.['setbackBase']?.value, ...sp[l]?.['setback']?.value };
      expect(setbackLawOf(l), l).toMatchObject({ factor: p.factor, minDepth: p.min });
    }
    expect(setbackLawOf('MV')).toMatchObject({ exact: true, depthByGK: { GK3: 3, GK4: 4, GK5: 5 } });
    expect(setbackLawOf('HE')).toMatchObject({ minDepth: 2.5, exact: true });
    expect(setbackLawOf('XX')).toMatchObject({ factor: 0.4, minDepth: 3, exact: false });
    expect(setbackLawOf(undefined)).toMatchObject({ law: 'MBO', exact: true });
  });
  it('von Hand geänderte Werte bleiben', () => {
    expect(isLawDefault(0.4, 3)).toBe(true);
    expect(isLawDefault(0.5, 3)).toBe(false);
  });
});
