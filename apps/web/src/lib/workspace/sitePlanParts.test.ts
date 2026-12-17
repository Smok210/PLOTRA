// Lageplan je Hausabschnitt (Nutzer 17.12.2026): Neustadt 848/a als Blockrand – jeder Abschnitt mit Geschossen und Höhe,
// Umriss als Vereinigung der Abschnitte (Außenring + Hof) ohne die Schlitzlinie des gespeicherten Rings.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import type { BuildingObject } from '../types';
import { buildingParts, sitePlanModel, sitePlanSVG, growRing, unionRings } from './sitePlan';
import { polygonArea } from '../util/geo';

const fx = JSON.parse(readFileSync(new URL('./__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: BuildingObject[] };

describe('Lageplan je Hausabschnitt', () => {
  const b = fx.objects.find((o) => o.type === 'building' && o.detailing?.type === 'detailed') as BuildingObject;

  it('zeichnet jeden Abschnitt mit eigener Geschosszahl und Höhe', () => {
    const parts = buildingParts(b)!;
    expect(parts.length).toBe((b.detailing as { blocks: unknown[] }).blocks.length);
    for (const p of parts) {
      expect(p.pts.length).toBeGreaterThanOrEqual(4);
      expect(p.floors).toBeGreaterThan(0);
      expect(p.height).toBeGreaterThan(p.floors * 2.5);
    }
  });

  it('Umriss als Außenring und Hof, beschriftet je Abschnitt', () => {
    const m = sitePlanModel(fx.objects as never);
    const shape = m.shapes.find((s) => s.layer === 'building' && s.parts?.length)!;
    if (process.env.SITEPLAN_SVG) writeFileSync(process.env.SITEPLAN_SVG, sitePlanSVG(m, { aspect: 800 / 716, standalone: true }));
    // Umriss aus der Vereinigung der Abschnitte (der Ausschnitt hat zwei Winkel ohne Hof), nicht aus dem gespeicherten Ring
    expect(shape.outline?.length).toBeGreaterThanOrEqual(1);
    expect(new Set(shape.parts!.map((p) => p.floors)).size).toBeGreaterThan(1);
    const svg = sitePlanSVG(m, { aspect: 800 / 716 });
    const labels = [...svg.matchAll(/<text[^>]*>([IVXL]+(?: \+ \d*S)?)<\/text>/g)].map((x) => x[1]);
    expect(labels.length).toBe(m.shapes.reduce((n, s) => n + (s.parts?.length ?? 0), 0));
    expect(svg).toMatch(/\d+[.,]\d m<\/text>/);
  });
});

describe('Fugen zwischen Abschnitten', () => {
  const r = (x0: number, x1: number, y0 = 0, y1 = 13) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  it('Versatz vergrößert in beiden Umlaufrichtungen', () => {
    const a = r(0, 10);
    expect(Math.abs(polygonArea(growRing(a, 0.1)))).toBeGreaterThan(Math.abs(polygonArea(a)));
    expect(Math.abs(polygonArea(growRing([...a].reverse(), 0.1)))).toBeGreaterThan(Math.abs(polygonArea(a)));
  });
  it('Abschnitte mit 1 cm Versatz an der Fuge ergeben einen Umriss ohne Lücke', () => {
    const a = r(0, 10);
    const b = [{ x: 10.01, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 13 }, { x: 10, y: 13 }];
    const u = unionRings([a, b])!;
    expect(u).toHaveLength(1);
    expect(u[0]!.length).toBeLessThanOrEqual(6);
  });
  it('echte Höfe bleiben', () => {
    const u = unionRings([r(0, 40, 0, 10), r(0, 40, 30, 40), r(0, 10, 0, 40), r(30, 40, 0, 40)])!;
    expect(u).toHaveLength(2);
  });
});

describe('Straßen im Lageplan (Nutzer 17.12.2026)', () => {
  it('Straßenkanten mit Begrenzungslinie, Fläche und je Straße einem Namen', () => {
    const m = sitePlanModel(fx.objects as never);
    expect(m.streets?.length).toBe(6);
    // nach außen gerichtet: die Achse liegt außerhalb des Baufelds
    const svg = sitePlanSVG(m, { aspect: 800 / 716 });
    if (process.env.SITEPLAN_STREETS) writeFileSync(process.env.SITEPLAN_STREETS, sitePlanSVG(m, { aspect: 800 / 716, standalone: true }));
    const names = [...svg.matchAll(/<textPath[^>]*>([^<]+)</g)].map((x) => x[1]);
    expect(new Set(names)).toEqual(new Set(['Hedwigstraße', 'Uferstraße', 'Leipziger Str.']));
    expect(names.length).toBe(3);
    expect(sitePlanSVG(m, { streets: false })).not.toContain('street-names');
  });
  it('Straßenachsen wie Mapbox: Rand und Fahrbahn, Name auf der Achse', () => {
    const m0 = sitePlanModel(fx.objects as never);
    // Achsen aus den Straßenkanten, 60 m verlängert (Ersatz für die Mapbox-Kacheln)
    const roads = m0.streets!.map((st) => {
      const L = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y);
      const t = { x: (st.b.x - st.a.x) / L, y: (st.b.y - st.a.y) / L };
      const c = (p: { x: number; y: number }, k: number) => ({ x: p.x + st.n.x * st.half + t.x * k, y: p.y + st.n.y * st.half + t.y * k });
      return { line: [c(st.a, -60), c(st.b, 60)], cls: st.half > 10 ? 'secondary' : 'street', ...(st.name ? { name: st.name } : {}) };
    });
    const m = sitePlanModel(fx.objects as never, { roads });
    const svg = sitePlanSVG(m, { aspect: 800 / 716 });
    if (process.env.SITEPLAN_STREETS) writeFileSync(process.env.SITEPLAN_STREETS, sitePlanSVG(m, { aspect: 800 / 716, standalone: true }));
    expect(svg).toContain('id="roads"');
    expect(svg).not.toContain('id="streets"');
    expect([...svg.matchAll(/<textPath[^>]*>([^<]+)</g)].map((x) => x[1]).sort()).toEqual(['Hedwigstraße', 'Leipziger Str.', 'Uferstraße']);
  });
});

describe('Lageplan mit Umgebung (Nutzer 17.12.2026)', () => {
  it('Flurstücke, Verkehrsflächen, Bestand und Bestandsbäume', () => {
    const m0 = sitePlanModel(fx.objects as never);
    // Ersatz für Kataster und Umgebung: je Straßenkante eine Verkehrsfläche, dahinter Bestandsblöcke und Bäume am Rand
    const parcels: { polygons: { x: number; y: number }[][][]; label: string; road: boolean }[] = [];
    const context: { id: string; polygon: { x: number; y: number }[]; height: number }[] = [];
    const trees: { position: { x: number; y: number }; crownDiameter: number }[] = [];
    m0.streets!.forEach((st, i) => {
      const L = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y);
      const t = { x: (st.b.x - st.a.x) / L, y: (st.b.y - st.a.y) / L };
      const P = (p: { x: number; y: number }, k: number, w: number) => ({ x: p.x + t.x * k + st.n.x * w, y: p.y + t.y * k + st.n.y * w });
      const W = st.half * 2;
      parcels.push({ polygons: [[[P(st.a, -30, 0), P(st.b, 30, 0), P(st.b, 30, W), P(st.a, -30, W)]]], label: `90${i}`, road: true });
      parcels.push({ polygons: [[[P(st.a, 0, W), P(st.b, 0, W), P(st.b, 0, W + 30), P(st.a, 0, W + 30)]]], label: `84${i}/${i + 1}`, road: false });
      context.push({ id: `c${i}`, polygon: [P(st.a, 4, W + 3), P(st.b, -4, W + 3), P(st.b, -4, W + 15), P(st.a, 4, W + 15)], height: 15 });
      for (let k = 6; k < L; k += 11) trees.push({ position: P(st.a, k, W - 2.2), crownDiameter: 7 });
    });
    const m = sitePlanModel(fx.objects as never, { parcels, context: context as never, trees });
    const svg = sitePlanSVG(m, { aspect: 800 / 716 });
    if (process.env.SITEPLAN_ENV) writeFileSync(process.env.SITEPLAN_ENV, sitePlanSVG(m, { aspect: 800 / 716, standalone: true }));
    expect(svg).toContain('id="road-parcels"');
    expect(svg).toContain('id="parcels"');
    expect(svg).toContain('id="context-trees"');
    expect(svg).toMatch(/<text[^>]*>84\d\/\d<\/text>/);
  });
});

describe('Abstandsflächen: Umgebung blass (Nutzer 18.12.2026)', () => {
  it('Bestand, Kataster und Straßen mit verringerter Deckkraft', () => {
    const parcels = [{ polygons: [[[{ x: -80, y: -80 }, { x: -60, y: -80 }, { x: -60, y: -60 }]]], label: '1', road: true }];
    const m = sitePlanModel(fx.objects as never, { parcels, trees: [{ position: { x: -70, y: -70 }, crownDiameter: 6 }] });
    const faint = sitePlanSVG(m, { faintContext: true });
    expect(faint).toContain('<g id="road-parcels" opacity="0.4"');
    expect(faint).toContain('<g id="context-trees" opacity="0.4"');
    expect(faint).not.toContain('<g id="building" opacity');
    expect(sitePlanSVG(m)).not.toContain('opacity="0.4"');
  });
});
