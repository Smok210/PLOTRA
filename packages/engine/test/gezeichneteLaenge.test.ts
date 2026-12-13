// Gezeichnete Gebäude enden, wo sie gezeichnet sind (Nutzer 11.12.2026: nach dem Fertigstellen im 3D beschnitten). Knick mit kurzem
// zweitem Schenkel, Ausrichtung rechts: vorher kürzte die Segmentierung den Eckschenkel am freien Ende auf das Giebelfenster (12,5 m)
// und ließ 9 m der gezeichneten Linie weg.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/index.js';

const footprint = { type: 'polyline', points: [{ x: -17.323, y: -32.708 }, { x: 8.127, y: 4.593 }, { x: 9.196, y: 28.115 }], width: 13.5, alignment: 'right' };
const building = {
  id: 'knick', type: 'building', footprint, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i ? 2.7 : 4.5, functionId: 'residential' })), niaToGfaRatio: 0.8 },
  properties: { isLocked: false, isVisible: true },
};
const len = (cl: { x: number; y: number }[]) => cl.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - cl[i]!.x, q.y - cl[i]!.y), 0);

describe('gezeichnete Länge', () => {
  it('Knick, Ausrichtung rechts: die Abschnitte reichen bis zum gezeichneten Ende', () => {
    const r = regenerateBuilding({ building, options: { changedParameter: 'unit_mix' } } as never);
    expect(r.success).toBe(true);
    // Knick 32°: seit 13.12.2026 auf Gehrung in zwei Flügel geteilt (Eckabschnitt dort nicht planbar) – Abschnitte aller Flügel
    const bs = r.plotraObjects.filter((o) => o.type === 'building') as unknown as { detailing: { blocks: { centerline: { x: number; y: number }[] }[] } }[];
    const blocks = bs.flatMap((b) => b.detailing.blocks);
    const end = blocks.at(-1)!.centerline.at(-1)!;
    // Ende der Mittellinie: gezeichneter Endpunkt um die halbe Tiefe versetzt
    const [p, q] = [footprint.points[1]!, footprint.points[2]!];
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    const want = { x: q.x - ((q.y - p.y) / l) * 6.75, y: q.y + ((q.x - p.x) / l) * 6.75 };
    expect(Math.hypot(end.x - want.x, end.y - want.y)).toBeLessThan(0.05);
    expect(blocks.reduce((s, bl) => s + len(bl.centerline), 0)).toBeGreaterThan(64);
  });
  it('der Generator darf weiter kürzen (keepLength: false)', () => {
    const r = regenerateBuilding({ building, options: { changedParameter: 'unit_mix', keepLength: false } } as never);
    const b = r.plotraObjects.find((o) => o.type === 'building') as { detailing: { blocks: { centerline: { x: number; y: number }[] }[] } };
    expect(b.detailing.blocks.reduce((s, bl) => s + len(bl.centerline), 0)).toBeLessThan(60);
  });
});
