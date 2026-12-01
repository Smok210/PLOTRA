import { describe, expect, it } from 'vitest';
import { parkingDemand, suggestChoices, transitMatch, type ParkingRule } from '../src/parkingDemand.js';

const units = (n: number, area = 70) => Array.from({ length: n }, () => ({ area }));

const RULE: ParkingRule = {
  id: 'test',
  scope: 'municipality',
  name: 'Teststadt',
  land: 'SN',
  source: { title: 'Stellplatzsatzung Teststadt' },
  obligation: true,
  tiers: [
    { maxUnitArea: 50, perUnit: 0.5 },
    { maxUnitArea: 100, perUnit: 1 },
    { maxUnitArea: null, perUnit: 1.5 },
  ],
  subsidized: { perUnit: 0.5 },
  zones: [
    { id: 'I', label: 'Zone I', factor: 0.5, auto: { maxDistanceM: 300, modes: ['tram', 'subway'], minPerHour: 6 } },
    { id: 'II', label: 'Zone II', factor: 0.75, auto: { maxDistanceM: 600, modes: ['tram', 'subway', 'bus'] } },
  ],
  reductions: [
    { id: 'oepnv', kind: 'publicTransport', label: 'ÖPNV', condition: '', pct: 20, byRight: true, auto: { maxDistanceM: 400 } },
    { id: 'mobil', kind: 'mobilityConcept', label: 'Mobilitätskonzept', condition: '', pctRange: [10, 30], byRight: false },
    { id: 'cs', kind: 'carSharing', label: 'Carsharing', condition: '', pct: 10, byRight: true, excludes: ['mobil'] },
  ],
  maxReductionPct: 40,
  rounding: 'ceil',
  verified: false,
};

describe('parkingDemand', () => {
  it('staffelt nach Wohnfläche und rundet nach der Regel', () => {
    const d = parkingDemand([...units(10, 45), ...units(10, 70), ...units(3, 120)], RULE);
    expect(d.base).toBeCloseTo(5 + 10 + 4.5);
    expect(d.required).toBe(20);
    expect(d.reductionPct).toBe(0);
    expect(parkingDemand(units(7, 45), { ...RULE, rounding: 'round' }).required).toBe(4); // 3,5 → 4
    expect(parkingDemand(units(7, 45), { ...RULE, rounding: 'floor' }).required).toBe(3);
    expect(parkingDemand([], RULE).required).toBe(0);
  });

  it('rundet glatte Werte nicht durch Rechenrauschen auf', () => {
    const r: ParkingRule = { ...RULE, tiers: [{ maxUnitArea: null, perUnit: 0.7 }], zones: [], reductions: [] };
    expect(parkingDemand(units(10), r).required).toBe(7);
  });

  it('Zone und Minderungen addieren sich, die Höchstgrenze deckelt die Minderungen', () => {
    const d = parkingDemand(units(100), RULE, { zone: 'II', reductions: { oepnv: true, mobil: 30 } });
    // 100 → Zone 75 → −20 % (60) → −30 % wäre 37,5, Deckel 40 % von 75 = 45
    expect(d.capped).toBe(true);
    expect(d.required).toBe(45);
    expect(d.reductionPct).toBeCloseTo(55);
    expect(d.steps.map((s) => s.kind)).toEqual(['base', 'zone', 'publicTransport', 'mobilityConcept', 'cap']);
    const incl = parkingDemand(units(100), { ...RULE, capIncludesZone: true }, { zone: 'II', reductions: { oepnv: true, mobil: 30 } });
    expect(incl.required).toBe(60); // Deckel 40 % der Grundzahl einschließlich Zone
  });

  it('multipliziert oder nimmt nur die größte Minderung, wenn die Regel das sagt', () => {
    const c = { reductions: { oepnv: true, cs: true } };
    expect(parkingDemand(units(100), { ...RULE, combine: 'multiply' }, c).required).toBe(72);
    expect(parkingDemand(units(100), { ...RULE, combine: 'max' }, c).required).toBe(80);
    expect(parkingDemand(units(100), RULE, c).required).toBe(70);
  });

  it('eine Spanne wird auf ihre Grenzen begrenzt, Ausschlüsse greifen', () => {
    expect(parkingDemand(units(100), RULE, { reductions: { mobil: 90 } }).required).toBe(70);
    expect(parkingDemand(units(100), RULE, { reductions: { mobil: true } }).required).toBe(70);
    expect(parkingDemand(units(100), RULE, { reductions: { cs: true, mobil: 30 } }).required).toBe(70); // cs und mobil schließen sich aus: die größere zählt
  });

  it('geförderte Wohnungen anteilig, nie mehr als ohne Förderung', () => {
    expect(parkingDemand(units(100), RULE, { subsidizedShare: 0.3 }).required).toBe(85);
    expect(parkingDemand(units(100, 45), { ...RULE, subsidized: { perUnit: 0.8 } }, { subsidizedShare: 1 }).required).toBe(50);
    expect(parkingDemand(units(100), { ...RULE, subsidized: { factor: 0.5 } }, { subsidizedShare: 1 }).required).toBe(50);
  });

  it('je m² Wohnfläche mit Grenzen je Wohnung, Besucherzuschlag', () => {
    const r: ParkingRule = { ...RULE, tiers: [], perArea: { m2: 100, spots: 1, minPerUnit: 0.5, maxPerUnit: 1 }, visitorShare: 0.1, zones: [], reductions: [] };
    const d = parkingDemand([{ area: 30 }, { area: 80 }, { area: 140 }], r);
    expect(d.base).toBeCloseTo((0.5 + 0.8 + 1) * 1.1);
    expect(d.required).toBe(3);
  });

  it('Carsharing-Stellplätze ersetzen notwendige Stellplätze', () => {
    const r: ParkingRule = { ...RULE, zones: [], reductions: [{ id: 'cs', kind: 'carSharing', label: 'Carsharing', condition: '', replaces: 5, maxSharePct: 20, byRight: true }] };
    const d = parkingDemand(units(100), r, { reductions: { cs: 2 } });
    expect(d.required).toBe(90);
    expect(d.carSharingSpots).toBe(2);
    expect(parkingDemand(units(100), r, { reductions: { cs: 10 } }).required).toBe(80); // höchstens 20 % der Grundzahl
    expect(parkingDemand(units(100), r).carSharingSpots).toBeUndefined();
  });

  it('Deckel aus höherrangigem Recht, befristet', () => {
    const r: ParkingRule = { ...RULE, zones: [], reductions: [], cap: { perUnit: 0.5, smallUpToUnits: 14, smallPerUnit: 0, until: '2030-12-31', label: '§ 52 Abs. 1a HBO' } };
    expect(parkingDemand(units(100), r, {}, '2026-11-20').required).toBe(50);
    expect(parkingDemand(units(14), r, {}, '2026-11-20').required).toBe(0);
    expect(parkingDemand(units(100), r, {}, '2031-01-01').required).toBe(100);
    expect(parkingDemand(units(100, 45), r, {}, '2026-11-20').steps.some((s) => s.id === 'legalCap')).toBe(false); // 50 liegt nicht über dem Deckel
  });

  it('Höchstzahl der Zone und Fahrradplätze', () => {
    const r: ParkingRule = { ...RULE, zones: [{ id: 'C', label: 'City', factor: 0.5, maxBuildFactor: 0.7 }], bike: { tiers: [{ maxUnitArea: null, perUnit: 2 }] } };
    const d = parkingDemand(units(10), r, { zone: 'C' });
    expect(d.required).toBe(5);
    expect(d.maxSpots).toBe(7);
    expect(d.bikes).toBe(20);
  });
});

describe('Standortprüfung', () => {
  const stops = [
    { name: 'Bus', distM: 150, perHour: { bus: 4 } },
    { name: 'Tram', distM: 280, perHour: { tram: 6 } },
    { name: 'S', distM: 550, perHour: { rail: 3 } },
  ];
  it('prüft Entfernung, Verkehrsmittel und Takt', () => {
    expect(transitMatch({ maxDistanceM: 300, modes: ['tram'], minPerHour: 6 }, stops)?.name).toBe('Tram');
    expect(transitMatch({ maxDistanceM: 300, modes: ['tram'], minPerHour: 8 }, stops)).toBeNull();
    expect(transitMatch({ maxDistanceM: 250, modes: ['tram'] }, stops)).toBeNull();
    expect(transitMatch({ maxDistanceM: 600, modes: ['rail'] }, stops)?.name).toBe('S');
    // Fußweg: 350 m Weg ≈ 269 m Luftlinie
    expect(transitMatch({ maxDistanceM: 350, distance: 'walk', modes: ['tram'] }, stops)).toBeNull();
    expect(transitMatch({ maxDistanceM: 400, distance: 'walk', modes: ['tram'] }, stops)?.name).toBe('Tram');
  });
  it('gestufte ÖPNV-Minderung: mehrere Bedingungen, nur die größte Stufe einer Gruppe', () => {
    const r: ParkingRule = {
      ...RULE,
      zones: [],
      maxReductionPct: undefined,
      reductions: [
        { id: 'a300', kind: 'publicTransport', label: 'Kat. I < 300 m', condition: '', pct: 30, byRight: false, group: 'oepnv', auto: [{ maxDistanceM: 300, modes: ['rail'] }, { maxDistanceM: 300, modes: ['tram'], minPerHour: 12 }] },
        { id: 'b300', kind: 'publicTransport', label: 'Kat. II < 300 m', condition: '', pct: 20, byRight: false, group: 'oepnv', auto: { maxDistanceM: 300, modes: ['tram'] } },
        { id: 'c300', kind: 'publicTransport', label: 'Kat. III < 300 m', condition: '', pct: 10, byRight: false, group: 'oepnv', auto: { maxDistanceM: 300, modes: ['bus'], minPerHour: 6 } },
      ],
    };
    const s = suggestChoices(r, stops);
    expect(s.choices.reductions).toBeUndefined(); // Ermessen: nur genannt
    expect(s.possible).toEqual(['b300']);
    expect(Object.keys(s.met)).toEqual(['b300']);
    expect(parkingDemand(units(100), r, { reductions: { a300: true, b300: true, c300: true } }).required).toBe(70);
  });
  it('schlägt die günstigste erfüllte Zone und Anspruchs-Minderungen vor', () => {
    const s = suggestChoices(RULE, stops);
    expect(s.choices.zone).toBe('I');
    expect(s.choices.reductions).toEqual({ oepnv: true });
    expect(suggestChoices(RULE, []).choices).toEqual({});
  });
});
