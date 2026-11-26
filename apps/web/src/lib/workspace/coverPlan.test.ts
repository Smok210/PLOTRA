import { describe, expect, it } from 'vitest';
import { coverPlanSVG } from './coverPlan';
import type { SitePlanModel } from './sitePlan';
import type { SiteMapBase } from './siteMapTypes';

const model = {
  shapes: [
    { id: 's', layer: 'site', pts: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }] },
    { id: 'b', layer: 'building', pts: [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }] }
  ],
  trees: [{ x: 15, y: 15 }],
  bounds: { minX: -20, minY: -20, maxX: 20, maxY: 20 },
  empty: false
} as unknown as SitePlanModel;
const base = {
  origin: [13.73, 51.06],
  radius: 800,
  plot: [],
  buildings: [{ ring: [40, 40, 60, 40, 60, 60, 40, 60], use: 'residential' }],
  streets: [{ pts: [-200, 30, 200, 30], cls: 'residential' }, { pts: [0, -200, 0, 200], cls: 'path' }],
  rail: [],
  water: [],
  waterLines: [],
  green: [],
  trees: [30, -30],
  contours: []
} as unknown as SiteMapBase;

describe('Deckblatt: Lageplan in Linien', () => {
  it('zeichnet Umgebung, Straßen als Doppellinie, Grundstück und Entwurf', () => {
    const svg = coverPlanSVG(model, { w: 1400, h: 990, ground: '#3E7C80', ink: '#FFFFFF', base, referencePoint: [13.73, 51.06] });
    expect(svg).not.toContain('NaN');
    expect(svg).toContain('stroke="#3E7C80"'); // Innenseite der Straße
    expect(svg).toContain('stroke-dasharray="12 5 2 5"'); // Grundstück
    expect(svg).toContain('class="cover-design"'); // Entwurf, deckend verschnitten
    expect(svg).toMatch(/fill="#3E7C80" stroke="none"/); // Umgebungsgebäude verschnitten
    // Grundstück rechts der Mitte (Mittelpunkt bei 64 % der Breite)
    const m = /M([\d.]+) [\d.]+L([\d.]+) [\d.]+L[\d.]+ [\d.]+L[\d.]+ [\d.]+Z" stroke-width="1.6" stroke-dasharray/.exec(svg)!;
    expect((+m[1] + +m[2]) / 2).toBeCloseTo(896, 0);
  });
  it('Grundrisse: Wände weiß, Wohnungen und Kerne farbig', () => {
    const plans = [{ outline: [[[-10, -5], [10, -5], [10, 5], [-10, 5]]], cores: [[[-1, -5], [1, -5], [1, 5], [-1, 5]]], units: [{ rings: [[[-10, -5], [-1, -5], [-1, 5], [-10, 5]]], color: '#B0C9EB' }] }] as never;
    const svg = coverPlanSVG(model, { w: 1400, h: 990, ground: '#3E7C80', ink: '#FFFFFF', plans, coreColor: '#D5DEDB' });
    expect(svg).toContain('class="cover-floor"');
    expect(svg).toContain('fill="#B0C9EB" stroke="#FFFFFF"');
    expect(svg).toContain('fill="#D5DEDB" stroke="#FFFFFF"');
    expect(svg).not.toContain('NaN');
  });
  it('ohne Grundkarte nur das Szenario', () => {
    const svg = coverPlanSVG(model, { w: 1400, h: 990, ground: '#3E7C80', ink: '#FFFFFF' });
    expect(svg).toContain('stroke-dasharray="12 5 2 5"');
    expect(svg).not.toContain('stroke="#3E7C80"');
  });
});
