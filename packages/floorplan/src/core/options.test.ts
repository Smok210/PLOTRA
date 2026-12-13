import { describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_OPTIONS, type ProjectOptionsInput } from '@/model';
import { defaultProjectOptions, resolveProjectOptions } from './options';

describe('resolveProjectOptions (RFC 011)', () => {
  it('absent input yields the office defaults', () => {
    const o = resolveProjectOptions(undefined);
    expect(o).toEqual({
      storage: { enabled: true, targetM2: 5, cellarM2: 0, countNiches: true, hwr: 'auto' },
      avoidPassThrough: true,
      kitchenMode: 'auto',
      dataPatternsPreview: false,
      templateVariants: 'vorlagen',
      mixStrict: false,
      referenceMode: true,
      strategies: 'aus',
      liftFromStoreys: 4,
      allThrough: false,
      freisitz: 'auto',
      secondEscape: 'leiter',
      galleryAttitude: 'neutral',
    });
    expect(o).toEqual(resolveProjectOptions({}));
    // RFC 024: invalid values fall back to the defaults
    expect(resolveProjectOptions({ secondEscape: 'baulich', galleryAttitude: 'gewinn' })).toMatchObject({ secondEscape: 'baulich', galleryAttitude: 'gewinn' });
    expect(resolveProjectOptions({ secondEscape: 'x', galleryAttitude: 'y' } as unknown as ProjectOptionsInput)).toMatchObject({ secondEscape: 'leiter', galleryAttitude: 'neutral' });
    // RFC 012: data-pattern preview only with an explicit boolean
    expect(resolveProjectOptions({ dataPatternsPreview: true }).dataPatternsPreview).toBe(true);
    expect(resolveProjectOptions({ dataPatternsPreview: 'ja' } as unknown as ProjectOptionsInput).dataPatternsPreview).toBe(false);
    expect(o.storage).not.toBe(DEFAULT_PROJECT_OPTIONS.storage);
  });

  it('RFC 014: mixStrict and referenceMode only as explicit booleans', () => {
    expect(resolveProjectOptions({ mixStrict: true }).mixStrict).toBe(true);
    expect(resolveProjectOptions({ referenceMode: false }).referenceMode).toBe(false);
    expect(resolveProjectOptions({ mixStrict: 'ja', referenceMode: 0 } as unknown as ProjectOptionsInput)).toMatchObject({ mixStrict: false, referenceMode: true });
  });

  it('Nutzer 03.11.2026: allThrough („Alle Wohnungen durchgesteckt“) is a boolean, default off', () => {
    expect(resolveProjectOptions({ allThrough: true }).allThrough).toBe(true);
    expect(resolveProjectOptions({ allThrough: 'ja' } as unknown as ProjectOptionsInput).allThrough).toBe(false);
  });

  it('RFC 017 (E3): liftFromStoreys is an integer ≥ 1 or null (= nur Gesetz)', () => {
    expect(resolveProjectOptions({ liftFromStoreys: 6 }).liftFromStoreys).toBe(6);
    expect(resolveProjectOptions({ liftFromStoreys: null }).liftFromStoreys).toBeNull();
    for (const bad of [0, -2, 3.5, '4', Number.NaN]) {
      expect(resolveProjectOptions({ liftFromStoreys: bad } as unknown as ProjectOptionsInput).liftFromStoreys).toBe(4);
    }
  });

  it('RFC 015: strategies only with a known mode', () => {
    expect(resolveProjectOptions({ strategies: 'standard' }).strategies).toBe('standard');
    expect(resolveProjectOptions({ strategies: 'sonderloesungen' }).strategies).toBe('sonderloesungen');
    expect(resolveProjectOptions({ strategies: 'an' } as unknown as ProjectOptionsInput).strategies).toBe('aus');
  });

  it('RFC 013: template variants only with a known mode', () => {
    expect(resolveProjectOptions({ templateVariants: 'vorlagen' }).templateVariants).toBe('vorlagen');
    expect(resolveProjectOptions({ templateVariants: 'sonderloesungen' }).templateVariants).toBe('sonderloesungen');
    expect(resolveProjectOptions({ templateVariants: 'alle' } as unknown as ProjectOptionsInput).templateVariants).toBe('vorlagen'); // unknown ⇒ default (RFC 014 WP-E4)
    expect(resolveProjectOptions({ templateVariants: true } as unknown as ProjectOptionsInput).templateVariants).toBe('vorlagen'); // unknown ⇒ default (RFC 014 WP-E4)
  });

  it('merges partial input field by field', () => {
    const o = resolveProjectOptions({ storage: { cellarM2: 4, enabled: false }, kitchenMode: 'geschlossen' });
    expect(o.storage).toEqual({ enabled: false, targetM2: 5, cellarM2: 4, countNiches: true, hwr: 'auto' });
    expect(o.kitchenMode).toBe('geschlossen');
    expect(o.avoidPassThrough).toBe(true);
    expect(resolveProjectOptions({ avoidPassThrough: false }).avoidPassThrough).toBe(false);
  });

  it('falls back to defaults for invalid values (old or hand-edited UI state)', () => {
    const bad = { storage: { targetM2: -1, cellarM2: Number.NaN, hwr: 'immer' }, kitchenMode: 'offen' } as unknown as ProjectOptionsInput;
    const o = resolveProjectOptions(bad);
    expect(o.storage.targetM2).toBe(5);
    expect(o.storage.cellarM2).toBe(0);
    expect(o.storage.hwr).toBe('auto');
    expect(o.kitchenMode).toBe('auto');
  });

  it('defaultProjectOptions returns independent copies', () => {
    const a = defaultProjectOptions();
    a.storage.targetM2 = 6;
    expect(defaultProjectOptions().storage.targetM2).toBe(5);
  });
});

describe('RFC 019: group weights (presets and own setting)', () => {
  it('presets set their weights, an own setting is relative and normalised to Σ = 1', async () => {
    const { groupWeights, GROUP_WEIGHTS, SCORE_GROUP_IDS } = await import('./index');
    const sum = (w: Record<string, number>) => SCORE_GROUP_IDS.reduce((a, g) => a + w[g]!, 0);
    expect(groupWeights('Default')).toEqual(GROUP_WEIGHTS);
    // RFC 020: four priorities
    const wirt = groupWeights('Wirtschaftlich');
    expect(wirt.wirtschaft).toBeCloseTo(0.5, 9);
    expect(sum(wirt)).toBeCloseTo(1, 9);
    expect(groupWeights('Wohnqualitaet').licht).toBeCloseTo(0.25, 9);
    expect(groupWeights('GefoerdertDE').programm).toBeCloseTo(0.3, 9);
    // all six sliders (0..100): relative values
    const own = groupWeights('Default', { wirtschaft: 100, verkehr: 100, licht: 0, nutzung: 0, technik: 0, programm: 0 });
    expect(own.wirtschaft).toBeCloseTo(0.5, 9);
    expect(own.licht).toBe(0);
    // one group fixed: the others keep their ratio
    const one = groupWeights('Default', { wirtschaft: 0.5 });
    expect(one.wirtschaft).toBeCloseTo(0.5, 9);
    expect(one.verkehr / one.licht).toBeCloseTo(GROUP_WEIGHTS.verkehr / GROUP_WEIGHTS.licht, 9);
    expect(sum(one)).toBeCloseTo(1, 9);
  });

  it('freisitzShare: only one half is kept, one quarter is the rule (hashes stable)', () => {
    expect(resolveProjectOptions({ freisitzShare: 0.5 }).freisitzShare).toBe(0.5);
    expect(resolveProjectOptions({ freisitzShare: 0.25 }).freisitzShare).toBeUndefined();
    expect(resolveProjectOptions({ freisitzShare: 0.8 }).freisitzShare).toBeUndefined();
    expect(resolveProjectOptions({}).freisitzShare).toBeUndefined();
  });
});
