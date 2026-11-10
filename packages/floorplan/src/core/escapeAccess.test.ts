import { describe, expect, it } from 'vitest';
import type { CirculationSpace, CoreLayout } from '@/model';
import { stairAccess } from './escapeAccess';

/** RFC 024 L3: stairs reached from a unit door over the floor circulation. */
const r = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const core = (id: string, rect: ReturnType<typeof r>, landing: ReturnType<typeof r>, kind = 'stairLaubengang'): CoreLayout =>
  ({ id, landing, placement: { rect, baustein: { kind } } } as unknown as CoreLayout);
const gal = (id: string, rect: ReturnType<typeof r>, coreId: string): CirculationSpace => ({ id, kind: 'GALLERY', rect, coreId });
const inside = (p: { x: number; y: number }) => p.y >= 0 && p.y <= 14000;

describe('stairAccess (RFC 024)', () => {
  it('Laubengang mit zwei Treppen: zwei Treppen, Weg zur nächsten', () => {
    const cores = [core('k0', r(0, 12500, 4000, 18000), r(0, 12500, 4000, 14000)), core('k1', r(32000, 12500, 36000, 18000), r(32000, 12500, 36000, 14000))];
    const circ = [gal('g', r(4000, 12500, 32000, 14000), 'k0')];
    const a = stairAccess({ x: 10000, y: 12500 }, circ, cores, inside);
    expect(a.stairs).toBe(2);
    expect(a.viaOpenAir).toBe(true);
    expect(a.distToStair).toBe(6000);
  });
  it('Treppenturm vor der Galerie: eine Treppe über den offenen Gang', () => {
    const cores = [core('k0', r(16000, 12500, 20000, 18000), r(16000, 12500, 20000, 14000))];
    const circ = [gal('g0', r(0, 12500, 16000, 14000), 'k0'), gal('g1', r(20000, 12500, 36000, 14000), 'k0')];
    const a = stairAccess({ x: 34000, y: 12500 }, circ, cores, inside);
    expect(a).toMatchObject({ stairs: 1, viaOpenAir: true, distToStair: 14000 });
  });
  it('ohne Erschließung an der Tür: keine Treppe', () => {
    expect(stairAccess({ x: 0, y: 0 }, [], [], inside).stairs).toBe(0);
  });
});
