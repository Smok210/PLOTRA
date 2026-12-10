import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { analysePartMap, colourMatches, materialFidelity, materialInfo, numberBuildings, partTableText, type PartLegendEntry } from '../src/lib/renderParts.js';
import { buildRenderPrompt } from '../src/lib/renderPrompts.js';

/** Karte 400 × 300: Haus A links (Ziegelwand + Gründach), Haus B rechts (Putz) mit Fensterrahmen; Rest ohne Angabe (schwarz) */
const legend: PartLegendEntry[] = [
  { colour: '#0a0101', building: 'A', part: 'walls', material: 'design:brick_red' },
  { colour: '#0a0102', building: 'A', part: 'roof', material: 'design:roof_green' },
  { colour: '#0a0103', building: 'B', part: 'walls', material: 'panel:whiteRender' },
  { colour: '#0a0104', building: 'B', part: 'frames', material: 'design:frame' },
  { colour: '#0a0105', building: 'B', part: 'walls', material: 'nonsense:x' },
];
const positions = { A: { x: -0.5, y: 0 }, B: { x: 0.5, y: 0 } };

async function partMap(): Promise<Buffer> {
  const c = createCanvas(400, 300);
  const g = c.getContext('2d');
  g.fillStyle = '#000000';
  g.fillRect(0, 0, 400, 300);
  g.fillStyle = '#0a0101';
  g.fillRect(40, 100, 120, 150); // Wand A
  g.fillStyle = '#0a0102';
  g.fillRect(40, 70, 120, 30); // Dach A
  g.fillStyle = '#0a0103';
  g.fillRect(240, 60, 120, 200); // Wand B
  g.fillStyle = '#0a0104';
  for (let y = 80; y < 240; y += 40) g.fillRect(260, y, 20, 3); // Rahmen B (dünn)
  g.fillStyle = '#0a0103';
  g.fillRect(380, 280, 2, 2); // Splitter
  return c.encode('png');
}

/** Ergebnis wie vom Modell: Wand A ziegelrot, Dach A grün, Wand B weiß (gut) bzw. ziegelrot (falsch) */
async function result(wallB: string, size = 800): Promise<Buffer> {
  const c = createCanvas(size, (size * 3) / 4);
  const g = c.getContext('2d');
  const k = size / 400;
  g.fillStyle = '#8fa0b4';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#a65a43';
  g.fillRect(40 * k, 100 * k, 120 * k, 150 * k);
  g.fillStyle = '#7d9a68';
  g.fillRect(40 * k, 70 * k, 120 * k, 30 * k);
  g.fillStyle = wallB;
  g.fillRect(240 * k, 60 * k, 120 * k, 200 * k);
  return c.encode('png');
}

describe('Bauteilkarte (Dok. 115 Stufe A)', () => {
  it('nummeriert Gebäude von links nach rechts', () => {
    expect([...numberBuildings(['B', 'A', 'B', 'C'], { ...positions, C: { x: 0, y: 0.5 } })]).toEqual([
      ['A', 1],
      ['C', 2],
      ['B', 3],
    ]);
  });

  it('wertet die Karte zu Bauteilen mit Boxen aus; dünne Bauteile ohne Box, unbekannte Materialien fallen weg', async () => {
    const regions = await analysePartMap(await partMap(), legend, positions);
    expect(regions.map((r) => `${r.building}/${r.part}/${r.material}`)).toEqual([
      '1/walls/design:brick_red',
      '1/roof/design:roof_green',
      '2/walls/panel:whiteRender',
      '2/frames/design:frame',
    ]);
    const wallA = regions[0]!;
    expect(wallA.boxes).toHaveLength(1);
    const [ymin, xmin, ymax, xmax] = wallA.boxes[0]!;
    // Wand A: x 40–160 von 400 → 100–400, y 100–250 von 300 → 333–833 (Raster 3 px)
    expect(Math.abs(xmin - 100)).toBeLessThanOrEqual(10);
    expect(Math.abs(xmax - 400)).toBeLessThanOrEqual(10);
    expect(Math.abs(ymin - 333)).toBeLessThanOrEqual(12);
    expect(Math.abs(ymax - 833)).toBeLessThanOrEqual(12);
    expect(regions[3]!.boxes).toEqual([]);
    expect(regions[0]!.share).toBeCloseTo((120 * 150) / (400 * 300), 3);
  });

  it('schreibt die Tabelle mit Material und Lage, ohne Farbnamen der Karte', async () => {
    const text = partTableText(await analysePartMap(await partMap(), legend, positions))!;
    expect(text).toContain('Building 1 (left): walls – red clinker brick in stretcher bond [');
    expect(text).toContain('roof – extensive green roof with sedum [');
    expect(text).toContain('Building 2 (right): walls – smooth white mineral render, matt [');
    expect(text).toContain('window frames – anthracite window frames.');
    expect(text).not.toMatch(/#[0-9a-f]{6}|magenta|cyan/i);
  });

  it('kürzt lange Tabellen auf ganze Gebäudezeilen', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      building: i + 1,
      part: 'walls' as const,
      material: 'design:brick_red',
      share: 0.01,
      boxes: [[100, 100, 200, 200]] as [number, number, number, number][],
    }));
    const text = partTableText(many, 600)!;
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text).toContain('Building 1 ');
    expect(text).not.toContain('Building 12 ');
  });

  it('kennt alle Materialarten', () => {
    expect(materialInfo('design:timber')?.text).toBe('vertical larch timber cladding');
    expect(materialInfo('panel:zinc')?.colour).toBe('#5b6670');
    expect(materialInfo('roof:green')?.text).toContain('sedum');
    expect(materialInfo('panel:mixed')).toBeNull();
    expect(materialInfo('roof:auto')).toBeNull();
    expect(materialInfo('foo')).toBeNull();
  });

  it('Farbklassen: Ziegel bleibt rötlich, Putz hell und unbunt, Grau nicht bunt', () => {
    const lab = (r: number, g: number, b: number) => {
      // wie im Modul, für Testwerte grob über eine bekannte Umrechnung
      const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const R = lin(r), G = lin(g), B = lin(b);
      const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
      const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
      return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)] as [number, number, number];
    };
    expect(colourMatches('#a4573f', lab(120, 60, 45))).toBe(true); // Ziegel im Schatten
    expect(colourMatches('#a4573f', lab(235, 235, 230))).toBe(false); // Ziegel → weiß
    expect(colourMatches('#f1f1ec', lab(200, 198, 190))).toBe(true); // Putz leicht verschattet
    expect(colourMatches('#f1f1ec', lab(160, 80, 60))).toBe(false); // Putz → Ziegel
    expect(colourMatches('#b4b6b2', lab(150, 150, 148))).toBe(true);
    expect(colourMatches('#b4b6b2', lab(60, 160, 70))).toBe(false);
    // Gründach: Sedum-Braun zählt mit weitem Farbtonbereich, nicht mit dem üblichen
    expect(colourMatches('#8fae84', lab(156, 128, 90))).toBe(false);
    expect(colourMatches('#8fae84', lab(156, 128, 90), 100)).toBe(true);
    expect(colourMatches('#8fae84', lab(90, 110, 170), 100)).toBe(false);
  });

  it('Materialtreue: findet die falsch eingefärbte Wand, auch bei anderer Ergebnisgröße', async () => {
    const map = await partMap();
    const good = await materialFidelity(await result('#eeeeea', 1200), map, legend, positions);
    expect(good?.score).toBe(1);
    expect(good?.misses).toEqual([]);
    const bad = await materialFidelity(await result('#a65a43'), map, legend, positions);
    expect(bad!.score).toBeLessThan(0.6);
    expect(bad!.misses).toEqual([{ building: 2, part: 'walls', material: 'panel:whiteRender' }]);
  });

  it('Prompt: Tabelle ersetzt die Materialzeilen, Grenzlinien ohne Farblegende', async () => {
    const partRegions = await analysePartMap(await partMap(), legend, positions);
    const prompt = buildRenderPrompt({
      style: 'photorealistic',
      facadeMaterial: 'redBrick',
      partRegions,
      materialLegend: ['brick_red'],
      withMaterialMap: true,
      materialMapKind: 'outline',
    });
    expect(prompt).toContain('Materials by building part');
    expect(prompt).toContain('boundary map');
    expect(prompt).not.toContain('Facades: red clinker brick with fine light mortar joints');
    expect(prompt).not.toContain('Materials of the modelled facades');
    expect(prompt).not.toMatch(/red: |green: |blue: /);
    // gemischt: allgemeine Zeile nur für Gebäude ohne Wand in der Tabelle
    const mixed = buildRenderPrompt({ style: 'photorealistic', partRegions });
    expect(mixed).toContain('only for new buildings without walls in the table below');
    // ohne Tabelle wie bisher
    expect(buildRenderPrompt({ style: 'photorealistic', facadeMaterial: 'redBrick' })).toContain('Facades: red clinker brick');
    // Arbeitsmodell: keine Materialtabelle
    expect(buildRenderPrompt({ style: 'physicalModel', partRegions })).not.toContain('Materials by building part');
  });
});
