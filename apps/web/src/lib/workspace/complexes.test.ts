// Gebäudeverbund (Dok. 69): Auswahl der Teile, gemeinsames Verschieben/Drehen, Vereinigung zum Umriss
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '@plotra/engine';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { complexCenter, complexIdOf, complexPartsOf, mergeComplex, moveObjects, replaceParts, rotateObjects, unionOfParts, worldOutline } from './complexes';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
];
function building(id: string, polygon: Point2[], opts: { complexId?: string; pos?: Point2; rot?: number; locked?: boolean; floors?: number } = {}): BuildingObject {
  return {
    id,
    type: 'building',
    footprint: { type: 'polygon', polygon },
    detailing: { type: 'basic', floors: Array.from({ length: opts.floors ?? 4 }, (_, i) => ({ height: i ? 3 : 4, functionId: i ? 'apartments' : 'commercial' })), niaToGfaRatio: 0.8 },
    transformation: { position: opts.pos ?? { x: 0, y: 0 }, rotation: opts.rot ?? 0 },
    properties: { isLocked: !!opts.locked, isVisible: true, ...(opts.complexId ? { complexId: opts.complexId } : {}) }
  };
}
const area = (q: Point2[]) => Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0) / 2);
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

// T aus zwei Teilen: Riegel 40 × 12 und Ansatz 12 × 20 (Fuge an y = 12), dazu ein fremdes Gebäude und ein zweiter Verbund
const bar = building('A', rect(0, 0, 40, 12), { complexId: 'A' });
const stem = building('A~1', rect(14, 12, 26, 32), { complexId: 'A', floors: 6 });
const lone = building('L', rect(60, 0, 80, 12));
const other1 = building('B', rect(0, 50, 20, 62), { complexId: 'B' });
const other2 = building('B~1', rect(20, 50, 32, 62), { complexId: 'B' });
const objects: PlotraObject[] = [bar, lone, stem, other1, other2];

describe('Verbund: Auswahl', () => {
  it('findet alle Teile desselben Verbunds, nicht die eines anderen', () => {
    expect(complexIdOf(stem)).toBe('A');
    expect(complexPartsOf(objects, 'A~1').map((p) => p.id)).toEqual(['A', 'A~1']);
    expect(complexPartsOf(objects, 'B').map((p) => p.id)).toEqual(['B', 'B~1']);
  });
  it('ein einzelnes Gebäude bzw. ein übrig gebliebenes Teil ist kein Verbund', () => {
    expect(complexPartsOf(objects, 'L')).toEqual([]);
    expect(complexPartsOf([bar, lone], 'A')).toEqual([]);
    expect(complexPartsOf(objects, null)).toEqual([]);
  });
});

describe('Verbund: gemeinsam verschieben und drehen', () => {
  it('verschiebt alle Teile um denselben Betrag, andere bleiben (gleiche Referenz)', () => {
    const next = moveObjects(objects, ['A', 'A~1'], 5, -3);
    const a = next.find((o) => o.id === 'A')!;
    const s = next.find((o) => o.id === 'A~1')!;
    expect(a.transformation.position).toEqual({ x: 5, y: -3 });
    expect(s.transformation.position).toEqual({ x: 5, y: -3 });
    expect(next.find((o) => o.id === 'L')).toBe(lone);
  });
  it('dreht die Teile um einen gemeinsamen Punkt: Lage zueinander bleibt, die Fuge schließt weiter', () => {
    const pivot = complexCenter([bar, stem])!;
    const next = rotateObjects(objects, ['A', 'A~1'], pivot, 37);
    const a = next.find((o) => o.id === 'A') as BuildingObject;
    const s = next.find((o) => o.id === 'A~1') as BuildingObject;
    expect(a.transformation.rotation).toBeCloseTo(37);
    expect(s.transformation.rotation).toBeCloseTo(37);
    // Abstände zwischen den Ecken beider Teile wie vorher (starre Drehung des ganzen Verbunds)
    const before = [...worldOutline(bar), ...worldOutline(stem)];
    const after = [...worldOutline(a), ...worldOutline(s)];
    for (let i = 0; i < before.length; i++) for (let j = i + 1; j < before.length; j++) expect(dist(after[i], after[j])).toBeCloseTo(dist(before[i], before[j]), 6);
    // die Mitte bleibt, wo sie war
    const c = complexCenter([a, s])!;
    expect(c.x).toBeCloseTo(pivot.x, 6);
    expect(c.y).toBeCloseTo(pivot.y, 6);
    // weiterhin ein zusammenhängender Umriss mit der Fläche beider Teile
    const u = unionOfParts([a, s]);
    expect(u.ok && area(u.ring)).toBeCloseTo(40 * 12 + 12 * 20, 0);
  });
  it('gesperrte Teile bleiben stehen', () => {
    const locked = building('A~1', rect(14, 12, 26, 32), { complexId: 'A', locked: true });
    const next = moveObjects([bar, locked], ['A', 'A~1'], 1, 1);
    expect(next[1]).toBe(locked);
  });
});

describe('Verbund: Umriss vereinigen', () => {
  it('vereinigt zwei Teile an gemeinsamer Fuge zu einem T-Umriss (8 Ecken, Fläche der Teile)', () => {
    const u = unionOfParts([bar, stem]);
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    expect(u.ring).toHaveLength(8);
    expect(area(u.ring)).toBeCloseTo(720, 3);
  });
  it('schließt Haarfugen (5 mm) zwischen den Teilen', () => {
    const gap = building('A~1', rect(14, 12.005, 26, 32), { complexId: 'A' });
    const u = unionOfParts([bar, gap]);
    expect(u.ok).toBe(true);
    if (u.ok) expect(area(u.ring)).toBeCloseTo(720, 0);
  });
  it('getrennte Teile ergeben keinen Umriss', () => {
    const far = building('A~1', rect(14, 20, 26, 40), { complexId: 'A' });
    expect(unionOfParts([bar, far])).toEqual({ ok: false, reason: 'apart' });
  });
  it('mergeComplex: Polygon-Gebäude mit id und complexId des Hauptteils, Geschosse vom höchsten Teil, lokale Koordinaten', () => {
    // Teile mit gemeinsamer Transformation (wie aus der Zerlegung) an verschobener, gedrehter Lage
    const tr = { pos: { x: 100, y: 50 }, rot: 30 };
    const p0 = building('A', rect(0, 0, 40, 12), { complexId: 'A', ...tr });
    const p1 = building('A~1', rect(14, 12, 26, 32), { complexId: 'A', floors: 6, ...tr });
    const m = mergeComplex([p1, p0]);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const b = m.building;
    expect(b.id).toBe('A');
    expect(b.properties.complexId).toBe('A');
    expect(b.transformation).toEqual({ position: { x: 100, y: 50 }, rotation: 30 });
    expect(b.detailing.type === 'basic' && b.detailing.floors.length).toBe(6);
    expect(b.footprint.type).toBe('polygon');
    // lokal = Umriss im Rahmen der Teile (achsparallel), Welt-Umriss = Vereinigung der Teile
    if (b.footprint.type === 'polygon') for (const q of b.footprint.polygon) expect([0, 14, 26, 40]).toContain(Math.round(q.x));
    expect(area(worldOutline(b))).toBeCloseTo(720, 1);
    const replaced = replaceParts([p0, lone, p1], [p0, p1], b);
    expect(replaced.map((o) => o.id)).toEqual(['A', 'L']);
  });
  it('Solitär aus dem Demo-Projekt: Fuge mit Gehrung (4,6°) schließt ohne Kerbe', () => {
    const tr = { position: { x: 0.672, y: 7.31 }, rotation: 0 };
    const wing = (id: string, points: Point2[], extra: Record<string, unknown>): BuildingObject => ({
      ...building(id, [], { complexId: 'S' }),
      footprint: { type: 'polyline', points, width: 13, alignment: 'center', ...extra },
      transformation: tr
    });
    const a = wing('S', [{ x: 28.846, y: 10.792 }, { x: -4.943155887314052, y: 2.334960983189353 }], { joints: { end: 4.6 } });
    const b = wing('S~1', [{ x: -16.46, y: 16.101 }, { x: -2.104, y: -26.353 }], { covered: [{ a: { x: -7.032, y: 8.512 }, b: { x: -2.854, y: -3.843 } }] });
    const u = unionOfParts([a, b]);
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    // der anstoßende Flügel endet mit der Gehrung genau an der Fassade des durchlaufenden: T-Umriss mit 8 Ecken, Fläche ohne Überlappung
    expect(u.ring).toHaveLength(8);
    expect(area(u.ring)).toBeCloseTo(area(worldOutline(a)) + area(worldOutline(b)), 0);
    // keine Ecke in der Fuge (vorher: Kerbe bis zur Mitte des Linienendes)
    const end = { x: -4.943 + 0.672, y: 2.335 + 7.31 };
    expect(Math.min(...u.ring.map((q) => dist(q, end)))).toBeGreaterThan(1);
  });
  it('Rundweg mit der Engine: zerlegtes T vereinigt sich wieder zum ursprünglichen Umriss', () => {
    const T: Point2[] = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 13 },
      { x: 36.5, y: 13 },
      { x: 36.5, y: 40 },
      { x: 23.5, y: 40 },
      { x: 23.5, y: 13 },
      { x: 0, y: 13 }
    ];
    const res = regenerateBuilding({
      projectId: 'p',
      building: building('T', T, { pos: { x: 10, y: 20 }, rot: 15 }) as never,
      blockPlanGenerationParamsList: [],
      userProjectDefaults: {} as never,
      options: {}
    } as never);
    const parts = res.plotraObjects.filter((o) => o.type === 'building') as unknown as BuildingObject[];
    expect(parts.length).toBeGreaterThan(1);
    expect(new Set(parts.map((p) => complexIdOf(p)))).toEqual(new Set(['T']));
    const m = mergeComplex(parts);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.building.id).toBe('T');
    // gleiche Fläche wie das gezeichnete T (Teile mit Fugen, Gehrungen und Wandtiefen: auf 2 % genau)
    expect(Math.abs(area(worldOutline(m.building)) - area(T)) / area(T)).toBeLessThan(0.02);
  });
});
