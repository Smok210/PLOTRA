import { describe, expect, it } from 'vitest';
import { checkGarage, GARAGE_RULES, garageRuleOf, minAisleByRule, RAMP_SECTIONS, rampSectionOf } from '../src/garageRules.js';

describe('Garagenverordnungen', () => {
  it('alle 16 Länder und das Muster sind eingetragen', () => {
    expect(Object.keys(GARAGE_RULES).sort()).toEqual(['BB', 'BE', 'BW', 'BY', 'HB', 'HE', 'HH', 'MBO', 'MV', 'NI', 'NW', 'RP', 'SH', 'SL', 'SN', 'ST', 'TH']);
  });
  it('Fahrgasse nach Stellplatzbreite, interpoliert', () => {
    const sn = garageRuleOf('SN').geometry;
    expect(minAisleByRule(sn, 2.5)).toBe(5.5);
    expect(minAisleByRule(sn, 2.3)).toBe(6.5);
    expect(minAisleByRule(sn, 2.45)).toBe(5.75);
    expect(minAisleByRule(sn, 2.7)).toBe(5.5);
    expect(minAisleByRule(garageRuleOf('BY').geometry, 2.5)).toBe(6);
    expect(minAisleByRule(garageRuleOf('BY').geometry, 2.5, 60)).toBe(4);
    expect(minAisleByRule(garageRuleOf('NW').geometry, 2.5)).toBe(6);
    expect(minAisleByRule(sn, 2.5, 45)).toBe(3);
  });
  it('Berlin ohne eigenes Maßwerk fällt auf das Muster zurück', () => {
    const be = garageRuleOf('BE');
    expect(be.fallback).toBe(true);
    expect(be.geometry.spotLength).toBe(5);
    expect(garageRuleOf(null).fallback).toBe(true);
  });
  it('meldet Unterschreitungen', () => {
    const by = garageRuleOf('BY');
    expect(checkGarage(by.geometry, { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 })).toEqual([]);
    expect(checkGarage(by.geometry, { spotWidth: 2.5, spotDepth: 5, aisleWidth: 5.5 }).map((f) => f.id)).toEqual(['aisleWidth']);
    expect(checkGarage(garageRuleOf('SN').geometry, { spotWidth: 2.5, spotDepth: 5, aisleWidth: 5.5 })).toEqual([]);
    expect(checkGarage(garageRuleOf('NW').geometry, { spotWidth: 2.3, spotDepth: 4.8, aisleWidth: 6.5, rampSlopePct: 16, levelAreaM2: 3000 }).map((f) => f.id)).toEqual(['spotLength', 'spotWidth', 'rampSlope', 'section']);
  });
  it('Rampenquerschnitt je Land und Garagenklasse (Fahrbahnen, Gehweg, Borde; geprüfte Länder mit Fundstelle)', () => {
    // Mittelgarage: Fahrbahn 2,75 m; Großgarage (> 1.000 m²): dazu Gehweg 0,80 m; getrennte Fahrbahnen nur gemeldet
    expect(rampSectionOf('BY', 800)).toMatchObject({ cls: 'mittel', walkway: 0, width: 2.75, separateLanes: false, fallback: false });
    expect(rampSectionOf('BY', 2800)).toMatchObject({ cls: 'gross', walkway: 0.8, curb: 0, width: 3.55, separateLanes: true });
    for (const land of ['MBO', 'BY', 'HH', 'NW', 'SN', 'BB']) {
      const r = RAMP_SECTIONS[land]!;
      expect(r.verified).toBe(true);
      expect([r.lane, r.laneCurved, r.walkwayLarge, r.curb]).toEqual([2.75, 3.5, 0.8, 0]);
      expect(r.refs).toMatch(/§/);
    }
    expect(RAMP_SECTIONS.NW!.refs).toContain('§ 123');
    // ohne geprüften Eintrag (Berlin, unbekannt): Muster-Garagenverordnung
    expect(rampSectionOf('BE', 2800)).toMatchObject({ width: 3.55, fallback: true });
    expect(rampSectionOf(null, 50)).toMatchObject({ cls: 'klein', width: 2.75, fallback: true });
  });
});
