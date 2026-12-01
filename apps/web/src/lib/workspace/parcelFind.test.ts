// Flurstücks-Vorschlag aus der Projektbeschreibung (Dok. 88 §14): am Punkt der Adresse bzw. nach der genannten Nummer
import { describe, expect, it } from 'vitest';
import { ParcelMapLayer } from './parcelMap.svelte';

const square = (x: number, y: number, s = 0.001) => [[[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]];
function layer() {
  const map = { on() {}, isStyleLoaded: () => false } as never;
  const l = new ParcelMapLayer(map);
  const features = (l as unknown as { features: Map<string, unknown> }).features;
  const add = (id: string, label: string, x: number, y: number) =>
    features.set(id, { type: 'Feature', id, geometry: { type: 'MultiPolygon', coordinates: square(x, y) }, properties: { label, area: 100 } });
  add('a', 'Altstadt I, Flurstück 2523/19', 13.7, 51.05);
  add('b', 'Altstadt I, Flurstück 2523/1', 13.701, 51.05);
  add('c', 'Seevorstadt, Flurstück 12', 13.702, 51.05);
  add('d', 'Neustadt, Flurstück 12', 13.703, 51.05);
  return l;
}

describe('ParcelMapLayer.findParcel', () => {
  it('findet das Flurstück am Punkt', () => {
    expect(layer().findParcel([13.7015, 51.0505])).toBe('b');
    expect(layer().findParcel([13.8, 51.0505])).toBeNull();
  });
  it('findet die genannte Nummer genau (2523/1 ist nicht 2523/19)', () => {
    expect(layer().findParcel(null, '2523/1')).toBe('b');
    expect(layer().findParcel(null, '2523/19')).toBe('a');
  });
  it('mehrdeutige Nummer: nur mit Punkt', () => {
    expect(layer().findParcel(null, '12')).toBeNull();
    expect(layer().findParcel([13.7035, 51.0505], '12')).toBe('d');
  });
});
