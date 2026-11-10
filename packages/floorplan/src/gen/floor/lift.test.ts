import { describe, expect, it } from 'vitest';
import type { PrecheckResult } from '@/model';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { buildCoreBaustein, coreKindsFor, liftPlannedFor, liftRequiredFor } from './coreBaustein';

// RFC 017 (E3): „Aufzug ab n Geschossen“ – Kernwahl und Kernmaße
describe('liftPlannedFor / coreKindsFor (RFC 017 E3)', () => {
  const P = makeProfileView('SN');
  const b = (storeys: number) => ({ ...makeGenInput('G1-Z2-25x13').building, storeys, topFloorFFL: (storeys - 1) * 3000 });

  it('law or office rule', () => {
    expect(liftRequiredFor(P, b(5))).toBe(false);
    expect(liftPlannedFor(P, b(5), 4)).toBe(true);
    expect(liftPlannedFor(P, b(3), 4)).toBe(false);
    expect(liftPlannedFor(P, b(5), null)).toBe(false);
    expect(liftPlannedFor(P, b(6), null)).toBe(true); // 15 m > 13 m: Gesetz
  });

  it('Spänner cores follow liftPlanned, Laubengang core gets the lift shaft', () => {
    const pre = { liftRequired: false, liftPlanned: true } as PrecheckResult;
    expect(coreKindsFor(pre, 'Dreispaenner')).toEqual(['stair2+lift', 'stair2+liftInEye', 'stair2+liftOpposite']);
    expect(coreKindsFor({ ...pre, liftPlanned: false }, 'Dreispaenner')).toEqual(['stair2']);
    expect(coreKindsFor({ liftRequired: false } as PrecheckResult, 'Zweispaenner')).toEqual(['stair2']); // absent ⇒ liftRequired
    expect(buildCoreBaustein('stairLaubengang', P, b(5), 'standard', true).lift).toBeDefined();
    expect(buildCoreBaustein('stairLaubengang', P, b(5), 'standard').lift).toBeUndefined();
  });
});
