import { describe, expect, it } from 'vitest';
import { unitSunHours, unitSunLevel, type SunPrism, type UnitSunInput } from '../src/environment/sun.js';

const box = (x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
];
const BERLIN = { lat: 52.52, lon: 13.4 };

describe('unitSunHours', () => {
  // Riegel 40 × 12 m in Ost-West-Richtung, 5 Geschosse à 3 m; je Geschoss eine Nord- und eine Südwohnung
  const bar: SunPrism = { polygon: box(0, 0, 40, 12), height: 15 };
  const south: UnitSunInput = { id: 'S', ring: box(10, 0, 20, 6), floorZ: 0 };
  const north: UnitSunInput = { id: 'N', ring: box(10, 6, 20, 12), floorZ: 0 };

  it('south flat gets many hours on 21 March, the north flat (only north facade) none', () => {
    const [s, n] = unitSunHours([south, north], [bar], BERLIN);
    expect(s).toBeGreaterThan(5);
    expect(n).toBeLessThan(0.5);
    expect(unitSunLevel(s)).toBe('high');
    expect(unitSunLevel(n)).toBe('fail');
  });

  it('a tall block in front shades the ground floor but not the top floor', () => {
    const shade: SunPrism = { polygon: box(0, -22, 40, -16), height: 20 };
    const top: UnitSunInput = { ...south, id: 'top', floorZ: 12 };
    const [ground, upper] = unitSunHours([south, top], [bar, shade], BERLIN);
    expect(ground).toBeLessThan(upper);
  });

  it('an end flat with a west gable sees the afternoon sun too', () => {
    const end: UnitSunInput = { id: 'E', ring: box(0, 6, 8, 12), floorZ: 0 };
    const [h] = unitSunHours([end], [bar], BERLIN);
    expect(h).toBeGreaterThan(1.5);
  });
});
