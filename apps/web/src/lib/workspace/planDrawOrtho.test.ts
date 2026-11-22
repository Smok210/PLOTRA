// Nutzerwunsch 22.11.: beim Wandzeichnen mit gedrückter Umschalttaste gerade bzw. rechtwinklig – zum vorigen Abschnitt, zur Wand am
// Startpunkt (z. B. 90° zur Außenwand) und zu den Gebäudeachsen; auf der Geraden weiter Fang an Wandflächen.
import { describe, expect, it } from 'vitest';
import { fixture } from './__fixtures__/fixture';
import { parseFpModel } from './floorPlanDto';
import { snapGeometry } from './planSnapBind';
import { orthoDir, snapDrawPoint } from './planDrawBind';
import type { SnapKind } from './planSnap';

const v = fixture('planModel-zeile-neustadt');
const part = parseFpModel(v)![0]!;
const geom = snapGeometry(part, v.units);
const ALL = new Set<SnapKind>(['endpoint', 'midpoint', 'intersection', 'face', 'perpendicular', 'extension', 'angle', 'grid']);
const angleDeg = (a: number[], b: number[]) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

describe('Umschalt beim Wandzeichnen: gerade und rechtwinklig', () => {
  it('von einem Punkt im Raum schräg gezogen: Gebäudeachse (0° bzw. 90°)', () => {
    const base: [number, number] = [9, 3];
    const r = snapDrawPoint({ geom, guides: [], pts: [base], base }, [9.3, 5.2], { kinds: ALL, scale: 0.01, objectOff: true });
    expect(Math.abs(r.point[0] - base[0])).toBeLessThan(1e-6);
  });
  it('um die Ecke: 90° zum vorigen Abschnitt, auch wenn der schräg ist', () => {
    const a: [number, number] = [8, 2], b: [number, number] = [10, 2.7];
    const d = orthoDir({ geom, pts: [a, b] }, b, [9.6, 4.2])!;
    const u = [(b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]), (b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1])];
    expect(Math.abs(d[0] * u[0] + d[1] * u[1])).toBeLessThan(1e-9);
    const r = snapDrawPoint({ geom, guides: [], pts: [a, b], base: b }, [9.6, 4.2], { kinds: new Set<SnapKind>(['grid']), scale: 0.01, objectOff: true });
    expect(Math.abs(Math.abs(angleDeg(b, r.point) - angleDeg(a, b)) - 90)).toBeLessThan(0.01);
  });
  it('ohne Umschalt bleibt die Richtung frei', () => {
    const base: [number, number] = [9, 3];
    const r = snapDrawPoint({ geom, guides: [], pts: [base], base }, [9.37, 5.21], { kinds: new Set<SnapKind>(), scale: 0.01 });
    expect(Math.abs(r.point[0] - base[0])).toBeGreaterThan(0.1);
  });
});
