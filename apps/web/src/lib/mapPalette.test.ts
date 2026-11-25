import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAP_PALETTE } from './mapPalette';

// Die Mapbox-Studio-Vorlage (Repo-Wurzel) kann den TS-Wert nicht importieren; dieser Test hält sie auf demselben Stand.
const stylePath = fileURLToPath(new URL('../../../../mapbox/plotra-terrain.style.json', import.meta.url));
const style = JSON.parse(readFileSync(stylePath, 'utf8')) as { layers: { id: string; paint?: Record<string, unknown> }[] };
const paint = (id: string, key: string) => style.layers.find((l) => l.id === id)?.paint?.[key];

describe('MAP_PALETTE', () => {
  it('Studio-Vorlage trägt dieselben Farben wie die App', () => {
    expect(paint('background', 'background-color')).toBe(MAP_PALETTE.ground);
    expect(paint('water', 'fill-color')).toBe(MAP_PALETTE.water);
    expect(paint('waterway', 'line-color')).toBe(MAP_PALETTE.waterEdge);
    expect(paint('landuse-area', 'fill-color')).toBe(MAP_PALETTE.area);
    expect(paint('landuse-rail', 'fill-color')).toBe(MAP_PALETTE.rail);
    expect(paint('landuse-sand', 'fill-color')).toBe(MAP_PALETTE.sand);
    expect(paint('national-park', 'fill-color')).toBe(MAP_PALETTE.greenLight);
    expect(paint('landuse-green', 'fill-color')).toEqual(['match', ['get', 'class'], ['grass', 'pitch', 'agriculture'], MAP_PALETTE.greenLight, MAP_PALETTE.green]);
    for (const l of style.layers.filter((x) => x.id.startsWith('road-'))) expect(l.paint?.['line-color']).toBe(MAP_PALETTE.road);
  });

  it('Wasser ist klar vom Grün getrennt (Markenpalette 25.11.: Wasser French Gray = blau, Grün Fog = grünlich)', () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [, wg, wb] = rgb(MAP_PALETTE.water);
    const [, gg, gb] = rgb(MAP_PALETTE.green);
    expect(wb).toBeGreaterThan(wg);
    expect(gg).toBeGreaterThan(gb);
    expect(MAP_PALETTE.water).not.toBe(MAP_PALETTE.green);
  });
});
