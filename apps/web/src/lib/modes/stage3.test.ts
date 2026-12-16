// Arbeitsmodi Stufe 3 (Dok. 61 §5.2/5.3/5.5): Schrittleiste, Tasten, Generator-Voreinstellung, Generator-Ziele (Server + Migration),
// Übersicht in Auswerten, Assistent
import { describe, expect, it } from 'vitest';
import { MODE_PRESETS, WORK_MODES } from './presets';
import { ALL_STEPS, barStepFor, foldedUnder, keyForStep, keyOrder, offBarSteps, isStepKey, stepAfterKey, stepForKey, stepLayout, stepName } from './stepBar';
import { programPresence } from '../program/presence.svelte';
import {
  DENSITY_SCENARIOS,
  MIX_PROPOSALS,
  applyDensity,
  generatorDefaults,
  legacyToMigrate,
  matchingDensity,
  matchingMixProposal,
  mixProposalForProfile,
  parseGeneratorTargets,
  restoreGeneratorInputs,
  savedZoneInputs
} from './generatorPresets';
import { densityFigures } from './density';
import { DEFAULT_GENERATION_INPUTS } from '../far';

describe('step bar per work mode', () => {
  it('development: four steps, floor plans folded under massing', () => {
    expect(stepLayout('development').bar).toEqual(['site', 'location', 'design', 'review']);
    expect(foldedUnder('development', 'design')).toEqual(['plans']);
    expect(barStepFor('development', 'plans')).toBe('design');
    expect(barStepFor('development', 'review')).toBe('review');
  });
  it('design: all five steps as before', () => {
    expect(stepLayout('design').bar).toEqual([...ALL_STEPS]);
    expect(offBarSteps('design')).toEqual([]);
    expect(barStepFor('design', 'plans')).toBe('plans');
  });
  it('urban: area · location · built form · review, floor plans hidden (menu)', () => {
    const l = stepLayout('urban');
    expect(l.bar).toEqual(['site', 'location', 'design', 'review']);
    expect(l.hidden).toEqual(['plans']);
    expect(foldedUnder('urban', 'design')).toEqual([]);
    expect(stepName('site', 'urban')).toBe('Study area');
    expect(stepName('design', 'urban')).toBe('Built form');
    expect(stepName('design', 'review')).toBe('Proposal');
    expect(stepLayout('review').hidden).toEqual(['plans']);
    expect(barStepFor('review', 'plans')).toBe('design');
    expect(stepName('site', 'design')).toBe('Site');
    // ein ausgeblendeter aktiver Schritt lässt seinen Elternschritt leuchten
    expect(barStepFor('urban', 'plans')).toBe('design');
  });
  it('every step stays reachable in every mode (bar, folded or hidden)', () => {
    for (const m of WORK_MODES) {
      for (const s of ALL_STEPS) expect(barStepFor(m, s), `${m}/${s}`).not.toBeNull();
      expect(new Set(keyOrder(m))).toEqual(new Set(ALL_STEPS));
    }
  });
  it('unknown mode falls back to the default (development)', () => {
    expect(stepLayout(undefined).bar).toEqual(stepLayout('development').bar);
  });
});

describe('room programme step (Dok. 121 N4)', () => {
  it('only with a programme: before massing, key 6 added, back to five without', () => {
    programPresence.on = true;
    try {
      expect(stepLayout('design').bar).toEqual(['site', 'location', 'program', 'design', 'plans', 'review']);
      expect(stepLayout('urban').bar).toEqual(['site', 'location', 'program', 'design', 'review']);
      expect(stepForKey('design', '3')).toBe('program');
      expect(stepForKey('design', '6')).toBe('review');
      expect(isStepKey({ key: '6' })).toBe(true);
    } finally {
      programPresence.on = false;
    }
    expect(stepLayout('design').bar).toEqual([...ALL_STEPS]);
    expect(isStepKey({ key: '6' })).toBe(false);
  });
});

describe('keyboard shortcuts 1–5', () => {
  it('design keeps 1–5 = site, location, massing, floor plans, review', () => {
    expect(['1', '2', '3', '4', '5'].map((k) => stepForKey('design', k))).toEqual(['site', 'location', 'design', 'plans', 'review']);
  });
  it('development/urban: 1–4 follow the visible bar, 5 opens the floor plans', () => {
    for (const m of ['development', 'urban'] as const) {
      expect(['1', '2', '3', '4', '5'].map((k) => stepForKey(m, k))).toEqual(['site', 'location', 'design', 'review', 'plans']);
      expect(keyForStep(m, 'review')).toBe('4');
      expect(keyForStep(m, 'plans')).toBe('5');
    }
  });
  it('other keys map to nothing', () => {
    expect(stepForKey('design', '6')).toBeNull();
    expect(stepForKey('design', '0')).toBeNull();
    expect(stepForKey('design', 'a')).toBeNull();
  });
});

describe('generator presets per mode', () => {
  it('each mode names its preset', () => {
    expect(MODE_PRESETS.development.generator).toBe('yield');
    expect(MODE_PRESETS.design.generator).toBe('typology');
    expect(MODE_PRESETS.urban.generator).toBe('density');
  });
  it('design = today’s defaults', () => {
    expect(generatorDefaults('design').inputs).toEqual(DEFAULT_GENERATION_INPUTS);
  });
  it('development: highest yield within limits, mix proposal after the suitability profile', () => {
    const { inputs } = generatorDefaults('development', { profile: 'family' });
    expect(inputs.setbackRules?.enabled).toBe(true);
    expect(inputs.stayBelowHighRise).toBe(true);
    expect(inputs.heightAccent).toBe(0);
    expect(matchingMixProposal(inputs)).toBe('family');
    expect(matchingMixProposal(generatorDefaults('development', { profile: 'senior' }).inputs)).toBe('compact');
    expect(matchingMixProposal(generatorDefaults('development').inputs)).toBe('balanced');
    expect(mixProposalForProfile('office')).toBe('balanced');
  });
  it('three mix proposals add up to 100 %', () => {
    for (const d of Object.values(MIX_PROPOSALS)) expect(d.reduce((s, e) => s + e.percentage, 0)).toBe(100);
  });
  it('urban: medium density scenario, low < medium < high', () => {
    const { inputs } = generatorDefaults('urban');
    expect(matchingDensity(inputs)).toBe('medium');
    expect(inputs.targetFloorAreaRatio).toBe(DENSITY_SCENARIOS.medium.far);
    expect(DENSITY_SCENARIOS.low.far).toBeLessThan(DENSITY_SCENARIOS.medium.far);
    expect(DENSITY_SCENARIOS.medium.far).toBeLessThan(DENSITY_SCENARIOS.high.far);
    expect(matchingDensity(applyDensity(inputs, 'high'))).toBe('high');
  });
});

describe('generator targets: server first, legacy browser value once, then mode default', () => {
  const server = parseGeneratorTargets({ zones: { z1: { inputs: { targetFloorAreaRatio: 1.8 }, preset: 'density:low' } } });
  const legacy = [
    { parcelId: 'z1', evaluationId: 'e1', inputs: { targetFloorAreaRatio: 9 } },
    { parcelId: 'z2', evaluationId: 'e1', inputs: { targetFloorAreaRatio: 2.2 } },
    { parcelId: 'z3', evaluationId: 'other', inputs: { targetFloorAreaRatio: 4 } },
    { parcelId: 'z4', inputs: { targetFloorAreaRatio: 1.1 } }
  ];
  it('stored server targets win and are not overlaid by the mode preset', () => {
    const r = restoreGeneratorInputs('z1', { server, legacy, mode: 'urban' });
    expect(r.source).toBe('server');
    expect(r.inputs.targetFloorAreaRatio).toBe(1.8);
    // fehlende Felder: heutige Grundwerte, nicht die Modus-Voreinstellung
    expect(r.inputs.averageNumberOfFloorsMin).toBe(DEFAULT_GENERATION_INPUTS.averageNumberOfFloorsMin);
    expect(r.inputs.setbackRules).toEqual(DEFAULT_GENERATION_INPUTS.setbackRules);
  });
  it('legacy browser value when the server has none', () => {
    const r = restoreGeneratorInputs('z2', { server, legacy, mode: 'urban' });
    expect(r.source).toBe('legacy');
    expect(r.inputs.targetFloorAreaRatio).toBe(2.2);
  });
  it('new zone → mode preset', () => {
    const r = restoreGeneratorInputs('new', { server, legacy, mode: 'urban' });
    expect(r.source).toBe('mode');
    expect(matchingDensity(r.inputs)).toBe('medium');
  });
  it('migration takes legacy entries of this scenario (or without scenario) that the server lacks', () => {
    const todo = legacyToMigrate(server, legacy, 'e1', ['z1', 'z2', 'z3', 'z4']);
    expect(Object.keys(todo).sort()).toEqual(['z2', 'z4']);
    expect(todo.z2.inputs.targetFloorAreaRatio).toBe(2.2);
    // Zonen anderer Varianten nicht
    expect(legacyToMigrate(null, legacy, 'e1', ['z5'])).toEqual({});
  });
  it('savedZoneInputs: the server wins; legacy only while the server has no targets, only this scenario', () => {
    const list = savedZoneInputs(server, legacy, 'e1');
    expect(list.find((e) => e.parcelId === 'z1')?.inputs?.targetFloorAreaRatio).toBe(1.8);
    expect(list.filter((e) => e.parcelId === 'z1')).toHaveLength(1);
    expect(list.find((e) => e.parcelId === 'z2')).toBeUndefined();
    const fallback = savedZoneInputs(null, legacy, 'e1');
    expect(fallback.find((e) => e.parcelId === 'z2')?.inputs?.targetFloorAreaRatio).toBe(2.2);
    expect(fallback.every((e) => legacy.find((l) => l.parcelId === e.parcelId && (!l.evaluationId || l.evaluationId === 'e1')))).toBe(true);
  });
  it('parse ignores broken data', () => {
    expect(parseGeneratorTargets(null)).toBeNull();
    expect(parseGeneratorTargets({ zones: [] })).toBeNull();
    expect(parseGeneratorTargets({ zones: { a: { inputs: 3 }, b: { inputs: {} } } })).toEqual({ zones: { b: { inputs: {} } } });
  });
});

describe('review overview per mode', () => {
  it('development and urban open with an overview, design with the key figures', () => {
    expect(MODE_PRESETS.development.review).toEqual(['suitability', 'yield', 'market']);
    expect(MODE_PRESETS.urban.review).toEqual(['density', 'ratios', 'openSpace', 'transit', 'noise']);
    expect(MODE_PRESETS.design.review).toEqual([]);
  });
  it('density figures: homes and residents per ha, open share, living area', () => {
    const d = densityFigures({
      areas: { siteArea: 5000, footprintArea: 1500, averageUnitSize: 70, grossFloorArea: 0, grossInternalArea: 0, netInternalArea: 0, parkArea: 0, roadArea: 0, parkingArea: 0 },
      quantities: { numberOfUnits: 50, unitsByType: { '2-bed': 50 }, numberOfStaircases: 0, numberOfParkingSpots: 0, numberOfBuildings: 2, averageFloors: 5 }
    });
    expect(d.areaHa).toBe(0.5);
    expect(d.unitsPerHa).toBe(100);
    expect(d.residentsPerHa).toBeCloseTo(240);
    expect(d.openShare).toBeCloseTo(0.7);
    expect(d.livingArea).toBe(3500);
  });
  it('without a site no density', () => {
    const d = densityFigures({ areas: { averageUnitSize: 0, grossFloorArea: 0, grossInternalArea: 0, netInternalArea: 0, footprintArea: 0, parkArea: 0, roadArea: 0, parkingArea: 0 }, quantities: { numberOfUnits: 0, unitsByType: {}, numberOfStaircases: 0, numberOfParkingSpots: 0, numberOfBuildings: 0, averageFloors: 0 } });
    expect(d.unitsPerHa).toBeNull();
  });
});

describe('assistant per mode', () => {
  it('greeting and three suggestions per mode (§5.5 examples)', () => {
    for (const m of WORK_MODES) {
      expect(MODE_PRESETS[m].assistant.greeting().length).toBeGreaterThan(10);
      expect(MODE_PRESETS[m].assistant.prompts()).toHaveLength(3);
    }
    expect(MODE_PRESETS.development.assistant.prompts()[0]).toMatch(/three sites/);
    expect(MODE_PRESETS.design.assistant.prompts()[0]).toMatch(/two-room/);
    expect(MODE_PRESETS.urban.assistant.prompts()[0]).toMatch(/120 homes per hectare/);
  });
});

describe('step keys (consolidation)', () => {
  it('urban: 5 opens floor plans under „Bebauung“, 4 right after goes to review and lights it', () => {
    const s5 = stepAfterKey('urban', '5');
    expect(s5).toBe('plans');
    expect(barStepFor('urban', s5!)).toBe('design');
    const s4 = stepAfterKey('urban', '4');
    expect(s4).toBe('review');
    expect(barStepFor('urban', s4!)).toBe('review');
  });
  it('a key the plan editor consumed (dimension input) does not switch steps', () => {
    expect(stepAfterKey('urban', '4', { consumed: true })).toBeNull();
  });
  it('only plain digits 1–5 are step keys', () => {
    expect(isStepKey({ key: '4' })).toBe(true);
    expect(isStepKey({ key: '4', metaKey: true })).toBe(false);
    expect(isStepKey({ key: '6' })).toBe(false);
    expect(isStepKey({ key: '0' })).toBe(false);
  });
});
