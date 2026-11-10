import { describe, expect, it } from 'vitest';
import { topoexportTrees } from '../src/lib/contextTrees.js';

const B: [number, number, number, number] = [13.73, 51.06, 13.74, 51.07];
const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe('TopoExport trees', () => {
  it('without a key nothing is requested', async () => {
    let called = false;
    const r = await topoexportTrees(B, null, (async () => {
      called = true;
      return json({});
    }) as any);
    expect(r.trees).toEqual([]);
    expect(called).toBe(false);
  });
  it('looks up the newest TREES dataset and reads its points with height (bearer key, bbox, geojson)', async () => {
    const calls: { url: string; auth: string }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as Record<string, string>).Authorization });
      if (url.includes('/lookup'))
        return json({
          region: { name: 'Sachsen' },
          datasets: [
            { id: 'old', type: 'TREES', maxYear: 2020 },
            { id: 'new', type: 'TREES', maxYear: 2025, product: { name: 'Trees AI', publisher: { name: 'TopoExport' } } },
            { id: 'b', type: 'BUILDINGS_2D', maxYear: 2025 },
          ],
        });
      return json({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Point', coordinates: [13.735, 51.065] }, properties: { height: 14.25 } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [13.736, 51.066] }, properties: {} },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [14.5, 51.0] }, properties: { height: 9 } }, // outside
        ],
      });
    }) as any;
    const r = await topoexportTrees(B, 'test-key', fetchFn);
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.auth === 'Bearer test-key')).toBe(true);
    expect(calls[1].url).toContain('/datasets/new/features?bbox=13.73,51.06,13.74,51.07&format=geojson');
    expect(r.trees.map((t) => t.height)).toEqual([14.3, 8]);
    expect(r.trees.every((t) => t.source === 'topoexport')).toBe(true);
    expect(r.label).toContain('TopoExport');
  });
  it('an error (e.g. credits used up, 403) gives no trees and no failure', async () => {
    const r = await topoexportTrees(B, 'k', (async () => json({}, false)) as any);
    expect(r.trees).toEqual([]);
  });
});
