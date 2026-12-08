import { describe, expect, it } from 'vitest';
import type { BuildingObject, Point2 } from '../types';
import { scenarioPrisms, scenarioPrismsBody } from './scenarioPrisms';

const slab = (id: string, points: Point2[], pos = { x: 0, y: 0 }, visible = true): BuildingObject => ({
  id,
  type: 'building',
  footprint: { type: 'polyline', points, width: 12, alignment: 'center' },
  detailing: { type: 'basic', floors: [{ height: 4, functionId: 'commercial' }, { height: 3, functionId: 'residential' }], niaToGfaRatio: 0.8 },
  transformation: { position: { ...pos, z: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: visible }
});

describe('Baukörper des Szenarios für die Sonnenrechnung (UMW-B5)', () => {
  const a = slab('a', [{ x: 0, y: 0 }, { x: 30, y: 0 }]);
  const b = slab('b', [{ x: 0, y: 0 }, { x: 30, y: 0 }], { x: 0, y: -30 });
  const hidden = slab('c', [{ x: 0, y: 0 }, { x: 10, y: 0 }], { x: 100, y: 0 }, false);

  it('alle sichtbaren Gebäude in Projekt-Koordinaten (wie die App-Analyse)', () => {
    const ps = scenarioPrisms([a, b, hidden]);
    expect(ps).toHaveLength(2);
    expect(ps.every((p) => p.scenario && p.height > 0)).toBe(true);
    expect(Math.min(...ps[1]!.polygon.map((p) => p.y))).toBeCloseTo(-36, 6);
  });

  it('Anfrage an den Server: ohne das geplante Gebäude, auf cm gerundet', () => {
    const body = scenarioPrismsBody([a, b, hidden], 'a');
    expect(body).toHaveLength(1);
    expect(body[0]!.height).toBeGreaterThan(0);
    expect(body[0]!.polygon.every((p) => Math.round(p.x * 100) === p.x * 100)).toBe(true);
    expect(Object.keys(body[0]!).sort()).toEqual(['height', 'polygon']);
  });
});
