import { describe, expect, it } from 'vitest';
import { parkingDemand, suggestChoices } from '../src/parkingDemand.js';
import { PARKING_RULES, parkingRuleById, parkingRulesFor } from '../src/parkingRules.js';

const mix = [...Array.from({ length: 30 }, () => ({ area: 42 })), ...Array.from({ length: 50 }, () => ({ area: 68 })), ...Array.from({ length: 20 }, () => ({ area: 105 }))];

describe('Stellplatzregeln (Daten)', () => {
  it('alle 16 Länder haben eine Landesregel, Ids sind eindeutig', () => {
    const lands = PARKING_RULES.filter((r) => r.scope === 'state').map((r) => r.land).sort();
    expect(lands).toEqual(['BB', 'BE', 'BW', 'BY', 'HB', 'HE', 'HH', 'MV', 'NI', 'NW', 'RP', 'SH', 'SL', 'SN', 'ST', 'TH']);
    expect(new Set(PARKING_RULES.map((r) => r.id)).size).toBe(PARKING_RULES.length);
  });

  it('jede Regel rechnet plausibel: ohne Wahl, mit allen Minderungen, mit jeder Zone', () => {
    for (const r of PARKING_RULES) {
      const plain = parkingDemand(mix, r, {}, '2026-11-20');
      expect(Number.isFinite(plain.required), r.id).toBe(true);
      expect(plain.required, r.id).toBeGreaterThanOrEqual(0);
      expect(plain.required, r.id).toBeLessThanOrEqual(250);
      if (r.obligation) expect(plain.base, r.id).toBeGreaterThan(0);
      const all = Object.fromEntries(r.reductions.map((x) => [x.id, x.replaces !== undefined ? 2 : true]));
      for (const zone of [undefined, ...(r.zones ?? []).map((z) => z.id)]) {
        const d = parkingDemand(mix, r, { zone, reductions: all, subsidizedShare: 0.3 }, '2026-11-20');
        expect(Number.isFinite(d.required), `${r.id}/${zone}`).toBe(true);
        expect(d.required, `${r.id}/${zone}`).toBeGreaterThanOrEqual(0);
        expect(d.required + (d.carSharingSpots ?? 0), `${r.id}/${zone}`).toBeLessThanOrEqual(plain.required + 4);
        if (r.maxReductionPct !== undefined && !r.capIncludesZone && !r.subsidized && !r.cap && !d.carSharingSpots) {
          const z = r.zones?.find((q) => q.id === zone)?.factor ?? 1;
          expect(d.required, `${r.id}/${zone} Deckel`).toBeGreaterThanOrEqual(Math.floor(plain.base * z * (1 - r.maxReductionPct / 100) - 1e-6));
        }
      }
      expect(() => suggestChoices(r, [{ distM: 100, perHour: { tram: 12, bus: 6, rail: 4 } }])).not.toThrow();
    }
  });

  it('bekannte Werte', () => {
    const of = (id: string, c = {}) => parkingDemand(mix, parkingRuleById(id)!, c, '2026-11-20');
    expect(of('dresden').required).toBe(80);
    expect(of('muenchen').required).toBe(100);
    expect(of('leipzig').required).toBe(64); // 30 × 0,5 + 70 × 0,7
    expect(of('land-nw').required).toBe(100);
    expect(of('land-nw', { reductions: { 'integrierte-lage': true, 'besondere-massnahmen': true } }).required).toBe(70);
    expect(of('land-sh', { reductions: { 'oepnv-oder-mobilitaetskonzept': true } }).required).toBe(30);
    expect(of('land-be').required).toBe(0);
    expect(of('frankfurt-am-main').required).toBeLessThanOrEqual(50); // Deckel § 52 Abs. 1a HBO
  });

  it('Auswahl am Standort: Gemeinde vor Land vor Planungswert', () => {
    expect(parkingRulesFor('14612000', 'SN').map((r) => r.id)).toEqual(['dresden', 'land-sn', 'plan']);
    expect(parkingRulesFor('14628110', 'SN').map((r) => r.id)).toEqual(['land-sn', 'plan']);
    expect(parkingRulesFor(null, null).map((r) => r.id)).toEqual(['plan']);
  });
});
