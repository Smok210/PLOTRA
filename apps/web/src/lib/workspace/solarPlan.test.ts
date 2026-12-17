// Belegungsplan im Solarblatt (Nutzer 17.12.2026): jedes Modul als eigene Fläche, Dachflächen ohne Triangulationslinien.
import { describe, expect, it } from 'vitest';
import { moduleCorners, solarPlanSVG } from './solarPlan';
import type { RoofFace, UsedFace } from './solar';
import type { PlacedModule } from './solarLayout';

const C = { roof: '#eee', roofLine: '#ccc', usedLine: '#111', moduleLine: '#fff', ink: '#111' };
// Flachdach 20 × 10 m aus zwei Dreiecken
const face = (id: string, x0: number): RoofFace =>
  ({ id, buildingId: 'b', blockIndex: 0, kind: 'flat', area: 200, usable: 180, tilt: 0, azimuth: 180, factor: 1, kwh: 900, suitable: true, z: 10, tris: [x0, 0, 10, x0 + 20, 0, 10, x0 + 20, 10, 10, x0, 0, 10, x0 + 20, 10, 10, x0, 10, 10] }) as RoofFace;
const mod = (x: number, y: number): PlacedModule => ({ x, y, z: 10.2, a: [1, 0, 0], s: [0, 0.94, 0.34], w: 1.1, h: 1.7, azimuth: 180, tilt: 20 });

describe('Belegungsplan Solar', () => {
  it('Modulecken in der Draufsicht', () => {
    const c = moduleCorners(mod(5, 5));
    expect(c[2]![0] - c[0]![0]).toBeCloseTo(1.1);
    expect(c[2]![1] - c[0]![1]).toBeCloseTo(1.7 * 0.94);
  });
  it('zeichnet alle Dachflächen, Außenkanten und jedes Modul', () => {
    const used: UsedFace[] = [{ face: face('f1', 0), moduleArea: 3.74, kwp: 0.86, modules: [mod(3, 3), mod(5, 3)] }];
    const svg = solarPlanSVG({ faces: [face('f1', 0), face('f2', 25)], used }, () => '#f90', C)!;
    expect(svg).toContain('<svg');
    // zwei Module in einem Pfad: zwei Teilpfade mit Z
    const modPath = svg.match(/<path d="([^"]*)" fill="#f90"\/>/)![1]!;
    expect(modPath.split('Z').filter(Boolean)).toHaveLength(2);
    // Außenkanten: belegte Fläche kräftig, freie Fläche hell; je Rechteck 4 Kanten (keine Diagonale)
    const edges = [...svg.matchAll(/<path d="([^"]*)" stroke="(#111|#ccc)"/g)];
    expect(edges.map((e) => e[2])).toEqual(['#111', '#ccc']);
    for (const e of edges) expect(e[1]!.split('M').filter(Boolean)).toHaveLength(4);
    expect(svg).toMatch(/\d+ m<\/text>/);
  });
  it('ohne Dachflächen kein Plan', () => {
    expect(solarPlanSVG({ faces: [], used: [] }, () => '#000', C)).toBeNull();
  });
});
