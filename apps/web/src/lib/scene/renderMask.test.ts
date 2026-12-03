import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACADE_MATS, resolveDesign } from './facadeDesign';
import { MASK_COLOURS, MASK_MATERIALS, maskLegend, maskPreference, outlinePixels } from './renderMask';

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

  it('Grenzlinienkarte: nur Schwarz und Weiß, Linien genau an den Materialgrenzen (Nutzer 02.12.2026)', () => {
    // 6 × 2 Pixel: links Magenta, rechts Gelb, Grenze zwischen x = 2 und x = 3
    const w = 6, h = 2;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src.set(x < 3 ? [255, 0, 255, 255] : [255, 255, 0, 255], (y * w + x) * 4);
    const out = outlinePixels(src, w, h);
    const row = Array.from({ length: w }, (_, x) => out[x * 4]);
    expect(row).toEqual([255, 255, 0, 0, 255, 255]);
    // keine Farbe übrig: jeder Pixel grau-neutral, nur 0 oder 255
    for (let i = 0; i < out.length; i += 4) {
      expect(out[i]).toBe(out[i + 1]);
      expect(out[i + 1]).toBe(out[i + 2]);
      expect([0, 255]).toContain(out[i]);
    }
    // Kantenglättung unterhalb der Schwelle bleibt weiß
    const soft = new Uint8ClampedArray([200, 200, 200, 255, 210, 210, 210, 255]);
    expect(Array.from(outlinePixels(soft, 2, 1)).filter((v, i) => i % 4 === 0)).toEqual([255, 255]);
  });
});

