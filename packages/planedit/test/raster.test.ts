// Fassadenraster beim Verschieben von Fenstern (planRaster.ts, Nutzer 13.12.2026). Fixture wie balcony.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, type FpModel, type FpVariant } from '../src/index.js';
import { rasterLines, snapWindowRaster, stepWindowRaster, wallRaster } from '../src/planRaster.js';
import { windowRange } from '../src/planOpening.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-laubengang.json', import.meta.url), 'utf8')) as FpVariant;
const P = (BASE.model as FpModel[])[0]!;
const outer = P.walls.filter((w) => w.kind === 'aussen');
// das Fenster mit dem meisten Spielraum in seinem Raum
const F = P.windows
  .filter((f) => !f.frenchDoor && outer.some((w) => w.id === f.wallId))
  .map((f) => ({ f, r: windowRange(P, f) }))
  .filter((x) => x.r)
  .sort((a, b) => b.r![1] - b.r![0] - (a.r![1] - a.r![0]))[0]!.f;
// Lagen sind auf Millimeter gerundet (31,25 cm: halber Millimeter Rest)
const onGrid = (t: number, origin: number, step: number) => { const k = Math.round((t - origin) / step); return Math.abs(t - origin - k * step) < 0.0015; };

describe('wallRaster', () => {
  it('liegt symmetrisch auf der Fassadenlinie und teilt sie in Felder', () => {
    const r = wallRaster(P, F.wallId, { major: 2.5, minor: 0.625 })!;
    expect(r).toBeTruthy();
    expect(r.hi - r.lo).toBeGreaterThan(2.5);
    const lines = rasterLines(r, r.lo, r.hi);
    expect(lines.some((l) => l.kind === 'major')).toBe(true);
    expect(lines.some((l) => l.kind === 'centre')).toBe(true);
    for (const l of lines) expect(onGrid(l.t, r.origin, 0.625)).toBe(true);
    // Feldgrenzen im Abstand des Feldmaßes
    const maj = lines.filter((l) => l.kind === 'major').map((l) => l.t);
    for (let i = 1; i < maj.length; i++) expect(maj[i]! - maj[i - 1]!).toBeCloseTo(2.5, 3);
  });
  it('ohne übergeordnetes Raster nur untergeordnete Linien', () => {
    const r = wallRaster(P, F.wallId, { major: null, minor: 0.3125 })!;
    expect(rasterLines(r, r.lo, r.hi).every((l) => l.kind === 'minor')).toBe(true);
  });
});

describe('snapWindowRaster', () => {
  for (const spec of [{ major: 2.5, minor: 0.625 }, { major: 3.75, minor: 0.3125 }, { major: null, minor: 0.625 }]) {
    it(`rastet die Mitte auf dem untergeordneten Raster ein (${spec.major ?? '–'} / ${spec.minor})`, () => {
      const r = wallRaster(P, F.wallId, spec)!;
      const range = windowRange(P, F)!;
      for (let k = 0; k <= 10; k++) {
        const want = range[0] + ((range[1] - range[0]) * k) / 10;
        const t = snapWindowRaster(P, F, want, spec);
        if (t === null) continue;
        // auf dem Raster oder – wenn es dort nirgends passt – nach der bisherigen Regel; jede Lage ist anwendbar
        const res = applyPlanOps(BASE, [{ op: 'window.move', id: F.id, t }]);
        expect(res.skipped).toBe(0);
        if (Math.abs(t - want) < spec.minor) expect(onGrid(t, r.origin, spec.minor) || Math.abs(t - F.t) < 1e-3).toBe(true);
      }
    });
  }
  it('folgt dem Zeiger: weiter gezogen landet es weiter (nicht an der Ausgangslage festgehalten)', () => {
    const spec = { major: 3.75, minor: 0.625 };
    const range = windowRange(P, F)!;
    const lo = snapWindowRaster(P, F, range[0], spec)!, hi = snapWindowRaster(P, F, range[1], spec)!;
    expect(hi - lo).toBeGreaterThan(0.6);
    // stetig in Zugrichtung, und zwischen den Enden liegt mindestens eine weitere Lage
    const ts = [-2, -1.2, -0.6, 0, 0.6, 1.2, 2].map((d) => snapWindowRaster(P, F, F.t + d, spec)!);
    for (let i = 1; i < ts.length; i++) expect(ts[i]!).toBeGreaterThanOrEqual(ts[i - 1]! - 1e-6);
    expect(new Set(ts).size).toBeGreaterThan(1);
  });
  it('Pfeiltaste geht um einen Rasterschritt weiter', () => {
    const spec = { major: 2.5, minor: 0.3125 };
    const r = wallRaster(P, F.wallId, spec)!;
    for (const dir of [1, -1] as const) {
      const t = stepWindowRaster(P, F, dir, spec);
      if (t === null) continue;
      expect((t - F.t) * dir).toBeGreaterThan(0);
      expect(onGrid(t, r.origin, spec.minor)).toBe(true);
      expect(applyPlanOps(BASE, [{ op: 'window.move', id: F.id, t }]).skipped).toBe(0);
    }
  });
});
