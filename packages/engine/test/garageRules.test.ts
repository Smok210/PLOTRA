import { describe, expect, it } from 'vitest';
import { checkGarage, GARAGE_RULES, garageRuleOf, minAisleByRule, RAMP_SECTIONS, rampSectionOf, spotSpec } from '../src/garageRules.js';
import { fitSpotWidths, garageSizeProps } from '../src/garage.js';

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
  it('Maßstufen (Dok. 116): Mindestmaß nach Land, Empfehlung, Komfort, eigene Maße', () => {
    // Muster: 2,30 / 2,40 / 2,50 m, Gasse zur freien Breite 6,50 m
    expect(spotSpec('SN', 'min')).toMatchObject({ free: 2.3, oneSide: 2.4, bothSides: 2.5, accessible: 3.5, depth: 5, aisle: 6.5, obstacleDistance: 0.1 });
    // NW breiter, Bayern breitere Gassen
    expect(spotSpec('NW', 'min')).toMatchObject({ free: 2.45, oneSide: 2.55, bothSides: 2.65, aisle: 6.25 });
    expect(spotSpec('BY', 'standard')).toMatchObject({ free: 2.5, oneSide: 2.6, bothSides: 2.7, aisle: 6 });
    // Empfehlung: 2,50 × 5,00, Gasse ≥ 6,00 (Muster nur 5,50), an Wand je Seite 0,10 m mehr
    expect(spotSpec(null, 'standard')).toMatchObject({ free: 2.5, oneSide: 2.6, bothSides: 2.7, depth: 5, aisle: 6, fallback: true });
    expect(spotSpec('BW', 'comfort')).toMatchObject({ free: 2.7, oneSide: 2.85, bothSides: 2.9, depth: 5.2, aisle: 6.5 });
    // eigene Maße: nie unter dem Land; an der Wand das Maß des Landes, mindestens die eingegebene Breite
    expect(spotSpec('SN', 'custom', { spotWidth: 2.3, spotDepth: 5, aisleWidth: 5 })).toMatchObject({ free: 2.3, oneSide: 2.4, bothSides: 2.5, aisle: 6.5 });
    expect(spotSpec('SN', 'custom', { spotWidth: 2.5, aisleWidth: 7.5 })).toMatchObject({ oneSide: 2.5, bothSides: 2.5, aisle: 7.5 });
    // BW: eigene Zeilen 75° und bis 30°
    expect(minAisleByRule(garageRuleOf('BW').geometry, 2.5, 75)).toBe(5);
    expect(minAisleByRule(garageRuleOf('BW').geometry, 2.3, 30)).toBe(3);
    // Parken-Eigenschaften → Garage: leer = Empfehlung
    expect(garageSizeProps({ spotWidth: 2.5, spotDepth: 5, aisleWidth: 7.5, garage: { land: 'SN' } })).toMatchObject({ spotWidth: 2.5, aisleWidth: 6, sizeLevel: 'standard', edgeWidths: { one: 2.6, both: 2.7, gap: 0.1 } });
    expect(garageSizeProps({ spotWidth: 2.5, aisleWidth: 7.5, garage: { sizeLevel: 'custom' } })).toMatchObject({ spotWidth: 2.5, aisleWidth: 7.5 });
  });
  it('Breite nach Lage: Platz an der Wand wächst bis an die Wand oder entfällt', () => {
    const P = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }];
    const sp = (x: number, w: number) => [{ x, y: 5 }, { x: x + w, y: 5 }, { x: x + w, y: 10 }, { x, y: 10 }];
    const edge = { one: 2.6, both: 2.7, gap: 0.1 };
    // 2,50 m frei mitten im Raum: bleibt
    expect(fitSpotWidths([sp(5, 2.5)], P, [], edge)).toEqual([sp(5, 2.5)]);
    // 0,05 m vor der Wand: zu schmal auch mit Spalt (2,55 < 2,60) → entfällt
    const o = { widened: 0, dropped: 0 };
    expect(fitSpotWidths([sp(0.05, 2.5)], P, [], edge, o)).toEqual([]);
    expect(o.dropped).toBe(1);
    // 2,58 m breit, 0,04 m vor der Wand: wächst bis an die Wand (2,62 m)
    const r = fitSpotWidths([sp(0.04, 2.58)], P, [], edge)[0]!;
    expect(r[0]!.x).toBeCloseTo(0, 6);
    expect(r[1]!.x - r[0]!.x).toBeCloseTo(2.62, 6);
    // 0,15 m vor der Wand: frei
    expect(fitSpotWidths([sp(0.15, 2.5)], P, [], edge)).toHaveLength(1);
    // zwischen Wand und Kern (beidseitig): 2,70 m nötig
    const core = [{ x: 2.65, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 2.65, y: 10 }];
    expect(fitSpotWidths([sp(0, 2.65)], P, [core], edge)).toEqual([]);
    expect(fitSpotWidths([sp(0, 2.65)], P, [], edge)).toHaveLength(1);
  });
});
