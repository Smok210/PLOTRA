import { describe, expect, it } from 'vitest';
import type { PlotraObject } from '../types';
import { schemeDesign, withSchemeDesign } from './facadeScheme';

const b = (id: string, design?: unknown): PlotraObject => ({ id, type: 'building', properties: design ? { facadeDesign: design } : {} }) as unknown as PlotraObject;
const zone = { id: 'z', type: 'zone', properties: {} } as unknown as PlotraObject;
const brick = { style: 'brick', scopes: { base: { wall: 'concrete' } } };

describe('Erscheinungsbild des Entwurfs (Dok. 76 §18)', () => {
  it('gemeinsame Gestaltung nur, wenn alle Gebäude dieselbe tragen', () => {
    expect(schemeDesign([zone, b('a', brick), b('c', structuredClone(brick))])).toEqual(brick);
    expect(schemeDesign([zone, b('a', brick), b('c')])).toBeNull();
    expect(schemeDesign([b('a', brick), b('c', { style: 'render' })])).toBeNull();
    expect(schemeDesign([zone])).toBeNull();
    expect(schemeDesign([])).toBeNull();
  });

  it('neu erzeugte Gebäude übernehmen sie; vorhandene und bereits gestaltete bleiben', () => {
    const next = withSchemeDesign([zone, b('alt'), b('neu'), b('eigen', { style: 'timber' })], new Set(['neu', 'eigen']), brick);
    const d = (id: string) => (next.find((o) => o.id === id)!.properties as Record<string, unknown>).facadeDesign;
    expect(d('neu')).toEqual(brick);
    expect(d('neu')).not.toBe(brick);
    expect(d('alt')).toBeUndefined();
    expect(d('eigen')).toEqual({ style: 'timber' });
    const same = [zone, b('neu')];
    expect(withSchemeDesign(same, new Set(['neu']), null)).toBe(same);
  });
});
