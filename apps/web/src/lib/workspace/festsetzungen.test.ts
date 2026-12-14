import { describe, expect, it } from 'vitest';
import { toLocalFestsetzungen } from './festsetzungen.svelte';

describe('toLocalFestsetzungen', () => {
  const ref: [number, number] = [11.966, 51.53];
  it('rechnet Flächen und Linien in lokale Meter um und schließt Ringe nicht doppelt', () => {
    const out = toLocalFestsetzungen(
      [
        { kind: 'buildable', plan: 'A', geometry: { type: 'Polygon', coordinates: [[[11.966, 51.53], [11.9661, 51.53], [11.9661, 51.5301], [11.966, 51.53]]] } },
        { kind: 'boundary', plan: 'A', geometry: { type: 'MultiLineString', coordinates: [[[11.966, 51.53], [11.9661, 51.53]], [[11.966, 51.53]]] } },
        { kind: 'zone', plan: 'A', geometry: { type: 'MultiPolygon', coordinates: [] }, zone: { name: 'WA' } },
      ],
      ref,
    );
    expect(out).toHaveLength(2);
    const b = out[0]!;
    expect(b.polygons[0]![0]).toHaveLength(3);
    expect(b.polygons[0]![0]![0]).toEqual({ x: 0, y: 0 });
    expect(b.polygons[0]![0]![1]!.x).toBeCloseTo(6.94, 1);
    expect(b.rings![0]).toHaveLength(4);
    expect(out[1]!.lines).toHaveLength(1);
  });
});

describe('festsetzungen.zones', () => {
  it('nimmt die Baugebiete des Plans am Grundstück und nummeriert gleiche Namen', async () => {
    const { festsetzungen } = await import('./festsetzungen.svelte');
    const sq = (x0: number, y0: number, d: number) => [[[x0, y0], [x0 + d, y0], [x0 + d, y0 + d], [x0, y0 + d], [x0, y0]]];
    festsetzungen.items = toLocalFestsetzungen(
      [
        { kind: 'scope', plan: 'Hier', geometry: { type: 'Polygon', coordinates: sq(11.965, 51.529, 0.002) } },
        { kind: 'scope', plan: 'Nachbar', geometry: { type: 'Polygon', coordinates: sq(11.97, 51.529, 0.002) } },
        { kind: 'zone', plan: 'Hier', geometry: { type: 'Polygon', coordinates: sq(11.965, 51.529, 0.001) }, zone: { name: 'WA', grz: 0.4 } },
        { kind: 'zone', plan: 'Hier', geometry: { type: 'Polygon', coordinates: sq(11.966, 51.529, 0.001) }, zone: { name: 'WA', grz: 0.3 } },
        { kind: 'zone', plan: 'Nachbar', geometry: { type: 'Polygon', coordinates: sq(11.97, 51.529, 0.001) }, zone: { name: 'MI' } },
      ],
      [11.966, 51.53],
    );
    expect(festsetzungen.planAtPlot).toBe('Hier');
    expect(festsetzungen.zones.map((z) => z.name)).toEqual(['WA 1', 'WA 2']);
    festsetzungen.clear();
  });
});
