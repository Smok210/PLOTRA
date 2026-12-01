import { describe, expect, it } from 'vitest';
import type { PtM } from '../workspace/floorPlanDto';
import { GUARD_MBO, composeFacade, emptyMeshes, emptyRecord, guardFor, takesFormat, type FacadeContext, type FacadeLayout } from './facade3d';
import { FACADE_STYLES, finishParts, resolveDesign, resolveParts, styleOf, type FacadeDesign, type SymPart } from './facadeDesign';
import { elevationViews } from './facadeElevation';
import { facadeStats } from './facadeStats';

const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const S = { x: 0, y: -1 };
/** sechs Geschosse à 3 m (oberstes Geschoss 15 m über Gelände): Wohnzimmer, Küche, Bad, Fenstertür ohne Balkon */
const FLOORS = [0, 3, 6, 9, 12, 15].map((z) => ({ z, h: 3, commercial: false }));
const layout: FacadeLayout = {
  outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }],
  openings: [
    { kind: 'window', a: { x: 2, y: 0 }, b: { x: 3.26, y: 0 }, n: S, sill: 0.9, height: 1.385, roomType: 'WOHNEN' },
    { kind: 'window', a: { x: 6, y: 0 }, b: { x: 7.01, y: 0 }, n: S, sill: 0.9, height: 1.385, roomType: 'KUECHE' },
    { kind: 'window', a: { x: 10, y: 0 }, b: { x: 10.885, y: 0 }, n: S, sill: 1.4, height: 0.885, roomType: 'BAD' },
    { kind: 'french', a: { x: 14, y: 0 }, b: { x: 15.135, y: 0 }, n: S, sill: 0, height: 2.285, roomType: 'SCHLAFEN' },
  ],
  freisitze: [],
  cores: [],
  galleries: [],
  facadeEdges: [],
  source: 'variant',
};
function build(d: FacadeDesign, ctx: Pick<FacadeContext, 'guard'> = {}) {
  const design = resolveDesign({ style: 'render', ...d });
  const rec = emptyRecord(design);
  const m = composeFacade([{ layout, floors: FLOORS, edges: rectEdges(0, 0, 20, 12), flatRoof: true }], design, emptyMeshes(), undefined, true, rec, ctx);
  return { design, rec, m };
}
const at = (rec: ReturnType<typeof build>['rec'], x: number, floorZ: number) => rec.openings.find((o) => o.floorZ === floorZ && Math.abs(o.a.x - x) < 0.05)!;
const posts = (parts: readonly SymPart[]) => parts.filter((p) => p.name === 'Mullion');

describe('Absturzsicherung nach Landesrecht (Dok. 94 §4)', () => {
  it('keine unter 1 m Absturzhöhe, Fensterbrüstung bzw. Umwehrung je nach Höhe', () => {
    expect(guardFor(GUARD_MBO, 'french', 0.4, 0, false)).toBeNull();
    // Fenster mit Brüstung 0,50 m, Absturzhöhe 6,5 m: Fensterbrüstung 0,80 m → Geländer 0,30 m über der Unterkante; ein Kämpfer
    // liegt auf dem Horizont 0,90 m
    expect(guardFor(GUARD_MBO, 'window', 6.5, 0.5, false)!.top).toBeCloseTo(0.3, 6);
    expect(guardFor(GUARD_MBO, 'window', 6.5, 0.5, true)!.top).toBeCloseTo(0.4, 6);
    // über 12 m Absturzhöhe 0,90 m
    expect(guardFor(GUARD_MBO, 'window', 12.5, 0.5, true)!.top).toBeCloseTo(0.4, 6);
    // bodentief: Umwehrung 0,90 m bzw. 1,10 m
    expect(guardFor(GUARD_MBO, 'french', 6, 0, false)!.top).toBeCloseTo(0.9, 6);
    expect(guardFor(GUARD_MBO, 'french', 15, 0, false)!.top).toBeCloseTo(1.1, 6);
    // Brüstung hoch genug: keine
    expect(guardFor(GUARD_MBO, 'window', 6, 0.9, false)).toBeNull();
  });

  it('Fenstertür ohne Balkon: Geländer mit Oberkante auf der Höhe des Landes, nicht mehr fest 1,0 m', () => {
    const { rec, design } = build({});
    const low = at(rec, 14, 3), high = at(rec, 14, 15);
    // genau 12 m Absturzhöhe gilt noch als „bis 12 m“
    expect(at(rec, 14, 12).at!.top).toBeCloseTo(0.9, 6);
    expect(low.at!.top).toBeCloseTo(0.9, 6);
    expect(high.at!.top).toBeCloseTo(1.1, 6);
    // EG: keine Absturzsicherung
    expect(at(rec, 14, 0).at ?? null).toBeNull();
    const rail = (o: typeof low) => {
      const sym = finishParts(design.groups[o.group!]!, o.kind, o.L, o.z1 - o.z0, design.division, o.at!);
      const hr = resolveParts(sym, o.L, o.z1 - o.z0, o.depth, { guard: true, sill: false }).find((b) => b.part.name === 'Handrail')!;
      return hr.z1;
    };
    expect(rail(low)).toBeCloseTo(0.9, 6);
    expect(rail(high)).toBeCloseTo(1.1, 6);
  });
});

describe('Fensterformate (Dok. 94 §4)', () => {
  it('wirken nur an Fenstern von Aufenthaltsräumen ohne Küche, nicht am Laubengang', () => {
    expect(takesFormat({ kind: 'window', sill: 0.9, roomType: 'WOHNEN' })).toBe(true);
    expect(takesFormat({ kind: 'window', sill: 0.9 })).toBe(true);
    expect(takesFormat({ kind: 'window', sill: 0.9, roomType: 'KUECHE' })).toBe(false);
    expect(takesFormat({ kind: 'window', sill: 1.4, roomType: 'SCHLAFEN' })).toBe(false);
    expect(takesFormat({ kind: 'window', sill: 0.9, roomType: 'ZIMMER', gallery: true })).toBe(false);
  });

  it('Brüstung 50: Sturz bleibt, Kämpfer auf dem Horizont 0,90 m (mindestens Fensterbrüstung des Landes), kein Geländer; Küche und Bad bleiben', () => {
    const { rec, design } = build({ format: 'low' });
    const liv = at(rec, 2, 6);
    expect(liv.z0 - liv.floorZ).toBeCloseTo(0.5, 6);
    expect(liv.z1 - liv.floorZ).toBeCloseTo(0.9 + 1.385, 6);
    expect(liv.at).toEqual({ top: expect.closeTo(0.4, 6), transom: true });
    const sym = finishParts(design.groups[liv.group!]!, liv.kind, liv.L, liv.z1 - liv.z0, design.division, liv.at!);
    expect(sym.some((p) => p.when === 'guard')).toBe(false);
    const tr = sym.find((p) => p.name === 'Transom')!;
    expect(tr.z[1].d).toBeCloseTo(0.4, 6);
    // oberstes Geschoss über 12 m: 0,90 m
    expect(at(rec, 2, 12).at!.top).toBeCloseTo(0.4, 6);
    expect(at(rec, 6, 6).z0 - 6).toBeCloseTo(0.9, 6);
    expect(at(rec, 10, 6).z0 - 6).toBeCloseTo(1.4, 6);
  });

  it('bodentief mit Geländer bzw. mit Kämpfer', () => {
    const fl = build({ format: 'floor' }).rec;
    const o = at(fl, 2, 6);
    expect(o.kind).toBe('french');
    expect(o.z0).toBeCloseTo(6, 6);
    expect(o.at).toEqual({ top: expect.closeTo(0.9, 6), transom: false });
    const ft = build({ format: 'floorTransom' }).rec;
    expect(at(ft, 2, 6).at!.transom).toBe(true);
    // die Fenstertür des Grundrisses bekommt beim Format mit Kämpfer ebenfalls den Kämpfer
    expect(at(ft, 14, 6).at!.transom).toBe(true);
  });

  it('Ansichten und Kennzahlen zeichnen den Kämpfer wie das 3D', () => {
    const { rec, design } = build({ format: 'low' });
    const v = elevationViews(rec, design, 0).find((x) => x.compass === 'S')!;
    expect(v).toBeTruthy();
    const st = facadeStats(rec, design);
    expect(st.total.windows).toBeGreaterThan(0);
    // Material „Rahmen“ der Kämpfer zählt in der Ansichtsfläche
    expect(st.materials.some((m) => m.mat === 'frame')).toBe(true);
  });
});

describe('Teilung (Dok. 94 §5)', () => {
  const base = styleOf('render').groups['window:m']!;
  it('Goldener Schnitt: schmal ungeteilt, mittel ein Pfosten bei 0,382 · B, breit zwei Pfosten', () => {
    expect(posts(finishParts(base, 'window', 0.885, 1.385, 'phi', null))).toHaveLength(0);
    const one = posts(finishParts(base, 'window', 1.26, 1.385, 'phi', null));
    expect(one).toHaveLength(1);
    expect((one[0]!.x[0].d + one[0]!.x[1].d) / 2).toBeCloseTo(1.26 * 0.382, 6);
    expect(posts(finishParts(base, 'window', 2.01, 1.385, 'phi', null))).toHaveLength(2);
  });
  it('gleichmäßig lässt das Symbol unverändert; klassisch mit Oberlicht bei 0,618 · H', () => {
    expect(finishParts(base, 'window', 1.51, 1.385, 'even', null)).toBe(base);
    const cl = finishParts(base, 'french', 1.26, 2.285, 'classic', null);
    const fan = cl.find((p) => p.id === 'fanlight')!;
    expect((fan.z[0].d + fan.z[1].d) / 2).toBeCloseTo(2.285 * 0.618, 6);
    expect(posts(cl)[0]!.z[1].d).toBeCloseTo(2.285 * 0.618, 6);
  });
  it('Stile tragen ihre Teilung und ihr Format; der Stil mit Kämpfer setzt bodentiefe Fenster', () => {
    expect(resolveDesign({ style: 'classic' }).division).toBe('classic');
    expect(resolveDesign({ style: 'render' }).division).toBe('phi');
    expect(resolveDesign({ style: 'brick_tall' }).format).toBe('floorTransom');
    expect(resolveDesign({ style: 'brick_tall', format: 'plan' }).format).toBe('plan');
    expect(FACADE_STYLES.filter((s) => s.format).map((s) => s.id)).toEqual(['brick_tall', 'timber_floor', 'brick_low', 'render_low']);
  });
});

describe('Fassadenraster und Ordnung (Dok. 94 §7 Schritte 1 und 6)', () => {
  it('Raster geht als Vorgabe an den Generator, nur wenn gewählt', async () => {
    const { facadeGridOption } = await import('./facadeDesign');
    expect(facadeGridOption(null)).toBeNull();
    expect(facadeGridOption({ grid: 'plan' })).toBeNull();
    expect(facadeGridOption({ grid: 'narrow' })).toEqual({ fieldMm: 2500, widthsMm: [1135, 1760] });
    expect(facadeGridOption({ grid: 'wide' })).toEqual({ fieldMm: 3750, widthsMm: [1510, 2510] });
  });
  it('Signatur der Grundrisse ändert sich mit dem Raster, ohne Raster bleibt sie gleich', async () => {
    const { planSignature } = await import('../workspace/detailedPlans.svelte');
    const b = { id: 'b', type: 'building', footprint: [], properties: {}, detailing: { type: 'basic', floors: [] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 } } as never;
    const withGrid = { ...(b as object), properties: { facadeDesign: { style: 'render', grid: 'narrow' } } } as never;
    const withStyle = { ...(b as object), properties: { facadeDesign: { style: 'brick' } } } as never;
    expect(planSignature(withStyle, 'SN', 'auto', null as never)).toBe(planSignature(b, 'SN', 'auto', null as never));
    expect(planSignature(withGrid, 'SN', 'auto', null as never)).not.toBe(planSignature(b, 'SN', 'auto', null as never));
  });
  it('Ordnung: Breiten, schmalster Pfeiler, Gleichmaß der Achsen', async () => {
    const { facadeOrder } = await import('./facadeStats');
    const o = facadeOrder(build({}).rec);
    // Südseite je Geschoss: 1,26 / 1,01 / 0,885 / 1,135 – vier Breiten, Achsabstände rund 3,9 / 3,9 / 4,1 m, schmalster Pfeiler 2,74 m
    expect(o.widths).toBe(4);
    expect(o.minPier).toBeCloseTo(6 - 3.26, 6);
    expect(o.rhythm!).toBeGreaterThan(0.9);
  });
});
