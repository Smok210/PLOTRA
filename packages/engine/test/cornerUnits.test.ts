import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock, UNIT_SIZES } from '../src/index.js';

const corner = (L1: number, L2: number) => [{ x: 0, y: L1 }, { x: 0, y: 0 }, { x: L2, y: 0 }];
const plan = (units: string[], cl = corner(11.35, 11.35)) => planBlock({
  centerline: cl, width: 13, typologyId: 'AF3_c_corner', variantId: 'x', units: units as never, numberOfFloors: 5,
  firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), startGable: false, endGable: false,
  blockIndex: 0, buildingId: 't', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
});

describe('Eckmodule mit vier Wohnungen (Nutzer 12.11.2026)', () => {
  it('die Varianten 1–3 bleiben, dazu Varianten mit vier Wohnungen', () => {
    const v = getVariants('AF3_c_corner');
    expect(v.slice(0, 3).map((x) => x.units.length)).toEqual([3, 3, 3]);
    expect(v.some((x) => x.units.length === 4)).toBe(true);
  });
  it('vier Wohnungen am Eckkern: jede berührt den Kern, keine ist übergroß', () => {
    const v4 = getVariants('AF3_c_corner').find((x) => x.units.length === 4)!;
    const p = plan(v4.units);
    expect(p.teilung!.cores.length).toBe(1);
    expect(p.teilung!.fields.length).toBe(4);
    const floor0 = p.units[0]!.floor;
    for (const u of p.units.filter((x) => x.floor === floor0)) {
      const r = UNIT_SIZES[u.type];
      expect(u.area, `${u.type} ${u.area.toFixed(1)} m²`).toBeLessThanOrEqual(r.max * 1.07);
    }
  });
  it('Ampel: regelkonforme Eckteilung ohne Rot, verletzte Eckregeln (Schenkel zu lang) mit „Ecke"', () => {
    const ok = plan(getVariants('AF3_c_corner')[0]!.units);
    expect(ok.cornerViolations).toBe(0);
    for (const f of ok.teilung!.fields) expect(f.fit?.kind).not.toBe('Ecke');
    const long = plan(getVariants('AF3_c_corner')[0]!.units, corner(11.35, 24));
    expect(long.cornerViolations).toBeGreaterThan(0);
    for (const f of long.teilung!.fields) expect(f.fit).toMatchObject({ ok: false, kind: 'Ecke' });
  });
});
