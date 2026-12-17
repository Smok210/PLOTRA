/**
 * AP-5 / RFC 011 (D1, D3): room sizing of gen/unit – hard WC cap, storage option, priors-based targets.
 */
import { describe, expect, it } from 'vitest';
import type { ProfileView, ResolvedRoomPrior, RoomType } from '@/model';
import { HWR_TAG } from '@/model';
import { BUDGETS, resolveProjectOptions, stableStringify } from '@/core';
import { certifyLibrary } from '@/graph';
import { deriveUnit, LIBRARY, roomGeomCost } from './index';
import { unitParams } from './engine/params';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxPH, ctxZ2, referenceContexts } from './__tests__/helpers';

const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);

function withPriors(base: ProfileView, rows: Partial<Record<RoomType, [number, number, number]>>): ProfileView {
  const v = Object.create(base) as ProfileView & { roomPrior: (t: RoomType, zi: number) => ResolvedRoomPrior | null };
  v.roomPrior = (type, zi) => {
    const r = rows[type];
    return r ? { type, zi, targetM2: r[0], capM2: r[1], widthM: r[2], sigmaLn: 0.2, provenance_de: 'Test' } : null;
  };
  return v;
}

describe('gen/unit Raumgrößen (AP-5, RFC 011)', () => {
  it('D3: kein WC einer Ableitung ist größer als 3,8 m² (EV-WC-MAX hart in Grammatik und Zonen-Suche)', () => {
    let wcs = 0;
    for (const ctx of [...referenceContexts(), ctxZ2('4Zi', 12000), ctxPH('4Zi', 11000, 11000)]) {
      const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal);
      for (const d of r.derivations) for (const room of d.rooms) {
        if (room.type !== 'WC' || room.rects.length !== 1) continue;
        wcs++;
        const c = roomGeomCost('WC', room.rects[0]!, ctx, P);
        if (!c.ok) expect(c.rejection.ruleId, `${ctx.unitType} ${d.patternId}`).not.toBe('EV-WC-MAX');
      }
    }
    expect(wcs).toBeGreaterThan(0);
  });

  it('Raumparameter: WC mit hartem Deckel, Schlafräume mit harter Proportion, Bad mit Qualitätsbreite', () => {
    const params = unitParams(P);
    expect(params.room('WC', 4).hardMaxA).toBe(3_800_000);
    expect(params.room('SCHLAFEN', 3).maxAspectHard).toBe(1.7);
    expect(params.room('BAD', 3).qualityMinW).toBe(1700);
    expect(params.room('BAD', 3).minW).toBe(1500);
  });

  it('Priors: Ziel und Deckel kommen aus ProfileView.roomPrior (ohne Priors die eingebauten Werte)', () => {
    const Pp = withPriors(P, { BAD: [3.9, 5.4, 1.58] });
    const rp = unitParams(Pp).room('BAD', 3);
    expect(rp.sizeSource).toBe('priors');
    expect(rp.targetA).toBe(3_900_000);
    expect(rp.capA).toBe(5_400_000);
    expect(rp.prefW).toBe(1580);
    const P0 = withPriors(P, {});
    expect(unitParams(P0).room('BAD', 3).sizeSource).toBe('builtin');
  });

  it('D1: Abstellraum nach Option – an: Abstellraum 5 m² (Stauraumziel 3 m²), aus: kleiner Abstellraum; HWR mit Geräteplatz', () => {
    const on = unitParams(P, resolveProjectOptions(undefined));
    const off = unitParams(P, resolveProjectOptions({ storage: { enabled: false } }));
    expect(on.room('ABSTELL', 3).targetA).toBeGreaterThanOrEqual(2_500_000);
    expect(off.room('ABSTELL', 3).targetA).toBeLessThan(on.room('ABSTELL', 3).targetA);
    const hwr = on.roomOf(HWR_TAG, 'ABSTELL', 3, ['d', 'b', HWR_TAG, 'a']);
    expect(hwr.minA).toBeGreaterThanOrEqual(2_500_000);
    expect(hwr.minW).toBeGreaterThanOrEqual(1250);
    // the separate storage room of a unit with an HWR is smaller (the HWR counts 0,5)
    expect(on.roomOf('a', 'ABSTELL', 3, ['d', 'b', HWR_TAG, 'a']).targetA).toBeLessThan(on.roomOf('a', 'ABSTELL', 3, ['d', 'b', 'a']).targetA);
    const cellar = unitParams(P, resolveProjectOptions({ storage: { cellarM2: 6 } }));
    // Keller zählt zum Stauraum, ändert aber nicht die Größe eines Abstellraums, den die Geometrie hergibt (17.12.2026)
    expect(cellar.room('ABSTELL', 3).targetA).toBe(5_000_000);
  });

  it('Optionen gehen in den Memo-Schlüssel ein; gleiche Optionen ⇒ identisches Ergebnis (Determinismus)', () => {
    const ctx = ctxZ2('3Zi');
    const off = resolveProjectOptions({ storage: { enabled: false } });
    const a = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal, off);
    const b = deriveUnit({ ...ctx }, LIBRARY, CERT, P, BUDGETS.normal, resolveProjectOptions({ storage: { enabled: false } }));
    expect(stableStringify(a)).toBe(stableStringify(b));
    const c = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal);
    expect(c.derivations.length).toBeGreaterThan(0);
  });
});
