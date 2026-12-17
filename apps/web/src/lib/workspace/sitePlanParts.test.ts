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
