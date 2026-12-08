// Dok. 76 §21: Dachlandschaft, Eckbetonung, Eingänge, Belichtung im 3D, Erdgeschoss nach Nutzung, Nachbarn, Ort, Straßenansicht
import { describe, expect, it } from 'vitest';
import type { PtM } from '../workspace/floorPlanDto';
import { FACADE_WARN, composeFacade, emptyMeshes, emptyRecord, type FacadeContext, type FacadeLayout } from './facade3d';
import { resolveDesign, type FacadeDesign } from './facadeDesign';
import { addNeighbours, elevationViews } from './facadeElevation';
import { designOfStyle, siteFacts, suggestStyles } from '../workspace/facadeSuggest';
import { streetViewpoint } from '../workspace/streetView';

const rectEdges = (x0: number, y0: number, x1: number, y1: number): [PtM, PtM][] => {
  const r = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return r.map((p, i) => [p, r[(i + 1) % 4]!] as [PtM, PtM]);
};
const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
const S = { x: 0, y: -1 }, N = { x: 0, y: 1 };
const layout: FacadeLayout = {
  outline,
  openings: [
    { kind: 'window', a: { x: 2, y: 0 }, b: { x: 3.26, y: 0 }, n: S, sill: 0.9, height: 1.38, room: '0:r1' },
    { kind: 'window', a: { x: 6, y: 0 }, b: { x: 7.26, y: 0 }, n: S, sill: 0.9, height: 1.38, room: '0:r2' },
    { kind: 'window', a: { x: 4, y: 12 }, b: { x: 5.26, y: 12 }, n: N, sill: 0.9, height: 1.38, room: '0:r3' },
  ],
  freisitze: [],
  cores: [{ a: { x: 9, y: 0 }, b: { x: 11.6, y: 0 }, n: S }],
  galleries: [],
  facadeEdges: [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, n: S }, { a: { x: 20, y: 12 }, b: { x: 0, y: 12 }, n: N }],
  source: 'variant',
};

function build(d: FacadeDesign, floors = [0, 3, 6, 9].map((z) => ({ z, h: 3, commercial: false })), extra: { dim?: Set<string> } = {}, ctx: Pick<FacadeContext, 'frontAt' | 'noiseAt'> = {}) {
  const design = resolveDesign({ style: 'render', parapet: 0.4, ...d });
  const rec = emptyRecord(design);
  const m = composeFacade([{ layout, floors, edges: rectEdges(0, 0, 20, 12), flatRoof: true, ...extra }], design, emptyMeshes(), undefined, true, rec, ctx);
  return { design, rec, m };
}

describe('Dachlandschaft (Dok. 76 §21)', () => {
  it('Flachdach wird gezählt; Begrünung zählt die ganze Fläche', () => {
    const { rec } = build({ roof: 'roof_green' });
    expect(rec.roofs.area).toBeCloseTo(240, 0);
    expect(rec.roofs.green).toBeCloseTo(240, 0);
    expect(rec.roofs.pv).toBe(0);
  });
  it('Photovoltaik in Reihen mit 1 m Abstand zum Dachrand', () => {
    const { rec, m } = build({ pv: true });
    expect(rec.roofs.pv).toBeGreaterThan(40);
    expect(m.pv?.length).toBeGreaterThan(0);
    for (const it of rec.roofItems) for (const p of it.ring) {
      expect(p.x).toBeGreaterThanOrEqual(1 - 1e-6);
      expect(p.x).toBeLessThanOrEqual(19 + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(1 - 1e-6);
      expect(p.y).toBeLessThanOrEqual(11 + 1e-6);
    }
  });
  it('Dachterrasse im Süden, Module im Norden; zusammen nicht mehr als das Dach', () => {
    const { rec } = build({ pv: true, terrace: true });
    expect(rec.roofs.terrace).toBeGreaterThan(20);
    const ty = Math.max(...rec.roofItems.filter((i) => i.kind === 'terrace').flatMap((i) => i.ring.map((p) => p.y)));
    const py = Math.min(...rec.roofItems.filter((i) => i.kind === 'pv').flatMap((i) => i.ring.map((p) => p.y)));
    expect(ty).toBeLessThanOrEqual(py);
    expect(rec.roofs.terrace + rec.roofs.pv).toBeLessThan(rec.roofs.area);
  });
});

describe('Eckbetonung und Hauseingänge (Dok. 76 §21)', () => {
  it('Ecken über alle Geschosse im abgesetzten Material, um die Öffnungen herum', () => {
    const { rec, design } = build({ corner: true });
    expect(design.corner).toBe('brick_dark');
    const c = rec.trims.filter((t) => t.kind === 'corner');
    expect(new Set(c.map((t) => t.z0))).toEqual(new Set([0, 3, 6, 9]));
    expect(c.every((t) => t.mat === 'brick_dark')).toBe(true);
    // Fenster bei x = 2 … 3,26 bleibt frei
    expect(c.some((t) => t.face.n.y < 0 && t.s0 < 3 && t.s1 > 2.1 && t.z0 === 3)).toBe(false);
  });
  it('betonter Eingang: Portal und breites Vordach statt des kleinen', () => {
    const d = resolveDesign({ style: 'render', entrance: true });
    const names = d.groups.entrance!.map((p) => p.name);
    expect(names).toContain('Portal top');
    expect(names).toContain('Canopy, wide');
    expect(names).not.toContain('Canopy');
  });
});

describe('Belichtung im 3D (Dok. 76 §21)', () => {
  it('nur die Fenster der genannten Räume bekommen den roten Rahmen, in jedem Geschoss', () => {
    const none = build({});
    expect(none.m[FACADE_WARN]).toBeUndefined();
    const { m } = build({}, undefined, { dim: new Set(['0:r1']) });
    // ein Fenster × Wohngeschosse (EG ohne Gewerbe: 4) × vier Rahmenteile × 12 Dreiecke
    expect((m[FACADE_WARN]?.length ?? 0) / 9).toBe(4 * 4 * 12);
  });
});

describe('Erdgeschoss nach Nutzung (Dok. 76 §21)', () => {
  const floors = [{ z: 0, h: 4, commercial: true }, { z: 4, h: 3, commercial: false }];
  it('ohne Straßenlage: Schaufenster an allen Seiten', () => {
    const { rec } = build({}, floors);
    expect(rec.openings.filter((o) => o.floorZ === 0 && o.kind === 'shop').length).toBeGreaterThan(4);
  });
  it('mit Straße im Süden: Schaufenster zur Straße, Fenster zum Hof', () => {
    const { rec } = build({}, floors, {}, { frontAt: (_p, n) => (n.y < 0 ? 'street' : 'court') });
    const g = rec.openings.filter((o) => o.floorZ === 0);
    expect(g.filter((o) => o.kind === 'shop').every((o) => o.n.y < 0)).toBe(true);
    expect(g.some((o) => o.kind === 'window' && o.n.y > 0)).toBe(true);
  });
});

describe('Nachbarn in der Abwicklung (Dok. 76 §21)', () => {
  it('Nachbar in der Flucht erscheint neben dem Gebäude, einer weit hinten nicht', () => {
    const { rec, design } = build({});
    const views = elevationViews(rec, design, 0);
    const south = views.find((v) => v.compass === 'S')!;
    const w0 = south.x1 - south.x0;
    addNeighbours(views, rec, [
      { polygon: [{ x: 24, y: 0 }, { x: 34, y: 0 }, { x: 34, y: 10 }, { x: 24, y: 10 }], height: 15 },
      { polygon: [{ x: -40, y: 80 }, { x: -30, y: 80 }, { x: -30, y: 90 }, { x: -40, y: 90 }], height: 30 },
    ]);
    expect(south.neighbours?.length).toBe(1);
    expect(south.neighbours![0]!.h).toBe(15);
    expect(south.x1 - south.x0).toBeGreaterThan(w0 + 9);
  });
});

describe('Stil passend zum Ort (Dok. 76 §21)', () => {
  const block = (cx: number, cy: number, h: number) => ({ polygon: [{ x: cx, y: cy }, { x: cx + 30, y: cy }, { x: cx + 30, y: cy + 14 }, { x: cx, y: cy + 14 }], height: h });
  it('Norden: Backstein zuerst; drei Stile mit verschiedenen Wänden', () => {
    const s = suggestStyles(siteFacts({ x: 0, y: 0 }, [], 'HH'));
    expect(s).toHaveLength(3);
    expect(s[0]!.id).toBe('brick');
    expect(new Set(s.map((x) => resolveDesign({ style: x.id }).wall)).size).toBe(3);
  });
  it('dichte Gründerzeit in Sachsen: Putz mit Gliederung; hohe Nachbarn: Metall oder Beton', () => {
    const dense = Array.from({ length: 12 }, (_, i) => block(-90 + (i % 4) * 45, -60 + Math.floor(i / 4) * 40, 18));
    expect(suggestStyles(siteFacts({ x: 0, y: 0 }, dense, 'SN'))[0]!.id).toBe('classic');
    const tall = Array.from({ length: 6 }, (_, i) => block(-60 + i * 25, 30, 40));
    expect(['metal', 'concrete']).toContain(suggestStyles(siteFacts({ x: 0, y: 0 }, tall, null))[0]!.id);
  });
  it('Gestaltung eines Stils bringt seine Ordnung mit und behält die Schalter', () => {
    const d = designOfStyle('base_brick', { pv: true, corner: true });
    expect(d.scopes?.base?.wall).toBe('brick_dark');
    expect(d.pv).toBe(true);
    expect(d.corner).toBe(true);
  });
});

describe('Straßenansicht (Dok. 76 §21)', () => {
  const ring = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
  it('steht auf dem Gehweg gegenüber und blickt auf das Gebäude', () => {
    const v = streetViewpoint(ring, [[{ x: -10, y: -3 }, { x: 30, y: -3 }, 7]]);
    expect(v.at.y).toBeCloseTo(-15, 5);
    expect(v.look).toEqual({ x: 10, y: 6 });
  });
  it('ohne Straße 25 m vor der längsten Seite', () => {
    const v = streetViewpoint(ring, []);
    expect(Math.abs(v.at.y - 6)).toBeCloseTo(31, 5);
  });
});

describe('Stilbilder (Dok. 76 §23)', async () => {
  const { sampleThumb } = await import('./styleSample');
  it('Musterhaus zeigt Fenster, Glas und die Wand des Stils', () => {
    const a = sampleThumb({ style: 'brick' });
    const b = sampleThumb({ style: 'render' });
    expect(a).toContain('<svg');
    expect(a).not.toBe(b);
    expect(a).toContain(resolveDesign({ style: 'brick' }).wall === 'brick_red' ? '#a4573f' : '');
    expect((a.match(/<path/g) ?? []).length).toBeGreaterThan(40);
  });
});
