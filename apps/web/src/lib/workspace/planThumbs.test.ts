import { describe, expect, it } from 'vitest';
import { commonFrame, fpVariantShape, frameViewBox, mainAxisAngle, orient, pxPerMetre, ringsBounds, scaleBarMetres, shapeBounds, wallRing, type ThumbShape } from './planThumbs';
import { nextSectionOnClick } from './sectionFocus.svelte';
import { countByUnitType, entryArrow, filterPatterns, previewBounds, roomArea, type CatalogPattern } from './patternLibrary';
import type { FpVariant } from './floorPlanDto';
import type { Ring } from './floorPlan';

const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1]
];
const shape = (outline: Ring): ThumbShape => ({ outline: [outline], units: [], cores: [], walls: [] });

describe('Vorschaubilder: gemeinsamer Maßstab', () => {
  it('ein Rahmen für alle: größte Ausdehnung + Rand, Seitenverhältnis des Bildfelds', () => {
    const f = commonFrame([ringsBounds([rect(0, 0, 30, 13)]), ringsBounds([rect(0, 0, 12, 12)])], 16 / 10, 1);
    expect(f.w).toBeCloseTo(32);
    expect(f.h).toBeCloseTo(20);
    // tiefe Abschnitte bestimmen die Höhe, das Seitenverhältnis bleibt
    const g = commonFrame([ringsBounds([rect(0, 0, 10, 25)])], 16 / 10, 1);
    expect(g.h).toBeCloseTo(27);
    expect(g.w / g.h).toBeCloseTo(1.6);
  });

  it('gleicher Rahmen → gleicher Maßstab (px je m), unabhängig von der Größe des einzelnen Grundrisses', () => {
    const small = shapeBounds(shape(rect(0, 0, 10, 12)));
    const big = shapeBounds(shape(rect(0, 0, 30, 13)));
    const f = commonFrame([small, big], 16 / 10);
    const a = frameViewBox(small, f);
    const b = frameViewBox(big, f);
    expect(a.w).toBe(b.w);
    expect(a.h).toBe(b.h);
    expect(pxPerMetre(f, 160)).toBeCloseTo(160 / f.w);
    // zentriert (SVG-y gespiegelt)
    expect(a.x + a.w / 2).toBeCloseTo(5);
    expect(a.y + a.h / 2).toBeCloseTo(-6);
  });

  it('ohne Zeichnung ein Ersatzrahmen statt 0 × 0', () => {
    const f = commonFrame([null], 2);
    expect(f.w).toBeGreaterThan(0);
    expect(f.h).toBeGreaterThan(0);
  });

  it('Hauptachse: längste Kante waagrecht, nicht gestreckt (Abmessungen bleiben)', () => {
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const r: Ring = rect(0, 0, 30, 12).map(([x, y]) => [x * c - y * s, x * s + y * c]);
    expect(mainAxisAngle([r])).toBeCloseTo(Math.PI / 6);
    const b = shapeBounds(orient(shape(r)))!;
    expect(b.maxX - b.minX).toBeCloseTo(30);
    expect(b.maxY - b.minY).toBeCloseTo(12);
  });

  it('Maßstabsbalken: runde Länge um ein Viertel der Rahmenbreite', () => {
    expect(scaleBarMetres(32)).toBe(5);
    expect(scaleBarMetres(20)).toBe(5);
    expect(scaleBarMetres(90)).toBe(20);
    expect(scaleBarMetres(3)).toBe(1);
  });

  it('Wand mit echter Dicke um die Achse', () => {
    const w = wallRing({ x: 0, y: 0 }, { x: 4, y: 0 }, 0.3);
    const b = ringsBounds([w])!;
    expect(b.maxX - b.minX).toBeCloseTo(4);
    expect(b.maxY - b.minY).toBeCloseTo(0.3);
  });

  it('Typengrundriss: Wände, Wohnungen (Typ), Kerne aus dem Generator-Ergebnis', () => {
    const v = {
      outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }],
      units: [{ index: 0, unitType: '3Zi', polygon: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] }],
      walls: [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, thicknessM: 0.5, kind: 'outer' }, { a: { x: 8, y: 0 }, b: { x: 8, y: 12 }, thicknessM: 0, kind: 'inner' }],
      cores: [{ stair: [{ x: 9, y: 0 }, { x: 11, y: 0 }, { x: 11, y: 5 }], landing: [] }]
    } as unknown as FpVariant;
    const s = fpVariantShape(v);
    expect(s.outline).toHaveLength(1);
    expect(s.units[0].type).toBe('2-bed');
    expect(s.walls).toHaveLength(1); // Wand ohne Dicke entfällt
    expect(s.cores).toHaveLength(1); // leere Podestfläche entfällt
  });
});

describe('Hausabschnitt per Klick', () => {
  const base = { prevSelectedId: 'b1', clickedId: 'b1', hitBlock: 2, blockCount: 4 };
  it('erster Klick wählt das Gebäude, der zweite den Abschnitt unter dem Mauszeiger', () => {
    expect(nextSectionOnClick({ ...base, prevSelectedId: null })).toBeNull();
    expect(nextSectionOnClick({ ...base, prevSelectedId: 'b0' })).toBeNull();
    expect(nextSectionOnClick(base)).toBe(2);
  });
  it('ohne Treffer, mit nur einem Abschnitt oder ungültigem Index: kein Abschnitt', () => {
    expect(nextSectionOnClick({ ...base, hitBlock: null })).toBeNull();
    expect(nextSectionOnClick({ ...base, blockCount: 1, hitBlock: 0 })).toBeNull();
    expect(nextSectionOnClick({ ...base, hitBlock: 7 })).toBeNull();
    expect(nextSectionOnClick({ ...base, clickedId: null })).toBeNull();
  });
});

describe('Grundrissbibliothek', () => {
  const p = (id: string, unitTypes: string[], slotKinds: string[], label_de: string): CatalogPattern => ({
    id,
    label_de,
    family: 'DURCHWOHNEN',
    unitTypes,
    slotKinds,
    typologies: [],
    modes: [],
    requires: '',
    source_de: null,
    freisitz: null,
    kitchenVariants: [],
    preview: null
  });
  const list = [p('Z2-3Zi-WK-a', ['3Zi'], ['dual'], 'Wohnküche an der Fassade'), p('LG-2Zi-a', ['2Zi'], ['single'], 'Laubengang, Diele'), p('X-2Zi-any', ['2Zi'], [], 'für alle Feldarten')];

  it('filtert nach Wohnungstyp, Feldart (Muster ohne Feldart passen immer) und Suchtext ohne Akzente', () => {
    expect(filterPatterns(list, { query: '', unitType: '2Zi', slotKind: null }).map((x) => x.id)).toEqual(['LG-2Zi-a', 'X-2Zi-any']);
    expect(filterPatterns(list, { query: '', unitType: null, slotKind: 'dual' }).map((x) => x.id)).toEqual(['Z2-3Zi-WK-a', 'X-2Zi-any']);
    expect(filterPatterns(list, { query: 'wohnkuche fassade', unitType: null, slotKind: null }).map((x) => x.id)).toEqual(['Z2-3Zi-WK-a']);
    expect(filterPatterns(list, { query: 'lg-2zi', unitType: null, slotKind: null }).map((x) => x.id)).toEqual(['LG-2Zi-a']);
  });

  it('zählt Muster je Wohnungstyp', () => {
    expect(countByUnitType(list)).toEqual({ '3Zi': 1, '2Zi': 2 });
  });

  it('Fläche und Ausdehnung der Beispielgrundrisse', () => {
    expect(roomArea([[0, 0, 2, 3], [2, 0, 3, 1]])).toBeCloseTo(7);
    expect(previewBounds({ field: { w: 9, d: 11.5, variant: 'dual', label_de: '' }, rooms: [], voids: [], shafts: [] })).toEqual({ minX: 0, minY: 0, maxX: 9, maxY: 11.5 });
  });

  it('Eingangspfeil: von außen auf die Wohnungstür, in der Ausdehnung enthalten', () => {
    // Eingang in der rechten Seitenwand (x = 9), Richtung ins Innere nach links
    const pv = { field: { w: 9, d: 11.5, variant: 'dual', label_de: '' }, rooms: [], voids: [], shafts: [], entry: { x: 9, y: 6, dx: -1, dy: 0 } };
    expect(previewBounds(pv)).toEqual({ minX: 0, minY: 0, maxX: 10.5, maxY: 11.5 });
    const a = entryArrow(pv.entry);
    // Schaft beginnt 1,5 m vor der Wand, Spitze auf der Wand (SVG: y negativ)
    expect(a.shaft).toBe('M10.5 -6L9.6 -6');
    expect(a.head).toBe('M9 -6L9.6 -5.62L9.6 -6.38Z');
  });
});
