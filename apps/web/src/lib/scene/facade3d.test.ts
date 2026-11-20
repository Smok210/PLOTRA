import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fpModelToBuilding, type FpModel, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import { blockFloors, buildingFacade, facadeLayout, facadeMeshes } from './facade3d';
import type { Block } from '../types';

const fixture = (name: string): FpModel[] =>
  (JSON.parse(readFileSync(new URL(`../workspace/__fixtures__/${name}.json`, import.meta.url), 'utf8')) as { model: FpModel[] }).model;

/** Variante mit Modell und Umriss (Außenkante der Außenwände, Rechteckblock) */
function variantOf(name: string): FpVariant {
  const model = fixture(name);
  const md = model[0]!;
  const outer = md.walls.filter((w) => w.kind === 'aussen' || w.facade === 'galerie');
  const xs = outer.flatMap((w) => [w.a[0], w.b[0]]), ys = outer.flatMap((w) => [w.a[1], w.b[1]]);
  const th = outer[0]!.thickness / 2;
  const [x0, x1, y0, y1] = [Math.min(...xs) - th, Math.max(...xs) + th, Math.min(...ys) - th, Math.max(...ys) + th];
  const outline = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][]).map((p) => fpModelToBuilding(md.frame, p));
  return { key: name, rank: 1, aborted: false, outline, units: [], walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, model };
}

function inRing(q: PtM, r: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, c = r[j]!;
    if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
const ringDist = (p: PtM, r: readonly PtM[]) =>
  r.reduce((m, a, i) => {
    const b = r[(i + 1) % r.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.min(m, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }, Infinity);

const block = (floors: number, fn: string[] = []): Block => ({ centerline: [], typologyId: '', variantId: '', numberOfFloors: floors, floorsBelowLevelZero: 0, firstFloorHeight: 3.5, floorHeight: 3, isFlipped: null, isMirrored: null, zOffset: 0, floorFunctionIds: fn });

describe('Fassade aus dem Grundriss', () => {
  for (const name of ['planModel-gerade', 'planModel-zeile-neustadt', 'planModel-cotta', 'planModel-laubengang']) {
    it(`${name}: Öffnungen auf der Außenkante, Normale nach außen, Balkone kragen aus`, () => {
      const v = variantOf(name);
      const l = facadeLayout(v);
      expect(l.source).toBe('model');
      const md = v.model as FpModel[];
      const facadeWindows = md[0]!.windows.filter((f) => { const w = md[0]!.walls.find((x) => x.id === f.wallId); return w?.kind === 'aussen' || w?.facade === 'galerie'; }).length;
      expect(l.openings.filter((o) => o.kind === 'window' || o.kind === 'french').length).toBe(facadeWindows);
      for (const o of l.openings) {
        const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
        const d = ringDist(m, v.outline);
        if (d > 0.02) {
          // Laubengang: Öffnung in der Galeriewand hinter dem Gang, Normale zeigt zum Gang (zur Außenkante)
          expect(name).toBe('planModel-laubengang');
          expect(ringDist({ x: m.x + o.n.x * 0.5, y: m.y + o.n.y * 0.5 }, v.outline)).toBeLessThan(d);
          continue;
        }
        expect(inRing({ x: m.x + o.n.x * 0.5, y: m.y + o.n.y * 0.5 }, v.outline)).toBe(false);
        expect(inRing({ x: m.x - o.n.x * 0.5, y: m.y - o.n.y * 0.5 }, v.outline)).toBe(true);
      }
      const balconies = l.freisitze.filter((f) => f.kind === 'balcony');
      expect(balconies.length).toBe(md[0]!.balconies.filter((b) => b.kind === 'balcony').length);
      for (const f of balconies) {
        const m = { x: (f.a.x + f.b.x) / 2 + f.n.x * f.depth * 0.5, y: (f.a.y + f.b.y) / 2 + f.n.y * f.depth * 0.5 };
        expect(inRing(m, v.outline)).toBe(false);
      }
    });
  }

  it('Geschosse wie die Engine; gewerbliches EG ohne Wohnungsfenster', () => {
    const fl = blockFloors(block(4));
    expect(fl.map((f) => f.z)).toEqual([0, 3.5, 6.5, 9.5]);
    expect(fl.map((f) => f.commercial)).toEqual([true, false, false, false]);
    expect(blockFloors(block(2, ['apartments', 'apartments'])).every((f) => !f.commercial)).toBe(true);
    const v = variantOf('planModel-gerade');
    const l = facadeLayout(v);
    const one = facadeMeshes(l, [{ z: 0, h: 3, commercial: false }]);
    const shop = facadeMeshes(l, [{ z: 0, h: 3.5, commercial: true }]);
    expect(one.glass.length).toBeGreaterThan(0);
    // Schaufenster: weniger, aber größere Glasfelder als die Wohnungsfenster
    expect(shop.glass.length).toBeGreaterThan(0);
    expect(shop.slab.length).toBe(0);
  });

  it('Dreiecke zeigen nach außen, alle Werte endlich', () => {
    const v = variantOf('planModel-cotta');
    const m = buildingFacade([block(5, ['apartments', 'apartments', 'apartments', 'apartments', 'apartments'])], [{ blockIndex: 0, variant: v }])!;
    expect(m).not.toBeNull();
    for (const arr of Object.values(m)) {
      expect(arr.length % 9).toBe(0);
      expect(arr.every(Number.isFinite)).toBe(true);
    }
    expect(m.slab.length).toBeGreaterThan(0); // Balkonplatten
    expect(m.railGlass.length).toBeGreaterThan(0);
  });

  it('ohne Modell: Listen der Variante (Wandachse → Außenkante)', () => {
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const v: FpVariant = {
      ...variantOf('planModel-gerade'),
      model: undefined,
      outline,
      walls: [{ a: { x: 0, y: 0.175 }, b: { x: 20, y: 0.175 }, thicknessM: 0.35, kind: 'outer' }],
      windows: [{ a: { x: 3, y: 0.175 }, b: { x: 4.2, y: 0.175 }, sillM: 0.9, heightM: 1.4, frenchDoor: false }],
      doors: [],
      units: [{ index: 1, unitType: '2Zi', woflvM2: 50, persons: 2, polygon: [], rooms: [], freisitze: [{ kind: 'balcony', polygon: [{ x: 6, y: 0 }, { x: 9, y: 0 }, { x: 9, y: -2 }, { x: 6, y: -2 }], areaM2: 3 }] }],
      cores: [{ stair: [{ x: 10, y: 0.2 }, { x: 13, y: 0.2 }, { x: 13, y: 5 }, { x: 10, y: 5 }], landing: [{ x: 10, y: 5 }, { x: 13, y: 5 }, { x: 13, y: 11.8 }, { x: 10, y: 11.8 }] }]
    };
    const l = facadeLayout(v);
    expect(l.source).toBe('variant');
    expect(l.openings).toHaveLength(1);
    expect(l.openings[0]!.a.y).toBeCloseTo(0, 5);
    expect(l.openings[0]!.n.y).toBeCloseTo(-1, 5);
    expect(l.freisitze[0]!.n.y).toBeCloseTo(-1, 5);
    expect(l.freisitze[0]!.depth).toBeCloseTo(2, 5);
    // Hauseingang an der Podestkante (y = 11,8 → auf die Außenkante y = 12 geschoben)
    expect(l.cores).toHaveLength(1);
    expect(l.cores[0]!.a.y).toBeCloseTo(12, 5);
    expect(l.cores[0]!.n.y).toBeCloseTo(1, 5);
  });

  it('Treppenhausfenster entfällt, wo der Grundriss am Kern schon eine Öffnung hat', () => {
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const base: FpVariant = {
      ...variantOf('planModel-gerade'),
      model: undefined,
      outline,
      walls: [{ a: { x: 0, y: 11.825 }, b: { x: 20, y: 11.825 }, thicknessM: 0.35, kind: 'outer' }],
      windows: [],
      doors: [],
      units: [],
      cores: [{ stair: [{ x: 10, y: 0.2 }, { x: 13, y: 0.2 }, { x: 13, y: 5 }, { x: 10, y: 5 }], landing: [{ x: 10, y: 5 }, { x: 13, y: 5 }, { x: 13, y: 11.8 }, { x: 10, y: 11.8 }] }]
    };
    const floors = [{ z: 0, h: 3, commercial: false }, { z: 3, h: 3, commercial: false }];
    const free = facadeMeshes(facadeLayout(base), floors);
    const withWin = facadeMeshes(facadeLayout({ ...base, windows: [{ a: { x: 11, y: 11.825 }, b: { x: 12.2, y: 11.825 }, sillM: 0.9, heightM: 1.4, frenchDoor: false }] }), floors);
    // ohne Fenster: Eingang + Treppenhausfenster; mit Fenster am Kern: EG-Fenster weicht dem Eingang, OG nur das Wohnungsfenster
    expect(withWin.glass.length).toBe(free.glass.length);
  });
});

describe('Ausrichtung am Volumen', () => {
  it('Öffnungen rücken auf die Volumenfläche, auch wenn der Baukörper einige Zentimeter vor dem Grundriss liegt', async () => {
    const { alignToVolume, volumeFaces } = await import('./facade3d');
    // Quader 0..20 × −0,05..12 (Südseite 5 cm vor dem Grundrissumriss y = 0), Bodenfläche aus zwei Dreiecken
    const positions = [0, -0.05, 0, 20, -0.05, 0, 20, 12, 0, 0, 12, 0, 0, -0.05, 9, 20, -0.05, 9, 20, 12, 9, 0, 12, 9];
    const indices = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
    const faces = volumeFaces([{ properties: { type: 'block-volume', blockIndex: 0 }, mesh: { positions, indices } }], 0);
    expect(faces).toHaveLength(4);
    const v: FpVariant = {
      ...variantOf('planModel-gerade'),
      model: undefined,
      outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }],
      walls: [{ a: { x: 0, y: 0.175 }, b: { x: 20, y: 0.175 }, thicknessM: 0.35, kind: 'outer' }],
      windows: [{ a: { x: 3, y: 0.175 }, b: { x: 4.2, y: 0.175 }, sillM: 0.9, heightM: 1.4, frenchDoor: false }],
      doors: [], units: [], cores: []
    };
    const l = alignToVolume(facadeLayout(v), faces);
    expect(l.openings[0]!.a.y).toBeCloseTo(-0.05, 5);
    // ohne passende Fläche bleibt alles, wie es ist
    expect(alignToVolume(facadeLayout(v), []).openings[0]!.a.y).toBeCloseTo(0, 5);
  });
});

describe('schiefwinkliger Planrahmen (schiefe Ecke)', () => {
  it('Normalen stehen senkrecht auf der Wand, Bauteile bleiben rechtwinklig', () => {
    const v = variantOf('planModel-gerade');
    const md = (v.model as FpModel[])[0]!;
    // Rahmen scheren: oy kippt um ~12° gegen ox (wie ein zurückgedrehter Eckplan)
    const o = { x: 0, y: 0 }, ox = { x: 100, y: 0 }, oy = { x: 21, y: 98 };
    const sheared = { ...md, frame: { o, ox, oy } };
    const outer = md.walls.filter((w) => w.kind === 'aussen');
    const xs = outer.flatMap((w) => [w.a[0], w.b[0]]), ys = outer.flatMap((w) => [w.a[1], w.b[1]]);
    const th = outer[0]!.thickness / 2;
    const [x0, x1, y0, y1] = [Math.min(...xs) - th, Math.max(...xs) + th, Math.min(...ys) - th, Math.max(...ys) + th];
    const outline = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][]).map((p) => fpModelToBuilding(sheared.frame, p));
    const l = facadeLayout({ ...v, model: [sheared], outline });
    expect(l.openings.length).toBeGreaterThan(0);
    for (const x of [...l.openings, ...l.freisitze]) {
      const ux = x.b.x - x.a.x, uy = x.b.y - x.a.y;
      expect(Math.abs((ux * x.n.x + uy * x.n.y) / Math.hypot(ux, uy))).toBeLessThan(1e-9);
    }
  });
});
