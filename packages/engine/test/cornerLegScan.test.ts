import { it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock } from '../src/index.js';
const cfg = DEFAULT_BLOCK_PLAN_CONFIG;
const plan = (a: number, b: number, width: number, typ: string, vi: number) =>
  planBlock({ centerline: [{ x: 0, y: a }, { x: 0, y: 0 }, { x: b, y: 0 }], width, typologyId: typ, variantId: String(vi + 1), units: getVariants(typ)[vi]!.units,
    numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), startGable: false, endGable: false, blockIndex: 0, buildingId: 't', cfg });
it.skipIf(!process.env.LEGS)('legs', () => {
  for (const w of [11.5, 12.5, 13, 13.5, 14]) for (const b of [11.35, 12, 12.5, 13]) {
    const ok: number[] = [];
    for (let a = 11; a <= 18.51; a += 0.5) {
      let best = 99;
      for (const typ of ['AF3_c_corner', 'AF3_cm_corner']) { const n = getVariants(typ).length; for (let vi = 0; vi < Math.min(n, 20); vi++) { best = Math.min(best, plan(a, b, w, typ, vi).cornerViolations); if (best === 0) break; } if (best === 0) break; }
      if (best === 0) ok.push(a);
    }
    console.log(`w=${w} zweiter=${b} erste ok: ${ok.join(',')}`);
  }
}, 3600000);
