import { describe, expect, it } from 'vitest';
import type { FurnitureProbe, Window } from '@/model';
import { raiseKitchenSills } from './detailFloor';

const win = (x: number, sill = 900, french = false): Window => ({ id: `f${x}`, wallId: 'w', roomId: 'k', center: { x, y: 0 }, roughWidth: 1135, roughHeight: 2285 - sill, sill, azimuth: 180, isRescue: false, isFrenchDoor: french, onGallery: false });
const run: FurnitureProbe = { roomId: 'k', kind: 'kitchenRun', placements: [{ x0: 0, y0: 175, x1: 2400, y1: 775 }], pass: true, count: 1 };

describe('Küchenfenster über der Arbeitsplatte', () => {
  it('Fenster hinter der Küchenzeile: Brüstung 1,05 m, Sturz bleibt', () => {
    const u = { windows: [win(1200)], probes: [run] };
    raiseKitchenSills(u);
    expect(u.windows[0]!.sill).toBe(1050);
    expect(u.windows[0]!.sill + u.windows[0]!.roughHeight).toBe(2285);
  });
  it('Fenster neben der Zeile, Fenstertür und nicht bestandene Probe bleiben', () => {
    const u = { windows: [win(4000), win(1200, 0, true)], probes: [run] };
    raiseKitchenSills(u);
    expect(u.windows.map((w) => w.sill)).toEqual([900, 0]);
    const v = { windows: [win(1200)], probes: [{ ...run, pass: false }] };
    raiseKitchenSills(v);
    expect(v.windows[0]!.sill).toBe(900);
  });
});
