import { describe, expect, it } from 'vitest';
import { COLORS, SETBACK_STYLE, unitTypeColor } from '../scene/SceneView';
import { NOISE_COLORS, SUN_COLORS, facadeBands, sunColor, type SiteEnvironment } from './environment';
import { bandLegend, colourLegend, layerLegendModel, noiseLegend, setbackLegend, sunLegend, unitTypeEntries, type ServerLegend } from './legends';
import { PAL } from '../palette.gen';
import type { BuildingObject } from '../types';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('Legenden der eigenen Farbdarstellungen: Farben aus derselben Quelle wie die Zeichnung', () => {
  it('Lärm: vier Klassen mit den Farben des Farbsaums und dem Pegelbereich', () => {
    const g = noiseLegend();
    expect(g.origin).toBe('own');
    expect(g.entries.map((e) => e.color)).toEqual([NOISE_COLORS.quiet, NOISE_COLORS.moderate, NOISE_COLORS.loud, NOISE_COLORS.very_loud]);
    expect(g.entries.map((e) => e.detail)).toEqual(['≤ 60 dB(A)', '> 60–65 dB(A)', '> 65–70 dB(A)', '> 70 dB(A)']);
  });

  it('Lärm: jede gezeichnete Farbe eines Farbsaums steht in der Legende', () => {
    const b = {
      id: 'b',
      type: 'building',
      footprint: { type: 'polyline', width: 12 },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] }
    } as unknown as BuildingObject;
    const env = { revision: 1, sources: [], notes_de: [], blocks: [{ blockIndex: 0, sideNoise: { left: { levelDbA: 72 }, right: { class: 'quiet' }, start: { lpb: 'III' }, end: { levelDbA: 67 } } }] } as SiteEnvironment;
    const drawn = new Set(facadeBands(b, env, 'noise').map((x) => x.color));
    expect(drawn.size).toBe(4);
    const legend = new Set(noiseLegend().entries.map((e) => e.color));
    for (const c of drawn) expect(legend.has(c)).toBe(true);
  });

  it('Sonne: Stufen mit den Farben von sunColor und den Grenzen 1,5 / 3 / 4 h', () => {
    const g = sunLegend();
    expect(g.entries.map((e) => e.color)).toEqual([SUN_COLORS.none, SUN_COLORS.low, SUN_COLORS.medium, SUN_COLORS.high]);
    expect(g.entries.map((e) => e.color)).toEqual([sunColor(1), sunColor(2), sunColor(3.5), sunColor(6)]);
    expect(g.entries[0]!.label).toMatch(/^< 1[.,]5 h$/);
    expect(g.entries[3]!.label).toBe('≥ 4 h');
    expect(bandLegend('off')).toBeNull();
    expect(bandLegend('sun')!.id).toBe('own:sun');
    expect(bandLegend('noise')!.id).toBe('own:noise');
  });

  it('Abstandsflächen: dunkelgrüne Schraffur (COLORS.setback), Bestand grau schraffiert, Konflikt orange flächig – wie gezeichnet', () => {
    const g = setbackLegend();
    const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
    expect(g.entries).toHaveLength(3);
    expect(g.entries[0]).toMatchObject({ shape: 'hatch', color: hex(COLORS.setback), outline: hex(COLORS.setbackLine), opacity: SETBACK_STYLE.free.hatch });
    expect(g.entries[0]!.color).toBe(PAL.sage800.toLowerCase());
    expect(g.entries[1]).toMatchObject({ shape: 'hatch', color: hex(COLORS.setbackExisting), opacity: SETBACK_STYLE.existing.hatch });
    expect(g.entries[2]).toMatchObject({ color: hex(SETBACK_STYLE.conflict.fill), outline: hex(SETBACK_STYLE.conflict.line), opacity: SETBACK_STYLE.conflict.fillOpacity });
    expect(g.entries[2]!.shape).toBeUndefined();
    expect(setbackLegend(false).entries).toHaveLength(2);
  });

  it('Gebäudefarben: Wohnungstypen in der Farbe der Baukörper, Funktionen in ihrer Farbe; neutral ohne Legende, Höhen mit Höhenstufen', () => {
    const spans = [{ name: 'Studio', areaSpan: { t0: 25, t1: 40 } }, { name: '1-bed', areaSpan: { t0: 40, t1: 60 } }, { name: '2-bed' }];
    const units = unitTypeEntries(['2-bed', 'Studio', 'Generic'], spans);
    expect(units.map((u) => u.label)).toEqual(['Studio', '2-bed', 'Generic']);
    expect(units.map((u) => u.color)).toEqual([unitTypeColor('Studio', ['Studio', '1-bed', '2-bed']), unitTypeColor('2-bed', ['Studio', '1-bed', '2-bed']), unitTypeColor('Generic', ['Studio', '1-bed', '2-bed'])]);
    const g = colourLegend('unit', [], units)!;
    expect(g.entries[0]).toMatchObject({ color: units[0]!.color });
    expect(g.entries[0]!.detail).toBeUndefined(); // Stufe 5: keine Flächenspannen in der Legende
    expect(colourLegend('function', [{ name: 'Residential', color: '#123456' }], [])!.entries[0]!.color).toBe('#123456');
    expect(colourLegend('none', [{ name: 'Residential', color: '#123456' }], units)).toBeNull();
    // Höhen: Legende der Gebäudehöhe (fünf Stufen nach Gebäudeklassen, Datenfarben 02.12.2026)
    expect(colourLegend('heights', [{ name: 'Residential', color: '#123456' }], units)?.entries).toHaveLength(5);
  });
});

describe('Legende einer Kartenebene vom Server', () => {
  const base: ServerLegend = { layerId: 'x', origin: 'service', entries: [], images: [] };

  it('Bilder und Symbole nur als PNG-data:-URL, Farben nur als Hex – fremde Adressen werden nie geladen', () => {
    const g = layerLegendModel('Ebene', {
      ...base,
      title: 'Titel',
      images: [{ src: PNG, width: 108, height: 108 }, { src: 'https://example.org/legend.png', width: 10, height: 10 }, { src: 'data:image/svg+xml;base64,AAAA', width: 10, height: 10 }],
      entries: [{ label: 'Symbol', image: PNG }, { label: 'fremd', image: 'https://example.org/a.png' }, { label: 'Farbe', color: '#ccecff' }, { label: 'kaputt', color: 'url(javascript:1)' }, { label: 'Linie', color: '#000000', shape: 'line' }]
    });
    expect(g).toMatchObject({ id: 'layer:x', name: 'Ebene', title: 'Titel', origin: 'service' });
    expect(g.images).toEqual([{ src: PNG, width: 108, height: 108 }]);
    expect(g.entries).toEqual([{ label: 'Symbol', image: PNG }, { label: 'Farbe', color: '#ccecff', shape: 'fill' }, { label: 'Linie', color: '#000000', shape: 'line' }]);
  });

  it('Katalog-Legende und „keine Legende“ mit Hinweis', () => {
    expect(layerLegendModel('Regen', { ...base, origin: 'catalog', entries: [{ label: '10 bis < 30 cm', color: '#ccecff' }], note: 'Unter 10 cm ist nichts dargestellt.' })).toMatchObject({ origin: 'catalog', note: 'Unter 10 cm ist nichts dargestellt.' });
    const none = layerLegendModel('Luftbild', { ...base, origin: 'none', note: 'Luftbild (Foto) – keine Legende.' });
    expect(none).toMatchObject({ origin: 'none', entries: [], images: [], note: 'Luftbild (Foto) – keine Legende.' });
    // ohne Hinweis des Servers: klarer Standardtext
    expect(layerLegendModel('Ebene', { ...base, origin: 'none' }).note).toBeTruthy();
    // Legende gemeldet, aber nichts Verwertbares darin → keine Legende
    expect(layerLegendModel('Ebene', { ...base, images: [{ src: 'https://example.org/x.png', width: 1, height: 1 }] }).origin).toBe('none');
  });
});
