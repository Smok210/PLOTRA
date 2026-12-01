import { describe, expect, it } from 'vitest';
import type { Point2 } from '../types';
import { frontFinder, noiseFinder } from './facadeContext';

type Seg = [Point2, Point2];
const ring = (pts: [number, number][]): Seg[] => pts.map(([x, y], i) => [{ x, y }, { x: pts[(i + 1) % pts.length]![0], y: pts[(i + 1) % pts.length]![1] }] as Seg);

describe('Lage zur Straße (Dok. 76 §14)', () => {
  // Zeile 20 × 12 m, Straße 8 m südlich
  const own = ring([[0, 0], [20, 0], [20, 12], [0, 12]]);
  const street: Seg[] = [[{ x: -30, y: -8 }, { x: 50, y: -8 }]];

  it('ohne Straßenkante keine Aussage', () => {
    expect(frontFinder([], own)).toBeUndefined();
  });

  it('Zeile an der Straße: Südseite Straße, Nordseite und Giebel Hof', () => {
    const f = frontFinder(street, own)!;
    expect(f({ x: 10, y: 0 }, { x: 0, y: -1 })).toBe('street');
    expect(f({ x: 10, y: 12 }, { x: 0, y: 1 })).toBe('court');
    // Giebel: der schräge Blick trifft die Straße (Eckhaus-Wirkung nur bei kurzem Weg) – hier 30° von Ost nach Süd: 8 m / sin 30° = 16 m
    expect(f({ x: 20, y: 6 }, { x: 1, y: 0 })).toBe('street');
    // weiter als die Reichweite: Hof
    expect(frontFinder(street, own, 5)!({ x: 10, y: 0 }, { x: 0, y: -1 })).toBe('court');
  });

  it('Blockrand: die Hofseite sieht die Straße hinter dem eigenen Gebäude nicht', () => {
    // U-förmiger Block, Hof nach Norden offen; Straße im Süden
    const u = ring([[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]]);
    const f = frontFinder(street, u)!;
    // Hoffassade des Südriegels (Normale nach Norden)
    expect(f({ x: 15, y: 10 }, { x: 0, y: 1 })).toBe('court');
    // Hoffassade des Westflügels (Normale nach Osten): der Blick nach Südost trifft zuerst den Südriegel
    expect(f({ x: 10, y: 20 }, { x: 1, y: 0 })).toBe('court');
    expect(f({ x: 15, y: 0 }, { x: 0, y: -1 })).toBe('street');
  });
});

describe('Lärmklasse je Fassadenstelle', () => {
  const edges = [
    { a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, outward: { x: 0, y: -1 }, cls: 'very_loud' as const },
    { a: { x: 0, y: 12 }, b: { x: 20, y: 12 }, outward: { x: 0, y: 1 }, cls: 'quiet' as const },
  ];
  it('nächste Kante mit gleicher Richtung; ohne Kante in Reichweite keine Aussage', () => {
    const f = noiseFinder(edges)!;
    expect(f({ x: 5, y: 0.2 }, { x: 0, y: -1 })).toBe('very_loud');
    expect(f({ x: 5, y: 12 }, { x: 0, y: 1 })).toBe('quiet');
    expect(f({ x: 20, y: 6 }, { x: 1, y: 0 })).toBeNull();
    expect(f({ x: 5, y: 6 }, { x: 0, y: -1 })).toBeNull();
    expect(noiseFinder([])).toBeUndefined();
  });
});
