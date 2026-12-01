import { describe, expect, it } from 'vitest';
import { footprintTileZoom } from './surroundFootprints';

/** Außenkarte eines quadratischen Projekts der Seite `m` um Dresden: 9-fache Breite wie in Viewport.svelte */
function surroundOf(m: number): [number, number, number, number] {
  const lat = 51.06;
  const dLat = (m * 4.5) / 110540;
  const dLon = (m * 4.5) / (111320 * Math.cos((lat * Math.PI) / 180));
  return [13.736 - dLon, lat - dLat, 13.736 + dLon, lat + dLat];
}

describe('footprintTileZoom', () => {
  it('nimmt für kleine Projekte die vollständige Stufe 15', () => {
    expect(footprintTileZoom(surroundOf(500))).toBe(15);
  });
  it('geht bei großen Projekten auf gröbere Kacheln statt mehr zu laden', () => {
    expect(footprintTileZoom(surroundOf(1000))).toBe(14);
    expect(footprintTileZoom(surroundOf(2000))).toBe(13);
  });
  it('lässt die Umrisse weg, wenn selbst Stufe 13 zu viele Kacheln bräuchte', () => {
    expect(footprintTileZoom([5, 47, 15, 55])).toBeNull();
  });
});
