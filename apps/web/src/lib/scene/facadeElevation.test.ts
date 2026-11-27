import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fpModelToBuilding, type FpModel, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import { blockFloors, buildingFacade, composeFacade, emptyMeshes, emptyRecord, simpleFacade, type FacadeLayout, type FacadeRecord } from './facade3d';
import { resolveDesign, resolveParts } from './facadeDesign';
import { elevationSvg, elevationViews, niceScale } from './facadeElevation';
import { compassOf, distinctOpenings, facadeStats, openingMaterials } from './facadeStats';
import type { Block } from '../types';

const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
const FLOORS = [{ z: 0, h: 3, commercial: false }, { z: 3, h: 3, commercial: false }, { z: 6, h: 3, commercial: false }];
const S = { x: 0, y: -1 }, N = { x: 0, y: 1 };
/** Südseite: drei Fenster, eine Fenstertür; Nordseite: eine Loggia und ein breites Fenster */
const layout: FacadeLayout = {
  outline,
  openings: [
    { kind: 'window', a: { x: 2, y: 0 }, b: { x: 3.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 5, y: 0 }, b: { x: 6.26, y: 0 }, n: S, sill: 0.9, height: 1.38 },
    { kind: 'window', a: { x: 8, y: 0 }, b: { x: 8.885, y: 0 }, n: S, sill: 1.15, height: 1.135 },
    { kind: 'french', a: { x: 12, y: 0 }, b: { x: 13.26, y: 0 }, n: S, sill: 0, height: 2.26 },
    { kind: 'window', a: { x: 4, y: 12 }, b: { x: 6.1, y: 12 }, n: N, sill: 0.9, height: 1.38 },
  ],
  freisitze: [{ kind: 'loggia', a: { x: 10, y: 12 }, b: { x: 14, y: 12 }, n: N, depth: 1.6 }],
  cores: [],
  galleries: [],
  facadeEdges: [],
  source: 'variant',
};

/** Fläche der Dreiecke, deren Normale (Three: x, z, −y) in Richtung der gebäudelokalen Normale n zeigt */
function frontArea(tri: readonly number[], n: PtM, plane: number): number {
  const e = [n.x, 0, -n.y];
  let s = 0;
  for (let i = 0; i + 8 < tri.length; i += 9) {
    const a = [tri[i]!, tri[i + 1]!, tri[i + 2]!], b = [tri[i + 3]!, tri[i + 4]!, tri[i + 5]!], c = [tri[i + 6]!, tri[i + 7]!, tri[i + 8]!];
    const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    const cr = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const l = Math.hypot(cr[0]!, cr[1]!, cr[2]!);
    if (l < 1e-12) continue;
    const cx = (a[0]! + b[0]! + c[0]!) / 3, cy = -(a[2]! + b[2]! + c[2]!) / 3;
    if ((cr[0]! * e[0]! + cr[1]! * e[1]! + cr[2]! * e[2]!) / l > 0.99 && cx * n.x + cy * n.y > plane) s += l / 2;
  }
  return s;
}

function record(design = resolveDesign({ style: 'render', parapet: 0.4 })) {
  const rec = emptyRecord(design);
  const m = composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, rec);
  return { rec, m, design };
}

describe('Aufzeichnung der Fassade (Dok. 76 §12)', () => {
  it('Summe der Öffnungsflächen = ausgesparte Fläche der Wandschicht (gegen die Dreiecke des 3D geprüft)', () => {
    const { rec, m, design } = record();
    const T = design.reveal;
    const openings = rec.openings.reduce((s, o) => s + o.L * (o.z1 - o.z0), 0);
    const cuts = rec.cuts.reduce((s, c) => s + (c.s1 - c.s0) * (c.z1 - c.z0), 0);
    expect(rec.openings.every((o) => o.face)).toBe(true);
    expect(cuts).toBeCloseTo(openings, 6);
    // je Seite: Außenfläche der Wandschicht im 3D = Wandabschnitte mit Eckzuschlag − Aussparungen (Attika eigens)
    for (const n of [S, N, { x: 1, y: 0 }, { x: -1, y: 0 }]) {
      const walls = rec.walls.filter((w) => w.face.n.x === n.x && w.face.n.y === n.y).reduce((s, w) => s + (w.e1 - w.e0) * (w.z1 - w.z0), 0);
      const holes = rec.cuts.filter((c) => c.face.n.x === n.x && c.face.n.y === n.y).reduce((s, c) => s + (c.s1 - c.s0) * (c.z1 - c.z0), 0);
      const parapet = rec.parapets.filter((p) => p.face.n.x === n.x && p.face.n.y === n.y).reduce((s, p) => s + (p.e1 - p.e0) * design.parapet, 0);
      // Stirnseiten der beiden Nachbarflächen an den Ecken liegen in derselben Ebene: Wandschicht T × 9 m, Attika (0,14 m + T) × P
      const caps = 2 * (T * 9 + (0.14 + T) * design.parapet);
      // nur die Außenebene der Wandschicht (die Innenseite der Gegenwand zeigt in dieselbe Richtung)
      const plane = Math.max(...outline.map((q) => q.x * n.x + q.y * n.y)) + T / 2;
      expect([n.x, n.y, frontArea(m[design.wall]!, n, plane)]).toEqual([n.x, n.y, expect.closeTo(walls - holes + parapet + caps, 4)]);
    }
    // Südseite: 20 m + Ecken, 9 m hoch
    const south = rec.walls.filter((w) => w.face.n.y === -1);
    expect(south.reduce((s, w) => s + (w.e1 - w.e0) * (w.z1 - w.z0), 0)).toBeCloseTo((20 + 2 * T) * 9, 6);
    // je Geschoss alle Öffnungen: 5 Fenster/Türen + Loggia
    expect(rec.openings.length).toBe(3 * 6);
    expect(rec.levels.map((l) => l.z)).toEqual([0, 3, 6]);
    expect(rec.top).toBe(9);
  });

  it('Kennzahlen: Fassaden- und Fensterfläche je Himmelsrichtung, Materialien ergeben die Fassadenfläche', () => {
    const { rec, design } = record();
    const st = facadeStats(rec, design, 0);
    const P = design.parapet + 0.035;
    const southWin = 3 * (2 * 1.26 * 1.38 + 0.885 * 1.135 + 1.26 * 2.26);
    const s = st.sides.find((x) => x.compass === 'S')!;
    expect(s.facade).toBeCloseTo(20 * 9 + (20 + 2 * design.reveal) * P, 6);
    expect(s.windows).toBeCloseTo(southWin, 6);
    expect(s.share).toBeCloseTo(southWin / s.facade, 9);
    // Nordseite: Loggia ist keine Fensterfläche
    expect(st.sides.find((x) => x.compass === 'N')!.windows).toBeCloseTo(3 * 2.1 * 1.38, 6);
    expect(st.sides.map((x) => x.compass)).toEqual(['N', 'E', 'S', 'W']);
    const mats = st.materials.reduce((a, x) => a + x.area, 0);
    expect(mats).toBeCloseTo(st.total.facade, 2);
    // Loggia 4 m breit: EG 2,72 m, OG je 2,70 m hoch
    expect(st.materials.find((x) => x.mat === 'recess')!.area).toBeCloseTo(4 * (2.72 + 2.7 + 2.7), 4);
    expect(st.materials.find((x) => x.mat === 'glass')!.area).toBeGreaterThan(5);
    // Formate: 4 Gruppen; normales Fenster 1,26 × 1,38 sechsmal (zwei je Geschoss)
    const f = st.formats.find((x) => x.group === 'window:m' && Math.abs(x.w - 1.26) < 1e-6)!;
    expect(f.count).toBe(6);
    expect(new Set(st.formats.map((x) => x.group))).toEqual(new Set(['window:m', 'window:s', 'window:l', 'french:m']));
    // gedreht um 90° (Drehsinn wie environment.ts): die Südseite zeigt nach Osten
    expect(facadeStats(rec, design, 90).sides.find((x) => x.compass === 'E')!.windows).toBeCloseTo(southWin, 6);
  });

  it('Material einer Öffnung: Glas hinter dem Rahmen zählt als Rahmen; Fensterbank deckt Wand ab', () => {
    const design = resolveDesign({ style: 'render' });
    const parts = resolveParts(design.groups['window:m']!, 1.26, 1.38, design.reveal, { guard: false, sill: true });
    const r = openingMaterials(parts, 1.26, 1.38, design.wall);
    const inside = [...r.inside.values()].reduce((a, v) => a + v, 0);
    expect(inside).toBeCloseTo(1.26 * 1.38, 6);
    // Rahmen 6 cm ringsum (unten Rahmen 6 cm), Pfosten erst ab 1,4 m Breite
    const frame = 2 * 0.06 * 1.38 + 2 * 0.06 * (1.26 - 0.12);
    expect(r.inside.get('frame')!).toBeCloseTo(frame, 1);
    expect(r.inside.get('glass')!).toBeCloseTo(1.26 * 1.38 - frame, 1);
    expect(r.outside.get('sill')!).toBeCloseTo((1.26 + 0.08) * 0.04, 2);
    expect(compassOf({ x: 0, y: -1 })).toBe('S');
    expect(compassOf({ x: 0, y: -1 }, 45)).toBe('SE');
  });
});

describe('Fassadenansichten', () => {
  it('vier Ansichten, Längsseiten zuerst (Süd vor Nord), Breite mit Wandschicht, Koten und Geländelinie', () => {
    const { rec, design } = record();
    const views = elevationViews(rec, design, 0);
    expect(views.map((v) => v.compass)).toEqual(['S', 'N', 'E', 'W']);
    const T = design.reveal;
    expect(views[0]!.x1 - views[0]!.x0).toBeCloseTo(20 + 2 * T, 6);
    expect(views[2]!.x1 - views[2]!.x0).toBeCloseTo(12 + 2 * T, 6);
    expect(views[0]!.levels).toEqual([0, 3, 6]);
    expect(views[0]!.parapetTop).toBeCloseTo(9 + design.parapet + 0.035, 6);
    // Südansicht: Wände mit 12 Löchern (4 je Geschoss), dahinter die Laibungen
    const southWalls = views[0]!.prims.filter((p) => p.rings.length > 1);
    expect(southWalls.reduce((s, p) => s + p.rings.length - 1, 0)).toBe(12);
    // Reihenfolge: hinten zuerst – jede Laibung vor ihrer Wand gezeichnet
    expect(views[0]!.prims.map((p) => p.depth)).toEqual([...views[0]!.prims.map((p) => p.depth)].sort((a, b) => a - b));
    const svg = elevationSvg(views[0]!, { pxPerM: 20, width: 600, height: 300, idPrefix: 't' });
    expect(svg).toContain('±0,00');
    expect(svg).toContain('+6,00');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toContain('NaN');
    // Gebäude um 30° gedreht: Ansichten folgen den Fassaden, nicht der Nordrichtung
    expect(elevationViews(rec, design, 30)[0]!.x1 - elevationViews(rec, design, 30)[0]!.x0).toBeCloseTo(20 + 2 * T, 6);
    expect(niceScale(60, 180)).toBe(500);
    expect(niceScale(30, 180)).toBe(200);
  });

  it('einfaches Volumen und Staffelgeschoss ergeben eine Ansicht (ohne Öffnungen)', () => {
    const design = resolveDesign({ style: 'brick', parapet: 0.4 });
    const rec = emptyRecord(design);
    const base = outline;
    const top = [{ x: 0, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    simpleFacade(base, [3, 3, 3], true, { design, record: rec, proxy: false, parts: [
      { blockIndex: null, z0: 0, polygon: base, modified: false, floorHeights: [3, 3] },
      { blockIndex: null, z0: 6, polygon: top, modified: true, floorHeights: [3] },
    ] });
    const views = elevationViews(rec, design, 0);
    expect(views.length).toBe(4);
    expect(views[0]!.compass).toBe('S');
    expect(views[0]!.levels).toEqual([0, 3, 6]);
    expect(views[0]!.top).toBe(9);
    // Südansicht: unten 20 m Wand bis 6 m, Staffelgeschoss dahinter; Attika auf beiden Dachrändern
    expect(views[0]!.prims.filter((p) => p.fill && p.rings.length === 1).length).toBeGreaterThan(3);
    const st = facadeStats(rec, design, 0);
    expect(st.total.windows).toBe(0);
    expect(st.materials[0]!.mat).toBe('brick_red');
  });

  it('Gebäude aus dem Grundriss (Fixture): jede Öffnung liegt auf einer Fläche, Aussparungen = Öffnungen ohne Doppelungen', () => {
    const model = (JSON.parse(readFileSync(new URL('../workspace/__fixtures__/planModel-gerade.json', import.meta.url), 'utf8')) as { model: FpModel[] }).model;
    const md = model[0]!;
    const outer = md.walls.filter((w) => w.kind === 'aussen' || w.facade === 'galerie');
    const xs = outer.flatMap((w) => [w.a[0], w.b[0]]), ys = outer.flatMap((w) => [w.a[1], w.b[1]]);
    const th = outer[0]!.thickness / 2;
    const [x0, x1, y0, y1] = [Math.min(...xs) - th, Math.max(...xs) + th, Math.min(...ys) - th, Math.max(...ys) + th];
    const ol = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][]).map((p) => fpModelToBuilding(md.frame, p));
    const v: FpVariant = { key: 'g', rank: 1, aborted: false, outline: ol, units: [], walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, model };
    const bl: Block = { centerline: [], typologyId: '', variantId: '', numberOfFloors: 4, floorsBelowLevelZero: 0, firstFloorHeight: 3, floorHeight: 3, isFlipped: null, isMirrored: null, zOffset: 0, floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'] };
    const design = resolveDesign(null);
    const rec: FacadeRecord = emptyRecord(design);
    buildingFacade([bl], [{ blockIndex: 0, variant: v }], undefined, { design, record: rec });
    expect(blockFloors(bl).length).toBe(4);
    expect(rec.openings.length).toBeGreaterThan(20);
    expect(rec.openings.every((o) => o.face)).toBe(true);
    // im Fixture liegt an vier Stellen je Geschoss eine Balkontür über der Fenstertür: das 3D schneidet ein Loch, gezählt wird einmal
    const distinct = distinctOpenings(rec);
    expect(rec.openings.length - distinct.length).toBe(4 * 4);
    const openings = distinct.reduce((s, o) => s + o.L * (o.z1 - o.z0), 0);
    const cuts = rec.cuts.reduce((s, c) => s + (c.s1 - c.s0) * (c.z1 - c.z0), 0);
    expect(cuts).toBeCloseTo(openings, 4);
    const st = facadeStats(rec, design, 0);
    expect(st.total.share).toBeGreaterThan(0.05);
    expect(st.total.share).toBeLessThan(0.6);
    expect(st.materials.reduce((a, x) => a + x.area, 0)).toBeCloseTo(st.total.facade, 1);
    const views = elevationViews(rec, design, 0);
    expect(views.length).toBe(4);
    for (const vw of views) expect(elevationSvg(vw, { pxPerM: 10, width: 500, height: 200, idPrefix: 'f' })).not.toContain('NaN');
  });
});
