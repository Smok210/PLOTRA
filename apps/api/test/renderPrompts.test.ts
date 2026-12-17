import { describe, expect, it } from 'vitest';
import { buildRenderPrompt, nearestAspectRatio } from '../src/lib/renderPrompts.js';

describe('render prompt blocks (Dok. 64 Stufe 1)', () => {
  it('frames the prompt with the geometry lock and keeps "auto" options silent', () => {
    const p = buildRenderPrompt({});
    const lines = p.split('\n');
    expect(lines[0]).toMatch(/^Keep the camera/);
    expect(lines.at(-1)).toMatch(/No text, labels, logos or watermarks\.$/);
    expect(p).not.toMatch(/roofs?:/i);
    expect(p).toContain('Architectural photograph at eye level');
    expect(p).toContain('shaded 3D model view');
    expect(p).toContain('white bands are streets');
    expect(p).toContain('four image edges');
    expect(p.length).toBeLessThan(1800);
  });

  it('switches eye level / aerial by camera pitch and derives light, season and shopfronts from the project', () => {
    const p = buildRenderPrompt({
      cameraPitchDeg: 60,
      timeOfDayMinutes: 19 * 60,
      dayOfYear: 300,
      buildingFunctions: [{ floors: [{ name: 'Retail' }, { name: 'Residential' }] }],
    });
    expect(p).toContain('Aerial architectural photograph');
    expect(p).toContain('warm evening sun');
    expect(p).toContain('Season: autumn');
    expect(p).toContain('shopfront');
  });

  it('physical model skips materials, surroundings and people; line and wash only hints at the facade', () => {
    const m = buildRenderPrompt({ style: 'physicalModel', facadeMaterial: 'redBrick', roof: 'green', background: 'urban' });
    expect(m).toContain('physical architectural model');
    expect(m).not.toContain('brick');
    expect(m).not.toContain('green roof');
    expect(m).not.toContain('people');
    const l = buildRenderPrompt({ style: 'lineAndWash', facadeMaterial: 'zinc' });
    expect(l).toContain('Washes hint at the facade material');
  });

  it('with the Google 3D view describes foreground and photogrammetric backdrop', () => {
    const p = buildRenderPrompt({ withPhoto: true, locationName: 'Dresden-Mickten', background: 'rural' });
    expect(p).toContain('photogrammetric 3D scan of the real neighbourhood of Dresden-Mickten');
    expect(p).not.toContain('open fields'); // Hintergrund kommt aus dem Foto
  });

  it('maps viewport sizes to the nearest supported aspect ratio', () => {
    expect(nearestAspectRatio(1920, 1080)).toBe('16:9');
    expect(nearestAspectRatio(1000, 800)).toBe('5:4');
    expect(nearestAspectRatio(800, 1000)).toBe('4:5');
    expect(nearestAspectRatio(2560, 1080)).toBe('21:9');
    expect(nearestAspectRatio(500, 500)).toBe('1:1');
  });
});

import { qwenCostUsd, qwenSize } from '../src/lib/renderQwen.js';
describe('Qwen output size (Dok. 64 Stufe 2)', () => {
  it('uses 1024/2048 on the long side in multiples of 16', () => {
    expect(qwenSize('16:9', '2K')).toEqual({ width: 2048, height: 1152 });
    expect(qwenSize('4:5', '1K')).toEqual({ width: 816, height: 1024 });
    expect(qwenSize('1:1', '1K')).toEqual({ width: 1024, height: 1024 });
    expect(qwenCostUsd(1024, 1024)).toBeCloseTo(0.0315, 3);
  });
});

describe('facade per building (Dok. 64)', () => {
  it('groups buildings by material with their image position', () => {
    const p = buildRenderPrompt({
      buildingMaterials: [
        { material: 'redBrick', x: -0.6, y: 0.1 },
        { material: 'whiteRender', x: 0.1, y: 0 },
        { material: 'whiteRender', x: 0.7, y: 0.5 },
      ],
    });
    expect(p).toContain('Facades differ per building');
    expect(p).toContain('Counting the new buildings from left to right');
    expect(p).toContain('building 1 – red clinker brick');
    expect(p).toContain('buildings 2 and 3 – smooth white mineral render');
    expect(p).toContain('building 1 on the left, building 2 in the centre, building 3 front right');
    expect(p).not.toContain('calm contemporary materials');
  });
  it('falls back to one facade line when all buildings share a material', () => {
    const p = buildRenderPrompt({
      facadeMaterial: 'mixed',
      buildingMaterials: [
        { material: 'zinc', x: 0, y: 0 },
        { material: 'zinc', x: 0.5, y: 0 },
      ],
    });
    expect(p).toContain('Facades: standing-seam zinc');
    expect(p).not.toContain('differ per building');
  });
});

describe('time of day, season and light mood (Dok. 64)', () => {
  it('uses the chosen time of day with a relight note, the chosen season over the sun date and the mood line', () => {
    const p = buildRenderPrompt({ light: 'night', season: 'winter', dayOfYear: 180, mood: 'dramatic', weather: 'fog' });
    expect(p).toContain('night – dark blue sky, warmly lit windows');
    expect(p).toContain('Season: winter – every deciduous tree and shrub is completely bare');
    expect(p).toContain('lawns are dormant');
    expect(p).not.toContain('summer');
    expect(p).toContain('light morning fog');
    expect(p).toContain('Relight the whole scene');
    expect(p).toContain('Light mood: dramatic');
  });
  it('keeps automatic values silent: no relight note and no mood line', () => {
    const p = buildRenderPrompt({ timeOfDayMinutes: 12 * 60, dayOfYear: 120, mood: 'natural' });
    expect(p).toContain('high midday sun');
    expect(p).toContain('Season: spring – trees in fresh light-green leaf');
    expect(p).not.toContain('Relight');
    expect(p).not.toContain('Light mood');
  });
});

describe('material map of designed buildings (Dok. 76 §15)', () => {
  it('explains the map colours in legend order when the map is sent, and only names the materials otherwise', () => {
    const withMap = buildRenderPrompt({ materialLegend: ['brick_red', 'plaster_sage', 'roof_green'], withMaterialMap: true });
    expect(withMap).toContain('The second image is a material map');
    expect(withMap).toContain('red: red clinker brick in stretcher bond; green: sage green mineral render; blue: extensive green roof with sedum');
    expect(withMap).toContain('Never show the map colours');
    const text = buildRenderPrompt({ materialLegend: ['brick_red', 'plaster_sage'] });
    expect(text).not.toContain('second image');
    expect(text).toContain('Materials of the modelled facades, placed as the input shows them: red clinker brick in stretcher bond; sage green mineral render.');
    expect(buildRenderPrompt({})).not.toMatch(/material map|modelled facades/);
    // Arbeitsmodell: keine Materialien
    expect(buildRenderPrompt({ style: 'physicalModel', materialLegend: ['brick_red'], withMaterialMap: true })).not.toContain('material map');
  });

  it('boundary map: no colours to leak, materials from the first image, boundaries kept (Nutzer 02.12.2026)', () => {
    const p = buildRenderPrompt({ materialLegend: ['brick_red', 'timber'], withMaterialMap: true, materialMapKind: 'outline' });
    expect(p).toContain('black-and-white boundary map');
    expect(p).toContain('It carries no colour');
    expect(p).toContain('red clinker brick in stretcher bond; vertical larch timber cladding');
    expect(p).not.toMatch(/magenta:|yellow:/);
    expect(p).toContain('No flat signal colours');
    // ausgeschaltet: nur Text, kein Hinweis auf ein zweites Bild
    const off = buildRenderPrompt({ materialLegend: ['brick_red'], withMaterialMap: false, materialMapKind: 'off' });
    expect(off).not.toContain('second image');
    expect(off).not.toContain('signal colours');
  });

  it('designed buildings are "as modelled": alone they replace the facade line, mixed they are listed per building', () => {
    const all = buildRenderPrompt({ facadeMaterial: 'redBrick', buildingMaterials: [{ material: 'asModelled', x: 0, y: 0 }] });
    expect(all).toContain('keep the facade materials exactly as modelled in the input');
    expect(all).not.toContain('red clinker brick with fine light mortar joints');
    const mixed = buildRenderPrompt({
      buildingMaterials: [
        { material: 'asModelled', x: -0.5, y: 0 },
        { material: 'zinc', x: 0.5, y: 0 },
      ],
    });
    expect(mixed).toContain('building 1 – keep the facade materials exactly as modelled in the input');
    expect(mixed).toContain('building 2 – standing-seam zinc');
  });

  it('several reference images: numbered in order, each with its purpose, one no-copy rule', () => {
    const p = buildRenderPrompt({ references: ['surroundings', 'mood', 'surroundings'] });
    expect(p).toContain('The last 3 images are references');
    expect(p).toContain('Reference 1 of 3 is a photo of the real site surroundings');
    expect(p).toContain('Reference 2 of 3 is a mood reference');
    expect(p).toContain('Do not copy any of them');
    expect(p).not.toContain('The last image is');
    // eins wie bisher
    expect(buildRenderPrompt({ references: ['mood'] })).toContain('The last image is a mood reference');
    expect(buildRenderPrompt({ references: [] })).not.toContain('reference');
  });

  it('describes the reference image as guidance only, before the closing lock', () => {
    const none = buildRenderPrompt({});
    expect(none).not.toContain('The last image');
    const sur = buildRenderPrompt({ reference: 'surroundings' });
    expect(sur).toContain('reference photo of the real site surroundings');
    expect(sur).toContain('Do not copy it');
    expect(sur.split('\n').at(-1)).toMatch(/No text, labels, logos or watermarks\.$/);
    const mood = buildRenderPrompt({ reference: 'mood', notes: 'Markt auf dem Platz' });
    expect(mood).toContain('mood reference');
    expect(mood.indexOf('mood reference')).toBeLessThan(mood.indexOf('Designer notes'));
  });
});

describe('further render settings (Nutzer 02.12.2026)', () => {
  it('adherence, crowd, paving and greening add one line each; defaults stay silent', () => {
    const base = buildRenderPrompt({});
    expect(base).toContain('A few people on the paths');
    expect(base).not.toMatch(/strict template|Paths and squares|Facade greening/);
    const p = buildRenderPrompt({ adherence: 'strict', crowd: 'lively', paving: 'naturalStone', greening: 'climbers' });
    expect(p).toContain('strict template');
    expect(p).toContain('lively everyday scene');
    expect(p).toContain('natural stone paving');
    expect(p).toContain('climbing plants');
    expect(buildRenderPrompt({ crowd: 'none' })).toContain('No people and no cars.');
    // älterer Client: showPeopleAndCars gilt weiter
    expect(buildRenderPrompt({ showPeopleAndCars: false })).toContain('No people and no cars.');
    expect(buildRenderPrompt({ style: 'physicalModel', paving: 'gravel', greening: 'climbers', crowd: 'lively' })).not.toMatch(/gravel|climbing|lively/);
  });
});

describe('render styles (Nutzer 17.12.)', () => {
  it('working model, collage, sketch, gouache and diagram each get their own look', () => {
    const work = buildRenderPrompt({ style: 'workingModel', facadeMaterial: 'redBrick', crowd: 'lively' });
    expect(work).toMatch(/chipboard/);
    expect(work).not.toMatch(/clinker|lively|Atmosphere/);
    const coll = buildRenderPrompt({ style: 'collage', facadeMaterial: 'redBrick' });
    expect(coll).toMatch(/cut-out pieces of paper/);
    expect(coll).toContain('red clinker brick');
    expect(buildRenderPrompt({ style: 'pencilSketch' })).toMatch(/graphite/);
    expect(buildRenderPrompt({ style: 'gouache', facadeMaterial: 'whiteRender' })).toMatch(/gouache[\s\S]*white mineral render/);
    const dia = buildRenderPrompt({ style: 'diagram', background: 'urban' });
    expect(dia).toMatch(/petrol/);
    expect(dia).not.toMatch(/Atmosphere/);
    expect(buildRenderPrompt({ style: 'diagram', cameraPitchDeg: 60 })).toMatch(/seen from above/);
  });
  it('interior prompts know every style', () => {
    for (const style of ['workingModel', 'collage', 'pencilSketch', 'gouache', 'diagram'] as const)
      expect(buildRenderPrompt({ style, interior: { roomType: 'WOHNEN', furniture: [] } as never }).split('\n')[0]).toMatch(/^[A-Z]/);
  });
});
