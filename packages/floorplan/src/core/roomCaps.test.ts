import { describe, expect, it } from 'vitest';
import type { ProfileView, ResolvedRoomPrior, RoomType } from '@/model';
import { makeProfileView } from '../../test/fixtures/builders';
import { resolveProjectOptions } from './options';
import { expectedNicheM2, hwrTargetM2, roomAreaCapM2, roomSizeM2 } from './roomCaps';

/** Profile view with a stub prior (AP-3 delivers the real ones): BAD 3,9 / 5,4 m², WC 2,0 / 2,9 m². */
function withPriors(P: ProfileView, rows: Partial<Record<RoomType, [number, number, number]>>): ProfileView {
  const v = Object.create(P) as ProfileView & { roomPrior: (t: RoomType, zi: number) => ResolvedRoomPrior | null };
  v.roomPrior = (type, zi) => {
    const r = rows[type];
    return r ? { type, zi, targetM2: r[0], capM2: r[1], widthM: r[2], sigmaLn: 0.2, provenance_de: 'Test' } : null;
  };
  return v;
}

describe('roomSizeM2 (AP-5, RFC 011)', () => {
  // without priors (whatever the fixture profile carries): roomPrior → null
  const P = withPriors(makeProfileView('SN'), {});

  it('ohne Priors: eingebaute Ziele und Deckel (unverändert gegenüber roomTargetM2/roomAreaCapM2)', () => {
    const b = roomSizeM2(P, 'BAD', 3);
    expect(b.source).toBe('builtin');
    expect(b.targetM2).toBeCloseTo(5, 6);
    expect(b.capM2).toBeCloseTo(roomAreaCapM2('BAD', 5, P.room('BAD').effMinArea, false), 6);
    const z = roomSizeM2(P, 'ZIMMER', 3);
    expect(z.widthM).toBeNull();
    expect(z.capM2).toBeGreaterThanOrEqual(z.targetM2);
  });

  it('WC: harter Deckel 3,8 m² (D3) begrenzt Ziel und Plausibilitätsgrenze', () => {
    const wc = roomSizeM2(P, 'WC', 4);
    expect(wc.hardMaxM2).toBe(3.8);
    expect(wc.capM2).toBeLessThanOrEqual(3.8);
    expect(roomAreaCapM2('WC', 2, 2, false, 3.8)).toBe(3.8);
    const big = roomSizeM2(withPriors(P, { WC: [3, 6, 1.2] }), 'WC', 4);
    expect(big.capM2).toBe(3.8);
    expect(big.targetM2).toBe(3);
  });

  it('mit Priors: Ziel, Deckel und Breite aus ProfileView.roomPrior; zusammengelegte Räume behalten den eingebauten Deckel', () => {
    const Pp = withPriors(P, { BAD: [3.9, 5.4, 1.58] });
    const b = roomSizeM2(Pp, 'BAD', 3);
    expect(b.source).toBe('priors');
    expect(b.targetM2).toBeCloseTo(3.9, 6);
    expect(b.capM2).toBeCloseTo(5.4, 6);
    expect(b.widthM).toBe(1.58);
    // the prior target never undercuts the minimum area (BAD 3,8 m²)
    const small = roomSizeM2(withPriors(P, { BAD: [3.0, 3.2, 1.5] }), 'BAD', 1);
    expect(small.targetM2).toBe(P.room('BAD').effMinArea);
    expect(small.capM2).toBeGreaterThanOrEqual(small.targetM2 * 1.2 - 1e-9);
    expect(roomSizeM2(Pp, 'WOHNEN', 3, { merged: true }).source).toBe('builtin');
  });

  it('Abstellraum (D1): Ziel aus der Option abzüglich Keller und erwarteter Nische (gemessen von der storageNiche-Probe), Deckel storage.roomCapM2', () => {
    const on = resolveProjectOptions(undefined);
    const a = roomSizeM2(P, 'ABSTELL', 3, { options: on });
    expect(a.source).toBe('storage');
    // 3 Zi: no expected niche (measured by the storageNiche probe) – the room carries the full target; from 4 Zi the
    // estimate of one Diele/Flur-end cupboard is deducted
    expect(a.targetM2).toBeCloseTo(5 - expectedNicheM2(P.get('design.storage'), on, 3), 6);
    expect(expectedNicheM2(P.get('design.storage'), on, 3)).toBe(0);
    expect(roomSizeM2(P, 'ABSTELL', 4, { options: on }).targetM2).toBeCloseTo(5 - expectedNicheM2(P.get('design.storage'), on, 4), 6);
    expect(expectedNicheM2(P.get('design.storage'), on, 4)).toBeGreaterThan(0);
    expect(a.capM2).toBe(6);
    expect(a.hardMaxM2).toBeNull();
    const cellar = roomSizeM2(P, 'ABSTELL', 3, { options: resolveProjectOptions({ storage: { cellarM2: 6 } }) });
    expect(cellar.targetM2).toBe(1); // ≥ 1 m² in der WE (DD RL III g / WFB BY)
    const off = roomSizeM2(P, 'ABSTELL', 3, { options: resolveProjectOptions({ storage: { enabled: false } }) });
    expect(off.source).toBe('builtin');
    expect(off.targetM2).toBe(1.5);
  });

  it('HWR (D1): Geräteplatz + Bewegungstiefe, mindestens 2,5 m², Deckel min(8 m², 1,4 × Ziel = 7 m²); mit eigenem Abstellraum nur der Geräteplatz', () => {
    const on = resolveProjectOptions(undefined);
    const sr = P.get('design.storage');
    const t = hwrTargetM2(sr, 'standard');
    expect(t).toBeGreaterThanOrEqual(2.5);
    const h = roomSizeM2(P, 'ABSTELL', 3, { options: on, hwr: true, unitHasAbstell: true });
    expect(h.targetM2).toBeCloseTo(t, 6);
    expect(h.capM2).toBeCloseTo(Math.min(8, 1.4 * on.storage.targetM2), 9); // Fixer 2: 7 m² bei Ziel 5 m²
    const alone = roomSizeM2(P, 'ABSTELL', 3, { options: on, hwr: true });
    expect(alone.targetM2).toBeGreaterThan(t);
    expect(alone.targetM2).toBeLessThanOrEqual(7 + 1e-9);
    // Fixer round 2: an HWR alone carries the whole target – counted area = area − appliances (2 × 0,6 × 0,6 m)
    const appl = sr.hwr.appliances * sr.hwr.appliance[0] * sr.hwr.appliance[1];
    expect(alone.targetM2).toBeCloseTo((5 - expectedNicheM2(sr, on, 3)) / sr.countFactors.HWR + appl, 6);
    // the ABSTELL room of a unit with an HWR is smaller by the HWR's counted share
    const withHwr = roomSizeM2(P, 'ABSTELL', 3, { options: on, unitHasHwr: true });
    expect(withHwr.targetM2).toBeLessThan(roomSizeM2(P, 'ABSTELL', 3, { options: on }).targetM2);
    expect(hwrTargetM2(sr, 'R')).toBeGreaterThan(t);
  });
});
