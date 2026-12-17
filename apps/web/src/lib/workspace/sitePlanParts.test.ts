// Lageplan je Hausabschnitt (Nutzer 17.12.2026): Neustadt 848/a als Blockrand – jeder Abschnitt mit Geschossen und Höhe,
// Umriss als Vereinigung der Abschnitte (Außenring + Hof) ohne die Schlitzlinie des gespeicherten Rings.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import type { BuildingObject } from '../types';
import { buildingParts, sitePlanModel, sitePlanSVG } from './sitePlan';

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
