import { describe, expect, it } from 'vitest';
import { makeProfileView } from '../../../test/fixtures/builders';
import { furnitureCost, runProbes, type ProbeRoom } from './probes';

const P = makeProfileView('SN');
const room = (id: string, type: ProbeRoom['type'], w: number, h: number, extra: Partial<ProbeRoom> = {}): ProbeRoom => ({
  id,
  type,
  rects: [{ x0: 0, y0: 0, x1: w, y1: h }],
  doorSegs: [],
  windowSegs: [],
  ...extra,
});

describe('Möblierungsproben (DIN 18011 / Regelwerk B-05…B-07)', () => {
  it('Schlafzimmer 4,0 × 3,6: Doppelbett mit ≥ 2 Stellungen, Schrank', () => {
    const pr = runProbes([room('room:s', 'SCHLAFEN', 4100, 3700)], { zimmer: 3, persons: 3, mode: 'standard' }, P);
    const bed = pr.find((p) => p.kind === 'bed');
    expect(bed?.pass).toBe(true);
    expect(bed?.count).toBeGreaterThanOrEqual(2);
    expect(pr.find((p) => p.kind === 'wardrobe')?.pass).toBe(true);
  });
  it('zu schmales Schlafzimmer: Bettprobe scheitert, Kosten > 0', () => {
    const pr = runProbes([room('room:s', 'SCHLAFEN', 2300, 3000)], { zimmer: 2, persons: 2, mode: 'standard' }, P);
    expect(pr.find((p) => p.kind === 'bed')?.pass).toBe(false);
    expect(furnitureCost(pr).cost).toBeGreaterThan(0);
  });
  it('Tür blockiert Bettstellungen', () => {
    const free = runProbes([room('room:s', 'SCHLAFEN', 3300, 4300)], { zimmer: 2, persons: 2, mode: 'standard' }, P).find((p) => p.kind === 'bed');
    const withDoor = runProbes([room('room:s', 'SCHLAFEN', 3300, 4300, { doorSegs: [{ a: { x: 1000, y: 4300 }, b: { x: 2000, y: 4300 } }] })], { zimmer: 2, persons: 2, mode: 'standard' }, P).find(
      (p) => p.kind === 'bed',
    );
    expect((withDoor?.count ?? 0) < (free?.count ?? 0)).toBe(true);
  });
  it('Küche: Küchenzeile mit Arbeitsstreifen; Wohnen: Sofa und WBS-Modul; Diele: Freifläche 1,40 × 1,70', () => {
    const pr = runProbes(
      [room('room:k+e', 'KUECHE', 3500, 3600), room('room:w', 'WOHNEN', 4600, 4200), room('room:d', 'DIELE', 1700, 3000)],
      { zimmer: 3, persons: 3, mode: 'standard' },
      P,
    );
    for (const k of ['kitchenRun', 'workStrip', 'dining', 'sofa', 'wbsModule', 'dieleFree'] as const) expect(pr.find((p) => p.kind === k)?.pass, k).toBe(true);
  });
  it('BF/R: Wendekreis wird geprüft; Bayern BF: Waschmaschinenplatz', () => {
    const pr = runProbes([room('room:b', 'BAD', 1500, 2100)], { zimmer: 2, persons: 2, mode: 'R' }, makeProfileView('SN', 'R'));
    expect(pr.find((p) => p.kind === 'turningCircle')?.pass).toBe(false);
    const by = runProbes([room('room:b', 'BAD', 2600, 2600)], { zimmer: 2, persons: 2, mode: 'BF' }, makeProfileView('BY', 'BF'));
    expect(by.find((p) => p.kind === 'washingMachine')?.pass).toBe(true);
    const sn = runProbes([room('room:b', 'BAD', 2600, 2600)], { zimmer: 2, persons: 2, mode: 'BF' }, makeProfileView('SN', 'BF'));
    expect(sn.some((p) => p.kind === 'washingMachine')).toBe(false);
  });
  it('furnitureCost: 0 für bestandene Proben, Terme je Art', () => {
    expect(furnitureCost([{ roomId: 'r', kind: 'bed', placements: [], pass: true, count: 2 }])).toEqual({ cost: 0, terms: {} });
    const c = furnitureCost([{ roomId: 'r', kind: 'bed', placements: [], pass: false, count: 0 }]);
    expect(c.terms['furn_bed']).toBeGreaterThan(0);
  });
});
