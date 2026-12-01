import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACADE_MATS, resolveDesign } from './facadeDesign';
import { MASK_COLOURS, MASK_MATERIALS, maskLegend, maskPreference } from './renderMask';

describe('Materialkarte fürs KI-Rendering (Dok. 76 §15)', () => {
  it('Farben und Materialien stimmen mit dem Server überein (apps/api renderPrompts.ts)', () => {
    const api = readFileSync(fileURLToPath(new URL('../../../../api/src/lib/renderPrompts.ts', import.meta.url)), 'utf8');
    const colours = [...api.slice(api.indexOf('export const MASK_COLOURS'), api.indexOf('export const MASK_MATERIALS')).matchAll(/'(#[0-9a-f]{6})'/g)].map((m) => m[1]);
    expect(colours).toEqual([...MASK_COLOURS]);
    const block = api.slice(api.indexOf('export const MASK_MATERIALS = {'), api.indexOf('export const MASK_MATERIAL_IDS'));
    const server = [...block.matchAll(/^\s+([a-z_]+): '([^']+)',$/gm)].map((m) => [m[1], m[2]]);
    expect(server.map((x) => x[0])).toEqual([...MASK_MATERIALS]);
    // dieselbe Beschreibung wie in der Fassadengestaltung
    for (const [id, text] of server) expect([id, FACADE_MATS.find((m) => m.id === id)?.prompt]).toEqual([id, text]);
  });

  it('Wunschreihenfolge: Wandmaterialien der Gestaltung zuerst, dann Gliederung und Dach', () => {
    const d = resolveDesign({ style: 'brick', scopes: { base: { wall: 'concrete' }, court: { wall: 'timber' } }, trims: { band: { mat: 'stone', size: 0.25, out: 0.03 } } });
    const pref = maskPreference([d]);
    expect(pref.slice(0, 5)).toEqual(['brick_red', 'concrete', 'timber', 'stone', 'roof_green']);
    expect(new Set(pref)).toEqual(new Set(MASK_MATERIALS));
    // Glas, Rahmen und Geländer stehen nie in der Karte
    expect(pref.some((m) => ['glass', 'frame', 'rail', 'railGlass', 'sill', 'slab', 'recess'].includes(m))).toBe(false);
  });

  it('Legende: nur vorhandene Materialien, höchstens so viele wie Kartenfarben', () => {
    const pref = maskPreference([resolveDesign({ style: 'render' })]);
    expect(maskLegend(pref, new Set(['roof_gravel', 'plaster_white', 'glass', 'frame']))).toEqual(['plaster_white', 'roof_gravel']);
    expect(maskLegend(pref, new Set(MASK_MATERIALS))).toHaveLength(MASK_COLOURS.length);
    expect(maskLegend(pref, new Set())).toEqual([]);
  });
});
