import { describe, expect, it } from 'vitest';
import { enclosedNeighbours, isStreetUse, type EnclosureParcel } from './parcelEnclosed';

const rect = (id: string, x0: number, y0: number, x1: number, y1: number, street = false): EnclosureParcel => ({
  id,
  ring: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  area: (x1 - x0) * (y1 - y0),
  street
});

// Block 60 × 50 m: Hauptflurstück, zwei kleine Eckstücke (aneinander), Straßen rundum, ein großer Nachbar
const site = rect('848/a', 0, 0, 60, 40);
const cornerA = rect('849/a', 0, 40, 30, 50);
const cornerB = rect('849', 30, 40, 40, 50);
const neighbour = rect('853/4', 50, 40, 100, 50);
const streets = [rect('S-west', -10, -10, 0, 60, true), rect('S-north', -10, 50, 110, 60, true), rect('S-south', -10, -10, 110, 0, true), rect('S-east', 40, 40, 50, 50, true)];

describe('eingeschlossene Restflächen zum Grundstück (Nutzer 28.11.2026, Leipziger Str. 1)', () => {
  it('schlägt zwei aneinandergrenzende Eckstücke vor, nicht den großen Nachbarn und keine Straße', () => {
    const all = [site, cornerA, cornerB, neighbour, ...streets];
    expect(enclosedNeighbours([site], all).sort()).toEqual(['849', '849/a']);
  });
  it('kein Vorschlag, wenn das kleine Flurstück an fremde Grundstücke grenzt', () => {
    const other = rect('900', 0, 50, 40, 70);
    const all = [site, cornerA, cornerB, rect('853/4', 40, 40, 100, 50), other, rect('S-west', -10, -10, 0, 70, true)];
    expect(enclosedNeighbours([site], all)).toEqual([]);
  });
  it('erkennt Verkehrsflächen an der Nutzung', () => {
    expect(isStreetUse('Straßenverkehr')).toBe(true);
    expect(isStreetUse('Wohnbaufläche')).toBe(false);
  });
});
