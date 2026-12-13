/**
 * Fassadenraster (Dok. 94 §7 Schritt 1, ProjectOptions.facadeGrid): Fenster der Aufenthaltsräume auf Feldmitten je Fassadenlinie,
 * Breiten aus der Formatfamilie. Golden-Fall G1 (SN) mit und ohne Raster: Invarianten halten, die Fassade wird ruhiger (weniger
 * Breiten, mehr Fenster auf den Feldmitten), die Belichtung nach Landesrecht bleibt.
 */
import { describe, expect, it } from 'vitest';
import type { FacadeEdge, GenInput, GenResult, Variant, WorkerInitData } from '@/model';
import { resolveProjectOptions } from '@/core';
import { fieldCentres, gridOfFacade, gridSideOf } from '@/gen/detail/windows';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { goldenCase } from './fixtures';
import { checkVariant } from './invariants';
import { GOLDEN_TIMEOUT_MS } from './timeout';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const GRID = { fieldMm: 2500, widthsMm: [1135, 1760] };

async function run(withGrid: boolean): Promise<GenResult> {
  const { generateSync } = await import('@/gen/pipeline');
  const c = goldenCase('G1-Z2-25x13', 'SN');
  const input: GenInput = withGrid ? { ...c.input, options: { ...(c.input.options ?? {}), facadeGrid: GRID } } : c.input;
  return generateSync(input, INIT);
}

const edge = (id: string, ax: number, bx: number, y: number): FacadeEdge => ({ id, seg: { a: { x: ax, y }, b: { x: bx, y } }, tags: [], outwardAzimuth: 180, orientationWeight: 1 } as unknown as FacadeEdge);

/** Fenster der Aufenthaltsräume ohne Fenstertür: Breite und Lage längs ihrer Fassade */
function livingWindows(v: Variant) {
  const habit = new Set(v.floor.units.flatMap((u) => u.rooms.filter((r) => r.habitable).map((r) => r.id)));
  return v.floor.units.flatMap((u) => u.windows.filter((w) => habit.has(w.roomId) && !w.isFrenchDoor && !w.onGallery));
}
function onFieldShare(v: Variant): number {
  const ws = livingWindows(v);
  if (!ws.length) return 0;
  const facades = v.floor.facades as unknown as FacadeEdge[];
  let hit = 0;
  for (const w of ws) {
    const f = facades.find((g) => {
      const horiz = g.seg.a.y === g.seg.b.y;
      return horiz ? Math.abs(g.seg.a.y - w.center.y) < 400 && w.center.x >= Math.min(g.seg.a.x, g.seg.b.x) && w.center.x <= Math.max(g.seg.a.x, g.seg.b.x)
        : Math.abs(g.seg.a.x - w.center.x) < 400 && w.center.y >= Math.min(g.seg.a.y, g.seg.b.y) && w.center.y <= Math.max(g.seg.a.y, g.seg.b.y);
    });
    if (!f) continue;
    const p = f.seg.a.y === f.seg.b.y ? w.center.x : w.center.y;
    if (fieldCentres(facades, f, GRID.fieldMm).some((c) => Math.abs(c - p) <= 1)) hit++;
  }
  return hit / ws.length;
}
const widthsOf = (v: Variant) => new Set(livingWindows(v).map((w) => w.roughWidth));

describe('Fassadenraster: Feldmitten (Dok. 94 P1, P9)', () => {
  it('Raster liegt symmetrisch auf der ganzen Fassadenlinie, über mehrere Kanten derselben Flucht', () => {
    const fs = [edge('a', 0, 6000, 0), edge('b', 6000, 13000, 0), edge('n', 0, 13000, 12000)];
    // 13 m: fünf Felder à 2,5 m, Rest 0,5 m zu gleichen Teilen an den Enden
    expect(fieldCentres(fs, fs[0]!, 2500)).toEqual([1500, 4000, 6500, 9000, 11500]);
    expect(fieldCentres(fs, fs[1]!, 2500)).toEqual(fieldCentres(fs, fs[0]!, 2500));
    expect(fieldCentres(fs, fs[0]!, 20000)).toEqual([]);
  });
  it('Option wird geprüft: ungültige Werte entfallen, gültige landen sortiert in den Projektoptionen', () => {
    expect(resolveProjectOptions({}).facadeGrid).toBeUndefined();
    expect(resolveProjectOptions({ facadeGrid: { fieldMm: 900, widthsMm: [1135] } }).facadeGrid).toBeUndefined();
    expect(resolveProjectOptions({ facadeGrid: { fieldMm: 2500, widthsMm: [1760, 1135, 1135] } }).facadeGrid).toEqual({ fieldMm: 2500, widthsMm: [1135, 1760] });
  });
  it('Raster je Seite (Nutzer 13.12.2026): eigene Seite vor dem allgemeinen, null = kein Raster, ohne beides keins', () => {
    const W = { fieldMm: 3750, widthsMm: [1510, 2510] };
    const o = resolveProjectOptions({ facadeGrid: { ...GRID, sides: { S: W, N: null, E: { fieldMm: 900, widthsMm: [1135] } } } }).facadeGrid!;
    expect(o.sides).toEqual({ S: W, N: null });
    expect(gridOfFacade(o, 180)).toEqual({ fieldMm: 3750, family: [1510, 2510] });
    expect(gridOfFacade(o, 0)).toBeNull();
    expect(gridOfFacade(o, 90)).toEqual({ fieldMm: 2500, family: [1135, 1760] });
    // nur Seiten, kein allgemeines Raster
    const only = resolveProjectOptions({ facadeGrid: { fieldMm: 0, widthsMm: [], sides: { W } } }).facadeGrid!;
    expect(gridOfFacade(only, 270)).toEqual({ fieldMm: 3750, family: [1510, 2510] });
    expect(gridOfFacade(only, 90)).toBeNull();
    expect(resolveProjectOptions({ facadeGrid: { fieldMm: 0, widthsMm: [] } }).facadeGrid).toBeUndefined();
    expect([0, 44, 46, 135, 225, 359].map(gridSideOf)).toEqual(['N', 'N', 'E', 'S', 'W', 'N']);
  });
});

describe.skipIf(!PIPELINE_READY)('Fassadenraster im Generator (G1 · SN)', () => {
  it('Invarianten halten; mehr Fenster auf Feldmitten, Breiten aus der Familie, anderer Cache-Schlüssel', async () => {
    const base = await run(false);
    const r = await run(true);
    expect(r.variants.length).toBeGreaterThanOrEqual(1);
    const c = goldenCase('G1-Z2-25x13', 'SN');
    for (const v of r.variants) expect(checkVariant(v, c.expect.invariants, makeProfileView('SN'), INIT.rules).map((x) => JSON.stringify(x).slice(0, 300)), v.id).toEqual([]);
    const v = r.variants[0]!, b = base.variants[0]!;
    expect(r.variants.map((x) => x.resultHash)).not.toEqual(base.variants.map((x) => x.resultHash));
    expect(onFieldShare(v)).toBeGreaterThan(onFieldShare(b));
    expect(onFieldShare(v)).toBeGreaterThanOrEqual(0.6);
    const fam = [...widthsOf(v)].filter((w) => GRID.widthsMm.includes(w));
    expect(fam.length / Math.max(1, widthsOf(v).size)).toBeGreaterThanOrEqual(0.5);
    expect(widthsOf(v).size).toBeLessThanOrEqual(widthsOf(b).size);
  }, GOLDEN_TIMEOUT_MS);
});
