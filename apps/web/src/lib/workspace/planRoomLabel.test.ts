import { describe, expect, it } from 'vitest';
import { primaryLabel, roomLabelBaselines, roomLabelLayout, splitLabel, type LabelFits } from './planRoomLabel';

/** Raum w × h (Blatteinheiten), Zeichenbreite wie im Plan (0,54 × Schriftgröße + Rand) */
const room = (w: number, h: number): LabelFits => (text, size, lines) => text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
const base = { name: 1, area: 0.84 };

describe('Raumbeschriftung bei Platzmangel', () => {
  it('Teilen und kurzer Name', () => {
    expect(splitLabel('Wohnen/Kochen/Essen')).toEqual(['Wohnen/', 'Kochen/Essen']);
    expect(splitLabel('Schlafen')).toBeNull();
    expect(primaryLabel('Wohnen/Kochen/Essen')).toBe('Wohnen');
    expect(primaryLabel('Schlafen')).toBe('Schlafen');
  });

  it('breiter Raum: voller Name einzeilig', () => {
    expect(roomLabelLayout('Wohnen/Kochen/Essen', 'WOHNEN', '20,1 m²', room(20, 5), base)).toMatchObject({ lines: ['Wohnen/Kochen/Essen'], size: 1 });
  });

  it('schmaler Raum nach einer Teilung: zweizeilig, dann „Wohnen“, nicht nur die Fläche', () => {
    expect(roomLabelLayout('Wohnen/Kochen/Essen', 'WOHNEN', '20,1 m²', room(8.5, 5), base)!.lines).toEqual(['Wohnen/', 'Kochen/Essen']);
    // zu niedrig für drei Zeilen: kurzer Name
    expect(roomLabelLayout('Wohnen/Kochen/Essen', 'WOHNEN', '20,1 m²', room(8.5, 3), base)!.lines).toEqual(['Wohnen']);
    // noch schmaler: kurzer Name kleiner
    const l = roomLabelLayout('Wohnen/Kochen/Essen', 'WOHNEN', '20,1 m²', room(3.4, 3), base)!;
    expect(l.lines).toEqual(['Wohnen']);
    expect(l.size).toBeLessThan(0.9);
  });

  it('Schlafen bleibt „Schlafen“, solange es passt; dann Kürzel; zuletzt nur die Fläche bzw. nichts', () => {
    expect(roomLabelLayout('Schlafen', 'SCHLAFEN', '9,8 m²', room(5.4, 3), base)!.lines).toEqual(['Schlafen']);
    expect(roomLabelLayout('Schlafen', 'SCHLAFEN', '9,8 m²', room(4.2, 3), base)!.lines).toEqual(['Schlafen']);
    expect(roomLabelLayout('Schlafen', 'SCHLAFEN', '9,8 m²', room(3.4, 3), base)!.lines).toEqual(['Schl.']);
    expect(roomLabelLayout('Schlafen', 'SCHLAFEN', '9,8 m²', room(3.4, 1.5), base)).toMatchObject({ lines: [] });
    expect(roomLabelLayout('Schlafen', 'SCHLAFEN', '9,8 m²', room(1, 1), base)).toBeNull();
  });

  it('sehr schmaler Raum nach einer Teilung (≈ 1,7 m breit, Planschrift wie im Blatt): Kürzel in kleiner Schrift statt nichts', () => {
    const l = roomLabelLayout('Schlafen', 'SCHLAFEN', '10,8 m²', room(1.7, 6), { name: 0.6, area: 0.5 })!;
    expect(l.lines).toEqual(['Schl.']);
    expect(l.size).toBeCloseTo(0.6 * 0.66, 6);
  });

  it('Grundlinien: Block mittig, Fläche unter dem Namen', () => {
    const y = roomLabelBaselines({ lines: ['a', 'b'], size: 1, areaSize: 0.8 });
    expect(y.names[0]).toBeLessThan(y.names[1]!);
    expect(y.names[1]).toBeLessThan(y.area);
    // Blockhöhe 2 × 1,2 + 0,96 = 3,36 → erste Grundlinie −1,68 + 0,85
    expect(y.names[0]).toBeCloseTo(-0.83, 5);
  });
});
