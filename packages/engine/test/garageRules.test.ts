import { describe, expect, it } from 'vitest';
import { checkGarage, GARAGE_RULES, garageRuleOf, minAisleByRule } from '../src/garageRules.js';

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
});
