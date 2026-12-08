import { describe, expect, it } from 'vitest';
import { ROOF_TYPES, ROOF_DEFAULT_ANGLE, profileHeightAt, profileRise, roofChain, roofEndInsets, roofProfile } from '../src/roofProfile.js';
import type { Roof } from '../src/types.js';

const mk = (type: Roof['type']): Roof => (type === 'flat' ? { type } : type === 'truncatedGable' ? { type, angle: 42, capHeight: 3, rotated: false } : type === 'gable' ? { type, angle: 42, rotated: false } : type === 'monopitch' ? { type, angle: 10, flipped: false } : { type, angle: ROOF_DEFAULT_ANGLE[type] });

describe('roof profiles', () => {
  it('every pitched type has a closed profile on the base line, rising above the eaves', () => {
    for (const type of ROOF_TYPES) {
      const p = roofProfile(mk(type), 12);
      if (type === 'flat') { expect(p).toBeNull(); continue; }
      expect(p, type).not.toBeNull();
      expect(p![0]).toEqual([-6, 0]);
      expect(p![1]).toEqual([6, 0]);
      expect(profileRise(p!), type).toBeGreaterThan(0.3);
      const { pts } = roofChain(p!);
      expect(pts[0][0]).toBeCloseTo(-6);
      expect(pts[pts.length - 1][0]).toBeCloseTo(6);
    }
  });
  it('gable height matches ½ span · tan α; butterfly is low in the middle', () => {
    const g = roofProfile({ type: 'gable', angle: 45, rotated: false }, 10)!;
    expect(profileHeightAt(g, 0)).toBeCloseTo(5);
    expect(profileHeightAt(g, 2.5)).toBeCloseTo(2.5);
    const b = roofProfile({ type: 'butterfly', angle: 45 }, 10)!;
    expect(profileHeightAt(b, 0)).toBeCloseTo(0);
    expect(profileHeightAt(b, 5)).toBeCloseTo(5);
  });
  it('hip insets follow the roof pitch, gables have none', () => {
    const p = roofProfile({ type: 'hip', angle: 45 }, 10)!;
    expect(roofEndInsets({ type: 'hip', angle: 45 }, p)).toEqual([0, 0, expect.closeTo(5, 6)]);
    expect(roofEndInsets({ type: 'gable', angle: 45, rotated: false }, p)).toBeNull();
  });
});
