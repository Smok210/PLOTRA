import { describe, expect, it } from 'vitest';
import { rampCoverFrom, rampSections } from './rampCover';
import { groundFloorPlan, type GroundFloorNeeds } from './groundFloorPlan';
import type { FpVariant } from './floorPlanDto';
import type { Ring } from './floorPlan';

describe('überbaute Rampe (rampCover)', () => {
  it('Decke ab ≈ 16,5 m hinter dem Portal bei 1:7, lichte Höhe 2,10 m', () => {
    const x = rampCoverFrom(1 / 7);
    expect(x).toBeGreaterThan(16);
    expect(x).toBeLessThan(17);
    // flachere Rampe: Decke später
    expect(rampCoverFrom(0.1)).toBeGreaterThan(x);
  });
  it('teilt eine 21 m lange Rampe in offenen und überbaubaren Teil', () => {
    const s = rampSections([[0, 0], [3.5, 0], [3.5, 21], [0, 21]]);
    expect(s.covered).not.toBeNull();
    expect(s.cut![0][1]).toBeCloseTo(rampCoverFrom(), 3);
    expect(s.open[0]).toEqual([0, 0]);
  });
  it('kurze Rampe bleibt ganz offen', () => {
    expect(rampSections([[0, 0], [3.5, 0], [3.5, 12], [0, 12]]).covered).toBeNull();
  });
});

/** Zweispänner 30 × 12,5 m wie groundFloorPlan.test.ts */
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const wall = (x: number, y0: number, y1: number) => ({ a: { x, y: y0 }, b: { x, y: y1 }, thicknessM: 0.24, kind: 'party' as const });
function variant(): FpVariant {
  return {
    key: 'k', rank: 1, aborted: false,
    outline: rect(0, 0, 30, 12.5),
    units: [],
    walls: [wall(7.5, 0, 12.5), wall(13, 5, 12.5), wall(17.5, 5, 12.5), wall(22.6, 0, 12.5), { a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, thicknessM: 0.36, kind: 'outer' }],
    doors: [], windows: [],
    cores: [{ stair: rect(13, 0, 15.6, 5), landing: rect(15.6, 0, 17.5, 3.2), lift: rect(15.6, 3.2, 17.5, 5) }],
    shafts: [rect(12.4, 4, 13, 5)],
    circulation: [], metrics: { bgfM2: 375, wohnflaecheM2: 300, effizienz: 0.8, wohnungen: 4, mix: {} }, grade: 'A', findings: [], conform: true,
  } as unknown as FpVariant;
}
const NEEDS: GroundFloorNeeds = { units: 16, below: { technical: true, bikes: true, waste: false }, storageMissing: 0, garage: true };

describe('EG mit offener Rampe (Nutzer 13.12.2026)', () => {
  const open: Ring = [[19, -2], [22.5, -2], [22.5, 12.5], [19, 12.5]];
  const plain = groundFloorPlan([{ blockIndex: 0, variant: variant() }], NEEDS)!;
  const cut = groundFloorPlan([{ blockIndex: 0, variant: variant() }], { ...NEEDS, rampOpen: [open] })!;
  const b = cut.blocks[0]!;
  it('Rampenöffnung als Raum, kein anderer Raum darüber', () => {
    const ramp = b.rooms.filter((r) => r.kind === 'ramp');
    expect(ramp.length).toBe(1);
    expect(ramp[0]!.area).toBeCloseTo(3.5 * 12.5, 0);
    for (const r of b.rooms.filter((x) => x.kind !== 'ramp')) for (const [x] of r.ring) expect(x <= 19.01 || x >= 22.49).toBe(true);
  });
  it('keine Tür in der Öffnung', () => {
    for (const d of b.doors) expect(Math.min(d.a[0], d.b[0]) >= 22.49 || Math.max(d.a[0], d.b[0]) <= 19.01).toBe(true);
    expect(b.doors.filter((d) => d.kind === 'house').length).toBe(plain.blocks[0]!.doors.filter((d) => d.kind === 'house').length);
  });
  it('Wände an den Längsseiten der Öffnung', () => {
    expect(b.partitions.filter((w) => w.t === 0.25 && Math.abs(w.a[0] - w.b[0]) < 0.01).length).toBeGreaterThanOrEqual(2);
  });
});

describe('gebogene Rampe im EG (Nutzer 13.12.2026)', () => {
  it('Bogen bleibt offen, Decke im geraden Stück entsprechend früher', async () => {
    const { rampBent } = await import('@plotra/engine/garage');
    const { bendLength, rampPartSections } = await import('./rampCover');
    const r = rampBent([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }], 0, 0.3, 3.5, 1);
    const ring = (q: { x: number; y: number }[]): Ring => q.map((p) => [p.x, p.y] as [number, number]);
    const bend = ring(r.bend);
    expect(bendLength(bend)).toBeCloseTo(r.arc, 1);
    const s = rampPartSections({ ramp: ring(r.ramp), bend });
    expect(s.open[0]).toBe(bend);
    expect(s.covered).not.toBeNull();
    const cutAt = Math.hypot(s.cut![0][0] - r.ramp[0]!.x, s.cut![0][1] - r.ramp[0]!.y);
    expect(cutAt + r.arc).toBeCloseTo(rampCoverFrom(), 1);
  });
});
