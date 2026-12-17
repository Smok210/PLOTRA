// Muster aus Plänen (Dok. 131 Stufe 3): Anfrage aus der Grundriss-Fassung kürzen, Skizze (mm) als Vorschau (m)
import { describe, expect, it } from 'vitest';
import { isPlanPatternId, sketchAsPreview, trimVariantForPattern } from './patternLibrary';

describe('Muster aus Plänen im Web', () => {
  it('trimVariantForPattern: nur Wohnungen, Wände, Türen, Schächte; Koordinaten auf mm gerundet; Freisitze nur gezählt', () => {
    const v = {
      units: [{ index: 3, unitType: '2Zi', woflvM2: 55, polygon: [{ x: 0.12345, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 9 }], rooms: [{ type: 'BAD', label: 'Bad', areaM2: 4, polygon: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }] }], freisitze: [{ kind: 'balcony', polygon: [] }] }],
      walls: [{ a: { x: 0, y: 0 }, b: { x: 5, y: 0 }, thicknessM: 0.3, kind: 'outer' }],
      doors: [{ a: { x: 1, y: 0 }, b: { x: 2, y: 0 }, kind: 'entrance', swing: 'in' }],
      shafts: [[{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 1.25 }]],
      drawing: [{ huge: true }],
      model: { walls: [] }
    };
    const out = trimVariantForPattern(v);
    expect(Object.keys(out).sort()).toEqual(['doors', 'shafts', 'units', 'walls']);
    expect(out.units[0]).toEqual({ index: 3, unitType: '2Zi', polygon: [{ x: 0.123, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 9 }], rooms: [{ type: 'BAD', label: 'Bad', polygon: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }] }], freisitze: [{}] });
    expect(out.doors[0]).toEqual({ a: { x: 1, y: 0 }, b: { x: 2, y: 0 }, kind: 'entrance' });
  });
  it('sketchAsPreview: mm → m, Schächte aus dem Feld', () => {
    const p = sketchAsPreview(
      { unitType: '2Zi', W: 6000, D: 9000, rooms: [{ tag: 'b', type: 'BAD', rects: [{ x0: 0, y0: 0, x1: 2000, y1: 2500 }] }], voids: [{ x0: 5000, y0: 8000, x1: 6000, y1: 9000 }] },
      { variant: 'L-dual', spec: { shafts: [{ x0: -250, y0: 0, x1: 0, y1: 1250 }] }, targetM2: 53 }
    );
    expect(p.field).toEqual({ w: 6, d: 9, variant: 'L-dual', label_de: '' });
    expect(p.rooms[0]!.rects).toEqual([[0, 0, 2, 2.5]]);
    expect(p.voids).toEqual([[5, 8, 6, 9]]);
    expect(p.shafts).toEqual([[-0.25, 0, 0, 1.25]]);
  });
  it('isPlanPatternId: Büro MU-, allgemein PLOTRA-, nicht KI-', () => {
    expect(isPlanPatternId('MU-3Zi-abcd1234')).toBe(true);
    expect(isPlanPatternId('PLOTRA-3Zi-abcd1234')).toBe(true);
    expect(isPlanPatternId('KI-3Zi-x')).toBe(false);
  });
});
