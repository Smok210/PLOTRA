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
  it('ÖPNV-Prüfung neuer Regeln (SH-Vollzugsbekanntmachung, Krefeld, Leverkusen)', () => {
    const sh = parkingRuleById('land-sh')!;
    const nah = [{ distM: 250, perHour: { bus: 3 } }];
    expect(suggestChoices(sh, nah).choices.reductions?.['oepnv-oder-mobilitaetskonzept']).toBe(true);
    expect(suggestChoices(sh, [{ distM: 250, perHour: { bus: 2 } }]).choices.reductions?.['oepnv-oder-mobilitaetskonzept']).toBeFalsy();
    expect(suggestChoices(sh, [{ distM: 350, perHour: { bus: 6 } }]).choices.reductions?.['oepnv-oder-mobilitaetskonzept']).toBeFalsy(); // Fußweg 350 × 1,3 > 400
    const kr = suggestChoices(parkingRuleById('krefeld')!, [{ distM: 150, perHour: { tram: 3 } }, { distM: 700, perHour: { rail: 2 } }]);
    expect(Object.keys(kr.met).sort()).toEqual(['oepnv-bus', 'oepnv-spnv']);
    const lev = suggestChoices(parkingRuleById('leverkusen')!, [{ distM: 200, perHour: { bus: 4 } }]);
    expect(Object.keys(lev.met)).toEqual(['oepnv-gut']);
    expect(suggestChoices(parkingRuleById('cottbus')!, [{ distM: 200, perHour: { tram: 4 } }]).choices.zone).toBe('III-oepnv');
    expect(suggestChoices(parkingRuleById('reutlingen')!, [{ distM: 80, perHour: { bus: 6 } }]).choices.zone).toBe('bus-100');
    expect(parkingDemand(mix, parkingRuleById('cottbus')!, {}, '2026-12-17').required).toBe(100); // Deckel 1 je Wohnung
    // Krefeld: Zone, ÖPNV und Maßnahmen zusammen höchstens 50 %
    const k = parkingDemand(mix, parkingRuleById('krefeld')!, { zone: 'zone-I', reductions: { 'oepnv-bus': true, 'oepnv-spnv': true, massnahmen: 45 } }, '2026-12-17');
    expect(k.required).toBe(Math.round(parkingDemand(mix, parkingRuleById('krefeld')!, {}, '2026-12-17').required * 0.5));
  });
});
