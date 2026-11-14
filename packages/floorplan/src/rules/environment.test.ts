import { describe, expect, it } from 'vitest';
import { RULE_METAS } from './catalog';
import { CHECKS } from './checks';
import {
  ENVIRONMENT_RULES, LPB_LA_DB, QUIET_SIDE_FACTOR, facesWind, laOfLevel, lpbOfDbA, noiseClassOf, noiseClassOfLevel, noiseCost, noiseTags, requiredRwGes,
} from './environment';
import { dropFlagged } from '@/gen/unit/engine/design';
import { NOISE_QUIET_TERM, NOISY_NIGHT, NOISY_SCHLAFEN, sleepNoiseCost } from '@/gen/unit/noise';

describe('Regelwerk Umweltfaktoren', () => {
  it('jede Regel hat Id, Begründung, Quelle und Wirkung; Berichtsregeln stehen im Katalog mit Prüfung', () => {
    const ids = new Set<string>();
    for (const r of ENVIRONMENT_RULES) {
      expect(r.id).toMatch(/^UMW-[LBW]\d$/);
      expect(ids.has(r.id), r.id).toBe(false);
      ids.add(r.id);
      expect(r.begruendung_de.length).toBeGreaterThan(20);
      expect(r.quellen.length).toBeGreaterThan(0);
      expect(r.wirkung_de.length).toBeGreaterThan(10);
      expect(RULE_METAS.some((m) => m.id === r.id), `${r.id} im Katalog`).toBe(true);
      expect(CHECKS[r.id], `${r.id} Prüfung`).toBeTypeOf('function');
    }
  });

  it('Lärmpegelbereich nach DIN 4109-1 Tabelle 7', () => {
    expect([55, 56, 60, 61, 65, 66, 70, 71, 75, 80, 81].map(lpbOfDbA)).toEqual(['I', 'II', 'II', 'III', 'III', 'IV', 'IV', 'V', 'V', 'VI', 'VII']);
    expect(LPB_LA_DB.IV).toBe(70);
  });

  it('Lärmklasse: dB(A) vor Lärmpegelbereich vor Klasse; Tags als Rückfall', () => {
    expect(noiseClassOfLevel({ levelDbA: 58, lpb: 'V', class: 'very_loud' })).toBe('quiet');
    expect(noiseClassOfLevel({ lpb: 'III', class: 'quiet' })).toBe('moderate');
    expect(noiseClassOfLevel({ class: 'loud' })).toBe('loud');
    expect(noiseClassOfLevel({})).toBeNull();
    expect(laOfLevel({ lpb: 'V' })).toBe(75);
    expect(noiseClassOf(['noisy', 'street'])).toBe('loud');
    expect(noiseClassOf(['court', 'quiet'])).toBe('quiet');
    expect(noiseClassOf(['noisy'], 'very_loud')).toBe('very_loud');
    expect(noiseClassOf([])).toBeNull();
    expect(noiseTags('very_loud')).toEqual(['noisy']);
    expect(noiseTags('moderate')).toEqual([]);
  });

  it('Schlafraumkosten: laut ohne ruhige Seite wie vor dem Regelwerk, Stufen und ruhige Seite verstärken', () => {
    expect(noiseCost('SCHLAFEN', 'loud', false)).toBe(NOISY_SCHLAFEN);
    expect(noiseCost('ZIMMER', 'loud', false)).toBe(NOISY_NIGHT);
    expect(noiseCost('SCHLAFEN', 'loud', true)).toBe(NOISY_SCHLAFEN * QUIET_SIDE_FACTOR);
    expect(noiseCost('SCHLAFEN', 'moderate', false)).toBeLessThan(noiseCost('SCHLAFEN', 'loud', false));
    expect(noiseCost('SCHLAFEN', 'very_loud', false)).toBeGreaterThan(noiseCost('SCHLAFEN', 'loud', false));
    expect(noiseCost('SCHLAFEN', 'quiet', true)).toBe(0);
    expect(noiseCost('SCHLAFEN', null, true)).toBe(0);
    // lauteste berührte Fassade zählt
    expect(sleepNoiseCost('ZIMMER', ['quiet', 'very_loud', null], false)).toBe(noiseCost('ZIMMER', 'very_loud', false));
  });

  it('R′w,ges = La − 30 dB, mindestens 30 dB, über 50 dB bzw. La > 80 örtlich', () => {
    expect(requiredRwGes(55)).toEqual({ db: 30, local: false });
    expect(requiredRwGes(70)).toEqual({ db: 40, local: false });
    expect(requiredRwGes(80)).toEqual({ db: 50, local: false });
    expect(requiredRwGes(85).local).toBe(true);
  });

  it('Windexposition: ±45° um die Herkunftsrichtung', () => {
    expect(facesWind(270, 240)).toBe(true);
    expect(facesWind(200, 240)).toBe(true);
    expect(facesWind(180, 240)).toBe(false);
    expect(facesWind(10, 340)).toBe(true);
  });

  it('dropFlagged: Bad abseits des Schachts bleibt nur bei deutlich weniger Schlafraumlärm mit ruhiger Seite', () => {
    const atShaft = { id: 'a', terms: { [NOISE_QUIET_TERM]: 2.4 } };
    const offQuiet = { id: 'b', terms: { wetNotAtShaft: 1 } };
    const offSame = { id: 'c', terms: { wetNotAtShaft: 1, [NOISE_QUIET_TERM]: 2.4 } };
    const offNoQuiet = { id: 'd', terms: { wetNotAtShaft: 1, acoustic: 1.2 } };
    expect(dropFlagged([atShaft, offQuiet, offSame], (x) => x.terms).map((x) => x.id)).toEqual(['a', 'b']);
    // ohne ruhige Seite (Term 'acoustic') wie vorher: nur Bad am Schacht
    const atShaftLoud = { id: 'e', terms: { acoustic: 2.4 } };
    expect(dropFlagged([atShaftLoud, offNoQuiet], (x) => x.terms).map((x) => x.id)).toEqual(['e']);
  });
});
