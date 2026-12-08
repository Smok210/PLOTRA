// Straßennamen vor den Kanten eines Grundstücks (Dok. 88): aus den Straßenachsen der Karte
import { describe, expect, it } from 'vitest';
import { streetNamesFromRoads } from './parcels.svelte';

// Quadrat 40 × 40 m, gegen den Uhrzeigersinn: Kante 0 = Süden, 1 = Osten, 2 = Norden, 3 = Westen
const ring = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 40 },
  { x: 0, y: 40 }
];

describe('streetNamesFromRoads', () => {
  it('findet die parallele Straße vor der Kante, die nächste gewinnt', () => {
    const roads = [
      { line: [{ x: -20, y: -8 }, { x: 60, y: -8 }], name: 'Südstraße' },
      { line: [{ x: -20, y: -30 }, { x: 60, y: -30 }], name: 'Fernstraße' },
      { line: [{ x: 48, y: -20 }, { x: 48, y: 60 }], name: 'Ostallee' },
      // quer zur Nordkante: zählt nicht
      { line: [{ x: 20, y: 45 }, { x: 20, y: 90 }], name: 'Querweg' },
      // ohne Namen: zählt nicht
      { line: [{ x: -6, y: -20 }, { x: -6, y: 60 }] }
    ];
    expect(streetNamesFromRoads(ring, roads)).toEqual(['Südstraße', 'Ostallee', null, null]);
  });

  it('weiter als 40 m entfernt oder ohne Straßen: null', () => {
    expect(streetNamesFromRoads(ring, [{ line: [{ x: -20, y: -60 }, { x: 60, y: -60 }], name: 'Weit' }])).toEqual([null, null, null, null]);
    expect(streetNamesFromRoads(ring, [])).toEqual([null, null, null, null]);
  });
});
