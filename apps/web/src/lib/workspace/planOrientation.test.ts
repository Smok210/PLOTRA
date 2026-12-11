// Gemeinsame Blattdrehung (Nutzer 11.12.2026): zwei parallele Häuser bestimmen die Ausrichtung, das dritte, schräge folgt ihnen
import { describe, expect, it } from 'vitest';
import { autoViewAngle, houseViewAngle, viewTf } from './planOrientation';
import type { Ring } from './floorPlan';

const rect = (w: number, h: number, deg: number): Ring => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return ([[0, 0], [w, 0], [w, h], [0, h]] as [number, number][]).map(([x, y]) => [x * c - y * s, x * s + y * c] as [number, number]);
};
const deg = (r: number) => (r * 180) / Math.PI;

describe('autoViewAngle', () => {
  it('richtet nach der meisten Grundfläche aus, Norden höchstens 45° von oben', () => {
    const th = autoViewAngle([{ ring: rect(40, 12, 30), rotation: 0 }, { ring: rect(36, 12, 30), rotation: 0 }, { ring: rect(30, 14, 48), rotation: 0 }]);
    expect(deg(th)).toBeCloseTo(30, 6);
    // die Kante liegt dann waagrecht auf dem Blatt
    const tf = viewTf(th);
    const r = rect(40, 12, 30), [a, b] = [tf(...r[0]!), tf(...r[1]!)];
    expect(Math.abs(a[1] - b[1])).toBeLessThan(1e-9);
    // 70° ≙ −20° (90°-Schritte), Hausdrehung zählt mit
    expect(deg(autoViewAngle([{ ring: rect(40, 12, 0), rotation: 70 }]))).toBeCloseTo(-20, 6);
    expect(autoViewAngle([])).toBe(0);
  });
  it('Ausrichtung an einem Haus wie das frühere Einzelblatt', () => {
    expect(deg(houseViewAngle(rect(30, 14, 48), 0))).toBeCloseTo(48 - 90, 6);
  });
});
