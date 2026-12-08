import { describe, expect, it } from 'vitest';
import type { PtM } from '../workspace/floorPlanDto';
import { composeFacade, emptyMeshes, emptyRecord, FACADE_LINES, type FacadeLayout, type FormatStats } from './facade3d';
import { BALCONY, archInfill, balconyParts, cleanParts, inOutline, partOutline, resolveDesign, resolveParts, type FacadeDesign, type PartBox, type SymPart } from './facadeDesign';
import * as facadeDesignModule from './facadeDesign';
import { elevationViews } from './facadeElevation';
import { facadeStats, openingMaterials } from './facadeStats';

const S = { x: 0, y: -1 }, N = { x: 0, y: 1 };
const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const FLOORS = [0, 3, 6].map((z) => ({ z, h: 3, commercial: false }));
/** Südseite: zwei Fenster; Nordseite: Fenstertür mit Balkon davor */
const layout: FacadeLayout = {
  outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }],
  openings: [
    { kind: 'window', a: { x: 2, y: 0 }, b: { x: 3.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 8, y: 0 }, b: { x: 9.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'french', a: { x: 9, y: 12 }, b: { x: 10.26, y: 12 }, n: N, sill: 0, height: 2.26 },
  ],
  freisitze: [{ kind: 'balcony', a: { x: 8, y: 12 }, b: { x: 11.2, y: 12 }, n: N, depth: 1.6 }],
  cores: [],
  galleries: [],
  facadeEdges: [],
  source: 'variant',
};
function build(d: FacadeDesign, stats?: FormatStats) {
  const design = resolveDesign({ style: 'render', ...d });
  const rec = emptyRecord(design);
  const m = composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), stats, true, rec);
  return { design, rec, m };
}
const area = (ring: readonly [number, number][]) => Math.abs(ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * p[1], 0)) / 2;
const box = (shape: SymPart['shape'], extra: Partial<SymPart> = {}): PartBox => ({ part: { id: 'p', name: 'p', mat: 'glass', x: [] as never, z: [] as never, y: [] as never, shape, ...extra }, x0: 0, x1: 1.2, z0: 0, z1: 1.6, y0: 0, y1: 0.1, yt0: 0, yt1: 0.1 });

describe('Bögen und freie Umrisse (Dok. 76 §17)', () => {
  it('Bogen und Bogenausschnitt ergänzen sich zum Rechteck; Halbkreis ohne Angabe, Stich begrenzt auf die Höhe', () => {
    const arch = partOutline(box('arch'))!, hole = partOutline(box('archHole'))!;
    // Halbellipse mit 20 Strecken: Fläche knapp unter π/2 · a · b
    expect(area(arch)).toBeCloseTo(1.2 * 1.0 + (Math.PI / 2) * 0.6 * 0.6, 1);
    expect(area(arch) + area(hole)).toBeCloseTo(1.2 * 1.6, 6);
    expect(inOutline(arch, 0.6, 1.55)).toBe(true);
    expect(inOutline(arch, 0.05, 1.55)).toBe(false);
    expect(inOutline(hole, 0.05, 1.55)).toBe(true);
    // flacher Bogen
    const flat = partOutline(box('arch', { rise: 0.2 }))!;
    expect(Math.max(...flat.map((p) => p[1]))).toBeCloseTo(1.6, 6);
    expect(area(flat)).toBeGreaterThan(area(arch));
    expect(Math.max(...partOutline(box('arch', { rise: 99 }))!.map((p) => p[1]))).toBeCloseTo(1.6, 6);
    expect(partOutline(box(undefined))).toBeNull();
    expect(partOutline(box('round'))).toBeNull();
  });

  it('freier Umriss: auf den Rahmen gespannt, Umlaufsinn vereinheitlicht; fremde Daten ohne drei Punkte bleiben ein Quader', () => {
    const tri: [number, number][] = [[0, 0], [1, 0], [0.5, 1]];
    const a = partOutline(box('poly', { pts: tri }))!;
    expect(a).toEqual([[0, 0], [1.2, 0], [0.6, 1.6]]);
    // umgekehrt eingegeben: gleiche Fläche, Umlaufsinn wieder gegen den Uhrzeigersinn
    const rev = partOutline(box('poly', { pts: [...tri].reverse() }))!;
    expect(rev.reduce((t, p, i) => t + p[0] * rev[(i + 1) % rev.length]![1] - rev[(i + 1) % rev.length]![0] * p[1], 0)).toBeGreaterThan(0);
    expect(area(rev)).toBeCloseTo(area(a), 9);
    const full = [{ at: 'start', d: 0 }, { at: 'end', d: 0 }];
    const c = cleanParts([
      { id: 'a', name: 'A', mat: 'glass', x: full, z: full, y: full, shape: 'poly', pts: [[0, 0], [1, 0]] },
      { id: 'b', name: 'B', mat: 'glass', x: full, z: full, y: full, shape: 'poly', pts: [[0, 0], [9, 0], [0.5, 'x'], [0.5, 1]] },
      { id: 'c', name: 'C', mat: 'glass', x: full, z: full, y: full, shape: 'arch', rise: 0.001 },
    ])!;
    expect(c[0]!.shape).toBeUndefined();
    expect(c[1]!.pts).toEqual([[0, 0], [2, 0], [0.5, 1]]);
    expect(c[2]!.rise).toBe(0.02);
  });

  it('Bogenfenster: die Zwickel zählen als Wand, im 3D liegen sie in der Wandschicht, die Kante folgt dem Bogen', () => {
    const base = resolveDesign({ style: 'render' });
    const sym = [...base.groups['window:m']!, archInfill()];
    const plain = build({});
    const arched = build({ groups: { 'window:m': sym } });
    // Materialanteile der Öffnung: Wand in der Öffnung = Fläche der Zwickel
    const parts = resolveParts(sym, 1.26, 1.38, 0.16, { guard: false, sill: true });
    const hole = partOutline(parts.find((b) => b.part.shape === 'archHole')!)!;
    const r = openingMaterials(parts, 1.26, 1.38, 'plaster_white');
    expect(r.inside.get('plaster_white')).toBeCloseTo(area(hole), 1);
    // 3D: mehr Wanddreiecke, mehr Kantenlinien (Bogen statt gerader Sturz)
    expect(arched.m.plaster_white!.length).toBeGreaterThan(plain.m.plaster_white!.length);
    expect(arched.m[FACADE_LINES]!.length).toBeGreaterThan(plain.m[FACADE_LINES]!.length);
    // Kennzahlen: Fensterfläche (Rohbaumaß) bleibt, die Summe der Materialien ist weiter die Fassadenfläche
    const a = facadeStats(arched.rec, arched.design, 0), p = facadeStats(plain.rec, plain.design, 0);
    expect(a.total.windows).toBeCloseTo(p.total.windows, 6);
    expect(a.materials.reduce((s, x) => s + x.area, 0)).toBeCloseTo(a.total.facade, 1);
    expect(a.materials.find((x) => x.mat === 'glass')!.area).toBeLessThan(p.materials.find((x) => x.mat === 'glass')!.area);
    // Ansicht zeichnet den Bogen als Vieleck
    const south = elevationViews(arched.rec, arched.design, 0).find((v) => v.dir.y < -0.9)!;
    expect(south.prims.some((q) => q.rings[0]!.length > 10)).toBe(true);
  });
});

describe('Balkon als Symbol (Dok. 76 §17)', () => {
  it('ohne Bearbeitung bleibt der eingebaute Balkon; das Symbol folgt dem Geländer der Gestaltung', () => {
    const stats: FormatStats = new Map();
    const { rec, design } = build({}, stats);
    expect(rec.slabs).toHaveLength(2);
    expect(rec.openings.some((o) => o.kind === 'balcony')).toBe(false);
    // Formate für den Editor: zwei Balkone (über dem Erdgeschoss), mit Auskragung
    expect([...stats.get(BALCONY)!.values()]).toEqual([{ w: expect.closeTo(3.2, 6), h: 3, sill: 0, count: 2, depth: 1.6 }]);
    expect(design.groups[BALCONY]!.some((p) => p.mat === 'railGlass')).toBe(true);
    expect(resolveDesign({ railing: 'bars' }).groups[BALCONY]!.some((p) => p.repeat)).toBe(true);
    expect(resolveDesign({ railing: 'solid' }).groups[BALCONY]!.some((p) => p.mat === '@wall')).toBe(true);
    for (const r of ['glass', 'bars', 'solid'] as const) expect(resolveParts(balconyParts(r), 3.2, 3, 1.6, { guard: true, sill: true }).length).toBeGreaterThan(3);
  });

  it('bearbeitet: Bauteile statt Platte und Geländer, in Ansicht und Kennzahlen ohne Loch in der Wand', () => {
    // Platte in Holz, Brüstung vorn geschlossen im Wandmaterial
    const own = balconyParts('glass').filter((p) => !p.name.startsWith('Glass front')).map((p) => (p.name === 'Balcony slab' ? { ...p, mat: 'timber' } : p));
    const plain = build({});
    const { rec, m, design } = build({ groups: { [BALCONY]: own } });
    expect(design.custom.has(BALCONY)).toBe(true);
    expect(rec.slabs).toHaveLength(0);
    const b = rec.openings.filter((o) => o.kind === 'balcony');
    expect(b).toHaveLength(2);
    expect(b.every((o) => o.face === null && o.depth === 1.6 && o.z0 > 0)).toBe(true);
    expect(m.timber!.length).toBeGreaterThan(0);
    // Platte reicht 1,6 m vor die Rohbaukante (Nordseite y = 12)
    const ys = m.timber!.filter((_, i) => i % 3 === 2).map((z) => -z);
    expect(Math.max(...ys)).toBeCloseTo(13.6, 6);
    expect(Math.min(...ys)).toBeCloseTo(12, 6);
    // Kennzahlen der Wand unverändert
    const a = facadeStats(rec, design, 0), p = facadeStats(plain.rec, plain.design, 0);
    expect(a.total).toEqual(p.total);
    expect(a.formats).toEqual(p.formats);
    // Nordansicht reicht bis zur Vorderkante und zeigt die Platte
    const north = elevationViews(rec, design, 0).find((v) => v.dir.y > 0.9)!;
    expect(north.prims.some((q) => q.fill.toLowerCase().startsWith('#b'))).toBe(true);
  });

  it('eigener Balkon je Bereich: nur die Straßenseite bekommt ihn', () => {
    const own = balconyParts('solid');
    const frontAt = (_p: PtM, n: PtM) => (n.y > 0.5 ? ('street' as const) : ('court' as const));
    const design = resolveDesign({ style: 'render', scopes: { street: { groups: { [BALCONY]: own } } } });
    const rec = emptyRecord(design);
    composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, rec, { frontAt });
    expect(rec.openings.filter((o) => o.kind === 'balcony')).toHaveLength(2);
    const other = emptyRecord(design);
    composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, other, { frontAt: () => 'court' });
    expect(other.openings.filter((o) => o.kind === 'balcony')).toHaveLength(0);
    expect(other.slabs).toHaveLength(2);
  });
});

describe('einfache Wahlen (Dok. 76 §18)', () => {
  it('Rahmenfarbe tauscht die Rahmen aller Symbole, auch der bearbeiteten und der Bereiche; ohne Angabe gilt der Stil', () => {
    const plain = resolveDesign({ style: 'render' });
    expect(plain.frame).toBeNull();
    expect(plain.groups['window:m']!.some((p) => p.mat === 'frame')).toBe(true);
    const own = plain.groups['door']!.map((p) => ({ ...p }));
    const d = resolveDesign({ style: 'render', frame: 'frame_wood', groups: { door: own }, scopes: { base: { groups: { 'window:m': plain.groups['window:m']! } } } });
    expect(d.frame).toBe('frame_wood');
    for (const parts of [d.groups['window:m']!, d.groups['french:l']!, d.groups.door!, d.scopes.base!.groups['window:m']!]) {
      expect(parts.some((p) => p.mat === 'frame')).toBe(false);
      expect(parts.some((p) => p.mat === 'frame_wood')).toBe(true);
    }
    // Glas, Geländer und Fensterbank bleiben
    expect(d.groups['window:m']!.map((p) => p.mat).filter((m) => m !== 'frame_wood').sort()).toEqual(plain.groups['window:m']!.map((p) => p.mat).filter((m) => m !== 'frame').sort());
    expect(resolveDesign({ frame: 'glass' }).frame).toBeNull();
    // Geometrie: Rahmen liegen im neuen Material
    const m = build({ frame: 'frame_wood' }).m;
    expect(m.frame_wood!.length).toBeGreaterThan(0);
    expect(m.frame).toBeUndefined();
  });

  it('Bogenfenster: Fenster und Fenstertüren bekommen die Wandfüllung über dem Bogen, Türen und Balkon nicht', () => {
    const d = resolveDesign({ style: 'render', arched: true });
    for (const g of ['window:s', 'window:m', 'window:l', 'french:m']) expect(d.groups[g]!.filter((p) => p.shape === 'archHole')).toHaveLength(1);
    for (const g of ['door', 'entrance', 'stair', 'shop', BALCONY]) expect(d.groups[g]!.some((p) => p.shape === 'archHole')).toBe(false);
    // feste Kennung: die Auswahl im Editor bleibt über Änderungen stabil
    expect(resolveDesign({ arched: true }).groups['window:m']!.at(-1)!.id).toBe('arch_infill');
    // schon rund oder mit Bogen bearbeitet: nichts doppelt
    const round = resolveDesign({ arched: true, groups: { 'window:m': [...d.groups['window:m']!] } });
    expect(round.groups['window:m']!.filter((p) => p.shape === 'archHole')).toHaveLength(1);
    expect(build({ arched: true }).m[FACADE_LINES]!.length).toBeGreaterThan(build({}).m[FACADE_LINES]!.length);
  });

  it('Sonnenschutz „keiner“: leere Seitenliste nimmt ihn überall weg', () => {
    const all = build({ style: 'awning' });
    const none = build({ style: 'awning', shade: { sides: [] } });
    expect(all.m.textile_green!.length).toBeGreaterThan(0);
    expect(none.m.textile_green).toBeUndefined();
  });
});

describe('weitere Stile und selbsttätige Regeln (Dok. 76 §19)', () => {
  it('zwanzig Stile mit eindeutigen Kennungen; sechs bringen eine eigene Ordnung mit, alle lassen sich auflösen und bauen', () => {
    const { FACADE_STYLES, MAIN_STYLES } = facadeDesignModule;
    // Dok. 94: vier Stile mit Fensterformat und Teilung dazu, zwei davon unter den Hauptstilen
    expect(FACADE_STYLES).toHaveLength(20);
    expect(new Set(FACADE_STYLES.map((s) => s.id)).size).toBe(20);
    expect(MAIN_STYLES).toBe(8);
    expect(FACADE_STYLES.filter((s) => s.preset).map((s) => s.id)).toEqual(['brick_low', 'render_low', 'classic', 'brick_arched', 'base_brick', 'top_metal']);
    for (const st of FACADE_STYLES) {
      // Stil samt seiner Ordnung, wie die einfache Ansicht ihn schreibt
      const { m, design } = build({ style: st.id, ...(st.preset ?? {}) });
      expect([st.id, design.style, Object.keys(m).length > 3]).toEqual([st.id, st.id, true]);
    }
    const classic = resolveDesign({ style: 'classic', ...FACADE_STYLES.find((s) => s.id === 'classic')!.preset });
    expect(Object.keys(classic.trims).sort()).toEqual(['band', 'cornice', 'plinth']);
    expect(resolveDesign({ style: 'brick_arched', arched: true }).arched).toBe(true);
  });

  it('unveränderte Symbole kommen als dasselbe Feld zurück (daran erkennt der Zusammenbau den festen Balkon)', () => {
    const d = resolveDesign({ style: 'render' });
    for (const side of ['N', 'E', 'S', 'W'] as const) expect(facadeDesignModule.partsFor(d, BALCONY, 'regular', side)).toBe(d.groups[BALCONY]);
    // Stil mit Sonnenschutz: an der Nordseite gefiltert, an der Südseite unverändert
    const a = resolveDesign({ style: 'awning' });
    expect(facadeDesignModule.partsFor(a, 'window:m', 'regular', 'S')).toBe(a.groups['window:m']);
    expect(facadeDesignModule.partsFor(a, 'window:m', 'regular', 'N')).not.toBe(a.groups['window:m']);
  });
});
