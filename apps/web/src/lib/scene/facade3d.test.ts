import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fpModelToBuilding, type FpModel, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import { FACADE_LINES, FACADE_OUTLINE, blockFloors, cleanOutline, facesOf, buildingFacade, composeFacade, facadeLayout, facadeMeshes, simpleFacade, type FacadeLayout } from './facade3d';
import { resolveDesign } from './facadeDesign';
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
    expect((shop.slab ?? []).length).toBe(0);
  });

  it('Dreiecke zeigen nach außen, alle Werte endlich', () => {
    const v = variantOf('planModel-cotta');
    const m = buildingFacade([block(5, ['apartments', 'apartments', 'apartments', 'apartments', 'apartments'])], [{ blockIndex: 0, variant: v }])!;
    expect(m).not.toBeNull();
    for (const [k, arr] of Object.entries(m)) {
      expect(arr.length % (k === FACADE_LINES || k === FACADE_OUTLINE ? 6 : 9)).toBe(0);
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

// ---- Wandschicht, Laibung, Dach (Dok. 76) ----

/** Rauminhalt eines geschlossenen Dreiecksnetzes (Three-Koordinaten); positiv, wenn die Dreiecke nach außen zeigen */
function volume(tri: readonly number[]): number {
  let v = 0;
  for (let i = 0; i < tri.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = tri.slice(i, i + 9) as [number, number, number, number, number, number, number, number, number];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}
const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const layoutWith = (openings: FacadeLayout['openings'], outline: PtM[]): FacadeLayout => ({ outline, openings, freisitze: [], cores: [], galleries: [], facadeEdges: [], source: 'variant' });
const FLOOR = [{ z: 0, h: 3, commercial: false }];

describe('Wandschicht mit Laibung', () => {
  const design = resolveDesign({ style: 'render' });
  const T = design.reveal;
  const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
  const win = { kind: 'window' as const, a: { x: 3, y: 0 }, b: { x: 4.2, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.4 };

  it('Wand ist an der Öffnung ausgespart: Rauminhalt = Umfang × Höhe × Stärke − Öffnung', () => {
    const closed = composeFacade([{ layout: layoutWith([], outline), floors: FLOOR, edges: rectEdges(0, 0, 20, 12), flatRoof: false }], design);
    const open = composeFacade([{ layout: layoutWith([win], outline), floors: FLOOR, edges: rectEdges(0, 0, 20, 12), flatRoof: false }], design);
    const full = (2 * (20 + 2 * T) + 2 * (12 + 2 * T)) * 3 * T;
    expect(volume(closed[design.wall]!)).toBeCloseTo(full, 4);
    expect(volume(open[design.wall]!)).toBeCloseTo(full - 1.2 * 1.4 * T, 3);
    expect(open.glass!.length).toBeGreaterThan(0);
  });

  it('Glas liegt in der Laibung: hinter der Außenkante der Wand, vor dem Rohbau', () => {
    const m = composeFacade([{ layout: layoutWith([win], outline), floors: FLOOR, edges: rectEdges(0, 0, 20, 12), flatRoof: false }], design);
    // Three: z = −y; Südwand y = 0 → Tiefe nach außen = z
    const depth = m.glass!.filter((_, i) => i % 3 === 2);
    expect(Math.min(...depth)).toBeGreaterThan(0.005);
    expect(Math.max(...depth)).toBeLessThan(T - 0.05);
  });

  it('schief liegende Öffnung wird auf die Volumenfläche gelegt (vorher steckte sie teils im Baukörper)', () => {
    // 6° gegen die Wand verdreht und 20 cm im Volumen: die Ausrichtung alter Art (parallel, ±0,35 m) griff hier nicht
    const c = Math.cos((6 * Math.PI) / 180), sn = Math.sin((6 * Math.PI) / 180);
    const skew = { kind: 'window' as const, a: { x: 3, y: 0.2 }, b: { x: 3 + 1.2 * c, y: 0.2 + 1.2 * sn }, n: { x: sn, y: -c }, sill: 0.9, height: 1.4 };
    const m = composeFacade([{ layout: layoutWith([skew], outline), floors: FLOOR, edges: rectEdges(0, 0, 20, 12), flatRoof: false }], design);
    const depth = m.glass!.filter((_, i) => i % 3 === 2);
    expect(Math.min(...depth)).toBeGreaterThan(0.005);
    expect(Math.max(...depth) - Math.min(...depth)).toBeLessThan(0.03); // parallel zur Wand
    // Aussparung in der Wand: rund 1,19 m × 1,4 m
    expect(volume(m[design.wall]!)).toBeCloseTo((2 * (20 + 2 * T) + 2 * (12 + 2 * T)) * 3 * T - 1.2 * c * 1.4 * T, 2);
  });

  it('Abschnittsfuge bleibt offen: zwei Abschnitte nebeneinander bekommen eine gemeinsame Hülle', () => {
    const two = composeFacade(
      [
        { layout: null, floors: FLOOR, edges: rectEdges(0, 0, 10, 12), flatRoof: false },
        { layout: null, floors: FLOOR, edges: rectEdges(10, 0, 20, 12), flatRoof: false },
      ],
      design
    );
    // an der Fuge laufen die Längswände ohne Eckverlängerung und ohne Kante durch: dieselbe Hülle wie ein Abschnitt
    const one = composeFacade([{ layout: null, floors: FLOOR, edges: rectEdges(0, 0, 20, 12), flatRoof: false }], design);
    expect(volume(two[design.wall]!)).toBeCloseTo(volume(one[design.wall]!), 3);
    expect(two[FACADE_OUTLINE]!.length).toBe(one[FACADE_OUTLINE]!.length + 2 * 6); // keine Eckkante an der Fuge, nur die zwei Oberkanten sind geteilt
    // die Fuge selbst: eine feine Linie je Längswand auf der Außenseite der Wandschicht
    expect(two[FACADE_LINES]!.length).toBe(2 * 6);
    expect(one[FACADE_LINES]).toBeUndefined();
  });

  it('höherer Nachbar: seine Wand über dem niedrigen Dach bekommt die Schicht, die Fuge darunter nicht', () => {
    const hi = [{ z: 0, h: 3, commercial: false }, { z: 3, h: 3, commercial: false }];
    const m = composeFacade(
      [
        { layout: null, floors: FLOOR, edges: rectEdges(0, 0, 10, 12), flatRoof: false },
        { layout: null, floors: hi, edges: rectEdges(10, 0, 20, 12), flatRoof: false },
      ],
      design
    );
    // an der Fuge läuft die Längswand im EG durch (keine Verlängerung), an den freien Ecken um die Schichtstärke weiter
    const lowOnly = (2 * (10 + T) + 12 + 2 * T) * 3 * T;
    const hiGround = lowOnly;
    const hiTop = (2 * (10 + 2 * T) + 2 * (12 + 2 * T)) * 3 * T;
    expect(volume(m[design.wall]!)).toBeCloseTo(lowOnly + hiGround + hiTop, 3);
  });
});

describe('Flachdach', () => {
  const design = resolveDesign({ style: 'render', parapet: 0.4 });
  it('Dachfläche deckt den Grundriss, Attika läuft um (auch bei L-förmigem Abschnitt)', () => {
    // L-Form: 20 × 12 ohne die Ecke 12..20 × 6..12
    const ring = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 6 }, { x: 12, y: 6 }, { x: 12, y: 12 }, { x: 0, y: 12 }];
    const edges = ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as [PtM, PtM]);
    const m = composeFacade([{ layout: null, floors: FLOOR, edges, flatRoof: true }], design);
    const area = 20 * 12 - 8 * 6;
    expect(volume(m[design.roof]!)).toBeCloseTo(area * 0.06, 4);
    // Attika: Wand über der Dachkante
    const ys = m[design.wall]!.filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(3 + 0.4, 5);
    expect(m.sill!.length).toBeGreaterThan(0); // Abdeckblech
    expect(m[FACADE_OUTLINE]!.length % 6).toBe(0);
  });
  it('geneigtes Dach: kein Flachdach; Färbung des Baukörpers: keine Wandschicht, aber Attika und Dachfläche', () => {
    const edges = rectEdges(0, 0, 20, 12);
    const pitched = composeFacade([{ layout: null, floors: FLOOR, edges, flatRoof: false }], design);
    expect(pitched[design.roof]).toBeUndefined();
    const flat = composeFacade([{ layout: layoutWith([{ kind: 'window', a: { x: 3, y: 0 }, b: { x: 4.2, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.4 }], [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }]), floors: FLOOR, edges, flatRoof: true }], design, {}, undefined, false);
    // Wandmaterial nur als Attika über der Dachkante
    const ys = flat[design.wall]!.filter((_, i) => i % 3 === 1);
    expect(Math.min(...ys)).toBeCloseTo(3, 5);
    expect(volume(flat[design.roof]!)).toBeCloseTo(240 * 0.06, 4);
    expect(flat.glass!.length).toBeGreaterThan(0);
    // Bauteile sitzen flach vor der Wand (höchstens 6 cm Schicht)
    expect(Math.max(...flat.glass!.filter((_, i) => i % 3 === 2))).toBeLessThan(0.06);
  });
});

describe('Geschossstapel und einfache Volumen', () => {
  const design = resolveDesign({ style: 'render', parapet: 0.4 });
  const T = design.reveal;
  const base = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
  /** Länge der Attika: Wand über der Dachkante (Rauminhalt / Querschnitt) */
  const maxY = (tri: readonly number[]) => Math.max(...tri.filter((_, i) => i % 3 === 1));

  it('einfaches Volumen: Wandschicht ringsum, Attika und Dachfläche', () => {
    const m = simpleFacade(base, [3.5, 3, 3], true, { design })!;
    expect(volume(m[design.roof]!)).toBeCloseTo(240 * 0.06, 4);
    expect(maxY(m[design.wall]!)).toBeCloseTo(9.5 + 0.4, 5);
    const coloured = simpleFacade(base, [3.5, 3, 3], true, { design, skin: false })!;
    expect(Math.min(...coloured[design.wall]!.filter((_, i) => i % 3 === 1))).toBeCloseTo(9.5, 5); // nur die Attika
    expect(simpleFacade(base, [3.5, 3, 3], false, { design })![design.roof]).toBeUndefined();
  });

  it('Staffelgeschoss: unten Terrasse mit Attika nur an den zurückspringenden Seiten, oben eigenes Dach', () => {
    // oberstes Geschoss springt an der Südseite 2 m zurück; die anderen drei Seiten laufen bündig durch
    const top = [{ x: 0, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const parts = [
      { blockIndex: null, z0: 0, polygon: base, modified: false, floorHeights: [3, 3] },
      { blockIndex: null, z0: 6, polygon: top, modified: true, floorHeights: [3] },
    ];
    // ohne Proxy-Fassade (Achsraster, eigene Tests in facadeProxy.test.ts): hier nur Wandschicht, Attika und Dach
    const m = simpleFacade(base, [3, 3, 3], true, { design, parts, proxy: false })!;
    // zwei Dachflächen: der ganze untere Umriss (unter dem Staffelgeschoss verdeckt) und das Staffelgeschoss
    expect(volume(m[design.roof]!)).toBeCloseTo((240 + 200) * 0.06, 4);
    expect(maxY(m[design.wall]!)).toBeCloseTo(9 + 0.4, 5);
    // Abdeckblech: oben ringsum (64 m + Ecken), unten nur die Südseite und die zwei 2-m-Stücke der Giebel
    const cop = (len: number) => len * (T + 0.025 + 0.16) * 0.035;
    const upper = 2 * (20 + 2 * T + 0.04) + 2 * (10 + 2 * T + 0.04);
    const lower = 20 + 2 * T + 0.04 + 2 * (2 + T + 0.04);
    expect(volume(m.sill!)).toBeCloseTo(cop(upper + lower), 3);
  });

  it('detailliertes Gebäude mit Staffel: Abschnitt endet unter dem veränderten Geschoss, das Stapelteil bekommt Schicht und Dach', () => {
    const bl = { ...block(3, ['apartments', 'apartments', 'apartments']), firstFloorHeight: 3 };
    const positions = [0, 0, 0, 20, 0, 0, 20, 12, 0, 0, 12, 0];
    const meshDatas = [{ properties: { type: 'block-volume', blockIndex: 0 }, mesh: { positions, indices: [0, 1, 2, 0, 2, 3] } }];
    const top = [{ x: 0, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const m = buildingFacade([bl], [], meshDatas, { design, floorsOf: () => 2, parts: [{ blockIndex: 0, z0: 6, polygon: top, modified: true, floorHeights: [3] }] })!;
    expect(maxY(m[design.wall]!)).toBeCloseTo(9 + 0.4, 5);
    expect(volume(m[design.roof]!)).toBeCloseTo((240 + 200) * 0.06, 4);
  });
});

describe('Umriss aus dem Volumen-Mesh', () => {
  it('Eckabschnitt aus zwei Quadern (T-Stoß): L-förmiger Umriss mit sechs Flächen, gerade Außenwand als eine Fläche', () => {
    // Demo Dresden, Haus 1, Abschnitt 0: 18,49 × 13 m und daran 13 × 4,85 m; die gemeinsame Kante ist im ersten Quader länger
    const raw = [[15.263, -13.2, 33.753, -13.2], [33.753, -13.2, 33.753, -26.2], [33.753, -26.2, 15.263, -26.2], [15.263, -26.2, 15.263, -13.2], [20.753, -13.2, 20.753, -8.35], [20.753, -8.35, 33.753, -8.35], [33.753, -8.35, 33.753, -13.2], [33.753, -13.2, 20.753, -13.2]];
    const edges = raw.map(([a, b, c, d]) => [{ x: a!, y: b! }, { x: c!, y: d! }] as [PtM, PtM]);
    const faces = facesOf(cleanOutline(edges));
    expect(faces.length).toBe(6);
    // die Außenfläche bei x = 33,753 läuft durch (keine zwei Eckkanten an der Fuge der Quader)
    expect(faces.some((f) => Math.abs(f.a.x - 33.753) < 1e-3 && Math.abs(f.b.x - 33.753) < 1e-3 && Math.abs(f.L - 17.85) < 1e-3)).toBe(true);
    // Dachfläche: genau die L-Fläche (keine Dreiecksfläche über der Innenecke)
    const design = resolveDesign({ style: 'render', parapet: 0.4 });
    const m = composeFacade([{ layout: null, floors: [{ z: 0, h: 3, commercial: false }], edges: cleanOutline(edges), flatRoof: true }], design);
    expect(volume(m[design.roof]!)).toBeCloseTo((18.49 * 13 + 13 * 4.85) * 0.06, 3);
  });

  it('Innenecke 0,1 mm neben der Diagonale zweier Außenecken: Dach ohne Dreieck darüber', () => {
    // Staging 30.11., Blockrand, Eckabschnitt AF3_cm_corner (7 Geschosse): die Innenecke liegt knapp außerhalb der Linie
    // (9,617|−16,541)–(28,521|−3,046); das alte Ohrenschneiden deckte die Innenecke mit 60 m² Dach zu
    const ring: PtM[] = [[9.617, -16.541], [17.94021720527448, -10.599304264431915], [14.455, -5.83], [24.951, 1.84], [28.521, -3.046], [36.192, -13.543], [17.171, -27.121]].map(([x, y]) => ({ x: x!, y: y! }));
    const edges = ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as [PtM, PtM]);
    const area = Math.abs(ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * p.y, 0)) / 2;
    const design = resolveDesign({ style: 'render', parapet: 0.4 });
    const m = composeFacade([{ layout: null, floors: [{ z: 0, h: 3, commercial: false }], edges, flatRoof: true }], design);
    expect(volume(m[design.roof]!)).toBeCloseTo(area * 0.06, 3);
  });
});

describe('Schaufenster im Raster des Gebäudes (Dok. 96 Stufe 2)', () => {
  it('Felder zwischen den Feldlinien à 3,75 m ab dem Gebäudeursprung, Pfeiler auf den Achsen, Pfosten dazwischen', async () => {
    const { shopBays, SHOP_AXIS_M } = await import('./facade3d');
    // Kante von x = 2 bis 22 (L = 20) längs +x: Feldlinien bei 3,75 / 7,5 / 11,25 / 15 / 18,75 (global) → s = 1,75 … 16,75
    const bays = shopBays({ x: 2, y: 0 }, { x: 1, y: 0 }, 20);
    const edges = bays.flatMap((b) => [b.s0, b.s1]);
    // Pfeiler an der Achse 7,5 (s = 5,5): 0,30 je Seite; Pfosten an 3,75 (s = 1,75): 0,08 je Seite
    expect(edges.some((x) => Math.abs(x - (5.5 - 0.3)) < 1e-9)).toBe(true);
    expect(edges.some((x) => Math.abs(x - (5.5 + 0.3)) < 1e-9)).toBe(true);
    expect(edges.some((x) => Math.abs(x - (1.75 + 0.08)) < 1e-9)).toBe(true);
    expect(SHOP_AXIS_M).toBe(7.5);
    // gegenläufige Kante: dieselben Weltlagen
    const back = shopBays({ x: 22, y: 5 }, { x: -1, y: 0 }, 20);
    const world = (b: { s0: number; s1: number }[], a: number, d: number) => b.flatMap((q) => [a + d * q.s0, a + d * q.s1]).map((x) => Math.round(x * 100) / 100).sort((p, q) => p - q);
    expect(world(back, 22, -1)).toEqual(world(bays, 2, 1));
  });
});
