// Fensterregel des Editors (planOpening.ts) = Regel des Generators: die gespiegelten Werte gegen die Quellen von @plotra/floorplan
// (der Generator gehört nicht ins Web-Bündel, planedit darf ihn nicht importieren – deshalb hier über den Quelltext).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FRENCH_DOOR_MIN_M, WINDOWS_PER_STRETCH, WINDOW_AXIS_M, WINDOW_CORNER_M, WINDOW_FINE_M, WINDOW_HEAD_M, WINDOW_PIER_M, WINDOW_RATIO, WINDOW_SILL_M, WINDOW_TARGET, WINDOW_WIDTHS, gridCenter, pickWindowWidth, windowGridOrigin } from '../src/planOpening.js';
import type { FpModel } from '../src/floorPlanDto.js';

const src = (path: string): string => readFileSync(new URL(`../../floorplan/src/${path}`, import.meta.url), 'utf8');
const num = (text: string, re: RegExp): number => { const m = re.exec(text); if (!m) throw new Error(`nicht gefunden: ${re}`); return Number(m[1]); };

describe('Werte wie im Generator', () => {
  const params = src('rules/paramMap.ts'), model = src('model/index.ts'), windows = src('gen/detail/windows.ts');
  const rules = JSON.parse(src('data/rules.json')) as { dimensions: { windowToFloorTarget: number; windowToFloorMin: number; doorClearWidth: { entrance: number; interior: number } } };
  it('Raster, Okta-Breiten, Pfeiler, Ecke, Brüstung, Sturz, Fenstertür', () => {
    expect(WINDOW_AXIS_M * 1000).toBe(num(model, /AXIS_GRID_MM = (\d+)/));
    expect(WINDOW_FINE_M * 1000).toBe(num(model, /export const GRID_MM = (\d+)/));
    const win = /'design\.window': design\(\[k\((\{[^}]*\})\)\]/.exec(params)![1]!;
    const obj = JSON.parse(win.replace(/(\w+):/g, '"$1":')) as { sill: number; head: number; cornerMin: number; roughWidths: number[]; frenchDoorMin: number };
    expect([...WINDOW_WIDTHS]).toEqual(obj.roughWidths);
    expect(WINDOW_SILL_M).toBe(obj.sill);
    expect(WINDOW_HEAD_M).toBe(obj.head);
    expect(WINDOW_CORNER_M).toBe(obj.cornerMin);
    expect(FRENCH_DOOR_MIN_M).toBe(obj.frenchDoorMin);
    expect(WINDOW_PIER_M).toBe(num(params, /'design\.windowPier': design\(\[k\(([\d.]+)\)\]/));
    expect(WINDOWS_PER_STRETCH).toBe(num(windows, /MAX_WINDOWS_PER_CONTACT = (\d+)/));
  });
  it('Belichtung: Zielwert und gesetzlicher Mindestwert', () => {
    expect(WINDOW_TARGET).toBe(rules.dimensions.windowToFloorTarget);
    expect(WINDOW_RATIO).toBe(rules.dimensions.windowToFloorMin);
  });
});

describe('Regel', () => {
  it('pickWindowWidth: kleinste Okta-Breite über dem Bedarf, sonst die größte, die passt', () => {
    expect(pickWindowWidth(1.1, 3)).toBe(1.135);
    expect(pickWindowWidth(3, 1.3)).toBe(1.26);
    expect(pickWindowWidth(0.5, 0.8)).toBeNull();
  });
  it('Rasterursprung aus den Fenstern der Wand (häufigster Rest), Mitten auf dem Raster', () => {
    const part = { windows: [{ wallId: 'w', t: 2.95 }, { wallId: 'w', t: 4.825 }, { wallId: 'w', t: 6.3 }, { wallId: 'x', t: 0.1 }] } as unknown as FpModel;
    expect(windowGridOrigin(part, 'w', WINDOW_AXIS_M)).toBeCloseTo(0.45, 6);
    expect(windowGridOrigin(part, 'leer', WINDOW_AXIS_M)).toBe(0);
    expect(gridCenter([[1, 3]], 1.01, 2.6, 0.45, WINDOW_AXIS_M)).toBeCloseTo(2.325, 6);
    expect(gridCenter([[1, 1.9]], 1.01, 2.6, 0.45, WINDOW_AXIS_M)).toBeNull();
  });
});
