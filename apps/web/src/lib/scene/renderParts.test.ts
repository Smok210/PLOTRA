import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACADE_MATS } from './facadeDesign';
import { PART_KINDS, PartLegend, colourHex, outlineSource, panelRoof, panelWall, partColour, partOfFacadeMat } from './renderParts';

const api = readFileSync(fileURLToPath(new URL('../../../../api/src/lib/renderParts.ts', import.meta.url)), 'utf8');

describe('Bauteilkarte fürs KI-Rendering (Dok. 115 Stufe A)', () => {
  it('Bauteile und Materialien stimmen mit dem Server überein (apps/api renderParts.ts)', () => {
    const kinds = api.slice(api.indexOf('export const PART_KINDS'), api.indexOf('export type PartKind'));
    expect([...kinds.matchAll(/'([a-z]+)'/g)].map((m) => m[1])).toEqual([...PART_KINDS]);
    const block = api.slice(api.indexOf('export const DESIGN_MATERIALS = {'), api.indexOf('} as const satisfies'));
    const server = [...block.matchAll(/^\s+([a-zA-Z_]+): \['([^']+)', '(#[0-9a-f]{6})'\],$/gm)].map((m) => [m[1], m[2], m[3]]);
    // jedes Material der Gestaltung außer dem Laibungsschatten, mit gleicher Beschreibung und Grundfarbe
    expect(server.map((x) => x[0])).toEqual(FACADE_MATS.filter((m) => m.id !== 'recess').map((m) => m.id));
    for (const [id, text, colour] of server) {
      const m = FACADE_MATS.find((x) => x.id === id)!;
      expect([id, text, colour]).toEqual([id, m.prompt, m.color]);
    }
  });

  it('ordnet Fassadenmaterialien Bauteilen zu', () => {
    expect(partOfFacadeMat('brick_red', true)).toBe('walls');
    expect(partOfFacadeMat('stone', false)).toBe('trim');
    expect(partOfFacadeMat('roof_green', false)).toBe('roof');
    expect(partOfFacadeMat('frame_wood', false)).toBe('frames');
    expect(partOfFacadeMat('glass', false)).toBe('glazing');
    expect(partOfFacadeMat('textile_sand', false)).toBe('awnings');
    expect(partOfFacadeMat('deck', false)).toBe('terrace');
    expect(partOfFacadeMat('recess', false)).toBeNull();
    expect(partOfFacadeMat('railGlass', false)).toBeNull();
    expect(panelWall('mixed')).toBeNull();
    expect(panelWall('asModelled')).toBeNull();
    expect(panelWall('zinc')).toBe('panel:zinc');
    expect(panelRoof('auto')).toBeNull();
    expect(panelRoof('green')).toBe('roof:green');
  });

  it('Kennfarben sind eindeutig, exakt und nie schwarz', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const c = partColour(i);
      expect(c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
      expect(c.some((v) => v > 0)).toBe(true);
      seen.add(colourHex(c));
    }
    expect(seen.size).toBe(400);
  });

  it('Legende: gleiche Einträge einmal, Obergrenze', () => {
    const l = new PartLegend(3);
    expect(l.add('a', 'walls', 'panel:zinc')).toBe(0);
    expect(l.add('a', 'roof', 'roof:green')).toBe(1);
    expect(l.add('a', 'walls', 'panel:zinc')).toBe(0);
    expect(l.add('b', 'walls', 'panel:zinc')).toBe(2);
    expect(l.add('c', 'walls', 'panel:zinc')).toBe(-1);
    expect(l.entries.map((e) => e.colour)).toEqual([0, 1, 2].map((i) => colourHex(partColour(i))));
  });

  it('Grenzlinien-Quelle: Rahmen und Glas bekommen die Wandfarbe ihres Gebäudes, ohne Wand Schwarz', () => {
    const l = new PartLegend();
    l.add('a', 'walls', 'design:brick_red');
    l.add('a', 'frames', 'design:frame');
    l.add('b', 'glazing', 'design:glass');
    l.add('a', 'roof', 'design:roof_green');
    const px = new Uint8ClampedArray(4 * 4);
    l.entries.forEach((e, i) => {
      const v = parseInt(e.colour.slice(1), 16);
      px.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], i * 4);
    });
    const out = outlineSource(px, l.entries);
    const hexAt = (i: number) => colourHex([out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!]);
    expect(hexAt(0)).toBe(l.entries[0]!.colour);
    expect(hexAt(1)).toBe(l.entries[0]!.colour); // Rahmen → Wand
    expect(hexAt(2)).toBe('#000000'); // Glas ohne Wand im Bild
    expect(hexAt(3)).toBe(l.entries[3]!.colour); // Dach bleibt
    expect(px[4]).not.toBe(out[4]); // Eingabe unverändert
  });
});
