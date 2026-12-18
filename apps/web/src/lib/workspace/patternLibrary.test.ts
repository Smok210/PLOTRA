// Muster aus Plänen (Dok. 131 Stufe 3): Anfrage aus der Grundriss-Fassung kürzen, Skizze (mm) als Vorschau (m)
import { describe, expect, it } from 'vitest';
import { byUsage, filterPatterns, roomOutlinePath, type CatalogPattern, isPlanPatternId, sizeFits, sketchAsPreview, trimVariantForPattern } from './patternLibrary';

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

describe('Dok. 131 §18: Feldmaße und Nutzung', () => {
  const base = { id: 'X', label_de: 'x', family: 'G', unitTypes: ['3Zi'], slotKinds: [], typologies: [], modes: [], requires: '', source_de: null, freisitz: null, kitchenVariants: [] } as unknown as CatalogPattern;
  const preview = (w: number, d: number) => ({ field: { w, d, variant: 'dual', label_de: '' }, rooms: [], voids: [], shafts: [] }) as unknown as CatalogPattern['preview'];
  it('sizeFits: Spanne aus dem Prüfstand ± 0,25 m, sonst Beispielfeld ± 1 m, ohne beides nur ohne Filter', () => {
    const ranged = { ...base, preview: null, widths: [6, 7] as [number, number], depths: null };
    expect(sizeFits(ranged, 7.2, null)).toBe(true);
    expect(sizeFits(ranged, 7.3, null)).toBe(false);
    const ex = { ...base, preview: preview(8, 12) };
    expect(sizeFits(ex, 8.9, 11.1)).toBe(true);
    expect(sizeFits(ex, 9.1, 12)).toBe(false);
    const none = { ...base, preview: null };
    expect(sizeFits(none, null, null)).toBe(true);
    expect(sizeFits(none, 8, null)).toBe(false);
    expect(filterPatterns([ex, { ...ex, id: 'Y', preview: preview(12, 12) }], { query: '', unitType: null, slotKind: null, width: 8 }).map((p) => p.id)).toEqual(['X']);
  });
  it('byUsage: mehr Wohnungen zuerst, dann behalten vor bearbeitet, sonst stabil', () => {
    const u = (units: number, kept = 0, edited = 0) => ({ sections: 1, projects: 1, units, kept, minor: 0, edited });
    const list = [{ id: 'a' }, { id: 'b', usage: u(3) }, { id: 'c', usage: u(3, 2) }, { id: 'd' }, { id: 'e', usage: u(1, 0, 2) }];
    expect(byUsage(list).map((x) => x.id)).toEqual(['c', 'b', 'e', 'a', 'd']);
  });
});

describe('Umriss eines Raums aus mehreren Rechtecken', () => {
  it('L-Raum aus zwei Rechtecken: nur Außenkanten, keine Linie dazwischen', () => {
    // unten 4 × 2, darauf 3 × 1 (rechts bündig): die gemeinsame Kante y = 2 von x 1…4 ist keine Wand
    const d = roomOutlinePath([[0, 0, 4, 2], [1, 2, 4, 3]]);
    expect(d).not.toMatch(/M1 -2H4/);
    expect(d).toContain('M0 -2H1');
    expect(d).toContain('M1 -3H4');
    expect(d).toContain('M0 0H4');
    // Umfang = 4 + 2 + 1 + 1 + 3 + 3 = 14
    const len = [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)([HV])(-?[\d.]+)/g)].reduce((s, m) => s + Math.abs(Number(m[4]) - Number(m[3] === 'H' ? m[1] : m[2])), 0);
    expect(len).toBeCloseTo(14, 6);
  });
  it('ein Rechteck: vier Kanten', () => {
    expect(roomOutlinePath([[0, 0, 2, 3]]).match(/M/g)).toHaveLength(4);
  });
});
