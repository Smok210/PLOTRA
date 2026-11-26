import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAP_PALETTE, MAP_PALETTE_DARK, type MapPalette } from './mapPalette';

// Die Mapbox-Studio-Vorlagen (Repo-Wurzel) können den TS-Wert nicht importieren; dieser Test hält sie auf demselben Stand.
type Style = { layers: { id: string; paint?: Record<string, unknown> }[] };
const load = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../mapbox/${name}`, import.meta.url)), 'utf8')) as Style;
const style = load('plotra-terrain.style.json');
const darkStyle = load('plotra-terrain-dark.style.json');
const paintOf = (s: Style) => (id: string, key: string) => s.layers.find((l) => l.id === id)?.paint?.[key];
const paint = paintOf(style);

/** Vorlage und Palette stimmen überein (beide Vorlagen haben denselben Aufbau) */
function expectInSync(s: Style, pal: MapPalette) {
  const p = paintOf(s);
  expect(p('background', 'background-color')).toBe(pal.ground);
  expect(p('water', 'fill-color')).toBe(pal.water);
  expect(p('waterway', 'line-color')).toBe(pal.waterEdge);
  expect(p('landuse-area', 'fill-color')).toBe(pal.area);
  expect(p('landuse-rail', 'fill-color')).toBe(pal.rail);
  expect(p('landuse-sand', 'fill-color')).toBe(pal.sand);
  expect(p('national-park', 'fill-color')).toBe(pal.green);
  expect(p('landuse-green', 'fill-color')).toEqual(['match', ['get', 'class'], ['grass', 'pitch', 'agriculture'], pal.greenLight, pal.green]);
  for (const l of s.layers.filter((x) => x.id.startsWith('road-'))) expect(l.paint?.['line-color']).toBe(pal.road);
}

describe('MAP_PALETTE', () => {
  it('Studio-Vorlage trägt dieselben Farben wie die App', () => {
    expect(paint('background', 'background-color')).toBe(MAP_PALETTE.ground);
    expect(paint('water', 'fill-color')).toBe(MAP_PALETTE.water);
    expect(paint('waterway', 'line-color')).toBe(MAP_PALETTE.waterEdge);
    expect(paint('landuse-area', 'fill-color')).toBe(MAP_PALETTE.area);
    expect(paint('landuse-rail', 'fill-color')).toBe(MAP_PALETTE.rail);
    expect(paint('landuse-sand', 'fill-color')).toBe(MAP_PALETTE.sand);
    expect(paint('national-park', 'fill-color')).toBe(MAP_PALETTE.green);
    expect(paint('landuse-green', 'fill-color')).toEqual(['match', ['get', 'class'], ['grass', 'pitch', 'agriculture'], MAP_PALETTE.greenLight, MAP_PALETTE.green]);
    for (const l of style.layers.filter((x) => x.id.startsWith('road-'))) expect(l.paint?.['line-color']).toBe(MAP_PALETTE.road);
  });

  it('Wasser ist klar vom Grün getrennt (Weave-Verlauf: Wasser French Gray = blau, Grün #C8D7CC = grünlich)', () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [, wg, wb] = rgb(MAP_PALETTE.water);
    const [, gg, gb] = rgb(MAP_PALETTE.green);
    expect(wb).toBeGreaterThan(wg);
    expect(gg).toBeGreaterThan(gb);
    expect(MAP_PALETTE.water).not.toBe(MAP_PALETTE.green);
  });

  it('dunkle Studio-Vorlage trägt dieselben Farben wie MAP_PALETTE_DARK und denselben Aufbau wie die helle', () => {
    expectInSync(style, MAP_PALETTE);
    expectInSync(darkStyle, MAP_PALETTE_DARK);
    expect(darkStyle.layers.map((l) => l.id)).toEqual(style.layers.map((l) => l.id));
    expect(darkStyle.layers).toHaveLength(16);
  });

  it('dunkel: Wasser blau, Grün grünlich, Straßen heben sich vom Grund ab', () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [, wg, wb] = rgb(MAP_PALETTE_DARK.water);
    const [gr, gg, gb] = rgb(MAP_PALETTE_DARK.green);
    expect(wb).toBeGreaterThan(wg);
    expect(gg).toBeGreaterThan(Math.max(gr, gb));
    expect(rgb(MAP_PALETTE_DARK.road)[0]).toBeGreaterThan(rgb(MAP_PALETTE_DARK.ground)[0]);
  });
});
