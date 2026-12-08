import { describe, expect, it } from 'vitest';
import type { BuildingObject, Point2 } from '../types';
import { planMerge, touchingBuildings } from './mergeBuildings';

const line = (points: Point2[], id: string, pos = { x: 0, y: 0 }, width = 13): BuildingObject => ({
  id,
  type: 'building',
  footprint: { type: 'polyline', points, width, alignment: 'center' },
  detailing: { type: 'basic', floors: [{ height: 4, functionId: 'commercial' }], niaToGfaRatio: 0.8 },
  transformation: { position: { ...pos, z: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: true }
});
const poly = (polygon: Point2[], id: string): BuildingObject => ({
  id,
  type: 'building',
  footprint: { type: 'polygon', polygon },
  detailing: { type: 'basic', floors: [{ height: 4, functionId: 'commercial' }], niaToGfaRatio: 0.8 },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: true }
});
const round = (pts: Point2[]) => pts.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));

describe('Baukörper verschmelzen', () => {
  it('erkennt Berührung und Überlappung, aber nicht getrennte Gebäude', () => {
    const a = line([{ x: 0, y: 0 }, { x: 30, y: 0 }], 'a');
    const b = line([{ x: 30, y: 0 }, { x: 30, y: 30 }], 'b');
    const c = line([{ x: 100, y: 0 }, { x: 130, y: 0 }], 'c');
    expect(touchingBuildings([a, b, c], 'a').map((x) => x.id)).toEqual(['b']);
  });

  it('verbindet zwei Riegel Ende an Ende zu einem L', () => {
    const a = line([{ x: 0, y: 0 }, { x: 31, y: 0 }], 'a');
    const b = line([{ x: 30, y: 2 }, { x: 30, y: 30 }], 'b');
    const p = planMerge(a, b);
    expect(p.kind).toBe('line');
    if (p.kind !== 'line') return;
    expect(p.removeIds).toEqual(['b']);
    const fp = p.update[0].footprint;
    expect(fp.type === 'polyline' && round(fp.points)).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }]);
  });

  it('schließt einen offenen Block (U plus Riegel) zum Ring', () => {
    const u = line([{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }], 'u');
    const bar = line([{ x: 1, y: 30 }, { x: 39, y: 30 }], 'bar');
    const p = planMerge(bar, u);
    expect(p.kind).toBe('line');
    if (p.kind !== 'line') return;
    expect(p.closed).toBe(true);
    const fp = p.update[0].footprint;
    expect(fp.type === 'polyline' && fp.points.length).toBe(5);
  });

  it('Mittelriegel in einer O-Form wird ein Verbund mit Fugen und verdeckten Strecken („8“)', () => {
    const ring = line([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }, { x: 0, y: 0 }], 'o');
    // Riegel quer durch den Hof, Enden etwas in die Ringflügel hinein
    const bar = line([{ x: 30, y: 4 }, { x: 30, y: 36 }], 'm', { x: 0, y: 0 }, 12);
    const p = planMerge(bar, ring);
    expect(p.kind).toBe('joint');
    if (p.kind !== 'joint') return;
    const nb = p.update.find((b) => b.id === 'm')!;
    const no = p.update.find((b) => b.id === 'o')!;
    expect(nb.footprint.type === 'polyline' && round(nb.footprint.points)).toEqual([{ x: 30, y: 6.5 }, { x: 30, y: 33.5 }]);
    expect(nb.footprint.type === 'polyline' && nb.footprint.joints).toEqual({ start: 0, end: 0 });
    expect(no.footprint.type === 'polyline' && no.footprint.covered?.length).toBe(2);
    expect(nb.properties.complexId).toBe('o');
    expect(no.properties.complexId).toBe('o');
  });

  it('lehnt einen zu spitzen Stoß ab', () => {
    const slab = line([{ x: 0, y: 0 }, { x: 80, y: 0 }], 's');
    const bar = line([{ x: 40, y: 7 }, { x: 80, y: 30 }], 'b');
    expect(planMerge(bar, slab).kind).toBe('none');
  });

  it('vereinigt überlappende Polygon-Gebäude zu einem Umriss', () => {
    const a = poly([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }], 'a');
    const b = poly([{ x: 15, y: 5 }, { x: 40, y: 5 }, { x: 40, y: 15 }, { x: 15, y: 15 }], 'b');
    const p = planMerge(a, b);
    expect(p.kind).toBe('union');
    if (p.kind !== 'union') return;
    expect(p.update[0].id).toBe('a');
    expect(p.removeIds).toEqual(['b']);
    expect(p.update[0].footprint.type).toBe('polygon');
  });
});
