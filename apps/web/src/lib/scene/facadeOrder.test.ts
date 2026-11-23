import { describe, expect, it } from 'vitest';
import type { PtM } from '../workspace/floorPlanDto';
import { composeFacade, emptyMeshes, emptyRecord, type FacadeContext, type FacadeLayout } from './facade3d';
import { designPrompt, partsFor, resolveDesign, shadeParts, sideOf, wallFor, wallMats, type FacadeDesign } from './facadeDesign';
import { elevationViews } from './facadeElevation';
import { facadeStats } from './facadeStats';

const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
const FLOORS = [0, 3, 6, 9].map((z) => ({ z, h: 3, commercial: false }));
const S = { x: 0, y: -1 }, N = { x: 0, y: 1 };
/** Südseite: drei Fenster und eine Fenstertür; Nordseite: zwei Fenster */
const layout: FacadeLayout = {
  outline,
  openings: [
    { kind: 'window', a: { x: 2, y: 0 }, b: { x: 3.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 6, y: 0 }, b: { x: 7.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 10, y: 0 }, b: { x: 11.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'french', a: { x: 14, y: 0 }, b: { x: 15.26, y: 0 }, n: S, sill: 0, height: 2.26 },
    { kind: 'window', a: { x: 4, y: 12 }, b: { x: 5.26, y: 12 }, n: N, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 12, y: 12 }, b: { x: 13.26, y: 12 }, n: N, sill: 0.9, height: 1.38 },
  ],
  freisitze: [],
  cores: [],
  galleries: [],
  facadeEdges: [],
  source: 'variant',
};

function build(d: FacadeDesign, rotation = 0, ctx: Pick<FacadeContext, 'frontAt' | 'noiseAt'> = {}) {
  const design = resolveDesign({ style: 'render', parapet: 0.4, ...d });
  const rec = emptyRecord(design);
  const m = composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, rec, { rotation, ...ctx });
  return { design, rec, m };
}
const count = (tri: readonly number[] | undefined) => (tri?.length ?? 0) / 9;

describe('Fassadenordnung (Dok. 76 §13)', () => {
  it('Seite einer Fläche folgt der Drehung des Gebäudes', () => {
    expect(sideOf(S)).toBe('S');
    expect(sideOf(N)).toBe('N');
    expect(sideOf({ x: 1, y: 0 })).toBe('E');
    expect(sideOf(S, 180)).toBe('N');
  });

  it('Zonen: Erdgeschoss und oberstes Geschoss bekommen ihr eigenes Wandmaterial, die Regelgeschosse das des Gebäudes', () => {
    const { rec, m, design } = build({ scopes: { base: { wall: 'brick_dark' }, top: { wall: 'metal_dark' } } });
    const matAt = (z: number) => [...new Set(rec.walls.filter((w) => w.z0 === z).map((w) => w.mat))];
    expect(matAt(0)).toEqual(['brick_dark']);
    expect(matAt(3)).toEqual(['plaster_white']);
    expect(matAt(6)).toEqual(['plaster_white']);
    expect(matAt(9)).toEqual(['metal_dark']);
    // Attika gehört zum obersten Geschoss
    expect(new Set(rec.parapets.map((p) => p.mat))).toEqual(new Set(['metal_dark']));
    expect(rec.openings.filter((o) => o.floorZ === 0).every((o) => o.zone === 'base')).toBe(true);
    expect(rec.openings.filter((o) => o.floorZ === 9).every((o) => o.zone === 'top')).toBe(true);
    expect(count(m.brick_dark)).toBeGreaterThan(0);
    expect(count(m.metal_dark)).toBeGreaterThan(0);
    expect(wallMats(design).sort()).toEqual(['brick_dark', 'metal_dark', 'plaster_white']);
    // Kennzahlen: Summe der Materialien bleibt die Fassadenfläche
    const st = facadeStats(rec, design, 0);
    expect(st.materials.reduce((s, x) => s + x.area, 0)).toBeCloseTo(st.total.facade, 1);
    expect(st.materials.find((x) => x.mat === 'brick_dark')!.area).toBeGreaterThan(100);
  });

  it('Seiten: eigenes Wandmaterial je Himmelsrichtung; die Zone geht vor', () => {
    const { rec, design } = build({ scopes: { N: { wall: 'timber' }, top: { wall: 'metal_dark' } } });
    const north = rec.walls.filter((w) => w.face.n.y === 1);
    expect(new Set(north.filter((w) => w.z0 < 9).map((w) => w.mat))).toEqual(new Set(['timber']));
    expect(new Set(north.filter((w) => w.z0 === 9).map((w) => w.mat))).toEqual(new Set(['metal_dark']));
    expect(wallFor(design, 'regular', 'S')).toBe('plaster_white');
    // gedreht um 180°: dieselbe Fläche ist jetzt die Südseite
    const turned = build({ scopes: { N: { wall: 'timber' } } }, 180);
    expect(new Set(turned.rec.walls.filter((w) => w.face.n.y === -1).map((w) => w.mat))).toEqual(new Set(['timber']));
  });

  it('Symbol je Zone: geänderte Gruppe gilt nur im Erdgeschoss', () => {
    const base = resolveDesign({ style: 'render' });
    const own = base.groups['window:m']!.filter((p) => !p.name.startsWith('Sill'));
    const { design } = build({ scopes: { base: { groups: { 'window:m': own } } } });
    expect(partsFor(design, 'window:m', 'base', 'S')).toHaveLength(own.length);
    expect(partsFor(design, 'window:m', 'regular', 'S')).toHaveLength(base.groups['window:m']!.length);
    expect(partsFor(design, 'window:m', 'top', 'N')).toBe(design.groups['window:m']);
  });

  it('Sonnenschutz nur an Süd und West: Markisen nur an den Fenstern der Südseite', () => {
    // ohne Angabe sitzt der Sonnenschutz an Ost, Süd und West; „überall“ braucht alle vier Seiten
    const all = build({ style: 'awning', shade: { sides: ['N', 'E', 'S', 'W'] } });
    const rule = build({ style: 'awning', shade: { sides: ['S', 'W'] } });
    expect(count(build({ style: 'awning' }).m.textile_green)).toBe(count(rule.m.textile_green));
    // Stil „Markisen“: Fenster 3 × 4 Süd + 4 Fenstertüren Süd + 2 × 4 Nord = 24 Markisen, mit Regel nur die 16 der Südseite
    const awnings = (b: typeof all) => count(b.m.textile_green);
    expect(awnings(rule) / awnings(all)).toBeCloseTo(16 / 24, 6);
    // ergänzen: Stil ohne Sonnenschutz bekommt an Süd Raffstorekästen
    const add = build({ style: 'render', shade: { sides: ['S'], add: 'blind' } });
    expect(partsFor(add.design, 'window:m', 'regular', 'S').filter((p) => p.tag === 'shade')).toHaveLength(shadeParts('blind').length);
    expect(partsFor(add.design, 'window:m', 'regular', 'N').some((p) => p.tag === 'shade')).toBe(false);
    // Hauseingang und Treppenhausfenster bekommen keinen
    expect(partsFor(add.design, 'entrance', 'base', 'S').some((p) => p.tag === 'shade')).toBe(false);
  });

  it('Gliederung: Sockel, Geschossband, Lisenen und Gesims liegen vor der Wand und sparen die Öffnungen aus', () => {
    const { rec, design, m } = build({ trims: { plinth: { mat: 'concrete', size: 0.9, out: 0.03 }, band: { mat: 'stone', size: 0.25, out: 0.03 }, pilaster: { mat: 'brick_light', size: 0.3, out: 0.04 }, cornice: { mat: 'metal_light', size: 0.3, out: 0.12 } } });
    const of = (k: string) => rec.trims.filter((t) => t.kind === k);
    // Sockel nur im Erdgeschoss, an der Südseite um die Fenstertür herum (zwei Stücke), sonst je Seite eines
    expect(of('plinth').every((t) => t.z0 === 0 && t.z1 === 0.9)).toBe(true);
    const south = (k: string) => of(k).filter((t) => t.face.n.y === -1);
    expect(south('plinth')).toHaveLength(2);
    expect(south('plinth').some((t) => t.s0 < 14.5 && t.s1 > 14.5)).toBe(false);
    // Geschossbänder an drei Deckenebenen, durchlaufend
    expect([...new Set(of('band').map((t) => t.z1))].sort((a, b) => a - b)).toEqual([3, 6, 9]);
    expect(south('band').every((t) => t.s1 - t.s0 > 20)).toBe(true);
    // Lisenen: zwischen den vier Öffnungen drei Achsen und zwei Ecken je Geschoss
    expect(south('pilaster')).toHaveLength(5 * 4);
    expect(south('pilaster').filter((t) => t.z0 === 3).map((t) => Math.round(((t.s0 + t.s1) / 2) * 100) / 100).sort((a, b) => a - b).slice(1, 4)).toEqual([4.63, 8.63, 12.63]);
    // Gesims unter der Dachkante
    expect(of('cornice').every((t) => t.z1 === 12 && t.z0 === 11.7)).toBe(true);
    for (const k of ['concrete', 'stone', 'brick_light', 'metal_light']) expect(count(m[k])).toBeGreaterThan(0);
    // keine Gliederung über einer Öffnung
    for (const t of rec.trims) for (const c of rec.cuts) if (c.face === t.face) expect(Math.min(t.s1, c.s1) - Math.max(t.s0, c.s0) > 1e-3 && Math.min(t.z1, c.z1) - Math.max(t.z0, c.z0) > 1e-3).toBe(false);
    // Ansichten zeichnen sie, Kennzahlen zählen sie
    const views = elevationViews(rec, design, 0);
    expect(views[0]!.prims.length).toBeGreaterThan(rec.trims.filter((t) => t.face.n.y === -1).length);
    const st = facadeStats(rec, design, 0);
    expect(st.materials.find((x) => x.mat === 'stone')!.area).toBeGreaterThan(10);
    expect(designPrompt(design)).toContain('storey bands');
  });

  it('Straße und Hof: eigenes Wandmaterial und Symbol je Lage; die Zone geht vor, die Himmelsrichtung dahinter', () => {
    // Straße im Süden: alles mit Normale nach Süden ist Straßenseite
    const frontAt = (_p: PtM, n: PtM) => (n.y < -0.5 ? ('street' as const) : ('court' as const));
    const { rec, design } = build({ scopes: { street: { wall: 'brick_red' }, court: { wall: 'timber' }, S: { wall: 'stone' }, top: { wall: 'metal_dark' } } }, 0, { frontAt });
    const south = rec.walls.filter((w) => w.face.n.y === -1), north = rec.walls.filter((w) => w.face.n.y === 1);
    expect(new Set(south.filter((w) => w.z0 < 9).map((w) => w.mat))).toEqual(new Set(['brick_red']));
    expect(new Set(north.filter((w) => w.z0 < 9).map((w) => w.mat))).toEqual(new Set(['timber']));
    expect(new Set(south.filter((w) => w.z0 === 9).map((w) => w.mat))).toEqual(new Set(['metal_dark']));
    expect(rec.openings.filter((o) => o.n.y === -1).every((o) => o.front === 'street')).toBe(true);
    expect(wallFor(design, 'regular', 'S', 'street')).toBe('brick_red');
    // ohne Aussage zur Lage gilt die Himmelsrichtung
    expect(wallFor(design, 'regular', 'S', null)).toBe('stone');
    const none = build({ scopes: { street: { wall: 'brick_red' } } });
    expect(new Set(none.rec.walls.map((w) => w.mat))).toEqual(new Set(['plaster_white']));
  });

  it('Schallschutz: Prallscheibe nur an Fenstern lauter Fassaden, Schwelle wählbar', () => {
    // Süd sehr laut, Nord laut
    const noiseAt = (_p: PtM, n: PtM) => (n.y < -0.5 ? ('very_loud' as const) : n.y > 0.5 ? ('loud' as const) : ('quiet' as const));
    // ohne Angabe: selbsttätig ab „sehr laut“; `off` schaltet ab
    const off = build({ noise: { from: 'off' } }, 0, { noiseAt });
    expect(count(build({}, 0, { noiseAt }).m.railGlass)).toBe(count(build({ noise: { from: 'very_loud' } }, 0, { noiseAt }).m.railGlass));
    const loud = build({ noise: { from: 'loud' } }, 0, { noiseAt });
    const very = build({ noise: { from: 'very_loud' } }, 0, { noiseAt });
    const panes = (b: typeof off) => count(b.m.railGlass);
    // 6 Öffnungen je Geschoss × 4 Geschosse; die Fenstertüren haben schon eine Glasbrüstung
    expect(panes(loud) - panes(off)).toBeGreaterThan(0);
    expect((panes(very) - panes(off)) / (panes(loud) - panes(off))).toBeCloseTo(16 / 24, 6);
    expect(partsFor(loud.design, 'window:m', 'regular', 'N', null, true).filter((p) => p.tag === 'noise')).toHaveLength(3);
    expect(partsFor(loud.design, 'window:m', 'regular', 'N', null, false).some((p) => p.tag === 'noise')).toBe(false);
    expect(partsFor(loud.design, 'stair', 'regular', 'N', null, true).some((p) => p.tag === 'noise')).toBe(false);
    // Kennzahlen: Fenster an lauten Fassaden unabhängig von der Regel
    const st = facadeStats(off.rec, off.design, 0);
    expect(st.loud).toEqual({ count: 24, area: expect.closeTo(4 * (5 * 1.26 * 1.38 + 1.26 * 2.26), 2), known: true });
    expect(facadeStats(build({}).rec, off.design, 0).loud.known).toBe(false);
  });

  it('Lisenen stehen in allen Geschossen in denselben Achsen; die Kreuzung mit dem Band zählt nicht doppelt', () => {
    // Achsen aus den Öffnungen aller Geschosse der Fläche (hier in jedem Geschoss gleich; die Fenstertür ist höher als die Fenster)
    const l2 = layout;
    const design = resolveDesign({ style: 'render', trims: { pilaster: { mat: 'brick_light', size: 0.3, out: 0.04 } } });
    const rec = emptyRecord(design);
    composeFacade([{ layout: l2, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, rec);
    const south = rec.trims.filter((t) => t.face.n.y === -1);
    const at = (z: number) => south.filter((t) => t.z0 === z).map((t) => Math.round(t.s0 * 100)).sort((a, b) => a - b);
    for (const z of [3, 6, 9]) expect(at(z)).toEqual(at(0));
    // Kreuzung mit dem Band zählt nicht doppelt
    const both = build({ trims: { pilaster: { mat: 'brick_light', size: 0.3, out: 0.04 }, band: { mat: 'stone', size: 0.25, out: 0.03 } } });
    const st = facadeStats(both.rec, both.design, 0);
    expect(st.materials.reduce((s, x) => s + x.area, 0)).toBeCloseTo(st.total.facade, 1);
  });

  it('fremde Daten: ungültige Bereiche, Materialien und Maße werden verworfen bzw. begrenzt', () => {
    const d = resolveDesign({ scopes: { base: { wall: 'nope' }, X: { wall: 'timber' } } as never, trims: { band: { mat: 'nope', size: 99, out: -1 } } as never, shade: { sides: ['S', 'Q'] } as never });
    expect(d.scopes).toEqual({});
    expect(d.trims.band).toEqual({ mat: 'plaster_white', size: 1, out: 0.005 });
    expect(d.shade).toEqual({ sides: ['S'], add: undefined, mat: undefined });
    // ungültige Lärmangabe: es gilt die selbsttätige Regel
    expect(resolveDesign({ noise: { from: 'quiet' } } as never)).toMatchObject({ noise: { from: 'very_loud' }, ownNoise: false });
    expect(resolveDesign({ noise: { from: 'off' } })).toMatchObject({ noise: null, ownNoise: true });
    expect(resolveDesign({})).toMatchObject({ shade: { sides: ['E', 'S', 'W'] }, ownShade: false });
    expect(resolveDesign({ noise: { from: 'very_loud' } }).noise).toEqual({ from: 'very_loud' });
  });
});
