import { describe, expect, it } from 'vitest';
import { RulesSchemaError } from '@/core';
import rulesData from '@/data/rules.json';
import spData from '@/data/state-profiles.json';
import { loadBundledData, loadRules, loadStateProfiles } from './loader';

describe('loader', () => {
  it('loads and validates the bundled data', () => {
    const d = loadBundledData();
    expect(d.rules.meta.modes).toEqual(['standard', 'BF', 'R']);
    expect(Object.keys(d.rules.unitTemplates).sort()).toEqual(['1Zi', '2Zi', '3Zi', '4Zi', '5Zi']);
    expect(d.stateProfiles.SN['rescueWindow']?.value).toMatchObject({ minClearWidth: 0.9, minClearHeight: 1.2 });
    expect(d.stateProfiles.BY['rescueWindow']?.value).toMatchObject({ minClearWidth: 0.6, minClearHeight: 1.0 });
  });

  it('normalises missing room-spec fields (SCHACHT, FREISITZ)', () => {
    const r = loadRules(structuredClone(rulesData));
    expect(r.roomTypes.SCHACHT.maxAspect).toBeNull();
    expect(r.roomTypes.SCHACHT.habitable).toBe(false);
    expect(r.roomTypes.SCHACHT.needsShaft).toBe(false);
    expect(r.roomTypes.FREISITZ.minWidth).toBe(1.4); // minDepth
    expect(r.roomTypes.WOHNEN.habitable).toBe(true);
  });

  it('throws RulesSchemaError with the path of the first problem', () => {
    const bad = structuredClone(rulesData) as unknown as { roomTypes: { BAD: { minArea: unknown } } };
    bad.roomTypes.BAD.minArea = 'gross';
    expect(() => loadRules(bad)).toThrow(RulesSchemaError);
    try {
      loadRules(bad);
    } catch (e) {
      expect((e as RulesSchemaError).path).toBe('rules.json:roomTypes.BAD.minArea');
    }
  });

  it('rejects a missing template and a profile entry without value', () => {
    const noTpl = structuredClone(rulesData) as unknown as { unitTemplates: Record<string, unknown> };
    delete noTpl.unitTemplates['4Zi'];
    expect(() => loadRules(noTpl)).toThrow(/unitTemplates\.4Zi/);
    const sp = structuredClone(spData) as unknown as { SN: Record<string, Record<string, unknown>> };
    delete (sp.SN['rescueWindow'] as Record<string, unknown>)['value'];
    expect(() => loadStateProfiles(sp)).toThrow(/SN\.rescueWindow\.value/);
    const sp2 = structuredClone(spData) as unknown as { BY: Record<string, Record<string, unknown>> };
    (sp2.BY['rescueWindow'] as Record<string, unknown>)['verified'] = 'ja';
    expect(() => loadStateProfiles(sp2)).toThrow(RulesSchemaError);
  });
});
