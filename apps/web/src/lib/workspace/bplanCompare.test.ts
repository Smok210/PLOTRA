import { describe, expect, it } from 'vitest';
import { compareSurroundings, compareZone, deviations, surroundingsOf, windowShare } from './bplanCompare';
import type { BplanZone } from './bplanTypes';

const zone = (z: Partial<BplanZone>): BplanZone => ({ id: 'z', name: 'WA 1', origin: 'manual', confirmed: false, ...z });
const sq = (x: number, y: number, w: number, h = w): number[] => [x, y, x + w, y, x + w, y + h, x, y + h];

describe('compareZone', () => {
  it('zeigt Überschreitung mit Betrag und Prozent', () => {
    const rows = compareZone(zone({ grz: 0.4, gfz: 1.2, storeys: 3, eavesM: 10.5 }), { grz: 0.46, gfz: 1.9, storeysMax: 5, heightMax: 16.2 });
    expect(rows.map((r) => [r.key, r.state])).toEqual([['grz', 'over'], ['gfz', 'over'], ['storeys', 'over'], ['eaves', 'over']]);
    expect(rows[1].delta).toBeCloseTo(0.7);
    expect(rows[1].deltaPct).toBeCloseTo(58.33, 1);
    expect(rows[2].delta).toBe(2);
    expect(rows[3].delta).toBeCloseTo(5.7);
    expect(deviations(rows)).toBe(4);
  });

  it('eingehalten, auch bei Rundungsrauschen; ohne Entwurfswert offen', () => {
    const rows = compareZone(zone({ grz: 0.4, gfz: 1.2, storeys: 4 }), { grz: 0.4004, storeysMax: 4 });
    expect(rows.map((r) => r.state)).toEqual(['kept', 'open', 'kept']);
    expect(deviations(rows)).toBe(0);
  });

  it('absolute Grundfläche und Geschossfläche statt Zahlen', () => {
    const rows = compareZone(zone({ gr: 250, gf: 900 }), { builtArea: 300, gfa: 880, grz: 0.9, gfz: 9 });
    expect(rows.map((r) => [r.key, r.state, r.unit])).toEqual([['gr', 'over', 'm²'], ['gf', 'kept', 'm²']]);
  });

  it('zwingende Geschosszahl: auch weniger weicht ab', () => {
    expect(compareZone(zone({ storeys: 4, storeysKind: 'mandatory' }), { storeysMax: 4, storeysMin: 3 })[0]).toMatchObject({ state: 'under', delta: -1, mandatory: true });
    expect(compareZone(zone({ storeys: 4, storeysKind: 'mandatory' }), { storeysMax: 5, storeysMin: 4 })[0]).toMatchObject({ state: 'over', delta: 1 });
    expect(compareZone(zone({ storeys: 4, storeysKind: 'mandatory' }), { storeysMax: 4, storeysMin: 4 })[0].state).toBe('kept');
  });

  it('Mindest- und Höchstmaß', () => {
    const z = zone({ storeys: 5, storeysMin: 3, storeysKind: 'range' });
    expect(compareZone(z, { storeysMax: 4, storeysMin: 2 })[0]).toMatchObject({ state: 'under', delta: -1, targetMin: 3 });
    expect(compareZone(z, { storeysMax: 6, storeysMin: 3 })[0]).toMatchObject({ state: 'over', delta: 1 });
    expect(compareZone(z, { storeysMax: 5, storeysMin: 3 })[0].state).toBe('kept');
  });
});

describe('surroundingsOf', () => {
  // Grundstück 0..40; Straße bei y = 60 (West–Ost); Querstraße bei x = 200
  const plot = sq(0, 0, 40);
  const streets = [
    { pts: [-300, 60, 300, 60], cls: 'residential' },
    { pts: [200, -300, 200, 300], cls: 'tertiary' },
    { pts: [-300, -20, 300, -20], cls: 'path' },
  ];
  const b = (x: number, y: number, levels?: number, w = 12) => ({ ring: sq(x, y, w), levels });

  it('zählt Baublock und gegenüberliegende Straßenseite, nicht den übernächsten Block', () => {
    const s = surroundingsOf({
      plot,
      streets,
      buildings: [
        b(60, 0, 3), // gleicher Block
        b(-50, 10, 4), // gleicher Block
        b(0, -60, 2), // hinter einem Fußweg: teilt den Block nicht
        b(10, 75, 5), // gegenüber
        b(10, 140, 9), // gegenüber, aber weiter als 60 m
        b(230, 80, 12), // zwei Straßen gekreuzt
        b(10, 10, 7), // auf dem Grundstück
        b(70, 30, 1, 5), // Nebengebäude
      ],
    })!;
    expect(s).toMatchObject({ count: 4, sameBlock: 3, opposite: 1, withLevels: 4, storeysMin: 2, storeysMax: 5, storeysMedian: 3.5 });
    expect(s.footprintMax).toBe(144);
  });

  it('Gebäude ohne Geschossangabe zählen für die Grundfläche', () => {
    const s = surroundingsOf({ plot, streets, buildings: [b(60, 0), b(-50, 10, 3, 20)] })!;
    expect(s).toMatchObject({ count: 2, withLevels: 1, storeysMin: 3, storeysMax: 3, footprintMin: 144, footprintMax: 400 });
  });

  it('ohne Umgebung leer, ohne Grundstück null', () => {
    expect(surroundingsOf({ plot, streets, buildings: [] })).toMatchObject({ count: 0 });
    expect(surroundingsOf({ plot: [0, 0, 1, 1], streets, buildings: [] })).toBeNull();
  });
});

describe('compareSurroundings', () => {
  it('nur das Überschreiten des Rahmens ist eine Abweichung', () => {
    const s = { count: 5, sameBlock: 4, opposite: 1, withLevels: 5, storeysMin: 2, storeysMax: 4, storeysMedian: 3, footprintMin: 80, footprintMax: 300, footprintMedian: 150 };
    const over = compareSurroundings(s, { storeysMax: 6, storeysMin: 5, footprintMax: 520 });
    expect(over.map((r) => [r.key, r.state, r.delta])).toEqual([['storeys', 'over', 2], ['footprint', 'over', 220]]);
    const low = compareSurroundings(s, { storeysMax: 1, storeysMin: 1, footprintMax: 60 });
    expect(low.map((r) => r.state)).toEqual(['kept', 'kept']);
  });
});

describe('Baufenster', () => {
  const win: [number, number][] = [[0, 0], [40, 0], [40, 20], [0, 20]];
  const box = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  it('Anteil des Entwurfs im Fenster, mit Toleranz am Rand', () => {
    expect(windowShare([box(5, 5, 20, 10)], [win])).toBe(1);
    // 0,5 m über den Rand: innerhalb der Toleranz
    expect(windowShare([box(20.5, 5, 20, 10)], [win])).toBe(1);
    // halb draußen
    expect(windowShare([box(30, 5, 20, 10)], [win])).toBeCloseTo(0.55, 1);
    expect(windowShare([box(100, 100, 10, 10)], [win])).toBe(0);
    expect(windowShare([], [win])).toBeUndefined();
  });
  it('Vergleichszeile: eingehalten ab 97 %, sonst Abweichung in Prozentpunkten', () => {
    const zone = { id: 'z', name: 'WA', origin: 'manual' as const, confirmed: true };
    expect(compareZone(zone, { windowShare: 0.98 })).toEqual([{ key: 'window', target: 100, actual: 98, delta: 0, deltaPct: 0, state: 'kept', unit: '%', decimals: 0 }]);
    expect(compareZone(zone, { windowShare: 0.8 })[0]).toMatchObject({ state: 'under', actual: 80, delta: -20 });
    expect(compareZone(zone, {})).toEqual([]);
  });
});
