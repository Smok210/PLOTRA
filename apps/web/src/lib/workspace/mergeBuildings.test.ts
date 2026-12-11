import { describe, expect, it } from 'vitest';
import type { BuildingObject, Point2 } from '../types';
import { mergeCluster, planMerge, planMergeAll, touchingBuildings } from './mergeBuildings';
import { worldOutline } from './complexes';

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

  // Nutzer 11.12.2026: mehrere übereinander gezeichnete Baukörper zu einem verschmelzen
  const area = (q: Point2[]) => Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0)) / 2;
  it('verschmilzt drei überlappende Baukörper zu einem Polygon-Gebäude', () => {
    const a = poly([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 14 }, { x: 0, y: 14 }], 'a');
    const b = poly([{ x: 15, y: 5 }, { x: 40, y: 5 }, { x: 40, y: 19 }, { x: 15, y: 19 }], 'b');
    const c = poly([{ x: 35, y: 10 }, { x: 49, y: 10 }, { x: 49, y: 40 }, { x: 35, y: 40 }], 'c');
    const far = poly([{ x: 100, y: 0 }, { x: 110, y: 0 }, { x: 110, y: 10 }, { x: 100, y: 10 }], 'far');
    const cl = mergeCluster([a, b, c, far], 'a');
    expect(cl.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    const p = planMergeAll(cl);
    expect(p.kind).toBe('union');
    if (p.kind !== 'union') return;
    expect(p.update.map((x) => x.id)).toEqual(['a']);
    expect(p.removeIds).toEqual(['b', 'c']);
    // Fläche der Vereinigung: 280 + 350 + 420 − Überlappungen (5·9 = 45, 5·9 = 45)
    expect(area(worldOutline(p.update[0]))).toBeCloseTo(280 + 350 + 420 - 45 - 45, 0);
  });

  it('teilt eine Vereinigung mit Hof in zwei hoffreie Teile eines Verbunds', () => {
    // U-Form (Polygon) und ein Riegel, der sie über die offene Seite schließt und an beiden Schenkeln übersteht
    const u = poly([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 28, y: 30 }, { x: 28, y: 12 }, { x: 12, y: 12 }, { x: 12, y: 30 }, { x: 0, y: 30 }], 'u');
    const bar = poly([{ x: -2, y: 26 }, { x: 42, y: 26 }, { x: 42, y: 40 }, { x: -2, y: 40 }], 'bar');
    const p = planMergeAll(mergeCluster([u, bar], 'u'));
    expect(p.kind).toBe('joint');
    if (p.kind !== 'joint') return;
    expect(p.update.map((x) => x.id).sort()).toEqual(['bar', 'u']);
    expect(p.update.every((x) => x.properties.complexId === 'u')).toBe(true);
    const total = 40 * 30 - 16 * 18 + 44 * 14 - 2 * 12 * 4;
    const sum = p.update.reduce((s, x) => s + area(worldOutline(x)), 0);
    expect(sum).toBeCloseTo(total, 0);
    // Schnitt über die kürzere Seite: jedes Teil hat höchstens 12 Ecken, keines ist ein Splitter
    for (const x of p.update) expect(area(worldOutline(x))).toBeGreaterThan(0.15 * total);
  });

  // Nutzer 11.12.2026: rechtsbündig gezeichnete Riegel, die sich an der Ecke überdecken, wurden ein Verbund aus zwei Stücken; drei
  // Riegel zum O wurden Polygon-Teile ohne Wohnungsteilung
  const side = (pts: [number, number][], id: string): BuildingObject => {
    const b = line(pts.map(([x, y]) => ({ x, y })), id, { x: 0, y: 0 }, 13.5);
    if (b.footprint.type === 'polyline') b.footprint.alignment = 'right';
    return b;
  };
  it('verbindet rechtsbündige Riegel mit überlappender Ecke zu einem L', () => {
    const p = planMergeAll([side([[0, 0], [50, 0]], 'a'), side([[45, -3], [45, 40]], 'b')]);
    expect(p.kind).toBe('line');
    if (p.kind !== 'line') return;
    expect(p.update[0].footprint.type === 'polyline' && p.update[0].footprint.points.length).toBe(3);
  });
  it('verkettet drei Riegel zu einem geschlossenen Ring', () => {
    const p = planMergeAll([side([[0, 0], [70, 0]], 'a'), side([[70, 0], [35, 60]], 'b'), side([[35, 60], [0, 0]], 'c')]);
    expect(p.kind).toBe('line');
    if (p.kind !== 'line') return;
    expect(p.closed).toBe(true);
    expect(p.removeIds).toEqual(['b', 'c']);
    const fp = p.update[0].footprint;
    expect(fp.type === 'polyline' && fp.points.length).toBe(4);
  });
});
