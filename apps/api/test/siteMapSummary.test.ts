// Zusammenfassung für den KI-Assistenten (get_site_map): Name und Meter vom selben Ziel, Änderungen des Teams angewandt.
import { describe, expect, it } from 'vitest';
import type { SiteMap, SiteMapEdits } from '../src/lib/site/mapTypes.js';
import { siteMapSummary } from '../src/lib/site/siteMapSummary.js';

const route = (poiId: string, length: number, air: number, minutes: number) => ({ category: 'supermarket' as const, poiId, pts: [0, 0, length, 0], length, air, detour: length / air, minutes });

function fixture(): SiteMap {
  return {
    base: { origin: [13.7, 51.0], radius: 1500, plot: [-10, -10, 10, -10, 10, 10, -10, 10] },
    pois: [
      { id: 'n1', category: 'supermarket', group: 'supply', name: 'Markt Nah', at: [300, 0], air: 290 },
      { id: 'n2', category: 'supermarket', group: 'supply', name: 'Markt Fern', at: [0, 900], air: 890 },
    ],
    reach: {
      walk: { speedKmh: 4.8, routes: [route('n1', 400, 290, 5)], poiNet: { n1: 400, n2: 1200 } },
      bike: { speedKmh: 14, routes: [route('n2', 950, 890, 4)], poiNet: { n1: 700, n2: 950 } },
    },
    structure: {
      axes: [
        { id: 'ax-a', pts: [-500, 5, 500, 5], cls: 'primary', name: 'Hauptstraße', cutStart: true, cutEnd: true },
        { id: 'ax-b', pts: [-500, 400, 500, 400], cls: 'secondary', name: 'Ringstraße', cutStart: true, cutEnd: true },
      ],
      nodes: [],
      transit: { lines: [], stops: [], routeData: true },
      corridors: [
        { id: 'gc-1', pts: [0, 0, 100, 100], label: 'Elbwiesen', links: ['Park A', 'Park B'] },
        { id: 'gc-2', pts: [0, 0, -100, 100], links: ['Park C'] },
      ],
      barriers: [],
      bridges: [],
      facts: { axesAtPlot: 1, nodesIn10min: 0, corridorsWithin400: 2 },
    },
    layers: { useShare500: {}, greenShare500: 0.2 },
    sources: [{ id: 'osm', name: 'OSM', attribution: '© OpenStreetMap', license: 'ODbL' }],
  } as unknown as SiteMap;
}

describe('siteMapSummary', () => {
  it('nennt beim Rad das eigene Ziel, wenn es ein anderes ist als zu Fuß', () => {
    const s = siteMapSummary(fixture());
    const n = s.nearest.supermarket!;
    expect(n.name).toBe('Markt Nah');
    expect(n.airM).toBe(290);
    expect(n.walk?.metres).toBe(400);
    expect(n.bike).toEqual({ minutes: 4, metres: 950, name: 'Markt Fern', airM: 890 });
  });

  it('gleiches Ziel: Rad ohne eigenen Namen', () => {
    const m = fixture();
    m.reach.bike.routes = [route('n1', 410, 290, 2)];
    expect(siteMapSummary(m).nearest.supermarket!.bike).toEqual({ minutes: 2, metres: 410 });
  });

  it('nur Rad-Weg: Name und Luftlinie vom Rad-Ziel', () => {
    const m = fixture();
    m.reach.walk.routes = [];
    const n = siteMapSummary(m).nearest.supermarket!;
    expect(n).toEqual({ name: 'Markt Fern', bike: { minutes: 4, metres: 950 }, airM: 890 });
  });

  it('ausgeblendete Achsen und Grünzüge fehlen, verschobene zählen mit neuer Lage', () => {
    const edits: SiteMapEdits = { hidden: ['ax-a', 'gc-1'], moved: { 'ax-b': [-500, 0, 0, 0, 500, 0] }, sketches: [] };
    const s = siteMapSummary(fixture(), edits);
    expect(s.axes.map((a) => a.name)).toEqual(['Ringstraße']);
    // an das Grundstück verschoben: berührt es jetzt
    expect(s.axes[0]!.touchesSite).toBe(true);
    expect(s.greenCorridors).toEqual([{ links: ['Park C'] }]);
    expect(s.teamEdits).toMatchObject({ hiddenSuggestions: 2, movedSuggestions: 1 });

    const plain = siteMapSummary(fixture());
    expect(plain.axes.map((a) => a.name)).toEqual(['Hauptstraße', 'Ringstraße']);
    expect(plain.axes.find((a) => a.name === 'Ringstraße')!.touchesSite).toBe(false);
    expect(plain.greenCorridors).toHaveLength(2);
  });
});
