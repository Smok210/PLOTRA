import { describe, expect, it } from 'vitest';
import { RULE_METAS } from './catalog';
import { CHECKS } from './checks';
import {
  ENVIRONMENT_RULES, LPB_LA_DB, QUIET_SIDE_FACTOR, facesWind, laOfLevel, lpbOfDbA, noiseClassOf, noiseClassOfLevel, noiseCost, noiseStrength, noiseTags, requiredRwGes,
} from './environment';
import { NOISE_SLEEP_COST } from './environment';

describe('Regelwerk Umweltfaktoren', () => {
  it('jede Regel hat Id, Begründung, Quelle und Wirkung; Berichtsregeln stehen im Katalog mit Prüfung', () => {
    const ids = new Set<string>();
    for (const r of ENVIRONMENT_RULES) {
      expect(r.id).toMatch(/^UMW-[A-Z]\d{1,2}$/);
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
    expect(noiseCost('SCHLAFEN', 'loud', false)).toBe(NOISE_SLEEP_COST.SCHLAFEN);
    expect(noiseCost('ZIMMER', 'loud', false)).toBe(NOISE_SLEEP_COST.ZIMMER);
    expect(noiseCost('SCHLAFEN', 'loud', true)).toBe(NOISE_SLEEP_COST.SCHLAFEN * QUIET_SIDE_FACTOR);
    expect(noiseCost('SCHLAFEN', 'moderate', false)).toBeLessThan(noiseCost('SCHLAFEN', 'loud', false));
    expect(noiseCost('SCHLAFEN', 'very_loud', false)).toBeGreaterThan(noiseCost('SCHLAFEN', 'loud', false));
    expect(noiseCost('SCHLAFEN', 'quiet', true)).toBe(0);
    expect(noiseCost('SCHLAFEN', null, true)).toBe(0);
  });

  it('UMW-L1: mit ruhiger Fassade zählt mäßig wie laut (gleiche Schwelle wie der Bericht)', () => {
    expect(noiseStrength('moderate', true)).toBe(noiseStrength('loud', true));
    expect(noiseCost('SCHLAFEN', 'moderate', true)).toBe(noiseCost('SCHLAFEN', 'loud', true));
    expect(noiseStrength('very_loud', true)).toBeGreaterThan(noiseStrength('loud', true));
    expect(noiseStrength('moderate', false)).toBeLessThan(noiseStrength('loud', false));
    expect(noiseStrength('quiet', true)).toBe(0);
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

});
