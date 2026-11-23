/**
 * Dok. 78 G1/G3: Hochhaus-Vorschau. Seit G3 ist Weg B gebaut (Hochhauskern am Mittelgang) und Voreinstellung; die Vorschau mit
 * den heutigen Kernen gilt nur noch für einen gewünschten, nicht gebauten Weg (z. B. A, offener Gang = Paket G4).
 */
import { describe, expect, it } from 'vitest';
import type { WorkerInitData } from '@/model';
import { generateSync } from '@/gen/pipeline';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

function input(storeys: number, options: Record<string, unknown> = {}) {
  const base = makeGenInput('G1-Z2-25x13', 'SN');
  return { ...base, effort: 'fast', nVariants: 3, building: { ...base.building, storeys, topFloorFFL: undefined }, options: { ...base.options, ...options } } as typeof base;
}

describe('Dok. 78 G1: Hochhaus-Vorschau', () => {
  it('Weg A gewünscht, ohne Vorschau: kein Grundriss, Grund nennt die Stufe', () => {
    const r = generateSync(input(9, { fireRoute: 'A' }), INIT);
    expect(r.variants).toHaveLength(0);
    expect(r.precheck.fatal.find((f) => f.ruleId === 'LBO-HOCHHAUS')!.message_de).toContain('Stufe über 22 bis 30 m');
  });

  it('Voreinstellung: Weg B mit Hochhauskern; Zweispänner im Hochhaus gesperrt', () => {
    const r = generateSync(input(9), INIT);
    expect(r.precheck.ok).toBe(true);
    expect(r.precheck.hochhaus?.route).toBe('B');
    expect(r.precheck.hochhaus?.built).toBe(true);
    expect(r.variants.every((v) => v.floor.cores.every((c) => !!c.placement.baustein.hochhaus))).toBe(true);
  }, 400_000);

  it('Weg A mit Vorschau: Grundrisse mit den heutigen Kernen, Hochhausregeln gemeldet', () => {
    const r = generateSync(input(9, { highRisePreview: true, fireRoute: 'A' }), INIT);
    expect(r.precheck.ok).toBe(true);
    expect(r.variants.length, JSON.stringify(r.rejections.slice(0, 5))).toBeGreaterThan(0);
    const v = r.variants[0]!;
    const all = [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable];
    const ids = new Set(all.map((f) => f.ruleId));
    expect(ids.has('HH-STUFE')).toBe(true);
    expect(ids.has('HH-WEG-ZULAESSIG')).toBe(true);
    expect(ids.has('HH-STR-LAGE')).toBe(true); // Weg A
    expect(ids.has('HH-VORRAUM')).toBe(false); // nur Weg B, D
    expect(v.report.notCheckable.some((f) => f.ruleId === 'HH-FWA')).toBe(true);
    expect(v.report.hard.filter((f) => f.ruleId.startsWith('HH-'))).toHaveLength(0);
  }, 400_000);
});
