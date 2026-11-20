// Berichtsblatt „Abstandsflächen“ (Vorlage Entwurf): Kennwerte, Aussage, Flächen im Lageplan
import { describe, expect, it } from 'vitest';
import { setbackHeadline, setbackPlanAreas, setbackSummary } from './setbackSheet';
import { sitePlanModel, sitePlanSVG } from './sitePlan';
import type { SetbackCheckJson } from '../api/endpoints';

const sq = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const CHECK: SetbackCheckJson = {
  areas: [
    { buildingId: 'b', polygon: sq(0, -6, 20, 6), depth: 6, height: 15, ok: true, issues: [], conflictArea: 0 },
    { buildingId: 'b', polygon: sq(20, 0, 6.4, 10), depth: 6.4, height: 16, ok: false, issues: ['plot', 'plot'], conflictArea: 12.5 },
    { buildingId: 'b', polygon: sq(0, 10, 20, 3), depth: 3, height: 6, ok: false, issues: ['overlap', 'building'], conflictArea: 4 },
  ],
  violations: 2,
  conflictArea: 16.5,
  rules: { factor: 0.4, minDepth: 3 },
  context: [{ buildingId: 'n', polygon: sq(-8, 0, 4, 10), depth: 4, height: 10, ok: true, issues: [], conflictArea: 0 }],
};

describe('setback sheet', () => {
  it('summary: areas, violations by issue (each wall once), depths, rule, neighbours', () => {
    const s = setbackSummary(CHECK);
    expect(s).toMatchObject({ areas: 3, violations: 2, conflictArea: 16.5, contextAreas: 1, contextConflicts: 0, factor: 0.4, minDepth: 3, maxDepth: 6.4, minDepthUsed: 3 });
    expect(s.byIssue).toEqual({ plot: 1, overlap: 1, building: 1 });
  });
  it('headline as a statement', () => {
    expect(setbackHeadline(setbackSummary(CHECK))).toBe('2 walls violate the setback areas');
    expect(setbackHeadline(setbackSummary({ ...CHECK, violations: 1 }))).toBe('1 wall violates the setback areas');
    expect(setbackHeadline(setbackSummary({ ...CHECK, violations: 0 }))).toBe('All 3 setback areas are kept');
    expect(setbackHeadline(null, true)).toBe('Setback areas are being checked');
    expect(setbackHeadline(null)).toBe('No buildings to check yet');
  });
  it('plan: own areas free/conflict, neighbours as existing; the window grows with the areas', () => {
    const areas = setbackPlanAreas(CHECK);
    expect(areas.map((a) => a.kind)).toEqual(['existing', 'free', 'conflict', 'conflict']);
    const building = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: sq(0, 0, 20, 10) }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, properties: { isVisible: true } };
    const model = sitePlanModel([building as never]);
    const svg = sitePlanSVG(model, { setbacks: areas });
    expect(svg).toContain('id="setbacks-conflict"');
    expect(svg).toContain('id="setbacks-free"');
    expect(svg).toContain('id="setbacks-existing"');
    const plain = sitePlanSVG(model);
    expect(plain).not.toContain('setbacks-');
    const vb = (s: string) => /viewBox="([^"]+)"/.exec(s)![1].split(' ').map(Number);
    expect(vb(svg)[0]).toBeLessThan(-8); // Fläche des Nachbarn links im Ausschnitt
  });
});
